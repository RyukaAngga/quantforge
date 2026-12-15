# QuantForge: Pre-Registration Studi 3B (PREREG-003B)

*DRAFT v1.0 · disusun 15 Desember 2026 · **MENUNGGU PERSETUJUAN PEMILIK (BELUM DIKUNCI)**. Menjadi final hanya setelah disetujui pemilik, di-commit ke git dengan tag `prereg-003b-locked`, dan hash SHA-256 berkas serta data dicatat di `prereg-003b-data-lock.json`.*

---

## 0. Hubungan dengan PREREG-003 (`2015–2020`) & Alasan Replikasi

1. **Hasil PREREG-003 (`2015–2020`):**
   - Berstatus resmi **`INVALID`** karena aturan kualitas data Bagian 7 (nol duplikat mutlak & pengecualian libur hanya 25 Des / 1 Jan) terlanggar oleh artefak bawaan arsip mentah HistData (`120` baris M1 duplikat dari `2.118.258` baris = `0,0057%`, `118` non-monoton, serta `8` hari libur bursa >8 jam di luar Natal/Tahun Baru).
   - Secara deskriptif pada `2015–2020`, kandidat `H3` mencatat `n = 128`, Net 1,0× `+0,0829%`, CI 95% `[+0,0058%, +0,1612%]`, stres 1,5× `+0,0558%`, dan plasebo arah acak persentil `100%` — tetapi sisi `SHORT` tipis negatif (`−0,009%`) dan plateau parameter hanya `7/100` positif.
2. **Mengapa `PREREG-003B` Dilakukan pada `2009–2014`:**
   - Sesuai Bagian 5 `PREREG-003.md`, `2015–2020` kini sudah terbuka dan tidak boleh dipakai untuk uji ulang setelah mengubah aturan pembersihan data.
   - Data cadangan **`XAU/USD 2009–2014`** (`6` tahun terpisah yang belum pernah diunduh, dibuka, maupun dievaluasi) mencakup **dua rezim ekstrem yang ideal**: *secular bull run* (`2009–2011`) dan **crash / bear market emas panjang (`2012–2014`)**. Ini adalah uji paling jujur untuk menjawab apakah `ichimoku_kumo_breakout @4h H3` benar-benar memiliki *edge* dua arah.

---

## 1. Spesifikasi Strategi (Identik 100% — Nol Perubahan Parameter)

- **Strategi:** `ichimoku_kumo_breakout` v1.0.0 (`services/strategy-lab/src/strategy/BuiltInStrategies.ts`), **tanpa perubahan satu pun parameter**: Tenkan `9`, Kijun `26`, Senkou B `52`, displacement `26` (kausal murni), ADX `14`, `min_adx = 18`.
- **Eksekusi:** Entry di `open[i+1]`, exit di `open[i+1+3]` (**`H = 3` bar `4h`**, mode `FIXED_HORIZON`), *non-overlapping* (`nextFree = i + 1 + H`), warm-up mulai indeks bar `200`.
- **Kode:** Selisih `services/` dan `packages/` terhadap commit screening `8db9e85` wajib tetap kosong.

---

## 2. Data Uji (`2009–2014`) & Aturan Kebersihan Data Terdaftar

- **Sumber Data:** 6 berkas tahunan `HistData.com` Generic ASCII M1 (`XAU/USD`): **`2009` (mulai Maret 2009), `2010`, `2011`, `2012`, `2013`, `2014`**.
- **Konversi & Agregasi:** Harga *Bid*, delimiter `;`, `EST (UTC−5 tanpa DST)` → `UTC (+5 jam)`, bucket `4h` berpangkal epoch UTC (`00/04/08/12/16/20 UTC`).
- **Aturan Pembersihan Deterministik & Ambang Kualitas Data (DIUBAH secara eksplisit dari PREREG-003 sebelum melihat data `2009–2014`):**
  1. **Deduplikasi & Pengurutan M1:** Baris M1 diurutkan menaik berdasarkan `tMs` (stabil); jika terdapat `tMs` duplikat, pertahankan **baris terakhir** (*last-write-wins*). Jumlah duplikat dan non-monoton mentah tetap dilaporkan per tahun. **Ambang:** `duplicate_pct <= 0,10%` dan `non_monotonic_pct <= 0,10%` dari total baris M1.
  2. **Bar Parsial Interior:** Bar interior (`< 60` M1 di luar jam buka/tutup sesi) `<= 3,0%` dari total bar `4h`.
  3. **Jeda Akhir Pekan & Libur Resmi Pasar Emas:** Jeda akhir pekan (`Jumat 20:00 – Minggu 23:59 UTC`) dan hari libur resmi CME/Spot Gold (`New Year`, `Good Friday`, `Memorial Day`, `Independence Day / 4 Jul`, `Labor Day`, `Thanksgiving`, `Christmas`) dikecualikan hingga `24 jam`. **Ambang:** `0` jeda hari kerja tak terjadwal `> 12 jam` di luar akhir pekan dan daftar libur tersebut.
  - Pelanggaran ambang mana pun → status **`INVALID`**.

---

## 3. Biaya, Swap, Hipotesis, & Inferensi (Identik dengan PREREG-003)

- **Biaya:** Preset `XAUUSD_GOLD` (`1,5 bps` fee + `1,0 bps` slippage per sisi = `5,0 bps` *round-trip*), stres `1,5×` dan `2,0×`.
- **Swap Primer:** **`0,50 bps/malam`** (batas `22:00 UTC`, *triple-swap* Rabu, simetris LONG/SHORT). Sekunder (dilaporkan): `0,25 bps/malam` (era suku bunga rendah ZIRP The Fed `2009–2014`).
- **Hipotesis A (Satu-satunya Uji Konfirmatori):** `H3` menghasilkan rata-rata net return `> 0%` pada `2009–2014` setelah biaya `1,0×` dan swap `0,50 bps/malam`, dengan moving-block bootstrap 5 hari UTC (`B = 10.000`, `seed = 42`, CI 95% dua sisi).
- **Gerbang Plasebo Arah Acak:** `500` seed (`1..500`, Mulberry32) pada indeks masuk/keluar `H3` dengan rasio LONG empiris; gerbang persentil `>= 95`.
- **Diagnostik (Bukan Gerbang):**
  1. Plateau parameter Ichimoku (`(7,22,44)`, `(12,30,60)`, `(6,18,36)` + `100` tripel acak `seed 42`).
  2. Keluarga horizon `H3, H4, H5, H6`.
  3. Sisi **LONG** dan **SHORT** terpisah.
  4. Segmen rezim: **`2009–2011`** (*bull run*) vs **`2012–2014`** (*bear market / crash 2013*).
  5. DSR gabungan `2009–2025` (deskriptif, `N_trials = 282`).

---

## 4. Aturan Keputusan Berurutan & Aturan Henti Mutlak

Status diperiksa berurutan:
1. **`INVALID`:** Penjaga run, hash segel data, atau ambang kualitas data Bagian 2 gagal, atau run kedua menghasilkan keluaran berbeda.
2. **`INCONCLUSIVE-N`:** Jumlah trade `H3 < 50`.
3. **`CONFIRMED`:** Semua terpenuhi: (a) mean `> 0%` & CI 95% batas bawah `> 0%` pada biaya `1,0×` & swap `0,50`; (b) mean `> 0%` pada stres `1,5×`; (c) persentil plasebo arah acak `>= 95`.
4. **`NOT CONFIRMED`:** Mean `<= 0%` pada biaya `1,0×` & swap `0,50`.
5. **`INCONCLUSIVE-POSITIVE`:** Mean `> 0%` tetapi gerbang (a)/(b)/(c) gagal.

**Aturan Henti:** Dijalankan **tepat 1 kali** di terminal terpisah setelah dokumen disetujui, dikunci (`prereg-003b-locked`), dan `prereg-003b-data-lock.json` di-commit. Jika **`NOT CONFIRMED`**, garis riset `ichimoku_kumo_breakout @4h H3` ditutup secara permanen tanpa penyetelan ulang.
