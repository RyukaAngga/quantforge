/**
 * QuantForge Phase 6.5 — @quantforge/strategy-lab Public API
 */

export * from './types.js';
export * from './strategy/types.js';
export {
  DEFAULT_INDICATOR_CONFIG_PAYLOAD,
  createIndicatorConfig,
} from './indicators/IndicatorConfig.js';
export {
  NumericRingBuffer,
  normalizeZero,
  parseAndValidateCandle,
} from './indicators/validation.js';
export {
  SmaCalculator,
  EmaCalculator,
  WmaCalculator,
  VwmaCalculator,
} from './indicators/MovingAverages.js';
export {
  RsiCalculator,
  StochRsiCalculator,
  MacdCalculator,
  RocCalculator,
  CciCalculator,
  WilliamsRCalculator,
} from './indicators/MomentumIndicators.js';
export {
  BollingerBandsCalculator,
  AtrCalculator,
  KeltnerChannelCalculator,
  detectTtmSqueeze,
  DonchianChannelCalculator,
} from './indicators/VolatilityChannels.js';
export {
  DmiAdxCalculator,
  SupertrendCalculator,
  IchimokuCalculator,
} from './indicators/TrendStructureIndicators.js';
export {
  SessionVwapCalculator,
  RollingVwapCalculator,
  ObvCalculator,
  MfiCalculator,
  CmfCalculator,
} from './indicators/VolumeFlowIndicators.js';
export { TechnicalIndicatorEngine } from './indicators/TechnicalIndicatorEngine.js';

// Phase 6.5 Bagian 2 — Strategy DSL, Built-in Legendary/Institutional Strategies, Presets, Adapter, Arena
export {
  TurtleDonchianBreakoutStrategy,
  TtmSqueezeMomentumStrategy,
  VwapInstitutionalPullbackStrategy,
  IchimokuKumoBreakoutStrategy,
  SupertrendAdxMacdConfluenceStrategy,
  SessionLiquiditySweepStrategy,
  ConnorsRsiBollingerMeanReversionStrategy,
  CompositeRuleStrategy,
  DeterministicRandomBaselineStrategy,
  createDefaultInstitutionalStrategySuite,
  type TurtleDonchianOptions,
  type TtmSqueezeOptions,
  type VwapPullbackOptions,
  type IchimokuBreakoutOptions,
  type SupertrendCtaOptions,
  type LiquiditySweepOptions,
  type ConnorsMeanReversionOptions,
  type RandomBaselineOptions,
} from './strategy/BuiltInStrategies.js';
export {
  MARKET_EXECUTION_PRESETS,
  createMarketExecutionConfig,
  getIdxTickSizeIdr,
  estimateOvernightRolloverDragBps,
  type MarketPresetName,
  type MarketPresetSpec,
} from './adapter/MarketExecutionPresets.js';
export {
  generateStrategySignals,
  type StrategySignalAdaptationResult,
} from './adapter/StrategyToSignalAdapter.js';
export { StrategyComparisonArena } from './arena/StrategyComparisonArena.js';
export {
  normalCdf,
  normalInvCdf,
  computeExpectedMaxNullSharpe,
  evaluateDeflatedSharpe,
  computeBenjaminiHochbergQValues,
  type DeflatedSharpeEvaluation,
} from './arena/MultipleTestingStats.js';
