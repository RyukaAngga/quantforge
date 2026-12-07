export interface CalibrationObservation {
  readonly p_meta: number;
  readonly net_return: number;
}

export interface DecileCalibrationRow {
  readonly decile: number;
  readonly count: number;
  readonly min_p_meta: number;
  readonly max_p_meta: number;
  readonly mean_p_meta: number;
  readonly mean_p_meta_pct: number;
  readonly actual_win_rate: number;
  readonly actual_win_rate_pct: number;
  readonly calibration_gap_pct: number;
  readonly mean_net_return: number;
  readonly mean_net_return_pct: number;
}

/**
 * PREREG-001 Section 6 — 10-Decile Calibration Table:
 *  Sorts observations by `p_meta` ascending, splits into `numBins` (default 10) contiguous
 *  quantile bins, and compares mean `p_meta` (%) against actual post-cost profitable trade % (`net_return > 0`).
 */
export function buildDecileCalibrationTable(
  observations: readonly CalibrationObservation[],
  numBins = 10,
): DecileCalibrationRow[] {
  if (!Number.isSafeInteger(numBins) || numBins < 1) {
    throw new Error(`INVALID_NUM_BINS: expected >= 1 (received ${String(numBins)})`);
  }
  if (observations.length === 0) return [];

  const sorted = [...observations].sort((a, b) => a.p_meta - b.p_meta);
  const N = sorted.length;
  const rows: DecileCalibrationRow[] = [];

  for (let b = 0; b < numBins; b++) {
    const start = Math.floor((b * N) / numBins);
    const end = Math.floor(((b + 1) * N) / numBins);
    if (end <= start) continue;

    let sumP = 0;
    let sumRet = 0;
    let wins = 0;
    for (let i = start; i < end; i++) {
      const obs = sorted[i];
      sumP += obs.p_meta;
      sumRet += obs.net_return;
      if (obs.net_return > 0) wins++;
    }
    const cnt = end - start;
    const meanP = sumP / cnt;
    const winRate = wins / cnt;
    const meanRet = sumRet / cnt;

    rows.push({
      decile: b + 1,
      count: cnt,
      min_p_meta: sorted[start].p_meta,
      max_p_meta: sorted[end - 1].p_meta,
      mean_p_meta: meanP,
      mean_p_meta_pct: meanP * 100,
      actual_win_rate: winRate,
      actual_win_rate_pct: winRate * 100,
      calibration_gap_pct: (winRate - meanP) * 100,
      mean_net_return: meanRet,
      mean_net_return_pct: meanRet * 100,
    });
  }

  return rows;
}

export interface ExploratoryHypothesisTest {
  readonly id: string;
  readonly p_value: number;
}

export interface BenjaminiHochbergResult {
  readonly id: string;
  readonly p_value: number;
  readonly q_value: number;
  readonly rank: number;
  readonly significant: boolean;
}

/**
 * PREREG-001 Section 11 — Benjamini-Hochberg FDR Adjustment (default alpha = 0.05).
 */
export function benjaminiHochbergFdr(
  tests: readonly ExploratoryHypothesisTest[],
  alpha = 0.05,
): BenjaminiHochbergResult[] {
  const m = tests.length;
  if (m === 0) return [];

  const indexed = tests.map((t, idx) => {
    if (typeof t.p_value !== 'number' || !Number.isFinite(t.p_value) || t.p_value < 0 || t.p_value > 1) {
      throw new Error(`INVALID_P_VALUE: test "${t.id}" has invalid p_value=${String(t.p_value)}`);
    }
    return { ...t, origIndex: idx };
  });

  indexed.sort((a, b) => a.p_value - b.p_value || a.origIndex - b.origIndex);

  const qSorted = new Float64Array(m);
  let runningMin = 1.0;
  for (let i = m - 1; i >= 0; i--) {
    const rank = i + 1;
    const rawQ = (m / rank) * indexed[i].p_value;
    if (rawQ < runningMin) runningMin = rawQ;
    qSorted[i] = Math.min(1.0, runningMin);
  }

  const out: BenjaminiHochbergResult[] = new Array(m);
  for (let i = 0; i < m; i++) {
    const item = indexed[i];
    const q = qSorted[i];
    out[item.origIndex] = {
      id: item.id,
      p_value: item.p_value,
      q_value: q,
      rank: i + 1,
      significant: q <= alpha,
    };
  }
  return out;
}

export interface DevDecisionGateInputs {
  readonly rbar_sel: number;
  readonly rbar_ci_lower_95: number;
  readonly diff_vs_random_sel: number;
  readonly diff_vs_random_sel_ci_lower_95: number;
  readonly diff_vs_random_dir: number;
  readonly diff_vs_random_dir_ci_lower_95: number;
  readonly diff_vs_ohlcv_only: number;
  readonly positive_fold_fraction: number;
  readonly rbar_cost_1_5x: number;
  readonly selected_trade_count: number;
  readonly all_health_checks_passed: boolean;
}

export interface DevDecisionGateResult {
  readonly verdict: 'PROCEED' | 'DEV-NOT-PROCEED';
  readonly criteria: Readonly<Record<string, boolean>>;
  readonly failed_criteria: readonly string[];
  readonly inputs: DevDecisionGateInputs;
}

/**
 * PREREG-001 Section 8 — Exact 8-Criterion DEV Decision Gate (PROCEED vs DEV-NOT-PROCEED).
 */
export function evaluateDevDecisionGate(inputs: DevDecisionGateInputs): DevDecisionGateResult {
  const criteria: Record<string, boolean> = {
    CRITERION_1_RBAR_POSITIVE_WITH_CI: inputs.rbar_sel > 0 && inputs.rbar_ci_lower_95 > 0,
    CRITERION_2_BEATS_RANDOM_SELECTION_WITH_CI:
      inputs.diff_vs_random_sel > 0 && inputs.diff_vs_random_sel_ci_lower_95 > 0,
    CRITERION_3_BEATS_RANDOM_DIRECTION_WITH_CI:
      inputs.diff_vs_random_dir > 0 && inputs.diff_vs_random_dir_ci_lower_95 > 0,
    CRITERION_4_BEATS_OHLCV_ONLY_POINT: inputs.diff_vs_ohlcv_only > 0,
    CRITERION_5_FOLD_CONSISTENCY_60_PCT: inputs.positive_fold_fraction >= 0.6,
    CRITERION_6_COST_1_5X_POSITIVE: inputs.rbar_cost_1_5x > 0,
    CRITERION_7_MIN_2000_TRADES: inputs.selected_trade_count >= 2000,
    CRITERION_8_PIPELINE_HEALTH_PASSED: inputs.all_health_checks_passed === true,
  };

  const failed_criteria = Object.entries(criteria)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);

  return {
    verdict: failed_criteria.length === 0 ? 'PROCEED' : 'DEV-NOT-PROCEED',
    criteria,
    failed_criteria,
    inputs,
  };
}

export interface HoldoutBlockSummary {
  readonly block_index: number;
  readonly start_us_inclusive: number;
  readonly end_us_exclusive: number;
  readonly trade_count: number;
  readonly mean_net_return: number | null;
}

export interface HoldoutSixBlockConsistencyResult {
  readonly blocks: readonly HoldoutBlockSummary[];
  readonly min_trades_per_block: number;
  readonly eligible_block_count: number;
  readonly positive_block_count: number;
  readonly positive_block_fraction: number;
  readonly positive_block_percent: number;
  readonly passes_60_percent: boolean;
}

/**
 * PREREG-001 Section 9.4 — Hold-out 6-Block Consistency Evaluator:
 *  Divides hold-out into 6 sequential blocks of 21,600 1m bars (15 days) starting at
 *  `holdoutStartUs`; block #6 (index 5) extends to `holdoutEndUs`.
 */
export function evaluateHoldoutSixBlockConsistency(params: {
  readonly trades: ReadonlyArray<{ readonly timestamp_us: number; readonly net_return: number }>;
  readonly holdoutStartUs: number;
  readonly holdoutEndUs: number;
  readonly blockDurationUs?: number;
  readonly minTradesPerBlock?: number;
}): HoldoutSixBlockConsistencyResult {
  const {
    trades,
    holdoutStartUs,
    holdoutEndUs,
    blockDurationUs = 21_600 * 60_000_000, // 15 days in microseconds
    minTradesPerBlock = 30,
  } = params;

  const blocks: HoldoutBlockSummary[] = [];
  let eligible = 0;
  let positive = 0;

  for (let b = 0; b < 6; b++) {
    const startUs = holdoutStartUs + b * blockDurationUs;
    const endUs = b === 5 ? holdoutEndUs : holdoutStartUs + (b + 1) * blockDurationUs;
    const inBlock = trades.filter((t) => t.timestamp_us >= startUs && t.timestamp_us < endUs);
    const mean =
      inBlock.length > 0
        ? inBlock.reduce((acc, x) => acc + x.net_return, 0) / inBlock.length
        : null;

    if (inBlock.length >= minTradesPerBlock && mean !== null) {
      eligible++;
      if (mean > 0) positive++;
    }

    blocks.push({
      block_index: b,
      start_us_inclusive: startUs,
      end_us_exclusive: endUs,
      trade_count: inBlock.length,
      mean_net_return: mean,
    });
  }

  const frac = eligible > 0 ? positive / eligible : 0;
  return {
    blocks,
    min_trades_per_block: minTradesPerBlock,
    eligible_block_count: eligible,
    positive_block_count: positive,
    positive_block_fraction: frac,
    positive_block_percent: frac * 100,
    passes_60_percent: eligible > 0 && frac >= 0.6,
  };
}

export type HoldoutFinalVerdict = 'INVALID' | 'INCONCLUSIVE' | 'SUPPORTED' | 'NOT_SUPPORTED';

export interface HoldoutVerdictInputs {
  readonly protocol_valid: boolean;
  readonly excluded_candidate_fraction: number;
  readonly selected_trade_count: number;
  readonly rbar_sel: number;
  readonly rbar_ci_lower_95: number;
  readonly rbar_ci_upper_95: number;
  readonly diff_vs_random_sel: number;
  readonly diff_vs_random_sel_ci_lower_95: number;
  readonly diff_vs_random_sel_ci_upper_95: number;
  readonly diff_vs_random_dir: number;
  readonly diff_vs_random_dir_ci_lower_95: number;
  readonly diff_vs_ohlcv_only: number;
  readonly positive_block_fraction: number;
  readonly rbar_cost_1_5x: number;
}

/**
 * PREREG-001 Section 9 — Sequential 5-Step Final Hold-out Status Evaluator.
 */
export function evaluateHoldoutVerdict(inp: HoldoutVerdictInputs): HoldoutFinalVerdict {
  if (!inp.protocol_valid) return 'INVALID';
  if (inp.selected_trade_count < 500 || inp.excluded_candidate_fraction > 0.2) {
    return 'INCONCLUSIVE';
  }
  const criteria1to6 =
    inp.rbar_sel > 0 &&
    inp.rbar_ci_lower_95 > 0 &&
    inp.diff_vs_random_sel > 0 &&
    inp.diff_vs_random_sel_ci_lower_95 > 0 &&
    inp.diff_vs_random_dir > 0 &&
    inp.diff_vs_random_dir_ci_lower_95 > 0 &&
    inp.diff_vs_ohlcv_only > 0 &&
    inp.positive_block_fraction >= 0.6 &&
    inp.rbar_cost_1_5x > 0;

  if (criteria1to6) return 'SUPPORTED';

  if (inp.rbar_ci_upper_95 <= 0 || inp.diff_vs_random_sel_ci_upper_95 <= 0) {
    return 'NOT_SUPPORTED';
  }

  return 'INCONCLUSIVE';
}
