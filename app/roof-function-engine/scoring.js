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

  const known = requirements
    .map(({ score }) => score)
    .filter((score) => score !== null);
  const lowest = known.length ? Math.min(...known) : null;
  // TODO: Average applicable preference modifiers when preference rules are available.
  const preference = 1;
  const score = lowest === null ? null : roundScore(lowest * preference);
  const certainty = roundScore(known.length / requirements.length);
  let status = "Unscored";
  if (score === 0) status = "Excluded";
  else if (score !== null) {
    status =
      known.length < requirements.length
        ? "Unverified"
        : score >= rules.feasibilityThreshold
          ? "Feasible"
          : "Weak";
  }
  return {
    score,
    status,
    certainty,
    certaintyLevel:
      certainty >= 0.7 ? "High" : certainty >= 0.3 ? "Medium" : "Low",
    borderline: lowest > 0 && lowest < 1,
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
