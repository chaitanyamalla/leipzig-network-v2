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
const WATER = {dirty:true, at:0, minZ:14, depth:1.7, G:null};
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
function waterGeometry(){
  const G = WATER.G, top = [], wall = [], foam = [], D = WATER.depth, seen = new Set();
  for (const f of map.querySourceFeatures(vectorSrc, {sourceLayer:"water"})){
    if (f.properties?.brunnel === "tunnel" || f.properties?.class === "swimming_pool") continue;
    for (const poly of polysOf(f.geometry)){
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
      for (const {ll, xy} of rings) for (let i = 0; i < xy.length; i++){
        const j = (i + 1) % xy.length;
        if (tileCut(ll[i], ll[j])) continue;
        const a = xy[i], b = xy[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.05) continue;
        // the bank, seen from the water side
        wall.push(b[0], b[1], 0, a[0], a[1], 0, a[0], a[1], -D, b[0], b[1], 0, a[0], a[1], -D, b[0], b[1], -D);
        const nx = -(b[1] - a[1])/L*1.6, ny = (b[0] - a[0])/L*1.6;
        for (const [p, e] of [[a, 1], [b, 1], [[b[0] + nx, b[1] + ny], 0], [a, 1], [[b[0] + nx, b[1] + ny], 0], [[a[0] + nx, a[1] + ny], 0]])
          foam.push(p[0], p[1], e);
      }
    }
  }
  return {top, wall, foam};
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
        float broad = wn(p*0.018 + uT*0.01);                       // calm and ruffled areas
        vec3 c = uDeep*(0.88 + 0.26*broad + 0.30*(h - 0.5)*fade);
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
      fragmentShader:`varying float vE; varying vec2 vQ; uniform vec2 uOff; uniform float uT; uniform vec3 uHor;
        ${WATER_NOISE}
        void main(){ float w = 0.5 + 0.5*wn((vQ + uOff)*0.8 + uT*0.3); gl_FragColor = vec4(uHor, smoothstep(0.15, 1.0, vE*w)*0.55); }`}));
    this.bank = new THREE.Mesh(empty(), new THREE.ShaderMaterial({...base, side:THREE.FrontSide, uniforms:U, vertexShader:vs, fragmentShader:`
        varying vec3 vP; uniform vec3 uBank; uniform float uZ;
        void main(){ float k = clamp(1.0 - vP.z/uZ, 0.0, 1.0);
          gl_FragColor = vec4(uBank*(0.58 + 0.34*k)*(k > 0.86 ? 1.14 : 1.0), 1.0); }`}));
    [this.mask, this.surf, this.foam, this.bank].forEach((o, i) => { o.renderOrder = i; o.frustumCulled = false; o.matrixAutoUpdate = false; this.scene.add(o); });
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
      for (const [mesh, arr] of [[this.mask, g.top], [this.bank, g.wall], [this.foam, g.foam]]){
        mesh.geometry.dispose(); mesh.geometry = new THREE.BufferGeometry();
        mesh.geometry.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      }
    } else if (WATER.dirty) setTimeout(() => map.triggerRepaint(), 720);
    if (!this.mask.geometry.attributes.position?.count) return;
    for (const mesh of [this.mask, this.bank, this.foam]) mesh.matrix.makeScale(k, k, k).setPosition(gx, gy, 0);
    this.surf.matrix.makeScale(16000, 16000, 1).setPosition(0, 0, -WATER.depth);
    // camera position in metres around the map centre
    const tr = map.transform, ppm = 512*2**z/(40075016*Math.cos(c.lat*Math.PI/180));
    const d = (tr.cameraToCenterDistance || 1000)/ppm, p = map.getPitch()*Math.PI/180, b = map.getBearing()*Math.PI/180, U = this.u;
    U.uCam.value.set(-Math.sin(b)*Math.sin(p)*d, -Math.cos(b)*Math.sin(p)*d, Math.cos(p)*d);
    U.uOff.value.set(-gx, -gy);
    U.uT.value = (now/1000) % 3600;
    const a = atm.az*Math.PI/180, e = Math.max(atm.alt, 6)*Math.PI/180, day = atm.day, gold = atm.golden, wet = atm.wet || 0;
    U.uSun.value.set(Math.sin(a)*Math.cos(e), Math.cos(a)*Math.cos(e), Math.sin(e));
    const set = (u, day3, gold3, night3) => u.value.setRGB(...mixRGB(mixRGB(mixRGB(day3, gold3, gold), [0.45, 0.50, 0.55], wet*0.6), night3, 1 - day));
    set(U.uDeep, [0.16, 0.44, 0.56], [0.24, 0.37, 0.47], [0.07, 0.13, 0.24]);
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
  tram: () => partsGeometry([[bx(30, 2.3, 0.24, 0, -1.15, 0), "#cfcbc2"], [bx(30, 0.28, 0.02, 0, -0.42, 0.24), "#f6f4ee"], [bx(30, 0.14, 0.02, 0, -0.07, 0.24), "#8d8f90"],
                             ...shelterParts(-3, -1.35, 0.24), ...shelterParts(6, -1.35, 0.24), ...signParts(13.6, -1.2, 0.24)]),
  bus:  () => partsGeometry([[bx(13, 2.2, 0.17, 0, -1.1, 0), "#d3cec4"], [bx(13, 0.25, 0.02, 0, -0.35, 0.17), "#f6f4ee"],
                             ...shelterParts(-1.5, -1.3, 0.17), ...signParts(5.4, -0.9, 0.17)]),
  pole: () => partsGeometry(signParts(0, -0.6, 0.1)),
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
  const out = [];
  for (const [key, D] of dir){
    const e = stopIndex.get(key); if (!e || e.type === 2 || !inCity(e.lon, e.lat)) continue;
    const tram = e.type === 0, rx = Math.sin(D.a), ry = -Math.cos(D.a);           // to the right of the vehicle
    // beside the track or lane: at the mapped platform when it lies there, otherwise right next to the vehicle
    const off = (D.s[2] - D.x)*C_KX*rx + (D.s[3] - D.y)*C_KY*ry, side = tram ? clamp(off, 1.6, 3.2) : clamp(off, 3.2, 7);
    out.push({kind:tram ? "tram" : e.deps.length > 70 ? "bus" : "pole", a:D.a,
              ...mercOrigin(D.x + rx*side/C_KX, D.y + ry*side/C_KY)});
  }
  // one platform per place (several entries can describe the same one)
  const kept = [];
  for (const s of out.sort((a, b) => (a.kind === "tram" ? 0 : 1) - (b.kind === "tram" ? 0 : 1)))
    if (!kept.some(k => Math.abs(k.x - s.x) < 2*18*s.m && Math.hypot(k.x - s.x, k.y - s.y) < (k.kind === "tram" && s.kind === "tram" ? 14 : 18)*s.m
                        && Math.cos(k.a - s.a) > 0.3)) kept.push(s);
  return kept;
}
function placeStops3D(L, o, m0){
  if (!L.stops3d){
    L.stops3d = {}; const mat = new THREE.MeshLambertMaterial({vertexColors:true});
    for (const [k, f] of Object.entries(STOP_MODELS)){
      const m = new THREE.InstancedMesh(f(), mat, 160); m.frustumCulled = false; m.count = 0; L.scene.add(m); L.stops3d[k] = m;
    }
    L.stopTmp = {m:new THREE.Matrix4(), q:new THREE.Quaternion(), v:new THREE.Vector3(), s:new THREE.Vector3(), z:new THREE.Vector3(0, 0, 1)};
  }
  const n = {tram:0, bus:0, pole:0}, on = map.getZoom() >= 15.4 && state.opts.stops && state.data && stopIndex.size;
  if (on){
    if (STOPS3D.from !== state.data){ STOPS3D.from = state.data; STOPS3D.list = stopList(); }
    const T = L.stopTmp, R = phoneish() ? 900 : 1500;
    for (const s of STOPS3D.list){
      const x = (s.x - o.x)/m0, y = -(s.y - o.y)/m0;
      if (x*x + y*y > R*R || n[s.kind] >= 160) continue;
      const k = s.m/m0; T.q.setFromAxisAngle(T.z, s.a); T.v.set(x, y, 0.1); T.s.set(k, k, k);
      L.stops3d[s.kind].setMatrixAt(n[s.kind]++, T.m.compose(T.v, T.q, T.s));
    }
  }
  for (const k in n){ L.stops3d[k].count = n[k]; L.stops3d[k].instanceMatrix.needsUpdate = true; }
}

/* ---------------- adding the water layer (called from addMapLayers) ---------------- */
function sceneAddLayers(waterBefore){
  if (!CITYLOOK.on || vectorSrc !== "openmaptiles") return;
  WATER.dirty = true;
  if (!map.getLayer("water-3d")) map.addLayer(waterLayer, waterBefore);
}
