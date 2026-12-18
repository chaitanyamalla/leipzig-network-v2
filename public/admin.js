/* Line editor (/admin): fix how trams and S-Bahn run between two stops.
   Pick a section (line -> direction -> stop to stop, or from the problem list), then edit
   its path: drag points, tap the line to add a point, select points and delete them, draw
   a new path, or route it along the tracks through via points. Edits apply at once here,
   are kept in this browser until saved, and "Save" commits overrides.json to the site
   repos on GitHub (the sites redeploy by themselves). The GitHub token stays in this
   browser only. */
(() => {
"use strict";
if (window.ADMIN?.ready) return;
const A = window.ADMIN = {capturing:false, ready:false};
const REPOS = ["chaitanyamalla/leipzig-network-opnv", "chaitanyamalla/leipzig-network-v2"];
const FILE = "public/overrides.json", BRANCH = "main";
const LS_PENDING = "lnr.admin.pending", LS_TOKEN = "lnr.admin.token";
const KINDS = {0:{name:"Tram", snap:"tram"}, 2:{name:"S-Bahn", snap:"rail"}};

// ---------- small helpers ----------
const $a = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const XY = p => [p[0]*SNAP_KX, p[1]*SNAP_KY], LL = q => [q[0]/SNAP_KX, q[1]/SNAP_KY];
const r6 = p => [+p[0].toFixed(6), +p[1].toFixed(6)];
const clone = pts => pts.map(p => [p[0], p[1]]);
function simplify(pts, tol){                       // Douglas-Peucker in metres, ends kept
  if (pts.length < 3) return clone(pts);
  const P = pts.map(XY), keep = new Uint8Array(pts.length); keep[0] = keep[pts.length-1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length){
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, ay] = P[a], [bx, by] = P[b], dx = bx - ax, dy = by - ay, l2 = dx*dx + dy*dy;
    for (let i = a + 1; i < b; i++){
      const t = l2 ? Math.max(0, Math.min(1, ((P[i][0]-ax)*dx + (P[i][1]-ay)*dy)/l2)) : 0;
      const d = Math.hypot(P[i][0] - ax - t*dx, P[i][1] - ay - t*dy);
      if (d > md){ md = d; mi = i; }
    }
    if (md > tol){ keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((p, i) => keep[i]).map(p => [p[0], p[1]]);
}
function pathLen(pts){ let L = 0; for (let i = 1; i < pts.length; i++) L += distM(pts[i-1], pts[i]); return L; }
function resample(pts, step){                      // points every `step` m (metric xy)
  const P = pts.map(XY), out = [P[0]]; let carry = 0;
  for (let i = 1; i < P.length; i++){
    const [x0, y0] = P[i-1], [x1, y1] = P[i], L = Math.hypot(x1-x0, y1-y0);
    let s = step - carry;
    while (s <= L){ out.push([x0 + (x1-x0)*s/L, y0 + (y1-y0)*s/L]); s += step; }
    carry = L - (s - step);
  }
  if (out.length < 2) out.push(P.at(-1));
  return out;
}

// ---------- state ----------
let pending = {};
try { pending = JSON.parse(localStorage.getItem(LS_PENDING) || "{}") || {}; } catch (e) { pending = {}; }
const ED = {kind:0, route:null, pattern:null, sec:null, pts:null, auto:null, sel:new Set(), lastSel:null,
            mode:"edit", draw:[], wps:[], undo:[], drag:null, dragMoved:false, preview:0, dirty:false};
let PATTERNS = [], SCORES = new Map();

function applyPendingToLive(){
  for (const [k, v] of Object.entries(pending)){
    if (v) OVR.sections.set(k, v); else OVR.sections.delete(k);
  }
  clearPathCaches();
}
function savePending(){ try { localStorage.setItem(LS_PENDING, JSON.stringify(pending)); } catch (e) {} updateFooter(); }

// ---------- panel ----------
const css = document.createElement("style");
css.textContent = `
#adm{position:fixed;z-index:2000;top:10px;right:10px;bottom:10px;width:370px;display:flex;flex-direction:column;
  background:rgba(17,22,34,.96);color:#e8edf5;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.45);
  font:13px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow:hidden}
#adm header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #2a3346}
#adm header b{font-size:15px;flex:1}
#adm .body{flex:1;overflow:auto;padding:10px 12px}
#adm footer{border-top:1px solid #2a3346;padding:8px 12px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#adm button{background:#253048;color:#e8edf5;border:1px solid #34405c;border-radius:8px;padding:6px 9px;font:inherit;cursor:pointer}
#adm button:hover{background:#2e3b58} #adm button.on{background:#5b3df5;border-color:#7a62ff}
#adm button.pri{background:#1f7a4c;border-color:#2b9a63} #adm button.warn{background:#6b2430;border-color:#8a3040}
#adm button:disabled{opacity:.45;cursor:default}
#adm select,#adm input{width:100%;background:#0f1522;color:#e8edf5;border:1px solid #34405c;border-radius:8px;padding:6px 8px;font:inherit}
#adm label{display:block;margin:8px 0 3px;color:#9fb0cc;font-size:12px}
#adm .row{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
#adm .seg{padding:6px 8px;border-radius:8px;cursor:pointer;display:flex;gap:8px;align-items:center}
#adm .seg:hover{background:#1d2638} #adm .seg.cur{background:#2a2350}
#adm .dot{width:9px;height:9px;border-radius:50%;flex:none}
#adm .muted{color:#8796b0;font-size:12px} #adm .msg{min-height:18px;color:#ffd479;font-size:12px;margin-top:6px}
#adm .tabs{display:flex;gap:6px}
#adm .hint{color:#8796b0;font-size:12px;margin:6px 0 2px}
#adm details summary{cursor:pointer;color:#9fb0cc;margin:6px 0}
@media (max-width:700px){#adm{top:auto;left:6px;right:6px;bottom:6px;width:auto;max-height:48vh}}`;
document.head.appendChild(css);
const panel = document.createElement("div"); panel.id = "adm";
panel.innerHTML = `
<header><b>Line editor</b>
  <span class="tabs"><button id="admK0" class="on">Tram</button><button id="admK2">S-Bahn</button></span>
  <button id="admExit" title="Leave the editor">✕</button></header>
<div class="body">
  <div id="admEd" style="display:none;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #2a3346">
    <div id="admEdTitle"></div><div id="admEdInfo" class="muted"></div>
    <div class="row"><button id="admMEdit" class="on" title="Drag points; tap the line to add one; tap points to select">Edit points</button>
      <button id="admMDraw" title="Tap the map from the first stop towards the second; then Done">Draw new</button>
      <button id="admMRoute" title="Tap via points; each leg follows the tracks">Route on tracks</button></div>
    <div id="admModeHint" class="hint"></div>
    <div class="row">
      <button id="admDel" title="Delete the selected points (Delete key)">Delete selected</button>
      <button id="admSnap" title="Pull the path onto the nearest tracks">Snap to tracks</button>
      <button id="admSmooth" title="Round the corners (selected points, or all)">Smooth</button>
      <button id="admUndo" title="Undo (Ctrl+Z)">Undo</button>
      <button id="admPlay" title="Run a vehicle along the path">▶ Preview</button></div>
    <div class="row"><button id="admDone" style="display:none" class="pri">Done drawing</button>
      <button id="admClearWp" style="display:none">Clear via points</button></div>
    <div class="row"><button id="admApply" class="pri">Apply</button><button id="admCancel">Discard changes</button>
      <button id="admReset" class="warn" title="Remove the hand edit: back to the automatic path">Reset to automatic</button></div>
    <div class="row"><button id="admPrev">◀ Previous</button><button id="admNext">Next ▶</button><button id="admRev" title="The same stretch in the other direction">⇄ Other direction</button></div>
    <div id="admMsg" class="msg"></div>
  </div>
  <div class="tabs"><button id="admTabPick" class="on">Lines</button><button id="admTabProb">Find problems</button>
    <button id="admVeh" title="Show / hide vehicles">Vehicles</button></div>
  <div id="admPick">
    <label>Line</label><select id="admRoute"></select>
    <label>Direction</label><select id="admPattern"></select>
    <label>Sections <span class="muted">(colour: how wrong the path looks)</span></label>
    <div id="admSegs"></div>
  </div>
  <div id="admProb" style="display:none">
    <div class="hint">Scans every section for: leaving the tracks, sharp zigzags and running on the oncoming track.</div>
    <div class="row"><button id="admScan">Scan all sections</button><span id="admScanSt" class="muted"></span></div>
    <div id="admProbList"></div>
  </div>
</div>
<footer>
  <span id="admPend" class="muted" style="flex:1"></span>
  <button id="admSave" class="pri">Save to sites</button>
  <button id="admDl" title="Download overrides.json">⤓</button>
  <button id="admUp" title="Load an overrides.json">⤒</button><input id="admFile" type="file" accept=".json" style="display:none">
  <details style="width:100%"><summary>GitHub access</summary>
    <div class="muted">A fine-grained personal access token with <b>Contents: read and write</b> on
      ${REPOS.map(esc).join(" and ")}. Kept only in this browser.</div>
    <input id="admTok" type="password" placeholder="github_pat_…" autocomplete="off">
    <div class="row"><button id="admTokSave">Keep token</button><button id="admTokDel">Forget token</button></div>
  </details>
</footer>`;
document.body.appendChild(panel);

function msg(t){ $a("admMsg").textContent = t || ""; }
function updateFooter(){
  const n = Object.keys(pending).length;
  $a("admPend").textContent = n ? `${n} change${n > 1 ? "s" : ""} not saved yet` : "All changes saved";
  $a("admSave").disabled = !n;
  $a("admTok").value = localStorage.getItem(LS_TOKEN) || "";
}

// ---------- data: lines, directions, sections ----------
function routeName(t){ return routeOf(t).name; }
function buildPatterns(){
  const by = new Map();
  for (const trip of state.data.trips){
    const r = routeOf(trip); if (r.type !== ED.kind) continue;
    const key = r.name + "|" + trip.stops.map(ovStopKey).join(";");
    let p = by.get(key);
    if (!p){ p = {key, route:r.name, trip, count:0, head:trip.headsign,
                  from:trip.stops.find(s => !s.border)?.[4] || trip.stops[0][4], to:[...trip.stops].reverse().find(s => !s.border)?.[4] || trip.stops.at(-1)[4]};
             by.set(key, p); }
    p.count++;
  }
  const depot = n => /Straßenbahnhof|Betriebshof|Btf\.?|Depot/i.test(n || "");
  for (const p of by.values()) p.depot = depot(p.from) || depot(p.to);
  PATTERNS = [...by.values()].sort((a, b) => a.route.localeCompare(b.route, "de", {numeric:true}) || (a.depot - b.depot) || b.count - a.count);
}
function fillRoutes(){
  buildPatterns();
  const names = [...new Set(PATTERNS.map(p => p.route))];
  $a("admRoute").innerHTML = names.map(n => `<option>${esc(n)}</option>`).join("");
  ED.route = names[0] || null; fillPatterns();
}
function fillPatterns(){
  const ps = PATTERNS.filter(p => p.route === ED.route);
  const opt = (p, i) => `<option value="${i}">→ ${esc(p.head)} · ${esc(p.from)} – ${esc(p.to)} (${p.trip.stops.length} stops, ${p.count} trips)</option>`;
  const main = ps.map((p, i) => [p, i]).filter(([p]) => !p.depot), dep = ps.map((p, i) => [p, i]).filter(([p]) => p.depot);
  $a("admPattern").innerHTML = `<optgroup label="Regular">${main.map(([p, i]) => opt(p, i)).join("")}</optgroup>` +
    (dep.length ? `<optgroup label="To / from the depot (Straßenbahnhof)">${dep.map(([p, i]) => opt(p, i)).join("")}</optgroup>` : "");
  ED.pattern = ps[0] || null; fillSegs();
}
function secKey(trip, i){ return ovKey(routeOf(trip).type, trip.stops[i], trip.stops[i+1]); }
function scoreColor(sc){ return sc == null ? "#55607a" : sc < 4 ? "#2fbf71" : sc < 15 ? "#f0b429" : "#ef4f5f"; }
function fillSegs(){
  const p = ED.pattern, box = $a("admSegs");
  if (!p){ box.innerHTML = ""; return; }
  const st = p.trip.stops; let h = "";
  for (let i = 0; i < st.length - 1; i++){
    const k = secKey(p.trip, i), m = SCORES.get(k) || measure(p.trip, i);
    SCORES.set(k, m);
    const ed = OVR.sections.has(k) ? " ✎" : "";
    h += `<div class="seg${ED.sec && ED.sec.trip === p.trip && ED.sec.i === i ? " cur" : ""}" data-i="${i}">
      <span class="dot" style="background:${scoreColor(m.score)}"></span>
      <span style="flex:1">${i+1}. ${esc(st[i].border ? "Border" : st[i][4])} → ${esc(st[i+1].border ? "Border" : st[i+1][4])}${ed}</span>
      <span class="muted">${m.label}</span></div>`;
  }
  box.innerHTML = h;
  box.querySelectorAll(".seg").forEach(el => el.onclick = () => openSection(p.trip, +el.dataset.i));
}

// ---------- quality of a path ----------
function measurePts(pts, kind){
  const S = resample(pts, 5), n = S.length;
  let off = 0, left = 0, wrong = 0, kinks = 0, inKink = false;
  for (let k = 0; k < n; k++){
    const [x, y] = S[k], a = S[Math.max(0, k-1)], b = S[Math.min(n-1, k+1)];
    let hx = b[0] - a[0], hy = b[1] - a[1]; const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
    const near = snapNearest(kind, x, y, 8);
    if (!near || near.d > 2){ off++; continue; }
    const cs = snapCands(kind, x, y, hx, hy).filter(c => c.par && c.d < 9);
    const me = cs.find(c => c.id === near.id);
    if (me && kind === "tram" && cs.length === 2){
      const o = cs.find(c => c !== me);
      if (o && me.side - o.side > 2.3 && me.side - o.side < 5.2) left++;
    }
    if (me && kind === "rail" && SNAP.lines[me.id].dir && me.fw*SNAP.lines[me.id].dir < -0.5) wrong++;
    if (k >= 2 && k < n - 2){
      const p0 = S[k-2], p1 = S[k], p2 = S[k+2];
      const ux = p1[0]-p0[0], uy = p1[1]-p0[1], vx = p2[0]-p1[0], vy = p2[1]-p1[1];
      const c = (ux*vx + uy*vy)/((Math.hypot(ux, uy)*Math.hypot(vx, vy)) || 1);
      const sharp = c < Math.cos(50*Math.PI/180);
      if (sharp && !inKink) kinks++; inKink = sharp;
    }
  }
  const offP = 100*off/n, leftP = 100*left/n, wrongP = 100*wrong/n;
  const score = offP + kinks*8 + leftP*0.6 + wrongP*0.6;
  const parts = [];
  if (offP >= 3) parts.push(`off ${offP.toFixed(0)}%`);
  if (kinks) parts.push(`${kinks} kink${kinks > 1 ? "s" : ""}`);
  if (leftP >= 5) parts.push(`oncoming ${leftP.toFixed(0)}%`);
  if (wrongP >= 5) parts.push(`wrong way ${wrongP.toFixed(0)}%`);
  return {score, label:parts.join(" · ") || "ok", offP, kinks, leftP, wrongP};
}
function measure(trip, i){
  const kind = KINDS[routeOf(trip).type]?.snap; if (!kind || !SNAP.ready) return {score:null, label:""};
  try { return measurePts(tripSeg(trip, i).pts, kind); } catch (e) { return {score:null, label:"?"}; }
}

// ---------- problem scan ----------
let scanning = false;
function scanAll(){
  if (scanning) return; scanning = true;
  const seen = new Map();
  for (const trip of state.data.trips){
    if (routeOf(trip).type !== ED.kind) continue;
    for (let i = 0; i < trip.stops.length - 1; i++){
      const k = secKey(trip, i); if (!seen.has(k)) seen.set(k, {trip, i, k});
    }
  }
  const items = [...seen.values()]; let at = 0;
  const step = () => {
    const t0 = performance.now();
    while (at < items.length && performance.now() - t0 < 40){
      const it = items[at++]; it.m = measure(it.trip, it.i); SCORES.set(it.k, it.m);
    }
    $a("admScanSt").textContent = `${at} / ${items.length}`;
    if (at < items.length) return setTimeout(step, 0);
    scanning = false;
    const bad = items.filter(it => it.m.score != null && it.m.score >= 4).sort((a, b) => b.m.score - a.m.score).slice(0, 150);
    $a("admScanSt").textContent = `${items.length} sections, ${bad.length} look wrong`;
    $a("admProbList").innerHTML = bad.map((it, n) => `<div class="seg" data-n="${n}">
      <span class="dot" style="background:${scoreColor(it.m.score)}"></span>
      <span style="flex:1"><b>${esc(routeName(it.trip))}</b> ${esc(it.trip.stops[it.i][4])} → ${esc(it.trip.stops[it.i+1][4])}${OVR.sections.has(it.k) ? " ✎" : ""}</span>
      <span class="muted">${it.m.label}</span></div>`).join("");
    $a("admProbList").querySelectorAll(".seg").forEach(el => el.onclick = () => { const it = bad[+el.dataset.n]; openSection(it.trip, it.i); });
  };
  step();
}

// ---------- map layers ----------
const EMPTY = {type:"FeatureCollection", features:[]};
function ensureLayers(){
  if (map.getSource("adm-edit")) return;
  for (const id of ["adm-auto", "adm-edit", "adm-vtx", "adm-wp", "adm-play", "adm-pat", "adm-lbl"]) map.addSource(id, {type:"geojson", data:EMPTY});
  map.addLayer({id:"adm-pat", type:"line", source:"adm-pat", paint:{"line-color":"#7a62ff", "line-width":3, "line-opacity":0.35}});
  map.addLayer({id:"adm-auto", type:"line", source:"adm-auto", paint:{"line-color":"#9aa6bd", "line-width":3, "line-dasharray":[1.5, 1.5]}});
  map.addLayer({id:"adm-edit", type:"line", source:"adm-edit", layout:{"line-join":"round", "line-cap":"round"},
                paint:{"line-color":["case", ["get", "sel"], "#ff3b5c", "#ff2bd6"], "line-width":["case", ["get", "sel"], 6, 4]}});
  map.addLayer({id:"adm-vtx", type:"circle", source:"adm-vtx",
                paint:{"circle-radius":["case", ["get", "end"], 8, ["get", "sel"], 7, 5],
                       "circle-color":["case", ["get", "sel"], "#ff3b5c", ["get", "end"], "#ffffff", "#ff2bd6"],
                       "circle-stroke-color":"#111622", "circle-stroke-width":2}});
  map.addLayer({id:"adm-wp", type:"circle", source:"adm-wp", paint:{"circle-radius":8, "circle-color":"#ffb020", "circle-stroke-color":"#111622", "circle-stroke-width":2}});
  map.addLayer({id:"adm-lbl", type:"symbol", source:"adm-lbl",
                layout:{"text-field":["get", "name"], "text-size":13, "text-font":["Noto Sans Regular"], "text-offset":[0, -1.5],
                        "text-anchor":"bottom", "text-allow-overlap":true},
                paint:{"text-color":"#ffffff", "text-halo-color":"#5b3df5", "text-halo-width":2.2}});
  map.addLayer({id:"adm-play", type:"circle", source:"adm-play", paint:{"circle-radius":9, "circle-color":"#ffe14d", "circle-stroke-color":"#111622", "circle-stroke-width":3}});
}
function line(pts, props = {}){ return {type:"Feature", properties:props, geometry:{type:"LineString", coordinates:pts}}; }
function point(p, props = {}){ return {type:"Feature", properties:props, geometry:{type:"Point", coordinates:p}}; }
function render(){
  ensureLayers();
  const pts = ED.pts || [];
  const feats = pts.length >= 2 ? [line(pts)] : [];
  // selected stretches in red
  const sel = [...ED.sel].sort((a, b) => a - b);
  for (let k = 0; k < sel.length; k++){
    let a = sel[k], b = a; while (k + 1 < sel.length && sel[k+1] === b + 1){ b = sel[++k]; }
    const lo = Math.max(0, a - 1), hi = Math.min(pts.length - 1, b + 1);
    feats.push(line(pts.slice(lo, hi + 1), {sel:true}));
  }
  map.getSource("adm-edit").setData({type:"FeatureCollection", features:feats});
  const showAll = map.getZoom() >= 15 || pts.length <= 60;
  map.getSource("adm-vtx").setData({type:"FeatureCollection", features:pts.map((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    return (end || showAll) ? point(p, {i, end, sel:ED.sel.has(i)}) : null; }).filter(Boolean)});
  map.getSource("adm-auto").setData(ED.auto ? {type:"FeatureCollection", features:[line(ED.auto)]} : EMPTY);
  if (ED.sec && pts.length){
    const st = ED.sec.trip.stops, nm = s => s.border ? "City limit" : s[4];
    map.getSource("adm-lbl").setData({type:"FeatureCollection", features:[point(pts[0], {name:"A · " + nm(st[ED.sec.i])}), point(pts.at(-1), {name:"B · " + nm(st[ED.sec.i + 1])})]});
  }
  map.getSource("adm-wp").setData({type:"FeatureCollection", features:(ED.mode === "draw" ? ED.draw : ED.wps).map(p => point(p))});
  $a("admDel").disabled = !ED.sel.size;
  $a("admUndo").disabled = !ED.undo.length;
  if (ED.sec){
    const L = pathLen(pts);
    $a("admEdInfo").textContent = `${pts.length} points · ${Math.round(L)} m${ED.dirty ? " · changed, not applied" : ""}` +
      (OVR.sections.has(ED.sec.k) ? " · hand-edited" : " · automatic");
  }
}
map.on("zoomend", () => ED.sec && render());

// ---------- open a section ----------
function autoPath(trip, i, k){
  const had = OVR.sections.get(k);
  OVR.sections.delete(k); trip._segs = null;
  let pts; try { pts = clone(tripSeg(trip, i).pts); } finally { if (had) OVR.sections.set(k, had); trip._segs = null; }
  return pts;
}
function sharedBy(k){                             // lines (and trip counts) that run this exact section
  const c = new Map();
  for (const t of state.data.trips){
    if (routeOf(t).type !== ED.kind) continue;
    const st = t.stops;
    for (let j = 0; j < st.length - 1; j++) if (secKey(t, j) === k){ const n = routeName(t); c.set(n, (c.get(n) || 0) + 1); break; }
  }
  return [...c].sort((a, b) => b[1] - a[1]);
}
function openSection(trip, i){
  if (ED.dirty && !confirm("Discard the changes to the current section?")) return;
  stopPreview();
  const k = secKey(trip, i), st = trip.stops;
  ED.sec = {trip, i, k}; ED.sel.clear(); ED.undo = []; ED.draw = []; ED.wps = []; ED.dirty = false;
  ED.auto = autoPath(trip, i, k);
  const ov = OVR.sections.get(k);
  ED.pts = ov ? clone(ov.pts) : simplify(clone(tripSeg(trip, i).pts), 0.25);
  setMode("edit");
  $a("admEd").style.display = "";
  panel.querySelector(".body").scrollTop = 0;
  const isDepot = /Straßenbahnhof|Betriebshof/i.test((st.find(s => !s.border)?.[4] || "") + "|" + ([...st].reverse().find(s => !s.border)?.[4] || ""));
  const shared = sharedBy(k), others = shared.filter(([n]) => n !== routeName(trip));
  $a("admEdTitle").innerHTML = `<b>${esc(routeName(trip))}</b> → ${esc(trip.headsign)}${isDepot ? ' <span class="muted">(depot run)</span>' : ""}<br>${i+1}/${st.length - 1}. ${esc(st[i].border ? "Border" : st[i][4])} → ${esc(st[i+1].border ? "Border" : st[i+1][4])}` +
    `<div class="muted" style="margin-top:3px">Used by ${shared.map(([n, c]) => `<b>${esc(n)}</b> (${c} trips)`).join(", ")}` +
    (others.length ? ` — <span style="color:#ffd479">an edit here changes all of them</span>` : "") + `</div>`;
  // the whole direction faintly, for context
  const all = []; for (let j = 0; j < st.length - 1; j++) all.push(line(tripSeg(trip, j).pts));
  ensureLayers(); map.getSource("adm-pat").setData({type:"FeatureCollection", features:all});
  const b = new maplibregl.LngLatBounds(); for (const p of [...ED.pts, ...ED.auto]) b.extend(p);
  const wide = innerWidth > 700;
  map.fitBounds(b, {padding:{top:60, bottom:wide ? 60 : innerHeight*0.5, left:60, right:wide ? 420 : 40}, maxZoom:18.2, pitch:0, bearing:map.getBearing(), duration:600});
  msg(""); render(); fillSegs();
}

// ---------- editing ----------
function pushUndo(){ ED.undo.push(clone(ED.pts)); if (ED.undo.length > 80) ED.undo.shift(); }
function changed(){ ED.dirty = true; render(); }
function setMode(m){
  ED.mode = m; ED.draw = []; A.capturing = !!ED.sec;
  for (const [id, mm] of [["admMEdit", "edit"], ["admMDraw", "draw"], ["admMRoute", "route"]]) $a(id).classList.toggle("on", m === mm);
  $a("admDone").style.display = m === "draw" ? "" : "none";
  $a("admClearWp").style.display = m === "route" ? "" : "none";
  $a("admModeHint").textContent = {
    edit:"Drag a point to move it. Tap the line to add a point. Tap points to select (Shift: a range), then Delete.",
    draw:"Tap the map from the first stop towards the second, then “Done drawing”. Straight lines between your taps.",
    route:"Tap via points the vehicle must pass; each leg follows the tracks. Tap a via point again to remove it."}[m];
  if (ED.sec) render();
}
function deleteSelected(){
  if (!ED.sel.size) return;
  pushUndo();
  ED.pts = ED.pts.filter((p, i) => !ED.sel.has(i) || i === 0 || i === ED.pts.length - 1);
  ED.sel.clear(); changed(); msg("Deleted. The neighbours are joined straight; Snap or Route on tracks if needed.");
}
function nearestOnLine(lngLat){                    // closest spot on the edited line (screen px)
  const P = map.project(lngLat); let best = null;
  for (let i = 0; i < ED.pts.length - 1; i++){
    const a = map.project(ED.pts[i]), b = map.project(ED.pts[i+1]);
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx*dx + dy*dy;
    const t = l2 ? Math.max(0, Math.min(1, ((P.x-a.x)*dx + (P.y-a.y)*dy)/l2)) : 0;
    const d = Math.hypot(P.x - a.x - t*dx, P.y - a.y - t*dy);
    if (!best || d < best.d) best = {d, i, t};
  }
  return best;
}
function vertexAt(pt){
  const f = map.queryRenderedFeatures([[pt.x - 9, pt.y - 9], [pt.x + 9, pt.y + 9]], {layers:["adm-vtx"]});
  if (!f.length) return null;
  let best = null;
  for (const x of f){ const q = map.project(x.geometry.coordinates), d = Math.hypot(q.x - pt.x, q.y - pt.y); if (!best || d < best.d) best = {d, i:x.properties.i}; }
  return best.i;
}
function legOnTracks(kind, P, Q){
  const a = snapNearest(kind, ...XY(P), 40), b = snapNearest(kind, ...XY(Q), 40);
  if (!a || !b) return null;
  const r = routeOnTracks(kind, a, b, kind === "rail");
  return r ? r.map(LL) : null;
}
function rebuildRoute(){
  const kind = KINDS[ED.kind].snap, start = ED.pts[0], end = ED.pts.at(-1);
  // via points in the order they come along the current line
  const order = ED.wps.map(p => { const n = nearestOnLine(p); return {p, at:n ? n.i + n.t : 0}; }).sort((a, b) => a.at - b.at).map(o => o.p);
  const stops = [start, ...order, end], out = [start]; let failed = 0;
  for (let k = 0; k < stops.length - 1; k++){
    const leg = legOnTracks(kind, stops[k], stops[k+1]);
    if (leg) out.push(...leg); else failed++;
    out.push(stops[k+1]);
  }
  pushUndo();
  ED.pts = simplify(out.filter((p, i) => i === 0 || distM(p, out[i-1]) > 0.05), 0.2);
  ED.sel.clear(); changed();
  msg(failed ? `${failed} leg${failed > 1 ? "s" : ""} found no track connection (straight there). Add a via point on the right track.` : "Routed along the tracks.");
}

// pointer: drag vertices
function startDrag(e){
  if (!ED.sec || ED.mode !== "edit") return;
  const i = vertexAt(e.point); if (i == null) return;
  e.preventDefault(); ED.drag = {i, before:clone(ED.pts)}; ED.dragMoved = false;
  map.dragPan.disable(); map.getCanvas().style.cursor = "grabbing";
}
function moveDrag(e){
  if (!ED.drag) return;
  ED.pts[ED.drag.i] = [e.lngLat.lng, e.lngLat.lat]; ED.dragMoved = true; render();
}
function endDrag(){
  if (!ED.drag) return;
  if (ED.dragMoved){ ED.undo.push(ED.drag.before); ED.dirty = true; ED.dragAt = performance.now(); }
  ED.drag = null; map.dragPan.enable(); map.getCanvas().style.cursor = ""; render();
}
map.on("mousedown", startDrag); map.on("mousemove", moveDrag); map.on("mouseup", endDrag);
map.on("touchstart", e => { if (e.points?.length === 1) startDrag(e); });
map.on("touchmove", e => { if (ED.drag){ e.preventDefault(); moveDrag(e); } });
map.on("touchend", endDrag);
map.on("mousemove", e => {
  if (!ED.sec || ED.drag || ED.mode !== "edit") return;
  map.getCanvas().style.cursor = vertexAt(e.point) != null ? "grab" : "";
});

// taps
map.on("click", e => {
  if (!ED.sec) return;
  if (performance.now() - (ED.dragAt || 0) < 300) return;
  const ll = [e.lngLat.lng, e.lngLat.lat], shift = e.originalEvent?.shiftKey;
  if (ED.mode === "edit"){
    const vi = vertexAt(e.point);
    if (vi != null){
      if (shift && ED.lastSel != null){ const [a, b] = [Math.min(vi, ED.lastSel), Math.max(vi, ED.lastSel)]; for (let k = a; k <= b; k++) ED.sel.add(k); }
      else if (ED.sel.has(vi)) ED.sel.delete(vi); else ED.sel.add(vi);
      ED.lastSel = vi; render(); return;
    }
    const n = nearestOnLine(ll);
    if (n && n.d < 12){
      pushUndo(); ED.pts.splice(n.i + 1, 0, ll);
      // keep selection indices pointing at the same points
      ED.sel = new Set([...ED.sel].map(k => k > n.i ? k + 1 : k)); changed(); return;
    }
    if (ED.sel.size){ ED.sel.clear(); render(); }
  } else if (ED.mode === "draw"){
    ED.draw.push(ll); render();
    msg(`${ED.draw.length} point${ED.draw.length > 1 ? "s" : ""} — tap more, then “Done drawing”.`);
  } else if (ED.mode === "route"){
    const P = map.project(ll), hit = ED.wps.findIndex(w => { const q = map.project(w); return Math.hypot(q.x - P.x, q.y - P.y) < 12; });
    if (hit >= 0) ED.wps.splice(hit, 1); else ED.wps.push(ll);
    rebuildRoute();
  }
});
addEventListener("keydown", e => {
  if (!ED.sec || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key === "Delete" || e.key === "Backspace"){ e.preventDefault(); deleteSelected(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z"){ e.preventDefault(); $a("admUndo").click(); }
  else if (e.key === "Escape"){ ED.sel.clear(); render(); }
}, true);

// ---------- preview ----------
function stopPreview(){ if (ED.preview){ cancelAnimationFrame(ED.preview); ED.preview = 0; } if (map.getSource("adm-play")) map.getSource("adm-play").setData(EMPTY); }
function preview(){
  stopPreview();
  const seg = withCum(clone(ED.pts)), speed = ED.kind === 2 ? 60 : 35, t0 = performance.now();
  const step = now => {
    const d = ((now - t0)/1000*speed) % (seg.total + 30);
    const p = pointAtDist(seg, Math.min(d, seg.total), 0);
    map.getSource("adm-play").setData({type:"FeatureCollection", features:[point([p.lon, p.lat])]});
    ED.preview = requestAnimationFrame(step);
  };
  ED.preview = requestAnimationFrame(step);
}

// ---------- apply / reset ----------
function applyEdit(){
  if (!ED.sec) return;
  const {trip, i, k} = ED.sec, st = trip.stops;
  if (ED.pts.length < 2){ msg("A path needs at least two points."); return; }
  const dA = distM(ED.pts[0], [st[i][2], st[i][3]]), dB = distM(ED.pts.at(-1), [st[i+1][2], st[i+1][3]]);
  if ((dA > 60 || dB > 60) && !confirm(`The path ${dA > 60 ? `starts ${Math.round(dA)} m from “${st[i][4]}”` : ""}${dA > 60 && dB > 60 ? " and " : ""}${dB > 60 ? `ends ${Math.round(dB)} m from “${st[i+1][4]}”` : ""}.\n` +
      `Its ends are where vehicles halt, so the sections before and after will join it there. Apply anyway?`)) return;
  const entry = {pts:ED.pts.map(r6), line:routeName(trip), from:st[i][4], to:st[i+1][4], updated:new Date().toISOString()};
  OVR.sections.set(k, entry); pending[k] = entry; savePending(); clearPathCaches();
  ED.dirty = false; SCORES.set(k, measure(trip, i));
  msg("Applied — the vehicles use it now. “Save to sites” publishes it."); render(); fillSegs();
}
function resetEdit(){
  if (!ED.sec) return;
  const {trip, i, k} = ED.sec;
  OVR.sections.delete(k);
  if (OVR.base.sections?.[k]) pending[k] = null; else delete pending[k];
  savePending(); clearPathCaches(); ED.dirty = false;
  SCORES.set(k, measure(trip, i));
  ED.pts = simplify(clone(tripSeg(trip, i).pts), 0.25); ED.auto = clone(tripSeg(trip, i).pts); ED.undo = []; ED.sel.clear();
  msg("Back to the automatic path."); render(); fillSegs();
}

// ---------- saving ----------
function merged(){
  const out = {version:1, updated:new Date().toISOString(), sections:{...(OVR.base.sections || {})}};
  for (const [k, v] of Object.entries(pending)){ if (v) out.sections[k] = v; else delete out.sections[k]; }
  return out;
}
const b64enc = s => btoa(unescape(encodeURIComponent(s)));
const b64dec = s => decodeURIComponent(escape(atob(s.replace(/\n/g, ""))));
async function saveToGitHub(){
  const tok = localStorage.getItem(LS_TOKEN) || $a("admTok").value.trim();
  if (!tok){ document.querySelector("#adm details").open = true; alert("Add a GitHub token under “GitHub access” first."); return; }
  const btn = $a("admSave"); btn.disabled = true; btn.textContent = "Saving…";
  const H = {Authorization:"Bearer " + tok, Accept:"application/vnd.github+json"};
  const n = Object.keys(pending).length, done = [];
  try {
    let final = null;
    for (const repo of REPOS){
      const url = `https://api.github.com/repos/${repo}/contents/${FILE}`;
      const g = await fetch(url + "?ref=" + BRANCH, {headers:H, cache:"no-store"});
      let sha, cur = {version:1, sections:{}};
      if (g.ok){ const j = await g.json(); sha = j.sha; try { cur = JSON.parse(b64dec(j.content)); } catch (e) {} }
      else if (g.status !== 404) throw new Error(`${repo}: reading failed (${g.status})`);
      const out = {version:1, updated:new Date().toISOString(), sections:{...(cur.sections || {})}};
      for (const [k, v] of Object.entries(pending)){ if (v) out.sections[k] = v; else delete out.sections[k]; }
      const body = {message:`Line editor: ${n} section${n > 1 ? "s" : ""} edited`, content:b64enc(JSON.stringify(out, null, 1) + "\n"), branch:BRANCH};
      if (sha) body.sha = sha;
      const p = await fetch(url, {method:"PUT", headers:{...H, "Content-Type":"application/json"}, body:JSON.stringify(body)});
      if (!p.ok) throw new Error(`${repo}: saving failed (${p.status}) ${(await p.text()).slice(0, 120)}`);
      done.push(repo); final = out;
    }
    OVR.base = final; pending = {}; savePending();
    alert(`Saved to ${done.length} site repos. The sites update in about a minute.`);
  } catch (err){
    alert((done.length ? `Saved to ${done.join(", ")}, but: ` : "") + err.message + "\nYour changes are still kept in this browser.");
  } finally { btn.textContent = "Save to sites"; updateFooter(); }
}

// ---------- wiring ----------
function setKind(k){
  if (ED.dirty && !confirm("Discard the changes to the current section?")) return;
  ED.kind = k; ED.sec = null; ED.pts = null; ED.dirty = false; A.capturing = false; stopPreview();
  $a("admK0").classList.toggle("on", k === 0); $a("admK2").classList.toggle("on", k === 2);
  $a("admEd").style.display = "none"; $a("admProbList").innerHTML = ""; $a("admScanSt").textContent = "";
  if (map.getSource("adm-edit")) for (const id of ["adm-auto", "adm-edit", "adm-vtx", "adm-wp", "adm-pat", "adm-lbl"]) map.getSource(id).setData(EMPTY);
  fillRoutes();
}
$a("admK0").onclick = () => setKind(0); $a("admK2").onclick = () => setKind(2);
$a("admExit").onclick = () => { if (!ED.dirty || confirm("Leave without applying the current section?")) location.href = location.pathname; };
$a("admTabPick").onclick = () => { $a("admPick").style.display = ""; $a("admProb").style.display = "none"; $a("admTabPick").classList.add("on"); $a("admTabProb").classList.remove("on"); };
$a("admTabProb").onclick = () => { $a("admPick").style.display = "none"; $a("admProb").style.display = ""; $a("admTabProb").classList.add("on"); $a("admTabPick").classList.remove("on"); };
$a("admVeh").onclick = () => { const on = !(state.showTram && state.showTrain && state.showBus); state.showTram = state.showTrain = state.showBus = on; $a("admVeh").classList.toggle("on", !on); };
$a("admRoute").onchange = e => { ED.route = e.target.value; fillPatterns(); };
$a("admPattern").onchange = e => { ED.pattern = PATTERNS.filter(p => p.route === ED.route)[+e.target.value]; fillSegs(); };
$a("admScan").onclick = scanAll;
$a("admMEdit").onclick = () => setMode("edit");
$a("admMDraw").onclick = () => setMode("draw");
$a("admMRoute").onclick = () => { setMode("route"); msg("Tap via points on the tracks the vehicle should use."); };
$a("admDone").onclick = () => {
  if (!ED.draw.length){ msg("Tap the map first."); return; }
  pushUndo(); ED.pts = [ED.pts[0], ...ED.draw, ED.pts.at(-1)]; ED.draw = []; ED.sel.clear();
  setMode("edit"); changed(); msg("Drawn. Snap to tracks, or keep it as drawn.");
};
$a("admClearWp").onclick = () => { ED.wps = []; render(); };
$a("admDel").onclick = deleteSelected;
$a("admSnap").onclick = () => {
  const kind = KINDS[ED.kind].snap, dense = resample(ED.pts, 4).map(LL);
  dense[0] = ED.pts[0]; dense[dense.length - 1] = ED.pts.at(-1);
  const sn = snapPath(dense, kind);
  if (sn === dense){ msg("Could not snap: too far from the tracks here. Try Route on tracks with via points."); return; }
  pushUndo(); ED.pts = simplify(sn, 0.2); ED.sel.clear(); changed(); msg("Snapped to the tracks.");
};
$a("admSmooth").onclick = () => {
  pushUndo();
  if (ED.sel.size){
    const s = [...ED.sel].sort((a, b) => a - b), lo = Math.max(0, s[0] - 1), hi = Math.min(ED.pts.length - 1, s.at(-1) + 1);
    const mid = roundCorners(ED.pts.slice(lo, hi + 1), 18);
    ED.pts = [...ED.pts.slice(0, lo), ...mid, ...ED.pts.slice(hi + 1)];
  } else ED.pts = roundCorners(ED.pts, 18);
  ED.sel.clear(); changed();
};
$a("admUndo").onclick = () => { if (ED.undo.length){ ED.pts = ED.undo.pop(); ED.sel.clear(); ED.dirty = true; render(); } };
$a("admPlay").onclick = () => { if (ED.preview) { stopPreview(); $a("admPlay").textContent = "▶ Preview"; } else { preview(); $a("admPlay").textContent = "■ Stop"; } };
$a("admApply").onclick = applyEdit;
$a("admCancel").onclick = () => { if (ED.sec){ ED.dirty = false; openSection(ED.sec.trip, ED.sec.i); } };
$a("admReset").onclick = () => { if (confirm("Remove the hand edit of this section?")) resetEdit(); };
$a("admPrev").onclick = () => { if (ED.sec && ED.sec.i > 0) openSection(ED.sec.trip, ED.sec.i - 1); };
$a("admNext").onclick = () => { if (ED.sec && ED.sec.i < ED.sec.trip.stops.length - 2) openSection(ED.sec.trip, ED.sec.i + 1); };
$a("admRev").onclick = () => {
  if (!ED.sec) return;
  const {trip, i} = ED.sec, a = ovStopKey(trip.stops[i+1]), b = ovStopKey(trip.stops[i]);
  // the same line first (its regular runs before depot runs), then any line on that stretch
  const same = PATTERNS.filter(p => p.route === routeName(trip)), others = state.data.trips.filter(t => routeOf(t).type === ED.kind);
  for (const t of [...same.map(p => p.trip), ...others]){
    for (let j = 0; j < t.stops.length - 1; j++) if (ovStopKey(t.stops[j]) === a && ovStopKey(t.stops[j+1]) === b) return openSection(t, j);
  }
  // other platforms: the closest pair by distance
  let best = null;
  for (const t of state.data.trips){
    if (routeOf(t).type !== ED.kind || routeName(t) !== routeName(trip)) continue;
    for (let j = 0; j < t.stops.length - 1; j++){
      const d = distM([t.stops[j][2], t.stops[j][3]], [trip.stops[i+1][2], trip.stops[i+1][3]]) + distM([t.stops[j+1][2], t.stops[j+1][3]], [trip.stops[i][2], trip.stops[i][3]]);
      if (d < 120 && (!best || d < best.d)) best = {t, j, d};
    }
  }
  if (best) openSection(best.t, best.j); else msg("No section in the other direction here.");
};
$a("admTokSave").onclick = () => { const v = $a("admTok").value.trim(); if (v) localStorage.setItem(LS_TOKEN, v); msg("Token kept in this browser."); };
$a("admTokDel").onclick = () => { localStorage.removeItem(LS_TOKEN); $a("admTok").value = ""; };
$a("admSave").onclick = saveToGitHub;
$a("admDl").onclick = () => {
  const blob = new Blob([JSON.stringify(merged(), null, 1)], {type:"application/json"});
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "overrides.json"; a.click();
};
$a("admUp").onclick = () => $a("admFile").click();
$a("admFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); let n = 0;
    for (const [k, v] of Object.entries(j.sections || {})) if (v?.pts?.length >= 2){ pending[k] = v; n++; }
    savePending(); applyPendingToLive(); fillSegs(); alert(`Loaded ${n} sections (not saved to the sites yet).`);
  } catch (err){ alert("Not a valid overrides.json"); }
};

// ---------- start ----------
function start(){
  if (!state.data || !SNAP.ready){ setTimeout(start, 300); return; }
  applyPendingToLive();
  state.playing = false;
  updateFooter(); fillRoutes();
  A.ready = true;
}
A._ed = ED; A._open = openSection;                 // (for tests and the console)
start();
})();
