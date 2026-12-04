import { describe, it, expect, beforeEach } from 'vitest';
import { PatternEngineConfig } from '../../services/pattern-engine/src/config/PatternEngineConfig.js';
import { PatternEngine } from '../../services/pattern-engine/src/pipeline/PatternEngine.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let _seq = 0;

function makeCandle(
  close: number,
  instrument = 'BTC/USDT',
  interval = '1m',
  seqOverride?: number,
): CanonicalCandleEvent {
  _seq++;
  const seq = seqOverride ?? _seq;
  return {
    event_id: `candle-${seq}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument,
    interval,
    start_time: seq * 60_000_000 - 60_000_000,
    end_time: seq * 60_000_000,
    open: close.toString(),
    high: close.toString(),
    low: close.toString(),
    close: close.toString(),
    volume: '1',
    quote_volume: '1',
    trade_count: 1,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: seq * 60_000_000,
      receive_time: seq * 60_000_000 + 100,
      process_time: seq * 60_000_000 + 200,
    },
  };
}

function makeEngine(patterns: string[], K = 3): PatternEngine {
  const config = new PatternEngineConfig({
    volatility_window: K,
    threshold_multiplier: 0.5,
    patterns,
  });
  return new PatternEngine(config);
}

function feedCandles(engine: PatternEngine, closePrices: number[]): PatternMatchEvent[] {
  _seq = 0;
  const all: PatternMatchEvent[] = [];
  for (const p of closePrices) {
    all.push(...engine.processCandle(makeCandle(p)));
  }
  return all;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PatternMatchEvent lineage — match_id format', () => {
  it('match_id contains pattern_id, instrument, interval, and start_timestamp_us', () => {
    const engine = makeEngine(['UU'], 3);
    // Stable prices → K=3 warmup, then two big U jumps
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    // Expect at least one match (the two consecutive U symbols)
    expect(matches.length).toBeGreaterThan(0);

    for (const m of matches) {
      // Format: pm_${pattern_id}_${instrument}_${interval}_${match_start_timestamp_us}
      expect(m.match_id).toMatch(/^pm_[a-f0-9]{64}_BTC\/USDT_1m_\d+$/);

      // Verify that match_id decomposes correctly
      const parts = m.match_id.split('_');
      // pm, then 64-char hex, then instrument parts, then interval, then timestamp
      expect(parts[0]).toBe('pm');
    }
  });

  it('match_id is unique across different patterns matching at same time (different pattern_id)', () => {
    const config = new PatternEngineConfig({
      volatility_window: 3,
      threshold_multiplier: 0.5,
      patterns: ['UU', 'UUD'],
    });
    const engine = new PatternEngine(config);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400, 50]);

    const ids = matches.map((m) => m.match_id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });
});

describe('PatternMatchEvent lineage — timestamps', () => {
  it('match_start_timestamp_us matches the first matched token timestamp', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      const tokens = engine.getTokenSequence();
      const startToken = tokens[m.match_start_index];
      const endToken = tokens[m.match_end_index];

      expect(m.match_start_timestamp_us).toBe(startToken.timestamp_us);
      expect(m.match_end_timestamp_us).toBe(endToken.timestamp_us);
    }
  });

  it('match_end_timestamp_us > match_start_timestamp_us for length>1 patterns', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      expect(m.match_end_timestamp_us).toBeGreaterThan(m.match_start_timestamp_us);
    }
  });
});

describe('PatternMatchEvent lineage — source_event_ids', () => {
  it('source_event_ids is a non-empty ordered string array', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      expect(Array.isArray(m.source_event_ids)).toBe(true);
      expect(m.source_event_ids.length).toBeGreaterThan(0);
      for (const id of m.source_event_ids) {
        expect(typeof id).toBe('string');
      }
    }
  });

  it('source_event_ids length equals pattern length', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      // 'UU' has length 2 → 2 source event IDs
      expect(m.source_event_ids).toHaveLength(2);
    }
  });

  it('source_event_ids corresponds to correct candle event_ids in order', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      const tokens = engine.getTokenSequence();
      const expectedIds: string[] = [];
      for (let i = m.match_start_index; i <= m.match_end_index; i++) {
        expectedIds.push(...tokens[i].source_event_ids);
      }
      expect(m.source_event_ids).toEqual(expectedIds);
    }
  });

  it('source_event_ids is an array, NOT a concatenated string', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      // Must be an array (Array.isArray = true), not a string
      expect(typeof m.source_event_ids).not.toBe('string');
      expect(Array.isArray(m.source_event_ids)).toBe(true);
    }
  });
});

describe('PatternMatchEvent lineage — config_hash and pattern_library_version', () => {
  it('config_hash is a 64-character hex string', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);

    for (const m of matches) {
      expect(m.config_hash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('config_hash is identical across all matches from same engine', () => {
    const engine = makeEngine(['UU', 'UD'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400, 50]);

    const hashes = new Set(matches.map((m) => m.config_hash));
    expect(hashes.size).toBeLessThanOrEqual(1); // all same or no matches
  });

  it('pattern_library_version is present', () => {
    const engine = makeEngine(['UU'], 3);
    const matches = feedCandles(engine, [100, 101, 102, 103, 200, 400]);
    for (const m of matches) {
      expect(typeof m.pattern_library_version).toBe('string');
      expect(m.pattern_library_version.length).toBeGreaterThan(0);
    }
  });
});

describe('PatternMatchEvent lineage — instrument/interval scope', () => {
  it('instrument and interval are propagated from candles', () => {
    const config = new PatternEngineConfig({
      volatility_window: 3,
      threshold_multiplier: 0.5,
      patterns: ['UU'],
    });
    const engine = new PatternEngine(config);
    _seq = 0;
    const candles = [100, 101, 102, 103, 200, 400].map((p) =>
      makeCandle(p, 'ETH/USDT', '5m'),
    );
    const matches: PatternMatchEvent[] = [];
    for (const c of candles) matches.push(...engine.processCandle(c));

    for (const m of matches) {
      expect(m.instrument).toBe('ETH/USDT');
      expect(m.interval).toBe('5m');
    }
  });
});
