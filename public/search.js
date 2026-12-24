/* Search: type a stop or an address, the map moves there.
   Stops come from the timetable; addresses from Photon (OpenStreetMap geocoder by komoot), limited to Leipzig.
   Uses globals of the main page: map, maplibregl, state, stopIndex, showStop, LANG. */
"use strict";
(function(){
  const de = () => typeof LANG !== "undefined" && LANG === "de";
  const T = (en, d) => de() ? d : en;
  const css = document.createElement("style");
  css.textContent = `
#searchBtn{font-size:15px;padding:6px 10px}
#searchPanel{position:fixed;left:50%;top:10px;transform:translateX(-50%);width:min(560px,calc(100% - 20px));z-index:60;
  background:rgba(255,255,255,.97);border:1px solid #d7dee8;border-radius:16px;box-shadow:0 10px 30px rgba(20,30,50,.22);
  display:none;overflow:hidden;font:15px Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b2430}
#searchPanel .row{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #eef1f5}
#searchPanel input{flex:1;border:0;outline:0;font-size:17px;background:transparent;color:inherit;min-width:0}
#searchPanel .x{border:0;background:#eef1f5;border-radius:10px;width:34px;height:34px;font-size:18px;cursor:pointer;color:#445}
#searchPanel ul{list-style:none;margin:0;padding:4px 0;max-height:min(60vh,420px);overflow:auto}
#searchPanel li{display:flex;gap:10px;align-items:center;padding:9px 14px;cursor:pointer}
#searchPanel li:hover,#searchPanel li.on{background:#eef4ff}
#searchPanel li .ic{width:22px;text-align:center;flex:none}
#searchPanel li .tx{min-width:0;flex:1}
#searchPanel li .walk{border:0;background:#eef1f5;border-radius:10px;width:40px;height:36px;font-size:17px;cursor:pointer;flex:none}
body.night #searchPanel li .walk{background:#2a3342}
#searchPanel li .t1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#searchPanel li .t2{font-size:12.5px;color:#6b7686;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#searchPanel .msg{padding:12px 14px;color:#6b7686;font-size:13.5px}
body.night #searchPanel{background:rgba(24,30,40,.97);border-color:#334;color:#e6ebf2}
body.night #searchPanel .row{border-color:#2a3342} body.night #searchPanel .x{background:#2a3342;color:#cdd}
body.night #searchPanel li:hover,body.night #searchPanel li.on{background:#26344a}`;
  document.head.appendChild(css);

  const btn = document.createElement("button");
  btn.className = "ctl"; btn.id = "searchBtn"; btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';
  btn.title = btn.ariaLabel = "Search";
  const about = document.getElementById("aboutBtn");
  about.parentNode.insertBefore(btn, about);

  const panel = document.createElement("div");
  panel.id = "searchPanel";
  panel.innerHTML = `<div class="row"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input id="searchInput" type="text" autocomplete="off" enterkeyhint="search" spellcheck="false">
    <button class="x" id="searchClose" aria-label="Close">×</button></div><ul id="searchList"></ul>`;
  document.body.appendChild(panel);
  const input = panel.querySelector("#searchInput"), list = panel.querySelector("#searchList");
  let marker = null, timer = null, seq = 0, items = [], active = -1;

  const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss")
                     .replace(/str\.?(\s|$)/g, "strasse$1").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  function open(){
    input.placeholder = T("Address, stop or sight", "Adresse, Haltestelle, Sehenswürdigkeit");
    panel.style.display = "block"; input.value = ""; render(sightsFor(""), ""); setTimeout(() => input.focus(), 30);
  }
  function close(){ panel.style.display = "none"; input.blur(); }
  btn.onclick = open;
  panel.querySelector("#searchClose").onclick = close;
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && panel.style.display === "block") close();
    if ((e.key === "/" || (e.key === "k" && (e.ctrlKey || e.metaKey))) && panel.style.display !== "block"
        && !/input|textarea|select/i.test(document.activeElement?.tagName || "")){ e.preventDefault(); open(); }
  });

  // the sights of explore3d.js: a tap moves the map there, the button on the right starts a walk
  function sightsFor(q){
    if (typeof SIGHTS === "undefined") return [];
    const nq = norm(q);
    return SIGHTS.filter(s => !nq || norm(s.en).includes(nq) || norm(s.de).includes(nq))
      .map(s => ({kind:"sight", ic:s.icon, t1:T(s.en, s.de), t2:T("Sight", "Sehenswürdigkeit"), lon:s.lon, lat:s.lat, sight:s}));
  }
  function stopsFor(q){
    if (typeof stopIndex === "undefined" || !stopIndex.size) return [];
    const nq = norm(q), seen = new Map();
    for (const e of stopIndex.values()){
      const n = norm(e.name);
      const pos = n.indexOf(nq);
      if (pos < 0) continue;
      const score = (pos === 0 ? 0 : 1) + n.length/100;
      const cur = seen.get(e.name);
      if (!cur) seen.set(e.name, {e, score, keys:[e.key]}); else cur.keys.push(e.key);
    }
    return [...seen.values()].sort((a, b) => a.score - b.score).slice(0, 5).map(({e, keys}) => {
      const lines = new Set();
      for (const k of keys) for (const l of stopIndex.get(k).lines.values()) lines.add(l.name);
      const ic = e.type === 0 ? "🚋" : e.type === 2 ? "🚆" : "🚌";
      return {kind:"stop", ic, t1:e.name, t2:[...lines].slice(0, 8).join(" · "), lon:e.lon, lat:e.lat, key:e.key};
    });
  }
  async function placesFor(q, my){
    const u = "https://photon.komoot.io/api/?q=" + encodeURIComponent(q) + "&lang=" + (de() ? "de" : "en") +
              "&limit=7&lat=51.34&lon=12.375&bbox=12.23,51.23,12.55,51.45";
    try {
      const r = await fetch(u); if (!r.ok) return [];
      const j = await r.json();
      if (my !== seq) return null;
      const seen = new Set();
      return (j.features || []).map(f => {
        const p = f.properties || {}, [lon, lat] = f.geometry.coordinates;
        const street = [p.street, p.housenumber].filter(Boolean).join(" ");
        const t1 = p.name || street || p.city || "";
        const t2 = [p.name ? street : "", p.district || p.locality || "", [p.postcode, p.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
        const ic = p.osm_key === "highway" ? "🛣️" : p.housenumber ? "🏠" : p.osm_key === "amenity" || p.osm_key === "shop" ? "📍" :
                   p.osm_key === "tourism" || p.osm_key === "historic" ? "🏛️" : p.osm_key === "leisure" ? "🌳" : "📍";
        const ext = p.extent ? [p.extent[0], p.extent[3], p.extent[2], p.extent[1]] : null;   // west, south, east, north
        return {kind:"place", ic, t1, t2, lon, lat, ext, house:!!p.housenumber};
      }).filter(x => { const k = x.t1 + "|" + x.t2; if (!x.t1 || seen.has(k)) return false; seen.add(k); return true; });
    } catch (e){ return []; }
  }
  function render(arr, msg){
    items = arr; active = arr.length ? 0 : -1;
    list.innerHTML = "";
    if (!arr.length && msg){ const d = document.createElement("div"); d.className = "msg"; d.textContent = msg; list.appendChild(d); return; }
    arr.forEach((it, i) => {
      const li = document.createElement("li");
      if (i === active) li.className = "on";
      li.innerHTML = `<span class="ic"></span><div class="tx"><div class="t1"></div><div class="t2"></div></div>`;
      li.querySelector(".ic").textContent = it.ic; li.querySelector(".t1").textContent = it.t1; li.querySelector(".t2").textContent = it.t2 || "";
      li.onclick = () => go(it);
      if (it.sight){ const b = document.createElement("button"); b.className = "walk"; b.textContent = "🚶"; b.title = b.ariaLabel = T("Walk there: ", "Zu Fuß dorthin: ") + it.t1; b.onclick = e => { e.stopPropagation(); close(); goToSight(it.sight); }; li.appendChild(b); }
      list.appendChild(li);
    });
  }
  input.addEventListener("input", () => {
    const q = input.value.trim(), my = ++seq;
    clearTimeout(timer);
    if (q.length < 2){ render(sightsFor(""), ""); return; }
    const stops = sightsFor(q).concat(stopsFor(q));
    render(stops, T("Searching…", "Suche…"));
    timer = setTimeout(async () => {
      const places = await placesFor(q, my);
      if (places === null || my !== seq) return;
      const names = new Set(stops.map(s => s.t1)), seenP = new Set();
      const all = stops.concat(places.filter(p => {                 // one entry per name (stops first)
        if (names.has(p.t1) && !p.house) return false;
        const k = p.t1 + (p.house ? "|" + p.t2 : "");
        if (seenP.has(k)) return false; seenP.add(k); return true;
      }));
      render(all, T("Nothing found in Leipzig", "Nichts in Leipzig gefunden"));
    }, 280);
  });
  input.addEventListener("keydown", e => {
    if (!items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp"){
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      [...list.children].forEach((li, i) => li.classList.toggle("on", i === active));
    } else if (e.key === "Enter" && active >= 0){ e.preventDefault(); go(items[active]); }
  });
  function go(it){
    close();
    if (typeof state !== "undefined"){ state.follow = false; }
    if (marker){ marker.remove(); marker = null; }
    if (it.kind === "sight"){ map.flyTo({center:[it.lon, it.lat], zoom:17, pitch:60, bearing:it.sight.look, speed:1.4}); return; }
    if (it.kind === "stop"){
      map.flyTo({center:[it.lon, it.lat], zoom:Math.max(map.getZoom(), 16.5), speed:1.4});
      if (typeof showStop === "function") setTimeout(() => showStop(it.key), 300);
      return;
    }
    if (it.ext && !it.house && (it.ext[2] - it.ext[0] > 0.003 || it.ext[3] - it.ext[1] > 0.002)){
      map.fitBounds([[it.ext[0], it.ext[1]], [it.ext[2], it.ext[3]]], {padding:60, maxZoom:17, speed:1.4});
    } else {
      map.flyTo({center:[it.lon, it.lat], zoom:Math.max(map.getZoom(), it.house ? 17.6 : 16.8), speed:1.4});
    }
    marker = new maplibregl.Marker({color:"#e0344a"}).setLngLat([it.lon, it.lat]).addTo(map);
    marker.getElement().title = it.t1;
    marker.getElement().addEventListener("click", ev => { ev.stopPropagation(); marker.remove(); marker = null; });
  }
})();
