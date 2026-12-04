/**
 * @quantforge/statistical-engine
 *
 * Phase 5 — System 2: Statistical / ML Meta-Label Filter
 *
 * Exports:
 *  - Types: HypothesisDirection, TargetHorizon, SlippageModelType, ResearchCostConfig,
 *           MetaLabelCandidate, MetaFeatureVector, MetaLabel, DatasetSample, ValidationFold,
 *           LogisticPrediction, RidgePrediction, ClassificationMetrics, RegressionMetrics,
 *           ModelLineageMetadata, StatisticalEngineConfigOptions
 *  - Config: StatisticalEngineConfig (+ defaults)
 *  - Candidates: MetaLabelCandidateBuilder
 *  - Features: MetaFeatureBuilder, CANONICAL_FEATURE_NAMES
 *  - Labels: MetaLabelBuilder
 *  - Cost: ResearchCostModel
 *  - Models: LogisticMetaModel, RidgeReturnModel
 *  - Validation: PurgedWalkForward
 *  - Evaluation: ModelEvaluator
 *  - Lineage: ModelLineage
 *  - Pipeline: StatisticalEngine
 *
 * PHASE BOUNDARY:
 *  This package is System 2 only — a pure statistical evaluation filter.
 *  It contains zero trade recommendations, order execution, position sizing,
 *  risk management, or exchange credentials.
 */

export type {
  HypothesisDirection,
  TargetHorizon,
  SlippageModelType,
  ResearchCostConfig,
  MetaLabelCandidate,
  MetaFeatureVector,
  MetaLabel,
  DatasetSample,
  ValidationFold,
  LogisticPrediction,
  RidgePrediction,
  ClassificationMetrics,
  RegressionMetrics,
  ModelLineageMetadata,
  StatisticalEngineConfigOptions,
} from './types.js';

export {
  StatisticalEngineConfig,
  DEFAULT_FEE_BPS,
  DEFAULT_FIXED_SLIPPAGE_BPS,
  DEFAULT_SUPPORTED_HORIZONS,
  DEFAULT_COST_CONFIG,
} from './config/StatisticalEngineConfig.js';

export { MetaLabelCandidateBuilder } from './candidates/MetaLabelCandidateBuilder.js';
export { MetaFeatureBuilder, CANONICAL_FEATURE_NAMES } from './features/MetaFeatureBuilder.js';
export { MetaLabelBuilder } from './labels/MetaLabelBuilder.js';
export { ResearchCostModel } from './cost/ResearchCostModel.js';
export { LogisticMetaModel } from './models/LogisticMetaModel.js';
export { RidgeReturnModel } from './models/RidgeReturnModel.js';
export { PurgedWalkForward } from './validation/PurgedWalkForward.js';
export { ModelEvaluator } from './evaluation/ModelEvaluator.js';
export { ModelLineage } from './lineage/ModelLineage.js';
export { StatisticalEngine } from './pipeline/StatisticalEngine.js';
