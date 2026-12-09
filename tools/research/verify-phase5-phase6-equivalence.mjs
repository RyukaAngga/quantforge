#!/usr/bin/env node
/**
 * QuantForge Phase 6.1 (S4) — Engineering Verification: Phase 5 <-> Phase 6 Equivalence on PREREG-001 DEV
 *
 * Strictly an ENGINEERING VERIFICATION (NOT a new hypothesis test or DEV study run):
 *   --step prepare   : Runs PREREG-001 Pass 1 (--prepare-only) to build price-redacted binary cache.
 *   --step primary   : Runs ONLY primary_h15 (LONG + SHORT) via prereg-001-worker.mjs, verifies
 *                      EXACT byte-for-byte reproduction of all 4 PREREG-001 hashes + 3,891 trades +
 *                      7,826 ABSTAIN conflicts, and saves temporary selected-trade list outside repo.
 *   --step verify    : Replays all 3,891 selected trades through ResearchSignalBuilder +
 *                      PaperExecutionEngine (FOLD_MANIFEST_SET, ZERO_LATENCY, FIXED_BPS 1 bps,
 *                      taker 5 bps), verifies |net_pnl/V_target - net_return_exact| <= 1e-12,
 *                      logs run_type=ENGINEERING_VERIFICATION to run_log.jsonl, and deletes temporary
 *                      trade list & binary cache.
 */

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
} from '../../services/market-data/dist/index.js';
import {
  CANDLE_OHLCV_STATS_V1,
  StatisticalEngineConfig,
  computeExecutableNetReturn,
  selectCausalTrades,
} from '../../services/statistical-engine/dist/index.js';
import {
  InMemoryFeatureSnapshotResolver,
  ResearchSignalBuilder,
} from '../../services/signal-engine/dist/index.js';
import {
  PaperExecutionEngine,
} from '../../services/paper-execution/dist/index.js';
import {
  DEFAULT_REPO_ROOT,
  assertNoForbiddenPriceKeys,
  validateIntakePaths,
} from './dataset-intake.mjs';
import { PREREG_001_DEFAULTS, runPrereg001Study } from './run-prereg-001.mjs';

const WORKER_PATH = fileURLToPath(new URL('./prereg-001-worker.mjs', import.meta.url));

const EXPECTED_PREREG_001 = Object.freeze({
  predictions_sha256_long: 'b2c7e21bc6db4f35b66611c7b0c596fe6603c42a99b09a6ae0daea95a32ace7e',
  predictions_sha256_short: '1ce57ca5ee0a6bb6d0f391abaf4c4e5a9f0a09b2e6ede22454c71f23e601207b',
  fold_manifest_hash_long: '2e47e4f4297d9ea2f4562158ffa7dd25d8cb3a1797c557fe046047adfa6e5870',
  fold_manifest_hash_short: '5c5001f6b7d65a58fb05dd869446cd5b9aecd8859c8355ad2759a088ea65c715',
  selected_trades: 3891,
  abstain_matches: 7826,
});

function log(msg, t0) {
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  const rss = (process.memoryUsage().rss / 1048576).toFixed(1);
  process.stderr.write(`[S4-EQUIV +${sec}s | RSS ${rss} MB] ${msg}\n`);
}

function readBinToSab(filePath, expectedBytes) {
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength !== expectedBytes) {
    throw new Error(`CACHE_CORRUPT: "${filePath}" ${buf.byteLength} !== ${expectedBytes}`);
  }
  const sab = new SharedArrayBuffer(expectedBytes);
  new Uint8Array(sab).set(buf);
  return sab;
}

function readBinToFloat64(filePath, expectedLen) {
  const expectedBytes = expectedLen * Float64Array.BYTES_PER_ELEMENT;
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength !== expectedBytes) {
    throw new Error(`CACHE_CORRUPT: "${filePath}" ${buf.byteLength} !== ${expectedBytes}`);
  }
  const ab = new ArrayBuffer(expectedBytes);
  new Uint8Array(ab).set(buf);
  return new Float64Array(ab);
}

function readStringLines(filePath, expectedLen) {
  if (expectedLen === 0) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const trimmed = raw.endsWith('\n') ? raw.slice(0, -1) : raw;
  const arr = trimmed.length === 0 ? [] : trimmed.split('\n');
  if (arr.length !== expectedLen) {
    throw new Error(`CACHE_CORRUPT: "${filePath}" lines ${arr.length} !== ${expectedLen}`);
  }
  return arr;
}

function runWorkerOnce(payload, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER_PATH);
    w.on('message', (msg) => {
      if (msg?.type === 'progress') {
        if (onProgress) onProgress(msg);
        return;
      }
      w.terminate().catch(() => {});
      if (msg?.ok) resolve(msg.result);
      else reject(new Error(`WORKER_FAILED: ${msg?.error ?? 'unknown'}`));
    });
    w.on('error', (err) => {
      w.terminate().catch(() => {});
      reject(err);
    });
    w.postMessage(payload);
  });
}

function getGitHead(repoRoot) {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`GIT_HEAD_FAILED: ${res.stderr}`);
  return res.stdout.trim();
}

function parseArgs(argv) {
  let step;
  let dir;
  let out;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--step') step = argv[++i];
    else if (a === '--dir') dir = argv[++i];
    else if (a === '--out') out = argv[++i];
    else if (a.startsWith('--step=')) step = a.slice('--step='.length);
    else if (a.startsWith('--dir=')) dir = a.slice('--dir='.length);
    else if (a.startsWith('--out=')) out = a.slice('--out='.length);
    else throw new Error(`UNKNOWN_ARG: ${a}`);
  }
  if (!step || !dir || !out) {
    throw new Error('Usage: --step <prepare|primary|verify> --dir <dev-csv> --out <external-out-dir>');
  }
  return { step, dir, out };
}

const t0 = performance.now();
const { step, dir, out } = parseArgs(process.argv.slice(2));
const { resolvedDir, resolvedOut } = validateIntakePaths({
  dir,
  out,
  repoRoot: DEFAULT_REPO_ROOT,
});
const cacheDir = path.join(resolvedOut, '_checkpoints', 'cache');
const tempTradesPath = path.join(resolvedOut, '_selected_trades_temp.json');
const reportPath = path.join(resolvedOut, 'phase6_1_equivalence_report.json');
const runLogPath = path.join(path.dirname(resolvedOut), 'run_log.jsonl');
const lockPath = path.join(DEFAULT_REPO_ROOT, 'research', 'preregistration', 'holdout_lock.json');

if (step === 'prepare') {
  log('Step S4-a1: Preparing PREREG-001 binary cache (--prepare-only)...', t0);
  await runPrereg001Study({
    dir: resolvedDir,
    out: resolvedOut,
    prepareOnly: true,
    allowDirtyForSyntheticTest: true, // Pass 1 writes zero run_log entries; allows running on branch before S6 commit
  });
  log('Step S4-a1 DONE: Binary cache ready.', t0);
} else if (step === 'primary') {
  log('Step S4-a2: Running ONLY primary_h15 (LONG + SHORT) from verified cache...', t0);
  const meta = JSON.parse(fs.readFileSync(path.join(cacheDir, 'meta.json'), 'utf8'));
  const N = meta.analysis_bars;
  const allFeatureNames = meta.all_feature_names;
  const numFeat = allFeatureNames.length;
  const H = PREREG_001_DEFAULTS.primary_horizon;
  const seConfig = new StatisticalEngineConfig();
  const wfConfig = {
    min_train_candles: PREREG_001_DEFAULTS.min_train_candles,
    val_window_candles: PREREG_001_DEFAULTS.val_window_candles,
    max_horizon: PREREG_001_DEFAULTS.max_horizon,
    min_train_samples: PREREG_001_DEFAULTS.min_train_samples,
    label_mode: seConfig.label_mode,
  };

  const eventTimesSab = readBinToSab(
    path.join(cacheDir, 'event_times_us.bin'),
    N * Float64Array.BYTES_PER_ELEMENT,
  );

  const loadGroup = (groupKey, count, sharedMatchIds = null) => ({
    count,
    candidateIds: readStringLines(path.join(cacheDir, `${groupKey}_cand_ids.txt`), count),
    matchIds: sharedMatchIds ?? readStringLines(path.join(cacheDir, `${groupKey}_match_ids.txt`), count),
    candleIndicesSab: readBinToSab(
      path.join(cacheDir, `${groupKey}_candle_idx.bin`),
      count * Int32Array.BYTES_PER_ELEMENT,
    ),
    timestampsSab: readBinToSab(
      path.join(cacheDir, `${groupKey}_timestamps.bin`),
      count * Float64Array.BYTES_PER_ELEMENT,
    ),
    flatFeaturesSab: readBinToSab(
      path.join(cacheDir, `${groupKey}_features.bin`),
      count * numFeat * Float64Array.BYTES_PER_ELEMENT,
    ),
    binSab: readBinToSab(
      path.join(cacheDir, `${groupKey}_H${H}_bin.bin`),
      count * Float64Array.BYTES_PER_ELEMENT,
    ),
    contSab: readBinToSab(
      path.join(cacheDir, `${groupKey}_H${H}_cont.bin`),
      count * Float64Array.BYTES_PER_ELEMENT,
    ),
    lValSab: readBinToSab(path.join(cacheDir, `${groupKey}_H${H}_lval.bin`), count),
    netReturns: readBinToFloat64(path.join(cacheDir, `${groupKey}_H${H}_net.bin`), count),
  });

  const longPack = loadGroup('long', meta.groups.long.count);
  const shortPack = loadGroup('short', meta.groups.short.count, longPack.matchIds);

  const makePayload = (taskId, pack, direction) => ({
    taskId,
    stageLabel: 's4_primary_h15',
    totalCandles: N,
    eventTimesSab,
    allFeatureNames,
    featureSetVersion: CANDLE_OHLCV_STATS_V1,
    direction,
    horizon: H,
    datasetIdentity: meta.dev_partition_identity,
    walkForwardConfig: wfConfig,
    candidateIds: pack.candidateIds,
    candleIndicesSab: pack.candleIndicesSab,
    flatFeaturesSab: pack.flatFeaturesSab,
    binLabelsSab: pack.binSab,
    contTargetsSab: pack.contSab,
    labelValidSab: pack.lValSab,
    emitProgress: true,
  });

  const onProg = (p) => {
    if (p.foldIndex === 1 || p.foldIndex % 6 === 0 || p.foldIndex === p.totalFolds) {
      log(`[primary_h15 ${p.direction}] fold ${p.foldIndex}/${p.totalFolds} (${p.foldSec.toFixed(1)}s)`, t0);
    }
  };

  const [longRes, shortRes] = await Promise.all([
    runWorkerOnce(makePayload(1, longPack, 'LONG'), onProg),
    runWorkerOnce(makePayload(2, shortPack, 'SHORT'), onProg),
  ]);

  const materialize = (res, pack) => {
    const n = res.pred_count;
    const orig = new Int32Array(res.pred_orig_idx_buf);
    const fIdx = new Int32Array(res.pred_fold_idx_buf);
    const pMeta = new Float64Array(res.log_p_meta_buf);
    const ridge = new Float64Array(res.ridge_pred_buf);
    const ts = new Float64Array(pack.timestampsSab);
    const ridgeByCid = new Map();
    const outArr = new Array(n);
    for (let i = 0; i < n; i++) {
      const oi = orig[i];
      const cid = pack.candidateIds[oi];
      ridgeByCid.set(cid, ridge[i]);
      outArr[i] = {
        candidate_id: cid,
        direction: res.direction,
        horizon: H,
        timestamp_us: ts[oi],
        p_meta: pMeta[i],
        fold_index: fIdx[i],
      };
    }
    return { preds: outArr, ridgeByCid };
  };

  const lMat = materialize(longRes, longPack);
  const sMat = materialize(shortRes, shortPack);

  const metaMap = new Map();
  const lCIdx = new Int32Array(longPack.candleIndicesSab);
  const sCIdx = new Int32Array(shortPack.candleIndicesSab);
  for (let i = 0; i < longPack.count; i++) {
    const nr = longPack.netReturns[i];
    metaMap.set(longPack.candidateIds[i], {
      match_id: longPack.matchIds[i],
      candle_index: lCIdx[i],
      net_return: Number.isNaN(nr) ? null : nr,
    });
  }
  for (let i = 0; i < shortPack.count; i++) {
    const nr = shortPack.netReturns[i];
    metaMap.set(shortPack.candidateIds[i], {
      match_id: shortPack.matchIds[i],
      candle_index: sCIdx[i],
      net_return: Number.isNaN(nr) ? null : nr,
    });
  }

  const sel = selectCausalTrades({
    horizon: H,
    quantile: 0.9,
    minTradesPerFoldForConsistency: PREREG_001_DEFAULTS.min_trades_per_fold_consistency,
    foldThresholds: {
      LONG: new Map(longRes.fold_thresholds),
      SHORT: new Map(shortRes.fold_thresholds),
    },
    longPredictions: lMat.preds,
    shortPredictions: sMat.preds,
    candidateMeta: metaMap,
  });

  const checks = {
    predictions_sha256_long: {
      expected: EXPECTED_PREREG_001.predictions_sha256_long,
      actual: longRes.predictions_sha256,
      match: longRes.predictions_sha256 === EXPECTED_PREREG_001.predictions_sha256_long,
    },
    predictions_sha256_short: {
      expected: EXPECTED_PREREG_001.predictions_sha256_short,
      actual: shortRes.predictions_sha256,
      match: shortRes.predictions_sha256 === EXPECTED_PREREG_001.predictions_sha256_short,
    },
    fold_manifest_hash_long: {
      expected: EXPECTED_PREREG_001.fold_manifest_hash_long,
      actual: longRes.fold_manifest_hash,
      match: longRes.fold_manifest_hash === EXPECTED_PREREG_001.fold_manifest_hash_long,
    },
    fold_manifest_hash_short: {
      expected: EXPECTED_PREREG_001.fold_manifest_hash_short,
      actual: shortRes.fold_manifest_hash,
      match: shortRes.fold_manifest_hash === EXPECTED_PREREG_001.fold_manifest_hash_short,
    },
    selected_trades: {
      expected: EXPECTED_PREREG_001.selected_trades,
      actual: sel.selected_trades.length,
      match: sel.selected_trades.length === EXPECTED_PREREG_001.selected_trades,
    },
    abstain_matches: {
      expected: EXPECTED_PREREG_001.abstain_matches,
      actual: sel.abstain_match_count,
      match: sel.abstain_match_count === EXPECTED_PREREG_001.abstain_matches,
    },
  };

  const allMatch = Object.values(checks).every((c) => c.match);
  console.log('S4_REPRO_CHECKS=' + JSON.stringify(checks, null, 2));
  if (!allMatch) {
    throw new Error('REPRODUCIBILITY_MISMATCH: regenerated primary_h15 differs from PREREG-001 report!');
  }

  const tradesExport = sel.selected_trades.map((t) => ({
    candidate_id: t.candidate_id,
    match_id: t.match_id,
    direction: t.direction,
    fold_index: t.fold_index,
    candle_index: t.candle_index,
    timestamp_us: t.timestamp_us,
    p_meta: t.p_meta,
    ridge_predicted_return:
      t.direction === 'LONG' ? lMat.ridgeByCid.get(t.candidate_id) : sMat.ridgeByCid.get(t.candidate_id),
    phase5_net_return: t.net_return,
  }));

  const payload = {
    dataset_identity_raw: meta.dataset_identity_raw,
    dev_partition_identity: meta.dev_partition_identity,
    horizon: H,
    reproducibility_checks: checks,
    long_manifest: longRes.manifest,
    short_manifest: shortRes.manifest,
    selected_trades: tradesExport,
  };
  assertNoForbiddenPriceKeys(payload);
  fs.writeFileSync(tempTradesPath, JSON.stringify(payload), 'utf8');
  log(`Step S4-a2 DONE: All 6 PREREG-001 hashes/counts matched 100%! Saved temporary trades to "${tempTradesPath}".`, t0);
} else if (step === 'verify') {
  log('Step S4-b: Loading DEV CSVs & replaying 3,891 selected trades via PaperExecutionEngine (FOLD_MANIFEST_SET)...', t0);
  const saved = JSON.parse(fs.readFileSync(tempTradesPath, 'utf8'));
  const lock = await readHoldoutLock(lockPath);
  const adapter = new ExchangeKlineCsvAdapter({
    interval: '1m',
    holdoutLockPath: lockPath,
  });
  const intake = await adapter.loadDirectory(resolvedDir);
  if (intake.manifest.dataset_identity_raw !== saved.dataset_identity_raw) {
    throw new Error('DATASET_IDENTITY_MISMATCH during S4-b verify');
  }
  const analysisCandles = intake.candles.filter((c) => c.start_time < lock.dev_end_time_us_exclusive);
  intake.candles.length = 0;

  const longFoldByIdx = new Map(saved.long_manifest.folds.map((f) => [f.fold_index, f]));
  const shortFoldByIdx = new Map(saved.short_manifest.folds.map((f) => [f.fold_index, f]));

  const resolver = new InMemoryFeatureSnapshotResolver();
  const sb = new ResearchSignalBuilder(
    {
      p_meta_threshold: 0.0,
      min_predicted_return: -1e9,
      max_stale_tolerance_us: 0,
    },
    resolver,
  );

  const signals = [];
  const tradeBySigId = new Map();
  for (const t of saved.selected_trades) {
    const c = analysisCandles[t.candle_index];
    const foldEntry =
      t.direction === 'LONG' ? longFoldByIdx.get(t.fold_index) : shortFoldByIdx.get(t.fold_index);
    if (!foldEntry || foldEntry.status !== 'EVALUATED') {
      throw new Error(`MISSING_EVALUATED_FOLD: dir=${t.direction}, fold=${t.fold_index}`);
    }
    const snap = {
      feature_snapshot_id: `fsnap_s4_${t.candidate_id}`,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      dataset_identity: saved.dev_partition_identity,
      instrument: c.instrument,
      interval: c.interval,
      candle_index: t.candle_index,
      timestamp_us: t.timestamp_us,
    };
    resolver.register(snap);
    const cand = {
      candidate_id: t.candidate_id,
      match_id: t.match_id,
      pattern_id: 'pat_prereg001_selected',
      pattern: 'UDU',
      direction: t.direction,
      candidate_timestamp_us: t.timestamp_us,
      candidate_candle_index: t.candle_index,
      instrument: c.instrument,
      interval: c.interval,
      source_event_ids: [c.event_id],
    };
    const sig = sb.build({
      candidate: cand,
      horizon: saved.horizon,
      feature_snapshot: snap,
      reference_price: Number.parseFloat(c.close),
      logistic_prediction: {
        candidate_id: t.candidate_id,
        direction: t.direction,
        horizon: saved.horizon,
        timestamp_us: t.timestamp_us,
        p_meta: t.p_meta,
        actual_label: null,
        fold_index: t.fold_index,
        model_id: foldEntry.logistic_model_id,
      },
      ridge_prediction: {
        candidate_id: t.candidate_id,
        direction: t.direction,
        horizon: saved.horizon,
        timestamp_us: t.timestamp_us,
        predicted_return: t.ridge_predicted_return,
        actual_return: null,
        fold_index: t.fold_index,
        model_id: foldEntry.ridge_model_id,
      },
      logistic_model_id: foldEntry.logistic_model_id,
      ridge_model_id: foldEntry.ridge_model_id,
    });
    signals.push(sig);
    tradeBySigId.set(sig.signal_id, t);
  }

  const eligibleBuiltCount = signals.filter((s) => s.status === 'ELIGIBLE').length;
  log(`Built ${signals.length} ResearchSignals (ELIGIBLE=${eligibleBuiltCount}). Running PaperExecutionEngine...`, t0);

  const seCfg = new StatisticalEngineConfig();
  const targetNotional = 10_000.0;
  const engine = new PaperExecutionEngine(
    {
      latency_mode: 'ZERO_LATENCY',
      slippage_model: 'FIXED_BPS',
      fixed_slippage_bps: 1.0,
      taker_fee_bps: 5.0,
      target_notional_usdt: targetNotional,
      initial_equity_usdt: 100_000.0,
      interval_us: 60_000_000,
    },
    resolver,
  );

  const simOut = engine.run({
    admission_mode: 'FOLD_MANIFEST_SET',
    fold_manifests: [saved.long_manifest, saved.short_manifest],
    candles: analysisCandles,
    signals,
    dataset_identity: saved.dev_partition_identity,
    signal_config_hash: sb.config.signal_config_hash,
  });

  const positions = simOut.result.positions;
  let openCount = 0;
  let closedCount = 0;
  let maxAbsDeltaVsCompute = 0;
  let sumDeltaVsCompute = 0;
  let maxAbsDeltaVsSavedP5 = 0;
  let sumP6NetRet = 0;
  let sumP5NetRet = 0;

  for (const pos of positions) {
    if (pos.exit_candle_index === null) {
      openCount++;
      continue;
    }
    closedCount++;
    const t = tradeBySigId.get(pos.signal_id);
    const i = t.candle_index;
    const baseEntry = Number.parseFloat(analysisCandles[i + 1].open);
    const baseExit = Number.parseFloat(analysisCandles[i + 1 + saved.horizon].open);
    const p5Exact = computeExecutableNetReturn(t.direction, baseEntry, baseExit, seCfg.cost).net_return_exact;
    const p6NetRet = pos.net_pnl / targetNotional;

    const delta = p6NetRet - p5Exact;
    const absDelta = Math.abs(delta);
    if (absDelta > maxAbsDeltaVsCompute) maxAbsDeltaVsCompute = absDelta;
    sumDeltaVsCompute += delta;

    const absDeltaSaved = Math.abs(p6NetRet - t.phase5_net_return);
    if (absDeltaSaved > maxAbsDeltaVsSavedP5) maxAbsDeltaVsSavedP5 = absDeltaSaved;

    sumP6NetRet += p6NetRet;
    sumP5NetRet += p5Exact;
  }

  const admissionReasonCounts = {};
  for (const reason of Object.values(simOut.result.admission_rejection_reasons)) {
    admissionReasonCounts[reason] = (admissionReasonCounts[reason] ?? 0) + 1;
  }

  const gitCommit = getGitHead(DEFAULT_REPO_ROOT);
  const verificationReport = {
    run_type: 'ENGINEERING_VERIFICATION',
    completed_at_utc: new Date().toISOString(),
    git_commit: gitCommit,
    price_redacted: true,
    reproducibility_checks: saved.reproducibility_checks,
    signals_built: signals.length,
    signals_eligible: eligibleBuiltCount,
    n_trade: closedCount,
    max_abs_delta_vs_computeExecutableNetReturn: maxAbsDeltaVsCompute,
    max_abs_delta_vs_phase5_saved: maxAbsDeltaVsSavedP5,
    mean_delta: closedCount > 0 ? sumDeltaVsCompute / closedCount : null,
    mean_net_return_phase6_pct: closedCount > 0 ? (sumP6NetRet / closedCount) * 100 : null,
    mean_net_return_phase5_pct: closedCount > 0 ? (sumP5NetRet / closedCount) * 100 : null,
    within_1e12_tolerance: maxAbsDeltaVsCompute <= 1e-12 && maxAbsDeltaVsSavedP5 <= 1e-12,
    positions_open: openCount,
    positions_closed: closedCount,
    positions_expired: simOut.result.expired_execution_requests,
    admission_summary: {
      total_signals: simOut.result.total_signals,
      eligible_admitted: simOut.result.eligible_signals,
      builder_rejected: simOut.result.builder_rejected_signals,
      admission_rejected: simOut.result.admission_rejected_signals,
      admission_rejection_counts_by_reason: admissionReasonCounts,
    },
    simulation_identity_hash: simOut.result.simulation_identity_hash,
    simulation_result_hash: simOut.simulation_result_hash,
    fold_manifest_set_hash: simOut.result.fold_manifest_set_hash,
  };

  assertNoForbiddenPriceKeys(verificationReport);
  fs.writeFileSync(reportPath, JSON.stringify(verificationReport, null, 2) + '\n', 'utf8');

  // Append S4(c) ENGINEERING_VERIFICATION entry to run_log.jsonl (no new hypothesis!)
  const logEntry = {
    timestamp_utc: verificationReport.completed_at_utc,
    run_type: 'ENGINEERING_VERIFICATION',
    verification_scope: 'PHASE5_PHASE6_EQUIVALENCE_PREREG_001_DEV',
    git_commit: gitCommit,
    dataset_identity_raw: saved.dataset_identity_raw,
    n_trade: verificationReport.n_trade,
    max_abs_delta: verificationReport.max_abs_delta_vs_computeExecutableNetReturn,
    mean_delta: verificationReport.mean_delta,
    mean_net_return_phase6_pct: verificationReport.mean_net_return_phase6_pct,
    within_1e12_tolerance: verificationReport.within_1e12_tolerance,
    fold_manifest_set_hash: verificationReport.fold_manifest_set_hash,
    simulation_identity_hash: verificationReport.simulation_identity_hash,
    simulation_result_hash: verificationReport.simulation_result_hash,
  };
  assertNoForbiddenPriceKeys(logEntry);
  fs.appendFileSync(runLogPath, JSON.stringify(logEntry) + '\n', 'utf8');

  // S4(d): Delete temporary trade list AND binary cache immediately!
  fs.rmSync(tempTradesPath, { force: true });
  fs.rmSync(path.join(resolvedOut, '_checkpoints'), { recursive: true, force: true });

  console.log('S4_VERIFICATION_REPORT=' + JSON.stringify(verificationReport, null, 2));
  console.log('TEMP_TRADES_EXISTS=' + fs.existsSync(tempTradesPath));
  console.log('CHECKPOINTS_EXISTS=' + fs.existsSync(path.join(resolvedOut, '_checkpoints')));
} else {
  throw new Error(`UNKNOWN_STEP: ${step}`);
}
