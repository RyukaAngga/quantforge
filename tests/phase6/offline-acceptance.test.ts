/**
 * QuantForge Phase 6 — Automated Offline Capability Acceptance Gate (P6-R68).
 *
 * Proves QuantForge's permanent Local-First / Local AI-ML / Offline-Capable / No-Vendor-Lock-In
 * contract using an isolated air-gapped child Node.js process (`--require airgap-preload.cjs`):
 *  (1) Negative control: verifies attempted fetch(), dns.lookup(), and net.connect() throw
 *      OFFLINE_ACCEPTANCE_VIOLATION inside the air-gapped child process.
 *  (2) Full local Phase 1 -> 2 -> 3 -> 4 (System 1) -> 5 (System 2 Logistic/Ridge training +
 *      OOS walk-forward) -> 6a (ResearchSignalBuilder + FoldModelValidityVerifier) -> 6b
 *      (PaperExecutionEngine + byte-identical deterministic replay) runs with ZERO network
 *      attempts and stripped third-party AI API environment variables.
 */

import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(process.cwd());
const PRELOAD_PATH = path.join(REPO_ROOT, 'tests', 'phase6', 'helpers', 'airgap-preload.cjs');

function runAirgappedEsm(scriptSource: string) {
  // Strip any third-party AI API key env vars to prove zero external AI dependency
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'OPENROUTER_API_KEY',
  ]) {
    delete cleanEnv[key];
  }

  return spawnSync(
    process.execPath,
    ['--require', PRELOAD_PATH, '--input-type=module', '-e', scriptSource],
    {
      cwd: REPO_ROOT,
      env: cleanEnv,
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
}

describe('Phase 6 — P6-R68 Automated Air-Gap Offline Capability Acceptance Test', () => {
  it('(1) negative control: air-gap preload blocks fetch, dns.lookup, and net.connect with OFFLINE_ACCEPTANCE_VIOLATION', () => {
    const script = `
      import dns from 'node:dns';
      import net from 'node:net';

      const caught = [];
      try { await fetch('https://example.com'); } catch (e) { caught.push(String(e.message)); }
      try { dns.lookup('example.com', () => {}); } catch (e) { caught.push(String(e.message)); }
      try { net.connect({ host: '127.0.0.1', port: 80 }); } catch (e) { caught.push(String(e.message)); }

      console.log(JSON.stringify({
        caughtCount: caught.length,
        allBlocked: caught.every((m) => m.includes('OFFLINE_ACCEPTANCE_VIOLATION')),
        attempts: globalThis.__QUANTFORGE_AIRGAP_ATTEMPTS__,
      }));
    `;

    const res = runAirgappedEsm(script);
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout.trim());
    expect(parsed.caughtCount).toBe(3);
    expect(parsed.allBlocked).toBe(true);
    expect(parsed.attempts).toBe(3);
  });

  it('(2) executes full local Phase 1-6 pipeline (CSV + Mock -> State -> Features -> System 1 -> System 2 -> Signal -> Paper Execution + Replay) with ZERO network attempts', () => {
    const distUrl = (pkg: string) =>
      pathToFileURL(path.join(REPO_ROOT, pkg, 'dist', 'index.js')).href;

    const script = `
      import * as fs from 'node:fs';
      import * as os from 'node:os';
      import * as path from 'node:path';

      import { ExchangeKlineCsvAdapter, MockMarketDataProvider } from ${JSON.stringify(distUrl('services/market-data'))};
      import { MarketStateStore } from ${JSON.stringify(distUrl('services/market-state'))};
      import { FeatureEngine } from ${JSON.stringify(distUrl('services/feature-engine'))};
      import { PatternEngine, PatternEngineConfig } from ${JSON.stringify(distUrl('services/pattern-engine'))};
      import {
        StatisticalEngine,
        StatisticalEngineConfig,
        MetaLabelCandidateBuilder,
        CANDLE_OHLCV_STATS_V1,
        SeededRng,
        createFoldModelValidityVerifier,
      } from ${JSON.stringify(distUrl('services/statistical-engine'))};
      import {
        ResearchSignalBuilder,
        InMemoryFeatureSnapshotResolver,
      } from ${JSON.stringify(distUrl('services/signal-engine'))};
      import { PaperExecutionEngine } from ${JSON.stringify(distUrl('services/paper-execution'))};

      // Phase 1a: MockMarketDataProvider offline check
      const mock = new MockMarketDataProvider({ seed: 42, instrument: 'BTC/USDT' });
      await mock.initialize();
      const mockTrades = Array.from({ length: 50 }, () => mock.nextTrade());

      // Phase 2: MarketStateStore offline ingestion
      const stateStore = new MarketStateStore({ intervals: ['1m'] });
      for (const tr of mockTrades) stateStore.ingestTrade(tr);

      // Phase 1b: Local CSV via ExchangeKlineCsvAdapter (380 deterministic 1m candles)
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qf_offline_p6_'));
      try {
        const INTERVAL_US = 60_000_000;
        const startBaseUs = Date.UTC(2025, 0, 1, 0, 0, 0) * 1000;
        const rng = new SeededRng(68);
        let p = 50_000;
        const rows = [];
        for (let i = 0; i < 380; i++) {
          const ot = startBaseUs + i * INTERVAL_US;
          const ct = ot + INTERVAL_US - 1;
          const cl = Math.max(100, p * Math.exp((rng.nextFloat() - 0.5) * 0.008));
          const hi = Math.max(p, cl) * 1.0015;
          const lo = Math.min(p, cl) * 0.9985;
          const vol = 10 + rng.nextFloat() * 12;
          rows.push([ot, p.toFixed(2), hi.toFixed(2), lo.toFixed(2), cl.toFixed(2), vol.toFixed(5), ct, (vol * cl).toFixed(2), 40, '5.0', '250000.0', '0'].join(','));
          p = cl;
        }
        const csvFile = path.join(tmpDir, 'BTCUSDT-1m-2025-01.csv');
        fs.writeFileSync(csvFile, rows.join('\\n') + '\\n', 'utf8');

        const adapter = new ExchangeKlineCsvAdapter({ interval: '1m' });
        const intake = await adapter.loadDirectory(tmpDir);
        const candles = intake.candles;
        const datasetId = intake.manifest.dataset_identity_raw;

        // Phase 3: FeatureEngine (past-only Z-score)
        const fe = new FeatureEngine({ normalizer: { window: 25, epsilon: 1e-12, clip_min: -10, clip_max: 10 } });
        const { featureVectors } = fe.generateFeatureVectors(candles);
        const snapMap = new Map(featureVectors.map((fv) => [fv.timestamp_us, fv]));

        // Phase 4: System 1 PatternEngine
        const pe = new PatternEngine(new PatternEngineConfig());
        const matches = pe.processBatch(candles);

        // Phase 5: System 2 StatisticalEngine (local Logistic + Ridge OOS Walk-Forward)
        const se = new StatisticalEngine(new StatisticalEngineConfig());
        const samples = se.generateDataset(matches, candles, snapMap, [5], {
          feature_set_version: CANDLE_OHLCV_STATS_V1,
        });
        const wf = se.runExpandingWalkForward({
          samples,
          candles,
          direction: 'LONG',
          horizon: 5,
          dataset_identity: datasetId,
          feature_set_version: CANDLE_OHLCV_STATS_V1,
          walkForwardConfig: {
            min_train_candles: 160,
            val_window_candles: 100,
            max_horizon: 15,
            min_train_samples: 8,
          },
          created_at_us: 0,
        });

        // Phase 6a: Signal Engine with FoldModelValidityVerifier (use fold 0 single-model pair)
        const fold0 = wf.manifest.folds.find((f) => f.status === 'EVALUATED');
        const resolver = new InMemoryFeatureSnapshotResolver();
        const snapIdByTs = new Map();
        for (let i = 0; i < featureVectors.length; i++) {
          const fv = featureVectors[i];
          const id = {
            feature_snapshot_id: fv.feature_set_id,
            feature_set_version: CANDLE_OHLCV_STATS_V1,
            dataset_identity: datasetId,
            instrument: fv.instrument,
            interval: fv.interval,
            candle_index: i,
            timestamp_us: fv.timestamp_us,
          };
          resolver.register(id);
          snapIdByTs.set(fv.timestamp_us, id);
        }

        const candBuilder = new MetaLabelCandidateBuilder();
        const candById = new Map(candBuilder.buildCandidateBatch(matches).map((c) => [c.candidate_id, c]));
        const ridgeByCandId = new Map(wf.ridge_predictions.map((rp) => [rp.candidate_id, rp]));
        const verifier = createFoldModelValidityVerifier(wf.manifest);

        const sigBuilder = new ResearchSignalBuilder(
          { p_meta_threshold: 0.0, min_predicted_return: -1.0 },
          resolver,
          verifier,
        );

        const fold0Signals = wf.logistic_predictions
          .filter((lp) => lp.fold_index === fold0.fold_index)
          .map((lp) => {
            const c = candById.get(lp.candidate_id);
            const rp = ridgeByCandId.get(lp.candidate_id);
            return sigBuilder.build({
              candidate: c,
              horizon: 5,
              feature_snapshot: snapIdByTs.get(c.candidate_timestamp_us),
              reference_price: Number.parseFloat(candles[c.candidate_candle_index].close),
              logistic_prediction: lp,
              ridge_prediction: rp,
              logistic_model_id: lp.model_id,
              ridge_model_id: rp.model_id,
            });
          });

        // Phase 6b: Deterministic Paper Execution + Byte-Identical Replay
        const paperEngine = new PaperExecutionEngine({
          latency_mode: 'ZERO_LATENCY',
          slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
          volatility_window: 20,
        }, resolver);

        const sim1 = paperEngine.run({
          candles,
          signals: fold0Signals,
          dataset_identity: datasetId,
          signal_config_hash: sigBuilder.config.signal_config_hash,
          logistic_model_id: fold0.logistic_model_id,
          ridge_model_id: fold0.ridge_model_id,
        });
        const sim2 = paperEngine.run({
          candles,
          signals: [...fold0Signals].reverse(),
          dataset_identity: datasetId,
          signal_config_hash: sigBuilder.config.signal_config_hash,
          logistic_model_id: fold0.logistic_model_id,
          ridge_model_id: fold0.ridge_model_id,
        });

        console.log(JSON.stringify({
          airgapAttempts: globalThis.__QUANTFORGE_AIRGAP_ATTEMPTS__,
          mockTrades: mockTrades.length,
          candlesLoaded: candles.length,
          evaluatedFolds: wf.evaluated_fold_count,
          signalsBuilt: fold0Signals.length,
          executedPositions: sim1.result.executed_positions,
          closedPositions: sim1.result.closed_positions,
          replayIdentityMatch: sim1.result.simulation_identity_hash === sim2.result.simulation_identity_hash,
          replayResultMatch: sim1.simulation_result_hash === sim2.simulation_result_hash,
        }));
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    `;

    const res = runAirgappedEsm(script);
    expect(res.status, res.stderr).toBe(0);
    const parsed = JSON.parse(res.stdout.trim());
    expect(parsed.airgapAttempts).toBe(0);
    expect(parsed.mockTrades).toBe(50);
    expect(parsed.candlesLoaded).toBe(380);
    expect(parsed.evaluatedFolds).toBeGreaterThanOrEqual(1);
    expect(parsed.signalsBuilt).toBeGreaterThan(0);
    expect(parsed.executedPositions).toBeGreaterThan(0);
    expect(parsed.closedPositions).toBeGreaterThan(0);
    expect(parsed.replayIdentityMatch).toBe(true);
    expect(parsed.replayResultMatch).toBe(true);
  }, 60_000);
});
