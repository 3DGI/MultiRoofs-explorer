# ADR 0001. CityJSON heights over Re:Earth terrain

## Problem

CityJSON buildings can use a national height datum, while Re:Earth publishes
terrain in WGS84 ellipsoidal heights. When the terrain and buildings receive
different vertical corrections, buildings can appear buried or floating even
where their source elevations agree. Choosing a correction therefore affects
both visual alignment and the accuracy of the displayed ellipsoidal heights.

## Decision

**Status** Accepted.

- **`flat` (default).** Disable MapLibre terrain and place each CityObject
  on the zero-height map plane. VIMOC subtracts a numeric `+ground-elevation`
  from the object's decoded vertex heights. It falls back to the lowest
  `GroundSurface` vertex, then to the lowest vertex used by the object.
  This preserves the object's shape and makes its heights relative to its
  own base. The display has no absolute vertical reference.
- **`egm2008`.** For a recognized orthometric datum, project the
  model’s bounding-box center to longitude and latitude and sample the
  Re:Earth EGM2008 geoid raster at zoom 5. Add that offset to every vertex for
  display. The offset depends on the model’s location and is constant across
  the model, regardless of individual vertex heights.
- **`datum-grid`.** Interpolate the national vertical grid at each vertex to
  convert from the declared datum. Use this mode when ellipsoidal height
  accuracy matters or when the terrain was converted with the same national
  grid.

The `egm2008` mode can align the layers when the terrain was raised using EGM2008 and
the source elevations share a vertical reference. Ground contact also depends
on the model’s base heights and the terrain surface. The error from a single
sample depends on the model extent and the local geoid gradient.

## Cases investigated

### Buildings at Prinsenhoekstraat in Mechelen

The Lambert 2008 CityJSON model (EPSG:8370) carries Ostend (TAW) heights. For
61 building bases, the median difference from the official Flemish 1 m terrain
in Ostend heights was 0.20 m. At Prinsenhoekstraat, the Belgian hBG18 grid adds
about 42.82 m to convert Ostend heights to ellipsoidal heights. Re:Earth terrain
there matches the Flemish model raised by about 45.37 m using EGM2008. With
hBG18 applied to the buildings, the rendered terrain stood 2.57–2.94 m above
the sampled bases.

Roofy takes one EGM2008 sample at the bounding-box center. For this model it
adds 45.4 m, close to the terrain’s 45.37 m shift. The placement improves
visual alignment and puts both layers about 2.6 m above the heights that
hBG18 would give at Prinsenhoekstraat. Applying hBG18 to both layers would
preserve the height differences in the original Ostend data.

### One geoid sample across the Mechelen model

The model spans roughly 12 × 9 km. Within its extent, sampled EGM2008 values
differed by up to 0.13 m from the exact center value and by up to 0.26 m from
the center value read from the zoom-5 raster.

## Configuration

Set `NEXT_PUBLIC_CITYJSON_HEIGHT_MODE` to `egm2008` or `datum-grid` before
starting the dev server or building the app to enable terrain. The switch sits
beside the terrain and geoid URLs. [Map configuration](../../app/map-config.js)

All three modes use the same horizontal CRS definitions and grids. The terrain
modes keep Z values as supplied for ellipsoidal heights and for inputs without
a recognized orthometric datum. All modes preserve the source file and its
attributes. A failed grid or geoid request surfaces an import error and can be
retried. The app serves Germany’s GCG2011 grid locally and reports an import
error for masked locations. [Supported CRS and grid table](../../README.md#run-the-explorer)

## References

- [Re:Earth terrain elevations and tile endpoints](https://github.com/reearth/reearth-terrain)
- [Roofy’s layer height placement](https://github.com/HideBa/cityjson-navara-plugins/blob/20f4e20daca6b92a35f6b62a70a7ea88cf5ccc11/packages/navara-cityjson/src/cityModelRegistry.ts#L256-L289)
- [Flemish DHMV II terrain](https://www.vlaanderen.be/datavindplaats/catalogus/digitaal-hoogtemodel-vlaanderen-ii-dtm-raster-1-m)
- [Belgian IGN datum grids](https://cdn.proj.org/be_ign_README.txt)
- [Dutch NSGI datum grids](https://cdn.proj.org/nl_nsgi_README.txt)
