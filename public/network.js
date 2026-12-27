"use strict";
(()=>{
  const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const tr=(en,de)=>LANG==="de"?de:en;
  const {clock,arr,dep}=Journey;
  const icon=d=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" aria-hidden="true">'+d+'</svg>';
  const signs=[
    icon('<path d="M7 6h13M7 12h13M7 18h13M3 6h.1M3 12h.1M3 18h.1"/>'),
    icon('<circle cx="6" cy="18" r="3"/><circle cx="18" cy="6" r="3"/><path d="M9 18h7a3 3 0 1 0 0-6H8a3 3 0 1 1 0-6h7"/>'),
    icon('<circle cx="12" cy="12" r="9"/><path d="m16 8-2.6 5.4L8 16l2.6-5.4Z"/>')
  ];
  const pane=$("networkPanel"),tabs=Array.from($("tabs3").children);
  let page=-1,previous=null,network,from="Hauptbahnhof",to="Augustusplatz",when=null,filter="",selectedLine=null;
  const actions=[];
  const bind=(fn)=>'data-action="'+(actions.push(fn)-1)+'"';
  const btn=(title,fn,cls="")=>'<button type="button" class="'+cls+'" '+bind(fn)+'>'+title+'</button>';
  const badge=trip=>'<strong class="lineNo" style="background:'+colorOf(trip)+'">'+esc(routeOf(trip).name)+'</strong>';
  const locations={
    centre:[12.38035,51.34365,16.85,63,8], skyline:[12.378,51.3405,15.4,59,-24],
    nord:[12.40096,51.36416,18.3,64,120], mdr:[12.3868,51.3208,18.4,58,-114],
    leutzsch:[12.3038,51.35393,17.9,59,-60], zeppelin:[12.3473,51.3397,18.1,62,-55],
    lindenau:[12.32153,51.33377,18,63,45],portal:[12.38703,51.35095,18.75,61,-140],
    region:[12.387,51.34,10.1,0,0]
  };
  const names={centre:['Station square','Bahnhofsvorplatz'],skyline:['City centre','Innenstadt'],nord:['Leipzig Nord'],mdr:['Leipzig MDR'],leutzsch:['Leipzig-Leutzsch'],zeppelin:['Zeppelinbrücke'],lindenau:['Leipzig-Lindenau'],portal:['City Tunnel · Nord'],region:['Leipzig region','Leipzig & Umland']};
  for(const [id,[lng,lat,zoom,pitch,bearing]] of Object.entries(locations)){
    CAMERAS[id]={center:[lng,lat],zoom,pitch,bearing};
    if(id!=="centre")$("camera").add(new Option(id,id),id==="skyline"?1:undefined);
  }
  // Link directly to a named view without accepting arbitrary coordinates.
  const view=new URLSearchParams(location.search).get("view");
  if(view&&Object.hasOwn(CAMERAS,view)&&!window.__lnrResume){
    $("camera").value=view;
    map.jumpTo(CAMERAS[view]);
  }
  $("camera").addEventListener("change",()=>{
    const url=new URL(location.href);
    url.searchParams.set("view",$("camera").value);
    history.replaceState(history.state,"",url);
  });
  function localize(){
    tabs.forEach((b,i)=>{
      b.innerHTML=signs[i]+[tr("Lines","Linien"),tr("Plan a trip","Fahrplan"),tr("Explore","Entdecken")][i];
    });
    for(const o of $("camera").options)if(names[o.value])o.textContent=names[o.value][LANG==="de"?1:0]||names[o.value][0];
    $("coverage").textContent=tr("Timetable · Not GPS","Fahrplan · Kein GPS");
  }
  
  function close(){
    page=-1;pane.hidden=true;tabs.forEach(t=>t.setAttribute("aria-expanded","false"));
  }
  function update(){
    if(!state.data)return false;
    if(previous!==state.data){
      previous=state.data;network=Journey.index(previous);when=null;
    }
    return true;
  }
  function open(i){
    if(page===i){close();return}
    if(EX.on)stopExplore();
    deselect();
    for(const id of ["sky","layers","about","exMenu","adCard","searchPanel"])$(id).style.display="none";
    page=i;pane.hidden=false;selectedLine=null;
    tabs.forEach((t,j)=>t.setAttribute("aria-expanded",String(j===i)));
    if(i===1)when=clock(Math.ceil(state.t/60)*60);
    render();
  }
  function render(){
    if(page<0)return;
    actions.length=0;
    pane.innerHTML='<div class="top3"><h2>'+[tr("All lines","Alle Linien"),tr("Plan a trip","Verbindung suchen"),tr("Explore Leipzig","Leipzig entdecken")][page]+'</h2>'+btn("×",close,"close3")+'</div><div id="body3"></div>';
    pane.querySelector(".close3").ariaLabel=tr("Close","Schließen");
    if(!update())return;
    [lines,plan,discover][page]();
    pane.scrollTop=0;
  }
  function enable(trip){
    const id={0:"modeTram",3:"modeBus",2:"modeTrain"}[routeOf(trip).type];
    if($(id).classList.contains("off"))$(id).click();
  }
  function jump(trip,i,ride){
    if(!state.data.trips.includes(trip)){render();return}
    close();enable(trip);stopLive();
    state.t=clamp(trip.stops[i][1]+.1,0,86399);
    state.speed=ride?2:5;$("speed").value=String(state.speed);
    state.playing=true;$("play").textContent="❚❚";$("slider").value=state.t;
    lastVehRender=0;drawHistogram();repaint();
    if(ride){select(trip);$("rideBtn").click();if(EX.ride)EX.ride.seat="front"}
    else showVehicle(trip);
  }
  function lines(){
    const area=$("body3");
    if(selectedLine){
      const line=network.lines.get(selectedLine);
      if(!line){selectedLine=null;return lines()}
      const candidates=line.trips.filter(t=>t.stops.at(-1)[0]>state.t&&t.stops[0][1]<86400);
      const opts=(candidates.length?candidates:line.trips).slice().sort((a,b)=>a.stops[0][1]-b.stops[0][1]);
      const shown=new Map();
      for(const t of opts)if(!shown.has(t.headsign))shown.set(t.headsign,t);
      area.innerHTML=btn("‹ "+tr("All lines","Alle Linien"),()=>{selectedLine=null;render()},"back3")+
        '<div class="lineHead">'+badge(opts[0])+'<select id="directions" aria-label="'+tr("Destination","Fahrziel")+'">'+Array.from(shown,([name])=>'<option>'+esc(name)+'</option>').join("")+'</select></div><div id="sequence"></div>';
      function sequence(){
        const t=Array.from(shown.values())[$("directions").selectedIndex];
        const i=Math.max(0,t.stops.findIndex(s=>!s.border&&s[1]>=0));
        $("sequence").innerHTML='<p>'+tr("Scheduled trip · Select a stop to visit it.","Fahrplanfahrt · Halt auf der Karte anzeigen.")+'</p>'+
          '<div class="actions3">'+btn(tr("Follow","Verfolgen"),()=>{if(positionNow(t)){close();enable(t);showVehicle(t)}else jump(t,i,false)})+
          btn(tr("Ride in cab","Mitfahren"),()=>jump(t,i,true),"primary3")+'</div>'+
          t.stops.map((s,k)=>s.border?"":btn('<time>'+clock(dep(s))+'</time><span>'+esc(s[4])+'</span>',()=>{
            close();enable(t);showRoute(t);const q=k?tripSeg(t,k-1).pts.at(-1):tripSeg(t,0).pts[0];
            map.flyTo({center:q,pitch:57,zoom:18.3,duration:950});
          },"station3")).join("");
      }
      $("directions").onchange=sequence;sequence();return;
    }
    area.innerHTML='<input id="lineFilter" aria-label="'+tr('Filter lines','Linien filtern')+'" placeholder="'+tr("Line or destination","Linie oder Ziel")+'" autocomplete="off"><div id="groups3"></div>';
    function show(){
      const groups=[];
      for(const type of [0,2,3]){
        const rows=Array.from(network.lines.values()).filter(l=>l.type===type&&(l.name.toLowerCase().includes(filter.toLowerCase())||l.trips.some(t=>t.headsign.toLowerCase().includes(filter.toLowerCase())))).sort((a,b)=>a.name.localeCompare(b.name,"de",{numeric:true}));
        if(rows.length)groups.push('<h3>'+modeName(type)+' · '+rows.length+'</h3><div class="lineGrid">'+rows.map(l=>btn(badge(l.trips[0]),()=>{selectedLine=l.id;render()})).join("")+'</div>');
      }
      $("groups3").innerHTML=groups.join("")||'<p>'+tr("No lines found.","Keine Linien gefunden.")+'</p>';
    }
    $("lineFilter").value=filter;$("lineFilter").oninput=e=>{filter=e.target.value;show()};show();
  }
  function plan(){
    const field=(id,label,value)=>'<label>'+label+'<input autocomplete="off" list="stops3" id="'+id+'" value="'+esc(value)+'" required></label>';
    $("body3").innerHTML='<form id="plan3">'+field("from3",tr("From","Von"),from)+field("to3",tr("To","Nach"),to)+
      '<datalist id="stops3">'+Array.from(network.stops.keys()).sort().map(k=>'<option value="'+esc(k)+'"></option>').join("")+'</datalist>'+
      '<div class="actions3"><input id="when3" type="time" required aria-label="'+tr("Departure","Abfahrt")+'" value="'+when+'">'+
      btn("⇅",()=>{const f=$("from3");[f.value,$("to3").value]=[$("to3").value,f.value]},"swap3")+
      '<button class="primary3">'+tr("Search","Suchen")+'</button></div></form><p>'+tr("Two-hour departure window · Up to one change. Allow extra time between platforms.","Abfahrten in zwei Stunden · Maximal ein Umstieg. Wege zwischen Bahnsteigen prüfen.")+'</p><div id="connections" aria-live="polite"></div>';
    $("plan3").onsubmit=e=>{
      e.preventDefault();from=$("from3").value.trim();to=$("to3").value.trim();when=$("when3").value;
      const [h,m]=when.split(":").map(Number);
      const results=Journey.search(network,from,to,h*3600+m*60);
      $("connections").innerHTML=results.map(legs=>'<article><b>'+clock(legs[0].start)+' → '+clock(legs.at(-1).end)+'</b><small>'+Math.ceil((legs.at(-1).end-legs[0].start)/60)+' min</small>'+
        legs.map(leg=>'<div class="leg3">'+badge(leg.trip)+'<div>'+esc(leg.a[4])+' → '+esc(leg.b[4])+'<p>'+clock(leg.start)+' · '+esc(leg.trip.headsign)+'</p></div></div><div class="actions3">'+btn(tr("Follow","Verfolgen"),()=>jump(leg.trip,leg.i,false))+btn(tr("Ride","Mitfahren"),()=>jump(leg.trip,leg.i,true),"primary3")+'</div>').join("")+'</article>').join("")||'<p>'+tr("No match. Choose two different stops from the suggestions or try an earlier time.","Kein Treffer. Bitte zwei verschiedene Halte aus der Liste oder eine frühere Zeit wählen.")+'</p>';
    };
    for(const id of ["from3","to3"])$(id).onfocus=e=>e.target.select();
    $("plan3").requestSubmit();
  }
  let collected=new Set();
  try{collected=new Set(JSON.parse(localStorage.getItem("netz3.photos")||"[]"))}catch{}
  window.collectPostcard=()=>{
    const p=EX.on?[EX.lon,EX.lat]:map.getCenter().toArray();
    const sight=SIGHTS.map(s=>({s,d:distM(s.at,p)})).sort((a,b)=>a.d-b.d)[0];
    if(sight.d>130||collected.has(sight.s.id))return;
    collected.add(sight.s.id);
    try{localStorage.setItem("netz3.photos",JSON.stringify([...collected]))}catch{}
    $("phNote").textContent=tr("Postcard collected","Postkarte gesammelt")+" · "+collected.size+"/"+SIGHTS.length;
  };
  function discover(){
    $("body3").innerHTML='<div class="actions3">'+btn(tr("Walk here","Zu Fuß"),()=>{close();startExplore("walk")})+btn(tr("Drive here","Auto fahren"),()=>{close();startExplore("car")})+'</div>'+
      '<h3>'+tr("Tracks & crossings","Gleise & Brücken")+'</h3><div class="places3">'+['nord','leutzsch','mdr','zeppelin','portal','region'].map(k=>btn(names[k][LANG==="de"?1:0]||names[k][0],()=>{close();$("camera").value=k;$("camera").dispatchEvent(new Event("change"))})).join("")+'</div>'+
      '<h3>'+tr("Postcards","Postkarten")+' · '+collected.size+' / '+SIGHTS.length+'</h3><p>'+tr("Choose a sight, then take a photo nearby. Your collection stays on this device.","Wähle ein Ziel und fotografiere es vor Ort. Die Sammlung bleibt auf diesem Gerät.")+'</p>'+
      SIGHTS.map((s,i)=>btn('<time>'+(collected.has(s.id)?"✓":String(i+1).padStart(2,"0"))+'</time><span>'+esc(s[LANG])+'</span> ›',()=>{close();goToSight(s)},"station3")).join("");
  }
  tabs.forEach((b,i)=>b.onclick=()=>open(i));
  pane.addEventListener("click",e=>{const b=e.target.closest("[data-action]");if(b)actions[+b.dataset.action]?.()});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")close()});
  document.addEventListener("pointerdown",e=>{if(page>=0&&!pane.contains(e.target)&&!$("tabs3").contains(e.target))close()});
  $("langBtn").addEventListener("click",()=>{localize();render()});
  $("camera").addEventListener("change",()=>{if(state.follow||state.selected||selectedStop)deselect()});
  window.onScheduleReady=()=>{if(page>=0)render()};
  localize();
})();
