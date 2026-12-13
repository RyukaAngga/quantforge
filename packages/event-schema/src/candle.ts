import { BaseMarketEvent } from './base.js';

export interface CanonicalCandleEvent extends BaseMarketEvent {
  event_type: 'CANDLE';
  /** Candle timeframe interval (e.g. '1s', '5s', '1m', '5m', '1h') */
  interval: string;
  /** Candle period start timestamp (UTC microseconds inclusive) */
  start_time: number;
  /** Candle period end timestamp (UTC microseconds exclusive) */
  end_time: number;
  /** Exact decimal open price */
  open: string;
  /** Exact decimal high price */
  high: string;
  /** Exact decimal low price */
  low: string;
  /** Exact decimal close price */
  close: string;
  /** Exact decimal base asset volume */
  volume: string;
  /** Exact decimal quote asset volume */
  quote_volume: string;
  /** Total number of trades aggregated within this candle */
  trade_count: number;
  /** Indicates whether the candle period is closed/finalized */
  is_closed: boolean;
  /** Optional taker-buy base asset volume from exchange klines (Phase 5.3 / PREREG-002) */
  taker_buy_base_volume?: string;
  /** Optional taker-buy quote asset volume from exchange klines (Phase 5.3 / PREREG-002) */
  taker_buy_quote_volume?: string;
}
