import * as React from "react"
import { Eye, EyeOff, Plus, Save, Search, Settings2, Trash2, X } from "lucide-react"
import {
  DEFAULT_ACTIVE_INDICATORS,
  INDICATOR_CATALOG,
  type IndicatorCatalogEntry,
} from "@/components/forex/indicatorCatalog"
import type { ActiveIndicatorConfig, IndicatorPresetRecord } from "@/lib/fxTypes"
import { cn } from "@/lib/utils"

interface IndicatorPickerModalProps {
  open: boolean
  onClose: () => void
  activeIndicators: ActiveIndicatorConfig[]
  onChangeActiveIndicators: (next: ActiveIndicatorConfig[]) => void
  presets: IndicatorPresetRecord[]
  onSavePreset: (name: string, description?: string) => Promise<void>
  onDeletePreset: (presetId: string) => Promise<void>
}

type CatFilter = "all" | "trend" | "momentum" | "volatility" | "volume"

const CATEGORY_TABS: { id: CatFilter; label: string }[] = [
  { id: "all", label: "All (19)" },
  { id: "trend", label: "Trend & MA" },
  { id: "momentum", label: "Momentum" },
  { id: "volatility", label: "Volatility" },
  { id: "volume", label: "Volume & Flow" },
]

const COLOR_SWATCHES = ["#fcd535", "#38bdf8", "#0ecb81", "#f6465d", "#c084fc", "#f59e0b", "#2dd4bf", "#eaecef"]

export function IndicatorPickerModal({
  open,
  onClose,
  activeIndicators,
  onChangeActiveIndicators,
  presets,
  onSavePreset,
  onDeletePreset,
}: IndicatorPickerModalProps) {
  const [query, setQuery] = React.useState("")
  const [category, setCategory] = React.useState<CatFilter>("all")
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [savingPreset, setSavingPreset] = React.useState(false)
  const [presetName, setPresetName] = React.useState("")

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, onClose])

  if (!open) return null

  const activeKeys = new Set(activeIndicators.map((i) => i.key))
  const filteredCatalog = INDICATOR_CATALOG.filter((item) => {
    if (category !== "all" && item.category !== category) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      item.label.toLowerCase().includes(q) ||
      item.shortDesc.toLowerCase().includes(q) ||
      item.key.toLowerCase().includes(q)
    )
  })

  const toggleIndicator = (entry: IndicatorCatalogEntry) => {
    if (activeKeys.has(entry.key)) {
      onChangeActiveIndicators(activeIndicators.filter((i) => i.key !== entry.key))
    } else {
      onChangeActiveIndicators([
        ...activeIndicators,
        {
          id: `ind-${entry.key}`,
          key: entry.key,
          label: entry.label,
          category: entry.category,
          pane: entry.pane,
          visible: true,
          color: entry.defaultColor,
          params: { ...entry.defaultParams },
        },
      ])
    }
  }

  const toggleVisibility = (id: string) => {
    onChangeActiveIndicators(
      activeIndicators.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)),
    )
  }

  const removeIndicator = (id: string) => {
    onChangeActiveIndicators(activeIndicators.filter((i) => i.id !== id))
    if (editingId === id) setEditingId(null)
  }

  const updateIndicatorParam = (id: string, paramKey: string, val: number) => {
    onChangeActiveIndicators(
      activeIndicators.map((i) =>
        i.id === id ? { ...i, params: { ...i.params, [paramKey]: val } } : i,
      ),
    )
  }

  const updateIndicatorColor = (id: string, color: string) => {
    onChangeActiveIndicators(
      activeIndicators.map((i) => (i.id === id ? { ...i, color } : i)),
    )
  }

  const overlayCount = activeIndicators.filter((i) => i.pane === "overlay" && i.visible).length
  const subpaneCount = activeIndicators.filter((i) => i.pane === "subpane" && i.visible).length

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!presetName.trim()) return
    await onSavePreset(presetName.trim())
    setPresetName("")
    setSavingPreset(false)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Indicators and Causal Overlays"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-md border border-bn-line bg-bn-bg text-[12px] text-bn-text shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-bn-line bg-[#14161b] px-4 py-3">
          <div>
            <h2 className="text-[14px] font-bold tracking-wide text-bn-text">
              INDICATORS & CAUSAL OVERLAYS
            </h2>
            <p className="text-[11px] text-bn-sub">
              19 indikator kausal QuantForge Phase 6.5 (bar t hanya membaca bar ≤ t — zero look-ahead)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-bn-sub hover:bg-bn-card hover:text-bn-text"
            aria-label="Close indicator modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Category Tabs */}
        <div className="space-y-2.5 border-b border-bn-line px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 flex-1 items-center gap-2 rounded bg-bn-card px-2.5 focus-within:ring-1 focus-within:ring-bn-yellow/70">
              <Search className="h-3.5 w-3.5 text-bn-sub" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari indikator: RSI, EMA, Ichimoku, Supertrend, VWAP, ATR, MACD..."
                className="w-full bg-transparent text-[12px] text-bn-text placeholder:text-bn-sub focus:outline-none"
                autoFocus
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="text-[11px] text-bn-sub hover:text-bn-text"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setCategory(t.id)}
                className={cn(
                  "rounded px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  category === t.id
                    ? "bg-bn-yellow text-[#181a20]"
                    : "bg-bn-card text-bn-sub hover:bg-bn-card2 hover:text-bn-text",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2-Column Body: Left Catalog | Right Active + Presets */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-bn-line md:grid-cols-2 md:divide-x md:divide-y-0">
          {/* Left: Available Indicators */}
          <div className="bn-scroll flex max-h-[420px] flex-col overflow-y-auto p-3">
            <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-bn-sub">
              Daftar Indikator Tersedia ({filteredCatalog.length})
            </div>
            <div className="space-y-1">
              {filteredCatalog.map((item) => {
                const isAdded = activeKeys.has(item.key)
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleIndicator(item)}
                    className={cn(
                      "flex w-full items-center justify-between rounded border px-2.5 py-2 text-left transition-colors",
                      isAdded
                        ? "border-bn-yellow/40 bg-bn-card"
                        : "border-transparent hover:border-bn-line hover:bg-bn-card/50",
                    )}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.defaultColor }}
                        />
                        <span className="truncate font-semibold text-bn-text">{item.label}</span>
                        <span className="rounded bg-bn-card2 px-1.5 py-[1px] text-[9.5px] uppercase text-bn-sub">
                          {item.pane}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate pl-4 text-[10.5px] text-bn-sub">
                        {item.shortDesc}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded px-2 py-0.5 text-[10.5px] font-semibold",
                        isAdded
                          ? "bg-bn-yellow/20 text-bn-yellow"
                          : "bg-bn-card2 text-bn-sub",
                      )}
                    >
                      {isAdded ? "Aktif" : "+ Add"}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right: Active Indicators + Presets */}
          <div className="bn-scroll flex max-h-[420px] flex-col justify-between gap-4 overflow-y-auto p-3">
            <div>
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-bn-sub">
                Indikator Aktif di Chart ({activeIndicators.length})
              </div>
              {activeIndicators.length === 0 ? (
                <div className="rounded border border-dashed border-bn-line px-3 py-6 text-center text-[11px] text-bn-sub">
                  Belum ada indikator aktif. Pilih dari daftar di sebelah kiri.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {activeIndicators.map((ind) => {
                    const isEditing = editingId === ind.id
                    const paramEntries = Object.entries(ind.params)
                    return (
                      <div
                        key={ind.id}
                        className="rounded border border-bn-line bg-bn-card/65 p-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: ind.color }}
                            />
                            <span
                              className={cn(
                                "truncate font-semibold",
                                ind.visible ? "text-bn-text" : "text-bn-sub line-through",
                              )}
                            >
                              {ind.label}
                            </span>
                            <span className="text-[10px] text-bn-sub">
                              {paramEntries.map(([k, v]) => `${k}:${v}`).join(" · ") || ind.pane}
                            </span>
                          </div>

                          {/* 3 Instant Controls: Eye, Gear, Remove */}
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => toggleVisibility(ind.id)}
                              title={ind.visible ? "Sembunyikan" : "Tampilkan"}
                              className="rounded p-1 text-bn-sub hover:bg-bn-card2 hover:text-bn-text"
                            >
                              {ind.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(isEditing ? null : ind.id)}
                              title="Ubah Parameter & Warna"
                              className={cn(
                                "rounded p-1 hover:bg-bn-card2",
                                isEditing ? "bg-bn-card2 text-bn-yellow" : "text-bn-sub hover:text-bn-text",
                              )}
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeIndicator(ind.id)}
                              title="Hapus dari chart"
                              className="rounded p-1 text-bn-sub hover:bg-bn-red/20 hover:text-bn-red"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Inline Parameter & Color Editor */}
                        {isEditing && (
                          <div className="mt-2 space-y-2 border-t border-bn-line/80 pt-2">
                            {paramEntries.length > 0 && (
                              <div className="grid grid-cols-2 gap-2">
                                {paramEntries.map(([k, v]) => (
                                  <label key={k} className="flex items-center justify-between gap-2 rounded bg-bn-bg px-2 py-1 text-[11px]">
                                    <span className="capitalize text-bn-sub">{k}</span>
                                    <input
                                      type="number"
                                      step="any"
                                      min={1}
                                      value={v}
                                      onChange={(e) => {
                                        const n = Number(e.target.value)
                                        if (Number.isFinite(n) && n > 0) {
                                          updateIndicatorParam(ind.id, k, n)
                                        }
                                      }}
                                      className="tnum w-14 bg-transparent text-right font-semibold text-bn-text focus:outline-none"
                                    />
                                  </label>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10.5px] text-bn-sub">Color:</span>
                              {COLOR_SWATCHES.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() => updateIndicatorColor(ind.id, c)}
                                  className={cn(
                                    "h-4 w-4 rounded-full border",
                                    ind.color === c ? "border-white scale-110" : "border-transparent",
                                  )}
                                  style={{ backgroundColor: c }}
                                  aria-label={`Select color ${c}`}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Saved Presets (SQLite) */}
            <div className="border-t border-bn-line pt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-bn-sub">
                  Preset Tersimpan (SQLite Lokal)
                </span>
                <button
                  type="button"
                  onClick={() => setSavingPreset((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-bn-yellow hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  <span>Save New</span>
                </button>
              </div>

              {savingPreset && (
                <form onSubmit={handleSavePreset} className="mb-2 flex items-center gap-1.5">
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Nama preset (mis. Scalping London)..."
                    className="h-7 flex-1 rounded bg-bn-card px-2 text-[11px] text-bn-text placeholder:text-bn-sub focus:outline-none focus:ring-1 focus:ring-bn-yellow/70"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-7 items-center gap-1 rounded bg-bn-yellow px-2.5 text-[11px] font-semibold text-[#181a20]"
                  >
                    <Save className="h-3 w-3" />
                    <span>Simpan</span>
                  </button>
                </form>
              )}

              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <div
                    key={p.preset_id}
                    className="inline-flex items-center gap-1 rounded border border-bn-line bg-bn-card px-2 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => onChangeActiveIndicators(p.indicators)}
                      className="font-medium text-bn-text hover:text-bn-yellow"
                      title={p.description}
                    >
                      {p.name}
                    </button>
                    {!p.is_builtin && (
                      <button
                        type="button"
                        onClick={() => void onDeletePreset(p.preset_id)}
                        className="text-bn-sub hover:text-bn-red"
                        aria-label={`Delete preset ${p.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-bn-line bg-[#14161b] px-4 py-2.5 text-[11px]">
          <span className="text-bn-sub">
            Aktif: <strong className="text-bn-text">{overlayCount} Overlay</strong> +{" "}
            <strong className="text-bn-text">{subpaneCount} Sub-pane</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeActiveIndicators(DEFAULT_ACTIVE_INDICATORS)}
              className="rounded border border-bn-line px-3 py-1.5 font-medium text-bn-sub hover:bg-bn-card hover:text-bn-text"
            >
              Reset Default
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded bg-bn-yellow px-4 py-1.5 font-semibold text-[#181a20] hover:opacity-90"
            >
              Simpan & Terapkan
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
