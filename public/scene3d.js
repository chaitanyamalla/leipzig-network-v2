/* Water and stops of the 3D view.
   - water: rivers, canals and lakes lie below street level behind stone banks; the surface has moving
     ripples, mirrors the sky and glitters in the sun (ice in snow weather)
   - stops: tram platforms with a shelter, bus shelters and the German "H" sign, only close to the camera
   Uses globals of the main page: map, THREE, maplibregl, state, atm, vectorSrc, stopIndex, routeOf, secPts, polysOf,
   inCity, applyAtmosphereToScene, clamp, mixRGB; and of city3d.js: CITYLOOK, cityLights, cityGrade, cityCamera, phoneish. */
"use strict";
const mercLocal = (G, lon, lat) => {
  const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
  return [(mc.x - G.x)/G.m, -(mc.y - G.y)/G.m];
};
const mercOrigin = (lon, lat) => {
  const mc = maplibregl.MercatorCoordinate.fromLngLat({lng:lon, lat}, 0);
  return {x:mc.x, y:mc.y, m:mc.meterInMercatorCoordinateUnits()};
};

/* ---------------- water ---------------- */
const WATER = {dirty:true, at:0, minZ:14, depth:0.55, G:null};
map.on("sourcedata", e => { if (e.sourceId === vectorSrc && e.tile) WATER.dirty = true; });
// the map tiles cut the water into pieces: edges along a cut are straight lines on the tile grid, not a bank
function tileCut(a, b){
  const near = v => { const f = v - Math.floor(v); return f < 0.03 || f > 0.97; };
  for (const z of [14, 13, 12]){
    const n = 2**z;
    if (Math.abs(a[0] - b[0]) < 1e-7 && near((a[0] + 180)/360*n)) return true;
    if (Math.abs(a[1] - b[1]) < 1e-7){
      const r = a[1]*Math.PI/180;
      if (near((1 - Math.asinh(Math.tan(r))/Math.PI)/2*n)) return true;
    }
  }
  return false;
}
// basins with straight or round stone edges (the one at the Völkerschlachtdenkmal, fountains); everything else has a natural bank
function isBasin(cls, ring, ll, area){
  if (Math.abs(ll[0][0] - 12.4115) < 0.0022 && Math.abs(ll[0][1] - 51.3135) < 0.0013) return true;
  if (cls === "river" || area > 20000 || ring.some((p, i) => tileCut(ll[i], ll[(i + 1) % ll.length]))) return false;
  let best = 0, P = 0, a = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); P += L; if (L > best){ best = L; a = Math.atan2(q[1] - p[1], q[0] - p[0]); } });
  const U = ring.map(p => p[0]*Math.cos(a) + p[1]*Math.sin(a)), V = ring.map(p => p[1]*Math.cos(a) - p[0]*Math.sin(a));
  return area/((Math.max(...U) - Math.min(...U))*(Math.max(...V) - Math.min(...V))) > 0.93 || (area < 1200 && 4*Math.PI*area/P/P > 0.88);
}
// the map leaves a gap in the water for every bridge pier: under a deck that is no island, the water goes on there (the piers are drawn with the bridge)
function openWater(poly){
  if (poly.length < 2 || typeof BRIDGES === "undefined" || !BRIDGES.O) return poly;
  return poly.filter((r, i) => {
    if (!i) return true; let a = 0, x = 0, y = 0; const n = r.length - 1;
    for (let k = 0; k < n; k++){ a += (r[k][0] - r[0][0])*(r[k+1][1] - r[0][1]) - (r[k+1][0] - r[0][0])*(r[k][1] - r[0][1]); x += r[k][0]/n; y += r[k][1]/n; }
    return Math.abs(a)/2*C_KX*C_KY > 400 || !(onDeck(x, y) || r.some(p => onDeck((p[0] + x)/2, (p[1] + y)/2)));
  });
}
function waterGeometry(){
  const G = WATER.G, top = [], wall = [], foam = [], kind = [], shore = [], shoreK = [], D = WATER.depth, seen = new Set(), life = WATER.life = {reeds:[], birds:[], boats:[], v:(WATER.life?.v || 0) + 1};
  const feats = map.querySourceFeatures(vectorSrc, {sourceLayer:"water"}), areas = [];
  for (const f of feats) if (f.properties?.brunnel !== "tunnel" && f.properties?.class !== "swimming_pool") for (const poly of polysOf(f.geometry).map(openWater)) if (poly[0]?.length > 3){
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of poly[0]){ x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } areas.push([x0, x1, y0, y1, poly]); }
  const wet = (lon, lat) => areas.some(a => lon > a[0] && lon < a[1] && lat > a[2] && lat < a[3] && inRings(lon, lat, a[4]));        // where two waters meet there is no bank
  for (const f of feats){
    if (f.properties?.brunnel === "tunnel" || f.properties?.class === "swimming_pool") continue;
    for (const poly of polysOf(f.geometry).map(openWater)){
      if (!poly[0] || poly[0].length < 4) continue;
      const key = poly[0][0].join() + "," + poly[0].length + "," + poly[0][1].join();
      if (seen.has(key)) continue;
      seen.add(key);
      const rings = poly.map((r, i) => {
        let o = r.slice(0, -1);
        const a = o.reduce((s, p, k) => { const q = o[(k + 1) % o.length]; return s + p[0]*q[1] - q[0]*p[1]; }, 0);
        if ((a > 0) !== (i === 0)) o = o.reverse();                    // outer counter-clockwise, islands clockwise
        return {ll:o, xy:o.map(p => mercLocal(G, p[0], p[1]))};
      });
      const v = rings.map(r => r.xy.map(p => new THREE.Vector2(p[0], p[1]))), all = rings.flatMap(r => r.xy);
      for (const t of THREE.ShapeUtils.triangulateShape(v[0], v.slice(1))) for (const k of t) top.push(all[k][0], all[k][1], 0);
      // rivers and lakes with many bends get grass banks and reeds; pools and straight canals keep their stone edge
      const O = rings[0].xy, area = Math.abs(O.reduce((s, p, i) => { const q = O[(i + 1) % O.length]; return s + p[0]*q[1] - q[0]*p[1]; }, 0))/2;
      const natural = isBasin(f.properties?.class, O, rings[0].ll, area) ? 0 : 1;
      let per = 0; O.forEach((p, i) => { const q = O[(i + 1) % O.length]; per += Math.hypot(q[0] - p[0], q[1] - p[1]); });
      const slope = natural ? Math.min(2.8, 0.6*area/per) : 0, land = natural ? 3.4 : 0.9;       // width of the bank in the water and on land
      if (natural && area > 1500) waterLife(life, rings.map(r => r.xy), area);
      for (const {ll, xy} of rings){
        const n = xy.length, N = xy.map((p, i) => { const q = xy[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1])/L, (q[0] - p[0])/L]; }), cut = xy.map((p, i) => { const q = ll[(i + 1) % n], a = ll[i]; return tileCut(a, q) || [0.25, 0.75].every(t => wet(a[0] + (q[0] - a[0])*t - N[i][0]*1.2/C_KX, a[1] + (q[1] - a[1])*t - N[i][1]*1.2/C_KY)); });
        // direction towards the water at each corner, shared by both edges so that the bank has no gaps
        const M = xy.map((p, i) => { const a = N[(i + n - 1) % n], b = N[i]; if (cut[i] || cut[(i + n - 1) % n]) return cut[i] ? a : b; const c = 1 + a[0]*b[0] + a[1]*b[1]; return c < 0.45 ? [(a[0] + b[0])*0.7, (a[1] + b[1])*0.7] : [(a[0] + b[0])/c, (a[1] + b[1])/c]; });
        const off = (i, d) => [xy[i][0] + M[i][0]*d, xy[i][1] + M[i][1]*d];
        for (let i = 0; i < n; i++){
          const j = (i + 1) % n; if (cut[i]) continue;
          const a = xy[i], b = xy[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.05) continue;
          const a1 = off(i, slope), b1 = off(j, slope), z1 = -D - (natural ? 0.1 : 0);
          wall.push(b[0], b[1], 0, a[0], a[1], 0, a1[0], a1[1], z1, b[0], b[1], 0, a1[0], a1[1], z1, b1[0], b1[1], z1);
          for (let k = 0; k < 6; k++) kind.push(natural);
          const a0 = off(i, -land), b0 = off(j, -land);                    // the edge on land: a soft strip of soil and grass, or the stone rim of a basin
          for (const [p, e] of [[a, 1], [b, 1], [b0, 0], [a, 1], [b0, 0], [a0, 0]]){ shore.push(p[0], p[1], e); shoreK.push(natural); }
          const [nx, ny] = N[i];
          if (natural && area > 1500) for (let s = 1.5; s < L; s += 1.7){              // reeds in patches at the edge
            const x = a[0] + (b[0] - a[0])*s/L, y = a[1] + (b[1] - a[1])*s/L; if (hash2(Math.floor(x/16), Math.floor(y/16), 91) > 0.42) continue;
            const d = slope*0.75 + hash2(Math.round(x*3), Math.round(y*3), 92)*1.3; life.reeds.push([x + nx*d, y + ny*d, hash2(Math.round(x*3), Math.round(y*3), 93)]); }
          const wide = natural ? Math.min(6.5, area/per) : 1.2, w0 = slope*0.72, a2 = off(i, w0), b2 = off(j, w0), a3 = off(i, w0 + wide), b3 = off(j, w0 + wide);
          for (const [p, e] of [[a2, 1], [b2, 1], [b3, 0], [a2, 1], [b3, 0], [a3, 0]]) foam.push(p[0], p[1], e);
        }
      }
    }
  }
  return {top, wall, foam, kind, shore, shoreK};
}
const inRings = (x, y, rings) => pointInRing(x, y, rings[0]) && !rings.slice(1).some(r => pointInRing(x, y, r));
// ducks and swans, and a few rowing boats on the larger waters
function waterLife(life, rings, area){
  const R = rings[0], xs = R.map(p => p[0]), ys = R.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, seed = Math.round(x0 + y0);
  const free = (x, y, d) => [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]].every(q => inRings(x + q[0], y + q[1], rings));
  const want = Math.min(26, Math.round(area/900)); let n = 0, b = 0;
  for (let i = 0; i < want*7 && n < want; i++){ const x = x0 + hash2(seed, i, 94)*w, y = y0 + hash2(seed, i, 95)*h; if (!free(x, y, 4)) continue; life.birds.push([x, y, hash2(seed, i, 96)]); n++; }
  for (let i = 0; i < 40 && b < Math.min(3, area/9000); i++){ const x = x0 + hash2(seed, i, 97)*w, y = y0 + hash2(seed, i, 98)*h; if (!free(x, y, 7)) continue; life.boats.push([x, y, hash2(seed, i, 99)]); b++; }
}
// under or on a bridge: no reeds there
function onDeck(lon, lat){
  if (typeof BRIDGES === "undefined" || !BRIDGES.O) return false; const [x, y] = brXY(lon, lat);
  for (const s of BRIDGES.grid.get(Math.floor(x/BR_G) + "," + Math.floor(y/BR_G)) || []){ if (s.prof) continue; const t = (x - s.ax)*s.dx + (y - s.ay)*s.dy; if (t > -2 && t < s.len + 2 && Math.abs((x - s.ax)*s.dy - (y - s.ay)*s.dx) < s.w/2 + 1) return true; }
  return false;
}
// drawn by the vehicle layer, because they stand up from the water
function placeWaterLife(L, o, m0){
  if (!WATER.G || !WATER.life) return;
  if (!L.reedM){
    const mk = (g, n) => { const M = new THREE.InstancedMesh(g, L.lifeMat, n); M.frustumCulled = false; M.matrixAutoUpdate = false; M.count = 0; L.scene.add(M); return M; };
    L.lifeMat = withFog(new THREE.MeshLambertMaterial({vertexColors:true, side:THREE.DoubleSide}), null, "plain");
    const reeds = []; for (let i = 0; i < 9; i++){ const a = i*2.4, r = 0.10 + 0.045*i, t = 1.5 + (i*37 % 10)/12, g = new THREE.BufferGeometry(), x = Math.cos(a)*r, y = Math.sin(a)*r, c = Math.cos(a + 1)*0.05, s = Math.sin(a + 1)*0.05;
      g.setAttribute("position", new THREE.Float32BufferAttribute([x - c, y - s, 0, x + c, y + s, 0, x*1.9, y*1.9, t], 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute([0,0,1, 0,0,1, 0,0,1], 3)); reeds.push([g, i % 3 ? [0.50, 0.60, 0.28] : [0.66, 0.62, 0.36]]);
      if (i % 4 === 0) reeds.push([new THREE.CylinderBufferGeometry(0.035, 0.035, 0.24, 5).rotateX(Math.PI/2).translate(x*1.6, y*1.6, t*0.92), [0.36, 0.23, 0.13]]); }
    const bird = (body, head, beak, k) => mergeParts([[G3.ball(0.2*k, 0, 0, 0.09*k, 1.55, 0.85, 0.75), body], [G3.ball(0.09*k, -0.3*k, 0, 0.17*k, 1.4, 0.7, 0.6), body], [G3.ball(0.055*k, 0.25*k, 0, 0.26*k, 0.9, 0.9, 2.6), k > 1.5 ? body : head], [G3.ball(0.085*k, 0.29*k, 0, 0.42*k), head], [G3.box(0.12*k, 0.06*k, 0.03*k, 0.41*k, 0, 0.40*k), beak]]);
    const boat = mergeParts([[loftGeo([[-1.9, 0.45, 0.02, 0.42], [-1.4, 0.62, -0.08, 0.42], [0, 0.70, -0.10, 0.42], [1.4, 0.52, -0.08, 0.46], [2.1, 0.10, 0.05, 0.56]], 1.0), [0.62, 0.36, 0.20]], [G3.box(2.9, 0.98, 0.02, -0.15, 0, 0.435), [0.36, 0.22, 0.13]], [G3.box(0.24, 1.3, 0.05, -0.9, 0, 0.47), [0.86, 0.72, 0.50]], [G3.box(0.24, 1.34, 0.05, 0.3, 0, 0.47), [0.86, 0.72, 0.50]], [G3.box(0.06, 2.9, 0.05, 0.0, 0, 0.55), [0.86, 0.72, 0.50]]]);
    L.reedM = mk(mergeParts(reeds), 1400); L.duckM = mk(bird([0.50, 0.42, 0.33], [0.10, 0.36, 0.24], [0.95, 0.72, 0.15], 1), 60); L.swanM = mk(bird([0.97, 0.97, 0.95], [0.97, 0.97, 0.95], [0.92, 0.45, 0.12], 2.1), 30); L.boatM = mk(boat, 24);
    L.lT = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
  }
  const G = WATER.G, k = G.m/m0, gx = (G.x - o.x)/m0, gy = -(G.y - o.y)/m0, z = map.getZoom(), on = z > 15.6 && state.opts.water && state.opts.buildings3d, life = WATER.life, [m, q, v, s, ax] = L.lT, t = (performance.now()/1000) % 36000;
  for (const M of [L.reedM, L.duckM, L.swanM, L.boatM]){ M.visible = on; M.matrix.makeScale(k, k, k).setPosition(gx, gy, 0); }
  if (!on) return;
  // what lies around the viewer; chosen again after moving on
  let cx = -gx/k, cy = -gy/k; if (POV.on) [cx, cy] = mercLocal(G, POV.lon, POV.lat);
  const key = life.v + "," + streetVer(...localKX(G, cx, cy), 330) + "," + !!BRIDGES.O + "," + Math.round(cx/90) + "," + Math.round(cy/90), put = (M, i, x, y, zz, a, e) => M.setMatrixAt(i, m.compose(v.set(x, y, zz), q.setFromAxisAngle(ax, a), s.set(e, e, e)));
  if (L.lifeKey !== key){ L.lifeKey = key; const near = (l, d, n) => l.filter(p => Math.abs(p[0] - cx) < d && Math.abs(p[1] - cy) < d).slice(0, n);
    const r = near(life.reeds.filter(p => { const [X, Y] = localKX(G, p[0], p[1]); return Math.abs(p[0] - cx) < 330 && Math.abs(p[1] - cy) < 330 && !segAt(X, Y, 0.9) && !onDeck(X/C_KX, Y/C_KY); }), 330, 1400); r.forEach((p, i) => put(L.reedM, i, p[0], p[1], -WATER.depth, p[2]*6.28, 0.75 + p[2]*0.6)); L.reedM.count = r.length; L.reedM.instanceMatrix.needsUpdate = true;
    const b = near(life.boats, 700, 24); b.forEach((p, i) => put(L.boatM, i, p[0], p[1], -WATER.depth, p[2]*6.28, 1)); L.boatM.count = b.length; L.boatM.instanceMatrix.needsUpdate = true; L.birds = atm.snow ? [] : near(life.birds, 330, 60); }
  let nd = 0, ns = 0;
  for (const p of L.birds){ const w = (0.06 + p[2]*0.05)*(p[2] > 0.5 ? 1 : -1), a = p[2]*6.28 + t*w, r = 1.2 + p[2]*2.2, sw = p[2] > 0.72, M = sw ? L.swanM : L.duckM; if (sw && ns >= 30) continue;
    put(M, sw ? ns++ : nd++, p[0] + Math.cos(a)*r, p[1] + Math.sin(a)*r, -WATER.depth, a + Math.sign(w)*Math.PI/2, 1); }
  L.duckM.count = nd; L.swanM.count = ns; L.duckM.instanceMatrix.needsUpdate = L.swanM.instanceMatrix.needsUpdate = true;
}
const WATER_NOISE = `
float wh(vec2 p){ p = fract(p*vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y)*p.x*7.13); }
float wn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(wh(i), wh(i + vec2(1,0)), f.x), mix(wh(i + vec2(0,1)), wh(i + vec2(1,1)), f.x), f.y); }
float waves(vec2 p, float t){
  return 0.55*wn(p*0.35 + vec2(t*0.22, t*0.13)) + 0.30*wn(p*0.9 + vec2(-t*0.35, t*0.28)) + 0.15*wn(p*2.3 + vec2(t*0.6, -t*0.5)); }`;
const waterLayer = {
  id:"water-3d", type:"custom", renderingMode:"2d",
  onAdd(m, gl){
    this.camera = new THREE.Camera(); this.scene = new THREE.Scene();
    const U = this.u = {uT:{value:0}, uOff:{value:new THREE.Vector2()}, uCam:{value:new THREE.Vector3(0, 0, 500)}, uSun:{value:new THREE.Vector3(0, 0, 1)},
      uSunC:{value:new THREE.Color()}, uDeep:{value:new THREE.Color()}, uSky:{value:new THREE.Color()}, uHor:{value:new THREE.Color()},
      uBank:{value:new THREE.Color()}, uIce:{value:0}, uZ:{value:-WATER.depth}};
    const base = {depthTest:false, depthWrite:false, stencilWrite:true, stencilRef:1, stencilFunc:THREE.EqualStencilFunc};
    const empty = () => new THREE.BufferGeometry();
    const vs = "varying vec3 vP;\nvoid main(){ vP = (modelMatrix*vec4(position, 1.0)).xyz; gl_Position = projectionMatrix*vec4(vP, 1.0); }";
    // 1: marks the water's outline; 2: the surface below it; 3: a soft line along the banks; 4: the banks
    this.mask = new THREE.Mesh(empty(), new THREE.MeshBasicMaterial({colorWrite:false, depthTest:false, depthWrite:false, side:THREE.DoubleSide,
      stencilWrite:true, stencilRef:1, stencilFunc:THREE.AlwaysStencilFunc, stencilZPass:THREE.ReplaceStencilOp}));
    this.surf = new THREE.Mesh(new THREE.PlaneBufferGeometry(1, 1), new THREE.ShaderMaterial({...base, uniforms:U, vertexShader:vs, fragmentShader:`
      varying vec3 vP;
      uniform float uT, uIce; uniform vec2 uOff; uniform vec3 uCam, uSun, uSunC, uDeep, uSky, uHor;
      ${WATER_NOISE}
      void main(){
        vec2 p = vP.xy + uOff;
        vec3 toCam = uCam - vP; float dist = length(toCam); vec3 V = toCam/dist;
        float fade = 1.0/(1.0 + dist*0.0022), e = 0.35;
        float h = waves(p, uT);
        vec2 g = vec2(waves(p + vec2(e, 0.0), uT) - h, waves(p + vec2(0.0, e), uT) - h)/e;
        vec3 N = normalize(vec3(-g*0.55*fade*(1.0 - uIce), 1.0));
        float F = 0.05 + 0.95*pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 R = reflect(-V, N);
        vec3 sky = mix(uHor, uSky, clamp(R.z*1.3, 0.0, 1.0));
        // the far bank mirrored in the water: a dark, uneven line of trees just above the horizon
        float line = 0.10 + 0.16*wn(vec2(atan(R.y, R.x)*9.0, 3.0)) + 0.05*wn(vec2(atan(R.y, R.x)*41.0, 7.0));
        sky = mix(sky, uDeep*0.45 + uHor*vec3(0.10, 0.15, 0.08), (1.0 - smoothstep(line*0.55, line, R.z))*0.62);
        float broad = wn(p*0.018 + uT*0.01);                       // calm and ruffled areas
        vec3 c = mix(uDeep, uDeep*vec3(1.10, 1.02, 0.78), wn(p*0.006 + 9.0))*(0.86 + 0.28*broad + 0.30*(h - 0.5)*fade);
        c = mix(c, sky, F*0.85);
        c += uSunC*pow(max(dot(R, uSun), 0.0), 220.0)*0.9*(1.0 - uIce);
        c += uSunC*pow(max(dot(R, uSun), 0.0), 18.0)*0.10;
        vec3 ice = mix(uDeep, vec3(0.90, 0.94, 0.97), 0.85)*(0.94 + 0.10*wn(p*0.12));
        c = mix(c, ice, uIce*0.92);
        gl_FragColor = vec4(c, 1.0);
      }`}));
    this.foam = new THREE.Mesh(empty(), new THREE.ShaderMaterial({...base, transparent:true, side:THREE.DoubleSide, uniforms:U, vertexShader:`
        uniform float uZ; varying float vE; varying vec2 vQ;
        void main(){ vE = position.z; vec4 w = modelMatrix*vec4(position.xy, uZ, 1.0); vQ = w.xy; gl_Position = projectionMatrix*w; }`,
      fragmentShader:`varying float vE; varying vec2 vQ; uniform vec2 uOff; uniform float uT; uniform vec3 uHor, uDeep, uBank;
        ${WATER_NOISE}
        void main(){ vec2 q = vQ + uOff; float w = 0.6 + 0.4*wn(q*0.8 + uT*0.3), lap = smoothstep(0.90, 0.99, vE + 0.10*wn(q*1.7 + uT*0.5) - 0.06);
          vec3 shallow = mix(uDeep, uBank, 0.42)*(0.94 + 0.12*wn(q*2.0));           // you see the ground near the bank
          gl_FragColor = vec4(mix(shallow, uHor, lap*0.75), max(smoothstep(0.05, 1.0, vE*w)*0.62, lap*0.7)); }`}));
    this.bank = new THREE.Mesh(empty(), new THREE.ShaderMaterial({...base, side:THREE.DoubleSide, uniforms:U, vertexShader:"attribute float kind; varying float vK;\n" + vs.replace("{ vP", "{ vK = kind; vP"), fragmentShader:`
        varying vec3 vP; varying float vK; uniform vec3 uBank, uDeep; uniform vec2 uOff; uniform float uZ, uIce;
        ${WATER_NOISE}
        void main(){ float k = clamp(1.0 - vP.z/uZ, 0.0, 1.0);
          vec2 q = vP.xy + uOff; float u = q.x + q.y;
          float joint = max(step(0.93, fract(vP.z*2.2)), step(0.95, fract(u*0.55 + floor(vP.z*2.2)*0.5)));
          vec3 stone = uBank*(0.56 + 0.34*k)*(k > 0.86 ? 1.16 : 1.0 - 0.14*joint)*(0.92 + 0.16*wn(vec2(u*1.3, vP.z*3.0)));
          float n1 = wn(q*0.55), n2 = wn(q*2.6), h = k + 0.34*(n1 - 0.5) + 0.12*(n2 - 0.5);          // uneven, like a real bank
          vec3 grass = mix(uBank*vec3(0.62, 0.58, 0.48), uBank*vec3(1.10, 1.06, 0.92), smoothstep(0.10, 0.45, h));
          grass = mix(grass, uBank*vec3(1.03, 1.23, 1.02), smoothstep(0.50, 0.85, h))*(0.93 + 0.14*n2);
          float seen = mix(1.0, smoothstep(0.02, 0.30, h), vK);
          vec3 c = mix(stone, grass, vK); c = mix(c, vec3(0.92, 0.95, 0.98), uIce*vK*smoothstep(0.3, 0.7, k)*0.85);
          gl_FragColor = vec4(c, seen); }`}));
    this.shore = new THREE.Mesh(empty(), new THREE.ShaderMaterial({transparent:true, side:THREE.DoubleSide, depthTest:false, depthWrite:false, uniforms:U, vertexShader:`
        attribute float kind; varying float vE, vK; varying vec2 vQ; void main(){ vE = position.z; vK = kind; vec4 w = modelMatrix*vec4(position.xy, 0.0, 1.0); vQ = w.xy; gl_Position = projectionMatrix*w; }`,
      fragmentShader:`varying float vE, vK; varying vec2 vQ; uniform vec2 uOff; uniform vec3 uBank; uniform float uIce;
        ${WATER_NOISE}
        void main(){ vec2 q = vQ + uOff; float n = wn(q*0.55)*0.6 + wn(q*2.1)*0.4;
          vec3 soil = uBank*vec3(1.03, 1.23, 1.02)*(0.93 + 0.14*wn(q*2.6)), rim = uBank*1.12*(0.92 + 0.10*step(0.06, fract((q.x + q.y)*0.7)));
          vec3 c = mix(mix(rim, soil, vK), vec3(0.93, 0.95, 0.98), uIce*0.8);
          gl_FragColor = vec4(c, mix(1.0, smoothstep(0.12, 0.95, vE + 0.55*(n - 0.5)), vK)); }`}));
    [this.shore, this.mask, this.surf, this.foam, this.bank].forEach((o, i) => { o.renderOrder = i; o.frustumCulled = false; o.matrixAutoUpdate = false; this.scene.add(o); });
    this.scene.children.forEach(o => { o.material.transparent = true; });       // one queue: drawn strictly in this order
    this.renderer = new THREE.WebGLRenderer({canvas:m.getCanvas(), context:gl, antialias:true});
    this.renderer.autoClear = false;
  },
  render(gl, matrix){
    try { this.renderSafe(gl, matrix); } catch (e){ if (!this.warned){ this.warned = true; console.warn(this.id, e); } }
  },
  renderSafe(gl, matrix){
    const z = map.getZoom(), on = z >= WATER.minZ && state.opts.water && state.opts.buildings3d;
    if (!on) return;
    const now = performance.now(), c = map.getCenter();
    const o = maplibregl.MercatorCoordinate.fromLngLat(c, 0), m0 = o.meterInMercatorCoordinateUnits();
    if (!WATER.G) WATER.G = mercOrigin(12.375, 51.34);
    const G = WATER.G, k = G.m/m0, gx = (G.x - o.x)/m0, gy = -(G.y - o.y)/m0;
    if (WATER.dirty && now - WATER.at > 700){
      WATER.dirty = false; WATER.at = now;
      const g = waterGeometry();
      for (const [mesh, arr] of [[this.mask, g.top], [this.bank, g.wall], [this.foam, g.foam], [this.shore, g.shore]]){
        mesh.geometry.dispose(); mesh.geometry = new THREE.BufferGeometry();
        mesh.geometry.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      }
      this.bank.geometry.setAttribute("kind", new THREE.Float32BufferAttribute(g.kind, 1)); this.shore.geometry.setAttribute("kind", new THREE.Float32BufferAttribute(g.shoreK, 1));
    } else if (WATER.dirty) setTimeout(() => map.triggerRepaint(), 720);
    if (!this.mask.geometry.attributes.position?.count) return;
    for (const mesh of [this.mask, this.bank, this.foam, this.shore]) mesh.matrix.makeScale(k, k, k).setPosition(gx, gy, 0);
    this.surf.matrix.makeScale(16000, 16000, 1).setPosition(0, 0, -WATER.depth);
    if (POV.on){ const p = mercLocal(G, POV.lon, POV.lat); this.pv = [gx + p[0]*k, gy + p[1]*k, POV.z]; }
    // camera position in metres around the map centre
    const tr = map.transform, ppm = 512*2**z/(40075016*Math.cos(c.lat*Math.PI/180));
    const d = (tr.cameraToCenterDistance || 1000)/ppm, p = map.getPitch()*Math.PI/180, b = map.getBearing()*Math.PI/180, U = this.u;
    U.uCam.value.set(-Math.sin(b)*Math.sin(p)*d, -Math.cos(b)*Math.sin(p)*d, Math.cos(p)*d);
    if (POV.on) U.uCam.value.set(...this.pv);
    U.uOff.value.set(-gx, -gy);
    U.uT.value = (now/1000) % 3600;
    const a = atm.az*Math.PI/180, e = Math.max(atm.alt, 6)*Math.PI/180, day = atm.day, gold = atm.golden, wet = atm.wet || 0;
    U.uSun.value.set(Math.sin(a)*Math.cos(e), Math.cos(a)*Math.cos(e), Math.sin(e));
    const set = (u, day3, gold3, night3) => u.value.setRGB(...mixRGB(mixRGB(mixRGB(day3, gold3, gold), [0.45, 0.50, 0.55], wet*0.6), night3, 1 - day));
    set(U.uDeep, [0.16, 0.40, 0.46], [0.24, 0.35, 0.42], [0.07, 0.13, 0.24]);
    set(U.uSky, [0.40, 0.68, 0.90], [0.62, 0.60, 0.70], [0.08, 0.13, 0.27]);
    set(U.uHor, [0.80, 0.90, 0.96], [1.0, 0.78, 0.58], [0.20, 0.26, 0.42]);
    set(U.uBank, [0.74, 0.71, 0.64], [0.80, 0.66, 0.52], [0.34, 0.37, 0.46]);
    U.uSunC.value.setRGB(1, 0.95 - 0.2*gold, 0.85 - 0.4*gold).multiplyScalar(smoothstep(-1, 5, atm.alt)*(1 - wet)*(atm.snow ? 0.3 : 1));
    U.uIce.value = atm.snow ? 1 : 0;
    cityCamera(this, matrix, o, m0);
    this.renderer.resetState();
    this.renderer.clearStencil();
    this.renderer.render(this.scene, this.camera);
    this.renderer.state.buffers.stencil.setMask(0xff);
    this.renderer.clearStencil();                                  // leave no marks for the map's own layers ...
    if (map.painter) map.painter.currentStencilSource = undefined; // ... and let it redo its tile masks
  }
};
// ripples keep moving while the replay is paused (about 20 frames a second, only when water is in view)
setInterval(() => {
  if (document.hidden || state.playing || !map.getLayer("water-3d") || map.getZoom() < 15.3 || atm.snow) return;
  if (map.queryRenderedFeatures !== undefined && WATER.seen === false) return;
  map.triggerRepaint();
}, 50);
map.on("idle", () => { WATER.seen = !!map.getLayer("water-colour") && map.queryRenderedFeatures({layers:["water-colour"]}).length > 0; });
map.on("movestart", () => { WATER.seen = undefined; });

/* ---------------- stops ---------------- */
const STOPS3D = {list:null, from:null, n:0};
function partsGeometry(parts){                              // [geometry, colour] -> one geometry with colours
  const pos = [], nor = [], col = [];
  for (const [g0, c] of parts){
    const g = g0.index ? g0.toNonIndexed() : g0, rgb = new THREE.Color(c);
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(rgb.r, rgb.g, rgb.b);
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  m.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return m;
}
const bx = (lx, ly, lz, x, y, z) => new THREE.BoxBufferGeometry(lx, ly, lz).translate(x, y, z + lz/2);
// x = driving direction, y = left; the road or track is on the left of the stop
function shelterParts(x, y, z){
  const out = [[bx(4.6, 1.7, 0.12, x, y, z + 2.45), "#39424c"], [bx(4.4, 1.5, 0.03, x, y, z + 2.57), "#7f8a94"],
               [bx(4.2, 0.05, 1.9, x, y - 0.68, z + 0.35), "#a9c6d2"], [bx(0.05, 1.2, 1.9, x - 2.1, y - 0.1, z + 0.35), "#a9c6d2"],
               [bx(2.6, 0.4, 0.08, x - 0.4, y - 0.42, z + 0.48), "#b98a55"]];
  for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) out.push([bx(0.09, 0.09, 2.45, x + i*2.1, y + j*0.68, z), "#39424c"]);
  return out;
}
function signParts(x, y, z){                                // the round "H": green on yellow
  const disc = (r, t, c) => [new THREE.CylinderBufferGeometry(r, r, t, 18).rotateZ(Math.PI/2).translate(x, y, z + 2.95), c];
  const out = [[bx(0.09, 0.09, 3.0, x, y, z), "#8a949d"], disc(0.44, 0.06, "#1c7a3c"), disc(0.36, 0.08, "#ffd21f"),
               [bx(0.05, 0.62, 0.42, x, y, z + 1.75), "#f4f4ef"]];
  for (const [ly, lz, dy, dz] of [[0.08, 0.40, -0.13, -0.20], [0.08, 0.40, 0.13, -0.20], [0.26, 0.08, 0, -0.04]])
    out.push([bx(0.10, ly, lz, x, y + dy, z + 2.95 + dz), "#1c7a3c"]);
  return out;
}
const STOP_MODELS = {
  shelter: () => partsGeometry(shelterParts(0, 0, 0)),
  pole: () => partsGeometry(signParts(0, 0, 0)),
};
function stopList(){
  // direction of travel at each stop: the first metres of the way to the next one
  const dir = new Map();
  for (const trip of state.data.trips){
    const type = routeOf(trip).type; if (type === 2) continue;
    for (let i = 0; i + 1 < trip.stops.length; i++){
      const s = trip.stops[i]; if (s.border) continue;
      const key = `${s[2].toFixed(5)},${s[3].toFixed(5)}|${s[4]}`;
      if (dir.has(key)) continue;
      const p = secPts(trip, i); if (!p || p.length < 2) continue;
      let k = 1, d = 0; for (; k < p.length; k++){ d = Math.hypot((p[k][0] - p[0][0])*C_KX, (p[k][1] - p[0][1])*C_KY); if (d > 9) break; }
      const q = p[Math.min(k, p.length - 1)]; if (d < 2) continue;
      dir.set(key, {a:Math.atan2((q[1] - p[0][1])*C_KY, (q[0] - p[0][0])*C_KX), x:p[0][0], y:p[0][1], s});
    }
  }
  const out = [], used = new Set();
  for (const [key, D] of dir){
    const e = stopIndex.get(key); if (!e || e.type === 2 || !inCity(e.lon, e.lat)) continue;
    // its fixed place (stops.json): platform, shelters and sign were laid out beside the real street and track
    let f = null, bd = 30; for (const s of PLACES.fit.get(e.name) || []){ const d = Math.hypot((s[1] - D.x)*C_KX, (s[2] - D.y)*C_KY); if (d < bd && Math.cos(s[3]*Math.PI/180 - D.a) > 0.5){ bd = d; f = s; } }
    if (f){ if (used.has(f)) continue; used.add(f); out.push(fixedStop(f)); continue; }
    if (PLACES.fit.has(e.name)) continue;
    const tram = e.type === 0, rx = Math.sin(D.a), ry = -Math.cos(D.a);           // a new stop: only the sign, to the right of the vehicle
    out.push({kind:"pole", a:D.a, X:D.x*C_KX, Y:D.y*C_KY, rx, ry, side:tram ? 1.6 : 3.2, ...mercOrigin(D.x, D.y)});
  }
  return out;
}
function fixedStop([, lon, lat, deg, z, h, rings, shelters, sign, wait]){
  const G = mercOrigin(lon, lat), A = d => d*Math.PI/180, H = z/100 + h/100, at = (x, y) => ({x:G.x + x/100*G.m, y:G.y - y/100*G.m});
  return {kind:"fixed", ...G, a:A(deg), z:z/100, h:h/100, H, m:G.m, sign:at(...sign), shelters:shelters.map(([x, y, d]) => ({...at(x, y), a:A(d)})),
          rings:rings.map(r => { const o = []; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2){ x += r[i]; y += r[i+1]; o.push([x/100, y/100]); } return o; }),
          wait:wait.reduce((o, v, i) => { if (i % 2) o[o.length - 1].push(v/100); else o.push([v/100]); return o; }, [])};
}
// a new stop without a fixed place: the sign on the nearest free spot beside the street, once the streets around it are loaded
function settleStop(s){
  if (s.kind === "fixed" || !CITYLOOK.s.reg) return; const v = streetVer(s.X, s.Y, 60); if (s.sv === v) return; s.sv = v;
  const was = s.x + "" + s.hide; s.hide = true;
  for (let d = s.side; d <= 14; d += 0.4){ const x = s.X + s.rx*d, y = s.Y + s.ry*d; if (segAt(x, y, 0.5, r => isRoad(r) || isTrack(r))) continue; s.hide = false; Object.assign(s, mercOrigin(x/C_KX, y/C_KY)); break; }
  if (was !== s.x + "" + s.hide) CITYLOOK.s.changed = true;                          // people and parked cars follow
}
// all platforms at the stops of trams and buses, one mesh
function stopSlabs(list){
  const O = mercOrigin(12.37, 51.34), pos = [], col = [], TOP = [0.81, 0.795, 0.76], SIDE = [0.60, 0.59, 0.57], LINE = [0.965, 0.955, 0.93];
  const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(...k); };
  for (const s of list){ if (!s.rings?.length) continue; const k = s.m/O.m, X = (s.x - O.x)/O.m, Y = -(s.y - O.y)/O.m, V = s.rings.map(r => r.map(p => new THREE.Vector2(X + p[0]*k, Y + p[1]*k)));
    if (THREE.ShapeUtils.isClockWise(V[0])) V[0].reverse(); for (const h of V.slice(1)) if (!THREE.ShapeUtils.isClockWise(h)) h.reverse();
    const all = V.flat(), z = s.H + 0.03; for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(V[0], V.slice(1))) tri([all[a].x, all[a].y, z], [all[b].x, all[b].y, z], [all[c].x, all[c].y, z], TOP);
    const f = [Math.cos(s.a), Math.sin(s.a)];
    V.forEach((r, n) => r.forEach((p, i) => { const q = r[(i + 1) % r.length], L = Math.hypot(q.x - p.x, q.y - p.y); if (L < 0.02) return; tri([p.x, p.y, s.z - 0.1], [q.x, q.y, s.z - 0.1], [q.x, q.y, z], SIDE); tri([p.x, p.y, s.z - 0.1], [q.x, q.y, z], [p.x, p.y, z], SIDE);
      const d = [(q.x - p.x)/L, (q.y - p.y)/L]; if (n || L < 3 || d[0]*f[0] + d[1]*f[1] > -0.9) return;                       // the white line along the edge where one gets in
      const a = t => [p.x + d[0]*t - d[1]*0.42, p.y + d[1]*t + d[0]*0.42, z + 0.012], b = t => [p.x + d[0]*t - d[1]*0.62, p.y + d[1]*t + d[0]*0.62, z + 0.012]; tri(a(0.6), a(L - 0.6), b(L - 0.6), LINE); tri(a(0.6), b(L - 0.6), b(0.6), LINE); }));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({vertexColors:true, side:THREE.DoubleSide})); m.frustumCulled = false; m.O = O; return m;
}
/* ---------------- S-Bahn platforms above ground: along the real track, beside it where there is room ---------------- */
const PLAT = {list:null, from:null};
function sbahnPlatforms(){
  const seen = new Set(), out = [];
  for (const trip of state.data.trips){
    if (routeOf(trip).type !== 2) continue;
    for (let i = 0; i < trip.stops.length; i++){
      const s = trip.stops[i], key = s[2].toFixed(4) + s[3].toFixed(4) + s[4]; if (s.border || seen.has(key) || TUNNEL_STOPS.has(s[4]) || !inCity(s[2], s[3])) continue; seen.add(key);
      const last = i === trip.stops.length - 1, si = last ? i - 1 : i, seg = tripSeg(trip, si); if (!seg || seg.total < 60) continue;
      const veh = {trip, si, dist:last ? seg.total : 0, type:2}, P = [];
      for (let d = -66; d <= 66; d += 6){ const p = pointOnTrip(veh, d), a = pointOnTrip(veh, d - 3), b = pointOnTrip(veh, d + 3), brg = bearingOf([a.lon, a.lat], [b.lon, b.lat]), h = brg*Math.PI/180; P.push({x:p.lon*SNAP_KX, y:p.lat*SNAP_KY, nx:-Math.cos(h), ny:Math.sin(h), z:tripZ(veh, d, p, brg, "rail")}); }
      // free width on the left (+1) and right (-1): distance to the next track
      const room = sd => { let w = 12; for (const q of [P[2], P[6], P[11], P[16], P[20]]) for (const t of snapAll("rail", q.x + q.nx*sd*6, q.y + q.ny*sd*6, 7)){ const u = sd*((t.x - q.x)*q.nx + (t.y - q.y)*q.ny); if (u > 1.2) w = Math.min(w, u); } return w; };
      const wl = room(1), wr = room(-1), fits = w => w >= 12 ? 4 : w - 3.3, l = fits(wl), r = fits(wr), sd = r >= 2.6 && (wr < 12 || l < 2.6 || wl >= 12) ? -1 : l >= 2.6 ? 1 : 0; if (!sd) continue;
      const w = Math.min(8, sd > 0 ? l : r), m = P[11], cx = m.x + m.nx*sd*(1.65 + w/2), cy = m.y + m.ny*sd*(1.65 + w/2);
      if (out.some(o => Math.hypot(o.cx - cx, o.cy - cy) < 45 && Math.abs((o.cx - cx)*m.nx + (o.cy - cy)*m.ny) < (o.w + w)/2 + 0.5)) continue;      // the other direction shares it
      out.push({P, sd, w, cx, cy, name:s[4].replace(/^S-Bf\. /, "")});
    }
  }
  return out;
}
function platformMesh(pl){
  const pos = [], col = [], quad = (a, b, c, d, k) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) col.push(...k); }, {P, sd, w} = pl;
  const at = (f, y, z) => { const i = Math.max(0, Math.min(P.length - 1.001, f)), k = Math.floor(i), t = i - k, a = P[k], b = P[k+1], m = q => a[q] + (b[q] - a[q])*t; return [m("x") + m("nx")*y*sd - pl.cx, m("y") + m("ny")*y*sd - pl.cy, m("z") + z]; };
  const strip = (f0, f1, y0, z0, y1, z1, k) => quad(at(f0, y0, z0), at(f1, y0, z0), at(f1, y1, z1), at(f0, y1, z1), k), n = P.length - 1, y0 = 1.65, y1 = 1.65 + w, H = 0.92;
  const box = (f0, f1, a, b, z0, z1, k) => { const dk = k.map(v => v*0.8); strip(f0, f1, a, z1, b, z1, k); strip(f0, f1, a, z0, b, z0, dk); strip(f0, f1, a, z0, a, z1, dk); strip(f0, f1, b, z0, b, z1, dk); for (const f of [f0, f1]) quad(at(f, a, z0), at(f, b, z0), at(f, b, z1), at(f, a, z1), dk); };
  for (let i = 0; i < n; i++){ strip(i, i + 1, y0, H, y1, H, [0.74, 0.73, 0.70]); strip(i, i + 1, y0, -0.1, y0, H, [0.52, 0.52, 0.51]); strip(i, i + 1, y1, -0.1, y1, H, [0.52, 0.52, 0.51]); strip(i, i + 1, y0 + 0.7, H + 0.012, y0 + 0.86, H + 0.012, [0.97, 0.97, 0.95]); }
  for (const f of [0, n]) quad(at(f, y0, -0.1), at(f, y1, -0.1), at(f, y1, H), at(f, y0, H), [0.5, 0.5, 0.49]);
  const c = (y0 + y1)/2 + 0.2; box(7.5, 14.5, c - Math.min(1.9, w*0.4), c + Math.min(1.9, w*0.4), H + 3.1, H + 3.25, [0.34, 0.38, 0.42]);             // roof on posts, benches, lamps, the blue name boards
  for (let f = 8; f <= 14; f += 1.5){ box(f - 0.02, f + 0.02, c - 0.08, c + 0.08, H, H + 3.1, [0.45, 0.48, 0.51]); if (f < 13) box(f + 0.5, f + 0.85, c - 0.2, c + 0.25, H + 0.42, H + 0.5, [0.60, 0.42, 0.26]); }
  for (const f of [1.5, 4.5, 17.5, 20.5]) box(f - 0.012, f + 0.012, c - 0.06, c + 0.06, H, H + 4.4, [0.40, 0.43, 0.46]), box(f - 0.02, f + 0.02, c - 0.7, c + 0.7, H + 4.35, H + 4.45, [0.80, 0.81, 0.80]);
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const G = new THREE.Group(), body = new THREE.Mesh(g, PLAT.mat || (PLAT.mat = new THREE.MeshLambertMaterial({vertexColors:true, side:THREE.DoubleSide}))); body.frustumCulled = false; G.add(body);
  const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 160; const x = cv.getContext("2d"); x.fillStyle = "#14328c"; x.fillRect(0, 0, 1024, 160); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; let px = 96; do x.font = `700 ${px}px Inter, Arial, sans-serif`; while (x.measureText(pl.name).width > 960 && (px -= 4) > 30); x.fillText(pl.name, 512, 84);
  const sp = [], uv = []; for (const f of [3, 11, 19]) for (const s of [1, -1]){ const y = c + s*0.06, a = at(f - 0.32, y, H + 2.2), b = at(f + 0.32, y, H + 2.2), fl = s*sd > 0; for (const [e, u, up] of [[a, 0, 0], [b, 1, 0], [b, 1, 1], [a, 0, 0], [b, 1, 1], [a, 0, 1]]){ sp.push(e[0], e[1], e[2] + up*0.6); uv.push(fl ? 1 - u : u, up); } }
  const g2 = new THREE.BufferGeometry(); g2.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3)); g2.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); const sm = new THREE.Mesh(g2, new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(cv), side:THREE.DoubleSide})); sm.frustumCulled = false; G.add(sm);
  return G;
}
// mapped platforms (bridges.json, b 13): their real outline at the height of the track; the name comes from the nearest stop
function mappedPlatforms(){
  const names = []; for (const e of stopIndex.values()) if (e.type === 2 && !TUNNEL_STOPS.has(e.name)) names.push([...brXY(e.lon, e.lat), e.name.replace(/^S-Bf\. /, "")]);
  return BRIDGES.items.filter(it => it.b === 13).map(it => {
    const n = it.p.length; let cx = 0, cy = 0; for (const p of it.p){ cx += p[0]/n; cy += p[1]/n; }
    let sxx = 0, syy = 0, sxy = 0; it.p.forEach((p, i) => { const q = it.p[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]), x = (p[0] + q[0])/2 - cx, y = (p[1] + q[1])/2 - cy; sxx += x*x*L; syy += y*y*L; sxy += x*y*L; });
    let name = null, bd = 170; for (const [x, y, t] of names){ const d = Math.min(...it.p.map(p => Math.hypot(p[0] - x, p[1] - y))); if (d < bd){ bd = d; name = t; } }
    const O = BRIDGES.O, G = {x:O.x + cx*O.m, y:O.y - cy*O.m, m:O.m}, lon = G.x*360 - 180, lat = Math.atan(Math.sinh(Math.PI*(1 - 2*G.y)))*180/Math.PI;
    return {it, G, cx:lon*SNAP_KX, cy:lat*SNAP_KY, ox:cx, oy:cy, a:Math.atan2(2*sxy, sxx - syy)/2, name};
  });
}
function mappedMesh(pl){
  const H = 0.92, pos = [], col = [], P = pl.it.p.map(p => [p[0] - pl.ox, p[1] - pl.oy, p[2]]), n = P.length, c = Math.cos(pl.a), s = Math.sin(pl.a), Q = P.map(p => [p[0]*c + p[1]*s, p[1]*c - p[0]*s, p[2]]);
  const tri = (a, b, d, k) => { pos.push(...a, ...b, ...d); for (let i = 0; i < 3; i++) col.push(...k); }, quad = (a, b, d, e, k) => { tri(a, b, d, k); tri(a, d, e, k); }, up = (p, h) => [p[0], p[1], p[2] + h];
  for (let i = 0; i < pl.it.t.length; i += 3) tri(up(P[pl.it.t[i]], H), up(P[pl.it.t[i+1]], H), up(P[pl.it.t[i+2]], H), [0.74, 0.73, 0.70]);
  const ccw = P.reduce((A, p, i) => { const q = P[(i + 1) % n]; return A + p[0]*q[1] - q[0]*p[1]; }, 0) > 0 ? 1 : -1;
  P.forEach((p, i) => { const q = P[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 0.05) return; quad(up(p, -0.3), up(q, -0.3), up(q, H), up(p, H), [0.52, 0.52, 0.51]);
    const nx = -(q[1] - p[1])/L*ccw, ny = (q[0] - p[0])/L*ccw, mx = (p[0] + q[0])/2 + pl.ox, my = (p[1] + q[1])/2 + pl.oy, O = BRIDGES.O;      // the white line along every edge with a track beside it
    const lon = (O.x + mx*O.m)*360 - 180, lat = Math.atan(Math.sinh(Math.PI*(1 - 2*(O.y - my*O.m))))*180/Math.PI;
    if(L<.4||!snapAll("rail",lon*SNAP_KX,lat*SNAP_KY,2.85).length)return;
    const edge=(t,d,h)=>[p[0]+(q[0]-p[0])*t+nx*d,p[1]+(q[1]-p[1])*t+ny*d,p[2]+(q[2]-p[2])*t+H+h];
    const band=(d0,d1,h,k)=>quad(edge(0,d0,h),edge(1,d0,h),edge(1,d1,h),edge(0,d1,h),k);
    // Precast coping, dark joint and inset tactile ribs facing the rails.
    quad(edge(0,0,-.17),edge(1,0,-.17),edge(1,0,-.02),edge(0,0,-.02),[.34,.35,.37]);
    band(.01,.29,.012,[.86,.85,.82]);
    band(.29,.32,.012,[.43,.44,.44]);
    band(.66,.95,.014,[.96,.955,.92]);
    for(let d=.7;d<.95;d+=.05)band(d,d+.013,.018,[.72,.72,.69]);
  });
  // the middle line and the width, measured across at any place
  const U = Q.map(q => q[0]), u0 = Math.min(...U), u1 = Math.max(...U), len = u1 - u0;
  const at = u => { const V = []; let z = 0; Q.forEach((p, i) => { const q = Q[(i + 1) % n]; if ((p[0] > u) !== (q[0] > u)){ const t = (u - p[0])/(q[0] - p[0]); V.push(p[1] + (q[1] - p[1])*t); z = p[2] + (q[2] - p[2])*t; } }); V.sort((a, b) => a - b); return V.length < 2 ? null : {v:(V[0] + V[1])/2, w:V[1] - V[0], z}; };
  const W = (u, v, h) => [u*c - v*s, u*s + v*c, h];
  const box = (a0, a1, b0, b1, z0, z1, k) => { const dk = k.map(v => v*0.8); quad(W(a0, b0, z1), W(a1, b0, z1), W(a1, b1, z1), W(a0, b1, z1), k); quad(W(a0, b0, z0), W(a1, b0, z0), W(a1, b1, z0), W(a0, b1, z0), dk);
    for (const [x0, y0, x1, y1] of [[a0, b0, a1, b0], [a1, b0, a1, b1], [a1, b1, a0, b1], [a0, b1, a0, b0]]) quad(W(x0, y0, z0), W(x1, y1, z0), W(x1, y1, z1), W(x0, y0, z1), dk); };
  // lamps and name boards stand beside stairs and footbridges, not in them
  const inWay = (u, v) => { const x = u*c - v*s + pl.ox, y = u*s + v*c + pl.oy; return (BRIDGES.grid.get(Math.floor(x/BR_G) + "," + Math.floor(y/BR_G)) || []).some(e => { if (e.k !== "path" || !e.prof) return false; const t = Math.max(0, Math.min(e.len, (x - e.ax)*e.dx + (y - e.ay)*e.dy)); return Math.hypot(e.ax + e.dx*t - x, e.ay + e.dy*t - y) < 1.9; }); };
  const clear = (u, half) => { for (const d of [0, 4, -4, 7, -7, 10, -10]){ const m = u + d > u0 + 2 && u + d < u1 - 2 && at(u + d); if (m && m.w > 1.2 && ![-half, 0, half].some(e => inWay(u + d + e, m.v))) return [u + d, m]; } return null; };
  const mid = (u0 + u1)/2, sg = [], roofs = [];          // roofs only where the surface scan shows one (stops.json)
  for (const r of PLACES.roofs){ const q = [1, 3, 5, 7].map(i => { const [x, y] = brXY(r[i]/1e6, r[i+1]/1e6), X = x - pl.ox, Y = y - pl.oy; return [X*c + Y*s, Y*c - X*s]; }), U0 = Math.min(...q.map(p => p[0])), U1 = Math.max(...q.map(p => p[0])), V0 = Math.min(...q.map(p => p[1])), V1 = Math.max(...q.map(p => p[1])), m = at((U0 + U1)/2); if (m && Math.abs((V0 + V1)/2 - m.v) < m.w/2) roofs.push([U0, U1, V0, V1, r[0]/100, m]); }
  // Follow the measured platform instead of extending a rectangular shelter
  // past the end or over adjacent rails. Each bay has its own bearing heights.
  const steel=[.28,.34,.39], edgeColour=[.76,.78,.79], timber=[.63,.43,.27];
  for(const [a,b,v0,v1,h] of roofs){
    const from=Math.max(u0+.3,a),to=Math.min(b,u1-.3);
    if(to-from<1.6)continue;
    const N=Math.ceil((to-from)/7),w=(to-from)/N;
    for(let k=0;k<N;k++){
      const u=from+k*w,end=u+w,sections=[at(u),at(u+w/2),at(end)];
      if(sections.some(m=>!m))continue;
      const lo=Math.max(v0,...sections.map(m=>m.v-m.w/2+.24));
      const hi=Math.min(v1,...sections.map(m=>m.v+m.w/2-.24));
      if(hi-lo<1.15)continue;
      const v=(lo+hi)/2,z=sections[1].z+H,top=z+h;
      box(u,end,lo,hi,top-.17,top,steel);
      for(const y of [lo,hi-.07])box(u,end,y,y+.07,top-.24,top+.035,edgeColour);
      for(const x of [u+.35,end-.35]){
        const ground=at(x);
        if(!ground||inWay(x,v)||Math.abs(v-ground.v)>ground.w/2-.65)continue;
        box(x-.095,x+.095,v-.095,v+.095,ground.z+H,top-.21,steel);
        box(x-.09,x+.09,lo+.18,hi-.18,top-.34,top-.165,steel);
        box(x-.16,x+.16,v-.16,v+.16,ground.z+H,ground.z+H+.22,edgeColour);
      }
      const m=(u+end)/2;
      if(w>4&&hi-lo>2.3&&![-1,0,1].some(e=>inWay(m+e,v))){
        for(const x of [m-.72,m+.72])box(x-.045,x+.045,v-.2,v+.2,z,z+.43,steel);
        for(let i=0;i<4;i++)box(m-1,m+1,v-.24+i*.12,v-.135+i*.12,z+.42,z+.49,timber);
      }
    }
  }
  for (let q = u0 + 6; q < u1 - 4; q += 24){ const f = clear(q, 0); if (!f) continue; const [u, m] = f; if (roofs.some(r => u > r[0] - 1 && u < r[1] + 1)) continue; const b = m.z + H; box(u - 0.06, u + 0.06, m.v - 0.06, m.v + 0.06, b, b + 4.4, [0.40, 0.43, 0.46]); box(u - 0.1, u + 0.1, m.v - 0.6, m.v + 0.6, b + 4.35, b + 4.45, [0.80, 0.81, 0.80]); }
  for (const f of [0.14, 0.5, 0.86]){ const k = clear(u0 + len*f + (f === 0.5 ? 3.6 : 0), 1.7); if(k){
    const [u,m]=k;
    if(!pl.name||m.w<2.1||[-1.85,1.85].some(e=>{const x=at(u+e);return !x||Math.abs(x.v-m.v)>x.w/2-.45}))continue;
    sg.push(k);
    for(const x of [u-1.6,u+1.6])box(x-.045,x+.045,m.v-.045,m.v+.045,at(x).z+H,m.z+H+2.25,steel);
    box(u-1.92,u+1.92,m.v-.05,m.v+.05,m.z+H+2.18,m.z+H+2.82,[.07,.15,.35]);
  } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const G = new THREE.Group(), body = new THREE.Mesh(g, PLAT.mat || (PLAT.mat = new THREE.MeshLambertMaterial({vertexColors:true, side:THREE.DoubleSide}))); body.frustumCulled = false; G.add(body);
  if (pl.name && sg.length){
    const sp = [], uv = []; for (const [u, m] of sg) for (const f of [1, -1]){ const y = m.v + f*0.06, z = m.z + H + 2.2; for (const [e, t, h] of [[-1.9, 0, 0], [1.9, 1, 0], [1.9, 1, 1], [-1.9, 0, 0], [1.9, 1, 1], [-1.9, 0, 1]]){ sp.push(...W(u + e, y, z + h*0.6)); uv.push(f > 0 ? 1 - t : t, h); } }
    const g2 = new THREE.BufferGeometry(); g2.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3)); g2.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); const sm = new THREE.Mesh(g2, new THREE.MeshBasicMaterial({map:nameBoard(pl.name), side:THREE.DoubleSide})); sm.frustumCulled = false; G.add(sm); }
  return G;
}
function nameBoard(name){
  const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 160; const x = cv.getContext("2d"); x.fillStyle = "#14328c"; x.fillRect(0, 0, 1024, 160); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; let px = 96; do x.font = `700 ${px}px Inter, Arial, sans-serif`; while (x.measureText(name).width > 960 && (px -= 4) > 30); x.fillText(name, 512, 84);
  return new THREE.CanvasTexture(cv);
}
function placePlatforms(L, o, m0){
  const on = map.getZoom() >= 15 && state.data && SNAP.ready && BRIDGES.O && stopIndex.size;
  if (on && PLAT.from !== state.data){ for (const p of PLAT.list || []) if (p.mesh) L.scene.remove(p.mesh); PLAT.from = state.data; const M = mappedPlatforms(); PLAT.list = [...M, ...sbahnPlatforms().filter(p => !M.some(q => Math.hypot(q.cx - p.cx, q.cy - p.cy) < 260))]; }
  for (const p of PLAT.list || []){
    const G = p.G || (p.G = mercOrigin(p.cx/SNAP_KX, p.cy/SNAP_KY)), x = (G.x - o.x)/m0, y = -(G.y - o.y)/m0, near = on && x*x + y*y < 1800*1800;
    if (near && !p.mesh){ p.mesh = p.it ? mappedMesh(p) : platformMesh(p); L.scene.add(p.mesh); }
    if (p.mesh){ p.mesh.visible = near; if (near){ p.mesh.position.set(x, y, 0.03); p.mesh.scale.setScalar(G.m/m0); } }
  }
}
/* ---------------- the ground around cuttings ----------------
   The flat map does not hide what lies below it. So near every cutting an invisible sheet at street level hides
   whatever is below, except through the openings themselves (marked in the stencil, bit 128). */
function placeGround(L, o, m0){
  if (typeof BRIDGES === "undefined" || !BRIDGES.O) return;
  if (!L.ground){
    // in squares of 2 km, so that only those in the picture are drawn
    const open = new Map(), cells = new Set(), S = 50, list = (M, a, b) => { const k = Math.floor(a/S) + "," + Math.floor(b/S); let l = M.get(k); if (!l) M.set(k, l = []); return l; };
    for (const it of BRIDGES.items){
      if (it.b !== 11 || !it.p.some(q => q[2] < -0.05)) continue;
      for (let i = 0; i < it.t.length; i += 3){
        if (![0, 1, 2].some(k => it.p[it.t[i+k]][2] < -0.05)) continue;
        const T = [0, 1, 2].map(k => it.xy[it.t[i+k]]), l = list(open, T[0][0]/40, T[0][1]/40); for (const q of T) l.push(q[0], q[1], 0);
        const X = T.map(q => q[0]), Y = T.map(q => q[1]); for (let a = Math.floor(Math.min(...X)/40) - 1; a <= Math.floor(Math.max(...X)/40) + 1; a++) for (let b = Math.floor(Math.min(...Y)/40) - 1; b <= Math.floor(Math.max(...Y)/40) + 1; b++) cells.add(a + "," + b);
      }
    }
    const lids = new Map(); for (const c of cells){ const [i, j] = c.split(",").map(Number), x = i*40, y = j*40, lid = list(lids, i, j); for (const [u, v] of [[0, 0], [40, 0], [40, 40], [0, 0], [40, 40], [0, 40]]) lid.push(x + u, y + v, -0.04); }
    const geo = a => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(a, 3)); return g; }, base = {colorWrite:false, side:THREE.DoubleSide, stencilWrite:true, stencilWriteMask:128, stencilFuncMask:128};
    L.ground = new THREE.Group(); L.ground.matrixAutoUpdate = false; L.scene.add(L.ground);
    const m = (geos, order, opt) => { const mat = new THREE.MeshBasicMaterial({...base, ...opt}); for (const g of geos){ const q = new THREE.Mesh(g, mat); q.matrixAutoUpdate = false; q.renderOrder = order; L.ground.add(q); } }, g1 = [...lids.values()].map(geo);
    m(g1, -30, {depthTest:false, depthWrite:false, stencilRef:0, stencilFunc:THREE.AlwaysStencilFunc, stencilZPass:THREE.ReplaceStencilOp});
    m([...open.values()].map(geo), -29, {depthTest:false, depthWrite:false, stencilRef:128, stencilFunc:THREE.AlwaysStencilFunc, stencilZPass:THREE.ReplaceStencilOp});
    m(g1, -28, {depthTest:true, depthWrite:true, stencilRef:128, stencilFunc:THREE.NotEqualStencilFunc, polygonOffset:true, polygonOffsetFactor:1, polygonOffsetUnits:2});
  }
  const O = BRIDGES.O, k = O.m/m0, on = map.getZoom() >= 14.6 && state.opts.buildings3d !== false;
  L.ground.visible = on; L.ground.matrix.makeScale(k, k, k).setPosition((O.x - o.x)/m0, -(O.y - o.y)/m0, 0);
}
function placeStops3D(L, o, m0){
  if (!L.stops3d){
    L.stops3d = {}; const mat = new THREE.MeshLambertMaterial({vertexColors:true});
    for (const [k, f] of Object.entries(STOP_MODELS)){
      const m = new THREE.InstancedMesh(f(), mat, 160); m.frustumCulled = false; m.count = 0; L.scene.add(m); L.stops3d[k] = m;
    }
    L.stopTmp = {m:new THREE.Matrix4(), q:new THREE.Quaternion(), v:new THREE.Vector3(), s:new THREE.Vector3(), z:new THREE.Vector3(0, 0, 1)};
  }
  const n = {shelter:0, pole:0}, on = map.getZoom() >= 15.4 && state.data && stopIndex.size;
  if (on){
    if (STOPS3D.from !== state.data && PLACES.ready){ STOPS3D.from = state.data; STOPS3D.list = stopList(); if (L.slabs){ L.scene.remove(L.slabs); L.slabs.geometry.dispose(); } L.scene.add(L.slabs = stopSlabs(STOPS3D.list)); }
    const T = L.stopTmp, R = phoneish() ? 900 : 1500;
    const put = (kind, p, a, z, k) => { if (n[kind] >= 160) return; T.q.setFromAxisAngle(T.z, a); T.v.set((p.x - o.x)/m0, -(p.y - o.y)/m0, z); T.s.set(k, k, k); L.stops3d[kind].setMatrixAt(n[kind]++, T.m.compose(T.v, T.q, T.s)); };
    for (const s of STOPS3D.list || []){
      const x = (s.x - o.x)/m0, y = -(s.y - o.y)/m0, k = s.m/m0; if (x*x + y*y > R*R) continue;
      if (s.kind === "fixed"){ put("pole", s.sign, s.a, s.H + 0.03, k); for (const q of s.shelters) put("shelter", q, q.a, s.H + 0.03, k); continue; }
      settleStop(s); if (!s.hide) put("pole", s, s.a, 0.1, k);
    }
  }
  if (L.slabs){ const O = L.slabs.O, k = O.m/m0; L.slabs.visible = !!on; L.slabs.position.set((O.x - o.x)/m0, -(O.y - o.y)/m0, 0); L.slabs.scale.setScalar(k); }
  placePlatforms(L, o, m0);
  for (const k in n){ L.stops3d[k].count = n[k]; L.stops3d[k].instanceMatrix.needsUpdate = true; }
}

/* ---------------- adding the water layer (called from addMapLayers) ---------------- */
function sceneAddLayers(waterBefore){
  if (!CITYLOOK.on || vectorSrc !== "openmaptiles") return;
  WATER.dirty = true;
  if (!map.getLayer("water-3d")) map.addLayer(waterLayer, waterBefore);
}
