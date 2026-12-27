/* 3D models of the vehicles and people (metres, x = forward, y = left, z = up):
   - trams, buses and S-Bahn trains with sloped noses, a dark window band, bogies, roof equipment and lights
   - rounded cars (hatchback, saloon, van) for the traffic and the garage
   - people with real proportions; the ones on the pavement swing arms and legs in the shader
   - the inside of trams, buses and trains for the ride view (explore3d.js)
   Uses C, MODELS, buildCar, vehicle, windowSpans of the main page and withFog of city3d.js. */
"use strict";
Object.assign(C, {blue:[0.10,0.27,0.52], yellowD:[0.90,0.70,0], tyre:[0.08,0.08,0.09], metal:[0.52,0.55,0.58], lamp:[1,0.96,0.82], red:[0.72,0.08,0.08],
                  amber:[1,0.70,0.12], bellows:[0.20,0.21,0.23]});

/* ---------------- helpers ---------------- */
const G3 = {
  box:(lx, ly, lz, x, y, z) => new THREE.BoxBufferGeometry(lx, ly, lz).translate(x, y, z),
  wheel:(r, w, x, y, z = r, n = 16) => new THREE.CylinderBufferGeometry(r, r, w, n).translate(x, y, z),           // axis along y
  disc:(r, w, x, y, z, n = 12) => new THREE.CylinderBufferGeometry(r, r, w, n).rotateZ(Math.PI/2).translate(x, y, z),   // axis along x
  ball:(r, x, y, z, sx = 1, sy = 1, sz = 1) => new THREE.SphereBufferGeometry(r, 12, 9).scale(sx, sy, sz).translate(x, y, z),
  // a tapered limb with round ends, hanging down from 0 to -len
  limb(r0, r1, len, sy = 1){
    const p = [], n = 4;
    for (let i = 0; i <= n; i++){ const a = i/n*Math.PI/2; p.push(new THREE.Vector2(Math.sin(a)*r0, r0*0.8*Math.cos(a))); }
    for (let i = 0; i <= n; i++){ const a = i/n*Math.PI/2; p.push(new THREE.Vector2(Math.cos(a)*r1, -len - r1*0.8*Math.sin(a))); }
    return new THREE.LatheBufferGeometry(p.reverse(), 10).rotateX(Math.PI/2).scale(1, sy, 1);
  },
};
// merge [geometry, colour, extra?] into one geometry; extra fills the named attribute (for example "paint")
function mergeParts(parts, attr){
  const pos = [], nor = [], col = [], ex = [];
  for (const [g0, c, e] of parts){
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, own = g.attributes.color;
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
    for (let i = 0; i < n; i++){ if (own) col.push(own.array[3*i], own.array[3*i+1], own.array[3*i+2]); else col.push(...c); if (attr) ex.push(e || 0); }
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  m.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  if (attr) m.setAttribute(attr, new THREE.Float32BufferAttribute(ex, 1));
  return m;
}

/* ---------------- lacquer and glass: the sky, a skyline and the sun mirrored in trams, buses and trains ---------------- */
const SHINE_U = {uEye:{value:new THREE.Vector3(0, 0, 100)}, uSunD:{value:new THREE.Vector3(0, 0, 1)}, uSunC:{value:new THREE.Color(1, 1, 1)}, uSkyC:{value:new THREE.Color(0.74, 0.87, 1)}, uLow:{value:new THREE.Color(0.4, 0.4, 0.4)}};
function vehicleShine(mat){
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, SHINE_U);
    sh.vertexShader = "varying vec3 vSn, vSp, vLo;\n" + sh.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
      { vec4 q = vec4(transformed, 1.0); vec3 n = normal;
      #ifdef USE_INSTANCING
        q = instanceMatrix*q; n = mat3(instanceMatrix)*n;
      #endif
        vSp = q.xyz; vSn = n; vLo = transformed; }`);
    sh.fragmentShader = "uniform vec3 uEye, uSunD, uSunC, uSkyC, uLow; varying vec3 vSn, vSp, vLo;\n" + sh.fragmentShader.replace("#include <dithering_fragment>", `#include <dithering_fragment>
      { vec3 N = normalize(vSn), V = normalize(uEye - vSp), c = gl_FragColor.rgb; float nv = dot(N, V); if (nv < 0.0){ N = -N; nv = -nv; }
        vec3 R = reflect(-V, N); float top = max(vColor.r, max(vColor.g, vColor.b)), glass = 1.0 - smoothstep(0.17, 0.23, top);
        c = max(mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 1.18), 0.0)*1.07;                 // fuller colours
        float az = atan(R.y, R.x)*7.0, i = floor(az), h = 0.05 + 0.22*fract(sin(i*12.9898)*43758.5453);      // house fronts mirrored in the windows
        float near_ = 1.0 - smoothstep(0.10, 0.45, fwidth(az)), line = mix(0.12, h, near_*glass);
        vec3 env = mix(uLow, uSkyC*(0.82 + 0.3*clamp(R.z, 0.0, 1.0)), smoothstep(line - 0.03, line + 0.03, R.z));
        float F = pow(1.0 - nv, 5.0), k = clamp(mix(0.09, 0.34, glass) + F*mix(0.35, 0.6, glass), 0.0, 0.8);
        // bands of light across the panes and the paint; they glide along as the vehicle passes the camera
        float side = 1.0 - smoothstep(0.35, 0.8, abs(N.z)), t = fract(vLo.x*0.17 + vLo.z*0.26 + atan(V.y, V.x)*0.9 + 0.13*floor(vLo.x*0.17)), w = clamp(fwidth(vLo.x)*0.17 + fwidth(vLo.z)*0.26, 0.012, 0.3);
        float band = smoothstep(0.10, 0.10 + w, t)*(1.0 - smoothstep(0.34, 0.34 + w, t)) + 0.6*smoothstep(0.42, 0.42 + w, t)*(1.0 - smoothstep(0.49, 0.49 + w, t));
        env += uSkyC*band*side*mix(0.55, 0.9, glass);
        float s = max(dot(R, normalize(uSunD)), 0.0); c = mix(c, env, k) + uSkyC*0.10*smoothstep(0.25, 0.75, N.z)*(1.0 - smoothstep(0.75, 0.97, N.z)) + uSunC*(pow(s, 90.0)*0.9 + pow(s, 14.0)*0.14);
        gl_FragColor.rgb = c; }`);
  };
  mat.customProgramCacheKey = () => "shine"; return mat;
}
const shineInv = new THREE.Matrix4(), shineEye = new THREE.Vector4();
function shineUpdate(L){                                         // once per picture: where the eye is (from the camera matrix), sun and sky
  shineEye.set(0, 0, 1, 0).applyMatrix4(shineInv.copy(L.camera.projectionMatrix).invert());
  if (Math.abs(shineEye.w) > 1e-12) SHINE_U.uEye.value.set(shineEye.x/shineEye.w, shineEye.y/shineEye.w, shineEye.z/shineEye.w);
  const d = 1 - 0.88*atm.night, g = atm.golden*(1 - (atm.wet || 0));
  SHINE_U.uSunD.value.copy(L.sun.position); SHINE_U.uSunC.value.copy(L.sun.color).multiplyScalar(Math.min(1, L.sun.intensity*1.3));
  SHINE_U.uSkyC.value.setRGB((0.74 + 0.22*g)*d, (0.87 - 0.06*g)*d, (1 - 0.18*g)*d); SHINE_U.uLow.value.setRGB(0.34*d, 0.36*d, 0.38*d);
}

/* ---------------- trams, buses, S-Bahn ---------------- */
// slope the front (dir 1) or rear (dir -1): rake(z) metres back, over the last len metres
function rakeEnd(g, L, len, rake, dir = 1){
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++){
    const over = p.getX(i)*dir - (L/2 - len); if (over <= 0) continue;
    p.setX(i, p.getX(i) - dir*rake(p.getZ(i))*Math.min(1, over/len));
  }
  g.computeVertexNormals(); return g;
}
function withParts(g, parts){
  const n = g.attributes.position.count, m = mergeParts([[g], ...parts]);
  m.userData.glass = [...(g.userData.glass || new Array(n).fill(0)), ...new Array(m.attributes.position.count - n).fill(0)];
  return m;
}
const bogie = (x, w = 1.9, r = 0.31, base = 0.9) => [[G3.box(2*base + 0.7, w, 0.26, x, 0, 0.36), C.skirt],
  ...[-1, 1].flatMap(i => [-1, 1].map(j => [G3.wheel(r, 0.14, x + i*base, j*(w/2 - 0.12)), C.metal]))];
const VEH3 = {                       // shared with the interiors: length, width, doors, window band, floor
  tramEnd:{L:9.6, W:2.32, doors:[[1.0, 2.35, 0], [-3.4, -2.05, 0]], from:-4.6, to:3.5, win:1.5, wz:[1.0, 2.35], floor:0.36, ceil:2.62, front:true},
  tramMid:{L:9.4, W:2.32, doors:[[-0.7, 0.7, 0]], from:-4.5, to:4.5, win:1.5, wz:[1.0, 2.35], floor:0.36, ceil:2.62},
  bus:{L:12, W:2.55, doors:[[4.25, 5.4, -1], [-0.6, 0.75, -1], [-4.6, -3.4, -1]], from:-5.5, to:5.3, win:1.45, wz:[0.95, 2.3], floor:0.36, ceil:2.55, front:true, back:true},
  sbEnd:{L:22.5, W:2.95, doors:[[4.6, 5.9, 0], [-7.0, -5.7, 0]], from:-10.7, to:8.0, win:1.7, wz:[1.72, 2.75], floor:0.95, ceil:3.2, front:true},
  sbMid:{L:20, W:2.95, doors:[[5.4, 6.7, 0], [-6.7, -5.4, 0]], from:-9.7, to:9.7, win:1.7, wz:[1.72, 2.75], floor:0.95, ceil:3.2},
};
const veh3 = (key, bands, o) => { const V = VEH3[key]; return vehicle({L:V.L, W:V.W, bands, doors:V.doors, winFrom:V.from, winTo:V.to, win:V.win, winZ:V.wz, body:C.mask, ...o}); };
const TRAM3 = [[0.2, 0.46, C.skirt, 0.05, 0.02], [0.46, 0.62, C.blue, 0, 0], [0.62, 0.96, C.yellow, 0, 0], [0.96, 1.0, C.yellowD, 0, 0, C.mask], [1.0, 2.35, C.mask, 0, 0.02, C.glass],
               [2.35, 2.72, C.yellow, 0.02, 0.05, C.mask], [2.72, 2.95, C.yellow, 0.05, 0.12], [2.95, 3.12, C.roof, 0.12, 0.34]];
MODELS.tramEnd.geo = () => {
  const g = veh3("tramEnd", TRAM3, {rF:0.95, rB:0.12, top:C.roof, noseDepth:1.0, doorCol:C.yellowD, doorZ:[0.46, 2.35]});
  rakeEnd(g, 9.6, 1.9, z => z < 0.9 ? 0.04 + (0.9 - z)*0.14 : (z - 0.9)*0.44);
  return withParts(g, [...bogie(2.9), ...bogie(-2.9), [G3.box(3.6, 1.5, 0.3, -1.6, 0, 3.26), C.sbRoof], [G3.box(1.2, 1.3, 0.24, 1.8, 0, 3.22), C.metal],
    [G3.box(0.06, 1.15, 0.2, 4.02, 0, 2.52), C.amber], [G3.box(0.1, 0.42, 0.13, 4.62, 0.62, 0.8), C.lamp], [G3.box(0.1, 0.42, 0.13, 4.62, -0.62, 0.8), C.lamp],
    [G3.box(0.3, 1.5, 0.14, 4.62, 0, 0.38), C.skirt], [G3.box(0.08, 0.10, 0.34, 3.5, 1.32, 2.0), C.mask], [G3.box(0.08, 0.10, 0.34, 3.5, -1.32, 2.0), C.mask],
    [G3.box(0.05, 0.05, 0.9, 4.28, 0.25, 1.5), C.tyre], [G3.box(4.0, 2.36, 0.05, -1.2, 0, 2.86), C.yellowD]]);
};
MODELS.tramMid.geo = () => withParts(veh3("tramMid", TRAM3.map(b => b.slice(0, 5)), {rF:0.12, rB:0.12, top:C.roof, noseDepth:0, doorCol:C.yellowD, doorZ:[0.46, 2.35]}),
  [...bogie(0, 1.9, 0.31, 0.9), [G3.box(4.4, 1.5, 0.32, 1.6, 0, 3.26), C.sbRoof], [G3.box(1.6, 1.3, 0.2, -3.2, 0, 3.2), C.metal]]);
MODELS.pant.geo = () => {                      // pantograph with two arms up to the wire
  const b = (a, c, t) => { const d = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]), g = new THREE.BoxBufferGeometry(d, t, t); g.rotateY(-Math.atan2(c[2] - a[2], c[0] - a[0])); return g.translate((a[0] + c[0])/2, (a[1] + c[1])/2, (a[2] + c[2])/2); };
  return mergeParts([[b([-0.9, 0.35, 3.3], [0.75, 0.35, 4.25], 0.07), [1,1,1]], [b([-0.9, -0.35, 3.3], [0.75, -0.35, 4.25], 0.07), [1,1,1]], [b([0.75, 0.3, 4.25], [-0.5, 0.3, 5.3], 0.05), [1,1,1]],
    [b([0.75, -0.3, 4.25], [-0.5, -0.3, 5.3], 0.05), [1,1,1]], [G3.box(0.08, 1.5, 0.05, -0.5, 0, 5.34), [1,1,1]], [G3.box(1.2, 1.1, 0.12, -0.7, 0, 3.3), [1,1,1]]]);
};
const BUS3 = [[0.22, 0.46, C.skirt, 0.04, 0.02], [0.46, 0.56, C.blue, 0, 0], [0.56, 0.9, C.yellow, 0, 0], [0.9, 0.95, C.yellowD, 0, 0, C.mask], [0.95, 2.3, C.mask, 0, 0.02, C.glass, C.glass],
              [2.3, 2.62, C.yellow, 0.02, 0.04, C.mask], [2.62, 2.86, C.yellow, 0.04, 0.10], [2.86, 3.0, C.roof, 0.10, 0.30]];
MODELS.bus.geo = () => {
  const g = veh3("bus", BUS3, {rF:0.5, rB:0.3, top:C.roof, noseDepth:0.5, rearDepth:0.3, doorCol:C.yellowD, doorZ:[0.46, 2.3]});
  rakeEnd(g, 12, 0.9, z => z < 0.8 ? (0.8 - z)*0.12 : (z - 0.8)*0.13); rakeEnd(g, 12, 0.6, z => Math.max(0, z - 1)*0.07, -1);
  const parts = [[G3.box(3.2, 1.7, 0.26, -1.8, 0, 3.12), C.roof], [G3.box(1.6, 1.5, 0.2, 2.6, 0, 3.08), C.sbRoof], [G3.box(0.06, 1.6, 0.22, 5.74, 0, 2.46), C.amber],
    [G3.box(0.06, 0.5, 0.18, 5.97, 0.85, 0.7), C.lamp], [G3.box(0.06, 0.5, 0.18, 5.97, -0.85, 0.7), C.lamp], [G3.box(0.06, 0.24, 0.5, -5.98, 1.05, 1.1), C.red], [G3.box(0.06, 0.24, 0.5, -5.98, -1.05, 1.1), C.red],
    [G3.box(0.5, 0.06, 0.05, 6.0, 1.2, 2.5), C.tyre], [G3.box(0.1, 0.24, 0.4, 6.2, 1.3, 2.25), C.tyre], [G3.box(0.5, 0.06, 0.05, 6.0, -1.2, 2.5), C.tyre], [G3.box(0.1, 0.24, 0.4, 6.2, -1.3, 2.25), C.tyre]];
  for (const x of [3.25, -2.65]) for (const s of [-1, 1]) parts.push([G3.wheel(0.58, 0.04, x, s*1.27, 0.5, 20), C.skirt], [G3.wheel(0.48, 0.10, x, s*1.255, 0.48, 18), C.tyre], [G3.wheel(0.26, 0.13, x, s*1.255, 0.48, 12), C.metal]);
  return withParts(g, parts);
};
const SB3 = [[0.35, 0.8, C.skirt, 0.08, 0.03], [0.8, 1.25, C.green, 0, 0, C.green], [1.25, 1.68, C.white, 0, 0, C.green], [1.68, 1.72, C.white, 0, 0, C.mask], [1.72, 2.75, C.mask, 0, 0.03, C.glass], [2.75, 2.95, C.white, 0.03, 0.05, C.mask],
             [2.95, 3.4, C.white, 0.05, 0.12, C.green], [3.4, 3.8, C.sbTop, 0.12, 0.45, C.green]];
MODELS.sbEnd.geo = () => {
  const g = veh3("sbEnd", SB3, {rF:1.25, rB:0.15, top:C.sbTop, noseDepth:2.0, doorCol:C.green, doorZ:[0.8, 2.75]});
  rakeEnd(g, 22.5, 3.0, z => z < 1.2 ? 0.05 + (1.2 - z)*0.25 : (z - 1.2)*0.72);
  return withParts(g, [...bogie(6.6, 2.2, 0.42, 1.2), ...bogie(-8.6, 2.2, 0.42, 1.2), [G3.box(6, 1.9, 0.34, -2.5, 0, 3.98), C.sbRoof], [G3.box(0.1, 0.5, 0.14, 11.08, 0.8, 1.32), C.lamp], [G3.box(0.1, 0.5, 0.14, 11.08, -0.8, 1.32), C.lamp],
    [G3.box(0.08, 1.2, 0.2, 10.0, 0, 2.86), C.amber], [G3.box(0.5, 0.5, 0.3, 11.1, 0, 0.72), C.tyre], [G3.box(9, 1.6, 0.4, -1.2, 0, 0.55), C.skirt]]);
};
MODELS.sbMid.geo = () => withParts(veh3("sbMid", SB3.map(b => b.slice(0, 5)), {rF:0.15, rB:0.15, top:C.sbTop, noseDepth:0, doorCol:C.green, doorZ:[0.8, 2.75]}),
  [...bogie(7.4, 2.2, 0.42, 1.2), ...bogie(-7.4, 2.2, 0.42, 1.2), [G3.box(7, 1.6, 0.4, 0, 0, 0.55), C.skirt]]);

/* ---------------- the line number, lit on the front (and on the far end of trams and trains) ---------------- */
const SIGNS = {tramEnd:[4.17, 2.60, 1.35, 0.44, 90], bus:[5.84, 2.50, 1.7, 0.42, 130], sbEnd:[10.17, 2.98, 1.5, 0.46, 60]};     // x, middle z, width, height, how many at once
const SIGN_TEX = {cv:null, tx:null, at:new Map(), from:null};
function signCell(name){                                             // its place in the picture of all numbers, painted when first needed
  const S = SIGN_TEX; let c = S.at.get(name); if (c !== undefined) return c; if (S.at.size >= 256) return 0;
  c = S.at.size; S.at.set(name, c); const g = S.cv.getContext("2d"), x = (c % 16)*128, y = Math.floor(c/16)*40; g.fillStyle = "#0b0d10"; g.fillRect(x, y, 128, 40); g.fillStyle = "#ffb52e"; g.textAlign = "center"; g.textBaseline = "middle";
  let px = 38; do g.font = `800 ${px}px Inter, Arial, sans-serif`; while (g.measureText(name).width > 118 && (px -= 2) > 12); g.fillText(name, x + 64, y + 21.5); S.tx.needsUpdate = true; return c;
}
function signStart(L){
  const S = SIGN_TEX; if (!S.cv){ S.cv = document.createElement("canvas"); S.cv.width = 2048; S.cv.height = 640; S.tx = new THREE.CanvasTexture(S.cv); S.tx.anisotropy = 4; }
  if (!L.signs){
    const mat = new THREE.MeshBasicMaterial({map:S.tx}); mat.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace("#include <common>", "attribute vec2 cell;\n#include <common>").replace("#include <uv_vertex>", "vUv = (uv + vec2(cell.x, 15.0 - cell.y))/16.0;"); };
    L.signs = {}; for (const [k, [x, z, w, h, cap]] of Object.entries(SIGNS)){
      const g = new THREE.PlaneBufferGeometry(w, h).rotateX(Math.PI/2).rotateZ(Math.PI/2).translate(x, 0, z), a = new THREE.InstancedBufferAttribute(new Float32Array(cap*2), 2); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute("cell", a);
      const m = new THREE.InstancedMesh(g, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.renderOrder = 12; m.count = 0; L.scene.add(m); L.signs[k] = m; }
  }
  for (const k in L.signs) L.signs[k].n = 0;
}
function signPut(L, model, veh, m4){
  const m = L.signs[model]; if (!m || m.n >= SIGNS[model][4]) return; const c = signCell(String(routeOf(veh.trip).name)); m.setMatrixAt(m.n, m4); m.geometry.attributes.cell.setXY(m.n++, c % 16, Math.floor(c/16));
}
function signEnd(L){ for (const k in L.signs){ const m = L.signs[k]; m.count = m.n; m.visible = m.n > 0; if (m.n){ m.instanceMatrix.needsUpdate = true; m.geometry.attributes.cell.needsUpdate = true; } } }

/* ---------------- cars ---------------- */
// a rounded body: cross sections along the car [x, half width, bottom, top]; returns quads with flat shading
function loftGeo(st, inset){
  const pos = [], sec = ([x, w, b, t]) => [[x, -w*0.92, b], [x, -w, b + (t - b)*0.35], [x, -w*0.98, b + (t - b)*0.72], [x, -w*inset, t], [x, w*inset, t], [x, w*0.98, b + (t - b)*0.72], [x, w, b + (t - b)*0.35], [x, w*0.92, b]];
  const Q = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i + 1 < st.length; i++){ const A = sec(st[i]), B = sec(st[i+1]); for (let k = 0; k < 7; k++) Q(A[k], B[k], B[k+1], A[k+1]); }
  const ends = [[sec(st[0]), true], [sec(st[st.length-1]), false]];
  for (const [s, rear] of ends) for (let k = 1; k < 7; k++) pos.push(...s[0], ...(rear ? s[k] : s[k+1]), ...(rear ? s[k+1] : s[k]));
  // the winding above gives inward faces for a rising x: turn all triangles so that normals point outwards
  const g = new THREE.BufferGeometry(); const out = [];
  const cx = (st[0][0] + st[st.length-1][0])/2, cz = st.reduce((s, q) => s + (q[2] + q[3])/2, 0)/st.length;
  for (let i = 0; i < pos.length; i += 9){
    const a = pos.slice(i, i + 3), b = pos.slice(i + 3, i + 6), c = pos.slice(i + 6, i + 9);
    const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]], n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
    const m = [(a[0]+b[0]+c[0])/3 - cx, (a[1]+b[1]+c[1])/3, (a[2]+b[2]+c[2])/3 - cz];
    // compare mostly across the car: along it the body is nearly straight
    out.push(...a, ...(n[0]*m[0]*0.15 + n[1]*m[1] + n[2]*m[2] >= 0 ? [...b, ...c] : [...c, ...b]));
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3)); g.computeVertexNormals(); return g;
}
const CAR_KIND = {
  hatch:{body:[[-2.0, 0.78, 0.34, 0.86], [-1.9, 0.87, 0.26, 0.98], [-1.2, 0.90, 0.22, 1.0], [0.6, 0.90, 0.22, 0.97], [1.35, 0.88, 0.22, 0.90], [1.95, 0.80, 0.26, 0.72], [2.08, 0.66, 0.34, 0.58]],
    cab:[[-1.92, 0.76, 0.96, 1.02], [-1.55, 0.78, 0.96, 1.40], [-0.7, 0.79, 0.96, 1.49], [0.05, 0.78, 0.95, 1.44], [0.95, 0.74, 0.93, 0.97]], roof:[[-1.5, 0.60, 1.40, 1.45], [-0.7, 0.62, 1.48, 1.52], [0.02, 0.59, 1.43, 1.47]], w:[1.28, -1.24], r:0.31, y:0.83, len:2.05},
  saloon:{body:[[-2.35, 0.76, 0.36, 0.86], [-2.24, 0.88, 0.26, 0.96], [-1.3, 0.91, 0.22, 0.99], [0.6, 0.91, 0.22, 0.95], [1.6, 0.89, 0.22, 0.86], [2.22, 0.80, 0.26, 0.70], [2.36, 0.66, 0.34, 0.56]],
    cab:[[-1.75, 0.74, 0.96, 0.99], [-1.0, 0.77, 0.96, 1.38], [-0.4, 0.78, 0.96, 1.44], [0.25, 0.77, 0.94, 1.39], [1.15, 0.72, 0.91, 0.94]], roof:[[-0.98, 0.58, 1.37, 1.41], [-0.4, 0.60, 1.43, 1.47], [0.22, 0.57, 1.38, 1.42]], w:[1.42, -1.4], r:0.32, y:0.85, len:2.33},
  van:{body:[[-2.45, 0.90, 0.36, 1.98], [-2.4, 0.95, 0.28, 2.06], [0.9, 0.96, 0.26, 2.06], [1.15, 0.95, 0.26, 1.95], [1.75, 0.94, 0.26, 1.18], [2.3, 0.88, 0.28, 0.96], [2.46, 0.74, 0.36, 0.74]],
    cab:[[0.35, 0.965, 1.18, 1.72], [1.0, 0.965, 1.18, 1.72], [1.42, 0.955, 1.18, 1.24]], roof:null, w:[1.55, -1.5], r:0.35, y:0.88, len:2.44, shield:true},
  trabi:{body:[[-1.72, 0.66, 0.36, 0.86], [-1.64, 0.73, 0.30, 0.93], [-0.9, 0.75, 0.28, 0.95], [0.6, 0.75, 0.28, 0.93], [1.5, 0.73, 0.30, 0.88], [1.74, 0.68, 0.36, 0.80]],
    cab:[[-1.25, 0.64, 0.92, 0.98], [-0.95, 0.65, 0.92, 1.36], [-0.3, 0.66, 0.92, 1.40], [0.3, 0.65, 0.91, 1.36], [0.72, 0.63, 0.90, 0.95]], roof:[[-1.0, 0.53, 1.35, 1.40], [-0.3, 0.55, 1.39, 1.45], [0.32, 0.52, 1.35, 1.39]], w:[1.12, -1.06], r:0.29, y:0.68, len:1.73},
};
// [geometry, colour, paint] - paint 1: takes the colour of the car
function carParts(kind, roofPaint = 1){
  const K = CAR_KIND[kind], G = [0.16, 0.20, 0.25], out = [[loftGeo(K.body, 0.90), [1, 1, 1], 1], [loftGeo(K.cab, 0.80), G, 0]];
  if (K.roof) out.push([loftGeo(K.roof, 0.86), [1, 1, 1], roofPaint]);
  if (K.shield){ const s = new THREE.BufferGeometry(); s.setAttribute("position", new THREE.Float32BufferAttribute([1.2,-0.8,1.9, 1.76,-0.84,1.24, 1.76,0.84,1.24, 1.2,-0.8,1.9, 1.76,0.84,1.24, 1.2,0.8,1.9], 3)); s.computeVertexNormals(); out.push([s, G, 0]); }
  for (const x of K.w) for (const s of [-1, 1]) out.push([G3.wheel(K.r + 0.05, 0.03, x, s*(K.y + 0.055), K.r + 0.02, 16), [0.05, 0.05, 0.06], 0], [G3.wheel(K.r, 0.2, x, s*(K.y - 0.02), K.r, 14), C.tyre, 0], [G3.wheel(K.r*0.58, 0.22, x, s*(K.y - 0.02), K.r, 10), [0.66, 0.68, 0.70], 0]);
  const e = K.len, z = kind === "van" ? 0.74 : 0.66;
  for (const s of [-1, 1]) out.push([G3.box(0.08, 0.30, 0.13, e - 0.06, s*(K.y - 0.30), z), C.lamp, 0], [G3.box(0.06, 0.24, 0.16, -e + 0.03, s*(K.y - 0.25), 0.78), C.red, 0], [G3.box(0.12, 0.14, 0.10, K.cab[K.cab.length-1][0] - 0.2, s*(K.y + 0.14), 1.0), [0.12, 0.13, 0.14], 0]);
  out.push([G3.box(0.03, 0.46, 0.11, e + 0.01, 0, 0.44), [0.94, 0.94, 0.92], 0], [G3.box(0.03, 0.46, 0.11, -e - 0.01, 0, 0.56), [0.94, 0.94, 0.92], 0], [G3.box(0.05, 1.0, 0.12, e - 0.03, 0, 0.56), [0.10, 0.11, 0.12], 0]);
  return out;
}
const carMerged = kind => mergeParts(carParts(kind), "paint");
// only the painted parts take the colour of the instance
const paintedInstances = (key, extra) => withFog(new THREE.MeshLambertMaterial({vertexColors:true}), sh => {
  sh.vertexShader = "attribute float paint;\n" + sh.vertexShader.replace("#include <color_vertex>", "vColor = color;\n#ifdef USE_INSTANCING_COLOR\nvColor = mix(color, color*instanceColor, paint);\n#endif");
  if (extra) extra(sh);
}, key);

/* ---------------- people ---------------- */
const SKIN = [0.93, 0.76, 0.62], HAIRS = [[0.24,0.16,0.10], [0.12,0.10,0.09], [0.55,0.38,0.20], [0.45,0.24,0.14], [0.62,0.60,0.58]];
// static parts of a body standing on z = 0, 1.76 m tall; jacket parts have paint 1
function torsoParts(o = {}){
  const J = [1, 1, 1], pants = o.pants || [0.20, 0.25, 0.33], hair = o.hair || HAIRS[0], skin = o.skin || SKIN;
  const t = new THREE.LatheBufferGeometry([[0, 0.90], [0.145, 0.90], [0.155, 1.0], [0.145, 1.12], [0.165, 1.28], [0.175, 1.38], [0.12, 1.46], [0.055, 1.49], [0, 1.49]].map(p => new THREE.Vector2(...p)), 14).rotateX(Math.PI/2).scale(0.78, 1.18, 1);
  const out = [[t, J, 1], [G3.ball(0.15, 0, 0, 0.90, 0.80, 1.05, 0.72), pants, 0], [new THREE.CylinderBufferGeometry(0.05, 0.055, 0.12, 9).rotateX(Math.PI/2).translate(0, 0, 1.51), skin, 0],
    [G3.ball(0.108, 0.008, 0, 1.655, 1.0, 0.86, 1.18), skin, 0], [G3.ball(0.02, 0.112, 0, 1.645), skin, 0]];
  for (const s of [-1, 1]) out.push([G3.ball(0.011, 0.103, s*0.037, 1.675), [0.10, 0.10, 0.12], 0], [G3.ball(0.02, 0.0, s*0.094, 1.65), skin, 0]);
  if (o.helmet) out.push([new THREE.SphereBufferGeometry(0.142, 14, 9, 0, 2*Math.PI, 0, Math.PI*0.56).rotateX(Math.PI/2).translate(-0.005, 0, 1.68), o.helmet, 0]);
  else {
    out.push([new THREE.SphereBufferGeometry(0.119, 14, 9, 0, 2*Math.PI, 0, Math.PI*0.52).rotateX(Math.PI/2).scale(1, 0.92, 1.12).rotateY(-0.38).translate(-0.012, 0, 1.668), hair, 0]);
    if (o.long) out.push([G3.ball(0.10, -0.055, 0, 1.56, 0.62, 1.0, 1.5), hair, 0]);
  }
  if (o.bag) out.push([G3.box(0.15, 0.28, 0.38, -0.215, 0, 1.24), o.bag, 0], [G3.box(0.05, 0.22, 0.18, -0.30, 0, 1.16), o.bag.map(v => v*0.8), 0]);
  return out;
}
// the walking people of the pavement: one mesh; "limb" tells the shader what swings (1 left leg, 2 right leg, 3 left arm, 4 right arm)
function pedMerged(kind){
  const o = kind ? {hair:HAIRS[2], long:true, pants:[0.28, 0.24, 0.30]} : {hair:HAIRS[1], pants:[0.18, 0.22, 0.30], bag:[0.24, 0.30, 0.28]};
  const parts = torsoParts(o).map(p => [...p, 0]), shoe = [0.13, 0.12, 0.12];
  for (const s of [1, -1]){
    const lg = s > 0 ? 1 : 2, ar = s > 0 ? 3 : 4, y = s*0.085, ya = s*0.225;
    parts.push([G3.limb(0.082, 0.058, 0.76).translate(0, y, 0.88), o.pants, 0, lg], [G3.ball(0.062, 0.045, y, 0.05, 1.9, 0.85, 0.8), shoe, 0, lg],
               [G3.limb(0.055, 0.040, 0.48).translate(0, ya, 1.40), [1, 1, 1], 1, ar], [G3.ball(0.045, 0.01, ya, 0.86, 1, 0.7, 1.2), SKIN, 0, ar]);
  }
  const g = mergeParts(parts, "paint"), limb = [];
  for (const p of parts) for (let i = 0, n = (p[0].index ? p[0].index.count : p[0].attributes.position.count); i < n; i++) limb.push(p[3]);
  g.setAttribute("limb", new THREE.Float32BufferAttribute(limb, 1));
  return g;
}
const pedMaterial = () => paintedInstances("ped", sh => {
  // the phase of the step comes with the instance (pz.x), the size of the step in pz.y
  sh.vertexShader = "attribute float limb;\nattribute vec2 pz;\n" + sh.vertexShader
    .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
float sw = sin(pz.x)*pz.y*(limb < 0.5 ? 0.0 : limb < 1.5 ? 0.55 : limb < 2.5 ? -0.55 : limb < 3.5 ? -0.5 : 0.5), cs = cos(sw), sn = sin(sw);
objectNormal = vec3(cs*objectNormal.x + sn*objectNormal.z, objectNormal.y, cs*objectNormal.z - sn*objectNormal.x);`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
float hz = limb < 2.5 ? 0.88 : 1.40; vec2 lq = vec2(transformed.x, transformed.z - hz);
transformed.x = cs*lq.x + sn*lq.y; transformed.z = hz + cs*lq.y - sn*lq.x + abs(sin(pz.x))*pz.y*0.03;`);
});
// the person of the explore mode, with knees and elbows; jacketM: material that takes the chosen colour
function personModel(jacketM, o = {}){
  const g = new THREE.Group(), solid = new THREE.MeshLambertMaterial({vertexColors:true}), body = torsoParts(o);
  g.add(new THREE.Mesh(mergeParts(body.filter(p => p[2])), jacketM), new THREE.Mesh(mergeParts(body.filter(p => !p[2])), solid));
  const pants = o.pants || [0.20, 0.25, 0.33], shoe = [0.92, 0.92, 0.90];
  const joint = (side, z, upper, lower, end, m) => {
    const a = new THREE.Group(), b = new THREE.Group(); a.position.set(0, side, z); b.position.set(0, 0, -upper[2]);
    a.add(new THREE.Mesh(mergeParts([[G3.limb(...upper), m ? [1,1,1] : pants]]), m || solid)); b.add(new THREE.Mesh(mergeParts([[G3.limb(...lower), m ? [1,1,1] : pants]]), m || solid), new THREE.Mesh(mergeParts(end), solid));
    a.add(b); a.userData.bend = b; g.add(a); return a;
  };
  const leg = s => joint(s*0.09, 0.90, [0.085, 0.064, 0.42], [0.064, 0.050, 0.37], [[G3.ball(0.066, 0.05, 0, -0.425, 1.9, 0.86, 0.80), shoe], [G3.box(0.25, 0.10, 0.03, 0.05, 0, -0.462), [0.35, 0.36, 0.38]]]);
  const arm = s => joint(s*0.235, 1.41, [0.058, 0.047, 0.27], [0.047, 0.038, 0.23], [[G3.ball(0.047, 0.01, 0, -0.29, 0.9, 0.62, 1.25), SKIN]], jacketM);
  return {g, legL:leg(1), legR:leg(-1), armL:arm(1), armR:arm(-1)};
}
// poses: seated on something of height h, or standing/walking/waving
function posePerson(p, pose, phase = 0, amp = 0, wave = 0){
  const set = (l, a, b, x = 0) => { l.rotation.set(x, a, 0); l.userData.bend.rotation.y = b; };
  if (pose === "sit"){ set(p.legL, -1.5, 1.45); set(p.legR, -1.42, 1.5); set(p.armL, -0.55, -0.6); set(p.armR, -0.5, -0.65); }
  else {
    const s = Math.sin(phase)*amp, c = Math.cos(phase);
    set(p.legL, -s, Math.max(0, c)*amp*0.95 + 0.04); set(p.legR, s, Math.max(0, -c)*amp*0.95 + 0.04);
    set(p.armL, s*0.8, -0.18 - amp*0.45); set(p.armR, -s*0.8, -0.18 - amp*0.45);
  }
  if (wave) { set(p.armR, 0, 0, -2.45 + Math.sin(wave*7)*0.22); p.armR.userData.bend.rotation.y = 0; }
}

/* ---------------- inside a tram, bus or S-Bahn ---------------- */
// where you look out from a window seat (side 1 left, -1 right): near the rear edge of a wide pane, close to the glass
function windowSpot(key, s){
  const V = VEH3[key], wins = windowSpans(V.from, V.to, V.doors.filter(d => d[2] === 0 || d[2] === s).map(d => [d[0], d[1]]), V.win).filter(w => w[1] - w[0] > 0.8);
  const rank = q => Math.abs((q[0] + q[1])/2 + 1) - 4*Math.min(q[1] - q[0], 2.2);              // a wide window near the middle
  const w = wins.sort((a, b) => rank(a) - rank(b))[0] || [-1.5, 0];
  return {x:w[0] + 0.2*(w[1] - w[0]), y:s*(V.W/2 - 0.74), z:Math.max(V.floor + 1.42, V.wz[0] + 0.62*(V.wz[1] - V.wz[0]))};
}
// one car seen from inside; colours are final (no scene light needed inside)
function interiorGeometry(key){
  const V = VEH3[key], sb = key.startsWith("sb"), bus = key === "bus", F = V.floor, T = V.ceil, h = V.W/2 - 0.05, x0 = -V.L/2 + 0.02, x1 = V.L/2 - (V.front ? (bus ? 0.5 : sb ? 2.2 : 1.15) : 0.02);
  const wallC = sb ? [0.90, 0.91, 0.90] : [0.88, 0.89, 0.88], seatC = sb ? [0.16, 0.42, 0.34] : [0.20, 0.32, 0.50], seat2 = seatC.map(v => v*0.72), pole = sb ? [0.74, 0.77, 0.79] : [0.98, 0.78, 0.10], floorC = [0.40, 0.41, 0.43], dark = [0.14, 0.15, 0.17];
  const parts = [], B = (lx, ly, lz, x, y, z, c) => parts.push([G3.box(lx, ly, lz, x, y, z), c]);
  const span = x1 - x0, xm = (x0 + x1)/2;
  B(span, 2*h, 0.05, xm, 0, F - 0.025, floorC); B(span, 0.5, 0.012, xm, 0, F + 0.006, [0.50, 0.51, 0.53]);
  B(span, 2*h, 0.06, xm, 0, T + 0.03, [0.93, 0.94, 0.94]);
  for (const s of [-1, 1]){
    const doors = V.doors.filter(d => d[2] === 0 || d[2] === s).map(d => [d[0], d[1]]).sort((a, b) => a[0] - b[0]), y = s*h;
    let a = x0; for (const [d0, d1] of [...doors, [x1, x1]]){ if (d0 - a > 0.05) B(d0 - a, 0.06, V.wz[0] - F, (a + d0)/2, y, (V.wz[0] + F)/2, wallC), B(d0 - a, 0.10, 0.04, (a + d0)/2, y - s*0.03, V.wz[0] + 0.02, dark); a = d1; }
    B(span, 0.06, T - V.wz[1], xm, y, (T + V.wz[1])/2, wallC); B(span, 0.05, 0.10, xm, y - s*0.08, T - 0.14, [1, 1, 0.97]);        // light strip
    // pillars between the panes, as outside
    const wins = windowSpans(V.from, Math.min(V.to, x1), doors, V.win); let e = x0;
    for (const [w0, w1] of [...wins, ...doors].sort((p, q) => p[0] - q[0])){ if (w0 - e > 0.02 && w0 > x0) B(w0 - e, 0.07, V.wz[1] - V.wz[0], (e + w0)/2, y, (V.wz[0] + V.wz[1])/2, dark); e = Math.max(e, w1); }
    if (x1 - e > 0.02) B(x1 - e, 0.07, V.wz[1] - V.wz[0], (e + x1)/2, y, (V.wz[0] + V.wz[1])/2, dark);
    for (const [d0, d1] of doors){ const m = (d0 + d1)/2;
      B(0.05, 0.06, V.wz[1] - F, m, y, (V.wz[1] + F)/2, dark); B(d1 - d0, 0.05, 0.28, m, y, F + 0.14, sb ? [0.10, 0.45, 0.25] : [0.92, 0.72, 0.05]);
      for (const x of [d0 - 0.06, d1 + 0.06]) parts.push([new THREE.CylinderBufferGeometry(0.02, 0.02, T - F, 8).rotateX(Math.PI/2).translate(x, y - s*0.32, (T + F)/2), pole]);
      B(0.05, 0.03, 0.07, d1 + 0.06, y - s*0.35, F + 1.15, [0.85, 0.12, 0.10]); }                               // stop button
  }
  // seats: pairs along both sides, leaving the doors free; every third row faces backwards
  const seats = [], people = [], pitch = 0.86, sw = sb ? 0.47 : 0.44, spots = {1:windowSpot(key, 1), "-1":windowSpot(key, -1)};
  for (const s of [-1, 1]) for (let x = x0 + 0.7, n = 0; x < x1 - (V.front ? 0.9 : 0.55); x += pitch, n++){
    if (V.doors.some(d => (d[2] === 0 || d[2] === s) && x > d[0] - 0.45 && x < d[1] + 0.45)) continue;
    const dir = sb && n % 4 > 1 ? -1 : 1;
    for (let k = 0; k < (bus && s < 0 || !bus ? 2 : 2); k++){
      const y = s*(h - 0.30 - k*sw); if (Math.abs(y) < 0.36) continue;
      B(0.42, sw - 0.05, 0.10, x, y, F + 0.45, seatC); B(0.09, sw - 0.05, 0.50, x - dir*0.23, y, F + 0.71, seatC); B(0.10, sw - 0.10, 0.12, x - dir*0.25, y, F + 0.99, seat2); B(0.06, sw - 0.16, 0.38, x, y, F + 0.20, dark);
      seats.push({x, y, dir, s, k});
    }
    parts.push([new THREE.CylinderBufferGeometry(0.018, 0.018, 0.16, 6).rotateX(Math.PI/2).translate(x - dir*0.24, s*(h - 0.30 - sw*1.5), F + 1.03), pole]);
  }
  for (let x = x0 + 1.4; x < x1 - 0.8; x += 2.4){ parts.push([new THREE.CylinderBufferGeometry(0.02, 0.02, T - F, 8).rotateX(Math.PI/2).translate(x, (Math.round(x) % 2 ? 1 : -1)*0.42, (T + F)/2), pole]); }
  for (const s of [-1, 1]){ parts.push([new THREE.CylinderBufferGeometry(0.016, 0.016, span - 0.6, 8).rotateZ(Math.PI/2).translate(xm, s*0.42, T - 0.28), pole]);
    for (let x = x0 + 0.8; x < x1 - 0.5; x += 0.7) B(0.03, 0.02, 0.16, x, s*0.42, T - 0.37, dark), B(0.12, 0.025, 0.03, x, s*0.42, T - 0.46, pole); }
  if (V.front){                                                  // driver's desk and the frame of the windscreen
    const n = bus ? 0.35 : sb ? 1.6 : 0.95, X = x1 + n*0.5, wz = V.wz;
    B(n, 2*h - 0.2, 0.08, X, 0, wz[0] - 0.10, dark); B(0.10, 2*h - 0.3, wz[0] - F, x1 + n*0.9, 0, (wz[0] + F)/2, dark);
    for (const s of [-1, 1]) B(0.09, 0.09, wz[1] - wz[0] + 0.2, x1 + n*0.35, s*(h - 0.12), (wz[0] + wz[1])/2, dark);
    B(n*0.4, 2*h - 0.3, 0.07, x1 + n*0.2, 0, Math.max(wz[1] + 0.08, T - 0.14), dark);          // above the eyes, not across the view
    B(0.05, 0.5, 0.16, X, -0.25, wz[0] + 0.02, [0.10, 0.35, 0.45]); B(0.05, 0.3, 0.14, X, 0.35, wz[0] + 0.01, [0.12, 0.30, 0.20]);
    const dy = bus ? 0.65 : 0; B(0.5, 0.52, 0.12, x1 - 0.42, dy, F + 0.52, dark); B(0.12, 0.52, 0.7, x1 - 0.68, dy, F + 0.92, dark);
    if (bus) parts.push([new THREE.TorusBufferGeometry(0.22, 0.02, 6, 18).rotateY(1.1).translate(x1 + 0.0, 0.65, wz[0] + 0.02), dark]);
  }
  if (V.back) B(0.06, 2*h, V.wz[0] - F, x0, 0, (V.wz[0] + F)/2, wallC), B(0.06, 2*h, T - V.wz[1], x0, 0, (T + V.wz[1])/2, wallC);
  // the bellows to the next car
  const ends = V.back ? [] : V.front ? [x0 - 0.25] : [x0 - 0.25, x1 + 0.25];
  for (const x of ends){ for (const s of [-1, 1]){ B(0.55, 0.10, T - F, x, s*(h - 0.18), (T + F)/2, C.bellows); for (let i = -2; i <= 2; i++) B(0.05, 0.05, T - F, x + i*0.1, s*(h - 0.25), (T + F)/2, dark); } B(0.6, 2*h, 0.06, x, 0, T, C.bellows); B(0.6, 2*h, 0.05, x, 0, F - 0.02, floorC); }
  // fellow passengers on some seats
  const coats = [[0.24,0.36,0.55], [0.55,0.24,0.24], [0.26,0.48,0.36], [0.80,0.62,0.26], [0.36,0.30,0.52], [0.20,0.20,0.22], [0.72,0.72,0.74]];
  seats.forEach((q, i) => { const r = hash2(i, key.length, 77); if (r > 0.34 || Math.abs(q.x - spots[q.s].x) < 2.6) return;      // nobody sits in your view q.taken = true;
    const o = {hair:HAIRS[Math.floor(hash2(i, 3, 5)*HAIRS.length)], long:hash2(i, 9, 2) > 0.5}, coat = coats[Math.floor(hash2(i, 5, 9)*coats.length)], pants = [0.18, 0.21, 0.28], m = new THREE.Matrix4().makeRotationZ(q.dir > 0 ? 0 : Math.PI).setPosition(q.x - q.dir*0.08, q.y, F + 0.50 - 0.88);
    for (const [g, c, p] of torsoParts(o)) parts.push([g.applyMatrix4(m), p ? coat : c]);
    for (const s of [1, -1]) parts.push([G3.limb(0.08, 0.062, 0.40).rotateY(-Math.PI/2).translate(0, s*0.09, 0.93).applyMatrix4(m), pants], [G3.limb(0.06, 0.05, 0.36).translate(0.42, s*0.09, 0.92).applyMatrix4(m), pants], [G3.ball(0.06, 0.47, s*0.09, 0.47, 1.8, 0.85, 0.8).applyMatrix4(m), dark],
                                        [G3.limb(0.052, 0.042, 0.27).rotateY(-0.4).translate(0, s*0.22, 1.38).applyMatrix4(m), coat], [G3.limb(0.043, 0.036, 0.24).rotateY(-1.35).translate(0.11, s*0.21, 1.12).applyMatrix4(m), coat]); });
  const g = mergeParts(parts), n = g.attributes.normal, c = g.attributes.color, p = g.attributes.position;
  for (let i = 0; i < p.count; i++){                         // baked light: from the ceiling strips and the windows
    const k = 0.70 + 0.16*n.getZ(i) + 0.12*Math.abs(n.getX(i)) + 0.10*clamp((p.getZ(i) - F)/(T - F), 0, 1);
    c.setXYZ(i, c.getX(i)*k, c.getY(i)*k, c.getZ(i)*k);
    // what you see of the vehicle from outside (looking back along it in a curve): its real colours
    const y = p.getY(i), z = p.getZ(i), out = Math.abs(y) > h + 0.015 && n.getY(i)*y > 0, top = z > T + 0.05 && n.getZ(i) > 0.5;
    if (out || top){ const o = top ? (sb ? C.sbTop : C.roof) : z > V.wz[0] - 0.03 && z < V.wz[1] + 0.03 && k && c.getX(i) < 0.3 ? C.mask : sb ? (z < 1.3 ? C.green : C.white) : C.yellow; c.setXYZ(i, ...o); }
  }
  g.userData = {seats, x0, x1};
  return g;
}
