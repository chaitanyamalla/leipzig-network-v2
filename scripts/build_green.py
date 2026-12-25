#!/usr/bin/env python3
"""Where the ground is green: picture tiles from the infrared aerial photos (GeoSN DOP-CIR, dl-de/by-2-0) -> public/green/{z}/{x}/{y}.png

Living plants are bright in infrared (first channel) and dark in red (second). One colour, soft edges by transparency.
Usage: build_green.py CIR_DIR public/green      ({E km}_{N km}.jpg, 2000 x 2000 px for each 2 km tile, north up)
"""
import glob, json, math, os, re, sys
from multiprocessing import Pool
from pathlib import Path
import numpy as np, shapely
from PIL import Image
from pyproj import Transformer
from scipy import ndimage as nd
from shapely.geometry import Polygon

CIR, OUT = sys.argv[1:3]; Z, S, COL, LEV = 15, 512, (196, 223, 168), 4
ring = json.loads((Path(__file__).resolve().parent.parent / "public/data.json").read_text())["meta"]["boundary"]; city = Polygon(ring).buffer(0.0008)
to = Transformer.from_crs(4326, 25833, always_xy=True); K = {tuple(map(int, re.findall(r"(\d+)_(\d+)", os.path.basename(f))[0])) for f in glob.glob(f"{CIR}/*.jpg")}
E0, N0 = min(a for a, _ in K), min(b for _, b in K); W, H = max(a for a, _ in K) - E0 + 2, max(b for _, b in K) - N0 + 2
lon = lambda x, z: x/2**z*360 - 180
lat = lambda y, z: np.degrees(np.arctan(np.sinh(np.pi*(1 - 2*y/2**z))))


def green(k):
    c = np.asarray(Image.open(f"{CIR}/{k[0]}_{k[1]}.jpg")).astype("f4")[::-1]; v = nd.gaussian_filter((c[..., 0] - c[..., 1])/(c[..., 0] + c[..., 1] + 20), 1.6)
    a = np.clip((v + 0.005)/0.05, 0, 1); a = nd.median_filter(a, 5); return k, (a*255).astype("u1")


def tile(q):
    x, y = q; px = (np.arange(S) + 0.5)/S; LO, LA = np.meshgrid(lon(x + px, Z), lat(y + px, Z)); e, n = to.transform(LO, LA)
    a = nd.map_coordinates(M, [n - N0*1000 - 0.5, e - E0*1000 - 0.5], order=1, cval=0); return q, a.astype("u1") if a.max() > 40 else None


def save(z, x, y, a):
    q = np.round(a/255*(LEV - 1)).astype("u1")
    if not q.any(): return 0
    im = Image.fromarray(q, "P"); im.putpalette(list(COL)*LEV); p = Path(OUT)/str(z)/str(x); p.mkdir(parents=True, exist_ok=True)
    im.save(p/f"{y}.png", transparency=bytes(round(255*i/(LEV - 1)) for i in range(LEV)), optimize=True, bits=4 if LEV > 4 else 2); return (p/f"{y}.png").stat().st_size


if __name__ == "__main__":
    M = np.zeros((H*1000, W*1000), "u1")
    with Pool(4) as p:
        for (a, b), g in p.imap_unordered(green, sorted(K)): M[(b - N0)*1000:(b - N0)*1000 + 2000, (a - E0)*1000:(a - E0)*1000 + 2000] = g
    w, s, e, n = city.bounds; fx = lambda v: int((v + 180)/360*2**Z); fy = lambda v: int((1 - math.asinh(math.tan(math.radians(v)))/math.pi)/2*2**Z)
    todo = [(x, y) for x in range(fx(w), fx(e) + 1) for y in range(fy(n), fy(s) + 1) if city.intersects(shapely.box(lon(x, Z), lat(y + 1, Z), lon(x + 1, Z), lat(y, Z)))]
    with Pool(4) as p: T = {q: a for q, a in p.imap_unordered(tile, todo) if a is not None}
    for z in (Z, Z - 1):
        print(z, len(T), "tiles", sum(save(z, x, y, a) for (x, y), a in T.items())//1000, "kB"); U = {}
        for (x, y), a in T.items():
            u = U.setdefault((x//2, y//2), np.zeros((S, S), "u1")); h = a.reshape(S//2, 2, S//2, 2).mean((1, 3)); u[(y % 2)*S//2:(y % 2 + 1)*S//2, (x % 2)*S//2:(x % 2 + 1)*S//2] = h
        T = U
