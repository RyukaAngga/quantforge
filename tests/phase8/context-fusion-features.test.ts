/**
 * QuantForge Phase 8 (Bagian 1 — 50% Pertama)
 * Context-Aware Feature Fusion Engine, Liveblog Guard & Headline-vs-Body Weighting,
 * Sentiment-Price Divergence, 7-State Regime Classifier, Past-Only Z-Score Normalization,
 * Dual Zero-Leakage Future-Mutation Audit (Candles + News), & Static Boundary Audit.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { DeterministicContextClassifier } from '@quantforge/context-intelligence';
import type { MarketContextSnapshot, RawContextItem } from '@quantforge/context-intelligence';
import {
  ContextAwareFeatureEngine,
  FUSED_FEATURE_NAMES,
  classifyContextRegime,
  computeSentimentPriceDivergence,
  createContextFusionConfig,
  isMultiTopicLiveblog,
  sanitizeAndClassifyContextBatch,
} from '@quantforge/context-fusion';

const HOUR_US = 3_600_000_000;
const BASE_TS = 1_714_521_600_000_000; // 2024-05-01T00:00:00Z

function makeHourlyCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1000,
): CanonicalCandleEvent {
  const endTime = BASE_TS + (idx + 1) * HOUR_US;
  return {
    event_id: `p8-1h-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: '1h',
    start_time: endTime - HOUR_US,
    end_time: endTime,
    open: open.toFixed(6),
    high: high.toFixed(6),
    low: low.toFixed(6),
    close: close.toFixed(6),
    volume: volume.toFixed(4),
    quote_volume: (close * volume).toFixed(4),
    trade_count: 100,
    is_closed: true,
    timestamps: { event_time: endTime, ingest_time: endTime, receive_time: endTime },
  };
}

function makeMockContextSnapshot(
  overrides: Partial<MarketContextSnapshot>,
): Readonly<MarketContextSnapshot> {
  return {
    timestamp_us: BASE_TS,
    target_asset: 'XAUUSD_GOLD',
    context_config_hash: '0'.repeat(64),
    total_events_in_window: 3,
    unique_narratives_in_window: 3,
    total_echo_count: 0,
    policy_leader_speech_count: 0,
    asset_sentiment_score: 0,
    raw_market_sentiment: 0,
    emotions: { fear: 0, greed: 0, optimism: 0, panic: 0, uncertainty: 0 },
    fear_greed_index: 50,
    geopolitical_risk_index: 0,
    macro_surprise_index: 0,
    leader_shock_intensity: 0,
    viral_velocity_ratio: 1,
    is_viral_burst: false,
    source_consensus: 0.8,
    context_confidence: 0.7,
    dominant_category: 'GENERAL_MARKET_NEWS',
    top_event_ids: [],
    snapshot_hash: 'a'.repeat(64),
    ...overrides,
  };
}

describe('Phase 8 (Bagian 1) — Context-Aware Feature Fusion & Headline/Body Sanitizer', () => {
  it('1. Multi-Topic Liveblog Guard & Headline-vs-Body Weighting eliminate Phase 7.5 Test #3 false trigger', () => {
    const clf = new DeterministicContextClassifier();
    const cfg = createContextFusionConfig(); // default: liveblog_policy='HEADLINE_ONLY', 0.80 / 0.20

    const coinDeskLiveblog: RawContextItem = {
      external_id: 'cd-live-1',
      source: 'coindesk',
      title: 'Live updates: Bitcoin rises from lows as Anthropic bans Claude from working on cryptography break',
      body: 'Markets digested comments about a potential central bank rate hike earlier today.',
      published_timestamp_us: BASE_TS,
      available_timestamp_us: BASE_TS,
    };

    const neutralHeadlineNoisyBody: RawContextItem = {
      external_id: 'reg-1',
      source: 'reuters',
      title: 'Quarterly industry sustainability report published',
      body: 'Analysts briefly referenced an earlier rate hike cycle in paragraph ten.',
      published_timestamp_us: BASE_TS,
      available_timestamp_us: BASE_TS,
    };

    const genuineHeadline: RawContextItem = {
      external_id: 'fed-1',
      source: 'Federal Reserve',
      title: 'Fed Chair Jerome Powell remarks warn rates will stay higher for longer',
      body: 'Press conference summary confirms hawkish stance.',
      published_timestamp_us: BASE_TS,
      available_timestamp_us: BASE_TS,
    };

    expect(isMultiTopicLiveblog(coinDeskLiveblog)).toBe(true);
    expect(isMultiTopicLiveblog(genuineHeadline)).toBe(false);

    const res = sanitizeAndClassifyContextBatch(
      [coinDeskLiveblog, neutralHeadlineNoisyBody, genuineHeadline],
      clf,
      cfg,
    );

    expect(res.stats.liveblogs_detected).toBe(1);
    expect(res.stats.liveblog_bodies_stripped).toBe(1);
    expect(res.stats.body_only_dampened_count).toBe(1);

    // Liveblog body was stripped -> ZERO false RATE_HIKE!
    expect(res.events[0].category).toBe('GENERAL_MARKET_NEWS');
    expect(res.events[0].raw_sentiment).toBe(0);
    expect(res.events[0].matched_rules).toEqual([]);

    // Neutral headline + noisy body -> dampened to 20% body weight AND keeps neutral category!
    expect(res.events[1].category).toBe('GENERAL_MARKET_NEWS');
    expect(Math.abs(res.events[1].raw_sentiment)).toBeLessThan(0.2);

    // Genuine Powell speech headline -> full strong POLICY_LEADER_SPEECH preserved!
    expect(res.events[2].category).toBe('POLICY_LEADER_SPEECH');
    expect(res.events[2].is_policy_leader_speech).toBe(true);
    expect(res.events[2].asset_impacts.XAUUSD_GOLD.directional_bias).toBeLessThan(-0.5);

    // DROP policy excludes multi-topic liveblogs completely
    const dropCfg = createContextFusionConfig({ liveblog_policy: 'DROP' });
    const dropRes = sanitizeAndClassifyContextBatch([coinDeskLiveblog, genuineHeadline], clf, dropCfg);
    expect(dropRes.stats.liveblogs_dropped).toBe(1);
    expect(dropRes.events.length).toBe(1);
  });

  it('2. Analytical Sentiment-Price Divergence & all 7 deterministic ContextRegimeLabel states', () => {
    // Bullish context (+0.8, conf 0.9 => +0.72) while price fell sharply => strong positive divergence
    const bullDiv = computeSentimentPriceDivergence({
      asset_sentiment: 0.8,
      context_confidence: 0.9,
      current_close: 1950,
      past_close: 2050,
      atr_pct: 0.005,
      return_window: 15,
    })!;
    const expectedPriceMove = Math.tanh(Math.log(1950 / 2050) / (0.005 * Math.sqrt(15)));
    expect(bullDiv).toBeCloseTo(0.72 - expectedPriceMove, 5);
    expect(bullDiv).toBeGreaterThan(1.4);

    // Bearish context (-0.8, conf 0.9 => -0.72) while price rallied sharply => strong negative divergence
    const bearDiv = computeSentimentPriceDivergence({
      asset_sentiment: -0.8,
      context_confidence: 0.9,
      current_close: 2150,
      past_close: 2050,
      atr_pct: 0.005,
      return_window: 15,
    })!;
    expect(bearDiv).toBeLessThan(-1.4);

    // Warm-up guard returns null
    expect(
      computeSentimentPriceDivergence({
        asset_sentiment: 0.5,
        context_confidence: 0.5,
        current_close: 2000,
        past_close: null,
        atr_pct: 0.005,
        return_window: 15,
      }),
    ).toBeNull();

    // All 7 ContextRegimeLabel states
    const cfg = createContextFusionConfig();
    expect(classifyContextRegime(makeMockContextSnapshot({ leader_shock_intensity: 0.75 }), cfg)).toBe(
      'LEADER_SHOCK_TURBULENCE',
    );
    expect(classifyContextRegime(makeMockContextSnapshot({ geopolitical_risk_index: 0.70 }), cfg)).toBe(
      'GEOPOLITICAL_SAFE_HAVEN',
    );
    expect(
      classifyContextRegime(
        makeMockContextSnapshot({
          is_viral_burst: true,
          emotions: { fear: 0.6, greed: 0, optimism: 0, panic: 0.65, uncertainty: 0.5 },
        }),
        cfg,
      ),
    ).toBe('VIRAL_PANIC');
    expect(
      classifyContextRegime(
        makeMockContextSnapshot({
          is_viral_burst: true,
          emotions: { fear: 0, greed: 0.7, optimism: 0.6, panic: 0, uncertainty: 0.1 },
        }),
        cfg,
      ),
    ).toBe('VIRAL_EUPHORIA');
    expect(
      classifyContextRegime(
        makeMockContextSnapshot({ context_confidence: 0.6, asset_sentiment_score: 0.45 }),
        cfg,
      ),
    ).toBe('RISK_ON_BULLISH');
    expect(
      classifyContextRegime(
        makeMockContextSnapshot({ context_confidence: 0.6, asset_sentiment_score: -0.45 }),
        cfg,
      ),
    ).toBe('RISK_OFF_DEFENSIVE');
    expect(
      classifyContextRegime(
        makeMockContextSnapshot({ context_confidence: 0.1, asset_sentiment_score: 0.8 }),
        cfg,
      ),
    ).toBe('NEUTRAL_LOW_CONFIDENCE');
  });

  it('3. Past-only Z-score normalization (strictly [t-W, t-1]) & Dual Zero-Leakage Future-Mutation Audit (Candles + News)', () => {
    const candles: CanonicalCandleEvent[] = [];
    let price = 2300;
    for (let i = 0; i < 120; i++) {
      const o = price;
      const c = o + Math.sin(i * 0.25) * 6 + (i < 60 ? 1.2 : -0.9);
      candles.push(makeHourlyCandle(i, o, Math.max(o, c) + 4, Math.min(o, c) - 4, c));
      price = c;
    }

    const baseNews: RawContextItem[] = [
      {
        external_id: 'n-early',
        source: 'Reuters',
        title: 'Inflation cools modestly supporting gold bullion',
        published_timestamp_us: candles[10].end_time,
        available_timestamp_us: candles[10].end_time,
      },
      {
        external_id: 'n-mid',
        source: 'Bloomberg',
        title: 'Middle East war escalates after missile strike',
        published_timestamp_us: candles[45].end_time,
        available_timestamp_us: candles[45].end_time,
      },
    ];

    // Simultaneously mutate future candles [70..119] AND inject huge future Powell/Tariff news at bar 70!
    const mutatedCandles = candles.map((c, idx) =>
      idx >= 70
        ? makeHourlyCandle(idx, Number(c.open) * 4, Number(c.high) * 5, Number(c.low) * 2, Number(c.close) * 4.5, 9000)
        : c,
    );
    const mutatedNews: RawContextItem[] = [
      ...baseNews,
      {
        external_id: 'future-powell',
        source: 'Federal Reserve',
        title: 'Fed Chair Jerome Powell announces emergency rate hike in speech',
        published_timestamp_us: candles[70].end_time,
        available_timestamp_us: candles[70].end_time,
      },
    ];

    const engine = new ContextAwareFeatureEngine({
      fusion_config: {
        divergence_return_window: 10,
        sentiment_momentum_window: 5,
        zscore_window: 10,
      },
    });

    const outA = engine.computeBatch({
      candles,
      raw_context_items: baseNews,
      target_asset: 'XAUUSD_GOLD',
    });
    const outB = engine.computeBatch({
      candles: mutatedCandles,
      raw_context_items: mutatedNews,
      target_asset: 'XAUUSD_GOLD',
    });

    // Prefix [0..69] MUST be 100% bit-identical despite massive future candle + news mutations!
    expect(outA.snapshots.slice(0, 70).map((s) => s.fused_snapshot_hash)).toEqual(
      outB.snapshots.slice(0, 70).map((s) => s.fused_snapshot_hash),
    );

    // Past-only Z-score warm-up strictly marked INSUFFICIENT_HISTORY (null, NOT coerced to 0.0!)
    expect(outA.snapshots[0].normalization_statuses.ctx_asset_sentiment).toBe('INSUFFICIENT_HISTORY');
    expect(outA.snapshots[0].normalized_features.ctx_asset_sentiment).toBeNull();
    expect(outA.snapshots[9].normalization_statuses.ctx_asset_sentiment).toBe('INSUFFICIENT_HISTORY');
    expect(outA.snapshots[10].normalization_statuses.ctx_asset_sentiment).toBe('NORMALIZED');
    expect(outA.snapshots[10].normalized_features.ctx_asset_sentiment).not.toBeNull();

    // After warm-up (bar 46), all 18 fused features exist and snapshots are deeply frozen
    const s46 = outA.snapshots[46];
    expect(FUSED_FEATURE_NAMES.length).toBe(18);
    expect(s46.raw_features.ctx_sentiment_momentum).not.toBeNull();
    expect(s46.raw_features.ctx_sentiment_price_divergence).not.toBeNull();
    expect(s46.raw_features.ctx_catalyst_volatility_interaction).not.toBeNull();
    expect(s46.regime).toBe('GEOPOLITICAL_SAFE_HAVEN');
    expect(Object.isFrozen(s46)).toBe(true);
    expect(Object.isFrozen(s46.raw_features)).toBe(true);

    // 2-run bit-identical replay
    const outA2 = engine.computeBatch({
      candles,
      raw_context_items: baseNews,
      target_asset: 'XAUUSD_GOLD',
    });
    expect(outA2.batch_hash).toBe(outA.batch_hash);
  });

  it('4. Strict Config Validation, Hash Sensitivity, and Static Boundary Audit', () => {
    const c1 = createContextFusionConfig();
    const c2 = createContextFusionConfig({ headline_weight: 0.70, body_weight: 0.30 });
    expect(c1.fusion_config_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(c1.fusion_config_hash).not.toBe(c2.fusion_config_hash);

    expect(() =>
      createContextFusionConfig({ headline_weight: 0.70, body_weight: 0.50 }),
    ).toThrow(/INVALID_FUSION_CONFIG/);
    expect(() => createContextFusionConfig({ zscore_window: 1 })).toThrow(/INVALID_FUSION_CONFIG/);

    const srcDir = resolve(process.cwd(), 'services/context-fusion/src');
    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) tsFiles.push(full);
      }
    };
    walk(srcDir);
    expect(tsFiles.length).toBeGreaterThanOrEqual(6);

    const forbidden: readonly { name: string; regex: RegExp }[] = [
      { name: 'Date.now()', regex: /\bDate\.now\s*\(/ },
      { name: 'new Date()', regex: /\bnew\s+Date\b/ },
      { name: 'Math.random()', regex: /\bMath\.random\s*\(/ },
      { name: 'localeCompare()', regex: /\.localeCompare\s*\(/ },
      { name: 'network APIs', regex: /\b(fetch\s*\(|node:http|node:https|node:net|node:tls|node:dns|WebSocket)\b/ },
      { name: 'AI/exchange SDKs', regex: /\b(openai|anthropic|@google\/genai|openrouter|ccxt)\b/i },
    ];
    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        expect(rule.regex.test(text), `Forbidden "${rule.name}" found in ${file}`).toBe(false);
      }
    }
  });
});
