import {
  compareLoad,
  missingLoadLimit,
  normalizeLoadLimit,
} from "./building.js";
import combinationRules from "./combination-rules.json" with { type: "json" };
import { roofFunctionKeys } from "./rules.js";
import rules from "./rules.json" with { type: "json" };
import workbook from "./workbook-combinations.json" with { type: "json" };

export const combinationFunctionKeys = roofFunctionKeys.filter((key) =>
  Object.hasOwn(combinationRules.functions, key),
);

const workbookByFunctions = new Map(
  workbook.rows.map(([id, functions, , , , , areaParameters]) => [
    functions.join("+"),
    { id, areaParameters },
  ]),
);

function pairRule(left, right) {
  return (
    combinationRules.pairs[left]?.[right] ??
    combinationRules.pairs[right]?.[left]
  );
}

function stackOfSideParts(keys) {
  const sideParts = keys
    .filter((key) => combinationRules.functions[key].layer === 3)
    .map((key) => ({ key, layers: [key] }));
  if (keys.includes("water")) {
    const overWater = sideParts.filter(
      ({ key }) => pairRule("water", key) === "stack",
    );
    for (const part of overWater) part.layers.unshift("water");
    if (!overWater.length) sideParts.push({ key: "water", layers: ["water"] });
  }
  if (keys.includes("energy")) {
    // The workbook also allows solar over a section via its water layer.
    const underSolar = sideParts.filter(({ layers }) =>
      layers.some((key) => pairRule("energy", key) === "stack"),
    );
    for (const part of underSolar) part.layers.push("energy");
    if (!underSolar.length)
      sideParts.push({ key: "energy", layers: ["energy"] });
  }
  if (keys.includes("densification")) {
    for (const part of sideParts) part.layers.unshift("densification");
    if (!sideParts.length) {
      sideParts.push({ key: "densification", layers: ["densification"] });
    }
  }
  return sideParts;
}

function calculateLayout(keys) {
  const sideParts = stackOfSideParts(keys);
  const shareRules = sideParts.map(
    ({ key }) => combinationRules.functions[key],
  );
  const minimumSideSharePercent = shareRules.reduce(
    (sum, rule) => sum + rule.minimumSharePercent,
    0,
  );
  if (minimumSideSharePercent > 100) {
    return {
      status: "exceeds",
      minimumSideSharePercent,
      parts: [],
      shares: null,
      peakLoadPoints: null,
    };
  }
  const room = 100 - minimumSideSharePercent;
  const totalMargin = shareRules.reduce(
    (sum, rule) => sum + rule.marginPercent,
    0,
  );
  const shares = Object.fromEntries(keys.map((key) => [key, 0]));
  const parts = sideParts.map(({ key, layers }, index) => {
    const { minimumSharePercent, marginPercent } = shareRules[index];
    const extra =
      totalMargin === 0
        ? 0
        : Math.min(marginPercent, (room * marginPercent) / totalMargin);
    const sharePercent =
      sideParts.length === 1 ? 100 : Math.round(minimumSharePercent + extra);
    let loadPoints = 0;
    for (const layer of layers) {
      shares[layer] += sharePercent;
      loadPoints += rules.functionMetadata[layer].loadPoints;
    }
    return { key, layers, sharePercent, loadPoints };
  });
  if (keys.includes("densification")) shares.densification = 100;
  return {
    status: "within",
    minimumSideSharePercent,
    shares,
    parts,
    peakLoadPoints: Math.max(...parts.map(({ loadPoints }) => loadPoints)),
  };
}

export function checkRoofCombination(
  roof,
  selectedKeys,
  { buildingId = roof.building?.id ?? null, loadLimit } = {},
) {
  const selected = new Set(selectedKeys);
  if (!selected.size)
    throw new RangeError("Select at least one roof function.");
  const unsupported = [...selected].filter(
    (key) => !combinationFunctionKeys.includes(key),
  );
  const keys = combinationFunctionKeys.filter((key) => selected.has(key));
  const pairChecks = keys.flatMap((left, index) =>
    keys.slice(index + 1).map((right) => ({
      functions: [left, right],
      rule: pairRule(left, right),
    })),
  );
  const fitsPairs =
    unsupported.length === 0 && pairChecks.every(({ rule }) => rule !== "no");
  const layout = fitsPairs ? calculateLayout(keys) : null;
  const limit = normalizeLoadLimit(loadLimit);
  const demand = layout?.peakLoadPoints ?? null;
  const load = {
    demand,
    limit,
    status: demand === null ? "not-applicable" : compareLoad(demand, limit),
  };
  const functions = Object.fromEntries(
    [...keys, ...unsupported]
      .filter((key) => Object.hasOwn(roof.functions, key))
      .map((key) => [key, roof.functions[key]]),
  );
  const hasAreaCheck = layout?.status === "within" && keys.length > 1;
  const observedArea = roof.surface.attributes.mr_roof_area;
  const area = {
    status: hasAreaCheck ? "incomplete" : "not-applicable",
    observedArea:
      Number.isFinite(observedArea) && observedArea >= 0 ? observedArea : null,
    limit: null,
  };
  const context = {
    buildingId,
    ownerId: roof.owner.id,
    geometryIndex: roof.geometryIndex,
    surfaceIndex: roof.surfaceIndex,
    combination: [...keys, ...unsupported],
  };
  const warnings = [];
  if (load.status === "incomplete") {
    warnings.push({ ...missingLoadLimit(buildingId), ...context });
  }
  if (hasAreaCheck) {
    warnings.push({
      ...context,
      rule: "combined-area",
      missingInput: "combined area limits",
      reason: "unresolved-area-limits",
    });
  }
  const individualStatuses = Object.values(functions).map(
    ({ status }) => status,
  );
  let status = "feasible";
  if (
    !fitsPairs ||
    layout.status === "exceeds" ||
    load.status === "exceeds" ||
    individualStatuses.includes("Excluded")
  ) {
    status = "excluded";
  } else if (
    hasAreaCheck ||
    load.status === "incomplete" ||
    individualStatuses.some(
      (status) => status !== "Feasible" && status !== "Weak",
    )
  ) {
    status = "incomplete";
  } else if (individualStatuses.includes("Weak")) {
    status = "weak";
  }
  return {
    status,
    functions,
    pairs: { allowed: fitsPairs, checks: pairChecks, unsupported },
    layout,
    load,
    area,
    warnings,
    workbookReference: fitsPairs
      ? (workbookByFunctions.get(keys.join("+")) ?? null)
      : null,
  };
}
