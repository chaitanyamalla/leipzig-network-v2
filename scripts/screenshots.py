#!/usr/bin/env python3
"""Render screenshots of the MVP with headless Chromium (Playwright)."""
import functools, http.server, os, threading
from pathlib import Path
from urllib.parse import urlparse, unquote
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
OUT = ROOT / "screenshots"
OUT.mkdir(exist_ok=True)

handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(PUBLIC))
server = http.server.ThreadingHTTPServer(("127.0.0.1", 8766), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:8766/"

def set_time(page, seconds):
    page.evaluate("""(s) => {
        const el = document.getElementById('slider');
        el.value = s;
        el.dispatchEvent(new Event('input', {bubbles:true}));
    }""", seconds)

_cache = {}
def proxy_route(route):
    """Fetch external resources (CDN, tiles) via Python, which honours the
    environment proxy; headless Chromium here cannot tunnel through it."""
    import urllib.request
    url = route.request.url
    if url.startswith("http://127.0.0.1"):
        route.continue_(); return
    if url not in _cache:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                _cache[url] = (r.status, r.headers.get_content_type(), r.read())
        except Exception as e:
            print("fetch failed:", url[:110], e)
            _cache[url] = None
    got = _cache[url]
    if got is None:
        route.abort(); return
    status, ctype, body = got
    route.fulfill(status=status, content_type=ctype, body=body)

def wait_ready(page):
    page.wait_for_selector("#loading", state="detached", timeout=60000)
    page.wait_for_function("document.querySelectorAll('.veh').length > 20", timeout=60000)
    page.wait_for_timeout(3500)  # tiles + buildings settle

with sync_playwright() as p:
    launch_kw = {"args": [
        "--use-gl=angle", "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader", "--no-sandbox",
    ]}
    proxy_url = os.environ.get("https_proxy") or os.environ.get("HTTPS_PROXY")
    if proxy_url:
        u = urlparse(proxy_url)
        launch_kw["proxy"] = {
            "server": f"{u.scheme}://{u.hostname}:{u.port}",
            "username": unquote(u.username or ""),
            "password": unquote(u.password or ""),
            "bypass": "127.0.0.1,localhost",
        }
    browser = p.chromium.launch(**launch_kw)
    # Desktop: city centre at 08:00
    page = browser.new_page(viewport={"width":1440,"height":900})
    page.route("**/*", proxy_route)
    page.on("console", lambda m: print("console:", m.type, m.text[:200]))
    page.on("pageerror", lambda e: print("pageerror:", str(e)[:300]))
    page.goto(URL, wait_until="networkidle", timeout=90000)
    wait_ready(page)
    page.click("#play")            # pause
    set_time(page, 8*3600)
    page.wait_for_timeout(1200)
    print("markers 08:00:", page.evaluate("document.querySelectorAll('.veh').length"),
          "clock:", page.inner_text("#clock"))
    page.screenshot(path=str(OUT/"01-city-centre-0800.png"))

    # Desktop: Augustusplatz at 17:00, a vehicle selected if possible
    page.select_option("#camera", "augustus")
    set_time(page, 17*3600)
    page.wait_for_timeout(3000)
    print("markers 17:00:", page.evaluate("document.querySelectorAll('.veh').length"))
    page.screenshot(path=str(OUT/"02-augustusplatz-1700.png"))

    # Desktop: Hauptbahnhof at 12:00
    page.select_option("#camera", "hbf")
    set_time(page, 12*3600)
    page.wait_for_timeout(3000)
    page.screenshot(path=str(OUT/"03-hauptbahnhof-1200.png"))

    # Desktop: City Tunnel / Wilhelm-Leuschner-Platz at 08:05 (S-Bahn)
    page.select_option("#camera", "citytunnel")
    set_time(page, 8*3600+300)
    page.wait_for_timeout(3000)
    print("counts:", page.inner_text("#countTram"), page.inner_text("#countBus"),
          page.inner_text("#countTrain"))
    page.screenshot(path=str(OUT/"05-city-tunnel-0805.png"))

    # Mobile: city centre 08:00
    mob = browser.new_page(viewport={"width":390,"height":844},
                           is_mobile=True, has_touch=True)
    mob.route("**/*", proxy_route)
    mob.goto(URL, wait_until="networkidle", timeout=90000)
    wait_ready(mob)
    mob.tap("#play")
    set_time(mob, 8*3600)
    mob.wait_for_timeout(1200)
    mob.screenshot(path=str(OUT/"04-mobile-0800.png"))
    browser.close()

server.shutdown()
for f in sorted(OUT.glob("*.png")):
    print(f.name, f.stat().st_size//1024, "KB")
