/**
 * QuantForge Phase 9 (Bagian 1) — Validated ReplayConfig & Realistic AvailabilityLagPolicy.
 * Zero silent clamping; throws explicit validated errors on invalid parameters.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type { RawContextItem } from '@quantforge/context-intelligence';
import type {
  AvailabilityLagPolicy,
  LagAdjustedContextBatch,
  ReplayConfig,
  ReplayConfigOptions,
  ReplayConfigPayload,
} from '../types.js';

export const DEFAULT_AVAILABILITY_LAG_POLICY: Readonly<AvailabilityLagPolicy> = Object.freeze({
  min_news_lag_us: 300_000_000, // +5 minutes realistic ingestion/feed buffer for historical news
  min_calendar_lag_us: 15_000_000, // +15 seconds for structured economic calendar releases
  enforce_minimum_lag: true,
  extra_stress_lag_us: 0,
});

export const DEFAULT_REPLAY_CONFIG_PAYLOAD: Readonly<ReplayConfigPayload> = Object.freeze({
  lag_policy: DEFAULT_AVAILABILITY_LAG_POLICY,
  decision_safety_margin_us: 0,
  lag_sweep_seconds: Object.freeze([0, 120, 300, 900]),
  event_study_horizons: Object.freeze([1, 4, 12, 24]),
  event_study_pre_bars: 4,
  event_study_min_signal_strength: 0.15,
});

function assertNonNegativeSafeInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `INVALID_REPLAY_CONFIG: ${name} must be a non-negative safe integer (received: ${String(value)})`,
    );
  }
  return Object.is(value, -0) ? 0 : value;
}

function assertPositiveSafeInt(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(
      `INVALID_REPLAY_CONFIG: ${name} must be a positive safe integer (received: ${String(value)})`,
    );
  }
  return value;
}

export function createReplayConfig(
  options?: ReplayConfigOptions | ReplayConfig,
): Readonly<ReplayConfig> {
  const rawLag = {
    ...DEFAULT_AVAILABILITY_LAG_POLICY,
    ...(options?.lag_policy ?? {}),
  };

  if (typeof rawLag.enforce_minimum_lag !== 'boolean') {
    throw new Error(
      `INVALID_REPLAY_CONFIG: lag_policy.enforce_minimum_lag must be boolean (received: ${String(rawLag.enforce_minimum_lag)})`,
    );
  }

  const lagPolicy: AvailabilityLagPolicy = {
    min_news_lag_us: assertNonNegativeSafeInt(rawLag.min_news_lag_us, 'lag_policy.min_news_lag_us'),
    min_calendar_lag_us: assertNonNegativeSafeInt(
      rawLag.min_calendar_lag_us,
      'lag_policy.min_calendar_lag_us',
    ),
    enforce_minimum_lag: rawLag.enforce_minimum_lag,
    extra_stress_lag_us: assertNonNegativeSafeInt(
      rawLag.extra_stress_lag_us,
      'lag_policy.extra_stress_lag_us',
    ),
  };

  const safetyMargin = assertNonNegativeSafeInt(
    options?.decision_safety_margin_us ?? DEFAULT_REPLAY_CONFIG_PAYLOAD.decision_safety_margin_us,
    'decision_safety_margin_us',
  );

  const rawSweep = options?.lag_sweep_seconds ?? DEFAULT_REPLAY_CONFIG_PAYLOAD.lag_sweep_seconds;
  if (!Array.isArray(rawSweep) || rawSweep.length === 0) {
    throw new Error('INVALID_REPLAY_CONFIG: lag_sweep_seconds must be a non-empty array');
  }
  const lagSweep = [
    ...new Set(rawSweep.map((s, idx) => assertNonNegativeSafeInt(s, `lag_sweep_seconds[${idx}]`))),
  ].sort((a, b) => a - b);

  const rawHorizons =
    options?.event_study_horizons ?? DEFAULT_REPLAY_CONFIG_PAYLOAD.event_study_horizons;
  if (!Array.isArray(rawHorizons) || rawHorizons.length === 0) {
    throw new Error('INVALID_REPLAY_CONFIG: event_study_horizons must be a non-empty array');
  }
  const horizons = rawHorizons.map((h, idx) =>
    assertPositiveSafeInt(h, `event_study_horizons[${idx}]`),
  );

  const preBars = assertPositiveSafeInt(
    options?.event_study_pre_bars ?? DEFAULT_REPLAY_CONFIG_PAYLOAD.event_study_pre_bars,
    'event_study_pre_bars',
  );

  const minStrength =
    options?.event_study_min_signal_strength ??
    DEFAULT_REPLAY_CONFIG_PAYLOAD.event_study_min_signal_strength;
  if (typeof minStrength !== 'number' || !Number.isFinite(minStrength) || minStrength < 0 || minStrength > 1) {
    throw new Error(
      `INVALID_REPLAY_CONFIG: event_study_min_signal_strength must be in [0, 1] (received: ${String(minStrength)})`,
    );
  }

  const payload: ReplayConfigPayload = {
    lag_policy: lagPolicy,
    decision_safety_margin_us: safetyMargin,
    lag_sweep_seconds: lagSweep,
    event_study_horizons: horizons,
    event_study_pre_bars: preBars,
    event_study_min_signal_strength: Object.is(minStrength, -0) ? 0 : minStrength,
  };

  const replay_config_hash = sha256Hex(canonicalSerialize(payload));
  return deepFreeze({ ...payload, replay_config_hash });
}

/**
 * Applies realistic AvailabilityLagPolicy to historical RawContextItems so archived headlines
 * never appear earlier than realistic ingestion latency would allow.
 */
export function applyAvailabilityLagPolicy(
  rawItems: readonly RawContextItem[],
  policy: Readonly<AvailabilityLagPolicy>,
): Readonly<LagAdjustedContextBatch> {
  const out: Readonly<RawContextItem>[] = [];
  let lagPadded = 0;
  let alreadyLagged = 0;
  let calendarCount = 0;
  let newsCount = 0;
  let minAppliedLag = Number.POSITIVE_INFINITY;
  let maxAppliedLag = 0;

  for (const item of rawItems) {
    const pub = item.published_timestamp_us;
    if (!Number.isSafeInteger(pub) || pub < 0) {
      throw new Error(
        `INVALID_CONTEXT_TIMESTAMP: published_timestamp_us must be non-negative safe integer (${String(pub)})`,
      );
    }

    const isCalendar = item.macro_release !== undefined;
    if (isCalendar) {
      calendarCount++;
    } else {
      newsCount++;
    }

    const rawAvail = item.available_timestamp_us ?? pub;
    if (!Number.isSafeInteger(rawAvail) || rawAvail < pub) {
      throw new Error(
        `CAUSALITY_VIOLATION: available_timestamp_us (${rawAvail}) < published_timestamp_us (${pub}) for item ${item.external_id}`,
      );
    }

    const minLag = isCalendar ? policy.min_calendar_lag_us : policy.min_news_lag_us;
    const floorAvail = policy.enforce_minimum_lag ? pub + minLag : rawAvail;
    const baseAvail = Math.max(rawAvail, floorAvail);
    const effectiveAvail = baseAvail + policy.extra_stress_lag_us;

    if (effectiveAvail > rawAvail) {
      lagPadded++;
    } else {
      alreadyLagged++;
    }

    const totalLag = effectiveAvail - pub;
    if (totalLag < minAppliedLag) minAppliedLag = totalLag;
    if (totalLag > maxAppliedLag) maxAppliedLag = totalLag;

    const cleanItem: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (v !== undefined) cleanItem[k] = v;
    }
    cleanItem.available_timestamp_us = effectiveAvail;
    out.push(deepFreeze(cleanItem as unknown as RawContextItem));
  }

  return deepFreeze({
    items: out,
    total_input_items: rawItems.length,
    lag_padded_items_count: lagPadded,
    already_lagged_items_count: alreadyLagged,
    calendar_items_count: calendarCount,
    news_items_count: newsCount,
    min_applied_lag_us: rawItems.length === 0 ? 0 : minAppliedLag,
    max_applied_lag_us: rawItems.length === 0 ? 0 : maxAppliedLag,
  });
}
