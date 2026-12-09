/**
 * QuantForge Phase 8 (Bagian 2) — System2ContextFeatureBridge.
 *
 * Bridges Phase 8 ContextFusedSnapshots directly into Phase 5 System 2 models
 * (LogisticMetaModel + RidgeReturnModel + computeExecutableNetReturn + buildFoldManifest)
 * and Phase 6.1 PaperExecutionEngine (`FOLD_MANIFEST_SET` mode) with ZERO modifications
 * to protected Phase 1–7.5 roots.
 *
 * Evaluates controlled expanding walk-forward OOS ablation:
 *   (A) PRICE_ONLY          (11 strictly causal technical features)
 *   (B) PRICE_PLUS_CONTEXT  (11 technical + 14 strictly causal context-fusion features)
 * enforcing exact EXECUTABLE_OPEN purging (i_train + 1 + H < val_start) and train-only
 * feature standardization on every fold.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  LogisticMetaModel,
  ModelEvaluator,
  RidgeReturnModel,
  buildFoldManifest,
  computeExecutableNetReturn,
  resolveResearchCostConfig,
} from '@quantforge/statistical-engine';
import type {
  ClassificationMetrics,
  FoldManifest,
  FoldManifestEntry,
  HypothesisDirection,
  RegressionMetrics,
  TargetHorizon,
} from '@quantforge/statistical-engine';
import {
  InMemoryFeatureSnapshotResolver,
  ResearchSignalBuilder,
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type { ResearchSignal } from '@quantforge/signal-engine';
import {
  PaperExecutionEngine,
  createExecutionConfig,
} from '@quantforge/paper-execution';
import type {
  ExecutionConfigOptions,
  SimulationResult,
} from '@quantforge/paper-execution';
import type { ContextFusedSnapshot } from '../types.js';

export const SYSTEM2_TECHNICAL_FEATURE_NAMES: readonly string[] = Object.freeze([
  'tech_rsi_centered',
  'tech_stoch_rsi_k_centered',
  'tech_macd_hist_pct',
  'tech_roc',
  'tech_atr_pct',
  'tech_bb_percent_b',
  'tech_bb_bandwidth',
  'tech_adx_scaled',
  'tech_supertrend_dir',
  'tech_cmf',
  'tech_session_vwap_dev',
]);

export const SYSTEM2_CONTEXT_FEATURE_NAMES: readonly string[] = Object.freeze([
  'ctx_asset_sentiment',
  'ctx_raw_market_sentiment',
  'ctx_fear_greed_centered',
  'ctx_emotion_fear',
  'ctx_emotion_greed',
  'ctx_emotion_panic',
  'ctx_emotion_uncertainty',
  'ctx_geopolitical_risk',
  'ctx_macro_surprise',
  'ctx_leader_shock',
  'ctx_viral_velocity_log',
  'ctx_source_consensus',
  'ctx_confidence',
  'ctx_sentiment_price_divergence',
]);

export interface System2ContextBridgeInput {
  readonly dataset_identity: string;
  readonly candles: readonly CanonicalCandleEvent[];
  readonly fused_snapshots: readonly Readonly<ContextFusedSnapshot>[];
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly min_train_candles: number;
  readonly val_window_candles: number;
  readonly min_train_samples?: number;
  readonly logistic_lambda?: number;
  readonly ridge_lambda?: number;
  readonly p_meta_threshold?: number;
  readonly min_predicted_return?: number;
  readonly execution_config?: ExecutionConfigOptions;
}

export interface System2ArmWalkForwardResult {
  readonly arm_name: 'PRICE_ONLY' | 'PRICE_PLUS_CONTEXT';
  readonly feature_names: readonly string[];
  readonly evaluated_folds: number;
  readonly skipped_folds: number;
  readonly oos_sample_count: number;
  readonly classification_metrics: Readonly<ClassificationMetrics>;
  readonly regression_metrics: Readonly<RegressionMetrics>;
  readonly fold_manifest: Readonly<FoldManifest>;
  readonly simulation_result: Readonly<SimulationResult>;
  readonly simulation_result_hash: string;
}

export interface System2ContextWalkForwardComparison {
  readonly dataset_identity: string;
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly price_only: Readonly<System2ArmWalkForwardResult>;
  readonly price_plus_context: Readonly<System2ArmWalkForwardResult>;
  readonly delta_roc_auc: number | null;
  readonly delta_log_loss: number | null;
  readonly delta_avg_net_return_bps: number;
  readonly delta_net_pnl_usdt: number;
  readonly comparison_hash: string;
}

function extractTechnicalRow(snap: Readonly<ContextFusedSnapshot>): number[] | null {
  const ind = snap.indicator_snapshot;
  if (
    ind.rsi === null ||
    ind.macd.histogram === null ||
    ind.roc === null ||
    ind.atr_pct === null ||
    ind.bollinger === null ||
    ind.bollinger.percent_b === null ||
    ind.dmi_adx.adx === null ||
    ind.supertrend === null ||
    ind.cmf === null
  ) {
    return null;
  }
  const stochK = ind.stoch_rsi.k !== null ? (ind.stoch_rsi.k - 50) / 50 : 0;
  const vwapDev = ind.session_vwap.deviation_pct ?? 0;
  return [
    (ind.rsi - 50) / 50,
    stochK,
    ind.macd.histogram / Math.max(ind.close, 1e-9),
    ind.roc / 100,
    ind.atr_pct,
    ind.bollinger.percent_b - 0.5,
    ind.bollinger.bandwidth,
    ind.dmi_adx.adx / 100,
    ind.supertrend.direction,
    ind.cmf,
    vwapDev / 100,
  ];
}

function extractContextRow(snap: Readonly<ContextFusedSnapshot>): number[] | null {
  const f = snap.raw_features;
  if (f.ctx_sentiment_price_divergence === null) {
    return null;
  }
  return [
    f.ctx_asset_sentiment,
    f.ctx_raw_market_sentiment,
    f.ctx_fear_greed_centered,
    f.ctx_emotion_fear,
    f.ctx_emotion_greed,
    f.ctx_emotion_panic,
    f.ctx_emotion_uncertainty,
    f.ctx_geopolitical_risk,
    f.ctx_macro_surprise,
    f.ctx_leader_shock,
    f.ctx_viral_velocity_log,
    f.ctx_source_consensus,
    f.ctx_confidence,
    f.ctx_sentiment_price_divergence,
  ];
}

function standardizeTrainAndVal(
  trainX: readonly (readonly number[])[],
  valX: readonly (readonly number[])[],
): { trainScaled: number[][]; valScaled: number[][] } {
  const P = trainX[0].length;
  const N = trainX.length;
  const means = new Array<number>(P).fill(0);
  const stds = new Array<number>(P).fill(1);

  for (let j = 0; j < P; j++) {
    let s = 0;
    for (let i = 0; i < N; i++) s += trainX[i][j];
    means[j] = s / N;
    let sq = 0;
    for (let i = 0; i < N; i++) {
      const d = trainX[i][j] - means[j];
      sq += d * d;
    }
    const sd = Math.sqrt(Math.max(0, sq / Math.max(1, N - 1)));
    stds[j] = sd > 1e-12 ? sd : 1;
  }

  const scale = (rows: readonly (readonly number[])[]): number[][] =>
    rows.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));

  return { trainScaled: scale(trainX), valScaled: scale(valX) };
}

function runSingleSystem2Arm(params: {
  readonly arm_name: 'PRICE_ONLY' | 'PRICE_PLUS_CONTEXT';
  readonly input: System2ContextBridgeInput;
  readonly rowsByIndex: readonly (number[] | null)[];
  readonly featureNames: readonly string[];
}): Readonly<System2ArmWalkForwardResult> {
  const { arm_name: armName, input, rowsByIndex, featureNames } = params;
  const candles = input.candles;
  const H = input.horizon;
  const direction = input.direction;
  const minTrainSamples = input.min_train_samples ?? 30;
  if (!Number.isSafeInteger(minTrainSamples) || minTrainSamples < 1) {
    throw new Error(`INVALID_WALK_FORWARD_PARAM: min_train_samples must be integer >= 1 (${String(minTrainSamples)})`);
  }
  if (!Number.isSafeInteger(input.val_window_candles) || input.val_window_candles < 1) {
    throw new Error(
      `INVALID_WALK_FORWARD_PARAM: val_window_candles must be integer >= 1 (${String(input.val_window_candles)})`,
    );
  }
  const pMetaThreshold =
    input.p_meta_threshold ?? input.execution_config?.p_meta_threshold ?? 0.5;
  const minPredReturn =
    input.min_predicted_return ?? input.execution_config?.min_predicted_return ?? -1.0;

  const execCfg = createExecutionConfig({
    latency_mode: 'ZERO_LATENCY',
    slippage_model: 'FIXED_BPS',
    fixed_slippage_bps: 1.0,
    taker_fee_bps: 5.0,
    ...(input.execution_config ?? {}),
    p_meta_threshold: pMetaThreshold,
    min_predicted_return: minPredReturn,
  });

  const costConfig = resolveResearchCostConfig({
    fee_bps: execCfg.taker_fee_bps,
    slippage_model: execCfg.slippage_model,
    fixed_slippage_bps: execCfg.fixed_slippage_bps,
    spread_bps: execCfg.spread_bps,
    volatility_multiplier: execCfg.volatility_multiplier,
    latency_slippage_bps: 0,
    cost_mode: 'ROUND_TRIP',
  });

  // Precompute EXECUTABLE_OPEN cost-aware labels: entry = open[i+1], exit = open[i+1+H]
  // using past-only decision-locked sigma_i when HALF_SPREAD_PLUS_VOLATILITY is active
  const volLookback = execCfg.volatility_window;
  const closePrices = candles.map((c) => Number(c.close));
  const netReturns: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = 0; i + 1 + H < candles.length; i++) {
    const entryOpen = Number(candles[i + 1].open);
    const exitOpen = Number(candles[i + 1 + H].open);
    let sigmaI = 0;
    if (execCfg.slippage_model === 'HALF_SPREAD_PLUS_VOLATILITY' && i >= volLookback + 1) {
      const logRets: number[] = [];
      for (let t = i - volLookback; t <= i - 1; t++) {
        logRets.push(Math.log(closePrices[t] / closePrices[t - 1]));
      }
      const meanR = logRets.reduce((a, b) => a + b, 0) / logRets.length;
      let ss = 0;
      for (const r of logRets) ss += (r - meanR) * (r - meanR);
      sigmaI = Math.sqrt(Math.max(0, ss / (logRets.length - 1)));
    }
    const res = computeExecutableNetReturn(direction, entryOpen, exitOpen, costConfig, sigmaI);
    netReturns[i] = res.net_return_exact;
  }

  // Shared ExpandingWalkForward schedule matching Phase 5.1 D1/D4 exactly:
  // purge_candles = H + 1 under EXECUTABLE_OPEN => train_end = val_start - (H + 1) - 1
  const purgeCandles = H + 1;
  const firstValStart = input.min_train_candles + purgeCandles;
  const numFolds = Math.max(
    0,
    Math.floor((candles.length - firstValStart) / input.val_window_candles),
  );
  if (numFolds === 0) {
    throw new Error(
      `INSUFFICIENT_CANDLES_FOR_WALK_FORWARD: need at least ${firstValStart + input.val_window_candles} candles (received ${candles.length})`,
    );
  }

  const featureSetVersion = `phase8-sys2-${armName.toLowerCase()}-v1.0.0`;
  const engineConfigHash = sha256Hex(
    canonicalSerialize({
      armName,
      featureNames,
      H,
      direction,
      logistic_lambda: input.logistic_lambda ?? 1.0,
      ridge_lambda: input.ridge_lambda ?? 1.0,
    }),
  );

  const resolver = new InMemoryFeatureSnapshotResolver();
  const signalBuilder = new ResearchSignalBuilder(
    {
      p_meta_threshold: pMetaThreshold,
      min_predicted_return: minPredReturn,
      max_stale_tolerance_us: 0,
      engine_version: 'phase8-sys2-bridge-v1.0.0',
    },
    resolver,
  );

  const manifestEntries: FoldManifestEntry[] = [];
  const oosSignals: ResearchSignal[] = [];
  const oosPredProbs: number[] = [];
  const oosActualBinary: number[] = [];
  const oosPredReturns: number[] = [];
  const oosActualReturns: number[] = [];

  let evaluatedFolds = 0;
  let skippedFolds = 0;

  for (let f = 0; f < numFolds; f++) {
    const valStart = firstValStart + f * input.val_window_candles;
    const valEnd = valStart + input.val_window_candles - 1;
    const trainEnd = valStart - purgeCandles - 1;

    const trainX: number[][] = [];
    const trainYBin: number[] = [];
    const trainYRet: number[] = [];

    // Strict causality: i <= trainEnd => i + 1 + H < valStart!
    for (let i = 0; i <= trainEnd; i++) {
      const row = rowsByIndex[i];
      const ret = netReturns[i];
      if (row !== null && ret !== null) {
        trainX.push(row);
        trainYBin.push(ret > 0 ? 1 : 0);
        trainYRet.push(ret);
      }
    }

    const valIndices: number[] = [];
    const valXRaw: number[][] = [];
    for (let i = valStart; i <= valEnd && i < candles.length; i++) {
      const row = rowsByIndex[i];
      if (row !== null) {
        valIndices.push(i);
        valXRaw.push(row);
      }
    }

    const valWindow = {
      train_start_candle_index: 0,
      train_end_candle_index: trainEnd,
      val_start_candle_index: valStart,
      val_end_candle_index: valEnd,
      val_start_timestamp_us: candles[valStart].end_time,
      val_end_timestamp_us: candles[valEnd].end_time,
      purge_candles: purgeCandles,
    };

    if (trainX.length < minTrainSamples || valIndices.length === 0) {
      skippedFolds++;
      manifestEntries.push({
        fold_index: f,
        direction,
        horizon: H,
        status: 'SKIPPED',
        logistic_model_id: null,
        ridge_model_id: null,
        window: valWindow,
        training_sample_count: trainX.length,
        val_sample_count: valIndices.length,
      });
      continue;
    }

    evaluatedFolds++;
    const { trainScaled, valScaled } = standardizeTrainAndVal(trainX, valXRaw);

    const logModel = new LogisticMetaModel({
      logistic_lambda: input.logistic_lambda ?? 1.0,
      logistic_max_iterations: 400,
    });
    logModel.fit(trainScaled, trainYBin);

    const ridgeModel = new RidgeReturnModel({
      ridge_lambda: input.ridge_lambda ?? 1.0,
    });
    ridgeModel.fit(trainScaled, trainYRet);

    const logModelId = `p8_log_${armName.toLowerCase()}_f${f}_${sha256Hex(canonicalSerialize({ engineConfigHash, f, w: logModel.getWeights() })).slice(0, 12)}`;
    const ridgeModelId = `p8_rdg_${armName.toLowerCase()}_f${f}_${sha256Hex(canonicalSerialize({ engineConfigHash, f, w: ridgeModel.getWeights() })).slice(0, 12)}`;

    manifestEntries.push({
      fold_index: f,
      direction,
      horizon: H,
      status: 'EVALUATED',
      logistic_model_id: logModelId,
      ridge_model_id: ridgeModelId,
      window: valWindow,
      training_sample_count: trainX.length,
      val_sample_count: valIndices.length,
    });

    const flatVal = new Float64Array(valScaled.length * featureNames.length);
    let ptr = 0;
    for (const row of valScaled) {
      for (const v of row) flatVal[ptr++] = v;
    }
    const valProbs = logModel.predictFlat(flatVal, valScaled.length, featureNames.length);
    const valPreds = ridgeModel.predictFlat(flatVal, valScaled.length, featureNames.length);

    for (let k = 0; k < valIndices.length; k++) {
      const barIdx = valIndices[k];
      const pMeta = valProbs[k];
      const predRet = valPreds[k];
      const actualRet = netReturns[barIdx];

      if (actualRet !== null) {
        oosPredProbs.push(pMeta);
        oosActualBinary.push(actualRet > 0 ? 1 : 0);
        oosPredReturns.push(predRet);
        oosActualReturns.push(actualRet);
      }

      const c = candles[barIdx];
      const snapId = `p8_snap_${armName}_f${f}_i${barIdx}`;
      const snapIdentity = {
        feature_snapshot_id: snapId,
        feature_set_version: featureSetVersion,
        dataset_identity: input.dataset_identity,
        instrument: c.instrument,
        interval: c.interval,
        candle_index: barIdx,
        timestamp_us: c.end_time,
      };
      resolver.register(snapIdentity);

      const candId = `p8_cand_${armName}_f${f}_i${barIdx}_${direction}_H${H}`;
      const built = signalBuilder.build({
        candidate: {
          candidate_id: candId,
          match_id: `p8_m_${barIdx}`,
          pattern_id: `p8_sys2_${armName.toLowerCase()}`,
          pattern: 'EVERY_BAR',
          direction,
          instrument: c.instrument,
          interval: c.interval,
          candidate_candle_index: barIdx,
          candidate_timestamp_us: c.end_time,
          source_event_ids: [c.event_id],
        },
        horizon: H,
        feature_snapshot: snapIdentity,
        reference_price: Number(c.close),
        logistic_prediction: {
          candidate_id: candId,
          horizon: H,
          direction,
          timestamp_us: c.end_time,
          p_meta: pMeta,
          actual_label: actualRet !== null ? (actualRet > 0 ? 1 : 0) : null,
          model_id: logModelId,
          fold_index: f,
        },
        ridge_prediction: {
          candidate_id: candId,
          horizon: H,
          direction,
          timestamp_us: c.end_time,
          predicted_return: predRet,
          actual_return: actualRet,
          model_id: ridgeModelId,
          fold_index: f,
        },
        logistic_model_id: logModelId,
        ridge_model_id: ridgeModelId,
      });
      oosSignals.push(built);
    }
  }

  const foldManifest = buildFoldManifest({
    dataset_identity: input.dataset_identity,
    feature_set_version: featureSetVersion,
    engine_config_hash: engineConfigHash,
    label_mode: 'EXECUTABLE_OPEN',
    cost_mode: 'ROUND_TRIP',
    direction,
    horizon: H,
    walk_forward_config: {
      max_horizon: H,
      min_train_candles: input.min_train_candles,
      val_window_candles: input.val_window_candles,
      min_train_samples: minTrainSamples,
      label_mode: 'EXECUTABLE_OPEN',
    },
    total_candles: candles.length,
    folds: manifestEntries,
  });

  // Execute OOS signals directly through Phase 6.1 PaperExecutionEngine in FOLD_MANIFEST_SET mode!
  const paperEngine = new PaperExecutionEngine(execCfg, resolver);
  const runOutput = paperEngine.run({
    admission_mode: 'FOLD_MANIFEST_SET',
    dataset_identity: input.dataset_identity,
    candles,
    signals: oosSignals,
    fold_manifests: [foldManifest],
    signal_config_hash: signalBuilder.config.signal_config_hash,
    resolver,
  });

  return deepFreeze({
    arm_name: armName,
    feature_names: featureNames,
    evaluated_folds: evaluatedFolds,
    skipped_folds: skippedFolds,
    oos_sample_count: oosPredProbs.length,
    classification_metrics: ModelEvaluator.evaluateClassification(oosPredProbs, oosActualBinary),
    regression_metrics: ModelEvaluator.evaluateRegression(oosPredReturns, oosActualReturns),
    fold_manifest: foldManifest,
    simulation_result: runOutput.result,
    simulation_result_hash: runOutput.simulation_result_hash,
  });
}

/**
 * Runs controlled Expanding Walk-Forward System 2 ablation comparing:
 *   PRICE_ONLY vs PRICE_PLUS_CONTEXT
 * on identical folds and executes both through Phase 6.1 PaperExecutionEngine (`FOLD_MANIFEST_SET`).
 */
export function runSystem2ContextWalkForwardComparison(
  input: System2ContextBridgeInput,
): Readonly<System2ContextWalkForwardComparison> {
  if (input.candles.length !== input.fused_snapshots.length) {
    throw new Error(
      `LENGTH_MISMATCH: candles (${input.candles.length}) !== fused_snapshots (${input.fused_snapshots.length})`,
    );
  }

  // Ensure both arms share identical valid sample mask (fair apples-to-apples comparison!)
  const priceOnlyRows: (number[] | null)[] = new Array(input.candles.length).fill(null);
  const pricePlusContextRows: (number[] | null)[] = new Array(input.candles.length).fill(null);

  for (let i = 0; i < input.fused_snapshots.length; i++) {
    const tech = extractTechnicalRow(input.fused_snapshots[i]);
    const ctx = extractContextRow(input.fused_snapshots[i]);
    if (tech !== null && ctx !== null) {
      priceOnlyRows[i] = tech;
      pricePlusContextRows[i] = [...tech, ...ctx];
    }
  }

  const priceOnly = runSingleSystem2Arm({
    arm_name: 'PRICE_ONLY',
    input,
    rowsByIndex: priceOnlyRows,
    featureNames: SYSTEM2_TECHNICAL_FEATURE_NAMES,
  });

  const pricePlusContext = runSingleSystem2Arm({
    arm_name: 'PRICE_PLUS_CONTEXT',
    input,
    rowsByIndex: pricePlusContextRows,
    featureNames: [...SYSTEM2_TECHNICAL_FEATURE_NAMES, ...SYSTEM2_CONTEXT_FEATURE_NAMES],
  });

  const aucBase = priceOnly.classification_metrics.roc_auc;
  const aucCtx = pricePlusContext.classification_metrics.roc_auc;
  const llBase = priceOnly.classification_metrics.log_loss;
  const llCtx = pricePlusContext.classification_metrics.log_loss;

  const deltaRocAuc = aucBase !== null && aucCtx !== null ? aucCtx - aucBase : null;
  const deltaLogLoss = llBase !== null && llCtx !== null ? llCtx - llBase : null;
  const deltaAvgBps =
    pricePlusContext.simulation_result.trade_metrics.avg_net_return_bps -
    priceOnly.simulation_result.trade_metrics.avg_net_return_bps;
  const deltaNetPnl =
    pricePlusContext.simulation_result.trade_metrics.net_pnl_usdt -
    priceOnly.simulation_result.trade_metrics.net_pnl_usdt;

  const comparisonHash = sha256Hex(
    canonicalSerialize({
      dataset_identity: input.dataset_identity,
      direction: input.direction,
      horizon: input.horizon,
      price_only_hash: priceOnly.simulation_result_hash,
      price_plus_context_hash: pricePlusContext.simulation_result_hash,
      price_only_manifest_hash: priceOnly.fold_manifest.fold_manifest_hash,
      price_plus_context_manifest_hash: pricePlusContext.fold_manifest.fold_manifest_hash,
    }),
  );

  return deepFreeze({
    dataset_identity: input.dataset_identity,
    direction: input.direction,
    horizon: input.horizon,
    price_only: priceOnly,
    price_plus_context: pricePlusContext,
    delta_roc_auc: deltaRocAuc,
    delta_log_loss: deltaLogLoss,
    delta_avg_net_return_bps: Object.is(deltaAvgBps, -0) ? 0 : deltaAvgBps,
    delta_net_pnl_usdt: Object.is(deltaNetPnl, -0) ? 0 : deltaNetPnl,
    comparison_hash: comparisonHash,
  });
}
