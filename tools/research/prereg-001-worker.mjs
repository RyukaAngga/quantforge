import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  StatisticalEngineConfig,
  ExpandingWalkForward,
  LogisticMetaModel,
  RidgeReturnModel,
  ModelEvaluator,
  ModelLineage,
  MODEL_ID_SCHEMA_VERSION,
  buildFoldManifest,
  resolveFeatureSet,
  computeQuantileThreshold,
  compareIdentifier,
} from '../../services/statistical-engine/dist/index.js';

/**
 * Zero-swap expanding walk-forward worker operating directly on contiguous
 * Float64Array buffers shared via SharedArrayBuffer (no 128k boxed DatasetSample
 * objects, no per-fold number[][] copies, no retained train_indices arrays).
 *
 * Bit-identical (`Object.is` weights/predictions, identical `fold_manifest_hash`
 * and `predictions_sha256`) to `StatisticalEngine.runExpandingWalkForward`.
 */

const STATUS_UNASSIGNED = 0;
const STATUS_PREDICTED = 1;
const STATUS_INITIAL_TRAIN_WINDOW = 2;
const STATUS_NO_FOLDS = 3;
const STATUS_AFTER_LAST_FOLD = 4;
const STATUS_FOLD_SKIPPED = 5;
const STATUS_INVALID_FEATURES = 6;

const STATUS_CODE_TO_REASON = Object.freeze({
  [STATUS_INITIAL_TRAIN_WINDOW]: 'INITIAL_TRAIN_WINDOW',
  [STATUS_NO_FOLDS]: 'NO_FOLDS',
  [STATUS_AFTER_LAST_FOLD]: 'AFTER_LAST_FOLD',
  [STATUS_FOLD_SKIPPED]: 'FOLD_SKIPPED',
  [STATUS_INVALID_FEATURES]: 'INVALID_FEATURES',
});

function evaluateClassificationStrict(predictions, actuals) {
  if (predictions.length !== actuals.length) {
    throw new Error(`METRIC_LENGTH_MISMATCH: predictions (${predictions.length}) !== actuals (${actuals.length})`);
  }
  const N = predictions.length;
  for (let i = 0; i < N; i++) {
    if (!Number.isFinite(predictions[i]) || !Number.isFinite(actuals[i])) {
      throw new Error(`NON_FINITE_METRIC_INPUT: non-finite classification input at index ${i}`);
    }
  }
  const metrics = ModelEvaluator.evaluateClassification(predictions, actuals);
  if (N === 0) return metrics;

  let posCount = 0;
  for (let i = 0; i < N; i++) {
    if (actuals[i] === 1) posCount++;
  }
  const expectRoc = posCount > 0 && posCount < N;
  const expectPr = posCount > 0;
  const assertFinite = (name, val) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`NON_FINITE_METRIC_OUTPUT: classification metric "${name}" must be finite (received: ${String(val)})`);
    }
  };
  assertFinite('log_loss', metrics.log_loss);
  assertFinite('brier_score', metrics.brier_score);
  assertFinite('positive_rate', metrics.positive_rate);
  if (expectRoc) assertFinite('roc_auc', metrics.roc_auc);
  if (expectPr) assertFinite('pr_auc', metrics.pr_auc);
  return metrics;
}

function evaluateRegressionStrict(predictions, actuals) {
  if (predictions.length !== actuals.length) {
    throw new Error(`METRIC_LENGTH_MISMATCH: predictions (${predictions.length}) !== actuals (${actuals.length})`);
  }
  const N = predictions.length;
  for (let i = 0; i < N; i++) {
    if (!Number.isFinite(predictions[i]) || !Number.isFinite(actuals[i])) {
      throw new Error(`NON_FINITE_METRIC_INPUT: non-finite regression input at index ${i}`);
    }
  }
  const raw = ModelEvaluator.evaluateRegression(predictions, actuals);
  if (N === 0) return raw;

  let sumY = 0;
  let sumYHat = 0;
  for (let i = 0; i < N; i++) {
    sumY += actuals[i];
    sumYHat += predictions[i];
  }
  const meanY = sumY / N;
  const meanYHat = sumYHat / N;
  let sst = 0;
  let denYHat = 0;
  for (let i = 0; i < N; i++) {
    const dy = actuals[i] - meanY;
    const dyHat = predictions[i] - meanYHat;
    sst += dy * dy;
    denYHat += dyHat * dyHat;
  }
  const hasActualVar = sst > 1e-12;
  const hasCorrDen = Math.sqrt(sst * denYHat) > 1e-12;
  const assertFinite = (name, val) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`NON_FINITE_METRIC_OUTPUT: regression metric "${name}" must be finite (received: ${String(val)})`);
    }
  };
  assertFinite('mae', raw.mae);
  assertFinite('rmse', raw.rmse);
  assertFinite('sign_agreement', raw.sign_agreement);
  if (hasActualVar) assertFinite('r2', raw.r2);
  if (hasCorrDen) assertFinite('correlation', raw.correlation);
  return raw;
}

function hashCompactPredictions(candidateIds, predOrigIdx, predFoldIdx, logPMeta, ridgePredRet, count) {
  const h = createHash('sha256');
  for (let i = 0; i < count; i++) {
    h.update(`${candidateIds[predOrigIdx[i]]}:${predFoldIdx[i]}:${logPMeta[i].toFixed(17)}|`);
  }
  h.update('||');
  for (let i = 0; i < count; i++) {
    h.update(`${candidateIds[predOrigIdx[i]]}:${predFoldIdx[i]}:${ridgePredRet[i].toFixed(17)}|`);
  }
  return h.digest('hex');
}

/**
 * Executes one-way chronological expanding walk-forward directly on flat typed arrays.
 * Exported so unit tests can assert byte-identical equality against `StatisticalEngine.runExpandingWalkForward`.
 */
export function runFlatExpandingWalkForward(msg, onProgress) {
  const {
    taskId = 0,
    stageLabel = 'wf',
    totalCandles,
    eventTimesSab,
    allFeatureNames,
    featureSetVersion,
    direction,
    horizon,
    datasetIdentity,
    walkForwardConfig,
    candidateIds,
    candleIndicesSab,
    flatFeaturesSab,
    binLabelsSab,
    contTargetsSab,
    labelValidSab,
    plantedFeatureColIdx,
    plantedDelta,
    plantedRoundTripCostApprox,
    createdAtUs = 0,
  } = msg;

  if (typeof datasetIdentity !== 'string' || datasetIdentity.trim().length === 0) {
    throw new Error('INVALID_DATASET_IDENTITY: explicit non-empty dataset_identity is required');
  }
  if (!Number.isSafeInteger(createdAtUs) || createdAtUs < 0) {
    throw new Error(`INVALID_CREATED_AT_US: expected non-negative safe integer (received: ${String(createdAtUs)})`);
  }

  const eventTimesUs = eventTimesSab instanceof Float64Array ? eventTimesSab : new Float64Array(eventTimesSab);
  const candleIndices = candleIndicesSab instanceof Int32Array ? candleIndicesSab : new Int32Array(candleIndicesSab);
  const flatFeatures = flatFeaturesSab instanceof Float64Array ? flatFeaturesSab : new Float64Array(flatFeaturesSab);
  const binLabels = binLabelsSab instanceof Float64Array ? binLabelsSab : new Float64Array(binLabelsSab);
  const contTargets = contTargetsSab instanceof Float64Array ? contTargetsSab : new Float64Array(contTargetsSab);
  const labelValid = labelValidSab instanceof Uint8Array ? labelValidSab : new Uint8Array(labelValidSab);

  const fSet = resolveFeatureSet(featureSetVersion);
  const activeNames = fSet.active_features;
  const activeP = activeNames.length;
  const totalCols = allFeatureNames.length;
  const activeColIndices = new Int32Array(activeP);
  for (let k = 0; k < activeP; k++) {
    const idx = allFeatureNames.indexOf(activeNames[k]);
    if (idx < 0) throw new Error(`Missing column "${activeNames[k]}" in shared feature buffer`);
    activeColIndices[k] = idx;
  }

  const config = new StatisticalEngineConfig();
  const maxSupportedHorizon = Math.max(...config.supported_horizons);
  const wf = new ExpandingWalkForward({
    max_horizon: walkForwardConfig?.max_horizon ?? maxSupportedHorizon,
    min_train_candles: walkForwardConfig?.min_train_candles ?? 2880,
    val_window_candles: walkForwardConfig?.val_window_candles ?? 1440,
    min_train_samples: walkForwardConfig?.min_train_samples,
    label_mode: walkForwardConfig?.label_mode ?? config.label_mode,
  });

  if (horizon > wf.maxHorizon) {
    throw new Error(`INVALID_WALK_FORWARD_CONFIG: horizon (${horizon}) exceeds configured max_horizon (${wf.maxHorizon})`);
  }

  const M = candidateIds.length;

  // Deterministic ordering by (candidate_candle_index, compareIdentifier(candidate_id))
  let alreadySorted = true;
  for (let i = 1; i < M; i++) {
    const ca = candleIndices[i - 1];
    const cb = candleIndices[i];
    if (ca > cb || (ca === cb && compareIdentifier(candidateIds[i - 1], candidateIds[i]) > 0)) {
      alreadySorted = false;
      break;
    }
  }
  const order = new Int32Array(M);
  if (alreadySorted) {
    for (let i = 0; i < M; i++) order[i] = i;
  } else {
    const tmp = Array.from({ length: M }, (_, i) => i);
    tmp.sort((a, b) => {
      const ca = candleIndices[a];
      const cb = candleIndices[b];
      if (ca !== cb) return ca - cb;
      return compareIdentifier(candidateIds[a], candidateIds[b]);
    });
    for (let i = 0; i < M; i++) order[i] = tmp[i];
  }

  // Enforce unique candidate_id within (direction, horizon) (E2), then drop Set immediately
  {
    const seen = new Set();
    for (let i = 0; i < M; i++) {
      const cid = candidateIds[order[i]];
      if (seen.has(cid)) {
        throw new Error(`DUPLICATE_CANDIDATE_ID: duplicate candidate_id "${cid}" within (${direction}, H=${horizon})`);
      }
      seen.add(cid);
    }
  }

  // Precompute active-feature validity strictly over activeColIndices (1 byte per candidate)
  const hasPlanted = plantedFeatureColIdx !== undefined && plantedDelta !== undefined;
  const plantedCost = plantedRoundTripCostApprox ?? 0.0012;
  const rowValid = new Uint8Array(M);
  for (let i = 0; i < M; i++) {
    const baseOff = i * totalCols;
    let ok = true;
    for (let k = 0; k < activeP; k++) {
      if (!Number.isFinite(flatFeatures[baseOff + activeColIndices[k]])) {
        ok = false;
        break;
      }
    }
    rowValid[i] = ok ? 1 : 0;
  }

  const schedule = wf.generateSchedule(totalCandles);
  const purgeCandles = wf.getPurgeCandles(horizon);
  const firstValStart = wf.getFirstValStartCandleIndex();
  const lastValEnd = schedule.length > 0 ? schedule[schedule.length - 1].val_end_candle_index : -1;

  // Compute exact tight buffer capacities before allocating contiguous Float64Arrays
  const maxTrainEnd =
    schedule.length > 0 ? schedule[schedule.length - 1].val_start_candle_index - purgeCandles - 1 : -1;
  let maxTrainValid = 0;
  let maxOosCandidates = 0;
  for (let i = 0; i < M; i++) {
    const cIdx = candleIndices[i];
    if (cIdx >= 0 && cIdx <= maxTrainEnd && rowValid[i] === 1 && labelValid[i] === 1) {
      if (!Number.isNaN(binLabels[i]) && !Number.isNaN(contTargets[i])) {
        maxTrainValid++;
      }
    }
    if (schedule.length > 0 && cIdx >= firstValStart && cIdx <= lastValEnd && rowValid[i] === 1) {
      maxOosCandidates++;
    }
  }

  // Single expanding reusable training matrix (e.g. ~21 MB for 128k x 21 — zero per-fold allocation!)
  const trainFlatX = new Float64Array(maxTrainValid * activeP);
  const trainYBin = new Float64Array(maxTrainValid);
  const trainYCont = new Float64Array(maxTrainValid);

  // Compact OOS prediction output buffers (e.g. ~3 MB total — transferred zero-copy!)
  const predOrigIdx = new Int32Array(maxOosCandidates);
  const predFoldIdx = new Int32Array(maxOosCandidates);
  const logPMeta = new Float64Array(maxOosCandidates);
  const ridgePredRet = new Float64Array(maxOosCandidates);
  let predLen = 0;

  // Coverage partition status tracker (128 KB instead of 40 MB of string Sets/Records)
  const candStatus = new Uint8Array(M);
  const markStatus = (origIdx, code) => {
    if (candStatus[origIdx] !== STATUS_UNASSIGNED) {
      throw new Error(
        `COVERAGE_INVARIANT_VIOLATION: candidate_id "${candidateIds[origIdx]}" assigned multiple statuses`,
      );
    }
    candStatus[origIdx] = code;
  };

  // Priority 1, 2, 3 (E2): candidates outside any generated fold window
  for (let pos = 0; pos < M; pos++) {
    const origIdx = order[pos];
    const cIdx = candleIndices[origIdx];
    if (cIdx < firstValStart) {
      markStatus(origIdx, STATUS_INITIAL_TRAIN_WINDOW);
    } else if (schedule.length === 0) {
      markStatus(origIdx, STATUS_NO_FOLDS);
    } else if (cIdx > lastValEnd) {
      markStatus(origIdx, STATUS_AFTER_LAST_FOLD);
    }
  }

  // Determine max valid validation rows in any single fold for reusable valFlatX buffer
  let maxSingleFoldVal = 0;
  {
    let scan = 0;
    for (let f = 0; f < schedule.length; f++) {
      const vs = schedule[f].val_start_candle_index;
      const ve = schedule[f].val_end_candle_index;
      while (scan < M && candleIndices[order[scan]] < vs) scan++;
      let cnt = 0;
      while (scan < M && candleIndices[order[scan]] <= ve) {
        if (rowValid[order[scan]] === 1) cnt++;
        scan++;
      }
      if (cnt > maxSingleFoldVal) maxSingleFoldVal = cnt;
    }
  }
  const valFlatX = new Float64Array(maxSingleFoldVal * activeP);
  const valOrigBatch = new Int32Array(maxSingleFoldVal);

  const manifestEntries = [];
  const foldThresholds = [];
  const labeledLogProbs = [];
  const labeledLogActuals = [];
  const labeledRidgePreds = [];
  const labeledRidgeActuals = [];

  let evaluatedFoldCount = 0;
  let trainCursor = 0;
  let trainCount = 0;
  let valCursor = 0;

  // Skip any negative candle indices for training cursor (defensive parity with cIdx >= 0)
  while (trainCursor < M && candleIndices[order[trainCursor]] < 0) trainCursor++;

  for (let f = 0; f < schedule.length; f++) {
    const foldT0 = performance.now();
    const entry = schedule[f];
    const trainStart = 0;
    const trainEnd = entry.val_start_candle_index - purgeCandles - 1;

    // Monotonically append newly eligible training rows into trainFlatX prefix
    while (trainCursor < M && candleIndices[order[trainCursor]] <= trainEnd) {
      const origIdx = order[trainCursor++];
      if (rowValid[origIdx] === 1 && labelValid[origIdx] === 1) {
        let bin = binLabels[origIdx];
        let cont = contTargets[origIdx];
        if (!Number.isNaN(bin) && !Number.isNaN(cont)) {
          const srcOff = origIdx * totalCols;
          if (hasPlanted) {
            const signalSign = flatFeatures[srcOff + plantedFeatureColIdx] >= 0 ? 1 : -1;
            cont = cont + signalSign * plantedDelta;
            bin = cont > plantedCost ? 1 : 0;
          }
          const dstOff = trainCount * activeP;
          for (let k = 0; k < activeP; k++) {
            trainFlatX[dstOff + k] = flatFeatures[srcOff + activeColIndices[k]];
          }
          trainYBin[trainCount] = bin;
          trainYCont[trainCount] = cont;
          trainCount++;
        }
      }
    }

    // Locate validation window slice [valStartPos, valEndPos) in sorted order
    const valStart = entry.val_start_candle_index;
    const valEnd = entry.val_end_candle_index;
    while (valCursor < M && candleIndices[order[valCursor]] < valStart) valCursor++;
    const valStartPos = valCursor;
    while (valCursor < M && candleIndices[order[valCursor]] <= valEnd) valCursor++;
    const valEndPos = valCursor;

    const valStartTs = valStart < totalCandles ? eventTimesUs[valStart] : 0;
    const valEndTs = valEnd < totalCandles ? eventTimesUs[valEnd] : 0;
    const windowObj = {
      train_start_candle_index: trainStart,
      train_end_candle_index: trainEnd,
      val_start_candle_index: valStart,
      val_end_candle_index: valEnd,
      val_start_timestamp_us: valStartTs,
      val_end_timestamp_us: valEndTs,
      purge_candles: purgeCandles,
    };

    if (trainCount < wf.minTrainSamples) {
      for (let pos = valStartPos; pos < valEndPos; pos++) {
        markStatus(order[pos], STATUS_FOLD_SKIPPED);
      }
      manifestEntries.push({
        fold_index: entry.fold_index,
        direction,
        horizon,
        status: 'SKIPPED',
        logistic_model_id: null,
        ridge_model_id: null,
        window: windowObj,
        training_sample_count: trainCount,
        val_sample_count: valEndPos - valStartPos,
      });
      continue;
    }

    // Fit Logistic & Ridge directly on contiguous prefix [0 .. trainCount)
    const logisticModel = new LogisticMetaModel(config);
    logisticModel.fitFlat(trainFlatX, trainYBin, trainCount, activeP);
    const trainLogProbs = logisticModel.predictFlat(trainFlatX, trainCount, activeP);
    const trainPMetaQ90 = computeQuantileThreshold(trainLogProbs, 0.9);

    const ridgeModel = new RidgeReturnModel(config);
    ridgeModel.fitFlat(trainFlatX, trainYCont, trainCount, activeP);

    const logisticLineage = ModelLineage.buildMetadata(
      {
        model_id_schema_version: MODEL_ID_SCHEMA_VERSION,
        model_type: 'LOGISTIC_META',
        model_version: config.engine_version,
        dataset_identity: datasetIdentity,
        feature_set_version: featureSetVersion,
        horizon,
        direction,
        hyperparameters: {
          lambda: config.logistic_lambda,
          learning_rate: config.logistic_learning_rate,
          max_iterations: config.logistic_max_iterations,
          tolerance: config.logistic_tolerance,
        },
        seed: config.solver_seed,
        training_sample_count: trainCount,
        fold_index: entry.fold_index,
        train_start_candle_index: trainStart,
        train_end_candle_index: trainEnd,
        val_start_candle_index: valStart,
        val_end_candle_index: valEnd,
        purge_candles: purgeCandles,
        label_mode: wf.labelMode,
        cost_mode: config.cost.cost_mode,
      },
      createdAtUs,
    );

    const ridgeLineage = ModelLineage.buildMetadata(
      {
        model_id_schema_version: MODEL_ID_SCHEMA_VERSION,
        model_type: 'RIDGE_RETURN',
        model_version: config.engine_version,
        dataset_identity: datasetIdentity,
        feature_set_version: featureSetVersion,
        horizon,
        direction,
        hyperparameters: {
          lambda: config.ridge_lambda,
        },
        seed: config.solver_seed,
        training_sample_count: trainCount,
        fold_index: entry.fold_index,
        train_start_candle_index: trainStart,
        train_end_candle_index: trainEnd,
        val_start_candle_index: valStart,
        val_end_candle_index: valEnd,
        purge_candles: purgeCandles,
        label_mode: wf.labelMode,
        cost_mode: config.cost.cost_mode,
      },
      createdAtUs,
    );

    // Priority 5 (E2 / E3): partition val slice into valid-feature vs invalid-feature
    let valValidCount = 0;
    for (let pos = valStartPos; pos < valEndPos; pos++) {
      const origIdx = order[pos];
      if (rowValid[origIdx] === 0) {
        markStatus(origIdx, STATUS_INVALID_FEATURES);
      } else {
        const srcOff = origIdx * totalCols;
        const dstOff = valValidCount * activeP;
        for (let k = 0; k < activeP; k++) {
          valFlatX[dstOff + k] = flatFeatures[srcOff + activeColIndices[k]];
        }
        valOrigBatch[valValidCount++] = origIdx;
      }
    }

    if (valValidCount > 0) {
      const valProbs = logisticModel.predictFlat(valFlatX, valValidCount, activeP);
      const valReturns = ridgeModel.predictFlat(valFlatX, valValidCount, activeP);

      for (let k = 0; k < valValidCount; k++) {
        const origIdx = valOrigBatch[k];
        const pVal = valProbs[k];
        const rVal = valReturns[k];
        if (!Number.isFinite(pVal) || !Number.isFinite(rVal)) {
          throw new Error(`NON_FINITE_PREDICTION: fold=${entry.fold_index} candidate="${candidateIds[origIdx]}"`);
        }
        markStatus(origIdx, STATUS_PREDICTED);
        predOrigIdx[predLen] = origIdx;
        predFoldIdx[predLen] = entry.fold_index;
        logPMeta[predLen] = pVal;
        ridgePredRet[predLen] = rVal;
        predLen++;

        let actualBin = Number.isNaN(binLabels[origIdx]) ? null : binLabels[origIdx];
        let actualCont = Number.isNaN(contTargets[origIdx]) ? null : contTargets[origIdx];
        if (hasPlanted && actualCont !== null) {
          const signalSign = flatFeatures[origIdx * totalCols + plantedFeatureColIdx] >= 0 ? 1 : -1;
          actualCont = actualCont + signalSign * plantedDelta;
          actualBin = actualCont > plantedCost ? 1 : 0;
        }
        if (actualBin !== null) {
          labeledLogProbs.push(pVal);
          labeledLogActuals.push(actualBin);
        }
        if (actualCont !== null) {
          labeledRidgePreds.push(rVal);
          labeledRidgeActuals.push(actualCont);
        }
      }
    }

    evaluatedFoldCount++;
    if (trainPMetaQ90 !== null && trainPMetaQ90 !== undefined) {
      foldThresholds.push([entry.fold_index, trainPMetaQ90]);
    }

    manifestEntries.push({
      fold_index: entry.fold_index,
      direction,
      horizon,
      status: 'EVALUATED',
      logistic_model_id: logisticLineage.model_id,
      ridge_model_id: ridgeLineage.model_id,
      window: windowObj,
      training_sample_count: trainCount,
      val_sample_count: valValidCount,
    });

    if (typeof onProgress === 'function') {
      const foldSec = (performance.now() - foldT0) / 1000;
      onProgress({
        type: 'progress',
        taskId,
        stageLabel,
        direction,
        horizon,
        foldIndex: entry.fold_index + 1,
        totalFolds: schedule.length,
        trainCount,
        valCount: valValidCount,
        foldSec,
      });
    }
  }

  // Verify disjoint & exhaustive prediction coverage partition invariant (Health Check #4)
  let statusPredCount = 0;
  let unpredCount = 0;
  let unassignedCount = 0;
  const unpredictedReasonsCounts = {};
  for (let i = 0; i < M; i++) {
    const st = candStatus[i];
    if (st === STATUS_PREDICTED) {
      statusPredCount++;
    } else if (st === STATUS_UNASSIGNED) {
      unassignedCount++;
    } else {
      unpredCount++;
      const reason = STATUS_CODE_TO_REASON[st];
      unpredictedReasonsCounts[reason] = (unpredictedReasonsCounts[reason] ?? 0) + 1;
    }
  }
  const coveragePartitionValid =
    unassignedCount === 0 &&
    statusPredCount === predLen &&
    predLen + unpredCount === M;

  const classificationMetrics = evaluateClassificationStrict(labeledLogProbs, labeledLogActuals);
  const regressionMetrics = evaluateRegressionStrict(labeledRidgePreds, labeledRidgeActuals);

  const manifest = buildFoldManifest({
    dataset_identity: datasetIdentity,
    feature_set_version: featureSetVersion,
    engine_config_hash: config.configHash,
    label_mode: wf.labelMode,
    cost_mode: config.cost.cost_mode,
    direction,
    horizon,
    walk_forward_config: {
      max_horizon: wf.maxHorizon,
      min_train_candles: wf.minTrainCandles,
      val_window_candles: wf.valWindowCandles,
      min_train_samples: wf.minTrainSamples,
      label_mode: wf.labelMode,
    },
    total_candles: totalCandles,
    folds: manifestEntries,
  });

  const predictionsSha256 = hashCompactPredictions(
    candidateIds,
    predOrigIdx,
    predFoldIdx,
    logPMeta,
    ridgePredRet,
    predLen,
  );

  // Tightly slice output typed arrays so transfer buffers match exact predLen
  const outOrigIdx = predOrigIdx.slice(0, predLen);
  const outFoldIdx = predFoldIdx.slice(0, predLen);
  const outLogPMeta = logPMeta.slice(0, predLen);
  const outRidgePred = ridgePredRet.slice(0, predLen);

  return {
    direction,
    horizon,
    total_candidates: M,
    fold_count: schedule.length,
    evaluated_fold_count: evaluatedFoldCount,
    fold_manifest_hash: manifest.fold_manifest_hash,
    manifest,
    predictions_sha256: predictionsSha256,
    coverage_partition_valid: coveragePartitionValid,
    classification_metrics: classificationMetrics,
    regression_metrics: regressionMetrics,
    fold_thresholds: foldThresholds,
    pred_count: predLen,
    pred_orig_idx_buf: outOrigIdx.buffer,
    pred_fold_idx_buf: outFoldIdx.buffer,
    log_p_meta_buf: outLogPMeta.buffer,
    ridge_pred_buf: outRidgePred.buffer,
    unpredicted_count: unpredCount,
    unpredicted_reasons_counts: unpredictedReasonsCounts,
  };
}

if (parentPort) {
  parentPort.on('message', (msg) => {
    try {
      const result = runFlatExpandingWalkForward(msg, (prog) => {
        if (msg.emitProgress !== false) {
          parentPort.postMessage(prog);
        }
      });
      parentPort.postMessage(
        {
          type: 'result',
          ok: true,
          taskId: msg.taskId,
          result,
        },
        [
          result.pred_orig_idx_buf,
          result.pred_fold_idx_buf,
          result.log_p_meta_buf,
          result.ridge_pred_buf,
        ],
      );
    } catch (err) {
      parentPort.postMessage({
        type: 'result',
        ok: false,
        taskId: msg?.taskId,
        error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
      });
    }
  });
}
