# Leipzig Netz 3D · V2 (V3 stable build)

[Open the replay](https://leipzig-network-v2.vercel.app/) · [Deutsch](https://leipzig-network-v2.vercel.app/?lang=de) · [English](https://leipzig-network-v2.vercel.app/?lang=en)

Explore Leipzig from the station roofline down to the tram window. This independent project by Malla builds on [V1](https://github.com/chaitanyamalla/leipzig-network-opnv) and [V2](https://github.com/chaitanyamalla/leipzig-network-v2/tree/acbce4475b388bbd48c976a4c308acdff5018613).

- **Lines** shows service patterns, stop sequences and departures. Move the clock, follow a vehicle or ride inside.
- **Plan a trip** searches for direct connections and trips with one transfer on the loaded day. Board a leg to replay it. The search uses scheduled times, a two-minute change allowance and estimated walking time between nearby platforms under the same stop name.
- **Explore** has views of Leipzig Nord, Leutzsch, MDR, Zeppelinbrücke and the City Tunnel. Walk or drive through the city and photograph landmarks to collect postcards in this browser.
- The map continues into the surrounding region. Detailed simulation and timetable coverage still end near the city boundary.

[Zeppelinbrücke](https://leipzig-network-v2.vercel.app/?view=zeppelin) · [Leipzig Nord](https://leipzig-network-v2.vercel.app/?view=nord) · [Leipzig MDR](https://leipzig-network-v2.vercel.app/?view=mdr) · [Leutzsch](https://leipzig-network-v2.vercel.app/?view=leutzsch) · [Region](https://leipzig-network-v2.vercel.app/?view=region)

![Leipzig Hauptbahnhof in the V3 replay](docs/hauptbahnhof.jpg)

[Bridge preview](docs/zeppelin.jpg) · [Tunnel entrance preview](docs/tunnel.jpg)

## Run locally

Serve the included assets from the repository root with Python 3.

```sh
python3 -m http.server 4183 --bind 127.0.0.1 --directory public
```

Open [localhost](http://127.0.0.1:4183/). Use a WebGL-capable browser with internet access for the base map and current timetable. No package build is needed. Vercel serves `public` and the optional functions in `api`. Without extra credentials feedback uses the visitor's mail app and the counter stays hidden. No external storage is needed for postcards.

## City and transport geometry

The city streams 217 tiles with 172,596 building solids, including walls, ridges and sloped roofs. A building may comprise several solids. The converter keeps custom landmarks and excludes potential conflicts with mapped surface rails and railway platforms. Other structures can use the existing map extrusion renderer. Use `?survey=0` for comparison. Colours, windows, interiors and many small details are illustrative.

The street mesh uses V2's survey and transport data with a new pass over the packed coordinates. It reconciles coincident ramp vertices across tile boundaries, removes collapsed rings, trims 40 of 85 railway platform outlines for clearance, and retriangulates the changed platforms. The renderer samples neighbouring deck heights under tram tracks and draws bevelled street edges. Zeppelinbrücke represents a completed two-track layout. Terrain, crossings, ramps and deck elevations are approximations.

The matcher uses OpenStreetMap track geometry, corrections and a graph search for missing sections. Consecutive sections share one halt. Where a shape is missing, a compatible same-line approach at the same station may be used. Unresolved gaps are interpolated. The model cannot confirm a particular platform allocation or track through a complex junction.

## Rebuild V3 assets

Use Python 3.12 with numpy, pyproj, pyshp, shapely 2, osmium and mapbox-earcut. Start with an unmodified [V2 checkout](https://github.com/chaitanyamalla/leipzig-network-v2/tree/acbce4475b388bbd48c976a4c308acdff5018613) next to this directory. Download the [Leipzig OSM extract](https://download.bbbike.org/osm/bbbike/Leipzig/Leipzig.osm.pbf) and extract the [municipal LoD2 shapefiles](https://geodaten.leipzig.de/open_data/organisationseinheit/Amt_fuer_Geoinformation_und_Bodenordnung/3d/LoD2/GEB3D_Leipzig_LoD2_Shapefile.zip) into a directory containing the .shp files. Upstream changes can require a review of junctions.

```sh
mkdir -p build
python3 scripts/osm_from_pbf.py Leipzig.osm.pbf build/tram.json
python3 scripts/osm_from_pbf.py Leipzig.osm.pbf build/rail.json --rail
python3 scripts/build_tracks.py --tram build/tram.json --rail build/rail.json --data public/data.json --boundary scripts/leipzig_boundary.json --out build/tracks.json
PYTHONPATH=scripts python3 -c 'from finish_sites import fix_tracks; fix_tracks("build/tracks.json","public")'
python3 scripts/refine.py ../leipzig-network-v2/public
python3 scripts/survey.py /path/to/shapefiles
```

The [daily workflow](.github/workflows/daily-data.yml) builds timetable days from DELFI and replaces the generated `daily-data` branch. Keep manual edits on main. The browser requests the Berlin date from that branch, then the original project's daily feed. If neither is available, a labelled sample day loads from the repository. Vehicle locations are simulated from the timetable. Delays, diversions and current construction can differ. Use official services for travel decisions.

To fill missing bus geometry, run `python3 scripts/bus_gaps.py Leipzig.osm.pbf public/data.json day1.json day2.json` with day files from the daily-data branch. This finds directed routes on mapped streets and favours ways assigned to the bus line. It cannot verify current diversions or every turn restriction. A straight connector can remain when the graph has no plausible path.

## Regression checks

```sh
node tests/routes.cjs
DETAIL=1 node tests/routes.cjs public /path/to/day.json
python3 tests/geometry.py
npm install --no-save --package-lock=false playwright
node tests/browser.cjs
node tests/crossings.cjs
```

The route check measures joins and distance to the nearest mapped rail every four metres across distinct tram and S-Bahn sections. A nearby rail could be the wrong parallel track. The geometry test checks platform triangles and horizontal clearances, street rings and building tile indices. The browser test requires Chrome and a running server. Set URL to run against a deployment and SHOTS to an existing directory for screenshots.

## Data and credits

- [Stadt Leipzig, 3D-Stadtmodell LoD2](https://opendata.leipzig.de/dataset/3d-stadtmodell) and GeoSN terrain, aerial and cadastral data, modified under [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0).
- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [Overture Maps](https://overturemaps.org/), derived street, rail and related databases under [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). OSM extract via BBBike.
- DELFI e.V. via [gtfs.de](https://gtfs.de/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), filtered and transformed for replay.
- [OpenFreeMap](https://openfreemap.org/), OpenMapTiles, MapLibre GL JS and Three.js. Original inspiration from the [Sheffield network replay](https://network-replay-demo.amblo.uk/).
