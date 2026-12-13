import * as React from "react"
import { Info, Maximize2, TrendingUp } from "lucide-react"
import {
  CONTEXT_HEADLINES,
  formatCompact,
  formatNum,
  type CandleBar,
  type MarketPair,
  type MoneyFlowSnapshot,
} from "@/data/mockTerminalData"
import { cn } from "@/lib/utils"

export type CenterTab = "chart" | "info" | "trading-data" | "trading-analysis" | "context"

interface CenterAnalyticsPanelProps {
  pair: MarketPair
  activeTab: CenterTab
  onTabChange: (tab: CenterTab) => void
  moneyFlow: MoneyFlowSnapshot
  mfTimeframe: "15m" | "1h" | "4h" | "1D"
  onChangeMfTimeframe: (tf: "15m" | "1h" | "4h" | "1D") => void
  candles: CandleBar[]
}

const CENTER_TABS: { id: CenterTab; label: string }[] = [
  { id: "chart", label: "Chart" },
  { id: "info", label: "Info" },
  { id: "trading-data", label: "Trading Data" },
  { id: "trading-analysis", label: "Trading Analysis" },
  { id: "context", label: "Context" },
]

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

function describeArc(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number,
) {
  const safeEnd = endAngle - startAngle >= 359.99 ? startAngle + 359.99 : endAngle
  const startOuter = polarToCartesian(cx, cy, rOuter, safeEnd)
  const endOuter = polarToCartesian(cx, cy, rOuter, startAngle)
  const startInner = polarToCartesian(cx, cy, rInner, safeEnd)
  const endInner = polarToCartesian(cx, cy, rInner, startAngle)
  const largeArc = safeEnd - startAngle <= 180 ? "0" : "1"
  return [
    "M", startOuter.x, startOuter.y,
    "A", rOuter, rOuter, 0, largeArc, 0, endOuter.x, endOuter.y,
    "L", endInner.x, endInner.y,
    "A", rInner, rInner, 0, largeArc, 1, startInner.x, startInner.y,
    "Z",
  ].join(" ")
}

export function CenterAnalyticsPanel({
  pair,
  activeTab,
  onTabChange,
  moneyFlow,
  mfTimeframe,
  onChangeMfTimeframe,
  candles,
}: CenterAnalyticsPanelProps) {
  const [dataSubTab, setDataSubTab] = React.useState<"money-flow" | "margin-data">("money-flow")
  const [hoveredSliceId, setHoveredSliceId] = React.useState<string>("large-buy")
  const [hoveredCandleIdx, setHoveredCandleIdx] = React.useState<number | null>(null)

  const activeSlice =
    moneyFlow.slices.find((s) => s.id === hoveredSliceId) ?? moneyFlow.slices[0]

  // Build SVG donut arc segments
  const donutSegments = React.useMemo(() => {
    let cursor = 140
    return moneyFlow.slices.map((s) => {
      const sweep = Math.max(0.5, (s.pct / 100) * 360)
      const start = cursor
      const end = cursor + sweep
      const mid = start + sweep / 2
      cursor = end
      return { ...s, start, end, mid }
    })
  }, [moneyFlow.slices])

  return (
    <section
      aria-label="Center Analytics and Chart"
      className="flex flex-col border-b border-bn-line bg-bn-bg text-[11px]"
    >
      {/* Top Tab Bar: Chart | Info | Trading Data | Trading Analysis | Context */}
      <div className="flex h-9 items-center justify-between border-b border-bn-line px-3 select-none">
        <div className="flex items-center gap-4 overflow-x-auto">
          {CENTER_TABS.map((t) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={cn(
                  "relative h-9 shrink-0 text-[12px] font-medium transition-colors",
                  active ? "text-bn-text" : "text-bn-sub hover:text-bn-text",
                )}
              >
                {t.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] bg-bn-yellow" />
                )}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={() => onTabChange(activeTab === "chart" ? "trading-data" : "chart")}
          className="rounded p-1 text-bn-sub hover:bg-bn-card hover:text-bn-text"
          title="Toggle Chart / Trading Data"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* TAB 1: TRADING DATA (Default — 100% matched to reference screenshot) */}
      {activeTab === "trading-data" && (
        <div className="flex flex-col gap-3 p-3">
          {/* Sub-tabs: Money flow | Margin Data */}
          <div className="flex items-center gap-4 text-[12px] select-none">
            <button
              type="button"
              onClick={() => setDataSubTab("money-flow")}
              className={cn(
                "font-medium transition-colors",
                dataSubTab === "money-flow"
                  ? "text-bn-yellow"
                  : "text-bn-sub hover:text-bn-text",
              )}
            >
              Money flow
            </button>
            <button
              type="button"
              onClick={() => setDataSubTab("margin-data")}
              className={cn(
                "font-medium transition-colors",
                dataSubTab === "margin-data"
                  ? "text-bn-yellow"
                  : "text-bn-sub hover:text-bn-text",
              )}
            >
              Margin Data
            </button>
          </div>

          {dataSubTab === "money-flow" ? (
            <>
              {/* Main Money Flow Analysis Card */}
              <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
                <div className="mb-2 flex items-center gap-3">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-bn-text">
                    <span>Money Flow Analysis</span>
                    <Info className="h-3.5 w-3.5 text-bn-sub" />
                  </div>
                  <select
                    value={mfTimeframe}
                    onChange={(e) =>
                      onChangeMfTimeframe(e.target.value as "15m" | "1h" | "4h" | "1D")
                    }
                    aria-label="Money flow timeframe"
                    className="rounded bg-bn-card px-2 py-0.5 text-[11px] text-bn-text outline-none hover:bg-bn-card2"
                  >
                    <option value="15m">15m</option>
                    <option value="1h">1h</option>
                    <option value="4h">4h</option>
                    <option value="1D">1D</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                  {/* Left: Interactive SVG Donut Chart + Callout */}
                  <div className="relative mx-auto flex h-[196px] w-[240px] items-center justify-center">
                    <svg viewBox="0 0 240 196" className="h-full w-full overflow-visible">
                      {donutSegments.map((seg) => {
                        const isActive = seg.id === activeSlice?.id
                        const rOuter = isActive ? 68 : 64
                        const rInner = 40
                        const labelPt = polarToCartesian(120, 98, 82, seg.mid)
                        return (
                          <g
                            key={seg.id}
                            onMouseEnter={() => setHoveredSliceId(seg.id)}
                            className="cursor-pointer"
                          >
                            <path
                              d={describeArc(120, 98, rOuter, rInner, seg.start, seg.end)}
                              fill={seg.color}
                              opacity={isActive ? 1 : 0.85}
                              className="transition-all duration-150"
                            />
                            {seg.pct >= 4 && (
                              <text
                                x={labelPt.x}
                                y={labelPt.y}
                                textAnchor={labelPt.x >= 120 ? "start" : "end"}
                                dominantBaseline="middle"
                                className="tnum fill-bn-sub text-[9.5px]"
                              >
                                {seg.pct.toFixed(2)} %
                              </text>
                            )}
                          </g>
                        )
                      })}
                      {/* Center label */}
                      <text
                        x="120"
                        y="93"
                        textAnchor="middle"
                        className="fill-bn-sub text-[9.5px]"
                      >
                        Money flow
                      </text>
                      <text
                        x="120"
                        y="106"
                        textAnchor="middle"
                        className="fill-bn-sub text-[9.5px]"
                      >
                        over the past
                      </text>
                    </svg>

                    {/* Floating white tooltip card matching Binance screenshot */}
                    {activeSlice && (
                      <div className="pointer-events-none absolute left-4 top-[54%] -translate-y-1/2 rounded bg-[#eaecef] px-2.5 py-1.5 text-[#181a20] shadow-lg">
                        <div className="text-[10px] font-medium text-[#474d57]">
                          {activeSlice.label}
                        </div>
                        <div className="tnum mt-0.5 flex items-center gap-1 text-[11px] font-bold">
                          <span
                            className="inline-block h-2 w-2 rounded-full"
                            style={{ backgroundColor: activeSlice.color }}
                          />
                          <span>{formatCompact(activeSlice.value)}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right: Breakdown Table + 2-Row Legend */}
                  <div className="flex flex-col gap-3">
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-right text-[11px]">
                        <thead>
                          <tr className="text-bn-sub">
                            <th className="pb-1.5 text-left font-normal" />
                            <th className="pb-1.5 font-normal">Buy({pair.base})</th>
                            <th className="pb-1.5 font-normal">Sell({pair.base})</th>
                            <th className="pb-1.5 font-normal">Inflow</th>
                          </tr>
                        </thead>
                        <tbody className="tnum">
                          {moneyFlow.rows.map((r) => (
                            <tr key={r.tier} className="border-t border-bn-line/30">
                              <td className="py-1.5 text-left text-bn-text">{r.tier} Orders</td>
                              <td className="py-1.5 text-bn-green">
                                {formatCompact(r.buy)}
                              </td>
                              <td className="py-1.5 text-bn-red">
                                {formatCompact(r.sell)}
                              </td>
                              <td
                                className={cn(
                                  "py-1.5 font-medium",
                                  r.inflow >= 0 ? "text-bn-green" : "text-bn-red",
                                )}
                              >
                                {r.inflow >= 0 ? "" : "-"}
                                {formatCompact(Math.abs(r.inflow))}
                              </td>
                            </tr>
                          ))}
                          <tr className="border-t border-bn-line/60 font-semibold">
                            <td className="pt-2 text-left text-bn-text">Total</td>
                            <td className="pt-2 text-bn-green">
                              {formatCompact(moneyFlow.totalBuy)}
                            </td>
                            <td className="pt-2 text-bn-red">
                              {formatCompact(moneyFlow.totalSell)}
                            </td>
                            <td
                              className={cn(
                                "pt-2",
                                moneyFlow.totalInflow >= 0 ? "text-bn-green" : "text-bn-red",
                              )}
                            >
                              {moneyFlow.totalInflow >= 0 ? "" : "-"}
                              {formatCompact(Math.abs(moneyFlow.totalInflow))}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* 2-Row Legend matching Binance */}
                    <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 border-t border-bn-line/50 pt-2 text-[10.5px] text-bn-sub">
                      <LegendDot color="#c84659" label="Large Sells" />
                      <LegendDot color="#9d3c4c" label="Medium Sells" />
                      <LegendDot color="#6d313d" label="Small Sells" />
                      <LegendDot color="#0ecb81" label="Large Buys" />
                      <LegendDot color="#3ddc97" label="Medium Buys" />
                      <LegendDot color="#7ae5b8" label="Small Buys" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Two Side-by-Side 24hr Large Inflow Cards */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {/* Left Card: 5-Day Bar Chart */}
                <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
                  <div className="text-[11.5px] font-medium text-bn-text">
                    24hr Large Inflow({pair.base})
                  </div>
                  <div className="mt-1 text-[11px] text-bn-sub">
                    5 days large inflow:{" "}
                    <span
                      className={cn(
                        "tnum font-semibold",
                        moneyFlow.fiveDayTotal >= 0 ? "text-bn-green" : "text-bn-red",
                      )}
                    >
                      {formatCompact(moneyFlow.fiveDayTotal)}
                    </span>
                  </div>
                  <InflowBarChart bars={moneyFlow.dailyBars} />
                </div>

                {/* Right Card: 24hr Cumulative Step Line Chart */}
                <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
                  <div className="text-[11.5px] font-medium text-bn-text">
                    24hr Large Inflow({pair.base})
                  </div>
                  <InflowLineChart points={moneyFlow.cumulativeLine} />
                </div>
              </div>
            </>
          ) : (
            /* Margin Data (Paper Simulation Only) */
            <div className="grid grid-cols-1 gap-3 rounded-md border border-bn-line/80 bg-bn-card/45 p-4 md:grid-cols-3">
              <MetricTile
                label="Paper Margin Ratio"
                value="1.00x (Spot)"
                sub="Zero real leverage / borrow"
              />
              <MetricTile
                label="Estimated Round-Trip Cost"
                value={`${(pair.feeBps * 2 + 2).toFixed(1)} bps`}
                sub={`Preset: ${pair.presetName}`}
              />
              <MetricTile
                label="Simulated Slippage Model"
                value="FIXED_BPS + Latency"
                sub="Phase 6.1 Equivalence Verified"
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 2: INTERACTIVE CANDLESTICK CHART */}
      {activeTab === "chart" && (
        <CandlestickChartView
          pair={pair}
          candles={candles}
          hoveredIdx={hoveredCandleIdx}
          onHoverIdx={setHoveredCandleIdx}
        />
      )}

      {/* TAB 3: INFO */}
      {activeTab === "info" && (
        <div className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
            <div className="text-[12px] font-semibold text-bn-text">{pair.label} — Specification</div>
            <dl className="mt-2 space-y-1.5 text-[11px]">
              <div className="flex justify-between">
                <dt className="text-bn-sub">Asset Description</dt>
                <dd className="text-bn-text">{pair.subtitle}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-bn-sub">Friction Preset</dt>
                <dd className="font-mono text-bn-yellow">{pair.presetName}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-bn-sub">Paper Fee (1-side)</dt>
                <dd className="tnum text-bn-text">{pair.feeBps} bps</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-bn-sub">Execution Rule</dt>
                <dd className="text-bn-text">Entry open[i+1], Exit open[i+1+H]</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
            <div className="text-[12px] font-semibold text-bn-text">QuantForge Methodology</div>
            <p className="mt-2 leading-relaxed text-bn-sub">
              Semua perhitungan berjalan 100% lokal dan deterministik tanpa API AI eksternal
              dan tanpa eksekusi uang nyata. Data pasar publik hanya bersifat read-only.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
              <span className="rounded bg-bn-card2 px-2 py-0.5 text-bn-green">Zero Look-Ahead</span>
              <span className="rounded bg-bn-card2 px-2 py-0.5 text-bn-yellow">466/466 Tests</span>
              <span className="rounded bg-bn-card2 px-2 py-0.5 text-bn-text">Hold-out LOCKED</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: TRADING ANALYSIS (System 1 + System 2 + Strategy Lab Summary) */}
      {activeTab === "trading-analysis" && (
        <div className="flex flex-col gap-3 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <MetricTile
              label="System 1 (U-D-N / KMP)"
              value="Pattern Standby"
              sub="Deterministic symbolic matcher"
            />
            <MetricTile
              label="System 2 (Meta-Label)"
              value="L2 Logistic + Ridge"
              sub="Purged Walk-Forward OOS"
            />
            <MetricTile
              label="PREREG-001 DEV Status"
              value="DEV-NOT-PROCEED"
              sub="Net −0.1198% (cost-dominated)"
              accent="yellow"
            />
          </div>
          <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
            <div className="flex items-center justify-between text-[12px] font-semibold text-bn-text">
              <span className="inline-flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5 text-bn-yellow" />
                <span>Strategy Lab (Phase 6.5) — Active Confluence Preview</span>
              </span>
              <span className="text-[10.5px] font-normal text-bn-sub">
                DSR & BH-FDR Protected
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
              {[
                { name: "EMA Trend", bias: "LONG", score: "+0.62" },
                { name: "VWAP Pullback", bias: "LONG", score: "+0.48" },
                { name: "Donchian Break", bias: "NEUTRAL", score: "0.00" },
                { name: "RSI2 MeanRev", bias: "SHORT", score: "-0.31" },
              ].map((s) => (
                <div key={s.name} className="rounded bg-bn-bg px-2.5 py-2">
                  <div className="text-bn-sub">{s.name}</div>
                  <div className="mt-1 flex items-baseline justify-between">
                    <span
                      className={cn(
                        "font-semibold",
                        s.bias === "LONG"
                          ? "text-bn-green"
                          : s.bias === "SHORT"
                            ? "text-bn-red"
                            : "text-bn-sub",
                      )}
                    >
                      {s.bias}
                    </span>
                    <span className="tnum text-[10px] text-bn-sub">{s.score}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: CONTEXT (Phase 7/8 Bilingual Macro & News Intelligence) */}
      {activeTab === "context" && (
        <div className="flex flex-col gap-2 p-3">
          <div className="flex items-center justify-between text-[11px] text-bn-sub">
            <span className="font-medium text-bn-text">
              Phase 7/8 Causal Market Context Feed (Local Lexicon EN+ID)
            </span>
            <span>Available Buffer: +5m Causal Gate</span>
          </div>
          <div className="space-y-2">
            {CONTEXT_HEADLINES.map((h) => (
              <div
                key={h.id}
                className="flex flex-col justify-between gap-1 rounded-md border border-bn-line/70 bg-bn-card/45 px-3 py-2 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[10px] text-bn-sub">
                    <span className="font-semibold text-bn-yellow">{h.source}</span>
                    <span>·</span>
                    <span>{h.time}</span>
                    <span>·</span>
                    <span className="rounded bg-bn-card2 px-1.5 py-0.5 text-[9.5px] text-bn-text">
                      {h.category}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-bn-text">{h.title}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[10.5px]">
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 font-semibold",
                      h.sentiment === "BULLISH"
                        ? "bg-bn-green/15 text-bn-green"
                        : h.sentiment === "BEARISH"
                          ? "bg-bn-red/15 text-bn-red"
                          : "bg-bn-card2 text-bn-sub",
                    )}
                  >
                    {h.sentiment}
                  </span>
                  <span className="tnum text-bn-sub">Imp {h.impactScore.toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block h-2 w-2 rounded-[2px]"
        style={{ backgroundColor: color }}
      />
      <span>{label}</span>
    </span>
  )
}

function MetricTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string
  value: string
  sub: string
  accent?: "yellow"
}) {
  return (
    <div className="rounded-md border border-bn-line/80 bg-bn-card/45 p-3">
      <div className="text-[10.5px] text-bn-sub">{label}</div>
      <div
        className={cn(
          "tnum mt-1 text-[14px] font-semibold",
          accent === "yellow" ? "text-bn-yellow" : "text-bn-text",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[10px] text-bn-sub">{sub}</div>
    </div>
  )
}

function InflowBarChart({ bars }: { bars: { label: string; value: number }[] }) {
  const maxAbs = Math.max(...bars.map((b) => Math.abs(b.value)), 1)
  return (
    <svg viewBox="0 0 280 76" className="mt-2 h-[72px] w-full">
      <line x1="0" y1="42" x2="280" y2="42" stroke="#2b3139" strokeWidth="1" />
      {bars.map((b, i) => {
        const x = 18 + i * 52
        const h = Math.max(4, (Math.abs(b.value) / maxAbs) * 32)
        const isPos = b.value >= 0
        const y = isPos ? 42 - h : 42
        return (
          <g key={b.label}>
            <rect
              x={x}
              y={y}
              width="24"
              height={h}
              rx="1.5"
              fill={isPos ? "#0ecb81" : "#f6465d"}
              opacity="0.9"
            />
            <text
              x={x + 12}
              y="72"
              textAnchor="middle"
              className="fill-bn-sub text-[8.5px]"
            >
              {b.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function InflowLineChart({ points }: { points: { label: string; value: number }[] }) {
  const vals = points.map((p) => p.value)
  const maxV = Math.max(...vals, 500_000)
  const minV = Math.min(...vals, -250_000)
  const span = Math.max(maxV - minV, 1)

  const toX = (i: number) => 44 + (i / Math.max(points.length - 1, 1)) * 228
  const toY = (v: number) => 12 + ((maxV - v) / span) * 66
  const zeroY = toY(0)

  const polyline = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.value).toFixed(1)}`).join(" ")
  const areaPath = `M ${toX(0).toFixed(1)},${zeroY.toFixed(1)} L ${points
    .map((p, i) => `${toX(i).toFixed(1)},${toY(p.value).toFixed(1)}`)
    .join(" L ")} L ${toX(points.length - 1).toFixed(1)},${zeroY.toFixed(1)} Z`

  return (
    <svg viewBox="0 0 280 94" className="mt-1.5 h-[88px] w-full">
      <line x1="44" y1="16" x2="274" y2="16" stroke="#2b3139" strokeDasharray="2 2" strokeWidth="1" />
      <line x1="44" y1={zeroY} x2="274" y2={zeroY} stroke="#2b3139" strokeWidth="1" />
      <text x="38" y="19" textAnchor="end" className="tnum fill-bn-sub text-[8.5px]">
        500000
      </text>
      <text x="38" y={zeroY + 3} textAnchor="end" className="tnum fill-bn-sub text-[8.5px]">
        0
      </text>
      <path d={areaPath} fill="#fcd535" opacity="0.12" />
      <polyline
        fill="none"
        stroke="#fcd535"
        strokeWidth="1.5"
        points={polyline}
      />
    </svg>
  )
}

function CandlestickChartView({
  pair,
  candles,
  hoveredIdx,
  onHoverIdx,
}: {
  pair: MarketPair
  candles: CandleBar[]
  hoveredIdx: number | null
  onHoverIdx: (idx: number | null) => void
}) {
  const activeCandle = hoveredIdx !== null ? candles[hoveredIdx] : candles[candles.length - 1]
  const minPrice = Math.min(...candles.map((c) => c.low))
  const maxPrice = Math.max(...candles.map((c) => c.high))
  const maxVol = Math.max(...candles.map((c) => c.volume), 1)
  const priceSpan = Math.max(maxPrice - minPrice, 1e-8)

  const W = 720
  const H = 290
  const chartBottom = 228
  const volTop = 236
  const volBottom = 278

  const toX = (i: number) => 12 + ((i + 0.5) / candles.length) * (W - 76)
  const toY = (p: number) => 18 + ((maxPrice - p) / priceSpan) * (chartBottom - 26)
  const barW = Math.max(3, ((W - 76) / candles.length) * 0.64)

  const emaFastPts = candles.map((c, i) => `${toX(i).toFixed(1)},${toY(c.emaFast).toFixed(1)}`).join(" ")
  const emaSlowPts = candles.map((c, i) => `${toX(i).toFixed(1)},${toY(c.emaSlow).toFixed(1)}`).join(" ")
  const vwapPts = candles.map((c, i) => `${toX(i).toFixed(1)},${toY(c.vwap).toFixed(1)}`).join(" ")

  return (
    <div className="flex flex-col p-3">
      {/* OHLCV + Indicator Legend Bar */}
      {activeCandle && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] tnum">
          <span className="text-bn-sub">{activeCandle.timeLabel}</span>
          <span>
            <span className="text-bn-sub">O </span>
            <span className="text-bn-text">{formatNum(activeCandle.open, pair.priceDecimals)}</span>
          </span>
          <span>
            <span className="text-bn-sub">H </span>
            <span className="text-bn-green">{formatNum(activeCandle.high, pair.priceDecimals)}</span>
          </span>
          <span>
            <span className="text-bn-sub">L </span>
            <span className="text-bn-red">{formatNum(activeCandle.low, pair.priceDecimals)}</span>
          </span>
          <span>
            <span className="text-bn-sub">C </span>
            <span className="text-bn-text">{formatNum(activeCandle.close, pair.priceDecimals)}</span>
          </span>
          <span className="text-[#fcd535]">
            EMA(9) {formatNum(activeCandle.emaFast, pair.priceDecimals)}
          </span>
          <span className="text-[#a855f7]">
            EMA(21) {formatNum(activeCandle.emaSlow, pair.priceDecimals)}
          </span>
          <span className="text-[#38bdf8]">
            VWAP {formatNum(activeCandle.vwap, pair.priceDecimals)}
          </span>
        </div>
      )}

      <div className="rounded border border-bn-line/70 bg-[#14161b] p-1">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-[275px] w-full select-none"
          onMouseLeave={() => onHoverIdx(null)}
        >
          {/* Price Grid Lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const p = maxPrice - t * priceSpan
            const y = toY(p)
            return (
              <g key={t}>
                <line x1="8" y1={y} x2={W - 62} y2={y} stroke="#2b3139" strokeWidth="0.7" strokeDasharray="2 3" />
                <text x={W - 58} y={y + 3} className="tnum fill-bn-sub text-[9px]">
                  {formatNum(p, Math.min(pair.priceDecimals, 4))}
                </text>
              </g>
            )
          })}

          {/* Overlays */}
          <polyline fill="none" stroke="#fcd535" strokeWidth="1.2" points={emaFastPts} opacity="0.9" />
          <polyline fill="none" stroke="#a855f7" strokeWidth="1.2" points={emaSlowPts} opacity="0.85" />
          <polyline fill="none" stroke="#38bdf8" strokeWidth="1.1" strokeDasharray="3 2" points={vwapPts} opacity="0.85" />

          {/* Candles + Volume Bars */}
          {candles.map((c, i) => {
            const x = toX(i)
            const isUp = c.close >= c.open
            const color = isUp ? "#0ecb81" : "#f6465d"
            const yHigh = toY(c.high)
            const yLow = toY(c.low)
            const yOpen = toY(c.open)
            const yClose = toY(c.close)
            const bodyTop = Math.min(yOpen, yClose)
            const bodyH = Math.max(1.5, Math.abs(yClose - yOpen))
            const volH = (c.volume / maxVol) * (volBottom - volTop)

            return (
              <g
                key={c.index}
                onMouseEnter={() => onHoverIdx(i)}
                className="cursor-crosshair"
              >
                <rect
                  x={x - barW * 0.8}
                  y={10}
                  width={barW * 1.6}
                  height={H - 16}
                  fill={hoveredIdx === i ? "rgba(252,213,53,0.06)" : "transparent"}
                />
                <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1" />
                <rect
                  x={x - barW / 2}
                  y={bodyTop}
                  width={barW}
                  height={bodyH}
                  fill={color}
                />
                <rect
                  x={x - barW / 2}
                  y={volBottom - volH}
                  width={barW}
                  height={volH}
                  fill={color}
                  opacity="0.35"
                />
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
