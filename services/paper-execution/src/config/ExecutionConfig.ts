/**
 * QuantForge Phase 6b — ExecutionConfig & Complete Schema Validation (§22b, §34).
 *
 * Contract references:
 *  - P6-R45, P6-R55, P6-R56 : Complete configuration bounds & locked defaults
 *  - P6-R62 : ExecutionConfigIdentityPayload & execution_config_hash sensitivity
 *  - M2 -> M3b : Reuses authoritative validateSignalThresholdFields from @quantforge/signal-engine
 */

import {
  DEFAULT_MAX_STALE_TOLERANCE_US,
  DEFAULT_MIN_PREDICTED_RETURN,
  DEFAULT_P_META_THRESHOLD,
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
  validateSignalThresholdFields,
} from '@quantforge/signal-engine';
import type {
  ExecutionConfig,
  ExecutionConfigIdentityPayload,
  ExecutionConfigOptions,
  LatencyMode,
  SlippageModelType,
} from '../types.js';

export const DEFAULT_TARGET_NOTIONAL_USDT = 10_000.0;
export const DEFAULT_INITIAL_EQUITY_USDT = 100_000.0;
export const DEFAULT_INTERVAL_US = 60_000_000;
export const DEFAULT_LATENCY_MODE: LatencyMode = 'FIXED_LATENCY';
export const DEFAULT_FIXED_LATENCY_US = 10_000;
export const DEFAULT_MIN_LATENCY_US = 5_000;
export const DEFAULT_MAX_LATENCY_US = 15_000;
export const DEFAULT_SLIPPAGE_MODEL: SlippageModelType = 'FIXED_BPS';
export const DEFAULT_FIXED_SLIPPAGE_BPS = 1.0;
export const DEFAULT_SPREAD_BPS = 2.0;
export const DEFAULT_VOLATILITY_MULTIPLIER = 0.1;
export const DEFAULT_VOLATILITY_WINDOW = 20;
export const DEFAULT_TAKER_FEE_BPS = 5.0;
export const DEFAULT_MAX_FILL_WAIT_US = 180_000_000;
export const DEFAULT_SIMULATION_SEED = 42;

const VALID_LATENCY_MODES: ReadonlySet<string> = new Set<LatencyMode>([
  'ZERO_LATENCY',
  'FIXED_LATENCY',
  'UNIFORM_JITTER',
]);

const VALID_SLIPPAGE_MODELS: ReadonlySet<string> = new Set<SlippageModelType>([
  'FIXED_BPS',
  'HALF_SPREAD_PLUS_VOLATILITY',
]);

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function assertPositiveFinite(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(
      `ExecutionConfig: invalid ${name} (${String(value)}); expected finite number > 0`,
    );
  }
  return normalizeZero(value);
}

function assertNonNegativeFinite(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(
      `ExecutionConfig: invalid ${name} (${String(value)}); expected finite number >= 0`,
    );
  }
  return normalizeZero(value);
}

function assertBpsUnder10000(value: number, name: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value >= 10_000
  ) {
    throw new Error(
      `ExecutionConfig: invalid ${name} (${String(value)}); expected finite number in [0, 10000)`,
    );
  }
  return normalizeZero(value);
}

function assertSafeIntGte(value: number, min: number, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new Error(
      `ExecutionConfig: invalid ${name} (${String(value)}); expected safe integer >= ${min}`,
    );
  }
  return normalizeZero(value);
}

/**
 * Creates a validated, deeply immutable ExecutionConfig with canonical SHA-256 execution_config_hash.
 * Never silently clamps invalid values; throws explicit deterministic errors.
 */
export function createExecutionConfig(
  options?: ExecutionConfigOptions,
): Readonly<ExecutionConfig> {
  const thresholds = validateSignalThresholdFields({
    p_meta_threshold: options?.p_meta_threshold ?? DEFAULT_P_META_THRESHOLD,
    min_predicted_return:
      options?.min_predicted_return ?? DEFAULT_MIN_PREDICTED_RETURN,
    max_stale_tolerance_us:
      options?.max_stale_tolerance_us ?? DEFAULT_MAX_STALE_TOLERANCE_US,
  });

  const target_notional_usdt = assertPositiveFinite(
    options?.target_notional_usdt ?? DEFAULT_TARGET_NOTIONAL_USDT,
    'target_notional_usdt',
  );
  const initial_equity_usdt = assertPositiveFinite(
    options?.initial_equity_usdt ?? DEFAULT_INITIAL_EQUITY_USDT,
    'initial_equity_usdt',
  );
  const interval_us = assertSafeIntGte(
    options?.interval_us ?? DEFAULT_INTERVAL_US,
    1,
    'interval_us',
  );

  const latency_mode = options?.latency_mode ?? DEFAULT_LATENCY_MODE;
  if (typeof latency_mode !== 'string' || !VALID_LATENCY_MODES.has(latency_mode)) {
    throw new Error(
      `ExecutionConfig: invalid latency_mode (${String(latency_mode)}); expected ZERO_LATENCY | FIXED_LATENCY | UNIFORM_JITTER`,
    );
  }

  const fixed_latency_us = assertSafeIntGte(
    options?.fixed_latency_us ?? DEFAULT_FIXED_LATENCY_US,
    0,
    'fixed_latency_us',
  );
  const min_latency_us = assertSafeIntGte(
    options?.min_latency_us ?? DEFAULT_MIN_LATENCY_US,
    0,
    'min_latency_us',
  );
  const max_latency_us = assertSafeIntGte(
    options?.max_latency_us ?? DEFAULT_MAX_LATENCY_US,
    0,
    'max_latency_us',
  );
  if (max_latency_us < min_latency_us) {
    throw new Error(
      `ExecutionConfig: invalid max_latency_us (${max_latency_us}) < min_latency_us (${min_latency_us})`,
    );
  }

  const slippage_model = options?.slippage_model ?? DEFAULT_SLIPPAGE_MODEL;
  if (
    typeof slippage_model !== 'string' ||
    !VALID_SLIPPAGE_MODELS.has(slippage_model)
  ) {
    throw new Error(
      `ExecutionConfig: invalid slippage_model (${String(slippage_model)}); expected FIXED_BPS | HALF_SPREAD_PLUS_VOLATILITY`,
    );
  }

  const fixed_slippage_bps = assertBpsUnder10000(
    options?.fixed_slippage_bps ?? DEFAULT_FIXED_SLIPPAGE_BPS,
    'fixed_slippage_bps',
  );
  const spread_bps = assertNonNegativeFinite(
    options?.spread_bps ?? DEFAULT_SPREAD_BPS,
    'spread_bps',
  );
  if (spread_bps / 20_000 >= 1.0) {
    throw new Error(
      `ExecutionConfig: invalid spread_bps (${spread_bps}); half-spread slippage rate must be < 1.0`,
    );
  }
  const volatility_multiplier = assertNonNegativeFinite(
    options?.volatility_multiplier ?? DEFAULT_VOLATILITY_MULTIPLIER,
    'volatility_multiplier',
  );
  const volatility_window = assertSafeIntGte(
    options?.volatility_window ?? DEFAULT_VOLATILITY_WINDOW,
    2,
    'volatility_window',
  );
  const taker_fee_bps = assertBpsUnder10000(
    options?.taker_fee_bps ?? DEFAULT_TAKER_FEE_BPS,
    'taker_fee_bps',
  );
  const max_fill_wait_us = assertSafeIntGte(
    options?.max_fill_wait_us ?? DEFAULT_MAX_FILL_WAIT_US,
    0,
    'max_fill_wait_us',
  );

  const rawSeed = options?.simulation_seed ?? DEFAULT_SIMULATION_SEED;
  if (typeof rawSeed !== 'number' || !Number.isSafeInteger(rawSeed)) {
    throw new Error(
      `ExecutionConfig: invalid simulation_seed (${String(rawSeed)}); expected safe integer`,
    );
  }
  const simulation_seed = normalizeZero(rawSeed);

  const identityPayload: ExecutionConfigIdentityPayload = {
    p_meta_threshold: thresholds.p_meta_threshold,
    min_predicted_return: thresholds.min_predicted_return,
    max_stale_tolerance_us: thresholds.max_stale_tolerance_us,
    target_notional_usdt,
    initial_equity_usdt,
    interval_us,
    latency_mode,
    fixed_latency_us,
    min_latency_us,
    max_latency_us,
    slippage_model,
    fixed_slippage_bps,
    spread_bps,
    volatility_multiplier,
    volatility_window,
    taker_fee_bps,
    max_fill_wait_us,
    simulation_seed,
  };

  const execution_config_hash = sha256Hex(canonicalSerialize(identityPayload));

  return deepFreeze({
    ...identityPayload,
    execution_config_hash,
  });
}
