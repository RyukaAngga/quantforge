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
  /** Shared ID across segments drawn in one continuous Arrow / Trendline chain */
  chainId?: string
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
  targetPrice: number | null
  stopPrice: number | null
  lotSize: number
  pipValueUsd: number
}

interface ChartDrawingOverlayProps {
  chart: IChartApi | null
  candleSeries: ISeriesApi<"Candlestick"> | null
  containerRef: React.RefObject<HTMLDivElement>
  /** Ordered bar start timestamps (UTC seconds) for exact future/off-screen pixel extrapolation */
  barTimesSec: number[]
  intervalSec: number
  activeTool: DrawingTool
  onToolComplete: () => void
  drawings: ChartDrawing[]
  onAddDrawing: (d: ChartDrawing) => void
  onDeleteDrawing: (id: string) => void
  onDeleteDrawingChain: (chainId: string) => void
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
  { ratio: 0.382, label: "38.2%", color: "#fcd535" },
  { ratio: 0.5, label: "50.0%", color: "#0ecb81" },
  { ratio: 0.618, label: "61.8%", color: "#38bdf8" },
  { ratio: 0.786, label: "78.6%", color: "#a855f7" },
  { ratio: 1, label: "100.0%", color: "#848e9c" },
]

/**
 * Interactive Chart Drawing & Clean TP/SL Risk-Reward Overlay:
 * - True time-anchored coordinates (stays 100% locked to entry candle during scroll/zoom — zero sticky drift!)
 * - Clean Image-2 TradingView TP/SL Box (translucent emerald/crimson zones + crisp right-side labels, ZERO chunky pills covering candles!)
 * - Continuous chained Arrow & Trendline drawing with BOTH "Hapus 1 Garis" and "Hapus Rantai (N)" delete options
 */
export function ChartDrawingOverlay({
  chart,
  candleSeries,
  containerRef,
  barTimesSec,
  intervalSec,
  activeTool,
  onToolComplete,
  drawings,
  onAddDrawing,
  onDeleteDrawing,
  onDeleteDrawingChain,
  rrBoxes,
  onChangeRrBox,
  onDeleteRrBox,
  onExecuteRrBox,
  openPositions,
  instrument,
  quote: _quote,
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
  const activeChainIdRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    setDraftP1(null)
    setHoverPt(null)
    lastChainClickRef.current = null
    activeChainIdRef.current = null
  }, [activeTool])

  const openPosMap = React.useMemo(
    () => new Map(openPositions.map((p) => [p.position_id, p])),
    [openPositions],
  )

  /**
   * Compute exact pixel-per-bar scale from lightweight-charts logical coordinates so
   * timestamps in right-margin whitespace OR scrolled off-screen map to their exact true X pixel!
   */
  const timeToExactX = React.useCallback(
    (timeSec: number): number | null => {
      if (!chart || barTimesSec.length === 0) return null
      const ts = chart.timeScale()

      // 1. Direct exact coordinate if timestamp matches an existing bar
      const direct = ts.timeToCoordinate(timeSec as UTCTimestamp)
      if (typeof direct === "number" && Number.isFinite(direct)) {
        return direct
      }

      // 2. Logical-index interpolation/extrapolation using real barTimesSec
      const lastIdx = barTimesSec.length - 1
      const lastTime = barTimesSec[lastIdx]
      const firstTime = barTimesSec[0]
      const step = Math.max(60, intervalSec)

      let logical: number
      if (timeSec >= lastTime) {
        logical = lastIdx + (timeSec - lastTime) / step
      } else if (timeSec <= firstTime) {
        logical = (timeSec - firstTime) / step
      } else {
        // Binary search nearest surrounding bar
        let lo = 0
        let hi = lastIdx
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1
          if (barTimesSec[mid] <= timeSec) lo = mid
          else hi = mid
        }
        const span = Math.max(1, barTimesSec[hi] - barTimesSec[lo])
        logical = lo + (timeSec - barTimesSec[lo]) / span
      }

      const coord = ts.logicalToCoordinate(logical as Parameters<typeof ts.logicalToCoordinate>[0])
      if (typeof coord === "number" && Number.isFinite(coord)) {
        return coord
      }
      return null
    },
    // layoutNonce intentionally forces fresh projection on scroll/zoom/resize
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, barTimesSec, intervalSec, layoutNonce],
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

      const ts = chart.timeScale()
      const rawTime = ts.coordinateToTime(x)
      let time: UTCTimestamp
      if (typeof rawTime === "number") {
        time = rawTime as UTCTimestamp
      } else {
        const logical = ts.coordinateToLogical(x)
        const lastIdx = barTimesSec.length - 1
        const step = Math.max(60, intervalSec)
        if (typeof logical === "number" && Number.isFinite(logical) && lastIdx >= 0) {
          if (logical >= lastIdx) {
            time = Math.round(barTimesSec[lastIdx] + (logical - lastIdx) * step) as UTCTimestamp
          } else if (logical <= 0) {
            time = Math.round(barTimesSec[0] + logical * step) as UTCTimestamp
          } else {
            const lo = Math.floor(logical)
            const hi = Math.min(lastIdx, lo + 1)
            const frac = logical - lo
            time = Math.round(barTimesSec[lo] + frac * (barTimesSec[hi] - barTimesSec[lo])) as UTCTimestamp
          }
        } else {
          time = Math.floor(Date.now() / 1000) as UTCTimestamp
        }
      }
      return { time, price: Number(price.toFixed(precision)) }
    },
    [chart, candleSeries, containerRef, barTimesSec, intervalSec, precision],
  )

  const anchorToXY = React.useCallback(
    (pt: AnchorPoint): { x: number; y: number } | null => {
      if (!candleSeries) return null
      const y = candleSeries.priceToCoordinate(pt.price)
      if (typeof y !== "number" || !Number.isFinite(y)) return null
      const x = timeToExactX(pt.time)
      if (x === null) return null
      return { x, y }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [candleSeries, timeToExactX, layoutNonce],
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
          targetPrice: b.targetPrice !== null ? Number((b.targetPrice + delta).toFixed(precision)) : null,
          stopPrice: b.stopPrice !== null ? Number((b.stopPrice + delta).toFixed(precision)) : null,
        }
      } else if (dragBox.handle === "width") {
        if (pt.time > b.startTime + Math.max(60, intervalSec)) {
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
  }, [dragBox, clientToAnchor, pipSize, precision, intervalSec, onChangeRrBox])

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
      const span = Math.max(60, intervalSec) * 16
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

    // Continuous chained drawing for Trendline & Arrow with shared chainId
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
        activeChainIdRef.current = null
        onToolComplete()
        return
      }

      lastChainClickRef.current = { x: ev.clientX, y: ev.clientY, timeMs: nowMs }

      if (!draftP1) {
        activeChainIdRef.current = `chain-${nowMs}-${Math.random().toString(36).slice(2, 6)}`
        setDraftP1(pt)
        setHoverPt(pt)
      } else {
        const cid = activeChainIdRef.current ?? `chain-${nowMs}`
        activeChainIdRef.current = cid
        onAddDrawing({
          id: `drw-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          chainId: cid,
          type: activeTool,
          p1: draftP1,
          p2: pt,
          color: activeTool === "trendline" ? "#fcd535" : "#38bdf8",
        })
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
      activeChainIdRef.current = null
      onToolComplete()
    }
  }

  const handleCanvasContextMenu = (ev: React.MouseEvent) => {
    if (activeTool !== "cursor") {
      ev.preventDefault()
      setDraftP1(null)
      setHoverPt(null)
      lastChainClickRef.current = null
      activeChainIdRef.current = null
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
  const plotRightPx = Math.max(120, widthPx - 68)

  const selectedDrawing = React.useMemo(
    () => drawings.find((d) => d.id === selectedDrawingId) ?? null,
    [drawings, selectedDrawingId],
  )
  const selectedChainCount = React.useMemo(() => {
    if (!selectedDrawing?.chainId) return 0
    return drawings.filter((d) => d.chainId === selectedDrawing.chainId).length
  }, [drawings, selectedDrawing])

  const renderDrawing = (d: ChartDrawing, isPreview = false) => {
    const a = anchorToXY(d.p1)
    if (!a) return null
    const interactive = !isPreview && activeTool === "cursor"
    const gClass = interactive ? "pointer-events-auto cursor-pointer" : "pointer-events-none"
    const isHighlighted =
      selectedDrawingId === d.id ||
      Boolean(selectedDrawing?.chainId && d.chainId === selectedDrawing.chainId)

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
            x2={plotRightPx}
            y2={a.y}
            stroke={d.color}
            strokeWidth={isHighlighted ? 2.2 : 1.3}
          />
          <rect x={plotRightPx - 74} y={a.y - 9} width={72} height={18} rx={2} fill={d.color} />
          <text
            x={plotRightPx - 38}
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
          {/* Wider transparent hit target in cursor mode so selecting lines is effortless */}
          {interactive && (
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={12} />
          )}
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={d.color}
            strokeWidth={isHighlighted ? 2.6 : 1.8}
            markerEnd={d.type === "arrow" ? `url(#${markerId})` : undefined}
          />
          <circle cx={a.x} cy={a.y} r={3} fill="#131722" stroke={d.color} strokeWidth={1.5} />
          <circle cx={b.x} cy={b.y} r={3} fill="#131722" stroke={d.color} strokeWidth={1.5} />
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
            strokeWidth={isHighlighted ? 2 : 1.2}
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
      {/* Clipped Plot Area (stops cleanly before right price axis!) */}
      <div
        className="pointer-events-none absolute top-0 bottom-0 left-0 overflow-hidden"
        style={{ width: plotRightPx }}
      >
        {/* Vector Layer for Trendlines, H-Lines, Arrows, Rectangles, & Fibonacci */}
        <svg width={plotRightPx} height={heightPx} className="absolute inset-0">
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

        {/* Clean Image-2 Style Long / Short TP-SL Zones (True Time-Anchored, Zero Candle Obstruction!) */}
        {rrBoxes.map((rawBox) => {
          const box = dragBox?.box.id === rawBox.id ? dragBox.box : rawBox
          const x1 = timeToExactX(box.startTime)
          const x2 = timeToExactX(box.endTime)
          const entryY = candleSeries?.priceToCoordinate(box.entryPrice) ?? null
          if (x1 === null || x2 === null || entryY === null || !Number.isFinite(entryY)) return null

          const left = Math.min(x1, x2)
          const right = Math.max(x1, x2)
          const boxWidth = Math.max(24, right - left)

          // Completely off-screen horizontally -> skip
          if (right < -40 || left > plotRightPx + 40) return null

          const targetY =
            box.targetPrice !== null ? candleSeries?.priceToCoordinate(box.targetPrice) ?? null : null
          const stopY =
            box.stopPrice !== null ? candleSeries?.priceToCoordinate(box.stopPrice) ?? null : null

          const hasTp = targetY !== null && Number.isFinite(targetY) && box.targetPrice !== null
          const hasSl = stopY !== null && Number.isFinite(stopY) && box.stopPrice !== null

          const tpDiff = box.targetPrice !== null ? Math.abs(box.targetPrice - box.entryPrice) : 0
          const slDiff = box.stopPrice !== null ? Math.abs(box.entryPrice - box.stopPrice) : 0
          const tpPips = tpDiff / pipSize
          const slPips = slDiff / pipSize
          const tpUsd = tpPips * box.pipValueUsd
          const slUsd = slPips * box.pipValueUsd
          const rr = hasTp && hasSl && slPips > 0 ? tpPips / slPips : null

          const livePos = box.positionId ? openPosMap.get(box.positionId) : null
          const livePnl = livePos ? livePos.floating_pnl_usd : null

          // Put right-side labels just outside the right edge of the box (exact Image-2 aesthetic!)
          const labelLeft = Math.min(right + 6, plotRightPx - 128)
          const isDraft = !box.positionId
          const topMostY = Math.min(
            entryY,
            hasTp ? targetY! : entryY,
            hasSl ? stopY! : entryY,
          )
          const bottomMostY = Math.max(
            entryY,
            hasTp ? targetY! : entryY,
            hasSl ? stopY! : entryY,
          )

          return (
            <div key={box.id} className="group pointer-events-none absolute inset-0 select-none">
              {/* Emerald Target Zone (Translucent, zero heavy fill!) */}
              {hasTp && (
                <>
                  <div
                    style={{
                      left,
                      top: Math.min(entryY, targetY!),
                      width: boxWidth,
                      height: Math.max(2, Math.abs(targetY! - entryY)),
                    }}
                    className="pointer-events-none absolute bg-[#089981]/18"
                  />
                  {/* Subtle 1:1 mid-target dashed guide line like Image 2 */}
                  {Math.abs(targetY! - entryY) > 36 && (
                    <div
                      style={{
                        left,
                        top: (entryY + targetY!) / 2,
                        width: boxWidth,
                      }}
                      className="pointer-events-none absolute border-t border-dashed border-[#089981]/35"
                    />
                  )}
                  {/* Crisp Target Border Line + Draggable Hit Strip */}
                  <div
                    style={{ left, top: targetY! - 5, width: boxWidth, height: 10 }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      setDragBox({ box, handle: "target" })
                    }}
                    className="pointer-events-auto absolute flex cursor-ns-resize items-center"
                    title="Tarik garis untuk mengubah Take Profit"
                  >
                    <div className="h-[1.25px] w-full bg-[#089981]/85" />
                    <span className="absolute -left-1 h-2.5 w-2.5 rounded-full border border-[#089981] bg-[#131722] opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  {/* Compact Image-2 Right-Side Target Text (NEVER covers candles!) */}
                  <div
                    style={{ left: labelLeft, top: targetY! - 7 }}
                    className="tnum pointer-events-none absolute font-mono text-[10px] leading-tight whitespace-nowrap text-[#22ab94]"
                  >
                    TP {box.targetPrice!.toFixed(precision)} (+${tpUsd.toFixed(2)})
                  </div>
                </>
              )}

              {/* Crimson Stop Zone (Translucent, zero heavy fill!) */}
              {hasSl && (
                <>
                  <div
                    style={{
                      left,
                      top: Math.min(entryY, stopY!),
                      width: boxWidth,
                      height: Math.max(2, Math.abs(stopY! - entryY)),
                    }}
                    className="pointer-events-none absolute bg-[#f23645]/18"
                  />
                  {/* Crisp Stop Border Line + Draggable Hit Strip */}
                  <div
                    style={{ left, top: stopY! - 5, width: boxWidth, height: 10 }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      setDragBox({ box, handle: "stop" })
                    }}
                    className="pointer-events-auto absolute flex cursor-ns-resize items-center"
                    title="Tarik garis untuk mengubah Stop Loss"
                  >
                    <div className="h-[1.25px] w-full bg-[#f23645]/85" />
                    <span className="absolute -left-1 h-2.5 w-2.5 rounded-full border border-[#f23645] bg-[#131722] opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  {/* Compact Image-2 Right-Side Stop Text */}
                  <div
                    style={{ left: labelLeft, top: stopY! - 7 }}
                    className="tnum pointer-events-none absolute font-mono text-[10px] leading-tight whitespace-nowrap text-[#f87171]"
                  >
                    Stop {box.stopPrice!.toFixed(precision)} (-${slUsd.toFixed(2)})
                  </div>
                </>
              )}

              {/* Crisp Entry Separator Line (Draggable for draft boxes) */}
              <div
                style={{ left, top: entryY - 5, width: boxWidth, height: 10 }}
                onPointerDown={(e) => {
                  if (isDraft) {
                    e.stopPropagation()
                    setDragBox({ box, handle: "entry" })
                  }
                }}
                className={cn(
                  "absolute flex items-center",
                  isDraft ? "pointer-events-auto cursor-move" : "pointer-events-none",
                )}
                title={isDraft ? "Tarik garis entry untuk memindahkan kotak" : undefined}
              >
                <div className="h-[1.25px] w-full bg-white/55" />
              </div>

              {/* Right-edge Width Resize Handle */}
              <div
                style={{
                  left: right - 4,
                  top: topMostY,
                  width: 8,
                  height: Math.max(16, bottomMostY - topMostY),
                }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  setDragBox({ box, handle: "width" })
                }}
                className="pointer-events-auto absolute cursor-ew-resize"
                title="Tarik kanan/kiri untuk mengatur lebar kotak"
              />

              {/* Compact Image-2 Side Info Block (Sits cleanly beside Entry, NEVER blocks candles!) */}
              <div
                style={{ left: labelLeft, top: entryY - 14 }}
                className="tnum pointer-events-none absolute rounded bg-[#131722]/75 px-1.5 py-0.5 font-mono text-[9.5px] leading-[1.3] text-[#d1d4dc]"
              >
                <div className="font-bold">
                  {box.side === "BUY" ? "LONG" : "SHORT"} {box.lotSize.toFixed(2)}
                  {rr !== null ? ` · 1:${rr.toFixed(2)}` : ""}
                </div>
                {livePnl !== null ? (
                  <div className={livePnl >= 0 ? "text-[#22ab94]" : "text-[#f87171]"}>
                    P&amp;L {livePnl >= 0 ? "+" : "-"}${Math.abs(livePnl).toFixed(2)}
                  </div>
                ) : (
                  <div className="text-bn-sub">Entry {box.entryPrice.toFixed(precision)}</div>
                )}
              </div>

              {/* Compact Draft Execute / Dismiss Bar (Tucked neatly outside bottom edge) */}
              {isDraft && (
                <div
                  style={{ left, top: bottomMostY + 6 }}
                  className="pointer-events-auto absolute flex items-center gap-1"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      void onExecuteRrBox(box)
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold text-white shadow",
                      box.side === "BUY" ? "bg-[#089981] hover:opacity-95" : "bg-[#f23645] hover:opacity-95",
                    )}
                  >
                    <Check className="h-3 w-3" />
                    Place {box.side}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onDeleteRrBox(box.id)
                    }}
                    className="rounded border border-bn-line bg-bn-bg/90 px-1.5 py-0.5 text-[10px] text-bn-sub hover:text-bn-red"
                    title="Hapus kotak rencana"
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Delete Bar for Selected Drawing: offers BOTH "Hapus 1 Garis" & "Hapus Rantai (N)"! */}
      {selectedDrawing && (
        <div className="pointer-events-auto absolute top-11 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-bn-line bg-[#14161b]/95 px-2.5 py-1 text-[11px] shadow-2xl">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDeleteDrawing(selectedDrawing.id)
              setSelectedDrawingId(null)
            }}
            className="inline-flex items-center gap-1 rounded-full bg-bn-card px-2.5 py-0.5 font-semibold text-bn-text hover:bg-[#f23645] hover:text-white"
          >
            <Trash2 className="h-3 w-3" />
            <span>{selectedChainCount > 1 ? "Hapus 1 Garis" : "Hapus Gambar"}</span>
          </button>

          {selectedDrawing.chainId && selectedChainCount > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onDeleteDrawingChain(selectedDrawing.chainId!)
                setSelectedDrawingId(null)
              }}
              className="inline-flex items-center gap-1 rounded-full bg-[#f23645] px-2.5 py-0.5 font-bold text-white hover:opacity-90"
              title="Hapus seluruh rantai panah/trendline dari awal sampai akhir"
            >
              <Trash2 className="h-3 w-3" />
              <span>Hapus Rantai ({selectedChainCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setSelectedDrawingId(null)
            }}
            className="px-1 text-bn-sub hover:text-bn-text"
          >
            ×
          </button>
        </div>
      )}
    </div>
  )
}
