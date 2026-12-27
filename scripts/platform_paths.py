#!/usr/bin/env python3
"""Paths and stairs that end on a railway platform get its height. Runs before build_structures.py.

Usage: platform_paths.py heights.json bridges.json OUT.json     (bridges.json: the last one, for the height of the platforms)
The terrain model often shows the edge of the slope where a stair meets the platform, so the stair would end metres above or below it.
  - short footways that lie on a platform (and not on a bridge above or in a passage below it) are level with it
  - a stair that reaches such a footway, or ends on the platform itself, runs evenly from its other end to the platform
"""
import json, math, sys
from collections import Counter, defaultdict
import numpy as np, shapely
from shapely import LineString, Point, Polygon, STRtree

LON0, LAT0 = 12.37, 51.34; KY, KX = 110574.0, 111320.0*math.cos(math.radians(LAT0)); D = json.load(open(sys.argv[1])); L = [l for l in D["lines"] if l["k"] == "path" and len(l["p"]) > 1]; plat = []; stat = Counter()
for i in json.load(open(sys.argv[2]))["items"]:
    if i["b"] == 13: v = np.array(i["q"], float).reshape(-1, 3).cumsum(0); v = np.c_[(v[:, 0]/1e6 - LON0)*KX, (v[:, 1]/1e6 - LAT0)*KY, v[:, 2]/50]; plat.append((Polygon(v[:, :2]).buffer(0), v))
PT = STRtree([p for p, _ in plat]); line = [LineString(np.array(l["p"])[:, :2]) for l in L]; high = [n for n, l in enumerate(L) if l["lv"] > 0 or 1 in l["f"]]; HT = STRtree([line[n] for n in high])
def top(p, r=2.0):
    q = PT.query(Point(p[:2]), predicate="dwithin", distance=r)
    if not len(q): return None
    v = plat[q[0]][1]; return float(v[np.hypot(v[:, 0] - p[0], v[:, 1] - p[1]).argmin(), 2]) + 0.92
key = lambda p: (round(p[0]*2), round(p[1]*2)); nodes = defaultdict(list)
for n, l in enumerate(L): nodes[key(l["p"][0])].append(n); nodes[key(l["p"][-1])].append(n)

# ---- groups of short footways on a platform
flat = {n for n, l in enumerate(L) if l["c"] != "steps" and n not in set(high) and l["lv"] == 0 and not any(l["f"]) and line[n].length < 30 and all(top(q) is not None for q in l["p"])}; level = {}; seen = set()
for n in flat:
    if n in seen: continue
    g, todo = [], [n]
    while todo:
        m = todo.pop()
        if m in seen: continue
        seen.add(m); g.append(m); todo += [o for e in (0, -1) for o in nodes[key(L[m]["p"][e])] if o in flat]
    z = [q[2] - top(q) for m in g for q in L[m]["p"]]
    if min(z) < -2.5 or any(len(HT.query(line[m], predicate="dwithin", distance=1.5)) for m in g): continue
    for m in g:
        for q in L[m]["p"]: q[2] = round(top(q), 2)
        level[key(L[m]["p"][0])] = L[m]["p"][0][2]; level[key(L[m]["p"][-1])] = L[m]["p"][-1][2]
    stat["groups level with their platform"] += 1
# ---- the stairs to them
for n, l in enumerate(L):
    if l["c"] != "steps": continue
    P = l["p"]
    for e, o in ((0, -1), (-1, 0)):
        k = key(P[e]); t = level.get(k)
        if t is None and len(nodes[k]) == 1 and top(P[o]) is None: t = top(P[e], 1.5)
        if t is None or abs(P[e][2] - t) < .15 and key(P[o]) not in level: continue
        a = level.get(key(P[o]), P[o][2]); s = np.r_[0, np.hypot(*np.diff(np.array(P)[:, :2], axis=0).T).cumsum()]; s = s if e == -1 else s[-1] - s
        if abs(t - a) > .85*s.max(): stat["too steep, left as they are"] += 1; continue
        if abs(P[e][2] - t) > .5: stat["stairs brought to a platform"] += 1; print(round(LON0 + P[e][0]/KX, 5), round(LAT0 + P[e][1]/KY, 5), round(P[e][2], 1), "->", round(t, 1), "from", round(a, 1), "over", round(float(s.max())), "m")
        for q, u in zip(P, s): q[2] = round(a + (t - a)*float(u)/float(s.max()), 2)
        break
# ---- two tracks side by side cannot be 1-2 m apart in height: where the scan says so (bushes, a wagon), both run on evenly from what is measured around
R_ = [l for l in D["lines"] if l["k"] == "rail" and l.get("n") != "Südsehne"]; SG = [(a, b, n) for n, l in enumerate(R_) for a, b, f in zip(l["p"], l["p"][1:], l["f"]) if f == 0 and math.dist(a[:2], b[:2]) > .05]
st = STRtree([LineString([a[:2], b[:2]]) for a, b, _ in SG]); odd = []
for a, b, n in SG:
    m = Point((a[0] + b[0])/2, (a[1] + b[1])/2); z = (a[2] + b[2])/2
    for j in st.query(m, predicate="dwithin", distance=3.3):
        if SG[j][2] == n: continue
        g = st.geometries[j]; u = g.project(m)/g.length; d = abs(z - SG[j][0][2] - (SG[j][1][2] - SG[j][0][2])*u)
        if 1.2 < d < 2.6 and not any(math.dist(o, m.coords[0]) < 45 for o in odd): odd.append(m.coords[0])
for o in odd:
    V = [(p, math.dist(p[:2], o)) for l in R_ for p in l["p"]]; r = [p for p, d in V if 45 < d < 80]
    if not r: continue
    A = np.array([[1, p[0] - o[0], p[1] - o[1]] for p in r]); c = np.linalg.lstsq(np.r_[A, np.diag([0, 30., 30.])], np.r_[[p[2] for p in r], 0, 0, 0], rcond=None)[0]
    for p, d in V:
        if d < 65: w = min(1, (65 - d)/20); p[2] = round(p[2]*(1 - w) + w*float(c @ [1, p[0] - o[0], p[1] - o[1]]), 2)
print("tracks side by side evened out:", [(round(LON0 + o[0]/KX, 4), round(LAT0 + o[1]/KY, 4)) for o in odd])
json.dump(D, open(sys.argv[3], "w"), separators=(",", ":")); print(dict(stat))
