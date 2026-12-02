/**
 * Evaluates individual roof functions and their combinations on each surface.
 *
 * - Criterion — a property being assessed, such as roof slope. The rule in
 *   `rules.criteria` defines its source attribute, unit, and trapezoids.
 * - Requirement — a criterion that applies to the roof function being assessed.
 *   For example, `Roof slope` is a requirement for `water`. A slope of 0°
 *   earns full credit, and the score falls to zero across the 10° margin above it.
 * - Observation — the value read from the source attribute. For example,
 *   `mr_roof-gradient` of `0.4` means the roof surface has a slope of 0.4°.
 *   A missing or non-finite value is represented by `null`.
 * - Requirement score — the observation's fuzzy membership for that roof
 *   function, in [0, 1]. The 0.4° slope earns a requirement score of 0.96 for
 *   `water`. Zero is a known failure. `null` means the input is missing for a
 *   requirement that applies.
 * - Preference factor — the multiplier applied to the lowest known requirement
 *   score. It averages the available Building-level preference scores, such
 *   as the heritage and building typology modifiers, and defaults to 1.
 * - Capacity — the overall suitability for one roof function on one surface.
 *   The result stores capacity in `functions[functionKey].score` and individual
 *   requirement scores in `functions[functionKey].requirements[].score`.
 * - Certainty — the fraction of applicable requirements and preferences with
 *   scorable observations.
 * - Status — a label based on capacity and whether any requirement inputs
 *   are missing.
 * - Borderline — a flag set for non-excluded results when the lowest known
 *   requirement score falls strictly between 0 and 1 after rounding.
 *
 * `docs/fuzzy-membership.md` explains the trapezoid shape.
 * `docs/20261202 - MultiRoofs workbook v9.xlsx` defines the numerical rules in
 * `1 Settings` and shows the scoring pipeline in `2 Capacity`, block F.
 */
import { getBuildingLoadBearingCapacity } from "./building.js";
import { defaultRoofRules, roofFunctionKeys } from "./rules.js";

function roundToTwoDecimals(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Computes one requirement score from an observation and the criterion's
 * trapezoid for the given roof function.
 * In `rules.json`, `[left, lower, upper, right]` stores the workbook's lower
 * limit minus its margin, the lower and upper limits, and the upper limit plus
 * its margin, all in the criterion's unit.
 *
 * The inclusive core `[lower, upper]` scores 1, even at a limit with a
 * zero-width margin. At or beyond either outer point, values outside the core
 * score 0. Between those points and the core, the score rises linearly as
 * `(observation - left) / (lower - left)` or falls as
 * `(right - observation) / (right - upper)`.
 * The requirement score is rounded to two decimals before computing capacity
 * or the borderline flag, so observations near the ends of a margin can score
 * 0 or 1.
 *
 * @param {string} functionKey Roof function key, such as `water`.
 * @param {string} criterion Criterion ID, such as `roof-slope`, or its legacy label.
 * @param {number | null | undefined} observation Observed value in the criterion's unit.
 * @param {typeof defaultRoofRules} [rules] Criteria and trapezoid definitions.
 * @returns {number | null} Requirement score in [0, 1], or null if the criterion
 * does not apply or the observation is missing or non-finite.
 * @example
 * fuzzyMembership("water", "roof-slope", 0.4); // 0.96 (workbook v9, '2 Capacity'!D94)
 */
export function fuzzyMembership(
  functionKey,
  criterion,
  observation,
  rules = defaultRoofRules,
) {
  const rule =
    rules.criteria[criterion] ??
    Object.values(rules.criteria).find(
      (candidate) => candidate.label === criterion,
    );
  if (!rule.appliesTo.includes(functionKey) || !Number.isFinite(observation))
    return null;

  return trapezoidMembership(rule.trapezoids[functionKey], observation);
}

function trapezoidMembership([left, lower, upper, right], observation) {
  // Numerical preferences use null for an unbounded upper limit.
  upper ??= Infinity;
  right ??= Infinity;
  if (observation >= lower && observation <= upper) return 1;
  if (observation <= left || observation >= right) return 0;
  return roundToTwoDecimals(
    observation < lower
      ? (observation - left) / (lower - left)
      : (right - observation) / (right - upper),
  );
}

function lowestKnownRequirementScore(requirementScores) {
  let lowest = null;
  for (const requirementScore of requirementScores) {
    if (
      requirementScore !== null &&
      (lowest === null || requirementScore < lowest)
    )
      lowest = requirementScore;
  }
  return lowest;
}

/**
 * Computes capacity (`2 Capacity`, column N) as the lowest known requirement
 * score (L) times the preference factor (M), rounded to two decimals. A zero
 * requirement score sets capacity to zero. If all applicable requirements lack
 * observations or there are no applicable requirements, capacity is null.
 * In workbook row 97, mobility's lowest requirement score is 0.81 for roof
 * area, and the preference factor of 0.60 yields a capacity of 0.49.
 * @param {Iterable<number | null>} requirementScores One score in [0, 1] per
 * applicable requirement, or null when its observation is missing.
 * @param {number} [preferenceFactor=1] Mean of numeric preference scores, or 1 when none are available.
 * @returns {number | null}
 */
export function computeCapacity(requirementScores, preferenceFactor = 1) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest === null ? null : roundToTwoDecimals(lowest * preferenceFactor);
}

/**
 * Computes certainty (`2 Capacity`, column O) as the share of applicable rules
 * with known inputs, rounded to two decimals. Zero applicable rules gives 0.
 * @param {number} knownRuleCount Number of applicable rules with known inputs.
 * An observation with a score of zero counts.
 * @param {number} applicableRuleCount Total number of applicable rules.
 * @returns {number}
 */
export function computeCertainty(knownRuleCount, applicableRuleCount) {
  return applicableRuleCount === 0
    ? 0
    : roundToTwoDecimals(knownRuleCount / applicableRuleCount);
}

/**
 * Assigns status (`2 Capacity`, column P) using rounded capacity. Zero is
 * Excluded even with missing observations. Null is Unscored (a dash in the
 * workbook). Positive capacity is Unverified if any applicable requirement
 * lacks an observation. With all observations available, capacity at or above
 * the threshold is Feasible and lower capacity is Weak.
 * @param {number | null} capacity Rounded result from computeCapacity.
 * @param {boolean} hasMissingObservations Whether any applicable requirement lacks an observation.
 * @param {number} [feasibilityThreshold] Profile threshold (`Start`, C19). The built-in rules use 0.50.
 * @returns {"Excluded" | "Unscored" | "Unverified" | "Feasible" | "Weak"}
 */
export function computeStatus(
  capacity,
  hasMissingObservations,
  feasibilityThreshold = defaultRoofRules.feasibilityThreshold,
) {
  if (capacity === 0) return "Excluded";
  if (capacity === null) return "Unscored";
  if (hasMissingObservations) return "Unverified";
  return capacity >= feasibilityThreshold ? "Feasible" : "Weak";
}

/**
 * Flags a limiting trapezoid margin when the lowest known rounded requirement
 * score is strictly between 0 and 1. Workbook column Q clears the flag for
 * Excluded results. This helper uses requirement scores alone, so the flag
 * can stay true when a preference factor reduces capacity to zero.
 * @param {Iterable<number | null>} requirementScores One score in [0, 1] per
 * applicable requirement, or null when its observation is missing.
 * @returns {boolean}
 */
export function isBorderline(requirementScores) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest !== null && lowest > 0 && lowest < 1;
}

/**
 * Labels rounded data coverage (`2 Capacity`, column R) as High at 70% or
 * above, Medium from 30% to below 70%, and Low below 30%.
 * @param {number} certainty Rounded fraction from computeCertainty, in [0, 1].
 * @returns {"High" | "Medium" | "Low"}
 */
export function computeCertaintyLabel(certainty) {
  if (certainty >= 0.7) return "High";
  return certainty >= 0.3 ? "Medium" : "Low";
}

// Score one applicable Building observation for one roof function. Numerical
// rules reuse the rounded trapezoid. Categorical rules accept workbook values
// and their CityJSON aliases. A known category with no score
// override for the function earns 1. Missing or unsupported values return null.
function scorePreference(rule, functionKey, value) {
  if (rule.trapezoids) {
    return Number.isFinite(value)
      ? trapezoidMembership(rule.trapezoids[functionKey], value)
      : null;
  }
  if (typeof value !== "string" && typeof value !== "boolean") return null;

  const key = String(value).trim();
  const category = rule.categories.find(
    ({ workbookValue, sourceValues }) =>
      workbookValue === key || sourceValues?.includes(key),
  );
  return category ? (category.scores[functionKey] ?? 1) : null;
}

// Each applicable preference contributes one evidence entry from the Building.
// The capacity multiplier averages the scorable entries, including zero scores,
// and defaults to 1 when none can be scored. All entries count toward total
// applicable rules for certainty. Unscorable entries add a warning at location.
function evaluatePreferences(
  functionKey,
  attributes,
  rules,
  warnings,
  location,
) {
  const preferences = [];
  let scoreSum = 0;
  let knownCount = 0;
  for (const rule of Object.values(rules.preferences ?? {})) {
    if (!rule.appliesTo.includes(functionKey)) continue;

    const name = rule.label;
    const { attribute, issue } = rule.source;
    const value = attribute ? (attributes?.[attribute] ?? null) : null;
    const score = scorePreference(rule, functionKey, value);
    preferences.push({ name, attribute, value, score, unit: rule.unit });

    if (score !== null) {
      scoreSum += score;
      knownCount += 1;
      continue;
    }

    const warning = { ...location, rule: name, missingInput: attribute };
    if (!attribute) {
      warning.reason = "unmapped-preference-attribute";
      warning.detail = `${name}. ${issue ?? "No CityJSON Building attribute is configured."}`;
    } else if (value === null || (typeof value === "string" && !value.trim())) {
      warning.reason = "missing-observation";
    } else {
      warning.reason = "unsupported-preference-value";
      warning.detail = `${name}. ${issue ?? `The value of ${attribute} cannot be scored.`}`;
    }
    warnings.push(warning);
  }
  return {
    preferences,
    knownCount,
    factor: knownCount ? scoreSum / knownCount : 1,
  };
}

/**
 * Evaluates RoofSurface requirements and Building preferences. Building-level
 * load-bearing capacity is evaluated separately.
 */
function evaluateRoofFunction(functionKey, roof, rules, warnings) {
  const location = {
    buildingId: roof.building?.id ?? null,
    ownerId: roof.owner.id,
    geometryIndex: roof.geometryIndex,
    surfaceIndex: roof.surfaceIndex,
    functionKey,
  };
  const requirements = [];
  for (const [criterion, rule] of Object.entries(rules.criteria)) {
    if (
      rule.source.scope !== "RoofSurface" ||
      !rule.appliesTo.includes(functionKey)
    )
      continue;
    const { attribute } = rule.source;
    const observed = roof.surface.attributes[attribute];
    const observation = Number.isFinite(observed) ? observed : null;
    const requirementScore = fuzzyMembership(
      functionKey,
      criterion,
      observation,
      rules,
    );
    if (observation === null) {
      warnings.push({
        ...location,
        rule: rule.label,
        missingInput: attribute,
        reason: "missing-observation",
      });
    }
    requirements.push({
      attribute,
      unit: rule.unit,
      value: observation,
      trapezoid: rule.trapezoids[functionKey],
      score: requirementScore,
    });
  }

  const requirementScores = requirements.map(
    (requirement) => requirement.score,
  );
  const knownRequirementCount = requirementScores.filter(
    (requirementScore) => requirementScore !== null,
  ).length;
  const {
    preferences,
    knownCount: knownPreferenceCount,
    factor: preferenceFactor,
  } = evaluatePreferences(
    functionKey,
    roof.building?.attributes,
    rules,
    warnings,
    location,
  );
  const capacity = computeCapacity(requirementScores, preferenceFactor);
  const certainty = computeCertainty(
    knownRequirementCount + knownPreferenceCount,
    requirements.length + preferences.length,
  );
  return {
    score: capacity,
    status: computeStatus(
      capacity,
      knownRequirementCount < requirements.length,
      rules.feasibilityThreshold,
    ),
    certainty,
    certaintyLevel: computeCertaintyLabel(certainty),
    borderline: capacity !== 0 && isBorderline(requirementScores),
    requirements,
    preferences,
    preferenceFactor,
  };
}

/**
 * Assesses each catalogue layout on one roof surface after its individual
 * functions have been scored (workbook v9, "3 Fit and scenario", block D).
 * The area trapezoid describes how many m² the entire layout needs, with its
 * shares already accounted for. The lowest known score among that area test
 * and the participating functions sets the combination's capacity.
 *
 * The building's load-bearing capacity is a separate check in workbook points.
 * For example, C009 stacks two layers requiring 3 points each. A building
 * with 5 points cannot support the 6-point layout, even if it scores 0.96.
 * A known exclusion takes precedence over missing inputs. Otherwise a positive
 * score stays provisional when area, load-bearing capacity or a member
 * requirement is unknown. With no scorable inputs the option is Unscored.
 *
 * Results are keyed by option ID. Certainty is the lowest member certainty.
 * A borderline member or an area score strictly between 0 and 1 flags the
 * option as borderline, even when the load-bearing capacity check excludes it.
 */
function evaluateCombinations(roof, functions, rules) {
  const area =
    roof.surface.attributes[rules.criteria["roof-area"]?.source.attribute];
  const availableLoadBearingCapacity = getBuildingLoadBearingCapacity(
    roof.building,
    rules,
  );
  const combinations = {};
  for (const option of rules.combinations ?? []) {
    const members = Object.keys(option.functionShares).map(
      (key) => functions[key],
    );
    const areaScore = Number.isFinite(area)
      ? trapezoidMembership(option.roofAreaTrapezoid, area)
      : null;
    const score = lowestKnownRequirementScore([
      areaScore,
      ...members.map((member) => member.score),
    ]);
    const exceedsLoadBearingCapacity =
      availableLoadBearingCapacity !== null &&
      option.requiredLoadBearingCapacity > availableLoadBearingCapacity;
    const missing =
      areaScore === null ||
      availableLoadBearingCapacity === null ||
      members.some(
        (member) =>
          member.status === "Unverified" || member.status === "Unscored",
      );
    const certainty = Math.min(...members.map((member) => member.certainty));
    combinations[option.id] = {
      areaScore,
      score,
      status:
        !option.allowed ||
        exceedsLoadBearingCapacity ||
        members.some((member) => member.status === "Excluded")
          ? "Excluded"
          : computeStatus(score, missing, rules.feasibilityThreshold),
      certainty,
      certaintyLevel: computeCertaintyLabel(certainty),
      borderline:
        (areaScore > 0 && areaScore < 1) ||
        members.some((member) => member.borderline),
    };
  }
  return combinations;
}

/**
 * Evaluates all supported functions for each collected roof surface. Each
 * result includes capacity (`score`), status, certainty, certainty label
 * (`certaintyLevel`), borderline flag, and the `requirements` array. Each
 * requirement entry holds the observation (`value`) and its requirement score
 * (`score`), along with the source attribute, unit, and trapezoid.
 * Building-level `preferences` record their observations and scores, whose
 * mean is the `preferenceFactor`.
 * The surface result also includes `combinations`, keyed by catalogue ID.
 * Writes a function-keyed capacity map to `+rooftop-function` on every parsed
 * copy of the surface and returns warnings both per surface and in aggregate.
 * @param {Iterable<object>} roofSurfaces Roof records from `collectRoofSurfaces`.
 * @param {typeof defaultRoofRules} [rules] Criteria and feasibility threshold.
 * @returns {{surfaces: object[], warnings: object[]}}
 */
export function evaluateRoofFunctions(roofSurfaces, rules = defaultRoofRules) {
  const warnings = [];
  const surfaces = Array.from(roofSurfaces, (roof) => {
    const surfaceWarnings = [];
    const functions = {};
    const capacities = {};
    for (const functionKey of roofFunctionKeys) {
      functions[functionKey] = evaluateRoofFunction(
        functionKey,
        roof,
        rules,
        surfaceWarnings,
      );
      capacities[functionKey] = functions[functionKey].score;
    }
    for (const copy of roof.surfaceCopies) {
      copy.attributes["+rooftop-function"] = capacities;
    }
    warnings.push(...surfaceWarnings);
    return {
      ...roof,
      functions,
      combinations: evaluateCombinations(roof, functions, rules),
      warnings: surfaceWarnings,
    };
  });
  return { surfaces, warnings };
}
