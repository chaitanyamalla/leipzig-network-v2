"""Reconcile V2 street/rail meshes. Run against freshly generated assets.
XY grid: 5 cm in street tiles, microdegrees in bridges. Z grid: 2 cm.
"""
import json, math, sys
from pathlib import Path
from collections import defaultdict, Counter
import shapely as sh, numpy as np, mapbox_earcut
from shapely.geometry import LineString,Polygon,Point
from statistics import median

root=Path(sys.argv[1] if len(sys.argv)>1 else 'public')
dest=Path('public')
stats=Counter()
def write(path,d):
    (dest/path).write_text(json.dumps(d,separators=(',',':'),ensure_ascii=False))
def unpack(q,n):
    p=[0]*n
    for i in range(0,len(q),n):
        p=[x+y for x,y in zip(p,q[i:i+n])]
        yield p
def pack(points):
    prev=[0]*len(points[0])
    out=[]
    for p in points:
        out.extend(x-y for x,y in zip(p,prev))
        prev=p
    return out

# Group coincident ramp vertices across the entire city, including file
# boundaries. Reject different levels, separate footbridges and stairs.
nodes=defaultdict(list)
rings=[]
files={}
for f in sorted((root/'streets').glob('[0-9]*.json')):
    d=files[f.name]=json.loads(f.read_text())
    for key,ch in d['c'].items():
        X,Y=[int(a)*6000 for a in key.split(',')]
        for _,mk,_,_,rr in ch.get('h',[]):
            for q in rr:
                ps=list(unpack(q,5))
                rings.append((q,ps))
                for p in ps:nodes[(X+p[0],Y+p[1],mk==4)].append(p)
for ps in nodes.values():
    if len(ps)<2:continue
    ps.sort(key=lambda p:p[2])
    while ps:
        group=[p for p in ps if p[2]-ps[0][2]<=30]
        ps=ps[len(group):]
        if len(set(p[2] for p in group))<2:continue
        target=round(median([p[2] for p in group]))
        if max(abs(p[2]) for p in group)<=4:target=0
        stats['welds']+=1
        for p in group:p[2]=target
for q,ps in rings:q[:]=pack(ps)

# Remove duplicate and zero-length edges. Drop non-surfaces left by
# quantisation before the WebGL triangulator sees them.
def clean(q,n):
    ring=[]
    for p in unpack(q,n):
        if not ring or p[:2]!=ring[-1][:2]:ring.append(p)
    if len(ring)>1 and ring[0][:2]==ring[-1][:2]:ring.pop()
    area=sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(ring,ring[1:]+ring[:1]))
    if len(ring)<3 or not area:
        stats['degenerate']+=1
        return []
    stats['duplicates']+=len(q)//n-len(ring)
    return pack(ring)
def tidy(rr,n):
    rr=[clean(q,n) for q in rr]
    return [q for q in rr if q] if rr and rr[0] else []
for name,d in files.items():
    for ch in d['c'].values():
        for k in ('r','p'):
            for _,polys in ch.get(k,[]):polys[:]=[p for rr in polys if (p:=tidy(rr,2))]
        for t in ch.get('h',[]):t[4]=tidy(t[4],5)
        if 'h' in ch:ch['h']=[t for t in ch['h'] if t[4]]
    write('streets/'+name,d)
print(stats,flush=True)

# Compare platform boundaries with mapped surface rails. Trim encroaching
# edges and interpolate the existing height along each new boundary vertex.
scale=np.array([111320*math.cos(math.radians(51.34)),110540])
tracks=[LineString(np.asarray(f['geometry']['coordinates'])*scale) for f in json.loads((dest/'tracks.json').read_text())['features'] if f['properties']['kind']=='rail' and not f['properties'].get('tunnel')]
tree=sh.STRtree(tracks)
d=json.loads((root/'bridges.json').read_text())
for item in d['items']:
    if item['b']!=13:continue
    stats['railPlatforms']+=1
    pts=np.array(list(unpack(item['q'],3)))
    xy=pts[:,:2]*scale/1e6
    poly=Polygon(xy).buffer(0)
    obstacles=[tracks[i].buffer(1.69,quad_segs=10) for i in tree.query(poly,predicate='dwithin',distance=1.61)]
    if not obstacles:continue
    trimmed=poly.difference(sh.union_all(obstacles))
    if trimmed.geom_type!='Polygon' or trimmed.interiors or trimmed.area<poly.area*.89:
        stats['manualReview']+=1
        print('review',pts[0].tolist(),trimmed.area/poly.area)
        continue
    line=LineString(np.vstack([xy,xy[0]]))
    dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(np.asarray(line.coords),axis=0),axis=1))]
    points=[]
    for p in list(trimmed.exterior.coords)[:-1]:
        ll=np.rint(np.array(p)/scale*1e6).astype(int).tolist()
        z=round(np.interp(line.project(Point(p)),dist,np.r_[pts[:,2],pts[0,2]]))
        if not points or points[-1][:2]!=ll:points.append([*ll,z])
    if points[0][:2]==points[-1][:2]:points.pop()
    if not Polygon(np.array(points)[:,:2]).is_valid:
        stats['manualReview']+=1
        continue
    ix=mapbox_earcut.triangulate_float64(np.array(points,dtype=float)[:,:2],np.array([len(points)],dtype=np.uint32)).tolist()
    last=0;t=[]
    for a,b,c in zip(*[iter(ix)]*3):
        t.extend([a-last,b-a,c-a]);last=a
    item.update(q=pack(points),t=t)
    stats['trimmed']+=1
write('bridges.json',d)
print(stats)
