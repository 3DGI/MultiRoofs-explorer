import { projectionRequestTimeout, terrain } from "./map-config";

const sampleZoom = 5;
const mercatorMaxLatitude = 85.0511287798066;
let tileJsonRequest;

async function fetchTileJson() {
  const response = await fetch(terrain.geoidTileJsonUrl, {
    signal: AbortSignal.timeout(projectionRequestTimeout),
  });
  if (!response.ok) throw new Error(`Geoid TileJSON HTTP ${response.status}`);
  const tileJson = await response.json();
  if (!tileJson.tiles?.[0]) {
    throw new Error("The geoid TileJSON has no tile template.");
  }
  return tileJson;
}

export async function sampleGeoidOffset(longitude, latitude) {
  try {
    tileJsonRequest ??= fetchTileJson().catch((error) => {
      tileJsonRequest = undefined;
      throw error;
    });
    const {
      tiles,
      minzoom = 0,
      maxzoom = sampleZoom,
      encoding,
    } = await tileJsonRequest;
    const zoom = Math.max(minzoom, Math.min(maxzoom, sampleZoom));
    const tileCount = 2 ** zoom;
    const radians =
      (Math.max(-mercatorMaxLatitude, Math.min(mercatorMaxLatitude, latitude)) *
        Math.PI) /
      180;
    const x = ((longitude + 180) / 360) * tileCount;
    const y =
      ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) /
        2) *
      tileCount;

    const tileX = Math.floor(x);
    const tileY = Math.floor(y);
    const url = tiles[0]
      .replace("{z}", zoom)
      .replace("{x}", tileX)
      .replace("{y}", tileY);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(projectionRequestTimeout),
    });
    if (!response.ok) throw new Error(`Geoid tile HTTP ${response.status}`);

    const bitmap = await createImageBitmap(await response.blob(), {
      colorSpaceConversion: "none",
    });
    try {
      const px = Math.min(
        bitmap.width - 1,
        Math.floor((x - tileX) * bitmap.width),
      );
      const py = Math.min(
        bitmap.height - 1,
        Math.floor((y - tileY) * bitmap.height),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context)
        throw new Error("Could not create a geoid sampling canvas.");
      context.drawImage(bitmap, px, py, 1, 1, 0, 0, 1, 1);

      const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error("The geoid sample has no elevation.");
      return encoding === "terrarium"
        ? r * 256 + g + b / 256 - 32768
        : -10000 + (r * 65536 + g * 256 + b) / 10;
    } finally {
      bitmap.close();
    }
  } catch (cause) {
    const detail =
      cause?.name === "TimeoutError"
        ? "The Re:Earth EGM2008 geoid request timed out."
        : "Could not sample the EGM2008 geoid.";
    throw new Error(`${detail} Try opening the file again.`, { cause });
  }
}
