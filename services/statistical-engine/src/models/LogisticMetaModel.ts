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
   * @param X Feature matrix [N x P]
   * @param y Target binary labels [N] (0 or 1)
   */
  fit(X: number[][], y: number[]): void {
    const N = X.length;
    if (N === 0) {
      throw new Error('Cannot fit LogisticMetaModel on empty dataset.');
    }
    const P = X[0].length;

    // Deterministic zero initialization
    this.beta0 = 0.0;
    this.beta = new Array<number>(P).fill(0.0);

    let stepSize = this.learningRate;
    let prevLoss = this._computeLoss(X, y, this.beta0, this.beta);

    for (let iter = 0; iter < this.maxIters; iter++) {
      // Compute predictions p_i and gradients
      let gradBeta0 = 0.0;
      const gradBeta = new Array<number>(P).fill(0.0);

      for (let i = 0; i < N; i++) {
        const p_i = this._predictProbRow(X[i], this.beta0, this.beta);
        const diff = p_i - y[i];
        gradBeta0 += diff;

        for (let j = 0; j < P; j++) {
          gradBeta[j] += diff * X[i][j];
        }
      }

      // Average gradient across N
      gradBeta0 /= N;
      for (let j = 0; j < P; j++) {
        // P5: Add L2 penalty ONLY to feature coefficients \beta_j, NOT to intercept \beta_0
        gradBeta[j] = gradBeta[j] / N + this.lambdaVal * this.beta[j];
      }

      // Backtracking line search
      let currentStep = stepSize;
      let newBeta0 = this.beta0;
      let newBeta = [...this.beta];
      let newLoss = prevLoss;

      for (let lineSearch = 0; lineSearch < 10; lineSearch++) {
        newBeta0 = this.beta0 - currentStep * gradBeta0;
        newBeta = this.beta.map((b, j) => b - currentStep * gradBeta[j]);
        newLoss = this._computeLoss(X, y, newBeta0, newBeta);

        if (newLoss <= prevLoss || currentStep < 1e-8) {
          break;
        }
        currentStep *= 0.5;
      }

      const diffLoss = Math.abs(prevLoss - newLoss);
      this.beta0 = newBeta0;
      this.beta = newBeta;
      prevLoss = newLoss;

      if (diffLoss < this.tolerance) {
        break;
      }
    }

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

  private _computeLoss(X: number[][], y: number[], b0: number, b: number[]): number {
    const N = X.length;
    const eps = 1e-15;
    let nll = 0.0;

    for (let i = 0; i < N; i++) {
      const p = this._predictProbRow(X[i], b0, b);
      const safeP = Math.max(eps, Math.min(1.0 - eps, p));
      nll -= y[i] * Math.log(safeP) + (1.0 - y[i]) * Math.log(1.0 - safeP);
    }

    nll /= N;

    // L2 penalty on feature weights only
    let l2 = 0.0;
    for (let j = 0; j < b.length; j++) {
      l2 += b[j] * b[j];
    }

    return nll + 0.5 * this.lambdaVal * l2;
  }
}
