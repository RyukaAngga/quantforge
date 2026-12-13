import * as React from "react"
import { ArrowUpRight, Crosshair, ShieldAlert, X } from "lucide-react"
import type {
  ForexSide,
  FxInstrumentMeta,
  FxOrder,
  FxPosition,
  OpenPositionLiveView,
  StrategyLabReport,
} from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

interface PositionsBottomDockProps {
  instruments: FxInstrumentMeta[]
  openPositions: OpenPositionLiveView[]
  pendingOrders: FxOrder[]
  recentClosed: FxPosition[]
  latestSignals: StrategyLabReport["latest_signals"]
  focusedPositionId: string | null
  onFocusPosition: (positionId: string, symbol: string) => void
  onSetBreakEven: (positionId: string) => Promise<void>
  onPartialClose: (positionId: string, closeLot: number) => Promise<void>
  onClosePosition: (positionId: string) => Promise<void>
  onCloseAll: () => Promise<void>
  onCancelPending: (orderId: string) => Promise<void>
  onLoadSignal: (side: ForexSide) => void
}

type DockTab = "open" | "pending" | "closed" | "signals"

export function PositionsBottomDock({
  instruments,
  openPositions,
  pendingOrders,
  recentClosed,
  latestSignals,
  focusedPositionId,
  onFocusPosition,
  onSetBreakEven,
  onPartialClose,
  onClosePosition,
  onCloseAll,
  onCancelPending,
  onLoadSignal,
}: PositionsBottomDockProps) {
  const [tab, setTab] = React.useState<DockTab>("open")
  const instMap = React.useMemo(
    () => new Map(instruments.map((i) => [i.symbol, i])),
    [instruments],
  )

  return (
    <section
      aria-label="Open Positions and Orders"
      className="flex h-full flex-col bg-[#131722] text-[11px]"
    >
      {/* Tab Strip */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.08] px-3 select-none">
        <div className="flex items-center gap-4 overflow-x-auto">
          {(
            [
              { id: "open", label: `Open Positions (${openPositions.length})` },
              { id: "pending", label: `Pending Orders (${pendingOrders.length})` },
              { id: "closed", label: `Recent Closed (${recentClosed.length})` },
              { id: "signals", label: `QuantForge Signals (${latestSignals.length})` },
            ] as { id: DockTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "relative h-9 shrink-0 text-[12px] font-semibold transition-colors",
                tab === t.id ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
              )}
            >
              {t.label}
              {tab === t.id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-bn-yellow" />
              )}
            </button>
          ))}
        </div>

        {tab === "open" && openPositions.length > 0 && (
          <button
            type="button"
            onClick={() => void onCloseAll()}
            className="inline-flex items-center gap-1 rounded border border-bn-red/50 bg-bn-red/10 px-2.5 py-1 text-[10.5px] font-semibold text-bn-red hover:bg-bn-red/20"
          >
            <ShieldAlert className="h-3 w-3" />
            <span>Close All</span>
          </button>
        )}
      </div>

      {/* Tab Content */}
      <div className="bn-scroll flex-1 overflow-x-auto overflow-y-auto">
        {tab === "open" &&
          (openPositions.length === 0 ? (
            <EmptyState text="Belum ada posisi terbuka. Gunakan Order Ticket di kanan atau One-Click Buy/Sell di atas chart." />
          ) : (
            <table className="w-full min-w-[740px] border-collapse text-left tnum">
              <thead>
                <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                  <th className="px-3 py-2 font-medium">Pair</th>
                  <th className="px-2 py-2 font-medium">Side</th>
                  <th className="px-2 py-2 text-right font-medium">Lot</th>
                  <th className="px-2 py-2 text-right font-medium">Entry</th>
                  <th className="px-2 py-2 text-right font-medium">Current</th>
                  <th className="px-2 py-2 text-right font-medium">TP / SL</th>
                  <th className="px-2 py-2 text-right font-medium">Swap</th>
                  <th className="px-2 py-2 text-right font-medium">Floating PnL</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {openPositions.map((p) => {
                  const inst = instMap.get(p.symbol)
                  const dec = inst?.price_precision ?? 5
                  const isFocused = focusedPositionId === p.position_id
                  const isPos = p.floating_pnl_usd >= 0
                  const halfLot = Number((p.lot_size / 2).toFixed(2))
                  const canPartial = halfLot >= (inst?.min_lot ?? 0.01) && p.lot_size - halfLot >= (inst?.min_lot ?? 0.01)

                  return (
                    <tr
                      key={p.position_id}
                      onClick={() => onFocusPosition(p.position_id, p.symbol)}
                      className={cn(
                        "cursor-pointer border-b border-bn-line/40 transition-colors",
                        isFocused ? "bg-bn-card" : "hover:bg-bn-card/50",
                      )}
                    >
                      <td className="px-3 py-2 font-semibold text-bn-text">
                        {inst?.display_name ?? p.symbol}
                      </td>
                      <td className="px-2 py-2">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-bold",
                            p.side === "BUY"
                              ? "bg-bn-green/15 text-bn-green"
                              : "bg-bn-red/15 text-bn-red",
                          )}
                        >
                          {p.side}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-bn-text">{p.lot_size.toFixed(2)}</td>
                      <td className="px-2 py-2 text-right font-mono text-bn-text">
                        {p.open_price.toFixed(dec)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-bn-text">
                        {p.mark_price.toFixed(dec)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-[10.5px]">
                        <span className="text-bn-green">
                          {p.tp_price !== null ? p.tp_price.toFixed(dec) : "—"}
                        </span>
                        <span className="mx-1 text-bn-sub">/</span>
                        <span className="text-bn-red">
                          {p.sl_price !== null ? p.sl_price.toFixed(dec) : "—"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-bn-sub">
                        {p.accrued_swap_usd >= 0 ? "+" : "-"}${Math.abs(p.accrued_swap_usd).toFixed(2)}
                      </td>
                      <td
                        className={cn(
                          "px-2 py-2 text-right font-bold",
                          isPos ? "text-bn-green" : "text-bn-red",
                        )}
                      >
                        {isPos ? "+" : "-"}${Math.abs(p.floating_pnl_usd).toFixed(2)}{" "}
                        <span className="font-normal text-[10px]">
                          ({p.floating_pips >= 0 ? "+" : ""}
                          {p.floating_pips.toFixed(1)}p)
                        </span>
                      </td>
                      <td
                        className="px-3 py-2 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void onSetBreakEven(p.position_id)}
                            className="rounded bg-bn-card2 px-1.5 py-0.5 text-[10px] font-semibold text-bn-yellow hover:bg-bn-yellow hover:text-[#181a20]"
                            title="Pindah SL ke Break-Even (+ komisi)"
                          >
                            BEP
                          </button>
                          {canPartial && (
                            <button
                              type="button"
                              onClick={() => void onPartialClose(p.position_id, halfLot)}
                              className="rounded bg-bn-card2 px-1.5 py-0.5 text-[10px] font-semibold text-bn-text hover:bg-bn-card"
                              title={`Partial close ${halfLot.toFixed(2)} lot (50%)`}
                            >
                              ½
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onFocusPosition(p.position_id, p.symbol)}
                            className="rounded bg-bn-card2 p-1 text-bn-sub hover:text-bn-yellow"
                            title="Fokuskan di chart untuk drag TP/SL"
                          >
                            <Crosshair className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onClosePosition(p.position_id)}
                            className="rounded bg-bn-red/20 px-1.5 py-0.5 text-[10px] font-semibold text-bn-red hover:bg-bn-red hover:text-white"
                          >
                            Close
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}

        {tab === "pending" &&
          (pendingOrders.length === 0 ? (
            <EmptyState text="Tidak ada Pending Order (Buy/Sell Limit atau Buy/Sell Stop)." />
          ) : (
            <table className="w-full min-w-[680px] border-collapse text-left tnum">
              <thead>
                <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                  <th className="px-3 py-2 font-medium">Pair</th>
                  <th className="px-2 py-2 font-medium">Type</th>
                  <th className="px-2 py-2 text-right font-medium">Lot</th>
                  <th className="px-2 py-2 text-right font-medium">Trigger Price</th>
                  <th className="px-2 py-2 text-right font-medium">TP / SL</th>
                  <th className="px-2 py-2 text-right font-medium">Est. Margin</th>
                  <th className="px-3 py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {pendingOrders.map((o) => {
                  const inst = instMap.get(o.symbol)
                  const dec = inst?.price_precision ?? 5
                  return (
                    <tr key={o.order_id} className="border-b border-bn-line/40 hover:bg-bn-card/50">
                      <td className="px-3 py-2 font-semibold text-bn-text">
                        {inst?.display_name ?? o.symbol}
                      </td>
                      <td className="px-2 py-2 font-semibold text-bn-yellow">
                        {o.order_type.replace("_", " ")}
                      </td>
                      <td className="px-2 py-2 text-right">{o.lot_size.toFixed(2)}</td>
                      <td className="px-2 py-2 text-right font-mono">
                        {o.entry_price_quote.toFixed(dec)}
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-[10.5px]">
                        <span className="text-bn-green">
                          {o.tp_price !== null ? o.tp_price.toFixed(dec) : "—"}
                        </span>
                        <span className="mx-1 text-bn-sub">/</span>
                        <span className="text-bn-red">
                          {o.sl_price !== null ? o.sl_price.toFixed(dec) : "—"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">${o.required_margin_usd.toFixed(2)}</td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void onCancelPending(o.order_id)}
                          className="inline-flex items-center gap-1 rounded bg-bn-red/15 px-2 py-0.5 text-[10.5px] font-semibold text-bn-red hover:bg-bn-red hover:text-white"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ))}

        {tab === "closed" &&
          (recentClosed.length === 0 ? (
            <EmptyState text="Belum ada transaksi tertutup pada sesi demo ini." />
          ) : (
            <table className="w-full min-w-[720px] border-collapse text-left tnum">
              <thead>
                <tr className="border-b border-bn-line/70 text-[10.5px] text-bn-sub">
                  <th className="px-3 py-2 font-medium">Pair</th>
                  <th className="px-2 py-2 font-medium">Side</th>
                  <th className="px-2 py-2 text-right font-medium">Lot</th>
                  <th className="px-2 py-2 text-right font-medium">Open → Close</th>
                  <th className="px-2 py-2 font-medium">Reason</th>
                  <th className="px-2 py-2 text-right font-medium">Pips</th>
                  <th className="px-2 py-2 text-right font-medium">Comm + Swap</th>
                  <th className="px-3 py-2 text-right font-medium">Net PnL</th>
                </tr>
              </thead>
              <tbody>
                {recentClosed.map((c) => {
                  const inst = instMap.get(c.symbol)
                  const dec = inst?.price_precision ?? 5
                  const net = c.net_pnl_usd ?? 0
                  return (
                    <tr key={c.position_id} className="border-b border-bn-line/40 hover:bg-bn-card/50">
                      <td className="px-3 py-2 font-semibold text-bn-text">
                        {inst?.display_name ?? c.symbol}
                      </td>
                      <td className="px-2 py-2">
                        <span className={c.side === "BUY" ? "text-bn-green" : "text-bn-red"}>
                          {c.side}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">{c.lot_size.toFixed(2)}</td>
                      <td className="px-2 py-2 text-right font-mono">
                        {c.open_price.toFixed(dec)} → {c.close_price?.toFixed(dec) ?? "--"}
                      </td>
                      <td className="px-2 py-2">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                            c.close_reason === "TP_HIT"
                              ? "bg-bn-green/15 text-bn-green"
                              : c.close_reason === "SL_HIT" || c.close_reason === "STOP_OUT"
                                ? "bg-bn-red/15 text-bn-red"
                                : "bg-bn-card2 text-bn-sub",
                          )}
                        >
                          {c.close_reason ?? "CLOSED"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">
                        {(c.realized_pips ?? 0) >= 0 ? "+" : ""}
                        {(c.realized_pips ?? 0).toFixed(1)}p
                      </td>
                      <td className="px-2 py-2 text-right text-bn-sub">
                        -${c.commission_usd.toFixed(2)} / {c.accrued_swap_usd >= 0 ? "+" : "-"}$
                        {Math.abs(c.accrued_swap_usd).toFixed(2)}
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
          ))}

        {tab === "signals" &&
          (latestSignals.length === 0 ? (
            <EmptyState text="Memuat sinyal kausal terbaru dari 8 strategi Phase 6.5..." />
          ) : (
            <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
              {latestSignals.map((sig) => (
                <div
                  key={sig.strategy_id}
                  className="flex flex-col justify-between rounded border border-bn-line bg-bn-card/55 p-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-bn-text">
                        {sig.display_name}
                      </span>
                      <span
                        className={cn(
                          "rounded px-1.5 py-0.5 text-[10px] font-bold",
                          sig.action === "LONG"
                            ? "bg-bn-green/15 text-bn-green"
                            : sig.action === "SHORT"
                              ? "bg-bn-red/15 text-bn-red"
                              : "bg-bn-card2 text-bn-sub",
                        )}
                      >
                        {sig.action}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[10px] text-bn-sub">{sig.reason}</p>
                  </div>
                  {sig.action !== "ABSTAIN" && (
                    <button
                      type="button"
                      onClick={() => onLoadSignal(sig.action === "LONG" ? "BUY" : "SELL")}
                      className="mt-2 inline-flex items-center justify-center gap-1 rounded bg-bn-card2 py-1 text-[10.5px] font-semibold text-bn-yellow hover:bg-bn-yellow hover:text-[#181a20]"
                    >
                      <span>Load ke Ticket</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
      </div>
    </section>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="flex h-36 items-center justify-center px-4 text-center text-[11.5px] text-bn-sub">
      {text}
    </div>
  )
}
