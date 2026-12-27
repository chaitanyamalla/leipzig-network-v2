#!/usr/bin/env python3
"""Build one replay file per service day from the DELFI GTFS feeds.

    python3 scripts/build_days.py --nv nv_free.zip --rv rv_free.zip \
        --out site/days --segments site/segments.json [--dates 2026-12-17 2026-12-18]

Default dates: today and tomorrow in Europe/Berlin. Each day file holds
  * that day's LVB tram/bus, Regionalbus Leipzig and S-Bahn trips, clipped to
    the city boundary, and
  * the previous service day's trips that are still running after midnight,
    with times shifted by -24 h ("carryover"), so 00:00-02:00 is real.
Stop-to-stop geometry comes from a shared segment store; pairs not in the store
are routed (trams/S-Bahn on OSM tracks if data/osm_*.json exist, buses via OSRM,
rate-limited) and added to it. Output uses the compact format the page reads.
"""
import argparse, csv, io, json, re, sys, time, zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT/"scripts"))
BBOX = (12.2366, 51.2381, 12.5425, 51.4482)
BOUNDARY = json.loads((ROOT/"scripts/leipzig_boundary.json").read_text())
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
OSRM_BUDGET = 900            # first run also routes the bus legs out to the city border


def rows(z, name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))


def ptime(s):
    if not s:
        return None
    h, m, sec = s.split(":")
    return int(h)*3600 + int(m)*60 + int(sec)


def inside(lon, lat, ring=BOUNDARY):
    c, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]; xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj-xi)*(lat-yi)/(yj-yi) + xi:
            c = not c
        j = i
    return c


def mode_of(route_type):
    t = int(route_type or 3)
    if t == 0 or 900 <= t < 1000:
        return 0
    if t in (1, 2) or 100 <= t < 200 or 400 <= t < 500:
        return 2
    return 3


def active_services(z, days):
    act = {d: set() for d in days}
    for r in rows(z, "calendar.txt"):
        for d in days:
            ymd = d.strftime("%Y%m%d")
            if r["start_date"] <= ymd <= r["end_date"] and r[WEEKDAYS[d.weekday()]] == "1":
                act[d].add(r["service_id"])
    if "calendar_dates.txt" in z.namelist():
        for r in rows(z, "calendar_dates.txt"):
            for d in days:
                if r["date"] == d.strftime("%Y%m%d"):
                    (act[d].add if r["exception_type"] == "1" else act[d].discard)(r["service_id"])
    return act


def read_feed(path, days, pick_route, prefix):
    """-> routes {rid: {...}}, trips {tid: {...}} with in-boundary stop sequences."""
    z = zipfile.ZipFile(path)
    act = active_services(z, days)
    agencies = {r["agency_id"]: r.get("agency_name", "") for r in rows(z, "agency.txt")}
    routes = {}
    for r in rows(z, "routes.txt"):
        info = pick_route(r, agencies)
        if info:
            routes[r["route_id"]] = info
    print(path, "routes:", len(routes), flush=True)
    stops, allst = {}, {}
    for r in rows(z, "stops.txt"):
        try:
            lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
        except (TypeError, ValueError):
            continue
        allst[r["stop_id"]] = (round(lon, 5), round(lat, 5), r["stop_name"])
        if BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3] and inside(lon, lat):
            stops[r["stop_id"]] = allst[r["stop_id"]]
    all_active = set().union(*act.values())
    trips = {}
    for r in rows(z, "trips.txt"):
        if r["route_id"] in routes and r["service_id"] in all_active:
            trips[r["trip_id"]] = {"route": r["route_id"], "service": r["service_id"],
                                   "headsign": (r.get("trip_headsign") or "").strip(), "seq": [], "last": None, "all": []}
    print(path, "candidate trips:", len(trips), flush=True)
    # one streaming pass over stop_times (the local feed's is ~1.5 GB)
    f = io.TextIOWrapper(z.open("stop_times.txt"), encoding="utf-8-sig", newline="")
    rd = csv.reader(f); head = next(rd); ix = {k: i for i, k in enumerate(head)}
    iT, iS, iQ, iA, iD = ix["trip_id"], ix["stop_id"], ix["stop_sequence"], ix["arrival_time"], ix["departure_time"]
    n = 0
    for row in rd:
        n += 1
        tr = trips.get(row[iT])
        if tr is None:
            continue
        q = int(row[iQ] or 0)
        if tr["last"] is None or q >= tr["last"][0]:
            tr["last"] = (q, row[iS])
        if row[iS] in stops:
            tr["seq"].append((q, ptime(row[iA]), ptime(row[iD]), row[iS]))
        elif row[iS] in allst:
            tr["all"].append((q, ptime(row[iA]), ptime(row[iD]), row[iS]))      # outside the city
        if n % 10_000_000 == 0:
            print(f"  {n/1e6:.0f}M stop_times", flush=True)
    need = {t["last"][1] for t in trips.values() if t["last"] and t["last"][1] not in stops}
    names = {}
    for r in rows(z, "stops.txt"):
        if r["stop_id"] in need:
            names[r["stop_id"]] = r["stop_name"]
    out = {}
    for tid, t in trips.items():
        t["seq"].sort()
        pts, last_t = [], -1
        for q, arr, dep, sid in t["seq"]:
            arr = arr if arr is not None else dep
            dep = dep if dep is not None else arr
            if arr is None or dep < last_t:
                continue
            lon, lat, name = stops[sid]
            if pts and pts[-1][2:4] == [lon, lat]:
                pts[-1][1] = dep; last_t = dep; continue
            pts.append([arr, dep, lon, lat, name]); last_t = dep
        if len(pts) < 2:
            continue
        lid = t["last"][1] if t["last"] else None
        head_name = t["headsign"] or names.get(lid) or (stops[lid][2] if lid in stops else pts[-1][4])
        # the stops just outside the city, before the first and after the last stop inside:
        # the trip is continued to the city border towards them
        q0, q1 = t["seq"][0][0], t["seq"][-1][0]
        before = [x for x in t["all"] if x[0] < q0]; after = [x for x in t["all"] if x[0] > q1]
        def outside(x):
            q, arr, dep, sid = x; tt = dep if dep is not None else arr
            tt = tt if tt is not None else (arr if arr is not None else dep)
            return None if tt is None else (arr if arr is not None else tt, dep if dep is not None else tt, *allst[sid])
        enter = outside(max(before)) if before else None
        exit_ = outside(min(after)) if after else None
        out[prefix + tid] = {"route": prefix + t["route"], "service": prefix + t["service"],
                             "headsign": head_name, "stops": pts, "enter": enter, "exit": exit_}
    act = {d: {prefix + s for s in v} for d, v in act.items()}    # service ids are per feed
    return {prefix + k: v for k, v in routes.items()}, out, act


def pick_local(r, agencies):
    name = agencies.get(r["agency_id"], "")
    if "Leipziger Verkehrsbetriebe" in name or name.strip() == "LVB" or r["agency_id"] == "7f":
        agency = "LVB"
    elif "Regionalbus Leipzig" in name or r["agency_id"] == "4p":
        agency = "Regionalbus Leipzig"
    else:
        return None
    m = mode_of(r["route_type"])
    return {"name": r["route_short_name"] or r["route_long_name"], "type": 0 if m == 0 else 3, "agency": agency}


def pick_sbahn(r, agencies):
    name = (r["route_short_name"] or "").strip()
    if re.match(r"^S\d+X?$", name):
        return {"name": name, "type": 2, "agency": "S-Bahn Mitteldeutschland"}
    return None


def key(a, b):
    return f"{a[0]:.5f},{a[1]:.5f}>{b[0]:.5f},{b[1]:.5f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nv", required=True); ap.add_argument("--rv", required=True)
    ap.add_argument("--out", required=True); ap.add_argument("--segments", required=True)
    ap.add_argument("--dates", nargs="*")
    a = ap.parse_args()
    today = datetime.now(ZoneInfo("Europe/Berlin")).date()
    days = [date.fromisoformat(d) for d in a.dates] if a.dates else [today, today + timedelta(days=1)]
    need_days = sorted(set(days) | {d - timedelta(days=1) for d in days})
    print("building", [d.isoformat() for d in days], flush=True)

    routes, trips = {}, {}
    act = defaultdict(set)
    for path, pick, prefix in ((a.nv, pick_local, "nv-"), (a.rv, pick_sbahn, "sb-")):
        r, t, ac = read_feed(path, need_days, pick, prefix)
        routes.update(r); trips.update(t)
        for d, s in ac.items():
            act[d] |= s

    seg_path = Path(a.segments)
    segs = json.loads(seg_path.read_text()) if seg_path.exists() else {}
    print("segment store:", len(segs), flush=True)
    rail_graphs = {}
    try:
        import reroute_rail as rr
        for typ, name in ((0, "osm_tram_city.json"), (2, "osm_rail_city.json")):
            p = ROOT/"data"/name
            if p.exists():
                rail_graphs[typ] = rr.Graph(p)
    except Exception as ex:
        print("no rail routing:", ex); rr = None
    osrm_left = OSRM_BUDGET

    def geometry(typ, a_, b_):
        nonlocal osrm_left
        k, rk = key(a_, b_), key(b_, a_)
        if k in segs or rk in segs:
            return
        pts = None
        try:
            if typ in rail_graphs:
                pts = rail_graphs[typ].route(a_, b_)
            elif typ == 3 and rr and osrm_left > 0:
                osrm_left -= 1; pts = rr.osrm_route(a_, b_); time.sleep(1.05)
        except Exception as ex:
            print("route fail", k, ex)
        if pts:
            st = rr.hav(a_, b_)
            if st > 30 and not (0.75*st <= rr.poly_len(pts) <= 2.6*st):
                pts = None
        if pts:
            segs[k] = [[round(x, 5), round(y, 5)] for x, y in rr.simplify(pts)]

    # Continue every trip that comes from / goes beyond the city to the border: along its route
    # (tracks, or roads for buses) from the last stop inside towards the next stop outside, up
    # to where the route crosses the boundary. Time there by distance between the two stops.
    def cross(poly):
        """poly runs from inside the city outwards -> (border point, poly cut there, share of length)."""
        if len(poly) < 2 or not inside(*poly[0]):
            return None
        for j in range(1, len(poly)):
            if not inside(*poly[j]):
                a_, b_ = poly[j - 1], poly[j]
                for _ in range(30):                      # bisection to ~mm
                    m = ((a_[0] + b_[0]) / 2, (a_[1] + b_[1]) / 2)
                    if inside(*m): a_ = m
                    else: b_ = m
                pt = (round(a_[0], 5), round(a_[1], 5))
                cut = [tuple(p) for p in poly[:j]] + [pt]
                total = sum(rr.hav(p, q) for p, q in zip(poly, poly[1:])) if rr else 0
                part = sum(rr.hav(p, q) for p, q in zip(cut, cut[1:])) if rr else 0
                return pt, cut, (part / total if total else 0.5)
        return None
    def border_poly(typ, a_, b_):
        geometry(typ, a_, b_)                            # routed (and stored) like any stop pair
        k, rk = key(a_, b_), key(b_, a_)
        if k in segs: return [tuple(p) for p in segs[k]]
        if rk in segs: return [tuple(p) for p in reversed(segs[rk])]
        return [a_, b_]
    nb, memo = defaultdict(int), {}
    def border(typ, a_, b_):                             # same stop pair -> same border point
        if (typ, a_, b_) not in memo:
            memo[(typ, a_, b_)] = cross(border_poly(typ, a_, b_))
        return memo[(typ, a_, b_)]
    for t in trips.values():
        typ = routes[t["route"]]["type"]
        st = t["stops"]
        ex = t.pop("exit", None); en = t.pop("enter", None)
        if ex:
            a_ = tuple(st[-1][2:4]); c = border(typ, a_, tuple(ex[2:4]))
            if c:
                pt, cut, f = c
                tt = round(st[-1][1] + f * max(0, ex[0] - st[-1][1]))
                if tt > st[-1][1] and pt != a_:
                    segs[key(a_, pt)] = [[round(x, 5), round(y, 5)] for x, y in cut]
                    st.append([tt, tt, pt[0], pt[1], ex[4], True]); nb["exit"] += 1
        if en:
            a_ = tuple(st[0][2:4]); c = border(typ, a_, tuple(en[2:4]))
            if c:
                pt, cut, f = c
                tt = round(st[0][0] - f * max(0, st[0][0] - en[1]))
                if tt < st[0][0] and pt != a_:
                    segs[key(pt, a_)] = [[round(x, 5), round(y, 5)] for x, y in reversed(cut)]
                    st.insert(0, [tt, tt, pt[0], pt[1], en[4], True]); nb["enter"] += 1
    print("continued to the city border:", dict(nb), "border legs:", len(memo),
          "found:", sum(1 for v in memo.values() if v), flush=True)

    out_dir = Path(a.out); out_dir.mkdir(parents=True, exist_ok=True)
    for d in days:
        prev = d - timedelta(days=1)
        day_trips = []
        for tid, t in trips.items():
            if t["service"] in act[d]:
                day_trips.append((tid, t, 0))
            if t["service"] in act[prev] and t["stops"][-1][0] > 86400:
                day_trips.append(("p:" + tid, t, -86400))      # still running after midnight
        index, lookup, used_routes, out_trips = [], {}, set(), []
        for tid, t, shift in day_trips:
            stops = []
            for arr, dep, lon, lat, name, *border in t["stops"]:
                k = (lon, lat, name, bool(border))
                if k not in lookup:                      # [lon, lat, name, 1]: a point on the city border
                    lookup[k] = len(index); index.append([lon, lat, name] + ([1] if border else []))
                stops.append([arr + shift, dep + shift, lookup[k]])
            out_trips.append({"id": tid, "route": t["route"], "headsign": t["headsign"], "stops": stops})
            used_routes.add(t["route"])
        out_trips.sort(key=lambda t: t["stops"][0][0])
        # geometry for every stop pair (trams/S-Bahn first so buses reuse their tracks)
        pairs = {}
        for t in out_trips:
            typ = routes[t["route"]]["type"]
            for s1, s2 in zip(t["stops"], t["stops"][1:]):
                p1, p2 = tuple(index[s1[2]][:2]), tuple(index[s2[2]][:2])
                if p1 != p2:
                    pairs[(p1, p2)] = min(pairs.get((p1, p2), 9), {0: 0, 2: 1, 3: 2}[typ])
        for (p1, p2), rank in sorted(pairs.items(), key=lambda kv: kv[1]):
            geometry([0, 2, 3][rank], p1, p2)
        day_segs, stat = {}, defaultdict(lambda: [0, 0])
        for (p1, p2), rank in pairs.items():
            k, rk = key(p1, p2), key(p2, p1)
            typ = str([0, 2, 3][rank])
            if k in segs:
                day_segs[k] = segs[k]; stat[typ][0] += 1
            elif rk in segs:
                day_segs[rk] = segs[rk]; stat[typ][0] += 1
            else:
                stat[typ][1] += 1
        data = {
            "meta": {"title": "Leipzig · Network replay", "date": d.isoformat(),
                     "date_label": d.strftime("%a %d %b %Y"),
                     "source": "DELFI e.V. timetable via gtfs.de (CC BY 4.0), LVB + Regionalbus Leipzig + S-Bahn Mitteldeutschland",
                     "note": "Scheduled positions interpolated along OpenStreetMap track/road geometry; not GPS.",
                     "bbox": BBOX, "boundary": BOUNDARY, "carryover": True,
                     "built": datetime.now(ZoneInfo("Europe/Berlin")).isoformat(timespec="minutes"),
                     "geometry": {k: {"routed": v[0], "fallback": v[1]} for k, v in stat.items()}},
            "routes": {r: routes[r] for r in used_routes},
            "trips": out_trips, "stopIndex": index, "segments": day_segs,
        }
        p = out_dir / f"{d.isoformat()}.json"
        p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        counts = {h: sum(1 for t in out_trips if t["stops"][0][1] <= h*3600 <= t["stops"][-1][0]) for h in (0, 1, 8, 12, 17, 23)}
        print(f"{p.name}: trips {len(out_trips)} (carryover {sum(t['id'].startswith('p:') for t in out_trips)}), "
              f"{p.stat().st_size/1e6:.2f} MB, active by hour {counts}, geometry {dict(stat)}", flush=True)
    seg_path.parent.mkdir(parents=True, exist_ok=True)
    seg_path.write_text(json.dumps(segs, separators=(",", ":")))
    keep = {d.isoformat() for d in days} | {(min(days) - timedelta(days=1)).isoformat()}
    for f in out_dir.glob("*.json"):
        if f.stem not in keep and f.name != "index.json":
            f.unlink()
    avail = sorted(f.stem for f in out_dir.glob("*.json") if f.name != "index.json")
    (out_dir/"index.json").write_text(json.dumps({"days": avail, "built": data["meta"]["built"]}))
    print("segment store now", len(segs), "| days:", avail)


if __name__ == "__main__":
    main()
