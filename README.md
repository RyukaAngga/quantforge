<div align="center">

# QuantForge

**Laboratorium Riset Pasar Kuantitatif, Inteligensi Konteks Makro, & Simulasi Eksekusi Deterministik**  
*100% Lokal · Air-Gap Offline-Capable · Bebas Kebocoran Data · Nol API AI Pihak Ketiga*

[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7_Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/Automated_Tests-466%2F466_PASS-2EA043?style=for-the-badge&logo=vitest&logoColor=white)](#perjalanan-rekayasa-phase-1--91)
[![Baseline](https://img.shields.io/badge/Verified_Baseline-phase9.1--accepted-1F6FEB?style=for-the-badge&logo=git&logoColor=white)](#verifikasi-integritas--arsitektur)
[![Protected Roots](https://img.shields.io/badge/Protected_Roots-32_PASS-8957E5?style=for-the-badge&logo=shield&logoColor=white)](#verifikasi-integritas--arsitektur)
[![Holdout](https://img.shields.io/badge/Holdout_Seal-LOCKED-D29922?style=for-the-badge&logo=lock&logoColor=white)](#studi-empiris--validasi-data-nyata)

[Gambaran Umum](#gambaran-umum) · [Arsitektur Alur](#arsitektur-alur-sistem) · [Perjalanan Phase 1–9.1](#perjalanan-rekayasa-phase-1--91) · [Rumus Inti](#rumus-inti-sistem) · [Hasil Data Nyata](#studi-empiris--validasi-data-nyata) · [Tahap Berikutnya](#tahap-berikutnya-phase-10)

</div>

---

## Gambaran Umum

Banyak proyek *algo-trading* langsung melompat ke indikator dan kurva profit yang terlihat meyakinkan — padahal diam-diam bocor ke masa depan (*look-ahead bias*), mengabaikan biaya transaksi, membiarkan *multiple-hypothesis testing* memilih pemenang kebetulan, atau mencampurkan berita arsip historis seolah tersedia secara instan.

**QuantForge** dibangun dengan pendekatan sebaliknya: merancang fondasi rekayasa yang **jujur, deterministik, dan dapat diaudit ulang bit-per-bit dari hulu ke hilir** untuk menjawab pertanyaan ilmiah paling mendasar sebelum modal nyata pernah dipertaruhkan:

> *Apakah sebuah pola, strategi teknikal lintas aset, model ML lokal, atau inteligensi konteks makro benar-benar memiliki keunggulan statistik setelah biaya eksekusi realistis, jeda ketersediaan berita, uji kontrol plasebo, dan koreksi multiple testing — atau hasilnya netral/negatif?*

Seluruh mesin inti berjalan **100% lokal di mesin sendiri** tanpa ketergantungan pada API AI/LLM berbayar, tanpa koneksi eksekusi bursa, tanpa manajemen dompet, dan tanpa penyimpanan *private key*. Seluruh pipa riset dan simulasi dibuktikan berjalan **offline penuh** lewat gerbang *air-gap* terotomasi (`0` panggilan jaringan).

---

## Arsitektur Alur Sistem

```mermaid
flowchart LR
    subgraph CORE["Fondasi Kuantitatif & Paper Execution (Phase 1 - 6.1 | 400 Tes | Air-Gap PASS)"]
        direction LR
        P1["Phase 1\nMarket Data\nSchema, Zod, CSV"] --> P2["Phase 2\nMarket State\nDecimal, Replay"]
        P2 --> P3["Phase 3\nFeature Engine\nPast-Only Z-Score"]
        P2 --> P4["Phase 4 & 4.1\nSystem 1: Pattern\nU-D-N + KMP O(N)"]
        P3 --> P5["Phase 5 - 5.2b\nSystem 2: Local ML\nLogistic & Ridge OOS"]
        P4 --> P5
        P5 --> P6A["Phase 6a\nSignal Engine\nOOS Fold Guard"]
        P6A --> P6B["Phase 6b & 6.1\nPaper Execution\nFOLD_MANIFEST_SET"]
        P2 --> P6B
    end

    subgraph HYBRID["Strategi Multi-Aset & Context Intelligence (Phase 6.5 - 9.1 | 66 Tes | Audit Hardened)"]
        direction LR
        P65["Phase 6.5\nStrategy Lab\n19 Indikator + 9 Strategi\n& Matriks Confluence"] --> P8["Phase 8\nContext Fusion\nLiveblog Guard, 18 Fitur,\nWrappers & Sys2 Bridge"]
        P7["Phase 7 & 7.5\nContext Intelligence\nNLP EN+ID, 5 Aset,\nDSR & Read-Only Adapter"] --> P8
        P8 --> P9["Phase 9 & 9.1\nHistorical Replay\n+5m Lag, Dual Placebos,\nBootstrap & Honest Verdict"]
        P9 --> P6B
    end

    subgraph NEXT["Puncak Jalur A"]
        P10["Phase 10\nIntegrated Intelligence\nLocal Dashboard"]
    end

    P65 --> P6B
    P9 -.-> P10

    style CORE fill:#0d1117,stroke:#2ea043,stroke-width:2px,color:#e6edf3
    style HYBRID fill:#0d1117,stroke:#1f6feb,stroke-width:2px,color:#e6edf3
    style NEXT fill:#0d1117,stroke:#d29922,stroke-width:2px,stroke-dasharray: 5 5,color:#e6edf3
```

---

## Perjalanan Rekayasa (Phase 1 – 9.1)

Setiap fase di QuantForge dibangun secara bertahap dengan disiplin **2 × 50%**, diuji terhadap kebocoran masa depan (*future-mutation invariance*) dan isolasi offline (*air-gap*), lalu dikunci dengan tag Git yang diverifikasi secara otomatis terhadap root terlindungi.

| Fase | Paket / Fokus | Pencapaian Kunci Terverifikasi | Tes Lulus |
| :--- | :--- | :--- | :---: |
| **Phase 1** · *Market Data* | `@quantforge/market-data` | Skema event kanonis ber-invarian kronologi, validasi Zod, `MockMarketDataProvider` deterministik, pembaca historis, & adaptor PostgreSQL/InMemory | `24 / 24` |
| **Phase 2** · *Market State* | `@quantforge/market-state` | `TradeAggregator` trade → candle, `ScaleAwareDecimal` bebas *floating-point drift*, `CircularBuffer`, deduplikasi, isolasi partisi, & *snapshot/replay* | `55 / 55` |
| **Phase 3** · *Feature Engine* | `@quantforge/feature-engine` | Ekstraktor fitur OHLCV & transaksi, `PastOnlyZScoreNormalizer` buta masa depan, serta pemisah *purging & embargo* | `29 / 29` |
| **Phase 4 & 4.1** · *System 1* | `@quantforge/pattern-engine` | Simbolisasi terner `U-D-N` adaptif volatilitas + algoritma **Knuth-Morris-Pratt (KMP)**; dioptimasi di 4.1 menjadi $O(N)$ bebas alokasi (**`Object.is` bit-identik** di 20.000 bar) | `65 / 65` |
| **Phase 5 & 5.1** · *System 2* | `@quantforge/statistical-engine` | Logistic Regression (L2, backtracking line search) & Ridge Regression (Cholesky) murni TypeScript; *expanding walk-forward*, label `open[i+1] → open[i+1+H]`, biaya ~0,12%, `FoldManifest`, & `ModelLineage` SHA-256 | `103 / 103` |
| **Phase 5.2a & 5.2b** · *Real-Data & `PREREG-001`* | Intake CSV & Runner 2-Fase | Adaptor CSV Binance (`918.720` bar, 0 gap), `HoldoutSeal`, protokol preregistrasi terkunci, solver zero-swap `fitFlat` (RAM 4–8× lebih hemat), bootstrap blok 5-hari UTC | `38 / 38` |
| **Phase 6 & 6.1** · *Signal & Paper Execution* | `@quantforge/signal-engine` & `@quantforge/paper-execution` | `ResearchSignal` *deeply immutable*, mode **`FOLD_MANIFEST_SET`** multi-fold OOS, split kardinalitas F-10/F-11/F-13, **bukti kesetaraan empiris Phase 5 ↔ Phase 6 `3.47e-18` pada `3.891` trade DEV**, & gerbang air-gap offline (`P6-R68`) | `86 / 86` |
| **Phase 6.5** · *Strategy Lab Multi-Aset* | `@quantforge/strategy-lab` | 19 indikator teknikal kausal (SMA/EMA/WMA/VWMA, RSI, StochRSI, MACD, ROC, CCI, Williams %R, Bollinger, ATR, Keltner+TTM Squeeze, Donchian, DMI/ADX, Supertrend, Ichimoku kausal, Session/Rolling VWAP, OBV/MFI/CMF), 9 strategi institusional lintas Crypto/XAUUSD/Forex/Saham, Matriks Confluence, & Cost/Horizon Sweep | `16 / 16` |
| **Phase 7** · *Market Context Intelligence* | `@quantforge/context-intelligence` | NLP lokal dwibahasa (**EN + ID**, nol API AI) lintas 5 kelas aset (`CRYPTO`, `XAUUSD_GOLD`, `FOREX_USD`, `US_EQUITIES`, `ID_EQUITIES`/IHSG), deteksi pidato pemimpin kebijakan (Fed Chair Powell / Presiden AS / Menkeu / Gubernur BI), registri reliabilitas 4-tier, `NarrativeDeduplicator`, `CausalContextIndex`, & agregator *exponential decay* | `13 / 13` |
| **Phase 7.5** · *Hardening & Uji Data Nyata* | `@quantforge/live-market-adapter` & Audit | Honest-$N_{\text{trials}}$ **Deflated Sharpe Ratio (DSR)** + Bonferroni + BH-FDR, preset **`ID_EQUITIES_IDX`** (fraksi harga BEI + friksi efektif 40 bps RT) & preset stres volatilitas, *rollover drag* triple-swap Rabu, guard revisi judul, adaptor publik **read-only** Binance (5 endpoint publik, kalibrasi *clock skew*, 0 kredensial), & **3 uji empiris data nyata** | `7 / 7` |
| **Phase 8** · *Context-Aware Feature Fusion* | `@quantforge/context-fusion` | `ContextItemSanitizer` (filter liveblog multi-topik + bobot terpisah **headline `0,80` vs body `0,20`** menutup temuan Uji #3 Phase 7.5), 18 fitur fusi kausal + 7 rezim konteks, `ContextGatedStrategyWrapper` (Shock Guard, Confluence Filter, Confidence Scaling), 2 strategi hibrida, `System2ContextFeatureBridge` → `FOLD_MANIFEST_SET`, & `ContextAblationComparator` | `10 / 10` |
| **Phase 9** · *Historical Context Replay & Ablation* | `@quantforge/context-replay` | `AvailabilityLagPolicy` wajib (**+5 menit** berita arsip / **+15 detik** kalender + *Latency Stress Sweep* `0s..900s`), resampler OHLCV `15m`/`1h`/`4h`, `HistoricalContextReplayer`, `EventStudyAnalyzer`, **2 kontrol plasebo** ber-invarian `t_eff_avail` & kepadatan event (`POLARITY_SHUFFLE_PLACEBO` & `BLOCK_TIME_SHIFT_PLACEBO`), Circular Block Bootstrap + BH-FDR, & **Honest Verdict Engine** | `10 / 10` |
| **Phase 9.1** · *Deep Pre-Push Audit Hardening* | Amandemen Audit Phase 6.5–9 | Audit baris-demi-baris seluruh Phase 6–9 (Phase 6 & 6.1 terbukti **100% CLEAN**); menutup **3 CRITICAL, 13 HIGH, & 19 MEDIUM** bug pada arsip JSONL/RSS nyata, bentrok `\bbps\b`, UTC midnight VWAP, `interval_us` non-1m, *cluster block size*, & CLI guards dengan tes RED→GREEN permanen | `10 / 10` |

<details>
<summary><b>Klik untuk melihat rincian bukti determinisme, air-gap offline, & cakupan pengujian (80 berkas, 466 tes)</b></summary>

- **Phase 1–5.2b (`tests/phase1`–`tests/phase5_2b`, `tools/research` · 56 berkas, 314 tes):** Mencakup urutan kronologi event, `ScaleAwareDecimal`, *zero-leakage future mutation*, ekuivalensi `Object.is` KMP & normalizer di 20.000 bar, kontrol negatif (*random walk* & *block label-shuffle*), kontrol positif (*planted signal*), *zero-byte spy* hold-out, serta ekuivalensi worker zero-swap.
- **Phase 6 & 6.1 (`tests/phase6`, `tests/phase6_1` · 8 berkas, 86 tes):** Mencakup konfigurasi 18 parameter (`P6-R62`), *deep immutability* `ResearchSignal`, mode multi-fold `FOLD_MANIFEST_SET`, kardinalitas F-10/F-11/F-13, kesetaraan Phase 5 ↔ Phase 6 $\le 10^{-12}$, dan **gerbang air-gap offline (`P6-R68`)**.
- **Phase 6.5–9 (`tests/phase6_5`–`tests/phase9` · 14 berkas, 56 tes):** Masing-masing fase memiliki audit batas statis (nol `Date.now()`, `new Date()`, `Math.random()`, `localeCompare()`, jaringan, AI API, atau eksekusi bursa) dan **uji air-gap offline (`airgap-preload.cjs`)** dalam proses anak Node.js terisolasi dengan jaringan diblokir total (**0 panggilan jaringan** & hash replay bit-identik).
- **Phase 9.1 (`tests/phase9_1` · 2 berkas, 10 tes):** Regresi permanen atas seluruh temuan audit pra-push (termasuk pipa langsung arsip JSONL/RSS nyata ke `ContextWalkForwardAblationRunner`, `"Fed Chair Powell delivers 50 bps rate cut"`, proteksi `"constructor"` anti-`NaN`, UTC midnight Session VWAP, *word-boundary matching*, *cluster-aware block size*, dan guard CLI). **Phase 1–6.1 terbukti `0` file berubah.**

</details>

---

## Rumus Inti Sistem

Seluruh cara kerja QuantForge dari sinyal harga hingga evaluasi ablasi konteks bertumpu pada fondasi matematis yang ringkas dan dapat diverifikasi:

**1. Volatilitas Masa Lalu Murni & Simbolisasi System 1 (`U-D-N`)**  
Return bar $t$ dinormalisasi hanya oleh simpangan baku $K$ bar **sebelumnya** ($s \le t-1$, nol kebocoran bar saat ini), lalu dipetakan ke simbol terner `U`/`D`/`N` ($\tau_t = k \cdot \sigma^{\text{past}}_t$) untuk pencocokan KMP $O(N)$:

$$r_t = \ln\!\left(\frac{P_t}{P_{t-1}}\right), \qquad \sigma^{\text{past}}_t = \sqrt{\frac{1}{K-1}\sum_{s=t-K}^{t-1}(r_s - \bar{r})^2}, \qquad S_t = \begin{cases} \text{U} & r_t > +\tau_t \\ \text{D} & r_t < -\tau_t \\ \text{N} & |r_t| \le \tau_t \end{cases}$$

**2. Return Bersih Eksekusi (`EXECUTABLE_OPEN`) & Meta-Label System 2**  
Setiap posisi masuk di `open[i+1]` dan keluar di `open[i+1+H]` setelah *slippage* terkunci-keputusan dan *fee* dua sisi, lalu dinilai model lokal Logistic L2 ($\hat{p}_{\text{meta}}$) dan Ridge ($\hat{y}$):

$$R_{\text{net}} = R_{\text{gross,fill}} - \text{Fee}_{\text{entry}} - \text{Fee}_{\text{exit}}, \qquad M_t = \mathbb{I}(R_{\text{net}} > 0)$$

**3. Fusi Konteks–Harga & Jeda Ketersediaan Realistis (Phase 8–9)**  
Artikel reguler menggabungkan skor judul ($w_h = 0,80$) dan isi ($w_b = 0,20$) secara terpisah agar *body* tidak membajak kategori judul; setiap item historis dipaksa mematuhi jeda ketersediaan realistis $t_{\text{eff\_avail}} \le t_{\text{close}}[i] - \Delta_{\text{margin}}$, lalu diukur divergensinya terhadap gerak harga ternormalisasi volatilitas:

$$t_{\text{eff\_avail}} = \max\!\left(t_{\text{avail\_raw}},\; t_{\text{published}} + \Delta_{\text{min\_lag}}\right) + \Delta_{\text{stress}}, \qquad D_t = (\text{sent}_t \cdot \text{conf}_t) - \tanh\!\left(\frac{\ln(C_t / C_{t-W})}{\max(\text{ATR\%}_t\sqrt{W},\,10^{-4})}\right)$$

---

## Studi Empiris & Validasi Data Nyata

### 1. Studi Preregistrasi Pertama (`PREREG-001` — `917.280` Bar `BTC/USDT` 1m)

Protokol [PREREG-001.md](research/preregistration/PREREG-001.md) (*v1.1*) dikunci sebelum menyentuh **21 bulan data riil DEV** (`2024-11-01` s.d. `2026-07-31`; `1.440` bar embargo ditahan; data hold-out `2026-08`–`2026-10` tetap **`LOCKED`**). Seluruh **7/7 uji kesehatan pipeline lulus 100%** (zero-leakage, determinisme, label-shuffle null `-0,1193%`, dan daya deteksi MDE):

```mermaid
xychart-beta
    title "Kurva Daya Deteksi Sinyal Buatan PREREG-001 (MDE = +2 bps pada Daya 90%)"
    x-axis ["+2 bps", "+5 bps", "+10 bps", "+20 bps", "+40 bps"]
    y-axis "Daya Terdeteksi (%)" 0 --> 105
    bar [90.0, 100.0, 100.0, 100.0, 100.0]
```

| Metrik Utama (`H = 15m`, 36 Fold OOS, Biaya `~0,12%`) | Hasil Nyata | Interpretasi |
| :--- | :---: | :--- |
| **Putusan Gerbang DEV (Bagian 8)** | **`DEV-NOT-PROCEED`** | Lulus `2/8` kriteria (jumlah trade & kesehatan pipeline); gagal `6/8` kriteria edge |
| **Rata-rata Net Return (`Rbar_sel`)** | **`-0,1198%`** | CI 95%: `[-0,1307%, -0,1087%]` — hampir identik dengan biaya round-trip ~0,12% |
| **Jumlah Trade Terpilih & Konflik ABSTAIN** | **`3.891`** (`7.826` konflik) | LONG `1.975` · SHORT `1.916` · Win rate pasca-biaya `31,07%` (base rate `21,96%`) |
| **Konsistensi Lintas Fold & vs Arah Acak** | **`0 / 36` (`-0,0002 pp`)** | Arah acak pada match yang sama sudah memberi `-0,1196%` (win rate `29,92%`) |

**Temuan Kunci (*Volatility Detector*, Bukan *Directional Alpha*):** Saat skor `p_meta` naik dari desil D1 ke D10, tingkat menang naik mulus (`17,11% → 31,21%`), tetapi net return tetap datar di `-0,12%` karena pada bar volatil harga menembus biaya `0,12%` ke dua arah sekaligus. Sistem dengan jujur menolak meloloskan strategi tanpa arah nyata dan menjaga segel hold-out tetap utuh.

```mermaid
xychart-beta
    title "Kalibrasi 10 Desil OOS PREREG-001 (H=15): Skor p_meta vs Tingkat Menang Aktual (%)"
    x-axis ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10"]
    y-axis "Persentase (%)" 15 --> 34
    bar [17.11, 18.23, 18.90, 19.90, 21.40, 21.89, 22.45, 23.07, 25.45, 31.21]
    line [21.42, 22.07, 22.55, 23.02, 23.57, 24.24, 25.04, 25.86, 26.82, 29.12]
```

### 2. Bukti Kesetaraan Empiris Phase 5 ↔ Phase 6 (Phase 6.1)

Seluruh **`3.891` trade terpilih** dari `PREREG-001` diregenerasi dengan hash prediksi bit-identik lalu dieksekusi ulang melalui `PaperExecutionEngine` mode **`FOLD_MANIFEST_SET`**:
- **Jumlah Trade & Admisi:** `3.891 / 3.891` `ELIGIBLE` dan `CLOSED`, `0` penolakan admisi (`0` `OPEN`, `0` `EXPIRED`).
- **Akurasi Float64 vs Label Phase 5 (`computeExecutableNetReturn`):** **`max|delta| = 3.469446951953614e-18`** (presisi mesin *double*), rata-rata net return **`-0,1198%`**.

### 3. Tiga Uji Empiris Data Nyata (Phase 7.5)

| Uji Data Nyata | Dataset Aktual | Hasil Terverifikasi | Dampak Rekayasa |
| :--- | :--- | :--- | :--- |
| **Uji #1 — Strategy Arena + Honest DSR** | 90 hari (`129.600` bar) DEV `BTC/USDT` (`holdout = LOCKED`) | **`0 / 36`** strategi & pasangan confluence lolos DSR (`-10,23` s.d. `-13,08 bps` spot; `-15,92` s.d. `-19,47 bps` stres) | Mengonfirmasi timeframe `1m` didominasi friksi biaya → fokus riset digeser ke **`15m`/`1h`/`4h`** |
| **Uji #2 — Adaptor Publik Read-Only Binance** | Live `BTCUSDT` & `PAXGUSDT` (endpoint publik, 0 kredensial) | `999` closed bar + `1` bar belum tutup dibuang otomatis; *clock skew* `-1ms` / `-2ms`; 60 sampel spread `bookTicker` `BTCUSDT` median `0,002 bps` | Memverifikasi kalibrasi *clock offset* sekali per sesi & filtrasi candle tertutup di data live |
| **Uji #3 — 60 Headline RSS Nyata** | 20 Fed · 15 ECB · 25 CoinDesk (feed RSS publik aktual) | `2/60` terklasifikasi (`3,3%`): 1 *true positive* (`SANCTIONS`), 1 *false trigger* (`RATE_HIKE` dari potongan *body* `"Live updates:"` CoinDesk) | Langsung melahirkan `ContextItemSanitizer` (filter liveblog + bobot terpisah headline `0,80` / body `0,20`) di **Phase 8** |

---

## Siklus Eksekusi Kertas & Ablasi Terkontrol (Phase 6 – 9.1)

```mermaid
stateDiagram-v2
    [*] --> SUBMITTED : ResearchSignal ELIGIBLE (OOS Fold / Context Gate Verified)
    SUBMITTED --> OPEN : EntryFill di open[j] (j > i, t_open[j] >= t_sim_exec)
    SUBMITTED --> [*] : Timeout max_fill_wait_us -> EXPIRED_NO_FILL
    OPEN --> EXITING : Candle ke-(j + H)
    EXITING --> CLOSED : ExitFill di open[j + H] + Konservasi PnL <= 1e-12
    CLOSED --> [*]
```

Di **Phase 9 & 9.1**, setiap klaim bahwa konteks makro/berita menambah keunggulan wajib melewati **4 saringan independen** sebelum layak berstatus `POSITIVE_EDGE_CANDIDATE`:
1. **Net Return Pasca-Friksi & Drawdown (`Track A` / `Track B`):** dibandingkan langsung melawan baseline *Without-Context* (termasuk audit rata-rata return trade yang diblokir).
2. **Signifikansi Statistik Berpasangan:** *Circular Block Bootstrap* sadar-klaster (`ci95_low_bps > 0`) + *Paired Block Permutation* + **BH-FDR `q <= 0,05`** pada honest $N_{\text{trials}}$.
3. **Ketahanan Latensi (`Track C`):** wajib tetap positif pada *Availability Latency Stress Sweep* hingga `+300s` di atas jeda minimum arsip `+5 menit`.
4. **Dua Kontrol Plasebo (`Track D`):** wajib melampaui `POLARITY_SHUFFLE_PLACEBO` (menjaga `t_eff_avail` bit-identik & kepadatan kuartil) dan `BLOCK_TIME_SHIFT_PLACEBO` (menjaga total event & lag tiap item). Jika tidak lolos, sistem secara transparan melaporkan **`INCONCLUSIVE_NEUTRAL`** atau **`NEGATIVE_NO_CONTEXT_EDGE`**.

---

## Verifikasi Integritas & Arsitektur

| Lapisan | Implementasi Aktual (`phase9.1-accepted`) |
| :--- | :--- |
| **Bahasa & Monorepo** | TypeScript `5.7` (`strict`, ESM `NodeNext`, 17 workspace composite build) di atas Node.js `>= 20` |
| **Validasi & Pengujian** | Zod `3.24` · Vitest `2.1` (**`80/80` berkas, `466/466` tes lulus** · 5 gerbang Air-Gap Offline PASS) |
| **Penyimpanan** | PostgreSQL (`pg`) + `InMemoryStorageAdapter` untuk operasi 100% offline tanpa database eksternal |
| **Proteksi Baseline** | Verifier otomatis berbasis tag Git (`phase9.1-accepted`: **32 direktori + 2 berkas terlindungi**, `0` pengecualian) |
| **Keamanan & Batasan** | Nol eksekusi uang nyata · nol API key bursa · nol private key · nol API AI/LLM eksternal · hold-out **`LOCKED`** |

---

## Tahap Berikutnya (Phase 10)

- **Phase 10 — Integrated Intelligence Dashboard (Tahap Penutup Jalur A):** Antarmuka dashboard web **100% lokal & offline-capable** untuk memvisualisasikan kurva ekuitas & sinyal eksekusi kertas, papan peringkat 9 strategi + Matriks Confluence, peta sentimen/rezim konteks lintas 5 kelas aset (`CRYPTO`, `XAUUSD_GOLD`, `FOREX_USD`, `US_EQUITIES`, `ID_EQUITIES`/IHSG), serta laporan ablasi & plasebo Phase 9 secara interaktif.

---

<div align="center">
<sub>QuantForge · Proyek Riset Pribadi (<code>"private": true</code>) · <b>Proyek ini masih dalam tahap pengembangan aktif</b> · Hasil eksperimen historis dan simulasi eksekusi kertas bukan bukti atau jaminan kinerja finansial nyata.</sub>
</div>
