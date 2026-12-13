import * as React from "react"
import { X } from "lucide-react"
import { useFxTerminal } from "@/context/FxTerminalContext"
import { ForexWatchlistPanel } from "@/components/forex/ForexWatchlistPanel"
import {
  ForexChartWorkspace,
  type ChartDraftOverlay,
} from "@/components/forex/ForexChartWorkspace"
import { ForexOrderTicket } from "@/components/forex/ForexOrderTicket"
import { PositionsBottomDock } from "@/components/forex/PositionsBottomDock"
import { IndicatorPickerModal } from "@/components/forex/IndicatorPickerModal"
import { fxApi } from "@/lib/fxApiClient"
import type { ForexSide, StrategyLabReport } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

type MobileTerminalTab = "chart" | "positions" | "markets"

export default function TerminalPage() {
  const {
    session,
    candles,
    activeSymbol,
    timeframe,
    activeIndicators,
    presets,
    selectSymbol,
    selectTimeframe,
    setActiveIndicators,
    placeOrder,
    cancelPendingOrder,
    modifyPositionTpSl,
    setBreakEven,
    partialClosePosition,
    closePosition,
    closeAllPositions,
    stepReplay,
    resetReplay,
    saveIndicatorPreset,
    deleteIndicatorPreset,
  } = useFxTerminal()

  const [indicatorsModalOpen, setIndicatorsModalOpen] = React.useState(false)
  const [focusedPositionId, setFocusedPositionId] = React.useState<string | null>(null)
  const [mobileTab, setMobileTab] = React.useState<MobileTerminalTab>("chart")
  const [mobileSheetOpen, setMobileSheetOpen] = React.useState(false)
  const [latestSignals, setLatestSignals] = React.useState<StrategyLabReport["latest_signals"]>([])
  const [draftOverlay, setDraftOverlay] = React.useState<ChartDraftOverlay>({
    active: false,
    side: "BUY",
    lotSize: 0.1,
    pipValueUsd: 1,
    entryPrice: 0,
    tpPrice: null,
    slPrice: null,
  })
  const [externalDraftSync, setExternalDraftSync] = React.useState<{
    kind: "tp" | "sl"
    price: number
    nonce: number
  } | null>(null)
  const [externalSignalLoad, setExternalSignalLoad] = React.useState<{
    side: ForexSide
    nonce: number
  } | null>(null)

  const instruments = session?.instruments ?? []
  const quotes = session?.quotes ?? {}
  const activeInstrument = React.useMemo(
    () => instruments.find((i) => i.symbol === activeSymbol) ?? instruments[0] ?? null,
    [instruments, activeSymbol],
  )
  const activeQuote = activeInstrument ? quotes[activeInstrument.symbol] ?? session?.active_quote ?? null : null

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

  const handleDragDraftTpSl = React.useCallback((kind: "tp" | "sl", price: number) => {
    setExternalDraftSync({ kind, price, nonce: Date.now() })
  }, [])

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

  return (
    <div className="flex flex-1 flex-col bg-bn-bg">
      {/* Mobile Terminal Sub-Tabs (< lg) */}
      <div className="grid grid-cols-3 border-b border-bn-line bg-[#14161b] text-[12px] font-semibold lg:hidden">
        {(
          [
            { id: "chart", label: "Chart" },
            { id: "positions", label: `Positions (${session?.open_positions.length ?? 0})` },
            { id: "markets", label: "Watchlist" },
          ] as { id: MobileTerminalTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMobileTab(t.id)}
            className={cn(
              "relative py-2.5 text-center",
              mobileTab === t.id ? "text-bn-yellow" : "text-bn-sub",
            )}
          >
            {t.label}
            {mobileTab === t.id && (
              <span className="absolute inset-x-4 bottom-0 h-[2px] bg-bn-yellow" />
            )}
          </button>
        ))}
      </div>

      {/* Main 3-Column Forex Terminal Grid */}
      <main className="grid flex-1 grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)_305px] xl:grid-cols-[248px_minmax(0,1fr)_320px]">
        {/* LEFT: Forex Watchlist */}
        <div className={cn(mobileTab === "markets" ? "block" : "hidden lg:block")}>
          <ForexWatchlistPanel
            instruments={instruments}
            quotes={quotes}
            activeSymbol={activeSymbol}
            onSelectSymbol={(sym) => {
              selectSymbol(sym)
              setFocusedPositionId(null)
              setMobileTab("chart")
            }}
          />
        </div>

        {/* CENTER: Dominant Candlestick Chart + Bottom Positions Dock */}
        <div className="flex min-w-0 flex-col">
          <div className={cn(mobileTab === "chart" ? "block" : "hidden lg:block")}>
            <ForexChartWorkspace
              instrument={activeInstrument}
              quote={activeQuote}
              candles={candles}
              timeframe={timeframe}
              onSelectTimeframe={selectTimeframe}
              activeIndicators={activeIndicators}
              onToggleIndicatorVisibility={handleToggleIndicatorVis}
              onRemoveIndicator={handleRemoveIndicator}
              onOpenIndicatorsModal={() => setIndicatorsModalOpen(true)}
              openPositions={session?.open_positions ?? []}
              focusedPositionId={focusedPositionId}
              draftOverlay={draftOverlay}
              onDragDraftTpSl={handleDragDraftTpSl}
              onDragPositionTpSl={modifyPositionTpSl}
              onOneClickOrder={handleOneClickOrder}
              onStepReplay={stepReplay}
              onResetReplay={resetReplay}
              isOfflineReplay={session?.mode === "OFFLINE_REPLAY"}
            />
          </div>

          <div
            className={cn(
              "flex flex-1 flex-col",
              mobileTab === "positions" ? "flex" : "hidden lg:flex",
            )}
          >
            <PositionsBottomDock
              instruments={instruments}
              openPositions={session?.open_positions ?? []}
              pendingOrders={session?.pending_orders ?? []}
              recentClosed={session?.recent_closed ?? []}
              latestSignals={latestSignals}
              focusedPositionId={focusedPositionId}
              onFocusPosition={(posId, sym) => {
                setFocusedPositionId(posId)
                if (sym !== activeSymbol) selectSymbol(sym)
                setMobileTab("chart")
              }}
              onSetBreakEven={setBreakEven}
              onPartialClose={partialClosePosition}
              onClosePosition={closePosition}
              onCloseAll={closeAllPositions}
              onCancelPending={cancelPendingOrder}
              onLoadSignal={(side) => {
                setExternalSignalLoad({ side, nonce: Date.now() })
                if (window.innerWidth < 1024) setMobileSheetOpen(true)
              }}
            />
          </div>
        </div>

        {/* RIGHT: Forex Order Ticket (Desktop fixed panel) */}
        <div className="hidden lg:block">
          <ForexOrderTicket
            instrument={activeInstrument}
            quote={activeQuote}
            allQuotes={quotes}
            account={session?.account ?? null}
            sessionClock={session?.session_clock ?? null}
            shockGuard={session?.shock_guard ?? null}
            externalDraftSync={externalDraftSync}
            externalSignalLoad={externalSignalLoad}
            onDraftChange={setDraftOverlay}
            onSubmitOrder={placeOrder}
          />
        </div>
      </main>

      {/* Mobile Sticky BUY / SELL Trigger Bar -> opens Order Ticket Bottom Sheet */}
      {activeQuote && activeInstrument && (
        <div className="sticky bottom-14 z-20 grid grid-cols-2 gap-2 border-t border-bn-line bg-[#14161b] p-2 lg:hidden">
          <button
            type="button"
            onClick={() => {
              setExternalSignalLoad({ side: "SELL", nonce: Date.now() })
              setMobileSheetOpen(true)
            }}
            className="rounded bg-bn-red py-2 text-[12px] font-bold text-white"
          >
            SELL {activeQuote.bid.toFixed(activeInstrument.price_precision)}
          </button>
          <button
            type="button"
            onClick={() => {
              setExternalSignalLoad({ side: "BUY", nonce: Date.now() })
              setMobileSheetOpen(true)
            }}
            className="rounded bg-bn-green py-2 text-[12px] font-bold text-white"
          >
            BUY {activeQuote.ask.toFixed(activeInstrument.price_precision)}
          </button>
        </div>
      )}

      {/* Mobile Slide-Up Order Ticket Bottom Sheet */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/70 lg:hidden"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-full overflow-y-auto rounded-t-lg border-t border-bn-line bg-bn-bg"
          >
            <div className="flex items-center justify-between border-b border-bn-line px-4 py-2.5">
              <span className="text-[13px] font-bold text-bn-text">
                Order Ticket — {activeInstrument?.display_name}
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="rounded p-1 text-bn-sub hover:text-bn-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ForexOrderTicket
              instrument={activeInstrument}
              quote={activeQuote}
              allQuotes={quotes}
              account={session?.account ?? null}
              sessionClock={session?.session_clock ?? null}
              shockGuard={session?.shock_guard ?? null}
              externalDraftSync={externalDraftSync}
              externalSignalLoad={externalSignalLoad}
              onDraftChange={setDraftOverlay}
              onSubmitOrder={async (p) => {
                const ok = await placeOrder(p)
                if (ok) setMobileSheetOpen(false)
                return ok
              }}
            />
          </div>
        </div>
      )}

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
