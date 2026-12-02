/**
 * Assesses a CityJSON Building by checking its load-bearing capacity and
 * summarizing the suitability statuses of its roof surfaces, including those
 * on its BuildingParts.
 */
import { defaultRoofRules, roofFunctionKeys } from "./rules.js";

export function getBuildingLoadBearingCapacity(building, rules) {
  const attribute = rules.criteria["load-bearing-capacity"]?.source.attribute;
  const value = building?.attributes?.[attribute];
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function compareLoadBearingCapacity(requiredCapacity, availableCapacity) {
  if (availableCapacity === null) return "incomplete";
  return requiredCapacity > availableCapacity ? "exceeds" : "within";
}

function missingLoadBearingCapacity(buildingId) {
  return {
    buildingId,
    rule: "building-load-bearing-capacity",
    missingInput: "building load-bearing capacity",
    reason: "missing-load-bearing-capacity",
  };
}

/**
 * Checks each roof function's minimum required load-bearing capacity against
 * the building's available load-bearing capacity. Both values are in points.
 * The default rule reads the available capacity from
 * `+building-load-bearing-capacity` and uses the lower bound of each
 * function's trapezoid core as its required capacity.
 *
 * A requirement is `within` when the available capacity meets it and
 * `exceeds` when it is higher than the available capacity. Zero is a valid
 * available capacity. If the building attribute has no finite, non-negative
 * number, all checks are `incomplete` and the result includes a
 * `missing-load-bearing-capacity` warning.
 *
 * @param {{id: string, attributes?: Record<string, unknown>}} building Building
 * whose attributes supply the available capacity.
 * @param {typeof defaultRoofRules} [rules] Rules containing the
 * `Load-bearing capacity` criterion.
 * @returns {{availableCapacity: number | null, status: "incomplete" | "exceeds" | "within",
 * checks: Record<string, {requiredCapacity: number, status: "incomplete" | "exceeds" | "within"}>,
 * exceedances: string[], warnings: object[]}} The building's available capacity
 * (`availableCapacity`), each function's required capacity (`checks[key].requiredCapacity`) and
 * status, the overall status, and the functions whose requirements exceed the
 * available capacity.
 */
export function checkBuildingLoadBearingCapacity(
  building,
  rules = defaultRoofRules,
) {
  const rule = rules.criteria["load-bearing-capacity"];
  const availableCapacity = getBuildingLoadBearingCapacity(building, rules);
  const checks = {};
  const exceedances = [];
  for (const key of rule.appliesTo) {
    const requiredCapacity = rule.trapezoids[key][1];
    const status = compareLoadBearingCapacity(
      requiredCapacity,
      availableCapacity,
    );
    checks[key] = { requiredCapacity, status };
    if (status === "exceeds") exceedances.push(key);
  }
  return {
    availableCapacity,
    status:
      availableCapacity === null
        ? "incomplete"
        : exceedances.length
          ? "exceeds"
          : "within",
    checks,
    exceedances,
    warnings:
      availableCapacity === null
        ? [missingLoadBearingCapacity(building.id)]
        : [],
  };
}

const emptyStatusCounts = {
  Feasible: 0,
  Weak: 0,
  Excluded: 0,
  Unverified: 0,
  Unscored: 0,
};

/**
 * Tallies surface statuses for every roof function, including zero counts.
 * Whole-roof suitability stays `null` pending an aggregation method. A roof
 * with any surfaces has status `incomplete` and an `unresolved-aggregation`
 * warning. A roof with zero surfaces has status `empty` and no warning.
 *
 * @param {string} buildingId Identifier included in the aggregation warning.
 * @param {{functions: Record<string, {status: keyof typeof emptyStatusCounts}>}[]} surfaces
 * Evaluated surfaces belonging to this building, with a result for each function.
 * @returns {{status: "empty" | "incomplete", surfaceCount: number,
 * functions: Record<string, typeof emptyStatusCounts>, suitability: null, warnings: object[]}}
 */
export function summarizeBuildingRoof(buildingId, surfaces) {
  const surfaceCount = surfaces.length;
  const functions = Object.fromEntries(
    roofFunctionKeys.map((key) => {
      const counts = { ...emptyStatusCounts };
      for (const surface of surfaces)
        counts[surface.functions[key].status] += 1;
      return [key, counts];
    }),
  );
  return {
    status: surfaceCount ? "incomplete" : "empty",
    surfaceCount,
    functions,
    suitability: null,
    warnings: surfaceCount
      ? [
          {
            buildingId,
            rule: "whole-roof-aggregation",
            missingInput: "whole-roof aggregation method",
            reason: "unresolved-aggregation",
          },
        ]
      : [],
  };
}
