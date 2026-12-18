#!/usr/bin/env python3
"""Extract tram (or rail) ways from an .osm.pbf into the Overpass-style JSON reroute_rail.py reads.
With --rail, each way also lists the S-Bahn lines whose OSM route relations use it ("sbahn": ["S1", ...]),
so the track build can keep exactly the tracks each S-Bahn line runs on, in both directions.
Usage: osm_from_pbf.py in.pbf out.json [--rail]"""
import json, re, sys
import osmium

SKIP_SERVICE = {"yard", "siding", "spur"}
SBAHN_REF = re.compile(r"^S\d+X?$")

class Routes(osmium.SimpleHandler):
    """First pass: member ways of the S-Bahn route relations."""
    def __init__(self):
        super().__init__(); self.ways = {}; self.routes = []
    def relation(self, r):
        t = r.tags
        if t.get("type") != "route" or t.get("route") not in ("train", "light_rail"):
            return
        ref = (t.get("ref") or "").replace(" ", "")
        if not SBAHN_REF.match(ref):
            return
        order = []
        for m in r.members:
            if m.type == "w" and m.role in ("", "forward", "backward"):
                self.ways.setdefault(m.ref, set()).add(ref); order.append(m.ref)
        self.routes.append({"type": "route", "id": r.id, "ref": ref, "ways": order})

class H(osmium.SimpleHandler):
    def __init__(self, rail, sbahn):
        super().__init__(); self.rail = rail; self.sbahn = sbahn; self.els = []
    def way(self, w):
        rw = w.tags.get("railway"); lines = self.sbahn.get(w.id)
        if self.rail:
            if rw not in ("rail", "light_rail") or (w.tags.get("service") in SKIP_SERVICE and not lines):
                return
        elif rw != "tram":
            return
        try:
            geom = [{"lon": n.lon, "lat": n.lat} for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        el = {"type": "way", "id": w.id, "nodes": [n.ref for n in w.nodes], "geometry": geom, "tags": dict(w.tags)}
        if lines:
            el["sbahn"] = sorted(lines)
        self.els.append(el)

rail = "--rail" in sys.argv
sb, routes = {}, []
if rail:
    R = Routes(); R.apply_file(sys.argv[1]); sb, routes = R.ways, R.routes
h = H(rail, sb)
h.apply_file(sys.argv[1], locations=True)
# routes: each S-Bahn relation's member ways in travel order (one relation per direction)
json.dump({"elements": h.els + routes}, open(sys.argv[2], "w"))
print(sys.argv[2], "ways:", len(h.els), "S-Bahn route ways:", sum(1 for e in h.els if "sbahn" in e),
      "lines:", sorted({l for v in sb.values() for l in v}))
