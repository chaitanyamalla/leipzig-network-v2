#!/usr/bin/env python3
"""Real heights for Leipzig's tracks, streets, paths and bridges, from the state's laser-scanned terrain.

The page's city is flat: streets lie at 0. This script measures how far every railway, tram track, street and path lies
above or below the streets around it:
  terrain   DGM1 (ground without bridges) and DOM1 (surface with bridges), 1 m grid, GeoSN, dl-de/by-2-0,
            2 km tiles from https://www.geodaten.sachsen.de/batch-download-4719.html as {dgm1,dom1}_{E km}_{N km}.npy (row 0 = south)
  network   Overture Maps transportation segments (OpenStreetMap, ODbL) as a JSON list
Out: {"lines": [{k kind, c class, p [[x, y, z]...] metres around 12.37/51.34, s [per vertex: 1 bridge, 2 tunnel, 0 ground], b [per vertex: green bank beside it, m]}]}
Usage: build_heights.py segments.json NPY_DIR heights.json [base.npz]
"""
import json, math, sys, os, glob, re, heapq
from collections import defaultdict
import numpy as np
from pyproj import Transformer
from scipy.spatial import cKDTree
import shapely
from shapely import STRtree, LineString

LAT0, LON0 = 51.34, 12.37
KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
UTM = Transformer.from_crs(4326, 25833, always_xy=True)
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "unknown"}
PATHS = {"footway", "cycleway", "path", "pedestrian", "track", "steps", "bridleway"}
STEP = 8.0
GRADE = {"rail": 0.036, "tram": 0.075, "road": 0.09, "path": 0.16}
CLEAR = {"rail": 5.7, "tram": 5.3, "road": 4.7, "path": 3.0}      # deck above what runs below, structure included
REACH = {"road": 260.0, "path": 100.0}                            # streets and paths leave the zero level only this near to a structure
DEAD = {"rail": (0.8, 1.8), "tram": (0.7, 1.6), "road": (0.8, 1.8), "path": (1.1, 2.3)}
DIR = sys.argv[2]
_t = {}


def sample(name, E, N):
    E, N = np.asarray(E, float), np.asarray(N, float); out = np.full(E.shape, np.nan)
    tx, ty = (E//2000).astype(int)*2, (N//2000).astype(int)*2
    for a, b in set(zip(tx.ravel().tolist(), ty.ravel().tolist())):
        if (name, a, b) not in _t:
            f = f"{DIR}/{name}_{a}_{b}.npy"; _t[name, a, b] = np.load(f, mmap_mode="r") if os.path.exists(f) else None
        t = _t[name, a, b]
        if t is None: continue
        m = (tx == a) & (ty == b)
        out[m] = t[(N[m] - b*1000).astype(int).clip(0, 1999), (E[m] - a*1000).astype(int).clip(0, 1999)]
    return out


def kind_of(q):
    c = q["class"]
    if q["subtype"] == "rail":
        fl = {v for z in q["rail_flags"] or [] for v in z["values"] or []}
        if fl & {"is_abandoned", "is_disused", "is_under_construction"}: return None
        return "tram" if c == "tram" else "rail" if c in ("standard_gauge", "unknown") else None
    if q["subtype"] != "road": return None
    fl = {v for z in q["road_flags"] or [] for v in z["values"] or []}
    if fl & {"is_abandoned", "is_under_construction"}: return None
    return "road" if c in ROADS else "path" if c in PATHS else None


# ---- network: points every STEP metres, joined where lines share a point
X, Y, LL, K, FL, CLS = [], [], [], [], [], []
idx, lines, nb = {}, [], defaultdict(dict)
SEG = [(kind_of(q), q) for q in json.load(open(sys.argv[1]))]
city = shapely.Polygon([((a - LON0)*KX, (b - LAT0)*KY) for a, b in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "leipzig_boundary.json")))]).buffer(400); shapely.prepare(city)
flagged = lambda q: any({"is_bridge", "is_tunnel"} & set(z["values"] or []) for z in (q["rail_flags"] or []) + (q["road_flags"] or []))
LSM = [LineString([((a - LON0)*KX, (b - LAT0)*KY) for a, b in q["geometry"]]) for _, q in SEG]
stt = STRtree([g for g, (k, q) in zip(LSM, SEG) if k and flagged(q)])          # paths and yards matter only near a structure
for (k, q), g in zip(SEG, LSM):
    if not k or not city.intersects(g): continue
    if (k == "path" or q["class"] == "service") and not len(stt.query(g, predicate="dwithin", distance=200)): continue
    g = q["geometry"]; xy = [((a - LON0)*KX, (b - LAT0)*KY) for a, b in g]
    cum = [0.0]
    for a, b in zip(xy, xy[1:]): cum.append(cum[-1] + math.dist(a, b))
    L = cum[-1]
    if L < 0.3: continue
    spans = [(1 if "is_bridge" in (z["values"] or []) else 2, (z["between"] or [0, 1])[0]*L, (z["between"] or [0, 1])[1]*L)
             for z in (q["rail_flags"] or []) + (q["road_flags"] or []) if {"is_bridge", "is_tunnel"} & set(z["values"] or [])]
    cuts = sorted({round(v, 2) for s in spans for v in s[1:] if 0.5 < v < L - 0.5})
    pts = [(c, x, y, ll) for c, (x, y), ll in zip(cum, xy, g)]
    for c in cuts:
        i = max(0, min(len(cum) - 2, sum(v <= c for v in cum) - 1)); u = (c - cum[i])/((cum[i+1] - cum[i]) or 1)
        pts.append((c, *(xy[i][j] + (xy[i+1][j] - xy[i][j])*u for j in (0, 1)), [g[i][j] + (g[i+1][j] - g[i][j])*u for j in (0, 1)]))
    pts.sort(key=lambda p: p[0]); full = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        n = max(1, math.ceil((b[0] - a[0])/STEP))
        full += [tuple(a[j] + (b[j] - a[j])*i/n for j in range(3)) + ([a[3][j] + (b[3][j] - a[3][j])*i/n for j in (0, 1)],) for i in range(1, n)] + [b]
    ids, st = [], []
    for c, x, y, ll in full:
        key = (k, round(ll[0], 6), round(ll[1], 6)); i = idx.get(key)
        if i is None: i = idx[key] = len(X); X.append(x); Y.append(y); LL.append(ll); K.append(k); FL.append(0); CLS.append(q["class"])
        if ids and ids[-1] == i: continue
        ids.append(i)
    edges = []
    for (ca, *_), (cb, *_), a, b in zip(full, full[1:], ids, ids[1:]):
        m = (ca + cb)/2; f = next((s[0] for s in spans if s[1] <= m <= s[2]), 0); d = math.hypot(X[a] - X[b], Y[a] - Y[b]) or 0.01
        nb[a][b] = nb[b][a] = (d, f); edges.append(f)
    if len(ids) > 1:
        lv = max((z["value"] for z in q["level_rules"] or []), default=0)
        lines.append({"k": k, "c": q["class"], "i": ids, "f": edges[:len(ids) - 1], "lv": lv, "n": (q["names"] or {}).get("primary") if q["names"] else None})
X, Y, K = np.array(X), np.array(Y), np.array(K); n = len(X)
E, N = UTM.transform(*np.array(LL).T)
bridge = np.zeros(n, bool); tunnel = np.zeros(n, bool); inner = np.zeros(n, bool)
for a, m in nb.items():
    f = [v[1] for v in m.values()]; bridge[a] = 1 in f; tunnel[a] = 2 in f; inner[a] = all(f) and len(f) > 0
print("nodes", n, "lines", len(lines), "bridge nodes", bridge.sum(), "tunnel", tunnel.sum(), flush=True)

# ---- street level: the terrain at the streets around (weighted median), without streets close to bridges
dgm = sample("dgm1", E, N); XY = np.c_[X, Y]
st = np.array([k == "road" and c not in ("motorway", "trunk", "service", "unknown") for k, c in zip(K, CLS)]) & ~bridge & ~tunnel & np.isfinite(dgm)
bt = cKDTree(XY[(bridge | tunnel) & np.isin(K, ["road", "rail", "tram"])]); far = bt.query(XY, distance_upper_bound=90)[0] > 90
ref = np.where(st & far)[0]; ref2 = np.where(st)[0]
def level(P):
    T1, T2 = cKDTree(XY[ref]), cKDTree(XY[ref2]); out = np.full(len(P), np.nan)
    d, j = T1.query(P, k=60, distance_upper_bound=450)
    for i in range(len(P)):
        ok = np.isfinite(d[i])
        if ok.sum() < 12:
            d2, j2 = T2.query(P[i], k=60, distance_upper_bound=1500); o2 = np.isfinite(d2); dd, h = d2[o2], dgm[ref2[j2[o2]]]
        else: dd, h = d[i][ok], dgm[ref[j[i][ok]]]
        if len(dd) < 3: continue
        w = 1/(dd + 60)**1.5; s = np.argsort(h); c = np.cumsum(w[s]); out[i] = np.interp(0.5*c[-1], c - w[s]/2, h[s])
    return out
gx0, gy0, gx1, gy1 = X.min() - 50, Y.min() - 50, X.max() + 50, Y.max() + 50; GS = 40.0
gx, gy = np.arange(gx0, gx1 + GS, GS), np.arange(gy0, gy1 + GS, GS); near = cKDTree(XY)
GP = np.c_[np.repeat(gx[None], len(gy), 0).ravel(), np.repeat(gy[:, None], len(gx), 1).ravel()]
use = near.query(GP, distance_upper_bound=90)[0] < 90; G = np.full(len(GP), np.nan); G[use] = level(GP[use]); G = G.reshape(len(gy), len(gx))
F = np.where(np.isfinite(G), G, 0); W = np.isfinite(G)*1.0                       # smooth over ~100 m
for _ in range(3):
    for ax in (0, 1):
        F = F*2 + np.roll(F, 1, ax) + np.roll(F, -1, ax); W = W*2 + np.roll(W, 1, ax) + np.roll(W, -1, ax)
G = np.where(W > 0, F/np.maximum(W, 1e-9), np.nan)
if len(sys.argv) > 4: np.savez_compressed(sys.argv[4], G=G, gx0=gx0, gy0=gy0, GS=GS)             # the street level, for build_structures.py
def g0(x, y):
    c, r = (np.asarray(x) - gx0)/GS, (np.asarray(y) - gy0)/GS; i, j = r.astype(int).clip(0, len(gy) - 2), c.astype(int).clip(0, len(gx) - 2); u, v = r - i, c - j
    return G[i, j]*(1 - u)*(1 - v) + G[i+1, j]*u*(1 - v) + G[i, j+1]*(1 - u)*v + G[i+1, j+1]*u*v
base = g0(X, Y); z = dgm - base
m = st & far; print("streets off zero: 50/90/98 %", np.round(np.nanpercentile(abs(z[m]), [50, 90, 98]), 2), flush=True)

# ---- bridges and tunnels: chains between solid ground
dom = sample("dom1", E, N) - base
seen = np.zeros(n, bool); deep = np.zeros(n, bool)                 # deep: in the City Tunnel
def tunnel_end(a): return any(v[1] != 2 for v in nb[a].values())
for flag in (1, 2):
    todo = [a for a in range(n) if (bridge if flag == 1 else tunnel)[a]]; seen[:] = False
    for s in todo:
        if seen[s]: continue
        comp, stack = [], [s]; seen[s] = True
        while stack:
            a = stack.pop(); comp.append(a)
            for b, (d, f) in nb[a].items():
                if f == flag and not seen[b]: seen[b] = True; stack.append(b)
        ends = [a for a in comp if any(v[1] != flag for v in nb[a].values()) or len(nb[a]) == 1]
        solid = {}
        for a in ends:                                           # height where the structure meets the ground: a few metres outside
            out, cur, w = [], a, 0.0; prev = None; top = [dom[a]] if np.isfinite(dom[a]) else []
            while w < 18:
                nx = [(b, v[0]) for b, v in nb[cur].items() if v[1] == 0 and b != prev]
                if not nx: break
                prev = cur; cur, d = nx[0]; w += d
                if w > 3 and np.isfinite(z[cur]): out.append(z[cur])
                if w < 14 and np.isfinite(dom[cur]): top.append(dom[cur])
            solid[a] = (max(float(np.percentile(top, 40)), max(out, default=-99) - 0.8) if top else out[0] if out else 0) if flag == 1 else out[0] if out else z[a]
        if not solid: continue
        ea = list(solid); dist = {}
        for e in ea:                                             # distances inside the structure
            D = {e: 0.0}; H = [(0.0, e)]; cs = set(comp)
            while H:
                d, a = heapq.heappop(H)
                if d > D[a]: continue
                for b, v in nb[a].items():
                    if b in cs and v[1] == flag and d + v[0] < D.get(b, 1e9): D[b] = d + v[0]; heapq.heappush(H, (d + v[0], b))
            dist[e] = D
            if len(ea) > 12: break
        if len(dist) < len(ea): ea = list(dist)
        new = {}
        for a in comp:
            dd = [(dist[e].get(a, 1e9), solid[e]) for e in ea]; w = [1/(d + 0.5) for d, _ in dd]; line = sum(wi*v for wi, (_, v) in zip(w, dd))/sum(w); dn = min(d for d, _ in dd)
            if flag == 2: new[a] = line; continue
            near_ = [dom[b] for b in comp if math.hypot(X[a] - X[b], Y[a] - Y[b]) < 16 and np.isfinite(dom[b])]
            # beside the centre too: cars, trains and wires stand out, the deck itself is the lower part
            ang = [(X[b] - X[a], Y[b] - Y[a]) for b, v in nb[a].items() if v[1] == flag][:1]
            if ang:
                l = math.hypot(*ang[0]) or 1; ux, uy = ang[0][0]/l, ang[0][1]/l
                ex = np.array([E[a] + ux*s for s in (-3, 0, 3)]); ny = np.array([N[a] + uy*s for s in (-3, 0, 3)]); q = sample("dom1", ex, ny) - base[a]; near_ += [v for v in q if np.isfinite(v)]
            meas = float(np.percentile(near_, 35)) if near_ else line
            new[a] = min(max(meas, line - 0.4), line + 0.6 + 0.07*max(0, dn)) if K[a] != "rail" else min(max(meas, line - 0.4), line + 0.5 + 0.02*dn)
        for a, v in new.items(): z[a] = v
        if flag == 2 and max(max(D.values()) for D in dist.values()) > 160 and K[s] == "rail": deep[comp] = True
z = np.where(np.isfinite(z), z, 0)

# ---- streets and paths leave the zero level only near structures and where something crosses above or below
segs, meta = [], []
for li, l in enumerate(lines):
    for j, (a, b) in enumerate(zip(l["i"], l["i"][1:])): segs.append(((X[a], Y[a]), (X[b], Y[b]))); meta.append((li, a, b, l["f"][j]))
LS = shapely.linestrings(np.array(segs)); tree = STRtree(LS); mk = np.array([lines[m[0]]["k"] for m in meta]); mf = np.array([m[3] for m in meta])
bi = np.where(mf == 1)[0]; qa, qb = tree.query(LS[bi], predicate="crosses"); over = []
for a, b in zip(bi[qa], qb):
    if a == b or {meta[a][1], meta[a][2]} & {meta[b][1], meta[b][2]}: continue
    if mf[b] == 1 and lines[meta[a][0]]["lv"] <= lines[meta[b][0]]["lv"]: continue
    if mf[b] == 2: continue
    if mf[b] == 1:                                               # two bridges beside each other that only touch in the plan do not cross
        u, v = (np.subtract(segs[q][1], segs[q][0]) for q in (a, b))
        if abs(u @ v) > 0.9*np.hypot(*u)*np.hypot(*v): continue
    over.append((a, b))
ti = np.where(mf == 2)[0]; qa, qb = tree.query(LS[ti], predicate="crosses")
for b, a in zip(ti[qa], qb):                                     # something passes through a tunnel below
    if mf[a] == 0 and not {meta[a][1], meta[a][2]} & {meta[b][1], meta[b][2]}: over.append((a, b))
print("crossings on two levels", len(over), flush=True)
garage = {a for l in lines if l["c"] == "service" and 2 in l["f"] and l["lv"] < -1 for a in l["i"]}
for l in lines:                                                  # ramps into underground car parks are not built
    if l["c"] == "service" and 2 in l["f"]:
        i = [q for q, f in zip(l["i"], l["f"]) if f == 2]
        if sum(l["f"][j] == 2 for j in range(len(l["f"]))) > 5 or garage & set(i): deep[i] = True
over = [(a, b) for a, b in over if not (deep[meta[b][1]] or deep[meta[b][2]] or deep[meta[a][1]])]
# ---- the scan under a wide bridge still holds the bridge, and next to an abutment it lost the bank: refill from both sides
import scipy.sparse as sp
from scipy.sparse.linalg import spsolve
def spread(start, reach):
    D = {a: 0.0 for a in start}; H = [(0.0, a) for a in start]; heapq.heapify(H)
    while H:
        d, a = heapq.heappop(H)
        if d > D[a]: continue
        for b, v in nb[a].items():
            nd = d + v[0]
            if nd < reach and nd < D.get(b, 1e9): D[b] = nd; heapq.heappush(H, (nd, b))
    return D
SL = {"rail": 0.05, "tram": 0.09, "road": 0.11, "path": 0.25}
stair = {i for l in lines if l["c"] == "steps" for i in l["i"]}         # stairs fall far more steeply than a path
def envelope(zone, sign):                                        # highest (lowest) line of possible slope through the measured points
    v = {a: sign*z[a] for a in zone}; H = [(q, a) for a, q in v.items()]; heapq.heapify(H)
    while H:
        q, a = heapq.heappop(H)
        if q > v[a]: continue
        for b, w in nb[a].items():
            g = 0.7 if a in stair and b in stair else SL[K[a]]
            if b in v and q + g*w[0] < v[b] - 1e-6: v[b] = q + g*w[0]; heapq.heappush(H, (v[b], b))
    return v
lowd = spread({q for a, b in over for q in meta[b][1:3] if not bridge[q]} | {a for a in range(n) if tunnel[a] and not deep[a]}, 90)
low_zone = [a for a in lowd if not bridge[a] and not deep[a]]; ev = envelope(low_zone, 1); bad = {a for a in low_zone if z[a] - ev[a] > 0.7} | {a for a in low_zone if tunnel[a]}
wide = {q for a, b in over for q in meta[b][1:3] if not bridge[q]}; bad |= {a for a in spread(wide, 9) if not bridge[a] and not deep[a]}
bd = spread({a for a in range(n) if bridge[a]}, 40); up_zone = [a for a in bd if not tunnel[a]]; ev = envelope(up_zone, -1); bad |= {a for a in up_zone if not bridge[a] and -ev[a] - z[a] > 0.7}
bad = sorted(bad); pos = {a: i for i, a in enumerate(bad)}; print("points refilled", len(bad))
r_, c_, v_, rhs = [], [], [], np.zeros(len(bad))
for a, i in pos.items():
    t = 1e-9
    for b, w in nb[a].items():
        if deep[b]: continue
        g = 1/max(w[0], 0.1); t += g
        if b in pos: r_.append(i); c_.append(pos[b]); v_.append(-g)
        else: rhs[i] += g*z[b]
    r_.append(i); c_.append(i); v_.append(t)
z[bad] = spsolve(sp.csr_matrix((v_, (r_, c_)), shape=(len(bad),)*2).tocsc(), rhs)
src = {a for a in range(n) if bridge[a] or tunnel[a]} | {q for a, b in over for q in (meta[b][1], meta[b][2], meta[a][1], meta[a][2])}
D = {a: 0.0 for a in src}; H = [(0.0, a) for a in src]; heapq.heapify(H)
while H:
    d, a = heapq.heappop(H)
    if d > D[a] or d > 300: continue
    for b, v in nb[a].items():
        if d + v[0] < D.get(b, 1e9): D[b] = d + v[0]; heapq.heappush(H, (d + v[0], b))
for a in range(n):
    lo, hi = DEAD[K[a]]; v = abs(z[a]); s = 0 if v <= lo else v if v >= hi else hi*(v - lo)/(hi - lo)
    if K[a] in REACH: s = min(s, max(0, 0.06*(REACH[K[a]] - D.get(a, 1e9))))
    z[a] = math.copysign(s, z[a])
gr = np.array([0.6 if i in stair else GRADE[k] for i, k in enumerate(K)])
z[deep] = 0
nbl = [[(b, v[0]) for b, v in nb[a].items() if deep[b] == deep[a]] for a in range(n)]
def relax(rounds, act):
    for r in range(rounds):
        ch = 0
        for a in act:
            if not nbl[a]: continue
            lo = max(z[b] - gr[a]*d for b, d in nbl[a]); hi = min(z[b] + gr[a]*d for b, d in nbl[a]); v = (lo + hi)/2 if lo > hi else min(max(z[a], lo), hi)
            ch = max(ch, abs(v - z[a])); z[a] = v
        if ch < 0.02: break
def smooth(times, act):
    for _ in range(times):
        v = [(z[a] + sum(z[b] for b, _ in nbl[a])/len(nbl[a]))/2 if len(nbl[a]) > 1 else z[a] for a in act]
        for a, q in zip(act, v): z[a] = q
act = [a for a in range(n) if abs(z[a]) > 0.02 or any(abs(z[b]) > 0.02 for b, _ in nbl[a])]
smooth(2, act); relax(60, act)
# level crossings: tracks and streets meet at the same height, near zero
ri = np.where(np.isin(mk, ["rail", "tram"]) & (mf == 0))[0]; qa, qb = tree.query(LS[ri], predicate="crosses"); level_x = 0; same = []; cand = []; onb = spread({a for a in range(n) if bridge[a] and K[a] in ("rail", "tram")}, 25)
for a, b in zip(ri[qa], qb):
    if mk[b] == mk[a] or mf[b] != 0 or mk[b] == "rail": continue
    if (meta[a][1] in onb or meta[a][2] in onb) and abs(z[meta[a][1]] - z[meta[b][1]]) > 0.8 and lines[meta[b][0]]["k"] == "path": continue      # right at a bridge: a path that goes under it
    cand.append((a, b))
# a bridge that the map does not mark as one: the surface model shows a deck well above the terrain where the two cross -> two levels, not a level crossing
if cand:
    ca, cb = np.array(cand).T; p_ = shapely.intersection(LS[ca], LS[cb]); p_ = np.array([(q.centroid.x, q.centroid.y) for q in p_]); lon_, lat_ = LON0 + p_[:, 0]/KX, LAT0 + p_[:, 1]/KY; e_, n_ = UTM.transform(lon_, lat_)
    o_ = [(i, j) for i in (-2, 0, 2) for j in (-2, 0, 2)]; h_ = np.array([sample("dom1", e_ + i, n_ + j) - sample("dgm1", e_ + i, n_ + j) for i, j in o_]); up_ = np.nanpercentile(np.where(np.isfinite(h_), h_, 0), 30, axis=0)
    g_ = sample("dgm1", e_, n_) - g0(*p_.T); hid = []
    for (a, b), u, g, lo_, la_ in zip(cand, up_, g_, lon_, lat_):
        zb = (z[meta[b][1]] + z[meta[b][2]])/2; za = (z[meta[a][1]] + z[meta[a][2]])/2
        if u > 3.0 and abs(zb - za) > 2 and abs(max(za, zb) - g - u) < 2.8:      # the two really lie at different heights (no tree, no train), and the upper one is the deck in the scan (no platform below a bridge)
            hi_, lw_ = (b, a) if zb >= za else (a, b); over.append((hi_, lw_)); hid.append((round(lo_, 5), round(la_, 5), mk[a], mk[b], round(float(u), 1), round(float(za), 1), round(float(zb), 1), round(float(g), 1)))
            l = lines[meta[hi_][0]]; j = next(q for q, x in enumerate(zip(l["i"], l["i"][1:])) if x == meta[hi_][1:3])
            def deck(q):                                         # is this piece of the upper line in the air?
                i, k = l["i"][q:q + 2]; e, n__ = (E[i] + E[k])/2, (N[i] + N[k])/2; h = np.array([sample("dom1", np.array([e + x]), np.array([n__ + y]))[0] - sample("dgm1", np.array([e + x]), np.array([n__ + y]))[0] for x, y in o_]); return np.nanpercentile(np.where(np.isfinite(h), h, 0), 30) > 2.5
            for st_ in (1, -1):                                  # that piece and its neighbours become a bridge
                q, w = j, 0.0
                while 0 <= q < len(l["f"]) and w < 60 and l["f"][q] != 2 and (q == j or deck(q)): l["f"][q] = 1; w += math.hypot(X[l["i"][q]] - X[l["i"][q + 1]], Y[l["i"][q]] - Y[l["i"][q + 1]]); q += st_
            mf[hi_] = 1; continue
        same.append((meta[a][1], meta[a][2], meta[b][1], meta[b][2])); level_x += 1
    print("bridges the map does not mark", len(hid)); [print("  ", *q) for q in hid]
print("level crossings", level_x)
def deficits():
    out = []
    for a, b in over:
        ka, kb = lines[meta[a][0]]["k"], lines[meta[b][0]]["k"]; za = min(z[meta[a][1]], z[meta[a][2]]); zb = max(z[meta[b][1]], z[meta[b][2]])
        c = CLEAR[kb] + (0.4 if ka == "rail" else 0)
        if za - zb < c - 0.05: out.append((c - (za - zb), a, b, ka, kb))
    return out
d0 = deficits(); print("bridges with too little room, as measured:", len(d0), np.round(np.percentile([d[0] for d in d0], [50, 90, 100]), 1) if d0 else "")
for r in range(40):
    for a1, a2, b1, b2 in same:
        v = (z[a1] + z[a2] + z[b1] + z[b2])/4
        for q in (a1, a2, b1, b2): z[q] += (v - z[q])*0.8
    df = deficits()
    for d, a, b, ka, kb in df:                                   # share it: heavy things move less
        up = {"path": 0.8, "road": 0.5, "tram": 0.5, "rail": 0.15}[ka]; dn = {"path": 0.8, "road": 0.5, "tram": 0.5, "rail": 0.15}[kb]
        if mf[a] == 0 or mf[b] == 2 or tunnel[meta[b][1]] or tunnel[meta[b][2]]: up = 0          # a passage below: the street above stays
        s = up + dn
        for q in meta[a][1:3]: z[q] += d*up/s
        for q in meta[b][1:3]: z[q] -= d*dn/s
    act = [a for a in range(n) if abs(z[a]) > 0.02 or any(abs(z[b]) > 0.02 for b, _ in nbl[a])]
    relax(25 if r > 30 else 8, act)
print("still too little room:", len(deficits()), [(round(d[0], 1), d[3], d[4], round(LL[meta[d[1]][1]][0], 5), round(LL[meta[d[1]][1]][1], 5)) for d in sorted(deficits(), reverse=True)[:12]])
smooth(1, act)

# ---- corrections by hand, seen in the aerial photo (GeoSN) where the terrain model has filled in an open ramp:
# (tunnel ends, target of the ramp, length, how far below the ground around it starts)
trough = np.zeros(n, bool)
used = set()
for ends, (tx, ty), length, depth in [(((12.386421, 51.350494), (12.386376, 51.3505178)), (12.38813, 51.35171), 182, 8.2),        # City Tunnel, north-east ramp (S2, S4, S5)
                                      (((12.384825, 51.349745), (12.3847515, 51.3497717)), (12.38555, 51.35087), 130, 2.4)]:      # north-west ramp (S1, S3, S6): measured, but too shallow at its end
    tx, ty = (tx - LON0)*KX, (ty - LAT0)*KY
    for lo, la in ends:
        ex, ey = (lo - LON0)*KX, (la - LAT0)*KY; a = min((q for q in range(n) if K[q] == "rail" and tunnel[q] and not inner[q] and q not in used), key=lambda q: math.hypot(X[q] - ex, Y[q] - ey)); seen, d = {a}, 0.0
        while d < length:                                        # along this track only
            if d: trough[a] = True; z[a] -= depth*(1 - d/length)
            nxt = [(math.hypot(X[b] - tx, Y[b] - ty), b, v[0]) for b, v in nb[a].items() if b not in seen and b not in used and v[1] != 2]
            if not nxt: break
            _, b, w = min(nxt); seen.add(b); a, d = b, d + w
        used |= seen; print("ramp by hand", lo, la, "nodes", len(seen), "to", round(d), "m, start", round(min(float(z[q]) for q in seen), 1))

# ---- what lies beside a high or low line: a green bank (its width) or a wall (0)?
nx, ny = np.zeros(n), np.zeros(n)
for l in lines:
    i = l["i"]
    for j, a in enumerate(i):
        p, q = i[max(0, j - 1)], i[min(len(i) - 1, j + 1)]; d = math.hypot(X[q] - X[p], Y[q] - Y[p]) or 1; nx[a], ny[a] = -(Y[q] - Y[p])/d, (X[q] - X[p])/d
bank = np.zeros((n, 2)); sel = np.where(abs(z) > 0.4)[0]
half = np.array([{"rail": 2.6, "tram": 1.9, "road": 5.0, "path": 1.6}[k] for k in K])
for si, s in enumerate((1, -1)):
    prof = np.array([sample("dgm1", E[sel] + nx[sel]*s*(half[sel] + w), N[sel] + ny[sel]*s*(half[sel] + w)) - base[sel] for w in np.arange(0, 14, 1.0)])
    r = prof/np.where(z[sel] == 0, 1, z[sel])[None]               # 1 at the track's level, 0 at street level
    out = np.argmax(np.where(np.isfinite(r), r, 1) < 0.25, axis=0); full = ~(np.where(np.isfinite(r), r, 1) < 0.25).any(0)
    bank[sel, si] = np.where(full, 14, out)                       # 14: goes on (the next track, a wide yard)
bank[trough] = 0                                                 # walls on both sides
res = [{"k": l["k"], "c": l["c"], "lv": l["lv"], **({"n": l["n"]} if l["n"] else {}), "p": [[round(X[a], 2), round(Y[a], 2), round(float(z[a]), 2)] for a in l["i"]], "f": l["f"], "b": [[int(v) for v in bank[a]] for a in l["i"]]}
       for l in lines if any(abs(z[a]) > 0.02 for a in l["i"]) or any(l["f"]) or l["k"] in ("rail", "tram")]
json.dump({"lines": res}, open(sys.argv[3], "w"), separators=(",", ":")); print("written", len(res), "lines")
for k in GRADE: print(k, "above", int((z[K == k] > 0.3).sum()), "below", int((z[K == k] < -0.3).sum()), "of", int((K == k).sum()))
