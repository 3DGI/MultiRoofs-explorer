import { defaultRoofRules, roofFunctionKeys } from "./rules.js";

export function normalizeLoadLimit(limit) {
  return Number.isFinite(limit) && limit >= 0 ? limit : null;
}

export function compareLoad(demand, limit) {
  if (limit === null) return "incomplete";
  return demand > limit ? "exceeds" : "within";
}

export function missingLoadLimit(buildingId) {
  return {
    buildingId,
    rule: "building-load",
    missingInput: "building load-bearing limit",
    reason: "missing-load-limit",
  };
}

export function checkBuildingLoad(building, rules = defaultRoofRules) {
  const rule = rules.criteria["Load-bearing capacity"];
  const limit = normalizeLoadLimit(
    building.attributes?.[rule.source.attribute],
  );
  const checks = {};
  const exceedances = [];
  for (const key of rule.appliesTo) {
    const demand = rule.trapezoids[key][1];
    const status = compareLoad(demand, limit);
    checks[key] = { demand, status };
    if (status === "exceeds") exceedances.push(key);
  }
  return {
    limit,
    status:
      limit === null ? "incomplete" : exceedances.length ? "exceeds" : "within",
    checks,
    exceedances,
    warnings: limit === null ? [missingLoadLimit(building.id)] : [],
  };
}

const emptyStatusCounts = {
  Feasible: 0,
  Weak: 0,
  Excluded: 0,
  Unverified: 0,
  Unscored: 0,
};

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
