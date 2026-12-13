import * as React from "react"
import { AlertTriangle, CalendarClock, Newspaper, RefreshCw, ShieldCheck } from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { fxApi } from "@/lib/fxApiClient"
import type { ContextDashboardPayload } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

export default function ContextCalendarPage() {
  const { activeSymbol, session, toggleShockGuardSim } = useFxTerminal()
  const [data, setData] = React.useState<ContextDashboardPayload | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [impactFilter, setImpactFilter] = React.useState<"ALL" | "HIGH" | "MEDIUM">("ALL")

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await fxApi.getContext(activeSymbol)
      setData(res)
    } finally {
      setLoading(false)
    }
  }, [activeSymbol])

  React.useEffect(() => {
    void load()
  }, [load, session?.shock_guard.warning_active])

  const filteredCal = (data?.calendar ?? []).filter(
    (c) => impactFilter === "ALL" || c.impact === impactFilter,
  )

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 text-[12px]">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bn-line pb-3">
        <div>
          <h1 className="text-[16px] font-bold text-bn-text">
            Economic Calendar & Market Context Intelligence
          </h1>
          <p className="text-[11.5px] text-bn-sub">
            Phase 7 & 8 — NLP Lokal Dwibahasa (EN+ID), Exponential Decay, & Context Shock Guard (100% Offline, Nol LLM API)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleShockGuardSim(!data?.shock_guard.warning_active)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded border px-3 text-[11.5px] font-semibold transition-colors",
              data?.shock_guard.warning_active
                ? "border-bn-yellow bg-bn-yellow/15 text-bn-yellow"
                : "border-bn-line bg-bn-card text-bn-text hover:bg-bn-card2",
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>
              {data?.shock_guard.warning_active
                ? "Matikan Simulasi Shock Guard"
                : "Uji Simulasi Shock Guard (NFP/CPI)"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-bn-line bg-bn-card px-3 text-[11.5px] font-medium text-bn-text hover:bg-bn-card2"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Shock Guard Status Banner */}
      {data && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3",
            data.shock_guard.warning_active
              ? "border-bn-yellow/60 bg-bn-yellow/10"
              : "border-bn-line bg-bn-card/60",
          )}
        >
          <div className="flex items-center gap-3">
            {data.shock_guard.warning_active ? (
              <AlertTriangle className="h-5 w-5 shrink-0 text-bn-yellow" />
            ) : (
              <ShieldCheck className="h-5 w-5 shrink-0 text-bn-green" />
            )}
            <div>
              <div className="font-bold text-bn-text">
                Shock Guard ({data.symbol} · {data.asset_class}):{" "}
                <span className={data.shock_guard.warning_active ? "text-bn-yellow" : "text-bn-green"}>
                  {data.shock_guard.regime}
                </span>
              </div>
              <div className="text-[11.5px] text-bn-sub">{data.shock_guard.headline_summary}</div>
            </div>
          </div>

          <div className="tnum flex items-center gap-4 text-[11.5px]">
            <div>
              <span className="text-bn-sub">Sentiment: </span>
              <strong
                className={
                  data.shock_guard.sentiment_score >= 0 ? "text-bn-green" : "text-bn-red"
                }
              >
                {data.shock_guard.sentiment_score >= 0 ? "+" : ""}
                {data.shock_guard.sentiment_score.toFixed(3)}
              </strong>
            </div>
            <div>
              <span className="text-bn-sub">Confidence: </span>
              <strong className="text-bn-text">
                {(data.shock_guard.confidence_score * 100).toFixed(0)}%
              </strong>
            </div>
          </div>
        </div>
      )}

      {/* Currency Sentiment Matrix */}
      <section className="rounded-md border border-bn-line bg-bn-card/45 p-3">
        <div className="mb-2.5 text-[12px] font-semibold text-bn-text">
          Currency & Asset Macro Sentiment Bias (Causal Point-in-Time)
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {(data?.currency_bias ?? []).map((c) => {
            const pos = c.score >= 0
            return (
              <div key={c.currency} className="rounded border border-bn-line/80 bg-bn-bg p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-bn-text">{c.currency}</span>
                  <span
                    className={cn(
                      "tnum font-semibold",
                      pos ? "text-bn-green" : "text-bn-red",
                    )}
                  >
                    {pos ? "+" : ""}
                    {c.score.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-bn-card2">
                  <div
                    className={cn("h-full", pos ? "bg-bn-green" : "bg-bn-red")}
                    style={{ width: `${Math.min(100, Math.max(12, Math.abs(c.score) * 100))}%` }}
                  />
                </div>
                <div className="mt-1 truncate text-[9.5px] text-bn-sub">{c.regime}</div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Main 2-Column Content: Economic Calendar | Bilingual Macro News Feed */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Economic Calendar */}
        <section className="rounded-md border border-bn-line bg-bn-card/45">
          <div className="flex items-center justify-between border-b border-bn-line px-3.5 py-2.5">
            <div className="flex items-center gap-2 font-semibold text-bn-text">
              <CalendarClock className="h-4 w-4 text-bn-yellow" />
              <span>Economic Calendar (Macro Catalysts)</span>
            </div>
            <div className="flex items-center gap-1 text-[10.5px]">
              {(["ALL", "HIGH", "MEDIUM"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setImpactFilter(f)}
                  className={cn(
                    "rounded px-2 py-0.5 font-semibold",
                    impactFilter === f
                      ? "bg-bn-yellow text-[#181a20]"
                      : "bg-bn-card2 text-bn-sub hover:text-bn-text",
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[11.5px] tnum">
              <thead>
                <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                  <th className="px-3 py-2 font-medium">Time</th>
                  <th className="px-2 py-2 font-medium">CCY</th>
                  <th className="px-2 py-2 font-medium">Impact</th>
                  <th className="px-2 py-2 font-medium">Event</th>
                  <th className="px-2 py-2 text-right font-medium">Actual / Fcst</th>
                </tr>
              </thead>
              <tbody>
                {filteredCal.map((ev) => (
                  <tr key={ev.id} className="border-b border-bn-line/40 hover:bg-bn-card/60">
                    <td className="px-3 py-2 text-bn-sub">{ev.time_utc}</td>
                    <td className="px-2 py-2 font-bold text-bn-text">{ev.currency}</td>
                    <td className="px-2 py-2">
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[9.5px] font-bold",
                          ev.impact === "HIGH"
                            ? "bg-bn-red/20 text-bn-red"
                            : "bg-bn-yellow/20 text-bn-yellow",
                        )}
                      >
                        {ev.impact}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-bn-text">
                      <div>{ev.title}</div>
                      {ev.spread_warning && (
                        <span className="text-[10px] font-semibold text-bn-yellow">
                          ⚠ Spread widening window ({ev.minutes_from_now}m)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span className="font-semibold text-bn-text">{ev.actual ?? "—"}</span>
                      <span className="text-bn-sub"> / {ev.forecast}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bilingual EN+ID Context Headlines */}
        <section className="rounded-md border border-bn-line bg-bn-card/45">
          <div className="flex items-center justify-between border-b border-bn-line px-3.5 py-2.5">
            <div className="flex items-center gap-2 font-semibold text-bn-text">
              <Newspaper className="h-4 w-4 text-bn-yellow" />
              <span>Classified Macro & Policy Feed (Phase 7 NLP)</span>
            </div>
            <span className="text-[10.5px] text-bn-sub">Available Lag Protected</span>
          </div>

          <div className="divide-y divide-bn-line/50">
            {(data?.headlines ?? []).map((h) => (
              <article key={h.id} className="p-3 hover:bg-bn-card/60">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-bn-yellow">{h.source}</span>
                    <span className="rounded bg-bn-card2 px-1.5 py-0.5 text-[9.5px] text-bn-text">
                      {h.category}
                    </span>
                    {h.is_policy_leader && (
                      <span className="rounded bg-bn-red/20 px-1.5 py-0.5 text-[9.5px] font-bold text-bn-red">
                        POLICY LEADER
                      </span>
                    )}
                  </div>
                  <div className="tnum flex items-center gap-2">
                    <span className="text-bn-sub">Rel {(h.reliability * 100).toFixed(0)}%</span>
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 font-semibold",
                        h.sentiment > 0.05
                          ? "bg-bn-green/15 text-bn-green"
                          : h.sentiment < -0.05
                            ? "bg-bn-red/15 text-bn-red"
                            : "bg-bn-card2 text-bn-sub",
                      )}
                    >
                      {h.sentiment >= 0 ? "+" : ""}
                      {h.sentiment.toFixed(2)}
                    </span>
                  </div>
                </div>
                <p className="mt-1.5 text-[12px] leading-snug text-bn-text">{h.title}</p>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  )
}
