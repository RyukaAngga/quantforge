/**
 * QuantForge Phase 6.5 (Bagian 2) — StrategyComparisonArena.
 *
 * Evaluates multiple TradingStrategies (and optional external System 1 + System 2 tracks)
 * head-to-head on identical candles and ExecutionConfig through the verified Phase 6.1
 * PaperExecutionEngine, producing:
 *  - Deterministic Leaderboard (ranked by net PnL, Sharpe, UTF-16 strategy_id)
 *  - Pairwise Confluence / Agreement Matrix ("Matriks Cocoklogi") with conditional
 *    win-rate & average net return when strategies agree vs fire independently
 *  - Cost & Horizon Sensitivity Sweep (ZERO_FRICTION vs realistic market preset)
 *  - Canonical SHA-256 report hashes with zero wall-clock metadata
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { TargetHorizon } from '@quantforge/statistical-engine';
import {
  canonicalSerialize,
  compareIdentifier,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type { ResearchSignal, SignalDirection } from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  createExecutionConfig,
} from '@quantforge/paper-execution';
import type { ExecutionConfigOptions, PaperPosition } from '@quantforge/paper-execution';
import type { IndicatorConfigOptions } from '../types.js';
import { TechnicalIndicatorEngine } from '../indicators/TechnicalIndicatorEngine.js';
import { normalizeZero } from '../indicators/validation.js';
import { generateStrategySignals } from '../adapter/StrategyToSignalAdapter.js';
import {
  createMarketExecutionConfig,
  type MarketPresetName,
} from '../adapter/MarketExecutionPresets.js';
import type {
  ArenaStrategyResult,
  ComparisonArenaInput,
  ComparisonReport,
  ConfluencePairMetrics,
  CostHorizonSweepEntry,
  CostHorizonSweepReport,
  TradingStrategy,
} from '../strategy/types.js';

interface BarSignalEntry {
  readonly direction: SignalDirection;
  readonly closedNetReturn: number | null;
}

function buildBarSignalMap(
  signals: readonly Readonly<ResearchSignal>[],
  positions: readonly Readonly<PaperPosition>[],
): ReadonlyMap<number, BarSignalEntry> {
  const closedReturnBySignalId = new Map<string, number>();
  for (const pos of positions) {
    if (pos.exit_candle_index !== null && pos.net_return !== null) {
      closedReturnBySignalId.set(pos.signal_id, pos.net_return);
    }
  }

  const byBar = new Map<number, BarSignalEntry>();
  for (const sig of signals) {
    if (sig.status !== 'ELIGIBLE') continue;
    byBar.set(sig.decision_candle_index, {
      direction: sig.direction,
      closedNetReturn: closedReturnBySignalId.get(sig.signal_id) ?? null,
    });
  }
  return byBar;
}

function computeConfluencePair(
  strategyAId: string,
  mapA: ReadonlyMap<number, BarSignalEntry>,
  strategyBId: string,
  mapB: ReadonlyMap<number, BarSignalEntry>,
): Readonly<ConfluencePairMetrics> {
  const unionBars = new Set<number>();
  for (const k of mapA.keys()) unionBars.add(k);
  for (const k of mapB.keys()) unionBars.add(k);

  const sortedBars = [...unionBars].sort((a, b) => a - b);

  let bothLong = 0;
  let bothShort = 0;
  let conflict = 0;
  let onlyA = 0;
  let onlyB = 0;

  let agreedClosed = 0;
  let agreedWins = 0;
  let agreedRetSum = 0;

  let aOnlyClosed = 0;
  let aOnlyRetSum = 0;

  let bOnlyClosed = 0;
  let bOnlyRetSum = 0;

  for (const barIdx of sortedBars) {
    const a = mapA.get(barIdx);
    const b = mapB.get(barIdx);

    if (a && b) {
      if (a.direction === b.direction) {
        if (a.direction === 'LONG_HYPOTHESIS') bothLong++;
        else bothShort++;

        const ret = a.closedNetReturn ?? b.closedNetReturn;
        if (ret !== null) {
          agreedClosed++;
          agreedRetSum += ret;
          if (ret > 0) agreedWins++;
        }
      } else {
        conflict++;
      }
    } else if (a) {
      onlyA++;
      if (a.closedNetReturn !== null) {
        aOnlyClosed++;
        aOnlyRetSum += a.closedNetReturn;
      }
    } else if (b) {
      onlyB++;
      if (b.closedNetReturn !== null) {
        bOnlyClosed++;
        bOnlyRetSum += b.closedNetReturn;
      }
    }
  }

  const unionActive = sortedBars.length;
  const agreedBars = bothLong + bothShort;

  return deepFreeze({
    strategy_a_id: strategyAId,
    strategy_b_id: strategyBId,
    both_long_bars: bothLong,
    both_short_bars: bothShort,
    conflict_bars: conflict,
    only_a_bars: onlyA,
    only_b_bars: onlyB,
    union_active_bars: unionActive,
    agreement_rate: unionActive > 0 ? normalizeZero(agreedBars / unionActive) : null,
    agreed_closed_trades: agreedClosed,
    agreed_win_rate: agreedClosed > 0 ? normalizeZero(agreedWins / agreedClosed) : null,
    agreed_avg_net_return_bps:
      agreedClosed > 0 ? normalizeZero((agreedRetSum / agreedClosed) * 10_000) : null,
    a_only_closed_trades: aOnlyClosed,
    a_only_avg_net_return_bps:
      aOnlyClosed > 0 ? normalizeZero((aOnlyRetSum / aOnlyClosed) * 10_000) : null,
    b_only_closed_trades: bOnlyClosed,
    b_only_avg_net_return_bps:
      bOnlyClosed > 0 ? normalizeZero((bOnlyRetSum / bOnlyClosed) * 10_000) : null,
  });
}

function compareLeaderboardEntries(
  a: Omit<ArenaStrategyResult, 'rank'>,
  b: Omit<ArenaStrategyResult, 'rank'>,
): number {
  const pnlDiff =
    b.simulation_result.trade_metrics.net_pnl_usdt -
    a.simulation_result.trade_metrics.net_pnl_usdt;
  if (Math.abs(pnlDiff) > 1e-12) return pnlDiff;

  const sharpeA = a.simulation_result.time_series_metrics.annualized_sharpe;
  const sharpeB = b.simulation_result.time_series_metrics.annualized_sharpe;
  if (sharpeA !== null && sharpeB !== null && Math.abs(sharpeB - sharpeA) > 1e-12) {
    return sharpeB - sharpeA;
  }
  if (sharpeA !== null && sharpeB === null) return -1;
  if (sharpeA === null && sharpeB !== null) return 1;

  return compareIdentifier(a.strategy_id, b.strategy_id);
}

export class StrategyComparisonArena {
  /**
   * Executes a full head-to-head paper benchmark and pairwise Confluence Matrix.
   */
  public compare(input: ComparisonArenaInput): Readonly<ComparisonReport> {
    if (input.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: StrategyComparisonArena requires at least one candle');
    }

    const externalTracks = input.external_tracks ?? [];
    if (input.strategies.length === 0 && externalTracks.length === 0) {
      throw new Error(
        'EMPTY_STRATEGIES: StrategyComparisonArena requires at least one strategy or external track',
      );
    }

    const seenIds = new Set<string>();
    for (const s of input.strategies) {
      if (seenIds.has(s.metadata.strategy_id)) {
        throw new Error(`DUPLICATE_STRATEGY_ID: duplicate strategy "${s.metadata.strategy_id}"`);
      }
      seenIds.add(s.metadata.strategy_id);
    }
    for (const t of externalTracks) {
      if (seenIds.has(t.track_id)) {
        throw new Error(`DUPLICATE_STRATEGY_ID: duplicate track "${t.track_id}"`);
      }
      seenIds.add(t.track_id);
    }

    const indicatorEngine = new TechnicalIndicatorEngine(input.indicator_config);
    const snapshots = indicatorEngine.computeBatch(input.candles);

    const execConfig = createExecutionConfig({
      latency_mode: 'ZERO_LATENCY',
      p_meta_threshold: 0.0,
      min_predicted_return: -1.0,
      ...(input.execution_config ?? {}),
    });
    const paperEngine = new PaperExecutionEngine(execConfig);

    const unsortedEntries: Omit<ArenaStrategyResult, 'rank'>[] = [];
    const barMapsById = new Map<string, ReadonlyMap<number, BarSignalEntry>>();

    for (const strategy of input.strategies) {
      const { bundle, resolver } = generateStrategySignals(
        strategy,
        input.candles,
        snapshots,
        {
          horizon: input.horizon,
          dataset_identity: input.dataset_identity,
          min_cooldown_bars: input.min_cooldown_bars,
        },
      );

      const runOutput = paperEngine.run({
        admission_mode: 'SINGLE_MODEL',
        dataset_identity: input.dataset_identity,
        candles: input.candles,
        signals: bundle.signals,
        logistic_model_id: bundle.artifact_model_id,
        ridge_model_id: bundle.artifact_model_id,
        signal_config_hash: bundle.signal_config_hash,
        resolver,
      });

      barMapsById.set(
        bundle.strategy_id,
        buildBarSignalMap(bundle.signals, runOutput.result.positions),
      );

      unsortedEntries.push({
        strategy_id: bundle.strategy_id,
        display_name: bundle.display_name,
        strategy_config_hash: bundle.strategy_config_hash,
        source: 'STRATEGY',
        horizon: input.horizon,
        long_signals: bundle.long_signals,
        short_signals: bundle.short_signals,
        simulation_result: runOutput.result,
        simulation_result_hash: runOutput.simulation_result_hash,
        run_output: runOutput,
      });
    }

    for (const track of externalTracks) {
      const runOutput = paperEngine.run({
        admission_mode: 'SINGLE_MODEL',
        dataset_identity: input.dataset_identity,
        candles: input.candles,
        signals: track.signals,
        logistic_model_id: track.logistic_model_id,
        ridge_model_id: track.ridge_model_id,
        signal_config_hash: track.signal_config_hash,
      });

      const longSignals = track.signals.filter(
        (s) => s.status === 'ELIGIBLE' && s.direction === 'LONG_HYPOTHESIS',
      ).length;
      const shortSignals = track.signals.filter(
        (s) => s.status === 'ELIGIBLE' && s.direction === 'SHORT_HYPOTHESIS',
      ).length;

      barMapsById.set(
        track.track_id,
        buildBarSignalMap(track.signals, runOutput.result.positions),
      );

      unsortedEntries.push({
        strategy_id: track.track_id,
        display_name: track.display_name,
        strategy_config_hash: sha256Hex(
          canonicalSerialize({
            track_id: track.track_id,
            logistic_model_id: track.logistic_model_id,
            ridge_model_id: track.ridge_model_id,
            signal_config_hash: track.signal_config_hash,
          }),
        ),
        source: 'EXTERNAL_TRACK',
        horizon: input.horizon,
        long_signals: longSignals,
        short_signals: shortSignals,
        simulation_result: runOutput.result,
        simulation_result_hash: runOutput.simulation_result_hash,
        run_output: runOutput,
      });
    }

    unsortedEntries.sort(compareLeaderboardEntries);
    const leaderboard: Readonly<ArenaStrategyResult>[] = unsortedEntries.map((entry, idx) =>
      deepFreeze({
        rank: idx + 1,
        ...entry,
      }),
    );

    // Pairwise Confluence Matrix in canonical UTF-16 strategy_id order
    const canonicalIds = [...barMapsById.keys()].sort(compareIdentifier);
    const confluenceMatrix: Readonly<ConfluencePairMetrics>[] = [];
    for (let i = 0; i < canonicalIds.length; i++) {
      for (let j = i + 1; j < canonicalIds.length; j++) {
        const idA = canonicalIds[i];
        const idB = canonicalIds[j];
        confluenceMatrix.push(
          computeConfluencePair(idA, barMapsById.get(idA)!, idB, barMapsById.get(idB)!),
        );
      }
    }

    const firstCandle = input.candles[0];
    const hashPayload = {
      dataset_identity: input.dataset_identity,
      instrument: firstCandle.instrument,
      interval: firstCandle.interval,
      candle_count: input.candles.length,
      horizon: input.horizon,
      indicator_config_hash: indicatorEngine.config.indicator_config_hash,
      execution_config_hash: execConfig.execution_config_hash,
      leaderboard_summary: leaderboard.map((e) => ({
        rank: e.rank,
        strategy_id: e.strategy_id,
        strategy_config_hash: e.strategy_config_hash,
        simulation_result_hash: e.simulation_result_hash,
      })),
      confluence_matrix: confluenceMatrix,
    };

    const comparisonReportHash = sha256Hex(canonicalSerialize(hashPayload));

    return deepFreeze({
      dataset_identity: input.dataset_identity,
      instrument: firstCandle.instrument,
      interval: firstCandle.interval,
      candle_count: input.candles.length,
      horizon: input.horizon,
      indicator_config_hash: indicatorEngine.config.indicator_config_hash,
      execution_config_hash: execConfig.execution_config_hash,
      leaderboard,
      confluence_matrix: confluenceMatrix,
      comparison_report_hash: comparisonReportHash,
    });
  }

  /**
   * Sweeps all strategies across multiple horizons comparing ZERO_FRICTION vs realistic market preset
   * to quantify pure gross edge vs execution cost drag (bps).
   */
  public runCostAndHorizonSweep(params: {
    readonly dataset_identity: string;
    readonly candles: readonly CanonicalCandleEvent[];
    readonly strategies: readonly TradingStrategy[];
    readonly horizons: readonly TargetHorizon[];
    readonly preset: MarketPresetName;
    readonly execution_overrides?: ExecutionConfigOptions;
    readonly indicator_config?: IndicatorConfigOptions;
    readonly min_cooldown_bars?: number;
  }): Readonly<CostHorizonSweepReport> {
    if (params.candles.length === 0) {
      throw new Error('EMPTY_CANDLES: runCostAndHorizonSweep requires at least one candle');
    }
    if (params.horizons.length === 0) {
      throw new Error('EMPTY_HORIZONS: runCostAndHorizonSweep requires at least one horizon');
    }

    const indicatorEngine = new TechnicalIndicatorEngine(params.indicator_config);
    const snapshots = indicatorEngine.computeBatch(params.candles);

    const zeroConfig = createMarketExecutionConfig('ZERO_FRICTION', {
      ...(params.execution_overrides ?? {}),
      taker_fee_bps: 0,
      fixed_slippage_bps: 0,
      slippage_model: 'FIXED_BPS',
      latency_mode: 'ZERO_LATENCY',
    });
    const realisticConfig = createMarketExecutionConfig(
      params.preset,
      params.execution_overrides,
    );

    const zeroEngine = new PaperExecutionEngine(zeroConfig);
    const realisticEngine = new PaperExecutionEngine(realisticConfig);

    const entries: Readonly<CostHorizonSweepEntry>[] = [];
    const sortedStrategies = [...params.strategies].sort((a, b) =>
      compareIdentifier(a.metadata.strategy_id, b.metadata.strategy_id),
    );
    const sortedHorizons = [...params.horizons].sort((a, b) => a - b);

    for (const strategy of sortedStrategies) {
      for (const horizon of sortedHorizons) {
        const { bundle, resolver } = generateStrategySignals(
          strategy,
          params.candles,
          snapshots,
          {
            horizon,
            dataset_identity: params.dataset_identity,
            min_cooldown_bars: params.min_cooldown_bars,
          },
        );

        const zeroRun = zeroEngine.run({
          admission_mode: 'SINGLE_MODEL',
          dataset_identity: params.dataset_identity,
          candles: params.candles,
          signals: bundle.signals,
          logistic_model_id: bundle.artifact_model_id,
          ridge_model_id: bundle.artifact_model_id,
          signal_config_hash: bundle.signal_config_hash,
          resolver,
        });

        const realRun = realisticEngine.run({
          admission_mode: 'SINGLE_MODEL',
          dataset_identity: params.dataset_identity,
          candles: params.candles,
          signals: bundle.signals,
          logistic_model_id: bundle.artifact_model_id,
          ridge_model_id: bundle.artifact_model_id,
          signal_config_hash: bundle.signal_config_hash,
          resolver,
        });

        const zeroAvgBps = zeroRun.result.trade_metrics.avg_net_return_bps;
        const realAvgBps = realRun.result.trade_metrics.avg_net_return_bps;

        entries.push(
          deepFreeze({
            strategy_id: bundle.strategy_id,
            horizon,
            zero_friction_closed_trades: zeroRun.result.closed_positions,
            zero_friction_avg_net_return_bps: zeroAvgBps,
            zero_friction_net_pnl_usdt: zeroRun.result.trade_metrics.net_pnl_usdt,
            realistic_closed_trades: realRun.result.closed_positions,
            realistic_avg_net_return_bps: realAvgBps,
            realistic_net_pnl_usdt: realRun.result.trade_metrics.net_pnl_usdt,
            realistic_win_rate: realRun.result.trade_metrics.win_rate,
            realistic_sharpe: realRun.result.time_series_metrics.annualized_sharpe,
            execution_drag_bps: normalizeZero(zeroAvgBps - realAvgBps),
          }),
        );
      }
    }

    const sweepHash = sha256Hex(
      canonicalSerialize({
        dataset_identity: params.dataset_identity,
        preset_name: params.preset,
        horizons: sortedHorizons,
        zero_config_hash: zeroConfig.execution_config_hash,
        realistic_config_hash: realisticConfig.execution_config_hash,
        entries,
      }),
    );

    return deepFreeze({
      dataset_identity: params.dataset_identity,
      preset_name: params.preset,
      horizons: sortedHorizons,
      entries,
      sweep_report_hash: sweepHash,
    });
  }
}
