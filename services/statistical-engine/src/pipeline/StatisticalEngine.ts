import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { FeatureVector } from '@quantforge/feature-engine';
import type { PatternMatchEvent } from '@quantforge/pattern-engine';
import type {
  MetaLabelCandidate,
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
  UnpredictedReason,
  GenerateDatasetOptions,
} from '../types.js';

import { StatisticalEngineConfig } from '../config/StatisticalEngineConfig.js';
import { MetaLabelCandidateBuilder } from '../candidates/MetaLabelCandidateBuilder.js';
import { MetaFeatureBuilder, CANONICAL_FEATURE_NAMES } from '../features/MetaFeatureBuilder.js';
import {
  resolveFeatureSet,
  extractStrictActiveFeatures,
  CANONICAL_ALL_V1,
} from '../features/FeatureSetRegistry.js';
import { computeQuantileThreshold } from '../study/CausalQuantileSelector.js';
import { MetaLabelBuilder } from '../labels/MetaLabelBuilder.js';
import { ResearchCostModel } from '../cost/ResearchCostModel.js';
import { LogisticMetaModel } from '../models/LogisticMetaModel.js';
import { RidgeReturnModel } from '../models/RidgeReturnModel.js';
import { PurgedWalkForward } from '../validation/PurgedWalkForward.js';
import { ExpandingWalkForward, hasValidFeatures } from '../validation/ExpandingWalkForward.js';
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
    options?: GenerateDatasetOptions,
  ): DatasetSample[] {
    const candidates = this.candidateBuilder.buildCandidateBatch(matches);
    return this.generateDatasetFromCandidates(
      candidates,
      candles,
      marketSnapshotsMap,
      horizons,
      options,
    );
  }

  /**
   * Generates DatasetSamples directly from pre-built MetaLabelCandidates (supports both System 1
   * pattern candidates and EveryBarCandidateBuilder stride ablation candidates).
   */
  generateDatasetFromCandidates(
    candidates: readonly MetaLabelCandidate[],
    candles: CanonicalCandleEvent[],
    marketSnapshotsMap: Map<number, FeatureVector>,
    horizons: TargetHorizon[] = [...this.config.supported_horizons],
    options?: GenerateDatasetOptions,
  ): DatasetSample[] {
    const featureSetVersion = options?.feature_set_version ?? CANONICAL_ALL_V1;
    const featureSet = resolveFeatureSet(featureSetVersion);
    const useStrict = options?.strict_feature_validity ?? featureSet.strict_normalization_status;

    const samples: DatasetSample[] = [];

    for (const cand of candidates) {
      const snapshot = marketSnapshotsMap.get(cand.candidate_timestamp_us);
      if (!snapshot) continue;

      let featuresMap: Record<string, number>;
      let featValid = true;
      let featInvalidReason: DatasetSample['exclusion_reason'] = null;

      if (!useStrict && featureSet.version === CANONICAL_ALL_V1) {
        const featureVec = this.featureBuilder.buildMetaFeatures(cand, snapshot);
        featuresMap = featureVec.feature_map;
      } else {
        const extracted = extractStrictActiveFeatures(cand, snapshot, featureSet, useStrict);
        featuresMap = extracted.features;
        featValid = extracted.is_valid;
        featInvalidReason = extracted.invalid_reason;
      }

      for (const H of horizons) {
        const label = this.labelBuilder.buildLabel(cand, H, candles);
        const sample_id = `ms_${cand.candidate_id}_H${H}`;

        const isMlReady = featValid && label.is_valid;
        const exclusionReason = !featValid
          ? (featInvalidReason ?? 'INVALID_FEATURE')
          : label.is_valid
            ? null
            : (label.exclusion_reason ?? 'MISSING_TARGET');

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
          features: featuresMap,
          binary_meta_label: label.binary_meta_label,
          continuous_target: label.continuous_target,
          is_ml_ready: isMlReady,
          exclusion_reason: exclusionReason,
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

    const featureSet = resolveFeatureSet(feature_set_version);
    const activeFeatureNames = featureSet.active_features;

    const maxSupportedHorizon = Math.max(...this.config.supported_horizons) as TargetHorizon;
    const wf = new ExpandingWalkForward({
      max_horizon: walkForwardConfig?.max_horizon ?? maxSupportedHorizon,
      min_train_candles: walkForwardConfig?.min_train_candles ?? 2880,
      val_window_candles: walkForwardConfig?.val_window_candles ?? 1440,
      min_train_samples: walkForwardConfig?.min_train_samples,
      label_mode: walkForwardConfig?.label_mode ?? this.config.label_mode,
    });

    // Deterministically filter, enforce unique candidate_id within (direction, horizon) (E2), and sort
    const filtered = samples
      .filter((s) => s.direction === direction && s.horizon === horizon)
      .sort((a, b) => {
        if (a.candidate_candle_index !== b.candidate_candle_index) {
          return a.candidate_candle_index - b.candidate_candle_index;
        }
        return compareIdentifier(a.candidate_id, b.candidate_id);
      });

    const seenCandidateIds = new Set<string>();
    for (const s of filtered) {
      if (seenCandidateIds.has(s.candidate_id)) {
        throw new Error(
          `DUPLICATE_CANDIDATE_ID: duplicate candidate_id "${s.candidate_id}" within (${direction}, H=${horizon})`,
        );
      }
      seenCandidateIds.add(s.candidate_id);
    }

    const rawFolds = wf.generateFolds(filtered, candles.length, horizon, activeFeatureNames);
    const firstValStart = wf.getFirstValStartCandleIndex();
    const lastValEnd =
      rawFolds.length > 0 ? rawFolds[rawFolds.length - 1].val_end_candle_index : -1;

    const unpredictedReasonsMap: Record<string, UnpredictedReason> = {};
    const markUnpredicted = (candidateId: string, reason: UnpredictedReason): void => {
      if (Object.prototype.hasOwnProperty.call(unpredictedReasonsMap, candidateId)) {
        throw new Error(
          `COVERAGE_INVARIANT_VIOLATION: candidate_id "${candidateId}" assigned multiple unpredicted reasons`,
        );
      }
      unpredictedReasonsMap[candidateId] = reason;
    };

    // Priority 1, 2, 3 (E2): candidates outside any generated fold window
    for (const s of filtered) {
      if (s.candidate_candle_index < firstValStart) {
        markUnpredicted(s.candidate_id, 'INITIAL_TRAIN_WINDOW');
      } else if (rawFolds.length === 0) {
        markUnpredicted(s.candidate_id, 'NO_FOLDS');
      } else if (s.candidate_candle_index > lastValEnd) {
        markUnpredicted(s.candidate_id, 'AFTER_LAST_FOLD');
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
        // Priority 4 (E2): candidate in SKIPPED fold val window
        for (const vIdx of fold.val_indices) {
          markUnpredicted(filtered[vIdx].candidate_id, 'FOLD_SKIPPED');
        }

        evaluatedFolds.push({
          ...fold,
          n_predictions: 0,
          n_labeled: 0,
          classification_metrics: this._evaluateClassificationStrict([], []),
          regression_metrics: this._evaluateRegressionStrict([], []),
          logistic_weights: null,
          ridge_weights: null,
          logistic_lineage: null,
          ridge_lineage: null,
          train_p_meta_q90: null,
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

      const X_train = this._buildStrictFeatureMatrix(trainSamples, activeFeatureNames);
      const y_bin_train = trainSamples.map((s) => s.binary_meta_label as number);
      const y_cont_train = trainSamples.map((s) => s.continuous_target as number);

      const logisticModel = new LogisticMetaModel(this.config);
      logisticModel.fit(X_train, y_bin_train);
      const trainLogProbs = logisticModel.predict(X_train);
      const trainPMetaQ90 = computeQuantileThreshold(trainLogProbs, 0.9);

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

      // Priority 5 (E2 / E3): split valSamples into valid-feature vs invalid-feature
      const validValSamples: DatasetSample[] = [];
      for (const s of valSamples) {
        if (!hasValidFeatures(s, activeFeatureNames)) {
          markUnpredicted(s.candidate_id, 'INVALID_FEATURES');
        } else {
          validValSamples.push(s);
        }
      }

      const foldLogProbs: number[] = [];
      const foldLogActuals: number[] = [];
      const foldRidgePreds: number[] = [];
      const foldRidgeActuals: number[] = [];

      if (validValSamples.length > 0) {
        const X_val = this._buildStrictFeatureMatrix(validValSamples, activeFeatureNames);
        const valProbs = logisticModel.predict(X_val);
        const valReturns = ridgeModel.predict(X_val);

        for (let k = 0; k < validValSamples.length; k++) {
          const s = validValSamples[k];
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

          if (s.binary_meta_label !== null) {
            foldLogProbs.push(valProbs[k]);
            foldLogActuals.push(s.binary_meta_label);
          }
          if (s.continuous_target !== null) {
            foldRidgePreds.push(valReturns[k]);
            foldRidgeActuals.push(s.continuous_target);
          }
        }
      }

      // E5: Per-fold metrics computed strictly from this fold's labeled predictions
      const foldClassMetrics = this._evaluateClassificationStrict(foldLogProbs, foldLogActuals);
      const foldRegMetrics = this._evaluateRegressionStrict(foldRidgePreds, foldRidgeActuals);

      evaluatedFolds.push({
        ...fold,
        n_predictions: validValSamples.length,
        n_labeled: foldLogActuals.length,
        classification_metrics: foldClassMetrics,
        regression_metrics: foldRegMetrics,
        logistic_weights: logisticModel.getWeights(),
        ridge_weights: ridgeModel.getWeights(),
        logistic_lineage: logisticLineage,
        ridge_lineage: ridgeLineage,
        train_p_meta_q90: trainPMetaQ90,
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
        val_sample_count: validValSamples.length,
      });
    }

    // Deterministic unpredicted_candidate_ids ordered identically to filtered
    const unpredicted_candidate_ids: string[] = [];
    for (const s of filtered) {
      if (Object.prototype.hasOwnProperty.call(unpredictedReasonsMap, s.candidate_id)) {
        unpredicted_candidate_ids.push(s.candidate_id);
      }
    }

    // E5: Combined metrics computed strictly from ALL combined labeled OOS predictions (NOT averaged per fold)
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

    const classification_metrics = this._evaluateClassificationStrict(
      labeledLogProbs,
      labeledLogActuals,
    );
    const regression_metrics = this._evaluateRegressionStrict(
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
      walk_forward_config: {
        max_horizon: wf.maxHorizon,
        min_train_candles: wf.minTrainCandles,
        val_window_candles: wf.valWindowCandles,
        min_train_samples: wf.minTrainSamples,
        label_mode: wf.labelMode,
      },
      total_candles: candles.length,
      folds: manifestEntries,
    });

    const evaluated_fold_count = evaluatedFolds.filter((f) => f.status === 'EVALUATED').length;

    return {
      evaluation_scope: 'OUT_OF_SAMPLE_WALK_FORWARD',
      direction,
      horizon,
      dataset_identity,
      fold_count: rawFolds.length,
      evaluated_fold_count,
      manifest,
      folds: evaluatedFolds,
      logistic_predictions,
      ridge_predictions,
      unpredicted_candidate_ids,
      unpredicted_reasons: Object.freeze({ ...unpredictedReasonsMap }),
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

  /**
   * E3 / Phase 5.2b: Strict canonical feature matrix construction over activeFeatureNames
   * with ZERO silent 0.0 coercion. Throws INVALID_FEATURE_VALUE if any active feature is missing or non-finite.
   */
  private _buildStrictFeatureMatrix(
    samples: readonly DatasetSample[],
    activeFeatureNames: readonly string[] = CANONICAL_FEATURE_NAMES,
  ): number[][] {
    const P = activeFeatureNames.length;
    const matrix: number[][] = new Array(samples.length);

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (!hasValidFeatures(s, activeFeatureNames)) {
        throw new Error(
          `INVALID_FEATURE_VALUE: sample "${s.candidate_id}" failed hasValidFeatures() predicate`,
        );
      }
      const row = new Array<number>(P);
      for (let j = 0; j < P; j++) {
        const name = activeFeatureNames[j];
        const val = s.features[name];
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          throw new Error(
            `INVALID_FEATURE_VALUE: sample "${s.candidate_id}" feature "${name}" is non-finite (${String(val)})`,
          );
        }
        row[j] = val;
      }
      matrix[i] = row;
    }

    return matrix;
  }

  /**
   * E5: Strict classification metric evaluator.
   *
   * Mathematical null semantics:
   *  - n_labeled === 0: all metrics null (sample_count = 0).
   *  - roc_auc: null iff single-class (pos === 0 || pos === N), otherwise MUST be finite.
   *  - pr_auc: null iff no positives (pos === 0), otherwise MUST be finite.
   *  - log_loss, brier_score, positive_rate: MUST be finite whenever n_labeled > 0.
   * Throws NON_FINITE_METRIC_INPUT / NON_FINITE_METRIC_OUTPUT on numerical failure (no silent null).
   */
  private _evaluateClassificationStrict(
    predictions: number[],
    actuals: number[],
  ): ClassificationMetrics {
    if (predictions.length !== actuals.length) {
      throw new Error(
        `METRIC_LENGTH_MISMATCH: predictions (${predictions.length}) !== actuals (${actuals.length})`,
      );
    }
    const N = predictions.length;
    for (let i = 0; i < N; i++) {
      if (!Number.isFinite(predictions[i]) || !Number.isFinite(actuals[i])) {
        throw new Error(
          `NON_FINITE_METRIC_INPUT: non-finite classification input at index ${i}`,
        );
      }
    }

    const metrics = ModelEvaluator.evaluateClassification(predictions, actuals);
    if (N === 0) {
      return metrics;
    }

    const posCount = actuals.reduce((acc, y) => acc + (y === 1 ? 1 : 0), 0);
    const expectRoc = posCount > 0 && posCount < N;
    const expectPr = posCount > 0;

    const assertFiniteMetric = (name: string, val: number | null): void => {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(
          `NON_FINITE_METRIC_OUTPUT: classification metric "${name}" must be finite (received: ${String(val)})`,
        );
      }
    };

    assertFiniteMetric('log_loss', metrics.log_loss);
    assertFiniteMetric('brier_score', metrics.brier_score);
    assertFiniteMetric('positive_rate', metrics.positive_rate);
    if (expectRoc) assertFiniteMetric('roc_auc', metrics.roc_auc);
    if (expectPr) assertFiniteMetric('pr_auc', metrics.pr_auc);

    return metrics;
  }

  /**
   * E5: Strict regression metric evaluator.
   *
   * Mathematical null semantics:
   *  - n_labeled === 0: all metrics null (sample_count = 0).
   *  - r2: null iff actual variance is zero (sst <= 1e-12), otherwise MUST be finite.
   *  - correlation: null iff actual variance or prediction variance is zero (den <= 1e-12),
   *    otherwise MUST be finite.
   *  - mae, rmse, sign_agreement: MUST be finite whenever n_labeled > 0.
   * Throws NON_FINITE_METRIC_INPUT / NON_FINITE_METRIC_OUTPUT on numerical failure (no silent null).
   */
  private _evaluateRegressionStrict(
    predictions: number[],
    actuals: number[],
  ): RegressionMetrics {
    if (predictions.length !== actuals.length) {
      throw new Error(
        `METRIC_LENGTH_MISMATCH: predictions (${predictions.length}) !== actuals (${actuals.length})`,
      );
    }
    const N = predictions.length;
    for (let i = 0; i < N; i++) {
      if (!Number.isFinite(predictions[i]) || !Number.isFinite(actuals[i])) {
        throw new Error(
          `NON_FINITE_METRIC_INPUT: non-finite regression input at index ${i}`,
        );
      }
    }

    const raw = ModelEvaluator.evaluateRegression(predictions, actuals);
    if (N === 0) {
      return raw;
    }

    const meanY = actuals.reduce((a, b) => a + b, 0) / N;
    const meanYHat = predictions.reduce((a, b) => a + b, 0) / N;
    let sst = 0;
    let denYHat = 0;
    for (let i = 0; i < N; i++) {
      const dy = actuals[i] - meanY;
      const dyHat = predictions[i] - meanYHat;
      sst += dy * dy;
      denYHat += dyHat * dyHat;
    }

    const hasActualVar = sst > 1e-12;
    const hasCorrDen = Math.sqrt(sst * denYHat) > 1e-12;

    const assertFiniteMetric = (name: string, val: number | null): void => {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(
          `NON_FINITE_METRIC_OUTPUT: regression metric "${name}" must be finite (received: ${String(val)})`,
        );
      }
    };

    assertFiniteMetric('mae', raw.mae);
    assertFiniteMetric('rmse', raw.rmse);
    assertFiniteMetric('sign_agreement', raw.sign_agreement);
    if (hasActualVar) assertFiniteMetric('r2', raw.r2);
    if (hasCorrDen) assertFiniteMetric('correlation', raw.correlation);

    return raw;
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
