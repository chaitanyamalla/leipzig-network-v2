#!/usr/bin/env python3
"""Second step for public/bridges.json: one consistent height for every tram and S-Bahn track, and clean cuttings.

build_bridges.py works bridge by bridge. Where several tracks run side by side that gave a trench per track (and none
for tracks it had missed, so trains there ran over the bridge that should be above them). This script
  - gives every track a smooth height profile: down where a street-level bridge crosses it or a tunnel starts, up on its own bridges
  - merges the trenches of neighbouring tracks into one cutting with one floor and one pair of walls
  - merges the street-level bridges over a cutting (a whole junction, often) into one slab with railings only at its edge

New items: b 5 floor of a cutting {l, r: left/right edge, rail: draw rails}, b 6 wall {p: top line, d: depth}, b 7 slab {v, t: triangles, e: edge, f: railing},
b 8 height profile only, b 9 opening in the ground {v, t: triangles}, b 10 tunnel mouth. "h": 1 marks decks that are only used for heights.
Usage: refine_bridges.py bridges.json public/tracks.json public/bridges.json
"""
import json, math, sys
from collections import defaultdict
import shapely
from shapely.geometry import LineString, Point, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

LAT0, LON0 = 51.34, 12.37
KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0))
xy = lambda p: ((p[0] - LON0)*KX, (p[1] - LAT0)*KY)
ll = lambda x, y: [round(LON0 + x/KX, 7), round(LAT0 + y/KY, 7)]
src, tracksf, out = sys.argv[1:4]
B = json.load(open(src)); items = B["items"]; T = json.load(open(tracksf))
CFG = {"rail": dict(low=-6.8, g=0.036, half=2.7, step=5.0), "tram": dict(low=-5.8, g=0.07, half=1.9, step=4.0),
       "road": dict(low=-5.8, g=0.07, half=6.0, step=4.0)}
MOUTH = -6.4
polys = lambda g: [] if g.is_empty else [g] if g.geom_type == "Polygon" else [q for q in getattr(g, "geoms", []) if q.geom_type == "Polygon"]
for it in items: it["xy"] = [xy(p) for p in it["p"]]
for it in items:                                                 # street-level bridges lie flush with the street, without a step
    m = max(p[2] for p in it["p"])
    if it["b"] in (0, 1) and 0 < m <= 0.5:
        for p in it["p"]: p[2] = round(p[2]*0.06/m, 3)


def segs(sel):
    L, M = [], []
    for it in items:
        if sel(it):
            for i in range(len(it["xy"]) - 1):
                a, b = it["xy"][i], it["xy"][i+1]
                if math.dist(a, b) > 0.05: L.append(LineString([a, b])); M.append((it, i))
    return STRtree(L) if L else None, L, M


class Node:
    __slots__ = ("x", "y", "z", "fix", "nb", "line", "dx", "dy", "own", "mouth", "h")
    def __init__(s, x, y, line): s.x, s.y, s.line, s.z, s.fix, s.nb, s.dx, s.dy, s.own, s.mouth, s.h = x, y, line, 0.0, False, [], 0, 0, None, False, 0


def tris(poly):
    """constrained triangulation as flat vertex list + indices"""
    v, idx, t = [], {}, []
    for q in shapely.constrained_delaunay_triangles(poly).geoms:
        for p in q.exterior.coords[:3]:
            k = tuple(ll(*p))
            if k not in idx: idx[k] = len(v); v.append(list(k))
            t.append(idx[k])
    return {"v": v, "t": t}


def thin(p):
    out = [p[0]]
    for i in range(1, len(p) - 1):
        a, b, c = out[-1], p[i], p[i+1]; A, Q, Z = xy(a), xy(b), xy(c); L = math.dist(A, Z) or 1
        off = abs((Z[0] - A[0])*(Q[1] - A[1]) - (Z[1] - A[1])*(Q[0] - A[0]))/L; u = math.dist(A, Q)/L
        if off > 0.06 or abs(a[2] + (c[2] - a[2])*u - b[2]) > 0.025 or math.dist(A, Q) > 60: out.append(b)
    return out + [p[-1]]


def resample(pts, step):
    L = LineString(pts); n = max(1, round(L.length/step))
    return [L.interpolate(i/n, normalized=True).coords[0] for i in range(n + 1)]


new, opens, dropped = [], [], set()
# a footbridge a few metres high right over a street junction: really the pavement of that junction
under = [LineString(it["xy"]) for it in items if it["k"] == "road" and it["b"] == 2]
level = [LineString(it["xy"]) for it in items if it["k"] == "road" and it["b"] == 1 and max(p[2] for p in it["p"]) < 1.2]
for it in items:
    if it["k"] != "path" or it["b"] != 1 or not 1.2 < max(p[2] for p in it["p"]) < 3.2: continue
    L = LineString(it["xy"])
    if not any(L.distance(u) < 1 for u in under) or not any(L.distance(u) < 12 for u in level): continue
    for k, r in enumerate(items):
        if r["k"] == "path" and r["b"] == 0 and min(math.dist(a, b) for a in (r["xy"][0], r["xy"][-1]) for b in (it["xy"][0], it["xy"][-1])) < 1.5: dropped.add(k)
    for p in it["p"]: p[2] = 0.06
for kind, C in CFG.items():
    lines, mouths = [], []
    for f in T["features"]:
        if f["properties"].get("kind", "tram") != kind: continue
        g = f["geometry"]; cs = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        for c in cs:
            pts = [xy(p) for p in c]
            if len(pts) < 2 or LineString(pts).length < 1: continue
            if f["properties"].get("tunnel"):
                if LineString(pts).length > 80: mouths += [pts[0], pts[-1]]          # short ones are passages under bridges
                else: lines.append((pts, None))
            else: lines.append((pts, None))
    known = STRtree([LineString(p) for p, _ in lines]) if kind != "road" else None
    for k, it in enumerate(items):                               # road underpasses: the build step gives one trench per bridge above
        if kind == "road" and it["k"] == "road" and it["b"] == 2:
            dropped.add(k); L = LineString(it["xy"]); twin = next((q for q in lines if LineString(q[0]).buffer(1).intersection(L).length > 0.6*L.length), None)
            if twin is None:
                if L.length > 5: lines.append((it["xy"], it))
            elif L.length > LineString(twin[0]).length + 5: lines[lines.index(twin)] = (it["xy"], it)
    # tracks the page does not draw itself (sidings, freight lines): keep them as they are, with rails
    for k, it in enumerate(items):
        if kind != "road" and it["k"] == kind and it["b"] == 2 and len(it["xy"]) > 1:
            L = LineString(it["xy"]); near = known.query(L, predicate="dwithin", distance=1.6)
            cover = unary_union([known.geometries[i] for i in near]).buffer(1.7) if len(near) else None
            if L.length > 5 and (cover is None or L.intersection(cover).length < 0.6*L.length): lines.append((it["xy"], it))
            dropped.add(k)
    nodes = []; chains = []
    for li, (pts, own) in enumerate(lines):
        ch = [Node(x, y, li) for x, y in resample(pts, C["step"])]
        for i, n in enumerate(ch):
            a, b = ch[max(0, i - 1)], ch[min(len(ch) - 1, i + 1)]; d = math.hypot(b.x - a.x, b.y - a.y) or 1
            n.dx, n.dy, n.own = (b.x - a.x)/d, (b.y - a.y)/d, own; n.h = own["w"]/2 + 0.2 if kind == "road" else C["half"]
            if i: e = math.hypot(n.x - ch[i-1].x, n.y - ch[i-1].y); n.nb.append((ch[i-1], e)); ch[i-1].nb.append((n, e))
        nodes += ch; chains.append(ch)
    tree = STRtree([Point(n.x, n.y) for n in nodes])
    for ch in chains:                                            # join line ends to the next track
        for e in (ch[0], ch[-1]):
            best = min(((math.hypot(nodes[j].x - e.x, nodes[j].y - e.y), j) for j in tree.query(Point(e.x, e.y).buffer(7)) if nodes[j].line != e.line), default=None)
            if best and best[0] < (6.2 if kind == "rail" and len(e.nb) == 1 else 3.2): m = nodes[best[1]]; e.nb.append((m, max(best[0], 0.5))); m.nb.append((e, max(best[0], 0.5)))
    # heights that are given: own bridges and embankments
    st, SL, SM = segs(lambda it: it["k"] == kind and it["b"] in (0, 1) and (kind != "road" or max(p[2] for p in it["p"]) > 1.2))
    tt, TL, TM = segs(lambda it: it["k"] == kind and it["b"] == 2)
    dt, DL, DM = segs(lambda it: it["b"] == 1 and max(p[2] for p in it["p"]) < 1.2)
    free = []
    for n in nodes:
        P = Point(n.x, n.y); cand = []
        for j in st.query(P.buffer(1.6)) if st else []:
            it, i = SM[j]; a, b = it["xy"][i], it["xy"][i+1]; L = math.dist(a, b)
            if abs((b[0] - a[0])*n.dx + (b[1] - a[1])*n.dy)/L < 0.9: continue
            u = max(0, min(1, ((n.x - a[0])*(b[0] - a[0]) + (n.y - a[1])*(b[1] - a[1]))/L/L)); d = P.distance(SL[j])
            if d < 1.6: cand.append((it["b"] == 1, it["p"][i][2] + (it["p"][i+1][2] - it["p"][i][2])*u, d))
        if cand: n.z = max(cand, key=lambda c: (c[0], abs(c[1])))[1]; n.fix = max(c[0] for c in cand); n.mouth = False
        n_has = bool(cand)
        if not n.fix:                                            # a street-level bridge across the track: the track is below
            for j in dt.query(P.buffer(8)):
                it, i = DM[j]
                if it["k"] == kind and n_has: continue
                a, b = it["xy"][i], it["xy"][i+1]; L = math.dist(a, b)
                if abs((b[0] - a[0])*n.dx + (b[1] - a[1])*n.dy)/L > 0.87 or P.distance(DL[j]) > it["w"]/2 + 0.8: continue
                if kind == "rail" and it["k"] == "rail" and not len(tt.query(P, predicate="dwithin", distance=60)): continue
                if kind == "tram" and not len(tt.query(P, predicate="dwithin", distance=60)): continue
                n.z, n.fix = C["low"], True; break
    if kind == "road":
        for ch in chains:                                        # nothing crosses at street level: keep the heights as built
            it = ch[0].own; ch[0].z = ch[-1].z = 0; ch[0].fix = ch[-1].fix = True
            if not any(n.fix for n in ch[1:-1]):
                L = LineString(it["xy"]); cum = [L.project(Point(p)) for p in it["xy"]]
                for n in ch[1:-1]:
                    s = L.project(Point(n.x, n.y)); i = max(0, min(len(cum) - 2, sum(c <= s for c in cum) - 1)); n.z = it["p"][i][2] + (it["p"][i+1][2] - it["p"][i][2])*min(1, max(0, (s - cum[i])/((cum[i+1] - cum[i]) or 1))); n.fix = True
    for m in mouths:
        for j in tree.query(Point(m).buffer(3)):
            if not nodes[j].fix: nodes[j].z, nodes[j].fix, nodes[j].mouth = MOUTH, True, True
    # spread: linear slopes away from every fixed height, then even out where two of them are too close together
    import heapq
    g = C["g"]
    for sign in (-1, 1):
        best = {}; H = [(-abs(n.z), i) for i, n in enumerate(nodes) if n.fix and n.z*sign > 0.4]; idx = {id(n): i for i, n in enumerate(nodes)}
        heapq.heapify(H)
        while H:
            v, i = heapq.heappop(H)
            if i in best: continue
            best[i] = -v
            for m, d in nodes[i].nb:
                j = idx[id(m)]
                if j not in best and -v - g*d > 0.02 and not m.fix: heapq.heappush(H, (v + g*d, j))
        for i, v in best.items():
            n = nodes[i]
            if not n.fix: n.z = (n.z if abs(n.z) > 0.03 and n.z*sign < 0 else 0) + sign*v if n.z*sign < v else n.z
    act = [n for n in nodes if not n.fix and (abs(n.z) > 0.02 or any(abs(m.z) > 0.02 for m, _ in n.nb))]
    for r in range(900):
        ch = 0
        for n in act:
            if not n.nb: continue
            lo, hi = max(m.z - g*1.02*d for m, d in n.nb), min(m.z + g*1.02*d for m, d in n.nb)
            z = (lo + hi)/2 if lo > hi else min(max(n.z, lo), hi)
            ch = max(ch, abs(z - n.z)); n.z = z
        if ch < 0.004: break
    for r in range(6):                                           # round off the bends
        Z = [(sum(m.z for m, _ in n.nb)/len(n.nb) + n.z)/2 if len(n.nb) > 1 else n.z for n in act]
        for n, z in zip(act, Z): n.z = z
    steep = sum(1 for n in nodes for m, d in n.nb if abs(m.z - n.z) > 0.12*d + 0.2)
    print(kind, "nodes", len(nodes), "fixed", sum(n.fix for n in nodes), "rounds", r, "too steep", steep)

    # the opening: the space of all low tracks, gaps between neighbours closed, tracks at ground level left out
    h = C["half"]; low, high = [], []
    for ch in chains:
        h = ch[0].h
        for a, b in zip(ch, ch[1:]):
            s = LineString([(a.x, a.y), (b.x, b.y)])
            (low if min(a.z, b.z) < -0.25 else high).append(s.buffer(h, cap_style="flat") if min(a.z, b.z) < -0.25 else s.buffer(h*0.72, cap_style="flat"))
    U = unary_union([q.buffer(0.15, join_style="mitre") for q in low]); near = unary_union([q for q in high if q.distance(U) < 12]) if low else Polygon()
    gap = 3.0 if kind == "rail" else 1.6
    O = U.buffer(gap).buffer(-gap).difference(near).simplify(0.12)
    O = unary_union([Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 40]) for q in polys(O) if q.area > 25]); opens.append(O)
    lowN = [n for n in nodes if n.z < -0.05]; lt = STRtree([Point(n.x, n.y) for n in lowN])
    segL, segM = [], []
    for ci, ch in enumerate(chains):
        for a, b in zip(ch, ch[1:]):
            if a.z < -0.05 or b.z < -0.05: segL.append(LineString([(a.x, a.y), (b.x, b.y)])); segM.append((ci, a, b))
    sgt = STRtree(segL); shapely.prepare(O)
    def depth(x, y):
        j = sgt.nearest(Point(x, y)); _, a, b = segM[j]; L = segL[j]; u = L.project(Point(x, y))/max(L.length, 0.01); return a.z + (b.z - a.z)*u
    for ci, ch in enumerate(chains):
        i = 0; h = ch[0].h
        while i < len(ch):                                       # floors
            if ch[i].z > -0.05: i += 1; continue
            j = i
            while j + 1 < len(ch) and ch[j+1].z <= -0.05: j += 1
            part = ch[max(0, i - 1):min(len(ch), j + 2)]; l, r = [], []
            for n in part:
                for s, arr in ((1, l), (-1, r)):
                    nx, ny = -n.dy*s, n.dx*s; ray = LineString([(n.x, n.y), (n.x + nx*9, n.y + ny*9)])
                    hit = ray.intersection(O.boundary) if not O.is_empty else None; w = min(h, 9)
                    if O.contains(Point(n.x, n.y)): w = min(9, Point(n.x, n.y).distance(hit)) if hit is not None and not hit.is_empty else 6
                    for q in sgt.query(ray, predicate="intersects"):
                        if segM[q][0] != ci:
                            p = ray.intersection(segL[q])
                            if not p.is_empty: w = min(w, max(0.8, Point(n.x, n.y).distance(p)/2 + (1.6 if kind != "tram" else 0.6)))
                    arr.append(ll(n.x + nx*(w + 0.12), n.y + ny*(w + 0.12)))
            if len(part) > 1: new.append({"k": kind, "b": 5, "w": 2*h, "p": [ll(n.x, n.y) + [round(n.z, 2)] for n in part], "l": l, "r": r, **({"rail": 1} if ch[0].own and kind != "road" else {})})
            i = j + 1
        for n in ch:
            if n.mouth: new.append({"k": kind, "b": 10, "w": 2*h, "p": [ll(n.x, n.y) + [round(n.z, 2)]], "a": round(math.atan2(n.dy, n.dx), 3)})
        i = 0                                                    # profile, and banks for slopes without one
        flag = [any(abs(m.z) > 0.03 for m in (n, *(q for q, _ in n.nb))) or bool(len(lt.query(Point(n.x, n.y), predicate="dwithin", distance=14))) for n in ch]
        while i < len(ch):
            if not flag[i]: i += 1; continue
            j = i
            while j + 1 < len(ch) and flag[j+1]: j += 1
            if j > i: new.append({"k": kind, "b": 8, "w": 2*h, "p": thin([ll(n.x, n.y) + [round(n.z, 2)] for n in ch[i:j+1]])})
            i = j + 1
        i = 0
        bank = [n.z > 0.12 and not (st and len(st.query(Point(n.x, n.y), predicate="dwithin", distance=1.6))) for n in ch]
        while i < len(ch):
            if not bank[i]: i += 1; continue
            j = i
            while j + 1 < len(ch) and bank[j+1]: j += 1
            q = ch[max(0, i - 1):min(len(ch), j + 2)]
            if len(q) > 1: new.append({"k": kind, "b": 0, "w": 4.4 if kind == "rail" else 3.0, "p": [ll(n.x, n.y) + [round(max(0, n.z), 2)] for n in q]})
            i = j + 1
    # slabs: all street-level decks across the opening as one surface
    deck = [k for k, it in enumerate(items) if it["b"] == 1 and it["k"] != "water" and max(p[2] for p in it["p"]) < 1.2 and (kind == "road" or it["k"] != kind) and not it.get("h") and LineString(it["xy"]).buffer(it["w"]/2, cap_style="flat").intersection(O).area > 4]
    grown = set(deck); shapes = {k: LineString(items[k]["xy"]).buffer(items[k]["w"]/2 + 0.2, cap_style="square") for k in deck}
    allLow = {k: LineString(it["xy"]).buffer(it["w"]/2 + 0.2, cap_style="square") for k, it in enumerate(items) if it["b"] == 1 and it["k"] not in ("water", kind if kind != "road" else "") and not it.get("h") and max(p[2] for p in it["p"]) < 1.2}
    for _ in range(3):
        U2 = unary_union(list(shapes.values()))
        for k, s in allLow.items():
            if k not in grown and s.distance(U2) < 1: grown.add(k); shapes[k] = s
    S = unary_union(list(shapes.values())).buffer(4).buffer(-4).simplify(0.15); boundary = 0
    for q in polys(S):
        q = Polygon(q.exterior, [r for r in q.interiors if Polygon(r).area > 60])
        e = []; f = []
        for ring in (q.exterior, *q.interiors):
            c = list(LineString(ring.coords).segmentize(3).coords)
            e.append([ll(*p) for p in c])
            f.append([1 if O.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) else 0 for a, b in zip(c, c[1:])]); boundary += sum(f[-1])
        new.append({"k": "road", "b": 7, "w": 1, "p": [ll(*q.representative_point().coords[0]) + [0.04]], **tris(q), "e": e, "f": f})
    for k in grown: items[k]["h"] = 1
    shapely.prepare(S)
    for q in polys(O):                                           # walls and the hole in the ground
        for ring in (q.exterior, *q.interiors):
            c = list(LineString(ring.coords).segmentize(5).coords); d = [round(depth(*p), 2) for p in c]
            under = [1 if S.contains(Point((a[0] + b[0])/2, (a[1] + b[1])/2)) else 0 for a, b in zip(c, c[1:])]
            new.append({"k": kind, "b": 6, "w": 1, "p": [ll(*p) + [z] for p, z in zip(c, d)], "u": under})
        new.append({"k": kind, "b": 9, "w": 1, "p": [ll(*q.representative_point().coords[0]) + [0]], **tris(q)})
    if kind == "road": print("road ends deeper than 0.3 m:", sum(1 for ch in chains for n in (ch[0], ch[-1]) if n.z < -0.3), "lines", len(chains))
    print(kind, "openings", len(polys(O)), round(O.area), "m2; slabs", len(polys(S)), "decks merged", len(grown), "railing pieces", boundary)

res = [{k: v for k, v in it.items() if k != "xy"} for i, it in enumerate(items) if i not in dropped] + new
B["items"] = res; json.dump(B, open(out, "w"), separators=(",", ":"), ensure_ascii=False)
from collections import Counter
print(Counter((i["k"], i["b"]) for i in res))
