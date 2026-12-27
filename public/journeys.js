/* Journey search on the original timetable, independent of animation retiming.
   Group labelled platforms but preserve exact stop names on the itinerary. */
"use strict";
const Journey = (() => {
  const name=s=>s[4].replace(/\s*\((?:Steig |St\.)[^)]*\)$/i,"").trim();
  const dep=s=>s[6]??s[1],arr=s=>s[5]??s[0];
  const clock=t=>fmt(t).slice(0,5);
  function index(data){
    const stops=new Map(),lines=new Map();
    for(const trip of data.trips){
      const route=data.routes[trip.route],id=route.type+"-"+route.name;
      if(!lines.has(id))lines.set(id,{...route,id,trips:[]});
      lines.get(id).trips.push(trip);
      trip.stops.forEach((s,i)=>{
        if(s.border)return;
        const key=name(s);
        if(!stops.has(key))stops.set(key,[]);
        if(i<trip.stops.length-1)stops.get(key).push({trip,i,time:dep(s)});
      });
    }
    for(const list of stops.values())list.sort((a,b)=>a.time-b.time);
    return {stops,lines};
  }
  function search(network,from,to,time){
    if(!network.stops.has(from)||!network.stops.has(to)||from===to)return [];
    const found=[],changes=new Map();
    function scan(origin,earliest,first){
      for(const row of network.stops.get(origin)||[]){
        const {trip,i,time:t}=row;
        if(t<earliest||trip===first?.trip)continue;
        if(t>earliest+(first?2700:7200)||t>=86400)break;
        const a=trip.stops[i];
        if(first){
          const walk=distM(first.b.slice(2),a.slice(2));
          if(walk>280||t<first.end+120+walk/1.1)continue;
        }
        for(let j=i+1;j<trip.stops.length;j++){
          const b=trip.stops[j],end=arr(b);
          if(b.border||end<=t||end>=86400)continue;
          const leg={trip,i,j,a,b,start:t,end};
          if(name(b)===to){found.push(first?[first,leg]:[leg]);break}
          if(first||end>time+5400||name(b)===from)continue;
          const key=name(b)+'|'+b[2]+'|'+b[3];
          if(!changes.has(key)||changes.get(key).end>end)changes.set(key,leg);
        }
      }
    }
    scan(from,time,null);
    for(const first of changes.values())scan(name(first.b),first.end+120,first);
    found.sort((a,b)=>a.at(-1).end-b.at(-1).end||a.length-b.length||b[0].start-a[0].start);
    const used=new Set();
    return found.filter(legs=>{
      const key=legs[0].trip.id;
      if(used.has(key))return false;
      used.add(key);return true;
    }).slice(0,5);
  }
  return {index,search,clock,arr,dep,name};
})();
if(typeof module!=="undefined")module.exports=Journey;
