import type { ClassificationMetrics, RegressionMetrics } from '../types.js';

/**
 * ModelEvaluator — Phase 5 System 2 Model Performance Evaluator.
 *
 * CONTRACT:
 *  - Computes ClassificationMetrics (LogLoss, ROC-AUC, PR-AUC, Brier, PositiveRate, Confusion Matrix).
 *  - Computes RegressionMetrics (MAE, RMSE, R^2, Pearson Correlation, Sign Agreement).
 *  - Handles edge cases safely (empty dataset, single-class targets, zero-variance predictions)
 *    without throwing errors or returning misleading metrics.
 *  - Contains ZERO trading recommendations, model ranking, or execution logic.
 */
export class ModelEvaluator {
  /**
   * Evaluates classification performance given predicted probabilities p \in [0, 1] and actual labels y \in {0, 1}.
   */
  static evaluateClassification(predictions: number[], actuals: number[]): ClassificationMetrics {
    const N = Math.min(predictions.length, actuals.length);
    if (N === 0) {
      return {
        log_loss: null,
        roc_auc: null,
        pr_auc: null,
        brier_score: null,
        positive_rate: null,
        sample_count: 0,
        tp: 0,
        fp: 0,
        tn: 0,
        fn: 0,
      };
    }

    const eps = 1e-15;
    let nll = 0.0;
    let brier = 0.0;
    let posCount = 0;

    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;

    for (let i = 0; i < N; i++) {
      const p = predictions[i];
      const y = actuals[i];

      const safeP = Math.max(eps, Math.min(1.0 - eps, p));
      nll -= y * Math.log(safeP) + (1.0 - y) * Math.log(1.0 - safeP);

      const diff = p - y;
      brier += diff * diff;

      if (y === 1) posCount++;

      // Confusion matrix at 0.5 threshold
      const predBinary = p >= 0.5 ? 1 : 0;
      if (predBinary === 1 && y === 1) tp++;
      else if (predBinary === 1 && y === 0) fp++;
      else if (predBinary === 0 && y === 0) tn++;
      else if (predBinary === 0 && y === 1) fn++;
    }

    const log_loss = nll / N;
    const brier_score = brier / N;
    const positive_rate = posCount / N;

    // ROC-AUC and PR-AUC calculation
    const roc_auc = this._computeRocAuc(predictions, actuals, N, posCount);
    const pr_auc = this._computePrAuc(predictions, actuals, N, posCount);

    return {
      log_loss,
      roc_auc,
      pr_auc,
      brier_score,
      positive_rate,
      sample_count: N,
      tp,
      fp,
      tn,
      fn,
    };
  }

  /**
   * Evaluates regression performance given predicted returns \hat{y} and actual returns y.
   */
  static evaluateRegression(predictions: number[], actuals: number[]): RegressionMetrics {
    const N = Math.min(predictions.length, actuals.length);
    if (N === 0) {
      return {
        mae: null,
        rmse: null,
        r2: null,
        correlation: null,
        sign_agreement: null,
        sample_count: 0,
      };
    }

    let sumAbsErr = 0.0;
    let sumSqErr = 0.0;
    let sumY = 0.0;
    let sumYHat = 0.0;
    let signMatches = 0;

    for (let i = 0; i < N; i++) {
      const yHat = predictions[i];
      const y = actuals[i];

      const err = yHat - y;
      sumAbsErr += Math.abs(err);
      sumSqErr += err * err;

      sumY += y;
      sumYHat += yHat;

      // Sign agreement
      const signHat = Math.sign(yHat);
      const signActual = Math.sign(y);
      if (signHat === signActual || (signHat === 0 && signActual === 0)) {
        signMatches++;
      }
    }

    const mae = sumAbsErr / N;
    const rmse = Math.sqrt(sumSqErr / N);
    const sign_agreement = signMatches / N;

    const meanY = sumY / N;
    const meanYHat = sumYHat / N;

    // R^2 calculation (null when actual target variance is zero: mathematically undefined)
    let sst = 0.0;
    for (let i = 0; i < N; i++) {
      const d = actuals[i] - meanY;
      sst += d * d;
    }
    const r2 = sst > 1e-12 ? 1.0 - sumSqErr / sst : null;

    // Pearson correlation
    let num = 0.0;
    let denY = 0.0;
    let denYHat = 0.0;

    for (let i = 0; i < N; i++) {
      const dy = actuals[i] - meanY;
      const dyHat = predictions[i] - meanYHat;
      num += dy * dyHat;
      denY += dy * dy;
      denYHat += dyHat * dyHat;
    }

    const den = Math.sqrt(denY * denYHat);
    const correlation = den > 1e-12 ? num / den : null;

    return {
      mae,
      rmse,
      r2,
      correlation,
      sign_agreement,
      sample_count: N,
    };
  }

  // ---------------------------------------------------------------------------
  // Helper Methods
  // ---------------------------------------------------------------------------

  private static _computeRocAuc(
    predictions: number[],
    actuals: number[],
    N: number,
    posCount: number,
  ): number | null {
    const negCount = N - posCount;
    if (posCount === 0 || negCount === 0) return null; // Single-class case

    // Pair items and sort descending by score
    const paired = new Array<{ p: number; y: number }>(N);
    for (let i = 0; i < N; i++) {
      paired[i] = { p: predictions[i], y: actuals[i] };
    }
    paired.sort((a, b) => b.p - a.p);

    let rankSum = 0;
    for (let i = 0; i < N; i++) {
      if (paired[i].y === 1) {
        // Rank 1 is highest score (N - i)
        rankSum += N - i;
      }
    }

    // Mann-Whitney U statistic formulation for ROC-AUC
    const auc = (rankSum - (posCount * (posCount + 1)) / 2) / (posCount * negCount);
    return Math.max(0.0, Math.min(1.0, auc));
  }

  private static _computePrAuc(
    predictions: number[],
    actuals: number[],
    N: number,
    posCount: number,
  ): number | null {
    if (posCount === 0) return null;

    const paired = new Array<{ p: number; y: number }>(N);
    for (let i = 0; i < N; i++) {
      paired[i] = { p: predictions[i], y: actuals[i] };
    }
    paired.sort((a, b) => b.p - a.p);

    let tp = 0;
    let fp = 0;
    let prevRecall = 0.0;
    let auc = 0.0;

    for (let i = 0; i < N; i++) {
      if (paired[i].y === 1) tp++;
      else fp++;

      const precision = tp / (tp + fp);
      const recall = tp / posCount;

      // Trapezoidal area step
      auc += precision * (recall - prevRecall);
      prevRecall = recall;
    }

    return Math.max(0.0, Math.min(1.0, auc));
  }
}
