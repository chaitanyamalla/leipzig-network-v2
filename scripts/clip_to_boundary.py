#!/usr/bin/env python3
"""Drop stops outside the Leipzig city boundary polygon (OSM relation 62649,
data/leipzig_boundary.json from Nominatim) so trips start/end at the border."""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
boundary = json.loads((ROOT/"data/leipzig_boundary.json").read_text())[0]["geojson"]
ring = boundary["coordinates"][0]
def inside(lon, lat):
    c = False
    j = len(ring)-1
    for i in range(len(ring)):
        xi, yi = ring[i]; xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj-xi)*(lat-yi)/(yj-yi)+xi:
            c = not c
        j = i
    return c
data = json.loads((ROOT/"public/data.json").read_text())
kept, dropped_stops = [], 0
for tr in data["trips"]:
    stops = [s for s in tr["stops"] if inside(s[2], s[3])]
    dropped_stops += len(tr["stops"]) - len(stops)
    if len(stops) >= 2:
        tr["stops"] = stops; kept.append(tr)
print(f"trips {len(data['trips'])} -> {len(kept)}, stops outside border dropped: {dropped_stops}")
data["trips"] = kept
data["meta"]["boundary"] = [[round(x,5), round(y,5)] for x, y in ring]
(ROOT/"public/data.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",",":")))
