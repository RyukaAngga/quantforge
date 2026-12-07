#!/usr/bin/env node
/**
 * QuantForge — PREREG-001 Confirmatory & Exploratory DEV Study Runner
 *
 * Implements the locked PREREG-001 v1.1 protocol on DEV market data:
 *   - Enforces clean Git working tree, PREREG-001.md SHA-256 binding, LOCKED holdout_lock.json,
 *     and external output directory outside the repository.
 *   - Zero-swap two-phase architecture tuned for 2-core / 3.8 GB RAM local hardware (zero new deps):
 *       * Pass 1 (`--prepare-only`): streams CSVs, runs System 1 + EveryBar stride=H, streams
 *         past-only features, writes compact price-redacted binary cache (`_checkpoints/cache/`),
 *         releases raw candles (~700 MB), runs Health Check #2 (model-level future-mutation
 *         zero-leakage), and exits so the OS reclaims 100% of CSV loading pages.
 *       * Pass 2 (`--from-cache`): loads ONLY the active group/horizon buffers into
 *         SharedArrayBuffer (< 250 MB RSS across main + 2 flat Float64Array workers), saves
 *         atomic per-stage JSON checkpoints (`_checkpoints/stages/`) for instant resume, and
 *         streams live per-fold progress to stderr + `<out>/progress.log`.
 *       * Default (neither flag): runs Pass 1 (if cache absent/mismatched) then Pass 2 seamlessly.
 *   - Executes all 7 Section 10 Pipeline Health Checks BEFORE evaluating Section 8 DEV Gate.
 *   - Reports all metrics in percentages (%) + 10-decile calibration + paired 5-day UTC block
 *     bootstrap CIs + BH-FDR (5%) exploratory table + append-only run_log.jsonl.
 *   - Strictly redacts all raw asset price levels from reports, logs, AND binary caches
 *     (cost stress uses dimensionless exit/entry ratio only).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
  computePartitionDatasetIdentity,
  formatEpochUsUtc,
} from '../../services/market-data/dist/index.js';
import {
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
  EveryBarCandidateBuilder,
  ResearchCostModel,
  MetaLabelBuilder,
  CANDLE_OHLCV_STATS_V1,
  OHLCV_ONLY_V1,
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
  evaluateDevDecisionGate,
  UTC_DAY_US,
} from '../../services/statistical-engine/dist/index.js';
import {
  DEFAULT_REPO_ROOT,
  validateIntakePaths,
  validateDirectoryEntries,
  assertNoForbiddenPriceKeys,
} from './dataset-intake.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const WORKER_PATH = fileURLToPath(new URL('./prereg-001-worker.mjs', import.meta.url));
const CACHE_SCHEMA_VERSION = 'prereg001-cache-v1';
const STAGE_SCHEMA_VERSION = 'prereg001-stage-v1';

export const PREREG_001_DEFAULTS = Object.freeze({
  min_train_candles: 129_600,
  val_window_candles: 21_600,
  max_horizon: 60,
  min_train_samples: 2_300,
  primary_horizon: 15,
  exploratory_horizons: [1, 5, 60],
  all_horizons: [1, 5, 15, 60],
  bootstrap_block_days: 5,
  bootstrap_replicates: 10_000,
  bootstrap_seed: 42,
  random_comparator_seeds: 100,
  min_trades_per_fold_consistency: 30,
  label_shuffle_block_size: 61,
  planted_bps_levels: [2, 5, 10, 20, 40],
  planted_seeds_per_level: 20,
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
    const line = `[PREREG-001 +${sec}s | RSS ${rssMb()} MB] ${msg}\n`;
    process.stderr.write(line);
    if (progressLogPath) {
      try {
        fs.appendFileSync(progressLogPath, line, 'utf8');
      } catch {
        // non-fatal if progress log cannot be appended
      }
    }
  };
}

function writeFileAtomic(filePath, data, encoding) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  if (encoding) {
    fs.writeFileSync(tmpPath, data, encoding);
  } else {
    fs.writeFileSync(tmpPath, data);
  }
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
  if (status.status !== 0) {
    throw new Error(`GIT_STATUS_FAILED: ${status.stderr || 'git status failed'}`);
  }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  if (head.status !== 0) {
    throw new Error(`GIT_HEAD_FAILED: ${head.stderr || 'git rev-parse HEAD failed'}`);
  }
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
    // ignore corrupt/partial stage checkpoint and recompute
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
  }
}

/**
 * Streams FeatureEngine extractors + PastOnlyZScoreNormalizer identically to
 * `FeatureEngine.generateFeatureVectors`, retaining snapshots ONLY at `neededIndices`.
 */
export function extractCandidateFeatureSnapshots(candles, neededIndices, feOptions) {
  const cfg = new FeatureEngineConfig(feOptions);
  const ohlcvExt = new OHLCVFeatureExtractor(cfg.ohlcv);
  const tradeExt = new TradeFeatureExtractor();
  const normalizer = new PastOnlyZScoreNormalizer(cfg.normalizer);
  const map = new Map();

  for (let t = 0; t < candles.length; t++) {
    const candle = candles[t];
    if (!candle.is_closed) {
      throw new Error(`UNCLOSED_CANDLE_AT_${t}`);
    }
    const ohlcv = ohlcvExt.extract(candles, t);
    const trade = tradeExt.extract(candle);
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

  return { snapshotsByTimestamp: map, featureConfigHash: cfg.featureConfigHash };
}

/**
 * Packs a single candidate direction group directly to disk inside `cacheDir` (zero raw price levels!).
 * Returns compact base-rate stats for requested horizons and immediately allows GC of arrays.
 */
function packAndWriteCandidateGroup({
  groupKey,
  cacheDir,
  candidates,
  candles,
  snapshotsByTimestamp,
  featureSet21,
  labelBuilder,
  horizons,
  primaryHorizonForRatio,
  writeMatchIds = true,
}) {
  const M = candidates.length;
  const P = featureSet21.active_features.length; // 21 covers all 10 of ohlcv-only-v1.0.0 too!
  const allFeatureNames = featureSet21.active_features;

  const candidateIds = new Array(M);
  const matchIds = writeMatchIds ? new Array(M) : null;
  const candleIndices = new Int32Array(M);
  const timestamps = new Float64Array(M);
  const flatFeatures = new Float64Array(M * P);
  const featValid = new Uint8Array(M);

  for (let i = 0; i < M; i++) {
    const cand = candidates[i];
    candidateIds[i] = cand.candidate_id;
    if (matchIds) matchIds[i] = cand.match_id;
    candleIndices[i] = cand.candidate_candle_index;
    timestamps[i] = cand.candidate_timestamp_us;

    const snap = snapshotsByTimestamp.get(cand.candidate_timestamp_us);
    if (!snap) {
      throw new Error(`MISSING_FEATURE_SNAPSHOT: timestamp=${cand.candidate_timestamp_us}`);
    }
    const ext = extractStrictActiveFeatures(cand, snap, featureSet21, true);
    featValid[i] = ext.is_valid ? 1 : 0;
    const baseOff = i * P;
    for (let j = 0; j < P; j++) {
      flatFeatures[baseOff + j] = ext.features[allFeatureNames[j]];
    }
  }

  writeStringLines(path.join(cacheDir, `${groupKey}_cand_ids.txt`), candidateIds);
  if (matchIds) {
    writeStringLines(path.join(cacheDir, `${groupKey}_match_ids.txt`), matchIds);
  }
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_candle_idx.bin`), candleIndices);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_timestamps.bin`), timestamps);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_features.bin`), flatFeatures);
  writeTypedArrayFile(path.join(cacheDir, `${groupKey}_feat_valid.bin`), featValid);

  const horizonBaseRates = {};
  const binArr = new Float64Array(M);
  const contArr = new Float64Array(M);
  const lValArr = new Uint8Array(M);
  const netArr = new Float64Array(M);

  for (const H of horizons) {
    const saveRatio = primaryHorizonForRatio !== null && H === primaryHorizonForRatio;
    const ratioArr = saveRatio ? new Float64Array(M) : null;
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
        if (saveRatio) {
          const cIdx = cand.candidate_candle_index;
          const entryP = Number.parseFloat(candles[cIdx + 1].open);
          const exitP = Number.parseFloat(candles[cIdx + 1 + H].open);
          // Store ONLY dimensionless exit/entry ratio (ZERO raw BTC price levels on disk!)
          ratioArr[i] = exitP / entryP;
        }
        if (featValid[i] === 1) {
          validCnt++;
          if (lbl.binary_meta_label === 1) posCnt++;
        }
      } else {
        binArr[i] = Number.NaN;
        contArr[i] = Number.NaN;
        lValArr[i] = 0;
        netArr[i] = Number.NaN;
        if (saveRatio) ratioArr[i] = Number.NaN;
      }
    }

    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_bin.bin`), binArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_cont.bin`), contArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_lval.bin`), lValArr);
    writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_net.bin`), netArr);
    if (saveRatio) {
      writeTypedArrayFile(path.join(cacheDir, `${groupKey}_H${H}_ratio.bin`), ratioArr);
    }

    const rate = validCnt > 0 ? posCnt / validCnt : 0;
    horizonBaseRates[H] = {
      valid_samples: validCnt,
      positive_count: posCnt,
      base_rate: rate,
      base_rate_pct: rate * 100,
      severe_class_imbalance: validCnt > 0 && (rate < 0.05 || rate > 0.95),
    };
  }

  return {
    count: M,
    horizons: [...horizons],
    has_match_ids: writeMatchIds,
    horizonBaseRates,
  };
}

/**
 * Loads ONLY the base feature/index buffers for a group into SharedArrayBuffer.
 */
function loadCachedGroupBase(cacheDir, groupKey, count, numFeatures, sharedMatchIds = null) {
  const candidateIds = readStringLines(path.join(cacheDir, `${groupKey}_cand_ids.txt`), count);
  const matchIds =
    sharedMatchIds ??
    readStringLines(path.join(cacheDir, `${groupKey}_match_ids.txt`), count);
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

  return {
    groupKey,
    count,
    candidateIds,
    matchIds,
    candleIndicesSab,
    timestampsSab,
    flatFeaturesSab,
    candleIndices: new Int32Array(candleIndicesSab),
    timestamps: new Float64Array(timestampsSab),
  };
}

/**
 * Loads ONLY a single horizon's label & net_return buffers (~3.1 MB per direction).
 */
function loadCachedHorizonLabels(cacheDir, groupKey, count, horizon, includeRatio = false) {
  const binSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_H${horizon}_bin.bin`),
    count * Float64Array.BYTES_PER_ELEMENT,
  );
  const contSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_H${horizon}_cont.bin`),
    count * Float64Array.BYTES_PER_ELEMENT,
  );
  const lValSab = readBinToSab(
    path.join(cacheDir, `${groupKey}_H${horizon}_lval.bin`),
    count,
  );
  const netReturns = readBinToFloat64(path.join(cacheDir, `${groupKey}_H${horizon}_net.bin`), count);
  const priceRatios = includeRatio
    ? readBinToFloat64(path.join(cacheDir, `${groupKey}_H${horizon}_ratio.bin`), count)
    : null;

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

function buildBlockShuffledLabelBuffers(longCount, lH, sH, blockSize, seed) {
  // Pair LONG[i] and SHORT[i] (shared match_id at index i) and permute contiguous blocks of `blockSize`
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

  return {
    LONG: cloneWithPerm(lH),
    SHORT: cloneWithPerm(sH),
  };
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

function spearmanAndPearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return { pearson: 0, spearman: 0 };

  const pearson = (a, b) => {
    let ma = 0;
    let mb = 0;
    for (let i = 0; i < n; i++) {
      ma += a[i];
      mb += b[i];
    }
    ma /= n;
    mb /= n;
    let num = 0;
    let da2 = 0;
    let db2 = 0;
    for (let i = 0; i < n; i++) {
      const da = a[i] - ma;
      const db = b[i] - mb;
      num += da * db;
      da2 += da * da;
      db2 += db * db;
    }
    const den = Math.sqrt(da2 * db2);
    return den > 1e-12 ? num / den : 0;
  };

  const rankArray = (arr) => {
    const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => arr[i] - arr[j]);
    const ranks = new Float64Array(n);
    let i = 0;
    while (i < n) {
      let j = i + 1;
      while (j < n && arr[idx[j]] === arr[idx[i]]) j++;
      const avgRank = 0.5 * (i + j - 1) + 1;
      for (let k = i; k < j; k++) ranks[idx[k]] = avgRank;
      i = j;
    }
    return ranks;
  };

  return {
    pearson: pearson(xs, ys),
    spearman: pearson(rankArray(xs), rankArray(ys)),
  };
}

function normalTwoSidedPValue(z) {
  // Abramowitz & Stegun 7.1.26 erfc approximation (max error < 1.5e-7)
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1.0 / (1.0 + 0.3275911 * x);
  const poly =
    t *
    (0.254829592 +
      t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erfc = poly * Math.exp(-x * x);
  return Math.max(0, Math.min(1, erfc));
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

/**
 * Evaluates Section 10 Planted-Signal Power Curve (+2, +5, +10, +20, +40 bps x 20 seeds -> MDE)
 * on empirical real-data OOS return volatility using 5-day UTC block Rademacher sign-flip centering.
 */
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
      const rng = new SeededRng(7000 + bps * 100 + s);
      const blockSigns = new Int8Array(numBlocks);
      for (let b = 0; b < numBlocks; b++) {
        blockSigns[b] = rng.nextFloat() < 0.5 ? -1 : 1;
      }

      const synthTrades = selectedTrades.map((t) => {
        const d = Math.max(
          0,
          Math.min(totalDays - 1, Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay),
        );
        const bIdx = Math.floor(d / blockDays);
        const zeroMeanNoise = (t.net_return - meanOrig) * blockSigns[bIdx];
        return {
          timestamp_us: t.timestamp_us,
          net_return: zeroMeanNoise + delta,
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
      if (boot.point_estimate > 0 && boot.ci_lower_95 > 0) {
        detected++;
      }
    }

    const powerFrac = seedsPerLevel > 0 ? detected / seedsPerLevel : 0;
    if (mdeBps === null && powerFrac >= 0.8) {
      mdeBps = bps;
    }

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
 * Pass 1: Loads DEV CSVs, verifies identity, generates candidates & streaming features, writes
 * compact price-redacted binary cache (`_checkpoints/cache/`), frees ~700 MB of candles/snapshots,
 * then executes Health Check #2 (model-level future-mutation zero-leakage invariance).
 */
async function prepareBinaryCache({
  resolvedDir,
  cacheDir,
  lockPath,
  lock,
  actualPreregSha,
  targetDatasetIdRaw,
  gitState,
  cfg,
  featureEngineOptions,
  signature,
  logStage,
  getPeakRssBytes,
  t0,
}) {
  fs.mkdirSync(cacheDir, { recursive: true });

  logStage(`[Pass 1/2] Loading DEV CSV directory "${resolvedDir}"...`);
  const adapter = new ExchangeKlineCsvAdapter({
    interval: '1m',
    holdoutLockPath: lockPath,
  });
  const intake = await adapter.loadDirectory(resolvedDir);

  const identityMatches = intake.manifest.dataset_identity_raw === targetDatasetIdRaw;
  if (!identityMatches) {
    throw new Error(
      `DATASET_IDENTITY_MISMATCH: loaded "${intake.manifest.dataset_identity_raw}" !== expected "${targetDatasetIdRaw}"`,
    );
  }

  // Slice strictly < lock.dev_end_time_us_exclusive (embargo day 2026-07-31 excluded completely!)
  const devEndUs = lock.dev_end_time_us_exclusive;
  const holdStartUs = lock.holdout_start_time_us_inclusive;
  const analysisCandles = [];
  let embargoBars = 0;
  for (let i = 0; i < intake.candles.length; i++) {
    const c = intake.candles[i];
    if (c.start_time >= holdStartUs) {
      throw new Error(`HOLDOUT_CANDLE_DETECTED_IN_DEV: start_time=${c.start_time}`);
    }
    if (c.start_time < devEndUs) {
      analysisCandles.push(c);
    } else {
      embargoBars++;
    }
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
      .update(lock.holdout_files.map((f) => `${f.filename}:${f.sha256_raw}`).join('\n'))
      .digest('hex'),
  });

  // Write event_times_us.bin immediately
  {
    const eventTimesUs = new Float64Array(N);
    for (let i = 0; i < N; i++) eventTimesUs[i] = analysisCandles[i].timestamps.event_time;
    writeTypedArrayFile(path.join(cacheDir, 'event_times_us.bin'), eventTimesUs);
  }

  logStage(
    `[Pass 1/2] Running System 1 PatternEngine & EveryBar stride=${cfg.primary_horizon} on ${N} analysis bars (${embargoBars} embargo bars held out)...`,
  );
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

  const ebBuilder = new EveryBarCandidateBuilder();
  let ebAll = ebBuilder.buildCandidatesWithStride(analysisCandles, { stride: cfg.primary_horizon });
  let longEbCands = [];
  let shortEbCands = [];
  for (const c of ebAll) {
    neededIndices.add(c.candidate_candle_index);
    if (c.direction === 'LONG') longEbCands.push(c);
    else shortEbCands.push(c);
  }
  ebAll = [];

  logStage(
    `[Pass 1/2] Streaming past-only features across ${N} bars (retaining ${neededIndices.size} candidate snapshots)...`,
  );
  const { snapshotsByTimestamp, featureConfigHash } = extractCandidateFeatureSnapshots(
    analysisCandles,
    neededIndices,
    featureEngineOptions,
  );
  neededIndices.clear();

  // Pack & write each group ONE AT A TIME to disk (zero raw price levels!) and release immediately
  logStage('[Pass 1/2] Writing compact price-redacted binary cache (_checkpoints/cache/)...');
  const seConfig = new StatisticalEngineConfig();
  const fSet21 = resolveFeatureSet(CANDLE_OHLCV_STATS_V1);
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
    featureSet21: fSet21,
    labelBuilder,
    horizons: cfg.all_horizons,
    primaryHorizonForRatio: cfg.primary_horizon,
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
    featureSet21: fSet21,
    labelBuilder,
    horizons: cfg.all_horizons,
    primaryHorizonForRatio: cfg.primary_horizon,
    writeMatchIds: false, // identical match_id ordering to long!
  });
  shortPatternCands = [];
  if (typeof globalThis.gc === 'function') globalThis.gc();

  const longEbMeta = packAndWriteCandidateGroup({
    groupKey: 'longEb',
    cacheDir,
    candidates: longEbCands,
    candles: analysisCandles,
    snapshotsByTimestamp,
    featureSet21: fSet21,
    labelBuilder,
    horizons: [cfg.primary_horizon],
    primaryHorizonForRatio: null,
    writeMatchIds: true,
  });
  longEbCands = [];

  const shortEbMeta = packAndWriteCandidateGroup({
    groupKey: 'shortEb',
    cacheDir,
    candidates: shortEbCands,
    candles: analysisCandles,
    snapshotsByTimestamp,
    featureSet21: fSet21,
    labelBuilder,
    horizons: [cfg.primary_horizon],
    primaryHorizonForRatio: null,
    writeMatchIds: false, // identical match_id ordering to longEb!
  });
  shortEbCands = [];

  // Build Section 10 Health Check #7 base rates summary
  const baseRates = {};
  const severeImbalanceFlags = [];
  for (const H of cfg.all_horizons) {
    const lr = longMeta.horizonBaseRates[H];
    const sr = shortMeta.horizonBaseRates[H];
    if (lr.severe_class_imbalance) severeImbalanceFlags.push(`H${H}_LONG`);
    if (sr.severe_class_imbalance) severeImbalanceFlags.push(`H${H}_SHORT`);
    baseRates[`H${H}`] = { LONG: lr, SHORT: sr };
  }

  // Retain ONLY fold-0 prefix (~151k bars) & FREE the remaining ~766k candles + ~150k snapshots BEFORE Health Check #2!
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

  // Health Check #2: model-level future-mutation zero-leakage invariance (now runs with ~700 MB RAM freed!)
  logStage(
    `[Pass 1/2] Running Health Check #2 (model-level future-mutation zero-leakage invariance on ${leakPrefixLen} prefix bars)...`,
  );
  let leakageComparedPredictions = 0;
  let leakageCheckPassed = false;
  {
    const se = new StatisticalEngine(seConfig);
    const val0Start = cfg.min_train_candles + cfg.max_horizon + 1;
    const mutStart = Math.min(
      leakPrefixLen - 1,
      val0Start + Math.floor(cfg.val_window_candles / 2),
    );
    const mutCutoffTs = prefixCandles[mutStart].timestamps.event_time;
    const mutatedCandles = prefixCandles.map((c, idx) => {
      if (idx < mutStart) return c;
      const scale = 10.0;
      return {
        ...c,
        open: (Number.parseFloat(c.open) * scale).toFixed(2),
        high: (Number.parseFloat(c.high) * scale).toFixed(2),
        low: (Number.parseFloat(c.low) * scale).toFixed(2),
        close: (Number.parseFloat(c.close) * scale).toFixed(2),
      };
    });
    const { snapshotsByTimestamp: mutSnaps } = extractCandidateFeatureSnapshots(
      mutatedCandles,
      new Set(prefixMatches.map((m) => m.match_end_index)),
      featureEngineOptions,
    );
    const leakWfCfg = {
      min_train_candles: cfg.min_train_candles,
      val_window_candles: cfg.val_window_candles,
      max_horizon: cfg.max_horizon,
      min_train_samples: Math.min(cfg.min_train_samples, 50),
    };
    const dsOrigLeak = se.generateDataset(
      prefixMatches,
      prefixCandles,
      prefixOrigSnaps,
      [cfg.primary_horizon],
      { feature_set_version: CANDLE_OHLCV_STATS_V1 },
    );
    const wfLeakOrig = se.runExpandingWalkForward({
      samples: dsOrigLeak,
      candles: prefixCandles,
      direction: 'LONG',
      horizon: cfg.primary_horizon,
      dataset_identity: devPartitionIdentity,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: leakWfCfg,
    });
    dsOrigLeak.length = 0;
    prefixOrigSnaps.clear();

    const dsMutLeak = se.generateDataset(
      prefixMatches,
      mutatedCandles,
      mutSnaps,
      [cfg.primary_horizon],
      { feature_set_version: CANDLE_OHLCV_STATS_V1 },
    );
    const wfLeakMut = se.runExpandingWalkForward({
      samples: dsMutLeak,
      candles: mutatedCandles,
      direction: 'LONG',
      horizon: cfg.primary_horizon,
      dataset_identity: devPartitionIdentity,
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: leakWfCfg,
    });
    dsMutLeak.length = 0;
    mutSnaps.clear();

    const evalFoldOrig = wfLeakOrig.folds.find((f) => f.status === 'EVALUATED');
    const evalFoldMut = wfLeakMut.folds.find((f) => f.status === 'EVALUATED');
    leakageCheckPassed =
      evalFoldOrig !== undefined &&
      evalFoldMut !== undefined &&
      evalFoldOrig.fold_index === evalFoldMut.fold_index &&
      Object.is(evalFoldOrig.logistic_weights.beta0, evalFoldMut.logistic_weights.beta0) &&
      Object.is(evalFoldOrig.ridge_weights.beta0, evalFoldMut.ridge_weights.beta0);

    if (leakageCheckPassed) {
      const pairs = [
        [evalFoldOrig.logistic_weights.beta, evalFoldMut.logistic_weights.beta],
        [evalFoldOrig.ridge_weights.beta, evalFoldMut.ridge_weights.beta],
      ];
      for (const [bA, bB] of pairs) {
        if (bA.length !== bB.length) leakageCheckPassed = false;
        for (let j = 0; j < bA.length; j++) {
          if (!Object.is(bA[j], bB[j])) leakageCheckPassed = false;
        }
      }
      const mutPredById = new Map(
        wfLeakMut.logistic_predictions.map((p) => [p.candidate_id, p.p_meta]),
      );
      for (const p of wfLeakOrig.logistic_predictions) {
        if (p.timestamp_us >= mutCutoffTs) continue;
        leakageComparedPredictions++;
        if (
          !mutPredById.has(p.candidate_id) ||
          !Object.is(p.p_meta, mutPredById.get(p.candidate_id))
        ) {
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
    all_feature_names: [...fSet21.active_features],
    base_rates: baseRates,
    severe_imbalance_flags: severeImbalanceFlags,
    leakage_check: {
      passed: leakageCheckPassed,
      compared_predictions: leakageComparedPredictions,
    },
    groups: {
      long: { count: longMeta.count, horizons: longMeta.horizons },
      short: { count: shortMeta.count, horizons: shortMeta.horizons },
      longEb: { count: longEbMeta.count, horizons: longEbMeta.horizons },
      shortEb: { count: shortEbMeta.count, horizons: shortEbMeta.horizons },
    },
    prepare_wall_time_ms: performance.now() - t0,
    prepare_peak_rss_mb: getPeakRssBytes() / 1048576,
  };

  assertNoForbiddenPriceKeys(meta);
  writeFileAtomic(path.join(cacheDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

  const cacheMb = (getDirSizeBytes(cacheDir) / 1048576).toFixed(1);
  logStage(
    `[Pass 1/2] Binary cache ready (${cacheMb} MB, zero raw prices) | Health Check #2 leakage passed=${leakageCheckPassed} (compared=${leakageComparedPredictions})`,
  );

  return meta;
}

export async function runPrereg001Study(options) {
  const t0 = performance.now();
  let peakRssBytes = process.memoryUsage().rss;
  const samplePeak = () => {
    const cur = process.memoryUsage().rss;
    if (cur > peakRssBytes) peakRssBytes = cur;
    return peakRssBytes;
  };
  const rssTimer = setInterval(samplePeak, 100);
  if (typeof rssTimer.unref === 'function') rssTimer.unref();

  try {
    const {
      dir,
      out,
      repoRoot = DEFAULT_REPO_ROOT,
      lockPath = path.join(repoRoot, 'research', 'preregistration', 'holdout_lock.json'),
      preregPath = path.join(repoRoot, 'research', 'preregistration', 'PREREG-001.md'),
      allowDirtyForSyntheticTest = false,
      expectedDatasetIdentityRaw,
      studyOverrides = {},
      featureEngineOptions,
      numWorkers = 2,
      prepareOnly = false,
      fromCache = false,
      fresh = false,
      cleanCheckpoints = false,
      emitFoldProgress = true,
    } = options;

    if (prepareOnly && fromCache) {
      throw new Error('INVALID_CLI_ARGS: cannot combine --prepare-only and --from-cache');
    }

    const cfg = { ...PREREG_001_DEFAULTS, ...studyOverrides };

    // 1. Validate paths, Git working tree hygiene, PREREG-001 hash, & LOCKED holdout seal
    const { resolvedDir, resolvedOut } = validateIntakePaths({ dir, out, repoRoot });
    if (!fromCache) {
      validateDirectoryEntries(resolvedDir);
    }

    const gitState = getGitState(repoRoot);
    if (!gitState.isClean && !allowDirtyForSyntheticTest) {
      throw new Error(
        `DIRTY_WORKING_TREE_REJECTED: PREREG-001 Section 11 requires a clean Git working tree before running analysis. Dirty entries:\n${gitState.dirtyOutput}`,
      );
    }

    const lock = await readHoldoutLock(lockPath);
    if (lock.status !== 'LOCKED') {
      throw new Error(
        `INVALID_LOCK_STATUS_FOR_DEV: expected holdout_lock.json status="LOCKED" during DEV run, received "${lock.status}"`,
      );
    }

    const preregBytes = fs.readFileSync(preregPath);
    const actualPreregSha = createHash('sha256').update(preregBytes).digest('hex');
    if (actualPreregSha !== lock.preregistration_sha256) {
      throw new Error(
        `PREREGISTRATION_HASH_MISMATCH: PREREG-001.md sha256 (${actualPreregSha}) !== holdout_lock.json (${lock.preregistration_sha256})`,
      );
    }

    const targetDatasetIdRaw = expectedDatasetIdentityRaw ?? lock.dataset_identity_raw;
    const signature = makeRunSignature({
      gitCommit: gitState.headCommit,
      datasetIdentityRaw: targetDatasetIdRaw,
      preregSha: actualPreregSha,
      cfg,
    });

    const checkpointsRoot = path.join(resolvedOut, '_checkpoints');
    const cacheDir = path.join(checkpointsRoot, 'cache');
    const stagesDir = path.join(checkpointsRoot, 'stages');
    const progressLogPath = path.join(resolvedOut, 'progress.log');

    if (fresh && fs.existsSync(checkpointsRoot)) {
      fs.rmSync(checkpointsRoot, { recursive: true, force: true });
    }
    fs.mkdirSync(resolvedOut, { recursive: true });
    const logStage = makeLogger(t0, progressLogPath);

    // Load or build compact binary cache
    const metaPath = path.join(cacheDir, 'meta.json');
    let meta = null;
    if (fs.existsSync(metaPath)) {
      const candidateMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (
        candidateMeta.schema_version === CACHE_SCHEMA_VERSION &&
        candidateMeta.signature === signature &&
        candidateMeta.git_commit === gitState.headCommit &&
        candidateMeta.dataset_identity_raw === targetDatasetIdRaw &&
        candidateMeta.preregistration_sha256 === actualPreregSha
      ) {
        meta = candidateMeta;
        logStage(
          `Reusing verified binary cache (${(getDirSizeBytes(cacheDir) / 1048576).toFixed(1)} MB, commit=${meta.git_commit.slice(0, 8)})`,
        );
      } else if (fromCache) {
        throw new Error(
          `STALE_OR_MISMATCHED_CACHE: existing cache signature/commit/dataset mismatch. Re-run with --prepare-only --fresh.`,
        );
      } else {
        logStage('Existing binary cache signature mismatch — regenerating cache...');
        fs.rmSync(checkpointsRoot, { recursive: true, force: true });
      }
    } else if (fromCache) {
      throw new Error(
        `CACHE_NOT_FOUND: "${metaPath}" does not exist. Run with --prepare-only first.`,
      );
    }

    if (!meta) {
      meta = await prepareBinaryCache({
        resolvedDir,
        cacheDir,
        lockPath,
        lock,
        actualPreregSha,
        targetDatasetIdRaw,
        gitState,
        cfg,
        featureEngineOptions,
        signature,
        logStage,
        getPeakRssBytes: samplePeak,
        t0,
      });
    }

    if (prepareOnly) {
      return {
        prepared: true,
        cacheDir,
        meta,
        progressLogPath,
      };
    }

    // -------------------------------------------------------------------------
    // Pass 2: Zero-swap checkpointed walk-forward execution from binary cache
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
      plantedOpts,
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
      flatFeaturesSab: pack.flatFeaturesSab,
      binLabelsSab: hObj.binSab,
      contTargetsSab: hObj.contSab,
      labelValidSab: hObj.lValSab,
      emitProgress: emitFoldProgress,
      ...plantedOpts,
    });

    try {
      // Load PatternEngine LONG/SHORT base packs ONLY if any pattern stage is not yet cached
      const needPrimary = !readStageCheckpoint(stagesDir, '02_primary_h15', signature);
      const needDet = !readStageCheckpoint(stagesDir, '03_determinism_h15', signature);
      const needNull = !readStageCheckpoint(stagesDir, '04_null_h15', signature);
      const needPlanted = !readStageCheckpoint(stagesDir, '05_planted_40bps', signature);
      const needOhlcv = !readStageCheckpoint(stagesDir, '06_ohlcv_only_h15', signature);
      const needExpList = cfg.exploratory_horizons.filter(
        (h) => !readStageCheckpoint(stagesDir, `08_exp_H${h}`, signature),
      );
      const needAnyPattern =
        needPrimary || needDet || needNull || needPlanted || needOhlcv || needExpList.length > 0;

      let longPack = null;
      let shortPack = null;
      if (needAnyPattern) {
        logStage(
          `[Pass 2/2] Loading cached System 1 base buffers (${meta.groups.long.count} matches/dir, ${numFeat} features)...`,
        );
        longPack = loadCachedGroupBase(cacheDir, 'long', meta.groups.long.count, numFeat);
        shortPack = loadCachedGroupBase(
          cacheDir,
          'short',
          meta.groups.short.count,
          numFeat,
          longPack.matchIds,
        );
      }

      // Load primary horizon label buffers once while running stages 02..06
      const needPrimaryLabels = needPrimary || needDet || needNull || needPlanted || needOhlcv;
      let lHPrim = null;
      let sHPrim = null;
      if (needPrimaryLabels) {
        lHPrim = loadCachedHorizonLabels(
          cacheDir,
          'long',
          longPack.count,
          cfg.primary_horizon,
          needPrimary,
        );
        sHPrim = loadCachedHorizonLabels(
          cacheDir,
          'short',
          shortPack.count,
          cfg.primary_horizon,
          needPrimary,
        );
      }

      // Stage 02: Primary Confirmatory H=15 (21 feat) + comparators + cost stress + calibration + Ridge corr + MDE
      let stPrimary = readStageCheckpoint(stagesDir, '02_primary_h15', signature);
      if (stPrimary) {
        logStage('[SKIP cached] Stage 02: primary_h15');
      } else {
        logStage(
          `[Stage 02] Running Primary Walk-Forward #1 (H=${cfg.primary_horizon}, ${CANDLE_OHLCV_STATS_V1}) on ${numWorkers} workers...`,
        );
        const [longRes, shortRes] = await Promise.all([
          pool.runTask(
            makeJobPayload('primary_h15', longPack, 'LONG', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, lHPrim),
          ),
          pool.runTask(
            makeJobPayload('primary_h15', shortPack, 'SHORT', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, sHPrim),
          ),
        ]);

        const primaryMetaMap = buildCandidateMetaMapFromArrays(
          longPack,
          shortPack,
          lHPrim.netReturns,
          sHPrim.netReturns,
        );
        const longPreds = materializeLogisticPredictions(longRes, longPack);
        const shortPreds = materializeLogisticPredictions(shortRes, shortPack);

        const primarySelection = selectCausalTrades({
          horizon: cfg.primary_horizon,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(longRes.fold_thresholds),
            SHORT: new Map(shortRes.fold_thresholds),
          },
          longPredictions: longPreds,
          shortPredictions: shortPreds,
          candidateMeta: primaryMetaMap,
        });

        const primaryBoot = computeUtcBlockBootstrap({
          trades: primarySelection.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        const primaryWinBoot = computeUtcBlockBootstrap({
          trades: primarySelection.selected_trades.map((t) => ({
            timestamp_us: t.timestamp_us,
            net_return: t.net_return > 0 ? 1 : 0,
          })),
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        // Health Check #6a: Empirical-volatility MDE power curve (+2..+40 bps x 20 seeds)
        logStage('[Stage 02] Computing MDE power curve (+2..+40 bps x 20 seeds) & comparators (100 seeds)...');
        const mdePower = evaluateEmpiricalVolatilityMde({
          selectedTrades: primarySelection.selected_trades,
          oosStartUs,
          oosEndUs,
          bpsLevels: cfg.planted_bps_levels,
          seedsPerLevel: cfg.planted_seeds_per_level,
          blockDays: cfg.bootstrap_block_days,
          bootstrapReplicates: Math.min(2_000, cfg.bootstrap_replicates),
        });

        // Random Selection Comparator (100 seeds) + Unfiltered System 1 reference
        const longPoolByFold = new Map();
        let unfiltSum = 0;
        let unfiltCnt = 0;
        let unfiltWins = 0;
        for (const p of longPreds) {
          const m = primaryMetaMap.get(p.candidate_id);
          if (!m || m.net_return === null) continue;
          let arr = longPoolByFold.get(p.fold_index);
          if (!arr) {
            arr = [];
            longPoolByFold.set(p.fold_index, arr);
          }
          arr.push({ match_id: m.match_id, timestamp_us: p.timestamp_us, net_return: m.net_return });
          unfiltSum += m.net_return;
          unfiltCnt++;
          if (m.net_return > 0) unfiltWins++;
        }
        const shortPoolByFold = new Map();
        for (const p of shortPreds) {
          const m = primaryMetaMap.get(p.candidate_id);
          if (!m || m.net_return === null) continue;
          let arr = shortPoolByFold.get(p.fold_index);
          if (!arr) {
            arr = [];
            shortPoolByFold.set(p.fold_index, arr);
          }
          arr.push({ match_id: m.match_id, timestamp_us: p.timestamp_us, net_return: m.net_return });
          unfiltSum += m.net_return;
          unfiltCnt++;
          if (m.net_return > 0) unfiltWins++;
        }

        const randSelFoldInputs = primarySelection.per_fold.map((pf) => ({
          fold_index: pf.fold_index,
          selected_long_count: pf.long_pre_abstain_selected,
          selected_short_count: pf.short_pre_abstain_selected,
          long_pool: longPoolByFold.get(pf.fold_index) ?? [],
          short_pool: shortPoolByFold.get(pf.fold_index) ?? [],
        }));
        const randSelResult = evaluateRandomSelectionComparator({
          folds: randSelFoldInputs,
          numSeeds: cfg.random_comparator_seeds,
        });
        const diffVsRandSelBoot = computePairedUtcBlockBootstrapDiff({
          primaryTrades: primarySelection.selected_trades,
          comparatorDailySums: randSelResult.averaged_daily_aggregates,
          comparatorPointMean: randSelResult.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        // Random Direction Comparator (100 seeds)
        const matchIndexByMatchId = new Map();
        for (let i = 0; i < longPack.count; i++) matchIndexByMatchId.set(longPack.matchIds[i], i);
        const selectedMatchesForRandDir = primarySelection.selected_trades.map((t) => {
          const mIdx = matchIndexByMatchId.get(t.match_id);
          return {
            match_id: t.match_id,
            timestamp_us: t.timestamp_us,
            long_net_return: lHPrim.netReturns[mIdx],
            short_net_return: sHPrim.netReturns[mIdx],
          };
        });
        const randDirResult = evaluateRandomDirectionComparator({
          selectedMatches: selectedMatchesForRandDir,
          numSeeds: cfg.random_comparator_seeds,
        });
        const diffVsRandDirBoot = computePairedUtcBlockBootstrapDiff({
          primaryTrades: primarySelection.selected_trades,
          comparatorDailySums: randDirResult.averaged_daily_aggregates,
          comparatorPointMean: randDirResult.mean_net_return,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });

        // Cost stress grid using dimensionless exit/entry ratio (base_entry_price = 1.0)
        const candIdxLookupLong = new Map(longPack.candidateIds.map((id, i) => [id, i]));
        const candIdxLookupShort = new Map(shortPack.candidateIds.map((id, i) => [id, i]));
        const stressInputs = primarySelection.selected_trades.map((t) => {
          if (t.direction === 'LONG') {
            const idx = candIdxLookupLong.get(t.candidate_id);
            return { direction: 'LONG', base_entry_price: 1.0, base_exit_price: lHPrim.priceRatios[idx] };
          }
          const idx = candIdxLookupShort.get(t.candidate_id);
          return { direction: 'SHORT', base_entry_price: 1.0, base_exit_price: sHPrim.priceRatios[idx] };
        });
        const costStress = evaluateCostStressGrid(stressInputs, seConfig.cost);

        // 10-decile calibration tables
        const allOosObs = [];
        for (const p of longPreds) {
          const m = primaryMetaMap.get(p.candidate_id);
          if (m && m.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: m.net_return });
        }
        for (const p of shortPreds) {
          const m = primaryMetaMap.get(p.candidate_id);
          if (m && m.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: m.net_return });
        }
        const oosDecileCalibration = buildDecileCalibrationTable(allOosObs, 10);
        const selectedDecileCalibration = buildDecileCalibrationTable(
          primarySelection.selected_trades.map((t) => ({ p_meta: t.p_meta, net_return: t.net_return })),
          10,
        );

        // Separate LONG/SHORT exploratory summaries & bootstrap p-values
        const longOnlyTrades = primarySelection.selected_trades.filter((t) => t.direction === 'LONG');
        const shortOnlyTrades = primarySelection.selected_trades.filter((t) => t.direction === 'SHORT');
        const pLongOnly = bootstrapTwoSidedPValueFromTrades({
          trades: longOnlyTrades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: Math.min(2_000, cfg.bootstrap_replicates),
          seed: cfg.bootstrap_seed,
        });
        const pShortOnly = bootstrapTwoSidedPValueFromTrades({
          trades: shortOnlyTrades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: Math.min(2_000, cfg.bootstrap_replicates),
          seed: cfg.bootstrap_seed,
        });

        // Ridge OOS rank correlation (Spearman & Pearson) directly from compact Float64Arrays
        const ridgePredVals = [];
        const ridgeActVals = [];
        const lOrig = new Int32Array(longRes.pred_orig_idx_buf);
        const lRidge = new Float64Array(longRes.ridge_pred_buf);
        for (let i = 0; i < longRes.pred_count; i++) {
          const act = lHPrim.contView[lOrig[i]];
          if (!Number.isNaN(act)) {
            ridgePredVals.push(lRidge[i]);
            ridgeActVals.push(act);
          }
        }
        const sOrig = new Int32Array(shortRes.pred_orig_idx_buf);
        const sRidge = new Float64Array(shortRes.ridge_pred_buf);
        for (let i = 0; i < shortRes.pred_count; i++) {
          const act = sHPrim.contView[sOrig[i]];
          if (!Number.isNaN(act)) {
            ridgePredVals.push(sRidge[i]);
            ridgeActVals.push(act);
          }
        }
        const ridgeCorr = spearmanAndPearson(ridgePredVals, ridgeActVals);
        const nEffRidge = Math.max(4, ridgePredVals.length / cfg.primary_horizon);
        const pRidge = normalTwoSidedPValue(ridgeCorr.spearman * Math.sqrt(nEffRidge - 1));

        stPrimary = {
          long_header: summarizeWorkerHeader(longRes),
          short_header: summarizeWorkerHeader(shortRes),
          selection_summary: {
            total_pre_abstain_selected: primarySelection.total_pre_abstain_selected,
            abstain_match_count: primarySelection.abstain_match_count,
            abstain_candidate_count: primarySelection.abstain_candidate_count,
            selected_trade_count: primarySelection.selected_trades.length,
            selected_long_trades: longOnlyTrades.length,
            selected_short_trades: shortOnlyTrades.length,
            mean_net_return: primarySelection.mean_net_return,
            win_rate: primarySelection.win_rate,
            max_concurrent_positions: primarySelection.max_concurrent_positions,
            fold_consistency: primarySelection.fold_consistency,
            per_fold: primarySelection.per_fold,
          },
          long_only_summary: {
            trade_count: longOnlyTrades.length,
            mean_net_return_pct:
              longOnlyTrades.length > 0
                ? (longOnlyTrades.reduce((a, t) => a + t.net_return, 0) / longOnlyTrades.length) * 100
                : 0,
            win_rate_pct:
              longOnlyTrades.length > 0
                ? (longOnlyTrades.filter((t) => t.net_return > 0).length / longOnlyTrades.length) * 100
                : 0,
            p_value: pLongOnly,
          },
          short_only_summary: {
            trade_count: shortOnlyTrades.length,
            mean_net_return_pct:
              shortOnlyTrades.length > 0
                ? (shortOnlyTrades.reduce((a, t) => a + t.net_return, 0) / shortOnlyTrades.length) * 100
                : 0,
            win_rate_pct:
              shortOnlyTrades.length > 0
                ? (shortOnlyTrades.filter((t) => t.net_return > 0).length / shortOnlyTrades.length) * 100
                : 0,
            p_value: pShortOnly,
          },
          primary_boot: primaryBoot,
          primary_win_boot: primaryWinBoot,
          mde_power: mdePower,
          rand_sel: {
            mean_net_return: randSelResult.mean_net_return,
            mean_win_rate: randSelResult.mean_win_rate,
            diff_boot: diffVsRandSelBoot,
          },
          rand_dir: {
            mean_net_return: randDirResult.mean_net_return,
            mean_win_rate: randDirResult.mean_win_rate,
            diff_boot: diffVsRandDirBoot,
          },
          unfiltered_system1: {
            trade_count: unfiltCnt,
            mean_net_return: unfiltCnt > 0 ? unfiltSum / unfiltCnt : 0,
            win_rate: unfiltCnt > 0 ? unfiltWins / unfiltCnt : 0,
          },
          cost_stress: costStress,
          oos_decile_calibration: oosDecileCalibration,
          selected_decile_calibration: selectedDecileCalibration,
          ridge_corr: {
            sample_count: ridgePredVals.length,
            spearman_rho: ridgeCorr.spearman,
            pearson_r: ridgeCorr.pearson,
            p_value_raw: pRidge,
          },
        };
        writeStageCheckpoint(stagesDir, '02_primary_h15', signature, stPrimary);
        // Release priceRatios immediately after cost stress is checkpointed
        lHPrim.priceRatios = null;
        sHPrim.priceRatios = null;
        if (typeof globalThis.gc === 'function') globalThis.gc();
        logStage(
          `[Stage 02 SAVED] Rbar_sel=${fmtPct(stPrimary.selection_summary.mean_net_return * 100)} | trades=${stPrimary.selection_summary.selected_trade_count} | win=${(stPrimary.selection_summary.win_rate * 100).toFixed(2)}%`,
        );
      }

      // Stage 03: Health Check #3 — Exact second identical run determinism verification
      let stDet = readStageCheckpoint(stagesDir, '03_determinism_h15', signature);
      if (stDet) {
        logStage('[SKIP cached] Stage 03: determinism_h15');
      } else {
        logStage('[Stage 03] Running Health Check #3 (second identical run determinism verification)...');
        const [longRes2, shortRes2] = await Promise.all([
          pool.runTask(
            makeJobPayload('det_h15', longPack, 'LONG', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, lHPrim),
          ),
          pool.runTask(
            makeJobPayload('det_h15', shortPack, 'SHORT', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, sHPrim),
          ),
        ]);
        const passed =
          stPrimary.long_header.fold_manifest_hash === longRes2.fold_manifest_hash &&
          stPrimary.short_header.fold_manifest_hash === shortRes2.fold_manifest_hash &&
          stPrimary.long_header.predictions_sha256 === longRes2.predictions_sha256 &&
          stPrimary.short_header.predictions_sha256 === shortRes2.predictions_sha256;
        stDet = {
          passed,
          fold_manifest_hash_long: longRes2.fold_manifest_hash,
          fold_manifest_hash_short: shortRes2.fold_manifest_hash,
          predictions_sha256_long: longRes2.predictions_sha256,
          predictions_sha256_short: shortRes2.predictions_sha256,
        };
        writeStageCheckpoint(stagesDir, '03_determinism_h15', signature, stDet);
        if (typeof globalThis.gc === 'function') globalThis.gc();
        logStage(`[Stage 03 SAVED] determinism_passed=${passed}`);
      }

      // Stage 04: Health Check #5 — 61-bar block label-shuffle null on real features
      let stNull = readStageCheckpoint(stagesDir, '04_null_h15', signature);
      if (stNull) {
        logStage('[SKIP cached] Stage 04: null_h15');
      } else {
        logStage(
          `[Stage 04] Running Health Check #5 (block=${cfg.label_shuffle_block_size} label-shuffle null on real features)...`,
        );
        const shuffled = buildBlockShuffledLabelBuffers(
          longPack.count,
          lHPrim,
          sHPrim,
          cfg.label_shuffle_block_size,
          42,
        );
        const [nullLong, nullShort] = await Promise.all([
          pool.runTask(
            makeJobPayload('null_h15', longPack, 'LONG', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, shuffled.LONG),
          ),
          pool.runTask(
            makeJobPayload('null_h15', shortPack, 'SHORT', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, shuffled.SHORT),
          ),
        ]);
        const nullMetaMap = buildCandidateMetaMapFromArrays(
          longPack,
          shortPack,
          shuffled.LONG.netReturns,
          shuffled.SHORT.netReturns,
        );
        const nullSelection = selectCausalTrades({
          horizon: cfg.primary_horizon,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(nullLong.fold_thresholds),
            SHORT: new Map(nullShort.fold_thresholds),
          },
          longPredictions: materializeLogisticPredictions(nullLong, longPack),
          shortPredictions: materializeLogisticPredictions(nullShort, shortPack),
          candidateMeta: nullMetaMap,
        });
        const nullBoot = computeUtcBlockBootstrap({
          trades: nullSelection.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: cfg.bootstrap_replicates,
          seed: cfg.bootstrap_seed,
        });
        const passed = nullBoot.ci_lower_95 <= 0;
        stNull = {
          passed,
          block_size: cfg.label_shuffle_block_size,
          selected_trades: nullSelection.selected_trades.length,
          rbar_null_pct: nullSelection.mean_net_return * 100,
          ci_lower_95_pct: nullBoot.ci_lower_95 * 100,
          ci_upper_95_pct: nullBoot.ci_upper_95 * 100,
        };
        writeStageCheckpoint(stagesDir, '04_null_h15', signature, stNull);
        if (typeof globalThis.gc === 'function') globalThis.gc();
        logStage(
          `[Stage 04 SAVED] label_shuffle_null passed=${passed} | Rbar_null=${fmtPct(stNull.rbar_null_pct)}`,
        );
      }

      // Stages 05 (+40 bps planted refit) & 06 (Mandatory Comparator #3: ohlcv-only-v1.0.0)
      let stPlanted = readStageCheckpoint(stagesDir, '05_planted_40bps', signature);
      let stOhlcv = readStageCheckpoint(stagesDir, '06_ohlcv_only_h15', signature);
      if (stPlanted) logStage('[SKIP cached] Stage 05: planted_40bps');
      if (stOhlcv) logStage('[SKIP cached] Stage 06: ohlcv_only_h15');

      if (!stPlanted || !stOhlcv) {
        const logRetColIdx = allFeatureNames.indexOf('log_return');
        const pending = [];
        if (!stPlanted) {
          logStage('[Stage 05] Queuing end-to-end +40 bps planted-signal model refit (LONG)...');
          pending.push(
            pool
              .runTask(
                makeJobPayload(
                  'planted_40bps',
                  longPack,
                  'LONG',
                  cfg.primary_horizon,
                  CANDLE_OHLCV_STATS_V1,
                  lHPrim,
                  {
                    plantedFeatureColIdx: logRetColIdx,
                    plantedDelta: 0.004,
                    plantedRoundTripCostApprox: 0.0012,
                  },
                ),
              )
              .then((plantedRefit) => {
                const roc = plantedRefit.classification_metrics.roc_auc;
                stPlanted = {
                  passed: roc !== null && roc > 0.55,
                  roc_auc: roc,
                  roc_auc_pct: roc !== null ? roc * 100 : null,
                };
                writeStageCheckpoint(stagesDir, '05_planted_40bps', signature, stPlanted);
                logStage(
                  `[Stage 05 SAVED] planted_40bps passed=${stPlanted.passed} | ROC-AUC=${stPlanted.roc_auc_pct?.toFixed(2) ?? 'N/A'}%`,
                );
              }),
          );
        }
        if (!stOhlcv) {
          logStage(`[Stage 06] Queuing Mandatory Comparator #3 (${OHLCV_ONLY_V1}, 10 features)...`);
          pending.push(
            Promise.all([
              pool.runTask(
                makeJobPayload('ohlcv_only_h15', longPack, 'LONG', cfg.primary_horizon, OHLCV_ONLY_V1, lHPrim),
              ),
              pool.runTask(
                makeJobPayload('ohlcv_only_h15', shortPack, 'SHORT', cfg.primary_horizon, OHLCV_ONLY_V1, sHPrim),
              ),
            ]).then(([ohlcvLong, ohlcvShort]) => {
              const metaMap = buildCandidateMetaMapFromArrays(
                longPack,
                shortPack,
                lHPrim.netReturns,
                sHPrim.netReturns,
              );
              const sel = selectCausalTrades({
                horizon: cfg.primary_horizon,
                quantile: 0.9,
                minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
                foldThresholds: {
                  LONG: new Map(ohlcvLong.fold_thresholds),
                  SHORT: new Map(ohlcvShort.fold_thresholds),
                },
                longPredictions: materializeLogisticPredictions(ohlcvLong, longPack),
                shortPredictions: materializeLogisticPredictions(ohlcvShort, shortPack),
                candidateMeta: metaMap,
              });
              stOhlcv = {
                selected_trade_count: sel.selected_trades.length,
                mean_net_return: sel.mean_net_return,
                win_rate: sel.win_rate,
              };
              writeStageCheckpoint(stagesDir, '06_ohlcv_only_h15', signature, stOhlcv);
              logStage(
                `[Stage 06 SAVED] ohlcv_only_h15 net=${fmtPct(stOhlcv.mean_net_return * 100)} | trades=${stOhlcv.selected_trade_count}`,
              );
            }),
          );
        }
        await Promise.all(pending);
        if (typeof globalThis.gc === 'function') globalThis.gc();
      }

      // Release primary horizon label buffers before exploratory horizons
      lHPrim = null;
      sHPrim = null;

      // Stage 08: Exploratory Horizons {1, 5, 60} (reusing loaded System 1 base buffers, loading 1 horizon at a time!)
      const exploratoryHorizons = {};
      for (const expH of cfg.exploratory_horizons) {
        const stKey = `08_exp_H${expH}`;
        let stExp = readStageCheckpoint(stagesDir, stKey, signature);
        if (stExp) {
          logStage(`[SKIP cached] Stage ${stKey}`);
        } else {
          logStage(`[Stage ${stKey}] Running Exploratory Horizon H=${expH} (${CANDLE_OHLCV_STATS_V1})...`);
          const lHExp = loadCachedHorizonLabels(cacheDir, 'long', longPack.count, expH, false);
          const sHExp = loadCachedHorizonLabels(cacheDir, 'short', shortPack.count, expH, false);
          const [expLong, expShort] = await Promise.all([
            pool.runTask(
              makeJobPayload(`exp_H${expH}`, longPack, 'LONG', expH, CANDLE_OHLCV_STATS_V1, lHExp),
            ),
            pool.runTask(
              makeJobPayload(`exp_H${expH}`, shortPack, 'SHORT', expH, CANDLE_OHLCV_STATS_V1, sHExp),
            ),
          ]);
          const hMeta = buildCandidateMetaMapFromArrays(
            longPack,
            shortPack,
            lHExp.netReturns,
            sHExp.netReturns,
          );
          const hSel = selectCausalTrades({
            horizon: expH,
            quantile: 0.9,
            minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
            foldThresholds: {
              LONG: new Map(expLong.fold_thresholds),
              SHORT: new Map(expShort.fold_thresholds),
            },
            longPredictions: materializeLogisticPredictions(expLong, longPack),
            shortPredictions: materializeLogisticPredictions(expShort, shortPack),
            candidateMeta: hMeta,
          });
          const hBoot = computeUtcBlockBootstrap({
            trades: hSel.selected_trades,
            oosStartUs,
            oosEndUs,
            blockDays: cfg.bootstrap_block_days,
            replicates: Math.min(2_000, cfg.bootstrap_replicates),
            seed: cfg.bootstrap_seed,
          });
          const pVal = bootstrapTwoSidedPValueFromTrades({
            trades: hSel.selected_trades,
            oosStartUs,
            oosEndUs,
            blockDays: cfg.bootstrap_block_days,
            replicates: Math.min(2_000, cfg.bootstrap_replicates),
            seed: cfg.bootstrap_seed,
          });
          stExp = {
            horizon: expH,
            selected_trade_count: hSel.selected_trades.length,
            mean_net_return_pct: hSel.mean_net_return * 100,
            ci_lower_95_pct: hBoot.ci_lower_95 * 100,
            ci_upper_95_pct: hBoot.ci_upper_95 * 100,
            win_rate_pct: hSel.win_rate * 100,
            positive_fold_pct: hSel.fold_consistency.positive_fold_percent,
            p_value_raw: pVal,
          };
          writeStageCheckpoint(stagesDir, stKey, signature, stExp);
          if (typeof globalThis.gc === 'function') globalThis.gc();
          logStage(
            `[Stage ${stKey} SAVED] net=${fmtPct(stExp.mean_net_return_pct)} | trades=${stExp.selected_trade_count} | p=${pVal.toFixed(4)}`,
          );
        }
        exploratoryHorizons[`H${expH}`] = stExp;
      }

      // Release System 1 base buffers (~55 MB) BEFORE loading EveryBar base buffers!
      longPack = null;
      shortPack = null;
      if (typeof globalThis.gc === 'function') globalThis.gc();

      // Stage 07: Reference Ablation — EveryBar stride=H (System 2 without System 1)
      let stEb = readStageCheckpoint(stagesDir, '07_every_bar_h15', signature);
      if (stEb) {
        logStage('[SKIP cached] Stage 07: every_bar_h15');
      } else {
        logStage(
          `[Stage 07] Loading EveryBar stride=${cfg.primary_horizon} (${meta.groups.longEb.count} bars/dir) & running System 2 ablation...`,
        );
        const longEbPack = loadCachedGroupBase(cacheDir, 'longEb', meta.groups.longEb.count, numFeat);
        const shortEbPack = loadCachedGroupBase(
          cacheDir,
          'shortEb',
          meta.groups.shortEb.count,
          numFeat,
          longEbPack.matchIds,
        );
        const lHEb = loadCachedHorizonLabels(
          cacheDir,
          'longEb',
          longEbPack.count,
          cfg.primary_horizon,
          false,
        );
        const sHEb = loadCachedHorizonLabels(
          cacheDir,
          'shortEb',
          shortEbPack.count,
          cfg.primary_horizon,
          false,
        );
        const [ebLong, ebShort] = await Promise.all([
          pool.runTask(
            makeJobPayload('every_bar_h15', longEbPack, 'LONG', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, lHEb),
          ),
          pool.runTask(
            makeJobPayload('every_bar_h15', shortEbPack, 'SHORT', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, sHEb),
          ),
        ]);
        const ebMetaMap = buildCandidateMetaMapFromArrays(
          longEbPack,
          shortEbPack,
          lHEb.netReturns,
          sHEb.netReturns,
        );
        const ebSelection = selectCausalTrades({
          horizon: cfg.primary_horizon,
          quantile: 0.9,
          minTradesPerFoldForConsistency: Math.min(10, cfg.min_trades_per_fold_consistency),
          foldThresholds: {
            LONG: new Map(ebLong.fold_thresholds),
            SHORT: new Map(ebShort.fold_thresholds),
          },
          longPredictions: materializeLogisticPredictions(ebLong, longEbPack),
          shortPredictions: materializeLogisticPredictions(ebShort, shortEbPack),
          candidateMeta: ebMetaMap,
        });
        const pEveryBar = bootstrapTwoSidedPValueFromTrades({
          trades: ebSelection.selected_trades,
          oosStartUs,
          oosEndUs,
          blockDays: cfg.bootstrap_block_days,
          replicates: Math.min(2_000, cfg.bootstrap_replicates),
          seed: cfg.bootstrap_seed,
        });
        stEb = {
          selected_trade_count: ebSelection.selected_trades.length,
          mean_net_return: ebSelection.mean_net_return,
          win_rate: ebSelection.win_rate,
          p_value: pEveryBar,
        };
        writeStageCheckpoint(stagesDir, '07_every_bar_h15', signature, stEb);
        if (typeof globalThis.gc === 'function') globalThis.gc();
        logStage(
          `[Stage 07 SAVED] every_bar_h15 net=${fmtPct(stEb.mean_net_return * 100)} | trades=${stEb.selected_trade_count}`,
        );
      }

      // Assemble BH-FDR (5%) exploratory family table
      const exploratoryTests = [
        ...cfg.exploratory_horizons.map((expH) => ({
          id: `horizon_H${expH}_rbar_sel`,
          p_value: exploratoryHorizons[`H${expH}`].p_value_raw,
        })),
        { id: 'H15_LONG_only_rbar_sel', p_value: stPrimary.long_only_summary.p_value },
        { id: 'H15_SHORT_only_rbar_sel', p_value: stPrimary.short_only_summary.p_value },
        { id: 'H15_every_bar_stride15_ablation', p_value: stEb.p_value },
        { id: 'H15_ridge_oos_spearman_rank_corr', p_value: stPrimary.ridge_corr.p_value_raw },
      ];
      const bhFdrResults = benjaminiHochbergFdr(exploratoryTests, 0.05);

      const coveragePassed =
        stPrimary.long_header.coverage_partition_valid === true &&
        stPrimary.short_header.coverage_partition_valid === true;
      const allHealthChecksPassed =
        meta.identity_matches_prereg &&
        meta.leakage_check.passed &&
        stDet.passed &&
        coveragePassed &&
        stNull.passed &&
        stPlanted.passed;

      const ps = stPrimary.selection_summary;
      const diffVsOhlcvOnly = ps.mean_net_return - stOhlcv.mean_net_return;
      const decisionGate = evaluateDevDecisionGate({
        rbar_sel: ps.mean_net_return,
        rbar_ci_lower_95: stPrimary.primary_boot.ci_lower_95,
        diff_vs_random_sel: stPrimary.rand_sel.diff_boot.point_diff,
        diff_vs_random_sel_ci_lower_95: stPrimary.rand_sel.diff_boot.ci_lower_95,
        diff_vs_random_dir: stPrimary.rand_dir.diff_boot.point_diff,
        diff_vs_random_dir_ci_lower_95: stPrimary.rand_dir.diff_boot.ci_lower_95,
        diff_vs_ohlcv_only: diffVsOhlcvOnly,
        positive_fold_fraction: ps.fold_consistency.positive_fold_fraction,
        rbar_cost_1_5x: stPrimary.cost_stress.multipliers['1.5x'].mean_net_return,
        selected_trade_count: ps.selected_trade_count,
        all_health_checks_passed: allHealthChecksPassed,
      });

      const wallTimeMs = performance.now() - t0;
      const peakSampledRssMb = samplePeak() / 1048576;
      const osMaxRssMb = process.resourceUsage().maxRSS / 1024;

      const lCm = stPrimary.long_header.classification_metrics;
      const sCm = stPrimary.short_header.classification_metrics;
      const combTp = lCm.tp + sCm.tp;
      const combTn = lCm.tn + sCm.tn;
      const combN = lCm.sample_count + sCm.sample_count;
      const combAccuracyPct = combN > 0 ? ((combTp + combTn) / combN) * 100 : 0;
      const combBaseWinPct = combN > 0 ? ((combTp + lCm.fn + sCm.fn) / combN) * 100 : 0;
      const combMajorityClassPct = Math.max(combBaseWinPct, 100 - combBaseWinPct);

      // Append-only run_log.jsonl (Section 11)
      const runLogPath = path.join(path.dirname(resolvedOut), 'run_log.jsonl');
      let priorDevRuns = 0;
      if (fs.existsSync(runLogPath)) {
        const lines = fs.readFileSync(runLogPath, 'utf8').trim().split('\n').filter(Boolean);
        for (const l of lines) {
          try {
            const obj = JSON.parse(l);
            if (obj.partition === 'DEV' && !obj.is_synthetic_test) priorDevRuns++;
          } catch {
            // ignore malformed historical line
          }
        }
      }
      const devRunNumber = allowDirtyForSyntheticTest ? priorDevRuns : priorDevRuns + 1;
      const completedAtUtc = new Date().toISOString();

      const runLogEntry = {
        timestamp_utc: completedAtUtc,
        study_id: 'PREREG-001',
        preregistration_version: 'v1.1',
        preregistration_sha256: actualPreregSha,
        git_commit: gitState.headCommit,
        git_clean: gitState.isClean,
        is_synthetic_test: allowDirtyForSyntheticTest,
        partition: 'DEV',
        dev_run_number: devRunNumber,
        dataset_identity_raw: meta.dataset_identity_raw,
        dataset_partition_identity: meta.dev_partition_identity,
        pattern_engine_config_hash: meta.pattern_engine_config_hash,
        feature_engine_config_hash: meta.feature_engine_config_hash,
        engine_config_hash: meta.statistical_engine_config_hash,
        fold_manifest_hash_long: stPrimary.long_header.fold_manifest_hash,
        fold_manifest_hash_short: stPrimary.short_header.fold_manifest_hash,
        predictions_sha256_long: stPrimary.long_header.predictions_sha256,
        predictions_sha256_short: stPrimary.short_header.predictions_sha256,
        seed: cfg.bootstrap_seed,
        primary_horizon: cfg.primary_horizon,
        selected_trades: ps.selected_trade_count,
        rbar_sel_pct: ps.mean_net_return * 100,
        rbar_ci95_pct: [
          stPrimary.primary_boot.ci_lower_95 * 100,
          stPrimary.primary_boot.ci_upper_95 * 100,
        ],
        win_rate_pct: ps.win_rate * 100,
        verdict: decisionGate.verdict,
      };
      assertNoForbiddenPriceKeys(runLogEntry);
      fs.appendFileSync(runLogPath, JSON.stringify(runLogEntry) + '\n', 'utf8');

      // Price-redacted comprehensive JSON report
      const reportJson = {
        study_id: 'PREREG-001',
        preregistration_version: 'v1.1',
        price_redacted: true,
        completed_at_utc: completedAtUtc,
        git_commit: gitState.headCommit,
        git_working_tree_clean: gitState.isClean,
        preregistration_sha256: actualPreregSha,
        dev_run_count_total: devRunNumber,
        dataset: {
          instrument: meta.instrument,
          interval: meta.interval,
          dataset_identity_raw: meta.dataset_identity_raw,
          dev_partition_identity: meta.dev_partition_identity,
          total_loaded_bars: meta.total_loaded_bars,
          analysis_bars: meta.analysis_bars,
          embargo_bars_held_out: meta.embargo_bars,
          analysis_range_utc: `${meta.first_analysis_start_utc} -> ${meta.last_analysis_end_utc}`,
          oos_fold_count: stPrimary.long_header.fold_count,
          evaluated_fold_count_long: stPrimary.long_header.evaluated_fold_count,
          evaluated_fold_count_short: stPrimary.short_header.evaluated_fold_count,
          oos_bars_total: stPrimary.long_header.fold_count * cfg.val_window_candles,
        },
        lineage_hashes: {
          pattern_engine_config_hash: meta.pattern_engine_config_hash,
          feature_engine_config_hash: meta.feature_engine_config_hash,
          statistical_engine_config_hash: meta.statistical_engine_config_hash,
          fold_manifest_hash_long: stPrimary.long_header.fold_manifest_hash,
          fold_manifest_hash_short: stPrimary.short_header.fold_manifest_hash,
          predictions_sha256_long: stPrimary.long_header.predictions_sha256,
          predictions_sha256_short: stPrimary.short_header.predictions_sha256,
        },
        section_10_pipeline_health: {
          all_passed: allHealthChecksPassed,
          checks: {
            identity_matches_prereg: meta.identity_matches_prereg,
            model_level_zero_leakage_passed: meta.leakage_check.passed,
            model_level_zero_leakage_compared_predictions: meta.leakage_check.compared_predictions,
            two_identical_runs_deterministic: stDet.passed,
            prediction_coverage_partition_valid: coveragePassed,
            label_shuffle_null_block61: stNull,
            planted_signal_power_mde: {
              ...stPrimary.mde_power,
              end_to_end_40bps_model_refit_passed: stPlanted.passed,
              end_to_end_40bps_roc_auc_pct: stPlanted.roc_auc_pct,
            },
            base_rates_by_horizon_direction: meta.base_rates,
            severe_class_imbalance_flags: meta.severe_imbalance_flags,
          },
        },
        section_6_primary_confirmatory_H15: {
          feature_set_version: CANDLE_OHLCV_STATS_V1,
          horizon_bars: cfg.primary_horizon,
          round_trip_cost_approx_pct: 0.12,
          total_candidates_per_direction: meta.groups.long.count,
          oos_evaluated_candidates_long: lCm.sample_count,
          oos_evaluated_candidates_short: sCm.sample_count,
          pre_abstain_selected_total: ps.total_pre_abstain_selected,
          abstain_conflict_matches: ps.abstain_match_count,
          abstain_conflict_candidates: ps.abstain_candidate_count,
          selected_trade_count: ps.selected_trade_count,
          selected_long_trades: ps.selected_long_trades,
          selected_short_trades: ps.selected_short_trades,
          selected_fraction_of_oos_candidates_pct:
            combN > 0 ? (ps.total_pre_abstain_selected / combN) * 100 : 0,
          max_concurrent_positions: ps.max_concurrent_positions,
          rbar_sel_pct: ps.mean_net_return * 100,
          rbar_sel_ci95_lower_pct: stPrimary.primary_boot.ci_lower_95 * 100,
          rbar_sel_ci95_upper_pct: stPrimary.primary_boot.ci_upper_95 * 100,
          success_rate_precision_pct: ps.win_rate * 100,
          success_rate_ci95_lower_pct: stPrimary.primary_win_boot.ci_lower_95 * 100,
          success_rate_ci95_upper_pct: stPrimary.primary_win_boot.ci_upper_95 * 100,
          oos_positive_base_rate_pct: combBaseWinPct,
          oos_majority_class_base_rate_pct: combMajorityClassPct,
          descriptive_metrics_pct: {
            accuracy_at_0_5_pct: combAccuracyPct,
            roc_auc_long_pct: lCm.roc_auc !== null ? lCm.roc_auc * 100 : null,
            roc_auc_short_pct: sCm.roc_auc !== null ? sCm.roc_auc * 100 : null,
            pr_auc_long_pct: lCm.pr_auc !== null ? lCm.pr_auc * 100 : null,
            pr_auc_short_pct: sCm.pr_auc !== null ? sCm.pr_auc * 100 : null,
          },
          fold_consistency: ps.fold_consistency,
          per_fold_diagnostics: ps.per_fold.map((f) => ({
            ...f,
            long_selected_pct: f.long_selected_fraction * 100,
            short_selected_pct: f.short_selected_fraction * 100,
            mean_net_return_pct: f.mean_net_return !== null ? f.mean_net_return * 100 : null,
          })),
          calibration_10_deciles_all_oos: stPrimary.oos_decile_calibration,
          calibration_10_deciles_selected_trades: stPrimary.selected_decile_calibration,
        },
        section_7_comparators: {
          random_selection_100_seeds: {
            mean_net_return_pct: stPrimary.rand_sel.mean_net_return * 100,
            mean_win_rate_pct: stPrimary.rand_sel.mean_win_rate * 100,
            diff_rbar_minus_rand_sel_pp: stPrimary.rand_sel.diff_boot.point_diff * 100,
            diff_ci95_lower_pp: stPrimary.rand_sel.diff_boot.ci_lower_95 * 100,
            diff_ci95_upper_pp: stPrimary.rand_sel.diff_boot.ci_upper_95 * 100,
          },
          random_direction_100_seeds: {
            mean_net_return_pct: stPrimary.rand_dir.mean_net_return * 100,
            mean_win_rate_pct: stPrimary.rand_dir.mean_win_rate * 100,
            diff_rbar_minus_rand_dir_pp: stPrimary.rand_dir.diff_boot.point_diff * 100,
            diff_ci95_lower_pp: stPrimary.rand_dir.diff_boot.ci_lower_95 * 100,
            diff_ci95_upper_pp: stPrimary.rand_dir.diff_boot.ci_upper_95 * 100,
          },
          ohlcv_only_10_features: {
            feature_set_version: OHLCV_ONLY_V1,
            selected_trade_count: stOhlcv.selected_trade_count,
            mean_net_return_pct: stOhlcv.mean_net_return * 100,
            win_rate_pct: stOhlcv.win_rate * 100,
            diff_rbar_minus_ohlcv_only_pp: diffVsOhlcvOnly * 100,
          },
          references_non_criteria: {
            unfiltered_system1_all_oos: {
              trade_count: stPrimary.unfiltered_system1.trade_count,
              mean_net_return_pct: stPrimary.unfiltered_system1.mean_net_return * 100,
              win_rate_pct: stPrimary.unfiltered_system1.win_rate * 100,
            },
            every_bar_stride15_system2_ablation: {
              selected_trade_count: stEb.selected_trade_count,
              mean_net_return_pct: stEb.mean_net_return * 100,
              win_rate_pct: stEb.win_rate * 100,
            },
          },
        },
        section_10_cost_stress_pct: {
          multipliers: Object.fromEntries(
            Object.entries(stPrimary.cost_stress.multipliers).map(([k, v]) => [
              k,
              {
                trade_count: v.trade_count,
                mean_net_return_pct: v.mean_net_return * 100,
                win_rate_pct: v.win_rate * 100,
              },
            ]),
          ),
          latency_additions: Object.fromEntries(
            Object.entries(stPrimary.cost_stress.latency_additions).map(([k, v]) => [
              k,
              {
                trade_count: v.trade_count,
                mean_net_return_pct: v.mean_net_return * 100,
                win_rate_pct: v.win_rate * 100,
              },
            ]),
          ),
        },
        section_11_exploratory_and_bh_fdr: {
          fdr_alpha: 0.05,
          horizons: exploratoryHorizons,
          h15_long_only: {
            trade_count: stPrimary.long_only_summary.trade_count,
            mean_net_return_pct: stPrimary.long_only_summary.mean_net_return_pct,
            win_rate_pct: stPrimary.long_only_summary.win_rate_pct,
          },
          h15_short_only: {
            trade_count: stPrimary.short_only_summary.trade_count,
            mean_net_return_pct: stPrimary.short_only_summary.mean_net_return_pct,
            win_rate_pct: stPrimary.short_only_summary.win_rate_pct,
          },
          ridge_oos_rank_correlation_H15: stPrimary.ridge_corr,
          benjamini_hochberg_fdr_table: bhFdrResults,
        },
        section_8_decision_gate: {
          verdict: decisionGate.verdict,
          criteria: decisionGate.criteria,
          failed_criteria: decisionGate.failed_criteria,
        },
        runtime: {
          from_cache: fromCache,
          prepare_wall_time_sec: (meta.prepare_wall_time_ms ?? 0) / 1000,
          prepare_peak_rss_mb: meta.prepare_peak_rss_mb ?? null,
          wall_time_ms: wallTimeMs,
          wall_time_sec: wallTimeMs / 1000,
          peak_sampled_rss_mb: peakSampledRssMb,
          os_max_rss_mb: osMaxRssMb,
          workers_used: numWorkers,
        },
      };

      assertNoForbiddenPriceKeys(reportJson);

      const reportMd = formatStudyMarkdownReport(reportJson);
      const reportJsonPath = path.join(resolvedOut, 'prereg_001_dev_report.json');
      const reportMdPath = path.join(resolvedOut, 'prereg_001_dev_report.md');
      writeFileAtomic(reportJsonPath, JSON.stringify(reportJson, null, 2) + '\n', 'utf8');
      writeFileAtomic(reportMdPath, reportMd, 'utf8');

      if (cleanCheckpoints && fs.existsSync(checkpointsRoot)) {
        fs.rmSync(checkpointsRoot, { recursive: true, force: true });
        logStage(`Cleaned temporary checkpoint directory "${checkpointsRoot}"`);
      }

      logStage(`Completed! Verdict=${decisionGate.verdict} | Report written to "${reportMdPath}"`);

      return {
        reportJson,
        reportMd,
        writtenFiles: {
          reportJsonPath,
          reportMdPath,
          runLogPath,
          progressLogPath,
        },
      };
    } finally {
      await pool.close();
    }
  } finally {
    clearInterval(rssTimer);
  }
}

function fmtPct(x, digits = 4) {
  if (x === null || x === undefined || !Number.isFinite(x)) return 'N/A';
  const sign = x > 0 ? '+' : '';
  return `${sign}${x.toFixed(digits)}%`;
}

export function formatStudyMarkdownReport(r) {
  const p = r.section_6_primary_confirmatory_H15;
  const c = r.section_7_comparators;
  const h = r.section_10_pipeline_health;
  const g = r.section_8_decision_gate;
  const st = r.section_10_cost_stress_pct;
  const ex = r.section_11_exploratory_and_bh_fdr;

  const lines = [
    `# PREREG-001 (v1.1) — Hasil Evaluasi DEV (PRICE-REDACTED, Format Persen)`,
    ``,
    `- **Putusan Bagian 8 (DEV Gate):** **\`${g.verdict}\`**`,
    `- **Git Commit:** \`${r.git_commit}\` (working tree clean: \`${r.git_working_tree_clean}\`)`,
    `- **preregistration_sha256:** \`${r.preregistration_sha256}\``,
    `- **dataset_identity_raw:** \`${r.dataset.dataset_identity_raw}\``,
    `- **Rentang Analisis DEV:** \`${r.dataset.analysis_range_utc}\` (\`${r.dataset.analysis_bars}\` bar analisis; \`${r.dataset.embargo_bars_held_out}\` bar embargo ditahan)`,
    `- **Jumlah Run DEV Tercatat:** \`${r.dev_run_count_total}\``,
    `- **Runtime:** \`${r.runtime.wall_time_sec.toFixed(1)}s\`${r.runtime.from_cache ? ` (Pass 1 cache: \`${r.runtime.prepare_wall_time_sec.toFixed(1)}s\`)` : ''} | Peak RSS: \`${r.runtime.peak_sampled_rss_mb.toFixed(1)} MB\` (OS max: \`${r.runtime.os_max_rss_mb.toFixed(1)} MB\`)`,
    ``,
    `## 1. Pemeriksaan Kesehatan Pipeline (Bagian 10 — Diperiksa Sebelum Membaca Edge)`,
    `- **Status Keseluruhan:** **\`${h.all_passed ? 'LULUS SEMUA' : 'GAGAL'}\`**`,
    `- Identitas dataset cocok: \`${h.checks.identity_matches_prereg}\``,
    `- Zero-leakage tingkat model (mutasi masa depan 10x bit-identik): \`${h.checks.model_level_zero_leakage_passed}\``,
    `- Determinisme dua run identik (manifest & prediksi SHA-256 sama): \`${h.checks.two_identical_runs_deterministic}\``,
    `- Invarian partisi cakupan prediksi: \`${h.checks.prediction_coverage_partition_valid}\``,
    `- Label-shuffle null (blok ${h.checks.label_shuffle_null_block61.block_size} bar): \`${h.checks.label_shuffle_null_block61.passed}\` (trade=${h.checks.label_shuffle_null_block61.selected_trades}, Rbar_null=${fmtPct(h.checks.label_shuffle_null_block61.rbar_null_pct)}, CI95=[${fmtPct(h.checks.label_shuffle_null_block61.ci_lower_95_pct)}, ${fmtPct(h.checks.label_shuffle_null_block61.ci_upper_95_pct)}])`,
    `- Planted signal MDE (daya >= 80% pada volatilitas nyata): **\`${h.checks.planted_signal_power_mde.mde_bps_at_80pct_power !== null ? `+${h.checks.planted_signal_power_mde.mde_bps_at_80pct_power} bps (${fmtPct(h.checks.planted_signal_power_mde.mde_pct_at_80pct_power, 2)})` : '> +40 bps'}\`** | Refit model +40 bps ROC-AUC: \`${fmtPct(h.checks.planted_signal_power_mde.end_to_end_40bps_roc_auc_pct, 2)}\` (\`${h.checks.planted_signal_power_mde.end_to_end_40bps_model_refit_passed}\`)`,
    `- Peringatan Severe Class Imbalance (<5% atau >95%): \`${h.checks.severe_class_imbalance_flags.length === 0 ? 'Tidak ada' : h.checks.severe_class_imbalance_flags.join(', ')}\``,
    ``,
    `### Kurva Daya Planted Signal (20 Seed per Tingkat)`,
    `| Planted Signal | Daya Terdeteksi (%) | Rata-rata Estimasi Titik | Rata-rata Batas Bawah CI 95% |`,
    `| :-- | --: | --: | --: |`,
    ...h.checks.planted_signal_power_mde.levels.map(
      (lv) =>
        `| +${lv.planted_bps} bps (${fmtPct(lv.planted_pct, 2)}) | ${lv.detected_count}/${lv.seeds} (${lv.power_pct.toFixed(1)}%) | ${fmtPct(lv.mean_point_estimate_pct)} | ${fmtPct(lv.mean_ci_lower_95_pct)} |`,
    ),
    ``,
    `## 2. Metrik Utama Konfirmatori (H = 15 Menit, 21 Fitur, Biaya ~0,12%)`,
    `- **Rbar_sel (Rata-rata Net Return per Trade):** **\`${fmtPct(p.rbar_sel_pct)}\`** (CI 95% blok 5-hari UTC: **\`[${fmtPct(p.rbar_sel_ci95_lower_pct)}, ${fmtPct(p.rbar_sel_ci95_upper_pct)}]\`**)`,
    `- **Tingkat Keberhasilan / Precision (Trade Terpilih Untung Setelah Biaya):** **\`${p.success_rate_precision_pct.toFixed(2)}%\`** (CI 95%: \`[${p.success_rate_ci95_lower_pct.toFixed(2)}%, ${p.success_rate_ci95_upper_pct.toFixed(2)}%]\`)`,
    `- **Pembanding Base Rate (OOS tanpa seleksi):** Untung setelah biaya = \`${p.oos_positive_base_rate_pct.toFixed(2)}%\` | Kelas mayoritas = \`${p.oos_majority_class_base_rate_pct.toFixed(2)}%\``,
    `- **Jumlah Trade Terpilih (non-abstain):** \`${p.selected_trade_count}\` (LONG: \`${p.selected_long_trades}\`, SHORT: \`${p.selected_short_trades}\`; Konflik ABSTAIN: \`${p.abstain_conflict_matches}\` match / \`${p.abstain_conflict_candidates}\` kandidat)`,
    `- **Fraksi Terpilih Pra-Abstain:** \`${p.selected_fraction_of_oos_candidates_pct.toFixed(2)}%\` (target kuantil: ~10,00%) | Posisi bersamaan maks: \`${p.max_concurrent_positions}\``,
    `- **Konsistensi Lintas Fold (>= ${p.fold_consistency.min_trades_per_fold} trade):** **\`${p.fold_consistency.positive_fold_count}/${p.fold_consistency.eligible_fold_count} (${p.fold_consistency.positive_fold_percent.toFixed(2)}%)\`**`,
    `- **Deskriptif (Bukan Kriteria):** Akurasi(0.5)=\`${p.descriptive_metrics_pct.accuracy_at_0_5_pct.toFixed(2)}%\` | ROC-AUC LONG=\`${p.descriptive_metrics_pct.roc_auc_long_pct?.toFixed(2) ?? 'N/A'}%\`, SHORT=\`${p.descriptive_metrics_pct.roc_auc_short_pct?.toFixed(2) ?? 'N/A'}%\``,
    ``,
    `## 3. Pembanding Wajib (Bagian 7, Selisih dalam Poin Persen)`,
    `| Pembanding | Net Return Pembanding | Tingkat Menang (%) | Selisih (Rbar_sel - Pembanding) | CI 95% Selisih Berpasangan |`,
    `| :-- | --: | --: | --: | :-- |`,
    `| Seleksi Acak (100 seed) | ${fmtPct(c.random_selection_100_seeds.mean_net_return_pct)} | ${c.random_selection_100_seeds.mean_win_rate_pct.toFixed(2)}% | ${fmtPct(c.random_selection_100_seeds.diff_rbar_minus_rand_sel_pp)} pp | [${fmtPct(c.random_selection_100_seeds.diff_ci95_lower_pp)}, ${fmtPct(c.random_selection_100_seeds.diff_ci95_upper_pp)}] pp |`,
    `| Arah Acak (100 seed) | ${fmtPct(c.random_direction_100_seeds.mean_net_return_pct)} | ${c.random_direction_100_seeds.mean_win_rate_pct.toFixed(2)}% | ${fmtPct(c.random_direction_100_seeds.diff_rbar_minus_rand_dir_pp)} pp | [${fmtPct(c.random_direction_100_seeds.diff_ci95_lower_pp)}, ${fmtPct(c.random_direction_100_seeds.diff_ci95_upper_pp)}] pp |`,
    `| Baseline OHLCV-only (10 fitur) | ${fmtPct(c.ohlcv_only_10_features.mean_net_return_pct)} | ${c.ohlcv_only_10_features.win_rate_pct.toFixed(2)}% | ${fmtPct(c.ohlcv_only_10_features.diff_rbar_minus_ohlcv_only_pp)} pp | (estimasi titik) |`,
    `| Referensi: System 1 Tanpa Filter | ${fmtPct(c.references_non_criteria.unfiltered_system1_all_oos.mean_net_return_pct)} | ${c.references_non_criteria.unfiltered_system1_all_oos.win_rate_pct.toFixed(2)}% | — | (referensi) |`,
    `| Referensi: Every-Bar Stride 15 | ${fmtPct(c.references_non_criteria.every_bar_stride15_system2_ablation.mean_net_return_pct)} | ${c.references_non_criteria.every_bar_stride15_system2_ablation.win_rate_pct.toFixed(2)}% | — | (referensi) |`,
    ``,
    `## 4. Tabel Kalibrasi 10 Desil (Seluruh Prediksi OOS H = 15)`,
    `| Desil | Jumlah | Rata-rata Skor p_meta (%) | Trade Untung Aktual (%) | Selisih Kalibrasi (pp) | Rata-rata Net Return (%) |`,
    `| --: | --: | --: | --: | --: | --: |`,
    ...p.calibration_10_deciles_all_oos.map(
      (d) =>
        `| D${d.decile} | ${d.count} | ${d.mean_p_meta_pct.toFixed(2)}% | ${d.actual_win_rate_pct.toFixed(2)}% | ${fmtPct(d.calibration_gap_pct, 2)} | ${fmtPct(d.mean_net_return_pct)} |`,
    ),
    ``,
    `## 5. Uji Stres Biaya (Bagian 10 — Tanpa Melatih Ulang Model)`,
    `| Skenario Biaya | Jumlah Trade | Rata-rata Net Return (%) | Tingkat Menang (%) |`,
    `| :-- | --: | --: | --: |`,
    ...Object.entries(st.multipliers).map(
      ([k, v]) => `| Pengali Round-Trip ${k} | ${v.trade_count} | ${fmtPct(v.mean_net_return_pct)} | ${v.win_rate_pct.toFixed(2)}% |`,
    ),
    ...Object.entries(st.latency_additions).map(
      ([k, v]) => `| Tambahan Latency ${k}/sisi | ${v.trade_count} | ${fmtPct(v.mean_net_return_pct)} | ${v.win_rate_pct.toFixed(2)}% |`,
    ),
    ``,
    `## 6. Analisis Eksploratori & Koreksi Benjamini-Hochberg (FDR 5%)`,
    `- **LONG saja (H=15):** trade=${ex.h15_long_only.trade_count}, net=${fmtPct(ex.h15_long_only.mean_net_return_pct)}, menang=${ex.h15_long_only.win_rate_pct.toFixed(2)}%`,
    `- **SHORT saja (H=15):** trade=${ex.h15_short_only.trade_count}, net=${fmtPct(ex.h15_short_only.mean_net_return_pct)}, menang=${ex.h15_short_only.win_rate_pct.toFixed(2)}%`,
    `- **Ridge Rank Correlation (H=15 OOS):** Spearman rho=\`${ex.ridge_oos_rank_correlation_H15.spearman_rho.toFixed(4)}\`, Pearson r=\`${ex.ridge_oos_rank_correlation_H15.pearson_r.toFixed(4)}\``,
    ...Object.values(ex.horizons).map(
      (eh) =>
        `- **Horizon H=${eh.horizon}:** trade=${eh.selected_trade_count}, net=${fmtPct(eh.mean_net_return_pct)} (CI95=[${fmtPct(eh.ci_lower_95_pct)}, ${fmtPct(eh.ci_upper_95_pct)}]), menang=${eh.win_rate_pct.toFixed(2)}%, fold positif=${eh.positive_fold_pct.toFixed(2)}%`,
    ),
    ``,
    `| Uji Eksploratori | p-value mentah | q-value (BH-FDR) | Signifikan (FDR <= 5%) |`,
    `| :-- | --: | --: | :--: |`,
    ...ex.benjamini_hochberg_fdr_table.map(
      (row) => `| \`${row.id}\` | ${row.p_value.toFixed(4)} | ${row.q_value.toFixed(4)} | ${row.significant ? 'YA' : 'TIDAK'} |`,
    ),
    ``,
    `## 7. Evaluasi 8 Kriteria Gerbang Keputusan DEV (Bagian 8)`,
    `| Kriteria | Status |`,
    `| :-- | :--: |`,
    ...Object.entries(g.criteria).map(([k, ok]) => `| \`${k}\` | ${ok ? 'LULUS' : 'GAGAL'} |`),
    ``,
    `**Putusan Akhir DEV:** **\`${g.verdict}\`**${g.failed_criteria.length > 0 ? ` (Gagal pada: ${g.failed_criteria.join(', ')})` : ''}`,
  ];

  return lines.join('\n') + '\n';
}

function parseCliArgs(argv) {
  let dir;
  let out;
  let workers = 2;
  let prepareOnly = false;
  let fromCache = false;
  let fresh = false;
  let cleanCheckpoints = false;
  let emitFoldProgress = true;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' || a === '--out' || a === '--workers') {
      if (i + 1 >= argv.length) throw new Error(`INVALID_CLI_ARGS: ${a} requires a value`);
      const v = argv[++i];
      if (a === '--dir') dir = v;
      else if (a === '--out') out = v;
      else if (a === '--workers') workers = Number.parseInt(v, 10);
    } else if (a.startsWith('--dir=')) dir = a.slice('--dir='.length);
    else if (a.startsWith('--out=')) out = a.slice('--out='.length);
    else if (a.startsWith('--workers=')) workers = Number.parseInt(a.slice('--workers='.length), 10);
    else if (a === '--prepare-only') prepareOnly = true;
    else if (a === '--from-cache' || a === '--resume') fromCache = true;
    else if (a === '--fresh' || a === '--no-resume') fresh = true;
    else if (a === '--clean-checkpoints') cleanCheckpoints = true;
    else if (a === '--quiet-folds') emitFoldProgress = false;
    else throw new Error(`INVALID_CLI_ARGS: unknown flag "${a}"`);
  }
  if (!dir || !out) {
    throw new Error(
      'INVALID_CLI_ARGS: Usage: --dir <dev-csv-dir> --out <external-report-dir> [--workers 2] [--prepare-only | --from-cache] [--fresh] [--clean-checkpoints]',
    );
  }
  return {
    dir,
    out,
    numWorkers: Number.isSafeInteger(workers) && workers >= 1 ? workers : 2,
    prepareOnly,
    fromCache,
    fresh,
    cleanCheckpoints,
    emitFoldProgress,
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(SCRIPT_PATH).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();

if (isMain) {
  try {
    const cli = parseCliArgs(process.argv.slice(2));
    const res = await runPrereg001Study(cli);
    if (res.prepared) {
      process.stdout.write(`PREREG_001_CACHE_READY: ${res.cacheDir}\n`);
    } else {
      process.stdout.write(res.reportMd);
    }
  } catch (err) {
    console.error(`PREREG_001_RUNNER_ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
