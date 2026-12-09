/**
 * QuantForge Phase 7 (Bagian 2) — Validated ContextEngineConfig & Canonical Hash.
 * Strict parameter validation with zero silent clamping.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  ContextEngineConfig,
  ContextEngineConfigOptions,
  ContextEngineConfigPayload,
} from '../types.js';

const MINUTE_US = 60_000_000;
const HOUR_US = 60 * MINUTE_US;

export const DEFAULT_CONTEXT_ENGINE_CONFIG_PAYLOAD: Readonly<ContextEngineConfigPayload> =
  Object.freeze({
    active_window_us: 24 * HOUR_US,
    half_life_immediate_us: 30 * MINUTE_US,
    half_life_intraday_us: 4 * HOUR_US,
    half_life_multi_day_us: 24 * HOUR_US,
    half_life_structural_us: 72 * HOUR_US,
    dedup_jaccard_threshold: 0.60,
    dedup_window_us: 6 * HOUR_US,
    viral_short_window_us: 1 * HOUR_US,
    viral_baseline_window_count: 6,
    viral_burst_ratio_threshold: 2.5,
    confidence_saturation_weight: 3.0,
  });

function assertPositiveSafeInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(
      `INVALID_CONTEXT_CONFIG: ${name} must be a positive safe integer (received: ${String(value)})`,
    );
  }
  return value;
}

function assertPositiveFinite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(
      `INVALID_CONTEXT_CONFIG: ${name} must be a positive finite number (received: ${String(value)})`,
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

export function createContextEngineConfig(
  options?: ContextEngineConfigOptions | ContextEngineConfig,
): Readonly<ContextEngineConfig> {
  const raw: ContextEngineConfigPayload = {
    ...DEFAULT_CONTEXT_ENGINE_CONFIG_PAYLOAD,
    ...(options ?? {}),
  };

  const jaccard = assertPositiveFinite(raw.dedup_jaccard_threshold, 'dedup_jaccard_threshold');
  if (jaccard > 1.0) {
    throw new Error(
      `INVALID_CONTEXT_CONFIG: dedup_jaccard_threshold must be in (0, 1] (received: ${jaccard})`,
    );
  }

  const payload: ContextEngineConfigPayload = {
    active_window_us: assertPositiveSafeInt(raw.active_window_us, 'active_window_us'),
    half_life_immediate_us: assertPositiveSafeInt(
      raw.half_life_immediate_us,
      'half_life_immediate_us',
    ),
    half_life_intraday_us: assertPositiveSafeInt(
      raw.half_life_intraday_us,
      'half_life_intraday_us',
    ),
    half_life_multi_day_us: assertPositiveSafeInt(
      raw.half_life_multi_day_us,
      'half_life_multi_day_us',
    ),
    half_life_structural_us: assertPositiveSafeInt(
      raw.half_life_structural_us,
      'half_life_structural_us',
    ),
    dedup_jaccard_threshold: jaccard,
    dedup_window_us: assertPositiveSafeInt(raw.dedup_window_us, 'dedup_window_us'),
    viral_short_window_us: assertPositiveSafeInt(
      raw.viral_short_window_us,
      'viral_short_window_us',
    ),
    viral_baseline_window_count: assertPositiveSafeInt(
      raw.viral_baseline_window_count,
      'viral_baseline_window_count',
    ),
    viral_burst_ratio_threshold: assertPositiveFinite(
      raw.viral_burst_ratio_threshold,
      'viral_burst_ratio_threshold',
    ),
    confidence_saturation_weight: assertPositiveFinite(
      raw.confidence_saturation_weight,
      'confidence_saturation_weight',
    ),
  };

  const context_config_hash = sha256Hex(canonicalSerialize(payload));
  return deepFreeze({ ...payload, context_config_hash });
}
