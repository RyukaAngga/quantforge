/**
 * QuantForge Phase 7 (Bagian 1 — 50% Pertama)
 * Deterministic Local NLP Classifier, Source Reliability, Multi-Asset Cross-Market Mechanics
 * (Crypto, XAUUSD Gold, Forex USD, US Equities, ID Equities/IHSG), Policy Leader Speeches
 * (Powell / US President / BI Governor), & Offline Local Adapters (JSONL, CSV, RSS/Atom).
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DeterministicContextClassifier,
  SourceReliabilityRegistry,
  parseEconomicCalendarCsv,
  parseJsonlContextArchive,
  parseRssAtomXml,
  parseUtcTimestampToUs,
} from '@quantforge/context-intelligence';

const TS_2024_05_01_18_30_UTC = 1_714_588_200_000_000; // 2024-05-01T18:30:00Z exact

describe('Phase 7 (Bagian 1) — Context NLP, Source Reliability & Local Intake Adapters', () => {
  it('1. Policy Leader Speeches (Fed Chair Powell & US President Trump): cross-asset macro mechanics', () => {
    const clf = new DeterministicContextClassifier();

    // (a) Hawkish Powell FOMC speech: USD UP, Gold/US Equities/ID Equities/Crypto DOWN
    const powellHawk = clf.classify({
      source: 'Federal Reserve',
      title: 'Fed Chair Jerome Powell remarks warn rates will stay higher for longer',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC + 5_000_000,
    });
    expect(powellHawk.category).toBe('POLICY_LEADER_SPEECH');
    expect(powellHawk.is_policy_leader_speech).toBe(true);
    expect(powellHawk.detected_leaders).toContain('FED_CHAIR_POWELL');
    expect(powellHawk.asset_impacts.FOREX_USD.directional_bias).toBeGreaterThan(0.5);
    expect(powellHawk.asset_impacts.XAUUSD_GOLD.directional_bias).toBeLessThan(-0.5);
    expect(powellHawk.asset_impacts.US_EQUITIES.directional_bias).toBeLessThan(-0.5);
    expect(powellHawk.asset_impacts.ID_EQUITIES.directional_bias).toBeLessThan(-0.5);
    expect(powellHawk.asset_impacts.CRYPTO.directional_bias).toBeLessThan(-0.5);
    expect(powellHawk.asset_impacts.XAUUSD_GOLD.shock_intensity).toBeGreaterThan(0.7);
    expect(Object.isFrozen(powellHawk)).toBe(true);

    // (b) Dovish Powell speech: USD DOWN, Gold/US Equities/ID Equities/Crypto UP
    const powellDove = clf.classify({
      source: 'Reuters',
      title: 'Jerome Powell signals unexpected rate cut in Jackson Hole speech',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(powellDove.category).toBe('POLICY_LEADER_SPEECH');
    expect(powellDove.asset_impacts.FOREX_USD.directional_bias).toBeLessThan(-0.5);
    expect(powellDove.asset_impacts.XAUUSD_GOLD.directional_bias).toBeGreaterThan(0.5);
    expect(powellDove.asset_impacts.US_EQUITIES.directional_bias).toBeGreaterThan(0.5);
    expect(powellDove.asset_impacts.ID_EQUITIES.directional_bias).toBeGreaterThan(0.5);
    expect(powellDove.asset_impacts.CRYPTO.directional_bias).toBeGreaterThan(0.5);

    // (c) US President Tariff Escalation speech: Gold safe-haven UP, USD UP, US & ID Equities DOWN
    const trumpTariff = clf.classify({
      source: 'White House',
      title: 'President Trump announces new tariffs escalating global trade war',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(trumpTariff.category).toBe('POLICY_LEADER_SPEECH');
    expect(trumpTariff.detected_leaders).toContain('US_PRESIDENT_WHITE_HOUSE');
    expect(trumpTariff.asset_impacts.XAUUSD_GOLD.directional_bias).toBeGreaterThan(0.4);
    expect(trumpTariff.asset_impacts.FOREX_USD.directional_bias).toBeGreaterThan(0.2);
    expect(trumpTariff.asset_impacts.US_EQUITIES.directional_bias).toBeLessThan(-0.5);
    expect(trumpTariff.asset_impacts.ID_EQUITIES.directional_bias).toBeLessThan(-0.5);
    expect(trumpTariff.geopolitical_risk_score).toBeGreaterThan(0.6);

    // (d) US President Pro-Crypto speech: Crypto strongly UP
    const trumpCrypto = clf.classify({
      source: 'Bloomberg',
      title: 'President Trump speech announces strategic bitcoin reserve and pro-crypto policy',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(trumpCrypto.category).toBe('POLICY_LEADER_SPEECH');
    expect(trumpCrypto.asset_impacts.CRYPTO.directional_bias).toBeGreaterThan(0.75);
    expect(trumpCrypto.detected_symbols).toContain('BTC');
  });

  it('2. Indonesian Equities (IHSG/IDX/Bank Indonesia/Rupiah) & US Equities bilingual classification', () => {
    const clf = new DeterministicContextClassifier();

    const idBull = clf.classify({
      source: 'Kontan',
      title: 'Gubernur Bank Indonesia Perry Warjiyo pangkas suku bunga, rupiah menguat dan asing net buy IHSG BBCA',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(idBull.detected_leaders).toContain('BI_GOVERNOR');
    expect(idBull.source_reliability.source_tier).toBe('TIER_2_ESTABLISHED_MEDIA');
    expect(idBull.asset_impacts.ID_EQUITIES.relevance).toBe(1.0);
    expect(idBull.asset_impacts.ID_EQUITIES.directional_bias).toBeGreaterThan(0.65);
    expect(idBull.detected_symbols).toEqual(expect.arrayContaining(['IHSG', 'BBCA', 'USDIDR']));

    const idBear = clf.classify({
      source: 'CNBC Indonesia',
      title: 'Rupiah melemah tajam, asing net sell membuat IHSG anjlok',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(idBear.asset_impacts.ID_EQUITIES.directional_bias).toBeLessThan(-0.55);
    expect(idBear.emotions.fear).toBeGreaterThan(0.5);

    const usEqBull = clf.classify({
      source: 'WSJ',
      title: 'Nvidia NVDA beats estimates as S&P 500 rallies to all-time high',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(usEqBull.category).toBe('CORPORATE_EARNINGS');
    expect(usEqBull.asset_impacts.US_EQUITIES.directional_bias).toBeGreaterThan(0.5);
    expect(usEqBull.detected_symbols).toEqual(expect.arrayContaining(['NVDA', 'SPY']));
  });

  it('3. Geopolitical Safe-Haven Divergence (Gold vs Risk Assets) & Negation Flip', () => {
    const clf = new DeterministicContextClassifier();

    const warShock = clf.classify({
      source: 'Reuters',
      title: 'Middle East war escalates after sudden missile strike',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(warShock.category).toBe('GEOPOLITICAL_RISK');
    expect(warShock.geopolitical_risk_score).toBeGreaterThan(0.85);
    expect(warShock.emotions.panic).toBeGreaterThan(0.75);
    expect(warShock.asset_impacts.XAUUSD_GOLD.directional_bias).toBeGreaterThan(0.75);
    expect(warShock.asset_impacts.US_EQUITIES.directional_bias).toBeLessThan(-0.65);
    expect(warShock.asset_impacts.ID_EQUITIES.directional_bias).toBeLessThan(-0.65);
    expect(warShock.asset_impacts.CRYPTO.directional_bias).toBeLessThan(-0.65);

    const ceasefire = clf.classify({
      source: 'Reuters',
      title: 'Ceasefire agreement reached easing regional conflict',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(ceasefire.asset_impacts.XAUUSD_GOLD.directional_bias).toBeLessThan(-0.4);
    expect(ceasefire.asset_impacts.US_EQUITIES.directional_bias).toBeGreaterThan(0.5);
    expect(ceasefire.asset_impacts.ID_EQUITIES.directional_bias).toBeGreaterThan(0.5);

    // Negation handling: "rules out rate hike" flips polarity opposite to "rate hike"
    const hike = clf.classify({
      source: 'Bloomberg',
      title: 'Fed signals emergency rate hike',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    const rulesOutHike = clf.classify({
      source: 'Bloomberg',
      title: 'Fed Chair Powell rules out rate hike',
      published_timestamp_us: TS_2024_05_01_18_30_UTC,
      available_timestamp_us: TS_2024_05_01_18_30_UTC,
    });
    expect(hike.raw_sentiment).toBeLessThan(-0.5);
    expect(rulesOutHike.raw_sentiment).toBeGreaterThan(0.3);
    expect(rulesOutHike.matched_rules).toContain('NEG:RATE_HIKE');
  });

  it('4. SourceReliabilityRegistry tier ordering, unknown floor, and rumor/clickbait penalty', () => {
    const reg = new SourceReliabilityRegistry();
    const fed = reg.assess('Federal Reserve', 'FOMC policy statement');
    const bi = reg.assess('Bank Indonesia', 'Hasil RDG BI bulanan');
    const kontan = reg.assess('Kontan', 'IHSG menguat di sesi siang');
    const glassnode = reg.assess('Glassnode', 'BTC exchange outflows rise');
    const xSocial = reg.assess('Twitter', 'BTC chart update');
    const unknown = reg.assess('Random Blog XYZ', 'Market thoughts');
    const hypeSpam = reg.assess('Twitter', 'UNCONFIRMED RUMOR 1000X GUARANTEED PROFIT NOW!!!');

    expect(fed.reliability_score).toBe(1.0);
    expect(bi.source_tier).toBe('TIER_1_OFFICIAL');
    expect(fed.reliability_score).toBeGreaterThan(kontan.reliability_score);
    expect(kontan.reliability_score).toBeGreaterThan(glassnode.reliability_score);
    expect(glassnode.reliability_score).toBeGreaterThan(xSocial.reliability_score);
    expect(unknown.source_tier).toBe('UNKNOWN');
    expect(unknown.reliability_score).toBe(0.25);

    expect(hypeSpam.clickbait_penalty).toBeGreaterThan(0.4);
    expect(hypeSpam.reliability_score).toBe(0.05);
    expect(hypeSpam.penalty_reasons).toEqual(
      expect.arrayContaining(['RUMOR_UNCONFIRMED', 'HYPE_SHILL_CLICKBAIT', 'EXCESSIVE_PUNCTUATION', 'EXCESSIVE_ALL_CAPS']),
    );
  });

  it('5. Pure-integer UTC parser & Local Adapters (JSONL, Economic Calendar CSV, RSS 2.0 & Atom 1.0 XML) + causality guard', () => {
    // Pure UTC timestamp parsing across ISO-8601, offsets (WIB +07:00, EDT -04:00), leap day, RFC-2822
    expect(parseUtcTimestampToUs('2024-05-01T18:30:00Z')).toBe(TS_2024_05_01_18_30_UTC);
    expect(parseUtcTimestampToUs('2024-05-02T01:30:00+07:00')).toBe(TS_2024_05_01_18_30_UTC);
    expect(parseUtcTimestampToUs('2024-05-01T14:30:00-04:00')).toBe(TS_2024_05_01_18_30_UTC);
    expect(parseUtcTimestampToUs('Wed, 01 May 2024 18:30:00 GMT')).toBe(TS_2024_05_01_18_30_UTC);
    expect(parseUtcTimestampToUs('2024-02-29T00:00:00Z')).toBe(1_709_164_800_000_000);

    // JSONL archive adapter
    const jsonl = [
      JSON.stringify({
        external_id: 'n1',
        source: 'Reuters',
        title: 'Spot Bitcoin ETF approved by SEC',
        published_utc: '2024-05-01T18:30:00Z',
      }),
      JSON.stringify({
        external_id: 'n2',
        source: 'Kontan',
        title: 'Asing net buy IHSG di penutupan',
        published_utc: '2024-05-01T10:00:00Z',
        available_utc: '2024-05-01T10:02:00Z',
      }),
    ].join('\n');
    const jsonlItems = parseJsonlContextArchive(jsonl, { default_availability_lag_us: 30_000_000 });
    expect(jsonlItems.length).toBe(2);
    expect(jsonlItems[0].available_timestamp_us).toBe(TS_2024_05_01_18_30_UTC + 30_000_000);
    expect(jsonlItems[1].available_timestamp_us - jsonlItems[1].published_timestamp_us).toBe(120_000_000);

    // Economic Calendar CSV adapter -> Macro surprise scoring
    const csv = [
      'published_utc,available_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish',
      '2024-05-15T12:30:00Z,2024-05-15T12:30:05Z,bls,US,US CPI YoY,3.8,3.4,3.5,true',
      '2024-05-22T07:20:00Z,2024-05-22T07:20:10Z,bank_indonesia,ID,BI-Rate,6.00,6.25,6.25,true',
    ].join('\n');
    const calItems = parseEconomicCalendarCsv(csv);
    expect(calItems.length).toBe(2);
    const clf = new DeterministicContextClassifier();
    const usCpiHot = clf.classify(calItems[0]);
    expect(usCpiHot.macro_release!.normalized_surprise).toBeGreaterThan(0.2);
    expect(usCpiHot.asset_impacts.FOREX_USD.directional_bias).toBeGreaterThan(0.3);
    expect(usCpiHot.asset_impacts.XAUUSD_GOLD.directional_bias).toBeLessThan(-0.3);
    expect(usCpiHot.asset_impacts.ID_EQUITIES.directional_bias).toBeLessThan(-0.3);

    // RSS 2.0 & Atom 1.0 XML parser
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><title>Fed Press Releases</title>
        <item>
          <guid>fed-001</guid>
          <title><![CDATA[Federal Reserve Chair Powell Remarks on Rate Cut Path]]></title>
          <description>&lt;p&gt;Inflation cools toward 2% target.&lt;/p&gt;</description>
          <pubDate>Wed, 01 May 2024 18:30:00 GMT</pubDate>
        </item>
      </channel></rss>`;
    const rssItems = parseRssAtomXml(rssXml, {
      default_source: 'federal_reserve',
      default_availability_lag_us: 15_000_000,
    });
    expect(rssItems.length).toBe(1);
    expect(rssItems[0].published_timestamp_us).toBe(TS_2024_05_01_18_30_UTC);
    expect(rssItems[0].available_timestamp_us).toBe(TS_2024_05_01_18_30_UTC + 15_000_000);
    expect(rssItems[0].body).toBe('Inflation cools toward 2% target.');

    // Strict causality violation (available < published) MUST throw
    expect(() =>
      clf.classify({
        source: 'Reuters',
        title: 'Future leak test',
        published_timestamp_us: TS_2024_05_01_18_30_UTC,
        available_timestamp_us: TS_2024_05_01_18_30_UTC - 1,
      }),
    ).toThrow(/INVALID_CONTEXT_TIMESTAMP_CAUSALITY/);
  });

  it('6. Static Boundary Audit: zero Date.now, new Date, Math.random, localeCompare, or network/AI SDKs in context-intelligence', () => {
    const srcDir = resolve(process.cwd(), 'services/context-intelligence/src');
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
      { name: 'AI/exchange SDKs', regex: /\b(openai|anthropic|@google\/genai|openrouter|ccxt|binance-api)\b/i },
    ];

    for (const file of tsFiles) {
      const content = readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        expect(rule.regex.test(content), `Forbidden "${rule.name}" found in ${file}`).toBe(false);
      }
    }
  });
});
