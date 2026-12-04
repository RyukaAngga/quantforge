/**
 * QuantForge Phase 4 — System 1 Symbolic Pattern Engine
 * Type Definitions
 *
 * Frozen contract: phase_4_contract_reconciliation.md
 *
 * PHASE BOUNDARY:
 *  - System 1 is a PURE deterministic pattern detector.
 *  - No ML inference, no confidence scoring, no BUY/SELL signals, no order execution.
 *  - No imports from Phase 5+ packages (ML engine, signal engine, execution engine).
 */

/**
 * Ternary market symbol alphabet.
 * U = Up   : r_t > +τ_t
 * D = Down : r_t < -τ_t
 * N = Neutral : |r_t| ≤ τ_t
 */
export type MarketSymbol = 'U' | 'D' | 'N';

/**
 * Status of the symbolization attempt for a given bar.
 * - SYMBOLIZED         : Valid U/D/N assignment produced.
 * - INSUFFICIENT_HISTORY : t < K+1; fewer than K past returns available for σ_past.
 * - INVALID_INPUT      : Price or return is non-positive, NaN, or undefined.
 */
export type SymbolizationStatus = 'SYMBOLIZED' | 'INSUFFICIENT_HISTORY' | 'INVALID_INPUT';

/**
 * A single bar's symbolization result, carrying full lineage.
 *
 * LEAKAGE INVARIANT:
 *  - threshold_past uses ONLY r_{t-1}, …, r_{t-K}. r_t is excluded.
 *  - symbol is null for INSUFFICIENT_HISTORY and INVALID_INPUT.
 *  - A null symbol MUST break the contiguous KMP sequence.
 */
export interface SymbolToken {
  /** The discrete symbol, or null when status is not SYMBOLIZED. */
  symbol: MarketSymbol | null;
  status: SymbolizationStatus;
  /** Candle event_time in UTC microseconds (finalized candle end_time). */
  timestamp_us: number;
  /** Close price as float64 (parsed from canonical exact decimal string). */
  price_close: number;
  /** Log return r_t = ln(P_close,t / P_close,t-1), null if unavailable. */
  log_return: number | null;
  /**
   * Past-only volatility threshold τ_t = k * σ_past_(t,K).
   * null when INSUFFICIENT_HISTORY or INVALID_INPUT.
   */
  threshold_past: number | null;
  /** Standardized instrument pair (e.g. 'BTC/USDT'). */
  instrument: string;
  /** Timeframe interval (e.g. '1m'). */
  interval: string;
  /** Ordered string array of source candle event_ids contributing to this token. */
  source_event_ids: string[];
}

/**
 * A registered deterministic pattern definition.
 * Pattern IDs are SHA-256 hashes of (pattern_string || pattern_version || config_hash).
 * They are NEVER randomly generated and NEVER include wall-clock timestamps.
 */
export interface PatternDefinition {
  /** Deterministic SHA-256 hash: SHA-256(pattern || '|' || pattern_version || '|' || config_hash) */
  pattern_id: string;
  /** Symbol string (e.g. 'UDU', 'UUD', 'DNN'). Only U, D, N characters allowed. */
  pattern: string;
  /** Length of the pattern (= pattern.length). */
  length: number;
  /** Semantic version of this pattern definition (e.g. 'v1'). */
  pattern_version: string;
  /** SHA-256 of the PatternEngine configuration used to compute this ID. */
  config_hash: string;
}

/**
 * A deterministic pattern match event with full data lineage.
 *
 * IDENTITY CONTRACT:
 *  match_id = pm_${pattern_id}_${instrument}_${interval}_${match_start_timestamp_us}
 *  This scoping prevents collisions across instruments, intervals, and timestamps.
 *
 * LINEAGE CONTRACT:
 *  source_event_ids is an ORDERED string[] of candle event_ids for bars
 *  [match_start_index .. match_end_index] inclusive. MUST NOT be concatenated.
 *
 * PHASE BOUNDARY:
 *  This event carries NO win-rate, NO predictive probability, NO BUY/SELL label.
 */
export interface PatternMatchEvent {
  /**
   * Deterministic match identity.
   * Format: `pm_${pattern_id}_${instrument}_${interval}_${match_start_timestamp_us}`
   */
  match_id: string;
  /** Pattern identity hash. */
  pattern_id: string;
  /** The symbol string that was matched (e.g. 'UDU'). */
  pattern: string;
  /** 0-based index in the SymbolToken[] sequence where the match starts. */
  match_start_index: number;
  /** 0-based index in the SymbolToken[] sequence where the match ends (inclusive). */
  match_end_index: number;
  /** timestamp_us of the first matching SymbolToken. */
  match_start_timestamp_us: number;
  /** timestamp_us of the last matching SymbolToken. */
  match_end_timestamp_us: number;
  /** Standardized instrument pair (e.g. 'BTC/USDT'). */
  instrument: string;
  /** Timeframe interval (e.g. '1m'). */
  interval: string;
  /**
   * Ordered string[] of source candle event_ids for the matched range.
   * Index 0 = match_start_index candle, last = match_end_index candle.
   * MUST NOT be concatenated into a single string.
   */
  source_event_ids: string[];
  /** Semantic version of the pattern library used. */
  pattern_library_version: string;
  /** SHA-256 of the PatternEngine configuration that produced this match. */
  config_hash: string;
}

/**
 * Configuration options for the PatternEngine.
 * All fields are optional; frozen defaults are applied if omitted.
 */
export interface PatternEngineConfigOptions {
  /** Semantic version for symbolization algorithm (default: 'v1.0.0'). */
  symbolization_version?: string;
  /** Semantic version for the pattern library (default: 'v1.0.0'). */
  pattern_library_version?: string;
  /**
   * Threshold multiplier k (default: 0.5).
   * τ_t = k * σ_past_(t,K)
   */
  threshold_multiplier?: number;
  /**
   * Past-only volatility window K (default: 20).
   * Uses r_{t-1}, r_{t-2}, …, r_{t-K}. Current r_t is EXCLUDED.
   */
  volatility_window?: number;
  /**
   * Explicit list of pattern strings to register in the pattern library.
   * MUST be explicitly configured. Pattern discovery from data is PROHIBITED.
   * e.g. ['UDU', 'UUD', 'DNN', 'UNU']
   */
  patterns?: string[];
}
