/**
 * @quantforge/statistical-engine
 *
 * Phase 5 / 5.1 — System 2: Statistical / ML Meta-Label Filter
 *
 * PHASE BOUNDARY:
 *  This package is System 2 only — a pure statistical evaluation filter.
 *  It contains zero trade recommendations, order execution, or exchange credentials.
 */

export type {
  HypothesisDirection,
  TargetHorizon,
  SlippageModelType,
  CostAccountingMode,
  LabelPricingMode,
  MetaDatasetExclusionReason,
  UnpredictedReason,
  EvaluationScope,
  ResearchCostConfig,
  ResolvedResearchCostConfig,
  ExecutableNetReturnResult,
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
  ExpandingWalkForwardConfig,
  ResolvedExpandingWalkForwardConfig,
  SharedFoldScheduleEntry,
  ExpandingFold,
  FoldValidityWindow,
  FoldManifestEntry,
  FoldManifest,
  FoldModelValidityCheckInput,
  FoldValidityFailureReason,
  FoldValidityResult,
  FoldModelValidityVerifier,
  EvaluatedFoldResult,
  ExpandingWalkForwardResult,
} from './types.js';

export {
  StatisticalEngineConfig,
  DEFAULT_FEE_BPS,
  DEFAULT_FIXED_SLIPPAGE_BPS,
  DEFAULT_LATENCY_SLIPPAGE_BPS,
  DEFAULT_COST_MODE,
  DEFAULT_LABEL_MODE,
  DEFAULT_INTERVAL_US,
  DEFAULT_SUPPORTED_HORIZONS,
  DEFAULT_COST_CONFIG,
} from './config/StatisticalEngineConfig.js';

export { MetaLabelCandidateBuilder } from './candidates/MetaLabelCandidateBuilder.js';
export { MetaFeatureBuilder, CANONICAL_FEATURE_NAMES } from './features/MetaFeatureBuilder.js';
export { MetaLabelBuilder } from './labels/MetaLabelBuilder.js';
export type { MetaLabelBuilderOptions } from './labels/MetaLabelBuilder.js';
export {
  ResearchCostModel,
  resolveResearchCostConfig,
  computeExecutableNetReturn,
} from './cost/ResearchCostModel.js';
export { LogisticMetaModel } from './models/LogisticMetaModel.js';
export { RidgeReturnModel } from './models/RidgeReturnModel.js';
export { PurgedWalkForward } from './validation/PurgedWalkForward.js';
export {
  ExpandingWalkForward,
  DEFAULT_MIN_TRAIN_SAMPLES,
  FOLD_SCHEMA_VERSION,
  FEATURE_INVALID_EXCLUSION_REASONS,
  hasValidFeatures,
} from './validation/ExpandingWalkForward.js';
export { ModelEvaluator } from './evaluation/ModelEvaluator.js';
export { ModelLineage, MODEL_ID_SCHEMA_VERSION } from './lineage/ModelLineage.js';
export type { ComputeModelIdParams } from './lineage/ModelLineage.js';
export {
  buildFoldManifest,
  createFoldModelValidityVerifier,
} from './lineage/FoldManifest.js';
export type { BuildFoldManifestParams } from './lineage/FoldManifest.js';
export { StatisticalEngine } from './pipeline/StatisticalEngine.js';
export type { RunExpandingWalkForwardParams } from './pipeline/StatisticalEngine.js';
export {
  canonicalSerialize,
  sha256Canonical,
  compareIdentifier,
} from './utils/CanonicalSerializer.js';
