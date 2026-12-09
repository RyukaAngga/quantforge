/**
 * QuantForge Phase 9 — @quantforge/context-replay Public API
 */

export * from './types.js';
export {
  DEFAULT_AVAILABILITY_LAG_POLICY,
  DEFAULT_REPLAY_CONFIG_PAYLOAD,
  createReplayConfig,
  applyAvailabilityLagPolicy,
} from './config/ReplayConfig.js';
export {
  resampleCandlesToTimeframe,
  type ResampleOptions,
} from './data/TimeframeResampler.js';
export {
  HistoricalContextReplayer,
  type HistoricalReplayInput,
} from './replay/HistoricalContextReplayer.js';
export {
  EventStudyAnalyzer,
  type EventStudyInput,
} from './replay/EventStudyAnalyzer.js';
