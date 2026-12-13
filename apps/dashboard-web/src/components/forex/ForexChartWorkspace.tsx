import * as React from "react"
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts"
import {
  Eye,
  EyeOff,
  FastForward,
  GripHorizontal,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  StepForward,
  X,
} from "lucide-react"
import { getCatalogEntry } from "@/components/forex/indicatorCatalog"
import type {
  ActiveIndicatorConfig,
  CandlesResponse,
  ForexSide,
  FxInstrumentMeta,
  FxQuote,
  OpenPositionLiveView,
  TimeframeKey,
} from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

export interface ChartDraftOverlay {
  active: boolean
  side: ForexSide
  lotSize: number
  pipValueUsd: number
  entryPrice: number
  tpPrice: number | null
  slPrice: number | null
}

interface ForexChartWorkspaceProps {
  instrument: FxInstrumentMeta | null
  quote: FxQuote | null
  candles: CandlesResponse | null
  timeframe: TimeframeKey
  onSelectTimeframe: (tf: TimeframeKey) => void
  activeIndicators: ActiveIndicatorConfig[]
  onToggleIndicatorVisibility: (id: string) => void
  onRemoveIndicator: (id: string) => void
  onOpenIndicatorsModal: () => void
  openPositions: OpenPositionLiveView[]
  focusedPositionId: string | null
  draftOverlay: ChartDraftOverlay
  onDragDraftTpSl: (kind: "tp" | "sl", newPrice: number) => void
  onDragPositionTpSl: (positionId: string, tp: number | null, sl: number | null) => Promise<void>
  onOneClickOrder: (side: ForexSide, lot: number) => Promise<void>
  onStepReplay: (steps: number) => Promise<void>
  onResetReplay: () => Promise<void>
  isOfflineReplay: boolean
}

const TIMEFRAMES: TimeframeKey[] = ["1m", "5m", "15m", "1h", "4h", "1d"]

function toUtcSec(tsUs: number): UTCTimestamp {
  return Math.floor(tsUs / 1_000_000) as UTCTimestamp
}

export function ForexChartWorkspace({
  instrument,
  quote,
  candles,
  timeframe,
  onSelectTimeframe,
  activeIndicators,
  onToggleIndicatorVisibility,
  onRemoveIndicator,
  onOpenIndicatorsModal,
  openPositions,
  focusedPositionId,
  draftOverlay,
  onDragDraftTpSl,
  onDragPositionTpSl,
  onOneClickOrder,
  onStepReplay,
  onResetReplay,
  isOfflineReplay,
}: ForexChartWorkspaceProps) {
  const mainContainerRef = React.useRef<HTMLDivElement>(null)
  const chartRef = React.useRef<IChartApi | null>(null)
  const candleSeriesRef = React.useRef<ISeriesApi<"Candlestick"> | null>(null)
  const overlaySeriesRef = React.useRef<ISeriesApi<"Line">[]>([])
  const priceLinesRef = React.useRef<IPriceLine[]>([])

  const [oneClickLot, setOneClickLot] = React.useState("0.10")
  const [autoPlay, setAutoPlay] = React.useState(false)
  const [dragState, setDragState] = React.useState<{
    target: "draft" | "position"
    positionId?: string
    kind: "tp" | "sl"
    price: number
  } | null>(null)
  const [handleY, setHandleY] = React.useState<{ tp: number | null; sl: number | null }>({
    tp: null,
    sl: null,
  })

  // Which open position (if any on this symbol) is highlighted for chart drag
  const symbolOpenPositions = React.useMemo(
    () => openPositions.filter((p) => p.symbol === instrument?.symbol),
    [openPositions, instrument?.symbol],
  )
  const activeDragPosition = React.useMemo(() => {
    if (focusedPositionId) {
      const found = symbolOpenPositions.find((p) => p.position_id === focusedPositionId)
      if (found) return found
    }
    return symbolOpenPositions[0] ?? null
  }, [symbolOpenPositions, focusedPositionId])

  const precision = instrument?.price_precision ?? 5
  const pipSize = instrument?.pip_size ?? 0.0001

  // Auto-play replay interval (1 bar every 1.2s when enabled)
  React.useEffect(() => {
    if (!autoPlay || !isOfflineReplay) return
    const timer = window.setInterval(() => {
      void onStepReplay(1)
    }, 1200)
    return () => window.clearInterval(timer)
  }, [autoPlay, isOfflineReplay, onStepReplay])

  // Initialize main lightweight-charts v5 instance once
  React.useEffect(() => {
    const el = mainContainerRef.current
    if (!el) return

    const chart = createChart(el, {
      width: el.clientWidth,
      height: Math.max(300, el.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: "#14161b" },
        textColor: "#848e9c",
        fontFamily: '"IBM Plex Sans", Inter, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#1e2329" },
        horzLines: { color: "#1e2329" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#474d57", labelBackgroundColor: "#2b3139" },
        horzLine: { color: "#474d57", labelBackgroundColor: "#2b3139" },
      },
      rightPriceScale: {
        borderColor: "#2b3139",
        scaleMargins: { top: 0.12, bottom: 0.14 },
      },
      timeScale: {
        borderColor: "#2b3139",
        timeVisible: true,
        secondsVisible: false,
      },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#0ecb81",
      downColor: "#f6465d",
      borderUpColor: "#0ecb81",
      borderDownColor: "#f6465d",
      wickUpColor: "#0ecb81",
      wickDownColor: "#f6465d",
    })

    chartRef.current = chart
    candleSeriesRef.current = candleSeries

    const ro = new ResizeObserver(() => {
      if (!mainContainerRef.current || !chartRef.current) return
      chartRef.current.applyOptions({
        width: mainContainerRef.current.clientWidth,
        height: Math.max(300, mainContainerRef.current.clientHeight),
      })
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      overlaySeriesRef.current = []
      priceLinesRef.current = []
    }
  }, [])

  // Update candle data + overlay indicators whenever candles or indicators change
  React.useEffect(() => {
    const chart = chartRef.current
    const candleSeries = candleSeriesRef.current
    if (!chart || !candleSeries || !candles || candles.bars.length === 0) return

    candleSeries.applyOptions({
      priceFormat: {
        type: "price",
        precision,
        minMove: Number(Math.pow(10, -precision).toFixed(precision)),
      },
    })

    const barData = candles.bars.map((b) => ({
      time: toUtcSec(b.start_time_us),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }))
    candleSeries.setData(barData)

    // Clear prior overlay line series
    for (const s of overlaySeriesRef.current) {
      try {
        chart.removeSeries(s)
      } catch {
        // ignore
      }
    }
    overlaySeriesRef.current = []

    // Render all visible overlay indicators from real Phase 6.5 snapshots
    const visibleOverlays = activeIndicators.filter((i) => i.pane === "overlay" && i.visible)
    for (const ind of visibleOverlays) {
      const entry = getCatalogEntry(ind.key)
      if (!entry) continue
      const extracted = entry.extractSeries(candles.indicators, ind.color)
      for (const line of extracted) {
        const series = chart.addSeries(LineSeries, {
          color: line.color,
          lineWidth: 1,
          lineStyle: line.dashed ? LineStyle.Dashed : LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        })
        const pts: Array<{ time: UTCTimestamp; value: number }> = []
        for (let i = 0; i < candles.bars.length; i++) {
          const val = line.values[i]
          if (typeof val === "number" && Number.isFinite(val)) {
            pts.push({ time: toUtcSec(candles.bars[i].start_time_us), value: val })
          }
        }
        series.setData(pts)
        overlaySeriesRef.current.push(series)
      }
    }
  }, [candles, activeIndicators, precision])

  // Determine the active TP/SL prices displayed & draggable on chart
  const activeTarget = React.useMemo(() => {
    if (activeDragPosition) {
      return {
        mode: "position" as const,
        positionId: activeDragPosition.position_id,
        side: activeDragPosition.side,
        lotSize: activeDragPosition.lot_size,
        pipValueUsd: activeDragPosition.pip_value_usd,
        entryPrice: activeDragPosition.open_price,
        tpPrice:
          dragState?.target === "position" && dragState.kind === "tp"
            ? dragState.price
            : activeDragPosition.tp_price,
        slPrice:
          dragState?.target === "position" && dragState.kind === "sl"
            ? dragState.price
            : activeDragPosition.sl_price,
      }
    }
    if (draftOverlay.active) {
      return {
        mode: "draft" as const,
        positionId: undefined,
        side: draftOverlay.side,
        lotSize: draftOverlay.lotSize,
        pipValueUsd: draftOverlay.pipValueUsd,
        entryPrice: draftOverlay.entryPrice,
        tpPrice:
          dragState?.target === "draft" && dragState.kind === "tp"
            ? dragState.price
            : draftOverlay.tpPrice,
        slPrice:
          dragState?.target === "draft" && dragState.kind === "sl"
            ? dragState.price
            : draftOverlay.slPrice,
      }
    }
    return null
  }, [activeDragPosition, draftOverlay, dragState])

  // Sync horizontal Entry / TP / SL Price Lines & compute overlay drag-handle Y coords
  const syncOverlayCoords = React.useCallback(() => {
    const series = candleSeriesRef.current
    if (!series || !activeTarget) {
      setHandleY({ tp: null, sl: null })
      return
    }
    const tpCoord = activeTarget.tpPrice !== null ? series.priceToCoordinate(activeTarget.tpPrice) : null
    const slCoord = activeTarget.slPrice !== null ? series.priceToCoordinate(activeTarget.slPrice) : null
    setHandleY({
      tp: typeof tpCoord === "number" && Number.isFinite(tpCoord) ? tpCoord : null,
      sl: typeof slCoord === "number" && Number.isFinite(slCoord) ? slCoord : null,
    })
  }, [activeTarget])

  React.useEffect(() => {
    const series = candleSeriesRef.current
    if (!series) return

    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl)
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = []

    if (activeTarget) {
      priceLinesRef.current.push(
        series.createPriceLine({
          price: activeTarget.entryPrice,
          color: "#38bdf8",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `${activeTarget.mode === "position" ? "OPEN" : "ENTRY"} ${activeTarget.side} ${activeTarget.lotSize.toFixed(2)}`,
        }),
      )

      if (activeTarget.tpPrice !== null) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: activeTarget.tpPrice,
            color: "#0ecb81",
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: "TP",
          }),
        )
      }
      if (activeTarget.slPrice !== null) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: activeTarget.slPrice,
            color: "#f6465d",
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: "SL",
          }),
        )
      }
    }

    syncOverlayCoords()
  }, [activeTarget, syncOverlayCoords, candles])

  // Keep drag handles synced when user scrolls/zooms chart
  React.useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const onRange = () => syncOverlayCoords()
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange)
    }
  }, [syncOverlayCoords])

  // Pointer drag handlers for interactive TP/SL line dragging directly on the chart!
  React.useEffect(() => {
    if (!dragState) return
    const handleMove = (ev: PointerEvent) => {
      const container = mainContainerRef.current
      const series = candleSeriesRef.current
      if (!container || !series) return
      const rect = container.getBoundingClientRect()
      const y = Math.max(8, Math.min(rect.height - 8, ev.clientY - rect.top))
      const price = series.coordinateToPrice(y)
      if (typeof price === "number" && Number.isFinite(price) && price > 0) {
        const rounded = Number(price.toFixed(precision))
        setDragState((prev) => (prev ? { ...prev, price: rounded } : null))
        if (dragState.target === "draft") {
          onDragDraftTpSl(dragState.kind, rounded)
        }
      }
    }

    const handleUp = () => {
      const finished = dragState
      setDragState(null)
      if (finished.target === "position" && finished.positionId && activeDragPosition) {
        const nextTp = finished.kind === "tp" ? finished.price : activeDragPosition.tp_price
        const nextSl = finished.kind === "sl" ? finished.price : activeDragPosition.sl_price
        void onDragPositionTpSl(finished.positionId, nextTp, nextSl)
      }
    }

    window.addEventListener("pointermove", handleMove)
    window.addEventListener("pointerup", handleUp)
    return () => {
      window.removeEventListener("pointermove", handleMove)
      window.removeEventListener("pointerup", handleUp)
    }
  }, [dragState, precision, onDragDraftTpSl, onDragPositionTpSl, activeDragPosition])

  const visibleSubpanes = activeIndicators.filter((i) => i.pane === "subpane" && i.visible)

  const formatDeltaLabel = (kind: "tp" | "sl", price: number) => {
    if (!activeTarget) return ""
    const rawPips =
      activeTarget.side === "BUY"
        ? (price - activeTarget.entryPrice) / pipSize
        : (activeTarget.entryPrice - price) / pipSize
    const usd = rawPips * activeTarget.pipValueUsd
    const sign = rawPips >= 0 ? "+" : ""
    const usdSign = usd >= 0 ? "+" : "-"
    return `${kind.toUpperCase()} ${sign}${rawPips.toFixed(1)}p (${usdSign}$${Math.abs(usd).toFixed(2)})`
  }

  return (
    <section
      aria-label="Forex Chart Workspace"
      className="flex flex-col border-b border-bn-line bg-bn-bg"
    >
      {/* Chart Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-bn-line px-3 py-1.5 select-none">
        <div className="flex flex-wrap items-center gap-3">
          {/* Active Pair + Bid/Ask/Spread */}
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-bn-text">
              {instrument?.display_name ?? "EUR/USD"}
            </span>
            {quote && (
              <span className="tnum rounded bg-bn-card px-1.5 py-0.5 text-[10.5px] text-bn-sub">
                Spread <strong className="text-bn-yellow">{quote.spread_pips.toFixed(1)}p</strong>
              </span>
            )}
          </div>

          {/* Timeframes */}
          <div className="flex items-center gap-0.5 rounded bg-bn-card p-0.5 text-[11px]">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={cn(
                  "rounded px-2 py-0.5 font-semibold transition-colors",
                  timeframe === tf
                    ? "bg-bn-card2 text-bn-yellow"
                    : "text-bn-sub hover:text-bn-text",
                )}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Indicators Modal Trigger */}
          <button
            type="button"
            onClick={onOpenIndicatorsModal}
            className="inline-flex h-7 items-center gap-1.5 rounded border border-bn-line bg-bn-card px-2.5 text-[11.5px] font-semibold text-bn-text transition-colors hover:border-bn-yellow/60 hover:text-bn-yellow"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-bn-yellow" />
            <span>Indicators</span>
            <span className="tnum rounded bg-bn-card2 px-1.5 py-[1px] text-[10px] text-bn-yellow">
              {activeIndicators.filter((i) => i.visible).length}
            </span>
          </button>
        </div>

        {/* One-Click Forex Trading Strip (SELL Bid | Lot | BUY Ask) */}
        {quote && instrument && (
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => void onOneClickOrder("SELL", Math.max(instrument.min_lot, Number(oneClickLot) || 0.1))}
              className="flex h-7 items-center gap-1.5 rounded-l bg-bn-red px-2.5 text-[11px] font-bold text-white transition-opacity hover:opacity-90"
              title="One-Click Paper Market SELL di harga BID"
            >
              <span>SELL</span>
              <span className="tnum font-mono">{quote.bid.toFixed(precision)}</span>
            </button>
            <input
              type="text"
              inputMode="decimal"
              value={oneClickLot}
              onChange={(e) => setOneClickLot(e.target.value)}
              aria-label="One-Click Lot Size"
              className="tnum h-7 w-12 bg-bn-card2 text-center text-[11px] font-semibold text-bn-text focus:outline-none focus:ring-1 focus:ring-bn-yellow"
            />
            <button
              type="button"
              onClick={() => void onOneClickOrder("BUY", Math.max(instrument.min_lot, Number(oneClickLot) || 0.1))}
              className="flex h-7 items-center gap-1.5 rounded-r bg-bn-green px-2.5 text-[11px] font-bold text-white transition-opacity hover:opacity-90"
              title="One-Click Paper Market BUY di harga ASK"
            >
              <span>BUY</span>
              <span className="tnum font-mono">{quote.ask.toFixed(precision)}</span>
            </button>
          </div>
        )}
      </div>

      {/* Active Indicator Legend Strip (with inline Hide/Remove controls) */}
      {activeIndicators.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-bn-line/70 bg-[#14161b] px-3 py-1 text-[10.5px]">
          {activeIndicators.map((ind) => (
            <span
              key={ind.id}
              className={cn(
                "inline-flex items-center gap-1 rounded bg-bn-card px-1.5 py-0.5",
                !ind.visible && "opacity-50",
              )}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: ind.color }}
              />
              <span className="font-medium text-bn-text">{ind.label}</span>
              <button
                type="button"
                onClick={() => onToggleIndicatorVisibility(ind.id)}
                className="text-bn-sub hover:text-bn-text"
                title={ind.visible ? "Sembunyikan" : "Tampilkan"}
              >
                {ind.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              </button>
              <button
                type="button"
                onClick={() => onRemoveIndicator(ind.id)}
                className="text-bn-sub hover:text-bn-red"
                title="Hapus indikator"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Main Candlestick Canvas + Interactive Drag-and-Drop TP/SL Handles */}
      <div className="relative h-[340px] w-full bg-[#14161b] sm:h-[380px]">
        <div ref={mainContainerRef} className="h-full w-full" />

        {/* Draggable TP Handle */}
        {activeTarget && activeTarget.tpPrice !== null && handleY.tp !== null && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault()
              setDragState({
                target: activeTarget.mode,
                positionId: activeTarget.positionId,
                kind: "tp",
                price: activeTarget.tpPrice!,
              })
            }}
            style={{ top: `${Math.max(12, Math.min(350, handleY.tp))}px` }}
            className="tnum absolute left-2 z-20 inline-flex -translate-y-1/2 cursor-ns-resize items-center gap-1 rounded border border-bn-green/70 bg-[#0ecb81]/20 px-2 py-0.5 text-[10.5px] font-semibold text-[#7ae5b8] backdrop-blur-xs hover:bg-[#0ecb81]/35"
            title="Seret atas/bawah untuk menggeser Take Profit langsung di chart"
          >
            <GripHorizontal className="h-3 w-3" />
            <span>{formatDeltaLabel("tp", activeTarget.tpPrice)}</span>
          </button>
        )}

        {/* Draggable SL Handle */}
        {activeTarget && activeTarget.slPrice !== null && handleY.sl !== null && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault()
              setDragState({
                target: activeTarget.mode,
                positionId: activeTarget.positionId,
                kind: "sl",
                price: activeTarget.slPrice!,
              })
            }}
            style={{ top: `${Math.max(12, Math.min(350, handleY.sl))}px` }}
            className="tnum absolute left-2 z-20 inline-flex -translate-y-1/2 cursor-ns-resize items-center gap-1 rounded border border-bn-red/70 bg-[#f6465d]/20 px-2 py-0.5 text-[10.5px] font-semibold text-[#fca5a5] backdrop-blur-xs hover:bg-[#f6465d]/35"
            title="Seret atas/bawah untuk menggeser Stop Loss langsung di chart"
          >
            <GripHorizontal className="h-3 w-3" />
            <span>{formatDeltaLabel("sl", activeTarget.slPrice)}</span>
          </button>
        )}

        {/* Feed Source Pill */}
        <div className="pointer-events-none absolute top-2 right-16 z-10 rounded bg-bn-bg/80 px-2 py-0.5 text-[10px] text-bn-sub">
          {candles?.source === "LIVE_PUBLIC" ? "● Live Public Read-Only" : "● Offline Deterministic Replay"}
        </div>
      </div>

      {/* Synchronized Oscillator Sub-Panes (RSI, MACD, ATR, ADX, etc.) */}
      {visibleSubpanes.map((ind) => (
        <IndicatorSubPane key={ind.id} indicator={ind} candles={candles} />
      ))}

      {/* Bar Replay Control Strip (for Offline Deterministic Practice) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-bn-line bg-[#14161b] px-3 py-1.5 text-[11px] select-none">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-bn-sub">Bar Replay:</span>
          <button
            type="button"
            onClick={() => setAutoPlay((v) => !v)}
            disabled={!isOfflineReplay}
            className={cn(
              "inline-flex items-center gap-1 rounded px-2 py-1 font-semibold transition-colors disabled:opacity-40",
              autoPlay
                ? "bg-bn-yellow text-[#181a20]"
                : "bg-bn-card text-bn-text hover:bg-bn-card2",
            )}
          >
            {autoPlay ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{autoPlay ? "Pause" : "Auto-Play"}</span>
          </button>
          <button
            type="button"
            onClick={() => void onStepReplay(1)}
            disabled={!isOfflineReplay}
            className="inline-flex items-center gap-1 rounded bg-bn-card px-2 py-1 font-medium text-bn-text hover:bg-bn-card2 disabled:opacity-40"
            title="Majukan 1 candle & evaluasi Pending Order / TP / SL / Swap"
          >
            <StepForward className="h-3 w-3 text-bn-yellow" />
            <span>+1 Bar</span>
          </button>
          <button
            type="button"
            onClick={() => void onStepReplay(5)}
            disabled={!isOfflineReplay}
            className="inline-flex items-center gap-1 rounded bg-bn-card px-2 py-1 font-medium text-bn-text hover:bg-bn-card2 disabled:opacity-40"
          >
            <FastForward className="h-3 w-3 text-bn-yellow" />
            <span>+5 Bars</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoPlay(false)
              void onResetReplay()
            }}
            disabled={!isOfflineReplay}
            className="inline-flex items-center gap-1 rounded bg-bn-card px-2 py-1 text-bn-sub hover:bg-bn-card2 hover:text-bn-text disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        <span className="text-[10.5px] text-bn-sub">
          {isOfflineReplay
            ? "Geser handle hijau/merah di kiri chart untuk mengubah TP/SL"
            : "Mode LIVE PUBLIC aktif — alihkan ke OFFLINE REPLAY di header untuk memakai Bar Replay"}
        </span>
      </div>
    </section>
  )
}

function IndicatorSubPane({
  indicator,
  candles,
}: {
  indicator: ActiveIndicatorConfig
  candles: CandlesResponse | null
}) {
  const containerRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const el = containerRef.current
    if (!el || !candles || candles.bars.length === 0) return

    const entry = getCatalogEntry(indicator.key)
    if (!entry) return

    const chart = createChart(el, {
      width: el.clientWidth,
      height: 112,
      layout: {
        background: { type: ColorType.Solid, color: "#14161b" },
        textColor: "#848e9c",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "#1e2329" },
        horzLines: { color: "#1e2329" },
      },
      rightPriceScale: { borderColor: "#2b3139" },
      timeScale: { borderColor: "#2b3139", visible: false },
    })

    const extracted = entry.extractSeries(candles.indicators, indicator.color)
    for (const item of extracted) {
      if (item.kind === "histogram") {
        const hist = chart.addSeries(HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: false,
        })
        const pts: Array<{ time: UTCTimestamp; value: number; color: string }> = []
        for (let i = 0; i < candles.bars.length; i++) {
          const v = item.values[i]
          if (typeof v === "number" && Number.isFinite(v)) {
            pts.push({
              time: toUtcSec(candles.bars[i].start_time_us),
              value: v,
              color: v >= 0 ? "rgba(14,203,129,0.55)" : "rgba(246,70,93,0.55)",
            })
          }
        }
        hist.setData(pts)
      } else {
        const line = chart.addSeries(LineSeries, {
          color: item.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
        })
        const pts: Array<{ time: UTCTimestamp; value: number }> = []
        for (let i = 0; i < candles.bars.length; i++) {
          const v = item.values[i]
          if (typeof v === "number" && Number.isFinite(v)) {
            pts.push({ time: toUtcSec(candles.bars[i].start_time_us), value: v })
          }
        }
        line.setData(pts)
        if (indicator.key === "rsi") {
          line.createPriceLine({
            price: indicator.params.overbought ?? 70,
            color: "rgba(246,70,93,0.45)",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
          })
          line.createPriceLine({
            price: indicator.params.oversold ?? 30,
            color: "rgba(14,203,129,0.45)",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
          })
        }
      }
    }

    chart.timeScale().fitContent()

    const ro = new ResizeObserver(() => {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth })
      }
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      chart.remove()
    }
  }, [indicator, candles])

  return (
    <div className="relative border-t border-bn-line bg-[#14161b]">
      <div className="pointer-events-none absolute top-1 left-3 z-10 flex items-center gap-1.5 text-[10px] font-semibold text-bn-sub">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: indicator.color }} />
        <span>{indicator.label}</span>
      </div>
      <div ref={containerRef} className="h-[112px] w-full" />
    </div>
  )
}
