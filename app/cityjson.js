import proj4 from "proj4";
import {
  loadCityJsonFromFile,
  loadCityJsonFromUrl,
} from "vimoc/cityjson-core/io";
import { getDatasetCrs, reprojectDataset } from "vimoc/cityjson-core/reproject";
import { sampleGeoidOffset } from "./geoid";
import { projectionRequestTimeout, terrain } from "./map-config";

const wgs84 = "EPSG:4326";
const geographicSystems = new Set([
  wgs84,
  "EPSG:4979",
  "EPSG:4258",
  "EPSG:4937",
  "OGC:CRS84",
]);

const dutchRd =
  "+proj=sterea +lat_0=52.15616055555555 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel +units=m";
const belgianLambert72 =
  "+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +units=m";
const belgianLambert2008 =
  "+proj=lcc +lat_0=50.797815 +lon_0=4.35921583333333 +lat_1=49.8333333333333 +lat_2=51.1666666666667 +x_0=649328 +y_0=665262 +ellps=GRS80 +units=m";
const frenchLambert93 =
  "+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m";
const etrs89Utm32 = "+proj=utm +zone=32 +ellps=GRS80 +units=m";
const dutchHorizontalGrid = "nl_nsgi_rdtrans2018";
const ostendHeightGrid = "be_ign_hBG18";
const dhhn92HeightGrid = "de_bkg_GCG2011";

const nationalSystems = new Map([
  ["EPSG:28992", { projection: dutchRd, horizontalGrid: dutchHorizontalGrid }],
  [
    "EPSG:7415",
    {
      projection: dutchRd,
      horizontalGrid: dutchHorizontalGrid,
      heightGrid: "nl_nsgi_nlgeo2018",
    },
  ],
  [
    "EPSG:6190",
    {
      projection: belgianLambert72,
      horizontalGrid: "be_ign_bd72lb72_etrs89lb08",
      heightGrid: ostendHeightGrid,
    },
  ],
  [
    "EPSG:8370",
    { projection: belgianLambert2008, heightGrid: ostendHeightGrid },
  ],
  ["EPSG:5698", { projection: frenchLambert93, heightGrid: "fr_ign_RAF18" }],
  ["EPSG:5555", { projection: etrs89Utm32, heightGrid: dhhn92HeightGrid }],
]);

const gridLoads = new Map();

async function readGrid(name) {
  const { fromArrayBuffer } = await import("geotiff");
  const url =
    name === dhhn92HeightGrid
      ? `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/datum-grids/${name}.tif`
      : `https://cdn.proj.org/${name}.tif`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(projectionRequestTimeout),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return fromArrayBuffer(await response.arrayBuffer());
}

function loadGrid(name, prepare) {
  if (!gridLoads.has(name)) {
    const pending = readGrid(name)
      .then((tiff) => prepare(name, tiff))
      .catch((cause) => {
        gridLoads.delete(name);
        const detail =
          cause?.name === "TimeoutError"
            ? `The request for the ${name} datum grid timed out.`
            : `Could not load the ${name} datum grid.`;
        throw new Error(`${detail} Try opening the file again.`, { cause });
      });
    gridLoads.set(name, pending);
  }

  return gridLoads.get(name);
}

function registerHorizontalGrid(name, tiff) {
  return proj4.nadgrid(name, tiff).ready;
}

async function readHeightGrid(name, tiff) {
  const image = await tiff.getImage();
  const [west, north] = image.getOrigin();
  const [stepX, stepY] = image.getResolution();
  const width = image.getWidth();
  const height = image.getHeight();
  const noData = image.getGDALNoData();
  const samples = await image.readRasters({ samples: [0], interleave: true });

  return (longitude, latitude) => {
    // The vertical grids use pixel-is-point. Their origin is the first sample.
    const x = (longitude - west) / stepX;
    const y = (latitude - north) / stepY;
    if (!(x >= 0 && x <= width - 1 && y >= 0 && y <= height - 1)) {
      throw new Error(`The model falls outside the ${name} height grid.`);
    }

    const column = Math.min(Math.floor(x), width - 2);
    const row = Math.min(Math.floor(y), height - 2);
    const offset = row * width + column;
    const u = x - column;
    const v = y - row;
    const upperLeft = samples[offset];
    const upperRight = samples[offset + 1];
    const lowerLeft = samples[offset + width];
    const lowerRight = samples[offset + width + 1];
    if (
      upperLeft === noData ||
      upperRight === noData ||
      lowerLeft === noData ||
      lowerRight === noData
    ) {
      throw new Error(`The model falls outside the ${name} height grid.`);
    }
    const upper = upperLeft * (1 - u) + upperRight * u;
    const lower = lowerLeft * (1 - u) + lowerRight * u;
    return upper * (1 - v) + lower * v;
  };
}

function multiRoofsContract() {
  const buildingsById = new Map();
  const parentsByPart = new Map();

  return {
    onSourceObjects(cityObjects) {
      for (const [id, object] of Object.entries(cityObjects)) {
        if (object.type === "Building") {
          buildingsById.set(id, object.attributes ?? {});
        } else if (object.type === "BuildingPart") {
          parentsByPart.set(
            id,
            Array.isArray(object.parents) ? object.parents : [],
          );
        }
      }
    },
    onDataset(dataset, header) {
      if (header.type !== "CityJSON") {
        throw new Error(
          "A CityJSON sequence must start with a CityJSON header.",
        );
      }
      const extension = header.extensions?.multiroofs;
      if (!extension) {
        throw new Error("CityJSON must declare the multiroofs extension.");
      }
      if (extension.version !== "0.4.0") {
        throw new Error(
          'CityJSON must declare extensions.multiroofs.version as "0.4.0".',
        );
      }

      for (const [id, parents] of parentsByPart) {
        const buildingParents = parents.filter((parentId) =>
          buildingsById.has(parentId),
        );
        if (buildingParents.length === 0) {
          throw new Error(
            `BuildingPart "${id}" must reference a parent Building.`,
          );
        }
        parentsByPart.set(id, buildingParents);
      }

      if (parentsByPart.size > 0) {
        retainBuildingContext(dataset, buildingsById, parentsByPart);
      }
      return dataset;
    },
  };
}

function retainBuildingContext(dataset, buildingsById, parentsByPart) {
  const buildingIds = new Set();
  const parentIds = new Set();
  for (const feature of dataset.features) {
    for (const object of feature.objects) {
      if (object.type === "Building") buildingIds.add(object.id);
      if (object.type !== "BuildingPart") continue;
      // VIMOC filters parent IDs to the objects within each renderable feature.
      object.parentIds = parentsByPart.get(object.id);
      for (const id of object.parentIds) parentIds.add(id);
    }
  }

  dataset.roofContextBuildings = [];
  for (const id of parentIds) {
    if (buildingIds.has(id)) continue;
    dataset.roofContextBuildings.push({
      id,
      type: "Building",
      attributes: buildingsById.get(id),
      geometries: [],
      parentIds: [],
      childIds: [],
    });
  }
}

const cityJsonExtension = /\.city\.(jsonl?)$/i;

function modelParseOptions() {
  return {
    normalizeObjectHeights: terrain.heightMode === "flat",
    ...multiRoofsContract(),
  };
}

export async function loadModel(file, showStage) {
  const extension = cityJsonExtension.exec(file.name)?.[1].toLowerCase();
  if (!extension) {
    throw new Error(
      "Open a CityJSON file with the .city.json or .city.jsonl extension.",
    );
  }
  const kind = extension === "jsonl" ? "sequence" : "document";
  const dataset = await loadCityJsonFromFile(file, {
    ...modelParseOptions(),
    cityJsonKind: kind,
    async readText(source) {
      const text = await source.text();
      await showStage("Parsing CityJSON…");
      return text;
    },
  });
  return prepareModel(dataset, showStage);
}

export async function loadModelFromUrl(url, { name, signal, showStage }) {
  const dataset = await loadCityJsonFromUrl(url, name, {
    ...modelParseOptions(),
    signal,
  });
  return prepareModel(dataset, showStage);
}

async function prepareModel(dataset, showStage) {
  const hasPolygons = dataset.features.some((feature) =>
    feature.objects.some((object) =>
      object.geometries.some((geometry) => geometry.polygons.length),
    ),
  );
  if (!hasPolygons)
    throw new Error("The file contains no CityJSON surfaces to display.");

  const crs = getDatasetCrs(dataset);
  if (!crs) {
    throw new Error(
      "CityJSON must declare its coordinate reference system in metadata.referenceSystem.",
    );
  }
  if (geographicSystems.has(crs)) return dataset;

  const nationalSystem = nationalSystems.get(crs);
  if (!nationalSystem && !proj4.defs(crs)) {
    throw new Error(`Unsupported CityJSON coordinate reference system ${crs}.`);
  }

  const { projection = crs, horizontalGrid, heightGrid } = nationalSystem ?? {};
  const verticalGrid = terrain.heightMode === "datum-grid" ? heightGrid : null;
  if (horizontalGrid || verticalGrid) await showStage("Loading datum grids…");

  const [, sampleHeightGrid] = await Promise.all([
    horizontalGrid && loadGrid(horizontalGrid, registerHorizontalGrid),
    verticalGrid && loadGrid(verticalGrid, readHeightGrid),
  ]);
  const toGeographic = proj4(
    horizontalGrid ? `${projection} +nadgrids=${horizontalGrid}` : projection,
    wgs84,
  );

  let layerHeightOffset = 0;
  if (heightGrid && terrain.heightMode === "egm2008") {
    await showStage("Loading geoid data…");
    const [centerX, centerY] = dataset.center;
    const [longitude, latitude] = toGeographic.forward([centerX, centerY]);
    layerHeightOffset = await sampleGeoidOffset(longitude, latitude);
  }

  await showStage("Transforming coordinates…");
  return reprojectDataset(dataset, {
    targetCrs: wgs84,
    transform(x, y, height) {
      const [longitude, latitude] = toGeographic.forward([x, y]);
      const offset = sampleHeightGrid
        ? sampleHeightGrid(longitude, latitude)
        : layerHeightOffset;
      return [longitude, latitude, height + offset];
    },
  });
}
