import rules from "./rules.json" with { type: "json" };

export const roofFunctionKeys = [
  "green-light",
  "green-mid",
  "green-dark",
  "water",
  "energy",
  "social",
  "mobility",
  "densification",
  "utilities",
];

const roofSlope = rules.criteria["Roof slope"];
const [lowerEdge, lower, upper, upperEdge] = roofSlope.trapezoids.utilities;
const utilitiesSlope = [lower, upper, lower - lowerEdge, upperEdge - upper];

export const defaultRoofRules = {
  flatRoofMaxGradient: 10,
  feasibilityThreshold: 0.5,
  functionMetadata: {
    "green-light": { label: "Nature · extensive", loadPoints: 3 },
    "green-mid": { label: "Nature · semi-intensive", loadPoints: 4 },
    "green-dark": { label: "Nature · intensive", loadPoints: 5 },
    water: { label: "Water", loadPoints: 3 },
    energy: { label: "Energy", loadPoints: 2 },
    social: { label: "Social", loadPoints: 6 },
    mobility: { label: "Mobility", loadPoints: 7 },
    densification: { label: "Densification", loadPoints: 9 },
    utilities: { label: "Utilities", loadPoints: 3 },
  },
  functions: {
    utilities: {
      surfaceRequirements: [
        {
          attribute: roofSlope.source.attribute,
          label: "Slope",
          unit: "°",
          flat: utilitiesSlope,
          sloped: utilitiesSlope.slice(),
          missingDefault: "disputed",
        },
      ],
    },
  },
};

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonemptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function isTrapezoid(parameters) {
  if (
    !Array.isArray(parameters) ||
    parameters.length !== 4 ||
    !parameters.every(Number.isFinite)
  ) {
    return false;
  }
  const [lower, upper, marginBelow, marginAbove] = parameters;
  return lower <= upper && marginBelow >= 0 && marginAbove >= 0;
}

export function validateRules(config) {
  if (!isRecord(config) || !isRecord(config.functions)) {
    throw new TypeError("Roof rules must contain a functions object.");
  }
  const { flatRoofMaxGradient, feasibilityThreshold } = config;
  if (!Number.isFinite(flatRoofMaxGradient) || flatRoofMaxGradient < 0) {
    throw new TypeError(
      "Roof rules require a nonnegative flatRoofMaxGradient.",
    );
  }
  if (
    !Number.isFinite(feasibilityThreshold) ||
    feasibilityThreshold < 0 ||
    feasibilityThreshold > 1
  ) {
    throw new TypeError(
      "Roof rules require a feasibilityThreshold from 0 to 1.",
    );
  }
  for (const [key, definition] of Object.entries(config.functions)) {
    if (!roofFunctionKeys.includes(key)) {
      throw new TypeError(`Unknown roof function "${key}".`);
    }
    const requirements = definition?.surfaceRequirements;
    if (!Array.isArray(requirements) || requirements.length === 0) {
      throw new TypeError(
        `Roof function "${key}" requires surfaceRequirements.`,
      );
    }
    for (const [index, rule] of requirements.entries()) {
      const path = `functions.${key}.surfaceRequirements[${index}]`;
      if (!isNonemptyString(rule?.attribute) || !isNonemptyString(rule.unit)) {
        throw new TypeError(
          `Roof rule "${path}" requires an attribute and unit.`,
        );
      }
      if (!isTrapezoid(rule.flat) || !isTrapezoid(rule.sloped)) {
        throw new TypeError(
          `Roof rule "${path}" requires ordered flat and sloped bounds with nonnegative margins.`,
        );
      }
      if (
        rule.missingDefault !== undefined &&
        rule.missingDefault !== "disputed"
      ) {
        throw new TypeError(
          `Roof rule "${path}" has an invalid missingDefault.`,
        );
      }
    }
  }
}
