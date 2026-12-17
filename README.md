# Leipzig Network Replay — v2 (base map lab)

Same code as v1 (https://leipzig-network.vercel.app, repo `leipzig-network-opnv`),
plus a **base map picker** (Layers > Base map) to compare maps:

| key | base map |
|---|---|
| `liberty` | OpenFreeMap Liberty (v1's map, default) |
| `bright` | OpenFreeMap Bright |
| `positron` | OpenFreeMap Positron (light grey) |
| `fiord` | OpenFreeMap Fiord (blue-grey) |
| `dark` | OpenFreeMap Dark |
| `osmde` | OpenStreetMap, German style (raster) |
| `osm` | OpenStreetMap standard (raster) |
| `maptiler` | MapTiler Streets v2 with its own 3D buildings (free MapTiler API key) |
| `topo` | MapTiler Topo v4, our 3D buildings from MapTiler data (free MapTiler API key) |
| `voyager` | CARTO Voyager (free CARTO basemaps API key, carto.com/basemaps/apikey) |

Open a map directly with `?map=<key>`, e.g. `https://leipzig-network-v2.vercel.app/?map=positron`.
On raster maps the 3D buildings and water colour still come from the OpenFreeMap vector tiles.

MapTiler / CARTO: choosing one asks once for your API key (free at cloud.maptiler.com) and keeps it
in that browser only. You can also open `?map=maptiler&maptiler=<key>` or `?map=voyager&carto=<key>`. In MapTiler Cloud,
restrict the key to `leipzig-network-v2.vercel.app` so it can't be used elsewhere.

Timetables: the page loads the same nightly day files as v1 (built by v1's
"Daily timetable" workflow, `daily-data` branch of `leipzig-network-opnv`).

**Stadt Leipzig LoD2 buildings** (Layers > "Stadt Leipzig LoD2 buildings (test)"): the official city
3D building models (dl-de/by-2-0, 207k buildings with real roof shapes) as 86 tiles of 2×2 km in
`public/blocks/`, loaded near the view from zoom 13. While on, they replace the OpenStreetMap
3D buildings. Heavy for phones (~50k triangles per tile).

The previous v2 (single custom Three.js scene, LoD2 building blocks) is kept on the
`v2-original` branch.

Not included: Mapbox Standard — it only runs in Mapbox's own renderer (Mapbox GL JS v3, style imports and dynamic lighting), not in MapLibre, and needs a Mapbox token.
