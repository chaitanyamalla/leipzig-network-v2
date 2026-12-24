#!/usr/bin/env python3
"""Real tree positions for the 3D view -> public/trees.json.

Source: Overture Maps, theme "base", type "land", subtype "tree" (from OpenStreetMap, ODbL).
Needs: pip install pyarrow shapely.   Usage: build_trees.py [RELEASE]   (e.g. 2026-12-16.0)
Format: {"o":[lon,lat], "s":100000, "d":[dx,dy,...]} - whole steps of 1e-5 degrees from the tree before."""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
import shapely
from shapely.geometry import Polygon
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parent.parent
release = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
ring = json.loads((ROOT / "public/data.json").read_text())["meta"]["boundary"]
city = prep(Polygon(ring).buffer(0))
w, s, e, n = Polygon(ring).bounds

s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None)
data = ds.dataset(f"overturemaps-us-west-2/release/{release}/theme=base/type=land/", filesystem=s3, format="parquet")
box = lambda k: pc.field("bbox", k)
flt = (pc.field("subtype") == "tree") & (box("xmin") < e) & (box("xmax") > w) & (box("ymin") < n) & (box("ymax") > s)

def read(fragment):
    part = fragment.subset(flt)
    return part.to_table(columns=["geometry"], filter=flt, schema=data.schema)["geometry"].to_pylist() if part.row_groups else []

with ThreadPoolExecutor(16) as pool:
    points = [shapely.from_wkb(g) for part in pool.map(read, data.get_fragments()) for g in part]
trees = {(round(p.x * 1e5), round(p.y * 1e5)) for p in points if p.geom_type == "Point" and city.contains(p)}
# neighbours next to each other in the file: small steps
trees = sorted(trees, key=lambda t: (t[0] // 400, t[1]))
ox, oy = trees[0]
out, x, y = [], ox, oy
for tx, ty in trees:
    out += [tx - x, ty - y]; x, y = tx, ty
(ROOT / "public/trees.json").write_text(json.dumps({"o": [ox / 1e5, oy / 1e5], "s": 100000, "d": out}, separators=(",", ":")))
print(len(trees), "trees")
