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
};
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
float style = fract(vW.w + 0.001)/0.4;
float lit = 0.0;
if (kind > 0.5 && kind < 1.5){
  // floors and window columns from metres along the wall (x) and above the ground (y)
  float fh = style < 0.25 ? 2.9 : (style < 0.5 ? 3.3 : (style < 0.75 ? 3.0 : 4.6));
  float cw = style < 0.25 ? 3.2 : (style < 0.5 ? 2.7 : (style < 0.75 ? 2.4 : 6.0));
  vec2 c = vec2(vW.x/cw, (vW.y - 0.6)/fh);
  vec2 f = fract(c), id = floor(c);
  float ww = style < 0.75 ? 0.30 : 0.18;
  float win = step(ww, f.x)*step(f.x, 1.0 - ww)*step(0.28, f.y)*step(f.y, 0.80)*step(0.5, c.y)*step(vW.y + 0.9, vW.z);
  float hgt = vW.z;
  // shade near the ground a little (as if light bounced less there)
  diffuseColor.rgb *= 0.86 + 0.14*smoothstep(0.0, 6.0, vW.y);
  vec3 glass = mix(vec3(0.30, 0.37, 0.45), vec3(0.55, 0.66, 0.76), 0.35*f.y);
  float fadeW = smoothstep(3.2, 7.0, fh*vPx);
  diffuseColor.rgb = mix(diffuseColor.rgb, glass, win*0.85*fadeW);
  // a window ledge
  diffuseColor.rgb *= 1.0 - 0.10*step(0.80, f.y)*step(f.y, 0.86)*step(ww, f.x)*step(f.x, 1.0 - ww)*step(0.5, c.y);
  float on = step(h1(id + vec2(vW.z*0.37, style*91.0)), 0.42);
  // far away (a floor only a few pixels high): calm facade instead of flickering dots
  float fade = fadeW, fadeL = smoothstep(1.8, 4.5, fh*vPx);     // lit windows stay visible smaller
  diffuseColor.rgb = mix(mix(diffuseColor.rgb, glass, 0.16), diffuseColor.rgb, fade);
  lit = mix(0.16*step(vW.y + 0.9, vW.z), win*on, fadeL);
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
function cityBuildingFeatures(){
  const B = CITYLOOK.b, idx = new Map(), seen = new Set();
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
      l.push({poly, h:+(pr.render_height ?? 8) || 8, mh:+(pr.render_min_height ?? 0) || 0, colour:pr.colour, key});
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
    let type, style;
    if (h > 34){ type = "tower"; style = 0.6; }
    else if (area > 2500 && h <= 13){ type = "works"; style = 0.85; }
    else if (area < 260 && h <= 13){ type = "house"; style = 0.1; }
    else if (h >= 15 && area > 900 && r2 < 0.5){ type = "modern"; style = 0.6; }
    else { type = "block"; style = 0.35; }
    let wall = b.colour && /^#[0-9a-f]{6}$/i.test(b.colour) ? hexRGB(b.colour) : cpick(PAL[type], r1);
    const hipOK = near && rings.length === 1 && outer.length <= 14 && mh === 0 &&
                  (type === "house" || (type === "block" && h <= 24 && area < 1800 && r2 > 0.35));
    let roofTop = null, rh = 0;
    if (hipOK){
      const d = clamp(0.72*2*area/per, 1.2, type === "house" ? 4.5 : 5.5);
      rh = Math.min(0.75*d, h*0.4);
      roofTop = insetRing(outer, d);
      if (!roofTop) rh = 0;
    }
    const eave = h - rh;
    // walls (every ring); x = metres along the wall, y = metres above ground, z = eave height
    for (const r of rings){
      let u = 0;
      for (let i = 0; i < r.length; i++){
        const a = r[i], c = r[(i + 1) % r.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.05) continue;
        const A0 = [a[0], a[1], mh], A1 = [a[0], a[1], eave], B0 = [c[0], c[1], mh], B1 = [c[0], c[1], eave];
        const w = (uu, z) => [uu, z, eave, 1 + style*0.4];
        tri(A0, B0, B1, wall, w(u, mh), w(u + L, mh), w(u + L, eave));
        tri(A0, B1, A1, wall, w(u, mh), w(u + L, eave), w(u, eave));
        u += L;
      }
    }
    if (roofTop){
      // hip roof: sloped sides up to a smaller top
      const roof = cpick(PAL.roofT, r2);
      const n = outer.length;
      for (let i = 0; i < n; i++){
        const a = outer[i], c = outer[(i+1)%n], ta = roofTop[i], tc = roofTop[(i+1)%n];
        const A = [a[0], a[1], eave], Cc = [c[0], c[1], eave], TA = [ta[0], ta[1], h], TC = [tc[0], tc[1], h];
        // roof coordinate y: distance up the slope (for tile rows)
        const sl = Math.hypot(rh, 1e-3 + Math.hypot(ta[0] - a[0], ta[1] - a[1]));
        const w = (y) => [0, y, 0, 3];
        tri(A, Cc, TC, roof, w(0), w(0), w(sl));
        tri(A, TC, TA, roof, w(0), w(sl), w(sl));
      }
      const t = THREE.ShapeUtils.triangulateShape(roofTop.map(p => new THREE.Vector2(p[0], p[1])), []);
      for (const [i, j, k] of t){
        const q = [roofTop[i], roofTop[j], roofTop[k]].map(p => [p[0], p[1], h]);
        tri(q[0], q[1], q[2], roof, [0, 9, 0, 3], [0, 9, 0, 3], [0, 9, 0, 3]);
      }
    } else {
      const roof = cpick(PAL.roofF, r2);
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
    if (pr.brunnel === "bridge" || pr.brunnel === "tunnel") continue;   // bridges are the 3D bridges' job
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
      .replace("#include <common>", "#include <common>\nattribute vec4 suv;\nvarying vec4 vS;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvS = suv;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vS;\nuniform float uNight;")
      .replace("#include <color_fragment>", `#include <color_fragment>
// x: metres along, y: metres across (0 = centre), z: half width, w: 1 road 2 road one-way 3 pavement 4 path
if (vS.w > 0.5 && vS.w < 2.5){
  float ay = abs(vS.y), hw = vS.z;
  float edge = step(hw - 0.55, ay)*step(ay, hw - 0.4);                       // edge lines
  float centre = vS.w < 1.5 ? step(ay, 0.09)*step(0.5, fract(vS.x/6.0)) : 0.0; // dashed centre line
  float m = max(edge*step(7.5, 2.0*hw), centre*step(5.5, 2.0*hw));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.9), m*(0.85 - 0.4*uNight));
} else if (vS.w > 2.5 && vS.w < 3.5){
  // paving slabs and the kerb on the road side
  float slab = step(0.94, fract(vS.x/1.5));
  diffuseColor.rgb *= 1.0 - 0.06*slab;
  diffuseColor.rgb *= 1.0 - 0.12*step(vS.z - 0.25, abs(vS.y));
}`);
  };
  mat.customProgramCacheKey = () => "city-street-1";
  return mat;
}
const ST_COL = {asphalt:[0.40,0.42,0.45], asphaltMajor:[0.36,0.38,0.41], walk:[0.76,0.75,0.72], path:[0.80,0.75,0.66]};
function buildChunkStreets(list, G){
  const P = [], C = [], S = [], lanes = [];
  const toLocal = ([lon, lat]) => {
    const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
    return [(mc.x - G.x)/G.m, -(mc.y - G.y)/G.m];
  };
  const ribbon = (pts, off0, off1, z, col, kindW, halfW, centreOff) => {
    // band between offsets off0..off1 (metres, left positive) along pts
    let u = 0;
    for (let i = 0; i + 1 < pts.length; i++){
      const a = pts[i], b = pts[i+1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 0.05) continue;
      const nx = -(b[1] - a[1])/L, ny = (b[0] - a[0])/L;
      const q = (p, o) => [p[0] + nx*o, p[1] + ny*o, z];
      const v = [q(a, off0), q(b, off0), q(b, off1), q(a, off1)];
      const s = [[u, off0 - centreOff, halfW, kindW], [u + L, off0 - centreOff, halfW, kindW],
                 [u + L, off1 - centreOff, halfW, kindW], [u, off1 - centreOff, halfW, kindW]];
      for (const k of [0, 1, 2, 0, 2, 3]){ P.push(...v[k]); C.push(...col); S.push(...s[k]); }
      u += L;
    }
  };
  for (const r of list){
    const pts = r.ln.map(toLocal), hw = r.w/2;
    if (r.kind === "path"){ ribbon(pts, -hw, hw, 0.09, ST_COL.path, 4, hw, 0); continue; }
    const major = ["motorway", "trunk", "primary", "secondary"].includes(r.cls);
    ribbon(pts, -hw, hw, 0.13, major ? ST_COL.asphaltMajor : ST_COL.asphalt, r.oneway ? 2 : 1, hw, 0);
    const sw = ST_WALK[r.cls];
    if (sw){
      ribbon(pts, hw, hw + sw, 0.1, ST_COL.walk, 3, sw, hw + sw/2);
      ribbon(pts, -hw - sw, -hw, 0.1, ST_COL.walk, 3, sw, -hw - sw/2);
    }
    let len = 0; for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i+1][0] - pts[i][0], pts[i+1][1] - pts[i][1]);
    if (len > 25) lanes.push({pts, len, cls:r.cls, hw, oneway:r.oneway, walk:sw ? hw + sw/2 : 0});
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute("suv", new THREE.Float32BufferAttribute(S, 4));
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
      return [a[0] + dx*L*t - dy*off, a[1] + dy*L*t + dx*off, Math.atan2(dy, dx)];
    }
    acc += L;
  }
  const a = ln.pts[ln.pts.length-2], b = ln.pts[ln.pts.length-1];
  return [b[0], b[1], Math.atan2(b[1] - a[1], b[0] - a[0])];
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
    const z = map.getZoom();
    applyAtmosphereToScene(this);
    this.mat.userData.u.uNight.value = atm.night;
    const phone = phoneish();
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
        const [x, y, a] = lanePoint(c.ln, c.s, -c.dir*c.lane);
        this.q.setFromAxisAngle(this.ax, a + (c.dir < 0 ? Math.PI : 0));
        this.v.set(gx + x*k, gy + y*k, 0.13*k); this.sc.set(k, k, k);
        this.m4.compose(this.v, this.q, this.sc);
        this.cars.setMatrixAt(nc, this.m4);
        this.cars.instanceColor.setXYZ(nc, c.col[0]*(1 - 0.4*lightsK), c.col[1]*(1 - 0.4*lightsK), c.col[2]*(1 - 0.4*lightsK));
        nc++;
      }
      for (const p of T.peds){
        p.s += p.dir*p.v*dt*moving;
        if (p.s > p.ln.len) p.s -= p.ln.len; else if (p.s < 0) p.s += p.ln.len;
        const [x, y, a] = lanePoint(p.ln, p.s, p.off);
        this.q.setFromAxisAngle(this.ax, a);
        this.v.set(gx + x*k, gy + y*k, 0.1*k); this.sc.set(k, k, k);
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
  if (!map.getLayer("streets-3d")) return;
  const ids = map.getStyle().layers.map(l => l.id);
  const first = ids.find(id => groundLayers.includes(id) && id !== "streets-3d");
  if (first && ids.indexOf("streets-3d") > ids.indexOf(first)) map.moveLayer("streets-3d", first);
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
