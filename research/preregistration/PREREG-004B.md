# QuantForge: Pre-Registration Studi 4B (PREREG-004B)

*DRAFT v1.0 · disusun 15 Desember 2026 · **DISETUJUI PEMILIK VIA PERINTAH EKSEKUSI LANGSUNG**. Final setelah di-commit ke git dengan tag `prereg-004b-locked`, dan hash SHA-256 berkas serta data dicatat di `prereg-004b-data-lock.json`.*

---

## 0. Latar Belakang & Hubungan dengan `PREREG-004`

1. **Hasil `PREREG-004` (`BTC/ETH/BNB 2017–2021`):**
   - Secara prosedural tercatat **`INVALID`** karena aturan batas gap tebakan awal (`maxGapHours <= 24`) terlampaui satu kali pada gangguan pemeliharaan besar serentak Binance (`max_gap_hours = 32` di semua aset, dengan `0` duplikat, `0` non-monoton, `0` OHLC invalid).
   - Secara empiris pada `n = 483` trade, strategi `Chandelier_55_ATR3@4h (Vol-Parity)` mencetak `+0,7914%`, CI 95% `[+0,3500%, +1,2827%]`, tahan biaya `1,5×` (`+0,7642%`) & biaya pinjam `SHORT 3 bps/hari` (`+0,7758%`), plasebo persentil `99,8%`, dan positif di kedua era (`2017–2019` Crypto Winter `+1,121%` PF `2,36`; `2020–2021` Bull `+0,474%`).
2. **Tujuan `PREREG-004B` (Validasi Konfirmatori Lintas Aset Segar):**
   - Menguji strategi yang **100% identik** pada **4 aset likuid terpisah yang sama sekali belum pernah dipakai di studi mana pun** (**`LTC/USDT`**, **`XRP/USDT`**, **`ADA/USDT`**, **`LINK/USDT`**) — seluruhnya sudah aktif listing sebelum `2019-01-16` sehingga periode penuh **`2019-02-01` → `2026-12-15` (~7,9 tahun)** bebas *survivorship bias*.
   - Menetapkan batas gap pemeliharaan bursa yang realistis sejak awal (`maxGapHours <= 48`).

---

## 1. Spesifikasi Strategi (100% Identik — Nol Perubahan Parameter)

- **Kandidat Primer Tunggal:** `Chandelier_55_ATR3@4h` dengan **Volatility-Parity Sizing** (`entryLen = 55`, `atrStopMult = 2.0`, `chandelierMult = 3.0`, `ATR(14)` Wilder kausal, fill di `open[i+1]`, worst-case intrabar tie-break, tanpa TP cap, `riskWeight = (stopPct > 0.002) ? min(2.0, 0.02 / stopPct) : 1.0`).
- **Biaya:** `CRYPTO_SPOT` (`12,0 bps` round-trip pada `1,0×`; `18,0 bps` pada `1,5×`; `24,0 bps` pada `2,0×`), plus laporan realistis biaya pinjam `SHORT 3,0 bps/hari`.

---

## 2. Dataset Uji & Kualitas Data (`2019-02-01` → `2026-12-15`)

- **Aset:** `LTC/USDT`, `XRP/USDT`, `ADA/USDT`, `LINK/USDT` timeframe **`4h` UTC** dari `2019-02-01T00:00:00Z` s.d. `2026-12-15T23:59:59Z`.
- **Ambang Kualitas Data:** `duplicates === 0`, `non_monotonic === 0`, `invalid_ohlc === 0`, `max_gap_hours <= 48`. Pelanggaran → **`INVALID`**.

---

## 3. Hipotesis, Gerbang, & Keputusan Berurutan

- **Hipotesis A (Satu-satunya Uji Konfirmatori Primer):** Rata-rata `net_return_vol > 0%` pada biaya `1,0×` (`12 bps`), moving-block bootstrap 5 hari UTC (`B = 10.000`, `seed = 42`).
- **Plasebo Arah Acak:** `500` seed (Mulberry32 `1..500`, rasio LONG empiris, berbobot Vol-Parity); gerbang persentil **`>= 95`**.
- **Aturan Keputusan Berurutan:**
  1. **`INVALID`**: Penjaga run, hash lock, atau kualitas data gagal (atau run ulang tidak deterministik).
  2. **`INCONCLUSIVE-N`**: `n < 200` (portofolio 4 aset selama ~8 tahun diperkirakan menghasilkan >1.000 trade).
  3. **`CONFIRMED`**: `mean_vol_1_0x > 0%` & `ci95_vol_low > 0%`, `mean_vol_1_5x > 0%`, serta `placebo_percentile >= 95`.
  4. **`NOT CONFIRMED`**: `mean_vol_1_0x <= 0%`.
  5. **`INCONCLUSIVE-POSITIVE`**: `mean_vol_1_0x > 0%` tetapi gerbang `CONFIRMED` gagal.
- **Diagnostik:** Per aset (`LTC`, `XRP`, `ADA`, `LINK`), `LONG` vs `SHORT` + borrow drag `3 bps/hari`, era `2019–2022` vs `2023–2026`, saudara `Turtle_55_20@4h` & `Turtle_55_20@1d`, serta **DSR Gabungan Lintas 11 Aset Unik (`N_trials = 10`)**.
