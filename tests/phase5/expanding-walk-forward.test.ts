import { describe, it, expect } from 'vitest';
import * as PublicPkg from '../../services/statistical-engine/src/index.js';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';
import type { TargetHorizon } from '../../services/statistical-engine/src/types.js';

/**
 * Phase 5.1 — ExpandingWalkForward, FoldManifest, ModelLineage & Public Boundary Tests
 * Covers: D1, R1, R4 (C7), R5, explicit dataset_identity, created_at_us, tail OOS prediction.
 */

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeCandlesMatchesSnapshots(count: number): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  for (let i = 0; i < count; i++) {
    const base = 10_000 + Math.sin(i * 0.25) * 400 + i * 2;
    const open = base;
    const close = base * (1 + (i % 2 === 0 ? 0.004 : -0.003));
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
      open: open.toFixed(4),
      high: (Math.max(open, close) * 1.001).toFixed(4),
      low: (Math.min(open, close) * 0.999).toFixed(4),
      close: close.toFixed(4),
      volume: '100',
      quote_volume: (100 * close).toFixed(2),
      trade_count: 10,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
    });

    snapshots.set(endTime, {
      feature_set_id: `fs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
      source_event_ids: [`c_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'feat_cfg',
      raw_features: { log_return: Math.sin(i * 0.2) * 0.01 },
      normalized_features: {
        log_return: Math.sin(i * 0.2),
        rolling_volatility: Math.abs(Math.cos(i * 0.15)),
        momentum: Math.cos(i * 0.1),
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `pm_${i}`,
        pattern_id: 'pat_1',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: BASE_TS + (i - 2) * INTERVAL_US + INTERVAL_US,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [`c_${i - 2}`, `c_${i - 1}`, `c_${i}`],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_cfg',
      });
    }
  }

  return { candles, matches, snapshots };
}

describe('Phase 5.1 — R4 / C7 Public Export & Evaluation Scope Labeling', () => {
  /**
   * C7 definition of "exposed" for R4:
   *  (a) index.ts MUST NOT export standalone in-sample functions (fitAndEvaluateLogistic / fitAndEvaluateRidge).
   *  (b) Class methods fitAndEvaluateLogistic / fitAndEvaluateRidge remain on StatisticalEngine (@deprecated)
   *      so legacy tests importing via relative path stay untouched, AND their outputs are explicitly labeled
   *      evaluation_scope = 'IN_SAMPLE_LEGACY' with NO fold_index on predictions.
   *  (c) OOS path (runExpandingWalkForward) labels evaluation_scope = 'OUT_OF_SAMPLE_WALK_FORWARD' and every
   *      OOS prediction MUST carry fold_index and model_id.
   */
  it('(a) index.ts does NOT export standalone fitAndEvaluateLogistic or fitAndEvaluateRidge functions', () => {
    const pkg = PublicPkg as Record<string, unknown>;
    expect(pkg['fitAndEvaluateLogistic']).toBeUndefined();
    expect(pkg['fitAndEvaluateRidge']).toBeUndefined();
  });

  it('(b) legacy fitAndEvaluateLogistic / fitAndEvaluateRidge outputs carry evaluation_scope = IN_SAMPLE_LEGACY without fold_index', () => {
    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(60);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const logRes = engine.fitAndEvaluateLogistic(ds, 'LONG', 5) as unknown as {
      evaluation_scope?: string;
      predictions: Array<{ fold_index?: number }>;
    };
    const ridgeRes = engine.fitAndEvaluateRidge(ds, 'LONG', 5) as unknown as {
      evaluation_scope?: string;
      predictions: Array<{ fold_index?: number }>;
    };

    expect(logRes.evaluation_scope).toBe('IN_SAMPLE_LEGACY');
    expect(ridgeRes.evaluation_scope).toBe('IN_SAMPLE_LEGACY');
    expect(logRes.predictions.length).toBeGreaterThan(0);
    expect(ridgeRes.predictions.length).toBeGreaterThan(0);
    for (const p of logRes.predictions) {
      expect(p.fold_index).toBeUndefined();
    }
    for (const p of ridgeRes.predictions) {
      expect(p.fold_index).toBeUndefined();
    }
  });

  it('(c) OOS runExpandingWalkForward output carries evaluation_scope = OUT_OF_SAMPLE_WALK_FORWARD and every prediction has fold_index & model_id', () => {
    const engine = new StatisticalEngine() as unknown as {
      generateDataset: StatisticalEngine['generateDataset'];
      runExpandingWalkForward: (p: Record<string, unknown>) => {
        evaluation_scope: string;
        logistic_predictions: Array<{ fold_index: number; model_id: string }>;
        ridge_predictions: Array<{ fold_index: number; model_id: string }>;
      };
    };
    expect(typeof engine.runExpandingWalkForward).toBe('function');

    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(150);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);
    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_r4_c7_scope_check',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 60, val_window_candles: 40, min_train_samples: 20 },
      created_at_us: 0,
    });

    expect(res.evaluation_scope).toBe('OUT_OF_SAMPLE_WALK_FORWARD');
    expect(res.logistic_predictions.length).toBeGreaterThanOrEqual(40);
    expect(res.ridge_predictions.length).toBeGreaterThanOrEqual(40);
    for (const p of res.logistic_predictions) {
      expect(Number.isSafeInteger(p.fold_index)).toBe(true);
      expect(p.model_id).toMatch(/^[a-f0-9]{64}$/);
    }
    for (const p of res.ridge_predictions) {
      expect(Number.isSafeInteger(p.fold_index)).toBe(true);
      expect(p.model_id).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});

describe('Phase 5.1 — R1 Shared Deterministic Fold Schedule & min_train_samples = 230', () => {
  it('uses one identical val_start/val_end schedule across all horizons {1, 5, 15, 60} and directions, differing ONLY in purge = H + 1', async () => {
    const mod = (await import(
      '../../services/statistical-engine/src/validation/ExpandingWalkForward.js' as string
    )) as {
      DEFAULT_MIN_TRAIN_SAMPLES: number;
      ExpandingWalkForward: new (cfg: Record<string, unknown>) => {
        generateSchedule: (totalCandles: number) => Array<{
          fold_index: number;
          val_start_candle_index: number;
          val_end_candle_index: number;
        }>;
        generateFolds: (
          samples: unknown[],
          totalCandles: number,
          horizon: TargetHorizon,
        ) => Array<{
          fold_index: number;
          train_indices: number[];
          val_indices: number[];
          purged_indices: number[];
          train_start_candle_index: number;
          train_end_candle_index: number;
          val_start_candle_index: number;
          val_end_candle_index: number;
          purge_candles: number;
          status: 'EVALUATED' | 'SKIPPED';
        }>;
      };
    };

    expect(mod.DEFAULT_MIN_TRAIN_SAMPLES).toBe(230); // 10 x 23 canonical features (R1)

    const wf = new mod.ExpandingWalkForward({
      max_horizon: 60,
      min_train_candles: 120,
      val_window_candles: 50,
      min_train_samples: 20,
    });

    // Deterministic fold count formula:
    //   first_val_start = min_train_candles + (max_horizon + 1) = 120 + 61 = 181
    //   num_folds = floor((total_candles - first_val_start) / val_window_candles) = floor(200 / 50) = 4
    const schedule = wf.generateSchedule(381);
    expect(schedule).toHaveLength(4);
    expect(schedule[0].val_start_candle_index).toBe(181);
    expect(schedule[0].val_end_candle_index).toBe(230);
    expect(schedule[3].val_start_candle_index).toBe(331);
    expect(schedule[3].val_end_candle_index).toBe(380);

    const engine = new StatisticalEngine();
    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(381);
    const horizons: TargetHorizon[] = [1, 5, 15, 60];
    const ds = engine.generateDataset(matches, candles, snapshots, horizons);

    const foldsByH = horizons.map((H) =>
      wf.generateFolds(
        ds.filter((s) => s.direction === 'LONG' && s.horizon === H),
        candles.length,
        H,
      ),
    );

    for (let hIdx = 0; hIdx < horizons.length; hIdx++) {
      const H = horizons[hIdx];
      expect(foldsByH[hIdx]).toHaveLength(4);
      for (let f = 0; f < 4; f++) {
        expect(foldsByH[hIdx][f].val_start_candle_index).toBe(schedule[f].val_start_candle_index);
        expect(foldsByH[hIdx][f].val_end_candle_index).toBe(schedule[f].val_end_candle_index);
        expect(foldsByH[hIdx][f].purge_candles).toBe(H + 1);
        expect(foldsByH[hIdx][f].train_end_candle_index).toBe(
          schedule[f].val_start_candle_index - (H + 1) - 1,
        );
      }
    }
  });

  it('marks folds with fewer than min_train_samples (default 230) as SKIPPED with null model IDs and zero OOS predictions', () => {
    const engine = new StatisticalEngine() as unknown as {
      generateDataset: StatisticalEngine['generateDataset'];
      runExpandingWalkForward: (p: Record<string, unknown>) => {
        manifest: {
          folds: Array<{
            fold_index: number;
            status: 'EVALUATED' | 'SKIPPED';
            logistic_model_id: string | null;
            ridge_model_id: string | null;
          }>;
        };
        logistic_predictions: Array<{ fold_index: number }>;
        ridge_predictions: Array<{ fold_index: number }>;
        unpredicted_candidate_ids: string[];
      };
    };

    expect(typeof engine.runExpandingWalkForward).toBe('function');

    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(200);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_small_skip_test',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 60,
        val_window_candles: 40,
      },
      created_at_us: 0,
    });

    expect(res.manifest.folds.length).toBeGreaterThanOrEqual(2);
    for (const f of res.manifest.folds) {
      expect(f.status).toBe('SKIPPED');
      expect(f.logistic_model_id).toBeNull();
      expect(f.ridge_model_id).toBeNull();
    }
    expect(res.logistic_predictions).toHaveLength(0);
    expect(res.ridge_predictions).toHaveLength(0);
    expect(res.unpredicted_candidate_ids.length).toBeGreaterThan(0);
  });

  it('predicts tail val candidates without future label (actual_label = null) while excluding them from metrics', () => {
    const engine = new StatisticalEngine() as unknown as {
      generateDataset: StatisticalEngine['generateDataset'];
      runExpandingWalkForward: (p: Record<string, unknown>) => {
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
        classification_metrics: { sample_count: number };
        regression_metrics: { sample_count: number };
      };
    };

    expect(typeof engine.runExpandingWalkForward).toBe('function');

    // totalCandles = 146, H = 5, first_val_start = 60 + 6 = 66, val_window = 40 =>
    // fold 0: [66..105], fold 1: [106..145]. Tail indices [140..145] have i + 1 + 5 >= 146 => no label!
    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(146);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_tail_oos_test',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 60,
        val_window_candles: 40,
        min_train_samples: 20,
      },
      created_at_us: 0,
    });

    const tailLogPreds = res.logistic_predictions.filter((p) => p.actual_label === null);
    const labeledLogPreds = res.logistic_predictions.filter((p) => p.actual_label !== null);
    expect(tailLogPreds.length).toBeGreaterThan(0);
    expect(labeledLogPreds.length).toBeGreaterThan(0);
    expect(res.classification_metrics.sample_count).toBe(labeledLogPreds.length);

    const tailRidgePreds = res.ridge_predictions.filter((p) => p.actual_return === null);
    const labeledRidgePreds = res.ridge_predictions.filter((p) => p.actual_return !== null);
    expect(tailRidgePreds.length).toBeGreaterThan(0);
    expect(labeledRidgePreds.length).toBeGreaterThan(0);
    expect(res.regression_metrics.sample_count).toBe(labeledRidgePreds.length);

    for (const p of res.logistic_predictions) {
      expect(Number.isSafeInteger(p.fold_index)).toBe(true);
      expect(p.model_id).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});

describe('Phase 5.1 — ModelLineage per Fold, Explicit dataset_identity & FoldManifest Verifier', () => {
  it('requires explicit non-empty dataset_identity and embeds model_id_schema_version + fold_index in model_id', () => {
    const engine = new StatisticalEngine() as unknown as {
      generateDataset: StatisticalEngine['generateDataset'];
      runExpandingWalkForward: (p: Record<string, unknown>) => {
        manifest: {
          dataset_identity: string;
          model_id_schema_version: string;
          fold_manifest_hash: string;
          folds: Array<{
            fold_index: number;
            status: 'EVALUATED' | 'SKIPPED';
            logistic_model_id: string | null;
            ridge_model_id: string | null;
            window: {
              val_start_candle_index: number;
              val_end_candle_index: number;
              val_start_timestamp_us: number;
              val_end_timestamp_us: number;
            };
          }>;
        };
      };
    };

    expect(typeof engine.runExpandingWalkForward).toBe('function');

    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(150);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    expect(() =>
      engine.runExpandingWalkForward({
        samples: ds,
        candles,
        direction: 'LONG',
        horizon: 5,
        dataset_identity: '   ',
        walkForwardConfig: { max_horizon: 5, min_train_candles: 60, val_window_candles: 40, min_train_samples: 20 },
      }),
    ).toThrow();

    const rA = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'dataset_alpha_sha256',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 60, val_window_candles: 40, min_train_samples: 20 },
      created_at_us: 0,
    });
    const rB = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'dataset_beta_sha256',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 60, val_window_candles: 40, min_train_samples: 20 },
      created_at_us: 0,
    });

    expect(rA.manifest.dataset_identity).toBe('dataset_alpha_sha256');
    expect(rA.manifest.model_id_schema_version).toBeTruthy();
    expect(rA.manifest.fold_manifest_hash).not.toBe(rB.manifest.fold_manifest_hash);
    expect(rA.manifest.folds[0].logistic_model_id).not.toBe(rA.manifest.folds[1].logistic_model_id);
    expect(rA.manifest.folds[0].logistic_model_id).not.toBe(rB.manifest.folds[0].logistic_model_id);
  });

  it('verifies signal fold validity via FoldModelValidityVerifier (accepts valid, rejects wrong fold/model/timestamp)', async () => {
    const manifestMod = (await import(
      '../../services/statistical-engine/src/lineage/FoldManifest.js' as string
    )) as {
      createFoldModelValidityVerifier: (manifest: unknown) => {
        verify: (input: {
          direction: 'LONG' | 'SHORT';
          horizon: TargetHorizon;
          decision_candle_index: number;
          decision_timestamp_us: number;
          logistic_model_id: string | null;
          ridge_model_id: string | null;
        }) => { valid: boolean; fold_index: number | null; reason: string | null };
      };
    };

    const engine = new StatisticalEngine() as unknown as {
      generateDataset: StatisticalEngine['generateDataset'];
      runExpandingWalkForward: (p: Record<string, unknown>) => {
        manifest: {
          folds: Array<{
            fold_index: number;
            logistic_model_id: string;
            ridge_model_id: string;
            window: {
              val_start_candle_index: number;
              val_end_candle_index: number;
              val_start_timestamp_us: number;
              val_end_timestamp_us: number;
            };
          }>;
        };
      };
    };

    const { candles, matches, snapshots } = makeCandlesMatchesSnapshots(150);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);
    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_verifier_test',
      walkForwardConfig: { max_horizon: 5, min_train_candles: 60, val_window_candles: 40, min_train_samples: 20 },
      created_at_us: 0,
    });

    const verifier = manifestMod.createFoldModelValidityVerifier(res.manifest);
    const f0 = res.manifest.folds[0];
    const f1 = res.manifest.folds[1];

    const ok = verifier.verify({
      direction: 'LONG',
      horizon: 5,
      decision_candle_index: f0.window.val_start_candle_index,
      decision_timestamp_us: f0.window.val_start_timestamp_us,
      logistic_model_id: f0.logistic_model_id,
      ridge_model_id: f0.ridge_model_id,
    });
    expect(ok).toEqual({ valid: true, fold_index: f0.fold_index, reason: null });

    const wrongModel = verifier.verify({
      direction: 'LONG',
      horizon: 5,
      decision_candle_index: f0.window.val_start_candle_index,
      decision_timestamp_us: f0.window.val_start_timestamp_us,
      logistic_model_id: f1.logistic_model_id,
      ridge_model_id: f1.ridge_model_id,
    });
    expect(wrongModel.valid).toBe(false);
    expect(wrongModel.reason).toBe('MODEL_ID_MISMATCH_FOR_FOLD');

    const noFold = verifier.verify({
      direction: 'LONG',
      horizon: 5,
      decision_candle_index: 10,
      decision_timestamp_us: candles[10].timestamps.event_time,
      logistic_model_id: f0.logistic_model_id,
      ridge_model_id: f0.ridge_model_id,
    });
    expect(noFold.valid).toBe(false);
    expect(noFold.reason).toBe('NO_COVERING_FOLD');
  });
});
