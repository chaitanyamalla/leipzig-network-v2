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

Open a map directly with `?map=<key>`, e.g. `https://leipzig-network-v2.vercel.app/?map=positron`.
On raster maps the 3D buildings and water colour still come from the OpenFreeMap vector tiles.

Timetables: the page loads the same nightly day files as v1 (built by v1's
"Daily timetable" workflow, `daily-data` branch of `leipzig-network-opnv`).

The previous v2 (single custom Three.js scene, LoD2 building blocks) is kept on the
`v2-original` branch.
