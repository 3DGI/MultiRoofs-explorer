import { expect, test } from "@playwright/test";
import { writeArrayBuffer } from "geotiff";

const basemapUrl = "https://tiles.openfreemap.org/styles/positron";
const demoDatasetUrl =
  "https://data.3dgi.xyz/multiroofs/fake-mechelen-subset.city.json";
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
const oneRoofStatus = "1 roof surface found across 1 building";

async function expectRoofSummary(page, message) {
  await page.getByRole("button", { name: "MultiRoofs" }).click();
  const debug = page.getByRole("group", { name: "Debug" });
  await expect(debug.getByText(message, { exact: true })).toBeVisible();
  await expect(debug).toHaveAccessibleDescription(message);
  await page.keyboard.press("Escape");
}

function cityJson(
  translate,
  { crs = 4979, scale = [0.00001, 0.00001, 1], roof = true } = {},
) {
  return JSON.stringify({
    type: "CityJSON",
    version: "2.0",
    extensions: {
      multiroofs: {
        url: "https://raw.githubusercontent.com/MultiRoofs/cityjson-extension/main/multiroofs.ext.json",
        version: "0.4.0",
      },
    },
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
            semantics: roof
              ? {
                  surfaces: [{ type: "RoofSurface" }],
                  values: [[null, null, null, null, null, 0]],
                }
              : undefined,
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
          const text = read.call(this);
          return new Promise((resolve) => {
            window.resumeCityJsonRead = () => {
              resolve(text);
              return text;
            };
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

async function resumeFileRead(page) {
  await page.waitForFunction(() => window.resumeCityJsonRead);
  await page.evaluate(async () => {
    const resume = window.resumeCityJsonRead;
    delete window.resumeCityJsonRead;
    await resume();
  });
}

async function dropModel(target, name, contents) {
  const page = target.page();
  const dialog = page.getByRole("dialog", { name: "Loading CityJSON" });
  const errors = page.locator('[data-slot="toast"][data-type="error"]');
  const existingErrors = await errors.count();
  await dropFile(target, name, contents, { hold: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription("Reading file…");
  const progress = dialog.getByRole("progressbar", {
    name: "CityJSON import progress",
  });
  await expect(progress).toHaveAttribute("data-indeterminate", "");
  await expect(progress).not.toHaveAttribute("aria-valuenow");
  await resumeFileRead(page);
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
  const basemapRequests = [];
  page.on("request", (request) => {
    if (request.url() === basemapUrl) basemapRequests.push(request.url());
    if (request.url().startsWith("https://terrain.reearth.land/")) {
      terrainRequests.push(request.url());
    }
  });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "MultiRoofs" });
  const canvas = page.getByLabel("MultiRoofs map");
  const navigation = page.getByRole("toolbar", { name: "Map navigation" });
  const browse = page.getByRole("button", { name: "Browse files" });
  await expect(trigger).toBeVisible();
  await expect(browse).toBeVisible();
  await expect(canvas).toBeHidden();
  await expect(navigation).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Map attribution" }),
  ).toBeHidden();
  const prompt = await page.locator(".file-status").boundingBox();
  const viewport = page.viewportSize();
  expect(prompt.x + prompt.width / 2).toBeCloseTo(viewport.width / 2, 0);
  expect(prompt.y + prompt.height / 2).toBeCloseTo(viewport.height / 2, 0);
  expect(basemapRequests).toEqual([]);
  expect(terrainRequests).toEqual([]);

  await dropModel(trigger, "first.city.json", cityJson([4.47, 51.917, 0]));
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

  await expect(canvas).toBeVisible();
  const mapSize = await canvas.boundingBox();
  expect(mapSize).toMatchObject({ x: 0, y: 0, ...page.viewportSize() });

  await expectRoofSummary(page, oneRoofStatus);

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
  await warning.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(warning).toBeHidden();
  await trigger.focus();
  await page.mouse.move(0, 0);
  await page.clock.fastForward(10_000);
  await expect(error).toBeHidden();
  await expect(page.getByRole("button", { name: "Browse files" })).toBeHidden();
  if (heightMode === "flat") expect(terrainRequests).toEqual([]);
});

test("rejects a CityJSON document that omits the CRS", async ({ page }) => {
  const document = JSON.parse(cityJson([4.47, 51.917, 0]));
  delete document.metadata.referenceSystem;

  await page.goto("/");
  const landing = page.getByRole("main");
  await dropFile(landing, "missing-crs.city.json", JSON.stringify(document));
  const error = page.locator('[data-slot="toast"][data-type="error"]');
  await expect(error).toContainText("Could not open missing-crs.city.json");
  await expect(error).toContainText("metadata.referenceSystem");
  await expect(
    page.getByRole("dialog", { name: "Loading CityJSON" }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Browse files" }),
  ).toBeVisible();
});

test("opens .city.jsonl sequences and applies the MultiRoofs contract", async ({
  page,
}) => {
  const { CityObjects, vertices, ...header } = JSON.parse(
    cityJson([4.47, 51.917, 0]),
  );
  Object.assign(CityObjects.building.geometry[0].semantics.surfaces[0], {
    "mr_roof-gradient": 0.4,
    "mr_roof-surface-area": 10,
  });
  const feature = {
    type: "CityJSONFeature",
    id: "part",
    CityObjects: {
      part: {
        type: "BuildingPart",
        parents: ["building"],
        geometry: CityObjects.building.geometry,
      },
    },
    vertices,
  };
  const secondFeature = {
    type: "CityJSONFeature",
    id: "other-building",
    CityObjects: { "other-building": CityObjects.building },
    vertices: vertices.map(([x, y, z]) => [x + 100, y, z]),
  };
  const parent = {
    type: "CityJSONFeature",
    id: "building",
    CityObjects: { building: { type: "Building", children: ["part"] } },
    vertices: [],
  };
  const sequence = (records) =>
    records.map((record) => JSON.stringify(record)).join("\r\n");
  const valid = sequence([header, feature, secondFeature, parent]);

  await page.goto("/");
  const landing = page.getByRole("main");
  for (const [filename, contents, message] of [
    ["sequence.city.json", valid, "Expected a CityJSON object"],
    [
      "missing-extension.city.jsonl",
      sequence([{ ...header, extensions: undefined }, feature, parent]),
      "must declare the multiroofs extension",
    ],
    [
      "wrong-version.city.jsonl",
      sequence([
        { ...header, extensions: { multiroofs: { version: "0.3.0" } } },
        feature,
        parent,
      ]),
      'version as "0.4.0"',
    ],
    [
      "missing-parent.city.jsonl",
      sequence([header, feature]),
      'BuildingPart "part" must reference a parent Building',
    ],
  ]) {
    await dropFile(landing, filename, contents);
    const error = page
      .locator('[data-slot="toast"][data-type="error"]')
      .first();
    await expect(error).toContainText(`Could not open ${filename}`);
    await expect(error).toContainText(message);
    await error.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(
      page.getByRole("button", { name: "Browse files" }),
    ).toBeVisible();
  }
  await dropModel(landing, "sequence.city.jsonl", `\r\n${valid}\r\n`);
  await expectRoofSummary(page, "2 roof surfaces found across 2 buildings");
});

test("rejects incompatible MultiRoofs replacements and retains the model", async ({
  page,
}) => {
  await page.goto("/");
  const landing = page.getByRole("main");
  const original = cityJson([4.47, 51.917, 0]);
  await dropModel(landing, "original.city.json", original);

  const canvas = page.getByLabel("MultiRoofs map");
  const cases = [
    [
      "missing-extension",
      "must declare the multiroofs extension",
      (document) => {
        delete document.extensions;
      },
    ],
    [
      "missing-version",
      'version as "0.4.0"',
      (document) => {
        delete document.extensions.multiroofs.version;
      },
    ],
    [
      "wrong-version",
      'version as "0.4.0"',
      (document) => {
        document.extensions.multiroofs.version = "0.3.0";
      },
    ],
    [
      "parentless",
      'BuildingPart "parentless" must reference a parent Building',
      (document) => {
        document.CityObjects.parentless = { type: "BuildingPart" };
      },
    ],
    [
      "dangling",
      'BuildingPart "dangling" must reference a parent Building',
      (document) => {
        document.CityObjects.dangling = {
          type: "BuildingPart",
          parents: ["missing"],
        };
      },
    ],
    [
      "non-building",
      'BuildingPart "non-building" must reference a parent Building',
      (document) => {
        document.CityObjects.road = { type: "Road" };
        document.CityObjects["non-building"] = {
          type: "BuildingPart",
          parents: ["road"],
        };
      },
    ],
  ];
  for (const [name, message, modify] of cases) {
    const replacement = JSON.parse(original);
    modify(replacement);
    const filename = `${name}.city.json`;
    await dropFile(canvas, filename, JSON.stringify(replacement));
    const error = page
      .locator('[data-slot="toast"][data-type="error"]')
      .first();
    await expect(error).toContainText(`Could not open ${filename}`);
    await expect(error).toContainText(message);
    await error.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(canvas).toBeVisible();
  }
  await expectRoofSummary(page, oneRoofStatus);
  await page.getByRole("button", { name: "MultiRoofs" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Zoom to model" }),
  ).toBeVisible();
});

test("reports a replacement without roofs and ignores an earlier pending import", async ({
  page,
}) => {
  await page.goto("/");
  const landing = page.getByRole("main");
  const document = JSON.parse(cityJson([4.47, 51.917, 0]));
  const { building } = document.CityObjects;
  building.children = ["part"];
  document.CityObjects.part = {
    type: "BuildingPart",
    parents: ["building"],
    geometry: building.geometry,
  };
  await dropModel(landing, "multipart.city.json", JSON.stringify(document));
  await expectRoofSummary(page, "2 roof surfaces found across 1 building");

  const canvas = page.getByLabel("MultiRoofs map");
  await dropFile(canvas, "pending.city.json", cityJson([4.48, 51.917, 0]), {
    hold: true,
  });
  const dialog = page.getByRole("dialog", { name: "Loading CityJSON" });
  await expect(dialog).toBeVisible();
  await page.waitForFunction(() => window.resumeCityJsonRead);

  await dropFile(
    canvas,
    "without-roofs.city.json",
    cityJson([4.49, 51.917, 0], { roof: false }),
  );
  await expect(dialog).toBeHidden();
  await expectRoofSummary(page, "No LoD2.2 roof surfaces found.");

  await resumeFileRead(page);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await expectRoofSummary(page, "No LoD2.2 roof surfaces found.");
  await expect(page.getByRole("button", { name: "Browse files" })).toBeHidden();
});

test("counts a part under its source parent even when the parent has no geometry or children list", async ({
  page,
}) => {
  await page.goto("/");
  const landing = page.getByRole("main");
  const document = JSON.parse(cityJson([4.47, 51.917, 0]));
  const { building } = document.CityObjects;
  document.CityObjects.part = {
    type: "BuildingPart",
    parents: ["building"],
    geometry: building.geometry,
  };
  delete building.geometry;
  await dropModel(landing, "part-only.city.json", JSON.stringify(document));
  await expectRoofSummary(page, oneRoofStatus);
});

test("navigates the map with the keyboard and draggable compass", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await dropModel(
    page.getByRole("main"),
    "navigation.city.json",
    cityJson([4.47, 51.917, 0]),
  );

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

test("switches basemaps and preserves the road label and shield setting", async ({
  page,
}) => {
  await page.setViewportSize({ width: 550, height: 480 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAgentTools(page);
  const { promise: styleReady, resolve: releaseStyle } =
    Promise.withResolvers();
  const sprite = "https://tiles.openfreemap.org/test-label-sprite";
  await page.route(`${sprite}.json`, (route) =>
    route.fulfill({
      json: {
        shield: { x: 0, y: 0, width: 16, height: 12, pixelRatio: 1 },
        marker: { x: 16, y: 0, width: 16, height: 12, pixelRatio: 1 },
      },
    }),
  );
  await page.route(`${sprite}.png`, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAACAAAAAMCAIAAACMdijuAAAAHUlEQVR4nGP4z8BAEiJR+X9SlY9aMGrBqAUj0gIAznd+kN0oPXEAAAAASUVORK5CYII=",
        "base64",
      ),
    }),
  );
  function labelStyle(background) {
    return {
      version: 8,
      sprite,
      sources: {
        basemap: {
          type: "geojson",
          data: {
            type: "Feature",
            geometry: { type: "Point", coordinates: [4.4704, 51.9173] },
            properties: { label: "Test label" },
          },
        },
      },
      layers: [
        {
          id: "background",
          type: "background",
          paint: { "background-color": background },
        },
        {
          id: "basemap-label",
          type: "symbol",
          source: "basemap",
          layout: {
            "icon-image": "shield",
            "icon-offset": [0, -72],
            "icon-allow-overlap": true,
            "text-field": ["get", "label"],
            "text-size": 24,
            "text-offset": [0, -3],
            "text-allow-overlap": true,
          },
          paint: { "text-color": "#ff00ff" },
        },
        {
          id: "basemap-marker",
          type: "symbol",
          source: "basemap",
          layout: {
            "icon-image": "marker",
            "icon-offset": [80, -72],
            "icon-allow-overlap": true,
          },
        },
      ],
    };
  }
  await page.route(basemapUrl, async (route) => {
    await styleReady;
    await route.fulfill({ json: labelStyle("#00ff00") });
  });
  let brightUnavailable = true;
  await page.route("https://tiles.openfreemap.org/styles/bright", (route) =>
    brightUnavailable
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: labelStyle("#ffff00") }),
  );
  await page.route("https://tiles.openfreemap.org/styles/liberty", (route) =>
    route.fulfill({ json: labelStyle("#00ffff") }),
  );
  await page.goto("/");
  await dropModel(
    page.getByRole("main"),
    "labels.city.json",
    cityJson([4.47, 51.917, 0]),
  );

  const picker = page.getByRole("button", { name: "Basemap style" });
  const styles = page.getByRole("menu", { name: "Basemap style" });
  const navigation = page.getByRole("toolbar", { name: "Map navigation" });
  const closedToolbar = await navigation.boundingBox();
  const toggle = styles.getByRole("menuitemcheckbox", {
    name: "Show map labels",
  });
  const compass = page.getByRole("button", { name: "Reset north and tilt" });
  await compass.focus();
  await page.keyboard.press("ArrowDown");
  await expect(picker).toBeFocused();
  await picker.press("Enter");
  await expect(styles).toBeVisible();
  await expect(navigation.getByRole("menu")).toHaveCount(0);
  expect(await navigation.boundingBox()).toEqual(closedToolbar);
  const mapStyles = styles.getByRole("group", { name: "Map style" });
  await expect(mapStyles.getByRole("menuitemradio")).toHaveCount(3);
  await expect(mapStyles.locator(".basemap-palette")).toHaveCount(3);
  await expect(styles.getByRole("separator")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("End");
  await expect(toggle).toBeFocused();
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  releaseStyle();

  async function basemapPixels() {
    const screenshot = await page.screenshot();
    return page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let background = 0;
      let bright = 0;
      let liberty = 0;
      let text = 0;
      let shield = 0;
      let marker = 0;
      for (let index = 0; index < data.length; index += 4) {
        const red = data[index];
        const green = data[index + 1];
        const blue = data[index + 2];
        if (red < 60 && green > 200 && blue < 60) background++;
        if (red > 200 && green > 200 && blue < 60) bright++;
        if (red < 60 && green > 200 && blue > 200) liberty++;
        if (red > 200 && green < 60 && blue > 200) text++;
        if (red > 200 && green < 60 && blue < 60) shield++;
        if (red < 60 && green < 60 && blue > 200) marker++;
      }
      return { background, bright, liberty, text, shield, marker };
    }, screenshot.toString("base64"));
  }

  await expect
    .poll(async () => (await basemapPixels()).marker)
    .toBeGreaterThan(20);
  expect(await basemapPixels()).toMatchObject({ text: 0, shield: 0 });

  const result = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [
        { ref: "Basemap style", action: "press", args: ["Show map labels"] },
      ],
    }),
  );
  expect(
    result.structuredContent?.ok ?? result.ok,
    JSON.stringify(result),
  ).toBe(true);
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await basemapPixels()).text)
    .toBeGreaterThan(20);
  expect((await basemapPixels()).shield).toBeGreaterThan(20);

  await picker.click();
  await toggle.click();
  await page.keyboard.press("Escape");
  await expect.poll(basemapPixels).toMatchObject({ text: 0, shield: 0 });
  const { background, marker } = await basemapPixels();
  expect(background).toBeGreaterThan(20);
  expect(marker).toBeGreaterThan(20);

  const positron = styles.getByRole("menuitemradio", { name: "Positron" });
  const bright = styles.getByRole("menuitemradio", { name: "Bright" });
  const liberty = styles.getByRole("menuitemradio", { name: "Liberty" });
  const camera = await compass.locator("g").getAttribute("transform");
  await picker.click();
  await expect(positron).toHaveAttribute("aria-checked", "true");
  await bright.click();
  const error = page.getByRole("listitem", {
    name: "Could not load the Bright basemap.",
  });
  await expect(error).toBeVisible();
  expect((await basemapPixels()).background).toBeGreaterThan(20);
  await error.getByRole("button", { name: "Dismiss notification" }).click();

  brightUnavailable = false;
  await picker.click();
  await expect(positron).toHaveAttribute("aria-checked", "true");
  await bright.click();
  await expect
    .poll(async () => (await basemapPixels()).bright)
    .toBeGreaterThan(20);
  expect(await basemapPixels()).toMatchObject({ text: 0, shield: 0 });

  await picker.click();
  await expect(bright).toHaveAttribute("aria-checked", "true");
  await liberty.click();
  await expect
    .poll(async () => (await basemapPixels()).liberty)
    .toBeGreaterThan(20);
  expect(await basemapPixels()).toMatchObject({ text: 0, shield: 0 });
  await expect(compass.locator("g")).toHaveAttribute("transform", camera);
  await picker.click();
  await expect(liberty).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await basemapPixels()).shield)
    .toBeGreaterThan(20);

  await picker.click();
  await positron.click();
  await expect
    .poll(async () => (await basemapPixels()).background)
    .toBeGreaterThan(20);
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

test("clears a stalled Dutch CityJSON import and lets the same file load on retry", async ({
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

  const document = cityJson([120000, 485000, 5], {
    crs: 7415,
    scale: [1, 1, 1],
  });
  const filename = "dutch.city.json";

  await page.goto("/");
  const target = page.getByRole("main");
  const errors = page.locator('[data-slot="toast"][data-type="error"]');
  const dialog = page.getByRole("dialog", { name: "Loading CityJSON" });

  const stalledRequests = [
    [
      horizontalGridUrl,
      "Loading datum grids…",
      "nl_nsgi_rdtrans2018 datum grid timed out",
    ],
  ];
  if (heightMode === "egm2008") {
    stalledRequests.push(
      [
        geoidTileJsonUrl,
        "Loading geoid data…",
        "EGM2008 geoid request timed out",
      ],
      [
        geoidSampleUrl,
        "Loading geoid data…",
        "EGM2008 geoid request timed out",
      ],
    );
  }
  for (const [index, [url, stage, message]] of stalledRequests.entries()) {
    stalledUrl = url;
    await Promise.all([
      page.waitForRequest(url),
      dropFile(target, filename, document),
    ]);
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription(stage);
    await expect(errors).toHaveCount(index + 1);
    await expect(errors.first()).toContainText(message);
    await expect(dialog).toBeHidden();
  }

  stalledUrl = undefined;
  await dropModel(target, filename, document);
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
  const target = page.getByRole("main");

  await dropModel(
    target,
    "ellipsoidal.city.json",
    cityJson([4.47, 51.917, 10]),
  );
  expect(geoidRequests).toEqual([]);
  expect(gridRequests).toEqual([]);

  await dropModel(
    target,
    "lambert-2008.city.json",
    cityJson([656961.738, 692379.444, 5.56], { crs: 8370, scale: [1, 1, 1] }),
  );
  expect(gridRequests).toEqual(expectedGrids);
  expect(geoidRequests).toEqual(expectedGeoid);

  await dropModel(
    target,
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
  const target = page.getByRole("main");

  const cities = [
    ["paris.city.json", 5698, [652469.023, 6862035.259, 30]],
    ["bonn.city.json", 5555, [365804.47, 5622348.105, 60]],
  ];
  for (const [name, crs, coordinates] of cities) {
    await dropModel(
      target,
      name,
      cityJson(coordinates, { crs, scale: [1, 1, 1] }),
    );
  }

  if (heightMode === "datum-grid") {
    expect(gridRequests).toEqual([frenchGrid, "de_bkg_GCG2011.tif"]);
    expect(geoidRequests).toEqual([]);

    await dropFile(
      target,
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
  const navigation = page.getByRole("toolbar", { name: "Map navigation" });
  await expect(navigation).toBeHidden();

  await expect(page.getByLabel("CityJSON file")).toHaveAttribute(
    "accept",
    ".city.json,.city.jsonl",
  );
  const trigger = page.getByRole("button", { name: "MultiRoofs" });
  const icon = await trigger.locator(".menu-icon").boundingBox();
  const wordmark = await trigger.getByText("MultiRoofs").boundingBox();
  expect(wordmark.y).toBeGreaterThan(icon.y + icon.height);
  expect(wordmark.x + wordmark.width / 2).toBeCloseTo(
    icon.x + icon.width / 2,
    0,
  );
  expect(wordmark.height).toBeGreaterThan(wordmark.width);

  const chooserPromise = page.waitForEvent("filechooser");
  await trigger.focus();
  await trigger.press("ArrowDown");
  await expect(page.getByRole("menu")).toHaveAttribute("data-side", "right");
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
  await expect(navigation).toBeVisible();

  await trigger.click();
  await expect(
    page.getByRole("group", { name: "Debug" }),
  ).toHaveAccessibleDescription(oneRoofStatus);
  await expect(
    page.getByRole("menuitem", { name: "Zoom to model" }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: "Remove model" }).click();
  await expect(
    page.getByText("Drop a CityJSON file", { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel("MultiRoofs map")).toHaveCount(0);
  await expect(navigation).toBeHidden();
  await expect(trigger).toBeFocused();
  await dropModel(
    page.getByRole("main"),
    "reopened.city.json",
    cityJson([4.49, 51.917, 0]),
  );
  await expect(navigation).toBeVisible();
});

test("the ui-sdk agent can operate the menu, map controls, and notifications", async ({
  page,
}) => {
  await page.setViewportSize({ width: 550, height: 660 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAgentTools(page);
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => window.appTools.size)).toBe(3);
  const landingSnapshot = await page.evaluate(() =>
    window.appTools.get("snapshot")({}),
  );
  const landingEntries = JSON.stringify(
    landingSnapshot.structuredContent ?? landingSnapshot,
  );
  expect(landingEntries).toContain("MultiRoofs");
  expect(landingEntries).toContain("Browse files");
  expect(landingEntries).toContain("Mechelen demo");
  expect(landingEntries).not.toContain("Map navigation");
  await dropModel(
    page.getByRole("main"),
    "agent.city.json",
    cityJson([4.47, 51.917, 0]),
  );
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0);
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
    "Zoom in",
    "Zoom out",
    "Reset north and tilt",
    "Basemap style",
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

async function registerAgentTools(page) {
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
}

test("explains single-capacity assessments after import", async ({ page }) => {
  await page.setViewportSize({ width: 550, height: 660 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAgentTools(page);
  await page.goto("/");
  await page.waitForFunction(() => window.appTools.has("snapshot"));
  const document = JSON.parse(cityJson([4.47, 51.917, 0]));
  const { building } = document.CityObjects;
  building.attributes = { ...building.attributes, "+building-monument": true };
  document.CityObjects.east = {
    type: "BuildingPart",
    parents: ["building"],
    geometry: structuredClone(building.geometry),
  };
  Object.assign(document.CityObjects.east.geometry[0].semantics.surfaces[0], {
    "mr_roof-gradient": 0.4,
    "mr_roof-surface-area": 10,
    "mr_roof-compactness": 0.5,
  });
  document.CityObjects.empty = {
    type: "Building",
    geometry: JSON.parse(cityJson([0, 0, 0], { roof: false })).CityObjects
      .building.geometry,
  };
  await dropModel(
    page.getByRole("main"),
    "assessment.city.json",
    JSON.stringify(document),
  );
  async function act(ref, action, args) {
    const result = await page.evaluate(
      (step) => window.appTools.get("act")({ steps: [step] }),
      { ref, action, args },
    );
    const outcome = result.structuredContent ?? result;
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  }

  const trigger = page.getByRole("button", { name: "MultiRoofs" });
  const dialog = page.getByRole("dialog", { name: "Roof assessment" });
  await act("Color by attribute", "press");
  await act("Coloring options", "setValue", ["Utilities"]);
  const capacityLegend = page.locator(".continuous-legend");
  await expect(capacityLegend.getByTitle("0.95833–1 (1)")).toBeAttached();
  await expect(
    page.getByRole("button", { name: "Roof assessment" }),
  ).toHaveCount(0);
  await trigger.click();
  const debugGroup = page.getByRole("group", { name: "Debug" });
  await expect(debugGroup).toHaveAccessibleDescription(
    "2 roof surfaces found across 1 building",
  );
  await debugGroup.getByRole("menuitem", { name: "Roof assessment" }).click();
  await expect(dialog).toBeVisible();
  const snapshot = await page.evaluate(() =>
    window.appTools.get("snapshot")({}),
  );
  const entries = snapshot.structuredContent ?? snapshot;
  for (const label of ["Building", "Roof surface", "Rooftop function"]) {
    expect(entries.find((entry) => entry.label === label)?.actions).toContain(
      "setValue",
    );
  }
  expect(
    entries.find((entry) => entry.label === "Roof assessment")?.buttons,
  ).toContain("Close");
  const calculateCombinations = dialog.getByRole("button", {
    name: "Calculate combinations",
  });
  const combinationResults = dialog.getByRole("button", {
    name: "Combination results",
  });
  await expect(calculateCombinations).toBeEnabled();
  await expect(combinationResults).toHaveCount(0);
  const utilitiesSummary = dialog
    .getByRole("table")
    .filter({
      has: page.getByRole("columnheader", { name: "Surface counts by status" }),
    })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "Utilities" }) });
  await expect(utilitiesSummary).toContainText("1 Feasible · 1 Unscored");
  await expect(
    dialog.getByText("The building’s load-bearing capacity is unknown."),
  ).toBeVisible();
  const utilitySlopeWarning = dialog
    .getByRole("listitem")
    .filter({ hasText: /Utilities.*The Roof slope rule needs/ });
  await expect(utilitySlopeWarning).toBeVisible();

  await act("Building", "setValue", ["Building empty"]);
  await expect(dialog.getByText("No LoD2.2 roof surfaces.")).toBeVisible();
  await expect(
    dialog.getByRole("combobox", { name: "Roof surface" }),
  ).toHaveCount(0);
  await act("Building", "setValue", ["Building building"]);

  const surfacePicker = dialog.getByRole("combobox", { name: "Roof surface" });
  await act("Roof surface", "setValue", ["east · Geometry 0 · Surface 0"]);
  await expect(surfacePicker).toContainText("east");
  const utilities = dialog
    .getByRole("row")
    .filter({ hasText: /Utilities.*certainty/ });
  await expect(utilities).toContainText("Feasible · 100%");
  await expect(utilities).toContainText("mr_roof-gradient 0.4 degrees");
  await expect(utilities).toContainText("3 points");
  await expect(utilitySlopeWarning).toHaveCount(0);
  const water = dialog.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "Water", exact: true }),
    hasText: /certainty/,
  });
  await expect(water).toContainText("Weak · 19%");
  await expect(water).toContainText("Building heritage status · true → 20%");
  await expect(
    dialog.getByRole("listitem").filter({
      hasText: /Water.*Heat island effect.*temperature difference/,
    }),
  ).toBeVisible();

  await act("Roof assessment", "press", ["Calculate combinations"]);
  await expect(
    dialog.getByText("Combinations calculated for 2 roof surfaces."),
  ).toBeVisible();
  await expect(calculateCombinations).toBeDisabled();
  await combinationResults.click();
  const combinations = dialog.getByRole("table", {
    name: "Roof combination results",
  });
  await expect(combinations.getByRole("rowheader")).toHaveCount(127);
  await expect(combinations.getByRole("row", { name: /^C004/ })).toContainText(
    "Unverified · 19%",
  );
  await combinationResults.click();

  await act("Rooftop function", "setValue", ["Energy"]);
  const irradiance = dialog.getByRole("group", {
    name: "Solar irradiance (kWh/m²)",
  });
  await expect(irradiance).toBeVisible();
  await act("Rooftop function", "setValue", ["Utilities"]);
  await expect(irradiance).toHaveCount(0);
  const parameters = dialog.getByRole("group", {
    name: "Roof slope (degrees)",
  });
  const utilityControls = await page.evaluate(() =>
    window.appTools.get("snapshot")({}),
  );
  const utilityEntries = utilityControls.structuredContent ?? utilityControls;
  for (const [label, value] of [
    ["Lower cutoff", "0"],
    ["Lower bound", "0"],
    ["Upper bound", "60"],
    ["Upper cutoff", "65"],
  ]) {
    const name = `Roof slope ${label}`;
    await expect(parameters.getByRole("textbox", { name })).toHaveValue(value);
    expect(
      utilityEntries.find((entry) => entry.label === name)?.actions,
    ).toContain("setValue");
  }

  await act("Roof slope Lower bound", "setValue", [2]);
  const cutoff = parameters.getByRole("textbox", {
    name: "Roof slope Upper cutoff",
  });
  await cutoff.fill("64");
  await cutoff.press("Tab");
  await act("Apply parameters", "press");
  await expect(utilities).toContainText("Weak · 20%");
  await expect(utilities).toContainText("Cutoffs 0–64");
  await expect(utilitiesSummary).toContainText("1 Weak · 1 Unscored");
  await expect(capacityLegend.getByTitle("0.16667–0.20833 (1)")).toBeAttached();
  await expect(calculateCombinations).toBeEnabled();
  await expect(combinationResults).toHaveCount(0);

  await act("Roof slope Upper bound", "setValue", [1]);
  await act("Apply parameters", "press");
  await expect(
    dialog.getByText(/Enter four numbers in ascending order/),
  ).toBeVisible();
  await expect(utilities).toContainText("Weak · 20%");

  await act("Restore defaults", "press");
  await expect(utilities).toContainText("Feasible · 100%");
  await expect(capacityLegend.getByTitle("0.95833–1 (1)")).toBeAttached();
  await act("Roof assessment", "press", ["Close"]);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("uses fixed palettes for rooftop functions", async ({ page }) => {
  await page.goto("/");
  const source = JSON.parse(cityJson([4.47, 51.917, 0]));
  const { building } = source.CityObjects;
  building.geometry[0].semantics.surfaces[0]["mr_roof-gradient"] = 20;
  await dropModel(
    page.getByRole("main"),
    "palettes.city.json",
    JSON.stringify(source),
  );

  const field = page.getByRole("button", { name: "Color by attribute" });
  const tree = page.getByRole("tree", { name: "Coloring options" });
  const ramp = page
    .getByRole("figure", { name: "Value distribution" })
    .locator(".color-ramp");
  const toolbar = page.getByRole("toolbar", { name: "Colormap controls" });
  async function selectFunction(name) {
    await field.press("Enter");
    await tree.getByRole("treeitem", { name, exact: true }).click();
  }

  const functions = [
    ["Nature · extensive", "rgb(247, 252, 245)", "rgb(130, 199, 53)"],
    ["Nature · semi-intensive", "rgb(247, 252, 245)", "rgb(34, 148, 71)"],
    ["Nature · intensive", "rgb(247, 252, 245)", "rgb(0, 86, 51)"],
    ["Energy", "rgb(255, 255, 229)", "rgb(254, 196, 79)"],
    ["Social", "rgb(255, 245, 240)", "rgb(206, 24, 82)"],
    ["Mobility", "rgb(255, 245, 235)", "rgb(244, 124, 19)"],
    ["Densification", "rgb(252, 251, 253)", "rgb(139, 48, 232)"],
    ["Utilities", "rgb(255, 255, 255)", "rgb(133, 137, 143)"],
    ["Water", "rgb(247, 251, 255)", "rgb(0, 123, 215)"],
  ];
  for (const [name, rampColor] of functions) {
    await selectFunction(name);
    await expect
      .poll(() =>
        ramp.evaluate((element) => getComputedStyle(element).backgroundImage),
      )
      .toContain(`${rampColor} 0%`);
    await expect(toolbar).toHaveCount(0);
  }

  await field.press("Enter");
  await expect(tree.locator(".legend-swatch")).toHaveCount(9);
  for (const [name, , accent] of functions) {
    await expect(
      tree
        .getByRole("treeitem", { name, exact: true })
        .locator(".legend-swatch"),
    ).toHaveCSS("background-color", accent);
  }
  const search = page.getByRole("textbox", { name: "Search attributes" });
  await search.fill("energy");
  await expect(
    tree
      .getByRole("treeitem", { name: "Energy", exact: true })
      .locator(".legend-swatch"),
  ).toHaveCSS("background-color", "rgb(254, 196, 79)");
  await search.press("Escape");
});

test("selects rooftop capacity bands and filters colors by load-bearing capacity", async ({
  page,
}) => {
  const viewport = { width: 1100, height: 650 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAgentTools(page);
  await page.goto("/");
  const source = JSON.parse(cityJson([4.47, 51.917, 0]));
  const { building } = source.CityObjects;
  const observations = [
    { "mr_roof-gradient": 66, "mr_roof-compactness": 1 },
    { "mr_roof-gradient": 30 },
    {},
    { "mr_roof-gradient": 63, "mr_roof-compactness": 1 },
    { "mr_roof-gradient": 62.5, "mr_roof-compactness": 1 },
  ];
  const loadBearingLimits = [4, undefined, 2, 2, 4];
  const vertices = source.vertices;
  source.vertices = [];
  source.CityObjects = Object.fromEntries(
    observations.map((attributes, index) => {
      const object = structuredClone(building);
      object.attributes = {
        "+building-load-bearing-capacity": loadBearingLimits[index],
      };
      const geometry = object.geometry[0];
      geometry.boundaries = geometry.boundaries.map((shell) =>
        shell.map((face) =>
          face.map((ring) =>
            ring.map((vertex) => vertex + vertices.length * index),
          ),
        ),
      );
      Object.assign(geometry.semantics.surfaces[0], attributes);
      source.vertices.push(
        ...vertices.map(([x, y, z]) => [x + 200 * index, y, z]),
      );
      return [`building-${index}`, object];
    }),
  );
  await dropModel(
    page.getByRole("main"),
    "status.city.json",
    JSON.stringify(source),
  );

  await page.getByRole("button", { name: "Color by attribute" }).click();
  await page.getByRole("treeitem", { name: "Utilities" }).click();
  const legend = page.getByRole("figure", { name: "Value distribution" });
  const weak = legend.getByRole("button", { name: "Weak" });
  const feasible = legend.getByRole("button", { name: "Feasible" });
  const loadBearing = page.getByRole("switch", {
    name: "Load-bearing check",
  });
  await expect(legend.locator(".roof-capacity-ticks > span")).toHaveText([
    "0",
    "0.5",
    "1",
  ]);
  await expect(legend).not.toContainText("Excluded");
  await expect(weak).toHaveAttribute("aria-pressed", "false");
  await expect(feasible).toHaveAttribute("aria-pressed", "false");
  await expect(loadBearing).not.toBeChecked();

  const capture = async () =>
    (
      await page.screenshot({
        clip: { x: 0, y: 120, width: viewport.width, height: 255 },
      })
    ).toString("base64");
  const allColors = await capture();
  async function changedRoofs() {
    return page.evaluate(
      async ([before, after]) => {
        async function pixels(png) {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height);
        }
        const [reference, current] = await Promise.all([
          pixels(before),
          pixels(after),
        ]);
        const differences = [0, 0, 0, 0, 0];
        for (let offset = 0; offset < reference.data.length; offset += 4) {
          const delta = Math.abs(reference.data[offset] - current.data[offset]);
          if (delta <= 3) continue;
          const x = (offset / 4) % reference.width;
          differences[Math.floor((x * differences.length) / reference.width)] +=
            1;
        }
        return differences.map((count) => count > 20);
      },
      [allColors, await capture()],
    );
  }

  const result = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [{ ref: "Weak", action: "toggle" }],
    }),
  );
  expect(
    result.structuredContent?.ok ?? result.ok,
    JSON.stringify(result),
  ).toBe(true);
  await expect(weak).toHaveAttribute("aria-pressed", "true");
  await expect(legend.locator(".colormap-band")).toBeVisible();
  await expect.poll(changedRoofs).toEqual([true, true, false, false, true]);

  await feasible.click();
  await expect(feasible).toHaveAttribute("aria-pressed", "true");
  await expect(feasible).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect.poll(changedRoofs).toEqual([true, false, false, true, false]);
  await feasible.click();
  await expect(legend.locator(".colormap-band")).toHaveCount(0);
  await expect.poll(changedRoofs).toEqual([false, false, false, false, false]);

  await loadBearing.press("Space");
  await expect(loadBearing).toBeChecked();
  await expect.poll(changedRoofs).toEqual([false, true, false, true, false]);
  await expect(legend.getByTitle("0.95833–1 (1)")).toBeAttached();

  const field = page.getByRole("button", { name: "Color by attribute" });
  await field.click();
  await page.getByRole("treeitem", { name: "Mobility" }).click();
  await expect(loadBearing).toBeChecked();
  await expect.poll(changedRoofs).toEqual([true, true, false, true, true]);
  await field.click();
  await page.getByRole("treeitem", { name: "Utilities" }).click();
  await loadBearing.press("Space");
  await expect.poll(changedRoofs).toEqual([false, false, false, false, false]);
});

test("colors object and semantic surface fields and resets on replacement", async ({
  page,
}) => {
  await registerAgentTools(page);
  await page.goto("/");
  const source = JSON.parse(cityJson([4.47, 51.917, 0]));
  const building = source.CityObjects.building;
  building.attributes = {
    pitch: 1234.5,
    ...Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [`test field ${index}`, index]),
    ),
  };
  building.geometry[0].semantics = {
    surfaces: [
      { type: "GroundSurface" },
      { type: "WallSurface", pitch: 0 },
      { type: "RoofSurface", pitch: 30, "mr_roof-gradient": 62 },
      { type: "WallSurface", pitch: 10, wallHeight: 35 },
    ],
    values: [[0, 1, 1, null, 3, 2]],
  };
  const map = page.getByLabel("MultiRoofs map");
  await dropModel(
    page.getByRole("main"),
    "attributes.city.json",
    JSON.stringify(source),
  );
  const field = page.getByRole("button", { name: "Color by attribute" });
  const toolbar = page.getByRole("toolbar", { name: "Colormap controls" });
  const palette = toolbar.getByRole("combobox", { name: "Color palette" });
  await expect(field).toHaveText("Choose a rooftop function");
  await expect(toolbar).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Map attribution" }),
  ).toBeVisible();
  const viewport = page.viewportSize();
  const roof = {
    x: Math.floor(viewport.width / 2) - 8,
    y: Math.floor(viewport.height / 4),
    width: 16,
    height: 16,
  };
  const renderedRoof = () => page.screenshot({ clip: roof });
  const defaultRoof = await renderedRoof();
  await field.press("Enter");
  const attributeMenu = page.locator(".attribute-menu");
  const search = page.getByRole("textbox", { name: "Search attributes" });
  const tree = attributeMenu.getByRole("tree", { name: "Coloring options" });
  const objectAttributes = tree.getByRole("treeitem", {
    name: "Object attributes",
  });
  const surfaceAttributes = tree.getByRole("treeitem", {
    name: "Surface attributes",
  });
  const functions = tree.getByRole("treeitem", {
    name: "Rooftop function capacities",
  });
  const legend = page.getByRole("figure", { name: "Value distribution" });
  await expect(attributeMenu).toHaveAttribute("data-side", "right");
  await expect(search).toBeFocused();
  await expect(objectAttributes).toHaveAttribute("aria-expanded", "false");
  await expect(surfaceAttributes).toHaveAttribute("aria-expanded", "false");
  await expect(functions).toHaveAttribute("aria-expanded", "true");
  await expect(functions.getByRole("treeitem")).toHaveCount(9);
  await expect(
    tree.getByRole("treeitem", { name: "pitch (surface)" }),
  ).toBeHidden();
  await expect(
    tree.getByRole("treeitem", { name: "Original colors" }),
  ).toHaveCount(0);
  const popup = await attributeMenu.boundingBox();
  const trigger = await field.boundingBox();
  expect(popup.x).toBeGreaterThan(trigger.x + trigger.width);
  const searchBox = await search.boundingBox();
  expect(searchBox.y).toBeGreaterThan(popup.y + popup.height / 2);
  await expect(
    tree.getByRole("treeitem", { name: "Energy", exact: true }),
  ).toBeVisible();
  await tree.getByRole("treeitem", { name: "Utilities" }).click();
  await expect(field).toHaveText("Utilities capacity");
  await expect(legend.getByTitle("0.58333–0.625 (1)")).toBeAttached();
  await expect(legend.locator(".missing-values")).toHaveCount(0);
  await expect
    .poll(async () => (await renderedRoof()).equals(defaultRoof))
    .toBe(false);

  await field.press("Enter");
  await objectAttributes.press("ArrowRight");
  await expect(objectAttributes).toHaveAttribute("aria-expanded", "true");
  await expect
    .poll(async () => (await attributeMenu.boundingBox()).height)
    .toBeGreaterThan(page.viewportSize().height * 0.8);
  await objectAttributes.press("ArrowLeft");
  await expect(objectAttributes).toHaveAttribute("aria-expanded", "false");
  await search.focus();
  await page.keyboard.type("FIELD 19");
  await expect(search).toHaveValue("FIELD 19");
  await expect(tree.getByRole("treeitem")).toHaveText(["test field 19"]);
  await expect(attributeMenu.getByText("Surface attributes")).toBeHidden();
  await page.keyboard.type("zz");
  await expect(
    attributeMenu.getByText("No matching attributes."),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await field.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await page.keyboard.type("pitch (surface)");
  await expect(tree.getByRole("treeitem")).toHaveText(["pitch (surface)"]);
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveText("pitch (surface)");
  await expect(
    page.getByRole("switch", { name: "Load-bearing check" }),
  ).toHaveCount(0);
  await expect(legend).toContainText("1 missing");
  const missingSwatch = legend.locator(".missing-values .legend-swatch");
  await expect(missingSwatch).toHaveCSS(
    "background-color",
    "rgb(242, 242, 242)",
  );
  const hoverMarker = legend.locator(".colormap-hover");
  const ramp = legend.locator(".color-ramp");
  const rampBackgroundImage = () =>
    ramp.evaluate((element) => getComputedStyle(element).backgroundImage);
  await expect(hoverMarker).toBeHidden();
  const chart = await legend.locator(".continuous-chart").boundingBox();
  await page.mouse.move(chart.x + chart.width - 1, chart.y + 4);
  await expect(hoverMarker).toBeVisible();
  expect(
    await hoverMarker.evaluate((element) => element.offsetLeft),
  ).toBeCloseTo(chart.width - 1, 0);
  await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height - 2);
  expect(
    await hoverMarker.evaluate((element) => element.offsetLeft),
  ).toBeCloseTo(chart.width / 2, 0);
  await page.mouse.move(chart.x + chart.width / 2, chart.y - 10);
  await expect(hoverMarker).toBeHidden();
  const fullRampBackground = await rampBackgroundImage();
  const originalRoof = await renderedRoof();
  expect(originalRoof.equals(defaultRoof)).toBe(false);
  await palette.click();
  await page.getByRole("option", { name: "Coolwarm", exact: true }).click();
  await page.mouse.move(chart.x + chart.width / 2, chart.y + 4);
  await expect(ramp).toHaveCSS("background-image", /rgb\(242, 242, 242\)/);
  await expect(missingSwatch).toHaveCSS(
    "background-color",
    "rgb(242, 242, 242)",
  );
  await page.mouse.move(chart.x + chart.width / 2, chart.y - 10);
  await palette.click();
  await page.getByRole("option", { name: "Viridis", exact: true }).click();
  await expect
    .poll(async () => (await renderedRoof()).equals(originalRoof))
    .toBe(true);
  const band = legend.locator(".colormap-band");
  const bandLabels = legend.locator(".colormap-band-label");

  await page.mouse.move(chart.x + chart.width / 2, chart.y + 4);
  await expect(bandLabels).toHaveText("15");
  await page.mouse.down();
  await page.mouse.move(chart.x + chart.width + 2, chart.y + 4, { steps: 4 });
  await expect(band).toBeVisible();
  await expect(bandLabels).toHaveText(["15", "30"]);
  await page.mouse.up();
  await page.mouse.move(chart.x + chart.width / 2, chart.y - 10);
  await expect(band).toBeVisible();
  await expect(ramp).toHaveCSS("background-image", /rgb\(242, 242, 242\)/);
  await expect
    .poll(async () => (await renderedRoof()).equals(originalRoof))
    .toBe(true);

  await page.mouse.click(chart.x + chart.width / 2, chart.y + 4);
  await expect(band).toBeHidden();
  await expect(bandLabels).toHaveCount(0);
  await expect.poll(rampBackgroundImage).toBe(fullRampBackground);
  await expect
    .poll(async () => (await renderedRoof()).equals(originalRoof))
    .toBe(true);

  await page.mouse.move(chart.x + chart.width / 2, chart.y + 4);
  await page.mouse.down();
  await page.mouse.move(chart.x + chart.width * 0.75, chart.y + 4, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(bandLabels).toHaveText("15 – 22.5");
  await expect
    .poll(async () => (await renderedRoof()).equals(originalRoof))
    .toBe(false);
  await page.mouse.move(chart.x + chart.width * 0.75, chart.y + 4);
  await page.mouse.down();
  await page.mouse.move(chart.x + chart.width / 4, chart.y + 4, { steps: 4 });
  await expect(bandLabels).toHaveText(["7.5", "22.5"]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(bandLabels).toHaveText("15 – 22.5");

  const widget = page.getByRole("region", { name: "Attribute coloring" });
  const fieldBox = await field.boundingBox();
  const toolbarBox = await toolbar.boundingBox();
  expect(fieldBox.y).toBeGreaterThan(toolbarBox.y);
  const canvas = await map.boundingBox();
  const panel = await widget.boundingBox();
  expect(panel.x - canvas.x).toBeLessThan(30);
  expect(canvas.y + canvas.height - panel.y - panel.height).toBeLessThan(30);
  const maxLabel = legend.getByTitle("Mapped maximum");
  await expect(maxLabel).toHaveText("30");
  const min = legend.getByRole("slider", { name: "Mapped minimum" });
  const max = legend.getByRole("slider", { name: "Mapped maximum" });
  await min.press("ArrowRight");
  await expect(legend.getByTitle("Mapped minimum")).toHaveText("0.03");
  const handle = await legend
    .locator('[data-slot="slider-thumb"][data-index="1"]')
    .boundingBox();
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handle.x - 55, handle.y + handle.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(maxLabel).not.toHaveText("30");
  await expect(max).toHaveAttribute("aria-orientation", "horizontal");

  const rampBox = await ramp.boundingBox();
  expect(rampBox.width).toBeGreaterThan(rampBox.height);
  const forward = await rampBackgroundImage();
  const preview = palette.locator(".palette-sample");
  const forwardPreview = await preview.evaluate(
    (element) => element.style.background,
  );
  await expect(palette).toHaveText("Viridis");
  const reverse = toolbar.getByRole("button", { name: "Reverse colormap" });
  await reverse.press("Space");
  await expect(reverse).toHaveAttribute("aria-pressed", "true");
  await expect.poll(rampBackgroundImage).not.toBe(forward);
  await expect
    .poll(() => preview.evaluate((element) => element.style.background))
    .not.toBe(forwardPreview);
  await reverse.press("ArrowLeft");
  await expect(palette).toBeFocused();
  await palette.press("ArrowRight");
  await expect(reverse).toBeFocused();
  const randomize = toolbar.getByRole("button", {
    name: "Randomize category colors",
  });
  await expect(randomize).toBeHidden();
  const result = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [{ ref: "Color palette", action: "setValue", args: ["Plasma"] }],
    }),
  );
  expect(
    result.structuredContent?.ok ?? result.ok,
    JSON.stringify(result),
  ).toBe(true);
  await expect(palette).toHaveText("Plasma");
  await expect(bandLabels).toHaveText("15 – 22.5");
  await expect(palette).toHaveAttribute("aria-expanded", "false");

  await palette.press("Enter");
  const paletteMenu = page.locator(".colormap-menu");
  await expect(
    paletteMenu.getByRole("option", { name: "Yellows", exact: true }),
  ).toHaveCount(0);
  const sequential = paletteMenu.getByRole("group", { name: "Sequential 1" });
  await expect(sequential.getByRole("option")).toHaveText([
    "Greys",
    "Purples",
    "Blues",
    "Greens",
    "Oranges",
    "Reds",
    "YlOrBr",
    "YlOrRd",
    "OrRd",
    "PuRd",
    "RdPu",
    "BuPu",
    "GnBu",
    "PuBu",
    "YlGnBu",
    "PuBuGn",
    "BuGn",
    "YlGn",
  ]);
  await sequential.getByRole("option", { name: "YlGn", exact: true }).click();
  await expect(palette).toBeFocused();
  await expect(palette).toHaveText("YlGn");

  await field.click();
  await surfaceAttributes.click();
  await tree.getByRole("treeitem", { name: "type", exact: true }).click();
  const categories = page.getByRole("figure", { name: "Category colors" });
  const wall = categories
    .getByRole("listitem")
    .filter({ hasText: "WallSurface" });
  const ground = categories
    .getByRole("listitem")
    .filter({ hasText: "GroundSurface" });
  await expect(wall.locator(".category-count")).toHaveText("2");
  await expect(ground.locator(".category-count")).toHaveText("1");
  await expect(wall.locator(".count-track > span")).toHaveAttribute(
    "style",
    "width: 100%;",
  );
  await expect(ground.locator(".count-track > span")).toHaveAttribute(
    "style",
    "width: 50%;",
  );
  await expect(palette).toHaveText("Tableau10");
  const groundSwatch = ground.locator(".legend-swatch");
  const wallSwatch = wall.locator(".legend-swatch");
  const wallColor = await wallSwatch.evaluate(
    (element) => element.style.backgroundColor,
  );
  await reverse.click();
  await expect(groundSwatch).toHaveCSS("background-color", wallColor);
  await expect(randomize).toBeHidden();

  await palette.click();
  await page.getByRole("option", { name: "Random", exact: true }).click();
  await expect(randomize).toBeVisible();
  await expect(reverse).toHaveCount(0);
  await expect(palette).toHaveText("Random");
  await palette.press("ArrowRight");
  await expect(randomize).toBeFocused();
  await randomize.press("ArrowLeft");
  await expect(palette).toBeFocused();
  const edit = categories.getByRole("button", {
    name: "Color for GroundSurface",
  });
  await edit.press("Enter");
  const hex = page.getByRole("textbox", { name: "Hex color" });
  await hex.fill("#123456");
  await hex.press("Enter");
  await expect(groundSwatch).toHaveCSS("background-color", "rgb(18, 52, 86)");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(edit).toBeFocused();
  const editedPreview = await preview.evaluate(
    (element) => element.style.background,
  );
  await randomize.click();
  await expect
    .poll(() => preview.evaluate((element) => element.style.background))
    .not.toBe(editedPreview);
  await expect(groundSwatch).not.toHaveCSS(
    "background-color",
    "rgb(18, 52, 86)",
  );

  await field.click();
  await tree.getByRole("treeitem", { name: "pitch (surface)" }).click();
  await expect(legend.getByTitle("Mapped minimum")).toHaveText("0.03");
  await expect(bandLabels).toHaveText("15 – 22.5");
  await legend.getByRole("button", { name: "Clear color band" }).press("Enter");
  await expect(bandLabels).toHaveCount(0);
  await expect(randomize).toBeHidden();
  await expect(reverse).toBeVisible();
  const clear = widget.getByRole("button", { name: "Clear colormap" });
  const clearBox = await clear.boundingBox();
  expect(clearBox.x).toBeLessThan(fieldBox.x);
  const cleared = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [{ ref: "Clear colormap", action: "press" }],
    }),
  );
  expect(
    cleared.structuredContent?.ok ?? cleared.ok,
    JSON.stringify(cleared),
  ).toBe(true);
  await expect(clear).toBeDisabled();
  await expect(toolbar).toBeHidden();
  await expect(legend).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toHaveText("Choose a rooftop function");
  await expect
    .poll(async () => (await renderedRoof()).equals(defaultRoof))
    .toBe(true);
  await field.press("Enter");
  await tree.getByRole("treeitem", { name: "wallHeight", exact: true }).click();
  await expect(legend).toContainText("missing");
  await expect
    .poll(async () => (await renderedRoof()).equals(defaultRoof))
    .toBe(false);
  await field.press("Enter");
  await objectAttributes.click();
  await tree.getByRole("treeitem", { name: "pitch (object)" }).click();
  await expect(maxLabel).toHaveText("1234.5");
  await expect(
    legend.getByTitle("1234.5–1234.5 (1)", { exact: true }),
  ).toHaveCount(1);
  await expect(clear).toBeEnabled();
  await expect(toolbar).toBeVisible();
  await page.setViewportSize({ width: 320, height: 660 });
  await field.press("Enter");
  await expect(attributeMenu).toHaveAttribute("data-side", "top");
  await expect(search).toBeFocused();
  await expect(
    tree.getByRole("treeitem", { name: "pitch (surface)" }),
  ).toBeAttached();
  const compactPopup = await attributeMenu.boundingBox();
  expect(compactPopup.width).toBeGreaterThan(240);
  await page.keyboard.press("Escape");
  await palette.click();
  await paletteMenu.getByRole("option", { name: "Blues", exact: true }).click();
  await expect(palette).toHaveText("Blues");
  await dropModel(map, "replacement.city.json", JSON.stringify(source));
  await expect(field).toHaveText("Choose a rooftop function");
  await expect(toolbar).toBeHidden();
  await dropModel(
    map,
    "plain.city.json",
    cityJson([4.47, 51.917, 0], { roof: false }),
  );
  await expect(field).toBeHidden();
});

test("downloads and opens the Mechelen demo dataset from the landing page", async ({
  page,
}) => {
  await registerAgentTools(page);
  let failDownload = true;
  await page.route(demoDatasetUrl, (route) => {
    if (failDownload) return route.fulfill({ status: 503 });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: cityJson([4.47, 51.917, 0]),
    });
  });

  await page.goto("/");
  const demoButton = page.getByRole("button", { name: "Mechelen demo" });
  await expect(demoButton).toBeVisible();

  await demoButton.click();
  const error = page.locator('[data-slot="toast"][data-type="error"]');
  await expect(error).toContainText("Could not open Mechelen demo");
  await expect(error).toContainText("Could not fetch Mechelen demo.");
  await error.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(error).toBeHidden();
  await expect(demoButton).toBeVisible();

  failDownload = false;
  const result = await page.evaluate(() =>
    window.appTools.get("act")({
      steps: [{ ref: "Mechelen demo", action: "press" }],
    }),
  );
  expect(
    result.structuredContent?.ok ?? result.ok,
    JSON.stringify(result),
  ).toBe(true);

  await expect(demoButton).toBeHidden();
  await expect(page.getByLabel("MultiRoofs map")).toBeVisible();
  await expectRoofSummary(page, oneRoofStatus);
});
