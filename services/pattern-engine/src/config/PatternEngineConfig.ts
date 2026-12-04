import { createHash } from 'node:crypto';
import type { PatternEngineConfigOptions, PatternDefinition } from '../types.js';

/**
 * Frozen defaults for the PatternEngine.
 *
 * k   = 0.5  (threshold multiplier: τ_t = k * σ_past_(t,K))
 * K   = 20   (past-only volatility window)
 */
export const DEFAULT_THRESHOLD_MULTIPLIER = 0.5 as const;
export const DEFAULT_VOLATILITY_WINDOW = 20 as const;
export const DEFAULT_SYMBOLIZATION_VERSION = 'v1.0.0' as const;
export const DEFAULT_PATTERN_LIBRARY_VERSION = 'v1.0.0' as const;
export const DEFAULT_PATTERNS: readonly string[] = ['UDU', 'UUD', 'DNN', 'UNU'] as const;

/** Characters allowed in a pattern string. */
const VALID_PATTERN_CHARS = new Set(['U', 'D', 'N']);

/**
 * Validates that a pattern string contains only U, D, N characters and has length ≥ 1.
 */
function validatePatternString(pattern: string): void {
  if (pattern.length === 0) {
    throw new Error(`Pattern string must not be empty.`);
  }
  for (const ch of pattern) {
    if (!VALID_PATTERN_CHARS.has(ch)) {
      throw new Error(
        `Invalid character '${ch}' in pattern '${pattern}'. Only U, D, N are allowed.`,
      );
    }
  }
}

/**
 * Deterministic SHA-256 hash of a plain object (keys sorted for canonical order).
 */
function sha256Canonical(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  const ordered: Record<string, unknown> = {};
  for (const k of keys) {
    ordered[k] = obj[k];
  }
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

/**
 * PatternEngineConfig — versioned, deterministic configuration for System 1.
 *
 * CONTRACT:
 *  - All hashes are computed from content only (no wall-clock, no random UUIDs).
 *  - Pattern library is STRICTLY configuration-driven; data mining is PROHIBITED.
 *  - Identical inputs always produce byte-identical pattern_ids and config_hash.
 */
export class PatternEngineConfig {
  readonly symbolization_version: string;
  readonly pattern_library_version: string;
  readonly threshold_multiplier: number;
  readonly volatility_window: number;
  readonly patterns: readonly string[];

  private _configHash?: string;

  constructor(options?: PatternEngineConfigOptions) {
    this.symbolization_version =
      options?.symbolization_version ?? DEFAULT_SYMBOLIZATION_VERSION;
    this.pattern_library_version =
      options?.pattern_library_version ?? DEFAULT_PATTERN_LIBRARY_VERSION;
    this.threshold_multiplier =
      options?.threshold_multiplier ?? DEFAULT_THRESHOLD_MULTIPLIER;
    this.volatility_window =
      options?.volatility_window ?? DEFAULT_VOLATILITY_WINDOW;

    // Pattern library MUST be explicitly configured; no data mining.
    const rawPatterns = options?.patterns ?? [...DEFAULT_PATTERNS];
    for (const p of rawPatterns) {
      validatePatternString(p);
    }
    // Deduplicate and freeze; sort for determinism.
    this.patterns = [...new Set(rawPatterns)].sort();
  }

  /**
   * Canonical SHA-256 config hash.
   * Covers all configuration fields that affect symbolization or matching.
   * Excludes wall-clock timestamps.
   */
  get configHash(): string {
    if (!this._configHash) {
      this._configHash = sha256Canonical({
        symbolization_version: this.symbolization_version,
        pattern_library_version: this.pattern_library_version,
        threshold_multiplier: this.threshold_multiplier,
        volatility_window: this.volatility_window,
        patterns: this.patterns.join(','),
      });
    }
    return this._configHash;
  }

  /**
   * Deterministic pattern_id for a given pattern string.
   * pattern_id = SHA-256(pattern || '|' || pattern_version || '|' || config_hash)
   *
   * Identical (pattern, pattern_version, config_hash) always yields the same ID.
   * No wall-clock, no random UUIDs.
   */
  computePatternId(pattern: string, patternVersion?: string): string {
    validatePatternString(pattern);
    const version = patternVersion ?? this.pattern_library_version;
    return createHash('sha256')
      .update(`${pattern}|${version}|${this.configHash}`)
      .digest('hex');
  }

  /**
   * Builds a PatternDefinition for the given pattern string.
   */
  buildPatternDefinition(pattern: string, patternVersion?: string): PatternDefinition {
    validatePatternString(pattern);
    return {
      pattern_id: this.computePatternId(pattern, patternVersion),
      pattern,
      length: pattern.length,
      pattern_version: patternVersion ?? this.pattern_library_version,
      config_hash: this.configHash,
    };
  }
}
