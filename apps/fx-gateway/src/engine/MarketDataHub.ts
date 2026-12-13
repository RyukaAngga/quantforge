/**
 * QuantForge Phase 10 — Dual-Mode Market Data Hub (LIVE_PUBLIC + OFFLINE_REPLAY).
 *
 * - Strictly read-only public market data (zero credentials, zero API keys, zero live trading).
 * - LIVE_PUBLIC mode fetches fresh real-time quotes/candles from public read-only endpoints
 *   (Binance Public Spot API + Yahoo Finance Public Chart API) with a 4.5s timeout and
 *   automatic, honest fallback to OFFLINE_REPLAY if offline or unreachable.
 * - OFFLINE_REPLAY mode runs 100% deterministically with zero network requests and supports
 *   bar-by-bar stepping (Play / Pause / +1 Bar) for offline Forex training & testing.
 */

import type {
  FeedMode,
  FxInstrumentMeta,
  FxQuote,
  ReplayOhlcBar,
  TimeframeKey,
} from '../types.js';
import { roundTo } from './ForexMath.js';

export const TIMEFRAME_US: Readonly<Record<TimeframeKey, number>> = {
  '1m': 60_000_000,
  '5m': 300_000_000,
  '15m': 900_000_000,
  '1h': 3_600_000_000,
  '4h': 14_400_000_000,
  '1d': 86_400_000_000,
};

const BASE_ANCHOR_PRICES: Readonly<Record<string, number>> = {
  EURUSD: 1.0842,
  GBPUSD: 1.2654,
  USDJPY: 152.38,
  GBPJPY: 192.82,
  AUDUSD: 0.6548,
  XAUUSD: 2918.4,
  BTCUSDT: 89420.5,
  BBCAIDR: 9650,
};

const BINANCE_PUBLIC_SYMBOLS: Readonly<Record<string, string>> = {
  BTCUSDT: 'BTCUSDT',
  EURUSD: 'EURUSDT',
  GBPUSD: 'GBPUSDT',
  AUDUSD: 'AUDUSDT',
  XAUUSD: 'PAXGUSDT',
};

const YAHOO_PUBLIC_SYMBOLS: Readonly<Record<string, string>> = {
  EURUSD: 'EURUSD=X',
  GBPUSD: 'GBPUSD=X',
  USDJPY: 'USDJPY=X',
  GBPJPY: 'GBPJPY=X',
  AUDUSD: 'AUDUSD=X',
  XAUUSD: 'GC=F',
  BBCAIDR: 'BBCA.JK',
  BTCUSDT: 'BTC-USD',
};

const YAHOO_INTERVAL_MAP: Readonly<Record<TimeframeKey, { interval: string; range: string }>> = {
  '1m': { interval: '1m', range: '1d' },
  '5m': { interval: '5m', range: '5d' },
  '15m': { interval: '15m', range: '5d' },
  '1h': { interval: '60m', range: '1mo' },
  '4h': { interval: '60m', range: '3mo' },
  '1d': { interval: '1d', range: '1y' },
};

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MarketDataHubOptions {
  readonly instruments: readonly FxInstrumentMeta[];
  readonly initialMode?: FeedMode;
  /** Must be false in air-gap offline tests to guarantee zero network calls. */
  readonly allowLiveNetwork?: boolean;
  /** Deterministic starting UTC anchor (default 2025-01-15T14:00:00Z — London-NY overlap). */
  readonly replayOriginUs?: number;
}

export class MarketDataHub {
  private readonly instrumentsBySymbol: Map<string, FxInstrumentMeta>;
  private readonly allowLiveNetwork: boolean;
  private mode: FeedMode;
  private readonly replayOriginUs: number;

  /** Deterministic replay bars indexed by `${symbol}:${tf}` */
  private readonly barStore = new Map<string, ReplayOhlcBar[]>();
  /** Replay step cursor (number of bars advanced beyond initial 220 bars) */
  private readonly stepOffset = new Map<string, number>();
  /** Latest quotes map across all instruments */
  private readonly quotes = new Map<string, FxQuote>();
  /** Live feed cache timestamp per `${symbol}:${tf}` */
  private readonly liveFetchedAtMs = new Map<string, number>();
  private lastLiveError: string | null = null;

  constructor(options: MarketDataHubOptions) {
    this.instrumentsBySymbol = new Map(options.instruments.map((i) => [i.symbol, i]));
    this.allowLiveNetwork = options.allowLiveNetwork ?? true;
    this.mode =
      options.initialMode === 'LIVE_PUBLIC' && this.allowLiveNetwork
        ? 'LIVE_PUBLIC'
        : 'OFFLINE_REPLAY';
    this.replayOriginUs = options.replayOriginUs ?? 1_736_949_600_000_000; // 2025-01-15 14:00 UTC

    for (const inst of options.instruments) {
      this.ensureOfflineSeries(inst.symbol, '1h');
      this.refreshOfflineQuoteFromSeries(inst.symbol, '1h');
    }
  }

  getMode(): FeedMode {
    return this.mode;
  }

  getLastLiveError(): string | null {
    return this.lastLiveError;
  }

  setMode(nextMode: FeedMode): FeedMode {
    if (nextMode === 'LIVE_PUBLIC' && !this.allowLiveNetwork) {
      this.mode = 'OFFLINE_REPLAY';
      this.lastLiveError = 'LIVE_NETWORK_DISABLED_BY_POLICY';
      return this.mode;
    }
    this.mode = nextMode;
    if (nextMode === 'OFFLINE_REPLAY') {
      this.lastLiveError = null;
      for (const symbol of this.instrumentsBySymbol.keys()) {
        this.refreshOfflineQuoteFromSeries(symbol, '1h');
      }
    }
    return this.mode;
  }

  getQuotesMap(): ReadonlyMap<string, FxQuote> {
    return this.quotes;
  }

  getQuote(symbol: string): FxQuote {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const q = this.quotes.get(clean);
    if (!q) {
      this.ensureOfflineSeries(clean, '1h');
      this.refreshOfflineQuoteFromSeries(clean, '1h');
    }
    const resolved = this.quotes.get(clean);
    if (!resolved) throw new Error(`UNKNOWN_INSTRUMENT_QUOTE: ${symbol}`);
    return resolved;
  }

  getCurrentTimestampUs(symbol = 'EURUSD'): number {
    return this.getQuote(symbol).timestamp_us;
  }

  /**
   * Generate or retrieve deterministic offline replay bars for any symbol & timeframe.
   */
  ensureOfflineSeries(symbol: string, timeframe: TimeframeKey, totalBars = 220): ReplayOhlcBar[] {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const key = `${clean}:${timeframe}`;
    const existing = this.barStore.get(key);
    if (existing && existing.length >= totalBars) {
      return existing;
    }

    const inst = this.instrumentsBySymbol.get(clean);
    if (!inst) throw new Error(`UNKNOWN_INSTRUMENT: ${symbol}`);

    const intervalUs = TIMEFRAME_US[timeframe];
    const anchor = BASE_ANCHOR_PRICES[clean] ?? 1.0;
    const rand = mulberry32(hashSeed(`qf-fx-v1:${clean}:${timeframe}`));
    const tfScale = Math.sqrt(intervalUs / TIMEFRAME_US['1h']);
    const baseVol =
      inst.asset_class === 'CRYPTO_SPOT'
        ? anchor * 0.0065
        : inst.asset_class === 'XAUUSD_GOLD'
          ? anchor * 0.0028
          : inst.asset_class === 'ID_EQUITIES_IDX'
            ? anchor * 0.0055
            : anchor * 0.0014;
    const stepVol = baseVol * tfScale;
    const spreadPrice = roundTo(inst.default_spread_pips * inst.pip_size, inst.price_precision);

    // Build deterministic series ending at replayOriginUs
    const startTs = this.replayOriginUs - (totalBars - 1) * intervalUs;
    const bars: ReplayOhlcBar[] = [];
    let prev = anchor * (1 - 0.008);

    for (let i = 0; i < totalBars; i++) {
      const barStart = startTs + i * intervalUs;
      const barEnd = barStart + intervalUs;
      const utcHour = Math.floor(((barEnd % 86_400_000_000) + 86_400_000_000) % 86_400_000_000 / 3_600_000_000);
      // Realistic session volatility boost during London–NY overlap (13-17 UTC)
      const sessionBoost = utcHour >= 13 && utcHour < 17 ? 1.38 : utcHour >= 8 && utcHour < 20 ? 1.1 : 0.72;
      const meanPull = (anchor - prev) * 0.025;
      const shock = (rand() - 0.495) * stepVol * 2.1 * sessionBoost;

      const open = roundTo(prev, inst.price_precision);
      const close = roundTo(Math.max(inst.pip_size * 10, open + meanPull + shock), inst.price_precision);
      const wickUp = rand() * stepVol * 0.9 * sessionBoost;
      const wickDown = rand() * stepVol * 0.9 * sessionBoost;
      const high = roundTo(Math.max(open, close) + wickUp, inst.price_precision);
      const low = roundTo(Math.max(inst.pip_size * 5, Math.min(open, close) - wickDown), inst.price_precision);
      const volume = Math.round((800 + rand() * 3200) * sessionBoost);

      bars.push({
        symbol: clean,
        timeframe,
        start_time_us: barStart,
        timestamp_us: barEnd,
        open,
        high,
        low,
        close,
        volume,
        spread_price: spreadPrice,
      });
      prev = close;
    }

    this.barStore.set(key, bars);
    this.stepOffset.set(key, 0);
    return bars;
  }

  /**
   * Advance deterministic offline replay by 1 bar for `symbol` + `timeframe`,
   * updating the active Bid/Ask quote and returning the new bar for broker evaluation.
   */
  stepReplayBar(symbol: string, timeframe: TimeframeKey): ReplayOhlcBar {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inst = this.instrumentsBySymbol.get(clean);
    if (!inst) throw new Error(`UNKNOWN_INSTRUMENT: ${symbol}`);

    const bars = this.ensureOfflineSeries(clean, timeframe);
    const key = `${clean}:${timeframe}`;
    const step = (this.stepOffset.get(key) ?? 0) + 1;
    this.stepOffset.set(key, step);

    const last = bars[bars.length - 1];
    const intervalUs = TIMEFRAME_US[timeframe];
    const rand = mulberry32(hashSeed(`qf-step:${clean}:${timeframe}:${step}`));
    const anchor = BASE_ANCHOR_PRICES[clean] ?? last.close;
    const tfScale = Math.sqrt(intervalUs / TIMEFRAME_US['1h']);
    const baseVol =
      inst.asset_class === 'CRYPTO_SPOT'
        ? anchor * 0.007
        : inst.asset_class === 'XAUUSD_GOLD'
          ? anchor * 0.0032
          : inst.asset_class === 'ID_EQUITIES_IDX'
            ? anchor * 0.006
            : anchor * 0.0017;
    const stepVol = baseVol * tfScale;

    const nextStart = last.timestamp_us;
    const nextEnd = nextStart + intervalUs;
    const open = last.close;
    const drift = (anchor - open) * 0.015;
    const shock = (rand() - 0.495) * stepVol * 2.4;
    const close = roundTo(Math.max(inst.pip_size * 10, open + drift + shock), inst.price_precision);
    const high = roundTo(Math.max(open, close) + rand() * stepVol * 1.15, inst.price_precision);
    const low = roundTo(Math.max(inst.pip_size * 5, Math.min(open, close) - rand() * stepVol * 1.15), inst.price_precision);
    const volume = Math.round(950 + rand() * 3400);

    // Subtle realistic spread variation around default
    const spreadPips = roundTo(
      Math.max(0.4, inst.default_spread_pips * (0.85 + rand() * 0.35)),
      1,
    );
    const spreadPrice = roundTo(spreadPips * inst.pip_size, inst.price_precision);

    const newBar: ReplayOhlcBar = {
      symbol: clean,
      timeframe,
      start_time_us: nextStart,
      timestamp_us: nextEnd,
      open,
      high,
      low,
      close,
      volume,
      spread_price: spreadPrice,
    };

    bars.push(newBar);
    if (bars.length > 600) {
      bars.shift();
    }

    this.updateQuoteFromBar(inst, bars, 'OFFLINE_REPLAY');
    return newBar;
  }

  resetReplay(symbol?: string): void {
    if (symbol) {
      const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      for (const key of [...this.barStore.keys()]) {
        if (key.startsWith(`${clean}:`)) {
          this.barStore.delete(key);
          this.stepOffset.delete(key);
        }
      }
      this.ensureOfflineSeries(clean, '1h');
      this.refreshOfflineQuoteFromSeries(clean, '1h');
    } else {
      this.barStore.clear();
      this.stepOffset.clear();
      for (const inst of this.instrumentsBySymbol.values()) {
        this.ensureOfflineSeries(inst.symbol, '1h');
        this.refreshOfflineQuoteFromSeries(inst.symbol, '1h');
      }
    }
  }

  /**
   * Fetch candles (LIVE_PUBLIC when online + enabled, otherwise deterministic OFFLINE_REPLAY).
   */
  async getCandles(
    symbol: string,
    timeframe: TimeframeKey,
    limit = 200,
  ): Promise<{ readonly bars: ReplayOhlcBar[]; readonly source: FeedMode; readonly live_error: string | null }> {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inst = this.instrumentsBySymbol.get(clean);
    if (!inst) throw new Error(`UNKNOWN_INSTRUMENT: ${symbol}`);

    if (this.mode === 'LIVE_PUBLIC' && this.allowLiveNetwork) {
      const key = `${clean}:${timeframe}`;
      const cachedAt = this.liveFetchedAtMs.get(key) ?? 0;
      const nowMs = Date.now();
      const existing = this.barStore.get(key);

      if (existing && existing.length > 0 && nowMs - cachedAt < 12_000) {
        return { bars: existing.slice(-limit), source: 'LIVE_PUBLIC', live_error: null };
      }

      try {
        const liveBars = await this.fetchLiveCandlesReadOnly(inst, timeframe, limit);
        if (liveBars.length >= 20) {
          this.barStore.set(key, liveBars);
          this.liveFetchedAtMs.set(key, nowMs);
          this.updateQuoteFromBar(inst, liveBars, 'LIVE_PUBLIC');
          this.lastLiveError = null;
          return { bars: liveBars.slice(-limit), source: 'LIVE_PUBLIC', live_error: null };
        }
      } catch (err) {
        this.lastLiveError = err instanceof Error ? err.message : String(err);
      }
    }

    const offlineBars = this.ensureOfflineSeries(clean, timeframe, Math.max(220, limit));
    this.updateQuoteFromBar(inst, offlineBars, 'OFFLINE_REPLAY');
    return {
      bars: offlineBars.slice(-limit),
      source: 'OFFLINE_REPLAY',
      live_error: this.lastLiveError,
    };
  }

  /**
   * Refresh live quotes across key symbols when LIVE_PUBLIC is enabled (non-blocking fallback).
   */
  async refreshLiveQuotesIfEnabled(): Promise<void> {
    if (this.mode !== 'LIVE_PUBLIC' || !this.allowLiveNetwork) return;

    const tasks = [...this.instrumentsBySymbol.values()].map(async (inst) => {
      try {
        const binanceSym = BINANCE_PUBLIC_SYMBOLS[inst.symbol];
        if (binanceSym && (inst.symbol === 'BTCUSDT' || inst.symbol === 'XAUUSD')) {
          const res = await this.fetchWithTimeout(
            `https://api.binance.com/api/v3/ticker/bookTicker?symbol=${binanceSym}`,
            3500,
          );
          if (res.ok) {
            const data = (await res.json()) as { bidPrice?: string; askPrice?: string };
            const bid = Number(data.bidPrice);
            const ask = Number(data.askPrice);
            if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid) {
              const prev = this.quotes.get(inst.symbol);
              const spreadPrice = roundTo(ask - bid, inst.price_precision);
              const spreadPips = roundTo(spreadPrice / inst.pip_size, 1);
              this.quotes.set(inst.symbol, {
                symbol: inst.symbol,
                bid: roundTo(bid, inst.price_precision),
                ask: roundTo(ask, inst.price_precision),
                mid: roundTo((bid + ask) / 2, inst.price_precision),
                spread_price: spreadPrice,
                spread_pips: spreadPips,
                change_pct_24h: prev?.change_pct_24h ?? 0,
                high_24h: Math.max(prev?.high_24h ?? bid, bid),
                low_24h: Math.min(prev?.low_24h ?? bid, bid),
                timestamp_us: Date.now() * 1000,
                source: 'LIVE_PUBLIC',
              });
              return;
            }
          }
        }

        // Read-only Yahoo Finance public quote/chart for FX Majors, Crosses, & IDX
        const yahooSym = YAHOO_PUBLIC_SYMBOLS[inst.symbol];
        if (yahooSym) {
          const res = await this.fetchWithTimeout(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=5m&range=1d`,
            3500,
          );
          if (res.ok) {
            const json = (await res.json()) as {
              chart?: {
                result?: Array<{
                  meta?: {
                    regularMarketPrice?: number;
                    chartPreviousClose?: number;
                    regularMarketDayHigh?: number;
                    regularMarketDayLow?: number;
                  };
                }>;
              };
            };
            const meta = json.chart?.result?.[0]?.meta;
            const price = meta?.regularMarketPrice;
            if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
              const spreadPrice = roundTo(
                inst.default_spread_pips * inst.pip_size,
                inst.price_precision,
              );
              const bid = roundTo(price, inst.price_precision);
              const ask = roundTo(price + spreadPrice, inst.price_precision);
              const prevClose = meta?.chartPreviousClose ?? price;
              const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
              this.quotes.set(inst.symbol, {
                symbol: inst.symbol,
                bid,
                ask,
                mid: roundTo((bid + ask) / 2, inst.price_precision),
                spread_price: spreadPrice,
                spread_pips: inst.default_spread_pips,
                change_pct_24h: roundTo(changePct, 2),
                high_24h: roundTo(meta?.regularMarketDayHigh ?? bid, inst.price_precision),
                low_24h: roundTo(meta?.regularMarketDayLow ?? bid, inst.price_precision),
                timestamp_us: Date.now() * 1000,
                source: 'LIVE_PUBLIC',
              });
            }
          }
        }
      } catch (err) {
        this.lastLiveError = err instanceof Error ? err.message : String(err);
      }
    });

    await Promise.allSettled(tasks);
  }

  private async fetchLiveCandlesReadOnly(
    inst: FxInstrumentMeta,
    timeframe: TimeframeKey,
    limit: number,
  ): Promise<ReplayOhlcBar[]> {
    const spreadPrice = roundTo(inst.default_spread_pips * inst.pip_size, inst.price_precision);
    const intervalUs = TIMEFRAME_US[timeframe];

    // 1. Binance Public Klines for Crypto / PAXG
    const binanceSym = BINANCE_PUBLIC_SYMBOLS[inst.symbol];
    if (binanceSym && inst.symbol === 'BTCUSDT') {
      const url = `https://api.binance.com/api/v3/klines?symbol=${binanceSym}&interval=${timeframe}&limit=${Math.min(limit, 300)}`;
      const res = await this.fetchWithTimeout(url, 4500);
      if (res.ok) {
        const raw = (await res.json()) as Array<[number, string, string, string, string, string, number]>;
        return raw
          .map((k) => ({
            symbol: inst.symbol,
            timeframe,
            start_time_us: Number(k[0]) * 1000,
            timestamp_us: (Number(k[6]) + 1) * 1000,
            open: roundTo(Number(k[1]), inst.price_precision),
            high: roundTo(Number(k[2]), inst.price_precision),
            low: roundTo(Number(k[3]), inst.price_precision),
            close: roundTo(Number(k[4]), inst.price_precision),
            volume: Number(k[5]),
            spread_price: spreadPrice,
          }))
          .filter((b) => Number.isFinite(b.open) && b.open > 0 && b.high >= b.low);
      }
    }

    // 2. Yahoo Finance Public Chart JSON for Forex Majors, Crosses, XAUUSD, & IDX
    const yahooSym = YAHOO_PUBLIC_SYMBOLS[inst.symbol];
    if (!yahooSym) return [];
    const cfg = YAHOO_INTERVAL_MAP[timeframe];
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=${cfg.interval}&range=${cfg.range}`;
    const res = await this.fetchWithTimeout(url, 4500);
    if (!res.ok) {
      throw new Error(`PUBLIC_FEED_HTTP_${res.status}`);
    }
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0];
    if (!q || timestamps.length === 0) return [];

    const bars: ReplayOhlcBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(c) ||
        o <= 0 ||
        c <= 0
      ) {
        continue;
      }
      const startUs = timestamps[i] * 1_000_000;
      const hi = Math.max(o, h, l, c);
      const lo = Math.min(o, h, l, c);
      bars.push({
        symbol: inst.symbol,
        timeframe,
        start_time_us: startUs,
        timestamp_us: startUs + intervalUs,
        open: roundTo(o, inst.price_precision),
        high: roundTo(hi, inst.price_precision),
        low: roundTo(lo, inst.price_precision),
        close: roundTo(c, inst.price_precision),
        volume: Math.max(1, Math.round(Number(q.volume?.[i] ?? 1000))),
        spread_price: spreadPrice,
      });
    }
    return bars.slice(-limit);
  }

  private async fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'QuantForge-PaperResearch/0.10 (Read-Only Educational Client)',
          Accept: 'application/json',
        },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private refreshOfflineQuoteFromSeries(symbol: string, timeframe: TimeframeKey): void {
    const inst = this.instrumentsBySymbol.get(symbol);
    if (!inst) return;
    const bars = this.ensureOfflineSeries(symbol, timeframe);
    this.updateQuoteFromBar(inst, bars, 'OFFLINE_REPLAY');
  }

  private updateQuoteFromBar(
    inst: FxInstrumentMeta,
    bars: readonly ReplayOhlcBar[],
    source: FeedMode,
  ): void {
    const last = bars[bars.length - 1];
    if (!last) return;
    const lookback = bars[Math.max(0, bars.length - 25)] ?? bars[0];
    const slice24 = bars.slice(-24);
    const high24 = Math.max(...slice24.map((b) => b.high));
    const low24 = Math.min(...slice24.map((b) => b.low));
    const changePct =
      lookback.close > 0 ? ((last.close - lookback.close) / lookback.close) * 100 : 0;
    const bid = roundTo(last.close, inst.price_precision);
    const ask = roundTo(last.close + last.spread_price, inst.price_precision);
    const spreadPips = roundTo(last.spread_price / inst.pip_size, 1);

    this.quotes.set(inst.symbol, {
      symbol: inst.symbol,
      bid,
      ask,
      mid: roundTo((bid + ask) / 2, inst.price_precision),
      spread_price: last.spread_price,
      spread_pips: spreadPips,
      change_pct_24h: roundTo(changePct, 2),
      high_24h: roundTo(high24, inst.price_precision),
      low_24h: roundTo(low24, inst.price_precision),
      timestamp_us: last.timestamp_us,
      source,
    });
  }
}
