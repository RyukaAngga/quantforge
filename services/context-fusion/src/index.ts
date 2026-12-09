/**
 * QuantForge Phase 8 — @quantforge/context-fusion Public API
 */

export * from './types.js';
export {
  DEFAULT_CONTEXT_FUSION_CONFIG_PAYLOAD,
  createContextFusionConfig,
} from './config/FusionConfig.js';
export {
  isMultiTopicLiveblog,
  classifyWithHeadlineBodyWeighting,
  sanitizeAndClassifyContextBatch,
  type SanitizedClassificationBatch,
} from './intake/ContextItemSanitizer.js';
export {
  classifyContextRegime,
  computeSentimentPriceDivergence,
  extractFusedContextFeatures,
} from './features/ContextFeatureExtractor.js';
export {
  ContextAwareFeatureEngine,
  type ContextFusionBatchInput,
  type ContextFusionBatchOutput,
} from './features/ContextAwareFeatureEngine.js';

// Phase 8 Bagian 2 — Strategy Wrappers, Hybrid Strategies, System 2 ML Bridge, & Ablation Comparator
export {
  ContextGatedStrategyWrapper,
  type ContextGateOptions,
} from './integration/ContextGatedStrategyWrapper.js';
export {
  MacroCatalystBreakoutStrategy,
  SentimentPriceDivergenceStrategy,
  type MacroCatalystBreakoutOptions,
  type SentimentDivergenceStrategyOptions,
} from './integration/ContextNativeStrategies.js';
export {
  SYSTEM2_TECHNICAL_FEATURE_NAMES,
  SYSTEM2_CONTEXT_FEATURE_NAMES,
  runSystem2ContextWalkForwardComparison,
  type System2ContextBridgeInput,
  type System2ArmWalkForwardResult,
  type System2ContextWalkForwardComparison,
} from './integration/System2ContextFeatureBridge.js';
export {
  ContextAblationComparator,
  type StrategyAblationPairResult,
  type HybridStrategyAblationResult,
  type ContextAblationInput,
  type ContextAblationReport,
} from './integration/ContextAblationComparator.js';
