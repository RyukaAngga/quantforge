import { describe, it, expect } from 'vitest';
import { ModelEvaluator } from '../../services/statistical-engine/src/evaluation/ModelEvaluator.js';

const TOL = 1e-12;

function expectClose(actual: number | null, expected: number, label: string): void {
  expect(actual, `${label} should be a finite number`).not.toBeNull();
  expect(Number.isFinite(actual as number), `${label} should be finite`).toBe(true);
  expect(Math.abs((actual as number) - expected), `${label}: actual=${actual}, expected=${expected}`).toBeLessThanOrEqual(TOL);
}

describe('Phase 5.1 A1 — ModelEvaluator Hand-Calculated Known-Value Tests (tol <= 1e-12)', () => {
  it('Klasifikasi 1: preds=[0.9,0.8,0.2,0.1], y=[1,1,0,0]', () => {
    /**
     * Hand calculation:
     *   N = 4, pos = 2, neg = 2, positive_rate = 2/4 = 0.5
     *   log_loss = -(ln(0.9) + ln(0.8) + ln(1-0.2) + ln(1-0.1)) / 4
     *            = -(2*ln(0.9) + 2*ln(0.8)) / 4
     *            = 0.16425203348601802...
     *   brier    = ((0.9-1)^2 + (0.8-1)^2 + (0.2-0)^2 + (0.1-0)^2) / 4
     *            = (0.01 + 0.04 + 0.04 + 0.01) / 4 = 0.10 / 4 = 0.025
     *   roc_auc  = 4/4 = 1.0 (all positive scores > all negative scores)
     *   pr_auc   = step-function Average Precision sum_k P_k * dR_k
     *            = 1*(1/2) + (2/2)*(1/2) = 1.0
     */
    const m = ModelEvaluator.evaluateClassification([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]);
    const expectedLogLoss = -(2 * Math.log(0.9) + 2 * Math.log(0.8)) / 4;
    const expectedBrier = (0.01 + 0.04 + 0.04 + 0.01) / 4;

    expectClose(m.log_loss, expectedLogLoss, 'Klasifikasi 1 log_loss');
    expectClose(m.brier_score, expectedBrier, 'Klasifikasi 1 brier_score');
    expectClose(m.roc_auc, 1.0, 'Klasifikasi 1 roc_auc');
    expectClose(m.pr_auc, 1.0, 'Klasifikasi 1 pr_auc');
    expectClose(m.positive_rate, 0.5, 'Klasifikasi 1 positive_rate');
    expect(m.sample_count).toBe(4);
  });

  it('Klasifikasi 2: preds=[0.7,0.4,0.6,0.2,0.9], y=[1,0,0,0,1]', () => {
    /**
     * Hand calculation:
     *   N = 5, pos = 2, neg = 3, positive_rate = 2/5 = 0.4
     *   log_loss = -(ln(0.7) + ln(1-0.4) + ln(1-0.6) + ln(1-0.2) + ln(0.9)) / 5
     *            = -(ln(0.7) + ln(0.6) + ln(0.4) + ln(0.8) + ln(0.9)) / 5
     *            = 0.42245907331018284...
     *   brier    = ((0.7-1)^2 + 0.4^2 + 0.6^2 + 0.2^2 + (0.9-1)^2) / 5
     *            = (0.09 + 0.16 + 0.36 + 0.04 + 0.01) / 5 = 0.66 / 5 = 0.132
     *   roc_auc  = sorted [(0.9,1),(0.7,1),(0.6,0),(0.4,0),(0.2,0)] -> 6/6 pairs = 1.0
     *   pr_auc   = 1*(1/2) + (2/2)*(1/2) = 1.0
     */
    const m = ModelEvaluator.evaluateClassification(
      [0.7, 0.4, 0.6, 0.2, 0.9],
      [1, 0, 0, 0, 1],
    );
    const expectedLogLoss =
      -(Math.log(0.7) + Math.log(0.6) + Math.log(0.4) + Math.log(0.8) + Math.log(0.9)) / 5;
    const expectedBrier = (0.09 + 0.16 + 0.36 + 0.04 + 0.01) / 5;

    expectClose(m.log_loss, expectedLogLoss, 'Klasifikasi 2 log_loss');
    expectClose(m.brier_score, expectedBrier, 'Klasifikasi 2 brier_score');
    expectClose(m.roc_auc, 1.0, 'Klasifikasi 2 roc_auc');
    expectClose(m.pr_auc, 1.0, 'Klasifikasi 2 pr_auc');
    expectClose(m.positive_rate, 0.4, 'Klasifikasi 2 positive_rate');
  });

  it('Klasifikasi 3 (imperfect ranking): preds=[0.9,0.3,0.5,0.7], y=[1,0,1,0]', () => {
    /**
     * Hand calculation:
     *   N = 4, pos = 2, neg = 2
     *   log_loss = -(ln(0.9) + ln(1-0.3) + ln(0.5) + ln(1-0.7)) / 4
     *            = -(ln(0.9) + ln(0.7) + ln(0.5) + ln(0.3)) / 4
     *   brier    = (0.1^2 + 0.3^2 + 0.5^2 + 0.7^2) / 4 = (0.01 + 0.09 + 0.25 + 0.49) / 4 = 0.21
     *   roc_auc  = sorted [(0.9,1), (0.7,0), (0.5,1), (0.3,0)]
     *              pos-neg pairs: (0.9>0.7)✓, (0.9>0.3)✓, (0.5>0.7)✗, (0.5>0.3)✓ -> 3 / 4 = 0.75
     *   pr_auc   = implementation uses step-function Average Precision sum_k precision_k * (recall_k - recall_{k-1}):
     *              k=1 (0.9,1): P=1/1,   R=1/2, dR=1/2 -> +1/2
     *              k=2 (0.7,0): P=1/2,   R=1/2, dR=0   -> +0
     *              k=3 (0.5,1): P=2/3,   R=2/2, dR=1/2 -> +1/3
     *              k=4 (0.3,0): P=2/4,   R=2/2, dR=0   -> +0
     *              total = 1/2 + 1/3 = (1 + 2/3) / 2 = 5/6
     */
    const m = ModelEvaluator.evaluateClassification([0.9, 0.3, 0.5, 0.7], [1, 0, 1, 0]);
    const expectedLogLoss = -(Math.log(0.9) + Math.log(0.7) + Math.log(0.5) + Math.log(0.3)) / 4;
    const expectedBrier = (0.01 + 0.09 + 0.25 + 0.49) / 4;

    expectClose(m.log_loss, expectedLogLoss, 'Klasifikasi 3 log_loss');
    expectClose(m.brier_score, expectedBrier, 'Klasifikasi 3 brier_score');
    expectClose(m.roc_auc, 3 / 4, 'Klasifikasi 3 roc_auc');
    expectClose(m.pr_auc, 5 / 6, 'Klasifikasi 3 pr_auc');
  });

  it('Regresi 1: preds=[1,2,3,4], y=[1.1,1.9,3.1,3.9]', () => {
    /**
     * Hand calculation:
     *   errors   = [-0.1, +0.1, -0.1, +0.1]
     *   mae      = (0.1 + 0.1 + 0.1 + 0.1) / 4 = 0.1
     *   sse      = 4 * 0.01 = 0.04; rmse = sqrt(0.04 / 4) = 0.1
     *   mean_y   = (1.1 + 1.9 + 3.1 + 3.9) / 4 = 2.5
     *   dy       = [-1.4, -0.6, +0.6, +1.4] -> sst = 1.96 + 0.36 + 0.36 + 1.96 = 4.64
     *   r2       = 1 - 0.04 / 4.64 = 0.9913793103448276...
     *   mean_yh  = 2.5; dyh = [-1.5, -0.5, +0.5, +1.5] -> sum(dyh^2) = 2.25 + 0.25 + 0.25 + 2.25 = 5
     *   cov_num  = (-1.4)*(-1.5) + (-0.6)*(-0.5) + (0.6)*(0.5) + (1.4)*(1.5) = 2.1 + 0.3 + 0.3 + 2.1 = 4.8
     *   corr     = 4.8 / sqrt(5 * 4.64) = 0.9965457582448793...
     */
    const m = ModelEvaluator.evaluateRegression([1, 2, 3, 4], [1.1, 1.9, 3.1, 3.9]);
    const expectedR2 = 1 - 0.04 / 4.64;
    const expectedCorr = 4.8 / Math.sqrt(5 * 4.64);

    expectClose(m.mae, 0.1, 'Regresi 1 mae');
    expectClose(m.rmse, 0.1, 'Regresi 1 rmse');
    expectClose(m.r2, expectedR2, 'Regresi 1 r2');
    expectClose(m.correlation, expectedCorr, 'Regresi 1 correlation');
    expectClose(m.sign_agreement, 1.0, 'Regresi 1 sign_agreement');
  });

  it('Regresi 2: preds=[0.02,-0.01,0.03,-0.02,0.01], y=[0.015,-0.005,0.01,-0.03,0.02]', () => {
    /**
     * Hand calculation:
     *   errors   = [+0.005, -0.005, +0.02, +0.01, -0.01]
     *   mae      = (0.005 + 0.005 + 0.02 + 0.01 + 0.01) / 5 = 0.05 / 5 = 0.01
     *   sse      = 0.000025 + 0.000025 + 0.0004 + 0.0001 + 0.0001 = 0.00065
     *   rmse     = sqrt(0.00065 / 5) = sqrt(0.00013) = 0.011401754250991379...
     *   mean_y   = (0.015 - 0.005 + 0.01 - 0.03 + 0.02) / 5 = 0.002
     *   dy       = [0.013, -0.007, 0.008, -0.032, 0.018]
     *   sst      = 0.000169 + 0.000049 + 0.000064 + 0.001024 + 0.000324 = 0.00163
     *   r2       = 1 - 0.00065 / 0.00163 = 0.6012269938650308...
     *   mean_yh  = (0.02 - 0.01 + 0.03 - 0.02 + 0.01) / 5 = 0.006
     *   dyh      = [0.014, -0.016, 0.024, -0.026, 0.004]
     *   sum_dyh2 = 0.000196 + 0.000256 + 0.000576 + 0.000676 + 0.000016 = 0.00172
     *   cov_num  = 0.000182 + 0.000112 + 0.000192 + 0.000832 + 0.000072 = 0.00139
     *   corr     = 0.00139 / sqrt(0.00163 * 0.00172)
     */
    const m = ModelEvaluator.evaluateRegression(
      [0.02, -0.01, 0.03, -0.02, 0.01],
      [0.015, -0.005, 0.01, -0.03, 0.02],
    );
    const expectedRmse = Math.sqrt(0.00065 / 5);
    const expectedR2 = 1 - 0.00065 / 0.00163;
    const expectedCorr = 0.00139 / Math.sqrt(0.00163 * 0.00172);

    expectClose(m.mae, 0.01, 'Regresi 2 mae');
    expectClose(m.rmse, expectedRmse, 'Regresi 2 rmse');
    expectClose(m.r2, expectedR2, 'Regresi 2 r2');
    expectClose(m.correlation, expectedCorr, 'Regresi 2 correlation');
    expectClose(m.sign_agreement, 1.0, 'Regresi 2 sign_agreement');
  });

  it('Kasus degenerat langsung di ModelEvaluator: y konstan -> r2===null & correlation===null; single-class -> roc_auc===null; empty -> all null', () => {
    // Constant regression target -> sst === 0 => both r2 and correlation mathematically undefined (null)
    const regConst = ModelEvaluator.evaluateRegression([0.004, 0.006, 0.005], [0.005, 0.005, 0.005]);
    expect(regConst.r2).toBeNull();
    expect(regConst.correlation).toBeNull();
    expectClose(regConst.mae, (0.001 + 0.001 + 0) / 3, 'Const target mae');
    expectClose(regConst.rmse, Math.sqrt((1e-6 + 1e-6) / 3), 'Const target rmse');

    // Single-class all-1 -> roc_auc === null, pr_auc === 1
    const classPos = ModelEvaluator.evaluateClassification([0.8, 0.7, 0.6], [1, 1, 1]);
    expect(classPos.roc_auc).toBeNull();
    expectClose(classPos.pr_auc, 1.0, 'Single-class all-1 pr_auc');

    // Single-class all-0 -> roc_auc === null, pr_auc === null
    const classNeg = ModelEvaluator.evaluateClassification([0.2, 0.3, 0.4], [0, 0, 0]);
    expect(classNeg.roc_auc).toBeNull();
    expect(classNeg.pr_auc).toBeNull();

    // Empty input -> all metrics null
    const emptyClass = ModelEvaluator.evaluateClassification([], []);
    expect(emptyClass.sample_count).toBe(0);
    expect(emptyClass.log_loss).toBeNull();
    expect(emptyClass.brier_score).toBeNull();
    expect(emptyClass.roc_auc).toBeNull();
    expect(emptyClass.pr_auc).toBeNull();
    expect(emptyClass.positive_rate).toBeNull();

    const emptyReg = ModelEvaluator.evaluateRegression([], []);
    expect(emptyReg.sample_count).toBe(0);
    expect(emptyReg.mae).toBeNull();
    expect(emptyReg.rmse).toBeNull();
    expect(emptyReg.r2).toBeNull();
    expect(emptyReg.correlation).toBeNull();
    expect(emptyReg.sign_agreement).toBeNull();
  });
});
