/* City look (V2 lab) - in the spirit of city-builder games:
   - buildings drawn by us: facade colours, rows of windows (lit at night), hip roofs on smaller houses
   - streets near the camera: asphalt with lane markings, pavements
   - a little traffic: cars on the roads, people on the pavements
   - "miniature" camera: soft blur at the top and bottom of a tilted view, a bit warmer colours
   Uses globals of the main page: map, THREE, maplibregl, state, atm, vectorSrc, inCity, hash2,
   polysOf, applyAtmosphereToScene, clamp, smoothstep, TREE_KX, TREE_KY. */
"use strict";
const CITYLOOK = {
  on: new URLSearchParams(location.search).get("city") !== "0",     // ?city=0: the plain map look
  b: {chunks:new Map(), G:null, key:"", featAt:0, featDirty:true, idx:null, mesh:null, ver:0},
  s: {chunks:new Map(), G:null, key:"", featAt:0, featDirty:true, idx:null, ver:0},
  traffic: {cars:[], peds:[], key:""},
};
const C_CHUNK = 300;                                  // metres per building/street square
const C_KX = 111320*Math.cos(51.34*Math.PI/180), C_KY = 110540;
const phoneish = () => innerWidth <= 700;
map.on("sourcedata", e => { if (e.sourceId === vectorSrc && e.tile){ CITYLOOK.b.featDirty = true; CITYLOOK.s.featDirty = true; } });

/* ---------------- colours ---------------- */
const hexRGB = h => [parseInt(h.slice(1,3),16)/255, parseInt(h.slice(3,5),16)/255, parseInt(h.slice(5,7),16)/255];
const PAL = {
  house:  ["#ebe4d6","#e8d9bc","#dfcbab","#eee8de","#dccfbe","#e3d6c3"].map(hexRGB),
  block:  ["#e2d1b2","#d9bd97","#cfa98e","#e6d9bf","#c3ccc5","#dcc6a2","#d1b9a4","#e8d5b0","#cdb391","#d8cbb5","#c9b8a6"].map(hexRGB),
  modern: ["#e4e4df","#d8dbde","#e8e2d6","#cdd2d6","#dfe1dc"].map(hexRGB),
  tower:  ["#b8c5d1","#c7d1da","#a9b7c5","#c2ccd3"].map(hexRGB),
  works:  ["#d2d2ce","#c6c8c5","#dcd7cc","#cfcbc2"].map(hexRGB),
  roofT:  ["#8f5243","#7e4b3f","#6f4840","#935c4b","#5c5a59","#54575c","#7a5a4c"].map(hexRGB),
  roofF:  ["#9c9b97","#8f9192","#a7a59e","#94928b"].map(hexRGB),
  office: ["#dfe3e6","#d3d8dc","#e6e3dc","#c9d0d6"].map(hexRGB),
  church: ["#cdbf9f","#c2b08f","#d8ccb3","#b9a888","#a9583f"].map(hexRGB),
  historic:["#e2cd9c","#d8bf8b","#e8dbbe","#ccb089","#dcc9a5"].map(hexRGB),
  station:["#d5c4a0","#cbb892"].map(hexRGB),
  monument:["#8f8b83","#9a958b"].map(hexRGB),
  shed:   ["#cfcac0","#bfbab0","#d8d2c6"].map(hexRGB),
  slate:  ["#4d545d","#59606a","#545a5f"].map(hexRGB),
  copper: ["#6f9f8c","#7aa894","#679584"].map(hexRGB),
};
// window style ids (shader): 0 house, 1 old block, 2 modern, 3 works (none), 4 glass tower, 5 church,
// 6 historic/station, 7 monument (stone), 8 shed (none), 9 office (ribbon windows)
const TYPE_STYLE = {house:0, block:1, modern:2, works:3, tower:4, church:5, tower_spire:5, historic:6, station:10,
                    monument:7, shed:8, office:9};
const cpick = (arr, r) => arr[Math.min(arr.length - 1, Math.floor(r*arr.length))];

/* ---------------- shader patch: windows on walls, tiles on roofs ---------------- */
function cityBuildingMaterial(){
  const mat = new THREE.MeshLambertMaterial({vertexColors:true});
  mat.userData.u = {uNight:{value:0}, uSnow:{value:0}, uDay:{value:1}, uPxPerM:{value:1}};
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, mat.userData.u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 wuv;\nvarying vec4 vW;\nvarying float vPx;\nuniform float uPxPerM;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = wuv;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvPx = uPxPerM/max(gl_Position.w, 1e-6);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec4 vW;
varying float vPx;
uniform float uNight, uSnow, uDay;
float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
float kind = floor(vW.w + 0.001);         // 1 wall, 2 flat roof, 3 tiled roof; the fraction carries the window style
float sid = floor(fract(vW.w + 0.001)*25.0 + 0.5);
float lit = 0.0;
if (kind > 0.5 && kind < 1.5){
  float fh = 3.3, cw = 2.7, wx = 0.30, y0 = 0.28, y1 = 0.80, litP = 0.42, arch = 0.0, has = 1.0;
  if (sid < 0.5){ fh = 2.9; cw = 3.2; }
  else if (sid < 1.5){ fh = 3.3; cw = 2.7; }
  else if (sid < 2.5){ fh = 3.0; cw = 2.4; }
  else if (sid < 3.5){ has = 0.0; }
  else if (sid < 4.5){ fh = 3.6; cw = 1.5; wx = 0.06; y0 = 0.10; y1 = 0.94; litP = 0.5; }
  else if (sid < 5.5){ fh = 1000.0; cw = 4.6; wx = 0.34; litP = 0.7; arch = 1.0; }
  else if (sid < 6.5){ fh = 5.0; cw = 4.0; wx = 0.30; y0 = 0.18; y1 = 0.84; litP = 0.3; arch = 1.0; }
  else if (sid < 7.5){ has = 0.0; }
  else if (sid < 8.5){ has = 0.0; }
  else if (sid < 9.5){ fh = 3.5; cw = 2.0; wx = 0.02; y0 = 0.34; y1 = 0.82; litP = 0.55; }
  else { fh = 1000.0; cw = 6.5; wx = 0.24; litP = 0.8; arch = 1.0; }
  vec2 c = vec2(vW.x/cw, (vW.y - 0.6)/fh);
  vec2 f = fract(c), id = floor(c);
  float win;
  if (sid > 9.5){
    // station: one row of tall arched openings at street level, plain stone above
    float inX = step(wx, f.x)*step(f.x, 1.0 - wx);
    float r = (0.5 - wx)*cw, cy = 7.0 - r;
    float dx = (f.x - 0.5)*cw;
    win = inX*step(1.0, vW.y)*step(vW.y, cy) + step(length(vec2(dx, vW.y - cy)), r)*step(cy, vW.y);
    win *= step(9.0, vW.z);
  } else if (sid > 4.5 && sid < 5.5){
    // tall church windows with a round top, from 2.5 m up to 3 m under the eaves
    float top = vW.z - 3.0, bot = 2.5;
    float inX = step(wx, f.x)*step(f.x, 1.0 - wx);
    float r = (0.5 - wx)*cw, cy = top - r;
    float dx = (f.x - 0.5)*cw;
    win = inX*step(bot, vW.y)*step(vW.y, cy) + step(length(vec2(dx, vW.y - cy)), r)*step(cy, vW.y);
    win *= step(6.0, vW.z);
  } else {
    win = step(wx, f.x)*step(f.x, 1.0 - wx)*step(y0, f.y)*step(f.y, y1)*step(0.5, c.y)*step(vW.y + 0.9, vW.z);
    if (arch > 0.5){                       // round tops on historic windows
      float r = (0.5 - wx), dy = (f.y - (y1 - r*cw/fh));
      win *= 1.0 - step(y1 - r*cw/fh, f.y)*step(r, length(vec2(f.x - 0.5, dy*fh/cw)));
    }
  }
  win *= has;
  diffuseColor.rgb *= 0.86 + 0.14*smoothstep(0.0, 6.0, vW.y);
  if ((sid > 6.5 && sid < 7.5) || sid > 9.5){   // stone blocks (monument; station above the arcade)
    float row = floor(vW.y/0.9);
    float jy = step(0.92, fract(vW.y/0.9)), jx = step(0.95, fract(vW.x/1.8 + 0.5*mod(row, 2.0)));
    diffuseColor.rgb *= 1.0 - 0.12*max(jx, jy);
  }
  if (sid > 2.5 && sid < 3.5) diffuseColor.rgb *= 1.0 - 0.07*step(0.97, fract(vW.x/6.0));   // panel seams
  vec3 glass = sid > 4.5 && sid < 5.5 ? vec3(0.26, 0.30, 0.38) : mix(vec3(0.30, 0.37, 0.45), vec3(0.55, 0.66, 0.76), 0.35*f.y);
  if (sid > 3.5 && sid < 4.5) glass = mix(vec3(0.38, 0.50, 0.62), vec3(0.62, 0.74, 0.84), f.y);
  float fadeW = smoothstep(3.2, 7.0, min(fh, 6.0)*vPx);
  diffuseColor.rgb = mix(diffuseColor.rgb, glass, win*0.85*fadeW);
  diffuseColor.rgb *= 1.0 - 0.10*step(y1, f.y)*step(f.y, y1 + 0.06)*step(wx, f.x)*step(f.x, 1.0 - wx)*step(0.5, c.y)*has*(1.0 - arch);
  float on = step(h1(id + vec2(vW.z*0.37, sid*9.1)), litP);
  float fade = fadeW, fadeL = smoothstep(1.8, 4.5, min(fh, 6.0)*vPx);
  diffuseColor.rgb = mix(mix(diffuseColor.rgb, glass, 0.16*has), diffuseColor.rgb, fade);
  lit = mix(0.16*has*step(vW.y + 0.9, vW.z)*litP*2.0, win*on, fadeL);
} else if (kind > 2.5){
  // tiled roof: rows of tiles
  float row = fract(vW.y*2.2);
  diffuseColor.rgb *= 0.90 + 0.10*smoothstep(0.0, 0.25, row);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.97, 0.99), uSnow*0.9);
} else if (kind > 1.5){
  diffuseColor.rgb *= 0.97 + 0.03*h1(floor(vW.xy*0.2));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.96, 0.98), uSnow*0.9);
}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
totalEmissiveRadiance += lit*uNight*vec3(1.0, 0.78, 0.45)*0.95;`);
  };
  mat.customProgramCacheKey = () => "city-bldg-1";
  return mat;
}

/* ---------------- geometry helpers ---------------- */
function ringArea(r){ let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0])*(r[j][1] + r[i][1]); return a/2; }
function segX(a, b, c, d){
  const cr = (o, p, q) => (p[0]-o[0])*(q[1]-o[1]) - (p[1]-o[1])*(q[0]-o[0]);
  return (cr(c, d, a) > 0) !== (cr(c, d, b) > 0) && (cr(a, b, c) > 0) !== (cr(a, b, d) > 0);
}
function insetRing(r, d){                              // r counter-clockwise, without closing point
  const n = r.length, out = [];
  for (let i = 0; i < n; i++){
    const p = r[(i - 1 + n) % n], c = r[i], q = r[(i + 1) % n];
    let e1x = c[0] - p[0], e1y = c[1] - p[1], e2x = q[0] - c[0], e2y = q[1] - c[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    const n1 = [-e1y, e1x], n2 = [-e2y, e2x];             // inward normals for a CCW ring
    const bx = n1[0] + n2[0], by = n1[1] + n2[1], dn = 1 + n1[0]*n2[0] + n1[1]*n2[1];
    if (dn < 0.25) return null;                           // very sharp corner
    out.push([c[0] + bx/dn*d, c[1] + by/dn*d]);
  }
  // valid only if it is still a simple ring, same direction, clearly smaller
  if (ringArea(out) <= 0 || ringArea(out) > 0.9*ringArea(r)) return null;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++){
    if (i === 0 && j === n - 1) continue;
    if (segX(out[i], out[(i+1)%n], out[j], out[(j+1)%n])) return null;
  }
  return out;
}

/* ---------------- buildings ---------------- */
// Leipzig landmarks in their real colours. Found by the name of a point of interest, or (when the map data has
// no point) by their location; r = metres around them that belong to the landmark (they are mapped in parts).
const LM = (name, lon, lat, r, type, wall, roof, spire, dome) => ({name, lon, lat, r, type,
  wall:hexRGB(wall), roof:roof && hexRGB(roof), spire:spire && hexRGB(spire), dome});
const CITY_LANDMARKS = [
  LM(/Völkerschlachtdenkmal|Voelkerschlachtdenkmal/, 12.41325, 51.31226, 95, "monument", "#7d756b", "#6f685f", null),
  LM(/Hauptbahnhof|Leipzig Hbf/, 12.38215, 51.34560, 210, "station", "#ddd0b0", "#b7bdc3", null),
  LM(/Thomaskirche/, 12.37255, 51.33918, 45, "church", "#ebe4d2", "#4f555c", "#5f8d7a"),
  LM(/Nikolaikirche/, 12.37795, 51.34045, 45, "church", "#ddd6c6", "#565c63", "#5a6067"),
  LM(/Altes Rathaus/, 12.37525, 51.34055, 45, "historic", "#efe7d3", "#8e4232", "#6e9a86"),
  LM(/Neues Rathaus/, 12.37125, 51.33545, 85, "historic", "#d2c7ae", "#5d7f70", "#5f8b78"),
  LM(/Alte Börse/, 12.37545, 51.34130, 25, "historic", "#e6b9a4", "#7a3c30", "#6e9a86"),
  LM(/Russische Gedächtniskirche|Russisch-Orthodoxe|St\.-Alexi/, 12.38965, 51.32390, 35, "church", "#f3efe6", "#d6a93b", "#d6a93b", "onion"),
  LM(/Bundesverwaltungsgericht|Reichsgericht/, 12.36780, 51.33275, 70, "historic", "#d8c8a3", "#6a9884", "#6a9884", "dome"),
  LM(/Oper Leipzig|Opernhaus/, 12.38120, 51.34085, 50, "historic", "#e2d6ba", "#9b9a95", null),
  LM(/Gewandhaus/, 12.38075, 51.33835, 45, "office", "#d9d3c6", "#a2a19c", null),
  LM(/Paulinum|Augusteum|Universitätskirche/, 12.37925, 51.33855, 40, "office", "#f0efea", "#d8d8d4", null),
  LM(/Grassi/, 12.38815, 51.33585, 60, "historic", "#c9a36a", "#5f6a70", null),
  LM(/Bayerischer Bahnhof/, 12.38145, 51.32995, 40, "station", "#d9c8a2", "#8d8f90", null),
];
function landmarkFor(name, x, y){
  if (name) for (const L of CITY_LANDMARKS) if (L.name.test(name)) return L;
  for (const L of CITY_LANDMARKS) if (Math.hypot((L.lon - x)*C_KX, (L.lat - y)*C_KY) < Math.min(L.r, 60)) return L;
  return null;
}

// what a building is, from a point of interest inside it or the land use around it
const POI_TYPE = {place_of_worship:"church", castle:"historic", monument:"monument", museum:"historic", town_hall:"historic",
                  theatre:"historic", library:"historic", attraction:"historic", palace:"historic", railway:"station",
                  college:"historic", university:"historic"};
const LU_TYPE = {industrial:"works", railway:"works", garages:"shed", commercial:"office", retail:"office", military:"works"};
function pointInRing(x, y, r){
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++){
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi)*(y - yi)/(yj - yi) + xi) ins = !ins;
  }
  return ins;
}
function cityContext(){
  const pois = [], lus = [], G = 0.002;
  const cell = (x, y) => Math.floor(x/G) + "," + Math.floor(y/G);
  const pg = new Map();
  for (const f of map.querySourceFeatures(vectorSrc, {sourceLayer:"poi"})){
    if (f.geometry.type !== "Point") continue;
    const pr = f.properties || {}, name = String(pr["name:de"] || pr.name_de || pr.name || "").normalize("NFC");
    let t = POI_TYPE[pr.class];
    if (pr.class === "railway" && pr.subclass !== "station") t = null;
    if (/Völkerschlachtdenkmal/.test(name)) t = "monument";
    if (/Hauptbahnhof|Leipzig Hbf/.test(name)) t = "station";
    if (/Rathaus|Gewandhaus|Oper\b|Opernhaus|Museum|Reichsgericht|Bundesverwaltungsgericht|Augusteum|Paulinum/.test(name)) t = t || "historic";
    const [x, y] = f.geometry.coordinates;
    if (!t && !landmarkFor(name, x, y)) continue;
    const lm = landmarkFor(name, x, y);
    if (lm) t = lm.type;
    const p = {x, y, t, name, lm};
    pois.push(p);
    const k = cell(x, y); let a = pg.get(k); if (!a) pg.set(k, a = []); a.push(p);
  }
  for (const f of map.querySourceFeatures(vectorSrc, {sourceLayer:"landuse"})){
    const t = LU_TYPE[(f.properties || {}).class]; if (!t) continue;
    for (const poly of polysOf(f.geometry)){
      const r = poly[0]; if (!r || r.length < 4) continue;
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const [x, y] of r){ x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      lus.push({r, t, x0, x1, y0, y1});
    }
  }
  return {pg, cell, lus, G};
}
function classify(ctx, ring, cx, cy, area, h){
  // a point of interest inside the outline
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const [x, y] of ring){ x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  let hit = null, nearChurch = false, near = null;
  for (let gx = Math.floor((x0 - 0.003)/ctx.G); gx <= Math.floor((x1 + 0.003)/ctx.G); gx++)
    for (let gy = Math.floor((y0 - 0.002)/ctx.G); gy <= Math.floor((y1 + 0.002)/ctx.G); gy++)
      for (const p of ctx.pg.get(gx + "," + gy) || []){
        const d = Math.hypot((p.x - cx)*C_KX, (p.y - cy)*C_KY);
        if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && pointInRing(p.x, p.y, ring)) hit = p;
        else if (p.t === "church" && d < 45) nearChurch = true;
      }
  // landmarks: every part of them (also where the map has no point for it)
  for (const L of CITY_LANDMARKS){
    const d = Math.hypot((L.lon - cx)*C_KX, (L.lat - cy)*C_KY);
    if (d < L.r && (!near || d < near.d)) near = {L, d};
  }
  if (hit && hit.lm) near = {L:hit.lm, d:0};
  if (near){
    const L = near.L, tall = area < 300 && h >= 22;
    if (L.type === "church" || L.type === "historic") return {t: tall ? "tower_spire" : L.type, lm:L};
    if (L.type === "monument" || area > 250) return {t:L.type, lm:L};
  }
  if (hit) return {t: hit.t === "church" && area < 260 && h >= 22 ? "tower_spire" : hit.t};
  if (nearChurch && area < 260 && h >= 22) return {t:"tower_spire"};
  for (const l of ctx.lus)
    if (cx >= l.x0 && cx <= l.x1 && cy >= l.y0 && cy <= l.y1 && pointInRing(cx, cy, l.r)) return {t:l.t};
  return {t:null};
}
function cityBuildingFeatures(){
  const B = CITYLOOK.b, idx = new Map(), seen = new Set(), ctx = cityContext();
  for (const f of map.querySourceFeatures(vectorSrc, {sourceLayer:"building"})){
    const pr = f.properties || {};
    if (pr.hide_3d) continue;
    for (const poly of polysOf(f.geometry)){
      const ring = poly[0];
      if (!ring || ring.length < 4) continue;
      const key = ring[0][0].toFixed(6) + "," + ring[0][1].toFixed(6) + "," + ring.length + "," + (pr.render_height ?? "");
      if (seen.has(key)) continue;
      seen.add(key);
      let sx = 0, sy = 0;
      for (const q of ring){ sx += q[0]; sy += q[1]; }
      sx /= ring.length; sy /= ring.length;
      const k = Math.floor(sx*C_KX/C_CHUNK) + "," + Math.floor(sy*C_KY/C_CHUNK);
      let l = idx.get(k); if (!l) idx.set(k, l = []);
      const h = +(pr.render_height ?? 8) || 8;
      // rough footprint area in m2, for the type guess
      let ar = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) ar += (ring[j][0] - ring[i][0])*C_KX*(ring[j][1] + ring[i][1])*C_KY;
      ar = Math.abs(ar/2);
      const c = classify(ctx, ring, sx, sy, ar, h);
      l.push({poly, h, mh:+(pr.render_min_height ?? 0) || 0, colour:pr.colour, key, cls:c.t, lm:c.lm || null});
    }
  }
  B.idx = idx; B.ver++; B.featDirty = false; B.featAt = performance.now();
}
function buildChunkBuildings(list, G, near){
  const P = [], N = [], C = [], W = [];
  const tri = (a, b, c, col, w0, w1, w2) => { P.push(...a, ...b, ...c); C.push(...col, ...col, ...col); W.push(...w0, ...w1, ...w2); };
  const toLocal = ([lon, lat]) => {
    const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
    return [(mc.x - G.x)/G.m, -(mc.y - G.y)/G.m];
  };
  for (const b of list){
    const rings = b.poly.map(r => { const o = r.map(toLocal); if (o.length > 1){ const a = o[0], z = o[o.length-1]; if (a[0] === z[0] && a[1] === z[1]) o.pop(); } return o; });
    if (rings[0].length < 3) continue;
    // outer counter-clockwise, holes clockwise
    if (ringArea(rings[0]) < 0) rings[0].reverse();
    for (let i = 1; i < rings.length; i++) if (ringArea(rings[i]) > 0) rings[i].reverse();
    const outer = rings[0], area = ringArea(outer);
    if (area < 6) continue;
    let per = 0; for (let i = 0; i < outer.length; i++) per += Math.hypot(outer[(i+1)%outer.length][0] - outer[i][0], outer[(i+1)%outer.length][1] - outer[i][1]);
    const r1 = hash2(Math.round(outer[0][0]*7), Math.round(outer[0][1]*7), 17), r2 = hash2(Math.round(outer[0][0]*3), Math.round(outer[0][1]*5), 29);
    const h = Math.max(b.h, b.mh + 2.5), mh = b.mh;
    // what kind of building (OpenMapTiles has no building type: guess from size and height)
    let type = b.cls;
    if (type === "office" && h > 34) type = "tower";
    if (type === "works" && area < 60) type = "shed";
    if (!type){
      if (area < 45 || h < 4.5) type = "shed";
      else if (h > 34) type = "tower";
      else if (area > 2500 && h <= 13) type = "works";
      else if (area < 260 && h <= 13) type = "house";
      else if (h >= 15 && area > 900 && r2 < 0.5) type = "modern";
      else type = "block";
    }
    const style = TYPE_STYLE[type] ?? 1;
    const palette = PAL[type === "tower_spire" ? "church" : type] || PAL.block;
    let wall = b.lm ? b.lm.wall : b.colour && /^#[0-9a-f]{6}$/i.test(b.colour) ? hexRGB(b.colour) : cpick(palette, r1);
    const steep = type === "church" || type === "historic" || type === "tower_spire";
    const hipOK = near && rings.length === 1 && outer.length <= (steep ? 24 : 14) && mh === 0 &&
                  (type === "house" || steep || (type === "block" && h <= 24 && area < 1800 && r2 > 0.35));
    let roofTop = null, rh = 0, roofCol = null;
    if (type === "tower_spire" && near && rings.length === 1){
      // a church tower: a tall pointed spire
      let cx = 0, cy = 0; for (const q of outer){ cx += q[0]; cy += q[1]; } cx /= outer.length; cy /= outer.length;
      rh = clamp(h*0.42, 6, 45); roofTop = [[cx, cy]]; roofCol = b.lm?.spire || cpick(r2 < 0.6 ? PAL.copper : PAL.slate, r1);
      if (b.lm?.dome) rh = Math.min(rh, Math.sqrt(area)*0.9);
    } else if (hipOK){
      const d = clamp(0.72*2*area/per, 1.2, steep ? 9 : type === "house" ? 4.5 : 5.5);
      rh = Math.min((steep ? 1.5 : 0.75)*d, h*(steep ? 0.5 : 0.4));
      roofTop = insetRing(outer, d);
      if (!roofTop) rh = 0;
      if (steep) roofCol = b.lm?.roof || cpick(type === "church" ? PAL.slate : (r2 < 0.5 ? PAL.roofT : PAL.slate), r1);
    }
    const eave = h - rh;
    // walls (every ring); x = metres along the wall, y = metres above ground, z = eave height
    for (const r of rings){
      let u = 0;
      for (let i = 0; i < r.length; i++){
        const a = r[i], c = r[(i + 1) % r.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.05) continue;
        const A0 = [a[0], a[1], mh], A1 = [a[0], a[1], eave], B0 = [c[0], c[1], mh], B1 = [c[0], c[1], eave];
        const w = (uu, z) => [uu, z, eave, 1 + style*0.04];
        tri(A0, B0, B1, wall, w(u, mh), w(u + L, mh), w(u + L, eave));
        tri(A0, B1, A1, wall, w(u, mh), w(u + L, eave), w(u, eave));
        u += L;
      }
    }
    if (roofTop){
      // hip roof (sloped sides up to a smaller top) or a spire (up to one point)
      const roof = roofCol || cpick(PAL.roofT, r2);
      const n = outer.length;
      if (roofTop.length === 1 && b.lm?.dome){
        // a dome (or onion dome): rings that shrink towards the top
        const [cx, cy] = roofTop[0], steps = 7, onion = b.lm.dome === "onion";
        const prof = k => { const a = k/steps*Math.PI/2;
          return onion ? [Math.min(1.25, Math.sin(Math.PI*k/steps*0.95 + 0.25)*1.3)*(1 - k/steps)**0.6, k/steps] : [Math.cos(a), Math.sin(a)]; };
        for (let k = 0; k < steps; k++){
          const [s0, z0] = prof(k), [s1, z1] = prof(k + 1);
          for (let i = 0; i < n; i++){
            const a = outer[i], c = outer[(i+1)%n];
            const P0 = [cx + (a[0] - cx)*s0, cy + (a[1] - cy)*s0, eave + rh*z0], P1 = [cx + (c[0] - cx)*s0, cy + (c[1] - cy)*s0, eave + rh*z0];
            const Q0 = [cx + (a[0] - cx)*s1, cy + (a[1] - cy)*s1, eave + rh*z1], Q1 = [cx + (c[0] - cx)*s1, cy + (c[1] - cy)*s1, eave + rh*z1];
            tri(P0, P1, Q1, roof, [0, 9, 0, 2], [0, 9, 0, 2], [0, 9, 0, 2]);
            tri(P0, Q1, Q0, roof, [0, 9, 0, 2], [0, 9, 0, 2], [0, 9, 0, 2]);
          }
        }
      } else
      for (let i = 0; i < n; i++){
        const a = outer[i], c = outer[(i+1)%n], ta = roofTop[roofTop.length === 1 ? 0 : i], tc = roofTop[roofTop.length === 1 ? 0 : (i+1)%n];
        const A = [a[0], a[1], eave], Cc = [c[0], c[1], eave], TA = [ta[0], ta[1], h], TC = [tc[0], tc[1], h];
        // roof coordinate y: distance up the slope (for tile rows)
        const sl = Math.hypot(rh, 1e-3 + Math.hypot(ta[0] - a[0], ta[1] - a[1]));
        const w = (y) => [0, y, 0, 3];
        tri(A, Cc, TC, roof, w(0), w(0), w(sl));
        tri(A, TC, TA, roof, w(0), w(sl), w(sl));
      }
      const t = roofTop.length < 3 ? [] : THREE.ShapeUtils.triangulateShape(roofTop.map(p => new THREE.Vector2(p[0], p[1])), []);
      for (const [i, j, k] of t){
        const q = [roofTop[i], roofTop[j], roofTop[k]].map(p => [p[0], p[1], h]);
        tri(q[0], q[1], q[2], roof, [0, 9, 0, 3], [0, 9, 0, 3], [0, 9, 0, 3]);
      }
    } else {
      const roof = b.lm?.roof || (type === "station" ? cpick(PAL.copper, r2) : type === "monument" ? wall : cpick(PAL.roofF, r2));
      const holes = rings.slice(1);
      const t = THREE.ShapeUtils.triangulateShape(outer.map(p => new THREE.Vector2(p[0], p[1])),
                                                  holes.map(hr => hr.map(p => new THREE.Vector2(p[0], p[1]))));
      const all = outer.concat(...holes);
      for (const [i, j, k] of t){
        const q = [all[i], all[j], all[k]];
        tri([q[0][0], q[0][1], h], [q[1][0], q[1][1], h], [q[2][0], q[2][1], h], roof,
            [q[0][0], q[0][1], 0, 2], [q[1][0], q[1][1], 0, 2], [q[2][0], q[2][1], 0, 2]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute("wuv", new THREE.Float32BufferAttribute(W, 4));
  g.computeVertexNormals();
  return g;
}

/* ---------------- streets ---------------- */
const ST_W = {motorway:13, trunk:12, primary:11, secondary:9.5, tertiary:8, minor:6.5, service:4.2, busway:6.5};
const ST_WALK = {primary:2.8, secondary:2.6, tertiary:2.4, minor:2.1};
function cityStreetFeatures(){
  const S = CITYLOOK.s, idx = new Map(), seen = new Set();
  for (const f of map.querySourceFeatures(vectorSrc, {sourceLayer:"transportation"})){
    const pr = f.properties || {};
    if (pr.brunnel === "tunnel") continue;          // bridges are drawn at deck height (heights from bridges.json)
    const cls = pr.class;
    let kind;
    if (ST_W[cls]) kind = "road";
    else if (cls === "path" && ["footway", "pedestrian", "cycleway", "path"].includes(pr.subclass)) kind = "path";
    else continue;
    const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [];
    for (const ln of lines){
      if (ln.length < 2) continue;
      const key = ln[0][0].toFixed(6) + "," + ln[0][1].toFixed(6) + "," + ln[ln.length-1][0].toFixed(6) + "," + ln.length;
      if (seen.has(key)) continue;
      seen.add(key);
      const m = ln[Math.floor(ln.length/2)];
      const k = Math.floor(m[0]*C_KX/C_CHUNK) + "," + Math.floor(m[1]*C_KY/C_CHUNK);
      let l = idx.get(k); if (!l) idx.set(k, l = []);
      l.push({ln, cls, kind, oneway:pr.oneway === 1, w:kind === "path" ? 2.2 : ST_W[cls]});
    }
  }
  S.idx = idx; S.ver++; S.featDirty = false; S.featAt = performance.now();
}
function streetMaterial(){
  const mat = new THREE.MeshLambertMaterial({vertexColors:true, polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-2});
  mat.userData.u = {uNight:{value:0}};
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, mat.userData.u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 suv;\nattribute float slen;\nvarying vec4 vS;\nvarying float vL;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = suv; vL = slen;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vS;\nvarying float vL;\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
// x: metres along, y: metres across (0 = centre), z: half width, w: 1 road 2 road one-way 3 pavement 4 path
if (vS.w > 0.5 && vS.w < 2.5){
  float ay = abs(vS.y), hw = vS.z;
  float edge = step(hw - 0.55, ay)*step(ay, hw - 0.4);                       // edge lines
  float centre = vS.w < 1.5 ? step(ay, 0.09)*step(0.5, fract(vS.x/6.0)) : 0.0; // dashed centre line
  float away = step(hw + 4.0, vS.x)*step(vS.x, vL - hw - 4.0);           // no markings inside junctions
  float m = max(edge*step(7.5, 2.0*hw), centre*step(5.5, 2.0*hw))*away;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.9), m*(0.85 - 0.4*uNight));
} else if (vS.w > 2.5 && vS.w < 3.5){
  // paving slabs and the kerb on the road side
  float slab = step(0.94, fract(vS.x/1.5));
  diffuseColor.rgb *= 1.0 - 0.06*slab;
}`);
  };
  mat.customProgramCacheKey = () => "city-street-1";
  return mat;
}
// heights along a line: on bridges, ramps and in trenches (from the page's bridges); 0 elsewhere
function streetHeights(ln, kind){
  const ready = typeof BRIDGES !== "undefined" && BRIDGES.O;
  if (!ready) return ln.map(p => [p[0], p[1], 0, 1]);
  const near = (lon, lat) => { const [x, y] = brXY(lon, lat);
    const cx = Math.floor(x/BR_G), cy = Math.floor(y/BR_G);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (BRIDGES.grid.has((cx + i) + "," + (cy + j))) return true;
    return false; };
  const out = [];
  for (let i = 0; i + 1 < ln.length; i++){
    const a = ln[i], b = ln[i+1];
    const dx = (b[0] - a[0])*C_KX, dy = (b[1] - a[1])*C_KY, d = Math.hypot(dx, dy);
    const brg = Math.atan2(dx, dy)*180/Math.PI;
    const n = near(a[0], a[1]) || near(b[0], b[1]) ? Math.max(1, Math.ceil(d/5)) : 1;
    for (let k = 0; k < n; k++){
      const lon = a[0] + (b[0] - a[0])*k/n, lat = a[1] + (b[1] - a[1])*k/n;
      out.push([lon, lat, n > 1 || near(lon, lat) ? bridgeZ(lon, lat, brg, kind) : 0, k === 0 ? 1 : 0]);   // 4th: a real corner
    }
    if (i + 2 === ln.length) out.push([b[0], b[1], near(b[0], b[1]) ? bridgeZ(b[0], b[1], brg, kind) : 0, 1]);
  }
  return out;
}
const ST_COL = {asphalt:[0.40,0.42,0.45], asphaltMajor:[0.36,0.38,0.41], walk:[0.76,0.75,0.72], path:[0.80,0.75,0.66]};
function buildChunkStreets(list, G){
  const P = [], C = [], S = [], E = [], lanes = [];
  let total = 0;
  const toLocal = ([lon, lat, z, corner]) => {
    const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
    return [(mc.x - G.x)/G.m, -(mc.y - G.y)/G.m, z || 0, corner ?? 1];
  };
  const ribbon = (pts, off0, off1, z, col, kindW, halfW, centreOff) => {
    // band between offsets off0..off1 (metres, left positive) along pts
    let u = 0;
    for (let i = 0; i + 1 < pts.length; i++){
      const a = pts[i], b = pts[i+1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.05) continue;
      const nx = -(b[1] - a[1])/L, ny = (b[0] - a[0])/L;
      const q = (p, o) => [p[0] + nx*o, p[1] + ny*o, p[2] + z];
      const v = [q(a, off0), q(b, off0), q(b, off1), q(a, off1)];
      const s = [[u, off0 - centreOff, halfW, kindW], [u + L, off0 - centreOff, halfW, kindW],
                 [u + L, off1 - centreOff, halfW, kindW], [u, off1 - centreOff, halfW, kindW]];
      for (const k of [0, 1, 2, 0, 2, 3]){ P.push(...v[k]); C.push(...col); S.push(...s[k]); E.push(total); }
      u += L;
    }
  };
  // a round patch at every bend and at both ends: no gaps at corners, junctions close up
  const joins = (pts, rad, z, col, kindW) => {
    const nseg = rad > 4 ? 12 : 8;
    for (let pi = 0; pi < pts.length; pi++){
      const p = pts[pi];
      if (!p[3]) continue;                       // only at real corners and ends, not at the height steps
      const pa = pts[Math.max(0, pi - 1)], pb = pts[Math.min(pts.length - 1, pi + 1)];
      if (Math.abs(p[2]) > 0.02 || Math.abs(pa[2]) > 0.02 || Math.abs(pb[2]) > 0.02) continue;   // on bridges/ramps: none
      // tilt the patch with the road's slope (on ramps), so it lies in the road surface
      const a = pts[Math.max(0, pi - 1)], b = pts[Math.min(pts.length - 1, pi + 1)];
      const ddx = b[0] - a[0], ddy = b[1] - a[1], dl = Math.hypot(ddx, ddy) || 1;
      const gx = (b[2] - a[2])/dl*ddx/dl, gy = (b[2] - a[2])/dl*ddy/dl;
      for (let k = 0; k < nseg; k++){
        const a0 = k/nseg*2*Math.PI, a1 = (k + 1)/nseg*2*Math.PI;
        const zz = p[2] + z, c0 = Math.cos(a0)*rad, s0 = Math.sin(a0)*rad, c1 = Math.cos(a1)*rad, s1 = Math.sin(a1)*rad;
        const v = [[p[0], p[1], zz], [p[0] + c0, p[1] + s0, zz + gx*c0 + gy*s0], [p[0] + c1, p[1] + s1, zz + gx*c1 + gy*s1]];
        for (const q of v){ P.push(...q); C.push(...col); S.push(0, 0, rad, kindW); E.push(0); }
      }
    }
  };
  for (const r of list){
    const pts = streetHeights(r.ln, r.kind === "path" ? "path" : "road").map(toLocal), hw = r.w/2;
    let len = 0; for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i+1][0] - pts[i][0], pts[i+1][1] - pts[i][1]);
    total = len;
    if (r.kind === "path"){ ribbon(pts, -hw, hw, 0.09, ST_COL.path, 4, hw, 0); joins(pts, hw, 0.09, ST_COL.path, 4); continue; }
    const major = ["motorway", "trunk", "primary", "secondary"].includes(r.cls);
    const col = major ? ST_COL.asphaltMajor : ST_COL.asphalt;
    ribbon(pts, -hw, hw, 0.13, col, r.oneway ? 2 : 1, hw, 0);
    joins(pts, hw, 0.13, col, 5);
    const sw = ST_WALK[r.cls];
    if (sw){                                   // pavement: one band under the road, wider on both sides
      ribbon(pts, -hw - sw, hw + sw, 0.1, ST_COL.walk, 3, hw + sw, 0);
      joins(pts, hw + sw, 0.1, ST_COL.walk, 3);
    }
    if (len > 25) lanes.push({pts, len, cls:r.cls, hw, oneway:r.oneway, walk:sw ? hw + sw/2 : 0});
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute("suv", new THREE.Float32BufferAttribute(S, 4));
  g.setAttribute("slen", new THREE.Float32BufferAttribute(E, 1));
  const nrm = new Float32Array(P.length); for (let i = 2; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  return {g, lanes};
}

/* ---------------- chunk management (shared by buildings and streets) ---------------- */
function cityChunks(D, opts){
  const {minZ, radius, budget, featFn, buildFn, layer} = opts;
  const z = map.getZoom();
  if (z < minZ || !vectorSrc || !map.getSource(vectorSrc)){ for (const ch of D.chunks.values()) ch.mesh.visible = false; return; }
  const t0 = performance.now();
  if (!D.idx || (D.featDirty && t0 - D.featAt > 900)) featFn();
  const cv = map.getCanvas(), Wd = cv.clientWidth, Ht = cv.clientHeight;
  const near = map.unproject([Wd/2, Ht*0.85]);
  const cm = maplibregl.MercatorCoordinate.fromLngLat(near, 0);
  if (!D.G || Math.hypot(cm.x - D.G.x, cm.y - D.G.y)/D.G.m > 6000){
    for (const ch of D.chunks.values()){ layer.scene.remove(ch.mesh); ch.mesh.geometry.dispose(); }
    D.chunks.clear(); D.G = {x:cm.x, y:cm.y, m:cm.meterInMercatorCoordinateUnits()};
  }
  const b = map.getBounds(), C = C_CHUNK;
  const nx = near.lng*C_KX, ny = near.lat*C_KY, R = radius;
  const x0 = Math.max(b.getWest()*C_KX - C, nx - R), x1 = Math.min(b.getEast()*C_KX + C, nx + R);
  const y0 = Math.max(b.getSouth()*C_KY - C, ny - R), y1 = Math.min(b.getNorth()*C_KY + C, ny + R);
  const want = [];
  for (let cx = Math.floor(x0/C); cx <= Math.floor(x1/C); cx++)
    for (let cy = Math.floor(y0/C); cy <= Math.floor(y1/C); cy++){
      const d = Math.hypot((cx + 0.5)*C - nx, (cy + 0.5)*C - ny);
      if (d <= R) want.push({k:cx + "," + cy, d});
    }
  want.sort((a, b) => a.d - b.d);
  const wanted = new Set(want.map(w => w.k));
  for (const w of want){
    let ch = D.chunks.get(w.k);
    const nearK = w.d < opts.nearD;
    if (ch && ch.ver === D.ver && ch.near === nearK){ ch.mesh.visible = true; ch.used = t0; continue; }
    if (performance.now() - t0 > budget){ if (ch) ch.mesh.visible = true; continue; }
    const list = D.idx.get(w.k) || [];
    const built = buildFn(list, D.G, nearK);
    if (ch){ layer.scene.remove(ch.mesh); ch.mesh.geometry.dispose(); }
    const mesh = new THREE.Mesh(built.g || built, opts.material);
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    layer.scene.add(mesh);
    ch = {mesh, ver:D.ver, near:nearK, used:t0, extra:built.lanes || null};
    D.chunks.set(w.k, ch);
    D.changed = true;
  }
  for (const [k, ch] of D.chunks){
    if (wanted.has(k)) continue;
    ch.mesh.visible = false;
    if (t0 - ch.used > 20000){ layer.scene.remove(ch.mesh); ch.mesh.geometry.dispose(); D.chunks.delete(k); D.changed = true; }
  }
  if (performance.now() - t0 < budget && want.some(w => { const ch = D.chunks.get(w.k); return !ch || ch.ver !== D.ver; })) map.triggerRepaint();
  else if (want.some(w => !D.chunks.get(w.k) || D.chunks.get(w.k).ver !== D.ver)) map.triggerRepaint();
}
function placeChunks(D, o, m0){
  if (!D.G) return;
  const k = D.G.m/m0;
  for (const ch of D.chunks.values())
    ch.mesh.matrix.makeScale(k, k, k).setPosition((D.G.x - o.x)/m0, -(D.G.y - o.y)/m0, 0);
}
function cityCamera(L, matrix, o, m0){
  L.camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix)
    .multiply(new THREE.Matrix4().makeTranslation(o.x, o.y, 0))
    .multiply(new THREE.Matrix4().makeScale(m0, -m0, m0));
}
function cityLights(L){
  L.amb = new THREE.AmbientLight(0xffffff, 0.85); L.scene.add(L.amb);
  L.sun = new THREE.DirectionalLight(0xffffff, 0.75); L.sun.position.set(-0.6, 1, 1.4); L.scene.add(L.sun);
  L.shadowMat = {opacity:0}; L.glowMat = {opacity:0};      // applyAtmosphereToScene sets these
}

/* ---------------- the buildings layer ---------------- */
const cityBuildingsLayer = {
  id:"city-3d", type:"custom", renderingMode:"3d",
  onAdd(m, gl){
    this.camera = new THREE.Camera(); this.scene = new THREE.Scene(); cityLights(this);
    this.mat = cityBuildingMaterial();
    this.renderer = new THREE.WebGLRenderer({canvas:m.getCanvas(), context:gl, antialias:true});
    this.renderer.autoClear = false;
  },
  render(gl, matrix){
    try { this.renderSafe(gl, matrix); } catch (e){ console.warn(this.id, e); }
  },
  renderSafe(gl, matrix){
    if (!state.opts.buildings3d) return;
    applyAtmosphereToScene(this);
    this.amb.intensity *= 0.86; this.sun.intensity *= 1.05;      // a little more contrast between the walls
    const u = this.mat.userData.u;
    u.uNight.value = atm.windows; u.uSnow.value = atm.snow ? 1 : 0;
    const tr = map.transform, cz = map.getCenter();
    u.uPxPerM.value = (tr.cameraToCenterDistance || 1000)*512*Math.pow(2, map.getZoom())/(40075016*Math.cos(cz.lat*Math.PI/180));
    const phone = phoneish();
    cityChunks(CITYLOOK.b, {minZ:14, radius: phone ? 1600 : 2600, nearD: phone ? 900 : 1500, budget: phone ? 5 : 8,
                        featFn:cityBuildingFeatures, buildFn:buildChunkBuildings, layer:this, material:this.mat});
    const o = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), 0), m0 = o.meterInMercatorCoordinateUnits();
    placeChunks(CITYLOOK.b, o, m0);
    cityCamera(this, matrix, o, m0);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
};

/* ---------------- the streets + traffic layer (under the tram lines and labels) ---------------- */
const CAR_COLS = ["#d8d8d8","#2f3338","#f2f2f2","#9aa3ad","#b3262e","#1f4e8c","#6f7d5a","#c9a227","#55606b","#e6e1d6"].map(hexRGB);
const PED_COLS = ["#3b5b8c","#8c3b3b","#3b7d5b","#d0a040","#5e4b8c","#c06a2b","#2f2f2f","#e0e0e0"].map(hexRGB);
function carGeometry(){
  const g = new THREE.BoxBufferGeometry(4.2, 1.8, 0.85); g.translate(0, 0, 0.7);
  const c = new THREE.BoxBufferGeometry(2.3, 1.62, 0.62); c.translate(-0.25, 0, 1.42);
  const merged = new THREE.BufferGeometry();
  const parts = [g, c].map(x => x.toNonIndexed());
  const pos = [], nor = [], col = [];
  parts.forEach((p, pi) => {
    pos.push(...p.attributes.position.array); nor.push(...p.attributes.normal.array);
    for (let i = 0; i < p.attributes.position.count; i++) col.push(...(pi === 1 ? [0.55, 0.62, 0.70] : [1, 1, 1]));
  });
  merged.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return merged;
}
function pedGeometry(){
  const g = new THREE.CylinderBufferGeometry(0.22, 0.26, 1.15, 6); g.rotateX(Math.PI/2); g.translate(0, 0, 0.62);
  const h = new THREE.SphereBufferGeometry(0.17, 6, 4); h.translate(0, 0, 1.38);
  const parts = [g, h].map(x => x.toNonIndexed()), pos = [], nor = [], col = [];
  parts.forEach((p, pi) => {
    pos.push(...p.attributes.position.array); nor.push(...p.attributes.normal.array);
    for (let i = 0; i < p.attributes.position.count; i++) col.push(...(pi === 1 ? [0.93, 0.80, 0.68] : [1, 1, 1]));
  });
  const m = new THREE.BufferGeometry();
  m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  m.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return m;
}
const LANE_SPEED = {motorway:22, trunk:16, primary:13, secondary:12, tertiary:10, minor:7, service:4, busway:8};
const LANE_DENS = {motorway:1/45, trunk:1/50, primary:1/55, secondary:1/70, tertiary:1/90, minor:1/170, service:1/400, busway:0};
function refreshTraffic(G){
  // cars and people for the street squares currently shown (deterministic per street)
  const T = CITYLOOK.traffic, cars = [], peds = [];
  const phone = phoneish(), capC = phone ? 220 : 520, capP = phone ? 160 : 380;
  const chunks = [...CITYLOOK.s.chunks.values()].filter(ch => ch.mesh.visible && ch.extra);
  for (const ch of chunks) for (const ln of ch.extra){
    const n = Math.floor(ln.len*(LANE_DENS[ln.cls] || 0));
    const seed = Math.round(ln.pts[0][0]*13 + ln.pts[0][1]*7);
    for (let i = 0; i < n && cars.length < capC; i++){
      const dir = ln.oneway ? 1 : (i % 2 ? -1 : 1);
      cars.push({ln, s:hash2(seed, i, 3)*ln.len, dir, v:(LANE_SPEED[ln.cls] || 8)*(0.8 + 0.4*hash2(seed, i, 5)),
                 lane:ln.oneway ? 0 : Math.min(1.8, ln.hw*0.45), col:CAR_COLS[Math.floor(hash2(seed, i, 7)*CAR_COLS.length)]});
    }
    if (ln.walk){
      const np = Math.floor(ln.len/60);
      for (let i = 0; i < np && peds.length < capP; i++)
        peds.push({ln, s:hash2(seed, i, 11)*ln.len, dir:hash2(seed, i, 13) < 0.5 ? 1 : -1, v:1.1 + 0.5*hash2(seed, i, 17),
                   off:(hash2(seed, i, 19) < 0.5 ? 1 : -1)*(ln.walk + (hash2(seed, i, 23) - 0.5)),
                   col:PED_COLS[Math.floor(hash2(seed, i, 29)*PED_COLS.length)]});
    }
  }
  T.cars = cars; T.peds = peds; T.G = G;
}
function lanePoint(ln, s, off){
  s = Math.max(0, Math.min(ln.len - 0.01, s));
  let acc = 0;
  for (let i = 0; i + 1 < ln.pts.length; i++){
    const a = ln.pts[i], b = ln.pts[i+1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + L >= s){
      const t = (s - acc)/L, dx = (b[0] - a[0])/L, dy = (b[1] - a[1])/L;
      return [a[0] + dx*L*t - dy*off, a[1] + dy*L*t + dx*off, Math.atan2(dy, dx), a[2] + (b[2] - a[2])*t];
    }
    acc += L;
  }
  const a = ln.pts[ln.pts.length-2], b = ln.pts[ln.pts.length-1];
  return [b[0], b[1], Math.atan2(b[1] - a[1], b[0] - a[0]), b[2]];
}
const cityStreetsLayer = {
  id:"streets-3d", type:"custom", renderingMode:"3d",
  onAdd(m, gl){
    this.camera = new THREE.Camera(); this.scene = new THREE.Scene(); cityLights(this);
    this.mat = streetMaterial();
    const carMat = new THREE.MeshLambertMaterial({vertexColors:true});
    this.cars = new THREE.InstancedMesh(carGeometry(), carMat, 600);
    this.cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cars.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(600*3), 3);
    this.cars.frustumCulled = false; this.cars.count = 0; this.cars.renderOrder = 5;
    this.peds = new THREE.InstancedMesh(pedGeometry(), new THREE.MeshLambertMaterial({vertexColors:true}), 400);
    this.peds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.peds.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400*3), 3);
    this.peds.frustumCulled = false; this.peds.count = 0; this.peds.renderOrder = 5;
    this.scene.add(this.cars); this.scene.add(this.peds);
    this.renderer = new THREE.WebGLRenderer({canvas:m.getCanvas(), context:gl, antialias:true});
    this.renderer.autoClear = false;
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.sc = new THREE.Vector3(1, 1, 1);
    this.ax = new THREE.Vector3(0, 0, 1);
  },
  render(gl, matrix){
    try { this.renderSafe(gl, matrix); } catch (e){ console.warn(this.id, e); }
  },
  renderSafe(gl, matrix){
    const z = map.getZoom();
    applyAtmosphereToScene(this);
    this.mat.userData.u.uNight.value = atm.night;
    const phone = phoneish();
    if (!CITYLOOK.s.brReady && typeof BRIDGES !== "undefined" && BRIDGES.O){ CITYLOOK.s.brReady = true; CITYLOOK.s.ver++; }
    cityChunks(CITYLOOK.s, {minZ:15, radius: phone ? 700 : 1100, nearD:1e9, budget: phone ? 4 : 6,
                        featFn:cityStreetFeatures, buildFn:(l, G) => buildChunkStreets(l, G), layer:this, material:this.mat});
    const o = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), 0), m0 = o.meterInMercatorCoordinateUnits();
    placeChunks(CITYLOOK.s, o, m0);
    // traffic
    const now = performance.now(), dt = this.last ? Math.min(0.1, (now - this.last)/1000) : 0; this.last = now;
    const T = CITYLOOK.traffic, G = CITYLOOK.s.G;
    const showT = z >= 15.5 && G;
    if (showT && (CITYLOOK.s.changed || T.G !== G)){ CITYLOOK.s.changed = false; refreshTraffic(G); }
    let nc = 0, np = 0;
    if (showT){
      const k = G.m/m0, gx = (G.x - o.x)/m0, gy = -(G.y - o.y)/m0, moving = state.playing ? 1 : 0;
      const lightsK = atm.night;
      for (const c of T.cars){
        c.s += c.dir*c.v*dt*moving;
        if (c.s > c.ln.len) c.s -= c.ln.len; else if (c.s < 0) c.s += c.ln.len;
        const [x, y, a, zz] = lanePoint(c.ln, c.s, -c.dir*c.lane);
        this.q.setFromAxisAngle(this.ax, a + (c.dir < 0 ? Math.PI : 0));
        this.v.set(gx + x*k, gy + y*k, (0.13 + zz)*k); this.sc.set(k, k, k);
        this.m4.compose(this.v, this.q, this.sc);
        this.cars.setMatrixAt(nc, this.m4);
        this.cars.instanceColor.setXYZ(nc, c.col[0]*(1 - 0.4*lightsK), c.col[1]*(1 - 0.4*lightsK), c.col[2]*(1 - 0.4*lightsK));
        nc++;
      }
      for (const p of T.peds){
        p.s += p.dir*p.v*dt*moving;
        if (p.s > p.ln.len) p.s -= p.ln.len; else if (p.s < 0) p.s += p.ln.len;
        const [x, y, a, zz] = lanePoint(p.ln, p.s, p.off);
        this.q.setFromAxisAngle(this.ax, a);
        this.v.set(gx + x*k, gy + y*k, (0.1 + zz)*k); this.sc.set(k, k, k);
        this.m4.compose(this.v, this.q, this.sc);
        this.peds.setMatrixAt(np, this.m4);
        this.peds.instanceColor.setXYZ(np, p.col[0], p.col[1], p.col[2]);
        np++;
      }
      if (state.playing) map.triggerRepaint();
    }
    this.cars.count = nc; this.peds.count = np;
    this.cars.instanceMatrix.needsUpdate = true; this.cars.instanceColor.needsUpdate = true;
    this.peds.instanceMatrix.needsUpdate = true; this.peds.instanceColor.needsUpdate = true;
    cityCamera(this, matrix, o, m0);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }
};

/* ---------------- adding the layers (called from addMapLayers) ---------------- */
function cityAddLayers(labelLayer, groundLayers){
  if (!CITYLOOK.on || vectorSrc !== "openmaptiles") return false;
  if (!map.getLayer("city-3d")) map.addLayer(cityBuildingsLayer, labelLayer);
  if (!map.getLayer("streets-3d")){
    const ids = map.getStyle().layers.map(l => l.id);
    const first = ids.find(id => groundLayers.includes(id)) || labelLayer;
    map.addLayer(cityStreetsLayer, first);
  }
  return true;
}
function cityKeepStreetsUnderLines(groundLayers){
  // bottom -> top: tints, streets, tram/S-Bahn/route lines and stops, labels, our buildings
  if (!map.getLayer("city-3d") || !map.getLayer("streets-3d")) return;
  const order = () => (map.style && map.style._order) ? map.style._order.slice() : map.getStyle().layers.map(l => l.id);
  for (const id of order()){
    const L = map.getLayer(id);
    if (L && L.type === "symbol") map.moveLayer(id, "city-3d");          // names are hidden by the buildings in front
  }
  const firstSym = order().find(id => map.getLayer(id)?.type === "symbol") || "city-3d";
  for (const id of groundLayers) if (id !== "city-boundary" && map.getLayer(id)) map.moveLayer(id, firstSym);
  const firstG = order().find(id => id !== "city-boundary" && groundLayers.includes(id)) || firstSym;
  map.moveLayer("streets-3d", firstG);
  for (const id of ["tint-warm", "tint-weather", "tint-night"]) if (map.getLayer(id)) map.moveLayer(id, "streets-3d");
}

/* ---------------- miniature look: blur at the top and bottom of a tilted view ---------------- */
(function(){
  const ts = document.createElement("div");
  ts.id = "tiltshift";
  ts.style.cssText = "position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .4s;" +
    "-webkit-backdrop-filter:blur(2.6px);backdrop-filter:blur(2.6px);" +
    "-webkit-mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.55) 14%,transparent 34%,transparent 70%,rgba(0,0,0,.6) 88%,#000 100%);" +
    "mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.55) 14%,transparent 34%,transparent 70%,rgba(0,0,0,.6) 88%,#000 100%)";
  const mapEl = document.getElementById("map");
  mapEl.parentNode.insertBefore(ts, mapEl.nextSibling);
  const canvasEl = () => map.getCanvas();
  const upd = () => {
    const on = CITYLOOK.on && map.getPitch() > 38 && map.getZoom() > 14.8;
    ts.style.opacity = on ? 1 : 0;
    canvasEl().style.filter = CITYLOOK.on ? "saturate(1.12) contrast(1.04)" : "";
  };
  map.on("move", upd); map.on("load", upd);
})();
