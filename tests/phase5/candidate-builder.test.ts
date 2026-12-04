import { describe, it, expect } from 'vitest';
import { MetaLabelCandidateBuilder } from '../../services/statistical-engine/src/candidates/MetaLabelCandidateBuilder.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';

function makeMockPatternMatch(
  match_id = 'pm_dummy_BTC_USDT_1m_1000',
  pattern = 'UDU',
  startIndex = 10,
  endIndex = 12,
  startTimeUs = 1000,
  endTimeUs = 1200,
): PatternMatchEvent {
  return {
    match_id,
    pattern_id: 'pat_sha256_dummy',
    pattern,
    match_start_index: startIndex,
    match_end_index: endIndex,
    match_start_timestamp_us: startTimeUs,
    match_end_timestamp_us: endTimeUs,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: ['candle-10', 'candle-11', 'candle-12'],
    pattern_library_version: 'v1.0.0',
    config_hash: 'cfg_hash_dummy',
  };
}

describe('MetaLabelCandidateBuilder — Candidate Generation', () => {
  const builder = new MetaLabelCandidateBuilder();

  it('generates exactly 2 candidates (LONG and SHORT) per PatternMatchEvent', () => {
    const match = makeMockPatternMatch();
    const [longC, shortC] = builder.buildCandidates(match);

    expect(longC.direction).toBe('LONG');
    expect(shortC.direction).toBe('SHORT');
  });

  it('sets candidate_id with explicit direction suffix', () => {
    const match = makeMockPatternMatch('pm_123');
    const [longC, shortC] = builder.buildCandidates(match);

    expect(longC.candidate_id).toBe('mc_pm_123_LONG');
    expect(shortC.candidate_id).toBe('mc_pm_123_SHORT');
  });

  it('sets candidate_timestamp_us to match_end_timestamp_us (NOT start timestamp)', () => {
    const match = makeMockPatternMatch('pm_123', 'UDU', 10, 12, 1000, 1200);
    const [longC, shortC] = builder.buildCandidates(match);

    expect(longC.candidate_timestamp_us).toBe(1200);
    expect(shortC.candidate_timestamp_us).toBe(1200);
    expect(longC.candidate_timestamp_us).not.toBe(match.match_start_timestamp_us);
  });

  it('sets candidate_candle_index to match_end_index (NOT start index)', () => {
    const match = makeMockPatternMatch('pm_123', 'UDU', 10, 12, 1000, 1200);
    const [longC, shortC] = builder.buildCandidates(match);

    expect(longC.candidate_candle_index).toBe(12);
    expect(shortC.candidate_candle_index).toBe(12);
  });

  it('preserves source_event_ids array as an ordered string array', () => {
    const match = makeMockPatternMatch();
    const [longC] = builder.buildCandidates(match);

    expect(Array.isArray(longC.source_event_ids)).toBe(true);
    expect(longC.source_event_ids).toEqual(['candle-10', 'candle-11', 'candle-12']);
  });

  it('preserves instrument, interval, and pattern_id', () => {
    const match = makeMockPatternMatch();
    const [longC] = builder.buildCandidates(match);

    expect(longC.instrument).toBe('BTC/USDT');
    expect(longC.interval).toBe('1m');
    expect(longC.pattern_id).toBe('pat_sha256_dummy');
    expect(longC.pattern).toBe('UDU');
  });

  it('buildCandidateBatch produces 2N candidates for N matches', () => {
    const matches = [
      makeMockPatternMatch('pm_1'),
      makeMockPatternMatch('pm_2'),
      makeMockPatternMatch('pm_3'),
    ];
    const candidates = builder.buildCandidateBatch(matches);

    expect(candidates).toHaveLength(6);
    expect(candidates[0].candidate_id).toBe('mc_pm_1_LONG');
    expect(candidates[1].candidate_id).toBe('mc_pm_1_SHORT');
    expect(candidates[2].candidate_id).toBe('mc_pm_2_LONG');
    expect(candidates[3].candidate_id).toBe('mc_pm_2_SHORT');
  });

  it('ensures original PatternMatchEvent object is not mutated', () => {
    const match = makeMockPatternMatch();
    const copyBefore = JSON.stringify(match);
    builder.buildCandidates(match);
    const copyAfter = JSON.stringify(match);

    expect(copyBefore).toBe(copyAfter);
    expect((match as Record<string, unknown>)['direction']).toBeUndefined();
  });
});
