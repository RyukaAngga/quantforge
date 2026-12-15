# QuantForge: Pre-Registration Studi 5 (PREREG-005) — Global Multi-Asset Daily CTA (`1d`)

*FINAL v1.0 · disusun 15 Desember 2026 · **DISETUJUI PEMILIK (`"setuju"`) 15 Desember 2026**. Hash SHA-256 berkas serta data dicatat sebelum eksekusi OOS di `prereg-005-data-lock.json` dengan tag git `prereg-005-locked`.*

---

## 0. Latar Belakang & Prinsip Nol-Kebocoran

1. **Dasar Eksplorasi (`PREREG-004B` + Eksplorasi 11 Aset Harian):**
   - Pada `PREREG-004B` (`4h`), strategi tren *uncapped* positif (`+0,0851%` Vol-Parity) tetapi masih terdampak *whipsaw* timeframe `4h` (`INCONCLUSIVE-POSITIVE`, Plasebo `94%`).
   - Saat diuji eksploratif pada bar harian (`1d`), varian klasik **`Turtle_20_10 @1d` + Volatility-Parity Risk Weighting** mencatat `+1,199%` (`n = 758`, CI 95% `[+0,467%, +2,149%]`, Profit Factor `2,16`, Plasebo `100%`, `10/11` aset positif) pada 11 instrumen awal (`BTC, ETH, BNB, SOL, LTC, XRP, ADA, LINK, PAXG, XAU/USD, EUR/USD`).
2. **Syarat Independensi Sampel (`PREREG-005`):**
   - Untuk memastikan hasil harian tersebut **bukan kebetulan pemilihan aset atau rezim kripto semata**, **seluruh 14 instrumen dalam `PREREG-005` adalah aset baru yang 100% BELUM PERNAH dipakai pada studi atau eksplorasi sebelumnya** (`0%` tumpang tindih simbol dengan `PREREG-001` s/d `004B` maupun skrip eksplorasi 11 aset).
   - Kedua segel *hold-out* BTC/USDT (`holdout_lock.json` & `holdout_lock_002.json`) tetap **`LOCKED` (`unlock_count = 0`)**.

---

## 1. Spesifikasi Strategi (Terkunci Sebelum Data Ditarik/Diintip)

- **Kandidat Primer Tunggal:** **`Turtle_20_10 @1d`** dengan **Volatility-Parity Risk Weighting**:
  - **Sinyal Masuk (Kausal pada Penutupan Bar Harian $i$, Eksekusi di `open[i+1]`):**
    - `LONG` bila `close[i] > max(high[i-20 .. i-1])` dan sedang flat.
    - `SHORT` bila `close[i] < min(low[i-20 .. i-1])` dan sedang flat.
  - **Proteksi Awal & Trailing Exit (Tanpa Target Profit / *Uncapped Winners*):**
    - *Initial Safety Stop:* `entry_price - 2.0 * ATR(14)[i]` (LONG) atau `entry_price + 2.0 * ATR(14)[i]` (SHORT), memakai Wilder `ATR(14)` strictly past-only.
    - *Exit Signal Utama:* `close[i] < min(low[i-10 .. i-1])` (LONG) atau `close[i] > max(high[i-10 .. i-1])` (SHORT), dieksekusi di `open[i+1]`.
    - *Tie-break Intrabar Stop:* Gap-through di `open[i]` dieksekusi di `open[i]`; sentuhan intrabar dieksekusi di `stopP` (*worst-case*).
  - **Ukuran Risiko (*Volatility-Parity Weighting*):**
    $$\text{stop\_pct} = \frac{|\text{entry\_price} - \text{init\_stop}|}{\text{entry\_price}}, \qquad w = \begin{cases} \min\!\left(2.0,\; \frac{0.02}{\text{stop\_pct}}\right), & \text{stop\_pct} > 0.002 \\ 1.0, & \text{sebaliknya} \end{cases}$$
- **Catatan Penyesuaian Korporasi TradFi (Saham & ETF):**
  - Untuk instrumen bursa ekuitas/ETF (`SPY`, `QQQ`, `TLT`, `GLD`, `BBCA.JK`), bar harian Yahoo Finance menggunakan rasio total-return `factor = adjclose / close` yang diterapkan secara seragam pada `(open, high, low, close)` guna menghindari artifak *drop* harga ex-dividend dan *stock split* (misalnya split 5:1 `BBCA.JK` Oktober 2021).

---

## 2. Portofolio 14 Aset Baru & Biaya Realistis Lintas Kelas Aset

Batas akhir data dikunci pada bar tertutup penuh **`2026-12-14T23:59:59Z`** guna menghindari bar parsial hari berjalan.

| Kelas Aset | Instrumen (14 Aset Baru) | Sumber & Rentang Waktu | Friksi Round-Trip (`1,0×`) | Biaya Holding / Overnight | Batas Gap Wajar |
| :--- | :--- | :--- | :---: | :---: | :---: |
| **Forex Mayor (4)** | `GBPUSD=X`, `USDJPY=X`, `AUDUSD=X`, `USDCHF=X` | Yahoo Public `1d` (`2010-01-01` → `2026-12-14`, ~4.410 bar) | **`3,6 bps`** (`1,0` spread + `0,8` slip/sisi) | **`0,30 bps/hari`** rollover swap | `<= 6 hari` kalender (libur bank/akhir pekan) |
| **Komoditas & ETF AS (4)** | `GLD`, `SPY`, `QQQ`, `TLT` | Yahoo Public `1d` (`2010-01-04` → `2026-12-14`, ~4.263 bar) | **`4,0 bps`** (`1,0` fee + `1,0` slip/sisi) | **`0,50 bps/hari`** borrow/financing | `<= 6 hari` kalender (libur NYSE panjang) |
| **Saham IDX / BEI (1)** | `BBCA.JK` | Yahoo Public `1d` (`2010-01-04` → `2026-12-14`, ~4.167 bar) | **`40,0 bps`** (`15,0` broker/PPh + `5,0` slip/sisi) | **`2,00 bps/hari`** margin/short drag | `<= 14 hari` kalender (cuti bersama Idulfitri BEI ~10–12 hari) |
| **Crypto Baru (5)** | `DOGEUSDT`, `AVAXUSDT`, `DOTUSDT`, `ATOMUSDT`, `UNIUSDT` | Binance Vision `1d` (`2020-10-01` → `2026-12-14`, ~2.266 bar) | **`12,0 bps`** (`5,0` taker + `1,0` slip/sisi) | **`3,00 bps/hari`** borrow SHORT | `<= 3 hari` kalender (pasar 24/7) |

- **Audit Kualitas Data Otomatis:** `duplicates === 0`, `non_monotonic === 0`, `invalid_ohlc === 0` (`low <= min(open,close)`, `high >= max(open,close)`, semua `> 0`), serta `max_gap_days <= batas kelas aset`. Pelanggaran → **`INVALID`**.

---

## 3. Uji Konfirmatori Tunggal & Aturan Keputusan Berurutan

- **Hipotesis A (Satu-satunya Uji Konfirmatori Primer — Gabungan 14 Aset):**
  - Seluruh biaya round-trip `1,0×` **ditambah** biaya holding/rollover/borrow dipotong penuh dari tiap trade sebelum dibobot oleh `w` (*Vol-Parity*).
  - **Bootstrap:** Moving-Block Bootstrap 5-hari UTC (`B = 10.000`, `seed = 42`).
  - **Plasebo Arah Acak:** `500` seed (Mulberry32 `1..500`, mempertahankan rasio `LONG` empiris & bobot `Vol-Parity`).
- **Aturan Keputusan Berurutan:**
  1. **`INVALID`**: Hash lock tidak cocok, eksekusi ulang non-deterministik, atau audit kualitas data gagal.
  2. **`INCONCLUSIVE-N`**: Total `n < 500` trade di seluruh 14 aset.
  3. **`CONFIRMED`**:
     - `mean_vol_all_in_1_0x > 0%` (sudah dipotong biaya round-trip + overnight/borrow), **DAN**
     - **CI 95% batas bawah `> 0%`**, **DAN**
     - `mean_vol_all_in_1_5x > 0%` (tahan stres friksi `1,5×` + full overnight/borrow), **DAN**
     - `placebo_percentile >= 95`.
  4. **`NOT CONFIRMED`**: `mean_vol_all_in_1_0x <= 0%`.
  5. **`INCONCLUSIVE-POSITIVE`**: `mean_vol_all_in_1_0x > 0%` tetapi gagal memenuhi salah satu syarat ketat pada langkah 3.
- **Diagnostik Wajib (Non-Penentu Keputusan):**
  - Rincian per kelas aset: **Forex (4)**, **US ETF & Emas (4)**, **IDX (`BBCA.JK`)**, dan **Crypto Baru (5)**, plus **Non-Crypto Gabungan (`TradFi 9 aset`)**.
  - Rincian per aset individual, `LONG` vs `SHORT`, dan perbandingan dua era (`2010–2018` vs `2019–2026`).
  - Pelaporan deskriptif varian saudara **`Turtle_55_20 @1d`** dan **`Chandelier_55_ATR3 @1d`**, serta **DSR Gabungan** (`N_trials = 14`, menghitung jujur eksplorasi 11 aset sebelumnya `3` varian + `PREREG-005` ini).
