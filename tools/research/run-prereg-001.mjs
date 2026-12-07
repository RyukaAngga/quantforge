#!/usr/bin/env node
/**
 * QuantForge — PREREG-001 Confirmatory & Exploratory DEV Study Runner
 *
 * Implements the locked PREREG-001 v1.1 protocol on DEV market data:
 *   - Enforces clean Git working tree, PREREG-001.md SHA-256 binding, LOCKED holdout_lock.json,
 *     and external output directory outside the repository.
 *   - Memory-safe streaming feature extraction + SharedArrayBuffer 2-worker parallel fold execution
 *     (specifically tuned for 2-core / 3.8 GB RAM local hardware, zero external dependencies).
 *   - Executes all 7 Section 10 Pipeline Health Checks (identity, model-level zero-leakage,
 *     two-run determinism, coverage partition, 61-bar block label-shuffle null, planted-signal
 *     power curve +2..+40 bps x 20 seeds -> MDE, and base rates) BEFORE evaluating the Section 8
 *     PROCEED / DEV-NOT-PROCEED decision gate.
 *   - Reports all metrics in percentages (%) + 10-decile calibration table + paired 5-day UTC
 *     moving-block bootstrap CIs + BH-FDR (5%) exploratory table + append-only run_log.jsonl.
 *   - Strictly redacts all raw asset price levels from output reports and logs.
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

const REASON_TO_CODE = Object.freeze({
  MISSING_TARGET: 1,
  DATA_GAP: 2,
  INVALID_PRICE: 3,
  WARMUP: 4,
  INSUFFICIENT_HISTORY: 5,
  INVALID_FEATURE: 6,
  INCONSISTENT_VOLUME: 7,
});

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

function logStage(msg, t0) {
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  process.stderr.write(`[PREREG-001 +${sec}s | RSS ${rssMb()} MB] ${msg}\n`);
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

class WorkerPool {
  constructor(numWorkers = 2) {
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.inflight = new Map();
    this.nextTaskId = 1;

    for (let i = 0; i < numWorkers; i++) {
      const w = new Worker(WORKER_PATH);
      w.on('message', (msg) => this._onMessage(w, msg));
      w.on('error', (err) => this._onFatal(err));
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  _onMessage(worker, msg) {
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
 * Packs candidates for one direction into SharedArrayBuffer-backed structures across all horizons.
 */
function packCandidateDirectionGroup({
  candidates,
  candles,
  snapshotsByTimestamp,
  featureSet21,
  labelBuilder,
  horizons,
}) {
  const M = candidates.length;
  const P = featureSet21.active_features.length; // 21 covers all 10 of ohlcv-only-v1.0.0 too!
  const allFeatureNames = [...featureSet21.active_features];

  const candidateIds = new Array(M);
  const matchIds = new Array(M);
  const patternIds = new Array(M);

  const candleIndicesSab = new SharedArrayBuffer(M * Int32Array.BYTES_PER_ELEMENT);
  const timestampsSab = new SharedArrayBuffer(M * Float64Array.BYTES_PER_ELEMENT);
  const flatFeaturesSab = new SharedArrayBuffer(M * P * Float64Array.BYTES_PER_ELEMENT);
  const featValidSab = new SharedArrayBuffer(M);
  const featInvalidCodeSab = new SharedArrayBuffer(M);

  const candleIndices = new Int32Array(candleIndicesSab);
  const timestamps = new Float64Array(timestampsSab);
  const flatFeatures = new Float64Array(flatFeaturesSab);
  const featValid = new Uint8Array(featValidSab);
  const featInvalidCode = new Uint8Array(featInvalidCodeSab);

  // Per-horizon label buffers + non-shared execution return arrays
  const byHorizon = {};
  for (const H of horizons) {
    const binSab = new SharedArrayBuffer(M * Float64Array.BYTES_PER_ELEMENT);
    const contSab = new SharedArrayBuffer(M * Float64Array.BYTES_PER_ELEMENT);
    const lValSab = new SharedArrayBuffer(M);
    const lCodeSab = new SharedArrayBuffer(M);
    byHorizon[H] = {
      binSab,
      contSab,
      lValSab,
      lCodeSab,
      binView: new Float64Array(binSab),
      contView: new Float64Array(contSab),
      lValView: new Uint8Array(lValSab),
      lCodeView: new Uint8Array(lCodeSab),
      netReturns: new Float64Array(M), // NaN when invalid
      entryPrices: new Float64Array(M), // kept ONLY in RAM for cost stress re-eval, never serialized!
      exitPrices: new Float64Array(M),
    };
  }

  for (let i = 0; i < M; i++) {
    const cand = candidates[i];
    candidateIds[i] = cand.candidate_id;
    matchIds[i] = cand.match_id;
    patternIds[i] = cand.pattern_id;
    candleIndices[i] = cand.candidate_candle_index;
    timestamps[i] = cand.candidate_timestamp_us;

    const snap = snapshotsByTimestamp.get(cand.candidate_timestamp_us);
    if (!snap) {
      throw new Error(`MISSING_FEATURE_SNAPSHOT: timestamp=${cand.candidate_timestamp_us}`);
    }
    const ext = extractStrictActiveFeatures(cand, snap, featureSet21, true);
    featValid[i] = ext.is_valid ? 1 : 0;
    featInvalidCode[i] = ext.invalid_reason ? (REASON_TO_CODE[ext.invalid_reason] ?? 6) : 0;
    const baseOff = i * P;
    for (let j = 0; j < P; j++) {
      flatFeatures[baseOff + j] = ext.features[allFeatureNames[j]];
    }

    for (const H of horizons) {
      const hObj = byHorizon[H];
      const lbl = labelBuilder.buildLabel(cand, H, candles);
      if (lbl.is_valid && lbl.binary_meta_label !== null && lbl.continuous_target !== null && lbl.net_return !== null) {
        hObj.binView[i] = lbl.binary_meta_label;
        hObj.contView[i] = lbl.continuous_target;
        hObj.lValView[i] = 1;
        hObj.lCodeView[i] = 0;
        hObj.netReturns[i] = lbl.net_return;
        const cIdx = cand.candidate_candle_index;
        hObj.entryPrices[i] = Number.parseFloat(candles[cIdx + 1].open);
        hObj.exitPrices[i] = Number.parseFloat(candles[cIdx + 1 + H].open);
      } else {
        hObj.binView[i] = Number.NaN;
        hObj.contView[i] = Number.NaN;
        hObj.lValView[i] = 0;
        hObj.lCodeView[i] = lbl.exclusion_reason ? (REASON_TO_CODE[lbl.exclusion_reason] ?? 1) : 1;
        hObj.netReturns[i] = Number.NaN;
        hObj.entryPrices[i] = Number.NaN;
        hObj.exitPrices[i] = Number.NaN;
      }
    }
  }

  return {
    count: M,
    instrument: candidates[0]?.instrument ?? 'BTC/USDT',
    interval: candidates[0]?.interval ?? '1m',
    allFeatureNames,
    candidateIds,
    matchIds,
    patternIds,
    candleIndicesSab,
    timestampsSab,
    flatFeaturesSab,
    featValidSab,
    featInvalidCodeSab,
    candleIndices,
    timestamps,
    featValid,
    byHorizon,
  };
}

function buildBlockShuffledLabelBuffers(longPack, shortPack, horizon, blockSize, seed) {
  // Pair LONG[i] and SHORT[i] (which share match_id at index i) and permute contiguous blocks of `blockSize` matches
  const M = longPack.count;
  const lH = longPack.byHorizon[horizon];
  const sH = shortPack.byHorizon[horizon];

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

  const permutedIndices = [];
  for (const b of blockOrder) {
    const start = b * blockSize;
    const end = Math.min(validIndices.length, start + blockSize);
    for (let k = start; k < end; k++) permutedIndices.push(validIndices[k]);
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
    return { binSab, contSab, lValSab: hObj.lValSab, lCodeSab: hObj.lCodeSab, netReturns: shufNet };
  };

  return {
    LONG: cloneWithPerm(lH),
    SHORT: cloneWithPerm(sH),
  };
}

function spearmanAndPearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return { pearson: 0, spearman: 0 };

  const pearson = (a, b) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let num = 0, da2 = 0, db2 = 0;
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
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erfc = poly * Math.exp(-x * x);
  return Math.max(0, Math.min(1, erfc));
}

function bootstrapTwoSidedPValueFromTrades({ trades, oosStartUs, oosEndUs, blockDays, replicates, seed }) {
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
    let sr = 0, sc = 0, filled = 0;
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

  // Center baseline trades so H0 has exact mean 0 while preserving exact per-trade volatility & day clustering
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
        const d = Math.max(0, Math.min(totalDays - 1, Math.floor(t.timestamp_us / UTC_DAY_US) - firstDay));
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

function buildCandidateMetaMap(longPack, shortPack, horizon, overrideNetReturns) {
  const map = new Map();
  const addPack = (pack, netArr) => {
    const hObj = pack.byHorizon[horizon];
    for (let i = 0; i < pack.count; i++) {
      const nr = netArr[i];
      map.set(pack.candidateIds[i], {
        match_id: pack.matchIds[i],
        candle_index: pack.candleIndices[i],
        net_return: Number.isNaN(nr) ? null : nr,
      });
    }
  };
  addPack(longPack, overrideNetReturns ? overrideNetReturns.LONG : longPack.byHorizon[horizon].netReturns);
  addPack(shortPack, overrideNetReturns ? overrideNetReturns.SHORT : shortPack.byHorizon[horizon].netReturns);
  return map;
}

export async function runPrereg001Study(options) {
  const t0 = performance.now();
  let peakRssBytes = process.memoryUsage().rss;
  const rssTimer = setInterval(() => {
    const cur = process.memoryUsage().rss;
    if (cur > peakRssBytes) peakRssBytes = cur;
  }, 100);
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
    } = options;

    const cfg = { ...PREREG_001_DEFAULTS, ...studyOverrides };

    // 1. Validate paths, Git working tree hygiene, PREREG-001 hash, & LOCKED holdout seal
    const { resolvedDir, resolvedOut } = validateIntakePaths({ dir, out, repoRoot });
    validateDirectoryEntries(resolvedDir);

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

    // 2. Stream DEV CSVs with hold-out seal active
    logStage(`Loading DEV CSV directory "${resolvedDir}"...`, t0);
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
    intake.candles.length = 0; // release outer array

    const N = analysisCandles.length;
    if (N <= cfg.min_train_candles + cfg.max_horizon + 10) {
      throw new Error(`INSUFFICIENT_ANALYSIS_BARS: N=${N}`);
    }

    const devPartitionIdentity = computePartitionDatasetIdentity({
      dataset_identity_raw: intake.manifest.dataset_identity_raw,
      partition: 'DEV',
      start_time_us_inclusive: analysisCandles[0].start_time,
      end_time_us_exclusive: devEndUs,
      excluded_holdout_sha256: createHash('sha256')
        .update(lock.holdout_files.map((f) => `${f.filename}:${f.sha256_raw}`).join('\n'))
        .digest('hex'),
    });

    // 3. System 1 Pattern matching + EveryBar stride=H candidates
    logStage(`Running System 1 PatternEngine & EveryBar stride=${cfg.primary_horizon} on ${N} analysis bars (${embargoBars} embargo bars held out)...`, t0);
    const peConfig = new PatternEngineConfig();
    const pe = new PatternEngine(peConfig);
    const matches = pe.processBatch(analysisCandles);

    const candBuilder = new MetaLabelCandidateBuilder();
    const longPatternCands = new Array(matches.length);
    const shortPatternCands = new Array(matches.length);
    const neededIndices = new Set();

    for (let i = 0; i < matches.length; i++) {
      const [lc, sc] = candBuilder.buildCandidates(matches[i]);
      longPatternCands[i] = lc;
      shortPatternCands[i] = sc;
      neededIndices.add(lc.candidate_candle_index);
    }

    const ebBuilder = new EveryBarCandidateBuilder();
    const ebAll = ebBuilder.buildCandidatesWithStride(analysisCandles, { stride: cfg.primary_horizon });
    const longEbCands = [];
    const shortEbCands = [];
    for (const c of ebAll) {
      neededIndices.add(c.candidate_candle_index);
      if (c.direction === 'LONG') longEbCands.push(c);
      else shortEbCands.push(c);
    }

    // 4. Streaming feature extraction (retains ONLY neededIndices -> saves >1.1 GB RAM!)
    logStage(`Streaming past-only features across ${N} bars (retaining ${neededIndices.size} candidate snapshots)...`, t0);
    const { snapshotsByTimestamp, featureConfigHash } = extractCandidateFeatureSnapshots(
      analysisCandles,
      neededIndices,
      featureEngineOptions,
    );

    // 5. Model-level zero-leakage health check (#2) directly on a real fold-0 prefix BEFORE releasing candles
    //    Isolated inside a block scope so prefix/mutated arrays & snapshots (~200 MB) are eligible for immediate GC.
    logStage('Running Health Check #2 (model-level future-mutation zero-leakage invariance)...', t0);
    const seConfig = new StatisticalEngineConfig();
    let leakageComparedPredictions = 0;
    let leakageCheckPassed = false;
    {
      const se = new StatisticalEngine(seConfig);
      const leakPrefixLen = Math.min(
        N,
        cfg.min_train_candles + cfg.max_horizon + 1 + cfg.val_window_candles + cfg.primary_horizon + 5,
      );
      const prefixCandles = analysisCandles.slice(0, leakPrefixLen);
      const prefixMatches = matches.filter((m) => m.match_end_index < leakPrefixLen);
      const val0Start = cfg.min_train_candles + cfg.max_horizon + 1;
      // Mutate strictly AFTER the first half of validation window 0: training weights (labels end
      // before val0Start) and predictions for candidates before mutStart must be bit-identical.
      const mutStart = Math.min(leakPrefixLen - 1, val0Start + Math.floor(cfg.val_window_candles / 2));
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
      const dsOrigLeak = se.generateDataset(prefixMatches, prefixCandles, snapshotsByTimestamp, [cfg.primary_horizon], {
        feature_set_version: CANDLE_OHLCV_STATS_V1,
      });
      const dsMutLeak = se.generateDataset(prefixMatches, mutatedCandles, mutSnaps, [cfg.primary_horizon], {
        feature_set_version: CANDLE_OHLCV_STATS_V1,
      });
      const wfLeakOrig = se.runExpandingWalkForward({
        samples: dsOrigLeak,
        candles: prefixCandles,
        direction: 'LONG',
        horizon: cfg.primary_horizon,
        dataset_identity: devPartitionIdentity,
        feature_set_version: CANDLE_OHLCV_STATS_V1,
        walkForwardConfig: {
          min_train_candles: cfg.min_train_candles,
          val_window_candles: cfg.val_window_candles,
          max_horizon: cfg.max_horizon,
          min_train_samples: Math.min(cfg.min_train_samples, 50),
        },
      });
      const wfLeakMut = se.runExpandingWalkForward({
        samples: dsMutLeak,
        candles: mutatedCandles,
        direction: 'LONG',
        horizon: cfg.primary_horizon,
        dataset_identity: devPartitionIdentity,
        feature_set_version: CANDLE_OHLCV_STATS_V1,
        walkForwardConfig: {
          min_train_candles: cfg.min_train_candles,
          val_window_candles: cfg.val_window_candles,
          max_horizon: cfg.max_horizon,
          min_train_samples: Math.min(cfg.min_train_samples, 50),
        },
      });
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
        // Every validation prediction for candidates strictly before the mutation point must be bit-identical
        const mutPredById = new Map(wfLeakMut.logistic_predictions.map((p) => [p.candidate_id, p.p_meta]));
        for (const p of wfLeakOrig.logistic_predictions) {
          if (p.timestamp_us >= mutCutoffTs) continue;
          leakageComparedPredictions++;
          if (!mutPredById.has(p.candidate_id) || !Object.is(p.p_meta, mutPredById.get(p.candidate_id))) {
            leakageCheckPassed = false;
          }
        }
        if (leakageComparedPredictions === 0) leakageCheckPassed = false; // anti-vacuous guard
      }
      mutSnaps.clear();
    }
    if (typeof globalThis.gc === 'function') globalThis.gc();

    // 6. Pack compact SharedArrayBuffer structures & FREE 800 MB of candle/snapshot JS objects!
    logStage('Packing SharedArrayBuffers across horizons {1, 5, 15, 60} and freeing raw candle objects...', t0);
    const eventTimesSab = new SharedArrayBuffer(N * Float64Array.BYTES_PER_ELEMENT);
    const eventTimesUs = new Float64Array(eventTimesSab);
    for (let i = 0; i < N; i++) eventTimesUs[i] = analysisCandles[i].timestamps.event_time;

    const firstAnalysisStartUtc = formatEpochUsUtc(analysisCandles[0].start_time);
    const lastAnalysisEndUtc = formatEpochUsUtc(analysisCandles[N - 1].end_time);

    const fSet21 = resolveFeatureSet(CANDLE_OHLCV_STATS_V1);
    const costModel = new ResearchCostModel(seConfig.cost);
    const labelBuilder = new MetaLabelBuilder(costModel, {
      label_mode: seConfig.label_mode,
      interval_us: seConfig.interval_us,
    });

    const longPack = packCandidateDirectionGroup({
      candidates: longPatternCands,
      candles: analysisCandles,
      snapshotsByTimestamp,
      featureSet21: fSet21,
      labelBuilder,
      horizons: cfg.all_horizons,
    });
    const shortPack = packCandidateDirectionGroup({
      candidates: shortPatternCands,
      candles: analysisCandles,
      snapshotsByTimestamp,
      featureSet21: fSet21,
      labelBuilder,
      horizons: cfg.all_horizons,
    });
    const longEbPack = packCandidateDirectionGroup({
      candidates: longEbCands,
      candles: analysisCandles,
      snapshotsByTimestamp,
      featureSet21: fSet21,
      labelBuilder,
      horizons: [cfg.primary_horizon],
    });
    const shortEbPack = packCandidateDirectionGroup({
      candidates: shortEbCands,
      candles: analysisCandles,
      snapshotsByTimestamp,
      featureSet21: fSet21,
      labelBuilder,
      horizons: [cfg.primary_horizon],
    });

    // Release large JS heap structures before spawning workers!
    analysisCandles.length = 0;
    matches.length = 0;
    longPatternCands.length = 0;
    shortPatternCands.length = 0;
    ebAll.length = 0;
    longEbCands.length = 0;
    shortEbCands.length = 0;
    snapshotsByTimestamp.clear();
    if (typeof globalThis.gc === 'function') globalThis.gc();

    // Compute Section 10 Health Check #7: Base rates M = 1 per horizon & direction
    const baseRates = {};
    const severeImbalanceFlags = [];
    for (const H of cfg.all_horizons) {
      baseRates[`H${H}`] = {};
      for (const [dir, pack] of [['LONG', longPack], ['SHORT', shortPack]]) {
        const hObj = pack.byHorizon[H];
        let validCnt = 0;
        let posCnt = 0;
        for (let i = 0; i < pack.count; i++) {
          if (pack.featValid[i] === 1 && hObj.lValView[i] === 1) {
            validCnt++;
            if (hObj.binView[i] === 1) posCnt++;
          }
        }
        const rate = validCnt > 0 ? posCnt / validCnt : 0;
        const severe = validCnt > 0 && (rate < 0.05 || rate > 0.95);
        if (severe) severeImbalanceFlags.push(`H${H}_${dir}`);
        baseRates[`H${H}`][dir] = {
          valid_samples: validCnt,
          positive_count: posCnt,
          base_rate: rate,
          base_rate_pct: rate * 100,
          severe_class_imbalance: severe,
        };
      }
    }

    const wfConfig = {
      min_train_candles: cfg.min_train_candles,
      val_window_candles: cfg.val_window_candles,
      max_horizon: cfg.max_horizon,
      min_train_samples: cfg.min_train_samples,
      label_mode: seConfig.label_mode,
    };

    const firstValCandleIdx = cfg.min_train_candles + cfg.max_horizon + 1;
    const numScheduledFolds = Math.floor((N - firstValCandleIdx) / cfg.val_window_candles);
    const lastValCandleIdx = firstValCandleIdx + numScheduledFolds * cfg.val_window_candles - 1;
    const oosStartUs = eventTimesUs[firstValCandleIdx];
    const oosEndUs = eventTimesUs[lastValCandleIdx];

    const pool = new WorkerPool(numWorkers);
    const makeJobPayload = (pack, direction, horizon, featureSetVersion, customLabels, plantedOpts) => {
      const hObj = customLabels ?? pack.byHorizon[horizon];
      return {
        totalCandles: N,
        eventTimesSab,
        allFeatureNames: pack.allFeatureNames,
        featureSetVersion,
        direction,
        horizon,
        datasetIdentity: devPartitionIdentity,
        walkForwardConfig: wfConfig,
        candidateIds: pack.candidateIds,
        matchIds: pack.matchIds,
        patternIds: pack.patternIds,
        instrument: pack.instrument,
        interval: pack.interval,
        candleIndicesSab: pack.candleIndicesSab,
        timestampsSab: pack.timestampsSab,
        flatFeaturesSab: pack.flatFeaturesSab,
        featValidSab: pack.featValidSab,
        featInvalidCodeSab: pack.featInvalidCodeSab,
        binLabelsSab: hObj.binSab,
        contTargetsSab: hObj.contSab,
        labelValidSab: hObj.lValSab,
        labelExclCodeSab: hObj.lCodeSab,
        ...plantedOpts,
      };
    };

    const runPair = async (lPack, sPack, horizon, featureSetVersion, customLabels, plantedOpts) => {
      const [longRes, shortRes] = await Promise.all([
        pool.runTask(makeJobPayload(lPack, 'LONG', horizon, featureSetVersion, customLabels?.LONG, plantedOpts)),
        pool.runTask(makeJobPayload(sPack, 'SHORT', horizon, featureSetVersion, customLabels?.SHORT, plantedOpts)),
      ]);
      return { longRes, shortRes };
    };

    try {
      // 7. Primary Confirmatory Run #1 (H = 15, 21 features)
      logStage(`Running Primary Walk-Forward #1 (H=${cfg.primary_horizon}, ${CANDLE_OHLCV_STATS_V1}) on ${numWorkers} workers...`, t0);
      const primaryRun1 = await runPair(longPack, shortPack, cfg.primary_horizon, CANDLE_OHLCV_STATS_V1);

      // 8. Determinism Rerun (#3): exact second run of primary H = 15 (scoped for immediate GC)
      logStage('Running Health Check #3 (second identical run determinism verification)...', t0);
      let determinismPassed = false;
      {
        const primaryRun2 = await runPair(longPack, shortPack, cfg.primary_horizon, CANDLE_OHLCV_STATS_V1);
        determinismPassed =
          primaryRun1.longRes.fold_manifest_hash === primaryRun2.longRes.fold_manifest_hash &&
          primaryRun1.shortRes.fold_manifest_hash === primaryRun2.shortRes.fold_manifest_hash &&
          primaryRun1.longRes.predictions_sha256 === primaryRun2.longRes.predictions_sha256 &&
          primaryRun1.shortRes.predictions_sha256 === primaryRun2.shortRes.predictions_sha256;
      }
      if (typeof globalThis.gc === 'function') globalThis.gc();

      // Coverage partition check (#4)
      const coveragePassed =
        primaryRun1.longRes.coverage_partition_valid === true &&
        primaryRun1.shortRes.coverage_partition_valid === true;

      // Primary causal selection
      const primaryMetaMap = buildCandidateMetaMap(longPack, shortPack, cfg.primary_horizon);
      const primarySelection = selectCausalTrades({
        horizon: cfg.primary_horizon,
        quantile: 0.9,
        minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
        foldThresholds: {
          LONG: new Map(primaryRun1.longRes.fold_thresholds),
          SHORT: new Map(primaryRun1.shortRes.fold_thresholds),
        },
        longPredictions: primaryRun1.longRes.logistic_predictions,
        shortPredictions: primaryRun1.shortRes.logistic_predictions,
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

      // Success rate (precision after cost) 5-day UTC block bootstrap CI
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

      // 9. Health Check #5: Block Label-Shuffle Null (block = 61 >= 61) on real features
      logStage(`Running Health Check #5 (block=${cfg.label_shuffle_block_size} label-shuffle null on real features)...`, t0);
      const shuffledBuffers = buildBlockShuffledLabelBuffers(
        longPack,
        shortPack,
        cfg.primary_horizon,
        cfg.label_shuffle_block_size,
        42,
      );
      const nullRun = await runPair(
        longPack,
        shortPack,
        cfg.primary_horizon,
        CANDLE_OHLCV_STATS_V1,
        shuffledBuffers,
      );
      const nullMetaMap = buildCandidateMetaMap(longPack, shortPack, cfg.primary_horizon, {
        LONG: shuffledBuffers.LONG.netReturns,
        SHORT: shuffledBuffers.SHORT.netReturns,
      });
      const nullSelection = selectCausalTrades({
        horizon: cfg.primary_horizon,
        quantile: 0.9,
        minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
        foldThresholds: {
          LONG: new Map(nullRun.longRes.fold_thresholds),
          SHORT: new Map(nullRun.shortRes.fold_thresholds),
        },
        longPredictions: nullRun.longRes.logistic_predictions,
        shortPredictions: nullRun.shortRes.logistic_predictions,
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
      // Null passes iff shuffled labels do NOT trigger a false positive edge (95% CI lower bound <= 0)
      const labelShuffleNullPassed = nullBoot.ci_lower_95 <= 0;

      // 10. Health Check #6: Planted Signal Power Curve (+2, +5, +10, +20, +40 bps x 20 seeds -> MDE) + end-to-end +40 bps model refit check
      logStage('Running Health Check #6 (planted-signal MDE power curve +2..+40 bps x 20 seeds + end-to-end +40 bps model refit)...', t0);
      const mdePower = evaluateEmpiricalVolatilityMde({
        selectedTrades: primarySelection.selected_trades,
        oosStartUs,
        oosEndUs,
        bpsLevels: cfg.planted_bps_levels,
        seedsPerLevel: cfg.planted_seeds_per_level,
        blockDays: cfg.bootstrap_block_days,
        bootstrapReplicates: Math.min(2_000, cfg.bootstrap_replicates),
      });

      const logRetColIdx = longPack.allFeatureNames.indexOf('log_return');
      logStage('Queuing +40 bps planted-signal model refit alongside Mandatory Comparator #3 (ohlcv-only-v1.0.0) across workers...', t0);
      const [plantedRefit, ohlcvLongRes, ohlcvShortRes] = await Promise.all([
        pool.runTask(
          makeJobPayload(longPack, 'LONG', cfg.primary_horizon, CANDLE_OHLCV_STATS_V1, undefined, {
            plantedFeatureColIdx: logRetColIdx,
            plantedDelta: 0.0040, // +40 bps
            plantedRoundTripCostApprox: 0.0012,
          }),
        ),
        pool.runTask(makeJobPayload(longPack, 'LONG', cfg.primary_horizon, OHLCV_ONLY_V1)),
        pool.runTask(makeJobPayload(shortPack, 'SHORT', cfg.primary_horizon, OHLCV_ONLY_V1)),
      ]);
      const plantedModelCheckPassed =
        plantedRefit.classification_metrics.roc_auc !== null &&
        plantedRefit.classification_metrics.roc_auc > 0.55;

      const allHealthChecksPassed =
        identityMatches &&
        leakageCheckPassed &&
        determinismPassed &&
        coveragePassed &&
        labelShuffleNullPassed &&
        plantedModelCheckPassed;

      const ohlcvOnlySelection = selectCausalTrades({
        horizon: cfg.primary_horizon,
        quantile: 0.9,
        minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
        foldThresholds: {
          LONG: new Map(ohlcvLongRes.fold_thresholds),
          SHORT: new Map(ohlcvShortRes.fold_thresholds),
        },
        longPredictions: ohlcvLongRes.logistic_predictions,
        shortPredictions: ohlcvShortRes.logistic_predictions,
        candidateMeta: primaryMetaMap,
      });

      // Random Selection Comparator (100 seeds)
      logStage('Evaluating Random Selection (100 seeds) & Random Direction (100 seeds) comparators + paired 5-day UTC block bootstraps...', t0);
      const longPoolByFold = new Map();
      for (const p of primaryRun1.longRes.logistic_predictions) {
        const meta = primaryMetaMap.get(p.candidate_id);
        if (!meta || meta.net_return === null) continue;
        let arr = longPoolByFold.get(p.fold_index);
        if (!arr) { arr = []; longPoolByFold.set(p.fold_index, arr); }
        arr.push({ match_id: meta.match_id, timestamp_us: p.timestamp_us, net_return: meta.net_return });
      }
      const shortPoolByFold = new Map();
      for (const p of primaryRun1.shortRes.logistic_predictions) {
        const meta = primaryMetaMap.get(p.candidate_id);
        if (!meta || meta.net_return === null) continue;
        let arr = shortPoolByFold.get(p.fold_index);
        if (!arr) { arr = []; shortPoolByFold.set(p.fold_index, arr); }
        arr.push({ match_id: meta.match_id, timestamp_us: p.timestamp_us, net_return: meta.net_return });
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
          long_net_return: longPack.byHorizon[cfg.primary_horizon].netReturns[mIdx],
          short_net_return: shortPack.byHorizon[cfg.primary_horizon].netReturns[mIdx],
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

      // Unfiltered System 1 OOS reference
      let unfiltSum = 0, unfiltCnt = 0, unfiltWins = 0;
      for (const [, poolArr] of longPoolByFold) {
        for (const x of poolArr) { unfiltSum += x.net_return; unfiltCnt++; if (x.net_return > 0) unfiltWins++; }
      }
      for (const [, poolArr] of shortPoolByFold) {
        for (const x of poolArr) { unfiltSum += x.net_return; unfiltCnt++; if (x.net_return > 0) unfiltWins++; }
      }

      // Every-bar stride=15 System 1 ablation reference
      logStage(`Running Reference Ablation (EveryBar stride=${cfg.primary_horizon}, System 2 without System 1)...`, t0);
      const ebRun = await runPair(longEbPack, shortEbPack, cfg.primary_horizon, CANDLE_OHLCV_STATS_V1);
      const ebMetaMap = buildCandidateMetaMap(longEbPack, shortEbPack, cfg.primary_horizon);
      const ebSelection = selectCausalTrades({
        horizon: cfg.primary_horizon,
        quantile: 0.9,
        minTradesPerFoldForConsistency: Math.min(10, cfg.min_trades_per_fold_consistency),
        foldThresholds: {
          LONG: new Map(ebRun.longRes.fold_thresholds),
          SHORT: new Map(ebRun.shortRes.fold_thresholds),
        },
        longPredictions: ebRun.longRes.logistic_predictions,
        shortPredictions: ebRun.shortRes.logistic_predictions,
        candidateMeta: ebMetaMap,
      });

      // 12. Cost Stress Grid (Section 10 — without retraining, prices never exported!)
      const candIdxLookupLong = new Map(longPack.candidateIds.map((id, i) => [id, i]));
      const candIdxLookupShort = new Map(shortPack.candidateIds.map((id, i) => [id, i]));
      const stressInputs = primarySelection.selected_trades.map((t) => {
        if (t.direction === 'LONG') {
          const idx = candIdxLookupLong.get(t.candidate_id);
          return {
            direction: 'LONG',
            base_entry_price: longPack.byHorizon[cfg.primary_horizon].entryPrices[idx],
            base_exit_price: longPack.byHorizon[cfg.primary_horizon].exitPrices[idx],
          };
        }
        const idx = candIdxLookupShort.get(t.candidate_id);
        return {
          direction: 'SHORT',
          base_entry_price: shortPack.byHorizon[cfg.primary_horizon].entryPrices[idx],
          base_exit_price: shortPack.byHorizon[cfg.primary_horizon].exitPrices[idx],
        };
      });
      const costStress = evaluateCostStressGrid(stressInputs, seConfig.cost);

      // 13. Calibration Tables (10 deciles across all labeled OOS predictions & across selected trades)
      const allOosObs = [];
      for (const p of primaryRun1.longRes.logistic_predictions) {
        const meta = primaryMetaMap.get(p.candidate_id);
        if (meta && meta.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: meta.net_return });
      }
      for (const p of primaryRun1.shortRes.logistic_predictions) {
        const meta = primaryMetaMap.get(p.candidate_id);
        if (meta && meta.net_return !== null) allOosObs.push({ p_meta: p.p_meta, net_return: meta.net_return });
      }
      const oosDecileCalibration = buildDecileCalibrationTable(allOosObs, 10);
      const selectedDecileCalibration = buildDecileCalibrationTable(
        primarySelection.selected_trades.map((t) => ({ p_meta: t.p_meta, net_return: t.net_return })),
        10,
      );

      // 14. Exploratory Family (Section 11): H in {1, 5, 60}, separate LONG/SHORT H=15, EveryBar ablation, Ridge rank correlation + BH-FDR 5%
      const exploratoryHorizons = {};
      const exploratoryTests = [];

      for (const expH of cfg.exploratory_horizons) {
        logStage(`Running Exploratory Horizon H=${expH} (${CANDLE_OHLCV_STATS_V1})...`, t0);
        const hRun = await runPair(longPack, shortPack, expH, CANDLE_OHLCV_STATS_V1);
        const hMeta = buildCandidateMetaMap(longPack, shortPack, expH);
        const hSel = selectCausalTrades({
          horizon: expH,
          quantile: 0.9,
          minTradesPerFoldForConsistency: cfg.min_trades_per_fold_consistency,
          foldThresholds: {
            LONG: new Map(hRun.longRes.fold_thresholds),
            SHORT: new Map(hRun.shortRes.fold_thresholds),
          },
          longPredictions: hRun.longRes.logistic_predictions,
          shortPredictions: hRun.shortRes.logistic_predictions,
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
        exploratoryTests.push({ id: `horizon_H${expH}_rbar_sel`, p_value: pVal });
        exploratoryHorizons[`H${expH}`] = {
          horizon: expH,
          selected_trade_count: hSel.selected_trades.length,
          mean_net_return_pct: hSel.mean_net_return * 100,
          ci_lower_95_pct: hBoot.ci_lower_95 * 100,
          ci_upper_95_pct: hBoot.ci_upper_95 * 100,
          win_rate_pct: hSel.win_rate * 100,
          positive_fold_pct: hSel.fold_consistency.positive_fold_percent,
          p_value_raw: pVal,
        };
      }

      // Separate LONG and SHORT at H=15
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
      const pEveryBar = bootstrapTwoSidedPValueFromTrades({
        trades: ebSelection.selected_trades,
        oosStartUs,
        oosEndUs,
        blockDays: cfg.bootstrap_block_days,
        replicates: Math.min(2_000, cfg.bootstrap_replicates),
        seed: cfg.bootstrap_seed,
      });

      // Ridge rank correlation on H=15 labeled OOS predictions
      const ridgePredVals = [];
      const ridgeActVals = [];
      for (const rp of primaryRun1.longRes.ridge_predictions) {
        if (rp.actual_return !== null) { ridgePredVals.push(rp.predicted_return); ridgeActVals.push(rp.actual_return); }
      }
      for (const rp of primaryRun1.shortRes.ridge_predictions) {
        if (rp.actual_return !== null) { ridgePredVals.push(rp.predicted_return); ridgeActVals.push(rp.actual_return); }
      }
      const ridgeCorr = spearmanAndPearson(ridgePredVals, ridgeActVals);
      const nEffRidge = Math.max(4, ridgePredVals.length / cfg.primary_horizon);
      const zRidge = ridgeCorr.spearman * Math.sqrt(nEffRidge - 1);
      const pRidge = normalTwoSidedPValue(zRidge);

      exploratoryTests.push(
        { id: 'H15_LONG_only_rbar_sel', p_value: pLongOnly },
        { id: 'H15_SHORT_only_rbar_sel', p_value: pShortOnly },
        { id: 'H15_every_bar_stride15_ablation', p_value: pEveryBar },
        { id: 'H15_ridge_oos_spearman_rank_corr', p_value: pRidge },
      );
      const bhFdrResults = benjaminiHochbergFdr(exploratoryTests, 0.05);

      // 15. Section 8 DEV Decision Gate (PROCEED vs DEV-NOT-PROCEED)
      const diffVsOhlcvOnly = primarySelection.mean_net_return - ohlcvOnlySelection.mean_net_return;
      const decisionGate = evaluateDevDecisionGate({
        rbar_sel: primarySelection.mean_net_return,
        rbar_ci_lower_95: primaryBoot.ci_lower_95,
        diff_vs_random_sel: diffVsRandSelBoot.point_diff,
        diff_vs_random_sel_ci_lower_95: diffVsRandSelBoot.ci_lower_95,
        diff_vs_random_dir: diffVsRandDirBoot.point_diff,
        diff_vs_random_dir_ci_lower_95: diffVsRandDirBoot.ci_lower_95,
        diff_vs_ohlcv_only: diffVsOhlcvOnly,
        positive_fold_fraction: primarySelection.fold_consistency.positive_fold_fraction,
        rbar_cost_1_5x: costStress.multipliers['1.5x'].mean_net_return,
        selected_trade_count: primarySelection.selected_trades.length,
        all_health_checks_passed: allHealthChecksPassed,
      });

      const wallTimeMs = performance.now() - t0;
      const finalRss = process.memoryUsage().rss;
      if (finalRss > peakRssBytes) peakRssBytes = finalRss;
      const peakSampledRssMb = peakRssBytes / 1048576;
      const osMaxRssMb = process.resourceUsage().maxRSS / 1024;

      // Descriptive accuracy at 0.50 & combined ROC-AUC (%)
      const combTp = primaryRun1.longRes.classification_metrics.tp + primaryRun1.shortRes.classification_metrics.tp;
      const combTn = primaryRun1.longRes.classification_metrics.tn + primaryRun1.shortRes.classification_metrics.tn;
      const combN =
        primaryRun1.longRes.classification_metrics.sample_count +
        primaryRun1.shortRes.classification_metrics.sample_count;
      const combAccuracyPct = combN > 0 ? ((combTp + combTn) / combN) * 100 : 0;
      const combBaseWinPct = combN > 0
        ? ((combTp + primaryRun1.longRes.classification_metrics.fn + primaryRun1.shortRes.classification_metrics.fn) / combN) * 100
        : 0;
      const combMajorityClassPct = Math.max(combBaseWinPct, 100 - combBaseWinPct);

      // Append-only run_log.jsonl (Section 11)
      fs.mkdirSync(resolvedOut, { recursive: true });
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
        dataset_identity_raw: intake.manifest.dataset_identity_raw,
        dataset_partition_identity: devPartitionIdentity,
        pattern_engine_config_hash: peConfig.configHash,
        feature_engine_config_hash: featureConfigHash,
        engine_config_hash: seConfig.configHash,
        fold_manifest_hash_long: primaryRun1.longRes.fold_manifest_hash,
        fold_manifest_hash_short: primaryRun1.shortRes.fold_manifest_hash,
        predictions_sha256_long: primaryRun1.longRes.predictions_sha256,
        predictions_sha256_short: primaryRun1.shortRes.predictions_sha256,
        seed: cfg.bootstrap_seed,
        primary_horizon: cfg.primary_horizon,
        selected_trades: primarySelection.selected_trades.length,
        rbar_sel_pct: primarySelection.mean_net_return * 100,
        rbar_ci95_pct: [primaryBoot.ci_lower_95 * 100, primaryBoot.ci_upper_95 * 100],
        win_rate_pct: primarySelection.win_rate * 100,
        verdict: decisionGate.verdict,
      };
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
          instrument: intake.manifest.instrument,
          interval: intake.manifest.interval,
          dataset_identity_raw: intake.manifest.dataset_identity_raw,
          dev_partition_identity: devPartitionIdentity,
          total_loaded_bars: N + embargoBars,
          analysis_bars: N,
          embargo_bars_held_out: embargoBars,
          analysis_range_utc: `${firstAnalysisStartUtc} -> ${lastAnalysisEndUtc}`,
          oos_fold_count: primaryRun1.longRes.fold_count,
          evaluated_fold_count_long: primaryRun1.longRes.evaluated_fold_count,
          evaluated_fold_count_short: primaryRun1.shortRes.evaluated_fold_count,
          oos_bars_total: primaryRun1.longRes.fold_count * cfg.val_window_candles,
        },
        lineage_hashes: {
          pattern_engine_config_hash: peConfig.configHash,
          feature_engine_config_hash: featureConfigHash,
          statistical_engine_config_hash: seConfig.configHash,
          fold_manifest_hash_long: primaryRun1.longRes.fold_manifest_hash,
          fold_manifest_hash_short: primaryRun1.shortRes.fold_manifest_hash,
          predictions_sha256_long: primaryRun1.longRes.predictions_sha256,
          predictions_sha256_short: primaryRun1.shortRes.predictions_sha256,
        },
        section_10_pipeline_health: {
          all_passed: allHealthChecksPassed,
          checks: {
            identity_matches_prereg: identityMatches,
            model_level_zero_leakage_passed: leakageCheckPassed,
            two_identical_runs_deterministic: determinismPassed,
            prediction_coverage_partition_valid: coveragePassed,
            label_shuffle_null_block61: {
              passed: labelShuffleNullPassed,
              block_size: cfg.label_shuffle_block_size,
              selected_trades: nullSelection.selected_trades.length,
              rbar_null_pct: nullSelection.mean_net_return * 100,
              ci_lower_95_pct: nullBoot.ci_lower_95 * 100,
              ci_upper_95_pct: nullBoot.ci_upper_95 * 100,
            },
            planted_signal_power_mde: {
              ...mdePower,
              end_to_end_40bps_model_refit_passed: plantedModelCheckPassed,
              end_to_end_40bps_roc_auc_pct:
                plantedRefit.classification_metrics.roc_auc !== null
                  ? plantedRefit.classification_metrics.roc_auc * 100
                  : null,
            },
            base_rates_by_horizon_direction: baseRates,
            severe_class_imbalance_flags: severeImbalanceFlags,
          },
        },
        section_6_primary_confirmatory_H15: {
          feature_set_version: CANDLE_OHLCV_STATS_V1,
          horizon_bars: cfg.primary_horizon,
          round_trip_cost_approx_pct: 0.12,
          total_candidates_per_direction: longPack.count,
          oos_evaluated_candidates_long: primaryRun1.longRes.classification_metrics.sample_count,
          oos_evaluated_candidates_short: primaryRun1.shortRes.classification_metrics.sample_count,
          pre_abstain_selected_total: primarySelection.total_pre_abstain_selected,
          abstain_conflict_matches: primarySelection.abstain_match_count,
          abstain_conflict_candidates: primarySelection.abstain_candidate_count,
          selected_trade_count: primarySelection.selected_trades.length,
          selected_long_trades: longOnlyTrades.length,
          selected_short_trades: shortOnlyTrades.length,
          selected_fraction_of_oos_candidates_pct:
            combN > 0 ? (primarySelection.total_pre_abstain_selected / combN) * 100 : 0,
          max_concurrent_positions: primarySelection.max_concurrent_positions,
          rbar_sel_pct: primarySelection.mean_net_return * 100,
          rbar_sel_ci95_lower_pct: primaryBoot.ci_lower_95 * 100,
          rbar_sel_ci95_upper_pct: primaryBoot.ci_upper_95 * 100,
          success_rate_precision_pct: primarySelection.win_rate * 100,
          success_rate_ci95_lower_pct: primaryWinBoot.ci_lower_95 * 100,
          success_rate_ci95_upper_pct: primaryWinBoot.ci_upper_95 * 100,
          oos_positive_base_rate_pct: combBaseWinPct,
          oos_majority_class_base_rate_pct: combMajorityClassPct,
          descriptive_metrics_pct: {
            accuracy_at_0_5_pct: combAccuracyPct,
            roc_auc_long_pct:
              primaryRun1.longRes.classification_metrics.roc_auc !== null
                ? primaryRun1.longRes.classification_metrics.roc_auc * 100
                : null,
            roc_auc_short_pct:
              primaryRun1.shortRes.classification_metrics.roc_auc !== null
                ? primaryRun1.shortRes.classification_metrics.roc_auc * 100
                : null,
            pr_auc_long_pct:
              primaryRun1.longRes.classification_metrics.pr_auc !== null
                ? primaryRun1.longRes.classification_metrics.pr_auc * 100
                : null,
            pr_auc_short_pct:
              primaryRun1.shortRes.classification_metrics.pr_auc !== null
                ? primaryRun1.shortRes.classification_metrics.pr_auc * 100
                : null,
          },
          fold_consistency: primarySelection.fold_consistency,
          per_fold_diagnostics: primarySelection.per_fold.map((f) => ({
            ...f,
            long_selected_pct: f.long_selected_fraction * 100,
            short_selected_pct: f.short_selected_fraction * 100,
            mean_net_return_pct: f.mean_net_return !== null ? f.mean_net_return * 100 : null,
          })),
          calibration_10_deciles_all_oos: oosDecileCalibration,
          calibration_10_deciles_selected_trades: selectedDecileCalibration,
        },
        section_7_comparators: {
          random_selection_100_seeds: {
            mean_net_return_pct: randSelResult.mean_net_return * 100,
            mean_win_rate_pct: randSelResult.mean_win_rate * 100,
            diff_rbar_minus_rand_sel_pp: diffVsRandSelBoot.point_diff * 100,
            diff_ci95_lower_pp: diffVsRandSelBoot.ci_lower_95 * 100,
            diff_ci95_upper_pp: diffVsRandSelBoot.ci_upper_95 * 100,
          },
          random_direction_100_seeds: {
            mean_net_return_pct: randDirResult.mean_net_return * 100,
            mean_win_rate_pct: randDirResult.mean_win_rate * 100,
            diff_rbar_minus_rand_dir_pp: diffVsRandDirBoot.point_diff * 100,
            diff_ci95_lower_pp: diffVsRandDirBoot.ci_lower_95 * 100,
            diff_ci95_upper_pp: diffVsRandDirBoot.ci_upper_95 * 100,
          },
          ohlcv_only_10_features: {
            feature_set_version: OHLCV_ONLY_V1,
            selected_trade_count: ohlcvOnlySelection.selected_trades.length,
            mean_net_return_pct: ohlcvOnlySelection.mean_net_return * 100,
            win_rate_pct: ohlcvOnlySelection.win_rate * 100,
            diff_rbar_minus_ohlcv_only_pp: diffVsOhlcvOnly * 100,
          },
          references_non_criteria: {
            unfiltered_system1_all_oos: {
              trade_count: unfiltCnt,
              mean_net_return_pct: unfiltCnt > 0 ? (unfiltSum / unfiltCnt) * 100 : 0,
              win_rate_pct: unfiltCnt > 0 ? (unfiltWins / unfiltCnt) * 100 : 0,
            },
            every_bar_stride15_system2_ablation: {
              selected_trade_count: ebSelection.selected_trades.length,
              mean_net_return_pct: ebSelection.mean_net_return * 100,
              win_rate_pct: ebSelection.win_rate * 100,
            },
          },
        },
        section_10_cost_stress_pct: {
          multipliers: Object.fromEntries(
            Object.entries(costStress.multipliers).map(([k, v]) => [
              k,
              {
                trade_count: v.trade_count,
                mean_net_return_pct: v.mean_net_return * 100,
                win_rate_pct: v.win_rate * 100,
              },
            ]),
          ),
          latency_additions: Object.fromEntries(
            Object.entries(costStress.latency_additions).map(([k, v]) => [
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
            trade_count: longOnlyTrades.length,
            mean_net_return_pct:
              longOnlyTrades.length > 0
                ? (longOnlyTrades.reduce((a, t) => a + t.net_return, 0) / longOnlyTrades.length) * 100
                : 0,
            win_rate_pct:
              longOnlyTrades.length > 0
                ? (longOnlyTrades.filter((t) => t.net_return > 0).length / longOnlyTrades.length) * 100
                : 0,
          },
          h15_short_only: {
            trade_count: shortOnlyTrades.length,
            mean_net_return_pct:
              shortOnlyTrades.length > 0
                ? (shortOnlyTrades.reduce((a, t) => a + t.net_return, 0) / shortOnlyTrades.length) * 100
                : 0,
            win_rate_pct:
              shortOnlyTrades.length > 0
                ? (shortOnlyTrades.filter((t) => t.net_return > 0).length / shortOnlyTrades.length) * 100
                : 0,
          },
          ridge_oos_rank_correlation_H15: {
            sample_count: ridgePredVals.length,
            spearman_rho: ridgeCorr.spearman,
            pearson_r: ridgeCorr.pearson,
            p_value_raw: pRidge,
          },
          benjamini_hochberg_fdr_table: bhFdrResults,
        },
        section_8_decision_gate: {
          verdict: decisionGate.verdict,
          criteria: decisionGate.criteria,
          failed_criteria: decisionGate.failed_criteria,
        },
        runtime: {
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
      fs.writeFileSync(reportJsonPath, JSON.stringify(reportJson, null, 2) + '\n', 'utf8');
      fs.writeFileSync(reportMdPath, reportMd, 'utf8');

      logStage(`Completed! Verdict=${decisionGate.verdict} | Report written to "${reportMdPath}"`, t0);

      return {
        reportJson,
        reportMd,
        writtenFiles: {
          reportJsonPath,
          reportMdPath,
          runLogPath,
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
    `- **Runtime:** \`${r.runtime.wall_time_sec.toFixed(1)}s\` | Peak RSS: \`${r.runtime.peak_sampled_rss_mb.toFixed(1)} MB\` (OS max: \`${r.runtime.os_max_rss_mb.toFixed(1)} MB\`)`,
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
    else throw new Error(`INVALID_CLI_ARGS: unknown flag "${a}"`);
  }
  if (!dir || !out) {
    throw new Error('INVALID_CLI_ARGS: Usage: --dir <dev-csv-dir> --out <external-report-dir> [--workers 2]');
  }
  return { dir, out, numWorkers: Number.isSafeInteger(workers) && workers >= 1 ? workers : 2 };
}

const isMain =
  process.argv[1] &&
  path.resolve(SCRIPT_PATH).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();

if (isMain) {
  try {
    const cli = parseCliArgs(process.argv.slice(2));
    const res = await runPrereg001Study(cli);
    process.stdout.write(res.reportMd);
  } catch (err) {
    console.error(`PREREG_001_RUNNER_ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
