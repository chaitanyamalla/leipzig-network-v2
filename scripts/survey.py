"""Pack Stadt Leipzig LoD2 MultiPatch solids into streaming building tiles.
Usage: python scripts/survey.py /path/to/unzipped/shapefiles
Dependencies: pyshp, pyproj, shapely>=2, numpy, mapbox-earcut.
"""
import json, math, sys, struct
from collections import defaultdict, Counter
from pathlib import Path
import numpy as np
import shapefile, shapely, mapbox_earcut
from pyproj import Transformer
from shapely.geometry import LineString, Polygon
KX,KY=111320*math.cos(math.radians(51.34)),110540
project=Transformer.from_crs(25833,4326,always_xy=True).transform
out=Path('public/survey')
out.mkdir(exist_ok=True)
stats=Counter()
tiles=defaultdict(bytearray)
mask=[]
for f in json.load(open('public/tracks.json'))['features']:
    if not f['properties'].get('tunnel'):
        mask.append(LineString(np.array(f['geometry']['coordinates'])*[KX,KY]).buffer(1.85))
for l in json.load(open('public/landmarks.json')).values():
    for poly in l.get('b',{}).get('p',[]):
        mask.append(Polygon(np.array(poly[0])+np.array(l['o'])*[KX,KY]).buffer(.45))
for poly in json.load(open('scripts/platforms.json'))['rail']:
    mask.append(Polygon(np.array(poly)*[KX,KY]).buffer(.4))
index=shapely.STRtree(mask)

# A MultiPatch part may include inner rings. Project each face onto its
# largest coordinate plane and triangulate with holes, restoring winding.
def faces(s,xyz):
    rings=[]
    for i,(a,b) in enumerate(zip(s.parts,list(s.parts[1:])+[len(xyz)])):
        q=xyz[a:b]
        if len(q)>1 and np.array_equal(q[0],q[-1]): q=q[:-1]
        if len(q)<3: continue
        if s.partTypes[i] in (3,5) and rings: rings[-1].append(q)
        else: rings.append([q])
    # ESRI outer rings are clockwise when viewed from outside. Infer
    # orientation per solid from its foundation to handle mixed exports.
    orientation=-1
    for ring,*_ in rings:
        if np.max(ring[:,2])<.05:
            x,y=ring[:,:2].T
            orientation=-1 if x@np.roll(y,-1)>y@np.roll(x,-1) else 1
            break
    for group in rings:
        q=group[0]
        u,v,w=q.T
        def area(x,y):return x@np.roll(y,-1)-y@np.roll(x,-1)
        n=[area(v,w),area(w,u),area(u,v)]
        axis=int(np.argmax(np.abs(n)))
        if abs(n[axis])<.03: continue
        if np.max(q[:,2])<.05:continue
        p=np.concatenate(group)
        ix=mapbox_earcut.triangulate_float64(p[:,[(axis+1)%3,(axis+2)%3]],np.cumsum([len(x) for x in group],dtype=np.uint32))
        if not len(ix):continue
        if n[axis]*(orientation if abs(n[2])<.1*abs(n[axis]) else (1 if n[2]>0 else -1))<0:ix=ix[::-1]
        yield (1 if abs(n[2])<.1*abs(n[axis]) else 2 if np.ptp(p[:,2])<.18 else 3),p,ix

def process(fn):
    shapes=list(shapefile.Reader(fn).iterShapes())
    # Neighbourhood ground envelope excludes floating rooftop structures.
    zmin=defaultdict(lambda:1e6)
    for s in shapes:
        x,y=s.points[0]
        k=(int(x//40),int(y//40))
        zmin[k]=min(zmin[k],min(s.z))
    for s in shapes:
        stats['records']+=1
        z=min(s.z)
        if max(s.z)-z<2.35 or len(s.parts)<4:continue
        x,y=s.points[0]
        if z>zmin[int(x//40),int(y//40)]+4:continue
        a=np.array(s.points)
        lon,lat=project(a[:,0],a[:,1])
        xy=np.column_stack([lon*KX,lat*KY])
        # Only ground-connected solids. Retain the old renderer for incomplete records.
        base=xy[np.abs(np.asarray(s.z)-z)<.05]
        if len(base)<3:continue
        fp=shapely.multipoints(base).convex_hull
        if fp.area<12 or fp.area>12000:continue
        if index.query(fp,predicate='intersects').size:
            stats['protected']+=1
            continue
        loc=fp.centroid
        cx,cy=int(loc.x//300),int(loc.y//300)
        xyz=np.column_stack([xy-[cx*300,cy*300],np.array(s.z)-z])
        # Binary record: chunk, vertices in 5 cm units, face type and triangle indices.
        lookup={}
        fs=bytearray()
        roof=wall=False
        for kind,p,ix in faces(s,xyz):
            roof |= kind!=1
            wall |= kind==1
            ids=[lookup.setdefault(tuple(row),len(lookup)) for row in np.rint(p*20).astype(int)]
            fs.extend(struct.pack('<BH',kind,len(ix)))
            fs.extend(struct.pack('<%dH'%len(ix),*(ids[i] for i in ix)))
        if not roof or not wall:continue
        tile=tiles[f'{cx//4}_{cy//4}']
        tile.extend(struct.pack('<HHHI',cx,cy,len(lookup),len(fs)))
        tile.extend(np.array(list(lookup),dtype='<i2').tobytes())
        tile.extend(fs)
        stats['solids']+=1
for fn in sorted(Path(sys.argv[1]).glob('*.shp')):
    process(fn)
    print(fn.stem,stats,flush=True)
for k,tile in tiles.items():(out/(k+'.bin')).write_bytes(tile)
(out/'index.json').write_text(json.dumps(dict(source='Stadt Leipzig, 3D-Stadtmodell LoD2, dl-de/by-2-0, modified',files=sorted(tiles),**stats)))
