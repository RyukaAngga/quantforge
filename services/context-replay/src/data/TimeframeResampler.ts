/**
 * QuantForge Phase 9 (Bagian 1) — Deterministic Multi-Timeframe OHLCV Resampler (1m -> 15m / 1h / 4h).
 *
 * Aligns bars strictly to UTC epoch bucket boundaries (`bucketStart = floor(start_time / targetUs) * targetUs`),
 * requires monotonic closed input candles, excludes incomplete boundary buckets when `require_complete_buckets`
 * is true (default), and preserves exact OHLC invariants without floating-point drift on open/close/high/low.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { deepFreeze } from '@quantforge/signal-engine';
import {
  REPLAY_TIMEFRAME_US,
  type ResampleResult,
  type SupportedReplayTimeframe,
} from '../types.js';

export interface ResampleOptions {
  /** Target replay timeframe: '15m' | '1h' | '4h'. */
  readonly target_timeframe: SupportedReplayTimeframe;
  /** Minimum fraction of expected source bars inside a bucket to emit it (default: 1.0 = full bucket only). */
  readonly min_bucket_fill_ratio?: number;
}

function inferSourceIntervalUs(candles: readonly CanonicalCandleEvent[]): number {
  const first = candles[0];
  const span = first.end_time - first.start_time;
  if (!Number.isSafeInteger(span) || span <= 0) {
    throw new Error(`INVALID_SOURCE_INTERVAL: non-positive candle span (${String(span)})`);
  }
  return span;
}

/**
 * Resamples strictly monotonic closed candles into target timeframe ('15m' | '1h' | '4h').
 * If source candles are already at the target interval, validates & returns a deeply frozen copy.
 */
export function resampleCandlesToTimeframe(
  candles: readonly CanonicalCandleEvent[],
  options: ResampleOptions,
): Readonly<ResampleResult> {
  const targetTf = options.target_timeframe;
  const targetUs = REPLAY_TIMEFRAME_US[targetTf];
  if (!targetUs) {
    throw new Error(`UNSUPPORTED_TIMEFRAME: ${String(targetTf)}`);
  }

  const minFillRatio = options.min_bucket_fill_ratio ?? 1.0;
  if (!Number.isFinite(minFillRatio) || minFillRatio <= 0 || minFillRatio > 1.0) {
    throw new Error(
      `INVALID_RESAMPLE_OPTION: min_bucket_fill_ratio must be in (0, 1] (received: ${String(minFillRatio)})`,
    );
  }

  if (candles.length === 0) {
    return deepFreeze({
      target_timeframe: targetTf,
      target_interval_us: targetUs,
      source_candle_count: 0,
      output_candle_count: 0,
      dropped_incomplete_buckets: 0,
      full_buckets: 0,
      completeness_ratio: 1,
      candles: [],
    });
  }

  const sourceIntervalUs = inferSourceIntervalUs(candles);
  if (targetUs < sourceIntervalUs) {
    throw new Error(
      `INVALID_DOWNSAMPLE: target timeframe ${targetTf} (${targetUs} us) is smaller than source interval (${sourceIntervalUs} us)`,
    );
  }
  if (targetUs % sourceIntervalUs !== 0) {
    throw new Error(
      `UNALIGNED_TIMEFRAME_RATIO: target (${targetUs} us) is not an integer multiple of source (${sourceIntervalUs} us)`,
    );
  }

  // Validate monotonic non-overlapping ordering, span consistency, bucket containment, closed status, & OHLCV
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c.is_closed) {
      throw new Error(`UNCLOSED_CANDLE: source candle[${i}] (${c.event_id}) has is_closed=false`);
    }
    const span = c.end_time - c.start_time;
    if (!Number.isSafeInteger(c.start_time) || !Number.isSafeInteger(c.end_time) || span !== sourceIntervalUs) {
      throw new Error(
        `INVALID_CANDLE_SPAN: candle[${i}] (${c.event_id}) span (${span}) !== expected (${sourceIntervalUs})`,
      );
    }
    if (i > 0 && c.start_time < candles[i - 1].end_time) {
      throw new Error(
        `NON_MONOTONIC_CANDLES: candle[${i}].start_time (${c.start_time}) < prev.end_time (${candles[i - 1].end_time})`,
      );
    }
    const bStart = Math.floor(c.start_time / targetUs) * targetUs;
    if (c.end_time > bStart + targetUs) {
      throw new Error(
        `UNALIGNED_BUCKET_BOUNDARY: candle[${i}] (${c.event_id}) [${c.start_time}, ${c.end_time}] straddles UTC bucket boundary ${bStart + targetUs}`,
      );
    }

    const oNum = Number(c.open);
    const hNum = Number(c.high);
    const lNum = Number(c.low);
    const cNum = Number(c.close);
    const vNum = Number(c.volume);
    const qRaw = c.quote_volume === undefined ? 0 : Number(c.quote_volume);
    if (
      !Number.isFinite(oNum) ||
      oNum <= 0 ||
      !Number.isFinite(hNum) ||
      hNum <= 0 ||
      !Number.isFinite(lNum) ||
      lNum <= 0 ||
      !Number.isFinite(cNum) ||
      cNum <= 0 ||
      lNum > hNum ||
      oNum < lNum ||
      oNum > hNum ||
      cNum < lNum ||
      cNum > hNum ||
      !Number.isFinite(vNum) ||
      vNum < 0 ||
      !Number.isFinite(qRaw) ||
      qRaw < 0
    ) {
      throw new Error(`INVALID_OHLCV_VALUE: invalid OHLCV invariants in candle[${i}] (${c.event_id})`);
    }
  }

  const barsPerBucket = targetUs / sourceIntervalUs;
  if (barsPerBucket === 1) {
    const copied = candles.map((c) => deepFreeze({ ...c, interval: targetTf }));
    return deepFreeze({
      target_timeframe: targetTf,
      target_interval_us: targetUs,
      source_candle_count: candles.length,
      output_candle_count: copied.length,
      dropped_incomplete_buckets: 0,
      full_buckets: copied.length,
      completeness_ratio: 1,
      candles: copied,
    });
  }

  const minBarsRequired = Math.ceil(barsPerBucket * minFillRatio - 1e-12);

  interface BucketAcc {
    bucketStart: number;
    bucketEnd: number;
    count: number;
    first: CanonicalCandleEvent;
    last: CanonicalCandleEvent;
    highNum: number;
    highStr: string;
    lowNum: number;
    lowStr: string;
    volume: number;
    quoteVolume: number;
    tradeCount: number;
    anySynthetic: boolean;
  }

  const buckets: BucketAcc[] = [];
  let current: BucketAcc | null = null;

  for (const c of candles) {
    const bStart = Math.floor(c.start_time / targetUs) * targetUs;
    const hNum = Number(c.high);
    const lNum = Number(c.low);
    const vol = Number(c.volume);
    const qVol = Number(c.quote_volume ?? 0);

    if (!Number.isFinite(hNum) || !Number.isFinite(lNum) || !Number.isFinite(vol) || vol < 0) {
      throw new Error(`INVALID_OHLCV_VALUE: non-finite or negative value in candle ${c.event_id}`);
    }

    if (current === null || current.bucketStart !== bStart) {
      if (current !== null) buckets.push(current);
      current = {
        bucketStart: bStart,
        bucketEnd: bStart + targetUs,
        count: 1,
        first: c,
        last: c,
        highNum: hNum,
        highStr: c.high,
        lowNum: lNum,
        lowStr: c.low,
        volume: vol,
        quoteVolume: qVol,
        tradeCount: c.trade_count ?? 0,
        anySynthetic: Boolean(c.is_synthetic),
      };
    } else {
      current.count++;
      current.last = c;
      if (hNum > current.highNum) {
        current.highNum = hNum;
        current.highStr = c.high;
      }
      if (lNum < current.lowNum) {
        current.lowNum = lNum;
        current.lowStr = c.low;
      }
      current.volume += vol;
      current.quoteVolume += qVol;
      current.tradeCount += c.trade_count ?? 0;
      if (c.is_synthetic) current.anySynthetic = true;
    }
  }
  if (current !== null) buckets.push(current);

  const output: Readonly<CanonicalCandleEvent>[] = [];
  let droppedIncomplete = 0;
  let fullBuckets = 0;

  for (let idx = 0; idx < buckets.length; idx++) {
    const b = buckets[idx];
    if (b.count < minBarsRequired) {
      droppedIncomplete++;
      continue;
    }
    if (b.count === barsPerBucket) {
      fullBuckets++;
    }
    output.push(
      deepFreeze({
        event_id: `resampled_${b.first.instrument}_${targetTf}_${b.bucketStart}`,
        event_type: 'CANDLE',
        provider: b.first.provider,
        instrument: b.first.instrument,
        interval: targetTf,
        start_time: b.bucketStart,
        end_time: b.bucketEnd,
        open: b.first.open,
        high: b.highStr,
        low: b.lowStr,
        close: b.last.close,
        volume: b.volume.toFixed(6),
        quote_volume: b.quoteVolume.toFixed(6),
        trade_count: b.tradeCount,
        is_closed: true,
        is_synthetic: b.anySynthetic,
        timestamps: {
          event_time: b.bucketEnd,
          ingest_time: b.bucketEnd,
          receive_time: b.bucketEnd,
          process_time: b.bucketEnd,
        },
      }),
    );
  }

  const completenessRatio =
    buckets.length > 0 ? Number((output.length / buckets.length).toFixed(6)) : 1;

  return deepFreeze({
    target_timeframe: targetTf,
    target_interval_us: targetUs,
    source_candle_count: candles.length,
    output_candle_count: output.length,
    dropped_incomplete_buckets: droppedIncomplete,
    full_buckets: fullBuckets,
    completeness_ratio: completenessRatio,
    candles: output,
  });
}
