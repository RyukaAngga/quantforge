# QUANTFORGE

## Master Project Proposal, Architecture Specification & Engineering Constitution

**Project Type:** Quantitative Research & Paper-Trading Laboratory
**Primary Domain:** Systematic / Quantitative Trading Research
**Current Research Market:** BTC/USDT
**Primary Timeframe:** 1 minute
**Primary Objective:** Discover, measure, validate, and reproduce statistical market edges without data leakage
**Execution Mode:** Research simulation / paper execution only
**Live Trading:** OUT OF SCOPE
**Real-Money Execution:** OUT OF SCOPE
**Private Exchange Credentials:** OUT OF SCOPE

---

# 1. PURPOSE OF THIS DOCUMENT

This document is the master understanding of the QuantForge project.

This is not merely a product description.

This document defines:

* what QuantForge is;
* what QuantForge is not;
* the scientific philosophy behind the project;
* the complete research pipeline;
* the system architecture;
* the responsibilities of each phase;
* the mathematical foundations;
* the data lineage requirements;
* the anti-leakage requirements;
* the machine-learning architecture;
* the pattern-recognition architecture;
* the paper-execution architecture;
* the validation philosophy;
* the deterministic-replay philosophy;
* the engineering boundaries;
* the implementation rules;
* the acceptance criteria;
* and the rules that Antigravity MUST follow when modifying or extending the project.

The most important principle is:

> **QuantForge is a quantitative research laboratory, not an AI fortune teller.**

QuantForge does not assume that financial markets are perfectly predictable.

QuantForge attempts to determine, experimentally and reproducibly, whether a measurable statistical edge exists in historical market data and whether that edge survives realistic validation and paper-execution conditions.

If the evidence says that an edge does not exist, QuantForge must be capable of proving that conclusion.

That is a successful research result.

---

# 2. PROJECT VISION

The long-term vision of QuantForge is to become a modular quantitative research platform capable of answering questions such as:

> “Does this market pattern contain statistically meaningful predictive information?”

> “Does that information remain useful after transaction costs?”

> “Does the effect survive out-of-sample validation?”

> “Does the effect generalize to other market regimes?”

> “Does the effect remain present when realistic execution latency and slippage are introduced?”

> “Can another researcher reproduce exactly the same result from the same dataset, configuration, model, and seed?”

QuantForge should therefore prioritize:

1. scientific validity;
2. statistical validity;
3. temporal correctness;
4. reproducibility;
5. deterministic behavior;
6. data lineage;
7. modularity;
8. realistic paper execution;
9. transparent evaluation.

Performance metrics such as accuracy, return, Sharpe ratio, or win rate are secondary to the integrity of the experiment.

---

# 3. WHAT QUANTFORGE IS NOT

Antigravity MUST preserve these boundaries.

QuantForge is NOT:

* a guaranteed-profit machine;
* a crystal ball;
* an unrestricted autonomous trading bot;
* a system for predicting every candle;
* a system that assumes high classification accuracy equals profitability;
* a system that should optimize blindly for backtest return;
* a system that should use future data to improve past decisions;
* a system that should hide bad research results;
* a system that should manufacture signals simply because a model exists;
* a live exchange execution system;
* a wallet manager;
* a private-key manager;
* a leverage engine;
* a portfolio optimizer;
* a position-sizing engine;
* an order-routing engine.

There must be a strict separation between:

**research evidence**

and

**execution simulation**.

---

# 4. CORE PHILOSOPHY

QuantForge follows the following research philosophy.

## 4.1 Evidence before prediction

Do not begin with:

> “How can AI predict BTC?”

Begin with:

> “Is there measurable information in the available historical data that can predict a future outcome better than an appropriate baseline?”

---

## 4.2 Out-of-sample evidence matters more than training performance

A model that performs extremely well on training data but fails on unseen data is not considered successful.

QuantForge must prefer:

* stable;
* reproducible;
* out-of-sample;
* leakage-free;
* cost-adjusted;
* regime-aware

results over impressive in-sample metrics.

---

## 4.3 Complexity is not automatically intelligence

A complicated neural network is not automatically superior to a simple statistical model.

The initial System 2 models are intentionally:

* L2 Logistic Regression;
* L2 Ridge Regression.

The purpose is to establish a transparent baseline.

If a simple model cannot demonstrate an edge, adding complexity should require a research justification.

---

## 4.4 Reproducibility is a first-class feature

Every meaningful result should be traceable to:

* dataset identity;
* feature-set version;
* pattern version;
* model version;
* configuration;
* seed;
* horizon;
* direction;
* validation scheme;
* cost assumptions;
* execution assumptions;
* source events.

A result without lineage is not considered a reliable research result.

---

# 5. HIGH-LEVEL ARCHITECTURE

The conceptual QuantForge pipeline is:

```text
                    QUANTFORGE RESEARCH PIPELINE

                         MARKET DATA
                              │
                              ▼
                    ┌──────────────────┐
                    │ Market Data Layer│
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Canonical Events │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Market State     │
                    │ & Aggregation    │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Feature Engine   │
                    └────────┬─────────┘
                             │
              ┌──────────────┴──────────────┐
              ▼                             ▼
     ┌─────────────────┐           ┌──────────────────┐
     │ System 1        │           │ Research Dataset │
     │ Pattern Engine  │           │ / Targets        │
     └────────┬────────┘           └────────┬─────────┘
              │                             │
              │ PatternMatchEvent           │
              └──────────────┬──────────────┘
                             ▼
                    ┌──────────────────┐
                    │ System 2         │
                    │ Statistical / ML │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Research Signal  │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Paper Execution  │
                    │ Simulation       │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ Research Metrics│
                    │ & Evaluation    │
                    └──────────────────┘
```

The conceptual separation is critical.

---

# 6. CURRENT ARCHITECTURAL PHASES

QuantForge is developed through formal phases.

## Phase 1 — Market Data Foundation

Purpose:

Create trustworthy market-data infrastructure.

Responsibilities:

* canonical market events;
* historical loading;
* storage interfaces;
* deterministic mock data;
* configuration;
* logging;
* domain interfaces;
* exact financial representations where required.

Status:

**APPROVED / CLOSED**

Test status:

**24/24 PASS**

---

# 7. PHASE 2 — MARKET STATE & REALTIME AGGREGATION

Purpose:

Transform raw market events into deterministic market state and candles.

Important concepts:

* exact decimal representation;
* event ordering;
* trade deduplication;
* watermark;
* late-event detection;
* candle aggregation;
* finalized candles;
* sparse periods;
* deterministic candle IDs.

Watermark:

```text
watermark = max(0, max(t_event_seen) - 5 seconds)
```

A candle becomes final only when:

```text
T_end <= watermark
```

The architecture supports out-of-order events without allowing arbitrary future information to enter a previously finalized state.

Status:

**APPROVED / CLOSED**

Tests:

**55/55 PASS**

Cumulative:

**79/79 PASS**

---

# 8. PHASE 3 — FEATURE ENGINEERING & DATASET GENERATION

Purpose:

Generate research features and targets without future leakage.

Primary normalization:

```text
rolling z-score
W = 1440
past-only
clip = [-3, 3]
```

Primary regression target:

```text
y(t,H) = ln(P(t+H) / P(t))
```

Horizons:

```text
H ∈ {1, 5, 15, 60}
```

Classification target:

```text
UP / DOWN / NEUTRAL
```

using an adaptive volatility threshold.

Important rule:

The volatility used to determine the current symbol/label threshold must use only information available before the current observation.

Status:

**APPROVED / CLOSED**

Tests:

**29/29 PASS**

Cumulative:

**108/108 PASS**

---

# 9. PHASE 4 — SYSTEM 1: DETERMINISTIC PATTERN ENGINE

System 1 is the deterministic candidate generator.

It is NOT the final predictive model.

Its purpose is:

> “Find recurring symbolic market structures that are worth statistically investigating.”

---

## 9.1 Alphabet

The market is represented using:

```text
U = Up
D = Down
N = Neutral
```

The symbolization uses current return but past-only volatility.

Return:

```text
r_t = ln(P_close,t / P_close,t-1)
```

Threshold:

```text
tau_t = k × sigma_past,t
```

with:

```text
K = 20
k = 0.5
```

The volatility is calculated from historical returns ending at `t-1`.

Current `r_t` is then compared against the threshold.

---

## 9.2 Symbolization

```text
if r_t > +tau → U

if r_t < -tau → D

if |r_t| <= tau → N
```

If insufficient historical information exists:

```text
symbol = null
reason = INSUFFICIENT_HISTORY
```

Invalid input:

```text
symbol = null
reason = INVALID_INPUT
```

A null/invalid symbol breaks the contiguous sequence.

The matcher MUST NOT jump across null values.

---

# 10. KMP PATTERN MATCHING

System 1 uses the Knuth-Morris-Pratt algorithm.

Purpose:

Efficient exact matching of configured symbolic patterns.

Complexity:

```text
O(N + M)
```

where:

* N = sequence length;
* M = pattern length.

Overlapping matches are required.

Example:

```text
Text    = U U U U
Pattern = U U
```

Matches:

```text
0
1
2
```

Pattern discovery is NOT performed automatically from the full dataset.

The initial pattern library is configuration-driven/manual.

This prevents QuantForge from silently becoming a pattern-mining engine with uncontrolled multiple-hypothesis discovery.

---

# 11. PHASE 4 BOUNDARY

Phase 4 MUST NOT contain:

* Logistic Regression;
* Ridge Regression;
* ML inference;
* confidence scoring;
* BUY/SELL outputs;
* orders;
* position sizing;
* portfolio allocation;
* execution;
* exchange credentials;
* live trading.

System 1 produces candidate evidence only.

Status:

**APPROVED / CLOSED**

Tests:

**58/58 PASS**

Cumulative:

**166/166 PASS**

---

# 12. PHASE 5 — SYSTEM 2: STATISTICAL / ML META-LABEL FILTER

System 2 evaluates candidates generated by System 1.

This is the central predictive layer.

But System 2 does NOT directly generate trading orders.

---

# 13. SYSTEM 1 + SYSTEM 2 PHILOSOPHY

The two systems have different responsibilities.

## System 1

Question:

> “When is there a pattern worth investigating?”

## System 2

Question:

> “Given this candidate, how strong is the statistical evidence that the hypothesis has favorable future behavior?”

Therefore:

```text
System 1 = candidate generator

System 2 = evidence filter
```

This is called a gated research architecture.

---

# 14. DIRECTION MODELING

A PatternMatchEvent is directionless.

For every PatternMatchEvent:

```text
1 PatternMatchEvent
        │
        ├── LONG hypothesis
        │
        └── SHORT hypothesis
```

Therefore one pattern match can create two research candidates.

This is deliberate.

The same structural pattern may have different statistical behavior depending on the hypothesis being tested.

---

# 15. PHASE 5 TARGETS

Regression target:

```text
y(t,H) = ln(P(t+H) / P(t))
```

For LONG:

```text
gross = ln(P(t+H) / P(t))
```

For SHORT:

```text
gross = -ln(P(t+H) / P(t))
```

Research cost model:

```text
net = gross - cost
```

Meta-label:

```text
M = 1 if net > 0
M = 0 otherwise
```

This is important.

The model is not asked:

> “Will price go up?”

It is asked:

> “Is this particular directional hypothesis likely to produce a positive net outcome under the research cost assumptions?”

---

# 16. PHASE 5 MODELS

Initial models:

## Logistic Regression

Purpose:

Binary meta-label prediction.

Output:

```text
predicted_probability
p_meta
```

This is a probability estimate.

It must NOT be called:

```text
confidence
```

and must NOT directly become:

```text
BUY
SELL
```

---

## Ridge Regression

Purpose:

Predict directional forward return.

Output:

```text
predicted_return
```

The direction convention is normalized so:

```text
positive predicted_return
=
favorable for the tested hypothesis
```

This must be verified against the authoritative Phase 5 implementation before Phase 6 relies upon it.

---

# 17. LOGISTIC IMPLEMENTATION PRINCIPLES

Current implementation uses deterministic:

* batch gradient descent;
* backtracking line search;
* L2 regularization;
* regularization applied to feature weights;
* intercept unregularized;
* deterministic initialization;
* probability clipping.

Probability clipping:

```text
p ∈ [1e-15, 1 - 1e-15]
```

This prevents numerical problems in logarithmic loss.

---

# 18. RIDGE IMPLEMENTATION PRINCIPLES

Ridge uses:

* centered X;
* centered y;
* direct linear solve;
* Cholesky where possible;
* Gauss-Jordan fallback;
* no explicit matrix inverse;
* unregularized intercept.

This is intentional.

QuantForge should avoid unnecessarily heavy ML frameworks during the baseline research phase.

---

# 19. FEATURE SET

Current canonical feature order is:

```text
direction_long
direction_short
pattern_length
u_count
d_count
n_count
u_ratio
d_ratio
n_ratio
average_trade_size
buy_volume_ratio
log_return
momentum
relative_body
relative_lower_wick
relative_range
relative_upper_wick
rolling_volatility
trade_count
volume_imbalance
volume_ratio
vwap
vwap_deviation
```

This ordering is part of the contract.

Do not casually reorder features.

Do not ordinal-encode:

```text
pattern_id
```

because pattern IDs are identifiers, not numerical magnitudes.

---

# 20. FEATURE NORMALIZATION

Rolling normalization:

```text
W = 1440
```

must be:

* past-only;
* deterministic;
* clipped to [-3,3].

No future candle may influence a feature snapshot.

---

# 21. VALIDATION

QuantForge does NOT use a naive random train/test split for temporal market data.

The primary validation framework is:

```text
Purged Walk-Forward Validation
+
Embargo
```

Why?

Because temporal observations can overlap through:

* forward horizons;
* shared events;
* neighboring observations;
* feature windows;
* label windows.

---

# 22. PURGING

For fixed-horizon labels, validation samples whose label intervals overlap the validation region must be removed from training.

The conceptual condition is:

```text
training_start <= validation_end
AND
training_end >= validation_start
```

with the implementation based on the actual label interval representation.

Embargo:

```text
E = H
```

The embargo is an information/dependency buffer.

Do NOT describe embargo as a magical method that removes all market autocorrelation.

---

# 23. PHASE 5 STATUS

Phase 5 is:

**APPROVED / CLOSED**

Current regression status:

```text
214 / 214 tests PASS
0 TypeScript errors
```

Phase 5 includes:

* candidate generation;
* feature construction;
* labels;
* research cost;
* Logistic Regression;
* Ridge Regression;
* purged walk-forward;
* evaluation;
* lineage;
* zero-leakage testing;
* boundary testing.

---

# 24. PHASE 6 — RESEARCH SIGNAL & PAPER EXECUTION

Phase 6 is the bridge between:

```text
statistical evidence
```

and

```text
realistic paper execution
```

It consists conceptually of:

```text
Signal Engine
        │
        ▼
Research Signal
        │
        ▼
Paper Execution Engine
        │
        ▼
Paper Position
        │
        ▼
PnL / Equity / Metrics
```

Phase 6 does NOT mean live trading.

---

# 25. PHASE 6 CURRENT STATUS

The Phase 6 architecture has undergone extensive contract review.

The current contract has reached v2.11, but the latest independent audit identified five remaining required reconciliations:

```text
P6-R56
P6-R57
P6-R58
P6-R59
P6-R60
```

Therefore:

> **Phase 6 implementation MUST NOT begin until these contract issues are explicitly resolved and the revised contract passes final review.**

Antigravity MUST NOT interpret a document claiming “all PASS” as sufficient if source-level verification contradicts it.

---

# 26. RESEARCH SIGNAL

A ResearchSignal represents a research hypothesis that has passed the signal-engine eligibility layer.

Core fields include:

```text
signal_id
candidate_id
match_id
pattern_id
instrument
interval
direction
horizon
decision_timestamp_us
decision_candle_index
feature_snapshot_timestamp_us
feature_snapshot_id
feature_set_version
feature_snapshot_index
reference_price
p_meta
predicted_return
logistic_model_id
ridge_model_id
status
rejection_reason
config_hash
engine_version
source_event_ids
```

---

# 27. SIGNAL IMMUTABILITY

Once created, a ResearchSignal is immutable.

This is important for reproducibility.

The implementation must protect against:

1. mutation of the original input objects;
2. mutation through exposed arrays;
3. mutation of nested structures;
4. mutation of `source_event_ids`.

TypeScript `readonly` alone is not enough for runtime immutability.

The implementation must use an appropriate combination of:

* defensive copies;
* immutable value objects;
* deep freezing where appropriate;
* controlled constructors;
* tests proving mutation resistance.

---

# 28. FEATURE SNAPSHOT IDENTITY

A feature snapshot must have an authoritative identity.

Conceptually:

```text
FeatureSnapshotIdentity

feature_snapshot_id
feature_set_version
dataset_identity
instrument
interval
candle_index
timestamp_us
```

The snapshot must be resolvable and validated.

Required invariant:

```text
feature_snapshot.dataset_identity
==
simulation.dataset_identity
```

Also:

```text
snapshot index == decision candle index
snapshot instrument == signal instrument
snapshot interval == signal interval
snapshot timestamp <= decision timestamp
```

A signal cannot silently reference a feature snapshot from another dataset.

---

# 29. SIGNAL ELIGIBILITY

Default eligibility includes:

```text
p_meta >= 0.50
predicted_return >= 0
```

But these values are not enough.

The implementation must explicitly validate:

```text
p_meta is finite
predicted_return is finite
reference_price is finite
reference_price > 0
```

Invalid values must generate deterministic rejection reasons.

Example:

```text
INVALID_MODEL_OUTPUT
INVALID_REFERENCE_PRICE
STALE_FEATURE_SNAPSHOT
FUTURE_FEATURE_SNAPSHOT
INVALID_DATA
```

Do not rely on JavaScript behavior such as:

```text
NaN >= 0.5
```

to implicitly reject invalid values.

---

# 30. DIRECTIONAL PREDICTED RETURN

The normalized convention is:

```text
predicted_return > 0
=
favorable for the tested directional hypothesis
```

Therefore:

LONG:

```text
positive = favorable upward movement
```

SHORT:

```text
positive = favorable downward movement
```

However, before implementation, Antigravity MUST verify that the authoritative Phase 5 Ridge model actually produces this normalized semantic.

The source implementation is authoritative.

The contract must never contradict the source.

---

# 31. SIMULATION CLOCK

Wall-clock time MUST NOT control research simulation.

Forbidden:

```text
Date.now()
new Date()
real current time
```

for simulation state.

Instead:

```text
simulation_time_us
=
current market event time
```

The simulation clock must be:

* event-driven;
* monotonic;
* deterministic;
* reproducible.

---

# 32. EXECUTION CHRONOLOGY

QuantForge uses:

```text
t_event
    <=
t_receive
    <=
t_process
    <=
t_decision
    <=
t_sim_exec
    <=
t_fill
```

This ordering represents the information lifecycle.

A decision cannot use information that becomes available later.

---

# 33. EVENT ORDERING

Trade ordering inherits the Phase 2 ordering rules.

Candle ordering uses the deterministic candle event identifier.

When trade and candle events share an event-time boundary, the Phase 6 mixed comparator must be explicit.

Conceptually:

```text
event_time
    +
event type rank
```

with:

```text
TRADE  = rank 0
CANDLE = rank 1
```

This avoids ambiguity at identical timestamps.

---

# 34. ENTRY EXECUTION

Suppose the signal is generated at candle index:

```text
i
```

The actual executable candle is:

```text
j = min { k > i | t_open[k] >= t_sim_exec }
```

Important:

```text
k > i
```

is strict.

The decision candle itself cannot become the execution candle.

Base entry price:

```text
P_open[j]
```

The entry must never use:

```text
P_close[i]
```

as the actual fill price.

---

# 35. ENTRY FILL TIMESTAMP

The entry fill timestamp is:

```text
t_open[j]
```

Equality is allowed:

```text
t_open[j] == t_sim_exec
```

provided the candle is the first eligible candle satisfying the contract.

---

# 36. LATENCY

Supported latency modes:

```text
ZERO
FIXED
UNIFORM_JITTER
```

Default fixed latency:

```text
10 ms
```

Latency must be deterministic.

For per-signal jitter:

```text
signal_hash =
SHA256(
    simulation_seed
    ||
    signal_id
    ||
    config_hash
)
```

Then derive a deterministic unit random value from the hash.

Do NOT use a global PRNG whose result depends on iteration order.

---

# 37. SAFE TIMESTAMP ARITHMETIC

All timestamps and durations must satisfy safe integer constraints.

It is not sufficient to validate only the original values.

Every derived value must also be validated.

For example:

```text
decision_timestamp
+
latency
```

must remain:

```text
Number.isSafeInteger(...)
AND
>= 0
```

The same applies to:

```text
t_sim_exec + max_fill_wait_us
```

and any other derived timestamp.

---

# 38. MAXIMUM FILL WAIT

Use:

```text
max_fill_wait_us
```

not a number of bars.

This is because execution latency is time-based.

The upper bound is inclusive.

If no eligible fill arrives within the permitted interval:

```text
execution_request
=
EXPIRED
```

and:

```text
entry_fill = none
position = none
```

An expired request must never create a fake zero-PnL position.

---

# 39. SLIPPAGE

Two research slippage models are supported.

## FIXED_BPS

Example:

```text
slippage_bps = 1
```

must be converted correctly to a decimal fraction.

---

## HALF_SPREAD_PLUS_VOLATILITY

Conceptually:

```text
C
=
half_spread
+
alpha × sigma
```

Validation must explicitly require:

```text
fixed_slippage_bps >= 0
fixed_slippage_bps < 10000

spread_bps >= 0

alpha >= 0
```

The resulting effective cost must satisfy:

```text
0 <= C < 1
```

Price must remain positive.

Do not silently clamp invalid values.

Invalid configuration should fail deterministically.

---

# 40. DECISION-LOCKED VOLATILITY

Volatility used for slippage must be determined at the decision candle.

It uses:

```text
K = 20
```

past-only observations.

The volatility is locked at decision time.

The execution engine must not recompute it using future information.

The same locked value is reused where the contract specifies it for exit-cost calculation.

---

# 41. SLIPPAGE DIRECTION

For LONG:

```text
entry effective price = base entry + cost
exit effective price  = base exit  - cost
```

For SHORT:

```text
entry effective price = base entry - cost
exit effective price  = base exit  + cost
```

The purpose is to make execution less favorable than the theoretical market price.

---

# 42. FEES

Baseline fee:

```text
5 bps
```

Fees apply to:

```text
entry
+
exit
```

Fee configuration must be part of the execution configuration identity.

---

# 43. EXIT SEMANTICS

If the actual entry candle is:

```text
j
```

and the research horizon is:

```text
H
```

then the actual exit candle is:

```text
j + H
```

This is deliberately different from the theoretical Phase 5 target:

```text
i + H
```

because Phase 5 evaluates the research target from the decision point.

Phase 6 evaluates executable behavior after the actual entry.

This distinction MUST remain explicit.

---

# 44. POSITION STATE MACHINE

A paper position follows:

```text
SUBMITTED
    ↓
OPEN
    ↓
EXITING
    ↓
CLOSED
```

If no entry fill occurs:

```text
SUBMITTED → EXPIRED
```

Expired execution requests do not create PaperPosition objects.

---

# 45. POSITION CARDINALITY

The following invariant must hold:

```text
total signals
=
eligible signals
+
rejected signals
```

And:

```text
executed
=
eligible
-
expired
```

And:

```text
executed
=
entry fills
=
positions.length
```

And:

```text
closed
<=
executed
```

And:

```text
open
=
executed
-
closed
```

This cardinality is not documentation decoration.

It must be tested.

---

# 46. FIXED NOTIONAL

The baseline paper-execution notional is:

```text
10,000 USDT
```

This is a research assumption.

It is not dynamic position sizing.

QuantForge must not introduce portfolio optimization or dynamic capital allocation into this phase.

---

# 47. NUMERICAL REPRESENTATION

Phase 6 financial arithmetic uses:

```text
float64
```

for vector/scalar simulation calculations.

The implementation must enforce:

```text
finite numbers
positive prices
valid quantities
valid costs
```

Conservation rule:

```text
net PnL
=
gross PnL
-
fees
```

with:

```text
epsilon = 1e-12
```

where appropriate.

---

# 48. PNL

For LONG, conceptually:

```text
gross PnL
=
quantity × (exit_fill - entry_fill)
```

For SHORT:

```text
gross PnL
=
quantity × (entry_fill - exit_fill)
```

Then:

```text
net PnL
=
gross PnL
-
entry_fee
-
exit_fee
```

All PnL calculations must be deterministic.

---

# 49. PAPER POSITION LINEAGE

Every PaperPosition must remain traceable back through the research chain.

Conceptually:

```text
PatternMatchEvent
       ↓
Candidate
       ↓
Feature Snapshot
       ↓
Dataset Sample
       ↓
Model Prediction
       ↓
ResearchSignal
       ↓
Execution Request
       ↓
Entry Fill
       ↓
PaperPosition
       ↓
Exit Fill
       ↓
PnL
```

The chain must never be broken.

---

# 50. MODEL LINEAGE

Every model prediction must identify:

```text
model_id
model_type
model_version
dataset_version
feature_set_version
horizon
direction
hyperparameters
regularization
training window
validation configuration
label configuration
cost configuration
code/config hash
seed
```

where applicable.

A result must be attributable to the exact model configuration that generated it.

---

# 51. SIGNAL MANIFEST

Before simulation, the complete signal collection is converted into a deterministic manifest.

Canonical signal ordering:

```text
decision_timestamp_us ASC
decision_candle_index ASC
signal_id lexical order
```

The ordering must be explicitly deterministic.

Then:

```text
signal_manifest_hash
=
SHA256(canonical serialized signal manifest)
```

The manifest must represent the exact signal collection entering simulation.

---

# 52. SIMULATION IDENTITY

Simulation identity must include, at minimum:

```text
dataset_identity
signal_manifest_hash
execution_config_hash
logistic_model_id
ridge_model_id
simulation_seed
signal_config_hash
```

The purpose is to prevent two materially different simulations from accidentally receiving the same identity.

---

# 53. CANONICAL SERIALIZATION

Canonical serialization must be deterministic.

Rules include:

* lexicographic object-key ordering;
* recursive canonicalization;
* preserved array ordering;
* `-0` normalized consistently;
* non-finite numbers rejected;
* unsupported runtime objects rejected.

The serializer must explicitly reject or handle:

```text
Date
Map
Set
BigInt
Function
Symbol
undefined
class instances
```

unless an explicit canonical representation is defined.

---

# 54. SIMULATION RESULT VS SIMULATION METADATA

These are different concepts.

## SimulationResult

Must be deterministic.

It contains:

* identities;
* hashes;
* counts;
* positions;
* metrics;
* equity results;
* research outputs.

## SimulationMetadata

May contain operational information such as:

```text
created_at
runtime
environment information
```

Operational metadata must not change the deterministic research-result identity.

---

# 55. DETERMINISTIC POSITION ORDER

Positions must have deterministic ordering.

Recommended order:

```text
entry_timestamp_us ASC
entry_candle_index ASC
position_id lexical order
```

This prevents identical simulations from producing different serialized result orders.

---

# 56. HYPOTHETICAL AGGREGATE EQUITY

QuantForge distinguishes:

## Isolated hypothesis analysis

Each signal/position is analyzed independently.

from:

## Hypothetical aggregate equity

All eligible paper positions are combined into a research equity simulation.

These are not the same experiment.

Aggregate equity starts at:

```text
100,000
```

Open positions are marked-to-market using the completed candle close.

Entry fees are deducted when the position opens.

Overlapping positions are allowed.

There is no capital reservation in this baseline aggregate research simulation.

---

# 57. PERIODIC RETURNS

Periodic equity returns are calculated only where observations are temporally contiguous.

Require:

```text
timestamp_current
-
timestamp_previous
==
interval_duration_us
```

If there is a gap:

```text
return = null
```

Invalid/non-positive equity values are excluded from return calculations.

---

# 58. SHARPE RATIO

Annualization uses the square root of the number of periods per year.

For crypto:

```text
1 minute:
K = 525600

1 hour:
K = 8760

1 day:
K = 365
```

Sharpe uses:

```text
Sharpe
=
mean(return)
/
sample_std(return)
×
sqrt(K)
```

The standard deviation uses the appropriate sample denominator.

Do NOT multiply by `K`.

---

# 59. SORTINO RATIO

Baseline:

```text
MAR = 0
```

If the downside denominator is zero:

```text
Sortino = null
```

Do not manufacture an infinite score.

---

# 60. MAXIMUM DRAWDOWN

Maximum drawdown must be non-negative under the normal definition.

However, the equity curve itself may become negative under a hypothetical accounting scenario.

Therefore the implementation must not impose an unjustified:

```text
MDD <= 1
```

restriction.

---

# 61. TRADE METRICS

Closed-trade metrics should be calculated using closed positions only.

Examples:

* trade count;
* win rate;
* gross profit;
* gross loss;
* net PnL;
* profit factor;
* average trade return;
* cumulative return;
* maximum drawdown;
* Sharpe;
* Sortino.

If the denominator is zero or the metric is mathematically undefined:

```text
return null
```

Do not fabricate zero values that imply a valid measurement.

---

# 62. MAE / MFE

Maximum Adverse Excursion and Maximum Favorable Excursion are intentionally deferred until their exact path semantics are formally specified.

Do not implement an arbitrary MAE/MFE definition merely because the field appears useful.

A research metric must have a precise contract before implementation.

---

# 63. DATA LEAKAGE: ABSOLUTE PRIORITY

The most dangerous failure mode in QuantForge is future leakage.

Examples of forbidden behavior:

```text
future candle → past feature
future label → training feature
future volatility → decision
future spread → historical execution decision
future price → signal eligibility
future data → normalization
```

Every feature must answer:

> “Could this exact value have been known at the decision timestamp?”

If not, it cannot be used.

---

# 64. ZERO-LEAKAGE TESTING

QuantForge uses multiple leakage tests.

## Future extension invariance

Appending future data after the evaluation point must not change earlier features/signals.

## Future mutation invariance

Changing future data must not change earlier decisions.

## Temporal isolation

A sample must not access data beyond its permitted temporal boundary.

These are not optional tests.

---

# 65. SYNTHETIC GBM

Synthetic Geometric Brownian Motion data may be used for:

* infrastructure testing;
* deterministic replay;
* execution mechanics;
* numerical benchmarks;
* regression tests.

It must NOT be presented as evidence of real-market predictive power.

Synthetic performance does not establish real-market edge.

---

# 66. WHY CRYPTO IS THE INITIAL MARKET

QuantForge begins with:

```text
BTC/USDT
1 minute
```

because it provides a clean laboratory for the current architecture:

* continuous 24/7 market;
* high-frequency observations;
* granular trades;
* candle aggregation;
* clear event chronology;
* suitable environment for testing latency and slippage;
* no need to model traditional exchange opening/closing sessions in the first baseline.

This is an engineering starting point, not a claim that crypto is inherently easier to predict.

---

# 67. FUTURE MULTI-ASSET EXPANSION

The architecture should eventually support:

```text
BTC/USDT
ETH/USDT
other liquid crypto pairs
Forex
Equities
Futures
Indexes
```

But this must happen after the baseline research pipeline is stable.

Market-specific differences may include:

* trading sessions;
* market holidays;
* tick sizes;
* contract specifications;
* spreads;
* fees;
* gaps;
* corporate actions;
* rollover;
* instrument identity;
* quote/base conventions.

Therefore:

> Do not hard-code crypto assumptions into the core domain model unless the assumption is explicitly marked as market-specific.

---

# 68. ARCHITECTURAL MODULARITY

The conceptual package architecture is:

```text
packages/
services/
```

with major services including:

```text
market-data
market-state
feature-engine
pattern-engine
statistical-engine
signal-engine
paper-execution
```

The exact repository structure must follow the existing QuantForge workspace rather than creating duplicate abstractions.

---

# 69. PHASE 5 PACKAGE

Current:

```text
services/statistical-engine/
```

Core components:

```text
types.ts
StatisticalEngineConfig.ts
MetaLabelCandidateBuilder.ts
MetaFeatureBuilder.ts
ResearchCostModel.ts          # default round-trip cost 12 bps (5 bps fee + 1 bps slippage per leg x 2; LEGACY_ONE_WAY 6 bps opt-in)
MetaLabelBuilder.ts           # default executable open-to-open labels: open[i+1] -> open[i+1+H]
LogisticMetaModel.ts
RidgeReturnModel.ts
PurgedWalkForward.ts          # retained for hyperparameter tuning / legacy reference
ExpandingWalkForward.ts       # authoritative one-way expanding walk-forward out-of-fold evaluation
FoldManifest.ts               # canonical hashed fold manifest (ewf-v1.1.0)
CanonicalSerializer.ts
ModelEvaluator.ts
ModelLineage.ts
StatisticalEngine.ts
index.ts
```

Phase 5.1 verification baseline: `47/47` test files, `269/269` tests passing (`103/103` across 17 Phase 5 test files).

---

# 70. PHASE 6 PACKAGE

Proposed:

```text
services/signal-engine/
services/paper-execution/
```

Signal engine responsibilities:

* candidate eligibility;
* feature snapshot verification;
* ResearchSignal creation;
* deterministic signal IDs;
* rejection reasons;
* signal manifest.

Paper execution responsibilities:

* simulation clock;
* execution requests;
* latency;
* fill selection;
* slippage;
* fees;
* position lifecycle;
* PnL;
* aggregate equity;
* metrics;
* deterministic result.

---

# 71. DEPENDENCY PHILOSOPHY

QuantForge should use:

```text
existing internal packages
```

before introducing new external dependencies.

Avoid unnecessary heavy frameworks.

Particularly avoid blindly adding:

* TensorFlow;
* PyTorch;
* large ML frameworks;
* live exchange SDKs;
* private-key libraries;
* execution SDKs.

Every dependency must have a research or engineering justification.

---

# 72. IMPLEMENTATION RULE

Antigravity MUST NOT implement a phase merely because the plan appears detailed.

The workflow is:

```text
Contract
   ↓
Audit
   ↓
Reconciliation
   ↓
Approval
   ↓
Implementation
   ↓
Tests
   ↓
Source audit
   ↓
Final gate
   ↓
Next phase
```

Never:

```text
Plan → immediately code
```

---

# 73. CONTRACT-FIRST DEVELOPMENT

Before implementation:

1. Define the mathematical contract.
2. Define the data contract.
3. Define temporal semantics.
4. Define failure semantics.
5. Define deterministic identity.
6. Define lineage.
7. Define tests.
8. Audit dependencies.
9. Resolve contradictions.
10. Obtain explicit phase approval.

Only then implement.

---

# 74. DO NOT TRUST PASS TABLES BLINDLY

If a generated implementation report says:

```text
55/55 PASS
```

Antigravity must still inspect source code when requested.

A test can pass while the contract is wrong.

A contract can say PASS while the implementation contradicts it.

Therefore:

> **Source code is authoritative for implementation behavior.**

Tests are evidence.

Contracts define intended behavior.

Audits determine whether implementation matches the contract.

---

# 75. MATHEMATICAL PRECISION

All formulas must be implemented exactly.

For sample standard deviation:

```text
sigma =
sqrt(
    1 / (W - 1)
    *
    sum(
        (x_i - mean)^2
    )
)
```

The square root is mandatory.

Never replace:

```text
sqrt(...)
```

with:

```text
(...)
```

because that changes the quantity from standard deviation to variance.

When copied/rendered text visually omits the √ symbol but the implementation uses `Math.sqrt`, the implementation is authoritative.

---

# 76. FINANCIAL TIME SCALE

Crypto operates continuously.

Annualization factors:

```text
1 minute = 525600 periods/year

1 hour = 8760 periods/year

1 day = 365 periods/year
```

Annualization uses:

```text
sqrt(K)
```

for volatility-based ratios.

---

# 77. TIMESTAMP UNIT

QuantForge uses microseconds where explicitly specified:

```text
timestamp_us
```

Timestamps must be deterministic integers.

Do not silently mix:

```text
milliseconds
seconds
microseconds
nanoseconds
```

within one contract.

Every API must make its unit explicit.

---

# 78. IDENTIFIER PHILOSOPHY

IDs are identifiers.

They are not features.

Never use:

```text
pattern_id
model_id
dataset_id
signal_id
```

as numerical magnitudes.

When deterministic identity is required, use cryptographic hashing of canonical inputs.

Primary algorithm:

```text
SHA-256
```

---

# 79. CONFIGURATION IDENTITY

Any behavior-affecting configuration must be represented in the appropriate configuration hash.

This includes, where applicable:

```text
latency_mode
latency parameters
slippage_model
slippage parameters
fee parameters
interval_us
volatility_window
execution thresholds
signal thresholds
horizon
seed
```

A configuration change that changes simulation behavior must change the relevant identity.

---

# 80. CURRENT PHASE 6 FINAL RECONCILIATIONS

Before implementation, resolve:

## P6-R56 — Configuration completeness

The configuration schema must explicitly include all behavior-affecting parameters, including:

```text
latency_mode
slippage_model
interval_us
volatility_window
```

where configurable.

---

## P6-R57 — Feature snapshot dataset binding

Define an authoritative FeatureSnapshotIdentity and its resolution/validation process.

It must establish:

```text
feature_snapshot.dataset_identity
==
simulation.dataset_identity
```

---

## P6-R58 — Deep ResearchSignal immutability

`readonly` alone is insufficient.

Implement and test actual runtime immutability / defensive isolation.

---

## P6-R59 — Safe derived timestamp arithmetic

Every derived timestamp must be checked after arithmetic.

Examples:

```text
decision + latency
```

```text
simulation_exec + max_fill_wait
```

must remain safe non-negative integers.

---

## P6-R60 — Model output and reference price validation

Explicitly validate:

```text
p_meta != null → finite

predicted_return != null → finite

reference_price → finite and > 0
```

Use deterministic rejection reasons.

---

# 81. CURRENT PROJECT GATE

The project status should currently be interpreted as:

```text
PHASE 1     APPROVED / CLOSED
PHASE 2     APPROVED / CLOSED
PHASE 3     APPROVED / CLOSED
PHASE 4     APPROVED / CLOSED
PHASE 5     APPROVED / CLOSED

PHASE 6     CONTRACT RECONCILIATION
            IMPLEMENTATION NOT YET AUTHORIZED
```

This distinction is mandatory.

Do not begin Phase 6 coding until the remaining contract reconciliation is formally accepted.

---

# 82. TESTING PHILOSOPHY

Every important contract must have a corresponding test.

Testing categories include:

```text
unit tests
integration tests
boundary tests
zero-leakage tests
determinism tests
lineage tests
mathematical tests
serialization tests
cardinality tests
configuration validation tests
regression tests
```

---

# 83. DETERMINISTIC REPLAY

Given identical:

```text
dataset
configuration
model IDs
signal manifest
seed
```

QuantForge must produce the same deterministic result.

Conceptually:

```text
same inputs
+
same contract
=
same result
```

If two identical simulations produce different research results, investigate immediately.

---

# 84. RESEARCH RESULT INTERPRETATION

QuantForge should never conclude:

> “The AI knows where BTC will go.”

Instead, use language such as:

> “Under this dataset, feature configuration, horizon, validation scheme, and cost model, the tested hypothesis demonstrated X statistical behavior.”

This is scientifically defensible.

---

# 85. ACCURACY IS NOT THE PRIMARY OBJECTIVE

A model with:

```text
60% accuracy
```

is not automatically better than:

```text
54% accuracy
```

The important questions include:

* What is the class balance?
* What is the expected return?
* What is the return distribution?
* What is the transaction cost?
* What is the drawdown?
* Does performance persist out-of-sample?
* Does performance persist across regimes?
* Does performance survive execution assumptions?
* Is the result statistically stable?

---

# 86. WHAT COUNTS AS A GOOD RESULT

A strong research result should ideally demonstrate:

```text
positive out-of-sample expectancy
+
reasonable stability
+
cost-adjusted edge
+
low leakage risk
+
reproducibility
+
robustness across periods
+
robustness across regimes
```

Not merely:

```text
high backtest return
```

---

# 87. WHAT COUNTS AS A BAD RESULT

These are warning signs:

```text
99% training accuracy
```

with poor validation performance.

Or:

```text
500% backtest return
```

with suspiciously low drawdown.

Or:

```text
70% win rate
```

that disappears after fees.

Or:

```text
excellent performance
```

that depends on one specific parameter configuration.

These results must trigger investigation, not celebration.

---

# 88. OVERFITTING CONTROL

QuantForge must resist:

* parameter hunting;
* repeated tuning against the same test set;
* pattern mining without correction;
* feature leakage;
* future information;
* random temporal splits;
* excessive model complexity;
* hidden data transformations;
* cherry-picked time periods.

A model should not be declared successful because one configuration happened to produce a spectacular historical curve.

---

# 89. RESEARCH EXPERIMENT IDENTITY

A future experiment should be identifiable by something equivalent to:

```text
Experiment
├── Dataset
├── Instrument
├── Interval
├── Feature Set
├── Pattern Library
├── Horizon
├── Direction
├── Label Configuration
├── Cost Configuration
├── Model
├── Hyperparameters
├── Validation
├── Execution Configuration
└── Seed
```

Changing a meaningful component creates a different experiment.

---

# 90. FUTURE MULTI-MARKET ARCHITECTURE

When QuantForge eventually expands beyond crypto, the abstraction should become:

```text
Market
   ↓
Instrument
   ↓
Event Schema
   ↓
Market State
   ↓
Feature Engine
   ↓
Pattern Engine
   ↓
Statistical Engine
   ↓
Signal Engine
   ↓
Paper Execution
   ↓
Evaluation
```

Market-specific adapters should sit at the boundary.

Core research logic should remain market-agnostic wherever mathematically possible.

---

# 91. EXPECTED LONG-TERM ROADMAP

## Stage A — Foundation

Completed:

```text
Phase 1
Phase 2
Phase 3
Phase 4
Phase 5
```

---

## Stage B — Execution Research

Current:

```text
Phase 6
```

Goal:

Establish realistic deterministic paper execution.

---

## Stage C — BTC Robustness Research

After Phase 6:

Test:

* different periods;
* different regimes;
* different horizons;
* different thresholds;
* stability;
* sensitivity;
* robustness.

---

## Stage D — ETH Generalization

Test whether the research methodology generalizes beyond BTC.

---

## Stage E — Multi-Crypto

Test multiple sufficiently liquid crypto instruments.

---

## Stage F — Market Abstraction

Only after sufficient evidence:

```text
crypto
→ forex
→ equities
→ futures
```

with market-specific adapters.

---

# 92. WHAT ANTIGRAVITY SHOULD DO WHEN ASKED TO MODIFY QUANTFORGE

Before modifying code, Antigravity should ask:

1. Which phase does this change belong to?
2. Does it alter an existing contract?
3. Does it alter mathematical semantics?
4. Does it alter temporal semantics?
5. Does it affect leakage?
6. Does it affect deterministic identity?
7. Does it affect lineage?
8. Does it affect configuration hashing?
9. Does it change existing tests?
10. Does it violate a phase boundary?

If yes, update the contract before implementation.

---

# 93. WHAT ANTIGRAVITY MUST NEVER DO

Never silently:

* change a formula;
* change horizon semantics;
* change event ordering;
* change feature ordering;
* add future information;
* change target definitions;
* alter transaction costs;
* change execution timing;
* introduce wall-clock time;
* add live exchange functionality;
* add private-key support;
* add order routing;
* change an ID algorithm;
* change canonical serialization;
* remove a failing test merely to obtain green CI;
* weaken a test without a contract justification;
* treat a backtest result as proof of future profitability.

---

# 94. WHEN A TEST FAILS

Do not immediately patch the test.

First determine:

```text
Is the implementation wrong?
Is the test wrong?
Is the contract ambiguous?
Are two contracts inconsistent?
Is the source implementation outdated?
```

Then reconcile the contract.

The correct sequence is:

```text
Failure
→ Investigation
→ Contract/source comparison
→ Decision
→ Patch
→ Test
→ Audit
```

---

# 95. WHEN ANTIGRAVITY DISCOVERS A CONTRADICTION

If two requirements conflict:

Do NOT silently choose one.

Instead:

```text
1. Identify contradiction.
2. Identify affected components.
3. Explain consequences.
4. Propose a deterministic resolution.
5. Update the contract.
6. Re-audit.
7. Only then implement.
```

---

# 96. SOURCE OF TRUTH HIERARCHY

When interpreting QuantForge, use this hierarchy:

```text
1. Explicit approved mathematical contract
2. Explicit approved architecture contract
3. Verified source implementation
4. Verified automated tests
5. Implementation reports
6. Generated summaries
```

A generated report saying “PASS” must not override contradictory source behavior.

---

# 97. ENGINEERING STYLE

QuantForge code should prioritize:

* explicitness;
* strong typing;
* deterministic behavior;
* small modules;
* testability;
* pure functions where possible;
* clear domain objects;
* minimal hidden state;
* explicit error handling;
* explicit units;
* explicit temporal semantics.

Avoid clever code when straightforward code is safer.

---

# 98. DOCUMENTATION STYLE

Documentation should explain:

```text
WHAT
WHY
HOW
INVARIANTS
EDGE CASES
FAILURE CONDITIONS
TESTS
```

Do not document only the happy path.

For every major component, explain what happens when:

* data is missing;
* data is duplicated;
* data arrives late;
* history is insufficient;
* price is invalid;
* model output is invalid;
* timestamps overflow;
* no fill occurs;
* position remains open;
* denominator is zero;
* dataset changes;
* configuration changes.

---

# 99. THE MOST IMPORTANT MENTAL MODEL

Antigravity should think of QuantForge as:

```text
RESEARCH LABORATORY
```

not:

```text
TRADING BOT
```

The platform exists to test hypotheses.

For example:

```text
Hypothesis:
Pattern U-N-U may contain directional information.

System 1:
Detect U-N-U.

System 2:
Estimate whether LONG or SHORT hypothesis
has favorable statistical evidence.

Validation:
Test out-of-sample without leakage.

Execution:
Simulate realistic next-candle entry,
latency, slippage and fees.

Evaluation:
Determine whether the edge survives.

Conclusion:
Accept / reject / investigate further.
```

That is QuantForge.

---

# 100. FINAL PROJECT DEFINITION

The simplest complete definition of QuantForge is:

> **QuantForge is a deterministic quantitative research platform designed to discover, evaluate, validate, and simulate statistical market hypotheses using strict temporal integrity, leakage prevention, reproducible machine-learning experiments, and realistic paper execution.**

Its first laboratory environment is:

```text
BTC/USDT
1-minute candles
```

Its analytical architecture is:

```text
Market Data
→ Market State
→ Features
→ System 1 Pattern Detection
→ System 2 Statistical Meta-Labeling
→ Research Signal
→ Paper Execution
→ PnL / Equity
→ Statistical Evaluation
```

Its core scientific constraint is:

> **No information from the future may influence a decision made in the past.**

Its core engineering constraint is:

> **The same inputs, configuration, models, dataset, and seed must produce the same deterministic research result.**

Its core research constraint is:

> **A model is not considered valuable merely because it performs well in-sample.**

Its core execution constraint is:

> **Theoretical predictions must be separated from executable paper results.**

Its core safety boundary is:

> **QuantForge remains a research and paper-execution platform; live trading, real-money execution, private credentials, and exchange order routing are outside the project scope.**

---

# 101. CURRENT ACCEPTANCE STATE

At the time this document is established:

```text
Phase 1
APPROVED / CLOSED
24/24 tests

Phase 2
APPROVED / CLOSED
55/55 tests

Phase 3
APPROVED / CLOSED
29/29 tests

Phase 4
APPROVED / CLOSED
58/58 tests

Phase 5
APPROVED / CLOSED
48/48 phase tests
214/214 cumulative tests

Phase 6
CONTRACT-FIRST
IMPLEMENTATION NOT AUTHORIZED
```

Phase 6 must resolve:

```text
P6-R56
P6-R57
P6-R58
P6-R59
P6-R60
```

before implementation begins.

---

# 102. FINAL INSTRUCTION TO ANTIGRAVITY

Treat this document as the **North Star specification** for QuantForge.

Do not interpret it as permission to implement every component immediately.

When a future task is given, first determine:

```text
What phase?
What contract?
What dependency?
What temporal boundary?
What data lineage?
What deterministic identity?
What tests?
What boundary?
What acceptance gate?
```

If the requested change conflicts with this specification, stop and identify the conflict before coding.

If a mathematical definition is ambiguous, stop and resolve it before implementation.

If a source implementation contradicts the documented contract, report the contradiction.

If a test passes but the underlying contract is wrong, do not consider the system correct.

If a model performs exceptionally well, investigate leakage and overfitting before celebrating.

If a model performs poorly, do not artificially tune the system merely to produce a better result.

The goal is not to make QuantForge look successful.

The goal is to make QuantForge **capable of discovering whether success is real**.

---

# 103. NORTH STAR

The entire project can ultimately be reduced to this principle:

```text
DATA
  ↓
EVIDENCE
  ↓
HYPOTHESIS
  ↓
MODEL
  ↓
VALIDATION
  ↓
REALISTIC SIMULATION
  ↓
REPRODUCIBLE RESULT
  ↓
SCIENTIFIC CONCLUSION
```

Not:

```text
DATA
  ↓
AI
  ↓
PROFIT
```

That distinction is the foundation of QuantForge.

**END OF MASTER SPECIFICATION**


---

# ARCHITECTURAL ADDENDUM — LOCAL-FIRST & OFFLINE-CAPABLE CONSTITUTION

Ratified as permanent architectural principles for QuantForge across all current and future phases:

1. **Local-first:** All core application logic and primary computation run on the local machine.
2. **Local AI/ML:** System 1 (Deterministic Pattern Engine) and System 2 (Statistical / ML Meta-Label Filter) operate purely locally without third-party AI APIs.
3. **Offline-capable:** Training, inference, backtesting, and deterministic paper execution using local data must run without internet access. Offline capability MUST be verified by automated acceptance tests (not merely claimed in architecture documentation).
4. **External data is optional:** Internet access is only ever required optionally when retrieving fresh market data from an external market-data provider adapter.
5. **No vendor lock-in:** Zero dependency on OpenRouter, OpenAI API, Gemini API, Claude API, or hosted LLM/ML inference services.
