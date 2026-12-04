import { describe, it, expect } from 'vitest';
import { ModelEvaluator } from '../../services/statistical-engine/src/evaluation/ModelEvaluator.js';
import { ModelLineage } from '../../services/statistical-engine/src/lineage/ModelLineage.js';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';

function makeCandle(idx: number, close: number): CanonicalCandleEvent {
  return {
    event_id: `c-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument: 'BTC/USDT',
    interval: '1m',
    start_time: idx * 60_000_000 - 60_000_000,
    end_time: idx * 60_000_000,
    open: close.toString(),
    high: close.toString(),
    low: close.toString(),
    close: close.toString(),
    volume: '100',
    quote_volume: '100',
    trade_count: 10,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: idx * 60_000_000,
      receive_time: idx * 60_000_000 + 100,
      process_time: idx * 60_000_000 + 200,
    },
  };
}

function makeMatch(idx: number): PatternMatchEvent {
  return {
    match_id: `pm_${idx}`,
    pattern_id: 'pat_1',
    pattern: 'UDU',
    match_start_index: idx - 2,
    match_end_index: idx,
    match_start_timestamp_us: (idx - 2) * 60_000_000,
    match_end_timestamp_us: idx * 60_000_000,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c-${idx - 2}`, `c-${idx - 1}`, `c-${idx}`],
    pattern_library_version: 'v1.0.0',
    config_hash: 'cfg_hash',
  };
}

function makeFeatureSnapshot(idx: number): FeatureVector {
  return {
    feature_vector_id: `fv_${idx}`,
    timestamp_us: idx * 60_000_000,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c-${idx}`],
    raw_features: { log_return: 0.01 },
    normalized_features: { log_return: 1.0, rolling_volatility: 0.5 },
    normalization_statuses: {},
    feature_set_version: 'v1.0.0',
    config_hash: 'cfg_hash',
  };
}

describe('ModelEvaluator — Classification & Regression Metrics', () => {
  it('computes classification metrics correctly (LogLoss, ROC-AUC, PR-AUC, Brier)', () => {
    const preds = [0.9, 0.8, 0.2, 0.1];
    const actuals = [1, 1, 0, 0];

    const metrics = ModelEvaluator.evaluateClassification(preds, actuals);

    expect(metrics.sample_count).toBe(4);
    expect(metrics.positive_rate).toBe(0.5);
    expect(metrics.roc_auc).toBe(1.0); // Perfect discrimination
    expect(metrics.pr_auc).toBe(1.0);
    expect(metrics.log_loss).toBeLessThan(0.3);
    expect(metrics.brier_score).toBeLessThan(0.05);
    expect(metrics.tp).toBe(2);
    expect(metrics.tn).toBe(2);
    expect(metrics.fp).toBe(0);
    expect(metrics.fn).toBe(0);
  });

  it('handles single-class target safely without throwing (roc_auc = null)', () => {
    const preds = [0.8, 0.7, 0.6];
    const actuals = [1, 1, 1]; // Only class 1

    const metrics = ModelEvaluator.evaluateClassification(preds, actuals);

    expect(metrics.sample_count).toBe(3);
    expect(metrics.roc_auc).toBeNull();
    expect(metrics.pr_auc).toBe(1.0);
    expect(isFinite(metrics.log_loss as number)).toBe(true);
  });

  it('computes regression metrics correctly (MAE, RMSE, R^2, Correlation, Sign Agreement)', () => {
    const preds = [1.0, 2.0, 3.0, 4.0];
    const actuals = [1.1, 1.9, 3.1, 3.9];

    const metrics = ModelEvaluator.evaluateRegression(preds, actuals);

    expect(metrics.sample_count).toBe(4);
    expect(metrics.mae).toBeCloseTo(0.1, 4);
    expect(metrics.rmse).toBeCloseTo(0.1, 4);
    expect(metrics.r2).toBeGreaterThan(0.98);
    expect(metrics.correlation).toBeGreaterThan(0.99);
    expect(metrics.sign_agreement).toBe(1.0);
  });

  it('handles empty dataset safely in both evaluators', () => {
    const classMetrics = ModelEvaluator.evaluateClassification([], []);
    expect(classMetrics.sample_count).toBe(0);
    expect(classMetrics.log_loss).toBeNull();

    const regMetrics = ModelEvaluator.evaluateRegression([], []);
    expect(regMetrics.sample_count).toBe(0);
    expect(regMetrics.rmse).toBeNull();
  });
});

describe('ModelLineage — P11 Deterministic Lineage Identity', () => {
  it('computes byte-identical model_id for identical parameters and seed', () => {
    const params = {
      model_type: 'LOGISTIC_META' as const,
      model_version: 'v1.0.0',
      dataset_identity: 'ds_hash_123',
      feature_set_version: 'v1.0.0',
      horizon: 5 as const,
      direction: 'LONG' as const,
      hyperparameters: { lambda: 1.0, learning_rate: 0.1 },
      seed: 42,
      training_sample_count: 100,
    };

    const id1 = ModelLineage.computeModelId(params);
    const id2 = ModelLineage.computeModelId(params);

    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes model_id when seed differs', () => {
    const base = {
      model_type: 'LOGISTIC_META' as const,
      model_version: 'v1.0.0',
      dataset_identity: 'ds_hash_123',
      feature_set_version: 'v1.0.0',
      horizon: 5 as const,
      direction: 'LONG' as const,
      hyperparameters: { lambda: 1.0 },
      training_sample_count: 100,
    };

    const id1 = ModelLineage.computeModelId({ ...base, seed: 42 });
    const id2 = ModelLineage.computeModelId({ ...base, seed: 99 });

    expect(id1).not.toBe(id2);
  });
});

describe('StatisticalEngine — End-to-End Pipeline Fitting & Evaluation', () => {
  it('runs complete pipeline: matches -> candidates -> dataset -> logistic & ridge fitting', () => {
    const engine = new StatisticalEngine();

    // Generate 30 candles
    const candles = Array.from({ length: 30 }, (_, i) => makeCandle(i, 100 + (i % 2 === 0 ? i : -i)));
    const matches = [makeMatch(5), makeMatch(10), makeMatch(15), makeMatch(20)];

    const snapshotsMap = new Map<number, FeatureVector>();
    for (let i = 0; i < 30; i++) {
      snapshotsMap.set(i * 60_000_000, makeFeatureSnapshot(i));
    }

    const dataset = engine.generateDataset(matches, candles, snapshotsMap, [1, 5]);

    // 4 matches * 2 directions (LONG, SHORT) * 2 horizons (1, 5) = 16 samples
    expect(dataset).toHaveLength(16);

    // Fit Logistic on LONG, H=5
    const logRes = engine.fitAndEvaluateLogistic(dataset, 'LONG', 5);
    expect(logRes.predictions.length).toBeGreaterThan(0);
    expect(logRes.lineage.model_type).toBe('LOGISTIC_META');
    expect(logRes.lineage.seed).toBe(42);

    // Fit Ridge on LONG, H=5
    const ridgeRes = engine.fitAndEvaluateRidge(dataset, 'LONG', 5);
    expect(ridgeRes.predictions.length).toBeGreaterThan(0);
    expect(ridgeRes.lineage.model_type).toBe('RIDGE_RETURN');
  });
});
