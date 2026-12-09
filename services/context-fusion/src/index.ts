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
