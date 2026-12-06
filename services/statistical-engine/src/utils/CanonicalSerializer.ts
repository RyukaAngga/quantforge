import { createHash } from 'node:crypto';

/**
 * Single authoritative deterministic CanonicalSerializer for @quantforge/statistical-engine.
 * Shared across StatisticalEngineConfig, ModelLineage, and FoldManifest (no duplicate copies).
 */

export function compareIdentifier(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function canonicalSerialize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`CanonicalSerializer: non-finite number encountered (${String(value)})`);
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
  throw new Error('CanonicalSerializer: unsupported or non-plain object type encountered');
}

export function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(canonicalSerialize(value), 'utf8').digest('hex');
}
