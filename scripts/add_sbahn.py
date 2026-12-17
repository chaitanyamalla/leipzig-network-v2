#!/usr/bin/env python3
"""Merge Leipzig S-Bahn trips (DELFI regional-rail GTFS) into data.json."""
import csv, io, json, re, zipfile
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FEED = ROOT / "data" / "rv_free_latest.zip"
SERVICE_DATE = date(2026, 12, 16)
BBOX = (12.2366, 51.2381, 12.5425, 51.4482)  # Leipzig city boundary (OSM relation 62649)

def rows(z, name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))

def parse_time(s):
    if not s:
        return None
    h, m, sec = s.split(":")
    return int(h)*3600 + int(m)*60 + int(sec)

z = zipfile.ZipFile(FEED)
weekday = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"][SERVICE_DATE.weekday()]
ymd = SERVICE_DATE.strftime("%Y%m%d")
active = set()
for r in rows(z, "calendar.txt"):
    if r["start_date"] <= ymd <= r["end_date"] and r[weekday] == "1":
        active.add(r["service_id"])
for r in rows(z, "calendar_dates.txt"):
    if r["date"] == ymd:
        (active.add if r["exception_type"] == "1" else active.discard)(r["service_id"])

agencies = {r["agency_id"]: r["agency_name"] for r in rows(z, "agency.txt")}
routes = {}
for r in rows(z, "routes.txt"):
    name = r["route_short_name"] or ""
    if re.match(r"^S\d+X?$", name):
        # Leipzig lines are run by DB Regio Südost and Die Länderbahn;
        # trips are filtered to the Leipzig bbox below, so other cities'
        # S-Bahn routes drop out on their own.
        routes[r["route_id"]] = {"name": name, "type": 2,
                                 "agency": "S-Bahn Mitteldeutschland"}
print("S-Bahn routes (all):", len(routes))

stops = {}
for r in rows(z, "stops.txt"):
    try:
        lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
    except (TypeError, ValueError):
        continue
    if BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]:
        stops[r["stop_id"]] = (round(lon, 5), round(lat, 5), r["stop_name"])
print("stops in bbox:", len(stops), sorted({v[2] for v in stops.values()})[:20])

trip_route = {r["trip_id"]: r["route_id"] for r in rows(z, "trips.txt")
              if r["route_id"] in routes and r["service_id"] in active}
print("candidate trips:", len(trip_route))

seq = defaultdict(list); last_stop = {}
for r in rows(z, "stop_times.txt"):
    tid = r["trip_id"]
    if tid not in trip_route:
        continue
    s = int(r["stop_sequence"] or 0)
    if tid not in last_stop or s >= last_stop[tid][0]:
        last_stop[tid] = (s, r["stop_id"])
    if r["stop_id"] in stops:
        seq[tid].append((s, parse_time(r["arrival_time"]),
                         parse_time(r["departure_time"]), r["stop_id"]))

wanted = {sid for _, sid in last_stop.values() if sid not in stops}
names = {}
if wanted:
    for r in rows(z, "stops.txt"):
        if r["stop_id"] in wanted:
            names[r["stop_id"]] = r["stop_name"]
            if len(names) >= len(wanted):
                break

trips, used = [], set()
for tid, lst in seq.items():
    lst.sort()
    pts, last_t = [], -1
    for s, arr, dep, sid in lst:
        arr = arr if arr is not None else dep
        dep = dep if dep is not None else arr
        if arr is None or dep < last_t:
            continue
        lon, lat, name = stops[sid]
        pts.append([arr, dep, lon, lat, name]); last_t = dep
    if len(pts) < 2:
        continue
    rid = "sb-" + trip_route[tid]
    used.add(rid)
    headsign = names.get(last_stop[tid][1], pts[-1][4])
    trips.append({"id": "sb-" + tid, "route": rid, "headsign": headsign, "stops": pts})

data = json.loads((ROOT/"public/data.json").read_text())
# idempotent: drop previous S-Bahn merge
old = {rid for rid, r in data["routes"].items() if r["type"] == 2}
data["routes"] = {k: v for k, v in data["routes"].items() if k not in old}
data["trips"] = [t for t in data["trips"] if t["route"] not in old]
for rid in used:
    data["routes"][rid] = routes[rid[3:]]
data["trips"].extend(trips)
data["trips"].sort(key=lambda t: t["stops"][0][0])
data["meta"]["source"] = ("DELFI e.V. timetable via gtfs.de (CC BY 4.0), "
                          "LVB + Regionalbus Leipzig + S-Bahn Mitteldeutschland")
(ROOT/"public/data.json").write_text(
    json.dumps(data, ensure_ascii=False, separators=(",", ":")))
print(f"S-Bahn trips merged: {len(trips)}  routes: "
      f"{sorted({routes[r[3:]]['name'] for r in used})}")
for hh in (8, 12, 17):
    t = hh*3600
    c = sum(1 for tr in trips if tr["stops"][0][1] <= t <= tr["stops"][-1][0])
    print(f"  {hh:02d}:00 S-Bahn in box: {c}")
