/**
 * Shared Deterministic Test Fixtures for QuantForge Phase 6 Test Suites.
 *
 * Strictly zero Date.now(), zero new Date(), zero Math.random().
 * Reuses Phase 1-5 domain schemas directly.
 */

import type {
  CanonicalCandleEvent,
  CanonicalTradeEvent,
} from '@quantforge/event-schema';
import type {
  HypothesisDirection,
  TargetHorizon,
  MetaLabelCandidate,
  LogisticPrediction,
  RidgePrediction,
} from '@quantforge/statistical-engine';
import type { FeatureSnapshotIdentity } from '@quantforge/signal-engine';

export const BASE_TIMESTAMP_US = 1_700_000_000_000_000;
export const ONE_MINUTE_US = 60_000_000;
export const DEFAULT_INSTRUMENT = 'BTC/USDT';
export const DEFAULT_INTERVAL = '1m';
export const DEFAULT_DATASET_IDENTITY =
  'dataset_btcusdt_1m_v1_0000000000000000000000000000000000000000';
export const DEFAULT_LOGISTIC_MODEL_ID =
  'mdl_logistic_000000000000000000000000000000000000000000000001';
export const DEFAULT_RIDGE_MODEL_ID =
  'mdl_ridge_0000000000000000000000000000000000000000000000000002';

export interface MakeCandleOptions {
  index: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  intervalUs?: number;
  startTimeUs?: number;
  instrument?: string;
  interval?: string;
  eventId?: string;
  isClosed?: boolean;
}

export function makeCandle(opts: MakeCandleOptions): CanonicalCandleEvent {
  const intervalUs = opts.intervalUs ?? ONE_MINUTE_US;
  const startTime =
    opts.startTimeUs ?? BASE_TIMESTAMP_US + opts.index * intervalUs;
  const endTime = startTime + intervalUs;
  const open = opts.open ?? 50_000 + opts.index * 10;
  const close = opts.close ?? open + 5;
  const high = opts.high ?? Math.max(open, close) + 2;
  const low = opts.low ?? Math.min(open, close) - 2;
  const volume = opts.volume ?? 10;
  const instrument = opts.instrument ?? DEFAULT_INSTRUMENT;
  const interval = opts.interval ?? DEFAULT_INTERVAL;

  return {
    event_id: opts.eventId ?? `cnd_${instrument}_${interval}_${opts.index}`,
    provider: 'mock',
    instrument,
    event_type: 'CANDLE',
    timestamps: {
      event_time: endTime,
      receive_time: endTime + 100,
      process_time: endTime + 200,
    },
    is_synthetic: true,
    interval,
    start_time: startTime,
    end_time: endTime,
    open: open.toFixed(8),
    high: high.toFixed(8),
    low: low.toFixed(8),
    close: close.toFixed(8),
    volume: volume.toFixed(8),
    quote_volume: (volume * close).toFixed(8),
    trade_count: 10,
    is_closed: opts.isClosed ?? true,
  };
}

export function makeCandleSeries(
  count: number,
  options?: {
    basePrice?: number;
    stepDelta?: number;
    intervalUs?: number;
    instrument?: string;
    interval?: string;
  },
): CanonicalCandleEvent[] {
  const basePrice = options?.basePrice ?? 50_000;
  const stepDelta = options?.stepDelta ?? 10;
  const intervalUs = options?.intervalUs ?? ONE_MINUTE_US;
  const candles: CanonicalCandleEvent[] = [];

  for (let i = 0; i < count; i++) {
    const open = basePrice + i * stepDelta;
    const close = open + stepDelta * 0.5;
    candles.push(
      makeCandle({
        index: i,
        open,
        close,
        intervalUs,
        instrument: options?.instrument,
        interval: options?.interval,
      }),
    );
  }
  return candles;
}

export interface MakeTradeOptions {
  tradeId: string;
  eventTimeUs: number;
  price?: string;
  quantity?: string;
  side?: 'BUY' | 'SELL';
  instrument?: string;
  eventId?: string;
}

export function makeTrade(opts: MakeTradeOptions): CanonicalTradeEvent {
  const price = opts.price ?? '50000.00000000';
  const quantity = opts.quantity ?? '0.50000000';
  const quoteQty = (Number(price) * Number(quantity)).toFixed(8);
  const instrument = opts.instrument ?? DEFAULT_INSTRUMENT;
  return {
    event_id: opts.eventId ?? `trd_${instrument}_${opts.tradeId}_${opts.eventTimeUs}`,
    provider: 'mock',
    instrument,
    event_type: 'TRADE',
    timestamps: {
      event_time: opts.eventTimeUs,
      receive_time: opts.eventTimeUs + 50,
      process_time: opts.eventTimeUs + 100,
    },
    is_synthetic: true,
    trade_id: opts.tradeId,
    price,
    quantity,
    quote_quantity: quoteQty,
    side: opts.side ?? 'BUY',
    is_buyer_maker: (opts.side ?? 'BUY') === 'SELL',
  };
}

export function makeFeatureSnapshot(
  candleIndex: number,
  candle: CanonicalCandleEvent,
  overrides?: Partial<FeatureSnapshotIdentity>,
): FeatureSnapshotIdentity {
  return {
    feature_snapshot_id:
      overrides?.feature_snapshot_id ?? `fsnap_${candle.instrument}_${candleIndex}`,
    feature_set_version: overrides?.feature_set_version ?? 'v1.0.0',
    dataset_identity: overrides?.dataset_identity ?? DEFAULT_DATASET_IDENTITY,
    instrument: overrides?.instrument ?? candle.instrument,
    interval: overrides?.interval ?? candle.interval,
    candle_index: overrides?.candle_index ?? candleIndex,
    timestamp_us: overrides?.timestamp_us ?? candle.timestamps.event_time,
  };
}

export function makeCandidate(
  candleIndex: number,
  candle: CanonicalCandleEvent,
  direction: HypothesisDirection = 'LONG',
  overrides?: Partial<MetaLabelCandidate>,
): MetaLabelCandidate {
  const matchId = overrides?.match_id ?? `pm_UDU_${candleIndex}`;
  return {
    candidate_id: overrides?.candidate_id ?? `mc_${matchId}_${direction}`,
    match_id: matchId,
    pattern_id: overrides?.pattern_id ?? 'pat_udu_v1',
    pattern: overrides?.pattern ?? 'UDU',
    direction,
    candidate_timestamp_us:
      overrides?.candidate_timestamp_us ?? candle.timestamps.event_time,
    candidate_candle_index: overrides?.candidate_candle_index ?? candleIndex,
    instrument: overrides?.instrument ?? candle.instrument,
    interval: overrides?.interval ?? candle.interval,
    source_event_ids: overrides?.source_event_ids ?? [candle.event_id],
  };
}

export function makeLogisticPrediction(
  candidate: MetaLabelCandidate,
  horizon: TargetHorizon = 5,
  pMeta: number = 0.65,
): LogisticPrediction {
  return {
    candidate_id: candidate.candidate_id,
    direction: candidate.direction,
    horizon,
    timestamp_us: candidate.candidate_timestamp_us,
    p_meta: pMeta,
    actual_label: null,
  };
}

export function makeRidgePrediction(
  candidate: MetaLabelCandidate,
  horizon: TargetHorizon = 5,
  predictedReturn: number = 0.0025,
): RidgePrediction {
  return {
    candidate_id: candidate.candidate_id,
    direction: candidate.direction,
    horizon,
    timestamp_us: candidate.candidate_timestamp_us,
    predicted_return: predictedReturn,
    actual_return: null,
  };
}
