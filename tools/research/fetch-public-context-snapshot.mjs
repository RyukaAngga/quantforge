#!/usr/bin/env node
/**
 * QuantForge Phase 7 — OPTIONAL External Public RSS/Atom Snapshot Fetcher.
 *
 * Strictly OUTSIDE the deterministic core engine (services/context-intelligence).
 * Uses ONLY free, zero-API-key public RSS/Atom feeds and writes immutable local JSONL
 * archives with explicit point-in-time `available_timestamp_us` so all subsequent
 * analysis, replay, and testing runs 100% offline.
 *
 * Usage:
 *   node tools/research/fetch-public-context-snapshot.mjs --out <path/to/context_snapshot.jsonl>
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseRssAtomXml } from '../../services/context-intelligence/dist/index.js';

const DEFAULT_PUBLIC_FEEDS = [
  { source: 'federal_reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml' },
  { source: 'ecb', url: 'https://www.ecb.europa.eu/rss/press.html' },
  { source: 'coindesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
];

function parseArgs(argv) {
  let out = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = argv[++i];
    else {
      console.error(`Unknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }
  return { out };
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  if (!out) {
    console.error('Usage: node tools/research/fetch-public-context-snapshot.mjs --out <file.jsonl>');
    process.exit(2);
  }

  const fetchedAtUs = Date.now() * 1000;
  const collected = [];

  for (const feed of DEFAULT_PUBLIC_FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'QuantForge-LocalResearch/0.1' },
      });
      if (!res.ok) {
        console.warn(`[WARN] ${feed.source}: HTTP ${res.status} (${feed.url})`);
        continue;
      }
      const xml = await res.text();
      const parsed = parseRssAtomXml(xml, {
        default_source: feed.source,
        default_availability_lag_us: 60_000_000,
      });
      for (const item of parsed) {
        collected.push({
          ...item,
          available_timestamp_us: Math.max(item.available_timestamp_us, fetchedAtUs),
        });
      }
      console.log(`[OK] ${feed.source}: ${parsed.length} items`);
    } catch (err) {
      console.warn(`[WARN] ${feed.source} skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const outPath = resolve(out);
  mkdirSync(dirname(outPath), { recursive: true });
  const lines = collected.map((item) => JSON.stringify(item)).join('\n');
  writeFileSync(outPath, lines.length > 0 ? `${lines}\n` : '', 'utf8');
  console.log(`Saved ${collected.length} normalized items to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
