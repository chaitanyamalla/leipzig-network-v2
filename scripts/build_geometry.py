#!/usr/bin/env python3
"""Route stop pairs along OSM geometry and merge into public/data.json.

Trams: A* on the OSM tram-track graph (data/osm_tram_city.json from Overpass).
S-Bahn: A* on the OSM rail graph (data/osm_rail_city.json), if present.
Buses: OSRM driving routes, cached in data/bus_segments_cache.json
       (1 request/sec, public demo server fair use).

Only pairs with both stops inside MARGIN box are routed; outside the
visible model area the frontend falls back to straight lines.
"""
import heapq, json, math, time, urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MARGIN = (12.2366, 51.2381, 12.5425, 51.4482)

def hav(a, b):
    R = 6371000.0
    p1, p2 = math.radians(a[1]), math.radians(b[1])
    dp = math.radians(b[1]-a[1]); dl = math.radians(b[0]-a[0])
    h = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(h))

def to_xy(p, ref=(12.38, 51.34)):
    return ((p[0]-ref[0])*111320*math.cos(math.radians(ref[1])),
            (p[1]-ref[1])*110540)

class Graph:
    """Undirected track graph from Overpass ways with geometry."""
    def __init__(self, path):
        data = json.loads(Path(path).read_text())
        self.adj = defaultdict(list)
        self.coord = {}
        self.segments = []  # (u, v)
        for el in data["elements"]:
            nodes, geom = el.get("nodes", []), el.get("geometry", [])
            for nid, g in zip(nodes, geom):
                self.coord[nid] = (g["lon"], g["lat"])
            for u, v in zip(nodes, nodes[1:]):
                if u == v:
                    continue
                d = hav(self.coord[u], self.coord[v])
                self.adj[u].append((v, d)); self.adj[v].append((u, d))
                self.segments.append((u, v))
        # grid index over segments for snapping
        self.grid = defaultdict(list)
        for i, (u, v) in enumerate(self.segments):
            for p in (self.coord[u], self.coord[v]):
                self.grid[(int(p[0]/0.004), int(p[1]/0.004))].append(i)
        print(path, "nodes", len(self.coord), "segments", len(self.segments))

    def snap(self, p):
        """Closest point on any segment: (seg_idx, frac, point, dist_m)."""
        cx, cy = int(p[0]/0.004), int(p[1]/0.004)
        px, py = to_xy(p)
        best = None
        for ring in range(0, 6):
            cand = set()
            for dx in range(-ring, ring+1):
                for dy in range(-ring, ring+1):
                    if max(abs(dx), abs(dy)) == ring:
                        cand.update(self.grid.get((cx+dx, cy+dy), []))
            for i in cand:
                u, v = self.segments[i]
                ax, ay = to_xy(self.coord[u]); bx, by = to_xy(self.coord[v])
                dx, dy = bx-ax, by-ay
                L2 = dx*dx + dy*dy
                f = 0 if L2 == 0 else max(0, min(1, ((px-ax)*dx + (py-ay)*dy)/L2))
                qx, qy = ax + f*dx, ay + f*dy
                dist = math.hypot(px-qx, py-qy)
                if best is None or dist < best[3]:
                    lon = self.coord[u][0] + f*(self.coord[v][0]-self.coord[u][0])
                    lat = self.coord[u][1] + f*(self.coord[v][1]-self.coord[u][1])
                    best = (i, f, (lon, lat), dist)
            if best and best[3] < ring*300:
                break
        return best

    def route(self, a, b):
        """Polyline a -> b along track, or None."""
        sa, sb = self.snap(a), self.snap(b)
        if not sa or not sb or sa[3] > 250 or sb[3] > 250:
            return None
        ua, va = self.segments[sa[0]]; ub, vb = self.segments[sb[0]]
        # A* multi-source from both ends of the start segment
        dist = {}; prev = {}; pq = []
        for node, cost in ((ua, sa[1]*hav(self.coord[ua], self.coord[va])),
                           (va, (1-sa[1])*hav(self.coord[ua], self.coord[va]))):
            if cost < dist.get(node, 1e18):
                dist[node] = cost
                heapq.heappush(pq, (cost + hav(self.coord[node], b), cost, node))
        goals = {ub: sb[1]*hav(self.coord[ub], self.coord[vb]),
                 vb: (1-sb[1])*hav(self.coord[ub], self.coord[vb])}
        found = None
        while pq:
            _, d, node = heapq.heappop(pq)
            if d > dist.get(node, 1e18):
                continue
            if node in goals:
                # may still improve via other goal; check bound
                if found is None or d + goals[node] < found[0]:
                    found = (d + goals[node], node)
                if pq and pq[0][0] >= found[0]:
                    break
                continue
            for nbr, w in self.adj[node]:
                nd = d + w
                if nd < dist.get(nbr, 1e18):
                    dist[nbr] = nd; prev[nbr] = node
                    heapq.heappush(pq, (nd + hav(self.coord[nbr], b), nd, nbr))
        if not found:
            return None
        node = found[1]; path = [node]
        while node in prev:
            node = prev[node]; path.append(node)
        path.reverse()
        pts = [a, sa[2]] + [self.coord[n] for n in path] + [sb[2], b]
        return pts

def simplify(pts, tol_m=4.0):
    if len(pts) <= 2:
        return pts
    xy = [to_xy(p) for p in pts]
    keep = [False]*len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts)-1)]
    while stack:
        i, j = stack.pop()
        ax, ay = xy[i]; bx, by = xy[j]
        dx, dy = bx-ax, by-ay; L = math.hypot(dx, dy) or 1
        worst, wi = tol_m, -1
        for k in range(i+1, j):
            d = abs((xy[k][0]-ax)*dy - (xy[k][1]-ay)*dx)/L
            if d > worst:
                worst, wi = d, k
        if wi > 0:
            keep[wi] = True; stack += [(i, wi), (wi, j)]
    return [p for p, k in zip(pts, keep) if k]

def poly_len(pts):
    return sum(hav(a, b) for a, b in zip(pts, pts[1:]))

def key(a, b):
    return f"{a[0]:.5f},{a[1]:.5f}>{b[0]:.5f},{b[1]:.5f}"

def inbox(p):
    return MARGIN[0] <= p[0] <= MARGIN[2] and MARGIN[1] <= p[1] <= MARGIN[3]

def osrm_route(a, b):
    url = (f"https://router.project-osrm.org/route/v1/driving/"
           f"{a[0]},{a[1]};{b[0]},{b[1]}?overview=full&geometries=geojson")
    req = urllib.request.Request(url, headers={"User-Agent": "leipzig-replay-mvp/0.2"})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.load(r)
    if d.get("code") != "Ok" or not d.get("routes"):
        return None
    return [tuple(c) for c in d["routes"][0]["geometry"]["coordinates"]]

def main():
    data = json.loads((ROOT/"public/data.json").read_text())
    pairs = {}  # (type, a, b) -> count
    for tr in data["trips"]:
        typ = data["routes"][tr["route"]]["type"]
        for s1, s2 in zip(tr["stops"], tr["stops"][1:]):
            a, b = (s1[2], s1[3]), (s2[2], s2[3])
            if inbox(a) and inbox(b) and a != b:
                pairs[(typ, a, b)] = pairs.get((typ, a, b), 0) + 1
    print("pairs to route:", len(pairs))

    tram = Graph(ROOT/"data/osm_tram_city.json")
    rail_path = ROOT/"data/osm_rail_city.json"
    rail = Graph(rail_path) if rail_path.exists() and rail_path.stat().st_size > 1000 else None

    cache_path = ROOT/"data/bus_segments_cache.json"
    bus_cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}

    segments = {}
    stats = defaultdict(lambda: [0, 0])  # type -> [routed, fallback]
    for (typ, a, b), _ in sorted(pairs.items()):
        pts = None
        if typ == 0:
            pts = tram.route(a, b)
        elif typ == 2 and rail:
            pts = rail.route(a, b)
        elif typ == 3:
            k = key(a, b)
            if k in bus_cache:
                pts = [tuple(c) for c in bus_cache[k]] if bus_cache[k] else None
            else:
                try:
                    pts = osrm_route(a, b)
                except Exception as e:
                    print("osrm fail", k, e); pts = None
                bus_cache[k] = pts
                cache_path.write_text(json.dumps(bus_cache))
                time.sleep(1.05)  # OSRM demo server fair use
        straight = hav(a, b)
        if pts and straight > 30 and not (0.75*straight <= poly_len(pts) <= 2.6*straight):
            pts = None  # implausible detour / shortcut: keep straight line
        if pts:
            pts = simplify(pts)
            segments[key(a, b)] = [[round(x, 5), round(y, 5)] for x, y in pts]
            stats[typ][0] += 1
        else:
            stats[typ][1] += 1
    for typ, (ok, fb) in sorted(stats.items()):
        print(f"type {typ}: routed {ok}, straight fallback {fb}")

    data["segments"] = segments
    data["meta"]["note"] = ("Scheduled positions interpolated along OpenStreetMap "
                            "track/road geometry; not GPS.")
    data["meta"]["geometry"] = {str(t): {"routed": v[0], "fallback": v[1]}
                                for t, v in stats.items()}
    (ROOT/"public/data.json").write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print("data.json MB:", round((ROOT/"public/data.json").stat().st_size/1e6, 2),
          "segments:", len(segments))

if __name__ == "__main__":
    main()
