#!/usr/bin/env python3
"""Convert Stadt Leipzig LoD2 MultiPatch shapefiles (data/lod2/*.shp,
dl-de/by-2-0, Stadt Leipzig) into compact binary mesh tiles for the web.

Tiles are 2x2 km in UTM33. Format per tile (little endian):
  header: magic 'L2T2', u32 vertexCount, u32 indexCount,
          f64 originEasting, f64 originNorthing, f32 originZ
  positions: i16 x,y,z per vertex in decimetres relative to origin
  normals:   i8 x,y,z per vertex (scaled 127)
  colours:   u8 r,g,b per vertex (roof/wall, slight per-building variation)
  indices:   u32 per index
Ground faces are dropped. Vertices are deduplicated.
"""
import glob, hashlib, json, math, struct
from collections import defaultdict
from pathlib import Path
import shapefile

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "lod2"
OUT.mkdir(parents=True, exist_ok=True)
TILE = 2000.0

tiles = defaultdict(lambda: {"verts": {}, "pos": [], "nor": [], "col": [], "idx": []})

def add_face(tile, pts, colour):
    # pts: list of (e, n, z); triangulate as fan (rings are convex-ish quads/tris)
    if len(pts) < 3:
        return
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = pts[0], pts[1], pts[2]
    ux, uy, uz = bx-ax, by-ay, bz-az
    vx, vy, vz = cx-ax, cy-ay, cz-az
    nx, ny, nz = uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
    ln = math.sqrt(nx*nx+ny*ny+nz*nz)
    if ln < 1e-9:
        return
    nx, ny, nz = nx/ln, ny/ln, nz/ln
    if nz < -0.45:
        return  # ground / underside
    is_roof = nz > 0.32
    rgb = colour[0] if is_roof else colour[1]  # palette index; shading in shader
    t = tiles[tile]
    ids = []
    for (e, n, z) in pts:
        q = (round((e-tile[0]*TILE)*10), round((n-tile[1]*TILE)*10), round((z-90.0)*10))
        key = (q, rgb, round(nx*8), round(ny*8), round(nz*8))
        vid = t["verts"].get(key)
        if vid is None:
            vid = len(t["pos"]) // 3
            t["verts"][key] = vid
            t["pos"].extend(q)
            t["col"].append(rgb)
            t["nor"].extend((round(nx*127), round(ny*127), round(nz*127)))
        ids.append(vid)
    for i in range(1, len(ids)-1):
        t["idx"].extend((ids[0], ids[i], ids[i+1]))

ROOFS = [(168,96,72),(150,84,66),(176,110,80),(140,90,74),(158,102,78)]
WALLS = [(226,214,192),(216,200,172),(232,222,202),(208,192,168),(222,206,184)]

total = 0
for fn in sorted(glob.glob(str(ROOT/"data/lod2/*.shp"))):
    r = shapefile.Reader(fn)
    for shape, rec in zip(r.iterShapes(), r.iterRecords()):
        total += 1
        h = int(hashlib.md5(str(rec[0]).encode()).hexdigest()[:4], 16)
        colour = (h % len(ROOFS), len(ROOFS) + h % len(WALLS))
        pts = shape.points
        zs = shape.z
        parts = list(shape.parts) + [len(pts)]
        # building centre tile (faces may cross tile edge rarely; keep whole)
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
        tile = (int(cx // TILE), int(cy // TILE))
        for a, b in zip(parts, parts[1:]):
            ring = [(pts[i][0], pts[i][1], zs[i]) for i in range(a, b)]
            if len(ring) > 1 and ring[0] == ring[-1]:
                ring = ring[:-1]
            add_face(tile, ring, colour)
    print(Path(fn).name, "buildings so far", total, "tiles", len(tiles), flush=True)

index = []
for (tx, ty), t in sorted(tiles.items()):
    nv = len(t["pos"]) // 3
    if nv == 0:
        continue
    name = f"{tx}_{ty}.bin"
    with open(OUT/name, "wb") as f:
        f.write(struct.pack("<4sIIddf", b"L2T2", nv, len(t["idx"]),
                            tx*TILE, ty*TILE, 90.0))
        # 12-byte vertices: i16 x,y,z, u8 palette, i8 nx,ny,nz, 2 pad
        vb = bytearray()
        for i in range(nv):
            vb += struct.pack("<hhhBbbbBB", t["pos"][3*i], t["pos"][3*i+1],
                              t["pos"][3*i+2], t["col"][i],
                              t["nor"][3*i], t["nor"][3*i+1], t["nor"][3*i+2], 0, 0)
        f.write(vb)
        f.write(struct.pack(f"<{len(t['idx'])}I", *t["idx"]))
    index.append({"file": name, "tx": tx, "ty": ty, "verts": nv,
                  "tris": len(t["idx"])//3,
                  "bytes": (OUT/name).stat().st_size})
(OUT/"index.json").write_text(json.dumps(
    {"tileSize": TILE, "crs": "ETRS89 UTM33", "source": "Stadt Leipzig LoD2 (dl-de/by-2-0)",
     "tiles": index}, separators=(",", ":")))
print("tiles", len(index), "total MB", round(sum(i["bytes"] for i in index)/1e6, 1),
      "verts", sum(i["verts"] for i in index), "tris", sum(i["tris"] for i in index))
