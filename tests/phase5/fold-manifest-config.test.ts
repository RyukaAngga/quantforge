import { describe, it, expect } from 'vitest';
import {
  StatisticalEngine,
  FOLD_SCHEMA_VERSION,
} from '../../services/statistical-engine/src/index.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeSeries(count: number): {
  candles: CanonicalCandleEvent[];
  matches: PatternMatchEvent[];
  snapshots: Map<number, FeatureVector>;
} {
  const candles: CanonicalCandleEvent[] = [];
  const matches: PatternMatchEvent[] = [];
  const snapshots = new Map<number, FeatureVector>();

  for (let i = 0; i < count; i++) {
    const startTime = BASE_TS + i * INTERVAL_US;
    const endTime = startTime + INTERVAL_US;
    const base = 20_000 + Math.sin(i * 0.2) * 400 + i * 2;
    const open = base;
    const close = base * (1 + (i % 2 === 0 ? 0.003 : -0.002));

    candles.push({
      event_id: `fm_c_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: startTime,
      end_time: endTime,
      open: open.toFixed(6),
      high: (Math.max(open, close) * 1.001).toFixed(6),
      low: (Math.min(open, close) * 0.999).toFixed(6),
      close: close.toFixed(6),
      volume: '100',
      quote_volume: (100 * close).toFixed(4),
      trade_count: 15,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
    });

    snapshots.set(endTime, {
      feature_set_id: `fm_fs_${i}`,
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      timestamp_us: endTime,
      timestamps: { event_time: endTime, receive_time: endTime + 50, process_time: endTime + 100 },
      source_event_ids: [`fm_c_${i}`],
      feature_set_version: 'v1.0.0',
      config_hash: 'fm_cfg',
      raw_features: { log_return: Math.sin(i * 0.2) * 0.01 },
      normalized_features: {
        log_return: Math.sin(i * 0.2),
        momentum: Math.cos(i * 0.15),
        rolling_volatility: Math.abs(Math.sin(i * 0.1)) + 0.1,
      },
      normalization_statuses: {},
    });

    if (i >= 2) {
      matches.push({
        match_id: `pm_${i}`,
        pattern_id: 'pat_fm',
        pattern: 'UDU',
        match_start_index: i - 2,
        match_end_index: i,
        match_start_timestamp_us: candles[i - 2].timestamps.event_time,
        match_end_timestamp_us: endTime,
        instrument: 'BTC/USDT',
        interval: '1m',
        source_event_ids: [candles[i - 2].event_id, candles[i - 1].event_id, candles[i].event_id],
        pattern_library_version: 'v1.0.0',
        config_hash: 'pat_fm_cfg',
      });
    }
  }
  return { candles, matches, snapshots };
}

describe('Phase 5.1 A3 — FoldManifest Records Resolved Walk-Forward Config & total_candles in Hash', () => {
  const engine = new StatisticalEngine();

  it('records resolved walk_forward_config, total_candles, and FOLD_SCHEMA_VERSION = ewf-v1.1.0', () => {
    expect(FOLD_SCHEMA_VERSION).toBe('ewf-v1.1.0');

    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const res = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_fm_schema',
      walkForwardConfig: {
        max_horizon: 15,
        min_train_candles: 40,
        val_window_candles: 25,
        min_train_samples: 20,
      },
      created_at_us: 0,
    });

    const manifest = res.manifest as unknown as {
      fold_schema_version: string;
      total_candles: number;
      walk_forward_config: {
        max_horizon: number;
        min_train_candles: number;
        val_window_candles: number;
        min_train_samples: number;
        label_mode: string;
      };
      fold_manifest_hash: string;
    };

    expect(manifest.fold_schema_version).toBe('ewf-v1.1.0');
    expect(manifest.total_candles).toBe(106);
    expect(manifest.walk_forward_config).toEqual({
      max_horizon: 15,
      min_train_candles: 40,
      val_window_candles: 25,
      min_train_samples: 20,
      label_mode: 'EXECUTABLE_OPEN',
    });
  });

  it('(i) changing each walk_forward_config parameter or total_candles one by one changes fold_manifest_hash even when folds is empty', () => {
    // 50 candles with min_train_candles=40, val_window_candles=30 => 0 folds for all perturbations below
    const { candles: candles50, matches: matches50, snapshots: snaps50 } = makeSeries(50);
    const ds50 = engine.generateDataset(matches50, candles50, snaps50, [5]);

    const baseCfg = {
      max_horizon: 5 as const,
      min_train_candles: 40,
      val_window_candles: 30,
      min_train_samples: 20,
      label_mode: 'EXECUTABLE_OPEN' as const,
    };

    const run = (
      candles: CanonicalCandleEvent[],
      samples: ReturnType<StatisticalEngine['generateDataset']>,
      wfOverrides: Partial<typeof baseCfg> = {},
    ) =>
      engine.runExpandingWalkForward({
        samples,
        candles,
        direction: 'LONG',
        horizon: 5,
        dataset_identity: 'ds_fm_empty_folds',
        walkForwardConfig: { ...baseCfg, ...wfOverrides },
        created_at_us: 0,
      });

    const base = run(candles50, ds50);
    expect(base.fold_count).toBe(0);
    expect(base.manifest.folds).toHaveLength(0);

    // 1. max_horizon changes hash (still 0 folds)
    const diffMaxH = run(candles50, ds50, { max_horizon: 15 });
    expect(diffMaxH.fold_count).toBe(0);
    expect(diffMaxH.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // 2. min_train_candles changes hash (still 0 folds)
    const diffMinTrain = run(candles50, ds50, { min_train_candles: 41 });
    expect(diffMinTrain.fold_count).toBe(0);
    expect(diffMinTrain.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // 3. val_window_candles changes hash (still 0 folds)
    const diffValWin = run(candles50, ds50, { val_window_candles: 31 });
    expect(diffValWin.fold_count).toBe(0);
    expect(diffValWin.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // 4. min_train_samples changes hash (still 0 folds)
    const diffMinSamples = run(candles50, ds50, { min_train_samples: 25 });
    expect(diffMinSamples.fold_count).toBe(0);
    expect(diffMinSamples.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // 5. label_mode changes hash (still 0 folds)
    const diffLabelMode = run(candles50, ds50, { label_mode: 'LEGACY_CLOSE' });
    expect(diffLabelMode.fold_count).toBe(0);
    expect(diffLabelMode.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // 6. total_candles changes hash (51 candles, still 0 folds)
    const { candles: candles51, matches: matches51, snapshots: snaps51 } = makeSeries(51);
    const ds51 = engine.generateDataset(matches51, candles51, snaps51, [5]);
    const diffTotalCandles = run(candles51, ds51);
    expect(diffTotalCandles.fold_count).toBe(0);
    expect(diffTotalCandles.manifest.fold_manifest_hash).not.toBe(base.manifest.fold_manifest_hash);

    // Also verify min_train_samples changes hash when folds > 0 AND fold statuses are identical!
    const { candles: candles106, matches: matches106, snapshots: snaps106 } = makeSeries(106);
    const ds106 = engine.generateDataset(matches106, candles106, snaps106, [5]);
    const nonEmptyA = run(candles106, ds106, { min_train_samples: 15 });
    const nonEmptyB = run(candles106, ds106, { min_train_samples: 20 });
    expect(nonEmptyA.evaluated_fold_count).toBe(2);
    expect(nonEmptyB.evaluated_fold_count).toBe(2);
    expect(nonEmptyA.manifest.fold_manifest_hash).not.toBe(nonEmptyB.manifest.fold_manifest_hash);
  });

  it('(ii) identical resolved configuration produces byte-identical fold_manifest_hash', () => {
    const { candles, matches, snapshots } = makeSeries(106);
    const ds = engine.generateDataset(matches, candles, snapshots, [5]);

    const r1 = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_fm_determinism',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 40,
        val_window_candles: 30,
        min_train_samples: 20,
      },
      created_at_us: 0,
    });

    const r2 = engine.runExpandingWalkForward({
      samples: ds,
      candles,
      direction: 'LONG',
      horizon: 5,
      dataset_identity: 'ds_fm_determinism',
      walkForwardConfig: {
        max_horizon: 5,
        min_train_candles: 40,
        val_window_candles: 30,
        min_train_samples: 20,
        label_mode: 'EXECUTABLE_OPEN',
      },
      created_at_us: 0,
    });

    expect(r1.manifest.fold_manifest_hash).toBe(r2.manifest.fold_manifest_hash);
    expect(r1.manifest.fold_manifest_hash).toMatch(/^[a-f0-9]{64}$/);
  });
});
