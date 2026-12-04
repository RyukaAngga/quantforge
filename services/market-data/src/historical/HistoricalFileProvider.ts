import * as fs from 'fs/promises';
import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '@quantforge/event-schema';
import {
  IHistoricalDataProvider,
  ProviderHealth,
} from '@quantforge/domain';
import {
  parseTradeCsv,
  parseCandleCsv,
} from './CsvParser.js';

export interface FileProviderOptions {
  baseDirectory?: string;
}

export class HistoricalFileMarketDataProvider implements IHistoricalDataProvider {
  public readonly providerName = 'file';
  public readonly isSynthetic = false;

  private isInitialized: boolean = false;
  private eventsLoaded: number = 0;
  private lastTimestampUs: number = 0;

  constructor(private readonly options?: FileProviderOptions) {}

  async initialize(): Promise<void> {
    this.isInitialized = true;
  }

  async shutdown(): Promise<void> {
    this.isInitialized = false;
  }

  getHealth(): ProviderHealth {
    return {
      connected: this.isInitialized,
      last_heartbeat: this.lastTimestampUs,
      events_received: this.eventsLoaded,
      latency_ms: 0,
      is_synthetic: false,
    };
  }

  /**
   * Loads trade events from a local CSV file path.
   */
  async *loadTradesFromFile(
    filePath: string,
    instrument: string
  ): AsyncIterable<CanonicalTradeEvent> {
    const content = await fs.readFile(filePath, 'utf-8');
    const rows = parseTradeCsv(content);

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      this.eventsLoaded++;
      this.lastTimestampUs = row.timestamp_us;
      const receiveTime = row.timestamp_us + 100;
      const processTime = receiveTime + 50;

      const event: CanonicalTradeEvent = {
        event_id: `file_trd_${instrument}_${row.trade_id}_${row.timestamp_us}`,
        provider: this.providerName,
        instrument,
        event_type: 'TRADE',
        timestamps: {
          event_time: row.timestamp_us,
          receive_time: receiveTime,
          process_time: processTime,
        },
        is_synthetic: false,
        trade_id: row.trade_id,
        price: row.price,
        quantity: row.quantity,
        quote_quantity: row.quote_quantity,
        side: row.side,
        is_buyer_maker: row.is_buyer_maker,
      };

      yield event;
    }
  }

  /**
   * Loads candle events from a local CSV file path.
   */
  async loadCandlesFromFile(
    filePath: string,
    instrument: string,
    interval: string
  ): Promise<CanonicalCandleEvent[]> {
    const content = await fs.readFile(filePath, 'utf-8');
    const rows = parseCandleCsv(content);
    const candles: CanonicalCandleEvent[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      this.eventsLoaded++;
      this.lastTimestampUs = row.end_time_us;
      const receiveTime = row.end_time_us + 200;
      const processTime = receiveTime + 100;

      candles.push({
        event_id: `file_cndl_${instrument}_${interval}_${row.start_time_us}`,
        provider: this.providerName,
        instrument,
        event_type: 'CANDLE',
        timestamps: {
          event_time: row.end_time_us,
          receive_time: receiveTime,
          process_time: processTime,
        },
        is_synthetic: false,
        interval,
        start_time: row.start_time_us,
        end_time: row.end_time_us,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        quote_volume: row.quote_volume,
        trade_count: row.trade_count,
        is_closed: true,
      });
    }

    return candles;
  }

  /**
   * Parses JSON string of trades directly into CanonicalTradeEvent array.
   */
  parseTradesFromJson(
    jsonString: string,
    instrument: string
  ): CanonicalTradeEvent[] {
    const parsed = JSON.parse(jsonString) as Array<{
      trade_id: string;
      price: string | number;
      quantity: string | number;
      quote_quantity?: string | number;
      timestamp: string | number;
      side?: 'BUY' | 'SELL' | 'UNKNOWN';
      is_buyer_maker?: boolean;
    }>;

    return parsed.map((item, idx) => {
      const timeUs = typeof item.timestamp === 'number'
        ? (item.timestamp < 1e14 ? Math.floor(item.timestamp * 1000) : item.timestamp)
        : Date.parse(item.timestamp) * 1000;

      this.eventsLoaded++;
      return {
        event_id: `json_trd_${instrument}_${item.trade_id || idx}_${timeUs}`,
        provider: this.providerName,
        instrument,
        event_type: 'TRADE',
        timestamps: {
          event_time: timeUs,
          receive_time: timeUs + 50,
          process_time: timeUs + 100,
        },
        is_synthetic: false,
        trade_id: String(item.trade_id || idx),
        price: String(item.price),
        quantity: String(item.quantity),
        quote_quantity: item.quote_quantity !== undefined ? String(item.quote_quantity) : undefined,
        side: item.side ?? 'UNKNOWN',
        is_buyer_maker: item.is_buyer_maker ?? false,
      };
    });
  }

  // --- IHistoricalDataProvider implementation ---

  async *loadTrades(
    instrument: string,
    _startTime: number,
    _endTime: number
  ): AsyncIterable<CanonicalTradeEvent> {
    const defaultPath = `${this.options?.baseDirectory ?? '.'}/${instrument.replace('/', '_')}_trades.csv`;
    yield* this.loadTradesFromFile(defaultPath, instrument);
  }

  async loadCandles(
    instrument: string,
    interval: string,
    _startTime: number,
    _endTime: number
  ): Promise<CanonicalCandleEvent[]> {
    const defaultPath = `${this.options?.baseDirectory ?? '.'}/${instrument.replace('/', '_')}_${interval}_candles.csv`;
    return this.loadCandlesFromFile(defaultPath, instrument, interval);
  }
}
