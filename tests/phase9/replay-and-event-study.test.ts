/**
 * QuantForge Phase 9 (Bagian 1 — 50% Pertama)
 * Tests for AvailabilityLagPolicy, TimeframeResampler (1m -> 15m/1h/4h),
 * HistoricalContextReplayer (Dual Future-Mutation Zero-Leakage Audit), & EventStudyAnalyzer.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { RawContextItem } from '@quantforge/context-intelligence';
import {
  EventStudyAnalyzer,
  HistoricalContextReplayer,
  applyAvailabilityLagPolicy,
  createReplayConfig,
  resampleCandlesToTimeframe,
} from '@quantforge/context-replay';

const MIN_US = 60 * 1_000_000;
const HOUR_US = 60 * MIN_US;
// Exact UTC midnight aligned to 15m, 1h, and 4h boundaries: 2024-06-01T00:00:00Z
const BASE_TS = 1_717_200_000_000_000;

function makeCandle(
  idx: number,
  intervalUs: number,
  intervalLabel: string,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100,
): CanonicalCandleEvent {
  const start = BASE_TS + idx * intervalUs;
  const end = start + intervalUs;
  return {
    event_id: `p9-${intervalLabel}-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: intervalLabel,
    start_time: start,
    end_time: end,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(6),
    quote_volume: (close * volume).toFixed(6),
    trade_count: 50,
    is_closed: true,
    is_synthetic: true,
    timestamps: { event_time: end, ingest_time: end, receive_time: end, process_time: end },
  };
}

describe('Phase 9 (Bagian 1) — AvailabilityLagPolicy, TimeframeResampler, Replayer, & Event Study', () => {
  it('1. AvailabilityLagPolicy pads zero-lag historical archives (+5m news / +15s calendar), preserves larger lags, and rejects available < published', () => {
    const cfg = createReplayConfig();
    expect(cfg.lag_policy.min_news_lag_us).toBe(300_000_000);
    expect(cfg.lag_policy.min_calendar_lag_us).toBe(15_000_000);

    const items: RawContextItem[] = [
      {
        external_id: 'news-zero-lag',
        source: 'Reuters',
        title: 'Fed Chair Powell signals higher for longer rates',
        published_timestamp_us: BASE_TS + HOUR_US,
        available_timestamp_us: BASE_TS + HOUR_US, // archive had zero lag!
      },
      {
        external_id: 'news-already-lagged',
        source: 'Bloomberg',
        title: 'Gold rallies on safe-haven demand',
        published_timestamp_us: BASE_TS + 2 * HOUR_US,
        available_timestamp_us: BASE_TS + 2 * HOUR_US + 600_000_000, // already +10m lag
      },
      {
        external_id: 'calendar-cpi',
        source: 'BLS',
        title: 'US CPI inflation surges hotter than expected',
        published_timestamp_us: BASE_TS + 3 * HOUR_US,
        available_timestamp_us: BASE_TS + 3 * HOUR_US,
        macro_release: {
          indicator_name: 'US_CPI_YOY',
          actual: 3.6,
          forecast: 3.2,
          previous: 3.1,
          unit: '%',
        },
      },
    ];

    const adjusted = applyAvailabilityLagPolicy(items, cfg.lag_policy);
    expect(adjusted.total_input_items).toBe(3);
    expect(adjusted.lag_padded_items_count).toBe(2); // news-zero-lag & calendar-cpi
    expect(adjusted.already_lagged_items_count).toBe(1); // news-already-lagged
    expect(adjusted.news_items_count).toBe(2);
    expect(adjusted.calendar_items_count).toBe(1);

    expect(adjusted.items[0].available_timestamp_us).toBe(BASE_TS + HOUR_US + 300_000_000);
    expect(adjusted.items[1].available_timestamp_us).toBe(BASE_TS + 2 * HOUR_US + 600_000_000);
    expect(adjusted.items[2].available_timestamp_us).toBe(BASE_TS + 3 * HOUR_US + 15_000_000);

    // Extra stress lag (+900s) adds uniformly on top of effective availability
    const stressed = applyAvailabilityLagPolicy(items, {
      ...cfg.lag_policy,
      extra_stress_lag_us: 900_000_000,
    });
    expect(stressed.items[0].available_timestamp_us).toBe(
      BASE_TS + HOUR_US + 300_000_000 + 900_000_000,
    );

    // Rejects causality violation (available < published)
    expect(() =>
      applyAvailabilityLagPolicy(
        [
          {
            external_id: 'bad-ts',
            source: 'Reuters',
            title: 'Invalid backdated item',
            published_timestamp_us: BASE_TS + 10_000,
            available_timestamp_us: BASE_TS + 5_000,
          },
        ],
        cfg.lag_policy,
      ),
    ).toThrow(/CAUSALITY_VIOLATION/);
  });

  it('2. TimeframeResampler resamples 1m candles deterministically into 15m and 1h with exact OHLCV and drops incomplete trailing buckets', () => {
    // 125 1m bars => 8 complete 15m buckets (+ 5m incomplete dropped) & 2 complete 1h buckets (+ 5m incomplete dropped)
    const candles1m: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 125; i++) {
      const open = 2300 + i * 0.5;
      const close = open + 0.4;
      const high = close + (i === 7 ? 25.0 : 0.3); // distinctive peak inside 1st 15m bucket
      const low = open - (i === 3 ? 18.0 : 0.2); // distinctive trough inside 1st 15m bucket
      candles1m.push(makeCandle(i, MIN_US, '1m', open, high, low, close, 10));
    }

    const res15m = resampleCandlesToTimeframe(candles1m, { target_timeframe: '15m' });
    expect(res15m.output_candle_count).toBe(8);
    expect(res15m.dropped_incomplete_buckets).toBe(1);
    expect(res15m.full_buckets).toBe(8);
    expect(res15m.candles[0].interval).toBe('15m');
    expect(res15m.candles[0].start_time).toBe(BASE_TS);
    expect(res15m.candles[0].end_time).toBe(BASE_TS + 15 * MIN_US);
    expect(res15m.candles[0].open).toBe(candles1m[0].open);
    expect(res15m.candles[0].close).toBe(candles1m[14].close);
    expect(res15m.candles[0].high).toBe(candles1m[7].high);
    expect(res15m.candles[0].low).toBe(candles1m[3].low);
    expect(Number(res15m.candles[0].volume)).toBeCloseTo(150, 6);

    const res1h = resampleCandlesToTimeframe(candles1m, { target_timeframe: '1h' });
    expect(res1h.output_candle_count).toBe(2);
    expect(res1h.dropped_incomplete_buckets).toBe(1);
    expect(res1h.candles[0].open).toBe(candles1m[0].open);
    expect(res1h.candles[0].close).toBe(candles1m[59].close);
    expect(Number(res1h.candles[0].volume)).toBeCloseTo(600, 6);
  });

  it('3. HistoricalContextReplayer enforces realistic lag boundary (bar i vs i+1) & passes Dual Future-Mutation Zero-Leakage Audit', () => {
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 60; i++) {
      const open = p;
      const close = open + Math.sin(i * 0.25) * 4.0;
      candles.push(
        makeCandle(i, HOUR_US, '1h', open, Math.max(open, close) + 2, Math.min(open, close) - 2, close),
      );
      p = close;
    }

    // Headline published 2 minutes BEFORE bar 25 closes:
    // With realistic +5m lag, it becomes available 3 minutes AFTER bar 25 closes => MUST NOT be visible at bar 25, ONLY at bar 26!
    const pubTs = candles[25].end_time - 2 * MIN_US;
    const baseNews: RawContextItem[] = [
      {
        external_id: 'late-headline',
        source: 'Federal Reserve',
        title: 'Jerome Powell signals unexpected rate cut in emergency remarks',
        published_timestamp_us: pubTs,
        available_timestamp_us: pubTs,
      },
    ];

    const replayer = new HistoricalContextReplayer();
    const out1 = replayer.replay({
      dataset_identity: 'p9-leak-test',
      candles,
      raw_context_items: baseNews,
      target_asset: 'XAUUSD_GOLD',
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });

    expect(out1.audit.causality_verified).toBe(true);
    expect(out1.audit.lag_padded_items_count).toBe(1);
    // Bar 25 MUST have 0 active events because +5m lag pushes availability into bar 26!
    expect(out1.snapshots[25].context_snapshot.total_events_in_window).toBe(0);
    // Bar 26 MUST see the event!
    expect(out1.snapshots[26].context_snapshot.total_events_in_window).toBe(1);

    // Dual Future-Mutation Audit: mutate candles AND inject explosive news strictly after bar 35
    const cutoff = 35;
    const mutatedCandles = candles.map((c, i) =>
      i > cutoff
        ? makeCandle(i, HOUR_US, '1h', 9999, 10500, 9500, 10200, 99999)
        : c,
    );
    const mutatedNews: RawContextItem[] = [
      ...baseNews,
      {
        external_id: 'future-war-shock',
        source: 'Reuters',
        title: 'Massive war escalation and emergency tariff shock rocks markets',
        published_timestamp_us: candles[cutoff + 1].end_time,
        available_timestamp_us: candles[cutoff + 1].end_time,
      },
    ];

    const out2 = replayer.replay({
      dataset_identity: 'p9-leak-test',
      candles: mutatedCandles,
      raw_context_items: mutatedNews,
      target_asset: 'XAUUSD_GOLD',
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });

    // Prefix bars 0..35 MUST be 100% bit-identical!
    for (let i = 0; i <= cutoff; i++) {
      expect(out2.snapshots[i].fused_snapshot_hash).toBe(out1.snapshots[i].fused_snapshot_hash);
    }
    // Overall hash differs because bars > 35 changed
    expect(out2.replay_hash).not.toBe(out1.replay_hash);
  });

  it('4. EventStudyAnalyzer measures pre-event drift vs executable post-event returns, hit-rate, and volatility expansion deterministically', () => {
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 80; i++) {
      const open = p;
      // Flat/calm before bar 20, strong bullish rally after bar 20 (dovish Powell)
      // Calm before bar 50, strong bearish dump after bar 50 (hawkish CPI)
      let delta = 0;
      if (i >= 21 && i <= 32) delta = 8.0;
      if (i >= 51 && i <= 62) delta = -8.5;
      const wick = (i >= 21 && i <= 32) || (i >= 51 && i <= 62) ? 12.0 : 2.0;
      const close = open + delta;
      candles.push(
        makeCandle(i, HOUR_US, '1h', open, Math.max(open, close) + wick, Math.min(open, close) - wick, close),
      );
      p = close;
    }

    const news: RawContextItem[] = [
      {
        external_id: 'ev-dove',
        source: 'Federal Reserve',
        title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
        published_timestamp_us: candles[20].end_time - 10 * MIN_US,
        available_timestamp_us: candles[20].end_time - 5 * MIN_US, // observed cleanly at bar 20 close
      },
      {
        external_id: 'ev-cpi-hot',
        source: 'Bloomberg',
        title: 'US CPI inflation surges hotter than expected pressuring gold',
        published_timestamp_us: candles[50].end_time - 10 * MIN_US,
        available_timestamp_us: candles[50].end_time - 5 * MIN_US, // observed cleanly at bar 50 close
      },
    ];

    const replayer = new HistoricalContextReplayer();
    const replay = replayer.replay({
      dataset_identity: 'p9-event-study',
      candles,
      raw_context_items: news,
      target_asset: 'XAUUSD_GOLD',
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });

    const analyzer = new EventStudyAnalyzer();
    const es1 = analyzer.analyze({
      replay,
      replay_config: { event_study_horizons: [1, 4, 8], event_study_pre_bars: 4 },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });
    const es2 = analyzer.analyze({
      replay,
      replay_config: { event_study_horizons: [1, 4, 8], event_study_pre_bars: 4 },
      fusion_config: { divergence_return_window: 5, zscore_window: 10 },
    });

    expect(es1.event_study_hash).toBe(es2.event_study_hash);
    expect(es1.total_qualifying_events).toBe(2);
    // Before events, price was flat => pre-event signed drift === 0 bps
    expect(es1.overall_pre_event_signed_return_bps).toBe(0);

    // At H=4 bars, both events moved strongly in their predicted direction => 100% hit rate & positive signed return
    const h4 = es1.overall_horizons.find((h) => h.horizon_bars === 4)!;
    expect(h4.sample_count).toBe(2);
    expect(h4.directional_hit_rate).toBe(1);
    expect(h4.mean_signed_return_bps!).toBeGreaterThan(100);
    expect(h4.mean_volatility_expansion_ratio!).toBeGreaterThan(1.0);
    expect(es1.by_category.length).toBeGreaterThanOrEqual(2);
  });
});
