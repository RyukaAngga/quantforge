/**
 * QuantForge Phase 7 (Bagian 2) — Static Boundary Audit & Air-Gap Offline Acceptance Gate.
 *
 * Proves:
 *  1. Every .ts file in services/context-intelligence/src contains ZERO Date.now(), ZERO new Date(),
 *     ZERO Math.random(), ZERO localeCompare(), ZERO network/AI/exchange SDK imports.
 *  2. The full Phase 7 pipeline (JSONL + Economic Calendar CSV + RSS XML -> Classifier ->
 *     CausalContextIndex -> Deduplicator -> ContextIntelligenceEngine across all 5 asset classes)
 *     runs end-to-end inside an air-gapped Node.js child process with all network primitives
 *     hard-blocked (airgap-preload.cjs) and AI API env vars stripped — with ZERO network attempts
 *     and bit-identical replay hashes.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const AIRGAP_PRELOAD = resolve(ROOT, 'tests/phase6/helpers/airgap-preload.cjs');

describe('Phase 7 — Static Boundary Audit & Air-Gap Offline Acceptance', () => {
  it('1. Static audit: zero wall-clock, Math.random, localeCompare, or network/AI/exchange SDKs in services/context-intelligence/src', () => {
    const srcDir = resolve(ROOT, 'services/context-intelligence/src');
    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) tsFiles.push(full);
      }
    };
    walk(srcDir);
    expect(tsFiles.length).toBeGreaterThanOrEqual(10);

    const forbidden: readonly { name: string; regex: RegExp }[] = [
      { name: 'Date.now()', regex: /\bDate\.now\s*\(/ },
      { name: 'new Date()', regex: /\bnew\s+Date\b/ },
      { name: 'Math.random()', regex: /\bMath\.random\s*\(/ },
      { name: 'localeCompare()', regex: /\.localeCompare\s*\(/ },
      { name: 'network APIs', regex: /\b(fetch\s*\(|node:http|node:https|node:net|node:tls|node:dns|node:dgram|WebSocket)\b/ },
      { name: 'AI/exchange SDKs', regex: /\b(openai|anthropic|@google\/genai|openrouter|ccxt|binance-api)\b/i },
    ];

    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        expect(rule.regex.test(text), `Forbidden "${rule.name}" found in ${file}`).toBe(false);
      }
    }

    const pkg = JSON.parse(
      readFileSync(resolve(ROOT, 'services/context-intelligence/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(dep.startsWith('@quantforge/')).toBe(true);
    }
  });

  it('2. Air-gap offline acceptance: full JSONL + CSV + RSS -> 5-asset ContextIntelligenceEngine runs with 0 network attempts and bit-identical replay', () => {
    const script = `
      import {
        ALL_CONTEXT_ASSET_CLASSES,
        ContextIntelligenceEngine,
        parseEconomicCalendarCsv,
        parseJsonlContextArchive,
        parseRssAtomXml,
        parseUtcTimestampToUs,
      } from './services/context-intelligence/dist/index.js';

      const jsonl = [
        JSON.stringify({ source: 'White House', title: 'President Trump announces tariffs escalating trade war', published_utc: '2024-05-01T18:00:00Z' }),
        JSON.stringify({ source: 'Kontan', title: 'Rupiah melemah dan asing net sell menekan IHSG BBCA', published_utc: '2024-05-01T18:10:00Z' }),
      ].join('\\n');

      const csv = [
        'published_utc,available_utc,source,country,indicator_name,actual,forecast,previous,higher_is_hawkish',
        '2024-05-01T18:15:00Z,2024-05-01T18:15:05Z,bls,US,US CPI YoY,3.7,3.4,3.5,true',
      ].join('\\n');

      const rss = '<rss version="2.0"><channel><item><title>Fed Chair Powell remarks warn higher for longer</title><pubDate>Wed, 01 May 2024 18:20:00 GMT</pubDate></item></channel></rss>';

      const items = [
        ...parseJsonlContextArchive(jsonl),
        ...parseEconomicCalendarCsv(csv),
        ...parseRssAtomXml(rss, { default_source: 'federal_reserve', default_availability_lag_us: 10_000_000 }),
      ];

      const asOf = parseUtcTimestampToUs('2024-05-01T18:30:00Z');
      const e1 = new ContextIntelligenceEngine();
      e1.ingestRawItems(items);
      const e2 = new ContextIntelligenceEngine();
      e2.ingestRawItems(items);

      const hashes1 = ALL_CONTEXT_ASSET_CLASSES.map((a) => e1.computeSnapshot(asOf, a).snapshot_hash);
      const hashes2 = ALL_CONTEXT_ASSET_CLASSES.map((a) => e2.computeSnapshot(asOf, a).snapshot_hash);

      console.log(JSON.stringify({
        ingested: e1.eventCount,
        assets: ALL_CONTEXT_ASSET_CLASSES.length,
        parity: JSON.stringify(hashes1) === JSON.stringify(hashes2),
        network_attempts: globalThis.__AIRGAP_NETWORK_ATTEMPTS__ ?? 0,
      }));
    `;

    const cleanEnv = { ...process.env };
    delete cleanEnv.OPENAI_API_KEY;
    delete cleanEnv.ANTHROPIC_API_KEY;
    delete cleanEnv.GEMINI_API_KEY;
    delete cleanEnv.OPENROUTER_API_KEY;

    const proc = spawnSync(
      process.execPath,
      ['--require', AIRGAP_PRELOAD, '--input-type=module', '-e', script],
      {
        cwd: ROOT,
        env: cleanEnv,
        encoding: 'utf8',
      },
    );

    expect(proc.status, `Air-gap child failed: ${proc.stderr}`).toBe(0);
    const parsed = JSON.parse(proc.stdout.trim()) as {
      ingested: number;
      assets: number;
      parity: boolean;
      network_attempts: number;
    };

    expect(parsed.ingested).toBe(4);
    expect(parsed.assets).toBe(5);
    expect(parsed.parity).toBe(true);
    expect(parsed.network_attempts).toBe(0);
  });
});
