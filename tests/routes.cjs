// Exercise the same matcher that runs in the browser, without WebGL.
const fs=require("node:fs"),path=require('node:path');
const dir=path.resolve(process.argv[2]||'public');
const html=fs.readFileSync(dir+'/index.html','utf8');
const section=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
const data=require(process.argv[3]?path.resolve(process.argv[3]):dir+'/data.json');
const busFile=dir+'/bus-paths.js';
const run=new Function('TRACKS','state','overrides',`
${fs.existsSync(busFile)?fs.readFileSync(busFile,'utf8'):''}
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b)),routeOf=t=>state.data.routes[t.route];
${section('const TUNNEL_STOPS','const map = new maplibregl.Map')}
${section('function bearingOf','const QUEUE_LEN')}
${section('function rawPointAtDist','function pointAtDist')}
OVR.sections=new Map(Object.entries(overrides.sections));buildSnap();
return {tripSeg,distM,routeOf,rawPointAtDist,snapNearest,SNAP_KX,SNAP_KY,segmentFor,ovStopKey};
`);
const {tripSeg,distM,routeOf,rawPointAtDist,snapNearest,SNAP_KX,SNAP_KY,segmentFor,ovStopKey}=run(require(dir+'/tracks.json'),{data},require(dir+'/overrides.json'));
let busPairs=new Set(),straight=[],recovered=0;
const gaps=[],seen=new Set(),sections=new Set(),off=[],samples=[0,0,0],bad=[0,0,0];
for(const t of data.trips){t.pattern=t.stops.map(s=>s[2]).join(",");  t.stops=t.stops.map(([a,b,i])=>Object.assign([a,b,...data.stopIndex[i].slice(0,3)],{border:!!data.stopIndex[i][3]}));}
for(const t of data.trips){
  const type=routeOf(t).type;
  if(type===3){
    for(let i=1;i<t.stops.length;i++){
      const a=t.stops[i-1],b=t.stops[i],k=ovStopKey(a)+'>'+ovStopKey(b);
      if(ovStopKey(a)===ovStopKey(b)||busPairs.has(k))continue;
      busPairs.add(k);
      const base=segmentFor(a,b);
      if(!Number.isFinite(base.total)||base.pts.length<2)throw Error('Invalid bus path '+k);
      if(data.segments[k]||data.segments[ovStopKey(b)+'>'+ovStopKey(a)])continue;
      if(base.pts.length<=2)straight.push([a[4],b[4]]);
      else{
        const drawn=tripSeg(t,i-1);
        if(drawn.pts.length<2||!isFinite(drawn.total))throw Error('Invalid bus connection '+k);
        recovered++;
      }
    }
    continue;
  }
  const key=type+'_'+t.pattern;
  if(seen.has(key))continue;seen.add(key);

  let prev;
  for(let i=0;i<t.stops.length-1;i++){
    const s=tripSeg(t,i);
    if(!Number.isFinite(s.total)||s.pts.length<2)throw Error('Invalid segment '+key);
    const label=routeOf(t).name+' '+t.stops[i][4]+' → '+t.stops[i+1][4];
    if(prev){
      const d=distM(prev,s.pts[0]);
      if(d>.15)gaps.push([+d.toFixed(2),label,prev,s.pts[0]]);
    }
    prev=s.pts.at(-1);
    const id=type+'|'+s.pts[0]+'|'+prev+'|'+s.total.toFixed(1);
    if(sections.has(id))continue;sections.add(id);
    let far=0,count=0;
    for(let d=0;d<s.total;d+=4){
      const [x,y]=rawPointAtDist(s,d);
      const near=snapNearest(type===0?'tram':'rail',x*SNAP_KX,y*SNAP_KY,8);
      const delta=near?near.d:8;
      if(delta>1.5){bad[type]++;count++}
      samples[type]++;far=Math.max(delta,far)
    }
    if(process.env.TRACE&&count>100)console.log(label, t.stops[i].slice(2),s.pts.slice(0,2),s.pts.slice(-2),s.total,t._segs.raw[i].total)
    if(far>1.5)off.push([count,+far.toFixed(2),label]);
  }
}
console.log({busPairs:busPairs.size,recovered,straight:straight.length});
if(process.env.DETAIL)console.log(straight.slice(0,5));
console.log({date:data.meta.date,patterns:seen.size,sections:sections.size,gaps:gaps.length,off:off.length,samples,bad});
if(process.env.DETAIL)console.log(gaps.sort((a,b)=>b[0]-a[0]).slice(0,8),off.sort((a,b)=>b[0]-a[0]).slice(0,12));
if(gaps.length>0)process.exitCode=1;
