/**
 * @quantforge/paper-execution — Phase 6b Public Exports
 *
 * Deterministic paper-execution simulation engine (local-first, offline-capable).
 * Zero live trading, zero exchange SDKs, zero private keys, zero third-party AI APIs.
 */

export type {
  AdmissionMode,
  LatencyMode,
  SlippageModelType,
  PositionState,
  ExecutionRequestStatus,
  FillActionType,
  AdmissionRejectionReason,
  ExecutionConfigIdentityPayload,
  ExecutionConfigOptions,
  ExecutionConfig,
  PaperExecutionRequest,
  PaperFill,
  PaperPosition,
  EquityObservation,
  SimulationIdentity,
  FoldManifestSetSimulationIdentity,
  TradeMetrics,
  TimeSeriesMetrics,
  SimulationResult,
  SimulationMetadata,
  SingleModelSimulationRunInput,
  FoldManifestSetSimulationRunInput,
  SimulationRunInput,
  SimulationRunOutput,
} from './types.js';

export {
  DEFAULT_TARGET_NOTIONAL_USDT,
  DEFAULT_INITIAL_EQUITY_USDT,
  DEFAULT_INTERVAL_US,
  DEFAULT_LATENCY_MODE,
  DEFAULT_FIXED_LATENCY_US,
  DEFAULT_MIN_LATENCY_US,
  DEFAULT_MAX_LATENCY_US,
  DEFAULT_SLIPPAGE_MODEL,
  DEFAULT_FIXED_SLIPPAGE_BPS,
  DEFAULT_SPREAD_BPS,
  DEFAULT_VOLATILITY_MULTIPLIER,
  DEFAULT_VOLATILITY_WINDOW,
  DEFAULT_TAKER_FEE_BPS,
  DEFAULT_MAX_FILL_WAIT_US,
  DEFAULT_SIMULATION_SEED,
  createExecutionConfig,
} from './config/ExecutionConfig.js';

export {
  SimulationClock,
  assertSafeTimestamp,
  safeAddTimestamp,
  TimestampOverflowError,
} from './clock/SimulationClock.js';

export { comparePhase2Trades } from './ordering/Phase2TradeComparator.js';

export type {
  MarketEvent,
  SameTimestampFillOrderKey,
} from './ordering/EventOrdering.js';
export {
  compareCandles,
  compareMarketEvents,
  compareSameTimestampFills,
  comparePaperPositions,
} from './ordering/EventOrdering.js';

export {
  computeLatencyUs,
  computeExecutionTiming,
} from './execution/LatencyModel.js';

export {
  computeDecisionLockedVolatility,
  computeSlippageRate,
  applySlippage,
  parseCandleOpenPrice,
  parseCandleClosePrice,
} from './execution/SlippageModel.js';

export {
  PNL_CONSERVATION_EPSILON,
  findNextEligibleEntryCandleIndex,
  computeTakerFeeUsdt,
  buildEntryFill,
  buildExitFill,
  computeClosedPositionPnl,
} from './execution/PaperOrderMatcher.js';

export type { OpenPositionForMtm } from './accounting/EquityCalculator.js';
export {
  computeUnrealizedGrossPnl,
  computePeriodicReturn,
  computeEquityObservation,
} from './accounting/EquityCalculator.js';

export {
  deriveCryptoPeriodsPerYear,
  computeTradeMetrics,
  computeTimeSeriesMetrics,
} from './metrics/PerformanceMetrics.js';

export { PaperExecutionEngine } from './engine/PaperExecutionEngine.js';
