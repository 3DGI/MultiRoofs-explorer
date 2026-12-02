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