#!/usr/bin/env python3
"""Build Leipzig centre replay trajectories from gtfs.de DELFI GTFS.

No shapes.txt in the free feed, so V1 interpolates stop-to-stop.
Streaming parser: the nationwide stop_times.txt is ~1.5 GB uncompressed.
"""
import csv, io, json, sys, zipfile
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEED = ROOT / "data" / "nv_free_latest.zip"
OUT = ROOT / "public" / "data.json"
SERVICE_DATE = date(2026, 12, 16)  # Wednesday
AGENCIES = {"7f": "LVB", "4p": "Regionalbus Leipzig"}
# Expanded clip box around Innenstadt / Hauptbahnhof / Bayerischer Bahnhof
BBOX = (12.2366, 51.2381, 12.5425, 51.4482)  # Leipzig city boundary (OSM relation 62649)

def rows(z, name):
    f = z.open(name)
    return csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))

def parse_time(s):
    if not s:
        return None
    h, m, sec = s.split(":")
    return int(h) * 3600 + int(m) * 60 + int(sec)

def main():
    z = zipfile.ZipFile(FEED)
    print("feed:", FEED, "date:", SERVICE_DATE)

    # Active services
    weekday = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"][SERVICE_DATE.weekday()]
    ymd = SERVICE_DATE.strftime("%Y%m%d")
    active = set()
    for r in rows(z, "calendar.txt"):
        if r["start_date"] <= ymd <= r["end_date"] and r[weekday] == "1":
            active.add(r["service_id"])
    for r in rows(z, "calendar_dates.txt"):
        if r["date"] == ymd:
            if r["exception_type"] == "1":
                active.add(r["service_id"])
            elif r["exception_type"] == "2":
                active.discard(r["service_id"])
    print("active services:", len(active))

    # Routes for our agencies
    routes = {}
    for r in rows(z, "routes.txt"):
        if r["agency_id"] in AGENCIES:
            routes[r["route_id"]] = {
                "name": r["route_short_name"] or r["route_long_name"],
                "type": int(r["route_type"] or 3),  # 0 tram, 3 bus
                "agency": AGENCIES[r["agency_id"]],
            }
    print("routes:", len(routes),
          "tram:", sum(1 for v in routes.values() if v["type"] == 0),
          "bus:", sum(1 for v in routes.values() if v["type"] == 3))

    # Stops in bbox
    stops = {}
    for r in rows(z, "stops.txt"):
        try:
            lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
        except (TypeError, ValueError):
            continue
        if BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]:
            stops[r["stop_id"]] = (round(lon, 5), round(lat, 5), r["stop_name"])
    print("stops in bbox:", len(stops))

    # Candidate trips: our routes + active service
    trip_route = {}
    for r in rows(z, "trips.txt"):
        if r["route_id"] in routes and r["service_id"] in active:
            trip_route[r["trip_id"]] = r["route_id"]
    print("candidate trips:", len(trip_route))

    # Pass 1 over stop_times: which candidate trips enter the bbox?
    # Also remember each trip's last stop name overall is impossible in one
    # pass without storing everything, so pass 2 collects full sequences
    # for the (much smaller) set of trips that enter the box.
    in_box = set()
    n = 0
    for r in rows(z, "stop_times.txt"):
        n += 1
        if r["trip_id"] in trip_route and r["stop_id"] in stops:
            in_box.add(r["trip_id"])
        if n % 5_000_000 == 0:
            print(f"  pass1 {n/1e6:.0f}M rows, in-box trips {len(in_box)}", flush=True)
    print("trips entering bbox:", len(in_box))

    # Pass 2: full stop sequences for in-box trips (for headsign),
    # keeping only in-bbox stops for the replay geometry.
    seq = defaultdict(list)      # trip_id -> [(seq, arr, dep, stop_id)]
    last_stop_name = {}
    # need names for stops outside bbox too, only for headsign of in-box trips:
    # collect stop_ids first in this pass, resolve names after.
    last_stop_id = {}
    n = 0
    for r in rows(z, "stop_times.txt"):
        n += 1
        tid = r["trip_id"]
        if tid not in in_box:
            continue
        s = int(r["stop_sequence"] or 0)
        if tid not in last_stop_id or s >= last_stop_id[tid][0]:
            last_stop_id[tid] = (s, r["stop_id"])
        if r["stop_id"] in stops:
            seq[tid].append((s, parse_time(r["arrival_time"]),
                             parse_time(r["departure_time"]), r["stop_id"]))
        if n % 5_000_000 == 0:
            print(f"  pass2 {n/1e6:.0f}M rows", flush=True)

    # Resolve headsign stop names (outside bbox)
    wanted = {sid for _, sid in last_stop_id.values() if sid not in stops}
    names = {sid: stops[sid][2] for sid in last_stop_id.values() if sid in stops} if False else {}
    if wanted:
        for r in rows(z, "stops.txt"):
            if r["stop_id"] in wanted:
                names[r["stop_id"]] = r["stop_name"]
                if len(names) >= len(wanted):
                    break

    trips = []
    used_routes = set()
    for tid, lst in seq.items():
        lst.sort()
        # drop duplicate consecutive stops / non-monotonic times
        pts = []
        last_t = -1
        for s, arr, dep, sid in lst:
            if arr is None:
                arr = dep
            if dep is None:
                dep = arr
            if arr is None or dep < last_t:
                continue
            lon, lat, name = stops[sid]
            pts.append([arr, dep, lon, lat, name])
            last_t = dep
        if len(pts) < 2:
            continue
        rid = trip_route[tid]
        used_routes.add(rid)
        headsign = names.get(last_stop_id[tid][1], pts[-1][4])
        trips.append({"id": tid, "route": rid, "headsign": headsign, "stops": pts})

    trips.sort(key=lambda t: t["stops"][0][0])
    out_routes = {rid: routes[rid] for rid in used_routes}
    data = {
        "meta": {
            "title": "Leipzig · Network replay",
            "date": SERVICE_DATE.isoformat(),
            "date_label": SERVICE_DATE.strftime("%a %d %b %Y"),
            "source": "DELFI e.V. timetable via gtfs.de (CC BY 4.0), LVB + Regionalbus Leipzig",
            "note": "Scheduled positions interpolated stop-to-stop; not GPS.",
            "bbox": BBOX,
        },
        "routes": out_routes,
        "trips": trips,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {OUT}  trips={len(trips)} routes={len(out_routes)} "
          f"size={OUT.stat().st_size/1e6:.2f} MB")
    # sanity: vehicles active at 08:00 / 12:00 / 17:00
    for hh in (8, 12, 17, 23):
        t = hh * 3600
        c = sum(1 for tr in trips if tr["stops"][0][1] <= t <= tr["stops"][-1][0])
        tram = sum(1 for tr in trips if tr["stops"][0][1] <= t <= tr["stops"][-1][0]
                   and out_routes[tr["route"]]["type"] == 0)
        print(f"  {hh:02d}:00 active in box: {c} (tram {tram}, bus {c-tram})")

if __name__ == "__main__":
    main()
