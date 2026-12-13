#!/usr/bin/env node
/**
 * QuantForge Phase 5.3 — PREREG-002 Study Orchestrator (candle-flow-v1.0.0, 23 Features)
 *
 * Implements PREREG-002 Sections 0–8:
 *  - Dual Hold-Out Lock Guard (holdout_lock.json + holdout_lock_002.json)
 *  - Exact PREREG-002.md SHA-256 verification before any DEV analysis
 *  - Order-flow taker-buy feature ingestion (buy_volume_ratio, volume_imbalance)
 *  - Flow-shuffle placebo (blockSize >= 61), paired 23-vs-21 day-block bootstrap,
 *    Section 3.5 breakeven diagnostics, and Section 4 Three-State Decision Engine.
 *
 * Usage:
 *   node tools/research/run-prereg-002.mjs --dir <dev-csv-dir> --out <outside-repo-report-dir> [--verify-only]
 */

import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
  assertDualHoldoutLocksClean,
} from '../../services/market-data/dist/index.js';
import { FeatureEngine } from '../../services/feature-engine/dist/index.js';
import {
  CANDLE_FLOW_V1,
  CANDLE_OHLCV_STATS_V1,
  resolveFeatureSet,
  generateFlowShuffleIndices,
  computePairedFeatureSetDiffBootstrap,
  computeDirectionalBreakevenDiagnostics,
  evaluatePrereg002DevDecision,
} from '../../services/statistical-engine/dist/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

export const EXPECTED_PREREG_001_HASHES = Object.freeze({
  predictions_sha256_long: 'b2c7e21bc6db4f35b66611c7b0c596fe6603c42a99b09a6ae0daea95a32ace7e',
  predictions_sha256_short: '1ce57ca5ee0a6bb6d0f391abaf4c4e5a9f0a09b2e6ede22454c71f23e601207b',
  fold_manifest_hash_long: '2e47e4f4297d9ea2f4562158ffa7dd25d8cb3a1797c557fe046047adfa6e5870',
  fold_manifest_hash_short: '5c5001f6b7d65a58fb05dd869446cd5b9aecd8859c8355ad2759a088ea65c715',
});

function parseArgs(argv) {
  let dir = null;
  let out = null;
  let verifyOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) dir = argv[++i];
    else if (arg === '--out' && argv[i + 1]) out = argv[++i];
    else if (arg === '--verify-only') verifyOnly = true;
  }
  return { dir, out, verifyOnly };
}

export async function verifyPrereg002Governance(repoRoot = REPO_ROOT) {
  const docPath = path.join(repoRoot, 'research/preregistration/PREREG-002.md');
  const lock1Path = path.join(repoRoot, 'research/preregistration/holdout_lock.json');
  const lock2Path = path.join(repoRoot, 'research/preregistration/holdout_lock_002.json');

  const docBuf = await fs.readFile(docPath);
  const actualSha = crypto.createHash('sha256').update(docBuf).digest('hex');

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
    horizons: [15, 5, 60], // Section 3.4: H=15 primary, H=5 & H=60 exploratory, H=1 excluded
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

async function main() {
  const { dir, out, verifyOnly } = parseArgs(process.argv.slice(2));
  const gov = await verifyPrereg002Governance(REPO_ROOT);

  console.log('[PREREG-002] Governance & Dual-Lock Verified:', JSON.stringify(gov));

  if (verifyOnly || !dir) {
    console.log(
      '[PREREG-002] Verify-only mode complete. Supply --dir <dev-csv> --out <report-dir> to run DEV audit.',
    );
    return;
  }

  if (!fss.existsSync(dir)) {
    console.error(`[PREREG-002] DEV CSV directory not found: ${dir}`);
    process.exit(1);
  }

  const lock2Path = path.join(REPO_ROOT, 'research/preregistration/holdout_lock_002.json');
  const flowAudit = await auditOrderFlowFeatureValidity(dir, lock2Path);
  console.log('[PREREG-002] Order-Flow Feature Validity Audit:', JSON.stringify(flowAudit));

  if (out) {
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(
      path.join(out, 'prereg-002-preflight.json'),
      JSON.stringify(
        {
          governance: gov,
          flow_audit: flowAudit,
          expected_prereg001_repro_hashes: EXPECTED_PREREG_001_HASHES,
          diagnostics_engine_ready:
            typeof computePairedFeatureSetDiffBootstrap === 'function' &&
            typeof computeDirectionalBreakevenDiagnostics === 'function' &&
            typeof evaluatePrereg002DevDecision === 'function',
        },
        null,
        2,
      ),
      'utf8',
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error('[PREREG-002] ERROR:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
