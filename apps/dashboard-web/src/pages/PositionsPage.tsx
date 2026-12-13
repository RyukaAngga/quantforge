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
 * Dedicated spacious Positions & Bulk Operations Page (/positions)
 * Modeled directly on Reference Image 4 (MT5 Trade tab) + Pro Bulk Operations bar:
 * - Giant Live Floating PnL header & clean MT5 vertical account telemetry (Balance, Equity, Margin, Free Margin, Margin Level %)
 * - Dedicated Bulk Operations toolbar (Close All, Close Profitable, Close Losing, Set All BEP, Cancel All Pending, + multi-select checkboxes)
 * - Spacious Open Positions rows with live Entry -> Current, SL/TP inline edit modal, BEP, 1/2 Partial Close, Jump to Chart, Close
 * - Pending Orders section with instant Cancel
 * - "+ New Order" opens the clean MT5 Order Modal (Reference Image 3)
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

  // Prune stale selected IDs whenever openPositions changes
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
    <div className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-5 px-4 py-5 lg:px-6">
      {/* Top MT5-Style Portfolio Header: Giant Live Floating PnL + "+ New Order" */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-bn-line bg-[#14161b] px-5 py-4">
        <div>
          <div className="text-[11px] font-semibold tracking-wider text-bn-sub uppercase">
            Live Floating P/L — {acct?.label ?? "Demo Paper Account"}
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
            <span className="text-[15px] font-semibold opacity-75">USD</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate("/terminal")}
            className="inline-flex h-9 items-center gap-1.5 rounded border border-bn-line bg-bn-card px-3.5 text-[12px] font-semibold text-bn-text hover:bg-bn-card2"
          >
            <CandlestickChart className="h-4 w-4 text-bn-yellow" />
            <span>Kembali ke Chart</span>
          </button>
          <button
            type="button"
            onClick={() => setOrderModalOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded bg-[#2962ff] px-4 text-[12.5px] font-bold text-white shadow-md hover:opacity-95"
          >
            <Plus className="h-4 w-4" />
            <span>New Order</span>
          </button>
        </div>
      </div>

      {/* Margin Call Alert Banner if triggered */}
      {acct?.margin_call_active && (
        <div className="flex items-center gap-2.5 rounded-lg border border-bn-red/60 bg-bn-red/10 px-4 py-3 text-[12.5px] text-bn-red">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <strong>MARGIN CALL WARNING:</strong> Margin Level saat ini{" "}
            <strong className="tnum">{acct.margin_level_pct?.toFixed(1)}%</strong> (batas Margin
            Call 100%, Stop-Out 50%). Tutup sebagian posisi atau kurangi risiko segera.
          </span>
        </div>
      )}

      {/* Main 2-Column Spacious Grid: Left Account Summary + Bulk Controls, Right Positions & Pending Orders */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* LEFT: Clean MT5 Account Telemetry Card (Image 4 style) + Bulk Operations */}
        <aside className="flex flex-col gap-4">
          <section className="rounded-lg border border-bn-line bg-[#14161b] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-bn-line pb-2.5">
              <h2 className="text-[13px] font-bold text-bn-text">Account Summary</h2>
              <span className="rounded bg-bn-card px-2 py-0.5 font-mono text-[10.5px] font-semibold text-bn-yellow">
                1:{acct?.leverage ?? 100}
              </span>
            </div>

            <dl className="space-y-2.5 text-[13px] tnum">
              <SummaryRow
                label="Balance:"
                value={`$${(acct?.balance_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Equity:"
                value={`$${(acct?.equity_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
                tone={totalFloating >= 0 ? "green" : "red"}
              />
              <SummaryRow
                label="Margin:"
                value={`$${(acct?.used_margin_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Free Margin:"
                value={`$${(acct?.free_margin_usd ?? 0).toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <SummaryRow
                label="Margin Level (%):"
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
              <div className="my-1 border-t border-bn-line/60 pt-2">
                <SummaryRow
                  label="Accrued Swap:"
                  value={`${(acct?.accrued_swap_usd ?? 0) >= 0 ? "+" : "-"}$${Math.abs(
                    acct?.accrued_swap_usd ?? 0,
                  ).toFixed(2)}`}
                  tone={(acct?.accrued_swap_usd ?? 0) < 0 ? "red" : "muted"}
                />
                <SummaryRow
                  label="Open / Pending:"
                  value={`${openPositions.length} open · ${pendingOrders.length} pending`}
                  tone="muted"
                />
              </div>
            </dl>
          </section>

          {/* Dedicated Bulk Operations Panel */}
          <section className="rounded-lg border border-bn-line bg-[#14161b] p-4">
            <div className="mb-3 flex items-center justify-between border-b border-bn-line pb-2.5">
              <h2 className="text-[13px] font-bold text-bn-text">Bulk Operations</h2>
              <span className="text-[10.5px] text-bn-sub">1-Klik Masal</span>
            </div>

            <div className="grid grid-cols-1 gap-2 text-[12px]">
              {selectedIds.size > 0 && (
                <div className="mb-1 space-y-1.5 rounded border border-bn-yellow/40 bg-bn-yellow/10 p-2.5">
                  <div className="text-[11px] font-semibold text-bn-yellow">
                    {selectedIds.size} posisi dipilih:
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={busyBulk}
                      onClick={() => void runBulk("CLOSE_SELECTED", [...selectedIds])}
                      className="rounded bg-[#f23645] px-2.5 py-1.5 text-[11.5px] font-bold text-white hover:opacity-90 disabled:opacity-45"
                    >
                      Close Selected ({selectedIds.size})
                    </button>
                    <button
                      type="button"
                      disabled={busyBulk}
                      onClick={() => void runBulk("SET_ALL_BEP", [...selectedIds])}
                      className="rounded border border-bn-yellow/60 bg-bn-card px-2.5 py-1.5 text-[11.5px] font-bold text-bn-yellow hover:bg-bn-card2 disabled:opacity-45"
                    >
                      Set BEP ({selectedIds.size})
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={busyBulk || openPositions.length === 0}
                onClick={() => void runBulk("CLOSE_ALL")}
                className="flex items-center justify-between rounded border border-[#f23645]/50 bg-[#f23645]/12 px-3 py-2 font-semibold text-[#f87171] hover:bg-[#f23645]/20 disabled:opacity-40"
              >
                <span>Close All Positions</span>
                <span className="tnum rounded bg-[#f23645]/20 px-1.5 py-0.5 text-[10.5px]">
                  {openPositions.length}
                </span>
              </button>

              <button
                type="button"
                disabled={busyBulk || profitableCount === 0}
                onClick={() => void runBulk("CLOSE_PROFITABLE")}
                className="flex items-center justify-between rounded border border-[#089981]/50 bg-[#089981]/12 px-3 py-2 font-semibold text-[#22ab94] hover:bg-[#089981]/20 disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Close All Profitable
                </span>
                <span className="tnum rounded bg-[#089981]/20 px-1.5 py-0.5 text-[10.5px]">
                  {profitableCount}
                </span>
              </button>

              <button
                type="button"
                disabled={busyBulk || losingCount === 0}
                onClick={() => void runBulk("CLOSE_LOSING")}
                className="flex items-center justify-between rounded border border-bn-line bg-bn-card px-3 py-2 font-semibold text-bn-text hover:bg-bn-card2 disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-1.5">
                  <TrendingDown className="h-3.5 w-3.5 text-[#f23645]" />
                  Close All Losing
                </span>
                <span className="tnum rounded bg-bn-bg px-1.5 py-0.5 text-[10.5px] text-bn-sub">
                  {losingCount}
                </span>
              </button>

              <button
                type="button"
                disabled={busyBulk || profitableCount === 0}
                onClick={() => void runBulk("SET_ALL_BEP")}
                className="flex items-center justify-between rounded border border-bn-yellow/40 bg-bn-yellow/10 px-3 py-2 font-semibold text-bn-yellow hover:bg-bn-yellow/15 disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Set All Profitable → BEP
                </span>
                <span className="tnum rounded bg-bn-yellow/20 px-1.5 py-0.5 text-[10.5px]">
                  {profitableCount}
                </span>
              </button>

              <button
                type="button"
                disabled={busyBulk || pendingOrders.length === 0}
                onClick={() => void cancelAllPendingOrders()}
                className="flex items-center justify-between rounded border border-bn-line bg-bn-card px-3 py-2 font-semibold text-bn-sub hover:bg-bn-card2 hover:text-bn-text disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-1.5">
                  <XCircle className="h-3.5 w-3.5" />
                  Cancel All Pending Orders
                </span>
                <span className="tnum rounded bg-bn-bg px-1.5 py-0.5 text-[10.5px]">
                  {pendingOrders.length}
                </span>
              </button>
            </div>
          </section>
        </aside>

        {/* RIGHT: Spacious Open Positions + Pending Orders (Image 4 list layout) */}
        <div className="flex flex-col gap-5">
          {/* Open Positions Card */}
          <section className="overflow-hidden rounded-lg border border-bn-line bg-[#14161b]">
            <div className="flex items-center justify-between border-b border-bn-line px-4 py-3">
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
                <h2 className="text-[14px] font-bold text-bn-text">
                  Positions ({openPositions.length})
                </h2>
              </div>
              <span className="text-[11px] text-bn-sub">
                Harga & Floating P/L update live per tick
              </span>
            </div>

            {openPositions.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
                <p className="text-[13.5px] font-semibold text-bn-text">
                  Belum ada posisi terbuka saat ini
                </p>
                <p className="max-w-md text-[12px] text-bn-sub">
                  Anda bisa langsung tekan <strong>+ New Order</strong> di atas, atau kembali ke
                  halaman <strong>Chart</strong> untuk menggambar kotak Long/Short TP-SL lalu klik
                  eksekusi.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setOrderModalOpen(true)}
                    className="rounded bg-[#2962ff] px-4 py-2 text-[12px] font-bold text-white hover:opacity-95"
                  >
                    + Buat Order Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/terminal")}
                    className="rounded border border-bn-line bg-bn-card px-4 py-2 text-[12px] font-semibold text-bn-text hover:bg-bn-card2"
                  >
                    Buka Chart Interaktif
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-bn-line/70">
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
                        "flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-bn-card/40 sm:flex-row sm:items-center sm:justify-between",
                        checked && "bg-bn-yellow/5",
                      )}
                    >
                      {/* Left: Checkbox + Pair + Side/Lot + Open -> Mark + SL/TP */}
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
                                "rounded px-1.5 py-0.5 text-[11px] font-bold uppercase",
                                pos.side === "BUY"
                                  ? "bg-[#2962ff]/20 text-[#5b9aff]"
                                  : "bg-[#f23645]/20 text-[#f87171]",
                              )}
                            >
                              {pos.side.toLowerCase()} {pos.lot_size.toFixed(2)}
                            </span>
                            {pos.accrued_swap_usd !== 0 && (
                              <span className="tnum text-[10.5px] text-bn-sub">
                                Swap: {pos.accrued_swap_usd >= 0 ? "+" : "-"}$
                                {Math.abs(pos.accrued_swap_usd).toFixed(2)}
                              </span>
                            )}
                          </div>

                          <div className="tnum mt-1 flex items-center gap-1.5 font-mono text-[12.5px] text-bn-sub">
                            <span>{pos.open_price.toFixed(prec)}</span>
                            <ArrowRight className="h-3 w-3 opacity-60" />
                            <span className="font-semibold text-bn-text">
                              {pos.mark_price.toFixed(prec)}
                            </span>
                          </div>

                          <div className="tnum mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px]">
                            <span className="text-[#f87171]">
                              SL: {pos.sl_price !== null ? pos.sl_price.toFixed(prec) : "—"}
                            </span>
                            <span className="text-[#22ab94]">
                              TP: {pos.tp_price !== null ? pos.tp_price.toFixed(prec) : "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Big Live PnL + Action Pills */}
                      <div className="flex flex-col items-end gap-2">
                        <div className="text-right tnum">
                          <div
                            className={cn(
                              "font-mono text-[17px] leading-none font-bold",
                              isProfit ? "text-[#22ab94]" : "text-[#f23645]",
                            )}
                          >
                            {isProfit ? "+" : "-"}${Math.abs(pos.floating_pnl_usd).toFixed(2)}
                          </div>
                          <div
                            className={cn(
                              "mt-0.5 font-mono text-[11px]",
                              isProfit ? "text-[#22ab94]/80" : "text-[#f23645]/80",
                            )}
                          >
                            {pos.floating_pips >= 0 ? "+" : ""}
                            {pos.floating_pips.toFixed(1)} pips
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => openEditModal(pos)}
                            className="inline-flex items-center gap-1 rounded border border-bn-line bg-bn-card px-2 py-1 font-medium text-bn-text hover:bg-bn-card2"
                            title="Ubah Stop Loss / Take Profit"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            SL/TP
                          </button>
                          <button
                            type="button"
                            onClick={() => void setBreakEven(pos.position_id)}
                            className="rounded border border-bn-yellow/40 bg-bn-yellow/10 px-2 py-1 font-semibold text-bn-yellow hover:bg-bn-yellow/20"
                            title="Pindahkan Stop Loss ke Break-Even"
                          >
                            BEP
                          </button>
                          {canPartial && (
                            <button
                              type="button"
                              onClick={() => void partialClosePosition(pos.position_id, halfLot)}
                              className="rounded border border-bn-line bg-bn-card px-2 py-1 font-medium text-bn-text hover:bg-bn-card2"
                              title={`Tutup separuh (${halfLot.toFixed(2)} lot)`}
                            >
                              ½ Close
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              selectSymbol(pos.symbol)
                              navigate("/terminal")
                            }}
                            className="rounded border border-bn-line bg-bn-card px-2 py-1 font-medium text-bn-sub hover:bg-bn-card2 hover:text-bn-text"
                            title="Lihat posisi ini di Chart"
                          >
                            Chart
                          </button>
                          <button
                            type="button"
                            onClick={() => void closePosition(pos.position_id)}
                            className="rounded bg-[#f23645] px-2.5 py-1 font-bold text-white hover:opacity-90"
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

          {/* Pending Orders Card */}
          <section className="overflow-hidden rounded-lg border border-bn-line bg-[#14161b]">
            <div className="flex items-center justify-between border-b border-bn-line px-4 py-3">
              <h2 className="text-[14px] font-bold text-bn-text">
                Pending Orders ({pendingOrders.length})
              </h2>
              {pendingOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => void cancelAllPendingOrders()}
                  className="text-[11.5px] font-semibold text-[#f87171] hover:underline"
                >
                  Cancel All
                </button>
              )}
            </div>

            {pendingOrders.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12px] text-bn-sub">
                Tidak ada pending order aktif (Buy/Sell Limit & Buy/Sell Stop).
              </div>
            ) : (
              <div className="divide-y divide-bn-line/70">
                {pendingOrders.map((ord) => {
                  const prec = instMap.get(ord.symbol)?.price_precision ?? 5
                  return (
                    <div
                      key={ord.order_id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-bn-card/40"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-bold text-bn-text">{ord.symbol}</span>
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[10.5px] font-bold",
                              ord.side === "BUY"
                                ? "bg-[#2962ff]/20 text-[#5b9aff]"
                                : "bg-[#f23645]/20 text-[#f87171]",
                            )}
                          >
                            {ord.order_type.replace("_", " ").toLowerCase()}
                          </span>
                        </div>
                        <div className="tnum mt-1 font-mono text-[12px] text-bn-sub">
                          {ord.lot_size.toFixed(2)} lot at{" "}
                          <strong className="text-bn-text">
                            {ord.entry_price_quote.toFixed(prec)}
                          </strong>
                          {ord.sl_price !== null && (
                            <span className="ml-3 text-[#f87171]">
                              SL {ord.sl_price.toFixed(prec)}
                            </span>
                          )}
                          {ord.tp_price !== null && (
                            <span className="ml-2 text-[#22ab94]">
                              TP {ord.tp_price.toFixed(prec)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-[11.5px] font-semibold text-[#5b9aff]">placed</span>
                        <button
                          type="button"
                          onClick={() => void cancelPendingOrder(ord.order_id)}
                          className="rounded border border-[#f23645]/40 bg-[#f23645]/10 px-2.5 py-1 text-[11px] font-semibold text-[#f87171] hover:bg-[#f23645]/20"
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
            className="w-full max-w-sm rounded-lg border border-bn-line bg-[#14161b] p-5 text-bn-text shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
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
                  className="tnum w-full rounded border border-bn-line bg-bn-bg px-3 py-2 font-mono text-bn-text focus:border-[#f23645] focus:outline-none"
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
                  className="tnum w-full rounded border border-bn-line bg-bn-bg px-3 py-2 font-mono text-bn-text focus:border-[#089981] focus:outline-none"
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPos(null)}
                className="rounded border border-bn-line bg-bn-card px-3.5 py-1.5 text-[12px] font-semibold text-bn-sub hover:text-bn-text"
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
    <div className="flex items-center justify-between gap-2">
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
