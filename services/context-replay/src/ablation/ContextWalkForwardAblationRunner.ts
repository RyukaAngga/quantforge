/**
 * QuantForge Phase 9 (Bagian 2) — ContextWalkForwardAblationRunner.
 *
 * Orchestrates the complete scientific Historical Context Replay & Controlled Walk-Forward
 * Ablation experiment on 15m / 1h / 4h timeframes:
 *
 *  - Track A: Strategy Ablation (Without-Context vs With-Context) measuring net return
 *             after full friction, max drawdown delta, blocked trade audit, paired Circular
 *             Block Bootstrap CI/p-value, Paired Permutation p-value, honest-N_trials DSR & BH-FDR.
 *  - Track B: Optional System 2 ML Expanding Walk-Forward Ablation (PRICE_ONLY 11 tech vs
 *             PRICE_PLUS_CONTEXT 25 features) into Phase 6.1 PaperExecutionEngine (FOLD_MANIFEST_SET).
 *  - Track C: Latency Stress Sweep across realistic ingestion delays (default: 0s, 120s, 300s, 900s).
 *  - Track D: Dual Placebo Negative Controls (BLOCK_TIME_SHIFT_PLACEBO & POLARITY_SHUFFLE_PLACEBO)
 *             preserving exact event counts, availability lags, & timestamp density.
 *  - Honest Verdict Engine: POSITIVE_EDGE_CANDIDATE | INCONCLUSIVE_NEUTRAL | NEGATIVE_NO_CONTEXT_EDGE
 *             — explicitly engineered to accept and report neutral/negative outcomes transparently!
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { HypothesisDirection, TargetHorizon } from '@quantforge/statistical-engine';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  createExecutionConfig,
  type ExecutionConfigOptions,
  type PaperPosition,
} from '@quantforge/paper-execution';
import {
  computeBenjaminiHochbergQValues,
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
import {
  ContextGatedStrategyWrapper,
  runSystem2ContextWalkForwardComparison,
  type ContextFusedSnapshot,
  type ContextFusionConfigOptions,
  type ContextGateOptions,
  type System2ContextWalkForwardComparison,
} from '@quantforge/context-fusion';
import { createReplayConfig } from '../config/ReplayConfig.js';
import { EventStudyAnalyzer } from '../replay/EventStudyAnalyzer.js';
import { HistoricalContextReplayer } from '../replay/HistoricalContextReplayer.js';
import type {
  EventStudyReport,
  HistoricalContextReplayOutput,
  ReplayConfig,
  ReplayConfigOptions,
  SupportedReplayTimeframe,
} from '../types.js';
import {
  adjustPairedFamilyMultipleTesting,
  evaluatePairedBlockSignificance,
  evaluateTrialDeflatedSharpe,
  type PairedSignificanceResult,
} from './PairedSignificanceTester.js';
import {
  generateBlockTimeShiftPlacebo,
  generatePolarityShufflePlacebo,
  type PlaceboInvarianceAudit,
} from './PlaceboContextGenerator.js';

export type AblationVerdict =
  | 'POSITIVE_EDGE_CANDIDATE'
  | 'INCONCLUSIVE_NEUTRAL'
  | 'NEGATIVE_NO_CONTEXT_EDGE';

export interface StrategyReplayAblationRow {
  readonly strategy_id: string;
  readonly display_name: string;
  readonly baseline_closed_trades: number;
  readonly baseline_avg_net_return_bps: number;
  readonly baseline_net_pnl_usdt: number;
  readonly baseline_max_drawdown: number | null;
  readonly baseline_dsr: Readonly<DeflatedSharpeEvaluation>;

  readonly gated_closed_trades: number;
  readonly gated_avg_net_return_bps: number;
  readonly gated_net_pnl_usdt: number;
  readonly gated_max_drawdown: number | null;
  readonly gated_dsr: Readonly<DeflatedSharpeEvaluation>;

  readonly blocked_trades_count: number;
  readonly blocked_trades_avg_net_return_bps: number | null;
  /** Positive => gated had higher net PnL than baseline. */
  readonly delta_net_pnl_usdt: number;
  /** Positive => gated had higher average net return per closed trade. */
  readonly filter_value_added_bps: number;
  /** Negative => gated REDUCED max drawdown (good!). */
  readonly delta_max_drawdown: number | null;
  /** Formal paired block bootstrap + permutation + BH-FDR statistics on bar-aligned deltas. */
  readonly paired_significance: Readonly<PairedSignificanceResult>;
}

export interface LatencyStressPointResult {
  readonly extra_lag_seconds: number;
  readonly effective_min_news_lag_seconds: number;
  readonly mean_paired_delta_bps: number;
  readonly mean_filter_value_added_bps: number;
  readonly total_blocked_trades: number;
  readonly total_delta_net_pnl_usdt: number;
  readonly lag_padded_items_count: number;
}

export interface PlaceboControlComparison {
  readonly mode: 'POLARITY_SHUFFLE_PLACEBO' | 'BLOCK_TIME_SHIFT_PLACEBO';
  readonly invariance_audit: Readonly<PlaceboInvarianceAudit>;
  readonly mean_paired_delta_bps: number;
  readonly mean_filter_value_added_bps: number;
  readonly total_blocked_trades: number;
  readonly total_delta_net_pnl_usdt: number;
  readonly real_beats_placebo_bps: number;
}

export interface Phase9AblationInput {
  readonly dataset_identity: string;
  readonly candles: readonly CanonicalCandleEvent[];
  readonly raw_context_items: readonly RawContextItem[];
  readonly target_asset: ContextAssetClass;
  readonly target_timeframe?: SupportedReplayTimeframe;
  readonly base_strategies: readonly TradingStrategy[];
  readonly horizon: TargetHorizon;
  readonly execution_config?: ExecutionConfigOptions;
  readonly replay_config?: ReplayConfigOptions | ReplayConfig;
  readonly fusion_config?: ContextFusionConfigOptions;
  readonly indicator_config?: IndicatorConfigOptions;
  readonly context_config?: ContextEngineConfigOptions;
  readonly gate_options?: ContextGateOptions;
  readonly min_cooldown_bars?: number;
  readonly prior_trials_count?: number;
  readonly bootstrap_iterations?: number;
  readonly prng_seed?: number;
  /** Optional Track B: run System 2 ML Expanding Walk-Forward comparison (PRICE_ONLY vs PRICE_PLUS_CONTEXT). */
  readonly system2_ml?: {
    readonly enabled: boolean;
    readonly direction?: HypothesisDirection;
    readonly min_train_candles?: number;
    readonly val_window_candles?: number;
    readonly min_train_samples?: number;
    readonly p_meta_threshold?: number;
  };
}

export interface Phase9AblationStudyReport {
  readonly dataset_identity: string;
  readonly instrument: string;
  readonly interval: string;
  readonly target_asset: ContextAssetClass;
  readonly candle_count: number;
  readonly horizon: TargetHorizon;
  readonly total_trials_evaluated: number;
  readonly replay_config_hash: string;
  readonly replay_audit: Readonly<HistoricalContextReplayOutput['audit']>;
  readonly event_study: Readonly<EventStudyReport>;
  readonly strategy_ablations: readonly Readonly<StrategyReplayAblationRow>[];
  readonly aggregate_real_mean_paired_delta_bps: number;
  readonly aggregate_real_delta_net_pnl_usdt: number;
  readonly latency_stress_sweep: readonly Readonly<LatencyStressPointResult>[];
  readonly placebo_controls: readonly Readonly<PlaceboControlComparison>[];
  readonly system2_ml_comparison: Readonly<System2ContextWalkForwardComparison> | null;
  readonly verdict: AblationVerdict;
  readonly verdict_reasons: readonly string[];
  readonly study_report_hash: string;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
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

interface SingleRunOutput {
  readonly closedPositions: number;
  readonly avgNetReturnBps: number;
  readonly netPnlUsdt: number;
  readonly maxDrawdown: number | null;
  readonly closedByDecisionBar: ReadonlyMap<number, number>;
  readonly closedReturns: readonly number[];
}

function executeStrategyOverCandles(
  strat: TradingStrategy,
  candles: readonly CanonicalCandleEvent[],
  snapshots: readonly Readonly<ContextFusedSnapshot>[],
  paperEngine: PaperExecutionEngine,
  datasetIdentity: string,
  horizon: TargetHorizon,
  minCooldownBars?: number,
): SingleRunOutput {
  const indicators = snapshots.map((s) => s.indicator_snapshot);
  const { bundle, resolver } = generateStrategySignals(strat, candles, indicators, {
    horizon,
    dataset_identity: datasetIdentity,
    min_cooldown_bars: minCooldownBars,
  });

  const out = paperEngine.run({
    admission_mode: 'SINGLE_MODEL',
    dataset_identity: datasetIdentity,
    candles,
    signals: bundle.signals,
    logistic_model_id: bundle.artifact_model_id,
    ridge_model_id: bundle.artifact_model_id,
    signal_config_hash: bundle.signal_config_hash,
    resolver,
  });

  const decisionBarBySig = new Map<string, number>();
  for (const s of bundle.signals) {
    decisionBarBySig.set(s.signal_id, s.decision_candle_index);
  }

  const closedByBar = new Map<number, number>();
  for (const p of out.result.positions) {
    if (p.exit_candle_index !== null && p.net_return !== null) {
      const bar = decisionBarBySig.get(p.signal_id);
      if (bar !== undefined) closedByBar.set(bar, p.net_return);
    }
  }

  return {
    closedPositions: out.result.closed_positions,
    avgNetReturnBps: out.result.trade_metrics.avg_net_return_bps,
    netPnlUsdt: out.result.trade_metrics.net_pnl_usdt,
    maxDrawdown: out.result.time_series_metrics.max_drawdown,
    closedByDecisionBar: closedByBar,
    closedReturns: closedReturnsOf(out.result.positions),
  };
}

/**
 * Builds chronological paired per-opportunity return deltas and computes the local
 * cluster-aware overlap block size for Circular Block Bootstrap / Permutation:
 *  - Counts the maximum number of active decision bars falling within any single
 *    overlapping horizon window [bars[i], bars[i] + horizon), capped at horizon.
 *  - Sparse non-overlapping trades (gap >= horizon) yield block_size = 1.
 *  - Burst-clustered consecutive trades (e.g., 10 bars in [35..44] with H=15) yield block_size = 10
 *    even if separated by hundreds of quiet bars (never collapses to 1!).
 */
function buildPairedReturnDeltas(
  baseByBar: ReadonlyMap<number, number>,
  gatedByBar: ReadonlyMap<number, number>,
  horizon: number,
): { readonly deltas: number[]; readonly overlapBlockSize: number } {
  const barSet = new Set<number>();
  for (const b of baseByBar.keys()) barSet.add(b);
  for (const b of gatedByBar.keys()) barSet.add(b);
  const bars = [...barSet].sort((a, b) => a - b);
  const deltas = bars.map((bar) => (gatedByBar.get(bar) ?? 0) - (baseByBar.get(bar) ?? 0));

  let maxOverlap = 1;
  let right = 0;
  for (let left = 0; left < bars.length; left++) {
    while (right < bars.length && bars[right] < bars[left] + horizon) {
      right++;
    }
    const windowCount = right - left;
    if (windowCount > maxOverlap) maxOverlap = windowCount;
  }
  const overlapBlockSize = Math.max(1, Math.min(horizon, maxOverlap));
  return { deltas, overlapBlockSize };
}

export class ContextWalkForwardAblationRunner {
  private readonly replayer = new HistoricalContextReplayer();
  private readonly eventStudyAnalyzer = new EventStudyAnalyzer();

  public run(input: Phase9AblationInput): Readonly<Phase9AblationStudyReport> {
    if (input.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: ContextWalkForwardAblationRunner requires candles');
    }
    if (input.base_strategies.length === 0) {
      throw new Error('EMPTY_STRATEGIES: ContextWalkForwardAblationRunner requires at least one strategy');
    }

    const replayCfg = createReplayConfig(input.replay_config);
    const seed = input.prng_seed ?? 202609;
    const bootIters = input.bootstrap_iterations ?? 1000;

    // 1. Primary Realistic-Lag Replay (enforces min +5m news / +15s calendar lag by default!)
    const primaryReplay = this.replayer.replay({
      dataset_identity: input.dataset_identity,
      candles: input.candles,
      raw_context_items: input.raw_context_items,
      target_asset: input.target_asset,
      target_timeframe: input.target_timeframe,
      replay_config: replayCfg,
      fusion_config: input.fusion_config,
      indicator_config: input.indicator_config,
      context_config: input.context_config,
    });

    const activeCandles = primaryReplay.candles;
    const eventStudy = this.eventStudyAnalyzer.analyze({
      replay: primaryReplay,
      replay_config: replayCfg,
      fusion_config: input.fusion_config,
    });

    const execCfg = createExecutionConfig({
      latency_mode: 'ZERO_LATENCY',
      p_meta_threshold: 0.0,
      min_predicted_return: -1.0,
      ...(input.execution_config ?? {}),
    });
    const paperEngine = new PaperExecutionEngine(execCfg);

    // Run baseline (Without-Context) once per strategy
    const baseRuns = input.base_strategies.map((strat) => ({
      strat,
      run: executeStrategyOverCandles(
        strat,
        activeCandles,
        primaryReplay.snapshots,
        paperEngine,
        input.dataset_identity,
        input.horizon,
        input.min_cooldown_bars,
      ),
    }));

    // Honest total trials N across the ENTIRE experiment family:
    //   base arms + gated arms + lag sweep points * strategies + 2 placebos * strategies + optional ML (2 arms) + prior_trials
    const priorTrials = input.prior_trials_count ?? 0;
    if (!Number.isSafeInteger(priorTrials) || priorTrials < 0) {
      throw new Error(
        `INVALID_PRIOR_TRIALS: prior_trials_count must be a non-negative safe integer (received: ${String(priorTrials)})`,
      );
    }
    const mlTrialCount = input.system2_ml?.enabled ? 2 : 0;
    const totalTrials = Math.max(
      1,
      input.base_strategies.length * (2 + replayCfg.lag_sweep_seconds.length + 2) +
        mlTrialCount +
        priorTrials,
    );

    // 2. Track A: Primary With-Context Strategy Ablation + Paired Block Bootstrap / Permutation
    const rawGatedRuns = baseRuns.map((b, idx) => {
      const gatedStrat = new ContextGatedStrategyWrapper(
        b.strat,
        primaryReplay.snapshots,
        input.gate_options,
      );
      const gatedRun = executeStrategyOverCandles(
        gatedStrat,
        activeCandles,
        primaryReplay.snapshots,
        paperEngine,
        input.dataset_identity,
        input.horizon,
        input.min_cooldown_bars,
      );
      const { deltas: pairedDeltas, overlapBlockSize } = buildPairedReturnDeltas(
        b.run.closedByDecisionBar,
        gatedRun.closedByDecisionBar,
        input.horizon,
      );
      const sig = evaluatePairedBlockSignificance({
        paired_deltas: pairedDeltas,
        block_size: overlapBlockSize,
        iterations: bootIters,
        seed: seed + idx * 31,
      });
      return { base: b, gatedRun, pairedDeltas, sig };
    });

    const adjustedSigs = adjustPairedFamilyMultipleTesting(
      rawGatedRuns.map((r) => r.sig),
      totalTrials,
    );

    const prelimDsrs: Readonly<DeflatedSharpeEvaluation>[] = [];
    for (const item of rawGatedRuns) {
      prelimDsrs.push(evaluateTrialDeflatedSharpe(item.base.run.closedReturns, totalTrials));
      prelimDsrs.push(evaluateTrialDeflatedSharpe(item.gatedRun.closedReturns, totalTrials));
    }
    const dsrBhQ = computeBenjaminiHochbergQValues(
      prelimDsrs.map((d) => d.raw_p_value),
      totalTrials,
    );
    const finalizedDsrs = prelimDsrs.map((d, i) =>
      deepFreeze({
        ...d,
        bh_fdr_q_value: dsrBhQ[i] !== null ? round6(dsrBhQ[i]!) : null,
        survives_multiple_testing:
          d.sample_size_trades >= 30 &&
          d.deflated_sharpe_ratio !== null &&
          d.deflated_sharpe_ratio >= 0.95 &&
          dsrBhQ[i] !== null &&
          dsrBhQ[i]! <= 0.05,
      }),
    );

    const strategyAblations: Readonly<StrategyReplayAblationRow>[] = rawGatedRuns.map((item, idx) => {
      const bRun = item.base.run;
      const gRun = item.gatedRun;

      let blockedCount = 0;
      let blockedRetSum = 0;
      for (const [barIdx, ret] of bRun.closedByDecisionBar.entries()) {
        if (!gRun.closedByDecisionBar.has(barIdx)) {
          blockedCount++;
          blockedRetSum += ret;
        }
      }

      return deepFreeze({
        strategy_id: item.base.strat.metadata.strategy_id,
        display_name: item.base.strat.metadata.display_name,
        baseline_closed_trades: bRun.closedPositions,
        baseline_avg_net_return_bps: bRun.avgNetReturnBps,
        baseline_net_pnl_usdt: bRun.netPnlUsdt,
        baseline_max_drawdown: bRun.maxDrawdown,
        baseline_dsr: finalizedDsrs[idx * 2],

        gated_closed_trades: gRun.closedPositions,
        gated_avg_net_return_bps: gRun.avgNetReturnBps,
        gated_net_pnl_usdt: gRun.netPnlUsdt,
        gated_max_drawdown: gRun.maxDrawdown,
        gated_dsr: finalizedDsrs[idx * 2 + 1],

        blocked_trades_count: blockedCount,
        blocked_trades_avg_net_return_bps:
          blockedCount > 0 ? round6((blockedRetSum / blockedCount) * 10_000) : null,
        delta_net_pnl_usdt: round6(gRun.netPnlUsdt - bRun.netPnlUsdt),
        filter_value_added_bps: round6(gRun.avgNetReturnBps - bRun.avgNetReturnBps),
        delta_max_drawdown:
          bRun.maxDrawdown !== null && gRun.maxDrawdown !== null
            ? round6(gRun.maxDrawdown - bRun.maxDrawdown)
            : null,
        paired_significance: adjustedSigs[idx],
      });
    });

    const aggregateRealPairedBps = round6(
      strategyAblations.reduce((acc, r) => acc + r.paired_significance.mean_delta_bps, 0) /
        strategyAblations.length,
    );
    const aggregateRealDeltaPnl = round6(
      strategyAblations.reduce((acc, r) => acc + r.delta_net_pnl_usdt, 0),
    );

    // Helper to evaluate any snapshot stream (for Lag Stress Sweep & Placebos) against baseRuns
    const evaluateGatedStreamSummary = (snapshots: readonly Readonly<ContextFusedSnapshot>[]) => {
      let sumPairedBps = 0;
      let sumFilterAddedBps = 0;
      let totalBlocked = 0;
      let totalDeltaPnl = 0;

      for (const b of baseRuns) {
        const gatedStrat = new ContextGatedStrategyWrapper(b.strat, snapshots, input.gate_options);
        const gRun = executeStrategyOverCandles(
          gatedStrat,
          activeCandles,
          snapshots,
          paperEngine,
          input.dataset_identity,
          input.horizon,
          input.min_cooldown_bars,
        );
        const { deltas } = buildPairedReturnDeltas(
          b.run.closedByDecisionBar,
          gRun.closedByDecisionBar,
          input.horizon,
        );
        const meanDeltaBps =
          deltas.length > 0
            ? (deltas.reduce((a, x) => a + x, 0) / deltas.length) * 10_000
            : 0;
        let blocked = 0;
        for (const barIdx of b.run.closedByDecisionBar.keys()) {
          if (!gRun.closedByDecisionBar.has(barIdx)) blocked++;
        }
        sumPairedBps += meanDeltaBps;
        sumFilterAddedBps += gRun.avgNetReturnBps - b.run.avgNetReturnBps;
        totalBlocked += blocked;
        totalDeltaPnl += gRun.netPnlUsdt - b.run.netPnlUsdt;
      }

      return {
        meanPairedDeltaBps: round6(sumPairedBps / baseRuns.length),
        meanFilterAddedBps: round6(sumFilterAddedBps / baseRuns.length),
        totalBlocked,
        totalDeltaPnl: round6(totalDeltaPnl),
      };
    };

    // 3. Track C: Latency Stress Sweep (sorted ascending, e.g., +0s, +120s, +300s, +900s)
    const baseMinNewsLagSec = replayCfg.lag_policy.enforce_minimum_lag
      ? Math.floor(replayCfg.lag_policy.min_news_lag_us / 1_000_000)
      : 0;
    const baseExtraStressUs = replayCfg.lag_policy.extra_stress_lag_us;
    const latencyStressSweep: Readonly<LatencyStressPointResult>[] =
      replayCfg.lag_sweep_seconds.map((extraSec) => {
        const totalExtraUs = baseExtraStressUs + extraSec * 1_000_000;
        const stressReplay = this.replayer.replay({
          dataset_identity: `${input.dataset_identity}__lag_${extraSec}s`,
          candles: activeCandles,
          raw_context_items: input.raw_context_items,
          target_asset: input.target_asset,
          replay_config: {
            ...replayCfg,
            lag_policy: {
              ...replayCfg.lag_policy,
              extra_stress_lag_us: totalExtraUs,
            },
          },
          fusion_config: input.fusion_config,
          indicator_config: input.indicator_config,
          context_config: input.context_config,
        });
        const summary = evaluateGatedStreamSummary(stressReplay.snapshots);
        return deepFreeze({
          extra_lag_seconds: extraSec,
          effective_min_news_lag_seconds:
            baseMinNewsLagSec + Math.floor(totalExtraUs / 1_000_000),
          mean_paired_delta_bps: summary.meanPairedDeltaBps,
          mean_filter_value_added_bps: summary.meanFilterAddedBps,
          total_blocked_trades: summary.totalBlocked,
          total_delta_net_pnl_usdt: summary.totalDeltaPnl,
          lag_padded_items_count: stressReplay.audit.lag_padded_items_count,
        });
      });

    // 4. Track D: Dual Placebo Controls built strictly on top of lag-adjusted primary items
    //    so exact t_eff_avail & event density invariants hold!
    const spanStart = activeCandles[0].start_time;
    const spanEnd = activeCandles[activeCandles.length - 1].end_time;

    const polarityPlacebo = generatePolarityShufflePlacebo({
      items: primaryReplay.adjusted_items,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: seed + 101,
    });
    const timeShiftPlacebo = generateBlockTimeShiftPlacebo({
      items: primaryReplay.adjusted_items,
      span_start_us: spanStart,
      span_end_us: spanEnd,
      seed: seed + 202,
    });

    const placeboControls: Readonly<PlaceboControlComparison>[] = [
      polarityPlacebo,
      timeShiftPlacebo,
    ].map((plBatch) => {
      // Do NOT double-pad lags (items are already lag-adjusted); enforce_minimum_lag: false preserves exact placebo timestamps!
      const plReplay = this.replayer.replay({
        dataset_identity: `${input.dataset_identity}__${plBatch.mode}`,
        candles: activeCandles,
        raw_context_items: plBatch.items,
        target_asset: input.target_asset,
        replay_config: {
          ...replayCfg,
          lag_policy: {
            ...replayCfg.lag_policy,
            enforce_minimum_lag: false,
            extra_stress_lag_us: 0,
          },
        },
        fusion_config: input.fusion_config,
        indicator_config: input.indicator_config,
        context_config: input.context_config,
      });
      const summary = evaluateGatedStreamSummary(plReplay.snapshots);
      return deepFreeze({
        mode: plBatch.mode,
        invariance_audit: plBatch.audit,
        mean_paired_delta_bps: summary.meanPairedDeltaBps,
        mean_filter_value_added_bps: summary.meanFilterAddedBps,
        total_blocked_trades: summary.totalBlocked,
        total_delta_net_pnl_usdt: summary.totalDeltaPnl,
        real_beats_placebo_bps: round6(aggregateRealPairedBps - summary.meanPairedDeltaBps),
      });
    });

    // 5. Optional Track B: System 2 ML Expanding Walk-Forward (PRICE_ONLY vs PRICE_PLUS_CONTEXT)
    let sys2Comparison: Readonly<System2ContextWalkForwardComparison> | null = null;
    if (input.system2_ml?.enabled) {
      sys2Comparison = runSystem2ContextWalkForwardComparison({
        dataset_identity: `${input.dataset_identity}__sys2`,
        candles: activeCandles,
        fused_snapshots: primaryReplay.snapshots,
        direction: input.system2_ml.direction ?? 'LONG',
        horizon: input.horizon,
        min_train_candles: input.system2_ml.min_train_candles ?? Math.floor(activeCandles.length * 0.45),
        val_window_candles: input.system2_ml.val_window_candles ?? Math.max(20, Math.floor(activeCandles.length * 0.15)),
        min_train_samples: input.system2_ml.min_train_samples ?? 25,
        p_meta_threshold: input.system2_ml.p_meta_threshold ?? 0.5,
        execution_config: input.execution_config,
      });
    }

    // 6. Honest Scientific Verdict Engine (strictly welcomes NEUTRAL / NEGATIVE results!)
    const verdictReasons: string[] = [];
    const maxPlaceboDeltaBps = Math.max(
      ...placeboControls.map((p) => p.mean_paired_delta_bps),
    );
    const beatsAllPlacebos = aggregateRealPairedBps > maxPlaceboDeltaBps;

    // Check lag survival across all tested stress points up to 300s (specifically the highest point <= 300s)
    const pointsUpTo300 = latencyStressSweep.filter((pt) => pt.extra_lag_seconds <= 300);
    const stress300 =
      pointsUpTo300.length > 0
        ? pointsUpTo300[pointsUpTo300.length - 1]
        : latencyStressSweep[0];
    const survivesLagStress =
      pointsUpTo300.length > 0
        ? pointsUpTo300.every((pt) => pt.mean_paired_delta_bps > 0)
        : stress300.mean_paired_delta_bps > 0;

    // Does at least one strategy achieve statistically significant positive paired delta after BH-FDR?
    const significantPositiveStrategies = strategyAblations.filter(
      (row) =>
        row.paired_significance.mean_delta_bps > 0 &&
        row.paired_significance.ci95_low_bps !== null &&
        row.paired_significance.ci95_low_bps > 0 &&
        row.paired_significance.bh_fdr_q_value !== null &&
        row.paired_significance.bh_fdr_q_value <= 0.05,
    );

    let verdict: AblationVerdict;
    if (
      aggregateRealPairedBps > 0 &&
      significantPositiveStrategies.length > 0 &&
      beatsAllPlacebos &&
      survivesLagStress
    ) {
      verdict = 'POSITIVE_EDGE_CANDIDATE';
      verdictReasons.push(
        `Real With-Context mean paired delta (+${aggregateRealPairedBps.toFixed(2)} bps) beats both placebos (max placebo=${maxPlaceboDeltaBps.toFixed(2)} bps).`,
      );
      verdictReasons.push(
        `${significantPositiveStrategies.length}/${strategyAblations.length} strategy arm(s) passed 95% block-bootstrap CI > 0 and BH-FDR q <= 0.05 (honest N_trials=${totalTrials}).`,
      );
      verdictReasons.push(
        `Edge survives +${stress300.extra_lag_seconds}s extra availability lag (+${stress300.mean_paired_delta_bps.toFixed(2)} bps).`,
      );
    } else if (aggregateRealPairedBps <= 0 || !beatsAllPlacebos) {
      verdict = 'NEGATIVE_NO_CONTEXT_EDGE';
      if (aggregateRealPairedBps <= 0) {
        verdictReasons.push(
          `Real With-Context did not improve net return after costs (mean paired delta=${aggregateRealPairedBps.toFixed(2)} bps <= 0).`,
        );
      }
      if (!beatsAllPlacebos) {
        verdictReasons.push(
          `Real With-Context (${aggregateRealPairedBps.toFixed(2)} bps) failed to outperform placebo null control (max placebo=${maxPlaceboDeltaBps.toFixed(2)} bps) => no proven semantic advantage.`,
        );
      }
    } else {
      verdict = 'INCONCLUSIVE_NEUTRAL';
      verdictReasons.push(
        `Positive point estimate (+${aggregateRealPairedBps.toFixed(2)} bps) beats placebos (max=${maxPlaceboDeltaBps.toFixed(2)} bps),`,
      );
      if (significantPositiveStrategies.length === 0) {
        verdictReasons.push(
          `but failed strict paired multiple-testing significance (95% block-bootstrap CI > 0 & BH-FDR q <= 0.05 across N_trials=${totalTrials}).`,
        );
      }
      if (!survivesLagStress) {
        verdictReasons.push(
          `but edge did not survive +${stress300.extra_lag_seconds}s latency stress (${stress300.mean_paired_delta_bps.toFixed(2)} bps).`,
        );
      }
    }

    const reportWithoutHash = {
      dataset_identity: input.dataset_identity,
      instrument: activeCandles[0].instrument,
      interval: activeCandles[0].interval,
      target_asset: input.target_asset,
      candle_count: activeCandles.length,
      horizon: input.horizon,
      total_trials_evaluated: totalTrials,
      replay_config_hash: replayCfg.replay_config_hash,
      replay_audit: primaryReplay.audit,
      event_study: eventStudy,
      strategy_ablations: strategyAblations,
      aggregate_real_mean_paired_delta_bps: normalizeZero(aggregateRealPairedBps),
      aggregate_real_delta_net_pnl_usdt: normalizeZero(aggregateRealDeltaPnl),
      latency_stress_sweep: latencyStressSweep,
      placebo_controls: placeboControls,
      system2_ml_comparison: sys2Comparison,
      verdict,
      verdict_reasons: verdictReasons,
    };

    const study_report_hash = sha256Hex(canonicalSerialize(reportWithoutHash));
    return deepFreeze({ ...reportWithoutHash, study_report_hash });
  }
}

/**
 * Formats a Phase9AblationStudyReport as a clean, transparent Markdown summary table.
 */
export function formatPhase9StudyMarkdown(report: Readonly<Phase9AblationStudyReport>): string {
  const lines: string[] = [];
  lines.push(
    `# QuantForge Phase 9 — Historical Context Replay & Controlled Ablation (${report.target_asset}, ${report.interval}, H=${report.horizon})`,
  );
  lines.push(
    `Bars=${report.candle_count} | Trials(honest N)=${report.total_trials_evaluated} | Lag-Padded=${report.replay_audit.lag_padded_items_count} | Liveblogs Stripped=${report.replay_audit.sanitization_stats.liveblog_bodies_stripped} | Hash=${report.study_report_hash.slice(0, 16)}...`,
  );
  lines.push('');
  lines.push(`**VERDICT:** \`${report.verdict}\``);
  for (const r of report.verdict_reasons) {
    lines.push(`- ${r}`);
  }
  lines.push('');
  lines.push('## Track A — Strategy Ablation (Without-Context vs With-Context)');
  lines.push(
    '| Strategy | Base Trades | Gated Trades | Blocked | Blocked Avg (bps) | Delta PnL (USDT) | Delta MDD | Paired Delta (bps) | 95% Boot CI (bps) | BH-FDR q |',
  );
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const row of report.strategy_ablations) {
    const blockedAvg =
      row.blocked_trades_avg_net_return_bps !== null
        ? row.blocked_trades_avg_net_return_bps.toFixed(2)
        : 'n/a';
    const dMdd =
      row.delta_max_drawdown !== null ? `${(row.delta_max_drawdown * 100).toFixed(2)}%` : 'n/a';
    const ci =
      row.paired_significance.ci95_low_bps !== null &&
      row.paired_significance.ci95_high_bps !== null
        ? `[${row.paired_significance.ci95_low_bps.toFixed(1)}, ${row.paired_significance.ci95_high_bps.toFixed(1)}]`
        : 'n/a';
    const q =
      row.paired_significance.bh_fdr_q_value !== null
        ? row.paired_significance.bh_fdr_q_value.toFixed(4)
        : 'n/a';
    lines.push(
      `| ${row.display_name} | ${row.baseline_closed_trades} | ${row.gated_closed_trades} | ${row.blocked_trades_count} | ${blockedAvg} | ${row.delta_net_pnl_usdt.toFixed(2)} | ${dMdd} | ${row.paired_significance.mean_delta_bps.toFixed(2)} | ${ci} | ${q} |`,
    );
  }
  lines.push('');
  lines.push('## Track C — Availability Latency Stress Sweep');
  lines.push('| Extra Lag (s) | Effective Min News Lag (s) | Mean Paired Delta (bps) | Blocked Trades | Delta PnL (USDT) |');
  lines.push('| :---: | :---: | :---: | :---: | :---: |');
  for (const pt of report.latency_stress_sweep) {
    lines.push(
      `| +${pt.extra_lag_seconds}s | ${pt.effective_min_news_lag_seconds}s | ${pt.mean_paired_delta_bps.toFixed(2)} | ${pt.total_blocked_trades} | ${pt.total_delta_net_pnl_usdt.toFixed(2)} |`,
    );
  }
  lines.push('');
  lines.push('## Track D — Placebo Negative Controls (Density & Lag Preserved)');
  lines.push('| Placebo Control | Count Preserved | Exact Lags Preserved | Exact t_eff_avail Preserved | Placebo Delta (bps) | Real minus Placebo (bps) |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: |');
  for (const pl of report.placebo_controls) {
    lines.push(
      `| ${pl.mode} | ${pl.invariance_audit.count_preserved} | ${pl.invariance_audit.exact_lags_preserved} | ${pl.invariance_audit.exact_availability_timestamps_preserved} | ${pl.mean_paired_delta_bps.toFixed(2)} | ${pl.real_beats_placebo_bps.toFixed(2)} |`,
    );
  }

  if (report.system2_ml_comparison) {
    const ml = report.system2_ml_comparison;
    lines.push('');
    lines.push('## Track B — System 2 ML Expanding Walk-Forward (FOLD_MANIFEST_SET)');
    lines.push(
      `- PRICE_ONLY: AUC=${ml.price_only.classification_metrics.roc_auc?.toFixed(4) ?? 'n/a'}, AvgNet=${ml.price_only.simulation_result.trade_metrics.avg_net_return_bps.toFixed(2)} bps, PnL=${ml.price_only.simulation_result.trade_metrics.net_pnl_usdt.toFixed(2)} USDT`,
    );
    lines.push(
      `- PRICE_PLUS_CONTEXT: AUC=${ml.price_plus_context.classification_metrics.roc_auc?.toFixed(4) ?? 'n/a'}, AvgNet=${ml.price_plus_context.simulation_result.trade_metrics.avg_net_return_bps.toFixed(2)} bps, PnL=${ml.price_plus_context.simulation_result.trade_metrics.net_pnl_usdt.toFixed(2)} USDT`,
    );
    lines.push(
      `- Delta: AUC=${ml.delta_roc_auc?.toFixed(4) ?? 'n/a'}, AvgNet=${ml.delta_avg_net_return_bps.toFixed(2)} bps, PnL=${ml.delta_net_pnl_usdt.toFixed(2)} USDT`,
    );
  }

  return lines.join('\n');
}
