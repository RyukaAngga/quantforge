<div align="center">

<img src="assets/quantforge-terminal-preview.jpg" alt="QuantForge FX Lab — Real-Time Trading Terminal & Quantitative Research Workbench" width="100%" />

<br />

# QuantForge

**Platform Terminal Trading Multi-Aset & Laboratorium Riset Kuantitatif Kelas Institusional — 100% Lokal di Mesin Anda**  
*Real-Time Market Streaming · Mesin Pola & ML Lokal · Inteligensi Makro Dwibahasa · Eksekusi Paper Deterministik · Nol Kebocoran Data*

[![TypeScript Strict](https://img.shields.io/badge/TypeScript-5.7_Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Automated Tests](https://img.shields.io/badge/Automated_Tests-482%2F482_PASS-2EA043?style=for-the-badge&logo=vitest&logoColor=white)](#data-statistika--bukti-verifikasi)
[![Local First](https://img.shields.io/badge/Architecture-100%25_Local_%26_Offline--Ready-8957E5?style=for-the-badge)](#mesin-di-balik-layar-background-architecture)
[![Paper Only](https://img.shields.io/badge/Execution-Deterministic_Paper_Only-D29922?style=for-the-badge)](#batas-tanggung-jawab--status-pengembangan)

[Tentang QuantForge](#tentang-quantforge) · [Fitur Unggulan](#fitur-unggulan-terminal--riset) · [Mesin di Balik Layar](#mesin-di-balik-layar-background-architecture) · [Data & Statistika](#data-statistika--bukti-verifikasi) · [Instalasi & Cara Pakai](#instalasi--cara-menggunakan)

</div>

---

## Tentang QuantForge

Mayoritas aplikasi trading atau *backtester* rumahan hanya berfokus pada satu sisi: tampilannya bagus tetapi mesinnya dangkal, atau rumusnya rumit tetapi diam-diam bocor ke masa depan (*look-ahead bias*), mengabaikan biaya transaksi, dan memamerkan kurva profit hasil *overfitting*.

**QuantForge** menggabungkan dua dunia sekaligus dalam satu ekosistem yang bersih, cepat, dan sepenuhnya berjalan di mesin lokal Anda:

1. **Terminal Trading Multi-Aset Berstandar Profesional** — Pengalaman charting lega bergaya TradingView & MetaTrader 5 dengan streaming harga nyata 24/7, alat gambar interaktif, kotak Long/Short TP-SL siap *drag-and-drop*, *Order Ticket* presisi, hingga halaman manajemen posisi & *Bulk Operations*.
2. **Laboratorium Riset Kuantitatif Tanpa Kompromi** — Mesin analitik di balik layar yang menguji setiap ide strategi, fitur aliran order, dan berita makro dengan standar audit ilmiah ketat: determinisme bit-per-bit, validasi *walk-forward* berlapis, koreksi *multiple-hypothesis testing*, kontrol plasebo, serta simulasi biaya realistis.

Seluruh komputasi inti berjalan **100% lokal tanpa ketergantungan pada API AI/LLM pihak ketiga**, tanpa koneksi eksekusi uang nyata, tanpa penyimpanan *private key*, dan sanggup beroperasi penuh dalam mode *offline* kapan pun dibutuhkan.

---

## Fitur Unggulan Terminal & Riset

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Terminal Charting Real-Time & Bebas Sempit</h3>
      <ul>
        <li><strong>Dual-Feed Jujur (Live & Lokal):</strong> Streaming WebSocket real-time 24/7 untuk <code>BTCUSDT</code>, Emas (<code>XAUUSD</code>), dan <code>EURUSD</code>, plus feed publik untuk Forex Mayor/Cross (<code>GBPUSD</code>, <code>USDJPY</code>, <code>GBPJPY</code>, <code>AUDUSD</code>) dan Saham Indonesia (<code>BBCA</code>). Tersedia pula mode <strong>SIM LOCAL</strong> deterministik untuk latihan 100% offline.</li>
        <li><strong>Alat Gambar & Kotak Risk-Reward Interaktif:</strong> Trendline, Support/Resistance, Panah, Zona Supply/Demand, Fibonacci Retracement, serta <strong>Long/Short TP-SL Box</strong> yang bisa digeser langsung di chart dengan kalkulasi R:R, pips, dan nominal risiko otomatis — lalu eksekusi order dalam 1 klik.</li>
        <li><strong>Layout Adaptif:</strong> Watchlist, Order Ticket, dan Bottom Dock dapat dibuka-tutup lewat bilah ikon samping agar ruang chart selalu lega.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Manajemen Posisi & Bulk Operations</h3>
      <ul>
        <li><strong>Halaman Khusus Positions:</strong> Ringkasan akun bergaya MT5 (<code>Balance</code>, <code>Equity</code>, <code>Margin</code>, <code>Free Margin</code>, <code>Margin Level %</code>, dan <code>Accrued Swap</code>) dengan Floating P/L yang berdetak secara live.</li>
        <li><strong>Aksi Masal 1-Klik:</strong> <em>Close All</em>, <em>Close Profitable</em>, <em>Close Losing</em>, <em>Set All Profitable → Break-Even (BEP)</em>, <em>Cancel All Pending</em>, serta seleksi multi-posisi.</li>
        <li><strong>Eksekusi Penuh:</strong> Mendukung <em>Market</em>, <em>Buy/Sell Limit</em>, <em>Buy/Sell Stop</em>, <em>Partial Close</em>, modifikasi SL/TP instan, hingga simulasi <em>Margin Call</em> (100%) dan <em>Stop-Out</em> (50%).</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Strategy Lab & 19 Indikator Kausal</h3>
      <ul>
        <li><strong>19 Indikator Teknis Tanpa Bocor:</strong> SMA/EMA, Supertrend, Ichimoku Cloud Kausal, RSI, Stochastic RSI, MACD, CCI, Williams %R, Bollinger Bands, ATR, Keltner Channel, TTM Squeeze, Donchian, UTC Session VWAP, OBV, hingga MFI — lengkap dengan penyimpanan preset lokal di SQLite.</li>
        <li><strong>9 Strategi Multi-Aset & Matriks Confluence:</strong> Bandingkan strategi lintas kripto, emas, forex, saham AS, dan saham BEI, lengkap dengan penalti <em>Deflated Sharpe Ratio (DSR)</em> agar pemenang kebetulan tidak lolos seleksi.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Kalender Ekonomi, Shock Guard, & Jurnal</h3>
      <ul>
        <li><strong>Inteligensi Konteks Makro Dwibahasa (EN + ID):</strong> Mesin NLP lokal tanpa LLM yang membaca tajuk berita, pidato bank sentral (FOMC/Fed, BI, ECB), eskalasi tarif/geopolitik, dan jadwal rilis berdampak tinggi (NFP, CPI).</li>
        <li><strong>Shock Guard Otomatis:</strong> Peringatan risiko sebelum entry saat volatilitas berita atau pelebaran spread ekstrem terdeteksi.</li>
        <li><strong>Jurnal & Analitik Akun:</strong> Pencatatan otomatis setiap transaksi tertutup, distribusi performa per sesi pasar (Tokyo, London, New York), serta catatan evaluasi disiplin trader.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Mesin di Balik Layar (Background Architecture)

Di balik antarmuka yang bersih, QuantForge menjalankan pipa pemrosesan berlapis yang dirancang agar setiap sinyal, keputusan model, dan simulasi eksekusi dapat diaudit ulang hingga tingkat bit:

```mermaid
flowchart LR
    A["Market Data Layer\nWebSocket Live · Yahoo Public\nCSV Historis · Validasi Skema"] --> B["Market State & Precision\nDesimal Sadar-Skala\nAgregasi Candle · Replay"]
    B --> C["Causal Feature Engine\n23 Fitur OHLCV & Order-Flow\nZ-Score Masa Lalu Murni"]
    B --> D["System 1: Pattern Engine\nSimbolisasi Terner U-D-N\nPencocokan KMP O(N)"]
    C --> E["System 2: Local ML Filter\nLogistic L2 & Ridge Regression\nWalk-Forward Expanding OOS"]
    D --> E
    F["Context Intelligence\nNLP Lokal EN+ID · Kalender\nShock Guard · Decay Kausal"] --> G["Signal & Risk Gate\nValidasi Fold Manifest\nAnti-Kebocoran & Abstained Conflict"]
    E --> G
    G --> H["Paper Execution & Terminal\nSlippage · Fee · Swap Harian\nSQLite Lokal · SSE Real-Time"]
```

### Keunggulan Rekayasa Inti

- **Arsitektur Mesin Ganda (System 1 + System 2):**  
  *System 1* memindai struktur pergerakan harga secara cepat dan deterministik melalui simbolisasi terner volatilitas (**U-D-N**) dan algoritma **Knuth-Morris-Pratt (KMP)** ber-kompleksitas linear $O(N)$. Kandidat yang lolos kemudian disaring oleh *System 2* menggunakan **Logistic Regression L2** dan **Ridge Regression** lokal untuk menilai probabilitas keunggulan setelah biaya (*meta-labeling*).
- **Disiplin Anti-Kebocoran Data Berlapis:**  
  Seluruh normalisasi statistik (*Z-score*) dihitung murni dari jendela masa lalu; eksekusi masuk dikunci di pembukaan bar berikutnya ($\text{open}[i+1]$) dan keluar di $\text{open}[i+1+H]$; pelatihan *walk-forward* menerapkan *purging* & *embargo* antar-fold; serta diverifikasi oleh uji *future-mutation invariance* (mengubah data masa depan tidak boleh mengubah satu bit pun bobot model maupun prediksi sebelumnya).
- **Realisme Friksi Lintas Kelas Aset:**  
  Model eksekusi memperhitungkan spread dinamis, komisi dua sisi, *slippage* asimetris, biaya menginap (*rollover/swap* termasuk *triple swap* hari Rabu untuk Forex/Gold), hingga preset friksi khusus saham Indonesia (BEI/IDX).
- **Arsitektur Zero-Swap Berkinerja Tinggi:**  
  Riset skala hampir satu juta candle diproses memakai *SharedArrayBuffer*, buffer biner *Float64Array*, dan *worker threads* paralel dengan jejak memori sangat ringan ($\sim 200\text{–}360\text{ MB}$ RAM) serta *checkpoint* atomik per tahap.

### Rumus Inti yang Menjaga Kejujuran Evaluasi

Seluruh riset diukur pada **net return bersih setelah biaya dua sisi** — bukan return kotor yang menyesatkan:

$$R_{\text{net}}^{\text{LONG}} = \frac{P_{\text{exit}}(1 - c_{\text{exit}})}{P_{\text{entry}}(1 + c_{\text{entry}})} - 1, \qquad R_{\text{net}}^{\text{SHORT}} = 1 - \frac{P_{\text{exit}}(1 + c_{\text{exit}})}{P_{\text{entry}}(1 - c_{\text{entry}})}$$

Untuk menganalisis aliran order (*order-flow*) langsung dari struktur candle, sistem mengekstrak dua sinyal tekanan beli-jual kanonik:

$$\text{buy\_volume\_ratio}_t = \frac{V^{\text{taker\_buy}}_t}{V_t} \in [0, 1], \qquad \text{volume\_imbalance}_t = \frac{2 V^{\text{taker\_buy}}_t - V_t}{V_t} \in [-1, 1]$$

Dengan rata-rata gerak harga mutlak sebesar $m$ bps dan biaya round-trip $c_{\text{rt}} \approx 12$ bps, ambang akurasi arah minimum agar strategi sekadar impas (*breakeven*) dihitung eksplisit sebagai:

$$p_{\text{impas}} = 50\% + \frac{c_{\text{rt}}}{2m}$$

---

## Data, Statistika, & Bukti Verifikasi

QuantForge dibangun dengan prinsip bahwa **kejujuran empiris jauh lebih berharga daripada klaim profit semu**. Seluruh angka di bawah ini berasal dari eksekusi nyata pada kode dan dataset historis lokal:

| Dimensi Evaluasi | Hasil Terukur | Makna & Integritas |
| :--- | :--- | :--- |
| **Skala Dataset Historis DEV** | **918.720 bar** 1-menit (`917.280` analisis + `1.440` embargo) | Cakupan 21 bulan penuh BTC/USDT dengan 36 fold *walk-forward* OOS. |
| **Cakupan Pengujian Otomatis** | **482 / 482 tes PASS** (84 berkas uji, `0` gagal) | Mencakup unit, integrasi, air-gap offline, mutasi masa depan, hingga kontrol plasebo. |
| **Kesetaraan Riset ↔ Eksekusi** | Max $\|\Delta\| = \mathbf{3{,}47 \times 10^{-18}}$ pada **3.891 trade** | Membuktikan mesin label riset dan mesin paper execution konsisten hingga presisi `float64`. |
| **Kontrol Positif (Planted Signal)** | Sinyal tanam $+0{,}40\%$ terpulihkan (**ROC-AUC 91,77%**) | Membuktikan pipeline ML lokal benar-benar mampu belajar saat sinyal arah nyata tersedia. |
| **Kontrol Negatif (Label Shuffle)** | Rata-rata net return **$-0{,}1193\%$** (identik dengan biaya) | Membuktikan pipeline tidak mengarang keuntungan palsu pada data acak. |
| **Studi Baseline 21-Fitur (DEV)** | Win rate naik `17,11% → 31,21%`, net return **$-0{,}1198\%$** | Model berhasil memprediksi besar volatilitas, namun belum mengalahkan biaya 0,12% → segel hold-out tetap **LOCKED** (`unlock_count = 0`). |
| **Studi Lanjutan 23-Fitur Order-Flow** | Audit validitas **917.280 / 917.280 bar PASS** (`0` NaN/OOB) | Menguji apakah fitur *taker-buy* menambah keunggulan arah bersih di luar baseline 21-fitur. |

---

## Instalasi & Cara Menggunakan

### Prasyarat
- **Node.js v22.5+** (disarankan **Node.js v24/v25** karena memakai `node:sqlite` dan `WebSocket` bawaan tanpa dependensi native tambahan)
- **npm** dan **Git**

### 1. Instalasi Lokal

```bash
git clone https://github.com/RyukaAngga/quantforge.git
cd quantforge
npm install
npm run build
```

Instal dependensi antarmuka web (sekali saja):

```bash
npm --prefix apps/dashboard-web install
```

### 2. Menjalankan Aplikasi (Terminal Trading Real-Time)

Buka **2 jendela terminal** di direktori root `QuantForge`:

**Terminal 1 — Jalankan Backend FX Paper Gateway (`http://127.0.0.1:4010`):**
```bash
npm --prefix apps/fx-gateway run dev
```

**Terminal 2 — Jalankan Frontend Dashboard Web (`http://localhost:5173`):**
```bash
npm --prefix apps/dashboard-web run dev
```

Buka **`http://localhost:5173`** di browser Anda. Tidak perlu login — pilih profil akun demo virtual (misalnya *Standard \$10,000 · Leverage 1:100*) lalu langsung masuk ke terminal.

### 3. Alur Penggunaan Singkat

1. **Pilih Pair & Mode Feed:** Klik simbol di pojok kiri atas chart untuk membuka pencarian pair (`EUR/USD`, `XAU/USD`, `BTC/USDT`, `USD/JPY`, `BBCA/IDR`, dll.). Mode default **`LIVE WS`** mengalirkan harga nyata; klik tombol tersebut untuk beralih ke **`SIM LOCAL`** saat offline atau di akhir pekan.
2. **Analisis & Entry dari Chart:** Aktifkan hingga 19 indikator kausal di menu *Indicators*, gambar struktur harga lewat toolbar kiri, atau klik **`+ Long TP/SL`** / **`+ Short TP/SL`** untuk menarik kotak target & stop loss lalu eksekusi order dalam 1 klik.
3. **Kelola Posisi & Bulk Ops:** Buka tab **`Positions`** untuk memantau Floating P/L, mengatur *Break-Even (BEP)*, *Partial Close*, atau menutup posisi secara masal.
4. **Uji Strategi & Konteks:** Buka **`Strategy Lab`** untuk membandingkan 9 strategi bawaan, **`Calendar`** untuk memantau katalis makro & *Shock Guard*, serta **`Journal`** untuk meninjau riwayat performa Anda.

### 4. Menjalankan Uji Integritas & Pengujian Otomatis

```bash
npm test
```

---

## Batas Tanggung Jawab & Status Pengembangan

> **Pernyataan Penting:** QuantForge **masih dalam tahap pengembangan aktif** dan dibangun **khusus untuk riset kuantitatif, simulasi *paper trading* deterministik, serta keperluan edukasi**. Platform ini **bukan** bot trading uang nyata, tidak memiliki integrasi eksekusi broker langsung, tidak menyimpan kunci API transaksi atau *private key*, dan tidak menjamin keuntungan finansial apa pun.
