# QuantForge: Pre-Registration Studi 4 (PREREG-004)

*DRAFT v1.0 · disusun 15 Desember 2026 · **MENUNGGU PERSETUJUAN PEMILIK (BELUM DIKUNCI)**. Menjadi final hanya setelah disetujui pemilik, di-commit ke git dengan tag `prereg-004-locked`, dan hash SHA-256 berkas serta data dicatat di `prereg-004-data-lock.json`.*

---

## 0. Latar Belakang, Seleksi Sampel, & Prinsip Anti-Survivorship

1. **Pelajaran dari Studi Sebelumnya (`PREREG-001` s.d. `PREREG-003B`):**
   - Strategi frekuensi tinggi (`1m`) dan sinyal indikator teknikal standar dengan *fixed-horizon exit* (`H3–H12`) gagal bertahan konsisten lintas dekade setelah biaya transaksi.
   - Uji eksplorasi pada periode `2021-12-16` s.d. `2026-12-15` menemukan bahwa paradigma **Uncapped Trailing-Stop CTA** dengan **Volatility-Parity Sizing** pada portofolio multi-aset (`BTC/USDT`, `ETH/USDT`, `SOL/USDT`, `BNB/USDT`) menghasilkan ekspektasi positif merata di seluruh aset secara independen:
     - `4-Crypto Chandelier_55_ATR3@4h`: `n = 795`, Equal-Notional `+0,455%` (stres `1,5×` `+0,395%`), **Vol-Parity `+0,389%` (`CI95 = [+0,035%, +0,771%]`)**, plasebo arah acak persentil **`99,0%`** (`BTC +0,54%`, `ETH +0,30%`, `SOL +0,71%`, `BNB +0,28%`).
     - `4-Crypto Turtle_55_20@1d`: `n = 96`, Vol-Parity `+1,386%` (`CI95 = [+0,028%, +3,239%]`), plasebo `96,8%`.
2. **Alasan Mengapa Data `2017–2021` Sah sebagai Uji *Out-of-Time*:**
   - Seluruh angka di atas berasal dari data `2021-12-16` s.d. `2026-12-15` (**sampel seleksi**).
   - Data historis terpisah **`2017-11-01` s.d. `2021-12-15`** (sebelum jendela seleksi; mencakup *bull run* akhir 2017, *bear market* 2018–2019, *COVID crash* Maret 2020, serta reli 2020–2021) belum pernah diunduh, dibuka, maupun dievaluasi oleh skrip eksplorasi mana pun.
3. **Kontrol Anti-*Survivorship Bias*:**
   - Pada tahun 2017–2019, `SOL/USDT` belum listing di Binance (baru listing Agustus 2020). Oleh karena itu, portofolio konfirmatori `2017–2021` **dikunci sejak awal pada 3 aset utama yang sudah eksis aktif sejak sebelum November 2017 (`BTC/USDT`, `ETH/USDT`, `BNB/USDT`)** — menghindari *look-ahead selection* aset pemenang yang muncul di tengah periode.

---

## 1. Spesifikasi Strategi Konfirmatori (Dibekukan 100%)

- **Kandidat Primer Tunggal:** **`Chandelier_55_ATR3@4h` dengan Volatility-Parity Risk Sizing**.
  - Dipilih sebelum melihat data `2017–2021` karena memiliki ukuran sampel terbesar (`n = 795` vs `96` pada `1d`) dan persentil plasebo tertinggi (`99,0%`) pada tahap seleksi.
- **Aturan Sinyal (Penutupan Bar `4h` Indeks `i`, Kausal Murni):**
  - Hitung `ATR(14)` Wilder di bar `i` (`atr[i]`).
  - `highest_55 = max(high[i-55 .. i-1])`, `lowest_55 = min(low[i-55 .. i-1])`.
  - Jika belum ada posisi terbuka di aset tersebut:
    - **`LONG`:** `close[i] > highest_55` dan `atr[i] > 0`.
    - **`SHORT`:** `close[i] < lowest_55` dan `atr[i] > 0`.
  - Posisi masuk di pembukaan bar berikutnya: **`entryP = open[i+1]`**.
- **Aturan Stop Awal & Chandelier Trailing Exit (Tanpa Batas Take Profit):**
  - `initStopP = entryP - 2.0 * atr[i]` (LONG) atau `entryP + 2.0 * atr[i]` (SHORT).
  - Pada setiap bar berikutnya `j >= i+1` (*worst-case intrabar tie-break* — cek stop terlebih dahulu sebelum menaikkan puncak/trailing):
    - **LONG:** jika `open[j] <= stopP` → keluar di `open[j]`; else jika `low[j] <= stopP` → keluar di `stopP`; else perbarui `peak = max(peak, high[j])` dan `stopP = max(stopP, peak - 3.0 * atr[j])`.
    - **SHORT:** jika `open[j] >= stopP` → keluar di `open[j]`; else jika `high[j] >= stopP` → keluar di `stopP`; else perbarui `peak = min(peak, low[j])` dan `stopP = min(stopP, peak + 3.0 * atr[j])`.
  - Satu posisi per aset pada satu waktu (*non-overlapping per asset*).
- **Volatility-Parity Risk Weighting (`riskWeight`):**
  - `stopPct = |entryP - initStopP| / entryP`
  - `riskWeight = (stopPct > 0.002) ? min(2.0, 0.02 / stopPct) : 1.0`
  - Return berbobot per trade: `net_return_vol = net_return * riskWeight`.

---

## 2. Dataset Uji (`2017-11-01` → `2021-12-15`) & Kualitas Data

- **Aset & Jendela:** **`BTC/USDT`**, **`ETH/USDT`**, dan **`BNB/USDT`** timeframe **`4h` UTC** dari **`2017-11-01T00:00:00Z`** s.d. **`2021-12-15T23:59:59Z`** (berakhir tepat sebelum awal data seleksi `2021-12-16`).
- **Sumber Resmi:** Endpoint publik Binance Vision / Binance Public Data (`data-api.binance.vision` atau arsip ZIP bulanan resmi `data.binance.vision`), disimpan di luar repo dan di-hash SHA-256 ke `prereg-004-data-lock.json` sebelum eksekusi.
- **Pemeriksaan Kualitas Data (Sebelum Analisis Strategi, Tanpa Menampilkan Harga Mentah):**
  - `0` duplikat timestamp dan `0` timestamp non-monoton.
  - `0` pelanggaran invarian OHLC (`high >= max(open, close)`, `low <= min(open, close)`, semua harga `> 0`, `volume >= 0`).
  - Maksimum selisih gap antar-bar (untuk pemeliharaan bursa Binance 2017–2021) dicatat per aset; tidak ada gap `> 24 jam`.
  - Pelanggaran salah satu ambang di atas → status **`INVALID`**.

---

## 3. Model Biaya, Uji Stres, & Realisme Biaya Pinjam `SHORT`

- **Biaya Dasar (`CRYPTO_SPOT`):** `5,0 bps` taker fee + `1,0 bps` *slippage* per sisi = **`12,0 bps` *round-trip*** pada `1,0×` (`18,0 bps` pada `1,5×`; `24,0 bps` pada `2,0×`).
- **Realisme Biaya Pinjam/Pendanaan `SHORT` (Wajib Dilaporkan):**
  - Posisi `SHORT` di pasar kripto memerlukan akun margin atau kontrak *perpetual* yang memiliki biaya pinjam/pendanaan. Selain model `12 bps` simetris standar, laporan wajib menghitung skenario realistis tambahan berupa **biaya pinjam `SHORT` sebesar `3,0 bps/hari` (~`10,95%` per tahun)** sesuai durasi tahan aktual setiap trade `SHORT` (serta versi **`LONG-Only`** terpisah sebagai kontrol spot murni).

---

## 4. Hipotesis, Pembanding, & Inferensi

- **Hipotesis A (Satu-satunya Uji Konfirmatori Primer):**  
  Portofolio gabungan `BTC/USDT + ETH/USDT + BNB/USDT` menggunakan `Chandelier_55_ATR3@4h (Vol-Parity)` pada `2017-11-01` → `2021-12-15` menghasilkan rata-rata `net_return_vol > 0%` setelah biaya `1,0×` (`12 bps`).
  - **Inferensi:** *Moving-block bootstrap* atas hari UTC (`blockDays = 5`, `B = 10.000`, `seed = 42`, CI 95% dua sisi).
- **Gerbang Plasebo Arah Acak (`500` Seed, Mulberry32 `1..500`):**
  - Menggunakan pasangan waktu masuk dan waktu keluar aktual yang persis sama dengan portofolio, lalu mengacak arah `LONG/SHORT` sesuai rasio empiris `LONG` strategi; dievaluasi berbobot `Vol-Parity`.
  - Gerbang: persentil return aktual harus **`>= 95`**.
- **Diagnostik Wajib (Dilaporkan Transparan, Bukan Gerbang Primer):**
  1. Breakdown per aset (`BTC/USDT`, `ETH/USDT`, `BNB/USDT`).
  2. Pemisahan **`LONG-Only`** vs **`SHORT-Only`** (beserta dampak biaya pinjam `SHORT 3 bps/hari`).
  3. Segmen rezim: **`2017–2019`** (*Bull blow-off + Crypto Winter*) vs **`2020–2021`** (*Pandemic Crash + Bull*).
  4. Keluarga ketahanan strategi saudara (`Turtle_55_20@4h`, `Turtle_55_20@1d` pada `Vol-Parity`).
  5. Stres biaya `1,5×` dan `2,0×`.
  6. **DSR Gabungan `2017–2026`** pada seri `Vol-Parity` (deskriptif, `N_trials = 9` dari 8 portofolio seleksi + 1 uji OOS ini).

---

## 5. Aturan Keputusan Berurutan & Aturan Henti Mutlak

Status dievaluasi secara berurutan:
1. **`INVALID`:** Penjaga run (working tree kotor, drift `services/`/`packages/`, mismatch SHA-256 dokumen/data lock), reproduksi data seleksi `2021–2026` gagal, kualitas data `2017–2021` gagal, atau run kedua menghasilkan output berbeda.
2. **`INCONCLUSIVE-N`:** Total jumlah trade portofolio `< 100` (berbeda dari `50` karena 3 aset pada `4h` selama 4 tahun diperkirakan menghasilkan ~`400+` trade).
3. **`CONFIRMED`:** Semua terpenuhi: (a) mean `net_return_vol > 0%` & batas bawah CI 95% `> 0%` pada biaya `1,0×`; (b) mean `net_return_vol > 0%` pada stres biaya `1,5×`; (c) persentil Plasebo Arah Acak `>= 95`.
4. **`NOT CONFIRMED`:** Mean `net_return_vol <= 0%` pada biaya `1,0×`.
5. **`INCONCLUSIVE-POSITIVE`:** Mean `net_return_vol > 0%` tetapi salah satu gerbang (a)/(b)/(c) gagal.

**Aturan Henti Mutlak:** Setelah dikunci, data `2017–2021` diunduh, disegel SHA-256, dan uji dijalankan **TEPAT 1 KALI** di terminal terpisah. **Dilarang keras** mengubah parameter `55`, `2.0 ATR`, atau `3.0 ATR` setelah melihat hasil. Jika **`CONFIRMED`**, strategi `Chandelier_55_ATR3@4h (Vol-Parity)` sah untuk diintegrasikan secara resmi ke **Strategy Lab** QuantForge sebagai strategi terkonfirmasi OOS; jika **`NOT CONFIRMED`**, jalur strategi ini ditutup dengan jujur.

---

## 6. Prasyarat Implementasi Sebelum Menjalankan OOS

1. Runner & unit test resmi di `tools/research/run-prereg-004.mjs` dan `tools/research/prereg-004.test.mjs` (menguji logika Chandelier trailing, worst-case intrabar tie-break, volatility-parity weighting, biaya pinjam SHORT, dan matriks keputusan berurutan).
2. **Uji Reproduksi Seleksi (`2021–2026`):** Runner wajib mereproduksi hasil seleksi `4-Crypto Chandelier_55_ATR3@4h` (`n = 795`, Vol-Parity `+0,389%`) sebelum memuat `2017–2021`.
3. Segel SHA-256 berkas `2017–2021` ke `research/preregistration/prereg-004-data-lock.json`.
