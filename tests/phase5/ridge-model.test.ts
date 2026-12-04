import { describe, it, expect } from 'vitest';
import { RidgeReturnModel } from '../../services/statistical-engine/src/models/RidgeReturnModel.js';

describe('RidgeReturnModel — P6 Cholesky Linear System Solver', () => {
  it('solves simple linear relationship y = 2.0 * x + 1.0 with small regularization', () => {
    const model = new RidgeReturnModel({ ridge_lambda: 0.001 });

    const X = [[1.0], [2.0], [3.0], [4.0], [5.0]];
    const y = [3.0, 5.0, 7.0, 9.0, 11.0]; // y = 2x + 1

    model.fit(X, y);

    const weights = model.getWeights();

    expect(weights.beta[0]).toBeCloseTo(2.0, 2);
    expect(weights.beta0).toBeCloseTo(1.0, 2);

    const pred = model.predictReturn([6.0]);
    expect(pred).toBeCloseTo(13.0, 2);
  });

  it('demonstrates L2 regularization shrinkage as lambda increases', () => {
    const X = [[1.0], [2.0], [3.0], [4.0]];
    const y = [2.0, 4.0, 6.0, 8.0];

    const modelLow = new RidgeReturnModel({ ridge_lambda: 0.01 });
    const modelHigh = new RidgeReturnModel({ ridge_lambda: 100.0 });

    modelLow.fit(X, y);
    modelHigh.fit(X, y);

    const betaLow = modelLow.getWeights().beta[0];
    const betaHigh = modelHigh.getWeights().beta[0];

    // High lambda shrinks beta towards zero
    expect(betaLow).toBeGreaterThan(betaHigh);
    expect(betaHigh).toBeLessThan(1.0);
  });

  it('handles multi-feature linear regression correctly', () => {
    const model = new RidgeReturnModel({ ridge_lambda: 0.01 });

    // y = 1.0*x0 - 2.0*x1 + 3.0
    const X = [
      [1.0, 2.0],
      [2.0, 1.0],
      [3.0, 3.0],
      [4.0, 2.0],
      [5.0, 4.0],
    ];
    const y = X.map(([x0, x1]) => 1.0 * x0 - 2.0 * x1 + 3.0);

    model.fit(X, y);

    const weights = model.getWeights();

    expect(weights.beta[0]).toBeCloseTo(1.0, 1);
    expect(weights.beta[1]).toBeCloseTo(-2.0, 1);
    expect(weights.beta0).toBeCloseTo(3.0, 1);
  });

  it('produces byte-identical predictions on repeated runs', () => {
    const X = [
      [1.0, 0.5],
      [2.0, 1.5],
      [3.0, 2.5],
    ];
    const y = [1.5, 3.5, 5.5];

    const model1 = new RidgeReturnModel({ ridge_lambda: 1.0 });
    const model2 = new RidgeReturnModel({ ridge_lambda: 1.0 });

    model1.fit(X, y);
    model2.fit(X, y);

    expect(model1.predict(X)).toEqual(model2.predict(X));
  });

  it('throws error when fitting on empty dataset', () => {
    const model = new RidgeReturnModel();
    expect(() => model.fit([], [])).toThrow();
  });
});
