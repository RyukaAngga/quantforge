import * as React from "react"
import { FlaskConical, Play, ShieldCheck } from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { fxApi } from "@/lib/fxApiClient"
import type { StrategyLabReport, TimeframeKey } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

export default function StrategyLabPage() {
  const { session, activeSymbol, timeframe, notify } = useFxTerminal()
  const [symbol, setSymbol] = React.useState(activeSymbol)
  const [tf, setTf] = React.useState<TimeframeKey>(timeframe)
  const [horizon, setHorizon] = React.useState<5 | 15 | 60>(15)
  const [report, setReport] = React.useState<StrategyLabReport | null>(null)
  const [running, setRunning] = React.useState(false)

  const runArena = React.useCallback(async () => {
    setRunning(true)
    try {
      const res = await fxApi.runStrategyLab(symbol, tf, horizon)
      setReport(res)
    } catch (err) {
      notify("err", err instanceof Error ? err.message : "Gagal menjalankan Strategy Arena")
    } finally {
      setRunning(false)
    }
  }, [symbol, tf, horizon, notify])

  React.useEffect(() => {
    void runArena()
  }, [])

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 text-[12px]">
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bn-line pb-3">
        <div>
          <h1 className="text-[16px] font-bold text-bn-text">
            Strategy Lab & Multiple-Testing Arena
          </h1>
          <p className="text-[11.5px] text-bn-sub">
            Phase 6.5 & 7.5 — 8 Strategi Institusional Kausal, Matriks Confluence, Deflated Sharpe Ratio (DSR), & BH-FDR
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="h-8 rounded border border-bn-line bg-bn-card px-2.5 text-[11.5px] font-semibold text-bn-text outline-none"
          >
            {(session?.instruments ?? []).map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {i.display_name}
              </option>
            ))}
          </select>

          <select
            value={tf}
            onChange={(e) => setTf(e.target.value as TimeframeKey)}
            className="h-8 rounded border border-bn-line bg-bn-card px-2.5 text-[11.5px] font-semibold text-bn-text outline-none"
          >
            {(["15m", "1h", "4h", "1d"] as TimeframeKey[]).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={horizon}
            onChange={(e) => setHorizon(Number(e.target.value) as 5 | 15 | 60)}
            className="h-8 rounded border border-bn-line bg-bn-card px-2.5 text-[11.5px] font-semibold text-bn-text outline-none"
          >
            <option value={5}>Horizon H=5 bars</option>
            <option value={15}>Horizon H=15 bars</option>
            <option value={60}>Horizon H=60 bars</option>
          </select>

          <button
            type="button"
            onClick={() => void runArena()}
            disabled={running}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-bn-yellow px-3.5 text-[11.5px] font-bold text-[#181a20] hover:opacity-90 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{running ? "Running Arena..." : "Run Backtest Arena"}</span>
          </button>
        </div>
      </div>

      {/* Audit Summary Bar */}
      {report && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryCard
            label="Evaluated Bars & Preset"
            value={`${report.candle_count} bars`}
            sub={`Friction: ${report.preset_name}`}
          />
          <SummaryCard
            label="Honest N_trials (DSR Penalty)"
            value={String(report.total_trials_evaluated)}
            sub="8 strategi + seluruh pasangan confluence"
          />
          <SummaryCard
            label="Surviving DSR ≥ 0.95 & FDR ≤ 0.05"
            value={`${report.strategies_surviving_multiple_testing} / ${report.leaderboard.length}`}
            sub="Anti-data-snooping filter ketat"
            accent={report.strategies_surviving_multiple_testing > 0 ? "green" : "yellow"}
          />
          <SummaryCard
            label="Canonical SHA-256 Report Hash"
            value={report.report_hash.slice(0, 14) + "…"}
            sub="Bit-identical deterministic replay"
          />
        </div>
      )}

      {/* Strategy Leaderboard Table */}
      <section className="rounded-md border border-bn-line bg-bn-card/45">
        <div className="flex items-center justify-between border-b border-bn-line px-3.5 py-2.5">
          <div className="flex items-center gap-2 font-semibold text-bn-text">
            <FlaskConical className="h-4 w-4 text-bn-yellow" />
            <span>Strategy Leaderboard (Net of Paper Fees & Slippage)</span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10.5px] text-bn-green">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Entry open[i+1], Exit open[i+1+H]</span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-[11.5px] tnum">
            <thead>
              <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-2 py-2 font-medium">Strategy</th>
                <th className="px-2 py-2 text-right font-medium">Trades</th>
                <th className="px-2 py-2 text-right font-medium">Win Rate</th>
                <th className="px-2 py-2 text-right font-medium">Net PnL</th>
                <th className="px-2 py-2 text-right font-medium">Return %</th>
                <th className="px-2 py-2 text-right font-medium">Max DD</th>
                <th className="px-2 py-2 text-right font-medium">Sharpe</th>
                <th className="px-2 py-2 text-right font-medium">DSR</th>
                <th className="px-2 py-2 text-right font-medium">BH q-val</th>
                <th className="px-3 py-2 text-right font-medium">Audit</th>
              </tr>
            </thead>
            <tbody>
              {(report?.leaderboard ?? []).map((row) => (
                <tr key={row.strategy_id} className="border-b border-bn-line/40 hover:bg-bn-card/60">
                  <td className="px-3 py-2 text-bn-sub">{row.rank}</td>
                  <td className="px-2 py-2">
                    <div className="font-semibold text-bn-text">{row.display_name}</div>
                    <div className="text-[10px] text-bn-sub">
                      L: {row.long_signals} · S: {row.short_signals}
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right">{row.closed_trades}</td>
                  <td className="px-2 py-2 text-right">
                    {row.win_rate_pct !== null ? `${row.win_rate_pct.toFixed(1)}%` : "—"}
                  </td>
                  <td
                    className={cn(
                      "px-2 py-2 text-right font-semibold",
                      row.net_pnl_usdt >= 0 ? "text-bn-green" : "text-bn-red",
                    )}
                  >
                    {row.net_pnl_usdt >= 0 ? "+" : "-"}${Math.abs(row.net_pnl_usdt).toFixed(2)}
                  </td>
                  <td
                    className={cn(
                      "px-2 py-2 text-right",
                      row.cumulative_return_pct >= 0 ? "text-bn-green" : "text-bn-red",
                    )}
                  >
                    {row.cumulative_return_pct >= 0 ? "+" : ""}
                    {row.cumulative_return_pct.toFixed(2)}%
                  </td>
                  <td className="px-2 py-2 text-right text-bn-red">
                    -{row.max_drawdown_pct.toFixed(2)}%
                  </td>
                  <td className="px-2 py-2 text-right">
                    {row.sharpe_ratio !== null ? row.sharpe_ratio.toFixed(2) : "—"}
                  </td>
                  <td className="px-2 py-2 text-right">
                    {row.deflated_sharpe_ratio !== null ? row.deflated_sharpe_ratio.toFixed(3) : "—"}
                  </td>
                  <td className="px-2 py-2 text-right text-bn-sub">
                    {row.bh_q_value !== null ? row.bh_q_value.toFixed(3) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[9.5px] font-bold",
                        row.passes_multiple_testing
                          ? "bg-bn-green/20 text-bn-green"
                          : "bg-bn-card2 text-bn-sub",
                      )}
                    >
                      {row.passes_multiple_testing ? "SURVIVED" : "NULL/UNPROVEN"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Preregistered Empirical Studies Comparison (PREREG-001 vs PREREG-002) */}
      <section className="rounded-md border border-bn-line bg-bn-card/45 p-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-bn-text">
            Preregistered Empirical Studies — PREREG-001 vs PREREG-002 (BTC/USDT 1m · 36 Folds)
          </div>
          <span className="rounded bg-bn-yellow/15 px-2 py-0.5 text-[10px] font-semibold text-bn-yellow">
            Dual Hold-Out Locks: LOCKED (unlock_count = 0)
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded border border-bn-line/80 bg-bn-bg p-3 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-bn-text">PREREG-001 · candle-ohlcv-stats-v1.0.0 (21 Fitur)</span>
              <span className="rounded bg-bn-red/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-red">
                DEV-NOT-PROCEED
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">Selected Trades</div>
                <div className="font-semibold text-bn-text">3,891</div>
              </div>
              <div>
                <div className="text-bn-sub">Mean Net Return</div>
                <div className="font-semibold text-bn-red">-0.1198%</div>
              </div>
              <div>
                <div className="text-bn-sub">Positive Folds</div>
                <div className="font-semibold text-bn-text">0 / 36</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Model memprediksi volatilitas (win rate desil naik 17.11% → 31.21%) tetapi arah kotor ~0%, sehingga tergerus biaya round-trip 12 bps.
            </p>
          </div>

          <div className="rounded border border-bn-yellow/40 bg-bn-bg p-3 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-bn-text">PREREG-002 · candle-flow-v1.0.0 (23 Fitur)</span>
              <span className="rounded bg-bn-yellow/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-yellow">
                LOCKED · READY FOR DEV
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">New Order-Flow</div>
                <div className="font-semibold text-bn-green">+2 Taker-Buy</div>
              </div>
              <div>
                <div className="text-bn-sub">Decision Gate</div>
                <div className="font-semibold text-bn-text">3-State (8 Krit.)</div>
              </div>
              <div>
                <div className="text-bn-sub">Flow Placebo</div>
                <div className="font-semibold text-bn-text">Block ≥ 61 bars</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Menambahkan <code className="text-bn-text">buy_volume_ratio</code> & <code className="text-bn-text">volume_imbalance</code> (kolom 9–10 kline), uji berpasangan 23 vs 21 fitur, serta diagnostik akurasi impas 50% + 12/(2m).
            </p>
          </div>
        </div>
      </section>

      {/* Pairwise Confluence Matrix */}
      <section className="rounded-md border border-bn-line bg-bn-card/45 p-3">
        <div className="mb-2.5 text-[12px] font-semibold text-bn-text">
          Top Pairwise Confluence Matrix ("Matriks Cocoklogi" — Saat 2 Strategi Sepakat Arah)
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(report?.top_confluence ?? []).map((c) => (
            <div
              key={c.pair}
              className="rounded border border-bn-line/80 bg-bn-bg px-3 py-2 text-[11px]"
            >
              <div className="truncate font-semibold text-bn-text">{c.pair}</div>
              <div className="tnum mt-1.5 flex items-center justify-between text-bn-sub">
                <span>Agreed Trades: <strong className="text-bn-text">{c.agreed_closed_trades}</strong></span>
                <span>
                  Win:{" "}
                  <strong className="text-bn-text">
                    {c.agreed_win_rate_pct !== null ? `${c.agreed_win_rate_pct.toFixed(1)}%` : "—"}
                  </strong>
                </span>
                <span>
                  Avg:{" "}
                  <strong
                    className={
                      (c.agreed_avg_net_return_bps ?? 0) >= 0 ? "text-bn-green" : "text-bn-red"
                    }
                  >
                    {c.agreed_avg_net_return_bps !== null
                      ? `${c.agreed_avg_net_return_bps.toFixed(1)} bps`
                      : "—"}
                  </strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}

function SummaryCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string
  value: string
  sub: string
  accent?: "green" | "yellow"
}) {
  return (
    <div className="rounded-md border border-bn-line bg-bn-card/55 p-3">
      <div className="text-[10.5px] text-bn-sub">{label}</div>
      <div
        className={cn(
          "tnum mt-1 text-[16px] font-bold",
          accent === "green"
            ? "text-bn-green"
            : accent === "yellow"
              ? "text-bn-yellow"
              : "text-bn-text",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[10px] text-bn-sub">{sub}</div>
    </div>
  )
}
