"""Generate missing bus shapes from street segments in a local OSM extract.
Usage: python scripts/bus_gaps.py Leipzig.osm.pbf public/data.json day1.json ...
A directed graph preserves mapped ways. Prefer members of the bus route, with
a smaller preference for bus corridors, then ordinary motor vehicle roads.
"""
import json,sys,math,heapq
from collections import defaultdict
from pathlib import Path
import osmium as osm
from shapely import LineString, Point, STRtree

KX,KY=69543,110540
key=lambda p:f'{p[0]:.5f},{p[1]:.5f}'
metric=lambda p:(p[0]*KX,p[1]*KY)
def geo(p):return [round(p[0]/KX,7),round(p[1]/KY,7)]
pairs={}
for file in sys.argv[2:]:
    d=json.load(open(file))
    for t in d['trips']:
        route=d['routes'][t['route']]
        if route['type']!=3:continue
        ss=[d['stopIndex'][s[2]] for s in t['stops']]
        for a,b in zip(ss,ss[1:]):
            k=key(a)+'>'+key(b)
            if key(a)==key(b) or k in d['segments'] or key(b)+'>'+key(a) in d['segments']:continue
            pairs[k]=a,b,route['name']
bounds=[Point(metric(x[0])) for x in pairs.values()]
areas=STRtree(bounds)
bus=defaultdict(set)
for rel in osm.FileProcessor(sys.argv[1],osm.osm.RELATION):
    if rel.tags.get('route')!='bus':continue
    for m in rel.members:
        if m.type=='w' and m.role in ('','forward','backward'):
            bus[m.ref].add(rel.tags.get('ref','?'))
edges=[]
graph=defaultdict(list)
xy={}
def link(a,b,way,weight):
    l=math.dist(xy[a],xy[b])
    if l<.05:return
    graph[a].append((b,l,way,weight))
    edges.append((a,b,way,weight,l))
for w in osm.FileProcessor(sys.argv[1],osm.osm.NODE|osm.osm.WAY).with_locations().with_filter(osm.filter.EntityFilter(osm.osm.WAY)).with_filter(osm.filter.KeyFilter('highway')):
    tags=w.tags
    hw=tags.get('highway')
    allowed=w.id in bus or tags.get('bus',tags.get('psv')) in ('yes','designated','permissive')
    if not allowed:
        if hw not in ('primary','secondary','trunk','primary_link','secondary_link','trunk_link','tertiary','tertiary_link','residential','unclassified','living_street','service','busway','bus_guideway'):continue
        if any(tags.get(k) in ('no','private','agricultural','forestry') for k in ['access','motor_vehicle','motorcar','vehicle']):continue
        if tags.get('service') in ('parking_aisle','driveway','emergency_access'):continue
    if len(w.nodes)<2 or tags.get('area')=='yes':continue
    first=w.nodes[0]
    if not first.location.valid() or not (12.18<first.lon<12.62 and 51.2<first.lat<51.49):continue
    if not len(areas.query(Point(first.lon*KX,first.lat*KY),predicate="dwithin",distance=2400)):continue
    one=tags.get('oneway:bus',tags.get('oneway:psv',tags.get('oneway','yes' if tags.get('junction')=='roundabout' else 'no')))
    weight=1 if allowed else 2 if hw=='service' else 1.25
    prev=None
    for n in w.nodes:
        if not n.location.valid():prev=None;continue
        xy[n.ref]=(n.lon*KX,n.lat*KY)
        if prev is not None:
            if one!='-1':link(prev,n.ref,w.id,weight)
            if one not in ('yes','1','true'):link(n.ref,prev,w.id,weight)
        prev=n.ref
lines=[LineString([xy[a],xy[b]]) for a,b,*_ in edges]
tree=STRtree(lines)
def find(A,B,ref,wide=False):
    def factor(w,p):
        refs=bus.get(w)
        return 1 if refs and ref in refs else 1.35 if refs else 1.8*p
    def candidates(P):
        for i in tree.query(P,predicate='dwithin',distance=85 if wide else 32):
            a,b,w,p,l=edges[i]
            if wide and ref not in bus.get(w,()):continue
            u=lines[i].project(P)
            pt=lines[i].interpolate(u)
            cost=pt.distance(P)*11
            yield a,b,pt.coords[0],u,l,factor(w,p),cost
    ends=defaultdict(list)
    for a,b,pt,u,l,f,cost in candidates(B):
        ends[a].append((b,pt,u,f,cost))
    todo=[]
    answer=None
    limit=6*A.distance(B)+340
    for a,b,pt,u,l,f,cost in candidates(A):
        heapq.heappush(todo,(cost+(l-u)*f,b,[pt,xy[b]]))
        for end,q,v,g,c in ends[a]:
            if end==b and v>u and cost+(v-u)*f+c<limit:
                limit=cost+(v-u)*f+c;answer=[pt,q]
    seen=set()
    while todo:
        cost,a,path=heapq.heappop(todo)
        if cost>=limit:break
        if a in seen:continue
        seen.add(a)
        for end,q,v,f,c in ends[a]:
            if cost+v*f+c<limit:
                limit=cost+v*f+c
                answer=path+[q]
        for b,l,w,p in graph[a]:
            if b not in seen:heapq.heappush(todo,(cost+l*factor(w,p),b,path+[xy[b]]))
    if not answer:return
    line=LineString(answer).simplify(.22)
    if line.length<.68*A.distance(B) or line.length>2.65*A.distance(B)+125:return
    return line
# The timetable places Lausen (H) on the tram loop, 64 m west of
# the road used by bus 161. Replace the stale inbound shape as well
# so the outbound leg starts at the same point on the bus route.
out={}
approach='12.26017,51.30389>12.25988,51.30630'
if any(k.startswith('12.25988,51.30630>') for k in pairs):
    a,b=[Point(metric(list(map(float,s.split(','))))) for s in approach.split('>')]
    path=find(a,b,'161',True)
    if path:out[approach]=[geo(p) for p in path.coords]
for k,(a,b,ref) in sorted(pairs.items()):
    A,B=Point(metric(a)),Point(metric(b))
    path=find(A,B,ref) or find(A,B,ref,True)
    print(ref,a[2],b[2],round(A.distance(B)),round(path.length) if path else 'unresolved')
    if path:out[k]=[geo(p) for p in path.coords]
print(len(out.keys() & pairs.keys()),'of',len(pairs))
Path('public/bus-paths.js').write_text('// Additional directed bus paths derived from OpenStreetMap contributors (ODbL).\nconst BUS_PATHS='+json.dumps(out,separators=(',',':'))+';\n')
