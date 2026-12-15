<div align="center">

<img src="assets/quantforge-terminal-preview.jpg" alt="QuantForge FX Lab — Terminal Trading Multi-Aset Real-Time & Laboratorium Riset Kuantitatif" width="100%" />

<br />

# QuantForge

**Terminal Trading Multi-Aset Real-Time & Laboratorium Riset Kuantitatif — 100% Lokal, Deterministik, dan Siap Audit**  
*Streaming Harga 1-Detik · Mesin Pola & ML Lokal · Inteligensi Makro Dwibahasa · Eksekusi Paper Deterministik · Nol Kebocoran Data*

[![CI](https://github.com/RyukaAngga/quantforge/actions/workflows/ci.yml/badge.svg)](https://github.com/RyukaAngga/quantforge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-3178C6?style=for-the-badge)](LICENSE)
[![TypeScript Strict](https://img.shields.io/badge/TypeScript-5.7_Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Automated Tests](https://img.shields.io/badge/Automated_Tests-492%2F492_PASS-2EA043?style=for-the-badge&logo=vitest&logoColor=white)](#rekam-jejak-empiris--statistika-verifikasi)
[![Architecture](https://img.shields.io/badge/Architecture-100%25_Local_%26_Offline--Ready-8957E5?style=for-the-badge)](#peta-arsitektur-menyeluruh)
[![Execution](https://img.shields.io/badge/Execution-Deterministic_Paper_Only-D29922?style=for-the-badge)](#batas-tanggung-jawab--status-pengembangan)

[Ringkasan Eksekutif](#ringkasan-eksekutif) · [Arsitektur](#peta-arsitektur-menyeluruh) · [Fondasi Data & Fitur](#fondasi-data-presisi--rekayasa-fitur-kausal) · [Mesin Pola & ML](#otak-analitik-ganda-detektor-pola--penyaring-statistik) · [Eksekusi & Strategy Lab](#eksekusi-paper-deterministik--strategy-lab-multi-aset) · [Konteks Makro](#inteligensi-konteks-makro-dwibahasa--uji-ablasi) · [Terminal Live](#terminal-trading-real-time--pengalaman-pengguna) · [Data & Statistika](#rekam-jejak-empiris--statistika-verifikasi) · [Instalasi](#instalasi--cara-menggunakan)

</div>

---

## Ringkasan Eksekutif

Di dunia pengembangan perangkat lunak trading, hampir selalu muncul jurang pemisah yang tajam. Di satu sisi, banyak aplikasi tampil sangat mengilap tetapi hanya memutar simulasi dangkal yang mengabaikan *spread*, *slippage*, dan kebocoran data masa depan (*look-ahead bias*). Di sisi lain, kerangka riset kuantitatif yang ketat sering kali berakhir sebagai tumpukan skrip terminal tanpa antarmuka visual yang nyaman dipakai trader untuk mengamati pergerakan pasar secara langsung.

**QuantForge** dirancang untuk menyatukan keduanya dalam satu ekosistem yang utuh, transparan, dan sepenuhnya berjalan di komputer lokal Anda:

1. **Laboratorium Riset Kuantitatif Kelas Audit** — Mulai dari normalisasi data mentah dan aritmetika desimal berpresisi tinggi, mesin fitur anti-kebocoran, detektor pola deterministik, pemodelan *machine learning* lokal, simulator eksekusi lintas kelas aset, mesin NLP berita makro dwibahasa, hingga protokol preregistrasi dengan segel *hold-out* terkunci.
2. **Terminal Trading Multi-Aset Real-Time** — Antarmuka penuh ruang bergaya TradingView & MetaTrader 5 dengan streaming candle hidup mulai dari timeframe **1 detik (`1s`) hingga harian (`1d`)**, alat gambar berantai, kotak *Risk/Reward* TP–SL interaktif, *One-Click Order*, halaman manajemen posisi & *Bulk Operations*, kalender ekonomi, hingga jurnal evaluasi trader.

Seluruh platform berdiri di atas **lima prinsip arsitektur permanen**:

Prinsip Inti | Implementasi Nyata di QuantForge
:--- | :---
**100% Local-First** | Seluruh pemrosesan data, pelatihan model, backtest, penyimpanan SQLite, hingga antarmuka web berjalan langsung di mesin lokal Anda.
**Local AI / ML Tanpa API Eksternal** | Mesin pola (System 1), penyaring statistik (System 2), dan NLP berita makro berjalan lokal — nol ketergantungan pada OpenAI, Gemini, Claude, atau layanan LLM berbayar.
**Offline-Capable Teruji Otomatis** | Pelatihan, inferensi, replay historis, dan terminal simulasi (`SIM LOCAL`) dapat berjalan tanpa koneksi internet dan diverifikasi lewat uji otomatis *air-gap*.
**Data Eksternal Bersifat Opsional** | Internet hanya dipakai secara opsional untuk menarik feed publik *read-only* (Binance Vision & Yahoo Finance) atau RSS berita — tanpa kredensial akun bursa.
**Deterministic Paper-Only** | Seluruh eksekusi bersifat simulasi deterministik untuk riset dan edukasi; tidak ada routing order uang nyata, tidak ada kunci API transaksi, dan tidak ada *private key*.

### Potret Telemetri Platform

Metrik Kunci | Capaian Terverifikasi | Keterangan
:--- | :--- | :---
**Skala Data Historis DEV** | **918.720 bar** `1m` (`917.280` analisis + `1.440` embargo) | 21 bulan penuh BTC/USDT dengan 36 fold *expanding walk-forward* OOS.
**Cakupan Pengujian Otomatis** | **492 / 492 tes PASS** (86 berkas uji, `0` gagal) | Unit, integrasi, mutasi masa depan, air-gap offline, hingga uji plasebo.
**Presisi Kesetaraan Riset ↔ Eksekusi** | $\max \|\Delta\| = \mathbf{3{,}47 \times 10^{-18}}$ pada **3.891 trade** | Label riset dan mesin paper execution identik hingga batas presisi `float64`.
**Efisiensi Memori Zero-Swap** | **218,4 MB** puncak RAM (`SharedArrayBuffer`) | Menjalankan pelatihan walk-forward hampir 1 juta bar lancar di laptop hemat RAM.
**Kecepatan Eksplorasi Multi-TF** | **50× lebih cepat** (`85,8 menit` → `100,6 detik`) | Screening 54 kandidat di timeframe `1h` & `4h` lengkap dengan penalti DSR jujur.
**Integritas Segel Hold-Out** | **2 / 2 LOCKED** (`unlock_count = 0`) | Belum pernah dibuka karena belum ada kandidat yang melampaui kriteria konfirmatori.

---

## Peta Arsitektur Menyeluruh

QuantForge tidak dibangun sebagai satu file monolitik, melainkan sebagai monorepo TypeScript modular yang memisahkan secara tegas antara akuisisi data, representasi state pasar, rekayasa fitur, mesin keputusan, kecerdasan konteks, simulasi eksekusi, dan lapisan antarmuka terminal.

```mermaid
flowchart LR
    M1["Market Data Layer · Binance Vision · Yahoo Public · CSV Historis"] --> M2["Market State · ScaleAwareDecimal · Agregasi Candle · Replay"]
    M2 --> M3["Feature Engine · 23 Fitur OHLCV & Order-Flow · Z-Score Kausal"]
    M2 --> M4["System 1 Pattern Engine · Simbolisasi U-D-N · Pencocokan KMP"]
    M3 --> M5["System 2 Statistical ML · Logistic L2 & Ridge · Walk-Forward"]
    M4 --> M5
    M6["Context Intelligence · NLP Lokal EN+ID · Kalender · Shock Guard"] --> M7["Context Fusion & Ablation · Decay Kausal · Dual Placebo"]
    M5 --> M8["Signal Engine & Strategy Lab · 19 Indikator · 9 Strategi · DSR"]
    M7 --> M8
    M8 --> M9["Paper Execution & FX Gateway · Fee · Slippage · Swap · SQLite · SSE"]
    M9 --> M10["Pro Trading Terminal · Chart 1s-1d · TP-SL Box · Bulk Ops · Journal"]
```

<details>
<summary><strong>Lihat Peta Lengkap 18 Modul Monorepo QuantForge (Klik untuk membuka)</strong></summary>

<br />

Lapisan | Paket / Layanan | Tanggung Jawab Utama
:--- | :--- | :---
**Fondasi & Kontrak** | `packages/event-schema` · `packages/domain` · `packages/config` · `packages/logging` | Skema event kanonis tervalidasi Zod, entitas domain, konfigurasi terstruktur, dan logger teraudit.
**Data & State Pasar** | `services/market-data` · `services/market-state` · `infra/postgres` | Adaptor data historis/live, `ScaleAwareDecimal`, buffer sirkular, deduplikasi, agregasi candle, snapshot/replay, serta adaptor PostgreSQL & memori lokal.
**Fitur & Analitik Inti** | `services/feature-engine` · `services/pattern-engine` · `services/statistical-engine` | 23 fitur teknikal & order-flow kausal, simbolisasi U-D-N + KMP, serta Logistic Regression L2 & Ridge walk-forward.
**Sinyal, Eksekusi, & Lab** | `services/signal-engine` · `services/paper-execution` · `services/strategy-lab` | Konstruksi `ResearchSignal`, mode admisi `FOLD_MANIFEST_SET`, simulasi fee/slippage/swap, 19 indikator, 9 strategi, dan koreksi DSR/FDR.
**Konteks Makro & Ablasi** | `services/context-intelligence` · `services/context-fusion` · `services/context-replay` · `services/live-market-adapter` | NLP lokal EN+ID, deduplikasi narasi, Shock Guard, fusi fitur ber-peluruhan kausal, uji ablasi dengan dual plasebo, serta konektor data publik *read-only*.
**Gateway & Terminal Web** | `apps/fx-gateway` · `apps/dashboard-web` | Broker paper lokal berbasis `node:sqlite` + SSE real-time (`127.0.0.1:4010`) dan terminal React 18 + Vite + `lightweight-charts` v5 + `three.js` (`localhost:5173`).

</details>

---

## Fondasi Data, Presisi, & Rekayasa Fitur Kausal

Keandalan sebuah laboratorium kuantitatif ditentukan sejak baris data pertama masuk. Kesalahan pembulatan *floating-point*, candle yang tidak berurutan, atau satu saja fitur yang diam-diam memakai statistik dari seluruh rentang data sudah cukup untuk membuat hasil backtest menjadi tidak bermakna.

### 1. Integritas Data & State Pasar Deterministik
- **Skema Kanonis & Validasi Waktu:** Setiap *trade* dan *candle* dinormalisasi ke dalam format internal bertipe ketat dengan stempel waktu mikrodetik (`timestamp_us`). Kontinuitas interval dijaga secara eksplisit — return periodik hanya dianggap sah apabila selisih waktu antar-bar persis sama dengan intervalnya ($t_{\text{now}} - t_{\text{prev}} = \Delta t$).
- **Aritmetika Sadar-Skala (`ScaleAwareDecimal`):** Operasi penjumlahan volume, agregasi OHLCV dari aliran *trade*, hingga pembukuan presisi tinggi menghindari penyimpangan biner *floating-point* klasik.
- **Ketahanan Urutan & Replay:** Lapisan state menyediakan *circular buffer*, deduplikasi event berulang, penanganan data terlambat (*out-of-order*), serta penyimpanan *snapshot* agar urutan kejadian historis dapat diputar ulang secara identik berkali-kali.

### 2. Rekayasa Fitur Bebas Kebocoran (*Zero-Leakage*)
Mesin fitur menghitung **23 fitur numerik** yang mencakup struktur tubuh candle, rasio *wick*, volatilitas terealisasi multi-jendela, momentum return, dinamika volume, hingga tekanan aliran order (*order-flow*).

Agar tidak pernah terjadi kebocoran informasi dari masa depan (*future leakage*), seluruh standardisasi fitur dihitung ketat secara kausal hanya dari jendela masa lalu sepanjang $W$ bar sebelum bar saat ini:

$$z_t = \frac{x_t - \mu_{t-W..t-1}}{\sigma_{t-W..t-1} + \varepsilon}$$

Pada lapisan *order-flow* (`candle-flow-v1.0.0`), QuantForge memanfaatkan volume beli agresor (*taker buy base volume*, $V_t^{\text{taker buy}}$) yang tersedia langsung pada data candle kripto untuk mengekstrak tekanan beli-jual bersih tanpa memerlukan buku pesanan L2 yang berat:

$$\text{BuyVolRatio}_t = \frac{V_t^{\text{taker buy}}}{V_t} \in [0, 1], \qquad \text{VolImbalance}_t = \frac{2 V_t^{\text{taker buy}} - V_t}{V_t} \in [-1, 1]$$

Untuk mencegah informasi label yang masih aktif "bocor" melintasi batas pelatihan dan validasi, skema *walk-forward* menerapkan **purging** (membuang sampel pelatihan yang horizon labelnya bersinggungan dengan awal jendela validasi) serta **embargo** antar-fold. Konsistensi ini dikunci melalui uji otomatis *future-mutation invariance*: mengubah harga dan volume setelah indeks $t$ tidak boleh mengubah satu bit pun fitur maupun prediksi pada indeks $\le t$.

---

## Otak Analitik Ganda: Detektor Pola & Penyaring Statistik

QuantForge memisahkan pencarian struktur harga dari penilaian probabilitas statistik melalui arsitektur dua sistem yang saling melengkapi — terinspirasi dari pemisahan pemrosesan cepat dan analitis, namun dibangun sepenuhnya deterministik dan dapat diaudit.

### System 1 — Mesin Deteksi Pola Deterministik (`U-D-N` + `KMP`)
*System 1* bertugas menyaring lautan candle secara cepat tanpa *machine learning*. Setiap perubahan harga didiskritisasi menjadi simbol terner — **U** (*Up*), **D** (*Down*), atau **N** (*Neutral*) — relatif terhadap volatilitas lokal masa lalu $\sigma_t$ dengan ambang simetris $\theta$:

$$s_t = \begin{cases} \text{U}, & r_t > +\theta \sigma_t \\ \text{D}, & r_t < -\theta \sigma_t \\ \text{N}, & |r_t| \le \theta \sigma_t \end{cases}$$

Barisan simbol tersebut kemudian dicocokkan terhadap pola historis menggunakan algoritma **Knuth-Morris-Pratt (KMP)** dengan kompleksitas waktu linear $O(N)$, sehingga mampu memindai hampir satu juta candle dalam hitungan detik dan menghasilkan kandidat sinyal secara konsisten.

### System 2 — Penyaring Meta-Label Statistik Lokal
Tidak semua pola *System 1* layak dieksekusi di pasar nyata — sebagian besar justru habis tergerus biaya transaksi. Di sinilah *System 2* bekerja sebagai penyaring *meta-labeling* berbasis **Logistic Regression ber-regularisasi L2** dan **Ridge Regression** yang diimplementasikan murni dalam TypeScript lokal.

Untuk menjaga bobot model tetap stabil dan tahan terhadap *noise* pasar pada 23 dimensi fitur, penyaring probabilitas mengoptimalkan kerugian logistik dengan penalti $L_2$:

$$\min_{\mathbf{w}, b} \; \frac{1}{n} \sum_{k=1}^{n} \log\!\Big(1 + e^{-y_k (\mathbf{w}^\top \mathbf{z}_k + b)}\Big) + \frac{\lambda}{2} \|\mathbf{w}\|_2^2, \qquad P(y = 1 \mid \mathbf{z}) = \frac{1}{1 + e^{-(\mathbf{w}^\top \mathbf{z} + b)}}$$

Model dilatih secara **expanding walk-forward** lintas 36 fold *out-of-sample*, terpisah untuk hipotesis **LONG** dan **SHORT**. Jika pada bar yang sama kedua arah memicu skor tinggi secara bersamaan, sistem menerapkan mekanisme **ABSTAIN** (menolak kedua arah) guna menghindari konflik sinyal yang tidak meyakinkan.

### Rekayasa Zero-Swap untuk Perangkat Lokal
Menjalankan 36 fold × 2 arah pada 917.280 bar secara naif mudah menghabiskan belasan gigabyte RAM. QuantForge menyusun ulang pipa risetnya dengan **SharedArrayBuffer**, buffer biner terpadat (`Float64Array`), *worker threads* paralel, serta sistem *checkpoint* atomik per tahap — memangkas puncak konsumsi memori menjadi hanya **218,4 MB RAM** sehingga seluruh studi skala besar dapat diselesaikan di laptop spesifikasi standar tanpa *cloud GPU*.

---

## Eksekusi Paper Deterministik & Strategy Lab Multi-Aset

### 1. Kronologi Eksekusi Tanpa Ilusi
Setiap sinyal yang lolos dari *System 1 + System 2* atau *Strategy Lab* diubah menjadi catatan `ResearchSignal` yang tidak dapat diubah (*immutable*), diverifikasi melalui mode admisi multi-fold (`FOLD_MANIFEST_SET`), lalu dikirim ke **Paper Execution Engine**. Tidak pernah ada eksekusi di harga `close[i]` tempat keputusan baru saja terbentuk:

```mermaid
sequenceDiagram
    participant Market as Data Pasar & Berita
    participant Engine as Feature · System 1/2 · Context
    participant Gate as Signal & Risk Gate
    participant Exec as Paper Execution Engine

    Market->>Engine: Candle i selesai pada t_close[i]
    Market->>Engine: Berita sah hanya jika t_avail <= t_close[i]
    Engine->>Gate: Kandidat + Skor Meta-Label + Skor Konteks
    Gate->>Exec: Validasi Fold Manifest, Margin, & Shock Guard
    Exec->>Exec: Entry dieksekusi di open[i+1] + slippage + fee masuk
    Exec->>Exec: Exit dieksekusi di open[i+1+H] + slippage + fee keluar + swap
```

### 2. Mengapa Biaya & Horizon Mengubah Segalanya
Di QuantForge, seluruh evaluasi riset dan simulasi posisi diukur pada **net return bersih setelah biaya dua sisi** — bukan *gross return* yang sering memoles kurva profit secara semu:

$$R_{\text{net}}^{\text{LONG}} = \frac{P_{\text{exit}}(1 - c_{\text{exit}})}{P_{\text{entry}}(1 + c_{\text{entry}})} - 1, \qquad R_{\text{net}}^{\text{SHORT}} = 1 - \frac{P_{\text{exit}}(1 + c_{\text{exit}})}{P_{\text{entry}}(1 - c_{\text{entry}})}$$

Dari hubungan biaya *round-trip* $c_{\text{rt}} \approx 12\text{ bps}$ (fee taker dua sisi + slippage) dan rata-rata besar pergerakan harga mutlak $m$ bps selama masa tahan posisi, muncul satu fakta ekonomi sederhana yang menjelaskan hampir seluruh kegagalan strategi *scalping* mentah — syarat akurasi arah minimum sekadar untuk **impas** (*breakeven*):

$$p_{\text{impas}} = 50\% + \frac{c_{\text{rt}}}{2m}$$

Pada timeframe `1m` dengan horizon 15 menit, rata-rata gerak harga hanya $m \approx 23{,}03\text{ bps}$, sehingga strategi dipaksa menebak arah dengan akurasi **76,05%** hanya untuk pulang pokok! Begitu horizon diperlebar ke `1h` (`H=24`, gerak `155 bps`) dan `4h` (`H=12`, gerak `278 bps`), beban biaya relatif menyusut drastis dan syarat akurasi impas turun tajam ke kisaran **52,2%**:

```mermaid
xychart-beta
    title "Syarat Akurasi Impas (%) Menurun Tajam Saat Horizon Diperlebar"
    x-axis ["1m H=15 (23 bps)", "1h H=24 (155 bps)", "4h H=12 (278 bps)"]
    y-axis "Akurasi Impas (%)" 45 --> 80
    bar [76.1, 53.9, 52.2]
    line [76.1, 53.9, 52.2]
```

Konsistensi antara persamaan label riset dan simulasi posisi penuh telah dibuktikan secara empiris pada **3.891 trade nyata DEV**, menghasilkan selisih maksimum hanya **$3{,}47 \times 10^{-18}$** — identik hingga batas ketelitian aritmetika IEEE-754 `float64`.

### 3. Strategy Lab Multi-Aset & Benteng Anti-Overfitting
Untuk membandingkan strategi klasik maupun institusional lintas pasar secara adil, QuantForge menyediakan **Strategy Lab** dengan **19 indikator teknikal kausal**, **9 strategi bawaan**, **Matriks Confluence** (mengukur performa kondisional ketika dua strategi sepakat arah), serta **6 preset friksi lintas kelas aset**:

Preset Friksi | Karakteristik Biaya yang Disimulasikan
:--- | :---
`CRYPTO_SPOT` | Fee taker dua sisi + slippage tetap/proporsional 24/7 tanpa tutup pasar.
`XAUUSD_GOLD` | Spread komoditas emas + slippage + biaya menginap (*swap*) & *triple swap* hari Rabu.
`FOREX_MAJOR` | Spread berbasis pips, nilai per pip standar lot, leverage, margin, serta *rollover* harian.
`US_EQUITIES` | Biaya eksekusi saham AS + kalender sesi perdagangan bursa Amerika.
`ID_EQUITIES_IDX` | Pendekatan tarif efektif saham BEI/IHSG: fee beli/jual broker lokal, PPh final penjualan `0,1%`, levy bursa, dan karakteristik fraksi harga.
`ZERO_FRICTION` | Pembanding diagnostik murni tanpa friksi untuk mengukur seberapa besar *edge* yang dimakan biaya.

Ketika puluhan kombinasi strategi, pasangan *confluence*, dan variasi parameter diuji bersamaan, selalu ada 1–2 kombinasi yang tampak "menang besar" semata karena keberuntungan acak. Untuk menutup celah tersebut, `StrategyComparisonArena` menghitung **Deflated Sharpe Ratio (DSR)** menggunakan jumlah percobaan jujur penuh ($N_{\text{trials}}$) — termasuk seluruh sel *confluence* dan variasi horizon — didampingi koreksi **Bonferroni** dan **Benjamini–Hochberg FDR**:

$$\text{DSR} = \Phi\!\left(\frac{\big(\widehat{\text{SR}} - \text{SR}_0(N_{\text{trials}})\big)\sqrt{T - 1}}{\sqrt{1 - \hat{\gamma}_3 \widehat{\text{SR}} + \frac{\hat{\gamma}_4 - 1}{4}\widehat{\text{SR}}^2}}\right)$$

Dengan rumus ini, strategi yang hanya kebetulan unggul di antara puluhan uji otomatis terdeteksi dan ditahan agar tidak dipromosikan secara prematur.

<details>
<summary><strong>Lihat Katalog Lengkap 19 Indikator Kausal & 9 Strategi Multi-Aset (Klik untuk membuka)</strong></summary>

<br />

**19 Indikator Teknis Kausal (Zero-Leakage):**
- *Trend & Struktur:* `SMA`, `EMA (Fast/Mid/Slow/200)`, `Supertrend`, `Ichimoku Cloud Kausal (tanpa pergeseran masa depan)`, `ADX / +DI / -DI`
- *Momentum & Osilator:* `RSI (Wilder)`, `Stochastic RSI`, `MACD (Line, Signal, Histogram)`, `CCI`, `Williams %R`, `ROC`
- *Volatilitas & Kanal:* `Bollinger Bands`, `ATR`, `Keltner Channel`, `TTM Squeeze`, `Donchian Channel`
- *Volume & Aliran Sesi:* `UTC Session VWAP`, `OBV`, `Money Flow Index (MFI)`

**9 Strategi Bawaan di Strategy Lab:**
1. `Turtle Donchian Breakout` — Penembusan kanal Donchian klasik ala *trend-following*.
2. `TTM Squeeze Momentum` — Kompresi volatilitas Bollinger di dalam Keltner lalu ekspansi momentum.
3. `VWAP Institutional Pullback` — Penarikan balik (*pullback*) menuju garis VWAP sesi UTC.
4. `Ichimoku Kumo Breakout` — Penembusan awan Kumo kausal terkonfirmasi arah tren.
5. `Supertrend + ADX + MACD` — Kombinasi filter kekuatan tren dan konfirmasi momentum.
6. `Session Liquidity Sweep (SMC)` — Deteksi sapuan likuiditas *high/low* sesi aktif (London/New York).
7. `Connors RSI + Bollinger Mean Reversion` — Reversi rata-rata jangka pendek saat jenuh ekstrem.
8. `Composite Multi-Factor Rule` — Gabungan skor berbobot lintas keluarga indikator.
9. `Deterministic Random Baseline` — Pembanding acak ber-seed tetap untuk menguji apakah strategi benar-benar mengalahkan peluang acak.

</details>

---

## Inteligensi Konteks Makro Dwibahasa & Uji Ablasi

Pasar finansial tidak bergerak di ruang hampa. Satu pidato kebijakan The Fed, keputusan suku bunga Bank Indonesia, data NFP/CPI, atau eskalasi geopolitik mampu mematahkan pola teknikal dalam hitungan detik.

### 1. Mesin NLP Lokal Dwibahasa (EN + ID) & Shock Guard
QuantForge menyertakan mesin inteligensi konteks lokal 100% *offline* (tanpa LLM API) yang mengonsumsi arsip JSONL, kalender ekonomi CSV, dan feed RSS dalam **Bahasa Inggris dan Bahasa Indonesia**:
- **Klasifikasi Aset & Transmisi Makro:** Memetakan peristiwa kebijakan moneter, inflasi, geopolitik/tarif, dan korporasi ke kelas aset terdampak (Crypto, Emas/XAU, Forex Mayor, Saham AS, serta Saham Indonesia/IHSG).
- **Pemisahan Bobot *Headline* vs *Body* & Filter *Liveblog*:** Hasil audit empiris terhadap feed berita nyata menemukan bahwa artikel *liveblog* sering mencampur berbagai topik dalam satu isi teks. Mesin fusi memisahkan bobot judul dan ringkasan serta menyaring fragmen *liveblog* multi-topik guna menekan *false trigger*.
- **Deduplikasi Narasi & *Shock Guard*:** Mencegah berita yang sama dihitung berulang kali dari berbagai media, sekaligus mengeluarkan peringatan risiko otomatis menjelang rilis berdampak tinggi (*High-Impact*) saat risiko pelebaran spread meningkat.

### 2. Peluruhan Kausal & Uji Ablasi Berkontrol Plasebo
Setiap item berita memiliki dua stempel waktu terpisah: waktu publikasi (`published_timestamp_us`) dan waktu ketersediaan efektif (`available_timestamp_us`, ditambah *ingestion latency buffer*). Pengaruh berita lama tidak dibiarkan menetap selamanya, melainkan meluruh secara eksponensial terhadap jarak waktu $\Delta t = t_{\text{close}}[i] - t_{\text{avail}} \ge 0$:

$$w(\Delta t) = e^{-\lambda \Delta t}, \qquad \text{hanya untuk } t_{\text{avail}} \le t_{\text{close}}[i]$$

Untuk menguji secara jujur apakah fitur konteks benar-benar menambah nilai (*Without-Context* vs *With-Context*), layanan `context-replay` menjalankan protokol ablasi yang dilengkapi **Circular Block Bootstrap**, **Paired Permutation Test**, **Latency Stress Sweep** (menguji ketahanan hingga jeda +300 detik), serta **dua generator plasebo pengawet kepadatan waktu**:
- **Block Time-Shift Placebo** — Menggeser blok konten berita di sepanjang waktu sambil mempertahankan distribusi kepadatan event.
- **Polarity Shuffle Placebo** — Mengacak polaritas sentimen tepat pada stempel waktu ketersediaan yang sama (`t_eff_avail`), sehingga yang diuji murni nilai informasi semantik konteksnya — bukan sekadar perubahan frekuensi trade.

---

## Terminal Trading Real-Time & Pengalaman Pengguna

Seluruh fondasi riset tersebut kini terhubung ke antarmuka trading modern yang terasa langsung akrab bagi trader TradingView maupun MetaTrader 5, tanpa hambatan halaman login:

### 1. Gerbang Masuk & Dual-Feed Transparan
- **Landing Page 3D Tanpa Login:** Dibuka oleh visualisasi 3D *Asteroid Belt* berbasis `three.js` dengan pemilihan cepat profil akun paper virtual (misalnya `Standard USD 10.000 · Leverage 1:100`) untuk langsung masuk ke terminal.
- **Dual-Feed Jujur (`LIVE WS` vs `SIM LOCAL`):**
  - Dalam mode **`LIVE WS`**, backend `fx-gateway` terhubung langsung ke stream publik *read-only* **Binance Public Market Data** (`data-stream.binance.vision`: `@kline_1s` + `@bookTicker` WebSocket 24/7 untuk `BTC/USDT`, serta **proksi pasar ter-tokenisasi** `PAXGUSDT` untuk `XAU/USD` dan `EURUSDT` untuk `EUR/USD`) ditambah feed publik **Yahoo Finance** untuk pasangan Forex Mayor/Cross (`GBP/USD`, `USD/JPY`, `GBP/JPY`, `AUD/USD`) dan saham Indonesia (`BBCA/IDR`). **Tidak ada tick palsu** yang disuntikkan ke mode *live*.
  - Dalam mode **`SIM LOCAL`**, sistem beralih ke generator harga deterministik lokal sehingga Anda tetap bisa berlatih penuh saat *offline* atau saat pasar Forex/saham tutup di akhir pekan.

### 2. Charting Pro, Eksekusi Fleksibel, & Bulk Operations
- **Rentang Timeframe Lengkap (`1s` → `1d`):** Mendukung candle per detik nyata (`1s`, `5s`, `15s`, `30s`) yang bergulir langsung dari stream `@kline_1s` Binance Vision hingga `1m`, `5m`, `15m`, `1h`, `4h`, dan `1d`, lengkap dengan *deep zoom* dan sub-pane indikator.
- **Alat Gambar Berantai (*Chained Drawing*):** Mode **Arrow** dan **Trendline** bekerja secara kontinu (klik 1 kali untuk menyambung segmen baru dari ujung sebelumnya; klik ganda, `Esc`, atau klik kanan untuk melepas) dengan opsi hapus granular: **Hapus 1 Garis** atau **Hapus 1 Rantai Penuh**. Tersedia pula garis Support/Resistance, Zona Supply/Demand, dan Fibonacci Retracement.
- **Eksekusi Cepat & Kotak TP/SL Non-Sticky:**
  - Tombol **One-Click `SELL | Lot | BUY`** bersudut tegas untuk *entry* cepat tanpa wajib TP/SL (*naked order*).
  - **Long / Short TP–SL Box** semi-transparan yang tertambat langsung pada koordinat waktu candle (tidak ikut bergeser menutupi layar saat chart di-*scroll*), dapat diseret untuk mengatur Risk/Reward, lalu langsung dieksekusi lewat tombol `Place BUY` / `Place SELL`.
- **Halaman Khusus `Positions` & Bulk Operations:** Menampilkan metrik akun penuh (`Balance`, `Equity`, `Used Margin`, `Free Margin`, `Margin Level %`, `Accrued Swap`), *Partial Close*, tombol instan `BEP` (*Break-Even*), modifikasi SL/TP, simulasi otomatis **Margin Call (100%)** dan **Stop-Out (50%)**, serta aksi masal 1-klik (*Close All*, *Close Profitable*, *Close Losing*, *Set All Profitable → BEP*, *Cancel All Pending*).
- **Modul Pendukung Terintegrasi:** Tab **Calendar** (jadwal makro + *Shock Guard*), **Strategy Lab** (uji 8 strategi + monitor langsung **Uncapped Chandelier 55/ATR3 CTA Vol-Parity** + silsilah studi `PREREG-001`–`004B`), **Journal** (riwayat transaksi tertutup & statistik performa), **Settings**, serta tata letak responsif yang dapat dibuka langsung dari layar HP melalui Wi-Fi lokal.

---

## Rekam Jejak Empiris & Statistika Verifikasi

QuantForge dibangun di atas keyakinan ilmiah bahwa **hasil negatif yang bersih dan jujur jauh lebih bernilai daripada klaim profit hasil overfitting**. Seluruh angka di bawah ini berasal dari eksekusi nyata kode saat ini pada data lokal:

### 1. Perbandingan Studi Empiris pada Dataset DEV (BTC/USDT · 21 Bulan)

Studi / Kandidat | Timeframe & Fitur | Jumlah Trade (`n`) | Mean Net Return (1,0× Biaya) | Net Return (1,5× Biaya) | Akurasi vs Impas | Status / Keputusan
:--- | :--- | :---: | :---: | :---: | :---: | :---
**PREREG-001 (Baseline)** | `1m H=15` · 21 fitur OHLCV | `3.891` | **−0,1198%** | −0,1798% | Win Rate `17,1% → 31,2%` | `DEV-NOT-PROCEED` · Hold-out `LOCKED`
**PREREG-002 (Order-Flow)** | `1m H=15` · 23 fitur + Taker-Buy | `3.974` | **−0,1242%** | −0,1842% | `52,01%` vs `76,05%` | `STOP-NULL` · 8/8 Health Check PASS
**Kontrol Negatif (Label Shuffle)** | `1m H=15` · Label diacak | `3.891` | **−0,1185%** | — | Identik dengan biaya | **PASS** — Nol halusinasi profit
**Kontrol Positif (+40 bps Tanam)** | `1m H=15` · Sinyal sintetis | `3.974` | **+0,2800%** | — | ROC-AUC **`92,6%–92,7%`** | **PASS** — MDE 80% = `+2 bps`
**Eksplorasi `ML 23-Fitur`** | `1h H=24` · 15.288 bar DEV | `181` | **+0,132%** | +0,072% | `53,6%` vs `53,9%` | Eksploratif · CI95 masih melewati 0
**Eksplorasi `ML 23-Fitur`** | `4h H=12` · 3.822 bar DEV | `70` | **+0,273%** | +0,213% | **`60,0%`** vs `52,2%` | Eksploratif · Sampel masih kecil (`n=70`)
**Eksplorasi `TTM Squeeze`** | `4h H=12` · Strategy Lab | `49` | **+0,331%** | +0,271% | `51,0%` vs `52,4%` | Eksploratif · DSR `18,7%`
**Eksplorasi `Liquidity Sweep SMC`** | `4h H=12` · Strategy Lab | `67` | **+0,548%** | +0,488% | `49,3%` vs `52,4%` | Eksploratif · DSR `29,9%` (`n=67`)

> **Pelajaran Ilmiah Kunci:** Pada timeframe `1m`, seluruh 8 uji kesehatan sistem (reproduksibilitas hash, validitas 917.280 bar *order-flow*, *zero-leakage*, determinisme, kontrol plasebo *flow-shuffle*, kontrol nol *label-shuffle*, hingga pemulihan sinyal tanam +40 bps dengan MDE `+2 bps`) lulus sempurna — membuktikan pipeline tidak cacat, melainkan biaya round-trip `0,12%` secara struktural terlalu berat untuk gerak 15 menit (`23 bps`). Saat dieksplorasi ke timeframe `1h` dan `4h`, arah ekonomi berbalik positif, sehingga riset berlanjut ke uji **Out-of-Time (OOT) preregistrasi** untuk strategi berhorizon tetap (`PREREG-003/3B`) dan tren *uncapped trailing* (`PREREG-004/4B`).

```mermaid
xychart-beta
    title "Perbandingan Mean Net Return Empiris (%) pada Biaya 1,0x"
    x-axis ["PREREG-001 1m", "PREREG-002 1m", "PREREG-003B XAU", "PREREG-004B 4-Alt", "PREREG-004 CTA", "Turtle 55/20 1d"]
    y-axis "Mean Net Return (%)" -0.2 --> 1.25
    bar [-0.120, -0.124, -0.031, 0.085, 0.791, 1.153]
```

### 2. Rekam Jejak Uji Out-of-Time Multi-Aset (`PREREG-003` → `PREREG-004B`)

Studi | Aset & Aturan | Trade (`n`) | Mean Net 1,0× | Stres 1,5× & Margin | Plasebo & Kualitas Data | Verdict Resmi
:--- | :--- | :---: | :---: | :---: | :---: | :---
**PREREG-003** | `XAU/USD 4h` · Ichimoku `H3` (2015–2020) | `128` | **+0,0829%** | `+0,0558%` · 5,4 bps | Plasebo `100%` · Data `FAIL` (duplikat) | **`INVALID`** (Audit data)
**PREREG-003B** | `XAU/USD 4h` · Ichimoku `H3` (2009–2014) | `134` | **−0,0314%** | `−0,0587%` · WR `43,3%` | Plasebo `58%` · Plateau `7/100` · 1 gap >12j | **`INVALID` / Ditutup**
**PREREG-004** | `BTC/ETH/BNB 4h` · Chandelier 55/ATR3 (2017–2021) | `483` | **+0,7914%** *(Vol)* | `+0,7642%` · Borrow `+0,776%` | Plasebo **`99,8%`** · Outage `32j > 24j` | **`INVALID`** (1 gap bursa)
**PREREG-004B** | `LTC/XRP/ADA/LINK 4h` · Chandelier 55/ATR3 (2019–2026) | `1.251` | **+0,0851%** *(Vol)* | `+0,0597%` · Borrow `+0,071%` | Plasebo `94%` (`<95%`) · Data **`PASS`** (`≤12j`) | **`INCONCLUSIVE-POSITIVE`**

> **Temuan Nyata Uncapped Trailing CTA (`PREREG-004B`):** Mengganti batas keluar horizon tetap menjadi **Uncapped Chandelier 55/ATR3 + Vol-Parity Sizing** menjaga hasil bersih multi-aset tetap positif melampaui biaya transaksi (`+0,0851%` pada 1×, `+0,0709%` termasuk biaya pinjam SHORT `3 bps/hari`) di dua era pasar (`2019–2022 +0,111%`, `2023–2026 +0,061%`), namun dispersi kinerja altcoin membuat CI 95% (`[-0,118%, +0,291%]`) belum menembus nol. Menariknya, varian saudara **Turtle 55/20 @1d** mencatat rata-rata bersih `+1,153%` (PF `1,854`, `n=173`), menjadi kandidat fokus studi preregistrasi berikutnya — sementara kedua segel *hold-out* tetap dijaga `LOCKED`.

### 3. Profil Kualitas Rekayasa & Distribusi Pengujian Otomatis

Seluruh lapisan sistem dilindungi oleh **492 pengujian otomatis** lintas **86 berkas uji** beserta skrip verifikasi integritas baseline (`verify-against-tag.mjs`) yang menjaga 34 direktori/akar kode terlindungi tanpa penyimpangan:

```mermaid
xychart-beta
    title "Distribusi 86 Berkas Pengujian Otomatis Lintas Lapisan Sistem (492 Tes PASS)"
    x-axis ["Data & State", "Fitur & Pola", "ML & Prereg", "Exec & Lab", "Konteks & Ablasi", "Gateway & UI"]
    y-axis "Jumlah Berkas Uji" 0 --> 28
    bar [18, 15, 27, 11, 13, 2]
```

Dimensi Keandalan | Indikator Terukur | Status Kesiapan
:--- | :--- | :---
**Validitas Order-Flow Historis** | `917.280 / 917.280` bar valid (`0` NaN, `0` zeroVol, `0` OOB) | ![100%](https://img.shields.io/badge/100%25-PASS-2EA043?style=flat-square)
**Reproduksibilitas Hash PREREG-001** | `4 / 4` hash prediksi & fold manifest SHA-256 bit-identik | ![100%](https://img.shields.io/badge/100%25-IDENTIK-2EA043?style=flat-square)
**Kesehatan Pipeline PREREG-002** | `8 / 8` *health check* (leakage, determinism, null, planted, MDE) | ![100%](https://img.shields.io/badge/8%2F8-PASS-2EA043?style=flat-square)
**Pengujian Otomatis Monorepo** | `492 / 492` tes lulus · `0` gagal · `0` dilewati (`86` berkas) | ![100%](https://img.shields.io/badge/492%2F492-PASS-2EA043?style=flat-square)
**Status Konfirmasi Alpha Hold-Out** | `0 / 54`, `0 / 280`, & `PREREG-004B INCONCLUSIVE-POSITIVE` (`CI95` melewati 0) | ![Hold-Out Terkunci](https://img.shields.io/badge/Hold--Out-LOCKED-D29922?style=flat-square)

<details>
<summary><strong>Lihat Jejak Hash Reproduksibilitas SHA-256 & Segel Tata Kelola (Klik untuk membuka)</strong></summary>

<br />

Artefak Audit | Hash SHA-256 Terverifikasi | Status
:--- | :--- | :---
`PREREG-001` Predictions LONG (21 fitur, `H=15`) | `b2c7e21bc6db4f35b66611c7b0c596fe6603c42a99b09a6ae0daea95a32ace7e` | Bit-identik lintas run
`PREREG-001` Predictions SHORT (21 fitur, `H=15`) | `1ce57ca5ee0a6bb6d0f391abaf4c4e5a9f0a09b2e6ede22454c71f23e601207b` | Bit-identik lintas run
`PREREG-001` Fold Manifest LONG | `2e47e4f4297d9ea2f4562158ffa7dd25d8cb3a1797c557fe046047adfa6e5870` | Bit-identik lintas run
`PREREG-001` Fold Manifest SHORT | `5c5001f6b7d65a58fb05dd869446cd5b9aecd8859c8355ad2759a088ea65c715` | Bit-identik lintas run
`PREREG-002` Dokumen Terkunci | `922f1c2fa2e46672155722b575e39842e03a42be55f5551797279535bf6c4ef0` | Terverifikasi (`LOCKED`/`LOCKED`)
`PREREG-004` Laporan CTA 2017–2021 | `34395fbfca6bc882f44bf207379eb8602302e01a5f078a237d134b1930e7e0b7` | `+0,7914%` (`INVALID`, gap 32j)
`PREREG-004B` Data OOS 4-Altcoin (2019–2026) | `194ca96ec5ed63fccda35aac877b2a03bb41dec67b7f6706551cfd12ac78475f` | Audit Data `PASS` (`≤12j`)
`PREREG-004B` Hasil Deterministik OOS | `db6a23c0cd135d440d984648e2eaa4db0993517998390c12c3767c2c76363223` | `INCONCLUSIVE-POSITIVE` (`n=1.251`)

</details>

---

## Instalasi & Cara Menggunakan

### Prasyarat Sistem
- **Node.js v22.5+** (disarankan **Node.js v24/v25** agar `node:sqlite` dan `WebSocket` bawaan berjalan mulus tanpa kompilasi native tambahan)
- **npm** dan **Git**

### 1. Kloning & Bangun Monorepo

```bash
git clone https://github.com/RyukaAngga/quantforge.git
cd quantforge
npm install
npm run build
```

Pasang dependensi antarmuka web (cukup sekali):

```bash
npm --prefix apps/dashboard-web install
```

### 2. Menjalankan Terminal Trading Real-Time

Buka **2 jendela terminal** di folder root `QuantForge`:

**Terminal 1 — Jalankan Backend FX Paper Gateway (`http://127.0.0.1:4010`):**
```bash
npm --prefix apps/fx-gateway run dev
```

**Terminal 2 — Jalankan Frontend Terminal Web (`http://localhost:5173`):**
```bash
npm --prefix apps/dashboard-web run dev
```

> **Akses dari Handphone & Catatan Keamanan LAN:** Jalankan Terminal 2 dengan flag `-- --host 0.0.0.0` (`npm --prefix apps/dashboard-web run dev -- --host 0.0.0.0`), lalu buka alamat `Network: http://192.168.x.x:5173` di browser ponsel Anda. Karena terminal sengaja didesain tanpa halaman login, **aktifkan mode LAN hanya pada jaringan Wi-Fi pribadi yang tepercaya** (lihat [SECURITY.md](SECURITY.md)).

### 3. Menjalankan via Docker & DevContainer (Lingkungan Terkunci Node 24 LTS)

Untuk reproduksibilitas penuh antar-mesin (`TZ=UTC`, Node 24 LTS terkunci, binding aman ke `127.0.0.1` pada host):

```bash
# Menjalankan Terminal + FX Paper Gateway (http://127.0.0.1:5173)
docker compose up --build

# Mode Air-Gap 100% Offline
QF_OFFLINE_ONLY=1 QF_FEED_MODE=OFFLINE_REPLAY docker compose up --build

# Menjalankan seluruh suite pengujian deterministik di container terkunci
docker compose --profile research run --rm research
```

Tersedia juga [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) untuk membuka proyek langsung di VS Code / GitHub Codespaces dengan lingkungan Node 24 LTS yang identik.

### 4. Alur Penggunaan Singkat

1. **Masuk Tanpa Login:** Buka `http://localhost:5173`, pilih profil akun paper virtual (misalnya *Standard USD 10.000 · Leverage 1:100*), lalu masuk ke terminal.
2. **Pilih Pair & Timeframe:** Klik nama simbol di pojok kiri atas (`BTC/USDT`, `XAU/USD`, `EUR/USD`, `GBP/USD`, `USD/JPY`, `BBCA/IDR`, dll.) dan pilih timeframe mulai dari **`1s`** (live 24/7 pada kripto/proksi emas) hingga **`1d`**. Klik tombol **`LIVE WS`** di header jika ingin beralih ke mode **`SIM LOCAL`** 100% offline.
3. **Analisis & Eksekusi Order:** Aktifkan hingga 19 indikator kausal di menu *Indicators*, gambar struktur harga secara berantai dari toolbar kiri, lakukan entry cepat lewat **`SELL | Lot | BUY`**, atau buka **`Long Box` / `Short Box`** untuk menarik target TP & SL langsung di chart lalu klik **`Place BUY` / `Place SELL`**.
4. **Kelola Posisi & Riset:** Buka **`Positions`** untuk *Bulk Operations* & *Break-Even* 1-klik, **`Strategy Lab`** untuk membandingkan 9 strategi, **`Calendar`** untuk katalis makro & *Shock Guard*, serta **`Journal`** untuk mengevaluasi riwayat transaksi Anda.

### 5. Menjalankan Seluruh Uji Otomatis & Verifikasi Baseline

```bash
npm test
node tools/baseline/verify-against-tag.mjs --tag phase5.3-accepted
```

---

## Lisensi, Keamanan, & Tata Kelola

- **Lisensi Kode:** [MIT License](LICENSE). Seluruh dataset historis pihak ketiga (seperti Binance Public Data, HistData.com, maupun Yahoo Finance) **tidak** didistribusikan di dalam repositori ini dan tetap tunduk pada ketentuan serta lisensi penyedia datanya masing-masing.
- **Keamanan & Pelaporan Kerentanan:** [SECURITY.md](SECURITY.md)
- **Panduan Kontribusi & Kode Etik:** [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

## Batas Tanggung Jawab & Status Pengembangan

> **Pernyataan Penting:** QuantForge **masih dalam tahap pengembangan aktif** dan dibangun **khusus untuk riset kuantitatif, simulasi *paper trading* deterministik, serta keperluan edukasi**. Platform ini **bukan** bot trading uang nyata, tidak memiliki koneksi eksekusi broker langsung, tidak menyimpan kunci API transaksi maupun *private key*, serta tidak menjamin keuntungan finansial apa pun. Seluruh hasil simulasi dan riset historis diperlakukan sebagai eksperimen ilmiah — bukan bukti kinerja masa depan.
