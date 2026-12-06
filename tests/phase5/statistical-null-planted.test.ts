import { describe, it, expect } from 'vitest';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import { ModelEvaluator } from '../../services/statistical-engine/src/evaluation/ModelEvaluator.js';
import * as CostMod from '../../services/statistical-engine/src/cost/ResearchCostModel.js';
import { MockMarketDataProvider } from '../../services/market-data/src/index.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import type { DatasetSample, TargetHorizon } from '../../services/statistical-engine/src/types.js';

/**
 * Phase 5.1 — R6 / C3 / C4 Statistical Null & Planted Power Suite
 *
 * =============================================================================
 * PRE-REGISTERED ANALYTICAL TOLERANCE DERIVATION (FIXED BEFORE RUNNING)
 * =============================================================================
 * 1. Effective Independent Sample Size (M_eff):
 *    Consecutive bars have overlapping H-bar forward return labels (and in Test 1,
 *    block-shuffled labels of block size B >= H). Because adjacent observations share
 *    up to (B - 1) overlapping price steps, raw sample count N_oos overstates degrees
 *    of freedom by a factor of B. We therefore use:
 *        M_eff = max(4, N_oos / B)
 *    where B = BLOCK_SIZE (Test 1) or B = H (Test 2).
 *
 * 2. Null-Hypothesis Bounds (Z = 3.5, two-sided p < 4.7e-4):
 *    - ROC-AUC around 0.50 (Hanley-McNeil / Mann-Whitney SE on M_eff balanced blocks):
 *        SE_auc  = 1 / sqrt(12 * (M_eff / 2))
 *        tol_auc = Z * SE_auc
 *        Pass condition: |roc_auc - 0.5| <= tol_auc
 *
 *    - Ridge Pearson correlation around 0.0:
 *        SE_corr  = 1 / sqrt(max(1, M_eff - 2))
 *        tol_corr = Z * SE_corr
 *        Pass condition: |correlation| <= tol_corr
 *
 *    - Log-Loss vs Training-Fold Base-Rate Constant Predictor (C4 — NOT ln(2)):
 *        For each evaluated fold f, p_base(f) = mean(y_train_f) clipped to [1e-15, 1 - 1e-15].
 *        Baseline log-loss is evaluated on OOS actuals using p_base(f) per fold:
 *          L_base_i = -(y_i * ln(p_base(f)) + (1 - y_i) * ln(1 - p_base(f)))
 *        Let sigma_ll = max(sampleStd(L_base_i), 0.5) (analytic floor avoids zero tolerance at p=0.5).
 *          SE_ll  = sigma_ll / sqrt(M_eff)
 *          tol_ll = Z * SE_ll
 *        Pass condition (H0): model_log_loss >= base_rate_log_loss - tol_ll
 *        (Under H0, model must NOT significantly beat the constant training-fold base-rate predictor.)
 *
 *    - Random-Walk Selected Net Return after Round-Trip Costs (C4):
 *        Using computeExecutableNetReturn() on open[i+1] -> open[i+1+H] with 12 bps default costs:
 *        Let sigma_net = sampleStd(all OOS exact net returns).
 *        For any evaluated subset of size N_sub:
 *          M_sub   = max(1, N_sub / H)
 *          tol_net = Z * sigma_net / sqrt(M_sub)
 *        Pass condition: mean(net_return_exact of selected subset) <= tol_net
 *        (Evaluated both on threshold-selected candidates [p_meta >= 0.5 && predicted_return >= 0]
 *         when non-empty AND unconditionally on top-50% predicted_return candidates as anti-vacuous guard.)
 *
 * 3. Planted Signal Power Thresholds (Test 3, H = 1, Z_power = 5.0):
 *    - min_power_auc  = max(0.75, 0.5 + 5.0 / sqrt(12 * (N_oos / 2)))
 *    - min_power_corr = max(0.50, 5.0 / sqrt(max(1, N_oos - 2)))
 *    - model_log_loss <= base_rate_log_loss - 0.05
 *    - sign_agreement >= 0.70
 *
 * 4. Anti-Vacuous Guards (C3):
 *    - EVALUATED folds >= 2
 *    - N_oos >= MIN_OOS_PREDS = 200
 *    - Shuffled dataset differs from unshuffled dataset (Test 1)
 *    - Both Logistic and Ridge OOS predictions are non-constant and non-zero
 * =============================================================================
 */

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;
const Z_NULL = 3.5;
const MIN_EVALUATED_FOLDS = 2;
const MIN_OOS_PREDS = 200;

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGaussian(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function sampleStd(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const ssq = values.reduce((acc, v) => acc + (v - mean) ** 2, 0);
  return Math.sqrt(ssq / (values.length - 1));
}

function blockShuffleLabels(
  samples: DatasetSample[],
  blockSize: number,
  seed: number,
): DatasetSample[] {
  const rng = createMulberry32(seed);
  const blocks: Array<Array<{ bin: number | null; cont: number | null }>> = [];
  for (let i = 0; i < samples.length; i += blockSize) {
    blocks.push(
      samples.slice(i, i + blockSize).map((s) => ({
        bin: s.binary_meta_label,
        cont: s.continuous_target,
      })),
    );
  }
  for (let i = blocks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = blocks[i];
    blocks[i] = blocks[j];
    blocks[j] = tmp;
  }
  const flat = blocks.flat();
  return samples.map((s, idx) => ({
    ...s,
    binary_meta_label: flat[idx].bin,
    continuous_target: flat[idx].cont,
    is_ml_ready: flat[idx].bin !== null && flat[idx].cont !== null,
  }));
}

function buildPlantedDataset(count: number, horizon: TargetHorizon, seed = 2026): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const rng = createMulberry32(seed);
  const x: number[] = Array.from({ length: count }, () => sampleGaussian(rng));
  const causalOpens: number[] = new Array<number>(count).fill(50_000);
  const epsRng = createMulberry32(seed + 77);
  for (let k = 2; k < count; k++) {
    const srcIdx = k - 1 - horizon;
    const signalTerm = srcIdx >= 0 ? 0.012 * x[srcIdx] : 0;
    const noiseTerm = 0.0015 * sampleGaussian(epsRng);
    causalOpens[k] = Math.max(100, causalOpens[k - 1] * Math.exp(signalTerm + noiseTerm));
  }

  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  for (let i = 0; i < count; i++) {
    const startTime = BASE_TS + i * INTERVAL_US;
    const endTime = startTime + INTERVAL_US;
    const open = causalOpens[i];
    const close = i + 1 < count ? causalOpens[i + 1] : open;

    candles.push({
      event_id: `p_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: startTime,
      end_time: endTime,
      open: open.toFixed(6),
      high: Math.max(open, close).toFixed(6),
      low: Math.min(open, close).toFixed(6),
      close: close.toFixed(6),
      volume: '100',
      quote_volume: (100 * close).toFixed(4),
      trade_count: 15,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
    });

    snapshots.set(endTime, {
      feature_set_id: `pfs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
      source_event_ids: [`p_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'planted_cfg',
      raw_features: { log_return: x[i] },
      normalized_features: {
        log_return: i > 0 ? x[i - 1] : 0,
        momentum: x[i],
        rolling_volatility: 0.5,
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `ppm_${i}`,
        pattern_id: 'pat_planted',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: BASE_TS + (i - 2) * INTERVAL_US + INTERVAL_US,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [`p_${i - 2}`, `p_${i - 1}`, `p_${i}`],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_planted_cfg',
      });
    }
  }

  return { candles, matches, snapshots };
}

interface OosRunOutput {
  folds: Array<{
    fold_index: number;
    status: 'EVALUATED' | 'SKIPPED';
    train_indices: number[];
    val_indices: number[];
  }>;
  logistic_predictions: Array<{
    candidate_id: string;
    p_meta: number;
    actual_label: number | null;
    fold_index: number;
    model_id: string;
  }>;
  ridge_predictions: Array<{
    candidate_id: string;
    predicted_return: number;
    actual_return: number | null;
    fold_index: number;
    model_id: string;
  }>;
  classification_metrics: {
    roc_auc: number | null;
    log_loss: number | null;
    brier_score: number | null;
    positive_rate: number | null;
    sample_count: number;
  };
  regression_metrics: {
    correlation: number | null;
    sign_agreement: number | null;
    sample_count: number;
  };
}

function runOos(engine: StatisticalEngine, params: Record<string, unknown>): OosRunOutput {
  const fn = (engine as unknown as Record<string, unknown>)['runExpandingWalkForward'];
  if (typeof fn !== 'function') {
    throw new Error(
      'NOT_IMPLEMENTED: StatisticalEngine.runExpandingWalkForward() is required by Phase 5.1 (R6)',
    );
  }
  return (fn as (arg: unknown) => OosRunOutput).call(engine, params);
}

/**
 * C4: Computes training-fold base-rate constant predictor log-loss on labeled OOS samples.
 */
function computeTrainingBaseRateLogLoss(
  filteredSamples: DatasetSample[],
  res: OosRunOutput,
): { baseRateLogLoss: number; sigmaBaseLoss: number } {
  const foldBaseRate = new Map<number, number>();
  for (const f of res.folds) {
    if (f.status !== 'EVALUATED') continue;
    let pos = 0;
    let total = 0;
    for (const idx of f.train_indices) {
      const lbl = filteredSamples[idx].binary_meta_label;
      if (lbl !== null) {
        pos += lbl;
        total++;
      }
    }
    const rawRate = total > 0 ? pos / total : 0.5;
    foldBaseRate.set(f.fold_index, Math.max(1e-15, Math.min(1 - 1e-15, rawRate)));
  }

  const basePreds: number[] = [];
  const actuals: number[] = [];
  const perSampleLoss: number[] = [];

  for (const p of res.logistic_predictions) {
    if (p.actual_label === null) continue;
    const pBase = foldBaseRate.get(p.fold_index)!;
    basePreds.push(pBase);
    actuals.push(p.actual_label);
    const loss = -(p.actual_label * Math.log(pBase) + (1 - p.actual_label) * Math.log(1 - pBase));
    perSampleLoss.push(loss);
  }

  const evalRes = ModelEvaluator.evaluateClassification(basePreds, actuals);
  return {
    baseRateLogLoss: evalRes.log_loss!,
    sigmaBaseLoss: Math.max(sampleStd(perSampleLoss), 0.5),
  };
}

function assertAntiVacuousOos(res: OosRunOutput): void {
  const evaluated = res.folds.filter((f) => f.status === 'EVALUATED');
  expect(evaluated.length).toBeGreaterThanOrEqual(MIN_EVALUATED_FOLDS);
  expect(res.logistic_predictions.length).toBeGreaterThanOrEqual(MIN_OOS_PREDS);
  expect(res.ridge_predictions.length).toBeGreaterThanOrEqual(MIN_OOS_PREDS);
  expect(new Set(res.logistic_predictions.map((p) => p.p_meta)).size).toBeGreaterThan(1);
  expect(new Set(res.ridge_predictions.map((p) => p.predicted_return)).size).toBeGreaterThan(1);
  expect(res.ridge_predictions.some((p) => Math.abs(p.predicted_return) > 1e-12)).toBe(true);
}

describe('Phase 5.1 — R6 / C3 / C4 Statistical Null & Planted Power Tests', () => {
  it('Test 1 (Block Label-Shuffle Null, blockSize >= H): shuffled labels show no significant OOS edge vs base-rate log-loss and H0 bounds', () => {
    const engine = new StatisticalEngine();
    const H: TargetHorizon = 5;
    const BLOCK_SIZE = 10; // >= H (R6)
    const { candles, matches, snapshots } = buildPlantedDataset(700, 1, 5151);

    const rawDs = engine.generateDataset(matches, candles, snapshots, [H]);
    const longSamples = rawDs.filter((s) => s.direction === 'LONG' && s.horizon === H);
    const shuffledLong = blockShuffleLabels(longSamples, BLOCK_SIZE, 2026051);

    // C3: Shuffled dataset MUST differ from original
    expect(JSON.stringify(shuffledLong)).not.toBe(JSON.stringify(longSamples));

    const res = runOos(engine, {
      samples: shuffledLong,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: 'ds_r6_block_shuffle_null',
      walkForwardConfig: {
        max_horizon: H,
        min_train_candles: 260,
        val_window_candles: 80,
        min_train_samples: 230,
      },
      created_at_us: 0,
    });

    assertAntiVacuousOos(res);

    const nOos = res.classification_metrics.sample_count;
    expect(nOos).toBeGreaterThanOrEqual(MIN_OOS_PREDS);

    const mEff = Math.max(4, nOos / BLOCK_SIZE);
    const tolAuc = Z_NULL / Math.sqrt(12 * (mEff / 2));
    const tolCorr = Z_NULL / Math.sqrt(Math.max(1, mEff - 2));

    expect(res.classification_metrics.roc_auc).not.toBeNull();
    expect(Math.abs(res.classification_metrics.roc_auc! - 0.5)).toBeLessThanOrEqual(tolAuc);

    expect(res.regression_metrics.correlation).not.toBeNull();
    expect(Math.abs(res.regression_metrics.correlation!)).toBeLessThanOrEqual(tolCorr);

    // C4: Log-loss comparison against training-fold base-rate constant predictor (not ln 2)
    const { baseRateLogLoss, sigmaBaseLoss } = computeTrainingBaseRateLogLoss(shuffledLong, res);
    const tolLogLoss = (Z_NULL * sigmaBaseLoss) / Math.sqrt(mEff);
    expect(res.classification_metrics.log_loss).not.toBeNull();
    expect(res.classification_metrics.log_loss!).toBeGreaterThanOrEqual(baseRateLogLoss - tolLogLoss);
  });

  it('Test 2 (Random-Walk Null via MockMarketDataProvider GBM, mu=0): no significant AUC, correlation, log-loss gain, or positive net return after costs', () => {
    const engine = new StatisticalEngine();
    const H: TargetHorizon = 5;
    // Pure martingale GBM (annualMu = 0.0); annualSigma = 2.0 ensures 5-bar vol (~25 bps) exceeds 12 bps cost
    // so both binary classes appear across folds (preventing vacuous single-class AUC = null).
    const provider = new MockMarketDataProvider({
      seed: 4201,
      instrument: 'BTC/USDT',
      initialPrice: 50_000,
      annualMu: 0.0,
      annualSigma: 2.0,
    });
    const candles = provider.generateCandleStream(750, '1m', BASE_TS);
    const matches: PatternMatchEvent[] = [];
    const snapshots = new Map<number, FeatureVector>();

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const prevClose = i > 0 ? parseFloat(candles[i - 1].close) : parseFloat(c.open);
      const currClose = parseFloat(c.close);
      const lr = Math.log(currClose / prevClose);
      const endTime = c.timestamps.event_time;

      snapshots.set(endTime, {
        feature_set_id: `rw_fs_${i}`,
        provider: 'mock',
        instrument: 'BTC/USDT',
        interval: '1m',
        timestamp_us: endTime,
        timestamps: c.timestamps,
        source_event_ids: [c.event_id],
        feature_set_version: 'v1.0.0',
        config_hash: 'rw_cfg',
        raw_features: { log_return: lr },
        normalized_features: {
          log_return: Math.max(-3, Math.min(3, lr * 500)),
          relative_body: (currClose - parseFloat(c.open)) / currClose,
          rolling_volatility: Math.abs(lr) * 500,
        },
        normalization_statuses: {},
      });

      if (i >= 2) {
        matches.push({
          match_id: `rw_pm_${i}`,
          pattern_id: 'pat_rw',
          pattern: 'UDU',
          match_start_index: i - 2,
          match_end_index: i,
          match_start_timestamp_us: candles[i - 2].timestamps.event_time,
          match_end_timestamp_us: endTime,
          instrument: 'BTC/USDT',
          interval: '1m',
          source_event_ids: [candles[i - 2].event_id, candles[i - 1].event_id, c.event_id],
          pattern_library_version: 'v1.0.0',
          config_hash: 'pat_rw_cfg',
        });
      }
    }

    const ds = engine.generateDataset(matches, candles, snapshots, [H]);
    const longSamples = ds.filter((s) => s.direction === 'LONG' && s.horizon === H);

    const res = runOos(engine, {
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: 'ds_r6_random_walk_null',
      walkForwardConfig: {
        max_horizon: H,
        min_train_candles: 260,
        val_window_candles: 90,
        min_train_samples: 230,
      },
      created_at_us: 0,
    });

    assertAntiVacuousOos(res);

    const nOos = res.regression_metrics.sample_count;
    expect(nOos).toBeGreaterThanOrEqual(MIN_OOS_PREDS);

    const mEff = Math.max(4, nOos / H);
    const tolAuc = Z_NULL / Math.sqrt(12 * (mEff / 2));
    const tolCorr = Z_NULL / Math.sqrt(Math.max(1, mEff - 2));

    expect(res.classification_metrics.roc_auc).not.toBeNull();
    expect(Math.abs(res.classification_metrics.roc_auc! - 0.5)).toBeLessThanOrEqual(tolAuc);

    expect(res.regression_metrics.correlation).not.toBeNull();
    expect(Math.abs(res.regression_metrics.correlation!)).toBeLessThanOrEqual(tolCorr);

    // C4: Log-loss comparison against training-fold base-rate constant predictor
    const { baseRateLogLoss, sigmaBaseLoss } = computeTrainingBaseRateLogLoss(longSamples, res);
    const tolLogLoss = (Z_NULL * sigmaBaseLoss) / Math.sqrt(mEff);
    expect(res.classification_metrics.log_loss).not.toBeNull();
    expect(res.classification_metrics.log_loss!).toBeGreaterThanOrEqual(baseRateLogLoss - tolLogLoss);

    // C4: Exact net return after round-trip costs on selected candidates must NOT be significantly positive
    const computeNetFn = (CostMod as unknown as Record<string, unknown>)[
      'computeExecutableNetReturn'
    ] as (
      direction: 'LONG' | 'SHORT',
      baseEntry: number,
      baseExit: number,
      costConfig: Record<string, unknown>,
    ) => { net_return_exact: number };
    expect(typeof computeNetFn).toBe('function');

    const sampleByCandidateId = new Map(longSamples.map((s) => [s.candidate_id, s]));
    const ridgeByCandidateId = new Map(res.ridge_predictions.map((p) => [p.candidate_id, p]));
    const costConfig = {
      fee_bps: 5.0,
      slippage_model: 'FIXED_BPS',
      fixed_slippage_bps: 1.0,
      latency_slippage_bps: 0.0,
      cost_mode: 'ROUND_TRIP',
    };

    const evaluatedItems: Array<{ p_meta: number; pred_ret: number; net_ret: number }> = [];
    for (const lp of res.logistic_predictions) {
      if (lp.actual_label === null) continue;
      const sample = sampleByCandidateId.get(lp.candidate_id)!;
      const rp = ridgeByCandidateId.get(lp.candidate_id)!;
      const i = sample.candidate_candle_index;
      if (i + 1 + H >= candles.length) continue;
      const net = computeNetFn(
        'LONG',
        parseFloat(candles[i + 1].open),
        parseFloat(candles[i + 1 + H].open),
        costConfig,
      ).net_return_exact;
      evaluatedItems.push({ p_meta: lp.p_meta, pred_ret: rp.predicted_return, net_ret: net });
    }

    expect(evaluatedItems.length).toBeGreaterThanOrEqual(MIN_OOS_PREDS);
    const sigmaNet = sampleStd(evaluatedItems.map((x) => x.net_ret));
    expect(sigmaNet).toBeGreaterThan(0);

    // 1) Threshold-selected candidates (p_meta >= 0.5 && predicted_return >= 0) if any exist
    const selected = evaluatedItems.filter((x) => x.p_meta >= 0.5 && x.pred_ret >= 0);
    if (selected.length > 0) {
      const meanSel = selected.reduce((a, x) => a + x.net_ret, 0) / selected.length;
      const tolSel = (Z_NULL * sigmaNet) / Math.sqrt(Math.max(1, selected.length / H));
      expect(meanSel).toBeLessThanOrEqual(tolSel);
    }

    // 2) Anti-vacuous top-50% by predicted_return (always has >= MIN_OOS_PREDS / 2 items)
    const sortedByPred = [...evaluatedItems].sort((a, b) => b.pred_ret - a.pred_ret);
    const topHalf = sortedByPred.slice(0, Math.floor(sortedByPred.length / 2));
    expect(topHalf.length).toBeGreaterThanOrEqual(MIN_OOS_PREDS / 2);
    const meanTop = topHalf.reduce((a, x) => a + x.net_ret, 0) / topHalf.length;
    const tolTop = (Z_NULL * sigmaNet) / Math.sqrt(Math.max(1, topHalf.length / H));
    expect(meanTop).toBeLessThanOrEqual(tolTop);
  });

  it('Test 3 (Planted Causal Signal Power Test): OOS Logistic & Ridge recover planted edge and beat base-rate log-loss', () => {
    const engine = new StatisticalEngine();
    const H: TargetHorizon = 1;
    const { candles, matches, snapshots } = buildPlantedDataset(700, H, 2026);
    const ds = engine.generateDataset(matches, candles, snapshots, [H]);
    const longSamples = ds.filter((s) => s.direction === 'LONG' && s.horizon === H);

    const res = runOos(engine, {
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: 'ds_r6_planted_power',
      walkForwardConfig: {
        max_horizon: H,
        min_train_candles: 260,
        val_window_candles: 80,
        min_train_samples: 230,
      },
      created_at_us: 0,
    });

    assertAntiVacuousOos(res);

    const nOos = res.classification_metrics.sample_count;
    expect(nOos).toBeGreaterThanOrEqual(MIN_OOS_PREDS);

    const seAuc = 1 / Math.sqrt(12 * (nOos / 2));
    const minPowerAuc = Math.max(0.75, 0.5 + 5.0 * seAuc);
    const minPowerCorr = Math.max(0.5, 5.0 / Math.sqrt(Math.max(1, nOos - 2)));

    expect(res.classification_metrics.roc_auc).not.toBeNull();
    expect(res.classification_metrics.roc_auc!).toBeGreaterThanOrEqual(minPowerAuc);

    const { baseRateLogLoss } = computeTrainingBaseRateLogLoss(longSamples, res);
    expect(res.classification_metrics.log_loss).not.toBeNull();
    expect(res.classification_metrics.log_loss!).toBeLessThanOrEqual(baseRateLogLoss - 0.05);

    expect(res.regression_metrics.correlation).not.toBeNull();
    expect(res.regression_metrics.correlation!).toBeGreaterThanOrEqual(minPowerCorr);

    expect(res.regression_metrics.sign_agreement).not.toBeNull();
    expect(res.regression_metrics.sign_agreement!).toBeGreaterThanOrEqual(0.7);
  });
});
