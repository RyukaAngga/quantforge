import { describe, it, expect, vi } from 'vitest';
import { ResearchCostModel } from '../../services/statistical-engine/src/cost/ResearchCostModel.js';
import { MetaLabelBuilder } from '../../services/statistical-engine/src/labels/MetaLabelBuilder.js';
import { StatisticalEngineConfig } from '../../services/statistical-engine/src/config/StatisticalEngineConfig.js';
import * as CostMod from '../../services/statistical-engine/src/cost/ResearchCostModel.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { MetaLabelCandidate } from '../../services/statistical-engine/src/types.js';

/**
 * Phase 5.1 — Single Cost Definition, Executable Open Labels & Continuity Guard Tests
 * Covers: D2, D3, D4, R2, R3 (C5), R5, C6 (calculateTotalCost spy).
 */

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeOhlcCandle(
  idx: number,
  open: number,
  close: number,
  overrideStartTime?: number,
): CanonicalCandleEvent {
  const startTime = overrideStartTime ?? BASE_TS + idx * INTERVAL_US;
  const endTime = startTime + INTERVAL_US;
  return {
    event_id: `c_${idx}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument: 'BTC/USDT',
    interval: '1m',
    start_time: startTime,
    end_time: endTime,
    open: open.toFixed(6),
    high: Math.max(open, close).toFixed(6),
    low: Math.min(open, close).toFixed(6),
    close: close.toFixed(6),
    volume: '100',
    quote_volume: (100 * close).toFixed(4),
    trade_count: 10,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: endTime,
      receive_time: endTime + 50,
      process_time: endTime + 100,
    },
  };
}

function makeCandidate(idx: number, direction: 'LONG' | 'SHORT' = 'LONG'): MetaLabelCandidate {
  const ts = BASE_TS + (idx + 1) * INTERVAL_US;
  return {
    candidate_id: `mc_${idx}_${direction}`,
    match_id: `pm_${idx}`,
    pattern_id: 'pat_1',
    pattern: 'UDU',
    direction,
    candidate_timestamp_us: ts,
    candidate_candle_index: idx,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c_${idx}`],
  };
}

describe('Phase 5.1 — D2, D3, R2, R5, C6 Single Round-Trip Cost Model & computeExecutableNetReturn', () => {
  it('preserves calculateTotalCost() legacy meaning (6 bps) and exposes explicit calculateRoundTripCost() (12 bps)', () => {
    const model = new ResearchCostModel();
    expect(model.calculateTotalCost()).toBeCloseTo(0.0006, 12);

    const roundTripFn = (model as unknown as Record<string, unknown>)['calculateRoundTripCost'];
    expect(typeof roundTripFn).toBe('function');
    expect((roundTripFn as () => number).call(model)).toBeCloseTo(0.0012, 12);
  });

  it('computes exact executable net return with fees charged on fill prices for LONG and SHORT (R2 + D2 latency_slippage_bps)', () => {
    const computeFn = (CostMod as unknown as Record<string, unknown>)[
      'computeExecutableNetReturn'
    ] as
      | ((
          direction: 'LONG' | 'SHORT',
          baseEntry: number,
          baseExit: number,
          costConfig: Record<string, unknown>,
          sigma?: number,
        ) => {
          entry_fill_price: number;
          exit_fill_price: number;
          net_return_exact: number;
          log_gross_return: number;
        })
      | undefined;

    expect(typeof computeFn).toBe('function');

    const longFlat = computeFn!('LONG', 100.0, 100.0, {
      fee_bps: 5.0,
      slippage_model: 'FIXED_BPS',
      fixed_slippage_bps: 1.0,
      latency_slippage_bps: 0.0,
      cost_mode: 'ROUND_TRIP',
    });

    const expectedLongFlat =
      (99.99 - 100.01) / 100.01 - 0.0005 - (99.99 / 100.01) * 0.0005;
    expect(longFlat.entry_fill_price).toBeCloseTo(100.01, 12);
    expect(longFlat.exit_fill_price).toBeCloseTo(99.99, 12);
    expect(longFlat.net_return_exact).toBeCloseTo(expectedLongFlat, 12);
    expect(longFlat.log_gross_return).toBeCloseTo(0.0, 12);

    const shortMove = computeFn!('SHORT', 100.0, 99.0, {
      fee_bps: 5.0,
      slippage_model: 'FIXED_BPS',
      fixed_slippage_bps: 1.0,
      latency_slippage_bps: 0.5,
      cost_mode: 'ROUND_TRIP',
    });
    const slip = 0.00015;
    const pIn = 100.0 * (1 - slip);
    const pOut = 99.0 * (1 + slip);
    const expectedShortNet = (pIn - pOut) / pIn - 0.0005 - (pOut / pIn) * 0.0005;
    expect(shortMove.entry_fill_price).toBeCloseTo(pIn, 12);
    expect(shortMove.exit_fill_price).toBeCloseTo(pOut, 12);
    expect(shortMove.net_return_exact).toBeCloseTo(expectedShortNet, 12);
    expect(shortMove.log_gross_return).toBeCloseTo(-Math.log(99.0 / 100.0), 12);
  });

  it('C6: default MetaLabelBuilder does NOT call calculateTotalCost() (uses computeExecutableNetReturn)', () => {
    const costModel = new ResearchCostModel();
    const spy = vi.spyOn(costModel, 'calculateTotalCost');
    const builder = new MetaLabelBuilder(costModel);

    const candles = Array.from({ length: 8 }, (_, idx) => makeOhlcCandle(idx, 100 + idx * 0.2, 100 + idx * 0.2));
    const label = builder.buildLabel(makeCandidate(0, 'LONG'), 5, candles);

    expect(label.is_valid).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('resolves cost_mode, label_mode, and latency_slippage_bps to concrete defaults in configHash (R5)', () => {
    const cfgDefault = new StatisticalEngineConfig();
    const cfgExplicitDefault = new StatisticalEngineConfig({
      cost: {
        fee_bps: 5.0,
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        latency_slippage_bps: 0.0,
        cost_mode: 'ROUND_TRIP',
      },
      label_mode: 'EXECUTABLE_OPEN',
    } as Record<string, unknown>);
    const cfgLegacy = new StatisticalEngineConfig({
      cost: { cost_mode: 'LEGACY_ONE_WAY' },
    } as Record<string, unknown>);
    const cfgLatency = new StatisticalEngineConfig({
      cost: { latency_slippage_bps: 0.5 },
    } as Record<string, unknown>);

    expect(cfgDefault.configHash).toBe(cfgExplicitDefault.configHash);
    expect(cfgDefault.configHash).not.toBe(cfgLegacy.configHash);
    expect(cfgDefault.configHash).not.toBe(cfgLatency.configHash);
  });
});

describe('Phase 5.1 — D4 Executable Open Labels (open[i+1] -> open[i+1+H]) & R3 / C5 DATA_GAP Guard', () => {
  it('computes default D4 label from open[i+1] -> open[i+1+H] with exact round-trip M_t and gross log-return Ridge target', () => {
    const candles = [
      makeOhlcCandle(0, 100.0, 999.0),
      makeOhlcCandle(1, 100.0, 888.0),
      makeOhlcCandle(2, 100.2, 777.0),
      makeOhlcCandle(3, 100.4, 666.0),
      makeOhlcCandle(4, 100.6, 555.0),
      makeOhlcCandle(5, 100.8, 444.0),
      makeOhlcCandle(6, 100.08, 333.0), // +8 bps gross
    ];

    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(0, 'LONG'), 5, candles);

    expect(label.is_valid).toBe(true);
    expect(label.price_candidate).toBe(100.0);
    expect(label.price_target).toBe(100.08);
    expect(label.target_candle_index).toBe(6);
    expect(label.binary_meta_label).toBe(0);
    expect(label.continuous_target).toBeCloseTo(Math.log(100.08 / 100.0), 12);

    const legacyCostBuilder = new MetaLabelBuilder(
      new ResearchCostModel({ cost_mode: 'LEGACY_ONE_WAY' } as Record<string, unknown>),
    );
    const labelLegacyCost = legacyCostBuilder.buildLabel(makeCandidate(0, 'LONG'), 5, candles);
    expect(labelLegacyCost.binary_meta_label).toBe(1);
  });

  it('marks label invalid when i + 1 + H >= candles.length (boundary shift under D4)', () => {
    const candles = Array.from({ length: 6 }, (_, idx) => makeOhlcCandle(idx, 100 + idx, 100 + idx));
    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(0, 'LONG'), 5, candles);

    expect(label.is_valid).toBe(false);
    expect(label.binary_meta_label).toBeNull();
    expect(label.continuous_target).toBeNull();
  });

  it('C5.1: rejects gap immediately before i + 1 (between i and i + 1) with DATA_GAP', () => {
    // Candidate i = 1, H = 5 => entry = 2, target = 7. Gap between candle 1 and candle 2.
    const candles = [
      makeOhlcCandle(0, 100, 100),
      makeOhlcCandle(1, 101, 101),
      makeOhlcCandle(2, 102, 102, BASE_TS + 5 * INTERVAL_US), // gap before i+1
      makeOhlcCandle(3, 103, 103, BASE_TS + 6 * INTERVAL_US),
      makeOhlcCandle(4, 104, 104, BASE_TS + 7 * INTERVAL_US),
      makeOhlcCandle(5, 105, 105, BASE_TS + 8 * INTERVAL_US),
      makeOhlcCandle(6, 106, 106, BASE_TS + 9 * INTERVAL_US),
      makeOhlcCandle(7, 107, 107, BASE_TS + 10 * INTERVAL_US),
    ];

    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(1, 'LONG'), 5, candles) as unknown as {
      is_valid: boolean;
      exclusion_reason?: string | null;
      binary_meta_label: number | null;
      continuous_target: number | null;
    };

    expect(label.is_valid).toBe(false);
    expect(label.exclusion_reason).toBe('DATA_GAP');
    expect(label.binary_meta_label).toBeNull();
    expect(label.continuous_target).toBeNull();
  });

  it('C5.2: rejects gap strictly inside (i + 1, i + 1 + H) with DATA_GAP', () => {
    const candles = [
      makeOhlcCandle(0, 100, 100),
      makeOhlcCandle(1, 101, 101),
      makeOhlcCandle(2, 102, 102),
      makeOhlcCandle(3, 103, 103),
      makeOhlcCandle(4, 104, 104, BASE_TS + 9 * INTERVAL_US), // interior gap
      makeOhlcCandle(5, 105, 105, BASE_TS + 10 * INTERVAL_US),
      makeOhlcCandle(6, 106, 106, BASE_TS + 11 * INTERVAL_US),
      makeOhlcCandle(7, 107, 107, BASE_TS + 12 * INTERVAL_US),
    ];

    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(1, 'LONG'), 5, candles) as unknown as {
      is_valid: boolean;
      exclusion_reason?: string | null;
      binary_meta_label: number | null;
      continuous_target: number | null;
    };

    expect(label.is_valid).toBe(false);
    expect(label.exclusion_reason).toBe('DATA_GAP');
    expect(label.binary_meta_label).toBeNull();
    expect(label.continuous_target).toBeNull();
  });

  it('C5.3: rejects gap exactly at i + 1 + H (between i + H and i + 1 + H) with DATA_GAP', () => {
    const candles = [
      makeOhlcCandle(0, 100, 100),
      makeOhlcCandle(1, 101, 101),
      makeOhlcCandle(2, 102, 102),
      makeOhlcCandle(3, 103, 103),
      makeOhlcCandle(4, 104, 104),
      makeOhlcCandle(5, 105, 105),
      makeOhlcCandle(6, 106, 106),
      makeOhlcCandle(7, 107, 107, BASE_TS + 12 * INTERVAL_US), // gap exactly at i+1+H = 7
    ];

    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(1, 'LONG'), 5, candles) as unknown as {
      is_valid: boolean;
      exclusion_reason?: string | null;
      binary_meta_label: number | null;
      continuous_target: number | null;
    };

    expect(label.is_valid).toBe(false);
    expect(label.exclusion_reason).toBe('DATA_GAP');
    expect(label.binary_meta_label).toBeNull();
    expect(label.continuous_target).toBeNull();
  });

  it('C5.4: keeps label VALID when gap occurs strictly before candle i (while [i .. i+1+H] is contiguous)', () => {
    // Gap between candle 0 and candle 1; candidate at i = 1 with contiguous [1 .. 7]
    const candles = [
      makeOhlcCandle(0, 100, 100, BASE_TS),
      makeOhlcCandle(1, 101, 101, BASE_TS + 10 * INTERVAL_US), // gap BEFORE i=1
      makeOhlcCandle(2, 102, 102, BASE_TS + 11 * INTERVAL_US),
      makeOhlcCandle(3, 103, 103, BASE_TS + 12 * INTERVAL_US),
      makeOhlcCandle(4, 104, 104, BASE_TS + 13 * INTERVAL_US),
      makeOhlcCandle(5, 105, 105, BASE_TS + 14 * INTERVAL_US),
      makeOhlcCandle(6, 106, 106, BASE_TS + 15 * INTERVAL_US),
      makeOhlcCandle(7, 107, 107, BASE_TS + 16 * INTERVAL_US),
    ];

    const builder = new MetaLabelBuilder();
    const cand = {
      ...makeCandidate(1, 'LONG'),
      candidate_timestamp_us: candles[1].timestamps.event_time,
    };
    const label = builder.buildLabel(cand, 5, candles) as unknown as {
      is_valid: boolean;
      exclusion_reason?: string | null;
      binary_meta_label: number | null;
      continuous_target: number | null;
    };

    expect(label.is_valid).toBe(true);
    expect(label.exclusion_reason ?? null).toBeNull();
    expect(label.binary_meta_label).not.toBeNull();
    expect(label.continuous_target).not.toBeNull();
  });

  it('C5.5: keeps label VALID on fully contiguous candle sequence', () => {
    const candles = Array.from({ length: 8 }, (_, idx) => makeOhlcCandle(idx, 100 + idx, 100 + idx));
    const builder = new MetaLabelBuilder();
    const label = builder.buildLabel(makeCandidate(1, 'LONG'), 5, candles) as unknown as {
      is_valid: boolean;
      exclusion_reason?: string | null;
      binary_meta_label: number | null;
      continuous_target: number | null;
    };

    expect(label.is_valid).toBe(true);
    expect(label.exclusion_reason ?? null).toBeNull();
    expect(label.binary_meta_label).toBe(1);
    expect(label.continuous_target).toBeCloseTo(Math.log(107 / 102), 12);
  });
});
