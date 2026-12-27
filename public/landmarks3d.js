/* Leipzig's landmarks and sights as their own 3D models.
   The outlines, heights and roof shapes come from OpenStreetMap (landmarks.json, scripts/build_landmarks.py);
   towers, domes, columns, statues and similar details are modelled here by hand. They are simplified models.
   Uses city3d.js (material with the window styles, hexRGB, insetRing, ringArea, C_KX, C_KY) and scene3d.js (mercOrigin). */
"use strict";
const LANDS = {data:null, meshes:new Map(), rings:[], ready:false};
const LSID = {house:0, block:1, modern:2, none:3, glass:4, church:5, historic:6, stone:7, office:9, station:10};

/* ---------------- a small modelling kit: everything goes into one mesh per landmark ---------------- */
class Kit {
  constructor(){ this.P = []; this.C = []; this.W = []; this.S = []; this.seed = 0.3; this.ox = this.oy = 0; this.c = 1; this.s = 0; }
  // following shapes stand at x, y and are turned by ang (radians)
  at(x, y, ang = 0){ this.ox = x; this.oy = y; this.c = Math.cos(ang); this.s = Math.sin(ang); return this; }
  tri(a, b, c, col, wa, wb, wc){
    for (const p of [a, b, c]) this.P.push(this.ox + p[0]*this.c - p[1]*this.s, this.oy + p[0]*this.s + p[1]*this.c, p[2]);
    for (const w of [wa, wb, wc]){ this.C.push(col[0], col[1], col[2]); this.S.push(this.seed); if (w) this.W.push(w[0], w[1], w[2], w[3]); else this.W.push(0, 0, 0, 0); }
  }
  quad(a, b, c, d, col, w){ this.tri(a, b, c, col, w?.[0], w?.[1], w?.[2]); this.tri(a, c, d, col, w?.[0], w?.[2], w?.[3]); }
  // a wall from a to b; za/zb: heights of its top at both ends
  wall(a, b, z0, za, zb, col, sid = 3, u0 = 0, zTop = Math.max(za, zb)){
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = 1 + sid*0.04;
    if (L < 0.02) return;
    this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], zb], [a[0], a[1], za], col,
              [[u0, z0, zTop, k], [u0 + L, z0, zTop, k], [u0 + L, zb, zTop, k], [u0, za, zTop, k]]);
  }
  walls(ring, z0, z1, col, sid){ let u = 0; ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; this.wall(a, b, z0, z1, z1, col, sid, u); u += Math.hypot(b[0] - a[0], b[1] - a[1]); }); }
  cap(ring, holes, z, col, kind = 2, down = false){
    const V = r => r.map(p => new THREE.Vector2(p[0], p[1])), all = [ring, ...holes].flat(), zf = typeof z === "function" ? z : () => z;
    for (let [i, j, k] of THREE.ShapeUtils.triangulateShape(V(ring), holes.map(V))){
      const a = all[i], b = all[j], c = all[k];
      if (((b[0] - a[0])*(c[1] - a[1]) - (b[1] - a[1])*(c[0] - a[0]) < 0) !== down) [j, k] = [k, j];
      const q = [all[i], all[j], all[k]];
      this.tri(...q.map(p => [p[0], p[1], zf(p[0], p[1])]), col, ...q.map(p => [p[0], p[1], 0, kind]));
    }
  }
  prism(ring, z0, z1, col, sid = 3, top = col, kind = 2){ this.walls(ring, z0, z1, col, sid); this.cap(ring, [], z1, top, kind); }
  box(x, y, lx, ly, z0, z1, col, sid = 0, top = col){
    const r = [[x - lx/2, y - ly/2], [x + lx/2, y - ly/2], [x + lx/2, y + ly/2], [x - lx/2, y + ly/2]];
    if (sid) this.prism(r, z0, z1, col, sid, top); else { r.forEach((a, i) => { const b = r[(i + 1) % 4]; this.quad([...a, z0], [...b, z0], [...b, z1], [...a, z1], col); }); this.cap(r, [], z1, top, 0); }
  }
  // round (or n-sided) body from a profile [[radius, z], ...] going up; sid: window style for upright parts
  lathe(x, y, prof, n, col, sid = 0, turn = 0, sy = 1){
    const pt = (r, i, z) => [x + Math.cos(turn + i/n*2*Math.PI)*r, y + Math.sin(turn + i/n*2*Math.PI)*r*sy, z];
    const top = Math.max(...prof.map(p => p[1]));
    for (let k = 0; k + 1 < prof.length; k++){
      const [r0, z0] = prof[k], [r1, z1] = prof[k + 1];
      for (let i = 0; i < n; i++){
        const a = pt(r0, i, z0), b = pt(r0, i + 1, z0), c = pt(r1, i + 1, z1), d = pt(r1, i, z1);
        const s = 2*Math.PI*Math.max(r0, r1)/n, w = sid && Math.abs(r0 - r1) < 0.3 ? [[i*s, z0, top, 1 + sid*0.04], [(i+1)*s, z0, top, 1 + sid*0.04], [(i+1)*s, z1, top, 1 + sid*0.04], [i*s, z1, top, 1 + sid*0.04]] : null;
        if (r0 > 0.001) this.tri(a, b, c, col, w?.[0], w?.[1], w?.[2]);
        if (r1 > 0.001) this.tri(a, c, d, col, w?.[0], w?.[2], w?.[3]);
      }
    }
  }
  cyl(x, y, r, z0, z1, col, n = 10, r1 = r){ this.lathe(x, y, [[r, z0], [r1, z1], [0, z1]], n, col); }
  cone(x, y, r, z0, z1, col, n = 8, turn = 0){ this.lathe(x, y, [[r, z0], [0, z1]], n, col, 0, turn); }
  // a straight bar between two points in space
  bar(a, b, t, col){
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d) || 1, u = d.map(v => v/L);
    const h = Math.abs(u[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1], cr = (p, q) => [p[1]*q[2] - p[2]*q[1], p[2]*q[0] - p[0]*q[2], p[0]*q[1] - p[1]*q[0]];
    let v = cr(h, u); const l = Math.hypot(...v); v = v.map(x => x/l*t/2); const w = cr(u, v);
    const P = (o, i, j) => [0, 1, 2].map(k => o[k] + v[k]*i + w[k]*j), R = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++){ const p = R[i], q = R[(i + 1) % 4]; this.quad(P(a, ...p), P(a, ...q), P(b, ...q), P(b, ...p), col); }
  }
  // an upright arched panel on a wall: middle at x, y; width w; from z0 to z1; dir = unit vector along the wall (outside on its right)
  arch(x, y, dir, w, z0, z1, col, off = 0.12, frame = null, round = 1){
    if (frame) this.arch(x, y, dir, w + 0.9, z0, z1 + 0.45, frame, off - 0.06, null, round);
    const n = [dir[1], -dir[0]], r = w/2, zs = z1 - r*round, p = (u, z) => [x + dir[0]*u + n[0]*off, y + dir[1]*u + n[1]*off, z];
    this.quad(p(-r, z0), p(r, z0), p(r, zs), p(-r, zs), col);
    const m = 10; for (let i = 0; i < m; i++){ const a = i/m*Math.PI, b = (i + 1)/m*Math.PI;
      this.tri(p(0, zs), p(Math.cos(a)*r, zs + Math.sin(a)*r*round), p(Math.cos(b)*r, zs + Math.sin(b)*r*round), col); }
  }
  // a standing figure (statue)
  figure(x, y, z, h, col){
    const k = h/1.8;
    this.lathe(x, y, [[0.34*k, z], [0.26*k, z + 0.5*k], [0.22*k, z + 0.95*k], [0.30*k, z + 1.35*k], [0.10*k, z + 1.52*k], [0.14*k, z + 1.62*k], [0.13*k, z + 1.74*k], [0, z + 1.82*k]], 8, col);
  }
  geometry(){
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute("wuv", new THREE.Float32BufferAttribute(this.W, 4));
    g.setAttribute("seed", new THREE.Float32BufferAttribute(this.S, 1));
    g.computeVertexNormals();
    return g;
  }
}

/* ---------------- shapes from the map data ---------------- */
const ccw = r => ringArea(r) < 0 ? r.slice().reverse() : r;
const centreOf = r => { let x = 0, y = 0, A = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length], c = p[0]*q[1] - q[0]*p[1]; A += c; x += (p[0] + q[0])*c; y += (p[1] + q[1])*c; }); return A ? [x/3/A, y/3/A] : r[0]; };
// smallest rectangle around a ring: {c, u (long direction), l, w}
function boxOf(r){
  let best = null;
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 0.3) return;
    const u = [(q[0] - p[0])/L, (q[1] - p[1])/L], a = r.map(v => v[0]*u[0] + v[1]*u[1]), b = r.map(v => -v[0]*u[1] + v[1]*u[0]);
    const a0 = Math.min(...a), a1 = Math.max(...a), b0 = Math.min(...b), b1 = Math.max(...b), A = (a1 - a0)*(b1 - b0);
    if (best && A > best.A - 0.01) return;
    const m = (a0 + a1)/2, n = (b0 + b1)/2;
    best = {A, c:[u[0]*m - u[1]*n, u[1]*m + u[0]*n], u, l:a1 - a0, w:b1 - b0};
    if (best.l < best.w){ best.u = [-u[1], u[0]]; [best.l, best.w] = [best.w, best.l]; }
  });
  return best;
}
// cut a ring along the lines d = breaks (d: distance across an axis)
function clipRing(r, f, lo, hi){
  const cut = (P, g) => { const o = []; P.forEach((a, i) => { const b = P[(i + 1) % P.length], ga = g(a), gb = g(b);
    if (ga >= 0) o.push(a); if ((ga > 0 && gb < 0) || (ga < 0 && gb > 0)){ const t = ga/(ga - gb); o.push([a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t]); } }); return o; };
  let P = cut(r, p => f(p) - lo); if (P.length > 2) P = cut(P, p => hi - f(p));
  return P.length > 2 && Math.abs(ringArea(P)) > 0.02 ? P : null;
}
// walls and roof where the roof height only depends on the distance across an axis: gables, barrels, sheds
function profileBody(K, ring, across, prof, z0, wall, sid, roof, kind){
  const f = p => p[0]*across[0] + p[1]*across[1];
  const zAt = d => { for (let i = 0; i + 1 < prof.length; i++) if (d <= prof[i+1][0] || i + 2 === prof.length){ const [a, za] = prof[i], [b, zb] = prof[i+1]; return za + (zb - za)*Math.max(0, Math.min(1, (d - a)/((b - a) || 1))); } };
  const top = Math.max(...prof.map(p => p[1]));
  let u = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], da = f(a), db = f(b), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ts = [0, 1]; for (const [d] of prof){ const t = (d - da)/((db - da) || 1e-9); if (t > 0.001 && t < 0.999) ts.push(t); }
    ts.sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++){
      const p = t => [a[0] + (b[0] - a[0])*t, a[1] + (b[1] - a[1])*t];
      K.wall(p(ts[k]), p(ts[k+1]), z0, zAt(da + (db - da)*ts[k]), zAt(da + (db - da)*ts[k+1]), wall, sid, u + L*ts[k], top);
    }
    u += L;
  });
  for (let i = 0; i + 1 < prof.length; i++){
    const P = clipRing(ring, f, prof[i][0], prof[i+1][0]); if (!P) continue;
    const [a, za] = prof[i], [b, zb] = prof[i+1];
    K.cap(P, [], (x, y) => za + (zb - za)*(x*across[0] + y*across[1] - a)/((b - a) || 1), roof, kind);
  }
}
const ROOF_PROFILE = {
  dome: Array.from({length:9}, (_, i) => [Math.cos(i/8*Math.PI/2), Math.sin(i/8*Math.PI/2)]),
  onion: [[1, 0], [1.18, 0.12], [1.22, 0.25], [1.05, 0.42], [0.62, 0.6], [0.28, 0.74], [0.1, 0.88], [0, 1]],
  pyramidal: [[1, 0], [0, 1]],
};
// one part of a building as mapped: {p, h, m, r, rh, ...} with a style {wall, roof, sid, kind}
function partBody(K, e, st = {}){
  const h = st.h ?? e.h ?? 12, m = st.m ?? e.m ?? 0, shape = st.r ?? e.r ?? "flat";
  const wall = hexRGB(st.wall || e.fc || "#d8cbb0"), roof = hexRGB(st.roof || e.rc || "#8b8d90"), sid = st.sid ?? LSID.historic, kind = st.kind ?? 2;
  for (const poly of e.p){
    const ring = ccw(poly[0]), holes = poly.slice(1).map(r => ccw(r).slice().reverse()), B = boxOf(ring);
    if (!B) continue;
    const rh = Math.min(h - m, st.rh ?? e.rh ?? (shape === "flat" ? 0 : Math.min(B.w*0.45, h*0.4))), eave = h - rh;
    holes.forEach(q => K.walls(q, m, eave, wall, sid));
    if (ROOF_PROFILE[shape]){
      const [cx, cy] = centreOf(ring), prof = ROOF_PROFILE[shape];
      K.walls(ring, m, eave, wall, sid);
      for (let i = 0; i + 1 < prof.length; i++) ring.forEach((a, k) => {
        const b = ring[(k + 1) % ring.length], at = (p, [s, z]) => [cx + (p[0] - cx)*s, cy + (p[1] - cy)*s, eave + z*rh];
        const w = shape === "pyramidal" ? [[0, 0, 0, 3], [2, 0, 0, 3], [1, rh, 0, 3], [1, rh, 0, 3]] : null;
        K.tri(at(a, prof[i]), at(b, prof[i]), at(b, prof[i+1]), roof, ...(w ? w.slice(0, 3) : []));
        if (prof[i+1][0] > 0) K.tri(at(a, prof[i]), at(b, prof[i+1]), at(a, prof[i+1]), roof);
      });
    } else if (["gabled", "round", "skillion", "saltbox", "mansard", "hipped"].includes(shape) && !holes.length && rh > 0.3){
      let u = (st.ro ?? e.ro) === "across" ? [-B.u[1], B.u[0]] : B.u;                    // the ridge runs along u
      if (shape === "skillion"){ const a = (e.rd ?? 0)*Math.PI/180; u = [-Math.cos(a), Math.sin(a)]; }   // falls towards rd
      const across = [-u[1], u[0]], d = ring.map(p => p[0]*across[0] + p[1]*across[1]), d0 = Math.min(...d), d1 = Math.max(...d), w = d1 - d0;
      if (shape === "mansard" || shape === "hipped"){
        const steps = shape === "mansard" ? [[0, 0], [0.10*B.w, 0.62], [0.30*B.w, 1]] : [[0, 0], [0.42*B.w, 1]];
        K.walls(ring, m, eave, wall, sid);
        let prev = ring, zp = eave;
        for (const [inn, zz] of steps.slice(1)){
          const r = insetRing(ring, inn, 0.999); if (!r) break;
          const z = eave + zz*rh, z0 = zp, pr = prev;
          r.forEach((_, i) => { const j = (i + 1) % r.length; K.quad([...pr[i], z0], [...pr[j], z0], [...r[j], z], [...r[i], z], roof, kind === 3 ? [[0, 0, 0, 3], [4, 0, 0, 3], [4, 5, 0, 3], [0, 5, 0, 3]] : null); });
          prev = r; zp = z;
        }
        K.cap(prev, [], zp, roof, 2);
        continue;
      }
      const prof = shape === "round" ? Array.from({length:11}, (_, i) => [d0 + w*(1 - Math.cos(i/10*Math.PI))/2, eave + rh*Math.sin(i/10*Math.PI)])
        : shape === "skillion" ? [[d0, eave], [d1, h]].map((p, i, a) => { const down = [Math.sin((e.rd ?? 0)*Math.PI/180), Math.cos((e.rd ?? 0)*Math.PI/180)];
            return across[0]*down[0] + across[1]*down[1] > 0 ? [p[0], a[1 - i][1]] : p; })
        : [[d0, eave], [(d0 + d1)/2, h], [d1, eave]];
      profileBody(K, ring, across, prof, m, wall, sid, roof, kind);
      if(st.glazing){
        // Station vaults. Clip every glass band and seam to the measured
        // footprint and follow the same barrel profile as the structure.
        const axis=p=>p[0]*u[0]+p[1]*u[1],cross=p=>p[0]*across[0]+p[1]*across[1];
        const start=Math.min(...ring.map(axis)),end=Math.max(...ring.map(axis));
        const count=Math.ceil((end-start)/8);
        for(let i=0;i<prof.length-1;i++){
          const [a,z]=prof[i],[b,h]=prof[i+1],strip=clipRing(ring,cross,a,b);
          if(!strip)continue;
          const roofAt=(x,y)=>z+(h-z)*(cross([x,y])-a)/(b-a);
          if(i>=3&&i<=6){
            K.cap(strip,[],(x,y)=>roofAt(x,y)+.085,H(i===3||i===6?"#7496a5":"#8fb4c0"));
            const edge=clipRing(strip,cross,a,a+.23);
            if(edge)K.cap(edge,[],(x,y)=>roofAt(x,y)+.16,H("#455d6a"));
          }
          for(let j=0;j<=count;j++){
            const along=start+(end-start)*j/count;
            const rib=clipRing(strip,axis,along-.14,along+.14);
            if(rib)K.cap(rib,[],(x,y)=>roofAt(x,y)+.22,H("#526975"));
          }
        }
      }
    } else {
      K.walls(ring, m, h, wall, sid); K.cap(ring, holes, h, roof, 2);
      if (m > 1.5) K.cap(ring, holes, m, wall.map(v => v*0.7), 0, true);
    }
    if (m > 1.5 && shape !== "flat") K.cap(ring, holes, m, wall.map(v => v*0.7), 0, true);
  }
}
const edgeLongest = (ring, dir) => {                       // the longest edge of a ring that faces dir
  let best = null; ring = ccw(ring);
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) return;
    const t = [(b[0] - a[0])/L, (b[1] - a[1])/L], n = [t[1], -t[0]]; if (n[0]*dir[0] + n[1]*dir[1] < 0.8) return;
    if (!best || L > best.L) best = {a, b, L, t, n, m:[(a[0] + b[0])/2, (a[1] + b[1])/2]}; });
  return best;
};
const H = hexRGB;
const BRONZE = H("#5d7466"), GOLD = H("#e0ad3a"), STONE = H("#d8ccb2"), DARK = H("#39424e"), COPPER = H("#79ab96");

/* ---------------- the landmarks ---------------- */
const allParts = (K, L, st) => { for (const p of L.parts) if (p.h) partBody(K, p, typeof st === "function" ? st(p) : st); };
const BUILD = {
  hbf(K, L){
    // main station: stone front with two entrance halls, behind it the long glass and steel train halls
    allParts(K, L, p => {
      const n = p.n || "";
      if (p.h < 5) return {wall:"#c9c2b2", roof:"#b9b4a8", sid:3};
      if (p.m > 10 && (p.r === "gabled" && p.h > 18)) return {r:"round", glazing:true, rh:p.h - p.m - 0.6, wall:"#aeb9c0", roof:p.h > 25 ? "#a9b4ba" : "#b8c9d2", sid:3};
      if (/Glasteil/.test(n)) return {wall:"#cfe0e8", roof:"#bcd3de", sid:4};
      if (/Dach/.test(n)) return {wall:"#cdbf9f", roof:"#6d7378", sid:3};
      return {wall:"#d9cba8", roof:p.r === "gabled" ? "#7a7f82" : "#a5a49c", sid:p.h > 14 && (p.m || 0) < 1 ? LSID.historic : 3};
    });
    const halls = L.parts.filter(p => /^(West|Ost)halle$/.test(p.n || "")).map(p => ({p, B:boxOf(p.p[0][0])}));
    if (halls.length === 2){
      const [a, b] = halls.map(h => h.B.c), d = Math.hypot(b[0] - a[0], b[1] - a[1]), t0 = [(b[0] - a[0])/d, (b[1] - a[1])/d];
      let n = [t0[1], -t0[0]]; if (n[1] > 0) n = n.map(v => -v);                    // the front looks to the south-west
      const t = [-n[1], n[0]];
      for (const {p, B} of halls){
        const e = edgeLongest(p.p[0][0], n); if (!e) continue;
        for (let i = -1; i <= 1; i++) K.arch(e.m[0] + t[0]*i*11.5, e.m[1] + t[1]*i*11.5, t, 8.6, 1.2, 17.5, H("#33424f"), 0.5, H("#eee4cc"));
        for (let i = -2; i <= 2; i++){ const x = e.m[0] + t[0]*(i*11.5 + (i < 0 ? 5.75 : i > 0 ? -5.75 : 0)), y = e.m[1] + t[1]*(i*11.5 + (i < 0 ? 5.75 : i > 0 ? -5.75 : 0));
          if (i) { K.cyl(x + n[0]*1.1, y + n[1]*1.1, 0.8, 0, 18.4, H("#e3d6b6"), 10); K.figure(x + n[0]*1.1, y + n[1]*1.1, 18.4, 3.4, H("#cfc09c")); } }
        K.at(e.m[0] + n[0]*2.5, e.m[1] + n[1]*2.5, Math.atan2(t[1], t[0])); K.box(0, 0, 40, 5, 0, 0.5, H("#c9c1ae")); K.at(0, 0);
      }
      // the clock between the halls, over the long front
      const m = [(a[0] + b[0])/2 + n[0]*30, (a[1] + b[1])/2 + n[1]*30], ang = Math.atan2(t[1], t[0]);
      K.at(m[0], m[1], ang); K.box(0, 0, 9, 2, 15, 21, H("#d9cba8"), 0, H("#7a7f82")); K.at(0, 0);
      const disc = (r, off, col) => { for (let i = 0; i < 20; i++){ const q = k => { const w = k/20*2*Math.PI; return [m[0] + t[0]*Math.cos(w)*r + n[0]*off, m[1] + t[1]*Math.cos(w)*r + n[1]*off, 18.2 + Math.sin(w)*r]; };
        K.tri([m[0] + n[0]*off, m[1] + n[1]*off, 18.2], q(i), q(i + 1), col); } };
      disc(2.1, 1.05, DARK); disc(1.85, 1.1, H("#fbf8ee"));
      K.bar([m[0] + n[0]*1.2, m[1] + n[1]*1.2, 18.2], [m[0] + n[0]*1.2, m[1] + n[1]*1.2, 19.8], 0.18, DARK);
      K.bar([m[0] + n[0]*1.2, m[1] + n[1]*1.2, 18.2], [m[0] + n[0]*1.2 + t[0]*1.1, m[1] + n[1]*1.2 + t[1]*1.1, 18.5], 0.22, DARK);
    }
  },
  volki(K, L){
    // Monument to the Battle of the Nations: 91 m of dark granite porphyry
    const s = H("#a89d8d"), s2 = H("#b5aa99"), dk = H("#5b534a"), top = H("#b8ae9e");
    partBody(K, {p:L.b.p, h:6}, {wall:"#aea493", roof:"#a49e90", sid:7});
    const A = 47*Math.PI/180;                                                        // the front looks north-west over the lake
    K.at(-1, -2, A);
    const sq = (w0, w1, z0, z1, col) => { const r = (w, z) => [[-w/2, -w/2, z], [w/2, -w/2, z], [w/2, w/2, z], [-w/2, w/2, z]], a = r(w0, z0), b = r(w1, z1);
      for (let i = 0; i < 4; i++){ const j = (i + 1) % 4; K.quad(a[i], a[j], b[j], b[i], col, [[0, z0, z1, 1.28], [w0, z0, z1, 1.28], [w1, z1, z1, 1.28], [0, z1, z1, 1.28]]); }
      K.quad(b[0], b[1], b[2], b[3], top); };
    sq(72, 70, 6, 10, s2); sq(66, 60, 10, 26, s); sq(54, 47, 26, 30, s2); sq(46, 41, 30, 52, s); sq(43, 43, 52, 54, s2); sq(37, 34, 54, 62, s);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]){ K.box(x*30, y*30, 10, 10, 6, 21, s2); K.box(x*30, y*30, 7, 7, 21, 25, s); K.box(x*20, y*20, 7, 7, 30, 48, s2); }
    for (let k = 0; k < 4; k++){
      K.at(-1 - 0, -2, A + k*Math.PI/2);
      K.arch(0, -21.6, [1, 0], 17, 31, 49, dk, 0.9, H("#beb3a2"));                      // the great round-arched windows
      for (let i = -2; i <= 2; i++) K.box(i*3.4, -22.6, 0.9, 0.8, 31, 47 - Math.abs(i)*2.6, s2);
      for (let i = -3; i <= 3; i++) K.arch(i*4.6, -17.6, [1, 0], 2.2, 55, 60.5, dk, 0.35);
    }
    K.at(-1, -2, A);
    // the front: archangel Michael between two wide stairs
    K.box(0, 33.5, 26, 7, 6, 20, s2); K.arch(0, 37.2, [-1, 0], 15, 7, 19, dk, 0.1); K.figure(0, 38.4, 6, 12.5, H("#bdb2a1"));
    for (const x of [-1, 1]) for (let i = 0; i < 9; i++) K.box(x*(18 + 0.2*i), 45 - i*2, 9, 2.1, 6 - 0, 6.6 + i*0.95, H("#a19a8c"));
    // twelve guardians of freedom around the drum, and the stepped dome
    K.lathe(0, 0, [[15.5, 62], [15.5, 75], [16.6, 75], [16.6, 77]], 24, s, 0);
    for (let i = 0; i < 12; i++){ const w = (i + 0.5)/12*2*Math.PI; K.figure(Math.cos(w)*17, Math.sin(w)*17, 62, 12.6, H("#c0b5a4")); }
    K.lathe(0, 0, [[18.4, 75], [18.4, 78], [16.5, 78], [16.2, 81], [14.4, 81], [13.8, 84], [11.6, 84], [10.6, 86.6], [8, 86.6], [6.8, 88.6], [5, 88.6], [5, 91], [0, 91]], 28, top);
    K.at(0, 0);
  },
  thomas(K, L){
    allParts(K, L, p => ({wall:"#efe9da", roof:p.r === "pyramidal" && p.h > 30 ? "#6b7278" : "#545b64", sid:p.h > 40 && p.r === "pyramidal" ? LSID.historic : p.h > 18 ? LSID.church : LSID.house,
      kind:3, rh:p.h === 65 ? 20 : p.h === 46 ? 28 : undefined}));
    const T = L.parts.find(p => p.h === 65); if (T){ const [x, y] = centreOf(T.p[0][0]);                    // the octagonal tower: gallery, hood and lantern
      K.lathe(x, y, [[7, 44], [7, 45.2], [6.6, 45.2]], 8, H("#e4dcc8"), 0, Math.PI/8);
      K.lathe(x, y, [[2.2, 58], [2.0, 62], [2.7, 62.2], [2.4, 64], [0.7, 66.5], [0.12, 68.5], [0, 71]], 8, COPPER); K.lathe(x, y, [[0, 69.6], [0.45, 70], [0, 70.4]], 8, GOLD); }
    // Johann Sebastian Bach in front of the church
    K.at(4, -27); K.box(0, 0, 2.2, 2.2, 0, 0.4, H("#b9b2a4")); K.box(0, 0, 1.3, 1.3, 0.4, 2.6, H("#cabfa8")); K.figure(0, 0, 2.6, 2.6, BRONZE); K.box(0, 0.75, 1.1, 0.5, 2.6, 4.3, BRONZE); K.at(0, 0);
  },
  nikolai(K, L){
    allParts(K, L, p => p.n ? {h:5, wall:"#d9cfba", roof:"#8f8f8a", sid:7} : {wall:"#ddd2ba", roof:p.h > 50 ? "#4f6f66" : "#5a6270", sid:p.h > 24 ? LSID.church : LSID.historic, kind:3});
    const [x, y] = [-23.3, 1.5];
    K.lathe(x, y, [[4.4, 50], [4.6, 51], [2.6, 54], [2.2, 60]], 8, H("#ddd2ba"), 0, Math.PI/8);
    K.lathe(x, y, [[2.6, 60], [2.9, 61.5], [1.4, 64.5], [0.9, 68], [0.2, 70], [0, 75]], 8, H("#4f6f66"), 0, Math.PI/8);
    for (const [u, v] of [[-24.1, -6], [-22.6, 8.9]]) K.lathe(u, v, [[1.3, 35.5], [1.2, 38.5], [1.6, 38.7], [0, 43]], 8, H("#4f6f66"));
    // the column of the Peaceful Revolution with its palm leaves
    K.at(2, -36); K.cyl(0, 0, 1.5, 0, 0.4, H("#c9c4b8"), 16); K.cyl(0, 0, 0.62, 0.4, 13, H("#f1efe8"), 14, 0.55);
    for (let i = 0; i < 12; i++){ const w = i/12*2*Math.PI, c = Math.cos(w), s = Math.sin(w); K.bar([0, 0, 13], [c*1.0, s*1.0, 14.6], 0.34, H("#9cc08a")); K.bar([c*1.0, s*1.0, 14.6], [c*2.3, s*2.3, 14.3], 0.24, H("#86b072")); }
    K.at(0, 0);
  },
  altesrathaus(K, L){
    // Old Town Hall (1556): red roof with six gables, arcades on the market side, tower off the middle
    allParts(K, L, p => p.r === "onion" || p.r === "dome" ? {wall:"#f3e3bd", roof:"#79ab96", sid:p.h < 40 ? LSID.historic : 3}
      : {wall:"#f0d9a4", roof:p.h < 8 ? "#a9a79f" : "#9b4a38", sid:p.h < 8 ? 3 : LSID.block, kind:3, ro:p.h === 25 ? "across" : p.ro});
    const e = edgeLongest(L.b.p[0][0], [-1, 0.03]); if (e){ const n = Math.floor(e.L/4.6);
      for (let i = 0; i < n; i++){ const u = (i + 0.5)/n; K.arch(e.a[0] + (e.b[0] - e.a[0])*u, e.a[1] + (e.b[1] - e.a[1])*u, e.t, 3, 0.2, 4.3, H("#4b4038"), 0.2, H("#f7ecd0")); } }
    const x = -7.6, y = 11.3; K.lathe(x, y, [[4.7, 30.4], [4.7, 31.6], [4.2, 31.6]], 8, H("#fbf3de"), 0, Math.PI/8);
    K.lathe(x, y, [[1.6, 35], [1.4, 39], [1.9, 39.2]], 8, H("#f3e3bd")); K.cyl(x, y, 0.08, 44, 49, GOLD, 6); K.lathe(x, y, [[0, 45], [0.4, 45.5], [0, 46]], 8, GOLD);
    for (const [a, r, c] of [[0, 2, "#22384f"], [0.08, 1.75, "#f6efe0"]]) K.lathe(0, 0, [[0, 0]], 3, H(c));     // (dial drawn below)
    for (let i = 0; i < 20; i++){ const q = k => [x - 4.75, y - Math.cos(k/20*2*Math.PI)*1.6, 27.5 + Math.sin(k/20*2*Math.PI)*1.6]; K.tri([x - 4.75, y, 27.5], q(i), q(i + 1), H("#24507a")); }
    K.bar([x - 4.85, y, 27.5], [x - 4.85, y, 28.8], 0.16, GOLD); K.bar([x - 4.85, y, 27.5], [x - 4.85, y - 0.9, 27.1], 0.16, GOLD);
  },
  neuesrathaus(K, L){
    // New Town Hall (1905): a castle with Germany's tallest town hall tower (114.7 m)
    allParts(K, L, p => {
      if (p.h > 75) return {wall:"#d3c8ae", roof:"#8b8574", sid:LSID.historic};
      if (p.h === 35) return {r:"mansard", rh:11, wall:"#d6cbb1", roof:"#6d6a66", sid:LSID.historic, kind:3};
      if (p.h > 40) return {rh:p.r === "gabled" ? 16 : 0, wall:"#dcd1b8", roof:"#6d6a66", sid:LSID.historic, kind:3};
      return {wall:"#d6cbb1", roof:"#8d897f", sid:LSID.historic};
    });
    const T = L.parts.find(p => p.n === "Rathausturm"), M = L.parts.find(p => p.h === 35); if (T){ const [x, y] = centreOf(T.p[0][0]);
      K.lathe(x, y, [[11.6, 76], [11.9, 77], [11.9, 79.4], [11.2, 79.4]], 24, H("#c9bd9f")); K.lathe(x, y, [[8, 86], [8.2, 86.8], [7.4, 88]], 20, H("#c9bd9f"));
      for (let i = 0; i < 12; i++){ const w = i/12*2*Math.PI; K.cyl(x + Math.cos(w)*7.8, y + Math.sin(w)*7.8, 0.5, 79, 86, H("#dcd1b8"), 8); }
      K.lathe(x, y, [[4.6, 101], [4.8, 101.5], [3.9, 104], [2.6, 107], [1.4, 109], [1.3, 111], [0.9, 112], [0, 114.7]], 16, H("#6f9f8d"));
      for (let k = 0; k < 4; k++){ const w = k*Math.PI/2 + 0.6, c = Math.cos(w), s = Math.sin(w), t = [-s, c]; for (let i = 0; i < 18; i++){ const q = j => { const g = j/18*2*Math.PI; return [x + c*11.3 + t[0]*Math.cos(g)*2.6, y + s*11.3 + t[1]*Math.cos(g)*2.6, 68 + Math.sin(g)*2.6]; };
        K.tri([x + c*11.3, y + s*11.3, 68], q(i), q(i + 1), H("#efe6cf")); } K.bar([x + c*11.5, y + s*11.5, 68], [x + c*11.5, y + s*11.5, 70], 0.3, DARK); K.bar([x + c*11.5, y + s*11.5, 68], [x + c*11.5 + t[0]*1.4, y + s*11.5 + t[1]*1.4, 67.4], 0.3, DARK); } }
  },
  gericht(K, L){
    // Federal Administrative Court (former Imperial Court, 1895): dome with the figure of Truth, columned portico
    allParts(K, L, p => p.r === "dome" ? {wall:"#cdbb94", roof:"#7fb19c", sid:p.h > 50 ? LSID.historic : 3, rh:p.h === 59 ? 17 : p.h === 40 ? 6 : p.rh}
      : {wall:"#d6c59f", roof:p.r === "gabled" ? "#7fa896" : "#8d9691", sid:(p.m || 0) > 5 ? 3 : LSID.historic});
    K.lathe(-0.4, -0.1, [[1.5, 63.5], [0.6, 65]], 10, COPPER); K.figure(-0.4, -0.1, 64.6, 5.6, H("#4f7a68")); K.bar([-0.1, 0, 68], [0.8, 0.6, 71.2], 0.25, GOLD);
    for (const p of L.parts) if ((p.m || 0) >= 20 && p.r === "gabled"){            // columns carry the gable
      const r = ccw(p.p[0][0]), c = centreOf(r), dir = [c[0], c[1]].map(v => v/Math.hypot(...c)), e = edgeLongest(r, dir); if (!e) continue;
      for (let i = 0; i < 6; i++){ const u = (i + 0.35)/5.7, x = e.a[0] + (e.b[0] - e.a[0])*u - e.n[0]*1.1, y = e.a[1] + (e.b[1] - e.a[1])*u - e.n[1]*1.1; K.box(x, y, 2, 2, 5.5, 6.5, STONE); K.cyl(x, y, 0.95, 6.5, p.m - 1, H("#e2d5b4"), 12, 0.82); K.box(x, y, 2.1, 2.1, p.m - 1, p.m, STONE); }
      K.at(e.m[0], e.m[1], Math.atan2(e.t[1], e.t[0])); for (let i = 0; i < 8; i++) K.box(0, -i*1.1, e.L + 4, 1.12, 0, 5.5 - i*0.68, H("#cdc3ab")); K.at(0, 0);
    }
  },
  oper(K, L){
    allParts(K, L, p => p.h === 52 ? {wall:"#e0ad3a", roof:"#e0ad3a", sid:3} : {wall:"#efe8d8", roof:p.h > 40 ? "#93b3a6" : p.h > 30 ? "#8fae9f" : "#c4c1b6", sid:p.h > 6 ? LSID.historic : 3});
    const main = L.parts.find(p => p.h === 23 || p.f === 6), e = main && edgeLongest(L.b.p[0][0], [-0.22, -0.97]);      // front to Augustusplatz
    const m = e ? e.m : [-13, -60], t = e ? e.t : [0.975, -0.22], n = [t[1], -t[0]];
    for (let i = -4; i <= 4; i++){ if (i < 4) K.arch(m[0] + t[0]*(i + 0.5)*5, m[1] + t[1]*(i + 0.5)*5, t, 3.2, 7, 17, H("#3a4653"), 0.3, H("#fbf6ea"), 0.15); K.box(m[0] + t[0]*i*5 + n[0]*1.2, m[1] + t[1]*i*5 + n[1]*1.2, 1.1, 1.1, 5.5, 19.5, H("#f7f1e3")); }
    K.at(m[0] + n[0]*1.2, m[1] + n[1]*1.2, Math.atan2(t[1], t[0])); K.box(0, 0, 46, 3.6, 0, 5.5, H("#e2d9c4")); K.box(0, 0, 46, 3.4, 19.5, 21.5, H("#f2ebdb")); K.at(0, 0);
  },
  gewandhaus(K, L){
    allParts(K, L, p => ({wall:p.h === 17 ? "#cfc3a6" : "#dbd0b4", roof:"#a69c86", sid:p.h > 25 ? 3 : LSID.office}));
    const e = edgeLongest(L.b.p[0][0], [0.2, 0.98]); if (e){ const w = Math.min(e.L, 52);                       // the slanted glass front to the square
      const a = [-w/2, w/2].map(u => [e.m[0] + e.t[0]*u, e.m[1] + e.t[1]*u]), q = (p, o, z) => [p[0] + e.n[0]*o, p[1] + e.n[1]*o, z], k = 1 + LSID.glass*0.04;
      K.quad(q(a[0], 5, 0), q(a[1], 5, 0), q(a[1], 0.4, 21), q(a[0], 0.4, 21), H("#b9cdd6"), [[0, 0, 30, k], [w, 0, 30, k], [w, 21, 30, k], [0, 21, 30, k]]);
      K.tri(q(a[1], 5, 0), q(a[1], 0, 0), q(a[1], 0.4, 21), H("#b9b09a")); K.tri(q(a[0], 0, 0), q(a[0], 5, 0), q(a[0], 0.4, 21), H("#b9b09a")); }
  },
  mende(K){
    // Mende fountain (1886) on Augustusplatz
    const g = H("#b98f7c"), w = H("#8fc0cf");
    K.lathe(0, 0, [[9.5, 0], [9.5, 0.9], [8.9, 0.9], [8.9, 0.55]], 28, H("#cbb8a5")); K.lathe(0, 0, [[8.9, 0.6], [0, 0.6]], 28, w);
    K.lathe(0, 0, [[4, 0.6], [4, 2.6], [3.4, 2.8], [3.4, 2.5]], 20, g); K.lathe(0, 0, [[3.4, 2.6], [0, 2.6]], 20, w); K.box(0, 0, 3, 3, 2.6, 5, g); K.box(0, 0, 2.1, 2.1, 5, 6.6, g);
    K.lathe(0, 0, [[1.15, 6.6], [0.62, 16.6], [0, 17.8]], 4, H("#c39a86"), 0, Math.PI/4); K.lathe(0, 0, [[0, 17.4], [0.5, 17.9], [0, 18.6]], 8, GOLD);
    for (let i = 0; i < 4; i++){ const a = i*Math.PI/2, c = Math.cos(a), s = Math.sin(a); K.figure(c*2.7, s*2.7, 2.6, 2.4, BRONZE);
      K.at(c*6, s*6, a); K.box(0, 0, 2.2, 0.8, 1.1, 2, BRONZE); K.bar([0.8, 0, 1.9], [1.5, 0, 2.9], 0.5, BRONZE); K.bar([1.4, 0, 2.9], [1.95, 0, 2.7], 0.36, BRONZE); K.at(0, 0); }
  },
  paulinum(K, L){
    // Paulinum: university hall in memory of the church blown up in 1968, blue-grey glass and one tall white gable
    allParts(K, L, () => ({wall:"#a9bccb", roof:"#7f97a9", sid:LSID.glass}));
    const e = edgeLongest(L.b.p[0][0], [0.97, -0.22]); if (e){
      K.arch(e.m[0], e.m[1], e.t, 8, 6, 30, H("#54718b"), 0.35, H("#f2f4f4"), 1.7);
      const c = [e.m[0] + e.n[0]*0.45, e.m[1] + e.n[1]*0.45]; for (const [r, off, col] of [[3.4, 0, "#f2f4f4"], [2.9, 0.06, "#54718b"]]) for (let i = 0; i < 18; i++){
        const q = k => { const w = k/18*2*Math.PI; return [c[0] + e.t[0]*Math.cos(w)*r + e.n[0]*off, c[1] + e.t[1]*Math.cos(w)*r + e.n[1]*off, 37 + Math.sin(w)*r]; }; K.tri([c[0] + e.n[0]*off, c[1] + e.n[1]*off, 37], q(i), q(i + 1), H(col)); }
    }
  },
  augusteum(K, L){ allParts(K, L, p => ({wall:"#dfe2e2", roof:"#b9bdbf", sid:p.h > 40 ? LSID.glass : LSID.office})); },
  cityhochhaus(K, L){
    // City-Hochhaus (1972), 142 m: an open book of light granite, with the observation deck on top
    allParts(K, L, p => ({wall:p.r === "skillion" ? "#d3d6d6" : "#d2d3d0", roof:"#9aa0a5", sid:p.r === "skillion" ? 3 : LSID.office}));
  },
  kroch(K, L){
    // Kroch-Hochhaus (1928): Leipzig's first tower block, with the bell ringers on the roof
    partBody(K, {p:L.b.p, h:43}, {wall:"#ded6c4", roof:"#a8a294", sid:LSID.modern});
    K.at(0, 0, -0.24); K.box(0, 0, 13, 9, 43, 45.6, H("#d3cab6")); K.box(0, 0, 9, 4, 45.6, 47, H("#d3cab6"));
    for (const x of [-3.1, 3.1]) K.figure(x, 0, 47, 3.4, H("#4d5a55")); for (const x of [-1.2, 0, 1.2]) K.lathe(x, 0, [[0.55, 47.6], [0.42, 48.4], [0.1, 48.8], [0, 48.9]], 10, H("#7a6a3c"));
    K.bar([-1.9, 0, 49.3], [1.9, 0, 49.3], 0.2, DARK); K.at(0, 0);
    const e = edgeLongest(L.b.p[0][0], [0.97, -0.24]); if (e) for (const [r, off, col] of [[2.6, 0.2, "#23446b"], [2.1, 0.26, "#d9b04a"], [1.7, 0.3, "#23446b"]]) for (let i = 0; i < 18; i++){
      const q = k => { const w = k/18*2*Math.PI; return [e.m[0] + e.t[0]*Math.cos(w)*r + e.n[0]*off, e.m[1] + e.t[1]*Math.cos(w)*r + e.n[1]*off, 38 + Math.sin(w)*r]; }; K.tri([e.m[0] + e.n[0]*off, e.m[1] + e.n[1]*off, 38], q(i), q(i + 1), H(col)); }
  },
  russ(K, L){
    // Russian memorial church (1913): white tent roof of the Novgorod style under a golden onion
    const w = H("#f4f1e9"), g = H("#cfd8d2"); partBody(K, {p:L.b.p, h:4.5}, {wall:"#e8e2d4", roof:"#c9c3b5", sid:7});
    const t = Math.PI/8, [x, y] = [1.4, 0.8];
    K.lathe(x, y, [[9.2, 4.5], [9.2, 17], [9.8, 17.2], [9.8, 18]], 8, w, LSID.church, t); K.lathe(x, y, [[9.8, 18], [7.4, 21.5]], 8, g, 0, t);
    for (let i = 0; i < 8; i++){ const a = i/8*2*Math.PI, c = Math.cos(a), s = Math.sin(a); K.arch(x + c*7.6, y + s*7.6, [-s, c], 4.8, 19, 24, w, 0.2, H("#e2dccd")); }
    K.lathe(x, y, [[7.2, 21], [6.9, 25], [6.2, 26], [1.7, 45], [1.6, 48.5], [2, 48.7]], 8, w, 0, t);
    for (let i = 0; i < 8; i++){ const a = i/8*2*Math.PI, c = Math.cos(a), s = Math.sin(a); for (const [r, z] of [[5.05, 29], [3.7, 35], [2.55, 40]]) K.arch(x + c*r, y + s*r, [-s, c], 1.0, z, z + 2.4, H("#4c5a66"), 0.25, w); }
    K.lathe(x, y, ROOF_PROFILE.onion.map(([r, z]) => [r*2.1, 48.7 + z*5.2]), 14, GOLD); K.bar([x, y, 53.6], [x, y, 57.4], 0.16, GOLD); K.bar([x - 0.8, y, 56.2], [x + 0.8, y, 56.2], 0.16, GOLD);
    K.at(x - 11.5, y + 6.5); K.lathe(0, 0, [[2.4, 4.5], [2.4, 9]], 8, w); K.lathe(0, 0, ROOF_PROFILE.onion.map(([r, z]) => [r*2, 9 + z*4.4]), 12, GOLD); K.at(0, 0);
  },
  bayer(K, L){
    // Bayerischer Bahnhof (1842): the portico of one of the oldest railway termini
    partBody(K, {p:L.b.p, h:5.2}, {wall:"#e6dcc2", roof:"#a19f98", sid:LSID.house}); allParts(K, L, {wall:"#efe5ca", roof:"#8b7d70", sid:LSID.house, kind:3});
    const p = L.parts.find(q => q.h === 13); if (!p) return; const r = ccw(p.p[0][0]), B = boxOf(r);
    for (const s of [1, -1]){ const e = edgeLongest(r, [-B.u[1]*s, B.u[0]*s]); if (!e) continue;
      for (let i = 0; i < 4; i++){ const u = (i + 0.5)/4*0.92 + 0.04; K.arch(e.a[0] + (e.b[0] - e.a[0])*u, e.a[1] + (e.b[1] - e.a[1])*u, e.t, e.L*0.17, 0.1, 8, H("#4a463f"), 0.25, H("#fffaf0")); } }
    K.at(B.c[0], B.c[1], Math.atan2(B.u[1], B.u[0])); K.box(0, 0, B.l*0.28, B.w*1.04, 11, 14.6, H("#efe5ca"), 0, H("#8b7d70")); K.at(0, 0);
  },
  arena(K, L){
    // football stadium inside the old Zentralstadion: pitch, blue seats and the hanging roof
    const B = boxOf(L.b.p[0][0]), a = Math.atan2(B.u[1], B.u[0]), n = 48, X = B.l*0.46, Y = B.w*0.45, pt = (kx, ky, z, i) => { const w = i/n*2*Math.PI, c = Math.cos(w), s = Math.sin(w), e = 0.62;
      return [Math.sign(c)*Math.abs(c)**e*kx, Math.sign(s)*Math.abs(s)**e*ky, z]; };
    K.at(B.c[0], B.c[1], a);
    const band = (p, q, col, flip) => { for (let i = 0; i < n; i++){ const v = [pt(...p, i), pt(...p, i + 1), pt(...q, i + 1), pt(...q, i)]; if (flip) K.quad(v[1], v[0], v[3], v[2], col); else K.quad(...v, col); } };
    band([X, Y, 0], [X, Y, 9], H("#8a9183")); band([X, Y, 9], [X*0.94, Y*0.93, 10], H("#7da061")); band([X*0.90, Y*0.88, 10], [X*0.90, Y*0.88, 34], H("#cfd6da"));
    band([X*0.90, Y*0.88, 34], [X*0.74, Y*0.72, 25], H("#c8443f")); band([X*0.74, Y*0.72, 25], [X*0.73, Y*0.71, 20], H("#dfe3e6")); band([X*0.73, Y*0.71, 20], [62, 43, 2.2], H("#d9dde0"));
    band([X*0.90, Y*0.88, 34], [X*0.93, Y*0.91, 43], H("#e6eaec")); band([X*0.93, Y*0.91, 43], [X*0.60, Y*0.56, 39], H("#eef1f2")); band([X*0.93, Y*0.91, 42.6], [X*0.60, Y*0.56, 38.6], H("#aab2b8"), true);
    for (let i = 0; i < n; i += 4) K.bar(pt(X*0.95, Y*0.93, 0, i), pt(X*0.90, Y*0.88, 50, i), 1.1, H("#f3f5f6"));
    K.box(0, 0, 124, 86, 0, 2.1, H("#5f9a4c")); for (let i = 0; i < 10; i += 2) K.box(-47.25 + i*10.5, 0, 10.5, 68, 2.1, 2.16, H("#6cab56"));
    const ln = (x, y, lx, ly) => K.box(x, y, lx, ly, 2.16, 2.22, H("#f5f7f2")); ln(0, 34, 105, 0.4); ln(0, -34, 105, 0.4); ln(52.5, 0, 0.4, 68); ln(-52.5, 0, 0.4, 68); ln(0, 0, 0.4, 68);
    for (const s of [1, -1]){ ln(s*36, 0, 0.4, 40.3); ln(s*44.2, 20.1, 16.5, 0.4); ln(s*44.2, -20.1, 16.5, 0.4); K.box(s*53, 0, 0.3, 7.3, 4.5, 4.7, H("#ffffff")); K.box(s*53, 3.6, 0.3, 0.3, 2.1, 4.6, H("#ffffff")); K.box(s*53, -3.6, 0.3, 0.3, 2.1, 4.6, H("#ffffff")); }
    for (let i = 0; i < 24; i++){ const w = k => k/24*2*Math.PI, q = (r, k) => [Math.cos(w(k))*r, Math.sin(w(k))*r, 2.23]; K.quad(q(8.9, i), q(9.3, i), q(9.3, i + 1), q(8.9, i + 1), H("#f5f7f2")); }
    K.at(0, 0);
  },
  panometer(K, L){
    // Panometer: a gasometer of 1910 with giant panoramas inside
    const r = ccw(L.b.p[0][0]), c = centreOf(r), R = Math.sqrt(Math.abs(ringArea(r))/Math.PI), b = H("#a8624a");
    K.lathe(...c, [[R, 0], [R, 27], [R + 0.7, 27.4], [R + 0.7, 28.4]], 32, b, LSID.stone); K.lathe(...c, [[R + 0.7, 28.4], [R*0.72, 34], [R*0.3, 37.4], [5, 38]], 32, H("#6b7076"));
    K.lathe(...c, [[5, 38], [5, 41], [5.5, 41.2], [0, 44]], 16, H("#8a9096"));
    for (let i = 0; i < 24; i++){ const w = i/24*2*Math.PI, x = Math.cos(w), y = Math.sin(w); K.at(c[0], c[1], w); K.box(R + 0.3, 0, 1.2, 1.4, 0, 27.4, H("#b97259")); K.at(0, 0);
      const v = (i + 0.5)/24*2*Math.PI, p = Math.cos(v), q = Math.sin(v); for (const z of [5, 16]) K.arch(c[0] + p*(R - 0.2), c[1] + q*(R - 0.2), [-q, p], 2.6, z, z + 7, H("#51403a"), 0.3, H("#c98a70")); }
  },
  glashalle(K, L){
    // Glass Hall of the Leipzig Trade Fair (1996): a 244 m long steel and glass barrel
    const r = ccw(L.b.p[0][0]), B = boxOf(r), u = B.u, v = [-u[1], u[0]], N = 16, w = B.w/2 - 1, P = (s, k, g = 0) => { const a = k/N*Math.PI, x = -Math.cos(a)*(w + g), z = Math.sin(a)*(29.5 + g); return [B.c[0] + u[0]*s + v[0]*x, B.c[1] + u[1]*s + v[1]*x, z]; };
    const S = 20, L2 = B.l/2 - 2, k0 = 1 + LSID.glass*0.04;
    for (let i = 0; i < S; i++) for (let k = 0; k < N; k++){ const a = -L2 + 2*L2*i/S, b = -L2 + 2*L2*(i + 1)/S, col = (i + k) % 2 ? H("#bcd6e0") : H("#a9c9d6");
      K.quad(P(a, k), P(b, k), P(b, k + 1), P(a, k + 1), col); }
    for (let i = 0; i <= 10; i++) for (let k = 0; k < N; k++) K.bar(P(-L2 + 2*L2*i/10, k, 1.6), P(-L2 + 2*L2*i/10, k + 1, 1.6), 0.8, H("#f4f7f8"));
    for (const s of [-L2, L2]) for (let k = 0; k < N; k++){ const a = P(s, k), b = P(s, k + 1), c = [B.c[0] + u[0]*s, B.c[1] + u[1]*s, 0]; if (s > 0) K.tri(c, b, a, H("#9fc3d1")); else K.tri(c, a, b, H("#9fc3d1")); }
  },
  messeturm(K, L){
    const w = H("#e9edef"), c = centreOf(L.b.p[0][0]); K.at(c[0], c[1], 0.6);
    for (const [x, y] of [[-3, -3], [3, -3], [3, 3], [-3, 3]]) K.box(x, y, 1.1, 1.1, 0, 74, w);
    for (let z = 4; z < 74; z += 7){ K.box(0, 0, 7, 7, z, z + 0.5, w); for (let i = 0; i < 4; i++){ const p = [[-3, -3], [3, -3], [3, 3], [-3, 3]], a = p[i], b = p[(i + 1) % 4]; K.bar([...a, z], [...b, z + 7], 0.3, w); } }
    K.box(0, 0, 9, 9, 74, 85, H("#1f5fa8")); K.at(0, 0);
    // the double M of the Leipzig fair on all four sides
    for (let k = 0; k < 4; k++){ K.at(c[0], c[1], 0.6 + k*Math.PI/2); for (const z of [75.2, 80]){ K.bar([-2.6, -4.7, z], [-2.6, -4.7, z + 4], 0.8, H("#ffffff")); K.bar([2.6, -4.7, z], [2.6, -4.7, z + 4], 0.8, H("#ffffff")); K.bar([-2.6, -4.7, z + 4], [0, -4.7, z + 1.4], 0.8, H("#ffffff")); K.bar([0, -4.7, z + 1.4], [2.6, -4.7, z + 4], 0.8, H("#ffffff")); } }
    K.at(0, 0);
  },
  wintergarten(K, L){
    // Wintergartenhochhaus (1972), 95 m, with the turning double M on the roof
    const r = ccw(L.b.p[0][0]), c = centreOf(r), R = 14.5; partBody(K, {p:L.b.p, h:6}, {wall:"#cfd3d5", roof:"#aab0b3", sid:LSID.office});
    K.lathe(...c, [[R, 6], [R, 92]], 8, H("#d9dcda"), LSID.modern, Math.PI/8); K.lathe(...c, [[R, 92], [0, 92]], 8, H("#aab0b3"), 0, Math.PI/8); K.lathe(...c, [[8, 92], [8, 95.5], [0, 95.5]], 8, H("#c2c7ca"));
    K.at(c[0], c[1], 0.5); for (const z of [97, 101.6]){ const y = 0, b = H("#2a6fc4"); K.bar([-3.4, y, z], [-3.4, y, z + 4.2], 1, b); K.bar([3.4, y, z], [3.4, y, z + 4.2], 1, b); K.bar([-3.4, y, z + 4.2], [0, y, z + 1], 1, b); K.bar([0, y, z + 1], [3.4, y, z + 4.2], 1, b); } K.cyl(0, 0, 0.4, 95.5, 98.5, DARK, 8); K.at(0, 0);
  },
  boerse(K, L){
    // Old Stock Exchange (1687) with Goethe as a student in front of it
    partBody(K, {p:L.b.p, h:13.5, r:"flat"}, {wall:"#f1e4cf", roof:"#8f8a80", sid:LSID.historic}); const B = boxOf(ccw(L.b.p[0][0])), e = edgeLongest(L.b.p[0][0], [0, -1]) || {m:[0, -10], n:[0, -1], t:[1, 0], L:10};
    const r = insetRing(ccw(L.b.p[0][0]), 0.5, 0.999); if (r) for (const p of r) K.figure(p[0], p[1], 13.5, 2.2, H("#e9dcc4"));
    K.arch(e.m[0], e.m[1], e.t, 2.6, 2.4, 7.4, H("#5a4638"), 0.25, H("#d9b264")); K.at(e.m[0] + e.n[0]*1.8, e.m[1] + e.n[1]*1.8, Math.atan2(e.t[1], e.t[0])); K.box(0, 0, 5, 3.4, 0, 2.3, H("#d8ccb8")); K.at(0, 0);
    const g = [e.m[0] + e.n[0]*14, e.m[1] + e.n[1]*14]; K.box(...g, 2.4, 2.4, 0, 0.5, H("#b7aea0")); K.box(...g, 1.4, 1.4, 0.5, 3, H("#c9bca4")); K.figure(...g, 3, 2.7, BRONZE);
  },
  mdbk(K, L){ allParts(K, L, p => ({wall:"#c3d6dd", roof:"#a9b8be", sid:p.h > 20 ? LSID.glass : 3, h:p.h})); partBody(K, {p:L.b.p, h:34}, {wall:"#cfdfe4", roof:"#b4c0c5", sid:LSID.glass}); },
  grassi(K, L){
    partBody(K, {p:L.b.p, h:16, r:"flat"}, {wall:"#b9705a", roof:"#8a6a5c", sid:LSID.historic});
    const e = edgeLongest(L.b.p[0][0], [-0.95, 0.3]) || {m:[-90, 10], n:[-1, 0]}; const x = e.m[0] - e.n[0]*7, y = e.m[1] - e.n[1]*7;     // the golden "pineapple"
    K.box(x, y, 11, 11, 16, 20, H("#b9705a")); K.lathe(x, y, [[4.5, 20], [3.4, 22], [4, 24.5], [2.8, 27.5], [1, 30], [0, 31]], 10, GOLD);
  },
  zoo(K, L){
    // Gondwanaland: tropical hall of Leipzig Zoo under a clear, faceted dome
    const r = ccw(L.b.p[0][0]), c = centreOf(r), at = (p, s, z) => [c[0] + (p[0] - c[0])*s, c[1] + (p[1] - c[1])*s, z], st = [[1, 0], [1, 6], [0.93, 14], [0.78, 23], [0.55, 30], [0.28, 34], [0, 35.5]];
    for (let i = 0; i + 1 < st.length; i++) r.forEach((a, k) => { const b = r[(k + 1) % r.length], [s0, z0] = st[i], [s1, z1] = st[i + 1], A = i ? (i + k) % 2 ? H("#c9dfd9") : H("#b7d3cb") : H("#9aa88e");
      K.tri(at(a, s0, z0), at(b, s0, z0), at(b, s1, z1), A); if (s1 > 0) K.tri(at(a, s0, z0), at(b, s1, z1), at(a, s1, z1), i ? H("#c0d9d2") : A); });
    r.forEach((p, k) => { if (k % 2) return; for (let i = 1; i + 1 < st.length; i++) K.bar(at(p, st[i][0]*1.004, st[i][1] + 0.4), at(p, st[i+1][0]*1.004, st[i+1][1] + 0.4), 0.6, H("#f2f6f5")); });
  },
};
const EXTRA_LANDS = {mende:{o:[12.38062, 51.33836], parts:[]}};

/* ---------------- loading, hiding the plain blocks below, drawing ---------------- */
(async function(){
  try {
    const d = await (await fetch("landmarks.json", {cache:"no-cache"})).json();
    LANDS.data = Object.assign(d, EXTRA_LANDS);
    for (const [k, L] of Object.entries(d)) if (L.b && BUILD[k]) for (const poly of L.b.p){
      const r = poly[0].map(([x, y]) => [L.o[0] + x/C_KX, L.o[1] + y/C_KY]), xs = r.map(p => p[0]), ys = r.map(p => p[1]);
      LANDS.rings.push({r, x0:Math.min(...xs), x1:Math.max(...xs), y0:Math.min(...ys), y1:Math.max(...ys)});
    }
    LANDS.ready = true; if (typeof cityResetBuildings === "function") cityResetBuildings();
    map.triggerRepaint();
  } catch (e){ console.warn("landmarks", e); }
})();
function underLandmark(x, y){ return LANDS.rings.some(b => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1 && pointInRing(x, y, b.r)); }
function placeLandmarks(layer, o, m0){
  if (!LANDS.ready) return;
  const on = map.getZoom() >= 14; let built = false;
  for (const [k, L] of Object.entries(LANDS.data)){
    if (!BUILD[k]) continue;
    let M = LANDS.meshes.get(k); L.G = L.G || mercOrigin(...L.o);
    const x = (L.G.x - o.x)/m0, y = -(L.G.y - o.y)/m0, near = on && x*x + y*y < 4500*4500;
    if (near && !M && !built){
      const K = new Kit(); built = true;                                           // one per frame
      try { BUILD[k](K, L); } catch (e){ console.warn("landmark " + k, e); }
      M = new THREE.Mesh(K.geometry(), layer.mat); M.frustumCulled = false; M.matrixAutoUpdate = false; layer.scene.add(M); LANDS.meshes.set(k, M);
      map.triggerRepaint();
    }
    if (!M) continue;
    if (M.parent !== layer.scene) layer.scene.add(M);
    M.material = layer.mat; M.visible = near;
    const s = L.G.m/m0; M.matrix.makeScale(s, s, s).setPosition(x, y, (k === "volki" && typeof BRIDGES !== "undefined" && BRIDGES.O ? 4.8 : 0)*s);       // the monument stands on its mound
  }
}
