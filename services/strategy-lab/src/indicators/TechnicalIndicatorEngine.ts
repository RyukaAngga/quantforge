/**
 * QuantForge Phase 6.5 — TechnicalIndicatorEngine.
 *
 * Strictly causal streaming orchestrator computing all 19 technical & institutional-flow
 * indicators bar-by-bar over CanonicalCandleEvent sequences:
 *  - Moving Averages : SMA (fast/slow), EMA (fast/mid/slow/trend), WMA, VWMA
 *  - Momentum        : RSI, Stochastic RSI, MACD, ROC, CCI, Williams %R
 *  - Volatility      : Bollinger Bands (BB/BBW/%B), ATR (+ ATR%), Keltner Channels + TTM Squeeze, Donchian Channels
 *  - Trend Structure : DMI/ADX, Supertrend, Ichimoku Cloud (strictly causal)
 *  - Volume Flow     : UTC Session VWAP, Rolling VWAP, OBV (+ OBV EMA), MFI, CMF
 *
 * Guarantees:
 *  - Zero look-ahead (bar t depends exclusively on bars <= t).
 *  - Stream vs Batch bit-identical parity.
 *  - Automatic state reset on instrument/interval partition switches.
 *  - Explicit error on invalid OHLCV or non-monotonic timestamps within a partition.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { deepFreeze } from '@quantforge/signal-engine';
import type {
  IndicatorConfig,
  IndicatorConfigOptions,
  IndicatorSnapshot,
} from '../types.js';
import { createIndicatorConfig } from './IndicatorConfig.js';
import {
  EmaCalculator,
  SmaCalculator,
  VwmaCalculator,
  WmaCalculator,
} from './MovingAverages.js';
import {
  CciCalculator,
  MacdCalculator,
  RocCalculator,
  RsiCalculator,
  StochRsiCalculator,
  WilliamsRCalculator,
} from './MomentumIndicators.js';
import {
  AtrCalculator,
  BollingerBandsCalculator,
  DonchianChannelCalculator,
  KeltnerChannelCalculator,
  detectTtmSqueeze,
} from './VolatilityChannels.js';
import {
  DmiAdxCalculator,
  IchimokuCalculator,
  SupertrendCalculator,
} from './TrendStructureIndicators.js';
import {
  CmfCalculator,
  MfiCalculator,
  ObvCalculator,
  RollingVwapCalculator,
  SessionVwapCalculator,
} from './VolumeFlowIndicators.js';
import { normalizeZero, parseAndValidateCandle } from './validation.js';

export class TechnicalIndicatorEngine {
  public readonly config: Readonly<IndicatorConfig>;

  private readonly smaFast: SmaCalculator;
  private readonly smaSlow: SmaCalculator;
  private readonly emaFast: EmaCalculator;
  private readonly emaMid: EmaCalculator;
  private readonly emaSlow: EmaCalculator;
  private readonly emaTrend: EmaCalculator;
  private readonly wma: WmaCalculator;
  private readonly vwma: VwmaCalculator;

  private readonly rsi: RsiCalculator;
  private readonly stochRsi: StochRsiCalculator;
  private readonly macd: MacdCalculator;
  private readonly roc: RocCalculator;
  private readonly cci: CciCalculator;
  private readonly williamsR: WilliamsRCalculator;

  private readonly bollinger: BollingerBandsCalculator;
  private readonly atr: AtrCalculator;
  private readonly keltner: KeltnerChannelCalculator;
  private readonly donchian: DonchianChannelCalculator;

  private readonly dmiAdx: DmiAdxCalculator;
  private readonly supertrend: SupertrendCalculator;
  private readonly ichimoku: IchimokuCalculator;

  private readonly sessionVwap: SessionVwapCalculator;
  private readonly rollingVwap: RollingVwapCalculator;
  private readonly obv: ObvCalculator;
  private readonly mfi: MfiCalculator;
  private readonly cmf: CmfCalculator;

  private activePartitionKey: string | null = null;
  private lastTimestampUs: number | null = null;
  private nextBarIndex = 0;

  constructor(options?: IndicatorConfigOptions | IndicatorConfig) {
    this.config = createIndicatorConfig(options);

    this.smaFast = new SmaCalculator(this.config.sma_fast_period);
    this.smaSlow = new SmaCalculator(this.config.sma_slow_period);
    this.emaFast = new EmaCalculator(this.config.ema_fast_period);
    this.emaMid = new EmaCalculator(this.config.ema_mid_period);
    this.emaSlow = new EmaCalculator(this.config.ema_slow_period);
    this.emaTrend = new EmaCalculator(this.config.ema_trend_period);
    this.wma = new WmaCalculator(this.config.wma_period);
    this.vwma = new VwmaCalculator(this.config.vwma_period);

    this.rsi = new RsiCalculator(this.config.rsi_period);
    this.stochRsi = new StochRsiCalculator(
      this.config.stoch_rsi_period,
      this.config.stoch_rsi_k,
      this.config.stoch_rsi_d,
    );
    this.macd = new MacdCalculator(
      this.config.macd_fast_period,
      this.config.macd_slow_period,
      this.config.macd_signal_period,
    );
    this.roc = new RocCalculator(this.config.roc_period);
    this.cci = new CciCalculator(this.config.cci_period);
    this.williamsR = new WilliamsRCalculator(this.config.williams_r_period);

    this.bollinger = new BollingerBandsCalculator(
      this.config.bb_period,
      this.config.bb_std_multiplier,
    );
    this.atr = new AtrCalculator(this.config.atr_period);
    this.keltner = new KeltnerChannelCalculator(
      this.config.kc_ema_period,
      this.config.kc_atr_period,
      this.config.kc_atr_multiplier,
    );
    this.donchian = new DonchianChannelCalculator(this.config.donchian_period);

    this.dmiAdx = new DmiAdxCalculator(this.config.adx_period);
    this.supertrend = new SupertrendCalculator(
      this.config.supertrend_atr_period,
      this.config.supertrend_multiplier,
    );
    this.ichimoku = new IchimokuCalculator(
      this.config.ichimoku_tenkan_period,
      this.config.ichimoku_kijun_period,
      this.config.ichimoku_senkou_b_period,
      this.config.ichimoku_displacement,
    );

    this.sessionVwap = new SessionVwapCalculator();
    this.rollingVwap = new RollingVwapCalculator(this.config.rolling_vwap_period);
    this.obv = new ObvCalculator(this.config.obv_ema_period);
    this.mfi = new MfiCalculator(this.config.mfi_period);
    this.cmf = new CmfCalculator(this.config.cmf_period);
  }

  /** Resets all internal streaming state cleanly. */
  public reset(): void {
    this.smaFast.reset();
    this.smaSlow.reset();
    this.emaFast.reset();
    this.emaMid.reset();
    this.emaSlow.reset();
    this.emaTrend.reset();
    this.wma.reset();
    this.vwma.reset();

    this.rsi.reset();
    this.stochRsi.reset();
    this.macd.reset();
    this.roc.reset();
    this.cci.reset();
    this.williamsR.reset();

    this.bollinger.reset();
    this.atr.reset();
    this.keltner.reset();
    this.donchian.reset();

    this.dmiAdx.reset();
    this.supertrend.reset();
    this.ichimoku.reset();

    this.sessionVwap.reset();
    this.rollingVwap.reset();
    this.obv.reset();
    this.mfi.reset();
    this.cmf.reset();

    this.activePartitionKey = null;
    this.lastTimestampUs = null;
    this.nextBarIndex = 0;
  }

  /**
   * Streams one finalized candle into the engine and returns its deeply frozen causal snapshot.
   */
  public update(
    candle: CanonicalCandleEvent,
    explicitCandleIndex?: number,
  ): Readonly<IndicatorSnapshot> {
    if (!candle.is_closed) {
      throw new Error(
        `UNFINALIZED_CANDLE: TechnicalIndicatorEngine only accepts finalized candles (event_id=${candle.event_id})`,
      );
    }

    const bar = parseAndValidateCandle(candle);
    const partitionKey = `${candle.instrument}::${candle.interval}`;

    if (this.activePartitionKey !== null && this.activePartitionKey !== partitionKey) {
      this.reset();
    }

    if (this.lastTimestampUs !== null && bar.timestamp_us <= this.lastTimestampUs) {
      throw new Error(
        `NON_MONOTONIC_CANDLE_TIMESTAMP: candle end_time (${bar.timestamp_us}) must be strictly greater than previous (${this.lastTimestampUs})`,
      );
    }

    this.activePartitionKey = partitionKey;
    this.lastTimestampUs = bar.timestamp_us;

    const candleIndex = explicitCandleIndex ?? this.nextBarIndex;
    this.nextBarIndex++;

    const smaFastVal = this.smaFast.update(bar.close);
    const smaSlowVal = this.smaSlow.update(bar.close);
    const emaFastVal = this.emaFast.update(bar.close);
    const emaMidVal = this.emaMid.update(bar.close);
    const emaSlowVal = this.emaSlow.update(bar.close);
    const emaTrendVal = this.emaTrend.update(bar.close);
    const wmaVal = this.wma.update(bar.close);
    const vwmaVal = this.vwma.update(bar.close, bar.volume);

    const rsiVal = this.rsi.update(bar.close);
    const stochRsiVal = this.stochRsi.updateFromRsi(rsiVal);
    const macdVal = this.macd.update(bar.close);
    const rocVal = this.roc.update(bar.close);
    const cciVal = this.cci.update(bar);
    const williamsRVal = this.williamsR.update(bar);

    const bbVal = this.bollinger.update(bar.close);
    const atrVal = this.atr.update(bar);
    const atrPctVal = atrVal !== null ? normalizeZero(atrVal / bar.close) : null;
    const kcVal = this.keltner.update(bar);
    const ttmSqueezeVal = detectTtmSqueeze(bbVal, kcVal);
    const donchianVal = this.donchian.update(bar);

    const dmiAdxVal = this.dmiAdx.update(bar);
    const supertrendVal = this.supertrend.update(bar);
    const ichimokuVal = this.ichimoku.update(bar);

    const sessionVwapVal = this.sessionVwap.update(bar);
    const rollingVwapVal = this.rollingVwap.update(bar);
    const obvVal = this.obv.update(bar);
    const mfiVal = this.mfi.update(bar);
    const cmfVal = this.cmf.update(bar);

    return deepFreeze({
      candle_index: candleIndex,
      instrument: candle.instrument,
      interval: candle.interval,
      timestamp_us: bar.timestamp_us,
      close: normalizeZero(bar.close),
      indicator_config_hash: this.config.indicator_config_hash,

      sma_fast: smaFastVal,
      sma_slow: smaSlowVal,
      ema_fast: emaFastVal,
      ema_mid: emaMidVal,
      ema_slow: emaSlowVal,
      ema_trend: emaTrendVal,
      wma: wmaVal,
      vwma: vwmaVal,

      rsi: rsiVal,
      stoch_rsi: stochRsiVal,
      macd: macdVal,
      roc: rocVal,
      cci: cciVal,
      williams_r: williamsRVal,

      bollinger: bbVal,
      atr: atrVal,
      atr_pct: atrPctVal,
      keltner: kcVal,
      ttm_squeeze_on: ttmSqueezeVal,
      donchian: donchianVal,

      dmi_adx: dmiAdxVal,
      supertrend: supertrendVal,
      ichimoku: ichimokuVal,

      session_vwap: sessionVwapVal,
      rolling_vwap: rollingVwapVal,
      obv: obvVal,
      mfi: mfiVal,
      cmf: cmfVal,
    });
  }

  /**
   * Computes causal indicator snapshots for a full chronological batch of finalized candles.
   * Always resets first so batch execution is bit-identical to a fresh streaming run.
   */
  public computeBatch(
    candles: readonly CanonicalCandleEvent[],
  ): readonly Readonly<IndicatorSnapshot>[] {
    this.reset();
    const out: Readonly<IndicatorSnapshot>[] = new Array(candles.length);
    for (let i = 0; i < candles.length; i++) {
      out[i] = this.update(candles[i], i);
    }
    return out;
  }
}
