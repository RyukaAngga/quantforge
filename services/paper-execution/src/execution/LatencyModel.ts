/**
 * QuantForge Phase 6b — Deterministic Latency Model (§11 / P6-R38, P6-R59).
 *
 * Modes: ZERO_LATENCY, FIXED_LATENCY, UNIFORM_JITTER.
 * Zero Math.random(); UNIFORM_JITTER derives unit_rand deterministically from SHA-256.
 */

import { safeAddTimestamp, sha256Hex } from '@quantforge/signal-engine';
import type { ExecutionConfig } from '../types.js';

const UINT32_MAX = 0xffff_ffff; // 2^32 - 1

export function computeLatencyUs(
  config: ExecutionConfig,
  signalId: string,
): number {
  switch (config.latency_mode) {
    case 'ZERO_LATENCY':
      return 0;
    case 'FIXED_LATENCY':
      return config.fixed_latency_us;
    case 'UNIFORM_JITTER': {
      const hashInput = `${config.simulation_seed}${signalId}${config.execution_config_hash}`;
      const digest = sha256Hex(hashInput);
      const unitRand = Number.parseInt(digest.slice(0, 8), 16) / UINT32_MAX;
      const span = config.max_latency_us - config.min_latency_us;
      return config.min_latency_us + Math.round(unitRand * span);
    }
    default:
      throw new Error(
        `LatencyModel: unsupported latency_mode (${String(config.latency_mode)})`,
      );
  }
}

export function computeExecutionTiming(
  config: ExecutionConfig,
  signalId: string,
  decisionTimestampUs: number,
): {
  readonly latency_us: number;
  readonly sim_exec_timestamp_us: number;
  readonly timeout_bound_timestamp_us: number;
} {
  const latency_us = computeLatencyUs(config, signalId);
  const sim_exec_timestamp_us = safeAddTimestamp(
    decisionTimestampUs,
    latency_us,
    'sim_exec_timestamp_us',
  );
  const timeout_bound_timestamp_us = safeAddTimestamp(
    sim_exec_timestamp_us,
    config.max_fill_wait_us,
    'timeout_bound_timestamp_us',
  );
  return {
    latency_us,
    sim_exec_timestamp_us,
    timeout_bound_timestamp_us,
  };
}
