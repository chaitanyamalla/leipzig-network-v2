"""Builds public/landmarks.json: the real outlines, heights and roof shapes of Leipzig's landmarks.

Source: Overture Maps buildings and building parts (from OpenStreetMap, ODbL), read from the public S3 bucket.
Coordinates are metres east/north of each landmark's own origin. The hand-made details (towers, domes, columns,
statues) are added in public/landmarks3d.js.

    pip install pyarrow shapely
    python3 scripts/build_landmarks.py
"""
import json, math, os
from concurrent.futures import ThreadPoolExecutor
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pf
import shapely

RELEASE = "2026-12-16.0"
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "landmarks.json")
KX, KY = 111320*math.cos(math.radians(51.34)), 110540
# id: (building name or None, lon, lat, radius in metres to look in)
PLACES = {
    "hbf": (None, 12.3822, 51.3458, 60), "volki": ("Völkerschlachtdenkmal", 12.41325, 51.31226, 80),
    "thomas": ("Thomaskirche", 12.37255, 51.33935, 60), "nikolai": ("Nikolaikirche", 12.3787, 51.3404, 80),
    "altesrathaus": ("Altes Rathaus", 12.37525, 51.34055, 80), "neuesrathaus": ("Neues Rathaus", 12.3722, 51.3358, 90),
    "gericht": ("Reichsgerichtsgebäude", 12.3699, 51.3330, 90), "oper": ("Oper Leipzig", 12.3812, 51.3408, 90),
    "gewandhaus": ("Gewandhaus", 12.3806, 51.3377, 90), "paulinum": ("Paulinum", 12.3792, 51.3388, 90),
    "augusteum": ("Neues Augusteum", 12.3792, 51.3383, 90), "cityhochhaus": ("City-Hochhaus", 12.3790, 51.3378, 90),
    "wintergarten": ("Wintergartenhochhaus", 12.3853, 51.3437, 600), "kroch": ("Kroch-Hochhaus", 12.3795, 51.3402, 90),
    "russ": ("Russische Gedächtniskirche", 12.3967, 51.3239, 200), "bayer": ("Bayerischer Bahnhof", 12.3813, 51.3299, 120),
    "arena": (None, 12.3483, 51.3458, 60), "panometer": ("Panometer", 12.3965, 51.3035, 1500),
    "glashalle": ("Glashalle", 12.4030, 51.3968, 500), "messeturm": ("Messeturm", 12.4030, 51.3968, 700),
    "boerse": ("Alte Handelsbörse", 12.3757, 51.3407, 60), "zoo": (None, 12.3715, 51.35047, 60), "mdbk": ("Museum der Bildenden Künste", 12.3757, 51.3424, 90),
    "grassi": ("Grassimuseum", 12.3882, 51.3378, 150),
}
BOX = (12.335, 51.300, 12.425, 51.405)

def read(kind, cols):
    kw = {"proxy_options": os.environ["HTTPS_PROXY"]} if os.environ.get("HTTPS_PROXY") else {}
    fs = pf.S3FileSystem(anonymous=True, region="us-west-2", **kw)
    d = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type={kind}/", filesystem=fs, format="parquet")
    f = ((pc.field("bbox", "xmin") > BOX[0]) & (pc.field("bbox", "xmax") < BOX[2])
         & (pc.field("bbox", "ymin") > BOX[1]) & (pc.field("bbox", "ymax") < BOX[3]))
    def one(frag):
        frag = frag.subset(f)
        return frag.to_table(columns=cols, filter=f, schema=d.schema).to_pylist() if frag.row_groups else []
    with ThreadPoolExecutor(24) as ex:
        rows = [r for part in ex.map(one, list(d.get_fragments())) for r in part]
    for r in rows:
        r["geometry"] = shapely.from_wkb(r["geometry"]); r["name"] = (r["names"] or {}).get("primary")
    return rows

def main():
    cols = ["geometry", "names", "height", "min_height", "roof_shape", "roof_height", "roof_direction", "roof_orientation",
            "roof_color", "facade_color", "num_floors"]
    with ThreadPoolExecutor(2) as ex:
        buildings, parts = ex.map(lambda k: read(k, cols), ["building", "building_part"])
    out = {}
    for key, (name, lon, lat, radius) in PLACES.items():
        def dist(g):
            c = g.centroid
            return math.hypot((c.x - lon)*KX, (c.y - lat)*KY)
        cand = [b for b in buildings if dist(b["geometry"]) < radius and (name is None or b["name"] == name)]
        if not cand:
            print("not found:", key); continue
        b = max(cand, key=lambda r: r["geometry"].area)
        o = b["geometry"].centroid
        def local(g):
            polys = g.geoms if g.geom_type == "MultiPolygon" else [g]
            return [[[[round((x - o.x)*KX, 2), round((y - o.y)*KY, 2)] for x, y in ring.coords[:-1]]
                     for ring in [p.exterior, *p.interiors]] for p in polys]
        def rec(r):
            e = {"p": local(shapely.simplify(r["geometry"], 0.12/KY)), "h": r["height"], "m": r["min_height"], "r": r["roof_shape"],
                 "rh": r["roof_height"], "rd": r["roof_direction"], "ro": r["roof_orientation"], "rc": r["roof_color"],
                 "fc": r["facade_color"], "f": r["num_floors"], "n": r["name"] if r is not b else None}
            return {k: v for k, v in e.items() if v is not None}
        inside = shapely.buffer(b["geometry"], 2/KX)
        mine = [p for p in parts if inside.contains(p["geometry"].representative_point())]
        out[key] = {"o": [round(o.x, 6), round(o.y, 6)], "b": rec(b), "parts": [rec(p) for p in mine]}
        print(key, out[key]["o"], b["name"], b["height"], "parts:", len(mine))
    json.dump(out, open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
    print(os.path.getsize(OUT), "bytes")

if __name__ == "__main__":
    main()
