import { describe, it, expect } from 'vitest';
import {
  StatisticalEngine,
  hasValidFeatures,
  FEATURE_INVALID_EXCLUSION_REASONS,
  computeExecutableNetReturn,
  ModelEvaluator,
  CANONICAL_FEATURE_NAMES,
} from '../../services/statistical-engine/src/index.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import type {
  DatasetSample,
  HypothesisDirection,
} from '../../services/statistical-engine/src/types.js';

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeCanonicalFeatures(fillValue = 0.1): Record<string, number> {
  const map: Record<string, number> = {};
  for (const name of CANONICAL_FEATURE_NAMES) {
    map[name] = fillValue;
  }
  return map;
}

function makeDummySample(overrides: Partial<DatasetSample> = {}): DatasetSample {
  return {
    sample_id: 'ms_mc_pm_10_LONG_H5',
    candidate_id: 'mc_pm_10_LONG',
    match_id: 'pm_10',
    pattern_id: 'pat_test',
    instrument: 'BTC/USDT',
    interval: '1m',
    direction: 'LONG',
    horizon: 5,
    timestamp_us: BASE_TS + 10 * INTERVAL_US,
    candidate_candle_index: 10,
    features: makeCanonicalFeatures(0.25),
    binary_meta_label: 1,
    continuous_target: 0.004,
    is_ml_ready: true,
    exclusion_reason: null,
    ...overrides,
  };
}

function makeSeries(count: number): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  for (let i = 0; i < count; i++) {
    const startTime = BASE_TS + i * INTERVAL_US;
    const endTime = startTime + INTERVAL_US;
    const base = 20_000 + Math.sin(i * 0.23) * 600 + i * 2.5;
    const open = base;
    const close = base * (1 + (i % 3 === 0 ? 0.004 : -0.0025));

    candles.push({
      event_id: `e345_c_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: startTime,
      end_time: endTime,
      open: open.toFixed(6),
      high: (Math.max(open, close) * 1.001).toFixed(6),
      low: (Math.min(open, close) * 0.999).toFixed(6),
      close: close.toFixed(6),
      volume: '100',
      quote_volume: (100 * close).toFixed(4),
      trade_count: 15,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
    });

    snapshots.set(endTime, {
      feature_set_id: `e345_fs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
      source_event_ids: [`e345_c_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'e345_cfg',
      raw_features: { log_return: Math.sin(i * 0.23) * 0.01 },
      normalized_features: {
        log_return: Math.sin(i * 0.23),
        momentum: Math.cos(i * 0.17),
        rolling_volatility: Math.abs(Math.sin(i * 0.11)) + 0.1,
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `pm_${i}`,
        pattern_id: 'pat_e345',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: candles[i - 2].timestamps.event_time,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [candles[i - 2].event_id, candles[i - 1].event_id, candles[i].event_id],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_e345_cfg',
      });
    }
  }

  return { candles, matches, snapshots };
}

// ============================================================================
// E3: Explicit Feature Validity Predicate vs Label Availability
// ============================================================================
describe('Phase 5.1 E3 — Feature Validity (hasValidFeatures) vs Label Availability', () => {
  it('hasValidFeatures returns true iff all 23 canonical features are present & finite and exclusion_reason is not feature-invalid', () => {
    expect(CANONICAL_FEATURE_NAMES.length).toBe(23);
    expect(hasValidFeatures(makeDummySample())).toBe(true);

    // Label-absence exclusion reasons do NOT invalidate valid features
    expect(
      hasValidFeatures(
        makeDummySample({
          binary_meta_label: null,
          continuous_target: null,
          is_ml_ready: false,
          exclusion_reason: 'DATA_GAP',
        }),
      ),
    ).toBe(true);
    expect(
      hasValidFeatures(
        makeDummySample({
          binary_meta_label: null,
          continuous_target: null,
          is_ml_ready: false,
          exclusion_reason: 'MISSING_TARGET',
        }),
      ),
    ).toBe(true);
    expect(
      hasValidFeatures(
        makeDummySample({
          binary_meta_label: null,
          continuous_target: null,
          is_ml_ready: false,
          exclusion_reason: 'INSUFFICIENT_FUTURE_CANDLES',
        }),
      ),
    ).toBe(true);
  });

  it('hasValidFeatures rejects missing keys, NaN, +/-Infinity, and all feature-invalid exclusion reasons', () => {
    // Missing canonical feature
    const missing = makeCanonicalFeatures(0.1);
    delete missing['vwap_deviation'];
    expect(hasValidFeatures(makeDummySample({ features: missing }))).toBe(false);

    // NaN feature
    const withNaN = makeCanonicalFeatures(0.1);
    withNaN['momentum'] = Number.NaN;
    expect(hasValidFeatures(makeDummySample({ features: withNaN }))).toBe(false);

    // +Infinity / -Infinity
    const withPosInf = makeCanonicalFeatures(0.1);
    withPosInf['rolling_volatility'] = Number.POSITIVE_INFINITY;
    expect(hasValidFeatures(makeDummySample({ features: withPosInf }))).toBe(false);

    const withNegInf = makeCanonicalFeatures(0.1);
    withNegInf['log_return'] = Number.NEGATIVE_INFINITY;
    expect(hasValidFeatures(makeDummySample({ features: withNegInf }))).toBe(false);

    // Non-number feature value
    const withString = makeCanonicalFeatures(0.1) as unknown as Record<string, number>;
    (withString as unknown as Record<string, unknown>)['u_ratio'] = '0.5';
    expect(hasValidFeatures(makeDummySample({ features: withString }))).toBe(false);

    // All 4 feature-invalid exclusion reasons
    for (const reason of [
      'WARMUP',
      'INSUFFICIENT_HISTORY',
      'INVALID_FEATURE',
      'INCONSISTENT_VOLUME',
    ] as const) {
      expect(FEATURE_INVALID_EXCLUSION_REASONS.has(reason)).toBe(true);
      expect(hasValidFeatures(makeDummySample({ exclusion_reason: reason }))).toBe(false);
    }
  });

  it('enforces the 3-row E3 matrix in runExpandingWalkForward without silent 0 coercion', () => {
    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    // Inside fold 0 val [46..75]:
    //  - mc_pm_47_LONG: valid features + valid label -> predicted & evaluated
    //  - mc_pm_48_LONG: valid features (explicit 0.0) + valid label -> predicted & evaluated
    //  - mc_pm_49_LONG: valid features + null label (DATA_GAP) -> predicted, actual=null, excluded from metrics
    //  - mc_pm_50_LONG..56_LONG: invalid features (NaN, +Inf, missing key, WARMUP, INSUFFICIENT_HISTORY, INVALID_FEATURE, INCONSISTENT_VOLUME) -> NOT predicted, U with INVALID_FEATURES
    //  - mc_pm_15_LONG (inside train [0..39]): NaN feature with is_ml_ready=true -> excluded from train, never coerced to 0
    const mutated = ds.map((s) => {
      if (s.direction !== 'LONG' || s.horizon !== 5) return s;
      switch (s.candidate_id) {
        case 'mc_pm_15_LONG':
          return {
            ...s,
            is_ml_ready: true,
            features: { ...s.features, log_return: Number.NaN },
          };
        case 'mc_pm_48_LONG':
          return {
            ...s,
            features: makeCanonicalFeatures(0.0),
          };
        case 'mc_pm_49_LONG':
          return {
            ...s,
            binary_meta_label: null,
            continuous_target: null,
            is_ml_ready: false,
            exclusion_reason: 'DATA_GAP' as const,
          };
        case 'mc_pm_50_LONG':
          return { ...s, features: { ...s.features, log_return: Number.NaN } };
        case 'mc_pm_51_LONG':
          return { ...s, features: { ...s.features, momentum: Number.POSITIVE_INFINITY } };
        case 'mc_pm_52_LONG': {
          const f = { ...s.features };
          delete f['volume_ratio'];
          return { ...s, features: f };
        }
        case 'mc_pm_53_LONG':
          return { ...s, exclusion_reason: 'WARMUP' as const };
        case 'mc_pm_54_LONG':
          return { ...s, exclusion_reason: 'INSUFFICIENT_HISTORY' as const };
        case 'mc_pm_55_LONG':
          return { ...s, exclusion_reason: 'INVALID_FEATURE' as const };
        case 'mc_pm_56_LONG':
          return { ...s, exclusion_reason: 'INCONSISTENT_VOLUME' as const };
        default:
          return s;
      }
    });

    const res = engine.runExpandingWalkForward({
      samples: mutated,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_e3_matrix',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 40,
        val_window_candles: 30,
        min_train_samples: 20,
      },
      created_at_us: 0,
    });

    // Row 1: valid features + label -> predicted & evaluated
    const pred47 = res.logistic_predictions.find((p) => p.candidate_id === 'mc_pm_47_LONG');
    const pred48 = res.logistic_predictions.find((p) => p.candidate_id === 'mc_pm_48_LONG');
    expect(pred47).toBeDefined();
    expect(pred47!.actual_label).not.toBeNull();
    expect(Number.isFinite(pred47!.p_meta)).toBe(true);
    expect(pred48).toBeDefined();
    expect(pred48!.actual_label).not.toBeNull();

    // Row 2: valid features + null label -> predicted, actual_label=null, excluded from metrics
    const pred49Log = res.logistic_predictions.find((p) => p.candidate_id === 'mc_pm_49_LONG');
    const pred49Ridge = res.ridge_predictions.find((p) => p.candidate_id === 'mc_pm_49_LONG');
    expect(pred49Log).toBeDefined();
    expect(pred49Log!.actual_label).toBeNull();
    expect(Number.isFinite(pred49Log!.p_meta)).toBe(true);
    expect(pred49Ridge).toBeDefined();
    expect(pred49Ridge!.actual_return).toBeNull();
    expect(Number.isFinite(pred49Ridge!.predicted_return)).toBe(true);

    // Row 3: invalid features -> NOT predicted, placed in U with INVALID_FEATURES
    const invalidIds = [
      'mc_pm_50_LONG',
      'mc_pm_51_LONG',
      'mc_pm_52_LONG',
      'mc_pm_53_LONG',
      'mc_pm_54_LONG',
      'mc_pm_55_LONG',
      'mc_pm_56_LONG',
    ];
    for (const id of invalidIds) {
      expect(res.logistic_predictions.some((p) => p.candidate_id === id)).toBe(false);
      expect(res.ridge_predictions.some((p) => p.candidate_id === id)).toBe(false);
      expect(res.unpredicted_reasons[id]).toBe('INVALID_FEATURES');
    }

    // Invalid training sample mc_pm_15_LONG excluded from training split without throwing or coercing
    expect(res.folds[0].train_indices.length).toBe(37); // indices 2..39 = 38 minus mc_pm_15_LONG = 37
    expect(res.folds[0].n_predictions).toBe(30 - invalidIds.length);
    expect(res.folds[0].n_labeled).toBe(30 - invalidIds.length - 1); // minus mc_pm_49_LONG
  });
});

// ============================================================================
// E4: computeExecutableNetReturn Strict Validation & V1 Bit-Identical Check
// ============================================================================
describe('Phase 5.1 E4 — computeExecutableNetReturn Validation & V1 Bit-Identical Regression', () => {
  it('preserves V1 bit-identical outputs for LONG and SHORT (entry=100.00, exit=100.30, fee=5bps, slip=1bps, latency=0)', () => {
    const cfg = {
      fee_bps: 5.0,
      fixed_slippage_bps: 1.0,
      latency_slippage_bps: 0.0,
      slippage_model: 'FIXED_BPS' as const,
      cost_mode: 'ROUND_TRIP' as const,
    };

    const longRes = computeExecutableNetReturn('LONG', 100.0, 100.3, cfg);
    expect(longRes.net_return_exact).toBe(0.0017980203479651194);
    expect(longRes.entry_fill_price).toBeCloseTo(100.01, 12);
    expect(longRes.exit_fill_price).toBeCloseTo(100.28997, 12);
    expect(longRes.gross_return).toBe((longRes.exit_fill_price - longRes.entry_fill_price) / longRes.entry_fill_price);
    expect(longRes.log_gross_return).toBe(Math.log(100.3 / 100.0));

    const shortRes = computeExecutableNetReturn('SHORT', 100.0, 100.3, cfg);
    expect(shortRes.net_return_exact).toBe(-0.004202220372037231);
    expect(shortRes.entry_fill_price).toBeCloseTo(99.99, 12);
    expect(shortRes.exit_fill_price).toBeCloseTo(100.31003, 12);
    expect(shortRes.gross_return).toBe((shortRes.entry_fill_price - shortRes.exit_fill_price) / shortRes.entry_fill_price);
    expect(shortRes.log_gross_return).toBe(-Math.log(100.3 / 100.0));

    // Contract distinction: slippage alters gross_return (fill-price basis) but NOT log_gross_return (base-price basis)
    const higherSlipLong = computeExecutableNetReturn('LONG', 100.0, 100.3, {
      ...cfg,
      fixed_slippage_bps: 5.0,
    });
    expect(higherSlipLong.gross_return).toBeLessThan(longRes.gross_return);
    expect(higherSlipLong.log_gross_return).toBe(longRes.log_gross_return);
  });

  it('throws INVALID_DIRECTION for any direction other than LONG | SHORT', () => {
    for (const badDir of ['HOLD', '', 'long', 'short', null, undefined, 123]) {
      expect(() =>
        computeExecutableNetReturn(badDir as unknown as HypothesisDirection, 100, 101),
      ).toThrow(/INVALID_DIRECTION/);
    }
  });

  it('throws INVALID_SIGMA_INPUT on non-finite or negative sigma_i without falling back to 0/null', () => {
    const models = ['FIXED_BPS', 'HALF_SPREAD_PLUS_VOLATILITY'] as const;
    for (const slippage_model of models) {
      for (const badSigma of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -0.001,
        '0.01' as unknown as number,
      ]) {
        expect(() =>
          computeExecutableNetReturn('LONG', 100, 101, { slippage_model }, badSigma),
        ).toThrow(/INVALID_SIGMA_INPUT/);
      }
    }

    // Valid sigma_i === 0 and positive finite sigma_i succeed
    const okZero = computeExecutableNetReturn(
      'LONG',
      100,
      101,
      { slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY' },
      0,
    );
    expect(Number.isFinite(okZero.net_return_exact)).toBe(true);
    const okPos = computeExecutableNetReturn(
      'LONG',
      100,
      101,
      { slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY' },
      0.01,
    );
    expect(Number.isFinite(okPos.net_return_exact)).toBe(true);
  });

  it('throws on invalid base prices, invalid fee/slippage rates, and non-finite intermediate/output overflow', () => {
    expect(() => computeExecutableNetReturn('LONG', 0, 100)).toThrow(/INVALID_BASE_ENTRY_PRICE/);
    expect(() => computeExecutableNetReturn('LONG', -1, 100)).toThrow(/INVALID_BASE_ENTRY_PRICE/);
    expect(() => computeExecutableNetReturn('LONG', Number.NaN, 100)).toThrow(/INVALID_BASE_ENTRY_PRICE/);
    expect(() => computeExecutableNetReturn('LONG', 100, 0)).toThrow(/INVALID_BASE_EXIT_PRICE/);
    expect(() => computeExecutableNetReturn('LONG', 100, Number.POSITIVE_INFINITY)).toThrow(
      /INVALID_BASE_EXIT_PRICE/,
    );

    expect(() => computeExecutableNetReturn('LONG', 100, 101, { fee_bps: Number.NaN })).toThrow(
      /INVALID_FEE_RATE/,
    );
    expect(() => computeExecutableNetReturn('LONG', 100, 101, { fee_bps: -1 })).toThrow(
      /INVALID_FEE_RATE/,
    );
    expect(() =>
      computeExecutableNetReturn('LONG', 100, 101, { fixed_slippage_bps: Number.POSITIVE_INFINITY }),
    ).toThrow(/INVALID_SLIPPAGE_RATE/);
    expect(() =>
      computeExecutableNetReturn('LONG', 100, 101, { latency_slippage_bps: Number.NaN }),
    ).toThrow(/INVALID_SLIPPAGE_RATE/);

    // Extreme price overflow: baseEntry * (1 + slipRate) -> Infinity
    expect(() => computeExecutableNetReturn('LONG', Number.MAX_VALUE, Number.MAX_VALUE)).toThrow(
      /INVALID_FILL_PRICE|NON_FINITE_COMPUTATION_ERROR/,
    );
  });
});

// ============================================================================
// E5: Per-Fold Metrics, Combined != Averaged, Mathematical null Semantics
// ============================================================================
describe('Phase 5.1 E5 — Per-Fold Metrics, Combined Semantics, and Mathematical Null Rules', () => {
  it('computes per-fold metrics strictly from each fold and combined metrics from all concatenated labeled OOS predictions (NOT fold average)', () => {
    const engine = new StatisticalEngine();
    // 200 candles: first_val_start = 40 + 6 = 46, val_window = 35 => 4 folds:
    //   fold 0: [46..80] (train [0..39] -> 38 samples -> SKIPPED with min_train_samples=60)
    //   fold 1: [81..115] (train [0..74] -> 73 samples -> EVALUATED, 35 labeled)
    //   fold 2: [116..150] (train [0..109] -> 108 samples -> EVALUATED, we mark 25 as unlabeled -> 10 labeled)
    //   fold 3: [151..185] (train [0..144] -> 143 samples -> EVALUATED, 35 labeled)
    const { candles, matches, snapshots } = makeSeries(200);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    // Make fold 2 have unequal labeled count (only 10 labeled out of 35) to verify combined !== unweighted fold average
    const uneven = ds.map((s) => {
      if (
        s.direction === 'LONG' &&
        s.horizon === 5 &&
        s.candidate_candle_index >= 126 &&
        s.candidate_candle_index <= 150
      ) {
        return {
          ...s,
          binary_meta_label: null,
          continuous_target: null,
          is_ml_ready: false,
          exclusion_reason: 'DATA_GAP' as const,
        };
      }
      return s;
    });

    const res = engine.runExpandingWalkForward({
      samples: uneven,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_e5_per_fold',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 40,
        val_window_candles: 35,
        min_train_samples: 60,
      },
      created_at_us: 0,
    });

    expect(res.fold_count).toBe(4);
    expect(res.evaluated_fold_count).toBe(3);

    // SKIPPED fold 0: zero predictions, zero labeled, all metrics null
    const fold0 = res.folds[0];
    expect(fold0.status).toBe('SKIPPED');
    expect(fold0.n_predictions).toBe(0);
    expect(fold0.n_labeled).toBe(0);
    expect(fold0.classification_metrics.sample_count).toBe(0);
    expect(fold0.classification_metrics.log_loss).toBeNull();
    expect(fold0.classification_metrics.roc_auc).toBeNull();
    expect(fold0.classification_metrics.pr_auc).toBeNull();
    expect(fold0.regression_metrics.sample_count).toBe(0);
    expect(fold0.regression_metrics.mae).toBeNull();
    expect(fold0.regression_metrics.r2).toBeNull();
    expect(fold0.regression_metrics.correlation).toBeNull();

    // Verify EVERY evaluated fold's metrics equal exact recomputation on that fold's labeled predictions ONLY
    let sumPreds = 0;
    let sumLabeled = 0;
    const perFoldLogLosses: number[] = [];
    const perFoldMaes: number[] = [];

    for (const fold of res.folds) {
      sumPreds += fold.n_predictions;
      sumLabeled += fold.n_labeled;
      if (fold.status !== 'EVALUATED') continue;

      const fLog = res.logistic_predictions.filter((p) => p.fold_index === fold.fold_index);
      const fRidge = res.ridge_predictions.filter((p) => p.fold_index === fold.fold_index);
      expect(fold.n_predictions).toBe(fLog.length);

      const fLogLabeled = fLog.filter((p) => p.actual_label !== null);
      const fRidgeLabeled = fRidge.filter((p) => p.actual_return !== null);
      expect(fold.n_labeled).toBe(fLogLabeled.length);

      const expectedClass = ModelEvaluator.evaluateClassification(
        fLogLabeled.map((p) => p.p_meta),
        fLogLabeled.map((p) => p.actual_label as number),
      );
      const expectedReg = ModelEvaluator.evaluateRegression(
        fRidgeLabeled.map((p) => p.predicted_return),
        fRidgeLabeled.map((p) => p.actual_return as number),
      );

      expect(fold.classification_metrics).toEqual(expectedClass);
      expect(fold.regression_metrics.mae).toBe(expectedReg.mae);
      expect(fold.regression_metrics.rmse).toBe(expectedReg.rmse);
      expect(fold.regression_metrics.sign_agreement).toBe(expectedReg.sign_agreement);
      expect(fold.regression_metrics.sample_count).toBe(expectedReg.sample_count);

      perFoldLogLosses.push(fold.classification_metrics.log_loss!);
      perFoldMaes.push(fold.regression_metrics.mae!);
    }

    expect(sumPreds).toBe(res.logistic_predictions.length);
    expect(sumLabeled).toBe(res.classification_metrics.sample_count);
    expect(res.folds[2].n_predictions).toBe(35);
    expect(res.folds[2].n_labeled).toBe(10);

    // Combined metrics MUST equal exact recomputation on ALL concatenated labeled OOS predictions
    const allLabeledLog = res.logistic_predictions.filter((p) => p.actual_label !== null);
    const allLabeledRidge = res.ridge_predictions.filter((p) => p.actual_return !== null);
    const expectedCombinedClass = ModelEvaluator.evaluateClassification(
      allLabeledLog.map((p) => p.p_meta),
      allLabeledLog.map((p) => p.actual_label as number),
    );
    const expectedCombinedReg = ModelEvaluator.evaluateRegression(
      allLabeledRidge.map((p) => p.predicted_return),
      allLabeledRidge.map((p) => p.actual_return as number),
    );
    expect(res.classification_metrics).toEqual(expectedCombinedClass);
    expect(res.regression_metrics).toEqual(expectedCombinedReg);

    // Combined metrics are NOT unweighted averages of per-fold metrics (since fold 2 has 10 vs 35 labeled)
    const meanFoldLogLoss = perFoldLogLosses.reduce((a, b) => a + b, 0) / perFoldLogLosses.length;
    const meanFoldMae = perFoldMaes.reduce((a, b) => a + b, 0) / perFoldMaes.length;
    expect(Math.abs(res.classification_metrics.log_loss! - meanFoldLogLoss)).toBeGreaterThan(1e-9);
    expect(Math.abs(res.regression_metrics.mae! - meanFoldMae)).toBeGreaterThan(1e-9);
  });

  it('returns null ONLY when mathematically undefined (n_labeled=0, single-class ROC/PR-AUC, zero-variance R2/corr) and keeps defined metrics finite', () => {
    const engine = new StatisticalEngine();
    // 166 candles: first_val_start=46, val_window=30 => 4 folds:
    //   fold 0 [46..75]: all labels null (n_labeled=0)
    //   fold 1 [76..105]: all binary_meta_label=0 (single-class negative -> roc_auc=null, pr_auc=null) & constant continuous_target=0.005 (zero variance -> r2=null, correlation=null)
    //   fold 2 [106..135]: all binary_meta_label=1 (single-class positive -> roc_auc=null, pr_auc finite)
    //   fold 3 [136..165]: mixed classes & non-zero variance -> all metrics finite
    const { candles, matches, snapshots } = makeSeries(166);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const edgeCases = ds.map((s) => {
      if (s.direction !== 'LONG' || s.horizon !== 5) return s;
      const c = s.candidate_candle_index;
      if (c >= 46 && c <= 75) {
        return {
          ...s,
          binary_meta_label: null,
          continuous_target: null,
          is_ml_ready: false,
          exclusion_reason: 'DATA_GAP' as const,
        };
      }
      if (c >= 76 && c <= 105) {
        return {
          ...s,
          binary_meta_label: 0 as const,
          continuous_target: 0.005,
        };
      }
      if (c >= 106 && c <= 135) {
        return {
          ...s,
          binary_meta_label: 1 as const,
        };
      }
      return s;
    });

    const res = engine.runExpandingWalkForward({
      samples: edgeCases,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_e5_math_nulls',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 40,
        val_window_candles: 30,
        min_train_samples: 20,
      },
      created_at_us: 0,
    });

    expect(res.evaluated_fold_count).toBe(4);

    // Fold 0: n_predictions = 30, n_labeled = 0 -> all metrics null
    const f0 = res.folds[0];
    expect(f0.n_predictions).toBe(30);
    expect(f0.n_labeled).toBe(0);
    expect(f0.classification_metrics.log_loss).toBeNull();
    expect(f0.classification_metrics.brier_score).toBeNull();
    expect(f0.classification_metrics.roc_auc).toBeNull();
    expect(f0.classification_metrics.pr_auc).toBeNull();
    expect(f0.classification_metrics.positive_rate).toBeNull();
    expect(f0.regression_metrics.mae).toBeNull();
    expect(f0.regression_metrics.rmse).toBeNull();
    expect(f0.regression_metrics.r2).toBeNull();
    expect(f0.regression_metrics.correlation).toBeNull();
    expect(f0.regression_metrics.sign_agreement).toBeNull();

    // Fold 1: single-class all-0 + constant continuous_target=0.005
    const f1 = res.folds[1];
    expect(f1.n_labeled).toBe(30);
    expect(f1.classification_metrics.roc_auc).toBeNull();
    expect(f1.classification_metrics.pr_auc).toBeNull();
    expect(f1.classification_metrics.positive_rate).toBe(0);
    expect(Number.isFinite(f1.classification_metrics.log_loss)).toBe(true);
    expect(Number.isFinite(f1.classification_metrics.brier_score)).toBe(true);

    // Zero actual variance -> r2 MUST be null (NOT 0.0!) and correlation MUST be null
    expect(f1.regression_metrics.r2).toBeNull();
    expect(f1.regression_metrics.correlation).toBeNull();
    expect(Number.isFinite(f1.regression_metrics.mae)).toBe(true);
    expect(Number.isFinite(f1.regression_metrics.rmse)).toBe(true);
    expect(Number.isFinite(f1.regression_metrics.sign_agreement)).toBe(true);

    // Fold 2: single-class all-1 -> roc_auc null, pr_auc finite, log_loss & brier finite
    const f2 = res.folds[2];
    expect(f2.n_labeled).toBe(30);
    expect(f2.classification_metrics.roc_auc).toBeNull();
    expect(Number.isFinite(f2.classification_metrics.pr_auc)).toBe(true);
    expect(f2.classification_metrics.positive_rate).toBe(1);
    expect(Number.isFinite(f2.classification_metrics.log_loss)).toBe(true);
    expect(Number.isFinite(f2.classification_metrics.brier_score)).toBe(true);

    // Fold 3: normal mixed fold -> every defined metric is finite
    const f3 = res.folds[3];
    expect(f3.n_labeled).toBeGreaterThan(0);
    expect(Number.isFinite(f3.classification_metrics.log_loss)).toBe(true);
    expect(Number.isFinite(f3.classification_metrics.brier_score)).toBe(true);
    expect(Number.isFinite(f3.classification_metrics.roc_auc)).toBe(true);
    expect(Number.isFinite(f3.classification_metrics.pr_auc)).toBe(true);
    expect(Number.isFinite(f3.regression_metrics.mae)).toBe(true);
    expect(Number.isFinite(f3.regression_metrics.rmse)).toBe(true);
    expect(Number.isFinite(f3.regression_metrics.r2)).toBe(true);
    expect(Number.isFinite(f3.regression_metrics.correlation)).toBe(true);
    expect(Number.isFinite(f3.regression_metrics.sign_agreement)).toBe(true);
  });

  it('throws NON_FINITE_METRIC_INPUT instead of silently producing null when a labeled validation target is non-finite', () => {
    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const corruptedTarget = ds.map((s) => {
      if (s.direction === 'LONG' && s.horizon === 5 && s.candidate_id === 'mc_pm_55_LONG') {
        return { ...s, continuous_target: Number.NaN };
      }
      return s;
    });

    expect(() =>
      engine.runExpandingWalkForward({
        samples: corruptedTarget,
        candles,
        direction: 'LONG',
        horizon: 5,
        dataset_identity: 'ds_e5_non_finite',
        walkForwardConfig: {
          max_horizon: 5,
          min_train_candles: 40,
          val_window_candles: 30,
          min_train_samples: 20,
        },
        created_at_us: 0,
      }),
    ).toThrow(/NON_FINITE_METRIC_INPUT/);
  });
});
