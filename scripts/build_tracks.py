"""Build public/tracks.json: Leipzig's tram tracks and the railway tracks the S-Bahn uses,
straight from OpenStreetMap, drawn like OpenRailwayMap (one continuous line per physical
track). The page draws these lines and snaps tram/S-Bahn paths onto them.

Inputs: Overpass-style JSON of ways with geometry (osm_from_pbf.py output).
Tram: main tracks, sidings, spurs and crossovers; no depot yards or test tracks.
Rail: only tracks our S-Bahn routes run on (at least half of the piece within 13 m of an
S-Bahn route in data.json). Tunnel tracks are marked "tunnel": the page doesn't draw them
(the City Tunnel is drawn dashed) but the trains follow them on the ramps.
Connected pieces are chained into long lines (no seams), points within 0.15 m of the line
are dropped, coordinates rounded to ~1 cm.

  python scripts/build_tracks.py --tram tram.json [--rail rail.json --data public/data.json] \
      --boundary scripts/leipzig_boundary.json --out public/tracks.json
"""
import argparse, json, math
from collections import defaultdict

SKIP_SERVICE = {"yard"}
SKIP_USAGE = {"test"}
TOL_M = 0.055
MARGIN_DEG = 0.055           # open regional view


def travel_dirs(path):
    """way id -> set of directions the S-Bahn route relations travel it (+1 along its nodes, -1 against).
    Each PTv2 relation lists its ways in travel order; a way's direction follows from the node it
    shares with the next (or previous) way."""
    d = json.load(open(path))
    nodes = {e["id"]: e.get("nodes") or [] for e in d["elements"] if e["type"] == "way"}
    out = defaultdict(set)
    for r in (e for e in d["elements"] if e["type"] == "route"):
        ws = [w for w in r["ways"] if len(nodes.get(w, ())) >= 2]
        for k, w in enumerate(ws):
            a, b = nodes[w][0], nodes[w][-1]
            nxt = nodes[ws[k + 1]] if k + 1 < len(ws) else None
            prv = nodes[ws[k - 1]] if k > 0 else None
            if nxt and b in (nxt[0], nxt[-1]) and a not in (nxt[0], nxt[-1]): out[w].add(1)
            elif nxt and a in (nxt[0], nxt[-1]) and b not in (nxt[0], nxt[-1]): out[w].add(-1)
            elif prv and a in (prv[0], prv[-1]) and b not in (prv[0], prv[-1]): out[w].add(1)
            elif prv and b in (prv[0], prv[-1]) and a not in (prv[0], prv[-1]): out[w].add(-1)
    return out


def ways_from(path, kinds=("tram",), tunnel=None, members=None, dirs=None):
    """tunnel=None: all ways; False: only above ground; True: only tunnel ways.
    members: a list that gets, for each way yielded, whether an S-Bahn route relation uses it.
    dirs: way id -> travel directions (travel_dirs); then each way yields with a third item, its
    one-way direction (+1 / -1) or 0."""
    d = json.load(open(path))
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in d["elements"] if e["type"] == "node"}
    for e in d["elements"]:
        if e["type"] != "way":
            continue
        t = e.get("tags", {})
        if t.get("railway") not in kinds or t.get("usage") in SKIP_USAGE or (t.get("service") in SKIP_SERVICE and "sbahn" not in e):
            continue
        if tunnel is not None and (t.get("tunnel") not in (None, "no")) != tunnel:
            continue
        if "geometry" in e:
            coords = [(g["lon"], g["lat"]) for g in e["geometry"]]
        else:
            coords = [nodes[n] for n in e["nodes"] if n in nodes]
        ids = e.get("nodes") or [None] * len(coords)
        if len(coords) >= 2:
            if members is not None:
                members.append("sbahn" in e)
            if dirs is not None:
                ds = dirs.get(e.get("id"), set())
                yield list(zip(ids, coords)), (next(iter(ds)) if len(ds) == 1 else 0)
            else:
                yield list(zip(ids, coords))


def chain(ways, wdir=None):
    """Join ways that meet end to end at a node where exactly two of them end (no junction).
    wdir: one-way direction per way (+1 / -1 / 0); only ways of the same direction are joined, and
    the lines come back as (coords, direction)."""
    wdir = wdir or [0] * len(ways)
    ends = defaultdict(list)
    for i, w in enumerate(ways):
        for end in (0, -1):
            if w[end][0] is not None:
                ends[w[end][0]].append(i)
    deg = defaultdict(int)                       # how many way ends / passes touch a node
    for w in ways:
        for k, (nid, _) in enumerate(w):
            if nid is not None:
                deg[nid] += 1 if k in (0, len(w) - 1) else 2
    used, lines = set(), []
    for i, w in enumerate(ways):
        if i in used:
            continue
        used.add(i)
        line = list(w); ldir = wdir[i]
        for direction in (1, 0):                 # grow forwards, then backwards
            while True:
                tip = line[-1][0] if direction else line[0][0]
                if tip is None or deg[tip] != 2:
                    break
                nxt = [j for j in ends[tip] if j not in used]
                if len(nxt) != 1:
                    break
                j = nxt[0]; o = ways[j]
                flip = (o[0][0] == tip) != bool(direction)          # joined against its node order
                if (-wdir[j] if flip else wdir[j]) != ldir:
                    break
                used.add(j)
                if direction:
                    line += (o if o[0][0] == tip else o[::-1])[1:]
                else:
                    line = (o if o[-1][0] == tip else o[::-1])[:-1] + line
        lines.append(([c for _, c in line], ldir))
    return lines


def simplify(pts, tol):
    """Douglas-Peucker in metres (local equirectangular)."""
    if len(pts) < 3:
        return pts
    lat0 = math.radians(pts[0][1]); kx, ky = 111320 * math.cos(lat0), 110540
    xy = [(p[0] * kx, p[1] * ky) for p in pts]
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = xy[a]; bx, by = xy[b]; dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = xy[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L else math.hypot(px - ax, py - ay)
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def sbahn_geometry(data_path):
    """Points (metres grid) along every S-Bahn stop-to-stop section in data.json."""
    d = json.load(open(data_path))
    si, segs = d["stopIndex"], d["segments"]
    keys = set()
    for t in d["trips"]:
        if d["routes"][t["route"]]["type"] != 2:
            continue
        st = t["stops"]
        for a, b in zip(st, st[1:]):
            A, B = si[a[2]], si[b[2]]
            keys.add(f"{A[0]:.5f},{A[1]:.5f}>{B[0]:.5f},{B[1]:.5f}")
    return [segs[k] for k in keys if k in segs]


def used_by(way, lines, near_m=6.0, share=0.5):
    """True if at least `share` of the way (sampled every ~8 m) lies within near_m of the lines."""
    kx, ky = 111320 * math.cos(math.radians(51.34)), 110540
    C = 20.0
    grid = used_by.grid if getattr(used_by, "src", None) is lines else None
    if grid is None:
        grid = defaultdict(list)
        for line in lines:
            for (x0, y0), (x1, y1) in zip(line, line[1:]):
                a, b = (x0 * kx, y0 * ky), (x1 * kx, y1 * ky)
                for gx in range(int(min(a[0], b[0]) // C) - 1, int(max(a[0], b[0]) // C) + 2):
                    for gy in range(int(min(a[1], b[1]) // C) - 1, int(max(a[1], b[1]) // C) + 2):
                        grid[(gx, gy)].append((a, b))
        used_by.grid, used_by.src = grid, lines
    samples = []
    for (x0, y0), (x1, y1) in zip(way, way[1:]):
        a, b = (x0 * kx, y0 * ky), (x1 * kx, y1 * ky)
        n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) // 8))
        samples += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
    samples.append((way[-1][0] * kx, way[-1][1] * ky))
    def dist(p, a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]; L = dx * dx + dy * dy
        t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) if L else 0
        return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
    hit = sum(1 for p in samples
              if any(dist(p, a, b) < near_m for a, b in grid.get((int(p[0] // C), int(p[1] // C)), ())))
    return hit >= share * len(samples)


def features(ways, kind, bbox, tunnel=False, wdir=None):
    w, e, s, n = bbox
    feats, npts = [], 0
    for line, ldir in chain(ways, wdir):
        if not any(w <= x <= e and s <= y <= n for x, y in line):
            continue
        pts = simplify(line, TOL_M)
        npts += len(pts)
        props = {"kind": kind, **({"tunnel": True} if tunnel else {}), **({"dir": ldir} if ldir else {})}
        feats.append({"type": "Feature", "properties": props,
                      "geometry": {"type": "LineString", "coordinates": [[round(x, 7), round(y, 7)] for x, y in pts]}})
    return feats, npts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tram", required=True); ap.add_argument("--rail"); ap.add_argument("--data")
    ap.add_argument("--boundary", required=True); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    ring = json.load(open(a.boundary))
    ring = ring.get("coordinates", ring) if isinstance(ring, dict) else ring
    while isinstance(ring[0][0], list):
        ring = ring[0]
    bbox = (min(p[0] for p in ring) - MARGIN_DEG, max(p[0] for p in ring) + MARGIN_DEG,
            min(p[1] for p in ring) - MARGIN_DEG, max(p[1] for p in ring) + MARGIN_DEG)
    tram_ways = list(ways_from(a.tram))
    feats, npts = features(tram_ways, "tram", bbox)
    info = {"tram_ways": len(tram_ways), "tram_lines": len(feats)}
    if a.rail and a.data:
        sb = sbahn_geometry(a.data)
        # the tracks each S-Bahn line uses, from its OSM route relations (both directions, exactly);
        # where a relation has gaps, tracks within 6 m of our S-Bahn sections fill in
        mem, dirs = [], travel_dirs(a.rail)
        rail_all = list(ways_from(a.rail, kinds=("rail", "light_rail"), tunnel=False, members=mem, dirs=dirs))
        rel = any(mem)
        keep = (lambda wy, m: m or used_by([c for _, c in wy], sb)) if rel else \
               (lambda wy, m: used_by([c for _, c in wy], sb, near_m=13.0))      # no relations: wider net
        kept = [(wy, dr) for (wy, dr), m in zip(rail_all, mem) if keep(wy, m) or any(12.354 < x < 12.414 and 51.343 < y < 51.372 for _, (x,y) in wy)]
        rf, rp = features([wy for wy, _ in kept], "rail", bbox, wdir=[dr for _, dr in kept])
        # tunnel tracks (City Tunnel and its ramps): not drawn, but the trains follow them
        tmem = []
        tun_all = list(ways_from(a.rail, kinds=("rail", "light_rail"), tunnel=True, members=tmem, dirs=dirs))
        tkept = [(wy, dr) for (wy, dr), m in zip(tun_all, tmem) if m or used_by([c for _, c in wy], sb, near_m=8, share=0.3)]
        tf, tp = features([wy for wy, _ in tkept], "rail", bbox, tunnel=True, wdir=[dr for _, dr in tkept])
        feats += rf + tf; npts += rp + tp
        info.update(rail_ways_all=len(rail_all), rail_ways_sbahn=len(kept), one_way_lines=sum(1 for f in rf if f["properties"].get("dir")), rail_ways_in_relations=sum(mem), rail_lines=len(rf),
                    tunnel_ways=len(tkept), tunnel_lines=len(tf))
    json.dump({"type": "FeatureCollection",
               "properties": dict(source="OpenStreetMap contributors (ODbL)", points=npts, **info),
               "features": feats}, open(a.out, "w"), separators=(",", ":"))
    print(info, "points", npts, "->", a.out)


if __name__ == "__main__":
    main()
