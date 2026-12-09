<div align="center">

# QuantForge

**Laboratorium Riset Pasar Kuantitatif & Simulasi Eksekusi Deterministik**  
*100% Lokal · Offline-Capable · Bebas Kebocoran Data · Nol API AI Pihak Ketiga*

[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7_Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/Automated_Tests-394%2F394_PASS-2EA043?style=for-the-badge&logo=vitest&logoColor=white)](#perjalanan-rekayasa-phase-1--6)
[![Baseline](https://img.shields.io/badge/Verified_Baseline-phase6--accepted-1F6FEB?style=for-the-badge&logo=git&logoColor=white)](#verifikasi-integritas--arsitektur)
[![Holdout](https://img.shields.io/badge/Holdout_Seal-LOCKED-D29922?style=for-the-badge&logo=lock&logoColor=white)](#studi-nyata-pertama-prereg-001)

[Gambaran Umum](#gambaran-umum) · [Arsitektur Alur](#arsitektur-alur-sistem) · [Perjalanan Phase 1–6](#perjalanan-rekayasa-phase-1--6) · [Rumus Inti](#rumus-inti-sistem) · [Hasil Nyata PREREG-001](#studi-nyata-pertama-prereg-001) · [Arah Berikutnya](#arah-pengembangan-phase-65--7)

</div>

---

## Gambaran Umum

Banyak proyek *algo-trading* langsung melompat ke indikator dan kurva profit yang terlihat meyakinkan — padahal diam-diam bocor ke masa depan (*look-ahead bias*), mengabaikan biaya transaksi, atau hanya cocok secara kebetulan pada data lama.

**QuantForge** dibangun dengan pendekatan sebaliknya: membangun fondasi rekayasa yang **jujur, deterministik, dan dapat diaudit ulang dari hulu ke hilir** untuk menjawab satu pertanyaan paling mendasar sebelum modal nyata pernah dipertaruhkan:

> *Apakah sebuah ide atau strategi trading benar-benar memiliki keunggulan statistik setelah biaya transaksi, dan apakah keunggulan itu bertahan di luar sampel latih?*

Seluruh mesin berjalan **100% lokal di mesin sendiri** tanpa ketergantungan pada API AI berbayar, tanpa koneksi eksekusi bursa, tanpa manajemen dompet, dan tanpa penyimpanan *private key*.

---

## Arsitektur Alur Sistem

```mermaid
flowchart LR
    subgraph DONE["Core QuantForge Selesai & Terverifikasi (Phase 1 - 6 | 394/394 Tes | Air-Gap Offline PASS)"]
        direction LR
        P1["Phase 1\nMarket Data\nSchema, Zod, CSV"] --> P2["Phase 2\nMarket State\nDecimal, Replay"]
        P2 --> P3["Phase 3\nFeature Engine\nPast-Only Z-Score"]
        P2 --> P4["Phase 4 & 4.1\nSystem 1: Pattern\nU-D-N + KMP O(N)"]
        P3 --> P5["Phase 5 & 5.1\nSystem 2: Statistical\nLogistic & Ridge OOS"]
        P4 --> P5
        P5 --> P6A["Phase 6a\nSignal Engine\nOOS Fold Guard"]
        P6A --> P6B["Phase 6b\nPaper Execution\nSlippage, Fee, MTM"]
        P2 --> P6B
    end

    subgraph NEXT["Tahap Lanjutan (Phase 6.5 - 7)"]
        direction LR
        P65["Phase 6.5\nStrategi Teknikal Klasik\nSMA, BB, BB Width,\nRSI, StochRSI, DMI"] -.-> P6A
        P7["Phase 7\nMarket Context\n& Perbandingan Strategi"] -.-> P65
    end

    style DONE fill:#0d1117,stroke:#2ea043,stroke-width:2px,color:#e6edf3
    style NEXT fill:#0d1117,stroke:#58a6ff,stroke-width:2px,stroke-dasharray: 5 5,color:#e6edf3
```

---

## Perjalanan Rekayasa (Phase 1 – 6)

Setiap fase di QuantForge dibangun secara bertahap, diuji terhadap skenario *adversarial* dan kebocoran data, lalu dikunci dengan tag Git yang diverifikasi secara otomatis.

| Fase | Fokus Rekayasa | Pencapaian Kunci | Tes Lulus |
| :--- | :--- | :--- | :---: |
| **Phase 1** · *Market Data* | Pondasi data & kontrak waktu | Skema event kanonis dengan invarian kronologi ketat, validasi Zod, `MockMarketDataProvider` deterministik, pembaca historis, & adaptor PostgreSQL/InMemory | `24 / 24` |
| **Phase 2** · *Market State* | Agregasi & presisi angka | `TradeAggregator` raw trade → candle, `ScaleAwareDecimal` bebas error *floating-point*, `CircularBuffer`, deduplikasi, isolasi partisi, & *snapshot/replay* | `55 / 55` |
| **Phase 3** · *Feature Engine* | Representasi numerik bebas bocor | Ekstraktor fitur OHLCV & transaksi, `PastOnlyZScoreNormalizer` yang buta masa depan, serta pemisah *purging & embargo* | `29 / 29` |
| **Phase 4 & 4.1** · *System 1* | Deteksi pola cepat deterministik | Simbolisasi terner `U-D-N` adaptif volatilitas + algoritma **Knuth-Morris-Pratt (KMP)**; dioptimasi di 4.1 menjadi $O(N)$ & bebas alokasi (**`Object.is` bit-identik** pada 20.000 bar) | `65 / 65` |
| **Phase 5 & 5.1** · *System 2* | ML lokal & validasi OOS ketat | Logistic Regression (L2, backtracking line search) & Ridge Regression (Cholesky direct solve) murni TypeScript; *one-way expanding walk-forward*, label eksekusi `open[i+1] → open[i+1+H]`, biaya ~0,12%, `FoldManifest`, & `ModelLineage` SHA-256 | `103 / 103` |
| **Phase 5.2a** · *Real-Data Intake* | Audit data riil & segel hold-out | Adaptor CSV Binance (`MS`/`US`), laporan kualitas bebas harga mentah pada `918.720` bar (0 gap, 0 anomali), identitas SHA-256 dataset, & `HoldoutSeal` | `16 / 16` |
| **Phase 5.2b** · *Studi `PREREG-001`* | Uji hipotesis nyata & optimasi RAM | Preregistrasi terkunci, pemilih kuantil kausal, bootstrap blok 5-hari UTC, solver zero-swap `fitFlat` (RSS turun 4–8× pada RAM 4 GB), & runner 2-fase ber-checkpoint | `22 / 22` |
| **Phase 6** · *Signal & Paper Execution* | Sinyal OOS & simulasi eksekusi kertas | `ResearchSignalBuilder` + `FoldModelValidityVerifier` OOS, `PaperExecutionEngine` (latency, decision-locked slippage, fee, konservasi PnL, MTM equity, Sharpe/Sortino/MDD), `boundary-audit`, & uji air-gap offline (`P6-R68`) | `80 / 80` |

<details>
<summary><b>Klik untuk melihat rincian teknis & bukti determinisme tiap fase (63 berkas, 394 tes)</b></summary>

- **Phase 1 (`tests/phase1` · 7 berkas):** Memastikan setiap event pasar mematuhi urutan waktu $t_{\text{event}} \le t_{\text{receive}} \le t_{\text{process}}$, aman untuk logging, idempoten di storage, dan mampu memproses 100.000 event sintetis tanpa kebocoran memori.
- **Phase 2 (`tests/phase2` · 11 berkas):** Menangani urutan event tidak rapi, duplikasi, volume akumulatif, dan pemulihan *snapshot* dengan hasil *replay* identik 100%.
- **Phase 3 (`tests/phase3` · 7 berkas):** Memverifikasi melalui audit mutasi masa depan bahwa mengubah harga di bar $t+1$ ke atas tidak pernah mengubah fitur di bar $t$.
- **Phase 4 & 4.1 (`tests/phase4`, `tests/phase4_1` · 8 berkas):** Membandingkan implementasi $O(N)$ cepat melawan *frozen oracle* di 8 seed hingga 20.000 bar (termasuk `NaN`, `±Infinity`, dan gap) dengan kecocokan SHA-256 dan `Object.is` 100%.
- **Phase 5 & 5.1 (`tests/phase5` · 17 berkas):** Mencakup audit kebocoran model, cakupan partisi prediksi (*disjoint & exhaustive*), kontrol negatif (*random walk* & *block label-shuffle*), dan kontrol positif (*planted causal signal*).
- **Phase 5.2a & 5.2b (`tests/phase5_2a`, `tests/phase5_2b`, `tools/research` · 6 berkas):** Mencakup *zero-byte spy* agar berkas hold-out tidak pernah terbaca, batas kecocokan `close_time` `0,99%` vs `1,00%`, ekuivalensi byte-identik worker zero-swap vs `StatisticalEngine`, dan resume checkpoint 2-fase.
- **Phase 6 (`tests/phase6` · 7 berkas, 80 tes):** Mencakup konfigurasi & validasi 18 parameter (`P6-R62`), *deep immutability* `ResearchSignal`, integrasi OOS `FoldModelValidityVerifier`, eksekusi deterministik & konservasi PnL ($\le 10^{-12}$), ekuitas MTM & proteksi gap metrik, audit batas statis, serta **uji penerimaan air-gap offline (`P6-R68`)** yang menjalankan seluruh pipa Phase 1–6 dalam proses anak terisolasi dengan jaringan diblokir penuh (0 panggilan jaringan).

</details>

---

## Rumus Inti Sistem

Tidak perlu tenggelam dalam notasi panjang — seluruh cara kerja QuantForge bertumpu pada empat fondasi matematis yang ringkas dan transparan:

**1. Volatilitas Masa Lalu Murni (Anti *Look-Ahead Bias*)**  
Return setiap bar dibandingkan hanya terhadap simpangan baku $K$ bar **sebelumnya** ($s \le t-1$, bar $t$ tidak pernah ikut dihitung):

$$r_t = \ln\!\left(\frac{P_t}{P_{t-1}}\right), \qquad \sigma^{\text{past}}_t = \sqrt{\frac{1}{K-1}\sum_{s=t-K}^{t-1}(r_s - \bar{r})^2}$$

**2. Simbolisasi Pola System 1 (`U-D-N`)**  
Pergerakan harga disederhanakan menjadi simbol **Up (`U`)**, **Down (`D`)**, atau **Neutral (`N`)** adaptif terhadap volatilitas saat itu ($\tau_t = k \cdot \sigma^{\text{past}}_t$), lalu dicocokkan dengan algoritma KMP:

$$S_t = \begin{cases} \text{U} & r_t > +\tau_t \\ \text{D} & r_t < -\tau_t \\ \text{N} & |r_t| \le \tau_t \end{cases}$$

**3. Return Bersih Eksekusi & Meta-Label System 2**  
Trade dieksekusi pada pembukaan bar berikutnya (`open[i+1]`) dan ditutup $H$ bar kemudian (`open[i+1+H]`), setelah memperhitungkan *slippage* dan *fee* kedua sisi (~0,12% round-trip):

$$R_{\text{net}} = R_{\text{gross,fill}} - \text{Fee}_{\text{entry}} - \text{Fee}_{\text{exit}}, \qquad M_t = \mathbb{I}(R_{\text{net}} > 0)$$

**4. Penyaring Probabilitas Lokal (Logistic L2 & Ridge)**  
Setiap kandidat dari System 1 dinilai oleh model lokal ter-regularisasi L2 (tanpa regularisasi pada *intercept* $\beta_0$) untuk memprediksi peluang untung setelah biaya ($\hat{p}_{\text{meta}}$) dan estimasi return ($\hat{y}$), lalu hanya kandidat teratas di atas ambang kuantil latih yang dipilih secara kausal.

---

## Studi Nyata Pertama (`PREREG-001`)

Untuk menguji apakah seluruh mesin ini bekerja jujur di dunia nyata, kami mengunci protokol riset [PREREG-001.md](research/preregistration/PREREG-001.md) (*v1.1*) sebelum menyentuh data, lalu menjalankannya pada **21 bulan data riil `BTC/USDT` 1-menit** (`917.280` bar analisis DEV, `2024-11-01` s.d. `2026-07-31`; `1.440` bar embargo ditahan; data hold-out `2026-08`–`2026-10` tetap **`LOCKED`**).

### 1. Mesin Terbukti Sehat & Sangat Sensitif (7/7 Lulus)

Sebelum membaca hasil strategi, seluruh 7 uji kesehatan pipeline lulus 100% — termasuk **zero-leakage** (`1.468` prediksi pra-mutasi bit-identik), **determinisme** 2 run penuh, **label-shuffle null** (`-0,1193%`), dan **uji sensitivitas sinyal buatan (MDE)**:

```mermaid
xychart-beta
    title "Kurva Daya Deteksi Sinyal Buatan (MDE = +2 bps / +0.02% pada Daya 90%)"
    x-axis ["+2 bps", "+5 bps", "+10 bps", "+20 bps", "+40 bps"]
    y-axis "Daya Terdeteksi (%)" 0 --> 105
    bar [90.0, 100.0, 100.0, 100.0, 100.0]
```

> **Artinya:** Seandainya strategi ini memiliki keunggulan bersih sekecil **`+0,02%` per trade**, pipeline QuantForge memiliki peluang **90%** untuk mendeteksinya (dan **100%** mulai `+0,05%`, dengan refit model `+0,40%` mencapai ROC-AUC **`91,77%`**).

### 2. Hasil Konfirmatori (`H = 15 Menit`, 36 Fold OOS, Biaya `~0,12%`)

| Metrik Utama | Hasil Nyata | Interpretasi |
| :--- | :---: | :--- |
| **Putusan Gerbang DEV (Bagian 8)** | **`DEV-NOT-PROCEED`** | Lulus `2/8` kriteria (jumlah trade & kesehatan pipeline); gagal `6/8` kriteria edge |
| **Rata-rata Net Return (`Rbar_sel`)** | **`-0,1198%`** | CI 95%: `[-0,1307%, -0,1087%]` — hampir persis sama dengan biaya transaksi ~0,12% |
| **Tingkat Menang Setelah Biaya** | **`31,07%`** | Naik dari base rate OOS `21,96%`, tetapi kalah besar saat salah arah |
| **Jumlah Trade Terpilih** | **`3.891`** | LONG `1.975` · SHORT `1.916` · Konflik **ABSTAIN** dua arah: **`7.826` match** |
| **Konsistensi Lintas Fold** | **`0 / 36` (`0,00%`)** | Seluruh 36 periode out-of-sample ber-return bersih negatif |
| **Selisih vs Arah Acak (100 seed)** | **`-0,0002 pp`** | Arah acak pada match yang sama sudah menang `29,92%` (`-0,1196%`) |

### 3. Temuan Paling Berharga: *Volatility Detector*, Bukan *Directional Alpha*

Grafik kalibrasi 10 desil di bawah memperlihatkan pola yang sangat jelas: semakin tinggi skor `p_meta` (D1 → D10), **tingkat menang naik mulus dari `17,11%` menjadi `31,21%`** — namun rata-rata net return tetap datar di **`-0,12%`** pada setiap desil.

```mermaid
xychart-beta
    title "Kalibrasi 10 Desil OOS (H=15): Skor p_meta vs Tingkat Menang Aktual (%)"
    x-axis ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10"]
    y-axis "Persentase (%)" 15 --> 34
    bar [17.11, 18.23, 18.90, 19.90, 21.40, 21.89, 22.45, 23.07, 25.45, 31.21]
    line [21.42, 22.07, 22.55, 23.02, 23.57, 24.24, 25.04, 25.86, 26.82, 29.12]
```

**Mengapa bisa begitu?** Pada bar bervolatilitas tinggi, harga bergerak cukup lebar untuk melewati ambang biaya `0,12%` ke arah **atas maupun bawah sekaligus** — sehingga model menandai LONG dan SHORT lolos bersamaan (`7.826` konflik ABSTAIN!), dan pada trade tersisa, menebak arah secara acak menghasilkan return yang identik. Bagi peneliti kuantitatif, temuan ini adalah kemenangan validasi: **sistem menolak meloloskan strategi yang belum punya arah nyata, dan menjaga data hold-out tetap utuh.**

<details>
<summary><b>Klik untuk melihat rincian Uji Stres Biaya, Horizon Eksploratori (H=1, 5, 60), & Lineage Hash</b></summary>

#### Uji Stres Biaya (`3.891` Trade Terpilih, Tanpa Melatih Ulang)

| Skenario Biaya | Rata-rata Net Return | Tingkat Menang |
| :--- | :---: | :---: |
| Pengali Round-Trip `0,5×` (~0,06%) | `-0,0598%` | `41,94%` |
| Pengali Round-Trip `1,0×` (~0,12%) | `-0,1198%` | `31,07%` |
| Pengali Round-Trip `1,5×` (~0,18%) | `-0,1798%` | `22,67%` |
| Pengali Round-Trip `2,0×` (~0,24%) | `-0,2398%` | `16,63%` |
| Tambahan Latency `+1 / +2 / +5 bps` per sisi | `-0,1398%` / `-0,1598%` / `-0,2198%` | `27,81%` / `25,29%` / `18,48%` |

#### Horizon Eksploratori & Ridge OOS

| Uji Eksploratori | Jumlah Trade | Rata-rata Net Return | Tingkat Menang | Fold Positif |
| :--- | :---: | :---: | :---: | :---: |
| Horizon `H = 1` menit | `1.347` | `-0,1224%` | `6,38%` | `0,00%` |
| Horizon `H = 5` menit | `1.025` | `-0,1195%` | `21,66%` | `0,00%` |
| Horizon `H = 60` menit | `10.816` | `-0,1334%` | `39,86%` | `0,00%` |
| `H = 15` LONG saja / SHORT saja | `1.975` / `1.916` | `-0,1298%` / `-0,1095%` | `30,08%` / `32,10%` | — |
| Ridge OOS Rank Correlation (`H = 15`) | `204.294` | Spearman `0,0072` · Pearson `0,0014` | `p = 0,4021` (tidak signifikan) | — |

#### Integritas & Jejak Audit (`run_log.jsonl` #1)
- **Baseline Tag:** `phase5.2b-v2-accepted` (`d11c2053`) · **PREREG Lock:** `prereg-001-locked` (`0ee8a76e...`) · **Holdout Seal:** `holdout-lock-001` (`LOCKED`)
- **Dataset Identity (DEV raw):** `56530593f9961ab437257ae039f7c198b75a0fd35d6dd5a18ce06bd3fab732bd`
- **Fold Manifest Hash:** LONG `2e47e4f4...` · SHORT `5c5001f6...`
- **Predictions SHA-256:** LONG `b2c7e21b...` · SHORT `1ce57ca5...`

</details>

---

## Verifikasi Integritas & Arsitektur

| Lapisan | Implementasi Aktual |
| :--- | :--- |
| **Bahasa & Runtime** | TypeScript `5.7` (`strict`, ESM `NodeNext`, composite build) di atas Node.js `>= 20` |
| **Validasi & Pengujian** | Zod `3.24` · Vitest `2.1` (`63/63` berkas, `394/394` tes lulus · Air-Gap Offline PASS) |
| **Penyimpanan** | PostgreSQL (`pg`) + `InMemoryStorageAdapter` untuk operasi offline tanpa DB |
| **Proteksi Baseline** | Verifier otomatis berbasis tag Git (`20` direktori + `2` berkas terlindungi, `0` pengecualian) |
| **Keamanan & Batasan** | Nol eksekusi uang nyata · nol API key bursa · nol private key · nol data mentah di repo |

---

## Arah Pengembangan (Phase 6.5 – 7)

- **Phase 6.5 — Modul Strategi Teknikal Pasar & Perbandingan *Head-to-Head* (Berikutnya):** Implementasi indikator klasik (**SMA, Bollinger Bands, Bollinger Band Width, RSI, Stochastic RSI, DMI/ADX**) dan antarmuka aturan strategi pribadi agar dapat langsung diuji & dibandingkan secara objektif di `PaperExecutionEngine` Phase 6.
- **Phase 7 — Market Context Intelligence:** Integrasi konteks pasar & makro lokal secara terukur di atas fondasi simulasi yang sudah teruji.

---

## Sorotan Implementasi Phase 6 (Bagian 1 & Bagian 2)

```mermaid
stateDiagram-v2
    [*] --> SUBMITTED : ResearchSignal ELIGIBLE (OOS Fold Verified)
    SUBMITTED --> OPEN : EntryFill di open[j] (k > i, t_open[j] >= t_sim_exec)
    SUBMITTED --> [*] : Timeout max_fill_wait_us -> EXPIRED_NO_FILL
    OPEN --> EXITING : Candle ke-(j + H)
    EXITING --> CLOSED : ExitFill di open[j + H] + Konservasi PnL <= 1e-12
    CLOSED --> [*]
```

| Bagian | Paket & Fokus | Pencapaian Kunci Terverifikasi | Tes Lulus |
| :--- | :--- | :--- | :---: |
| **Bagian 1 (50%)** | `@quantforge/signal-engine` | `ResearchSignal` *deeply immutable*, validasi kesegaran & `FeatureSnapshotResolver`, integrasi OOS `FoldModelValidityVerifier` (menolak model *in-sample* & *cross-fold*), serta `signal_manifest_hash` UTF-16 invarian permutasi | `65 / 65` |
| **Bagian 2 (50%)** | `@quantforge/paper-execution` | `ExecutionConfig` (18 parameter, `P6-R62`), jam monotonik, 3 mode latency, slippage volatilitas terkunci-keputusan *past-only* $\sigma_i$, posisi bersamaan MTM, metrik gap-protected (Sharpe/Sortino/Profit Factor/MDD), `boundary-audit`, & gerbang air-gap offline (`P6-R68`, 0 panggilan jaringan) | `15 / 15` |

<details>
<summary><b>Klik untuk melihat ringkasan kontrak & integritas Phase 6 (<code>phase6-accepted</code>)</b></summary>

- **Merge & Tag:** `25549276` · Tag `phase6-accepted` (`27d4cead`) · `20` direktori + `2` berkas terlindungi (**PASS**, 0 pengecualian).
- **Regresi Penuh:** `npm run build` = `0` error · `npm test` = **`63/63` berkas, `394/394` tes lulus**.
- **Bukti Offline Nyata (`P6-R68`):** Seluruh pipa Phase 1–6 dijalankan end-to-end dalam proses anak Node.js terisolasi dengan `fetch`, `WebSocket`, `http/https`, `net`, `tls`, `dns`, dan `dgram` diblokir keras — selesai dengan **0 panggilan jaringan** dan hasil *replay* identik bit-per-bit.

</details>

---

<div align="center">
<sub>QuantForge · Proyek Riset Pribadi (<code>"private": true</code>) · <b>Proyek ini masih dalam tahap pengembangan aktif</b> · Hasil eksperimen historis bukan jaminan kinerja finansial nyata.</sub>
</div>
