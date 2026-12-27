#!/usr/bin/env python3
"""The streets, tracks and paths of Leipzig as clean, finished areas -> public/streets/{x}_{y}.json (one file per 1200 m square)

What comes from where:
  - lines, surfaces, crossings, parking spaces: OpenStreetMap by way of Overture Maps (ODbL)
  - how wide a street really is: the kerbs in the ground model DGM1 (GeoSN, dl-de/by-2-0), measured across every street
  - where paved street space ends: the official land survey ALKIS (GeoSN, dl-de/by-2-0)
  - green strips, grass and ballast under tram tracks: aerial photos DOP (GeoSN, dl-de/by-2-0)
Every kind of surface is merged into one area. The page paints them in a fixed order, so there are no patches and no flicker.
This is run once by hand, and again only when streets have really changed.

Usage: build_streets.py DATA_DIR public [x_y ...]      DATA_DIR: segf.pkl infra.pkl bldg.pkl verkehr.pkl npy/ cir/ rgb/
"""
import json, math, os, pickle, re, sys
from collections import Counter, defaultdict
from multiprocessing import Pool
from pathlib import Path
import contourpy, numpy as np, shapely, shapely.affinity
from PIL import Image
from pyproj import Transformer
from scipy import ndimage as nd
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, substring

KX, KY = 111320*math.cos(math.radians(51.34)), 110540          # the page's metres (C_KX, C_KY in city3d.js)
CH, TL, Q = 300, 1200, 20                                       # square of the page, square of a file, units per metre
UTM = Transformer.from_crs(4326, 25833, always_xy=True); BACK = Transformer.from_crs(25833, 4326, always_xy=True)
OMT = {"motorway": 11.5, "trunk": 11, "primary": 11, "secondary": 9.5, "tertiary": 8, "minor": 6.5, "service": 4.2}   # as in city3d.js: ST_W, also the width on bridges
RANGE = {"primary": (2.8, 9.5), "secondary": (2.6, 8.5), "tertiary": (2.3, 7.5), "minor": (1.7, 5.6), "trunk": (3.2, 9)}
CLS = {"residential": "minor", "unclassified": "minor", "living_street": "minor", **{k: k for k in ("motorway", "trunk", "primary", "secondary", "tertiary", "service")}}
PATHW = {"footway": 2.2, "pedestrian": 4.0, "cycleway": 2.5, "path": 1.7, "steps": 2.2, "track": 2.8, "bridleway": 1.6}
RANK = {k: i for i, k in enumerate(["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service"])}
polys = lambda g: [] if g is None or g.is_empty else [g] if g.geom_type == "Polygon" else [q for p in getattr(g, "geoms", []) for q in polys(p)]
lines = lambda g: [] if g is None or g.is_empty else [g] if g.geom_type == "LineString" else [q for p in getattr(g, "geoms", []) for q in lines(p)]
def sure(op):                                                   # where rounding makes an operation fail: once more on a grid of 1 mm
    def f(a, b=None, *x, **k):
        try: return op(a, b, *x, **k) if b is not None else op(a)
        except shapely.errors.GEOSException: mv = lambda g: shapely.set_precision(shapely.make_valid(g), .001) if hasattr(g, "geom_type") else [mv(q) for q in g]; return op(mv(a), mv(b), grid_size=.001) if b is not None else op(mv(a), grid_size=.001)
    return f
for o in ("difference", "union", "intersection"): setattr(shapely.geometry.base.BaseGeometry, o, sure(getattr(shapely, o)))
union_all = sure(shapely.union_all)
U = lambda l: union_all([g for g in l if g is not None and not g.is_empty]) if l else Polygon()
opened = lambda g, r: g.buffer(-r, join_style="mitre").buffer(r, join_style="mitre", mitre_limit=2).intersection(g)
closed = lambda g, r: g.buffer(r, quad_segs=5).buffer(-r, quad_segs=5).union(g)
area = lambda g: shapely.MultiPolygon(polys(g))                   # only what has an area
toK = lambda g: shapely.transform(g, lambda a: a*[KX, KY])
utm = lambda a: np.array(UTM.transform(a[:, 0]/KX, a[:, 1]/KY)).T


# ---- the ground model, and the kerbs in it
class Heights:
    def __init__(s, d): s.d, s.t = d, {}
    def __call__(s, E, N):
        out = np.full(E.shape, np.nan, "f4"); tx, ty = (E//2000).astype(int)*2, (N//2000).astype(int)*2
        for a, b in set(zip(tx.ravel().tolist(), ty.ravel().tolist())):
            if (a, b) not in s.t:
                if len(s.t) > 12: s.t.pop(next(iter(s.t)))
                f = f"{s.d}/npy/dgm1_{a}_{b}.npy"; s.t[a, b] = np.load(f, mmap_mode="r") if os.path.exists(f) else None
            t = s.t[a, b]
            if t is None: continue
            m = (tx == a) & (ty == b); y, x = N[m] - b*1000 - .5, E[m] - a*1000 - .5; y0, x0, y1, x1 = max(0, int(y.min()) - 1), max(0, int(x.min()) - 1), int(y.max()) + 3, int(x.max()) + 3
            out[m] = nd.map_coordinates(np.asarray(t[y0:y1, x0:x1]), [y - y0, x - x0], order=1, mode="nearest")
        return out


OFF = np.arange(-11, 11.01, .25)
def along(xy, step):                                            # points every step metres with the direction to the left
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]; n = max(1, int(math.ceil(d[-1]/step))); s = np.linspace(0, d[-1], n + 1)
    at = lambda s: np.c_[np.interp(s, d, xy[:, 0]), np.interp(s, d, xy[:, 1])]
    t = at(np.minimum(s + 1, d[-1])) - at(np.maximum(s - 1, 0)); t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]; return s, at(s), np.c_[-t[:, 1], t[:, 0]]


def kerbs(xy, cls, hs):                                          # distance of the kerb left and right along the line (nan: none to be seen)
    s, P, N = along(xy, 1.0); lo, hi = RANGE[cls]
    A, B = utm((P[:, None] + N[:, None]*OFF[None, :, None]).reshape(-1, 2)).T; z = hs(A.reshape(len(s), -1), B.reshape(len(s), -1)); z = np.where(np.isnan(z), 0, z)
    z = nd.uniform_filter1d(z - np.median(z[:, abs(OFF) < 1.4], axis=1)[:, None], 25, axis=0, mode="nearest"); g = z[:, 6:] - z[:, :-6]; mid = (OFF[6:] + OFF[:-6])/2; out = []
    for sg in (1, -1):
        G = g if sg > 0 else -g[:, ::-1]; o = mid if sg > 0 else -mid[::-1]; m = (o >= lo) & (o <= hi); G, o = G[:, m], o[m]
        top = (G >= .055) & (G >= np.c_[G[:, 1:], G[:, -1:]]) & (G >= np.c_[G[:, :1], G[:, :-1]]); out.append(np.where(top.any(1), o[top.argmax(1)], np.nan))
    return s, out[0], out[1]


def even(e, share=.3):                                          # one calm line from the single measurements
    ok = ~np.isnan(e)
    if ok.mean() < share: return None
    m = np.median(e[ok]); ok &= abs(e - m) < 2.6; i = np.arange(len(e))
    if ok.mean() < share*.8: return None
    return nd.gaussian_filter1d(nd.median_filter(np.interp(i, i[ok], e[ok]), 41, mode="nearest"), 5, mode="nearest")


# ---- heights along the bridges: what the page's bridgeZ() does. A line is "raised" where it does not lie at street level
def missing(l, gone): return l.length < 25 and any(gone.covers(Point(q)) for q in (l.coords[0], l.coords[-1]))          # path of a footbridge that is not there
def gone_(d): return U([Polygon(np.array(r, float).reshape(-1, 3).cumsum(0)[:, :2]*[KX/1e6, KY/1e6]) for r in d.get("gone", [])])
class Raised:
    TOL = {"rail": 3.6, "tram": 3.4, "path": 2.4, "road": 6}
    def __init__(s, items):
        s.k = {}; cut, slab, deck, G = [], [], [], defaultdict(list); top = []          # top: every surface something can lie on, as triangles
        for it in items:
            if it["b"] not in (1, 7, 11, 16) or it["b"] == 1 and (it.get("h") or it.get("m")): continue
            q = np.array(it["q"], float).reshape(-1, 3).cumsum(0)*[KX/1e6, KY/1e6, 1/50]
            if it["b"] == 1:
                for a, b in zip(q, q[1:]):
                    L = math.hypot(b[0] - a[0], b[1] - a[1])
                    if L > .05: n = np.array([a[1] - b[1], b[0] - a[0], 0])/L*it["w"]/2; top += [[a - n, b - n, b + n], [a - n, b + n, a + n]]
            else: t = np.array(it["t"]).reshape(-1, 3).copy(); t[:, 0] = t[:, 0].cumsum(); t[:, 1] += t[:, 0]; t[:, 2] += t[:, 0]; top += list(q[t])
        top = np.array(top); a = (top[:, 1, 0] - top[:, 0, 0])*(top[:, 2, 1] - top[:, 0, 1]) - (top[:, 1, 1] - top[:, 0, 1])*(top[:, 2, 0] - top[:, 0, 0]); s.top = top[abs(a) > .02]; s.topt = STRtree(shapely.polygons(s.top[:, :, :2]))
        for it in items:
            if it["b"] not in (1, 7, 8, 11): continue
            q = np.array(it["q"], float).reshape(-1, 3).cumsum(0)*[KX/1e6, KY/1e6, 1/50]
            if it["b"] == 1: deck += [LineString(q[:, :2]).buffer(it["w"]/2 + .5)] if it["k"] == "road" and len(q) > 1 else []; continue
            if it["b"] == 8: G[it["k"]] += [(q[i], q[i+1]) for i in range(len(q) - 1) if np.hypot(*(q[i+1] - q[i])[:2]) > .05]; continue
            t = np.array(it["t"]).reshape(-1, 3).copy(); t[:, 0] = t[:, 0].cumsum(); t[:, 1] += t[:, 0]; t[:, 2] += t[:, 0]; T = q[t]
            if it["b"] == 7: slab += list(shapely.polygons(T[:, :, :2]))
            else: T = T[T[:, :, 2].min(1) < -.3]; cut += list(shapely.polygons(T[:, :, :2])) if len(T) else []
        for k, l in G.items(): a = np.array(l); s.k[k] = a, STRtree(shapely.linestrings(a[:, :, :2]))
        s.cut, s.slab, s.deck = STRtree(cut), STRtree(slab), STRtree(deck)
        sh = [(np.array(it["q"], float).reshape(-1, 3).cumsum(0)*[KX/1e6, KY/1e6, 1/50], it["w"]) for it in items if it["b"] == 15]
        s.shaft = U([LineString(q[:, :2]).buffer(w/2 + 1.2, cap_style="flat") for q, w in sh])                      # the open entrances of underground stations
    def z(s, P, N, kind, own=None):
        out = np.zeros(len(P)); best = np.full(len(P), 1e9)
        for k, tol, dot in [(kind, s.TOL[kind], .88 if kind == "road" else .8)] + ([("road", 5, .88)] if kind == "tram" else []):
            if k not in s.k: continue
            a, tr = s.k[k]; i, j = tr.query(shapely.points(P), predicate="dwithin", distance=tol); 
            if not len(i): continue
            A, B = a[j, 0], a[j, 1]; d = B[:, :2] - A[:, :2]; L = np.hypot(*d.T); d /= L[:, None]; T = np.c_[N[i, 1], -N[i, 0]]; ok = abs((d*T).sum(1)) >= dot
            t = np.clip(((P[i] - A[:, :2])*d).sum(1), 0, L); D = np.hypot(*(A[:, :2] + d*t[:, None] - P[i]).T); Z = A[:, 2] + (B[:, 2] - A[:, 2])*t/L
            for n in np.flatnonzero(ok):
                if k != kind and not (best[i[n]] == 1e9 and Z[n] > .2): continue
                if D[n] < best[i[n]]: best[i[n]] = D[n] if k == kind else 1e9; out[i[n]] = Z[n]
        return out
    def carried(s, g, z, deep=.55):                                        # the part of this pavement (z: its height at points) that a deck or the ground carries
        i = s.topt.query(g, predicate="intersects"); w = []
        if len(i):
            c = shapely.intersection(s.topt.geometries[i], g); m = shapely.area(c) > .01; i, c = i[m], c[m]
        if len(i):
            q = shapely.get_coordinates(shapely.centroid(c)); a, b, d = s.top[i, 0], s.top[i, 1] - s.top[i, 0], s.top[i, 2] - s.top[i, 0]; e = q - a[:, :2]; D = b[:, 0]*d[:, 1] - b[:, 1]*d[:, 0]
            h = a[:, 2] + (e[:, 0]*d[:, 1] - e[:, 1]*d[:, 0])/D*b[:, 2] + (b[:, 0]*e[:, 1] - b[:, 1]*e[:, 0])/D*d[:, 2] - z(q); w = list(shapely.buffer(c[(h > -deep) & (h < .3)], .04))
        q = np.array(g.representative_point().coords); return g.intersection(U(w)) if abs(z(q)[0]) > .45 else g if not w else g.intersection(U([*w, g.difference(U(list(shapely.buffer(c, .02))))]))
    def hole(s, b):
        g = U([s.cut.geometries[i] for i in s.cut.query(b)])
        return g if g.is_empty else closed(g, .05).difference(U([s.slab.geometries[i] for i in s.slab.query(b)]).buffer(.1))


def split(line, kind, R):                                       # -> [(raised? 1 a bridge or cutting, 2 less than a metre, line)]
    s, P, N = along(np.array(line.coords), 4.0); z = abs(R.z(P, N, kind)); up = z > .06
    if not up.any(): return [(0, line)]
    if len(up) > 2: up[1:-1] |= up[:-2] & up[2:]
    out, a = [], 0
    for i in range(1, len(s) + 1):
        if i == len(s) or up[i] != up[a]:
            x, y = (s[a - 1] + s[a])/2 if a else 0, (s[i - 1] + s[i])/2 if i < len(s) else s[-1]
            if y - x > .3: out.append((0 if not up[a] else 1 if z[a:i].max() > 1 else 2, substring(line, x, y)))
            a = i
    return out


def rule(l, t, f, d=None):                                      # value of a property at this share of the line
    r = d
    for q in l or []:
        b = q.get("between")
        if not b or (b[0] or 0) <= t <= (b[1] if b[1] is not None else 1): r = f(q, r)
    return r


def surface(v, cls, path):
    if v == "paving_stones": return "p" if path or cls in ("service", "living_street") else "s"          # carriageways: Leipzig's granite setts
    if v in ("gravel", "unpaved", "dirt"): return "g"
    if v in ("paved", "metal"): return "a"
    if path: return "g" if cls in ("path", "track", "bridleway") else "p"
    return "c" if cls == "service" else "a"


# ---- step 1: every line of the city, measured
def load(D, pub):
    S = pickle.load(open(f"{D}/segf.pkl", "rb")); J_ = json.load(open(f"{pub}/bridges.json")); R = Raised(J_["items"]); GONE = gone_(J_); nodes, roads, paths = Counter(), [], []
    for s in S:
        if s["subtype"] != "road" or s["geometry"].geom_type != "LineString": continue
        c, k = s["class"], CLS.get(s["class"])
        if not k and c not in PATHW: continue
        g = toK(s["geometry"]); xy = np.array(g.coords)
        if k and c != "service":
            for q in s["connectors"] or []: nodes[q["connector_id"]] += 1 if q["at"] in (0, 1) else 2
        cuts = {0., 1.}
        for q in (s["road_flags"] or []) + (s["road_surface"] or []) + (s["access_restrictions"] or []) + (s["width_rules"] or []):
            if q.get("between"): cuts |= {round(v, 6) for v in q["between"] if v is not None}
        cuts = sorted(cuts)
        for a, b in zip(cuts, cuts[1:]):
            t = (a + b)/2; fl = rule(s["road_flags"], t, lambda q, r: r | set(q["values"]), set())
            if fl & ({"is_tunnel", "is_indoor", "is_abandoned"} if k else {"is_tunnel", "is_indoor", "is_abandoned", "is_under_construction"}) or b - a < 1e-5: continue
            l = g if len(cuts) == 2 else substring(g, a, b, normalized=True)
            if l.length < .3: continue
            w = rule(s["width_rules"], t, lambda q, r: q["value"]); sf = surface(rule(s["road_surface"], t, lambda q, r: q["value"]), c, not k)
            if k:
                back = any(q["access_type"] == "denied" and (q.get("when") or {}).get("heading") == "backward" and not (q["when"].get("mode") or q["when"].get("using")) for q in s["access_restrictions"] or [] if not q.get("between") or q["between"][0] <= t <= q["between"][1])
                roads.append((l, k, sf, back, w, (s["names"] or {}).get("primary"), s["subclass"] or "", c))
            elif not missing(l, GONE): paths.append((l, c, sf, w, s["subclass"] or ""))
    # one street, one line: joined where nothing branches off
    G = defaultdict(list); [G[r[1:]].append(r[0]) for r in roads]; chains = []
    for p, l in G.items():
        for m in lines(linemerge(l, directed=p[2])) if len(l) > 1 else l: chains += [(q, up, *p) for up, q in split(m, "road", R)]
    P2 = [(q, up, *p[1:]) for p in paths for up, q in split(p[0], "path", R)]
    P2 = [p for p in P2 if not (p[2] == "steps" and R.shaft.intersects(p[0].interpolate(.5, normalized=True)))]          # those stairs are models: public/stations3d.js
    T = []
    for f in json.load(open(f"{pub}/tracks.json"))["features"]:
        if f["properties"].get("tunnel"): continue
        k = "rail" if f["properties"].get("kind") == "rail" else "tram"; c = f["geometry"]["coordinates"]
        for l in c if f["geometry"]["type"] == "MultiLineString" else [c]: T += [(q, up, k) for up, q in split(LineString(np.array(l)[:, :2]*[KX, KY]), k, R)] if len(l) > 1 else []
    # on a bridge the street brings its pavements: no second one beside or across it
    HI = [c[0].buffer(OMT[c[2]]/2 + 5) for c in chains if c[1]]; HT = STRtree(HI)
    P2 = [p for p in P2 if not (p[1] and (p[5] == "crosswalk" or p[2] in ("footway", "cycleway") and U([HI[i] for i in HT.query(p[0])]).intersection(p[0]).length > .6*p[0].length and not (p[5] == "" and p[0].length > 60)))]
    # a lane for trams and buses only is no road: it becomes the bed of its tracks
    TT = STRtree([t[0] for t in T]); onT = lambda l: np.mean([len(TT.query(l.interpolate(v, normalized=True), predicate="dwithin", distance=2.2)) > 0 for v in np.linspace(.04, .96, 24)])
    chains = [c for c in chains if c[2] != "service" or c[7] or c[1] or c[0].length < 20 or onT(c[0]) < .7]
    # the same for the part of a longer bus lane that runs along tram tracks: only the rest stays a road
    def along_tram(l, u):
        p, a, b = l.interpolate(u), l.interpolate(max(0, u - 2)), l.interpolate(min(l.length, u + 2)); n = max(a.distance(b), 1e-6)
        for j in TT.query(p, predicate="dwithin", distance=2.2):
            if T[j][2] != "tram": continue
            t = T[j][0]; v = t.project(p); e, f = t.interpolate(max(0, v - 2)), t.interpolate(v + 2)
            if abs((b.x - a.x)*(f.x - e.x) + (b.y - a.y)*(f.y - e.y)) > .9*n*max(e.distance(f), 1e-6): return True
        return False
    out = []
    for c in chains:
        if c[2] != "service" or c[7] or c[1] or c[0].length < 10: out.append(c); continue
        l = c[0]; n = max(4, round(l.length/2)); on = [along_tram(l, (i + .5)*l.length/n) for i in range(n)]
        if sum(on)*l.length/n < 10: out.append(c); continue
        i = 0
        while i < n:
            j = i
            while j < n and on[j] == on[i]: j += 1
            mid = np.mean([len(TT.query(l.interpolate((q + .5)*l.length/n), predicate="dwithin", distance=4.5)) > 0 for q in range(i, j)])          # between the tracks: no road of its own either
            if not on[i] and (j - i)*l.length/n > 8 and mid < .6: out.append((shapely.ops.substring(l, i*l.length/n, j*l.length/n), *c[1:]))
            i = j
    print("bus lanes on tram tracks:", len(chains) - len(out), "fewer"); chains = out
    side = lambda c: c[1] == 1 and c[4] and c[5] and all(len(TT.query(q, predicate="dwithin", distance=c[5]/2 + 3)) and not len(TT.query(q, predicate="dwithin", distance=c[5]/2)) for q in (c[0].interpolate(v, normalized=True) for v in (.25, .5, .75)))
    chains = [(*c[:8], "beside tram") if side(c) else c for c in chains]; print("carriageways beside the tracks of a bridge:", sum(c[8] == "beside tram" for c in chains))
    at = {}
    for s in S:
        for q in s["connectors"] or []:
            if nodes.get(q["connector_id"], 0) > 2 and q["connector_id"] not in at and s["geometry"].geom_type == "LineString": at[q["connector_id"]] = toK(s["geometry"]).interpolate(q["at"], normalized=True)
    return chains, P2, T, list(at.values()), R


def init(D): global HS; HS = Heights(D)
def measure(c):                                                  # -> stations, points, normals, half width left and right
    l, up, k, sf, one, w, *_ = c; xy = np.array(l.coords); d = OMT[k]/2; s, P, N = along(xy, 5.0); f = lambda v: np.full(len(s), v)
    if up == 1: d = min(d, w/2) if c[8] == "beside tram" else d; return s, P, N, f(d), f(d), 0          # (its own width, so that the asphalt ends before the tracks)
    if w: d = min(max(w, 2.2), 24)/2
    elif k == "service": d = {"driveway": 1.6, "parking_aisle": 2.7, "alley": 1.6}.get(c[7], 2.1)
    elif one: d = {"motorway": 5.7, "trunk": 4.5, "primary": 4, "secondary": 3.6, "tertiary": 3.1}.get(k, 2.4)
    else: d = {"minor": 3.0, "tertiary": 3.6, "secondary": 4.2}.get(k, d)
    if k not in RANGE or l.length < 12 or c[8] == "living_street" and l.length < 40: return s, P, N, f(d), f(d), 0
    t, L, R_ = kerbs(xy, k, HS); L, R_ = even(L), even(R_); n = (L is not None) + (R_ is not None)
    if n == 0: return s, P, N, f(d), f(d), 0
    if n == 1: o = L if L is not None else R_; q = np.clip(2*d - o, d*.8, d*1.2); L, R_ = (L, q) if L is not None else (q, R_)
    return s, P, N, np.interp(s, t, L), np.interp(s, t, R_), n


def match(C, M):                                                # widths run on smoothly from one line to the next, and to the fixed width of a bridge
    ends = defaultdict(list)
    for i, c in enumerate(C):
        if c[2] == "service": continue
        for e in (0, -1): ends[tuple(np.round(M[i][1][e], 1))].append((i, e))
    for v in ends.values():
        if len(v) != 2 or v[0][0] == v[1][0]: continue
        (i, e), (j, f) = v; same = e != f; a, b = [M[i][3][e], M[i][4][e]], [M[j][3][f], M[j][4][f]]
        if not same: b = b[::-1]
        up = C[i][1] == 1, C[j][1] == 1; m = b if up[1] and not up[0] else a if up[0] and not up[1] else [(a[0] + b[0])/2, (a[1] + b[1])/2]
        for q, g, val in ((i, e, m), (j, f, m if same else m[::-1])):
            if C[q][1] == 1: continue
            s = M[q][0]; u = np.clip(1 - abs(s - s[g])/18, 0, 1)
            for x in (3, 4): M[q][x][:] = M[q][x] + (val[x - 3] - M[q][x][g])*u


def ribbon(P, N, L, R, ends=()):                                # the area of a street; ends: where another street goes on, the corner is filled
    a, b = P + N*L[:, None], P - N*R[:, None]
    q = shapely.convex_hull(shapely.multipoints(np.stack([a[:-1], a[1:], b[1:], b[:-1]], 1))); turn = np.r_[False, abs(N[:-1, 0]*N[1:, 1] - N[:-1, 1]*N[1:, 0]) > .12]; turn[list(ends)] = True
    return list(q) + list(shapely.buffer(shapely.points(P[turn]), np.minimum(L, R)[turn]*.98, quad_segs=4))


# ---- step 2: the squares
def photo(d, x0, y0, n, chan):                                   # a photo as a grid of 1 m in the page's metres
    X, Y = np.meshgrid(x0 + np.arange(n) + .5, y0 + np.arange(n) + .5); E = utm(np.c_[X.ravel(), Y.ravel()]); out = np.zeros((n*n, chan), "f4"); tx, ty = (E//2000).astype(int).T*2
    for a, b in set(zip(tx.tolist(), ty.tolist())):
        f = f"{d}/{a}_{b}.jpg"; m = (tx == a) & (ty == b)
        if not os.path.exists(f): continue
        im = np.asarray(Image.open(f).convert("RGB")); s = im.shape[0]/2000; out[m] = im[np.clip(((b*1000 + 2000 - E[m, 1])*s).astype(int), 0, im.shape[0] - 1), np.clip(((E[m, 0] - a*1000)*s).astype(int), 0, im.shape[1] - 1), :chan]
    return out.reshape(n, n, chan)


def flat(g, x0, y0, tol=.08):                                   # rings as whole numbers, each point as the step from the last one
    o = []
    for p in polys(g):
        p = shapely.affinity.translate(p.simplify(tol), -x0, -y0)
        for q in polys(shapely.set_precision(p, 1/Q)):                                      # on the grid of the file, and still without crossing itself
            rs = []
            for r in [q.exterior, *q.interiors]:
                a = np.round(np.array(r.coords)[:-1]*Q).astype(int)
                if len(a) < 3 or abs(np.dot(a[:, 0], np.roll(a[:, 1], 1)) - np.dot(a[:, 1], np.roll(a[:, 0], 1))) < 2*.12*Q*Q:
                    if not rs: break
                    continue
                rs.append(np.r_[a[:1], np.diff(a, axis=0)].ravel().tolist())
            if rs: o.append(rs)
    return o
def ints(l, x0, y0): a = np.round((np.array(l.coords if hasattr(l, "coords") else l) - [x0, y0])*Q).astype(int); a = a[np.r_[True, (np.diff(a, axis=0) != 0).any(1)]]; return np.r_[a[:1], np.diff(a, axis=0)].ravel().tolist()


# ---- streets on bridges, ramps and in cuttings: again one merged ground plan, but every corner with its own height
SW = {"primary": 2.8, "secondary": 2.6, "tertiary": 2.4, "minor": 2.1}      # pavement on bridges, as in build_structures.py
SAME = 1.2                                                       # two streets less than this apart in height belong to one surface
class Piece:
    def __init__(p, kind, rank, sf, mark, s, P, N, L, R, z, walk):
        p.kind, p.rank, p.sf, p.mark, p.s, p.P, p.N, p.L, p.R, p.z, p.walk = kind, rank, sf, mark, s, P, N, L, R, z, walk; p.line = LineString(P); p.wide = float((L + R).max()/2) + max(walk)
    def at(p, V):                                                # metres along, metres to the left, height
        g = shapely.points(V); u = shapely.line_locate_point(p.line, g); d = shapely.distance(p.line, g); i = np.clip(np.searchsorted(p.s, u), 1, len(p.s) - 1); n = p.N[i - 1] + p.N[i]
        q = np.c_[np.interp(u, p.s, p.P[:, 0]), np.interp(u, p.s, p.P[:, 1])]; return u, d*np.where(((V - q)*n).sum(1) < 0, -1, 1), np.interp(u, p.s, p.z)
def quads(p, l, r):                                              # areas between two lines beside a street, one for each step; l, r: metres to the left
    a, b = p.P + p.N*l[:, None], p.P + p.N*r[:, None]; return shapely.convex_hull(shapely.multipoints(np.stack([a[:-1], a[1:], b[1:], b[:-1]], 1)))
def calm(v, n):                                                  # no stretch shorter than n stations
    v = v.copy(); a = 0
    for i in range(1, len(v) + 1):
        if i == len(v) or v[i] != v[a]:
            if i - a < n and a > 0: v[a:i] = v[a - 1]
            a = i
    return v


def raised(D, b0, SP, GR, CW, BED):                              # -> [(middle, surface, marking 0 none 1 two-way 2 one-way 3 pavement 4 path, half width, length, rings of [x, y, z, along, across])], sides with pavement
    C, M, R = D["C"], D["M"], D["R"]; B = b0.buffer(60); L = []; sides = {}; decks = lambda V: np.array([len(R.deck.query(p, predicate="within")) > 0 for p in shapely.points(V)])
    trams = [D["T"][i][0] for i in D["Tt"].query(B) if D["T"][i][1] and D["T"][i][2] == "tram"]; TB = STRtree([t.buffer(2.2) for t in trams]); rl = [D["T"][i][0] for i in D["Tt"].query(B) if D["T"][i][2] == "rail"]; RB = STRtree([t.buffer(2.1, cap_style="flat") for t in rl])
    def zrail(t): S_, P_, N_ = along(np.array(t.coords), 5.0); z_ = R.z(P_, N_, "rail"); return lambda V: np.interp(shapely.line_locate_point(t, shapely.points(V)), S_, z_)
    rz = [zrail(t) for t in rl]; shapely.prepare(SP); shapely.prepare(GR)
    for i in D["Ct"].query(B):
        c = C[i]
        if not c[1]: continue
        s, P, N, l, r, _ = M[i]; z = R.z(P, N, "road"); sw = SW.get(c[2], 0); w = []
        for sg, h in ((1, l), (-1, r)):
            if c[4] and sg > 0: w.append(np.zeros(len(P))); continue      # a carriageway in one direction has its pavement on the right only: none between the two halves
            V = P + sg*N*(h + sw/2)[:, None]; w.append(calm(decks(P) | (shapely.contains_xy(SP, *V.T) & ~shapely.contains_xy(GR, *V.T)), 4)*sw if sw else np.zeros(len(P)))
        sides[i] = [int((x > 0).mean() > .5) for x in w]; tr = np.mean([len(TB.query(p, predicate="within")) > 0 for p in shapely.points(P)]) > .5 if trams else False
        p = Piece("r", RANK[c[2]], c[3], 2 if c[4] or tr or c[2] == "service" else 1, s, P, N, l, r, z, (sw, sw)); p.w = w; p.open = D["open"][i]; L.append(p)
    for i in D["Pt"].query(B):
        l, up, c, sf, w, sub = D["P"][i]
        if not up or l.length < .5: continue
        s, P, N = along(np.array(l.coords), 5.0); h = np.full(len(s), min(max(w or PATHW[c], .9), 9)/2); p = Piece("p", 9, sf, 4, s, P, N, h, h, R.z(P, N, "path"), (0, 0)); p.w = [np.zeros(len(s))]*2; p.open = (0, -1); L.append(p)
    if not L: return [], sides
    ax = STRtree([p.line for p in L])
    for k, p in enumerate(L):                                    # fewer steps where a street runs alone and evenly
        busy = np.zeros(len(p.s), bool)
        for j in ax.query(p.line.buffer(p.wide), predicate="dwithin", distance=11):
            if j != k: _, d, z = L[j].at(p.P); busy |= (abs(d) < p.wide + L[j].wide + 6) & (abs(z - p.z) < SAME + .4)
        F = np.c_[p.P + p.N*p.L[:, None], p.P - p.N*p.R[:, None], p.z*1.5, p.w[0], p.w[1]]; keep = [0]; i = 0
        while i < len(p.s) - 1:
            j = i + 1
            while j + 1 < len(p.s) and not busy[j] and p.s[j + 1] - p.s[i] < 32:
                t = ((p.s[i:j + 2] - p.s[i])/(p.s[j + 1] - p.s[i]))[:, None]
                if abs(F[i:j + 2] - (F[i] + (F[j + 1] - F[i])*t)).max() > .05: break
                j += 1
            keep.append(j); i = j
        p.full = p.line; p.k = np.array(keep)
        for a in ("s", "P", "N", "L", "R", "z"): setattr(p, a, getattr(p, a)[p.k])
        p.w = [w[p.k] for w in p.w]; p.line = LineString(p.P); p.s = np.r_[0, np.cumsum(np.hypot(*np.diff(p.P, axis=0).T))]
    # cells: (piece, area); a street of higher rank keeps its area, the others end at its edge
    road, wk = [], []
    for k, p in enumerate(L):
        road += [(k, g, 0) for g in quads(p, p.L, -p.R)]
        road += [(k, Point(p.P[e]).buffer(float(min(p.L[e], p.R[e]))*.98, quad_segs=5), 1) for e in p.open]
        for sg, h, w in ((1, p.L, p.w[0]), (-1, p.R, p.w[1])):
            if w.max() > 0: wk += [(k, g, 2) for g, a, b in zip(quads(p, sg*(h - .05), sg*(h + w)), w, w[1:]) if a > 0 and b > 0]
    rt = STRtree([c[1] for c in road]); order = lambda k, t: (L[k].rank, t, k)
    def near(k, g, j, h):                                        # do both lie at the same height where they meet?
        q = g.intersection(h).centroid
        if q.is_empty: return False
        V = np.array([[q.x, q.y]]); return abs(L[k].at(V)[2][0] - L[j].at(V)[2][0]) < SAME
    X = U([c[1] for c in road if L[c[0]].kind == "r"]); fills = []
    for g in polys(closed(X, 3).difference(X)):                 # corners where streets meet are round
        q = [j for j in ax.query(g, predicate="dwithin", distance=9) if L[j].kind == "r" and L[j].line.distance(g) < L[j].wide + .5]
        if .05 < g.area < 30 and len(q) > 1:
            z = [L[j].at(np.array(g.centroid.coords))[2][0] for j in q]
            if np.ptp(z) < .8: fills.append((min(q, key=lambda j: L[j].line.distance(g)), g.buffer(.03), 1))
    # where streets meet on a bridge the whole crossing is one asphalt area, without the gaps and edge lines of the single carriageways
    ends = Counter((round(a, 1), round(b, 1)) for p in L if p.kind == "r" for a, b in (p.P[0], p.P[-1])); near_j = [Point(k) for k, n in ends.items() if n > 2]; JX = STRtree([q.buffer(17) for q in near_j]); JF = U([q.buffer(26) for q in near_j])
    if near_j:
        for g in polys(area(closed(X, 7).difference(X).intersection(JF)).difference(U([f[1] for f in fills]))):
            q = [j for j in ax.query(g, predicate="dwithin", distance=12) if L[j].kind == "r"]
            if g.area < .05 or len(q) < 2: continue
            z = [L[j].at(np.array(g.centroid.coords))[2][0] for j in q]
            if np.ptp(z) < 1: fills.append((min(q, key=lambda j: L[j].line.distance(g)), g.buffer(.03), 1))
    FL = STRtree([f[1] for f in fills]); out = []; done = []
    for n, (k, g, t) in enumerate(road + fills + wk):
        p = L[k]; own = n < len(road)
        cand = [road[j] for j in rt.query(g, predicate="intersects") if not (own and j == n)]; sub_ = []
        for j, h, t2 in cand:
            if own and not order(j, t2) < order(k, t): continue
            if own and j == k and t == 0: continue
            if t == 2 and p.kind == "r" and L[j].kind == "p" : continue                    # the pavement goes on past a path
            if j == k or near(k, g, j, h): sub_.append(h)
        if t == 2 or p.kind == "p" and own: sub_ += [fills[j][1] for j in FL.query(g, predicate="intersects") if fills[j][0] == k or near(k, g, *fills[j][:2])]
        a = g.difference(U(sub_)) if sub_ else g
        if not a.intersects(b0) or a.is_empty: continue
        done.append((k, a, t, p.kind))
    if near_j:                                                   # the crossing itself: one area, in squares that share their corners, so that no seam can show
        jz = U([q.buffer(17) for q in near_j]); shapely.prepare(jz); g8 = defaultdict(list); keep_ = []
        for d in done:
            k, a, t, kind = d
            if kind != "r" or t == 2 or L[k].sf != "a" or not (t == 1 or a.intersects(jz)): keep_.append(d); continue
            zc = L[k].at(np.array(a.centroid.coords))[2][0]; i_ = a.intersection(jz) if t != 1 else a; r_ = a.difference(jz) if t != 1 else Polygon()
            if r_.area > .05: keep_.append((k, r_, t, kind))
            g8[next((q for q in g8 if abs(q[0] - zc) < SAME and any(b[1].distance(i_) < 1 for b in g8[q])), (zc, len(g8)))].append((k, i_))
        for l_ in g8.values():
            m_ = area(U([a for _, a in l_]).buffer(.04, join_style="mitre")); ct_ = STRtree([a for _, a in l_])
            for p_ in polys(m_):
                x0_, y0_, x1_, y1_ = p_.bounds
                for cx in range(int(x0_//9), int(x1_//9) + 1):
                    for cy in range(int(y0_//9), int(y1_//9) + 1):
                        for w_ in polys(p_.intersection(box(cx*9, cy*9, cx*9 + 9, cy*9 + 9))): keep_.append((l_[int(ct_.nearest(w_.centroid))][0], w_, 1, "r"))
        done = keep_
    # between two carriageways there is no pavement
    MED = area(closed(X, 5).difference(X))
    done = [(k, a.difference(MED) if t == 2 else a, t, kind) for k, a, t, kind in done]; done = [d for d in done if not d[1].is_empty]
    W = [d for d in done if d[2] == 2]; wt = STRtree([w[1] for w in W]); seen = {}
    for m, (k, a, t, kind) in enumerate(done):
        p = L[k]
        if t == 2 or kind == "p":                                # pavements: one keeps the shared part; tracks and street-level roads stay free
            idx = next((i for i, w in enumerate(W) if w[1] is a), -1) if t == 2 and len(W) < 1 else -1
            sub_ = [W[j][1] for j in wt.query(a, predicate="intersects") if W[j][1] is not a and (kind == "p" or id(W[j][1]) in seen) and W[j][0] != k and near(k, a, W[j][0], W[j][1])]
            low = abs(p.at(np.array(a.centroid.coords))[2][0]) < .5
            if low: sub_ += [CW, BED]
            sub_ += [h for h in (TB.geometries[j] for j in TB.query(a, predicate="intersects"))] if t == 2 else []
            if t == 2: sub_ += [RB.geometries[j] for j in RB.query(a, predicate="intersects") if abs(rz[j](np.array(a.centroid.coords))[0] - p.at(np.array(a.centroid.coords))[2][0]) < 2.5]
            if kind == "p" and t == 1: sub_ += [RB.geometries[j] for j in RB.query(a, predicate="intersects") if abs(rz[j](np.array(a.centroid.coords))[0] - p.at(np.array(a.centroid.coords))[2][0]) < 2.5]          # a path may cross a track, its round end may not reach onto one
            seen[id(a)] = 1; a = a.difference(U(sub_)) if sub_ else a
            if t == 2 and not a.is_empty: a = R.carried(a, lambda V: p.at(V)[2])          # nothing hangs beside a bridge
        for g in polys(a):
            if g.area < .25 or g.buffer(-.12).is_empty: continue
            c = g.centroid
            if not (b0.bounds[0] <= c.x < b0.bounds[2] and b0.bounds[1] <= c.y < b0.bounds[3]): continue
            out.append((k, g.simplify(.03) if t != 1 else g, 3 if t == 2 else 4 if kind == "p" else 0 if t == 1 or len(JX.query(c, predicate="within")) else p.mark))
    # what stays bare between the asphalt: slits close up, islands and strips in the middle get paving or grass
    RD = [d for d in done if d[3] == "r" and d[2] != 2]; rs = U([d[1] for d in RD]).buffer(.03, join_style="mitre")
    if not rs.is_empty:
        flat_ = CW.intersection(rs.buffer(12)); AS = area(U([rs, flat_])); WK = U([d[1] for d in done if d[2] == 2 or d[3] == "p"]); TR = U([*TB.geometries, *[t.buffer(2.6, cap_style="flat") for t in rl], BED.intersection(rs.buffer(12)), WK])
        rt_ = STRtree([d[1] for d in RD]); isl = [Polygon(r) for p in polys(AS) for r in p.interiors if Polygon(r).area < 260]; shapely.prepare(rs)
        bare = area(U([closed(AS, 4.5), closed(area(U([AS, WK])), .8), *isl])).difference(U([AS, TR])); parts = []
        for g in polys(bare):                                    # long strips in squares: a street rises along them
            x0_, y0_, x1_, y1_ = g.bounds; slit = g.buffer(-.65).is_empty
            parts += [(w, slit) for cx in range(int(x0_//12), int(x1_//12) + 1) for cy in range(int(y0_//12), int(y1_//12) + 1) for w in polys(g.intersection(box(cx*12, cy*12, cx*12 + 12, cy*12 + 12)))]
        for g, slit in parts:
            if g.area < .04 or not g.intersects(rs.buffer(.1)): continue
            c = g.representative_point(); q = sorted({RD[j][0] for j in rt_.query(g, predicate="dwithin", distance=1.5)}, key=lambda j: L[j].line.distance(c))
            q = [j for j in q if L[j].line.distance(c) < L[j].wide + 7] or q[:1]
            if not q or not (b0.bounds[0] <= c.x < b0.bounds[2] and b0.bounds[1] <= c.y < b0.bounds[3]): continue
            z = [L[j].at(np.array(c.coords))[2][0] for j in q]
            if np.ptp(z) > 1: continue
            k = q[0]
            if not slit: g = R.carried(g, lambda V: L[k].at(V)[2], 1.3)          # between two bridges there is nothing
            for w in polys(g):
                if slit: out.append((k, w.buffer(.04, join_style="mitre").difference(TR), 0)); continue
                if w.area < 1: continue
                out.append((k, w.buffer(.04, join_style="mitre"), 5 if w.intersection(GR).area > .5*w.area else 3))
        out = [(k, w, mk) for k, g, mk in out for w in polys(g)]
    # heights: all streets of one surface have a say, the nearest the most
    rings = [[np.array(r.coords)[:-1] for r in (g.exterior, *g.interiors)] for _, g, _ in out]
    if not out: return [], sides
    V = np.concatenate([r for q in rings for r in q]); own = np.concatenate([np.full(sum(len(r) for r in q), k) for q, (k, _, _) in zip(rings, out)]); u, o, ref = np.zeros((3, len(V)))
    for k in np.unique(own): m = own == k; u[m], o[m], ref[m] = L[k].at(V[m])
    ax = STRtree([p.line for p in L]); i, j = ax.query(shapely.points(V), predicate="dwithin", distance=13); sw_, sz = np.zeros(len(V)), np.zeros(len(V))
    for k in np.unique(j):
        m = i[j == k]; _, d, z = L[k].at(V[m]); w = np.maximum(0, 1 - abs(d)/(L[k].wide + 1.5))**3 * (abs(z - ref[m]) < SAME); sw_[m] += w; sz[m] += w*z
    z = np.where(sw_ > 1e-9, sz/np.maximum(sw_, 1e-9), ref); res = []; n = 0
    for q, (k, g, mk) in zip(rings, out):
        p = L[k]; rr = []
        for r_ in q: e = n + len(r_); rr.append(np.c_[r_, z[n:e], u[n:e], o[n:e]]); n = e
        res.append((g.centroid, "w" if mk == 3 else "t" if mk == 5 else p.sf, 4 if mk == 5 else mk, float(np.median(p.L + p.R))/2, p.line.length, rr))
    return res, sides


def tile(q):
    try: return square(q)
    except Exception as e: print("failed", q, repr(e)[:300], flush=True); return q, None


def square(q):
    D = DATA; tx, ty = q; x0, y0 = tx*TL, ty*TL; b0 = box(x0, y0, x0 + TL, y0 + TL); B = b0.buffer(45, join_style="mitre"); near = lambda t, b=B: t.query(b)
    C, M = D["C"], D["M"]; ci = [i for i in near(D["Ct"]) if not C[i][1]]; pi = [i for i in near(D["Pt"]) if not D["P"][i][1]]; ti = [i for i in near(D["Tt"]) if not D["T"][i][1]]; oi = lambda t: [t.geometries[i] for i in near(t)]
    ups = [i for i in near(D["Ct"]) if C[i][1]]
    if not (ci or pi or ti or ups): return q, None
    SP = U([g.intersection(B) for g in oi(D["alk"])]); hole = D["R"].hole(B); bl = oi(D["bld"]); BU = U([g for g in bl if g.area > 30])
    n = TL + 90; ir = photo(D["dir"] + "/cir", x0 - 45, y0 - 45, n, 3); v = nd.gaussian_filter((ir[..., 0] - ir[..., 1])/(ir[..., 0] + ir[..., 1] + 20), 1.3); v[ir.sum(2) == 0] = -1
    gx = np.arange(n) + .5; F = contourpy.contour_generator(gx + x0 - 45, gx + y0 - 45, np.pad(v[1:-1, 1:-1], 1, constant_values=-1), fill_type="OuterOffset").filled(.03, 9)
    GR = U([shapely.make_valid(Polygon(p[o[0]:o[1]], [p[a:b] for a, b in zip(o[1:-1], o[2:])])) for p, o in zip(*F) if len(p) > 3]); GR = U([p for p in polys(GR.buffer(-.4).buffer(.4).simplify(.25)) if p.area > 9])
    # --- carriageways: the larger street decides the surface where two meet
    by = defaultdict(list)
    for i in ci: by[RANK[C[i][2]], C[i][3], C[i][7] == "driveway"] += ribbon(*M[i][1:5], D["open"][i])
    rib = {k: U(l) for k, l in by.items()}; main = U([g for k, g in rib.items() if k[0] < 6]); J = [p for p in oi(D["J"])]; JZ = U([p.buffer(15) for p in J])
    lots, sq = defaultdict(list), defaultdict(list)
    for i in near(D["area"]):
        g, kind, sf = D["areas"][i]; (lots if kind == "lot" else sq)[sf].append(g.intersection(B))
    SQ = U([x for l in sq.values() for x in l] + [g.intersection(B) for g in oi(D["sqr"])])
    add = []
    for r, lim in ((5, 70), (2.2, 14)):                         # round kerbs at the corners, small splinters between lanes closed
        x = main if r == 5 else U([main, *[g for k, g in rib.items() if k[0] == 6 and not k[2]]]); add += [p for p in polys(closed(x, r).difference(x)) if p.area < lim and (p.intersects(JZ) or r < 5)]
    add = U(add).difference(BU.buffer(.3)); mats, used = {}, Polygon()
    for k in sorted(rib):
        g = rib[k].difference(used)
        if k[0] == 6: g = g.difference(SP) if k[2] else g.difference(U([BU, SQ]) if k[1] == "p" else BU)                    # across the pavement a driveway is pavement
        mats.setdefault(k[1], []).append(g); used = used.union(rib[k] if k[0] < 6 else g)
    asph = U(mats.get("a", [])); rest = add.difference(used); near_a = [p for p in polys(rest) if p.distance(asph) < .3]; oth = [p for p in polys(rest) if p.distance(asph) >= .3]
    mats.setdefault("a", []).extend(near_a); mats.setdefault("s" if "s" in mats else "a", []).extend(oth)
    CW = area(U([used, rest]))
    # --- parking places and squares
    LOT = U([x for l in lots.values() for x in l]).difference(U([CW, BU]))
    # --- tracks
    beds = defaultdict(list); sleepers = []
    rail = [D["T"][i][0] for i in ti if D["T"][i][2] == "rail"]; tram = [D["T"][i][0] for i in ti if D["T"][i][2] == "tram"]
    if rail: beds["b"].append(closed(U([l.buffer(2.35, cap_style="flat") for l in rail]), 1.6)); sleepers += rail
    if tram:
        rgb = nd.gaussian_filter(photo(D["dir"] + "/rgb", x0 - 45, y0 - 45, n, 3), (1.2, 1.2, 0)); shapely.prepare(CW)
        for l in tram:
            s, P, N = along(np.array(l.coords), 3.0); own = ~shapely.contains_xy(CW.buffer(-.4), P[:, 0], P[:, 1])
            if not own.any(): continue
            ix, iy = np.clip((P - [x0 - 45, y0 - 45]).astype(int), 0, n - 1).T; g = nd.uniform_filter1d((v[iy, ix] > .035).astype(float), 9, mode="nearest"); c = rgb[iy, ix]; br = nd.uniform_filter1d((c[:, 0] - c[:, 2]), 11, mode="nearest")
            kd = np.where(g > .5, 2, np.where(br > D["brown"], 1, 0)); kd = nd.median_filter(kd, 7, mode="nearest"); a = 0
            for i in range(1, len(s) + 1):
                if i == len(s) or kd[i] != kd[a]:
                    m = substring(l, s[a - 1] if a else 0, s[i - 1]) if i < len(s) or a else l
                    if m.length > .1: beds["wbt"[kd[a]] if kd[a] < 2 else "t"].append(m.buffer(1.75, cap_style="flat")); sleepers += [m] if kd[a] == 1 else []
                    a = i
    bed = {k: closed(U(l), 1.3).difference(CW) for k, l in beds.items()}
    if "t" in bed: bed["t"] = bed["t"].difference(U([bed.get("w"), bed.get("b")]))
    BED = U(list(bed.values()))
    # --- paths; inside the street space they are pavement
    pw, inside, zoneA = defaultdict(list), [], []
    for i in pi:
        l, up, c, sf, w, sub = D["P"][i]; g = l.buffer(min(max(w or PATHW[c], .9), 9)/2, cap_style="round", quad_segs=3)
        if sub == "crosswalk": inside.append(g); continue
        if c == "pedestrian" and sf == "a": zoneA.append(g); pw["a"].append(g); continue      # a street closed to cars keeps its asphalt
        if sf != "g" or sub == "sidewalk": inside.append(g.intersection(SP)); g = g.difference(SP)
        pw[sf].append(g)
    # --- pavements: the paved rest of the official street area, in the built-up city only
    town = U([shapely.buffer(shapely.simplify(shapely.minimum_rotated_rectangle(g), 1), 32, quad_segs=2) for g in bl if g.area > 40])
    high = U([q for i in ups for q in ribbon(*M[i][1:3], M[i][3] + 2.6, M[i][4] + 2.6)]).difference(CW)      # bridges and ramps bring their own pavement
    W = SP.intersection(town).difference(U([GR, CW, hole, high])); solid = U(inside + sq.pop("p", [])).difference(high)
    mid = closed(U([CW, BED]), 4).difference(U([CW, BED, hole, high, BU])).intersection(SP).difference(U([g for g in polys(GR) if g.area > 60]))      # the strips between lanes and tracks
    W = U([opened(W, .45), solid, opened(mid, .2)]); hug = CW.buffer(16); W = U([p for p in polys(W) if p.area > 6 and (p.intersects(hug) or p.intersects(solid))])
    W = closed(W, .5).difference(U([*zoneA, *[l.buffer(1.5, cap_style="flat") for l in tram], *[l.buffer(2.1, cap_style="flat") for l in rail]])); W = U([Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > 35]) for p in polys(W)]).difference(BU)
    keep = b0; sub = lambda g, *x: g.difference(U([hole, *x])).intersection(keep)
    CWo = CW.buffer(-.35); lay = []                               # an area runs a little under the one painted after it: no gap can open
    pth = {k: closed(U(l), .4) for k, l in pw.items()}; bedp = U([g for g in [*pth.values(), W]]).buffer(-.05)
    for k, l in sorted(sq.items()): lay.append((k, sub(U(l), CWo, BU)))
    for k in "gacp":
        if k in pth: lay.append((k, sub(pth[k], CWo)))
    lay.append(("w", sub(W, CWo)))
    for k, l in sorted(lots.items()): lay.append((k, sub(U(l), CWo, BU)))
    for k in "tbw":
        if k in bed: lay.append(("wbt"["wbt".index(k)] if k != "w" else "c", sub(bed[k].buffer(.3), CWo) if k != "t" else sub(bed[k], CWo, bedp)))
    car = [(k, sub(U(mats[k]))) for k in "gcpsa" if k in mats]
    # --- kerbs, sleepers, markings
    edge = CW.boundary.intersection(U([W, LOT]).buffer(.3)).intersection(keep); edge = edge.difference(BED.buffer(.4)); kerb = [l for l in lines(linemerge(lines(edge)) if len(lines(edge)) > 1 else edge) if l.length > 1.5]
    marks = marking(D, ci, B, CW, J, tram, hole)
    HI, walks = raised(D, b0, SP, GR, CW, BED)
    # --- write
    out = {"o": [x0, y0], "c": {}}
    for cx in range(4):
        for cy in range(4):
            X, Y = x0 + cx*CH, y0 + cy*CH; r = (X, Y, X + CH, Y + CH); e = {}
            for nm, L in (("p", lay), ("r", car)):
                e[nm] = [[k, f] for k, g in L for f in [flat(shapely.clip_by_rect(g, *r), X, Y)] if f]
            inb = lambda g: lines(shapely.clip_by_rect(g, *r))
            e["k"] = [ints(l.simplify(.06), X, Y) for g in kerb for l in inb(g) if l.length > .4]; e["s"] = [ints(l.simplify(.04), X, Y) for g in sleepers for l in inb(g) if l.length > .5]
            e["m"] = [[t, ints(l.simplify(.05), X, Y)] for t, g in marks for l in inb(g) if l.length > .4]
            e["c"] = [[round((x - X)*Q), round((y - Y)*Q), round(a*100)] for x, y, a in D["slots"].get((X//CH, Y//CH), [])]
            e["h"] = [[sf, mk, round(hw, 2), round(ln_), [np.r_[a[:1], np.diff(a, axis=0)].ravel().tolist() for a in (np.round((r - [X, Y, 0, 0, 0])*[Q, Q, 50, 10, Q]).astype(int) for r in rg)]] for c, sf, mk, hw, ln_, rg in HI if X <= c.x < X + CH and Y <= c.y < Y + CH]
            e = {k: v for k, v in e.items() if v}
            if e: out["c"][f"{X//CH},{Y//CH}"] = e
    # --- lines for cars, people and everything that asks "is this a street?": filed under the file of their middle
    ln = []; shapely.prepare(W); shapely.prepare(CW); inT = lambda l: b0.covers(l.interpolate(.5, normalized=True)) and tuple(int(v//TL) for v in l.interpolate(.5, normalized=True).coords[0]) == q
    for i in ci + ups:
        c = C[i]
        for a, b in pieces(M[i]):
            s, P, N, L, R_, _ = M[i]; m = slice(a, b + 1); P1, N1, l1, r1 = P[m], N[m], L[m], R_[m]; g = LineString(P1 + N1*((l1 - r1)/2)[:, None])
            if not inT(g): continue
            hw = float(np.median(l1 + r1))/2; side = lambda sg, h: walks.get(i, (0, 0))[0 if sg > 0 else 1] if c[1] else int(shapely.contains_xy(W, *(P1 + sg*N1*(h + 1.0)[:, None]).T).mean() > .6)
            ln.append([c[2], c[3], round(hw*2, 1), int(c[4]) + 2*(c[1] > 0) + 4*side(1, l1) + 8*side(-1, r1), ints(g.simplify(.05), x0, y0)])
    for i in near(D["Pt"]):
        l, up, c, sf, w, sub_ = D["P"][i]
        if inT(l) and l.length > 1: ln.append(["path", sf, round(min(max(w or PATHW[c], .9), 9), 1), 2*(up > 0), ints(l.simplify(.05), x0, y0)])
    out["l"] = ln; return q, out


def pieces(m):                                                   # stretches of one width, at most 300 m
    s, w = m[0], m[3] + m[4]; a, out = 0, []
    for i in range(1, len(s)):
        if i == len(s) - 1 or s[i] - s[a] > 300 or s[i] - s[a] > 40 and s[-1] - s[i] > 40 and np.ptp(w[a:i + 1]) > 1.2: out.append((a, i)); a = i
    return out


def marking(D, ci, B, CW, J, tram, hole):                        # 0 line, 1 dashes, 2 stop line, 3 edge of a crossing, 4 zebra, 5 parking space
    C, M = D["C"], D["M"]; out = []; big = [i for i in ci if C[i][3] == "a" and C[i][2] in ("motorway", "trunk", "primary", "secondary", "tertiary")]
    sh = {i: LineString(M[i][1] + M[i][2]*((M[i][3] - M[i][4])/2)[:, None]) for i in ci if C[i][2] != "service"}; tr = STRtree(list(sh.values())) if sh else None; ids = list(sh); TR = U([l.buffer(1.75) for l in tram]); zones = []
    for j in D["cross"].query(B):
        p, kind = D["cross"].geometries[j], D["ctag"][j]
        if kind not in "sz" or tr is None: continue
        near = [ids[k] for k in tr.query(p, predicate="dwithin", distance=4.5)]
        if not near: continue
        i = min(near, key=lambda i: sh[i].distance(p)); s, P, N, L, R_, _ = M[i]; k = int(np.argmin(np.hypot(*(P - [p.x, p.y]).T))); u = sh[i].project(p); o = np.array(sh[i].interpolate(u).coords[0]); nn = N[k]; hw = (L[k] + R_[k])/2
        cw = [D["walk"].geometries[m] for m in D["walk"].query(p, predicate="dwithin", distance=1.5)]; cw = [l for l in cw if l.length > 3]
        if cw:                                                    # the mapped way over the street gives the direction
            a = np.array(cw[0].coords); d = a[-1] - a[0]; d /= max(np.hypot(*d), 1e-6); d = d if d @ nn > 0 else -d
            if d @ nn > .9: nn = d; hw /= d @ N[k]
        tt = np.array([nn[1], -nn[0]]); ln = LineString([o - nn*hw, o + nn*hw])
        if any(ln.distance(z) < 1 for z in zones): continue
        zones.append(ln)
        if kind == "z": out.append((4, ln.intersection(CW)))
        else: out += [(3, shapely.affinity.translate(ln, *(tt*e)).intersection(CW)) for e in (-1.9, 1.9)]
        if C[i][3] != "a": continue
        junction = [q for q in J if q.distance(Point(o)) < 26]; ahead = [sum(((np.array(q.coords[0]) - o) @ tt)*e > 0 for q in junction) for e in (1, -1)]
        for e, there in ((1, ahead[0]), (-1, ahead[1])):          # cars that come from the side -e towards +e
            if C[i][4] and e < 0 or junction and not there and not C[i][4]: continue
            fwd = np.array([N[k][1], -N[k][0]])*e; right = np.array([fwd[1], -fwd[0]]); m = o - fwd*((3.4 if kind == "s" else 2.9) + hw*.5*math.sqrt(max(0, 1 - (nn @ N[k])**2))); h0 = (L[k] + R_[k])/2
            l = LineString([m + right*(-h0 + .3 if C[i][4] else .25), m + right*(h0 - .35)]).intersection(CW); out.append((2, l.difference(TR)))
    zone = U([z.buffer(3.6, cap_style="flat") for z in zones]); oth = {}
    for i in big:
        c = C[i]; s, P, N, L, R_, _ = M[i]; w = float(np.median(L + R_)); G = sh[i]
        if G.length < 25 or w < 5.8: continue
        ends = U([Point(q).buffer(9) for q in (G.coords[0], G.coords[-1]) if any(j.distance(Point(q)) < 3 for j in J)]); others = U([sh[ids[k]].buffer((M[ids[k]][3] + M[ids[k]][4]).max()/2 + 1.5, cap_style="flat") for k in tr.query(G, predicate="dwithin", distance=12) if ids[k] != i and not par(sh[ids[k]], G)])
        beside = U([U(ribbon(*M[ids[k]][1:5])).buffer(-.6) for k in tr.query(G, predicate="dwithin", distance=12) if ids[k] != i and par(sh[ids[k]], G)])      # lines end where two lanes become one
        off = [] if c[4] else [0]; lanes = int(w//3.1) if c[4] else 2*int((w/2)//3.05)
        if c[4]: off += [w/2 - w/lanes*k for k in range(1, lanes)] if lanes > 1 else []
        elif lanes >= 4: off += [e*w/lanes*k for e in (1, -1) for k in range(1, lanes//2)]
        for o in off:
            g = LineString(P + N*((L - R_)/2 + o)[:, None]) if o else G; g = g.difference(U([ends, others, beside, zone, TR, hole])); out += [(0 if o == 0 and lanes >= 4 else 1, l) for l in lines(g) if l.length > 7]
        if c[2] in ("motorway", "trunk"): out += [(0, l) for e in (1, -1) for l in lines(LineString(P + N*((L if e > 0 else -R_) - e*.45)[:, None]).difference(U([others, hole]))) if l.length > 7]
    out += [(5, D["bays"].geometries[j]) for j in D["bays"].query(B)]
    return [(t, l) for t, g in out for l in lines(g if t == 5 else g.difference(hole))]


def par(a, b):                                                   # runs beside it (the other half of the street), does not cross it
    v = lambda l: np.array(l.coords[-1]) - np.array(l.coords[0]); x, y = v(a), v(b); return abs(x @ y) > .94*np.hypot(*x)*np.hypot(*y)


if __name__ == "__main__":
    DIR, PUB = sys.argv[1:3]; only = [tuple(map(int, a.split("_"))) for a in sys.argv[3:]]; cache = f"{DIR}/streets.pkl"
    if os.path.exists(cache) and only: DATA = pickle.load(open(cache, "rb"))
    else:
        C, P, T, J, R = load(DIR, PUB)
        with Pool(4, init, (DIR,)) as p: M = [list(m) for m in p.imap(measure, C, 200)]
        print(len(C), "streets", Counter((c[2], m[5]) for c, m in zip(C, M) if not c[1]).most_common()); print({k: round(float(np.median([np.median(m[3] + m[4]) for c, m in zip(C, M) if c[2] == k and m[5] == 2 and not c[4]] or [0])), 1) for k in RANGE})
        match(C, M); I = pickle.load(open(f"{DIR}/infra.pkl", "rb")); areas, cross, ctag, bays, slots = [], [], [], [], defaultdict(list)
        for r in I:
            g, k, tg = r["geometry"], r["class"], dict(r["source_tags"] or []); g = toK(g); poly = g.geom_type in ("Polygon", "MultiPolygon"); sf = tg.get("surface", ""); S = "s" if "sett" in sf or "cobble" in sf else "g" if sf in ("gravel", "fine_gravel", "compacted", "unpaved", "ground", "grass_paver", "pebblestone") else "p" if "paving" in sf or "concrete" in sf else ""
            if k == "parking" and poly and tg.get("parking", "surface") in ("surface", "street_side", "lane"): areas.append((shapely.make_valid(g), "lot", S or "a"))
            elif k in ("pedestrian", "plaza") and poly: areas.append((shapely.make_valid(g), "square", S if S in "sg" and S else "p"))
            elif k == "crossing" and g.geom_type == "Point": t = tg.get("crossing", ""), tg.get("crossing_ref", ""), tg.get("crossing:markings", ""); cross.append(g); ctag.append("z" if "zebra" in t else "s" if t[0] == "traffic_signals" else "-")
            elif k == "parking_space" and poly and g.area > 5:
                o = np.array(shapely.minimum_rotated_rectangle(g).exterior.coords); a, b = o[1] - o[0], o[2] - o[1]; la, lb = np.hypot(*a), np.hypot(*b)
                if min(la, lb) < 1.7 or max(la, lb) > 40: continue
                d, w, h = (a, lb, la) if la > lb else (b, la, lb); c = g.centroid; long_ = h > 7.5; bays.append(g.exterior if g.geom_type == "Polygon" else g.geoms[0].exterior)
                for u in np.arange(-(h - 5.6)/2, (h - 5.6)/2 + .1, 5.7) if long_ else [0]: x, y = c.x + d[0]/h*u, c.y + d[1]/h*u; slots[int(x//CH), int(y//CH)].append((x, y, math.atan2(d[1], d[0])))
        alk = [(t, toK(shapely.transform(g, lambda a: np.array(BACK.transform(a[:, 0], a[:, 1])).T))) for t, _, g in pickle.load(open(f"{DIR}/verkehr.pkl", "rb")) if t in ("AX_Strassenverkehr", "AX_Platz")]; alk = [(t, shapely.make_valid(g)) for t, g in alk]
        cnt = Counter(tuple(np.round(m[1][e], 1)) for m in M for e in (0, -1)); opn = [[e for e in (0, -1) if cnt[tuple(np.round(m[1][e], 1))] > 1] for m in M]
        DATA = dict(open=opn, C=C, M=M, P=P, T=T, R=R, J=STRtree(J), Ct=STRtree([c[0] for c in C]), Pt=STRtree([c[0] for c in P]), Tt=STRtree([c[0] for c in T]), alk=STRtree([g for _, g in alk]), sqr=STRtree([g for t, g in alk if t == "AX_Platz"]), bld=STRtree([toK(g) for g in pickle.load(open(f"{DIR}/bldg.pkl", "rb"))]),
                    areas=areas, area=STRtree([a[0] for a in areas]), cross=STRtree(cross), ctag=ctag, walk=STRtree([p[0] for p in P if p[5] == "crosswalk"]), bays=STRtree(bays), slots=dict(slots), dir=DIR, brown=14.0)
        pickle.dump(DATA, open(cache, "wb"))
    CITY = toK(Polygon(json.load(open(f"{PUB}/data.json"))["meta"]["boundary"])).buffer(900); todo = only or [(x, y) for x in range(int(12.233*KX//TL), int(12.546*KX//TL) + 1) for y in range(int(51.235*KY//TL), int(51.452*KY//TL) + 1)
                                                                                    if CITY.intersects(box(x*TL, y*TL, x*TL + TL, y*TL + TL))]
    todo.sort(key=lambda q: math.hypot(q[0] - 717, q[1] - 4728)); out = Path(PUB)/"streets"; out.mkdir(exist_ok=True); size = 0; have = []
    with Pool(4, maxtasksperchild=12) as p:
        for q, t in p.imap_unordered(tile, todo):
            if t and (t["c"] or t["l"]): s = json.dumps(t, separators=(",", ":")); (out/f"{q[0]}_{q[1]}.json").write_text(s); size += len(s); have.append(q)
    (out/"index.json").write_text(json.dumps({"files": sorted(f.stem for f in out.glob("*_*.json"))}, separators=(",", ":")))
    print(len(have), "files", size//1000, "kB")
