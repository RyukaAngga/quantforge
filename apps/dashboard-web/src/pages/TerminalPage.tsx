import * as React from "react"
import {
  Briefcase,
  ChevronDown,
  ChevronUp,
  List,
  PanelBottom,
  ReceiptText,
  X,
} from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { ForexWatchlistPanel } from "@/components/forex/ForexWatchlistPanel"
import {
  ForexChartWorkspace,
  type ChartDraftOverlay,
} from "@/components/forex/ForexChartWorkspace"
import { ForexOrderTicket } from "@/components/forex/ForexOrderTicket"
import { PositionsBottomDock } from "@/components/forex/PositionsBottomDock"
import { IndicatorPickerModal } from "@/components/forex/IndicatorPickerModal"
import { SymbolSearchModal } from "@/components/forex/SymbolSearchModal"
import { Mt5OrderModal } from "@/components/forex/Mt5OrderModal"
import type { RiskRewardBox } from "@/components/forex/ChartDrawingOverlay"
import { fxApi } from "@/lib/fxApiClient"
import { navigate } from "@/App"
import type { ForexOrderType, ForexSide, StrategyLabReport } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

type RightDrawer = "none" | "watchlist" | "ticket"

/**
 * Spacious TradingView + MT5 Pro Forex Terminal (/terminal):
 * - Full-bleed Candlestick Chart by default (Watchlist, Order Ticket, and Bottom Dock are all collapsible!)
 * - Slim 42px TradingView-style right icon rail to toggle Watchlist, Order Ticket, Bottom Positions Dock, or jump to /positions
 * - Drawing tools + draggable Long/Short TP-SL Risk-Reward boxes that execute directly into ForexPaperBroker
 * - Symbol Search Modal (TradingView style) + MT5 Order Modal (clean focused entry)
 */
export default function TerminalPage() {
  const {
    session,
    candles,
    liveBarTick,
    activeSymbol,
    timeframe,
    streamPaused,
    streamSpeed,
    activeIndicators,
    presets,
    selectSymbol,
    selectTimeframe,
    setStreamPlayback,
    setActiveIndicators,
    placeOrder,
    cancelPendingOrder,
    modifyPositionTpSl,
    setBreakEven,
    partialClosePosition,
    closePosition,
    closeAllPositions,
    stepReplay,
    saveIndicatorPreset,
    deleteIndicatorPreset,
  } = useFxTerminal()

  // Collapsible sidebars: default NONE so the chart fills ~95% of the viewport cleanly!
  const [rightDrawer, setRightDrawer] = React.useState<RightDrawer>("none")
  const [showBottomDock, setShowBottomDock] = React.useState(false)
  const [indicatorsModalOpen, setIndicatorsModalOpen] = React.useState(false)
  const [symbolModalOpen, setSymbolModalOpen] = React.useState(false)
  const [orderModalOpen, setOrderModalOpen] = React.useState(false)
  const [orderModalSide, setOrderModalSide] = React.useState<ForexSide>("BUY")
  const [focusedPositionId, setFocusedPositionId] = React.useState<string | null>(null)
  const [latestSignals, setLatestSignals] = React.useState<StrategyLabReport["latest_signals"]>([])
  const [, setDraftOverlay] = React.useState<ChartDraftOverlay>({
    active: false,
    side: "BUY",
    lotSize: 0.1,
    pipValueUsd: 1,
    entryPrice: 0,
    tpPrice: null,
    slPrice: null,
  })
  const [externalSignalLoad, setExternalSignalLoad] = React.useState<{
    side: ForexSide
    nonce: number
  } | null>(null)

  const instruments = session?.instruments ?? []
  const quotes = session?.quotes ?? {}
  const openPositions = session?.open_positions ?? []
  const pendingOrders = session?.pending_orders ?? []
  const floatingPnl = session?.account.floating_pnl_usd ?? 0

  const activeInstrument = React.useMemo(
    () => instruments.find((i) => i.symbol === activeSymbol) ?? instruments[0] ?? null,
    [instruments, activeSymbol],
  )
  const activeQuote = activeInstrument
    ? quotes[activeInstrument.symbol] ?? session?.active_quote ?? null
    : null

  // Fetch latest Phase 6.5 causal signals quietly for the Signals dock tab
  React.useEffect(() => {
    if (!session) return
    let cancelled = false
    void fxApi
      .runStrategyLab(activeSymbol, timeframe, 15)
      .then((rep) => {
        if (!cancelled) setLatestSignals(rep.latest_signals)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeSymbol, timeframe, Boolean(session)])

  const handleToggleIndicatorVis = React.useCallback(
    (id: string) => {
      setActiveIndicators((prev) =>
        prev.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)),
      )
    },
    [setActiveIndicators],
  )

  const handleRemoveIndicator = React.useCallback(
    (id: string) => {
      setActiveIndicators((prev) => prev.filter((i) => i.id !== id))
    },
    [setActiveIndicators],
  )

  const handleOneClickOrder = React.useCallback(
    async (side: ForexSide, lot: number) => {
      if (!activeInstrument) return
      await placeOrder({
        symbol: activeInstrument.symbol,
        side,
        order_type: "MARKET",
        lot_size: lot,
        acknowledge_context_warning: true,
      })
    },
    [activeInstrument, placeOrder],
  )

  const handleExecuteChartBox = React.useCallback(
    async (box: RiskRewardBox) => {
      if (!activeInstrument || !activeQuote) return
      const refPrice = box.side === "BUY" ? activeQuote.ask : activeQuote.bid
      const distPips = Math.abs(box.entryPrice - refPrice) / Math.max(activeInstrument.pip_size, 1e-8)

      let orderType: ForexOrderType = "MARKET"
      let limitOrStop: number | null = null
      if (distPips > 5) {
        limitOrStop = Number(box.entryPrice.toFixed(activeInstrument.price_precision))
        if (box.side === "BUY") {
          orderType = box.entryPrice < refPrice ? "BUY_LIMIT" : "BUY_STOP"
        } else {
          orderType = box.entryPrice > refPrice ? "SELL_LIMIT" : "SELL_STOP"
        }
      }

      await placeOrder({
        symbol: activeInstrument.symbol,
        side: box.side,
        order_type: orderType,
        lot_size: Math.max(activeInstrument.min_lot, Number(box.lotSize.toFixed(2))),
        limit_or_stop_price: limitOrStop,
        tp_price:
          box.targetPrice !== null
            ? Number(box.targetPrice.toFixed(activeInstrument.price_precision))
            : null,
        sl_price:
          box.stopPrice !== null
            ? Number(box.stopPrice.toFixed(activeInstrument.price_precision))
            : null,
        acknowledge_context_warning: true,
      })
    },
    [activeInstrument, activeQuote, placeOrder],
  )

  const toggleDrawer = (target: Exclude<RightDrawer, "none">) => {
    setRightDrawer((curr) => (curr === target ? "none" : target))
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[#131722]">
      {/* Spacious Workspace Body: Full-Bleed Chart + Optional Collapsible Right Drawer + Slim 42px TradingView Rail */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* CENTER COLUMN: Dominant Full-Bleed Chart + Optional Collapsible Bottom Positions Strip */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ForexChartWorkspace
              instrument={activeInstrument}
              quote={activeQuote}
              candles={candles}
              liveBarTick={liveBarTick}
              timeframe={timeframe}
              onSelectTimeframe={selectTimeframe}
              streamPaused={streamPaused}
              streamSpeed={streamSpeed}
              onSetStreamPlayback={setStreamPlayback}
              activeIndicators={activeIndicators}
              onToggleIndicatorVisibility={handleToggleIndicatorVis}
              onRemoveIndicator={handleRemoveIndicator}
              onOpenIndicatorsModal={() => setIndicatorsModalOpen(true)}
              onOpenSymbolModal={() => setSymbolModalOpen(true)}
              onOpenOrderTicket={(side) => {
                setOrderModalSide(side ?? "BUY")
                setOrderModalOpen(true)
              }}
              openPositions={openPositions}
              onDragPositionTpSl={modifyPositionTpSl}
              onExecuteChartBox={handleExecuteChartBox}
              onOneClickOrder={handleOneClickOrder}
              onStepReplay={stepReplay}
              isOfflineReplay={session?.mode === "OFFLINE_REPLAY"}
            />
          </div>

          {/* Slim Interactive Bottom Status Strip (click to expand/collapse mini-dock OR open full /positions page) */}
          <div className="flex h-8 shrink-0 items-center justify-between border-t border-bn-line bg-[#14161b] px-3 text-[11px] select-none">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowBottomDock((v) => !v)}
                className="inline-flex items-center gap-1.5 font-semibold text-bn-text hover:text-bn-yellow"
              >
                {showBottomDock ? (
                  <ChevronDown className="h-3.5 w-3.5 text-bn-yellow" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5 text-bn-sub" />
                )}
                <span>
                  Open Positions ({openPositions.length}) · Pending ({pendingOrders.length})
                </span>
              </button>

              {openPositions.length > 0 && (
                <span
                  className={cn(
                    "tnum rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold",
                    floatingPnl >= 0
                      ? "bg-[#089981]/20 text-[#22ab94]"
                      : "bg-[#f23645]/20 text-[#f87171]",
                  )}
                >
                  {floatingPnl >= 0 ? "+" : "-"}${Math.abs(floatingPnl).toFixed(2)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {/* Mobile-only quick drawer toggles (replaces right rail on phones so chart stays 100% wide!) */}
              <button
                type="button"
                onClick={() => toggleDrawer("watchlist")}
                className="inline-flex items-center gap-1 rounded border border-bn-line bg-bn-card px-2 py-0.5 text-[10.5px] font-semibold text-bn-text md:hidden"
              >
                <List className="h-3 w-3" />
                <span>Pairs</span>
              </button>
              <button
                type="button"
                onClick={() => navigate("/positions")}
                className="inline-flex items-center gap-1 rounded border border-bn-line bg-bn-card px-2 py-0.5 text-[10.5px] font-semibold text-bn-yellow hover:bg-bn-card2"
              >
                <Briefcase className="h-3 w-3" />
                <span className="hidden sm:inline">Buka Halaman Positions &amp; Bulk Ops →</span>
                <span className="sm:hidden">Positions →</span>
              </button>
            </div>
          </div>

          {/* Collapsible Bottom Positions Mini-Dock (Clean z-20 dock — never overlapped by chart!) */}
          {showBottomDock && (
            <div className="z-20 h-[235px] shrink-0 overflow-y-auto border-t border-white/[0.08] bg-[#131722]">
              <PositionsBottomDock
                instruments={instruments}
                openPositions={openPositions}
                pendingOrders={pendingOrders}
                recentClosed={session?.recent_closed ?? []}
                latestSignals={latestSignals}
                focusedPositionId={focusedPositionId}
                onFocusPosition={(posId, sym) => {
                  setFocusedPositionId(posId)
                  if (sym !== activeSymbol) selectSymbol(sym)
                }}
                onSetBreakEven={setBreakEven}
                onPartialClose={partialClosePosition}
                onClosePosition={closePosition}
                onCloseAll={closeAllPositions}
                onCancelPending={cancelPendingOrder}
                onLoadSignal={(side) => {
                  setExternalSignalLoad({ side, nonce: Date.now() })
                  setRightDrawer("ticket")
                }}
              />
            </div>
          )}
        </div>

        {/* COLLAPSIBLE RIGHT DRAWER (Watchlist OR Full Order Ticket — only mounted when toggled open!) */}
        {rightDrawer !== "none" && (
          <aside
            className={cn(
              "fixed inset-y-12 right-0 z-30 flex flex-col border-l border-bn-line bg-bn-bg shadow-2xl md:static md:inset-auto md:z-auto md:shadow-none",
              rightDrawer === "watchlist" ? "w-[265px]" : "w-[320px]",
            )}
          >
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-bn-line bg-[#14161b] px-3">
              <span className="text-[12px] font-bold text-bn-text">
                {rightDrawer === "watchlist" ? "Watchlist & Live Quotes" : "Pro Order Ticket"}
              </span>
              <button
                type="button"
                onClick={() => setRightDrawer("none")}
                className="rounded p-1 text-bn-sub hover:bg-bn-card hover:text-bn-text"
                title="Tutup panel samping agar chart lega"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {rightDrawer === "watchlist" ? (
                <ForexWatchlistPanel
                  instruments={instruments}
                  quotes={quotes}
                  activeSymbol={activeSymbol}
                  onSelectSymbol={(sym) => {
                    selectSymbol(sym)
                    setFocusedPositionId(null)
                    if (window.innerWidth < 768) setRightDrawer("none")
                  }}
                />
              ) : (
                <ForexOrderTicket
                  instrument={activeInstrument}
                  quote={activeQuote}
                  allQuotes={quotes}
                  account={session?.account ?? null}
                  sessionClock={session?.session_clock ?? null}
                  shockGuard={session?.shock_guard ?? null}
                  externalSignalLoad={externalSignalLoad}
                  onDraftChange={setDraftOverlay}
                  onSubmitOrder={placeOrder}
                />
              )}
            </div>
          </aside>
        )}

        {/* SLIM 42px TRADINGVIEW-STYLE RIGHT ICON RAIL (Desktop/Tablet; hidden on narrow phones for 100% chart width!) */}
        <div className="hidden w-[42px] shrink-0 flex-col items-center gap-1.5 border-l border-bn-line bg-[#14161b] py-2.5 select-none md:flex">
          <RailButton
            active={rightDrawer === "watchlist"}
            onClick={() => toggleDrawer("watchlist")}
            title="Buka / Tutup Watchlist Pair"
            icon={<List className="h-4 w-4" />}
          />
          <RailButton
            active={rightDrawer === "ticket"}
            onClick={() => toggleDrawer("ticket")}
            title="Buka / Tutup Panel Order Ticket"
            icon={<ReceiptText className="h-4 w-4" />}
          />
          <RailButton
            active={showBottomDock}
            onClick={() => setShowBottomDock((v) => !v)}
            title="Buka / Tutup Dock Posisi Bawah"
            icon={<PanelBottom className="h-4 w-4" />}
            badge={openPositions.length > 0 ? openPositions.length : undefined}
          />
          <div className="my-1 h-[1px] w-5 bg-bn-line" />
          <RailButton
            active={false}
            onClick={() => navigate("/positions")}
            title="Halaman Khusus Positions & Bulk Operations"
            icon={<Briefcase className="h-4 w-4 text-bn-yellow" />}
          />
        </div>
      </div>

      {/* TradingView Symbol Search Modal (Image 5) */}
      <SymbolSearchModal
        open={symbolModalOpen}
        onClose={() => setSymbolModalOpen(false)}
        instruments={instruments}
        quotes={quotes}
        activeSymbol={activeSymbol}
        onSelectSymbol={(sym) => {
          selectSymbol(sym)
          setFocusedPositionId(null)
        }}
      />

      {/* Clean Focused MT5 Order Entry Modal (Image 3) */}
      <Mt5OrderModal
        open={orderModalOpen}
        onClose={() => setOrderModalOpen(false)}
        initialSide={orderModalSide}
        instrument={activeInstrument}
        quote={activeQuote}
        account={session?.account ?? null}
        shockGuard={session?.shock_guard ?? null}
        onSubmitOrder={placeOrder}
      />

      {/* 19-Indicator Causal Modal */}
      <IndicatorPickerModal
        open={indicatorsModalOpen}
        onClose={() => setIndicatorsModalOpen(false)}
        activeIndicators={activeIndicators}
        onChangeActiveIndicators={setActiveIndicators}
        presets={presets}
        onSavePreset={saveIndicatorPreset}
        onDeletePreset={deleteIndicatorPreset}
      />
    </div>
  )
}

function RailButton({
  active,
  onClick,
  title,
  icon,
  badge,
}: {
  active: boolean
  onClick: () => void
  title: string
  icon: React.ReactNode
  badge?: number
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        "relative grid h-8 w-8 place-items-center rounded transition-colors",
        active
          ? "bg-bn-yellow text-[#131722]"
          : "text-bn-sub hover:bg-bn-card hover:text-bn-text",
      )}
    >
      {icon}
      {badge !== undefined && badge > 0 && (
        <span className="tnum absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2962ff] px-1 text-[9px] font-bold text-white">
          {badge}
        </span>
      )}
    </button>
  )
}
