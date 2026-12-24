/* City look (V2 lab) - in the spirit of city-builder games:
   - buildings drawn by us: stucco facades with framed windows, shop fronts, cornices (lit at night);
     gabled and mansard roofs with dormers and chimneys, parapets and plant rooms on flat roofs
   - streets near the camera: asphalt with lane markings, pavements, tram and railway tracks
   - a little traffic: cars on the roads, people on the pavements
   - a light haze towards the horizon of a tilted view
   (water and stops: scene3d.js)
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
  house:  ["#f0e7d3","#ecd9b4","#e6c9a0","#f2ece0","#dfcdb4","#e9d2c0"].map(hexRGB),
  block:  ["#ecd9b0","#e3c08e","#d9a98a","#efe2c4","#c4d0c4","#e6c99a","#dcb9a0","#f0dcae","#cfa984","#e2d2ba","#c7b4a2","#efe8da","#b9c6cf"].map(hexRGB),
  modern: ["#eceae2","#dcdfe0","#efe6d6","#cfd6da","#e4dfd4"].map(hexRGB),
  tower:  ["#aebfcd","#c3d0da","#9db0c1","#bccad3"].map(hexRGB),
  works:  ["#d5d3cb","#c4c8c6","#dcd3c2","#cbbfae"].map(hexRGB),
  roofT:  ["#b3634a","#a65843","#985040","#bf7355","#8f5546","#a96a55","#b88064"].map(hexRGB),
  roofF:  ["#a9a69e","#9a9b98","#b5b0a5","#8f918f","#a3a79a"].map(hexRGB),
  office: ["#dfe2e2","#d2d6d8","#e8e1d3","#c5ccd0"].map(hexRGB),
  church: ["#d8c8a4","#cbb88f","#e0d3b6","#c2b08c","#b0634a"].map(hexRGB),
  historic:["#ead29a","#e0c486","#f0e0ba","#d8b98a","#e6cfa2"].map(hexRGB),
  station:["#dcc9a0","#d2bc90"].map(hexRGB),
  monument:["#8f8b83","#9a958b"].map(hexRGB),
  shed:   ["#cfc7b8","#bdb4a6","#dad2c3"].map(hexRGB),
  slate:  ["#565e69","#626a75","#5c6067"].map(hexRGB),
  copper: ["#6fa58f","#7cb09b","#669a86"].map(hexRGB),
  awning: ["#b8433a","#2f6b5a","#2d4f7c","#d69a2d","#6d3f56"].map(hexRGB),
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
      .replace("#include <common>", "#include <common>\nattribute vec4 wuv;\nattribute float seed;\nvarying vec4 vW;\nvarying float vSeed;\nvarying float vPx;\nuniform float uPxPerM;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = wuv; vSeed = seed;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvPx = uPxPerM/max(gl_Position.w, 1e-6);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec4 vW;
varying float vPx, vSeed;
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
  // old town houses: shop fronts at street level (about half of the buildings)
  float shop = (sid > 0.5 && sid < 1.5 && vSeed > 0.5 && vW.z > 9.0) ? 1.0 : 0.0;
  float inShop = shop*step(vW.y, 3.9);
  vec2 sf = vec2(fract(vW.x/4.2), vW.y);
  float shopWin = step(0.07, sf.x)*step(sf.x, 0.93)*step(0.45, sf.y)*step(sf.y, 3.0)*inShop;
  float fadeW = smoothstep(2.6, 7.0, min(fh, 6.0)*vPx);
  float fadeD = smoothstep(9.0, 22.0, min(fh, 6.0)*vPx);          // small details: only close up
  bool stucco = sid < 1.5 || (sid > 5.5 && sid < 6.5);
  // soft shading towards the ground, a darker plinth, a lighter cornice under the eaves
  diffuseColor.rgb *= 0.80 + 0.20*smoothstep(0.0, 9.0, vW.y);
  if (stucco){
    diffuseColor.rgb *= 1.0 - 0.22*step(vW.y, 0.8);
    float cor = step(vW.z - 0.55, vW.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*1.12, cor);
    diffuseColor.rgb *= 1.0 - 0.20*step(vW.z - 0.75, vW.y)*(1.0 - cor);
    diffuseColor.rgb *= 1.0 - 0.12*fadeD*step(f.y, 0.05)*step(0.5, c.y);     // a line at every floor
  }
  if ((sid > 6.5 && sid < 7.5) || sid > 9.5){   // stone blocks (monument; station above the arcade)
    float row = floor(vW.y/0.9);
    float jy = step(0.92, fract(vW.y/0.9)), jx = step(0.95, fract(vW.x/1.8 + 0.5*mod(row, 2.0)));
    diffuseColor.rgb *= 1.0 - 0.12*max(jx, jy);
  }
  if (sid > 2.5 && sid < 3.5) diffuseColor.rgb *= 1.0 - 0.09*step(0.95, fract(vW.x/6.0));   // panel seams
  // window frames and sills
  if (stucco){
    float fx = 0.05, fy = 0.045;
    float frame = step(wx - fx, f.x)*step(f.x, 1.0 - wx + fx)*step(y0 - fy, f.y)*step(f.y, y1 + fy)*step(0.5, c.y)*step(vW.y + 0.9, vW.z);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.91, 0.86), frame*0.75*fadeD*(1.0 - inShop));
  }
  float rnd = h1(id + vec2(vSeed*37.0, sid*3.7));
  vec3 glass = sid > 4.5 && sid < 5.5 ? vec3(0.22, 0.26, 0.34)
             : mix(vec3(0.19, 0.25, 0.32), vec3(0.50, 0.63, 0.74), 0.22*f.y + 0.38*rnd);     // some panes mirror the sky
  if (sid > 3.5 && sid < 4.5) glass = mix(vec3(0.24, 0.36, 0.48), vec3(0.58, 0.72, 0.83), 0.55*f.y + 0.35*rnd);
  if (stucco){                                    // glazing bars
    float bar = max(step(abs(f.x - 0.5), 0.018), step(abs(f.y - (y0 + (y1 - y0)*0.68)), 0.014));
    glass = mix(glass, vec3(0.90, 0.89, 0.86), bar*fadeD);
  }
  win *= 1.0 - inShop;
  diffuseColor.rgb = mix(diffuseColor.rgb, glass, win*0.92*fadeW);
  if (inShop > 0.5){
    vec3 aw = vSeed < 0.6 ? vec3(0.62, 0.20, 0.17) : vSeed < 0.7 ? vec3(0.16, 0.38, 0.32) : vSeed < 0.8 ? vec3(0.16, 0.28, 0.45) : vSeed < 0.9 ? vec3(0.78, 0.55, 0.16) : vec3(0.30, 0.30, 0.33);
    vec3 sg = mix(vec3(0.16, 0.20, 0.25), vec3(0.42, 0.50, 0.56), 0.3*h1(vec2(floor(vW.x/4.2), vSeed*91.0)) + 0.15*sf.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, sg, shopWin*fadeW);
    diffuseColor.rgb = mix(diffuseColor.rgb, aw, step(3.05, vW.y)*step(vW.y, 3.7)*0.9*fadeW);
  }
  float on = step(rnd, litP);
  float fadeL = smoothstep(1.8, 4.5, min(fh, 6.0)*vPx);
  diffuseColor.rgb = mix(mix(diffuseColor.rgb, glass, 0.20*has), diffuseColor.rgb, fadeW);
  lit = mix(0.16*has*step(vW.y + 0.9, vW.z)*litP*2.0, win*on*(0.7 + 0.3*h1(id.yx + vSeed)), fadeL);
  lit = max(lit, shopWin*0.85*fadeL);
} else if (kind > 2.5){
  // tiled roof: rows of tiles
  float fadeT = smoothstep(5.0, 16.0, vPx);
  float row = fract(vW.y*2.6);
  diffuseColor.rgb *= 1.0 - 0.20*fadeT*(1.0 - smoothstep(0.0, 0.3, row));
  diffuseColor.rgb *= 0.95 + 0.10*h1(vec2(floor(vW.y*2.6), floor(vW.x*1.4)))*fadeT;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.97, 0.99), uSnow*0.9);
} else if (kind > 1.5){
  diffuseColor.rgb *= 0.97 + 0.05*h1(floor(vW.xy*0.22));       // roofing felt in sheets
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.96, 0.98), uSnow*0.9);
}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
totalEmissiveRadiance += lit*uNight*vec3(1.0, 0.78, 0.45)*0.95;`);
  };
  mat.customProgramCacheKey = () => "city-bldg-2";
  return mat;
}

/* ---------------- geometry helpers ---------------- */
function ringArea(r){ let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0])*(r[j][1] + r[i][1]); return a/2; }
function segX(a, b, c, d){
  const cr = (o, p, q) => (p[0]-o[0])*(q[1]-o[1]) - (p[1]-o[1])*(q[0]-o[0]);
  return (cr(c, d, a) > 0) !== (cr(c, d, b) > 0) && (cr(a, b, c) > 0) !== (cr(a, b, d) > 0);
}
function insetRing(r, d, maxShare = 0.9){                              // r counter-clockwise, without closing point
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
  if (ringArea(out) <= 0 || ringArea(out) > maxShare*ringArea(r)) return null;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++){
    if (i === 0 && j === n - 1) continue;
    if (segX(out[i], out[(i+1)%n], out[j], out[(j+1)%n])) return null;
  }
  return out;
}

// drop points that do not change the outline (short edges, points on a straight wall)
function cleanRing(r){
  let o = r.filter((p, i) => { const q = r[(i + 1) % r.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.35; });
  for (let i = 0; i < o.length && o.length > 3; ){
    const a = o[(i - 1 + o.length) % o.length], b = o[i], c = o[(i + 1) % o.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs((c[0] - a[0])*(b[1] - a[1]) - (c[1] - a[1])*(b[0] - a[0]))/L < 0.3) o.splice(i, 1); else i++;
  }
  return o.length >= 3 ? o : r;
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
const LU_TYPE = {industrial:"works", railway:"works", garages:"shed", commercial:"trade", retail:"trade", military:"works"};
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
  const P = [], C = [], W = [], S = [];
  let seed = 0;
  const tri = (a, b, c, col, w0, w1, w2) => {
    P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) C.push(col[0], col[1], col[2]);
    W.push(w0[0], w0[1], w0[2], w0[3], w1[0], w1[1], w1[2], w1[3], w2[0], w2[1], w2[2], w2[3]); S.push(seed, seed, seed);
  };
  const quad = (a, b, c, d, col, w0, w1, w2, w3) => { tri(a, b, c, col, w0, w1, w2); tri(a, c, d, col, w0, w2, w3); };
  const toLocal = ([lon, lat]) => {
    const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
    return [(mc.x - G.x)/G.m, -(mc.y - G.y)/G.m];
  };
  const V2 = p => new THREE.Vector2(p[0], p[1]);
  const FLAT = [0, 9, 0, 2];                                       // plain surface: no windows, no tiles
  // a flat cap over rings (outer + holes)
  const cap = (outer, holes, z, col, kind = 2) => {
    const all = outer.concat(...holes);
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(outer.map(V2), holes.map(h => h.map(V2)))){
      const q = [all[i], all[j], all[k]];
      tri([q[0][0], q[0][1], z], [q[1][0], q[1][1], z], [q[2][0], q[2][1], z], col, ...q.map(p => [p[0], p[1], 0, kind]));
    }
  };
  // a box standing on z0, turned to the direction (ux, uy); sides and top
  const box = (x, y, ux, uy, lx, ly, z0, z1, side, top) => {
    const c = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i, j]) => [x + ux*lx/2*i - uy*ly/2*j, y + uy*lx/2*i + ux*ly/2*j]);
    for (let i = 0; i < 4; i++){ const a = c[i], b = c[(i+1)%4];
      quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], side, FLAT, FLAT, FLAT, FLAT); }
    quad([...c[0], z1], [...c[1], z1], [...c[2], z1], [...c[3], z1], top, FLAT, FLAT, FLAT, FLAT);
  };
  // sloped faces from ring A (height za) in to ring B (height zb)
  const slope = (A, B, za, zb, col) => {
    let u = 0;
    for (let i = 0; i < A.length; i++){
      const a = A[i], c = A[(i+1)%A.length], ta = B[B.length === 1 ? 0 : i], tc = B[B.length === 1 ? 0 : (i+1)%B.length];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]), sl = Math.hypot(zb - za, ta[0] - a[0], ta[1] - a[1]);
      const w = (x, y) => [x, y, 0, 3];
      tri([a[0], a[1], za], [c[0], c[1], za], [tc[0], tc[1], zb], col, w(u, 0), w(u + L, 0), w(u + L, sl));
      if (B.length > 1) tri([a[0], a[1], za], [tc[0], tc[1], zb], [ta[0], ta[1], zb], col, w(u, 0), w(u + L, sl), w(u, sl));
      u += L;
    }
  };
  for (const b of list){
    const rings = b.poly.map(r => { const o = r.map(toLocal); if (o.length > 1){ const a = o[0], z = o[o.length-1]; if (a[0] === z[0] && a[1] === z[1]) o.pop(); } return o; });
    if (rings[0].length < 3) continue;
    // outer counter-clockwise, holes clockwise
    if (ringArea(rings[0]) < 0) rings[0].reverse();
    for (let i = 1; i < rings.length; i++) if (ringArea(rings[i]) > 0) rings[i].reverse();
    rings[0] = cleanRing(rings[0]);
    const outer = rings[0], area = ringArea(outer), n = outer.length;
    if (area < 6) continue;
    let per = 0; for (let i = 0; i < n; i++) per += Math.hypot(outer[(i+1)%n][0] - outer[i][0], outer[(i+1)%n][1] - outer[i][1]);
    // chance values from the place on earth: the same in every tile load
    const hx = Math.round(b.poly[0][0][0]*1e5), hy = Math.round(b.poly[0][0][1]*1e5);
    const r1 = hash2(hx, hy, 17), r2 = hash2(hx, hy, 29), r3 = hash2(hx, hy, 41);
    seed = hash2(hx, hy, 53);
    const h = Math.max(b.h, b.mh + 2.5), mh = b.mh;
    // what kind of building (OpenMapTiles has no building type: guess from size and height)
    let type = b.cls;
    if (type === "trade") type = h > 30 || (area > 1800 && r2 < 0.45) ? "office" : null;
    if (type === "office" && h > 34) type = "tower";
    if (type === "works" && area < 60) type = "shed";
    if (!type){
      if (area < 45 || h < 4.5) type = "shed";
      else if (h > 34) type = "tower";
      else if (area > 2500 && h <= 13) type = "works";
      else if (area < 260 && h <= 13) type = "house";
      else if (h >= 15 && area > 900 && r2 < 0.35) type = "modern";
      else type = "block";
    }
    const style = TYPE_STYLE[type] ?? 1;
    const palette = PAL[type === "tower_spire" ? "church" : type] || PAL.block;
    const wall = b.lm ? b.lm.wall : b.colour && /^#[0-9a-f]{6}$/i.test(b.colour) ? hexRGB(b.colour) : cpick(palette, r1);
    const steep = type === "church" || type === "historic" || type === "tower_spire";
    const width = 2*area/per;                                      // about half the depth of a long building
    // ---- which roof
    const single = rings.length === 1 && mh === 0;
    let roof = "flat", rh = 0, top = null, top2 = null, ridge = null;
    const pitched = single && (type === "house" || steep || (type === "block" && h <= 26 && area < 2600 && r2 > 0.18) || (type === "shed" && area > 25 && r2 > 0.6));
    if (type === "tower_spire" && single) roof = "spire";
    else if (pitched && n === 4){
      const e = k => Math.hypot(outer[(k+1)%4][0] - outer[k][0], outer[(k+1)%4][1] - outer[k][1]);
      const L0 = (e(0) + e(2))/2, L1 = (e(1) + e(3))/2, k = L0 >= L1 ? 0 : 1, depth = Math.min(L0, L1);
      if (depth < 24){ ridge = {k, depth, len:Math.max(L0, L1)}; roof = "gable"; rh = Math.min(depth*(steep ? 0.7 : 0.42), h*(steep ? 0.5 : 0.42), steep ? 14 : 7); }
    } else if (pitched && n <= 40){
      for (const d of steep ? [clamp(width*0.8, 2, 8), 3, 1.6] : [clamp(width*0.42, 1.6, 3), 1.6, 1]){
        top = insetRing(outer, d, 0.97);
        if (top){ roof = "mansard"; rh = Math.min(d*(steep ? 1.4 : 1.35), h*0.4); break; }
      }
      if (top && !steep) top2 = insetRing(top, clamp(width*0.45, 1, 3.5), 0.97);
    }
    const slate = steep ? type === "church" || r2 < 0.5 : r3 < 0.28;
    const roofCol = b.lm?.roof || (roof === "flat" ? (type === "station" ? cpick(PAL.copper, r2) : type === "monument" ? wall : cpick(PAL.roofF, r2))
                                                   : cpick(slate ? PAL.slate : PAL.roofT, hash2(hx, hy, 61)));
    if (roof === "spire") rh = clamp(h*0.42, 6, 45);
    if (b.lm?.dome) rh = Math.min(rh, Math.sqrt(area)*0.9);
    if (!near && roof !== "spire") rh = 0;                         // far away: flat, in the colour of its roof
    const eave = h - rh;
    // ---- walls (every ring); x = metres along the wall, y = metres above ground, z = eave height
    for (const r of rings){
      let u = 0;
      for (let i = 0; i < r.length; i++){
        const a = r[i], c = r[(i + 1) % r.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.05) continue;
        // whole windows only: the pattern starts at the corner of each wall and is centred on it
        const w = (uu, z) => [uu, z, eave, 1 + style*0.04];
        quad([a[0], a[1], mh], [c[0], c[1], mh], [c[0], c[1], eave], [a[0], a[1], eave], wall, w(u, mh), w(u + L, mh), w(u + L, eave), w(u, eave));
        u += L;
      }
    }
    if (roof === "spire"){
      let cx = 0, cy = 0; for (const q of outer){ cx += q[0]; cy += q[1]; } cx /= n; cy /= n;
      const col = b.lm?.spire || cpick(r2 < 0.6 ? PAL.copper : PAL.slate, r1);
      if (b.lm?.dome){
        // a dome (or onion dome): rings that shrink towards the top
        const steps = 7, onion = b.lm.dome === "onion";
        const prof = k => { const a = k/steps*Math.PI/2;
          return onion ? [Math.min(1.25, Math.sin(Math.PI*k/steps*0.95 + 0.25)*1.3)*(1 - k/steps)**0.6, k/steps] : [Math.cos(a), Math.sin(a)]; };
        const at = ([s]) => outer.map(q => [cx + (q[0] - cx)*s, cy + (q[1] - cy)*s]);
        for (let k = 0; k < steps; k++) slope(at(prof(k)), at(prof(k + 1)), eave + rh*prof(k)[1], eave + rh*prof(k + 1)[1], col);
      } else slope(outer, [[cx, cy]], eave, h, col);
      continue;
    }
    if (!near){ cap(outer, rings.slice(1), h, roofCol); continue; }
    const brick = [0.60, 0.36, 0.28], trim = wall.map(v => Math.min(1, v*1.08));
    if (roof === "gable"){
      // ridge along the long side; the roof stands out a little over the walls
      const q = [0, 1, 2, 3].map(i => outer[(i + ridge.k) % 4]);            // q0-q1 and q2-q3: the long walls
      const mid = (a, b, t = 0.5) => [a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t];
      const hip = type === "house" ? r3 < 0.3 : r3 < 0.15 && !steep;
      let R0 = mid(q[3], q[0]), R1 = mid(q[1], q[2]);
      const over = Math.min(0.45, ridge.depth*0.06), dl = Math.hypot(R1[0] - R0[0], R1[1] - R0[1]) || 1;
      const ex = (R1[0] - R0[0])/dl, ey = (R1[1] - R0[1])/dl, drop = rh*over/(ridge.depth/2);
      if (hip){ const t = Math.min(0.35, ridge.depth*0.42/dl); [R0, R1] = [mid(R0, R1, t), mid(R0, R1, 1 - t)]; }
      else {
        for (const [a, c, R] of [[q[3], q[0], R0], [q[1], q[2], R1]])       // gable walls
          tri([a[0], a[1], eave], [c[0], c[1], eave], [R[0], R[1], h], wall, [0, 0, 0, 1.12], [0, 0, 0, 1.12], [0, 9, 0, 1.12]);
        R0 = [R0[0] - ex*over, R0[1] - ey*over]; R1 = [R1[0] + ex*over, R1[1] + ey*over];
      }
      const out = (p, sx, sy) => [p[0] + ex*sx*over - ey*sy*over, p[1] + ey*sx*over + ex*sy*over, eave - drop];
      const E = [out(q[0], -1, -1), out(q[1], 1, -1), out(q[2], 1, 1), out(q[3], -1, 1)];
      const sl = Math.hypot(ridge.depth/2, rh), w = (x, y) => [x, y, 0, 3], A = [...R0, h], B = [...R1, h];
      quad(E[0], E[1], B, A, roofCol, w(0, 0), w(dl, 0), w(dl, sl), w(0, sl));
      quad(E[2], E[3], A, B, roofCol, w(0, 0), w(dl, 0), w(dl, sl), w(0, sl));
      if (hip){ tri(E[1], E[2], B, roofCol, w(0, 0), w(ridge.depth, 0), w(ridge.depth/2, sl)); tri(E[3], E[0], A, roofCol, w(0, 0), w(ridge.depth, 0), w(ridge.depth/2, sl)); }
      if (type !== "church" && type !== "shed")
        for (let k = 0, m = Math.min(3, 1 + Math.floor(dl/16)); k < m; k++){
          const c = mid(R0, R1, (k + 0.3 + 0.4*r1)/m); box(c[0] - ey*0.9, c[1] + ex*0.9, ex, ey, 1.0, 0.6, h - 1.2, h + 1.0, brick, [0.35, 0.33, 0.32]);
        }
      // dormer windows on long, tall roofs
      if (type === "block" && rh > 2.6) dormers([[E[0], E[1]], [E[2], E[3]]], ridge.depth/2, rh);
    } else if (roof === "mansard"){
      slope(outer, top, eave, top2 ? eave + rh*0.86 : h, roofCol);
      if (top2){ slope(top, top2, eave + rh*0.86, h, roofCol.map(v => v*0.95)); }
      cap(top2 || top, [], h, top2 ? cpick(PAL.roofF, r1) : roofCol.map(v => v*0.95), 2);
      const d = Math.hypot(top[0][0] - outer[0][0], top[0][1] - outer[0][1]);
      if (type !== "church") dormers(outer.map((a, i) => [a, outer[(i+1)%n]]), Math.min(d, 3), rh*0.86);
      for (let k = 0; k < Math.min(4, 1 + Math.floor(per/50)); k++){
        const i = Math.floor(hash2(hx, hy, 70 + k)*n), t = top2 || top, a = t[i], c = t[(i+1)%n], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L > 3 && type !== "church") box((a[0] + c[0])/2, (a[1] + c[1])/2, (c[0] - a[0])/L, (c[1] - a[1])/L, 1.3, 0.7, h - 0.8, h + 1.2, brick, [0.35, 0.33, 0.32]);
      }
    } else {
      // flat roof: a raised edge around it, plant rooms and vents on big ones
      const holes = rings.slice(1), rim = area > 60 && type !== "shed" && n <= 60 ? insetRing(outer, 0.4, 0.999) : null;
      if (rim && !holes.length){
        const zr = h - 0.7;
        for (let i = 0; i < n; i++){
          const j = (i + 1) % n, a = outer[i], c = outer[j], ta = rim[i], tc = rim[j];
          quad([...a, h], [...c, h], [...tc, h], [...ta, h], trim, FLAT, FLAT, FLAT, FLAT);
          quad([...tc, zr], [...ta, zr], [...ta, h], [...tc, h], wall.map(v => v*0.85), FLAT, FLAT, FLAT, FLAT);
        }
        cap(rim, [], zr, roofCol);
      } else cap(outer, holes, h, roofCol);
      if (area > 260 && !steep && type !== "monument"){
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, li = 0, ll = 0;
        for (let i = 0; i < n; i++){ const p = outer[i], q = outer[(i+1)%n], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); if (L > ll){ ll = L; li = i; } }
        const p = outer[li], q = outer[(li+1)%n], ux = (q[0] - p[0])/ll, uy = (q[1] - p[1])/ll;
        const want = Math.min(7, 1 + Math.floor(area/420)), inner = insetRing(outer, 2.4, 0.99) || [];
        for (let k = 0, m = 0; k < want*3 && m < want && inner.length; k++){
          const x = x0 + (x1 - x0)*hash2(hx, hy, 90 + 2*k), y = y0 + (y1 - y0)*hash2(hx, hy, 91 + 2*k);
          if (!pointInRing(x, y, inner) || holes.some(r => pointInRing(x, y, r) || r.some(v => Math.hypot(v[0] - x, v[1] - y) < 4))) continue;
          if (m === 0) box(x, y, ux, uy, 4.6, 3.4, h - 0.7, h + 2.3, [0.80, 0.79, 0.76], [0.66, 0.66, 0.64]);
          else box(x, y, ux, uy, 2.2, 1.5, h - 0.7, h + 0.7, [0.74, 0.76, 0.78], [0.58, 0.61, 0.64]);
          m++;
        }
      }
    }
    // small windows standing in the roof slope along the given eaves; run = depth of the slope, rise = its height
    function dormers(edges, run, rise){
      if (rise < 1.9 || area < 90) return;
      const cheek = roofCol.map(v => v*0.85), pane = [0.24, 0.30, 0.37], dw = 1.35, dh = Math.min(1.5, rise*0.62);
      for (const [a, c] of edges){
        const L = Math.hypot(c[0] - a[0], c[1] - a[1]), m = Math.floor((L - 3)/4.2);
        if (m < 1 || m > 24) continue;
        const ux = (c[0] - a[0])/L, uy = (c[1] - a[1])/L, nx = -uy, ny = ux;     // inwards (ring is counter-clockwise)
        for (let k = 0; k < m; k++){
          const s = L*(k + 0.5)/m, in0 = run*0.16, z0 = eave + rise*0.16, z1 = z0 + dh, in1 = Math.min(run, run*(z1 - eave)/rise);
          const pt = (du, di, z) => [a[0] + ux*(s + du) + nx*di, a[1] + uy*(s + du) + ny*di, z], hwid = dw/2;
          const f0 = pt(-hwid, in0, z0), f1 = pt(hwid, in0, z0), f2 = pt(hwid, in0, z1), f3 = pt(-hwid, in0, z1), t0 = pt(-hwid, in1, z1), t1 = pt(hwid, in1, z1);
          quad(f0, f1, f2, f3, trim, FLAT, FLAT, FLAT, FLAT);
          const g = 0.2, e = in0 - 0.03;
          quad(pt(-hwid + g, e, z0 + 0.2), pt(hwid - g, e, z0 + 0.2), pt(hwid - g, e, z1 - 0.2), pt(-hwid + g, e, z1 - 0.2), pane, FLAT, FLAT, FLAT, FLAT);
          tri(f1, t1, f2, cheek, FLAT, FLAT, FLAT); tri(f0, f3, t0, cheek, FLAT, FLAT, FLAT);
          quad(f3, f2, t1, t0, cheek, FLAT, FLAT, FLAT, FLAT);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute("wuv", new THREE.Float32BufferAttribute(W, 4));
  g.setAttribute("seed", new THREE.Float32BufferAttribute(S, 1));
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
  // tram and railway tracks, from the page's own track data, in pieces that fit the squares
  if (typeof TRACKS !== "undefined" && TRACKS) for (const f of TRACKS.features){
    if (f.properties?.tunnel) continue;
    const kind = f.properties?.kind === "rail" ? "rail" : "tram";
    const lines = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const c of lines) for (let i = 0; i + 1 < c.length; ){
      const ln = [c[i]]; let len = 0;
      while (i + 1 < c.length && len < 120){ len += Math.hypot((c[i+1][0] - c[i][0])*C_KX, (c[i+1][1] - c[i][1])*C_KY); ln.push(c[++i]); }
      const m = ln[ln.length >> 1], k = Math.floor(m[0]*C_KX/C_CHUNK) + "," + Math.floor(m[1]*C_KY/C_CHUNK);
      let l = idx.get(k); if (!l) idx.set(k, l = []);
      l.push({ln, kind, cls:kind, w:kind === "rail" ? 3.0 : 2.5});
    }
  }
  S.tracks = typeof TRACKS !== "undefined" && !!TRACKS;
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
  diffuseColor.rgb *= 1.0 - 0.07*slab;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.69, 0.67), step(vS.z - 0.16, abs(vS.y)));
} else if (vS.w > 5.5){
  // tracks: 6 tram (rails in a paved bed), 7 railway (ballast and sleepers)
  float ay = abs(vS.y), rail = step(abs(ay - 0.72), 0.055);
  if (vS.w > 6.5){
    float sl = step(fract(vS.x/0.65), 0.38)*step(ay, 1.25);
    diffuseColor.rgb = mix(diffuseColor.rgb*(0.92 + 0.16*fract(sin(dot(floor(vS.xy*5.0), vec2(12.99, 78.23)))*43758.5)), vec3(0.42, 0.37, 0.32), sl);
  } else {
    diffuseColor.rgb *= 1.0 - 0.10*step(0.96, fract(vS.x/2.0));
    diffuseColor.rgb *= 1.0 - 0.45*step(abs(ay - 0.64), 0.035);              // the groove
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.77, 0.82), rail);
}`);
  };
  mat.customProgramCacheKey = () => "city-street-2";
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
const ST_COL = {asphalt:[0.47,0.49,0.52], asphaltMajor:[0.42,0.44,0.48], walk:[0.86,0.84,0.79], path:[0.90,0.84,0.72],
                tram:[0.60,0.59,0.57], rail:[0.55,0.51,0.47]};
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
    const pts = streetHeights(r.ln, r.kind).map(toLocal), hw = r.w/2;
    let len = 0; for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i+1][0] - pts[i][0], pts[i+1][1] - pts[i][1]);
    total = len;
    if (r.kind === "tram" || r.kind === "rail"){
      ribbon(pts, -hw, hw, 0.15, ST_COL[r.kind], r.kind === "rail" ? 7 : 6, hw, 0);
      continue;
    }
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

// balanced light for our own models: cool sky light from above, warm sun, no blown-out white walls
function cityGrade(L){
  // at dusk the bright sky still lights everything softly; at night the city glows a little by itself
  const dusk = atm.golden*(1 - (atm.wet || 0)), night = atm.night;
  L.amb.intensity *= 0.66*(1 + 0.70*dusk + 0.45*night); L.sun.intensity *= 0.80*(1 + 0.35*dusk);
  // light comes from higher up than the low winter sun: roofs, streets and squares stay bright
  const p = L.sun.position, xy = Math.hypot(p.x, p.y) || 1;
  if (p.z/xy < 1.1) p.z = xy*(1.1 - 0.35*atm.golden);
  L.amb.color.multiply(cityGrade.sky || (cityGrade.sky = new THREE.Color(0.95, 0.98, 1.06)));
  L.amb.color.r *= 1 + 0.10*dusk; L.amb.color.b *= 1 - 0.14*dusk;
  L.sun.color.multiply(cityGrade.warm || (cityGrade.warm = new THREE.Color(1.05, 0.99, 0.88)));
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
    cityGrade(this);
    const u = this.mat.userData.u;
    u.uNight.value = atm.windows; u.uSnow.value = atm.snow ? 1 : 0;
    const tr = map.transform, cz = map.getCenter();
    u.uPxPerM.value = (tr.cameraToCenterDistance || 1000)*512*Math.pow(2, map.getZoom())/(40075016*Math.cos(cz.lat*Math.PI/180));
    const phone = phoneish();
    cityChunks(CITYLOOK.b, {minZ:14, radius: phone ? 1600 : 2600, nearD: phone ? 700 : 1300, budget: phone ? 5 : 8,
                        featFn:cityBuildingFeatures, buildFn:buildChunkBuildings, layer:this, material:this.mat});
    const o = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), 0), m0 = o.meterInMercatorCoordinateUnits();
    placeChunks(CITYLOOK.b, o, m0);
    if (typeof placeStops3D === "function") placeStops3D(this, o, m0);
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
    applyAtmosphereToScene(this); cityGrade(this);
    this.mat.userData.u.uNight.value = atm.night;
    const phone = phoneish();
    if (!CITYLOOK.s.tracks && typeof TRACKS !== "undefined" && TRACKS) CITYLOOK.s.featDirty = true;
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

/* ---------------- haze towards the horizon of a tilted view ---------------- */
(function(){
  const hz = document.createElement("div");
  hz.id = "haze";
  const mapEl = document.getElementById("map");
  mapEl.parentNode.insertBefore(hz, mapEl.nextSibling);
  const upd = () => {
    const p = clamp((map.getPitch() - 35)/35, 0, 1), z = clamp((map.getZoom() - 13.5)/1.5, 0, 1);
    hz.style.opacity = CITYLOOK.on ? (p*z).toFixed(2) : 0;
  };
  map.on("move", upd); map.on("load", upd);
})();
