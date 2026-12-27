#!/usr/bin/env python3
"""No tree on a track, bridge, path, platform or house, no crown in the way of trains and trams.
(One at the edge of a street is a street tree: the page puts it beside the kerb, offRoad() in index.html.)

Usage: clear_trees.py heights.json CACHE_DIR trees.bin OUT.bin [water.geojson]        (after build_trees.py, build_streets.py and build_stops.py)
A tree beside a track is drawn smaller if its crown would reach over it, and left out if even the smallest one would.
"""
import json, math, pickle, struct, sys
from pathlib import Path
import numpy as np, shapely
from shapely import STRtree
from shapely.geometry import LineString, Polygon

ROOT = Path(__file__).resolve().parent.parent; C, KX, KY, Q = 400, 111320*math.cos(math.radians(51.34)), 110540.0, 20
LV = np.array([4, 6.5, 9, 12, 15, 18.5, 22, 26]); CROWN = LV*1.12*1.05*np.minimum(1, (15/LV)**0.4)*0.36          # as packTrees() in index.html
raw = Path(sys.argv[3]).read_bytes(); n = struct.unpack_from("<I", raw)[0]; K = [struct.unpack_from("<hhH", raw, 4 + i*6) for i in range(n)]
b = np.frombuffer(raw, "u1", offset=4 + 6*n).reshape(-1, 3).astype(int); w = b[:, 0] << 16 | b[:, 1] << 8 | b[:, 2]; cx, cy = (np.repeat([k[j] for k in K], [k[2] for k in K]) for j in (0, 1))
P = np.c_[(cx + ((w >> 14) + 0.5)/1024)*C, (cy + (((w >> 4) & 1023) + 0.5)/1024)*C]; lv = (w >> 1) & 7; p = shapely.points(P); keep = np.ones(len(P), bool); said = {}


def drop(m, why): said[why] = int((keep & m).sum()); keep[m] = False


inside = lambda G, d=0: np.isin(np.arange(len(P)), np.unique(STRtree(G).query(p, predicate="dwithin", distance=d)[0]) if d else np.unique(STRtree(G).query(p, predicate="intersects")[0]))
road = []; path = []
for f in (ROOT / "public/streets").glob("*.json"):
    d = json.loads(f.read_text())
    if not isinstance(d, dict) or "c" not in d: continue
    for key, e in d["c"].items():
        X, Y = (int(v)*300 for v in key.split(","))
        for x in e.get("h", []): road += [shapely.make_valid(Polygon(a)) for r in x[4] for a in [np.array(r).reshape(-1, 5).cumsum(0)[:, :2]/Q + [X, Y]] if len(a) > 2]
    for l in d.get("l", []):
        if l[0] == "path" and len(l[4]) > 1: path.append(LineString(np.array(l[4]).reshape(-1, 2).cumsum(0)/Q + d["o"]).buffer(l[2]/2 + 0.2))
drop(inside(np.array(road), 0.7), "on a bridge"); drop(inside(np.array(path)), "on a path")
drop(inside(shapely.transform(np.array([r["geometry"] for r in pickle.load(open(f"{sys.argv[2]}/building.pkl", "rb"))]), lambda a: a*[KX, KY]), 0.8), "at or in a house")
pl = [Polygon(np.array(i["q"], float).reshape(-1, 3).cumsum(0)[:, :2]/1e6*[KX, KY]) for i in json.loads((ROOT / "public/bridges.json").read_text())["items"] if i["b"] == 13]
for s in json.loads((ROOT / "public/stops.json").read_text())["stops"]:
    O = np.array([s[1]*KX, s[2]*KY])
    if s[6]: pl.append(Polygon(np.array(s[6][0]).reshape(-1, 2).cumsum(0)/100 + O))
    pl += [shapely.Point(O + np.array(q[:2])/100).buffer(2.4) for q in s[7]]
drop(inside(shapely.make_valid(np.array(pl)), 0.8), "on a platform")
if len(sys.argv) > 5:                                            # water.geojson: a small hole in the water with a street or track over it is a bridge pier
    ways = [LineString(np.array(l["p"])[:, :2] + [12.37*KX, 51.34*KY]) for l in json.load(open(sys.argv[1]))["lines"] if 1 in l.get("f", []) and l["k"] != "path"]; wt = STRtree(ways); isl = []
    for f in json.load(open(sys.argv[5]))["features"]:
        g = shapely.geometry.shape(f["geometry"])
        for q in getattr(g, "geoms", [g]):
            for r in getattr(q, "interiors", []):
                h = Polygon(np.array(r.coords)[:, :2]*[KX, KY])
                if h.area < 400 and len(wt.query(h.centroid, predicate="dwithin", distance=9)): isl.append(h.buffer(1))
    drop(inside(np.array(isl)), "on a bridge pier")
E_, half = [], []
for l in json.load(open(sys.argv[1]))["lines"]:
    if l["k"] not in ("rail", "tram") or l.get("n") == "Südsehne": continue
    for a, c, f in zip(l["p"], l["p"][1:], l["f"]):
        if f != 2 and a[:2] != c[:2]: E_.append([(12.37*KX + q[0], 51.34*KY + q[1]*110540/110574) for q in (a, c)]); half.append(1.75 if l["k"] == "rail" else 1.45)
E_, half = shapely.linestrings(np.array(E_)), np.array(half); i, j = STRtree(E_).query(p, predicate="dwithin", distance=float(CROWN.max()) + 2); room = np.full(len(P), 99.); np.minimum.at(room, i, shapely.distance(p[i], E_[j]) - half[j])
fit = np.searchsorted(CROWN, room, side="right") - 1; drop(fit < 0, "on or over a track"); small = keep & (fit < lv); said["drawn smaller beside a track"] = int(small.sum()); lv = np.minimum(lv, np.maximum(fit, 0))
w = (w & ~14) | (lv << 1); w, cx, cy = w[keep], cx[keep], cy[keep]; keys, first, m = np.unique(np.c_[cx, cy], axis=0, return_index=True, return_counts=True); o = np.lexsort((w, cy, cx)); w = w[o]
Path(sys.argv[4]).write_bytes(struct.pack("<I", len(keys)) + b"".join(struct.pack("<hhH", *map(int, k), int(c)) for k, c in zip(keys, m)) + np.c_[w >> 16, (w >> 8) & 255, w & 255].astype("u1").tobytes()); print(len(P), "->", len(w), said)
