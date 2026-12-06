# QuantForge

**Laboratorium Riset Data Pasar Kuantitatif dan Simulasi Paper Execution Deterministik (Local-First & Offline-Capable)**

![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square)
![Node.js ESM](https://img.shields.io/badge/Runtime-Node.js_ESM-339933?style=flat-square)
![Vitest 2.1](https://img.shields.io/badge/Tests-214_Passing-6E9F18?style=flat-square)
![Storage PostgreSQL and InMemory](https://img.shields.io/badge/Storage-PostgreSQL_%2B_InMemory-4169E1?style=flat-square)
![Zod 3.24](https://img.shields.io/badge/Validation-Zod_3.24-3E67B1?style=flat-square)
![Phase Status](https://img.shields.io/badge/Fase_1--5-Terimplementasi-1F6FEB?style=flat-square)
![Phase 6 Planned](https://img.shields.io/badge/Fase_6-Direncanakan_(v2.14)-6E7781?style=flat-square)
![Local-First Offline](https://img.shields.io/badge/AI%2FML-100%25_Lokal_%26_Offline-0F766E?style=flat-square)

QuantForge adalah platform eksperimen kuantitatif untuk menguji apakah keunggulan statistik (*statistical edge*) pada data pasar kripto (`BTC/USDT`, `1m`) benar-benar ada dan dapat direproduksi di bawah validasi bebas kebocoran data (*zero-leakage*) serta simulasi eksekusi kertas deterministik.

> **Prinsip Arsitektur Permanen:** **Local-first** (seluruh komputasi berjalan lokal) | **Local AI/ML** (System 1 & System 2 tanpa API AI pihak ketiga) | **Offline-capable** (training, inferensi, backtest, dan paper execution berjalan tanpa internet) | **External data optional** (koneksi eksternal hanya opsional untuk mengambil data pasar) | **No vendor lock-in** (nol ketergantungan pada OpenRouter, OpenAI, Gemini, atau Claude API).

---

## Arsitektur Pipeline

```mermaid
flowchart LR
    subgraph P15["Terimplementasi (Fase 1 s.d. 5 - 214 Tests PASS)"]
        direction LR
        MD["1. Market Data\n(Mock & CSV Lokal)"] --> MS["2. Market State\n(TradeAggregator &\nScaleAwareDecimal)"]
        MS --> FE["3. Feature Engine\n(Past-Only Z-Score &\nPurging/Embargo)"]
        MS --> PE["4. System 1: Pattern\n(Simbol U-D-N &\nKMP Matcher)"]
        FE --> SE["5. System 2: Statistical\n(Local Logistic &\nRidge + Walk-Forward)"]
        PE --> SE
    end

    subgraph P6["Direncanakan (Fase 6 - Kontrak v2.14 / Plan v3.2)"]
        direction LR
        SGE["6a. Signal Engine\n(Immutable Signal &\nManifest Hash)"] --> PEE["6b. Paper Execution\n(Latency, Slippage,\nMTM Equity, Metrics)"]
    end

    PERS["Storage: @quantforge/postgres\n(PostgreSQL + InMemory Adapter)"]

    MD --> PERS
    SE -.-> SGE
    PE -.-> SGE
    MS -.-> PEE
```

---

## Formulasi Matematis Inti

### A. Pipeline Riset & Model Lokal (Terimplementasi - Fase 1 s.d. 5)

**1. Invarian Kronologi Kejadian Pasar (`@quantforge/event-schema`):**

$$t_{\text{event}} \le t_{\text{receive}} \le t_{\text{process}}$$

**2. Log-Return & Volatilitas Masa Lalu Murni (`@quantforge/feature-engine`, `@quantforge/pattern-engine`, default $K = 20$):**

$$r_t = \ln\!\left(\frac{P_{\text{close}}[t]}{P_{\text{close}}[t-1]}\right), \qquad \sigma^{\text{past}}_{t,K} = \sqrt{\frac{1}{K-1}\sum_{s=t-K}^{t-1}(r_s - \bar{r})^2}$$

Perhitungan $\sigma^{\text{past}}_{t,K}$ hanya mengakses observasi $s \le t - 1$ (bar $t$ dikecualikan) untuk mencegah *look-ahead bias*.

**3. System 1 - Simbolisasi Terner U-D-N (`PastOnlySymbolizer`, $\tau_t = k \cdot \sigma^{\text{past}}_{t,K}$, default $k = 0.5$):**

$$S_t = \begin{cases} \text{U} & \text{jika } r_t > +\tau_t \\ \text{D} & \text{jika } r_t < -\tau_t \\ \text{N} & \text{jika } |r_t| \le \tau_t \end{cases}$$

Barisan simbol dicocokkan secara eksak dan deterministik dengan Knuth-Morris-Pratt (`KMPMatcher`). Token `null` (*warmup* / input tidak valid) memutus kontinuitas pencocokan.

**4. System 2 - Target Terarah, Meta-Label & Model Lokal (`@quantforge/statistical-engine`):**

Untuk kandidat arah $d \in \{+1\ (\text{LONG}),\, -1\ (\text{SHORT})\}$ pada horizon $H \in \{1, 5, 15, 60\}$ *candle*:

$$R_{\text{gross}}(t, H) = d \cdot \ln\!\left(\frac{P_{\text{close}}[t+H]}{P_{\text{close}}[t]}\right), \qquad R_{\text{net}}(t, H) = R_{\text{gross}}(t, H) - C_{\text{friction}}, \qquad M_t = \mathbb{I}\!\left(R_{\text{net}}(t, H) > 0\right)$$

- **Logistic Meta-Model (`LogisticMetaModel`, L2-regularized):**

$$\hat{p}_{\text{meta}} = \sigma(\mathbf{w}^\top \mathbf{x} + b) = \frac{1}{1 + e^{-(\mathbf{w}^\top \mathbf{x} + b)}} \in [0, 1]$$

- **Ridge Return Model (`RidgeReturnModel`, L2-regularized pada bobot):**

$$\min_{\mathbf{w},\, b} \sum_{n=1}^{N} \left(y_n - \mathbf{w}^\top \mathbf{x}_n - b\right)^2 + \lambda \|\mathbf{w}\|_2^2, \qquad \hat{y} = \mathbf{w}^\top \mathbf{x} + b$$

Identitas artefak model (`model_id`) dihitung dengan `SHA-256` deterministik atas tipe, versi, identitas dataset, versi fitur, arah, horizon, hiperparameter, *seed*, dan jumlah sampel latih (mengecualikan `created_at_us`).

---

### B. Kontrak Sinyal & Eksekusi Kertas (Direncanakan - Fase 6 v2.14, P6-R1 s.d. P6-R68)

> Seluruh formula pada subbagian B adalah **spesifikasi kontrak terkunci Fase 6** dan belum diimplementasikan sebagai kode sumber.

**1. Kronologi Eksekusi Tanpa Look-Ahead & Horizon Candle:**

$$t_{\text{decision}} \le t_{\text{sim-exec}} \le t_{\text{fill}} = t_{\text{open}}[j], \qquad j = \min\left\lbrace\, k > i \;\middle|\; t_{\text{open}}[k] \ge t_{\text{sim-exec}} \,\right\rbrace, \qquad j_{\text{exit}} = j + H$$

**2. Decision-Locked Slippage, Sizing Notional Tetap & Konservasi PnL ($V_{\text{target}} = 10{,}000$ USDT):**

$$C_{\text{slippage}} = \frac{\text{spread-bps}}{20{,}000} + \alpha \cdot \sigma_i \quad (0 \le C_{\text{slippage}} < 1), \qquad Q = \frac{V_{\text{target}}}{P_{\text{fill,entry}}}$$

$$\text{PnL}_{\text{net}} = \text{PnL}_{\text{gross}} - \text{Fee}_{\text{entry}} - \text{Fee}_{\text{exit}}, \qquad \left|\text{PnL}_{\text{net}} - (\text{PnL}_{\text{gross}} - \text{Fee}_{\text{total}})\right| \le 10^{-12}$$

**3. Ekuitas Agregat MTM, Gap-Protected Return & Metrik Kinerja:**

$$E_t = E_0 + \sum_{\text{closed}} \text{PnL}_{\text{net}} - \sum_{\text{open}} \text{Fee}_{\text{entry}} + \sum_{\text{open}} U_t^{\text{gross}}, \qquad R_{\text{cum}} = \frac{E_T - E_0}{E_0}$$

$$R_t = \frac{E_t - E_{t-1}}{E_{t-1}} \quad \text{hanya jika } \left(t_{\text{curr}} - t_{\text{prev}} = \Delta t_{\text{interval}}\right) \land \left(E_{t-1} > 0\right)$$

$$\text{Sharpe}_{\text{ann}} = \frac{\bar{R}_{\text{valid}}}{\sigma_R}\sqrt{K}, \qquad \text{Sortino}_{\text{ann}} = \frac{\bar{R}_{\text{valid}}}{\sigma_{\text{down}}}\sqrt{K}, \qquad \text{PF} = \frac{\sum_{\text{closed}} \max(\text{PnL}_{\text{net}}, 0)}{\left|\sum_{\text{closed}} \min(\text{PnL}_{\text{net}}, 0)\right|}$$

$$\text{peak}_t = \max(E_0, E_1, \ldots, E_t), \qquad \text{MDD} = \max_{t} \frac{\text{peak}_t - E_t}{\text{peak}_t}$$

Dengan $\sigma_R$ menggunakan simpangan baku sampel ($N-1$), $\text{MAR} = 0.0$ untuk Sortino, dan faktor tahunan $K$ diturunkan dari interval serta kalender pasar (asumsi kripto 24/7/365 `1m`: $K = 525{,}600$).

---

## Status Fase & Pengujian Terverifikasi

| Fase | Paket / Layanan | Cakupan Utama | Status | Pengujian (`npm test`) |
| :---: | :--- | :--- | :--- | :---: |
| [x] **1** | `packages/*`, `services/market-data`, `infra/postgres` | Skema kanonis, validasi Zod, `MockMarketDataProvider`, `HistoricalFileMarketDataProvider`, adaptor PostgreSQL & InMemory | **Terimplementasi** | `24 / 24` (7 berkas) |
| [x] **2** | `services/market-state` | `TradeAggregator`, `ScaleAwareDecimal`, `CircularBuffer`, deduplikasi, `MarketStateStore`, *snapshot/replay* | **Terimplementasi** | `55 / 55` (11 berkas) |
| [x] **3** | `services/feature-engine` | Ekstraktor OHLCV & transaksi, `PastOnlyZScoreNormalizer`, `TargetLabelBuilder`, `PurgingEmbargoSplitter`, `DatasetSerializer` | **Terimplementasi** | `29 / 29` (7 berkas) |
| [x] **4** | `services/pattern-engine` | System 1: `PastOnlySymbolizer` (U-D-N), `KMPMatcher`, `PatternLibrary`, audit batas & *zero-leakage* | **Terimplementasi** | `58 / 58` (5 berkas) |
| [x] **5 / 5.1** | `services/statistical-engine` | System 2: `LogisticMetaModel`, `RidgeReturnModel`, `ResearchCostModel` (round-trip default 12 bps), `MetaLabelBuilder` (`open[i+1] -> open[i+1+H]`), `ExpandingWalkForward` (out-of-fold), `FoldManifest`, `ModelEvaluator`, `ModelLineage` | **Terimplementasi** | `103 / 103` (17 berkas) |
| [ ] **6** | `services/signal-engine`, `services/paper-execution` | `ResearchSignal` *immutable*, `PaperExecutionEngine`, metrik kinerja, uji *air-gap offline* (`P6-R68`) | **Direncanakan** | Belum dimulai |

**Verifikasi Independen Aktual:** `npm run typecheck` = **0 galat TypeScript** | `npm test` (Vitest `v2.1.9`) = **47/47 berkas, 269/269 pengujian lulus**.

---

## Stack Teknologi & Struktur Repository

| Lapisan | Implementasi Terverifikasi |
| :--- | :--- |
| Bahasa & Runtime | TypeScript `^5.7.2` (`strict`, `ES2022`, `NodeNext`, composite `tsc -b`) di atas Node.js ESM (`>= 20.x`, terverifikasi `v25.1.0`) |
| Validasi & Uji | Zod `^3.24.1` (`@quantforge/config`, `@quantforge/event-schema`), Vitest `^2.1.8` (`v2.1.9`) |
| Penyimpanan | PostgreSQL (`pg ^8.13.1`, migrasi `001_initial_market_data.sql`) + `InMemoryStorageAdapter` untuk operasi lokal tanpa DB |
| ML & Statistik | Implementasi matematis lokal murni TypeScript (`@quantforge/statistical-engine`); nol pustaka Python/PyTorch/API AI eksternal |

*Catatan transparansi: `docs/ENGINEERING_SPEC.md` mencantumkan komponen konseptual masa depan (Python, Fastify, Redis, Docker, risk-engine, dashboard) yang belum diimplementasikan. Skrip `npm run lint` tercantum di `package.json`, namun `eslint` belum terpasang di `devDependencies`.*

```text
QuantForge/
|-- packages/          # config, domain, event-schema, logging
|-- services/          # market-data, market-state, feature-engine, pattern-engine, statistical-engine
|-- infra/postgres/    # 001_initial_market_data.sql, PostgresStorageAdapter, InMemoryStorageAdapter
|-- tests/             # phase1 (7), phase2 (11), phase3 (7), phase4 (5), phase5 (9) -> 214 tests
|-- docs/              # RESEARCH_SPEC.md, ENGINEERING_SPEC.md, keputusan riset & audit
|-- .agents/skills/    # quantforge-master-spec (SKILL.md & references/master_spec.md)
|-- AGENTS.md          # Konstitusi rekayasa permanen & batas keamanan
`-- package.json       # npm workspaces, build/typecheck/clean/test scripts
```

---

## Quick Start (Lokal & Offline)

Prasyarat: **Node.js `>= 20.x`** dan **npm** (PostgreSQL opsional; pengujian memakai `InMemoryStorageAdapter` otomatis).

```bash
git clone https://github.com/RyukaAngga/quantforge.git
cd quantforge
npm install
cp .env.example .env      # Opsional, nol kredensial/rahasia (PowerShell: Copy-Item .env.example .env)
npm run build             # Kompilasi komposit TypeScript Fase 1-5
npm run typecheck         # Verifikasi tipe (0 error)
npm test                  # Menjalankan seluruh 214 pengujian regresi Fase 1-5
```

Seluruh modul Fase 1-5 dapat dijalankan tanpa internet menggunakan `MockMarketDataProvider` (*seed* deterministik) atau `HistoricalFileMarketDataProvider` (berkas CSV lokal). Modul Fase 6 (`@quantforge/signal-engine`, `@quantforge/paper-execution`, dan uji penerimaan *offline* terisolasi `offline-acceptance.test.ts`) masih berstatus direncanakan.

---

## Batasan Sistem, Keamanan & Lisensi

- **Nol Eksekusi Uang Nyata:** Tidak ada *live trading*, API eksekusi bursa, manajemen dompet, maupun penyimpanan *private key*.
- **Nol Jaminan Profitabilitas:** Hasil *backtest*, *replay*, dan simulasi *paper execution* adalah bukti eksperimental, bukan jaminan kinerja finansial nyata.
- **Kepatuhan Data:** Penggunaan data pasar publik dari penyedia eksternal (opsional) tunduk pada lisensi masing-masing penyedia.
- **Status Lisensi:** Belum terdapat berkas `LICENSE` pada repository (`"private": true` pada `package.json`). Distribusi *open-source* belum ditetapkan secara eksplisit.
