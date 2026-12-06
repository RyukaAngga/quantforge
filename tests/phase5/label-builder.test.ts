import { describe, it, expect } from 'vitest';
import { MetaLabelBuilder } from '../../services/statistical-engine/src/labels/MetaLabelBuilder.js';
import { ResearchCostModel } from '../../services/statistical-engine/src/cost/ResearchCostModel.js';
import type { MetaLabelCandidate } from '../../services/statistical-engine/src/types.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';

function makeCandle(seq: number, close: number): CanonicalCandleEvent {
  return {
    event_id: `c-${seq}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument: 'BTC/USDT',
    interval: '1m',
    start_time: seq * 60_000_000 - 60_000_000,
    end_time: seq * 60_000_000,
    open: close.toString(),
    high: close.toString(),
    low: close.toString(),
    close: close.toString(),
    volume: '100',
    quote_volume: '100',
    trade_count: 10,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: seq * 60_000_000,
      receive_time: seq * 60_000_000 + 100,
      process_time: seq * 60_000_000 + 200,
    },
  };
}

function makeCandles(prices: number[]): CanonicalCandleEvent[] {
  return prices.map((p, idx) => makeCandle(idx, p));
}

function makeCandidate(idx: number, direction: 'LONG' | 'SHORT' = 'LONG'): MetaLabelCandidate {
  return {
    candidate_id: `mc_${idx}_${direction}`,
    match_id: `pm_${idx}`,
    pattern_id: 'pat_1',
    pattern: 'UDU',
    direction,
    candidate_timestamp_us: idx * 60_000_000,
    candidate_candle_index: idx,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c-${idx}`],
  };
}

describe('MetaLabelBuilder — P2 Index-Offset Horizon & Research Cost Model', () => {
  const costModel = new ResearchCostModel({ fee_bps: 5.0, slippage_model: 'FIXED_BPS', fixed_slippage_bps: 1.0, cost_mode: 'LEGACY_ONE_WAY' });
  const labelBuilder = new MetaLabelBuilder(costModel, { label_mode: 'LEGACY_CLOSE' });

  it('computes P2 target via candle-index offset i + H (H=5)', () => {
    // 10 candles with prices: 100, 101, ..., 109
    const prices = [100, 101, 102, 103, 104, 105, 106, 107, 108, 109];
    const candles = makeCandles(prices);
    const candidate = makeCandidate(2, 'LONG'); // candidate at index i=2, price=102

    const label = labelBuilder.buildLabel(candidate, 5, candles); // target at i+5 = 7, price=107

    expect(label.is_valid).toBe(true);
    expect(label.candidate_candle_index).toBe(2);
    expect(label.target_candle_index).toBe(7);
    expect(label.price_candidate).toBe(102);
    expect(label.price_target).toBe(107);
    expect(label.target_timestamp_us).toBe(7 * 60_000_000);
  });

  it('computes directional gross return for LONG: ln(P_{i+H} / P_i)', () => {
    const candles = makeCandles([100, 100, 100, 100, 100, 110]); // index 0: 100, index 5: 110
    const candidate = makeCandidate(0, 'LONG');

    const label = labelBuilder.buildLabel(candidate, 5, candles);
    const expectedGross = Math.log(110 / 100);

    expect(label.gross_return).toBeCloseTo(expectedGross, 10);
  });

  it('computes directional gross return for SHORT: -ln(P_{i+H} / P_i)', () => {
    const candles = makeCandles([100, 100, 100, 100, 100, 110]); // price rose from 100 to 110
    const candidate = makeCandidate(0, 'SHORT');

    const label = labelBuilder.buildLabel(candidate, 5, candles);
    const expectedGross = -Math.log(110 / 100);

    expect(label.gross_return).toBeCloseTo(expectedGross, 10);
  });

  it('applies research cost model: net_return = gross_return - C', () => {
    const candles = makeCandles([100, 100, 100, 100, 100, 101]);
    const candidate = makeCandidate(0, 'LONG');

    const label = labelBuilder.buildLabel(candidate, 5, candles);
    const expectedCost = (5.0 + 1.0) / 10_000; // 6 bps = 0.0006
    const expectedGross = Math.log(101 / 100);
    const expectedNet = expectedGross - expectedCost;

    expect(label.total_cost).toBeCloseTo(expectedCost, 10);
    expect(label.net_return).toBeCloseTo(expectedNet, 10);
  });

  it('classifies binary meta-label M = 1 when R_net > 0, and 0 when R_net <= 0', () => {
    // Up move larger than cost (100 -> 101 = +1% return > 0.06% cost)
    const candlesUp = makeCandles([100, 100, 100, 100, 100, 101]);
    const labelWin = labelBuilder.buildLabel(makeCandidate(0, 'LONG'), 5, candlesUp);
    expect(labelWin.binary_meta_label).toBe(1);

    // Flat move (100 -> 100 = 0% return < 0.06% cost -> net negative)
    const candlesFlat = makeCandles([100, 100, 100, 100, 100, 100]);
    const labelLoss = labelBuilder.buildLabel(makeCandidate(0, 'LONG'), 5, candlesFlat);
    expect(labelLoss.binary_meta_label).toBe(0);
  });

  it('returns is_valid = false when i + H extends past available candle sequence', () => {
    const candles = makeCandles([100, 101, 102]); // only 3 candles (indices 0, 1, 2)
    const candidate = makeCandidate(1, 'LONG'); // candidate at i=1, horizon H=5 -> needs index 6

    const label = labelBuilder.buildLabel(candidate, 5, candles);

    expect(label.is_valid).toBe(false);
    expect(label.binary_meta_label).toBeNull();
    expect(label.continuous_target).toBeNull();
    expect(label.target_timestamp_us).toBeNull();
    expect(label.price_target).toBeNull();
  });
});
