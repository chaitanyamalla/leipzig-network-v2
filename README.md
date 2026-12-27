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
timetable's stops, and water with ripples, sky reflection and sloping natural banks (only basins keep a stone edge). Roof shapes, colours and shop
fronts are generated (the map data has only outlines and heights); landmarks have their own colours.
`?city=0` shows the plain map look, `?ui=classic` the old panels.

**Bridges, cuttings, embankments and the City Tunnel:** `public/bridges.json` is built in two steps from measured heights.
`scripts/build_heights.py` takes the state's laser-scanned terrain (DGM1, ground without bridges, and DOM1, surface with
bridges; GeoSN, dl-de/by-2-0) and the Overture Maps transportation segments (ODbL) and works out how far every track, street and
path lies above or below the streets around it. `scripts/build_structures.py heights.json scripts/water.json
public/tracks.json public/bridges.json` turns that into cuttings, embankments, decks, piers, walls, railings and tunnel mouths.
Tracks side by side whose gap is covered in the surface scan become one deck, decks reach to the wall at their ends, and every
railing and wall is checked once more against the finished ground. A footbridge that the scan does not show is left out.
Where two ways cross and the scan shows a deck in the air, `build_heights.py` treats them as two levels even if the map does not mark a bridge.
Bridges whose deck lies level with the street are one closed deck, as wide as the scan shows, with edges that run straight along the street; paths on them stay on them.
Where tram tracks run through a raised street, the rails lie in its asphalt (`tracksInRoad` in `public/city3d.js`).
Railings stand only on outer edges with a real drop, never across a street or path. Run `build_streets.py` after it.
Bridges that touch are one body with one outer edge, and the ground around every bridge (about 30 m) is the real ground from
DGM1, with walls where it drops at once. For that, give `build_heights.py` a fourth argument (`base.npz`, the street level it
measured from) and pass that file and the folder of DGM1/DOM1 squares to `build_structures.py` as fifth and sixth argument, then the Overture `water.geojson`;
`ONLY=lon,lat,metres` builds one place for a quick look. The steel truss arch of the Brandenburger Straße bridge (1910) is a
model of its own, measured in DOM1.
**Nothing in the way of trains, trams, cars and people.** Four steps keep the ways clear; the whole order is
`platform_paths.py` (paths and stairs that end on a platform get its height) → `build_structures.py` → `clear_ways.py` (keeps a clear space
over every track, street and path, gives each its own bed, thins or trims what comes too low) → `build_access.py` (real stairs with treads and
solid sides in a cutting, walls behind low platforms and
handrails, open platforms, lifts from `scripts/lifts.json`: a list of `[lon, lat]`) → `build_streets.py` → `list_stops.js` and `build_stops.py`
(platforms, shelters, signs and waiting people of tram and bus stops, `public/stops.json`) → `build_trees.py` → `clear_trees.py` (no tree on or over a track,
path, platform or house). Each script tells its arguments at the top.
Streets themselves stay at height 0, because the city on the page is flat. The two north ramps of the City Tunnel are corrected by hand
(see the script), because the terrain model has filled one of them in. Vehicles, the ride view and the drawn tracks
share these heights (`bridgeZ`, `tripZ`, `groundZ`). Areas that never rise or fall 1.6 m count as plain street level.
`scripts/build_hill.py` makes `scripts/hill.json`, the banks and the mound of the Völkerschlachtdenkmal, from the same terrain model.
The job "Build 3D bridges (OSM)" (started by hand) only refreshes `scripts/water.json`.
The tunnel tube, and its stations are modelled along the real tracks and simplified.
The open entrances of the underground stations (four at Hauptbahnhof, one at Markt) are listed by hand in
`scripts/build_structures.py`, measured in the aerial photo (GeoSN DOP); their depth and details are simplified. `public/stations3d.js` draws the
stairs and moving escalators, and takes you down to the trains and up again when you walk.

**Streets, tracks and paths:** `public/streets/` holds the finished ground plan of the city, one file per 1200 m square, made once by
`scripts/build_streets.py`. Every kind of surface (asphalt, granite setts, paving stones, gravel, concrete, pavement, grass or ballast under
trams) is one merged area, and the page paints them in a fixed order: no patches, no overlaps, no flicker. Streets are as wide as their
kerbs, which are measured across every street in the terrain model DGM1; where no kerb can be seen a usual width is taken. Pavements are the paved rest of the official street area in the
land survey (GeoSN ALKIS, dl-de/by-2-0), so there are none where the city has none, and none on top of mapped paths. Surfaces, lane
directions, crossings and parking spaces are OpenStreetMap data by way of Overture Maps (ODbL); aerial photos tell grass, ballast and paved track
beds apart. The same files hold the lines that cars, people, stops and trees ask "is this a street?". On bridges, on ramps and in cuttings
the same plan is kept with a height at every corner, so lanes, pavements and tracks stay one surface there too (a pavement never crosses a lane or a track, and never hangs beside a bridge). Outside the city plain streets come from the map tiles. To renew it after some months:
`scripts/fetch_streets.py DATA_DIR RELEASE`, then `scripts/build_streets.py DATA_DIR public` (about 20 minutes).
On bridges and ramps the asphalt of all lanes that meet is one surface too: slits between them close up, islands and strips in the middle get paving or grass.
Both directions of one street, and lanes whose asphalt touches, share one height (`share()` in `scripts/build_structures.py`).

**Trees and green areas:** `public/trees.bin` holds 535,000 trees at their real place and height. `scripts/build_trees.py`
finds them in the same laser data (surface minus terrain, without buildings, bridges and tracks); infrared aerial photos (GeoSN
DOP-CIR, dl-de/by-2-0) tell which are evergreen. `scripts/build_green.py` makes `public/green/`, picture tiles of the ground
that is green in those photos.

**Platforms:** `scripts/build_platforms.py` takes the mapped platforms, shelters and canopies from Overture Maps (ODbL). Railway
platforms go through `scripts/platforms.json` into `public/bridges.json`; tram and bus platforms, and the small roofs the page
must not draw as houses, are in `public/places.json`. Shelters stand only where the map or the
surface scan shows one. Run it before `build_structures.py` and `build_trees.py`.

**Landmarks (`landmarks3d.js`, `landmarks.json`):** 25 sights and official buildings have their own 3D model.
Outlines, heights and roof shapes come from the Overture Maps buildings and building parts (ODbL), fetched by
`scripts/build_landmarks.py`; towers, domes, porticos and statues are modelled in code and simplified.

**Billboards (`extras.js`, `billboards.json`):** free advertising boards beside main streets. A tap opens a card with the contact address
(`contact` in the file). To sell a board, give it `"img": "ads/name.jpg"` (picture 4:3, for example 1024 x 768, in `public/ads/`), `"partner"` and
`"url"` (https); it is then marked as an advertisement. New boards: add a line with `at` (longitude, latitude) and `a` (direction it faces, degrees from east, anticlockwise).

The 21 boards (the number is the one on the card and in the subject of the contact mail; keep this list in step with `billboards.json`):

| No. | Place | Position (lat, lon) | Status |
|---|---|---|---|
| 1 | Willy-Brandt-Platz | [51.34351, 12.38321](https://www.openstreetmap.org/?mlat=51.343511&mlon=12.383206#map=19/51.343511/12.383206) | free |
| 2 | Augustusplatz | [51.33885, 12.38232](https://www.openstreetmap.org/?mlat=51.338846&mlon=12.382322#map=19/51.338846/12.382322) | free |
| 3 | Goerdelerring | [51.34222, 12.36911](https://www.openstreetmap.org/?mlat=51.342221&mlon=12.369114#map=19/51.342221/12.369114) | free |
| 4 | Wilhelm-Leuschner-Platz | [51.33545, 12.37465](https://www.openstreetmap.org/?mlat=51.335454&mlon=12.374647#map=19/51.335454/12.374647) | free |
| 5 | Bayerischer Bahnhof | [51.32971, 12.38039](https://www.openstreetmap.org/?mlat=51.329712&mlon=12.380391#map=19/51.329712/12.380391) | free |
| 6 | Connewitzer Kreuz | [51.31051, 12.37623](https://www.openstreetmap.org/?mlat=51.310513&mlon=12.376234#map=19/51.310513/12.376234) | free |
| 7 | Waldplatz | [51.34208, 12.36041](https://www.openstreetmap.org/?mlat=51.342075&mlon=12.360405#map=19/51.342075/12.360405) | free |
| 8 | Sportforum | [51.34182, 12.35286](https://www.openstreetmap.org/?mlat=51.341818&mlon=12.352858#map=19/51.341818/12.352858) | free |
| 9 | Angerbrücke | [51.33545, 12.33984](https://www.openstreetmap.org/?mlat=51.335452&mlon=12.339835#map=19/51.335452/12.339835) | free |
| 10 | Lindenauer Markt | [51.33613, 12.33265](https://www.openstreetmap.org/?mlat=51.336135&mlon=12.332651#map=19/51.336135/12.332651) | free |
| 11 | Plagwitz | [51.32767, 12.31891](https://www.openstreetmap.org/?mlat=51.327674&mlon=12.318914#map=19/51.327674/12.318914) | free |
| 12 | Messegelände | [51.39359, 12.40495](https://www.openstreetmap.org/?mlat=51.393592&mlon=12.404955#map=19/51.393592/12.404955) | free |
| 13 | Maximilianallee | [51.36498, 12.39228](https://www.openstreetmap.org/?mlat=51.364983&mlon=12.392283#map=19/51.364983/12.392283) | free |
| 14 | Völkerschlachtdenkmal | [51.31482, 12.41185](https://www.openstreetmap.org/?mlat=51.314818&mlon=12.411854#map=19/51.314818/12.411854) | free |
| 15 | Reudnitz | [51.33895, 12.40223](https://www.openstreetmap.org/?mlat=51.338954&mlon=12.402231#map=19/51.338954/12.402231) | free |
| 16 | Paunsdorf | [51.34864, 12.46381](https://www.openstreetmap.org/?mlat=51.348641&mlon=12.463809#map=19/51.348641/12.463809) | free |
| 17 | Grünau, Allee-Center | [51.31563, 12.29305](https://www.openstreetmap.org/?mlat=51.315627&mlon=12.293048#map=19/51.315627/12.293048) | free |
| 18 | Zoo | [51.34755, 12.37145](https://www.openstreetmap.org/?mlat=51.347554&mlon=12.371455#map=19/51.347554/12.371455) | free |
| 19 | Johannisplatz | [51.33621, 12.38920](https://www.openstreetmap.org/?mlat=51.336212&mlon=12.389197#map=19/51.336212/12.389197) | free |
| 20 | Eutritzscher Zentrum | [51.36317, 12.39008](https://www.openstreetmap.org/?mlat=51.363169&mlon=12.390077#map=19/51.363169/12.390077) | free |
| 21 | Adler | [51.32197, 12.32448](https://www.openstreetmap.org/?mlat=51.321966&mlon=12.32448#map=19/51.321966/12.32448) | free |

**Visitor counter (`api/visits.js`):** a small function on Vercel that counts how often the site is opened, in total and per day (Berlin time).
Nothing about the visitor is stored and there are no cookies; reloads, robots and preview pages are not counted. It needs a store once: in the Vercel project
open Storage, create an "Upstash for Redis" database, connect it to the project (Production) and deploy again. Until then the page shows no number.
The number is at the end of the About panel.

**Feedback (`api/feedback.js`):** the speech bubble in the menu bar opens a short form. With `RESEND_API_KEY` set in the Vercel project (free account at resend.com,
opened with the address that should get the messages; then deploy again) the text arrives there as an e-mail. Without the key the button opens the visitor's mail program
with the text filled in. Nothing is stored; the map view and screen size are sent along. `FEEDBACK_TO` and `FEEDBACK_FROM` change the addresses.

**Speed:** only what is in the picture is drawn (`VIEW` in `index.html`), and people, cars, trams, buses and trains that look small use a simpler copy of
their model (`lowPoly`). If the picture still gets slow, the page first uses fewer pixels, then drops shadows and half of the people and trees (`LITE`).
MapLibre and Three.js are served from `public/lib/`, so the page needs no other site for its code; map tiles come from OpenFreeMap.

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
