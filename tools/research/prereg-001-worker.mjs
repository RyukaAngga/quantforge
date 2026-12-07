import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import {
  StatisticalEngine,
  StatisticalEngineConfig,
  resolveFeatureSet,
} from '../../services/statistical-engine/dist/index.js';

/**
 * Worker thread executing authoritative `StatisticalEngine.runExpandingWalkForward`
 * from SharedArrayBuffer-backed compact arrays so zero large feature arrays are copied.
 */

const EXCLUSION_CODE_TO_REASON = [
  null,
  'MISSING_TARGET',
  'DATA_GAP',
  'INVALID_PRICE',
  'WARMUP',
  'INSUFFICIENT_HISTORY',
  'INVALID_FEATURE',
  'INCONSISTENT_VOLUME',
];

function makeCandleProxy(totalCandles, eventTimesUs) {
  return new Proxy(
    { length: totalCandles },
    {
      get(target, prop) {
        if (prop === 'length') return totalCandles;
        if (typeof prop === 'string') {
          const idx = Number(prop);
          if (Number.isInteger(idx) && idx >= 0 && idx < totalCandles) {
            return { timestamps: { event_time: eventTimesUs[idx] } };
          }
        }
        return Reflect.get(target, prop);
      },
    },
  );
}

function hashPredictions(logisticPreds, ridgePreds) {
  const h = createHash('sha256');
  for (let i = 0; i < logisticPreds.length; i++) {
    const lp = logisticPreds[i];
    h.update(`${lp.candidate_id}:${lp.fold_index}:${lp.p_meta.toFixed(17)}|`);
  }
  h.update('||');
  for (let i = 0; i < ridgePreds.length; i++) {
    const rp = ridgePreds[i];
    h.update(`${rp.candidate_id}:${rp.fold_index}:${rp.predicted_return.toFixed(17)}|`);
  }
  return h.digest('hex');
}

if (!parentPort) {
  throw new Error('prereg-001-worker must be run inside a worker_threads Worker.');
}

parentPort.on('message', (msg) => {
  try {
    const {
      taskId,
      totalCandles,
      eventTimesSab,
      allFeatureNames,
      featureSetVersion,
      direction,
      horizon,
      datasetIdentity,
      walkForwardConfig,
      // Per-candidate arrays for this specific direction (length = M)
      candidateIds,
      matchIds,
      patternIds,
      instrument,
      interval,
      candleIndicesSab,
      timestampsSab,
      flatFeaturesSab,
      featValidSab,
      featInvalidCodeSab,
      // Per-candidate label arrays for this specific (direction, horizon)
      binLabelsSab,
      contTargetsSab,
      labelValidSab,
      labelExclCodeSab,
      // Optional planted shift on continuous_target & binary_meta_label (for end-to-end planted check)
      plantedFeatureColIdx,
      plantedDelta,
      plantedRoundTripCostApprox,
    } = msg;

    const eventTimesUs = new Float64Array(eventTimesSab);
    const candleIndices = new Int32Array(candleIndicesSab);
    const timestampsUs = new Float64Array(timestampsSab);
    const flatFeatures = new Float64Array(flatFeaturesSab);
    const featValid = new Uint8Array(featValidSab);
    const featInvalidCode = new Uint8Array(featInvalidCodeSab);
    const binLabels = new Float64Array(binLabelsSab); // NaN => null
    const contTargets = new Float64Array(contTargetsSab); // NaN => null
    const labelValid = new Uint8Array(labelValidSab);
    const labelExclCode = new Uint8Array(labelExclCodeSab);

    const fSet = resolveFeatureSet(featureSetVersion);
    const activeNames = fSet.active_features;
    const totalCols = allFeatureNames.length;
    const activeColIndices = activeNames.map((n) => {
      const idx = allFeatureNames.indexOf(n);
      if (idx < 0) throw new Error(`Missing column "${n}" in shared feature buffer`);
      return idx;
    });

    const M = candidateIds.length;
    const samples = new Array(M);

    for (let i = 0; i < M; i++) {
      const baseOff = i * totalCols;
      const features = {};
      // Validity is judged ONLY on the active feature set (invalid features are stored as NaN, never 0.0)
      let rowValid = true;
      for (let k = 0; k < activeNames.length; k++) {
        const v = flatFeatures[baseOff + activeColIndices[k]];
        features[activeNames[k]] = v;
        if (!Number.isFinite(v)) rowValid = false;
      }

      let bin = Number.isNaN(binLabels[i]) ? null : binLabels[i];
      let cont = Number.isNaN(contTargets[i]) ? null : contTargets[i];

      if (
        plantedFeatureColIdx !== undefined &&
        plantedDelta !== undefined &&
        rowValid &&
        cont !== null
      ) {
        const signalSign = flatFeatures[baseOff + plantedFeatureColIdx] >= 0 ? 1 : -1;
        cont = cont + signalSign * plantedDelta;
        bin = cont > (plantedRoundTripCostApprox ?? 0.0012) ? 1 : 0;
      }

      const lValid = labelValid[i] === 1 && bin !== null && cont !== null;
      const isMlReady = rowValid && lValid;
      const exclusionReason = !rowValid
        ? (EXCLUSION_CODE_TO_REASON[featInvalidCode[i]] ?? 'INVALID_FEATURE')
        : lValid
          ? null
          : (EXCLUSION_CODE_TO_REASON[labelExclCode[i]] ?? 'MISSING_TARGET');

      samples[i] = {
        sample_id: `ms_${candidateIds[i]}_H${horizon}`,
        candidate_id: candidateIds[i],
        match_id: matchIds[i],
        pattern_id: patternIds[i],
        instrument,
        interval,
        direction,
        horizon,
        timestamp_us: timestampsUs[i],
        candidate_candle_index: candleIndices[i],
        features,
        binary_meta_label: bin,
        continuous_target: cont,
        is_ml_ready: isMlReady,
        exclusion_reason: exclusionReason,
      };
    }

    const engine = new StatisticalEngine(new StatisticalEngineConfig());
    const candleProxy = makeCandleProxy(totalCandles, eventTimesUs);
    const res = engine.runExpandingWalkForward({
      samples,
      candles: candleProxy,
      direction,
      horizon,
      dataset_identity: datasetIdentity,
      feature_set_version: featureSetVersion,
      walkForwardConfig,
      created_at_us: 0,
    });

    const predHash = hashPredictions(res.logistic_predictions, res.ridge_predictions);
    const foldThresholds = [];
    for (const f of res.folds) {
      if (f.status === 'EVALUATED' && f.train_p_meta_q90 !== null && f.train_p_meta_q90 !== undefined) {
        foldThresholds.push([f.fold_index, f.train_p_meta_q90]);
      }
    }

    // Section 10 Health Check #4: Disjoint & exhaustive prediction coverage partition invariant
    const predSet = new Set(res.logistic_predictions.map((p) => p.candidate_id));
    const unpredSet = new Set(res.unpredicted_candidate_ids);
    let overlapCount = 0;
    for (const id of predSet) {
      if (unpredSet.has(id)) overlapCount++;
    }
    const coveragePartitionValid =
      overlapCount === 0 &&
      predSet.size === res.logistic_predictions.length &&
      unpredSet.size === res.unpredicted_candidate_ids.length &&
      predSet.size + unpredSet.size === M;

    parentPort.postMessage({
      ok: true,
      taskId,
      result: {
        direction: res.direction,
        horizon: res.horizon,
        total_candidates: M,
        fold_count: res.fold_count,
        evaluated_fold_count: res.evaluated_fold_count,
        fold_manifest_hash: res.manifest.fold_manifest_hash,
        predictions_sha256: predHash,
        coverage_partition_valid: coveragePartitionValid,
        classification_metrics: res.classification_metrics,
        regression_metrics: res.regression_metrics,
        fold_thresholds: foldThresholds,
        logistic_predictions: res.logistic_predictions,
        ridge_predictions: res.ridge_predictions,
        unpredicted_count: res.unpredicted_candidate_ids.length,
        unpredicted_reasons_counts: Object.values(res.unpredicted_reasons).reduce((acc, r) => {
          acc[r] = (acc[r] ?? 0) + 1;
          return acc;
        }, {}),
      },
    });
  } catch (err) {
    parentPort.postMessage({
      ok: false,
      taskId: msg?.taskId,
      error: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
    });
  }
});
