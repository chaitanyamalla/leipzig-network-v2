#!/usr/bin/env python3
"""Every tram and bus stop in its place: beside the street and the track, never on them, with a shelter only where there is one.

Usage: build_stops.py heights.json stops_in.json CACHE_DIR DOM_DIR      (run after build_structures.py and build_streets.py; stops_in.json: the page's stops with their direction, from data.json)
Out: public/stops.json {"stops": [[name, lon, lat, direction deg, z cm, platform height cm, platform rings, [shelters x, y, deg], sign [x, y], waiting [x, y, ...], length], ...]}
     all positions in cm east and north of the stop
Platforms, shelters: OpenStreetMap through Overture (CACHE_DIR of build_platforms.py; tags shelter=yes/no), streets: public/streets, tracks: heights.json
"""
import json, math, pickle, sys
from collections import Counter, defaultdict
from pathlib import Path
import numpy as np, shapely
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.affinity import rotate, translate

ROOT = Path(__file__).resolve().parent.parent; KX, KY, Q = 111320*math.cos(math.radians(51.34)), 110540.0, 20
polys = lambda g: [] if g is None or g.is_empty else [g] if g.geom_type == "Polygon" else [q for p in getattr(g, "geoms", []) for q in polys(p)]
xy = lambda g: shapely.transform(g, lambda p: np.c_[(p[:, 0] - 12.37)*KX, (p[:, 1] - 51.34)*KY])
mitre = dict(join_style="mitre", mitre_limit=2)

# ---- what must stay free: carriageways as drawn, streets on bridges, tracks, houses
road = []; OX, OY = 12.37*KX, 51.34*KY
for f in (ROOT / "public/streets").glob("*.json"):
    d = json.loads(f.read_text())
    if not isinstance(d, dict) or "c" not in d: continue
    for key, e in d["c"].items():
        cx, cy = map(int, key.split(",")); X, Y = cx*300 - OX, cy*300 - OY
        for k, fl in e.get("r", []):
            for rs in fl: R = [np.array(r).reshape(-1, 2).cumsum(0)/Q + [X, Y] for r in rs]; road.append(shapely.make_valid(Polygon(R[0], R[1:])))
        for sf, mk, hw, ln, rgs in e.get("h", []):
            if mk in (3, 4): continue
            for r in rgs:
                a = np.array(r).reshape(-1, 5).cumsum(0)[:, :2]/Q + [X, Y]
                if len(a) > 2: road.append(shapely.make_valid(Polygon(a)))
H = [l for l in json.load(open(sys.argv[1]))["lines"] if l.get("n") != "Südsehne"]; tr, tw, way, wz = [], [], [], []
for l in H:
    for a, b, f in zip(l["p"], l["p"][1:], l["f"]):
        if f == 2 or math.dist(a[:2], b[:2]) < 0.05: continue
        s = LineString([(a[0], a[1]*110540/110574), (b[0], b[1]*110540/110574)])
        if l["k"] in ("rail", "tram"): tr.append(s); tw.append(1.62 if l["k"] == "rail" else 1.38)
        if l["k"] in ("tram", "road"): way.append(s); wz.append((a[2], b[2]))
road, tr, tw, way, wz = np.array(road), np.array(tr), np.array(tw), np.array(way), np.array(wz); RT, TT, WT = STRtree(road), STRtree(tr), STRtree(way)
B = pickle.load(open(f"{sys.argv[3]}/building.pkl", "rb")); PLc = json.loads((ROOT / "public/places.json").read_text()); bg, bs, canopy, cano = [], [], [], []
small = shapely.points(np.array(PLc["shelter"]).reshape(-1, 2)); st = STRtree(small)
for r in B:
    g = r["geometry"] if isinstance(r, dict) else r
    if "olygon" in g.geom_type and isinstance(r, dict) and r["class"] in ("roof", "carport"): cano.append(g); continue
    if "olygon" in g.geom_type: (bs if len(st.query(g, predicate="intersects")) else bg).append(g)
bg = xy(np.array(bg)); BT = STRtree(bg); cano = xy(np.array(cano)); CNT = STRtree(cano); bs = xy(np.array(bs)); ST = STRtree(bs)


def blocked(area):                                               # the parts of this area that belong to streets, tracks and houses
    b = box(*area.buffer(3).bounds); i = TT.query(b, predicate="intersects")
    return shapely.union_all([*(shapely.buffer(road[RT.query(b, predicate="intersects")], 0.12)), *shapely.buffer(tr[i], tw[i]), *shapely.buffer(bg[BT.query(b, predicate="intersects")], 0.25)])


# ---- the mapped platforms and signs
PL = []
for r in pickle.load(open(f"{sys.argv[3]}/transit.pkl", "rb")):
    if r["class"] not in ("platform", "bus_stop"): continue
    t = dict(r["source_tags"] or []); g = xy(r["geometry"])
    if t.get("public_transport") == "stop_position" or (t.get("railway") == "platform" and t.get("tram") != "yes" and t.get("bus") != "yes" and t.get("train") == "yes") or t.get("level") == "-1": continue
    PL.append((g, t, (r.get("names") or {}).get("primary") if isinstance(r.get("names"), dict) else None))
PT = STRtree([p[0] for p in PL]); stat = Counter(); out = []; used = set(); S = json.load(open(sys.argv[2]))
S.sort(key=lambda s: (s["type"], -s["n"]))
taken = []
for s in S:
    tram = s["type"] == 0; X, Y = (s["x"] - 12.37)*KX, (s["y"] - 51.34)*KY; a = s["a"]; f = np.array([math.cos(a), math.sin(a)]); r = np.array([f[1], -f[0]]); O = np.array([X, Y]); uv = lambda P: ((np.asarray(P) - O) @ f, (np.asarray(P) - O) @ r)
    if any(math.hypot(q[0] - X, q[1] - Y) < 9 and math.cos(q[2] - a) > 0.5 for q in taken): stat["same place"] += 1; continue
    best, bc, sign, sc, tag = None, 1e9, None, 1e9, None
    for i in PT.query(Point(X, Y).buffer(60), predicate="intersects"):
        g, t, nm = PL[i]; near = shapely.get_coordinates(shapely.shortest_line(Point(X, Y), g))[1]; c = shapely.get_coordinates(shapely.segmentize(g, 2.0)); u, v = uv(c); v0 = np.median(v)
        if v0 < 0.8 or v0 > (9 if tram else 14): continue
        gap = max(0, u.min(), -u.max()); fit = v0 + gap*0.6 + (4 if tram and t.get("tram") != "yes" else 0) + (3 if not tram and t.get("bus") != "yes" else 0) - (3 if nm and nm.split(",")[-1].strip() == s["name"].split(",")[-1].strip() else 0)
        if gap > 25: continue
        if g.geom_type == "Point":
            if fit < sc: sc, sign, st_ = fit, g, t
        elif u.max() - u.min() > 4 and v.max() - v.min() < 0.7*(u.max() - u.min()) + 3 and fit < bc: bc, best = fit, i
    if best is not None: tag = PL[best][1]
    if sign is not None and (tag is None or "shelter" not in tag): tag = {**(tag or {}), **{k: v for k, v in st_.items() if k == "shelter"}}
    # --- the platform: its mapped area without street, track and house
    slab = None; hgt = 0
    if best is not None:
        g = PL[best][0]; g = g if "olygon" in g.geom_type else g.buffer(2.3, cap_style="flat")          # a line: the strip beside the kerb
        g = shapely.make_valid(g)
        if best in used: stat["shares a platform"] += 1
        c = [q for q in polys(g.difference(blocked(g)).buffer(-0.62, **mitre).buffer(0.62, **mitre).simplify(0.06)) if q.area > 9 and q.length > 13]
        if c: slab = max(c, key=lambda q: q.area - 0.5*q.distance(Point(X, Y))); slab = Polygon(slab.exterior, [h for h in slab.interiors if Polygon(h).area > 1]); hgt = 0.22 if tram else 0.15
        else: stat["platform without room"] += 1
    area = Point(X, Y).buffer(45); bl = blocked(area); shapely.prepare(bl); ok = lambda g: not bl.intersects(g)
    if slab is not None: shapely.prepare(slab)
    ang = a
    if slab is not None:
        m = shapely.get_coordinates(slab.minimum_rotated_rectangle.exterior); e = m[1:3] - m[:2]; e = e[np.hypot(*e.T).argmax()]; ang = math.atan2(e[1], e[0]); ang += math.pi*(math.cos(ang - a) < 0)
    rect = lambda x, y, an, L, W: rotate(box(x - L/2, y - W/2, x + L/2, y + W/2), an, origin=(x, y), use_radians=True)
    # --- shelters: at the mapped outline, else on the platform where the map says so
    sh = []; zone = slab if slab is not None else (sign if sign is not None else Point(X + r[0]*4, Y + r[1]*4))
    if (tag or {}).get("shelter") != "no" or slab is not None:
        for i in ST.query(zone.buffer(4 if slab is not None else 12), predicate="intersects"):
            if ("s", i) in used: continue
            q = bs[i]; c = q.centroid; vv = uv([(c.x, c.y)])[1][0]
            if not 0.5 < vv < 16: continue
            m = shapely.get_coordinates(q.minimum_rotated_rectangle.exterior); e = m[1:3] - m[:2]; e = e[np.hypot(*e.T).argmax()]; an = math.atan2(e[1], e[0]); an += math.pi*(math.cos(an - a) < 0)
            if abs(math.sin(an - ang)) > 0.5: an = ang
            for d in np.arange(0, 2.6, 0.2):                     # moved back from the kerb if it reaches over
                p = (c.x + r[0]*d, c.y + r[1]*d)
                if ok(rect(*p, an, 4.4, 1.6)): sh.append((*p, an)); used.add(("s", i)); stat["shelter as mapped"] += 1; break
    want = (tag or {}).get("shelter") == "yes"
    if want and not sh:
        L = 0 if slab is None else max(slab.minimum_rotated_rectangle.length/2 - 2, 5); cand = []
        c0 = np.array(slab.representative_point().coords[0]) if slab is not None else np.array(sign.coords[0]) if sign is not None else O + r*4
        if slab is not None: c0 = np.array(slab.centroid.coords[0])
        for k, u in enumerate([0, 3, -3, 6, -6, 9, -9, 12, -12]):
            for v in np.arange(-3, 9, 0.3):
                p = c0 + np.array([math.cos(ang), math.sin(ang)])*u + r*v; q = rect(*p, ang, 4.4, 1.6)
                if ok(q): inside = slab is not None and slab.buffer(0.1).contains(q); cand.append((0 if inside else 5 + abs(v), abs(u)*0.3 - (v*0.2 if inside else 0), tuple(p)))
        if cand: p = min(cand)[2]; sh.append((*p, ang)); stat["shelter by its tag"] += 1
        else: stat["no room for the shelter"] += 1
    if not want and not sh: stat["no shelter there"] += 1
    # --- the sign with the H: at the front end, clear of everything
    fr = np.array([math.cos(ang), math.sin(ang)]); cand = []; SHU = shapely.union_all([rect(*p, 5.2, 2.4) for p in sh]) if sh else Polygon()
    if slab is not None:
        ins = slab.buffer(-0.35); x0, y0, x1, y1 = slab.bounds; gx, gy = np.meshgrid(np.arange(x0, x1, 0.4), np.arange(y0, y1, 0.4)); p = np.c_[gx.ravel(), gy.ravel()]; p = p[shapely.contains_xy(ins if not ins.is_empty else slab, p[:, 0], p[:, 1])]; p = p[~shapely.intersects_xy(SHU, p[:, 0], p[:, 1])] if sh else p
        if not len(p): p = np.array(slab.representative_point().coords)
        u, v = p @ fr, p @ r; m_ = p[(-(u - u.min()) + 0.8*(v - v.min())).argmin()]; room = p
    else:
        c0 = np.array(sign.coords[0]) if sign is not None else O + r*(2 if tram else 3.4); p = c0 + np.array([(u*f + v*r) for u in np.arange(-6, 6.1, 0.4) for v in np.arange(-4, 12, 0.4)]); q = shapely.points(p); fine = (shapely.distance(q, bl) > 0.3) & (((p - O) @ r) > 1) & ~shapely.intersects(q, SHU)
        if not fine.any(): stat["no room at all"] += 1; continue
        p = p[fine]; m_ = p[np.hypot(*(p - c0).T).argmin()]; room = p[(shapely.distance(shapely.points(p), bl) > 0.45) & (np.hypot(*(p - m_).T) < 5)]
    # --- where people wait
    rng = np.random.default_rng(abs(hash((round(X), round(Y)))) % 2**32); wait = []
    if len(room):
        near = room[np.hypot(*(room - m_).T) > 0.8]; near = near[shapely.distance(shapely.points(near), bl) > 0.35] if len(near) else near
        for i in rng.permutation(len(near))[:60]:
            if all(math.dist(near[i], w) > 1.3 for w in wait): wait.append(near[i])
            if len(wait) == 6: break
    # --- height: as the street or track beside it
    i = WT.query_nearest(Point(X, Y), all_matches=False); i = int(np.atleast_1d(i)[0]); z = float(np.interp(way[i].project(Point(X, Y))/way[i].length, [0, 1], wz[i])) if way[i].distance(Point(X, Y)) < 8 else 0; z = 0 if abs(z) < 0.12 else z
    cm = lambda P: np.round((np.asarray(P) - O)*100).astype(int); rings = []
    if slab is not None and best not in used:
        for q in [slab.exterior, *slab.interiors]: c = cm(shapely.get_coordinates(q)[:-1]); rings.append(np.r_[c[:1], np.diff(c, axis=0)].ravel().tolist())
        used.add(best); stat["platform " + ("tram" if tram else "bus")] += 1
    canopy += CNT.query(slab if slab is not None else Point(m_), predicate="dwithin", distance=14).tolist(); taken.append((X, Y, a)); stat["stops " + ("tram" if tram else "bus")] += 1
    out.append([s["name"], round(s["x"], 6), round(s["y"], 6), round(math.degrees(a) % 360), round(z*100), round(hgt*100), rings, [[*cm(p[:2]).tolist(), round(math.degrees(p[2]) % 360)] for p in sh], cm(m_).tolist(), cm(np.array(wait)).ravel().tolist() if wait else [], round(s["n"])])
# ---- the roofs on railway platforms, measured: what stands 2.2 to 5.4 m over the platform in the surface model, flat and closed
from pyproj import Transformer
from scipy import ndimage as nd
UTM = Transformer.from_crs(4326, 25833, always_xy=True); dom = {}; roofs, hide = [], []


def surface(P):                                                  # height of the surface model DOM1 at these points
    E, N = UTM.transform(12.37 + P[:, 0]/KX, 51.34 + P[:, 1]/KY); o = np.full(len(P), np.nan); a, b = (E//2000).astype(int)*2, (N//2000).astype(int)*2
    for i, j in set(zip(a.tolist(), b.tolist())):
        if (i, j) not in dom: f = Path(sys.argv[4])/f"dom1_{i}_{j}.npy"; dom[i, j] = np.load(f, mmap_mode="r") if f.exists() else None
        t = dom[i, j]; m = (a == i) & (b == j)
        if t is not None: o[m] = t[np.clip((N[m] - j*1000).astype(int), 0, 1999), np.clip((E[m] - i*1000).astype(int), 0, 1999)]
    return o


cls = np.array([(r.get("class") or "") for r in B if "olygon" in r["geometry"].geom_type]); ag = xy(np.array([r["geometry"] for r in B if "olygon" in r["geometry"].geom_type])); AT = STRtree(ag)
for it in json.loads((ROOT / "public/bridges.json").read_text())["items"]:
    if it["b"] != 13: continue
    v = np.array(it["q"], float).reshape(-1, 3).cumsum(0); g = shapely.make_valid(Polygon(np.c_[(v[:, 0]/1e6 - 12.37)*KX, (v[:, 1]/1e6 - 51.34)*KY])); m = shapely.get_coordinates(g.minimum_rotated_rectangle.exterior); e = m[1:3] - m[:2]; e = e[np.hypot(*e.T).argmax()]; an = math.atan2(e[1], e[0]); c, s_ = math.cos(an), math.sin(an); o = m[:4].mean(0)
    R = (m[:4] - o) @ np.array([[c, -s_], [s_, c]]); U = np.arange(R[:, 0].min(), R[:, 0].max(), 0.5); V = np.arange(R[:, 1].min(), R[:, 1].max(), 0.5); uu, vv = np.meshgrid(U, V, indexing="ij"); P = np.c_[uu.ravel()*c - vv.ravel()*s_, uu.ravel()*s_ + vv.ravel()*c] + o; ins = shapely.contains_xy(g, P[:, 0], P[:, 1])
    if ins.sum() < 20: continue
    z = surface(P); z[~ins] = np.nan; z = z.reshape(uu.shape); base = nd.generic_filter(np.nanpercentile(z, 20, axis=1) if z.shape[1] > 3 else np.nanmin(z, 1), np.nanpercentile, size=81, extra_keywords={"q": 20}, mode="nearest"); h = z - base[:, None]; house = shapely.union_all([ag[i] for i in AT.query(g, predicate="intersects") if cls[i] not in ("roof", "shelter", "carport", "transportation", "")])
    ok = (h > 2.2) & (h < 5.4); med = nd.median_filter(np.where(np.isnan(z), -99, z), 5); ok &= abs(z - med) < 0.45; ok = nd.binary_opening(nd.binary_closing(ok, np.ones((5, 3))), np.ones((5, 3))); lab, n = nd.label(ok)
    for k in range(1, n + 1):
        i, j = np.nonzero(lab == k)
        if len(i)*0.25 < 12: continue
        u0, u1 = U[i.min()], U[i.max()] + 0.5; v0, v1 = np.percentile(V[j], [4, 96]) + [0, 0.5]; q = np.array([(u0, v0), (u1, v0), (u1, v1), (u0, v1)]) @ np.array([[c, s_], [-s_, c]]) + o; f = len(i)*0.25/((u1 - u0)*(v1 - v0)); hh = float(np.median(h[i, j])); q_ = Polygon(q)
        if f < 0.55 or v1 - v0 < 1 or u1 - u0 < 3 or np.std(h[i, j]) > 0.7 or q_.intersection(house).area > 0.4*q_.area: stat["no real roof"] += 1; continue
        roofs.append([round(hh*100), *np.round(np.c_[12.37 + q[:, 0]/KX, 51.34 + q[:, 1]/KY]*1e6).astype(int).ravel().tolist()]); stat["platform roofs"] += 1; stat["roof m"] += round(u1 - u0)
    for i in AT.query(g, predicate="intersects"):                # the outline of such a roof is no house
        if cls[i] in ("roof", "shelter", "carport", "") and g.intersection(ag[i]).area > 0.35*ag[i].area and (cls[i] or ag[i].area < 400): p = ag[i].representative_point(); hide += [round(12.37 + p.x/KX, 6), round(51.34 + p.y/KY, 6)]
for it in json.loads((ROOT / "public/bridges.json").read_text())["items"]:          # a lift has its own model: the plain block of its shaft goes
    if it["b"] != 20: continue
    p = Point((it["q"][0]/1e6 - 12.37)*KX, (it["q"][1]/1e6 - 51.34)*KY)
    for i in AT.query(p, predicate="dwithin", distance=1.5):
        if ag[i].area < 30: q = ag[i].representative_point(); hide += [round(12.37 + q.x/KX, 6), round(51.34 + q.y/KY, 6)]; stat["lift shafts"] += 1
CP = [cano[i].representative_point() for i in sorted(set(canopy))]; canopy = [v for p in CP for v in (round(12.37 + p.x/KX, 6), round(51.34 + p.y/KY, 6))]; stat["canopies at stops"] = len(CP)
stat["outlines that are no houses"] = len(hide)//2
(ROOT / "public/stops.json").write_text(json.dumps({"stops": out, "roofs": roofs, "hide": hide, "canopy": canopy}, separators=(",", ":"), ensure_ascii=False)); print(dict(stat), "kB", (ROOT / "public/stops.json").stat().st_size//1000)
