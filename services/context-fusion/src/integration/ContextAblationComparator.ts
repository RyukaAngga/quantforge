/**
 * QuantForge Phase 8 (Bagian 2) — ContextAblationComparator.
 *
 * Controlled Without-Context vs With-Context ablation harness over Phase 6.5 strategies
 * and Phase 8 hybrid strategies using the exact verified Phase 6.1 PaperExecutionEngine
 * and Phase 7.5 honest-N_trials Deflated Sharpe Ratio (DSR).
 *
 * Measures not only top-line performance deltas (PnL, avg return bps, win rate, MDD),
 * but specifically audits the trades BLOCKED by the context gate:
 *   `blocked_trades_avg_net_return_bps < 0` => filter genuinely avoided losing trades!
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { TargetHorizon } from '@quantforge/statistical-engine';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  createExecutionConfig,
} from '@quantforge/paper-execution';
import type {
  ExecutionConfigOptions,
  PaperPosition,
  SimulationResult,
} from '@quantforge/paper-execution';
import {
  computeBenjaminiHochbergQValues,
  evaluateDeflatedSharpe,
  generateStrategySignals,
  type DeflatedSharpeEvaluation,
  type IndicatorConfigOptions,
  type TradingStrategy,
} from '@quantforge/strategy-lab';
import type {
  ContextAssetClass,
  ContextEngineConfigOptions,
  RawContextItem,
} from '@quantforge/context-intelligence';
import type {
  ContextFusionConfigOptions,
  ContextSanitizationStats,
} from '../types.js';
import { ContextAwareFeatureEngine } from '../features/ContextAwareFeatureEngine.js';
import {
  ContextGatedStrategyWrapper,
  type ContextGateOptions,
} from './ContextGatedStrategyWrapper.js';
import {
  MacroCatalystBreakoutStrategy,
  SentimentPriceDivergenceStrategy,
} from './ContextNativeStrategies.js';

export interface StrategyAblationPairResult {
  readonly base_strategy_id: string;
  readonly display_name: string;
  readonly baseline_closed_trades: number;
  readonly baseline_win_rate: number | null;
  readonly baseline_avg_net_return_bps: number;
  readonly baseline_net_pnl_usdt: number;
  readonly baseline_max_drawdown: number | null;
  readonly baseline_multiple_testing: Readonly<DeflatedSharpeEvaluation>;

  readonly gated_closed_trades: number;
  readonly gated_win_rate: number | null;
  readonly gated_avg_net_return_bps: number;
  readonly gated_net_pnl_usdt: number;
  readonly gated_max_drawdown: number | null;
  readonly gated_multiple_testing: Readonly<DeflatedSharpeEvaluation>;

  /** Baseline closed trades suppressed by the context gate (evaluated at identical bar/direction). */
  readonly blocked_trades_count: number;
  /** Average net return (bps) of the blocked baseline trades (< 0 means filter dodged losers!). */
  readonly blocked_trades_avg_net_return_bps: number | null;
  readonly delta_net_pnl_usdt: number;
  readonly filter_value_added_bps: number;
  readonly delta_max_drawdown: number | null;
}

export interface HybridStrategyAblationResult {
  readonly strategy_id: string;
  readonly display_name: string;
  readonly closed_trades: number;
  readonly win_rate: number | null;
  readonly avg_net_return_bps: number;
  readonly net_pnl_usdt: number;
  readonly max_drawdown: number | null;
  readonly multiple_testing: Readonly<DeflatedSharpeEvaluation>;
}

export interface ContextAblationInput {
  readonly dataset_identity: string;
  readonly candles: readonly CanonicalCandleEvent[];
  readonly raw_context_items: readonly RawContextItem[];
  readonly target_asset: ContextAssetClass;
  readonly base_strategies: readonly TradingStrategy[];
  readonly horizon: TargetHorizon;
  readonly execution_config?: ExecutionConfigOptions;
  readonly fusion_config?: ContextFusionConfigOptions;
  readonly indicator_config?: IndicatorConfigOptions;
  readonly context_config?: ContextEngineConfigOptions;
  readonly gate_options?: ContextGateOptions;
  readonly include_hybrid_strategies?: boolean;
  readonly min_cooldown_bars?: number;
  readonly prior_trials_count?: number;
}

export interface ContextAblationReport {
  readonly dataset_identity: string;
  readonly instrument: string;
  readonly interval: string;
  readonly target_asset: ContextAssetClass;
  readonly candle_count: number;
  readonly horizon: TargetHorizon;
  readonly total_trials_evaluated: number;
  readonly sanitization_stats: Readonly<ContextSanitizationStats>;
  readonly execution_config_hash: string;
  readonly fusion_config_hash: string;
  readonly paired_ablations: readonly Readonly<StrategyAblationPairResult>[];
  readonly hybrid_strategies: readonly Readonly<HybridStrategyAblationResult>[];
  readonly ablation_report_hash: string;
}

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

function closedReturnsOf(positions: readonly Readonly<PaperPosition>[]): number[] {
  const out: number[] = [];
  for (const p of positions) {
    if (p.exit_candle_index !== null && p.net_return !== null) {
      out.push(p.net_return);
    }
  }
  return out;
}

export class ContextAblationComparator {
  public run(input: ContextAblationInput): Readonly<ContextAblationReport> {
    if (input.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: ContextAblationComparator requires at least one candle');
    }
    if (input.base_strategies.length === 0) {
      throw new Error('EMPTY_STRATEGIES: ContextAblationComparator requires at least one base strategy');
    }

    const fusionEngine = new ContextAwareFeatureEngine({
      fusion_config: input.fusion_config,
      indicator_config: input.indicator_config,
      context_config: input.context_config,
    });

    const fusionBatch = fusionEngine.computeBatch({
      candles: input.candles,
      raw_context_items: input.raw_context_items,
      target_asset: input.target_asset,
    });

    const indicatorSnapshots = fusionBatch.snapshots.map((s) => s.indicator_snapshot);
    const execCfg = createExecutionConfig({
      latency_mode: 'ZERO_LATENCY',
      p_meta_threshold: 0.0,
      min_predicted_return: -1.0,
      ...(input.execution_config ?? {}),
    });
    const paperEngine = new PaperExecutionEngine(execCfg);

    const runStrat = (
      strat: TradingStrategy,
    ): {
      readonly result: Readonly<SimulationResult>;
      readonly closedByDecisionBar: ReadonlyMap<number, number>;
      readonly closedReturns: readonly number[];
    } => {
      const { bundle, resolver } = generateStrategySignals(
        strat,
        input.candles,
        indicatorSnapshots,
        {
          horizon: input.horizon,
          dataset_identity: input.dataset_identity,
          min_cooldown_bars: input.min_cooldown_bars,
        },
      );
      const out = paperEngine.run({
        admission_mode: 'SINGLE_MODEL',
        dataset_identity: input.dataset_identity,
        candles: input.candles,
        signals: bundle.signals,
        logistic_model_id: bundle.artifact_model_id,
        ridge_model_id: bundle.artifact_model_id,
        signal_config_hash: bundle.signal_config_hash,
        resolver,
      });

      const decisionBarBySigId = new Map<string, number>();
      for (const s of bundle.signals) {
        decisionBarBySigId.set(s.signal_id, s.decision_candle_index);
      }
      const closedByBar = new Map<number, number>();
      for (const p of out.result.positions) {
        if (p.exit_candle_index !== null && p.net_return !== null) {
          const bar = decisionBarBySigId.get(p.signal_id);
          if (bar !== undefined) closedByBar.set(bar, p.net_return);
        }
      }

      return {
        result: out.result,
        closedByDecisionBar: closedByBar,
        closedReturns: closedReturnsOf(out.result.positions),
      };
    };

    const includeHybrid = input.include_hybrid_strategies ?? true;
    const hybridInstances: TradingStrategy[] = includeHybrid
      ? [
          new MacroCatalystBreakoutStrategy(fusionBatch.snapshots),
          new SentimentPriceDivergenceStrategy(fusionBatch.snapshots),
        ]
      : [];

    // Execute every baseline + gated pair + hybrid arm
    const rawPairs = input.base_strategies.map((baseStrat) => {
      const gatedStrat = new ContextGatedStrategyWrapper(
        baseStrat,
        fusionBatch.snapshots,
        input.gate_options,
      );
      const baseRun = runStrat(baseStrat);
      const gatedRun = runStrat(gatedStrat);
      return { baseStrat, baseRun, gatedRun };
    });

    const rawHybrids = hybridInstances.map((h) => ({
      strat: h,
      run: runStrat(h),
    }));

    // Honest total trials N = 2 * base_strategies + hybrids + prior_trials_count
    const priorTrials = input.prior_trials_count ?? 0;
    if (!Number.isSafeInteger(priorTrials) || priorTrials < 0) {
      throw new Error(
        `INVALID_PRIOR_TRIALS: prior_trials_count must be a non-negative safe integer (received: ${String(priorTrials)})`,
      );
    }
    const totalTrials = Math.max(
      1,
      rawPairs.length * 2 + rawHybrids.length + priorTrials,
    );

    const allReturnArrays: (readonly number[])[] = [];
    for (const p of rawPairs) {
      allReturnArrays.push(p.baseRun.closedReturns);
      allReturnArrays.push(p.gatedRun.closedReturns);
    }
    for (const h of rawHybrids) {
      allReturnArrays.push(h.run.closedReturns);
    }

    const prelimMt = allReturnArrays.map((rets) =>
      evaluateDeflatedSharpe({
        trade_returns: rets,
        n_trials: totalTrials,
        trial_sharpe_variance: 0.25,
      }),
    );
    const bhQ = computeBenjaminiHochbergQValues(
      prelimMt.map((m) => m.raw_p_value),
      totalTrials,
    );
    const finalMt = prelimMt.map((m, idx) =>
      deepFreeze({
        ...m,
        bh_fdr_q_value: bhQ[idx],
        survives_multiple_testing:
          m.sample_size_trades >= 30 &&
          m.deflated_sharpe_ratio !== null &&
          m.deflated_sharpe_ratio >= 0.95 &&
          bhQ[idx] !== null &&
          bhQ[idx]! <= 0.05,
      }),
    );

    const pairedAblations: Readonly<StrategyAblationPairResult>[] = rawPairs.map((pair, idx) => {
      const baseMt = finalMt[idx * 2];
      const gatedMt = finalMt[idx * 2 + 1];

      // Identify baseline trades blocked by the context gate
      let blockedCount = 0;
      let blockedRetSum = 0;
      for (const [barIdx, ret] of pair.baseRun.closedByDecisionBar.entries()) {
        if (!pair.gatedRun.closedByDecisionBar.has(barIdx)) {
          blockedCount++;
          blockedRetSum += ret;
        }
      }

      const bTm = pair.baseRun.result.trade_metrics;
      const gTm = pair.gatedRun.result.trade_metrics;
      const bMdd = pair.baseRun.result.time_series_metrics.max_drawdown;
      const gMdd = pair.gatedRun.result.time_series_metrics.max_drawdown;

      return deepFreeze({
        base_strategy_id: pair.baseStrat.metadata.strategy_id,
        display_name: pair.baseStrat.metadata.display_name,
        baseline_closed_trades: pair.baseRun.result.closed_positions,
        baseline_win_rate: bTm.win_rate,
        baseline_avg_net_return_bps: bTm.avg_net_return_bps,
        baseline_net_pnl_usdt: bTm.net_pnl_usdt,
        baseline_max_drawdown: bMdd,
        baseline_multiple_testing: baseMt,

        gated_closed_trades: pair.gatedRun.result.closed_positions,
        gated_win_rate: gTm.win_rate,
        gated_avg_net_return_bps: gTm.avg_net_return_bps,
        gated_net_pnl_usdt: gTm.net_pnl_usdt,
        gated_max_drawdown: gMdd,
        gated_multiple_testing: gatedMt,

        blocked_trades_count: blockedCount,
        blocked_trades_avg_net_return_bps:
          blockedCount > 0 ? normalizeZero((blockedRetSum / blockedCount) * 10_000) : null,
        delta_net_pnl_usdt: normalizeZero(gTm.net_pnl_usdt - bTm.net_pnl_usdt),
        filter_value_added_bps: normalizeZero(gTm.avg_net_return_bps - bTm.avg_net_return_bps),
        delta_max_drawdown:
          bMdd !== null && gMdd !== null ? normalizeZero(gMdd - bMdd) : null,
      });
    });

    const hybridOffset = rawPairs.length * 2;
    const hybridResults: Readonly<HybridStrategyAblationResult>[] = rawHybrids.map((h, idx) => {
      const tm = h.run.result.trade_metrics;
      return deepFreeze({
        strategy_id: h.strat.metadata.strategy_id,
        display_name: h.strat.metadata.display_name,
        closed_trades: h.run.result.closed_positions,
        win_rate: tm.win_rate,
        avg_net_return_bps: tm.avg_net_return_bps,
        net_pnl_usdt: tm.net_pnl_usdt,
        max_drawdown: h.run.result.time_series_metrics.max_drawdown,
        multiple_testing: finalMt[hybridOffset + idx],
      });
    });

    const first = input.candles[0];
    const hashPayload = {
      dataset_identity: input.dataset_identity,
      instrument: first.instrument,
      interval: first.interval,
      target_asset: input.target_asset,
      candle_count: input.candles.length,
      horizon: input.horizon,
      total_trials_evaluated: totalTrials,
      sanitization_stats: fusionBatch.sanitization_stats,
      execution_config_hash: execCfg.execution_config_hash,
      fusion_config_hash: fusionEngine.config.fusion_config_hash,
      paired_ablations: pairedAblations,
      hybrid_strategies: hybridResults,
    };

    const ablationHash = sha256Hex(canonicalSerialize(hashPayload));

    return deepFreeze({
      ...hashPayload,
      ablation_report_hash: ablationHash,
    });
  }
}
