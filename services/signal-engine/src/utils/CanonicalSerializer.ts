/**
 * QuantForge Phase 6 — Shared Deterministic Serialization, Hashing,
 * UTF-16 Identifier Ordering, Deep Immutability & Safe Timestamp Primitives.
 *
 * Contract references:
 *  - P6-R7  : Recursive canonical serialization (UTF-16 sorted plain-object keys)
 *  - P6-R18 : Numeric hardening (-0 -> "0", explicit throw on NaN/Infinity/-Infinity)
 *  - P6-R31 : Strict plain-object restriction (throws on Date/Map/Set/BigInt/Function/Symbol/undefined/class instances)
 *  - P6-R51 : Safe integer timestamp validation (>= 0, <= Number.MAX_SAFE_INTEGER)
 *  - P6-R58 : Deep immutability (recursive Object.freeze)
 *  - P6-R59 : Safe derived timestamp arithmetic (TIMESTAMP_OVERFLOW_ERROR)
 *  - P6-R66 : Explicit UTF-16 code-unit comparator (compareIdentifier, zero localeCompare)
 *  - P6-R68 : Purely local, offline-capable (Node built-in node:crypto only)
 */

import { createHash } from 'node:crypto';

/**
 * Deterministic UTF-16 code-unit lexical comparator for Phase 6 identifiers (P6-R66).
 * Never uses localeCompare().
 */
export function compareIdentifier(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Strict plain-object check (P6-R31).
 * Accepts only objects whose prototype is Object.prototype or null.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Canonical deterministic JSON-compatible serialization (P6-R7, P6-R18, P6-R31, P6-R66).
 *
 * Rules:
 *  1. Sorts plain-object keys using UTF-16 code-unit order (compareIdentifier).
 *  2. Preserves array order (does not sort arrays).
 *  3. Normalizes -0 to "0".
 *  4. Throws explicitly on NaN, Infinity, -Infinity.
 *  5. Throws explicitly on Date, Map, Set, BigInt, Function, Symbol, undefined, or class instances.
 */
export function canonicalSerialize(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(
        `CanonicalSerializer: non-finite number encountered: ${String(value)}`,
      );
    }
    if (Object.is(value, -0)) {
      return '0';
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalSerialize(item));
    return `[${items.join(',')}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort(compareIdentifier);
    const pairs = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalSerialize(value[key])}`,
    );
    return `{${pairs.join(',')}}`;
  }
  throw new Error(
    `CanonicalSerializer: unsupported or non-plain object type encountered (${typeof value})`,
  );
}

/**
 * Computes lowercase hexadecimal SHA-256 digest over UTF-8 string payload.
 */
export function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Recursively freezes objects and arrays to enforce deep immutability (P6-R58).
 */
export function deepFreeze<T>(value: T, seen: WeakSet<object> = new WeakSet()): Readonly<T> {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return value;
  }
  seen.add(obj);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepFreeze(value[i], seen);
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      deepFreeze(record[key], seen);
    }
  }

  return Object.freeze(value);
}

/**
 * Deterministic timestamp overflow / safe-integer error (P6-R51, P6-R59).
 */
export class TimestampOverflowError extends Error {
  public readonly code = 'TIMESTAMP_OVERFLOW_ERROR' as const;

  constructor(message: string) {
    super(`TIMESTAMP_OVERFLOW_ERROR: ${message}`);
    this.name = 'TIMESTAMP_OVERFLOW_ERROR';
  }
}

/**
 * Validates that a microsecond timestamp or duration is a non-negative finite safe integer (P6-R51).
 * Normalizes -0 to +0 at the input boundary (F-07). Throws TimestampOverflowError otherwise.
 */
export function assertSafeTimestamp(value: number, label: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    throw new TimestampOverflowError(
      `Invalid safe integer timestamp/duration for ${label}: ${String(value)}`,
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Validates that a 0-based candle index is a non-negative safe integer (F-02).
 * Normalizes -0 to +0 at the input boundary (F-07). Throws explicit error otherwise.
 */
export function assertSafeCandleIndex(value: number, label: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new Error(
      `INVALID_CANDLE_INDEX: ${label} must be a non-negative safe integer (received: ${String(value)})`,
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Performs overflow-checked addition of two non-negative safe integer microsecond timestamps/durations (P6-R59).
 * Throws TimestampOverflowError on invalid operands or overflow beyond Number.MAX_SAFE_INTEGER.
 */
export function safeAddTimestamp(a: number, b: number, label: string): number {
  assertSafeTimestamp(a, `${label}.lhs`);
  assertSafeTimestamp(b, `${label}.rhs`);
  if (a > Number.MAX_SAFE_INTEGER - b) {
    throw new TimestampOverflowError(
      `Addition overflow for ${label}: ${a} + ${b} exceeds Number.MAX_SAFE_INTEGER`,
    );
  }
  const sum = a + b;
  return assertSafeTimestamp(sum, label);
}
