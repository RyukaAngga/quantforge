/**
 * QuantForge Phase 8 (Bagian 2) — ContextGatedStrategyWrapper.
 *
 * Wraps ANY Phase 6.5 TradingStrategy (built-in legendary strategies or custom user
 * CompositeRuleStrategy) into a context-aware TradingStrategy with 3 composable,
 * strictly causal modes:
 *  1. Confluence Filter  : blocks entries fighting strong, high-confidence asset context.
 *  2. Shock Guard        : circuit breaker abstaining during LEADER_SHOCK_TURBULENCE
 *                          (Powell / US President / BI speech) or VIRAL_PANIC.
 *  3. Confidence Scaling : deterministically scales ResearchSignal.p_meta by context alignment.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  StrategyDecision,
  StrategyEvaluationContext,
  StrategyMetadata,
  TradingStrategy,
} from '@quantforge/strategy-lab';
import type { ContextFusedSnapshot } from '../types.js';

export interface ContextGateOptions {
  /** Block signals opposing high-confidence asset context (default: true). */
  readonly enable_confluence_filter?: boolean;
  /** Abstain during LEADER_SHOCK_TURBULENCE or VIRAL_PANIC regimes (default: true). */
  readonly enable_shock_guard?: boolean;
  /** Scale decision confidence smoothly by context alignment & consensus (default: true). */
  readonly enable_confidence_scaling?: boolean;
  /** Minimum context_confidence before confluence filter activates (default: 0.18, calibrated to single Tier-1 wire vs noise). */
  readonly min_context_confidence?: number;
  /** Maximum opposing asset_sentiment magnitude tolerated before blocking (default: 0.20). */
  readonly max_opposing_sentiment?: number;
  /** Also block during GEOPOLITICAL_SAFE_HAVEN turbulence when true (default: false). */
  readonly guard_geopolitical_turbulence?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  const c = Math.max(lo, Math.min(hi, v));
  return Object.is(c, -0) ? 0 : c;
}

export class ContextGatedStrategyWrapper implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly baseStrategy: TradingStrategy;
  private readonly fusedByIndex: ReadonlyMap<number, Readonly<ContextFusedSnapshot>>;

  private readonly enableConfluence: boolean;
  private readonly enableShockGuard: boolean;
  private readonly enableConfidenceScaling: boolean;
  private readonly minConfidence: number;
  private readonly maxOpposingSentiment: number;
  private readonly guardGeoTurbulence: boolean;

  constructor(
    baseStrategy: TradingStrategy,
    fusedSnapshots: readonly Readonly<ContextFusedSnapshot>[],
    options?: ContextGateOptions,
  ) {
    this.baseStrategy = baseStrategy;
    const map = new Map<number, Readonly<ContextFusedSnapshot>>();
    for (const snap of fusedSnapshots) {
      map.set(snap.candle_index, snap);
    }
    this.fusedByIndex = map;

    this.enableConfluence = options?.enable_confluence_filter ?? true;
    this.enableShockGuard = options?.enable_shock_guard ?? true;
    this.enableConfidenceScaling = options?.enable_confidence_scaling ?? true;
    this.minConfidence = options?.min_context_confidence ?? 0.18;
    this.maxOpposingSentiment = options?.max_opposing_sentiment ?? 0.20;
    this.guardGeoTurbulence = options?.guard_geopolitical_turbulence ?? false;

    if (!Number.isFinite(this.minConfidence) || this.minConfidence < 0 || this.minConfidence > 1) {
      throw new Error(
        `INVALID_CONTEXT_GATE: min_context_confidence must be in [0, 1] (${String(this.minConfidence)})`,
      );
    }
    if (
      !Number.isFinite(this.maxOpposingSentiment) ||
      this.maxOpposingSentiment < 0 ||
      this.maxOpposingSentiment > 1
    ) {
      throw new Error(
        `INVALID_CONTEXT_GATE: max_opposing_sentiment must be in [0, 1] (${String(this.maxOpposingSentiment)})`,
      );
    }

    const fusionConfigHash =
      fusedSnapshots.length > 0 ? fusedSnapshots[0].fusion_config_hash : 'none';

    this.metadata = deepFreeze({
      strategy_id: `${baseStrategy.metadata.strategy_id}__ctx_gated`,
      display_name: `${baseStrategy.metadata.display_name} [Context-Gated]`,
      version: baseStrategy.metadata.version,
      author_lineage: `${baseStrategy.metadata.author_lineage} + Phase 8 Context Gate`,
      target_markets: baseStrategy.metadata.target_markets,
      description: `Context-gated wrapper over ${baseStrategy.metadata.strategy_id} (confluence=${this.enableConfluence}, shockGuard=${this.enableShockGuard}).`,
    });

    this.config = deepFreeze({
      base_strategy_id: baseStrategy.metadata.strategy_id,
      base_strategy_config_hash: baseStrategy.strategy_config_hash,
      fusion_config_hash: fusionConfigHash,
      enable_confluence_filter: this.enableConfluence,
      enable_shock_guard: this.enableShockGuard,
      enable_confidence_scaling: this.enableConfidenceScaling,
      min_context_confidence: this.minConfidence,
      max_opposing_sentiment: this.maxOpposingSentiment,
      guard_geopolitical_turbulence: this.guardGeoTurbulence,
    });

    this.strategy_config_hash = sha256Hex(
      canonicalSerialize({
        strategy_id: this.metadata.strategy_id,
        version: this.metadata.version,
        config: this.config,
      }),
    );
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const baseDecision = this.baseStrategy.evaluate(ctx);
    if (baseDecision.action === 'ABSTAIN') {
      return baseDecision;
    }

    const fused = this.fusedByIndex.get(ctx.candle_index);
    if (!fused) {
      return baseDecision; // Pass-through when no context snapshot aligned for bar
    }

    // 1. Shock Guard Circuit Breaker (Powell/President/BI speech shock or viral panic)
    if (this.enableShockGuard) {
      if (
        fused.regime === 'LEADER_SHOCK_TURBULENCE' ||
        fused.regime === 'VIRAL_PANIC' ||
        (this.guardGeoTurbulence && fused.regime === 'GEOPOLITICAL_SAFE_HAVEN')
      ) {
        return deepFreeze({
          action: 'ABSTAIN',
          confidence: 0,
          reason: `CTX_SHOCK_GUARD_BLOCKED:${fused.regime}:${baseDecision.reason}`,
        });
      }
    }

    const conf = fused.raw_features.ctx_confidence;
    const sent = fused.raw_features.ctx_asset_sentiment;
    const dirSign = baseDecision.action === 'LONG_HYPOTHESIS' ? 1 : -1;
    const alignedSentiment = dirSign * sent;

    // 2. Confluence Filter (only engages when context confidence is meaningful)
    if (this.enableConfluence && conf >= this.minConfidence) {
      if (alignedSentiment < -this.maxOpposingSentiment) {
        return deepFreeze({
          action: 'ABSTAIN',
          confidence: 0,
          reason: `CTX_CONFLUENCE_OPPOSED:${baseDecision.reason}`,
        });
      }
    }

    // 3. Deterministic Confidence Scaling (clamped strictly in [0.05, 1.0])
    let finalConfidence = baseDecision.confidence;
    if (this.enableConfidenceScaling && conf >= this.minConfidence) {
      const consensusBoost = 0.5 + 0.5 * fused.raw_features.ctx_source_consensus;
      const adjustment = alignedSentiment * conf * consensusBoost * 0.25;
      finalConfidence = Number(clamp(baseDecision.confidence + adjustment, 0.05, 1.0).toFixed(6));
    }

    return deepFreeze({
      action: baseDecision.action,
      confidence: finalConfidence,
      reason: `CTX_APPROVED:${baseDecision.reason}`,
    });
  }
}
