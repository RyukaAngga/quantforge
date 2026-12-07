# QuantForge: Pre-Registration Studi 1 (PREREG-001)

*DISETUJUI PEMILIK v1.1 · disusun 6 Desember 2026 · disetujui pemilik 7 Desember 2026 (v1.0 disetujui lebih dulu; v1.1 memperjelas hiperparameter, blok hold-out, hash CSV, daftar fitur, dan format persen). Dokumen ini menjadi final setelah di-commit ke git, dan hash SHA-256 berkasnya dicatat di `holdout_lock.json`. Setelah final, isinya tidak boleh diubah tanpa membuat versi baru beserta alasannya.*

## 1. Tujuan dan cara mengukur keberhasilan

**Pertanyaan riset.** Apakah System 2 (model logistik dan ridge lokal), yang memilih kandidat dari System 1 (pola harga U-D-N), menghasilkan rata-rata net return per trade yang positif dan lebih baik dari pembanding sederhana, setelah biaya round-trip sekitar 12 bps, pada data yang tidak dipakai untuk melatih model?

- **H0:** pemilihan oleh System 2 tidak menghasilkan net return rata-rata yang positif, atau tidak lebih baik dari pemilihan acak.
- **H1:** net return rata-rata positif dan lebih baik dari pembanding, secara konsisten pada data out-of-sample.

**Tentang target akurasi di atas 80%.** Tujuan pemilik adalah prediksi yang sangat akurat. Itu tidak dipakai sebagai kriteria keberhasilan studi ini, karena tiga alasan:

1. Dengan biaya 12 bps, sebagian besar pergerakan 15 menit kemungkinan tidak melampaui biaya. Model yang hampir selalu menjawab tidak masuk bisa mencapai akurasi tinggi tanpa keuntungan sama sekali.
2. Win rate tinggi tidak menjamin untung jika kerugian rata-rata lebih besar dari keuntungan rata-rata.
3. Akurasi yang sangat tinggi pada pasar yang likuid lebih sering menandakan kebocoran data atau overfitting daripada kemampuan prediksi nyata.

Keberhasilan diukur dengan **net return per trade setelah biaya**. Akurasi, win rate, AUC, dan metrik lain dilaporkan sebagai deskriptif, bukan kriteria.

## 2. Data dan identitasnya

- **Sumber:** arsip publik Binance Vision (data.binance.vision), kline 1 menit BTCUSDT spot, berkas bulanan.
- **Syarat penggunaan:** Binance Vision Dataset Terms v1.0 (26 Agustus 2026), lisensi CC BY-NC-SA 4.0. Penggunaan: riset pribadi non-komersial. Data mentah tidak disimpan di repo dan tidak dipublikasikan.
- **Instrumen dan interval:** `BTC/USDT`, `1m`.

### 2.1 DEV

Berkas DEV: 21 CSV, 2024-11 sampai 2026-07, total 918.720 bar. Hasil laporan kualitas data (tanpa harga): 0 gap, 0 bar `volume = 0`, 0 bar `trade_count = 0`, 0 lonjakan |log return| di atas 5% per menit, 0 ketidakcocokan `close_time`. Satuan timestamp: MS untuk 2024-11 dan 2024-12, US sejak 2025-01.

`dataset_identity_raw` DEV: `56530593f9961ab437257ae039f7c198b75a0fd35d6dd5a18ce06bd3fab732bd`

**Jendela analisis DEV:** 2024-11-01T00:00:00Z sampai 2026-07-31T00:00:00Z (eksklusif), yaitu 637 hari atau 917.280 bar. Hari terakhir (31 Juli 2026, 1.440 bar) adalah **embargo**: tidak dipakai sebagai kandidat, label, pelatihan, maupun evaluasi. Bar embargo hanya boleh menjadi masukan lookback fitur ketika hold-out dievaluasi.

| Berkas CSV | SHA-256 mentah |
| :-- | :-- |
| BTCUSDT-1m-2024-11.csv | `46f6b1b621e5ed46672db6ccd12f36060adb7ebc0a7278fba3a7428fbe6c2b97` |
| BTCUSDT-1m-2024-12.csv | `7cf556546979e804f56f875768903ac32db2f9d2ece06551578d9e34ef3b5a03` |
| BTCUSDT-1m-2025-01.csv | `591e74443aed0082ecd473dd10239ecbc2c671ae19a5227712f4f50aa58632ba` |
| BTCUSDT-1m-2025-02.csv | `d3abe94ec3a74b90eb7e213170991c56051651eca7a25cf1429bdd06e8d78083` |
| BTCUSDT-1m-2025-03.csv | `0a89efd39f42d3037040231663d4547250879a1d03a735ee0c9ce29dc85aaf89` |
| BTCUSDT-1m-2025-04.csv | `26a6535344615f22b31af5b5976540774a32857180acbca599686e10ccb78695` |
| BTCUSDT-1m-2025-05.csv | `634e722b6aa0eb43b72de1f5dac00d299cc16f146e2d032fd4350b15d16b9c5b` |
| BTCUSDT-1m-2025-06.csv | `09f7c90b7bf016b535a3b4f4ac66d07e30ed401d7bc8521831824fa7f6e17336` |
| BTCUSDT-1m-2025-07.csv | `21de2bd2085b0186e474124d3b47a3cbd0de243cbd86a7be12c408855b063c80` |
| BTCUSDT-1m-2025-08.csv | `75726020d6f2952b609b4cc94f984c4f972b5fa45be2fb78780c14569a447c6d` |
| BTCUSDT-1m-2025-09.csv | `a9f8f83961415c5d7e454766f9772db8cd0517e90bb164fe800cbd610462bf19` |
| BTCUSDT-1m-2025-10.csv | `619b4fb19bdb08d4c5dd75e20a39b73889f583a95d72d3589545da240fa0513a` |
| BTCUSDT-1m-2025-11.csv | `6c8c6e070a52c94f44714d6eef9d5bb724a4a9effd257d77390acf0b9b715268` |
| BTCUSDT-1m-2025-12.csv | `d6fc5c1312ac1e04a8926775db247a769fb54f2f204456ba00ef6904dde5efd2` |
| BTCUSDT-1m-2026-01.csv | `c0e8f1efcef02f5cfde516f7561037617dc4ec466ebf0b43d0eb9a5cdbb4eaf0` |
| BTCUSDT-1m-2026-02.csv | `ecafae368ecb435939a378bca1feaee03752bfdc5b257543ac5dc583f0ae2fa2` |
| BTCUSDT-1m-2026-03.csv | `08629f220b2ddedf40438c5267ba482f9447ab08f595538cb97da1f0ff245bab` |
| BTCUSDT-1m-2026-04.csv | `a1ed4e71efee88cc2aaa014f3ef2f9de47224e87ed64d84be631a6034e899a47` |
| BTCUSDT-1m-2026-05.csv | `6d804daafd396cf7714830b369ba5a9dacf264979b353d988b2fc6685fbe1b3d` |
| BTCUSDT-1m-2026-06.csv | `db449105339f695657d674f8831a0595a8f5f19bbc5750268e0670ba56a72c03` |
| BTCUSDT-1m-2026-07.csv | `a5d6c63a4116da9f33a739ff0a772e9d0d5b433be5e6c1010bf6822c6c27722c` |

### 2.2 HOLD-OUT (disegel)

Periode: 2026-08-01T00:00:00Z sampai 2026-11-01T00:00:00Z (eksklusif), tiga bulan. Berkas disimpan terpisah di media luar dan tidak pernah diberikan kepada agen AI sebelum protokol pada bagian 9 dijalankan. Hash berkas zip dari sumber:

| Berkas zip | SHA-256 |
| :-- | :-- |
| BTCUSDT-1m-2026-08.zip | `acab442e02745177063031d402929703ae983715010064b40cf811c4beb843d4` |
| BTCUSDT-1m-2026-09.zip | `7a021fb5981cfdb1a56457d68fa81360ab27350c981ddfe63112b2322df44b56` |
| BTCUSDT-1m-2026-10.zip | `17168f260306752e39177a6c038bb8952f52bf08ff20e36d8da6068732621f1c` |

Hash CSV hasil ekstraksi (BTCUSDT-1m-2026-08.csv, BTCUSDT-1m-2026-09.csv, BTCUSDT-1m-2026-10.csv) dihitung pemilik pada media luar sebelum penguncian, tanpa membuka isinya, dan nilainya: 2026-08 = eeae500451e4297645b7252c776f967d03670a942fbc51c6c1566021a7977f6e; 2026-09 = acd1955d3dadabe06dbd484ebb69524eff6d9d1309af08096aebaa49cf96eafb; 2026-10 = df29717fe8088a46a29a65ff6c3a5acd711f0a74fe9a8967b90bf3aa48adb28b. Hash dan nama berkasnya dicatat di `holdout_lock.json`.

## 3. Definisi

- **Kandidat (System 1):** simbolisasi terner U-D-N dari log return dengan ambang `k = 0.5` kali simpangan baku masa lalu (`K = 20`, penyebut `K-1`, hanya bar sebelumnya). Pola: `DNN`, `UDU`, `UNU`, `UUD`. Setiap kemunculan pola menghasilkan dua kandidat, LONG dan SHORT.
- **Horizon utama (tunggal):** `H = 15` bar (15 menit). Horizon `1`, `5`, `60` adalah eksplorasi.
- **Fitur:** varian `candle-ohlcv-stats-v1.0.0`, yaitu 21 dari 23 fitur kanonik (tanpa `buy_volume_ratio` dan `volume_imbalance`, karena kline tidak memuat data transaksi per sisi). Komposisi: 2 fitur arah, 7 fitur pola System 1 (pattern\_length, u\_count, d\_count, n\_count, u\_ratio, d\_ratio, n\_ratio), 8 fitur OHLCV, dan 4 fitur statistik candle (vwap, vwap\_deviation, trade\_count, average\_trade\_size). Fitur aktif yang bernilai tidak valid (warmup, input tidak valid) membuat kandidat dikecualikan dengan alasan `INVALID_FEATURES`, tidak diubah menjadi nol.
- **Harga eksekusi dan label:** entry di `open[i+1]`, exit di `open[i+1+H]`. Label valid hanya jika seluruh candle dari `i` sampai `i+1+H` kontigu (`DATA_GAP` jika tidak).
- **Biaya:** fee taker 5 bps per sisi, slippage tetap 1 bps per sisi, `latency_slippage_bps = 0`. Round-trip sekitar 12 bps. Net return dihitung dengan `computeExecutableNetReturn` (fee pada harga fill, per unit notional).
- **Label meta:** `M = 1` jika net return > 0. **Target ridge:** log return kotor searah hipotesis.
- **Model:** `LogisticMetaModel` dan `RidgeReturnModel`, hiperparameter tetap sesuai `StatisticalEngineConfig` pada commit yang di-pin (nilai persis tercatat dalam `engine_config_hash`; saat penguncian dicocokkan: logistic lambda 1.0, learning rate 0.1, iterasi maksimum 1000, toleransi 1e-6, ridge lambda 1.0, seed 42). Tidak ada penyetelan hiperparameter pada studi ini.

## 4. Evaluasi walk-forward (DEV)

Expanding window satu arah (latih di masa lalu, uji di masa depan), memakai `ExpandingWalkForward`.

| Parameter | Nilai |
| :-- | :-- |
| `min_train_candles` | 129.600 (90 hari) |
| `val_window_candles` | 21.600 (15 hari) |
| `max_horizon` | 60 (jadwal fold sama untuk semua horizon) |
| purge | `H + 1` (61 untuk jadwal bersama) |
| `min_train_samples` | 2.300 |
| Bar jendela analisis | 917.280 |
| Awal validasi pertama | indeks 129.661 |
| Jumlah fold | 36 (ke-36 berakhir di indeks 907.260; 10.019 bar sisa di ekor tidak dievaluasi) |
| Periode OOS total | 777.600 bar, 540 hari |

Perkiraan jumlah kandidat (diverifikasi saat run, bukan klaim): sekitar 14% bar menjadi match, jadi sekitar 109 ribu kandidat per arah pada periode OOS, dan sekitar 10 ribu terpilih per arah.

## 5. Aturan seleksi

Untuk setiap fold `f`, dan setiap arah secara terpisah:

1. Latih model pada sampel latih fold `f`.
2. Hitung `p_meta` pada **sampel latih fold itu sendiri**. Ambang `tau_f` adalah kuantil ke-90 dari skor tersebut (`q = 10%`).
3. Kandidat validasi dengan `p_meta ≥ tau_f` terpilih.

Tidak ada ambang absolut dan tidak ada informasi dari fold lain atau dari masa depan. Prediksi ridge hanya diagnostik sekunder. **Konflik:** jika kedua arah dari match yang sama terpilih, keduanya ditolak (ABSTAIN), dan jumlahnya dilaporkan. Trade yang tumpang tindih diperbolehkan (tanpa batas modal, mengikuti kontrak Fase 6), dan jumlah posisi bersamaan maksimum dilaporkan. Fraksi terpilih aktual per fold dilaporkan sebagai diagnostik drift (idealnya dekat 10%).

## 6. Metrik utama dan inferensi

- **Metrik utama:** `Rbar_sel` = rata-rata net return per trade dari seluruh kandidat terpilih yang tidak di-abstain pada seluruh periode OOS, digabung dua arah. Ini satu uji tunggal.
- **Interval kepercayaan:** moving-block bootstrap atas hari kalender UTC, blok 5 hari, `B = 10.000`, seed 42. Statistiknya total net return dibagi jumlah trade pada sampel ulang; hari tanpa trade menyumbang nol trade. Interval dua sisi 95% (persentil 2,5 dan 97,5). Selisih terhadap pembanding dihitung berpasangan pada sampel hari yang sama.
- **Konsistensi lintas fold:** persentase fold dengan rata-rata net return positif, hanya dari fold dengan minimal 30 trade terpilih.

**Format pelaporan dalam persen.** Semua hasil dilaporkan dalam persen agar mudah dibaca (1 bps = 0,01%): net return per trade (misalnya +0,03% per trade), biaya round-trip (sekitar 0,12%), persentase fold atau blok yang positif, dan persentase kandidat yang terpilih. Selisih terhadap pembanding dilaporkan dalam poin persen. **Tingkat keberhasilan** dilaporkan sebagai persentase trade terpilih yang untung setelah biaya (precision), lengkap dengan interval kepercayaan, berdampingan dengan persentase kelas mayoritas (base rate) dan hasil pembanding acak. Tabel kalibrasi per desil membandingkan rata-rata `p_meta` dengan persentase trade untung sebenarnya, supaya angka probabilitas model dapat dipercaya atau ditolak. Akurasi, win rate, dan AUC ikut dilaporkan dalam persen sebagai deskriptif, bukan kriteria keputusan.

## 7. Pembanding wajib

Semua memakai label, biaya, jadwal fold, dan kandidat yang sama.

1. **Seleksi acak:** per fold dan arah, pilih subset acak dari kandidat validasi dengan jumlah yang sama dengan seleksi model. 100 seed (1 sampai 100), nilai pembanding adalah rata-rata dari 100 seed.
2. **Arah acak:** pada match yang sama dengan seleksi model, arah dipilih acak. 100 seed, rata-rata dari 100 seed.
3. **Baseline OHLCV-only:** pipeline yang sama dengan varian fitur `ohlcv-only-v1.0.0` (10 fitur: `direction_long`, `direction_short`, dan 8 fitur OHLCV berikut: log\_return, momentum, relative\_body, relative\_lower\_wick, relative\_range, relative\_upper\_wick, rolling\_volatility, volume\_ratio).
4. **Referensi (bukan kriteria):** setiap kandidat System 1 tanpa filter; System 2 pada setiap bar dengan stride `H` (ablation System 1). Tanpa filter secara struktural mendekati nol dikurangi biaya, jadi bukan pembanding yang bermakna.

## 8. Aturan keputusan DEV (PROCEED atau STOP)

Hasil DEV hanya memutuskan membuka hold-out atau berhenti. Hasil DEV tidak pernah menjadi klaim konfirmasi.

**PROCEED hanya jika semua terpenuhi (biaya 1,0×):**

1. `Rbar_sel > 0` dan batas bawah CI 95% > 0.
2. `Rbar_sel − Rbar_seleksi-acak > 0` dengan batas bawah CI 95% > 0.
3. `Rbar_sel − Rbar_arah-acak > 0` dengan batas bawah CI 95% > 0.
4. `Rbar_sel − Rbar_OHLCV-only > 0` (estimasi titik).
5. Minimal 60% fold bernilai positif (fold dengan minimal 30 trade).
6. `Rbar_sel` pada biaya 1,5× > 0 (estimasi titik).
7. Jumlah trade terpilih ≥ 2.000.
8. Semua pemeriksaan kesehatan pipeline (bagian 10) lulus.

Jika ada yang gagal: **STOP**. Hasilnya dicatat sebagai DEV-NOT-PROCEED, hold-out tetap tersegel, dan tidak ada penyetelan ulang pada DEV untuk mencoba lagi dengan klaim yang sama. Studi baru harus didaftarkan terpisah dan, bila perlu, diuji pada data baru.

## 9. Protokol hold-out dan status akhir

1. Hold-out dibuka **tepat sekali**, hanya setelah PROCEED, kode analisis akhir ter-commit dan ditag, dan tidak ada perubahan lagi.
2. Pemilik memasang media penyimpanan, menyalin tiga zip, mencocokkan hash dengan bagian 2.2, mengekstrak, lalu memberi tahu path baru. Setelah selesai, data dihapus dari komputer kerja.
3. Laporan kualitas data (aturan yang sama dengan DEV) dijalankan lebih dulu pada hold-out. Aturan zona pengecualian: kandidat dikecualikan jika ada bar anomali (gap, `volume = 0`, `trade_count = 0`) dalam 1.500 bar sebelumnya. Jika kandidat yang dikecualikan lebih dari 20%, status akhir otomatis INCONCLUSIVE.
4. Satu model beku dilatih pada seluruh jendela analisis DEV (hanya kandidat yang seluruh jendela labelnya berakhir sebelum 2026-07-31T00:00:00Z), dengan hiperparameter yang sama. Ambang seleksi memakai aturan bagian 5 pada sampel latih model itu. Model dievaluasi satu kali pada kandidat hold-out. Untuk kriteria 5 (konsistensi), hold-out dibagi menjadi 6 blok berurutan berisi 21.600 bar (15 hari) mulai 2026-08-01T00:00:00Z; blok ke-6 diperpanjang sampai akhir hold-out. Kriteria terpenuhi jika minimal 60% blok yang punya minimal 30 trade terpilih bernilai positif.
5. `unlockHoldout` dipanggil dengan hash pre-registration wajib (runner menolak tanpa itu), pada working tree bersih, setelah hash CSV hold-out hasil ekstraksi dicocokkan dengan daftar di holdout\_lock.json.

**Status akhir (diperiksa berurutan):**

1. **INVALID:** pemeriksaan kebocoran gagal, kualitas data melanggar ketentuan, hold-out terbuka lebih dari sekali, run pada working tree kotor, atau penyimpangan yang tidak dicatat.
2. **INCONCLUSIVE:** jumlah trade terpilih < 500, atau pengecualian data > 20%.
3. **SUPPORTED:** kriteria 1 sampai 6 bagian 8 terpenuhi pada hold-out dengan jumlah trade ≥ 500.
4. **NOT SUPPORTED:** jumlah trade ≥ 500 dan (batas atas CI 95% dari `Rbar_sel` ≤ 0, atau batas atas CI 95% dari selisih terhadap seleksi acak ≤ 0).
5. **INCONCLUSIVE:** selain di atas.

## 10. Uji stres dan kesehatan pipeline

**Uji stres biaya** (hanya mengubah biaya evaluasi pada trade yang sama; model dan label tetap dilatih pada biaya 1,0×): pengali round-trip 0,5×, 1,0×, 1,5×, 2,0×; tambahan `latency_slippage_bps` +1, +2, +5 per sisi.

**Pemeriksaan kesehatan pipeline** (dipisahkan dari kriteria edge; semua harus lulus sebelum hasil edge dibaca):

- Pemeriksaan identitas: `dataset_identity_raw` DEV sama dengan nilai di bagian 2.1.
- Tes kebocoran tingkat model (mutasi data masa depan tidak mengubah bobot dan prediksi) lulus pada kode run.
- Dua run identik menghasilkan hash dan prediksi identik.
- Invarian cakupan prediksi (kandidat terprediksi dan tidak terprediksi saling lepas dan lengkap) terpenuhi.
- Label-shuffle null (blok minimal 61 bar) pada fitur nyata tidak menghasilkan edge (di bawah toleransi yang ditetapkan sebelum run).
- Planted signal pada volatilitas data nyata (kekuatan +2, +5, +10, +20, +40 bps per kandidat, 20 seed per tingkat) menentukan efek minimum yang terdeteksi (MDE). Hasilnya dilaporkan sebelum membaca hasil edge. MDE tidak mengubah kriteria, hanya menjelaskan daya uji.
- Base rate `M = 1` per horizon dan arah dilaporkan. Jika di luar 5% sampai 95%, ditandai `SEVERE_CLASS_IMBALANCE` dan metrik probabilitas diinterpretasikan dengan hati-hati.

## 11. Analisis eksploratori, koreksi, dan catatan run

- Satu-satunya uji konfirmatori adalah metrik utama bagian 6. Semua yang lain (horizon lain, arah terpisah, ablation, desil skor, korelasi peringkat ridge) berstatus eksploratori dan dilaporkan dengan koreksi Benjamini-Hochberg (FDR 5%) atas keluarga eksploratori, tanpa mempengaruhi status akhir.
- Setiap run dicatat satu baris di `run_log.jsonl` (append-only): waktu, `git_commit` kode, `dataset_identity`, `engine_config_hash`, `fold_manifest_hash`, seed, partisi, dan metrik ringkas. Runner menolak berjalan jika working tree kotor.
- Jumlah run pada DEV dilaporkan di hasil akhir.

## 12. Prasyarat implementasi (Phase 5.2b)

Sebelum run pertama, harus tersedia dan lulus tes (RED lebih dulu): penandaan `INVALID_FEATURES` untuk fitur aktif yang tidak valid; mask fitur dan `feature_set_version`; generator kandidat every-bar dengan stride; runner dengan seleksi kausal, pembanding, bootstrap blok-hari, dan penulis run log; penegakan hash pre-registration pada `unlockHoldout`. Jika implementasi memaksa penyimpangan dari dokumen ini, penyimpangan dicatat (tanggal, alasan, dampak) **sebelum** run. Penyimpangan pada definisi utama (horizon, fitur, ambang, aturan keputusan) membuat dokumen versi baru.

## 13. Penguncian dan persetujuan

1. Pemilik membaca dan menyetujui dokumen ini, lalu menyatakan persetujuan beserta tanggal.
2. Berkas disimpan di `research/preregistration/PREREG-001.md` (di luar root terlindungi) dan di-commit tanpa perubahan isi. Tag `prereg-001-locked`.
3. SHA-256 berkas dicatat di `holdout_lock.json` (tanpa data harga di dalamnya) dan di-commit.
4. Baru setelah itu analisis pertama boleh dijalankan.

## 14. Batas klaim

- Hasil studi ini bukan jaminan kinerja finansial dan bukan nasihat investasi. Hasil NOT SUPPORTED yang bersih adalah hasil riset yang sah.
- Lisensi data mengizinkan riset pribadi non-komersial. Penggunaan hasil untuk trading dengan uang sungguhan tidak dicakup jelas oleh syarat data dan di luar lingkup proyek ini. Tanyakan ke Binance secara tertulis atau konsultasi ahli hukum sebelum merencanakannya.
