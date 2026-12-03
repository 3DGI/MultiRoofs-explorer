import proj4 from "proj4";
import { loadCityJsonFromFile } from "vimoc/cityjson-core/io";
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

const tarGzExtension = /\.(?:tar\.gz|tgz)$/i;
const cityJsonExtension = /\.city\.(jsonl?)$/i;
const tarBlockSize = 512;
const textDecoder = new TextDecoder();

function readTarString(bytes, start, end) {
  let limit = start;
  while (limit < end && bytes[limit] !== 0) limit += 1;
  return textDecoder.decode(bytes.subarray(start, limit));
}

function readTarSize(bytes) {
  if (bytes[124] & 0x80) {
    let size = bytes[124] & 0x7f;
    for (let index = 125; index < 136; index += 1) {
      size = size * 256 + bytes[index];
    }
    return size;
  }
  const octal = readTarString(bytes, 124, 136).trim();
  return octal ? Number.parseInt(octal, 8) : 0;
}

function parsePaxHeaders(bytes) {
  const records = {};
  let offset = 0;
  while (offset < bytes.byteLength) {
    const space = bytes.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(
      textDecoder.decode(bytes.subarray(offset, space)),
      10,
    );
    if (!Number.isFinite(length) || length <= 0) break;
    const end = Math.min(offset + length, bytes.byteLength);
    const recordEnd =
      end > space + 1 && bytes[end - 1] === 0x0a ? end - 1 : end;
    const record = textDecoder.decode(bytes.subarray(space + 1, recordEnd));
    const separator = record.indexOf("=");
    if (separator !== -1) {
      records[record.slice(0, separator)] = record.slice(separator + 1);
    }
    offset += length;
  }
  return records;
}

function createStreamReader(stream) {
  const reader = stream.getReader();
  let chunk = null;
  let offset = 0;
  let ended = false;

  async function ensureChunk() {
    while (!ended && (!chunk || offset >= chunk.byteLength)) {
      const result = await reader.read();
      if (result.done) {
        ended = true;
        chunk = null;
        offset = 0;
      } else {
        chunk = result.value;
        offset = 0;
      }
    }
    return !ended;
  }

  return {
    async readExact(length) {
      const buffer = new Uint8Array(length);
      let written = 0;
      while (written < length) {
        if (!(await ensureChunk())) {
          return written === 0 ? null : buffer.subarray(0, written);
        }
        const take = Math.min(length - written, chunk.byteLength - offset);
        buffer.set(chunk.subarray(offset, offset + take), written);
        offset += take;
        written += take;
      }
      return buffer;
    },
    async readChunks(length) {
      const parts = [];
      let remaining = length;
      while (remaining > 0) {
        if (!(await ensureChunk())) {
          throw new Error("The archive ended unexpectedly.");
        }
        const take = Math.min(remaining, chunk.byteLength - offset);
        parts.push(
          take === chunk.byteLength && offset === 0
            ? chunk
            : chunk.subarray(offset, offset + take),
        );
        offset += take;
        remaining -= take;
      }
      return parts;
    },
    async skip(length) {
      let remaining = length;
      while (remaining > 0) {
        if (!(await ensureChunk())) {
          throw new Error("The archive ended unexpectedly.");
        }
        const take = Math.min(remaining, chunk.byteLength - offset);
        offset += take;
        remaining -= take;
      }
    },
    cancel() {
      return reader.cancel();
    },
  };
}

async function maybeGunzip(stream) {
  const reader = stream.getReader();
  const initial = [];
  let total = 0;
  while (total < 2) {
    const result = await reader.read();
    if (result.done) break;
    if (result.value.byteLength === 0) continue;
    initial.push(result.value);
    total += result.value.byteLength;
  }
  if (total === 0) {
    reader.releaseLock();
    throw new Error("The downloaded archive is empty.");
  }
  const firstByte = initial[0][0];
  const secondByte =
    initial[0].byteLength >= 2 ? initial[0][1] : initial[1]?.[0];
  const isGzip = firstByte === 0x1f && secondByte === 0x8b;
  const replay = new ReadableStream({
    start(controller) {
      for (const part of initial) controller.enqueue(part);
    },
    async pull(controller) {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return isGzip ? replay.pipeThrough(new DecompressionStream("gzip")) : replay;
}

async function extractCityJsonFromTar(stream) {
  const reader = createStreamReader(stream);
  let nextPath = null;
  let nextSize = null;
  try {
    while (true) {
      const header = await reader.readExact(tarBlockSize);
      if (!header) break;
      if (header.byteLength < tarBlockSize) {
        throw new Error("The archive header is incomplete.");
      }
      if (header.every((byte) => byte === 0)) break;

      const typeflag = header[156];
      const size = nextSize ?? readTarSize(header);
      if (!Number.isFinite(size) || size < 0) {
        throw new Error("The archive header is invalid.");
      }
      const padding = (tarBlockSize - (size % tarBlockSize)) % tarBlockSize;

      if (typeflag === 0x4c) {
        const bytes = await reader.readExact(size);
        if (!bytes || bytes.byteLength < size) {
          throw new Error("The archive ended unexpectedly.");
        }
        nextPath = readTarString(bytes, 0, bytes.byteLength);
        await reader.skip(padding);
        continue;
      }

      if (typeflag === 0x78) {
        const bytes = await reader.readExact(size);
        if (!bytes || bytes.byteLength < size) {
          throw new Error("The archive ended unexpectedly.");
        }
        const pax = parsePaxHeaders(bytes);
        if (pax.path) nextPath = pax.path;
        if (pax.size) nextSize = Number.parseInt(pax.size, 10);
        await reader.skip(padding);
        continue;
      }

      const name = readTarString(header, 0, 100);
      const prefix = readTarString(header, 345, 500);
      const entryPath = nextPath ?? (prefix ? `${prefix}/${name}` : name);
      nextPath = null;
      nextSize = null;

      const fileName = entryPath.split("/").pop() ?? "";
      const isRegularFile = typeflag === 0 || typeflag === 0x30;
      if (
        isRegularFile &&
        !fileName.startsWith("._") &&
        cityJsonExtension.test(fileName)
      ) {
        const parts = await reader.readChunks(size);
        await reader.cancel();
        return new File(parts, fileName, { type: "application/json" });
      }

      await reader.skip(size + padding);
    }
    throw new Error("The archive does not contain a CityJSON file.");
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
}

function trackProgress(stream, totalBytes, onProgress) {
  if (!onProgress) return stream;
  let loaded = 0;
  let lastPercent = -1;
  return stream.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        if (totalBytes > 0) {
          const percent = Math.min(
            100,
            Math.round((loaded / totalBytes) * 100),
          );
          if (percent !== lastPercent) {
            lastPercent = percent;
            onProgress(percent);
          }
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

export async function downloadModelFile(
  url,
  { name, signal, onProgress } = {},
) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const totalBytes = Number(response.headers.get("content-length")) || 0;
  const pathname = new URL(url, window.location.href).pathname;
  const fileName = decodeURIComponent(pathname.split("/").pop() || name);
  const body = response.body ?? new Response(await response.arrayBuffer()).body;
  const tracked = trackProgress(body, totalBytes, onProgress);

  if (tarGzExtension.test(pathname)) {
    const tarStream = await maybeGunzip(tracked);
    return extractCityJsonFromTar(tarStream);
  }
  const blob = await new Response(tracked).blob();
  return new File([blob], fileName, { type: "application/json" });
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
    cityJsonKind: kind,
    async readText(source) {
      const text = await source.text();
      await showStage("Parsing CityJSON…");
      return text;
    },
    normalizeObjectHeights: terrain.heightMode === "flat",
    ...multiRoofsContract(),
  });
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
