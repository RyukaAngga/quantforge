import type { PatternMatchEvent } from '@quantforge/pattern-engine';
import type { MetaLabelCandidate, HypothesisDirection } from '../types.js';

/**
 * MetaLabelCandidateBuilder — Phase 5 System 2 Candidate Generator.
 *
 * CONTRACT:
 *  - PatternMatchEvent remains strictly direction-neutral.
 *  - Generates two explicit research hypotheses per PatternMatchEvent:
 *      1. LONG candidate  (candidate_id = mc_${match_id}_LONG)
 *      2. SHORT candidate (candidate_id = mc_${match_id}_SHORT)
 *  - Candidate timestamp is match_end_timestamp_us (microsecond end time of the pattern).
 *  - Candidate index is match_end_index (candle index where pattern completed).
 *  - Source event IDs are preserved as an ordered array.
 */
export class MetaLabelCandidateBuilder {
  /**
   * Generates LONG and SHORT MetaLabelCandidate pair for a single PatternMatchEvent.
   */
  buildCandidates(match: PatternMatchEvent): [MetaLabelCandidate, MetaLabelCandidate] {
    const longCandidate = this.buildCandidateForDirection(match, 'LONG');
    const shortCandidate = this.buildCandidateForDirection(match, 'SHORT');
    return [longCandidate, shortCandidate];
  }

  /**
   * Generates a single MetaLabelCandidate for a specified direction.
   */
  buildCandidateForDirection(
    match: PatternMatchEvent,
    direction: HypothesisDirection,
  ): MetaLabelCandidate {
    const candidate_id = `mc_${match.match_id}_${direction}`;

    return {
      candidate_id,
      match_id: match.match_id,
      pattern_id: match.pattern_id,
      pattern: match.pattern,
      direction,
      candidate_timestamp_us: match.match_end_timestamp_us,
      candidate_candle_index: match.match_end_index,
      instrument: match.instrument,
      interval: match.interval,
      source_event_ids: [...match.source_event_ids],
    };
  }

  /**
   * Generates candidates for a batch of PatternMatchEvents.
   * Order: [LONG_0, SHORT_0, LONG_1, SHORT_1, ...]
   */
  buildCandidateBatch(matches: PatternMatchEvent[]): MetaLabelCandidate[] {
    const candidates: MetaLabelCandidate[] = [];
    for (const match of matches) {
      const [longC, shortC] = this.buildCandidates(match);
      candidates.push(longC, shortC);
    }
    return candidates;
  }
}
