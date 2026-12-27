#!/usr/bin/env python3
"""Building sites shown as they are when finished. Runs before build_heights.py and build_streets.py, on the raw map data.

Usage: finish_sites.py seg.json segf.pkl public/tracks.json OUT_DIR      -> OUT_DIR/seg.json, segf.pkl, tracks.json
       finish_sites.py level heights.json                                 after build_heights.py: everything on the bridge gets one height

Zeppelinbruecke (Jahnallee over the Elsterbecken): the map has the state during the rebuilding, one lane and one track for both
directions; the final carriageways and tracks are in it too, marked "under construction". Here: two tracks in the middle, a carriageway and a
pavement on each side, 26 m wide as in the aerial photo (GeoSN DOP).
"""
import copy, json, math, pickle, sys
from shapely import LineString

KX, KY, LO, LA = 69543.0, 110540.0, 12.3473, 51.3397             # metres around the middle of the bridge
geo = lambda P: [[round(LO + x/KX, 7), round(LA + y/KY, 7)] for x, y in P]
M, N = (-101.3, -39.25), (75.35, 21.1)                             # the middle between the tracks, from bank to bank
_l = math.dist(M, N); ux, uy = (N[0] - M[0])/_l, (N[1] - M[1])/_l
at = lambda t, o: (M[0] + ux*t - uy*o, M[1] + uy*t + ux*o)       # t metres along the bridge from the west, o metres to the north of its middle
TR, RD, PV = 1.45, 6.7, 11.8                                     # tracks, carriageways and pavements beside the middle
E_ = _l                                                          # its length

WEST_T, EAST_T = "b46318eb-f613-4851-a1ed-6192c53f2700", "8eed530f-b0f6-44e2-b6e6-a37a71ecf067"
NORTH = "2068658c-b47d-4eda-9dd8-c97369ae97b6"; SOUTH = "d1c19e30-e7bb-497d-af1c-690f67f47abf"
GONE = {"c9ca1f2e-e671-487c-9ce2-e12856712bf8", "b4e4dac2-c89a-42ac-b369-6862f6bb6b1f", "0e74496b-4a2d-4732-8031-9a21cbe3e557",      # the makeshift track
        "6160f3e4-46c1-4068-87c5-7c67d75df57d", "98630531-2a6e-426f-a016-f8c5479548c7", "f3b5b53c-2a28-49c1-bce0-014f0b539ad0"}      # the makeshift way across
WT = [(115.7, 37.0), (94.5, 30.0), at(E_, TR), at(0, TR), (-145.4, -53.0), (-152.4, -55.4)]
ET = [(-130.8, -50.7), at(0, -TR), at(E_, -TR), (102.1, 29.0)]
NR = [(426.3, 162.4), (417.8, 158.9), (412.5, 156.6), (409.7, 155.4), (345.1, 132.2), (263.1, 103.1), (249.1, 98.2), (222.7, 88.9), (151.2, 63.7), (125.4, 54.4), (113.2, 48.9),
      (102.2, 42.4), (91.7, 36.0), at(E_ + 6, RD + .2), at(E_, RD), at(0, RD), (-131.5, -42.6), (-165.1, -54.5), (-171.5, -57.0)]
SR = [(-322.0, -122.6), (-315.6, -119.8), (-308.0, -116.8), (-259.7, -100.3), (-226.8, -88.9), (-171.4, -69.9), (-147.3, -61.8), at(-14, -RD + .3), at(0, -RD), at(E_, -RD), (100.0, 19.6), (129.3, 27.0), (166.3, 37.6)]
SP = [(-312.0, -124.4), (-260.1, -105.6), (-224.5, -94.3), (-169.5, -75.4), at(-16, -PV), at(0, -PV), at(E_, -PV), (90.0, 10.2), (101.2, 3.3)]
NP = [(89.0, 42.8), at(E_ + 4, PV + .4), at(E_, PV), at(0, PV), (-138.4, -20.2)]


def share(P, q):                                                 # where along the line this point lies, 0..1
    g = LineString(P); from shapely import Point; return round(g.project(Point(q))/g.length, 6)


def bridge(P, o): return [{"values": ["is_bridge"], "between": sorted([share(P, at(1.5, o)), share(P, at(E_ - 1.5, o))])}]


def shape(s, P, kind="road", o=None, keep=lambda q: True):       # a line of the map gets this course
    geom = s["geometry"]; line = geom if isinstance(geom, list) else [list(c) for c in geom.coords]
    old = [((x - LO)*KX, (y - LA)*KY) for x, y in line]; g = LineString(P); L0 = LineString(old).length; g0 = LineString(old)
    f = lambda t: g.project(g0.interpolate(t, normalized=True))/g.length
    for k in ("connectors", "width_rules", "access_restrictions", "road_surface", "level_rules"):
        for q in s.get(k) or []:
            if q.get("at") is not None and q["at"] not in (0, 1): q["at"] = round(f(q["at"]), 6)
            if q.get("between"): q["between"] = [round(f(v), 6) if v not in (0, 1, None) else v for v in q["between"]]
    s["geometry"] = geo(P) if isinstance(geom, list) else LineString(geo(P))
    if o is not None:
        b = bridge(P, o); s[kind + "_flags"] = b; s["level_rules"] = [{"value": 1, "between": b[0]["between"]}]


def fix(S):
    ids = {s["id"]: s for s in S}; end = {}
    for i, P, o in ((WEST_T, WT, TR), (EAST_T, ET, -TR)): s = ids[i]; s["class"] = "tram"; s["subclass"] = None; shape(s, P, "rail", o)
    shape(ids[NORTH], NR, "road", RD); shape(ids[SOUTH], SR, "road", -RD)
    for i in (NORTH, SOUTH): ids[i]["width_rules"] = [{"value": 7.0, "between": None}]
    ids[NORTH]["width_rules"] = [{"value": 8.0, "between": [0.0, share(NR, (113.2, 48.9))]}, {"value": 7.0, "between": [share(NR, (113.2, 48.9)), 1.0]}]
    back = {"access_type": "denied", "when": {"during": None, "heading": "backward", "using": None, "recognized": None, "mode": None, "vehicle": None}, "between": None}
    for i in (NORTH, SOUTH):
        if "access_restrictions" in ids[i]: ids[i]["access_restrictions"] = [back]
    s = ids[SOUTH]; C = s["connectors"]; C[-1]["connector_id"] = "6e0be210-site"; C[-1]["at"] = 1.0; C.insert(-1, {"connector_id": "d3ecfa66-site", "at": share(SR, (129.3, 27.0))})
    for i in ("785b6e55-370e-4cff-9bfa-e41324f3b226", "6c28e218-9f45-4cac-90b7-e723de934eb2"): ids[i]["class"] = "primary"; ids[i]["road_flags"] = None
    for s in S:                                                  # what met the makeshift lines
        for q in s.get("connectors") or []:
            if q["connector_id"][:8] in ("6e0be210", "d3ecfa66"): q["connector_id"] = q["connector_id"][:8] + "-site"
        if s["id"][:8] == "4a57944c": g = s["geometry"]; c = [list(p) for p in (g if isinstance(g, list) else g.coords)]; c[0] = geo([(129.3, 27.0)])[0]; s["geometry"] = c if isinstance(g, list) else LineString(c)
        if s["id"][:8] == "f3b5b53c": pass
        if s["id"][:8] in ("e06ce2e7", "20205d37"):              # the paths along the bank start at the pavements
            g = s["geometry"]; c = [list(p) for p in (g if isinstance(g, list) else g.coords)]; c = c[1:]; c[0] = geo([(-138.4, -20.2) if s["id"][:8] == "e06ce2e7" else at(-14, -PV)])[0]
            s["geometry"] = c if isinstance(g, list) else LineString(c)
    p = ids["77f8771e-fc7f-48f9-bdfd-aa38746325da"]; shape(p, SP, "road", -PV); p["class"] = "footway"; p["access_restrictions"] = None; p["width_rules"] = [{"value": 3.2, "between": None}]
    n = copy.deepcopy(p); n["id"] = "zeppelin-north-pavement"; shape(n, NP, "road", PV); n["connectors"] = None; p["connectors"] = None; n["width_rules"] = [{"value": 3.2, "between": None}]
    if "access_restrictions" not in S[0]:
        for q in (p, n): q.pop("access_restrictions", None)
    return [s for s in S if s["id"] not in GONE] + [n]


def level(path):                                                 # tracks, carriageways and pavements lie on one deck: the scan of the building site has scaffolding and heaps in it
    import numpy as np
    D = json.load(open(path)); K1, K2 = 111320*math.cos(math.radians(51.34)), 110574.0; V = []
    for l in D["lines"]:
        if not (l["k"] == "tram" or l["c"] == "primary" or l.get("n") == "Jahnallee" and l["c"] == "footway"): continue
        for p in l["p"]:
            x, y = (12.37 + p[0]/K1 - LO)*KX, (51.34 + p[1]/K2 - LA)*KY; t = (x - M[0])*ux + (y - M[1])*uy; o = (y - M[1])*ux - (x - M[0])*uy
            if -75 < t < E_ + 50 and abs(o) < 15: V.append((p, t, l["c"] != "footway"))
    c = np.arange(-70, E_ + 50, 6.); w = [[p[2] for p, t, r in V if r and abs(t - q) < 9] for q in c]; z = np.interp(c, c[[bool(q) for q in w]], [np.median(q) for q in w if q])
    for _ in range(6): z[1:-1] = (z[:-2] + 2*z[1:-1] + z[2:])/4
    for p, t, r in V: f = min(1, (t + 75)/20, (E_ + 50 - t)/20); p[2] = round(p[2]*(1 - f) + f*float(np.interp(t, c, z)), 2)
    json.dump(D, open(path, "w"), separators=(",", ":")); print("one height for", len(V), "points", z.round(1).tolist())


def fix_tracks(t, out):
    T = json.load(open(t)); F = T["features"]; near = lambda c, p: math.dist(((c[0] - LO)*KX, (c[1] - LA)*KY), p) < 1.5; J1, J2, W1, E1 = (102.1, 29.0), (-130.8, -50.7), (115.7, 37.0), (-152.4, -55.4)
    new = None
    for f in list(F):
        c = f["geometry"]["coordinates"]
        if f["properties"].get("kind") != "tram" or not isinstance(c[0][0], (int, float)): continue
        if any(near(q, J1) for q in c) and any(near(q, J2) for q in c): F.remove(f); new = f; continue
        if near(c[-1], J1) and near(c[-2], W1): c.pop()
        if near(c[0], J2) and near(c[1], E1): c.pop(0)
    if new is None: raise ValueError("Check updated Zeppelinbrücke junctions before replacing the tracks")
    for P in (WT, ET):
        q = copy.deepcopy(new)
        pts=geo(P)
        for i in [0,-1]:
            pts[i]=min([f["geometry"]["coordinates"][k] for f in F if f["properties"]["kind"]=="tram" for k in (0,-1)],key=lambda p:math.dist(p,pts[i]))
        q["geometry"]["coordinates"]=pts
        F.append(q)
    T["properties"]["tram_lines"]=sum(f["properties"]["kind"]=="tram" for f in F)
    T["properties"]["points"]=sum(len(f["geometry"]["coordinates"]) for f in F)
    # Timetable border placeholders may be hundreds of metres off the rail.
    # Precompute actual track/boundary intersections for matching these legs.
    boundary=LineString(json.load(open("scripts/leipzig_boundary.json")))
    for f in F:
        if f["properties"]["kind"]=="rail":
            hit=LineString(f["geometry"]["coordinates"]).intersection(boundary)
            if not hit.is_empty:
                f["properties"]["exits"]=[[p.x,p.y] for p in getattr(hit,"geoms",[hit]) if p.geom_type=="Point"]
    json.dump(T, open(f"{out}/tracks.json", "w"), separators=(",", ":")); print("length", round(E_, 1), len(F), "tracks")

if __name__ == "__main__":
    if sys.argv[1] == "level": level(sys.argv[2]); sys.exit()
    a, b, t, out = sys.argv[1:5]
    json.dump(fix(json.load(open(a))), open(f"{out}/seg.json", "w")); pickle.dump(fix(pickle.load(open(b, "rb"))), open(f"{out}/segf.pkl", "wb"))
    fix_tracks(t, out)
