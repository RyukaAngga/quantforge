import type { StatisticalEngineConfig } from '../config/StatisticalEngineConfig.js';

/**
 * LogisticMetaModel — Phase 5 System 2 L2-Regularized Logistic Regression.
 *
 * CONTRACT:
 *  - P5: Objective function scaled by 1/N. Penalty applied to features \beta_1..\beta_P only.
 *        Intercept \beta_0 is STRICTLY UNREGULARIZED.
 *  - P10: Single solver: Deterministic Batch Gradient Descent with Backtracking Line Search.
 *         Initialization: \beta_0 = 0, \beta = 0. Zero randomness.
 *  - Probability clipping: p_i \in [\epsilon, 1-\epsilon] where \epsilon = 10^-15.
 *  - Output: p_meta \in [0, 1]. NO trading signals or BUY/SELL semantics.
 */
export class LogisticMetaModel {
  readonly lambdaVal: number;
  readonly maxIters: number;
  readonly learningRate: number;
  readonly tolerance: number;

  private beta0 = 0.0;
  private beta: number[] = [];
  private isFitted = false;

  constructor(config?: Partial<StatisticalEngineConfig>) {
    this.lambdaVal = config?.logistic_lambda ?? 1.0;
    this.maxIters = config?.logistic_max_iterations ?? 1000;
    this.learningRate = config?.logistic_learning_rate ?? 0.1;
    this.tolerance = config?.logistic_tolerance ?? 1e-6;
  }

  /**
   * Fits L2-regularized logistic regression model via batch gradient descent.
   *
   * Phase 5.2b bit-identical optimization: packs X once into a contiguous Float64Array and fuses
   * loss + next-iteration gradient evaluation into a single pass per candidate step, preserving
   * exact left-to-right IEEE-754 floating-point operation order (`Object.is` identical weights).
   *
   * @param X Feature matrix [N x P]
   * @param y Target binary labels [N] (0 or 1)
   */
  fit(X: number[][], y: number[]): void {
    const N = X.length;
    if (N === 0) {
      throw new Error('Cannot fit LogisticMetaModel on empty dataset.');
    }
    const P = X[0].length;

    const flatX = new Float64Array(N * P);
    let ptr = 0;
    for (let i = 0; i < N; i++) {
      const row = X[i];
      for (let j = 0; j < P; j++) {
        flatX[ptr++] = row[j];
      }
    }

    this.fitFlat(flatX, y, N, P);
  }

  /**
   * Fits directly on a row-major contiguous Float64Array [N x P] without allocating boxed JS rows.
   * Preserves exact left-to-right IEEE-754 operation order (`Object.is` bit-identical to `fit`).
   */
  fitFlat(flatX: Float64Array, y: ArrayLike<number>, N: number, P: number): void {
    if (!Number.isSafeInteger(N) || N <= 0) {
      throw new Error('Cannot fit LogisticMetaModel on empty dataset.');
    }
    if (!Number.isSafeInteger(P) || P < 0) {
      throw new Error(`Invalid feature dimension P=${String(P)} for LogisticMetaModel.`);
    }
    if (flatX.length < N * P) {
      throw new Error(`flatX length (${flatX.length}) < N * P (${N * P}).`);
    }
    if (y.length < N) {
      throw new Error(`y length (${y.length}) < N (${N}).`);
    }
    const yArr = y instanceof Float64Array ? y : Float64Array.from({ length: N }, (_, i) => y[i]);

    // Deterministic zero initialization
    let beta0 = 0.0;
    const beta = new Float64Array(P);
    let gradBeta0 = 0.0;
    const gradBeta = new Float64Array(P);
    const candGradBeta = new Float64Array(P);
    const newBeta = new Float64Array(P);
    const stepSize = this.learningRate;
    const eps = 1e-15;
    const oneMinusEps = 1.0 - eps;

    const lossAndGrad = (
      b0: number,
      b: Float64Array,
      outGrad: Float64Array,
    ): { loss: number; g0: number } => {
      let nll = 0.0;
      let g0 = 0.0;
      outGrad.fill(0.0);
      let off = 0;

      for (let i = 0; i < N; i++) {
        let z = b0;
        for (let j = 0; j < P; j++) {
          z += b[j] * flatX[off + j];
        }
        let p: number;
        if (z >= 40) {
          p = oneMinusEps;
        } else if (z <= -40) {
          p = eps;
        } else {
          const raw = 1.0 / (1.0 + Math.exp(-z));
          p = raw < eps ? eps : raw > oneMinusEps ? oneMinusEps : raw;
        }
        const safeP = p < eps ? eps : p > oneMinusEps ? oneMinusEps : p;
        const yi = yArr[i];
        if (yi === 1) {
          nll -= Math.log(safeP);
        } else if (yi === 0) {
          nll -= Math.log(1.0 - safeP);
        } else {
          nll -= yi * Math.log(safeP) + (1.0 - yi) * Math.log(1.0 - safeP);
        }

        const diff = p - yi;
        g0 += diff;
        for (let j = 0; j < P; j++) {
          outGrad[j] += diff * flatX[off + j];
        }
        off += P;
      }

      nll /= N;
      let l2 = 0.0;
      for (let j = 0; j < P; j++) {
        const bj = b[j];
        l2 += bj * bj;
        // P5: Add L2 penalty ONLY to feature coefficients \beta_j, NOT to intercept \beta_0
        outGrad[j] = outGrad[j] / N + this.lambdaVal * bj;
      }

      return { loss: nll + 0.5 * this.lambdaVal * l2, g0: g0 / N };
    };

    const init = lossAndGrad(beta0, beta, gradBeta);
    let prevLoss = init.loss;
    gradBeta0 = init.g0;

    for (let iter = 0; iter < this.maxIters; iter++) {
      // Backtracking line search
      let currentStep = stepSize;
      let newBeta0 = beta0;
      let newLoss = prevLoss;
      let nextG0 = 0.0;

      for (let lineSearch = 0; lineSearch < 10; lineSearch++) {
        newBeta0 = beta0 - currentStep * gradBeta0;
        for (let j = 0; j < P; j++) {
          newBeta[j] = beta[j] - currentStep * gradBeta[j];
        }
        const res = lossAndGrad(newBeta0, newBeta, candGradBeta);
        newLoss = res.loss;
        nextG0 = res.g0;

        if (newLoss <= prevLoss || currentStep < 1e-8) {
          break;
        }
        currentStep *= 0.5;
      }

      const diffLoss = Math.abs(prevLoss - newLoss);
      beta0 = newBeta0;
      beta.set(newBeta);
      prevLoss = newLoss;
      gradBeta0 = nextG0;
      gradBeta.set(candGradBeta);

      if (diffLoss < this.tolerance) {
        break;
      }
    }

    this.beta0 = beta0;
    this.beta = Array.from(beta);
    this.isFitted = true;
  }

  /**
   * Predicts probability p_meta for a single feature vector.
   */
  predictProbability(x: number[]): number {
    if (!this.isFitted) {
      throw new Error('LogisticMetaModel must be fitted before calling predictProbability.');
    }
    return this._predictProbRow(x, this.beta0, this.beta);
  }

  /**
   * Predicts probabilities for an array of feature vectors.
   */
  predict(X: number[][]): number[] {
    return X.map((x) => this.predictProbability(x));
  }

  /**
   * Predicts probabilities for N rows stored in a row-major contiguous Float64Array [N x P].
   * Exact IEEE-754 operation order (`Object.is` bit-identical to `predict`).
   */
  predictFlat(flatX: Float64Array, N: number, P: number): number[] {
    if (!this.isFitted) {
      throw new Error('LogisticMetaModel must be fitted before calling predictFlat.');
    }
    if (P !== this.beta.length) {
      throw new Error(`Feature dimension mismatch: expected ${this.beta.length}, received ${P}.`);
    }
    if (flatX.length < N * P) {
      throw new Error(`flatX length (${flatX.length}) < N * P (${N * P}).`);
    }
    const out = new Array<number>(N);
    const b0 = this.beta0;
    const b = this.beta;
    let off = 0;
    for (let i = 0; i < N; i++) {
      let z = b0;
      for (let j = 0; j < P; j++) {
        z += b[j] * flatX[off + j];
      }
      out[i] = this._sigmoid(z);
      off += P;
    }
    return out;
  }

  /**
   * Returns current model parameters.
   */
  getWeights(): { beta0: number; beta: number[] } {
    return { beta0: this.beta0, beta: [...this.beta] };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private _sigmoid(z: number): number {
    if (z >= 40) return 1.0 - 1e-15;
    if (z <= -40) return 1e-15;
    const p = 1.0 / (1.0 + Math.exp(-z));
    return Math.max(1e-15, Math.min(1.0 - 1e-15, p));
  }

  private _predictProbRow(x: number[], b0: number, b: number[]): number {
    let z = b0;
    for (let j = 0; j < b.length; j++) {
      z += b[j] * x[j];
    }
    return this._sigmoid(z);
  }
}
