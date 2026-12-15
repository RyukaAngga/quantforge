# QuantForge: Pre-Registration Studi 3 (PREREG-003)

*DRAFT v1.0 · disusun 13 Desember 2026 · menggantikan draf PREREG-003 sebelumnya yang belum di-commit · menunggu persetujuan pemilik. Menjadi final setelah di-commit ke git; hash SHA-256 berkasnya dicatat di `prereg-003-data-lock.json`. Setelah final, isinya tidak boleh diubah tanpa versi baru beserta alasannya.*

## 0. Hubungan dengan studi sebelumnya dan status bukti

- PREREG-001 dan PREREG-002 (BTC/USDT 1m) berakhir negatif (DEV-NOT-PROCEED dan STOP-NULL). Hold-out BTC/USDT tidak dibuka dan tidak terkait studi ini.
- Screening 5 tahun (2021–2025) menguji 280 kombinasi: 4 aset (XAU/USD, EUR/USD, BTC/USDT, PAXG/USDT) × 2 timeframe (1h, 4h) × 7 strategi × 5 varian keluar. 0 dari 280 lolos ambang ketat (DSR ≥ 95%). Dua varian dari satu strategi (`ichimoku_kumo_breakout` pada XAU/USD 4h) lolos CI 95% batas bawah > 0 dengan n ≥ 50: H3 (n = 77, rata-rata +0,171%, CI \[+0,054%, +0,292%\], DSR 62,9%) dan H6 (n = 74, +0,231%, CI \[+0,018%, +0,452%\], DSR 39,4%). Keduanya bukan kandidat independen: sinyalnya sama, hanya horizon yang berbeda.
- Karena H3 dipilih sebagai yang terbaik dari 280 uji, data 2021–2025 adalah **sampel seleksi**, bukan bukti konfirmasi. Nilai z kandidat sekitar 2,8, sedangkan maksimum yang diharapkan dari 280 uji noise murni sekitar 2,7. Uji-ujinya berkorelasi, jadi ini bukan bukti, tetapi prior bahwa H3 punya edge nyata ditetapkan rendah.
- Studi ini adalah uji out-of-time: strategi dan parameter yang sama pada data XAU/USD 2015–2020. Menurut pemeriksaan agen pada folder Downloads, `qf-data`, dan log run, data itu belum pernah diunduh, dimuat, atau dihitung oleh pipeline mana pun. Pernyataan pemilik dibutuhkan pada Bagian 9.

## 1. Spesifikasi strategi (dibekukan)

- **Strategi:** `ichimoku_kumo_breakout` v1.0.0 (`services/strategy-lab/src/strategy/BuiltInStrategies.ts`), tanpa perubahan parameter. Nilainya bawaan sejak commit awal Phase 6.5, bukan hasil penyetelan: Tenkan 9, Kijun 26, Senkou B 52, displacement 26 (kausal murni), ADX periode 14, `min_adx = 18`.
- **Sinyal pada penutupan bar `i`:**
  - LONG: ADX ≥ 18, harga di atas awan, awan bullish, Tenkan > Kijun, dan (breakout awan bullish atau Tenkan/Kijun cross bullish).
  - SHORT: kebalikannya (di bawah awan, awan bearish, Tenkan < Kijun, breakout atau cross bearish).
- **Eksekusi:** entry di `open[i+1]`, exit di `open[i+1+H]` dengan **H = 3 bar 4h** (mode FIXED\_HORIZON). Satu posisi pada satu waktu: sinyal baru diabaikan sampai `i+1+H`. Evaluasi dimulai pada indeks bar 200 (warm-up).
- **H dihitung dalam bar teragregasi, bukan jam.** Pada data 2021–2025 durasi rata-rata trade 14,91 jam (bukan 12 jam), karena sebagian trade melintasi akhir pekan dan jeda pasar. Aturan yang sama berlaku pada 2015–2020.
- **Kode:** `services/` dan `packages/` pada commit `8db9e85` (commit screening) identik dengan `HEAD` `6fdf6bf` (selisih kosong). Run harus memakai commit yang selisihnya dengan `8db9e85` pada `services/` dan `packages/` kosong, dan hash commit dicatat.

## 2. Data

### 2.1 Data uji (belum dibuka)

- XAU/USD dari HistData.com, format Generic ASCII M1 (pemisah `;`), berkas tahunan 2015, 2016, 2017, 2018, 2019, 2020.
- Harga berbasis **Bid**. Zona waktu **EST tanpa DST (UTC−5)**, dikonversi ke UTC dengan menambah 5 jam. Bucket 4h berpangkal epoch UTC (00, 04, 08, 12, 16, 20 UTC). Bar akhir pekan tidak dibuat; bar parsial pada pembukaan atau penutupan sesi tetap dibentuk. Volume bernilai 0 (data FX), dan indikator strategi ini tidak memakai volume.
- HistData tidak menyediakan checksum resmi. SHA-256 zip dan CSV dihitung sendiri dan dicatat di `prereg-003-data-lock.json` sebelum analisis.

### 2.2 Data seleksi (sudah terpapar)

Lima zip HistData 2021–2025 dan hasil agregasi `XAUUSD-4h-5y.csv` (7.967 bar, 2021-01-03 sampai 2025-12-31). Dipakai hanya sebagai sampel seleksi dan untuk uji reproduksi pada Bagian 8.

### 2.3 Data cadangan (tidak dipakai di studi ini)

XAU/USD 2009–2014 (tahun awal ketersediaan harus dicek) dan 2026 ke atas tidak diunduh dan tidak dibuka. Dicadangkan untuk PREREG-003B (Bagian 5).

## 3. Biaya dan swap

- **Biaya dasar (preset XAUUSD\_GOLD):** fee 1,5 bps + slippage 1,0 bps per sisi = 5,0 bps round-trip, simetris untuk LONG dan SHORT. Model tidak memisahkan spread, dan tidak ada penyesuaian Bid ke Ask: bar berbasis Bid dipakai apa adanya. Dalam USD per ons (round-trip): $0,525 pada harga $1.050; $0,650 pada $1.300; $0,900 pada $1.800; $1,000 pada $2.000. Pemilik perlu membandingkannya dengan spread emas yang realistis pada 2015–2020; uji stres 1,5× dan 2,0× adalah pengaman.
- **Swap:** batas 22:00 UTC, tripel pada hari Rabu, dipotong simetris dari net return untuk kedua arah. **Primer: 0,50 bps per malam** (sama dengan tarif screening 2021–2025, konservatif untuk era suku bunga rendah). Sekunder (dilaporkan): 0,25 bps per malam untuk 2015–2016 dan 2020, dan 0,40 bps per malam untuk 2017–2019.
- Setiap baris hasil mencantumkan `round_trip_cost_bps`, termasuk rata-rata swap per trade.

## 4. Hipotesis, pembanding, dan inferensi

**Hipotesis A (satu-satunya uji konfirmatori).** H3 menghasilkan rata-rata net return positif setelah biaya 1,0× dan swap 0,50 bps per malam pada data 2015–2020.

- H0: rata-rata ≤ 0. H1: rata-rata > 0.
- Inferensi: moving-block bootstrap atas hari UTC (trade ditetapkan ke hari masuknya), blok 5 hari, B = 10.000, seed 42, CI 95% dua sisi.

**Pembanding dan diagnostik** (tidak menjadi gerbang kecuali disebut):

1. **Plasebo arah acak (gerbang).** 500 seed (1 sampai 500, Mulberry32): indeks masuk dan keluar sama dengan H3, arah dipilih acak dengan peluang LONG sama dengan rasio LONG empiris. Ini mengendalikan tren naik emas. Dilaporkan persentil rata-rata H3 di antara 500 plasebo; gerbangnya persentil ≥ 95.
2. **Plateau parameter Ichimoku (dilaporkan, bukan gerbang).** Logika yang sama dengan (7,22,44), (12,30,60), (6,18,36) dan 100 tripel acak (seed 42) dengan Tenkan 5–15, Kijun 18–40, Senkou B 36–80 dan Tenkan < Kijun < Senkou B; displacement sama dengan periode Kijun. Interpretasi ditetapkan sebelum hasil: bila banyak tetangga juga positif, itu tanda ketahanan; bila hanya parameter kanonik yang positif, itu tanda lonjakan yang mencurigakan. Tidak mengubah status.
3. Keluarga horizon H3, H4, H5, H6 (sinyal sama dan tumpang tindih; satu keluarga, bukan empat uji independen).
4. Sisi LONG dan SHORT terpisah (diagnostik; jumlah trade per sisi kecil).
5. Segmen era: 2015–2016, 2017–2019, 2020.
6. Uji stres biaya 1,5× dan 2,0×, dan tarif swap era.
7. Deflated Sharpe gabungan 2015–2025 (deskriptif): N\_trials = 281 (280 screening + 1 uji OOS).

## 5. Aturan keputusan

Status diperiksa berurutan:

1. **INVALID:** uji reproduksi Bagian 8 gagal; pemeriksaan kualitas data (Bagian 7) gagal; kode atau data tidak dipin atau tidak cocok dengan catatan; penyimpangan tidak dicatat; atau run kedua menghasilkan keluaran berbeda.
2. **INCONCLUSIVE-N:** jumlah trade H3 < 50.
3. **CONFIRMED:** semua terpenuhi: (a) rata-rata > 0 dan batas bawah CI 95% > 0 pada biaya 1,0× dan swap 0,50; (b) rata-rata > 0 pada biaya 1,5× (estimasi titik); (c) persentil plasebo arah acak ≥ 95.
4. **NOT CONFIRMED:** rata-rata ≤ 0 pada biaya 1,0× dan swap 0,50.
5. **INCONCLUSIVE-POSITIVE:** selain di atas (rata-rata > 0 tetapi gerbang gagal).

**Implikasi (ditetapkan sebelum hasil):**

- CONFIRMED atau INCONCLUSIVE-POSITIVE: boleh mendaftarkan PREREG-003B (replikasi pada data cadangan 2009–2014 dan studi maju) dengan aturan identik tanpa perubahan parameter. Tidak ada klaim kinerja dan tidak ada trading dengan uang nyata.
- NOT CONFIRMED: garis riset ini ditutup. Tidak ada penyetelan ulang atau pengujian ulang pada data yang sama.
- INCONCLUSIVE-N dan INVALID: dicatat, dan keputusan lanjutan ditetapkan terpisah tanpa bergantung pada arah hasil.

**Aturan henti.** Uji dijalankan tepat satu kali setelah semua prasyarat selesai. Run ulang hanya untuk kegagalan teknis yang keluarannya identik. Tidak ada perubahan Tenkan, Kijun, Senkou B, ADX 18, aturan keluar, H = 3, biaya, atau filter. Seluruh keluaran dipublikasikan apa adanya.

## 6. Daya uji dan makna ekonomi (dihitung dari data seleksi, sebelum melihat data uji)

- 2021–2025: n = 77 (14, 24, 12, 13, 14 per tahun), 47 LONG dan 30 SHORT, simpangan baku per trade 0,5506%, rata-rata |gerak kotor| 44,12 bps, durasi rata-rata 14,91 jam, rata-rata swap 0,338 bps per trade.
- Perkiraan n pada 2015–2020: sekitar 92 (15,4 trade per tahun).
- Peluang batas bawah CI > 0 (pendekatan normal, SE sekitar 0,057%): sekitar 85% jika rata-rata sebenarnya +0,171% (sama dengan seleksi), sekitar 32% jika separuhnya (wajar karena winner's curse), 2,5% jika nol. Gerbang (b) dan (c) menurunkan peluang lulus lebih jauh.
- Makna ekonomi: sekitar 15 trade per tahun × +0,171% ≈ +2,6% per tahun pada notional 1×, atau sekitar +1,3% jika edge separuhnya. Dengan biaya sekitar 5,3 bps terhadap gerak sekitar 44 bps, akurasi arah impas sekitar 56,0% (rumus 50% + biaya / (2 × gerak), dengan asumsi gerak menang dan kalah sama besar).
- Strategi ini jarang bertransaksi. Bahkan bila terkonfirmasi, ia bukan sumber keuntungan besar.

## 7. Pemeriksaan kualitas data (tanpa menampilkan harga)

Sebelum analisis, per tahun dilaporkan: jumlah baris M1 dan bar 4h, jumlah bar per minggu (acuan 2021–2025 sekitar 30,5 bar per minggu), jumlah bar dengan kurang dari 60 baris M1 (di luar bar pembuka dan penutup sesi), gap terpanjang, serta duplikat dan timestamp tidak monoton. Ambang: nol duplikat dan nol timestamp tidak monoton; bar tidak lengkap ≤ 3% dari seluruh bar; tidak ada gap lebih dari 8 jam di luar akhir pekan (Jumat 22:00 sampai Minggu 22:00 UTC) dan hari libur 25 Desember dan 1 Januari. Pelanggaran: INVALID.

## 8. Prasyarat implementasi (RED lebih dulu, tes lama tidak diubah)

Skrip screening hidup di luar repo (`agg_histdata.mjs` dan `explore_5y_4assets.mjs`). Studi ini hanya sah jika keduanya masuk ke repo dan terbukti setara:

1. Adapter HistData Generic ASCII M1 dan agregator 4h masuk ke repo, dengan tes: EST ke UTC, batas bucket, bar parsial, volume 0, duplikat dan non-monoton, batas tahun.
2. **Uji reproduksi data:** agregator di repo menghasilkan `XAUUSD-4h-5y.csv` dari lima zip 2021–2025 yang identik byte per byte (SHA-256) dengan berkas yang dipakai screening. Hash dicatat.
3. **Uji reproduksi hasil:** runner di repo menghasilkan hasil H3 yang sama pada 2021–2025: n = 77; 14/24/12/13/14 per tahun; 47 LONG dan 30 SHORT; rata-rata +0,1709%; simpangan baku per trade 0,5506%; rata-rata swap 0,338 bps; CI sama dengan laporan screening; dan daftar trade identik (hash).
4. Tarif swap dapat diatur per era (primer 0,50 bps per malam; sekunder tarif era), dengan tes.
5. Generator plasebo, bootstrap blok-hari, pemeriksaan kualitas data, dan format laporan dalam persen.
6. Penjaga run: working tree bersih; tag `prereg-003-locked` dan hash dokumen cocok; `prereg-003-data-lock.json` valid; identitas data cocok; commit kode memenuhi Bagian 1; penolakan run kedua dengan keluaran berbeda; satu baris `run_log.jsonl` per run.

Butir 2 dan 3 harus lulus sebelum data 2015–2020 dimuat. Jika gagal, studi dihentikan dengan status INVALID.

## 9. Penguncian dan persetujuan

1. Pemilik membaca dan menyetujui dokumen ini, lalu menyatakan persetujuan beserta tanggal.
2. Berkas diekspor sebagai Markdown tanpa perubahan isi, disimpan sebagai `research/preregistration/PREREG-003.md`, di-commit dengan tag `prereg-003-locked`. Draf lama yang belum di-commit tidak dipakai.
3. Prasyarat Bagian 8 diselesaikan memakai data 2021–2025.
4. Pemilik mengunduh berkas HistData 2015–2020, menghitung SHA-256 zip dan CSV tanpa membuka isinya, membaca syarat penggunaan HistData, dan menyatakan tertulis bahwa data itu belum pernah dibuka atau dihitung.
5. `prereg-003-data-lock.json` (hash data, hash dokumen ini, commit kode) di-commit. Baru setelah itu run tunggal boleh dijalankan.

## 10. Batas klaim

Hasil apa pun bukan jaminan kinerja finansial dan bukan nasihat investasi. CONFIRMED hanya berarti strategi ini lolos satu uji out-of-time dengan ketentuan di atas. Penggunaan hasil untuk trading dengan uang nyata berada di luar lingkup proyek ini. Syarat penggunaan HistData harus dibaca pemilik; saya belum membacanya.
