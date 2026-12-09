/**
 * QuantForge Phase 6.5 (Bagian 2) — Static Boundary Audit & Air-Gap Offline Acceptance Gate.
 *
 * Proves:
 *  1. Every .ts source file in services/strategy-lab/src contains ZERO wall-clock calls,
 *     ZERO Math.random(), ZERO localeCompare(), ZERO network/exchange/AI SDK dependencies.
 *  2. The complete Phase 6.5 pipeline (TechnicalIndicatorEngine -> 8 Institutional Strategies ->
 *     StrategyToSignalAdapter -> PaperExecutionEngine -> StrategyComparisonArena -> Cost/Horizon Sweep)
 *     executes end-to-end inside an air-gapped Node.js child process with all network primitives
 *     hard-blocked (airgap-preload.cjs) and AI API keys stripped — with ZERO network attempts
 *     and bit-identical replay hashes.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const AIRGAP_PRELOAD = resolve(ROOT, 'tests/phase6/helpers/airgap-preload.cjs');

describe('Phase 6.5 — Static Boundary Audit & Air-Gap Offline Acceptance', () => {
  it('1. Static audit: zero wall-clock, non-deterministic PRNG, localeCompare, or network/AI/exchange SDKs across all strategy-lab files', () => {
    const srcDir = resolve(ROOT, 'services/strategy-lab/src');
    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith('.ts')) tsFiles.push(full);
      }
    };
    walk(srcDir);
    expect(tsFiles.length).toBeGreaterThanOrEqual(12);

    const forbidden: readonly { name: string; regex: RegExp }[] = [
      { name: 'Date.now()', regex: /\bDate\.now\s*\(/ },
      { name: 'new Date()', regex: /\bnew\s+Date\b/ },
      { name: 'Math.random()', regex: /\bMath\.random\s*\(/ },
      { name: 'localeCompare()', regex: /\.localeCompare\s*\(/ },
      { name: 'network APIs', regex: /\b(fetch\s*\(|node:http|node:https|node:net|node:tls|node:dns|node:dgram|WebSocket)\b/ },
      { name: 'exchange/AI SDKs', regex: /\b(openai|anthropic|@google\/genai|openrouter|ccxt|binance-api)\b/i },
    ];

    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        expect(rule.regex.test(text), `Forbidden "${rule.name}" in ${file}`).toBe(false);
      }
    }

    const pkg = JSON.parse(
      readFileSync(resolve(ROOT, 'services/strategy-lab/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(dep.startsWith('@quantforge/')).toBe(true);
    }
  });

  it('2. Air-gap offline acceptance: full 8-strategy XAUUSD Arena + Cost Sweep runs with 0 network attempts and bit-identical replay', () => {
    const script = `
      import {
        StrategyComparisonArena,
        createDefaultInstitutionalStrategySuite,
        createMarketExecutionConfig,
      } from './services/strategy-lab/dist/index.js';

      const MINUTE_US = 60_000_000;
      const BASE_TS = 1_704_067_200_000_000;
      const candles = [];
      let p = 2040;
      for (let i = 0; i < 320; i++) {
        const o = p;
        const c = o + (i < 160 ? 0.8 : -0.7) + Math.sin(i * 0.2) * 1.5;
        const h = Math.max(o, c) + 2.0;
        const l = Math.min(o, c) - 2.0;
        const v = 100 + (i % 70) * 3;
        const end = BASE_TS + (i + 1) * MINUTE_US;
        candles.push({
          event_id: 'ag-' + i,
          event_type: 'CANDLE',
          provider: 'offline-local',
          instrument: 'XAUUSD',
          interval: '1m',
          start_time: end - MINUTE_US,
          end_time: end,
          open: o.toFixed(6),
          high: h.toFixed(6),
          low: l.toFixed(6),
          close: c.toFixed(6),
          volume: v.toFixed(4),
          quote_volume: (c * v).toFixed(4),
          trade_count: 15,
          is_closed: true,
          timestamps: { event_time: end, ingest_time: end, receive_time: end },
        });
        p = c;
      }

      const arena = new StrategyComparisonArena();
      const suite = createDefaultInstitutionalStrategySuite({ random_seed: 42, xauusd_session_filter: true });
      const execCfg = createMarketExecutionConfig('XAUUSD_GOLD');

      const r1 = arena.compare({ dataset_identity: 'airgap-xauusd', candles, strategies: suite, horizon: 15, execution_config: execCfg });
      const r2 = arena.compare({ dataset_identity: 'airgap-xauusd', candles, strategies: suite, horizon: 15, execution_config: execCfg });
      const sweep = arena.runCostAndHorizonSweep({ dataset_identity: 'airgap-xauusd', candles, strategies: suite, horizons: [5, 15], preset: 'XAUUSD_GOLD' });

      console.log(JSON.stringify({
        hash1: r1.comparison_report_hash,
        hash2: r2.comparison_report_hash,
        parity: r1.comparison_report_hash === r2.comparison_report_hash,
        strategies: r1.leaderboard.length,
        confluence_pairs: r1.confluence_matrix.length,
        sweep_cells: sweep.entries.length,
        network_attempts: globalThis.__AIRGAP_NETWORK_ATTEMPTS__ ?? 0,
      }));
    `;

    const cleanEnv = { ...process.env };
    delete cleanEnv.OPENAI_API_KEY;
    delete cleanEnv.ANTHROPIC_API_KEY;
    delete cleanEnv.GEMINI_API_KEY;
    delete cleanEnv.OPENROUTER_API_KEY;
    delete cleanEnv.BINANCE_API_KEY;
    delete cleanEnv.BINANCE_SECRET_KEY;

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
      hash1: string;
      hash2: string;
      parity: boolean;
      strategies: number;
      confluence_pairs: number;
      sweep_cells: number;
      network_attempts: number;
    };

    expect(parsed.parity).toBe(true);
    expect(parsed.hash1).toMatch(/^[a-f0-9]{64}$/);
    expect(parsed.strategies).toBe(8);
    expect(parsed.confluence_pairs).toBe(28); // C(8, 2) = 28 pairs
    expect(parsed.sweep_cells).toBe(16); // 8 strategies x 2 horizons
    expect(parsed.network_attempts).toBe(0);
  });
});
