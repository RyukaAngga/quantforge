import { describe, it, expect } from 'vitest';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import { CANONICAL_FEATURE_NAMES } from '../../services/statistical-engine/src/features/MetaFeatureBuilder.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import type { DatasetSample, TargetHorizon } from '../../services/statistical-engine/src/types.js';

/**
 * Phase 5.1 Fix Round — E2 Prediction Coverage Partition Invariant & E3 Feature Validity Split
 *
 * Partition Invariant checked on EVERY call (single direction + horizon):
 *   C = all candidate_ids for (direction, horizon)
 *   P = predicted candidate_ids (identical across logistic_predictions and ridge_predictions)
 *   U = unpredicted_candidate_ids (identical to Object.keys(unpredicted_reasons))
 *   1. C = P U U
 *   2. P ∩ U = ∅
 *   3. No duplicate candidate_id in P
 *   4. No duplicate candidate_id in U
 *   5. No missing candidate_id (|P| + |U| === |C|)
 *   6. Every id in U has EXACTLY ONE terminal reason in unpredicted_reasons with strict priority:
 *        (1) cIdx < first_val_start                          -> INITIAL_TRAIN_WINDOW
 *        (2) rawFolds.length === 0                           -> NO_FOLDS
 *        (3) cIdx > last_val_end                             -> AFTER_LAST_FOLD
 *        (4) inside val window of SKIPPED fold               -> FOLD_SKIPPED
 *        (5) inside val window of EVALUATED fold & !validFeat -> INVALID_FEATURES
 */

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

type UnpredictedReason =
  | 'INITIAL_TRAIN_WINDOW'
  | 'NO_FOLDS'
  | 'AFTER_LAST_FOLD'
  | 'FOLD_SKIPPED'
  | 'INVALID_FEATURES';

interface CoverageResult {
  fold_count: number;
  evaluated_fold_count: number;
  folds: Array<{
    fold_index: number;
    status: 'EVALUATED' | 'SKIPPED';
    val_start_candle_index: number;
    val_end_candle_index: number;
    n_predictions?: number;
    n_labeled?: number;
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
  unpredicted_candidate_ids: string[];
  unpredicted_reasons: Record<string, UnpredictedReason>;
  classification_metrics: { sample_count: number };
  regression_metrics: { sample_count: number };
}

function makeSeries(
  count: number,
  gapAtIndex?: number,
): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  let tsOffset = 0;
  for (let i = 0; i < count; i++) {
    if (gapAtIndex !== undefined && i === gapAtIndex) {
      tsOffset += 5 * INTERVAL_US; // inject a 5-minute data gap at candle gapAtIndex
    }
    const startTime = BASE_TS + i * INTERVAL_US + tsOffset;
    const endTime = startTime + INTERVAL_US;
    const base = 20_000 + Math.sin(i * 0.2) * 500 + i * 3;
    const open = base;
    const close = base * (1 + (i % 2 === 0 ? 0.003 : -0.002));

    candles.push({
      event_id: `cov_c_${i}`,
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
      feature_set_id: `cov_fs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
      source_event_ids: [`cov_c_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'cov_cfg',
      raw_features: { log_return: Math.sin(i * 0.2) * 0.01 },
      normalized_features: {
        log_return: Math.sin(i * 0.2),
        momentum: Math.cos(i * 0.15),
        rolling_volatility: Math.abs(Math.sin(i * 0.1)) + 0.1,
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `pm_${i}`,
        pattern_id: 'pat_cov',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: candles[i - 2].timestamps.event_time,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [candles[i - 2].event_id, candles[i - 1].event_id, candles[i].event_id],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_cov_cfg',
      });
    }
  }

  return { candles, matches, snapshots };
}

function assertPartitionInvariant(
  inputSamples: DatasetSample[],
  direction: 'LONG' | 'SHORT',
  horizon: TargetHorizon,
  res: CoverageResult,
): { C: Set<string>; P: Set<string>; U: Set<string> } {
  const targetSamples = inputSamples.filter(
    (s) => s.direction === direction && s.horizon === horizon,
  );
  const cIds = targetSamples.map((s) => s.candidate_id);
  const C = new Set(cIds);
  expect(C.size).toBe(cIds.length); // unique candidate_ids in input C

  const pLog = res.logistic_predictions.map((p) => p.candidate_id);
  const pRidge = res.ridge_predictions.map((p) => p.candidate_id);
  const P = new Set(pLog);
  const PRidgeSet = new Set(pRidge);

  // No duplicates in P, and logistic/ridge predict exact same candidate set
  expect(P.size).toBe(pLog.length);
  expect(PRidgeSet.size).toBe(pRidge.length);
  expect(P).toEqual(PRidgeSet);

  // No duplicates in U
  const U = new Set(res.unpredicted_candidate_ids);
  expect(U.size).toBe(res.unpredicted_candidate_ids.length);

  // P ∩ U = ∅
  for (const id of P) {
    expect(U.has(id)).toBe(false);
  }

  // C = P ∪ U (no missing, no extra)
  expect(P.size + U.size).toBe(C.size);
  for (const id of C) {
    expect(P.has(id) || U.has(id)).toBe(true);
  }

  // Every id in U has exactly one reason in unpredicted_reasons
  expect(res.unpredicted_reasons).toBeDefined();
  const reasonKeys = new Set(Object.keys(res.unpredicted_reasons));
  expect(reasonKeys).toEqual(U);

  // fold_count & evaluated_fold_count consistency
  expect(res.fold_count).toBe(res.folds.length);
  expect(res.evaluated_fold_count).toBe(
    res.folds.filter((f) => f.status === 'EVALUATED').length,
  );

  return { C, P, U };
}

describe('Phase 5.1 E2 — Prediction Coverage Partition Invariant & Terminal Reasons', () => {
  const engine = new StatisticalEngine();

  it('(a) zero folds with candidates both below AND above first_val_start -> INITIAL_TRAIN_WINDOW & NO_FOLDS', () => {
    // H=5, min_train_candles=40 => first_val_start = 46; val_window=50; total=70 => remaining=24 < 50 => 0 folds!
    // Candidates at indices [2..45] are < 46 (INITIAL_TRAIN_WINDOW); [46..69] are >= 46 (NO_FOLDS).
    const { candles, matches, snapshots } = makeSeries(70);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_a',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 50, min_train_samples: 10 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P, U } = assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(res.fold_count).toBe(0);
    expect(res.evaluated_fold_count).toBe(0);
    expect(P.size).toBe(0);
    expect(U.size).toBe(68); // indices 2..69

    for (let i = 2; i < 46; i++) {
      expect(res.unpredicted_reasons[`mc_pm_${i}_LONG`]).toBe('INITIAL_TRAIN_WINDOW');
    }
    for (let i = 46; i < 70; i++) {
      expect(res.unpredicted_reasons[`mc_pm_${i}_LONG`]).toBe('NO_FOLDS');
    }
  });

  it('(b) dataset exactly one candle short of forming a fold -> 0 folds, exact partition', () => {
    // first_val_start = 40 + 6 = 46, val_window = 30 => need 76 candles for 1 fold; provide 75
    const { candles, matches, snapshots } = makeSeries(75);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_b',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 10 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(res.fold_count).toBe(0);
    expect(res.evaluated_fold_count).toBe(0);
    expect(res.unpredicted_reasons['mc_pm_45_LONG']).toBe('INITIAL_TRAIN_WINDOW');
    expect(res.unpredicted_reasons['mc_pm_46_LONG']).toBe('NO_FOLDS');
    expect(res.unpredicted_reasons['mc_pm_74_LONG']).toBe('NO_FOLDS');
  });

  it('(c) partially SKIPPED folds -> SKIPPED fold candidates get FOLD_SKIPPED, later EVALUATED folds predicted', () => {
    // first_val_start = 56, val_window = 40, total = 176 => 3 folds:
    //   fold 0: train [0..49] -> 48 samples (< 80 => SKIPPED), val [56..95]
    //   fold 1: train [0..89] -> 88 samples (>= 80 => EVALUATED), val [96..135]
    //   fold 2: train [0..129] -> 128 samples (>= 80 => EVALUATED), val [136..175]
    const { candles, matches, snapshots } = makeSeries(176);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_c',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 50, val_window_candles: 40, min_train_samples: 80 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P } = assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(res.fold_count).toBe(3);
    expect(res.evaluated_fold_count).toBe(2);
    expect(P.size).toBe(80); // folds 1 & 2 (40 + 40)

    for (let i = 56; i <= 95; i++) {
      expect(res.unpredicted_reasons[`mc_pm_${i}_LONG`]).toBe('FOLD_SKIPPED');
    }
  });

  it('(d) trailing candidates after last complete fold -> AFTER_LAST_FOLD', () => {
    // first_val_start = 46, val_window = 30, total = 120 => 2 folds: [46..75], [76..105]; trailing [106..119]
    const { candles, matches, snapshots } = makeSeries(120);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_d',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 20 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P } = assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(res.fold_count).toBe(2);
    expect(res.evaluated_fold_count).toBe(2);
    expect(P.size).toBe(60);

    for (let i = 106; i <= 119; i++) {
      expect(res.unpredicted_reasons[`mc_pm_${i}_LONG`]).toBe('AFTER_LAST_FOLD');
    }
  });

  it('(e) all folds EVALUATED with exact boundary alignment -> only INITIAL_TRAIN_WINDOW in U', () => {
    // first_val_start = 46, val_window = 30, total = 106 => 2 exact folds [46..75], [76..105]
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_e',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 20 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P, U } = assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(res.fold_count).toBe(2);
    expect(res.evaluated_fold_count).toBe(2);
    expect(P.size).toBe(60);
    expect(U.size).toBe(44); // indices 2..45
    for (const reason of Object.values(res.unpredicted_reasons)) {
      expect(reason).toBe('INITIAL_TRAIN_WINDOW');
    }
  });

  it('(f) candidate with DATA_GAP in label window (valid features, null label) -> PREDICTED OOS, excluded from metrics', () => {
    // Inject gap at candle 60 => candidates [54..59] have DATA_GAP in label window [i..i+6],
    // while candle 55 is inside fold 0 val [46..75] with 100% valid features!
    const { candles, matches, snapshots } = makeSeries(106, 60);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const gapSample = ds.find(
      (s) => s.candidate_id === 'mc_pm_55_LONG' && s.horizon === 5,
    )!;
    expect(gapSample.exclusion_reason).toBe('DATA_GAP');
    expect(gapSample.binary_meta_label).toBeNull();

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_f',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 20 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P } = assertPartitionInvariant(ds, 'LONG', 5, res);
    expect(P.has('mc_pm_55_LONG')).toBe(true);

    const logGapPred = res.logistic_predictions.find((p) => p.candidate_id === 'mc_pm_55_LONG')!;
    expect(logGapPred.actual_label).toBeNull();
    expect(Number.isFinite(logGapPred.p_meta)).toBe(true);

    const labeledCount = res.logistic_predictions.filter((p) => p.actual_label !== null).length;
    expect(res.classification_metrics.sample_count).toBe(labeledCount);
    expect(res.classification_metrics.sample_count).toBeLessThan(res.logistic_predictions.length);
  });

  it('(g) candidates with invalid features (NaN, missing key, or WARMUP/INVALID_FEATURE exclusion_reason) -> NOT predicted, U with INVALID_FEATURES', () => {
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    // Corrupt 3 val-window samples in fold 0 [46..75] in 3 distinct ways (E3):
    const corrupted = ds.map((s) => {
      if (s.direction !== 'LONG' || s.horizon !== 5) return s;
      if (s.candidate_id === 'mc_pm_50_LONG') {
        return { ...s, features: { ...s.features, log_return: Number.NaN } };
      }
      if (s.candidate_id === 'mc_pm_51_LONG') {
        const missing = { ...s.features };
        delete missing[CANONICAL_FEATURE_NAMES[12]]; // remove 'momentum'
        return { ...s, features: missing };
      }
      if (s.candidate_id === 'mc_pm_52_LONG') {
        return { ...s, exclusion_reason: 'WARMUP' as DatasetSample['exclusion_reason'] };
      }
      if (s.candidate_id === 'mc_pm_53_LONG') {
        return { ...s, features: { ...s.features, rolling_volatility: Number.POSITIVE_INFINITY } };
      }
      return s;
    });

    const res = engine.runExpandingWalkForward({
      samples: corrupted,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_cov_g',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 20 },
      created_at_us: 0,
    }) as unknown as CoverageResult;

    const { P } = assertPartitionInvariant(corrupted, 'LONG', 5, res);
    for (const badId of ['mc_pm_50_LONG', 'mc_pm_51_LONG', 'mc_pm_52_LONG', 'mc_pm_53_LONG']) {
      expect(P.has(badId)).toBe(false);
      expect(res.unpredicted_reasons[badId]).toBe('INVALID_FEATURES');
    }
    expect(P.size).toBe(56); // 60 - 4 invalid-feature samples
  });

  it('rejects duplicate candidate_id within the same (direction, horizon) explicitly (E2 uniqueness contract)', () => {
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);
    const dupTarget = ds.find((s) => s.direction === 'LONG' && s.horizon === 5)!;
    const withDuplicate = [...ds, { ...dupTarget }];

    expect(() =>
      engine.runExpandingWalkForward({
        samples: withDuplicate,
        candles,
        direction: 'LONG',
        horizon: 5,
        dataset_identity: 'ds_cov_dup',
        walkForwardConfig: { max_horizon: 5, min_train_candles: 40, val_window_candles: 30, min_train_samples: 20 },
        created_at_us: 0,
      }),
    ).toThrow(/DUPLICATE_CANDIDATE_ID/);
  });
});
