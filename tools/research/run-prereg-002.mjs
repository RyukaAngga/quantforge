#!/usr/bin/env node
/**
 * QuantForge Phase 5.3 — PREREG-002 Full DEV Study Orchestrator (candle-flow-v1.0.0, 23 Features)
 *
 * Implements locked PREREG-002 v1.0 Sections 0–8 on DEV market data:
 *   - Enforces clean Git working tree, exact PREREG-002.md SHA-256 binding, dual LOCKED hold-out seals
 *     (holdout_lock.json + holdout_lock_002.json, both unlock_count = 0), and external output directory.
 *   - Zero-swap two-phase architecture tuned for 2-core / 3.8 GB RAM local hardware:
 *       * Pass 1 (`--prepare-only`): loads DEV CSVs with `includeTakerBuyVolume: true`, validates
 *         Section 5.2 order-flow bounds, builds System 1 candidates, streams past-only 23-feature
 *         snapshots AND Section 5.3 pre-normalization flow-shuffled (blockSize=61) flow columns,
 *         writes compact price-redacted binary cache (`_checkpoints/cache/`), releases raw candles,
 *         and executes model-level future-mutation zero-leakage invariance on 23-feature CANDLE_FLOW_V1.
 *       * Pass 2 (`--from-cache`): executes checkpointed stages across 2 SharedArrayBuffer flat-array
 *         workers (`prereg-001-worker.mjs`):
 *           01. Section 5.1 PREREG-001 Reproducibility Gate (21-feat H=15, exact 4 SHA-256 hashes!)
 *           02. Primary Confirmatory H=15 (23-feat CANDLE_FLOW_V1) + paired 23-vs-21 bootstrap,
 *               random selection & direction comparators, cost stress, Section 3.5 breakeven
 *               diagnostics, 10-decile calibration, and Section 5.4 empirical MDE power curve.
 *           03. Determinism check (23-feat H=15 Run #2 bit-identical hashes).
 *           04. Section 5.3 Flow-Shuffle Placebo (blockSize=61 pre-normalization, paired vs 21-feat).
 *           05. Label-Shuffle Null Control (blockSize=61, 23-feat H=15).
 *           06. Section 5.4 Planted-Signal (+40 bps) End-to-End Recovery on 23-feat pipeline.
 *           07. Exploratory Horizons H=5 & H=60 (H=1 excluded per Section 3.4) + BH-FDR (5%).
 *       * Default (neither flag): runs Pass 1 (if cache absent/mismatched) then spawns clean Pass 2.
 *   - Strictly redacts all raw asset price levels from reports, logs, and binary caches.
 *
 * Usage:
 *   node --max-old-space-size=3072 --expose-gc tools/research/run-prereg-002.mjs \
 *     --dir C:\ryuka\binance\dev-csv --out C:\ryuka\qf-data\reports\prereg-002-dev --workers 2
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
  assertDualHoldoutLocksClean,
  computePartitionDatasetIdentity,
  formatEpochUsUtc,
} from '../../services/market-data/dist/index.js';
import {
  FeatureEngine,
  FeatureEngineConfig,
  OHLCVFeatureExtractor,
  TradeFeatureExtractor,
  PastOnlyZScoreNormalizer,
} from '../../services/feature-engine/dist/index.js';
import {
  PatternEngine,
  PatternEngineConfig,
} from '../../services/pattern-engine/dist/index.js';
import {
  StatisticalEngine,
  StatisticalEngineConfig,
  MetaLabelCandidateBuilder,
  ResearchCostModel,
  MetaLabelBuilder,
  CANDLE_FLOW_V1,
  CANDLE_OHLCV_STATS_V1,
  resolveFeatureSet,
  extractStrictActiveFeatures,
  SeededRng,
  selectCausalTrades,
  computeUtcBlockBootstrap,
  computePairedUtcBlockBootstrapDiff,
  evaluateRandomSelectionComparator,
  evaluateRandomDirectionComparator,
  evaluateCostStressGrid,
  buildDecileCalibrationTable,
  benjaminiHochbergFdr,
  generateFlowShuffleIndices,
  computePairedFeatureSetDiffBootstrap,
  computeDirectionalBreakevenDiagnostics,
  evaluatePrereg002DevDecision,
  UTC_DAY_US,
} from '../../services/statistical-engine/dist/index.js';
import {
  DEFAULT_REPO_ROOT,
  validateIntakePaths,
  validateDirectoryEntries,
  assertNoForbiddenPriceKeys,
} from './dataset-intake.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const WORKER_PATH = fileURLToPath(new URL('./prereg-001-worker.mjs', import.meta.url));
const CACHE_SCHEMA_VERSION = 'prereg002-cache-v1';
const STAGE_SCHEMA_VERSION = 'prereg002-stage-v1';

export const EXPECTED_PREREG_001_HASHES = Object.freeze({
  predictions_sha256_long: 'b2c7e21bc6db4f35b66611c7b0c596fe6603c42a99b09a6ae0daea95a32ace7e',
  predictions_sha256_short: '1ce57ca5ee0a6bb6d0f391abaf4c4e5a9f0a09b2e6ede22454c71f23e601207b',
  fold_manifest_hash_long: '2e47e4f4297d9ea2f4562158ffa7dd25d8cb3a1797c557fe046047adfa6e5870',
  fold_manifest_hash_short: '5c5001f6b7d65a58fb05dd869446cd5b9aecd8859c8355ad2759a088ea65c715',
});

export const PREREG_002_DEFAULTS = Object.freeze({
  min_train_candles: 129_600,
  val_window_candles: 21_600,
  max_horizon: 60,
  min_train_samples: 2_300,
  primary_horizon: 15,
  exploratory_horizons: [5, 60], // Section 3.4: H=1 excluded
  all_horizons: [15, 5, 60],
  bootstrap_block_days: 5,
  bootstrap_replicates: 10_000,
  bootstrap_seed: 42,
  random_comparator_seeds: 100,
  min_trades_per_fold_consistency: 30,
  flow_shuffle_block_size: 61,
  flow_shuffle_seed: 20261213,
  label_shuffle_block_size: 61,
  label_shuffle_seed: 20260731,
  planted_bps_levels: [2, 5, 10, 20, 40],
  planted_seeds_per_level: 20,
  round_trip_cost_bps: 12,
});

function rssMb() {
  return (process.memoryUsage().rss / 1048576).toFixed(1);
}

function makeLogger(t0, progressLogPath) {
  if (progressLogPath) {
    fs.mkdirSync(path.dirname(progressLogPath), { recursive: true });
  }
  return (msg) => {
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    const line = `[PREREG-002 +${sec}s | RSS ${rssMb()} MB] ${msg}\n`;
    process.stderr.write(line);
    if (progressLogPath) {
      try {
        fs.appendFileSync(progressLogPath, line, 'utf8');
      } catch {
        // non-fatal
      }
    }
  };
}

function writeFileAtomic(filePath, data, encoding) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  if (encoding) fs.writeFileSync(tmpPath, data, encoding);
  else fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, filePath);
}

function writeTypedArrayFile(filePath, arr) {
  const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  writeFileAtomic(filePath, buf);
}

function readBinToSab(filePath, expectedBytes) {
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength !== expectedBytes) {
    throw new Error(
      `CACHE_CORRUPT: "${filePath}" size ${buf.byteLength} !== expected ${expectedBytes} bytes`,
    );
  }
  const sab = new SharedArrayBuffer(expectedBytes);
  new Uint8Array(sab).set(buf);
  return sab;
}

function readBinToFloat64(filePath, expectedLen) {
  const expectedBytes = expectedLen * Float64Array.BYTES_PER_ELEMENT;
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength !== expectedBytes) {
    throw new Error(
      `CACHE_CORRUPT: "${filePath}" size ${buf.byteLength} !== expected ${expectedBytes} bytes`,
    );
  }
  const ab = new ArrayBuffer(expectedBytes);
  new Uint8Array(ab).set(buf);
  return new Float64Array(ab);
}

function writeStringLines(filePath, arr) {
  writeFileAtomic(filePath, arr.length === 0 ? '' : arr.join('\n') + '\n', 'utf8');
}

function readStringLines(filePath, expectedLen) {
  if (expectedLen === 0) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const trimmed = raw.endsWith('\n') ? raw.slice(0, -1) : raw;
  const arr = trimmed.length === 0 ? [] : trimmed.split('\n');
  if (arr.length !== expectedLen) {
    throw new Error(`CACHE_CORRUPT: "${filePath}" lines ${arr.length} !== expected ${expectedLen}`);
  }
  return arr;
}

function getDirSizeBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const p = path.join(dirPath, ent.name);
    if (ent.isDirectory()) total += getDirSizeBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

function getGitState(repoRoot) {
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' });
  if (status.status !== 0) throw new Error(`GIT_STATUS_FAILED: ${status.stderr || 'git status failed'}`);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  if (head.status !== 0) throw new Error(`GIT_HEAD_FAILED: ${head.stderr || 'git rev-parse HEAD failed'}`);
  return {
    dirtyOutput: status.stdout.trim(),
    isClean: status.stdout.trim().length === 0,
    headCommit: head.stdout.trim(),
  };
}

function makeRunSignature({ gitCommit, datasetIdentityRaw, preregSha, cfg }) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        cache_schema: CACHE_SCHEMA_VERSION,
        stage_schema: STAGE_SCHEMA_VERSION,
        git_commit: gitCommit,
        dataset_identity_raw: datasetIdentityRaw,
        preregistration_sha256: preregSha,
        cfg,
      }),
    )
    .digest('hex');
}

function readStageCheckpoint(stagesDir, name, expectedSignature) {
  const filePath = path.join(stagesDir, `${name}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (
      parsed &&
      parsed.schema_version === STAGE_SCHEMA_VERSION &&
      parsed.stage === name &&
      parsed.signature === expectedSignature &&
      parsed.data !== undefined
    ) {
      return parsed.data;
    }
  } catch {
    // ignore corrupt checkpoint
  }
  return null;
}

function writeStageCheckpoint(stagesDir, name, signature, data) {
  const payload = {
    schema_version: STAGE_SCHEMA_VERSION,
    stage: name,
    signature,
    saved_at_utc: new Date().toISOString(),
    data,
  };
  assertNoForbiddenPriceKeys(payload);
  writeFileAtomic(path.join(stagesDir, `${name}.json`), JSON.stringify(payload) + '\n', 'utf8');
}

class WorkerPool {
  constructor(numWorkers = 2, onProgress = null) {
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.inflight = new Map();
    this.nextTaskId = 1;
    this.onProgress = onProgress;

    for (let i = 0; i < numWorkers; i++) {
      const w = new Worker(WORKER_PATH);
      w.on('message', (msg) => this._onMessage(w, msg));
      w.on('error', (err) => this._onFatal(err));
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  _onMessage(worker, msg) {
    if (msg && msg.type === 'progress') {
      if (typeof this.onProgress === 'function') this.onProgress(msg);
      return;
    }
    const pending = this.inflight.get(msg.taskId);
    this.inflight.delete(msg.taskId);
    this.idle.push(worker);
    this._pump();
    if (!pending) return;
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(new Error(`WORKER_TASK_FAILED: ${msg.error}`));
  }

  _onFatal(err) {
    for (const [, p] of this.inflight.entries()) p.reject(err);
    this.inflight.clear();
  }

  _pump() {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const w = this.idle.pop();
      const job = this.queue.shift();
      this.inflight.set(job.taskId, job);
      w.postMessage(job.payload);
    }
  }

  runTask(payload) {
    return new Promise((resolve, reject) => {
      const taskId = this.nextTaskId++;
      this.queue.push({ taskId, payload: { ...payload, taskId }, resolve, reject });
      this._pump();
    });
  }

  async close() {
    await Promise.all(this.workers.map((w) => w.terminate()));
    this.workers = [];
    this.idle = [];
  }
}

export async function verifyPrereg002Governance(repoRoot = REPO_ROOT) {
  const docPath = path.join(repoRoot, 'research/preregistration/PREREG-002.md');
  const lock1Path = path.join(repoRoot, 'research/preregistration/holdout_lock.json');
  const lock2Path = path.join(repoRoot, 'research/preregistration/holdout_lock_002.json');

  const docBuf = await fsp.readFile(docPath);
  const actualSha = createHash('sha256').update(docBuf).digest('hex');

  const lock1 = await readHoldoutLock(lock1Path);
  const lock2 = await readHoldoutLock(lock2Path);
  assertDualHoldoutLocksClean([lock1, lock2]);

  if (lock2.preregistration_sha256 !== actualSha) {
    throw new Error(
      `PREREG002_HASH_MISMATCH: lock2=${lock2.preregistration_sha256} !== doc=${actualSha}`,
    );
  }

  return {
    prereg002_sha256: actualSha,
    lock1_status: lock1.status,
    lock2_status: lock2.status,
    feature_set_23: resolveFeatureSet(CANDLE_FLOW_V1).version,
    feature_set_21: resolveFeatureSet(CANDLE_OHLCV_STATS_V1).version,
    horizons: [...PREREG_002_DEFAULTS.all_horizons],
  };
}

export async function auditOrderFlowFeatureValidity(devDir, lock2Path) {
  const adapter = new ExchangeKlineCsvAdapter({
    instrument: 'BTC/USDT',
    interval: '1m',
    holdoutLockPath: lock2Path,
    includeTakerBuyVolume: true,
  });
  const loaded = await adapter.loadDirectory(devDir);
  const fe = new FeatureEngine();
  const { featureVectors } = fe.generateFeatureVectors(loaded.candles);

  let validFlowBars = 0;
  let zeroVolBars = 0;
  let outOfBoundsBars = 0;
  let nanFlowBars = 0;

  for (let i = 0; i < loaded.candles.length; i++) {
    const vol = Number.parseFloat(loaded.candles[i].volume);
    const ratio = featureVectors[i].raw_features.buy_volume_ratio;
    const imb = featureVectors[i].raw_features.volume_imbalance;
    if (vol === 0) {
      zeroVolBars++;
      if (ratio !== null || imb !== null) outOfBoundsBars++;
      continue;
    }
    if (ratio === null || imb === null || Number.isNaN(ratio) || Number.isNaN(imb)) {
      nanFlowBars++;
    } else if (ratio < 0 || ratio > 1 || imb < -1 || imb > 1) {
      outOfBoundsBars++;
    } else {
      validFlowBars++;
    }
  }

  const shuffleCheck = generateFlowShuffleIndices(Math.min(loaded.candles.length, 500), 61, 20261213);

  return {
    dataset_identity_raw: loaded.manifest.dataset_identity_raw,
    ignored_columns: loaded.manifest.ignored_columns,
    total_candles: loaded.candles.length,
    valid_flow_bars: validFlowBars,
    zero_volume_bars: zeroVolBars,
    nan_flow_bars: nanFlowBars,
    out_of_bounds_bars: outOfBoundsBars,
    flow_shuffle_sample_len: shuffleCheck.length,
    flow_validity_passed: outOfBoundsBars === 0 && nanFlowBars === 0,
  };
}

/**
 * Streams past-only features across all N candles, auditing Section 5.2 flow validity AND
 * building Section 5.3 pre-normalization block-shuffled flow values for candidate indices.
 */
function extractCandidateFeatureSnapshotsAndFlowShuffle(
  candles,
  neededIndices,
  featureEngineOptions,
  flowShuffleBlockSize,
  flowShuffleSeed,
) {
  const cfg = new FeatureEngineConfig(featureEngineOptions);
  const ohlcvExt = new OHLCVFeatureExtractor(cfg.ohlcv);
  const tradeExt = new TradeFeatureExtractor();
  const normalizer = new PastOnlyZScoreNormalizer(cfg.normalizer);
  const map = new Map();

  const N = candles.length;
  const rawBuyRatio = new Float64Array(N);
  const rawVolImb = new Float64Array(N);
  let validFlowBars = 0;
  let zeroVolBars = 0;
  let outOfBoundsBars = 0;
  let nanFlowBars = 0;

  for (let t = 0; t < N; t++) {
    const candle = candles[t];
    if (!candle.is_closed) throw new Error(`UNCLOSED_CANDLE_AT_${t}`);

    const ohlcv = ohlcvExt.extract(candles, t);
    const trade = tradeExt.extract(candle);

    const vol = Number.parseFloat(candle.volume);
    const ratio = trade.buy_volume_ratio;
    const imb = trade.volume_imbalance;
    if (vol === 0) {
      zeroVolBars++;
      if (ratio !== null || imb !== null) outOfBoundsBars++;
      rawBuyRatio[t] = Number.NaN;
      rawVolImb[t] = Number.NaN;
    } else if (ratio === null || imb === null || !Number.isFinite(ratio) || !Number.isFinite(imb)) {
      nanFlowBars++;
      rawBuyRatio[t] = Number.NaN;
      rawVolImb[t] = Number.NaN;
    } else {
      if (ratio < -1e-12 || ratio > 1 + 1e-12 || imb < -1 - 1e-12 || imb > 1 + 1e-12) {
        outOfBoundsBars++;
      } else {
        validFlowBars++;
      }
      rawBuyRatio[t] = ratio;
      rawVolImb[t] = imb;
    }

    const rawFeatures = {
      log_return: ohlcv.log_return,
      relative_range: ohlcv.relative_range,
      relative_body: ohlcv.relative_body,
      relative_upper_wick: ohlcv.relative_upper_wick,
      relative_lower_wick: ohlcv.relative_lower_wick,
      volume_ratio: ohlcv.volume_ratio,
      rolling_volatility: ohlcv.rolling_volatility,
      momentum: ohlcv.momentum,
      trade_count: trade.trade_count,
      buy_volume_ratio: trade.buy_volume_ratio,
      volume_imbalance: trade.volume_imbalance,
      average_trade_size: trade.average_trade_size,
      vwap: trade.vwap,
      vwap_deviation: trade.vwap_deviation,
    };
    const { normalized, statuses } = normalizer.normalizeRecord(rawFeatures);

    if (neededIndices.has(t)) {
      const ts = candle.timestamps.event_time;
      map.set(ts, {
        feature_set_id: `feat_${candle.provider}_${candle.instrument}_${candle.interval}_${ts}`,
        provider: candle.provider,
        instrument: candle.instrument,
        interval: candle.interval,
        timestamp_us: ts,
        timestamps: candle.timestamps,
        source_event_ids: [candle.event_id],
        feature_set_version: cfg.feature_set_version,
        config_hash: cfg.featureConfigHash,
        raw_features: rawFeatures,
        normalized_features: normalized,
        normalization_statuses: statuses,
      });
    }
  }

  // PREREG-002 Section 5.3: Block-shuffle the 2 flow columns BEFORE past-only z-score normalization!
  const perm = generateFlowShuffleIndices(N, flowShuffleBlockSize, flowShuffleSeed);
  const shufNorm = new PastOnlyZScoreNormalizer(cfg.normalizer);
  const shuffledFlowByTs = new Map();

  for (let t = 0; t < N; t++) {
    const src = perm[t];
    const r = rawBuyRatio[src];
    const im = rawVolImb[src];
    const { normalized } = shufNorm.normalizeRecord({
      buy_volume_ratio: Number.isFinite(r) ? r : null,
      volume_imbalance: Number.isFinite(im) ? im : null,
    });
    if (neededIndices.has(t)) {
      const ts = candles[t].timestamps.event_time;
      const nb = normalized.buy_volume_ratio;
      const ni = normalized.volume_imbalance;
      shuffledFlowByTs.set(ts, [
        nb === null || !Number.isFinite(nb) ? Number.NaN : nb,
        ni === null || !Number.isFinite(ni) ? Number.NaN : ni,
      ]);
    }
  }

  return {
    snapshotsByTimestamp: map,
    shuffledFlowByTs,
    featureConfigHash: cfg.featureConfigHash,
    flowValidityAudit: {
      total_analysis_bars: N,
      valid_flow_bars: validFlowBars,
      zero_volume_bars: zeroVolBars,
      nan_flow_bars: nanFlowBars,
      out_of_bounds_bars: outOfBoundsBars,
      passed: outOfBoundsBars === 0 && nanFlowBars === 0 && validFlowBars > 0,
    },
  };
}

function packAndWriteCandidateGroup({
  groupKey,
  cacheDir,
  candidates,
  candles,
  snapshotsByTimestamp,
  shuffledFlowByTs,
  featureSet23,
  labelBuilder,
  horizons,
  writeMatchIds = true,
}) {
  const M = candidates.length;
  const P = featureSet23.active_features.length; // 23 features (superset of 21 & 10)
  const allFeatureNames = featureSet23.active_features;

  const candidateIds = new Array(M);
  const matchIds = writeMatchIds ? new Array(M) : null;
  const candleIndices = new Int32Array(M);
  const timestamps = new Float64Array(M);
  const flatFeatures = new Float64Array(M * P);
  const flowShufCols = new Float64Array(M * 2);
  const featValid23 = new Uint8Array(M);

  for (let i = 0; i < M; i++) {
    const cand = candidates[i];
    candidateIds[i] = cand.candidate_id;
    if (matchIds) matchIds[i] = cand.match_id;
    candleIndices[i] = cand.candidate_candle_index;
    timestamps[i] = cand.candidate_timestamp_us;

    const snap = snapshotsByTimestamp.get(cand.candidate_timestamp_us);
    if (!snap) throw new Error(`MISSING_FEATURE_SNAPSHOT: timestamp=${cand.candidate_timestamp_us}`);

    const ext = extractStrictActiveFeatures(cand, snap, featureSet23, true);
    featValid23[i] = ext.is_valid ? 1 : 0;
    const baseOff = i * P;
    for (let j = 0; j < P; j++) {
      flatFeatures[baseOff + j] = ext.features[allFeatureNames[j]];
    }

    const sf = shuffledFlowByTs.get(cand.candidate_timestamp_us);
    flowShufCols[i * 2] = sf ? sf[0] : Number.NaN;
    flowShufCols[i * 2 + 1] = sf ? sf[1] : Number.NaN;
  }

  writeStringLines(path.join(cacheDir, `${groupKey}_cand_ids.txt`), candidateIds);
  if (matchIds) writeStringLines(path.join(cacheDir, `${groupKey}_match_ids.txt`), matchIds);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_candle_idx.bin`), candleIndices);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_timestamps.bin`), timestamps);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_features.bin`), flatFeatures);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_flow_shuf.bin`), flowShufCols);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_feat_valid23.bin`), featValid23);

  const horizonBaseRates = {};
  const binArr = new Float64Array(M);
  const contArr = new Float64Array(M);
  const lValArr = new Uint8Array(M);
  const netArr = new Float64Array(M);
  const ratioArr = new Float64Array(M);

  for (const H of horizons) {
    let validCnt = 0;
    let posCnt = 0;
    for (let i = 0; i < M; i++) {
      const cand = candidates[i];
      const lbl = labelBuilder.buildLabel(cand, H, candles);
      if (
        lbl.is_valid &&
        lbl.binary_meta_label !== null &&
        lbl.continuous_target !== null &&
        lbl.net_return !== null
      ) {
        binArr[i] = lbl.binary_meta_label;
        contArr[i] = lbl.continuous_target;
        lValArr[i] = 1;
        netArr[i] = lbl.net_return;
        const cIdx = cand.candidate_candle_index;
        const entryP = Number.parseFloat(candles[cIdx + 1].open);
        const exitP = Number.parseFloat(candles[cIdx + 1 + H].open);
        // Dimensionless ratio ONLY (zero raw BTC price levels!)
        ratioArr[i] = exitP / entryP;
        if (featValid23[i] === 1) {
          validCnt++;
          if (lbl.binary_meta_label === 1) posCnt++;
        }
      } else {
        binArr[i] = Number.NaN;
        contArr[i] = Number.NaN;
        lValArr[i] = 0;
        netArr[i] = Number.NaN;
        ratioArr[i] = Number.NaN;
      }
    }

    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_bin.bin`), binArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_cont.bin`), contArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_lval.bin`), lValArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_net.bin`), netArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_ratio.bin`), ratioArr);

    const rate = validCnt > 0 ? posCnt / validCnt : 0;
    horizonBaseRates[H] = {
      valid_samples: validCnt,
      positive_count: posCnt,
      base_rate: rate,
      base_rate_pct: rate * 100,
      severe_class_imbalance: validCnt > 0 && (rate < 0.05 || rate > 0.95),
    };
  }

  return { count: M, horizons: [...horizons], horizonBaseRates };
}

function loadCachedGroupBase(cacheDir, groupKey, count, numFeatures, sharedMatchIds = null) {
  const candidateIds = readStringLines(path.join(cacheDir, `${groupKey}_cand_ids.txt`), count);
  const matchIds = sharedMatchIds ?? readStringLines(path.join(cacheDir, `${groupKey}_match_ids.txt`), count);
  const candleIndicesSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_candle_idx.bin`),
    count * Int32Array.BYTES_PER_ELEMENT,
  );
  const timestampsSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_timestamps.bin`),
    count * Float64Array.BYTES_PER_ELEMENT,
  );
  const flatFeaturesSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_features.bin`),
    count * numFeatures * Float64Array.BYTES_PER_ELEMENT,
  );
  const flowShufCols = readBinToFloat64(path.join(cacheDir, `${groupKey}_flow_shuf.bin`), count * 2);

  return {
    groupKey,
    count,
    candidateIds,
    matchIds,
    candleIndicesSab,
    timestampsSab,
    flatFeaturesSab,
    flowShufCols,
    candleIndices: new Int32Array(candleIndicesSab),
    timestamps: new Float64Array(timestampsSab),
  };
}

function loadCachedHorizonLabels(cacheDir, groupKey, count, horizon) {
  const binSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_H${horizon}_bin.bin`),
    count * Float64Array.BYTES_PER_ELEMENT,
  );
  const contSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_H${horizon}_cont.bin`),
    count * Float64Array.BYTES_PER_ELEMENT,
  );
  const lValSab = readBinToSab(path.join(cacheDir, `${groupKey}_H${horizon}_lval.bin`), count);
  const netReturns = readBinToFloat64(path.join(cacheDir, `${groupKey}_H${horizon}_net.bin`), count);
  const priceRatios = readBinToFloat64(path.join(cacheDir, `${groupKey}_H${horizon}_ratio.bin`), count);

  return {
    binSab,
    contSab,
    lValSab,
    binView: new Float64Array(binSab),
    contView: new Float64Array(contSab),
    lValView: new Uint8Array(lValSab),
    netReturns,
    priceRatios,
  };
}

function buildFlowShuffledFeatureSab(pack, allFeatureNames) {
  const numFeat = allFeatureNames.length;
  const colBuy = allFeatureNames.indexOf('buy_volume_ratio');
  const colImb = allFeatureNames.indexOf('volume_imbalance');
  if (colBuy < 0 || colImb < 0) {
    throw new Error('MISSING_FLOW_COLUMNS_IN_FEATURE_BUFFER');
  }
  const srcView = new Float64Array(pack.flatFeaturesSab);
  const dstSab = new SharedArrayBuffer(pack.flatFeaturesSab.byteLength);
  const dstView = new Float64Array(dstSab);
  dstView.set(srcView);
  for (let i = 0; i < pack.count; i++) {
    const off = i * numFeat;
    dstView[off + colBuy] = pack.flowShufCols[i * 2];
    dstView[off + colImb] = pack.flowShufCols[i * 2 + 1];
  }
  return dstSab;
}

function buildBlockShuffledLabelBuffers(longCount, lH, sH, blockSize, seed) {
  const M = longCount;
  const validIndices = [];
  for (let i = 0; i < M; i++) {
    if (lH.lValView[i] === 1 && sH.lValView[i] === 1) validIndices.push(i);
  }
  const numBlocks = Math.ceil(validIndices.length / blockSize);
  const blockOrder = Array.from({ length: numBlocks }, (_, k) => k);
  const rng = new SeededRng(seed);
  for (let i = numBlocks - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    const tmp = blockOrder[i];
    blockOrder[i] = blockOrder[j];
    blockOrder[j] = tmp;
  }
  const permutedIndices = new Int32Array(validIndices.length);
  let ptr = 0;
  for (const b of blockOrder) {
    const start = b * blockSize;
    const end = Math.min(validIndices.length, start + blockSize);
    for (let k = start; k < end; k++) permutedIndices[ptr++] = validIndices[k];
  }
  const cloneWithPerm = (hObj) => {
    const binSab = new SharedArrayBuffer(M * Float64Array.BYTES_PER_ELEMENT);
    const contSab = new SharedArrayBuffer(M * Float64Array.BYTES_PER_ELEMENT);
    const binView = new Float64Array(binSab);
    const contView = new Float64Array(contSab);
    const shufNet = new Float64Array(M);
    binView.set(hObj.binView);
    contView.set(hObj.contView);
    shufNet.set(hObj.netReturns);
    for (let k = 0; k < validIndices.length; k++) {
      const dst = validIndices[k];
      const src = permutedIndices[k];
      binView[dst] = hObj.binView[src];
      contView[dst] = hObj.contView[src];
      shufNet[dst] = hObj.netReturns[src];
    }
    return { binSab, contSab, lValSab: hObj.lValSab, netReturns: shufNet };
  };
  return { LONG: cloneWithPerm(lH), SHORT: cloneWithPerm(sH) };
}

function materializeLogisticPredictions(workerRes, pack) {
  const n = workerRes.pred_count;
  const origIdx = new Int32Array(workerRes.pred_orig_idx_buf);
  const foldIdx = new Int32Array(workerRes.pred_fold_idx_buf);
  const pMeta = new Float64Array(workerRes.log_p_meta_buf);
  const out = new Array(n);
  const dir = workerRes.direction;
  const H = workerRes.horizon;
  const cIds = pack.candidateIds;
  const ts = pack.timestamps;
  for (let i = 0; i < n; i++) {
    const oi = origIdx[i];
    out[i] = {
      candidate_id: cIds[oi],
      direction: dir,
      horizon: H,
      timestamp_us: ts[oi],
      p_meta: pMeta[i],
      fold_index: foldIdx[i],
    };
  }
  return out;
}

function buildCandidateMetaMapFromArrays(longPack, shortPack, longNet, shortNet) {
  const map = new Map();
  for (let i = 0; i < longPack.count; i++) {
    const nr = longNet[i];
    map.set(longPack.candidateIds[i], {
      match_id: longPack.matchIds[i],
      candle_index: longPack.candleIndices[i],
      net_return: Number.isNaN(nr) ? null : nr,
    });
  }
  for (let i = 0; i < shortPack.count; i++) {
    const nr = shortNet[i];
    map.set(shortPack.candidateIds[i], {
      match_id: shortPack.matchIds[i],
      candle_index: shortPack.candleIndices[i],
      net_return: Number.isNaN(nr) ? null : nr,
    });
  }
  return map;
}

function summarizeWorkerHeader(res) {
  return {
    direction: res.direction,
    horizon: res.horizon,
    total_candidates: res.total_candidates,
    fold_count: res.fold_count,
    evaluated_fold_count: res.evaluated_fold_count,
    fold_manifest_hash: res.fold_manifest_hash,
    predictions_sha256: res.predictions_sha256,
    coverage_partition_valid: res.coverage_partition_valid,
    classification_metrics: res.classification_metrics,
    regression_metrics: res.regression_metrics,
    unpredicted_count: res.unpredicted_count,
    unpredicted_reasons_counts: res.unpredicted_reasons_counts,
  };
}

function buildUtcDailyAggregates(trades) {
  const map = new Map();
  for (const t of trades) {
    const dayIdx = Math.floor(t.timestamp_us / UTC_DAY_US);
    let agg = map.get(dayIdx);
    if (!agg) {
      agg = { day_index: dayIdx, sum_return: 0, trade_count: 0 };
      map.set(dayIdx, agg);
    }
    agg.sum_return += t.net_return;
    agg.trade_count += 1;
  }
  return [...map.values()].sort((a, b) => a.day_index - b.day_index);
}

function buildDayReturnsMap(trades) {
  const map = new Map();
  for (const t of trades) {
    const dayKey = String(Math.floor(t.timestamp_us / UTC_DAY_US));
    let arr = map.get(dayKey);
    if (!arr) {
      arr = [];
      map.set(dayKey, arr);
    }
    arr.push(t.net_return);
  }
  return map;
}

function computeSelectedGrossReturns(selectedTrades, longPack, shortPack, lH, sH) {
  const longIdx = new Map(longPack.candidateIds.map((id, i) => [id, i]));
  const shortIdx = new Map(shortPack.candidateIds.map((id, i) => [id, i]));
  const gross = [];
  for (const t of selectedTrades) {
    if (t.direction === 'LONG') {
      const idx = longIdx.get(t.candidate_id);
      const ratio = idx !== undefined ? lH.priceRatios[idx] : Number.NaN;
      if (Number.isFinite(ratio)) gross.push(ratio - 1.0);
    } else {
      const idx = shortIdx.get(t.candidate_id);
      const ratio = idx !== undefined ? sH.priceRatios[idx] : Number.NaN;
      if (Number.isFinite(ratio)) gross.push(1.0 - ratio);
    }
  }
  return gross;
}

function bootstrapTwoSidedPValueFromTrades({
  trades,
  oosStartUs,
  oosEndUs,
  blockDays,
  replicates,
  seed,
}) {
  if (trades.length === 0) return 1.0;
  const firstDay = Math.floor(oosStartUs / UTC_DAY_US);
  const totalDays = Math.floor(oosEndUs / UTC_DAY_US) - firstDay + 1;
  const daySum = new Float64Array(totalDays);
  const dayCnt = new Float64Array(totalDays);
  for (const t of trades) {
    const d = Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay;
    if (d >= 0 && d < totalDays) {
      daySum[d] += t.net_return;
      dayCnt[d] += 1;
    }
  }
  const effBlock = Math.min(blockDays, totalDays);
  const numCand = totalDays - effBlock + 1;
  const blocksPer = Math.ceil(totalDays / effBlock);
  const rng = new SeededRng(seed);
  let leZero = 0;
  let geZero = 0;
  for (let b = 0; b < replicates; b++) {
    let sr = 0;
    let sc = 0;
    let filled = 0;
    for (let k = 0; k < blocksPer && filled < totalDays; k++) {
      const st = rng.nextInt(numCand);
      const take = Math.min(effBlock, totalDays - filled);
      for (let j = 0; j < take; j++) {
        sr += daySum[st + j];
        sc += dayCnt[st + j];
      }
      filled += take;
    }
    const stat = sc > 0 ? sr / sc : 0;
    if (stat <= 0) leZero++;
    if (stat >= 0) geZero++;
  }
  return Math.min(1.0, (2.0 * (1 + Math.min(leZero, geZero))) / (replicates + 1));
}

function evaluateEmpiricalVolatilityMde({
  selectedTrades,
  oosStartUs,
  oosEndUs,
  bpsLevels,
  seedsPerLevel,
  blockDays,
  bootstrapReplicates,
}) {
  const firstDay = Math.floor(oosStartUs / UTC_DAY_US);
  const totalDays = Math.floor(oosEndUs / UTC_DAY_US) - firstDay + 1;
  const numBlocks = Math.ceil(totalDays / blockDays);
  const meanOrig =
    selectedTrades.length > 0
      ? selectedTrades.reduce((a, t) => a + t.net_return, 0) / selectedTrades.length
      : 0;

  const levels = [];
  let mdeBps = null;

  for (const bps of bpsLevels) {
    const delta = bps / 10_000;
    let detected = 0;
    let sumPoint = 0;
    let sumCiLo = 0;

    for (let s = 1; s <= seedsPerLevel; s++) {
      const rng = new SeededRng(8000 + bps * 100 + s);
      const blockSigns = new Int8Array(numBlocks);
      for (let b = 0; b < numBlocks; b++) blockSigns[b] = rng.nextFloat() < 0.5 ? -1 : 1;

      const synthTrades = selectedTrades.map((t) => {
        const d = Math.max(0, Math.min(totalDays - 1, Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay));
        const bIdx = Math.floor(d / blockDays);
        return {
          timestamp_us: t.timestamp_us,
          net_return: (t.net_return - meanOrig) * blockSigns[bIdx] + delta,
        };
      });

      const boot = computeUtcBlockBootstrap({
        trades: synthTrades,
        oosStartUs,
        oosEndUs,
        blockDays,
        replicates: bootstrapReplicates,
        seed: 42 + s,
      });

      sumPoint += boot.point_estimate;
      sumCiLo += boot.ci_lower_95;
      if (boot.point_estimate > 0 && boot.ci_lower_95 > 0) detected++;
    }

    const powerFrac = seedsPerLevel > 0 ? detected / seedsPerLevel : 0;
    if (mdeBps === null && powerFrac >= 0.8) mdeBps = bps;
    levels.push({
      planted_bps: bps,
      planted_pct: bps * 0.01,
      seeds: seedsPerLevel,
      detected_count: detected,
      power_fraction: powerFrac,
      power_pct: powerFrac * 100,
      mean_point_estimate_pct: (sumPoint / seedsPerLevel) * 100,
      mean_ci_lower_95_pct: (sumCiLo / seedsPerLevel) * 100,
    });
  }

  return {
    mde_bps_at_80pct_power: mdeBps,
    mde_pct_at_80pct_power: mdeBps !== null ? mdeBps * 0.01 : null,
    levels,
  };
}

/**
 * Pass 1: Loads DEV CSVs with `includeTakerBuyVolume: true`, validates Section 5.2 flow bounds,
 * generates System 1 candidates, computes 23-feature snapshots + pre-normalization flow-shuffle,
 * writes price-redacted binary cache, releases candles, and verifies 23-feature zero-leakage invariance.
 */
async function prepareBinaryCache({
  resolvedDir,
  cacheDir,
  lock2Path,
  lock2,
  actualPreregSha,
  gitState,
  cfg,
  signature,
  logStage,
  getPeakRssBytes,
  t0,
}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  logStage(`[Pass 1/2] Loading DEV CSVs with taker-buy order-flow columns from "${resolvedDir}"...`);

  const adapter = new ExchangeKlineCsvAdapter({
    instrument: 'BTC/USDT',
    interval: '1m',
    holdoutLockPath: lock2Path,
    includeTakerBuyVolume: true,
  });
  const intake = await adapter.loadDirectory(resolvedDir);

  const identityMatches = intake.manifest.dataset_identity_raw === lock2.dev_dataset_identity_raw;
  if (!identityMatches) {
    throw new Error(
      `DATASET_IDENTITY_MISMATCH: loaded "${intake.manifest.dataset_identity_raw}" !== expected "${lock2.dev_dataset_identity_raw}"`,
    );
  }

  const devEndUs = lock2.dev_end_time_us_exclusive;
  const holdStartUs = lock2.holdout_start_time_us_inclusive;
  const analysisCandles = [];
  let embargoBars = 0;
  for (let i = 0; i < intake.candles.length; i++) {
    const c = intake.candles[i];
    if (c.start_time >= holdStartUs) {
      throw new Error(`HOLDOUT_CANDLE_DETECTED_IN_DEV: start_time=${c.start_time}`);
    }
    if (c.start_time < devEndUs) analysisCandles.push(c);
    else embargoBars++;
  }
  intake.candles.length = 0;

  const N = analysisCandles.length;
  if (N <= cfg.min_train_candles + cfg.max_horizon + 10) {
    throw new Error(`INSUFFICIENT_ANALYSIS_BARS: N=${N}`);
  }

  const firstAnalysisStartUtc = formatEpochUsUtc(analysisCandles[0].start_time);
  const lastAnalysisEndUtc = formatEpochUsUtc(analysisCandles[N - 1].end_time);

  const devPartitionIdentity = computePartitionDatasetIdentity({
    dataset_identity_raw: intake.manifest.dataset_identity_raw,
    partition: 'DEV',
    start_time_us_inclusive: analysisCandles[0].start_time,
    end_time_us_exclusive: devEndUs,
    excluded_holdout_sha256: createHash('sha256')
      .update(lock2.holdout_files.map((f) => `${f.filename}:${f.sha256_raw}`).join('\n'))
      .digest('hex'),
  });

  {
    const eventTimesUs = new Float64Array(N);
    for (let i = 0; i < N; i++) eventTimesUs[i] = analysisCandles[i].timestamps.event_time;
    writeTypedArrayFile(path.join(cacheDir, 'event_times_us.bin'), eventTimesUs);
  }

  logStage(`[Pass 1/2] Running System 1 PatternEngine on ${N} analysis bars (${embargoBars} embargo bars excluded)...`);
  const peConfig = new PatternEngineConfig();
  const pe = new PatternEngine(peConfig);
  const matches = pe.processBatch(analysisCandles);

  const candBuilder = new MetaLabelCandidateBuilder();
  let longPatternCands = new Array(matches.length);
  let shortPatternCands = new Array(matches.length);
  const neededIndices = new Set();
  for (let i = 0; i < matches.length; i++) {
    const [lc, sc] = candBuilder.buildCandidates(matches[i]);
    longPatternCands[i] = lc;
    shortPatternCands[i] = sc;
    neededIndices.add(lc.candidate_candle_index);
  }

  logStage(
    `[Pass 1/2] Streaming past-only 23 features + Section 5.2 flow audit + Section 5.3 pre-normalization flow-shuffle (blockSize=${cfg.flow_shuffle_block_size})...`,
  );
  const { snapshotsByTimestamp, shuffledFlowByTs, featureConfigHash, flowValidityAudit } =
    extractCandidateFeatureSnapshotsAndFlowShuffle(
      analysisCandles,
      neededIndices,
      undefined,
      cfg.flow_shuffle_block_size,
      cfg.flow_shuffle_seed,
    );
  neededIndices.clear();

  logStage(
    `[Pass 1/2] Section 5.2 Flow Validity: valid=${flowValidityAudit.valid_flow_bars}, zeroVol=${flowValidityAudit.zero_volume_bars}, nan=${flowValidityAudit.nan_flow_bars}, oob=${flowValidityAudit.out_of_bounds_bars}, passed=${flowValidityAudit.passed}`,
  );

  logStage('[Pass 1/2] Packing compact price-redacted 23-feature binary cache (_checkpoints/cache/)...');
  const seConfig = new StatisticalEngineConfig();
  const fSet23 = resolveFeatureSet(CANDLE_FLOW_V1);
  const costModel = new ResearchCostModel(seConfig.cost);
  const labelBuilder = new MetaLabelBuilder(costModel, {
    label_mode: seConfig.label_mode,
    interval_us: seConfig.interval_us,
  });

  const longMeta = packAndWriteCandidateGroup({
    groupKey: 'long',
    cacheDir,
    candidates: longPatternCands,
    candles: analysisCandles,
    snapshotsByTimestamp,
    shuffledFlowByTs,
    featureSet23: fSet23,
    labelBuilder,
    horizons: cfg.all_horizons,
    writeMatchIds: true,
  });
  longPatternCands = [];
  if (typeof globalThis.gc === 'function') globalThis.gc();

  const shortMeta = packAndWriteCandidateGroup({
    groupKey: 'short',
    cacheDir,
    candidates: shortPatternCands,
    candles: analysisCandles,
    snapshotsByTimestamp,
    shuffledFlowByTs,
    featureSet23: fSet23,
    labelBuilder,
    horizons: cfg.all_horizons,
    writeMatchIds: false,
  });
  shortPatternCands = [];
  shuffledFlowByTs.clear();
  if (typeof globalThis.gc === 'function') globalThis.gc();

  const baseRates = {};
  const severeImbalanceFlags = [];
  for (const H of cfg.all_horizons) {
    const lr = longMeta.horizonBaseRates[H];
    const sr = shortMeta.horizonBaseRates[H];
    if (lr.severe_class_imbalance) severeImbalanceFlags.push(`H${H}_LONG`);
    if (sr.severe_class_imbalance) severeImbalanceFlags.push(`H${H}_SHORT`);
    baseRates[`H${H}`] = { LONG: lr, SHORT: sr };
  }

  // Retain ONLY fold-0 prefix for model-level future-mutation zero-leakage invariance on 23 features!
  const leakPrefixLen = Math.min(
    N,
    cfg.min_train_candles + cfg.max_horizon + 1 + cfg.val_window_candles + cfg.primary_horizon + 5,
  );
  const prefixCandles = analysisCandles.slice(0, leakPrefixLen);
  const prefixMatches = matches.filter((m) => m.match_end_index < leakPrefixLen);
  const prefixOrigSnaps = new Map();
  for (const m of prefixMatches) {
    const ts = prefixCandles[m.match_end_index].timestamps.event_time;
    const snap = snapshotsByTimestamp.get(ts);
    if (snap) prefixOrigSnaps.set(ts, snap);
  }
  analysisCandles.length = 0;
  matches.length = 0;
  snapshotsByTimestamp.clear();
  if (typeof globalThis.gc === 'function') globalThis.gc();

  logStage(`[Pass 1/2] Running 23-feature Model-Level Zero-Leakage Check (future mutation on ${leakPrefixLen} prefix bars)...`);
  let leakageComparedPredictions = 0;
  let leakageCheckPassed = false;
  {
    const se = new StatisticalEngine(seConfig);
    const val0Start = cfg.min_train_candles + cfg.max_horizon + 1;
    const mutStart = Math.min(leakPrefixLen - 1, val0Start + Math.floor(cfg.val_window_candles / 2));
    const mutCutoffTs = prefixCandles[mutStart].timestamps.event_time;
    const mutatedCandles = prefixCandles.map((c, idx) => {
      if (idx < mutStart) return c;
      const scale = 10.0;
      const vol = Number.parseFloat(c.volume);
      return {
        ...c,
        open: (Number.parseFloat(c.open) * scale).toFixed(2),
        high: (Number.parseFloat(c.high) * scale).toFixed(2),
        low: (Number.parseFloat(c.low) * scale).toFixed(2),
        close: (Number.parseFloat(c.close) * scale).toFixed(2),
        taker_buy_base_volume: vol > 0 ? (vol * 0.99).toFixed(8) : c.taker_buy_base_volume,
      };
    });
    const { snapshotsByTimestamp: mutSnaps } = extractCandidateFeatureSnapshotsAndFlowShuffle(
      mutatedCandles,
      new Set(prefixMatches.map((m) => m.match_end_index)),
      undefined,
      cfg.flow_shuffle_block_size,
      cfg.flow_shuffle_seed,
    );
    const leakWfCfg = {
      min_train_candles: cfg.min_train_candles,
      val_window_candles: cfg.val_window_candles,
      max_horizon: cfg.max_horizon,
      min_train_samples: Math.min(cfg.min_train_samples, 50),
    };
    const dsOrig = se.generateDataset(prefixMatches, prefixCandles, prefixOrigSnaps, [cfg.primary_horizon], {
      feature_set_version: CANDLE_FLOW_V1,
    });
    const wfOrig = se.runExpandingWalkForward({
      samples: dsOrig,
      candles: prefixCandles,
      direction: 'LONG',
      horizon: cfg.primary_horizon,
      dataset_identity: devPartitionIdentity,
      feature_set_version: CANDLE_FLOW_V1,
      walkForwardConfig: leakWfCfg,
    });
    dsOrig.length = 0;
    prefixOrigSnaps.clear();

    const dsMut = se.generateDataset(prefixMatches, mutatedCandles, mutSnaps, [cfg.primary_horizon], {
      feature_set_version: CANDLE_FLOW_V1,
    });
    const wfMut = se.runExpandingWalkForward({
      samples: dsMut,
      candles: mutatedCandles,
      direction: 'LONG',
      horizon: cfg.primary_horizon,
      dataset_identity: devPartitionIdentity,
      feature_set_version: CANDLE_FLOW_V1,
      walkForwardConfig: leakWfCfg,
    });
    dsMut.length = 0;
    mutSnaps.clear();

    const fOrig = wfOrig.folds.find((f) => f.status === 'EVALUATED');
    const fMut = wfMut.folds.find((f) => f.status === 'EVALUATED');
    leakageCheckPassed =
      fOrig !== undefined &&
      fMut !== undefined &&
      fOrig.fold_index === fMut.fold_index &&
      Object.is(fOrig.logistic_weights.beta0, fMut.logistic_weights.beta0) &&
      Object.is(fOrig.ridge_weights.beta0, fMut.ridge_weights.beta0);

    if (leakageCheckPassed) {
      for (const [bA, bB] of [
        [fOrig.logistic_weights.beta, fMut.logistic_weights.beta],
        [fOrig.ridge_weights.beta, fMut.ridge_weights.beta],
      ]) {
        if (bA.length !== bB.length) leakageCheckPassed = false;
        for (let j = 0; j < bA.length; j++) {
          if (!Object.is(bA[j], bB[j])) leakageCheckPassed = false;
        }
      }
      const mutPredById = new Map(wfMut.logistic_predictions.map((p) => [p.candidate_id, p.p_meta]));
      for (const p of wfOrig.logistic_predictions) {
        if (p.timestamp_us >= mutCutoffTs) continue;
        leakageComparedPredictions++;
        if (!mutPredById.has(p.candidate_id) || !Object.is(p.p_meta, mutPredById.get(p.candidate_id))) {
          leakageCheckPassed = false;
        }
      }
      if (leakageComparedPredictions === 0) leakageCheckPassed = false;
    }
  }
  prefixCandles.length = 0;
  prefixMatches.length = 0;
  if (typeof globalThis.gc === 'function') globalThis.gc();

  const meta = {
    schema_version: CACHE_SCHEMA_VERSION,
    signature,
    price_redacted: true,
    created_at_utc: new Date().toISOString(),
    git_commit: gitState.headCommit,
    preregistration_sha256: actualPreregSha,
    dataset_identity_raw: intake.manifest.dataset_identity_raw,
    ignored_columns: intake.manifest.ignored_columns,
    dev_partition_identity: devPartitionIdentity,
    identity_matches_prereg: identityMatches,
    instrument: intake.manifest.instrument,
    interval: intake.manifest.interval,
    total_loaded_bars: N + embargoBars,
    analysis_bars: N,
    embargo_bars: embargoBars,
    first_analysis_start_utc: firstAnalysisStartUtc,
    last_analysis_end_utc: lastAnalysisEndUtc,
    pattern_engine_config_hash: peConfig.configHash,
    feature_engine_config_hash: featureConfigHash,
    statistical_engine_config_hash: seConfig.configHash,
    all_feature_names: [...fSet23.active_features],
    flow_validity_audit: flowValidityAudit,
    base_rates: baseRates,
    severe_imbalance_flags: severeImbalanceFlags,
    leakage_check: {
      passed: leakageCheckPassed,
      compared_predictions: leakageComparedPredictions,
    },
    groups: {
      long: { count: longMeta.count, horizons: longMeta.horizons },
      short: { count: shortMeta.count, horizons: shortMeta.horizons },
    },
    prepare_wall_time_ms: performance.now() - t0,
    prepare_peak_rss_mb: getPeakRssBytes() / 1048576,
  };

  assertNoForbiddenPriceKeys(meta);
  writeFileAtomic(path.join(cacheDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

  const cacheMb = (getDirSizeBytes(cacheDir) / 1048576).toFixed(1);
  logStage(
    `[Pass 1/2] Binary cache ready (${cacheMb} MB, zero raw prices) | Leakage check passed=${leakageCheckPassed} (compared=${leakageComparedPredictions})`,
  );
  return meta;
}

function buildMarkdownReport(report) {
  const p = report.primary_h15_23feat;
  const b21 = report.repro_prereg001_h15_21feat;
  const diag = p.breakeven_diagnostics;
  const dec = report.dev_decision;
  const hc = report.health_checks;
  const fmtPct = (v, d = 4) => `${v >= 0 ? '+' : ''}${Number(v).toFixed(d)}%`;
  const fmtPlain = (v, d = 2) => `${Number(v).toFixed(d)}%`;

  const lines = [
    '# QuantForge — Laporan Hasil DEV PREREG-002 (Order-Flow 23 Fitur)',
    '',
    `- **Keputusan DEV (Section 4):** \`${report.final_status}\` (allow_holdout_unlock: \`${dec.allow_holdout_unlock}\`)`,
    `- **Hold-out Lock 001 / 002:** \`${report.governance.lock1_status}\` / \`${report.governance.lock2_status}\` (keduanya \`unlock_count = 0\`)`,
    `- **Git Commit:** \`${report.git_commit}\``,
    `- **PREREG-002 SHA-256:** \`${report.governance.prereg002_sha256}\``,
    `- **Dataset Identity Raw:** \`${report.dataset.dataset_identity_raw}\``,
    `- **Rentang Analisis DEV:** ${report.dataset.first_analysis_start_utc} s.d. ${report.dataset.last_analysis_end_utc} (${report.dataset.analysis_bars.toLocaleString('en-US')} bar, ${report.dataset.embargo_bars.toLocaleString('en-US')} bar embargo 31 Jul 2026 dikecualikan)`,
    '',
    '## 1. Pemeriksaan Kesehatan Pipeline (PREREG-002 Section 5)',
    '',
    '| # | Pemeriksaan | Status | Ringkasan Bukti |',
    '| :--- | :--- | :--- | :--- |',
    `| 1 | Reproduksi PREREG-001 (21 fitur, H=15) | **${hc.repro_prereg001_exact.passed ? 'PASS' : 'FAIL'}** | 4/4 hash identik bit-per-bit; n=${b21.selected_trade_count}, Rbar=${fmtPct(b21.mean_net_return_pct)} |`,
    `| 2 | Validitas Fitur Aliran (Section 5.2) | **${hc.flow_validity.passed ? 'PASS' : 'FAIL'}** | valid=${hc.flow_validity.valid_flow_bars}, zeroVol=${hc.flow_validity.zero_volume_bars}, NaN=${hc.flow_validity.nan_flow_bars}, OOB=${hc.flow_validity.out_of_bounds_bars} |`,
    `| 3 | Zero-Leakage Tingkat Model (23 fitur) | **${hc.zero_leakage_23feat.passed ? 'PASS' : 'FAIL'}** | ${hc.zero_leakage_23feat.compared_predictions} prediksi pre-mutasi identik bit-per-bit |`,
    `| 4 | Determinisme (23 fitur, Run #1 vs #2) | **${hc.determinism_23feat.passed ? 'PASS' : 'FAIL'}** | predictions_sha256 & fold_manifest_hash LONG/SHORT identik |`,
    `| 5 | Cakupan Prediksi (Coverage Partition) | **${hc.coverage_partition.passed ? 'PASS' : 'FAIL'}** | LONG=${hc.coverage_partition.long_valid}, SHORT=${hc.coverage_partition.short_valid} |`,
    `| 6 | Plasebo Aliran (Flow-Shuffle block=61, pre-norm) | **${hc.flow_shuffle_placebo.passed ? 'PASS' : 'FAIL'}** | diff vs 21-fitur=${fmtPct(hc.flow_shuffle_placebo.diff_vs_21_pct)}, CI95=[${fmtPct(hc.flow_shuffle_placebo.diff_vs_21_ci95_low_pct)}, ${fmtPct(hc.flow_shuffle_placebo.diff_vs_21_ci95_high_pct)}] |`,
    `| 7 | Kontrol Null Label-Shuffle (block=61) | **${hc.label_shuffle_null.passed ? 'PASS' : 'FAIL'}** | Rbar=${fmtPct(hc.label_shuffle_null.mean_net_return_pct)}, CI95=[${fmtPct(hc.label_shuffle_null.ci95_low_pct)}, ${fmtPct(hc.label_shuffle_null.ci95_high_pct)}] |`,
    `| 8 | Kontrol Positif Planted-Signal (+40 bps, 23 fitur) | **${hc.planted_signal_40bps.passed ? 'PASS' : 'FAIL'}** | Rbar=${fmtPct(hc.planted_signal_40bps.mean_net_return_pct)}, ROC-AUC LONG=${fmtPlain((hc.planted_signal_40bps.roc_auc_long ?? 0) * 100)}, SHORT=${fmtPlain((hc.planted_signal_40bps.roc_auc_short ?? 0) * 100)} |`,
    '',
    '## 2. Hasil Utama DEV — `candle-flow-v1.0.0` (23 Fitur, H = 15)',
    '',
    `- **Trade Terpilih:** ${p.selected_trade_count.toLocaleString('en-US')} (konflik ABSTAIN: ${p.abstained_conflicts.toLocaleString('en-US')})`,
    `- **Mean Net Return (1,0x biaya):** **${fmtPct(p.mean_net_return_pct)}** · CI 95% blok 5-hari: [${fmtPct(p.ci95_low_pct)}, ${fmtPct(p.ci95_high_pct)}]`,
    `- **Win Rate Net:** ${fmtPlain(p.win_rate_pct)} · CI 95%: [${fmtPlain(p.win_rate_ci95_low_pct)}, ${fmtPlain(p.win_rate_ci95_high_pct)}]`,
    `- **Selisih vs Seleksi Acak (100 seed):** ${fmtPct(p.diff_vs_random_select.point_diff_pct)} · CI 95%: [${fmtPct(p.diff_vs_random_select.ci95_low_pct)}, ${fmtPct(p.diff_vs_random_select.ci95_high_pct)}]`,
    `- **Selisih vs Arah Acak (100 seed):** ${fmtPct(p.diff_vs_random_direction.point_diff_pct)} · CI 95%: [${fmtPct(p.diff_vs_random_direction.ci95_low_pct)}, ${fmtPct(p.diff_vs_random_direction.ci95_high_pct)}]`,
    `- **Nilai Tambah Aliran Order (23 fitur − 21 fitur, blok 5-hari):** ${fmtPct(p.diff_23_vs_21_block5d.point_diff_pct)} · CI 95%: [${fmtPct(p.diff_23_vs_21_block5d.ci95_low_pct)}, ${fmtPct(p.diff_23_vs_21_block5d.ci95_high_pct)}]`,
    `- **Konsistensi Fold (>= 30 trade):** ${p.fold_consistency.positive_fold_count}/${p.fold_consistency.eligible_fold_count} fold positif (${fmtPlain(p.fold_consistency.positive_fold_fraction * 100)})`,
    `- **Stres Biaya 1,5x:** ${fmtPct(p.cost_stress_1_5x_pct)}`,
    '',
    '## 3. Diagnostik Arah & Syarat Impas (PREREG-002 Section 3.5)',
    '',
    `- **Rata-rata Gross Return (sebelum biaya):** ${fmtPct(diag.mean_gross_return_pct)}`,
    `- **Akurasi Arah (gross > 0):** ${fmtPlain(diag.directional_accuracy_pct)} · Wilson CI 95%: [${fmtPlain(diag.directional_accuracy_ci95_low_pct)}, ${fmtPlain(diag.directional_accuracy_ci95_high_pct)}]`,
    `- **Rata-rata Gerak Mutlak (\`m\`):** ${diag.mean_abs_move_bps.toFixed(2)} bps`,
    `- **Akurasi Arah Impas (\`50% + 12 / (2m)\`):** ${diag.breakeven_accuracy_pct !== null ? fmtPlain(diag.breakeven_accuracy_pct) : 'N/A'}`,
    `- **Selisih Akurasi Aktual − Impas:** ${diag.accuracy_gap_vs_breakeven_pp !== null ? `${diag.accuracy_gap_vs_breakeven_pp >= 0 ? '+' : ''}${diag.accuracy_gap_vs_breakeven_pp.toFixed(2)} pp` : 'N/A'}`,
    '',
    '## 4. Evaluasi 8 Kriteria Keputusan DEV (Section 4)',
    '',
    '| Kriteria | Status |',
    '| :--- | :--- |',
    ...Object.entries(dec.criteria).map(([k, v]) => `| \`${k}\` | **${v ? 'PASS' : 'FAIL'}** |`),
    '',
    '## 5. Eksploratori (H = 5, H = 60, Arah Terpisah + BH-FDR 5%)',
    '',
    '| Hipotesis | n Trade | Mean Net Return | CI 95% Blok 5-Hari | Gross Return | Akurasi Arah | p-value | BH-FDR q-value |',
    '| :--- | ---: | ---: | :--- | ---: | ---: | ---: | ---: |',
    ...report.exploratory_fdr.rows.map(
      (r) =>
        `| ${r.hypothesis_id} | ${r.n_trades} | ${fmtPct(r.mean_net_return_pct)} | [${fmtPct(r.ci95_low_pct)}, ${fmtPct(r.ci95_high_pct)}] | ${fmtPct(r.mean_gross_return_pct)} | ${fmtPlain(r.directional_accuracy_pct)} | ${r.p_value.toFixed(4)} | ${r.q_value.toFixed(4)} |`,
    ),
    '',
    '## 6. Daya Deteksi Empiris (MDE Power Curve, 23 Fitur)',
    '',
    `- **MDE pada daya 80%:** ${p.mde_power.mde_bps_at_80pct_power !== null ? `+${p.mde_power.mde_bps_at_80pct_power} bps` : '> +40 bps'}`,
    '',
  ];
  return lines.join('\n');
}

export async function runPrereg002Study(options) {
  const t0 = performance.now();
  let peakRssBytes = process.memoryUsage().rss;
  const samplePeak = () => {
    const cur = process.memoryUsage().rss;
    if (cur > peakRssBytes) peakRssBytes = cur;
    return peakRssBytes;
  };
  const rssTimer = setInterval(samplePeak, 150);
  if (typeof rssTimer.unref === 'function') rssTimer.unref();

  try {
    const {
      dir,
      out,
      repoRoot = DEFAULT_REPO_ROOT,
      numWorkers = 2,
      prepareOnly = false,
      fromCache = false,
      fresh = false,
      emitFoldProgress = true,
      allowDirtyForTest = false,
    } = options;

    if (prepareOnly && fromCache) {
      throw new Error('INVALID_CLI_ARGS: cannot combine --prepare-only and --from-cache');
    }

    const cfg = { ...PREREG_002_DEFAULTS };
    const { resolvedDir, resolvedOut } = validateIntakePaths({ dir, out, repoRoot });
    if (!fromCache) validateDirectoryEntries(resolvedDir);

    const gitState = getGitState(repoRoot);
    if (!gitState.isClean && !allowDirtyForTest) {
      throw new Error(
        `DIRTY_WORKING_TREE_REJECTED: commit/stash all changes before running PREREG-002 DEV analysis. Dirty:\n${gitState.dirtyOutput}`,
      );
    }

    const gov = await verifyPrereg002Governance(repoRoot);
    const lock2Path = path.join(repoRoot, 'research/preregistration/holdout_lock_002.json');
    const lock2 = await readHoldoutLock(lock2Path);

    const progressLogPath = path.join(resolvedOut, 'progress.log');
    const logStage = makeLogger(t0, progressLogPath);
    const checkpointsRoot = path.join(resolvedOut, '_checkpoints');
    const cacheDir = path.join(checkpointsRoot, 'cache');
    const stagesDir = path.join(checkpointsRoot, 'stages');
    const metaPath = path.join(cacheDir, 'meta.json');

    if (fresh && fs.existsSync(checkpointsRoot)) {
      fs.rmSync(checkpointsRoot, { recursive: true, force: true });
    }

    const signature = makeRunSignature({
      gitCommit: gitState.headCommit,
      datasetIdentityRaw: lock2.dev_dataset_identity_raw,
      preregSha: gov.prereg002_sha256,
      cfg,
    });

    logStage(
      `Starting PREREG-002 DEV study | commit=${gitState.headCommit.slice(0, 8)} | locks=${gov.lock1_status}/${gov.lock2_status} | workers=${numWorkers}`,
    );

    let meta = null;
    if (fs.existsSync(metaPath)) {
      const existing = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (existing && existing.schema_version === CACHE_SCHEMA_VERSION && existing.signature === signature) {
        meta = existing;
        logStage(
          `Reusing verified binary cache (${(getDirSizeBytes(cacheDir) / 1048576).toFixed(1)} MB, commit=${meta.git_commit.slice(0, 8)})`,
        );
      } else if (fromCache) {
        throw new Error('STALE_OR_MISMATCHED_CACHE: re-run with --prepare-only --fresh');
      } else {
        fs.rmSync(checkpointsRoot, { recursive: true, force: true });
      }
    } else if (fromCache) {
      throw new Error(`CACHE_NOT_FOUND: "${metaPath}" does not exist. Run --prepare-only first.`);
    }

    if (!meta) {
      meta = await prepareBinaryCache({
        resolvedDir,
        cacheDir,
        lock2Path,
        lock2,
        actualPreregSha: gov.prereg002_sha256,
        gitState,
        cfg,
        signature,
        logStage,
        getPeakRssBytes: samplePeak,
        t0,
      });
    }

    if (prepareOnly) {
      return { prepared: true, cacheDir, meta, progressLogPath };
    }

    // -------------------------------------------------------------------------
    // Pass 2: Checkpointed zero-swap walk-forward execution across 2 workers
    // -------------------------------------------------------------------------
    fs.mkdirSync(stagesDir, { recursive: true });
    const N = meta.analysis_bars;
    const allFeatureNames = meta.all_feature_names;
    const numFeat = allFeatureNames.length;
    const seConfig = new StatisticalEngineConfig();
    const wfConfig = {
      min_train_candles: cfg.min_train_candles,
      val_window_candles: cfg.val_window_candles,
      max_horizon: cfg.max_horizon,
      min_train_samples: cfg.min_train_samples,
      label_mode: seConfig.label_mode,
    };

    const eventTimesSab = readBinToSab(
      path.join(cacheDir, 'event_times_us.bin'),
      N * Float64Array.BYTES_PER_ELEMENT,
    );
    const eventTimesUs = new Float64Array(eventTimesSab);
    const firstValCandleIdx = cfg.min_train_candles + cfg.max_horizon + 1;
    const numScheduledFolds = Math.floor((N - firstValCandleIdx) / cfg.val_window_candles);
    const lastValCandleIdx = firstValCandleIdx + numScheduledFolds * cfg.val_window_candles - 1;
    const oosStartUs = eventTimesUs[firstValCandleIdx];
    const oosEndUs = eventTimesUs[lastValCandleIdx];

    const pool = new WorkerPool(numWorkers, (prog) => {
      if (!emitFoldProgress) return;
      logStage(
        `[${prog.stageLabel} H=${prog.horizon} ${prog.direction}] fold ${prog.foldIndex}/${prog.totalFolds} (train=${prog.trainCount}, val=${prog.valCount}) ${prog.foldSec.toFixed(2)}s`,
      );
    });

    const makeJobPayload = (
      stageLabel,
      pack,
      direction,
      horizon,
      featureSetVersion,
      hObj,
      extraOpts = {},
    ) => ({
      stageLabel,
      totalCandles: N,
      eventTimesSab,
      allFeatureNames,
      featureSetVersion,
      direction,
      horizon,
      datasetIdentity: meta.dev_partition_identity,
      walkForwardConfig: wfConfig,
      candidateIds: pack.candidateIds,
      candleIndicesSab: pack.candleIndicesSab,
      flatFeaturesSab: extraOpts.overrideFeaturesSab ?? pack.flatFeaturesSab,
      binLabelsSab: hObj.binSab,
      contTargetsSab: hObj.contSab,
      labelValidSab: hObj.lValSab,
      emitProgress: emitFoldProgress,
      ...(extraOpts.plantedOpts ?? {}),
    });

    try {
      logStage(
        `[Pass 2/2] Loading cached System 1 base buffers (${meta.groups.long.count} matches/dir, ${numFeat} features)...`,
      );
      const longPack = loadCachedGroupBase(cacheDir, 'long', meta.groups.long.count, numFeat);
      const shortPack = loadCachedGroupBase(
        cacheDir,
        'short',
        meta.groups.short.count,
        numFeat,
        longPack.matchIds,
      );

      const lH15 = loadCachedHorizonLabels(cacheDir, 'long', longPack.count, 15);
      const sH15 = loadCachedHorizonLabels(cacheDir, 'short', shortPack.count, 15);
      const metaMap15 = buildCandidateMetaMapFromArrays(longPack, shortPack, lH15.netReturns, sH15.netReturns);

      // =========================================================================
      // Stage 01: Section 5.1 PREREG-001 Exact Reproducibility Gate (21 feat, H=15)
      // =========================================================================
      let st01 = readStageCheckpoint(stagesDir, '01_repro_prereg001_h15', signature);
      if (st01) {
        logStage('[SKIP cached] Stage 01: PREREG-001 Reproducibility Gate (21 feat, H=15)');
      } else {
        logStage('[Stage 01] Running Section 5.1 PREREG-001 Reproducibility Gate (21 feat, H=15)...');
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(makeJobPayload('repro_21f', longPack, 'LONG', 15, CANDLE_OHLCV_STATS_V1, lH15)),
          pool.runTask(makeJobPayload('repro_21f', shortPack, 'SHORT', 15, CANDLE_OHLCV_STATS_V1, sH15)),
        ]);

        const hashesMatch =
          longRes.predictions_sha256 === EXPECTED_PREREG_001_HASHES.predictions_sha256_long &&
          shortRes.predictions_sha256 === EXPECTED_PREREG_001_HASHES.predictions_sha256_short &&
          longRes.fold_manifest_hash === EXPECTED_PREREG_001_HASHES.fold_manifest_hash_long &&
          shortRes.fold_manifest_hash === EXPECTED_PREREG_001_HASHES.fold_manifest_hash_short;

        if (!hashesMatch) {
          throw new Error(
            `PREREG001_REPRODUCIBILITY_FAILED (Section 5.1): expected ${JSON.stringify(EXPECTED_PREREG_001_HASHES)} !== actual ${JSON.stringify({
              predictions_sha256_long: longRes.predictions_sha256,
              predictions_sha256_short: shortRes.predictions_sha256,
              fold_manifest_hash_long: longRes.fold_manifest_hash,
              fold_manifest_hash_short: shortRes.fold_manifest_hash,
            })}`,
          );
        }

        const longPreds = materializeLogisticPredictions(longRes, longPack);
        const shortPreds = materializeLogisticPredictions(shortRes, shortPack);
        const sel21 = selectCausalTrades({
          horizon: 15,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: longPreds,
          shortPredictions: shortPreds,
          candidateMeta: metaMap15,
        });

        const boot21 = computeUtcBlockBootstrap({
          trades: sel21.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        st01 = {
          passed: true,
          long_header: summarizeWorkerHeader(longRes),
          short_header: summarizeWorkerHeader(shortRes),
          selected_trade_count: sel21.selected_trades.length,
          abstained_conflicts: sel21.abstain_match_count,
          mean_net_return: boot21.point_estimate,
          mean_net_return_pct: boot21.point_estimate * 100,
          ci95_low_pct: boot21.ci_lower_95 * 100,
          ci95_high_pct: boot21.ci_upper_95 * 100,
          daily_aggregates: buildUtcDailyAggregates(sel21.selected_trades),
          day_returns_entries: [...buildDayReturnsMap(sel21.selected_trades).entries()],
        };
        writeStageCheckpoint(stagesDir, '01_repro_prereg001_h15', signature, st01);
        logStage(
          `[Stage 01] PASS! 4/4 PREREG-001 hashes bit-identical | n=${st01.selected_trade_count}, Rbar=${st01.mean_net_return_pct.toFixed(4)}%`,
        );
      }

      // =========================================================================
      // Stage 02: Primary Confirmatory H=15 — 23 Features (CANDLE_FLOW_V1)
      // =========================================================================
      let st02 = readStageCheckpoint(stagesDir, '02_primary_h15_23feat', signature);
      if (st02) {
        logStage('[SKIP cached] Stage 02: Primary H=15 (23 feat CANDLE_FLOW_V1)');
      } else {
        logStage('[Stage 02] Running Primary Walk-Forward (H=15, 23 feat CANDLE_FLOW_V1) on 2 workers...');
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(makeJobPayload('primary_23f', longPack, 'LONG', 15, CANDLE_FLOW_V1, lH15)),
          pool.runTask(makeJobPayload('primary_23f', shortPack, 'SHORT', 15, CANDLE_FLOW_V1, sH15)),
        ]);

        const longPreds = materializeLogisticPredictions(longRes, longPack);
        const shortPreds = materializeLogisticPredictions(shortRes, shortPack);

        const sel23 = selectCausalTrades({
          horizon: 15,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: longPreds,
          shortPredictions: shortPreds,
          candidateMeta: metaMap15,
        });

        const boot23 = computeUtcBlockBootstrap({
          trades: sel23.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        const winBoot23 = computeUtcBlockBootstrap({
          trades: sel23.selected_trades.map((t) => ({
            timestamp_us: t.timestamp_us,
            net_return: t.net_return > 0 ? 1 : 0,
          })),
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        logStage('[Stage 02] Computing paired 23-vs-21 bootstrap, comparators (100 seeds), cost stress, Section 3.5 diagnostics, & MDE...');

        // Criterion 4: Paired 23-vs-21 on exact same OOS days/folds (5-day UTC block bootstrap + 1-day cross-check)
        const diff23vs21Block5d = computePairedUtcBlockBootstrapDiff({
          primaryTrades: sel23.selected_trades,
          comparatorDailySums: st01.daily_aggregates,
          comparatorPointMean: st01.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });
        const diff23vs21Day1d = computePairedFeatureSetDiffBootstrap(
          buildDayReturnsMap(sel23.selected_trades),
          new Map(st01.day_returns_entries),
          cfg.bootstrap_replicates,
          cfg.bootstrap_seed,
        );

        // Random Selection Comparator (100 seeds)
        const longPoolByFold = new Map();
        const shortPoolByFold = new Map();
        for (const p of longPreds) {
          const m = metaMap15.get(p.candidate_id);
          if (!m || m.net_return === null) continue;
          let arr = longPoolByFold.get(p.fold_index);
          if (!arr) { arr = []; longPoolByFold.set(p.fold_index, arr); }
          arr.push({ match_id: m.match_id, timestamp_us: p.timestamp_us, net_return: m.net_return });
        }
        for (const p of shortPreds) {
          const m = metaMap15.get(p.candidate_id);
          if (!m || m.net_return === null) continue;
          let arr = shortPoolByFold.get(p.fold_index);
          if (!arr) { arr = []; shortPoolByFold.set(p.fold_index, arr); }
          arr.push({ match_id: m.match_id, timestamp_us: p.timestamp_us, net_return: m.net_return });
        }

        const randSelRes = evaluateRandomSelectionComparator({
          folds: sel23.per_fold.map((pf) => ({
            fold_index: pf.fold_index,
            selected_long_count: pf.long_pre_abstain_selected,
            selected_short_count: pf.short_pre_abstain_selected,
            long_pool: longPoolByFold.get(pf.fold_index) ?? [],
            short_pool: shortPoolByFold.get(pf.fold_index) ?? [],
          })),
          numSeeds: cfg.random_comparator_seeds,
        });
        const diffVsRandSel = computePairedUtcBlockBootstrapDiff({
          primaryTrades: sel23.selected_trades,
          comparatorDailySums: randSelRes.averaged_daily_aggregates,
          comparatorPointMean: randSelRes.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        // Random Direction Comparator (100 seeds)
        const matchIdxById = new Map();
        for (let i = 0; i < longPack.count; i++) matchIdxById.set(longPack.matchIds[i], i);
        const randDirRes = evaluateRandomDirectionComparator({
          selectedMatches: sel23.selected_trades.map((t) => {
            const mIdx = matchIdxById.get(t.match_id);
            return {
              match_id: t.match_id,
              timestamp_us: t.timestamp_us,
              long_net_return: lH15.netReturns[mIdx],
              short_net_return: sH15.netReturns[mIdx],
            };
          }),
          numSeeds: cfg.random_comparator_seeds,
        });
        const diffVsRandDir = computePairedUtcBlockBootstrapDiff({
          primaryTrades: sel23.selected_trades,
          comparatorDailySums: randDirRes.averaged_daily_aggregates,
          comparatorPointMean: randDirRes.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        // Cost stress grid (0x, 0.5x, 1.0x, 1.5x, 2.0x) using dimensionless exit/entry ratios
        const longIdxMap = new Map(longPack.candidateIds.map((id, i) => [id, i]));
        const shortIdxMap = new Map(shortPack.candidateIds.map((id, i) => [id, i]));
        const stressInputs = sel23.selected_trades.map((t) => {
          if (t.direction === 'LONG') {
            return { direction: 'LONG', base_entry_price: 1.0, base_exit_price: lH15.priceRatios[longIdxMap.get(t.candidate_id)] };
          }
          return { direction: 'SHORT', base_entry_price: 1.0, base_exit_price: sH15.priceRatios[shortIdxMap.get(t.candidate_id)] };
        });
        const costStress = evaluateCostStressGrid(stressInputs, seConfig.cost);
        const cost15Mean = costStress.multipliers['1.5x'].mean_net_return;

        // Section 3.5 Directional & Breakeven Diagnostics
        const grossReturns = computeSelectedGrossReturns(sel23.selected_trades, longPack, shortPack, lH15, sH15);
        const breakevenDiagnostics = computeDirectionalBreakevenDiagnostics(grossReturns, cfg.round_trip_cost_bps);

        // 10-decile calibration
        const allOosObs = [];
        for (const p of longPreds) {
          const m = metaMap15.get(p.candidate_id);
          if (m && m.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: m.net_return });
        }
        for (const p of shortPreds) {
          const m = metaMap15.get(p.candidate_id);
          if (m && m.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: m.net_return });
        }
        const oosDecileCalibration = buildDecileCalibrationTable(allOosObs, 10);
        const selectedDecileCalibration = buildDecileCalibrationTable(
          sel23.selected_trades.map((t) => ({ p_meta: t.p_meta, net_return: t.net_return })),
          10,
        );

        // Separate LONG/SHORT exploratory summaries
        const longOnlyTrades = sel23.selected_trades.filter((t) => t.direction === 'LONG');
        const shortOnlyTrades = sel23.selected_trades.filter((t) => t.direction === 'SHORT');
        const longOnlyBoot = computeUtcBlockBootstrap({
          trades: longOnlyTrades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: 2_000,
          seed: cfg.bootstrap_seed,
        });
        const shortOnlyBoot = computeUtcBlockBootstrap({
          trades: shortOnlyTrades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: 2_000,
          seed: cfg.bootstrap_seed,
        });
        const longOnlyDiag = computeDirectionalBreakevenDiagnostics(
          computeSelectedGrossReturns(longOnlyTrades, longPack, shortPack, lH15, sH15),
          cfg.round_trip_cost_bps,
        );
        const shortOnlyDiag = computeDirectionalBreakevenDiagnostics(
          computeSelectedGrossReturns(shortOnlyTrades, longPack, shortPack, lH15, sH15),
          cfg.round_trip_cost_bps,
        );

        // Section 5.4 Empirical MDE power curve on 23-feature selected trades
        const mdePower = evaluateEmpiricalVolatilityMde({
          selectedTrades: sel23.selected_trades,
          oosStartUs,
          oosEndUs,
          bpsLevels: cfg.planted_bps_levels,
          seedsPerLevel: cfg.planted_seeds_per_level,
          blockDays: cfg.bootstrap_block_days,
          bootstrapReplicates: 2_000,
        });

        st02 = {
          long_header: summarizeWorkerHeader(longRes),
          short_header: summarizeWorkerHeader(shortRes),
          selected_trade_count: sel23.selected_trades.length,
          abstained_conflicts: sel23.abstain_match_count,
          mean_net_return: boot23.point_estimate,
          mean_net_return_pct: boot23.point_estimate * 100,
          ci95_low: boot23.ci_lower_95,
          ci95_high: boot23.ci_upper_95,
          ci95_low_pct: boot23.ci_lower_95 * 100,
          ci95_high_pct: boot23.ci_upper_95 * 100,
          win_rate_pct: winBoot23.point_estimate * 100,
          win_rate_ci95_low_pct: winBoot23.ci_lower_95 * 100,
          win_rate_ci95_high_pct: winBoot23.ci_upper_95 * 100,
          fold_consistency: sel23.fold_consistency,
          diff_vs_random_select: {
            comparator_mean_pct: randSelRes.mean_net_return * 100,
            point_diff: diffVsRandSel.point_diff,
            point_diff_pct: diffVsRandSel.point_diff * 100,
            ci95_low: diffVsRandSel.ci_lower_95,
            ci95_high: diffVsRandSel.ci_upper_95,
            ci95_low_pct: diffVsRandSel.ci_lower_95 * 100,
            ci95_high_pct: diffVsRandSel.ci_upper_95 * 100,
          },
          diff_vs_random_direction: {
            comparator_mean_pct: randDirRes.mean_net_return * 100,
            point_diff: diffVsRandDir.point_diff,
            point_diff_pct: diffVsRandDir.point_diff * 100,
            ci95_low: diffVsRandDir.ci_lower_95,
            ci95_high: diffVsRandDir.ci_upper_95,
            ci95_low_pct: diffVsRandDir.ci_lower_95 * 100,
            ci95_high_pct: diffVsRandDir.ci_upper_95 * 100,
          },
          diff_23_vs_21_block5d: {
            point_diff: diff23vs21Block5d.point_diff,
            point_diff_pct: diff23vs21Block5d.point_diff * 100,
            ci95_low: diff23vs21Block5d.ci_lower_95,
            ci95_high: diff23vs21Block5d.ci_upper_95,
            ci95_low_pct: diff23vs21Block5d.ci_lower_95 * 100,
            ci95_high_pct: diff23vs21Block5d.ci_upper_95 * 100,
          },
          diff_23_vs_21_day1d: {
            common_days: diff23vs21Day1d.common_days,
            point_diff_pct: diff23vs21Day1d.mean_diff * 100,
            ci95_low_pct: diff23vs21Day1d.ci95_low * 100,
            ci95_high_pct: diff23vs21Day1d.ci95_high * 100,
          },
          cost_stress: costStress,
          cost_stress_1_5x: cost15Mean,
          cost_stress_1_5x_pct: cost15Mean * 100,
          breakeven_diagnostics: breakevenDiagnostics,
          oos_decile_calibration: oosDecileCalibration,
          selected_decile_calibration: selectedDecileCalibration,
          mde_power: mdePower,
          directional_exploratory: {
            LONG: {
              n_trades: longOnlyTrades.length,
              mean_net_return_pct: longOnlyBoot.point_estimate * 100,
              ci95_low_pct: longOnlyBoot.ci_lower_95 * 100,
              ci95_high_pct: longOnlyBoot.ci_upper_95 * 100,
              mean_gross_return_pct: longOnlyDiag.mean_gross_return_pct,
              directional_accuracy_pct: longOnlyDiag.directional_accuracy_pct,
              p_value: bootstrapTwoSidedPValueFromTrades({
                trades: longOnlyTrades,
                oosStartUs,
                oosEndUs,
                blockDays: cfg.bootstrap_block_days,
                replicates: 2_000,
                seed: cfg.bootstrap_seed,
              }),
            },
            SHORT: {
              n_trades: shortOnlyTrades.length,
              mean_net_return_pct: shortOnlyBoot.point_estimate * 100,
              ci95_low_pct: shortOnlyBoot.ci_lower_95 * 100,
              ci95_high_pct: shortOnlyBoot.ci_upper_95 * 100,
              mean_gross_return_pct: shortOnlyDiag.mean_gross_return_pct,
              directional_accuracy_pct: shortOnlyDiag.directional_accuracy_pct,
              p_value: bootstrapTwoSidedPValueFromTrades({
                trades: shortOnlyTrades,
                oosStartUs,
                oosEndUs,
                blockDays: cfg.bootstrap_block_days,
                replicates: 2_000,
                seed: cfg.bootstrap_seed,
              }),
            },
          },
        };
        writeStageCheckpoint(stagesDir, '02_primary_h15_23feat', signature, st02);
        logStage(
          `[Stage 02] Primary 23-feat H=15 complete | n=${st02.selected_trade_count}, Rbar=${st02.mean_net_return_pct.toFixed(4)}% CI=[${st02.ci95_low_pct.toFixed(4)}%, ${st02.ci95_high_pct.toFixed(4)}%] | 23v21=${st02.diff_23_vs_21_block5d.point_diff_pct.toFixed(4)}%`,
        );
      }

      // =========================================================================
      // Stage 03: Determinism Check (23 feat H=15 Run #2)
      // =========================================================================
      let st03 = readStageCheckpoint(stagesDir, '03_determinism_h15_23feat', signature);
      if (st03) {
        logStage('[SKIP cached] Stage 03: Determinism Check (23 feat H=15 Run #2)');
      } else {
        logStage('[Stage 03] Running Determinism Check (23 feat H=15 Run #2)...');
        const [longRes2, shortRes2] = await Promise.all([
          pool.runTask(makeJobPayload('det_23f', longPack, 'LONG', 15, CANDLE_FLOW_V1, lH15)),
          pool.runTask(makeJobPayload('det_23f', shortPack, 'SHORT', 15, CANDLE_FLOW_V1, sH15)),
        ]);
        const passed =
          longRes2.predictions_sha256 === st02.long_header.predictions_sha256 &&
          shortRes2.predictions_sha256 === st02.short_header.predictions_sha256 &&
          longRes2.fold_manifest_hash === st02.long_header.fold_manifest_hash &&
          shortRes2.fold_manifest_hash === st02.short_header.fold_manifest_hash;
        st03 = {
          passed,
          run2_long_pred_sha: longRes2.predictions_sha256,
          run2_short_pred_sha: shortRes2.predictions_sha256,
        };
        writeStageCheckpoint(stagesDir, '03_determinism_h15_23feat', signature, st03);
        logStage(`[Stage 03] Determinism Check passed=${passed}`);
      }

      // =========================================================================
      // Stage 04: Section 5.3 Flow-Shuffle Placebo (blockSize=61, pre-normalization)
      // =========================================================================
      let st04 = readStageCheckpoint(stagesDir, '04_flow_shuffle_placebo_h15', signature);
      if (st04) {
        logStage('[SKIP cached] Stage 04: Section 5.3 Flow-Shuffle Placebo');
      } else {
        logStage('[Stage 04] Running Section 5.3 Flow-Shuffle Placebo (blockSize=61, pre-normalization)...');
        const longShufSab = buildFlowShuffledFeatureSab(longPack, allFeatureNames);
        const shortShufSab = buildFlowShuffledFeatureSab(shortPack, allFeatureNames);
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(
            makeJobPayload('flow_shuf', longPack, 'LONG', 15, CANDLE_FLOW_V1, lH15, {
              overrideFeaturesSab: longShufSab,
            }),
          ),
          pool.runTask(
            makeJobPayload('flow_shuf', shortPack, 'SHORT', 15, CANDLE_FLOW_V1, sH15, {
              overrideFeaturesSab: shortShufSab,
            }),
          ),
        ]);
        const selShuf = selectCausalTrades({
          horizon: 15,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: materializeLogisticPredictions(longRes, longPack),
          shortPredictions: materializeLogisticPredictions(shortRes, shortPack),
          candidateMeta: metaMap15,
        });
        const bootShuf = computeUtcBlockBootstrap({
          trades: selShuf.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });
        const diffShufVs21 = computePairedUtcBlockBootstrapDiff({
          primaryTrades: selShuf.selected_trades,
          comparatorDailySums: st01.daily_aggregates,
          comparatorPointMean: st01.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });
        // PREREG-002 Section 5.3: diff vs 21-feature pipeline MUST NOT be significantly positive (CI lower <= 0)
        const passed = diffShufVs21.ci_lower_95 <= 0;
        st04 = {
          passed,
          block_size: cfg.flow_shuffle_block_size,
          seed: cfg.flow_shuffle_seed,
          selected_trade_count: selShuf.selected_trades.length,
          mean_net_return_pct: bootShuf.point_estimate * 100,
          ci95_low_pct: bootShuf.ci_lower_95 * 100,
          ci95_high_pct: bootShuf.ci_upper_95 * 100,
          diff_vs_21_pct: diffShufVs21.point_diff * 100,
          diff_vs_21_ci95_low_pct: diffShufVs21.ci_lower_95 * 100,
          diff_vs_21_ci95_high_pct: diffShufVs21.ci_upper_95 * 100,
        };
        writeStageCheckpoint(stagesDir, '04_flow_shuffle_placebo_h15', signature, st04);
        logStage(
          `[Stage 04] Flow-Shuffle Placebo passed=${passed} | diff vs 21f=${st04.diff_vs_21_pct.toFixed(4)}% CI=[${st04.diff_vs_21_ci95_low_pct.toFixed(4)}%, ${st04.diff_vs_21_ci95_high_pct.toFixed(4)}%]`,
        );
      }

      // =========================================================================
      // Stage 05: Label-Shuffle Null Control (blockSize=61, 23 feat H=15)
      // =========================================================================
      let st05 = readStageCheckpoint(stagesDir, '05_label_shuffle_null_h15', signature);
      if (st05) {
        logStage('[SKIP cached] Stage 05: Label-Shuffle Null Control');
      } else {
        logStage('[Stage 05] Running Label-Shuffle Null Control (blockSize=61, 23 feat H=15)...');
        const shufLbl = buildBlockShuffledLabelBuffers(
          longPack.count,
          lH15,
          sH15,
          cfg.label_shuffle_block_size,
          cfg.label_shuffle_seed,
        );
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(makeJobPayload('null_23f', longPack, 'LONG', 15, CANDLE_FLOW_V1, shufLbl.LONG)),
          pool.runTask(makeJobPayload('null_23f', shortPack, 'SHORT', 15, CANDLE_FLOW_V1, shufLbl.SHORT)),
        ]);
        const shufMetaMap = buildCandidateMetaMapFromArrays(
          longPack,
          shortPack,
          shufLbl.LONG.netReturns,
          shufLbl.SHORT.netReturns,
        );
        const selNull = selectCausalTrades({
          horizon: 15,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: materializeLogisticPredictions(longRes, longPack),
          shortPredictions: materializeLogisticPredictions(shortRes, shortPack),
          candidateMeta: shufMetaMap,
        });
        const bootNull = computeUtcBlockBootstrap({
          trades: selNull.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });
        const passed = bootNull.ci_lower_95 <= 0;
        st05 = {
          passed,
          selected_trade_count: selNull.selected_trades.length,
          mean_net_return_pct: bootNull.point_estimate * 100,
          ci95_low_pct: bootNull.ci_lower_95 * 100,
          ci95_high_pct: bootNull.ci_upper_95 * 100,
        };
        writeStageCheckpoint(stagesDir, '05_label_shuffle_null_h15', signature, st05);
        logStage(
          `[Stage 05] Label-Shuffle Null passed=${passed} | Rbar=${st05.mean_net_return_pct.toFixed(4)}% CI=[${st05.ci95_low_pct.toFixed(4)}%, ${st05.ci95_high_pct.toFixed(4)}%]`,
        );
      }

      // =========================================================================
      // Stage 06: Section 5.4 Planted-Signal (+40 bps) Recovery on 23-feat Pipeline
      // =========================================================================
      let st06 = readStageCheckpoint(stagesDir, '06_planted_40bps_23feat', signature);
      if (st06) {
        logStage('[SKIP cached] Stage 06: Planted-Signal (+40 bps) 23-feat Recovery');
      } else {
        logStage('[Stage 06] Running Planted-Signal (+40 bps) End-to-End Recovery on 23-feat pipeline...');
        const plantedColIdx = allFeatureNames.indexOf('buy_volume_ratio');
        const plantedDelta = 0.004; // +40 bps
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(
            makeJobPayload('planted_23f', longPack, 'LONG', 15, CANDLE_FLOW_V1, lH15, {
              plantedOpts: {
                plantedFeatureColIdx: plantedColIdx,
                plantedDelta,
                plantedRoundTripCostApprox: 0.0012,
              },
            }),
          ),
          pool.runTask(
            makeJobPayload('planted_23f', shortPack, 'SHORT', 15, CANDLE_FLOW_V1, sH15, {
              plantedOpts: {
                plantedFeatureColIdx: plantedColIdx,
                plantedDelta,
                plantedRoundTripCostApprox: 0.0012,
              },
            }),
          ),
        ]);
        const featViewL = new Float64Array(longPack.flatFeaturesSab);
        const featViewS = new Float64Array(shortPack.flatFeaturesSab);
        const plantedNetL = new Float64Array(longPack.count);
        const plantedNetS = new Float64Array(shortPack.count);
        for (let i = 0; i < longPack.count; i++) {
          const z = featViewL[i * numFeat + plantedColIdx];
          plantedNetL[i] = Number.isFinite(z) && Number.isFinite(lH15.netReturns[i]) ? (z > 0 ? plantedDelta : -plantedDelta) - 0.0012 : Number.NaN;
        }
        for (let i = 0; i < shortPack.count; i++) {
          const z = featViewS[i * numFeat + plantedColIdx];
          plantedNetS[i] = Number.isFinite(z) && Number.isFinite(sH15.netReturns[i]) ? (z > 0 ? plantedDelta : -plantedDelta) - 0.0012 : Number.NaN;
        }
        const plantedMetaMap = buildCandidateMetaMapFromArrays(longPack, shortPack, plantedNetL, plantedNetS);
        const selPlanted = selectCausalTrades({
          horizon: 15,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: materializeLogisticPredictions(longRes, longPack),
          shortPredictions: materializeLogisticPredictions(shortRes, shortPack),
          candidateMeta: plantedMetaMap,
        });
        const bootPlanted = computeUtcBlockBootstrap({
          trades: selPlanted.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: 2_000,
          seed: cfg.bootstrap_seed,
        });
        const passed = bootPlanted.point_estimate > 0 && bootPlanted.ci_lower_95 > 0;
        st06 = {
          passed,
          planted_feature: 'buy_volume_ratio',
          planted_bps: 40,
          selected_trade_count: selPlanted.selected_trades.length,
          mean_net_return_pct: bootPlanted.point_estimate * 100,
          ci95_low_pct: bootPlanted.ci_lower_95 * 100,
          ci95_high_pct: bootPlanted.ci_upper_95 * 100,
          roc_auc_long: longRes.classification_metrics?.roc_auc ?? null,
          roc_auc_short: shortRes.classification_metrics?.roc_auc ?? null,
        };
        writeStageCheckpoint(stagesDir, '06_planted_40bps_23feat', signature, st06);
        logStage(
          `[Stage 06] Planted +40 bps Recovery passed=${passed} | Rbar=${st06.mean_net_return_pct.toFixed(4)}%, ROC-AUC L=${((st06.roc_auc_long ?? 0) * 100).toFixed(2)}% S=${((st06.roc_auc_short ?? 0) * 100).toFixed(2)}%`,
        );
      }

      // =========================================================================
      // Stage 07: Exploratory Horizons H=5 & H=60 (Section 3.4: H=1 excluded!)
      // =========================================================================
      const expResults = {};
      for (const H of cfg.exploratory_horizons) {
        const ckptName = `07_exp_H${H}_23feat`;
        let stExp = readStageCheckpoint(stagesDir, ckptName, signature);
        if (stExp) {
          logStage(`[SKIP cached] Stage 07: Exploratory H=${H} (23 feat)`);
        } else {
          logStage(`[Stage 07] Running Exploratory Walk-Forward (H=${H}, 23 feat CANDLE_FLOW_V1)...`);
          const lHx = loadCachedHorizonLabels(cacheDir, 'long', longPack.count, H);
          const sHx = loadCachedHorizonLabels(cacheDir, 'short', shortPack.count, H);
          const metaMapX = buildCandidateMetaMapFromArrays(longPack, shortPack, lHx.netReturns, sHx.netReturns);
          const [longRes, shortRes] = await Promise.all([
            pool.runTask(makeJobPayload(`exp_H${H}`, longPack, 'LONG', H, CANDLE_FLOW_V1, lHx)),
            pool.runTask(makeJobPayload(`exp_H${H}`, shortPack, 'SHORT', H, CANDLE_FLOW_V1, sHx)),
          ]);
          const selX = selectCausalTrades({
            horizon: H,
            quantile: 0.9,
            minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
            foldThresholds: {
              LONG: new Map(longRes.fold_thresholds),
              SHORT: new Map(shortRes.fold_thresholds),
            },
            longPredictions: materializeLogisticPredictions(longRes, longPack),
            shortPredictions: materializeLogisticPredictions(shortRes, shortPack),
            candidateMeta: metaMapX,
          });
          const bootX = computeUtcBlockBootstrap({
            trades: selX.selected_trades,
            oosStartUs,
            oosEndUs,
            blockDays: cfg.bootstrap_block_days,
            replicates: cfg.bootstrap_replicates,
            seed: cfg.bootstrap_seed,
          });
          const diagX = computeDirectionalBreakevenDiagnostics(
            computeSelectedGrossReturns(selX.selected_trades, longPack, shortPack, lHx, sHx),
            cfg.round_trip_cost_bps,
          );
          const pValX = bootstrapTwoSidedPValueFromTrades({
            trades: selX.selected_trades,
            oosStartUs,
            oosEndUs,
            blockDays: cfg.bootstrap_block_days,
            replicates: 2_000,
            seed: cfg.bootstrap_seed,
          });

          stExp = {
            horizon: H,
            selected_trade_count: selX.selected_trades.length,
            abstained_conflicts: selX.abstain_match_count,
            mean_net_return_pct: bootX.point_estimate * 100,
            ci95_low_pct: bootX.ci_lower_95 * 100,
            ci95_high_pct: bootX.ci_upper_95 * 100,
            fold_consistency: selX.fold_consistency,
            breakeven_diagnostics: diagX,
            p_value: pValX,
          };
          writeStageCheckpoint(stagesDir, ckptName, signature, stExp);
          logStage(
            `[Stage 07] Exploratory H=${H} complete | n=${stExp.selected_trade_count}, Rbar=${stExp.mean_net_return_pct.toFixed(4)}% CI=[${stExp.ci95_low_pct.toFixed(4)}%, ${stExp.ci95_high_pct.toFixed(4)}%]`,
          );
        }
        expResults[`H${H}`] = stExp;
      }

      // =========================================================================
      // Final Evaluation: Health Checks + Section 4 Three-State Decision + Reports
      // =========================================================================
      const coverageValid =
        st02.long_header.coverage_partition_valid === true &&
        st02.short_header.coverage_partition_valid === true;

      const healthChecks = {
        dataset_identity: { passed: meta.identity_matches_prereg === true },
        repro_prereg001_exact: { passed: st01.passed === true },
        flow_validity: meta.flow_validity_audit,
        zero_leakage_23feat: meta.leakage_check,
        determinism_23feat: st03,
        coverage_partition: {
          passed: coverageValid,
          long_valid: st02.long_header.coverage_partition_valid,
          short_valid: st02.short_header.coverage_partition_valid,
        },
        flow_shuffle_placebo: st04,
        label_shuffle_null: st05,
        planted_signal_40bps: st06,
      };

      const allHealthChecksPassed =
        healthChecks.dataset_identity.passed &&
        healthChecks.repro_prereg001_exact.passed &&
        healthChecks.flow_validity.passed &&
        healthChecks.zero_leakage_23feat.passed &&
        healthChecks.determinism_23feat.passed &&
        healthChecks.coverage_partition.passed &&
        healthChecks.flow_shuffle_placebo.passed &&
        healthChecks.label_shuffle_null.passed &&
        healthChecks.planted_signal_40bps.passed;

      const devDecision = evaluatePrereg002DevDecision({
        rbar_sel: st02.mean_net_return,
        rbar_sel_ci95_low: st02.ci95_low,
        diff_vs_random_select_ci95_low: st02.diff_vs_random_select.ci95_low,
        diff_vs_random_dir_ci95_low: st02.diff_vs_random_direction.ci95_low,
        diff_23_vs_21_ci95_low: st02.diff_23_vs_21_block5d.ci95_low,
        positive_fold_fraction: st02.fold_consistency.positive_fold_fraction,
        rbar_sel_cost_1_5x: st02.cost_stress_1_5x,
        selected_trade_count: st02.selected_trade_count,
        all_health_checks_passed: allHealthChecksPassed,
      });

      const finalStatus = allHealthChecksPassed ? devDecision.status : 'INVALID';

      const expRowsRaw = [
        {
          hypothesis_id: 'H5_23feat',
          n_trades: expResults.H5.selected_trade_count,
          mean_net_return_pct: expResults.H5.mean_net_return_pct,
          ci95_low_pct: expResults.H5.ci95_low_pct,
          ci95_high_pct: expResults.H5.ci95_high_pct,
          mean_gross_return_pct: expResults.H5.breakeven_diagnostics.mean_gross_return_pct,
          directional_accuracy_pct: expResults.H5.breakeven_diagnostics.directional_accuracy_pct,
          p_value: expResults.H5.p_value,
        },
        {
          hypothesis_id: 'H60_23feat',
          n_trades: expResults.H60.selected_trade_count,
          mean_net_return_pct: expResults.H60.mean_net_return_pct,
          ci95_low_pct: expResults.H60.ci95_low_pct,
          ci95_high_pct: expResults.H60.ci95_high_pct,
          mean_gross_return_pct: expResults.H60.breakeven_diagnostics.mean_gross_return_pct,
          directional_accuracy_pct: expResults.H60.breakeven_diagnostics.directional_accuracy_pct,
          p_value: expResults.H60.p_value,
        },
        {
          hypothesis_id: 'H15_23feat_LONG_only',
          ...st02.directional_exploratory.LONG,
        },
        {
          hypothesis_id: 'H15_23feat_SHORT_only',
          ...st02.directional_exploratory.SHORT,
        },
      ];
      const fdrRes = benjaminiHochbergFdr(
        expRowsRaw.map((r) => ({ id: r.hypothesis_id, p_value: r.p_value })),
        0.05,
      );
      const qById = new Map(fdrRes.map((r) => [r.id, r]));

      const report = {
        study_id: 'PREREG-002',
        partition: 'DEV',
        final_status: finalStatus,
        all_health_checks_passed: allHealthChecksPassed,
        completed_at_utc: new Date().toISOString(),
        git_commit: gitState.headCommit,
        governance: gov,
        dataset: {
          dataset_identity_raw: meta.dataset_identity_raw,
          dev_partition_identity: meta.dev_partition_identity,
          ignored_columns: meta.ignored_columns,
          analysis_bars: meta.analysis_bars,
          embargo_bars: meta.embargo_bars,
          first_analysis_start_utc: meta.first_analysis_start_utc,
          last_analysis_end_utc: meta.last_analysis_end_utc,
        },
        health_checks: healthChecks,
        repro_prereg001_h15_21feat: {
          selected_trade_count: st01.selected_trade_count,
          abstained_conflicts: st01.abstained_conflicts,
          mean_net_return_pct: st01.mean_net_return_pct,
          ci95_low_pct: st01.ci95_low_pct,
          ci95_high_pct: st01.ci95_high_pct,
          long_header: st01.long_header,
          short_header: st01.short_header,
        },
        primary_h15_23feat: st02,
        exploratory: expResults,
        exploratory_fdr: {
          fdr_level: 0.05,
          rows: expRowsRaw.map((r) => ({
            ...r,
            q_value: qById.get(r.hypothesis_id)?.q_value ?? 1.0,
            rejected_at_fdr_5pct: qById.get(r.hypothesis_id)?.significant ?? false,
          })),
        },
        dev_decision: devDecision,
        runtime_wall_ms: performance.now() - t0,
        peak_rss_mb: samplePeak() / 1048576,
      };

      assertNoForbiddenPriceKeys(report);
      const reportJsonPath = path.join(resolvedOut, 'prereg-002-dev-report.json');
      const reportMdPath = path.join(resolvedOut, 'prereg-002-dev-report.md');
      writeFileAtomic(reportJsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
      writeFileAtomic(reportMdPath, buildMarkdownReport(report), 'utf8');

      // Append to external run_log.jsonl
      const runLogEntry = {
        timestamp_utc: report.completed_at_utc,
        study_id: 'PREREG-002',
        run_type: 'CONFIRMATORY_DEV_STUDY',
        git_commit: gitState.headCommit,
        preregistration_sha256: gov.prereg002_sha256,
        dataset_identity_raw: meta.dataset_identity_raw,
        final_status: finalStatus,
        all_health_checks_passed: allHealthChecksPassed,
        selected_trade_count: st02.selected_trade_count,
        mean_net_return_pct: st02.mean_net_return_pct,
        diff_23_vs_21_pct: st02.diff_23_vs_21_block5d.point_diff_pct,
        allow_holdout_unlock: devDecision.allow_holdout_unlock,
      };
      fs.appendFileSync(path.join(resolvedOut, 'run_log.jsonl'), JSON.stringify(runLogEntry) + '\n', 'utf8');

      logStage(
        `COMPLETED PREREG-002 DEV STUDY | STATUS=${finalStatus} | allow_holdout_unlock=${devDecision.allow_holdout_unlock} | report=${reportJsonPath}`,
      );
      return { report, reportJsonPath, reportMdPath };
    } finally {
      await pool.close();
    }
  } finally {
    clearInterval(rssTimer);
  }
}

function parseCliArgs(argv) {
  const opts = {
    dir: null,
    out: null,
    workers: 2,
    prepareOnly: false,
    fromCache: false,
    fresh: false,
    verifyOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' && argv[i + 1]) opts.dir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--workers' && argv[i + 1]) opts.workers = Math.max(1, Number(argv[++i]) || 2);
    else if (a === '--prepare-only') opts.prepareOnly = true;
    else if (a === '--from-cache') opts.fromCache = true;
    else if (a === '--fresh') opts.fresh = true;
    else if (a === '--verify-only') opts.verifyOnly = true;
  }
  return opts;
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const gov = await verifyPrereg002Governance(REPO_ROOT);
  console.log('[PREREG-002] Governance & Dual-Lock Verified:', JSON.stringify(gov));

  if (cli.verifyOnly || !cli.dir || !cli.out) {
    console.log(
      '[PREREG-002] Supply --dir <dev-csv> --out <external-report-dir> [--workers 2] [--prepare-only|--from-cache] to run full DEV study.',
    );
    return;
  }

  // Default seamless 2-process isolation so Pass 1 releases 100% of CSV memory before Pass 2 starts!
  if (!cli.prepareOnly && !cli.fromCache) {
    const commonArgs = [
      '--max-old-space-size=3072',
      '--expose-gc',
      __filename,
      '--dir',
      cli.dir,
      '--out',
      cli.out,
      '--workers',
      String(cli.workers),
    ];
    const p1 = spawnSync(
      process.execPath,
      [...commonArgs, '--prepare-only', ...(cli.fresh ? ['--fresh'] : [])],
      { stdio: 'inherit' },
    );
    if (p1.status !== 0) process.exit(p1.status ?? 1);

    const p2 = spawnSync(process.execPath, [...commonArgs, '--from-cache'], { stdio: 'inherit' });
    process.exit(p2.status ?? 1);
  }

  await runPrereg002Study({
    dir: cli.dir,
    out: cli.out,
    numWorkers: cli.workers,
    prepareOnly: cli.prepareOnly,
    fromCache: cli.fromCache,
    fresh: cli.fresh,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error('[PREREG-002] ERROR:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
