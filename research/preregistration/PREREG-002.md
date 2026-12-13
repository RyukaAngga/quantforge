# QuantForge: Pre-Registration Studi 2 (PREREG-002)

*DRAFT v1.0 · disusun 7 Desember 2026 · menunggu persetujuan pemilik. Menjadi final setelah di-commit ke git, dan hash SHA-256 berkasnya dicatat di `holdout_lock_002.json`. Setelah final, isinya tidak boleh diubah tanpa membuat versi baru beserta alasannya.*

## 0. Hubungan dengan PREREG-001

- PREREG-001 (tag `prereg-001-locked`, SHA-256 berkas `0ee8a76e48e8cc025304f5db3f13d55791ab9fe7115ddc4b699a07c183336620`) berstatus DEV-NOT-PROCEED. Hold-out tidak dibuka (`unlock_count = 0`).
- Seluruh ketentuan PREREG-001 berlaku tanpa perubahan, kecuali yang ditandai **BARU** atau **DIUBAH** di dokumen ini. Itu mencakup data dan jendela DEV, definisi kandidat, label, dan biaya, jadwal 36 fold, aturan seleksi, bootstrap blok-hari, uji stres biaya, dan pemeriksaan kesehatan pipeline.
- PREREG-001 tidak diubah oleh dokumen ini.

## 1. Latar belakang, hipotesis, dan prior

**Temuan PREREG-001 (DEV).** Model belajar kapan gerak harga besar, bukan ke arah mana. Tingkat menang naik dari 17,11% (desil terendah) ke 31,21% (desil tertinggi), tetapi net return rata-rata datar di sekitar -0,12% pada semua desil. Arah acak pada match yang sama menghasilkan hasil yang sama dengan model (selisih -0,0002 poin persen). Net return rata-rata -0,1198% hampir sama dengan biaya round-trip sekitar 0,12%, jadi keuntungan kotor rata-rata mendekati nol.

**Hipotesis.** Proporsi volume taker-buy pada setiap candle (aliran order) memuat informasi arah yang tidak ada pada 21 fitur candle sebelumnya, sehingga seleksi System 2 pada horizon 15 menit menghasilkan net return positif setelah biaya.

- **H0:** menambahkan fitur aliran order tidak menghasilkan net return positif, atau tidak lebih baik dari pipeline 21 fitur dan dari arah acak.
- **H1:** net return rata-rata positif, dan lebih baik dari pipeline 21 fitur serta dari arah acak, secara konsisten pada data out-of-sample.

**Syarat impas, dijelaskan sebelum hasil dibaca.** Jika trade terpilih rata-rata bergerak sejauh `m` bps dan arahnya benar dengan peluang `p`, keuntungan kotor rata-rata kira-kira `(2p - 1) x m`. Dengan biaya round-trip sekitar 12 bps, impas membutuhkan `p = 50% + 12 / (2m)`. Contoh ilustratif (asumsi gerak menang dan kalah sama besar; nilai `m` sebenarnya dilaporkan dari data):

| Rata-rata gerak trade terpilih (`m`) | Akurasi arah minimum untuk impas |
| :-- | :-- |
| 30 bps (0,30%) | 70,0% |
| 50 bps (0,50%) | 62,0% |
| 80 bps (0,80%) | 57,5% |
| 120 bps (1,20%) | 55,0% |

Artinya, akurasi arah yang jauh di bawah 80% sekalipun sudah sangat sulit dicapai di pasar yang likuid. Karena itu keberhasilan studi ini diukur dengan net return setelah biaya, bukan akurasi.

**Prior.** Peluang hasil negatif tinggi. Studi ini dijalankan karena alatnya sudah ada, pertanyaannya satu dan terisolasi, dan hasil negatif yang bersih adalah hasil riset yang sah.

## 2. Data

- **DEV (sama dengan PREREG-001):** `dataset_identity_raw` `56530593f9961ab437257ae039f7c198b75a0fd35d6dd5a18ce06bd3fab732bd`, 21 CSV, jendela analisis 2024-11-01T00:00:00Z sampai 2026-07-31T00:00:00Z (eksklusif), embargo 31 Juli 2026, 36 fold.
- **DEV bukan sampel murni.** DEV sudah dipakai untuk PREREG-001 (satu uji utama dan beberapa uji eksploratori) dan, menurut laporan Antigravity, untuk uji 90 hari terhadap puluhan strategi serta demo replay konteks. Hipotesis studi ini juga dipilih setelah melihat hasil PREREG-001. Karena itu hasil DEV hanya berfungsi sebagai penyaring (PROCEED atau STOP) dan tidak pernah menjadi klaim konfirmasi.
- **Kolom yang baru dipakai:** taker buy base asset volume dan taker buy quote asset volume (indeks 9 dan 10 pada baris kline). Menurut `ignored_columns` pada manifest, kolom ini diabaikan oleh seluruh pipeline sampai sekarang, sehingga belum pernah dihitung menjadi fitur atau dianalisis pada data DEV.
- **Hold-out:** tiga CSV yang sama dengan PREREG-001 (hash pada Bagian 2.2 dokumen itu). Hold-out dibuka paling banyak **sekali dalam seluruh program**, oleh satu studi saja.
- **Sampel maju (disarankan, tidak wajib):** bulan setelah 2026-10 (mulai 2026-11) disegel oleh pemilik dengan cara yang sama dan tidak dianalisis di studi ini. Dicadangkan untuk konfirmasi lanjutan.

## 3. Perubahan terhadap PREREG-001

### 3.1 BARU: fitur aliran order

Dua fitur kanonik yang sebelumnya dibuang karena kline tidak memuat data transaksi per sisi kini dihitung dari kolom taker-buy:

- `buy_volume_ratio` = taker buy base volume / volume.
- `volume_imbalance` = (2 x taker buy base volume - volume) / volume.

Keduanya dinormalisasi z-score masa lalu murni seperti fitur lain. Bar dengan volume 0 dianggap tidak valid (`INVALID_FEATURES`).

### 3.2 BARU: set fitur `candle-flow-v1.0.0`

23 fitur kanonik penuh: 21 fitur `candle-ohlcv-stats-v1.0.0` ditambah `buy_volume_ratio` dan `volume_imbalance`. Set 21 fitur dan set `ohlcv-only-v1.0.0` (10 fitur) tetap tersedia sebagai pembanding.

### 3.3 Tidak berubah

Model (`LogisticMetaModel`, `RidgeReturnModel`), hiperparameter tetap, biaya (fee 5 bps dan slippage 1 bps per sisi), kandidat System 1, label `open[i+1]` ke `open[i+1+H]`, aturan seleksi (10% skor tertinggi dari sampel latih fold itu sendiri, ABSTAIN pada konflik), pembanding seleksi acak dan arah acak, bootstrap blok-hari, dan format pelaporan persen.

### 3.4 DIUBAH: horizon

Horizon utama tunggal tetap `H = 15`. Horizon eksploratori: `5` dan `60`. Horizon `1` tidak dipakai, karena base rate-nya sangat timpang pada PREREG-001.

### 3.5 BARU: diagnostik deskriptif (bukan kriteria)

Dilaporkan dalam persen: rata-rata keuntungan kotor per trade terpilih (sebelum biaya), persentase trade terpilih dengan keuntungan kotor positif (akurasi arah) dengan CI 95%, rata-rata gerak mutlak `m`, akurasi arah impas `50% + 12 / (2m)` yang dihitung dari data, dan selisih antara akurasi arah aktual dengan akurasi arah impas.

## 4. DIUBAH: aturan keputusan DEV

Hasil DEV memutuskan salah satu dari tiga status. Hasil DEV tidak pernah menjadi klaim konfirmasi.

**Kriteria (biaya 1,0x, estimasi dan CI 95% blok-hari seperti PREREG-001):**

1. `Rbar_sel > 0` dan batas bawah CI 95% > 0.
2. `Rbar_sel - Rbar_seleksi-acak > 0` dengan batas bawah CI 95% > 0.
3. `Rbar_sel - Rbar_arah-acak > 0` dengan batas bawah CI 95% > 0 (keterampilan arah).
4. `Rbar_sel(23 fitur) - Rbar_sel(21 fitur) > 0` dengan batas bawah CI 95% > 0, pada fold, hari, dan seleksi yang sama (nilai tambah aliran order). Ini diperkuat dari estimasi titik pada PREREG-001.
5. Minimal 60% fold positif (fold dengan minimal 30 trade terpilih).
6. `Rbar_sel` pada biaya 1,5x > 0 (estimasi titik).
7. Jumlah trade terpilih >= 2.000.
8. Semua pemeriksaan kesehatan pipeline (Bagian 5) lulus.

**Status DEV:**

- **PROCEED:** kriteria 1 sampai 8 semuanya terpenuhi. Hold-out boleh dibuka sesuai Bagian 6.
- **STOP-DIRECTIONAL:** kriteria 3, 4, 7, dan 8 terpenuhi, tetapi kriteria 1 gagal. Artinya aliran order tampak menambah informasi arah, namun tidak cukup menutup biaya. Hold-out tidak dibuka. Temuan dicatat sebagai hasil DEV yang belum terkonfirmasi, dan tindak lanjutnya (misalnya skenario biaya lebih rendah atau horizon lain) harus didaftarkan terpisah dan diuji pada data baru.
- **STOP-NULL:** selain di atas. Hold-out tidak dibuka, dan tidak ada penyetelan ulang pada DEV untuk mencoba lagi dengan klaim yang sama.

Kriteria 1 sampai 4 digabung dengan logika semua-harus-terpenuhi, sehingga keputusan gabungan tidak lebih longgar dari satu uji tunggal.

## 5. Pemeriksaan kesehatan pipeline

Semua harus lulus sebelum hasil edge dibaca. Yang berasal dari PREREG-001 (identitas dataset, zero-leakage tingkat model, determinisme, cakupan prediksi, label-shuffle null, base rate) berlaku lagi. Tambahan:

1. **Reproduksi PREREG-001.** Setelah kode berubah, menjalankan ulang tahap utama PREREG-001 (21 fitur, H = 15) harus menghasilkan nilai identik: `predictions_sha256` LONG `b2c7e21bc6db4f35b66611c7b0c596fe6603c42a99b09a6ae0daea95a32ace7e`, SHORT `1ce57ca5ee0a6bb6d0f391abaf4c4e5a9f0a09b2e6ede22454c71f23e601207b`; `fold_manifest_hash` LONG `2e47e4f4297d9ea2f4562158ffa7dd25d8cb3a1797c557fe046047adfa6e5870`, SHORT `5c5001f6b7d65a58fb05dd869446cd5b9aecd8859c8355ad2759a088ea65c715`. Jika berbeda, perubahan kode merusak pipeline lama dan studi dihentikan.
2. **Validitas fitur aliran.** `buy_volume_ratio` berada di \[0, 1\], `volume_imbalance` di \[-1, 1\], tidak ada NaN, dan jumlah bar volume 0 sama dengan hasil laporan kualitas data.
3. **Plasebo aliran (flow-shuffle).** Nilai kedua fitur aliran diacak antar bar dalam blok minimal 61 bar (seed tetap) sebelum normalisasi dan pelatihan, lalu seluruh pipeline dijalankan. Selisih terhadap pipeline 21 fitur tidak boleh positif signifikan (batas bawah CI 95% <= 0). Jika plasebo menunjukkan keuntungan signifikan, ada artefak pada pipeline dan status menjadi INVALID.
4. **Efek minimum terdeteksi.** Uji planted-signal (+2, +5, +10, +20, +40 bps, 20 seed per tingkat) diulang pada pipeline 23 fitur dan hasilnya dilaporkan sebelum membaca hasil edge.

## 6. DIUBAH: protokol hold-out dan status akhir

Berlaku seperti Bagian 9 PREREG-001 dengan tambahan:

1. **Kunci terpisah.** `holdout_lock_002.json` mengikat dokumen ini lewat `preregistration_sha256`, dengan berkas hold-out yang sama. `holdout_lock.json` milik PREREG-001 tidak diubah. Runner menolak membuka hold-out jika salah satu kunci memiliki `unlock_count > 0`, dan setelah satu kunci dibuka, kunci yang lain dianggap INVALID.
2. **Pernyataan pemilik sebelum unlock.** Pemilik mencocokkan hash CSV hold-out yang dihitung ulang di media luar dengan daftar di kunci, dan menyatakan tertulis bahwa berkas tidak pernah dibuka sebelumnya dan tidak ada salinan lain. Tanpa pernyataan itu, hold-out tidak dibuka.
3. **Status akhir (diperiksa berurutan):** INVALID, lalu INCONCLUSIVE (trade terpilih < 500 atau pengecualian data > 20%), lalu SUPPORTED (kriteria 1 sampai 6 terpenuhi pada hold-out dengan 6 blok 15 hari seperti PREREG-001), lalu NOT SUPPORTED (trade >= 500 dan batas atas CI 95% dari `Rbar_sel` <= 0, atau batas atas CI selisih terhadap arah acak <= 0), selain itu INCONCLUSIVE.

## 7. Prasyarat implementasi (Phase 5.3)

Sebelum run pertama, harus tersedia dan lulus tes (RED lebih dulu):

- Ekstensi skema `CanonicalCandleEvent` dengan dua field opsional taker-buy (kompatibel mundur), pemetaan di `ExchangeKlineCsvAdapter`, dan pembaruan `ignored_columns` pada manifest.
- Perhitungan `buy_volume_ratio` dan `volume_imbalance` dari field candle ketika data transaksi tidak ada.
- Preset fitur `candle-flow-v1.0.0`, tercatat di `feature_set_version`, `model_id`, dan `fold_manifest_hash`.
- Plasebo aliran, perbandingan berpasangan 23 fitur lawan 21 fitur, diagnostik Bagian 3.5, mesin keputusan tiga status, dan pemeriksaan dua kunci.
- Bukti reproduksi PREREG-001 (Bagian 5, butir 1) pada kode final.

Perubahan menyentuh area terlindungi Phase 1, 3, dan 5.2a, sehingga mengikuti prosedur yang sama: RED lebih dulu, tes lama tidak diubah, tag baru, verifier. Jika implementasi memaksa penyimpangan dari dokumen ini, penyimpangan dicatat sebelum run. Penyimpangan pada definisi utama membuat dokumen versi baru.

## 8. Penguncian dan persetujuan

1. Pemilik membaca dan menyetujui dokumen ini, lalu menyatakan persetujuan beserta tanggal.
2. Berkas disimpan sebagai `research/preregistration/PREREG-002.md` hasil ekspor Markdown tanpa perubahan isi, di-commit dengan tag `prereg-002-locked`.
3. SHA-256 berkas dicatat di `holdout_lock_002.json` dan di-commit.
4. Analisis pertama baru boleh dijalankan setelah itu.

## 9. Batas klaim

- Hasil studi ini bukan jaminan kinerja finansial dan bukan nasihat investasi. Hasil STOP-NULL yang bersih adalah hasil riset yang sah.
- Lisensi data mengizinkan riset pribadi non-komersial. Penggunaan hasil untuk trading dengan uang sungguhan di luar lingkup proyek ini dan tidak dicakup jelas oleh syarat data.
