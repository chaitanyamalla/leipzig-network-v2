#!/usr/bin/env python3
"""Extract tram (or rail) ways from an .osm.pbf into the Overpass-style JSON reroute_rail.py reads.
Usage: osm_from_pbf.py in.pbf out.json [--rail]"""
import json, sys
import osmium

SKIP_SERVICE = {"yard", "siding", "spur"}

class H(osmium.SimpleHandler):
    def __init__(self, rail):
        super().__init__(); self.rail = rail; self.els = []
    def way(self, w):
        rw = w.tags.get("railway")
        if self.rail:
            if rw not in ("rail", "light_rail") or w.tags.get("service") in SKIP_SERVICE:
                return
        elif rw != "tram":
            return
        try:
            geom = [{"lon": n.lon, "lat": n.lat} for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        self.els.append({"type": "way", "id": w.id, "nodes": [n.ref for n in w.nodes],
                         "geometry": geom, "tags": dict(w.tags)})

h = H("--rail" in sys.argv)
h.apply_file(sys.argv[1], locations=True)
json.dump({"elements": h.els}, open(sys.argv[2], "w"))
print(sys.argv[2], "ways:", len(h.els))
