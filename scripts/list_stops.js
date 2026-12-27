// The stops as the page places them, for build_stops.py: node scripts/list_stops.js http://localhost:8097/ stops_in.json   (needs Playwright and a local server on public/)
const {chromium} = require("playwright"), fs = require("fs");
(async () => {
  const b = await chromium.launch({args:["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]}), g = await b.newPage();
  await g.route(/daily-data/, r => r.abort());                     // the full timetable in data.json, not today's: on Sundays many stops have no service
  await g.goto(process.argv[2]); await g.waitForFunction("typeof SNAP !== 'undefined' && SNAP.ready && stopIndex.size && PLACES.ready && state.data", null, {timeout:60000});
  const r = await g.evaluate(() => {
    const o = [], seen = new Set();
    for (const trip of state.data.trips){
      const type = routeOf(trip).type; if (type === 2) continue;
      for (let i = 0; i + 1 < trip.stops.length; i++){
        const s = trip.stops[i]; if (s.border) continue; const key = `${s[2].toFixed(5)},${s[3].toFixed(5)}|${s[4]}`; if (seen.has(key)) continue;
        const p = secPts(trip, i); if (!p || p.length < 2) continue; let k = 1, d = 0;
        for (; k < p.length; k++){ d = Math.hypot((p[k][0] - p[0][0])*C_KX, (p[k][1] - p[0][1])*C_KY); if (d > 9) break; }
        const q = p[Math.min(k, p.length - 1)]; if (d < 2) continue; seen.add(key); const e = stopIndex.get(key); if (!e || e.type === 2 || !inCity(e.lon, e.lat)) continue;
        o.push({key, name:s[4], lon:s[2], lat:s[3], type:e.type, n:e.deps.length, a:Math.atan2((q[1] - p[0][1])*C_KY, (q[0] - p[0][0])*C_KX), x:p[0][0], y:p[0][1]});
      }
    }
    return o;
  });
  fs.writeFileSync(process.argv[3], JSON.stringify(r)); console.log(r.length, "stops"); await b.close();
})();
