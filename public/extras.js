/* Billboards in the 3D city (billboards.json) and the visitor counter (api/visits.js).
   A board is free until it has an "img" (picture, 4:3) in billboards.json; "partner" and "url" fill the card that opens on a tap.
   Uses city3d.js (C_KX, C_KY, the buildings layer), models3d.js (G3, mergeParts) and scene3d.js (mercOrigin). */
"use strict";
const ADS = {list:[], contact:"", geo:null, mats:new Map(), W:3.9, H:2.9, Z:1.9};
const adText = () => LANG === "de" ? {free:"Freie Werbefläche", body:"Hier könnte Ihre Werbung stehen: für Ihre Marke, Ihr Geschäft oder als Partner. Schreiben Sie uns für ein Angebot.", ask:"✉️ Anfragen", visit:"Zur Website", ad:"Anzeige", subj:"Werbefläche im 3D-Leipzig"}
                                   : {free:"Free advertising space", body:"Your ad could be here: for your brand, your shop or as a partner. Write to us for an offer.", ask:"✉️ Get in touch", visit:"Visit website", ad:"Advertisement", subj:"Advertising space in 3D Leipzig"};
fetch("billboards.json", {cache:"no-cache"}).then(r => r.ok ? r.json() : null).then(d => { if (d){ ADS.contact = d.contact; ADS.list = d.boards; map.triggerRepaint(); } }).catch(() => {});

// the poster of a free board
function freePoster(){
  const c = document.createElement("canvas"); c.width = 1024; c.height = 768; const g = c.getContext("2d"), F = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, 1024, 768);
  g.strokeStyle = "#c9c5ba"; g.lineWidth = 5; g.setLineDash([26, 18]); g.strokeRect(40, 40, 944, 688); g.setLineDash([]);
  g.textAlign = "center"; g.fillStyle = "#1d2b3a"; g.font = "800 92px " + F; g.fillText("Hier könnte Ihre", 512, 205); g.fillText("Werbung stehen", 512, 310);
  g.fillStyle = "#5d6b79"; g.font = "600 60px " + F; g.fillText("Your ad here", 512, 415);
  g.fillStyle = "#ffcb05"; g.fillRect(40, 520, 944, 208); g.fillStyle = "#1d2b3a"; g.font = "600 44px " + F; g.fillText("Kontakt · Contact", 512, 592); g.font = "800 66px " + F; g.fillText(ADS.contact, 512, 676, 900);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
function adMaterial(b){
  const k = b.img || ""; let m = ADS.mats.get(k);
  if (!m){ m = new THREE.MeshBasicMaterial({map:k ? new THREE.TextureLoader().load(k, () => map.triggerRepaint()) : freePoster()}); ADS.mats.set(k, m); }
  return m;
}
function adGeometry(){
  const {W, H, Z} = ADS, D = [0.24, 0.27, 0.30], y = Z + H/2, parts = [];                       // front towards +x
  for (const s of [-1, 1]) parts.push([G3.box(0.16, 0.16, Z + 0.1, 0, s*W*0.3, (Z + 0.1)/2), D], [G3.box(0.5, 0.5, 0.12, 0, s*W*0.3, 0.06), [0.62, 0.61, 0.58]]);
  parts.push([G3.box(0.22, W, H, 0, 0, y), [0.86, 0.87, 0.87]]);
  for (const s of [-1, 1]) parts.push([G3.box(0.34, W + 0.24, 0.12, 0, 0, y + s*(H/2 + 0.02)), D], [G3.box(0.34, 0.12, H + 0.1, 0, s*(W/2 + 0.06), y), D]);
  const P = [], U = [];
  for (const s of [1, -1]) for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]){ P.push(s*0.125, s*(u - 0.5)*W, y + (v - 0.5)*H); U.push(u, v); }
  const f = new THREE.BufferGeometry(); f.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); f.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  return {body:mergeParts(parts), face:f};
}
function placeBillboards(layer, o, m0){                           // called by the buildings layer for every picture
  ADS.layer = layer; const on = map.getZoom() >= 15.5, v = 1 - 0.28*(atm.windows || 0);
  for (const b of ADS.list){
    b.G = b.G || mercOrigin(...b.at); const x = (b.G.x - o.x)/m0, y = -(b.G.y - o.y)/m0, near = on && x*x + y*y < 1500*1500;
    if (!near){ if (b.mesh) b.mesh.visible = false; continue; }
    if (!b.mesh){
      const g = ADS.geo = ADS.geo || adGeometry(); ADS.bodyMat = ADS.bodyMat || new THREE.MeshLambertMaterial({vertexColors:true});
      b.mesh = new THREE.Group(); b.mesh.add(new THREE.Mesh(g.body, ADS.bodyMat), new THREE.Mesh(g.face, adMaterial(b))); b.mesh.matrixAutoUpdate = false;
      for (const q of b.mesh.children) q.frustumCulled = false; layer.scene.add(b.mesh);
    }
    if (b.mesh.parent !== layer.scene) layer.scene.add(b.mesh);
    b.mesh.visible = true; b.mesh.children[1].material.color.setScalar(v);
    b.mesh.matrix.makeRotationZ(b.a*Math.PI/180).scale(new THREE.Vector3(b.G.m/m0, b.G.m/m0, b.G.m/m0)).setPosition(x, y, 0);
  }
}
function billboardAt(pt){                                         // the board under a tap, the nearest first
  if (!ADS.layer) return null; const w = map.getCanvas().clientWidth, h = map.getCanvas().clientHeight; let best = null, d0 = Infinity;
  for (const b of ADS.list){
    if (!b.mesh?.visible) continue; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, dep = 0, ok = true;
    for (const s of [-1, 1]) for (const z of [ADS.Z, ADS.Z + ADS.H]){
      const q = new THREE.Vector4(0, s*ADS.W/2, z, 1).applyMatrix4(b.mesh.matrix).applyMatrix4(ADS.layer.camera.projectionMatrix); if (q.w <= 0){ ok = false; break; }
      const X = (q.x/q.w + 1)*w/2, Y = (1 - q.y/q.w)*h/2; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); dep = q.w;
    }
    if (!ok || y1 - y0 < 9 || dep >= d0) continue;                // too small to be meant
    if (pt.x > x0 - 6 && pt.x < x1 + 6 && pt.y > y0 - 6 && pt.y < y1 + 6){ best = b; d0 = dep; }
  }
  return best;
}
function showBillboard(b){
  const c = $("adCard"), T = adText(), mk = (tag, txt, cls) => { const e = document.createElement(tag); e.textContent = txt; if (cls) e.className = cls; return e; };
  c.classList.remove("fb"); c.replaceChildren(); const x = mk("button", "×", "close"); x.setAttribute("aria-label", t("Close")); x.onclick = () => c.style.display = "none";
  const go = mk("a", b.img ? T.visit : T.ask, "go");
  if (!b.img) go.href = `mailto:${ADS.contact}?subject=${encodeURIComponent(`${T.subj} – Nr. ${b.id}, ${b.name}`)}`; else if (/^https:\/\//.test(b.url || "")){ go.href = b.url; go.target = "_blank"; go.rel = "noopener sponsored"; }
  c.append(x, mk("h2", b.img ? b.partner || T.ad : T.free), mk("small", (b.img ? T.ad + " · " : "") + `Nr. ${b.id} · ${b.name}`), ...(b.img ? [] : [mk("p", T.body)]), ...(go.href ? [go] : []), ...(b.img ? [] : [mk("small", ADS.contact, "mail")]));
  c.style.display = "block";
}

/* ---------------- visitor counter: one call per visit, a reload does not count again ---------------- */
const VISITS = {n:null};
function renderVisits(){
  const e = document.getElementById("visits"); if (!e || !VISITS.n) return;
  const f = v => v.toLocaleString(LANG === "de" ? "de-DE" : "en-GB");
  e.textContent = LANG === "de" ? `👁 ${f(VISITS.n.total)} Besuche · heute ${f(VISITS.n.today)}` : `👁 ${f(VISITS.n.total)} visits · ${f(VISITS.n.today)} today`; e.style.display = "";
}
if (!["localhost", "127.0.0.1"].includes(location.hostname) || new URLSearchParams(location.search).has("visits")) addEventListener("load", () => setTimeout(() => {
  const again = ["reload", "back_forward"].includes(performance.getEntriesByType("navigation")[0]?.type);
  fetch("/api/visits", {method:again ? "GET" : "POST"}).then(r => r.ok ? r.json() : null).then(d => { if (d && d.total > 0){ VISITS.n = d; renderVisits(); } }).catch(() => {});
}, 2500));

/* ---------------- feedback: the speech bubble in the menu bar, a short form, a mail to the maker (api/feedback.js) ---------------- */
const FB = {to:"malla_007@outlook.de", ready:false, text:"", mail:""};
const fbText = () => LANG === "de"
  ? {about:"Über diese Karte", h:"Dein Feedback", ph:"Was gefällt dir? Was stimmt nicht?", mail:"Deine E-Mail (nur für eine Antwort, freiwillig)", go:"Senden", app:"Per E-Mail senden", busy:"Wird gesendet …", ok:"Danke! Deine Nachricht ist angekommen.", bad:"Das hat nicht geklappt. Bitte per E-Mail senden:", short:"Bitte schreib ein paar Worte.", addr:"Die E-Mail-Adresse stimmt nicht.", note:"Der Kartenausschnitt und die Bildschirmgröße werden mitgeschickt, nicht dein Standort."}
  : {about:"About this map", h:"Your feedback", ph:"What do you like? What is wrong?", mail:"Your e-mail (only for a reply, optional)", go:"Send", app:"Send by e-mail", busy:"Sending …", ok:"Thank you! Your message has arrived.", bad:"That did not work. Please send it by e-mail:", short:"Please write a few words.", addr:"That e-mail address is not right.", note:"The map view and screen size are sent with it, not your location."};
const fbInfo = () => { const c = map.getCenter(); return `Karte ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}, Zoom ${map.getZoom().toFixed(1)}, Uhr ${$("clock").textContent}, ${innerWidth}x${innerHeight}, ${LANG}`; };
const fbMailto = () => `mailto:${FB.to}?subject=${encodeURIComponent("Feedback Leipzig Netz")}&body=${encodeURIComponent(FB.text.slice(0, 1500) + "\n\n--\n" + fbInfo())}`;
function showFeedback(failed){
  const c = $("adCard"), T = fbText(), mk = (tag, o = {}) => Object.assign(document.createElement(tag), o), close = () => { c.style.display = "none"; c.classList.remove("fb"); };
  const x = mk("button", {textContent:"×", className:"close", onclick:close}); x.setAttribute("aria-label", t("Close"));
  const text = mk("textarea", {placeholder:T.ph, value:FB.text, maxLength:2000, rows:4, oninput:() => { FB.text = text.value; }}); text.setAttribute("aria-label", T.h);
  const mail = mk("input", {type:"email", placeholder:T.mail, value:FB.mail, maxLength:200, autocomplete:"email", oninput:() => { FB.mail = mail.value; }}); mail.setAttribute("aria-label", T.mail);
  const site = mk("input", {type:"text", tabIndex:-1, autocomplete:"off", className:"hp"}); site.setAttribute("aria-hidden", "true");
  const msg = mk("small", {className:"msg", textContent:failed ? T.bad : ""}); msg.setAttribute("role", "status");
  const direct = FB.ready && !failed, go = mk("button", {type:"button", className:"go", textContent:direct ? T.go : T.app});
  go.onclick = async () => {
    if (text.value.trim().length < 3){ msg.textContent = T.short; text.focus(); return; }
    if (!direct){ location.href = fbMailto(); return; }
    if (mail.value && !mail.checkValidity()){ msg.textContent = T.addr; mail.focus(); return; }
    go.disabled = true; msg.textContent = T.busy;
    const ok = await fetch("/api/feedback", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({text:text.value, mail:mail.value.trim(), site:site.value, info:fbInfo()})}).then(r => r.ok, () => false);
    if (!ok){ if (go.isConnected) showFeedback(true); return; }
    FB.text = ""; if (go.isConnected) c.replaceChildren(x, mk("h2", {textContent:T.ok}));
  };
  c.replaceChildren(x, mk("h2", {textContent:T.h}), text, ...(direct ? [mail, site] : []), go, msg, mk("small", {textContent:T.note}), mk("button", {type:"button", className:"aboutLink", textContent:T.about, onclick:() => { close(); $("about").style.display = "block"; }}));
  c.classList.add("fb"); c.style.display = "block";
}
{
  const chip = $("fbBtn");
  chip.onclick = async e => { e.stopPropagation(); chip.disabled = true; FB.ready = await fetch("/api/feedback", {signal:AbortSignal.timeout(2500)}).then(r => r.json()).then(d => d.ready === true).catch(() => false); chip.disabled = false; showFeedback(); };
  // on phones it sits in the corner of the map, under the zoom buttons
  const box = document.createElement("div"); box.id = "fbMap"; box.className = "maplibregl-ctrl maplibregl-ctrl-group"; box.innerHTML = `<button type="button" title="Feedback" aria-label="Feedback">${chip.querySelector("svg").outerHTML}</button>`; box.firstChild.onclick = e => { e.stopPropagation(); chip.click(); };
  document.querySelector(".maplibregl-ctrl-bottom-right").append(box);
  for (const k of ["keydown", "keyup"]) $("adCard").addEventListener(k, e => e.stopPropagation());          // letters in the form do not steer the walk
}
