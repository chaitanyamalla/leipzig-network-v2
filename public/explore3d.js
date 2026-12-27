/* Explore mode at street level:
   - a real eye-level camera for walking, driving and riding (sky, horizon and haze included)
   - sights: jump to a place, sit down on a bench, wave
   - photos: take a picture, share it with the phone's own share menu, copy or save it (nothing is uploaded)
   - rides: wait at a stop, get on a tram, bus or S-Bahn, look out of the window, get off at any stop
   Uses the explore mode of the main page (EX, FZ, VEH, exStep ...), city3d.js, landmarks3d.js and models3d.js. */
"use strict";
const deUI = () => LANG === "de", L2 = (en, de) => deUI() ? de : en;

/* ---------------- the camera ---------------- */
const POV = {on:false, lon:0, lat:0, dx:0, dy:1, fov:36.86989764584402, near:0.3, saved:null};
const FOV0 = 36.86989764584402;
// a camera at a point (metres above the ground), looking along bearing; pitch 90 = level (the map allows up to 85)
// up: how far to look above the horizon (degrees). The map cannot tilt past level, so the picture is shifted instead, like a shift lens
function povCamera(lon, lat, z, bearing, pitch, fov, up = 0){
  const low = Math.max(0, 0.6 - z); z += low;                     // in a cutting: the map's own camera stays above the ground, ours goes down (povMatrix)
  const tr = map.transform, H = tr.height, p = clamp(pitch, 5, 84.8)*Math.PI/180, b = bearing*Math.PI/180;
  if (!POV.on){ POV.on = true; document.body.classList.add("pov"); map.setMaxPitch(85); map.setMaxZoom(24.5);
    if (innerWidth <= 700){ const a = document.querySelector(".maplibregl-ctrl-attrib"); if (a){ a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); } } }      // the credits fold into their (i) button
  if (Math.abs(tr.fov - fov) > 0.01){
    tr.fov = Math.min(fov, 60);                                   // the map allows at most 60 degrees; phones held upright need more
    if (fov > 60 && typeof tr._fov === "number" && tr._calcMatrices){ tr._fov = fov*Math.PI/180; tr._calcMatrices(); }
  }
  fov = tr.fov;                                                    // what the map really uses, or the camera would stand in the wrong place
  const d = z/Math.cos(p), ppm = 0.5/Math.tan(fov*Math.PI/360)*H/d, k = exK(lat);
  const zoom = Math.log2(ppm*40075016.686*Math.cos(lat*Math.PI/180)/512), g = d*Math.sin(p);
  Object.assign(POV, {low, lon, lat, z:z - low, dx:Math.sin(b), dy:Math.cos(b), ppm, fov, pitch:clamp(pitch, 5, 84.8), H});
  POV.shift = clamp(Math.tan(clamp(up, 0, 45)*Math.PI/180)/Math.tan(fov*Math.PI/360)*0.5, 0, 0.46);                      // share of the height
  map.jumpTo({center:[lon + Math.sin(b)*g/k[0], lat + Math.cos(b)*g/k[1]], zoom, bearing, pitch:POV.pitch, padding:{top:2*POV.shift*H, bottom:0, left:0, right:0}});
  povSky();
}
function povOff(){
  if (!POV.on) return;
  POV.on = POV.tunnel = false; document.body.classList.remove("pov");
  map.transform.fov = FOV0; map.jumpTo({padding:{top:0, bottom:0, left:0, right:0}}); FOG_U.uFog.value = 0; $("map").style.background = "";
  map.setMaxZoom(22); if (map.getPitch() > 72) map.jumpTo({pitch:72}); map.setMaxPitch(72);
}
// our 3D layers see from arm's length to the horizon (the map itself would cut off after a few hundred metres)
function povMatrix(m){
  if (!POV.on) return m;
  const o = Array.from(m); if (POV.low){ const s = POV.low*maplibregl.MercatorCoordinate.fromLngLat([POV.lon, POV.lat], 0).meterInMercatorCoordinateUnits(); for (let i = 0; i < 4; i++) o[12 + i] += m[8 + i]*s; }
  const n = POV.near*POV.ppm, f = 3200*POV.ppm, A = (f + n)/(f - n), B = -2*f*n/(f - n);
  for (let i = 0; i < 4; i++) o[i*4 + 2] = A*o[i*4 + 3];
  o[14] += B; return o;
}
// sky and haze behind the map: the horizon moves with the tilt
function skyColours(){
  const day = atm.day, gold = atm.golden, wet = atm.wet || 0, mix = (a, b, c) => mixRGB(mixRGB(mixRGB(a, b, gold), [0.66, 0.70, 0.74], wet*0.8), c, 1 - day);
  return {top:mix([0.36, 0.62, 0.90], [0.42, 0.50, 0.74], [0.03, 0.05, 0.13]), mid:mix([0.62, 0.80, 0.95], [0.86, 0.70, 0.68], [0.07, 0.10, 0.22]), hor:mix([0.85, 0.92, 0.96], [1.0, 0.80, 0.60], [0.16, 0.20, 0.32])};
}
const cssRGB = c => `rgb(${c.map(v => Math.round(clamp(v, 0, 1)*255)).join(",")})`;
function horizonY(){ const t = Math.tan(POV.fov*Math.PI/360); return clamp(0.5 + (POV.shift || 0) - Math.tan((90 - POV.pitch)*Math.PI/180)/t*0.5, -2, 1); }    // share of the height
function povSky(){
  const s = skyColours(), h = horizonY()*100, key = [cssRGB(s.top), cssRGB(s.hor), h.toFixed(1)].join();
  FOG_U.uFogC.value.setRGB(...s.hor); FOG_U.uFog.value = (atm.wet || atm.snow ? 1/750 : 1/1500)/POV.ppm;
  if (POV.sky === key && $("map").style.background) return; POV.sky = key;
  $("map").style.background = `linear-gradient(${cssRGB(s.top)} ${(h - 62).toFixed(1)}%, ${cssRGB(s.mid)} ${(h - 16).toFixed(1)}%, ${cssRGB(s.hor)} ${h.toFixed(1)}%, ${cssRGB(s.hor.map((v, i) => v*0.93 + [0.92, 0.91, 0.88][i]*0.07*atm.day))} 100%)`;
}

/* ---------------- camera of the walk and drive mode: behind the person or car ---------------- */
const CAMX = {vz:20, bdist:null};
const exBaseDist = () => EX.mode === "walk" ? 6.2 : Math.max(5.5, VEH[EX.vtype].lead*0.72);
const camZ = () => EX.on ? CAMX.vz : map.getZoom();
function exCamera(dt, view){
  if (FZ.target !== null){ FZ.target = clamp(FZ.target, ...camRange()); CAMX.vz += (FZ.target - CAMX.vz)*Math.min(1, dt*10); if (Math.abs(FZ.target - CAMX.vz) < 0.004){ CAMX.vz = FZ.target; FZ.target = null; } }
  const sit = !!EX.sit, dist = exBaseDist()*2**(20 - CAMX.vz), b = view*Math.PI/180, k = exK(EX.lat), head = sit ? 1.05 : EX.mode === "walk" ? 1.55 : 1.2;
  const shaft = entranceIn(), elev = clamp((EX.mode === "walk" ? 11 : 15) - EX.look.pitch + shaftTilt(shaft, view, dist, dt), 2, 74)*Math.PI/180, zb = exZ() + wetZ();
  // keep the camera out of the walls behind us
  let back = dist*Math.cos(elev);
  if (back < 40) for (let d = 0.8; d < back; d += 0.5){
    const x = (EX.lon - COL.lon0)*COL.kx - Math.sin(b)*d, y = (EX.lat - COL.lat0)*COL.ky - Math.cos(b)*d;
    if (zb < -1 && zb + head + d*Math.tan(elev) < 0.5 && !inOpening(EX.lon - Math.sin(b)*d/k[0], EX.lat - Math.cos(b)*d/k[1]) && !(shaft && inPassage(shaft, EX.lon - Math.sin(b)*d/k[0], EX.lat - Math.cos(b)*d/k[1]))){ back = Math.max(shaft ? 1 : 3, d - 0.6); break; }      // the wall of an underpass
    if (hitBuilding(x, y, 0.25)){ back = Math.max(EX.mode === "walk" ? 2 : 5, d - 0.4); break; }
  }
  CAMX.back = CAMX.back === undefined || back < CAMX.back ? back : CAMX.back + (back - CAMX.back)*Math.min(1, dt*3);
  let z = Math.max(0.9, head + CAMX.back*Math.tan(elev));
  if (zb < -2.5 && [0, 0.5, 1].some(f => onSlab(EX.lon - Math.sin(b)*CAMX.back*f/k[0], EX.lat - Math.cos(b)*CAMX.back*f/k[1]))) CAMX.roof = Math.min(1, (CAMX.roof || 0) + dt*3); else CAMX.roof = Math.max(0, (CAMX.roof || 0) - dt*1.5);
  if (CAMX.roof) z += (Math.min(z, -1.5 - zb) - z)*CAMX.roof;                      // duck under the bridge
  if (shaft && inPassage(shaft, EX.lon - Math.sin(b)*CAMX.back/k[0], EX.lat - Math.cos(b)*CAMX.back/k[1])) z = Math.min(z, 2.4 - shaft.D - zb);      // under its ceiling
  POV.near = 0.35;
  povCamera(EX.lon - Math.sin(b)*CAMX.back/k[0], EX.lat - Math.cos(b)*CAMX.back/k[1], zb + z, view, 90 - elev*180/Math.PI + 6, EX.mode === "walk" ? 55 : 50, EX.look.pitch - 9);
}

/* ---------------- sights: places to walk to, each with a bench that looks at them ---------------- */
// [id, name, German name, icon, lon, lat of what you see, where you stand: metres east/north of it]
const SIGHTS = [
  ["volki", "Battle of the Nations Monument", "Völkerschlachtdenkmal", "🗿", 12.413317, 51.312324, -92, 101],
  ["hbf", "Main station", "Hauptbahnhof", "🚉", 12.381883, 51.345429, -76, -132],
  ["altesrathaus", "Market & Old Town Hall", "Markt & Altes Rathaus", "🏛️", 12.375345, 51.340378, -45, 0],
  ["mende", "Augustusplatz & Mende fountain", "Augustusplatz & Mendebrunnen", "⛲", 12.38062, 51.33836, 6, 32],
  ["oper", "Opera", "Oper", "🎭", 12.381452, 51.340487, -35, -95],
  ["thomas", "St Thomas & Bach", "Thomaskirche & Bach", "🎼", 12.372612, 51.33934, 0, -36],
  ["nikolai", "St Nicholas & column", "Nikolaikirche & Säule", "🕊️", 12.37853, 51.340315, -29, 34],
  ["neuesrathaus", "New Town Hall", "Neues Rathaus", "🏰", 12.372518, 51.336254, 103, -37],
  ["gericht", "Federal Court", "Bundesverwaltungsgericht", "⚖️", 12.369779, 51.333122, 93, -78],
  ["arena", "Stadium", "Stadion", "⚽", 12.348282, 51.345709, 165, -196],
  ["zoo", "Zoo: Gondwanaland", "Zoo: Gondwanaland", "🐘", 12.371503, 51.350472, 134, -113],
  ["russ", "Russian church", "Russische Kirche", "⛪", 12.396963, 51.324119, 55, 20],
  ["panometer", "Panometer", "Panometer", "🌄", 12.386788, 51.314247, 65, 38],
  ["glashalle", "Trade Fair glass hall", "Neue Messe", "🏟️", 12.401479, 51.396805, -33, 187],
].map(([id, en, de, icon, lon, lat, e, n]) => { const la = lat + n/C_KY, lo = lon + e/C_KX;
  return {id, en, de, icon, lon, lat, at:[lo, la], look:(Math.atan2(-e, -n)*180/Math.PI + 360) % 360, benches:null}; });
const placeSight = s => {              // move the benches to free ground once the buildings around are known
  if (s.benches) return s.benches;
  const h = s.look*Math.PI/180, r = [Math.cos(h), -Math.sin(h)], out = [];
  for (const off of [-3.2, 0, 3.2]){
    let lo = s.at[0] + r[0]*off/C_KX, la = s.at[1] + r[1]*off/C_KY;
    for (let i = 0; i < 40; i++){ const w = i*2.4, d = i*0.9, x = lo + Math.cos(w)*d/C_KX, y = la + Math.sin(w)*d/C_KY; if (!hitBuilding((x - COL.lon0)*COL.kx, (y - COL.lat0)*COL.ky, 1.4) && !waterAt(x, y)){ lo = x; la = y; break; } }
    if (!out.some(b => Math.hypot((b.lon - lo)*C_KX, (b.lat - la)*C_KY) < 2.4)) out.push({lon:lo, lat:la, brg:s.look, h:0.46});
  }
  return (s.benches = out);
};
function waterAt(lon, lat){
  const k = Math.round(lon*4000) + "," + Math.round(lat*6000); if (waterAt.k !== k){ waterAt.k = k; waterAt.f = map.querySourceFeatures(vectorSrc, {sourceLayer:"water"}).flatMap(f => polysOf(f.geometry).map(openWater)); }
  return waterAt.f.some(p => pointInRing(lon, lat, p[0]) && !p.slice(1).some(r => pointInRing(lon, lat, r)));
}
const benchGeometry = () => { const w = [0.66, 0.46, 0.28], m = [0.20, 0.23, 0.25], p = [];
  for (let i = 0; i < 4; i++) p.push([G3.box(0.10, 1.8, 0.035, -0.20 + i*0.125, 0, 0.45), w]); for (let i = 0; i < 3; i++) p.push([G3.box(0.03, 1.8, 0.10, -0.30 - i*0.025, 0, 0.60 + i*0.13), w]);
  for (const y of [-0.75, 0.75]) p.push([G3.box(0.52, 0.05, 0.05, -0.02, y, 0.41), m], [G3.box(0.05, 0.05, 0.42, 0.18, y, 0.21), m], [G3.box(0.05, 0.05, 0.42, -0.24, y, 0.21), m], [G3.box(0.05, 0.05, 0.5, -0.30, y, 0.66), m]);
  return mergeParts(p); };
function placeExplore(L, o, m0){                 // called by the vehicle layer: benches and the inside of the vehicle
  if (!L.bench){ const mat = withFog(new THREE.MeshLambertMaterial({vertexColors:true}), null, "plain"); L.bench = new THREE.InstancedMesh(benchGeometry(), mat, 60); L.bench.frustumCulled = false; L.scene.add(L.bench); L.bT = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]; }
  let n = 0; const [m, q, v, s, ax] = L.bT;
  if (map.getZoom() >= 16) for (const S of SIGHTS) for (const b of S.benches || []){
    const g = b.G || (b.G = mercOrigin(b.lon, b.lat)), k = g.m/m0; if (n >= 60) break;
    L.bench.setMatrixAt(n++, m.compose(v.set((g.x - o.x)/m0, -(g.y - o.y)/m0, 0.10), q.setFromAxisAngle(ax, Math.PI/2 - b.brg*Math.PI/180), s.set(k, k, k)));
  }
  L.bench.count = n; L.bench.instanceMatrix.needsUpdate = true;
  placeInterior(L, o, m0);
}
function goToSight(s, then){
  if (EX.ride) leaveRide(true);
  $("exMenu").style.display = "none"; if (EX.on) standUp(); EX.esc = null;
  const start = () => {
    EX.lon = s.at[0]; EX.lat = s.at[1]; EX.heading = EX.camBrg = s.look; EX.speed = 0; EX.look.brg = EX.look.pitch = 0;
    buildColliders(); const b = placeSight(s)[1] || s.benches[0], h = s.look*Math.PI/180;
    EX.lon = b.lon - Math.sin(h)*1.6/C_KX; EX.lat = b.lat - Math.cos(h)*1.6/C_KY; freeSpot(); EX.sight = s; EX.look.pitch = 17; CAMX.back = undefined;
    updateExHUD(); repaint(); if (then) then();
  };
  if (EX.on) povOff();
  map.jumpTo({center:s.at, zoom:17.6, pitch:60, bearing:s.look});
  if (!EX.on || EX.mode !== "walk") startExplore("walk");
  start();
  // the buildings of a far-away place arrive a moment later: look for free ground again
  let tries = 0; const again = () => { if (!EX.on || EX.sight !== s || EX.speed || EX.sit || EX.ride) return; if (COL.stale || tries < 2){ s.benches = null; start(); then = null; } if (++tries < 4) setTimeout(again, 900); }; setTimeout(again, 900);
}

/* ---------------- sitting ---------------- */
function nearestBench(max){ let best = null; for (const s of SIGHTS) for (const b of s.benches || []){ const d = Math.hypot((b.lon - EX.lon)*C_KX, (b.lat - EX.lat)*C_KY); if (d < max && (!best || d < best.d)) best = {b, d}; } return best && best.b; }
function sitDown(){
  if (!EX.on || EX.mode !== "walk" || EX.ride) return;
  const b = nearestBench(9); EX.speed = 0;
  if (b){ const h = b.brg*Math.PI/180; EX.lon = b.lon; EX.lat = b.lat; EX.heading = b.brg; EX.sit = {h:0.60}; EX.lon -= Math.sin(h)*0.02/C_KX; }
  else EX.sit = {h:0.17};                                       // on the ground
  updateExHUD(); repaint();
}
function standUp(){ if (!EX.sit) return; const b = nearestBench(1); EX.sit = null; if (b){ const h = b.brg*Math.PI/180; EX.lon += Math.sin(h)*0.9/C_KX; EX.lat += Math.cos(h)*0.9/C_KY; } updateExHUD(); }
function waveNow(){ EX.wave = true; clearTimeout(waveNow.t); waveNow.t = setTimeout(() => { EX.wave = false; repaint(); }, 4000); }
// turn round to the camera and wave: the sight is behind you in the picture
function selfie(){ if (EX.ride) return; EX.selfie = !EX.selfie; EX.speed = 0; if (EX.selfie){ CAMX.vz = Math.max(CAMX.vz, 21); waveNow(); } updateExHUD(); repaint(); }

/* ---------------- rides ---------------- */
const RIDE_SEATS = {right:["Window seat, right", "Fensterplatz rechts"], left:["Window seat, left", "Fensterplatz links"], front:["Front view", "Blick nach vorn"], aisle:["Standing in the aisle", "Stehplatz im Gang"]};
const modeIcon = ty => ty === 0 ? "🚊" : ty === 2 ? "🚆" : "🚌";
// departures of the stops around the walker
function stopsNear(max = 45, below){                   // below: only the trains of this underground station
  const out = [], kx = C_KX, ky = C_KY;
  for (const e of stopIndex.values()){ const d = Math.hypot((e.lon - EX.lon)*kx, (e.lat - EX.lat)*ky); if (d < max && (below ? e.name === below && e.type === 2 : e.type !== 2 || !(entrances() || []).some(q => q.n === e.name))) out.push({e, d}); }
  const seen = new Set(), deps = [];
  for (const {e, d} of out.sort((a, b) => a.d - b.d)) for (const q of e.deps){
    if (q.t < state.t - 4 || q.t > state.t + 5400 || !q.trip) continue;
    const k = q.trip.id; if (seen.has(k)) continue; seen.add(k); deps.push({...q, stop:e, d}); if (deps.length > 400) break;
  }
  deps.sort((a, b) => a.t - b.t);
  // the next one per line and direction
  const per = new Set(); return deps.filter(q => { const k = q.type + q.line + q.headsign; if (per.has(k)) return false; per.add(k); return true; }).slice(0, innerWidth <= 700 ? 3 : 4);
}
const stopIdx = (trip, e) => trip.stops.findIndex(s => s[4] === e.name && !s.border && `${s[2].toFixed(5)},${s[3].toFixed(5)}|${s[4]}` === e.key);
function waitFor(dep){ EX.knows = true; standUp(); EX.selfie = false; const i = Math.max(0, stopIdx(dep.trip, dep.stop)); EX.wait = {trip:dep.trip, i, name:dep.stop.name, line:dep.line, type:dep.type, headsign:dep.headsign}; state.playing = true; $("play").textContent = "❚❚"; EX.panelAt = 0; repaint(); }
function skipWait(){ const w = EX.wait; if (!w) return; const s = w.trip.stops[w.i]; stopLive(); state.t = Math.max(state.t, s[0] - (w.i ? 9 : 0)); if (state.speed > 5){ state.speed = 1; $("speed").value = "1"; } state.playing = true; drawHistogram(); repaint(); }
function board(trip){
  standUp(); EX.wait = null; EX.speed = 0; EX.selfie = false; EX.sight = null;
  EX.ride = {trip, seat:routeOf(trip).type === 2 ? "left" : "right", yaw:0, brg:null, since:performance.now(), out:false}; EX.look.brg = EX.look.pitch = 0; EX.look.releasedAt = 0;
  if (state.speed > 5){ stopLive(); state.speed = 1; $("speed").value = "1"; }
  document.body.classList.add("riding"); updateExHUD(); EX.panelAt = 0; repaint();
}
function leaveRide(quick){
  const R = EX.ride; if (!R) return;
  const pos = positionNow(R.trip) || R.last; EX.ride = null; POV.tunnel = false; document.body.classList.remove("riding");
  if (pos){ const b = (R.brg ?? pos.bearing)*Math.PI/180, off = routeOf(R.trip).type === 3 ? 2.6 : 3.4;         // on the right-hand side, beside the doors
    EX.lon = pos.lon + Math.cos(b)*off/C_KX; EX.lat = pos.lat - Math.sin(b)*off/C_KY; EX.heading = EX.camBrg = R.brg ?? pos.bearing; }
  EX.speed = 0; EX.look.brg = EX.look.pitch = 0; CAMX.back = undefined; buildColliders(); if (!(!quick && pos && pos.atStop && arriveBelow(pos.atStop))) freeSpot(); if (!quick){ updateExHUD(); EX.panelAt = 0; repaint(); }
}
// where a car of the ridden vehicle is: the same two points on the track as the outside model uses
function carPose(veh, centre, half, flip){
  const f = pointOnTrip(veh, centre + half), r = pointOnTrip(veh, centre - half), brg = bearingOf([r.lon, r.lat], [f.lon, f.lat]), kind = {0:"tram", 2:"rail", 3:"road"}[veh.type];
  const zf = tripZ(veh, centre + half, f, brg, kind), zr = tripZ(veh, centre - half, r, brg, kind); let dz = zf - zr, z = (zf + zr)/2; if (Math.abs(dz) > half/2){ z = Math.abs(zf) > Math.abs(zr) ? zf : zr; dz = 0; }
  return {lon:(f.lon + r.lon)/2, lat:(f.lat + r.lat)/2, brg:flip ? (brg + 180) % 360 : brg, z, pitch:Math.max(-0.12, Math.min(0.12, Math.atan2(flip ? -dz : dz, 2*half)))};
}
function rideVehicle(){
  const R = EX.ride, pos = positionNow(R.trip); if (!pos) return null; R.last = pos;
  return {id:R.trip.id, trip:R.trip, type:routeOf(R.trip).type, seg:pos.seg, si:pos.si, dist:pos.dist, lateral:pos.lateral, back:backNow.get(R.trip.id) || 0, pos};
}
const interiors = {};
const interiorOf = key => interiors[key] || (interiors[key] = interiorGeometry(key));
function rideStep(dt){
  const R = EX.ride, veh = rideVehicle(); if (!veh){ leaveRide(); return; }
  R.veh = veh;                    // the inside is drawn for exactly this moment, or it would shake against the camera
  const lay = LAYOUT[veh.type] || LAYOUT[3], n = R.seat === "front" ? 0 : Math.min(1, lay.cars.length - 1), [key, centre, flip] = lay.cars[n], c = carPose(veh, centre, lay.half, flip), V = VEH3[key], I = interiorOf(key).userData; POV.tunnel = underTrip(veh, centre);
  if (R.brg === null) R.brg = c.brg; R.brg = (R.brg + (((c.brg - R.brg + 540) % 360) - 180)*Math.min(1, dt*9) + 360) % 360;
  let x, y, z, yaw, tilt = 83;
  if (R.seat === "front"){ x = I.x1 - (veh.type === 2 ? 0.1 : 0.25); y = veh.type === 3 ? -0.35 : 0; z = V.floor + (veh.type === 2 ? 1.75 : 1.68); yaw = 0; }
  else if (R.seat === "aisle"){ x = I.x0 + 0.7; y = 0; z = V.floor + 1.62; yaw = 0; }
  else { const s = R.seat === "right" ? -1 : 1; ({x, y, z} = windowSpot(key, s)); yaw = -s*(innerWidth < innerHeight ? 57 : 60); }
  const h = c.brg*Math.PI/180, fx = Math.sin(h), fy = Math.cos(h), move = state.playing && !veh.pos.atStop ? 1 : 0, t = performance.now()/1000;
  R.bob = (R.bob || 0) + (move - (R.bob || 0))*Math.min(1, dt*2); z += R.bob*(Math.sin(t*7.3)*0.004 + Math.sin(t*11.9)*0.003);         // a little sway on the rails
  // the seat may face either way: always look in the direction of travel first
  const view = (R.brg + (flip ? 180 : 0) + (flip && R.seat !== "front" ? -yaw : yaw)*(flip ? -1 : 1) + EX.look.brg*1.0 + 720) % 360;
  POV.near = 0.10; const lon = c.lon + (fx*x - fy*y)/C_KX, lat = c.lat + (fy*x + fx*y)/C_KY;
  EX.lon = c.lon; EX.lat = c.lat; EX.heading = c.brg;
  povCamera(lon, lat, c.z + z + x*Math.sin(c.pitch), view, clamp(tilt + EX.look.pitch*0.9, 30, 84.8), innerWidth < innerHeight ? 72 : 60, EX.look.pitch - 2);
  if (R.out && (veh.pos.atStop === R.out || state.t >= R.outT)){ leaveRide(); return; }
  // arrived at the last stop
  const st = R.trip.stops; if (state.t >= st[st.length - 1][0] - 0.5 && state.t < st[st.length - 1][0] + 60) leaveRide();
}
/* ---------------- the City Tunnel: a tube along the real track, with its underground stations ----------------
   Trains keep right, the platform lies between the two tracks, so it is on the left. */
const STATION_LOOK = {hbf:{wall:[0.70,0.72,0.74], col:[0.46,0.49,0.53], floor:[0.62,0.62,0.61], en:"grey"}, markt:{wall:[0.80,0.62,0.42], col:[0.56,0.36,0.24], floor:[0.70,0.66,0.60]},
                      platz:{wall:[0.93,0.96,0.97], col:[0.78,0.82,0.85], floor:[0.60,0.62,0.64], glass:true}, bayer:{wall:[0.88,0.87,0.83], col:[0.90,0.48,0.16], floor:[0.66,0.64,0.60]}};
const stationLook = n => STATION_LOOK[/Hbf|Hauptb/.test(n) ? "hbf" : /Markt/.test(n) ? "markt" : /Leuschner/.test(n) ? "platz" : "bayer"];
function stationSign(L, name){
  const S = L.tun.signs; if (S[name]) return S[name];
  const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 160; const c = cv.getContext("2d"); c.fillStyle = "#14328c"; c.fillRect(0, 0, 1024, 160); c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle";
  const txt = name.replace(/ \(tief\)/, ""); let px = 96; do c.font = `700 ${px}px Inter, Arial, sans-serif`; while (c.measureText(txt).width > 960 && (px -= 4) > 30); c.fillText(txt, 512, 84);
  const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(cv), side:THREE.DoubleSide})); m.frustumCulled = false; m.renderOrder = 1; L.tun.g.add(m); return (S[name] = m);
}
const tunPeople = {};
function tunPerson(i){                                     // a few standing people as plain triangles
  if (tunPeople[i]) return tunPeople[i];
  const p = personModel(new THREE.MeshLambertMaterial({color:[0xb23a48, 0x2f5d8a, 0x3d7a4e, 0xc98b2b, 0x5a4a78][i]}), {pants:[[0.20,0.24,0.32],[0.30,0.26,0.22],[0.16,0.17,0.19]][i % 3]}), out = {p:[], c:[]}; posePerson(p, "walk", 0, 0); p.g.updateMatrixWorld(true);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(), n = new THREE.Vector3();
  p.g.traverse(m => { if (!m.isMesh) return; const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, P = g.attributes.position, C = g.attributes.color, N = g.attributes.normal, mc = m.material.color; nm.getNormalMatrix(m.matrixWorld);
    for (let k = 0; k < P.count; k++){ v.fromBufferAttribute(P, k).applyMatrix4(m.matrixWorld); n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize(); const s = 0.62 + 0.28*Math.max(0, n.z) + 0.14*Math.max(0, -n.y); out.p.push([v.x, v.y, v.z]);
      out.c.push(m.material.vertexColors && C ? [C.getX(k)*s*mc.r, C.getY(k)*s*mc.g, C.getZ(k)*s*mc.b] : [mc.r*s, mc.g*s, mc.b*s]); } });
  return (tunPeople[i] = out);
}
function placeTunnel(L, veh, o, m0){
  if (!L.tun){ const g = new THREE.Group(); g.matrixAutoUpdate = false; const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide})); m.frustumCulled = false; g.add(m); L.scene.add(g); L.tun = {g, m, signs:{}, key:""}; }
  const T = tripTunnel(veh.trip), D = tripDist(veh), STEP = 6, key = veh.trip.id + "|" + Math.round(D/STEP) + "|" + Math.round(atm.day*8); L.tun.g.visible = true;
  if (L.tun.key !== key) buildTunnel(L, veh, T, D, STEP), L.tun.key = key;
  const A = L.tun.at, k = A.m/m0; L.tun.g.matrix.makeScale(k, k, k).setPosition((A.x - o.x)/m0, -(A.y - o.y)/m0, (TUNNEL_Z + 0.02)*k); L.tun.g.matrixWorldNeedsUpdate = true;
}
function buildTunnel(L, veh, T, D, STEP){
  const P = [], C = [], at = pointOnTrip(veh, 0), dark = [0.035, 0.037, 0.045], cache = new Map();
  L.tun.at = mercOrigin(at.lon, at.lat); L.tun.lon = at.lon; L.tun.lat = at.lat;
  // a point d metres along the trip, y to the left, z up
  const frame = d => { let f = cache.get(d); if (!f){ const p = pointOnTrip(veh, d - D), a = pointOnTrip(veh, d - D - 3), b = pointOnTrip(veh, d - D + 3), dx = (b.lon - a.lon)*C_KX, dy = (b.lat - a.lat)*C_KY, l = Math.hypot(dx, dy) || 1; cache.set(d, f = [(p.lon - at.lon)*C_KX, (p.lat - at.lat)*C_KY, dx/l, dy/l]); } return f; };
  const pt = (d, y, z) => { const f = frame(d); return [f[0] - f[3]*y, f[1] + f[2]*y, z]; };
  const fade = (c, d, reach = 95) => { const k = Math.exp(-Math.pow(Math.abs(d - D)/reach, 1.5)); return c.map((v, i) => dark[i] + (v - dark[i])*k); };
  const quad = (a, b, c, d, ca, cb) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); C.push(...ca, ...cb, ...cb, ...ca, ...cb, ...ca); };   // a, d at the first place, b, c at the second
  const strip = (d0, d1, y0, z0, y1, z1, col, reach) => quad(pt(d0, y0, z0), pt(d1, y0, z0), pt(d1, y1, z1), pt(d0, y1, z1), fade(col, d0, reach), fade(col, d1, reach));
  const face = (d, y0, z0, y1, z1, col, reach) => { const c = fade(col, d, reach); quad(pt(d, y0, z0), pt(d, y1, z0), pt(d, y1, z1), pt(d, y0, z1), c, c); };
  const box = (d, l, y0, y1, z0, z1, col, reach) => { const a = d - l/2, b = d + l/2, s = col.map(v => v*0.8); strip(a, b, y0, z0, y0, z1, col, reach); strip(a, b, y1, z0, y1, z1, s, reach); strip(a, b, y0, z1, y1, z1, col.map(v => Math.min(1, v*1.12)), reach); strip(a, b, y0, z0, y1, z0, s, reach); face(a, y0, z0, y1, z1, s, reach); face(b, y0, z0, y1, z1, s, reach); };
  const SH = 106, inSt = d => T.sta.find(s => Math.abs(d - s.d) < SH), from = D - 230, to = D + 290;
  const ring = [[-2.3, 0, 0.13], [-3.0, 0.9, 0.17], [-3.15, 2.4, 0.21], [-2.7, 4.2, 0.19], [-1.5, 5.5, 0.16], [0, 5.9, 0.15], [1.5, 5.5, 0.16], [2.7, 4.2, 0.19], [3.15, 2.4, 0.21], [3.0, 0.9, 0.17], [2.3, 0, 0.13]], grey = v => [v*0.98, v, v*1.05];
  const sky = mixRGB([0.10, 0.13, 0.22], [0.86, 0.93, 0.98], atm.day);
  for (const [r0, r1] of T.R){
    // the first and last pieces end exactly at the mouth and at the station walls
    const cuts = [r0, r1]; for (const s of T.sta) cuts.push(s.d - SH, s.d + SH); for (let d = Math.ceil(from/STEP)*STEP; d <= to; d += STEP) cuts.push(d);
    const ds = [...new Set(cuts)].filter(d => d >= Math.max(r0, from) && d <= Math.min(r1, to)).sort((a, b) => a - b);
    for (let i = 0; i + 1 < ds.length; i++){
      const a = ds[i], b = ds[i+1], st = inSt((a + b)/2); if (b - a < 0.05) continue;
      strip(a, b, -2.6, 0, 2.6, 0, [0.20, 0.19, 0.18]);                                                       // track bed and rails
      for (const s of [0.72, -0.72]) strip(a, b, s - 0.04, 0.14, s + 0.04, 0.14, [0.62, 0.64, 0.68]);
      if (!st){
        for (let k = 0; k + 1 < ring.length; k++) quad(pt(a, ring[k][0], ring[k][1]), pt(b, ring[k][0], ring[k][1]), pt(b, ring[k+1][0], ring[k+1][1]), pt(a, ring[k+1][0], ring[k+1][1]), fade(grey((ring[k][2] + ring[k+1][2])/2*(Math.round(a/STEP) % 2 ? 1 : 0.9)), a), fade(grey((ring[k][2] + ring[k+1][2])/2*(Math.round(a/STEP) % 2 ? 1 : 0.9)), b));
        for (const s of [-1, 1]){ strip(a, b, s*3.05, 1.15, s*2.9, 1.15, [0.42, 0.43, 0.45]); strip(a, b, s*3.02, 2.85, s*2.98, 3.0, [0.10, 0.10, 0.11]); }      // walkway and cables
        continue;
      }
      const K = stationLook(st.name), R = 190;
      strip(a, b, -3.0, 0, -3.0, 5.6, K.wall, R); strip(a, b, -3.0, 5.6, 14.4, 5.6, [0.50, 0.51, 0.53], R); strip(a, b, -2.99, 0, -2.99, 0.95, K.col.map(v => v*0.6), R);
      if (K.glass) for (const z of [1.7, 2.6, 3.5, 4.4]) strip(a, b, -2.98, z, -2.98, z + 0.05, [0.66, 0.72, 0.76], R);
      strip(a, b, 1.72, 0, 1.72, 0.92, [0.34, 0.34, 0.35], R); strip(a, b, 1.72, 0.93, 9.7, 0.93, K.floor, R); strip(a, b, 2.45, 0.94, 2.6, 0.94, [0.97, 0.97, 0.95], R); strip(a, b, 1.72, 0.94, 1.86, 0.94, [0.85, 0.85, 0.82], R); strip(a, b, 8.8, 0.94, 8.95, 0.94, [0.97, 0.97, 0.95], R);
      strip(a, b, 9.7, 0.93, 9.7, 0, [0.34, 0.34, 0.35], R); strip(a, b, 9.7, 0, 14.4, 0, [0.20, 0.19, 0.18], R); for (const s of [0.72, -0.72]) strip(a, b, 11.42 + s - 0.04, 0.14, 11.42 + s + 0.04, 0.14, [0.62, 0.64, 0.68], R);
      strip(a, b, 14.4, 0, 14.4, 5.6, K.wall.map(v => v*0.94), R);
      // both walls: panels with joints and a coloured band
      for (const [y, s] of [[-2.985, 1], [14.385, 0.94]]){ strip(a, b, y, 2.62, y, 2.78, K.col.map(v => v*s), R); strip(a, b, y, 4.1, y, 4.14, K.wall.map(v => v*0.72), R); strip(a, b, y, 1.32, y, 1.36, K.wall.map(v => v*0.72), R); if (b - a > 1) for (const d of [a + 0.03, (a + b)/2]) strip(d, d + 0.04, y, 0.95, y, 5.6, K.wall.map(v => v*0.72), R); }
      if (b - a > 1) for (const y of [2.9, 4.3, 7.2, 8.4]) strip(a, a + 0.05, y - 0.7, 0.936, y + 0.7, 0.936, K.floor.map(v => v*0.82), R);
      for (const y of [2.6, 8.7]) strip(a, b, y - 0.14, 5.5, y + 0.14, 5.5, [1, 0.98, 0.92], 400);                                                          // light bands
    }
    for (let d = Math.ceil(Math.max(r0, from)/18)*18; d < Math.min(r1, to); d += 18) if (!inSt(d)) for (const s of [-1, 1]){ strip(d - 0.7, d + 0.7, s*3.0, 3.35, s*2.93, 3.55, [1, 0.93, 0.76], 230); strip(d - 2.2, d + 2.2, s*3.1, 3.05, s*3.05, 3.3, [0.42, 0.39, 0.33], 150); }
    // where the tunnel ends you see the daylight; otherwise it fades into the dark
    for (const d of [r0, r1]) if (d > from && d < to) face(d, -3.2, 0, 3.2, 6, sky, 700);
    for (const d of [from + 0.5, to - 0.5]) if (d > r0 && d < r1 && !inSt(d)) face(d, -3.4, -0.2, 3.4, 6.2, dark);
  }
  const Q = {}, sign = (name, d, y, z, l) => { const q = Q[name] || (Q[name] = {p:[], u:[]}), h = l*0.156, a = pt(d - l/2, y, z), b = pt(d + l/2, y, z), fl = y < 0 ? 1 : 0; for (const [e, up, u] of [[a, 0, 0], [b, 0, 1], [b, 1, 1], [a, 0, 0], [b, 1, 1], [a, 1, 0]]){ q.p.push(e[0], e[1], z + up*h); q.u.push(fl ? 1 - u : u, up); } };
  for (const st of T.sta){
    if (st.d + SH < from || st.d - SH > to) continue; const K = stationLook(st.name), R = 190;
    for (const e of [-1, 1]){ const d = st.d + e*SH; if (d < T.R[0][0] || d > T.R[T.R.length - 1][1]) continue; face(d, 3.15, 0, 14.4, 5.6, [0.40, 0.41, 0.43], R); face(d, -3.4, 5.6, 14.4, 6.2, [0.40, 0.41, 0.43], R); }
    for (let i = -7; i <= 7; i++){
      const d = st.d + i*13 + 5.3; box(d, 0.7, 5.35, 6.05, 0.93, 5.6, K.col, R);
      if (i % 2) box(d + 4.5, 2.4, 5.5, 5.95, 1.32, 1.42, [0.62, 0.44, 0.28], R), box(d + 4.5, 2.4, 5.66, 5.74, 1.5, 1.95, [0.62, 0.44, 0.28], R);
      else if (Math.abs(i) < 7){ box(d + 6, 1.3, 5.6, 5.85, 1.3, 3.0, [0.16, 0.20, 0.30], R); strip(d + 5.45, d + 6.55, 5.59, 1.6, 5.59, 2.85, [0.88, 0.90, 0.86], R); }
      // name boards at eye level: over the platform, on the wall beside the train and on the far wall
      sign(st.name, d + 5.9, 5.2, 2.36, 2.1); for (const e of [-0.95, 0.95]) box(d + 5.9 + e, 0.05, 5.18, 5.22, 2.68, 5.6, [0.45, 0.47, 0.50], R);
      if (i % 2 === 0) sign(st.name, d + 6.5, -2.96, 1.95, 4), sign(st.name, d + 6.5, 14.36, 2.9, 5);
      else { strip(d + 4.9, d + 8.1, 14.36, 1.7, 14.36, 3.9, [0.92, 0.92, 0.90], R); strip(d + 5.0, d + 8.0, 14.35, 1.8, 14.35, 3.8, [0.26, 0.42, 0.56], R); const c = [[0.78, 0.30, 0.26], [0.22, 0.46, 0.62], [0.86, 0.70, 0.28], [0.32, 0.56, 0.42]][(i + 7)/2 & 3]; strip(d + 4.9, d + 8.1, -2.96, 1.5, -2.96, 3.6, [0.92, 0.92, 0.90], R); strip(d + 5.0, d + 8.0, -2.95, 1.6, -2.95, 3.5, c, R); }
      // people waiting, looking at the train
      for (const q of [0, 1]){ const h = Math.abs(Math.sin((i*7 + q*3 + st.d)*12.9898))*43758.5 % 1; if (h < 0.35) continue; const M = tunPerson(Math.floor(h*50) % 5), dd = d + 2 + q*4.6 + h*2, y0 = 3.1 + h*1.7, f = frame(Math.round(dd)), tw = (h - 0.5)*1.4, cs = Math.cos(tw), sn = Math.sin(tw);
        const o0 = pt(Math.round(dd), y0, 0.93); for (let k = 0; k < M.p.length; k++){ const [x, y, z] = M.p[k], a = x*cs - y*sn, b = x*sn + y*cs; P.push(o0[0] + f[3]*a + f[2]*b, o0[1] - f[2]*a + f[3]*b, o0[2] + z); C.push(...M.c[k]); } }
    }
  }
  const G = L.tun.m.geometry; G.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3)); L.tun.m.geometry = g;
  for (const k in L.tun.signs) L.tun.signs[k].visible = false;
  for (const name in Q){ const m = stationSign(L, name), g2 = new THREE.BufferGeometry(); g2.setAttribute("position", new THREE.Float32BufferAttribute(Q[name].p, 3)); g2.setAttribute("uv", new THREE.Float32BufferAttribute(Q[name].u, 2)); m.geometry.dispose(); m.geometry = g2; m.visible = true; }
}
/* the inside of the ridden vehicle, a sign with the next stop, and tunnel walls in the City Tunnel */
function placeInterior(L, o, m0){
  if (!L.inside){
    L.insideMat = new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide}); L.inside = {};
    const cv = L.signCv = document.createElement("canvas"); cv.width = 1024; cv.height = 256; L.signTx = new THREE.CanvasTexture(cv);
    L.sign = new THREE.Mesh(new THREE.PlaneBufferGeometry(1.12, 0.28), new THREE.MeshBasicMaterial({map:L.signTx})); L.sign.frustumCulled = false; L.sign.renderOrder = 13;
    L.sign.visible = false; L.sign.matrixAutoUpdate = false; L.scene.add(L.sign);
    L.iT = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Vector3(), new THREE.Vector3()];
  }
  for (const k in L.inside) for (const m of L.inside[k]) m.visible = false;
  L.sign.visible = false; if (L.tun) L.tun.g.visible = false;
  const veh = EX.on && EX.ride && EX.ride.veh; if (!veh) return;
  const lay = LAYOUT[veh.type] || LAYOUT[3], [m, q, e, v, s] = L.iT, b = clamp(0.80 + 0.20*atm.day, 0.8, 1); L.insideMat.color.setRGB(b, b, b*(1 - 0.05*atm.night));
  const mat = (c, x = 0) => { const g = mercOrigin(c.lon, c.lat), k = g.m/m0; e.set(0, -c.pitch, Math.PI/2 - c.brg*Math.PI/180, "ZYX"); return new THREE.Matrix4().compose(v.set((g.x - o.x)/m0, -(g.y - o.y)/m0, (c.z + 0.02)*k), q.setFromEuler(e), s.set(k, k, k)).multiply(m.makeTranslation(x, 0, 0)); };
  const used = {};
  lay.cars.forEach(([key, centre, flip], i) => {
    const l = L.inside[key] || (L.inside[key] = []), n = used[key] = (used[key] ?? -1) + 1; let I = l[n];
    if (!I){ I = l[n] = new THREE.Mesh(interiorOf(key), L.insideMat); I.matrixAutoUpdate = false; I.frustumCulled = false; I.renderOrder = 12; L.scene.add(I); }
    const c = carPose(veh, centre, lay.half, flip); I.matrix.copy(mat(c)); I.visible = true;
    if (i === (EX.ride.seat === "front" ? 0 : Math.min(1, lay.cars.length - 1))){
      const V = VEH3[key], w = Math.max(-1, Math.min(1, 1)), M = I.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(interiorOf(key).userData.x1 - 0.5, 0, V.ceil - 0.24)).multiply(new THREE.Matrix4().makeRotationZ(-Math.PI/2)).multiply(new THREE.Matrix4().makeRotationX(Math.PI/2));
      if (EX.ride.seat !== "front"){ L.sign.matrix.copy(M); L.sign.visible = true; drawSign(L, veh); }
    }
    if (i === 0 && POV.tunnel) placeTunnel(L, veh, o, m0);
  });
}
function drawSign(L, veh){
  const r = routeOf(veh.trip), next = veh.pos.atStop || veh.pos.next || "", key = r.name + next + !!veh.pos.atStop + LANG; if (L.signKey === key) return; L.signKey = key;
  const c = L.signCv.getContext("2d"); c.fillStyle = "#10151c"; c.fillRect(0, 0, 1024, 256); c.fillStyle = colorOf(veh.trip); c.beginPath(); c.rect(30, 48, 170, 160); c.fill();
  const fit = (txt, w, px, x, y, w8) => { do c.font = `${w8} ${px}px Inter, Arial, sans-serif`; while (c.measureText(txt).width > w && (px -= 4) > 20); c.fillText(txt, x, y); };
  c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#fff"; fit(r.name, 150, 96, 115, 130, 800); c.textAlign = "left"; c.fillStyle = "#ffc23a"; fit(next, 780, 78, 228, 156, 700); c.fillStyle = "#c9d2dc"; fit(veh.pos.atStop ? L2("Stop", "Haltestelle") : L2("Next stop", "Nächster Halt"), 700, 40, 230, 78, 600);
  L.signTx.needsUpdate = true;
}

// choosing another place on the map (menu, search, follow ...) ends the explore mode
for (const f of ["flyTo", "easeTo", "fitBounds"]){ const old = map[f].bind(map); map[f] = (...a) => { if (POV.on) stopExplore(); return old(...a); }; }

/* ---------------- in the water: people swim, cars float on air tubes ---------------- */
const WET = {v:0, on:false, at:0, rings:[], drops:[], next:0};
const wetZ = () => -WATER.depth*WET.v;                       // how far below the street the walker or car is
function wetStep(dt){
  const now = performance.now();
  if (now - WET.at > 90){ WET.at = now; const x = EX.lon*C_KX, y = EX.lat*C_KY, dry = !state.opts.water || atm.snow || exZ() > 0.05 || segAt(x, y, 0.6, r => r.kind !== "tram");       // on a bridge
    const wet = !dry && waterAt(EX.lon, EX.lat);
    if (wet && !WET.on){ splash(EX.mode === "walk" ? 26 : 60, EX.mode === "walk" ? 2.2 : 4); EX.speed *= 0.35; exToast(EX.mode === "walk" ? L2("🏊 Splash! You are swimming", "🏊 Platsch! Du schwimmst") : L2("🛟 Splash! The car floats", "🛟 Platsch! Das Auto schwimmt")); }
    else if (!wet && WET.on) splash(10, 1.4);
    WET.on = wet; }
  WET.v += ((WET.on ? 1 : 0) - WET.v)*Math.min(1, dt*(WET.on ? 5 : 4)); if (WET.v < 0.004) WET.v = 0;
  if (WET.on) EX.speed = clamp(EX.speed, -1, EX.mode === "walk" ? (EX.run || Math.hypot(EX.stick.x, EX.stick.y) > 0.9 ? 1.9 : 1.1) : 3.6);
  if (WET.on && now > WET.next){ WET.next = now + (Math.abs(EX.speed) > 0.3 ? 260 : 1100); ring(EX.mode === "walk" ? 0.5 : 1.8, 0.55); if (EX.mode === "walk" && EX.speed > 0.4) splash(2, 0.9, 1.0); else if (EX.speed > 1.2) splash(3, 1.1, 1.9); }
  for (const r of WET.rings) r.t += dt; WET.rings = WET.rings.filter(r => r.t < 2.4);
  for (const d of WET.drops){ d.vz -= 9.8*dt; d.x += d.vx*dt; d.y += d.vy*dt; d.z += d.vz*dt; } WET.drops = WET.drops.filter(d => d.z > -0.05 || d.vz > 0);
}
function ring(r, a){ WET.rings.push({lon:EX.lon, lat:EX.lat, r, a, t:0}); if (WET.rings.length > 40) WET.rings.shift(); }
function splash(n, v, ahead = 0){
  const h = EX.heading*Math.PI/180;
  for (let i = 0; i < n && WET.drops.length < 90; i++){ const a = Math.random()*6.283, s = v*(0.3 + Math.random()*0.5); WET.drops.push({lon:EX.lon, lat:EX.lat, x:Math.sin(h)*ahead + Math.cos(a)*0.4, y:Math.cos(h)*ahead + Math.sin(a)*0.4, z:0, vx:Math.cos(a)*s, vy:Math.sin(a)*s, vz:v*(0.8 + Math.random()*0.8), r:0.03 + Math.random()*0.05}); }
  if (n > 5) for (const [r, a] of [[0.4, 0.9], [1.0, 0.7], [1.7, 0.5]]) ring(r, a);
}
function placeWet(L, m, key, o, m0, k){                     // m: the shown walker or car
  if (!L.wet){
    const ringM = new THREE.InstancedMesh(new THREE.RingGeometry(0.86, 1, 40), new THREE.MeshBasicMaterial({transparent:true, blending:THREE.AdditiveBlending, depthWrite:false, side:THREE.DoubleSide}), 40), dropM = new THREE.InstancedMesh(new THREE.SphereBufferGeometry(1, 6, 5), new THREE.MeshBasicMaterial({color:0xe6f6ff}), 90);
    const tube = new THREE.Group(), tm = new THREE.MeshLambertMaterial({color:0xff7a1a}), wm = new THREE.MeshLambertMaterial({color:0xffffff});
    for (const s of [-1, 1]){ const c = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1, 16), tm); c.position.y = s; tube.add(c); for (const x of [-0.5, 0.5]){ const b = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), tm); b.position.set(x, s, 0); b.userData.x = x; tube.add(b); } for (const x of [-0.25, 0.25]){ const b = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.16, 16), wm); b.rotation.z = Math.PI/2; b.position.set(x, s, 0); b.userData.x = x; tube.add(b); } c.rotation.z = Math.PI/2; c.userData.len = true; }
    ringM.setColorAt(0, new THREE.Color(1, 1, 1)); for (const q of [ringM, dropM]){ q.frustumCulled = false; L.scene.add(q); } ringM.renderOrder = 3; L.scene.add(tube);
    L.wet = {ringM, dropM, tube, plane:new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), M:new THREE.Matrix4(), c:new THREE.Color()};
  }
  const W = L.wet, on = !!m && WET.v > 0, zw = (-WATER.depth + 0.02), night = 1 - 0.6*atm.night; L.renderer.localClippingEnabled = true;
  if (m){
    const clip = on && WET.on && WET.v > 0.85; if (clip) W.plane.constant = -zw*k; if (m.clip !== clip){ m.clip = clip; m.g.traverse(q => { if (q.isMesh) for (const a of [].concat(q.material)){ a.clippingPlanes = clip ? [W.plane] : null; a.needsUpdate = true; } }); }
  }
  let n = 0; if (EX.on) for (const r of WET.rings){ const g = mercOrigin(r.lon, r.lat), s = (r.r + r.t*1.5)*k, a = r.a*(1 - r.t/2.4)*0.55*night; W.ringM.setMatrixAt(n, W.M.makeScale(s, s, 1).setPosition((g.x - o.x)/m0, -(g.y - o.y)/m0, zw*k)); W.ringM.setColorAt(n++, W.c.setRGB(a, a, a)); }
  W.ringM.count = n; W.ringM.instanceMatrix.needsUpdate = true; if (W.ringM.instanceColor) W.ringM.instanceColor.needsUpdate = true;
  n = 0; if (EX.on) for (const d of WET.drops){ const g = mercOrigin(d.lon, d.lat); W.dropM.setMatrixAt(n++, W.M.makeScale(d.r*k, d.r*k, d.r*k).setPosition((g.x - o.x)/m0 + d.x*k, -(g.y - o.y)/m0 + d.y*k, (zw + d.z)*k)); }
  W.dropM.count = n; W.dropM.instanceMatrix.needsUpdate = true;
  W.tube.visible = on && key !== "walk" && WET.v > 0.3;
  if (W.tube.visible){                                        // two air tubes beside the car, blown up in a moment
    const V = VEH[key], c = V.circles, len = (Math.max(...c.map(q => q[0] + q[1])) - Math.min(...c.map(q => q[0] - q[1])))*0.8, wide = Math.max(...c.map(q => q[1])) + 0.12, b = Math.min(1, (WET.v - 0.3)/0.6);
    for (const q of W.tube.children){ q.position.y = Math.sign(q.position.y)*wide; if (q.userData.len) q.scale.set(b, len, b); else { q.position.x = q.userData.x*len; q.scale.setScalar(b); } }
    const h = Math.PI/2 - EX.heading*Math.PI/180; W.tube.rotation.set(0, 0, h); W.tube.scale.setScalar(k*(V.scale || 1)); W.tube.position.set(m.g.position.x, m.g.position.y, (zw + 0.12 + Math.sin(performance.now()/520)*0.05)*k);
  }
}
// where the person or car sits in the water: called when it is placed
function wetPose(m, key, k){
  const w = WET.v; m.g.rotation.order = "ZYX"; if (!w){ m.g.rotation.y = m.g.rotation.x = 0; return; }
  const t = performance.now()/1000, bob = Math.sin(t*1.9)*0.05*w, h = Math.PI/2 - EX.heading*Math.PI/180;
  if (key === "walk"){
    const sw = clamp((w - 0.4)/0.6, 0, 1)*clamp(0.25 + Math.abs(EX.speed)*1.2, 0, 1), back = 0.95*sw;       // upright when treading water, flat when swimming
    m.g.rotation.y = 1.36*sw; m.g.position.z += (-WATER.depth*w - 1.38*w*(1 - sw) - 0.14*sw + bob)*k; m.g.position.x -= Math.cos(h)*back*k; m.g.position.y -= Math.sin(h)*back*k;
    if (WET.on && w > 0.4){ const a = t*(2.6 + Math.abs(EX.speed)*1.7), P = m.p, set = (l, r, b) => { l.rotation.set(0, r, 0); l.userData.bend.rotation.y = b; };
      if (sw > 0.5){ set(P.armL, -a, -0.25); set(P.armR, -a + Math.PI, -0.25); set(P.legL, Math.sin(t*9)*0.28, 0.12); set(P.legR, -Math.sin(t*9)*0.28, 0.12); }
      else { P.armL.rotation.set(1.25 + Math.sin(t*3)*0.25, 0, 0); P.armR.rotation.set(-1.25 - Math.sin(t*3)*0.25, 0, 0); set(P.legL, Math.sin(t*3)*0.4, 0.4); set(P.legR, -Math.sin(t*3)*0.4, 0.4); } }
  } else {
    const dive = WET.on ? Math.sin(Math.min(1, w)*Math.PI)*0.28 : -Math.sin(w*Math.PI)*0.16;
    m.g.rotation.y = dive + Math.sin(t*1.5)*0.025*w; m.g.rotation.x = Math.sin(t*1.15)*0.035*w; m.g.position.z += (-WATER.depth*w - 0.42*w + bob)*k;
  }
}

/* ---------------- one step of the explore mode that is not walking or driving ---------------- */
function exSpecial(dt){                                              // true: the camera is done for this frame
  const L = EX.look, k = EX.keys, st = EX.stick, moving = k.up || k.down || k.left || k.right || Math.abs(st.x) + Math.abs(st.y) > 0.15;
  exPanel();
  if (EX.ride){ rideStep(dt); repaint(); return true; }
  if (EX.esc){ escalatorStep(dt); repaint(); return true; }
  if (EX.wait){
    const w = EX.wait, p = positionNow(w.trip), s = w.trip.stops[w.i];
    if (moving){ EX.wait = null; EX.panelAt = 0; }
    else if (state.t >= s[1] + 45 && !(p && p.atStop === w.name)){ EX.wait = null; exToast(L2("It has already left.", "Schon abgefahren.")); }
    else if ((p && p.atStop === w.name) || (state.t >= s[0] - 0.5 && p)){ board(w.trip); return true; }
  }
  if ((EX.sit || EX.selfie) && moving){ standUp(); EX.selfie = false; updateExHUD(); }
  if (EX.sit || EX.selfie){
    if (EX.camBrg === undefined) EX.camBrg = EX.heading;
    const target = EX.selfie ? (EX.sit ? EX.heading + 180 : EX.camBrg) : EX.heading, d = ((target - EX.camBrg + 540) % 360) - 180; EX.camBrg = (EX.camBrg + d*Math.min(1, dt*3) + 360) % 360;
    if (EX.selfie && !EX.sit){ const t = (EX.camBrg + L.brg + 180) % 360, h = ((t - EX.heading + 540) % 360) - 180; EX.heading = (EX.heading + h*Math.min(1, dt*6) + 360) % 360; }
    exCamera(dt, (EX.camBrg + L.brg + 360) % 360); repaint(); return true;
  }
  return false;
}

/* ---------------- the panel with things you can do here ---------------- */
const inMin = s => s < 50 ? L2("now", "jetzt") : L2(`in ${Math.round(s/60) || 1} min`, `in ${Math.round(s/60) || 1} Min.`);
const escH = x => String(x).replace(/[&<>"]/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;"}[c]));
function exPanel(force){
  const now = performance.now(); if (!force && now - (EX.panelAt || 0) < 500 && EX.panelAt) return; EX.panelAt = now;
  const box = $("exDo"); if (!EX.on){ box.style.display = "none"; return; }
  let h = "", acts = [];
  const btn = (txt, fn, cls = "") => { acts.push(fn); return `<button class="${cls}" data-a="${acts.length - 1}">${txt}</button>`; };
  if (EX.ride){
    const R = EX.ride, r = routeOf(R.trip), p = positionNow(R.trip), chip = `<span class="linechip" style="background:${colorOf(R.trip)}">${escH(r.name)}</span>`;
    if (p) h = `<div class="t">${chip} → ${escH(R.trip.headsign)}</div><div class="s">${p.atStop ? L2("At", "Halt") + " <b>" + escH(p.atStop) + "</b>" : L2("Next stop", "Nächster Halt") + " <b>" + escH(p.next || "") + "</b> · " + fmt(p.nextArr).slice(0, 5)}</div>`;
    h += `<div class="b">` + btn("💺 " + L2("Change place", "Platz wechseln"), () => { const k = Object.keys(RIDE_SEATS); R.seat = k[(k.indexOf(R.seat) + 1) % k.length]; EX.look.brg = EX.look.pitch = 0; exToast(L2(...RIDE_SEATS[R.seat])); })
      + (p && p.atStop && R.trip.stops[0][4] !== undefined && now - R.since > 2500 ? btn("🚪 " + L2("Get off here", "Hier aussteigen"), () => leaveRide(), "main")
        : R.out ? btn("🔔 " + L2("Stopping at ", "Hält: ") + escH(R.out), () => { R.out = false; exPanel(true); }, "on") : btn("🔔 " + L2("Get off at next stop", "Nächster Halt aussteigen"), () => { const q = positionNow(R.trip); R.out = q && (q.atStop || q.next); R.outT = q && !q.atStop && q.nextArr || Infinity; exPanel(true); }, "main")) + `</div>`;
  } else if (EX.wait){
    const w = EX.wait, s = w.trip.stops[w.i], left = s[0] - state.t;
    h = `<div class="t">${modeIcon(w.type)} <span class="linechip" style="background:${colorOf(w.trip)}">${escH(w.line)}</span> → ${escH(w.headsign)}</div><div class="s">${escH(w.name)} · ${L2("arrives", "kommt")} ${inMin(left)}</div><div class="b">`
      + (left > 25 ? btn("⏩ " + L2("Skip the wait", "Warten überspringen"), skipWait, "main") : "") + btn(L2("Don't wait", "Nicht warten"), () => { EX.wait = null; exPanel(true); }) + `</div>`;
  } else if (EX.mode === "walk"){
    const E = EX.esc ? null : entranceHere(), deps = !state.data || EX.esc ? [] : stopsNear(E && E.low ? 600 : 45, E && E.low ? E.e.n : null);
    const way = !E ? "" : `<div class="b">` + btn(E.low ? "⬆️ " + L2("Up to the street", "Nach oben") : "⬇️ " + L2("Down to the S-Bahn", "Runter zur S-Bahn"), () => takeEscalator(E.e, !E.low), "main") + `</div>`;
    if (deps.length){ h = `<div class="t">🚏 ${escH(deps[0].stop.name)}</div><div class="deps">` + deps.map(d => btn(`<span class="linechip" style="background:${d.color}">${escH(d.line)}</span><span class="to">${escH(d.headsign)}</span><em>${inMin(d.t - state.t)}</em>`, () => waitFor(d), "dep")).join("") + `</div>${EX.knows ? "" : `<div class="s">${L2("Tap a line to get on.", "Linie antippen und einsteigen.")}</div>`}`; }
    h += way;
    const st = SIGHTS.find(s => Math.hypot((s.at[0] - EX.lon)*C_KX, (s.at[1] - EX.lat)*C_KY) < 90); if (st && !st.benches) placeSight(st);
  }
  // closed: only a small button is left; it opens the panel again
  const icon = EX.ride ? "🚪" : EX.wait ? "⏳" : h.includes("🚏") ? "🚏" : "⬇️";
  if (h) h = EX.doShut ? `<button class="open" aria-label="${L2("Show", "Anzeigen")}">${icon}<i>▾</i></button>` : `<button class="shut" aria-label="${L2("Close", "Schließen")}">✕</button>` + h;
  box.classList.toggle("chip", !!EX.doShut);
  if (box._h !== h){ box._h = h; box.innerHTML = h; } box._acts = acts;
  box.style.display = h ? "block" : "none"; placeDo();
}
function placeDo(){ const box = $("exDo"), bar = $("exBar").getBoundingClientRect(); if (bar.top < innerHeight/2){ box.style.top = Math.round(bar.bottom + 8) + "px"; box.style.bottom = "auto"; } else { box.style.top = "auto"; box.style.bottom = Math.round(innerHeight - bar.top + 8) + "px"; } }
$("exDo").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; if (b.classList.contains("shut") || b.classList.contains("open")){ EX.doShut = b.classList.contains("shut"); exPanel(true); if (EX.ride) exExtraHUD(); return; } const f = $("exDo")._acts?.[+b.dataset.a]; if (f){ f(); if (EX.on) exPanel(true); } });
function exToast(t){ const b = $("exToast"); b.textContent = t; b.classList.add("show"); clearTimeout(exToast.t); exToast.t = setTimeout(() => b.classList.remove("show"), 1900); }

/* ---------------- buttons and the list of sights ---------------- */
$("exSit").onclick = () => { EX.selfie = false; if (EX.sit) standUp(); else sitDown(); };
$("exSelfie").onclick = selfie;
$("exPhoto").onclick = () => takePhoto();
// the tool bar folds up (phones start that way), and one button clears the whole screen
function foldBar(on){ $("exBar").classList.toggle("fold", on); try { localStorage.setItem("lnr-fold", on ? "1" : "0"); } catch (e){} placeExUI(); placeDo(); }
{ let f = null; try { f = localStorage.getItem("lnr-fold"); } catch (e){} $("exBar").classList.toggle("fold", f === null ? innerWidth <= 700 : f === "1"); }
$("exMore").onclick = () => foldBar(!$("exBar").classList.contains("fold"));
function cleanView(on){ document.body.classList.toggle("clean", on); const b = $("exClean"), t = on ? L2("Show the panels again", "Vollbild beenden") : L2("Full picture", "Vollbild"); b.textContent = on ? "✕" : "⛶"; b.title = t; b.setAttribute("aria-label", t); }
$("exClean").onclick = () => cleanView(!document.body.classList.contains("clean"));
function exExtraHUD(){
  for (const [id, a, b] of [["exMore", "More tools", "Mehr Werkzeuge"], ["exExit", "Exit", "Beenden"]]){ $(id).title = L2(a, b); $(id).setAttribute("aria-label", L2(a, b)); }
  const walk = EX.mode === "walk", ride = !!EX.ride;
  $("exSit").style.display = walk && !ride ? "" : "none"; $("exSit").innerHTML = `<span class="ic">${EX.sit ? "🧍" : "🪑"}</span><span class="txt"> ${EX.sit ? L2("Stand up", "Aufstehen") : L2("Sit", "Sitzen")}</span>`;
  $("exSelfie").style.display = walk && !ride ? "" : "none"; $("exSelfie").innerHTML = `<span class="ic">🤳</span><span class="txt"> Selfie</span>`; $("exSelfie").classList.toggle("on", !!EX.selfie);
  $("exPhoto").innerHTML = `<span class="ic">📷</span><span class="txt"> ${L2("Photo", "Foto")}</span>`;
  for (const id of ["exRun", "exStyle", "exSwap"]) if (ride || (id === "exRun" && !walk)) $(id).style.display = "none"; else $(id).style.display = "";
  if (ride){ const t = EX.ride.trip; $("exLabel").innerHTML = `<button type="button" aria-label="${L2("Next stop, get off, change place", "Nächster Halt, aussteigen, Platz wechseln")}"><span class="linechip" style="background:${colorOf(t)}">${escH(routeOf(t).name)}</span><i>${EX.doShut ? "▾" : "▴"}</i></button>`; $("exLabel").firstChild.onclick = () => { EX.doShut = !EX.doShut; exPanel(true); exExtraHUD(); }; }
  $("exPad").classList.toggle("off", ride);
}

/* ---------------- photos ---------------- */
const PHOTO = {blob:null, url:null, name:""};
function photoPlace(){
  const c = EX.on ? [EX.lon, EX.lat] : [map.getCenter().lng, map.getCenter().lat], d = s => Math.hypot((s.lon - c[0])*C_KX, (s.lat - c[1])*C_KY);
  if (EX.ride){ const r = routeOf(EX.ride.trip); return `${modeName(r.type)} ${r.name} → ${EX.ride.trip.headsign}`; }
  const s = SIGHTS.slice().sort((a, b) => d(a) - d(b))[0]; if (d(s) < 330) return L2(s.en, s.de);
  let best = null; for (const e of stopIndex.values()){ const q = Math.hypot((e.lon - c[0])*C_KX, (e.lat - c[1])*C_KY); if (q < 250 && (!best || q < best.q)) best = {q, n:e.name}; } return best ? best.n : "Leipzig";
}
async function takePhoto(){
  if (PHOTO.busy) return; PHOTO.busy = true;
  const cv = map.getCanvas(), old = map.getPixelRatio(), cw = cv.clientWidth, ch = cv.clientHeight, place = photoPlace();
  let shot;
  try {
    $("flash").classList.add("go"); setTimeout(() => $("flash").classList.remove("go"), 350);
    const want = clamp(1700/Math.max(cw, ch), 1, 3); if (want > old + 0.05) map.setPixelRatio(want);         // sharper for a moment
    await new Promise(r => setTimeout(r, 60));
    shot = document.createElement("canvas");
    await new Promise((res, rej) => { const bad = setTimeout(() => rej(new Error("no picture")), 6000);
      map.once("render", () => { try {                    // in the same frame: the drawing is still there
        shot.width = cv.width; shot.height = cv.height; const x = shot.getContext("2d");
        if (POV.on){ const s = skyColours(), h = horizonY()*cv.height, g = x.createLinearGradient(0, h - 0.62*cv.height, 0, h); g.addColorStop(0, cssRGB(s.top)); g.addColorStop(0.74, cssRGB(s.mid)); g.addColorStop(1, cssRGB(s.hor)); x.fillStyle = g; } else x.fillStyle = "#e9ece9";
        x.fillRect(0, 0, shot.width, shot.height); x.drawImage(cv, 0, 0); const wx = $("wx"); if (wx && wx.width && (atm.wet || atm.snow)) x.drawImage(wx, 0, 0, shot.width, shot.height);
        clearTimeout(bad); res(); } catch (e){ clearTimeout(bad); rej(e); } }); map.triggerRepaint(); });
  } catch (e){ console.warn("photo", e); exToast(L2("The picture did not work. Please try again.", "Das Foto hat nicht geklappt. Bitte noch einmal.")); PHOTO.busy = false; if (map.getPixelRatio() !== old) map.setPixelRatio(old); return; }
  if (map.getPixelRatio() !== old) map.setPixelRatio(old);
  // a postcard: white frame with place, date and time, and the credits the map data asks for
  const W = shot.width, H0 = shot.height, m = Math.round(Math.min(W, H0)*0.035), foot = Math.round(Math.min(W, H0)*0.15), c = document.createElement("canvas"); c.width = W + 2*m; c.height = H0 + m + foot; const x = c.getContext("2d");
  x.fillStyle = "#fdfcf8"; x.fillRect(0, 0, c.width, c.height); x.drawImage(shot, m, m);
  const f = foot/100, d = state.data?.meta?.date || "", when = [d && d.split("-").reverse().join("."), $("clock").textContent.slice(0, 5)].filter(Boolean).join(" · ");
  let px = 34*f; x.textBaseline = "alphabetic"; x.fillStyle = "#14213a"; do x.font = `750 ${px}px Inter, Arial, sans-serif`; while (x.measureText(place).width > c.width*0.92 - 2*m && (px -= 2) > 12); x.fillText(place, m, H0 + m + 44*f);
  x.fillStyle = "#5b6b7f"; x.font = `500 ${19*f}px Inter, Arial, sans-serif`; x.fillText(`Leipzig · ${when}`, m, H0 + m + 69*f); x.font = `500 ${11.5*f}px Inter, Arial, sans-serif`; x.fillStyle = "#8a96a5"; x.fillText(`${location.host} · © OSM · OpenFreeMap · OpenMapTiles · GeoSN · Stadt Leipzig LoD2 (dl-de/by-2-0)`, m, H0 + m + 88*f, c.width-2*m);
  x.fillStyle = "#f5b800"; x.fillRect(c.width - m - 58*f, H0 + m + 22*f, 58*f, 8*f);
  c.toBlob(b => { PHOTO.busy = false; if (!b) return; if (PHOTO.url) URL.revokeObjectURL(PHOTO.url); PHOTO.blob = b; PHOTO.url = URL.createObjectURL(b); PHOTO.place = place; PHOTO.name = "leipzig-" + (place.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "foto") + ".jpg"; showPhoto(); window.collectPostcard?.(); }, "image/jpeg", 0.92);
}
const photoFile = () => new File([PHOTO.blob], PHOTO.name, {type:"image/jpeg"});
const canShareFiles = () => { try { return !!navigator.canShare && navigator.canShare({files:[photoFile()]}); } catch (e){ return false; } };
function showPhoto(){
  $("phImg").src = PHOTO.url; $("photoDlg").style.display = "grid"; $("phNote").textContent = L2("The picture stays on your device until you share it.", "Das Bild bleibt auf deinem Gerät, bis du es teilst.");
  $("phShare").textContent = "📤 " + L2("Share", "Teilen"); $("phSave").textContent = "⬇️ " + L2("Save", "Speichern"); $("phCopy").textContent = "📋 " + L2("Copy", "Kopieren"); $("phClose").textContent = L2("Close", "Schließen");
  $("phShare").style.display = canShareFiles() ? "" : "none"; $("phCopy").style.display = window.ClipboardItem && navigator.clipboard?.write ? "" : "none";
}
$("phClose").onclick = () => { $("photoDlg").style.display = "none"; };
$("photoDlg").addEventListener("click", e => { if (e.target.id === "photoDlg") $("photoDlg").style.display = "none"; });
$("phSave").onclick = () => { const a = document.createElement("a"); a.href = PHOTO.url; a.download = PHOTO.name; document.body.appendChild(a); a.click(); a.remove(); };
$("phShare").onclick = async () => { try { await navigator.share({files:[photoFile()], title:PHOTO.place, text:`${PHOTO.place} – Leipzig in 3D: ${location.origin}`}); } catch (e){ if (e.name !== "AbortError") exToast(L2("Sharing did not work. You can save the picture instead.", "Teilen hat nicht geklappt. Du kannst das Bild speichern.")); } };
$("phCopy").onclick = async () => { try { const png = await new Promise((r, j) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; c.getContext("2d").drawImage(i, 0, 0); c.toBlob(r, "image/png"); }; i.onerror = j; i.src = PHOTO.url; });
  await navigator.clipboard.write([new ClipboardItem({"image/png":png})]); exToast(L2("Copied. You can paste it into a message.", "Kopiert. Du kannst es in eine Nachricht einfügen.")); } catch (e){ exToast(L2("Copying did not work. You can save the picture instead.", "Kopieren hat nicht geklappt. Du kannst das Bild speichern.")); } };
// a camera button on the map too: photos work without the walk mode
class PhotoControl { onAdd(){ const b = this.box = document.createElement("div"); b.className = "maplibregl-ctrl maplibregl-ctrl-group"; b.innerHTML = `<button type="button" id="photoBtn" title="${L2("Take a photo", "Foto machen")}" aria-label="${L2("Take a photo", "Foto machen")}">📷</button>`; b.firstChild.onclick = () => takePhoto(); return b; } onRemove(){ this.box.remove(); } }
map.addControl(new PhotoControl(), "bottom-right");

/* ---------------- slow devices: fewer pixels, then fewer extras, when the picture gets slow ----------------
   LITE.on: no shadows, half the people and trees. Looked at every 40 pictures; twice slow in a row counts. */
{ let n = 0, sum = 0, last = 0, slow = 0; map.on("render", () => { const t = performance.now(), d = t - last; last = t; if (d > 400 || document.hidden || PHOTO.busy || LITE.fixed) return; sum += d; if (++n < 40) return; const avg = sum/n; n = sum = 0;
    slow = avg > 37 ? slow + 1 : 0; if (slow < 2) return; slow = 0;
    const r = map.getPixelRatio(); if (r > 1.05) map.setPixelRatio(Math.max(1, r - 0.25)); else if (avg > 42 && !LITE.on){ LITE.on = true; TREES.listKey = ""; } }); }
window.explore3dReady = true;
