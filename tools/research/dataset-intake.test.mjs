import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_REPO_ROOT,
  FORBIDDEN_HOLDOUT_START_US,
  isPathInsideRepo,
  runDatasetIntake,
  assertNoForbiddenPriceKeys,
} from './dataset-intake.mjs';

const TOOL_PATH = fileURLToPath(new URL('./dataset-intake.mjs', import.meta.url));
const INTERVAL_MS = 60_000;
const INTERVAL_US = 60_000_000;
const BINANCE_HEADER =
  'open_time,open,high,low,close,volume,close_time,quote_asset_volume,number_of_trades,taker_buy_base_asset_volume,taker_buy_quote_asset_volume,ignore';

const tempDirs = [];

async function makeTempDir(prefix = 'qf_intake_test_') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function row({
  openTime,
  unit = 'MS',
  open = '50123.45',
  high = '50234.56',
  low = '50012.34',
  close = '50123.45',
  volume = '10.00',
  quoteVol = '501234.50',
  trades = 25,
}) {
  const closeTime = unit === 'MS' ? openTime + 59_999 : openTime + 59_999_999;
  return `${openTime},${open},${high},${low},${close},${volume},${closeTime},${quoteVol},${trades},5.00,250617.25,0`;
}

describe('tools/research/dataset-intake.mjs — Guards (B1) & Price Redaction (B2)', () => {
  it('B1(a): rejects --dir containing "holdout" (case-insensitive) before accessing files', async () => {
    const base = await makeTempDir();
    const holdDir = path.join(base, 'my-HoldOut-csv');
    const outDir = path.join(base, 'reports');
    await fs.mkdir(holdDir, { recursive: true });

    await expect(runDatasetIntake({ dir: holdDir, out: outDir, interval: '1m' })).rejects.toThrow(
      /HOLDOUT_PATH_REJECTED/,
    );
    expect(fss.existsSync(outDir)).toBe(false);
  });

  it('B1(b): rejects directory containing any CSV with month >= 2026-08 (2026-08, 2026-09, 2026-10, 2027-01) without writing output', async () => {
    for (const ym of ['2026-08', '2026-09', '2026-10', '2027-01']) {
      const base = await makeTempDir();
      const dataDir = path.join(base, 'dev-csv');
      const outDir = path.join(base, 'reports');
      await fs.mkdir(dataDir, { recursive: true });
      // Write corrupt non-CSV payload to also prove contents are NEVER parsed when filename is rejected
      await fs.writeFile(path.join(dataDir, `BTCUSDT-1m-${ym}.csv`), 'UNPARSEABLE_MUST_NOT_OPEN\n', 'utf8');

      await expect(runDatasetIntake({ dir: dataDir, out: outDir, interval: '1m' })).rejects.toThrow(
        /HOLDOUT_MONTH_REJECTED/,
      );
      expect(fss.existsSync(outDir)).toBe(false);
    }
  });

  it('B1(c): rejects CSV named < 2026-08 if it contains a candle with start_time >= 2026-08-01T00:00:00Z', async () => {
    const base = await makeTempDir();
    const dataDir = path.join(base, 'dev-csv');
    const outDir = path.join(base, 'reports');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(
      path.join(dataDir, 'BTCUSDT-1m-2026-07.csv'),
      [
        row({ openTime: FORBIDDEN_HOLDOUT_START_US - INTERVAL_US, unit: 'US' }),
        row({ openTime: FORBIDDEN_HOLDOUT_START_US, unit: 'US' }),
      ].join('\n') + '\n',
      'utf8',
    );

    await expect(runDatasetIntake({ dir: dataDir, out: outDir, interval: '1m' })).rejects.toThrow(
      /HOLDOUT_TIMESTAMP_REJECTED/,
    );
    expect(fss.existsSync(outDir)).toBe(false);
  });

  it('B1(d): rejects --out inside repository root (exact root and nested subpath), allows sibling prefix path outside repo', async () => {
    const base = await makeTempDir();
    const dataDir = path.join(base, 'dev-csv');
    await fs.mkdir(dataDir, { recursive: true });

    expect(isPathInsideRepo(DEFAULT_REPO_ROOT, DEFAULT_REPO_ROOT)).toBe(true);
    expect(isPathInsideRepo(path.join(DEFAULT_REPO_ROOT, 'reports-inside'), DEFAULT_REPO_ROOT)).toBe(true);
    expect(isPathInsideRepo(`${DEFAULT_REPO_ROOT}-external-reports`, DEFAULT_REPO_ROOT)).toBe(false);

    await expect(
      runDatasetIntake({
        dir: dataDir,
        out: path.join(DEFAULT_REPO_ROOT, 'tmp-forbidden-reports'),
        interval: '1m',
      }),
    ).rejects.toThrow(/OUT_INSIDE_REPO_REJECTED/);
  });

  it('B1(e): exits with clear DATA_DIR_NOT_FOUND message instructing owner to restore dev-csv', async () => {
    const base = await makeTempDir();
    const missingDir = path.join(base, 'missing-dev-csv');
    const outDir = path.join(base, 'reports');

    await expect(runDatasetIntake({ dir: missingDir, out: outDir, interval: '1m' })).rejects.toThrow(
      /DATA_DIR_NOT_FOUND[\s\S]*restore dev-csv/i,
    );
    expect(fss.existsSync(outDir)).toBe(false);
  });

  it('B2: runs via CLI on synthetic MS+US fixture, writes manifest + JSON + TXT, and STRICTLY redacts ALL price fields', async () => {
    const base = await makeTempDir();
    const dataDir = path.join(base, 'dev-csv');
    const outDir = path.join(base, 'reports');
    await fs.mkdir(dataDir, { recursive: true });

    // Distinct sentinel prices so any accidental leak into JSON/TXT/stdout is caught verbatim
    const decStartMs = Date.UTC(2024, 11, 31, 23, 57, 0); // 2024-12-31T23:57:00Z
    const decLines = [
      BINANCE_HEADER,
      row({ openTime: decStartMs, unit: 'MS', open: '88111.11', high: '88222.22', low: '88000.00', close: '88111.11' }),
      // Zero volume + zero trades bar
      row({ openTime: decStartMs + INTERVAL_MS, unit: 'MS', open: '88111.11', high: '88111.11', low: '88111.11', close: '88111.11', volume: '0.00', quoteVol: '0.00', trades: 0 }),
      // +6.5% extreme return spike (ln(94032.45 / 88111.11) ≈ 0.06503)
      row({ openTime: decStartMs + 2 * INTERVAL_MS, unit: 'MS', open: '88111.11', high: '94555.55', low: '88111.11', close: '94032.45', volume: '99.00', quoteVol: '9000000.00', trades: 500 }),
    ];

    const janStartUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000; // continuous across year boundary
    const janLines = [
      row({ openTime: janStartUs, unit: 'US', open: '94032.45', high: '94100.00', low: '93999.00', close: '94050.00' }),
      // Gap #1: 2 missing bars (00:01, 00:02)
      row({ openTime: janStartUs + 3 * INTERVAL_US, unit: 'US', open: '94050.00', high: '94100.00', low: '94000.00', close: '94060.00' }),
      // Gap #2: 5 missing bars (00:04..00:08) -> must rank #1 in top_10_longest_gaps
      row({ openTime: janStartUs + 9 * INTERVAL_US, unit: 'US', open: '94060.00', high: '94100.00', low: '94010.00', close: '94070.00' }),
    ];

    await fs.writeFile(path.join(dataDir, 'BTCUSDT-1m-2024-12.csv'), decLines.join('\n') + '\n', 'utf8');
    await fs.writeFile(path.join(dataDir, 'BTCUSDT-1m-2025-01.csv'), janLines.join('\n') + '\n', 'utf8');

    const stdout = execFileSync(
      process.execPath,
      [TOOL_PATH, '--dir', dataDir, '--out', outDir, '--interval', '1m'],
      { encoding: 'utf8' },
    );

    const manifestRaw = await fs.readFile(path.join(outDir, 'dataset_manifest.json'), 'utf8');
    const reportJsonRaw = await fs.readFile(path.join(outDir, 'data_quality_report.json'), 'utf8');
    const reportTxtRaw = await fs.readFile(path.join(outDir, 'data_quality_report.txt'), 'utf8');

    const manifest = JSON.parse(manifestRaw);
    const report = JSON.parse(reportJsonRaw);

    expect(manifest.instrument).toBe('BTC/USDT');
    expect(manifest.files).toHaveLength(2);
    expect(manifest.files[0].source_timestamp_unit).toBe('MS');
    expect(manifest.files[0].header_present).toBe(true);
    expect(manifest.files[1].source_timestamp_unit).toBe('US');
    expect(manifest.files[1].header_present).toBe(false);
    expect(manifest.dataset_identity_raw).toMatch(/^[a-f0-9]{64}$/);

    expect(report.price_redacted).toBe(true);
    expect(report.total_bars).toBe(6);
    expect(report.gap_count).toBe(2);
    expect(report.missing_bars_total).toBe(7);
    expect(report.top_10_longest_gaps[0].missing_bars).toBe(5);
    expect(report.top_10_longest_gaps[1].missing_bars).toBe(2);
    expect(report.zero_volume_count).toBe(1);
    expect(report.zero_trade_count).toBe(1);

    // STRICT PRICE REDACTION: extreme_returns retains ONLY index, start_time_us, start_utc, log_return
    expect(report.extreme_return_count).toBe(1);
    expect(Object.keys(report.extreme_returns[0]).sort()).toEqual([
      'index',
      'log_return',
      'start_time_us',
      'start_utc',
    ]);
    expect(report.extreme_returns[0].index).toBe(2);
    expect(report.extreme_returns[0].start_utc).toBe('2024-12-31T23:59:00.000000Z');
    expect(report.extreme_returns[0].log_return).toBeGreaterThan(0.05);

    // Self-check helper rejects forbidden keys
    expect(() => assertNoForbiddenPriceKeys({ prev_close: 1 })).toThrow(/PRICE_REDACTION_VIOLATION/);
    expect(() => assertNoForbiddenPriceKeys({ nested: [{ close: 1 }] })).toThrow(
      /PRICE_REDACTION_VIOLATION/,
    );

    // Sentinel price literals and forbidden key names MUST NOT appear anywhere in report JSON, TXT, manifest, or stdout
    for (const sentinel of ['88111', '88222', '88000', '94032', '94555', '93999', '94050', '94060', '94070', 'prev_close', '"close"']) {
      expect(reportJsonRaw).not.toContain(sentinel);
      expect(reportTxtRaw).not.toContain(sentinel);
      expect(manifestRaw).not.toContain(sentinel);
      expect(stdout).not.toContain(sentinel);
    }
  });
});
