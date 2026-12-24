#!/usr/bin/env python3
"""public/bridges.json from measured heights: cuttings, embankments, bridges, piers and tunnel mouths as pieces for the page.

Usage: build_structures.py heights.json water.json public/tracks.json public/bridges.json
(heights.json from build_heights.py; water.json: any bridges.json with the b 4 water pieces from build_bridges.py)

Items {"k": kind, "b": type, "w": width m, "q": points}; q is delta coded: [lon, lat, z, dlon, dlat, dz, ...] in 1e-6 degrees / 2 cm.
  b 1 deck (h 1: heights only, part of a slab)   b 4 water           b 6 wall {u: under a slab, f: railing}    b 7 slab {q, t, e: edges, f: railing}
  b 8 height profile of a line                   (the ground opens wherever a b 11 surface is low)            b 10 tunnel mouth {a: direction}
  b 11 ground surface {q, t, c: rail | tram | road | path | bank}, low or high                                  b 12 piers {q: tops, d: feet, a: directions}
"""
import json, math, sys
from collections import defaultdict, Counter
import numpy as np, shapely
from shapely import LineString, Point, Polygon, STRtree, box
from shapely.ops import unary_union

LAT0, LON0 = 51.34, 12.37
KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
H = json.load(open(sys.argv[1]))["lines"]; W0 = json.load(open(sys.argv[2])); T = json.load(open(sys.argv[3]))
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


# less than 35 cm off the street does not count: such a line lies on the street, and leaves it from there without a step
for l in H:
    for p in l["p"]: a = abs(p[2]); p[2] = 0.0 if a <= 0.35 else math.copysign(2*(a - 0.35) if a < 0.7 else a, p[2])

# ---- edges
E = []                                                           # (line, j, a, b, flag, za, zb)
for li, l in enumerate(H):
    l["w"] = width(l); P = l["p"]; bk = np.array(l["b"], float)   # measured slopes, evened out along the line
    if len(bk) > 2:
        m = np.pad(bk, ((3, 3), (0, 0)), mode="edge"); bk = np.median(np.stack([m[t:t + len(bk)] for t in range(7)]), axis=0)
    l["b"] = bk.tolist()
    for j, (a, b) in enumerate(zip(P, P[1:])):
        if math.dist(a[:2], b[:2]) > 0.05: E.append((li, j, a, b, l["f"][j]))
# length of each tunnel run: long railway ones are the City Tunnel
deep = set()
for li, l in enumerate(H):
    if l["k"] == "rail" and 2 in l["f"] and all(abs(p[2]) < 0.01 for p, f in zip(l["p"], l["f"]) if f == 2) : deep |= {(li, j) for j, f in enumerate(l["f"]) if f == 2}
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


areas = lambda g: unary_union(list(polys(g)))                    # areas only, no stray lines
def surface(sel, sign, cell):
    """floor/top of all low (high) lines as one surface, the slopes to street level around it, and what is left as walls"""
    s = shapely.buffer(geo[sel], hw[sel] + 0.35, cap_style="flat", join_style="mitre")
    ends = shapely.buffer(geo[sel], np.minimum(hw[sel], 2.6), quad_segs=2)                    # round joints between edges
    core = unary_union([unary_union(list(s)), unary_union(list(ends))])
    rl = sel[kd[sel] == "rail"]
    if len(rl) > 1: core = core.union(unary_union(list(shapely.buffer(geo[rl], 2.2, quad_segs=1))).buffer(5.5, quad_segs=2).buffer(-5.7, quad_segs=2))       # gravel between the tracks of a yard
    core = core.buffer(1.8, quad_segs=2).buffer(-1.8, quad_segs=2)
    # what must stay free: things on street level (and on the other side of it)
    other = np.concatenate([flat, high if sign < 0 else low]); od = other[shapely.dwithin(geo[other], core, 14)] if len(other) < 1 else other[np.unique(tree_other(other, core))]
    keep = unary_union(list(shapely.buffer(geo[od], hw[od] + 0.3, cap_style="flat")))
    core = core.difference(keep.difference(unary_union(list(shapely.buffer(geo[sel], np.minimum(hw[sel], 2.4), cap_style="flat")))))
    if sign > 0:                                                 # a yard on a bank stays open above the ramps and cuttings in it
        cutg = [OL.g[i] for i in OL.t.query(core, predicate="intersects")]
        if cutg: core = areas(core.difference(unary_union(cutg).difference(unary_union(list(shapely.buffer(geo[sel], np.minimum(hw[sel], 2.2), cap_style="flat"))))))
    core = unary_union([Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 45]) for q in polys(core.simplify(0.4)) if q.area > 30])
    ctree = STRtree(geo[sel])
    def height(x, y):
        x, y = np.asarray(x), np.asarray(y); p = shapely.points(x, y); i = sel[ctree.nearest(p)]; u = shapely.line_locate_point(geo[i], p)/LEN[i]
        return ZA[i] + (ZB[i] - ZA[i])*u, i
    # slopes: as wide as measured
    B = []
    for i in sel:
        li, j, a, b, _ = E[i]; d = math.dist(a[:2], b[:2]); nx, ny = -(b[1] - a[1])/d, (b[0] - a[0])/d; bk = H[li]["b"]
        for si, sg in enumerate((1, -1)):
            w = []
            for q, z in ((bk[j][si], abs(a[2])), (bk[j+1][si], abs(b[2]))):
                w.append(z*1.5 if q >= 14 else 0 if q*1.0 < z*0.45 or (q <= 1 and z > 1) else min(max(q, z*0.9), 10))
            if max(w) < 0.3: continue
            h0 = hw[i]*0.9; B.append(Polygon([(a[0] + nx*sg*h0, a[1] + ny*sg*h0), (b[0] + nx*sg*h0, b[1] + ny*sg*h0), (b[0] + nx*sg*(hw[i] + 0.3 + w[1]), b[1] + ny*sg*(hw[i] + 0.3 + w[1])), (a[0] + nx*sg*(hw[i] + 0.3 + w[0]), a[1] + ny*sg*(hw[i] + 0.3 + w[0]))]))
    slopes = unary_union([q.buffer(0.3, quad_segs=1) for q in B if q.is_valid]).buffer(2, quad_segs=2).buffer(-2.6, quad_segs=2).buffer(0.6, quad_segs=2).difference(keep) if B else Polygon()
    allp = unary_union([core, slopes]); allp = unary_union([Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 45]) for q in polys(allp.simplify(0.6)) if q.area > 30])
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
    near_rail = railp.buffer(6, quad_segs=2)                      # gravel only beside tracks; between two carriageways lies a green strip
    out += [("rail", *m) for m in level(rest.intersection(near_rail))] + [("bank", *m) for m in level(rest.difference(near_rail))]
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
def dt(t):                                                       # triangles: first corner from the last triangle's, the others from the first
    o, p = [], 0
    for i in range(0, len(t), 3): a, b, c = map(int, t[i:i+3]); o += [a - p, b - a, c - a]; p = a
    return o
shapely.prepare(S); rails = 0
for q in polys(S):
    q = Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 40]); v, t = tris(q); e, f = [], []
    for ring in (q.exterior, *q.interiors):
        c = list(LineString(ring.coords).segmentize(4).coords); e.append(enc(c)); f.append([1 if OL.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) and hL([(a[0] + b[0])/2], [(a[1] + b[1])/2])[0][0] < -1.2 else 0 for a, b in zip(c, c[1:])]); rails += sum(f[-1])
    items.append({"k": "road", "b": 7, "w": 1, "q": enc([(*p, 0.04) for p in v]), "t": dt(t), "e": e, "f": f})
print("decks", len(decks), "in slabs", sum(1 for d in decks if d.get("h")), "slabs", len(polys(S)), flush=True)
for d in decks: items.append({"k": d["k"], "b": 1, "w": round(d["w"], 1), "q": enc(thin(d["p"])), **({"h": 1} if d.get("h") else {})})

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

# ---- the ground
for tag, v, z, t in meshL + meshH: items.append({"k": tag if tag != "bank" else "rail", "b": 11, "w": 1, "c": tag, "q": enc([(*p, float(h)) for p, h in zip(v, z)]), "t": dt(t)})
for w, who in wallL:
    u = [1 if S.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) else 0 for a, b in zip(w, w[1:])]; items.append({"k": str(who[0]), "b": 6, "w": 1, "q": enc(w), "u": u})
decksu = Many([d["s"].buffer(1.0) for d in decks if d["m"] > 0.7])
for w, who in wallH: items.append({"k": str(who[0]), "b": 6, "w": 1, "q": enc(w), "f": [1 if a[2] > 1.2 and not decksu.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) else 0 for a, b in zip(w, w[1:])]})

# ---- tunnel mouths
deg = defaultdict(set)
for i, e in enumerate(E):
    for p in (e[2], e[3]): deg[(round(p[0], 1), round(p[1], 1), H[e[0]]["k"])].add((int(fl[i]), i))
for li, j in deep:                                               # the City Tunnel itself is not in the edges
    for p in H[li]["p"][j:j+2]: deg[(round(p[0], 1), round(p[1], 1), H[li]["k"])].add((2, -1))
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
json.dump({"source": W0["source"] + "; heights: GeoSN, dl-de/by-2-0", "v": 2, "items": items}, open(sys.argv[4], "w"), separators=(",", ":"))
sz = Counter()
for it in items: sz[it["b"]] += len(json.dumps(it, separators=(",", ":")))
print("mouths", nm, "profiles", np_, "| kB per type", {k: v//1000 for k, v in sz.items()})
