import { createHash } from 'node:crypto';
import * as fs from 'node:fs';

/**
 * Deterministic UTF-16 code-unit lexical comparator (never localeCompare).
 */
export function compareIdentifier(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Canonical deterministic JSON serialization with UTF-16 sorted object keys.
 * Matches `@quantforge/statistical-engine` CanonicalSerializer contract.
 */
export function canonicalSerialize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`CANONICAL_SERIALIZE_ERROR: non-finite number (${String(value)})`);
    }
    if (Object.is(value, -0)) return '0';
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalSerialize(item)).join(',') + ']';
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort(compareIdentifier);
    const pairs = keys.map((k) => `${JSON.stringify(k)}:${canonicalSerialize(value[k])}`);
    return '{' + pairs.join(',') + '}';
  }
  throw new Error('CANONICAL_SERIALIZE_ERROR: unsupported non-plain object type');
}

export function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalSerialize(value), 'utf8').digest('hex');
}

/**
 * Streams raw file bytes to compute SHA-256 hex digest and exact byte length.
 */
export async function sha256FileStream(
  filePath: string,
): Promise<{ sha256: string; byteLength: number }> {
  const hash = createHash('sha256');
  let byteLength = 0;
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += buf.byteLength;
    hash.update(buf);
  }
  return { sha256: hash.digest('hex'), byteLength };
}

/**
 * Pure deterministic epoch-microseconds to ISO-8601 UTC string formatter
 * (Howard Hinnant civil-from-days algorithm; zero Date constructor / wall-clock usage).
 */
export function formatEpochUsUtc(epochUs: number): string {
  const usTotal = BigInt(Math.trunc(epochUs));
  const US_PER_SEC = 1_000_000n;
  const SEC_PER_DAY = 86_400n;
  let secs = usTotal / US_PER_SEC;
  let remUs = usTotal % US_PER_SEC;
  if (remUs < 0n) {
    remUs += US_PER_SEC;
    secs -= 1n;
  }
  let days = secs / SEC_PER_DAY;
  let daySecs = secs % SEC_PER_DAY;
  if (daySecs < 0n) {
    daySecs += SEC_PER_DAY;
    days -= 1n;
  }

  const z = Number(days) + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  let y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  if (m <= 2) y += 1;

  const hh = Number(daySecs / 3600n);
  const mm = Number((daySecs % 3600n) / 60n);
  const ss = Number(daySecs % 60n);
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  const pad4 = (n: number): string => String(n).padStart(4, '0');
  const frac = String(remUs).padStart(6, '0');
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}.${frac}Z`;
}
