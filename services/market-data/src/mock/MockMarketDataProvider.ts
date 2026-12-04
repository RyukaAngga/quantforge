import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
  TradeSide,
} from '@quantforge/event-schema';
import {
  IMarketDataProvider,
  IHistoricalDataProvider,
  IRealtimeDataProvider,
  ProviderHealth,
} from '@quantforge/domain';
import { GeometricBrownianMotion, Mulberry32 } from './RandomWalkGenerator.js';

export interface MockProviderConfig {
  seed?: number;
  instrument?: string;
  initialPrice?: number;
  annualMu?: number;
  annualSigma?: number;
  tickSize?: number; // decimal places, default 2
  lotSize?: number;  // decimal places, default 5
}

export class MockMarketDataProvider
  implements IMarketDataProvider, IHistoricalDataProvider, IRealtimeDataProvider
{
  public readonly providerName = 'mock';
  public readonly isSynthetic = true;

  private seed: number;
  private instrument: string;
  private initialPrice: number;
  private annualMu: number;
  private annualSigma: number;
  private tickDecimals: number;
  private lotDecimals: number;

  private gbm: GeometricBrownianMotion;
  private qtyPrng: Mulberry32;
  private sidePrng: Mulberry32;
  private isInitialized: boolean = false;
  private eventsEmitted: number = 0;
  private lastTimestampUs: number = 0;

  private tradeHandlers: Map<string, Array<(trade: CanonicalTradeEvent) => void>> = new Map();
  private candleHandlers: Map<string, Array<(candle: CanonicalCandleEvent) => void>> = new Map();

  constructor(config?: MockProviderConfig) {
    this.seed = config?.seed ?? 42;
    this.instrument = config?.instrument ?? 'BTC/USDT';
    this.initialPrice = config?.initialPrice ?? 50000.0;
    this.annualMu = config?.annualMu ?? 0.05;
    this.annualSigma = config?.annualSigma ?? 0.60;
    this.tickDecimals = config?.tickSize ?? 2;
    this.lotDecimals = config?.lotSize ?? 5;

    this.gbm = new GeometricBrownianMotion({
      seed: this.seed,
      initialPrice: this.initialPrice,
      annualMu: this.annualMu,
      annualSigma: this.annualSigma,
      timeStepSeconds: 1.0,
    });

    this.qtyPrng = new Mulberry32(this.seed + 101);
    this.sidePrng = new Mulberry32(this.seed + 202);
  }

  async initialize(): Promise<void> {
    this.isInitialized = true;
    this.lastTimestampUs = 1700000000000000; // Fixed deterministic start: UTC microseconds
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
    this.tradeHandlers.clear();
    this.candleHandlers.clear();
  }

  getHealth(): ProviderHealth {
    return {
      connected: this.isInitialized,
      last_heartbeat: this.lastTimestampUs,
      events_received: this.eventsEmitted,
      latency_ms: 0,
      is_synthetic: true,
    };
  }

  /**
   * Resets generator to initial seed state for reproducibility.
   */
  reset(): void {
    this.gbm = new GeometricBrownianMotion({
      seed: this.seed,
      initialPrice: this.initialPrice,
      annualMu: this.annualMu,
      annualSigma: this.annualSigma,
      timeStepSeconds: 1.0,
    });
    this.qtyPrng = new Mulberry32(this.seed + 101);
    this.sidePrng = new Mulberry32(this.seed + 202);
    this.eventsEmitted = 0;
    this.lastTimestampUs = 1700000000000000;
  }

  /**
   * Generates a single deterministic CanonicalTradeEvent.
   */
  nextTrade(overrideTimestampUs?: number): CanonicalTradeEvent {
    this.eventsEmitted++;
    const priceNum = this.gbm.nextPrice();
    const priceStr = priceNum.toFixed(this.tickDecimals);

    // Quantity between 0.001 and 2.000
    const rawQty = 0.001 + this.qtyPrng.next() * 1.999;
    const qtyStr = rawQty.toFixed(this.lotDecimals);

    const quoteAmount = (parseFloat(priceStr) * parseFloat(qtyStr)).toFixed(2);
    const isBuyerMaker = this.sidePrng.next() >= 0.5;
    const side: TradeSide = isBuyerMaker ? 'SELL' : 'BUY';

    const eventTime = overrideTimestampUs ?? (this.lastTimestampUs += 100_000); // +100ms
    const receiveTime = eventTime + 500; // +500 microseconds network transit
    const processTime = receiveTime + 200; // +200 microseconds normalization

    const tradeId = `mock_trd_${this.eventsEmitted}`;
    const eventId = `mock_evt_trd_${this.eventsEmitted}_${eventTime}`;

    return {
      event_id: eventId,
      provider: this.providerName,
      instrument: this.instrument,
      event_type: 'TRADE',
      timestamps: {
        event_time: eventTime,
        receive_time: receiveTime,
        process_time: processTime,
      },
      is_synthetic: true,
      trade_id: tradeId,
      price: priceStr,
      quantity: qtyStr,
      quote_quantity: quoteAmount,
      side,
      is_buyer_maker: isBuyerMaker,
    };
  }

  /**
   * Generates a batch of deterministic trade events.
   */
  generateTradeStream(count: number, startTimestampUs?: number): CanonicalTradeEvent[] {
    if (startTimestampUs !== undefined) {
      this.lastTimestampUs = startTimestampUs;
    }
    const trades: CanonicalTradeEvent[] = new Array(count);
    for (let i = 0; i < count; i++) {
      trades[i] = this.nextTrade();
    }
    return trades;
  }

  /**
   * Generates deterministic candle events by aggregating generated synthetic ticks.
   */
  generateCandleStream(
    count: number,
    interval: string = '1m',
    startTimestampUs: number = 1700000000000000
  ): CanonicalCandleEvent[] {
    const intervalUsMap: Record<string, number> = {
      '1s': 1_000_000,
      '5s': 5_000_000,
      '1m': 60_000_000,
      '5m': 300_000_000,
      '1h': 3600_000_000,
    };

    const intervalUs = intervalUsMap[interval] ?? 60_000_000;
    const candles: CanonicalCandleEvent[] = [];
    let currentStart = startTimestampUs;

    for (let i = 0; i < count; i++) {
      const currentEnd = currentStart + intervalUs;
      const ticksPerCandle = 10;
      let openStr = '';
      let highNum = -Infinity;
      let lowNum = Infinity;
      let closeStr = '';
      let totalVol = 0;
      let totalQuote = 0;

      for (let t = 0; t < ticksPerCandle; t++) {
        const tickTime = currentStart + Math.floor((intervalUs / ticksPerCandle) * t);
        const trade = this.nextTrade(tickTime);
        const p = parseFloat(trade.price);
        const q = parseFloat(trade.quantity);

        if (t === 0) openStr = trade.price;
        if (p > highNum) highNum = p;
        if (p < lowNum) lowNum = p;
        if (t === ticksPerCandle - 1) closeStr = trade.price;

        totalVol += q;
        totalQuote += p * q;
      }

      const eventTime = currentEnd;
      const receiveTime = eventTime + 1000;
      const processTime = receiveTime + 500;
      const eventId = `mock_evt_cndl_${this.instrument}_${interval}_${currentStart}`;

      candles.push({
        event_id: eventId,
        provider: this.providerName,
        instrument: this.instrument,
        event_type: 'CANDLE',
        timestamps: {
          event_time: eventTime,
          receive_time: receiveTime,
          process_time: processTime,
        },
        is_synthetic: true,
        interval,
        start_time: currentStart,
        end_time: currentEnd,
        open: openStr,
        high: highNum.toFixed(this.tickDecimals),
        low: lowNum.toFixed(this.tickDecimals),
        close: closeStr,
        volume: totalVol.toFixed(this.lotDecimals),
        quote_volume: totalQuote.toFixed(2),
        trade_count: ticksPerCandle,
        is_closed: true,
      });

      currentStart = currentEnd;
    }

    return candles;
  }

  // --- IHistoricalDataProvider implementation ---

  async *loadTrades(
    _instrument: string,
    startTime: number,
    endTime: number
  ): AsyncIterable<CanonicalTradeEvent> {
    this.reset();
    let currentUs = startTime;
    while (currentUs <= endTime) {
      currentUs += 100_000; // 100ms
      yield this.nextTrade(currentUs);
    }
  }

  async loadCandles(
    _instrument: string,
    interval: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalCandleEvent[]> {
    this.reset();
    const intervalUsMap: Record<string, number> = {
      '1s': 1_000_000,
      '5s': 5_000_000,
      '1m': 60_000_000,
      '5m': 300_000_000,
      '1h': 3600_000_000,
    };
    const step = intervalUsMap[interval] ?? 60_000_000;
    const count = Math.max(1, Math.floor((endTime - startTime) / step));
    return this.generateCandleStream(count, interval, startTime);
  }

  // --- IRealtimeDataProvider implementation ---

  async subscribeTrades(
    instrument: string,
    handler: (trade: CanonicalTradeEvent) => void
  ): Promise<void> {
    const handlers = this.tradeHandlers.get(instrument) ?? [];
    handlers.push(handler);
    this.tradeHandlers.set(instrument, handlers);
  }

  async subscribeCandles(
    instrument: string,
    _interval: string,
    handler: (candle: CanonicalCandleEvent) => void
  ): Promise<void> {
    const handlers = this.candleHandlers.get(instrument) ?? [];
    handlers.push(handler);
    this.candleHandlers.set(instrument, handlers);
  }

  async unsubscribe(instrument: string): Promise<void> {
    this.tradeHandlers.delete(instrument);
    this.candleHandlers.delete(instrument);
  }
}
