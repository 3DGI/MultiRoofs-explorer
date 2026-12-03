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

function computeCapacity(requirementScores, preferenceFactor = 1) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest === null ? null : roundToTwoDecimals(lowest * preferenceFactor);
}

function computeCertainty(knownRuleCount, applicableRuleCount) {
  return applicableRuleCount === 0
    ? 0
    : roundToTwoDecimals(knownRuleCount / applicableRuleCount);
}

function computeStatus(
  capacity,
  hasMissingObservations,
  feasibilityThreshold = defaultRoofRules.feasibilityThreshold,
) {
  if (capacity === 0) return "Excluded";
  if (capacity === null) return "Unscored";
  if (hasMissingObservations) return "Unverified";
  return capacity >= feasibilityThreshold ? "Feasible" : "Weak";
}

function isBorderline(requirementScores) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest !== null && lowest > 0 && lowest < 1;
}

function computeCertaintyLabel(certainty) {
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
  for (const rule of Object.values(rules.criteria)) {
    if (
      rule.source.scope !== "RoofSurface" ||
      !rule.appliesTo.includes(functionKey)
    )
      continue;
    const { attribute } = rule.source;
    const observed = roof.surface.attributes[attribute];
    const observation = Number.isFinite(observed) ? observed : null;
    const trapezoid = rule.trapezoids[functionKey];
    const requirementScore =
      observation === null ? null : trapezoidMembership(trapezoid, observation);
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
      trapezoid,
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
export function evaluateRoofCombinations(roof, rules = defaultRoofRules) {
  const area =
    roof.surface.attributes[rules.criteria["roof-area"]?.source.attribute];
  const availableLoadBearingCapacity = getBuildingLoadBearingCapacity(
    roof.building,
    rules,
  );
  const combinations = {};
  for (const option of rules.combinations ?? []) {
    const members = Object.keys(option.functionShares).map(
      (key) => roof.functions[key],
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
      warnings: surfaceWarnings,
    };
  });
  return { surfaces, warnings };
}
