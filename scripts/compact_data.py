#!/usr/bin/env python3
"""Compact public/data.json: intern repeated stops as [arr, dep, stopIdx]
with a stopIndex of [lon, lat, name]. Keeps the file small enough to push
via the GitHub API and faster to download. Frontend expands on load."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
p = ROOT / "public/data.json"
data = json.loads(p.read_text())
if "stopIndex" in data:
    print("already compact"); raise SystemExit
index, lookup = [], {}
for trip in data["trips"]:
    stops = []
    for arr, dep, lon, lat, name in trip["stops"]:
        key = (lon, lat, name)
        if key not in lookup:
            lookup[key] = len(index)
            index.append([lon, lat, name])
        stops.append([arr, dep, lookup[key]])
    trip["stops"] = stops
data["stopIndex"] = index
p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
print(f"stops interned: {len(index)}  data.json MB: {p.stat().st_size/1e6:.2f}")
