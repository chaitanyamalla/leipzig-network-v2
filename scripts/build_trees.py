#!/usr/bin/env python3
"""Every tree of Leipzig at its real place and height, for the 3D view -> public/trees.bin.

Sources: DGM1/DOM1 (terrain and surface, 1 m) and infrared aerial photos (DOP-CIR), all GeoSN, dl-de/by-2-0;
building outlines from Overture Maps (OpenStreetMap, ODbL) as a pickled list of shapely polygons; streets and tracks from heights.json.
A tree is a top in the difference surface - terrain which is rough (roofs are smooth) and not on a building, bridge or track.
Usage: build_trees.py NPY_DIR CIR_DIR buildings.pkl heights.json public/trees.bin
       CIR_DIR: {E km}_{N km}.jpg, 2000 x 2000 px for each 2 km tile, north up (WMS wms_geosn_dop-cir)
Format: uint32 n; n x (int16 cx, int16 cy, uint16 trees); then 3 bytes per tree, square by square (400 m squares as in index.html):
        x 10 bits, y 10 bits (square/1024), height 3 bits (4, 6.5, 9, 12, 15, 18.5, 22, 26 m), evergreen 1 bit
"""
import glob, json, math, os, pickle, re, struct, sys
from collections import defaultdict
from multiprocessing import Pool
from pathlib import Path
import numpy as np, shapely
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage as nd
from shapely import STRtree
from shapely.geometry import Polygon

NPY, CIR, BLD, HTS, OUT = sys.argv[1:6]
C, KX, KY = 400, 111320*math.cos(51.34*math.pi/180), 110540.0      # as TREE_CHUNK, TREE_KX, TREE_KY in index.html
LV = np.array([4, 6.5, 9, 12, 15, 18.5, 22, 26])
to, back = Transformer.from_crs(4326, 25833, always_xy=True), Transformer.from_crs(25833, 4326, always_xy=True)
ring = json.loads((Path(__file__).resolve().parent.parent / "public/data.json").read_text())["meta"]["boundary"]
city = Polygon(np.array(to.transform(*np.array(ring).T)).T).buffer(0); shapely.prepare(city)
B = shapely.transform(np.array([g for g in pickle.load(open(BLD, "rb")) if g.geom_type in ("Polygon", "MultiPolygon")]), lambda p: np.array(to.transform(*p.T)).T); BT = STRtree(B)
kx = 111320.0*math.cos(math.radians(51.34)); L, W = [], []
for l in json.load(open(HTS))["lines"]:
    q = np.array(to.transform(12.37 + np.array([p[0] for p in l["p"]])/kx, 51.34 + np.array([p[1] for p in l["p"]])/110574.0)).T
    for j, f in enumerate(l["f"]):                               # keep free: railway with its wires, tram tracks, bridges, the middle of streets
        w = {"rail": 3.4, "tram": 2.0, "path": 0}.get(l["k"], 2.2)
        if f == 1: w += 2.5 if l["k"] == "path" else 5
        if f != 2 and w and math.dist(q[j], q[j+1]) > 0.1: L.append(q[j:j+2]); W.append(w)
L = shapely.linestrings(np.array(L)); W = np.array(W); LT = STRtree(L)


def draw(im, g, x0, y0):
    for p in getattr(g, "geoms", [g]): im.polygon([(x - x0, y - y0) for x, y in p.exterior.coords], fill=1, outline=1)


def tile(f):
    a, b = map(int, re.findall(r"_(\d+)_(\d+)\.npy", f)[0]); x0, y0 = a*1000, b*1000; box = shapely.box(x0, y0, x0 + 2000, y0 + 2000)
    if not city.intersects(box) or not os.path.exists(f.replace("dgm1", "dom1")): return []
    h = np.nan_to_num(np.load(f.replace("dgm1", "dom1")) - np.load(f)).clip(0, 60)
    no = Image.new("1", (2000, 2000)); d = ImageDraw.Draw(no)
    for i in BT.query(box): draw(d, B[i].buffer(0.6), x0, y0)
    for i in LT.query(box): draw(d, L[i].buffer(W[i], quad_segs=1), x0, y0)
    no = np.asarray(no)
    m = nd.median_filter(h, 3); s = nd.gaussian_filter(m, 1.1); rough = np.sqrt(np.maximum(nd.uniform_filter(h*h, 5) - nd.uniform_filter(h, 5)**2, 0)); full = nd.uniform_filter((h > 2.5).astype("f4"), 5)
    c = Image.open(f"{CIR}/{a}_{b}.jpg"); c = np.asarray(c).astype("f4")[::-1]; ndvi = nd.uniform_filter((c[..., 0] - c[..., 1])/(c[..., 0] + c[..., 1] + 20), 3)
    peak = np.zeros(h.shape, bool)
    for lo, hi, r in ((3, 7, 2), (7, 13, 3), (13, 99, 4)):       # taller trees stand farther apart
        k = np.hypot(*np.mgrid[-r:r+1, -r:r+1]) <= r + 0.3; peak |= (s >= lo) & (s < hi) & (s == nd.maximum_filter(s, footprint=k))
    y, x = np.where(peak & ~no & (rough > 0.45) & (full > 0.55)); z = s[y, x]; o = np.argsort(-z); taken = defaultdict(list); out = []
    for i in o:                                                  # tallest first, no second trunk within its crown
        r = 2.8 + 0.17*z[i]; X, Y = int(x[i]//8), int(y[i]//8)
        if any((x[i] - p)**2 + (y[i] - q)**2 < r*r for u in (-1, 0, 1) for v in (-1, 0, 1) for p, q in taken[X + u, Y + v]): continue
        taken[X, Y].append((x[i], y[i])); out.append((x0 + x[i] + 0.5, y0 + y[i] + 0.5, z[i]*1.05, ndvi[y[i], x[i]] > 0.24))
    if not out: return []
    out = np.array(out); return out[shapely.contains_xy(city, out[:, 0], out[:, 1])]


if __name__ == "__main__":
    with Pool(4) as p: T = [t for t in p.imap_unordered(tile, sorted(glob.glob(f"{NPY}/dgm1_*.npy"))) if len(t)]
    T = np.concatenate(T); lon, lat = back.transform(T[:, 0], T[:, 1]); X, Y = lon*KX/C, lat*KY/C; cx, cy = np.floor(X).astype(int), np.floor(Y).astype(int)
    lv = abs(T[:, 2][:, None] - LV).argmin(1); w = (((X - cx)*1024).astype(int) << 14) | (((Y - cy)*1024).astype(int) << 4) | (lv << 1) | T[:, 3].astype(int)
    o = np.lexsort((w, cy, cx)); keys, n = np.unique(np.c_[cx, cy][o], axis=0, return_counts=True)
    w = w[o]; raw = np.c_[w >> 16, (w >> 8) & 255, w & 255].astype("u1").tobytes()
    Path(OUT).write_bytes(struct.pack("<I", len(keys)) + b"".join(struct.pack("<hhH", *k, c) for k, c in zip(keys, n)) + raw)
    print(len(T), "trees, evergreen", round(100*T[:, 3].mean(), 1), "%, heights", np.bincount(lv, minlength=8).tolist(), "most in a square", n.max(), "bytes", len(raw))
