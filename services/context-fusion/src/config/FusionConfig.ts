/**
 * QuantForge Phase 8 (Bagian 1) — Validated ContextFusionConfig & Canonical SHA-256 Hash.
 * Zero silent clamping; enforces headline_weight + body_weight === 1.0 within 1e-9.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  ContextFusionConfig,
  ContextFusionConfigOptions,
  ContextFusionConfigPayload,
  LiveblogPolicy,
} from '../types.js';

export const DEFAULT_CONTEXT_FUSION_CONFIG_PAYLOAD: Readonly<ContextFusionConfigPayload> =
  Object.freeze({
    divergence_return_window: 15,
    sentiment_momentum_window: 5,
    zscore_window: 60,
    leader_shock_gate_threshold: 0.60,
    geo_risk_high_threshold: 0.60,
    min_context_confidence: 0.20,
    regime_sentiment_bull_threshold: 0.20,
    regime_sentiment_bear_threshold: -0.20,
    headline_weight: 0.80,
    body_weight: 0.20,
    liveblog_policy: 'HEADLINE_ONLY',
    decision_safety_margin_us: 0,
  });

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

function assertPositiveInt(value: unknown, name: string, min = 1): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new Error(
      `INVALID_FUSION_CONFIG: ${name} must be an integer >= ${min} (received: ${String(value)})`,
    );
  }
  return value;
}

function assertUnitInterval(value: unknown, name: string, strictPositive = false): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (strictPositive ? value <= 0 : value < 0) ||
    value > 1
  ) {
    throw new Error(
      `INVALID_FUSION_CONFIG: ${name} must be in ${strictPositive ? '(0, 1]' : '[0, 1]'} (received: ${String(value)})`,
    );
  }
  return normalizeZero(value);
}

function assertValidLiveblogPolicy(value: unknown): LiveblogPolicy {
  if (value !== 'HEADLINE_ONLY' && value !== 'DROP' && value !== 'KEEP') {
    throw new Error(
      `INVALID_FUSION_CONFIG: liveblog_policy must be HEADLINE_ONLY, DROP, or KEEP (received: ${String(value)})`,
    );
  }
  return value;
}

export function createContextFusionConfig(
  options?: ContextFusionConfigOptions | ContextFusionConfig,
): Readonly<ContextFusionConfig> {
  const raw: ContextFusionConfigPayload = {
    ...DEFAULT_CONTEXT_FUSION_CONFIG_PAYLOAD,
    ...(options ?? {}),
  };

  const headlineWeight = assertUnitInterval(raw.headline_weight, 'headline_weight', false);
  const bodyWeight = assertUnitInterval(raw.body_weight, 'body_weight', false);
  if (Math.abs(headlineWeight + bodyWeight - 1.0) > 1e-9) {
    throw new Error(
      `INVALID_FUSION_CONFIG: headline_weight (${headlineWeight}) + body_weight (${bodyWeight}) must equal 1.0`,
    );
  }

  const bullThresh = raw.regime_sentiment_bull_threshold;
  const bearThresh = raw.regime_sentiment_bear_threshold;
  if (!Number.isFinite(bullThresh) || bullThresh <= 0 || bullThresh > 1) {
    throw new Error(
      `INVALID_FUSION_CONFIG: regime_sentiment_bull_threshold must be in (0, 1] (${String(bullThresh)})`,
    );
  }
  if (!Number.isFinite(bearThresh) || bearThresh >= 0 || bearThresh < -1) {
    throw new Error(
      `INVALID_FUSION_CONFIG: regime_sentiment_bear_threshold must be in [-1, 0) (${String(bearThresh)})`,
    );
  }

  const safetyMargin = raw.decision_safety_margin_us;
  if (typeof safetyMargin !== 'number' || !Number.isSafeInteger(safetyMargin) || safetyMargin < 0) {
    throw new Error(
      `INVALID_FUSION_CONFIG: decision_safety_margin_us must be an integer >= 0 (${String(safetyMargin)})`,
    );
  }

  const payload: ContextFusionConfigPayload = {
    divergence_return_window: assertPositiveInt(
      raw.divergence_return_window,
      'divergence_return_window',
      1,
    ),
    sentiment_momentum_window: assertPositiveInt(
      raw.sentiment_momentum_window,
      'sentiment_momentum_window',
      1,
    ),
    zscore_window: assertPositiveInt(raw.zscore_window, 'zscore_window', 2),
    leader_shock_gate_threshold: assertUnitInterval(
      raw.leader_shock_gate_threshold,
      'leader_shock_gate_threshold',
      true,
    ),
    geo_risk_high_threshold: assertUnitInterval(
      raw.geo_risk_high_threshold,
      'geo_risk_high_threshold',
      true,
    ),
    min_context_confidence: assertUnitInterval(
      raw.min_context_confidence,
      'min_context_confidence',
      false,
    ),
    regime_sentiment_bull_threshold: normalizeZero(bullThresh),
    regime_sentiment_bear_threshold: normalizeZero(bearThresh),
    headline_weight: headlineWeight,
    body_weight: bodyWeight,
    liveblog_policy: assertValidLiveblogPolicy(raw.liveblog_policy),
    decision_safety_margin_us: safetyMargin,
  };

  const fusion_config_hash = sha256Hex(canonicalSerialize(payload));
  return deepFreeze({ ...payload, fusion_config_hash });
}
