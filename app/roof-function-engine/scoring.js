import { defaultRoofRules, roofFunctionKeys } from "./rules.js";

function roundScore(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function fuzzyMembership(
  functionKey,
  criterion,
  value,
  rules = defaultRoofRules,
) {
  const rule = rules.criteria[criterion];
  if (!rule.appliesTo.includes(functionKey) || !Number.isFinite(value))
    return null;

  const [left, lower, upper, right] = rule.trapezoids[functionKey];
  if (value >= lower && value <= upper) return 1;
  if (value <= left || value >= right) return 0;
  return roundScore(
    value < lower
      ? (value - left) / (lower - left)
      : (right - value) / (right - upper),
  );
}

function lowestKnownRequirementScore(requirementScores) {
  let lowest = null;
  for (const score of requirementScores) {
    if (score !== null && (lowest === null || score < lowest)) lowest = score;
  }
  return lowest;
}

/**
 * Returns the lowest known requirement score times the preference factor,
 * rounded to two decimals. Returns null when every requirement is missing.
 * @param {Iterable<number | null>} requirementScores Applicable scores in [0, 1], with null for missing inputs.
 * @param {number} [preferenceFactor=1] Mean of known preference scores, or 1 when none are available.
 * @returns {number | null}
 */
export function computeCapacity(requirementScores, preferenceFactor = 1) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest === null ? null : roundScore(lowest * preferenceFactor);
}

/**
 * Returns the share of applicable rules with known inputs, rounded to two
 * decimals. Both counts cover the same rules. Zero applicable rules gives 0.
 * @param {number} knownRuleCount Number of applicable rules with known inputs, including inputs that score zero.
 * @param {number} applicableRuleCount Total number of applicable rules.
 * @returns {number}
 */
export function computeCertainty(knownRuleCount, applicableRuleCount) {
  return applicableRuleCount === 0
    ? 0
    : roundScore(knownRuleCount / applicableRuleCount);
}

/**
 * A zero capacity excludes the function even with missing requirements. A null
 * capacity is unscored. Positive capacity is unverified with missing requirements
 * and otherwise feasible at or above the threshold, or weak below it.
 * @param {number | null} capacity Rounded result from computeCapacity.
 * @param {boolean} hasMissingRequirements Whether any applicable requirement lacks an input.
 * @param {number} [feasibilityThreshold] Defaults to the threshold in the built-in rules.
 * @returns {"Excluded" | "Unscored" | "Unverified" | "Feasible" | "Weak"}
 */
export function computeStatus(
  capacity,
  hasMissingRequirements,
  feasibilityThreshold = defaultRoofRules.feasibilityThreshold,
) {
  if (capacity === 0) return "Excluded";
  if (capacity === null) return "Unscored";
  if (hasMissingRequirements) return "Unverified";
  return capacity >= feasibilityThreshold ? "Feasible" : "Weak";
}

/**
 * Returns true when the lowest known requirement is strictly between 0 and 1.
 * This identifies a limiting trapezoid margin independently of preferences.
 * @param {Iterable<number | null>} requirementScores Applicable scores in [0, 1], with null for missing inputs.
 * @returns {boolean}
 */
export function isBorderline(requirementScores) {
  const lowest = lowestKnownRequirementScore(requirementScores);
  return lowest !== null && lowest > 0 && lowest < 1;
}

/**
 * Labels rounded data coverage as High from 70%, Medium from 30%, and Low below 30%.
 * @param {number} certainty Rounded fraction from computeCertainty, in [0, 1].
 * @returns {"High" | "Medium" | "Low"}
 */
export function computeCertaintyLabel(certainty) {
  if (certainty >= 0.7) return "High";
  return certainty >= 0.3 ? "Medium" : "Low";
}

function scoreFunction(key, roof, rules, warnings) {
  const requirements = [];
  for (const [criterion, rule] of Object.entries(rules.criteria)) {
    if (rule.source.scope !== "RoofSurface" || !rule.appliesTo.includes(key))
      continue;
    const { attribute } = rule.source;
    const observed = roof.surface.attributes[attribute];
    const value = Number.isFinite(observed) ? observed : null;
    const score = fuzzyMembership(key, criterion, value, rules);
    if (value === null) {
      warnings.push({
        buildingId: roof.building?.id ?? null,
        ownerId: roof.owner.id,
        geometryIndex: roof.geometryIndex,
        surfaceIndex: roof.surfaceIndex,
        functionKey: key,
        rule: criterion,
        missingInput: attribute,
        reason: "missing-observation",
      });
    }
    requirements.push({
      attribute,
      unit: rule.unit,
      value,
      trapezoid: rule.trapezoids[key],
      score,
    });
  }

  const requirementScores = requirements.map(({ score }) => score);
  const knownCount = requirementScores.filter((score) => score !== null).length;
  // TODO: Average applicable preference modifiers when preference rules are available.
  const score = computeCapacity(requirementScores);
  const certainty = computeCertainty(knownCount, requirements.length);
  return {
    score,
    status: computeStatus(
      score,
      knownCount < requirements.length,
      rules.feasibilityThreshold,
    ),
    certainty,
    certaintyLevel: computeCertaintyLabel(certainty),
    borderline: isBorderline(requirementScores),
    requirements,
  };
}

export function evaluateRoofFunctions(roofSurfaces, rules = defaultRoofRules) {
  const warnings = [];
  const surfaces = Array.from(roofSurfaces, (roof) => {
    const surfaceWarnings = [];
    const functions = {};
    const scores = {};
    for (const key of roofFunctionKeys) {
      functions[key] = scoreFunction(key, roof, rules, surfaceWarnings);
      scores[key] = functions[key].score;
    }
    for (const copy of roof.surfaceCopies) {
      copy.attributes["+rooftop-function"] = scores;
    }
    warnings.push(...surfaceWarnings);
    return { ...roof, functions, warnings: surfaceWarnings };
  });
  return { surfaces, warnings };
}
