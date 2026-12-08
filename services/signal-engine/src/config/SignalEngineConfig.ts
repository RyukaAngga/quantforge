/**
 * QuantForge Phase 6a — Signal Engine Configuration & Authoritative Threshold Validator.
 *
 * Contract references:
 *  - §34 / P6-R55, P6-R56 : Complete configuration bounds & defaults
 *  - P6-R7, P6-R18, P6-R31 : Recursive canonical config hashing
 *  - M2 -> M3b dependency : validateSignalThresholdFields is the single authoritative
 *    validator for p_meta_threshold, min_predicted_return, and max_stale_tolerance_us,
 *    consumed by both SignalEngineConfig (M2) and ExecutionConfig (M3b).
 */

import type {
  SignalThresholdConfig,
  SignalEngineConfigOptions,
  SignalEngineConfig,
} from '../types.js';
import {
  canonicalSerialize,
  sha256Hex,
  deepFreeze,
} from '../utils/CanonicalSerializer.js';

export const DEFAULT_P_META_THRESHOLD = 0.50;
export const DEFAULT_MIN_PREDICTED_RETURN = 0.0;
export const DEFAULT_MAX_STALE_TOLERANCE_US = 300_000_000; // 5 minutes
export const DEFAULT_SIGNAL_ENGINE_VERSION = 'v1.0.0';

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Single authoritative validator for the three signal threshold fields shared
 * across SignalEngineConfig (§34) and ExecutionConfig (§22b / §34).
 *
 * Bounds enforced:
 *  - p_meta_threshold       : Number.isFinite(x) && 0.0 <= x <= 1.0
 *  - min_predicted_return   : Number.isFinite(x)
 *  - max_stale_tolerance_us : Number.isSafeInteger(x) && x >= 0
 *
 * Never silently clamps invalid values; throws explicit validated errors.
 */
export function validateSignalThresholdFields(
  input: SignalThresholdConfig,
): Readonly<SignalThresholdConfig> {
  if (input === null || typeof input !== 'object') {
    throw new Error('SignalEngineConfig: threshold config object is required');
  }

  const { p_meta_threshold, min_predicted_return, max_stale_tolerance_us } = input;

  if (
    typeof p_meta_threshold !== 'number' ||
    !Number.isFinite(p_meta_threshold) ||
    p_meta_threshold < 0.0 ||
    p_meta_threshold > 1.0
  ) {
    throw new Error(
      `SignalEngineConfig: invalid p_meta_threshold (${String(p_meta_threshold)}); expected finite number in [0.0, 1.0]`,
    );
  }

  if (
    typeof min_predicted_return !== 'number' ||
    !Number.isFinite(min_predicted_return)
  ) {
    throw new Error(
      `SignalEngineConfig: invalid min_predicted_return (${String(min_predicted_return)}); expected finite number`,
    );
  }

  if (
    typeof max_stale_tolerance_us !== 'number' ||
    !Number.isSafeInteger(max_stale_tolerance_us) ||
    max_stale_tolerance_us < 0
  ) {
    throw new Error(
      `SignalEngineConfig: invalid max_stale_tolerance_us (${String(max_stale_tolerance_us)}); expected non-negative safe integer`,
    );
  }

  return deepFreeze({
    p_meta_threshold: normalizeZero(p_meta_threshold),
    min_predicted_return: normalizeZero(min_predicted_return),
    max_stale_tolerance_us: normalizeZero(max_stale_tolerance_us),
  });
}

/**
 * Creates a validated, deeply immutable SignalEngineConfig with deterministic SHA-256 signal_config_hash.
 */
export function createSignalEngineConfig(
  options?: SignalEngineConfigOptions,
): Readonly<SignalEngineConfig> {
  const thresholds = validateSignalThresholdFields({
    p_meta_threshold: options?.p_meta_threshold ?? DEFAULT_P_META_THRESHOLD,
    min_predicted_return:
      options?.min_predicted_return ?? DEFAULT_MIN_PREDICTED_RETURN,
    max_stale_tolerance_us:
      options?.max_stale_tolerance_us ?? DEFAULT_MAX_STALE_TOLERANCE_US,
  });

  // Whitespace policy (F-07): reject empty or whitespace-only engine_version;
  // preserve valid non-empty strings verbatim (no silent trimming) for hash fidelity.
  const engine_version =
    options?.engine_version ?? DEFAULT_SIGNAL_ENGINE_VERSION;
  if (typeof engine_version !== 'string' || engine_version.trim().length === 0) {
    throw new Error(
      `SignalEngineConfig: invalid engine_version (${String(engine_version)}); expected non-empty string`,
    );
  }

  const hashPayload = {
    p_meta_threshold: thresholds.p_meta_threshold,
    min_predicted_return: thresholds.min_predicted_return,
    max_stale_tolerance_us: thresholds.max_stale_tolerance_us,
    engine_version,
  };

  const signal_config_hash = sha256Hex(canonicalSerialize(hashPayload));

  return deepFreeze({
    p_meta_threshold: thresholds.p_meta_threshold,
    min_predicted_return: thresholds.min_predicted_return,
    max_stale_tolerance_us: thresholds.max_stale_tolerance_us,
    engine_version,
    signal_config_hash,
  });
}
