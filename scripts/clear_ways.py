#!/usr/bin/env python3
"""Last step of the bridges file: nothing stands in the way of trains, trams, cars and people.

Usage: clear_ways.py heights.json bridges.json OUT.json
Above every track, street and path (at its height in the bridges file) a clear space is kept: 4.3 m high and 3.5 m wide for trains, less for trams, streets and paths.
  - ground, banks and foreign paths in it are cut out; the way gets its own bed there and the cut edge a low wall or bank
  - walls and railings end where they would cross it, piers move along their bridge or go, platforms end 1.62 m beside the middle of a track
  - bridges that come too low over a way get a thinner deck
"""
import json, math, sys
from collections import Counter, defaultdict
import numpy as np, shapely
from shapely import LineString, Point, Polygon, STRtree
from shapely.ops import substring, unary_union

LON0, LAT0 = 12.37, 51.34; KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
W = {"motorway": 11.5, "trunk": 11, "primary": 11, "secondary": 9.5, "tertiary": 8, "minor": 6.5, "service": 4.2, "busway": 6.5}
TOP = {"rail": 4.35, "tram": 3.75, "road": 3.7, "path": 2.2}
half = lambda l: {"rail": 1.75, "tram": 1.45}.get(l["k"]) or (0.8 if l["k"] == "path" else W.get(l["c"], 5.5)/2 - 0.5)
polys = lambda g: [q for q in getattr(g, "geoms", [g]) if q.geom_type == "Polygon" and not q.is_empty]


def enc(pts):
    out, a = [], (0, 0, 0)
    for p in pts: c = (round((LON0 + p[0]/KX)*1e6), round((LAT0 + p[1]/KY)*1e6), round(p[2]*50)); out += [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; a = c
    return out


def dec(q):
    a = np.array(q, float).reshape(-1, 3).cumsum(0); return np.c_[(a[:, 0]/1e6 - LON0)*KX, (a[:, 1]/1e6 - LAT0)*KY, a[:, 2]/50]


def dt(t):
    o, p = [], 0
    for i in range(0, len(t), 3): a, b, c = map(int, t[i:i+3]); o += [a - p, b - a, c - a]; p = a
    return o


def undt(d):
    d = np.array(d).reshape(-1, 3); a = d[:, 0].cumsum(); return np.c_[a, a + d[:, 1], a + d[:, 2]]


def cut(g):                                                      # triangles of an area
    return [t for q in polys(g) if q.area > 0.02 for t in shapely.constrained_delaunay_triangles(q).geoms if t.area > 1e-4]


def mesh(tr):                                                    # corners [[x, y, z]*3, ...] -> q, t
    idx, v, t = {}, [], []
    for c in tr:
        k3 = []
        for p in c:
            k = (round(p[0], 2), round(p[1], 2), round(p[2], 2))
            if k not in idx: idx[k] = len(v); v.append(k)
            k3.append(idx[k])
        if len(set(k3)) == 3: t += k3
    return (enc(v), dt(t)) if t else (None, None)


H = [l for l in json.load(open(sys.argv[1]))["lines"] if l.get("n") != "Südsehne"]; D = json.load(open(sys.argv[2])); items = D["items"]; stat = Counter()

# ---- tracks, streets and paths that lie on a deck but were measured lower: up onto it, with ramps
def tri3(it): v = dec(it["q"]); t = v[undt(it["t"])]; return t[abs((t[:, 1, 0] - t[:, 0, 0])*(t[:, 2, 1] - t[:, 0, 1]) - (t[:, 1, 1] - t[:, 0, 1])*(t[:, 2, 0] - t[:, 0, 0])) > 2e-3]


def zat(tri, P):                                                 # height of these triangles' planes at these points
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]; d0, d1, e = b - a, c - a, P - a[:, :2]; det = d0[:, 0]*d1[:, 1] - d0[:, 1]*d1[:, 0]; r = (e[:, 0]*d1[:, 1] - e[:, 1]*d1[:, 0])/det; w = (d0[:, 0]*e[:, 1] - d0[:, 1]*e[:, 0])/det; return a[:, 2] + r*d0[:, 2] + w*d1[:, 2]


def quads(it):                                                   # a plain deck as triangles
    v = dec(it["q"]); o = []
    for a, b in zip(v, v[1:]):
        L = math.dist(a[:2], b[:2])
        if L < 0.05: continue
        n = np.array([-(b[1] - a[1])/L, (b[0] - a[0])/L, 0])*it["w"]/2; o += [[a - n, b - n, b + n], [a - n, b + n, a + n]]
    return np.array(o).reshape(-1, 3, 3)


DK, DR = [], []
for it in items:
    if it["b"] in (7, 16) or it["b"] == 1 and not it.get("h") and not it.get("m"): t = quads(it) if it["b"] == 1 else tri3(it); DK.append(t); DR += [it["k"] == "rail"]*len(t)
for it in items:                                                 # paths on a railway platform lie on top of it
    if it["b"] == 13: t = tri3(it); t[:, :, 2] += 0.92; DK.append(t); DR += [2]*len(t)
DK, DR = np.concatenate(DK), np.array(DR, int); DT = STRtree(shapely.polygons(DK[:, :, :2])); BL = [(l["k"], LineString([l["p"][i][:2], l["p"][i+1][:2]])) for l in H for i, f in enumerate(l["f"]) if f == 1 and l["p"][i] != l["p"][i+1]]; BLT = {k: STRtree([g for q, g in BL if q == k]) for k in TOP}
for it in items:
    if it["b"] != 8: continue
    v = dec(it["q"]); n = np.maximum(1, np.ceil(np.hypot(*np.diff(v[:, :2], axis=0).T)/2)).astype(int); P = np.concatenate([v[:1]] + [v[i] + (v[i+1] - v[i])*(np.arange(1, m + 1)/m)[:, None] for i, m in enumerate(n)]); g = shapely.points(P[:, :2]); a, b = DT.query(g, predicate="intersects")
    if not len(a): continue
    ok = np.where(DR[b] == 2, it["k"] == "path", DR[b] == (it["k"] == "rail")); a, b = a[ok], b[ok]; h = zat(DK[b], P[a, :2]); d = h - P[a, 2]; own = np.isin(a, np.unique(BLT[it["k"]].query(g, predicate="dwithin", distance=1)[0])) if it["k"] in BLT else False
    ok = (d > 0.08) & (d < (0.9 if it["k"] == "rail" else np.where(own, 2.7, 1.3)))
    if it["k"] == "rail": st_ = abs(np.gradient(P[:, 2]))/np.maximum(np.hypot(*np.gradient(P[:, :2], axis=0).T), .05); ok &= (st_ < .09)[a]          # the drop at a tunnel mouth passes a deck, it does not lie on it
    if not ok.any(): continue
    z0 = P[:, 2].copy(); z = np.full(len(P), -1e9); np.maximum.at(z, a[ok], h[ok]); s = np.r_[0, np.cumsum(np.hypot(*np.diff(P[:, :2], axis=0).T))]; k = 0.03 if it["k"] == "rail" else 0.08
    base_ = z0 if it["k"] == "rail" else 0*z0; z = z - base_     # a railway ramp keeps its own slope: what fades out is the lift
    for i in range(1, len(z)): z[i] = max(z[i], z[i-1] - k*(s[i] - s[i-1]))
    for i in range(len(z) - 2, -1, -1): z[i] = max(z[i], z[i+1] - k*(s[i+1] - s[i]))
    z = np.maximum(z + base_, z0)                                        # (ramps only from what was lifted: the way itself stays as it was)
    keep = [0]                                                   # thinned again: straight pieces up to 4 cm off
    old = np.r_[0, np.cumsum(n)].tolist()
    for i, j in zip(old, old[1:]):
        def cutz(a, b):
            if b - a < 2: return []
            e = abs(z[a:b+1] - np.interp(s[a:b+1], [s[a], s[b]], [z[a], z[b]])); m = int(e.argmax())
            return cutz(a, a + m) + [a + m] + cutz(a + m, b) if e[m] > 0.04 else []
        keep += cutz(i, j) + [j]
    P[:, 2] = z; it["q"] = enc(P[keep]); stat["lifted onto a deck, m"] += int(ok.sum()*2)

# ---- the ways and their heights
prof = defaultdict(list)
for it in items:
    if it["b"] == 8: q = dec(it["q"]); prof[it["k"]] += [(a, b) for a, b in zip(q, q[1:]) if math.dist(a[:2], b[:2]) > 0.01]
PT = {}
for k, s in prof.items():
    a, b = np.array([p[0] for p in s]), np.array([p[1] for p in s]); g = shapely.linestrings(np.stack([a[:, :2], b[:, :2]], 1)); d = (b - a)[:, :2]; PT[k] = (STRtree(g), g, a[:, 2], b[:, 2], d/np.hypot(*d.T)[:, None], shapely.length(g))


def heights(kind, P, U):                                         # as in the page: the profile of the same kind that runs along here, else street level
    z = np.zeros(len(P)); t, g, za, zb, u, L = PT[kind]; p = shapely.points(P); a, b = t.query(p, predicate="dwithin", distance=1.0 if kind == "road" else 0.6); ok = abs((U[a]*u[b]).sum(1)) > 0.88; a, b = a[ok], b[ok]
    d = shapely.distance(p[a], g[b]); o = np.argsort(-d); a, b = a[o], b[o]; s = shapely.line_locate_point(g[b], p[a])/L[b]; z[a] = za[b] + (zb[b] - za[b])*s; return z


class Way: pass


ways = []                                                        # stretches above ground, a station every metre
for l in H:
    P, F, i = l["p"], l["f"], 0
    while i < len(F):
        if F[i] == 2: i += 1; continue
        j = i
        while j < len(F) and F[j] != 2: j += 1
        g = LineString([p[:2] for p in P[i:j+1]]); hz = max(abs(p[2]) for p in P[i:j+1]); i = j
        if g.length < 0.5: continue
        w = Way(); w.k, w.c, w.h, w.g = l["k"], l["c"], half(l), g; w.hz = hz; n = max(1, math.ceil(g.length)); w.s = (np.arange(n) + 0.5)*g.length/n; w.ds = g.length/n
        w.P = shapely.get_coordinates(shapely.line_interpolate_point(g, w.s)); a = shapely.get_coordinates(shapely.line_interpolate_point(g, np.maximum(0, w.s - 0.3))); b = shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(g.length, w.s + 0.3))); d = b - a; w.U = d/np.maximum(np.hypot(*d.T), 1e-6)[:, None]; ways.append(w)
for k in TOP:
    S = [w for w in ways if w.k == k]; z = heights(k, np.concatenate([w.P for w in S]), np.concatenate([w.U for w in S])); o = 0
    for w in S: w.z = z[o:o+len(w.P)]; o += len(w.P)
ways = [w for w in ways if not (w.k in ("rail", "tram") and w.hz > 0.4 and abs(w.z).max() < 0.03)]          # measured, but without a profile: a track the page does not draw
zway = lambda w, s: np.interp(s, w.s, w.z)
P_ = np.concatenate([w.P for w in ways]); U_ = np.concatenate([w.U for w in ways]); Z_ = np.concatenate([w.z for w in ways]); WI = np.repeat(np.arange(len(ways)), [len(w.P) for w in ways]); CI = np.concatenate([np.arange(len(w.P)) for w in ways]); HW = np.array([w.h for w in ways])[WI]; KD = np.array([w.k for w in ways])[WI]; TP = np.array([TOP[k] for k in KD])
C_ = shapely.linestrings(np.stack([P_ - U_*0.55, P_ + U_*0.55], 1)); CB = shapely.buffer(C_, HW, cap_style="flat"); CT = STRtree(CB)      # one box per metre of way

# ---- the shaped ground as single triangles
TR, TI = [], []
for n, it in enumerate(items):
    if it["b"] == 11 and it.get("c") != "hill" and "t" in it: v = dec(it["q"]); t = v[undt(it["t"])]; TR.append(t); TI.append(np.full(len(t), n))
TR, TI = np.concatenate(TR), np.concatenate(TI); ar = (TR[:, 1, 0] - TR[:, 0, 0])*(TR[:, 2, 1] - TR[:, 0, 1]) - (TR[:, 1, 1] - TR[:, 0, 1])*(TR[:, 2, 0] - TR[:, 0, 0]); ok = abs(ar) > 2e-3; TR, TI = TR[ok], TI[ok]; TG = shapely.polygons(TR[:, :, :2]); TT = STRtree(TG)
sunk = set(n for n, it in enumerate(items) if it["b"] == 11 and it.get("c") == "wall" and it["k"] == "path")          # the open station entrances stay


bad = np.zeros(len(P_), bool); N_ = np.c_[-U_[:, 1], U_[:, 0]]
for f in (-1, -0.66, -0.33, 0, 0.33, 0.66, 1):
    Q = P_ + N_*(f*HW)[:, None]
    for s in range(0, len(Q), 300000):
        a, b = TT.query(shapely.points(Q[s:s+300000]), predicate="intersects"); a = a + s; h = zat(TR[b], Q[a]) - Z_[a]; ok = (h > 0.16) & (h < TP[a] + 0.1) & ~np.isin(TI[b], list(sunk)); bad[a[ok]] = True
print("metres of way under ground, by kind", Counter(KD[bad]), flush=True)

runs = []                                                        # (way, from, to, area)
o = 0
for wi, w in enumerate(ways):
    n = len(w.P); m = bad[o:o+n]; o += n
    if not m.any(): continue
    ix = np.flatnonzero(m); br = np.flatnonzero(np.diff(ix) > 6/w.ds)
    for a, b in zip(np.r_[ix[0], ix[br + 1]], np.r_[ix[br], ix[-1]]):
        s0, s1 = max(0, w.s[a] - 1.5), min(w.g.length, w.s[b] + 1.5); q = substring(w.g, s0, s1)
        if q.geom_type == "LineString" and q.length > 0.3: runs.append((w, s0, s1, q.buffer(w.h, cap_style="flat", join_style="mitre", mitre_limit=1.5), q))
order = {"rail": 0, "tram": 1, "road": 2, "path": 3}; runs.sort(key=lambda r: (order[r[0].k], -r[3].area)); RG = np.array([r[3] for r in runs]); RT = STRtree(RG)
zrun = lambda r, P: zway(r[0], r[1] + shapely.line_locate_point(r[4], shapely.points(np.asarray(P)[:, :2])))
# no two beds in one place: what a more important way has taken stays with it
bed = list(RG); a, b = RT.query(RG, predicate="intersects"); by = defaultdict(list)
for i, j in zip(a, b):
    if j < i: by[i].append(j)
for i, js in by.items():
    c = shapely.get_coordinates(shapely.point_on_surface(shapely.intersection(RG[js], RG[i]))) if len(js) else None
    zi = zrun(runs[i], c); take = [j for j, z, p in zip(js, zi, c) if abs(zrun(runs[j], [p])[0] - z) < 1.2]
    if take: bed[i] = shapely.make_valid(RG[i].difference(unary_union(list(RG[take]))))

# ---- cut the ground
a, b = TT.query(RG, predicate="intersects"); byT = defaultdict(list)
I = shapely.intersection(RG[a], TG[b]); ok = shapely.area(I) > 0.002; a, b, I = a[ok], b[ok], I[ok]; c = shapely.get_coordinates(shapely.centroid(I)); h = zat(TR[b], c); zr = np.zeros(len(a)); s = np.argsort(a, kind="stable"); a, b, c, h = a[s], b[s], c[s], h[s]
u, st = np.unique(a, return_index=True)
for i, x, y in zip(u, st, np.r_[st[1:], len(a)]): zr[x:y] = zrun(runs[i], c[x:y])
tp = np.array([TOP[r[0].k] for r in runs]); ok = (h - zr > -0.7) & (h - zr < tp[a] + 0.1) & ~np.isin(TI[b], list(sunk))
for i, j in zip(a[ok], b[ok]): byT[j].append(i)
new = defaultdict(list); gone = np.zeros(len(TR), bool)
for j, rs in byT.items():
    gone[j] = True; g = TG[j].difference(unary_union(list(RG[rs]))); pl = TR[j]
    for t in cut(g): P = np.array(t.exterior.coords[:3]); new[TI[j]].append(np.c_[P, zat(np.repeat(pl[None], 3, 0), P)])
touched = set(TI[list(byT)].tolist()); stat["ground pieces cut"] = len(byT)
rest = np.concatenate([TR[~gone]] + [np.array(v) for v in new.values() if v]); keep = {n: TR[(TI == n) & ~gone] for n in touched}
for n in touched:
    q, t = mesh(list(keep[n]) + new[n])
    if q is None: items[n] = None; continue
    items[n]["q"], items[n]["t"] = q, t
# ---- the beds, and what closes their edges
RS = STRtree(shapely.polygons(rest[:, :, :2])); BG = np.array([shapely.make_valid(g) if not g.is_empty else Polygon() for g in bed]); BT = STRtree(BG); add = []; RLT = STRtree(CB[KD == 'rail'])
for i, r in enumerate(runs):
    w, s0, s1 = r[:3]; g = unary_union([q for q in polys(BG[i]) if q.area > 0.3])
    if g.is_empty: continue
    if abs(zway(w, np.linspace(s0, s1, 8))).max() > 0.05:
        cuts = [substring(w.g, x, min(x + 12, s1)).buffer(w.h + 0.6, cap_style="flat") for x in np.arange(s0, s1, 12)] if s1 - s0 > 14 else [g]; tr = []
        for c in cuts:
            for t in cut(g.intersection(c) if len(cuts) > 1 else g): P = np.array(t.exterior.coords[:3]); tr.append(np.c_[P, zrun(r, P)])
        q, t = mesh(tr)
        if q: add.append({"k": w.k, "b": 11, "w": 1, "c": w.k, "q": q, "t": t}); stat["beds " + w.k] += 1
    for q in polys(g):
        for outer, ring in [(True, q.exterior)] + [(False, x) for x in q.interiors]:
            L = ring.length; n = max(4, math.ceil(L/1.5)); s = np.linspace(0, L, n + 1); m = (s[:-1] + s[1:])/2; V = shapely.get_coordinates(shapely.line_interpolate_point(ring, s)); M = shapely.get_coordinates(shapely.line_interpolate_point(ring, m)); d = np.diff(V, axis=0); d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            out = np.c_[d[:, 1], -d[:, 0]]*(1 if ring.is_ccw else -1)*(1 if outer else -1); E = M + out*0.12; near_rail = np.zeros(n, bool); near_rail[np.unique(RLT.query(shapely.points(M + out*1.6), predicate='intersects')[0])] = True; zb = zrun(r, M); zg = np.full(n, np.nan)
            x, y = RS.query(shapely.points(E), predicate="intersects"); hh = zat(rest[y], E[x])
            for k, v in zip(x, hh):
                if zb[k] - 6 < v < zb[k] + TOP[w.k] + 2 and (np.isnan(zg[k]) or abs(v - zb[k]) < abs(zg[k] - zb[k])): zg[k] = v
            x, y = BT.query(shapely.points(E), predicate="intersects")
            for k, j in zip(x, y):
                if j != i: v = zrun(runs[j], [E[k]])[0]; zg[k] = v if np.isnan(zg[k]) or abs(v - zb[k]) < abs(zg[k] - zb[k]) else zg[k]
            zg = np.where(np.isnan(zg), np.where(abs(zb) < 3, 0, zb), zg); hi, lo = np.maximum(zb, zg), np.minimum(zb, zg); on = hi - lo > 0.17; k = 0
            while k < n:
                if not on[k]: k += 1; continue
                j = k
                while j + 1 < n and on[j+1]: j += 1
                f = lambda a: [a[k]] + [(a[z] + a[z+1])/2 for z in range(k, j)] + [a[j]]; T_, B_ = f(hi), f(lo)
                add.append({"k": "rail" if w.k in ("rail", "tram") else "road", "b": 17, "w": 1, "c": "wall" if max(hi[k:j+1] - lo[k:j+1]) > 1.1 else ("rail" if w.k == "rail" and near_rail[k:j+1].mean() > 0.5 else "bank"), "q": enc([(*V[z], t) for z, t in zip(range(k, j + 2), T_)]), "d": [round(v*50) for v in B_], "f": [0]*(j - k + 1)}); stat["edges closed m"] += (j - k + 1)*1.5; k = j + 1

# ---- a bridge body that swallows a lower track beside it: this track gets its own deck
rl = np.flatnonzero(KD == "rail"); RB = STRtree(CB[rl]); extra = []
for it in items:
    if it is None or it["b"] not in (7, 16): continue
    t3 = tri3(it); body = shapely.make_valid(unary_union(list(shapely.polygons(t3[:, :, :2])))); q = rl[RB.query(body, predicate="intersects")]
    if not len(q): continue
    a, b = STRtree(shapely.points(P_[q])).query(shapely.polygons(t3[:, :, :2]), predicate="intersects"); d = zat(t3[a], P_[q][b]) - Z_[q][b]; low = q[np.unique(b[(d > 0.2) & (d < 2.5)])]
    if len(low) < 2: continue
    strip = unary_union(list(shapely.buffer(C_[low], 1.95, cap_style="flat"))).buffer(0.3).buffer(-0.3); new = unary_union([p for p in polys(body.difference(strip).buffer(-0.3).buffer(0.3, join_style="mitre")) if p.area > 6]); tt = STRtree(shapely.polygons(t3[:, :, :2])); zp = lambda P: zat(t3[tt.nearest(shapely.points(P[:, :2]))], P[:, :2])
    rails = [LineString([(p[0], p[1]) for p in x]) for r_, f in zip(it["e"], it["f"]) for R_ in [dec(r_)] for x, y in zip(zip(R_, R_[1:]), f) if y]; rt = STRtree(rails) if rails else None
    tr = []
    for c in cut(new): P = np.array(c.exterior.coords[:3]); tr.append(np.c_[P, zp(P) if it["b"] == 16 else np.zeros(3)])
    e, f = [], []
    for p in polys(new):
        for ring in [p.exterior] + list(p.interiors):
            V = np.array(ring.coords); e.append(enc(np.c_[V, zp(V) if it["b"] == 16 else np.zeros(len(V))])); m = shapely.points((V[:-1] + V[1:])/2); f.append([1 if rt is not None and len(rt.query(x, predicate="dwithin", distance=0.15)) else 0 for x in m])
    stat["tracks taken out of a body, m"] += len(low)
    if tr: it["q"], it["t"] = mesh(tr); it["e"], it["f"] = e, f
    else: it["b"] = 0
    if it["k"] == "rail":                                        # its deck, along the track
        for wi in np.unique(WI[low]):
            c = np.sort(CI[low[WI[low] == wi]]); w = ways[wi]; br = np.flatnonzero(np.diff(c) > 3)
            for x, y in zip(np.r_[c[0], c[br + 1]], np.r_[c[br], c[-1]]):
                if y - x > 2: extra.append({"k": "rail", "b": 1, "w": 3.9, "q": enc(np.c_[w.P, w.z][np.r_[np.arange(x, y, 4), y]])})
items = [it for it in items if it is None or it["b"] != 0] + extra

# ---- walls and railings
def blocked(P, lo, hi, own=None):                                # is this short piece (points P[i]..P[i+1], upright from lo to hi) in a clear space?
    g = shapely.linestrings(np.stack([P[:-1, :2], P[1:, :2]], 1)); a, b = CT.query(g, predicate="intersects"); ok = (hi[a] > Z_[b] + 0.2) & (lo[a] < Z_[b] + TP[b]); a, b = a[ok], b[ok]; o = np.zeros(len(g), bool)
    if len(a): o[a[shapely.length(shapely.intersection(g[a], shapely.buffer(C_[b], np.maximum(0.3, HW[b] - 0.12), cap_style="flat"))) > 0.04]] = True
    return o


out = []
for it in items:
    if it is None or it["b"] not in (6, 14, 17): out.append(it); continue
    P = dec(it["q"]); n = len(P) - 1; d = np.array(it["d"])/50 if "d" in it else None; cols = np.c_[P, d] if d is not None else P; S, src = [cols[0]], []
    for i in range(n):
        m = max(1, math.ceil(math.dist(P[i][:2], P[i+1][:2])/1.0)); S += [cols[i] + (cols[i+1] - cols[i])*k/m for k in range(1, m + 1)]; src += [i]*m
    S, src = np.array(S), np.array(src); z = (S[:-1, 2] + S[1:, 2])/2
    if it["b"] == 14: lo, hi = z - 0.1, z + 1.0
    elif it["b"] == 17: lo, hi = (S[:-1, 3] + S[1:, 3])/2, z
    elif "f" in it: lo, hi = np.minimum(z, 0) - 0.05, z
    else: lo, hi = z, np.full(len(z), 0.3)
    x = blocked(S, lo, hi)
    if it["b"] == 6 and "f" not in it: x &= ~((S[:-1, 2] > -0.45) & (S[1:, 2] > -0.45))
    if not x.any(): out.append(it); continue
    stat[f"cut from {it['b']} m"] += int(x.sum()); i = 0
    while i < len(x):
        if x[i]: i += 1; continue
        j = i
        while j + 1 < len(x) and not x[j+1]: j += 1
        if j - i >= 1:                                           # thinned to the old corners
            ix = [i] + [k for k in range(i + 1, j + 1) if src[k] != src[k-1]] + [j + 1]; e = {**it, "q": enc(S[ix, :3])}
            if "d" in it: e["d"] = [round(v*50) for v in S[ix, 3]]
            for k in "uf":
                if k in it: e[k] = [it[k][min(src[m], len(it[k]) - 1)] for m in ix[:-1]]
            out.append(e)
        i = j + 1
items = out

# ---- piers: along the bridge to a free place, or none
for it in items:
    if it is None or it["b"] != 12: continue
    P = dec(it["q"]); keepP = []; e = it["w"]*0.35 + 0.5 if it["w"] >= 5 else it["w"]*0.28
    for (x, y, z), d, a in zip(P, it["d"], it["a"]):
        ux, uy = math.cos(a), math.sin(a)
        for s in (0, 1, -1, 2, -2, 3, -3, 4, -4, 5.5, -5.5, 7, -7, 8.5, -8.5):
            cx, cy = x + ux*s, y + uy*s; g = LineString([(cx - uy*e, cy + ux*e), (cx + uy*e, cy - ux*e)]).buffer(0.55, cap_style="flat"); q = CT.query(g, predicate="intersects")
            if not len(q) or not ((Z_[q] < z - 1.6) & (Z_[q] > d/50 - 1.5)).any(): keepP.append((cx, cy, z, d, a)); stat["piers moved"] += s != 0; break
        else: stat["piers gone"] += 1
    it["q"] = enc([p[:3] for p in keepP]); it["d"] = [p[3] for p in keepP]; it["a"] = [p[4] for p in keepP]
items = [it for it in items if it is not None and not (it["b"] == 12 and not it["a"])]

# ---- platforms: free of every track beside or between them
rl = np.flatnonzero(KD == "rail"); RL = STRtree(shapely.buffer(C_[rl], 1.62, cap_style="flat")); out = []
for it in items:
    if it["b"] != 13: out.append(it); continue
    v = dec(it["q"]); g = Polygon(v[:, :2]).buffer(0); q = rl[RL.query(g, predicate="intersects")]
    if not len(q): out.append(it); continue
    vt = STRtree(shapely.points(v[:, :2])); q = [i for i in q if abs(v[vt.nearest(Point(P_[i])), 2] - Z_[i]) < 2.5]; ls = unary_union([shapely.buffer(C_[i], 1.62, cap_style="flat") for i in q]).simplify(0.04) if q else Polygon()
    r = shapely.make_valid(g.difference(ls)); r = r.buffer(-0.45).buffer(0.45, join_style="mitre", mitre_limit=2).simplify(0.06); stat["platforms trimmed"] += r.area < g.area - 1
    for w in polys(r):
        if w.area < 25: continue
        V = shapely.get_coordinates(shapely.segmentize(Polygon(w.exterior).exterior, 20.0))[:-1]; w = Polygon(V); key = {(round(x, 3), round(y, 3)): i for i, (x, y) in enumerate(V)}; t = [key.get((round(x, 3), round(y, 3))) for c in cut(w) for x, y in c.exterior.coords[:3]]
        if None in t: stat["platform problem"] += 1; continue
        near = rl[STRtree(C_[rl]).nearest(shapely.points(V))] if len(rl) < 1 else None; d = np.hypot(V[:, None, 0] - v[None, :, 0], V[:, None, 1] - v[None, :, 1]); wt = 1/np.maximum(d, 0.01)**2; z = (wt*v[None, :, 2]).sum(1)/wt.sum(1)
        out.append({**it, "q": enc(np.c_[V, z]), "t": dt(t)})
items = out + add

# ---- decks that come too low over a way below: thinner
thin_ = []
for it in items:
    if it["b"] not in (1, 7, 16) or it.get("h") or it.get("m"): continue
    v = dec(it["q"]); full = 1.0 if it["b"] == 7 else 1.35 if it["b"] == 16 and it["k"] == "rail" else 1.1 if it["b"] == 16 else {"rail": 1.3, "road": 1.0}.get(it["k"], 0.8)
    if it["b"] == 1: g = LineString(v[:, :2]).buffer(it["w"]/2, cap_style="flat"); T3 = None
    else: T3 = v[undt(it["t"])]; T3 = T3[abs((T3[:, 1, 0] - T3[:, 0, 0])*(T3[:, 2, 1] - T3[:, 0, 1]) - (T3[:, 1, 1] - T3[:, 0, 1])*(T3[:, 2, 0] - T3[:, 0, 0])) > 1e-4]; g = unary_union(list(shapely.polygons(T3[:, :, :2])))
    q = CT.query(g, predicate="intersects")
    if not len(q): continue
    p = shapely.points(P_[q])
    if T3 is None: L = LineString(v[:, :2]); s = [0] + list(np.cumsum(np.hypot(*np.diff(v[:, :2], axis=0).T))); z = np.interp(shapely.line_locate_point(L, p), s, v[:, 2])
    else: tt = STRtree(shapely.polygons(T3[:, :, :2])); z = zat(T3[tt.nearest(p)], P_[q])
    if it["b"] == 7: z = z*0 + 0.17
    room = z - 0.13 - Z_[q] - TP[q]; room = room[(z - Z_[q] > 2.6)]
    if len(room) and room.min() < full: it["th"] = round(float(np.clip(room.min(), 0.35, full)), 2); stat["thinner decks"] += 1; thin_.append((g, full - it["th"]))
for it in items:
    if it["b"] == 12: v = dec(it["q"]); up = [max([d for g, d in thin_ if g.contains(Point(p[:2]))] or [0]) for p in v]; v[:, 2] += up; it["q"] = enc(v)
D["items"] = items; json.dump(D, open(sys.argv[3], "w"), separators=(",", ":")); print(dict(stat), "items", len(items))
