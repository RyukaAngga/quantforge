import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { MetaLabelCandidate, HypothesisDirection } from '../types.js';

export interface EveryBarStrideOptions {
  readonly stride: number;
  readonly startIndex?: number;
  readonly endIndexExclusive?: number;
}

export const EVERY_BAR_PATTERN_ID = 'EVERY_BAR_STRIDE' as const;

/**
 * EveryBarCandidateBuilder — PREREG-001 Section 7.4 / Section 12 System 1 Ablation Generator.
 *
 * Emits LONG and SHORT candidates every `stride` bars (`startIndex, startIndex + stride, ...`)
 * without any pattern pre-filter (`pattern = ''`, so pattern features are neutral 0).
 */
export class EveryBarCandidateBuilder {
  buildCandidatesWithStride(
    candles: readonly CanonicalCandleEvent[],
    options: EveryBarStrideOptions,
  ): MetaLabelCandidate[] {
    const { stride, startIndex = 0, endIndexExclusive = candles.length } = options;
    if (!Number.isSafeInteger(stride) || stride < 1) {
      throw new Error(
        `INVALID_STRIDE: stride must be a positive safe integer (received: ${String(stride)})`,
      );
    }
    if (!Number.isSafeInteger(startIndex) || startIndex < 0) {
      throw new Error(
        `INVALID_START_INDEX: startIndex must be a non-negative safe integer (received: ${String(startIndex)})`,
      );
    }

    const limit = Math.min(candles.length, endIndexExclusive);
    const out: MetaLabelCandidate[] = [];
    const directions: readonly HypothesisDirection[] = ['LONG', 'SHORT'];

    for (let i = startIndex; i < limit; i += stride) {
      const candle = candles[i];
      const ts = candle.timestamps.event_time;
      const match_id = `eb_stride${stride}_${candle.instrument}_${candle.interval}_${ts}`;
      for (const direction of directions) {
        out.push({
          candidate_id: `mc_${match_id}_${direction}`,
          match_id,
          pattern_id: EVERY_BAR_PATTERN_ID,
          pattern: '',
          direction,
          candidate_timestamp_us: ts,
          candidate_candle_index: i,
          instrument: candle.instrument,
          interval: candle.interval,
          source_event_ids: [candle.event_id],
        });
      }
    }

    return out;
  }
}
