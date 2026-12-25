#!/usr/bin/env python3
"""Mapped platforms, shelters and roofs from Overture Maps (OpenStreetMap, ODbL).

Usage: build_platforms.py heights.json CACHE_DIR [RELEASE]
Out: scripts/platforms.json  {"rail": [[[lon, lat], ...ring], ...]}   railway platforms above ground, input of build_structures.py
     public/places.json      {"stops": [[lon, lat, direction deg, length m, width m, tram 1 | bus 0], ...],
                              "shelter": [lon, lat, ...]  small roofs the page must not draw as houses
                              "roof": [lon, lat, ...]     canopies over a street or track: drawn open below}
     CACHE_DIR/buildings.pkl all building outlines, input of build_trees.py
"""
import json, math, os, pickle, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, shapely
from shapely import STRtree
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parent.parent; HTS, CACHE = sys.argv[1], Path(sys.argv[2]); REL = sys.argv[3] if len(sys.argv) > 3 else "2026-12-16.0"
KX, KY = 111320.0*math.cos(math.radians(51.34)), 110574.0; CACHE.mkdir(exist_ok=True)
ring = json.loads((ROOT / "public/data.json").read_text())["meta"]["boundary"]; city = Polygon(ring).buffer(0); shapely.prepare(city)
xy = lambda g: shapely.transform(g, lambda p: np.c_[(p[:, 0] - 12.37)*KX, (p[:, 1] - 51.34)*KY])
ll = lambda x, y: [round(12.37 + x/KX, 6), round(51.34 + y/KY, 6)]


def fetch(name, path, cols, sub=None):
    f = CACHE / f"{name}.pkl"
    if not f.exists():
        import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
        w, s, e, n = city.bounds; box = lambda k: pc.field("bbox", k)
        d = ds.dataset(f"overturemaps-us-west-2/release/{REL}/{path}/", format="parquet", filesystem=fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None))
        flt = (box("xmin") < e) & (box("xmax") > w) & (box("ymin") < n) & (box("ymax") > s)
        if sub: flt &= pc.field("subtype") == sub
        def rd(fr):
            p = fr.subset(flt); return p.to_table(columns=cols, filter=flt, schema=d.schema).to_pylist() if p.row_groups else []
        with ThreadPoolExecutor(24) as ex: R = [r for l in ex.map(rd, d.get_fragments()) for r in l]
        for r in R: r["geometry"] = shapely.from_wkb(r["geometry"])
        pickle.dump(R, open(f, "wb"))
    return [r for r in pickle.load(open(f, "rb")) if city.intersects(r["geometry"])]


B = [r for r in fetch("building", "theme=buildings/type=building", ["geometry", "class", "height"]) if "olygon" in r["geometry"].geom_type]
pickle.dump([r["geometry"] for r in B], open(CACHE / "buildings.pkl", "wb"))
P = [r for r in fetch("transit", "theme=base/type=infrastructure", ["geometry", "subtype", "class", "source_tags"], "transit") if r["class"] == "platform" and r["geometry"].geom_type != "Point"]

OMT = {"motorway": 13, "trunk": 12, "primary": 11, "secondary": 9.5, "tertiary": 8, "service": 4.2}; E, W, K, F = [], [], [], []
for l in json.load(open(HTS))["lines"]:
    if l["k"] == "path": continue
    for a, b, f in zip(l["p"], l["p"][1:], l["f"]):
        if math.dist(a[:2], b[:2]) > 0.2: E.append((a[:2], b[:2])); K.append(l["k"]); F.append(f); W.append({"rail": 3, "tram": 2.6}.get(l["k"]) or OMT.get(l["c"], 6.5))
E, W, K, F = shapely.linestrings(np.array(E)), np.array(W), np.array(K), np.array(F)

# ---- railway platforms: beside an open track, trimmed to 1.62 m from its middle
R = np.where(K == "rail")[0]; T = STRtree(E[R]); rail, stops = [], []
for r in P:
    g = xy(r["geometry"]); t = dict(r["source_tags"] or []); street = t.get("bus") == "yes" or t.get("tram") == "yes" or t.get("highway") == "platform"
    if not street:
        near = R[T.query(g, predicate="dwithin", distance=6)]
        if len(near):
            if (F[near] == 2).mean() > 0.5: continue             # below ground
            if "olygon" not in g.geom_type: g = g.buffer(2.0, cap_style="flat")
            g = g.difference(shapely.union_all(shapely.buffer(E[near], 1.62))).simplify(0.12)
            rail += [[ll(*p) for p in q.exterior.coords] for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and q.area > 60]; continue
    m = g.minimum_rotated_rectangle if "olygon" in g.geom_type else None
    if m is not None and m.geom_type == "Polygon":
        c = np.array(m.exterior.coords); s = [c[1] - c[0], c[2] - c[1]]; s.sort(key=lambda v: -np.hypot(*v)); d, n, w = s[0], np.hypot(*s[0]), np.hypot(*s[1]); x, y = m.centroid.coords[0]
    else: c = shapely.get_coordinates(g); d = c[-1] - c[0]; n, w = np.hypot(*d), 2.0; x, y = shapely.line_interpolate_point(g, 0.5, normalized=True).coords[0] if g.geom_type == "LineString" else g.centroid.coords[0]
    if n < 4 or n > 150: continue
    stops.append([*ll(x, y), round(math.degrees(math.atan2(d[1], d[0])) % 180), round(n), round(min(w, 9), 1), int(t.get("tram") == "yes" or t.get("railway") == "platform")])

# ---- small roofs that are no houses, and canopies over streets
g = xy(np.array([r["geometry"] for r in B])); A = shapely.area(g); on = shapely.buffer(E[F == 0], W[F == 0]*0.42, cap_style="flat"); a, b = STRtree(on).query(g, predicate="intersects"); hit = {}
for i, j in zip(a, b): hit.setdefault(i, []).append(j)
shelter, roof = [], []
for i, r in enumerate(B):
    over = shapely.intersection(g[i], shapely.union_all(on[hit[i]])).area if i in hit else 0; q = shapely.point_on_surface(r["geometry"]); q = [round(q.x, 6), round(q.y, 6)]
    if (r["class"] == "shelter" and A[i] < 60) or (A[i] < 60 and over > max(2, 0.12*A[i])): shelter += q
    elif over > 0.12*A[i] and r["class"] in ("roof", "carport", "transportation"): roof += q
(ROOT / "scripts/platforms.json").write_text(json.dumps({"rail": rail}, separators=(",", ":")))
(ROOT / "public/places.json").write_text(json.dumps({"stops": stops, "shelter": shelter, "roof": roof}, separators=(",", ":")))
print("railway platforms", len(rail), "stops", len(stops), "tram", sum(s[5] for s in stops), "shelters", len(shelter)//2, "roofs", len(roof)//2)
