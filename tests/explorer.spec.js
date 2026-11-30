import { expect, test } from "@playwright/test";
import { writeArrayBuffer } from "geotiff";

const basemapUrl = "https://tiles.openfreemap.org/styles/positron";
const terrainUrl =
  "https://terrain.reearth.land/mapbox/ellipsoid/tilejson.json";
const terrainTileUrl = "https://terrain.reearth.land/test/{z}/{x}/{y}.png";
const geoidTileJsonUrl =
  "https://terrain.reearth.land/mapbox/geoid/tilejson.json";
const geoidTileUrl = "https://terrain.reearth.land/test-geoid/{z}/{x}/{y}.png";
const geoidTile = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEAAQMAAABmvDolAAAAA1BMVEUBiGbxM4HDAAAAH0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAvg0hAAAB8Wch7gAAAABJRU5ErkJggg==",
  "base64",
);
const flatTerrainTile = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEAAQMAAABmvDolAAAAA1BMVEUBhqAdt8vIAAAAH0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAvg0hAAAB8Wch7gAAAABJRU5ErkJggg==",
  "base64",
);
const northCompass = "rotate(0) scale(1 1) rotate(0)";
const heightMode = process.env.NEXT_PUBLIC_CITYJSON_HEIGHT_MODE ?? "flat";

function cityJson(
  translate,
  { crs = 4979, scale = [0.00001, 0.00001, 1] } = {},
) {
  return JSON.stringify({
    type: "CityJSON",
    version: "2.0",
    transform: { scale, translate },
    metadata: {
      referenceSystem: `https://www.opengis.net/def/crs/EPSG/0/${crs}`,
    },
    CityObjects: {
      building: {
        type: "Building",
        geometry: [
          {
            type: "Solid",
            lod: "2.2",
            boundaries: [
              [
                [[0, 3, 2, 1]],
                [[0, 1, 5, 4]],
                [[1, 2, 6, 5]],
                [[2, 3, 7, 6]],
                [[3, 0, 4, 7]],
                [[4, 5, 6, 7]],
              ],
            ],
          },
        ],
      },
    },
    vertices: [
      [0, 0, 0],
      [80, 0, 0],
      [80, 60, 0],
      [0, 60, 0],
      [0, 0, 35],
      [80, 0, 35],
      [80, 60, 35],
      [0, 60, 35],
    ],
  });
}

async function dropFile(
  target,
  name,
  contents,
  { hold = false, multiple = false } = {},
) {
  await target.evaluate(
    (element, { name, contents, hold, multiple }) => {
      const dataTransfer = new DataTransfer();
      const file = new File([contents], name, { type: "application/json" });
      if (hold) {
        const read = File.prototype.text;
        File.prototype.text = function () {
          File.prototype.text = read;
          return new Promise((resolve) => {
            window.resumeCityJsonRead = () => resolve(read.call(this));
          });
        };
      }
      dataTransfer.items.add(file);
      if (multiple) dataTransfer.items.add(file);
      for (const type of ["dragenter", "dragover", "drop"]) {
        element.dispatchEvent(
          new DragEvent(type, {
            dataTransfer,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    },
    { name, contents, hold, multiple },
  );
}

async function dropModel(target, name, contents) {
  const page = target.page();
  const dialog = page.getByRole("dialog", { name: "Loading CityJSON" });
  const errors = page.locator('[data-slot="toast"][data-type="error"]');
  const existingErrors = await errors.count();
  await dropFile(target, name, contents, { hold: true });
  await expect(dialog).toBeVisible();
  const progress = dialog.getByRole("progressbar", {
    name: "CityJSON import progress",
  });
  await expect(progress).toHaveAttribute("data-indeterminate", "");
  await expect(progress).not.toHaveAttribute("aria-valuenow");
  await page.waitForFunction(() => window.resumeCityJsonRead);
  await page.evaluate(() => {
    window.resumeCityJsonRead();
    delete window.resumeCityJsonRead;
  });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Browse files" })).toBeHidden();
  await expect(errors).toHaveCount(existingErrors);
  await expect(page.getByText(name, { exact: true })).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.route(basemapUrl, (route) =>
    route.fulfill({
      json: {
        version: 8,
        sources: {
          basemap: {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
            attribution: '<a href="https://openfreemap.org/">Test basemap</a>',
          },
        },
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#e6ebe9" },
          },
          { id: "test-basemap", type: "fill", source: "basemap" },
        ],
      },
    }),
  );
  await page.route(terrainUrl, (route) =>
    route.fulfill({
      json: {
        tilejson: "3.0.0",
        tiles: [terrainTileUrl],
        minzoom: 0,
        maxzoom: 14,
        attribution:
          '<a href="https://terrain.reearth.land/">Test ellipsoidal terrain</a>',
      },
    }),
  );
  await page.route("https://terrain.reearth.land/test/**", (route) =>
    route.fulfill({ contentType: "image/png", body: flatTerrainTile }),
  );
});

test("fills the viewport and imports files dropped over map controls", async ({
  page,
}) => {
  await page.clock.install();
  const terrainRequests = [];
  page.on("request", (request) => {
    if (request.url().startsWith("https://terrain.reearth.land/")) {
      terrainRequests.push(request.url());
    }
  });
  await page.goto("/");
  const attribution = page.getByRole("button", { name: "Map attribution" });
  const credit = page.getByRole("link", { name: "Test basemap" });
  await expect(attribution).toHaveAttribute("aria-expanded", "false");
  await expect(credit).toBeHidden();
  await attribution.click();
  await expect(attribution).toHaveAttribute("aria-expanded", "true");
  await expect(credit).toBeVisible();
  if (heightMode !== "flat") {
    await expect(page.getByText("Test ellipsoidal terrain")).toBeVisible();
  }
  await attribution.click();
  await expect(attribution).toHaveAttribute("aria-expanded", "false");
  await expect(credit).toBeHidden();

  const canvas = page.getByLabel("MultiRoofs map");
  await expect(canvas).toBeVisible();
  const mapSize = await canvas.boundingBox();
  expect(mapSize).toMatchObject({ x: 0, y: 0, ...page.viewportSize() });

  const trigger = page.getByRole("button", { name: "MultiRoofs" });
  await dropModel(trigger, "first.city.json", cityJson([4.47, 51.917, 0]));

  await dropModel(
    page.getByRole("button", { name: "Zoom in", exact: true }),
    "replacement.city.json",
    cityJson([4.51, 51.917, 0]),
  );
  await dropFile(canvas, "broken.city.json", "{}");
  const error = page.locator('[data-slot="toast"][data-type="error"]');
  await expect(error).toContainText("Could not open broken.city.json");
  await dropFile(canvas, "duplicate.city.json", "{}", { multiple: true });
  const warning = page.locator('[data-slot="toast"][data-type="warning"]');
  await expect(warning).toContainText("Drop one CityJSON file at a time.");
  await page.clock.fastForward(10_000);
  await expect(error).toBeVisible();
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(warning).toBeHidden();
  await error.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(error).toBeHidden();
  await expect(page.getByRole("button", { name: "Browse files" })).toBeHidden();
  if (heightMode === "flat") expect(terrainRequests).toEqual([]);
});

test("rejects CityJSON and CityJSONSeq files that omit the CRS", async ({
  page,
}) => {
  const { type, version, transform, CityObjects, vertices } = JSON.parse(
    cityJson([4.47, 51.917, 0]),
  );
  const header = { type, version, transform };
  const document = JSON.stringify({ ...header, CityObjects, vertices });
  const sequence = [
    JSON.stringify(header),
    JSON.stringify({
      type: "CityJSONFeature",
      id: "building",
      CityObjects,
      vertices,
    }),
  ].join("\n");

  await page.goto("/");
  const canvas = page.getByLabel("MultiRoofs map");
  await expect(canvas).toBeVisible();
  for (const [filename, contents] of [
    ["missing-crs.city.json", document],
    ["missing-crs.city.jsonl", sequence],
  ]) {
    await dropFile(canvas, filename, contents);
    const error = page
      .locator('[data-slot="toast"][data-type="error"]')
      .filter({
        has: page.getByText(`Could not open ${filename}`, { exact: true }),
      });
    await expect(error).toContainText("metadata.referenceSystem");
    await expect(
      page.getByRole("dialog", { name: "Loading CityJSON" }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Browse files" }),
    ).toBeVisible();
  }
});

test("navigates the map with the keyboard and draggable compass", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const navigation = page.getByRole("toolbar", { name: "Map navigation" });
  const zoomIn = navigation.getByRole("button", { name: "Zoom in" });
  const zoomOut = navigation.getByRole("button", { name: "Zoom out" });
  const compass = navigation.getByRole("button", {
    name: "Reset north and tilt",
  });
  const needle = compass.locator("g");

  await expect(navigation).toHaveAttribute("aria-orientation", "vertical");
  await expect(navigation.locator('button[tabindex="0"]')).toHaveCount(1);
  await page.getByRole("button", { name: "MultiRoofs" }).focus();
  await page.keyboard.press("Tab");
  await expect(zoomIn).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(zoomOut).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(zoomIn).toBeFocused();

  for (let step = 0; step < 12 && (await zoomIn.isEnabled()); step += 1) {
    await zoomIn.press("Enter");
  }
  await expect(zoomIn).toBeDisabled();
  await page.keyboard.press("ArrowDown");
  await expect(zoomOut).toBeFocused();
  await page.keyboard.press("Space");
  await expect(zoomIn).toBeEnabled();

  await expect(needle).not.toHaveAttribute("transform", northCompass);
  await compass.click();
  await expect(needle).toHaveAttribute("transform", northCompass);

  const { x, y } = await compass.boundingBox();
  await page.mouse.move(x + 12, y + 24);
  await page.mouse.down();
  await page.mouse.move(x + 31, y + 12, { steps: 5 });
  await page.mouse.up();
  await expect(needle).not.toHaveAttribute("transform", northCompass);
  await compass.press("Enter");
  await expect(needle).toHaveAttribute("transform", northCompass);
});

async function testDatumGrid(samples, origin = [3, 52]) {
  return Buffer.from(
    await writeArrayBuffer(samples, {
      width: 3,
      height: 3,
      GeographicTypeGeoKey: 4258,
      GTRasterTypeGeoKey: 2,
      ModelPixelScale: [1, 1, 0],
      ModelTiepoint: [0, 0, 0, ...origin, 0],
    }),
  );
}

async function mockGeoid(page, requests) {
  await page.route(geoidTileJsonUrl, (route) => {
    requests.push("metadata");
    return route.fulfill({
      json: {
        tiles: [geoidTileUrl],
        minzoom: 0,
        maxzoom: 14,
        encoding: "mapbox",
      },
    });
  });
  await page.route("https://terrain.reearth.land/test-geoid/**", (route) => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: "image/png", body: geoidTile });
  });
}

test("clears a stalled Dutch CityJSONSeq import and lets the same file load on retry", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (milliseconds) =>
      timeout(milliseconds === 15_000 ? 600 : milliseconds);
  });

  let stalledUrl;
  async function mockResponse(url, response) {
    await page.route(url, (route) => {
      if (url !== stalledUrl) return route.fulfill(response);
    });
  }

  const horizontalGridUrl = "https://cdn.proj.org/nl_nsgi_rdtrans2018.tif";
  const heightGridUrl = "https://cdn.proj.org/nl_nsgi_nlgeo2018.tif";
  const geoidSampleUrl = geoidTileUrl.replace("{z}/{x}/{y}", "5/16/10");
  const gridHeaders = { "access-control-allow-origin": "*" };
  await mockResponse(horizontalGridUrl, {
    body: await testDatumGrid(new Float32Array(18), [3, 53]),
    headers: gridHeaders,
  });
  await mockResponse(heightGridUrl, {
    body: await testDatumGrid(new Float32Array(9).fill(43), [3, 53]),
    headers: gridHeaders,
  });
  await mockResponse(geoidTileJsonUrl, {
    json: { tiles: [geoidTileUrl], encoding: "mapbox" },
  });
  await mockResponse(geoidSampleUrl, {
    contentType: "image/png",
    body: geoidTile,
  });

  const { version, transform, metadata, CityObjects, vertices } = JSON.parse(
    cityJson([120000, 485000, 5], { crs: 7415, scale: [1, 1, 1] }),
  );
  const sequence = [
    JSON.stringify({ type: "CityJSON", version, transform, metadata }),
    JSON.stringify({
      type: "CityJSONFeature",
      id: "building",
      CityObjects,
      vertices,
    }),
  ].join("\n");
  const filename = "dutch.city.jsonl";

  await page.goto("/");
  const canvas = page.getByLabel("MultiRoofs map");
  await expect(canvas).toBeVisible();
  const errors = page.locator('[data-slot="toast"][data-type="error"]');
  const dialog = page.getByRole("dialog", { name: "Loading CityJSON" });

  const stalledRequests = [
    [horizontalGridUrl, "nl_nsgi_rdtrans2018 datum grid timed out"],
  ];
  if (heightMode === "egm2008") {
    stalledRequests.push(
      [geoidTileJsonUrl, "EGM2008 geoid request timed out"],
      [geoidSampleUrl, "EGM2008 geoid request timed out"],
    );
  }
  for (const [index, [url, message]] of stalledRequests.entries()) {
    stalledUrl = url;
    await Promise.all([
      page.waitForRequest(url),
      dropFile(canvas, filename, sequence),
    ]);
    await expect(dialog).toBeVisible();
    await expect(errors).toHaveCount(index + 1);
    await expect(errors.first()).toContainText(message);
    await expect(dialog).toBeHidden();
  }

  stalledUrl = undefined;
  await dropModel(canvas, filename, sequence);
  await expect(errors).toHaveCount(stalledRequests.length);
});

test("imports Belgian compound CRSs using the configured height mode", async ({
  page,
}) => {
  const horizontalGrid = "be_ign_bd72lb72_etrs89lb08.tif";
  const heightGrid = "be_ign_hBG18.tif";
  const fixtures = new Map([
    [horizontalGrid, await testDatumGrid(new Float32Array(18))],
    [heightGrid, await testDatumGrid(new Float32Array(9).fill(43))],
  ]);
  const gridRequests = [];
  await page.route("https://cdn.proj.org/be_ign_*.tif", (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    gridRequests.push(name);
    return route.fulfill({
      body: fixtures.get(name),
      contentType: "image/tiff",
      headers: { "access-control-allow-origin": "*" },
    });
  });

  const geoidRequests = [];
  await mockGeoid(page, geoidRequests);

  const useNationalGrid = heightMode === "datum-grid";
  const expectedGrids = useNationalGrid ? [heightGrid] : [];
  const expectedGeoid =
    heightMode === "egm2008" ? ["metadata", "/test-geoid/5/16/10.png"] : [];

  await page.goto("/");
  const canvas = page.getByLabel("MultiRoofs map");
  await expect(canvas).toBeVisible();

  await dropModel(
    canvas,
    "ellipsoidal.city.json",
    cityJson([4.47, 51.917, 10]),
  );
  expect(geoidRequests).toEqual([]);
  expect(gridRequests).toEqual([]);

  await dropModel(
    canvas,
    "lambert-2008.city.json",
    cityJson([656961.738, 692379.444, 5.56], { crs: 8370, scale: [1, 1, 1] }),
  );
  expect(gridRequests).toEqual(expectedGrids);
  expect(geoidRequests).toEqual(expectedGeoid);

  await dropModel(
    canvas,
    "lambert-72.city.json",
    cityJson([156964.706, 192378.256, 5.56], { crs: 6190, scale: [1, 1, 1] }),
  );
  expect(gridRequests).toEqual([...expectedGrids, horizontalGrid]);
  expect(geoidRequests).toEqual(
    heightMode === "egm2008"
      ? [...expectedGeoid, "/test-geoid/5/16/10.png"]
      : [],
  );
});

test("imports mainland French and German compound CRSs using the configured height mode", async ({
  page,
}) => {
  const frenchGrid = "fr_ign_RAF18.tif";
  const frenchGridFixture = await testDatumGrid(
    new Float32Array(9).fill(44),
    [2, 50],
  );
  await page.route(`https://cdn.proj.org/${frenchGrid}`, (route) =>
    route.fulfill({
      body: frenchGridFixture,
      contentType: "image/tiff",
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  const gridRequests = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.hostname === "cdn.proj.org" ||
      url.pathname.startsWith("/datum-grids/")
    ) {
      gridRequests.push(url.pathname.split("/").at(-1));
    }
  });
  const geoidRequests = [];
  await mockGeoid(page, geoidRequests);

  await page.goto("/");
  const canvas = page.getByLabel("MultiRoofs map");
  await expect(canvas).toBeVisible();

  const cities = [
    ["paris.city.json", 5698, [652469.023, 6862035.259, 30]],
    ["bonn.city.json", 5555, [365804.47, 5622348.105, 60]],
  ];
  for (const [name, crs, coordinates] of cities) {
    await dropModel(
      canvas,
      name,
      cityJson(coordinates, { crs, scale: [1, 1, 1] }),
    );
  }

  if (heightMode === "datum-grid") {
    expect(gridRequests).toEqual([frenchGrid, "de_bkg_GCG2011.tif"]);
    expect(geoidRequests).toEqual([]);

    await dropFile(
      canvas,
      "zurich.city.json",
      cityJson([465403.284, 5247150.839, 60], { crs: 5555, scale: [1, 1, 1] }),
    );
    await expect(
      page.locator('[data-slot="toast"][data-type="error"]'),
    ).toContainText("The model falls outside the de_bkg_GCG2011 height grid.");
  } else {
    expect(gridRequests).toEqual([]);
    expect(geoidRequests).toEqual(
      heightMode === "egm2008"
        ? ["metadata", "/test-geoid/5/16/11.png", "/test-geoid/5/16/10.png"]
        : [],
    );
  }
});

test("opens the native picker from the keyboard and removes the model", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Zoom in", exact: true }),
  ).toBeVisible();

  const trigger = page.getByRole("button", { name: "MultiRoofs" });
  const chooserPromise = page.waitForEvent("filechooser");
  await trigger.focus();
  await trigger.press("ArrowDown");
  await expect(
    page.getByRole("menuitem", { name: "Open CityJSON…" }),
  ).toBeFocused();

  await page.keyboard.press("Enter");
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "picked.city.json",
    mimeType: "application/json",
    buffer: Buffer.from(cityJson([4.48, 51.917, 0])),
  });
  await expect(page.getByRole("button", { name: "Browse files" })).toBeHidden();

  await trigger.click();
  await expect(
    page.getByRole("menuitem", { name: "Zoom to model" }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: "Remove model" }).click();
  await expect(
    page.getByText("Drop a CityJSON file", { exact: false }),
  ).toBeVisible();
  await expect(trigger).toBeFocused();
});

test("the ui-sdk agent can operate the menu, map controls, and notifications", async ({
  page,
}) => {
  await page.setViewportSize({ width: 550, height: 660 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const tools = new Map();
    Object.defineProperty(document, "modelContext", {
      value: {
        async registerTool(tool) {
          tools.set(tool.name, tool.execute);
        },
        async unregisterTool(name) {
          tools.delete(name);
        },
      },
    });
    window.appTools = tools;
  });
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => window.appTools.size)).toBe(3);
  const credit = page.getByRole("link", { name: "Test basemap" });
  const attribution = page.getByRole("button", { name: "Map attribution" });
  await expect(attribution).toHaveAttribute("aria-expanded", "false");
  await expect(credit).toBeHidden();

  const snapshot = await page.evaluate(() =>
    window.appTools.get("snapshot")({}),
  );
  const entries = structuredClone(snapshot.structuredContent ?? snapshot);
  for (const label of [
    "MultiRoofs",
    "Browse files",
    "Zoom in",
    "Zoom out",
    "Reset north and tilt",
    "Map attribution",
  ]) {
    expect(JSON.stringify(entries)).toContain(label);
  }

  const compass = page.getByRole("button", { name: "Reset north and tilt" });
  const result = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [
        { ref: "Map navigation", action: "press", args: ["Zoom in"] },
        { ref: "Map navigation", action: "press", args: ["Zoom out"] },
        {
          ref: "Map navigation",
          action: "press",
          args: ["Reset north and tilt"],
        },
        { ref: "Map attribution", action: "press" },
      ],
    }),
  );
  const outcome = result.structuredContent ?? result;
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  await expect(compass.locator("g")).toHaveAttribute("transform", northCompass);
  await expect(credit).toBeVisible();
  await expect(credit).toHaveAttribute("href", "https://openfreemap.org/");
  await attribution.press("Enter");
  await expect(attribution).toHaveAttribute("aria-expanded", "false");
  await expect(credit).toBeHidden();

  await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [{ ref: "MultiRoofs", action: "press" }],
    }),
  );
  await expect(
    page.getByRole("menuitem", { name: "Open CityJSON…" }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  const errorTitle = "Could not open invalid.city.json";
  await dropFile(page.getByLabel("MultiRoofs map"), "invalid.city.json", "{}");
  const notification = page.locator('[data-slot="toast"][data-type="error"]');
  await expect(notification).toContainText(errorTitle);
  const dismissed = await page.evaluate(
    (ref) =>
      window.appTools.get("act")({
        steps: [{ ref, action: "press", args: ["Dismiss notification"] }],
      }),
    errorTitle,
  );
  const dismissal = dismissed.structuredContent ?? dismissed;
  expect(dismissal.ok, JSON.stringify(dismissal)).toBe(true);
  await expect(notification).toBeHidden();
});
