/**
 * Entry point for the roof function engine. Collects LoD 2.2 roof surfaces
 * from parsed CityJSON, evaluates surface suitability, and groups the results
 * and load-bearing capacity checks by building. Also exports the scoring and
 * building assessment helpers.
 */
import { checkBuildingLoadBearingCapacity } from "./building.js";
import { evaluateRoofFunctions } from "./scoring.js";

/**
 * @typedef {object} RoofSurfaceRecord
 * @property {{id: string}} owner Parsed Building or BuildingPart that owns the geometry.
 * @property {object | null} building Building context for this record, if available.
 * @property {number} geometryIndex Geometry index on the owner.
 * @property {number} surfaceIndex Semantic surface index within the geometry.
 * @property {object} surface First parsed occurrence, used for scoring inputs.
 * @property {object[]} surfaceCopies All occurrences of that semantic surface
 * on this geometry, including the first.
 */

/**
 * @typedef {object} RoofDataset
 * @property {{objects: object[]}[]} features Parsed CityJSON features.
 * @property {object[]} [roofContextBuildings] Parent buildings retained by the
 * loader when they are absent from the parsed features.
 */

export {
  checkBuildingLoadBearingCapacity,
  summarizeBuildingRoof,
} from "./building.js";
export { evaluateRoofCombinations } from "./scoring.js";

/**
 * Identifies a semantic roof surface across parsed copies and parent buildings.
 *
 * @param {{owner: {id: string}, geometryIndex: number, surfaceIndex: number}} roof
 * Surface identity within the dataset.
 * @returns {string} JSON-encoded tuple of owner ID, geometry index, and surface index.
 */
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
  }));
}

function roofObjectsById(dataset) {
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

/**
 * Scores each distinct LoD 2.2 roof surface once and updates the dataset in
 * place. Writes the function-keyed capacity map to `+rooftop-function` on all
 * matching parsed copies, including copies of shared parts in other features.
 * A part's surface uses its first resolved parent as the scoring context, or
 * `null` if none resolves. Each resolved parent receives the surface in its
 * building result, alongside a check of that building's load-bearing capacity.
 *
 * @param {RoofDataset} dataset
 * @param {object} [options] Evaluation options.
 * @param {typeof import("./rules.js").defaultRoofRules} [options.rules]
 * Rules for surface scoring and building load-bearing capacity checks.
 * @returns {{surfaces: object[], buildings: object[], warnings: object[],
 * surfaceCount: number, buildingCount: number}} Scored surfaces, one
 * `{ building, surfaces, loadBearingCapacity }` entry per indexed Building, and combined
 * warnings. `loadBearingCapacity` is the result of the load-bearing capacity check.
 * `surfaceCount` counts unique roofs, and
 * `buildingCount` counts only buildings associated with at least one roof.
 */
export function evaluateRoofDataset(dataset, { rules } = {}) {
  const objectsById = roofObjectsById(dataset);
  const roofs = [];
  const parentsByOwner = new Map();
  const roofsByBuilding = new Map();
  for (const owner of objectsById.values()) {
    if (owner.type !== "Building" && owner.type !== "BuildingPart") continue;
    if (owner.type === "Building") roofsByBuilding.set(owner, []);
    const parents =
      owner.type === "BuildingPart"
        ? Array.from(parentBuildings(owner, objectsById))
        : [owner];
    parentsByOwner.set(owner, parents);
    for (const roof of collectOwnerSurfaces(owner, parents[0] ?? null))
      roofs.push(roof);
  }

  const { surfaces, warnings } = evaluateRoofFunctions(roofs, rules);
  const scoresBySurface = new Map();
  for (const roof of surfaces) {
    for (const building of parentsByOwner.get(roof.owner)) {
      roofsByBuilding
        .get(building)
        .push(building === roof.building ? roof : { ...roof, building });
    }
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
      loadBearingCapacity: checkBuildingLoadBearingCapacity(building, rules),
    }),
  );
  return {
    surfaces,
    buildings,
    warnings: warnings.concat(
      buildings.flatMap(
        ({ loadBearingCapacity }) => loadBearingCapacity.warnings,
      ),
    ),
    surfaceCount: surfaces.length,
    buildingCount: buildings.filter(({ surfaces }) => surfaces.length).length,
  };
}
