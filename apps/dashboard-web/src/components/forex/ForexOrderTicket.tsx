import * as React from "react"
import { AlertTriangle, ShieldCheck } from "lucide-react"
import type {
  AccountTelemetry,
  ContextShockGuardStatus,
  ForexOrderType,
  ForexSide,
  FxInstrumentMeta,
  FxQuote,
  SessionClock,
} from "@/lib/fxTypes"
import type { ChartDraftOverlay } from "@/components/forex/ForexChartWorkspace"
import { cn } from "@/lib/utils"

interface ForexOrderTicketProps {
  instrument: FxInstrumentMeta | null
  quote: FxQuote | null
  allQuotes: Record<string, FxQuote>
  account: AccountTelemetry | null
  sessionClock: SessionClock | null
  shockGuard: ContextShockGuardStatus | null
  externalDraftSync?: { kind: "tp" | "sl"; price: number; nonce: number } | null
  externalSignalLoad?: { side: ForexSide; nonce: number } | null
  onDraftChange: (draft: ChartDraftOverlay) => void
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

type OrderMode = "MARKET" | "LIMIT" | "STOP"
type SlTpInputMode = "pips" | "price" | "risk"

const QUICK_LOTS = [0.01, 0.05, 0.1, 0.5, 1.0]

function estimatePipValueUsd(
  inst: FxInstrumentMeta,
  lot: number,
  price: number,
  quotes: Record<string, FxQuote>,
): number {
  const units = lot * inst.contract_size
  const q = inst.quote_currency.toUpperCase()
  const b = inst.base_currency.toUpperCase()
  if (q === "USD" || q === "USDT") return units * inst.pip_size
  if (b === "USD") return (units * inst.pip_size) / Math.max(price, 1e-6)
  if (q === "JPY") {
    const usdjpy = quotes.USDJPY?.mid ?? 152.5
    return (units * inst.pip_size) / usdjpy
  }
  if (q === "IDR") return (units * inst.pip_size) / 16_200
  return units * inst.pip_size
}

function estimateMarginUsd(
  inst: FxInstrumentMeta,
  lot: number,
  price: number,
  leverage: number,
  quotes: Record<string, FxQuote>,
): number {
  const units = lot * inst.contract_size
  const b = inst.base_currency.toUpperCase()
  const q = inst.quote_currency.toUpperCase()
  let notionalUsd = units * price
  if (b === "USD") notionalUsd = units
  else if (q === "JPY") notionalUsd = (units * price) / (quotes.USDJPY?.mid ?? 152.5)
  else if (q === "IDR") notionalUsd = (units * price) / 16_200
  return notionalUsd / Math.max(1, leverage)
}

export function ForexOrderTicket({
  instrument,
  quote,
  allQuotes,
  account,
  sessionClock,
  shockGuard,
  externalDraftSync,
  externalSignalLoad,
  onDraftChange,
  onSubmitOrder,
}: ForexOrderTicketProps) {
  const [side, setSide] = React.useState<ForexSide>("BUY")
  const [orderMode, setOrderMode] = React.useState<OrderMode>("MARKET")
  const [lotStr, setLotStr] = React.useState("0.10")
  const [triggerPriceStr, setTriggerPriceStr] = React.useState("")
  const [enableTpSl, setEnableTpSl] = React.useState(false)
  const [inputMode, setInputMode] = React.useState<SlTpInputMode>("pips")
  const [slPipsStr, setSlPipsStr] = React.useState("20")
  const [tpPipsStr, setTpPipsStr] = React.useState("40")
  const [ackShock, setAckShock] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)

  const precision = instrument?.price_precision ?? 5
  const pipSize = instrument?.pip_size ?? 0.0001
  const leverage = account?.leverage ?? 100
  const equity = account?.equity_usd ?? 10_000

  // Sync trigger price placeholder when symbol or mode changes
  React.useEffect(() => {
    if (!instrument || !quote) return
    const offset = 15 * instrument.pip_size
    if (orderMode === "LIMIT") {
      const def = side === "BUY" ? quote.ask - offset : quote.bid + offset
      setTriggerPriceStr(def.toFixed(instrument.price_precision))
    } else if (orderMode === "STOP") {
      const def = side === "BUY" ? quote.ask + offset : quote.bid - offset
      setTriggerPriceStr(def.toFixed(instrument.price_precision))
    }
  }, [instrument?.symbol, orderMode, side])

  React.useEffect(() => {
    if (externalSignalLoad) {
      setSide(externalSignalLoad.side)
      setOrderMode("MARKET")
    }
  }, [externalSignalLoad])

  const entryRef = React.useMemo(() => {
    if (!quote) return 0
    if (orderMode === "MARKET") return side === "BUY" ? quote.ask : quote.bid
    const parsed = Number(triggerPriceStr)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : side === "BUY" ? quote.ask : quote.bid
  }, [quote, orderMode, side, triggerPriceStr])

  const lotSize = Math.max(0, Number(lotStr) || 0)
  const slPips = Math.max(0, Number(slPipsStr) || 0)
  const tpPips = Math.max(0, Number(tpPipsStr) || 0)

  const slPrice = React.useMemo(() => {
    if (!enableTpSl || slPips <= 0 || entryRef <= 0) return null
    const raw = side === "BUY" ? entryRef - slPips * pipSize : entryRef + slPips * pipSize
    return Number(Math.max(pipSize, raw).toFixed(precision))
  }, [enableTpSl, slPips, entryRef, side, pipSize, precision])

  const tpPrice = React.useMemo(() => {
    if (!enableTpSl || tpPips <= 0 || entryRef <= 0) return null
    const raw = side === "BUY" ? entryRef + tpPips * pipSize : entryRef - tpPips * pipSize
    return Number(Math.max(pipSize, raw).toFixed(precision))
  }, [enableTpSl, tpPips, entryRef, side, pipSize, precision])

  // Sync back when user drags TP or SL handle directly on the chart!
  React.useEffect(() => {
    if (!externalDraftSync || entryRef <= 0) return
    const diffPips =
      side === "BUY"
        ? (externalDraftSync.price - entryRef) / pipSize
        : (entryRef - externalDraftSync.price) / pipSize
    if (externalDraftSync.kind === "tp" && diffPips > 0.5) {
      setTpPipsStr(diffPips.toFixed(1))
    } else if (externalDraftSync.kind === "sl" && diffPips < -0.5) {
      setSlPipsStr(Math.abs(diffPips).toFixed(1))
    }
  }, [externalDraftSync, entryRef, side, pipSize])

  const units = instrument ? lotSize * instrument.contract_size : 0
  const pipValueUsd =
    instrument && entryRef > 0
      ? estimatePipValueUsd(instrument, lotSize, entryRef, allQuotes)
      : 0
  const estMarginUsd =
    instrument && entryRef > 0
      ? estimateMarginUsd(instrument, lotSize, entryRef, leverage, allQuotes)
      : 0
  const estCommUsd = instrument ? instrument.commission_per_lot_usd * lotSize : 0
  const estSpreadUsd = quote ? quote.spread_pips * pipValueUsd : 0
  const estLossUsd = slPips * pipValueUsd
  const estGainUsd = tpPips * pipValueUsd
  const rrRatio = slPips > 0 && tpPips > 0 ? tpPips / slPips : null

  // Push draft lines to chart overlay
  React.useEffect(() => {
    onDraftChange({
      active: Boolean(instrument && quote && entryRef > 0 && enableTpSl),
      side,
      lotSize,
      pipValueUsd,
      entryPrice: entryRef,
      tpPrice,
      slPrice,
    })
  }, [instrument, quote, entryRef, enableTpSl, side, lotSize, pipValueUsd, tpPrice, slPrice, onDraftChange])

  const resolvedOrderType: ForexOrderType =
    orderMode === "MARKET"
      ? "MARKET"
      : orderMode === "LIMIT"
        ? side === "BUY"
          ? "BUY_LIMIT"
          : "SELL_LIMIT"
        : side === "BUY"
          ? "BUY_STOP"
          : "SELL_STOP"

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!instrument || !quote || lotSize <= 0) return
    setSubmitting(true)
    try {
      await onSubmitOrder({
        symbol: instrument.symbol,
        side,
        order_type: resolvedOrderType,
        lot_size: lotSize,
        limit_or_stop_price: orderMode === "MARKET" ? null : entryRef,
        tp_price: tpPrice,
        sl_price: slPrice,
        acknowledge_context_warning: ackShock,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <aside
      aria-label="Forex Order Ticket"
      className="flex h-full flex-col border-l border-bn-line bg-bn-bg text-[11.5px]"
    >
      {/* Header: Pair + Bid/Ask + Spread + Session */}
      <div className="border-b border-bn-line bg-[#14161b] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-bold text-bn-text">
            {instrument?.display_name ?? "EUR/USD"}
          </span>
          <span className="tnum rounded bg-bn-card px-1.5 py-0.5 text-[10.5px] font-semibold text-bn-yellow">
            Spread: {quote ? `${quote.spread_pips.toFixed(1)} pips` : "--"}
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between text-[10.5px] text-bn-sub">
          <span>
            Session:{" "}
            <strong className="text-bn-text">
              {sessionClock?.primary_session.replace("_", " ") ?? "LONDON"}
            </strong>
          </span>
          <span>Leverage: 1:{leverage}</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="bn-scroll flex flex-1 flex-col gap-3 overflow-y-auto p-3">
        {/* Two-Tone Forex BUY (Ask) / SELL (Bid) Quote Buttons */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSide("SELL")}
            className={cn(
              "flex flex-col items-center rounded border py-2 transition-colors",
              side === "SELL"
                ? "border-bn-red bg-bn-red/20 text-white"
                : "border-bn-line bg-bn-card text-bn-sub hover:border-bn-red/50",
            )}
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-bn-red">
              SELL / SHORT (Bid)
            </span>
            <span className="tnum mt-0.5 font-mono text-[14px] font-bold text-bn-text">
              {quote ? quote.bid.toFixed(precision) : "--"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSide("BUY")}
            className={cn(
              "flex flex-col items-center rounded border py-2 transition-colors",
              side === "BUY"
                ? "border-bn-green bg-bn-green/20 text-white"
                : "border-bn-line bg-bn-card text-bn-sub hover:border-bn-green/50",
            )}
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-bn-green">
              BUY / LONG (Ask)
            </span>
            <span className="tnum mt-0.5 font-mono text-[14px] font-bold text-bn-text">
              {quote ? quote.ask.toFixed(precision) : "--"}
            </span>
          </button>
        </div>

        {/* Order Type Selector: Market | Limit | Stop */}
        <div>
          <div className="mb-1 text-[10.5px] text-bn-sub">Order Execution Type</div>
          <div className="grid grid-cols-3 gap-1 rounded bg-bn-card p-1 text-[11px] font-semibold">
            {(
              [
                { id: "MARKET", label: "Market" },
                { id: "LIMIT", label: side === "BUY" ? "Buy Limit" : "Sell Limit" },
                { id: "STOP", label: side === "BUY" ? "Buy Stop" : "Sell Stop" },
              ] as { id: OrderMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOrderMode(opt.id)}
                className={cn(
                  "rounded py-1.5 transition-colors",
                  orderMode === opt.id
                    ? "bg-bn-card2 text-bn-yellow"
                    : "text-bn-sub hover:text-bn-text",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Pending Trigger Price (Limit / Stop) */}
        {orderMode !== "MARKET" && (
          <div className="space-y-1">
            <label className="flex h-9 items-center justify-between rounded bg-bn-card2/80 px-3 focus-within:ring-1 focus-within:ring-bn-yellow/80">
              <span className="text-[11px] text-bn-sub">
                {orderMode === "LIMIT" ? "Limit Price" : "Stop Trigger"}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={triggerPriceStr}
                onChange={(e) => setTriggerPriceStr(e.target.value)}
                className="tnum w-28 bg-transparent text-right font-mono text-[12.5px] font-semibold text-bn-text focus:outline-none"
              />
            </label>
            <p className="text-[10px] text-bn-sub">
              {resolvedOrderType === "BUY_LIMIT" && "Harus di bawah Ask saat ini (entry pullback)."}
              {resolvedOrderType === "SELL_LIMIT" && "Harus di atas Bid saat ini (entry pullback)."}
              {resolvedOrderType === "BUY_STOP" && "Harus di atas Ask saat ini (entry breakout naik)."}
              {resolvedOrderType === "SELL_STOP" && "Harus di bawah Bid saat ini (entry breakout turun)."}
            </p>
          </div>
        )}

        {/* Lot Size + Quick Lot Buttons + Pip Value / Margin */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-bn-sub">Volume (Lot Size)</span>
            <span className="tnum text-bn-sub">{units.toLocaleString("en-US")} units</span>
          </div>

          <label className="flex h-9 items-center justify-between rounded bg-bn-card2/80 px-3 focus-within:ring-1 focus-within:ring-bn-yellow/80">
            <span className="text-[11px] text-bn-sub">Lot</span>
            <input
              type="text"
              inputMode="decimal"
              value={lotStr}
              onChange={(e) => setLotStr(e.target.value)}
              className="tnum w-24 bg-transparent text-right font-mono text-[13px] font-bold text-bn-text focus:outline-none"
            />
            <span className="text-[11px] font-semibold text-bn-yellow">LOT</span>
          </label>

          <div className="grid grid-cols-5 gap-1">
            {QUICK_LOTS.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLotStr(l.toFixed(2))}
                className={cn(
                  "tnum rounded py-1 text-[10.5px] font-semibold transition-colors",
                  Math.abs(lotSize - l) < 1e-6
                    ? "bg-bn-yellow/20 text-bn-yellow"
                    : "bg-bn-card text-bn-sub hover:bg-bn-card2 hover:text-bn-text",
                )}
              >
                {l}
              </button>
            ))}
          </div>

          <div className="tnum grid grid-cols-2 gap-1.5 rounded bg-bn-card/70 px-2.5 py-2 text-[10.5px]">
            <div>
              <span className="text-bn-sub">Pip Value: </span>
              <strong className="text-bn-text">${pipValueUsd.toFixed(2)}/p</strong>
            </div>
            <div className="text-right">
              <span className="text-bn-sub">Est. Margin: </span>
              <strong className="text-bn-yellow">${estMarginUsd.toFixed(2)}</strong>
            </div>
          </div>
        </div>

        {/* Stop Loss & Take Profit Module (3 Synchronized Modes) */}
        <div className="space-y-2 rounded border border-bn-line bg-bn-card/45 p-2.5">
          <div className="flex items-center justify-between">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-bn-text">
              <input
                type="checkbox"
                checked={enableTpSl}
                onChange={(e) => setEnableTpSl(e.target.checked)}
                className="accent-bn-yellow"
              />
              <span>Stop Loss & Take Profit</span>
            </label>
            {enableTpSl && (
              <div className="flex items-center gap-1 text-[10px]">
                {(["pips", "price", "risk"] as SlTpInputMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setInputMode(m)}
                    className={cn(
                      "rounded px-1.5 py-0.5 uppercase font-semibold",
                      inputMode === m
                        ? "bg-bn-yellow text-[#181a20]"
                        : "bg-bn-card2 text-bn-sub hover:text-bn-text",
                    )}
                  >
                    {m === "risk" ? "USD $" : m}
                  </button>
                ))}
              </div>
            )}
          </div>

          {enableTpSl && (
            <div className="space-y-2 pt-1">
              {/* SL Input */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="font-semibold text-bn-red">Stop Loss (SL)</span>
                  <span className="tnum text-bn-sub">
                    Price: <strong className="text-bn-text">{slPrice?.toFixed(precision) ?? "--"}</strong>
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={
                    inputMode === "pips"
                      ? slPipsStr
                      : inputMode === "price"
                        ? slPrice ?? ""
                        : estLossUsd.toFixed(2)
                  }
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    if (inputMode === "pips") setSlPipsStr(e.target.value)
                    else if (inputMode === "price" && entryRef > 0) {
                      const d = side === "BUY" ? (entryRef - v) / pipSize : (v - entryRef) / pipSize
                      if (d > 0) setSlPipsStr(d.toFixed(1))
                    } else if (inputMode === "risk" && pipValueUsd > 0) {
                      setSlPipsStr((v / pipValueUsd).toFixed(1))
                    }
                  }}
                  className="tnum h-8 w-full rounded bg-bn-card2 px-2.5 text-right font-mono text-[12px] font-semibold text-bn-text focus:outline-none focus:ring-1 focus:ring-bn-red/70"
                />
                <div className="tnum flex justify-between text-[10px] text-bn-sub">
                  <span>{slPips.toFixed(1)} pips</span>
                  <span className="text-bn-red">
                    -${estLossUsd.toFixed(2)} (-{equity > 0 ? ((estLossUsd / equity) * 100).toFixed(2) : "0.00"}% eq)
                  </span>
                </div>
              </div>

              {/* TP Input */}
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="font-semibold text-bn-green">Take Profit (TP)</span>
                  <span className="tnum text-bn-sub">
                    Price: <strong className="text-bn-text">{tpPrice?.toFixed(precision) ?? "--"}</strong>
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={
                    inputMode === "pips"
                      ? tpPipsStr
                      : inputMode === "price"
                        ? tpPrice ?? ""
                        : estGainUsd.toFixed(2)
                  }
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    if (inputMode === "pips") setTpPipsStr(e.target.value)
                    else if (inputMode === "price" && entryRef > 0) {
                      const d = side === "BUY" ? (v - entryRef) / pipSize : (entryRef - v) / pipSize
                      if (d > 0) setTpPipsStr(d.toFixed(1))
                    } else if (inputMode === "risk" && pipValueUsd > 0) {
                      setTpPipsStr((v / pipValueUsd).toFixed(1))
                    }
                  }}
                  className="tnum h-8 w-full rounded bg-bn-card2 px-2.5 text-right font-mono text-[12px] font-semibold text-bn-text focus:outline-none focus:ring-1 focus:ring-bn-green/70"
                />
                <div className="tnum flex justify-between text-[10px] text-bn-sub">
                  <span>{tpPips.toFixed(1)} pips</span>
                  <span className="text-bn-green">
                    +${estGainUsd.toFixed(2)} (+{equity > 0 ? ((estGainUsd / equity) * 100).toFixed(2) : "0.00"}% eq)
                  </span>
                </div>
              </div>

              <div className="tnum flex items-center justify-between border-t border-bn-line/60 pt-1.5 text-[10.5px]">
                <span className="text-bn-sub">
                  R:R = <strong className="text-bn-text">{rrRatio ? `1 : ${rrRatio.toFixed(2)}` : "--"}</strong>
                </span>
                <span className="text-bn-sub">
                  Est. Cost: <strong className="text-bn-yellow">-${(estCommUsd + estSpreadUsd).toFixed(2)}</strong>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Context Shock Guard Banner (Phase 7/8 Integration) */}
        {shockGuard && (
          <div
            className={cn(
              "rounded border p-2.5 text-[10.5px]",
              shockGuard.warning_active
                ? "border-bn-yellow/60 bg-bn-yellow/10 text-bn-yellow"
                : "border-bn-line bg-bn-card/55 text-bn-sub",
            )}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {shockGuard.warning_active ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-bn-yellow" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-bn-green" />
              )}
              <span className="truncate">Context Guard: {shockGuard.regime}</span>
            </div>
            <p className="mt-1 leading-snug opacity-90">{shockGuard.headline_summary}</p>
            {shockGuard.warning_active && (
              <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 font-semibold text-bn-text">
                <input
                  type="checkbox"
                  checked={ackShock}
                  onChange={(e) => setAckShock(e.target.checked)}
                  className="accent-bn-yellow"
                />
                <span>Saya paham risiko spread widening & tetap lanjut</span>
              </label>
            )}
          </div>
        )}

        {/* Primary Submit Button */}
        <button
          type="submit"
          disabled={submitting || !instrument || !quote || lotSize <= 0}
          className={cn(
            "h-10 w-full rounded text-[12.5px] font-bold tracking-wide text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45",
            side === "BUY" ? "bg-bn-green" : "bg-bn-red",
          )}
        >
          {submitting
            ? "Memproses..."
            : `PLACE PAPER ${resolvedOrderType.replace("_", " ")} ${lotSize.toFixed(2)} LOT (${
                side === "BUY" ? "ASK" : "BID"
              })`}
        </button>

        <p className="text-center text-[10px] text-bn-sub">
          100% Virtual Paper Execution · Zero Live Broker / Zero Real Funds
        </p>
      </form>
    </aside>
  )
}
