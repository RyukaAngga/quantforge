/**
 * QuantForge Phase 6a — Canonical ResearchSignal Manifest Ordering & Hashing.
 *
 * Contract references:
 *  - P6-R18 : Explicit rejection of non-finite numbers during canonical serialization
 *  - P6-R42 : Authoritative prediction-to-execution lineage via signal_manifest_hash
 *  - P6-R43 : Canonical ordering before hashing:
 *             1. decision_timestamp_us ASC
 *             2. decision_candle_index ASC
 *             3. compareIdentifier(signal_id) ASC (UTF-16 code-unit, NOT localeCompare)
 *  - P6-R66 : Explicit UTF-16 code-unit comparator (zero localeCompare)
 *  - P6-R69 : Permits reference_price === null on rejected builder signals while still
 *             explicitly rejecting raw non-finite reference_price (and any other non-finite
 *             field via P6-R18 canonicalSerialize) with NON_FINITE_SIGNAL_MANIFEST_ERROR.
 *  - F-06   : Deterministic duplicate signal_id enforcement: duplicate signal_id entries
 *             are rejected explicitly (distinguishing DUPLICATE_CONFLICTING_SIGNAL_ID
 *             from DUPLICATE_SIGNAL_ID) so conflicting payloads can never yield
 *             order-dependent manifest hashes.
 */

import type { ResearchSignal } from '../types.js';
import {
  canonicalSerialize,
  compareIdentifier,
  sha256Hex,
} from '../utils/CanonicalSerializer.js';

/**
 * Deterministic comparator for canonical ResearchSignal manifest ordering (P6-R43, P6-R66).
 */
export function compareResearchSignals(
  a: ResearchSignal,
  b: ResearchSignal,
): -1 | 0 | 1 {
  if (a.decision_timestamp_us !== b.decision_timestamp_us) {
    return a.decision_timestamp_us < b.decision_timestamp_us ? -1 : 1;
  }
  if (a.decision_candle_index !== b.decision_candle_index) {
    return a.decision_candle_index < b.decision_candle_index ? -1 : 1;
  }
  return compareIdentifier(a.signal_id, b.signal_id);
}

/**
 * Validates that every signal in the manifest has a finite reference_price (F-01 / P6-R18)
 * and a unique signal_id (F-06 / P6-R43).
 */
function assertValidManifestSignals(signals: readonly ResearchSignal[]): void {
  const seenBySignalId = new Map<string, string>();

  for (const signal of signals) {
    if (
      signal.reference_price !== null &&
      (typeof signal.reference_price !== 'number' ||
        !Number.isFinite(signal.reference_price))
    ) {
      throw new Error(
        `NON_FINITE_SIGNAL_MANIFEST_ERROR: cannot canonicalize ResearchSignal "${signal.signal_id}" with non-finite reference_price (${String(signal.reference_price)})`,
      );
    }

    const serialized = canonicalSerialize(signal);
    const existing = seenBySignalId.get(signal.signal_id);
    if (existing !== undefined) {
      if (existing !== serialized) {
        throw new Error(
          `DUPLICATE_CONFLICTING_SIGNAL_ID: duplicate signal_id "${signal.signal_id}" encountered with conflicting payloads`,
        );
      }
      throw new Error(
        `DUPLICATE_SIGNAL_ID: duplicate signal_id "${signal.signal_id}" encountered in signal manifest`,
      );
    }
    seenBySignalId.set(signal.signal_id, serialized);
  }
}

/**
 * Returns a new canonically sorted array of ResearchSignals without mutating the caller's array.
 * Enforces unique signal_id (F-06) and finite reference_price (F-01) so ordering and hashing
 * are strictly permutation-invariant.
 */
export function sortSignalsCanonically(
  signals: readonly ResearchSignal[],
): readonly ResearchSignal[] {
  assertValidManifestSignals(signals);
  return [...signals].sort(compareResearchSignals);
}

/**
 * Computes deterministic SHA-256 signal_manifest_hash over canonically sorted ResearchSignals (P6-R43).
 */
export function computeSignalManifestHash(
  signals: readonly ResearchSignal[],
): string {
  const sorted = sortSignalsCanonically(signals);
  return sha256Hex(canonicalSerialize(sorted));
}
