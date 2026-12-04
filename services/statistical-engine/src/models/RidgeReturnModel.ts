import type { StatisticalEngineConfig } from '../config/StatisticalEngineConfig.js';

/**
 * RidgeReturnModel — Phase 5 System 2 L2-Regularized Ridge Regression.
 *
 * CONTRACT:
 *  - P6: Direct Linear System Solve (NO explicit matrix inversion).
 *        Solves (X_c^T X_c + \lambda I) \beta = X_c^T y_c via Cholesky decomposition
 *        with Gauss-Jordan fallback.
 *  - Intercept \beta_0 = \bar{y} - \beta^T \bar{X} (STRICTLY UNREGULARIZED).
 *  - Output: predicted_return \in \mathbb{R}. Zero execution semantics.
 */
export class RidgeReturnModel {
  readonly lambdaVal: number;

  private beta0 = 0.0;
  private beta: number[] = [];
  private meanX: number[] = [];
  private meanY = 0.0;
  private isFitted = false;

  constructor(config?: Partial<StatisticalEngineConfig>) {
    this.lambdaVal = config?.ridge_lambda ?? 1.0;
  }

  /**
   * Fits L2 Ridge Regression model via Cholesky linear system solver.
   *
   * @param X Feature matrix [N x P]
   * @param y Target continuous returns [N]
   */
  fit(X: number[][], y: number[]): void {
    const N = X.length;
    if (N === 0) {
      throw new Error('Cannot fit RidgeReturnModel on empty dataset.');
    }
    const P = X[0].length;

    // 1. Compute means for feature centering
    this.meanX = new Array<number>(P).fill(0.0);
    for (let j = 0; j < P; j++) {
      let sum = 0.0;
      for (let i = 0; i < N; i++) sum += X[i][j];
      this.meanX[j] = sum / N;
    }

    let sumY = 0.0;
    for (let i = 0; i < N; i++) sumY += y[i];
    this.meanY = sumY / N;

    // 2. Build X_c^T X_c + \lambda I matrix A [P x P] and vector b = X_c^T y_c [P]
    const A: number[][] = Array.from({ length: P }, () => new Array<number>(P).fill(0.0));
    const b: number[] = new Array<number>(P).fill(0.0);

    for (let i = 0; i < N; i++) {
      const y_c = y[i] - this.meanY;
      for (let j = 0; j < P; j++) {
        const xj_c = X[i][j] - this.meanX[j];
        b[j] += xj_c * y_c;

        for (let k = 0; k < P; k++) {
          const xk_c = X[i][k] - this.meanX[k];
          A[j][k] += xj_c * xk_c;
        }
      }
    }

    // Add L2 regularization penalty \lambda to diagonal of A
    for (let j = 0; j < P; j++) {
      A[j][j] += this.lambdaVal;
    }

    // 3. P6 Direct Solve: Try Cholesky decomposition L L^T \beta = b first
    const sol = this._solveCholesky(A, b);
    if (sol !== null) {
      this.beta = sol;
    } else {
      // Fallback: Gauss-Jordan direct linear system solver
      this.beta = this._solveGaussJordan(A, b);
    }

    // 4. Compute unregularized intercept \beta_0 = \bar{y} - \beta^T \bar{X}
    let betaDotMean = 0.0;
    for (let j = 0; j < P; j++) {
      betaDotMean += this.beta[j] * this.meanX[j];
    }
    this.beta0 = this.meanY - betaDotMean;

    this.isFitted = true;
  }

  /**
   * Predicts continuous return for a single feature vector.
   */
  predictReturn(x: number[]): number {
    if (!this.isFitted) {
      throw new Error('RidgeReturnModel must be fitted before calling predictReturn.');
    }
    let yHat = this.beta0;
    for (let j = 0; j < this.beta.length; j++) {
      yHat += this.beta[j] * x[j];
    }
    return yHat;
  }

  /**
   * Predicts continuous returns for an array of feature vectors.
   */
  predict(X: number[][]): number[] {
    return X.map((x) => this.predictReturn(x));
  }

  /**
   * Returns current model parameters.
   */
  getWeights(): { beta0: number; beta: number[] } {
    return { beta0: this.beta0, beta: [...this.beta] };
  }

  // ---------------------------------------------------------------------------
  // Cholesky Linear System Solver
  // ---------------------------------------------------------------------------

  /**
   * Solves A \beta = b for symmetric positive-definite A using Cholesky L L^T.
   * Returns null if A is non-positive-definite.
   */
  private _solveCholesky(A: number[][], b: number[]): number[] | null {
    const P = A.length;
    const L: number[][] = Array.from({ length: P }, () => new Array<number>(P).fill(0.0));

    for (let i = 0; i < P; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = A[i][j];
        for (let k = 0; k < j; k++) {
          sum -= L[i][k] * L[j][k];
        }
        if (i === j) {
          if (sum <= 0) return null; // Not positive definite
          L[i][j] = Math.sqrt(sum);
        } else {
          L[i][j] = sum / L[j][j];
        }
      }
    }

    // Forward substitution L z = b
    const z = new Array<number>(P).fill(0.0);
    for (let i = 0; i < P; i++) {
      let sum = b[i];
      for (let k = 0; k < i; k++) {
        sum -= L[i][k] * z[k];
      }
      z[i] = sum / L[i][i];
    }

    // Back substitution L^T \beta = z
    const beta = new Array<number>(P).fill(0.0);
    for (let i = P - 1; i >= 0; i--) {
      let sum = z[i];
      for (let k = i + 1; k < P; k++) {
        sum -= L[k][i] * beta[k];
      }
      beta[i] = sum / L[i][i];
    }

    return beta;
  }

  /**
   * Fallback Gauss-Jordan linear system solver for A \beta = b.
   */
  private _solveGaussJordan(A: number[][], b: number[]): number[] {
    const P = A.length;
    // Build augmented matrix [A | b]
    const M: number[][] = Array.from({ length: P }, (_, i) => [...A[i], b[i]]);

    for (let p = 0; p < P; p++) {
      // Pivot selection
      let maxRow = p;
      for (let i = p + 1; i < P; i++) {
        if (Math.abs(M[i][p]) > Math.abs(M[maxRow][p])) {
          maxRow = i;
        }
      }
      if (maxRow !== p) {
        const temp = M[p];
        M[p] = M[maxRow];
        M[maxRow] = temp;
      }

      const pivot = M[p][p];
      if (Math.abs(pivot) < 1e-12) {
        // Singular or near-singular
        continue;
      }

      for (let j = p; j <= P; j++) {
        M[p][j] /= pivot;
      }

      for (let i = 0; i < P; i++) {
        if (i !== p) {
          const factor = M[i][p];
          for (let j = p; j <= P; j++) {
            M[i][j] -= factor * M[p][j];
          }
        }
      }
    }

    return M.map((row) => row[P]);
  }
}
