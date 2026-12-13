import * as React from "react"
import { AlertTriangle, Minus, Plus, ShieldCheck, X } from "lucide-react"
import type {
  AccountTelemetry,
  ContextShockGuardStatus,
  ForexOrderType,
  ForexSide,
  FxInstrumentMeta,
  FxQuote,
} from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

interface Mt5OrderModalProps {
  open: boolean
  onClose: () => void
  initialSide?: ForexSide
  instrument: FxInstrumentMeta | null
  quote: FxQuote | null
  account: AccountTelemetry | null
  shockGuard: ContextShockGuardStatus | null
  onSubmitOrder: (payload: {
    symbol: string
    side: ForexSide
    order_type: ForexOrderType
    lot_size: number
    limit_or_stop_price?: number | null
    tp_price?: number | null
    sl_price?: number | null
    acknowledge_context_warning?: boolean
  }) => Promise<boolean>
}

function splitPipette(price: number, precision: number) {
  const s = price.toFixed(precision)
  if (precision >= 3) {
    return { main: s.slice(0, -3), big: s.slice(-3, -1), sup: s.slice(-1) }
  }
  return { main: s.slice(0, -1), big: s.slice(-1), sup: "" }
}

/**
 * Clean, spacious MT5-style Order Entry Modal / Focused View (matching Reference Image 3):
 * - Order Type dropdown (Market Execution, Buy Limit, Sell Limit, Buy Stop, Sell Stop)
 * - Quick Lot stepper (-0.5 | -0.1 | Lot | +0.1 | +0.5)
 * - Crisp - / + stepper rows for Price, Stop Loss (red), Take Profit (green), Expiration GTC
 * - Giant live Bid / Ask quotes with superscript pipette digit
 */
export function Mt5OrderModal({
  open,
  onClose,
  initialSide = "BUY",
  instrument,
  quote,
  account,
  shockGuard,
  onSubmitOrder,
}: Mt5OrderModalProps) {
  const [orderType, setOrderType] = React.useState<ForexOrderType>("MARKET")
  const [side, setSide] = React.useState<ForexSide>(initialSide)
  const [lot, setLot] = React.useState(0.1)
  const [priceStr, setPriceStr] = React.useState("")
  const [slStr, setSlStr] = React.useState("")
  const [tpStr, setTpStr] = React.useState("")
  const [ackShock, setAckShock] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)

  const precision = instrument?.price_precision ?? 5
  const pipSize = instrument?.pip_size ?? 0.0001
  const minLot = instrument?.min_lot ?? 0.01

  React.useEffect(() => {
    if (!open || !instrument || !quote) return
    setSide(initialSide)
    setOrderType("MARKET")
    const ref = initialSide === "BUY" ? quote.ask : quote.bid
    setPriceStr(ref.toFixed(precision))
    // Keep SL & TP blank by default so traders can fire naked orders freely (optional 1-click Auto TP/SL below)
    setSlStr("")
    setTpStr("")
  }, [open, initialSide, instrument?.symbol])

  React.useEffect(() => {
    if (!quote) return
    if (orderType === "BUY_LIMIT" || orderType === "BUY_STOP") setSide("BUY")
    else if (orderType === "SELL_LIMIT" || orderType === "SELL_STOP") setSide("SELL")

    if (orderType === "BUY_LIMIT") setPriceStr((quote.ask - 15 * pipSize).toFixed(precision))
    else if (orderType === "SELL_LIMIT") setPriceStr((quote.bid + 15 * pipSize).toFixed(precision))
    else if (orderType === "BUY_STOP") setPriceStr((quote.ask + 15 * pipSize).toFixed(precision))
    else if (orderType === "SELL_STOP") setPriceStr((quote.bid - 15 * pipSize).toFixed(precision))
  }, [orderType])

  if (!open || !instrument || !quote) return null

  const stepVal = (current: string, dir: 1 | -1, fallback: number) => {
    const base = Number(current) || fallback
    return Math.max(pipSize, base + dir * pipSize * 5).toFixed(precision)
  }

  const bidParts = splitPipette(quote.bid, precision)
  const askParts = splitPipette(quote.ask, precision)

  const execute = async (execSide: ForexSide) => {
    setSubmitting(true)
    try {
      const ok = await onSubmitOrder({
        symbol: instrument.symbol,
        side: execSide,
        order_type: orderType,
        lot_size: Math.max(minLot, Number(lot.toFixed(2))),
        limit_or_stop_price: orderType === "MARKET" ? null : Number(priceStr) || null,
        sl_price: slStr.trim() ? Number(slStr) : null,
        tp_price: tpStr.trim() ? Number(tpStr) : null,
        acknowledge_context_warning: ackShock,
      })
      if (ok) onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Forex Paper Order"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-lg border border-bn-line bg-[#111318] text-bn-text shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-bn-line px-4 py-3">
          <div>
            <div className="text-[15px] font-bold">{instrument.display_name}</div>
            <div className="text-[11px] text-bn-sub">
              Leverage 1:{account?.leverage ?? 100} · Spread {quote.spread_pips.toFixed(1)}p · Paper Only
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-bn-sub hover:bg-bn-card hover:text-bn-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {/* Order Type Dropdown (MT5 Style) */}
          <select
            value={orderType}
            onChange={(e) => setOrderType(e.target.value as ForexOrderType)}
            className="h-10 w-full rounded border border-bn-line bg-bn-card px-3 text-[13px] font-semibold text-bn-yellow outline-none"
          >
            <option value="MARKET">Market Execution</option>
            <option value="BUY_LIMIT">Buy Limit</option>
            <option value="SELL_LIMIT">Sell Limit</option>
            <option value="BUY_STOP">Buy Stop</option>
            <option value="SELL_STOP">Sell Stop</option>
          </select>

          {/* Lot Stepper Row (-0.5 | -0.1 | Lot | +0.1 | +0.5) */}
          <div className="flex items-center justify-between rounded border border-bn-line bg-bn-bg px-2 py-2 tnum">
            {[-0.5, -0.1].map((delta) => (
              <button
                key={delta}
                type="button"
                onClick={() => setLot((v) => Math.max(minLot, Number((v + delta).toFixed(2))))}
                className="rounded px-2.5 py-1 text-[12px] font-semibold text-[#38bdf8] hover:bg-bn-card"
              >
                {delta}
              </button>
            ))}
            <input
              type="number"
              step={0.01}
              min={minLot}
              value={lot}
              onChange={(e) => setLot(Math.max(minLot, Number(e.target.value) || minLot))}
              className="w-20 bg-transparent text-center font-mono text-[15px] font-bold text-bn-text focus:outline-none"
            />
            {[0.1, 0.5].map((delta) => (
              <button
                key={delta}
                type="button"
                onClick={() => setLot((v) => Number((v + delta).toFixed(2)))}
                className="rounded px-2.5 py-1 text-[12px] font-semibold text-[#38bdf8] hover:bg-bn-card"
              >
                +{delta}
              </button>
            ))}
          </div>

          {/* Optional TP/SL Quick Presets (Naked Order vs Auto 20p/40p) */}
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-bn-sub">Stop Loss &amp; Take Profit (Opsional)</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const ref = side === "BUY" ? quote.ask : quote.bid
                  setSlStr((side === "BUY" ? ref - 20 * pipSize : ref + 20 * pipSize).toFixed(precision))
                  setTpStr((side === "BUY" ? ref + 40 * pipSize : ref - 40 * pipSize).toFixed(precision))
                }}
                className="rounded border border-bn-line bg-bn-card px-2 py-0.5 font-semibold text-bn-yellow hover:bg-bn-card2"
              >
                Auto 20p/40p
              </button>
              {(slStr || tpStr) && (
                <button
                  type="button"
                  onClick={() => {
                    setSlStr("")
                    setTpStr("")
                  }}
                  className="rounded border border-bn-line bg-bn-bg px-2 py-0.5 text-bn-sub hover:text-bn-text"
                >
                  Kosongkan
                </button>
              )}
            </div>
          </div>

          {/* Stepper Rows: Price (Pending), Stop Loss (Red), Take Profit (Green), Expiration */}
          <div className="divide-y divide-bn-line/60 rounded border border-bn-line bg-bn-bg px-3">
            {orderType !== "MARKET" && (
              <StepperRow
                label="Price"
                value={priceStr}
                colorClass="text-bn-text"
                onChange={setPriceStr}
                onStep={(dir) => setPriceStr((v) => stepVal(v, dir, quote.mid))}
              />
            )}
            <StepperRow
              label="Stop Loss"
              value={slStr}
              colorClass="text-[#f23645]"
              placeholder="Not set"
              onChange={setSlStr}
              onStep={(dir) => setSlStr((v) => stepVal(v, dir, quote.mid))}
            />
            <StepperRow
              label="Take Profit"
              value={tpStr}
              colorClass="text-[#089981]"
              placeholder="Not set"
              onChange={setTpStr}
              onStep={(dir) => setTpStr((v) => stepVal(v, dir, quote.mid))}
            />
            <div className="flex h-11 items-center justify-between text-[12.5px]">
              <span className="text-bn-sub">Expiration</span>
              <span className="font-mono font-semibold text-bn-text">GTC</span>
            </div>
          </div>

          {/* Giant Live Bid / Ask Quotes with Superscript Pipette (Exact Image 3 aesthetic) */}
          <div className="grid grid-cols-2 gap-3 py-1 text-center tnum">
            <div>
              <div className="text-[10px] font-semibold tracking-wider text-bn-sub uppercase">BID (SELL)</div>
              <div className="font-mono text-[20px] font-bold text-[#38bdf8]">
                {bidParts.main}
                <span className="text-[26px]">{bidParts.big}</span>
                <sup className="text-[13px]">{bidParts.sup}</sup>
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold tracking-wider text-bn-sub uppercase">ASK (BUY)</div>
              <div className="font-mono text-[20px] font-bold text-[#38bdf8]">
                {askParts.main}
                <span className="text-[26px]">{askParts.big}</span>
                <sup className="text-[13px]">{askParts.sup}</sup>
              </div>
            </div>
          </div>

          {/* Context Shock Guard */}
          {shockGuard && (
            <div
              className={cn(
                "rounded border px-3 py-2 text-[11px]",
                shockGuard.warning_active
                  ? "border-bn-yellow/60 bg-bn-yellow/10 text-bn-yellow"
                  : "border-bn-line bg-bn-card/50 text-bn-sub",
              )}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {shockGuard.warning_active ? (
                  <AlertTriangle className="h-3.5 w-3.5" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 text-bn-green" />
                )}
                <span>Context Guard: {shockGuard.regime}</span>
              </div>
              {shockGuard.warning_active && (
                <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-bn-text">
                  <input
                    type="checkbox"
                    checked={ackShock}
                    onChange={(e) => setAckShock(e.target.checked)}
                    className="accent-bn-yellow"
                  />
                  <span>Acknowledge High-Impact spread widening risk</span>
                </label>
              )}
            </div>
          )}

          {/* Action Buttons */}
          {orderType === "MARKET" ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void execute("SELL")}
                className="h-11 rounded bg-[#f23645] text-[13.5px] font-bold text-white hover:opacity-90 disabled:opacity-45"
              >
                SELL by Market
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void execute("BUY")}
                className="h-11 rounded bg-[#2962ff] text-[13.5px] font-bold text-white hover:opacity-90 disabled:opacity-45"
              >
                BUY by Market
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void execute(side)}
              className={cn(
                "h-11 w-full rounded text-[14px] font-bold text-white hover:opacity-90 disabled:opacity-45",
                side === "SELL" ? "bg-[#f23645]" : "bg-[#2962ff]",
              )}
            >
              Place {orderType.replace("_", " ")} ({lot.toFixed(2)} lot)
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function StepperRow({
  label,
  value,
  colorClass,
  placeholder,
  onChange,
  onStep,
}: {
  label: string
  value: string
  colorClass: string
  placeholder?: string
  onChange: (v: string) => void
  onStep: (dir: 1 | -1) => void
}) {
  return (
    <div className="flex h-11 items-center justify-between gap-2 text-[12.5px]">
      <span className="text-bn-sub">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onStep(-1)}
          className="grid h-7 w-7 place-items-center rounded text-[#38bdf8] hover:bg-bn-card"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            "tnum w-24 bg-transparent text-center font-mono text-[13.5px] font-bold focus:outline-none",
            colorClass,
          )}
        />
        <button
          type="button"
          onClick={() => onStep(1)}
          className="grid h-7 w-7 place-items-center rounded text-[#38bdf8] hover:bg-bn-card"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
