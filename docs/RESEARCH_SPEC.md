# Research Specification v1 — AI Crypto Trading Research Platform

## 0. Tujuan Research

Project ini bukan dimulai dengan asumsi bahwa AI dapat menghasilkan profit.

Tujuan awal project adalah membangun platform eksperimen yang dapat menjawab pertanyaan penelitian berikut:

> Apakah data OHLCV dan data trade-level memberikan informasi yang dapat digunakan untuk memprediksi pergerakan harga jangka pendek, dan apakah symbolic pattern dari System 1 serta model statistik/ML dari System 2 memberikan incremental information dibandingkan baseline yang lebih sederhana?

Seluruh hasil harus dapat direproduksi, dibandingkan, dan diaudit berdasarkan dataset, feature version, model version, experiment configuration, serta timestamp yang digunakan.

Platform tetap menggunakan deterministic backtesting, historical replay, paper execution, dan tidak melakukan live-money execution.

## 1. Research Philosophy

Project harus memperlakukan trading strategy sebagai hipotesis yang dapat diuji dan dapat dibantah.

Jangan menggunakan asumsi bahwa model yang lebih kompleks pasti lebih baik, AI pasti lebih baik daripada rule-based system, accuracy tinggi pasti menghasilkan PnL tinggi, pattern yang terlihat secara visual pasti memiliki predictive power, atau hasil backtest otomatis merepresentasikan performa realtime.

Setiap klaim harus dibandingkan terhadap baseline dan diuji pada data yang tidak digunakan untuk membentuk model.

## 2. Initial Research Scope

Eksperimen awal dilakukan secara single-instrument terlebih dahulu.

Konfigurasi awal harus dapat menentukan:

- INSTRUMENT
- TIMEFRAME
- FORECAST HORIZON
- LABEL THRESHOLD
- FEATURE SET
- MODEL
- TRANSACTION COST
- SLIPPAGE

Nilai tersebut tidak boleh di-hardcode.

Untuk eksperimen pertama, gunakan satu instrumen crypto dan satu timeframe sebagai controlled environment. Multi-symbol dan multi-timeframe hanya ditambahkan setelah pipeline eksperimen terbukti stabil.

Market-data architecture tetap provider-agnostic dan menggunakan adapter sehingga penelitian tidak bergantung pada satu exchange.

## 3. Primary Research Question

> Apakah fitur OHLCV + trade-level dapat memberikan predictive information terhadap short-horizon forward return dibandingkan baseline OHLCV-only?

Kemudian diuji secara incremental:

```text
OHLCV
   ↓
OHLCV + Trade Features
   ↓
OHLCV + Trade Features + System 1
   ↓
OHLCV + Trade Features + System 1 + System 2
```

Tujuannya bukan mencari konfigurasi yang paling hebat, tetapi mengukur apakah setiap tambahan informasi memberikan nilai yang dapat dibuktikan.

## 4. Secondary Research Questions

### RQ1 — Trade Data

Apakah informasi dari trade-level events memberikan predictive information tambahan dibandingkan OHLCV saja?

### RQ2 — Symbolic Pattern

Apakah symbolic sequence dan pattern matching dari System 1 memberikan informasi tambahan setelah OHLCV dan trade features tersedia?

### RQ3 — ML

Apakah model System 2 dapat menangkap hubungan yang tidak tertangkap oleh baseline dan System 1?

### RQ4 — Regime

Apakah predictive behavior berubah berdasarkan market regime?

### RQ5 — Economic Relevance

Apakah predictive signal tetap memiliki nilai setelah transaction costs, slippage, dan execution assumptions diterapkan?

### RQ6 — Robustness

Apakah hubungan yang ditemukan tetap terlihat pada periode, kondisi market, atau dataset yang tidak digunakan ketika eksperimen dibentuk?

## 5. Initial Hypothesis

### H0 — Null Hypothesis

Penambahan data trade-level, symbolic pattern, atau model System 2 tidak memberikan peningkatan predictive information yang konsisten dibandingkan baseline.

### H1 — Alternative Hypothesis

Setidaknya salah satu tambahan informasi tersebut memberikan peningkatan predictive information yang konsisten pada out-of-sample data.

H1 tidak boleh dianggap benar hanya karena satu backtest menghasilkan PnL positif.

## 6. Prediction Target

System 2 tidak boleh hanya memiliki output generik seperti BUY atau SELL. Target didefinisikan secara matematis ke dalam 3 ruang target terpisah:

### A. Primary Target (Continuous Forward Log Return)

Gunakan forward log return sebagai underlying target regresi:

```text
y_t = log(price[t+H] / price[t])
```

H adalah configurable experiment parameter (default $H=5$).

### B. Classification Target (Directional 3-Class)

Untuk eksperimen klasifikasi terpisah, forward log return diubah menjadi 3 kelas menggunakan threshold adaptif berbasis rolling volatilitas masa lalu murni ($s \le t-1$):

```text
L_{t,H} = +1 (UP)      jika y_{t,H} > +k * sigma_past[t, K]
L_{t,H} = -1 (DOWN)    jika y_{t,H} < -k * sigma_past[t, K]
L_{t,H} =  0 (NEUTRAL) jika |y_{t,H}| <= k * sigma_past[t, K]
```

Threshold multiplier $k$ (default $k=0.5$) dan past-only rolling volatility $\sigma^{\text{past}}_{t, K} = \text{sample\_std}(r_{t-1}, \dots, r_{t-K})$ dihitung secara eksklusif pada data masa lalu $s \le t-1$ (tidak melibatkan $r_t$ atau future data).

### C. System 1 Meta-Label Target (Conditional Profitability)

Untuk arsitektur meta-labeling, diberikan kandidat sinyal terarah $C_t \in \{-1, +1\}$ yang dihasilkan oleh System 1 pada waktu $t$:

```text
R_net[t] = C_t * ((price[t+H] - price[t]) / price[t]) - c_friction
M_t = 1 jika R_net[t] > 0, selain itu 0
```

System 2 memperkirakan probabilitas kondisional $P(M_t = 1 \mid \mathbf{X}_t, C_t)$ untuk menyaring *false positives*.

### D. Comparative Study Target (Triple-Barrier Method)

Sebagai studi komparatif independen untuk menguji *path-dependency*:
- Upper Barrier: $U_t = P_t \exp(+k_{\text{tp}} \cdot \sigma^{\text{past}}_{t, K})$
- Lower Barrier: $L_t = P_t \exp(-k_{\text{sl}} \cdot \sigma^{\text{past}}_{t, K})$
- Horizon Expiration: $t + H$

## 7. Forecast Horizon

Forecast horizon harus diperlakukan sebagai variabel penelitian.

Contoh:

```text
H = 1 candle
H = 5 candles
H = 15 candles
H = 60 candles
```

Jangan langsung menjalankan semua horizon sebagai satu model. Setiap horizon harus menjadi eksperimen terpisah.

## 8. Label Construction & Purging Rules

Label hanya boleh menggunakan informasi yang tersedia setelah timestamp prediksi.

```text
features ≤ t
label > t
```

Tidak boleh ada future candle, future trade, future volume, future feature, future normalization statistic, atau future label information.

### Purging & Embargo Protocol

Untuk mencegah tumpang-tindih informasi label (*information overlap leakage*) akibat overlapping horizon $H$:
1. **Interval-Based Purging**: Setiap target $i$ memiliki rentang informasi $I_i = [t_i, t_i + H]$. Sampel training $i$ wajib dihapus (*purged*) jika $I_i \cap I_{\text{eval}} \neq \emptyset$ (yaitu $t_i \in [T_{\text{eval\_start}} - H + 1, T_{\text{eval\_start}}]$).
2. **Span-Overlap Purging (Triple-Barrier)**: Menghapus setiap sampel training $i$ yang memiliki rentang evaluasi event $[t_i, \tau_i]$ yang tumpang tindih dengan waktu observasi test ($\tau_i \ge \min_{j \in \text{test}} t_j$).
3. **Embargo Window**: Jendela embargo sepanjang $E$ observasi kronologis (default $E = H$) diterapkan langsung setelah training split ($T+1 \dots T+E$) untuk memberikan separasi temporal sebelum evaluasi dimulai pada $T+E+1$. Embargo tidak menghilangkan autokorelasi secara matematis, melainkan membatasi kontaminasi dari informasi yang berdekatan.

Setiap dataset harus menyimpan:

- dataset_version
- label_version
- feature_set_version

## 9. Baseline Design

### Baseline 0 — Naive

Model referensi sederhana tanpa kemampuan prediksi kompleks, misalnya previous direction atau constant class. Pemilihan baseline harus terdokumentasi.

### Baseline 1 — OHLCV Rule

Rule sederhana berdasarkan OHLCV sebagai benchmark non-ML.

### Baseline 2 — OHLCV ML

Model ML sederhana menggunakan OHLCV-derived features saja. Model awal dapat berupa Logistic Regression atau model scikit-learn sederhana lain yang dapat dijelaskan dan direproduksi.

### Experiment A — OHLCV + Trades

Menambahkan:

- trade count
- buy volume
- sell volume
- imbalance
- trade velocity
- average trade size
- VWAP where appropriate

### Experiment B — OHLCV + Trades + System 1

Menambahkan output symbolic pattern.

### Experiment C — Full System

Menggabungkan OHLCV, Trade Features, System 1, dan System 2.

## 10. Experiment Matrix

| Experiment | Features | System 1 | System 2 |
|---|---|---|---|
| EXP-001 | OHLCV | No | No |
| EXP-002 | OHLCV | No | Logistic Regression |
| EXP-003 | OHLCV + Trades | No | Logistic Regression |
| EXP-004 | OHLCV + Trades | Yes | No |
| EXP-005 | OHLCV + Trades | Yes | Logistic Regression |
| EXP-006 | OHLCV + Trades | Yes | ML Model 2 |

Tujuan experiment matrix adalah mengetahui incremental contribution dari setiap komponen.

## 11. System 1 Research Specification

System 1 adalah deterministic, low-compute symbolic research component.

```text
raw market features
        ↓
normalization
        ↓
discretization
        ↓
symbolic representation
        ↓
sequence construction
        ↓
pattern matching
        ↓
PatternDetection
```

KMP digunakan sebagai initial exact symbolic sequence matcher.

Output minimal:

- pattern_id
- match_position
- match_score
- detection_timestamp
- pattern_engine_version

Pattern engine tidak boleh mengirim order secara langsung.

Tujuan System 1 adalah menguji apakah pattern memiliki predictive value, bukan mengasumsikan bahwa pattern pasti memiliki predictive value.

## 12. System 2 Research Specification

System 2 adalah pluggable statistical/ML component.

Initial model harus sederhana dan interpretable.

```text
Feature Set
    ↓
Training
    ↓
Validation
    ↓
Model Selection
    ↓
Frozen Model
    ↓
Out-of-Sample Test
```

Output minimal:

- prediction
- confidence
- model_version
- inference_time
- input_timestamp

Model tidak boleh membuat keputusan execution secara langsung.

## 13. Feature Engineering Research

### OHLCV group

- return
- log return
- range
- body
- upper wick
- lower wick
- volume change
- rolling volatility
- momentum

### Trade group

- trade count
- buy volume
- sell volume
- volume imbalance
- average trade size
- trade velocity
- VWAP

Setiap feature wajib memiliki:

- feature_name
- feature_version
- timestamp
- source_dependency
- calculation_definition

## 14. Feature Ablation

Selain menambah fitur, lakukan ablation secara terkontrol.

Contoh:

```text
ALL FEATURES
    ↓
remove trade imbalance
    ↓
re-run experiment
```

Kemudian dapat diuji penghapusan kelompok feature lain seperti volume, momentum, volatility, dan pattern output.

## 15. Train / Validation / Test

Dataset harus dipisahkan secara temporal.

```text
TIME
──────────────────────────────────────→

TRAIN       VALIDATION          TEST
██████████  ██████████          ████████
```

Hindari random shuffle yang menyebabkan future observations masuk ke training set untuk time-series experiment.

## 16. Walk-Forward Validation

Setelah static train/validation/test stabil, gunakan walk-forward validation untuk menguji stabilitas temporal.

Test data final tetap dijaga sebagai out-of-sample evaluation.

## 17. Leakage Audit

Setiap experiment harus melewati leakage audit.

Audit minimal:

- future feature leakage
- future label leakage
- look-ahead bias
- timestamp misalignment
- train/test contamination
- duplicate samples
- future candle access
- future trade access
- normalization leakage
- parameter-selection leakage

Experiment status:

```text
LEAKAGE_AUDIT = PASS
```

atau:

```text
LEAKAGE_AUDIT = FAIL
```

Experiment dengan status FAIL tidak boleh dianggap sebagai hasil valid.

## 18. Model Evaluation

Model evaluation harus dipisahkan dari trading evaluation.

Untuk classification:

- accuracy
- precision
- recall
- F1
- PR-AUC where appropriate
- calibration
- confusion matrix

Untuk regression:

- MAE
- RMSE
- correlation
- directional accuracy
- calibration / uncertainty metrics where appropriate

Metric yang digunakan harus ditentukan sebelum melihat final test result jika memungkinkan.

## 19. Trading Evaluation

Prediction quality tidak sama dengan trading performance.

Paper-trading/backtesting layer harus mengukur:

- PnL
- realized PnL
- unrealized PnL
- max drawdown
- turnover
- transaction costs
- slippage impact
- position exposure
- trade count

Semua hasil harus disertai execution assumptions.

## 20. Economic Significance

Setiap experiment harus dapat dibandingkan dalam dua kondisi:

```text
gross signal performance
```

dan:

```text
net simulated performance
```

dengan transaction cost, slippage, dan latency assumptions.

## 21. System 1 vs System 2 Evaluation

Jangan mengasumsikan System 1 < System 2 atau System 2 > System 1.

### System 1

Evaluate:

- latency
- interpretability
- pattern stability
- pattern frequency
- out-of-sample predictive value

### System 2

Evaluate:

- prediction quality
- generalization
- inference latency
- calibration
- stability
- out-of-sample performance

Kemudian ukur apakah kombinasi keduanya memberikan informasi tambahan.

## 22. Signal Fusion Experiment

Fusion tidak boleh langsung dibuat sebagai rule kompleks.

```text
System 1 output
+
System 2 output
+
Market State
        ↓
Signal Engine
```

Signal Engine menghasilkan Signal, bukan Order.

## 23. Market Regime

Setelah baseline stabil, tambahkan regime analysis.

Initial conceptual regimes:

- TRENDING
- RANGING
- HIGH_VOLATILITY
- LOW_VOLATILITY

Regime digunakan sebagai explanatory variable terlebih dahulu, bukan langsung sebagai trading rule.

## 24. Historical Replay

Setiap research result harus dapat dimainkan ulang menggunakan historical replay.

```text
Historical Dataset
        ↓
Event Scheduler
        ↓
Normalized Market Events
        ↓
Realtime Pipeline
```

Replay harus mempertahankan chronology dan timestamp semantics. Replay speed harus configurable.

## 25. Research Reproducibility

Setiap experiment harus memiliki:

- experiment_id
- dataset_version
- feature_set_version
- label_version
- model_version
- pattern_engine_version
- configuration_version
- random_seed
- start_time
- end_time

Output experiment harus dapat direproduksi menggunakan konfigurasi tersebut.

## 26. Data Lineage

Setiap prediction harus dapat ditelusuri:

```text
Prediction
    ↓
Experiment ID
    ↓
Model Version
    ↓
Feature Set Version
    ↓
Dataset Version
    ↓
Label Version
    ↓
Source Events
```

Sistem sebisa mungkin harus dapat menjawab data apa yang digunakan, feature apa yang digunakan, model apa yang digunakan, experiment apa, kapan prediction dibuat, dan berapa lama inference berlangsung.

Tambahkan `experiment_id` ke lineage.

## 27. Experiment Registry

Buat registry penelitian dengan ID eksperimen, title, dataset, horizon, features, model, label, parent experiment bila ada, dan status.

## 28. Research Dashboard

Dashboard research harus memperlihatkan:

- Experiment
- Dataset
- Features
- Label
- Model
- Prediction Metrics
- Trading Metrics
- Leakage Audit
- Latency
- Data Quality
- Model Version

Paper-trading dashboard dapat menampilkan Market State, Pattern Detections, ML Predictions, Signals, Risk Decisions, Paper Orders, Positions, PnL, Connection Health, dan Data Freshness.

## 29. Required Research Reports

Setiap experiment report minimal berisi:

1. Research Question
2. Hypothesis
3. Dataset
4. Label Definition
5. Feature Set
6. Model
7. Baseline
8. Train/Validation/Test Split
9. Leakage Audit
10. Model Metrics
11. Trading Metrics
12. Cost Assumptions
13. Latency
14. Limitations
15. Conclusion

Conclusion harus menjelaskan hasil eksperimen secara faktual dan menyebutkan ruang lingkup dataset/configuration yang diuji.

## 30. Minimum Viable Research Program

Urutan experiment awal:

```text
EXP-001 Naive baseline
EXP-002 OHLCV rule baseline
EXP-003 OHLCV-only ML
EXP-004 OHLCV + trade features
EXP-005 OHLCV + trade features + System 1
EXP-006 OHLCV + trade features + System 2
EXP-007 OHLCV + trades + System 1 + System 2
EXP-008 Walk-forward validation
EXP-009 Cost/slippage sensitivity
EXP-010 Regime analysis
EXP-011 Historical replay validation
EXP-012 Realtime paper-trading validation
```

Experiments dapat dihentikan apabila hasil sebelumnya menunjukkan bahwa hypothesis yang diuji tidak didukung.

## 31. Stopping Criteria

Experiment outcomes:

- SUPPORTED
- NOT SUPPORTED
- INCONCLUSIVE
- INVALID

`SUPPORTED` berarti evidence konsisten dengan hypothesis berdasarkan protocol yang ditentukan, bukan jaminan future performance.

## 32. Research-to-Engineering Gate

Engineering dapat dimulai untuk komponen generik seperti provider adapters, event schemas, market state, storage, feature framework, pattern framework, ML interface, backtesting framework, replay engine, paper execution, observability, dan testing.

Strategy-specific decisions harus menunggu:

- prediction target
- label
- forecast horizon
- feature hypothesis
- baseline
- evaluation metrics
- experiment matrix

## 33. Definition of Done — Phase 0

Phase 0 dianggap selesai ketika project memiliki research question, null hypothesis, alternative hypothesis, primary prediction target, label construction, configurable forecast horizon, baselines, experiment matrix, feature groups, evaluation metrics, trading metrics, leakage audit, temporal validation, data lineage specification, experiment registry specification, research report structure, dan Phase 1 implementation boundary.

## 34. Phase 1 Setelah Research Specification

Implementasi awal:

```text
Market Data Foundation
        ↓
Canonical Event Schema
        ↓
MockMarketDataProvider
        ↓
Historical Dataset Loader
        ↓
Timestamp Infrastructure
        ↓
PostgreSQL Storage
        ↓
Unit / Integration Tests
```

Belum membuat model AI yang kompleks, belum membuat live execution, dan belum membuat strategy yang mengklaim profitability.

## 35. Target Jangka Panjang

Target akhir platform adalah:

```text
Quantitative Trading Research Laboratory
```

dengan pipeline:

```text
Market Data
      ↓
Research Hypothesis
      ↓
Dataset / Label
      ↓
Feature Engineering
      ↓
System 1
      ↓
System 2
      ↓
Signal Research
      ↓
Backtesting
      ↓
Walk-forward Validation
      ↓
Historical Replay
      ↓
Paper Trading
      ↓
Research Report
```

Seluruh proses harus versioned, reproducible, observable, testable, dan auditable.

Live-money execution tetap berada di luar scope Research Platform v1.
