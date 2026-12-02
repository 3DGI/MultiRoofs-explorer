This is a classic case for a **naive Bayes–style combination with fuzzy membership scores** — it naturally handles both of your complications (per-category ranges, and buildings with different subsets of attributes).

## Core idea

For each category *c* (of your 7) and each available attribute *a*, convert the attribute value into a suitability score *s<sub>c</sub>(a)* ∈ [0, 1], then combine the scores per category:

$$P(c \mid \text{building}) = \frac{\pi_c \cdot \prod_{a \,\in\, \text{available}} s_c(a)^{w_a}}{\sum_{c'} \pi_{c'} \cdot \prod_{a \,\in\, \text{available}} s_{c'}(a)^{w_a}}$$

- **π<sub>c</sub>** = prior probability of each category (use the base rate if you know it, otherwise uniform).
- **w<sub>a</sub>** = weight per attribute (set to 1 initially; use it to down-weight attributes you trust less or that correlate with others).
- Normalize across the 7 categories so the outputs sum to 1.

## Step 1 — Turn ranges into smooth scores

Don't use a crisp "inside range = 1, outside = 0" rule: a single attribute slightly outside its range would then veto a category entirely. Instead use a trapezoid (fuzzy membership) function:

- 1.0 inside the suitable range
- decaying smoothly to ~0 as the value moves away from the range
- floor it at a small ε (e.g. 0.01–0.05) so no attribute can fully kill a category

```mermaid
graph LR
    A[attribute value] --> B[trapezoid score per category]
    B --> C[multiply weighted scores + prior]
    C --> D[normalize over 7 categories]
    D --> E[P category_1 ... category_7]
```

## Step 2 — Missing attributes

The multiplication handles this automatically and principledly: **just skip the factor** for attributes the building doesn't have. This is exactly what Bayes' rule does when marginalizing over a missing variable.

Two consequences to handle:

1. **Buildings with fewer attributes get flatter (less confident) probabilities.** That's correct behavior — report it. A good measure is the entropy of the output distribution, or simply the number of attributes used.
2. **The scale shifts with attribute count**, which biases comparisons between buildings. A common fix: use the *geometric mean* instead of the product (divide the sum of log-scores by Σw<sub>a</sub> of the attributes actually used):

$$\log P(c) \propto \log \pi_c + \frac{\sum_a w_a \log s_c(a)}{\sum_a w_a}$$

## Step 3 — Watch out for correlated attributes

Volume, roof slope, and year of construction are not independent (big buildings ≠ steep slopes, etc.), so naive multiplication **double-counts evidence** and produces overconfident probabilities. Mitigations, in increasing order of effort:

- Down-weight correlated attributes manually via w<sub>a</sub>.
- Add a "softening exponent" τ < 1 on the scores: s<sup>τ</sup> flattens the output distribution.
- **Calibrate with labeled data** (see below).

## If you have any labeled buildings

If even a few hundred buildings with known categories exist, don't hand-tune: take log s<sub>c</sub>(a) as features and fit a multinomial **logistic regression** (it learns the weights, priors, and softening automatically), or train **gradient boosting** (XGBoost/LightGBM), which handles missing values natively — you'd get a better-calibrated model than any hand-built combination. The hand-built Bayes version above is best when your ranges come purely from expert knowledge and labels are scarce.

## Minimal worked example

Building with volume = 12,000 m³, roof slope = 25°, no year available. Priors uniform. Weights = 1.

| | cat_1 | cat_2 | cat_3 |
|---|---|---|---|
| s(volume) | 0.9 | 0.3 | 0.1 |
| s(slope) | 0.6 | 0.8 | 0.4 |
| product | 0.54 | 0.24 | 0.04 |
| **normalized** | **0.66** | **0.29** | **0.05** |

Note cat_2 "won" on slope but lost overall — the combination rewards categories that are *consistently* suitable, which is usually the behavior you want.

Would you like help implementing this (e.g., as a Python script where you define the ranges per category per attribute), or with defining the trapezoid parameters from your ranges?

---

Yes — that's exactly the trapezoid membership function I mentioned, and it's a good design. You'd parametrize each (attribute, category) pair as:

**`[lo_core, hi_core, falloff_left, falloff_right]`** — full score 1.0 inside `[lo_core, hi_core]`, linearly decaying to the floor over the falloff distances outside.

```svg
<svg width="440" height="150" xmlns="http://www.w3.org/2000/svg">
  <line x1="30" y1="110" x2="420" y2="110" stroke="#888"/>
  <polyline points="40,108 120,20 300,20 380,108" fill="none" stroke="#2563eb" stroke-width="2.5"/>
  <text x="125" y="38" font-size="11" fill="#2563eb">core range (score = 1)</text>
  <text x="30" y="128" font-size="11" fill="#555">lo − falloff_L</text>
  <text x="118" y="128" font-size="11" fill="#555">lo_core</text>
  <text x="278" y="128" font-size="11" fill="#555">hi_core</text>
  <text x="358" y="128" font-size="11" fill="#555">hi + falloff_R</text>
  <text x="42" y="55" font-size="11" fill="#999">← slope steepness = 1/falloff →</text>
  <text x="200" y="18" font-size="12" font-weight="bold" fill="#333">suitability score</text>
</svg>
```

## Two design choices to make consciously

**1. How steep is the slope?**

The falloff distance is your per-attribute "strictness" knob, and it's more intuitive to express it in the attribute's own units than as a slope coefficient:

- year of construction: falloff of ~10 years (a 1985 building is still decently "suitable" for a category whose core is 1960–1980)
- roof slope: falloff of ~10°
- volume: falloff of maybe 20–30% of the core range

One warning: let it decay to a small **floor (e.g. 0.01–0.05), not to exact 0**. If a value can score exactly 0 and you combine multiplicatively, one bad attribute vetoes the category entirely — even if six other attributes scream that it's the right one.

**2. How do the weights mix?**

"Weighting to obtain a probability" can mean two quite different things, and you should pick deliberately:

- **Weighted geometric mean** (weights on log-scores, my earlier formula): *conjunctive* — a category needs all attributes to be reasonably suitable. One attribute scoring ~0 drags the category down hard. Best when your categories are genuinely defined by the conjunction of attributes.
- **Weighted arithmetic mean** (just Σ w<sub>a</sub>·s<sub>c</sub>(a) / Σ w<sub>a</sub>, then normalize): *averaging* — one bad attribute can be compensated by strong evidence from the others. Flatter, more forgiving probabilities.

Practical difference: with volume strongly unsuitable but slope and year both perfect, the geometric mean will heavily punish the category, the arithmetic mean will barely care. If you're unsure, the **arithmetic mean is the safer starting point** — it's harder to get wildly wrong, and you can always sharpen later by lowering the floor or switching pooling.

Same trapezoid scoring functions either way; the only change is the combination line. That's a nice property of your design: you can tune scores, weights, and the pooling rule independently.

One thing I'd still recommend: whatever you choose, sanity-check the output probabilities on a handful of buildings whose category you know by heart. If they're consistently overconfident (one category at 0.99 that turns out wrong), widen the falloffs or switch to the arithmetic pooling — overconfidence in this setup almost always comes from falloffs that are too steep.

---

Sure — here's the same trapezoid scoring function, concretized for **roof slope in degrees**. I've drawn two example categories so you can see how one attribute produces a different score per category (the values are placeholders — plug in your own ranges):

```svg
<svg width="470" height="175" xmlns="http://www.w3.org/2000/svg">
  <!-- axes -->
  <line x1="40" y1="110" x2="445" y2="110" stroke="#888"/>
  <line x1="40" y1="15" x2="40" y2="110" stroke="#888"/>
  <text x="46" y="24" font-size="10" fill="#555">1.0</text>
  <text x="46" y="108" font-size="10" fill="#555">floor</text>
  <text x="225" y="165" font-size="11" font-weight="bold" fill="#333">roof slope (°)</text>
  <text x="4" y="65" font-size="11" font-weight="bold" fill="#333" transform="rotate(-90 12,65)">score</text>

  <!-- category_1: pitched roof, core 35–50°, falloff 10° -->
  <polyline points="40,105 179,105 235,20 319,20 374,105 445,105" fill="none" stroke="#2563eb" stroke-width="2.5"/>
  <!-- category_2: flat roof, core 0–10°, falloff 8° -->
  <polyline points="40,20 96,20 140,105 445,105" fill="none" stroke="#dc2626" stroke-width="2.5"/>

  <!-- ticks -->
  <text x="38" y="125" font-size="10" fill="#555">0</text>
  <text x="173" y="125" font-size="10" fill="#555">25</text>
  <text x="229" y="125" font-size="10" fill="#555">35</text>
  <text x="313" y="125" font-size="10" fill="#555">50</text>
  <text x="369" y="125" font-size="10" fill="#555">60</text>
  <text x="440" y="125" font-size="10" fill="#555">70</text>

  <!-- legend -->
  <line x1="290" y1="30" x2="315" y2="30" stroke="#2563eb" stroke-width="2.5"/>
  <text x="320" y="34" font-size="10" fill="#333">cat_1: core 35–50°, falloff 10°</text>
  <line x1="290" y1="48" x2="315" y2="48" stroke="#dc2626" stroke-width="2.5"/>
  <text x="320" y="52" font-size="10" fill="#333">cat_2: core 0–10°, falloff 8°</text>
</svg>
```

## The function behind it

For the blue example (core 35–50°, falloff 10°, floor 0.03), the piecewise formula in slope θ is:

$$s(\theta) = \begin{cases} 0.03 & \theta < 25° \text{ or } \theta > 60° \\ \dfrac{\theta - 25}{10} & 25° \le \theta < 35° \\ 1 & 35° \le \theta \le 50° \\ \dfrac{60 - \theta}{10} & 50° < \theta \le 60° \end{cases}$$

So a building with a 30° roof scores **0.5** for category_1, and one with a 42° roof scores **1.0** — while the red category would give both buildings its floor score, since 30° and 42° are far outside even its falloff zone.

A few roof-slope-specific notes:

- **Left clamping**: for flat-roof categories, clamp the score at 1.0 for θ ≤ 0 — slopes can't go negative, so there's no left falloff.
- **Falloff in degrees** (~8–10°) is much more interpretable than a slope coefficient — tune it by asking "how many degrees off the ideal range does a roof stop looking like this category?"
- Notice the two curves **only overlap where scores are low** — that's healthy. If two of your 7 categories have overlapping cores on roof slope, that attribute won't discriminate between them, and the weighting/combination step will (correctly) lean on your other attributes to separate them.

If you tell me your actual 7 categories and their slope ranges, I can parametrize all seven curves.