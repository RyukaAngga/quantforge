/**
 * QuantForge Phase 8 (Bagian 1) — ContextAwareFeatureEngine.
 *
 * Unites:
 *  - TechnicalIndicatorEngine (Phase 6.5 — 19 causal indicators)
 *  - ContextItemSanitizer (Phase 8 — multi-topic liveblog guard & headline/body weighting)
 *  - ContextIntelligenceEngine (Phase 7 — strictly causal available_ts <= t_close[i] - margin)
 *  - Past-only Z-score normalizer (strictly [t-W, t-1], NEVER using bar t or future bars!)
 *
 * Produces deeply frozen ContextFusedSnapshot[] with canonical SHA-256 hashes and
 * zero look-ahead leakage (proven via dual candle + news future-mutation tests).
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { NormalizationStatus } from '@quantforge/feature-engine';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import {
  NumericRingBuffer,
  TechnicalIndicatorEngine,
  type IndicatorConfigOptions,
} from '@quantforge/strategy-lab';
import {
  ContextIntelligenceEngine,
  type ContextAssetClass,
  type ContextEngineConfigOptions,
  type RawContextItem,
} from '@quantforge/context-intelligence';
import {
  FUSED_FEATURE_NAMES,
  type ContextFusedSnapshot,
  type ContextFusionConfig,
  type ContextFusionConfigOptions,
  type ContextSanitizationStats,
} from '../types.js';
import { createContextFusionConfig } from '../config/FusionConfig.js';
import { sanitizeAndClassifyContextBatch } from '../intake/ContextItemSanitizer.js';
import {
  classifyContextRegime,
  extractFusedContextFeatures,
} from './ContextFeatureExtractor.js';

const ZERO_STD_EPSILON = 1e-12;

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

/**
 * Strictly past-only rolling Z-score normalizer over [t-W, t-1].
 *  - Evaluates z_t = (x_t - mean(past W)) / std(past W) BEFORE pushing x_t into the buffer!
 *  - When past count < W -> status = 'INSUFFICIENT_HISTORY', value = null (no silent 0.0 coercion!).
 *  - When std <= 1e-12 -> z_t = 0.0 (constant past window), status = 'NORMALIZED'.
 */
class PastOnlyScalarZNormalizer {
  private readonly buf: NumericRingBuffer;

  constructor(private readonly windowSize: number) {
    this.buf = new NumericRingBuffer(windowSize);
  }

  public transformAndPush(value: number | null): {
    readonly value: number | null;
    readonly status: NormalizationStatus;
  } {
    if (value === null || !Number.isFinite(value)) {
      return { value: null, status: 'INVALID_INPUT' };
    }

    let resultValue: number | null = null;
    let status: NormalizationStatus = 'INSUFFICIENT_HISTORY';

    if (this.buf.isFull) {
      const mean = this.buf.sum() / this.windowSize;
      let sqDiff = 0;
      for (let i = 0; i < this.windowSize; i++) {
        const d = this.buf.at(i) - mean;
        sqDiff += d * d;
      }
      const std = Math.sqrt(Math.max(0, sqDiff / (this.windowSize - 1)));
      resultValue = std <= ZERO_STD_EPSILON ? 0 : normalizeZero((value - mean) / std);
      status = 'NORMALIZED';
    }

    // Push AFTER scoring so bar t NEVER contaminates its own normalization statistics
    this.buf.push(value);
    return { value: resultValue, status };
  }
}

export interface ContextFusionBatchInput {
  readonly candles: readonly CanonicalCandleEvent[];
  readonly raw_context_items: readonly RawContextItem[];
  readonly target_asset: ContextAssetClass;
}

export interface ContextFusionBatchOutput {
  readonly fusion_config: Readonly<ContextFusionConfig>;
  readonly indicator_config_hash: string;
  readonly context_config_hash: string;
  readonly sanitization_stats: Readonly<ContextSanitizationStats>;
  readonly snapshots: readonly Readonly<ContextFusedSnapshot>[];
  readonly batch_hash: string;
}

export class ContextAwareFeatureEngine {
  public readonly config: Readonly<ContextFusionConfig>;
  private readonly indicatorOptions?: IndicatorConfigOptions;
  private readonly contextOptions?: ContextEngineConfigOptions;

  constructor(params?: {
    readonly fusion_config?: ContextFusionConfigOptions | ContextFusionConfig;
    readonly indicator_config?: IndicatorConfigOptions;
    readonly context_config?: ContextEngineConfigOptions;
  }) {
    this.config = createContextFusionConfig(params?.fusion_config);
    this.indicatorOptions = params?.indicator_config;
    this.contextOptions = params?.context_config;
  }

  /**
   * Computes strictly causal, deeply frozen ContextFusedSnapshots for every finalized candle.
   */
  public computeBatch(input: ContextFusionBatchInput): Readonly<ContextFusionBatchOutput> {
    if (input.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: ContextAwareFeatureEngine requires at least one candle');
    }

    const indicatorEngine = new TechnicalIndicatorEngine(this.indicatorOptions);
    const indicatorSnapshots = indicatorEngine.computeBatch(input.candles);

    const contextEngine = new ContextIntelligenceEngine(this.contextOptions);
    const sanitized = sanitizeAndClassifyContextBatch(
      input.raw_context_items,
      contextEngine.classifier,
      this.config,
    );
    contextEngine.ingestEvents(sanitized.events);

    const contextSnapshots = contextEngine.computeSnapshotsForCandles(
      input.candles,
      input.target_asset,
      { decision_safety_margin_us: this.config.decision_safety_margin_us },
    );

    const closeHistory = new NumericRingBuffer(this.config.divergence_return_window + 1);
    const sentimentHistory = new NumericRingBuffer(this.config.sentiment_momentum_window + 1);

    const normalizers = new Map<string, PastOnlyScalarZNormalizer>();
    for (const name of FUSED_FEATURE_NAMES) {
      normalizers.set(name, new PastOnlyScalarZNormalizer(this.config.zscore_window));
    }

    const snapshots: Readonly<ContextFusedSnapshot>[] = new Array(input.candles.length);

    for (let i = 0; i < input.candles.length; i++) {
      const ind = indicatorSnapshots[i];
      const ctx = contextSnapshots[i];

      closeHistory.push(ind.close);
      sentimentHistory.push(ctx.asset_sentiment_score);

      const pastCloseW = closeHistory.isFull ? closeHistory.oldest() : null;
      const pastSentK = sentimentHistory.isFull ? sentimentHistory.oldest() : null;

      const rawFeatures = extractFusedContextFeatures({
        indicator: ind,
        context: ctx,
        past_close_w: pastCloseW,
        past_sentiment_k: pastSentK,
        config: this.config,
      });

      const regime = classifyContextRegime(ctx, this.config);

      const normFeatures: Record<string, number | null> = {};
      const normStatuses: Record<string, NormalizationStatus> = {};
      for (const name of FUSED_FEATURE_NAMES) {
        const res = normalizers.get(name)!.transformAndPush(rawFeatures[name]);
        normFeatures[name] = res.value;
        normStatuses[name] = res.status;
      }

      const hashPayload = {
        candle_index: i,
        instrument: ind.instrument,
        interval: ind.interval,
        target_asset: input.target_asset,
        timestamp_us: ind.timestamp_us,
        fusion_config_hash: this.config.fusion_config_hash,
        regime,
        raw_features: rawFeatures,
        normalized_features: normFeatures,
        normalization_statuses: normStatuses,
        indicator_config_hash: ind.indicator_config_hash,
        context_snapshot_hash: ctx.snapshot_hash,
      };
      const fusedSnapshotHash = sha256Hex(canonicalSerialize(hashPayload));

      snapshots[i] = deepFreeze({
        candle_index: i,
        instrument: ind.instrument,
        interval: ind.interval,
        target_asset: input.target_asset,
        timestamp_us: ind.timestamp_us,
        fusion_config_hash: this.config.fusion_config_hash,
        regime,
        raw_features: rawFeatures,
        normalized_features: normFeatures,
        normalization_statuses: normStatuses,
        indicator_snapshot: ind,
        context_snapshot: ctx,
        fused_snapshot_hash: fusedSnapshotHash,
      });
    }

    const batchHash = sha256Hex(
      canonicalSerialize({
        fusion_config_hash: this.config.fusion_config_hash,
        indicator_config_hash: indicatorEngine.config.indicator_config_hash,
        context_config_hash: contextEngine.config.context_config_hash,
        sanitization_stats: sanitized.stats,
        snapshot_hashes: snapshots.map((s) => s.fused_snapshot_hash),
      }),
    );

    return deepFreeze({
      fusion_config: this.config,
      indicator_config_hash: indicatorEngine.config.indicator_config_hash,
      context_config_hash: contextEngine.config.context_config_hash,
      sanitization_stats: sanitized.stats,
      snapshots,
      batch_hash: batchHash,
    });
  }
}
