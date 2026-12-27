"""Regression checks on the packed geometry shipped to browsers."""
import json, math, struct
from pathlib import Path
import numpy as np
import shapely as sh
from shapely.geometry import LineString, Polygon

root = Path("public")
def read(name):
    return json.loads((root / name).read_text())

scale = np.array([111320 * math.cos(math.radians(51.34)), 110540])
rails = [LineString(np.asarray(f["geometry"]["coordinates"]) * scale)
         for f in read("tracks.json")["features"]
         if f["properties"]["kind"] == "rail" and not f["properties"].get("tunnel")]
tree = sh.STRtree(rails)
clearances = []
for item in read("bridges.json")["items"]:
    if item["b"] != 13:
        continue
    xyz = np.asarray(item["q"]).reshape(-1,3).cumsum(0)
    xy = xyz[:,:2] * scale / 1e6
    poly = Polygon(xy)
    assert poly.is_valid and poly.area > 0, xyz[0]
    clearances.append(poly.distance(rails[tree.nearest(poly)]))
    ix = np.asarray(item["t"]).reshape(-1,3)
    ix[:,0] = ix[:,0].cumsum()
    ix[:,1:] += ix[:,0:1]
    assert ix.min() >= 0 and ix.max() < len(xy)
    a,b,c = xy[ix].transpose(1,0,2)
    u,v = b-a,c-a
    area = np.abs(u[:,0]*v[:,1] - u[:,1]*v[:,0]).sum()/2
    assert abs(area-poly.area)<.01, (xyz[0],area,poly.area)
print(len(clearances), "rail platform polygons, min horizontal track-centre distance", round(min(clearances),3),"m")
assert len(clearances)>=85 and min(clearances)>1.5

count=0
for f in (root/"streets").glob("[0-9]*.json"):
    for ch in json.loads(f.read_text())["c"].values():
        for _,_,_,_,rings in ch.get("h",[]):
            assert rings
            for q in rings:
                xy=np.asarray(q).reshape(-1,5).cumsum(0)[:,:2]
                nxt=np.roll(xy,-1,axis=0)
                assert len(xy)>=3 and np.any(xy!=nxt,axis=1).all()
                assert np.sum(xy[:,0]*nxt[:,1]-xy[:,1]*nxt[:,0])!=0
                count+=1
print(count,"elevated and recessed street rings")
assert count>0

index=read("survey/index.json")
solids=0
for name in index["files"]:
    tile=(root/"survey"/(name+".bin")).read_bytes()
    i=0
    while i<len(tile):
        x,y,n,size=struct.unpack_from("<HHHI",tile,i)
        i+=10+6*n
        end=i+size
        assert end<=len(tile)
        while i<end:
            kind,k=struct.unpack_from("<BH",tile,i)
            assert k and k%3==0
            assert max(struct.unpack_from(f"<{k}H",tile,i+3))<n
            i+=3+2*k
        assert i==end
        solids+=1
assert solids==index["solids"]
print(solids,"building solids in",len(index["files"]),"tiles")
