#!/usr/bin/env python3
"""public/bridges.json from measured heights: cuttings, embankments, bridges, piers and tunnel mouths as pieces for the page.

Usage: build_structures.py heights.json water.json public/tracks.json public/bridges.json base.npz NPY_DIR water.geojson
(base.npz: the street level build_heights.py measured against; NPY_DIR: the terrain tiles)
(heights.json from build_heights.py; water.json: any bridges.json with the b 4 water pieces from build_bridges.py)

Items {"k": kind, "b": type, "w": width m, "q": points}; q is delta coded: [lon, lat, z, dlon, dlat, dz, ...] in 1e-6 degrees / 2 cm.
  b 1 deck (h 1: heights only, part of a slab)   b 4 water           b 6 wall {u: under a slab, f: railing}    b 7 slab {q, t, e: edges, f: railing}
  b 8 height profile of a line                   (the ground opens wherever a b 11 surface is low)            b 10 tunnel mouth {a: direction, t: tracks of a portal, metres beside its middle}
  b 11 ground surface {q, t, c: rail | tram | road | path | bank | wall | hill | walk}, low or high                                  b 12 piers {q: tops, d: feet, a: directions}
  b 13 railway platform {q: outline at track height, t}      b 14 railing {q: its foot}: only along outer edges with a drop beside them, never across a way
  b 16 merged bridge body {q: its top, t, e: its edges with their height, f: railing}; the decks (b 1) in it carry m 1
  b 18 steel truss arch over a bridge {q: its two ends in the middle of the street, w, r: height of the top chord}
  b 17 wall between two levels of ground {q: its top, d: its foot, c: wall | bank, f: railing}
  b 15 open entrance of an underground station {q: top step and far end, w, n: stop, l: lanes [s | e, width] from left to right}, drawn by public/stations3d.js
"""
import heapq, json, math, os, sys
from collections import defaultdict, Counter
import numpy as np, shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely import LineString, Point, Polygon, STRtree, box
import shapely.affinity, shapely.ops
from shapely.ops import unary_union

LAT0, LON0 = 51.34, 12.37
KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
H = [l for l in json.load(open(sys.argv[1]))["lines"] if l.get("n") != "Südsehne"];          # (that railway is long gone)
W0 = json.load(open(sys.argv[2])); T = json.load(open(sys.argv[3]))
OMT = {"motorway": 13, "trunk": 12, "primary": 11, "secondary": 9.5, "tertiary": 8, "service": 4.2}
WALK = {"primary": 2.8, "secondary": 2.6, "tertiary": 2.4, "service": 0, "motorway": 0, "trunk": 0}
width = lambda l: {"rail": 4.4, "tram": 3.0}.get(l["k"]) or ((3.0 if l["c"] != "steps" else 2.4) if l["k"] == "path" else OMT.get(l["c"], 6.5) + 2*WALK.get(l["c"], 2.1))
LOW, HIGH, STEPV = -0.02, 0.02, 26.0
polys = lambda g: [] if g.is_empty else [g] if g.geom_type == "Polygon" else [q for q in getattr(g, "geoms", []) if q.geom_type == "Polygon" and q.area > 0.5]


def cut(q):
    """triangles of a polygon; a few awkward shapes need cleaning first"""
    for g in (q, shapely.set_precision(q, 0.02), q.buffer(0.03).buffer(-0.03).simplify(0.05), q.buffer(-0.05).simplify(0.1)):
        try: return [t for w in polys(g) for t in shapely.constrained_delaunay_triangles(w).geoms]
        except shapely.errors.GEOSException: pass
    print("skipped a piece of", round(q.area, 1), "m2"); return []


def enc(pts):
    out, a = [], (0, 0, 0)
    for p in pts:
        c = (round((LON0 + p[0]/KX)*1e6), round((LAT0 + p[1]/KY)*1e6), round((p[2] if len(p) > 2 else 0)*50)); out += [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; a = c
    return out


# ---- open entrances of the underground stations, measured in the aerial photo (GeoSN DOP): the page draws their stairs and escalators
# (name of the stop, middle of the top step, middle of the far end, clear width, depth, lanes from left to right looking down: s stairs, e escalator, with their widths)
ENT = [("Leipzig Hbf (tief)", (12.379542, 51.344401), (12.379432, 51.344447), 2.5, 4.9, [("s", 2.5)]),
       ("Leipzig Hbf (tief)", (12.379443, 51.344309), (12.379325, 51.344358), 3.2, 4.9, [("s", 1.7), ("e", 1.5)]),
       ("Leipzig Hbf (tief)", (12.379342, 51.344217), (12.379232, 51.344258), 2.5, 4.9, [("s", 2.5)]),
       ("Leipzig Hbf (tief)", (12.379082, 51.344042), (12.379075, 51.344129), 7.6, 4.9, [("s", 2.4), ("e", 1.5), ("e", 1.5), ("s", 2.2)]),
       ("Leipzig Markt", (12.374344, 51.341058), (12.374571, 51.341064), 6.0, 6.0, [("e", 1.5), ("s", 3.0), ("e", 1.5)])]
for e in range(len(ENT)):
    n, a, b, w, d, lanes = ENT[e]; a, b = [((x - LON0)*KX, (y - LAT0)*KY) for x, y in (a, b)]; L = math.dist(a, b); u = ((b[0] - a[0])/L, (b[1] - a[1])/L)
    ENT[e] = (n, a, b, w, d, lanes, L, lambda t, v, a=a, u=u: (a[0] + u[0]*t - u[1]*v, a[1] + u[1]*t + u[0]*v))
    box_ = Polygon([ENT[e][7](t, v) for t, v in ((-0.5, -w/2), (L + 1, -w/2), (L + 1, w/2), (-0.5, w/2))]).buffer(1.0)
    for l in H:                                                  # the mapped stairs in it are no ramps of their own
        if l["k"] == "path" and l["c"] == "steps" and box_.intersects(LineString([p[:2] for p in l["p"]])):
            l["f"] = [2]*len(l["f"])
            for p in l["p"]: p[2] = 0.0

# less than 35 cm off the street does not count: such a line lies on the street, and leaves it from there without a step
for l in H:
    for p in l["p"]: a = abs(p[2]); p[2] = 0.0 if a <= 0.35 else math.copysign(2*(a - 0.35) if a < 0.7 else a, p[2])

# ---- where railway tracks go underground (City Tunnel): the ramp runs down to the portal, both tracks at the same depth
key = lambda p: (round(p[0], 1), round(p[1], 1))
deep = set()                                                     # long railway tunnels: their inside has no height of its own
for li, l in enumerate(H):
    if l["k"] == "rail" and 2 in l["f"] and all(abs(p[2]) < 0.01 for p, f in zip(l["p"], l["f"]) if f == 2): deep |= {(li, j) for j, f in enumerate(l["f"]) if f == 2}
PORTAL, RAMP = -5.9, 150.0
near_n = defaultdict(list); inner = {key(q) for li, j in deep for q in H[li]["p"][j:j+2]}; portal = []
for li, l in enumerate(H):
    if l["k"] == "rail":
        for j in range(len(l["p"]) - 1):
            if l["f"][j] == 0: a, b = l["p"][j], l["p"][j+1]; near_n[key(a)].append((a, b)); near_n[key(b)].append((b, a))
for n in inner & set(near_n):                                    # the next points outside lie deep: a portal
    out_ = [q for p, q in near_n[n] if math.dist(p[:2], q[:2]) > 0.05]
    if not [q for q in out_ if q[2] < -2.5] and not any(b[2] < -2.5 for q in out_ for _, b in near_n[key(q)]): continue
    todo, seen = [(0.0, n)], {}                                  # how high the tracks lie where the ramp ends: street level, or a railway embankment
    while todo:
        todo.sort(); d, m = todo.pop(0)
        if m not in seen and d <= RAMP: seen[m] = d; todo += [(d + math.dist(p[:2], q[:2]), key(q)) for p, q in near_n[m]]
    end_ = max([0.0] + [p[2] for m, d in seen.items() if d > RAMP - 25 for p, _ in near_n[m]])
    o = max(out_, key=lambda q: math.dist(q[:2], n)); todo, seen = [(0.0, n)], {}
    while todo:
        todo.sort(); d, m = todo.pop(0)
        if m in seen or d > RAMP: continue
        seen[m] = d
        for p, q in near_n[m]:
            z = PORTAL + (end_ - PORTAL)*d/RAMP; p[2] = min(p[2], z); todo.append((d + math.dist(p[:2], q[:2]), key(q)))
    far = max((m for m, d in seen.items() if d < 22), key=lambda m: seen[m]); a = math.atan2(n[1] - far[1], n[0] - far[0])          # looking into the tunnel
    portal.append((*n, a, min(p[2] for p, _ in near_n[n])))
print("portals", [(round(LON0 + x/KX, 5), round(LAT0 + y/KY, 5), round(a, 2), round(z, 1)) for x, y, a, z in portal])

# ---- the terrain (dgm1) and what stands on it (dom1), measured
from pyproj import Transformer
from scipy import ndimage as nd
import contourpy
b_ = np.load(sys.argv[5]); G_0, gx0, gy0, GS = b_["G"], float(b_["gx0"]), float(b_["gy0"]), float(b_["GS"]); UTM = Transformer.from_crs(4326, 25833, always_xy=True); tl_ = {}
def dgm(P, layer="dgm1"):                                                  # height above the street level that build_heights.py uses (base.npz)
    P = np.asarray(P, float).reshape(-1, 2); E_, N_ = UTM.transform(LON0 + P[:, 0]/KX, LAT0 + P[:, 1]/KY); out = np.full(len(P), np.nan); tx, ty = (E_//2000).astype(int)*2, (N_//2000).astype(int)*2
    for a, b in set(zip(tx.tolist(), ty.tolist())):
        if (layer, a, b) not in tl_: f = f"{sys.argv[6]}/{layer}_{a}_{b}.npy"; tl_[layer, a, b] = np.load(f, mmap_mode="r") if os.path.exists(f) else None
        if tl_[layer, a, b] is None: continue
        m = (tx == a) & (ty == b); y, x = N_[m] - b*1000 - .5, E_[m] - a*1000 - .5; y0, x0 = max(0, int(y.min()) - 1), max(0, int(x.min()) - 1); out[m] = nd.map_coordinates(np.asarray(tl_[layer, a, b][y0:int(y.max()) + 3, x0:int(x.max()) + 3]), [y - y0, x - x0], order=1, mode="nearest")
    c, r = (P[:, 0] - gx0)/GS, (P[:, 1] - gy0)/GS; i, j = r.astype(int).clip(0, G_0.shape[0] - 2), c.astype(int).clip(0, G_0.shape[1] - 2); u, v = r - i, c - j
    return np.nan_to_num(out - (G_0[i, j]*(1 - u)*(1 - v) + G_0[i+1, j]*u*(1 - v) + G_0[i, j+1]*(1 - u)*v + G_0[i+1, j+1]*u*v))

# ---- footbridges that are only in the map: where the surface model shows nothing above the ground, the path and its ramps stay on the ground
def ghosts():
    pk = lambda p: (round(p[0], 1), round(p[1], 1)); at = defaultdict(list); gone = set(); n = 0
    for li, l in enumerate(H):
        if l["k"] == "path":
            for i, p in enumerate(l["p"]): at[pk(p)].append((li, i))
    for li, l in enumerate(H):
        if l["k"] != "path": continue
        j = 0
        while j < len(l["f"]):
            if l["f"][j] != 1: j += 1; continue
            k = j
            while k + 1 < len(l["f"]) and l["f"][k+1] == 1: k += 1
            P = np.array([p[:3] for p in l["p"][j:k+2]], float); s_ = np.r_[0, np.cumsum(np.hypot(*np.diff(P[:, :2], axis=0).T))]; a = j; j = k + 1
            if s_[-1] < 8 or P[:, 2].max() < 2.4: continue
            u = np.arange(1, s_[-1] - 1, 1.0); V = np.c_[np.interp(u, s_, P[:, 0]), np.interp(u, s_, P[:, 1])]; d_ = np.gradient(V, axis=0) if len(V) > 1 else np.array([[1., 0]]); d_ /= np.maximum(np.hypot(*d_.T), 1e-6)[:, None]; g_ = dgm(V)
            up = np.max([dgm(V + np.c_[-d_[:, 1], d_[:, 0]]*o, "dom1") - g_ for o in (-2, -1, 0, 1, 2)], axis=0)
            if np.median(up) > 1.3 or np.median(g_) > P[:, 2].max() - 1.5: continue
            n += 1; todo = [(li, i, 0.0) for i in range(a, k + 2)]
            while todo:                                          # and the ramps that lead to it
                x, i, w = todo.pop()
                if (x, i) in gone or w > 90: continue
                gone.add((x, i)); q = H[x]
                for x2, i2 in at[pk(q["p"][i])]: todo.append((x2, i2, w))
                for i2, e in ((i - 1, i - 1), (i + 1, i)):
                    if 0 <= i2 < len(q["p"]) and (q["f"][e] != 1 or x == li and a <= e <= k) and abs(q["p"][i2][2]) > 0.05: todo.append((x, i2, w + math.dist(q["p"][i][:2], q["p"][i2][:2])))
    out = []
    for li, l in enumerate(H):
        if l["k"] != "path" or not any((li, i) in gone for i in range(len(l["p"]))): out.append(l); continue
        run = [0]
        for i in range(1, len(l["p"]) + 1):
            if i == len(l["p"]) or (li, i - 1) in gone and (li, i) in gone:
                if len(run) > 1: out.append({**l, "p": [l["p"][x] for x in run], "f": [l["f"][x] for x in run[:-1]], "b": [l["b"][x] for x in run]})
                run = []
            if i < len(l["p"]): run.append(i)
    print("footbridges that do not exist", n, flush=True); return out
assert all(len(l["b"]) == len(l["p"]) for l in H)
H[:] = ghosts()

# paths on a bridge that the map draws as plain paths: they start and end at street level, dip in between, but the surface scan shows street level all the way: they run on the deck
def deck_paths():
    n = 0; done = set()
    for l in H:
        if l["k"] != "path" or l["c"] == "steps": continue
        P = l["p"]; i = 1
        while i < len(P) - 1:
            if P[i][2] > -0.05: i += 1; continue
            j = i
            while j < len(P) - 1 and P[j][2] <= -0.05: j += 1
            if P[i-1][2] > -0.1 and P[j][2] > -0.1 and min(p[2] for p in P[i:j]) < -0.8 and 2 not in l["f"][i-1:j]:
                t = LineString([p[:2] for p in P[i-1:j+1]]); V = np.array([t.interpolate(s_).coords[0] for s_ in np.arange(1, t.length, 1.0)]); lo, up = dgm(V), dgm(V, "dom1")
                if (lo < -2).sum() >= 4 and np.mean(up > -0.9) > 0.97 and np.mean(abs(up[lo < -2]) < 1.3) > 0.8:
                    for p in P[i:j]: p[2] = 0.0; done.add(key(p))
                    n += 1
            i = j + 1
    for l in H:
        if l["k"] == "path" and l["c"] != "steps":
            for p in l["p"]:
                if key(p) in done: p[2] = 0.0
    print("paths put on their deck", n, flush=True)
deck_paths()

# ---- one street, one height: tram tracks, paths and pavements that lie in or right beside a street share its height
# (the surface model often shows a passing tram or a railing instead of the track, which put one track metres above the other)
def share(kinds, refs, reach, pick=None, fade=50.0, off=4.5, most=4.5, least=0.0, name=False):
    """vertices of `kinds` take the height of the parallel line of `refs` they lie on; the correction fades out along the line"""
    R = [(p, q, l) for l in H if l["k"] in refs for p, q, f in zip(l["p"], l["p"][1:], l["f"]) if f != 2 and math.dist(p[:2], q[:2]) > 0.3]
    g = shapely.linestrings(np.array([[p[:2], q[:2]] for p, q, _ in R])); za, zb = np.array([p[2] for p, _, _ in R]), np.array([q[2] for _, q, _ in R]); ln = shapely.length(g)
    di = np.array([[q[0] - p[0], q[1] - p[1]] for p, q, _ in R])/ln[:, None]; lim = np.array([reach(l) for _, _, l in R]); own = np.array([id(l) for _, _, l in R]); t = STRtree(g)
    V = [(l, i) for l in H if l["k"] in kinds for i in range(len(l["p"])) if 2 not in l["f"][max(0, i-1):i+1]]
    pt = shapely.points(np.array([l["p"][i][:2] for l, i in V])); a, b = t.query(pt, predicate="dwithin", distance=float(lim.max())); d = shapely.distance(pt[a], g[b])
    dv = np.array([np.subtract(l["p"][min(i + 1, len(l["p"]) - 1)][:2], l["p"][max(i - 1, 0)][:2]) for l, i in V], float); dv /= np.maximum(np.hypot(*dv.T), 0.01)[:, None]
    z = np.array([l["p"][i][2] for l, i in V]); zr = za[b] + (zb[b] - za[b])*np.clip(shapely.line_locate_point(g[b], pt[a])/ln[b], 0, 1)
    ok = (d < lim[b]) & (abs((dv[a]*di[b]).sum(1)) > 0.9) & ((abs(zr - z[a]) < most) | (abs(zr - z[a]) < off) & (zr < -1.2) & (np.array([1 not in l["f"][max(0, i-1):i+1] for l, i in V])[a])) & (own[b] != np.array([id(l) for l, _ in V])[a])
    ok &= d >= least
    if name: na, nb_ = np.array([l.get("n") or "?" for l, _ in V]), np.array([l.get("n") or "-" for _, _, l in R]); ok &= na[a] == nb_[b]
    src = {}
    for i, zz, dd in sorted(zip(a[ok], zr[ok], d[ok]), key=lambda q: q[2]): src.setdefault(int(i), float(pick(z[i], zz) if pick else zz))
    nk = lambda l, i: (l["k"], round(l["p"][i][0], 1), round(l["p"][i][1], 1)); adj = defaultdict(list)
    for l in H:
        if l["k"] in kinds:
            for i in range(len(l["p"]) - 1): w = math.dist(l["p"][i][:2], l["p"][i+1][:2]); adj[nk(l, i)].append((nk(l, i+1), w)); adj[nk(l, i+1)].append((nk(l, i), w))
    best = {}
    for i, zz in src.items(): k = nk(*V[i]); best.setdefault(k, (0.0, zz - z[i]))
    q = [(0.0, k, v[1]) for k, v in best.items()]; heapq.heapify(q); done = {}
    while q:
        w, k, dz = heapq.heappop(q)
        if k in done: continue
        done[k] = dz*(1 - w/fade)
        for m, e in adj[k]:
            if m not in done and w + e < fade: heapq.heappush(q, (w + e, m, dz))
    n = 0
    for l, i in V:
        dz = done.get(nk(l, i), 0); n += abs(dz) > 0.35; l["p"][i][2] = l["p"][i][2] + dz
    print("one height:", "/".join(kinds), "to", "/".join(refs), "corrected points", n)
rw = lambda l: OMT.get(l["c"], 6.5)/2
# carriageways whose asphalt touches are one street: a tree or a van over one of them in the scan must not lift it (more than 3.2 m: one really lies above the other)
# and the two directions of one street, with the tracks between them, lie at one height
MAIN = ("primary", "secondary", "tertiary")
for _ in range(2): share(("road",), ("road",), lambda l: 15.0 if l["c"] in MAIN else 0, lambda z, r: (z + r)/2, off=3.2, most=3.2, least=4.0, name=True)
for _ in range(2): share(("road",), ("road",), lambda l: rw(l) + 2.5, lambda z, r: z if abs(z) <= abs(r) else r, off=3.2, most=3.2, least=0.8)
share(("tram",), ("road",), lambda l: rw(l) + 0.6)
share(("tram",), ("tram",), lambda l: 4.6, lambda z, r: z if abs(z) <= abs(r) else r)
share(("path",), ("road",), lambda l: rw(l) + 3.5, off=9.0)         # the pavement of an underpass: the scan shows the ground above its wall
share(("path",), ("tram",), lambda l: 3.5)

# connected low bumps that never become a real bridge, embankment or cutting (1.6 m) are plain street level
kf_ = [(l["k"] not in ("path", "road") or f == 1 or (f == 2 or l["k"] == "road") and min(p[2], q[2]) < -0.5) for l in H for p, q, f in zip(l["p"], l["p"][1:], l["f"]) if p[2] or q[2]]
q_ = [(p, q) for l in H for p, q in zip(l["p"], l["p"][1:]) if p[2] or q[2]]
g_ = shapely.linestrings(np.array([[p[:2], q[:2]] for p, q in q_])); a_, b_ = STRtree(g_).query(g_, predicate="dwithin", distance=6)
n_, lab = connected_components(coo_matrix((np.ones(len(a_)), (a_, b_)), shape=(len(q_),)*2), directed=False)
top_ = np.zeros(n_); np.maximum.at(top_, lab, np.array([max(abs(p[2]), abs(q[2])) for p, q in q_]))
# only paths and streets, and no bridge or tunnel among them (a street or square that slopes, a passage through houses, a hill in a park): up to 3 m
big_ = np.zeros(n_, bool); np.logical_or.at(big_, lab, np.array(kf_)); top_[~big_ & (top_ < 3.0)] = 0
flat_ = np.where(top_[lab] < 1.6)[0]; print("flattened km", round(shapely.length(g_[flat_]).sum()/1000, 1), "areas", int((top_ < 1.6).sum()))
for i in flat_: q_[i][0][2] = q_[i][1][2] = 0.0

# the same for streets and tram tracks among themselves: a bridge whose deck lies level with the street (cars and trams in the scan lift single lanes a little),
# even if stairs or a ramp beside it go deep; its pavements and the short footways from it to a lift or stairs are level too
def level_decks():
    Q = [(p, q, f) for l in H if l["k"] in ("road", "tram") for p, q, f in zip(l["p"], l["p"][1:], l["f"]) if f != 2 and (p[2] or q[2]) and math.dist(p[:2], q[:2]) > 0.05]
    if not Q: return
    g = shapely.linestrings(np.array([[p[:2], q[:2]] for p, q, _ in Q])); a, b = STRtree(g).query(g, predicate="dwithin", distance=6)
    n, lab = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(len(Q),)*2), directed=False); top = np.zeros(n); np.maximum.at(top, lab, np.array([max(abs(p[2]), abs(q[2])) for p, q, _ in Q]))
    on = np.zeros(n, bool); np.logical_or.at(on, lab, np.array([f == 1 for *_, f in Q])); sel = np.flatnonzero((top[lab] < 1.6) & on[lab]); zero = {key(p) for i in sel for p in Q[i][:2]}
    for i in sel:
        for p in Q[i][:2]: p[2] = 0.0
    R = STRtree(g[sel]); m = 0; flat_p = set()
    for l in H:
        if l["k"] != "path": 
            for p in l["p"]:
                if key(p) in zero: p[2] = 0.0
            continue
        j = 0
        while j < len(l["f"]):
            k = j
            while k + 1 < len(l["f"]) and l["f"][k+1] == l["f"][j]: k += 1
            P = l["p"][j:k+2]; t = LineString([p[:2] for p in P]); v = [p[2] for p in P]
            if l["c"] != "steps" and l["f"][j] != 2 and max(v) > 0.05 and max(v) < 3.2 and min(v) > -0.7 and t.length < 90 and len(R.query(t, predicate="dwithin", distance=13)) and (l["f"][j] == 1 and t.length < 30 or np.mean([len(R.query(Point(p[:2]), predicate="dwithin", distance=16)) > 0 for p in P]) > 0.6): flat_p |= {key(p) for p in P}; m += 1
            j = k + 1
    for l in H:                                                  # and longer footways that rise a little where they pass over it
        P = l["p"]; j = 0
        while l["k"] == "path" and l["c"] != "steps" and j < len(P):
            if abs(P[j][2]) < 0.02: j += 1; continue
            k = j
            while k + 1 < len(P) and abs(P[k+1][2]) >= 0.02: k += 1
            v = [p[2] for p in P[j:k+1]]
            if max(v) < 1.6 and min(v) > -0.7 and np.mean([len(R.query(Point(p[:2]), predicate="dwithin", distance=16)) > 0 for p in P[j:k+1]]) > 0.6: flat_p |= {key(p) for p in P[j:k+1]}; m += 1
            j = k + 1
    for l in H:
        if l["k"] == "path":
            for p in l["p"]:
                if key(p) in flat_p and -0.7 < p[2] < 3.2: p[2] = 0.0
    print("bridges level with the street", len({lab[i] for i in sel}), "km", round(shapely.length(g[sel]).sum()/1000, 1), "footways", m, flush=True)
level_decks()

# ---- edges
E = []                                                           # (line, j, a, b, flag, za, zb)
for li, l in enumerate(H):
    l["w"] = width(l); P = l["p"]; bk = np.array(l["b"], float)   # measured slopes, evened out along the line
    if len(bk) > 2:
        m = np.pad(bk, ((3, 3), (0, 0)), mode="edge"); bk = np.median(np.stack([m[t:t + len(bk)] for t in range(7)]), axis=0)
    l["b"] = bk.tolist()
    for j, (a, b) in enumerate(zip(P, P[1:])):
        if math.dist(a[:2], b[:2]) > 0.05: E.append((li, j, a, b, l["f"][j]))
geo = shapely.linestrings(np.array([[e[2][:2], e[3][:2]] for e in E])); tree = STRtree(geo)
hw = np.array([H[e[0]]["w"]/2 for e in E]); kd = np.array([H[e[0]]["k"] for e in E]); fl = np.array([e[4] for e in E])
zm = np.array([(e[2][2] + e[3][2])/2 for e in E]); dp = np.array([(e[0], e[1]) in deep for e in E])
ZA = np.array([e[2][2] for e in E]); ZB = np.array([e[3][2] for e in E]); LEN = np.maximum(shapely.length(geo), 0.01)
strip = lambda i, m=0.0: shapely.buffer(geo[i], hw[i] + m, cap_style="flat")
body = (fl != 1) & ~dp
low = np.where(body & (zm < LOW) & ~((fl == 2) & (kd == "path")))[0]; high = np.where(body & (zm > HIGH) & (fl == 0))[0]
flat = np.where((fl != 1) & (fl != 2) & (abs(zm) <= 0.02))[0]
print("edges", len(E), "low", len(low), "high", len(high), flush=True)
items = [dict(k="water", b=4, w=it["w"], q=enc([((p[0] - LON0)*KX, (p[1] - LAT0)*KY, p[2]) for p in it["p"]])) for it in W0["items"] if it["b"] == 4]


def thin(p, tol=0.04, tz=0.04):
    out = [p[0]]; i = 0
    while i < len(p) - 1:
        j = i + 1
        while j + 1 < len(p) and math.dist(p[i][:2], p[j+1][:2]) < 90:
            a, b = p[i], p[j+1]; L = math.dist(a[:2], b[:2]) or 1
            if any(abs((b[0] - a[0])*(q[1] - a[1]) - (b[1] - a[1])*(q[0] - a[0]))/L > tol or abs(a[2] + (b[2] - a[2])*math.dist(a[:2], q[:2])/L - q[2]) > tz for q in p[i+1:j+1]): break
            j += 1
        out.append(p[j]); i = j
    return out


# railway platforms (build_platforms.py): the ground stays level below them
PLF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "platforms.json")
PLF = [q for r in json.load(open(PLF))["rail"] for q in polys(shapely.make_valid(Polygon([((x - LON0)*KX, (y - LAT0)*KY) for x, y in r])))] if os.path.exists(PLF) else []
PLF = [w for q in PLF for w in polys(q.buffer(2.6, join_style="mitre").buffer(-2.6, join_style="mitre").simplify(0.1)) if w.area > 1]      # without the notch around a lift
PLT = STRtree(PLF)
areas = lambda g: unary_union(list(polys(g)))                    # areas only, no stray lines
def closed(g, keep):                                             # without small holes; larger ones are closed too where nothing lies in them at street level
    return unary_union([Polygon(q.exterior, [r for r in q.interiors if (a := Polygon(r).area) > 45 and (a > 400 or keep.intersects(Polygon(r)))]) for q in polys(g) if q.area > 30])
def surface(sel, sign, cell):
    """floor/top of all low (high) lines as one surface, the slopes to street level around it, and what is left as walls"""
    s = shapely.buffer(geo[sel], hw[sel] + 0.35, cap_style="flat", join_style="mitre")
    ends = shapely.buffer(geo[sel], np.minimum(hw[sel], 2.6), quad_segs=2)                    # round joints between edges
    core = unary_union([unary_union(list(s)), unary_union(list(ends))])
    rl = sel[kd[sel] == "rail"]
    if len(rl) > 1: core = core.union(unary_union(list(shapely.buffer(geo[rl], 2.2, quad_segs=1))).buffer(5.5, quad_segs=2).buffer(-5.7, quad_segs=2))       # gravel between the tracks of a yard
    if len(rl): core = unary_union([core] + [PLF[i].buffer(0.4, quad_segs=1) for i in np.unique(PLT.query(shapely.buffer(geo[rl], 2.4), predicate="intersects")[1])])
    core = core.buffer(1.8, quad_segs=2).buffer(-1.8, quad_segs=2)
    # what must stay free: things on street level (and on the other side of it)
    other = np.concatenate([flat, high if sign < 0 else low]); od = other[shapely.dwithin(geo[other], core, 14)] if len(other) < 1 else other[np.unique(tree_other(other, core))]
    keep = unary_union(list(shapely.buffer(geo[od], hw[od] + 0.3, cap_style="flat")))
    core = core.difference(keep.difference(unary_union(list(shapely.buffer(geo[sel], np.minimum(hw[sel], 2.4), cap_style="flat")))))
    if sign > 0:                                                 # a yard on a bank stays open above the ramps and cuttings in it
        cutg = [OL.g[i] for i in OL.t.query(core, predicate="intersects")]
        if cutg: core = areas(core.difference(unary_union(cutg).difference(unary_union(list(shapely.buffer(geo[sel], np.minimum(hw[sel], 2.2), cap_style="flat"))))))
    core = closed(core.simplify(0.4), keep)
    ctree = STRtree(geo[sel])
    def height(x, y):
        x, y = np.asarray(x), np.asarray(y); p = shapely.points(x, y); i = sel[ctree.nearest(p)]; u = shapely.line_locate_point(geo[i], p)/LEN[i]
        return ZA[i] + (ZB[i] - ZA[i])*u, i
    # slopes: as wide as measured
    B = []
    stairs = set(sel[PLT.query(geo[sel], predicate="dwithin", distance=4)[0]].tolist()) if PLF else set()
    for i in sel:
        if kd[i] == "path" and i in stairs: continue             # stairs and ramps of a station stand on walls
        li, j, a, b, _ = E[i]; d = math.dist(a[:2], b[:2]); nx, ny = -(b[1] - a[1])/d, (b[0] - a[0])/d; bk = H[li]["b"]
        for si, sg in enumerate((1, -1)):
            w = []
            for q, z in ((bk[j][si], abs(a[2])), (bk[j+1][si], abs(b[2]))):
                w.append(z*1.5 if q >= 14 else 0 if q*1.0 < z*0.45 or (q <= 1 and z > 1) else min(max(q, z*0.9), 10))
            if max(w) < 0.3: continue
            h0 = hw[i]*0.9; B.append(Polygon([(a[0] + nx*sg*h0, a[1] + ny*sg*h0), (b[0] + nx*sg*h0, b[1] + ny*sg*h0), (b[0] + nx*sg*(hw[i] + 0.3 + w[1]), b[1] + ny*sg*(hw[i] + 0.3 + w[1])), (a[0] + nx*sg*(hw[i] + 0.3 + w[0]), a[1] + ny*sg*(hw[i] + 0.3 + w[0]))]))
    slopes = unary_union([q.buffer(0.3, quad_segs=1) for q in B if q.is_valid]).buffer(2, quad_segs=2).buffer(-2.6, quad_segs=2).buffer(0.6, quad_segs=2).difference(keep) if B else Polygon()
    allp = unary_union([core, slopes]); allp = closed(allp.simplify(0.6), keep)
    core = core.intersection(allp); out = []; whole, frame = allp, cell.boundary; shapely.prepare(frame)
    seg = lambda g: shapely.segmentize(g, STEPV)
    bound = allp.boundary; shapely.prepare(bound); dcore = core; shapely.prepare(dcore); core, allp = core.intersection(cell), allp.intersection(cell)
    def fit(g, zf):                                              # corners where the height bends, and only there
        res = []
        for q in polys(g):
            rg = []
            for ring in (q.exterior, *q.interiors):
                c = shapely.get_coordinates(shapely.segmentize(ring, 7.0)); z = zf(c); k = thin([(*a, float(b)) for a, b in zip(c, z)], 0.03, 0.045); rg.append([a[:2] for a in k] if len(k) > 3 else c)
            w = Polygon(rg[0], rg[1:]); res.append(w if w.is_valid else shapely.make_valid(w))
        return unary_union([a for w in res for a in polys(w)]) if res else Polygon()
    def mesh(g, zf, tag):
        for q in polys(g):
            tr = [t for t in cut(q) if t.area > 0.005]
            if not tr: continue
            v, idx, t = [], {}, []
            for a in tr:
                for p in a.exterior.coords[:3]:
                    k = (round(p[0], 2), round(p[1], 2))
                    if k not in idx: idx[k] = len(v); v.append(k)
                    t.append(idx[k])
            V = np.array(v); o = np.lexsort((V[:, 1], np.floor(V[:, 0]/40))) if len(V) > 8 else np.arange(len(V)); back = np.argsort(o); V = V[o]; T3 = back[np.array(t)].reshape(-1, 3)
            T3 = np.array([np.roll(q, -int(np.argmin(q))) for q in T3]); T3 = T3[np.lexsort((T3[:, 1], T3[:, 0]))]
            yield [tuple(p) for p in V], zf(V), T3.ravel().tolist()
    # floors, split by what runs on them so that colours fit: tram and rail gravel, asphalt
    def zcore(V): return height(V[:, 0], V[:, 1])[0]
    def zedge(V): p = shapely.points(V); return np.where(shapely.distance(p, dcore) < 0.25, zcore(V), 0)
    core = fit(core, zcore); allp = fit(allp, zedge); parts = {}
    # a line with a neighbour at another height gets a level strip of its own; the steep part lies between the strips
    G_ = geo[sel]; M_ = shapely.get_coordinates(shapely.line_interpolate_point(G_, 0.5, normalized=True)); qa, qb = ctree.query(G_, predicate="dwithin", distance=14)
    ok = abs(zm[sel[qa]] - zm[sel[qb]]) > 0.35 + 0.05*np.hypot(*(M_[qa] - M_[qb]).T); own = np.unique(np.r_[qa[ok], qb[ok]])
    strip = unary_union(list(shapely.buffer(G_[own], [{"rail": 1.9, "tram": 1.6, "path": 1.1}.get(kd[i], max(1.2, hw[i] - 0.3)) for i in sel[own]], quad_segs=2))).simplify(0.08) if len(own) else Polygon()
    def level(g):                                                # the strips and what lies between them, meshed one by one
        g = unary_union(list(polys(g)))                          # areas only, no stray lines
        if strip.is_empty or not strip.intersects(g): yield from mesh(g, zcore, 0); return
        for q in (shapely.intersection(g, strip, grid_size=0.01), shapely.difference(g, strip, grid_size=0.01)): yield from mesh(fit(q, zcore), zcore, 0)
    for k in ("road", "path"):
        m = sel[kd[sel] == k]
        if len(m): parts[k] = unary_union(list(shapely.buffer(geo[m], hw[m] + 0.36, cap_style="flat")) + list(shapely.buffer(geo[m], np.minimum(hw[m], 2.6), quad_segs=2)))
    rail_m = sel[np.isin(kd[sel], ["rail", "tram"])]; railp = unary_union(list(shapely.buffer(geo[rail_m], hw[rail_m] + 0.36))) if len(rail_m) else Polygon()
    rest = core
    if "road" in parts: r = parts["road"].difference(railp).buffer(1.2, quad_segs=2).buffer(-1.2, quad_segs=2).simplify(0.3); r = areas(fit(r, zcore).intersection(core)); out += [("road", *m) for m in level(r)]; rest = areas(rest.difference(r))
    if "path" in parts: r = fit(parts["path"].simplify(0.2), zcore); r = areas(r.intersection(rest)); out += [("path", *m) for m in level(r)]; rest = areas(rest.difference(r))
    for k in ("rail", "tram"):                                    # gravel only beside railway tracks, paving beside trams; between two carriageways lies a green strip
        m = sel[kd[sel] == k]
        if len(m): r = unary_union(list(shapely.buffer(geo[m], hw[m] + 0.36))).buffer(6 if k == "rail" else 3, quad_segs=2); out += [(k, *q) for q in level(rest.intersection(r))]; rest = areas(rest.difference(r))
    pl = unary_union([PLF[i] for i in np.unique(PLT.query(rest.buffer(3), predicate="intersects"))]).buffer(3) if PLF and not rest.is_empty else Polygon()
    for k, r in (("wall", rest.intersection(pl)), ("bank", rest.difference(pl))): out += [(k, *m) for m in level(areas(r))]
    def zbank(V):
        p = shapely.points(V); z = height(V[:, 0], V[:, 1])[0]; dc = shapely.distance(p, dcore); db = shapely.distance(p, bound)
        return np.where((db < 0.12) & (dc > 0.25), 0, np.where(dc < 0.25, z, z*np.clip(db/(db + dc + 1e-6), 0, 1)))
    out += [("bank", *m) for m in mesh(allp.difference(core).buffer(-0.02).buffer(0.02), zbank, 0)]
    # walls: where the floor itself reaches the edge
    walls = []
    for q in polys(allp):
        for ring in (q.exterior, *q.interiors):
            c = np.array(ring.coords); on = shapely.distance(shapely.points(c), core) < 0.3; on &= shapely.distance(shapely.points(c), bound) < 0.05; z, who = height(c[:, 0], c[:, 1]); i = 0
            while i < len(c) - 1:
                if not (on[i] and on[i+1] and bound.distance(Point((c[i] + c[i+1])/2)) < 0.05 and (abs(z[i]) > 0.35 or abs(z[i+1]) > 0.35)): i += 1; continue
                j = i + 1
                while j < len(c) - 1 and on[j+1] and bound.distance(Point((c[j] + c[j+1])/2)) < 0.05 and (abs(z[j]) > 0.35 or abs(z[j+1]) > 0.35): j += 1
                walls.append(([(*c[t], z[t]) for t in range(i, j + 1)], [kd[who[t]] for t in range(i, j + 1)])); i = j
    return allp, out, walls


_trees = {}
def tree_other(other, g):
    k = len(other)
    if k not in _trees: _trees[k] = STRtree(geo[other])
    r = [_trees[k].query(q, predicate="dwithin", distance=14) for q in polys(g)]
    return np.concatenate(r) if r else np.array([], int)


CELL = 1500.0
def _run(k): return _job(k)
def city(sel, sign):
    mid = shapely.get_coordinates(shapely.centroid(geo[sel])); cells = {(int(a), int(b)) for a, b in np.floor(mid/CELL)}; A, M, Wl = [], [], []
    global _job
    def _job(k):
        cx, cy = k; c = box(cx*CELL, cy*CELL, (cx + 1)*CELL, (cy + 1)*CELL); s = sel[(abs(mid[:, 0] - (cx + 0.5)*CELL) < CELL/2 + 40) & (abs(mid[:, 1] - (cy + 0.5)*CELL) < CELL/2 + 40)]
        return surface(s, sign, c)
    from multiprocessing import get_context
    with get_context("fork").Pool(3) as pool:
        for a, m, w in pool.imap(_run, sorted(cells)): A += polys(a); M += m; Wl += w
    t = STRtree(geo[sel])
    def height(x, y):
        p = shapely.points(np.asarray(x), np.asarray(y)); i = sel[t.nearest(p)]; u = shapely.line_locate_point(geo[i], p)/LEN[i]; return ZA[i] + (ZB[i] - ZA[i])*u, i
    return A, M, Wl, height
class Many:                                                      # many polygons, asked through a tree
    def __init__(s, g): s.g = g; s.t = STRtree(g); shapely.prepare(g)
    def contains(s, p): return len(s.t.query(p, predicate="within")) > 0
    def intersects(s, q): return len(s.t.query(q, predicate="intersects")) > 0
    def near(s, q, d): return len(s.t.query(q, predicate="dwithin", distance=d)) > 0
aL, meshL, wallL, hL = city(low, -1); OL = Many(aL); print("cuttings", len(aL), round(sum(q.area for q in aL)/1e4, 1), "ha, surfaces", len(meshL), "walls", len(wallL), flush=True)
aH, meshH, wallH, hH = city(high, 1); OH = Many(aH); print("embankments", len(aH), round(sum(q.area for q in aH)/1e4, 1), "ha, surfaces", len(meshH), "walls", len(wallH), flush=True)

# ---- rail yards on street level: gravel under and between the tracks
yard = np.where(body & (fl == 0) & (kd == "rail") & (abs(zm) <= 0.02))[0]; Y = unary_union(list(shapely.buffer(geo[yard], 2.3, quad_segs=1))).buffer(5.5, quad_segs=2).buffer(-5.5, quad_segs=2).simplify(0.4); ny_ = 0
for q in polys(Y):
    x0, y0, x1, y1 = q.bounds
    for cx in range(int(x0//1000), int(x1//1000) + 1):
        for cy in range(int(y0//1000), int(y1//1000) + 1):
            c = q.intersection(box(cx*1000, cy*1000, cx*1000 + 1000, cy*1000 + 1000)); hit = [m.g[i] for m in (OL, OH) for i in m.t.query(c, predicate="intersects")] if not c.is_empty else []
            for w in polys(c.difference(unary_union(hit)).simplify(0.2)) if not c.is_empty else []:
                if w.area < 15: continue
                v, idx, t = [], {}, []
                for a in cut(w):
                    for p in a.exterior.coords[:3]:
                        k = (round(p[0], 2), round(p[1], 2))
                        if k not in idx: idx[k] = len(v); v.append(k)
                        t.append(idx[k])
                if t: ny_ += 1; meshL.append(("rail", v, [0.04]*len(v), t))
print("yard pieces", ny_, flush=True)

CLR = np.where(kd == "rail", 2.0, np.where(kd == "tram", 1.7, np.where(kd == "path", 1.3, 0)))
for i in np.flatnonzero(kd == "road"): CLR[i] = OMT.get(H[E[i][0]]["c"], 6.5)/2 + 0.2
DIR_ = np.array([[e[3][0] - e[2][0], e[3][1] - e[2][1]] for e in E])/LEN[:, None]; LINE = np.array([e[0] for e in E])
def crossed(P, Z, T, own):                                       # does a way at this height run through these points?
    P, Z, T, own = map(np.asarray, (P, Z, T, own)); out = np.zeros(len(P), bool); pt = shapely.points(P); i, j = tree.query(pt, predicate="dwithin", distance=7.5)
    ok = (LINE[j] != own[i]) & ~dp[j]; i, j = i[ok], j[ok]; d = shapely.distance(pt[i], geo[j]); z = ZA[j] + (ZB[j] - ZA[j])*shapely.line_locate_point(geo[j], pt[i])/LEN[j]
    hit = (d < CLR[j]) & (abs(z - Z[i]) < 1.1) & ~((kd[j] == "path") & (abs((DIR_[j]*T[i]).sum(1)) > 0.9)) & ~((fl[j] == 2) & (z > -0.5)); out[i[hit]] = True; return out
def free_edge(a, b, z): L = math.dist(a[:2], b[:2]) or 1; return not crossed([((a[0] + b[0])/2, (a[1] + b[1])/2)], [z], [((b[0] - a[0])/L, (b[1] - a[1])/L)], [-1])[0]

# ---- decks
br = np.where(fl == 1)[0]; bylane = defaultdict(list)
decks = []
for li, l in enumerate(H):
    j = 0
    while j < len(l["f"]):
        if l["f"][j] != 1: j += 1; continue
        k = j
        while k + 1 < len(l["f"]) and l["f"][k+1] == 1: k += 1
        decks.append({"l": li, "k": l["k"], "w": l["w"], "p": [list(p) for p in l["p"][j:k+2]]}); j = k + 1
for d in decks: d["g"] = LineString([p[:2] for p in d["p"]]); d["s"] = d["g"].buffer(d["w"]/2, cap_style="flat"); d["m"] = max(p[2] for p in d["p"]); d["n"] = min(p[2] for p in d["p"])
# street-level pieces over a cutting, merged into slabs: flat bridges, the lids of short tunnels and the streets on them
level = [d for d in decks if d["m"] < 0.7 and d["n"] > -0.7]; stl = STRtree([d["s"] for d in level]) if level else None
S = [level[i]["s"].buffer(0.25, cap_style="square") for i in range(len(level)) if OL.intersects(level[i]["s"])]
lids = np.where((fl == 2) & ~dp & (kd != "path") & (zm < -2.6))[0]; S += [strip(i, 1.2) for i in lids]
if S:
    S = unary_union(S)
    fi = np.unique(tree.query(S, predicate="intersects")) if S.geom_type == "Polygon" else np.unique(np.concatenate([tree.query(q, predicate="intersects") for q in polys(S)]))
    fi = [i for i in fi if fl[i] == 0 and abs(zm[i]) <= 0.02]; S = unary_union([S] + [strip(i, 0.2) for i in fi]).buffer(3).buffer(-3).simplify(0.15)
    S = unary_union([q for q in polys(S) if OL.intersects(q)])
else: S = Polygon()
def scan_deck(q):                                                # the real outline of such a bridge: where the surface scan lies at street level and the terrain below is deep
    x0, y0, x1, y1 = q.buffer(12).bounds; gx, gy = np.arange(x0, x1, 0.5), np.arange(y0, y1, 0.5); X_, Y_ = np.meshgrid(gx, gy); V = np.c_[X_.ravel(), Y_.ravel()]; t, u = dgm(V).reshape(X_.shape), dgm(V, "dom1").reshape(X_.shape)
    near = shapely.contains_xy(q.buffer(12), V[:, 0], V[:, 1]).reshape(X_.shape); deep_ = t < -2.0; M = deep_ & near & (abs(u) < 0.9)
    M = nd.binary_closing(M, iterations=2) | (nd.binary_fill_holes(M | ~deep_) & deep_ & near & nd.binary_closing(M, iterations=7)); M = nd.binary_opening(M, iterations=4)
    if not M.any(): return Polygon()
    pts, off = contourpy.contour_generator(gx, gy, nd.gaussian_filter(M.astype(float), 1.0), fill_type="OuterOffset").filled(0.5, 9)
    a = unary_union([shapely.make_valid(Polygon(p[o[0]:o[1]], [p[i:j] for i, j in zip(o[1:-1], o[2:])])) for p, o in zip(pts, off) if len(p) > 3]).buffer(1.5, join_style="mitre").buffer(-1.5, join_style="mitre").simplify(0.6)
    a = unary_union([w for w in polys(areas(a)) if w.intersection(q).area > 8]); i = tree.query(q, predicate="intersects"); i = i[(fl[i] == 1) & (kd[i] != "path")]
    if a.is_empty or not len(i): return Polygon()
    # trees and slopes make that outline ragged: it only tells how much wider the deck is on either side; the edges run straight along the street
    c = shapely.get_coordinates(geo[i]).reshape(-1, 2, 2); e = c[:, 1] - c[:, 0]; w2 = (e[:, 0] + 1j*e[:, 1])**2; th = np.angle((w2/np.maximum(abs(w2), 1e-9)*LEN[i]).sum())/2; dg = math.degrees(th); o = (q.centroid.x, q.centroid.y)
    Q_, A_ = (shapely.affinity.rotate(w, -dg, origin=o) for w in (q, a)); u0, v0, u1, v1 = Q_.bounds; f = {1: [], -1: []}; lo, hi = [], []
    for u_ in np.arange(u0 + 1, u1 - 0.5, 1.0):
        cut_ = LineString([(u_, v0 - 30), (u_, v1 + 30)]); m, n = Q_.intersection(cut_), A_.intersection(cut_)
        if m.is_empty or n.is_empty: continue
        (_, m0, _, m1), (_, n0, _, n1) = m.bounds, n.bounds
        if n1 - n0 < 0.8*(m1 - m0): continue
        f[1].append(n1 - m1); f[-1].append(m0 - n0); lo.append(m0); hi.append(m1)
    if len(lo) < 4 or np.percentile(lo, 85) - np.percentile(lo, 15) > 2.5 or np.percentile(hi, 85) - np.percentile(hi, 15) > 2.5: return Polygon()          # a fork or a bend: no single edge
    g_ = {k: min(7.0, max(0.0, float(np.percentile(v, 35)))) for k, v in f.items()}; g_ = {k: v if v > 0.9 else 0.0 for k, v in g_.items()}; x0, _, x1, _ = A_.union(Q_).bounds
    band = box(x0, np.median(lo) - g_[-1], x1, np.median(hi) + g_[1]); return shapely.affinity.rotate(areas(A_.intersection(band).buffer(-0.5).buffer(8.5, join_style="mitre").buffer(-8, join_style="mitre").intersection(band)), dg, origin=o)
if not S.is_empty:
    lid_ = unary_union([strip(i, 1.2) for i in lids]) if len(lids) else Polygon(); new_ = [scan_deck(q) for q in polys(S) if q.intersection(lid_).area < 0.3*q.area]; a0 = S.area
    S = unary_union([q for q in polys(areas(unary_union([S] + new_).buffer(1.5, join_style="mitre").buffer(-1.5, join_style="mitre").simplify(0.2))) if q.area > 4]); print("level bridges as wide as in the scan: m2", round(a0), "->", round(S.area), flush=True)
for d in level:
    if d["s"].intersection(S).area > 0.6*d["s"].area: d["h"] = 1
def tris(q):
    v, idx, t = [], {}, []
    for a in cut(q):
        for p in a.exterior.coords[:3]:
            k = (round(p[0], 2), round(p[1], 2))
            if k not in idx: idx[k] = len(v); v.append(k)
            t.append(idx[k])
    return v, t
def undt(d):
    t, a = [], 0
    for i in range(0, len(d), 3): a += d[i]; t += [a, a + d[i+1], a + d[i+2]]
    return t


def dt(t):                                                       # triangles: first corner from the last triangle's, the others from the first
    o, p = [], 0
    for i in range(0, len(t), 3): a, b, c = map(int, t[i:i+3]); o += [a - p, b - a, c - a]; p = a
    return o
shapely.prepare(S); rails = 0
for q in polys(S):
    q = Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 40]); v, t = tris(q); e, f = [], []
    for ring in (q.exterior, *q.interiors):
        c = list(LineString(ring.coords).segmentize(4).coords); e.append(enc(c)); f.append([1 if OL.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) and hL([(a[0] + b[0])/2], [(a[1] + b[1])/2])[0][0] < -1.2 and free_edge(a, b, 0.0) else 0 for a, b in zip(c, c[1:])]); rails += sum(f[-1])
    items.append({"k": "road", "b": 7, "w": 1, "q": enc([(*p, 0.04) for p in v]), "t": dt(t), "e": e, "f": f})
# ---- decks that lie side by side or meet at the same height are one bridge: one body with rounded inner corners, one outer edge
def line_z(P, z, V):                                             # height, distance and direction along a line at points
    g = LineString([p[:2] for p in P]); c = np.r_[0, np.cumsum([math.dist(a[:2], b[:2]) for a, b in zip(P, P[1:])])]; q = shapely.points(V); u = shapely.line_locate_point(g, q); return np.interp(u, c, z), shapely.distance(g, q)
def deck_z(ds, V):                                               # one smooth height for all decks of a body: the nearest line counts most
    V = np.asarray(V, float); w = np.zeros(len(V)); s_ = np.zeros(len(V)); best = np.full(len(V), 1e9); bz = np.zeros(len(V))
    for d in ds:
        z, e = line_z(d["p"], [p[2] for p in d["p"]], V); e = np.maximum(0, e - d["w"]/2*0.6); m = e < best; best[m] = e[m]; bz[m] = z[m]; g = 1/(e + 0.35)**3; w += g; s_ += g*z
    return s_/w
# a deck reaches to the wall: where the ground beside its end is still low, it goes on a little (up to 9 m)
EXT = []; dend = STRtree([Point(p[:2]) for d in decks for p in (d["p"][0], d["p"][-1])])
for n, d in enumerate(decks):
    if d["m"] < 1.8 or d["g"].length < 4 or d["k"] == "path": continue
    done_ = False
    for e in (0, -1):
        a = np.array(d["p"][e], float); b = np.array(next((p for p in (d["p"][1:] if e == 0 else d["p"][-2::-1]) if math.dist(p[:2], a[:2]) > 1.5), d["p"][-1 if e == 0 else 0]), float); l_ = math.dist(a[:2], b[:2])
        if l_ < 1 or len(dend.query(Point(a[:2]), predicate="dwithin", distance=1.0)) > 1 or a[2] < 1.8: continue
        u = (a - b)/l_; v = np.array([-u[1], u[0]]); s_ = np.arange(0, 9.1, .5); low_ = np.zeros(len(s_), bool)
        for x in (d["w"]/2 + 1.5, -d["w"]/2 - 1.5): low_ |= dgm(a[:2] + u[:2]*s_[:, None] + v*x) < a[2] - 1.8
        k = int(np.argmin(low_)) if not low_.all() else 0        # still low after 9 m: another case, left as it is
        if k < 2: continue
        q = [float(x) for x in a + u*(s_[k] + .4)*np.array([1, 1, np.clip(abs(u[2]), 0, .02)/max(abs(u[2]), 1e-9)])]; EXT.append(LineString([a[:2], q[:2]]).buffer(d["w"]/2, cap_style="flat")); d["p"].insert(0, q) if e == 0 else d["p"].append(q); done_ = True
    if done_: d["g"] = LineString([p[:2] for p in d["p"]]); d["s"] = d["g"].buffer(d["w"]/2, cap_style="flat")
print("deck ends moved to the wall", len(EXT), flush=True); EXTU = unary_union(EXT)
cand = [i for i, d in enumerate(decks) if not d.get("h") and d["m"] > 1.2]; ct = STRtree([decks[i]["g"].buffer(decks[i]["w"]/2) for i in cand]); up_ = {i: i for i in cand}
def root(i):
    while up_[i] != i: up_[i] = up_[up_[i]]; i = up_[i]
    return i
for a, b in zip(*ct.query([decks[i]["g"].buffer(decks[i]["w"]/2) for i in cand], predicate="dwithin", distance=3.6)):
    if a >= b: continue
    A, B = decks[cand[a]], decks[cand[b]]; q = shapely.ops.nearest_points(A["g"], B["g"]); za, zb = line_z(A["p"], [p[2] for p in A["p"]], [q[0].coords[0]])[0][0], line_z(B["p"], [p[2] for p in B["p"]], [q[1].coords[0]])[0][0]
    if abs(za - zb) < 1.1 and ("rail" not in (A["k"], B["k"]) or A["k"] == B["k"] or "path" in (A["k"], B["k"]) and abs(np.cos(math.atan2(*np.subtract(A["p"][-1][:2], A["p"][0][:2])) - math.atan2(*np.subtract(B["p"][-1][:2], B["p"][0][:2])))) > 0.95): up_[root(cand[a])] = root(cand[b])
FILL = defaultdict(list)                                         # the surface model tells: between tracks a few metres apart the deck goes on, or one looks down
def longer(g, m):
    c = np.array(g.coords); a, b = c[0] - c[1], c[-1] - c[-2]; return LineString(np.r_[[c[0] + a/max(np.hypot(*a), 1e-6)*m], c[1:-1], [c[-1] + b/max(np.hypot(*b), 1e-6)*m]])
def covered(g, l, thr=0.6):
    x0, y0, x1, y1 = g.bounds; X_, Y_ = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1)); V = np.c_[X_.ravel(), Y_.ravel()]; V = V[shapely.contains_xy(g, V[:, 0], V[:, 1])]
    return len(V) > 3 and (abs(dgm(V, "dom1") - deck_z(l, V)) < 0.9).mean() > thr
for a, b in zip(*ct.query([decks[i]["g"].buffer(decks[i]["w"]/2) for i in cand], predicate="dwithin", distance=15)):
    A, B = decks[cand[a]], decks[cand[b]]
    if a >= b or A["k"] != "rail" or B["k"] != "rail" or abs(A["m"] - B["m"]) > 1.6: continue
    sa, sb = (longer(d["g"], 7).buffer(d["w"]/2, cap_style="flat") for d in (A, B)); d_ = sa.distance(sb)
    if d_ < 0.3: continue
    for q in polys(sa.union(sb).buffer(8.5, quad_segs=3).buffer(-8.5, quad_segs=3).difference(sa.union(sb).buffer(0.01))):
        if q.area > 4 and q.distance(sa) < 0.1 and q.distance(sb) < 0.1 and covered(q, [A, B]): FILL[cand[a]].append(q.buffer(0.1)); up_[root(cand[a])] = root(cand[b])
print("covered gaps between tracks", sum(map(len, FILL.values())), flush=True)
grp = defaultdict(list); [grp[root(i)].append(i) for i in cand]; bodies = []
nodes_ = STRtree([Point(p[:2]) for i in cand if decks[i]["k"] == "road" for p in (decks[i]["p"][0], decks[i]["p"][-1])])
hiR = high[np.isin(kd[high], ["road", "tram", "path", "rail"])]; hrt = STRtree(geo[hiR])
for l in grp.values():
    if len(l) < 2: continue
    ds = [decks[i] for i in l]; g = unary_union([d["g"].buffer(d["w"]/2, cap_style="flat") for d in ds] + [Point(p[:2]).buffer(d["w"]/2*0.98, quad_segs=6) for d in ds for p in (d["p"][0], d["p"][-1]) if sum(math.dist(p[:2], q[:2]) < 0.3 for e in ds for q in (e["p"][0], e["p"][-1])) > 1] + [q for i in l for q in FILL[i]])
    c = g.buffer(2.4, quad_segs=6).buffer(-2.4, quad_segs=6)
    ends = Counter((round(p[0], 1), round(p[1], 1)) for d in ds if d["k"] == "road" for p in (d["p"][0], d["p"][-1])); J_ = unary_union([Point(k).buffer(34) for k, n in ends.items() if n > 2]) if ends else Polygon()
    if not J_.is_empty: c = c.union(g.buffer(9, quad_segs=8).buffer(-9, quad_segs=8).intersection(J_))          # round corners where streets meet on the bridge
    c = c.buffer(0.6, join_style="mitre").buffer(-0.6, join_style="mitre").simplify(0.08)
    for q in polys(c):
        q = Polygon(q.exterior, [r_ for r_ in q.interiors if Polygon(r_).area > 45]); mine = [d for d in ds if d["s"].intersects(q)]
        if len(mine) < 2: continue
        bodies.append((q, mine + [{"p": [E[i][2], E[i][3]], "w": 2*hw[i], "o": 1} for i in np.unique(tree.query(q.buffer(12), predicate="intersects")) if fl[i] == 0 and zm[i] > 0.4 and kd[i] in {d["k"] for d in mine} and min(abs(zm[i] - w) for d in mine for w in (d["p"][0][2], d["p"][-1][2])) < 1.6]))      # and the lines that run on beyond its ends
        for d in mine: d["b"] = len(bodies)
BT = STRtree([b[0] for b in bodies]); br_rail = 0; dtr_ = STRtree([d["s"] for d in decks])
for n, (q, ds) in enumerate(bodies):
    q = shapely.segmentize(q, 6.0); pieces_ = [w for cx in range(int(q.bounds[0]//12), int(q.bounds[2]//12) + 1) for cy in range(int(q.bounds[1]//12), int(q.bounds[3]//12) + 1) for w in polys(q.intersection(box(cx*12, cy*12, cx*12 + 12, cy*12 + 12)))]
    idx, v, t = {}, [], []
    for w in pieces_:
        for a in cut(w):
            for p in a.exterior.coords[:3]:
                k = (round(p[0], 2), round(p[1], 2))
                if k not in idx: idx[k] = len(v); v.append(k)
                t.append(idx[k])
    z = deck_z(ds, v); e, f = [], []
    for ring in (q.exterior, *q.interiors):
        c = np.array(LineString(ring.coords).segmentize(3).coords); zc = deck_z(ds, c); e.append(enc([(*a, b) for a, b in zip(c, zc)])); m = (c[1:] + c[:-1])/2; zm_ = (zc[1:] + zc[:-1])/2; t_ = np.diff(c, axis=0); L_ = np.maximum(np.hypot(*t_.T), 1e-6); o = np.c_[t_[:, 1], -t_[:, 0]]/L_[:, None]
        if Polygon(ring).exterior.is_ccw is False: o = -o
        o = -o if ring is not q.exterior else o                  # outwards, away from the body
        ot = m + o*1.0; open_ = np.ones(len(m), bool); pt_ = shapely.points(ot)
        for i, j in zip(*hrt.query(pt_, predicate="dwithin", distance=9)):      # an embankment goes on at this height
            i2 = hiR[j]; d_ = geo[i2].distance(pt_[i])
            if d_ < hw[i2] + 0.2 and abs(ZA[i2] + (ZB[i2] - ZA[i2])*geo[i2].project(pt_[i])/LEN[i2] - zm_[i]) < 1.0: open_[i] = False
        for i, j in zip(*BT.query(pt_, predicate="within")):
            if j != n: open_[i] = False
        for i, j in zip(*dtr_.query(pt_, predicate="dwithin", distance=1.6)):      # another bridge right beside it
            d2 = decks[j]
            if d2.get("b") != n + 1 and not d2.get("h") and abs(line_z(d2["p"], [p[2] for p in d2["p"]], [ot[i]])[0][0] - zm_[i]) < 1.2: open_[i] = False
        open_ = np.array([bool(np.median(np.r_[open_[max(0, i-1)], open_[i], open_[min(len(open_) - 1, i+1)]])) for i in range(len(open_))]); a = 0
        while a < len(open_):                                    # no short bits of railing, no short gaps
            b = a
            while b + 1 < len(open_) and open_[b+1] == open_[a]: b += 1
            if (0 < a or b + 1 < len(open_)) and L_[a:b+1].sum() < (9 if open_[a] else 3): open_[a:b+1] = not open_[a]
            a = b + 1
        f.append(open_.astype(int).tolist()); br_rail += int(open_.sum())
    k = "rail" if any(d.get("k") == "rail" for d in ds) else "road"; items.append({"k": k, "b": 16, "w": 1, "q": enc([(*p, float(h)) for p, h in zip(v, z)]), "t": dt(t), "e": e, "f": f})
print("bridge bodies", len(bodies), "of decks", sum(1 for d in decks if d.get("b")), "largest", max((round(b[0].area) for b in bodies), default=0), flush=True)
print("decks", len(decks), "in slabs", sum(1 for d in decks if d.get("h")), "slabs", len(polys(S)), flush=True)
for d in decks: items.append({"k": d["k"], "b": 1, "w": round(d["w"], 1), "q": enc(thin(d["p"])), **({"h": 1} if d.get("h") else {}), **({"m": 1} if d.get("b") else {})})

# ---- piers: about every 22 m, never on a track or street below
pt = []
for d in decks:
    if d.get("h") or d["g"].length < 24 or d["m"] < 2.0 and not OL.intersects(d["g"]): continue
    L = d["g"].length; n = max(1, round(L/22) - 1); cum = [0]
    for a, b in zip(d["p"], d["p"][1:]): cum.append(cum[-1] + math.dist(a[:2], b[:2]))
    zat = lambda s: float(np.interp(s, cum, [p[2] for p in d["p"]]))
    last = 0
    for i in range(1, n + 1):
        s0 = L*i/(n + 1); best = None
        for off in (0, 2, -2, 4, -4, 6, -6, 8, -8):
            s = s0 + off
            if s < max(5, last + 9) or s > L - 5: continue
            p, q = d["g"].interpolate(s), d["g"].interpolate(min(L, s + 0.5)); a = math.atan2(q.y - p.y, q.x - p.x); w = d["w"]/2*0.72; bar = LineString([(p.x - math.sin(a)*w, p.y + math.cos(a)*w), (p.x + math.sin(a)*w, p.y - math.cos(a)*w)])
            foot = float(hL([p.x], [p.y])[0][0]) if OL.contains(p) else 0.0; top = zat(s)
            hit = [i2 for i2 in tree.query(bar, predicate="dwithin", distance=6) if E[i2][0] != d["l"] and not dp[i2] and zm[i2] < top - 1.5 and geo[i2].distance(bar) < {"rail": 2.3, "tram": 2.0, "road": hw[i2]*0.7, "path": 1.2}[kd[i2]] + 0.5]
            if not hit and top - foot > 2.4: best = (p.x, p.y, top, foot, a, s); break
        if best: pt.append((*best[:5], d["w"], d["k"])); last = best[5]
g = defaultdict(list)
for x, y, top, foot, a, w, k in pt: g[(k, w)].append((x, y, top, foot, a))
for (k, w), l in g.items(): items.append({"k": k, "b": 12, "w": round(w, 1), "q": enc([(x, y, t) for x, y, t, *_ in l]), "d": [round(f*50) for *_, f, _ in l], "a": [round(a, 2) for *_, a in l]})
print("piers", len(pt), flush=True)

# ---- railings: one per real outer edge
TRI, TZ = [], []
for _, v, z, t in meshL + meshH:
    q = np.array(v, float)[np.array(t).reshape(-1, 3)]; TRI.append(q); TZ.append(np.array(z, float)[np.array(t).reshape(-1, 3)])
TRI, TZ = np.concatenate(TRI), np.concatenate(TZ); ttree = STRtree(shapely.polygons(TRI)); WAT = STRtree([LineString([((p[0] - LON0)*KX, (p[1] - LAT0)*KY) for p in it["p"]]).buffer(it["w"]/2 + 1) for it in W0["items"] if it["b"] == 4 and len(it["p"]) > 1])
def ground(P, Z):                                                # the highest ground below these points; water lies deeper
    g = np.full(len(P), -99.0); pt = shapely.points(P); i, j = ttree.query(pt, predicate="intersects"); a, b, c = TRI[j, 0], TRI[j, 1], TRI[j, 2]; q = np.asarray(P)[i]
    d = (b[:, 1] - c[:, 1])*(a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0])*(a[:, 1] - c[:, 1]); d = np.where(abs(d) < 1e-9, 1e-9, d); u = ((b[:, 1] - c[:, 1])*(q[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0])*(q[:, 1] - c[:, 1]))/d; w = ((c[:, 1] - a[:, 1])*(q[:, 0] - c[:, 0]) + (a[:, 0] - c[:, 0])*(q[:, 1] - c[:, 1]))/d
    z = u*TZ[j, 0] + w*TZ[j, 1] + (1 - u - w)*TZ[j, 2]; ok = z < np.asarray(Z)[i] + 0.4; np.maximum.at(g, i[ok], z[ok]); some = np.zeros(len(P), bool); some[i] = True; g[~some] = 0; g[g < -90] = 0
    k, _ = WAT.query(pt, predicate="within"); g[k] = np.minimum(g[k], -1.5); return g
dtree = STRtree([d["s"] for d in decks]); sides = []             # (points, height, direction, outward, deck)
for n, d in enumerate(decks):
    if d.get("h") or d.get("b"): continue                        # a merged bridge has its railing already
    q = np.array(thin(d["p"])); a, b = q[np.maximum(np.arange(len(q)) - 1, 0)], q[np.minimum(np.arange(len(q)) + 1, len(q) - 1)]; t = (b - a)[:, :2]; t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]
    e = (q - a)[:, :2]; le = np.maximum(np.hypot(*e.T), 1e-6); m = np.where((np.arange(len(q)) > 0) & (np.arange(len(q)) < len(q) - 1), np.minimum(1.6, 1/np.maximum(0.6, (e*t).sum(1)/le)), 1)      # as the page draws the deck
    for sg in (1, -1):
        o = np.c_[-t[:, 1], t[:, 0]]*sg; e = np.c_[q[:, :2] + o*(m*d["w"]/2)[:, None], q[:, 2]]; L = np.r_[0, np.cumsum(np.hypot(*np.diff(e[:, :2], axis=0).T))]; k = max(1, round(L[-1])); u = np.linspace(0, L[-1], k + 1); pt = np.c_[[np.interp(u, L, e[:, c]) for c in range(3)]].T
        dr = np.diff(pt[:, :2], axis=0); dr /= np.maximum(np.hypot(*dr.T), 1e-6)[:, None]; sides.append((n, pt, dr, np.c_[-dr[:, 1], dr[:, 0]]*sg))
MID = np.concatenate([(p[1:] + p[:-1])/2 for _, p, _, _ in sides]); T_ = np.concatenate([t for *_, t, _ in sides]); O_ = np.concatenate([o for *_, o in sides]); ND = np.concatenate([np.full(len(p) - 1, n) for n, p, _, _ in sides])
bad = crossed(MID[:, :2], MID[:, 2], T_, np.array([d["l"] for d in decks])[ND]); why = Counter(way=int(bad.sum()))
out_ = MID[:, :2] + O_*0.7; i, j = dtree.query(shapely.points(out_), predicate="within")                          # another deck goes on beside it
dz = np.array([abs(np.interp(LineString([p[:2] for p in decks[b]["p"]]).project(Point(out_[a])), np.r_[0, np.cumsum([math.dist(x[:2], y[:2]) for x, y in zip(decks[b]["p"], decks[b]["p"][1:])])], [p[2] for p in decks[b]["p"]]) - MID[a, 2]) if ND[a] != b else 9 for a, b in zip(i, j)]); bes = np.zeros(len(MID), bool); bes[i[dz < 1.1]] = True
shapely.prepare(S); bes |= shapely.contains_xy(S, out_[:, 0], out_[:, 1]) & (abs(MID[:, 2]) < 0.8); why["deck beside"] = int((bes & ~bad).sum()); drop = MID[:, 2] - ground(MID[:, :2] + O_*1.0, MID[:, 2]) > 0.7
for n in np.unique(ND):
    m = ND == n
    if drop[m].mean() < 0.15: drop[m] = True                     # a bridge over something that is not in the data
why["no drop"] = int((~drop & ~bad & ~bes).sum()); keep = ~bad & ~bes & drop; RL = []; at = 0
for n, p, _, _ in sides:
    k = keep[at:at + len(p) - 1].copy(); at += len(p) - 1; a = 0
    while a < len(k):
        if not k[a]: a += 1; continue
        b = a
        while b + 1 < len(k) and (k[b + 1] or b + 2 < len(k) and k[b + 2] and not bad[at - len(p) + 1 + b + 1]): b += 1
        if b - a >= 1: RL.append([decks[n]["k"], [tuple(q) for q in p[a:b + 2]]])
        a = b + 1
for w, who in wallH:                                             # and on top of the retaining walls of embankments
    a = 0; w2 = [q for x, y in zip(w, w[1:]) for q in [tuple(np.array(x) + (np.array(y) - np.array(x))*v/max(1, round(math.dist(x[:2], y[:2])))) for v in range(max(1, round(math.dist(x[:2], y[:2]))))]] + [tuple(w[-1])]
    if len(w2) < 3 or who[0] == "rail": continue
    A_ = np.array(w2, float); m = (A_[1:] + A_[:-1])/2; t = np.diff(A_[:, :2], axis=0); t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]; k = ~crossed(m[:, :2], m[:, 2], t, np.full(len(m), -1)) & (m[:, 2] > 1.0)
    i, j = dtree.query(shapely.points(m[:, :2]), predicate="within"); k[[x for x, y in zip(i, j) if abs(decks[y]["m"] - m[x, 2]) < 1.5]] = False
    while a < len(k):
        if not k[a]: a += 1; continue
        b = a
        while b + 1 < len(k) and k[b + 1]: b += 1
        if b - a >= 2: RL.append([str(who[0]), w2[a:b + 2]])
        a = b + 1
# loose ends close to each other are joined, what stays short and alone goes
for turn in range(2):
    ends = [(n, e, np.array(l[e])) for n, (_, l) in enumerate(RL) if l for e in (0, -1)]; et = STRtree([Point(q[:2]) for *_, q in ends]); used = set()
    for x, (n, e, q) in enumerate(ends):
        if x in used: continue
        c = [y for y in et.query(Point(q[:2]), predicate="dwithin", distance=1.6) if y not in used and ends[y][0] != n and abs(ends[y][2][2] - q[2]) < 0.5]
        if not c: continue
        y = min(c, key=lambda y: math.dist(ends[y][2][:2], q[:2])); m, f, o = ends[y]; d = math.dist(o[:2], q[:2])
        if not RL[n][1] or not RL[m][1] or d > 0.3 and not free_edge(q, o, q[2]): continue
        a, b = RL[n][1], RL[m][1]
        if tuple(a[e]) != tuple(q) or tuple(b[f]) != tuple(o): continue
        a = a if e == -1 else a[::-1]; b = b if f == 0 else b[::-1]; RL[n][1], RL[m][1] = a + (b[1:] if d < 0.05 else b), []; used |= {x, y}
RL = [(k, thin(l, 0.05, 0.05)) for k, l in RL if l and sum(math.dist(a[:2], b[:2]) for a, b in zip(l, l[1:])) > 3]
for k, l in RL: items.append({"k": k, "b": 14, "w": 1, "q": enc(l)})
print("railings", len(RL), "km", round(sum(math.dist(a[:2], b[:2]) for _, l in RL for a, b in zip(l, l[1:]))/1000, 1), "of", round(len(MID)/1000, 1), "left out", dict(why), flush=True)

# ---- around the bridges the ground is the measured one (terrain model DGM1), with walls where it drops at once:
# only where a railway, street or path crosses another way; the slopes guessed from the lines alone are replaced there
if len(sys.argv) > 6:
    def dead(z): a = abs(z); return np.where(a <= 0.7, 0, np.where(a >= 1.6, z, np.sign(z)*1.6*(a - 0.7)/0.9))      # as for the tracks: small differences do not count
    WU = unary_union([LineString([((p[0] - LON0)*KX, (p[1] - LAT0)*KY) for p in it["p"]]).buffer(it["w"]/2 + 14, quad_segs=3) for it in W0["items"] if it["b"] == 4 and len(it["p"]) > 1])
    RIV = []                                                     # rivers, canals and lakes (Overture Maps "water"): the page draws them and their banks itself
    for f in json.load(open(sys.argv[7]))["features"]:
        g = shapely.geometry.shape(f["geometry"])
        if g.geom_type not in ("Polygon", "MultiPolygon"): continue
        g = shapely.make_valid(shapely.transform(g, lambda a: (a - [LON0, LAT0])*[KX, KY]))
        if g.area > 150: RIV.append(g.buffer(9, quad_segs=3))
    WU = unary_union([WU] + RIV)
    NO = [WU] + [Point(q[:2]).buffer(95) for q in portal] + [Point(e[1]).buffer(40) for e in ENT] + [Point((12.4122 - LON0)*KX, (51.3130 - LAT0)*KY).buffer(320)]
    zs = []
    for d in decks:
        if d.get("h") or d["g"].length < 5: continue
        q = [d["g"].interpolate(v, normalized=True) for v in np.linspace(0.08, 0.92, 7)]; zz = line_z(d["p"], [p[2] for p in d["p"]], [w.coords[0] for w in q])[0]
        if (zz - dgm([w.coords[0] for w in q])).max() > 2.6: zs.append(d["g"].buffer(d["w"]/2 + 30, quad_segs=4))
    ZONE = unary_union(zs).buffer(12, quad_segs=3).buffer(-12, quad_segs=3).simplify(0.5); ZONE = areas(ZONE.difference(unary_union(NO))); print("measured ground around bridges", len(polys(ZONE)), "zones", round(ZONE.area/1e4, 1), "ha", flush=True)
    LT, HT_ = STRtree(geo[low]), STRtree(geo[high])
    def zline(T_, sel, V): i = sel[T_.nearest(shapely.points(V))]; p = shapely.points(V); return ZA[i] + (ZB[i] - ZA[i])*shapely.line_locate_point(geo[i], p)/LEN[i]
    old = [q for q in meshL + meshH if q[0] == "bank"]; OT = np.concatenate([np.array(v, float)[np.array(t).reshape(-1, 3)] for _, v, z, t in old]); OZ = np.concatenate([np.array(z, float)[np.array(t).reshape(-1, 3)] for _, v, z, t in old]); otree = STRtree(shapely.polygons(OT))
    def oldz(V):                                                 # the slopes as they were, for the seam
        out = np.zeros(len(V)); i, j = otree.query(shapely.points(V), predicate="intersects"); a, b, c, q = OT[j, 0], OT[j, 1], OT[j, 2], np.asarray(V, float)[i]
        d = (b[:, 1] - c[:, 1])*(a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0])*(a[:, 1] - c[:, 1]); d = np.where(abs(d) < 1e-9, 1e-9, d); u = ((b[:, 1] - c[:, 1])*(q[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0])*(q[:, 1] - c[:, 1]))/d; w = ((c[:, 1] - a[:, 1])*(q[:, 0] - c[:, 0]) + (a[:, 0] - c[:, 0])*(q[:, 1] - c[:, 1]))/d
        out[i] = u*OZ[j, 0] + w*OZ[j, 1] + (1 - u - w)*OZ[j, 2]; return out
    def zone_job(Zp):
        x0, y0, x1, y1 = Zp.bounds; B_ = Zp.buffer(3)
        lo = low[LT.query(Zp, predicate="intersects")]; hi = high[HT_.query(Zp, predicate="intersects")]; fi = flat[flat_t.query(Zp, predicate="intersects")]; fi = fi[kd[fi] != "path"]
        core = lambda s_, m: unary_union(list(shapely.buffer(geo[s_], hw[s_] + m, cap_style="flat")) + list(shapely.buffer(geo[s_], np.minimum(hw[s_], 2.6), quad_segs=2))).buffer(1.6, quad_segs=2).buffer(-1.6, quad_segs=2).simplify(0.15).intersection(B_) if len(s_) else Polygon()
        rs_ = np.r_[lo, hi]; rs_ = rs_[kd[rs_] == "rail"]; YD = unary_union(list(shapely.buffer(geo[rs_], 2.2, quad_segs=1)) + [Y.intersection(B_)]).buffer(6, quad_segs=2).buffer(-6, quad_segs=2)          # between the tracks lies gravel
        HC = areas(core(hi, 0.35).difference(unary_union([EXTU] + [d["s"].buffer(0.05) for d in decks if not d.get("h") and d["m"] > 1.2 and d["s"].intersects(B_)]))); LC = core(lo, 0.35)
        # the floor of a cutting as wide as measured: up to its walls
        extra = Polygon()
        if len(lo):
            gx, gy = np.arange(x0 - 2, x1 + 3), np.arange(y0 - 2, y1 + 3); X_, Y_ = np.meshgrid(gx, gy); V = np.c_[X_.ravel(), Y_.ravel()]; m = shapely.contains_xy(LC.buffer(8), V[:, 0], V[:, 1]); f_ = np.full(len(V), 9.0)
            if m.any(): zl = zline(LT, low, V[m]); f_[m] = np.where(zl < -1.4, dgm(V[m]) - zl - np.minimum(1.1, -zl*0.45), 9)
            F_ = nd.gaussian_filter(np.clip(f_.reshape(X_.shape), -2, 2), 0.8); pts_, off_ = contourpy.contour_generator(gx, gy, F_, fill_type="OuterOffset").filled(-9, 0)
            fl_ = unary_union([shapely.make_valid(Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:-1], o[2:])])) for p, o in zip(pts_, off_) if len(p) > 3]) if pts_ else Polygon()
            fl_ = areas(fl_.union(LC)).buffer(1.5, join_style="mitre").buffer(-3.0, join_style="mitre").buffer(1.5, join_style="mitre").simplify(0.9).intersection(B_); extra = areas(opened_(areas(fl_.difference(LC)), 0.25))
        if len(lo):                                              # under a bridge nothing is measured: the street stays as wide as before and behind it, its walls run on straight
            for u_ in polys(unary_union([d["s"].buffer(0.3) for d in decks if not d.get("h") and d["m"] > 1.2 and d["s"].intersects(B_)] + [b[0].buffer(0.3) for b in bodies if b[0].intersects(B_)])):
                W2 = unary_union([LC, extra]); near_ = LC.buffer(9)
                for c_ in polys(W2.intersection(u_.buffer(7))):
                    if c_.area > 30: extra = extra.union(c_.convex_hull.intersection(u_.buffer(1)).intersection(near_).intersection(B_))
            extra = areas(extra.difference(LC))
        FLAT = unary_union([strip(i, 0.1) for i in fi] + [Y.intersection(B_)]).difference(S.buffer(0.05))          # under a street-level bridge lies the cutting
        extra = areas(extra.difference(FLAT).difference(HC)); LX = unary_union([LC, extra]).buffer(0.02).buffer(-0.02)
        TER = areas(Zp.difference(unary_union([HC, LX, FLAT])))
        TER = unary_union([q for q in polys(TER) if q.area > 1.5 and not q.buffer(-0.2).is_empty])
        seam = Zp.boundary; EDGE = unary_union([HC.boundary, LX.boundary, FLAT.boundary]); SOL = unary_union([HC, LX, FLAT]); shapely.prepare(SOL)
        R8 = np.array([(math.cos(a), math.sin(a)) for a in np.linspace(0, 2*math.pi, 16, endpoint=False)])*1.1
        def zt(V):                                               # height of the ground at points
            V = np.asarray(V, float).reshape(-1, 2); p = shapely.points(V); z = dgm(V); d = shapely.distance(p, EDGE); k = np.flatnonzero(d < 1.05)
            if len(k):                                           # beside a wall: what is measured a step away from it
                Q = (V[k][:, None] + R8[None]).reshape(-1, 2); ok = ~shapely.contains_xy(SOL, Q[:, 0], Q[:, 1]); w = dgm(Q); w = np.where(ok, w, np.nan).reshape(len(k), -1); n_ = np.isfinite(w).sum(1); w[n_ == 0, 0] = z[k][n_ == 0]; z[k] = np.nanmedian(w, axis=1)
            z = dead(z)
            for g, T_, s_, reach in ((HC, HT_, high, 7.0), (LX, LT, low, 5.0), (FLAT, None, None, 5.0)):      # joins the track or street beside it without a step, where they are nearly level
                if g.is_empty: continue
                e = shapely.distance(p, g); k = np.flatnonzero(e < reach)
                if not len(k): continue
                zc = zline(T_, s_, V[k]) if T_ is not None else np.zeros(len(k)); dz = zc - z[k]; lim = 1.9 if g is HC else 1.0; z[k] += dz*(1 - e[k]/reach)*np.clip((lim + 0.6 - abs(dz))/0.6, 0, 1)
            w = np.clip(shapely.distance(p, seam)/14, 0, 1); o = oldz(V[w < 1]) if (w < 1).any() else []; z[w < 1] = z[w < 1]*w[w < 1] + o*(1 - w[w < 1]); return np.where(abs(z) < 0.06, 0, z)
        out = []; LV = []
        def cells(x, y, c, tag):                                 # large squares where the ground is even, small ones where it is not
            b = box(x, y, x + c, y + c)
            if not Ts.intersects(b): return
            if c > 3.1:
                n = int(c//3) + 1; u = np.linspace(0, c, n); A_, B2 = np.meshgrid(u, u); V = np.c_[(x + A_).ravel(), (y + B2).ravel()]; ins = shapely.contains_xy(Tb, V[:, 0], V[:, 1]); z = zt(V); M_ = np.c_[A_.ravel(), B2.ravel(), np.ones(n*n)]
                rough = ins.sum() > 3 and abs(M_[ins] @ np.linalg.lstsq(M_[ins], z[ins], rcond=None)[0] - z[ins]).max() > (0.35 if c < 7 else 0.2)
                if rough or c > 12.1 and EDGE.distance(b) < 0.1: 
                    for i in (0, c/2):
                        for j in (0, c/2): cells(x + i, y + j, c/2, tag)
                    return
            leaf.append(shapely.intersection(Ts, b))
        gx, gy = np.arange(x0 - 2, x1 + 3, 1.5), np.arange(y0 - 2, y1 + 3, 1.5); X_, Y_ = np.meshgrid(gx, gy); V = np.c_[X_.ravel(), Y_.ravel()]; m = shapely.contains_xy(TER.buffer(1.5), V[:, 0], V[:, 1]); f_ = np.zeros(len(V)); f_[m] = abs(zt(V[m]))
        pts_, off_ = contourpy.contour_generator(gx, gy, nd.gaussian_filter(f_.reshape(X_.shape), 0.7), fill_type="OuterOffset").filled(0.05, 99)      # only where the ground is not at street level, with its natural outline
        real = unary_union([shapely.make_valid(Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:-1], o[2:])])) for p, o in zip(pts_, off_) if len(p) > 3]).buffer(1.2, quad_segs=2).simplify(0.5) if pts_ else Polygon()
        for q, tag_ in [(a, "bank") for a in polys(areas(TER.intersection(real).difference(YD)))] + [(a, "rail") for a in polys(areas(TER.intersection(real).intersection(YD)))]:
            if q.area < 0.6: continue
            Ts = Polygon(shapely.segmentize(q.exterior, 6.0), [shapely.segmentize(r_, 6.0) for r_ in q.interiors]); shapely.prepare(Ts); Tb = Ts.buffer(0.1); shapely.prepare(Tb); leaf = []; bx = Ts.bounds
            for a in range(int(bx[0]//24), int(bx[2]//24) + 1):
                for b in range(int(bx[1]//24), int(bx[3]//24) + 1): cells(a*24.0, b*24.0, 24.0, 0)
            LV.append((tag_, [w2 for w in leaf for w2 in polys2(w)]))
        cor = shapely.points(np.unique(np.round(shapely.get_coordinates([w for _, l in LV for w in l]), 2), axis=0)) if LV else []; cot = STRtree(cor)
        def full(w):                                             # with the corners of its neighbours on its edges: pieces of different size meet without a crack
            def ring(r_):
                l = LineString(r_.coords); c = [cor[i] for i in cot.query(l, predicate="dwithin", distance=0.012)]; s = {round(float(l.project(Point(p))), 3): p for p in l.coords[:-1]}
                for p in c:
                    x = round(float(l.project(p)), 3)
                    if all(abs(x - y) > 0.02 for y in s) and l.length - x > 0.02: s[x] = (p.x, p.y)
                return [s[x] for x in sorted(s)]
            rs = [ring(r_) for r_ in (w.exterior, *w.interiors)]
            if min(map(len, rs)) < 3: return w                   # a sliver: stays as it is
            q = Polygon(rs[0], rs[1:]); return q if q.is_valid else w
        for tag_, leaf in LV:
            idx, v, t = {}, [], []
            for w2 in leaf:
                if True:
                    for a in cut(full(w2)):
                        for p in a.exterior.coords[:3]:
                            k = (round(p[0], 2), round(p[1], 2))
                            if k not in idx: idx[k] = len(v); v.append(k)
                            t.append(idx[k])
            if not v: continue
            z = zt(v); T3 = np.array(t).reshape(-1, 3); T3 = T3[(abs(z[T3]) > 0.05).any(1)]
            if not len(T3): continue
            u, i = np.unique(T3, return_inverse=True); out.append((tag_, [v[a] for a in u], [float(z[a]) for a in u], i.ravel().tolist()))
        rl_, ro_ = lo[kd[lo] == "rail"], lo[kd[lo] != "rail"]; RB = unary_union(list(shapely.buffer(geo[rl_], hw[rl_] + 12))) if len(rl_) else Polygon()
        if len(ro_) and len(rl_): RB = RB.difference(unary_union(list(shapely.buffer(geo[ro_], hw[ro_] + 3.5))))
        for tag_, q in [("rail", q) for q in polys(areas(extra.intersection(RB)))] + [("walk", q) for q in polys(areas(extra.difference(RB)))]:      # the wider floor: gravel beside railway tracks
            q = shapely.segmentize(q, 8.0); idx, v, t = {}, [], []
            for a in cut(q):
                for p in a.exterior.coords[:3]:
                    k = (round(p[0], 2), round(p[1], 2))
                    if k not in idx: idx[k] = len(v); v.append(k)
                    t.append(idx[k])
            if v: out.append((tag_, v, zline(LT, low, v).tolist(), t))
        # walls wherever two of these areas meet at different heights
        W_ = []; tb = TER.buffer(0.3); shapely.prepare(tb); shapely.prepare(LX); shapely.prepare(HC); shapely.prepare(FLAT)
        def other(V, skip):                                      # height of what lies there: floor, street or ground
            z = zt(V); k = shapely.contains_xy(FLAT, V[:, 0], V[:, 1]); z[k] = 0
            if skip != "low" and not LX.is_empty: k = shapely.contains_xy(LX, V[:, 0], V[:, 1]); z[k] = zline(LT, low, V[k]) if k.any() else z[k]
            return z
        for g, name in ((HC, "high"), (LX, "low"), (FLAT, "flat")):
            for q in polys(areas(g)):
                for ring in (q.exterior, *q.interiors):
                    c = np.array(shapely.segmentize(LineString(ring.coords), 3.0).coords)
                    if len(c) < 3: continue
                    if not Polygon(ring).exterior.is_ccw: c = c[::-1]
                    sg = 1 if ring is q.exterior else -1; m = (c[1:] + c[:-1])/2; t_ = np.diff(c, axis=0); t_ /= np.maximum(np.hypot(*t_.T), 1e-6)[:, None]; o_ = np.c_[t_[:, 1], -t_[:, 0]]*sg; om = m + o_*0.3
                    use = shapely.contains_xy(Zp, m[:, 0], m[:, 1])
                    if name != "high" and not HC.is_empty: use &= ~shapely.contains_xy(HC, om[:, 0], om[:, 1])
                    if name == "flat" and not LX.is_empty: use &= ~shapely.contains_xy(LX, om[:, 0], om[:, 1])
                    nv = np.r_[o_, o_[:1]]; nv[1:-1] = (o_[1:] + o_[:-1]); nv /= np.maximum(np.hypot(*nv.T), 1e-6)[:, None]
                    zi = zline(HT_, high, c) if name == "high" else zline(LT, low, c) if name == "low" else np.zeros(len(c)); zo = other(c + nv*0.05 if name != "high" else c + nv*0.35, name)
                    a = 0; d_ = zi - zo
                    while a < len(m):
                        if not use[a] or max(abs(d_[a]), abs(d_[a+1])) < 0.05: a += 1; continue
                        b = a; up__ = d_[a] + d_[a+1] > 0
                        while b + 1 < len(m) and use[b+1] and max(abs(d_[b+1]), abs(d_[b+2])) >= 0.05 and (d_[b+1] + d_[b+2] > 0) == up__: b += 1
                        k = slice(a, b + 2); T_ = np.maximum(zi, zo)[k]; F_ = np.minimum(zi, zo)[k]; W_.append((np.c_[c[k], T_], F_, name)); a = b + 1
        return out, W_, extra
    opened_ = lambda g, r_: g.buffer(-r_, join_style="mitre").buffer(r_, join_style="mitre").intersection(g)
    polys2 = lambda g: [] if g.is_empty else [g] if g.geom_type == "Polygon" else [q for q in getattr(g, "geoms", []) if q.geom_type == "Polygon" and q.area > 0.01]
    flat_t = STRtree(geo[flat]); zl_ = sorted(polys(ZONE), key=lambda q: -q.area); only_ = os.environ.get("ONLY")           # ONLY=lon,lat,radius: a quick look at one place
    if only_: a, b, c = map(float, only_.split(",")); q_ = Point((a - LON0)*KX, (b - LAT0)*KY).buffer(c); zl_ = [q for q in zl_ if q.intersects(q_)]
    def _z(q):
        try: return zone_job(q)
        except Exception as e: import traceback; traceback.print_exc(); return None
    from multiprocessing import get_context
    with get_context("fork").Pool(3) as pool: res_ = pool.map(_z, zl_, 1)
    DONE = unary_union([q for q, r_ in zip(zl_, res_) if r_]); shapely.prepare(DONE); nb_ = nw_ = 0
    def without(m):                                              # the guessed slope, cut away inside the measured areas
        tag, v, z, t = m
        if tag not in ("bank", "wall") : return m
        T3 = np.array(t).reshape(-1, 3); V = np.array(v, float); g = shapely.polygons(V[T3]); hit = shapely.intersects(DONE, g)
        if not hit.any(): return m
        idx, v2, z2, t2 = {}, [], [], []
        for tr, q, h in zip(T3, g, hit):
            ps = [q] if not h else [] if DONE.covers(q) else polys2(q.difference(DONE)); M = None
            for w in ps:
                for a in ([w] if w is q else cut(w)):
                    for p in a.exterior.coords[:3]:
                        k = (round(p[0], 2), round(p[1], 2))
                        if k not in idx:
                            if M is None: A = np.c_[V[tr] - V[tr[0]], np.ones(3)]; M = np.linalg.lstsq(A, np.array(z, float)[tr], rcond=None)[0]
                            idx[k] = len(v2); v2.append(k); z2.append(float(M @ [p[0] - V[tr[0]][0], p[1] - V[tr[0]][1], 1]))
                        t2.append(idx[k])
        return (tag, v2, z2, t2) if t2 else None
    meshL = [q for q in map(without, meshL) if q]; meshH = [q for q in map(without, meshH) if q]
    def outside(walls):
        out = []
        for w, who in walls:
            run = []
            for a, b, x in zip(w, w[1:], who):
                n = max(1, int(math.dist(a[:2], b[:2])/1.5))
                for h in range(n):
                    p, q = (tuple(a[k] + (b[k] - a[k])*u/n for k in range(3)) for u in (h, h + 1))
                    if DONE.contains(Point((p[0] + q[0])/2, (p[1] + q[1])/2)): run = []; continue
                    if not run: run = [p]; out.append((run, []))
                    run.append(q); out[-1][1].append(x)
        return [((k := thin(a, 0.02, 0.03)), [b[0]]*len(k)) for a, b in out if len(a) > 1]
    wallL, wallH = outside(wallL), outside(wallH)
    for r_ in res_:
        if not r_: continue
        for m in r_[0]: meshL.append(m); nb_ += len(m[3])//3
        for top_l, foot, name in r_[1]:
            i = 0; h_ = top_l[:, 2] - foot; cls = np.where((h_[1:] + h_[:-1])/2 > 1.25, 1, 0)
            for a in range(1, len(cls) - 1):
                if cls[a-1] == cls[a+1]: cls[a] = cls[a-1]
            while i < len(cls):
                j = i
                while j + 1 < len(cls) and cls[j+1] == cls[i]: j += 1
                q = top_l[i:j+2]; f = foot[i:j+2]; m = (q[1:] + q[:-1])/2; t_ = np.diff(q[:, :2], axis=0); t_ /= np.maximum(np.hypot(*t_.T), 1e-6)[:, None]
                rl_f = [int(cls[i] and x > 1.8 and not y) for x, y in zip((h_[i:j+1] + h_[i+1:j+2])/2, crossed(m[:, :2], m[:, 2], t_, np.full(len(m), -1)))]
                if dtree.geometries.size: 
                    for a, b in zip(*dtree.query(shapely.points(m[:, :2]), predicate="within")):
                        if decks[b]["m"] > m[a, 2] - 1: rl_f[a] = 0
                i4 = [0]                                      # corners only where the wall bends
                while i4[-1] < len(q) - 1:
                    a = i4[-1]; b = a + 1
                    while b + 1 < len(q) and rl_f[b] == rl_f[a] and np.hypot(*(q[b+1, :2] - q[a, :2])) < 40:
                        t2 = (np.hypot(*(q[a:b+2, :2] - q[a, :2]).T)/max(np.hypot(*(q[b+1, :2] - q[a, :2])), 1e-6))[:, None]; Q2 = np.c_[q, f][a:b+2]
                        if abs(Q2 - (Q2[0] + (Q2[-1] - Q2[0])*t2)).max() > 0.09: break
                        b += 1
                    i4.append(b)
                q, f, rl_f = q[i4], f[i4], [rl_f[a] for a in i4[:-1]]
                items.append({"k": "rail" if name == "high" else "road", "b": 17, "w": 1, "c": "wall" if cls[i] else "bank", "q": enc([tuple(p) for p in q]), "d": [round(v*50) for v in f], "f": rl_f}); nw_ += j + 1 - i; i = j + 1
    print("measured ground: triangles", nb_, "wall pieces", nw_, flush=True)

# ---- railings and the edges of bridges, checked against the finished ground: only where it really drops beside them
if len(sys.argv) > 6:
    TRI, TZ = [], []
    for _, v, z, t in meshL + meshH:
        if len(t): q = np.array(v, float)[np.array(t).reshape(-1, 3)]; TRI.append(q); TZ.append(np.array(z, float)[np.array(t).reshape(-1, 3)])
    TRI, TZ = np.concatenate(TRI), np.concatenate(TZ); ttree = STRtree(shapely.polygons(TRI)); BT = STRtree([b[0] for b in bodies]); single = [d for d in decks if not d.get("b") and not d.get("h")]; DT = STRtree([d["s"] for d in single]); cutn = Counter()
    unq = lambda q: np.cumsum(np.array(q, float).reshape(-1, 3), 0)*[KX/1e6, KY/1e6, 1/50] + 0
    def beside(P, Z, own=None):                                  # height of what lies there: ground, street or another bridge at about this height
        g = ground(P, Z)
        for i, j in zip(*BT.query(shapely.points(P), predicate="within")):
            if j == own: continue
            w = deck_z(bodies[j][1], P[i:i+1])[0]
            if w < Z[i] + 0.5: g[i] = max(g[i], w)
        for i, j in zip(*DT.query(shapely.points(P), predicate="within")):
            w = line_z(single[j]["p"], [p[2] for p in single[j]["p"]], P[i:i+1])[0][0]
            if w < Z[i] + 0.5: g[i] = max(g[i], w)
        return g
    def runs(k, L, on=4.0, off=2.0):                             # no short bits, no short gaps
        for val, lim in ((False, off), (True, on)):
            a = 0
            while a < len(k):
                b = a
                while b + 1 < len(k) and k[b+1] == k[a]: b += 1
                if k[a] == val and L[a:b+1].sum() < lim and (val or 0 < a and b + 1 < len(k)): k[a:b+1] = not val
                a = b + 1
        return k
    LO_ = np.array([LON0*KX, LAT0*KY, 0]); keep_ = []; nb = 0
    for it in items:
        if it["b"] == 16:
            nb += 1; e2, f2 = [], []
            for e, f in zip(it["e"], it["f"]):
                c = unq(e) - LO_; n = [max(1, math.ceil(math.dist(a[:2], b[:2])/1.0)) for a, b in zip(c, c[1:])]; q = np.concatenate([a + (b - a)*np.arange(m)[:, None]/m for a, b, m in zip(c, c[1:], n)] + [c[-1:]])
                m = (q[1:] + q[:-1])/2; t_ = np.diff(q[:, :2], axis=0); L_ = np.maximum(np.hypot(*t_.T), 1e-6); o = np.c_[t_[:, 1], -t_[:, 0]]/L_[:, None]; o *= 1 if not shapely.contains_xy(bodies[nb-1][0], *(m[len(m)//2, :2] + o[len(m)//2]*0.2)) else -1
                k = m[:, 2] - beside(m[:, :2] + o*0.9, m[:, 2], nb - 1) > 0.8; k &= m[:, 2] - beside(m[:, :2] + o*2.0, m[:, 2], nb - 1) > 0.5; k = runs(k, L_); cutn["edge off"] += int((np.repeat(f, n) > k).sum())
                i4 = [0]                                         # corners only where it bends or the railing begins or ends
                while i4[-1] < len(q) - 1:
                    a = i4[-1]; b = a + 1
                    while b + 1 < len(q) and k[b] == k[a]:
                        t2 = (np.hypot(*(q[a:b+2, :2] - q[a, :2]).T)/max(math.dist(q[b+1, :2], q[a, :2]), 1e-6))[:, None]
                        if b - a > 14 or abs(q[a:b+2] - (q[a] + (q[b+1] - q[a])*t2)).max() > 0.03: break
                        b += 1
                    i4.append(b)
                e2.append(enc([tuple(x) for x in q[i4]])); f2.append([int(k[a]) for a in i4[:-1]])
            it["e"], it["f"] = e2, f2
        elif it["b"] == 14 or it["b"] == 17 and any(it.get("f", [])):
            c = unq(it["q"]) - LO_; n = [max(1, math.ceil(math.dist(a[:2], b[:2])/1.0)) for a, b in zip(c, c[1:])]; q = np.concatenate([a + (b - a)*np.arange(m)[:, None]/m for a, b, m in zip(c, c[1:], n)] + [c[-1:]])
            m = (q[1:] + q[:-1])/2; t_ = np.diff(q[:, :2], axis=0); L_ = np.maximum(np.hypot(*t_.T), 1e-6); o = np.c_[t_[:, 1], -t_[:, 0]]/L_[:, None]; g = [m[:, 2] - beside(m[:, :2] + o*x, m[:, 2]) for x in (0.9, -0.9)]
            k = np.maximum(*g) > 0.8
            if it["b"] == 17: k &= np.repeat(np.array(it["f"], bool), n) & (np.minimum(*g) < 1.2)
            top = np.zeros(len(m), bool)                         # a bridge lies over it or at its height
            for i, j in zip(*BT.query(shapely.points(m[:, :2]), predicate="dwithin", distance=0.15)): top[i] |= deck_z(bodies[j][1], m[i:i+1, :2])[0] > m[i, 2] - 1.2
            if it["b"] == 17:
                for i, j in zip(*DT.query(shapely.points(m[:, :2]), predicate="within")): top[i] |= line_z(single[j]["p"], [p[2] for p in single[j]["p"]], m[i:i+1, :2])[0][0] > m[i, 2] - 1.2
            k = runs(k & ~top, L_) & ~top; cutn["railing off"] += int((~k).sum()); a = 0
            while a < len(k):
                if not k[a]: a += 1; continue
                b = a
                while b + 1 < len(k) and k[b+1]: b += 1
                if L_[a:b+1].sum() > 3: keep_.append({"k": it["k"], "b": 14, "w": 1, "q": enc(thin([tuple(x) for x in q[a:b+2]], 0.05, 0.05))})
                a = b + 1
            if it["b"] == 14: it["b"] = 0
            else: it["f"] = [0]*len(it["f"])
    for it in items:                                             # the top of a wall never shows through the deck it carries
        if it["b"] != 17: continue
        c = unq(it["q"]) - LO_; n = [max(1, math.ceil(math.dist(a[:2], b[:2])/3)) for a, b in zip(c, c[1:])]; q = np.concatenate([a + (b - a)*np.arange(m)[:, None]/m for a, b, m in zip(c, c[1:], n)] + [c[-1:]]); fo = np.concatenate([a + (b - a)*np.arange(m)/m for a, b, m in zip(it["d"], it["d"][1:], n)] + [np.array(it["d"][-1:], float)]); hit = 0
        for i, j in zip(*BT.query(shapely.points(q[:, :2]), predicate="dwithin", distance=0.3)):
            w = deck_z(bodies[j][1], q[i:i+1, :2])[0]
            if abs(w - q[i, 2]) < 1: q[i, 2] = min(q[i, 2], w - .45); hit = 1
        for i, j in zip(*DT.query(shapely.points(q[:, :2]), predicate="within")):
            w = line_z(single[j]["p"], [p[2] for p in single[j]["p"]], q[i:i+1, :2])[0][0]
            if abs(w - q[i, 2]) < 1: q[i, 2] = min(q[i, 2], w - .45); hit = 1
        if hit: it["q"] = enc([tuple(x) for x in q]); it["d"] = [round(float(x)) for x in np.minimum(fo, q[:, 2]*50)]; it["f"] = [0]*(len(q) - 1)
    items = [it for it in items if it["b"]] + keep_; print("checked against the ground", dict(cutn), "railings now", len(keep_), flush=True)

# ---- the ground
def steep(tag, v, z, t):                                         # where a street or track surface climbs steeply to its neighbour it is a slope (green), or an abutment (concrete)
    if tag not in ("road", "path", "tram", "rail"): return [(tag, v, z, t)]
    T3 = np.array(t).reshape(-1, 3); V = np.c_[np.array(v, float), np.array(z, float)][T3]; n = np.cross(V[:, 1] - V[:, 0], V[:, 2] - V[:, 0]); g = np.hypot(n[:, 0], n[:, 1])/np.maximum(abs(n[:, 2]), 1e-6)
    kind = np.where((g > 1.3) & (np.ptp(V[:, :, 2], axis=1) > 1), "wall", np.where(g > 0.3, "bank", tag)); out = []
    for k in sorted(set(kind)):
        q = T3[kind == k]; u, i = np.unique(q, return_inverse=True); out.append((str(k), [v[a] for a in u], [z[a] for a in u], i.ravel().tolist()))
    return out
for tag, v, z, t in [q for m in meshL + meshH for q in steep(*m)]: items.append({"k": tag if tag not in ("bank", "wall") else "rail", "b": 11, "w": 1, "c": tag, "q": enc([(*p, round(float(h)*20)/20) for p, h in zip(v, z)]), "t": dt(t)})
for w, who in wallL:
    u = [1 if S.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) or (abs(a[2]) < 8 and not free_edge(a, b, 0.0)) else 0 for a, b in zip(w, w[1:])]; items.append({"k": str(who[0]), "b": 6, "w": 1, "q": enc(w), "u": u})
for w, who in wallH: items.append({"k": str(who[0]), "b": 6, "w": 1, "q": enc(w), "f": [0]*(len(w) - 1)})

# ---- tunnel mouths
deg = defaultdict(set)
for i, e in enumerate(E):
    for p in (e[2], e[3]): deg[(round(p[0], 1), round(p[1], 1), H[e[0]]["k"])].add((int(fl[i]), i))
nm = 0
for (x, y, k), s in deg.items():
    fs = {f for f, _ in s}
    if 2 not in fs or not fs & {0}: continue
    i = next(i for f, i in s if f == 0); z = E[i][2][2] if math.dist(E[i][2][:2], (x, y)) < 0.2 else E[i][3][2]
    if k in ("road", "tram") or z > -2.0: continue                # short street tunnels are open below their lid
    if (x, y) and k == "path" and z > -2.2: continue
    a, b = E[i][2], E[i][3]; items.append({"k": k, "b": 10, "w": round(hw[i]*2, 1), "q": enc([(x, y, z)]), "a": round(math.atan2(b[1] - a[1], b[0] - a[0]), 3)}); nm += 1

# ---- heights along the lines, for vehicles and for the drawn tracks and streets
drawn = STRtree([LineString([((p[0] - LON0)*KX, (p[1] - LAT0)*KY) for p in c]) for f in T["features"] for c in (f["geometry"]["coordinates"] if f["geometry"]["type"] == "MultiLineString" else [f["geometry"]["coordinates"]]) if len(c) > 1])
DS = Many([d["s"] for d in decks]); np_ = 0; near = lambda p: OL.near(p, 9) or OH.near(p, 9) or DS.near(p, 9)
for li, l in enumerate(H):
    P = l["p"]; on = [abs(p[2]) > 0.02 and not ((li, min(j, len(P) - 2)) in deep) for j, p in enumerate(P)]
    if l["k"] in ("road", "path") and not (l["k"] == "path" and not any(on)): on = [o or near(Point(p[:2])) for o, p in zip(on, P)]
    if l["k"] in ("rail", "tram") and not any((li, j) in deep for j in range(len(P) - 1)) and not len(drawn.query(LineString([p[:2] for p in P]).interpolate(0.5, normalized=True), predicate="dwithin", distance=1.5)): on = [True]*len(P)
    j = 0
    while j < len(P):
        if not on[j]: j += 1; continue
        k = j
        while k + 1 < len(P) and on[k+1]: k += 1
        q = P[max(0, j - 1):k + 2]
        if len(q) > 1:
            it = {"k": l["k"], "b": 8, "w": round(l["w"], 1), "q": enc(thin(q, 0.08, 0.05))}
            if l["k"] in ("rail", "tram") and not len(drawn.query(LineString([p[:2] for p in q]).interpolate(0.5, normalized=True), predicate="dwithin", distance=1.5)): it["rail"] = 1       # a track the page does not draw itself
            items.append(it); np_ += 1
        j = k + 1
# ---- railway platforms, at the height of the track beside them
rl_ = np.where(body & (kd == "rail") & (fl != 2))[0]; rt_ = STRtree(geo[rl_])
for g in PLF:
    if rt_.query_nearest(g, max_distance=8, all_matches=False).size == 0: continue
    v = shapely.get_coordinates(shapely.segmentize(g.exterior, 20.0))[:-1]; p = shapely.points(v); i = rl_[rt_.nearest(p)]; z = ZA[i] + (ZB[i] - ZA[i])*shapely.line_locate_point(geo[i], p)/LEN[i]
    idx = {(round(a, 2), round(b, 2)): n for n, (a, b) in enumerate(v)}; t = [idx.get((round(c[0], 2), round(c[1], 2))) for w in cut(Polygon(v)) for c in w.exterior.coords[:3]]
    if None in t or not t: print("platform skipped", round(g.area)); continue
    items.append({"k": "rail", "b": 13, "w": 1, "q": enc([(*a, float(h)) for a, h in zip(v, z)]), "t": dt(t)})
# ---- the banks and the mound of the Völkerschlachtdenkmal (build_hill.py)
hill = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hill.json")
if os.path.exists(hill):
    for h in json.load(open(hill))["items"]: items.append({"k": "path", "b": 11, "w": 1, "c": h["c"], "q": enc(h["v"]), "t": dt(h["t"])})
# ---- the portals: one front across both tracks; what lies low behind it goes, the page draws the tube there
def dec(q):
    o, a = [], [0, 0, 0]
    for i in range(0, len(q), 3): a = [a[k] + q[i+k] for k in range(3)]; o.append(((a[0]/1e6 - LON0)*KX, (a[1]/1e6 - LAT0)*KY, a[2]/50))
    return o
todo = list(portal)
while todo:
    g = [todo.pop(0)]; g += [q for q in todo if math.dist(q[:2], g[0][:2]) < 14 and math.cos(q[2] - g[0][2]) > 0.8]; todo = [q for q in todo if q not in g]
    a = math.atan2(sum(math.sin(q[2]) for q in g), sum(math.cos(q[2]) for q in g)); c, s_ = math.cos(a), math.sin(a)
    U = [q[0]*c + q[1]*s_ for q in g]; V_ = [-q[0]*s_ + q[1]*c for q in g]; u0 = min(U) - 2.5; mid = (min(V_) + max(V_))/2; half = (max(V_) - min(V_))/2 + 3.1; z = min(q[3] for q in g)
    at = lambda u, v: (u*c - v*s_, u*s_ + v*c)
    R = Polygon([at(u0, mid - half - 13), at(u0 + 45, mid - half - 13), at(u0 + 45, mid + half + 13), at(u0, mid + half + 13)]); shapely.prepare(R); new = []
    for it in items:
        if it["b"] not in (6, 11): new.append(it); continue
        P = dec(it["q"]); m = shapely.box(min(p[0] for p in P), min(p[1] for p in P), max(p[0] for p in P), max(p[1] for p in P))
        if not R.intersects(m): new.append(it); continue
        if it["b"] == 6:
            run = []; runs = []
            for k in range(len(P) - 1):
                n = max(1, int(math.dist(P[k][:2], P[k+1][:2])/0.5))
                for h in range(n):
                    p, q = ([P[k][w] + (P[k+1][w] - P[k][w])*t/n for w in range(3)] for t in (h, h + 1))
                    if R.contains(Point((p[0] + q[0])/2, (p[1] + q[1])/2)) and p[2] < 0.5: run = []; continue
                    if not run: run = [k, p]; runs.append(run)
                    run.append(q)
            for run in runs: L_ = thin(run[1:]); new.append({**{k: v for k, v in it.items() if k not in "quf"}, "q": enc(L_), **{k: [it[k][run[0]]]*(len(L_) - 1) for k in "uf" if k in it}})
            continue
        T_ = undt(it["t"]); v2, t2 = [], []
        for k in range(0, len(T_), 3):
            tr = [P[w] for w in T_[k:k+3]]; q = Polygon([p[:2] for p in tr])
            if min(p[2] for p in tr) > -0.05 or q.area < 1e-4 or not R.intersects(q): parts_ = [tr]
            else:
                M = np.linalg.solve(np.array([[p[0] - tr[0][0], p[1] - tr[0][1], 1] for p in tr]), [p[2] for p in tr])
                parts_ = [[(x, y, float(M @ [x - tr[0][0], y - tr[0][1], 1])) for x, y in w.exterior.coords[:3]] for w in cut(q.difference(R)) if w.area > 0.01]
            for w in parts_:
                for p in w: t2.append(len(v2)); v2.append(p)
        if t2:
            idx, v3, t3 = {}, [], []
            for w in t2:
                k = tuple(round(x, 2) for x in v2[w]);
                if k not in idx: idx[k] = len(v3); v3.append(v2[w])
                t3.append(idx[k])
            new.append({**it, "q": enc(v3), "t": dt(t3)})
    items = new; x, y = at(u0, mid)
    items = [it for it in items if not (it["b"] == 10 and it["k"] == "rail" and math.dist(dec(it["q"])[0][:2], (x, y)) < 16)]
    items.append({"k": "rail", "b": 10, "w": round(2*half, 1), "q": enc([(x, y, z)]), "a": round(a, 3), "t": sorted(round(v - mid, 1) for v in V_)})
# ---- the steel truss arch of the Brandenburger Straße bridge (1910), measured in the surface model DOM1: [middle of its ends, width, height of the top chord above the street]
for a, b, w, h in [((1684.4, 1215.2), (1677.7, 1124.4), 14.1, 14.7)]:
    ds = [d for d in decks if d["k"] == "road" and d["g"].distance(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) < 5]; z = deck_z(ds, [a, b]) if ds else (7.4, 7.1); items.append({"k": "road", "b": 18, "w": w, "r": h, "q": enc([(*a, float(z[0])), (*b, float(z[1]))])})
for n, a, b, w, d, lanes, L, at_ in ENT:                          # the opening in the ground (what one walks on), and what the page needs for the model
    v = [(*at_(t, s*w/2), z) for t, z in ((0, -0.06), (0.6, -0.06), (L - 1.2, -d), (L, -d)) for s in (-1, 1)]
    items.append({"k": "path", "b": 11, "w": 1, "c": "wall", "q": enc(v), "t": dt([i for k in (0, 2, 4) for i in (k, k + 2, k + 3, k, k + 3, k + 1)])})
    items.append({"k": "path", "b": 15, "w": w, "q": enc([(*a, 0), (*b, -d)]), "n": n, "l": lanes})
json.dump({"source": W0["source"] + "; heights: GeoSN, dl-de/by-2-0", "v": 2, "items": items}, open(sys.argv[4], "w"), separators=(",", ":"))
sz = Counter()
for it in items: sz[it["b"]] += len(json.dumps(it, separators=(",", ":")))
print("mouths", nm, "profiles", np_, "| kB per type", {k: v//1000 for k, v in sz.items()})
