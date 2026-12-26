/* The open entrances of the underground stations: stairs and escalators down to the S-Bahn, and the way in on foot.
   Where they are and how wide and deep: item type 15 in bridges.json (scripts/build_structures.py).
   In every entrance u runs from the top step downwards, v to the left of it, z up (metres).
   Uses index.html (BRIDGES, EX), models3d.js (G3), explore3d.js (panel, departures) and scene3d.js. */
"use strict";
const ENTR = {list:null, STEP:0.4, SPEED:0.75};
const entrances = () => ENTR.list || (ENTR.list = !BRIDGES.O ? null : BRIDGES.items.filter(it => it.b === 15).map(it => {
  const [a, b] = it.xy, L = Math.hypot(b[0] - a[0], b[1] - a[1]), D = -it.p[1][2]; let v = it.w/2;
  return {it, a, L, D, W:it.w, n:it.n, ux:(b[0] - a[0])/L, uy:(b[1] - a[1])/L, u0:0.6, u1:L - 1.2, lanes:it.l.map(([k, w]) => { v -= w; return {k, w, v:v + w/2}; })};
}));
// height of the walking line: level, down, level
const entZ = (e, u) => -e.D*Math.max(0, Math.min(1, (u - e.u0)/(e.u1 - e.u0)));

/* ---------------- the model ---------------- */
function entranceMesh(e){
  const P = [], C = [], GP = [], ST = [0.72, 0.74, 0.76], DARK = [0.16, 0.17, 0.19], {L, D, W, u0, u1} = e, H = 2.75, T = 9;
  const quad = (a, b, c, d, col, col2 = col) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); C.push(...col, ...col, ...col2, ...col, ...col2, ...col2); };       // col at a, b; col2 at c, d
  const box = (x0, x1, y0, y1, z0, z1, col) => { const s = col.map(v => v*0.86), t = col.map(v => v*0.74);
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col); quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], s); quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], s);
    quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], t); quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], t); };
  const TILE = [0.93, 0.92, 0.88], LOW = [0.62, 0.61, 0.58], END = [0.84, 0.83, 0.79], h = W/2;
  // side walls: tiles in courses, darker with depth, a dark skirting along the steps
  for (const s of [1, -1]){ const y = s*h, sh = s > 0 ? 1 : 0.9, N = Math.ceil(L/1.2);
    for (let i = 0; i < N; i++){ const a = L*i/N, b = L*(i + 1)/N - 0.03, za = entZ(e, a), zb = entZ(e, b), k = i % 2 ? 0.985 : 1;
      const f = z => TILE.map((v, j) => (v + (LOW[j] - v)*Math.min(1, -z/(D + 0.01))*0.75)*sh*k); quad([a, y, za], [b, y, zb], [b, y, 0], [a, y, 0], f((za + zb)/2), f(0));
      quad([b, y, zb], [b + 0.03, y, zb], [b + 0.03, y, 0], [b, y, 0], LOW); quad([a, y - s*0.01, za], [b, y - s*0.01, zb], [b, y - s*0.01, zb + 0.18], [a, y - s*0.01, za + 0.18], DARK); }
    for (const z of [0.95, 0.65]) for (let i = 0; i < 12; i++){ const a = 0.3 + (L - 0.6)*i/12, b = 0.3 + (L - 0.6)*(i + 1)/12; if (e.lanes[s > 0 ? 0 : e.lanes.length - 1].k === "s") for (const q of [0.06, 0.1]) quad([a, y - s*q, entZ(e, a) + z - 0.02], [b, y - s*q, entZ(e, b) + z - 0.02], [b, y - s*q, entZ(e, b) + z + 0.03], [a, y - s*q, entZ(e, a) + z + 0.03], ST); }
    quad([L, y, -D], [L + T, y, -D], [L + T, y, -D + H], [L, y, -D + H], TILE.map(v => v*0.92*sh), TILE.map(v => v*sh));       // the passage
    quad([L, y - s*0.02, -D + 1.5], [L + T, y - s*0.02, -D + 1.5], [L + T, y - s*0.02, -D + 1.75], [L, y - s*0.02, -D + 1.75], [0.12, 0.55, 0.28]); }
  quad([L, h, -D + H], [L, -h, -D + H], [L, -h, 0], [L, h, 0], END.map(v => v*0.9), END);                                       // the wall over it
  quad([L, h, -D + 0.01], [L, -h, -D + 0.01], [L + T, -h, -D + 0.01], [L + T, h, -D + 0.01], [0.60, 0.60, 0.59]); quad([L, h, -D + H], [L, -h, -D + H], [L + T, -h, -D + H], [L + T, h, -D + H], [0.80, 0.81, 0.82]);
  for (let u = L + 1; u < L + T; u += 2) quad([u, h*0.5, -D + H - 0.02], [u, -h*0.5, -D + H - 0.02], [u + 0.5, -h*0.5, -D + H - 0.02], [u + 0.5, h*0.5, -D + H - 0.02], [1, 1, 0.97]);          // lamps
  quad([L + T, h, -D], [L + T, -h, -D], [L + T, -h, -D + H], [L + T, h, -D + H], [0.70, 0.76, 0.80]); quad([L + T - 0.02, h*0.5, -D + 1.2], [L + T - 0.02, -h*0.5, -D + 1.2], [L + T - 0.02, -h*0.5, -D + 2.1], [L + T - 0.02, h*0.5, -D + 2.1], [0.99, 0.80, 0.30]);
  // landings
  quad([0, h, -0.05], [0, -h, -0.05], [u0, -h, -0.05], [u0, h, -0.05], [0.70, 0.69, 0.66]); quad([u1, h, -D + 0.01], [u1, -h, -D + 0.01], [L, -h, -D + 0.01], [L, h, -D + 0.01], [0.62, 0.62, 0.60]);
  for (let i = 0; i < 3; i++) quad([0.1 + i*0.13, h - 0.15, -0.045], [0.1 + i*0.13, -h + 0.15, -0.045], [0.16 + i*0.13, -h + 0.15, -0.045], [0.16 + i*0.13, h - 0.15, -0.045], [0.95, 0.95, 0.92]);          // ribs one can feel
  const esc = [];
  e.lanes.forEach((l, li) => {
    const y0 = l.v - l.w/2, y1 = l.v + l.w/2;
    if (l.k === "s"){
      const n = Math.round(D/0.17), du = (u1 - u0)/n, dz = D/n;
      for (let i = 0; i < n; i++){ const a = u0 + i*du, z = -i*dz, k = 1 - 0.28*i/n, m = [0.74*k, 0.72*k, 0.68*k]; quad([a, y1, z - 0.05], [a, y0, z - 0.05], [a, y0, z - dz - 0.05], [a, y1, z - dz - 0.05], m.map(v => v*0.66));
        quad([a, y1, z - dz], [a, y0, z - dz], [a + du, y0, z - dz], [a + du, y1, z - dz], m); quad([a + du - 0.06, y1, z - dz + 0.006], [a + du - 0.06, y0, z - dz + 0.006], [a + du, y0, z - dz + 0.006], [a + du, y1, z - dz + 0.006], m.map(v => v*0.55)); }
      return;
    }
    // escalator: steel sides, glass, a black handrail, comb plates; its steps move (see below)
    for (const y of [y0 + 0.12, y1 - 0.12]){ const N = 16, zr = u => entZ(e, u) + 0.98, a0 = 0.25, a1 = u1 + 0.7;
      for (let i = 0; i < N; i++){ const a = a0 + (a1 - a0)*i/N, b = a0 + (a1 - a0)*(i + 1)/N, za = entZ(e, a), zb = entZ(e, b);
        for (const q of [-0.12, 0.12]) quad([a, y + q, za - 0.3], [b, y + q, zb - 0.3], [b, y + q, zb + 0.2], [a, y + q, za + 0.2], ST.map(v => v*0.82)); quad([a, y - 0.12, za + 0.2], [b, y - 0.12, zb + 0.2], [b, y + 0.12, zb + 0.2], [a, y + 0.12, za + 0.2], ST);
        GP.push(a, y, za + 0.2, b, y, zb + 0.2, b, y, zb + 0.92, a, y, za + 0.2, b, y, zb + 0.92, a, y, za + 0.92);
        for (const q of [-0.045, 0.045]) quad([a, y + q, zr(a) - 0.07], [b, y + q, zr(b) - 0.07], [b, y + q, zr(b)], [a, y + q, zr(a)], DARK); quad([a, y - 0.045, zr(a)], [b, y - 0.045, zr(b)], [b, y + 0.045, zr(b)], [a, y + 0.045, zr(a)], DARK.map(v => v*1.5)); }
      for (const [u, z] of [[a0, 0], [a1, -D]]) box(u - 0.06, u + 0.06, y - 0.06, y + 0.06, z, z + 0.98, DARK); }
    esc.push({y0:y0 + 0.24, y1:y1 - 0.24, dir:e.lanes.findIndex(q => q.k === "e") === li ? 1 : -1});
  });
  for (let i = 0; i + 1 < e.lanes.length; i++) if (e.lanes[i].k === "s" && e.lanes[i+1].k === "s"){ const y = e.lanes[i].v - e.lanes[i].w/2; box(u0, u1, y - 0.03, y + 0.03, 0.9, 0.95, ST); }
  // the kerb around the opening, and a glass railing on it
  const K = [0.88, 0.87, 0.83], R = 1.12, k = 0.32;
  box(-0.1, L + k, h, h + k, -0.1, 0.24, K); box(-0.1, L + k, -h - k, -h, -0.1, 0.24, K); box(L, L + k, -h, h, -0.1, 0.24, K);
  const pane = (a, b) => { const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len/1.5)), at = i => [a[0] + (b[0] - a[0])*i/n, a[1] + (b[1] - a[1])*i/n];
    for (let i = 0; i <= n; i++){ const [x, y] = at(i); box(x - 0.03, x + 0.03, y - 0.03, y + 0.03, 0.24, R, ST); if (i < n){ const q = at(i + 1); GP.push(x, y, 0.3, q[0], q[1], 0.3, q[0], q[1], R - 0.05, x, y, 0.3, q[0], q[1], R - 0.05, x, y, R - 0.05);
      box(Math.min(x, q[0]) - 0.03, Math.max(x, q[0]) + 0.03, Math.min(y, q[1]) - 0.03, Math.max(y, q[1]) + 0.03, R - 0.03, R + 0.03, ST); } } };
  pane([0, h + k/2], [L + k/2, h + k/2]); pane([0, -h - k/2], [L + k/2, -h - k/2]); pane([L + k/2, h + k/2], [L + k/2, -h - k/2]);
  // the sign post beside the top step
  const px = -0.35, py = h + 0.5; box(px - 0.06, px + 0.06, py - 0.06, py + 0.06, 0, 3.9, [0.30, 0.33, 0.36]);
  const G = (p, c) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); if (c) g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3)); return g; };
  return {body:G(P, C), glass:G(GP), esc, post:[px, py]};
}
// "S" and the name of the station: on the post, and over the passage
function entranceSign(name){
  const c = document.createElement("canvas"); c.width = 1024; c.height = 256; const g = c.getContext("2d"), F = "Inter, system-ui, Arial, sans-serif"; g.fillStyle = "#12315f"; g.fillRect(0, 0, 1024, 256);
  g.fillStyle = "#2a9d4a"; g.beginPath(); g.arc(140, 128, 96, 0, 7); g.fill(); g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = "800 160px " + F; g.fillText("S", 140, 138);
  g.textAlign = "left"; g.font = "700 104px " + F; g.fillText(name.replace(/^Leipzig /, "").replace("Hbf (tief)", "Hauptbahnhof"), 272, 134, 720); const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
// the steps of an escalator, moved on every picture: level at both ends, a stair in between
function escSteps(e, q, t){
  const S = ENTR.STEP, a0 = 0.45, a1 = e.u1 + 0.45, n = Math.floor((a1 - a0)/S) + 1, ph = ((t*ENTR.SPEED*q.dir/S) % 1 + 1) % 1;
  if (!q.mesh){
    const g = new THREE.BufferGeometry(), col = []; for (let i = 0; i < n; i++) for (const c of [[0.30, 0.31, 0.33], [0.16, 0.17, 0.18], [0.93, 0.76, 0.16]]) for (let k = 0; k < 6; k++) col.push(...c);
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n*54), 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); q.mesh = new THREE.Mesh(g, ENTR.mat); q.n = n;
  }
  const A = q.mesh.geometry.attributes.position, P = A.array; let o = 0; const put = (u, y, z) => { P[o++] = u; P[o++] = y; P[o++] = z; };
  const quad = (u0, z0, u1, z1, u2, z2, u3, z3) => { put(u0, q.y0, z0); put(u1, q.y1, z1); put(u2, q.y1, z2); put(u0, q.y0, z0); put(u2, q.y1, z2); put(u3, q.y0, z3); };
  for (let i = 0; i < q.n; i++){ const a = Math.min(a1, a0 + (i + ph)*S), b = Math.min(a1, a + S), z = entZ(e, a + S/2) - 0.02, zn = entZ(e, a - S/2) - 0.02;
    quad(a, z, a, z, b, z, b, z); quad(a, zn, a, zn, a, z, a, z); quad(b - 0.05, z + 0.008, b - 0.05, z + 0.008, b, z + 0.008, b, z + 0.008); }
  A.needsUpdate = true;
}
function placeEntrances(L, o, m0){
  const list = entrances(); if (!list) return; const O = BRIDGES.O, k = O.m/m0, on = map.getZoom() >= 15 && state.opts.buildings3d !== false, cx = (o.x - O.x)/O.m, cy = -(o.y - O.y)/O.m, l = clamp(0.62 + 0.38*atm.day, 0.62, 1);
  if (!ENTR.mat){ ENTR.mat = new THREE.MeshBasicMaterial({vertexColors:true, side:THREE.DoubleSide}); ENTR.glass = new THREE.MeshBasicMaterial({color:0xbfe0ea, transparent:true, opacity:0.26, side:THREE.DoubleSide, depthWrite:false}); }
  ENTR.mat.color.setRGB(l, l, l);
  for (const e of list){
    const d = Math.hypot(e.a[0] - cx, e.a[1] - cy), near = on && d < 900;
    if (!near){ if (e.g) e.g.visible = false; continue; }
    if (!e.g){
      const M = entranceMesh(e), sm = new THREE.MeshBasicMaterial({map:entranceSign(e.n)}), g = e.g = new THREE.Group(); e.esc = M.esc;
      const sign = (w, h, x, y, z, turn) => { const q = new THREE.Mesh(new THREE.PlaneBufferGeometry(w, h).rotateX(Math.PI/2).rotateZ(turn).translate(x, y, z), sm); g.add(q); };
      g.add(new THREE.Mesh(M.body, ENTR.mat)); const gl = new THREE.Mesh(M.glass, ENTR.glass); gl.renderOrder = 7; g.add(gl);
      const w = Math.min(e.W - 0.3, 4.4); sign(w, w/4, e.L - 0.03, 0, -e.D + 2.75 + w/8 + 0.12, -Math.PI/2); sign(2.2, 0.55, M.post[0] - 0.07, M.post[1], 3.55, -Math.PI/2); sign(2.2, 0.55, M.post[0] + 0.07, M.post[1], 3.55, Math.PI/2);
      g.matrixAutoUpdate = false; L.scene.add(g); for (const q of e.esc){ escSteps(e, q, 0); g.add(q.mesh); } g.traverse(q => { q.frustumCulled = false; if (q.renderOrder === 0) q.renderOrder = 5; });
    }
    if (e.g.parent !== L.scene) L.scene.add(e.g);
    e.g.visible = true; if (d < 220) for (const q of e.esc) escSteps(e, q, performance.now()/1000 % 1000);
    e.g.matrix.makeRotationZ(Math.atan2(e.uy, e.ux)).scale(new THREE.Vector3(k, k, k)).setPosition((O.x - o.x)/m0 + e.a[0]*k, -(O.y - o.y)/m0 + e.a[1]*k, 0);
  }
}

/* ---------------- on foot: down to the trains and up again ---------------- */
const entPos = (e, u, v) => { const O = BRIDGES.O, x = O.x + (e.a[0] + e.ux*u - e.uy*v)*O.m, y = O.y - (e.a[1] + e.uy*u + e.ux*v)*O.m; return [x*360 - 180, Math.atan(Math.sinh(Math.PI*(1 - 2*y)))*180/Math.PI]; };
// the entrance the walker stands at: {e, u, v, low: down at the trains}
function entranceHere(){
  const list = EX.on && entrances(); if (!list) return null; const [x, y] = brXY(EX.lon, EX.lat); let best = null;
  for (const e of list){ const dx = x - e.a[0], dy = y - e.a[1], u = dx*e.ux + dy*e.uy, v = dy*e.ux - dx*e.uy, inside = Math.abs(v) < e.W/2 + 0.3 && u > 0.3 && u < e.L + 1, d = inside ? 0 : Math.hypot(u, v);
    if ((inside || d < 16 && u < 1) && (!best || d < best.d)) best = {e, u, v, d, low:inside && u > e.u1 - 1.5}; }
  return best;
}
// the entrance the walker is inside of
function entranceIn(){ if (EX.esc) return EX.esc.e; if (!(EX.z < -0.3)) return null; const q = entranceHere(); return q && !q.d ? q.e : null; }
const inPassage = (e, lon, lat) => { const [x, y] = brXY(lon, lat), dx = x - e.a[0], dy = y - e.a[1], u = dx*e.ux + dy*e.uy; return u > e.L - 0.6 && u < e.L + 8.5 && Math.abs(dy*e.ux - dx*e.uy) < e.W/2 - 0.2; };
// looking down the stairs from behind, the camera has to stay above them: how many degrees higher it stands
function shaftTilt(e, view, dist, dt){
  let t = 0;
  if (e && EX.mode === "walk"){ const [x, y] = brXY(EX.lon, EX.lat), b = view*Math.PI/180, c = Math.sin(b)*e.ux + Math.cos(b)*e.uy, u = (x - e.a[0])*e.ux + (y - e.a[1])*e.uy;
    if (c > 0.3) t = Math.max(0, Math.atan2(entZ(e, u - dist*0.8*c) + 1.9 - exZ() - 1.55, dist*0.8)*180/Math.PI - 9); }
  ENTR.tilt = (ENTR.tilt || 0) + (t - (ENTR.tilt || 0))*Math.min(1, dt*4); if (ENTR.tilt < 0.05) ENTR.tilt = 0; return ENTR.tilt;
}
function takeEscalator(e, down){
  standUp(); EX.selfie = false; EX.wait = null; const moving = e.lanes.filter(l => l.k === "e"), l = moving.length ? moving[down || moving.length < 2 ? 0 : 1] : e.lanes[0];
  EX.esc = {e, down, v:l.v, stairs:!moving.length, u:down ? -0.6 : e.L - 0.4, end:down ? e.L - 0.5 : -1.6}; EX.speed = 0; EX.look.brg = EX.look.pitch = 0; EX.panelAt = 0;
}
function escalatorStep(dt){                                     // one step of the ride; false when it is over
  const q = EX.esc, e = q.e, s = q.down ? 1 : -1; dt = Math.min(dt, 0.1); q.u += s*dt*1.5; const done = s*(q.u - q.end) >= 0; if (done) q.u = q.end;
  [EX.lon, EX.lat] = entPos(e, q.u, q.v); EX.heading = EX.camBrg = (Math.atan2(e.ux*s, e.uy*s)*180/Math.PI + 360) % 360; EX.zk = EX.lon + "," + EX.lat; EX.z = q.u < 0.3 ? 0 : entZ(e, q.u); EX.zp = [EX.lon, EX.lat]; EX.speed = 0;
  if (q.stairs || q.u < e.u0 || q.u > e.u1) EX.phase += dt*6;
  if (done){ EX.esc = null; EX.panelAt = 0; EX.arrived = performance.now(); buildColliders(); }
  exCamera(dt, (EX.camBrg + EX.look.brg + 360) % 360); return !done;
}
// after getting off a train in the tunnel: down at the nearest entrance of that station
function arriveBelow(name){
  const e = (entrances() || []).filter(q => q.n === name).sort((a, b) => b.lanes.length - a.lanes.length)[0]; if (!e) return false;
  [EX.lon, EX.lat] = entPos(e, e.L - 0.5, e.lanes[0].v); EX.heading = EX.camBrg = (Math.atan2(-e.ux, -e.uy)*180/Math.PI + 360) % 360; EX.z = -e.D; EX.zk = EX.lon + "," + EX.lat; EX.zp = [EX.lon, EX.lat]; return true;
}
