/**
 * QuantForge Phase 7 — @quantforge/context-intelligence Public API
 */

export * from './types.js';
export {
  SourceReliabilityRegistry,
  normalizeSourceKey,
} from './sources/SourceReliabilityRegistry.js';
export {
  PHRASE_RULES,
  POLICY_LEADER_PATTERNS,
  ASSET_KEYWORD_GROUPS,
  NEGATION_TOKENS,
  INTENSIFIER_TOKENS,
} from './nlp/FinancialLexicon.js';
export {
  DeterministicContextClassifier,
  tokenizeText,
} from './nlp/DeterministicContextClassifier.js';
export {
  civilToUnixDays,
  buildUtcMicroseconds,
  parseUtcTimestampToUs,
} from './intake/UtcTimestampParser.js';
export {
  parseJsonlContextArchive,
  parseEconomicCalendarCsv,
  parseRssAtomXml,
  type LocalAdapterOptions,
} from './intake/LocalContextAdapters.js';

// Phase 7 Bagian 2 — Config, Deduplication, Causal Index, & Exponential-Decay Context Engine
export {
  DEFAULT_CONTEXT_ENGINE_CONFIG_PAYLOAD,
  createContextEngineConfig,
} from './engine/ContextConfig.js';
export {
  deduplicateNarratives,
  extractHeadlineSignatureTokens,
  computeJaccardSimilarity,
  type DeduplicatedNarrativeCluster,
} from './engine/NarrativeDeduplicator.js';
export { CausalContextIndex } from './engine/CausalContextIndex.js';
export {
  ContextIntelligenceEngine,
  computeExponentialDecay,
  resolveHalfLifeUs,
} from './engine/MarketContextAggregator.js';
