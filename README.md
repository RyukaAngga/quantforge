# QuantForge

**Platform Riset Data Pasar Kuantitatif dan Simulasi Paper Execution Deterministik Berbasis Arsitektur Local-First dan Offline-Capable**

![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square)
![Node.js ESM](https://img.shields.io/badge/Runtime-Node.js_ESM-339933?style=flat-square)
![Vitest 2.1](https://img.shields.io/badge/Testing-Vitest_2.1-6E9F18?style=flat-square)
![PostgreSQL and InMemory](https://img.shields.io/badge/Storage-PostgreSQL_%2B_InMemory-4169E1?style=flat-square)
![Zod 3.24](https://img.shields.io/badge/Validation-Zod_3.24-3E67B1?style=flat-square)
![Status Fase 1-5 Terimplementasi](https://img.shields.io/badge/Status-Fase_1--5_Terimplementasi_%7C_Fase_6_Direncanakan-1F6FEB?style=flat-square)
![Local-First Offline-Capable](https://img.shields.io/badge/Arsitektur-Local--First_%26_Offline--Capable-0F766E?style=flat-square)

> **Klasifikasi Proyek:** Laboratorium riset kuantitatif data pasar kripto dan simulasi eksekusi kertas (*deterministic paper execution*) untuk tujuan pendidikan dan penelitian. QuantForge bukan bot perdagangan langsung (*live trading bot*), bukan perute pesanan bursa (*exchange-order router*), dan tidak mengelola kredensial perdagangan maupun dana nyata.

---

## Daftar Isi

- [1. Ringkasan Proyek](#1-ringkasan-proyek)
- [2. Latar Belakang dan Rasionalisasi](#2-latar-belakang-dan-rasionalisasi)
- [3. Tujuan dan Ruang Lingkup](#3-tujuan-dan-ruang-lingkup)
- [4. Arsitektur Sistem](#4-arsitektur-sistem)
- [5. Tahapan Pengembangan](#5-tahapan-pengembangan)
- [6. Metodologi Riset Kuantitatif](#6-metodologi-riset-kuantitatif)
- [7. Teknologi yang Digunakan](#7-teknologi-yang-digunakan)
- [8. Struktur Repository](#8-struktur-repository)
- [9. Instalasi dan Konfigurasi](#9-instalasi-dan-konfigurasi)
- [10. Penggunaan](#10-penggunaan)
- [11. Pengujian dan Validasi](#11-pengujian-dan-validasi)
- [12. Roadmap](#12-roadmap)
- [13. Batasan Sistem dan Keamanan](#13-batasan-sistem-dan-keamanan)
- [14. Pengembangan Selanjutnya](#14-pengembangan-selanjutnya)
- [15. Lisensi dan Apresiasi](#15-lisensi-dan-apresiasi)

---

## 1. Ringkasan Proyek

QuantForge adalah platform riset data pasar kuantitatif yang dirancang untuk menguji, mengukur, memvalidasi, dan mereproduksi keberadaan keunggulan statistik (*statistical edge*) pada data pasar aset kripto secara ilmiah dan bebas kebocoran data (*zero-leakage*). Proyek ini memperlakukan setiap gagasan strategi pasar bukan sebagai klaim profitabilitas, melainkan sebagai hipotesis ilmiah yang harus diuji terhadap pembanding dasar (*baseline*) pada data di luar sampel (*out-of-sample*).

Secara arsitektural, QuantForge menerapkan lima prinsip permanen lintas seluruh fase pengembangan:

1. **Local-first:** Seluruh logika inti aplikasi dan komputasi utama berjalan langsung pada mesin lokal peneliti.
2. **Local AI/ML:** Lapisan System 1 (mesin pola simbolik deterministik) dan System 2 (filter *meta-labeling* statistik/pembelajaran mesin) beroperasi sepenuhnya secara lokal menggunakan implementasi matematis internal tanpa bergantung pada API kecerdasan buatan pihak ketiga.
3. **Offline-capable:** Proses pelatihan model, inferensi, *backtesting*, dan simulasi *paper execution* menggunakan data lokal dirancang untuk dapat berjalan tanpa koneksi internet, dengan pengujian penerimaan *offline* terotomasi sebagai kriteria verifikasi wajib pada Fase 6.
4. **External data is optional:** Koneksi jaringan eksternal bersifat opsional dan hanya relevan apabila peneliti memilih mengambil data pasar publik terbaru melalui adaptor penyedia eksternal.
5. **No vendor lock-in:** Platform tidak memiliki ketergantungan pada OpenRouter, OpenAI API, Gemini API, Claude API, maupun layanan inferensi ML/LLM terkelola lainnya.

QuantForge memisahkan secara tegas antara **riset kuantitatif** dan **eksekusi finansial nyata**. Seluruh keluaran model, catatan sinyal penelitian, serta simulasi posisi kertas merupakan artefak eksperimen yang tidak pernah terhubung ke titik akhir eksekusi pesanan bursa (*live order-execution endpoints*).

---

## 2. Latar Belakang dan Rasionalisasi

Penelitian sistem perdagangan algoritmik kerap mengalami kegagalan metodologis ketika eksperimen digabungkan dalam satu skrip monolitik tanpa disiplin batas waktu, pemisahan data, dan rekam jejak asal-usul data (*data lineage*). Masalah umum seperti *look-ahead bias* (penggunaan informasi masa depan pada titik keputusan masa lalu), kontaminasi antara data latih dan data uji (*train/test contamination*), serta ketidakmampuan mereproduksi ulang hasil simulasi sering menghasilkan metrik historis yang tampak baik secara semu tetapi gagal saat diuji ulang.

QuantForge dibangun untuk mengatasi kelemahan struktural tersebut melalui pemisahan tanggung jawab ke dalam lapisan-lapisan modular yang terisolasi dan dapat diaudit secara independen:

- **Pemrosesan Data Pasar (`market-data`):** Menormalisasi berbagai sumber data (generator sintetis deterministik maupun berkas historis CSV) ke dalam skema kejadian kanonis dengan vektor stempel waktu mikrodetik (`event_time <= receive_time <= process_time`), sehingga logika riset tidak terikat pada satu bursa tertentu.
- **Pengelolaan Status Pasar (`market-state`):** Memelihara agregasi transaksi menjadi *candle* secara deterministik dengan aritmetika desimal sadar skala (*scale-aware decimal*), penyangga melingkar (*circular buffer*), mekanisme deduplikasi, serta kemampuan *snapshot* dan *replay*.
- **Rekayasa Fitur (`feature-engine`):** Menghitung fitur OHLCV dan fitur berbasis transaksi dengan normalisasi *z-score* yang hanya menggunakan jendela data masa lalu (*past-only*), dilengkapi pemisahan kronologis dengan *purging* dan *embargo* untuk mencegah kebocoran horizon target.
- **Analisis Pola Deterministik / System 1 (`pattern-engine`):** Melakukan simbolisasi pergerakan pasar ke alfabet terner (`U`, `D`, `N`) berdasarkan ambang volatilitas masa lalu dan mencocokkan pola simbolik menggunakan algoritma Knuth-Morris-Pratt (KMP). System 1 murni deterministik tanpa probabilitas maupun inferensi ML.
- **Evaluasi Statistik / System 2 (`statistical-engine`):** Menerima kandidat dari System 1 dan mengevaluasinya melalui model *Logistic Regression* (probabilitas *meta-label*) serta *Ridge Regression* (estimasi *return* kontinu terarah) menggunakan *purged walk-forward validation* untuk menilai apakah informasi tambahan bernilai secara statistik setelah mempertimbangkan estimasi friksi biaya.
- **Konstruksi Sinyal dan Simulasi Eksekusi Kertas (`signal-engine` dan `paper-execution`, Direncanakan pada Fase 6):** Memisahkan proses evaluasi statistik dari konstruksi catatan sinyal penelitian yang tidak dapat diubah (*immutable*), pemodelan latensi, *slippage* terkunci pada waktu keputusan, biaya transaksi, akuntansi *mark-to-market*, dan perhitungan metrik kinerja deterministik.

Pemisahan ini memungkinkan peneliti memverifikasi setiap tambahan kompleksitas secara bertahap, tanpa mengasumsikan bahwa model yang lebih rumit selalu lebih unggul daripada pembanding dasar yang lebih sederhana.

---

## 3. Tujuan dan Ruang Lingkup

### Tujuan Utama

Berdasarkan spesifikasi penelitian dalam `docs/RESEARCH_SPEC.md`, tujuan utama QuantForge adalah menyediakan platform eksperimen yang dapat direproduksi untuk menjawab pertanyaan riset berikut:

> Apakah fitur OHLCV dan data tingkat transaksi (*trade-level*) memberikan informasi prediktif terhadap pergerakan harga jangka pendek, serta apakah pola simbolik dari System 1 dan filter statistik/ML lokal dari System 2 memberikan nilai informasi tambahan dibandingkan pembanding dasar yang lebih sederhana?

### Ruang Lingkup Terkendali

Untuk menjaga validitas ilmiah, eksperimen dasar difokuskan pada lingkungan terkendali:

| Parameter Ruang Lingkup | Ketentuan Eksperimen Awal | Keterangan |
| :--- | :--- | :--- |
| Instrumen utama | `BTC/USDT` | Eksperimen awal satu instrumen (*single-instrument*) yang dapat dikonfigurasi |
| Kerangka waktu utama | `1m` (1 menit) | Asumsi pasar kripto 24/7/365 untuk penurunan faktor tahunan |
| Horizon prediksi (`H`) | `1`, `5`, `15`, `60` *candle* | Dievaluasi sebagai eksperimen terpisah per horizon |
| Mode eksekusi | Simulasi *paper execution* deterministik | Direncanakan pada Fase 6; eksekusi uang nyata berada di luar ruang lingkup |
| Ketergantungan jaringan | Lokal dan *offline-capable* | Data eksternal opsional melalui adaptor terpisah |

---

## 4. Arsitektur Sistem

Arsitektur QuantForge disusun sebagai monorepo TypeScript modular dengan batas ketergantungan searah antar lapisan. Diagram berikut memetakan alur arsitektur yang disetujui sekaligus membedakan secara tegas komponen yang telah terimplementasi pada Fase 1 hingga Fase 5 dari komponen yang masih berstatus direncanakan atau konseptual.

```mermaid
flowchart TD
    subgraph Shared["Paket Inti Bersama [Terimplementasi - Fase 1]"]
        CFG["@quantforge/config (Validasi Lingkungan Zod)"]
        EVS["@quantforge/event-schema (Skema Trade, Candle, Telemetry)"]
        DOM["@quantforge/domain (Antarmuka Provider & Storage)"]
        LOG["@quantforge/logging (Logger Terstruktur)"]
    end

    subgraph Implemented["Pipeline Riset Inti [Terimplementasi - Fase 1 s.d. 5]"]
        MD["Fase 1: @quantforge/market-data\n(MockMarketDataProvider & HistoricalFileMarketDataProvider)"]
        MS["Fase 2: @quantforge/market-state\n(TradeAggregator, MarketStateStore, CircularBuffer)"]
        FE["Fase 3: @quantforge/feature-engine\n(Fitur OHLCV/Trade, Past-Only Normalizer, Purging/Embargo)"]
        PE["Fase 4: @quantforge/pattern-engine\n(System 1 - Simbolisasi U-D-N & KMP Matcher)"]
        SE["Fase 5: @quantforge/statistical-engine\n(System 2 - Logistic Meta-Model, Ridge Return Model, Walk-Forward)"]
    end

    subgraph Planned["Lapisan Sinyal dan Eksekusi Kertas [Direncanakan - Fase 6]"]
        SGE["Fase 6a: @quantforge/signal-engine [Direncanakan]\n(ResearchSignal Immutable, FeatureSnapshotResolver, Manifest Hash)"]
        PEE["Fase 6b: @quantforge/paper-execution [Direncanakan]\n(SimulationClock, Latency/Slippage/Fee, MTM Equity, Metrics)"]
    end

    subgraph Future["Kontrol Risiko dan Observabilitas Lanjutan"]
        PERS["@quantforge/postgres [Terimplementasi - Fase 1]\n(PostgresStorageAdapter, InMemoryStorageAdapter, Migrasi SQL)"]
        RISK["Risk Controls & Observability Dashboard [Konseptual / Belum Diimplementasikan]\n(Tercatat pada docs/ENGINEERING_SPEC.md)"]
    end

    CFG --> MD
    EVS --> MD
    DOM --> MD
    LOG --> MD

    MD --> MS
    MD --> PERS
    MS --> FE
    MS --> PE
    FE --> SE
    PE --> SE

    PE -.-> SGE
    SE -.-> SGE
    MS -.-> SGE
    SGE -.-> PEE
    MS -.-> PEE
    SGE -.-> RISK
    PEE -.-> RISK
    PEE -.-> PERS
```

### Klasifikasi Bukti Komponen Arsitektur

| Lapisan Arsitektur | Paket Aktual / Target | Status Bukti | Catatan Verifikasi |
| :--- | :--- | :--- | :--- |
| Market Data | `services/market-data` (`@quantforge/market-data`) | **Terimplementasi** | Generator *mock* deterministik (`RandomWalkGenerator`, `MockMarketDataProvider`) dan parser CSV lokal (`CsvParser`, `HistoricalFileMarketDataProvider`) tersedia dan teruji. |
| Market State | `services/market-state` (`@quantforge/market-state`) | **Terimplementasi** | Agregasi transaksi, desimal sadar skala, deduplikasi, *snapshot/restore*, dan isolasi multi-partisi tersedia dan teruji. |
| Feature Engine | `services/feature-engine` (`@quantforge/feature-engine`) | **Terimplementasi** | Ekstraktor OHLCV/transaksi, normalisasi *past-only z-score*, pelabelan target, *purging/embargo*, dan serialisasi dataset tersedia dan teruji. |
| System 1: Pattern Engine | `services/pattern-engine` (`@quantforge/pattern-engine`) | **Terimplementasi** | `PastOnlySymbolizer`, `KMPMatcher`, `PatternLibrary`, dan `PatternEngine` tersedia dan teruji, termasuk audit batas dan *zero-leakage*. |
| System 2: Statistical Engine | `services/statistical-engine` (`@quantforge/statistical-engine`) | **Terimplementasi** | `LogisticMetaModel`, `RidgeReturnModel`, `PurgedWalkForward`, `ModelEvaluator`, `ResearchCostModel`, dan `ModelLineage` (SHA-256) tersedia secara lokal dan teruji. |
| Persistence (Fase 1) | `infra/postgres` (`@quantforge/postgres`) | **Terimplementasi (Sebagian untuk Persistensi Penuh)** | Migrasi skema data pasar awal (`001_initial_market_data.sql`), `PostgresStorageAdapter`, dan `InMemoryStorageAdapter` tersedia; tabel persistensi sinyal dan posisi kertas Fase 6 belum dibuat. |
| Signal Engine | `services/signal-engine` (`@quantforge/signal-engine`) | **Direncanakan** | Kontrak diselesaikan pada dokumen rencana Fase 6 v2.14 / v3.2; belum ada kode sumber di repository. |
| Paper Execution | `services/paper-execution` (`@quantforge/paper-execution`) | **Direncanakan** | Kontrak diselesaikan pada dokumen rencana Fase 6 v2.14 / v3.2; belum ada kode sumber di repository. |
| Risk Controls & Observability | `services/risk-engine`, `apps/dashboard` (dalam `docs/ENGINEERING_SPEC.md`) | **Direncanakan / Konseptual** | Tercatat pada spesifikasi rekayasa tingkat tinggi; di luar ruang lingkup dasar Fase 1 hingga Fase 6 saat ini. |

---

## 5. Tahapan Pengembangan

Pengembangan QuantForge mengikuti disiplin gerbang antar fase (*phase gate discipline*), di mana setiap fase harus memenuhi audit kontrak, kompilasi bebas galat, dan lulus pengujian regresi kumulatif sebelum fase berikutnya diotorisasi.

| Fase | Nama Fase | Tujuan Utama | Tanggung Jawab Utama | Komponen Penting | Status Implementasi Aktual |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | Market Data Foundation | Menyediakan fondasi data pasar kanonis, validasi skema, dan adaptor penyimpanan lokal maupun PostgreSQL | Normalisasi kejadian *trade* dan *candle*, validasi vektor stempel waktu, penyedia data *mock* dan berkas CSV, serta penyimpanan idempoten | `packages/event-schema`, `packages/domain`, `packages/config`, `packages/logging`, `services/market-data`, `infra/postgres` | **Terimplementasi** (7 berkas uji, 24 pengujian lulus) |
| **Fase 2** | Market State & Realtime Aggregation | Memelihara status pasar dalam memori secara deterministik dari aliran transaksi maupun *candle* langsung | Agregasi *bucket* waktu, pengurutan kejadian dan *tie-breaking*, aritmetika desimal presisi, deduplikasi, serta *snapshot/restore* | `TradeAggregator`, `BucketCalculator`, `ScaleAwareDecimal`, `CircularBuffer`, `TimeframeCandleState`, `MarketStateStore` | **Terimplementasi** (11 berkas uji, 55 pengujian fase / 79 kumulatif lulus) |
| **Fase 3** | Feature Engineering & Dataset Generation | Menghasilkan fitur pasar bebas *look-ahead* dan dataset terstruktur dengan perlindungan *purging* dan *embargo* | Ekstraksi fitur OHLCV dan transaksi, normalisasi *z-score* masa lalu murni, pembentukan label target, pemisahan kronologis, dan serialisasi dataset | `OHLCVFeatureExtractor`, `TradeFeatureExtractor`, `PastOnlyZScoreNormalizer`, `TargetLabelBuilder`, `PurgingEmbargoSplitter`, `DatasetSerializer` | **Terimplementasi** (7 berkas uji, 29 pengujian fase / 108 kumulatif lulus) |
| **Fase 4** | System 1: Deterministic Pattern Engine (U-D-N / KMP) | Mendeteksi kandidat pola pasar simbolik secara murni deterministik tanpa model ML | Simbolisasi bar berbasis volatilitas masa lalu (`U`/`D`/`N`), pencocokan pola eksak berbasis KMP, dan pelacakan `source_event_ids` | `PastOnlySymbolizer`, `KMPMatcher`, `PatternLibrary`, `PatternEngine` | **Terimplementasi** (5 berkas uji, 58 pengujian fase / 166 kumulatif lulus) |
| **Fase 5** | System 2: Statistical / ML Meta-Label Filter | Menyaring kandidat System 1 menggunakan model statistik/ML lokal dengan validasi *walk-forward* | Pembentukan kandidat terarah, fitur *meta-label*, model `LogisticMetaModel` dan `RidgeReturnModel`, pemodelan biaya riset, evaluasi metrik, dan identitas model SHA-256 | `MetaLabelCandidateBuilder`, `MetaFeatureBuilder`, `MetaLabelBuilder`, `ResearchCostModel`, `LogisticMetaModel`, `RidgeReturnModel`, `PurgedWalkForward`, `ModelEvaluator`, `ModelLineage` | **Terimplementasi** (9 berkas uji, 48 pengujian fase / 214 kumulatif lulus) |
| **Fase 6** | Research Signal & Deterministic Paper Execution | Mengonstruksi sinyal riset *immutable* dan menjalankan simulasi eksekusi kertas deterministik dengan uji *offline* | Pembangunan `ResearchSignal`, *canonical manifest hashing*, jam simulasi deterministik, model latensi/slippage/biaya, siklus hidup posisi kertas, ekuitas MTM, metrik kinerja, dan uji *air-gap offline* | Direncanakan: `services/signal-engine`, `services/paper-execution`, `tests/phase6/*` | **Direncanakan** (Kontrak v2.14 / Rencana v3.2 selesai; implementasi kode belum dimulai) |

---

## 6. Metodologi Riset Kuantitatif

Metodologi riset QuantForge dirancang untuk meminimalkan bias eksperimental dan memastikan setiap hasil dapat diaudit ulang secara independen. Alur validasi ilmiah dari data mentah hingga evaluasi eksperimen digambarkan sebagai berikut:

```mermaid
flowchart LR
    D["Data Pasar Kanonis\n(Timestamp Vector Valid)"] --> F["Ekstraksi Fitur & Normalisasi\n(Past-Only Window s <= t-1)"]
    F --> S1["System 1: Simbolisasi U-D-N\n& Pencocokan Pola KMP"]
    S1 --> L["Pembentukan Label Target\n(Offset i + H & Biaya Friksi)"]
    L --> W["Pemisahan Kronologis\n(Purging & Embargo Walk-Forward)"]
    W --> S2["System 2: Pelatihan & Inferensi Lokal\n(Logistic Meta-Model & Ridge Return)"]
    S2 --> EV["Evaluasi Out-of-Sample\n& Perbandingan Baseline"]
    EV -.-> P6["Simulasi Paper Execution Deterministik\n(Direncanakan - Fase 6)"]
```

### Prinsip Metodologis Utama

| Prinsip Metodologis | Penjelasan Teknis | Status Implementasi Saat Ini |
| :--- | :--- | :--- |
| **Data Lineage** | Setiap kejadian pasar, token simbol, pencocokan pola, fitur, kandidat, dan artefak model mempertahankan identitas deterministik (`event_id`, `match_id`, `candidate_id`, `model_id`) serta rujukan `source_event_ids`. | **Terimplementasi** (Fase 1-5); ekstensi ke `signal_id`, `signal_manifest_hash`, dan `PaperPosition` **Direncanakan** (Fase 6). |
| **Pemisahan Kronologis (Train / Validation / Test)** | Pengacakan acak (*random shuffling*) dilarang untuk data deret waktu. Pemisahan dilakukan secara kronologis agar data masa depan tidak pernah memasuki pelatihan. | **Terimplementasi** (`PurgingEmbargoSplitter` di Fase 3 dan `PurgedWalkForward` di Fase 5). |
| **Purging dan Embargo** | Sampel pelatihan yang interval targetnya (`t + H`) tumpang tindih dengan jendela evaluasi dikeluarkan (*purging*), ditambah jeda *embargo* pasca-validasi untuk menekan kebocoran autokorelasi. | **Terimplementasi** (Fase 3 dan Fase 5, terverifikasi melalui pengujian khusus `purging-embargo.test.ts` dan `purged-walk-forward.test.ts`). |
| **Pencegahan Look-Ahead Bias** | Volatilitas ambang simbolisasi, statistik normalisasi *z-score*, serta fitur pasar hanya dihitung dari observasi masa lalu ketat (`s <= t - 1`). | **Terimplementasi** dan diuji dengan mutasi data masa depan pada `zero-leakage-audit.test.ts` (Fase 3, 4, dan 5). |
| **Versioning Fitur dan Model** | Konfigurasi fitur, dataset, pustaka pola, dan model statistik menghasilkan identitas hash SHA-256 deterministik (`dataset_identity`, `config_hash`, `model_id`) tanpa memasukkan stempel waktu *wall-clock* ke dalam payload hash. | **Terimplementasi** (`DatasetSerializer`, `PatternLibrary`, `ModelLineage`). |
| **Reproduksibilitas Eksperimen** | Generator data sintetis dan solver model menggunakan *seed* eksplisit sehingga eksekusi ulang dengan masukan identik menghasilkan keluaran identik. | **Terimplementasi** (Fase 1-5); reproduksibilitas penuh *simulation replay* **Direncanakan** (Fase 6). |
| **Perbandingan Baseline Bertahap** | Spesifikasi riset menetapkan uji inkremental: `OHLCV` -> `OHLCV + Trade Features` -> `+ System 1` -> `+ System 2`, untuk memastikan setiap lapisan memberikan kontribusi terukur terhadap hipotesis nol (`H0`). | **Sebagian Terimplementasi** (komponen evaluator dan pipeline statistik tersedia pada Fase 5; laporan eksperimen komparatif skala penuh di atas dataset historis nyata belum diterbitkan). |

---

## 7. Teknologi yang Digunakan

Tabel berikut hanya mencantumkan teknologi yang **terverifikasi secara langsung** pada berkas manifest (`package.json`, `packages/*/package.json`, `services/*/package.json`, `infra/postgres/package.json`) dan kode sumber repository saat ini.

| Kategori | Teknologi | Versi Terverifikasi | Peran dalam Repository | Status Bukti |
| :--- | :--- | :--- | :--- | :--- |
| Bahasa Pemrograman | TypeScript | `^5.7.2` | Bahasa utama seluruh paket dan layanan (`strict: true`, target `ES2022`, `moduleResolution: NodeNext`) | **Terimplementasi** |
| Runtime | Node.js (ESM) | Kontrak LTS `>= 20.x` (terverifikasi lokal `v25.1.0`, `@types/node ^22.10.2`) | Eksekusi modul ESM (`"type": "module"`), kriptografi SHA-256 (`node:crypto`), dan akses berkas lokal (`node:fs`) | **Terimplementasi** |
| Sistem Build & Monorepo | TypeScript Project References (`tsc -b`) dan npm Workspaces | Bawaan TypeScript `5.7.2` dan npm | Kompilasi komposit bertahap lintas `packages/*`, `services/*`, dan `infra/*` | **Terimplementasi** |
| Kerangka Pengujian | Vitest | `^2.1.8` (runtime `v2.1.9`) | Menjalankan pengujian unit, integrasi, audit batas, dan audit *zero-leakage* | **Terimplementasi** |
| Validasi Skema & Konfigurasi | Zod | `^3.24.1` | Validasi variabel lingkungan (`@quantforge/config`) dan validasi skema kejadian pasar (`@quantforge/event-schema`) | **Terimplementasi** |
| Penyimpanan Data | PostgreSQL (`pg`) dan Adaptor Memori | `pg ^8.13.1`, `@types/pg ^8.11.10` | Persistensi data pasar via `PostgresStorageAdapter` + migrasi SQL, serta `InMemoryStorageAdapter` untuk operasi tanpa basis data | **Terimplementasi** |
| Komponen Statistik & ML | Implementasi Internal TypeScript Murni | Internal (`@quantforge/statistical-engine`) | `LogisticMetaModel`, `RidgeReturnModel`, `PurgedWalkForward`, dan `ModelEvaluator` lokal tanpa pustaka ML eksternal maupun API AI | **Terimplementasi** |
| Pemrosesan Data Pasar | Implementasi Internal TypeScript Murni | Internal (`@quantforge/market-data`, `@quantforge/market-state`, `@quantforge/feature-engine`) | Parser CSV, generator *random walk* deterministik, agregator transaksi, dan kalkulator fitur | **Terimplementasi** |

### Catatan Keterbukaan Mengenai Perbedaan Spesifikasi dan Implementasi Aktual

Dokumen perancangan awal `docs/ENGINEERING_SPEC.md` mencantumkan teknologi opsional atau rencana jangka panjang seperti Python (pandas, NumPy, scikit-learn, PyTorch), Fastify, Redis, Docker, serta antarmuka *dashboard*. Pada kondisi repository aktual saat ini (Fase 1 hingga Fase 5), teknologi-teknologi tersebut **belum digunakan atau belum diimplementasikan**; seluruh lapisan data, fitur, System 1, dan System 2 diimplementasikan secara terpadu dalam TypeScript / Node.js ESM lokal. Selain itu, skrip `lint` pada `package.json` merujuk pada `eslint`, tetapi `eslint` belum terpasang pada daftar `devDependencies`.

---

## 8. Struktur Repository

Struktur berikut mencerminkan direktori dan berkas aktual yang terverifikasi di dalam workspace (tidak menampilkan artefak terkompilasi `dist/`, `*.tsbuildinfo`, maupun `node_modules/`):

```text
QuantForge/
|-- .agents/
|   `-- skills/
|       `-- quantforge-master-spec/
|           |-- SKILL.md
|           `-- references/
|               `-- master_spec.md
|-- docs/
|   |-- ENGINEERING_SPEC.md
|   |-- FINAL_RESEARCH_AUDIT.md
|   |-- PHASE_1_IMPLEMENTATION_NOTE.md
|   |-- PHASE_1_PROPOSAL.md
|   |-- PROJECT_PLAN.md
|   |-- RESEARCH_DECISIONS.md
|   |-- RESEARCH_SPEC.md
|   `-- SPEC_REVIEW.md
|-- infra/
|   `-- postgres/
|       |-- migrations/
|       |   `-- 001_initial_market_data.sql
|       `-- src/
|           |-- InMemoryStorageAdapter.ts
|           |-- PostgresStorageAdapter.ts
|           `-- index.ts
|-- packages/
|   |-- config/                     # Validasi konfigurasi lingkungan berbasis Zod
|   |-- domain/                     # Antarmuka provider, storage, dan tipe domain inti
|   |-- event-schema/               # Skema kejadian kanonis (trade, candle, telemetry, validator)
|   `-- logging/                    # Utilitas pencatatan terstruktur
|-- services/
|   |-- market-data/                # Fase 1: MockMarketDataProvider, RandomWalkGenerator, CsvParser, HistoricalFileProvider
|   |-- market-state/               # Fase 2: TradeAggregator, MarketStateStore, CircularBuffer, ScaleAwareDecimal
|   |-- feature-engine/             # Fase 3: Ekstraktor fitur OHLCV/Trade, normalizer past-only, purging/embargo
|   |-- pattern-engine/             # Fase 4: System 1 (PastOnlySymbolizer, KMPMatcher, PatternLibrary, PatternEngine)
|   `-- statistical-engine/         # Fase 5: System 2 (LogisticMetaModel, RidgeReturnModel, PurgedWalkForward, ModelLineage)
|-- tests/
|   |-- phase1/                     # 7 berkas uji (skema, parser CSV, mock provider, storage, migrasi, logging, timestamp)
|   |-- phase2/                     # 11 berkas uji (agregasi, desimal, deduplikasi, replay, urutan kejadian, snapshot)
|   |-- phase3/                     # 7 berkas uji (fitur OHLCV/trade, normalizer, label, purging/embargo, zero-leakage)
|   |-- phase4/                     # 5 berkas uji (simbolizer, KMP, lineage, zero-leakage, boundary audit)
|   `-- phase5/                     # 9 berkas uji (kandidat, fitur, label, logistic, ridge, walk-forward, zero-leakage, boundary)
|-- .env.example
|-- .gitignore
|-- AGENTS.md
|-- ANTIGRAVITY_MASTER_PROMPT.md
|-- README.md
|-- package.json
|-- package-lock.json
`-- tsconfig.json
```

### Penjelasan Berkas Konfigurasi dan Tata Kelola Utama

| Berkas / Direktori | Fungsi |
| :--- | :--- |
| `package.json` & `package-lock.json` | Mendefinisikan npm workspaces (`packages/*`, `services/*`, `infra/*`), dependensi pengembangan, serta skrip build dan pengujian. |
| `tsconfig.json` | Konfigurasi kompilasi komposit TypeScript (`strict`, `ES2022`, `NodeNext`) beserta daftar `references` antar paket Fase 1 hingga Fase 5. |
| `.env.example` | Contoh konfigurasi lokal tanpa rahasia (*zero secrets*) untuk pengaturan instrumen, *timeframe*, parameter *mock*, dan `DATABASE_URL` opsional. |
| `AGENTS.md` | Aturan tata kelola rekayasa permanen, prinsip *local-first*/*offline-capable*, batas keamanan, serta disiplin gerbang fase. |
| `docs/` | Dokumen spesifikasi riset (`RESEARCH_SPEC.md`), spesifikasi rekayasa (`ENGINEERING_SPEC.md`), keputusan riset, dan catatan audit. |

---

## 9. Instalasi dan Konfigurasi

### Prasyarat

- **Node.js** versi LTS `>= 20.x` (terverifikasi berjalan pada Node.js `v25.1.0`).
- **npm** (mendukung *workspaces*).
- **PostgreSQL** *(opsional)*: Hanya diperlukan apabila menggunakan `PostgresStorageAdapter` secara langsung. Seluruh rangkaian pengujian dan pemrosesan lokal dapat berjalan tanpa server PostgreSQL melalui `InMemoryStorageAdapter`.

### Langkah Instalasi

1. Kloning repository ke mesin lokal dan masuk ke direktori proyek:

```bash
git clone https://github.com/RyukaAngga/quantforge.git
cd quantforge
```

2. Pasang dependensi workspace menggunakan lockfile yang tersedia:

```bash
npm install
```

3. Salin templat konfigurasi lingkungan apabila diperlukan penyesuaian lokal:

```bash
cp .env.example .env
```

Pada PowerShell (Windows):

```powershell
Copy-Item .env.example .env
```

### Variabel Konfigurasi (`.env.example`)

| Variabel | Nilai Default pada `.env.example` | Deskripsi |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Mode lingkungan eksekusi lokal. |
| `LOG_LEVEL` | `info` | Tingkat keluaran log terstruktur. |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/quantforge_dev` | Koneksi PostgreSQL lokal opsional (pengujian menggunakan `InMemoryStorageAdapter` jika basis data tidak tersedia). |
| `DEFAULT_INSTRUMENT` | `BTC/USDT` | Pasangan instrumen riset bawaan. |
| `DEFAULT_TIMEFRAME` | `1m` | Kerangka waktu *candle* bawaan. |
| `MOCK_RANDOM_SEED` | `42` | *Seed* deterministik untuk `MockMarketDataProvider`. |
| `MOCK_BASE_PRICE` | `50000.00` | Harga awal simulasi *random walk*. |
| `MOCK_ANNUAL_VOLATILITY` | `0.60` | Parameter volatilitas tahunan untuk generator data sintetis. |

Tidak diperlukan kunci API bursa, kredensial perdagangan, maupun kunci API layanan AI eksternal untuk memasang, membangun, atau menguji proyek ini.

---

## 10. Penggunaan

Saat ini QuantForge menyediakan pustaka dan layanan terkompilasi untuk **Fase 1 hingga Fase 5** yang digunakan secara terprogram (*programmatic TypeScript/ESM packages*) dan melalui skrip build serta pengujian monorepo. Aplikasi antarmuka web (*dashboard*), layanan API HTTP, dan modul Fase 6 (`@quantforge/signal-engine`, `@quantforge/paper-execution`) **belum tersedia** dan masih berstatus direncanakan.

### Kompilasi dan Pemeriksaan Tipe

```bash
# Membangun seluruh paket Fase 1 hingga Fase 5 secara komposit
npm run build

# Menjalankan pemeriksaan tipe TypeScript
npm run typecheck

# Membersihkan hasil kompilasi komposit
npm run clean
```

### Operasi Offline dengan Data Lokal

Seluruh komponen Fase 1 hingga Fase 5 dapat dijalankan secara lokal tanpa koneksi internet menggunakan:

1. **Data Sintetis Deterministik:** `MockMarketDataProvider` dan `RandomWalkGenerator` dari `@quantforge/market-data` dengan *seed* tetap.
2. **Data Historis Lokal (CSV):** `HistoricalFileMarketDataProvider` dan `CsvParser` dari `@quantforge/market-data` untuk membaca berkas *trade* atau *candle* langsung dari sistem berkas lokal.
3. **Alur Riset Lengkap Lokal:** Data pasar yang dihasilkan dapat dialirkan secara berurutan melalui `MarketStateStore` (`@quantforge/market-state`), `FeatureEngine` (`@quantforge/feature-engine`), `PatternEngine` (`@quantforge/pattern-engine`), dan `StatisticalEngine` (`@quantforge/statistical-engine`) sepenuhnya di memori lokal tanpa panggilan jaringan.

---

## 11. Pengujian dan Validasi

### Perintah Terverifikasi

| Perintah | Definisi pada `package.json` | Status Verifikasi |
| :--- | :--- | :--- |
| `npm run build` | `tsc -b packages/event-schema ... infra/postgres` | Tersedia pada `package.json` |
| `npm run typecheck` | `tsc -b packages/event-schema ... infra/postgres` | **Diverifikasi independen** (keluar dengan kode `0`, `0` galat TypeScript) |
| `npm run clean` | `tsc -b --clean packages/event-schema ... infra/postgres` | Tersedia pada `package.json` |
| `npm test` | `vitest run` | **Diverifikasi independen** (`39/39` berkas uji, `214/214` pengujian lulus) |
| `npm run test:watch` | `vitest` | Tersedia untuk mode pengembangan interaktif |
| `npm run lint` | `eslint "{packages,services,infra,tests}/**/*.ts"` | **Belum dapat dijalankan** (`eslint` belum terpasang di `devDependencies`) |

### Organisasi Pengujian Aktual (`tests/`)

| Direktori Uji | Jumlah Berkas | Jumlah Kasus Uji (Diverifikasi Independen) | Cakupan Verifikasi Utama |
| :--- | :---: | :---: | :--- |
| `tests/phase1/` | 7 | 24 | Validasi skema kejadian, vektor stempel waktu, parser CSV, determinisme & skala *mock provider*, idempotensi penyimpanan, migrasi SQL, keamanan logging |
| `tests/phase2/` | 11 | 55 | Agregasi *trade*, aritmetika desimal sadar skala, *circular buffer*, deduplikasi, pengurutan kejadian, *direct candle mode*, isolasi multi-partisi, *snapshot/restore*, *replay* deterministik, verifikasi adversarial |
| `tests/phase3/` | 7 | 29 | Fitur OHLCV, fitur transaksi, normalizer *past-only z-score*, pembuat label target, *purging* dan *embargo*, serialisasi dataset, audit *zero-leakage* |
| `tests/phase4/` | 5 | 58 | Simbolisasi U-D-N *past-only*, pencocokan KMP, *lineage* pencocokan pola, audit *zero-leakage*, audit batas paket (*boundary audit*) |
| `tests/phase5/` | 9 | 48 | Pembentukan kandidat, fitur meta, label meta, `LogisticMetaModel`, `RidgeReturnModel`, *purged walk-forward*, pipeline evaluasi, audit *zero-leakage*, audit batas paket |
| **Total Kumulatif** | **39** | **214** | **Seluruh 39 berkas uji dan 214 pengujian lulus saat dijalankan melalui `npm test`** |

### Status Verifikasi Regresi dan Pengujian Penerimaan Offline

- **Hasil Regresi Terverifikasi Independen:** Dalam verifikasi langsung sebelum penyusunan dokumentasi ini, `npm run typecheck` menghasilkan `0` galat kompilasi dan `npm test` (Vitest `v2.1.9`) mencatat **39 berkas lulus (39)** dan **214 pengujian lulus (214)**, selaras dengan catatan penutupan Fase 1 hingga Fase 5.
- **Pengujian Penerimaan Offline (`offline-acceptance.test.ts`):** Rancangan uji penerimaan *offline* terisolasi (*child-process air-gap harness* yang memblokir `fetch`, `WebSocket`, `http`, `https`, `net`, `tls`, `dns`, dan `dgram` lengkap dengan kontrol negatif serta pipeline lokal Fase 1 hingga Fase 6) telah dispesifikasikan pada kontrak Fase 6 v2.14 (P6-R68) dan rencana v3.2, namun **belum diimplementasikan** karena implementasi Fase 6 belum dimulai.

---

## 12. Roadmap

| Fase | Ruang Lingkup | Status |
| :---: | :--- | :--- |
| [x] | **Fase 1 - Market Data Foundation:** Skema kejadian kanonis, adaptor *mock* & CSV lokal, adaptor PostgreSQL & *in-memory* | Terimplementasi dan terverifikasi (24 pengujian) |
| [x] | **Fase 2 - Market State & Realtime Aggregation:** Agregasi deterministik, aritmetika desimal, deduplikasi, *snapshot/restore*, *replay* | Terimplementasi dan terverifikasi (55 pengujian fase; 79 kumulatif) |
| [x] | **Fase 3 - Feature Engineering & Dataset Generation:** Fitur OHLCV & transaksi, normalisasi *past-only*, *purging/embargo*, serialisasi dataset | Terimplementasi dan terverifikasi (29 pengujian fase; 108 kumulatif) |
| [x] | **Fase 4 - System 1 (Deterministic Pattern Engine):** Simbolisasi U-D-N *past-only*, pencocokan KMP, *lineage* deterministik | Terimplementasi dan terverifikasi (58 pengujian fase; 166 kumulatif) |
| [x] | **Fase 5 - System 2 (Statistical / ML Meta-Label Filter):** Model lokal Logistic & Ridge, biaya riset, *purged walk-forward*, `ModelLineage` SHA-256 | Terimplementasi dan terverifikasi (48 pengujian fase; 214 kumulatif) |
| [ ] | **Fase 6 - Signal Engine & Deterministic Paper Execution:** `@quantforge/signal-engine`, `@quantforge/paper-execution`, metrik kinerja, uji penerimaan *offline air-gap* | Direncanakan (Kontrak v2.14 / Plan v3.2 siap; menunggu otorisasi implementasi) |

---

## 13. Batasan Sistem dan Keamanan

QuantForge menerapkan batas operasional dan keamanan yang tidak dapat dinegosiasikan:

- **Tidak ada perdagangan langsung (*no live trading*):** Sistem dilarang menempatkan pesanan dengan uang nyata atau terhubung ke titik akhir eksekusi bursa.
- **Tidak ada API eksekusi bursa maupun manajemen dompet:** Tidak ada integrasi kunci privat (*private keys*), dompet kripto, kredensial perdagangan bursa, maupun mekanisme pemintasan otentikasi.
- **Tidak ada ketergantungan API AI eksternal:** System 1 dan System 2 berjalan sepenuhnya secara lokal; platform tidak bergantung pada OpenRouter, OpenAI API, Gemini API, atau Claude API.
- **Tidak ada jaminan keuntungan finansial:** Keluaran *backtest*, *historical replay*, dan *paper execution* merupakan hasil simulasi eksperimental di bawah asumsi tertentu dan bukan bukti maupun jaminan kinerja perdagangan nyata di masa depan.
- **Kepatuhan lisensi data pasar publik:** Apabila peneliti mengintegrasikan data pasar publik dari penyedia eksternal, penggunaan data tersebut sepenuhnya tunduk pada ketentuan layanan dan lisensi penyedia data yang bersangkutan.

---

## 14. Pengembangan Selanjutnya

Pengembangan lanjutan berikut didasarkan pada dokumen spesifikasi yang telah disetujui dan **belum diimplementasikan** pada kode sumber saat ini:

1. **Implementasi Fase 6 (Direncanakan - Kontrak v2.14 / Rencana v3.2):**
   - Paket `@quantforge/signal-engine` untuk konstruksi `ResearchSignal` *deep-frozen*, validasi numerik dan kesegaran *feature snapshot*, serta *canonical manifest hashing*.
   - Paket `@quantforge/paper-execution` untuk jam simulasi deterministik, urutan kejadian dan *same-bar fill sequencing*, model latensi (`ZERO_LATENCY`, `FIXED_LATENCY`, `UNIFORM_JITTER`), *slippage* terkunci pada *candle* keputusan, akuntansi *mark-to-market*, dan metrik kinerja (Sharpe, Sortino, Net-PnL Profit Factor, Maximum Drawdown).
   - Rangkaian uji penerimaan *offline* terotomasi (`tests/phase6/offline-acceptance.test.ts`) dengan mekanisme isolasi proses anak dan kontrol negatif jaringan.
2. **Komponen Lanjutan pada `docs/ENGINEERING_SPEC.md` (Konseptual / Fase Berikutnya):**
   - Lapisan kontrol risiko (*risk-engine*) khusus simulasi kertas.
   - Layanan *replay* historis terpadu, API lokal, serta *dashboard* observabilitas untuk memantau status pasar, deteksi pola, prediksi model, posisi kertas, dan latensi sistem.
   - Perluasan eksperimen ke beberapa instrumen (*multi-instrument*) dan beberapa kerangka waktu (*multi-timeframe*) setelah pipeline eksperimen tunggal terbukti stabil.

---

## 15. Lisensi dan Apresiasi

### Status Lisensi

Berdasarkan inspeksi langsung terhadap seluruh direktori root repository, **belum terdapat berkas `LICENSE`** dan belum ada deklarasi lisensi *open-source* pada `package.json` (`"private": true`). Oleh karena itu, status lisensi distribusi repository ini belum ditetapkan secara eksplisit. Penambahan berkas `LICENSE` dapat dilakukan oleh pemilik repository sebelum publikasi atau distribusi lebih lanjut.

### Rujukan Dokumen Internal

Penyusunan dokumentasi ini merujuk secara langsung pada dokumen tata kelola dan spesifikasi teknis internal repository:

- `AGENTS.md` - Aturan rekayasa inti dan konstitusi arsitektur *local-first*/*offline-capable*.
- `docs/RESEARCH_SPEC.md` - Spesifikasi metodologi riset kuantitatif, formulasi target, dan aturan anti-kebocoran.
- `docs/ENGINEERING_SPEC.md` - Spesifikasi arsitektur rekayasa dan batas keamanan eksekusi.
- `.agents/skills/quantforge-master-spec/SKILL.md` - Ringkasan spesifikasi utama dan peta fase otoritatif QuantForge.
