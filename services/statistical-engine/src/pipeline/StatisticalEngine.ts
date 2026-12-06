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
  ExpandingWalkForwardConfig,
  ExpandingWalkForwardResult,
  EvaluatedFoldResult,
  FoldManifestEntry,
} from '../types.js';

import { StatisticalEngineConfig } from '../config/StatisticalEngineConfig.js';
import { MetaLabelCandidateBuilder } from '../candidates/MetaLabelCandidateBuilder.js';
import { MetaFeatureBuilder } from '../features/MetaFeatureBuilder.js';
import { MetaLabelBuilder } from '../labels/MetaLabelBuilder.js';
import { ResearchCostModel } from '../cost/ResearchCostModel.js';
import { LogisticMetaModel } from '../models/LogisticMetaModel.js';
import { RidgeReturnModel } from '../models/RidgeReturnModel.js';
import { PurgedWalkForward } from '../validation/PurgedWalkForward.js';
import { ExpandingWalkForward } from '../validation/ExpandingWalkForward.js';
import { ModelEvaluator } from '../evaluation/ModelEvaluator.js';
import { ModelLineage, MODEL_ID_SCHEMA_VERSION } from '../lineage/ModelLineage.js';
import { buildFoldManifest } from '../lineage/FoldManifest.js';
import { compareIdentifier } from '../utils/CanonicalSerializer.js';

export interface RunExpandingWalkForwardParams {
  readonly samples: readonly DatasetSample[];
  readonly candles: readonly CanonicalCandleEvent[];
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly dataset_identity: string;
  readonly feature_set_version?: string;
  readonly walkForwardConfig?: Partial<ExpandingWalkForwardConfig>;
  readonly created_at_us?: number;
}

/**
 * StatisticalEngine — Phase 5 / 5.1 System 2 Pipeline Orchestrator.
 *
 * Authoritative OOS evaluation entry point: runExpandingWalkForward() (D1, R1).
 * Legacy in-sample methods fitAndEvaluateLogistic / fitAndEvaluateRidge are @deprecated
 * and explicitly tagged with evaluation_scope = 'IN_SAMPLE_LEGACY' (R4, C7).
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
    this.labelBuilder = new MetaLabelBuilder(this.costModel, {
      label_mode: this.config.label_mode,
      interval_us: this.config.interval_us,
    });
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
      if (!snapshot) continue;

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
          exclusion_reason: label.is_valid ? null : (label.exclusion_reason ?? 'MISSING_TARGET'),
        });
      }
    }

    return samples;
  }

  /**
   * D1 / R1: Authoritative One-Way Expanding Walk-Forward Out-of-Sample Evaluation.
   *
   * - Strictly train < val_start - purge (purge = H + 1 under EXECUTABLE_OPEN).
   * - Fixed hyperparameters from StatisticalEngineConfig (no tuning inside final evaluation).
   * - Requires explicit non-empty dataset_identity (never falls back to configHash).
   * - Zero Date.now() calls; created_at_us defaults to 0.
   * - Emits OOS predictions carrying fold_index and model_id; tail candidates without labels
   *   are predicted OOS (actual = null) and excluded from ModelEvaluator metrics.
   */
  runExpandingWalkForward(params: RunExpandingWalkForwardParams): ExpandingWalkForwardResult {
    const {
      samples,
      candles,
      direction,
      horizon,
      dataset_identity,
      feature_set_version = 'v1.0.0',
      walkForwardConfig,
      created_at_us = 0,
    } = params;

    if (typeof dataset_identity !== 'string' || dataset_identity.trim().length === 0) {
      throw new Error(
        'INVALID_DATASET_IDENTITY: explicit non-empty dataset_identity is required for runExpandingWalkForward',
      );
    }
    if (!Number.isSafeInteger(created_at_us) || created_at_us < 0) {
      throw new Error(
        `INVALID_CREATED_AT_US: expected non-negative safe integer (received: ${String(created_at_us)})`,
      );
    }

    const maxSupportedHorizon = Math.max(...this.config.supported_horizons) as TargetHorizon;
    const wf = new ExpandingWalkForward({
      max_horizon: walkForwardConfig?.max_horizon ?? maxSupportedHorizon,
      min_train_candles: walkForwardConfig?.min_train_candles ?? 2880,
      val_window_candles: walkForwardConfig?.val_window_candles ?? 1440,
      min_train_samples: walkForwardConfig?.min_train_samples,
      label_mode: walkForwardConfig?.label_mode ?? this.config.label_mode,
    });

    // Deterministically filter and sort samples for (direction, horizon)
    const filtered = samples
      .filter((s) => s.direction === direction && s.horizon === horizon)
      .sort((a, b) => {
        if (a.candidate_candle_index !== b.candidate_candle_index) {
          return a.candidate_candle_index - b.candidate_candle_index;
        }
        return compareIdentifier(a.candidate_id, b.candidate_id);
      });

    const rawFolds = wf.generateFolds(filtered, candles.length, horizon);
    const firstValStart = wf.getFirstValStartCandleIndex();

    const unpredicted_candidate_ids: string[] = [];
    for (const s of filtered) {
      if (s.candidate_candle_index < firstValStart) {
        unpredicted_candidate_ids.push(s.candidate_id);
      }
    }

    const evaluatedFolds: EvaluatedFoldResult[] = [];
    const manifestEntries: FoldManifestEntry[] = [];
    const logistic_predictions: Array<
      LogisticPrediction & { readonly fold_index: number; readonly model_id: string }
    > = [];
    const ridge_predictions: Array<
      RidgePrediction & { readonly fold_index: number; readonly model_id: string }
    > = [];

    for (const fold of rawFolds) {
      const valStartTs =
        fold.val_start_candle_index < candles.length
          ? candles[fold.val_start_candle_index].timestamps.event_time
          : 0;
      const valEndTs =
        fold.val_end_candle_index < candles.length
          ? candles[fold.val_end_candle_index].timestamps.event_time
          : 0;

      const window = {
        train_start_candle_index: fold.train_start_candle_index,
        train_end_candle_index: fold.train_end_candle_index,
        val_start_candle_index: fold.val_start_candle_index,
        val_end_candle_index: fold.val_end_candle_index,
        val_start_timestamp_us: valStartTs,
        val_end_timestamp_us: valEndTs,
        purge_candles: fold.purge_candles,
      };

      if (fold.status === 'SKIPPED') {
        for (const vIdx of fold.val_indices) {
          unpredicted_candidate_ids.push(filtered[vIdx].candidate_id);
        }

        evaluatedFolds.push({
          ...fold,
          logistic_weights: null,
          ridge_weights: null,
          logistic_lineage: null,
          ridge_lineage: null,
        });

        manifestEntries.push({
          fold_index: fold.fold_index,
          direction,
          horizon,
          status: 'SKIPPED',
          logistic_model_id: null,
          ridge_model_id: null,
          window,
          training_sample_count: fold.train_indices.length,
          val_sample_count: fold.val_indices.length,
        });
        continue;
      }

      const trainSamples = fold.train_indices.map((idx) => filtered[idx]);
      const valSamples = fold.val_indices.map((idx) => filtered[idx]);

      const X_train = this._buildFeatureMatrix(trainSamples);
      const y_bin_train = trainSamples.map((s) => s.binary_meta_label as number);
      const y_cont_train = trainSamples.map((s) => s.continuous_target as number);

      const logisticModel = new LogisticMetaModel(this.config);
      logisticModel.fit(X_train, y_bin_train);

      const ridgeModel = new RidgeReturnModel(this.config);
      ridgeModel.fit(X_train, y_cont_train);

      const logisticLineage = ModelLineage.buildMetadata(
        {
          model_id_schema_version: MODEL_ID_SCHEMA_VERSION,
          model_type: 'LOGISTIC_META',
          model_version: this.config.engine_version,
          dataset_identity,
          feature_set_version,
          horizon,
          direction,
          hyperparameters: {
            lambda: this.config.logistic_lambda,
            learning_rate: this.config.logistic_learning_rate,
            max_iterations: this.config.logistic_max_iterations,
            tolerance: this.config.logistic_tolerance,
          },
          seed: this.config.solver_seed,
          training_sample_count: trainSamples.length,
          fold_index: fold.fold_index,
          train_start_candle_index: fold.train_start_candle_index,
          train_end_candle_index: fold.train_end_candle_index,
          val_start_candle_index: fold.val_start_candle_index,
          val_end_candle_index: fold.val_end_candle_index,
          purge_candles: fold.purge_candles,
          label_mode: wf.labelMode,
          cost_mode: this.config.cost.cost_mode,
        },
        created_at_us,
      );

      const ridgeLineage = ModelLineage.buildMetadata(
        {
          model_id_schema_version: MODEL_ID_SCHEMA_VERSION,
          model_type: 'RIDGE_RETURN',
          model_version: this.config.engine_version,
          dataset_identity,
          feature_set_version,
          horizon,
          direction,
          hyperparameters: {
            lambda: this.config.ridge_lambda,
          },
          seed: this.config.solver_seed,
          training_sample_count: trainSamples.length,
          fold_index: fold.fold_index,
          train_start_candle_index: fold.train_start_candle_index,
          train_end_candle_index: fold.train_end_candle_index,
          val_start_candle_index: fold.val_start_candle_index,
          val_end_candle_index: fold.val_end_candle_index,
          purge_candles: fold.purge_candles,
          label_mode: wf.labelMode,
          cost_mode: this.config.cost.cost_mode,
        },
        created_at_us,
      );

      if (valSamples.length > 0) {
        const X_val = this._buildFeatureMatrix(valSamples);
        const valProbs = logisticModel.predict(X_val);
        const valReturns = ridgeModel.predict(X_val);

        for (let k = 0; k < valSamples.length; k++) {
          const s = valSamples[k];
          logistic_predictions.push({
            candidate_id: s.candidate_id,
            direction: s.direction,
            horizon: s.horizon,
            timestamp_us: s.timestamp_us,
            p_meta: valProbs[k],
            actual_label: s.binary_meta_label,
            fold_index: fold.fold_index,
            model_id: logisticLineage.model_id,
          });
          ridge_predictions.push({
            candidate_id: s.candidate_id,
            direction: s.direction,
            horizon: s.horizon,
            timestamp_us: s.timestamp_us,
            predicted_return: valReturns[k],
            actual_return: s.continuous_target,
            fold_index: fold.fold_index,
            model_id: ridgeLineage.model_id,
          });
        }
      }

      evaluatedFolds.push({
        ...fold,
        logistic_weights: logisticModel.getWeights(),
        ridge_weights: ridgeModel.getWeights(),
        logistic_lineage: logisticLineage,
        ridge_lineage: ridgeLineage,
      });

      manifestEntries.push({
        fold_index: fold.fold_index,
        direction,
        horizon,
        status: 'EVALUATED',
        logistic_model_id: logisticLineage.model_id,
        ridge_model_id: ridgeLineage.model_id,
        window,
        training_sample_count: trainSamples.length,
        val_sample_count: valSamples.length,
      });
    }

    // Track any trailing samples past the last complete fold window as unpredicted
    if (rawFolds.length > 0) {
      const lastValEnd = rawFolds[rawFolds.length - 1].val_end_candle_index;
      for (const s of filtered) {
        if (s.candidate_candle_index > lastValEnd) {
          unpredicted_candidate_ids.push(s.candidate_id);
        }
      }
    }

    // Exclude tail unlabeled predictions (actual === null) from evaluation metrics
    const labeledLogProbs: number[] = [];
    const labeledLogActuals: number[] = [];
    for (const p of logistic_predictions) {
      if (p.actual_label !== null) {
        labeledLogProbs.push(p.p_meta);
        labeledLogActuals.push(p.actual_label);
      }
    }

    const labeledRidgePreds: number[] = [];
    const labeledRidgeActuals: number[] = [];
    for (const p of ridge_predictions) {
      if (p.actual_return !== null) {
        labeledRidgePreds.push(p.predicted_return);
        labeledRidgeActuals.push(p.actual_return);
      }
    }

    const classification_metrics = ModelEvaluator.evaluateClassification(
      labeledLogProbs,
      labeledLogActuals,
    );
    const regression_metrics = ModelEvaluator.evaluateRegression(
      labeledRidgePreds,
      labeledRidgeActuals,
    );

    const manifest = buildFoldManifest({
      dataset_identity,
      feature_set_version,
      engine_config_hash: this.config.configHash,
      label_mode: wf.labelMode,
      cost_mode: this.config.cost.cost_mode,
      direction,
      horizon,
      folds: manifestEntries,
    });

    return {
      evaluation_scope: 'OUT_OF_SAMPLE_WALK_FORWARD',
      direction,
      horizon,
      dataset_identity,
      manifest,
      folds: evaluatedFolds,
      logistic_predictions,
      ridge_predictions,
      unpredicted_candidate_ids,
      classification_metrics,
      regression_metrics,
    };
  }

  /**
   * @deprecated IN-SAMPLE LEGACY ONLY (R4, C7).
   * Fits and predicts on the same matrix X. Retained solely for legacy unit tests
   * and negative-control leakage verification. MUST NOT be used for OOS evaluation or Phase 6 signals.
   */
  fitAndEvaluateLogistic(
    samples: DatasetSample[],
    direction: HypothesisDirection,
    horizon: TargetHorizon,
    dataset_identity = 'LEGACY_UNSPECIFIED_DATASET',
    created_at_us = 0,
  ): {
    evaluation_scope: 'IN_SAMPLE_LEGACY';
    model: LogisticMetaModel;
    metrics: ClassificationMetrics;
    predictions: LogisticPrediction[];
    lineage: ModelLineageMetadata;
  } {
    const validSamples = samples.filter(
      (s) => s.direction === direction && s.horizon === horizon && s.is_ml_ready,
    );

    const N = validSamples.length;
    if (N === 0) {
      throw new Error(`No valid samples for direction ${direction} and horizon H${horizon}.`);
    }

    const X = this._buildFeatureMatrix(validSamples);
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
        model_version: this.config.engine_version,
        dataset_identity,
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
      created_at_us,
    );

    return { evaluation_scope: 'IN_SAMPLE_LEGACY', model, metrics, predictions, lineage };
  }

  /**
   * @deprecated IN-SAMPLE LEGACY ONLY (R4, C7).
   * Fits and predicts on the same matrix X. Retained solely for legacy unit tests
   * and negative-control leakage verification. MUST NOT be used for OOS evaluation or Phase 6 signals.
   */
  fitAndEvaluateRidge(
    samples: DatasetSample[],
    direction: HypothesisDirection,
    horizon: TargetHorizon,
    dataset_identity = 'LEGACY_UNSPECIFIED_DATASET',
    created_at_us = 0,
  ): {
    evaluation_scope: 'IN_SAMPLE_LEGACY';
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

    const X = this._buildFeatureMatrix(validSamples);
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
        model_version: this.config.engine_version,
        dataset_identity,
        feature_set_version: 'v1.0.0',
        horizon,
        direction,
        hyperparameters: {
          lambda: this.config.ridge_lambda,
        },
        seed: this.config.solver_seed,
        training_sample_count: N,
      },
      created_at_us,
    );

    return { evaluation_scope: 'IN_SAMPLE_LEGACY', model, metrics, predictions, lineage };
  }

  private _buildFeatureMatrix(samples: readonly DatasetSample[]): number[][] {
    const featureVectors: MetaFeatureVector[] = samples.map((s) => ({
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

    return MetaFeatureBuilder.toFeatureMatrix(featureVectors);
  }
}
