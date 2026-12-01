import { roofFunctionKeys, validateRules } from "./rules.js";
import defaultRules from "./rules.json" with { type: "json" };

const gradientAttribute = "roof-gradient";
const nonnegativeAttributes = new Set([
  gradientAttribute,
  "mr_roof_area",
  "+roof-sun-hours",
]);
const unboundedUppers = { "m²": 999999, h: 99, "kWh/m²": 9999 };

function roundScore(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function numericObservation(attributes, attribute) {
  const value = attributes[attribute];
  if (!Number.isFinite(value)) return null;
  if (value < 0 && nonnegativeAttributes.has(attribute)) return null;
  return value;
}

function trapezoidScore(value, [lower, upper, marginBelow, marginAbove], unit) {
  if (value < lower) {
    return marginBelow === 0
      ? 0
      : roundScore(Math.max(0, 1 - (lower - value) / marginBelow));
  }
  if (value > upper && upper !== unboundedUppers[unit]) {
    return marginAbove === 0
      ? 0
      : roundScore(Math.max(0, 1 - (value - upper) / marginAbove));
  }
  return 1;
}

function parametersForRoof(rule, roofType) {
  if (roofType !== null) return rule[roofType];
  return rule.flat.every((value, index) => value === rule.sloped[index])
    ? rule.flat
    : null;
}

function scoreRequirement(rule, attributes, roofType, warn) {
  const { attribute } = rule;
  const value = numericObservation(attributes, attribute);
  const parameters = parametersForRoof(rule, roofType);
  const disputedDefault = value === null && rule.missingDefault === "disputed";
  if (value === null) {
    warn(
      attribute,
      attribute,
      disputedDefault ? "disputed-default" : "missing-observation",
    );
  }
  if (parameters === null && attribute !== gradientAttribute) {
    warn(attribute, gradientAttribute, "unknown-roof-type");
  }
  return {
    attribute,
    unit: rule.unit,
    value,
    parameters: parameters?.slice() ?? null,
    score:
      value === null || parameters === null
        ? null
        : trapezoidScore(value, parameters, rule.unit),
    disputedDefault,
  };
}

function scoreStatus(score, incomplete, missing, threshold) {
  if (score === 0) return "Excluded";
  if (incomplete) return "incomplete";
  if (missing) return "Unverified";
  return score >= threshold ? "Feasible" : "Weak";
}

function scoreFunction(definition, attributes, roofType, threshold, warn) {
  if (!definition) {
    return {
      score: null,
      status: "Unscored",
      certainty: null,
      certaintyLevel: null,
      borderline: false,
      requirements: [],
    };
  }
  const requirements = definition.surfaceRequirements.map((rule) =>
    scoreRequirement(rule, attributes, roofType, warn),
  );
  const knownScores = requirements
    .map(({ score }) => score)
    .filter((score) => score !== null);
  const minimum = knownScores.length ? Math.min(...knownScores) : null;
  const incomplete = requirements.some(
    ({ disputedDefault }) => disputedDefault,
  );
  const missing = knownScores.length < requirements.length;
  const status = scoreStatus(minimum, incomplete, missing, threshold);
  const certainty = roundScore(knownScores.length / requirements.length);
  return {
    score: status === "incomplete" ? null : minimum,
    status,
    certainty,
    certaintyLevel:
      certainty >= 0.7 ? "High" : certainty >= 0.3 ? "Medium" : "Low",
    borderline: status !== "incomplete" && minimum > 0 && minimum < 1,
    requirements,
  };
}

export function evaluateRoofFunctions(roofSurfaces, config = defaultRules) {
  validateRules(config);
  const warnings = [];
  const surfaces = Array.from(roofSurfaces, (roof) => {
    const { surface, owner, building, geometryIndex, surfaceIndex } = roof;
    const { attributes } = surface;
    const gradient = numericObservation(attributes, gradientAttribute);
    const roofType =
      gradient === null
        ? null
        : gradient <= config.flatRoofMaxGradient
          ? "flat"
          : "sloped";
    const surfaceWarnings = [];
    const functions = {};
    const scores = {};
    for (const functionKey of roofFunctionKeys) {
      const result = scoreFunction(
        config.functions[functionKey],
        attributes,
        roofType,
        config.feasibilityThreshold,
        (rule, missingInput, reason) => {
          surfaceWarnings.push({
            buildingId: building?.id ?? null,
            ownerId: owner.id,
            geometryIndex,
            surfaceIndex,
            functionKey,
            rule,
            missingInput,
            reason,
          });
        },
      );
      functions[functionKey] = result;
      scores[functionKey] = result.score;
    }
    for (const copy of roof.surfaceCopies ?? [surface]) {
      copy.attributes["+rooftop-function"] = scores;
    }
    warnings.push(...surfaceWarnings);
    return { ...roof, roofType, functions, warnings: surfaceWarnings };
  });
  return { surfaces, warnings };
}
