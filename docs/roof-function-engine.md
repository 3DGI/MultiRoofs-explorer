# Roof function engine

## Capacity

*How do we compute the Capacity for a single roof surface when a roof-function has multiple requirements?*

For one roof surface and one roof function, the **lowest known requirement score** sets the base capacity. 
Each applicable requirement, such as slope or area, gets its own score from 0 to 1. 
We take the minimum, then multiply it by the Building-level preference factor and round to two decimals.

For example, if mobility scores **0.81** for area and **1.00** for every other requirement, the base capacity is **0.81**. 
With a preference factor of **0.60**, the final capacity is **0.49** (`0.81 × 0.60`, rounded).

- A known requirement score of **0** makes capacity **0**.
- A missing requirement is skipped when taking the minimum. If capacity is positive, the status is **Unverified**.
- If every requirement is missing, capacity is **Unscored**.

*How does missing Preference data impact the Capacity calculation?*

The available data can support a **provisional capacity**. 
If no applicable preferences can be scored, the engine uses a multiplier of `1`, so the capacity equals the lowest known requirement score. 
For example, a roof with a lowest requirement score of `0.81` gets a capacity of `0.81` until preference data is available.

A **known failed requirement** is conclusive under the current rules. 
If the roof scores `0` for slope, missing preferences cannot change the exclusion. 
If every requirement is missing, the roof is **Unscored**.

A positive capacity can still be labeled **Feasible** or **Weak** when only preferences are missing. 
In that case, **certainty** shows how much evidence is available. 
The **Unverified** status is reserved for missing requirements.

## Multifunctionality

Select **Calculate combinations** in **Roof assessment** to score layouts for the imported roof surfaces. Choose a surface and open **Combination results** to see its scores. Applying new assessment parameters clears the saved results so they can be recalculated.

For each roof surface the engine asks whether the functions in a particular layout can work together. 
Workbook v9 defines the layouts in `Combinations` and evaluates them in block D of `3 Fit and scenario`. 
Each option has two results worth reading together. 
Its **score** (0–1) expresses how well the surface suits the layout. 
Its **status** also accounts for whether the building can support that layout.

### Side by side · when the roof area limits the score

Option **C015** reserves 55% of the surface for extensive greenery and 45% for social use. 
The catalogue gives the area limits for that whole layout in square metres. 
On the lower end of its area trapezoid, 22 m² or less scores 0, and 56 m² earns full credit. 
Between those sizes the score rises linearly. 
The engine uses the area of this one roof surface because the catalogue already accounts for the 55/45 split.

On a **47.1 m²** surface, the area score is `(47.1 − 22) / (56 − 22) = 0.74`, rounded. 
If greenery and social use each score 1.00 individually, the combination scores **0.74**, the lowest of the three values. 
The fractional area score also flags this option as **borderline**.

### Stacked · when the building's load-bearing capacity limits the status

Option **C009** places an extensive green roof over water storage on the same footprint. 
Each layer requires 3 points of load-bearing capacity on the workbook's scale. 
Stacking them requires **6 points** beneath that footprint. 
For a side-by-side layout, the catalogue uses the highest requirement among the separate parts. 
For C015, those parts require 3 and 6 points, so the building also needs 6 points.

The engine reads the option's minimum from `requiredLoadBearingCapacity` and the building's available points from `+building-load-bearing-capacity`. 
Suppose C009 scores 1.00 for area, 1.00 for greenery and 0.96 for water. 
With all member requirements known and the default feasibility threshold of 0.50, the result for `C009` varies as follows.

| Building's available load-bearing capacity | Combination score | Status | Reason |
| --- | --- | --- | --- |
| 6 points | 0.96 | Feasible | The building meets the 6-point requirement. |
| 5 points | 0.96 | Excluded | The stacked layers require more capacity than the building provides. |
| Unknown | 0.96 | Unverified | The engine can score suitability but cannot verify structural support. |

### Reading incomplete results

A disallowed layout, a shortfall in load-bearing capacity, an excluded member function or a known score of zero makes the option **Excluded**, even with other inputs missing. 
Otherwise the engine takes the lowest known area or member score. 
If all are missing, the result is **Unscored**. 
A positive score with missing area, load-bearing capacity or member requirement evidence is **Unverified**. 
With those inputs known, a score below the feasibility threshold is **Weak** and a score at or above it is **Feasible**.

The combination inherits the lowest certainty of its member functions. 
It is borderline when any member is borderline or the area score is strictly between 0 and 1. 
Both fields are reported even when the status is Excluded.
