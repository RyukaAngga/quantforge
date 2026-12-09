/**
 * QuantForge Phase 6.5 (Bagian 2) — Strategy DSL & Comparison Arena Type Contracts.
 *
 * PHASE BOUNDARY:
 *  - Deterministic paper-research strategy evaluation ONLY.
 *  - ZERO live trading, ZERO exchange/broker SDKs, ZERO AI APIs, ZERO wall-clock or PRNG calls.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { TargetHorizon } from '@quantforge/statistical-engine';
import type { ResearchSignal, SignalDirection } from '@quantforge/signal-engine';
import type {
  ExecutionConfigOptions,
  SimulationResult,
  SimulationRunOutput,
} from '@quantforge/paper-execution';
import type { IndicatorConfigOptions, IndicatorSnapshot } from '../types.js';
import type { DeflatedSharpeEvaluation } from '../arena/MultipleTestingStats.js';

export type MarketAssetClass = 'CRYPTO' | 'XAUUSD_GOLD' | 'FOREX' | 'EQUITIES' | 'MULTI_ASSET';

export type StrategyAction = SignalDirection | 'ABSTAIN';

/**
 * Strictly causal context passed to TradingStrategy.evaluate().
 * Contains ONLY information available at or before bar `candle_index`.
 */
export interface StrategyEvaluationContext {
  readonly candle: Readonly<CanonicalCandleEvent>;
  readonly candle_index: number;
  readonly indicators: Readonly<IndicatorSnapshot>;
  readonly prev_indicators: Readonly<IndicatorSnapshot> | null;
  readonly prev_candle: Readonly<CanonicalCandleEvent> | null;
}

export interface StrategyDecision {
  readonly action: StrategyAction;
  /** Deterministic confidence score in [0, 1] (used as p_meta when bridged to ResearchSignal). */
  readonly confidence: number;
  /** Human-readable causal rule tag explaining why the strategy fired or abstained. */
  readonly reason: string;
}

export interface StrategyMetadata {
  readonly strategy_id: string;
  readonly display_name: string;
  readonly version: string;
  readonly author_lineage: string;
  readonly target_markets: readonly MarketAssetClass[];
  readonly description: string;
}

/**
 * Typed interface implemented by both built-in legendary/institutional strategies
 * and custom user-authored trading strategies.
 */
export interface TradingStrategy {
  readonly metadata: Readonly<StrategyMetadata>;
  readonly config: Readonly<Record<string, unknown>>;
  /** Canonical SHA-256 hash over strategy_id + version + config. */
  readonly strategy_config_hash: string;
  evaluate(context: StrategyEvaluationContext): Readonly<StrategyDecision>;
}

export interface StrategyRulePredicate {
  readonly name: string;
  readonly test: (context: StrategyEvaluationContext) => boolean;
}

export interface CompositeRuleStrategyOptions {
  readonly strategy_id: string;
  readonly display_name: string;
  readonly version?: string;
  readonly author_lineage?: string;
  readonly target_markets?: readonly MarketAssetClass[];
  readonly description?: string;
  /** Config record hashed into strategy_config_hash for reproducible versioning. */
  readonly rule_parameters?: Readonly<Record<string, unknown>>;
  /** All predicates in long_all must pass (and at least one in long_any if non-empty) to fire LONG. */
  readonly long_all: readonly StrategyRulePredicate[];
  readonly long_any?: readonly StrategyRulePredicate[];
  /** All predicates in short_all must pass (and at least one in short_any if non-empty) to fire SHORT. */
  readonly short_all: readonly StrategyRulePredicate[];
  readonly short_any?: readonly StrategyRulePredicate[];
  /** When both LONG and SHORT match simultaneously, strategy abstains (true by default). */
  readonly abstain_on_conflict?: boolean;
}

export interface StrategySignalGenerationOptions {
  readonly horizon: TargetHorizon;
  readonly dataset_identity: string;
  /** Minimum bars to wait after emitting a signal before emitting another (default: 0). */
  readonly min_cooldown_bars?: number;
}

export interface StrategySignalBundle {
  readonly strategy_id: string;
  readonly display_name: string;
  readonly strategy_config_hash: string;
  readonly artifact_model_id: string;
  readonly signal_config_hash: string;
  readonly horizon: TargetHorizon;
  readonly signals: readonly Readonly<ResearchSignal>[];
  readonly signal_reasons: Readonly<Record<string, string>>;
  readonly evaluated_bars: number;
  readonly long_signals: number;
  readonly short_signals: number;
  readonly abstain_bars: number;
}

export interface ExternalSignalTrack {
  readonly track_id: string;
  readonly display_name: string;
  readonly signals: readonly Readonly<ResearchSignal>[];
  readonly logistic_model_id: string;
  readonly ridge_model_id: string;
  readonly signal_config_hash: string;
}

export interface ArenaStrategyResult {
  readonly rank: number;
  readonly strategy_id: string;
  readonly display_name: string;
  readonly strategy_config_hash: string;
  readonly source: 'STRATEGY' | 'EXTERNAL_TRACK';
  readonly horizon: TargetHorizon;
  readonly long_signals: number;
  readonly short_signals: number;
  readonly simulation_result: Readonly<SimulationResult>;
  readonly simulation_result_hash: string;
  readonly run_output: Readonly<SimulationRunOutput>;
  readonly multiple_testing: Readonly<DeflatedSharpeEvaluation>;
}

/**
 * Pairwise Confluence / Agreement Matrix ("Matriks Cocoklogi") between Strategy A and Strategy B.
 * Measures signal alignment on identical bars AND conditional paper-execution performance
 * when both strategies agree vs when each fires alone.
 */
export interface ConfluencePairMetrics {
  readonly strategy_a_id: string;
  readonly strategy_b_id: string;
  readonly both_long_bars: number;
  readonly both_short_bars: number;
  readonly conflict_bars: number;
  readonly only_a_bars: number;
  readonly only_b_bars: number;
  readonly union_active_bars: number;
  /** (both_long_bars + both_short_bars) / union_active_bars, or null when union === 0. */
  readonly agreement_rate: number | null;
  readonly agreed_closed_trades: number;
  readonly agreed_win_rate: number | null;
  readonly agreed_avg_net_return_bps: number | null;
  readonly a_only_closed_trades: number;
  readonly a_only_avg_net_return_bps: number | null;
  readonly b_only_closed_trades: number;
  readonly b_only_avg_net_return_bps: number | null;
  readonly agreed_multiple_testing: Readonly<DeflatedSharpeEvaluation>;
}

export interface MultipleTestingFamilySummary {
  readonly base_strategy_trials: number;
  readonly confluence_pair_trials: number;
  readonly prior_trials_count: number;
  /** Honest total trials N = base_strategy_trials + confluence_pair_trials + prior_trials_count. */
  readonly total_trials_evaluated: number;
  readonly cross_trial_sharpe_variance: number;
  readonly strategies_surviving_multiple_testing: number;
  readonly confluence_pairs_surviving_multiple_testing: number;
}

export interface ComparisonArenaInput {
  readonly dataset_identity: string;
  readonly candles: readonly CanonicalCandleEvent[];
  readonly strategies: readonly TradingStrategy[];
  readonly external_tracks?: readonly ExternalSignalTrack[];
  readonly horizon: TargetHorizon;
  readonly execution_config?: ExecutionConfigOptions;
  readonly indicator_config?: IndicatorConfigOptions;
  readonly min_cooldown_bars?: number;
  /** Additional prior candidate/parameter trials tested outside this call (honest DSR penalty). */
  readonly prior_trials_count?: number;
}

export interface ComparisonReport {
  readonly dataset_identity: string;
  readonly instrument: string;
  readonly interval: string;
  readonly candle_count: number;
  readonly horizon: TargetHorizon;
  readonly indicator_config_hash: string;
  readonly execution_config_hash: string;
  readonly leaderboard: readonly Readonly<ArenaStrategyResult>[];
  readonly confluence_matrix: readonly Readonly<ConfluencePairMetrics>[];
  readonly multiple_testing_summary: Readonly<MultipleTestingFamilySummary>;
  readonly comparison_report_hash: string;
}

export interface CostHorizonSweepEntry {
  readonly strategy_id: string;
  readonly horizon: TargetHorizon;
  readonly zero_friction_closed_trades: number;
  readonly zero_friction_avg_net_return_bps: number;
  readonly zero_friction_net_pnl_usdt: number;
  readonly realistic_closed_trades: number;
  readonly realistic_avg_net_return_bps: number;
  readonly realistic_net_pnl_usdt: number;
  readonly realistic_win_rate: number | null;
  readonly realistic_sharpe: number | null;
  /** zero_friction_avg_net_return_bps - realistic_avg_net_return_bps (execution cost drag). */
  readonly execution_drag_bps: number;
}

export interface CostHorizonSweepReport {
  readonly dataset_identity: string;
  readonly preset_name: string;
  readonly horizons: readonly TargetHorizon[];
  readonly entries: readonly Readonly<CostHorizonSweepEntry>[];
  readonly sweep_report_hash: string;
}
