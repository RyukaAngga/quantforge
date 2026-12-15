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

      {report?.cta_trailing && (
        <section className="rounded-md border border-bn-yellow/40 bg-bn-card/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-bn-line/70 pb-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-bn-yellow/15 px-1.5 py-0.5 text-[10px] font-bold text-bn-yellow">
                LIVE CTA ENGINE
              </span>
              <span className="text-[12px] font-semibold text-bn-text">
                {report.cta_trailing.display_name}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px]">
              <span
                className={cn(
                  "rounded px-2 py-0.5 font-bold",
                  report.cta_trailing.latest_action === "LONG"
                    ? "bg-bn-green/20 text-bn-green"
                    : report.cta_trailing.latest_action === "SHORT"
                      ? "bg-bn-red/20 text-bn-red"
                      : "bg-bn-card2 text-bn-sub",
                )}
              >
                Signal: {report.cta_trailing.latest_action} ({report.cta_trailing.active_position})
              </span>
              <span className="rounded border border-bn-line bg-bn-bg px-2 py-0.5 font-semibold text-bn-yellow tnum">
                Vol-Parity Weight: {report.cta_trailing.risk_weight.toFixed(2)}x
              </span>
            </div>
          </div>

          <div className="tnum mt-2.5 grid grid-cols-2 gap-2.5 text-[11px] sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <div className="text-[10px] text-bn-sub">ATR(14) Wilder</div>
              <div className="font-semibold text-bn-text">
                {report.cta_trailing.atr14 !== null ? report.cta_trailing.atr14 : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-bn-sub">Trailing / Init Stop</div>
              <div className="font-semibold text-bn-yellow">
                {report.cta_trailing.active_trailing_stop_price ??
                  report.cta_trailing.init_stop_price ??
                  "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-bn-sub">Closed CTA Trades</div>
              <div className="font-semibold text-bn-text">
                {report.cta_trailing.closed_trades}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-bn-sub">Win Rate / PF</div>
              <div className="font-semibold text-bn-text">
                {report.cta_trailing.win_rate_pct !== null
                  ? `${report.cta_trailing.win_rate_pct.toFixed(1)}%`
                  : "—"}{" "}
                ·{" "}
                {report.cta_trailing.profit_factor !== null
                  ? report.cta_trailing.profit_factor.toFixed(2)
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-bn-sub">Mean Vol-Parity Ret</div>
              <div
                className={cn(
                  "font-semibold",
                  report.cta_trailing.mean_vol_return_pct >= 0
                    ? "text-bn-green"
                    : "text-bn-red",
                )}
              >
                {report.cta_trailing.mean_vol_return_pct >= 0 ? "+" : ""}
                {report.cta_trailing.mean_vol_return_pct.toFixed(3)}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-bn-sub">Cum Ret / Max DD</div>
              <div className="font-semibold text-bn-text">
                <span
                  className={
                    report.cta_trailing.cumulative_vol_return_pct >= 0
                      ? "text-bn-green"
                      : "text-bn-red"
                  }
                >
                  {report.cta_trailing.cumulative_vol_return_pct >= 0 ? "+" : ""}
                  {report.cta_trailing.cumulative_vol_return_pct.toFixed(2)}%
                </span>{" "}
                <span className="text-bn-sub">
                  / -{report.cta_trailing.max_drawdown_vol_pct.toFixed(2)}%
                </span>
              </div>
            </div>
          </div>

          <p className="mt-2 text-[10.5px] text-bn-sub">
            {report.cta_trailing.reason}. Uncapped Chandelier exit (55-bar Donchian breakout, 2.0× ATR initial stop, 3.0× ATR peak trail) keeps trend winners uncapped instead of fixed horizon exit.
          </p>
        </section>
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

      {/* Preregistered Empirical Studies Lineage (PREREG-001 through PREREG-004B) */}
      <section className="rounded-md border border-bn-line bg-bn-card/45 p-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-bn-text">
            Preregistered Empirical Studies Lineage (PREREG-001 → PREREG-004B)
          </div>
          <span className="rounded bg-bn-yellow/15 px-2 py-0.5 text-[10px] font-semibold text-bn-yellow">
            Hold-Out Locks: LOCKED (unlock_count = 0)
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          <div className="rounded border border-bn-line/80 bg-bn-bg p-3 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-bn-text">PREREG-001 · BTC 1m (21f)</span>
              <span className="rounded bg-bn-red/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-red">
                DEV-NOT-PROCEED
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">Trades</div>
                <div className="font-semibold text-bn-text">3,891</div>
              </div>
              <div>
                <div className="text-bn-sub">Mean Net</div>
                <div className="font-semibold text-bn-red">-0.1198%</div>
              </div>
              <div>
                <div className="text-bn-sub">Pos Folds</div>
                <div className="font-semibold text-bn-text">0 / 36</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Model membaca volatilitas (win rate 17.11% → 31.21%) tetapi arah kotor ~0% sehingga tergerus biaya 12 bps.
            </p>
          </div>

          <div className="rounded border border-bn-line/80 bg-bn-bg p-3 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-bn-text">PREREG-002 · BTC 1m Flow (23f)</span>
              <span className="rounded bg-bn-red/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-red">
                STOP-NULL
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">H=15 (n=4,672)</div>
                <div className="font-semibold text-bn-red">-0.1242%</div>
              </div>
              <div>
                <div className="text-bn-sub">H=5 / H=60</div>
                <div className="font-semibold text-bn-red">-0.121% / -0.107%</div>
              </div>
              <div>
                <div className="text-bn-sub">Hold-out</div>
                <div className="font-semibold text-bn-yellow">LOCKED</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Fitur order-flow (taker buy ratio/imbalance) gagal melewati biaya eksekusi di semua horizon 5m, 15m, dan 60m.
            </p>
          </div>

          <div className="rounded border border-bn-line/80 bg-bn-bg p-3 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-bn-text">PREREG-003/3B · XAU/USD 4h</span>
              <span className="rounded bg-bn-red/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-red">
                CLOSED · NULL
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">2015–20 (n=128)</div>
                <div className="font-semibold text-bn-green">+0.0829%</div>
              </div>
              <div>
                <div className="text-bn-sub">2009–14 (n=134)</div>
                <div className="font-semibold text-bn-red">-0.0314%</div>
              </div>
              <div>
                <div className="text-bn-sub">Placebo 3B</div>
                <div className="font-semibold text-bn-sub">58%</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Ichimoku Kumo H3 OOS: 2015–20 gagal audit kualitas data; 2009–14 netral-negatif (-0.031%, p=0.58) & plateau 7/100.
            </p>
          </div>

          <div className="rounded border border-bn-yellow/40 bg-bn-bg p-3 text-[11px] md:col-span-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-bn-text">PREREG-004 · Crypto CTA OOT1</span>
              <span className="rounded bg-bn-yellow/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-yellow">
                INVALID (32h GAP)
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
              <div>
                <div className="text-bn-sub">Trades (17–21)</div>
                <div className="font-semibold text-bn-text">483</div>
              </div>
              <div>
                <div className="text-bn-sub">Vol-Parity 1×</div>
                <div className="font-semibold text-bn-green">+0.7914%</div>
              </div>
              <div>
                <div className="text-bn-sub">Placebo / PF</div>
                <div className="font-semibold text-bn-green">99.8% / 1.88</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              BTC/ETH/BNB 4h Chandelier 55/ATR3: CI95 [+0.350%, +1.283%], stres 1.5× +0.764%. Formal INVALID akibat 1 outage Binance 32j.
            </p>
          </div>

          <div className="rounded border border-bn-green/40 bg-bn-bg p-3 text-[11px] md:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-bn-text">
                PREREG-004B · Fresh 4-Altcoin OOT2 (LTC/XRP/ADA/LINK 4h · 2019–2026)
              </span>
              <span className="rounded bg-bn-yellow/15 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-yellow">
                INCONCLUSIVE-POSITIVE
              </span>
            </div>
            <div className="tnum mt-2 grid grid-cols-2 gap-2 text-[10.5px] sm:grid-cols-4">
              <div>
                <div className="text-bn-sub">Data Audit / Trades</div>
                <div className="font-semibold text-bn-green">PASS · n = 1,251</div>
              </div>
              <div>
                <div className="text-bn-sub">Vol-Parity 1× / CI95</div>
                <div className="font-semibold text-bn-text">+0.0851% · [-0.118, +0.291]</div>
              </div>
              <div>
                <div className="text-bn-sub">Placebo (500 seeds)</div>
                <div className="font-semibold text-bn-yellow">94.0% (gate ≥95%)</div>
              </div>
              <div>
                <div className="text-bn-sub">Turtle 55/20 (@4h / @1d)</div>
                <div className="font-semibold text-bn-green">+0.471% / +1.153%</div>
              </div>
            </div>
            <p className="mt-2 text-[10.5px] text-bn-sub">
              Tetap positif bersih pasca-biaya (+0.071% termasuk borrow SHORT) di rezim 2019–22 (+0.111%) & 2023–26 (+0.061%), namun dispersion altcoin (XRP +0.206%, ADA +0.335% vs LTC -0.117%, LINK -0.075%) membuat CI95 belum melampaui nol. Daily Turtle 55/20 mencuat sebagai kandidat riset berikutnya.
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
