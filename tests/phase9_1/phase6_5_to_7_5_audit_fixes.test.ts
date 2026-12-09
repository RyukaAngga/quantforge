/**
 * QuantForge Phase 9.1 (Bagian 1 — RED-first Regression Suite)
 * Covers all verified HIGH & MEDIUM audit findings across:
 *  - Phase 6.5 (@quantforge/strategy-lab)
 *  - Phase 7   (@quantforge/context-intelligence)
 *  - Phase 7.5 (@quantforge/live-market-adapter)
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  StochRsiCalculator,
  StrategyComparisonArena,
  TechnicalIndicatorEngine,
  TurtleDonchianBreakoutStrategy,
  computeBenjaminiHochbergQValues,
  createMarketExecutionConfig,
  evaluateDeflatedSharpe,
  normalCdf,
  parseAndValidateCandle,
} from '@quantforge/strategy-lab';
import {
  CausalContextIndex,
  DeterministicContextClassifier,
  SourceReliabilityRegistry,
  parseEconomicCalendarCsv,
  parseRssAtomXml,
  parseUtcTimestampToUs,
} from '@quantforge/context-intelligence';
import {
  BinancePublicAdapter,
  parseBinanceKlinesResponse,
  parseBinanceWsKline,
} from '@quantforge/live-market-adapter';

const HOUR_US = 3_600_000_000;
const UTC_DAY_US = 86_400_000_000;
// Exact UTC midnight: 2024-06-01T00:00:00Z
const DAY0_START_US = 1_717_200_000_000_000;

function makeHourlyCandle(
  hourIndex: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100,
): CanonicalCandleEvent {
  const start = DAY0_START_US + hourIndex * HOUR_US;
  const end = start + HOUR_US;
  return {
    event_id: `p91-1h-${hourIndex}`,
    event_type: 'CANDLE',
    provider: 'mock-local',
    instrument: 'XAUUSD',
    interval: '1h',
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

describe('Phase 9.1 (Bagian 1) — Phase 6.5, 7, & 7.5 Audit Bug Fixes', () => {
  it('1. [H-P6.5-1] SessionVwapCalculator anchors to inclusive start_time (23:00-00:00 stays in Day D; 00:00-01:00 resets for Day D+1)', () => {
    const engine = new TechnicalIndicatorEngine();
    // Bar 22: [22:00, 23:00) Day 0 -> tp = 100, vol = 10
    // Bar 23: [23:00, 00:00) Day 0 -> tp = 110, vol = 30 (MUST belong to Day 0, NOT reset early!)
    // Bar 24: [00:00, 01:00) Day 1 -> tp = 200, vol = 5  (MUST reset cleanly to Day 1!)
    const c22 = makeHourlyCandle(22, 100, 100, 100, 100, 10);
    const c23 = makeHourlyCandle(23, 110, 110, 110, 110, 30);
    const c24 = makeHourlyCandle(24, 200, 200, 200, 200, 5);

    const snaps = engine.computeBatch([c22, c23, c24]);
    const day0 = Math.floor(DAY0_START_US / UTC_DAY_US);

    expect(snaps[0].session_vwap.session_day_utc).toBe(day0);
    expect(snaps[1].session_vwap.session_day_utc).toBe(day0);
    expect(snaps[1].session_vwap.cumulative_volume).toBeCloseTo(40, 10);
    expect(snaps[1].session_vwap.vwap).toBeCloseTo(107.5, 10);

    expect(snaps[2].session_vwap.session_day_utc).toBe(day0 + 1);
    expect(snaps[2].session_vwap.cumulative_volume).toBeCloseTo(5, 10);
    expect(snaps[2].session_vwap.vwap).toBeCloseTo(200, 10);
  });

  it('2. [H-P6.5-2 / M3.3 / M3.5 / L3.6 / L3.8] StrategyComparisonArena derives 1h interval_us for Sharpe, StochRSI resets on flat RSI, MultipleTesting rejects NaN, empty volume & prototype preset throw', () => {
    // H-P6.5-2: 1h candles passed with default preset (without manual interval_us) MUST compute finite annualized_sharpe!
    const candles: CanonicalCandleEvent[] = [];
    let p = 2300;
    for (let i = 0; i < 160; i++) {
      const open = p;
      const close = open + Math.sin(i * 0.12) * 14 + (i % 15 === 0 ? 18 : -2);
      candles.push(
        makeHourlyCandle(i, open, Math.max(open, close) + 5, Math.min(open, close) - 5, close, 200),
      );
      p = close;
    }
    const arena = new StrategyComparisonArena();
    const rep = arena.compare({
      dataset_identity: 'p91-1h-sharpe',
      candles,
      strategies: [new TurtleDonchianBreakoutStrategy()],
      horizon: 5,
      execution_config: createMarketExecutionConfig('XAUUSD_GOLD'), // intentionally no manual interval_us!
    });
    expect(rep.leaderboard[0].simulation_result.closed_positions).toBeGreaterThan(0);
    expect(rep.leaderboard[0].simulation_result.time_series_metrics.annualized_sharpe).not.toBeNull();

    // M3.3: StochRsiCalculator resets kSma/dSma across flat RSI regimes (never averages stale pre-flat K values)
    const stoch = new StochRsiCalculator(3, 2, 2);
    stoch.updateFromRsi(40);
    stoch.updateFromRsi(60);
    stoch.updateFromRsi(80); // rawK=100 (1st kSma)
    const beforeFlat = stoch.updateFromRsi(70); // window [60,80,70], rawK=50 -> k=75
    expect(beforeFlat.k).toBeCloseTo(75, 10);
    // Flat regime: 3 consecutive identical RSI=50 -> range=0 -> resets kSma & dSma!
    stoch.updateFromRsi(50);
    stoch.updateFromRsi(50);
    expect(stoch.updateFromRsi(50)).toEqual({ k: null, d: null });
    // First post-flat non-zero range bar MUST warm up fresh (k=null on 1st sample, NOT averaged with old 50!)
    const firstAfterFlat = stoch.updateFromRsi(90);
    expect(firstAfterFlat.k).toBeNull();

    // M3.5: MultipleTestingStats rejects NaN/Infinity instead of silently fabricating 0/1 or leaking NaN
    expect(() => normalCdf(Number.NaN)).toThrow(/INVALID_NORMAL_CDF_INPUT/);
    expect(() =>
      evaluateDeflatedSharpe({
        trade_returns: [0.01, Number.NaN, 0.02],
        n_trials: 5,
        trial_sharpe_variance: 0.25,
      }),
    ).toThrow(/INVALID_TRADE_RETURN/);
    expect(() => computeBenjaminiHochbergQValues([0.01, Number.NaN], 5)).toThrow(/INVALID_P_VALUE/);

    // L3.6: Empty/whitespace volume throws instead of Number("") === 0
    const badVolCandle = { ...makeHourlyCandle(0, 100, 101, 99, 100, 10), volume: '   ' };
    expect(() => parseAndValidateCandle(badVolCandle)).toThrow(/INVALID_CANDLE_VOLUME/);

    // L3.8: Prototype key "toString" throws UNKNOWN_MARKET_PRESET
    expect(() => createMarketExecutionConfig('toString' as never)).toThrow(/UNKNOWN_MARKET_PRESET/);
  });

  it('3. [H-P7-1 / H-P7-3 / M4.5] DeterministicContextClassifier fixes \\bbps\\b collision, "constructor" NaN poisoning, and word-boundary matching ("corporate cuts" / "whacked")', () => {
    const clf = new DeterministicContextClassifier();

    // H-P7-1: "Fed Chair Powell delivers 50 bps rate cut" MUST be global dovish, NOT Indonesia-specific!
    const fed50bps = clf.classify({
      source: 'Reuters',
      title: 'Fed Chair Powell delivers 50 bps rate cut',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US,
    });
    expect(fed50bps.asset_impacts.XAUUSD_GOLD.directional_bias).toBeGreaterThan(0.5);
    expect(fed50bps.asset_impacts.US_EQUITIES.directional_bias).toBeGreaterThan(0.5);
    expect(fed50bps.asset_impacts.CRYPTO.directional_bias).toBeGreaterThan(0.5);
    expect(fed50bps.asset_impacts.FOREX_USD.directional_bias).toBeLessThan(-0.5);

    // Explicit BPS RI Indonesia macro release still maps as Indonesia-specific!
    const bpsRi = clf.classify({
      source: 'BPS',
      title: 'Badan Pusat Statistik mencatat inflasi Indonesia melandai',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US,
    });
    expect(bpsRi.asset_impacts.ID_EQUITIES.relevance).toBe(1);

    // H-P7-3: "constructor" near "recession" MUST NOT produce NaN!
    const ctorNews = clf.classify({
      source: 'Reuters',
      title: 'Major home constructor warns of recession ahead',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US,
    });
    expect(Number.isFinite(ctorNews.raw_sentiment)).toBe(true);
    expect(Number.isFinite(ctorNews.asset_impacts.US_EQUITIES.directional_bias)).toBe(true);

    // H-P7-3: SourceReliabilityRegistry("constructor") MUST fall back to unknown source, NOT Object prototype!
    const reg = new SourceReliabilityRegistry();
    const ctorSrc = reg.assess('constructor', 'Market update');
    expect(ctorSrc.source_tier).toBe('UNKNOWN');
    expect(Number.isFinite(ctorSrc.reliability_score)).toBe(true);

    // M4.5: Word-boundary matching prevents substring collisions
    const corpCuts = clf.classify({
      source: 'Reuters',
      title: 'Apple corporate cuts capex while tech stocks whacked in afternoon trade',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US,
    });
    expect(corpCuts.matched_rules).not.toContain('RATE_CUT');
    expect(corpCuts.matched_rules).not.toContain('EXCHANGE_HACK');
  });

  it('4. [H-P7-2 / M4.4 / M4.6 / M4.7] CausalContextIndex addMany permutation-invariance, CSV blank actual/forecast rejection, RSS < > preservation, and UtcTimestampParser bounds', () => {
    const clf = new DeterministicContextClassifier();
    const e1 = clf.classify({
      external_id: 'rev-1',
      source: 'Reuters',
      title: 'Market awaits Fed decision',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US,
    });
    const e2 = clf.classify({
      external_id: 'rev-1',
      source: 'Reuters',
      title: 'Fed Chair Powell signals unexpected rate cut',
      published_timestamp_us: DAY0_START_US,
      available_timestamp_us: DAY0_START_US + 300_000_000,
    });

    // H-P7-2: addMany([e2, e1]) MUST produce identical revision record as addMany([e1, e2])!
    const idxFwd = new CausalContextIndex();
    idxFwd.addMany([e1, e2]);
    const idxRev = new CausalContextIndex();
    idxRev.addMany([e2, e1]);
    expect(idxRev.detectedRevisions).toEqual(idxFwd.detectedRevisions);
    expect(idxRev.detectedRevisions.length).toBe(1);

    // M4.4: Blank actual cell in calendar CSV MUST throw (NOT parse as 0!)
    const badCsv = [
      'published_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish',
      '2024-06-01T12:30:00Z,bls,US,US CPI YoY,,3.2,3.1,true',
    ].join('\n');
    expect(() => parseEconomicCalendarCsv(badCsv)).toThrow(/INVALID_CALENDAR_CSV/);

    const badPrevCsv = [
      'published_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish',
      '2024-06-01T12:30:00Z,bls,US,US CPI YoY,3.4,3.2,N/A,true',
    ].join('\n');
    expect(() => parseEconomicCalendarCsv(badPrevCsv)).toThrow(/INVALID_CALENDAR_CSV/);

    // M4.6: RSS XML with &lt; / &gt; mathematical comparisons MUST NOT be stripped as HTML tags!
    const xml = `
      <rss><channel><item>
        <guid>rss-cmp-1</guid>
        <title>US CPI &lt; 3% while GDP &gt; 2% &amp;lt;tag&amp;gt;</title>
        <description>&lt;p&gt;Inflation cools&lt;/p&gt;</description>
        <pubDate>Sat, 01 Jun 2024 12:00:00 GMT</pubDate>
      </item></channel></rss>
    `;
    const parsedRss = parseRssAtomXml(xml, { default_source: 'Reuters' });
    expect(parsedRss[0].title).toContain('US CPI < 3% while GDP > 2%');

    // M4.7: Numeric timestamp overflow & 10-digit Unix seconds handling
    expect(() => parseUtcTimestampToUs('9999999999999')).toThrow(/INVALID_UTC_TIMESTAMP/);
    expect(parseUtcTimestampToUs('1717200000')).toBe(1_717_200_000_000_000); // 10-digit seconds -> us
    expect(parseUtcTimestampToUs('1717200000000')).toBe(1_717_200_000_000_000); // 13-digit ms -> us
    expect(parseUtcTimestampToUs('1717200000000000')).toBe(1_717_200_000_000_000); // 16-digit us -> us
  });

  it('5. [M5.1 / M5.2 / M5.3 / L5.4] BinancePublicParsers & BinancePublicAdapter reject malformed WS kline, empty volume "", prototype interval, and invalid WS symbol', async () => {
    // M5.3: Prototype interval "toString" throws UNSUPPORTED_INTERVAL
    expect(() =>
      parseBinanceKlinesResponse({
        raw_klines: [],
        symbol: 'BTCUSDT',
        interval: 'toString' as never,
        server_time_ms: 1_717_200_000_000,
        receipt_time_us: 1_717_200_000_000_000,
      }),
    ).toThrow(/UNSUPPORTED_INTERVAL/);

    // M5.1 & M5.2: Malformed WS kline (bad k.t, empty volume "", bad k.n, bad receiptTimestampUs) throws
    expect(() =>
      parseBinanceWsKline(
        {
          e: 'kline',
          s: 'BTCUSDT',
          k: { t: Number.NaN, T: 1000, i: '1h', o: '100', h: '101', l: '99', c: '100', v: '10', q: '1000', n: 5, x: true },
        },
        DAY0_START_US,
      ),
    ).toThrow(/INVALID_WS_KLINE/);

    expect(() =>
      parseBinanceWsKline(
        {
          e: 'kline',
          s: 'BTCUSDT',
          k: { t: 1_717_200_000_000, T: 1_717_203_599_999, i: '1h', o: '100', h: '101', l: '99', c: '100', v: '', q: '1000', n: 5, x: true },
        },
        DAY0_START_US,
      ),
    ).toThrow(/INVALID_VOLUME/);

    expect(() =>
      parseBinanceWsKline(
        {
          e: 'kline',
          s: '',
          k: { t: 1_717_200_000_000, T: 1_717_203_599_999, i: '1h', o: '100', h: '101', l: '99', c: '100', v: '10', q: '1000', n: 5, x: true },
        },
        DAY0_START_US,
      ),
    ).toThrow(/INVALID_WS_KLINE/);

    // M5.3: BinancePublicAdapter WS methods reject malicious/invalid symbol & interval
    const adapter = new BinancePublicAdapter();
    await expect(
      adapter.sampleRealtimeBookTicker({ symbol: 'btc/../../evil', duration_ms: 100 }),
    ).rejects.toThrow(/INVALID_SYMBOL/);
    expect(() =>
      adapter.streamClosedKlines({
        symbol: 'BTCUSDT',
        interval: 'toString' as never,
        on_closed_candle: () => {},
      }),
    ).toThrow(/UNSUPPORTED_INTERVAL/);
  });
});
