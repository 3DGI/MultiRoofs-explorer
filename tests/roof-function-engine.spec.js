import { expect, test } from "@playwright/test";
import {
  collectRoofSurfaces,
  summarizeRoofSurfaces,
} from "../app/roof-function-engine";

function roof(surfaceIndex, attributes = {}) {
  return { type: "RoofSurface", surfaceIndex, attributes };
}

function geometry(index, lod, semanticSurfaces) {
  return { index, lod, semanticSurfaces };
}

const building = {
  id: "building",
  type: "Building",
  attributes: { "+roof-elevation": 90 },
  parentIds: [],
  childIds: ["east", "west"],
  geometries: [
    geometry(0, "2.2", [roof(0), roof(0), { type: "WallSurface" }, null]),
    geometry(1, "1.2", [roof(0)]),
  ],
};

const eastPart = {
  id: "east",
  type: "BuildingPart",
  parentIds: [building.id],
  geometries: [
    geometry(0, "2.2", [
      roof(0, {
        "roof-gradient": 0,
        "roof-azimuth": 180,
        "+roof-elevation": 12,
      }),
    ]),
    geometry(2, "2.2", [roof(0)]),
  ],
};

const westPart = {
  id: "west",
  type: "BuildingPart",
  parentIds: [building.id],
  geometries: [geometry(0, "2.2", [roof(0)])],
};

const objects = [building, eastPart, westPart];
const objectsById = new Map(objects.map((object) => [object.id, object]));

test("collects one entry per owner, LoD2.2 geometry and roof semantic index", () => {
  const surfaces = collectRoofSurfaces(building, objectsById);
  expect(
    surfaces.map(({ owner, geometryIndex, surfaceIndex }) => [
      owner.id,
      geometryIndex,
      surfaceIndex,
    ]),
  ).toEqual([
    ["building", 0, 0],
    ["east", 0, 0],
    ["east", 2, 0],
    ["west", 0, 0],
  ]);
  expect(
    summarizeRoofSurfaces({
      features: [{ objects }, { objects: [westPart] }],
    }),
  ).toEqual({ surfaceCount: 4, buildingCount: 1 });
});

test("collects a part independently and retains surface and building context", () => {
  const surfaces = collectRoofSurfaces(eastPart, objectsById);
  expect(surfaces).toHaveLength(2);
  expect(surfaces[0].owner).toBe(eastPart);
  expect(surfaces[0].building).toBe(building);
  expect(surfaces[0].surface).toBe(eastPart.geometries[0].semanticSurfaces[0]);
  expect(surfaces.map(({ evidence }) => evidence)).toEqual([
    { gradient: 0, azimuth: 180, elevation: 12 },
    { gradient: null, azimuth: null, elevation: null },
  ]);
  expect(collectRoofSurfaces(westPart, objectsById)).toHaveLength(1);
});

test("counts a shared part once when it is parsed under two features", () => {
  const secondBuilding = {
    ...building,
    id: "neighbor",
    childIds: [westPart.id],
    geometries: [],
  };
  const sharedPart = {
    ...westPart,
    parentIds: [building.id, secondBuilding.id],
  };
  const features = [
    { objects: [{ ...building, geometries: [] }, sharedPart] },
    { objects: [secondBuilding, { ...sharedPart }] },
  ];
  expect(summarizeRoofSurfaces({ features })).toEqual({
    surfaceCount: 1,
    buildingCount: 2,
  });
});

test("returns an empty result for a renderable object without qualifying roofs", () => {
  const noRoofs = {
    ...building,
    geometries: [
      geometry(0, "2.2", [{ type: "GroundSurface" }]),
      geometry(1, "2.1", [roof(0)]),
    ],
  };
  expect(collectRoofSurfaces(noRoofs, new Map())).toEqual([]);
  expect(summarizeRoofSurfaces({ features: [{ objects: [noRoofs] }] })).toEqual(
    { surfaceCount: 0, buildingCount: 0 },
  );
});
