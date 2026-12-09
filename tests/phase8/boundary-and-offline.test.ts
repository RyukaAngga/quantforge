/**
 * QuantForge Phase 8 (Bagian 2) — Static Boundary Audit & Air-Gap Offline Acceptance Gate.
 *
 * Proves:
 *  1. Every .ts file in services/context-fusion/src contains ZERO Date.now(), ZERO new Date(),
 *     ZERO Math.random(), ZERO localeCompare(), ZERO network/AI/exchange SDK imports,
 *     and ZERO third-party dependencies.
 *  2. The full end-to-end Phase 6.5 + Phase 7 + Phase 8 + Phase 5 System 2 ML + Phase 6.1
 *     PaperExecutionEngine (FOLD_MANIFEST_SET) pipeline executes inside an air-gapped Node.js
 *     child process (airgap-preload.cjs) with ZERO network attempts and bit-identical replay.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const AIRGAP_PRELOAD = resolve(ROOT, 'tests/phase6/helpers/airgap-preload.cjs');

describe('Phase 8 — Static Boundary Audit & Air-Gap Offline Acceptance', () => {
  it('1. Static audit: zero wall-clock, Math.random, localeCompare, network, or AI/exchange SDKs in services/context-fusion/src', () => {
    const srcDir = resolve(ROOT, 'services/context-fusion/src');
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
      readFileSync(resolve(ROOT, 'services/context-fusion/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(dep.startsWith('@quantforge/')).toBe(true);
    }
  });

  it('2. Air-gap offline acceptance: full Phase 6.5 + Phase 7 + Phase 8 Ablation + System 2 ML FOLD_MANIFEST_SET runs with 0 network attempts & bit-identical replay', () => {
    const script = `
      import {
        TurtleDonchianBreakoutStrategy,
        createMarketExecutionConfig,
      } from './services/strategy-lab/dist/index.js';
      import {
        ContextAblationComparator,
        ContextAwareFeatureEngine,
        runSystem2ContextWalkForwardComparison,
      } from './services/context-fusion/dist/index.js';

      const HOUR_US = 3_600_000_000;
      const BASE_TS = 1_714_521_600_000_000;
      const candles = [];
      let p = 7200;
      for (let i = 0; i < 180; i++) {
        const o = p;
        const c = o + Math.sin(i * 0.2) * 25 + (i >= 80 && i < 100 ? 18 : i >= 120 && i < 140 ? -20 : 2);
        const end = BASE_TS + (i + 1) * HOUR_US;
        candles.push({
          event_id: 'ag8-' + i,
          event_type: 'CANDLE',
          provider: 'offline-local',
          instrument: 'IHSG',
          interval: '1h',
          start_time: end - HOUR_US,
          end_time: end,
          open: o.toFixed(6),
          high: (Math.max(o, c) + 15).toFixed(6),
          low: (Math.min(o, c) - 15).toFixed(6),
          close: c.toFixed(6),
          volume: (1000 + (i % 7) * 100).toFixed(2),
          quote_volume: (c * 1000).toFixed(2),
          trade_count: 80,
          is_closed: true,
          timestamps: { event_time: end, ingest_time: end, receive_time: end },
        });
        p = c;
      }

      const news = [
        {
          external_id: 'id-1',
          source: 'Bank Indonesia',
          title: 'Gubernur Bank Indonesia pangkas suku bunga, rupiah menguat dan asing net buy IHSG',
          published_timestamp_us: candles[79].end_time,
          available_timestamp_us: candles[79].end_time,
        },
        {
          external_id: 'id-liveblog',
          source: 'Kontan',
          title: 'Live updates: Rangkuman berita pasar harian',
          body: 'Isu rate hike dan perang dagang sempat dibahas sekilas.',
          published_timestamp_us: candles[110].end_time,
          available_timestamp_us: candles[110].end_time,
        },
      ];

      const execCfg = createMarketExecutionConfig('ID_EQUITIES_IDX', { interval_us: HOUR_US });
      const comparator = new ContextAblationComparator();
      const a1 = comparator.run({
        dataset_identity: 'airgap-p8-ihsg',
        candles,
        raw_context_items: news,
        target_asset: 'ID_EQUITIES',
        base_strategies: [new TurtleDonchianBreakoutStrategy({ min_adx: 12 })],
        horizon: 5,
        execution_config: execCfg,
        fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      });
      const a2 = comparator.run({
        dataset_identity: 'airgap-p8-ihsg',
        candles,
        raw_context_items: news,
        target_asset: 'ID_EQUITIES',
        base_strategies: [new TurtleDonchianBreakoutStrategy({ min_adx: 12 })],
        horizon: 5,
        execution_config: execCfg,
        fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      });

      const batch = new ContextAwareFeatureEngine({
        fusion_config: { divergence_return_window: 10, zscore_window: 20 },
      }).computeBatch({ candles, raw_context_items: news, target_asset: 'ID_EQUITIES' });

      const sys2 = runSystem2ContextWalkForwardComparison({
        dataset_identity: 'airgap-p8-ihsg',
        candles,
        fused_snapshots: batch.snapshots,
        direction: 'LONG',
        horizon: 5,
        min_train_candles: 80,
        val_window_candles: 25,
        min_train_samples: 20,
        execution_config: execCfg,
      });

      console.log(JSON.stringify({
        ablation_parity: a1.ablation_report_hash === a2.ablation_report_hash,
        liveblogs_stripped: a1.sanitization_stats.liveblog_bodies_stripped,
        sys2_folds: sys2.price_plus_context.evaluated_folds,
        sys2_admission_rejected: sys2.price_plus_context.simulation_result.admission_rejected_signals,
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
      ablation_parity: boolean;
      liveblogs_stripped: number;
      sys2_folds: number;
      sys2_admission_rejected: number;
      network_attempts: number;
    };

    expect(parsed.ablation_parity).toBe(true);
    expect(parsed.liveblogs_stripped).toBe(1);
    expect(parsed.sys2_folds).toBeGreaterThanOrEqual(2);
    expect(parsed.sys2_admission_rejected).toBe(0);
    expect(parsed.network_attempts).toBe(0);
  });
});
