"""Build public/tracks.json: Leipzig's tram tracks straight from OpenStreetMap, drawn like
OpenRailwayMap (one continuous line per physical track) instead of per-route pieces.

Input: Overpass-style JSON of railway=tram ways with geometry (osm_from_pbf.py output).
Keeps main tracks, sidings, spurs and crossovers; drops depot yards and test tracks.
Connected pieces are chained into long lines (no seams), points within 0.15 m of the
line are dropped, coordinates rounded to ~1 cm.

  python scripts/build_tracks.py tram.json scripts/leipzig_boundary.json public/tracks.json
"""
import json, math, sys
from collections import defaultdict

SKIP_SERVICE = {"yard"}
SKIP_USAGE = {"test"}
TOL_M = 0.15
MARGIN_DEG = 0.01            # keep tracks a little past the city boundary (map mask hides them)


def ways_from(path):
    d = json.load(open(path))
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in d["elements"] if e["type"] == "node"}
    for e in d["elements"]:
        if e["type"] != "way":
            continue
        t = e.get("tags", {})
        if t.get("railway") != "tram" or t.get("service") in SKIP_SERVICE or t.get("usage") in SKIP_USAGE:
            continue
        if "geometry" in e:
            coords = [(g["lon"], g["lat"]) for g in e["geometry"]]
        else:
            coords = [nodes[n] for n in e["nodes"] if n in nodes]
        ids = e.get("nodes") or [None] * len(coords)
        if len(coords) >= 2:
            yield list(zip(ids, coords))


def chain(ways):
    """Join ways that meet end to end at a node where exactly two of them end (no junction)."""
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
        line = list(w)
        for direction in (1, 0):                 # grow forwards, then backwards
            while True:
                tip = line[-1][0] if direction else line[0][0]
                if tip is None or deg[tip] != 2:
                    break
                nxt = [j for j in ends[tip] if j not in used]
                if len(nxt) != 1:
                    break
                j = nxt[0]; used.add(j); o = ways[j]
                if direction:
                    line += (o if o[0][0] == tip else o[::-1])[1:]
                else:
                    line = (o if o[-1][0] == tip else o[::-1])[:-1] + line
        lines.append([c for _, c in line])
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


def main(src, boundary_path, out):
    ring = json.load(open(boundary_path))
    ring = ring.get("coordinates", ring) if isinstance(ring, dict) else ring
    while isinstance(ring[0][0], list):
        ring = ring[0]
    w, e = min(p[0] for p in ring) - MARGIN_DEG, max(p[0] for p in ring) + MARGIN_DEG
    s, n = min(p[1] for p in ring) - MARGIN_DEG, max(p[1] for p in ring) + MARGIN_DEG
    ways = list(ways_from(src))
    lines = chain(ways)
    feats, npts = [], 0
    for line in lines:
        if not any(w <= x <= e and s <= y <= n for x, y in line):
            continue
        pts = simplify(line, TOL_M)
        npts += len(pts)
        feats.append({"type": "Feature", "properties": {},
                      "geometry": {"type": "LineString", "coordinates": [[round(x, 7), round(y, 7)] for x, y in pts]}})
    json.dump({"type": "FeatureCollection",
               "properties": {"source": "OpenStreetMap contributors (ODbL), railway=tram",
                              "ways": len(ways), "lines": len(feats), "points": npts},
               "features": feats}, open(out, "w"), separators=(",", ":"))
    print(f"{len(ways)} ways -> {len(feats)} lines, {npts} points -> {out}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
