#!/usr/bin/env python3
"""Re-route tram and S-Bahn stop-to-stop sections on OSM track geometry and
retry bus sections that fell back to straight lines. Works on the compact
public/data.json (trips reference stopIndex) and only replaces segments.

Fixes over build_geometry.py:
  * Turn-constrained A* (state = directed track edge): a vehicle may not turn
    more than MAX_TURN degrees at a node, so paths can no longer enter a
    junction and reverse onto another branch (the "cut corner" shapes).
  * Stops snap to track within MAX_SNAP m (was 250 m of straight connector).
  * If a constrained route is implausible, the old routed geometry is kept;
    straight lines are only used when nothing else exists.

Downloads OSM tram/rail ways from Overpass into data/ (cached).
Writes public/data.json and build/reroute_report.json.
"""
import heapq, json, math, sys, time, urllib.parse, urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BBOX = (51.2381, 12.2366, 51.4482, 12.5425)          # S, W, N, E
MAX_TURN = 70.0
MAX_SNAP = 120.0
SWITCH_PENALTY = 45.0      # metres: changing track at a switch must be worth it
SNAP_RANK_PENALTY = 25.0   # metres: prefer the track nearest each platform
OVERPASS = ["https://overpass-api.de/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter"]
QUERIES = {
    "osm_tram_city.json": 'way["railway"="tram"]({s},{w},{n},{e});',
    "osm_rail_city.json": 'way["railway"~"^(rail|light_rail)$"]["service"!~"^(yard|siding|spur)$"]({s},{w},{n},{e});',
}


def hav(a, b):
    R = 6371000.0
    p1, p2 = math.radians(a[1]), math.radians(b[1])
    dp = math.radians(b[1]-a[1]); dl = math.radians(b[0]-a[0])
    h = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(h))


def to_xy(p, ref=(12.38, 51.34)):
    return ((p[0]-ref[0])*111320*math.cos(math.radians(ref[1])), (p[1]-ref[1])*110540)


def deflection(a, b, c):
    """Turn angle in degrees at b when going a -> b -> c (0 = straight on)."""
    ax, ay = to_xy(a); bx, by = to_xy(b); cx, cy = to_xy(c)
    v1 = (bx-ax, by-ay); v2 = (cx-bx, cy-by)
    n1, n2 = math.hypot(*v1), math.hypot(*v2)
    if n1 < 0.05 or n2 < 0.05:
        return 0.0
    cos = max(-1.0, min(1.0, (v1[0]*v2[0] + v1[1]*v2[1]) / (n1*n2)))
    return math.degrees(math.acos(cos))


def fetch_osm(name):
    path = ROOT/"data"/name
    if path.exists() and path.stat().st_size > 1000:
        return path
    path.parent.mkdir(exist_ok=True)
    s, w, n, e = BBOX
    q = "[out:json][timeout:300];" + QUERIES[name].format(s=s, w=w, n=n, e=e) + "out body geom;"
    body = urllib.parse.urlencode({"data": q}).encode()
    for attempt in range(6):
        url = OVERPASS[attempt % len(OVERPASS)]
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "leipzig-network-replay/1.0"})
            with urllib.request.urlopen(req, timeout=360) as r:
                raw = r.read()
            json.loads(raw)
            path.write_bytes(raw)
            print("downloaded", name, len(raw)//1024, "KB from", url)
            return path
        except Exception as ex:
            print("overpass failed", url, ex); time.sleep(20)
    sys.exit("could not download " + name)


class Graph:
    def __init__(self, path):
        data = json.loads(Path(path).read_text())
        self.adj = defaultdict(list); self.coord = {}; self.segments = []; self.seg_way = []
        for wi, el in enumerate(data["elements"]):
            nodes, geom = el.get("nodes", []), el.get("geometry", [])
            for nid, g in zip(nodes, geom):
                if g:
                    self.coord[nid] = (g["lon"], g["lat"])
            for u, v in zip(nodes, nodes[1:]):
                if u == v or u not in self.coord or v not in self.coord:
                    continue
                d = hav(self.coord[u], self.coord[v])
                self.adj[u].append((v, d, wi)); self.adj[v].append((u, d, wi))
                self.segments.append((u, v)); self.seg_way.append(wi)
        self.grid = defaultdict(list)
        for i, (u, v) in enumerate(self.segments):
            a, b = self.coord[u], self.coord[v]
            n = max(1, int(hav(a, b) / 150))
            for k in range(n + 1):           # index long segments along their length
                p = (a[0] + (b[0]-a[0])*k/n, a[1] + (b[1]-a[1])*k/n)
                self.grid[(int(p[0]/0.003), int(p[1]/0.003))].append(i)
        print(path.name, "nodes", len(self.coord), "segments", len(self.segments))

    def snap(self, p):
        c = self.snap_all(p)
        return c[0] if c else None

    def snap_all(self, p, n=3, slack=30.0):
        """Nearest points on up to n different track segments (opposite track, other branch)."""
        cx, cy = int(p[0]/0.003), int(p[1]/0.003)
        px, py = to_xy(p); found = []
        cand = set()
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                cand.update(self.grid.get((cx+dx, cy+dy), []))
        for i in cand:
            u, v = self.segments[i]
            ax, ay = to_xy(self.coord[u]); bx, by = to_xy(self.coord[v])
            dx, dy = bx-ax, by-ay; L2 = dx*dx + dy*dy
            f = 0 if L2 == 0 else max(0, min(1, ((px-ax)*dx + (py-ay)*dy)/L2))
            dist = math.hypot(px-(ax+f*dx), py-(ay+f*dy))
            if dist <= MAX_SNAP:
                lon = self.coord[u][0] + f*(self.coord[v][0]-self.coord[u][0])
                lat = self.coord[u][1] + f*(self.coord[v][1]-self.coord[u][1])
                found.append((i, f, (lon, lat), dist))
        found.sort(key=lambda c: c[3])
        out = []
        for c in found:
            if c[3] > found[0][3] + slack or len(out) >= n:
                break
            if all(hav(c[2], o[2]) > 2.0 for o in out):     # distinct places, not the same node twice
                out.append(c)
        return out

    def route(self, a, b, came_from=None, going_to=None):
        """Shortest turn-constrained route over the candidate snaps at both stops."""
        best = None
        for ra, sa in enumerate(self.snap_all(a)):
            for rb, sb in enumerate(self.snap_all(b)):
                r = self.route_between(a, b, sa, sb, came_from, going_to)
                if r:
                    cost = poly_len(r) + SNAP_RANK_PENALTY*(ra + rb)   # stay on the platform's own track
                    if best is None or cost < best[0]:
                        best = (cost, r)
        return best[1] if best else None

    def route_between(self, a, b, sa, sb, came_from=None, going_to=None):
        """came_from / going_to: unit travel directions (x, y) arriving at a and
        leaving b; trams can't reverse, so the path must leave a and reach b that way."""
        pa, pb = sa[2], sb[2]
        def along(p, q, d):      # does p -> q head roughly along direction d?
            if d is None: return True
            (px, py), (qx, qy) = to_xy(p), to_xy(q)
            vx, vy = qx - px, qy - py
            return math.hypot(vx, vy) < 0.5 or vx*d[0] + vy*d[1] > -0.2*math.hypot(vx, vy)
        if sa[0] == sb[0]:
            return [pa, pb]
        ua, va = self.segments[sa[0]]; ub, vb = self.segments[sb[0]]
        C = lambda n: pa if n == "A" else self.coord[n]
        best, prev, pq, tie = {}, {}, [], 0
        wa, wb = self.seg_way[sa[0]], self.seg_way[sb[0]]
        for n in (ua, va):
            if not along(pa, C(n), came_from):
                continue
            st = ("A", n, wa); d = hav(pa, C(n))
            best[st] = d; tie += 1; heapq.heappush(pq, (d + hav(C(n), pb), d, tie, st))
        found = None
        while pq:
            f, d, _, st = heapq.heappop(pq)
            if found and f >= found[0]:
                break
            if d > best.get(st, 1e18):
                continue
            p, u, wcur = st
            if u in (ub, vb):
                other = vb if u == ub else ub
                # continue along the goal segment toward pb (must not reverse)
                if (deflection(C(p), C(u), self.coord[other]) <= MAX_TURN or hav(C(u), pb) < 1) and along(C(u), pb, going_to):
                    tot = d + hav(C(u), pb) + (SWITCH_PENALTY if wb != wcur and len(self.adj[u]) > 2 else 0)
                    if not found or tot < found[0]:
                        found = (tot, st)
            junction = len(self.adj[u]) > 2
            for w, wt, wway in self.adj[u]:
                if w == p or deflection(C(p), C(u), self.coord[w]) > MAX_TURN:
                    continue
                ns, nd = (u, w, wway), d + wt + (SWITCH_PENALTY if junction and wway != wcur else 0)
                if nd < best.get(ns, 1e18):
                    best[ns] = nd; prev[ns] = st
                    tie += 1; heapq.heappush(pq, (nd + hav(self.coord[w], pb), nd, tie, ns))
        if not found:
            return None
        st, path = found[1], []
        while True:
            path.append(st[1])
            if st[0] == "A":
                break
            st = prev[st]
        path.reverse()
        return [pa] + [self.coord[n] for n in path] + [pb]


def simplify(pts, tol_m=2.0):
    if len(pts) <= 2:
        return pts
    xy = [to_xy(p) for p in pts]; keep = [False]*len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts)-1)]
    while stack:
        i, j = stack.pop(); ax, ay = xy[i]; bx, by = xy[j]
        dx, dy = bx-ax, by-ay; L = math.hypot(dx, dy) or 1; worst, wi = tol_m, -1
        for k in range(i+1, j):
            dd = abs((xy[k][0]-ax)*dy - (xy[k][1]-ay)*dx)/L
            if dd > worst:
                worst, wi = dd, k
        if wi > 0:
            keep[wi] = True; stack += [(i, wi), (wi, j)]
    out = [p for p, k in zip(pts, keep) if k]
    return [q for i, q in enumerate(out) if i == 0 or hav(q, out[i-1]) > 0.3]


def poly_len(pts):
    return sum(hav(a, b) for a, b in zip(pts, pts[1:]))


def key(a, b):
    return f"{a[0]:.5f},{a[1]:.5f}>{b[0]:.5f},{b[1]:.5f}"


def max_dev(p1, p2):
    """Largest distance from any vertex of p1 to polyline p2 (metres, approx)."""
    worst = 0
    xy2 = [to_xy(q) for q in p2]
    for p in p1:
        px, py = to_xy(p); best = 1e18
        for (ax, ay), (bx, by) in zip(xy2, xy2[1:]):
            dx, dy = bx-ax, by-ay; L2 = dx*dx + dy*dy
            f = 0 if L2 == 0 else max(0, min(1, ((px-ax)*dx + (py-ay)*dy)/L2))
            best = min(best, math.hypot(px-(ax+f*dx), py-(ay+f*dy)))
        worst = max(worst, best)
    return worst


def osrm_route(a, b):
    url = (f"https://router.project-osrm.org/route/v1/driving/"
           f"{a[0]},{a[1]};{b[0]},{b[1]}?overview=full&geometries=geojson")
    req = urllib.request.Request(url, headers={"User-Agent": "leipzig-network-replay/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.load(r)
    if d.get("code") != "Ok" or not d.get("routes"):
        return None
    return [tuple(c) for c in d["routes"][0]["geometry"]["coordinates"]]


def main():
    data = json.loads((ROOT/"public/data.json").read_text())
    idx = data["stopIndex"]; old = data["segments"]
    pairs, ctx = {}, defaultdict(lambda: [set(), set()])
    for tr in data["trips"]:
        typ = data["routes"][tr["route"]]["type"]
        P = [tuple(idx[s[2]][:2]) for s in tr["stops"]]
        for n in range(len(P) - 1):
            a, b = P[n], P[n+1]
            if a != b:
                pairs[(typ, a, b)] = True
                if n > 0 and P[n-1] != a: ctx[(a, b)][0].add(P[n-1])
                if n + 2 < len(P) and P[n+2] != b: ctx[(a, b)][1].add(P[n+2])
    def unit_dir(frm, to_list, reverse=False):
        """Common direction of travel (frm -> to, or to -> frm) if all neighbours agree."""
        vs = []
        for q in to_list:
            (x0, y0), (x1, y1) = to_xy(q if reverse else frm), to_xy(frm if reverse else q)
            L = math.hypot(x1 - x0, y1 - y0)
            if L > 20: vs.append(((x1 - x0)/L, (y1 - y0)/L))
        if not vs: return None
        sx, sy = sum(v[0] for v in vs), sum(v[1] for v in vs); L = math.hypot(sx, sy)
        if any(v[0]*sx + v[1]*sy < 0 for v in vs) or L == 0: return None
        return (sx/L, sy/L)
    rail_keys = {key(a, b) for (t, a, b) in pairs if t in (0, 2)}
    tram = Graph(fetch_osm("osm_tram_city.json"))
    rail = Graph(fetch_osm("osm_rail_city.json"))
    segs = dict(old)
    report = {"changed": [], "stats": defaultdict(lambda: defaultdict(int))}
    for (typ, a, b) in sorted(pairs, key=lambda q: (q[0] == 3, q)):
        k, rk = key(a, b), key(b, a)
        prev = old.get(k) or (list(reversed(old[rk])) if rk in old else None)
        straight = hav(a, b)
        stat = report["stats"][str(typ)]
        if typ in (0, 2):
            came = unit_dir(a, ctx[(a, b)][0], reverse=True)      # previous stop -> a
            going = unit_dir(b, ctx[(a, b)][1])                   # b -> next stop
            g = tram if typ == 0 else rail
            pts = g.route(a, b, came, going) or g.route(a, b)
            if pts and straight > 30 and not (0.8*straight <= poly_len(pts) <= 2.6*straight):
                stat["implausible"] += 1; pts = None
        elif typ == 3 and k in rail_keys:
            stat["shared_with_rail"] += 1      # same stop pair as a tram/S-Bahn: keep the track geometry
            continue
        elif typ == 3 and prev is None:
            try:
                pts = osrm_route(a, b); time.sleep(1.05)
            except Exception as ex:
                print("osrm fail", k, ex); pts = None
            if pts and straight > 30 and not (0.75*straight <= poly_len(pts) <= 2.6*straight):
                stat["implausible"] += 1; pts = None
        else:
            stat["kept"] += 1
            continue
        if pts and typ in (0, 2) and prev and len(prev) > 2 and poly_len(pts) > 1.3*poly_len(prev):
            stat["kept_shorter_old"] += 1; pts = None    # constrained detour; old routed path is likelier right
        if pts:
            pts = [[round(x, 5), round(y, 5)] for x, y in simplify(pts)]
            dev = max_dev(pts, prev) if prev else None
            segs[k] = pts
            stat["routed"] += 1
            if dev is None or dev > 12:
                stat["changed_gt12m"] += 1
                report["changed"].append({"type": typ, "key": k, "dev": None if dev is None else round(dev),
                                          "old": prev, "new": pts})
        else:
            stat["kept_old" if prev else "straight"] += 1
    geo = {}
    for (typ, a, b) in pairs:
        g = geo.setdefault(str(typ), {"routed": 0, "fallback": 0})
        g["routed" if (key(a, b) in segs or key(b, a) in segs) else "fallback"] += 1
    data["segments"] = segs
    data["meta"]["geometry"] = geo
    (ROOT/"public/data.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    (ROOT/"build").mkdir(exist_ok=True)
    (ROOT/"build/reroute_report.json").write_text(json.dumps(report, separators=(",", ":")))
    print(json.dumps(report["stats"], indent=1)); print("geometry:", geo)


if __name__ == "__main__":
    main()
