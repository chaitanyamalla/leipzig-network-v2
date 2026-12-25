#!/usr/bin/env python3
"""Downloads everything build_streets.py needs into DATA_DIR (about 700 MB): network, crossings, parking spaces and buildings from
Overture Maps (ODbL), the land survey ALKIS and aerial photos from GeoSN (dl-de/by-2-0).

Usage: fetch_streets.py DATA_DIR OVERTURE_RELEASE [segments|infra|buildings|survey|photos ...]      release e.g. 2026-12-16.0
The ground model DGM1 (DATA_DIR/npy/dgm1_{E km}_{N km}.npy, 1 m, south up) comes from the cache of build_heights.py.
"""
import io, os, pickle, sys, urllib.request, zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path
import numpy as np, shapely

w, s, e, n = 12.233, 51.235, 12.546, 51.452
SURVEY = "https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/GsgZjSdwH45x8PJ/14713000.xml.zip"
PHOTO = "https://geodienste.sachsen.de/wms_geosn_dop-{0}/guest?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=sn_dop_020{1}&STYLES=&CRS=EPSG:25833&BBOX={2}000,{3}000,{4}000,{5}000&WIDTH=2000&HEIGHT=2000&FORMAT=image/jpeg"


def overture(rel, theme, kind, cols, classes=None):
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
    F = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY")); d = ds.dataset(f"overturemaps-us-west-2/release/{rel}/theme={theme}/type={kind}/", filesystem=F, format="parquet"); b = lambda k: pc.field("bbox", k)
    flt = (b("xmin") < e) & (b("xmax") > w) & (b("ymin") < n) & (b("ymax") > s)
    if classes: flt = flt & pc.field("class").isin(classes)
    def rd(f): p = f.subset(flt); return p.to_table(columns=cols, filter=flt, schema=d.schema).to_pylist() if p.row_groups else []
    with ThreadPoolExecutor(20) as ex: R = [r for l in ex.map(rd, d.get_fragments()) for r in l]
    for r in R: r["geometry"] = shapely.from_wkb(r["geometry"])
    return R


# ---- the land survey: streets, squares, ways and railway land out of the NAS files
KINDS={'AX_Strassenverkehr','AX_Weg','AX_Platz','AX_Bahnverkehr'}
ln=lambda t:t.rsplit('}',1)[-1]
def ring(r):
    P=[]
    for s in r.iter():
        t=ln(s.tag)
        if t in('LineStringSegment','Arc','ArcString','Circle'):
            v=np.array((''.join(x.text+' ' for x in s if ln(x.tag) in('posList','pos'))).split(),float).reshape(-1,2)
            if t.startswith('Arc') and len(v)==3:
                a,b,c=v; d=2*(a[0]*(b[1]-c[1])+b[0]*(c[1]-a[1])+c[0]*(a[1]-b[1]))
                if abs(d)>1e-6:
                    q=(v**2).sum(1); o=np.array([q[0]*(b[1]-c[1])+q[1]*(c[1]-a[1])+q[2]*(a[1]-b[1]),q[0]*(c[0]-b[0])+q[1]*(a[0]-c[0])+q[2]*(b[0]-a[0])])/d
                    w=np.unwrap(np.arctan2(*(v-o).T[::-1])); R=np.hypot(*(a-o)); th=np.linspace(w[0],w[2],max(3,int(abs(w[2]-w[0])/.2)+2)); v=np.c_[o[0]+R*np.cos(th),o[1]+R*np.sin(th)]
            P+=v.tolist()
    return P
def one(f):
    out=[]
    with zipfile.ZipFile(f) as Z:
        for n in Z.namelist():
            with Z.open(n) as h:
                for ev,e in ET.iterparse(h):
                    t=ln(e.tag)
                    if t in KINDS:
                        fk=next((x.text for x in e if ln(x.tag)in('funktion','art')),None); rs=[]
                        for p in e.iter():
                            if ln(p.tag) in('PolygonPatch','Polygon'):
                                ex=[ring(x) for x in p if ln(x.tag)=='exterior']; inn=[ring(x) for x in p if ln(x.tag)=='interior']
                                if ex and len(ex[0])>3: rs.append(shapely.make_valid(shapely.Polygon(ex[0],[i for i in inn if len(i)>3])))
                        if rs: out.append((t,fk,shapely.union_all(rs)))
                    if t in('member','featureMember') or t.startswith('A') and '_' in t and t[2]=='_': e.clear()
    return out


def get(url, to):
    if not to.exists() or not to.stat().st_size: urllib.request.urlretrieve(url, to)


if __name__ == "__main__":
    D, REL = Path(sys.argv[1]), sys.argv[2]; what = sys.argv[3:] or ["segments", "infra", "buildings", "survey", "photos"]; D.mkdir(exist_ok=True, parents=True); save = lambda o, f: (pickle.dump(o, open(D/f, "wb")), print(f, len(o)))
    if "segments" in what: save(overture(REL, "transportation", "segment", ["id", "geometry", "names", "subtype", "class", "subclass", "subclass_rules", "road_surface", "road_flags", "rail_flags", "width_rules", "level_rules", "access_restrictions", "connectors", "speed_limits"]), "segf.pkl")
    if "infra" in what:
        c = ["geometry", "subtype", "class", "surface", "source_tags"]
        save(overture(REL, "base", "infrastructure", c, ["parking", "parking_space", "crossing"]) + overture(REL, "base", "land_use", c, ["pedestrian", "plaza"]), "infra.pkl")
    if "buildings" in what: save([r["geometry"] for r in overture(REL, "buildings", "building", ["geometry"])], "bldg.pkl")
    if "survey" in what:
        (D/"alkis").mkdir(exist_ok=True); get(SURVEY, D/"alkis.zip"); zipfile.ZipFile(D/"alkis.zip").extractall(D/"alkis"); fs = sorted(map(str, (D/"alkis").glob("*.zip")), key=lambda f: -os.path.getsize(f))
        with Pool(4) as p: save([r for l in p.imap_unordered(one, fs) for r in l], "verkehr.pkl")
    if "photos" in what:
        K = [os.path.basename(f)[5:-4].split("_") for f in map(str, (D/"npy").glob("dgm1_*.npy"))]
        for d, k, x in (("rgb", "rgb", ""), ("cir", "cir", "_cir")):
            (D/d).mkdir(exist_ok=True)
            with ThreadPoolExecutor(6) as ex: list(ex.map(lambda q: get(PHOTO.format(k, x, q[0], q[1], int(q[0]) + 2, int(q[1]) + 2), D/d/f"{q[0]}_{q[1]}.jpg"), K))
