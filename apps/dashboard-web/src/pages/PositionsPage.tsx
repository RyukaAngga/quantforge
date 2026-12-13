import * as React from "react"
import {
  AlertTriangle,
  ArrowRight,
  CandlestickChart,
  CheckSquare,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { Mt5OrderModal } from "@/components/forex/Mt5OrderModal"
import { navigate } from "@/App"
import type { OpenPositionLiveView } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

/**
 * Ultra-Clean Minimalist Positions & Bulk Operations Page (/positions)
 * Flat #131722 canvas separated solely by crisp hairline dividers (zero clunky card borders!).
 */
export default function PositionsPage() {
  const {
    session,
    activeSymbol,
    selectSymbol,
    placeOrder,
    modifyPositionTpSl,
    setBreakEven,
    partialClosePosition,
    closePosition,
    cancelPendingOrder,
    cancelAllPendingOrders,
    bulkOperatePositions,
  } = useFxTerminal()

  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  const [orderModalOpen, setOrderModalOpen] = React.useState(false)
  const [editingPos, setEditingPos] = React.useState<OpenPositionLiveView | null>(null)
  const [editSl, setEditSl] = React.useState("")
  const [editTp, setEditTp] = React.useState("")
  const [busyBulk, setBusyBulk] = React.useState(false)

  const acct = session?.account ?? null
  const openPositions = session?.open_positions ?? []
  const pendingOrders = session?.pending_orders ?? []
  const instruments = session?.instruments ?? []
  const quotes = session?.quotes ?? {}
  const instMap = React.useMemo(
    () => new Map(instruments.map((i) => [i.symbol, i])),
    [instruments],
  )
  const activeInstrument =
    instruments.find((i) => i.symbol === activeSymbol) ?? instruments[0] ?? null
  const activeQuote = activeInstrument ? quotes[activeInstrument.symbol] ?? null : null

  React.useEffect(() => {
    const valid = new Set(openPositions.map((p) => p.position_id))
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => valid.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [openPositions])

  const profitableCount = openPositions.filter((p) => p.floating_pnl_usd > 0).length
  const losingCount = openPositions.filter((p) => p.floating_pnl_usd < 0).length
  const totalFloating = acct?.floating_pnl_usd ?? 0
  const allSelected =
    openPositions.length > 0 && selectedIds.size === openPositions.length

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set())
    else setSelectedIds(new Set(openPositions.map((p) => p.position_id)))
  }

  const runBulk = async (
    action: "CLOSE_ALL" | "CLOSE_PROFITABLE" | "CLOSE_LOSING" | "SET_ALL_BEP" | "CLOSE_SELECTED",
    ids?: string[],
  ) => {
    setBusyBulk(true)
    try {
      await bulkOperatePositions(action, ids)
      if (action === "CLOSE_SELECTED" || action === "CLOSE_ALL") {
        setSelectedIds(new Set())
      }
    } finally {
      setBusyBulk(false)
    }
  }

  const openEditModal = (pos: OpenPositionLiveView) => {
    const prec = instMap.get(pos.symbol)?.price_precision ?? 5
    setEditingPos(pos)
    setEditSl(pos.sl_price !== null ? pos.sl_price.toFixed(prec) : "")
    setEditTp(pos.tp_price !== null ? pos.tp_price.toFixed(prec) : "")
  }

  const submitEditTpSl = async () => {
    if (!editingPos) return
    const slVal = editSl.trim() ? Number(editSl) : null
    const tpVal = editTp.trim() ? Number(editTp) : null
    await modifyPositionTpSl(editingPos.position_id, tpVal, slVal)
    setEditingPos(null)
  }

  return (
    <div className="flex flex-1 flex-col bg-[#131722] text-bn-text">
      {/* Top Hairline Header Band: Live Floating P/L + Clean Actions */}
      <div className="border-b border-white/[0.08] px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-[11px] font-medium tracking-wider text-bn-sub uppercase">
              Floating P/L · {acct?.label ?? "Demo Paper Account"} · 1:{acct?.leverage ?? 100}
            </div>
            <div
              className={cn(
                "tnum mt-0.5 font-mono text-[28px] leading-tight font-bold sm:text-[34px]",
                totalFloating > 0
                  ? "text-[#22ab94]"
                  : totalFloating < 0
                    ? "text-[#f23645]"
                    : "text-bn-text",
              )}
            >
              {totalFloating >= 0 ? "+" : "-"}$
              {Math.abs(totalFloating).toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{" "}
              <span className="text-[14px] font-medium text-bn-sub">USD</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/terminal")}
              className="inline-flex h-8 items-center gap-1.5 rounded px-3 text-[12px] font-medium text-bn-sub transition-colors hover:bg-white/[0.06] hover:text-bn-text"
            >
              <CandlestickChart className="h-4 w-4 text-bn-yellow" />
              <span>Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setOrderModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded bg-[#2962ff] px-3.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              <span>New Order</span>
            </button>
          </div>
        </div>
      </div>

      {/* Margin Call Alert Strip */}
      {acct?.margin_call_active && (
        <div className="border-b border-[#f23645]/30 bg-[#f23645]/10 px-4 py-2.5 text-[12px] text-[#ff6b77] sm:px-6">
          <div className="mx-auto flex max-w-[1360px] items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>MARGIN CALL:</strong> Margin Level{" "}
              <strong className="tnum">{acct.margin_level_pct?.toFixed(1)}%</strong> (batas Margin
              Call 100%, Stop-Out 50%).
            </span>
          </div>
        </div>
      )}

      {/* Main Hairline-Divided 2-Column Layout (Zero Heavy Box Borders!) */}
      <div className="mx-auto grid w-full max-w-[1360px] flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] lg:divide-x lg:divide-white/[0.08]">
        {/* LEFT COLUMN: Clean Hairline Account Summary + Flat Bulk Actions */}
        <aside className="flex flex-col divide-y divide-white/[0.08] px-4 py-4 sm:px-6 lg:px-5">
          {/* Account Metrics (Exact MT5 Clean Vertical Lines) */}
          <section className="pb-5">
            <h2 className="mb-3 text-[11px] font-semibold tracking-wider text-bn-sub uppercase">
              Account Summary
            </h2>
            <dl className="divide-y divide-white/[0.05] text-[12.5px] tnum">
              <SummaryRow
                label="Balance"
                value={`$${(acct?.balance_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Equity"
                value={`$${(acct?.equity_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
                tone={totalFloating >= 0 ? "green" : "red"}
              />
              <SummaryRow
                label="Margin"
                value={`$${(acct?.used_margin_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Free Margin"
                value={`$${(acct?.free_margin_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Margin Level"
                value={
                  acct?.margin_level_pct === null || acct?.margin_level_pct === undefined
                    ? "∞"
                    : `${acct.margin_level_pct.toFixed(2)}%`
                }
                tone={
                  acct?.margin_call_active
                    ? "red"
                    : acct?.margin_level_pct !== null &&
                        acct?.margin_level_pct !== undefined &&
                        acct.margin_level_pct < 200
                      ? "yellow"
                      : "green"
                }
              />
              <SummaryRow
                label="Accrued Swap"
                value={`${(acct?.accrued_swap_usd ?? 0) >= 0 ? "+" : "-"}$${Math.abs(
                  acct?.accrued_swap_usd ?? 0,
                ).toFixed(2)}`}
                tone={(acct?.accrued_swap_usd ?? 0) < 0 ? "red" : "muted"}
              />
            </dl>
          </section>

          {/* Flat Hairline Bulk Operations */}
          <section className="pt-5">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-[11px] font-semibold tracking-wider text-bn-sub uppercase">
                Bulk Operations
              </h2>
              <span className="text-[10.5px] text-bn-sub/70">1-Klik Masal</span>
            </div>

            {selectedIds.size > 0 && (
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-bn-yellow/30 pb-3">
                <span className="text-[11.5px] font-semibold text-bn-yellow">
                  {selectedIds.size} dipilih
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => void runBulk("SET_ALL_BEP", [...selectedIds])}
                    className="rounded bg-bn-yellow/15 px-2.5 py-1 text-[11px] font-semibold text-bn-yellow hover:bg-bn-yellow/25 disabled:opacity-40"
                  >
                    BEP
                  </button>
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => void runBulk("CLOSE_SELECTED", [...selectedIds])}
                    className="rounded bg-[#f23645] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40"
                  >
                    Close ({selectedIds.size})
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-white/[0.05] text-[12px]">
              <BulkActionRow
                label="Close All Positions"
                count={openPositions.length}
                tone="red"
                disabled={busyBulk || openPositions.length === 0}
                onClick={() => void runBulk("CLOSE_ALL")}
              />
              <BulkActionRow
                icon={<TrendingUp className="h-3.5 w-3.5 text-[#22ab94]" />}
                label="Close All Profitable"
                count={profitableCount}
                tone="green"
                disabled={busyBulk || profitableCount === 0}
                onClick={() => void runBulk("CLOSE_PROFITABLE")}
              />
              <BulkActionRow
                icon={<TrendingDown className="h-3.5 w-3.5 text-[#f23645]" />}
                label="Close All Losing"
                count={losingCount}
                disabled={busyBulk || losingCount === 0}
                onClick={() => void runBulk("CLOSE_LOSING")}
              />
              <BulkActionRow
                icon={<ShieldCheck className="h-3.5 w-3.5 text-bn-yellow" />}
                label="Set All Profitable → BEP"
                count={profitableCount}
                tone="yellow"
                disabled={busyBulk || profitableCount === 0}
                onClick={() => void runBulk("SET_ALL_BEP")}
              />
              <BulkActionRow
                icon={<XCircle className="h-3.5 w-3.5 text-bn-sub" />}
                label="Cancel All Pending"
                count={pendingOrders.length}
                disabled={busyBulk || pendingOrders.length === 0}
                onClick={() => void cancelAllPendingOrders()}
              />
            </div>
          </section>
        </aside>

        {/* RIGHT COLUMN: Hairline Open Positions + Pending Orders */}
        <div className="flex flex-col divide-y divide-white/[0.08]">
          {/* Open Positions Section */}
          <section className="px-4 py-4 sm:px-6">
            <div className="mb-2 flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <div className="flex items-center gap-2.5">
                {openPositions.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="text-bn-sub hover:text-bn-yellow"
                    title="Pilih semua posisi"
                  >
                    {allSelected ? (
                      <CheckSquare className="h-4 w-4 text-bn-yellow" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                )}
                <h2 className="text-[13px] font-bold tracking-wide text-bn-text uppercase">
                  Positions ({openPositions.length})
                </h2>
              </div>
              <span className="text-[11px] text-bn-sub">Live mark-to-market</span>
            </div>

            {openPositions.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-center">
                <p className="text-[13px] font-semibold text-bn-text">
                  Belum ada posisi terbuka
                </p>
                <p className="max-w-sm text-[12px] text-bn-sub">
                  Tekan <strong>+ New Order</strong> di atas atau buka <strong>Chart</strong> untuk
                  entry posisi paper secara langsung.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {openPositions.map((pos) => {
                  const inst = instMap.get(pos.symbol)
                  const prec = inst?.price_precision ?? 5
                  const checked = selectedIds.has(pos.position_id)
                  const isProfit = pos.floating_pnl_usd >= 0
                  const halfLot = Number((pos.lot_size / 2).toFixed(2))
                  const canPartial = halfLot >= (inst?.min_lot ?? 0.01)

                  return (
                    <div
                      key={pos.position_id}
                      className={cn(
                        "flex flex-col gap-2.5 py-3 transition-colors hover:bg-white/[0.025] sm:flex-row sm:items-center sm:justify-between",
                        checked && "bg-bn-yellow/[0.04]",
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => toggleSelect(pos.position_id)}
                          className="mt-1 text-bn-sub hover:text-bn-yellow"
                          aria-label={`Pilih posisi ${pos.symbol}`}
                        >
                          {checked ? (
                            <CheckSquare className="h-4 w-4 text-bn-yellow" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>

                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14px] font-bold text-bn-text">{pos.symbol}</span>
                            <span
                              className={cn(
                                "text-[11.5px] font-bold lowercase",
                                pos.side === "BUY" ? "text-[#5b9aff]" : "text-[#ff6b77]",
                              )}
                            >
                              {pos.side} {pos.lot_size.toFixed(2)}
                            </span>
                            {pos.accrued_swap_usd !== 0 && (
                              <span className="tnum text-[10.5px] text-bn-sub">
                                swap {pos.accrued_swap_usd >= 0 ? "+" : "-"}$
                                {Math.abs(pos.accrued_swap_usd).toFixed(2)}
                              </span>
                            )}
                          </div>

                          <div className="tnum mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-bn-sub">
                            <span>{pos.open_price.toFixed(prec)}</span>
                            <ArrowRight className="h-3 w-3 opacity-50" />
                            <span className="text-bn-text">{pos.mark_price.toFixed(prec)}</span>
                          </div>

                          <div className="tnum mt-0.5 flex flex-wrap items-center gap-3 font-mono text-[10.5px]">
                            <span className="text-[#f87171]/85">
                              SL {pos.sl_price !== null ? pos.sl_price.toFixed(prec) : "—"}
                            </span>
                            <span className="text-[#22ab94]/85">
                              TP {pos.tp_price !== null ? pos.tp_price.toFixed(prec) : "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end sm:gap-1.5">
                        <div className="text-left sm:text-right tnum">
                          <div
                            className={cn(
                              "font-mono text-[16px] leading-none font-bold",
                              isProfit ? "text-[#22ab94]" : "text-[#f23645]",
                            )}
                          >
                            {isProfit ? "+" : "-"}${Math.abs(pos.floating_pnl_usd).toFixed(2)}
                          </div>
                          <div
                            className={cn(
                              "mt-0.5 font-mono text-[10.5px]",
                              isProfit ? "text-[#22ab94]/75" : "text-[#f23645]/75",
                            )}
                          >
                            {pos.floating_pips >= 0 ? "+" : ""}
                            {pos.floating_pips.toFixed(1)} pips
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => openEditModal(pos)}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-bn-sub hover:bg-white/[0.06] hover:text-bn-text"
                            title="Ubah Stop Loss / Take Profit"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            SL/TP
                          </button>
                          <button
                            type="button"
                            onClick={() => void setBreakEven(pos.position_id)}
                            className="rounded px-2 py-1 font-semibold text-bn-yellow hover:bg-bn-yellow/15"
                            title="Pindahkan SL ke Break-Even"
                          >
                            BEP
                          </button>
                          {canPartial && (
                            <button
                              type="button"
                              onClick={() => void partialClosePosition(pos.position_id, halfLot)}
                              className="rounded px-2 py-1 text-bn-sub hover:bg-white/[0.06] hover:text-bn-text"
                              title={`Tutup separuh (${halfLot.toFixed(2)} lot)`}
                            >
                              ½
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              selectSymbol(pos.symbol)
                              navigate("/terminal")
                            }}
                            className="rounded px-2 py-1 text-bn-sub hover:bg-white/[0.06] hover:text-bn-text"
                          >
                            Chart
                          </button>
                          <button
                            type="button"
                            onClick={() => void closePosition(pos.position_id)}
                            className="rounded bg-[#f23645]/20 px-2.5 py-1 font-semibold text-[#ff6b77] hover:bg-[#f23645] hover:text-white"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Pending Orders Section */}
          <section className="px-4 py-4 sm:px-6">
            <div className="mb-2 flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <h2 className="text-[13px] font-bold tracking-wide text-bn-text uppercase">
                Orders ({pendingOrders.length})
              </h2>
              {pendingOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => void cancelAllPendingOrders()}
                  className="text-[11.5px] font-medium text-[#ff6b77] hover:underline"
                >
                  Cancel All
                </button>
              )}
            </div>

            {pendingOrders.length === 0 ? (
              <div className="py-6 text-[12px] text-bn-sub">
                Tidak ada pending order aktif (Limit / Stop).
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {pendingOrders.map((ord) => {
                  const prec = instMap.get(ord.symbol)?.price_precision ?? 5
                  return (
                    <div
                      key={ord.order_id}
                      className="flex items-center justify-between gap-3 py-3 hover:bg-white/[0.025]"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-bold text-bn-text">{ord.symbol}</span>
                          <span
                            className={cn(
                              "text-[11px] font-semibold lowercase",
                              ord.side === "BUY" ? "text-[#5b9aff]" : "text-[#ff6b77]",
                            )}
                          >
                            {ord.order_type.replace("_", " ")}
                          </span>
                        </div>
                        <div className="tnum mt-0.5 font-mono text-[12px] text-bn-sub">
                          {ord.lot_size.toFixed(2)} lot at{" "}
                          <span className="text-bn-text">{ord.entry_price_quote.toFixed(prec)}</span>
                          {ord.sl_price !== null && (
                            <span className="ml-3 text-[#f87171]/85">SL {ord.sl_price.toFixed(prec)}</span>
                          )}
                          {ord.tp_price !== null && (
                            <span className="ml-2 text-[#22ab94]/85">TP {ord.tp_price.toFixed(prec)}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-[#5b9aff]">placed</span>
                        <button
                          type="button"
                          onClick={() => void cancelPendingOrder(ord.order_id)}
                          className="rounded px-2.5 py-1 text-[11px] font-medium text-[#ff6b77] hover:bg-[#f23645]/20"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Inline SL / TP Modify Modal */}
      {editingPos && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
          onClick={() => setEditingPos(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg border border-white/10 bg-[#14161b] p-5 text-bn-text shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3">
              <div>
                <h3 className="text-[14px] font-bold">
                  Modify SL / TP — {editingPos.symbol} ({editingPos.side} {editingPos.lot_size})
                </h3>
                <p className="tnum font-mono text-[11px] text-bn-sub">
                  Entry {editingPos.open_price.toFixed(instMap.get(editingPos.symbol)?.price_precision ?? 5)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPos(null)}
                className="rounded p-1 text-bn-sub hover:text-bn-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-[12.5px]">
              <label className="block">
                <span className="mb-1 block font-semibold text-[#f87171]">Stop Loss Price</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editSl}
                  onChange={(e) => setEditSl(e.target.value)}
                  placeholder="Kosongkan untuk menghapus SL"
                  className="tnum w-full border-b border-white/15 bg-transparent px-1 py-2 font-mono text-bn-text focus:border-[#f23645] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="mb-1 block font-semibold text-[#22ab94]">Take Profit Price</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editTp}
                  onChange={(e) => setEditTp(e.target.value)}
                  placeholder="Kosongkan untuk menghapus TP"
                  className="tnum w-full border-b border-white/15 bg-transparent px-1 py-2 font-mono text-bn-text focus:border-[#089981] focus:outline-none"
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPos(null)}
                className="rounded px-3.5 py-1.5 text-[12px] font-medium text-bn-sub hover:bg-white/[0.06] hover:text-bn-text"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void submitEditTpSl()}
                className="rounded bg-bn-yellow px-4 py-1.5 text-[12px] font-bold text-[#181a20] hover:opacity-90"
              >
                Simpan SL/TP
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean MT5 New Order Modal */}
      <Mt5OrderModal
        open={orderModalOpen}
        onClose={() => setOrderModalOpen(false)}
        instrument={activeInstrument}
        quote={activeQuote}
        account={acct}
        shockGuard={session?.shock_guard ?? null}
        onSubmitOrder={placeOrder}
      />
    </div>
  )
}

function SummaryRow({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: string
  tone?: "default" | "green" | "red" | "yellow" | "muted"
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <dt className="text-bn-sub">{label}</dt>
      <dd
        className={cn(
          "font-mono font-semibold",
          tone === "green"
            ? "text-[#22ab94]"
            : tone === "red"
              ? "text-[#f23645]"
              : tone === "yellow"
                ? "text-bn-yellow"
                : tone === "muted"
                  ? "text-bn-sub"
                  : "text-bn-text",
        )}
      >
        {value}
      </dd>
    </div>
  )
}

function BulkActionRow({
  icon,
  label,
  count,
  tone = "default",
  disabled,
  onClick,
}: {
  icon?: React.ReactNode
  label: string
  count: number
  tone?: "default" | "red" | "green" | "yellow"
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center justify-between py-2.5 text-left font-medium transition-colors hover:bg-white/[0.03] disabled:opacity-35",
        tone === "red"
          ? "text-[#ff6b77]"
          : tone === "green"
            ? "text-[#22ab94]"
            : tone === "yellow"
              ? "text-bn-yellow"
              : "text-bn-text",
      )}
    >
      <span className="inline-flex items-center gap-2">
        {icon}
        <span>{label}</span>
      </span>
      <span className="tnum font-mono text-[11px] text-bn-sub">{count}</span>
    </button>
  )
}
