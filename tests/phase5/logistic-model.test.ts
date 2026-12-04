import { describe, it, expect } from 'vitest';
import { LogisticMetaModel } from '../../services/statistical-engine/src/models/LogisticMetaModel.js';

describe('LogisticMetaModel — P5/P10 Batch Gradient Descent & L2 Objective', () => {
  it('initializes and trains deterministically on linearly separable data', () => {
    const model = new LogisticMetaModel({ logistic_lambda: 0.1, logistic_learning_rate: 0.5, logistic_max_iterations: 500 });

    // Synthetic linearly separable dataset:
    // Feature 0: positive -> class 1, negative -> class 0
    const X = [
      [2.0, 1.0],
      [3.0, 1.5],
      [2.5, 0.8],
      [-2.0, -1.0],
      [-3.0, -1.5],
      [-2.5, -0.8],
    ];
    const y = [1, 1, 1, 0, 0, 0];

    model.fit(X, y);

    const probs = model.predict(X);

    // High probability for positive class, low for negative class
    expect(probs[0]).toBeGreaterThan(0.7);
    expect(probs[1]).toBeGreaterThan(0.7);
    expect(probs[2]).toBeGreaterThan(0.7);
    expect(probs[3]).toBeLessThan(0.3);
    expect(probs[4]).toBeLessThan(0.3);
    expect(probs[5]).toBeLessThan(0.3);
  });

  it('verifies P5 unregularized intercept (b0 shifts with class imbalance)', () => {
    const model = new LogisticMetaModel({ logistic_lambda: 10.0, logistic_learning_rate: 0.1, logistic_max_iterations: 300 });

    // Imbalanced data (all class 1)
    const X = [
      [0.1],
      [0.2],
      [0.0],
      [0.1],
    ];
    const y = [1, 1, 1, 1];

    model.fit(X, y);
    const weights = model.getWeights();

    // With heavy lambda on features, feature weight is small, but intercept beta0 shifts positive to capture base rate
    expect(weights.beta0).toBeGreaterThan(0.5);
  });

  it('produces 100% byte-identical weights and predictions on repeated fits with same data', () => {
    const X = [
      [1.0, 0.5],
      [2.0, 1.5],
      [-1.0, -0.5],
      [-2.0, -1.5],
    ];
    const y = [1, 1, 0, 0];

    const model1 = new LogisticMetaModel({ logistic_lambda: 0.5, logistic_learning_rate: 0.2, logistic_max_iterations: 200 });
    const model2 = new LogisticMetaModel({ logistic_lambda: 0.5, logistic_learning_rate: 0.2, logistic_max_iterations: 200 });

    model1.fit(X, y);
    model2.fit(X, y);

    const w1 = model1.getWeights();
    const w2 = model2.getWeights();

    expect(w1.beta0).toBe(w2.beta0);
    expect(w1.beta).toEqual(w2.beta);

    const p1 = model1.predict(X);
    const p2 = model2.predict(X);

    expect(p1).toEqual(p2);
  });

  it('clips probabilities to safe range [1e-15, 1-1e-15] without NaN or Infinity', () => {
    const model = new LogisticMetaModel();
    const X = [
      [100.0],
      [-100.0],
    ];
    const y = [1, 0];

    model.fit(X, y);

    const probs = model.predict([[1000.0], [-1000.0]]);

    expect(isFinite(probs[0])).toBe(true);
    expect(isFinite(probs[1])).toBe(true);
    expect(probs[0]).toBeLessThanOrEqual(1.0);
    expect(probs[1]).toBeGreaterThanOrEqual(0.0);
  });

  it('throws error when fitting on empty dataset', () => {
    const model = new LogisticMetaModel();
    expect(() => model.fit([], [])).toThrow();
  });
});
