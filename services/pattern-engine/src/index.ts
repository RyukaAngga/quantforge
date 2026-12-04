/**
 * @quantforge/pattern-engine
 *
 * Phase 4 — System 1 Symbolic Pattern Engine
 *
 * Exports:
 *  - Types: MarketSymbol, SymbolizationStatus, SymbolToken, PatternDefinition,
 *           PatternMatchEvent, PatternEngineConfigOptions
 *  - Config: PatternEngineConfig (+ defaults)
 *  - Symbolizer: PastOnlySymbolizer
 *  - Matcher: KMPMatcher
 *  - Library: PatternLibrary
 *  - Pipeline: PatternEngine
 *
 * PHASE BOUNDARY:
 *  This package is System 1 only — a pure deterministic pattern detector.
 *  It contains zero ML inference, confidence scoring, BUY/SELL signals,
 *  or order execution logic.
 */

export type {
  MarketSymbol,
  SymbolizationStatus,
  SymbolToken,
  PatternDefinition,
  PatternMatchEvent,
  PatternEngineConfigOptions,
} from './types.js';

export {
  PatternEngineConfig,
  DEFAULT_THRESHOLD_MULTIPLIER,
  DEFAULT_VOLATILITY_WINDOW,
  DEFAULT_SYMBOLIZATION_VERSION,
  DEFAULT_PATTERN_LIBRARY_VERSION,
  DEFAULT_PATTERNS,
} from './config/PatternEngineConfig.js';

export { PastOnlySymbolizer } from './symbolizer/PastOnlySymbolizer.js';
export { KMPMatcher } from './matcher/KMPMatcher.js';
export { PatternLibrary } from './library/PatternLibrary.js';
export { PatternEngine } from './pipeline/PatternEngine.js';
