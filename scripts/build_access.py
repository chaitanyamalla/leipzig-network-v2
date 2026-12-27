#!/usr/bin/env python3
"""Stairs, ramps and lifts at bridges and platforms. Runs after clear_ways.py.

Usage: build_access.py heights.json bridges.json lifts.json OUT.json
  - mapped steps with a height become real stairs (item 19: middle line with heights, width, r: 1 a ramp, d: height of the ground below), with treads, side beams, handrails and posts drawn by the page
  - on railway platforms nothing but the platform itself is ground: earth, banks and walls under stairs and ramps there are taken out
  - lifts (OpenStreetMap highway=elevator, [[lon, lat], ...]) become glass towers from the lowest to the highest way beside them (item 20)
  - on embankments beside stairs there is grass, not pavement
"""
import json, math, sys
from collections import Counter
import numpy as np, shapely
from shapely import LineString, Point, Polygon, STRtree
from shapely.ops import substring, unary_union

LON0, LAT0 = 12.37, 51.34; KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0)); TOP = 0.92
polys = lambda g: [q for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and not q.is_empty]
lines = lambda g: [q for q in getattr(g, "geoms", [g]) if q.geom_type == "LineString" and q.length > 0.05]


def enc(pts):
    out, a = [], (0, 0, 0)
    for p in pts: c = (round((LON0 + p[0]/KX)*1e6), round((LAT0 + p[1]/KY)*1e6), round(p[2]*50)); out += [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; a = c
    return out


def dec(q): a = np.array(q, float).reshape(-1, 3).cumsum(0); return np.c_[(a[:, 0]/1e6 - LON0)*KX, (a[:, 1]/1e6 - LAT0)*KY, a[:, 2]/50]
def undt(d): d = np.array(d).reshape(-1, 3); a = d[:, 0].cumsum(); return np.c_[a, a + d[:, 1], a + d[:, 2]]


def mesh(tr):                                                    # corners [[x, y, z]*3, ...] -> q, t
    idx, v, t, o, p = {}, [], [], [], 0
    for c in tr:
        k3 = []
        for k in (tuple(np.round(p_, 2)) for p_ in c):
            if k not in idx: idx[k] = len(v); v.append(k)
            k3.append(idx[k])
        if len(set(k3)) == 3: t.append(k3)
    for a, b, c in t: o += [a - p, b - a, c - a]; p = a
    return enc(v), o


def zat(T, p):                                                   # height of a triangle's plane at points
    a, b, d = T[:, 0], T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]; e = p - a[:, :2]; D = b[:, 0]*d[:, 1] - b[:, 1]*d[:, 0]; D = np.where(abs(D) < 1e-6, 1e-6, D)
    return a[:, 2] + (e[:, 0]*d[:, 1] - e[:, 1]*d[:, 0])/D*b[:, 2] + (b[:, 0]*e[:, 1] - b[:, 1]*e[:, 0])/D*d[:, 2]


A_ = json.load(open(sys.argv[1]))["lines"]; H = [l for l in A_ if l["k"] == "path"]; roads = STRtree([LineString(np.array(l["p"])[:, :2]) for l in A_ if l["k"] == "road" and len(l["p"]) > 1]); D = json.load(open(sys.argv[2])); items = D["items"]; stat = Counter()
prof = [(dec(it["q"])) for it in items if it["b"] == 8 and it["k"] == "path"]; S = np.array([(v[i], v[i+1]) for v in prof for i in range(len(v) - 1) if np.hypot(*(v[i+1] - v[i])[:2]) > .05]); PT = STRtree(shapely.linestrings(S[:, :, :2]))
plat = [(Polygon(v[:, :2]).buffer(0), v) for v in (dec(it["q"]) for it in items if it["b"] == 13)]; PLT = STRtree([p for p, _ in plat])
def ptop(x, y, r=0.0):                                           # top of the platform here
    q = PLT.query(Point(x, y), predicate="dwithin", distance=r)
    if not len(q): return None
    v = plat[q[0]][1]; d = np.hypot(v[:, 0] - x, v[:, 1] - y); w = 1/np.maximum(d, .1)**2; return float((v[:, 2]*w).sum()/w.sum()) + TOP
def height(P, tol=0.45):                                         # height of the ways at points (nan: none)
    out = np.full(len(P), np.nan); i, j = PT.query(shapely.points(P), predicate="dwithin", distance=tol); best = np.full(len(P), 9.)
    A, B = S[j, 0], S[j, 1]; d = B[:, :2] - A[:, :2]; L2 = (d**2).sum(1); t = np.clip(((P[i] - A[:, :2])*d).sum(1)/L2, 0, 1); q = np.hypot(*(A[:, :2] + d*t[:, None] - P[i]).T); z = A[:, 2] + (B[:, 2] - A[:, 2])*t
    for n in np.argsort(-q): out[i[n]] = z[n]
    return out


# ---- ground triangles: what lies below a stair beside a platform
G = [(n, dec(it["q"])[undt(it["t"])]) for n, it in enumerate(items) if it["b"] == 11 and it["t"]]; GN = np.concatenate([np.full(len(t), n) for n, t in G]); GT = np.concatenate([t for _, t in G]); GS = STRtree(shapely.polygons(GT[:, :, :2]))
def ground(x, y, z):                                             # highest ground not above z
    q = GS.query(Point(x, y), predicate="intersects"); h = [a for a in zat(GT[q], np.array([[x, y]]*len(q))) if a < z + .3] if len(q) else []
    return max(h) if h else min(0., z)


def shape(it): T = dec(it["q"])[undt(it["t"])]; T = T[abs((T[:, 1, 0] - T[:, 0, 0])*(T[:, 2, 1] - T[:, 0, 1]) - (T[:, 1, 1] - T[:, 0, 1])*(T[:, 2, 0] - T[:, 0, 0])) > 1e-3]; return T, STRtree(shapely.polygons(T[:, :, :2]))
bodies = [shape(it) for it in items if it["b"] == 16]
def on_deck(p, z):                                               # does the point lie on a merged bridge deck?
    o = np.zeros(len(p), bool); g = shapely.points(p)
    for T, tr in bodies:
        i, j = tr.query(g, predicate="intersects")
        if len(i): o[i[abs(zat(T[j], p[i]) - z[i]) < .5]] = True
    return o


# ---- stairs, and ramps that stand on a platform
add, corr = [], []
for l in H:
    P = np.array(l["p"], float)[:, :2]; L = LineString(P)
    if L.length < 1: continue
    n = max(2, int(L.length/0.6) + 1); s = np.linspace(0, L.length, n); p = shapely.get_coordinates(shapely.line_interpolate_point(L, s)); z = height(p)
    if np.isnan(z).all(): continue
    base = np.array([ptop(*q) if not np.isnan(z[i]) else None for i, q in enumerate(p)], object); on = np.array([b is not None and -0.4 < z[i] - b < 12 for i, b in enumerate(base)])
    steps = l["c"] == "steps"; dk = on_deck(p, np.nan_to_num(z, nan=-99)); z = np.where(dk, np.nan, z) if dk.mean() < .7 else z; up = np.array([not np.isnan(z[i]) and (steps or on[i] and z[i] - base[i] > 0.25) for i in range(n)])
    a = 0
    for i in range(1, n + 1):
        if i < n and up[i] == up[a]: continue
        if up[a] and i - a > 2 and np.ptp(z[a:i]) > 0.5:
            q, h = p[a:i], z[a:i].copy(); u = s[a:i] - s[a]
            bt = [base[k] if base[k] is not None else None for k in range(a, i)]; h = np.array([max(v, b) if b is not None and v > b - 1 else v for v, b in zip(h, bt)])
            flat = l["c"] != "steps" and abs(h[-1] - h[0])/max(u[-1], .1) < .16; line = LineString(np.c_[q, h]); keep = [0]; k = 0
            while k < len(q) - 1:                                 # as few points as the shape allows
                m = k + 1
                while m + 1 < len(q):
                    t = ((u[k:m+2] - u[k])/(u[m+1] - u[k]))[:, None]; F = np.c_[q[k:m+2], h[k:m+2]]
                    if abs(F - (F[0] + (F[-1] - F[0])*t)).max() > .09: break
                    m += 1
                keep.append(m); k = m
            V = np.c_[q, h][keep]; w = 2.4 if steps else 2.6; below = []
            for x, y, v in V: t = ptop(x, y); below.append(t if t is not None and t < v + .3 else ground(x, y, v - .5))
            add.append({"k": "path", "b": 19, "w": w, "q": enc(V), "d": [round(b*50) for b in below], **({"r": 1} if flat else {})}); corr.append(LineString(V[:, :2]).buffer(w/2 + .15, cap_style="flat")); stat["ramps" if flat else "stairs"] += 1
        a = i
# ---- a stair that leads up to nothing: the footbridge on the map is not there any more (or not yet), the surface scan does not show it
solid = [LineString(dec(it["q"])[:, :2]).buffer(it["w"]/2) for it in items if it["b"] == 1 and len(it["q"]) > 5 and LineString(dec(it["q"])[:, :2]).length > 4]; zs = [dec(it["q"])[:, 2] for it in items if it["b"] == 1 and len(it["q"]) > 5 and LineString(dec(it["q"])[:, :2]).length > 4]; SO = STRtree(solid)
def held(x, y, v):                                               # does something carry the way here: a deck, a bridge or the ground?
    if any(zs[k].min() - 1.2 < v < zs[k].max() + 1.2 for k in SO.query(Point(x, y), predicate="dwithin", distance=3.5)): return True
    for T, tr in bodies:
        j = tr.query(Point(x, y), predicate="dwithin", distance=3.5)
        if len(j) and (abs(T[j][:, :, 2].max(1) - v) < 1.5).any(): return True
    j = GS.query(Point(x, y), predicate="dwithin", distance=3.0); j = j[[ptop(*GT[k].mean(0)[:2]) is None for k in j]] if len(j) else j
    if len(j) and (abs(GT[j][:, :, 2].max(1) - v) < 1.0).any(): return True
    return abs(v) < 1.0 and ptop(x, y) is None
E_ = [dec(a["q"])[[0, -1]] for a in add]; ok = [False]*len(add); hi = [e[e[:, 2].argmax()] for e in E_]
for n, a in enumerate(add): b = a["d"][0 if E_[n][:, 2].argmax() == 0 else -1]/50; ok[n] = hi[n][2] - b < 1.6 or held(*hi[n])
for _ in range(6):                                               # one flight carries the next
    for n in range(len(add)): ok[n] = ok[n] or any(ok[m] and m != n and np.hypot(*(e[:2] - hi[n][:2])) < 5 and abs(e[2] - hi[n][2]) < 1 for m in range(len(add)) for e in E_[m])
gone = [n for n in range(len(add)) if not ok[n]]; void = unary_union([corr[n].buffer(4) for n in gone])
for n in gone: print("leads to nothing:", *(round(c, 5) for c in (LON0 + hi[n][0]/KX, LAT0 + hi[n][1]/KY)), "height", round(hi[n][2], 1))
add = [a for n, a in enumerate(add) if ok[n]]; corr = [c for n, c in enumerate(corr) if ok[n]]; CO = STRtree(corr)
def lost(it): v = dec(it["q"]); return it["k"] == "path" and it["b"] in (1, 6, 8, 12, 14, 17) and len(v) > 1 and void.contains(LineString(v[:, :2]))
if gone:
    n = len(items); items = [it for it in items if not (it.get("q") and lost(it))]; stat["pieces of missing footbridges gone"] = n - len(items)
    D["gone"] = [enc([(*p, 0) for p in g.exterior.coords]) for g in polys(void)]          # build_streets.py leaves out the paths in here

# ---- platforms: no earth, banks, walls or railings of the old ramps on them
decks = STRtree([g for g in (LineString(dec(it["q"])[:, :2]).buffer(it["w"]/2 + .6) if it["b"] == 1 and len(it["q"]) > 5 else unary_union(list(shapely.polygons(dec(it["q"])[undt(it["t"])][:, :, :2]))).buffer(.6) if it["b"] in (7, 16) else None for it in items) if g is not None])
PU = [(p.buffer(-.02), v) for p, v in plat]; ways = STRtree([LineString(np.array(l["p"])[:, :2]) for l in H if len(l["p"]) > 1])
for n, it in enumerate(items):
    b = it["b"]
    if b == 11 and it["t"]:
        T = dec(it["q"])[undt(it["t"])]; out = []; hit = False; g = shapely.polygons(T[:, :, :2]); q = PLT.query(g, predicate="intersects"); by = {}
        for i, j in zip(*q): by.setdefault(i, []).append(j)
        for i, t in enumerate(T):
            r = g[i]; low = []
            for j in by.get(i, []):
                c = r.intersection(PU[j][0])
                if c.area < .02: continue
                z = zat(t[None], np.array(c.centroid.coords))[0]; v = PU[j][1]; top = v[np.hypot(v[:, 0] - c.centroid.x, v[:, 1] - c.centroid.y).argmin(), 2] + TOP
                if top - .5 < z < top + 9: r = r.difference(PU[j][0]); low.append((c, top - TOP - .05))
            if r is g[i]: out.append(t); continue
            hit = True; stat["ground taken off platforms"] += 1
            for c, z in low:                                      # it stays as flat ground below the platform: that keeps the street-level map cut open there
                for w in polys(c): out += [np.c_[shapely.get_coordinates(k)[:3], [z]*3] for k in shapely.constrained_delaunay_triangles(w).geoms if k.area > .01]
            for w in polys(r):
                for c in shapely.constrained_delaunay_triangles(w).geoms:
                    if c.area > .01: e = shapely.get_coordinates(c)[:3]; out.append(np.c_[e, zat(np.repeat(t[None], 3, 0), e)])
        if hit: it["q"], it["t"] = mesh(out) if out else ([], [])
    elif b in (17, 14) or b == 6 and it.get("f"):
        v = dec(it["q"]); keep = []; ex = {k: it[k] for k in ("d", "f", "u") if isinstance(it.get(k), list)}; run = [0]
        for i in range(len(v) - 1):
            m = (v[i] + v[i+1])/2; t = ptop(m[0], m[1]); pt = Point(m[:2])
            bad = t is not None and t - 1.2 < m[2] < t + 9 and not (b == 14 and it["k"] != "path" ) and not (b == 14 and len(decks.query(pt, predicate="within"))) or b == 14 and len(CO.query(LineString(v[i:i+2, :2]), predicate="intersects")) and not len(decks.query(pt, predicate="within"))
            if bad:
                if len(run) > 1: keep.append(run)
                run = [i + 1]; stat[f"pieces of {b} gone"] += 1
            else: run.append(i + 1)
        if len(run) > 1: keep.append(run)
        if keep == [list(range(len(v)))]: continue
        new = []
        for r in keep: o = {**it, "q": enc(v[r])}; o.update({k: [x[i] for i in (r if len(x) == len(v) else r[:-1])] for k, x in ex.items()}); new.append(o)
        items[n] = None; add += new
    elif b == 12:
        v = dec(it["q"]); k = [i for i, p in enumerate(v) if not len(CO.query(Point(p[:2]), predicate="within"))]
        if len(k) < len(v): stat["piers gone"] += len(v) - len(k); it["q"] = enc(v[k]); it["d"] = [it["d"][i] for i in k]; it["a"] = [it["a"][i] for i in k]
items = [i for i in items if i is not None and not (i["b"] == 11 and not i["t"]) and not (i["b"] == 12 and not i["a"])]

# ---- no railing across the mouth of a stair
mouth = STRtree([g.buffer(.7, cap_style="flat") for g in corr])
for it in items:
    if it["b"] != 16: continue
    for ring, f in zip(it["e"], it["f"]):
        v = dec(ring)
        for i in range(len(v) - 1):
            if f[i] and len(mouth.query(Point((v[i, :2] + v[i+1, :2])/2), predicate="within")): f[i] = 0; stat["mouths opened"] += 1

# ---- no parapet across the tracks where a railway bridge begins or ends
rail = [LineString(np.array(l["p"])[:, :2]) for l in A_ if l["k"] == "rail" and l.get("n") != "Südsehne" and len(l["p"]) > 1]; RT = STRtree(rail)
for it in items:
    if it["b"] != 16 or it["k"] != "rail": continue
    for ring, f in zip(it["e"], it["f"]):
        v = dec(ring)
        for i in range(len(v) - 1):
            m, d = (v[i, :2] + v[i+1, :2])/2, v[i+1, :2] - v[i, :2]; n = np.hypot(*d)
            if not f[i] or n < .05: continue
            q = RT.query(Point(m), predicate="dwithin", distance=9)
            if not len(q): continue
            l = min((rail[k] for k in q), key=lambda g: g.distance(Point(m))); u = l.project(Point(m)); a, b = (np.array(l.interpolate(np.clip(u + e, 0, l.length)).coords[0]) for e in (-2, 2)); t = b - a
            if abs(d @ t)/(n*max(np.hypot(*t), .1)) < .75: f[i] = 0; stat["cross parapets gone"] += 1

# ---- pavement-coloured slopes far from any path are grass
for it in list(items):
    if it["b"] != 11 or it["c"] not in ("path", "walk"): continue
    T = dec(it["q"])[undt(it["t"])]; nrm = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); L = np.linalg.norm(nrm, axis=1); steep = np.hypot(nrm[:, 0], nrm[:, 1])/np.maximum(abs(nrm[:, 2]), 1e-6); c = T.mean(1)
    dist = np.array([ways.geometries[k].distance(Point(p[:2])) for k, p in zip(ways.nearest(shapely.points(c[:, :2])), c)]); far = np.array([roads.geometries[k].distance(Point(p[:2])) for k, p in zip(roads.nearest(shapely.points(c[:, :2])), c)]) > 8; m = (L > 1e-3) & (dist > 1.7) & ((steep > .22) | far & (abs(c[:, 2]) > .5))
    if not m.any(): continue
    stat["slopes to grass"] += int(m.sum()); q, t = mesh(T[m]); add.append({**it, "c": "bank", "q": q, "t": t})
    if m.all(): items.remove(it)
    else: it["q"], it["t"] = mesh(T[~m])

# ---- lifts
for lo, la in json.load(open(sys.argv[3])):
    x, y = (lo - LON0)*KX, (la - LAT0)*KY; q = PT.query(Point(x, y), predicate="dwithin", distance=5.5); zs = []
    for j in q: a, b = S[j]; d = b[:2] - a[:2]; t = np.clip(((np.array([x, y]) - a[:2]) @ d)/(d @ d), 0, 1); zs.append(a[2] + (b[2] - a[2])*t)
    t = ptop(x, y, 4)
    if t is not None: zs.append(t)
    if not zs: continue
    lo_, hi = min(zs), max(zs); r = RT.query(Point(x, y), predicate="dwithin", distance=6); near = min((rail[k].distance(Point(x, y)) for k in r), default=9)
    if hi - lo_ < 2.3: lo_ = min(lo_, ground(x, y, hi - 2))          # only the upper way is mapped: down to the ground
    if hi - lo_ < 2.3 or hi < -1 or near < 2.7 or void.contains(Point(x, y)): stat["lifts not drawn"] += 1; continue          # below the street, too close to a track, or at a footbridge that is not there
    add.append({"k": "path", "b": 20, "w": round(min(2.3, 2*(near - 1.75)), 2), "q": enc([(x, y, hi)]), "d": [round(lo_*50)]}); stat["lifts"] += 1
D["items"] = [i for i in items + add if not (i["b"] == 11 and not i["t"])]; json.dump(D, open(sys.argv[4], "w"), separators=(",", ":")); print(dict(stat), "items", len(D["items"]))
