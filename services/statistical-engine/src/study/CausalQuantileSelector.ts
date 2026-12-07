import type { HypothesisDirection, LogisticPrediction } from '../types.js';
import { compareIdentifier } from '../utils/CanonicalSerializer.js';

export interface CandidateExecutionMeta {
  readonly match_id: string;
  readonly candle_index: number;
  readonly net_return: number | null;
  readonly base_entry_price?: number;
  readonly base_exit_price?: number;
}

export interface SelectedCausalTrade {
  readonly candidate_id: string;
  readonly match_id: string;
  readonly direction: HypothesisDirection;
  readonly fold_index: number;
  readonly candle_index: number;
  readonly timestamp_us: number;
  readonly p_meta: number;
  readonly threshold_tau: number;
  readonly net_return: number;
  readonly base_entry_price?: number;
  readonly base_exit_price?: number;
}

export interface FoldSelectionDiagnostic {
  readonly fold_index: number;
  readonly long_val_count: number;
  readonly short_val_count: number;
  readonly long_pre_abstain_selected: number;
  readonly short_pre_abstain_selected: number;
  readonly long_selected_fraction: number;
  readonly short_selected_fraction: number;
  readonly abstain_match_count: number;
  readonly surviving_trade_count: number;
  readonly mean_net_return: number | null;
}

export interface FoldConsistencySummary {
  readonly min_trades_per_fold: number;
  readonly eligible_fold_count: number;
  readonly positive_fold_count: number;
  readonly positive_fold_fraction: number;
  readonly positive_fold_percent: number;
}

export interface CausalSelectionResult {
  readonly quantile: number;
  readonly selected_trades: readonly SelectedCausalTrade[];
  readonly total_pre_abstain_selected: number;
  readonly abstain_match_count: number;
  readonly abstain_candidate_count: number;
  readonly mean_net_return: number;
  readonly win_count: number;
  readonly win_rate: number;
  readonly max_concurrent_positions: number;
  readonly per_fold: readonly FoldSelectionDiagnostic[];
  readonly fold_consistency: FoldConsistencySummary;
}

export interface SelectCausalTradesParams {
  readonly horizon: number;
  readonly quantile?: number;
  readonly minTradesPerFoldForConsistency?: number;
  readonly foldThresholds: {
    readonly LONG: ReadonlyMap<number, number>;
    readonly SHORT: ReadonlyMap<number, number>;
  };
  readonly longPredictions: ReadonlyArray<LogisticPrediction & { readonly fold_index?: number }>;
  readonly shortPredictions: ReadonlyArray<LogisticPrediction & { readonly fold_index?: number }>;
  readonly candidateMeta: ReadonlyMap<string, CandidateExecutionMeta>;
}

/**
 * Computes Type-7 linear-interpolation quantile over a non-empty array of finite training scores.
 */
export function computeQuantileThreshold(
  trainScores: readonly number[],
  quantile = 0.9,
): number {
  if (trainScores.length === 0) {
    throw new Error('EMPTY_TRAIN_SCORES: cannot compute quantile threshold on empty score array');
  }
  if (typeof quantile !== 'number' || !Number.isFinite(quantile) || quantile <= 0 || quantile >= 1) {
    throw new Error(`INVALID_QUANTILE: expected quantile in (0, 1) (received: ${String(quantile)})`);
  }
  const sorted = new Float64Array(trainScores.length);
  for (let i = 0; i < trainScores.length; i++) {
    const v = trainScores[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error(`NON_FINITE_TRAIN_SCORE: non-finite score at index ${i}`);
    }
    sorted[i] = v;
  }
  sorted.sort();

  const pos = quantile * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const gamma = pos - lo;
  return sorted[lo] + gamma * (sorted[hi] - sorted[lo]);
}

/**
 * Computes maximum concurrent open positions when each trade at candle index `i`
 * occupies half-open executable bar span `[i + 1, i + 1 + H)`.
 */
export function computeMaxConcurrentPositions(
  candleIndices: readonly number[],
  horizon: number,
): number {
  if (candleIndices.length === 0) return 0;
  const events: Array<{ bar: number; delta: number }> = [];
  for (const idx of candleIndices) {
    events.push({ bar: idx + 1, delta: +1 });
    events.push({ bar: idx + 1 + horizon, delta: -1 });
  }
  // Sort by bar ASC; process exits (-1) BEFORE entries (+1) at the exact same open[j] bar
  events.sort((a, b) => a.bar - b.bar || a.delta - b.delta);

  let cur = 0;
  let max = 0;
  for (const ev of events) {
    cur += ev.delta;
    if (cur > max) max = cur;
  }
  return max;
}

/**
 * PREREG-001 Section 5 Causal Per-Fold & Per-Direction Selection:
 *  1. Candidate in fold f, direction d passes iff `p_meta >= tau_{f,d}` (and has non-null realized net_return).
 *  2. If both LONG and SHORT of the same `match_id` pass, BOTH are rejected (ABSTAIN).
 *  3. Overlapping trades are retained; max concurrent positions and per-fold consistency are computed.
 */
export function selectCausalTrades(params: SelectCausalTradesParams): CausalSelectionResult {
  const {
    horizon,
    quantile = 0.9,
    minTradesPerFoldForConsistency = 30,
    foldThresholds,
    longPredictions,
    shortPredictions,
    candidateMeta,
  } = params;

  interface PassingItem {
    readonly pred: LogisticPrediction & { readonly fold_index: number };
    readonly meta: CandidateExecutionMeta & { readonly net_return: number };
    readonly tau: number;
  }

  const foldSet = new Set<number>();
  const longValByFold = new Map<number, number>();
  const shortValByFold = new Map<number, number>();
  const longPassByMatch = new Map<string, PassingItem>();
  const shortPassByMatch = new Map<string, PassingItem>();
  const longPreByFold = new Map<number, number>();
  const shortPreByFold = new Map<number, number>();

  for (const p of longPredictions) {
    if (p.fold_index === undefined) continue;
    const meta = candidateMeta.get(p.candidate_id);
    if (!meta || meta.net_return === null) continue;
    foldSet.add(p.fold_index);
    longValByFold.set(p.fold_index, (longValByFold.get(p.fold_index) ?? 0) + 1);
    const tau = foldThresholds.LONG.get(p.fold_index);
    if (tau !== undefined && p.p_meta >= tau) {
      longPassByMatch.set(meta.match_id, {
        pred: p as LogisticPrediction & { readonly fold_index: number },
        meta: meta as CandidateExecutionMeta & { readonly net_return: number },
        tau,
      });
      longPreByFold.set(p.fold_index, (longPreByFold.get(p.fold_index) ?? 0) + 1);
    }
  }

  for (const p of shortPredictions) {
    if (p.fold_index === undefined) continue;
    const meta = candidateMeta.get(p.candidate_id);
    if (!meta || meta.net_return === null) continue;
    foldSet.add(p.fold_index);
    shortValByFold.set(p.fold_index, (shortValByFold.get(p.fold_index) ?? 0) + 1);
    const tau = foldThresholds.SHORT.get(p.fold_index);
    if (tau !== undefined && p.p_meta >= tau) {
      shortPassByMatch.set(meta.match_id, {
        pred: p as LogisticPrediction & { readonly fold_index: number },
        meta: meta as CandidateExecutionMeta & { readonly net_return: number },
        tau,
      });
      shortPreByFold.set(p.fold_index, (shortPreByFold.get(p.fold_index) ?? 0) + 1);
    }
  }

  let abstainMatchCount = 0;
  const abstainByFold = new Map<number, number>();
  const selected: SelectedCausalTrade[] = [];

  for (const [matchId, lItem] of longPassByMatch.entries()) {
    if (shortPassByMatch.has(matchId)) {
      abstainMatchCount++;
      const f = lItem.pred.fold_index;
      abstainByFold.set(f, (abstainByFold.get(f) ?? 0) + 1);
      continue;
    }
    selected.push({
      candidate_id: lItem.pred.candidate_id,
      match_id: matchId,
      direction: 'LONG',
      fold_index: lItem.pred.fold_index,
      candle_index: lItem.meta.candle_index,
      timestamp_us: lItem.pred.timestamp_us,
      p_meta: lItem.pred.p_meta,
      threshold_tau: lItem.tau,
      net_return: lItem.meta.net_return,
      base_entry_price: lItem.meta.base_entry_price,
      base_exit_price: lItem.meta.base_exit_price,
    });
  }

  for (const [matchId, sItem] of shortPassByMatch.entries()) {
    if (longPassByMatch.has(matchId)) continue; // already counted as conflict
    selected.push({
      candidate_id: sItem.pred.candidate_id,
      match_id: matchId,
      direction: 'SHORT',
      fold_index: sItem.pred.fold_index,
      candle_index: sItem.meta.candle_index,
      timestamp_us: sItem.pred.timestamp_us,
      p_meta: sItem.pred.p_meta,
      threshold_tau: sItem.tau,
      net_return: sItem.meta.net_return,
      base_entry_price: sItem.meta.base_entry_price,
      base_exit_price: sItem.meta.base_exit_price,
    });
  }

  selected.sort(
    (a, b) =>
      a.candle_index - b.candle_index ||
      a.timestamp_us - b.timestamp_us ||
      compareIdentifier(a.candidate_id, b.candidate_id),
  );

  let sumNet = 0;
  let winCount = 0;
  const tradesByFold = new Map<number, SelectedCausalTrade[]>();
  for (const t of selected) {
    sumNet += t.net_return;
    if (t.net_return > 0) winCount++;
    let arr = tradesByFold.get(t.fold_index);
    if (!arr) {
      arr = [];
      tradesByFold.set(t.fold_index, arr);
    }
    arr.push(t);
  }

  const sortedFolds = [...foldSet].sort((a, b) => a - b);
  const perFold: FoldSelectionDiagnostic[] = [];
  let eligibleFolds = 0;
  let positiveFolds = 0;

  for (const f of sortedFolds) {
    const lVal = longValByFold.get(f) ?? 0;
    const sVal = shortValByFold.get(f) ?? 0;
    const lPre = longPreByFold.get(f) ?? 0;
    const sPre = shortPreByFold.get(f) ?? 0;
    const fTrades = tradesByFold.get(f) ?? [];
    const fMean =
      fTrades.length > 0
        ? fTrades.reduce((acc, x) => acc + x.net_return, 0) / fTrades.length
        : null;

    if (fTrades.length >= minTradesPerFoldForConsistency && fMean !== null) {
      eligibleFolds++;
      if (fMean > 0) positiveFolds++;
    }

    perFold.push({
      fold_index: f,
      long_val_count: lVal,
      short_val_count: sVal,
      long_pre_abstain_selected: lPre,
      short_pre_abstain_selected: sPre,
      long_selected_fraction: lVal > 0 ? lPre / lVal : 0,
      short_selected_fraction: sVal > 0 ? sPre / sVal : 0,
      abstain_match_count: abstainByFold.get(f) ?? 0,
      surviving_trade_count: fTrades.length,
      mean_net_return: fMean,
    });
  }

  const posFrac = eligibleFolds > 0 ? positiveFolds / eligibleFolds : 0;

  return {
    quantile,
    selected_trades: selected,
    total_pre_abstain_selected: longPassByMatch.size + shortPassByMatch.size,
    abstain_match_count: abstainMatchCount,
    abstain_candidate_count: abstainMatchCount * 2,
    mean_net_return: selected.length > 0 ? sumNet / selected.length : 0,
    win_count: winCount,
    win_rate: selected.length > 0 ? winCount / selected.length : 0,
    max_concurrent_positions: computeMaxConcurrentPositions(
      selected.map((t) => t.candle_index),
      horizon,
    ),
    per_fold: perFold,
    fold_consistency: {
      min_trades_per_fold: minTradesPerFoldForConsistency,
      eligible_fold_count: eligibleFolds,
      positive_fold_count: positiveFolds,
      positive_fold_fraction: posFrac,
      positive_fold_percent: posFrac * 100,
    },
  };
}
