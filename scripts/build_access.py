#!/usr/bin/env python3
"""Stairs, ramps and lifts at bridges and platforms. Runs after clear_ways.py.

Usage: build_access.py heights.json bridges.json lifts.json OUT.json
  - mapped steps with a height become real stairs (item 19: middle line with heights, width, r: 1 a ramp, d: height of the ground below), with treads, side beams, handrails and posts drawn by the page
  - on railway platforms nothing but the platform itself is ground: earth, banks and walls under stairs and ramps there are taken out
  - stairs down into a cutting beside the track are solid (s: 1), with a clean floor up to the track; a low platform has a wall behind it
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

# ---- stairs down into a cutting, beside the track: solid down to the platform, and between them and the track a clean floor instead of the scan's leftover slopes
rail = [LineString(np.array(l["p"])[:, :2]) for l in A_ if l["k"] == "rail" and l.get("n") != "Südsehne" and len(l["p"]) > 1]; RT = STRtree(rail); FLR = []          # (area, floor, [line, heights])
E_ = [dec(a["q"]) for a in add]; fl = {}
for n, v in enumerate(E_):
    e = v[0] if v[0, 2] < v[-1, 2] else v[-1]; t = ptop(e[0], e[1], 1.5)
    if t is not None and t < -1.5 and abs(e[2] - t) < 1 and np.ptp(v[:, 2]) > 1.2 and not add[n].get("r"): fl[n] = t - TOP
for _ in range(4):
    for n, v in enumerate(E_):
        if n in fl or add[n].get("r"): continue
        e = v[0] if v[0, 2] < v[-1, 2] else v[-1]
        for m in list(fl):
            o = E_[m][E_[m][:, 2].argmax()]
            if np.hypot(*(o - e)[:2]) < 4 and abs(o[2] - e[2]) < 1: fl[n] = fl[m]; break
for n, z in fl.items():
    v = E_[n]; L = LineString(v[:, :2]); m = L.interpolate(.5, normalized=True); q = RT.query(m, predicate="dwithin", distance=11)
    if not len(q): continue
    r = min((rail[k] for k in q), key=lambda g: g.distance(m)); u = np.linspace(0, L.length, max(2, int(L.length/2) + 1)); P = shapely.get_coordinates(shapely.line_interpolate_point(L, u)); w = shapely.get_coordinates(shapely.line_interpolate_point(r, shapely.line_locate_point(r, shapely.points(P))))
    a, b = P[-1] - P[0], w[-1] - w[0]; d = shapely.distance(shapely.points(P), r)
    if abs(a @ b) < .93*np.hypot(*a)*max(np.hypot(*b), .1) or np.hypot(*b) < .7*np.hypot(*a) or d.min() < 2.9: continue          # only beside the track, not across it
    g = unary_union([Polygon(np.r_[P, w[::-1]]).buffer(0), L.buffer(add[n]["w"]/2 - .2, cap_style="flat")]).difference(r.buffer(2.0)); FLR.append((g, z, L, v)); add[n]["d"] = [round(z*50)]*len(v); add[n]["s"] = 1; stat["solid stairs"] += 1
FT = STRtree([f[0] for f in FLR]); floor = unary_union([f[0] for f in FLR]) if FLR else Polygon(); done = []
def under(j, x, y): g, z, L, v = FLR[j]; return z, float(np.interp(L.project(Point(x, y)), np.r_[0, np.hypot(*np.diff(v[:, :2], axis=0).T).cumsum()], v[:, 2]))
for n, it in enumerate(items):
    if it["b"] == 11 and it["t"] and it["c"] != "road":
        T = dec(it["q"])[undt(it["t"])]; g = shapely.polygons(T[:, :, :2]); q = FT.query(g, predicate="intersects"); by = {}; out = []; hit = False
        for i, j in zip(*q): by.setdefault(i, []).append(j)
        for i, t in enumerate(T):
            r = g[i]
            if r.area < .1 and np.ptp(t[:, 2]) > .8 and it["c"] != "rail" and len(FT.query(r.centroid, predicate="dwithin", distance=2.2)): hit = True; stat["upright slivers at stairs"] += 1; continue          # stands on edge before the wall
            for j in by.get(i, []):
                c = r.intersection(FLR[j][0])
                if c.area < .02: continue
                z = zat(t[None], np.array(c.centroid.coords))[0]; lo, hi = under(j, c.centroid.x, c.centroid.y)
                if lo - .6 < z < hi + .4: r = r.difference(FLR[j][0])
            if r is g[i]: out.append(t); continue
            hit = True; stat["ground under stairs cleared"] += 1
            for w in polys(r):
                for c in shapely.constrained_delaunay_triangles(w).geoms:
                    if c.area > .01: e = shapely.get_coordinates(c)[:3]; out.append(np.c_[e, zat(np.repeat(t[None], 3, 0), e)])
        if hit: it["q"], it["t"] = mesh(out) if out else ([], [])
    elif it["b"] in (6, 14, 17) and it.get("q") and FLR:
        v = dec(it["q"]); keep, run = [], [0]; ex = {k: it[k] for k in ("d", "f", "u") if isinstance(it.get(k), list)}
        for i in range(len(v) - 1):
            m = (v[i] + v[i+1])/2; bad = False
            for j in FT.query(Point(m[:2]), predicate="within"): lo, hi = under(j, *m[:2]); bad |= lo - 1 < m[2] < hi + .6
            if bad:
                if len(run) > 1: keep.append(run)
                run = [i + 1]; stat["walls under stairs cleared"] += 1
            else: run.append(i + 1)
        if len(run) > 1: keep.append(run)
        if keep == [list(range(len(v)))]: continue
        for r in keep: o = {**it, "q": enc(v[r])}; o.update({k: [x[i] for i in (r if len(x) == len(v) else r[:-1])] for k, x in ex.items()}); add.append(o)
        items[n] = None
items = [i for i in items if i is not None]
for _, z, L, v in FLR:                                           # at its upper end the solid stair reaches the abutment of the street
    h, k = (v[0], v[1]) if v[0, 2] > v[-1, 2] else (v[-1], v[-2]); d = (h - k)[:2]/max(np.hypot(*(h - k)[:2]), .01); n = np.array([-d[1], d[0]])
    if any(np.hypot(*(w[e] - h)[:2]) < 4 and w is not v for *_, w in FLR for e in (0, -1)): continue
    for sg in (-1.19, 1.19): add.append({"k": "rail", "c": "wall", "b": 17, "q": enc([(*(h[:2] + n*sg), h[2]), (*(h[:2] + n*sg + d*1.4), h[2])]), "d": [round(z*50)]*2})
for g, z, L, v in FLR:
    near = L.buffer(30); walls = [LineString(q_[:, :2]).buffer(.04) for q_ in (dec(i["q"]) for i in items + add if i["b"] in (6, 17) and i.get("q") and len(i["q"]) > 5) if near.intersects(LineString(q_[:, :2])) and len(q_) > 1]
    have = unary_union([shapely.polygons(k_) for k_ in GT[GS.query(near, predicate="intersects")][:, :, :2]] + [f[0] for f in FLR]).buffer(.02); own = unary_union([p for p, _ in plat if p.distance(L) < 1.5])
    strip = own.buffer(2.6, join_style="mitre").difference(unary_union([*walls, have, own, *[rail[k].buffer(2.0) for k in RT.query(near)]])).intersection(near)          # between the platform and the wall behind it
    g = unary_union([g, *[w for w in polys(strip) if w.distance(own) < .1 and w.area > .05]]).buffer(.02)
    z -= .05; t = [np.c_[shapely.get_coordinates(k)[:3], [z]*3] for w in polys(g.difference(unary_union(done))) for k in shapely.constrained_delaunay_triangles(w).geoms if k.area > .01]; done.append(g)
    if t: q, t = mesh(t); add.append({"k": "rail", "c": "rail", "b": 11, "q": q, "t": t})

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

# ---- a platform in a cutting has a wall behind it: put back where cleaning took it or the scan never showed one
WL = STRtree([LineString(v[:, :2]) for v in (dec(i["q"]) for i in items + add if i["b"] in (6, 17) and i.get("q") and len(i["q"]) > 5)])
for p, v in plat:
    if v[:, 2].max() + TOP > -1.2: continue
    way = False; ring = shapely.get_coordinates(p.exterior if p.geom_type == "Polygon" else max(polys(p), key=lambda g: g.area).exterior); ccw = Polygon(ring).exterior.is_ccw; run = []
    def close():
        if len(run) > 1:                                          # a metre more at both ends, so that it meets the next wall
            for e, f, i in ((0, 1, 0), (-1, -2, len(run) + 1)):
                g = run[e][0] - run[f][0]; g = g/max(np.hypot(*g), .01); q = Point(run[e][0] + g*1.4)
                if not len(RT.query(q, predicate="dwithin", distance=2.6)): run.insert(i, (run[e][0] + g, *run[e][1:]))
            add.append({"k": "rail", "c": "wall", "b": 17, "q": enc([(*a, z) for a, z, _ in run]), "d": [round(d*50) for *_, d in run]}); stat["m of wall behind platforms"] += round(sum(np.hypot(*(a[0] - b[0])) for a, b in zip(run, run[1:])))
        run.clear()
    for a, b in zip(ring, ring[1:]):
        L_ = np.hypot(*(b - a)); m = max(1, int(L_/2)); o = np.array([b[1] - a[1], a[0] - b[0]])/max(L_, .01)*(1 if ccw else -1)
        for c, d in zip(np.linspace(a, b, m + 1), np.linspace(a, b, m + 1)[1:]):
            mid = (c + d)/2; out_ = mid + o*1.5; top = ptop(*mid, .5); h = zat(GT[k], np.array([out_]*len(k))) if len(k := GS.query(Point(out_), predicate="intersects")) else [0.]
            z = max(max(h), min(0., max(h) + 9)) if len(k) else 0.
            if top is None or z - top < .8 or z - top > 9 or min(h) < top + .5 or RT.query(LineString([mid, out_ + o]), predicate="dwithin", distance=1.9).size or ptop(*out_) is not None or all(len(WL.query(LineString([e - o*.6, e + o*2.4]), predicate="intersects")) for e in (c, d)) or len(FT.query(Point(out_), predicate="within")) or any(not add[k].get("s") for k in CO.query(Point(out_), predicate="within")) or (way := any(S[k][:, 2].min() < top + 1.2 for k in PT.query(LineString([mid + o*.5, out_]), predicate="intersects"))):
                if run and (way or np.hypot(*(d - run[-1][0])) > 6): close()          # a short gap is walled up, a way through stays open
                continue
            if run and np.hypot(*(c - run[-1][0])) > 6: close()
            if not run: run.append((c + o*.05, z, top - TOP))
            run.append((d + o*.05, z, top - TOP))
    close()

# ---- no railing across the mouth of a stair
mouth = STRtree([g.buffer(.7, cap_style="flat") for g in corr])
for it in items:
    if it["b"] != 16: continue
    for ring, f in zip(it["e"], it["f"]):
        v = dec(ring)
        for i in range(len(v) - 1):
            if f[i] and len(mouth.query(Point((v[i, :2] + v[i+1, :2])/2), predicate="within")): f[i] = 0; stat["mouths opened"] += 1

# ---- no parapet across the tracks where a railway bridge begins or ends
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

# ---- ground beside and between tram tracks reaches up to them: no holes under a tram at foot crossings
SV = np.array([(v[i], v[i+1]) for v in (dec(it["q"]) for it in items if it["b"] == 8 and it["k"] == "tram") for i in range(len(v) - 1) if np.hypot(*(v[i+1] - v[i])[:2]) > .05]); TV = STRtree(shapely.linestrings(SV[:, :, :2]))
for it in items + add:
    if it["b"] != 11 or not it["t"]: continue
    v = dec(it["q"]); q, j = TV.query_nearest(shapely.points(v[:, :2]), max_distance=2.4, all_matches=False)
    if not len(q): continue
    a, d = SV[j, 0], SV[j, 1] - SV[j, 0]; u = np.clip(((v[q, :2] - a[:, :2])*d[:, :2]).sum(1)/(d[:, :2]**2).sum(1), 0, 1); z = a[:, 2] + d[:, 2]*u; m = (v[q, 2] < z - .12) & (v[q, 2] > z - .75)
    if m.any(): v[q[m], 2] = z[m] - .04; it["q"] = enc(v); stat["raised to the tram"] += int(m.sum())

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
