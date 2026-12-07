import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { FeatureEngine } from '@quantforge/feature-engine';
import { PatternEngine, PatternEngineConfig } from '@quantforge/pattern-engine';
import {
  createHoldoutLock,
  writeHoldoutLock,
  readHoldoutLock,
  unlockHoldoutVerified,
} from '../../services/market-data/src/index.js';
import {
  StatisticalEngine,
  StatisticalEngineConfig,
  LogisticMetaModel,
  RidgeReturnModel,
  CANONICAL_FEATURE_NAMES,
  resolveFeatureSet,
  CANDLE_OHLCV_STATS_V1,
  OHLCV_ONLY_V1,
  EveryBarCandidateBuilder,
  SeededRng,
  computeQuantileThreshold,
  selectCausalTrades,
  computeUtcBlockBootstrap,
  computePairedUtcBlockBootstrapDiff,
  evaluateRandomSelectionComparator,
  evaluateRandomDirectionComparator,
  evaluateCostStressGrid,
  buildDecileCalibrationTable,
  benjaminiHochbergFdr,
  evaluateDevDecisionGate,
  evaluateHoldoutSixBlockConsistency,
} from '../../services/statistical-engine/src/index.js';

const INTERVAL_US = 60_000_000;
const DAY_US = 86_400_000_000;

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'qf_52b_'): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeSyntheticKlineCandles(count: number, seed = 7): CanonicalCandleEvent[] {
  const rng = new SeededRng(seed);
  const startBaseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
  const out: CanonicalCandleEvent[] = new Array(count);
  let price = 50_000;

  for (let i = 0; i < count; i++) {
    const startUs = startBaseUs + i * INTERVAL_US;
    const endUs = startUs + INTERVAL_US;
    const step = (rng.nextFloat() - 0.5) * 0.006; // +-30 bps
    const open = price;
    const close = Math.max(100, open * Math.exp(step));
    const high = Math.max(open, close) * (1 + rng.nextFloat() * 0.0015);
    const low = Math.min(open, close) * (1 - rng.nextFloat() * 0.0015);
    const vol = 5 + rng.nextFloat() * 25;
    const vwapApprox = (open + high + low + close) / 4;
    const quoteVol = vol * vwapApprox;
    const trades = 20 + Math.floor(rng.nextFloat() * 150);
    price = close;

    out[i] = {
      event_id: `kline_BTC/USDT_1m_${startUs}`,
      provider: 'exchange_kline_csv',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: endUs,
        receive_time: endUs + 200,
        process_time: endUs + 300,
      },
      is_synthetic: true,
      interval: '1m',
      start_time: startUs,
      end_time: endUs,
      open: open.toFixed(2),
      high: high.toFixed(2),
      low: low.toFixed(2),
      close: close.toFixed(2),
      volume: vol.toFixed(5),
      quote_volume: quoteVol.toFixed(2),
      trade_count: trades,
      is_closed: true,
    };
  }
  return out;
}

describe('Phase 5.2b — Study Prerequisites (PREREG-001 Section 12)', () => {
  it('(1) FeatureSetRegistry resolves 23, 21 (candle-ohlcv-stats-v1.0.0), and 10 (ohlcv-only-v1.0.0) in exact canonical order and rejects unknown versions', () => {
    const fs23 = resolveFeatureSet('v1.0.0');
    expect(fs23.active_features).toEqual(CANONICAL_FEATURE_NAMES);
    expect(fs23.active_features).toHaveLength(23);

    const fs21 = resolveFeatureSet(CANDLE_OHLCV_STATS_V1);
    expect(fs21.active_features).toHaveLength(21);
    expect(fs21.active_features).not.toContain('buy_volume_ratio');
    expect(fs21.active_features).not.toContain('volume_imbalance');

    const fs10 = resolveFeatureSet(OHLCV_ONLY_V1);
    expect(fs10.active_features).toEqual([
      'direction_long',
      'direction_short',
      'log_return',
      'momentum',
      'relative_body',
      'relative_lower_wick',
      'relative_range',
      'relative_upper_wick',
      'rolling_volatility',
      'volume_ratio',
    ]);

    // Relative canonical ordering check
    const idx21 = fs21.active_features.map((f) => CANONICAL_FEATURE_NAMES.indexOf(f));
    for (let i = 1; i < idx21.length; i++) {
      expect(idx21[i]).toBeGreaterThan(idx21[i - 1]);
    }

    expect(() => resolveFeatureSet('unknown-v9.9.9')).toThrow(/UNSUPPORTED_FEATURE_SET_VERSION/);
  });

  it('(2) Strict active-feature validity & masking: warmup bars are NOT coerced to 0.0, marked INVALID_FEATURES in val, and kline-missing buy_volume_ratio does NOT invalidate 21-feature set', () => {
    // Use short normalizer window W=30 on 260 kline-only candles (no trade events -> buy_volume_ratio & volume_imbalance are ALWAYS null!)
    const candles = makeSyntheticKlineCandles(260, 11);
    const fe = new FeatureEngine({ normalizer: { window: 30, epsilon: 1e-12, clip_min: -10, clip_max: 10 } });
    const { featureVectors } = fe.generateFeatureVectors(candles); // no trades -> buy_volume_ratio = null!
    const snapMap = new Map(featureVectors.map((fv) => [fv.timestamp_us, fv]));

    const pe = new PatternEngine(new PatternEngineConfig());
    const matches = pe.processBatch(candles);
    expect(matches.length).toBeGreaterThan(15);

    const se = new StatisticalEngine(new StatisticalEngineConfig());
    const samples21 = se.generateDataset(matches, candles, snapMap, [5], {
      feature_set_version: CANDLE_OHLCV_STATS_V1,
    });

    // Warmup samples (early bars before normalizer has W=30 valid prior raw observations) MUST NOT be ml-ready
    const warmupSamples = samples21.filter((s) => s.candidate_candle_index < 30);
    expect(warmupSamples.length).toBeGreaterThan(0);
    for (const ws of warmupSamples) {
      expect(ws.is_ml_ready).toBe(false);
      expect(['INSUFFICIENT_HISTORY', 'INVALID_FEATURE']).toContain(ws.exclusion_reason);
      // Active warmup features MUST NOT be silently coerced to finite 0.0
      expect(Number.isFinite(ws.features['log_return'])).toBe(false);
    }

    // Post-warmup samples (e.g. index >= 60 && index < 250) MUST be valid under 21-feature mask despite null buy_volume_ratio!
    const matureSamples = samples21.filter(
      (s) => s.candidate_candle_index >= 60 && s.candidate_candle_index < 245,
    );
    expect(matureSamples.length).toBeGreaterThan(10);
    for (const ms of matureSamples) {
      expect(ms.is_ml_ready).toBe(true);
      expect(ms.exclusion_reason).toBeNull();
    }

    // Inject an invalid active feature into a validation-window sample -> must get INVALID_FEATURES in runExpandingWalkForward
    const wfCheck = se.runExpandingWalkForward({
      samples: samples21,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'synth_ds_21',
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: {
        min_train_candles: 120,
        val_window_candles: 60,
        max_horizon: 5,
        min_train_samples: 5,
      },
    });
    expect(wfCheck.evaluated_fold_count).toBeGreaterThan(0);
    // Weight vector length must match 21 active features (+1 intercept inside model, getWeights().weights has length 21)
    const firstEvalFold = wfCheck.folds.find((f) => f.status === 'EVALUATED')!;
    expect(firstEvalFold.logistic_weights!.beta).toHaveLength(21);
    expect(firstEvalFold.train_p_meta_q90).not.toBeNull();

    // Corrupt one validation sample's active feature ('vwap') to NaN and verify INVALID_FEATURES tagging
    const valCandId = wfCheck.logistic_predictions[0].candidate_id;
    const mutatedSamples = samples21.map((s) =>
      s.candidate_id === valCandId
        ? { ...s, features: { ...s.features, vwap: Number.NaN } }
        : s,
    );
    const wfMut = se.runExpandingWalkForward({
      samples: mutatedSamples,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'synth_ds_21',
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: {
        min_train_candles: 120,
        val_window_candles: 60,
        max_horizon: 5,
        min_train_samples: 5,
      },
    });
    expect(wfMut.unpredicted_reasons[valCandId]).toBe('INVALID_FEATURES');

    // 10-feature baseline (ohlcv-only-v1.0.0) produces 10-weight models
    const samples10 = se.generateDataset(matches, candles, snapMap, [5], {
      feature_set_version: OHLCV_ONLY_V1,
    });
    const wf10 = se.runExpandingWalkForward({
      samples: samples10,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'synth_ds_10',
      feature_set_version: OHLCV_ONLY_V1,
      walkForwardConfig: {
        min_train_candles: 120,
        val_window_candles: 60,
        max_horizon: 5,
        min_train_samples: 5,
      },
    });
    const fold10 = wf10.folds.find((f) => f.status === 'EVALUATED')!;
    expect(fold10.logistic_weights!.beta).toHaveLength(10);
  });

  it('(3) EveryBarCandidateBuilder generates LONG+SHORT candidates at exact stride H and trains cleanly in System 2', () => {
    const candles = makeSyntheticKlineCandles(240, 23);
    const eb = new EveryBarCandidateBuilder();
    const cands = eb.buildCandidatesWithStride(candles, { stride: 15 });
    // 240 / 15 = 16 positions * 2 directions = 32 candidates
    expect(cands).toHaveLength(32);
    expect(cands[0].candidate_candle_index).toBe(0);
    expect(cands[0].direction).toBe('LONG');
    expect(cands[1].direction).toBe('SHORT');
    expect(cands[2].candidate_candle_index).toBe(15);
    expect(cands[0].pattern).toBe('');

    // End-to-end training check with zero-variance pattern columns under L2 regularization (lambda=1.0)
    const fe = new FeatureEngine({ normalizer: { window: 20, epsilon: 1e-12, clip_min: -10, clip_max: 10 } });
    const { featureVectors } = fe.generateFeatureVectors(candles);
    const snapMap = new Map(featureVectors.map((fv) => [fv.timestamp_us, fv]));
    const se = new StatisticalEngine();
    const samplesEb = se.generateDatasetFromCandidates(cands, candles, snapMap, [5], {
      feature_set_version: CANDLE_OHLCV_STATS_V1,
    });
    const wfEb = se.runExpandingWalkForward({
      samples: samplesEb,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'synth_eb',
      feature_set_version: CANDLE_OHLCV_STATS_V1,
      walkForwardConfig: {
        min_train_candles: 120,
        val_window_candles: 60,
        max_horizon: 5,
        min_train_samples: 3,
      },
    });
    expect(wfEb.evaluated_fold_count).toBe(1);
    expect(wfEb.logistic_predictions.length).toBeGreaterThan(0);

    expect(() => eb.buildCandidatesWithStride(candles, { stride: 0 })).toThrow(/INVALID_STRIDE/);
  });

  it('(4) CausalQuantileSelector enforces 90th-percentile training threshold, ABSTAIN on bidirectional conflict, and max concurrent positions', () => {
    // 1..100 uniform scores -> Type-7 90th percentile = 90.1 -> selects 91..100 (exact 10%)
    const scores = Array.from({ length: 100 }, (_, i) => (i + 1) / 100);
    const tau = computeQuantileThreshold(scores, 0.9);
    expect(tau).toBeCloseTo(0.901, 12);

    // Construct two predictions on same match_id ('m1') both >= tau -> ABSTAIN, and two distinct matches ('m2' LONG at idx 10, 'm3' SHORT at idx 15 with H=15 -> overlap = 2)
    const selection = selectCausalTrades({
      horizon: 15,
      quantile: 0.9,
      minTradesPerFoldForConsistency: 1,
      foldThresholds: {
        LONG: new Map([[0, 0.8]]),
        SHORT: new Map([[0, 0.8]]),
      },
      longPredictions: [
        { candidate_id: 'mc_m1_LONG', direction: 'LONG', horizon: 15, timestamp_us: 1000, p_meta: 0.85, actual_label: 1, fold_index: 0, model_id: 'ml0' },
        { candidate_id: 'mc_m2_LONG', direction: 'LONG', horizon: 15, timestamp_us: 2000, p_meta: 0.91, actual_label: 1, fold_index: 0, model_id: 'ml0' },
        { candidate_id: 'mc_m4_LONG', direction: 'LONG', horizon: 15, timestamp_us: 4000, p_meta: 0.50, actual_label: 0, fold_index: 0, model_id: 'ml0' },
      ],
      shortPredictions: [
        { candidate_id: 'mc_m1_SHORT', direction: 'SHORT', horizon: 15, timestamp_us: 1000, p_meta: 0.88, actual_label: 0, fold_index: 0, model_id: 'ms0' },
        { candidate_id: 'mc_m3_SHORT', direction: 'SHORT', horizon: 15, timestamp_us: 3000, p_meta: 0.82, actual_label: 1, fold_index: 0, model_id: 'ms0' },
      ],
      candidateMeta: new Map([
        ['mc_m1_LONG', { match_id: 'm1', candle_index: 5, net_return: 0.002 }],
        ['mc_m1_SHORT', { match_id: 'm1', candle_index: 5, net_return: -0.004 }],
        ['mc_m2_LONG', { match_id: 'm2', candle_index: 10, net_return: 0.003 }],
        ['mc_m3_SHORT', { match_id: 'm3', candle_index: 15, net_return: 0.001 }],
        ['mc_m4_LONG', { match_id: 'm4', candle_index: 30, net_return: -0.002 }],
      ]),
    });

    expect(selection.abstain_match_count).toBe(1);
    expect(selection.abstain_candidate_count).toBe(2);
    expect(selection.selected_trades).toHaveLength(2); // m2 LONG and m3 SHORT
    expect(selection.mean_net_return).toBeCloseTo(0.002, 12);
    // m2 occupies [11, 26), m3 occupies [16, 31) -> overlap on [16, 26) -> max concurrent = 2
    expect(selection.max_concurrent_positions).toBe(2);
    expect(selection.fold_consistency.eligible_fold_count).toBe(1);
    expect(selection.fold_consistency.positive_fold_percent).toBe(100);
  });

  it('(5) UtcBlockBootstrap (5-day blocks, B=10000, seed=42) is deterministic, includes zero-trade days, and computes paired differences', () => {
    const day0 = Date.UTC(2025, 0, 1, 12, 0, 0) * 1000;
    const trades = Array.from({ length: 40 }, (_, k) => ({
      timestamp_us: day0 + k * DAY_US, // 40 UTC days (1 trade per day, except we leave gaps too)
      net_return: 0.002 + (k % 3) * 0.0005, // strictly positive around +25 bps
    }));
    const compTrades = trades.map((t) => ({
      timestamp_us: t.timestamp_us,
      net_return: t.net_return - 0.0015, // strictly worse by 15 bps every day
    }));

    const spanStartUs = day0;
    const spanEndUs = day0 + 45 * DAY_US; // includes 5 empty UTC days at end!

    const b1 = computeUtcBlockBootstrap({
      trades,
      oosStartUs: spanStartUs,
      oosEndUs: spanEndUs,
      blockDays: 5,
      replicates: 2_000,
      seed: 42,
    });
    const b2 = computeUtcBlockBootstrap({
      trades,
      oosStartUs: spanStartUs,
      oosEndUs: spanEndUs,
      blockDays: 5,
      replicates: 2_000,
      seed: 42,
    });

    expect(b1).toEqual(b2); // 100% deterministic
    expect(b1.total_utc_days).toBe(46);
    expect(b1.ci_lower_95).toBeGreaterThan(0);

    const paired = computePairedUtcBlockBootstrapDiff({
      primaryTrades: trades,
      comparatorDailySums: compTrades.map((t) => ({
        day_index: Math.floor(t.timestamp_us / DAY_US),
        sum_return: t.net_return,
        trade_count: 1,
      })),
      oosStartUs: spanStartUs,
      oosEndUs: spanEndUs,
      blockDays: 5,
      replicates: 2_000,
      seed: 42,
    });
    // Every single day primary beats comparator by +0.0015 -> paired diff CI lower bound MUST be strictly > 0.0014
    expect(paired.point_diff).toBeCloseTo(0.0015, 12);
    expect(paired.ci_lower_95).toBeGreaterThan(0.0014);
  });

  it('(6) StudyComparators (100-seed random selection & random direction, cost stress 0.5x..2.0x & latency +1/+2/+5 bps) and Calibration/BH-FDR/Decision Gates', () => {
    // Cost stress on a known trade (LONG entry 100, exit 100.30 -> +30 bps gross, ~+18 bps at 1.0x, ~+12 bps at 1.5x, ~+6 bps at 2.0x)
    const stress = evaluateCostStressGrid([
      { direction: 'LONG', base_entry_price: 100.0, base_exit_price: 100.3 },
    ]);
    expect(stress.multipliers['0.5x'].mean_net_return).toBeGreaterThan(
      stress.multipliers['1.0x'].mean_net_return,
    );
    expect(stress.multipliers['1.0x'].mean_net_return).toBeGreaterThan(
      stress.multipliers['1.5x'].mean_net_return,
    );
    expect(stress.multipliers['1.5x'].mean_net_return).toBeGreaterThan(
      stress.multipliers['2.0x'].mean_net_return,
    );
    expect(stress.latency_additions['+1bps'].mean_net_return).toBeGreaterThan(
      stress.latency_additions['+5bps'].mean_net_return,
    );

    // Random selection & random direction comparators (100 seeds)
    const randSel = evaluateRandomSelectionComparator({
      folds: [
        {
          fold_index: 0,
          selected_long_count: 2,
          selected_short_count: 1,
          long_pool: [
            { match_id: 'm1', timestamp_us: DAY_US, net_return: 0.001 },
            { match_id: 'm2', timestamp_us: DAY_US, net_return: -0.001 },
            { match_id: 'm3', timestamp_us: 2 * DAY_US, net_return: 0.002 },
            { match_id: 'm4', timestamp_us: 2 * DAY_US, net_return: -0.002 },
          ],
          short_pool: [
            { match_id: 'm5', timestamp_us: DAY_US, net_return: -0.001 },
            { match_id: 'm6', timestamp_us: 2 * DAY_US, net_return: 0.001 },
          ],
        },
      ],
      numSeeds: 100,
    });
    expect(randSel.num_seeds).toBe(100);
    expect(Number.isFinite(randSel.mean_net_return)).toBe(true);

    const randDir = evaluateRandomDirectionComparator({
      selectedMatches: [
        { match_id: 'm2', timestamp_us: DAY_US, long_net_return: 0.004, short_net_return: -0.006 },
        { match_id: 'm3', timestamp_us: 2 * DAY_US, long_net_return: 0.003, short_net_return: -0.005 },
      ],
      numSeeds: 100,
    });
    // Expected average of (0.004 + -0.006)/2 = -0.001 and (0.003 + -0.005)/2 = -0.001 => near -0.001
    expect(randDir.mean_net_return).toBeLessThan(0);

    // Decile calibration table (10 deciles)
    const cal = buildDecileCalibrationTable(
      Array.from({ length: 100 }, (_, i) => ({
        p_meta: (i + 0.5) / 100,
        net_return: i >= 50 ? 0.001 : -0.001,
      })),
    );
    expect(cal).toHaveLength(10);
    expect(cal[0].actual_win_rate_pct).toBe(0);
    expect(cal[9].actual_win_rate_pct).toBe(100);

    // Benjamini-Hochberg FDR 5%
    const fdr = benjaminiHochbergFdr(
      [
        { id: 'h1', p_value: 0.001 },
        { id: 'h5', p_value: 0.02 },
        { id: 'h60', p_value: 0.40 },
      ],
      0.05,
    );
    expect(fdr[0].significant).toBe(true);
    expect(fdr[1].significant).toBe(true);
    expect(fdr[2].significant).toBe(false);

    // Section 8 DEV Decision Gate (all 8 true -> PROCEED; any false -> STOP)
    const gatePass = evaluateDevDecisionGate({
      rbar_sel: 0.0005,
      rbar_ci_lower_95: 0.0001,
      diff_vs_random_sel: 0.0006,
      diff_vs_random_sel_ci_lower_95: 0.0002,
      diff_vs_random_dir: 0.0005,
      diff_vs_random_dir_ci_lower_95: 0.0001,
      diff_vs_ohlcv_only: 0.0001,
      positive_fold_fraction: 0.65,
      rbar_cost_1_5x: 0.0001,
      selected_trade_count: 2500,
      all_health_checks_passed: true,
    });
    expect(gatePass.verdict).toBe('PROCEED');

    const gateFail = evaluateDevDecisionGate({
      ...gatePass.inputs,
      rbar_cost_1_5x: -0.00001,
    });
    expect(gateFail.verdict).toBe('DEV-NOT-PROCEED');
    expect(gateFail.failed_criteria).toContain('CRITERION_6_COST_1_5X_POSITIVE');

    // Section 9 Hold-out 6-block consistency (block 6 extended to holdout end)
    const holdStartUs = 1785542400000000; // 2026-08-01T00:00:00Z
    const holdEndUs = 1793491200000000;   // 2026-11-01T00:00:00Z (92 days)
    const blockTrades: Array<{ timestamp_us: number; net_return: number }> = [];
    for (let b = 0; b < 6; b++) {
      const bStart = holdStartUs + b * 15 * DAY_US;
      for (let t = 0; t < 35; t++) {
        blockTrades.push({
          timestamp_us: bStart + t * INTERVAL_US,
          net_return: b < 4 ? 0.001 : -0.001, // 4/6 = 66.67% >= 60% positive!
        });
      }
    }
    // Add extra trade on day 91 (Oct 31) -> must land in extended block #6 (index 5)
    blockTrades.push({ timestamp_us: holdEndUs - 10 * INTERVAL_US, net_return: -0.001 });
    const holdBlocks = evaluateHoldoutSixBlockConsistency({
      trades: blockTrades,
      holdoutStartUs: holdStartUs,
      holdoutEndUs: holdEndUs,
    });
    expect(holdBlocks.blocks).toHaveLength(6);
    expect(holdBlocks.blocks[5].trade_count).toBe(36);
    expect(holdBlocks.eligible_block_count).toBe(6);
    expect(holdBlocks.positive_block_fraction).toBeCloseTo(4 / 6, 12);
    expect(holdBlocks.passes_60_percent).toBe(true);
  });

  it('(7) unlockHoldoutVerified enforces mandatory preregistration_sha256 AND extracted hold-out CSV SHA-256 match on disk', async () => {
    const dir = await makeTempDir();
    const holdCsv = path.join(dir, 'BTCUSDT-1m-2026-08.csv');
    const content = '1785542400000000,50000.00,50010.00,49990.00,50005.00,10.00,1785542459999999,500050.00,20,5.00,250025.00,0\n';
    await fs.writeFile(holdCsv, content, 'utf8');
    const realSha = createHash('sha256').update(content, 'utf8').digest('hex');
    const preregSha = 'e'.repeat(64);

    const lockPath = path.join(dir, 'holdout_lock.json');
    const lock = createHoldoutLock({
      locked_at_utc: '2026-12-07T00:00:00.000Z',
      dataset_identity_raw: 'd'.repeat(64),
      dev_end_time_us_exclusive: 1785456000000000,
      holdout_start_time_us_inclusive: 1785542400000000,
      holdout_end_time_us_exclusive: 1793491200000000,
      holdout_files: [{ filename: 'BTCUSDT-1m-2026-08.csv', sha256_raw: realSha }],
      preregistration_sha256: preregSha,
    });
    await writeHoldoutLock(lockPath, lock);

    // 1) Missing/empty expected_preregistration_sha256 -> throws MISSING_PREREGISTRATION_HASH
    await expect(
      unlockHoldoutVerified(lockPath, {
        unlocked_at_utc: '2026-12-08T00:00:00.000Z',
        git_commit: 'a'.repeat(40),
        reason: 'missing prereg hash',
        expected_preregistration_sha256: '',
        holdout_csv_dir: dir,
      }),
    ).rejects.toThrow(/MISSING_PREREGISTRATION_HASH/);

    // 2) Corrupted CSV on disk -> throws HOLDOUT_CSV_HASH_MISMATCH and keeps lock LOCKED!
    await fs.writeFile(holdCsv, content + ' ', 'utf8');
    await expect(
      unlockHoldoutVerified(lockPath, {
        unlocked_at_utc: '2026-12-08T00:00:00.000Z',
        git_commit: 'a'.repeat(40),
        reason: 'tampered csv',
        expected_preregistration_sha256: preregSha,
        holdout_csv_dir: dir,
      }),
    ).rejects.toThrow(/HOLDOUT_CSV_HASH_MISMATCH/);
    expect((await readHoldoutLock(lockPath)).status).toBe('LOCKED');

    // 3) Restore exact CSV -> succeeds and transitions to UNLOCKED_ONCE
    await fs.writeFile(holdCsv, content, 'utf8');
    const unlocked = await unlockHoldoutVerified(lockPath, {
      unlocked_at_utc: '2026-12-08T00:00:00.000Z',
      git_commit: 'a'.repeat(40),
      reason: 'valid prereg-001 evaluation',
      expected_preregistration_sha256: preregSha,
      holdout_csv_dir: dir,
    });
    expect(unlocked.status).toBe('UNLOCKED_ONCE');
    expect(unlocked.unlock_count).toBe(1);
  });

  it('(8) LogisticMetaModel fused Float64Array solver is bit-identical (Object.is) to reference two-pass solver across normal and backtracking regimes', () => {
    function fitReferenceTwoPass(
      X: number[][],
      y: number[],
      lambdaVal: number,
      maxIters: number,
      lr: number,
      tol: number,
    ) {
      const N = X.length;
      const P = X[0].length;
      const eps = 1e-15;
      const sigmoid = (z: number) => {
        if (z >= 40) return 1.0 - eps;
        if (z <= -40) return eps;
        const p = 1.0 / (1.0 + Math.exp(-z));
        return Math.max(eps, Math.min(1.0 - eps, p));
      };
      const predRow = (x: number[], b0: number, b: number[]) => {
        let z = b0;
        for (let j = 0; j < b.length; j++) z += b[j] * x[j];
        return sigmoid(z);
      };
      const compLoss = (b0: number, b: number[]) => {
        let nll = 0.0;
        for (let i = 0; i < N; i++) {
          const p = predRow(X[i], b0, b);
          const safeP = Math.max(eps, Math.min(1.0 - eps, p));
          nll -= y[i] * Math.log(safeP) + (1.0 - y[i]) * Math.log(1.0 - safeP);
        }
        nll /= N;
        let l2 = 0.0;
        for (let j = 0; j < b.length; j++) l2 += b[j] * b[j];
        return nll + 0.5 * lambdaVal * l2;
      };

      let beta0 = 0.0;
      let beta = new Array<number>(P).fill(0.0);
      let prevLoss = compLoss(beta0, beta);
      for (let iter = 0; iter < maxIters; iter++) {
        let gradBeta0 = 0.0;
        const gradBeta = new Array<number>(P).fill(0.0);
        for (let i = 0; i < N; i++) {
          const p_i = predRow(X[i], beta0, beta);
          const diff = p_i - y[i];
          gradBeta0 += diff;
          for (let j = 0; j < P; j++) gradBeta[j] += diff * X[i][j];
        }
        gradBeta0 /= N;
        for (let j = 0; j < P; j++) gradBeta[j] = gradBeta[j] / N + lambdaVal * beta[j];

        let currentStep = lr;
        let newBeta0 = beta0;
        let newBeta = [...beta];
        let newLoss = prevLoss;
        for (let ls = 0; ls < 10; ls++) {
          newBeta0 = beta0 - currentStep * gradBeta0;
          newBeta = beta.map((b, j) => b - currentStep * gradBeta[j]);
          newLoss = compLoss(newBeta0, newBeta);
          if (newLoss <= prevLoss || currentStep < 1e-8) break;
          currentStep *= 0.5;
        }
        const diffLoss = Math.abs(prevLoss - newLoss);
        beta0 = newBeta0;
        beta = newBeta;
        prevLoss = newLoss;
        if (diffLoss < tol) break;
      }
      return { beta0, beta };
    }

    for (const [seed, lr] of [
      [101, 0.1],
      [202, 25.0], // forces multi-step backtracking line search!
    ] as const) {
      const rng = new SeededRng(seed);
      const N = 400;
      const P = 21;
      const X = Array.from({ length: N }, () =>
        Array.from({ length: P }, () => (rng.nextFloat() - 0.5) * 4),
      );
      const y = Array.from({ length: N }, (_, i) => (X[i][0] + X[i][1] + (rng.nextFloat() - 0.8) > 0 ? 1 : 0));

      const cfg = new StatisticalEngineConfig({ logistic_learning_rate: lr });
      const model = new LogisticMetaModel(cfg);
      model.fit(X, y);
      const wFast = model.getWeights();
      const wRef = fitReferenceTwoPass(X, y, 1.0, 1000, lr, 1e-6);

      expect(Object.is(wFast.beta0, wRef.beta0)).toBe(true);
      for (let j = 0; j < P; j++) {
        expect(Object.is(wFast.beta[j], wRef.beta[j])).toBe(true);
      }
    }
  });

  it('(9) LogisticMetaModel & RidgeReturnModel fitFlat/predictFlat are Object.is bit-identical to fit/predict and naive full P x P Ridge', () => {
    const rng = new SeededRng(909);
    const N = 350;
    const Mval = 80;
    const P = 21;
    const X = Array.from({ length: N }, () =>
      Array.from({ length: P }, () => (rng.nextFloat() - 0.5) * 3.5),
    );
    const Xval = Array.from({ length: Mval }, () =>
      Array.from({ length: P }, () => (rng.nextFloat() - 0.5) * 3.5),
    );
    const yBin = Array.from({ length: N }, (_, i) => (X[i][0] - 0.5 * X[i][3] + (rng.nextFloat() - 0.5) > 0 ? 1 : 0));
    const yCont = Array.from({ length: N }, (_, i) => 0.002 * X[i][0] - 0.001 * X[i][2] + (rng.nextFloat() - 0.5) * 0.005);

    const flatX = new Float64Array((N + 17) * P); // over-allocated prefix buffer (mimics expanding walk-forward!)
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < P; j++) flatX[i * P + j] = X[i][j];
    }
    const flatXval = new Float64Array((Mval + 5) * P);
    for (let i = 0; i < Mval; i++) {
      for (let j = 0; j < P; j++) flatXval[i * P + j] = Xval[i][j];
    }
    const flatYBin = new Float64Array(N + 17);
    const flatYCont = new Float64Array(N + 17);
    for (let i = 0; i < N; i++) {
      flatYBin[i] = yBin[i];
      flatYCont[i] = yCont[i];
    }

    const cfg = new StatisticalEngineConfig();
    const logBox = new LogisticMetaModel(cfg);
    logBox.fit(X, yBin);
    const logFlat = new LogisticMetaModel(cfg);
    logFlat.fitFlat(flatX, flatYBin, N, P);

    expect(Object.is(logFlat.getWeights().beta0, logBox.getWeights().beta0)).toBe(true);
    for (let j = 0; j < P; j++) {
      expect(Object.is(logFlat.getWeights().beta[j], logBox.getWeights().beta[j])).toBe(true);
    }
    const lpBox = logBox.predict(Xval);
    const lpFlat = logFlat.predictFlat(flatXval, Mval, P);
    for (let i = 0; i < Mval; i++) {
      expect(Object.is(lpFlat[i], lpBox[i])).toBe(true);
    }

    // Naive full P x P Ridge accumulation reference oracle (pre-optimization formula)
    const meanX = new Array<number>(P).fill(0.0);
    for (let j = 0; j < P; j++) {
      let s = 0.0;
      for (let i = 0; i < N; i++) s += X[i][j];
      meanX[j] = s / N;
    }
    let sY = 0.0;
    for (let i = 0; i < N; i++) sY += yCont[i];
    const meanY = sY / N;
    const Aref = Array.from({ length: P }, () => new Array<number>(P).fill(0.0));
    const bref = new Array<number>(P).fill(0.0);
    for (let i = 0; i < N; i++) {
      const yc = yCont[i] - meanY;
      for (let j = 0; j < P; j++) {
        const xjc = X[i][j] - meanX[j];
        bref[j] += xjc * yc;
        for (let k = 0; k < P; k++) {
          Aref[j][k] += xjc * (X[i][k] - meanX[k]);
        }
      }
    }
    for (let j = 0; j < P; j++) Aref[j][j] += cfg.ridge_lambda;
    // Cholesky solve on Aref, bref
    const L = Array.from({ length: P }, () => new Array<number>(P).fill(0.0));
    for (let i = 0; i < P; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = Aref[i][j];
        for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
        L[i][j] = i === j ? Math.sqrt(sum) : sum / L[j][j];
      }
    }
    const z = new Array<number>(P).fill(0.0);
    for (let i = 0; i < P; i++) {
      let sum = bref[i];
      for (let k = 0; k < i; k++) sum -= L[i][k] * z[k];
      z[i] = sum / L[i][i];
    }
    const refBeta = new Array<number>(P).fill(0.0);
    for (let i = P - 1; i >= 0; i--) {
      let sum = z[i];
      for (let k = i + 1; k < P; k++) sum -= L[k][i] * refBeta[k];
      refBeta[i] = sum / L[i][i];
    }
    let dot = 0.0;
    for (let j = 0; j < P; j++) dot += refBeta[j] * meanX[j];
    const refBeta0 = meanY - dot;

    const ridgeBox = new RidgeReturnModel(cfg);
    ridgeBox.fit(X, yCont);
    const ridgeFlat = new RidgeReturnModel(cfg);
    ridgeFlat.fitFlat(flatX, flatYCont, N, P);

    expect(Object.is(ridgeFlat.getWeights().beta0, ridgeBox.getWeights().beta0)).toBe(true);
    expect(Object.is(ridgeFlat.getWeights().beta0, refBeta0)).toBe(true);
    for (let j = 0; j < P; j++) {
      expect(Object.is(ridgeFlat.getWeights().beta[j], ridgeBox.getWeights().beta[j])).toBe(true);
      expect(Object.is(ridgeFlat.getWeights().beta[j], refBeta[j])).toBe(true);
    }
    const rpBox = ridgeBox.predict(Xval);
    const rpFlat = ridgeFlat.predictFlat(flatXval, Mval, P);
    for (let i = 0; i < Mval; i++) {
      expect(Object.is(rpFlat[i], rpBox[i])).toBe(true);
    }
  });
});
