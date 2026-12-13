import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  validateCandleEvent,
  type CanonicalCandleEvent,
} from '../../packages/event-schema/src/index.js';
import {
  ExchangeKlineCsvAdapter,
  createHoldoutLock,
  assertDualHoldoutLocksClean,
} from '../../services/market-data/src/index.js';
import {
  FeatureEngine,
  TradeFeatureExtractor,
} from '../../services/feature-engine/src/index.js';
import {
  CANDLE_FLOW_V1,
  CANDLE_OHLCV_STATS_V1,
  resolveFeatureSet,
  extractStrictActiveFeatures,
  generateFlowShuffleIndices,
  computePairedFeatureSetDiffBootstrap,
  computeDirectionalBreakevenDiagnostics,
  evaluatePrereg002DevDecision,
} from '../../services/statistical-engine/src/index.js';

const INTERVAL_MS = 60_000;
const INTERVAL_US = 60_000_000;
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf_53_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Phase 5.3 — PREREG-002 Prerequisites (Order-Flow 23-Feature Pipeline)', () => {
  it('T1: CanonicalCandleEvent accepts optional taker_buy_base_volume & taker_buy_quote_volume (backward compatible)', () => {
    const baseCandle: CanonicalCandleEvent = {
      event_id: 'c-1',
      provider: 'exchange_kline_csv',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      interval: '1m',
      start_time: 1_730_419_200_000_000,
      end_time: 1_730_419_260_000_000,
      open: '70000.00',
      high: '70050.00',
      low: '69950.00',
      close: '70020.00',
      volume: '10.00000',
      quote_volume: '700200.00',
      trade_count: 50,
      is_closed: true,
      is_synthetic: false,
      timestamps: {
        event_time: 1_730_419_260_000_000,
        receive_time: 1_730_419_260_000_200,
        process_time: 1_730_419_260_000_300,
      },
      taker_buy_base_volume: '6.25000',
      taker_buy_quote_volume: '437625.00',
    };

    const parsed = validateCandleEvent(baseCandle);
    expect(parsed.taker_buy_base_volume).toBe('6.25000');
    expect(parsed.taker_buy_quote_volume).toBe('437625.00');
  });

  it('T2: ExchangeKlineCsvAdapter(includeTakerBuyVolume: true) maps cols 9-10 & updates ignored_columns while default stays backward-compatible', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 10, 1, 0, 0, 0);
    const rows = [
      `${baseMs},70000,70050,69950,70020,10.00000,${baseMs + INTERVAL_MS - 1},700200.00,50,6.50000,455130.00,0`,
      `${baseMs + INTERVAL_MS},70020,70080,70000,70040,0.00000,${baseMs + 2 * INTERVAL_MS - 1},0.00,0,0.00000,0.00,0`,
    ];
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-11.csv'), rows.join('\n') + '\n', 'utf8');

    // Default (PREREG-001 compatible): taker_buy_* omitted & ignored_columns unchanged
    const legacy = await new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' }).loadDirectory(dir);
    expect(legacy.candles[0].taker_buy_base_volume).toBeUndefined();
    expect(legacy.manifest.ignored_columns).toEqual([
      'taker_buy_base_asset_volume',
      'taker_buy_quote_asset_volume',
      'ignore',
    ]);

    // Phase 5.3 (PREREG-002): includeTakerBuyVolume=true maps cols 9 & 10 and updates ignored_columns to ['ignore']
    const flow = await new ExchangeKlineCsvAdapter({
      instrument: 'BTC/USDT',
      interval: '1m',
      includeTakerBuyVolume: true,
    }).loadDirectory(dir);
    expect(flow.candles[0].taker_buy_base_volume).toBe('6.50000');
    expect(flow.candles[0].taker_buy_quote_volume).toBe('455130.00');
    expect(flow.manifest.ignored_columns).toEqual(['ignore']);
  });

  it('T3: TradeFeatureExtractor computes buy_volume_ratio in [0,1] & volume_imbalance in [-1,1] from candle taker-buy fields, and nulls volume=0', () => {
    const extractor = new TradeFeatureExtractor();
    const makeCandle = (volume: string, takerBuyBase?: string): CanonicalCandleEvent => ({
      event_id: 'c-flow',
      provider: 'exchange_kline_csv',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      interval: '1m',
      start_time: 1_730_419_200_000_000,
      end_time: 1_730_419_200_000_000 + INTERVAL_US,
      open: '70000',
      high: '70050',
      low: '69950',
      close: '70020',
      volume,
      quote_volume: '700200',
      trade_count: 50,
      is_closed: true,
      is_synthetic: false,
      timestamps: {
        event_time: 1_730_419_200_000_000 + INTERVAL_US,
        receive_time: 1_730_419_200_000_000 + INTERVAL_US + 200,
        process_time: 1_730_419_200_000_000 + INTERVAL_US + 300,
      },
      ...(takerBuyBase !== undefined ? { taker_buy_base_volume: takerBuyBase } : {}),
    });

    // Normal bar: 7.5 / 10 = 0.75; imbalance = (2*7.5 - 10)/10 = +0.50
    const res = extractor.extract(makeCandle('10.0', '7.5'));
    expect(res.buy_volume_ratio).toBeCloseTo(0.75, 12);
    expect(res.volume_imbalance).toBeCloseTo(0.5, 12);
    expect(res.is_volume_consistent).toBe(true);

    // Zero-volume bar -> null (will be rejected as INVALID_FEATURES under candle-flow-v1.0.0)
    const zeroRes = extractor.extract(makeCandle('0.0', '0.0'));
    expect(zeroRes.buy_volume_ratio).toBeNull();
    expect(zeroRes.volume_imbalance).toBeNull();

    // Legacy candle without taker_buy_base_volume -> remains null
    const legacyRes = extractor.extract(makeCandle('10.0'));
    expect(legacyRes.buy_volume_ratio).toBeNull();
    expect(legacyRes.volume_imbalance).toBeNull();
  });

  it('T4: FeatureSetRegistry exposes candle-flow-v1.0.0 (23 strict features) distinct from 21-feature candle-ohlcv-stats-v1.0.0', () => {
    const flowSet = resolveFeatureSet(CANDLE_FLOW_V1);
    const statsSet = resolveFeatureSet(CANDLE_OHLCV_STATS_V1);

    expect(flowSet.version).toBe('candle-flow-v1.0.0');
    expect(flowSet.strict_normalization_status).toBe(true);
    expect(flowSet.active_features.length).toBe(23);
    expect(statsSet.active_features.length).toBe(21);
    expect(flowSet.active_features).toContain('buy_volume_ratio');
    expect(flowSet.active_features).toContain('volume_imbalance');

    // Verify a zero-volume candle is rejected as INVALID_FEATURES under candle-flow-v1.0.0
    const fe = new FeatureEngine({
      ohlcv: { volatility_window: 5, momentum_window: 5, volume_ratio_window: 5 },
      normalizer: { window: 10 },
    });
    const candles: CanonicalCandleEvent[] = Array.from({ length: 32 }, (_, i) => {
      const wave = Math.sin(i * 0.7) * 40 + i * 3;
      const open = 70000 + wave;
      const close = open + (i % 2 === 0 ? 12 + (i % 5) : -9 - (i % 4));
      const high = Math.max(open, close) + 8 + (i % 3);
      const low = Math.min(open, close) - 7 - (i % 3);
      const typical = (open + high + low + close) / 4;
      const vol = i === 31 ? 0 : 10 + ((i * 7) % 11);
      const tb = i === 31 ? 0 : vol * (0.35 + ((i * 3) % 5) * 0.1);
      return {
        event_id: `c-${i}`,
        provider: 'exchange_kline_csv',
        instrument: 'BTC/USDT',
        event_type: 'CANDLE',
        interval: '1m',
        start_time: 1_730_419_200_000_000 + i * INTERVAL_US,
        end_time: 1_730_419_200_000_000 + (i + 1) * INTERVAL_US,
        open: open.toFixed(2),
        high: high.toFixed(2),
        low: low.toFixed(2),
        close: close.toFixed(2),
        volume: vol.toFixed(4),
        quote_volume: (vol * typical).toFixed(2),
        trade_count: i === 31 ? 0 : 25 + (i % 9) * 3,
        is_closed: true,
        is_synthetic: false,
        timestamps: {
          event_time: 1_730_419_200_000_000 + (i + 1) * INTERVAL_US,
          receive_time: 1_730_419_200_000_000 + (i + 1) * INTERVAL_US + 200,
          process_time: 1_730_419_200_000_000 + (i + 1) * INTERVAL_US + 300,
        },
        taker_buy_base_volume: tb.toFixed(4),
      };
    });
    const { featureVectors } = fe.generateFeatureVectors(candles);

    const validExtract = extractStrictActiveFeatures(
      { candidate_id: 'cand-30', direction: 'LONG', pattern: 'UDU', candle_index: 30, timestamp_us: candles[30].end_time, pattern_id: 'p1', match_index: 30 } as never,
      featureVectors[30],
      flowSet,
    );
    expect(validExtract.is_valid).toBe(true);

    const zeroExtract = extractStrictActiveFeatures(
      { candidate_id: 'cand-31', direction: 'LONG', pattern: 'UDU', candle_index: 31, timestamp_us: candles[31].end_time, pattern_id: 'p1', match_index: 31 } as never,
      featureVectors[31],
      flowSet,
    );
    expect(zeroExtract.is_valid).toBe(false);
    expect(zeroExtract.invalid_reason).toBe('INVALID_FEATURE');
  });

  it('T5: Dual Hold-Out Lock Guard rejects if EITHER holdout_lock.json or holdout_lock_002.json has unlock_count > 0', () => {
    const baseLockParams = {
      locked_at_utc: '2026-12-13T02:23:45.000Z',
      dataset_identity_raw: '56530593f9961ab437257ae039f7c198b75a0fd35d6dd5a18ce06bd3fab732bd',
      dev_end_time_us_exclusive: 1785456000000000,
      holdout_start_time_us_inclusive: 1785542400000000,
      holdout_end_time_us_exclusive: 1793491200000000,
      holdout_files: [
        { filename: 'BTCUSDT-1m-2026-08.csv', sha256_raw: 'eeae500451e4297645b7252c776f967d03670a942fbc51c6c1566021a7977f6e' },
      ],
      preregistration_sha256: '922f1c2fa2e46672155722b575e39842e03a42be55f5551797279535bf6c4ef0',
    };
    const lock1 = createHoldoutLock(baseLockParams);
    const lock2 = createHoldoutLock(baseLockParams);

    expect(() => assertDualHoldoutLocksClean([lock1, lock2])).not.toThrow();

    const openedLock1 = {
      ...lock1,
      status: 'UNLOCKED_ONCE' as const,
      unlock_count: 1,
      unlock_audit: [
        {
          unlock_seq: 1,
          unlocked_at_utc: '2026-12-14T00:00:00Z',
          git_commit: 'abc1234',
          reason: 'study 1 opened',
          resulting_status: 'UNLOCKED_ONCE' as const,
        },
      ],
    };
    expect(() => assertDualHoldoutLocksClean([openedLock1, lock2])).toThrow(/DUAL_HOLDOUT_LOCK_VIOLATION/);
  });

  it('T6: Flow-Shuffle Placebo (>=61 blocks), Paired 23-vs-21 Bootstrap, Section 3.5 Diagnostics, & 3-State Decision Engine', () => {
    // 1. Flow-shuffle preserves multiset of indices with blockSize >= 61 & is deterministic
    const idxA = generateFlowShuffleIndices(250, 61, 42);
    const idxB = generateFlowShuffleIndices(250, 61, 42);
    expect(idxA).toEqual(idxB);
    expect([...idxA].sort((a, b) => a - b)).toEqual(Array.from({ length: 250 }, (_, i) => i));
    expect(() => generateFlowShuffleIndices(250, 30, 42)).toThrow(/INVALID_FLOW_SHUFFLE_BLOCK_SIZE/);

    // 2. Section 3.5 Descriptive Diagnostics: breakeven accuracy = 50% + 12 / (2 * m_bps)
    // Suppose 4 trades with gross returns: +0.50%, +0.50%, +0.50%, -0.50% -> m = 50 bps -> breakeven = 62.0%, actual = 75.0%, gap = +13.0pp
    const diag = computeDirectionalBreakevenDiagnostics([0.005, 0.005, 0.005, -0.005], 12);
    expect(diag.mean_abs_move_bps).toBeCloseTo(50.0, 6);
    expect(diag.breakeven_accuracy_pct).toBeCloseTo(62.0, 6);
    expect(diag.directional_accuracy_pct).toBeCloseTo(75.0, 6);
    expect(diag.accuracy_gap_vs_breakeven_pp).toBeCloseTo(13.0, 6);
    expect(diag.mean_gross_return_pct).toBeCloseTo(0.25, 6);

    // 3. Paired 23-vs-21 day-block bootstrap detects clear positive lift
    const days = Array.from({ length: 30 }, (_, d) => `2025-01-${String(d + 1).padStart(2, '0')}`);
    const map23 = new Map<string, number[]>(days.map((d) => [d, [0.002, 0.0018]]));
    const map21 = new Map<string, number[]>(days.map((d) => [d, [-0.0012, -0.0011]]));
    const paired = computePairedFeatureSetDiffBootstrap(map23, map21, 200, 123);
    expect(paired.mean_diff).toBeGreaterThan(0.0025);
    expect(paired.ci95_low).toBeGreaterThan(0);

    // 4. Three-State Decision Engine: PROCEED, STOP-DIRECTIONAL, STOP-NULL
    const proceed = evaluatePrereg002DevDecision({
      rbar_sel: 0.001,
      rbar_sel_ci95_low: 0.0002,
      diff_vs_random_select_ci95_low: 0.0003,
      diff_vs_random_dir_ci95_low: 0.0004,
      diff_23_vs_21_ci95_low: 0.0002,
      positive_fold_fraction: 0.65,
      rbar_sel_cost_1_5x: 0.0004,
      selected_trade_count: 3500,
      all_health_checks_passed: true,
    });
    expect(proceed.status).toBe('PROCEED');

    const stopDir = evaluatePrereg002DevDecision({
      rbar_sel: -0.0004,
      rbar_sel_ci95_low: -0.0008,
      diff_vs_random_select_ci95_low: 0.0002,
      diff_vs_random_dir_ci95_low: 0.0003,
      diff_23_vs_21_ci95_low: 0.0002,
      positive_fold_fraction: 0.35,
      rbar_sel_cost_1_5x: -0.001,
      selected_trade_count: 3500,
      all_health_checks_passed: true,
    });
    expect(stopDir.status).toBe('STOP-DIRECTIONAL');

    const stopNull = evaluatePrereg002DevDecision({
      rbar_sel: -0.0012,
      rbar_sel_ci95_low: -0.0016,
      diff_vs_random_select_ci95_low: -0.0002,
      diff_vs_random_dir_ci95_low: -0.0001,
      diff_23_vs_21_ci95_low: -0.0001,
      positive_fold_fraction: 0.0,
      rbar_sel_cost_1_5x: -0.0018,
      selected_trade_count: 3891,
      all_health_checks_passed: true,
    });
    expect(stopNull.status).toBe('STOP-NULL');
  });
});
