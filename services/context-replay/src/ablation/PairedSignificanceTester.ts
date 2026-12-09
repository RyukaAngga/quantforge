/**
 * QuantForge Phase 9 (Bagian 2) — PairedSignificanceTester.
 *
 * Formal paired statistical hypothesis testing for Without-Context vs With-Context ablation:
 *  - Circular Block Bootstrap (default B=1000, block_size=max(1, H)) over paired bar/trade
 *    return deltas delta_t = r_t^(with-ctx) - r_t^(base) to respect serial autocorrelation.
 *  - Paired Block Sign-Flip Permutation Test for H0: E[delta_t] <= 0.
 *  - Honest-N_trials multiple-testing integration via Phase 7.5 Deflated Sharpe Ratio (DSR),
 *    Bonferroni, and Benjamini-Hochberg FDR q-values.
 *
 * Pure deterministic Mulberry32 PRNG (seeded integer only).
 */

import { deepFreeze } from '@quantforge/signal-engine';
import {
  computeBenjaminiHochbergQValues,
  evaluateDeflatedSharpe,
  type DeflatedSharpeEvaluation,
} from '@quantforge/strategy-lab';
import { createDeterministicPrng } from './PlaceboContextGenerator.js';

export interface PairedBootstrapInput {
  /** Chronological paired return deltas (decimal, e.g., 0.001 = +10 bps): r_gated - r_base. */
  readonly paired_deltas: readonly number[];
  /** Block length (typically horizon H) to preserve overlapping trade autocorrelation. */
  readonly block_size: number;
  /** Number of bootstrap & permutation iterations (default: 1000). */
  readonly iterations?: number;
  /** Deterministic integer PRNG seed (default: 9001). */
  readonly seed?: number;
}

export interface PairedSignificanceResult {
  readonly sample_count: number;
  readonly non_zero_delta_count: number;
  readonly block_size: number;
  readonly iterations: number;
  readonly mean_delta_bps: number;
  readonly std_delta_bps: number;
  /** Percentile 95% confidence interval [2.5%, 97.5%] from Circular Block Bootstrap (bps). */
  readonly ci95_low_bps: number | null;
  readonly ci95_high_bps: number | null;
  /** One-sided bootstrap p-value for H0: E[delta] <= 0 (fraction of centered resamples >= obs). */
  readonly bootstrap_p_value: number | null;
  /** One-sided paired block sign-flip permutation p-value for H0: symmetric zero mean delta. */
  readonly permutation_p_value: number | null;
  /** Conservative combined p-value = max(bootstrap_p_value, permutation_p_value). */
  readonly combined_p_value: number | null;
  /** Benjamini-Hochberg FDR q-value across the full evaluated trial family (populated by family evaluator). */
  readonly bh_fdr_q_value: number | null;
  /** Bonferroni-adjusted p-value = min(1, combined_p_value * n_trials). */
  readonly bonferroni_p_value: number | null;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

function meanOf(arr: readonly number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

function stdOf(arr: readonly number[], mean: number): number {
  if (arr.length < 2) return 0;
  let ss = 0;
  for (const v of arr) {
    const d = v - mean;
    ss += d * d;
  }
  return Math.sqrt(Math.max(0, ss / (arr.length - 1)));
}

/**
 * Evaluates Circular Block Bootstrap CI/p-value and Paired Block Sign-Flip Permutation p-value
 * on chronological paired return deltas (With-Context minus Without-Context).
 */
export function evaluatePairedBlockSignificance(
  input: PairedBootstrapInput,
): Readonly<PairedSignificanceResult> {
  const deltas = input.paired_deltas;
  const n = deltas.length;
  if (
    typeof input.block_size !== 'number' ||
    !Number.isSafeInteger(input.block_size) ||
    input.block_size < 1
  ) {
    throw new Error(
      `INVALID_BLOCK_SIZE: block_size must be a positive safe integer (received: ${String(input.block_size)})`,
    );
  }
  const blockSize = Math.min(n || 1, input.block_size);
  const iterations = input.iterations ?? 1000;
  const seed = input.seed ?? 9001;

  if (!Number.isSafeInteger(iterations) || iterations < 50) {
    throw new Error(`INVALID_ITERATIONS: iterations must be integer >= 50 (received: ${String(iterations)})`);
  }

  let nonZero = 0;
  for (const d of deltas) {
    if (!Number.isFinite(d)) {
      throw new Error(`NON_FINITE_PAIRED_DELTA: encountered non-finite delta (${String(d)})`);
    }
    if (d !== 0) nonZero++;
  }

  const obsMean = meanOf(deltas);
  const obsStd = stdOf(deltas, obsMean);
  const obsMeanBps = round6(obsMean * 10_000);
  const obsStdBps = round6(obsStd * 10_000);

  if (n < 2 || nonZero === 0) {
    return deepFreeze({
      sample_count: n,
      non_zero_delta_count: nonZero,
      block_size: blockSize,
      iterations,
      mean_delta_bps: obsMeanBps,
      std_delta_bps: obsStdBps,
      ci95_low_bps: null,
      ci95_high_bps: null,
      bootstrap_p_value: null,
      permutation_p_value: null,
      combined_p_value: null,
      bh_fdr_q_value: null,
      bonferroni_p_value: null,
    });
  }

  const rng = createDeterministicPrng(seed);
  const numBlocks = Math.ceil(n / blockSize);
  const bootMeansBps: number[] = new Array(iterations);

  // 1. Circular Block Bootstrap for CI and centered null test
  let bootNullExceed = 0;
  for (let b = 0; b < iterations; b++) {
    let sumRaw = 0;
    let sumCentered = 0;
    let taken = 0;
    for (let k = 0; k < numBlocks && taken < n; k++) {
      const start = Math.floor(rng() * n);
      for (let j = 0; j < blockSize && taken < n; j++) {
        const val = deltas[(start + j) % n];
        sumRaw += val;
        sumCentered += val - obsMean;
        taken++;
      }
    }
    const rawMean = sumRaw / n;
    const centeredMean = sumCentered / n;
    bootMeansBps[b] = rawMean * 10_000;
    if (centeredMean >= obsMean - 1e-15) {
      bootNullExceed++;
    }
  }

  bootMeansBps.sort((a, b) => a - b);
  const loIdx = Math.max(0, Math.floor(0.025 * (iterations - 1)));
  const hiIdx = Math.min(iterations - 1, Math.ceil(0.975 * (iterations - 1)));
  const ci95Low = round6(bootMeansBps[loIdx]);
  const ci95High = round6(bootMeansBps[hiIdx]);
  // Finite-sample smoothed p-value: (count + 1) / (B + 1) so p is never falsely 0.0
  const bootstrapP = round6((bootNullExceed + 1) / (iterations + 1));

  // 2. Paired Block Sign-Flip Permutation Test (flips sign of each contiguous non-overlapping block)
  const blockSums: number[] = [];
  for (let i = 0; i < n; i += blockSize) {
    let s = 0;
    const end = Math.min(n, i + blockSize);
    for (let j = i; j < end; j++) s += deltas[j];
    blockSums.push(s);
  }

  const obsSum = blockSums.reduce((acc, s) => acc + s, 0);
  let permExceed = 0;
  for (let p = 0; p < iterations; p++) {
    let flippedSum = 0;
    for (let bi = 0; bi < blockSums.length; bi++) {
      const sign = rng() < 0.5 ? -1 : 1;
      flippedSum += sign * blockSums[bi];
    }
    if (flippedSum >= obsSum - 1e-15) {
      permExceed++;
    }
  }
  const permP = round6((permExceed + 1) / (iterations + 1));
  const combinedP = round6(Math.max(bootstrapP, permP));

  return deepFreeze({
    sample_count: n,
    non_zero_delta_count: nonZero,
    block_size: blockSize,
    iterations,
    mean_delta_bps: obsMeanBps,
    std_delta_bps: obsStdBps,
    ci95_low_bps: ci95Low,
    ci95_high_bps: ci95High,
    bootstrap_p_value: bootstrapP,
    permutation_p_value: permP,
    combined_p_value: combinedP,
    bh_fdr_q_value: null,
    bonferroni_p_value: null,
  });
}

/**
 * Applies honest-N_trials Bonferroni & Benjamini-Hochberg FDR across a family of paired
 * significance results so multiple strategies / lags / arms are properly penalized.
 */
export function adjustPairedFamilyMultipleTesting(
  results: readonly Readonly<PairedSignificanceResult>[],
  totalTrialsEvaluated: number,
): readonly Readonly<PairedSignificanceResult>[] {
  if (
    typeof totalTrialsEvaluated !== 'number' ||
    !Number.isSafeInteger(totalTrialsEvaluated) ||
    totalTrialsEvaluated < 1
  ) {
    throw new Error(
      `INVALID_TOTAL_TRIALS: totalTrialsEvaluated must be an integer >= 1 (received: ${String(totalTrialsEvaluated)})`,
    );
  }
  const nTrials = totalTrialsEvaluated;
  const rawPs = results.map((r) => r.combined_p_value);
  const qValues = computeBenjaminiHochbergQValues(rawPs, nTrials);

  return results.map((r, idx) =>
    deepFreeze({
      ...r,
      bh_fdr_q_value: qValues[idx] !== null ? round6(qValues[idx]!) : null,
      bonferroni_p_value:
        r.combined_p_value !== null ? round6(Math.min(1, r.combined_p_value * nTrials)) : null,
    }),
  );
}

/**
 * Evaluates honest-N_trials Deflated Sharpe Ratio (DSR) on trade returns using Phase 7.5 MultipleTestingStats.
 */
export function evaluateTrialDeflatedSharpe(
  tradeReturns: readonly number[],
  totalTrialsEvaluated: number,
): Readonly<DeflatedSharpeEvaluation> {
  return evaluateDeflatedSharpe({
    trade_returns: tradeReturns,
    n_trials: Math.max(1, totalTrialsEvaluated),
    trial_sharpe_variance: 0.25,
  });
}
