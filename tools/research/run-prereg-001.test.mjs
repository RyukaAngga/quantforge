import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FeatureEngine } from '../../services/feature-engine/dist/index.js';
import { PatternEngine, PatternEngineConfig } from '../../services/pattern-engine/dist/index.js';
import { createHoldoutLock, writeHoldoutLock } from '../../services/market-data/dist/index.js';
import { SeededRng } from '../../services/statistical-engine/dist/index.js';
import {
  extractCandidateFeatureSnapshots,
  runPrereg001Study,
} from './run-prereg-001.mjs';

const INTERVAL_US = 60_000_000;
const tempDirs = [];

async function makeTempDir(prefix = 'qf_runner_test_') {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('tools/research/run-prereg-001.mjs — Streaming Equivalence, Hygiene Guards, & End-to-End Study', () => {
  it('(1) extractCandidateFeatureSnapshots produces bit-identical FeatureVectors to FeatureEngine.generateFeatureVectors', async () => {
    const rng = new SeededRng(99);
    const baseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
    let p = 50_000;
    const candles = Array.from({ length: 120 }, (_, i) => {
      const st = baseUs + i * INTERVAL_US;
      const et = st + INTERVAL_US;
      const c = p * Math.exp((rng.nextFloat() - 0.5) * 0.005);
      const hi = Math.max(p, c) * 1.001;
      const lo = Math.min(p, c) * 0.999;
      const o = p;
      p = c;
      return {
        event_id: `kline_BTC/USDT_1m_${st}`,
        provider: 'exchange_kline_csv',
        instrument: 'BTC/USDT',
        event_type: 'CANDLE',
        timestamps: { event_time: et, receive_time: et + 200, process_time: et + 300 },
        is_synthetic: true,
        interval: '1m',
        start_time: st,
        end_time: et,
        open: o.toFixed(2),
        high: hi.toFixed(2),
        low: lo.toFixed(2),
        close: c.toFixed(2),
        volume: '12.34500',
        quote_volume: (12.345 * c).toFixed(2),
        trade_count: 45,
        is_closed: true,
      };
    });

    const feOpts = { normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 } };
    const fe = new FeatureEngine(feOpts);
    const { featureVectors } = fe.generateFeatureVectors(candles);

    const pe = new PatternEngine(new PatternEngineConfig());
    const matches = pe.processBatch(candles);
    const needed = new Set(matches.map((m) => m.match_end_index));
    expect(needed.size).toBeGreaterThan(5);

    const { snapshotsByTimestamp } = extractCandidateFeatureSnapshots(candles, needed, feOpts);
    expect(snapshotsByTimestamp.size).toBe(needed.size);

    for (const idx of needed) {
      const refFv = featureVectors[idx];
      const streamFv = snapshotsByTimestamp.get(refFv.timestamp_us);
      expect(streamFv).toEqual(refFv);
    }
  });

  it('(2) runs end-to-end synthetic PREREG-001 DEV study on 2 workers, enforces price redaction, and logs to run_log.jsonl', async () => {
    const base = await makeTempDir();
    const csvDir = path.join(base, 'dev-csv');
    const outDir = path.join(base, 'reports', 'prereg-001-dev');
    await fs.mkdir(csvDir, { recursive: true });

    const rng = new SeededRng(314);
    const startBaseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
    const totalBars = 620; // 600 analysis + 20 embargo
    let price = 48_123.45;
    const lines = [];
    for (let i = 0; i < totalBars; i++) {
      const ot = startBaseUs + i * INTERVAL_US;
      const ct = ot + INTERVAL_US - 1;
      const cl = Math.max(100, price * Math.exp((rng.nextFloat() - 0.5) * 0.008));
      const hi = Math.max(price, cl) * 1.0015;
      const lo = Math.min(price, cl) * 0.9985;
      const vol = 8 + rng.nextFloat() * 15;
      const qv = vol * ((price + cl) / 2);
      const tr = 30 + Math.floor(rng.nextFloat() * 40);
      lines.push(
        `${ot},${price.toFixed(2)},${hi.toFixed(2)},${lo.toFixed(2)},${cl.toFixed(2)},${vol.toFixed(5)},${ct},${qv.toFixed(2)},${tr},4.0,190000.0,0`,
      );
      price = cl;
    }

    const csvPath = path.join(csvDir, 'BTCUSDT-1m-2025-01.csv');
    const csvContent = lines.join('\n') + '\n';
    await fs.writeFile(csvPath, csvContent, 'utf8');
    const rawId = createHash('sha256').update(csvContent, 'utf8').digest('hex');

    const preregPath = path.join(base, 'PREREG-001.md');
    const preregContent = '# Synthetic PREREG-001\n';
    await fs.writeFile(preregPath, preregContent, 'utf8');
    const preregSha = createHash('sha256').update(preregContent, 'utf8').digest('hex');

    const devEndUs = startBaseUs + 600 * INTERVAL_US;
    const holdStartUs = startBaseUs + 620 * INTERVAL_US;
    const lockPath = path.join(base, 'holdout_lock.json');
    await writeHoldoutLock(
      lockPath,
      createHoldoutLock({
        locked_at_utc: '2026-12-07T00:00:00.000Z',
        dataset_identity_raw: rawId,
        dev_end_time_us_exclusive: devEndUs,
        holdout_start_time_us_inclusive: holdStartUs,
        holdout_end_time_us_exclusive: holdStartUs + 100 * INTERVAL_US,
        holdout_files: [{ filename: 'BTCUSDT-1m-2026-08.csv', sha256_raw: 'a'.repeat(64) }],
        preregistration_sha256: preregSha,
      }),
    );

    const res = await runPrereg001Study({
      dir: csvDir,
      out: outDir,
      lockPath,
      preregPath,
      allowDirtyForSyntheticTest: true,
      featureEngineOptions: { normalizer: { window: 30, epsilon: 1e-12, clip_min: -10, clip_max: 10 } },
      studyOverrides: {
        min_train_candles: 240,
        val_window_candles: 120,
        max_horizon: 15,
        primary_horizon: 5,
        exploratory_horizons: [1, 15],
        all_horizons: [1, 5, 15],
        min_train_samples: 10,
        bootstrap_replicates: 200,
        random_comparator_seeds: 20,
        planted_bps_levels: [5, 40],
        planted_seeds_per_level: 5,
      },
      numWorkers: 2,
    });

    expect(res.reportJson.price_redacted).toBe(true);
    expect(res.reportJson.dataset.analysis_bars).toBe(600);
    expect(res.reportJson.dataset.embargo_bars_held_out).toBe(20);
    expect(res.reportJson.section_10_pipeline_health.checks.identity_matches_prereg).toBe(true);
    expect(res.reportJson.section_10_pipeline_health.checks.model_level_zero_leakage_passed).toBe(true);
    expect(res.reportJson.section_10_pipeline_health.checks.two_identical_runs_deterministic).toBe(true);
    expect(res.reportJson.section_10_pipeline_health.checks.prediction_coverage_partition_valid).toBe(true);
    expect(['PROCEED', 'DEV-NOT-PROCEED']).toContain(res.reportJson.section_8_decision_gate.verdict);

    expect(fss.existsSync(res.writtenFiles.reportJsonPath)).toBe(true);
    expect(fss.existsSync(res.writtenFiles.reportMdPath)).toBe(true);
    expect(fss.existsSync(res.writtenFiles.runLogPath)).toBe(true);

    const jsonRaw = await fs.readFile(res.writtenFiles.reportJsonPath, 'utf8');
    expect(jsonRaw).not.toContain('48123.45');
    expect(jsonRaw).not.toContain('prev_close');
  }, 60_000);

  it('(3) rejects dirty Git working tree when allowDirtyForSyntheticTest is false', async () => {
    const base = await makeTempDir();
    const fakeRepo = path.join(base, 'repo');
    const csvDir = path.join(base, 'dev-csv');
    const outDir = path.join(base, 'reports');
    await fs.mkdir(fakeRepo, { recursive: true });
    await fs.mkdir(csvDir, { recursive: true });
    execFileSync('git', ['init'], { cwd: fakeRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: fakeRepo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: fakeRepo, stdio: 'ignore' });
    await fs.writeFile(path.join(fakeRepo, 'README.md'), 'init\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: fakeRepo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: fakeRepo, stdio: 'ignore' });
    // Leave untracked dirty file
    await fs.writeFile(path.join(fakeRepo, 'dirty.txt'), 'uncommitted\n', 'utf8');

    await expect(
      runPrereg001Study({
        dir: csvDir,
        out: outDir,
        repoRoot: fakeRepo,
        allowDirtyForSyntheticTest: false,
      }),
    ).rejects.toThrow(/DIRTY_WORKING_TREE_REJECTED/);
  });
});
