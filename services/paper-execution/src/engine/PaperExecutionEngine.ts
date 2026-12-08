/**
 * QuantForge Phase 6b — Deterministic PaperExecutionEngine.
 *
 * Orchestrates the complete deterministic paper execution simulation from canonical
 * ResearchSignals and market candles with zero live-money or external network dependencies:
 *  - Full manifest coverage (P6-R42, P6-R43, P6-R69)
 *  - Strict SimulationIdentity & non-null model ID admission gate (P6-R44, P6-R61, P6-R67)
 *  - Authoritative FeatureSnapshotResolver verification if injected (P6-R63)
 *  - Runtime consumer reference_price positivity guard (P6-R69)
 *  - Next-eligible candle execution & same-timestamp fill sequencing (EXIT < ENTRY, P6-R50)
 *  - Decision-locked volatility slippage (P6-R17, P6-R64) & PnL conservation (<= 1e-12)
 *  - Aggregate MTM research equity with concurrent overlapping positions (P6-R15, P6-R36)
 *  - Gap-protected metrics & deep-frozen SimulationResult with deterministic hashes
 */

import {
  assertSafeCandleIndex,
  assertSafeTimestamp,
  canonicalSerialize,
  computeSignalManifestHash,
  deepFreeze,
  sha256Hex,
  sortSignalsCanonically,
} from '@quantforge/signal-engine';
import type {
  FeatureSnapshotResolver,
  ResearchSignal,
} from '@quantforge/signal-engine';
import type {
  AdmissionRejectionReason,
  EquityObservation,
  ExecutionConfig,
  ExecutionConfigOptions,
  PaperExecutionRequest,
  PaperFill,
  PaperPosition,
  PositionState,
  SimulationIdentity,
  SimulationResult,
  SimulationRunInput,
  SimulationRunOutput,
} from '../types.js';
import { createExecutionConfig } from '../config/ExecutionConfig.js';
import { SimulationClock } from '../clock/SimulationClock.js';
import {
  comparePaperPositions,
  compareSameTimestampFills,
} from '../ordering/EventOrdering.js';
import { computeExecutionTiming } from '../execution/LatencyModel.js';
import {
  computeDecisionLockedVolatility,
  computeSlippageRate,
  parseCandleClosePrice,
} from '../execution/SlippageModel.js';
import {
  buildEntryFill,
  buildExitFill,
  computeClosedPositionPnl,
  findNextEligibleEntryCandleIndex,
} from '../execution/PaperOrderMatcher.js';
import { computeEquityObservation } from '../accounting/EquityCalculator.js';
import {
  computeTimeSeriesMetrics,
  computeTradeMetrics,
} from '../metrics/PerformanceMetrics.js';

interface ScheduledBarAction {
  readonly action: 'ENTRY' | 'EXIT';
  readonly signal_id: string;
  readonly position_id: string;
  readonly signal: ResearchSignal;
  readonly request: PaperExecutionRequest;
  readonly slippageRate: number;
}

interface MutablePositionLedgerEntry {
  state: PositionState;
  readonly signal: ResearchSignal;
  readonly request: PaperExecutionRequest;
  readonly entryFill: PaperFill;
  exitFill: PaperFill | null;
  grossPnl: number | null;
  netPnl: number | null;
  netReturn: number | null;
}

function assertNonEmptyString(value: string, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `INVALID_SIMULATION_IDENTITY: ${name} must be a non-empty string (received: ${String(value)})`,
    );
  }
  return value;
}

export class PaperExecutionEngine {
  public readonly config: Readonly<ExecutionConfig>;
  private readonly defaultResolver: FeatureSnapshotResolver | null;

  constructor(
    options?: ExecutionConfigOptions | ExecutionConfig,
    resolver?: FeatureSnapshotResolver,
  ) {
    this.config = createExecutionConfig(options);
    this.defaultResolver = resolver ?? null;
  }

  /**
   * Executes a full deterministic paper-trading simulation over candles and ResearchSignals.
   * Zero wall-clock metadata is included in the returned SimulationResult or its hashes.
   */
  public run(input: SimulationRunInput): Readonly<SimulationRunOutput> {
    const datasetIdentity = assertNonEmptyString(input.dataset_identity, 'dataset_identity');
    const signalConfigHash = assertNonEmptyString(input.signal_config_hash, 'signal_config_hash');
    const logisticModelId = assertNonEmptyString(input.logistic_model_id, 'logistic_model_id');
    const ridgeModelId = assertNonEmptyString(input.ridge_model_id, 'ridge_model_id');

    const candles = input.candles;
    const resolver = input.resolver ?? this.defaultResolver;

    // 1. Canonical sort & full manifest coverage over ALL input ResearchSignals (P6-R42, P6-R43, P6-R69)
    const canonicalSignals = sortSignalsCanonically(input.signals);
    const signalManifestHash = computeSignalManifestHash(canonicalSignals);

    // 2. Build deterministic SimulationIdentity (P6-R44, P6-R61)
    const identity: SimulationIdentity = {
      dataset_identity: datasetIdentity,
      signal_manifest_hash: signalManifestHash,
      execution_config_hash: this.config.execution_config_hash,
      logistic_model_id: logisticModelId,
      ridge_model_id: ridgeModelId,
      simulation_seed: this.config.simulation_seed,
      signal_config_hash: signalConfigHash,
    };
    const simulationIdentityHash = sha256Hex(canonicalSerialize(identity));

    // 3. Admission gate & execution scheduling (zero market feedback loop, P6-R50)
    const admissionRejections: Record<string, AdmissionRejectionReason> = {};
    const executionRequests: PaperExecutionRequest[] = [];
    const actionsByBar = new Map<number, ScheduledBarAction[]>();

    const enqueueAction = (barIndex: number, item: ScheduledBarAction): void => {
      let bucket = actionsByBar.get(barIndex);
      if (!bucket) {
        bucket = [];
        actionsByBar.set(barIndex, bucket);
      }
      bucket.push(item);
    };

    let admittedEligibleCount = 0;
    let rejectedCount = 0;
    let expiredCount = 0;

    for (const signal of canonicalSignals) {
      const rejectReason = this.checkAdmission({
        signal,
        datasetIdentity,
        logisticModelId,
        ridgeModelId,
        resolver,
      });

      if (rejectReason !== null) {
        rejectedCount++;
        admissionRejections[signal.signal_id] = rejectReason;
        continue;
      }

      admittedEligibleCount++;
      const decisionCandleIdx = assertSafeCandleIndex(
        signal.decision_candle_index,
        'signal.decision_candle_index',
      );
      const decisionTsUs = assertSafeTimestamp(
        signal.decision_timestamp_us,
        'signal.decision_timestamp_us',
      );

      const timing = computeExecutionTiming(this.config, signal.signal_id, decisionTsUs);
      const lockedSigma =
        this.config.slippage_model === 'HALF_SPREAD_PLUS_VOLATILITY'
          ? computeDecisionLockedVolatility(
              candles,
              decisionCandleIdx,
              this.config.volatility_window,
            )
          : 0.0;
      const slippageRate = computeSlippageRate(this.config, lockedSigma);

      const entryCandleIdx = findNextEligibleEntryCandleIndex(
        candles,
        decisionCandleIdx,
        timing.sim_exec_timestamp_us,
        timing.timeout_bound_timestamp_us,
      );

      const requestId = `req_${signal.signal_id}`;
      const positionId = `pos_${signal.signal_id}`;

      if (entryCandleIdx === null) {
        expiredCount++;
        executionRequests.push({
          execution_request_id: requestId,
          signal_id: signal.signal_id,
          candidate_id: signal.candidate_id,
          instrument: signal.instrument,
          interval: signal.interval,
          direction: signal.direction,
          horizon: signal.horizon,
          decision_candle_index: decisionCandleIdx,
          decision_timestamp_us: decisionTsUs,
          latency_us: timing.latency_us,
          sim_exec_timestamp_us: timing.sim_exec_timestamp_us,
          timeout_bound_timestamp_us: timing.timeout_bound_timestamp_us,
          locked_volatility_sigma: lockedSigma,
          status: 'EXPIRED_NO_FILL',
        });
        continue;
      }

      const request: PaperExecutionRequest = {
        execution_request_id: requestId,
        signal_id: signal.signal_id,
        candidate_id: signal.candidate_id,
        instrument: signal.instrument,
        interval: signal.interval,
        direction: signal.direction,
        horizon: signal.horizon,
        decision_candle_index: decisionCandleIdx,
        decision_timestamp_us: decisionTsUs,
        latency_us: timing.latency_us,
        sim_exec_timestamp_us: timing.sim_exec_timestamp_us,
        timeout_bound_timestamp_us: timing.timeout_bound_timestamp_us,
        locked_volatility_sigma: lockedSigma,
        status: 'FILLED',
      };
      executionRequests.push(request);

      enqueueAction(entryCandleIdx, {
        action: 'ENTRY',
        signal_id: signal.signal_id,
        position_id: positionId,
        signal,
        request,
        slippageRate,
      });

      const exitCandleIdx = entryCandleIdx + signal.horizon;
      if (exitCandleIdx < candles.length) {
        enqueueAction(exitCandleIdx, {
          action: 'EXIT',
          signal_id: signal.signal_id,
          position_id: positionId,
          signal,
          request,
          slippageRate,
        });
      }
    }

    // 4. Chronological bar-by-bar execution & MTM equity accounting
    const clock = new SimulationClock(0);
    const ledgerByPositionId = new Map<string, MutablePositionLedgerEntry>();
    const openPositions = new Map<string, MutablePositionLedgerEntry>();
    const fills: PaperFill[] = [];
    const equityCurve: EquityObservation[] = [];

    let realizedNetPnlUsdt = 0.0;

    for (let barIdx = 0; barIdx < candles.length; barIdx++) {
      const candle = candles[barIdx];
      clock.advance(candle.start_time);

      const barActions = actionsByBar.get(barIdx);
      if (barActions && barActions.length > 0) {
        // P6-R50, P6-R66: Same-timestamp fill sequencing — EXIT (0) < ENTRY (1), then signal_id ASC
        barActions.sort(compareSameTimestampFills);

        for (const item of barActions) {
          if (item.action === 'EXIT') {
            const entry = openPositions.get(item.position_id);
            if (!entry || entry.state !== 'OPEN') {
              throw new Error(
                `POSITION_STATE_VIOLATION: expected OPEN position "${item.position_id}" at exit bar ${barIdx}`,
              );
            }
            entry.state = 'EXITING';
            const exitFill = buildExitFill({
              config: this.config,
              signal_id: item.signal_id,
              execution_request_id: item.request.execution_request_id,
              position_id: item.position_id,
              direction: item.signal.direction,
              quantity: entry.entryFill.quantity,
              exitCandleIndex: barIdx,
              exitCandle: candle,
              slippageRate: item.slippageRate,
            });
            const pnl = computeClosedPositionPnl({
              direction: item.signal.direction,
              quantity: entry.entryFill.quantity,
              entryFillPrice: entry.entryFill.fill_price,
              exitFillPrice: exitFill.fill_price,
              entryFee: entry.entryFill.fee_usdt,
              exitFee: exitFill.fee_usdt,
              targetNotionalUsdt: this.config.target_notional_usdt,
            });

            entry.exitFill = exitFill;
            entry.grossPnl = pnl.gross_pnl;
            entry.netPnl = pnl.net_pnl;
            entry.netReturn = pnl.net_return;
            entry.state = 'CLOSED';

            realizedNetPnlUsdt += pnl.net_pnl;
            openPositions.delete(item.position_id);
            fills.push(exitFill);
          } else {
            // ENTRY: SUBMITTED -> OPEN
            const entryFill = buildEntryFill({
              config: this.config,
              signal_id: item.signal_id,
              execution_request_id: item.request.execution_request_id,
              position_id: item.position_id,
              direction: item.signal.direction,
              entryCandleIndex: barIdx,
              entryCandle: candle,
              slippageRate: item.slippageRate,
            });

            const ledgerEntry: MutablePositionLedgerEntry = {
              state: 'OPEN',
              signal: item.signal,
              request: item.request,
              entryFill,
              exitFill: null,
              grossPnl: null,
              netPnl: null,
              netReturn: null,
            };
            ledgerByPositionId.set(item.position_id, ledgerEntry);
            openPositions.set(item.position_id, ledgerEntry);
            fills.push(entryFill);
          }
        }
      }

      // P6-R24, P6-R33: Sample equity strictly once per completed candle close
      if (candle.is_closed) {
        const closeTs = clock.advance(candle.timestamps.event_time);
        const closePrice = parseCandleClosePrice(candle, barIdx);
        const openForMtm = Array.from(openPositions.values(), (e) => ({
          direction: e.signal.direction,
          quantity: e.entryFill.quantity,
          entry_fill_price: e.entryFill.fill_price,
          entry_fee: e.entryFill.fee_usdt,
        }));
        const obs = computeEquityObservation({
          candleIndex: barIdx,
          timestampUs: closeTs,
          closePrice,
          initialEquityUsdt: this.config.initial_equity_usdt,
          realizedNetPnlUsdt,
          openPositions: openForMtm,
          previousObservation:
            equityCurve.length > 0 ? equityCurve[equityCurve.length - 1] : null,
          intervalUs: this.config.interval_us,
        });
        equityCurve.push(obs);
      }
    }

    // 5. Build immutable sorted PaperPosition[] (§17, §24 / P6-R10, P6-R40, P6-R49, P6-R58)
    const positions: PaperPosition[] = Array.from(ledgerByPositionId.values(), (e) => ({
      position_id: e.entryFill.position_id,
      signal_id: e.signal.signal_id,
      candidate_id: e.signal.candidate_id,
      match_id: e.signal.match_id,
      pattern_id: e.signal.pattern_id,
      execution_request_id: e.request.execution_request_id,
      entry_fill_id: e.entryFill.fill_id,
      exit_fill_id: e.exitFill ? e.exitFill.fill_id : null,
      instrument: e.signal.instrument,
      interval: e.signal.interval,
      direction: e.signal.direction,
      horizon: e.signal.horizon,
      entry_candle_index: e.entryFill.candle_index,
      entry_timestamp_us: e.entryFill.timestamp_us,
      entry_base_price: e.entryFill.base_price,
      entry_fill_price: e.entryFill.fill_price,
      exit_candle_index: e.exitFill ? e.exitFill.candle_index : null,
      exit_timestamp_us: e.exitFill ? e.exitFill.timestamp_us : null,
      exit_base_price: e.exitFill ? e.exitFill.base_price : null,
      exit_fill_price: e.exitFill ? e.exitFill.fill_price : null,
      quantity: e.entryFill.quantity,
      entry_fee: e.entryFill.fee_usdt,
      exit_fee: e.exitFill ? e.exitFill.fee_usdt : null,
      gross_pnl: e.grossPnl,
      net_pnl: e.netPnl,
      net_return: e.netReturn,
      source_event_ids: [...e.signal.source_event_ids],
      execution_config_hash: this.config.execution_config_hash,
      logistic_model_id: e.signal.logistic_model_id,
      ridge_model_id: e.signal.ridge_model_id,
    })).sort(comparePaperPositions);

    const executedPositions = positions.length;
    const closedPositions = positions.filter((p) => p.exit_candle_index !== null).length;
    const totalSignals = canonicalSignals.length;

    // 6. Enforce exact P6-R41 cardinality equations
    if (
      totalSignals !== admittedEligibleCount + rejectedCount ||
      executedPositions !== admittedEligibleCount - expiredCount ||
      closedPositions > executedPositions
    ) {
      throw new Error(
        `CARDINALITY_INVARIANT_VIOLATION: total=${totalSignals}, eligible=${admittedEligibleCount}, rejected=${rejectedCount}, expired=${expiredCount}, executed=${executedPositions}, closed=${closedPositions}`,
      );
    }

    const tradeMetrics = computeTradeMetrics(positions);
    const timeSeriesMetrics = computeTimeSeriesMetrics(
      equityCurve,
      this.config.initial_equity_usdt,
      this.config.interval_us,
    );

    const result: SimulationResult = {
      simulation_identity_hash: simulationIdentityHash,
      signal_manifest_hash: signalManifestHash,
      dataset_identity: datasetIdentity,
      execution_config_hash: this.config.execution_config_hash,
      signal_config_hash: signalConfigHash,
      logistic_model_id: logisticModelId,
      ridge_model_id: ridgeModelId,
      simulation_seed: this.config.simulation_seed,
      total_signals: totalSignals,
      eligible_signals: admittedEligibleCount,
      rejected_signals: rejectedCount,
      executed_positions: executedPositions,
      expired_execution_requests: expiredCount,
      closed_positions: closedPositions,
      positions,
      trade_metrics: tradeMetrics,
      time_series_metrics: timeSeriesMetrics,
    };

    const simulationResultHash = sha256Hex(canonicalSerialize(result));

    return deepFreeze({
      result,
      simulation_result_hash: simulationResultHash,
      equity_curve: equityCurve,
      execution_requests: executionRequests,
      fills,
      admission_rejections: admissionRejections,
    });
  }

  private checkAdmission(params: {
    readonly signal: ResearchSignal;
    readonly datasetIdentity: string;
    readonly logisticModelId: string;
    readonly ridgeModelId: string;
    readonly resolver: FeatureSnapshotResolver | null;
  }): AdmissionRejectionReason | null {
    const { signal, datasetIdentity, logisticModelId, ridgeModelId, resolver } = params;

    if (signal.status !== 'ELIGIBLE') {
      return 'SIGNAL_NOT_ELIGIBLE';
    }

    // P6-R69 Runtime Consumer Boundary Invariant:
    // MUST verify finite positive reference_price at runtime even if signal claims ELIGIBLE
    if (
      typeof signal.reference_price !== 'number' ||
      !Number.isFinite(signal.reference_price) ||
      signal.reference_price <= 0
    ) {
      return 'INVALID_REFERENCE_PRICE';
    }

    // P6-R61 Model Artifact Non-Nullability & Exact Identity Binding
    if (signal.logistic_model_id === null || signal.ridge_model_id === null) {
      return 'MISSING_MODEL_ARTIFACT';
    }
    if (
      signal.logistic_model_id !== logisticModelId ||
      signal.ridge_model_id !== ridgeModelId
    ) {
      return 'MODEL_ID_MISMATCH';
    }

    // P6-R63 Authoritative FeatureSnapshotResolver Verification
    if (resolver !== null) {
      const resolved = resolver.resolve(signal.feature_snapshot_id);
      if (resolved === null) {
        return 'INVALID_FEATURE_SNAPSHOT_REFERENCE';
      }
      if (resolved.dataset_identity !== datasetIdentity) {
        return 'INVALID_DATASET_LINEAGE';
      }
      if (resolved.candle_index !== signal.decision_candle_index) {
        return 'FEATURE_CANDLE_MISALIGNMENT';
      }
      if (
        resolved.instrument !== signal.instrument ||
        resolved.interval !== signal.interval ||
        resolved.timestamp_us > signal.decision_timestamp_us
      ) {
        return 'INVALID_DATA_LINEAGE';
      }
    }

    return null;
  }
}
