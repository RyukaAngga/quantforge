/**
 * QuantForge Phase 5.3 — PREREG-002 Diagnostics, Flow-Shuffle Placebo,
 * Paired 23-vs-21 Day-Block Bootstrap, and Three-State DEV Decision Engine.
 *
 * Strictly deterministic, zero wall-clock calls, zero external dependencies.
 */

import { SeededRng } from './SeededRng.js';

export const MIN_FLOW_SHUFFLE_BLOCK_SIZE = 61;

/**
 * PREREG-002 Section 5.3 — Deterministic block permutation for flow-shuffle placebo.
 * Permutes contiguous blocks of length >= 61 bars so autocorrelation structure is
 * preserved within blocks while breaking alignment between order-flow and future returns.
 */
export function generateFlowShuffleIndices(
  length: number,
  blockSize: number = MIN_FLOW_SHUFFLE_BLOCK_SIZE,
  seed: number = 20261213,
): number[] {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new Error(`INVALID_LENGTH: expected non-negative safe integer, received ${String(length)}`);
  }
  if (!Number.isSafeInteger(blockSize) || blockSize < MIN_FLOW_SHUFFLE_BLOCK_SIZE) {
    throw new Error(
      `INVALID_FLOW_SHUFFLE_BLOCK_SIZE: PREREG-002 requires blockSize >= ${MIN_FLOW_SHUFFLE_BLOCK_SIZE} (received ${String(blockSize)})`,
    );
  }
  if (length === 0) return [];

  const blocks: number[][] = [];
  for (let start = 0; start < length; start += blockSize) {
    const end = Math.min(length, start + blockSize);
    const blk: number[] = [];
    for (let i = start; i < end; i++) blk.push(i);
    blocks.push(blk);
  }

  const rng = new SeededRng(seed);
  // Fisher-Yates shuffle over blocks
  for (let i = blocks.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    const tmp = blocks[i];
    blocks[i] = blocks[j];
    blocks[j] = tmp;
  }

  const out: number[] = [];
  for (const blk of blocks) {
    for (const idx of blk) out.push(idx);
  }
  return out;
}

export interface PairedFeatureSetBootstrapResult {
  readonly common_days: number;
  readonly mean_diff: number;
  readonly ci95_low: number;
  readonly ci95_high: number;
  readonly n_boot: number;
}

/**
 * PREREG-002 Section 4 Criterion 4 — Paired UTC-Day Block Bootstrap comparing
 * Rbar_sel(23 features) - Rbar_sel(21 features) over the exact union of evaluated days.
 */
export function computePairedFeatureSetDiffBootstrap(
  dayReturns23: ReadonlyMap<string, readonly number[]>,
  dayReturns21: ReadonlyMap<string, readonly number[]>,
  nBoot: number = 2000,
  seed: number = 20260201,
): PairedFeatureSetBootstrapResult {
  const allDays = new Set<string>();
  for (const k of dayReturns23.keys()) allDays.add(k);
  for (const k of dayReturns21.keys()) allDays.add(k);
  const sortedDays = [...allDays].sort();
  const D = sortedDays.length;

  if (D === 0) {
    return { common_days: 0, mean_diff: 0, ci95_low: 0, ci95_high: 0, n_boot: nBoot };
  }

  const sum23 = new Float64Array(D);
  const cnt23 = new Int32Array(D);
  const sum21 = new Float64Array(D);
  const cnt21 = new Int32Array(D);

  let totalSum23 = 0;
  let totalCnt23 = 0;
  let totalSum21 = 0;
  let totalCnt21 = 0;

  for (let i = 0; i < D; i++) {
    const d = sortedDays[i];
    const r23 = dayReturns23.get(d);
    if (r23) {
      let s = 0;
      for (const v of r23) s += v;
      sum23[i] = s;
      cnt23[i] = r23.length;
      totalSum23 += s;
      totalCnt23 += r23.length;
    }
    const r21 = dayReturns21.get(d);
    if (r21) {
      let s = 0;
      for (const v of r21) s += v;
      sum21[i] = s;
      cnt21[i] = r21.length;
      totalSum21 += s;
      totalCnt21 += r21.length;
    }
  }

  const mean23 = totalCnt23 > 0 ? totalSum23 / totalCnt23 : 0;
  const mean21 = totalCnt21 > 0 ? totalSum21 / totalCnt21 : 0;
  const pointDiff = mean23 - mean21;

  const rng = new SeededRng(seed);
  const bootDiffs = new Float64Array(nBoot);
  for (let b = 0; b < nBoot; b++) {
    let bs23 = 0;
    let bc23 = 0;
    let bs21 = 0;
    let bc21 = 0;
    for (let k = 0; k < D; k++) {
      const idx = rng.nextInt(D);
      bs23 += sum23[idx];
      bc23 += cnt23[idx];
      bs21 += sum21[idx];
      bc21 += cnt21[idx];
    }
    const m23 = bc23 > 0 ? bs23 / bc23 : 0;
    const m21 = bc21 > 0 ? bs21 / bc21 : 0;
    bootDiffs[b] = m23 - m21;
  }

  bootDiffs.sort();
  const loIdx = Math.max(0, Math.floor(0.025 * (nBoot - 1)));
  const hiIdx = Math.min(nBoot - 1, Math.ceil(0.975 * (nBoot - 1)));

  return {
    common_days: D,
    mean_diff: pointDiff,
    ci95_low: bootDiffs[loIdx],
    ci95_high: bootDiffs[hiIdx],
    n_boot: nBoot,
  };
}

export interface DirectionalBreakevenDiagnostics {
  readonly trade_count: number;
  readonly mean_gross_return_pct: number;
  readonly directional_accuracy_pct: number;
  readonly directional_accuracy_ci95_low_pct: number;
  readonly directional_accuracy_ci95_high_pct: number;
  readonly mean_abs_move_bps: number;
  readonly breakeven_accuracy_pct: number | null;
  readonly accuracy_gap_vs_breakeven_pp: number | null;
}

/**
 * PREREG-002 Section 3.5 — Descriptive Directional & Breakeven Diagnostics.
 * Reports gross return %, directional accuracy + Wilson 95% CI, mean |m| in bps,
 * breakeven accuracy `50% + costBps / (2 * m_bps)`, and gap (actual - breakeven).
 */
export function computeDirectionalBreakevenDiagnostics(
  grossReturns: readonly number[],
  roundTripCostBps: number = 12,
): DirectionalBreakevenDiagnostics {
  const n = grossReturns.length;
  if (n === 0) {
    return {
      trade_count: 0,
      mean_gross_return_pct: 0,
      directional_accuracy_pct: 0,
      directional_accuracy_ci95_low_pct: 0,
      directional_accuracy_ci95_high_pct: 0,
      mean_abs_move_bps: 0,
      breakeven_accuracy_pct: null,
      accuracy_gap_vs_breakeven_pp: null,
    };
  }

  let sumGross = 0;
  let sumAbs = 0;
  let posCount = 0;
  for (const r of grossReturns) {
    sumGross += r;
    sumAbs += Math.abs(r);
    if (r > 0) posCount++;
  }

  const meanGrossPct = (sumGross / n) * 100;
  const meanAbsMoveBps = (sumAbs / n) * 10_000;
  const pHat = posCount / n;
  const z = 1.959963984540054;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (pHat + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((pHat * (1 - pHat) + z2 / (4 * n)) / n)) / denom;

  const accPct = pHat * 100;
  const ciLo = Math.max(0, (center - half) * 100);
  const ciHi = Math.min(100, (center + half) * 100);

  const breakevenPct =
    meanAbsMoveBps > 0 ? 50 + (roundTripCostBps / (2 * meanAbsMoveBps)) * 100 : null;
  const gapPp = breakevenPct !== null ? accPct - breakevenPct : null;

  return {
    trade_count: n,
    mean_gross_return_pct: meanGrossPct,
    directional_accuracy_pct: accPct,
    directional_accuracy_ci95_low_pct: ciLo,
    directional_accuracy_ci95_high_pct: ciHi,
    mean_abs_move_bps: meanAbsMoveBps,
    breakeven_accuracy_pct: breakevenPct,
    accuracy_gap_vs_breakeven_pp: gapPp,
  };
}

export type Prereg002DevStatus = 'PROCEED' | 'STOP-DIRECTIONAL' | 'STOP-NULL';

export interface Prereg002DevDecisionInputs {
  readonly rbar_sel: number;
  readonly rbar_sel_ci95_low: number;
  readonly diff_vs_random_select_ci95_low: number;
  readonly diff_vs_random_dir_ci95_low: number;
  readonly diff_23_vs_21_ci95_low: number;
  readonly positive_fold_fraction: number;
  readonly rbar_sel_cost_1_5x: number;
  readonly selected_trade_count: number;
  readonly all_health_checks_passed: boolean;
}

export interface Prereg002DevDecisionResult {
  readonly status: Prereg002DevStatus;
  readonly criteria: Readonly<Record<string, boolean>>;
  readonly allow_holdout_unlock: boolean;
}

/**
 * PREREG-002 Section 4 — Three-State DEV Decision Engine:
 *  - PROCEED:          Criteria 1..8 ALL pass
 *  - STOP-DIRECTIONAL: Criteria 3, 4, 7, & 8 pass, but Criterion 1 fails
 *  - STOP-NULL:        All other outcomes
 */
export function evaluatePrereg002DevDecision(
  input: Prereg002DevDecisionInputs,
): Prereg002DevDecisionResult {
  const c1 = input.rbar_sel > 0 && input.rbar_sel_ci95_low > 0;
  const c2 = input.diff_vs_random_select_ci95_low > 0;
  const c3 = input.diff_vs_random_dir_ci95_low > 0;
  const c4 = input.diff_23_vs_21_ci95_low > 0;
  const c5 = input.positive_fold_fraction >= 0.6;
  const c6 = input.rbar_sel_cost_1_5x > 0;
  const c7 = input.selected_trade_count >= 2000;
  const c8 = input.all_health_checks_passed === true;

  const criteria = Object.freeze({
    c1_net_return_positive_ci: c1,
    c2_beats_random_selection_ci: c2,
    c3_beats_random_direction_ci: c3,
    c4_beats_21_feature_baseline_ci: c4,
    c5_positive_folds_ge_60pct: c5,
    c6_cost_1_5x_positive: c6,
    c7_min_2000_trades: c7,
    c8_health_checks_passed: c8,
  });

  let status: Prereg002DevStatus = 'STOP-NULL';
  if (c1 && c2 && c3 && c4 && c5 && c6 && c7 && c8) {
    status = 'PROCEED';
  } else if (!c1 && c3 && c4 && c7 && c8) {
    status = 'STOP-DIRECTIONAL';
  }

  return Object.freeze({
    status,
    criteria,
    allow_holdout_unlock: status === 'PROCEED',
  });
}
