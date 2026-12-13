import * as React from "react"
import { fxApi, FxApiError } from "@/lib/fxApiClient"
import type {
  ActiveIndicatorConfig,
  CandlesResponse,
  FeedMode,
  FxSessionPayload,
  IndicatorPresetRecord,
  TimeframeKey,
} from "@/lib/fxTypes"
import { DEFAULT_ACTIVE_INDICATORS } from "@/components/forex/indicatorCatalog"

export interface ToastNotice {
  id: number
  kind: "ok" | "err" | "warn"
  message: string
}

export interface LiveCandleTickPayload {
  symbol: string
  timeframe: TimeframeKey
  start_time_us: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  is_closed: boolean
  seq: number
}

interface FxTerminalContextValue {
  session: FxSessionPayload | null
  candles: CandlesResponse | null
  liveBarTick: LiveCandleTickPayload | null
  gatewayConnected: boolean
  loading: boolean
  activeSymbol: string
  timeframe: TimeframeKey
  streamPaused: boolean
  streamSpeed: 1 | 3 | 10
  activeIndicators: ActiveIndicatorConfig[]
  presets: IndicatorPresetRecord[]
  toast: ToastNotice | null
  notify: (kind: ToastNotice["kind"], message: string) => void
  selectSymbol: (symbol: string) => void
  selectTimeframe: (tf: TimeframeKey) => void
  setStreamPlayback: (opts: { paused?: boolean; speed?: 1 | 3 | 10 }) => Promise<void>
  setActiveIndicators: React.Dispatch<React.SetStateAction<ActiveIndicatorConfig[]>>
  refreshAll: (refreshLive?: boolean) => Promise<void>
  switchFeedMode: (mode: FeedMode) => Promise<void>
  toggleShockGuardSim: (enabled: boolean) => Promise<void>
  applyDemoProfile: (payload: Parameters<typeof fxApi.applyAccountProfile>[0]) => Promise<void>
  placeOrder: (payload: Parameters<typeof fxApi.placeOrder>[0]) => Promise<boolean>
  cancelPendingOrder: (orderId: string) => Promise<void>
  cancelAllPendingOrders: () => Promise<void>
  modifyPositionTpSl: (positionId: string, tp: number | null, sl: number | null) => Promise<void>
  setBreakEven: (positionId: string) => Promise<void>
  partialClosePosition: (positionId: string, closeLot: number) => Promise<void>
  closePosition: (positionId: string) => Promise<void>
  closeAllPositions: () => Promise<void>
  bulkOperatePositions: (
    action: "CLOSE_ALL" | "CLOSE_PROFITABLE" | "CLOSE_LOSING" | "SET_ALL_BEP" | "CLOSE_SELECTED",
    positionIds?: string[],
  ) => Promise<void>
  stepReplay: (steps?: number) => Promise<void>
  resetReplay: () => Promise<void>
  saveIndicatorPreset: (name: string, description?: string) => Promise<void>
  deleteIndicatorPreset: (presetId: string) => Promise<void>
}

const FxTerminalContext = React.createContext<FxTerminalContextValue | null>(null)

export function FxTerminalProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<FxSessionPayload | null>(null)
  const [candles, setCandles] = React.useState<CandlesResponse | null>(null)
  const [liveBarTick, setLiveBarTick] = React.useState<LiveCandleTickPayload | null>(null)
  const [gatewayConnected, setGatewayConnected] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [activeSymbol, setActiveSymbol] = React.useState<string>("EURUSD")
  const [timeframe, setTimeframe] = React.useState<TimeframeKey>("1h")
  const [streamPaused, setStreamPaused] = React.useState(false)
  const [streamSpeed, setStreamSpeed] = React.useState<1 | 3 | 10>(1)
  const [activeIndicators, setActiveIndicators] = React.useState<ActiveIndicatorConfig[]>(
    DEFAULT_ACTIVE_INDICATORS,
  )
  const [presets, setPresets] = React.useState<IndicatorPresetRecord[]>([])
  const [toast, setToast] = React.useState<ToastNotice | null>(null)

  const toastIdRef = React.useRef(1)
  const activeSymbolRef = React.useRef(activeSymbol)
  const timeframeRef = React.useRef(timeframe)

  React.useEffect(() => {
    activeSymbolRef.current = activeSymbol
    timeframeRef.current = timeframe
  }, [activeSymbol, timeframe])

  const notify = React.useCallback((kind: ToastNotice["kind"], message: string) => {
    const id = toastIdRef.current++
    setToast({ id, kind, message })
  }, [])

  React.useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(t)
  }, [toast])

  const loadCandles = React.useCallback(
    async (sym: string, tf: TimeframeKey, inds: ActiveIndicatorConfig[]) => {
      const data = await fxApi.getCandles(sym, tf, 180, inds)
      setCandles(data)
    },
    [],
  )

  const refreshAll = React.useCallback(
    async (refreshLive = false) => {
      try {
        const [sess, cand, pres] = await Promise.all([
          fxApi.getSession(activeSymbol, refreshLive),
          fxApi.getCandles(activeSymbol, timeframe, 180, activeIndicators),
          fxApi.listIndicatorPresets(),
        ])
        setSession(sess)
        setCandles(cand)
        setPresets(pres.presets)
        setGatewayConnected(true)
      } catch {
        setGatewayConnected(false)
      } finally {
        setLoading(false)
      }
    },
    [activeSymbol, timeframe, activeIndicators],
  )

  // Initial load & sync active symbol/timeframe to gateway live streamer
  React.useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        await fxApi
          .controlStream({ active_symbol: activeSymbol, active_timeframe: timeframe })
          .catch(() => {})
        const [sess, cand, pres] = await Promise.all([
          fxApi.getSession(activeSymbol, false),
          fxApi.getCandles(activeSymbol, timeframe, 180, activeIndicators),
          fxApi.listIndicatorPresets(),
        ])
        if (cancelled) return
        setSession(sess)
        setCandles(cand)
        setPresets(pres.presets)
        setLiveBarTick(null)
        setGatewayConnected(true)
      } catch {
        if (!cancelled) setGatewayConnected(false)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [activeSymbol, timeframe, activeIndicators])

  // Real-time SSE subscription: live moving quotes, forming candles, PnL, & execution alerts!
  React.useEffect(() => {
    if (!gatewayConnected) return
    let es: EventSource | null = null
    try {
      es = new EventSource("/api/fx/stream")

      es.addEventListener("quote.tick", (ev) => {
        try {
          const env = JSON.parse((ev as MessageEvent).data) as {
            timestamp_us: number
            source: FeedMode
            payload?: { symbol: string; bid: number; ask: number; spread_pips: number }
          }
          const q = env.payload
          if (!q) return
          setSession((prev) => {
            if (!prev) return prev
            const existing = prev.quotes[q.symbol]
            const updatedQuote = {
              symbol: q.symbol,
              bid: q.bid,
              ask: q.ask,
              mid: (q.bid + q.ask) / 2,
              spread_price: Math.max(0, q.ask - q.bid),
              spread_pips: q.spread_pips,
              change_pct_24h: existing?.change_pct_24h ?? 0,
              high_24h: Math.max(existing?.high_24h ?? q.bid, q.bid),
              low_24h: Math.min(existing?.low_24h ?? q.bid, q.bid),
              timestamp_us: env.timestamp_us,
              source: env.source,
            }
            return {
              ...prev,
              quotes: { ...prev.quotes, [q.symbol]: updatedQuote },
              active_quote:
                q.symbol === activeSymbolRef.current ? updatedQuote : prev.active_quote,
            }
          })
        } catch {
          // ignore
        }
      })

      es.addEventListener("candle.update", (ev) => {
        try {
          const env = JSON.parse((ev as MessageEvent).data) as {
            seq: number
            payload?: Omit<LiveCandleTickPayload, "seq">
          }
          const p = env.payload
          if (!p) return
          if (p.symbol === activeSymbolRef.current && p.timeframe === timeframeRef.current) {
            setLiveBarTick({ ...p, seq: env.seq })
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener("position.pnl", (ev) => {
        try {
          const env = JSON.parse((ev as MessageEvent).data) as {
            payload?: {
              equity_usd: number
              used_margin_usd: number
              free_margin_usd: number
              margin_level_pct: number | null
              margin_call_active: boolean
              positions: Array<{
                position_id: string
                mark_price: number
                floating_pips: number
                floating_pnl_usd: number
                accrued_swap_usd: number
              }>
            }
          }
          const p = env.payload
          if (!p) return
          const posById = new Map(p.positions.map((x) => [x.position_id, x]))
          setSession((prev) => {
            if (!prev) return prev
            const totalFloating = p.positions.reduce((acc, x) => acc + x.floating_pnl_usd, 0)
            return {
              ...prev,
              account: {
                ...prev.account,
                equity_usd: p.equity_usd,
                used_margin_usd: p.used_margin_usd,
                free_margin_usd: p.free_margin_usd,
                margin_level_pct: p.margin_level_pct,
                margin_call_active: p.margin_call_active,
                floating_pnl_usd: Number(totalFloating.toFixed(2)),
              },
              open_positions: prev.open_positions.map((op) => {
                const live = posById.get(op.position_id)
                if (!live) return op
                return {
                  ...op,
                  mark_price: live.mark_price,
                  floating_pips: live.floating_pips,
                  floating_pnl_usd: live.floating_pnl_usd,
                  accrued_swap_usd: live.accrued_swap_usd,
                }
              }),
            }
          })
        } catch {
          // ignore
        }
      })

      es.addEventListener("session_update", (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as FxSessionPayload
          setSession(parsed)
        } catch {
          // ignore
        }
      })

      es.addEventListener("replay_step", (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { session?: FxSessionPayload }
          if (parsed.session) setSession(parsed.session)
        } catch {
          // ignore
        }
      })

      es.addEventListener("position.closed", (ev) => {
        try {
          const env = JSON.parse((ev as MessageEvent).data) as {
            payload?: { symbol: string; close_reason: string; net_pnl_usd: number; realized_pips: number }
          }
          const p = env.payload
          if (p && p.close_reason !== "MANUAL_CLOSE") {
            notify(
              p.close_reason === "STOP_OUT" || p.close_reason === "SL_HIT" ? "warn" : "ok",
              `[${p.close_reason}] ${p.symbol}: ${p.net_pnl_usd >= 0 ? "+" : "-"}$${Math.abs(p.net_pnl_usd).toFixed(2)} (${p.realized_pips >= 0 ? "+" : ""}${p.realized_pips.toFixed(1)}p)`,
            )
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener("context.alert", (ev) => {
        try {
          const env = JSON.parse((ev as MessageEvent).data) as {
            payload?: { warning_active: boolean; headline: string }
          }
          if (env.payload?.warning_active) {
            notify("warn", `Context Alert: ${env.payload.headline}`)
          }
        } catch {
          // ignore
        }
      })
    } catch {
      // ignore SSE error
    }
    return () => {
      es?.close()
    }
  }, [gatewayConnected, notify])

  const handleApiError = React.useCallback(
    (err: unknown) => {
      if (err instanceof FxApiError) {
        notify(err.status === 409 ? "warn" : "err", err.message)
      } else {
        notify("err", err instanceof Error ? err.message : "Gateway tidak terjangkau")
      }
    },
    [notify],
  )

  const setStreamPlayback = React.useCallback(
    async (opts: { paused?: boolean; speed?: 1 | 3 | 10 }) => {
      try {
        const res = await fxApi.controlStream({
          paused: opts.paused,
          speed: opts.speed,
          active_symbol: activeSymbol,
          active_timeframe: timeframe,
        })
        setStreamPaused(res.paused)
        setStreamSpeed(res.speed)
      } catch (err) {
        handleApiError(err)
      }
    },
    [activeSymbol, timeframe, handleApiError],
  )

  const switchFeedMode = React.useCallback(
    async (mode: FeedMode) => {
      try {
        const sess = await fxApi.setMode({ mode })
        setSession(sess)
        await loadCandles(activeSymbol, timeframe, activeIndicators)
        notify(
          "ok",
          mode === "LIVE_PUBLIC"
            ? "Mode LIVE REALTIME aktif (Binance WS + FX Stream)."
            : "Mode OFFLINE SIM REALTIME aktif (100% lokal & deterministik).",
        )
      } catch (err) {
        handleApiError(err)
      }
    },
    [activeSymbol, timeframe, activeIndicators, loadCandles, notify, handleApiError],
  )

  const toggleShockGuardSim = React.useCallback(
    async (enabled: boolean) => {
      try {
        const sess = await fxApi.setMode({ shock_guard_sim: enabled })
        setSession(sess)
        notify(
          enabled ? "warn" : "ok",
          enabled
            ? "Simulasi High-Impact Shock Guard AKTIF (order memerlukan konfirmasi)."
            : "Simulasi Shock Guard dinonaktifkan.",
        )
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const applyDemoProfile = React.useCallback(
    async (payload: Parameters<typeof fxApi.applyAccountProfile>[0]) => {
      try {
        const sess = await fxApi.applyAccountProfile(payload)
        setSession(sess)
        notify(
          "ok",
          `Akun demo direset: ${sess.account.label} ($${sess.account.balance_usd.toLocaleString("en-US")}).`,
        )
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const placeOrder = React.useCallback(
    async (payload: Parameters<typeof fxApi.placeOrder>[0]): Promise<boolean> => {
      try {
        const res = await fxApi.placeOrder(payload)
        setSession(res.session)
        notify(
          "ok",
          `[PAPER ${payload.order_type}] ${payload.side} ${payload.lot_size.toFixed(2)} lot ${payload.symbol} berhasil dicatat.`,
        )
        return true
      } catch (err) {
        handleApiError(err)
        return false
      }
    },
    [notify, handleApiError],
  )

  const cancelPendingOrder = React.useCallback(
    async (orderId: string) => {
      try {
        const res = await fxApi.cancelPendingOrder(orderId)
        setSession(res.session)
        notify("ok", "Pending order dibatalkan.")
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const cancelAllPendingOrders = React.useCallback(async () => {
    try {
      const res = await fxApi.cancelAllPendingOrders()
      setSession(res.session)
      notify("ok", `${res.cancelled_count} pending order dibatalkan.`)
    } catch (err) {
      handleApiError(err)
    }
  }, [notify, handleApiError])

  const modifyPositionTpSl = React.useCallback(
    async (positionId: string, tp: number | null, sl: number | null) => {
      try {
        const res = await fxApi.modifyPositionTpSl(positionId, { tp_price: tp, sl_price: sl })
        setSession(res.session)
        notify("ok", "TP / SL posisi berhasil diperbarui.")
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const setBreakEven = React.useCallback(
    async (positionId: string) => {
      try {
        const res = await fxApi.setBreakEven(positionId)
        setSession(res.session)
        notify("ok", "SL dipindahkan ke Break-Even (BEP + komisi).")
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const partialClosePosition = React.useCallback(
    async (positionId: string, closeLot: number) => {
      try {
        const res = await fxApi.partialClosePosition(positionId, closeLot)
        setSession(res.session)
        notify("ok", `Partial close ${closeLot.toFixed(2)} lot selesai.`)
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const closePosition = React.useCallback(
    async (positionId: string) => {
      try {
        const res = await fxApi.closePosition(positionId)
        setSession(res.session)
        notify("ok", "Posisi ditutup & dicatat ke Jurnal.")
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const closeAllPositions = React.useCallback(async () => {
    try {
      const res = await fxApi.closeAllPositions()
      setSession(res.session)
      notify("ok", "Semua posisi terbuka ditutup.")
    } catch (err) {
      handleApiError(err)
    }
  }, [notify, handleApiError])

  const bulkOperatePositions = React.useCallback(
    async (
      action: "CLOSE_ALL" | "CLOSE_PROFITABLE" | "CLOSE_LOSING" | "SET_ALL_BEP" | "CLOSE_SELECTED",
      positionIds?: string[],
    ) => {
      try {
        const res = await fxApi.bulkOperatePositions({ action, position_ids: positionIds })
        setSession(res.session)
        notify(
          "ok",
          `Bulk ${action.replace(/_/g, " ")}: ${res.affected_count} posisi diproses (${res.skipped_count} dilewati).`,
        )
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  const stepReplay = React.useCallback(
    async (steps = 1) => {
      try {
        const res = await fxApi.stepReplay(activeSymbol, timeframe, steps)
        setSession(res.session)
        await loadCandles(activeSymbol, timeframe, activeIndicators)
        if (res.events.length > 0) {
          const lastEv = res.events[res.events.length - 1]
          notify(
            lastEv.event_type === "STOP_OUT" || lastEv.event_type === "MARGIN_CALL" ? "warn" : "ok",
            lastEv.message,
          )
        }
      } catch (err) {
        handleApiError(err)
      }
    },
    [activeSymbol, timeframe, activeIndicators, loadCandles, notify, handleApiError],
  )

  const resetReplay = React.useCallback(async () => {
    try {
      const sess = await fxApi.resetReplay(activeSymbol)
      setSession(sess)
      await loadCandles(activeSymbol, timeframe, activeIndicators)
      notify("ok", `Replay ${activeSymbol} direset.`)
    } catch (err) {
      handleApiError(err)
    }
  }, [activeSymbol, timeframe, activeIndicators, loadCandles, notify, handleApiError])

  const saveIndicatorPreset = React.useCallback(
    async (name: string, description?: string) => {
      try {
        const res = await fxApi.saveIndicatorPreset({
          name,
          description,
          indicators: activeIndicators,
        })
        setPresets(res.presets)
        notify("ok", `Preset "${name}" tersimpan di SQLite lokal.`)
      } catch (err) {
        handleApiError(err)
      }
    },
    [activeIndicators, notify, handleApiError],
  )

  const deleteIndicatorPreset = React.useCallback(
    async (presetId: string) => {
      try {
        const res = await fxApi.deleteIndicatorPreset(presetId)
        setPresets(res.presets)
        notify("ok", "Preset kustom dihapus.")
      } catch (err) {
        handleApiError(err)
      }
    },
    [notify, handleApiError],
  )

  return (
    <FxTerminalContext.Provider
      value={{
        session,
        candles,
        liveBarTick,
        gatewayConnected,
        loading,
        activeSymbol,
        timeframe,
        streamPaused,
        streamSpeed,
        activeIndicators,
        presets,
        toast,
        notify,
        selectSymbol: setActiveSymbol,
        selectTimeframe: setTimeframe,
        setStreamPlayback,
        setActiveIndicators,
        refreshAll,
        switchFeedMode,
        toggleShockGuardSim,
        applyDemoProfile,
        placeOrder,
        cancelPendingOrder,
        cancelAllPendingOrders,
        modifyPositionTpSl,
        setBreakEven,
        partialClosePosition,
        closePosition,
        closeAllPositions,
        bulkOperatePositions,
        stepReplay,
        resetReplay,
        saveIndicatorPreset,
        deleteIndicatorPreset,
      }}
    >
      {children}
    </FxTerminalContext.Provider>
  )
}

export function useFxTerminal() {
  const ctx = React.useContext(FxTerminalContext)
  if (!ctx) throw new Error("useFxTerminal must be used inside FxTerminalProvider")
  return ctx
}
