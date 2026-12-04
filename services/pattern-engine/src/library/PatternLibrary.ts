import type { PatternDefinition } from '../types.js';
import type { PatternEngineConfig } from '../config/PatternEngineConfig.js';

/**
 * PatternLibrary — Phase 4 System 1 deterministic pattern registry.
 *
 * CONTRACT:
 *  - Patterns are STRICTLY configuration-driven.
 *  - Pattern DISCOVERY or MINING from data is STRICTLY PROHIBITED.
 *  - All pattern_ids are deterministic SHA-256 hashes (no wall-clock, no random UUIDs).
 *  - Identical (pattern_string, version, config_hash) always yields the same pattern_id.
 *
 * PHASE BOUNDARY:
 *  - This library stores and retrieves pattern definitions only.
 *  - No ML, no probabilities, no BUY/SELL labels, no execution logic.
 */
export class PatternLibrary {
  private readonly patterns: Map<string, PatternDefinition>; // keyed by pattern_id
  private readonly config: PatternEngineConfig;

  constructor(config: PatternEngineConfig) {
    this.config = config;
    this.patterns = new Map();

    // Register all explicitly configured patterns
    for (const patternStr of config.patterns) {
      this._registerPattern(patternStr);
    }
  }

  /**
   * Returns all registered PatternDefinitions.
   * Output is sorted by pattern_id for deterministic ordering.
   */
  getAllPatterns(): PatternDefinition[] {
    return [...this.patterns.values()].sort((a, b) =>
      a.pattern_id.localeCompare(b.pattern_id),
    );
  }

  /**
   * Looks up a PatternDefinition by its pattern_id.
   * Returns undefined if not registered.
   */
  getById(patternId: string): PatternDefinition | undefined {
    return this.patterns.get(patternId);
  }

  /**
   * Looks up a PatternDefinition by its pattern string (e.g. 'UDU').
   * Returns undefined if not registered.
   */
  getByPattern(pattern: string): PatternDefinition | undefined {
    for (const def of this.patterns.values()) {
      if (def.pattern === pattern) return def;
    }
    return undefined;
  }

  /**
   * Returns the count of registered patterns.
   */
  get size(): number {
    return this.patterns.size;
  }

  /**
   * Returns the library version from config.
   */
  get version(): string {
    return this.config.pattern_library_version;
  }

  // ---------------------------------------------------------------------------
  // Private
  // ---------------------------------------------------------------------------

  private _registerPattern(patternStr: string): void {
    const def = this.config.buildPatternDefinition(patternStr);
    this.patterns.set(def.pattern_id, def);
  }
}
