#!/usr/bin/env python3
"""scripts/hill.json: the raised banks, terraces and the mound of the Völkerschlachtdenkmal, from the terrain model
(DGM1, 1 m grid, GeoSN, dl-de/by-2-0). build_structures.py adds it to public/bridges.json as ground surfaces.

Usage: build_hill.py NPY_DIR heights.json scripts/hill.json      (inputs as for build_heights.py / build_structures.py)
"""
import json, math, sys
import numpy as np, shapely
from pyproj import Transformer
from scipy import ndimage as nd
from scipy.interpolate import LinearNDInterpolator
from scipy.spatial import Delaunay

LAT0, LON0 = 51.34, 12.37
KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
C = (12.4122, 51.3130); HALF = 270
BASIN = [[12.410426, 51.313357], [12.410388, 51.313403], [12.410399, 51.31346], [12.410983, 51.313896], [12.411032, 51.313906], [12.41108, 51.31391], [12.411123, 51.313903], [12.411171, 51.313886], [12.412722, 51.312954], [12.412174, 51.312538], [12.410426, 51.313357]]      # outline of the water (OpenStreetMap)
#                              # middle and half size of the area
T = Transformer.from_crs(4326, 25833, always_xy=True); cx, cy = (C[0] - LON0)*KX, (C[1] - LAT0)*KY
n = 2*HALF + 1; gx, gy = np.meshgrid(cx + np.arange(n) - HALF, cy + np.arange(n) - HALF)
E, N = T.transform(LON0 + gx/KX, LAT0 + gy/KY); dgm = np.full(E.shape, np.nan)
for e0 in range(int(E.min())//2000*2, int(E.max())//1000 + 1, 2):
    for n0 in range(int(N.min())//2000*2, int(N.max())//1000 + 1, 2):
        a = np.load(f"{sys.argv[1]}/dgm1_{e0}_{n0}.npy", mmap_mode="r"); c, r = (E - e0*1000).astype(int), (N - n0*1000).astype(int)
        m = (c >= 0) & (c < 2000) & (r >= 0) & (r < 2000); dgm[m] = a[r[m], c[m]]
L = json.load(open(sys.argv[2]))["lines"]; roads = [shapely.LineString([p[:2] for p in l["p"]]) for l in L if l["k"] in ("road", "tram") and l["c"] != "service" and math.dist(l["p"][len(l["p"])//2][:2], (cx, cy)) < 700]
near = shapely.distance(shapely.points(gx, gy), shapely.union_all(roads))
# the banks and the mound: everything high that hangs together with the monument
lab, _ = nd.label((dgm > 143.95) & (near > 7)); mon = ((12.41325 - LON0)*KX, (51.31226 - LAT0)*KY); i = lab[int(round(mon[1] - gy[0, 0])), int(round(mon[0] - gx[0, 0]))]
yy, xx = np.ogrid[-34:35, -34:35]; disc = yy*yy + xx*xx <= 34*34
body = lab == i; whole = nd.binary_fill_holes(nd.binary_erosion(nd.binary_dilation(body, disc), disc)) | body
# street level: the open ground around them, carried on smoothly below them
known = ~nd.binary_dilation(whole, iterations=9) & (dgm < 144) & np.isfinite(dgm)
F, W = np.where(known, dgm, 0.0), known*1.0; base = np.full(dgm.shape, np.nan)
for sg in (6, 14, 30, 60, 120): f, w = nd.gaussian_filter(F, sg), nd.gaussian_filter(W, sg); m = np.isnan(base) & (w > 0.12); base[m] = f[m]/w[m]
base = nd.gaussian_filter(np.where(np.isnan(base), np.nanmean(base), base), 12); z = nd.gaussian_filter(dgm, 0.7) - base
body = whole & (z > 0.35); print("area m2", body.sum(), "street level", np.round(np.percentile(base[whole], [2, 50, 98]), 1), "top", round(z[body].max(), 1))
z = np.minimum(z, 10.7)                                           # the monument itself is a model of its own and stands on this platform
soft = nd.distance_transform_edt(~body); z = np.where(body, z, np.clip(z, 0, None)*np.clip(1 - soft/4, 0, 1)*(near > 5)); z[z < 0.12] = 0
z[shapely.contains_xy(shapely.Polygon([((a - LON0)*KX, (b - LAT0)*KY) for a, b in BASIN]).buffer(1.2), gx, gy)] = 0      # the water itself
print("rows N>S, every 25 m"); [print(" ".join("%4.1f" % z[r, c] for c in range(0, n, 25))) for r in range(n - 1, -1, -25)]
# as few triangles as possible: add the worst point until everything is within 22 cm (5 cm beside the banks, so that nothing hangs over the water)
zone = nd.binary_dilation(z > 0, iterations=3); P = [(r, c) for r in range(0, n, 60) for c in range(0, n, 60)]; idx = np.argwhere(zone)
for _ in range(60):
    pts = np.array(P); f = LinearNDInterpolator(Delaunay(pts), z[pts[:, 0], pts[:, 1]]); err = np.zeros_like(z); err[zone] = abs(np.nan_to_num(f(idx)) - z[zone])
    pk = (err > np.where(z > 0.3, 0.22, 0.05)) & (err == nd.maximum_filter(err, 7)); new = np.argwhere(pk)
    if not len(new): break
    P += [tuple(q) for q in new]
pts = np.array(P); D = Delaunay(pts); zz = z[pts[:, 0], pts[:, 1]]; V, idv, out = [], {}, {"hill": [], "walk": []}
for t in D.simplices:
    if zz[t].max() < 0.05 or z[tuple(np.round(pts[t].mean(0)).astype(int))] == 0: continue
    q = np.c_[pts[t][:, 1], pts[t][:, 0], zz[t]]; nrm = np.cross(q[1] - q[0], q[2] - q[0])
    if nrm[2] < 0: t = t[::-1]; nrm = -nrm
    m = pts[t].mean(0); flat = (gx[0, 0] + m[1] - mon[0])*0.68 - (gy[0, 0] + m[0] - mon[1])*0.73 < 30 and nrm[2]/np.linalg.norm(nrm) > 0.985 and zz[t].min() > 0.8
    out["walk" if flat else "hill"].append([int(v) for v in t])
res = []
for tag, tr in out.items():
    ids = sorted({v for t in tr for v in t}); at = {v: i for i, v in enumerate(ids)}
    res.append({"c": tag, "v": [[round(float(gx[0, 0] + pts[v][1]), 2), round(float(gy[0, 0] + pts[v][0]), 2), round(float(zz[v]), 2)] for v in ids], "t": [at[v] for t in tr for v in t]})
json.dump({"source": "GeoSN, dl-de/by-2-0", "items": res}, open(sys.argv[3], "w"), separators=(",", ":")); print({k: len(v) for k, v in out.items()}, "points", len(P))
