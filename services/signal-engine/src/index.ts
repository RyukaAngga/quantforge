/**
 * @quantforge/signal-engine — Phase 6a Public Exports
 *
 * Exports:
 *  - Types: SignalDirection, SignalStatus, SignalRejectionReason, SignalThresholdConfig,
 *           SignalEngineConfigOptions, SignalEngineConfig, SignalIdentityPayload,
 *           FeatureSnapshotIdentity, FeatureSnapshotResolver, ResearchSignal, SignalBuildInput
 *  - Primitives: compareIdentifier, canonicalSerialize, sha256Hex, deepFreeze,
 *                TimestampOverflowError, assertSafeTimestamp, safeAddTimestamp
 *  - Config & Validator: DEFAULT_P_META_THRESHOLD, DEFAULT_MIN_PREDICTED_RETURN,
 *                        DEFAULT_MAX_STALE_TOLERANCE_US, DEFAULT_SIGNAL_ENGINE_VERSION,
 *                        validateSignalThresholdFields, createSignalEngineConfig
 *  - Resolver: InMemoryFeatureSnapshotResolver
 *  - Manifest: compareResearchSignals, sortSignalsCanonically, computeSignalManifestHash
 *  - Builder: ResearchSignalBuilder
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
  ModelOutputDiagnosticStatus,
  ReferencePriceDiagnosticStatus,
  DiagnosticModelSource,
  SignalBuildDiagnostics,
  SignalBuildWithDiagnosticsResult,
} from './types.js';

export {
  compareIdentifier,
  canonicalSerialize,
  sha256Hex,
  deepFreeze,
  TimestampOverflowError,
  assertSafeTimestamp,
  assertSafeCandleIndex,
  safeAddTimestamp,
} from './utils/CanonicalSerializer.js';

export {
  DEFAULT_P_META_THRESHOLD,
  DEFAULT_MIN_PREDICTED_RETURN,
  DEFAULT_MAX_STALE_TOLERANCE_US,
  DEFAULT_SIGNAL_ENGINE_VERSION,
  validateSignalThresholdFields,
  createSignalEngineConfig,
} from './config/SignalEngineConfig.js';

export { InMemoryFeatureSnapshotResolver } from './registry/InMemoryFeatureSnapshotResolver.js';

export {
  compareResearchSignals,
  sortSignalsCanonically,
  computeSignalManifestHash,
} from './manifest/SignalManifest.js';

export { ResearchSignalBuilder } from './builder/ResearchSignalBuilder.js';
