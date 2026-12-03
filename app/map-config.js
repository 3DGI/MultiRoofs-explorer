const reEarthMapboxUrl = "https://terrain.reearth.land/mapbox";
const openFreeMapStylesUrl = "https://tiles.openfreemap.org/styles";

export const defaultBasemapStyle = "Positron";
export const basemapStyles = {
  Positron: {
    url: `${openFreeMapStylesUrl}/positron`,
    palette: ["#f2f3f0", "#e6e9e5", "#c2c8ca", "#d5d5d5"],
  },
  Bright: {
    url: `${openFreeMapStylesUrl}/bright`,
    palette: ["#f8f4f0", "#d8e8c8", "#aecfe2", "#fc8"],
  },
  Liberty: {
    url: `${openFreeMapStylesUrl}/liberty`,
    palette: ["#f8f4f0", "#b0d59a", "#9ebdff", "#fc8"],
  },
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
