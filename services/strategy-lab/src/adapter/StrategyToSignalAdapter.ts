/**
 * QuantForge Phase 6.5 (Bagian 2) — StrategyToSignalAdapter.
 *
 * Bridges any causal TradingStrategy + IndicatorSnapshots into deeply immutable
 * ResearchSignal records + an authoritative InMemoryFeatureSnapshotResolver so that
 * every strategy runs through the exact verified Phase 6.1 PaperExecutionEngine
 * with zero modifications to protected baseline code.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  InMemoryFeatureSnapshotResolver,
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  FeatureSnapshotIdentity,
  ResearchSignal,
  SignalDirection,
} from '@quantforge/signal-engine';
import type { IndicatorSnapshot } from '../types.js';
import type {
  StrategySignalBundle,
  StrategySignalGenerationOptions,
  TradingStrategy,
} from '../strategy/types.js';
import { normalizeZero } from '../indicators/validation.js';

const STRATEGY_ADAPTER_ENGINE_VERSION = 'strategy-lab-v1.0.0';
const INDICATOR_FEATURE_SET_VERSION = 'technical-indicators-19-v1.0.0';

export interface StrategySignalAdaptationResult {
  readonly bundle: Readonly<StrategySignalBundle>;
  readonly resolver: InMemoryFeatureSnapshotResolver;
}

/**
 * Evaluates a TradingStrategy causally bar-by-bar and emits canonical ResearchSignals.
 */
export function generateStrategySignals(
  strategy: TradingStrategy,
  candles: readonly CanonicalCandleEvent[],
  snapshots: readonly Readonly<IndicatorSnapshot>[],
  options: StrategySignalGenerationOptions,
): StrategySignalAdaptationResult {
  if (candles.length !== snapshots.length) {
    throw new Error(
      `CANDLE_SNAPSHOT_LENGTH_MISMATCH: candles (${candles.length}) !== snapshots (${snapshots.length})`,
    );
  }
  const minCooldownBars = options.min_cooldown_bars ?? 0;
  if (!Number.isSafeInteger(minCooldownBars) || minCooldownBars < 0) {
    throw new Error(
      `INVALID_COOLDOWN_BARS: min_cooldown_bars must be a non-negative integer (${String(minCooldownBars)})`,
    );
  }
  if (!options.dataset_identity || options.dataset_identity.trim().length === 0) {
    throw new Error('INVALID_DATASET_IDENTITY: dataset_identity must be a non-empty string');
  }

  const strategyId = strategy.metadata.strategy_id;
  const strategyConfigHash = strategy.strategy_config_hash;
  const artifactModelId = `strategy:${strategyId}:${strategyConfigHash.slice(0, 12)}`;
  const signalConfigHash = sha256Hex(
    canonicalSerialize({
      adapter_version: STRATEGY_ADAPTER_ENGINE_VERSION,
      strategy_id: strategyId,
      strategy_config_hash: strategyConfigHash,
      horizon: options.horizon,
      min_cooldown_bars: minCooldownBars,
    }),
  );

  const resolver = new InMemoryFeatureSnapshotResolver();
  const signals: Readonly<ResearchSignal>[] = [];
  const signalReasons: Record<string, string> = {};

  let lastEmittedIndex = -Infinity;
  let longCount = 0;
  let shortCount = 0;
  let abstainCount = 0;

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    const snap = snapshots[i];
    const prevSnap = i > 0 ? snapshots[i - 1] : null;
    const prevCandle = i > 0 ? candles[i - 1] : null;

    const decision = strategy.evaluate({
      candle,
      candle_index: i,
      indicators: snap,
      prev_indicators: prevSnap,
      prev_candle: prevCandle,
    });

    if (decision.action === 'ABSTAIN') {
      abstainCount++;
      continue;
    }

    if (i - lastEmittedIndex <= minCooldownBars) {
      abstainCount++;
      continue;
    }

    if (
      typeof decision.confidence !== 'number' ||
      !Number.isFinite(decision.confidence) ||
      decision.confidence < 0 ||
      decision.confidence > 1
    ) {
      throw new Error(
        `INVALID_STRATEGY_CONFIDENCE: strategy "${strategyId}" returned invalid confidence (${String(decision.confidence)}) at bar ${i}`,
      );
    }

    const direction: SignalDirection = decision.action;
    const featureSnapshotId = `ind-snap-${i}-${snap.indicator_config_hash.slice(0, 12)}`;
    const snapshotIdentity: FeatureSnapshotIdentity = {
      feature_snapshot_id: featureSnapshotId,
      feature_set_version: INDICATOR_FEATURE_SET_VERSION,
      dataset_identity: options.dataset_identity,
      instrument: candle.instrument,
      interval: candle.interval,
      candle_index: i,
      timestamp_us: snap.timestamp_us,
    };
    resolver.register(snapshotIdentity);

    const candidateId = sha256Hex(
      canonicalSerialize({
        strategy_id: strategyId,
        strategy_config_hash: strategyConfigHash,
        candle_index: i,
        timestamp_us: snap.timestamp_us,
        direction,
        horizon: options.horizon,
      }),
    ).slice(0, 32);

    const signalId = sha256Hex(
      canonicalSerialize({
        candidate_id: candidateId,
        horizon: options.horizon,
        direction,
        logistic_model_id: artifactModelId,
        ridge_model_id: artifactModelId,
        signal_config_hash: signalConfigHash,
      }),
    );

    const signal: ResearchSignal = {
      signal_id: signalId,
      candidate_id: candidateId,
      match_id: `strat-match-${i}-${strategyId}`,
      pattern_id: strategyId,
      instrument: candle.instrument,
      interval: candle.interval,
      direction,
      horizon: options.horizon,
      decision_timestamp_us: snap.timestamp_us,
      decision_candle_index: i,
      feature_snapshot_id: featureSnapshotId,
      feature_set_version: INDICATOR_FEATURE_SET_VERSION,
      feature_snapshot_candle_index: i,
      feature_snapshot_timestamp_us: snap.timestamp_us,
      reference_price: normalizeZero(snap.close),
      p_meta: normalizeZero(decision.confidence),
      predicted_return: 0,
      logistic_model_id: artifactModelId,
      ridge_model_id: artifactModelId,
      status: 'ELIGIBLE',
      rejection_reason: null,
      signal_config_hash: signalConfigHash,
      engine_version: STRATEGY_ADAPTER_ENGINE_VERSION,
      source_event_ids: [candle.event_id],
    };

    signals.push(deepFreeze(signal));
    signalReasons[signalId] = decision.reason;
    lastEmittedIndex = i;
    if (direction === 'LONG_HYPOTHESIS') {
      longCount++;
    } else {
      shortCount++;
    }
  }

  const bundle: StrategySignalBundle = {
    strategy_id: strategyId,
    display_name: strategy.metadata.display_name,
    strategy_config_hash: strategyConfigHash,
    artifact_model_id: artifactModelId,
    signal_config_hash: signalConfigHash,
    horizon: options.horizon,
    signals,
    signal_reasons: signalReasons,
    evaluated_bars: candles.length,
    long_signals: longCount,
    short_signals: shortCount,
    abstain_bars: abstainCount,
  };

  return {
    bundle: deepFreeze(bundle),
    resolver,
  };
}
