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
  z = Math.max(0.6, z);
  const tr = map.transform, H = tr.height, p = clamp(pitch, 5, 84.8)*Math.PI/180, b = bearing*Math.PI/180;
  if (!POV.on){ POV.on = true; document.body.classList.add("pov"); map.setMaxPitch(85); map.setMaxZoom(24.5);
    if (innerWidth <= 700){ const a = document.querySelector(".maplibregl-ctrl-attrib"); if (a){ a.classList.remove("maplibregl-compact-show"); a.removeAttribute("open"); } } }      // the credits fold into their (i) button
  if (Math.abs(tr.fov - fov) > 0.01) tr.fov = fov;
  const d = z/Math.cos(p), ppm = 0.5/Math.tan(fov*Math.PI/360)*H/d, k = exK(lat);
  const zoom = Math.log2(ppm*40075016.686*Math.cos(lat*Math.PI/180)/512), g = d*Math.sin(p);
  Object.assign(POV, {lon, lat, z, dx:Math.sin(b), dy:Math.cos(b), ppm, fov, pitch:clamp(pitch, 5, 84.8), H});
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
  const o = Array.from(m), n = POV.near*POV.ppm, f = 3200*POV.ppm, A = (f + n)/(f - n), B = -2*f*n/(f - n);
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
  const elev = clamp((EX.mode === "walk" ? 11 : 15) - EX.look.pitch, 2, 74)*Math.PI/180, zb = bridgeZ(EX.lon, EX.lat, EX.heading, "road");
  // keep the camera out of the walls behind us
  let back = dist*Math.cos(elev);
  if (back < 40) for (let d = 0.8; d < back; d += 0.5){
    const x = (EX.lon - COL.lon0)*COL.kx - Math.sin(b)*d, y = (EX.lat - COL.lat0)*COL.ky - Math.cos(b)*d;
    if (hitBuilding(x, y, 0.25)){ back = Math.max(EX.mode === "walk" ? 2 : 5, d - 0.4); break; }
  }
  CAMX.back = CAMX.back === undefined || back < CAMX.back ? back : CAMX.back + (back - CAMX.back)*Math.min(1, dt*3);
  const z = Math.max(0.9, head + CAMX.back*Math.tan(elev));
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
  const k = Math.round(lon*4000) + "," + Math.round(lat*6000); if (waterAt.k !== k){ waterAt.k = k; waterAt.f = map.querySourceFeatures(vectorSrc, {sourceLayer:"water"}).flatMap(f => polysOf(f.geometry)); }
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
  $("exMenu").style.display = "none"; if (EX.on) standUp();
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
function stopsNear(max = 45){
  const out = [], kx = C_KX, ky = C_KY;
  for (const e of stopIndex.values()){ const d = Math.hypot((e.lon - EX.lon)*kx, (e.lat - EX.lat)*ky); if (d < max) out.push({e, d}); }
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
function waitFor(dep){ standUp(); EX.selfie = false; const i = Math.max(0, stopIdx(dep.trip, dep.stop)); EX.wait = {trip:dep.trip, i, name:dep.stop.name, line:dep.line, type:dep.type, headsign:dep.headsign}; state.playing = true; $("play").textContent = "❚❚"; EX.panelAt = 0; repaint(); }
function skipWait(){ const w = EX.wait; if (!w) return; const s = w.trip.stops[w.i]; stopLive(); state.t = Math.max(state.t, s[0] - (w.i ? 9 : 0)); if (state.speed > 5){ state.speed = 1; $("speed").value = "1"; } state.playing = true; drawHistogram(); repaint(); }
function board(trip){
  standUp(); EX.wait = null; EX.speed = 0; EX.selfie = false; EX.sight = null;
  EX.ride = {trip, seat:"right", yaw:0, brg:null, since:performance.now(), out:false}; EX.look.brg = EX.look.pitch = 0; EX.look.releasedAt = 0;
  if (state.speed > 5){ stopLive(); state.speed = 1; $("speed").value = "1"; }
  document.body.classList.add("riding"); updateExHUD(); EX.panelAt = 0; repaint();
}
function leaveRide(quick){
  const R = EX.ride; if (!R) return;
  const pos = positionNow(R.trip) || R.last; EX.ride = null; POV.tunnel = false; document.body.classList.remove("riding");
  if (pos){ const b = (R.brg ?? pos.bearing)*Math.PI/180, off = routeOf(R.trip).type === 3 ? 2.6 : 3.4;         // on the right-hand side, beside the doors
    EX.lon = pos.lon + Math.cos(b)*off/C_KX; EX.lat = pos.lat - Math.sin(b)*off/C_KY; EX.heading = EX.camBrg = R.brg ?? pos.bearing; }
  EX.speed = 0; EX.look.brg = EX.look.pitch = 0; CAMX.back = undefined; buildColliders(); freeSpot(); if (!quick){ updateExHUD(); EX.panelAt = 0; repaint(); }
}
// where a car of the ridden vehicle is: the same two points on the track as the outside model uses
function carPose(veh, centre, half, flip){
  const f = pointOnTrip(veh, centre + half), r = pointOnTrip(veh, centre - half), brg = bearingOf([r.lon, r.lat], [f.lon, f.lat]), kind = {0:"tram", 2:"rail", 3:"road"}[veh.type];
  const zf = bridgeZ(f.lon, f.lat, brg, kind), zr = bridgeZ(r.lon, r.lat, brg, kind); let dz = zf - zr, z = (zf + zr)/2; if (Math.abs(dz) > half/2){ z = Math.abs(zf) > Math.abs(zr) ? zf : zr; dz = 0; }
  if (z < 0){ z = 0; dz = 0; }                                    // on the ramps to the City Tunnel: the camera cannot go below the map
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
  R.veh = veh; POV.tunnel = !!veh.pos.tunnel;                    // the inside is drawn for exactly this moment, or it would shake against the camera
  const lay = LAYOUT[veh.type] || LAYOUT[3], n = R.seat === "front" ? 0 : Math.min(1, lay.cars.length - 1), [key, centre, flip] = lay.cars[n], c = carPose(veh, centre, lay.half, flip), V = VEH3[key], I = interiorOf(key).userData;
  if (R.brg === null) R.brg = c.brg; R.brg = (R.brg + (((c.brg - R.brg + 540) % 360) - 180)*Math.min(1, dt*9) + 360) % 360;
  let x, y, z, yaw, tilt = 83;
  if (R.seat === "front"){ x = I.x1 - (veh.type === 2 ? 0.1 : 0.25); y = veh.type === 3 ? -0.35 : 0; z = V.floor + (veh.type === 2 ? 1.75 : 1.68); yaw = 0; }
  else if (R.seat === "aisle"){ x = I.x0 + 0.7; y = 0; z = V.floor + 1.62; yaw = 0; }
  else { const s = R.seat === "right" ? -1 : 1, free = I.seats.filter(q => q.s === s && q.k === 0 && q.dir > 0 && !q.taken && q.x < V.L*0.2), q = free.sort((a, b) => a.x - b.x)[Math.floor(free.length/2)] || {x:-1, y:s*0.7};
    // beside the window pane, not beside the pillar
    const wins = windowSpans(V.from, V.to, V.doors.filter(d => d[2] === 0 || d[2] === s).map(d => [d[0], d[1]]), V.win).filter(w => w[1] - w[0] > 0.8), w = wins.sort((a, b) => Math.abs((a[0] + a[1])/2 - q.x) - Math.abs((b[0] + b[1])/2 - q.x))[0];
    x = w ? w[0] + 0.12*(w[1] - w[0]) : q.x; y = s*(V.W/2 - 0.42); z = V.floor + 1.18; yaw = -s*(innerWidth < innerHeight ? 76 : 60); }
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
/* the inside of the ridden vehicle, a sign with the next stop, and tunnel walls in the City Tunnel */
function placeInterior(L, o, m0){
  if (!L.inside){
    L.insideMat = new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide}); L.inside = {};
    const cv = L.signCv = document.createElement("canvas"); cv.width = 1024; cv.height = 256; L.signTx = new THREE.CanvasTexture(cv);
    L.sign = new THREE.Mesh(new THREE.PlaneBufferGeometry(1.12, 0.28), new THREE.MeshBasicMaterial({map:L.signTx})); L.sign.frustumCulled = false; L.sign.renderOrder = 13;
    const tube = [], w = [0.16, 0.17, 0.19], B = (...a) => tube.push([G3.box(...a.slice(0, 6)), a[6]]);
    for (const s of [-1, 1]) B(150, 0.3, 7, 0, s*3.4, 2.5, w), B(150, 0.12, 0.12, 0, s*3.2, 1.2, [0.30, 0.31, 0.33]); B(150, 7, 0.3, 0, 0, 6.2, w); B(150, 7, 0.05, 0, 0, 0.18, [0.12, 0.12, 0.13]); for (const x of [-75, 75]) B(0.3, 7, 7, x, 0, 2.5, [0.02, 0.02, 0.03]);
    L.tube = new THREE.Mesh(mergeParts(tube), new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide})); const lamps = []; for (let i = -7; i <= 7; i++) for (const s of [-1, 1]) lamps.push([G3.box(1.1, 0.06, 0.16, i*10, s*3.2, 3.6), [1, 0.93, 0.74]]);
    L.tubeL = new THREE.Mesh(mergeParts(lamps), L.tube.material); for (const m of [L.tube, L.tubeL, L.sign]){ m.visible = false; m.matrixAutoUpdate = false; m.frustumCulled = false; L.scene.add(m); }
    L.iT = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Vector3(), new THREE.Vector3()];
  }
  for (const k in L.inside) for (const m of L.inside[k]) m.visible = false;
  L.tube.visible = L.tubeL.visible = L.sign.visible = false;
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
    if (i === 0 && veh.pos.tunnel){ const mid = carPose(veh, 0, lay.half, false); L.tube.matrix.copy(mat(mid)); L.tubeL.matrix.copy(mat(mid, -(veh.dist % 10))); L.tube.visible = L.tubeL.visible = true; }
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

/* ---------------- one step of the explore mode that is not walking or driving ---------------- */
function exSpecial(dt){                                              // true: the camera is done for this frame
  const L = EX.look, k = EX.keys, st = EX.stick, moving = k.up || k.down || k.left || k.right || Math.abs(st.x) + Math.abs(st.y) > 0.15;
  exPanel();
  if (EX.ride){ rideStep(dt); repaint(); return true; }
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
    const deps = state.data ? stopsNear() : [];
    if (deps.length){ h = `<div class="t">🚏 ${escH(deps[0].stop.name)}</div><div class="deps">` + deps.map(d => btn(`<span class="linechip" style="background:${d.color}">${escH(d.line)}</span><span class="to">${escH(d.headsign)}</span><em>${inMin(d.t - state.t)}</em>`, () => waitFor(d), "dep")).join("") + `</div><div class="s">${L2("Tap a line to get on.", "Linie antippen und einsteigen.")}</div>`; }
    const st = SIGHTS.find(s => Math.hypot((s.at[0] - EX.lon)*C_KX, (s.at[1] - EX.lat)*C_KY) < 90); if (st && !st.benches) placeSight(st);
  }
  if (box._h !== h){ box._h = h; box.innerHTML = h; } box._acts = acts;
  box.style.display = h ? "block" : "none"; placeDo();
}
function placeDo(){ const box = $("exDo"), bar = $("exBar").getBoundingClientRect(); if (bar.top < innerHeight/2){ box.style.top = Math.round(bar.bottom + 8) + "px"; box.style.bottom = "auto"; } else { box.style.top = "auto"; box.style.bottom = Math.round(innerHeight - bar.top + 8) + "px"; } }
$("exDo").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; const f = $("exDo")._acts?.[+b.dataset.a]; if (f){ f(); if (EX.on) exPanel(true); } });
function exToast(t){ const b = $("exToast"); b.textContent = t; b.classList.add("show"); clearTimeout(exToast.t); exToast.t = setTimeout(() => b.classList.remove("show"), 1900); }

/* ---------------- buttons and the list of sights ---------------- */
$("exSit").onclick = () => { EX.selfie = false; if (EX.sit) standUp(); else sitDown(); };
$("exSelfie").onclick = selfie;
$("exPhoto").onclick = () => takePhoto();
function sightList(){ const g = $("exSights"); g.innerHTML = ""; for (const s of SIGHTS){ const b = document.createElement("button"); b.innerHTML = `<i>${s.icon}</i>${L2(s.en, s.de)}`; b.onclick = () => goToSight(s); g.appendChild(b); } }
sightList();
function exExtraHUD(){
  const walk = EX.mode === "walk", ride = !!EX.ride;
  $("exSit").style.display = walk && !ride ? "" : "none"; $("exSit").innerHTML = `<span class="ic">${EX.sit ? "🧍" : "🪑"}</span><span class="txt"> ${EX.sit ? L2("Stand up", "Aufstehen") : L2("Sit", "Sitzen")}</span>`;
  $("exSelfie").style.display = walk && !ride ? "" : "none"; $("exSelfie").innerHTML = `<span class="ic">🤳</span><span class="txt"> Selfie</span>`; $("exSelfie").classList.toggle("on", !!EX.selfie);
  $("exPhoto").innerHTML = `<span class="ic">📷</span><span class="txt"> ${L2("Photo", "Foto")}</span>`;
  for (const id of ["exRun", "exStyle", "exSwap"]) if (ride || (id === "exRun" && !walk)) $(id).style.display = "none"; else $(id).style.display = "";
  if (ride) $("exLabel").innerHTML = `${modeIcon(routeOf(EX.ride.trip).type)}<span class="txt"> ${L2("On board", "An Bord")}</span>`;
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
  x.fillStyle = "#5b6b7f"; x.font = `500 ${19*f}px Inter, Arial, sans-serif`; x.fillText(`Leipzig · ${when}`, m, H0 + m + 69*f); x.font = `500 ${11.5*f}px Inter, Arial, sans-serif`; x.fillStyle = "#8a96a5"; x.fillText(`${location.host} · © OpenStreetMap contributors · OpenFreeMap © OpenMapTiles`, m, H0 + m + 88*f);
  x.fillStyle = "#f5b800"; x.fillRect(c.width - m - 58*f, H0 + m + 22*f, 58*f, 8*f);
  c.toBlob(b => { PHOTO.busy = false; if (!b) return; if (PHOTO.url) URL.revokeObjectURL(PHOTO.url); PHOTO.blob = b; PHOTO.url = URL.createObjectURL(b); PHOTO.place = place; PHOTO.name = "leipzig-" + (place.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "foto") + ".jpg"; showPhoto(); }, "image/jpeg", 0.92);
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

/* ---------------- slow devices: fewer pixels when the picture gets slow ---------------- */
{ let n = 0, sum = 0, last = 0; map.on("render", () => { const t = performance.now(), d = t - last; last = t; if (d > 400 || document.hidden || PHOTO.busy) return; sum += d; if (++n < 90) return; const avg = sum/n; n = sum = 0;
    const r = map.getPixelRatio(); if (avg > 48 && r > 1.05) map.setPixelRatio(Math.max(1, r - 0.2)); }); }
window.explore3dReady = true;
