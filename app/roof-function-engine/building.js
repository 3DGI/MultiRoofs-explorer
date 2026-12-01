import { roofFunctionKeys } from "./rules.js";
import rules from "./rules.json" with { type: "json" };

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

export function checkBuildingLoad(buildingId, surfaces, suppliedLimit) {
  const limit = normalizeLoadLimit(suppliedLimit);
  const exceedances = [];
  const checks = surfaces.map(
    ({ owner, geometryIndex, surfaceIndex, functions }) =>
      Object.fromEntries(
        roofFunctionKeys.map((functionKey) => {
          const { loadPoints: demand } = rules.functionMetadata[functionKey];
          const status = compareLoad(demand, limit);
          const { score, status: suitabilityStatus } = functions[functionKey];
          const check = { demand, status, score, suitabilityStatus };
          if (status === "exceeds") {
            exceedances.push({
              buildingId,
              ownerId: owner.id,
              geometryIndex,
              surfaceIndex,
              functionKey,
              ...check,
            });
          }
          return [functionKey, check];
        }),
      ),
  );
  const anyExceeds = limit === null ? null : exceedances.length > 0;
  return {
    limit,
    status: limit === null ? "incomplete" : anyExceeds ? "exceeds" : "within",
    anyExceeds,
    checks,
    exceedances,
    warnings: limit === null ? [missingLoadLimit(buildingId)] : [],
  };
}

const emptyStatusCounts = {
  Feasible: 0,
  Weak: 0,
  Excluded: 0,
  Unverified: 0,
  incomplete: 0,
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
