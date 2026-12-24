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

**City limits:** everything outside the Leipzig city boundary is covered by a plain mask
(day/night coloured), vehicles and landmarks outside it are not shown, and the view is kept
on the city. 3D buildings are OpenFreeMap's (MapTiler styles use their own).

**Tram tracks like OpenRailwayMap:** the tram network is drawn straight from the
OpenStreetMap tram tracks (`public/tracks.json`, built by `scripts/build_tracks.py` from an
OSM extract: main tracks, sidings, spurs and crossovers; no depot yards), one continuous line
per physical track. Vehicles follow their route geometry, which lies on the same tracks.

**3D city (`city3d.js`, `scene3d.js`, `models3d.js`):** drawn by the page from the base map's building outlines, streets and
water: stucco facades with framed windows and shop fronts, gabled and mansard roofs with dormers and chimneys,
parapets on flat roofs, tram and railway tracks with real rails, platforms with shelters and "H" signs at the
timetable's stops, and water below street level with ripples and sky reflection. Roof shapes, colours and shop
fronts are generated (the map data has only outlines and heights); landmarks have their own colours.
`?city=0` shows the plain map look, `?ui=classic` the old panels.

**Bridges, cuttings and the City Tunnel:** `scripts/refine_bridges.py` runs after `build_bridges.py` and must be given
that script's own output, not an already refined file. It gives every tram and S-Bahn track one smooth height, merges
neighbouring trenches into one cutting and street bridges over it into one slab; road underpasses get the same treatment. Vehicles, the ride view and the drawn
tracks share these heights (`bridgeZ`, `tripZ`). The tunnel tube, its stations and the S-Bahn platforms are modelled
along the real tracks and simplified.

**Trees:** `public/trees.json` holds the 57,000 trees mapped in OpenStreetMap inside the city, built by
`scripts/build_trees.py` from the Overture Maps "land" data (ODbL). Woods, and parks without mapped trees, are
filled in from the land cover.

**Landmarks (`landmarks3d.js`, `landmarks.json`):** 25 sights and official buildings have their own 3D model.
Outlines, heights and roof shapes come from the Overture Maps buildings and building parts (ODbL), fetched by
`scripts/build_landmarks.py`; towers, domes, porticos and statues are modelled in code and simplified.

**Explore (walk, drive, ride; `explore3d.js`):** tap the 🚶 button on the right. Sights are in the search
(🔍, together with addresses and stops); the 🚶 beside a sight walks there, and each has benches to sit on. To ride inside
a tram, bus or S-Bahn, tap it on the map and choose "Ride inside", or walk to any stop and tap a line; choose a window seat,
front view or standing place and get off at the next stop. 📷 takes a picture as a
postcard, which can be shared, copied or saved; it stays on the device until then. Walk as a person or drive a car; arrow keys / W A S D (Shift to run, Esc to stop), or the
arrow pad on phones. Buildings (from the base map's vector tiles) and the trams, buses and
S-Bahn trains are solid; a moving tram pushes you aside. Raster base maps have no building
data, so walls are not solid there.

The previous v2 (single custom Three.js scene, LoD2 building blocks) is kept on the
`v2-original` branch.

Not included: Mapbox Standard — it only runs in Mapbox's own renderer (Mapbox GL JS v3, style imports and dynamic lighting), not in MapLibre, and needs a Mapbox token.
