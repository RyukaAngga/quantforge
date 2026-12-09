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

// Phase 9 Bagian 2 — Placebo Controls, Paired Significance, & Walk-Forward Ablation Runner
export {
  createDeterministicPrng,
  generatePolarityShufflePlacebo,
  generateBlockTimeShiftPlacebo,
  type PlaceboMode,
  type PlaceboInvarianceAudit,
  type PlaceboContextBatch,
  type GeneratePlaceboOptions,
} from './ablation/PlaceboContextGenerator.js';
export {
  evaluatePairedBlockSignificance,
  adjustPairedFamilyMultipleTesting,
  evaluateTrialDeflatedSharpe,
  type PairedBootstrapInput,
  type PairedSignificanceResult,
} from './ablation/PairedSignificanceTester.js';
export {
  ContextWalkForwardAblationRunner,
  formatPhase9StudyMarkdown,
  type AblationVerdict,
  type StrategyReplayAblationRow,
  type LatencyStressPointResult,
  type PlaceboControlComparison,
  type Phase9AblationInput,
  type Phase9AblationStudyReport,
} from './ablation/ContextWalkForwardAblationRunner.js';
