/**
 * QuantForge Phase 7 (Bagian 2) — ContextIntelligenceEngine (MarketContextAggregator).
 *
 * Orchestrates the complete 100% local, offline, strictly causal market context pipeline:
 *   RawContextItem -> DeterministicContextClassifier -> CausalContextIndex
 *   -> NarrativeDeduplicator -> Exponential-Decay MarketContextAggregator -> MarketContextSnapshot
 *
 * Zero look-ahead guarantees:
 *  - Every snapshot at time t depends EXCLUSIVELY on events with available_timestamp_us <= t.
 *  - Viral velocity baseline is computed strictly from past non-overlapping windows < t.
 *  - Deep-frozen snapshots with canonical SHA-256 snapshot_hash (zero wall-clock metadata).
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  canonicalSerialize,
  compareIdentifier,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  CanonicalContextEvent,
  ContextAssetClass,
  ContextCategory,
  ContextEngineConfig,
  ContextEngineConfigOptions,
  EmotionProfile,
  ImpactHorizon,
  MarketContextSnapshot,
  RawContextItem,
} from '../types.js';
import { SourceReliabilityRegistry } from '../sources/SourceReliabilityRegistry.js';
import { DeterministicContextClassifier } from '../nlp/DeterministicContextClassifier.js';
import { createContextEngineConfig } from './ContextConfig.js';
import {
  CausalContextIndex,
  type SilentHeadlineRevisionRecord,
} from './CausalContextIndex.js';

export interface CandleSnapshotAlignmentOptions {
  /**
   * Optional causal safety margin subtracted from candle.end_time (t_close[i]),
   * ensuring only events with available_timestamp_us <= t_close[i] - margin are visible
   * before entering at open[i+1]. Default: 0 us.
   */
  readonly decision_safety_margin_us?: number;
}
import { deduplicateNarratives } from './NarrativeDeduplicator.js';

const LN2 = Math.LN2;

function clamp(v: number, lo: number, hi: number): number {
  const c = Math.max(lo, Math.min(hi, v));
  return Object.is(c, -0) ? 0 : c;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

export function resolveHalfLifeUs(
  config: Readonly<ContextEngineConfig>,
  horizon: ImpactHorizon,
): number {
  switch (horizon) {
    case 'IMMEDIATE_MINUTES':
      return config.half_life_immediate_us;
    case 'INTRADAY_HOURS':
      return config.half_life_intraday_us;
    case 'MULTI_DAY_SWING':
      return config.half_life_multi_day_us;
    case 'STRUCTURAL_REGIME':
      return config.half_life_structural_us;
  }
}

/** Exact exponential time decay: 2^(-ageUs / halfLifeUs) for ageUs >= 0. */
export function computeExponentialDecay(ageUs: number, halfLifeUs: number): number {
  if (ageUs < 0) {
    throw new Error(`CAUSALITY_VIOLATION: negative event age (${ageUs} us)`);
  }
  return Math.exp((-LN2 * ageUs) / halfLifeUs);
}

export class ContextIntelligenceEngine {
  public readonly config: Readonly<ContextEngineConfig>;
  public readonly registry: SourceReliabilityRegistry;
  public readonly classifier: DeterministicContextClassifier;
  private readonly index: CausalContextIndex;

  constructor(
    options?: ContextEngineConfigOptions | ContextEngineConfig,
    registry?: SourceReliabilityRegistry,
  ) {
    this.config = createContextEngineConfig(options);
    this.registry = registry ?? new SourceReliabilityRegistry();
    this.classifier = new DeterministicContextClassifier(this.registry);
    this.index = new CausalContextIndex();
  }

  public ingestRawItems(
    items: readonly RawContextItem[],
  ): readonly Readonly<CanonicalContextEvent>[] {
    const classified = items.map((item) => this.classifier.classify(item));
    this.index.addMany(classified);
    return classified;
  }

  public ingestEvents(events: readonly Readonly<CanonicalContextEvent>[]): void {
    this.index.addMany(events);
  }

  public get eventCount(): number {
    return this.index.size;
  }

  public get detectedRevisions(): readonly Readonly<SilentHeadlineRevisionRecord>[] {
    return this.index.detectedRevisions;
  }

  public clear(): void {
    this.index.clear();
  }

  /**
   * Computes a strictly causal, deeply frozen MarketContextSnapshot as of `asOfTimestampUs`
   * for the specified `targetAsset` (CRYPTO, XAUUSD_GOLD, FOREX_USD, US_EQUITIES, ID_EQUITIES).
   */
  public computeSnapshot(
    asOfTimestampUs: number,
    targetAsset: ContextAssetClass,
  ): Readonly<MarketContextSnapshot> {
    if (!Number.isSafeInteger(asOfTimestampUs) || asOfTimestampUs < 0) {
      throw new Error(
        `INVALID_SNAPSHOT_TIMESTAMP: asOfTimestampUs must be a non-negative safe integer (received: ${String(asOfTimestampUs)})`,
      );
    }

    const windowStartUs = Math.max(0, asOfTimestampUs - this.config.active_window_us);
    const activeEvents = this.index.queryRange(windowStartUs, asOfTimestampUs);

    // Past-only viral velocity burst ratio: current short window vs prior non-overlapping windows
    const shortStart = asOfTimestampUs - this.config.viral_short_window_us;
    const currentShortCount = this.index.countHalfOpen(shortStart, asOfTimestampUs);
    let baselineTotal = 0;
    for (let k = 0; k < this.config.viral_baseline_window_count; k++) {
      const winEnd = shortStart - k * this.config.viral_short_window_us;
      const winStart = winEnd - this.config.viral_short_window_us;
      baselineTotal += this.index.countHalfOpen(winStart, winEnd);
    }
    const baselineAvg = baselineTotal / this.config.viral_baseline_window_count;
    const viralVelocityRatio = round6(currentShortCount / Math.max(1.0, baselineAvg));
    const isViralBurst =
      currentShortCount >= 3 &&
      viralVelocityRatio >= this.config.viral_burst_ratio_threshold;

    if (activeEvents.length === 0) {
      return this.buildSnapshot(
        asOfTimestampUs,
        targetAsset,
        {
          total_events_in_window: 0,
          unique_narratives_in_window: 0,
          total_echo_count: 0,
          policy_leader_speech_count: 0,
          asset_sentiment_score: 0,
          raw_market_sentiment: 0,
          emotions: { fear: 0, greed: 0, optimism: 0, panic: 0, uncertainty: 0 },
          fear_greed_index: 50,
          geopolitical_risk_index: 0,
          macro_surprise_index: 0,
          leader_shock_intensity: 0,
          viral_velocity_ratio: viralVelocityRatio,
          is_viral_burst: isViralBurst,
          source_consensus: 0,
          context_confidence: 0,
          dominant_category: null,
          top_event_ids: [],
        },
      );
    }

    // Deduplicate syndicated wire echoes so sentiment is never inflated by copy-paste reprints
    const clusters = deduplicateNarratives(
      activeEvents,
      this.config.dedup_jaccard_threshold,
      this.config.dedup_window_us,
    );

    let totalEchoCount = 0;
    let leaderSpeechCount = 0;

    let assetWeightSum = 0;
    let assetBiasWeightedSum = 0;
    let rawWeightSum = 0;
    let rawSentWeightedSum = 0;

    let fearWeightedSum = 0;
    let greedWeightedSum = 0;
    let optimismWeightedSum = 0;
    let panicWeightedSum = 0;
    let uncertaintyWeightedSum = 0;

    let geoWeightedSum = 0;
    let geoPeakDecayed = 0;

    let macroWeightSum = 0;
    let macroSurpriseWeightedSum = 0;
    let leaderShockPeak = 0;

    const categoryWeights = new Map<ContextCategory, number>();
    const weightedBiases: { readonly weight: number; readonly bias: number }[] = [];
    const rankedNarratives: { readonly id: string; readonly weight: number }[] = [];

    for (const cluster of clusters) {
      const ev = cluster.representative;
      totalEchoCount += cluster.echo_count;
      if (ev.is_policy_leader_speech) {
        leaderSpeechCount++;
      }

      const ageUs = asOfTimestampUs - ev.available_timestamp_us;
      const halfLifeUs = resolveHalfLifeUs(this.config, ev.impact_horizon);
      const decay = computeExponentialDecay(ageUs, halfLifeUs);

      const relScore = ev.source_reliability.reliability_score;
      const impact = ev.asset_impacts[targetAsset];

      const wRaw = relScore * decay;
      const wAsset = wRaw * impact.relevance;

      rawWeightSum += wRaw;
      rawSentWeightedSum += wRaw * ev.raw_sentiment;

      assetWeightSum += wAsset;
      assetBiasWeightedSum += wAsset * impact.directional_bias;

      fearWeightedSum += wRaw * ev.emotions.fear;
      greedWeightedSum += wRaw * ev.emotions.greed;
      optimismWeightedSum += wRaw * ev.emotions.optimism;
      panicWeightedSum += wRaw * ev.emotions.panic;
      uncertaintyWeightedSum += wRaw * ev.emotions.uncertainty;

      geoWeightedSum += wRaw * ev.geopolitical_risk_score;
      geoPeakDecayed = Math.max(geoPeakDecayed, ev.geopolitical_risk_score * decay * relScore);

      if (ev.macro_release !== null) {
        macroWeightSum += wRaw;
        macroSurpriseWeightedSum += wRaw * ev.macro_release.normalized_surprise;
      }

      if (ev.is_policy_leader_speech) {
        leaderShockPeak = Math.max(leaderShockPeak, impact.shock_intensity * decay * relScore);
      }

      categoryWeights.set(ev.category, (categoryWeights.get(ev.category) ?? 0) + wRaw);

      if (wAsset > 0) {
        weightedBiases.push({ weight: wAsset, bias: impact.directional_bias });
      }
      rankedNarratives.push({ id: ev.context_event_id, weight: wAsset });
    }

    const assetSentiment =
      assetWeightSum > 0 ? round6(clamp(assetBiasWeightedSum / assetWeightSum, -1, 1)) : 0;
    const rawMarketSentiment =
      rawWeightSum > 0 ? round6(clamp(rawSentWeightedSum / rawWeightSum, -1, 1)) : 0;

    const emotions: EmotionProfile = {
      fear: rawWeightSum > 0 ? round6(clamp(fearWeightedSum / rawWeightSum, 0, 1)) : 0,
      greed: rawWeightSum > 0 ? round6(clamp(greedWeightedSum / rawWeightSum, 0, 1)) : 0,
      optimism: rawWeightSum > 0 ? round6(clamp(optimismWeightedSum / rawWeightSum, 0, 1)) : 0,
      panic: rawWeightSum > 0 ? round6(clamp(panicWeightedSum / rawWeightSum, 0, 1)) : 0,
      uncertainty:
        rawWeightSum > 0 ? round6(clamp(uncertaintyWeightedSum / rawWeightSum, 0, 1)) : 0,
    };

    const emotionNet = (emotions.greed + emotions.optimism - emotions.fear - emotions.panic) / 2;
    const fgRaw = clamp(
      0.45 * assetSentiment + 0.30 * emotionNet + 0.25 * rawMarketSentiment,
      -1,
      1,
    );
    const fearGreedIndex = round6(clamp(50 + 50 * fgRaw, 0, 100));

    const geoAvg = rawWeightSum > 0 ? geoWeightedSum / rawWeightSum : 0;
    const geopoliticalRiskIndex = round6(clamp(0.5 * geoAvg + 0.5 * geoPeakDecayed, 0, 1));

    const macroSurpriseIndex =
      macroWeightSum > 0
        ? round6(clamp(macroSurpriseWeightedSum / macroWeightSum, -1, 1))
        : 0;

    // Source consensus across >= 2 unique narratives (1 - weighted std dev of directional bias)
    let sourceConsensus = 0;
    if (weightedBiases.length >= 2 && assetWeightSum > 0) {
      let varSum = 0;
      for (const wb of weightedBiases) {
        const diff = wb.bias - assetSentiment;
        varSum += wb.weight * diff * diff;
      }
      const weightedStd = Math.sqrt(Math.max(0, varSum / assetWeightSum));
      sourceConsensus = round6(clamp(1 - weightedStd, 0, 1));
    }

    const contextConfidence = round6(
      clamp(1 - Math.exp(-assetWeightSum / this.config.confidence_saturation_weight), 0, 1),
    );

    // Dominant category with deterministic UTF-16 tie-break
    let dominantCategory: ContextCategory | null = null;
    let bestCatWeight = -1;
    const sortedCategories = [...categoryWeights.entries()].sort((a, b) => {
      const diff = b[1] - a[1];
      if (Math.abs(diff) > 1e-12) return diff;
      return compareIdentifier(a[0], b[0]);
    });
    if (sortedCategories.length > 0) {
      dominantCategory = sortedCategories[0][0];
      bestCatWeight = sortedCategories[0][1];
    }
    if (bestCatWeight <= 0) {
      dominantCategory = null;
    }

    rankedNarratives.sort((a, b) => {
      const diff = b.weight - a.weight;
      if (Math.abs(diff) > 1e-12) return diff;
      return compareIdentifier(a.id, b.id);
    });
    const topEventIds = rankedNarratives.slice(0, 5).map((r) => r.id);

    return this.buildSnapshot(asOfTimestampUs, targetAsset, {
      total_events_in_window: activeEvents.length,
      unique_narratives_in_window: clusters.length,
      total_echo_count: totalEchoCount,
      policy_leader_speech_count: leaderSpeechCount,
      asset_sentiment_score: assetSentiment,
      raw_market_sentiment: rawMarketSentiment,
      emotions,
      fear_greed_index: fearGreedIndex,
      geopolitical_risk_index: geopoliticalRiskIndex,
      macro_surprise_index: macroSurpriseIndex,
      leader_shock_intensity: round6(clamp(leaderShockPeak, 0, 1)),
      viral_velocity_ratio: viralVelocityRatio,
      is_viral_burst: isViralBurst,
      source_consensus: sourceConsensus,
      context_confidence: contextConfidence,
      dominant_category: dominantCategory,
      top_event_ids: topEventIds,
    });
  }

  /**
   * Aligns strictly causal MarketContextSnapshots 1-to-1 with a sequence of FINALIZED candles
   * using each candle's exact `end_time` (t_close[i]) minus optional `decision_safety_margin_us`.
   * Rejects unfinalized candles (is_closed !== true) to guarantee zero look-ahead into bar i+1.
   */
  public computeSnapshotsForCandles(
    candles: readonly CanonicalCandleEvent[],
    targetAsset: ContextAssetClass,
    options?: CandleSnapshotAlignmentOptions,
  ): readonly Readonly<MarketContextSnapshot>[] {
    const marginUs = options?.decision_safety_margin_us ?? 0;
    if (!Number.isSafeInteger(marginUs) || marginUs < 0) {
      throw new Error(
        `INVALID_DECISION_SAFETY_MARGIN: decision_safety_margin_us must be an integer >= 0 (received: ${String(marginUs)})`,
      );
    }

    return candles.map((c) => {
      if (!c.is_closed) {
        throw new Error(
          `UNFINALIZED_CANDLE: computeSnapshotsForCandles only accepts closed candles (event_id=${c.event_id})`,
        );
      }
      const asOfUs = Math.max(0, c.end_time - marginUs);
      return this.computeSnapshot(asOfUs, targetAsset);
    });
  }

  private buildSnapshot(
    timestampUs: number,
    targetAsset: ContextAssetClass,
    fields: Omit<
      MarketContextSnapshot,
      'timestamp_us' | 'target_asset' | 'context_config_hash' | 'snapshot_hash'
    >,
  ): Readonly<MarketContextSnapshot> {
    const payload = {
      timestamp_us: timestampUs,
      target_asset: targetAsset,
      context_config_hash: this.config.context_config_hash,
      ...fields,
    };
    const snapshot_hash = sha256Hex(canonicalSerialize(payload));
    return deepFreeze({ ...payload, snapshot_hash });
  }
}
