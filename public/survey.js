/* Leipzig LoD2. A tile contains whole solids, in the same 300 m chunks as
   streets. Decode only visible tiles, use OSM elsewhere and on a failed fetch. */
"use strict";
const SURVEY = {
  files:new Set(), loaded:new Map(), chunks:new Map(), versions:new Map(), pending:0,
  stats:{loaded:0, failed:0}, enabled: !location.search.includes("survey=0"),
  version(k){ return this.versions.get(k)||0; },
  decode(buffer){
    const d=new DataView(buffer), chunks=new Map();
    let i=0;
    const u16=()=>{i+=2;return d.getUint16(i-2,true)};
    const signed=()=>{i+=2;return d.getInt16(i-2,true)};
    while(i<d.byteLength){
      const x=u16(), y=u16(), k=x+","+y, n=u16(), size=d.getUint32(i,true); i+=4;
      const pts=[], faces=[];
      let height=0,x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for(let j=0;j<n;j++){
        const X=x*300+signed()/20,Y=y*300+signed()/20,z=signed()/20;
        pts.push([X,Y,z]); height=Math.max(height,z);
        x0=Math.min(x0,X); y0=Math.min(y0,Y); x1=Math.max(x1,X); y1=Math.max(y1,Y);
      }
      const end=i+size;
      while(i<end){
        const kind=d.getUint8(i++), count=u16(), idx=new Uint16Array(count);
        for(let j=0;j<count;j++) idx[j]=u16();
        faces.push({kind,idx});
      }
      if(!chunks.has(k)) chunks.set(k,[]);
      chunks.get(k).push({pts,faces,height,x0,x1,y0,y1});
    }
    return chunks;
  },
  swap(tile,chunks){
    const dirty=new Set();
    for(const [k,list] of chunks){
      if(this.loaded.has(tile)&&this.loaded.get(tile)===chunks)this.chunks.delete(k);
      else this.chunks.set(k,list);
      const [x,y]=k.split(",").map(Number);
      for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++)dirty.add(a+","+b);
    }
    for(const k of dirty)this.versions.set(k,this.version(k)+1);
  },
  async fetchTile(tile){
    this.pending++;this.loaded.set(tile,null);
    try{
      const response=await fetch("survey/"+tile+".bin");
      if(!response.ok)throw Error(response.status);
      const chunks=this.decode(await response.arrayBuffer());
      this.swap(tile,chunks); this.loaded.set(tile,chunks); this.stats.loaded++;
    }catch(error){
      this.stats.failed++;setTimeout(()=>this.loaded.delete(tile),30000);
    }finally{this.pending--;map.triggerRepaint()}
  },
  update(){
    if(!this.enabled||!this.files.size||map.getZoom()<14||performance.now()-(this.at||0)<250)return;
    this.at=performance.now();
    const p=typeof POV!=="undefined"&&POV.on?POV:map.getCenter();
    const x=(p.lon??p.lng)*C_KX/1200,y=p.lat*C_KY/1200;
    const distance=k=>{const [a,b]=k.split("_").map(Number);return Math.hypot(a+.5-x,b+.5-y)};
    for(const [k,v] of this.loaded)if(v&&distance(k)>3.4){
      this.swap(k,v);this.loaded.delete(k);
    }
    const R=phoneish()?1.55:2.1;
    const wanted=Array.from(this.files).filter(k=>!this.loaded.has(k)&&distance(k)<R).sort((a,b)=>distance(a)-distance(b));
    for(const k of wanted.slice(0,3-this.pending))this.fetchTile(k);
  },
  // Match a map polygon to nearby measured roof triangles. A roof can
  // cross a chunk edge. Never draw the two versions on top of each other.
  covers(poly){
    if(!this.enabled)return false;
    const ring=poly[0],N=ring.length-1;
    let x=0,y=0;
    for(let i=0;i<N;i++){x+=ring[i][0]*C_KX/N;y+=ring[i][1]*C_KY/N;}
    const X=Math.floor(x/300),Y=Math.floor(y/300);
    const inside=(a,b,c,u,v)=>{
      const side=(p,q)=>(q[0]-p[0])*(v-p[1])-(q[1]-p[1])*(u-p[0]);
      const l=side(a,b),m=side(b,c),n=side(c,a);
      return (l>=0&&m>=0&&n>=0)||(l<=0&&m<=0&&n<=0);
    };
    const probes=[[x,y],...Array.from({length:5},(_,i)=>{
      const p=ring[Math.floor(i*N/5)];
      return [x*.16+.84*p[0]*C_KX,y*.16+.84*p[1]*C_KY];
    })];
    let hits=0;
    for(let a=X-1;a<=X+1;a++)for(let b=Y-1;b<=Y+1;b++){
      const list=this.chunks.get(a+","+b); if(!list)continue;
      for(const s of list)for(const p of probes){
        if(p.hit||p[0]<s.x0||p[0]>s.x1||p[1]<s.y0||p[1]>s.y1)continue;
        outer:for(const {kind,idx} of s.faces)if(kind!==1)for(let i=0;i<idx.length;i+=3){
          if(inside(s.pts[idx[i]],s.pts[idx[i+1]],s.pts[idx[i+2]],...p)){
            if(p===probes[0]||++hits>=2)return true;
            p.hit=true;break outer;
          }
        }
      }
    }
    return false;
  },
  emit(key,toLocal,paint){
    if(!this.enabled)return;
    for(const s of this.chunks.get(key)||[]){
      const points=s.pts.map(([x,y,z])=>[...toLocal([x/C_KX,y/C_KY]),z]);
      const seed=hash2(Math.round(s.x0),Math.round(s.y0),73);
      const h=s.height, sid=h<4?3:h>32?4:h<12?0:1;
      const wall=cpick(h>32?PAL.office:h<12?PAL.house:PAL.block,seed);
      const roof=cpick(seed<.25?PAL.slate:PAL.roofT,hash2(Math.round(s.x0),Math.round(s.y1),21));
      for(const {kind,idx} of s.faces){
        const col=kind===1?wall:kind===2?cpick(PAL.roofF,seed):roof;
        const origin=points[idx[0]];
        const uv=p=>kind===1?[Math.hypot(p[0]-origin[0],p[1]-origin[1]),p[2],h,1+sid*.04]:[p[0],p[1],0,kind];
        for(let i=0;i<idx.length;i+=3){
          const a=points[idx[i]],b=points[idx[i+1]],c=points[idx[i+2]];
          paint(seed,a,b,c,col,uv(a),uv(b),uv(c));
        }
      }
    }
  }
};
fetch("survey/index.json").then(r=>r.json()).then(d=>{SURVEY.files=new Set(d.files);map.triggerRepaint()}).catch(()=>{SURVEY.enabled=false});
