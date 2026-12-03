import { expect, test } from "@playwright/test";
import {
  checkBuildingLoadBearingCapacity,
  evaluateRoofCombinations,
  evaluateRoofDataset,
  summarizeBuildingRoof,
} from "../app/roof-function-engine";
import { defaultRoofRules as defaultRules } from "../app/roof-function-engine/rules";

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
  geometries: [],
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

test("deduplicates LoD2.2 roof surfaces across copies, shared parts, and empty buildings", () => {
  const buildingWithRoofs = {
    ...building,
    geometries: [
      geometry(0, "2.2", [roof(0), roof(0), { type: "WallSurface" }, null]),
      geometry(1, "1.2", [roof(0)]),
    ],
  };
  const result = evaluateRoofDataset({
    features: [
      { objects: [buildingWithRoofs, eastPart, westPart] },
      { objects: [westPart] },
    ],
  });
  expect(
    result.surfaces.map(({ owner, geometryIndex, surfaceIndex }) => [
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
  expect(result).toMatchObject({ surfaceCount: 4, buildingCount: 1 });

  const neighbor = { ...building, id: "neighbor", childIds: [westPart.id] };
  const sharedPart = {
    ...westPart,
    parentIds: [building.id, neighbor.id],
  };
  expect(
    evaluateRoofDataset({
      features: [
        { objects: [building, sharedPart] },
        { objects: [neighbor, { ...sharedPart }] },
      ],
    }),
  ).toMatchObject({ surfaceCount: 1, buildingCount: 2 });

  const noRoofs = {
    ...building,
    geometries: [
      geometry(0, "2.2", [{ type: "GroundSurface" }]),
      geometry(1, "2.1", [roof(0)]),
    ],
  };
  expect(
    evaluateRoofDataset({ features: [{ objects: [noRoofs] }] }),
  ).toMatchObject({ surfaceCount: 0, buildingCount: 0, surfaces: [] });
});

function evaluateFixtures(observations, rules, parent = building) {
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
  return evaluateRoofDataset(
    { features: [{ objects: [parent, owner] }] },
    { rules },
  );
}

const observedRoof = {
  "mr_roof-surface-area": 10,
  "mr_roof-compactness": 0.5,
  "mr_roof-gradient": 0.4,
  "mr_roof-sun-hours": 5,
  "mr_roof-irradiance": 700,
};

test("attaches all nine score slots and preserves parsed roof identity", () => {
  const {
    surfaces: [result],
  } = evaluateFixtures([
    { "mr_roof-gradient": 0, "+rooftop-function": { energy: 0.75 } },
  ]);
  expect(result.building).toBe(building);
  expect(result.owner.id).toBe("east");
  expect(result.surface).toBe(result.owner.geometries[0].semanticSurfaces[0]);
  expect(result.surface.attributes).toEqual({
    "mr_roof-gradient": 0,
    "+rooftop-function": {
      "nature-extensive": 1,
      "nature-semi-intensive": 1,
      "nature-intensive": 1,
      water: 1,
      energy: 1,
      social: 1,
      mobility: 1,
      densification: 1,
      utilities: 1,
    },
  });
  expect(result.functions.energy).toMatchObject({
    score: 1,
    status: "Unverified",
    certainty: 0.14,
  });
});

test("scores utilities for workbook roofs and at the slope limits", () => {
  // The first eight slopes are workbook observations R1–R8 (2 Capacity!F7:F14).
  const gradients = [
    0.4, 35.5, 14.7, 0.5, 10.8, 0.5, 50.7, 0.6, 0, 60, 62.5, 64, 65,
  ];
  const { surfaces } = evaluateFixtures(
    gradients.map((gradient) => ({
      ...observedRoof,
      "mr_roof-gradient": gradient,
    })),
  );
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

test("reports a missing slope and leaves utilities unscored without observations", () => {
  const {
    surfaces: [result],
    warnings,
  } = evaluateFixtures([{}]);
  expect(result.functions.utilities).toMatchObject({
    score: null,
    status: "Unscored",
    certainty: 0,
    certaintyLevel: "Low",
    borderline: false,
  });
  expect(result.surface.attributes["+rooftop-function"].utilities).toBeNull();
  expect(
    warnings.filter(({ functionKey }) => functionKey === "utilities"),
  ).toEqual([
    expect.objectContaining({ missingInput: "mr_roof-compactness" }),
    {
      buildingId: "building",
      ownerId: "east",
      geometryIndex: 2,
      surfaceIndex: 0,
      functionKey: "utilities",
      rule: "Roof slope",
      missingInput: "mr_roof-gradient",
      reason: "missing-observation",
    },
  ]);
});

test("uses rounded workbook requirements for status and borderline", () => {
  const { surfaces } = evaluateFixtures(
    [0, 0.4, 35.5, 5.04, 5.06, 0.04, 9.96].map((gradient) => ({
      ...observedRoof,
      "mr_roof-gradient": gradient,
    })),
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
    [1, "Feasible", false, 0.43, "Medium"],
    [0.96, "Feasible", true, 0.43, "Medium"],
    [0, "Excluded", false, 0.43, "Medium"],
    [0.5, "Feasible", true, 0.43, "Medium"],
    [0.49, "Weak", true, 0.43, "Medium"],
    [1, "Feasible", false, 0.43, "Medium"],
    [0, "Excluded", false, 0.43, "Medium"],
  ]);
  expect(surfaces[1].surface.attributes["+rooftop-function"].water).toBe(0.96);
});

test("reproduces workbook R1 mobility using the parent Building preferences", () => {
  const parent = {
    ...building,
    attributes: {
      "+building-type": "terraced",
      "+building-monument": false,
    },
  };
  const {
    surfaces: [result],
  } = evaluateFixtures(
    [
      {
        ...observedRoof,
        "mr_roof-surface-area": 47.1,
        "mr_roof-height": 9.3,
        "mr_roof-compactness": 1.5,
        "+building-monument": true,
      },
    ],
    defaultRules,
    parent,
  );
  expect(result.functions.mobility).toMatchObject({
    score: 0.49,
    preferenceFactor: 0.6,
    status: "Weak",
    certainty: 0.7,
    borderline: true,
  });
  expect(result.functions.mobility.preferences).toEqual([
    {
      name: "Building typology",
      attribute: "+building-type",
      value: "terraced",
      score: 0.2,
    },
    {
      name: "Building heritage status",
      attribute: "+building-monument",
      value: false,
      score: 1,
    },
    {
      name: "Ownership",
      attribute: "+building-ownership",
      value: null,
      score: null,
    },
    {
      name: "Protected area (heritage)",
      attribute: "+zone-heritage",
      value: null,
      score: null,
    },
    {
      name: "Public transport accessibility",
      attribute: null,
      value: null,
      score: null,
    },
  ]);
  expect(result.surface.attributes["+rooftop-function"].mobility).toBe(0.49);
});

test("scores numerical Building preferences and reports incompatible CityJSON attributes", () => {
  const parent = {
    ...building,
    attributes: {
      "+building-monument": false,
      "+roof-view-quality": 360,
      "+zone-green-corridor": 45,
      "+zone-heat-stress": true,
      "+zone-heritage": true,
    },
  };
  const {
    surfaces: [result],
  } = evaluateFixtures(
    [
      {
        ...observedRoof,
        "mr_roof-surface-area": 50,
        "mr_roof-height": 9.3,
        "mr_roof-compactness": 3,
      },
    ],
    defaultRules,
    parent,
  );
  expect(result.functions["nature-extensive"]).toMatchObject({
    score: 0.75,
    preferenceFactor: 0.75,
    status: "Feasible",
    certainty: 0.67,
  });
  expect(result.functions.social.preferences).toContainEqual({
    name: "View from roof",
    attribute: "+roof-view-quality",
    value: 360,
    score: 1,
    unit: "degrees",
  });
  expect(result.functions.utilities.preferences).toEqual([]);
  expect(result.warnings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        functionKey: "nature-extensive",
        rule: "Heat island effect",
        reason: "unmapped-preference-attribute",
        detail: expect.stringContaining("+zone-heat-stress"),
      }),
      expect.objectContaining({
        functionKey: "nature-extensive",
        rule: "Protected area (heritage)",
        missingInput: "+zone-heritage",
        reason: "unsupported-preference-value",
      }),
    ]),
  );
});

test("counts zero as known preference evidence and clears borderline for exclusion", () => {
  const parent = {
    ...building,
    attributes: { "+building-monument": true },
  };
  const {
    surfaces: [result],
  } = evaluateFixtures(
    [
      {
        ...observedRoof,
        "mr_roof-surface-area": 47.1,
        "mr_roof-height": 9.3,
        "mr_roof-compactness": 1.5,
      },
    ],
    defaultRules,
    parent,
  );
  expect(result.functions.mobility).toMatchObject({
    score: 0,
    preferenceFactor: 0,
    status: "Excluded",
    certainty: 0.6,
    borderline: false,
  });
});

test("applies an edited criterion to only its selected function", () => {
  const slope = defaultRules.criteria["roof-slope"];
  const rules = {
    ...defaultRules,
    criteria: {
      ...defaultRules.criteria,
      "roof-slope": {
        ...slope,
        trapezoids: { ...slope.trapezoids, utilities: [0, 2, 60, 65] },
      },
    },
  };
  const {
    surfaces: [result],
  } = evaluateFixtures([observedRoof], rules);
  expect(result.functions.utilities).toMatchObject({
    score: 0.2,
    status: "Weak",
  });
  expect(result.functions.energy).toMatchObject({
    score: 1,
    status: "Feasible",
  });
});

test("keeps provisional scores, absent evidence and known failures distinct", () => {
  const { surfaces, warnings } = evaluateFixtures([
    { ...observedRoof, "mr_roof-sun-hours": undefined },
    { ...observedRoof, "mr_roof-sun-hours": 0 },
    { "mr_roof-surface-area": "56.5" },
    {
      ...observedRoof,
      "mr_roof-surface-area": 9,
      "mr_roof-sun-hours": Infinity,
    },
  ]);
  expect(
    surfaces.map(({ functions: { energy } }) => [
      energy.score,
      energy.status,
      energy.certainty,
      energy.certaintyLevel,
    ]),
  ).toEqual([
    [1, "Unverified", 0.57, "Medium"],
    [0, "Excluded", 0.71, "High"],
    [null, "Unscored", 0, "Low"],
    [0, "Excluded", 0.57, "Medium"],
  ]);
  expect(
    warnings
      .filter(
        ({ functionKey, rule }) =>
          functionKey === "energy" &&
          Object.values(defaultRules.criteria).some(
            ({ label }) => label === rule,
          ),
      )
      .map(({ surfaceIndex, missingInput, reason }) => [
        surfaceIndex,
        missingInput,
        reason,
      ]),
  ).toEqual(
    [
      [0, "mr_roof-sun-hours"],
      [2, "mr_roof-surface-area"],
      [2, "mr_roof-compactness"],
      [2, "mr_roof-gradient"],
      [2, "mr_roof-sun-hours"],
      [2, "mr_roof-irradiance"],
      [3, "mr_roof-sun-hours"],
    ].map(([index, attribute]) => [index, attribute, "missing-observation"]),
  );
});

test("checks each capacity against the building’s available load-bearing capacity", () => {
  const check = (limit) =>
    checkBuildingLoadBearingCapacity({
      ...building,
      attributes: { "+building-load-bearing-capacity": limit },
    });

  const missing = check(undefined);
  expect(missing).toMatchObject({
    availableCapacity: null,
    status: "incomplete",
  });
  expect(missing.warnings).toEqual([
    expect.objectContaining({
      buildingId: building.id,
      rule: "building-load-bearing-capacity",
      reason: "missing-load-bearing-capacity",
    }),
  ]);
  expect(check(0)).toMatchObject({ availableCapacity: 0, status: "exceeds" });
  expect(check(0).exceedances).toHaveLength(9);
  expect(check(3).checks.water).toEqual({
    requiredCapacity: 3,
    status: "within",
  });
  expect(check(6).checks.mobility).toEqual({
    requiredCapacity: 7,
    status: "exceeds",
  });
  expect(check(11)).toMatchObject({ status: "within", exceedances: [] });
});

test("checks parts against the parent’s load-bearing capacity and writes each parsed copy idempotently", () => {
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
  expect(result.surfaces[0]).not.toHaveProperty("combinations");
  const [assessment] = result.buildings;
  expect(assessment.loadBearingCapacity).toMatchObject({
    availableCapacity: 6,
    status: "exceeds",
  });
  expect(assessment.surfaces.map(({ owner }) => owner.id)).toEqual([
    "east",
    "west",
  ]);
  expect(assessment.loadBearingCapacity.exceedances).toEqual([
    "mobility",
    "densification",
  ]);
  expect(assessment.loadBearingCapacity.checks.mobility).toEqual({
    requiredCapacity: 7,
    status: "exceeds",
  });
  expect(assessment.loadBearingCapacity.checks.social.status).toBe("within");
  for (const copy of [first, repeated, otherParsedCopy]) {
    expect(copy.attributes["+rooftop-function"]).toMatchObject({
      utilities: 1,
      energy: 1,
    });
    expect(Object.keys(copy.attributes["+rooftop-function"])).toHaveLength(9);
  }
  expect(assessment.surfaces[1].functions.mobility.status).toBe("Unscored");
  expect(evaluateRoofDataset(dataset)).toEqual(result);
});

test("counts surface statuses without aggregating suitability and distinguishes an empty roof", () => {
  const { surfaces } = evaluateFixtures([
    observedRoof,
    { ...observedRoof, "mr_roof-sun-hours": undefined },
  ]);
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
    Unscored: 0,
  });
  expect(summary.functions.utilities.Feasible).toBe(2);
  expect(summary.warnings).toEqual([
    expect.objectContaining({
      buildingId: building.id,
      reason: "unresolved-aggregation",
    }),
  ]);
  const unscoredSurfaces = evaluateFixtures([{}, {}]).surfaces;
  expect(
    summarizeBuildingRoof(building.id, unscoredSurfaces).functions.utilities
      .Unscored,
  ).toBe(2);
  expect(summarizeBuildingRoof(building.id, [])).toMatchObject({
    status: "empty",
    surfaceCount: 0,
    suitability: null,
    warnings: [],
  });
});

test("scores workbook R1 stacked and side-by-side options on the same roof", () => {
  const attributes = {
    ...observedRoof,
    "mr_roof-surface-area": 47.1,
    "mr_roof-height": 9.3,
    "mr_roof-compactness": 3,
  };
  const assess = (limit) =>
    evaluateFixtures([attributes], defaultRules, {
      ...building,
      attributes: {
        "+building-load-bearing-capacity": limit,
        "+building-type": "terraced",
        "+building-monument": false,
      },
    }).surfaces[0];
  const result = assess(6);
  const combinations = evaluateRoofCombinations(result);
  expect(Object.keys(combinations)).toHaveLength(
    defaultRules.combinations.length,
  );
  expect(combinations.C009).toMatchObject({
    areaScore: 1,
    score: 0.96,
    status: "Feasible",
    borderline: true,
    certainty: Math.min(
      result.functions.water.certainty,
      result.functions["nature-extensive"].certainty,
    ),
  });
  expect(combinations.C015).toMatchObject({
    areaScore: 0.74,
    score: 0.74,
    status: "Feasible",
    borderline: true,
  });
  expect(evaluateRoofCombinations(assess(5)).C009).toMatchObject({
    score: 0.96,
    status: "Excluded",
    borderline: true,
  });
  expect(evaluateRoofCombinations(assess(null)).C009.status).toBe("Unverified");
});

test("handles missing combination evidence and gives exclusions precedence", () => {
  const option = defaultRules.combinations.find(({ id }) => id === "C009");
  const assess = (observations, allowed) =>
    evaluateRoofCombinations(evaluateFixtures([observations]).surfaces[0], {
      ...defaultRules,
      combinations: [{ ...option, allowed }],
    }).C009;
  expect(assess({}, true)).toMatchObject({
    score: null,
    areaScore: null,
    status: "Unscored",
  });
  expect(assess({ "mr_roof-gradient": 0.4 }, true)).toMatchObject({
    score: 0.96,
    areaScore: null,
    status: "Unverified",
  });
  expect(assess({ "mr_roof-surface-area": 1 }, true)).toMatchObject({
    score: 0,
    status: "Excluded",
  });
  expect(assess(observedRoof, false)).toMatchObject({
    score: 0.96,
    status: "Excluded",
  });
});
