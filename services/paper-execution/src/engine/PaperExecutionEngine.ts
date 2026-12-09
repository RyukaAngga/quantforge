/**
 * QuantForge Phase 6b / 6.1 — Deterministic PaperExecutionEngine.
 *
 * Orchestrates the complete deterministic paper execution simulation from canonical
 * ResearchSignals and market candles with zero live-money or external network dependencies:
 *  - Full manifest coverage (P6-R42, P6-R43, P6-R69)
 *  - Dual admission modes:
 *      * SINGLE_MODEL (P6-R44, P6-R61, P6-R67 — bit-identical hashes to phase6-accepted)
 *      * FOLD_MANIFEST_SET (Phase 6.1 multi-fold & bidirectional OOS FoldManifest admission)
 *  - Authoritative FeatureSnapshotResolver verification if injected (P6-R63)
 *  - Runtime consumer reference_price positivity guard (P6-R69)
 *  - F-10 explicit cardinality split (builder_rejected_signals, admission_rejected_signals,
 *    admission_rejection_reasons) on SimulationResult
 *  - F-11 batch-fatal vs per-signal rejection policy:
 *      * Batch-fatal integrity errors halt the entire run immediately with an explicit error code:
 *        INVALID_SIMULATION_IDENTITY, EMPTY_FOLD_MANIFEST_SET, DUPLICATE_FOLD_MANIFEST_KEY,
 *        DUPLICATE_SIGNAL_ID / DUPLICATE_CONFLICTING_SIGNAL_ID, non-finite non-nullable fields
 *        (P6-R18), TimestampOverflowError, INVALID_PRICE, INVALID_VOLATILITY_INPUT,
 *        SLIPPAGE_BOUNDS_VIOLATION, PRICE_POSITIVITY_VIOLATION, NON_FINITE_EQUITY,
 *        PNL_CONSERVATION_VIOLATION.
 *      * Per-signal semantic rejections (builder REJECTED, INVALID_REFERENCE_PRICE,
 *        MISSING_MODEL_ARTIFACT, MODEL_ID_MISMATCH, resolver mismatches, and all 7 FOLD_VALIDITY_*
 *        branches) are isolated per signal; valid signals in the same batch continue executing.
 *  - Next-eligible candle execution & same-timestamp fill sequencing (EXIT < ENTRY, P6-R50)
 *  - Decision-locked volatility slippage (P6-R17, P6-R64) & PnL conservation (<= 1e-12)
 *  - Aggregate MTM research equity with concurrent overlapping positions (P6-R15, P6-R36)
 *  - Gap-protected metrics (F-13 policy) & deep-frozen SimulationResult with deterministic hashes
 */

import {
  createFoldModelValidityVerifier,
} from '@quantforge/statistical-engine';
import type {
  FoldManifest,
  FoldModelValidityVerifier,
  HypothesisDirection,
} from '@quantforge/statistical-engine';
import {
  assertSafeCandleIndex,
  assertSafeTimestamp,
  canonicalSerialize,
  compareIdentifier,
  computeSignalManifestHash,
  deepFreeze,
  sha256Hex,
  sortSignalsCanonically,
} from '@quantforge/signal-engine';
import type {
  FeatureSnapshotResolver,
  ResearchSignal,
  SignalDirection,
} from '@quantforge/signal-engine';
import type {
  AdmissionMode,
  AdmissionRejectionReason,
  EquityObservation,
  ExecutionConfig,
  ExecutionConfigOptions,
  FoldManifestSetSimulationIdentity,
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

interface ResolvedFoldManifestSet {
  readonly sortedManifests: readonly FoldManifest[];
  readonly foldManifestSetHash: string;
  readonly verifiersByKey: ReadonlyMap<string, FoldModelValidityVerifier>;
  readonly verifiersByDirection: ReadonlyMap<HypothesisDirection, FoldModelValidityVerifier>;
  readonly fallbackVerifier: FoldModelValidityVerifier;
}

function assertNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `INVALID_SIMULATION_IDENTITY: ${name} must be a non-empty string (received: ${String(value)})`,
    );
  }
  return value;
}

function toHypothesisDirection(direction: SignalDirection): HypothesisDirection {
  return direction === 'LONG_HYPOTHESIS' ? 'LONG' : 'SHORT';
}

function buildResolvedFoldManifestSet(
  manifests: readonly FoldManifest[],
): ResolvedFoldManifestSet {
  if (!Array.isArray(manifests) || manifests.length === 0) {
    throw new Error(
      'EMPTY_FOLD_MANIFEST_SET: FOLD_MANIFEST_SET mode requires at least one FoldManifest',
    );
  }

  const seenKeys = new Set<string>();
  for (const m of manifests) {
    const key = `${m.direction}:${m.horizon}`;
    if (seenKeys.has(key)) {
      throw new Error(
        `DUPLICATE_FOLD_MANIFEST_KEY: duplicate FoldManifest for (${m.direction}, H=${m.horizon})`,
      );
    }
    seenKeys.add(key);
  }

  const sortedManifests = [...manifests].sort((a, b) => {
    const dirCmp = compareIdentifier(a.direction, b.direction);
    if (dirCmp !== 0) return dirCmp;
    return a.horizon - b.horizon;
  });

  // Hash complete canonicalized sorted manifests so any 1-byte mutation changes identity hash
  const foldManifestSetHash = sha256Hex(canonicalSerialize(sortedManifests));

  const verifiersByKey = new Map<string, FoldModelValidityVerifier>();
  const verifiersByDirection = new Map<HypothesisDirection, FoldModelValidityVerifier>();
  for (const m of sortedManifests) {
    const verifier = createFoldModelValidityVerifier(m);
    verifiersByKey.set(`${m.direction}:${m.horizon}`, verifier);
    if (!verifiersByDirection.has(m.direction)) {
      verifiersByDirection.set(m.direction, verifier);
    }
  }

  const fallbackVerifier = createFoldModelValidityVerifier(sortedManifests[0]);

  return {
    sortedManifests,
    foldManifestSetHash,
    verifiersByKey,
    verifiersByDirection,
    fallbackVerifier,
  };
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
    const admissionMode: AdmissionMode = input.admission_mode ?? 'SINGLE_MODEL';
    if (admissionMode !== 'SINGLE_MODEL' && admissionMode !== 'FOLD_MANIFEST_SET') {
      throw new Error(
        `INVALID_SIMULATION_IDENTITY: unsupported admission_mode (${String(admissionMode)})`,
      );
    }

    const datasetIdentity = assertNonEmptyString(input.dataset_identity, 'dataset_identity');
    const signalConfigHash = assertNonEmptyString(input.signal_config_hash, 'signal_config_hash');

    let logisticModelId: string | null = null;
    let ridgeModelId: string | null = null;
    let manifestSet: ResolvedFoldManifestSet | null = null;

    if (admissionMode === 'SINGLE_MODEL') {
      const singleInput = input as Extract<SimulationRunInput, { admission_mode?: 'SINGLE_MODEL' }>;
      logisticModelId = assertNonEmptyString(singleInput.logistic_model_id, 'logistic_model_id');
      ridgeModelId = assertNonEmptyString(singleInput.ridge_model_id, 'ridge_model_id');
    } else {
      const multiInput = input as Extract<SimulationRunInput, { admission_mode: 'FOLD_MANIFEST_SET' }>;
      manifestSet = buildResolvedFoldManifestSet(multiInput.fold_manifests);
    }

    const candles = input.candles;
    const resolver = input.resolver ?? this.defaultResolver;

    // 1. Canonical sort & full manifest coverage over ALL input ResearchSignals (P6-R42, P6-R43, P6-R69)
    const canonicalSignals = sortSignalsCanonically(input.signals);
    const signalManifestHash = computeSignalManifestHash(canonicalSignals);

    // 2. Build deterministic SimulationIdentity (exact 7-key P6-R44/R61 payload for SINGLE_MODEL!)
    let simulationIdentityHash: string;
    if (admissionMode === 'SINGLE_MODEL') {
      const identity: SimulationIdentity = {
        dataset_identity: datasetIdentity,
        signal_manifest_hash: signalManifestHash,
        execution_config_hash: this.config.execution_config_hash,
        logistic_model_id: logisticModelId as string,
        ridge_model_id: ridgeModelId as string,
        simulation_seed: this.config.simulation_seed,
        signal_config_hash: signalConfigHash,
      };
      simulationIdentityHash = sha256Hex(canonicalSerialize(identity));
    } else {
      const identity: FoldManifestSetSimulationIdentity = {
        admission_mode: 'FOLD_MANIFEST_SET',
        dataset_identity: datasetIdentity,
        signal_manifest_hash: signalManifestHash,
        execution_config_hash: this.config.execution_config_hash,
        fold_manifest_set_hash: manifestSet!.foldManifestSetHash,
        simulation_seed: this.config.simulation_seed,
        signal_config_hash: signalConfigHash,
      };
      simulationIdentityHash = sha256Hex(canonicalSerialize(identity));
    }

    // 3. Admission gate & execution scheduling (zero market feedback loop, P6-R50; F-10 & F-11)
    const allRejectionsMap: Record<string, AdmissionRejectionReason> = {};
    const admissionRejectionReasons: Record<string, AdmissionRejectionReason> = {};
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
    let builderRejectedCount = 0;
    let admissionRejectedCount = 0;
    let expiredCount = 0;

    for (const signal of canonicalSignals) {
      if (signal.status !== 'ELIGIBLE') {
        builderRejectedCount++;
        allRejectionsMap[signal.signal_id] = 'SIGNAL_NOT_ELIGIBLE';
        continue;
      }

      const rejectReason = this.checkAdmission({
        signal,
        admissionMode,
        datasetIdentity,
        logisticModelId,
        ridgeModelId,
        manifestSet,
        resolver,
      });

      if (rejectReason !== null) {
        admissionRejectedCount++;
        allRejectionsMap[signal.signal_id] = rejectReason;
        admissionRejectionReasons[signal.signal_id] = rejectReason;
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
    const rejectedCount = builderRejectedCount + admissionRejectedCount;

    // 6. Enforce exact P6-R41 & F-10 cardinality equations
    if (
      totalSignals !== admittedEligibleCount + rejectedCount ||
      rejectedCount !== builderRejectedCount + admissionRejectedCount ||
      Object.keys(admissionRejectionReasons).length !== admissionRejectedCount ||
      executedPositions !== admittedEligibleCount - expiredCount ||
      closedPositions > executedPositions
    ) {
      throw new Error(
        `CARDINALITY_INVARIANT_VIOLATION: total=${totalSignals}, eligible=${admittedEligibleCount}, builder_rejected=${builderRejectedCount}, admission_rejected=${admissionRejectedCount}, expired=${expiredCount}, executed=${executedPositions}, closed=${closedPositions}`,
      );
    }

    const tradeMetrics = computeTradeMetrics(positions);
    const timeSeriesMetrics = computeTimeSeriesMetrics(
      equityCurve,
      this.config.initial_equity_usdt,
      this.config.interval_us,
    );

    const result: SimulationResult = {
      admission_mode: admissionMode,
      fold_manifest_set_hash: manifestSet ? manifestSet.foldManifestSetHash : null,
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
      builder_rejected_signals: builderRejectedCount,
      admission_rejected_signals: admissionRejectedCount,
      admission_rejection_reasons: admissionRejectionReasons,
      executed_positions: executedPositions,
      expired_execution_requests: expiredCount,
      closed_positions: closedPositions,
      positions,
      trade_metrics: tradeMetrics,
      time_series_metrics: timeSeriesMetrics,
    };

    // Preserve exact bit-identical 17-key phase6-accepted simulation_result_hash in SINGLE_MODEL mode (T2);
    // hash the full extended SimulationResult in FOLD_MANIFEST_SET mode.
    const simulationResultHash =
      admissionMode === 'SINGLE_MODEL'
        ? sha256Hex(
            canonicalSerialize({
              simulation_identity_hash: result.simulation_identity_hash,
              signal_manifest_hash: result.signal_manifest_hash,
              dataset_identity: result.dataset_identity,
              execution_config_hash: result.execution_config_hash,
              signal_config_hash: result.signal_config_hash,
              logistic_model_id: result.logistic_model_id,
              ridge_model_id: result.ridge_model_id,
              simulation_seed: result.simulation_seed,
              total_signals: result.total_signals,
              eligible_signals: result.eligible_signals,
              rejected_signals: result.rejected_signals,
              executed_positions: result.executed_positions,
              expired_execution_requests: result.expired_execution_requests,
              closed_positions: result.closed_positions,
              positions: result.positions,
              trade_metrics: result.trade_metrics,
              time_series_metrics: result.time_series_metrics,
            }),
          )
        : sha256Hex(canonicalSerialize(result));

    return deepFreeze({
      result,
      simulation_result_hash: simulationResultHash,
      equity_curve: equityCurve,
      execution_requests: executionRequests,
      fills,
      admission_rejections: allRejectionsMap,
    });
  }

  private checkAdmission(params: {
    readonly signal: ResearchSignal;
    readonly admissionMode: AdmissionMode;
    readonly datasetIdentity: string;
    readonly logisticModelId: string | null;
    readonly ridgeModelId: string | null;
    readonly manifestSet: ResolvedFoldManifestSet | null;
    readonly resolver: FeatureSnapshotResolver | null;
  }): AdmissionRejectionReason | null {
    const {
      signal,
      admissionMode,
      datasetIdentity,
      logisticModelId,
      ridgeModelId,
      manifestSet,
      resolver,
    } = params;

    // P6-R69 Runtime Consumer Boundary Invariant
    if (
      typeof signal.reference_price !== 'number' ||
      !Number.isFinite(signal.reference_price) ||
      signal.reference_price <= 0
    ) {
      return 'INVALID_REFERENCE_PRICE';
    }

    // P6-R61 Model Artifact Non-Nullability
    if (signal.logistic_model_id === null || signal.ridge_model_id === null) {
      return 'MISSING_MODEL_ARTIFACT';
    }

    if (admissionMode === 'SINGLE_MODEL') {
      if (
        signal.logistic_model_id !== logisticModelId ||
        signal.ridge_model_id !== ridgeModelId
      ) {
        return 'MODEL_ID_MISMATCH';
      }
    } else {
      // Phase 6.1 FOLD_MANIFEST_SET verification across all 7 FoldValidityFailureReason branches
      const set = manifestSet!;
      const hypDir = toHypothesisDirection(signal.direction);
      const exactKey = `${hypDir}:${signal.horizon}`;
      const verifier =
        set.verifiersByKey.get(exactKey) ??
        set.verifiersByDirection.get(hypDir) ??
        set.fallbackVerifier;

      const validity = verifier.verify({
        direction: hypDir,
        horizon: signal.horizon,
        decision_candle_index: signal.decision_candle_index,
        decision_timestamp_us: signal.decision_timestamp_us,
        logistic_model_id: signal.logistic_model_id,
        ridge_model_id: signal.ridge_model_id,
      });

      if (!validity.valid) {
        return `FOLD_VALIDITY_${validity.reason}` as AdmissionRejectionReason;
      }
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
