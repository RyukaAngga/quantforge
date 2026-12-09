/**
 * QuantForge Phase 9 (Bagian 1) — HistoricalContextReplayer.
 *
 * Replays historical (candles, raw_context_items) chronologically under a realistic
 * AvailabilityLagPolicy so archived headlines NEVER appear earlier than real-time
 * ingestion would permit. Produces deeply frozen ContextFusedSnapshots + a strict
 * ReplayCausalityAudit + canonical SHA-256 replay_hash.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type { IndicatorConfigOptions } from '@quantforge/strategy-lab';
import {
  DeterministicContextClassifier,
  SourceReliabilityRegistry,
  type ContextAssetClass,
  type ContextEngineConfigOptions,
  type RawContextItem,
} from '@quantforge/context-intelligence';
import {
  ContextAwareFeatureEngine,
  sanitizeAndClassifyContextBatch,
  type ContextFusionConfigOptions,
} from '@quantforge/context-fusion';
import {
  applyAvailabilityLagPolicy,
  createReplayConfig,
} from '../config/ReplayConfig.js';
import { resampleCandlesToTimeframe } from '../data/TimeframeResampler.js';
import type {
  HistoricalContextReplayOutput,
  ReplayConfig,
  ReplayConfigOptions,
  SupportedReplayTimeframe,
} from '../types.js';

export interface HistoricalReplayInput {
  readonly dataset_identity: string;
  readonly candles: readonly CanonicalCandleEvent[];
  readonly raw_context_items: readonly RawContextItem[];
  readonly target_asset: ContextAssetClass;
  /** Optional target timeframe to resample source candles into ('15m' | '1h' | '4h'). */
  readonly target_timeframe?: SupportedReplayTimeframe;
  readonly min_bucket_fill_ratio?: number;
  readonly replay_config?: ReplayConfigOptions | ReplayConfig;
  readonly fusion_config?: ContextFusionConfigOptions;
  readonly indicator_config?: IndicatorConfigOptions;
  readonly context_config?: ContextEngineConfigOptions;
}

export class HistoricalContextReplayer {
  public replay(input: HistoricalReplayInput): Readonly<HistoricalContextReplayOutput> {
    if (input.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: HistoricalContextReplayer requires at least one candle');
    }

    const replayCfg = createReplayConfig(input.replay_config);

    // 1. Optional deterministic multi-timeframe resampling (e.g., 1m -> 15m/1h/4h)
    const activeCandles: readonly Readonly<CanonicalCandleEvent>[] = input.target_timeframe
      ? resampleCandlesToTimeframe(input.candles, {
          target_timeframe: input.target_timeframe,
          min_bucket_fill_ratio: input.min_bucket_fill_ratio,
        }).candles
      : input.candles;

    if (activeCandles.length === 0) {
      throw new Error(
        'EMPTY_RESAMPLED_CANDLES: no complete buckets remained after resampling to target timeframe',
      );
    }

    // 2. Enforce realistic AvailabilityLagPolicy on every historical context item
    const lagBatch = applyAvailabilityLagPolicy(input.raw_context_items, replayCfg.lag_policy);

    const effectiveSafetyMargin =
      input.replay_config?.decision_safety_margin_us !== undefined
        ? replayCfg.decision_safety_margin_us
        : (input.fusion_config?.decision_safety_margin_us ?? replayCfg.decision_safety_margin_us);

    // Count items whose effective availability lies strictly AFTER the final decision cutoff
    const lastDecisionCutoff =
      activeCandles[activeCandles.length - 1].end_time - effectiveSafetyMargin;
    let futureItemsExcluded = 0;
    for (const item of lagBatch.items) {
      const effAvail = item.available_timestamp_us ?? item.published_timestamp_us;
      if (effAvail > lastDecisionCutoff) {
        futureItemsExcluded++;
      }
    }

    // 3. Execute strictly causal Phase 8 ContextAwareFeatureEngine
    const fusionEngine = new ContextAwareFeatureEngine({
      fusion_config: {
        ...(input.fusion_config ?? {}),
        decision_safety_margin_us: effectiveSafetyMargin,
      },
      indicator_config: input.indicator_config,
      context_config: input.context_config,
    });

    const fusedBatch = fusionEngine.computeBatch({
      candles: activeCandles,
      raw_context_items: lagBatch.items,
      target_asset: input.target_asset,
    });

    // 4. Independent Causality Audit across every bar & top event ID
    const classifier = new DeterministicContextClassifier(new SourceReliabilityRegistry());
    const auditedBatch = sanitizeAndClassifyContextBatch(
      lagBatch.items,
      classifier,
      fusedBatch.fusion_config,
    );
    const availByEventId = new Map<string, number>();
    for (const ev of auditedBatch.events) {
      availByEventId.set(ev.context_event_id, ev.available_timestamp_us);
    }

    let maxViolationUs = 0;
    for (let i = 0; i < fusedBatch.snapshots.length; i++) {
      const snap = fusedBatch.snapshots[i];
      const expectedCutoff = activeCandles[i].end_time - effectiveSafetyMargin;
      if (snap.context_snapshot.timestamp_us > expectedCutoff) {
        const diff = snap.context_snapshot.timestamp_us - expectedCutoff;
        if (diff > maxViolationUs) maxViolationUs = diff;
      }
      for (const evId of snap.context_snapshot.top_event_ids) {
        const evAvail = availByEventId.get(evId);
        if (evAvail !== undefined && evAvail > expectedCutoff) {
          const diff = evAvail - expectedCutoff;
          if (diff > maxViolationUs) maxViolationUs = diff;
        }
      }
    }

    if (maxViolationUs > 0) {
      throw new Error(
        `REPLAY_CAUSALITY_VIOLATION: observed future context leak of ${maxViolationUs} us`,
      );
    }

    const audit = deepFreeze({
      total_bars_replayed: activeCandles.length,
      total_input_context_items: lagBatch.total_input_items,
      lag_padded_items_count: lagBatch.lag_padded_items_count,
      already_lagged_items_count: lagBatch.already_lagged_items_count,
      future_items_excluded_count: futureItemsExcluded,
      max_observed_event_age_violation_us: maxViolationUs,
      causality_verified: maxViolationUs === 0,
      sanitization_stats: fusedBatch.sanitization_stats,
    });

    const replayHash = sha256Hex(
      canonicalSerialize({
        dataset_identity: input.dataset_identity,
        instrument: activeCandles[0].instrument,
        interval: activeCandles[0].interval,
        target_asset: input.target_asset,
        replay_config_hash: replayCfg.replay_config_hash,
        fusion_config_hash: fusedBatch.fusion_config.fusion_config_hash,
        audit,
        snapshot_hashes: fusedBatch.snapshots.map((s) => s.fused_snapshot_hash),
      }),
    );

    return deepFreeze({
      dataset_identity: input.dataset_identity,
      instrument: activeCandles[0].instrument,
      interval: activeCandles[0].interval,
      target_asset: input.target_asset,
      replay_config_hash: replayCfg.replay_config_hash,
      fusion_config_hash: fusedBatch.fusion_config.fusion_config_hash,
      candles: activeCandles,
      adjusted_items: lagBatch.items,
      snapshots: fusedBatch.snapshots,
      audit,
      replay_hash: replayHash,
    });
  }
}
