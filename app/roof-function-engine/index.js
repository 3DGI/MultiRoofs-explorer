import { checkBuildingLoad } from "./building.js";
import { evaluateRoofFunctions } from "./scoring.js";

export { checkBuildingLoad, summarizeBuildingRoof } from "./building.js";
export {
  checkRoofCombination,
  combinationFunctionKeys,
} from "./combinations.js";
export { evaluateRoofFunctions };

export function roofSurfaceKey({ owner, geometryIndex, surfaceIndex }) {
  return JSON.stringify([owner.id, geometryIndex, surfaceIndex]);
}

function* roofSurfacesOn(owner) {
  for (const geometry of owner.geometries) {
    if (geometry.lod !== "2.2") continue;
    const byIndex = new Map();
    for (const surface of geometry.semanticSurfaces) {
      if (surface?.type !== "RoofSurface") continue;
      const copies = byIndex.get(surface.surfaceIndex);
      if (copies) copies.push(surface);
      else byIndex.set(surface.surfaceIndex, [surface]);
    }
    for (const surfaceCopies of byIndex.values()) {
      yield {
        geometryIndex: geometry.index,
        surface: surfaceCopies[0],
        surfaceCopies,
      };
    }
  }
}

function isBuildingPart(object) {
  return object.type === "BuildingPart";
}

function* parentBuildings(part, objectsById) {
  for (const parentId of part.parentIds) {
    const parent = objectsById.get(parentId);
    if (parent?.type === "Building") yield parent;
  }
}

function collectOwnerSurfaces(owner, building) {
  return Array.from(roofSurfacesOn(owner), (roof) => ({
    ...roof,
    owner,
    building,
    surfaceIndex: roof.surface.surfaceIndex,
    evidence: {
      gradient: roof.surface.attributes["roof-gradient"] ?? null,
      azimuth: roof.surface.attributes["roof-azimuth"] ?? null,
      elevation: roof.surface.attributes["+roof-elevation"] ?? null,
    },
  }));
}

export function collectRoofSurfaces(object, objectsById) {
  if (isBuildingPart(object)) {
    const building = parentBuildings(object, objectsById).next().value ?? null;
    return collectOwnerSurfaces(object, building);
  }
  if (object.type !== "Building") return [];

  const surfaces = collectOwnerSurfaces(object, object);
  for (const owner of objectsById.values()) {
    if (!isBuildingPart(owner) || !owner.parentIds.includes(object.id))
      continue;
    for (const surface of collectOwnerSurfaces(owner, object)) {
      surfaces.push(surface);
    }
  }
  return surfaces;
}

export function roofObjectsById(dataset) {
  const objectsById = new Map();
  for (const building of dataset.roofContextBuildings ?? []) {
    objectsById.set(building.id, building);
  }
  for (const feature of dataset.features) {
    for (const object of feature.objects) {
      objectsById.set(object.id, object);
    }
  }
  return objectsById;
}

export function evaluateRoofDataset(
  dataset,
  { rules, loadLimitsByBuilding } = {},
) {
  const objectsById = roofObjectsById(dataset);
  const roofs = [];
  const parentsByOwner = new Map();
  const roofsByBuilding = new Map();
  for (const owner of objectsById.values()) {
    if (owner.type !== "Building" && !isBuildingPart(owner)) continue;
    if (owner.type === "Building") roofsByBuilding.set(owner, []);
    const parents = isBuildingPart(owner)
      ? Array.from(parentBuildings(owner, objectsById))
      : [owner];
    parentsByOwner.set(owner, parents);
    for (const roof of collectOwnerSurfaces(owner, parents[0] ?? null))
      roofs.push(roof);
  }

  const { surfaces, warnings } = evaluateRoofFunctions(roofs, rules);
  const scoresBySurface = new Map();
  for (const roof of surfaces) {
    for (const building of parentsByOwner.get(roof.owner))
      roofsByBuilding.get(building).push(roof);
    scoresBySurface.set(
      roofSurfaceKey(roof),
      roof.surface.attributes["+rooftop-function"],
    );
  }
  // VIMOC can parse a shared part into more than one feature.
  for (const feature of dataset.features) {
    for (const owner of feature.objects) {
      if (owner === objectsById.get(owner.id)) continue;
      for (const { geometryIndex, surface, surfaceCopies } of roofSurfacesOn(
        owner,
      )) {
        const scores = scoresBySurface.get(
          roofSurfaceKey({
            owner,
            geometryIndex,
            surfaceIndex: surface.surfaceIndex,
          }),
        );
        if (!scores) continue;
        for (const copy of surfaceCopies)
          copy.attributes["+rooftop-function"] = scores;
      }
    }
  }

  const buildings = Array.from(
    roofsByBuilding,
    ([building, buildingSurfaces]) => ({
      building,
      surfaces: buildingSurfaces,
      load: checkBuildingLoad(
        building.id,
        buildingSurfaces,
        loadLimitsByBuilding?.get(building.id),
      ),
    }),
  );
  return {
    surfaces,
    buildings,
    warnings: warnings.concat(buildings.flatMap(({ load }) => load.warnings)),
    surfaceCount: surfaces.length,
    buildingCount: buildings.filter(({ surfaces }) => surfaces.length).length,
  };
}

export function summarizeRoofSurfaces(dataset) {
  const objectsById = roofObjectsById(dataset);
  let surfaceCount = 0;
  const buildingIds = new Set();
  for (const owner of objectsById.values()) {
    if (owner.type !== "Building" && !isBuildingPart(owner)) continue;
    let ownerSurfaceCount = 0;
    for (const _surface of roofSurfacesOn(owner)) ownerSurfaceCount += 1;
    if (ownerSurfaceCount === 0) continue;

    surfaceCount += ownerSurfaceCount;
    if (owner.type === "Building") {
      buildingIds.add(owner.id);
    } else {
      for (const building of parentBuildings(owner, objectsById)) {
        buildingIds.add(building.id);
      }
    }
  }
  return { surfaceCount, buildingCount: buildingIds.size };
}
