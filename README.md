# QuantForge

**Platform riset data pasar kuantitatif dan simulasi paper execution deterministik (100% lokal & offline-capable).**

[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square)](https://www.typescriptlang.org/)
[![Node.js ESM](https://img.shields.io/badge/Node.js-ESM_%3E%3D20-339933?style=flat-square)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/Tests-314%2F314_Passing_(56_files)-2EA043?style=flat-square)](#status-modul--hasil-pengujian)
[![Baseline](https://img.shields.io/badge/Baseline-phase5.2b--v2--accepted-1F6FEB?style=flat-square)](#status-modul--hasil-pengujian)
[![Local-First](https://img.shields.io/badge/AI%2FML-100%25_Lokal_%26_Offline-0F766E?style=flat-square)](#prinsip-arsitektur)

---

## Apa Itu QuantForge?

QuantForge adalah laboratorium riset lokal untuk menguji secara objektif apakah sebuah ide atau strategi trading pada data pasar kripto (`BTC/USDT`, `1m`) benar-benar memiliki keunggulan statistik (*statistical edge*) setelah biaya transaksi, dan apakah hasil tersebut dapat direproduksi tanpa kebocoran data masa depan (*look-ahead bias*).

**Yang dibangun di proyek ini:**
- Pipa pengolahan data pasar historis/lokal yang tervalidasi dan deterministik.
- Mesin deteksi pola harga cepat (**System 1**) dan model statistik/ML lokal (**System 2**) untuk menyaring kandidat trade.
- Protokol evaluasi ketat (*preregistration*, *expanding walk-forward*, pembanding acak, uji stres biaya, dan segel data *hold-out*) agar strategi yang tidak punya keunggulan langsung terdeteksi sejak awal.
- Rencana lanjutan (**Phase 6+**): mesin sinyal, simulasi *paper execution* deterministik, serta analisis konteks pasar untuk membantu membandingkan dan mengevaluasi strategi trading.

**Yang BUKAN bagian dari proyek ini:**
- Bukan bot *live trading*, bukan router order ke bursa, bukan pengelola dompet (*wallet*), dan tidak menyimpan API key bursa atau *private key*.
- Bukan sistem "jaminan profit". Hasil riset yang negatif tetap dicatat apa adanya karena sama pentingnya dengan hasil positif.

---

## Prinsip Arsitektur

1. **Local-First & Offline-Capable:** Seluruh komputasi, pelatihan model, evaluasi, dan pengujian berjalan di mesin lokal tanpa perlu internet.
2. **ML Lokal Tanpa Vendor Lock-In:** System 1 dan System 2 ditulis murni di TypeScript lokal — nol ketergantungan pada API AI eksternal (OpenAI, Gemini, Claude, OpenRouter, dll.).
3. **Data Eksternal Opsional:** Koneksi internet hanya opsional bila ingin mengunduh arsip data pasar publik baru; data mentah dan laporan riset disimpan di luar repositori.
4. **Deterministik & Bebas Kebocoran:** Tidak ada `Date.now()` di jalur simulasi, seluruh normalisasi hanya melihat bar masa lalu (*past-only*), dan data latih selalu dipisahkan secara kronologis dari data uji dengan jeda *purge/embargo*.

---

## Alur Kerja Pipeline

```text
[1. Market Data]   Data CSV/historis lokal & adaptor tervalidasi (cek gap, timestamp, hash identitas)
        │
        ▼
[2. Market State]  Agregasi transaksi menjadi candle, pengurutan kronologis, aritmetika desimal presisi
        │
        ├──────────────────────────────────────┐
        ▼                                      ▼
[3. Feature Engine]                    [4. System 1 — Pattern Engine]
Fitur OHLCV & statistik bar            Mengubah pergerakan harga menjadi simbol
dengan normalisasi Z-score             Naik/Turun/Netral (U-D-N) & mencocokkan
khusus masa lalu (past-only)           pola secara eksak (algoritma KMP)
        │                                      │
        └──────────────────┬───────────────────┘
                           ▼
             [5. System 2 — Statistical Engine]
             Model Logistic Regression & Ridge Regression lokal
             melakukan validasi expanding walk-forward (out-of-sample)
             dengan label berbasis biaya round-trip (~0,12%)
                           │
                           ▼  (Tahap Berikutnya — Phase 6)
             [6. Signal Engine & Deterministic Paper Execution]
             Pembuatan ResearchSignal immutable + simulasi posisi,
             slippage, latency, fee, kurva ekuitas, & metrik kinerja
```

---

## Status Modul & Hasil Pengujian

Seluruh pengujian otomatis dijalankan melalui Vitest (`npm test`) tanpa koneksi internet.

| Fase | Ruang Lingkup | Status | Hasil Tes (`npm test`) |
| :---: | :--- | :---: | :---: |
| **1** | Skema event kanonis, validasi Zod, `MockMarketDataProvider`, pembaca historis lokal, adaptor PostgreSQL & InMemory | **Selesai** | `24 / 24` (7 berkas) |
| **2** | `MarketStateStore`, `TradeAggregator`, `ScaleAwareDecimal`, `CircularBuffer`, deduplikasi, *snapshot/replay* | **Selesai** | `55 / 55` (11 berkas) |
| **3** | Ekstraktor fitur OHLCV & trade, normalizer *past-only* Z-score, *purging/embargo*, serialisasi dataset | **Selesai** | `29 / 29` (7 berkas) |
| **4 & 4.1** | System 1 (`PastOnlySymbolizer` U-D-N, `KMPMatcher`, `PatternLibrary`) + optimasi $O(N)$ bit-identik | **Selesai** | `65 / 65` (8 berkas) |
| **5 & 5.1** | System 2 (`LogisticMetaModel`, `RidgeReturnModel`, biaya eksekusi `open[i+1] -> open[i+1+H]`, *expanding walk-forward*, `FoldManifest`, `ModelLineage`) | **Selesai** | `103 / 103` (17 berkas) |
| **5.2a** | Adaptor intake CSV kline bursa (`MS`/`US`), laporan kualitas data bebas harga mentah, identitas SHA-256 dataset, segel `HoldoutSeal` | **Selesai** | `16 / 16` (2 berkas) |
| **5.2b** | Preregistrasi `PREREG-001`, pemilih kuantil kausal, bootstrap blok 5-hari UTC, pembanding wajib, solver `fitFlat` zero-swap, runner 2-fase dengan checkpoint | **Selesai** | `22 / 22` (4 berkas) |
| **6** | Signal Engine (`ResearchSignal`) & Deterministic Paper Execution Engine | **Berikutnya** | Belum di-merge ke `main` |

- **Total Terverifikasi:** `npx tsc -b` = **0 error** | `npm test` = **56/56 berkas, 314/314 tes lulus** (0 gagal, 0 dilewati).
- **Verifikasi Baseline Terlindungi:** `node tools/baseline/verify-against-tag.mjs --tag phase5.2b-v2-accepted` = **PASS** (17 direktori & 2 berkas terlindungi, 0 pengecualian).

---

## Hasil Nyata Studi Pertama (`PREREG-001` v1.1 — Data Riil DEV)

Studi empiris pertama yang dikunci sebelum dijalankan ([PREREG-001.md](research/preregistration/PREREG-001.md)) menguji kombinasi **System 1 (pola U-D-N) + System 2 (Logistic & Ridge lokal, 21 fitur)** pada data riil `BTC/USDT` 1-menit dari arsip publik Binance Vision.

### Dataset & Integritas
- **Rentang Analisis DEV:** `2024-11-01` s.d. `2026-07-31` eksklusif — **`917.280` bar analisis** (`1.440` bar tanggal `2026-07-31` ditahan sebagai embargo).
- **Kualitas Data:** `0` gap waktu, `0` bar volume nol, `0` lonjakan return >5%/menit, `0` anomali `close_time`.
- **Hold-out (`2026-08` s.d. `2026-10`):** Tetap **tersegel (`LOCKED`)** di [holdout_lock.json](research/preregistration/holdout_lock.json) dan tidak pernah dibuka.
- **Redaksi Harga:** Laporan riset tidak memuat level harga mentah aset (`open/high/low/close`); seluruh hasil dilaporkan dalam persen (%).

### Pemeriksaan Kesehatan Pipeline (7/7 Lulus Sebelum Membaca Edge)
- Identitas SHA-256 dataset cocok 100% dengan preregistrasi.
- **Zero-leakage tingkat model:** mutasi harga masa depan 10× menghasilkan bobot model & `1.468` prediksi pra-mutasi yang identik bit-per-bit.
- **Determinisme:** dua run penuh menghasilkan hash manifest & hash prediksi SHA-256 yang sama persis.
- **Label-shuffle null (blok 61 bar):** lulus (`Rbar_null = -0,1193%`, tidak memicu sinyal palsu).
- **Sensitivitas deteksi (MDE):** sistem mampu mendeteksi sinyal buatan sekecil **`+0,02%` (+2 bps)** dengan daya **90%** (`18/20` seed), dan **100%** untuk `+0,05%` s.d. `+0,40%` (refit model `+0,40%` mencapai ROC-AUC **`91,77%`**).

### Hasil Konfirmatori (`H = 15 Menit`, Biaya Round-Trip `~0,12%`, 36 Fold OOS)

| Metrik | Hasil Nyata DEV | Keterangan |
| :--- | :---: | :--- |
| **Putusan Gerbang DEV (Bagian 8)** | **`DEV-NOT-PROCEED`** | Lulus `2/8` kriteria (jumlah trade & kesehatan pipeline); gagal `6/8` kriteria edge |
| **Rata-rata Net Return (`Rbar_sel`)** | **`-0,1198%`** | CI 95% blok 5-hari UTC: `[-0,1307%, -0,1087%]` (praktis sama dengan biaya ~0,12%) |
| **Tingkat Menang Setelah Biaya** | **`31,07%`** | CI 95%: `[29,17%, 33,03%]` (base rate OOS tanpa seleksi: `21,96%`) |
| **Jumlah Trade Terpilih** | **`3.891`** | LONG `1.975`, SHORT `1.916`; konflik ABSTAIN dua arah: `7.826` match |
| **Konsistensi Lintas Fold** | **`0 / 36` (`0,00%`)** | Tidak ada fold out-of-sample dengan rata-rata net return positif |
| **Vs. Seleksi Acak (100 seed)** | `+0,0005 pp` | Net return pembanding `-0,1203%` — tidak berbeda dari acak |
| **Vs. Arah Acak (100 seed)** | `-0,0002 pp` | Net return pembanding `-0,1196%`, tingkat menang `29,92%` — nol keunggulan arah |
| **Vs. Baseline OHLCV-only (10 fitur)** | `-0,0077 pp` | Net return OHLCV-only `-0,1121%` |
| **Stres Biaya (`0,5×` s.d. `2,0×`)** | `-0,0598%` s.d. `-0,2398%` | Tetap negatif bahkan ketika biaya dipotong setengahnya |
| **Horizon Eksploratori (`H = 1, 5, 60`)** | `-0,1224%`, `-0,1195%`, `-0,1334%` | Seluruh horizon lain juga `0%` fold positif |

### Temuan Utama dari Studi Ini
Model Logistic saat ini ternyata bekerja sebagai **pendeteksi volatilitas**, bukan **pendeteksi arah harga**:
- Pada tabel kalibrasi 10 desil, tingkat menang aktual naik mulus dari **`17,11%` (Desil 1)** ke **`31,21%` (Desil 10)**, tetapi **rata-rata net return datar di `-0,12%` pada seluruh desil**.
- Saat volatilitas tinggi, peluang pergerakan melampaui biaya `0,12%` meningkat untuk LONG **dan** SHORT sekaligus — itulah sebabnya `7.826` match memicu konflik ABSTAIN dua arah, dan pada trade tersisa pembanding **Arah Acak** sudah menghasilkan angka yang sama persis (`-0,1196%`).
- Secara ilmiah, hasil ini sangat bernilai: membuktikan bahwa pipa riset QuantForge **jujur dan berfungsi dengan benar** dalam menyaring ide yang belum punya keunggulan arah, sekaligus menjaga data *hold-out* tetap murni untuk penelitian berikutnya.

---

## Struktur Repositori

```text
QuantForge/
├── packages/                 # config, domain, event-schema, logging
├── services/                 # market-data, market-state, feature-engine,
│                             # pattern-engine (System 1), statistical-engine (System 2)
├── infra/postgres/           # Skema migrasi PostgreSQL & InMemoryStorageAdapter
├── research/preregistration/ # PREREG-001.md (locked) & holdout_lock.json (LOCKED)
├── tools/
│   ├── baseline/             # Verifier integritas baseline berbasis tag git
│   └── research/             # CLI intake data & runner studi PREREG-001 (2-fase + checkpoint)
├── tests/                    # 53 berkas tes Phase 1–5.2b (+ 3 berkas di tools/research/)
├── docs/                     # RESEARCH_SPEC.md, ENGINEERING_SPEC.md, & catatan keputusan
└── AGENTS.md                 # Aturan rekayasa & invarian keamanan proyek
```

**Stack utama:** TypeScript `^5.7.2` (`strict`, ESM `NodeNext`), Node.js `>= 20`, Zod `^3.24.1`, Vitest `^2.1.8`, PostgreSQL (`pg`, opsional — tes berjalan dengan `InMemoryStorageAdapter`).

---

## Cara Menjalankan (Lokal & Offline)

Prasyarat: **Node.js `>= 20`** dan **npm**.

```bash
git clone https://github.com/RyukaAngga/quantforge.git
cd quantforge
npm install
npm run build
npm test
```

### Verifikasi Integritas Baseline
```bash
node tools/baseline/verify-against-tag.mjs --tag phase5.2b-v2-accepted
```

### Menjalankan Intake & Studi Riset pada Data CSV Lokal (Eksternal di Luar Repo)
```bash
# 1. Audit kualitas & identitas SHA-256 data DEV (bebas harga mentah)
node tools/research/dataset-intake.mjs --dir <folder-dev-csv> --out <folder-laporan-eksternal>

# 2. Jalankan studi PREREG-001 dalam 2 fase hemat RAM (cache biner + checkpoint per tahap)
node --max-old-space-size=2560 --expose-gc tools/research/run-prereg-001.mjs --dir <folder-dev-csv> --out <folder-laporan-eksternal> --prepare-only
node --max-old-space-size=1536 --expose-gc tools/research/run-prereg-001.mjs --dir <folder-dev-csv> --out <folder-laporan-eksternal> --from-cache --workers 2
```

---

## Batasan Keamanan & Lisensi

- **Simulasi & Riset Saja:** Tidak mendukung eksekusi uang nyata, koneksi akun bursa, maupun penyimpanan kunci privat.
- **Tidak Ada Jaminan Kinerja:** Hasil riset historis dan simulasi *paper execution* bukan jaminan hasil di pasar nyata.
- **Status Lisensi:** Repositori bertanda `"private": true` pada `package.json` dan belum menetapkan berkas `LICENSE` publik.
