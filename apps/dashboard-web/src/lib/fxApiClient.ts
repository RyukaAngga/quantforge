import type {
  ActiveIndicatorConfig,
  CandlesResponse,
  ContextDashboardPayload,
  FeedMode,
  ForexOrderType,
  ForexSide,
  FxSessionPayload,
  IndicatorPresetRecord,
  JournalResponse,
  StrategyLabReport,
  TimeframeKey,
} from "@/lib/fxTypes"
import { getCatalogEntry } from "@/components/forex/indicatorCatalog"

export class FxApiError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: Record<string, unknown>

  constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })
  const text = await res.text()
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  if (!res.ok) {
    throw new FxApiError(
      String(body.error ?? "API_ERROR"),
      String(body.message ?? `HTTP ${res.status}`),
      res.status,
      (body.details as Record<string, unknown> | undefined) ?? undefined,
    )
  }
  return body as T
}

export const fxApi = {
  getSession(symbol?: string, refresh = false): Promise<FxSessionPayload> {
    const qs = new URLSearchParams()
    if (symbol) qs.set("symbol", symbol)
    if (refresh) qs.set("refresh", "1")
    return requestJson(`/api/fx/session?${qs.toString()}`)
  },

  setMode(payload: { mode?: FeedMode; shock_guard_sim?: boolean }): Promise<FxSessionPayload> {
    return requestJson("/api/fx/mode", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  applyAccountProfile(payload: {
    profile_key?: string
    label?: string
    initial_balance_usd?: number
    leverage?: number
    friction_preset_key?: string
    margin_call_pct?: number
    stop_out_pct?: number
  }): Promise<FxSessionPayload> {
    return requestJson("/api/fx/account/profile", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  getCandles(
    symbol: string,
    tf: TimeframeKey,
    limit = 180,
    activeIndicators: ActiveIndicatorConfig[] = [],
  ): Promise<CandlesResponse> {
    const qs = new URLSearchParams({ symbol, tf, limit: String(limit) })
    for (const ind of activeIndicators) {
      const entry = getCatalogEntry(ind.key)
      if (!entry?.engineParamMap) continue
      for (const [paramKey, engineKey] of Object.entries(entry.engineParamMap)) {
        const val = ind.params[paramKey]
        if (typeof val === "number" && Number.isFinite(val) && val > 0) {
          qs.set(`ind_${engineKey}`, String(val))
        }
      }
    }
    return requestJson(`/api/fx/candles?${qs.toString()}`)
  },

  listIndicatorPresets(): Promise<{ presets: IndicatorPresetRecord[] }> {
    return requestJson("/api/fx/indicators/presets")
  },

  saveIndicatorPreset(payload: {
    name: string
    description?: string
    indicators: ActiveIndicatorConfig[]
  }): Promise<{ presets: IndicatorPresetRecord[] }> {
    return requestJson("/api/fx/indicators/presets", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  deleteIndicatorPreset(presetId: string): Promise<{ deleted: boolean; presets: IndicatorPresetRecord[] }> {
    return requestJson(`/api/fx/indicators/presets/${encodeURIComponent(presetId)}`, {
      method: "DELETE",
    })
  },

  placeOrder(payload: {
    symbol: string
    side: ForexSide
    order_type: ForexOrderType
    lot_size: number
    limit_or_stop_price?: number | null
    tp_price?: number | null
    sl_price?: number | null
    acknowledge_context_warning?: boolean
    source_type?: "MANUAL" | "AUTO_SIGNAL"
    signal_id?: string | null
  }): Promise<{ session: FxSessionPayload }> {
    return requestJson("/api/fx/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  cancelPendingOrder(orderId: string): Promise<{ session: FxSessionPayload }> {
    return requestJson(`/api/fx/orders/${encodeURIComponent(orderId)}`, {
      method: "DELETE",
    })
  },

  modifyPositionTpSl(
    positionId: string,
    payload: { tp_price?: number | null; sl_price?: number | null },
  ): Promise<{ session: FxSessionPayload }> {
    return requestJson(`/api/fx/positions/${encodeURIComponent(positionId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    })
  },

  setBreakEven(positionId: string): Promise<{ session: FxSessionPayload }> {
    return requestJson(`/api/fx/positions/${encodeURIComponent(positionId)}/bep`, {
      method: "POST",
    })
  },

  partialClosePosition(positionId: string, closeLot: number): Promise<{ session: FxSessionPayload }> {
    return requestJson(`/api/fx/positions/${encodeURIComponent(positionId)}/partial-close`, {
      method: "POST",
      body: JSON.stringify({ close_lot: closeLot }),
    })
  },

  closePosition(positionId: string): Promise<{ session: FxSessionPayload }> {
    return requestJson(`/api/fx/positions/${encodeURIComponent(positionId)}/close`, {
      method: "POST",
    })
  },

  closeAllPositions(): Promise<{ session: FxSessionPayload }> {
    return requestJson("/api/fx/positions/close-all", { method: "POST" })
  },

  bulkOperatePositions(payload: {
    action: "CLOSE_ALL" | "CLOSE_PROFITABLE" | "CLOSE_LOSING" | "SET_ALL_BEP" | "CLOSE_SELECTED"
    position_ids?: string[]
  }): Promise<{ affected_count: number; skipped_count: number; session: FxSessionPayload }> {
    return requestJson("/api/fx/positions/bulk", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  cancelAllPendingOrders(): Promise<{ cancelled_count: number; session: FxSessionPayload }> {
    return requestJson("/api/fx/orders/cancel-all", { method: "POST" })
  },

  controlStream(payload: {
    paused?: boolean
    speed?: 1 | 3 | 10
    active_symbol?: string
    active_timeframe?: TimeframeKey
  }): Promise<{ paused: boolean; speed: 1 | 3 | 10; active_symbol: string; active_timeframe: TimeframeKey }> {
    return requestJson("/api/fx/stream/control", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  },

  stepReplay(
    symbol: string,
    timeframe: TimeframeKey,
    steps = 1,
  ): Promise<{
    events: Array<{ event_type: string; message: string }>
    session: FxSessionPayload
  }> {
    return requestJson("/api/fx/replay/step", {
      method: "POST",
      body: JSON.stringify({ symbol, timeframe, steps }),
    })
  },

  resetReplay(symbol?: string): Promise<FxSessionPayload> {
    return requestJson("/api/fx/replay/reset", {
      method: "POST",
      body: JSON.stringify({ symbol }),
    })
  },

  getContext(symbol: string): Promise<ContextDashboardPayload> {
    return requestJson(`/api/fx/context?symbol=${encodeURIComponent(symbol)}`)
  },

  runStrategyLab(
    symbol: string,
    timeframe: TimeframeKey,
    horizon: 5 | 15 | 60 = 15,
  ): Promise<StrategyLabReport> {
    return requestJson("/api/fx/strategy-lab/run", {
      method: "POST",
      body: JSON.stringify({ symbol, timeframe, horizon }),
    })
  },

  getJournal(): Promise<JournalResponse> {
    return requestJson("/api/fx/journal")
  },

  saveJournalNote(
    positionId: string,
    payload: {
      setup_tag?: string
      emotion_tag?: string
      aligned_with_quantforge_signal?: boolean
      notes_text?: string
    },
  ): Promise<{ note: unknown }> {
    return requestJson(`/api/fx/journal/${encodeURIComponent(positionId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    })
  },
}
