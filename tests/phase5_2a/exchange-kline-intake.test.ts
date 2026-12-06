import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ExchangeKlineCsvAdapter,
  anomalyBars,
  exclusionZone,
  formatDataQualityReportText,
  computePartitionDatasetIdentity,
  createHoldoutLock,
  writeHoldoutLock,
  readHoldoutLock,
  unlockHoldout,
} from '../../services/market-data/src/index.js';
import {
  MetaLabelBuilder,
  ResearchCostModel,
} from '../../services/statistical-engine/src/index.js';

const INTERVAL_MS = 60_000;
const INTERVAL_US = 60_000_000;
const BINANCE_HEADER =
  'open_time,open,high,low,close,volume,close_time,quote_asset_volume,number_of_trades,taker_buy_base_asset_volume,taker_buy_quote_asset_volume,ignore';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'qf_52a_'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

interface RowSpec {
  openTimeRaw: number;
  unit: 'MS' | 'US';
  open?: string;
  high?: string;
  low?: string;
  close?: string;
  volume?: string;
  closeTimeRaw?: number;
  quoteVolume?: string;
  tradeCount?: number;
  takerBuyBase?: string;
  takerBuyQuote?: string;
  ignore?: string;
}

function formatKlineRow(spec: RowSpec): string {
  const step = spec.unit === 'MS' ? INTERVAL_MS : INTERVAL_US;
  const closeTime = spec.closeTimeRaw ?? spec.openTimeRaw + step - 1;
  const open = spec.open ?? '50000.00';
  const high = spec.high ?? '50050.00';
  const low = spec.low ?? '49950.00';
  const close = spec.close ?? '50010.00';
  const volume = spec.volume ?? '10.50000';
  const quoteVolume = spec.quoteVolume ?? '525105.00';
  const tradeCount = spec.tradeCount ?? 42;
  const takerBuyBase = spec.takerBuyBase ?? '5.25000';
  const takerBuyQuote = spec.takerBuyQuote ?? '262552.50';
  const ignore = spec.ignore ?? '0';
  return [
    spec.openTimeRaw,
    open,
    high,
    low,
    close,
    volume,
    closeTime,
    quoteVolume,
    tradeCount,
    takerBuyBase,
    takerBuyQuote,
    ignore,
  ].join(',');
}

describe('Phase 5.2a — ExchangeKlineCsvAdapter, DataQualityReport, DatasetManifest, HoldoutSeal', () => {
  it('(1) pure MS (13-digit): end_time - start_time === 60_000_000, continuous start[k] === end[k-1], canonical mapping', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 5, 1, 0, 0, 0); // 1717200000000 (13 digits)
    const lines = Array.from({ length: 10 }, (_, i) =>
      formatKlineRow({ openTimeRaw: baseMs + i * INTERVAL_MS, unit: 'MS' }),
    );
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-06.csv'), lines.join('\n') + '\n', 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);

    expect(res.candles).toHaveLength(10);
    for (let i = 0; i < res.candles.length; i++) {
      const c = res.candles[i];
      expect(c.end_time - c.start_time).toBe(INTERVAL_US);
      expect(c.timestamps.event_time).toBe(c.end_time);
      expect(c.is_closed).toBe(true);
      expect(c.is_synthetic).toBe(false);
      expect(c.quote_volume).toBe('525105.00');
      expect(c.trade_count).toBe(42);
      if (i > 0) {
        expect(c.start_time).toBe(res.candles[i - 1].end_time);
      }
    }
    expect(res.manifest.files[0].source_timestamp_unit).toBe('MS');
    expect(res.manifest.files[0].header_present).toBe(false);
    expect(res.manifest.ignored_columns).toEqual([
      'taker_buy_base_asset_volume',
      'taker_buy_quote_asset_volume',
      'ignore',
    ]);
  });

  it('(2) pure US (16-digit): exact microsecond timestamps without double-scaling', async () => {
    const dir = await makeTempDir();
    const baseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000; // 1735689600000000 (16 digits)
    const lines = Array.from({ length: 8 }, (_, i) =>
      formatKlineRow({ openTimeRaw: baseUs + i * INTERVAL_US, unit: 'US' }),
    );
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2025-01.csv'), lines.join('\n') + '\n', 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);

    expect(res.candles).toHaveLength(8);
    expect(res.candles[0].start_time).toBe(baseUs);
    expect(res.candles[0].end_time).toBe(baseUs + INTERVAL_US);
    expect(res.candles[7].start_time).toBe(baseUs + 7 * INTERVAL_US);
    expect(res.manifest.files[0].source_timestamp_unit).toBe('US');
    expect(res.qualityReport.timestamp_unit_distribution).toEqual({ MS: 0, US: 1 });
  });

  it('(3) mixed MS+US inside a single file throws MIXED_TIMESTAMP_UNIT_IN_FILE; unsupported digits throw UNSUPPORTED_TIMESTAMP_UNIT', async () => {
    const dirMix = await makeTempDir();
    const msRow = formatKlineRow({ openTimeRaw: Date.UTC(2024, 11, 31, 23, 59, 0), unit: 'MS' });
    const usRow = formatKlineRow({
      openTimeRaw: Date.UTC(2025, 0, 1, 0, 0, 0) * 1000,
      unit: 'US',
    });
    await fs.writeFile(
      path.join(dirMix, 'BTCUSDT-1m-2024-12.csv'),
      `${msRow}\n${usRow}\n`,
      'utf8',
    );

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    await expect(adapter.loadDirectory(dirMix)).rejects.toThrow(/MIXED_TIMESTAMP_UNIT_IN_FILE/);

    const dirSec = await makeTempDir();
    const secRow = formatKlineRow({ openTimeRaw: 1700000000, unit: 'MS' }); // 10 digits (seconds)
    await fs.writeFile(path.join(dirSec, 'BTCUSDT-1m-2023-11.csv'), `${secRow}\n`, 'utf8');
    await expect(adapter.loadDirectory(dirSec)).rejects.toThrow(/UNSUPPORTED_TIMESTAMP_UNIT/);
  });

  it('(4) cross-file Dec 2024 (MS) -> Jan 2025 (US) boundary merges seamlessly with 0 gaps', async () => {
    const dir = await makeTempDir();
    const decStartMs = Date.UTC(2024, 11, 31, 23, 55, 0);
    const decLines = Array.from({ length: 5 }, (_, i) =>
      formatKlineRow({ openTimeRaw: decStartMs + i * INTERVAL_MS, unit: 'MS' }),
    );
    const janStartUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
    const janLines = Array.from({ length: 5 }, (_, i) =>
      formatKlineRow({ openTimeRaw: janStartUs + i * INTERVAL_US, unit: 'US' }),
    );

    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-12.csv'), decLines.join('\n') + '\n', 'utf8');
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2025-01.csv'), janLines.join('\n') + '\n', 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);

    expect(res.candles).toHaveLength(10);
    expect(res.candles[4].end_time).toBe(janStartUs);
    expect(res.candles[5].start_time).toBe(janStartUs);
    expect(res.qualityReport.gaps).toHaveLength(0);
    expect(res.qualityReport.missing_bars_total).toBe(0);
    expect(res.qualityReport.timestamp_unit_distribution).toEqual({ MS: 1, US: 1 });
  });

  it('(5) throws exact error codes on duplicate, non-monotonic, OHLC invariant, price<=0, volume<0, wrong columns, non-numeric', async () => {
    const baseMs = Date.UTC(2024, 6, 1, 0, 0, 0);
    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });

    const cases: Array<{ name: string; content: string; code: RegExp }> = [
      {
        name: 'duplicate timestamp',
        content: [
          formatKlineRow({ openTimeRaw: baseMs, unit: 'MS' }),
          formatKlineRow({ openTimeRaw: baseMs, unit: 'MS' }),
        ].join('\n'),
        code: /DUPLICATE_TIMESTAMP/,
      },
      {
        name: 'non-monotonic timestamp',
        content: [
          formatKlineRow({ openTimeRaw: baseMs + INTERVAL_MS, unit: 'MS' }),
          formatKlineRow({ openTimeRaw: baseMs, unit: 'MS' }),
        ].join('\n'),
        code: /NON_MONOTONIC_TIMESTAMP/,
      },
      {
        name: 'OHLC invariant broken (high < close)',
        content: formatKlineRow({
          openTimeRaw: baseMs,
          unit: 'MS',
          open: '100',
          high: '101',
          low: '99',
          close: '102',
        }),
        code: /INVALID_OHLC_INVARIANT/,
      },
      {
        name: 'OHLC invariant broken (low > open)',
        content: formatKlineRow({
          openTimeRaw: baseMs,
          unit: 'MS',
          open: '98',
          high: '105',
          low: '99',
          close: '100',
        }),
        code: /INVALID_OHLC_INVARIANT/,
      },
      {
        name: 'price <= 0',
        content: formatKlineRow({
          openTimeRaw: baseMs,
          unit: 'MS',
          open: '0',
          high: '100',
          low: '0',
          close: '100',
        }),
        code: /INVALID_PRICE/,
      },
      {
        name: 'volume < 0',
        content: formatKlineRow({
          openTimeRaw: baseMs,
          unit: 'MS',
          volume: '-1.5',
        }),
        code: /INVALID_VOLUME/,
      },
      {
        name: 'column count != 12',
        content: `${baseMs},100,101,99,100,10`,
        code: /INVALID_COLUMN_COUNT/,
      },
      {
        name: 'non-numeric value',
        content: formatKlineRow({
          openTimeRaw: baseMs,
          unit: 'MS',
          open: 'NaN',
        }),
        code: /INVALID_NUMERIC_VALUE/,
      },
    ];

    for (const tc of cases) {
      const dir = await makeTempDir();
      await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-07.csv'), tc.content + '\n', 'utf8');
      await expect(adapter.loadDirectory(dir), tc.name).rejects.toThrow(tc.code);
    }
  });

  it('(6) preserves 3-minute gap and existing MetaLabelBuilder marks crossing candidates as DATA_GAP', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 7, 1, 0, 0, 0);
    const lines: string[] = [];
    // Bars 0..9 continuous, skip 3 minutes (bars 10,11,12 missing), then bars 10..24 continuous
    for (let i = 0; i < 25; i++) {
      const minuteOffset = i < 10 ? i : i + 3;
      lines.push(formatKlineRow({ openTimeRaw: baseMs + minuteOffset * INTERVAL_MS, unit: 'MS' }));
    }
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-08.csv'), lines.join('\n') + '\n', 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);

    expect(res.candles).toHaveLength(25);
    expect(res.qualityReport.gaps).toHaveLength(1);
    expect(res.qualityReport.gaps[0].missing_bars).toBe(3);

    const labelBuilder = new MetaLabelBuilder(new ResearchCostModel());
    const makeCand = (idx: number) => ({
      candidate_id: `mc_pm_${idx}_LONG`,
      match_id: `pm_${idx}`,
      pattern_id: 'pat_test',
      pattern: 'UDU',
      direction: 'LONG' as const,
      candidate_timestamp_us: res.candles[idx].timestamps.event_time,
      candidate_candle_index: idx,
      instrument: 'BTC/USDT',
      interval: '1m',
      source_event_ids: [res.candles[idx].event_id],
    });

    // idx=2, H=5 -> window [2..8], strictly before gap at 9->10 => valid!
    const lblClean = labelBuilder.buildLabel(makeCand(2), 5, res.candles);
    expect(lblClean.is_valid).toBe(true);
    expect(lblClean.exclusion_reason).toBeNull();

    // idx=7, H=5 -> window [7..13], crosses gap 9->10 => DATA_GAP!
    const lblGap = labelBuilder.buildLabel(makeCand(7), 5, res.candles);
    expect(lblGap.is_valid).toBe(false);
    expect(lblGap.exclusion_reason).toBe('DATA_GAP');
    expect(lblGap.binary_meta_label).toBeNull();
  });

  it('(7) optional header is skipped and recorded in manifest & quality report (header_present)', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 8, 1, 0, 0, 0);
    const dataLines = Array.from({ length: 4 }, (_, i) =>
      formatKlineRow({ openTimeRaw: baseMs + i * INTERVAL_MS, unit: 'MS' }),
    );
    await fs.writeFile(
      path.join(dir, 'BTCUSDT-1m-2024-09.csv'),
      `${BINANCE_HEADER}\n${dataLines.join('\n')}\n`,
      'utf8',
    );

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);
    expect(res.candles).toHaveLength(4);
    expect(res.manifest.files[0].header_present).toBe(true);
    expect(res.qualityReport.files[0].header_present).toBe(true);
  });

  it('(8) close_time mismatches < 1% are reported; >= 1% throw INCONSISTENT_CLOSE_TIME', async () => {
    const baseMs = Date.UTC(2024, 9, 1, 0, 0, 0);
    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });

    // 1 mismatch in 120 rows = 0.833% (< 1%) -> succeeds and reports count=1
    const dirLow = await makeTempDir();
    const rowsLow = Array.from({ length: 120 }, (_, i) =>
      formatKlineRow({
        openTimeRaw: baseMs + i * INTERVAL_MS,
        unit: 'MS',
        closeTimeRaw: i === 50 ? baseMs + i * INTERVAL_MS + INTERVAL_MS : undefined, // off by +1ms
      }),
    );
    await fs.writeFile(path.join(dirLow, 'BTCUSDT-1m-2024-10.csv'), rowsLow.join('\n') + '\n', 'utf8');
    const resLow = await adapter.loadDirectory(dirLow);
    expect(resLow.manifest.files[0].close_time_mismatch_count).toBe(1);
    expect(resLow.qualityReport.total_close_time_mismatches).toBe(1);

    // 1 mismatch in 100 rows = 1.0% (>= 1%) -> throws INCONSISTENT_CLOSE_TIME
    const dirHigh = await makeTempDir();
    const rowsHigh = Array.from({ length: 100 }, (_, i) =>
      formatKlineRow({
        openTimeRaw: baseMs + i * INTERVAL_MS,
        unit: 'MS',
        closeTimeRaw: i === 10 ? baseMs + i * INTERVAL_MS + INTERVAL_MS : undefined,
      }),
    );
    await fs.writeFile(
      path.join(dirHigh, 'BTCUSDT-1m-2024-10.csv'),
      rowsHigh.join('\n') + '\n',
      'utf8',
    );
    await expect(adapter.loadDirectory(dirHigh)).rejects.toThrow(/INCONSISTENT_CLOSE_TIME/);
  });

  it('(9) DataQualityReport reports gaps, zero volume, zero trade_count, and >5% log-return spike (6%) + text summary', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 10, 1, 0, 0, 0);
    const rows: string[] = [];
    for (let i = 0; i < 12; i++) {
      const minuteOffset = i < 4 ? i : i + 2; // 2-minute gap before index 4
      const isSpike = i === 8;
      const close = isSpike ? (50000 * Math.exp(0.06)).toFixed(2) : i > 8 ? '53091.83' : '50000.00';
      const open = i > 8 ? '53091.83' : '50000.00';
      const high = isSpike ? '53200.00' : i > 8 ? '53150.00' : '50050.00';
      const low = i > 8 ? '53000.00' : '49950.00';
      rows.push(
        formatKlineRow({
          openTimeRaw: baseMs + minuteOffset * INTERVAL_MS,
          unit: 'MS',
          open,
          high,
          low,
          close,
          volume: i === 6 ? '0' : '10.0',
          quoteVolume: i === 6 ? '0' : '500000.0',
          tradeCount: i === 6 || i === 7 ? 0 : 20,
        }),
      );
    }
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2024-11.csv'), rows.join('\n') + '\n', 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);
    const q = res.qualityReport;

    expect(q.total_bars).toBe(12);
    expect(q.expected_bars_in_span).toBe(14);
    expect(q.missing_bars_total).toBe(2);
    expect(q.gaps).toHaveLength(1);
    expect(q.gaps[0].after_index).toBe(4);
    expect(q.zero_volume_count).toBe(1);
    expect(q.zero_volume_indices).toEqual([6]);
    expect(q.zero_trade_count).toBe(2);
    expect(q.zero_trade_indices).toEqual([6, 7]);
    expect(q.extreme_return_count).toBe(1);
    expect(q.extreme_returns[0].index).toBe(8);
    expect(Math.abs(q.extreme_returns[0].log_return)).toBeGreaterThan(0.05);
    expect(anomalyBars(res.candles)).toEqual([4, 6, 7]);

    const txt = formatDataQualityReportText(q);
    expect(txt).toContain('BTC/USDT');
    expect(txt).toContain('Gaps: 1');
    expect(txt).toContain('Zero volume bars: 1');
  });

  it('(10) exclusionZone computes exact 1500-bar coverage including overlapping anomalies and tail clamping', () => {
    // Isolated anomaly at index 100 in 10,000 bars => [100..1599] = 1500 bars (15%)
    const single = exclusionZone([100], 10_000, 1500);
    expect(single.excluded_bar_count).toBe(1500);
    expect(single.excluded_percent).toBeCloseTo(15.0, 10);

    // Overlapping anomalies at 100 and 600 => merged [100..2099] = 2000 bars (no double-counting!)
    const overlap = exclusionZone([600, 100, 600], 10_000, 1500);
    expect(overlap.excluded_bar_count).toBe(2000);
    expect(overlap.excluded_percent).toBeCloseTo(20.0, 10);

    // Tail clamping at 9500 in 10,000 bars => [9500..9999] = 500 bars
    const tail = exclusionZone([100, 9500], 10_000, 1500);
    expect(tail.excluded_bar_count).toBe(2000); // 1500 + 500
    expect(tail.excluded_indices[0]).toBe(100);
    expect(tail.excluded_indices[tail.excluded_indices.length - 1]).toBe(9999);
  });

  it('(11) dataset_identity changes on 1-byte mutation and stays identical across deterministic reloads; DEV/HOLDOUT partition identities', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 0, 1, 0, 0, 0);
    const f1 = path.join(dir, 'BTCUSDT-1m-2024-01.csv');
    const f2 = path.join(dir, 'BTCUSDT-1m-2024-02.csv');
    const c1 = formatKlineRow({ openTimeRaw: baseMs, unit: 'MS', close: '50010.00' }) + '\n';
    const c2 = formatKlineRow({ openTimeRaw: baseMs + INTERVAL_MS, unit: 'MS', close: '50020.00' }) + '\n';
    await fs.writeFile(f1, c1, 'utf8');
    await fs.writeFile(f2, c2, 'utf8');

    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const r1 = await adapter.loadDirectory(dir);
    const r2 = await adapter.loadDirectory(dir);
    expect(r1.manifest.dataset_identity_raw).toBe(r2.manifest.dataset_identity_raw);
    expect(r1.manifest.dataset_identity_raw).toMatch(/^[a-f0-9]{64}$/);

    // Partition identities (D2)
    const devId = computePartitionDatasetIdentity({
      dataset_identity_raw: r1.manifest.dataset_identity_raw,
      partition: 'DEV',
      start_time_us_inclusive: r1.candles[0].start_time,
      end_time_us_exclusive: r1.candles[1].start_time,
      excluded_holdout_sha256: r1.manifest.files[1].sha256_raw,
    });
    const holdId = computePartitionDatasetIdentity({
      dataset_identity_raw: r1.manifest.dataset_identity_raw,
      partition: 'HOLDOUT',
      start_time_us_inclusive: r1.candles[1].start_time,
      end_time_us_exclusive: r1.candles[1].end_time,
    });
    expect(devId).not.toBe(holdId);
    expect(devId).toMatch(/^[a-f0-9]{64}$/);

    // 1-byte mutation ('50020.00' -> '50020.01') MUST change dataset_identity_raw
    await fs.writeFile(
      f2,
      formatKlineRow({ openTimeRaw: baseMs + INTERVAL_MS, unit: 'MS', close: '50020.01' }) + '\n',
      'utf8',
    );
    const r3 = await adapter.loadDirectory(dir);
    expect(r3.manifest.dataset_identity_raw).not.toBe(r1.manifest.dataset_identity_raw);
  });

  it('(12) holdout seal: LOCKED rejects holdout file AND candle >= holdout_start; 1st unlock OK; 2nd unlock -> INVALID_HOLDOUT_REOPENED', async () => {
    const dir = await makeTempDir();
    const baseMs = Date.UTC(2024, 0, 1, 0, 0, 0);
    const devFile = 'BTCUSDT-1m-2024-01.csv';
    const holdFile = 'BTCUSDT-1m-2024-02.csv';
    await fs.writeFile(
      path.join(dir, devFile),
      Array.from({ length: 5 }, (_, i) =>
        formatKlineRow({ openTimeRaw: baseMs + i * INTERVAL_MS, unit: 'MS' }),
      ).join('\n') + '\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(dir, holdFile),
      Array.from({ length: 5 }, (_, i) =>
        formatKlineRow({ openTimeRaw: baseMs + (5 + i) * INTERVAL_MS, unit: 'MS' }),
      ).join('\n') + '\n',
      'utf8',
    );

    const adapterNoLock = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const full = await adapterNoLock.loadDirectory(dir);
    const holdStartUs = full.candles[5].start_time;
    const holdEndUs = full.candles[9].end_time;
    const preregSha = 'a'.repeat(64);

    const lockPath = path.join(dir, 'holdout_lock.json');
    const lock = createHoldoutLock({
      locked_at_utc: '2026-12-06T00:00:00.000Z',
      dataset_identity_raw: full.manifest.dataset_identity_raw,
      dev_end_time_us_exclusive: holdStartUs,
      holdout_start_time_us_inclusive: holdStartUs,
      holdout_end_time_us_exclusive: holdEndUs,
      holdout_files: [
        { filename: holdFile, sha256_raw: full.manifest.files[1].sha256_raw },
      ],
      preregistration_sha256: preregSha,
    });
    await writeHoldoutLock(lockPath, lock);

    const lockedAdapter = new ExchangeKlineCsvAdapter({
      instrument: 'BTC/USDT',
      interval: '1m',
      holdoutLockPath: lockPath,
    });

    // (i) Direct loading of directory containing holdout file is REJECTED
    await expect(lockedAdapter.loadDirectory(dir)).rejects.toThrow(/HOLDOUT_ACCESS_DENIED/);
    // Loading ONLY dev file succeeds while LOCKED
    const devOnly = await lockedAdapter.loadFiles([path.join(dir, devFile)]);
    expect(devOnly.candles).toHaveLength(5);
    expect(devOnly.holdoutStatus).toBe('LOCKED');

    // (ii) Candle with start_time >= holdout_start inside an UNLISTED filename is ALSO REJECTED
    const sneakyFile = path.join(dir, 'BTCUSDT-1m-2024-99.csv');
    await fs.writeFile(
      sneakyFile,
      formatKlineRow({ openTimeRaw: baseMs + 6 * INTERVAL_MS, unit: 'MS' }) + '\n',
      'utf8',
    );
    await expect(lockedAdapter.loadFiles([sneakyFile])).rejects.toThrow(/HOLDOUT_ACCESS_DENIED/);
    await fs.rm(sneakyFile);

    // Wrong preregistration hash fails unlock
    await expect(
      unlockHoldout(lockPath, {
        unlocked_at_utc: '2026-12-07T00:00:00.000Z',
        git_commit: 'b'.repeat(40),
        reason: 'wrong prereg',
        expected_preregistration_sha256: 'f'.repeat(64),
      }),
    ).rejects.toThrow(/PREREGISTRATION_HASH_MISMATCH/);

    // 1st unlock -> UNLOCKED_ONCE, reading holdout succeeds
    const afterUnlock1 = await unlockHoldout(lockPath, {
      unlocked_at_utc: '2026-12-07T00:00:00.000Z',
      git_commit: 'b'.repeat(40),
      reason: 'single pre-registered evaluation',
      expected_preregistration_sha256: preregSha,
    });
    expect(afterUnlock1.status).toBe('UNLOCKED_ONCE');
    expect(afterUnlock1.unlock_count).toBe(1);
    expect(afterUnlock1.unlock_audit).toHaveLength(1);

    const loadedOnce = await lockedAdapter.loadDirectory(dir);
    expect(loadedOnce.candles).toHaveLength(10);
    expect(loadedOnce.holdoutStatus).toBe('UNLOCKED_ONCE');

    // 2nd unlock -> INVALID_HOLDOUT_REOPENED
    const afterUnlock2 = await unlockHoldout(lockPath, {
      unlocked_at_utc: '2026-12-08T00:00:00.000Z',
      git_commit: 'c'.repeat(40),
      reason: 'second reopen attempt',
    });
    expect(afterUnlock2.status).toBe('INVALID_HOLDOUT_REOPENED');
    expect(afterUnlock2.unlock_count).toBe(2);
    expect(afterUnlock2.unlock_audit).toHaveLength(2);

    const persisted = await readHoldoutLock(lockPath);
    expect(persisted.status).toBe('INVALID_HOLDOUT_REOPENED');
  });

  it('(13) memory bound: streams synthetic 200,000-bar CSV fixture cleanly and reports peak RSS', async () => {
    const dir = await makeTempDir();
    const csvPath = path.join(dir, 'BTCUSDT-1m-2024-01.csv');
    const baseMs = Date.UTC(2024, 0, 1, 0, 0, 0);
    const totalRows = 200_000;

    // Write 200k synthetic rows in chunks without allocating one giant string
    const ws = fss.createWriteStream(csvPath, { encoding: 'utf8' });
    const CHUNK = 5_000;
    for (let start = 0; start < totalRows; start += CHUNK) {
      let buf = '';
      const end = Math.min(totalRows, start + CHUNK);
      for (let i = start; i < end; i++) {
        const ot = baseMs + i * INTERVAL_MS;
        buf += `${ot},50000.00,50020.00,49980.00,50005.00,10.50, ${ot + INTERVAL_MS - 1},525052.50,25,5.25,262526.25,0\n`.replace(
          ', ',
          ',',
        );
      }
      if (!ws.write(buf)) {
        await new Promise<void>((resolve) => ws.once('drain', resolve));
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.end(() => resolve());
      ws.on('error', reject);
    });

    const rssBeforeMB = process.memoryUsage().rss / 1048576;
    const adapter = new ExchangeKlineCsvAdapter({ instrument: 'BTC/USDT', interval: '1m' });
    const res = await adapter.loadDirectory(dir);
    const rssAfterMB = process.memoryUsage().rss / 1048576;
    const peakRssMB = Math.max(rssBeforeMB, rssAfterMB);

    expect(res.candles).toHaveLength(totalRows);
    expect(res.qualityReport.gaps).toHaveLength(0);
    expect(res.manifest.files[0].row_count).toBe(totalRows);
    expect(peakRssMB).toBeLessThan(1500);
    console.log(
      `[5.2a MEM] 200k bars loaded | rssBefore=${rssBeforeMB.toFixed(1)} MB | rssAfter=${rssAfterMB.toFixed(1)} MB`,
    );
  }, 60_000);
});
