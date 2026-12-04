/**
 * @quantforge/signal-engine — Milestone M1 Public Exports
 *
 * Exports shared deterministic serialization/ordering/timestamp primitives
 * and Phase 6a Signal Engine DTO contracts.
 * (Milestone M2 will add SignalEngineConfig, InMemoryFeatureSnapshotResolver,
 *  SignalManifest, and ResearchSignalBuilder exports.)
 */

export type {
  SignalDirection,
  SignalStatus,
  SignalRejectionReason,
  SignalThresholdConfig,
  SignalEngineConfigOptions,
  SignalEngineConfig,
  SignalIdentityPayload,
  FeatureSnapshotIdentity,
  FeatureSnapshotResolver,
  ResearchSignal,
  SignalBuildInput,
} from './types.js';

export {
  compareIdentifier,
  canonicalSerialize,
  sha256Hex,
  deepFreeze,
  TimestampOverflowError,
  assertSafeTimestamp,
  safeAddTimestamp,
} from './utils/CanonicalSerializer.js';
