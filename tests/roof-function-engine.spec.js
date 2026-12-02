import { expect, test } from "@playwright/test";
import {
  checkBuildingLoad,
  checkRoofCombination,
  collectRoofSurfaces,
  evaluateRoofDataset,
  evaluateRoofFunctions,
  summarizeBuildingRoof,
  summarizeRoofSurfaces,
} from "../app/roof-function-engine";
import { defaultRoofRules as defaultRules } from "../app/roof-function-engine/rules";
import workbook from "../app/roof-function-engine/workbook-combinations.json";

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
        "mr_roof-gradient": 0,
        "roof-azimuth": 180,
        "mr_roof-height": 12,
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
  expect(surfaces[0].surface.attributes["mr_roof-height"]).toBe(12);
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
  expect(
    evaluateRoofFunctions(collectRoofSurfaces(noRoofs, new Map())),
  ).toEqual({ surfaces: [], warnings: [] });
});

function evaluateFixtures(observations, functions) {
  const owner = {
    ...eastPart,
    geometries: [
      geometry(
        2,
        "2.2",
        observations.map((attributes, index) => roof(index, attributes)),
      ),
    ],
  };
  const roofs = collectRoofSurfaces(owner, objectsById);
  return evaluateRoofFunctions(
    roofs,
    functions && { ...defaultRules, functions },
  );
}

const waterGradient = {
  attribute: "mr_roof-gradient",
  unit: "°",
  flat: [0, 0, 0, 10],
  sloped: [0, 0, 0, 10],
};
const energyArea = {
  attribute: "mr_roof-surface-area",
  unit: "m²",
  flat: [10, 999999, 0, 0],
  sloped: [8, 999999, 0, 0],
};
const energySunHours = {
  attribute: "mr_roof-sun-hours",
  unit: "h",
  flat: [4, 99, 1, 0],
  sloped: [4, 99, 1, 0],
};

test("attaches all nine score slots and preserves parsed roof identity", () => {
  const {
    surfaces: [result],
    warnings,
  } = evaluateFixtures([
    { "mr_roof-gradient": 0, "+rooftop-function": { energy: 0.75 } },
  ]);
  expect(result.building).toBe(building);
  expect(result.owner.id).toBe("east");
  expect(result.surface).toBe(result.owner.geometries[0].semanticSurfaces[0]);
  expect(result.surface.attributes).toEqual({
    "mr_roof-gradient": 0,
    "+rooftop-function": {
      "green-light": null,
      "green-mid": null,
      "green-dark": null,
      water: null,
      energy: null,
      social: null,
      mobility: null,
      densification: null,
      utilities: 1,
    },
  });
  expect(result.functions.energy).toMatchObject({
    score: null,
    status: "Unscored",
    certainty: null,
  });
  expect(warnings).toEqual([]);
});

test("scores utilities for all 22 sample roof slopes", () => {
  // LoD2.2 mr_roof-gradient observations from fake-sample.city.jsonl.
  const gradients = [
    2.0508999824523926, 43.54163360595703, 2.5120134353637695,
    0.7480812668800354, 44.31113052368164, 0.4454333782196045,
    44.28233337402344, 44.221824645996094, 44.49602508544922, 44.35349655151367,
    44.475318908691406, 0.6068404316902161, 44.324092864990234,
    44.22809219360352, 44.866249084472656, 44.390235900878906,
    44.176517486572266, 1.397317886352539, 44.402618408203125,
    6.492654323577881, 0.6682254076004028, 60.55067825317383,
  ];
  const { surfaces, warnings } = evaluateFixtures(
    gradients.map((gradient) => ({ "mr_roof-gradient": gradient })),
  );
  expect(surfaces).toHaveLength(22);
  expect(warnings).toEqual([]);
  for (const [index, result] of surfaces.entries()) {
    const expectedScore = index === 21 ? 0.89 : 1;
    expect(result.functions.utilities).toMatchObject({
      score: expectedScore,
      status: "Feasible",
      certainty: 1,
      certaintyLevel: "High",
      borderline: index === 21,
    });
    expect(result.surface.attributes["+rooftop-function"].utilities).toBe(
      expectedScore,
    );
  }
});

test("scores utilities for workbook roofs and at the slope limits", () => {
  // The first eight slopes are workbook observations R1–R8 (2 Capacity!F7:F14).
  const gradients = [
    0.4, 35.5, 14.7, 0.5, 10.8, 0.5, 50.7, 0.6, 0, 60, 62.5, 64, 65,
  ];
  const { surfaces, warnings } = evaluateFixtures(
    gradients.map((gradient) => ({ "mr_roof-gradient": gradient })),
  );
  expect(warnings).toEqual([]);
  expect(
    surfaces.map(({ functions: { utilities } }) => [
      utilities.score,
      utilities.status,
      utilities.borderline,
    ]),
  ).toEqual([
    ...Array(10).fill([1, "Feasible", false]),
    [0.5, "Feasible", true],
    [0.2, "Weak", true],
    [0, "Excluded", false],
  ]);
});

test("reports utilities as incomplete when the slope is missing", () => {
  const {
    surfaces: [result],
    warnings,
  } = evaluateFixtures([{}]);
  expect(result.functions.utilities).toMatchObject({
    score: null,
    status: "incomplete",
    certainty: 0,
    certaintyLevel: "Low",
    borderline: false,
  });
  expect(result.surface.attributes["+rooftop-function"].utilities).toBeNull();
  expect(warnings).toEqual([
    {
      buildingId: "building",
      ownerId: "east",
      geometryIndex: 2,
      surfaceIndex: 0,
      functionKey: "utilities",
      rule: "mr_roof-gradient",
      missingInput: "mr_roof-gradient",
      reason: "disputed-default",
    },
  ]);
});

test("uses rounded workbook requirements for status and borderline", () => {
  // Slope observations R1 and R2 from 2 Capacity!F7:F8, plus threshold cases.
  const { surfaces } = evaluateFixtures(
    [0, 0.4, 35.5, 5.04, 5.06, 0.04, 9.96].map((gradient) => ({
      "mr_roof-gradient": gradient,
    })),
    { water: { surfaceRequirements: [waterGradient] } },
  );
  expect(
    surfaces.map(({ functions: { water } }) => [
      water.score,
      water.status,
      water.borderline,
      water.certainty,
      water.certaintyLevel,
    ]),
  ).toEqual([
    [1, "Feasible", false, 1, "High"],
    [0.96, "Feasible", true, 1, "High"],
    [0, "Excluded", false, 1, "High"],
    [0.5, "Feasible", true, 1, "High"],
    [0.49, "Weak", true, 1, "High"],
    [1, "Feasible", false, 1, "High"],
    [0, "Excluded", false, 1, "High"],
  ]);
  expect(surfaces[1].surface.attributes["+rooftop-function"].water).toBe(0.96);
});

test("rounds the lower margin and treats workbook sentinel uppers as unbounded", () => {
  const mobilityArea = {
    attribute: "mr_roof-surface-area",
    unit: "m²",
    flat: [50, 999999, 15, 0],
    sloped: [50, 999999, 15, 0],
  };
  // The R1 mobility area observation and its requirement score from 2 Capacity!E7 and C97.
  const { surfaces } = evaluateFixtures(
    [47.1, 35, 1000000].map((area) => ({ "mr_roof-surface-area": area })),
    { mobility: { surfaceRequirements: [mobilityArea] } },
  );
  expect(surfaces.map(({ functions }) => functions.mobility.score)).toEqual([
    0.81, 0, 1,
  ]);
  expect(surfaces.every(({ roofType }) => roofType === null)).toBe(true);
});

test("uses roof-specific bounds and warns when missing slope prevents a choice", () => {
  const { surfaces, warnings } = evaluateFixtures(
    [10, 10.01, undefined].map((gradient) => ({
      "mr_roof-gradient": gradient,
      "mr_roof-surface-area": 9,
      "mr_roof-sun-hours": 100,
    })),
    { energy: { surfaceRequirements: [energyArea, energySunHours] } },
  );
  expect(
    surfaces.map(({ roofType, functions: { energy } }) => [
      roofType,
      energy.score,
      energy.status,
      energy.certainty,
      energy.certaintyLevel,
    ]),
  ).toEqual([
    ["flat", 0, "Excluded", 1, "High"],
    ["sloped", 1, "Feasible", 1, "High"],
    [null, 1, "Unverified", 0.5, "Medium"],
  ]);
  expect(warnings).toEqual([
    {
      buildingId: "building",
      ownerId: "east",
      geometryIndex: 2,
      surfaceIndex: 2,
      functionKey: "energy",
      rule: "mr_roof-surface-area",
      missingInput: "mr_roof-gradient",
      reason: "unknown-roof-type",
    },
  ]);
  expect(surfaces[2].warnings).toEqual(warnings);
});

test("keeps provisional scores, absent evidence and known failures distinct", () => {
  const { surfaces, warnings } = evaluateFixtures(
    [
      { "mr_roof-gradient": 0.6, "mr_roof-surface-area": 56.5 },
      {
        "mr_roof-gradient": 0.6,
        "mr_roof-surface-area": 56.5,
        "mr_roof-sun-hours": 0,
      },
      {
        "mr_roof-gradient": 0.6,
        "mr_roof-surface-area": "56.5",
        "mr_roof-sun-hours": -1,
      },
      {
        "mr_roof-gradient": 0.6,
        "mr_roof-surface-area": 9,
        "mr_roof-sun-hours": Infinity,
      },
    ],
    { energy: { surfaceRequirements: [energyArea, energySunHours] } },
  );
  expect(
    surfaces.map(({ functions: { energy } }) => [
      energy.score,
      energy.status,
      energy.certainty,
      energy.certaintyLevel,
    ]),
  ).toEqual([
    [1, "Unverified", 0.5, "Medium"],
    [0, "Excluded", 1, "High"],
    [null, "Unverified", 0, "Low"],
    [0, "Excluded", 0.5, "Medium"],
  ]);
  expect(
    warnings.map(({ surfaceIndex, missingInput, reason }) => [
      surfaceIndex,
      missingInput,
      reason,
    ]),
  ).toEqual([
    [0, "mr_roof-sun-hours", "missing-observation"],
    [2, "mr_roof-surface-area", "missing-observation"],
    [2, "mr_roof-sun-hours", "missing-observation"],
    [3, "mr_roof-sun-hours", "missing-observation"],
  ]);
});

test("reports incomplete when scoring depends on the disputed block D default", () => {
  const {
    surfaces: [result],
    warnings,
  } = evaluateFixtures([{ "mr_roof-sun-hours": 5 }], {
    energy: {
      surfaceRequirements: [
        { ...waterGradient, missingDefault: "disputed" },
        energySunHours,
      ],
    },
  });
  expect(result.functions.energy).toMatchObject({
    status: "incomplete",
    score: null,
    certainty: 0.5,
    borderline: false,
  });
  expect(warnings).toEqual([
    expect.objectContaining({
      functionKey: "energy",
      rule: "mr_roof-gradient",
      missingInput: "mr_roof-gradient",
      reason: "disputed-default",
    }),
  ]);
});

test("rejects malformed configuration before scoring", () => {
  expect(() =>
    evaluateFixtures([{ "mr_roof-gradient": 0 }], {
      water: {
        surfaceRequirements: [{ ...waterGradient, flat: [10, 0, 0, 5] }],
      },
    }),
  ).toThrow(/functions\.water\.surfaceRequirements\[0\]/);
});

test("checks workbook load examples independently of their suitability scores", () => {
  const {
    surfaces: [r1],
  } = evaluateFixtures([{ "mr_roof-gradient": 0.4 }]);
  // Saved acceptance values for the rules deferred to steps 2–7.
  r1.functions.mobility = { score: 0.49, status: "Weak" };
  r1.functions.water = { score: 0.96, status: "Feasible" };
  const check = (limit) => checkBuildingLoad(building.id, [r1], limit);

  const missing = check(undefined);
  expect(missing).toMatchObject({
    limit: null,
    status: "incomplete",
    anyExceeds: null,
  });
  expect(missing.warnings).toEqual([
    expect.objectContaining({
      buildingId: building.id,
      rule: "building-load",
      reason: "missing-load-limit",
    }),
  ]);
  expect(check(0)).toMatchObject({ limit: 0, anyExceeds: true });
  expect(check(0).exceedances).toHaveLength(9);
  expect(check(3).checks[0].water).toEqual({
    demand: 3,
    status: "within",
    score: 0.96,
    suitabilityStatus: "Feasible",
  });
  expect(check(6).exceedances).toContainEqual({
    buildingId: building.id,
    ownerId: "east",
    geometryIndex: 2,
    surfaceIndex: 0,
    functionKey: "mobility",
    demand: 7,
    status: "exceeds",
    score: 0.49,
    suitabilityStatus: "Weak",
  });
  expect(check(11)).toMatchObject({
    status: "within",
    anyExceeds: false,
    exceedances: [],
  });
  expect(check(11).checks[0].mobility.status).toBe("within");
  expect(r1.functions.mobility).toEqual({ score: 0.49, status: "Weak" });
});

test("checks parts against the parent limit and writes each parsed copy idempotently", () => {
  const parent = {
    ...building,
    attributes: { "+building-load-bearing-capacity": 6 },
    geometries: [],
  };
  const first = roof(0, {
    "mr_roof-gradient": 0,
    "+rooftop-function": { energy: 1 },
  });
  const repeated = roof(0, { "mr_roof-gradient": 0 });
  const east = {
    ...eastPart,
    geometries: [geometry(0, "2.2", [first, repeated])],
  };
  const otherParsedCopy = roof(0, { "mr_roof-gradient": 0 });
  const secondEast = {
    ...east,
    geometries: [geometry(0, "2.2", [otherParsedCopy])],
  };
  const west = { ...westPart, geometries: [geometry(0, "2.2", [roof(0)])] };
  const dataset = {
    features: [{ objects: [parent, east, west] }, { objects: [secondEast] }],
  };
  const result = evaluateRoofDataset(dataset);
  expect(result).toMatchObject({ surfaceCount: 2, buildingCount: 1 });
  const [assessment] = result.buildings;
  expect(assessment.load).toMatchObject({ limit: 6, status: "exceeds" });
  expect(assessment.surfaces.map(({ owner }) => owner.id)).toEqual([
    "east",
    "west",
  ]);
  expect(
    assessment.load.exceedances
      .filter(({ functionKey }) => functionKey === "mobility")
      .map(({ ownerId, demand }) => [ownerId, demand]),
  ).toEqual([
    ["east", 7],
    ["west", 7],
  ]);
  expect(assessment.load.checks.map(({ social }) => social.status)).toEqual([
    "within",
    "within",
  ]);
  expect(assessment.load.checks[0].mobility.suitabilityStatus).toBe("Unscored");
  for (const copy of [first, repeated, otherParsedCopy]) {
    expect(copy.attributes["+rooftop-function"]).toMatchObject({
      utilities: 1,
      energy: null,
    });
    expect(Object.keys(copy.attributes["+rooftop-function"])).toHaveLength(9);
  }
  const partResult = evaluateRoofFunctions(
    collectRoofSurfaces(east, new Map([[parent.id, parent]])),
  );
  expect(partResult.surfaces).toHaveLength(1);
  expect(partResult.surfaces[0].building).toBe(parent);
  expect(partResult.surfaces[0].functions).toEqual(
    assessment.surfaces[0].functions,
  );
  expect(evaluateRoofDataset(dataset)).toEqual(result);
});

test("counts surface statuses without aggregating suitability and distinguishes an empty roof", () => {
  const { surfaces } = evaluateFixtures(
    [
      {
        "mr_roof-gradient": 0,
        "mr_roof-surface-area": 10,
        "mr_roof-sun-hours": 5,
      },
      { "mr_roof-gradient": 0, "mr_roof-surface-area": 10 },
    ],
    {
      energy: { surfaceRequirements: [energyArea, energySunHours] },
      utilities: defaultRules.functions.utilities,
    },
  );
  const summary = summarizeBuildingRoof(building.id, surfaces);
  expect(summary).toMatchObject({
    status: "incomplete",
    surfaceCount: 2,
    suitability: null,
  });
  expect(summary.functions.energy).toEqual({
    Feasible: 1,
    Weak: 0,
    Excluded: 0,
    Unverified: 1,
    incomplete: 0,
    Unscored: 0,
  });
  expect(summary.functions.mobility.Unscored).toBe(2);
  expect(summary.warnings).toEqual([
    expect.objectContaining({
      buildingId: building.id,
      reason: "unresolved-aggregation",
    }),
  ]);
  const incompleteSurfaces = evaluateFixtures([{}, {}]).surfaces;
  expect(
    summarizeBuildingRoof(building.id, incompleteSurfaces).functions.utilities
      .incomplete,
  ).toBe(2);
  expect(summarizeBuildingRoof(building.id, [])).toMatchObject({
    status: "empty",
    surfaceCount: 0,
    suitability: null,
    warnings: [],
  });
});

test("reproduces all 127 saved combination layouts in workbook v7", () => {
  const {
    surfaces: [surface],
  } = evaluateFixtures([{ "mr_roof-gradient": 0 }]);
  expect(workbook.rows).toHaveLength(127);
  for (const [
    id,
    keys,
    allowed,
    minimum,
    shares,
    demand,
    areaParameters,
  ] of workbook.rows) {
    const result = checkRoofCombination(surface, keys.toReversed(), {
      loadLimit: 50,
    });
    expect(result.pairs.allowed && result.layout.status === "within", id).toBe(
      allowed,
    );
    expect(result.layout.minimumSideSharePercent, id).toBe(minimum);
    expect(
      keys.map((key) => result.layout.shares[key]),
      id,
    ).toEqual(shares);
    expect(result.load, id).toEqual({ status: "within", limit: 50, demand });
    expect(result.workbookReference, id).toEqual({ id, areaParameters });
  }
});

test("preserves individual outputs when a combination area is unresolved", () => {
  const {
    surfaces: [surface],
  } = evaluateFixtures([{ "mr_roof-gradient": 0, "mr_roof-surface-area": 10 }]);
  surface.functions["green-mid"] = { score: 1, status: "Feasible" };
  surface.functions.energy = { score: 1, status: "Feasible" };
  const keys = ["green-mid", "energy"];
  const result = checkRoofCombination(surface, keys, { loadLimit: 4 });
  expect(result).toMatchObject({
    status: "incomplete",
    functions: { "green-mid": { score: 1 }, energy: { score: 1 } },
    pairs: { allowed: true, checks: [{ functions: keys, rule: "side" }] },
    layout: { shares: { "green-mid": 63, energy: 37 } },
    load: { demand: 4, limit: 4, status: "within" },
    area: { status: "incomplete", limit: null, observedArea: 10 },
    workbookReference: { id: "C013", areaParameters: [28, 22, 999999, 0, 0] },
  });
  expect(result.warnings).toEqual([
    {
      buildingId: building.id,
      ownerId: "east",
      geometryIndex: 2,
      surfaceIndex: 0,
      combination: keys,
      rule: "combined-area",
      missingInput: "combined area limits",
      reason: "unresolved-area-limits",
    },
  ]);
  expect(checkRoofCombination(surface, keys, { loadLimit: 0 })).toMatchObject({
    status: "excluded",
    load: { status: "exceeds" },
  });
  expect(checkRoofCombination(surface, keys)).toMatchObject({
    status: "incomplete",
    load: { status: "incomplete" },
  });
  const greens = checkRoofCombination(surface, ["green-mid", "green-dark"]);
  expect(greens).toMatchObject({
    status: "excluded",
    pairs: { allowed: false },
    layout: null,
  });
  expect(checkRoofCombination(surface, ["energy", "utilities"])).toMatchObject({
    status: "excluded",
    pairs: { unsupported: ["utilities"] },
    workbookReference: null,
  });
  surface.functions.energy = { score: 0, status: "Excluded" };
  expect(checkRoofCombination(surface, keys, { loadLimit: 4 })).toMatchObject({
    status: "excluded",
    area: { status: "incomplete" },
    functions: { energy: { score: 0 } },
  });
});
