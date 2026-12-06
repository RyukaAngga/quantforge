import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ExchangeKlineCsvAdapter,
  DEFAULT_KLINE_INSTRUMENT,
  createHoldoutLock,
  writeHoldoutLock,
} from '../../services/market-data/src/index.js';

/**
 * Phase 5.2a Closure Audit Tests (A1):
 *   (i)   Hold-out file seal: misplaced BTCUSDT-1m-2026-08.csv rejected BEFORE reading any byte
 *         (non-vacuous spy + byte counter === 0), and renamed/unlisted file carrying candle >= holdout_start rejected.
 *   (ii)  Exact close_time mismatch boundary: 0.99% (99/10,000) passes & recorded; 1.00% (100/10,000) throws
 *         INCONSISTENT_CLOSE_TIME for both MS (open + 59_999) and US (open + 59_999_999).
 *         NOTE: close_time == open_time + 59_999 (MS) / open_time + 59_999_999 (US) is an ASSUMPTION about
 *         exchange Vision 1m archive CSV formatting (inclusive end-of-minute tick minus 1 source timestamp unit).
 *   (iii) Default instrument option follows repository convention ('BTC/USDT') and supports explicit override.
 */

const INTERVAL_MS = 60_000;
const INTERVAL_US = 60_000_000;

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'qf_52a_a1_'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function buildRow(openTimeRaw: number, unit: 'MS' | 'US', closeTimeOverride?: number): string {
  // Archive format ASSUMPTION: MS close_time = open + 59_999; US close_time = open + 59_999_999
  const expectedClose = unit === 'MS' ? openTimeRaw + 59_999 : openTimeRaw + 59_999_999;
  const closeTime = closeTimeOverride ?? expectedClose;
  return `${openTimeRaw},50000.00,50010.00,49990.00,50005.00,10.00,${closeTime},500050.00,20,5.00,250025.00,0`;
}

describe('Phase 5.2a Closure Audit (A1)', () => {
  it('A1(i): misplaced BTCUSDT-1m-2026-08.csv rejected with HOLDOUT_ACCESS_DENIED before reading 0 bytes; unlisted file with candle >= holdout_start rejected', async () => {
    const dir = await makeTempDir();
    // Synthetic timestamps around 2026-07-31T23:55Z .. 2026-08-01T00:04Z (US, 16-digit)
    const devStartUs = Date.UTC(2026, 6, 31, 23, 55, 0) * 1000;
    const holdStartUs = Date.UTC(2026, 7, 1, 0, 0, 0) * 1000;
    const holdEndUs = holdStartUs + 5 * INTERVAL_US;

    const devFilename = 'BTCUSDT-1m-2026-07.csv';
    const holdFilename = 'BTCUSDT-1m-2026-08.csv';
    const devPath = path.join(dir, devFilename);
    const holdPath = path.join(dir, holdFilename);

    await fs.writeFile(
      devPath,
      Array.from({ length: 5 }, (_, i) => buildRow(devStartUs + i * INTERVAL_US, 'US')).join('\n') + '\n',
      'utf8',
    );
    await fs.writeFile(
      holdPath,
      Array.from({ length: 5 }, (_, i) => buildRow(holdStartUs + i * INTERVAL_US, 'US')).join('\n') + '\n',
      'utf8',
    );

    const lockPath = path.join(dir, 'holdout_lock.json');
    const lock = createHoldoutLock({
      locked_at_utc: '2026-08-01T00:00:00.000Z',
      dataset_identity_raw: '1'.repeat(64),
      dev_end_time_us_exclusive: holdStartUs,
      holdout_start_time_us_inclusive: holdStartUs,
      holdout_end_time_us_exclusive: holdEndUs,
      holdout_files: [{ filename: holdFilename, sha256_raw: '2'.repeat(64) }],
      preregistration_sha256: '3'.repeat(64),
    });
    await writeHoldoutLock(lockPath, lock);

    // Non-vacuous stream factory spy + exact byte counter
    const openedBasenames: string[] = [];
    let bytesReadTotal = 0;
    let bytesReadHoldout = 0;
    const origCreateReadStream = fss.createReadStream;
    const trackedReadStream = (filePath: string, options?: { highWaterMark?: number }) => {
      const base = path.basename(filePath);
      openedBasenames.push(base);
      const stream = origCreateReadStream(filePath, options);
      stream.on('data', (chunk: string | Buffer) => {
        const len = Buffer.isBuffer(chunk) ? chunk.byteLength : Buffer.byteLength(chunk);
        bytesReadTotal += len;
        if (base === holdFilename) bytesReadHoldout += len;
      });
      return stream;
    };

    const lockedAdapter = new ExchangeKlineCsvAdapter({
      interval: '1m',
      holdoutLockPath: lockPath,
      readStreamFactory: trackedReadStream,
    });

    // (a) Misplaced BTCUSDT-1m-2026-08.csv inside directory -> rejected BEFORE opening/reading ANY file (0 bytes)
    await expect(lockedAdapter.loadDirectory(dir)).rejects.toThrow(/HOLDOUT_ACCESS_DENIED/);
    expect(openedBasenames).toEqual([]);
    expect(bytesReadHoldout).toBe(0);
    expect(bytesReadTotal).toBe(0);

    // Direct loadFiles([holdPath]) also reads 0 bytes
    await expect(lockedAdapter.loadFiles([holdPath])).rejects.toThrow(/HOLDOUT_ACCESS_DENIED/);
    expect(openedBasenames).toEqual([]);
    expect(bytesReadHoldout).toBe(0);
    expect(bytesReadTotal).toBe(0);

    // Positive non-vacuous control: reading DEV-only file invokes spy and counts > 0 bytes
    const devResult = await lockedAdapter.loadFiles([devPath]);
    expect(devResult.candles).toHaveLength(5);
    expect(openedBasenames).toEqual([devFilename]);
    expect(bytesReadTotal).toBeGreaterThan(0);
    expect(bytesReadHoldout).toBe(0);

    // (b) Different (unlisted) filename containing a candle at/after holdout_start -> rejected
    const disguisedExactDir = await makeTempDir();
    const disguisedExactPath = path.join(disguisedExactDir, 'BTCUSDT-1m-2026-07.csv');
    await fs.writeFile(
      disguisedExactPath,
      [
        buildRow(devStartUs + 3 * INTERVAL_US, 'US'),
        buildRow(devStartUs + 4 * INTERVAL_US, 'US'),
        buildRow(holdStartUs, 'US'), // exact boundary === holdout_start_time_us_inclusive
      ].join('\n') + '\n',
      'utf8',
    );
    await expect(lockedAdapter.loadDirectory(disguisedExactDir)).rejects.toThrow(
      /HOLDOUT_ACCESS_DENIED/,
    );

    const disguisedAfterPath = path.join(disguisedExactDir, 'BTCUSDT-1m-2026-06.csv');
    await fs.writeFile(
      disguisedAfterPath,
      buildRow(holdStartUs + 2 * INTERVAL_US, 'US') + '\n',
      'utf8',
    );
    await expect(lockedAdapter.loadFiles([disguisedAfterPath])).rejects.toThrow(
      /HOLDOUT_ACCESS_DENIED/,
    );
  });

  it('A1(ii): exact close_time mismatch boundary — 0.99% (99/10000) passes & recorded; 1.00% (100/10000) throws INCONSISTENT_CLOSE_TIME for MS (open+59_999) and US (open+59_999_999)', async () => {
    const adapter = new ExchangeKlineCsvAdapter({ interval: '1m' });
    const TOTAL = 10_000;

    // 1) MS fixture (assumed close_time = open + 59_999)
    const baseMs = Date.UTC(2024, 10, 1, 0, 0, 0); // 1730419200000 (13 digits)
    const dirMsOk = await makeTempDir();
    const rowsMs99: string[] = new Array(TOTAL);
    for (let i = 0; i < TOTAL; i++) {
      const ot = baseMs + i * INTERVAL_MS;
      rowsMs99[i] = buildRow(ot, 'MS', i < 99 ? ot + 60_000 : undefined); // 99/10000 = 0.99%
    }
    await fs.writeFile(path.join(dirMsOk, 'BTCUSDT-1m-2024-11.csv'), rowsMs99.join('\n') + '\n', 'utf8');
    const resMs99 = await adapter.loadDirectory(dirMsOk);
    expect(resMs99.manifest.files[0].source_timestamp_unit).toBe('MS');
    expect(resMs99.manifest.files[0].row_count).toBe(TOTAL);
    expect(resMs99.manifest.files[0].close_time_mismatch_count).toBe(99);
    expect(resMs99.qualityReport.total_close_time_mismatches).toBe(99);

    const dirMsFail = await makeTempDir();
    rowsMs99[99] = buildRow(baseMs + 99 * INTERVAL_MS, 'MS', baseMs + 99 * INTERVAL_MS + 60_000); // 100/10000 = 1.00%
    await fs.writeFile(path.join(dirMsFail, 'BTCUSDT-1m-2024-11.csv'), rowsMs99.join('\n') + '\n', 'utf8');
    await expect(adapter.loadDirectory(dirMsFail)).rejects.toThrow(/INCONSISTENT_CLOSE_TIME/);

    // 2) US fixture (assumed close_time = open + 59_999_999)
    const baseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000; // 1735689600000000 (16 digits)
    const dirUsOk = await makeTempDir();
    const rowsUs99: string[] = new Array(TOTAL);
    for (let i = 0; i < TOTAL; i++) {
      const ot = baseUs + i * INTERVAL_US;
      rowsUs99[i] = buildRow(ot, 'US', i < 99 ? ot + 60_000_000 : undefined); // 99/10000 = 0.99%
    }
    await fs.writeFile(path.join(dirUsOk, 'BTCUSDT-1m-2025-01.csv'), rowsUs99.join('\n') + '\n', 'utf8');
    const resUs99 = await adapter.loadDirectory(dirUsOk);
    expect(resUs99.manifest.files[0].source_timestamp_unit).toBe('US');
    expect(resUs99.manifest.files[0].row_count).toBe(TOTAL);
    expect(resUs99.manifest.files[0].close_time_mismatch_count).toBe(99);
    expect(resUs99.qualityReport.total_close_time_mismatches).toBe(99);

    const dirUsFail = await makeTempDir();
    rowsUs99[99] = buildRow(baseUs + 99 * INTERVAL_US, 'US', baseUs + 99 * INTERVAL_US + 60_000_000); // 100/10000 = 1.00%
    await fs.writeFile(path.join(dirUsFail, 'BTCUSDT-1m-2025-01.csv'), rowsUs99.join('\n') + '\n', 'utf8');
    await expect(adapter.loadDirectory(dirUsFail)).rejects.toThrow(/INCONSISTENT_CLOSE_TIME/);
  });

  it('A1(iii): instrument constructor option defaults to repo convention "BTC/USDT" and supports explicit override', async () => {
    expect(DEFAULT_KLINE_INSTRUMENT).toBe('BTC/USDT');

    const dir = await makeTempDir();
    const baseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
    await fs.writeFile(path.join(dir, 'BTCUSDT-1m-2025-01.csv'), buildRow(baseUs, 'US') + '\n', 'utf8');

    // No args constructor -> defaults to 'BTC/USDT'
    const defaultAdapter = new ExchangeKlineCsvAdapter();
    const resDefault = await defaultAdapter.loadDirectory(dir);
    expect(resDefault.manifest.instrument).toBe('BTC/USDT');
    expect(resDefault.qualityReport.instrument).toBe('BTC/USDT');
    expect(resDefault.candles[0].instrument).toBe('BTC/USDT');
    expect(resDefault.candles[0].event_id).toBe(`kline_BTC/USDT_1m_${baseUs}`);

    // Partial options without instrument -> defaults to 'BTC/USDT'
    const partialAdapter = new ExchangeKlineCsvAdapter({ interval: '1m' });
    const resPartial = await partialAdapter.loadDirectory(dir);
    expect(resPartial.manifest.instrument).toBe('BTC/USDT');

    // Explicit override
    const customAdapter = new ExchangeKlineCsvAdapter({ instrument: 'ETH/USDT', interval: '1m' });
    const resCustom = await customAdapter.loadDirectory(dir);
    expect(resCustom.manifest.instrument).toBe('ETH/USDT');
    expect(resCustom.candles[0].instrument).toBe('ETH/USDT');
    expect(resCustom.candles[0].event_id).toBe(`kline_ETH/USDT_1m_${baseUs}`);
  });
});
