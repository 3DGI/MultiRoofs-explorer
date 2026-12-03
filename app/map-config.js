const reEarthMapboxUrl = "https://terrain.reearth.land/mapbox";
const openFreeMapStylesUrl = "https://tiles.openfreemap.org/styles";

export const defaultBasemapStyle = "Positron";
export const basemapStyleUrls = {
  Positron: `${openFreeMapStylesUrl}/positron`,
  Bright: `${openFreeMapStylesUrl}/bright`,
  Liberty: `${openFreeMapStylesUrl}/liberty`,
};

export const projectionRequestTimeout = 15_000;

export const terrain = {
  tileJsonUrl: `${reEarthMapboxUrl}/ellipsoid/tilejson.json`,
  encoding: "mapbox",
  geoidTileJsonUrl: `${reEarthMapboxUrl}/geoid/tilejson.json`,
  heightMode: process.env.NEXT_PUBLIC_CITYJSON_HEIGHT_MODE ?? "flat",
};

if (!["flat", "egm2008", "datum-grid"].includes(terrain.heightMode)) {
  throw new Error(
    "NEXT_PUBLIC_CITYJSON_HEIGHT_MODE must be flat, egm2008, or datum-grid.",
  );
}
