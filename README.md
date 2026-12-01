# MultiRoofs Explorer

## Lint and format

Use Node.js 24. If you use Nix, run `nix develop` to enter the development shell.

From the project root, install the locked dependencies and run the same Biome check that GitHub Actions runs on every push.

```sh
npm ci
npm run check
```

Apply formatting and safe lint fixes with `npm run check:fix`. Address any remaining diagnostics in the reported files, then run `npm run check` again before pushing.

## Run the explorer

Use `npm ci` and `npm run dev`, then open the local URL printed by Next.js.
Drop a CityJSON or CityJSONSeq file anywhere in the window, or use
**MultiRoofs → Open CityJSON…**. A successful import replaces the current model
and zooms to its extent. Files are processed in the browser.

Models open in their original colors. Use the widget in the lower-left corner
to choose an object or semantic surface attribute for coloring. Click the **X**
beside the selector to clear the mapping. Drag the
handles below the horizontal colorbar to set the mapped minimum and maximum.
Hover over the histogram or colorbar to inspect a value. Drag across it to
keep a range highlighted on the map, then click the chart to clear it.
For categorical fields, the scrollable legend shows each category's color and
count. The toolbar shows the selected palette and lets you reverse it. With
**Random** selected, click a category's swatch to edit it or use **Randomize**
to regenerate the colors. Object attributes can come from parent objects. Each referenced
semantic surface counts once, even if it spans several faces.

The explorer installs its shared renderer from
[3DGI/vimoc on GitHub](https://github.com/3DGI/vimoc). The dependency in
`package.json` pins the revision used by the explorer.

The map opens after a model is imported and uses the OpenFreeMap Positron
basemap. Set
`NEXT_PUBLIC_CITYJSON_HEIGHT_MODE` before running `npm run dev` or `npm run build`
to choose how object heights are displayed.

- **`flat` (default).** Disable terrain and place each CityObject at base
  height zero. Use its numeric `+ground-elevation`, then the lowest vertex
  of its `GroundSurface` faces, then the lowest vertex in its geometry.
- **`egm2008`.** Enable Re:Earth terrain and add the EGM2008 offset sampled at
  the model center for supported compound CRSs.
- **`datum-grid`.** Enable Re:Earth terrain and use the national vertical grid
  at each vertex for supported compound CRSs.

See the [map configuration](app/map-config.js) and the
[height placement ADR](docs/adr/0001-cityjson-heights-over-terrain.md).

Dutch RD New uses the [NSGI RDTRANS2018 grid](https://cdn.proj.org/nl_nsgi_README.txt)
and Belgian Lambert 72 uses the [Belgian IGN horizontal grid](https://cdn.proj.org/be_ign_README.txt)
in all modes.

| Area | Compound CRS | Vertical datum | National grid |
| --- | --- | --- | --- |
| Netherlands | EPSG:7415 | NAP | NLGEO2018 |
| Belgium | EPSG:6190, EPSG:8370 | Ostend (TAW) | hBG18 |
| Mainland France | EPSG:5698 | NGF-IGN69 | RAF18 |
| Germany | EPSG:5555 | DHHN92 | GCG2011 |

The French and German CRS codes follow the [bertt/epsg inventory](https://github.com/bertt/epsg#europe).
France's RAF18 grid comes from the [PROJ CDN](https://cdn.proj.org/fr_ign_README.txt).
The German GeoTIFF is served with the app. See its [source and license](public/datum-grids/README.md).

CityJSON and CityJSONSeq imports require `metadata.referenceSystem`. With
terrain enabled, heights without a recognized orthometric datum are treated
as ellipsoidal.

The UI theme tokens are defined in `app/globals.css`.

## GitHub Pages

Select **GitHub Actions** as the publishing source in the repository’s
**Settings → Pages**. Pushes to `main` build and deploy a static export. The
workflow reads the site’s base path from GitHub Pages.

## Browser tests

Run `npx playwright install chromium` once, then `npm test`.
Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium executable.
