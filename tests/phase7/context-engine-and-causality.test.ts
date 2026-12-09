/**
 * QuantForge Phase 7 (Bagian 2 — 50% Kedua)
 * Causal Point-in-Time Context Engine, Narrative Deduplication, Viral Burst Detection,
 * Exponential Decay, Cross-Asset Divergence, Zero-Leakage Future-News Audit, & Replay Determinism.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  ContextIntelligenceEngine,
  computeExponentialDecay,
  createContextEngineConfig,
  deduplicateNarratives,
} from '@quantforge/context-intelligence';
import type { RawContextItem } from '@quantforge/context-intelligence';

const MINUTE_US = 60_000_000;
const HOUR_US = 60 * MINUTE_US;
const T0 = 1_714_588_200_000_000; // 2024-05-01T18:30:00Z

function makeCandle(idx: number, endTimeUs: number): CanonicalCandleEvent {
  return {
    event_id: `ctx-c-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: '1h',
    start_time: endTimeUs - HOUR_US,
    end_time: endTimeUs,
    open: '2300.00',
    high: '2310.00',
    low: '2295.00',
    close: '2305.00',
    volume: '1000',
    quote_volume: '2305000',
    trade_count: 100,
    is_closed: true,
    timestamps: { event_time: endTimeUs, ingest_time: endTimeUs, receive_time: endTimeUs },
  };
}

describe('Phase 7 (Bagian 2) — ContextIntelligenceEngine, Deduplication, Decay, & Zero-Leakage', () => {
  it('1. Zero-Leakage Future-News Mutation Audit: massive future shock at t+1 produces bit-identical snapshot_hash at <= t across ALL 5 asset classes', () => {
    const baseItems: RawContextItem[] = [
      {
        external_id: 'b1',
        source: 'Reuters',
        title: 'Inflation cools modestly as market awaits policy statement',
        published_timestamp_us: T0 - 2 * HOUR_US,
        available_timestamp_us: T0 - 2 * HOUR_US,
      },
      {
        external_id: 'b2',
        source: 'Kontan',
        title: 'Asing net buy IHSG di sesi siang',
        published_timestamp_us: T0 - 1 * HOUR_US,
        available_timestamp_us: T0 - 1 * HOUR_US,
      },
    ];

    const futureShockItems: RawContextItem[] = [
      ...baseItems,
      {
        external_id: 'future-1',
        source: 'Federal Reserve',
        title: 'Fed Chair Jerome Powell announces emergency rate hike as war escalates after missile strike',
        published_timestamp_us: T0, // Published at T0...
        available_timestamp_us: T0 + 1, // ...but NOT available until T0 + 1 us!
      },
      {
        external_id: 'future-2',
        source: 'White House',
        title: 'President Trump imposes massive new tariffs triggering global trade war',
        published_timestamp_us: T0 + 10_000,
        available_timestamp_us: T0 + 10_000,
      },
    ];

    const engineA = new ContextIntelligenceEngine();
    const engineB = new ContextIntelligenceEngine();
    engineA.ingestRawItems(baseItems);
    engineB.ingestRawItems(futureShockItems);

    // At T0 (and T0 - 30m), snapshots MUST be 100% bit-identical across ALL 5 asset classes!
    for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
      const snapA = engineA.computeSnapshot(T0, asset);
      const snapB = engineB.computeSnapshot(T0, asset);
      expect(snapA.snapshot_hash).toBe(snapB.snapshot_hash);
      expect(snapB.policy_leader_speech_count).toBe(0);
      expect(snapB.total_events_in_window).toBe(2);
    }

    // At T0 + 1 us, the Fed Chair Powell shock becomes causally visible!
    const goldAfter = engineB.computeSnapshot(T0 + 1, 'XAUUSD_GOLD');
    const usEqAfter = engineB.computeSnapshot(T0 + 1, 'US_EQUITIES');
    const usEqBefore = engineA.computeSnapshot(T0, 'US_EQUITIES');
    expect(goldAfter.policy_leader_speech_count).toBe(1);
    expect(goldAfter.leader_shock_intensity).toBeGreaterThan(0.5);
    expect(usEqAfter.asset_sentiment_score).toBeLessThan(-0.25);
    expect(usEqBefore.asset_sentiment_score - usEqAfter.asset_sentiment_score).toBeGreaterThan(0.5);
  });

  it('2. NarrativeDeduplicator prevents 10x sentiment inflation from wire echoes, prefers Tier-1 over Tier-4, and feeds Viral Burst detector', () => {
    const engine = new ContextIntelligenceEngine({
      viral_short_window_us: 1 * HOUR_US,
      viral_baseline_window_count: 4,
      viral_burst_ratio_threshold: 2.5,
    });

    // 10 outlets echo the exact same Powell rate-cut headline (Tier 4 Twitter arrives first, Tier 1 Federal Reserve arrives 2 min later)
    const echoedItems: RawContextItem[] = [
      {
        external_id: 'tw-0',
        source: 'Twitter',
        title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
        published_timestamp_us: T0 - 20 * MINUTE_US,
        available_timestamp_us: T0 - 20 * MINUTE_US,
      },
      {
        external_id: 'fed-1',
        source: 'Federal Reserve',
        title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
        published_timestamp_us: T0 - 18 * MINUTE_US,
        available_timestamp_us: T0 - 18 * MINUTE_US,
      },
    ];
    for (let k = 2; k < 10; k++) {
      echoedItems.push({
        external_id: `echo-${k}`,
        source: k % 2 === 0 ? 'Reddit' : 'Yahoo Finance',
        title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
        published_timestamp_us: T0 - (18 - k) * MINUTE_US,
        available_timestamp_us: T0 - (18 - k) * MINUTE_US,
      });
    }

    const events = engine.ingestRawItems(echoedItems);
    const clusters = deduplicateNarratives(events, 0.60, 6 * HOUR_US);

    expect(clusters.length).toBe(1);
    expect(clusters[0].echo_count).toBe(9);
    expect(clusters[0].total_mentions).toBe(10);
    // Representative MUST be Tier-1 Federal Reserve, NOT the earlier Tier-4 Twitter post!
    expect(clusters[0].representative.source).toBe('federal_reserve');

    const snap = engine.computeSnapshot(T0, 'XAUUSD_GOLD');
    expect(snap.total_events_in_window).toBe(10);
    expect(snap.unique_narratives_in_window).toBe(1);
    expect(snap.total_echo_count).toBe(9);
    // 10 mentions in short window vs 0 baseline (floored at 1.0) => viral_velocity_ratio = 10 >= 2.5 => BURST!
    expect(snap.viral_velocity_ratio).toBe(10);
    expect(snap.is_viral_burst).toBe(true);
    // Sentiment matches single Tier-1 representative (not inflated 10x; confidence reflects 1 unique narrative)
    expect(snap.asset_sentiment_score).toBeGreaterThan(0.5);
  });

  it('3. Exact Exponential Time Decay: weight halves cleanly at age == half_life and approaches 0 as events age', () => {
    const halfLife = 4 * HOUR_US;
    expect(computeExponentialDecay(0, halfLife)).toBeCloseTo(1.0, 12);
    expect(computeExponentialDecay(halfLife, halfLife)).toBeCloseTo(0.5, 12);
    expect(computeExponentialDecay(2 * halfLife, halfLife)).toBeCloseTo(0.25, 12);
    expect(() => computeExponentialDecay(-1, halfLife)).toThrow(/CAUSALITY_VIOLATION/);

    // Verify confidence decays strictly over time as single event ages
    const engine = new ContextIntelligenceEngine();
    engine.ingestRawItems([
      {
        external_id: 'decay-1',
        source: 'Reuters',
        title: 'Fed Chair Powell signals rate cut in speech',
        published_timestamp_us: T0,
        available_timestamp_us: T0,
      },
    ]);

    const s0 = engine.computeSnapshot(T0, 'XAUUSD_GOLD');
    const sHalf = engine.computeSnapshot(T0 + 4 * HOUR_US, 'XAUUSD_GOLD');
    const sExpired = engine.computeSnapshot(T0 + 25 * HOUR_US, 'XAUUSD_GOLD');

    expect(s0.context_confidence).toBeGreaterThan(sHalf.context_confidence);
    expect(sHalf.context_confidence).toBeGreaterThan(0);
    expect(sExpired.total_events_in_window).toBe(0);
    expect(sExpired.context_confidence).toBe(0);
    expect(sExpired.fear_greed_index).toBe(50);
  });

  it('4. Cross-Asset Divergence: simultaneous Geopolitical War Escalation lifts XAUUSD Gold while crushing US Equities, ID Equities, and Crypto', () => {
    const engine = new ContextIntelligenceEngine();
    engine.ingestRawItems([
      {
        external_id: 'war-1',
        source: 'Reuters',
        title: 'War escalates sharply after missile strike in strategic corridor',
        published_timestamp_us: T0 - 15 * MINUTE_US,
        available_timestamp_us: T0 - 15 * MINUTE_US,
      },
      {
        external_id: 'tariff-1',
        source: 'Bloomberg',
        title: 'President Trump imposes tariffs triggering global trade war fears',
        published_timestamp_us: T0 - 10 * MINUTE_US,
        available_timestamp_us: T0 - 10 * MINUTE_US,
      },
    ]);

    const gold = engine.computeSnapshot(T0, 'XAUUSD_GOLD');
    const usEq = engine.computeSnapshot(T0, 'US_EQUITIES');
    const idEq = engine.computeSnapshot(T0, 'ID_EQUITIES');
    const crypto = engine.computeSnapshot(T0, 'CRYPTO');

    expect(gold.asset_sentiment_score).toBeGreaterThan(0.6);
    expect(usEq.asset_sentiment_score).toBeLessThan(-0.6);
    expect(idEq.asset_sentiment_score).toBeLessThan(-0.6);
    expect(crypto.asset_sentiment_score).toBeLessThan(-0.5);
    expect(gold.geopolitical_risk_index).toBeGreaterThan(0.7);
    expect(gold.source_consensus).toBeGreaterThan(0.75);
  });

  it('5. Candle-aligned computeSnapshotsForCandles, Config Validation & Hash Sensitivity, and Permutation-Invariant Replay', () => {
    const cfg1 = createContextEngineConfig();
    const cfg2 = createContextEngineConfig({ dedup_jaccard_threshold: 0.75 });
    expect(cfg1.context_config_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(cfg1.context_config_hash).not.toBe(cfg2.context_config_hash);

    expect(() => createContextEngineConfig({ dedup_jaccard_threshold: 1.5 })).toThrow(
      /INVALID_CONTEXT_CONFIG/,
    );
    expect(() => createContextEngineConfig({ active_window_us: 0 })).toThrow(
      /INVALID_CONTEXT_CONFIG/,
    );

    const items: RawContextItem[] = [
      {
        external_id: 'p1',
        source: 'Bank Indonesia',
        title: 'Gubernur BI pangkas suku bunga dan rupiah menguat',
        published_timestamp_us: T0 + 1 * HOUR_US,
        available_timestamp_us: T0 + 1 * HOUR_US,
      },
      {
        external_id: 'p2',
        source: 'Kontan',
        title: 'Asing net buy mendorong IHSG BBCA melesat',
        published_timestamp_us: T0 + 2 * HOUR_US,
        available_timestamp_us: T0 + 2 * HOUR_US,
      },
    ];

    const candles = [
      makeCandle(0, T0),
      makeCandle(1, T0 + 1 * HOUR_US),
      makeCandle(2, T0 + 2 * HOUR_US),
    ];

    // Ingestion order permutation MUST produce identical snapshot hashes
    const engFwd = new ContextIntelligenceEngine();
    engFwd.ingestRawItems(items);
    const engRev = new ContextIntelligenceEngine();
    engRev.ingestRawItems([...items].reverse());

    const snapsFwd = engFwd.computeSnapshotsForCandles(candles, 'ID_EQUITIES');
    const snapsRev = engRev.computeSnapshotsForCandles(candles, 'ID_EQUITIES');

    expect(snapsFwd.map((s) => s.snapshot_hash)).toEqual(snapsRev.map((s) => s.snapshot_hash));
    expect(snapsFwd[0].total_events_in_window).toBe(0);
    expect(snapsFwd[1].total_events_in_window).toBe(1);
    expect(snapsFwd[2].total_events_in_window).toBe(2);
    expect(snapsFwd[2].asset_sentiment_score).toBeGreaterThan(0.7);
    expect(Object.isFrozen(snapsFwd[2])).toBe(true);
  });
});
