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
  ArrowUpRight,
  ChevronDown,
  Crosshair,
  Eye,
  EyeOff,
  GitBranch,
  Minus,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  StepForward,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from "lucide-react"
import { getCatalogEntry } from "@/components/forex/indicatorCatalog"
import {
  ChartDrawingOverlay,
  type ChartDrawing,
  type DrawingTool,
  type RiskRewardBox,
} from "@/components/forex/ChartDrawingOverlay"
import type { LiveCandleTickPayload } from "@/context/FxTerminalContext"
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
  liveBarTick: LiveCandleTickPayload | null
  timeframe: TimeframeKey
  onSelectTimeframe: (tf: TimeframeKey) => void
  streamPaused: boolean
  streamSpeed: 1 | 3 | 10
  onSetStreamPlayback: (opts: { paused?: boolean; speed?: 1 | 3 | 10 }) => Promise<void>
  activeIndicators: ActiveIndicatorConfig[]
  onToggleIndicatorVisibility: (id: string) => void
  onRemoveIndicator: (id: string) => void
  onOpenIndicatorsModal: () => void
  onOpenSymbolModal: () => void
  onOpenOrderTicket: (side?: ForexSide) => void
  openPositions: OpenPositionLiveView[]
  onDragPositionTpSl: (positionId: string, tp: number | null, sl: number | null) => Promise<void>
  onExecuteChartBox: (box: RiskRewardBox) => Promise<void>
  onOneClickOrder: (side: ForexSide, lot: number) => Promise<void>
  onStepReplay: (steps: number) => Promise<void>
  isOfflineReplay: boolean
}

const TIMEFRAMES: TimeframeKey[] = ["1m", "5m", "15m", "1h", "4h", "1d"]

function toUtcSec(tsUs: number): UTCTimestamp {
  return Math.floor(tsUs / 1_000_000) as UTCTimestamp
}

function splitPipette(price: number, precision: number): { main: string; pip: string; sub: string } {
  const s = price.toFixed(precision)
  if (precision >= 3) {
    return {
      main: s.slice(0, -3),
      pip: s.slice(-3, -1),
      sub: s.slice(-1),
    }
  }
  return { main: s.slice(0, -1), pip: s.slice(-1), sub: "" }
}

export function ForexChartWorkspace({
  instrument,
  quote,
  candles,
  liveBarTick,
  timeframe,
  onSelectTimeframe,
  streamPaused,
  streamSpeed,
  onSetStreamPlayback,
  activeIndicators,
  onToggleIndicatorVisibility,
  onRemoveIndicator,
  onOpenIndicatorsModal,
  onOpenSymbolModal,
  onOpenOrderTicket,
  openPositions,
  onDragPositionTpSl,
  onExecuteChartBox,
  onOneClickOrder,
  onStepReplay,
  isOfflineReplay,
}: ForexChartWorkspaceProps) {
  const mainContainerRef = React.useRef<HTMLDivElement>(null)
  const chartRef = React.useRef<IChartApi | null>(null)
  const candleSeriesRef = React.useRef<ISeriesApi<"Candlestick"> | null>(null)
  const overlaySeriesRef = React.useRef<ISeriesApi<"Line">[]>([])
  const priceLinesRef = React.useRef<IPriceLine[]>([])

  const [activeTool, setActiveTool] = React.useState<DrawingTool>("cursor")
  const [drawings, setDrawings] = React.useState<ChartDrawing[]>([])
  const [customBoxes, setCustomBoxes] = React.useState<RiskRewardBox[]>([])
  const [oneClickLot, setOneClickLot] = React.useState("0.10")
  const [layoutNonce, setLayoutNonce] = React.useState(0)
  const [showDrawingRail, setShowDrawingRail] = React.useState(
    () => (typeof window !== "undefined" ? window.innerWidth >= 768 : true),
  )

  const precision = instrument?.price_precision ?? 5
  const pipSize = instrument?.pip_size ?? 0.0001

  // Ordered UTC-second timestamps & interval for exact non-sticky coordinate projection
  const barTimesSec = React.useMemo(
    () => (candles?.bars ?? []).map((b) => Math.floor(b.start_time_us / 1_000_000)),
    [candles],
  )
  const intervalSec = React.useMemo(() => {
    const bars = candles?.bars ?? []
    if (bars.length === 0) return 3600
    const last = bars[bars.length - 1]
    return Math.max(60, Math.floor((last.timestamp_us - last.start_time_us) / 1_000_000))
  }, [candles])

  // Clear per-symbol drawings when symbol changes
  React.useEffect(() => {
    setDrawings([])
    setCustomBoxes([])
  }, [instrument?.symbol])

  // Convert ONLY open positions that explicitly have TP or SL into live Risk-Reward Boxes!
  // Positions opened without TP/SL (e.g. rapid spam One-Click BUY/SELL) show clean horizontal entry lines instead!
  const positionBoxes = React.useMemo<RiskRewardBox[]>(() => {
    if (!instrument || barTimesSec.length === 0) return []
    const lastBarTime = barTimesSec[barTimesSec.length - 1]
    return openPositions
      .filter((p) => p.symbol === instrument.symbol && (p.tp_price !== null || p.sl_price !== null))
      .map((p) => {
        const openedSec = Math.floor(p.opened_at_us / 1_000_000)
        // Snap startTime strictly to the candle bar where this position was opened (never drifts ahead!)
        let snapped = lastBarTime
        for (let i = barTimesSec.length - 1; i >= 0; i--) {
          if (barTimesSec[i] <= openedSec) {
            snapped = barTimesSec[i]
            break
          }
        }
        const end = (snapped + intervalSec * 14) as UTCTimestamp
        return {
          id: `posbox-${p.position_id}`,
          positionId: p.position_id,
          side: p.side,
          startTime: snapped as UTCTimestamp,
          endTime: end,
          entryPrice: p.open_price,
          targetPrice: p.tp_price,
          stopPrice: p.sl_price,
          lotSize: p.lot_size,
          pipValueUsd: p.pip_value_usd,
        }
      })
  }, [openPositions, instrument, barTimesSec, intervalSec])

  const allRrBoxes = React.useMemo(
    () => [...positionBoxes, ...customBoxes],
    [positionBoxes, customBoxes],
  )

  // Initialize spacious TradingView-style lightweight-charts v5 canvas
  React.useEffect(() => {
    const el = mainContainerRef.current
    if (!el) return

    const chart = createChart(el, {
      width: el.clientWidth,
      height: Math.max(260, el.clientHeight),
      layout: {
        background: { type: ColorType.Solid, color: "#131722" },
        textColor: "#848e9c",
        fontFamily: '"IBM Plex Sans", Inter, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "rgba(43,49,57,0.45)" },
        horzLines: { color: "rgba(43,49,57,0.45)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#5d6573", labelBackgroundColor: "#2b3139" },
        horzLine: { color: "#5d6573", labelBackgroundColor: "#2b3139" },
      },
      rightPriceScale: {
        borderColor: "#2b3139",
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderColor: "#2b3139",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 24,
        minBarSpacing: 0.15,
        maxBarSpacing: 120,
        shiftVisibleRangeOnNewBar: false,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#089981",
      downColor: "#f23645",
      borderUpColor: "#089981",
      borderDownColor: "#f23645",
      wickUpColor: "#089981",
      wickDownColor: "#f23645",
    })

    chartRef.current = chart
    candleSeriesRef.current = candleSeries

    const onRangeChange = () => setLayoutNonce((n) => n + 1)
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange)

    const ro = new ResizeObserver(() => {
      if (!mainContainerRef.current || !chartRef.current) return
      chartRef.current.applyOptions({
        width: mainContainerRef.current.clientWidth,
        height: Math.max(260, mainContainerRef.current.clientHeight),
      })
      setLayoutNonce((n) => n + 1)
    })
    ro.observe(el)

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange)
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      overlaySeriesRef.current = []
      priceLinesRef.current = []
    }
  }, [])

  // Hydrate full candle history + real Phase 6.5 overlay indicators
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

    candleSeries.setData(
      candles.bars.map((b) => ({
        time: toUtcSec(b.start_time_us),
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      })),
    )

    for (const s of overlaySeriesRef.current) {
      try {
        chart.removeSeries(s)
      } catch {
        // ignore
      }
    }
    overlaySeriesRef.current = []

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

    setLayoutNonce((n) => n + 1)
  }, [candles, activeIndicators, precision])

  // REAL-TIME 60FPS LIVE CANDLE ANIMATION from SSE `candle.update` (zero reload flicker!)
  React.useEffect(() => {
    const series = candleSeriesRef.current
    if (!series || !liveBarTick || liveBarTick.symbol !== instrument?.symbol) return
    try {
      series.update({
        time: toUtcSec(liveBarTick.start_time_us),
        open: liveBarTick.open,
        high: liveBarTick.high,
        low: liveBarTick.low,
        close: liveBarTick.close,
      })
      setLayoutNonce((n) => n + 1)
    } catch {
      // ignore out-of-order tick during symbol switch
    }
  }, [liveBarTick, instrument?.symbol])

  // Sync live Ask line + clean razor-thin Entry lines for naked positions (no TP/SL, e.g. rapid spam BUY/SELL!)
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

    if (quote) {
      priceLinesRef.current.push(
        series.createPriceLine({
          price: quote.ask,
          color: "rgba(14,203,129,0.55)",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: "ASK",
        }),
      )
    }

    if (instrument) {
      const nakedPositions = openPositions.filter(
        (p) => p.symbol === instrument.symbol && p.tp_price === null && p.sl_price === null,
      )
      for (const p of nakedPositions) {
        const isBuy = p.side === "BUY"
        const pnlStr = `${p.floating_pnl_usd >= 0 ? "+" : "-"}$${Math.abs(p.floating_pnl_usd).toFixed(2)}`
        priceLinesRef.current.push(
          series.createPriceLine({
            price: p.open_price,
            color: isBuy ? "#2962ff" : "#f23645",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `${p.side} ${p.lot_size.toFixed(2)} (${pnlStr})`,
          }),
        )
      }
    }
  }, [quote?.ask, openPositions, instrument?.symbol])

  const zoomChartBy = (factor: number) => {
    const chart = chartRef.current
    if (!chart) return
    const ts = chart.timeScale()
    const current = ts.options().barSpacing
    const next = Math.max(0.2, Math.min(115, current * factor))
    ts.applyOptions({ barSpacing: next })
    setLayoutNonce((n) => n + 1)
  }

  const resetChartZoom = () => {
    const chart = chartRef.current
    if (!chart) return
    chart.timeScale().fitContent()
    chart.priceScale("right").applyOptions({ autoScale: true })
    setLayoutNonce((n) => n + 1)
  }

  const spawnQuickBox = (side: ForexSide) => {
    if (!instrument || !quote || !candles || candles.bars.length === 0) return
    const lastBar = candles.bars[candles.bars.length - 1]
    const intervalSec = Math.max(60, Math.floor((lastBar.timestamp_us - lastBar.start_time_us) / 1_000_000))
    const entry = side === "BUY" ? quote.ask : quote.bid
    const slDist = 20 * pipSize
    const tpDist = 45 * pipSize
    const newBox: RiskRewardBox = {
      id: `rr-${Date.now()}`,
      side,
      startTime: toUtcSec(lastBar.start_time_us),
      endTime: (toUtcSec(lastBar.start_time_us) + intervalSec * 14) as UTCTimestamp,
      entryPrice: Number(entry.toFixed(precision)),
      targetPrice: Number((side === "BUY" ? entry + tpDist : entry - tpDist).toFixed(precision)),
      stopPrice: Number((side === "BUY" ? entry - slDist : entry + slDist).toFixed(precision)),
      lotSize: Math.max(instrument.min_lot, Number(oneClickLot) || 0.1),
      pipValueUsd: 1.0,
    }
    setCustomBoxes((prev) => [...prev, newBox])
    setActiveTool("cursor")
  }

  const handleUpdateRrBox = React.useCallback(
    (updated: RiskRewardBox, commit: boolean) => {
      if (updated.positionId) {
        if (commit) {
          void onDragPositionTpSl(updated.positionId, updated.targetPrice, updated.stopPrice)
        }
        return
      }
      setCustomBoxes((prev) => {
        const exists = prev.some((b) => b.id === updated.id)
        return exists ? prev.map((b) => (b.id === updated.id ? updated : b)) : [...prev, updated]
      })
    },
    [onDragPositionTpSl],
  )

  const visibleSubpanes = activeIndicators.filter((i) => i.pane === "subpane" && i.visible)
  const bidParts = quote ? splitPipette(quote.bid, precision) : null
  const askParts = quote ? splitPipette(quote.ask, precision) : null

  const DRAWING_TOOLS: Array<{ id: DrawingTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "cursor", label: "Crosshair / Pilih", icon: Crosshair },
    { id: "trendline", label: "Trendline (2 klik)", icon: TrendingUp },
    { id: "hline", label: "Horizontal S/R (1 klik)", icon: Minus },
    { id: "arrow", label: "Arrow / Forecast (2 klik)", icon: ArrowUpRight },
    { id: "rect", label: "Supply/Demand Zone (2 klik)", icon: Square },
    { id: "fib", label: "Fibonacci Retracement (2 klik)", icon: GitBranch },
    { id: "long_box", label: "Long Position TP/SL Box", icon: TrendingUp },
    { id: "short_box", label: "Short Position TP/SL Box", icon: TrendingDown },
  ]

  return (
    <section
      aria-label="Full-Bleed Real-Time Forex Chart"
      className="flex h-full min-h-0 flex-1 flex-col bg-[#131722]"
    >
      {/* Slim Horizontally-Scrollable TradingView Top Chart Toolbar (Mobile-Friendly!) */}
      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-bn-line bg-bn-bg px-2 py-1.5 select-none">
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Symbol Selector Button -> Opens TradingView Symbol Search Modal (Image 5) */}
          <button
            type="button"
            onClick={onOpenSymbolModal}
            className="inline-flex h-7 items-center gap-1.5 rounded bg-bn-card px-2.5 text-[13px] font-bold text-bn-text transition-colors hover:bg-bn-card2"
            title="Cari / ganti pair trading (TradingView Symbol Search)"
          >
            <span>{instrument?.display_name ?? "EUR/USD"}</span>
            <ChevronDown className="h-3.5 w-3.5 text-bn-sub" />
          </button>

          <span className="h-4 w-[1px] bg-bn-line" />

          {/* Timeframes */}
          <div className="flex items-center gap-0.5 text-[11px]">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onSelectTimeframe(tf)}
                className={cn(
                  "rounded px-2 py-1 font-semibold transition-colors",
                  timeframe === tf
                    ? "bg-bn-card2 text-bn-yellow"
                    : "text-bn-sub hover:bg-bn-card hover:text-bn-text",
                )}
              >
                {tf}
              </button>
            ))}
          </div>

          <span className="h-4 w-[1px] bg-bn-line" />

          {/* Indicators (fx) Button */}
          <button
            type="button"
            onClick={onOpenIndicatorsModal}
            className="inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[11.5px] font-semibold text-bn-text transition-colors hover:bg-bn-card hover:text-bn-yellow"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-bn-yellow" />
            <span>Indicators</span>
            <span className="tnum rounded bg-bn-card2 px-1.5 text-[10px] text-bn-yellow">
              {activeIndicators.filter((i) => i.visible).length}
            </span>
          </button>

          {/* 1-Click TradingView Long / Short Risk-Reward Box Buttons */}
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => spawnQuickBox("BUY")}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#089981]/50 bg-[#089981]/15 px-2 text-[11px] font-semibold text-[#22ab94] hover:bg-[#089981]/25"
              title="Pasang kotak Long Position (Target Hijau / Stop Merah) langsung di chart"
            >
              <TrendingUp className="h-3 w-3" />
              <span>Long Box</span>
            </button>
            <button
              type="button"
              onClick={() => spawnQuickBox("SELL")}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#f23645]/50 bg-[#f23645]/15 px-2 text-[11px] font-semibold text-[#f87171] hover:bg-[#f23645]/25"
              title="Pasang kotak Short Position (Stop Merah / Target Hijau) langsung di chart"
            >
              <TrendingDown className="h-3 w-3" />
              <span>Short Box</span>
            </button>
          </div>
        </div>

        {/* Right: Zoom Controls + Real-Time Tick Stream Controls */}
        <div className="flex shrink-0 items-center gap-1 text-[11px] sm:gap-1.5">
          {/* Quick Zoom Out / Zoom In / Fit (works smoothly on laptop & phone!) */}
          <div className="flex items-center rounded border border-bn-line bg-bn-card p-0.5">
            <button
              type="button"
              onClick={() => zoomChartBy(0.72)}
              className="grid h-6 w-6 place-items-center rounded text-bn-sub hover:bg-bn-card2 hover:text-bn-text"
              title="Zoom Out (perkecil candle)"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => zoomChartBy(1.38)}
              className="grid h-6 w-6 place-items-center rounded text-bn-sub hover:bg-bn-card2 hover:text-bn-text"
              title="Zoom In (perbesar candle)"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetChartZoom}
              className="grid h-6 w-6 place-items-center rounded text-bn-sub hover:bg-bn-card2 hover:text-bn-yellow"
              title="Reset tampilan chart (Fit Content)"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onSetStreamPlayback({ paused: !streamPaused })}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded border px-2.5 font-semibold transition-colors",
              streamPaused
                ? "border-bn-yellow/50 bg-bn-yellow/10 text-bn-yellow"
                : "border-bn-green/40 bg-bn-green/10 text-bn-green",
            )}
            title={streamPaused ? "Lanjutkan aliran candle real-time" : "Jeda aliran candle real-time"}
          >
            {streamPaused ? (
              <Play className="h-3 w-3" />
            ) : (
              <span className="h-2 w-2 animate-pulse rounded-full bg-bn-green" />
            )}
            <span>{streamPaused ? "PAUSED" : "LIVE STREAM"}</span>
            {!streamPaused && <Pause className="h-3 w-3 opacity-70" />}
          </button>

          {/* Stream Speed Selector */}
          <div className="hidden items-center rounded bg-bn-card p-0.5 text-[10px] sm:flex">
            {([1, 3, 10] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => void onSetStreamPlayback({ speed: spd })}
                className={cn(
                  "rounded px-1.5 py-0.5 font-bold",
                  streamSpeed === spd ? "bg-bn-card2 text-bn-yellow" : "text-bn-sub hover:text-bn-text",
                )}
              >
                {spd}x
              </button>
            ))}
          </div>

          {isOfflineReplay && (
            <button
              type="button"
              onClick={() => void onStepReplay(1)}
              className="inline-flex h-7 items-center gap-1 rounded bg-bn-card px-2 font-medium text-bn-text hover:bg-bn-card2"
              title="Lompat maju 1 bar penuh"
            >
              <StepForward className="h-3 w-3 text-bn-yellow" />
              <span className="hidden sm:inline">+1 Bar</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Drawing Rail + Spacious Candlestick Canvas */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left Slim TradingView Drawing Toolbar (42px, collapsible) */}
        {showDrawingRail && (
          <div className="flex w-[42px] shrink-0 flex-col items-center gap-1 border-r border-bn-line bg-bn-bg py-2 select-none">
            {DRAWING_TOOLS.map((t) => {
              const Icon = t.icon
              const active = activeTool === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTool(t.id)}
                  title={t.label}
                  className={cn(
                    "grid h-8 w-8 place-items-center rounded transition-colors",
                    active
                      ? "bg-bn-yellow text-[#131722]"
                      : t.id === "long_box"
                        ? "text-[#22ab94] hover:bg-bn-card"
                        : t.id === "short_box"
                          ? "text-[#f23645] hover:bg-bn-card"
                          : "text-bn-sub hover:bg-bn-card hover:text-bn-text",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              )
            })}

            <div className="my-1 h-[1px] w-5 bg-bn-line" />

            <button
              type="button"
              onClick={() => setDrawings((prev) => prev.slice(0, -1))}
              title="Undo gambar terakhir"
              className="grid h-8 w-8 place-items-center rounded text-bn-sub hover:bg-bn-card hover:text-bn-text"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawings([])
                setCustomBoxes([])
              }}
              title="Bersihkan semua gambar & kotak"
              className="grid h-8 w-8 place-items-center rounded text-bn-sub hover:bg-bn-red/20 hover:text-bn-red"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Center Full-Bleed Chart Column */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* Active Candlestick Canvas + Floating One-Click + Drawings + Clean TP/SL Zones */}
          <div className="relative min-h-[260px] flex-1 bg-[#131722] sm:min-h-[420px]">
            <div ref={mainContainerRef} className="h-full w-full" />

            {/* Interactive Drawing & Clean Image-2 TP-SL Overlay */}
            <ChartDrawingOverlay
              chart={chartRef.current}
              candleSeries={candleSeriesRef.current}
              containerRef={mainContainerRef}
              barTimesSec={barTimesSec}
              intervalSec={intervalSec}
              activeTool={activeTool}
              onToolComplete={() => setActiveTool("cursor")}
              drawings={drawings}
              onAddDrawing={(d) => setDrawings((prev) => [...prev, d])}
              onDeleteDrawing={(id) => setDrawings((prev) => prev.filter((d) => d.id !== id))}
              onDeleteDrawingChain={(chainId) =>
                setDrawings((prev) => prev.filter((d) => d.chainId !== chainId))
              }
              rrBoxes={allRrBoxes}
              onChangeRrBox={handleUpdateRrBox}
              onDeleteRrBox={(id) => setCustomBoxes((prev) => prev.filter((b) => b.id !== id))}
              onExecuteRrBox={async (box) => {
                await onExecuteChartBox(box)
                setCustomBoxes((prev) => prev.filter((b) => b.id !== box.id))
              }}
              openPositions={openPositions}
              instrument={instrument}
              quote={quote}
              layoutNonce={layoutNonce}
            />

            {/* Floating Top-Left TradingView/MT5 One-Click SELL | Lot | BUY Widget (Image 2 & 6) */}
            {quote && instrument && bidParts && askParts && (
              <div className="pointer-events-auto absolute top-2.5 left-3 z-20 flex flex-col gap-1.5 select-none">
                <div className="flex items-stretch overflow-hidden rounded border border-bn-line/90 bg-bn-bg/92 shadow-lg backdrop-blur-xs">
                  <button
                    type="button"
                    onClick={() =>
                      void onOneClickOrder("SELL", Math.max(instrument.min_lot, Number(oneClickLot) || 0.1))
                    }
                    className="flex flex-col items-start bg-[#f23645]/90 px-2.5 py-1 text-white transition-opacity hover:opacity-95"
                    title="One-Click Paper Market SELL (Bid)"
                  >
                    <span className="text-[9px] font-bold tracking-wider uppercase opacity-90">SELL</span>
                    <span className="tnum font-mono text-[12px] leading-none font-bold">
                      {bidParts.main}
                      <span className="text-[14px]">{bidParts.pip}</span>
                      <sup className="text-[9px]">{bidParts.sub}</sup>
                    </span>
                  </button>

                  <div className="flex flex-col items-center justify-center bg-[#14161b] px-1.5">
                    <span className="tnum text-[9px] text-bn-sub">{quote.spread_pips.toFixed(1)}p</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={oneClickLot}
                      onChange={(e) => setOneClickLot(e.target.value)}
                      aria-label="Quick lot"
                      className="tnum w-11 bg-transparent text-center font-mono text-[11px] font-bold text-bn-yellow focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void onOneClickOrder("BUY", Math.max(instrument.min_lot, Number(oneClickLot) || 0.1))
                    }
                    className="flex flex-col items-end bg-[#2962ff]/95 px-2.5 py-1 text-white transition-opacity hover:opacity-95"
                    title="One-Click Paper Market BUY (Ask)"
                  >
                    <span className="text-[9px] font-bold tracking-wider uppercase opacity-90">BUY</span>
                    <span className="tnum font-mono text-[12px] leading-none font-bold">
                      {askParts.main}
                      <span className="text-[14px]">{askParts.pip}</span>
                      <sup className="text-[9px]">{askParts.sub}</sup>
                    </span>
                  </button>
                </div>

                {/* Compact Active Indicator Chips (hover to hide/remove) */}
                {activeIndicators.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    {activeIndicators.map((ind) => (
                      <span
                        key={ind.id}
                        className={cn(
                          "inline-flex items-center gap-1 rounded bg-bn-bg/80 px-1.5 py-0.5 backdrop-blur-xs",
                          !ind.visible && "opacity-45",
                        )}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ind.color }} />
                        <span className="text-bn-text/90">{ind.label}</span>
                        <button
                          type="button"
                          onClick={() => onToggleIndicatorVisibility(ind.id)}
                          className="text-bn-sub hover:text-bn-text"
                        >
                          {ind.visible ? <Eye className="h-2.5 w-2.5" /> : <EyeOff className="h-2.5 w-2.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveIndicator(ind.id)}
                          className="text-bn-sub hover:text-bn-red"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Active Drawing Hint Pill */}
            {activeTool !== "cursor" && (
              <div className="pointer-events-none absolute top-2.5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-bn-yellow/60 bg-bn-bg/90 px-3 py-1 text-[11px] font-semibold text-bn-yellow shadow-lg">
                {activeTool === "trendline" || activeTool === "arrow"
                  ? "Klik: sambung · Klik 2× / Esc: lepas"
                  : `${DRAWING_TOOLS.find((t) => t.id === activeTool)?.label} · Esc batal`}
              </div>
            )}

            {/* MT5-Style Floating Bottom Quick Action Bar (Compact & Phone-Safe) */}
            <div className="pointer-events-auto absolute bottom-2 left-1/2 z-20 flex max-w-[96%] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border border-bn-line bg-[#14161b]/95 px-2 py-1 text-[10.5px] whitespace-nowrap shadow-2xl backdrop-blur-xs select-none sm:bottom-3 sm:gap-1.5 sm:px-2.5 sm:py-1.5 sm:text-[11px]">
              <button
                type="button"
                onClick={() => setShowDrawingRail((v) => !v)}
                className="rounded-full bg-bn-card px-2.5 py-1 text-bn-sub hover:text-bn-text"
                title="Tampilkan / sembunyikan toolbar gambar kiri"
              >
                {showDrawingRail ? "Hide Tools" : "Draw Tools"}
              </button>
              <button
                type="button"
                onClick={() => spawnQuickBox("BUY")}
                className="rounded-full bg-[#089981]/25 px-2.5 py-1 font-bold text-[#22ab94] hover:bg-[#089981] hover:text-white"
              >
                + Long TP/SL
              </button>
              <button
                type="button"
                onClick={() => spawnQuickBox("SELL")}
                className="rounded-full bg-[#f23645]/25 px-2.5 py-1 font-bold text-[#f87171] hover:bg-[#f23645] hover:text-white"
              >
                + Short TP/SL
              </button>
              <button
                type="button"
                onClick={() => onOpenOrderTicket()}
                className="rounded-full bg-[#2962ff] px-3 py-1 font-bold text-white hover:opacity-90"
              >
                Order Ticket →
              </button>
            </div>
          </div>

          {/* Synchronized Oscillator Sub-Panes (RSI, MACD, ATR, etc.) */}
          {visibleSubpanes.map((ind) => (
            <IndicatorSubPane key={ind.id} indicator={ind} candles={candles} />
          ))}
        </div>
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
      height: 98,
      layout: {
        background: { type: ColorType.Solid, color: "#131722" },
        textColor: "#848e9c",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "rgba(43,49,57,0.45)" },
        horzLines: { color: "rgba(43,49,57,0.45)" },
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
              color: v >= 0 ? "rgba(8,153,129,0.55)" : "rgba(242,54,69,0.55)",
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
            color: "rgba(242,54,69,0.45)",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
          })
          line.createPriceLine({
            price: indicator.params.oversold ?? 30,
            color: "rgba(8,153,129,0.45)",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
          })
        }
      }
    }

    chart.timeScale().fitContent()

    const ro = new ResizeObserver(() => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth })
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      chart.remove()
    }
  }, [indicator, candles])

  return (
    <div className="relative border-t border-bn-line bg-[#131722]">
      <div className="pointer-events-none absolute top-1 left-3 z-10 flex items-center gap-1.5 text-[10px] font-semibold text-bn-sub">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: indicator.color }} />
        <span>{indicator.label}</span>
      </div>
      <div ref={containerRef} className="h-[98px] w-full" />
    </div>
  )
}
