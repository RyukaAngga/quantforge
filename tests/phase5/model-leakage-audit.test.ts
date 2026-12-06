import { describe, it, expect } from 'vitest';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import type { TargetHorizon } from '../../services/statistical-engine/src/types.js';

/**
 * Phase 5.1 — Model-Level Anti-Leakage Audit Suite (D1, D4, R1, R4, R6, C3)
 *
 * Pre-registered anti-vacuous guards (C3):
 *  - MIN_EVALUATED_FOLDS = 2
 *  - MIN_OOS_PREDS = 40 (for 220-candle audit series)
 *  - Mutated dataset MUST differ from baseline dataset (prices & targets)
 *  - Model predictions MUST be non-constant and non-zero
 */

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;
const MIN_EVALUATED_FOLDS = 2;
const MIN_OOS_PREDS = 40;

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSyntheticSeries(count: number, seed = 101): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const rng = createMulberry32(seed);
  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  let price = 50_000;
  for (let i = 0; i < count; i++) {
    const step = (rng() - 0.5) * 0.012;
    const open = price;
    const close = Math.max(100, open * Math.exp(step));
    const high = Math.max(open, close) * (1 + rng() * 0.002);
    const low = Math.min(open, close) * (1 - rng() * 0.002);
    price = close;

    const startTime = BASE_TS + i * INTERVAL_US;
    const endTime = startTime + INTERVAL_US;

    candles.push({
      event_id: `c_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: startTime,
      end_time: endTime,
      open: open.toFixed(6),
      high: high.toFixed(6),
      low: low.toFixed(6),
      close: close.toFixed(6),
      volume: (100 + rng() * 50).toFixed(4),
      quote_volume: ((100 + rng() * 50) * close).toFixed(4),
      trade_count: 25,
      is_closed: true,
      is_synthetic: true,
      timestamps: {
        event_time: endTime,
        receive_time: endTime + 100,
        process_time: endTime + 200,
      },
    });

    const f1 = (rng() - 0.5) * 2.0;
    const f2 = (rng() - 0.5) * 2.0;
    const f3 = (rng() - 0.5) * 2.0;

    snapshots.set(endTime, {
      feature_set_id: `fs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: {
        event_time: endTime,
        receive_time: endTime + 100,
        process_time: endTime + 200,
      },
      source_event_ids: [`c_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'feat_cfg_hash',
      raw_features: { log_return: step },
      normalized_features: {
        log_return: f1,
        relative_range: f2,
        relative_body: f3,
        relative_upper_wick: f1 * 0.5,
        relative_lower_wick: -f2 * 0.5,
        volume_ratio: f3 * 0.7,
        rolling_volatility: Math.abs(f1),
        momentum: f1 + f2 * 0.3,
        trade_count: f2,
        buy_volume_ratio: f3,
        volume_imbalance: f1 - f3,
        average_trade_size: f2 * 0.4,
        vwap: 0.1,
        vwap_deviation: f3 * 0.2,
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `pm_${i}`,
        pattern_id: 'pat_udu',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: BASE_TS + (i - 2) * INTERVAL_US + INTERVAL_US,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [`c_${i - 2}`, `c_${i - 1}`, `c_${i}`],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_cfg_hash',
      });
    }
  }

  return { candles, matches, snapshots };
}

function mutateFutureScale10x(
  candles: CanonicalCandleEvent[],
  snapshots: Map<number, FeatureVector>,
  cutoffIdx: number,
): {
  candles: CanonicalCandleEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const mutatedCandles = candles.map((c, idx) => {
    if (idx < cutoffIdx) return c;
    const mult = idx % 2 === 0 ? 10.0 : 0.1;
    return {
      ...c,
      open: (parseFloat(c.open) * mult).toFixed(6),
      high: (parseFloat(c.high) * mult).toFixed(6),
      low: (parseFloat(c.low) * mult).toFixed(6),
      close: (parseFloat(c.close) * mult).toFixed(6),
    };
  });

  const mutatedSnapshots = new Map<number, FeatureVector>();
  for (let i = 0; i < candles.length; i++) {
    const ts = candles[i].timestamps.event_time;
    const snap = snapshots.get(ts)!;
    if (i < cutoffIdx) {
      mutatedSnapshots.set(ts, snap);
    } else {
      const scaledNorm: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(snap.normalized_features)) {
        scaledNorm[k] = typeof v === 'number' ? v * 10.0 : v;
      }
      mutatedSnapshots.set(ts, { ...snap, normalized_features: scaledNorm });
    }
  }

  return { candles: mutatedCandles, snapshots: mutatedSnapshots };
}

function mutateFutureRandomReplace(
  candles: CanonicalCandleEvent[],
  snapshots: Map<number, FeatureVector>,
  cutoffIdx: number,
  seed = 99991,
): {
  candles: CanonicalCandleEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const rng = createMulberry32(seed);
  const mutatedCandles = candles.map((c, idx) => {
    if (idx < cutoffIdx) return c;
    const randPrice = 1_000 + rng() * 199_000;
    return {
      ...c,
      open: randPrice.toFixed(6),
      high: (randPrice * 1.05).toFixed(6),
      low: (randPrice * 0.95).toFixed(6),
      close: (randPrice * (0.97 + rng() * 0.06)).toFixed(6),
    };
  });

  const mutatedSnapshots = new Map<number, FeatureVector>();
  for (let i = 0; i < candles.length; i++) {
    const ts = candles[i].timestamps.event_time;
    const snap = snapshots.get(ts)!;
    if (i < cutoffIdx) {
      mutatedSnapshots.set(ts, snap);
    } else {
      const randNorm: Record<string, number | null> = {};
      for (const k of Object.keys(snap.normalized_features)) {
        randNorm[k] = (rng() - 0.5) * 6.0;
      }
      mutatedSnapshots.set(ts, { ...snap, normalized_features: randNorm });
    }
  }

  return { candles: mutatedCandles, snapshots: mutatedSnapshots };
}

function assertNonConstantPredictions(
  logPreds: ReadonlyArray<{ p_meta: number }>,
  ridgePreds: ReadonlyArray<{ predicted_return: number }>,
  minCount: number,
): void {
  expect(logPreds.length).toBeGreaterThanOrEqual(minCount);
  expect(ridgePreds.length).toBeGreaterThanOrEqual(minCount);
  expect(new Set(logPreds.map((p) => p.p_meta)).size).toBeGreaterThan(1);
  expect(new Set(ridgePreds.map((p) => p.predicted_return)).size).toBeGreaterThan(1);
  expect(logPreds.some((p) => Math.abs(p.p_meta) > 1e-12)).toBe(true);
  expect(ridgePreds.some((p) => Math.abs(p.predicted_return) > 1e-12)).toBe(true);
}

// -----------------------------------------------------------------------------
// (d) NEGATIVE CONTROL — Legacy In-Sample Path MUST Fail Leakage Invariance
// -----------------------------------------------------------------------------
describe('Model Leakage Audit — (d) Negative Control on Legacy In-Sample Path', () => {
  it('detects future leakage in legacy fitAndEvaluateLogistic & fitAndEvaluateRidge under 10x future scaling', () => {
    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = buildSyntheticSeries(80, 101);
    const cutoffIdx = 45;
    const targetCandidateId = 'mc_pm_10_LONG';

    const dsBase = engine.generateDataset(matches, candles, snapshots, [5]);
    const logBase = engine.fitAndEvaluateLogistic(dsBase, 'LONG', 5);
    const ridgeBase = engine.fitAndEvaluateRidge(dsBase, 'LONG', 5);

    const { candles: cMut, snapshots: sMut } = mutateFutureScale10x(candles, snapshots, cutoffIdx);
    const dsMut = engine.generateDataset(matches, cMut, sMut, [5]);
    expect(JSON.stringify(dsMut)).not.toBe(JSON.stringify(dsBase));
    expect(cMut[cutoffIdx].open).not.toBe(candles[cutoffIdx].open);

    const logMut = engine.fitAndEvaluateLogistic(dsMut, 'LONG', 5);
    const ridgeMut = engine.fitAndEvaluateRidge(dsMut, 'LONG', 5);

    assertNonConstantPredictions(logBase.predictions, ridgeBase.predictions, 40);

    const pBase = logBase.predictions.find((p) => p.candidate_id === targetCandidateId)!.p_meta;
    const pMut = logMut.predictions.find((p) => p.candidate_id === targetCandidateId)!.p_meta;

    const rBase = ridgeBase.predictions.find((p) => p.candidate_id === targetCandidateId)!.predicted_return;
    const rMut = ridgeMut.predictions.find((p) => p.candidate_id === targetCandidateId)!.predicted_return;

    expect(pMut).not.toBe(pBase);
    expect(rMut).not.toBe(rBase);
  });

  it('detects future leakage in legacy fitAndEvaluateLogistic & fitAndEvaluateRidge under deterministic random future replacement', () => {
    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = buildSyntheticSeries(80, 202);
    const cutoffIdx = 45;
    const targetCandidateId = 'mc_pm_12_LONG';

    const dsBase = engine.generateDataset(matches, candles, snapshots, [5]);
    const logBase = engine.fitAndEvaluateLogistic(dsBase, 'LONG', 5);
    const ridgeBase = engine.fitAndEvaluateRidge(dsBase, 'LONG', 5);

    const { candles: cMut, snapshots: sMut } = mutateFutureRandomReplace(
      candles,
      snapshots,
      cutoffIdx,
      77777,
    );
    const dsMut = engine.generateDataset(matches, cMut, sMut, [5]);
    expect(JSON.stringify(dsMut)).not.toBe(JSON.stringify(dsBase));
    expect(cMut[cutoffIdx].open).not.toBe(candles[cutoffIdx].open);

    const logMut = engine.fitAndEvaluateLogistic(dsMut, 'LONG', 5);
    const ridgeMut = engine.fitAndEvaluateRidge(dsMut, 'LONG', 5);

    assertNonConstantPredictions(logBase.predictions, ridgeBase.predictions, 40);

    const pBase = logBase.predictions.find((p) => p.candidate_id === targetCandidateId)!.p_meta;
    const pMut = logMut.predictions.find((p) => p.candidate_id === targetCandidateId)!.p_meta;

    const rBase = ridgeBase.predictions.find((p) => p.candidate_id === targetCandidateId)!.predicted_return;
    const rMut = ridgeMut.predictions.find((p) => p.candidate_id === targetCandidateId)!.predicted_return;

    expect(pMut).not.toBe(pBase);
    expect(rMut).not.toBe(rBase);
  });
});

// -----------------------------------------------------------------------------
// (a), (b), (c) TARGET PHASE 5.1 OOS MODEL-LEVEL ANTI-LEAKAGE TESTS
// -----------------------------------------------------------------------------
describe('Model Leakage Audit — Phase 5.1 Expanding Walk-Forward OOS (a, b, c)', () => {
  const DATASET_ID = 'ds_leakage_audit_btc_usdt_1m';

  function callRunExpandingWalkForward(
    engine: StatisticalEngine,
    params: {
      samples: unknown[];
      candles: CanonicalCandleEvent[];
      direction: 'LONG' | 'SHORT';
      horizon: TargetHorizon;
      dataset_identity: string;
      walkForwardConfig: {
        max_horizon: TargetHorizon;
        min_train_candles: number;
        val_window_candles: number;
        min_train_samples: number;
      };
      created_at_us?: number;
    },
  ): {
    evaluation_scope: string;
    manifest: {
      folds: Array<{
        fold_index: number;
        status: 'EVALUATED' | 'SKIPPED';
        logistic_model_id: string | null;
        ridge_model_id: string | null;
        window: {
          train_start_candle_index: number;
          train_end_candle_index: number;
          val_start_candle_index: number;
          val_end_candle_index: number;
          purge_candles: number;
        };
      }>;
      fold_manifest_hash: string;
    };
    folds: Array<{
      fold_index: number;
      train_indices: number[];
      val_indices: number[];
      purged_indices: number[];
      status: 'EVALUATED' | 'SKIPPED';
      logistic_weights: { beta0: number; beta: number[] } | null;
      ridge_weights: { beta0: number; beta: number[] } | null;
    }>;
    logistic_predictions: Array<{
      candidate_id: string;
      p_meta: number;
      fold_index: number;
      model_id: string;
    }>;
    ridge_predictions: Array<{
      candidate_id: string;
      predicted_return: number;
      fold_index: number;
      model_id: string;
    }>;
  } {
    const fn = (engine as unknown as Record<string, unknown>)['runExpandingWalkForward'];
    if (typeof fn !== 'function') {
      throw new Error(
        'NOT_IMPLEMENTED: StatisticalEngine.runExpandingWalkForward() is required by Phase 5.1 (D1/R1)',
      );
    }
    return (fn as (arg: unknown) => never).call(engine, params);
  }

  it('(a) enforces strict train < val_start - purge and i_train + 1 + H < val_start for all H in {1, 5, 15, 60}', () => {
    const engine = new StatisticalEngine();
    const horizons: TargetHorizon[] = [1, 5, 15, 60];
    const { candles, matches, snapshots } = buildSyntheticSeries(360, 303);
    const samples = engine.generateDataset(matches, candles, snapshots, horizons);

    for (const H of horizons) {
      const res = callRunExpandingWalkForward(engine, {
        samples,
        candles,
        direction: 'LONG',
        horizon: H,
        dataset_identity: DATASET_ID,
        walkForwardConfig: {
          max_horizon: 60,
          min_train_candles: 100,
          val_window_candles: 40,
          min_train_samples: 20,
        },
        created_at_us: 0,
      });

      const evaluatedFolds = res.folds.filter((f) => f.status === 'EVALUATED');
      expect(evaluatedFolds.length).toBeGreaterThanOrEqual(MIN_EVALUATED_FOLDS);
      assertNonConstantPredictions(res.logistic_predictions, res.ridge_predictions, MIN_OOS_PREDS);

      const filtered = samples.filter((s) => s.direction === 'LONG' && s.horizon === H);

      for (const fold of evaluatedFolds) {
        const entry = res.manifest.folds.find((m) => m.fold_index === fold.fold_index)!;
        const expectedPurge = H + 1;
        expect(entry.window.purge_candles).toBe(expectedPurge);

        const trainSet = new Set(fold.train_indices);
        for (const vIdx of fold.val_indices) {
          expect(trainSet.has(vIdx)).toBe(false);
        }

        for (const tIdx of fold.train_indices) {
          const cIdx = filtered[tIdx].candidate_candle_index;
          expect(cIdx).toBeLessThan(entry.window.val_start_candle_index - expectedPurge);
          expect(cIdx + 1 + H).toBeLessThan(entry.window.val_start_candle_index);
        }
      }
    }
  });

  it('(b-1) keeps fold weights and OOS prediction for sample t bit-identical under 10x future scaling', () => {
    const engine = new StatisticalEngine();
    const H: TargetHorizon = 5;
    const { candles, matches, snapshots } = buildSyntheticSeries(220, 404);
    const dsBase = engine.generateDataset(matches, candles, snapshots, [H]);

    const wfConfig = {
      max_horizon: 5 as TargetHorizon,
      min_train_candles: 60,
      val_window_candles: 30,
      min_train_samples: 20,
    };

    const resBase = callRunExpandingWalkForward(engine, {
      samples: dsBase,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 0,
    });

    const evaluatedBase = resBase.folds.filter((f) => f.status === 'EVALUATED');
    expect(evaluatedBase.length).toBeGreaterThanOrEqual(MIN_EVALUATED_FOLDS);
    assertNonConstantPredictions(resBase.logistic_predictions, resBase.ridge_predictions, MIN_OOS_PREDS);

    const fold0 = evaluatedBase[0];
    const entry0 = resBase.manifest.folds.find((m) => m.fold_index === fold0.fold_index)!;
    const tCandle = entry0.window.val_start_candle_index + 5;
    const targetCandidateId = `mc_pm_${tCandle}_LONG`;

    const { candles: cMut, snapshots: sMut } = mutateFutureScale10x(candles, snapshots, tCandle + 1);
    const dsMut = engine.generateDataset(matches, cMut, sMut, [H]);

    // C3: Prove mutated dataset differs substantially from baseline
    expect(JSON.stringify(dsMut)).not.toBe(JSON.stringify(dsBase));
    expect(cMut[tCandle + 1].open).not.toBe(candles[tCandle + 1].open);
    const diffTargetCount = dsBase.filter(
      (s, idx) => s.continuous_target !== dsMut[idx].continuous_target,
    ).length;
    expect(diffTargetCount).toBeGreaterThan(0);

    const resMut = callRunExpandingWalkForward(engine, {
      samples: dsMut,
      candles: cMut,
      direction: 'LONG',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 0,
    });

    const fold0Mut = resMut.folds.find((f) => f.fold_index === fold0.fold_index)!;
    expect(fold0Mut.logistic_weights).toEqual(fold0.logistic_weights);
    expect(fold0Mut.ridge_weights).toEqual(fold0.ridge_weights);

    const logBasePred = resBase.logistic_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    const logMutPred = resMut.logistic_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    expect(logMutPred.p_meta).toBe(logBasePred.p_meta);

    const ridgeBasePred = resBase.ridge_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    const ridgeMutPred = resMut.ridge_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    expect(ridgeMutPred.predicted_return).toBe(ridgeBasePred.predicted_return);
  });

  it('(b-2) keeps fold weights and OOS prediction for sample t bit-identical under deterministic random future replacement', () => {
    const engine = new StatisticalEngine();
    const H: TargetHorizon = 5;
    const { candles, matches, snapshots } = buildSyntheticSeries(220, 505);
    const dsBase = engine.generateDataset(matches, candles, snapshots, [H]);

    const wfConfig = {
      max_horizon: 5 as TargetHorizon,
      min_train_candles: 60,
      val_window_candles: 30,
      min_train_samples: 20,
    };

    const resBase = callRunExpandingWalkForward(engine, {
      samples: dsBase,
      candles,
      direction: 'SHORT',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 0,
    });

    const evaluatedBase = resBase.folds.filter((f) => f.status === 'EVALUATED');
    expect(evaluatedBase.length).toBeGreaterThanOrEqual(MIN_EVALUATED_FOLDS);
    assertNonConstantPredictions(resBase.logistic_predictions, resBase.ridge_predictions, MIN_OOS_PREDS);

    const fold0 = evaluatedBase[0];
    const entry0 = resBase.manifest.folds.find((m) => m.fold_index === fold0.fold_index)!;
    const tCandle = entry0.window.val_start_candle_index + 3;
    const targetCandidateId = `mc_pm_${tCandle}_SHORT`;

    const { candles: cMut, snapshots: sMut } = mutateFutureRandomReplace(
      candles,
      snapshots,
      tCandle + 1,
      88888,
    );
    const dsMut = engine.generateDataset(matches, cMut, sMut, [H]);

    // C3: Prove mutated dataset differs substantially from baseline
    expect(JSON.stringify(dsMut)).not.toBe(JSON.stringify(dsBase));
    expect(cMut[tCandle + 1].open).not.toBe(candles[tCandle + 1].open);
    const diffTargetCount = dsBase.filter(
      (s, idx) => s.continuous_target !== dsMut[idx].continuous_target,
    ).length;
    expect(diffTargetCount).toBeGreaterThan(0);

    const resMut = callRunExpandingWalkForward(engine, {
      samples: dsMut,
      candles: cMut,
      direction: 'SHORT',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 0,
    });

    const fold0Mut = resMut.folds.find((f) => f.fold_index === fold0.fold_index)!;
    expect(fold0Mut.logistic_weights).toEqual(fold0.logistic_weights);
    expect(fold0Mut.ridge_weights).toEqual(fold0.ridge_weights);

    const logBasePred = resBase.logistic_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    const logMutPred = resMut.logistic_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    expect(logMutPred.p_meta).toBe(logBasePred.p_meta);

    const ridgeBasePred = resBase.ridge_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    const ridgeMutPred = resMut.ridge_predictions.find((p) => p.candidate_id === targetCandidateId)!;
    expect(ridgeMutPred.predicted_return).toBe(ridgeBasePred.predicted_return);
  });

  it('(c) produces 100% byte-identical FoldManifest, model weights, and OOS predictions on deterministic replay', () => {
    const engine1 = new StatisticalEngine();
    const engine2 = new StatisticalEngine();
    const H: TargetHorizon = 5;
    const { candles, matches, snapshots } = buildSyntheticSeries(220, 606);
    const ds = engine1.generateDataset(matches, candles, snapshots, [H]);

    const wfConfig = {
      max_horizon: 5 as TargetHorizon,
      min_train_candles: 60,
      val_window_candles: 30,
      min_train_samples: 20,
    };

    const r1 = callRunExpandingWalkForward(engine1, {
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 111_000,
    });

    const r2 = callRunExpandingWalkForward(engine2, {
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: DATASET_ID,
      walkForwardConfig: wfConfig,
      created_at_us: 999_000,
    });

    expect(r1.folds.filter((f) => f.status === 'EVALUATED').length).toBeGreaterThanOrEqual(
      MIN_EVALUATED_FOLDS,
    );
    assertNonConstantPredictions(r1.logistic_predictions, r1.ridge_predictions, MIN_OOS_PREDS);

    expect(r1.manifest.fold_manifest_hash).toBe(r2.manifest.fold_manifest_hash);
    expect(JSON.stringify(r1.manifest)).toBe(JSON.stringify(r2.manifest));
    expect(JSON.stringify(r1.logistic_predictions)).toBe(JSON.stringify(r2.logistic_predictions));
    expect(JSON.stringify(r1.ridge_predictions)).toBe(JSON.stringify(r2.ridge_predictions));
  });
});
