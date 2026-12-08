/**
 * QuantForge Phase 6a — In-Memory Authoritative FeatureSnapshotResolver.
 *
 * Contract references:
 *  - P6-R48, P6-R57 : Authoritative FeatureSnapshotIdentity & dataset binding
 *  - P6-R58         : Deep immutability & defensive copying
 *  - P6-R63         : Resolver injected at construction; returns null on unknown ID
 *                     (never throws on lookup); zero REST/DB/network calls in hot path.
 *  - P6-R68         : Purely local, offline-capable implementation.
 *  - F-05           : Deterministic duplicate registration: identical re-registration is
 *                     idempotent; conflicting re-registration throws explicitly.
 *  - F-07           : Whitespace policy: reject empty/whitespace-only identifiers while
 *                     preserving valid non-empty strings verbatim; normalize -0 -> 0.
 */

import type {
  FeatureSnapshotIdentity,
  FeatureSnapshotResolver,
} from '../types.js';
import {
  assertSafeCandleIndex,
  assertSafeTimestamp,
  deepFreeze,
} from '../utils/CanonicalSerializer.js';

function assertNonEmptyString(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `InMemoryFeatureSnapshotResolver: ${label} must be a non-empty string`,
    );
  }
}

function snapshotsEqual(
  a: FeatureSnapshotIdentity,
  b: FeatureSnapshotIdentity,
): boolean {
  return (
    a.feature_snapshot_id === b.feature_snapshot_id &&
    a.feature_set_version === b.feature_set_version &&
    a.dataset_identity === b.dataset_identity &&
    a.instrument === b.instrument &&
    a.interval === b.interval &&
    a.candle_index === b.candle_index &&
    a.timestamp_us === b.timestamp_us
  );
}

export class InMemoryFeatureSnapshotResolver implements FeatureSnapshotResolver {
  private readonly snapshots = new Map<string, Readonly<FeatureSnapshotIdentity>>();

  constructor(initialSnapshots?: readonly FeatureSnapshotIdentity[]) {
    if (initialSnapshots) {
      for (const snapshot of initialSnapshots) {
        this.register(snapshot);
      }
    }
  }

  /**
   * Registers an authoritative FeatureSnapshotIdentity with defensive copying and deep freeze.
   * Identical re-registration is idempotent; conflicting re-registration for the same
   * feature_snapshot_id throws CONFLICTING_FEATURE_SNAPSHOT_REGISTRATION (F-05).
   */
  public register(snapshot: FeatureSnapshotIdentity): void {
    if (snapshot === null || typeof snapshot !== 'object') {
      throw new Error('InMemoryFeatureSnapshotResolver: snapshot must be an object');
    }

    assertNonEmptyString(snapshot.feature_snapshot_id, 'feature_snapshot_id');
    assertNonEmptyString(snapshot.feature_set_version, 'feature_set_version');
    assertNonEmptyString(snapshot.dataset_identity, 'dataset_identity');
    assertNonEmptyString(snapshot.instrument, 'instrument');
    assertNonEmptyString(snapshot.interval, 'interval');

    const safeCandleIndex = assertSafeCandleIndex(
      snapshot.candle_index,
      'feature_snapshot.candle_index',
    );
    const safeTimestampUs = assertSafeTimestamp(
      snapshot.timestamp_us,
      'feature_snapshot.timestamp_us',
    );

    const frozenCopy: Readonly<FeatureSnapshotIdentity> = deepFreeze({
      feature_snapshot_id: snapshot.feature_snapshot_id,
      feature_set_version: snapshot.feature_set_version,
      dataset_identity: snapshot.dataset_identity,
      instrument: snapshot.instrument,
      interval: snapshot.interval,
      candle_index: safeCandleIndex,
      timestamp_us: safeTimestampUs,
    });

    const existing = this.snapshots.get(frozenCopy.feature_snapshot_id);
    if (existing !== undefined) {
      if (snapshotsEqual(existing, frozenCopy)) {
        return; // Idempotent identical re-registration
      }
      throw new Error(
        `CONFLICTING_FEATURE_SNAPSHOT_REGISTRATION: feature_snapshot_id "${frozenCopy.feature_snapshot_id}" is already registered with conflicting metadata`,
      );
    }

    this.snapshots.set(frozenCopy.feature_snapshot_id, frozenCopy);
  }

  /**
   * Resolves a feature_snapshot_id to its authoritative FeatureSnapshotIdentity.
   * Never throws; returns null on unknown ID (P6-R63).
   */
  public resolve(feature_snapshot_id: string): FeatureSnapshotIdentity | null {
    if (typeof feature_snapshot_id !== 'string' || feature_snapshot_id.length === 0) {
      return null;
    }
    return this.snapshots.get(feature_snapshot_id) ?? null;
  }

  public has(feature_snapshot_id: string): boolean {
    return this.snapshots.has(feature_snapshot_id);
  }

  public get size(): number {
    return this.snapshots.size;
  }
}
