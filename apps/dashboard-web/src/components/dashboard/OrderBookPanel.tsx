import * as React from "react"
import { ArrowDown, ArrowUp, MoreHorizontal } from "lucide-react"
import { formatNum, type MarketPair, type OrderBookRow } from "@/data/mockTerminalData"
import { cn } from "@/lib/utils"

type BookViewMode = "both" | "bids" | "asks"

interface OrderBookPanelProps {
  pair: MarketPair
  asks: OrderBookRow[]
  bids: OrderBookRow[]
  tickSize: number
  onChangeTickSize: (tick: number) => void
  onSelectPrice: (price: number) => void
}

export function OrderBookPanel({
  pair,
  asks,
  bids,
  tickSize,
  onChangeTickSize,
  onSelectPrice,
}: OrderBookPanelProps) {
  const [viewMode, setViewMode] = React.useState<BookViewMode>("both")
  const isUp = pair.changePct >= 0

  const visibleAsks = viewMode === "bids" ? [] : viewMode === "asks" ? asks : asks.slice(-13)
  const visibleBids = viewMode === "asks" ? [] : viewMode === "bids" ? bids : bids.slice(0, 12)

  return (
    <section
      aria-label="Order Book"
      className="flex h-full flex-col border-r border-bn-line bg-bn-bg text-[11px] select-none"
    >
      {/* Header */}
      <div className="flex h-9 items-center justify-between border-b border-bn-line px-3">
        <span className="text-[13px] font-semibold text-bn-text">Order Book</span>
        <button
          type="button"
          className="rounded p-1 text-bn-sub hover:bg-bn-card hover:text-bn-text"
          aria-label="Order Book options"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>

      {/* View Mode Toggles & Tick Precision */}
      <div className="flex items-center justify-between px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode("both")}
            title="Show Asks & Bids"
            className={cn(
              "flex h-6 w-6 flex-col items-center justify-center gap-[2px] rounded border transition-colors",
              viewMode === "both"
                ? "border-bn-sub/60 bg-bn-card"
                : "border-transparent hover:bg-bn-card",
            )}
          >
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-red" />
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-green" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode("bids")}
            title="Show Bids Only"
            className={cn(
              "flex h-6 w-6 flex-col items-center justify-center gap-[2px] rounded border transition-colors",
              viewMode === "bids"
                ? "border-bn-sub/60 bg-bn-card"
                : "border-transparent hover:bg-bn-card",
            )}
          >
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-green" />
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-green/60" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode("asks")}
            title="Show Asks Only"
            className={cn(
              "flex h-6 w-6 flex-col items-center justify-center gap-[2px] rounded border transition-colors",
              viewMode === "asks"
                ? "border-bn-sub/60 bg-bn-card"
                : "border-transparent hover:bg-bn-card",
            )}
          >
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-red" />
            <span className="h-[3px] w-3 rounded-[1px] bg-bn-red/60" />
          </button>
        </div>

        <select
          value={tickSize}
          onChange={(e) => onChangeTickSize(Number(e.target.value))}
          aria-label="Order book tick size"
          className="tnum rounded bg-bn-card px-1.5 py-0.5 text-[11px] font-medium text-bn-text outline-none hover:bg-bn-card2"
        >
          {pair.tickOptions.map((opt) => (
            <option key={opt} value={opt} className="bg-bn-card text-bn-text">
              {opt}
            </option>
          ))}
        </select>
      </div>

      {/* Column Headers */}
      <div className="grid grid-cols-3 px-3 pb-1 text-[11px] text-bn-sub">
        <span className="text-left">Price({pair.quote})</span>
        <span className="text-right">Amount({pair.base})</span>
        <span className="text-right">Total</span>
      </div>

      {/* Asks (Sell side) */}
      {visibleAsks.length > 0 && (
        <div className="flex flex-col">
          {visibleAsks.map((row) => (
            <button
              key={`ask-${row.price}`}
              type="button"
              onClick={() => onSelectPrice(row.price)}
              className="group relative grid h-[21px] grid-cols-3 items-center px-3 text-right hover:bg-bn-card/70"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 bg-bn-red/14 transition-[width]"
                style={{ width: `${row.depthPct}%` }}
              />
              <span className="tnum relative z-10 text-left font-medium text-bn-red">
                {formatNum(row.price, pair.priceDecimals)}
              </span>
              <span className="tnum relative z-10 text-bn-text">
                {formatNum(row.amount, pair.amountDecimals)}
              </span>
              <span className="tnum relative z-10 text-bn-sub group-hover:text-bn-text">
                {formatNum(row.total, pair.priceDecimals > 4 ? 4 : 2)}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Center Spread / Mark Price Strip */}
      <div className="my-1.5 flex items-center justify-between border-y border-bn-line/70 px-3 py-1.5">
        <button
          type="button"
          onClick={() => onSelectPrice(pair.price)}
          className="flex items-center gap-1.5"
          title="Click to copy mark price to order form"
        >
          <span
            className={cn(
              "tnum text-[17px] font-bold leading-none",
              isUp ? "text-bn-green" : "text-bn-red",
            )}
          >
            {formatNum(pair.price, pair.priceDecimals)}
          </span>
          {isUp ? (
            <ArrowUp className="h-3.5 w-3.5 text-bn-green" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5 text-bn-red" />
          )}
          <span className="tnum text-[11px] text-bn-sub">
            {pair.quote === "IDR"
              ? `Rp${formatNum(pair.price, 0)}`
              : `$${formatNum(pair.price, Math.min(pair.priceDecimals, 4))}`}
          </span>
        </button>
        <span className="text-[10px] text-bn-sub">Paper L1</span>
      </div>

      {/* Bids (Buy side) */}
      {visibleBids.length > 0 && (
        <div className="flex flex-col pb-2">
          {visibleBids.map((row) => (
            <button
              key={`bid-${row.price}`}
              type="button"
              onClick={() => onSelectPrice(row.price)}
              className="group relative grid h-[21px] grid-cols-3 items-center px-3 text-right hover:bg-bn-card/70"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 bg-bn-green/14 transition-[width]"
                style={{ width: `${row.depthPct}%` }}
              />
              <span className="tnum relative z-10 text-left font-medium text-bn-green">
                {formatNum(row.price, pair.priceDecimals)}
              </span>
              <span className="tnum relative z-10 text-bn-text">
                {formatNum(row.amount, pair.amountDecimals)}
              </span>
              <span className="tnum relative z-10 text-bn-sub group-hover:text-bn-text">
                {formatNum(row.total, pair.priceDecimals > 4 ? 4 : 2)}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
