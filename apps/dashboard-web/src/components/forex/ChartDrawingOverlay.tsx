import * as React from "react"
import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts"
import { Check, Trash2 } from "lucide-react"
import type { ForexSide, FxInstrumentMeta, FxQuote, OpenPositionLiveView } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

export type DrawingTool =
  | "cursor"
  | "trendline"
  | "hline"
  | "arrow"
  | "rect"
  | "fib"
  | "long_box"
  | "short_box"

export interface AnchorPoint {
  time: UTCTimestamp
  price: number
}

export interface ChartDrawing {
  id: string
  type: "trendline" | "hline" | "arrow" | "rect" | "fib"
  p1: AnchorPoint
  p2?: AnchorPoint
  color: string
}

export interface RiskRewardBox {
  id: string
  /** If tied to an active open position, dragging TP/SL calls PATCH /api/fx/positions/:id */
  positionId?: string
  side: ForexSide
  startTime: UTCTimestamp
  endTime: UTCTimestamp
  entryPrice: number
  targetPrice: number
  stopPrice: number
  lotSize: number
  pipValueUsd: number
}

interface ChartDrawingOverlayProps {
  chart: IChartApi | null
  candleSeries: ISeriesApi<"Candlestick"> | null
  containerRef: React.RefObject<HTMLDivElement>
  activeTool: DrawingTool
  onToolComplete: () => void
  drawings: ChartDrawing[]
  onAddDrawing: (d: ChartDrawing) => void
  onDeleteDrawing: (id: string) => void
  rrBoxes: RiskRewardBox[]
  onChangeRrBox: (box: RiskRewardBox, commitToBackend: boolean) => void
  onDeleteRrBox: (id: string) => void
  onExecuteRrBox: (box: RiskRewardBox) => Promise<void>
  openPositions: OpenPositionLiveView[]
  instrument: FxInstrumentMeta | null
  quote: FxQuote | null
  layoutNonce: number
}

const FIB_LEVELS = [
  { ratio: 0, label: "0.0%", color: "#848e9c" },
  { ratio: 0.236, label: "23.6%", color: "#f6465d" },
  { ratio: 0.382, label: "38.2%", color: "#f59e0b" },
  { ratio: 0.5, label: "50.0%", color: "#0ecb81" },
  { ratio: 0.618, label: "61.8%", color: "#38bdf8" },
  { ratio: 0.786, label: "78.6%", color: "#a855f7" },
  { ratio: 1, label: "100.0%", color: "#848e9c" },
]

/**
 * Interactive TradingView-grade Drawing & Long/Short Risk-Reward Position Box overlay.
 * Anchors every drawing & TP/SL box to real (time, price) coordinates so they pan & zoom
 * natively alongside candlesticks.
 */
export function ChartDrawingOverlay({
  chart,
  candleSeries,
  containerRef,
  activeTool,
  onToolComplete,
  drawings,
  onAddDrawing,
  onDeleteDrawing,
  rrBoxes,
  onChangeRrBox,
  onDeleteRrBox,
  onExecuteRrBox,
  openPositions,
  instrument,
  quote,
  layoutNonce,
}: ChartDrawingOverlayProps) {
  const [draftP1, setDraftP1] = React.useState<AnchorPoint | null>(null)
  const [hoverPt, setHoverPt] = React.useState<AnchorPoint | null>(null)
  const [selectedDrawingId, setSelectedDrawingId] = React.useState<string | null>(null)
  const [dragBox, setDragBox] = React.useState<{
    box: RiskRewardBox
    handle: "target" | "stop" | "entry" | "width"
  } | null>(null)

  const precision = instrument?.price_precision ?? 5
  const pipSize = instrument?.pip_size ?? 0.0001
  const lastChainClickRef = React.useRef<{ x: number; y: number; timeMs: number } | null>(null)

  // Reset active chain whenever user switches tool or presses Esc
  React.useEffect(() => {
    setDraftP1(null)
    setHoverPt(null)
    lastChainClickRef.current = null
  }, [activeTool])
  const openPosMap = React.useMemo(
    () => new Map(openPositions.map((p) => [p.position_id, p])),
    [openPositions],
  )

  const clientToAnchor = React.useCallback(
    (clientX: number, clientY: number): AnchorPoint | null => {
      const el = containerRef.current
      if (!el || !chart || !candleSeries) return null
      const rect = el.getBoundingClientRect()
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
      const y = Math.max(0, Math.min(rect.height, clientY - rect.top))
      const price = candleSeries.coordinateToPrice(y)
      if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null
      const rawTime = chart.timeScale().coordinateToTime(x)
      let time: UTCTimestamp
      if (typeof rawTime === "number") {
        time = rawTime as UTCTimestamp
      } else {
        // Fallback: interpolate logical bar time when clicking right whitespace margin
        const vr = chart.timeScale().getVisibleRange()
        if (vr && typeof vr.from === "number" && typeof vr.to === "number") {
          const ratio = rect.width > 0 ? x / rect.width : 0.7
          time = Math.round(vr.from + ratio * (vr.to - vr.from)) as UTCTimestamp
        } else {
          time = Math.floor(Date.now() / 1000) as UTCTimestamp
        }
      }
      return { time, price: Number(price.toFixed(precision)) }
    },
    [chart, candleSeries, containerRef, precision],
  )

  const anchorToXY = React.useCallback(
    (pt: AnchorPoint): { x: number; y: number } | null => {
      const el = containerRef.current
      if (!el || !chart || !candleSeries) return null
      const y = candleSeries.priceToCoordinate(pt.price)
      if (typeof y !== "number" || !Number.isFinite(y)) return null
      let x = chart.timeScale().timeToCoordinate(pt.time)
      if (x === null || !Number.isFinite(x)) {
        const vr = chart.timeScale().getVisibleRange()
        const w = el.clientWidth - 65
        if (vr && typeof vr.from === "number" && typeof vr.to === "number" && vr.to > vr.from) {
          x = ((pt.time - vr.from) / (vr.to - vr.from)) * w as typeof x
        } else {
          return null
        }
      }
      return { x: Number(x), y }
    },
    // layoutNonce intentionally triggers recalculation on zoom/pan/resize
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, candleSeries, containerRef, layoutNonce],
  )

  // Dragging TP / SL / Entry / Width handle on any Long/Short Risk-Reward Box
  React.useEffect(() => {
    if (!dragBox) return
    const onMove = (ev: PointerEvent) => {
      const pt = clientToAnchor(ev.clientX, ev.clientY)
      if (!pt) return
      const b = dragBox.box
      let next: RiskRewardBox = b
      if (dragBox.handle === "target") {
        const valid = b.side === "BUY" ? pt.price > b.entryPrice + pipSize : pt.price < b.entryPrice - pipSize
        if (valid) next = { ...b, targetPrice: pt.price }
      } else if (dragBox.handle === "stop") {
        const valid = b.side === "BUY" ? pt.price < b.entryPrice - pipSize : pt.price > b.entryPrice + pipSize
        if (valid) next = { ...b, stopPrice: pt.price }
      } else if (dragBox.handle === "entry" && !b.positionId) {
        const delta = pt.price - b.entryPrice
        next = {
          ...b,
          entryPrice: pt.price,
          targetPrice: Number((b.targetPrice + delta).toFixed(precision)),
          stopPrice: Number((b.stopPrice + delta).toFixed(precision)),
        }
      } else if (dragBox.handle === "width") {
        if (pt.time > b.startTime) {
          next = { ...b, endTime: pt.time }
        }
      }
      setDragBox((prev) => (prev ? { ...prev, box: next } : null))
      onChangeRrBox(next, false)
    }

    const onUp = () => {
      const finalBox = dragBox.box
      setDragBox(null)
      onChangeRrBox(finalBox, true)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
  }, [dragBox, clientToAnchor, pipSize, precision, onChangeRrBox])

  const handleCanvasClick = (ev: React.MouseEvent) => {
    if (activeTool === "cursor") return
    const pt = clientToAnchor(ev.clientX, ev.clientY)
    if (!pt) return

    if (activeTool === "hline") {
      onAddDrawing({
        id: `drw-${Date.now()}`,
        type: "hline",
        p1: pt,
        color: "#38bdf8",
      })
      onToolComplete()
      return
    }

    if (activeTool === "long_box" || activeTool === "short_box") {
      const isLong = activeTool === "long_box"
      const vr = chart?.timeScale().getVisibleRange()
      const span =
        vr && typeof vr.from === "number" && typeof vr.to === "number"
          ? Math.max(3600, Math.round((vr.to - vr.from) * 0.22))
          : 14_400
      const slDist = 20 * pipSize
      const tpDist = 45 * pipSize
      const newBox: RiskRewardBox = {
        id: `rr-${Date.now()}`,
        side: isLong ? "BUY" : "SELL",
        startTime: pt.time,
        endTime: (pt.time + span) as UTCTimestamp,
        entryPrice: pt.price,
        targetPrice: Number((isLong ? pt.price + tpDist : pt.price - tpDist).toFixed(precision)),
        stopPrice: Number((isLong ? pt.price - slDist : pt.price + slDist).toFixed(precision)),
        lotSize: 0.1,
        pipValueUsd: 1.0,
      }
      onChangeRrBox(newBox, false)
      onToolComplete()
      return
    }

    // Continuous chained drawing for Trendline & Arrow:
    // Click 1 sets start; each next single click locks segment & chains from that endpoint;
    // Double-click at the same spot (or Esc / right-click) releases cleanly!
    if (activeTool === "trendline" || activeTool === "arrow") {
      const nowMs = Date.now()
      const prevClick = lastChainClickRef.current
      const distPx = prevClick ? Math.hypot(ev.clientX - prevClick.x, ev.clientY - prevClick.y) : Infinity
      const isDoubleClickSameSpot =
        Boolean(draftP1 && prevClick) && distPx < 10 && nowMs - (prevClick?.timeMs ?? 0) < 450

      if (isDoubleClickSameSpot) {
        setDraftP1(null)
        setHoverPt(null)
        lastChainClickRef.current = null
        onToolComplete()
        return
      }

      lastChainClickRef.current = { x: ev.clientX, y: ev.clientY, timeMs: nowMs }

      if (!draftP1) {
        setDraftP1(pt)
        setHoverPt(pt)
      } else {
        onAddDrawing({
          id: `drw-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          type: activeTool,
          p1: draftP1,
          p2: pt,
          color: activeTool === "trendline" ? "#fcd535" : "#38bdf8",
        })
        // Chain next segment immediately from the clicked endpoint!
        setDraftP1(pt)
        setHoverPt(pt)
      }
      return
    }

    // 2-point tools: rect, fib
    if (!draftP1) {
      setDraftP1(pt)
    } else {
      onAddDrawing({
        id: `drw-${Date.now()}`,
        type: activeTool,
        p1: draftP1,
        p2: pt,
        color: "#a855f7",
      })
      setDraftP1(null)
      setHoverPt(null)
      onToolComplete()
    }
  }

  const handleCanvasDoubleClick = (ev: React.MouseEvent) => {
    if (activeTool === "trendline" || activeTool === "arrow") {
      ev.stopPropagation()
      setDraftP1(null)
      setHoverPt(null)
      lastChainClickRef.current = null
      onToolComplete()
    }
  }

  const handleCanvasContextMenu = (ev: React.MouseEvent) => {
    if (activeTool !== "cursor") {
      ev.preventDefault()
      setDraftP1(null)
      setHoverPt(null)
      onToolComplete()
    }
  }

  const handleCanvasMove = (ev: React.MouseEvent) => {
    if (activeTool === "cursor" || !draftP1) return
    const pt = clientToAnchor(ev.clientX, ev.clientY)
    if (pt) setHoverPt(pt)
  }

  const widthPx = containerRef.current?.clientWidth ?? 800
  const heightPx = containerRef.current?.clientHeight ?? 480

  const renderDrawing = (d: ChartDrawing, isPreview = false) => {
    const a = anchorToXY(d.p1)
    if (!a) return null
    const interactive = !isPreview && activeTool === "cursor"
    const gClass = interactive ? "pointer-events-auto cursor-pointer" : "pointer-events-none"

    if (d.type === "hline") {
      return (
        <g
          key={d.id}
          className={gClass}
          onClick={(e) => {
            if (!interactive) return
            e.stopPropagation()
            setSelectedDrawingId(selectedDrawingId === d.id ? null : d.id)
          }}
        >
          <line
            x1={0}
            y1={a.y}
            x2={widthPx - 60}
            y2={a.y}
            stroke={d.color}
            strokeWidth={selectedDrawingId === d.id ? 2 : 1.3}
          />
          <rect x={widthPx - 135} y={a.y - 10} width={72} height={18} rx={2} fill={d.color} />
          <text
            x={widthPx - 99}
            y={a.y + 3}
            textAnchor="middle"
            className="tnum fill-[#131722] text-[10px] font-bold"
          >
            {d.p1.price.toFixed(precision)}
          </text>
        </g>
      )
    }

    const b = d.p2 ? anchorToXY(d.p2) : null
    if (!b) return null

    if (d.type === "trendline" || d.type === "arrow") {
      const markerId = `arrow-${d.id}`
      return (
        <g
          key={d.id}
          opacity={isPreview ? 0.75 : 1}
          className={gClass}
          onClick={(e) => {
            if (!interactive) return
            e.stopPropagation()
            setSelectedDrawingId(selectedDrawingId === d.id ? null : d.id)
          }}
        >
          {d.type === "arrow" && (
            <defs>
              <marker
                id={markerId}
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path d="M0,0 L8,4 L0,8 Z" fill={d.color} />
              </marker>
            </defs>
          )}
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={d.color}
            strokeWidth={selectedDrawingId === d.id ? 2.5 : 1.8}
            markerEnd={d.type === "arrow" ? `url(#${markerId})` : undefined}
          />
          <circle cx={a.x} cy={a.y} r={3.5} fill="#131722" stroke={d.color} strokeWidth={1.5} />
          <circle cx={b.x} cy={b.y} r={3.5} fill="#131722" stroke={d.color} strokeWidth={1.5} />
        </g>
      )
    }

    if (d.type === "rect") {
      const rx = Math.min(a.x, b.x)
      const ry = Math.min(a.y, b.y)
      const rw = Math.max(4, Math.abs(b.x - a.x))
      const rh = Math.max(4, Math.abs(b.y - a.y))
      return (
        <g
          key={d.id}
          opacity={isPreview ? 0.65 : 1}
          className={gClass}
          onClick={(e) => {
            if (!interactive) return
            e.stopPropagation()
            setSelectedDrawingId(selectedDrawingId === d.id ? null : d.id)
          }}
        >
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill="rgba(168,85,247,0.14)"
            stroke={d.color}
            strokeWidth={1.3}
          />
        </g>
      )
    }

    if (d.type === "fib") {
      const x1 = Math.min(a.x, b.x)
      const x2 = Math.max(a.x, b.x)
      const pStart = d.p1.price
      const pEnd = d.p2!.price
      return (
        <g key={d.id} opacity={isPreview ? 0.75 : 1} className="pointer-events-none">
          {FIB_LEVELS.map((lvl) => {
            const p = pEnd + (pStart - pEnd) * lvl.ratio
            const y = candleSeries?.priceToCoordinate(p)
            if (typeof y !== "number" || !Number.isFinite(y)) return null
            return (
              <g key={lvl.label}>
                <line
                  x1={x1}
                  y1={y}
                  x2={Math.max(x2, x1 + 120)}
                  y2={y}
                  stroke={lvl.color}
                  strokeWidth={1}
                  strokeDasharray="3 2"
                />
                <text x={x1 + 4} y={y - 3} className="tnum text-[9.5px]" fill={lvl.color}>
                  {lvl.label} ({p.toFixed(precision)})
                </text>
              </g>
            )
          })}
        </g>
      )
    }
    return null
  }

  return (
    <div
      onClick={handleCanvasClick}
      onDoubleClick={handleCanvasDoubleClick}
      onContextMenu={handleCanvasContextMenu}
      onMouseMove={handleCanvasMove}
      className={cn(
        "absolute inset-0 z-10 overflow-hidden",
        activeTool === "cursor" ? "pointer-events-none" : "pointer-events-auto cursor-crosshair",
      )}
    >
      {/* Vector Layer for Trendlines, H-Lines, Arrows, Rectangles, & Fibonacci */}
      <svg width={widthPx} height={heightPx} className="absolute inset-0">
        {drawings.map((d) => renderDrawing(d))}
        {draftP1 &&
          hoverPt &&
          activeTool !== "cursor" &&
          activeTool !== "hline" &&
          activeTool !== "long_box" &&
          activeTool !== "short_box" &&
          renderDrawing(
            {
              id: "preview",
              type: activeTool,
              p1: draftP1,
              p2: hoverPt,
              color:
                activeTool === "trendline"
                  ? "#fcd535"
                  : activeTool === "arrow"
                    ? "#38bdf8"
                    : "#a855f7",
            },
            true,
          )}
      </svg>

      {/* Delete chip for selected drawing */}
      {selectedDrawingId && (
        <button
          type="button"
          onClick={() => {
            onDeleteDrawing(selectedDrawingId)
            setSelectedDrawingId(null)
          }}
          className="pointer-events-auto absolute top-12 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-1 rounded bg-bn-red px-2.5 py-1 text-[11px] font-bold text-white shadow-lg"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Hapus Garis Terpilih</span>
        </button>
      )}

      {/* Exact TradingView Long / Short Risk-Reward Position Boxes (Images 1 & 7) */}
      {rrBoxes.map((rawBox) => {
        const box = dragBox?.box.id === rawBox.id ? dragBox.box : rawBox
        const pEntry = anchorToXY({ time: box.startTime, price: box.entryPrice })
        const pTarget = anchorToXY({ time: box.endTime, price: box.targetPrice })
        const pStop = anchorToXY({ time: box.endTime, price: box.stopPrice })
        if (!pEntry || !pTarget || !pStop) return null

        const left = Math.max(8, Math.min(pEntry.x, widthPx - 260))
        const boxWidth = Math.max(170, Math.min(widthPx - left - 70, Math.abs(pTarget.x - pEntry.x)))
        const entryY = pEntry.y
        const targetY = pTarget.y
        const stopY = pStop.y

        const targetTop = Math.min(entryY, targetY)
        const targetH = Math.max(8, Math.abs(targetY - entryY))
        const stopTop = Math.min(entryY, stopY)
        const stopH = Math.max(8, Math.abs(stopY - entryY))

        const tpDiff = Math.abs(box.targetPrice - box.entryPrice)
        const slDiff = Math.abs(box.entryPrice - box.stopPrice)
        const tpPips = tpDiff / pipSize
        const slPips = slDiff / pipSize
        const tpPct = box.entryPrice > 0 ? (tpDiff / box.entryPrice) * 100 : 0
        const slPct = box.entryPrice > 0 ? (slDiff / box.entryPrice) * 100 : 0
        const tpUsd = tpPips * box.pipValueUsd
        const slUsd = slPips * box.pipValueUsd
        const rr = slPips > 0 ? tpPips / slPips : 0

        const livePos = box.positionId ? openPosMap.get(box.positionId) : null
        const liveMark = quote ? (box.side === "BUY" ? quote.bid : quote.ask) : box.entryPrice
        const livePnl =
          livePos?.floating_pnl_usd ??
          ((box.side === "BUY" ? liveMark - box.entryPrice : box.entryPrice - liveMark) / pipSize) *
            box.pipValueUsd

        return (
          <div key={box.id} className="pointer-events-none absolute inset-0">
            {/* Green Profit Target Zone */}
            <div
              style={{ left, top: targetTop, width: boxWidth, height: targetH }}
              className="absolute border border-[#089981]/60 bg-[#089981]/22"
            />

            {/* Red Stop Loss Zone */}
            <div
              style={{ left, top: stopTop, width: boxWidth, height: stopH }}
              className="absolute border border-[#f23645]/60 bg-[#f23645]/22"
            />

            {/* Target Label Pill + Draggable Handle */}
            <div
              style={{
                left,
                top: box.side === "BUY" ? Math.max(4, targetY - 24) : targetY + 4,
              }}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                setDragBox({ box, handle: "target" })
              }}
              className="tnum pointer-events-auto absolute z-20 flex cursor-ns-resize items-center gap-1.5 rounded bg-[#089981] px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-white shadow-md select-none"
              title="Seret atas/bawah untuk mengubah Take Profit"
            >
              <span className="h-2.5 w-2.5 rounded-full border-2 border-white bg-[#131722]" />
              <span>
                Target: {tpDiff.toFixed(precision)} ({tpPct.toFixed(2)}%) {tpPips.toFixed(1)}p,
                Amount: +${tpUsd.toFixed(2)}
              </span>
            </div>

            {/* Middle Entry + Open P&L + Risk/Reward Ratio Pill */}
            <div
              style={{ left: left + 10, top: entryY - 19 }}
              onPointerDown={(e) => {
                if (box.positionId) return
                e.stopPropagation()
                e.preventDefault()
                setDragBox({ box, handle: "entry" })
              }}
              className={cn(
                "tnum pointer-events-auto absolute z-20 flex items-center gap-2 rounded border border-[#22ab94]/80 bg-[#0e7463]/95 px-2.5 py-1 text-[10.5px] font-semibold text-white shadow-lg select-none",
                !box.positionId && "cursor-ns-resize",
              )}
            >
              <div className="leading-tight">
                <div>
                  Open P&amp;L: {livePnl >= 0 ? "+" : "-"}${Math.abs(livePnl).toFixed(2)}, Qty:{" "}
                  {box.lotSize.toFixed(2)} lot
                </div>
                <div className="text-[#d1fae5]">Risk/Reward Ratio: {rr.toFixed(2)}</div>
              </div>

              {!box.positionId && (
                <div className="flex items-center gap-1 border-l border-white/25 pl-2">
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      void onExecuteRrBox(box)
                    }}
                    className="inline-flex items-center gap-1 rounded bg-[#fcd535] px-2 py-1 text-[10px] font-bold text-[#131722] hover:opacity-90"
                    title="Eksekusi kotak ini langsung menjadi Paper Order"
                  >
                    <Check className="h-3 w-3" />
                    <span>Place {box.side}</span>
                  </button>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      onDeleteRrBox(box.id)
                    }}
                    className="rounded bg-black/30 p-1 text-white/80 hover:bg-bn-red hover:text-white"
                    title="Hapus kotak posisi"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {/* Right Edge Width Resize Circle Handle */}
            <div
              style={{ left: left + boxWidth - 5, top: entryY - 5 }}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                setDragBox({ box, handle: "width" })
              }}
              className="pointer-events-auto absolute z-20 h-3 w-3 cursor-ew-resize rounded-full border-2 border-[#38bdf8] bg-[#131722]"
              title="Seret kiri/kanan untuk melebarkan kotak"
            />

            {/* Stop Loss Label Pill + Draggable Handle */}
            <div
              style={{
                left,
                top: box.side === "BUY" ? stopY + 4 : Math.max(4, stopY - 24),
              }}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                setDragBox({ box, handle: "stop" })
              }}
              className="tnum pointer-events-auto absolute z-20 flex cursor-ns-resize items-center gap-1.5 rounded bg-[#f23645] px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-white shadow-md select-none"
              title="Seret atas/bawah untuk mengubah Stop Loss"
            >
              <span className="h-2.5 w-2.5 rounded-full border-2 border-white bg-[#131722]" />
              <span>
                Stop: {slDiff.toFixed(precision)} ({slPct.toFixed(2)}%) {slPips.toFixed(1)}p,
                Amount: -${slUsd.toFixed(2)}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
