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
import {
  SeededRng,
  StatisticalEngine,
  StatisticalEngineConfig,
  MetaLabelCandidateBuilder,
  ResearchCostModel,
  MetaLabelBuilder,
  CANDLE_OHLCV_STATS_V1,
  OHLCV_ONLY_V1,
  resolveFeatureSet,
  extractStrictActiveFeatures,
} from '../../services/statistical-engine/dist/index.js';
import {
  extractCandidateFeatureSnapshots,
  runPrereg001Study,
} from './run-prereg-001.mjs';
import { runFlatExpandingWalkForward } from './prereg-001-worker.mjs';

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

  it('(4) zero-swap runFlatExpandingWalkForward produces exact byte-identical fold_manifest_hash, predictions_sha256, and metrics vs StatisticalEngine.runExpandingWalkForward', () => {
    const rng = new SeededRng(515);
    const baseUs = Date.UTC(2025, 2, 1, 0, 0, 0) * 1000;
    let p = 61_000;
    const candles = Array.from({ length: 500 }, (_, i) => {
      const st = baseUs + i * INTERVAL_US;
      const et = st + INTERVAL_US;
      const c = p * Math.exp((rng.nextFloat() - 0.5) * 0.007);
      const hi = Math.max(p, c) * 1.0012;
      const lo = Math.min(p, c) * 0.9988;
      const o = p;
      p = c;
      return {
        event_id: `kline_BTC/USDT_1m_${st}`,
        provider: 'exchange_kline_csv',
        instrument: 'BTC/USDT',
        event_type: 'CANDLE',
        timestamps: { event_time: et, receive_time: et + 100, process_time: et + 200 },
        is_synthetic: true,
        interval: '1m',
        start_time: st,
        end_time: et,
        open: o.toFixed(2),
        high: hi.toFixed(2),
        low: lo.toFixed(2),
        close: c.toFixed(2),
        volume: '10.50000',
        quote_volume: (10.5 * c).toFixed(2),
        trade_count: 55,
        is_closed: true,
      };
    });

    const feOpts = { normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 } };
    const pe = new PatternEngine(new PatternEngineConfig());
    const matches = pe.processBatch(candles);
    const needed = new Set(matches.map((m) => m.match_end_index));
    const { snapshotsByTimestamp } = extractCandidateFeatureSnapshots(candles, needed, feOpts);

    const seCfg = new StatisticalEngineConfig();
    const se = new StatisticalEngine(seCfg);
    const fSet21 = resolveFeatureSet(CANDLE_OHLCV_STATS_V1);
    const allNames = [...fSet21.active_features];
    const P = allNames.length;
    const candBuilder = new MetaLabelCandidateBuilder();
    const longCands = matches.map((m) => candBuilder.buildCandidates(m)[0]);
    const labelBuilder = new MetaLabelBuilder(new ResearchCostModel(seCfg.cost), {
      label_mode: seCfg.label_mode,
      interval_us: seCfg.interval_us,
    });

    const M = longCands.length;
    const eventTimes = Float64Array.from(candles, (c) => c.timestamps.event_time);
    const candleIndices = new Int32Array(M);
    const flatFeatures = new Float64Array(M * P);
    const binLabels = new Float64Array(M);
    const contTargets = new Float64Array(M);
    const labelValid = new Uint8Array(M);
    const candidateIds = new Array(M);
    const horizon = 5;

    for (let i = 0; i < M; i++) {
      const c = longCands[i];
      candidateIds[i] = c.candidate_id;
      candleIndices[i] = c.candidate_candle_index;
      const ext = extractStrictActiveFeatures(c, snapshotsByTimestamp.get(c.candidate_timestamp_us), fSet21, true);
      for (let j = 0; j < P; j++) flatFeatures[i * P + j] = ext.features[allNames[j]];
      const lbl = labelBuilder.buildLabel(c, horizon, candles);
      if (lbl.is_valid && lbl.binary_meta_label !== null && lbl.continuous_target !== null) {
        binLabels[i] = lbl.binary_meta_label;
        contTargets[i] = lbl.continuous_target;
        labelValid[i] = 1;
      } else {
        binLabels[i] = Number.NaN;
        contTargets[i] = Number.NaN;
        labelValid[i] = 0;
      }
    }

    const wfCfg = {
      min_train_candles: 160,
      val_window_candles: 80,
      max_horizon: 15,
      min_train_samples: 15, // forces early fold evaluation + potential skip
      label_mode: seCfg.label_mode,
    };

    for (const fsVer of [CANDLE_OHLCV_STATS_V1, OHLCV_ONLY_V1]) {
      const refSamples = se.generateDataset(matches, candles, snapshotsByTimestamp, [horizon], {
        feature_set_version: fsVer,
      });
      const refRes = se.runExpandingWalkForward({
        samples: refSamples,
        candles,
        direction: 'LONG',
        horizon,
        dataset_identity: 'test_equiv_id',
        feature_set_version: fsVer,
        walkForwardConfig: wfCfg,
        created_at_us: 0,
      });

      const hRef = createHash('sha256');
      for (const lp of refRes.logistic_predictions) {
        hRef.update(`${lp.candidate_id}:${lp.fold_index}:${lp.p_meta.toFixed(17)}|`);
      }
      hRef.update('||');
      for (const rp of refRes.ridge_predictions) {
        hRef.update(`${rp.candidate_id}:${rp.fold_index}:${rp.predicted_return.toFixed(17)}|`);
      }
      const refPredHash = hRef.digest('hex');

      const flatRes = runFlatExpandingWalkForward({
        totalCandles: candles.length,
        eventTimesSab: eventTimes,
        allFeatureNames: allNames,
        featureSetVersion: fsVer,
        direction: 'LONG',
        horizon,
        datasetIdentity: 'test_equiv_id',
        walkForwardConfig: wfCfg,
        candidateIds,
        candleIndicesSab: candleIndices,
        flatFeaturesSab: flatFeatures,
        binLabelsSab: binLabels,
        contTargetsSab: contTargets,
        labelValidSab: labelValid,
        createdAtUs: 0,
      });

      expect(flatRes.fold_count).toBe(refRes.fold_count);
      expect(flatRes.evaluated_fold_count).toBe(refRes.evaluated_fold_count);
      expect(flatRes.evaluated_fold_count).toBeGreaterThan(0);
      expect(flatRes.coverage_partition_valid).toBe(true);
      expect(flatRes.fold_manifest_hash).toBe(refRes.manifest.fold_manifest_hash);
      expect(flatRes.predictions_sha256).toBe(refPredHash);
      expect(flatRes.unpredicted_count).toBe(refRes.unpredicted_candidate_ids.length);
      expect(flatRes.classification_metrics).toEqual(refRes.classification_metrics);
      expect(flatRes.regression_metrics).toEqual(refRes.regression_metrics);
      const refThresholds = refRes.folds
        .filter((f) => f.status === 'EVALUATED' && f.train_p_meta_q90 !== null)
        .map((f) => [f.fold_index, f.train_p_meta_q90]);
      expect(flatRes.fold_thresholds).toEqual(refThresholds);
    }
  });

  it('(5) two-phase prepareOnly -> fromCache + stage resume produces identical hashes and zero raw prices in cache', async () => {
    const base = await makeTempDir();
    const csvDir = path.join(base, 'dev-csv');
    const outDir = path.join(base, 'reports', 'prereg-001-dev');
    await fs.mkdir(csvDir, { recursive: true });

    const rng = new SeededRng(777);
    const startBaseUs = Date.UTC(2025, 4, 1, 0, 0, 0) * 1000;
    let price = 93_456.78;
    const lines = [];
    for (let i = 0; i < 520; i++) {
      const ot = startBaseUs + i * INTERVAL_US;
      const ct = ot + INTERVAL_US - 1;
      const cl = Math.max(100, price * Math.exp((rng.nextFloat() - 0.5) * 0.008));
      const hi = Math.max(price, cl) * 1.0015;
      const lo = Math.min(price, cl) * 0.9985;
      const vol = 9 + rng.nextFloat() * 12;
      lines.push(
        `${ot},${price.toFixed(2)},${hi.toFixed(2)},${lo.toFixed(2)},${cl.toFixed(2)},${vol.toFixed(5)},${ct},${(vol * cl).toFixed(2)},40,4.0,190000.0,0`,
      );
      price = cl;
    }
    const csvContent = lines.join('\n') + '\n';
    await fs.writeFile(path.join(csvDir, 'BTCUSDT-1m-2025-05.csv'), csvContent, 'utf8');
    const rawId = createHash('sha256').update(csvContent, 'utf8').digest('hex');

    const preregPath = path.join(base, 'PREREG-001.md');
    await fs.writeFile(preregPath, '# Synthetic PREREG\n', 'utf8');
    const preregSha = createHash('sha256').update('# Synthetic PREREG\n', 'utf8').digest('hex');

    const lockPath = path.join(base, 'holdout_lock.json');
    await writeHoldoutLock(
      lockPath,
      createHoldoutLock({
        locked_at_utc: '2026-12-07T00:00:00.000Z',
        dataset_identity_raw: rawId,
        dev_end_time_us_exclusive: startBaseUs + 500 * INTERVAL_US,
        holdout_start_time_us_inclusive: startBaseUs + 520 * INTERVAL_US,
        holdout_end_time_us_exclusive: startBaseUs + 600 * INTERVAL_US,
        holdout_files: [{ filename: 'BTCUSDT-1m-2026-08.csv', sha256_raw: 'b'.repeat(64) }],
        preregistration_sha256: preregSha,
      }),
    );

    const commonOpts = {
      dir: csvDir,
      out: outDir,
      lockPath,
      preregPath,
      allowDirtyForSyntheticTest: true,
      featureEngineOptions: { normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 } },
      studyOverrides: {
        min_train_candles: 200,
        val_window_candles: 100,
        max_horizon: 15,
        primary_horizon: 5,
        exploratory_horizons: [1],
        all_horizons: [1, 5],
        min_train_samples: 8,
        bootstrap_replicates: 100,
        random_comparator_seeds: 10,
        planted_bps_levels: [5, 40],
        planted_seeds_per_level: 3,
      },
      numWorkers: 2,
      emitFoldProgress: true,
    };

    // Pass 1: prepare only
    const prep = await runPrereg001Study({ ...commonOpts, prepareOnly: true });
    expect(prep.prepared).toBe(true);
    expect(fss.existsSync(path.join(prep.cacheDir, 'meta.json'))).toBe(true);
    const metaRaw = await fs.readFile(path.join(prep.cacheDir, 'meta.json'), 'utf8');
    expect(metaRaw).not.toContain('93456.78');

    // Pass 2: solve from cache
    const runA = await runPrereg001Study({ ...commonOpts, fromCache: true });
    expect(runA.reportJson.runtime.from_cache).toBe(true);
    expect(fss.existsSync(runA.writtenFiles.progressLogPath)).toBe(true);
    const progText = await fs.readFile(runA.writtenFiles.progressLogPath, 'utf8');
    expect(progText).toContain('fold 1/');

    // Simulate resume (delete one stage checkpoint, keep the rest, re-run --from-cache)
    await fs.rm(path.join(outDir, '_checkpoints', 'stages', '06_ohlcv_only_h15.json'));
    const runB = await runPrereg001Study({ ...commonOpts, fromCache: true, cleanCheckpoints: true });
    expect(runB.reportJson.lineage_hashes).toEqual(runA.reportJson.lineage_hashes);
    expect(runB.reportJson.section_8_decision_gate).toEqual(runA.reportJson.section_8_decision_gate);
    expect(runB.reportJson.section_6_primary_confirmatory_H15.rbar_sel_pct).toBe(
      runA.reportJson.section_6_primary_confirmatory_H15.rbar_sel_pct,
    );
    expect(fss.existsSync(path.join(outDir, '_checkpoints'))).toBe(false);
  }, 60_000);
});
