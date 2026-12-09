/**
 * QuantForge Phase 7.5 (Bagian 1) — Multiple-Hypothesis Testing & Deflated Sharpe Ratio (DSR).
 *
 * Implements Bailey & Lopez de Prado (2014) Deflated Sharpe Ratio, Minimum Track Record
 * Length (MinTRL), Bonferroni-adjusted p-values, and Benjamini-Hochberg FDR q-values.
 *
 * CRITICAL ANTI-SNOOPING INVARIANT:
 *  - `n_trials` MUST reflect ALL evaluated candidate trials in the experiment
 *    (base strategies + confluence pairs + parameter/horizon sweeps + prior trials),
 *    never just the number of headline strategies, preventing under-penalized DSR illusions.
 */

import { deepFreeze } from '@quantforge/signal-engine';

const EULER_MASCHERONI = 0.5772156649015329;
const SQRT2 = Math.SQRT2;
const Z_95 = 1.6448536269514722;

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

/** Standard normal CDF Phi(x) via Abramowitz & Stegun 7.1.26 erf approximation (< 1.5e-7 error). */
export function normalCdf(x: number): number {
  if (typeof x !== 'number' || Number.isNaN(x)) {
    throw new Error(`INVALID_NORMAL_CDF_INPUT: x must not be NaN (received: ${String(x)})`);
  }
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t);
  const erf = 1 - poly * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

/** Inverse standard normal CDF Phi^-1(p) via Acklam's rational approximation (< 1.15e-9 error). */
export function normalInvCdf(p: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new Error(`INVALID_PROBABILITY: normalInvCdf requires p in (0, 1) (received: ${String(p)})`);
  }
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

export interface DeflatedSharpeEvaluation {
  readonly sample_size_trades: number;
  readonly n_trials_evaluated: number;
  readonly per_trade_sharpe: number | null;
  readonly sample_skewness: number | null;
  readonly sample_kurtosis: number | null;
  readonly expected_max_null_sharpe: number;
  /** Probability in [0, 1] that true Sharpe > E[max SR_0] across all n_trials. */
  readonly deflated_sharpe_ratio: number | null;
  /** Minimum number of trades needed for 95% confidence that true SR > 0. */
  readonly min_track_record_length: number | null;
  /** One-sided raw p-value for H0: mean net return <= 0. */
  readonly raw_p_value: number | null;
  /** Conservative Bonferroni-adjusted p-value: min(1, raw_p_value * n_trials). */
  readonly bonferroni_p_value: number | null;
  /** Benjamini-Hochberg FDR-adjusted q-value across the evaluated trial family. */
  readonly bh_fdr_q_value: number | null;
  /** True iff sample >= 30, DSR >= 0.95, and BH-FDR q-value <= 0.05. */
  readonly survives_multiple_testing: boolean;
}

/**
 * Expected maximum null Sharpe Ratio across N independent trials with cross-trial
 * Sharpe variance `trialSharpeVariance` (Bailey & Lopez de Prado, 2014, Eq. 8).
 */
export function computeExpectedMaxNullSharpe(
  nTrials: number,
  trialSharpeVariance: number,
): number {
  if (!Number.isSafeInteger(nTrials) || nTrials < 1) {
    throw new Error(`INVALID_N_TRIALS: nTrials must be an integer >= 1 (received: ${String(nTrials)})`);
  }
  if (!Number.isFinite(trialSharpeVariance) || trialSharpeVariance < 0) {
    throw new Error(
      `INVALID_SHARPE_VARIANCE: trialSharpeVariance must be finite >= 0 (received: ${String(trialSharpeVariance)})`,
    );
  }
  if (nTrials <= 1 || trialSharpeVariance === 0) return 0;

  const p1 = Math.min(1 - 1e-12, Math.max(1e-12, 1 - 1 / nTrials));
  const p2 = Math.min(1 - 1e-12, Math.max(1e-12, 1 - 1 / (nTrials * Math.E)));
  const zMax = (1 - EULER_MASCHERONI) * normalInvCdf(p1) + EULER_MASCHERONI * normalInvCdf(p2);
  return normalizeZero(Math.sqrt(trialSharpeVariance) * Math.max(0, zMax));
}

export function evaluateDeflatedSharpe(params: {
  readonly trade_returns: readonly number[];
  readonly n_trials: number;
  /** Cross-trial variance of per-trade Sharpe ratios across the evaluated family (fallback 0.25 if < 2 trials). */
  readonly trial_sharpe_variance: number;
}): Readonly<DeflatedSharpeEvaluation> {
  const { trade_returns: rets, n_trials: nTrials, trial_sharpe_variance: trialVar } = params;
  const n = rets.length;
  const expectedMaxNullSr = computeExpectedMaxNullSharpe(nTrials, trialVar);

  if (n < 3) {
    return deepFreeze({
      sample_size_trades: n,
      n_trials_evaluated: nTrials,
      per_trade_sharpe: null,
      sample_skewness: null,
      sample_kurtosis: null,
      expected_max_null_sharpe: expectedMaxNullSr,
      deflated_sharpe_ratio: null,
      min_track_record_length: null,
      raw_p_value: null,
      bonferroni_p_value: null,
      bh_fdr_q_value: null,
      survives_multiple_testing: false,
    });
  }

  let mean = 0;
  for (let i = 0; i < n; i++) {
    const r = rets[i];
    if (typeof r !== 'number' || !Number.isFinite(r)) {
      throw new Error(`INVALID_TRADE_RETURN: trade_returns[${i}] must be finite (received: ${String(r)})`);
    }
    mean += r;
  }
  mean /= n;

  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const r of rets) {
    const d = r - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }

  const sampleVar = m2 / (n - 1);
  const std = Math.sqrt(Math.max(0, sampleVar));
  if (std <= 1e-15) {
    return deepFreeze({
      sample_size_trades: n,
      n_trials_evaluated: nTrials,
      per_trade_sharpe: null,
      sample_skewness: null,
      sample_kurtosis: null,
      expected_max_null_sharpe: expectedMaxNullSr,
      deflated_sharpe_ratio: null,
      min_track_record_length: null,
      raw_p_value: null,
      bonferroni_p_value: null,
      bh_fdr_q_value: null,
      survives_multiple_testing: false,
    });
  }

  const popStd = Math.sqrt(Math.max(1e-30, m2 / n));
  const sr = mean / std;
  const skew = (m3 / n) / (popStd * popStd * popStd);
  const kurt = (m4 / n) / (popStd * popStd * popStd * popStd); // raw kurtosis (3.0 for normal)

  // Non-normality variance correction factor for SR estimator (Lo 2002 / Bailey & Lopez de Prado 2014)
  const srVarDenom = Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr);
  const zDsr = ((sr - expectedMaxNullSr) * Math.sqrt(n - 1)) / Math.sqrt(srVarDenom);
  const dsr = normalizeZero(normalCdf(zDsr));

  // One-sided t/z-test for H0: mean <= 0
  const tStat = (mean / std) * Math.sqrt(n);
  const rawP = normalizeZero(Math.max(0, Math.min(1, 1 - normalCdf(tStat))));
  const bonfP = normalizeZero(Math.min(1, rawP * nTrials));

  // Minimum Track Record Length (MinTRL) at 95% confidence vs SR* = 0
  const minTrl =
    sr > 0
      ? Math.ceil(1 + srVarDenom * Math.pow(Z_95 / sr, 2))
      : null;

  return deepFreeze({
    sample_size_trades: n,
    n_trials_evaluated: nTrials,
    per_trade_sharpe: normalizeZero(sr),
    sample_skewness: normalizeZero(skew),
    sample_kurtosis: normalizeZero(kurt),
    expected_max_null_sharpe: expectedMaxNullSr,
    deflated_sharpe_ratio: dsr,
    min_track_record_length: minTrl,
    raw_p_value: rawP,
    bonferroni_p_value: bonfP,
    bh_fdr_q_value: null, // Populated across full family by applyBenjaminiHochbergFdr
    survives_multiple_testing: false, // Finalized after BH-FDR assignment
  });
}

/**
 * Computes Benjamini-Hochberg FDR-adjusted q-values across a full family of M raw p-values
 * (null entries stay null; M = totalTrialsEvaluated is used as the conservative family size).
 */
export function computeBenjaminiHochbergQValues(
  rawPValues: readonly (number | null)[],
  totalTrialsEvaluated: number,
): readonly (number | null)[] {
  if (!Number.isSafeInteger(totalTrialsEvaluated) || totalTrialsEvaluated < 1) {
    throw new Error(
      `INVALID_TOTAL_TRIALS: totalTrialsEvaluated must be an integer >= 1 (received: ${String(totalTrialsEvaluated)})`,
    );
  }
  for (let i = 0; i < rawPValues.length; i++) {
    const p = rawPValues[i];
    if (p !== null && (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1)) {
      throw new Error(`INVALID_P_VALUE: rawPValues[${i}] must be in [0, 1] or null (received: ${String(p)})`);
    }
  }
  const m = Math.max(totalTrialsEvaluated, rawPValues.filter((p) => p !== null).length);
  const indexed = rawPValues
    .map((p, idx) => ({ p, idx }))
    .filter((x): x is { p: number; idx: number } => x.p !== null)
    .sort((a, b) => a.p - b.p || a.idx - b.idx);

  const out: (number | null)[] = new Array(rawPValues.length).fill(null);
  let runningMin = 1.0;

  for (let rankIdx = indexed.length - 1; rankIdx >= 0; rankIdx--) {
    const rank = rankIdx + 1; // 1-based rank
    const rawQ = (indexed[rankIdx].p * m) / rank;
    runningMin = Math.min(runningMin, Math.min(1.0, rawQ));
    out[indexed[rankIdx].idx] = normalizeZero(runningMin);
  }
  return out;
}
