/**
 * QuantForge Phase 9 — Static Architecture Boundary Audit & Air-Gap Offline Acceptance Gate.
 *
 * Proves:
 *  1. Zero wall-clock, non-deterministic PRNG, localeCompare, network, AI API, or exchange
 *     trading/credential primitives anywhere in services/context-replay/src.
 *  2. Complete Phase 9 pipeline (1m->1h Resampler + HistoricalContextReplayer + EventStudy +
 *     ContextWalkForwardAblationRunner + Dual Placebos + Latency Stress Sweep + System 2 ML
 *     FOLD_MANIFEST_SET on ID_EQUITIES_IDX) executes inside a strict air-gapped child process
 *     with 0 network attempts and 100% bit-identical study_report_hash.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SRC_ROOT = join(REPO_ROOT, 'services', 'context-replay', 'src');
const AIRGAP_PRELOAD = join(REPO_ROOT, 'tests', 'phase6', 'helpers', 'airgap-preload.cjs');

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly regex: RegExp }[] = [
  { name: 'Date.now()', regex: /\bDate\.now\s*\(/ },
  { name: 'new Date()', regex: /\bnew\s+Date\s*\(/ },
  { name: 'Math.random()', regex: /\bMath\.random\s*\(/ },
  { name: 'localeCompare()', regex: /\.localeCompare\s*\(/ },
  { name: 'fetch()', regex: /\bfetch\s*\(/ },
  { name: 'node:http/https/net/tls', regex: /['"]node:(http|https|http2|net|tls|dns|dgram)['"]/ },
  { name: 'External AI SDK/API', regex: /\b(openai|openrouter|anthropic|gemini|generativeai)\b/i },
  { name: 'Live Exchange Execution', regex: /\b(createOrder|placeOrder|apiSecret|privateKey|binance-connector)\b/i },
];

describe('Phase 9 — Static Boundary Audit & Air-Gap Offline Acceptance', () => {
  it('1. Static audit: zero wall-clock, Math.random, localeCompare, network, AI API, or exchange trading primitives in services/context-replay/src', () => {
    const files = collectTsFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThanOrEqual(8);

    const violations: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.regex.test(src)) {
          violations.push(`${f}: matched forbidden ${rule.name}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('2. Air-gap offline acceptance: full Phase 9 Resampler + Replay + EventStudy + Dual Placebos + Latency Sweep + System 2 ML (ID_EQUITIES_IDX) runs with 0 network attempts & bit-identical hash', () => {
    const script = `
      import {
        TurtleDonchianBreakoutStrategy,
        createMarketExecutionConfig,
      } from './services/strategy-lab/dist/index.js';
      import {
        ContextWalkForwardAblationRunner,
      } from './services/context-replay/dist/index.js';

      const MIN_US = 60_000_000;
      const HOUR_US = 60 * MIN_US;
      const BASE_TS = 1_717_200_000_000_000;

      // Build 180 hourly ID_EQUITIES (IHSG) bars deterministically
      const candles = [];
      let p = 7200;
      for (let i = 0; i < 180; i++) {
        const open = p;
        let d = Math.sin(i * 0.14) * 22;
        if (i >= 70 && i <= 80) d = -42;
        if (i >= 120 && i <= 132) d = 45;
        const close = Math.max(5000, open + d);
        const start = BASE_TS + i * HOUR_US;
        const end = start + HOUR_US;
        candles.push({
          event_id: 'idx-' + i,
          event_type: 'CANDLE',
          provider: 'offline-local',
          instrument: 'IHSG',
          interval: '1h',
          start_time: start,
          end_time: end,
          open: open.toFixed(4),
          high: (Math.max(open, close) + 18).toFixed(4),
          low: (Math.min(open, close) - 18).toFixed(4),
          close: close.toFixed(4),
          volume: '500000.0000',
          quote_volume: (500000 * close).toFixed(4),
          trade_count: 300,
          is_closed: true,
          is_synthetic: true,
          timestamps: { event_time: end, ingest_time: end, receive_time: end, process_time: end },
        });
        p = close;
      }

      const news = [
        {
          external_id: 'bi-hike',
          source: 'Bank Indonesia',
          title: 'Gubernur BI Perry Warjiyo mengumumkan naikkan suku bunga BI-Rate',
          published_timestamp_us: candles[69].end_time - 20 * MIN_US,
          available_timestamp_us: candles[69].end_time - 20 * MIN_US,
        },
        {
          external_id: 'bi-cut',
          source: 'Kontan',
          title: 'Bank Indonesia pangkas suku bunga mendorong IHSG reli kuat',
          published_timestamp_us: candles[119].end_time - 20 * MIN_US,
          available_timestamp_us: candles[119].end_time - 20 * MIN_US,
        },
      ];

      const execCfg = createMarketExecutionConfig('ID_EQUITIES_IDX', { interval_us: HOUR_US });
      const runner = new ContextWalkForwardAblationRunner();
      const input = {
        dataset_identity: 'airgap-phase9-idx-1h',
        candles,
        raw_context_items: news,
        target_asset: 'ID_EQUITIES',
        base_strategies: [new TurtleDonchianBreakoutStrategy()],
        horizon: 5,
        execution_config: execCfg,
        replay_config: { lag_sweep_seconds: [0, 300] },
        fusion_config: { divergence_return_window: 10, zscore_window: 20 },
        bootstrap_iterations: 200,
        system2_ml: {
          enabled: true,
          direction: 'LONG',
          min_train_candles: 80,
          val_window_candles: 30,
          min_train_samples: 20,
        },
      };

      const r1 = runner.run(input);
      const r2 = runner.run(input);

      console.log(JSON.stringify({
        hashMatch: r1.study_report_hash === r2.study_report_hash,
        causalityOk: r1.replay_audit.causality_verified,
        placeboCount: r1.placebo_controls.length,
        mlAdmissionMode: r1.system2_ml_comparison.price_plus_context.simulation_result.admission_mode,
        mlRejected: r1.system2_ml_comparison.price_plus_context.simulation_result.admission_rejected_signals,
        verdict: r1.verdict,
        networkAttempts: globalThis.__QUANTFORGE_AIRGAP_NETWORK_ATTEMPTS__ ?? 0,
      }));
    `;

    const res = spawnSync(
      process.execPath,
      ['--require', AIRGAP_PRELOAD, '--input-type=module', '-e', script],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );

    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout.trim());
    expect(parsed.hashMatch).toBe(true);
    expect(parsed.causalityOk).toBe(true);
    expect(parsed.placeboCount).toBe(2);
    expect(parsed.mlAdmissionMode).toBe('FOLD_MANIFEST_SET');
    expect(parsed.mlRejected).toBe(0);
    expect(parsed.networkAttempts).toBe(0);
  });
});
