import { X, Play, MousePointerClick, Layers, Lock } from "lucide-react"

interface QuickGuideModalProps {
  open: boolean
  onClose: () => void
}

export function QuickGuideModal({ open, onClose }: QuickGuideModalProps) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Panduan Cara Pakai QuantForge"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-lg border border-bn-line bg-bn-bg text-[12.5px] text-bn-text shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-bn-line bg-[#14161b] px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-bold text-bn-text">
              Cara Menggunakan QuantForge (Panduan Cepat)
            </h2>
            <p className="text-[11px] text-bn-sub">
              Terminal Trading Forex Real-Time (Paper Only) + Laboratorium Riset Kuantitatif
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-bn-sub hover:bg-bn-card hover:text-bn-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3.5 p-5 leading-relaxed">
          <StepCard
            icon={<Play className="h-4 w-4 text-bn-green" />}
            title="1. Chart Bergerak Real-Time (Data Nyata vs Simulasi Lokal)"
            body="Di mode LIVE WS: BTCUSDT, XAUUSD (via PAXG/USDT), dan EURUSD (via EUR/USDT) streaming tick nyata 24/7 langsung dari Binance Vision WebSocket tanpa rekayasa, sementara GBPUSD/USDJPY/GBPJPY/AUDUSD/BBCA menarik candle & harga nyata dari Yahoo Finance (bergerak saat jam bursa Senin–Jumat, diam saat akhir pekan). Jika pasar libur atau Anda offline, klik tombol LIVE WS → SIM LOCAL untuk memakai simulator tick lokal (1x/3x/10x) untuk latihan."
          />

          <StepCard
            icon={<MousePointerClick className="h-4 w-4 text-bn-yellow" />}
            title="2. Gambar Analisis & Kotak Long/Short TP-SL (Seperti TradingView)"
            body="Gunakan toolbar gambar di kiri chart untuk menggambar Trendline, Garis Support/Resistance, Panah, Zona Rectangle, Fibonacci, atau tombol Long/Short Position Box. Saat kotak hijau (Target) & merah (Stop) muncul di chart, tarik titik bulatnya untuk atur R:R lalu klik 'Execute Order' untuk langsung masuk posisi paper!"
          />

          <StepCard
            icon={<Layers className="h-4 w-4 text-[#38bdf8]" />}
            title="3. Kelola Posisi & Bulk Operations di Halaman Khusus 'Positions'"
            body="Buka menu Positions di header untuk melihat layar luas khusus Balance, Equity, Margin Level, daftar posisi terbuka, dan tombol Bulk Operations (Close All, Close Profitable, Close Losing, Set All BEP, Cancel All Pending, atau pilih beberapa posisi sekaligus)."
          />

          <StepCard
            icon={<Lock className="h-4 w-4 text-bn-yellow" />}
            title="4. Kenapa Hold-Out Masih LOCKED (Belum Dipakai)?"
            body="Data hold-out (Aug–Okt 2026) adalah 'Ujian Akhir Sekali Pakai' agar riset Anda tidak menipu diri sendiri. Karena studi PREREG-001 (21 fitur) hasilnya negatif (-0,12%), hold-out tidak dibuang percuma. Hold-out akan dibuka 1 kali HANYA jika studi baru PREREG-002 (23 fitur aliran order) lulus syarat PROCEED di data DEV."
          />
        </div>

        <div className="flex justify-end border-t border-bn-line bg-[#14161b] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-bn-yellow px-4 py-1.5 text-[12px] font-bold text-[#181a20] hover:opacity-90"
          >
            Mengerti, Mulai Trading
          </button>
        </div>
      </div>
    </div>
  )
}

function StepCard({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode
  title: string
  body: string
}) {
  return (
    <div className="flex gap-3 rounded-md border border-bn-line/80 bg-bn-card/55 p-3">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div>
        <div className="font-bold text-bn-text">{title}</div>
        <p className="mt-0.5 text-[11.5px] text-bn-sub">{body}</p>
      </div>
    </div>
  )
}
