#!/usr/bin/env python3
"""Screenshots of the site (served from ./public) at a few places, for checking how it looks.
Usage: shots.py OUTDIR   (pictures also go into the job log when SHOTS_TO_LOG is set)"""
import sys, os, subprocess, time, json
from playwright.sync_api import sync_playwright
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8099", "-d", "public"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
VIEWS = [  # name, lon, lat, zoom, pitch, bearing, light, city on
  ("br_road", 12.38590, 51.32075, 17.4, 58, 40, "day", True),
  ("br_hbfeast", 12.38650, 51.35290, 17.6, 58, -30, "day", True),
  ("br_railtrench", 12.39310, 51.35030, 17.6, 58, 20, "day", True),
  ("br_tram", 12.41790, 51.34710, 17.8, 58, 60, "day", True),
  ("br_clara", 12.35600, 51.33050, 17.6, 58, 0, "day", True),
  ("br_sportforum", 12.34890, 51.33940, 17.6, 58, -20, "day", True),
]
logs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for phone in (True, False):
            for name, lon, lat, z, pitch, brg, light, city in VIEWS:
                if phone and name not in ("br_road", "br_railtrench"): continue
                ctx = b.new_context(viewport={"width":390, "height":780} if phone else {"width":1280, "height":800},
                                    device_scale_factor=2 if phone else 1, is_mobile=phone, has_touch=phone)
                pg = ctx.new_page()
                pg.on("pageerror", lambda e: logs.append("pageerror " + str(e)))
                pg.on("console", lambda m: logs.append("console " + m.text) if m.type == "error" else None)
                pg.goto("http://localhost:8099/" + ("" if city else "?city=0"), timeout=90000)
                pg.wait_for_function("!document.getElementById('loading')", timeout=90000)
                pg.evaluate(f"""(() => {{ stopLive && stopLive(); state.t = 13*3600 + 600; state.playing = true;
                    state.light = '{light}'; atmDirty = true;
                    map.jumpTo({{center:[{lon},{lat}], zoom:{z}, pitch:{pitch}, bearing:{brg}}}); repaint(); }})()""")
                if name.endswith("_b"): pg.evaluate("window.BR_HIDE = true")
                pg.wait_for_timeout(800)
                try: pg.wait_for_function("map.areTilesLoaded()", timeout=40000)
                except Exception: pass
                pg.wait_for_timeout(9000)
                info = pg.evaluate("""(() => ({b:CITYLOOK.b.chunks.size, s:CITYLOOK.s.chunks.size, cars:CITYLOOK.traffic.cars.length,
                    peds:CITYLOOK.traffic.peds.length, layer:!!map.getLayer('city-3d'), src:vectorSrc}))()""")
                logs.append(f"{name} {'phone' if phone else 'desk'} {json.dumps(info)}")
                if False:
                    order = pg.evaluate("""(() => { const ids = map.style._order.map(id => id + ':' + map.getLayer(id).type);
                      const ours = new Set(['streets-3d','city-3d','vehicles-3d','tram-lines','sbahn-lines','city-boundary','route-line','stops','outside-city','city-wall','tint-night','tint-warm','tint-weather','water-colour','stop-names','tunnel-line']);
                      return ids.map((x, i) => [i, x]).filter(([i, x]) => ours.has(x.split(':')[0]) || x.endsWith(':symbol') && (i % 6 === 0)).map(([i, x]) => i + '=' + x).concat(['total=' + ids.length]); })()""")
                    logs.append("ORDER " + " | ".join(order))
                    logs.append("TRAMVIS " + json.dumps(pg.evaluate("[map.getLayoutProperty('tram-lines','visibility'), map.getPaintProperty('tram-lines','line-opacity'), map.getPaintProperty('tram-lines','line-width'), map.getLayer('tram-lines') && map.getLayer('tram-lines').minzoom, map.getLayer('tram-lines') && map.getLayer('tram-lines').maxzoom]")))
                pg.screenshot(path=f"{out}/{'phone' if phone else 'desk'}_{name}.png")
                if False:
                    pg.click("#searchBtn"); pg.wait_for_timeout(400)
                    pg.fill("#searchInput", "Karl-Liebknecht-Straße 50"); pg.wait_for_timeout(3500)
                    logs.append("SEARCH " + pg.evaluate("[...document.querySelectorAll('#searchList li .t1, #searchList .msg')].map(e => e.textContent).join(' | ')"))
                    pg.screenshot(path=f"{out}/phone_search.png")
                    pg.keyboard.press("Enter"); pg.wait_for_timeout(6000)
                    logs.append("AFTER " + json.dumps(pg.evaluate("[map.getCenter().lng, map.getCenter().lat, map.getZoom()]")))
                    pg.screenshot(path=f"{out}/phone_search_done.png")
                    pg.click("#searchBtn"); pg.wait_for_timeout(400)
                    pg.fill("#searchInput", "Augustus"); pg.wait_for_timeout(3500)
                    logs.append("SEARCH2 " + pg.evaluate("[...document.querySelectorAll('#searchList li .t1')].map(e => e.textContent).join(' | ')"))
                ctx.close()
        b.close()
finally:
    srv.terminate()
for l in logs[:80]: print("LOG", l)
if os.environ.get("SHOTS_TO_LOG"):
    import base64, glob, io
    from PIL import Image
    for f in sorted(glob.glob(f"{out}/*.png")):
        im = Image.open(f).convert("RGB")
        if im.width > 820: im = im.resize((im.width//2, im.height//2))
        buf = io.BytesIO(); im.save(buf, "JPEG", quality=74)
        print(f"SHOT-BEGIN {os.path.basename(f)[:-4]}")
        b64 = base64.b64encode(buf.getvalue()).decode()
        for i in range(0, len(b64), 4000): print("SHOT-DATA " + b64[i:i+4000])
        print("SHOT-END")
