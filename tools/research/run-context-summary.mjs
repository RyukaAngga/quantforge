#!/usr/bin/env node
/**
 * QuantForge Phase 7 — 100% Offline Market Context Intelligence CLI
 *
 * Evaluates local JSONL / Economic Calendar CSV / RSS XML archives (or a built-in
 * deterministic cross-market demo via --demo) across all 5 asset classes:
 *   CRYPTO, XAUUSD_GOLD, FOREX_USD, US_EQUITIES, ID_EQUITIES (IHSG/IDX)
 *
 * Usage:
 *   node tools/research/run-context-summary.mjs --demo
 *   node tools/research/run-context-summary.mjs --jsonl <file.jsonl> [--csv <calendar.csv>] [--as-of 2024-05-01T19:00:00Z]
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ALL_CONTEXT_ASSET_CLASSES,
  ContextIntelligenceEngine,
  parseEconomicCalendarCsv,
  parseJsonlContextArchive,
  parseRssAtomXml,
  parseUtcTimestampToUs,
} from '../../services/context-intelligence/dist/index.js';

function parseArgs(argv) {
  const opts = {
    demo: false,
    jsonl: null,
    csv: null,
    rss: null,
    rssSource: 'reuters',
    asOf: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') opts.demo = true;
    else if (a === '--jsonl') opts.jsonl = argv[++i];
    else if (a === '--csv') opts.csv = argv[++i];
    else if (a === '--rss') opts.rss = argv[++i];
    else if (a === '--rss-source') opts.rssSource = argv[++i];
    else if (a === '--as-of') opts.asOf = argv[++i];
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function buildDemoItems() {
  const t0 = parseUtcTimestampToUs('2024-05-01T18:00:00Z');
  const min = 60_000_000;
  return [
    {
      external_id: 'demo-fed-1',
      source: 'Federal Reserve',
      title: 'Fed Chair Jerome Powell remarks warn rates will stay higher for longer',
      published_timestamp_us: t0,
      available_timestamp_us: t0 + 5_000_000,
    },
    {
      external_id: 'demo-trump-1',
      source: 'White House',
      title: 'President Trump announces new tariffs escalating trade war',
      published_timestamp_us: t0 + 15 * min,
      available_timestamp_us: t0 + 15 * min + 5_000_000,
    },
    {
      external_id: 'demo-geo-1',
      source: 'Reuters',
      title: 'Middle East war escalates after missile strike driving safe-haven gold bid',
      published_timestamp_us: t0 + 30 * min,
      available_timestamp_us: t0 + 30 * min + 10_000_000,
    },
    {
      external_id: 'demo-id-1',
      source: 'Kontan',
      title: 'Rupiah melemah dan asing net sell menekan IHSG BBCA',
      published_timestamp_us: t0 + 40 * min,
      available_timestamp_us: t0 + 40 * min + 10_000_000,
    },
    {
      external_id: 'demo-btc-1',
      source: 'CoinDesk',
      title: 'Spot Bitcoin ETF approved by SEC as institutional inflows surge',
      published_timestamp_us: t0 + 45 * min,
      available_timestamp_us: t0 + 45 * min + 10_000_000,
    },
  ];
}

function fmt(v, d = 3) {
  return v.toFixed(d);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.demo && !opts.jsonl && !opts.csv && !opts.rss) {
    console.error('ERROR: specify --demo or at least one local archive (--jsonl, --csv, --rss)');
    process.exit(2);
  }

  const engine = new ContextIntelligenceEngine();
  let items = [];

  if (opts.demo) {
    items = buildDemoItems();
  } else {
    if (opts.jsonl) {
      items.push(...parseJsonlContextArchive(readFileSync(resolve(opts.jsonl), 'utf8')));
    }
    if (opts.csv) {
      items.push(...parseEconomicCalendarCsv(readFileSync(resolve(opts.csv), 'utf8')));
    }
    if (opts.rss) {
      items.push(
        ...parseRssAtomXml(readFileSync(resolve(opts.rss), 'utf8'), {
          default_source: opts.rssSource,
        }),
      );
    }
  }

  const events = engine.ingestRawItems(items);
  const maxAvail = events.reduce((m, e) => Math.max(m, e.available_timestamp_us), 0);
  const asOfUs = opts.asOf ? parseUtcTimestampToUs(opts.asOf) : maxAvail;

  console.log(`\n# QuantForge Phase 7 — Market Context Intelligence Summary (100% Offline)`);
  console.log(`Ingested events: ${engine.eventCount} | as_of_us: ${asOfUs}\n`);
  console.log('| Asset Class | Sentiment | Fear/Greed | Geo Risk | Leader Shock | Viral Ratio | Consensus | Confidence | Dominant Category |');
  console.log('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');

  for (const asset of ALL_CONTEXT_ASSET_CLASSES) {
    const snap = engine.computeSnapshot(asOfUs, asset);
    console.log(
      `| ${asset} | ${fmt(snap.asset_sentiment_score)} | ${fmt(snap.fear_greed_index, 1)} | ${fmt(snap.geopolitical_risk_index)} | ${fmt(snap.leader_shock_intensity)} | ${fmt(snap.viral_velocity_ratio, 2)}x${snap.is_viral_burst ? ' (BURST)' : ''} | ${fmt(snap.source_consensus)} | ${fmt(snap.context_confidence)} | ${snap.dominant_category ?? 'NONE'} |`,
    );
  }
}

main();
