function* roofSurfacesOn(owner) {
  for (const geometry of owner.geometries) {
    if (geometry.lod !== "2.2") continue;
    const seen = new Set();
    for (const surface of geometry.semanticSurfaces) {
      if (surface?.type !== "RoofSurface" || seen.has(surface.surfaceIndex))
        continue;
      seen.add(surface.surfaceIndex);
      yield { geometryIndex: geometry.index, surface };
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
  return Array.from(roofSurfacesOn(owner), ({ geometryIndex, surface }) => ({
    owner,
    building,
    geometryIndex,
    surfaceIndex: surface.surfaceIndex,
    surface,
    evidence: {
      gradient: surface.attributes["roof-gradient"] ?? null,
      azimuth: surface.attributes["roof-azimuth"] ?? null,
      elevation: surface.attributes["+roof-elevation"] ?? null,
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
  const childIds = new Set(object.childIds);
  for (const owner of objectsById.values()) {
    if (
      !isBuildingPart(owner) ||
      !(childIds.has(owner.id) || owner.parentIds.includes(object.id))
    )
      continue;
    for (const surface of collectOwnerSurfaces(owner, object)) {
      surfaces.push(surface);
    }
  }
  return surfaces;
}

export function summarizeRoofSurfaces(dataset) {
  const objectsById = new Map();
  for (const feature of dataset.features) {
    for (const object of feature.objects) {
      objectsById.set(object.id, object);
    }
  }

  let surfaceCount = 0;
  const buildingIds = new Set();
  const roofPartIds = new Set();
  for (const owner of objectsById.values()) {
    if (owner.type !== "Building" && !isBuildingPart(owner)) continue;
    let ownerSurfaceCount = 0;
    for (const _surface of roofSurfacesOn(owner)) ownerSurfaceCount += 1;
    if (ownerSurfaceCount === 0) continue;

    surfaceCount += ownerSurfaceCount;
    if (owner.type === "Building") {
      buildingIds.add(owner.id);
    } else {
      roofPartIds.add(owner.id);
      for (const building of parentBuildings(owner, objectsById)) {
        buildingIds.add(building.id);
      }
    }
  }
  for (const object of objectsById.values()) {
    if (
      object.type === "Building" &&
      object.childIds.some((id) => roofPartIds.has(id))
    ) {
      buildingIds.add(object.id);
    }
  }
  return { surfaceCount, buildingCount: buildingIds.size };
}
