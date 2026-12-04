import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { FeatureVector } from '@quantforge/feature-engine';
import type { PatternMatchEvent } from '@quantforge/pattern-engine';
import type {
  MetaFeatureVector,
  DatasetSample,
  TargetHorizon,
  HypothesisDirection,
  LogisticPrediction,
  RidgePrediction,
  ClassificationMetrics,
  RegressionMetrics,
  ModelLineageMetadata,
} from '../types.js';

import { StatisticalEngineConfig } from '../config/StatisticalEngineConfig.js';
import { MetaLabelCandidateBuilder } from '../candidates/MetaLabelCandidateBuilder.js';
import { MetaFeatureBuilder } from '../features/MetaFeatureBuilder.js';
import { MetaLabelBuilder } from '../labels/MetaLabelBuilder.js';
import { ResearchCostModel } from '../cost/ResearchCostModel.js';
import { LogisticMetaModel } from '../models/LogisticMetaModel.js';
import { RidgeReturnModel } from '../models/RidgeReturnModel.js';
import { PurgedWalkForward } from '../validation/PurgedWalkForward.js';
import { ModelEvaluator } from '../evaluation/ModelEvaluator.js';
import { ModelLineage } from '../lineage/ModelLineage.js';

/**
 * StatisticalEngine — Phase 5 System 2 Pipeline Orchestrator.
 *
 * Pipeline:
 *   PatternMatchEvents + Chronological Candles + FeatureVectors
 *   → MetaLabelCandidateBuilder (LONG & SHORT candidates)
 *   → MetaFeatureBuilder (Canonical ordering + P1 direction encoding)
 *   → MetaLabelBuilder (P2 candle-index offset target indexing i+H)
 *   → PurgedWalkForward Validation (P4 shared-source match_id grouping)
 *   → Model Fitting (Logistic & Ridge)
 *   → Model Evaluation & Lineage
 *
 * PHASE BOUNDARY:
 *  - System 2 is purely a statistical evaluation and ML prediction filter.
 *  - Emits probability / return predictions only. NO BUY/SELL signals, NO order execution.
 */
export class StatisticalEngine {
  readonly config: StatisticalEngineConfig;
  readonly candidateBuilder: MetaLabelCandidateBuilder;
  readonly featureBuilder: MetaFeatureBuilder;
  readonly costModel: ResearchCostModel;
  readonly labelBuilder: MetaLabelBuilder;
  readonly walkForward: PurgedWalkForward;

  constructor(config?: StatisticalEngineConfig) {
    this.config = config ?? new StatisticalEngineConfig();
    this.candidateBuilder = new MetaLabelCandidateBuilder();
    this.featureBuilder = new MetaFeatureBuilder();
    this.costModel = new ResearchCostModel(this.config.cost);
    this.labelBuilder = new MetaLabelBuilder(this.costModel);
    this.walkForward = new PurgedWalkForward();
  }

  /**
   * Generates DatasetSamples for a set of matches and chronological candles/features.
   */
  generateDataset(
    matches: PatternMatchEvent[],
    candles: CanonicalCandleEvent[],
    marketSnapshotsMap: Map<number, FeatureVector>,
    horizons: TargetHorizon[] = [...this.config.supported_horizons],
  ): DatasetSample[] {
    const candidates = this.candidateBuilder.buildCandidateBatch(matches);
    const samples: DatasetSample[] = [];

    for (const cand of candidates) {
      const snapshot = marketSnapshotsMap.get(cand.candidate_timestamp_us);

      if (!snapshot) continue; // Skip if feature vector unavailable

      const featureVec = this.featureBuilder.buildMetaFeatures(cand, snapshot);

      for (const H of horizons) {
        const label = this.labelBuilder.buildLabel(cand, H, candles);
        const sample_id = `ms_${cand.candidate_id}_H${H}`;

        samples.push({
          sample_id,
          candidate_id: cand.candidate_id,
          match_id: cand.match_id,
          pattern_id: cand.pattern_id,
          instrument: cand.instrument,
          interval: cand.interval,
          direction: cand.direction,
          horizon: H,
          timestamp_us: cand.candidate_timestamp_us,
          candidate_candle_index: cand.candidate_candle_index,
          features: featureVec.feature_map,
          binary_meta_label: label.binary_meta_label,
          continuous_target: label.continuous_target,
          is_ml_ready: label.is_valid,
          exclusion_reason: label.is_valid ? null : 'MISSING_TARGET',
        });
      }
    }

    return samples;
  }

  /**
   * Trains and evaluates a LogisticMetaModel on a dataset for a specific direction and horizon.
   */
  fitAndEvaluateLogistic(
    samples: DatasetSample[],
    direction: HypothesisDirection,
    horizon: TargetHorizon,
  ): {
    model: LogisticMetaModel;
    metrics: ClassificationMetrics;
    predictions: LogisticPrediction[];
    lineage: ModelLineageMetadata;
  } {
    // Filter dataset samples for specified direction and horizon
    const validSamples = samples.filter(
      (s) => s.direction === direction && s.horizon === horizon && s.is_ml_ready,
    );

    const N = validSamples.length;
    if (N === 0) {
      throw new Error(`No valid samples for direction ${direction} and horizon H${horizon}.`);
    }

    // P12: Construct feature matrix X according to canonical feature names ordering
    const featureVectors: MetaFeatureVector[] = validSamples.map((s) => ({
      candidate_id: s.candidate_id,
      timestamp_us: s.timestamp_us,
      direction_long: s.direction === 'LONG' ? 1 : 0,
      direction_short: s.direction === 'SHORT' ? 1 : 0,
      pattern_length: (s.features['pattern_length'] as number) ?? 0,
      u_count: (s.features['u_count'] as number) ?? 0,
      d_count: (s.features['d_count'] as number) ?? 0,
      n_count: (s.features['n_count'] as number) ?? 0,
      u_ratio: (s.features['u_ratio'] as number) ?? 0,
      d_ratio: (s.features['d_ratio'] as number) ?? 0,
      n_ratio: (s.features['n_ratio'] as number) ?? 0,
      market_features: s.features,
      feature_map: s.features,
      feature_names: MetaFeatureBuilder.toFeatureMatrix([
        {
          candidate_id: s.candidate_id,
          timestamp_us: s.timestamp_us,
          direction_long: s.direction === 'LONG' ? 1 : 0,
          direction_short: s.direction === 'SHORT' ? 1 : 0,
          pattern_length: 0,
          u_count: 0,
          d_count: 0,
          n_count: 0,
          u_ratio: 0,
          d_ratio: 0,
          n_ratio: 0,
          market_features: s.features,
          feature_map: s.features,
          feature_names: [],
        },
      ])[0] ? [] : [],
    }));

    const X = MetaFeatureBuilder.toFeatureMatrix(featureVectors);
    const y = validSamples.map((s) => s.binary_meta_label as number);

    const model = new LogisticMetaModel(this.config);
    model.fit(X, y);

    const probs = model.predict(X);

    const predictions: LogisticPrediction[] = validSamples.map((s, idx) => ({
      candidate_id: s.candidate_id,
      direction: s.direction,
      horizon: s.horizon,
      timestamp_us: s.timestamp_us,
      p_meta: probs[idx],
      actual_label: s.binary_meta_label,
    }));

    const metrics = ModelEvaluator.evaluateClassification(probs, y);

    const lineage = ModelLineage.buildMetadata(
      {
        model_type: 'LOGISTIC_META',
        model_version: 'v1.0.0',
        dataset_identity: this.config.configHash,
        feature_set_version: 'v1.0.0',
        horizon,
        direction,
        hyperparameters: {
          lambda: this.config.logistic_lambda,
          learning_rate: this.config.logistic_learning_rate,
          max_iterations: this.config.logistic_max_iterations,
        },
        seed: this.config.solver_seed,
        training_sample_count: N,
      },
      Date.now() * 1000,
    );

    return { model, metrics, predictions, lineage };
  }

  /**
   * Trains and evaluates a RidgeReturnModel on a dataset for a specific direction and horizon.
   */
  fitAndEvaluateRidge(
    samples: DatasetSample[],
    direction: HypothesisDirection,
    horizon: TargetHorizon,
  ): {
    model: RidgeReturnModel;
    metrics: RegressionMetrics;
    predictions: RidgePrediction[];
    lineage: ModelLineageMetadata;
  } {
    const validSamples = samples.filter(
      (s) => s.direction === direction && s.horizon === horizon && s.is_ml_ready,
    );

    const N = validSamples.length;
    if (N === 0) {
      throw new Error(`No valid samples for direction ${direction} and horizon H${horizon}.`);
    }

    const featureVectors: MetaFeatureVector[] = validSamples.map((s) => ({
      candidate_id: s.candidate_id,
      timestamp_us: s.timestamp_us,
      direction_long: s.direction === 'LONG' ? 1 : 0,
      direction_short: s.direction === 'SHORT' ? 1 : 0,
      pattern_length: (s.features['pattern_length'] as number) ?? 0,
      u_count: (s.features['u_count'] as number) ?? 0,
      d_count: (s.features['d_count'] as number) ?? 0,
      n_count: (s.features['n_count'] as number) ?? 0,
      u_ratio: (s.features['u_ratio'] as number) ?? 0,
      d_ratio: (s.features['d_ratio'] as number) ?? 0,
      n_ratio: (s.features['n_ratio'] as number) ?? 0,
      market_features: s.features,
      feature_map: s.features,
      feature_names: [],
    }));

    const X = MetaFeatureBuilder.toFeatureMatrix(featureVectors);
    const y = validSamples.map((s) => s.continuous_target as number);

    const model = new RidgeReturnModel(this.config);
    model.fit(X, y);

    const predictedReturns = model.predict(X);

    const predictions: RidgePrediction[] = validSamples.map((s, idx) => ({
      candidate_id: s.candidate_id,
      direction: s.direction,
      horizon: s.horizon,
      timestamp_us: s.timestamp_us,
      predicted_return: predictedReturns[idx],
      actual_return: s.continuous_target,
    }));

    const metrics = ModelEvaluator.evaluateRegression(predictedReturns, y);

    const lineage = ModelLineage.buildMetadata(
      {
        model_type: 'RIDGE_RETURN',
        model_version: 'v1.0.0',
        dataset_identity: this.config.configHash,
        feature_set_version: 'v1.0.0',
        horizon,
        direction,
        hyperparameters: {
          lambda: this.config.ridge_lambda,
        },
        seed: this.config.solver_seed,
        training_sample_count: N,
      },
      Date.now() * 1000,
    );

    return { model, metrics, predictions, lineage };
  }
}
