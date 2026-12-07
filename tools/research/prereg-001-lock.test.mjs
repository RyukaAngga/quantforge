import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
  formatEpochUsUtc,
} from '../../services/market-data/dist/index.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCK_PATH = path.join(REPO_ROOT, 'research', 'preregistration', 'holdout_lock.json');
const PREREG_PATH = path.join(REPO_ROOT, 'research', 'preregistration', 'PREREG-001.md');

const tempDirs = [];

async function makeTempDir() {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'qf_prereg001_lock_'));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('PREREG-001 & holdout_lock.json Integrity (Synthetic Zero-Byte Seal Verification)', () => {
  it('validates holdout_lock.json schema, epoch bounds, and PREREG-001.md SHA-256 binding', async () => {
    const lock = await readHoldoutLock(LOCK_PATH);
    const preregBytes = await fs.readFile(PREREG_PATH);
    const preregSha = createHash('sha256').update(preregBytes).digest('hex');

    expect(lock.lock_schema_version).toBe('holdout-lock-v1.0.0');
    expect(lock.status).toBe('LOCKED');
    expect(lock.unlock_count).toBe(0);
    expect(lock.unlock_audit).toEqual([]);
    expect(lock.preregistration_sha256).toBe(preregSha);
    expect(lock.dataset_identity_raw).toBe(
      '56530593f9961ab437257ae039f7c198b75a0fd35d6dd5a18ce06bd3fab732bd',
    );

    // Independent epoch checks (civil-date UTC formatter + Date.UTC)
    expect(lock.dev_end_time_us_exclusive).toBe(Date.UTC(2026, 6, 31, 0, 0, 0) * 1000);
    expect(formatEpochUsUtc(lock.dev_end_time_us_exclusive)).toBe('2026-07-31T00:00:00.000000Z');

    expect(lock.holdout_start_time_us_inclusive).toBe(Date.UTC(2026, 7, 1, 0, 0, 0) * 1000);
    expect(formatEpochUsUtc(lock.holdout_start_time_us_inclusive)).toBe('2026-08-01T00:00:00.000000Z');

    expect(lock.holdout_end_time_us_exclusive).toBe(Date.UTC(2026, 10, 1, 0, 0, 0) * 1000);
    expect(formatEpochUsUtc(lock.holdout_end_time_us_exclusive)).toBe('2026-11-01T00:00:00.000000Z');

    expect(lock.holdout_files.map((f) => f.filename)).toEqual([
      'BTCUSDT-1m-2026-08.csv',
      'BTCUSDT-1m-2026-09.csv',
      'BTCUSDT-1m-2026-10.csv',
    ]);
  });

  it('rejects synthetic BTCUSDT-1m-2026-08.csv with HOLDOUT_ACCESS_DENIED before reading 0 bytes', async () => {
    const dir = await makeTempDir();
    const syntheticHoldout = path.join(dir, 'BTCUSDT-1m-2026-08.csv');
    await fs.writeFile(
      syntheticHoldout,
      '1785542400000000,50000.00,50010.00,49990.00,50005.00,10.00,1785542459999999,500050.00,20,5.00,250025.00,0\n',
      'utf8',
    );

    let streamsOpened = 0;
    let bytesRead = 0;
    const origCreate = fss.createReadStream;

    const adapter = new ExchangeKlineCsvAdapter({
      interval: '1m',
      holdoutLockPath: LOCK_PATH,
      readStreamFactory: (fp, opts) => {
        streamsOpened++;
        const s = origCreate(fp, opts);
        s.on('data', (c) => {
          bytesRead += Buffer.isBuffer(c) ? c.byteLength : Buffer.byteLength(c);
        });
        return s;
      },
    });

    await expect(adapter.loadDirectory(dir)).rejects.toThrow(/HOLDOUT_ACCESS_DENIED/);
    expect(streamsOpened).toBe(0);
    expect(bytesRead).toBe(0);
  });
});
