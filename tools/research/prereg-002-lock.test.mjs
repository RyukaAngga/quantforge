import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import * as path from 'node:path';

describe('PREREG-002 Lock Integrity (holdout_lock_002.json <-> PREREG-002.md)', () => {
  it('matches exact SHA-256 of PREREG-002.md and keeps both holdout locks LOCKED (unlock_count=0)', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const docBuf = fs.readFileSync(path.join(repoRoot, 'research/preregistration/PREREG-002.md'));
    const actualSha = crypto.createHash('sha256').update(docBuf).digest('hex');

    const lock001 = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'research/preregistration/holdout_lock.json'), 'utf8'),
    );
    const lock002 = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'research/preregistration/holdout_lock_002.json'), 'utf8'),
    );

    expect(lock002.preregistration_sha256).toBe(actualSha);
    expect(lock002.status).toBe('LOCKED');
    expect(lock002.unlock_count).toBe(0);
    expect(lock001.status).toBe('LOCKED');
    expect(lock001.unlock_count).toBe(0);
    expect(lock002.holdout_files).toEqual(lock001.holdout_files);
  });
});
