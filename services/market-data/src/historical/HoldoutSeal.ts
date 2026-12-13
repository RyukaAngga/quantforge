import * as fs from 'node:fs/promises';
import * as fss from 'node:fs';
import * as path from 'node:path';
import { compareIdentifier, sha256FileStream } from './CanonicalHashUtils.js';

export const HOLDOUT_LOCK_SCHEMA_VERSION = 'holdout-lock-v1.0.0' as const;

export type HoldoutLockStatus = 'LOCKED' | 'UNLOCKED_ONCE' | 'INVALID_HOLDOUT_REOPENED';

export interface HoldoutFileEntry {
  readonly filename: string;
  readonly sha256_raw: string;
}

export interface HoldoutUnlockAuditEntry {
  readonly unlock_seq: number;
  readonly unlocked_at_utc: string;
  readonly git_commit: string;
  readonly reason: string;
  readonly resulting_status: HoldoutLockStatus;
}

export interface HoldoutLockFile {
  readonly lock_schema_version: typeof HOLDOUT_LOCK_SCHEMA_VERSION;
  readonly locked_at_utc: string;
  readonly dataset_identity_raw: string;
  readonly dev_end_time_us_exclusive: number;
  readonly holdout_start_time_us_inclusive: number;
  readonly holdout_end_time_us_exclusive: number;
  readonly holdout_files: readonly HoldoutFileEntry[];
  readonly preregistration_sha256: string;
  readonly status: HoldoutLockStatus;
  readonly unlock_count: number;
  readonly unlock_audit: readonly HoldoutUnlockAuditEntry[];
}

export interface CreateHoldoutLockParams {
  readonly locked_at_utc: string;
  readonly dataset_identity_raw: string;
  readonly dev_end_time_us_exclusive: number;
  readonly holdout_start_time_us_inclusive: number;
  readonly holdout_end_time_us_exclusive: number;
  readonly holdout_files: readonly HoldoutFileEntry[];
  readonly preregistration_sha256: string;
}

export interface UnlockHoldoutParams {
  readonly unlocked_at_utc: string;
  readonly git_commit: string;
  readonly reason: string;
  readonly expected_preregistration_sha256?: string;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

function validateHoldoutLock(lock: HoldoutLockFile): void {
  if (lock.lock_schema_version !== HOLDOUT_LOCK_SCHEMA_VERSION) {
    throw new Error(
      `INVALID_HOLDOUT_LOCK: unsupported lock_schema_version "${String(lock.lock_schema_version)}"`,
    );
  }
  if (!lock.locked_at_utc || typeof lock.locked_at_utc !== 'string') {
    throw new Error('INVALID_HOLDOUT_LOCK: locked_at_utc must be a non-empty string');
  }
  if (!SHA256_HEX_RE.test(lock.dataset_identity_raw)) {
    throw new Error('INVALID_HOLDOUT_LOCK: dataset_identity_raw must be a 64-char hex SHA-256');
  }
  if (!SHA256_HEX_RE.test(lock.preregistration_sha256)) {
    throw new Error('INVALID_HOLDOUT_LOCK: preregistration_sha256 must be a 64-char hex SHA-256');
  }
  if (
    !Number.isSafeInteger(lock.dev_end_time_us_exclusive) ||
    !Number.isSafeInteger(lock.holdout_start_time_us_inclusive) ||
    !Number.isSafeInteger(lock.holdout_end_time_us_exclusive)
  ) {
    throw new Error('INVALID_HOLDOUT_LOCK: timestamp bounds must be safe integers (microseconds)');
  }
  if (lock.holdout_start_time_us_inclusive < lock.dev_end_time_us_exclusive) {
    throw new Error(
      'INVALID_HOLDOUT_LOCK: holdout_start_time_us_inclusive must be >= dev_end_time_us_exclusive',
    );
  }
  if (lock.holdout_end_time_us_exclusive <= lock.holdout_start_time_us_inclusive) {
    throw new Error(
      'INVALID_HOLDOUT_LOCK: holdout_end_time_us_exclusive must be > holdout_start_time_us_inclusive',
    );
  }
  if (!Array.isArray(lock.holdout_files) || lock.holdout_files.length === 0) {
    throw new Error('INVALID_HOLDOUT_LOCK: holdout_files must be a non-empty array');
  }
  for (const f of lock.holdout_files) {
    if (!f.filename || typeof f.filename !== 'string' || !SHA256_HEX_RE.test(f.sha256_raw)) {
      throw new Error(
        `INVALID_HOLDOUT_LOCK: invalid holdout_files entry for "${String(f?.filename)}"`,
      );
    }
  }
  if (
    lock.status !== 'LOCKED' &&
    lock.status !== 'UNLOCKED_ONCE' &&
    lock.status !== 'INVALID_HOLDOUT_REOPENED'
  ) {
    throw new Error(`INVALID_HOLDOUT_LOCK: invalid status "${String(lock.status)}"`);
  }
  if (!Number.isSafeInteger(lock.unlock_count) || lock.unlock_count < 0) {
    throw new Error('INVALID_HOLDOUT_LOCK: unlock_count must be a non-negative safe integer');
  }
  if (!Array.isArray(lock.unlock_audit) || lock.unlock_audit.length !== lock.unlock_count) {
    throw new Error('INVALID_HOLDOUT_LOCK: unlock_audit length must match unlock_count');
  }
}

/**
 * Constructs a validated, initially LOCKED HoldoutLockFile record.
 */
export function createHoldoutLock(params: CreateHoldoutLockParams): HoldoutLockFile {
  const sortedFiles = [...params.holdout_files]
    .map((f) => ({ filename: path.basename(f.filename), sha256_raw: f.sha256_raw }))
    .sort((a, b) => compareIdentifier(a.filename, b.filename));

  const lock: HoldoutLockFile = {
    lock_schema_version: HOLDOUT_LOCK_SCHEMA_VERSION,
    locked_at_utc: params.locked_at_utc,
    dataset_identity_raw: params.dataset_identity_raw,
    dev_end_time_us_exclusive: params.dev_end_time_us_exclusive,
    holdout_start_time_us_inclusive: params.holdout_start_time_us_inclusive,
    holdout_end_time_us_exclusive: params.holdout_end_time_us_exclusive,
    holdout_files: sortedFiles,
    preregistration_sha256: params.preregistration_sha256,
    status: 'LOCKED',
    unlock_count: 0,
    unlock_audit: [],
  };
  validateHoldoutLock(lock);
  return lock;
}

export async function writeHoldoutLock(
  lockFilePath: string,
  lock: HoldoutLockFile,
): Promise<void> {
  validateHoldoutLock(lock);
  const tmpPath = `${lockFilePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  await fs.rename(tmpPath, lockFilePath);
}

export async function readHoldoutLock(lockFilePath: string): Promise<HoldoutLockFile> {
  const raw = await fs.readFile(lockFilePath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`INVALID_HOLDOUT_LOCK: malformed JSON (${String(err)})`);
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('INVALID_HOLDOUT_LOCK: root must be a JSON object');
  }
  const lock = parsed as HoldoutLockFile;
  validateHoldoutLock(lock);
  return lock;
}

/**
 * Enforces hold-out file seal BEFORE opening a file descriptor.
 */
export function assertHoldoutFileAllowed(lock: HoldoutLockFile, filePathOrName: string): void {
  if (lock.status !== 'LOCKED') return;
  const base = path.basename(filePathOrName);
  if (lock.holdout_files.some((f) => f.filename === base)) {
    throw new Error(
      `HOLDOUT_ACCESS_DENIED: file "${base}" is listed in holdout_files while holdout lock status is LOCKED`,
    );
  }
}

/**
 * Enforces hold-out timestamp seal per candle BEFORE returning/retaining it.
 */
export function assertHoldoutCandleAllowed(lock: HoldoutLockFile, startTimeUs: number): void {
  if (lock.status !== 'LOCKED') return;
  if (startTimeUs >= lock.holdout_start_time_us_inclusive) {
    throw new Error(
      `HOLDOUT_ACCESS_DENIED: candle start_time ${startTimeUs} >= holdout_start_time_us_inclusive ${lock.holdout_start_time_us_inclusive} while LOCKED`,
    );
  }
}

/**
 * Single-use hold-out unlock operation.
 * - First unlock (unlock_count: 0 -> 1): transitions status to UNLOCKED_ONCE.
 * - Second or subsequent unlock (unlock_count > 1): transitions status to INVALID_HOLDOUT_REOPENED.
 * Appends an immutable audit entry on every call.
 */
export async function unlockHoldout(
  lockFilePath: string,
  params: UnlockHoldoutParams,
): Promise<HoldoutLockFile> {
  const current = await readHoldoutLock(lockFilePath);

  if (!params.unlocked_at_utc || !params.git_commit || !params.reason) {
    throw new Error(
      'INVALID_UNLOCK_PARAMS: unlocked_at_utc, git_commit, and reason are all required',
    );
  }

  if (
    params.expected_preregistration_sha256 !== undefined &&
    params.expected_preregistration_sha256 !== current.preregistration_sha256
  ) {
    throw new Error(
      `PREREGISTRATION_HASH_MISMATCH: expected "${params.expected_preregistration_sha256}" !== locked "${current.preregistration_sha256}"`,
    );
  }

  const nextCount = current.unlock_count + 1;
  const nextStatus: HoldoutLockStatus =
    nextCount === 1 ? 'UNLOCKED_ONCE' : 'INVALID_HOLDOUT_REOPENED';

  const auditEntry: HoldoutUnlockAuditEntry = {
    unlock_seq: nextCount,
    unlocked_at_utc: params.unlocked_at_utc,
    git_commit: params.git_commit,
    reason: params.reason,
    resulting_status: nextStatus,
  };

  const updated: HoldoutLockFile = {
    ...current,
    status: nextStatus,
    unlock_count: nextCount,
    unlock_audit: [...current.unlock_audit, auditEntry],
  };

  await writeHoldoutLock(lockFilePath, updated);
  return updated;
}

export interface UnlockHoldoutVerifiedParams {
  readonly unlocked_at_utc: string;
  readonly git_commit: string;
  readonly reason: string;
  /** Mandatory 64-char hex SHA-256 of the committed pre-registration document (PREREG-001 Section 9.5 & 12). */
  readonly expected_preregistration_sha256: string;
  /** Optional directory containing extracted hold-out CSVs to verify against `holdout_files[].sha256_raw` before unlocking. */
  readonly holdout_csv_dir?: string;
}

/**
 * PREREG-001 Section 9.5 & Section 12 — Strict Pre-Registration & CSV-Hash Verified Hold-out Unlock.
 *
 * Enforces:
 *  1. `expected_preregistration_sha256` MUST be provided as a valid 64-char lowercase hex SHA-256
 *     and MUST equal `lock.preregistration_sha256` (throws `MISSING_PREREGISTRATION_HASH` / `PREREGISTRATION_HASH_MISMATCH`).
 *  2. When `holdout_csv_dir` is supplied, every CSV listed in `lock.holdout_files` MUST exist on disk
 *     and its raw streaming SHA-256 MUST equal `entry.sha256_raw` BEFORE lock state is mutated.
 */
export async function unlockHoldoutVerified(
  lockFilePath: string,
  params: UnlockHoldoutVerifiedParams,
): Promise<HoldoutLockFile> {
  if (
    typeof params.expected_preregistration_sha256 !== 'string' ||
    !SHA256_HEX_RE.test(params.expected_preregistration_sha256)
  ) {
    throw new Error(
      `MISSING_PREREGISTRATION_HASH: expected_preregistration_sha256 must be a non-empty 64-char hex SHA-256 (received: "${String(params.expected_preregistration_sha256)}")`,
    );
  }

  const current = await readHoldoutLock(lockFilePath);
  if (params.expected_preregistration_sha256 !== current.preregistration_sha256) {
    throw new Error(
      `PREREGISTRATION_HASH_MISMATCH: expected "${params.expected_preregistration_sha256}" !== locked "${current.preregistration_sha256}"`,
    );
  }

  if (params.holdout_csv_dir !== undefined) {
    for (const entry of current.holdout_files) {
      const csvPath = path.join(params.holdout_csv_dir, entry.filename);
      if (!fss.existsSync(csvPath)) {
        throw new Error(
          `HOLDOUT_FILE_MISSING: expected hold-out CSV "${entry.filename}" not found in "${params.holdout_csv_dir}"`,
        );
      }
      const { sha256: actualSha } = await sha256FileStream(csvPath);
      if (actualSha !== entry.sha256_raw) {
        throw new Error(
          `HOLDOUT_CSV_HASH_MISMATCH: "${entry.filename}" sha256 "${actualSha}" !== locked "${entry.sha256_raw}"`,
        );
      }
    }
  }

  return unlockHoldout(lockFilePath, {
    unlocked_at_utc: params.unlocked_at_utc,
    git_commit: params.git_commit,
    reason: params.reason,
    expected_preregistration_sha256: params.expected_preregistration_sha256,
  });
}

/**
 * PREREG-002 Section 6.1 — Dual Hold-Out Lock Guard.
 * Hold-out may be opened at most ONCE across the entire research program (PREREG-001 + PREREG-002).
 * Rejects immediately if ANY lock in the set has `unlock_count > 0` or `status !== 'LOCKED'`.
 */
export function assertDualHoldoutLocksClean(locks: readonly HoldoutLockFile[]): void {
  if (!Array.isArray(locks) || locks.length === 0) {
    throw new Error('DUAL_HOLDOUT_LOCK_VIOLATION: expected at least one hold-out lock file');
  }
  for (let i = 0; i < locks.length; i++) {
    const lock = locks[i];
    validateHoldoutLock(lock);
    if (lock.unlock_count > 0 || lock.status !== 'LOCKED') {
      throw new Error(
        `DUAL_HOLDOUT_LOCK_VIOLATION: lock[${i}] (prereg=${lock.preregistration_sha256.slice(0, 12)}) already has status=${lock.status}, unlock_count=${lock.unlock_count}; sibling studies are barred from reopening hold-out`,
      );
    }
  }
}
