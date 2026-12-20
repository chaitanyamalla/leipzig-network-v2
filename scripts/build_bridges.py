#!/usr/bin/env python3
"""Build public/bridges.json: Leipzig's bridges as 3D pieces for the page, from OpenStreetMap.

For every bridge (tram, railway, road, path) we estimate the deck height from what it crosses:
a railway below ~7 m, a road ~6 m, a river or canal ~3.5 m, a stream ~2 m. From each end of a
bridge we follow the connected tracks/roads outward and build a ramp (the embankment) down to
the ground, along the real track geometry. Two bridges close together on the same line are joined
by a straight slope instead of dipping down and up again.

Output items: {"k": kind, "b": 1 deck / 0 ramp, "w": width m, "p": [[lon, lat, z], ...]}
Usage: build_bridges.py city.osm.pbf scripts/leipzig_boundary.json public/bridges.json
"""
import json, math, sys
from collections import defaultdict
import osmium

ROADS = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
         "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street",
         "service", "road", "busway"}
PATHS = {"footway", "cycleway", "path", "pedestrian", "bridleway", "track"}
ROAD_W = {"motorway": 12, "trunk": 12, "primary": 12, "secondary": 10, "tertiary": 9, "unclassified": 7,
          "residential": 7, "living_street": 6, "service": 5, "road": 7, "busway": 7}
KIND_W = {"tram": 3.0, "rail": 4.4, "path": 3.2}
GRADE = {"tram": 0.06, "rail": 0.03, "road": 0.06, "path": 0.08}
MAXRAMP = {"tram": 110, "rail": 200, "road": 120, "path": 60}
WATERWAYS_BIG = {"river", "canal"}
WATERWAYS_SMALL = {"stream", "ditch", "drain"}
LAT0, LON0 = 51.34, 12.37
KY = 110574.0
KX = 111320.0 * math.cos(math.radians(LAT0))


def xy(lon, lat):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def kind_of(t):
    rw, hw = t.get("railway"), t.get("highway")
    if rw == "tram": return "tram"
    if rw in ("rail", "light_rail"): return "rail"
    if hw in ROADS: return "road"
    if hw in PATHS: return "path"
    return None


class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__(); self.ways = []; self.water = []
    def way(self, w):
        t = w.tags
        k = kind_of(t)
        ww = t.get("waterway")
        is_area_water = (t.get("natural") == "water" or ww == "riverbank" or t.get("landuse") in ("reservoir", "basin"))
        if not k and ww not in WATERWAYS_BIG | WATERWAYS_SMALL and not is_area_water:
            return
        try:
            pts = [(n.lon, n.lat) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if len(pts) < 2: return
        if k:
            if t.get("railway") in ("rail", "light_rail") and t.get("service") in ("yard", "siding", "spur") and t.get("bridge") in (None, "no"):
                pass   # still part of the graph
            self.ways.append({"id": w.id, "k": k, "n": [n.ref for n in w.nodes], "p": pts,
                              "bridge": t.get("bridge") not in (None, "no"), "tunnel": t.get("tunnel") not in (None, "no"),
                              "viaduct": t.get("bridge") == "viaduct", "layer": t.get("layer"),
                              "hw": t.get("highway"), "width": t.get("width"), "lanes": t.get("lanes"),
                              "cut": t.get("cutting") not in (None, "no") or (t.get("layer") or "0").lstrip("-").isdigit() and int(t.get("layer") or 0) < 0
                                     or t.get("tunnel") not in (None, "no"),
                              "emb": t.get("embankment") not in (None, "no")})
        else:
            big = ww in WATERWAYS_BIG or is_area_water
            self.water.append({"p": pts, "big": big, "line": bool(ww) and ww != "riverbank", "ww": ww, "width": t.get("width")})


def seg_inter(a, b, c, d):
    """proper intersection of segments ab and cd (2D)"""
    def cr(o, p, q): return (p[0]-o[0])*(q[1]-o[1]) - (p[1]-o[1])*(q[0]-o[0])
    d1, d2, d3, d4 = cr(c, d, a), cr(c, d, b), cr(a, b, c), cr(a, b, d)
    return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0)


def xsect(a, b, c, d):
    """intersection point of lines ab, cd and the fraction along cd"""
    r = (b[0]-a[0], b[1]-a[1]); q = (d[0]-c[0], d[1]-c[1])
    den = r[0]*q[1] - r[1]*q[0] or 1e-9
    u = ((c[0]-a[0])*r[1] - (c[1]-a[1])*r[0])/den
    return (c[0] + q[0]*u, c[1] + q[1]*u, u)


def inside(pt, ring):
    x, y = pt; ins = False
    for i in range(len(ring)):
        x1, y1 = ring[i]; x2, y2 = ring[i-1]
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/(y2-y1) + x1: ins = not ins
    return ins


def plen(P):
    return sum(math.dist(P[i], P[i+1]) for i in range(len(P)-1))


def simplify(P, Z, tol=0.25):
    """Douglas-Peucker on xy, keeping z of kept points"""
    if len(P) < 3: return P, Z
    keep = [False]*len(P); keep[0] = keep[-1] = True
    st = [(0, len(P)-1)]
    while st:
        i, j = st.pop()
        ax, ay = P[i]; bx, by = P[j]; L = math.hypot(bx-ax, by-ay) or 1e-9
        best, bi = -1, -1
        for k in range(i+1, j):
            d = abs((bx-ax)*(ay-P[k][1]) - (ax-P[k][0])*(by-ay))/L
            dz = abs(Z[k] - (Z[i] + (Z[j]-Z[i])*(k-i)/(j-i)))*4
            d = max(d, dz)
            if d > best: best, bi = d, k
        if best > tol: keep[bi] = True; st += [(i, bi), (bi, j)]
    return [P[k] for k in range(len(P)) if keep[k]], [Z[k] for k in range(len(P)) if keep[k]]


def main():
    pbf, bnd, out = sys.argv[1:4]
    ring = json.load(open(bnd))
    bx0 = min(p[0] for p in ring) - 0.01; bx1 = max(p[0] for p in ring) + 0.01
    by0 = min(p[1] for p in ring) - 0.01; by1 = max(p[1] for p in ring) + 0.01
    h = H(); h.apply_file(pbf, locations=True)
    ways = [w for w in h.ways if any(bx0 < x < bx1 and by0 < y < by1 for x, y in w["p"])]
    water = [w for w in h.water if any(bx0 < x < bx1 and by0 < y < by1 for x, y in w["p"])]
    for w in ways: w["xy"] = [xy(*p) for p in w["p"]]
    for w in water: w["xy"] = [xy(*p) for p in w["p"]]
    print("ways", len(ways), "bridges", sum(w["bridge"] for w in ways), "water", len(water))

    # ---- chains of bridge ways (same kind, joined end to end)
    bw = [w for w in ways if w["bridge"] and not w["tunnel"]]
    ends = defaultdict(list)
    for i, w in enumerate(bw):
        ends[(w["k"], w["n"][0])].append(i); ends[(w["k"], w["n"][-1])].append(i)
    used = [False]*len(bw); chains = []
    for i in range(len(bw)):
        if used[i]: continue
        used[i] = True
        nodes, pts = list(bw[i]["n"]), list(bw[i]["xy"]); members = [i]
        for side in (1, 0):
            while True:
                end = nodes[-1] if side else nodes[0]
                cand = [j for j in ends[(bw[i]["k"], end)] if not used[j]]
                if len(cand) != 1 or len(ends[(bw[i]["k"], end)]) != 2: break
                j = cand[0]; used[j] = True; members.append(j)
                jn, jp = bw[j]["n"], bw[j]["xy"]
                if (jn[0] == end) == bool(side): addn, addp = jn[1:], jp[1:]
                else: addn, addp = jn[::-1][1:], jp[::-1][1:]
                if side: nodes += addn; pts += addp
                else: nodes = addn[::-1] + nodes; pts = addp[::-1] + pts
        chains.append({"k": bw[i]["k"], "nodes": nodes, "xy": pts, "members": [bw[m] for m in members]})
    print("chains", len(chains))

    nodeways = defaultdict(list)
    for w in ways:
        if not w["bridge"]:
            for n in (w["n"][0], w["n"][-1]): nodeways[(w["k"], n)].append(w)
            for n in w["n"][1:-1]: nodeways[(w["k"], n)].append(w)
    for ch in chains:
        ch["emb_app"] = any(w["emb"] for e in (ch["nodes"][0], ch["nodes"][-1]) for w in nodeways[(ch["k"], e)])

    # ---- what does each bridge cross? (grid of everything that is not itself a bridge)
    G = 60.0
    grid = defaultdict(list)
    def cells(a, b):
        x0, x1 = sorted((a[0], b[0])); y0, y1 = sorted((a[1], b[1]))
        for cx in range(int(math.floor(x0/G)), int(math.floor(x1/G))+1):
            for cy in range(int(math.floor(y0/G)), int(math.floor(y1/G))+1):
                yield (cx, cy)
    under = []
    for w in ways:
        if w["bridge"]: continue
        tag = {"rail": "rail", "tram": "road", "road": "road", "path": "path"}[w["k"]]
        if w["k"] == "road" and w["hw"] == "service": tag = "path"
        under.append((tag, w["xy"], set(w["n"]), w))
    for w in water:
        under.append(("water" if w["big"] else "stream", w["xy"], set(), None))
    for ui, (tag, P, ns, _) in enumerate(under):
        for s in range(len(P)-1):
            for c in cells(P[s], P[s+1]): grid[c].append((ui, s))
    RANK = {"rail": 7.0, "road": 6.0, "path": 4.2, "water": 3.5, "stream": 2.2}
    for ch in chains:
        P = ch["xy"]; nodes = set(ch["nodes"]); best = 0.0; seen = set(); tags = set(); ch["unders"] = []
        for s in range(len(P)-1):
            for c in cells(P[s], P[s+1]):
                for ui, us in grid.get(c, ()):
                    if (ui, us) in seen: continue
                    seen.add((ui, us))
                    tag, Q, ns, uw = under[ui]
                    if ns & nodes: continue
                    if seg_inter(P[s], P[s+1], Q[us], Q[us+1]):
                        best = max(best, RANK[tag]); tags.add(tag)
                        if uw is not None: ch["unders"].append((uw, us, xsect(P[s], P[s+1], Q[us], Q[us+1])))
        L = plen(P)
        if best == 0: best = 6.0 if any(m["viaduct"] for m in ch["members"]) or L > 120 else 2.5
        # Leipzig is flat: rivers run in channels below the streets, so a bridge over water only
        # sits at road level - unless the line comes on an embankment. Where what passes below lies
        # in a cutting (OSM cutting=yes / layer<0 / underpass), the bridge stays at road level too
        # and the line below goes down into a trench instead.
        emb = any(m["emb"] for m in ch["members"]) or ch.get("emb_app")
        ch["mode"] = "raised"
        if tags and tags <= {"water", "stream", "path"} and not emb and not any(m["viaduct"] for m in ch["members"]):
            # over water or a footpath underpass: the bridge stays at road level
            ch["mode"] = "flush"
        elif any(uw["cut"] and uw["k"] in ("rail", "tram", "road") for uw, _, _ in ch["unders"]) and not emb:
            ch["mode"] = "flush"; ch["cut"] = True
        try: lay = max(int(m["layer"] or 1) for m in ch["members"])
        except ValueError: lay = 1
        if lay >= 2: best += 4.5*(lay-1)
        if ch["k"] == "path": best = min(best, 7.5)
        ch["h"] = 0.35 if ch["mode"] == "flush" else round(min(best, 16.0), 1)
        m0 = ch["members"][0]
        if ch["k"] == "road":
            w = ROAD_W.get((m0["hw"] or "").replace("_link", ""), 7)
            try: w = float(str(m0["width"]).split()[0]) if m0["width"] else (float(m0["lanes"])*3.2 + 1.5 if m0["lanes"] else w)
            except ValueError: pass
            ch["w"] = max(4.0, min(w, 24.0))
        else: ch["w"] = KIND_W[ch["k"]]
        ch["len"] = L

    # ---- ramps / links along the real lines
    adj = defaultdict(list)          # (kind, node) -> [(way, at index)]
    for w in ways:
        if w["tunnel"]: continue
        for i, n in enumerate(w["n"]): adj[(w["k"], n)].append((w, i))
    chain_at = {}
    for ci, ch in enumerate(chains):
        for n in (ch["nodes"][0], ch["nodes"][-1]): chain_at[(ch["k"], n)] = ci
    chain_nodes = [set(ch["nodes"]) for ch in chains]
    items = []
    for ci, ch in enumerate(chains):
        items.append({"k": ch["k"], "b": 1, "w": ch["w"], "xy": ch["xy"], "z": [ch["h"]]*len(ch["xy"])})
    linked = set()
    USED = set()                      # (way id, segment index) already drawn as ramp / trench

    def walk(ci, end_i):
        ch = chains[ci]; k = ch["k"]
        start = ch["nodes"][0 if end_i == 0 else -1]
        prev_dir = (math.atan2(ch["xy"][0][1]-ch["xy"][1][1], ch["xy"][0][0]-ch["xy"][1][0]) if end_i == 0 else
                    math.atan2(ch["xy"][-1][1]-ch["xy"][-2][1], ch["xy"][-1][0]-ch["xy"][-2][0]))
        L1 = min(ch["h"]/GRADE[k], MAXRAMP[k])
        search = L1 + MAXRAMP[k]
        branches = []
        for w, i in adj[(k, start)]:
            if w["bridge"] and set(w["n"]) <= chain_nodes[ci]: continue
            for dirn in (1, -1):
                j = i + dirn
                if not 0 <= j < len(w["n"]): continue
                d0 = math.atan2(w["xy"][j][1]-w["xy"][i][1], w["xy"][j][0]-w["xy"][i][0])
                if abs((d0 - prev_dir + math.pi) % (2*math.pi) - math.pi) > 1.2: continue
                branches.append((w, i, dirn))
        for w, i, dirn in branches[:3]:
            pts = [w["xy"][i]]; segs = []; dist = 0.0; cw, cidx, cd = w, i, dirn; hit = None; visited = {(w["id"], i)}
            while dist < search:
                j = cidx + cd
                if not 0 <= j < len(cw["n"]):
                    # continue on the straightest way at this node
                    node = cw["n"][cidx]
                    if (k, node) in chain_at and chain_at[(k, node)] != ci: hit = chain_at[(k, node)]; break
                    hd = math.atan2(pts[-1][1]-pts[-2][1], pts[-1][0]-pts[-2][0]) if len(pts) > 1 else prev_dir
                    best = None
                    for w2, i2 in adj[(k, node)]:
                        for d2 in (1, -1):
                            j2 = i2 + d2
                            if not 0 <= j2 < len(w2["n"]) or (w2["id"], j2) in visited: continue
                            a = math.atan2(w2["xy"][j2][1]-w2["xy"][i2][1], w2["xy"][j2][0]-w2["xy"][i2][0])
                            dev = abs((a - hd + math.pi) % (2*math.pi) - math.pi)
                            if dev < 0.6 and (best is None or dev < best[0]): best = (dev, w2, i2, d2)
                    if not best: break
                    _, cw, cidx, cd = best; continue
                node = cw["n"][j]
                if cw["bridge"] and (k, node) in chain_at and chain_at[(k, node)] != ci:
                    pts.append(cw["xy"][j]); segs.append((cw["id"], min(cidx, j))); hit = chain_at[(k, node)]; break
                if cw["bridge"]: break                 # ran onto some other bridge piece
                visited.add((cw["id"], j)); segs.append((cw["id"], min(cidx, j)))
                dist += math.dist(pts[-1], cw["xy"][j]); pts.append(cw["xy"][j]); cidx = j
                if (k, node) in chain_at and chain_at[(k, node)] != ci: hit = chain_at[(k, node)]; break
            if len(pts) < 2: continue
            cum = [0.0]
            for a, b in zip(pts, pts[1:]): cum.append(cum[-1] + math.dist(a, b))
            if hit is not None:
                ch2 = chains[hit]; L2 = min(ch2["h"]/GRADE[k], MAXRAMP[k])
                if cum[-1] <= L1 + L2:
                    key = (min(ci, hit), max(ci, hit))
                    if key in linked: continue
                    linked.add(key)
                    z = [ch["h"] + (ch2["h"] - ch["h"])*c/max(cum[-1], 1e-6) for c in cum]
                    USED.update(segs)
                    items.append({"k": k, "b": 0, "w": ch["w"], "xy": pts, "z": z}); continue
            # plain ramp: cut at L1
            P, Z = [pts[0]], [ch["h"]]
            for si, (a, b, c0, c1) in enumerate(zip(pts, pts[1:], cum, cum[1:])):
                if c1 >= L1:
                    t = (L1 - c0)/max(c1 - c0, 1e-6)
                    P.append((a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t)); Z.append(0.0); break
                P.append(b); Z.append(ch["h"]*(1 - c1/L1)); USED.add(segs[si])
            else:
                Z[-1] = 0.0
            if len(P) >= 2: items.append({"k": k, "b": 0, "w": ch["w"], "xy": P, "z": Z})

    for ci, ch in enumerate(chains):
        if ch["k"] == "path" and ch["len"] < 8: continue
        if ch["mode"] == "flush": continue          # at road level: no ramps
        walk(ci, 0); walk(ci, 1)

    # ---- trenches: the line below a road-level bridge goes down into a cutting
    def trace(w, i, dirn, maxlen):
        pts = []; dist = 0.0; cw, cidx, cd = w, i, dirn; visited = {(w["id"], i)}; k = w["k"]
        pts.append(cw["xy"][cidx])
        while dist < maxlen:
            j = cidx + cd
            if not 0 <= j < len(cw["n"]):
                node = cw["n"][cidx]
                hd = math.atan2(pts[-1][1]-pts[-2][1], pts[-1][0]-pts[-2][0]) if len(pts) > 1 else None
                best = None
                for w2, i2 in adj[(k, node)]:
                    for d2 in (1, -1):
                        j2 = i2 + d2
                        if not 0 <= j2 < len(w2["n"]) or (w2["id"], j2) in visited or w2 is cw: continue
                        a = math.atan2(w2["xy"][j2][1]-w2["xy"][i2][1], w2["xy"][j2][0]-w2["xy"][i2][0])
                        dev = 0 if hd is None else abs((a - hd + math.pi) % (2*math.pi) - math.pi)
                        if dev < 0.6 and (best is None or dev < best[0]): best = (dev, w2, i2, d2)
                if not best: break
                _, cw, cidx, cd = best; continue
            visited.add((cw["id"], j)); USED.add((cw["id"], min(cidx, j)))
            dist += math.dist(pts[-1], cw["xy"][j]); pts.append(cw["xy"][j]); cidx = j
        return pts
    done_cut = set()
    DEPTH = {"rail": 6.8, "tram": 5.8, "road": 5.8}
    for ch in chains:
        if not ch.get("cut"): continue
        for uw, us, (cx, cy, _) in ch["unders"]:
            if uw["k"] not in DEPTH or not uw["cut"] or (uw["id"], ch["nodes"][0]) in done_cut: continue
            done_cut.add((uw["id"], ch["nodes"][0]))
            d = DEPTH[uw["k"]]; flat = ch["w"]/2 + 8; ramp = min(d/GRADE[uw["k"]], MAXRAMP[uw["k"]])
            fwd = trace(uw, us + 1, 1, flat + ramp); back = trace(uw, us, -1, flat + ramp)
            line = back[::-1] + [(cx, cy)] + fwd
            USED.add((uw["id"], us))
            # distance of each point from the crossing
            cum = [0.0]
            for a, b in zip(line, line[1:]): cum.append(cum[-1] + math.dist(a, b))
            c0 = cum[len(back)]
            z = [-d*max(0.0, min(1.0, (flat + ramp - abs(c - c0))/ramp)) for c in cum]
            w = KIND_W.get(uw["k"], 7.0) if uw["k"] != "road" else ROAD_W.get((uw["hw"] or "").replace("_link", ""), 7)
            items.append({"k": uw["k"], "b": 2, "w": w, "xy": line, "z": z})

    # ---- surroundings: nearby roads/tracks at ground level (b=3) and the river channel under bridges (b=4)
    CG = 30.0; near = set()
    for it in items:
        for x, y in it["xy"]: near.add((int(math.floor(x/CG)), int(math.floor(y/CG))))
    def is_near(x, y, r=2):
        cx, cy = int(math.floor(x/CG)), int(math.floor(y/CG))
        return any((cx+i, cy+j) in near for i in range(-r, r+1) for j in range(-r, r+1))
    ctx = 0
    for w in ways:
        if w["bridge"] or w["tunnel"]: continue
        if w["k"] == "path" and not w["hw"] in ("footway", "cycleway", "path", "pedestrian"): continue
        if w["k"] == "road" and w["hw"] in ("track",): continue
        run = []
        def flush():
            global_ctx = None
            if len(run) >= 2:
                if w["k"] == "road":
                    wd = ROAD_W.get((w["hw"] or "").replace("_link", ""), 7)
                    try: wd = float(str(w["width"]).split()[0]) if w["width"] else wd
                    except ValueError: pass
                else: wd = KIND_W[w["k"]]
                items.append({"k": w["k"], "b": 3, "w": max(2.5, min(wd, 24.0)), "xy": list(run), "z": [0.0]*len(run)})
        for i in range(len(w["xy"]) - 1):
            a, b = w["xy"][i], w["xy"][i+1]
            mx, my = (a[0]+b[0])/2, (a[1]+b[1])/2
            ok = (w["id"], i) not in USED and is_near(mx, my, 2 if w["k"] != "path" else 1)
            if ok:
                if not run: run.append(a)
                run.append(b)
            else:
                flush(); run = []
        flush()
    # river channels under the bridges (only waterway lines crossing a bridge)
    WW_W = {"river": 16.0, "canal": 12.0, "stream": 3.5, "ditch": 2.5, "drain": 2.5}
    bridge_pts = defaultdict(list)
    for it in items:
        if it["b"] == 1:
            for x, y in it["xy"]: bridge_pts[(int(x//CG), int(y//CG))].append((x, y))
    for wl in water:
        if not wl["line"]: continue
        wd = WW_W.get(wl["ww"], 4.0)
        try: wd = float(str(wl["width"]).split()[0]) if wl["width"] else wd
        except ValueError: pass
        depth = 1.8 if wd >= 8 else 1.1
        run = []
        def fl2():
            if len(run) >= 2: items.append({"k": "water", "b": 4, "w": min(wd, 40.0), "xy": list(run), "z": [-depth]*len(run)})
        P = wl["xy"]
        # densify long segments so the channel only covers the stretch near bridges
        Q = [P[0]]
        for a, b in zip(P, P[1:]):
            n = max(1, int(math.dist(a, b)//10))
            for k in range(1, n+1): Q.append((a[0] + (b[0]-a[0])*k/n, a[1] + (b[1]-a[1])*k/n))
        for i in range(len(Q) - 1):
            a, b = Q[i], Q[i+1]; mx, my = (a[0]+b[0])/2, (a[1]+b[1])/2
            cx, cy = int(mx//CG), int(my//CG)
            ok = any(math.dist((mx, my), q) < 45 + wd/2 for i2 in (-2, -1, 0, 1, 2) for j2 in (-2, -1, 0, 1, 2) for q in bridge_pts.get((cx+i2, cy+j2), ()))
            if ok:
                if not run: run.append(a)
                run.append(b)
            else:
                fl2(); run = []
        fl2()

    # ---- output (inside the city only)
    ringxy = [xy(*p) for p in ring]
    res = []
    for it in items:
        if it["b"] == 1 and it["k"] == "path" and plen(it["xy"]) < 8: continue
        mid = it["xy"][len(it["xy"])//2]
        if not inside(mid, ringxy): continue
        P, Z = simplify(it["xy"], it["z"])
        res.append({"k": it["k"], "b": it["b"], "w": round(it["w"], 1),
                    "p": [[round(x/KX + LON0, 7), round(y/KY + LAT0, 7), round(z, 2)] for (x, y), z in zip(P, Z)]})
    json.dump({"source": "OpenStreetMap contributors (ODbL); heights estimated", "items": res},
              open(out, "w"), separators=(",", ":"))
    from collections import Counter
    print(out, len(res), Counter((r["k"], r["b"]) for r in res))
    print("modes", Counter((c["k"], c["mode"], bool(c.get("cut"))) for c in chains))
    for name, (lo, la) in {"Sportforum Sued": (12.3489, 51.3394), "Clarapark": (12.3560, 51.3305)}.items():
        px, py = xy(lo, la)
        near = [c for c in chains if min(math.dist((px, py), q) for q in c["xy"]) < 500]
        print(name, [(c["k"], c["mode"], c["h"], [ (uw["k"], uw["cut"]) for uw, _, _ in c["unders"]][:3]) for c in near][:25])


if __name__ == "__main__":
    main()
