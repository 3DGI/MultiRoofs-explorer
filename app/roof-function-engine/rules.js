import rules from "./rules.json" with { type: "json" };

export const defaultRoofRules = rules;
export const roofFunctionKeys = Object.keys(rules.functionMetadata);

export function isTrapezoid(points) {
  return (
    Array.isArray(points) &&
    points.length === 4 &&
    points.every(
      (point, index) =>
        Number.isFinite(point) && (index === 0 || point >= points[index - 1]),
    )
  );
}
