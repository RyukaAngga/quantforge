/**
 * FROZEN ORACLE COPY (Phase 4.1 A1) — Copied verbatim from:
 *   services/pattern-engine/src/pipeline/PatternEngine.ts @ phase5.1-accepted (69adcaf)
 * Only class name (`ReferencePatternEngine`) and relative import paths changed; logic untouched.
 */
import type { CanonicalCandleEvent } from '../../../packages/event-schema/src/candle.js';
import type { SymbolToken, PatternMatchEvent } from '../../../services/pattern-engine/src/types.js';
import type { PatternEngineConfig } from '../../../services/pattern-engine/src/config/PatternEngineConfig.js';
import { PastOnlySymbolizer } from '../../../services/pattern-engine/src/symbolizer/PastOnlySymbolizer.js';
import { KMPMatcher } from '../../../services/pattern-engine/src/matcher/KMPMatcher.js';
import { PatternLibrary } from '../../../services/pattern-engine/src/library/PatternLibrary.js';

export class ReferencePatternEngine {
  private readonly config: PatternEngineConfig;
  private readonly symbolizer: PastOnlySymbolizer;
  private readonly matcher: KMPMatcher;
  private readonly library: PatternLibrary;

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
  }

  processCandle(candle: CanonicalCandleEvent): PatternMatchEvent[] {
    if (
      this.currentInstrument !== null &&
      (candle.instrument !== this.currentInstrument ||
        candle.interval !== this.currentInterval)
    ) {
      this.reset();
    }

    this.currentInstrument = candle.instrument;
    this.currentInterval = candle.interval;

    const token = this.symbolizer.symbolize(candle);
    this.tokens.push(token);

    return this._detectMatches();
  }

  processBatch(candles: CanonicalCandleEvent[]): PatternMatchEvent[] {
    const results: PatternMatchEvent[] = [];
    for (const candle of candles) {
      const matches = this.processCandle(candle);
      results.push(...matches);
    }
    return results;
  }

  reset(): void {
    this.tokens = [];
    this.currentInstrument = null;
    this.currentInterval = null;
    this.symbolizer.reset();
  }

  getTokenSequence(): readonly SymbolToken[] {
    return this.tokens;
  }

  private _detectMatches(onlyNewlyCompleted = true): PatternMatchEvent[] {
    const results: PatternMatchEvent[] = [];
    const patterns = this.library.getAllPatterns();

    if (patterns.length === 0 || this.tokens.length === 0) return results;

    const latestIdx = this.tokens.length - 1;

    const segments = this._splitAtNullBoundaries(this.tokens);

    for (const segment of segments) {
      if (segment.tokens.length === 0) continue;

      const text = segment.tokens.map((t) => t.symbol as string).join('');

      for (const patDef of patterns) {
        const matchIndices = this.matcher.search(text, patDef.pattern);

        for (const localIdx of matchIndices) {
          const globalStart = segment.startIndex + localIdx;
          const globalEnd = globalStart + patDef.length - 1;

          if (onlyNewlyCompleted && globalEnd !== latestIdx) {
            continue;
          }

          const startToken = this.tokens[globalStart];
          const endToken = this.tokens[globalEnd];

          const source_event_ids: string[] = [];
          for (let gi = globalStart; gi <= globalEnd; gi++) {
            source_event_ids.push(...this.tokens[gi].source_event_ids);
          }

          const instrument = startToken.instrument;
          const interval = startToken.interval;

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

  private _splitAtNullBoundaries(
    tokens: SymbolToken[],
  ): Array<{ startIndex: number; tokens: SymbolToken[] }> {
    const segments: Array<{ startIndex: number; tokens: SymbolToken[] }> = [];
    let segStart: number | null = null;
    let segTokens: SymbolToken[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];

      if (token.symbol !== null) {
        if (segStart === null) {
          segStart = i;
          segTokens = [];
        }
        segTokens.push(token);
      } else {
        if (segStart !== null && segTokens.length > 0) {
          segments.push({ startIndex: segStart, tokens: segTokens });
          segStart = null;
          segTokens = [];
        }
      }
    }

    if (segStart !== null && segTokens.length > 0) {
      segments.push({ startIndex: segStart, tokens: segTokens });
    }

    return segments;
  }
}
