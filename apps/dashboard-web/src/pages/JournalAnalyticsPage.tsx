import * as React from "react"
import { BookOpen, RefreshCw, Save } from "lucide-react"
import { fxApi } from "@/lib/fxApiClient"
import { useFxTerminal } from "@/context/FxTerminalContext"
import type { JournalResponse } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

export default function JournalAnalyticsPage() {
  const { notify } = useFxTerminal()
  const [data, setData] = React.useState<JournalResponse | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)

  const [setupTag, setSetupTag] = React.useState("MANUAL_FX")
  const [emotionTag, setEmotionTag] = React.useState("DISCIPLINED")
  const [aligned, setAligned] = React.useState(false)
  const [notesText, setNotesText] = React.useState("")

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await fxApi.getJournal()
      setData(res)
      if (!selectedId && res.entries[0]) {
        const first = res.entries[0]
        setSelectedId(first.position.position_id)
        setSetupTag(first.note?.setup_tag ?? "MANUAL_FX")
        setEmotionTag(first.note?.emotion_tag ?? "DISCIPLINED")
        setAligned(Boolean(first.note?.aligned_with_quantforge_signal))
        setNotesText(first.note?.notes_text ?? "")
      }
    } finally {
      setLoading(false)
    }
  }, [selectedId])

  React.useEffect(() => {
    void load()
  }, [])

  const selectEntry = (entry: JournalResponse["entries"][number]) => {
    setSelectedId(entry.position.position_id)
    setSetupTag(entry.note?.setup_tag ?? "MANUAL_FX")
    setEmotionTag(entry.note?.emotion_tag ?? "DISCIPLINED")
    setAligned(Boolean(entry.note?.aligned_with_quantforge_signal))
    setNotesText(entry.note?.notes_text ?? "")
  }

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedId) return
    await fxApi.saveJournalNote(selectedId, {
      setup_tag: setupTag,
      emotion_tag: emotionTag,
      aligned_with_quantforge_signal: aligned,
      notes_text: notesText,
    })
    notify("ok", "Catatan jurnal tersimpan permanen ke SQLite lokal.")
    await load()
  }

  const s = data?.summary

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 p-4 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bn-line pb-3">
        <div>
          <h1 className="text-[16px] font-bold text-bn-text">
            Trade History, Analytics & Trading Journal
          </h1>
          <p className="text-[11.5px] text-bn-sub">
            Evaluasi performa akun demo berdasarkan Pair, Sesi Forex (Tokyo / London / NY / Overlap), & catatan setup trader
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-8 items-center gap-1.5 rounded border border-bn-line bg-bn-card px-3 text-[11.5px] font-medium text-bn-text hover:bg-bn-card2"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCard
          label="Net PnL (USD)"
          value={s ? `${s.net_pnl_usd >= 0 ? "+" : "-"}$${Math.abs(s.net_pnl_usd).toFixed(2)}` : "$0.00"}
          tone={s && s.net_pnl_usd >= 0 ? "green" : "red"}
        />
        <KpiCard
          label="Total Realized Pips"
          value={s ? `${s.total_pips >= 0 ? "+" : ""}${s.total_pips.toFixed(1)}p` : "0.0p"}
          tone={s && s.total_pips >= 0 ? "green" : "red"}
        />
        <KpiCard
          label="Win Rate"
          value={s ? `${s.win_rate_pct.toFixed(1)}%` : "0.0%"}
          sub={s ? `${s.wins}W / ${s.losses}L` : ""}
        />
        <KpiCard
          label="Profit Factor (Net)"
          value={s?.profit_factor_net !== null && s?.profit_factor_net !== undefined ? s.profit_factor_net.toFixed(2) : "—"}
        />
        <KpiCard
          label="Max Drawdown"
          value={s ? `-${s.max_drawdown_pct.toFixed(2)}%` : "0.00%"}
          tone="red"
        />
        <KpiCard
          label="Comm + Swap Drag"
          value={s ? `-$${s.total_commission_usd.toFixed(2)} / ${s.total_swap_usd >= 0 ? "+" : "-"}$${Math.abs(s.total_swap_usd).toFixed(2)}` : "$0.00"}
        />
      </div>

      {/* Equity Curve + Session / Pair Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-md border border-bn-line bg-bn-card/45 p-3 lg:col-span-2">
          <div className="mb-2 text-[12px] font-semibold text-bn-text">Paper Account Equity Curve (USD)</div>
          <EquityCurveChart points={data?.equity_curve ?? [{ label: "Start", equity: 10000 }]} />
        </section>

        <section className="flex flex-col gap-3 rounded-md border border-bn-line bg-bn-card/45 p-3">
          <div>
            <div className="mb-1.5 text-[11.5px] font-semibold text-bn-text">Performance by Forex Session</div>
            {(data?.by_session ?? []).length === 0 ? (
              <p className="text-[11px] text-bn-sub">Belum ada trade tertutup.</p>
            ) : (
              <div className="space-y-1 tnum text-[11px]">
                {(data?.by_session ?? []).map((row) => (
                  <div key={row.session} className="flex items-center justify-between rounded bg-bn-bg px-2.5 py-1.5">
                    <span className="font-medium text-bn-text">{row.session}</span>
                    <span className="text-bn-sub">{row.trades} trd</span>
                    <span className={row.net_pnl >= 0 ? "font-bold text-bn-green" : "font-bold text-bn-red"}>
                      {row.net_pnl >= 0 ? "+" : "-"}${Math.abs(row.net_pnl).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-bn-line pt-2.5">
            <div className="mb-1.5 text-[11.5px] font-semibold text-bn-text">Performance by Pair</div>
            {(data?.by_pair ?? []).length === 0 ? (
              <p className="text-[11px] text-bn-sub">Belum ada data per pair.</p>
            ) : (
              <div className="space-y-1 tnum text-[11px]">
                {(data?.by_pair ?? []).map((row) => (
                  <div key={row.symbol} className="flex items-center justify-between rounded bg-bn-bg px-2.5 py-1.5">
                    <span className="font-semibold text-bn-text">{row.symbol}</span>
                    <span className="text-bn-sub">{row.pips >= 0 ? "+" : ""}{row.pips.toFixed(1)}p</span>
                    <span className={row.net_pnl >= 0 ? "font-bold text-bn-green" : "font-bold text-bn-red"}>
                      {row.net_pnl >= 0 ? "+" : "-"}${Math.abs(row.net_pnl).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Closed Trades Ledger + Journal Note Editor */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-md border border-bn-line bg-bn-card/45">
          <div className="flex items-center gap-2 border-b border-bn-line px-3.5 py-2.5 font-semibold text-bn-text">
            <BookOpen className="h-4 w-4 text-bn-yellow" />
            <span>Closed Paper Trades ({data?.entries.length ?? 0})</span>
          </div>
          <div className="overflow-x-auto">
            {(data?.entries ?? []).length === 0 ? (
              <div className="p-8 text-center text-bn-sub">
                Tutup minimal 1 posisi di halaman Terminal untuk mulai mengisi Jurnal Trading Anda.
              </div>
            ) : (
              <table className="w-full min-w-[640px] border-collapse text-left text-[11.5px] tnum">
                <thead>
                  <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                    <th className="px-3 py-2 font-medium">Pair</th>
                    <th className="px-2 py-2 font-medium">Side / Lot</th>
                    <th className="px-2 py-2 font-medium">Reason</th>
                    <th className="px-2 py-2 font-medium">Setup Tag</th>
                    <th className="px-2 py-2 text-right font-medium">Pips</th>
                    <th className="px-3 py-2 text-right font-medium">Net PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.entries ?? []).map((entry) => {
                    const p = entry.position
                    const net = p.net_pnl_usd ?? 0
                    const isSel = selectedId === p.position_id
                    return (
                      <tr
                        key={p.position_id}
                        onClick={() => selectEntry(entry)}
                        className={cn(
                          "cursor-pointer border-b border-bn-line/40",
                          isSel ? "bg-bn-card" : "hover:bg-bn-card/60",
                        )}
                      >
                        <td className="px-3 py-2 font-semibold text-bn-text">{p.symbol}</td>
                        <td className="px-2 py-2">
                          <span className={p.side === "BUY" ? "text-bn-green" : "text-bn-red"}>
                            {p.side}
                          </span>{" "}
                          {p.lot_size.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-bn-sub">{p.close_reason}</td>
                        <td className="px-2 py-2 text-bn-yellow">{entry.note?.setup_tag ?? "—"}</td>
                        <td className="px-2 py-2 text-right">
                          {(p.realized_pips ?? 0) >= 0 ? "+" : ""}
                          {(p.realized_pips ?? 0).toFixed(1)}p
                        </td>
                        <td
                          className={cn(
                            "px-3 py-2 text-right font-bold",
                            net >= 0 ? "text-bn-green" : "text-bn-red",
                          )}
                        >
                          {net >= 0 ? "+" : "-"}${Math.abs(net).toFixed(2)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Journal Note Form */}
        <form
          onSubmit={handleSaveNote}
          className="flex flex-col gap-3 rounded-md border border-bn-line bg-bn-card/45 p-3.5"
        >
          <div className="font-semibold text-bn-text">Catatan Evaluasi Posisi</div>
          {!selectedId ? (
            <p className="text-[11px] text-bn-sub">Pilih salah satu transaksi tertutup di sebelah kiri untuk mencatat evaluasi setup & psikologi trading.</p>
          ) : (
            <>
              <label className="space-y-1">
                <span className="text-[10.5px] text-bn-sub">Setup Tag</span>
                <select
                  value={setupTag}
                  onChange={(e) => setSetupTag(e.target.value)}
                  className="h-8 w-full rounded bg-bn-card2 px-2.5 text-[11.5px] text-bn-text outline-none"
                >
                  <option value="MANUAL_FX">MANUAL_FX</option>
                  <option value="LONDON_BREAKOUT">LONDON_BREAKOUT</option>
                  <option value="VWAP_PULLBACK">VWAP_PULLBACK</option>
                  <option value="ICHIMOKU_TREND">ICHIMOKU_TREND</option>
                  <option value="LIQUIDITY_SWEEP">LIQUIDITY_SWEEP</option>
                  <option value="QUANTFORGE_SIGNAL">QUANTFORGE_SIGNAL</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[10.5px] text-bn-sub">Emotion / Discipline Tag</span>
                <select
                  value={emotionTag}
                  onChange={(e) => setEmotionTag(e.target.value)}
                  className="h-8 w-full rounded bg-bn-card2 px-2.5 text-[11.5px] text-bn-text outline-none"
                >
                  <option value="DISCIPLINED">DISCIPLINED</option>
                  <option value="CALM">CALM</option>
                  <option value="FOMO">FOMO</option>
                  <option value="HESITANT">HESITANT</option>
                  <option value="REVENGE_RISK">REVENGE_RISK</option>
                </select>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-bn-text">
                <input
                  type="checkbox"
                  checked={aligned}
                  onChange={(e) => setAligned(e.target.checked)}
                  className="accent-bn-yellow"
                />
                <span>Selaras dengan Sinyal QuantForge</span>
              </label>

              <label className="space-y-1">
                <span className="text-[10.5px] text-bn-sub">Catatan Entry / Exit</span>
                <textarea
                  rows={4}
                  value={notesText}
                  onChange={(e) => setNotesText(e.target.value)}
                  placeholder="Catat alasan entry, kondisi spread/sesi, dan pelajaran untuk trade berikutnya..."
                  className="w-full rounded bg-bn-card2 p-2.5 text-[11.5px] text-bn-text placeholder:text-bn-sub focus:outline-none focus:ring-1 focus:ring-bn-yellow/70"
                />
              </label>

              <button
                type="submit"
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-bn-yellow font-bold text-[#181a20] hover:opacity-90"
              >
                <Save className="h-3.5 w-3.5" />
                <span>Simpan Catatan ke SQLite</span>
              </button>
            </>
          )}
        </form>
      </div>
    </main>
  )
}

function KpiCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: "green" | "red"
}) {
  return (
    <div className="rounded-md border border-bn-line bg-bn-card/55 p-3">
      <div className="text-[10.5px] text-bn-sub">{label}</div>
      <div
        className={cn(
          "tnum mt-1 text-[15px] font-bold",
          tone === "green" ? "text-bn-green" : tone === "red" ? "text-bn-red" : "text-bn-text",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[10px] text-bn-sub">{sub}</div>}
    </div>
  )
}

function EquityCurveChart({ points }: { points: Array<{ label: string; equity: number }> }) {
  const vals = points.map((p) => p.equity)
  const minV = Math.min(...vals) * 0.998
  const maxV = Math.max(...vals) * 1.002
  const span = Math.max(maxV - minV, 1)

  const toX = (i: number) => 56 + (i / Math.max(points.length - 1, 1)) * 580
  const toY = (v: number) => 16 + ((maxV - v) / span) * 136
  const poly = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.equity).toFixed(1)}`).join(" ")

  return (
    <svg viewBox="0 0 660 175" className="h-[175px] w-full">
      <line x1="56" y1="16" x2="640" y2="16" stroke="#2b3139" strokeDasharray="2 3" />
      <line x1="56" y1="84" x2="640" y2="84" stroke="#2b3139" strokeDasharray="2 3" />
      <line x1="56" y1="152" x2="640" y2="152" stroke="#2b3139" />
      <text x="50" y="20" textAnchor="end" className="tnum fill-bn-sub text-[9.5px]">
        ${maxV.toFixed(0)}
      </text>
      <text x="50" y="155" textAnchor="end" className="tnum fill-bn-sub text-[9.5px]">
        ${minV.toFixed(0)}
      </text>
      {points.length > 1 ? (
        <polyline fill="none" stroke="#0ecb81" strokeWidth="2" points={poly} />
      ) : (
        <line x1="56" y1="84" x2="640" y2="84" stroke="#fcd535" strokeWidth="1.5" />
      )}
    </svg>
  )
}
