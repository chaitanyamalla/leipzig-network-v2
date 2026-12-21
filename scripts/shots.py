#!/usr/bin/env python3
"""Screenshots of the site (served from ./public) at a few places, for checking how it looks.
Usage: shots.py OUTDIR   (pictures also go into the job log when SHOTS_TO_LOG is set)"""
import sys, os, subprocess, time, json
from playwright.sync_api import sync_playwright
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8099", "-d", "public"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
VIEWS = [  # name, lon, lat, zoom, pitch, bearing, light, city on
  ("innenstadt", 12.3755, 51.3395, 16.6, 60, -25, "day", True),
  ("thomaskirche", 12.3727, 51.3390, 17.6, 58, 30, "day", True),
  ("hbf", 12.3815, 51.3448, 16.9, 55, -10, "day", True),
  ("voelki", 12.4132, 51.3118, 17.0, 52, 0, "day", True),
  ("suedvorstadt", 12.3742, 51.3215, 17.4, 55, 20, "day", True),
  ("night", 12.3790, 51.3420, 16.6, 60, 10, "night", True),
]
logs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for phone in (True, False):
            for name, lon, lat, z, pitch, brg, light, city in VIEWS:
                if phone and name not in ("suedvorstadt", "thomaskirche", "innenstadt"): continue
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
                pg.wait_for_timeout(800)
                try: pg.wait_for_function("map.areTilesLoaded()", timeout=40000)
                except Exception: pass
                pg.wait_for_timeout(9000)
                info = pg.evaluate("""(() => ({b:CITYLOOK.b.chunks.size, s:CITYLOOK.s.chunks.size, cars:CITYLOOK.traffic.cars.length,
                    peds:CITYLOOK.traffic.peds.length, layer:!!map.getLayer('city-3d'), src:vectorSrc}))()""")
                logs.append(f"{name} {'phone' if phone else 'desk'} {json.dumps(info)}")
                if name == VIEWS[0][0] and not phone:
                    order = pg.evaluate("""(() => { const ids = map.style._order.map(id => id + ':' + map.getLayer(id).type);
                      const ours = new Set(['streets-3d','city-3d','vehicles-3d','tram-lines','sbahn-lines','city-boundary','route-line','stops','outside-city','city-wall','tint-night','tint-warm','tint-weather','water-colour','stop-names','tunnel-line']);
                      return ids.map((x, i) => [i, x]).filter(([i, x]) => ours.has(x.split(':')[0]) || x.endsWith(':symbol') && (i % 6 === 0)).map(([i, x]) => i + '=' + x).concat(['total=' + ids.length]); })()""")
                    logs.append("ORDER " + " | ".join(order))
                    logs.append("TRAMVIS " + json.dumps(pg.evaluate("[map.getLayoutProperty('tram-lines','visibility'), map.getPaintProperty('tram-lines','line-opacity'), map.getPaintProperty('tram-lines','line-width'), map.getLayer('tram-lines') && map.getLayer('tram-lines').minzoom, map.getLayer('tram-lines') && map.getLayer('tram-lines').maxzoom]")))
                pg.screenshot(path=f"{out}/{'phone' if phone else 'desk'}_{name}.png")
                if phone and name == "suedvorstadt":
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
