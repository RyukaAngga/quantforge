import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { SymbolToken, PatternMatchEvent, PatternDefinition } from '../types.js';
import type { PatternEngineConfig } from '../config/PatternEngineConfig.js';
import { PastOnlySymbolizer } from '../symbolizer/PastOnlySymbolizer.js';
import { KMPMatcher } from '../matcher/KMPMatcher.js';
import { PatternLibrary } from '../library/PatternLibrary.js';

/**
 * PatternEngine — Phase 4 System 1 pipeline orchestrator.
 *
 * Pipeline:
 *   Closed candles → PastOnlySymbolizer → SymbolToken[] sequence
 *   → Null boundary splitting → KMPMatcher (per contiguous segment)
 *   → PatternMatchEvent[] with full lineage
 *
 * SEQUENCE BOUNDARY CONTRACT:
 *   A SymbolToken with symbol = null (INSUFFICIENT_HISTORY or INVALID_INPUT)
 *   MUST break the contiguous symbolic sequence. KMP MUST NOT match across:
 *   - null/invalid symbol boundaries
 *   - instrument boundaries (enforced by reset on instrument change)
 *   - interval boundaries (enforced by reset on interval change)
 *   - dataset partition boundaries (caller must call reset() at partition boundaries)
 *
 * MATCH IDENTITY CONTRACT:
 *   match_id = pm_${pattern_id}_${instrument}_${interval}_${match_start_timestamp_us}
 *
 * LINEAGE CONTRACT:
 *   source_event_ids is an ORDERED string[] from the SymbolTokens of the match span.
 *   It is NEVER concatenated into a single string.
 *
 * PHASE BOUNDARY:
 *   - No ML inference, no confidence scores, no BUY/SELL signals, no order execution.
 *   - No imports from Phase 5+ packages.
 */
export class PatternEngine {
  private readonly config: PatternEngineConfig;
  private readonly symbolizer: PastOnlySymbolizer;
  private readonly matcher: KMPMatcher;
  private readonly library: PatternLibrary;

  /**
   * Phase 4.1: Immutable pattern definitions cached in exact PatternLibrary.getAllPatterns()
   * order (`pattern_id.localeCompare`) alongside max pattern length for O(1)-suffix incremental matching.
   */
  private readonly sortedPatterns: readonly PatternDefinition[];
  private readonly maxPatternLength: number;

  /** Accumulated SymbolToken sequence for the current instrument/interval. */
  private tokens: SymbolToken[] = [];

  /** Track instrument/interval to detect boundary changes. */
  private currentInstrument: string | null = null;
  private currentInterval: string | null = null;

  constructor(config: PatternEngineConfig) {
    this.config = config;
    this.symbolizer = new PastOnlySymbolizer(config);
    this.matcher = new KMPMatcher();
    this.library = new PatternLibrary(config);
    this.sortedPatterns = this.library.getAllPatterns();
    let maxLen = 0;
    for (const p of this.sortedPatterns) {
      if (p.length > maxLen) maxLen = p.length;
    }
    this.maxPatternLength = maxLen;
  }

  /**
   * Processes a single finalized candle.
   *
   * INVARIANT: Candles must be fed in strict ascending chronological order.
   * The pipeline automatically resets when instrument or interval changes.
   *
   * @returns Array of PatternMatchEvent (may be empty).
   */
  processCandle(candle: CanonicalCandleEvent): PatternMatchEvent[] {
    // Enforce instrument/interval boundary — reset on change
    if (
      this.currentInstrument !== null &&
      (candle.instrument !== this.currentInstrument ||
        candle.interval !== this.currentInterval)
    ) {
      this.reset();
    }

    this.currentInstrument = candle.instrument;
    this.currentInterval = candle.interval;

    // Symbolize
    const token = this.symbolizer.symbolize(candle);
    this.tokens.push(token);

    // After adding the latest token, scan all contiguous segments for matches
    return this._detectMatches();
  }

  /**
   * Processes an ordered batch of finalized candles.
   *
   * @returns Flat array of all PatternMatchEvents produced.
   */
  processBatch(candles: CanonicalCandleEvent[]): PatternMatchEvent[] {
    const results: PatternMatchEvent[] = [];
    for (const candle of candles) {
      const matches = this.processCandle(candle);
      results.push(...matches);
    }
    return results;
  }

  /**
   * Resets the pipeline state.
   * Must be called at instrument boundaries, interval boundaries,
   * and dataset partition boundaries.
   */
  reset(): void {
    this.tokens = [];
    this.currentInstrument = null;
    this.currentInterval = null;
    this.symbolizer.reset();
  }

  /**
   * Returns the current accumulated SymbolToken sequence (read-only snapshot).
   */
  getTokenSequence(): readonly SymbolToken[] {
    return this.tokens;
  }

  // ---------------------------------------------------------------------------
  // Private: Null-boundary-aware KMP matching
  // ---------------------------------------------------------------------------

  /**
   * Runs KMP over the token sequence, splitting at null boundaries.
   *
   * SEQUENCE BOUNDARY CONTRACT:
   *   The token sequence is split into maximal contiguous segments where
   *   every token has symbol !== null. KMP is run only within each segment.
   *   Null tokens act as hard breaks — no match may span a null.
   *
   * STREAMING INVARIANT:
   *   When onlyNewlyCompleted is true (default for processCandle), only matches
   *   whose globalEnd equals the latest bar index (this.tokens.length - 1) are emitted.
   *   This ensures each pattern occurrence is emitted exactly once upon completion.
   *
   * @returns PatternMatchEvents produced.
   */
  private _detectMatches(onlyNewlyCompleted = true): PatternMatchEvent[] {
    const results: PatternMatchEvent[] = [];
    const patterns = this.sortedPatterns;

    if (patterns.length === 0 || this.tokens.length === 0) return results;

    const latestIdx = this.tokens.length - 1;

    // Phase 4.1 bit-identical O(sum |P|) incremental fast path for streaming mode:
    // A match inside the maximal contiguous non-null segment ending at `latestIdx`
    // has `globalEnd === latestIdx` iff (1) tokens[latestIdx].symbol !== null,
    // (2) there is no null token in [latestIdx - patDef.length + 1 .. latestIdx], and
    // (3) every symbol in that suffix matches patDef.pattern[0 .. patDef.length - 1].
    // Iterating `this.sortedPatterns` preserves the exact output order of full-segment scan.
    if (onlyNewlyCompleted) {
      if (this.tokens[latestIdx].symbol === null) return results;

      const minCheckIdx = Math.max(0, latestIdx - this.maxPatternLength + 1);
      let suffixLen = 1;
      for (let idx = latestIdx - 1; idx >= minCheckIdx; idx--) {
        if (this.tokens[idx].symbol === null) break;
        suffixLen++;
      }

      const endToken = this.tokens[latestIdx];
      const libVersion = this.library.version;
      const cfgHash = this.config.configHash;

      for (let p = 0; p < patterns.length; p++) {
        const patDef = patterns[p];
        const patLen = patDef.length;
        if (patLen > suffixLen) continue;

        const globalStart = latestIdx - patLen + 1;
        const patStr = patDef.pattern;
        let matched = true;
        for (let m = 0; m < patLen; m++) {
          if (this.tokens[globalStart + m].symbol !== patStr[m]) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;

        const startToken = this.tokens[globalStart];
        const source_event_ids: string[] = [];
        for (let gi = globalStart; gi <= latestIdx; gi++) {
          source_event_ids.push(...this.tokens[gi].source_event_ids);
        }

        const instrument = startToken.instrument;
        const interval = startToken.interval;
        const match_id = `pm_${patDef.pattern_id}_${instrument}_${interval}_${startToken.timestamp_us}`;

        results.push({
          match_id,
          pattern_id: patDef.pattern_id,
          pattern: patStr,
          match_start_index: globalStart,
          match_end_index: latestIdx,
          match_start_timestamp_us: startToken.timestamp_us,
          match_end_timestamp_us: endToken.timestamp_us,
          instrument,
          interval,
          source_event_ids,
          pattern_library_version: libVersion,
          config_hash: cfgHash,
        });
      }

      return results;
    }

    // Full-history scan path (onlyNewlyCompleted === false): identical null-boundary KMP scan
    const segments = this._splitAtNullBoundaries(this.tokens);

    for (const segment of segments) {
      if (segment.tokens.length === 0) continue;

      // Build the text string for this segment
      const text = segment.tokens.map((t) => t.symbol as string).join('');

      for (const patDef of patterns) {
        const matchIndices = this.matcher.search(text, patDef.pattern);

        for (const localIdx of matchIndices) {
          const globalStart = segment.startIndex + localIdx;
          const globalEnd = globalStart + patDef.length - 1;

          const startToken = this.tokens[globalStart];
          const endToken = this.tokens[globalEnd];

          // Collect source_event_ids for the matched span (ordered array, not concatenated)
          const source_event_ids: string[] = [];
          for (let gi = globalStart; gi <= globalEnd; gi++) {
            source_event_ids.push(...this.tokens[gi].source_event_ids);
          }

          const instrument = startToken.instrument;
          const interval = startToken.interval;

          // Deterministic match_id scoped by pattern_id, instrument, interval, timestamp
          const match_id = `pm_${patDef.pattern_id}_${instrument}_${interval}_${startToken.timestamp_us}`;

          const event: PatternMatchEvent = {
            match_id,
            pattern_id: patDef.pattern_id,
            pattern: patDef.pattern,
            match_start_index: globalStart,
            match_end_index: globalEnd,
            match_start_timestamp_us: startToken.timestamp_us,
            match_end_timestamp_us: endToken.timestamp_us,
            instrument,
            interval,
            source_event_ids,
            pattern_library_version: this.library.version,
            config_hash: this.config.configHash,
          };

          results.push(event);
        }
      }
    }

    return results;
  }

  /**
   * Splits a token array into maximal contiguous segments of non-null symbols.
   * Each null token breaks the segment boundary.
   *
   * INVARIANT: KMP may only be run within a single segment output from this function.
   */
  private _splitAtNullBoundaries(
    tokens: SymbolToken[],
  ): Array<{ startIndex: number; tokens: SymbolToken[] }> {
    const segments: Array<{ startIndex: number; tokens: SymbolToken[] }> = [];
    let segStart: number | null = null;
    let segTokens: SymbolToken[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];

      if (token.symbol !== null) {
        // Valid symbol: continue or start a new segment
        if (segStart === null) {
          segStart = i;
          segTokens = [];
        }
        segTokens.push(token);
      } else {
        // Null token: finalize current segment (if any)
        if (segStart !== null && segTokens.length > 0) {
          segments.push({ startIndex: segStart, tokens: segTokens });
          segStart = null;
          segTokens = [];
        }
      }
    }

    // Finalize trailing segment
    if (segStart !== null && segTokens.length > 0) {
      segments.push({ startIndex: segStart, tokens: segTokens });
    }

    return segments;
  }
}
