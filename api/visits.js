// How often the site was opened: one number in total and one per day, nothing else.
// No cookies, no addresses, nothing about the visitor is stored. The numbers live in a Redis store (Vercel: Storage > Upstash for Redis);
// until one is connected this answers 503 and the page shows no counter.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, KEY = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python/i;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST"){ res.setHeader("Allow", "GET, POST"); return res.status(405).end(); }
  if (!URL_ || !KEY) return res.status(503).json({error:"no store connected"});
  const day = "visits:" + new Date().toLocaleDateString("sv-SE", {timeZone:"Europe/Berlin"});
  // counted: a POST from the page itself, on the live site, not from a robot
  const count = req.method === "POST" && process.env.VERCEL_ENV === "production" && req.headers["sec-fetch-site"] === "same-origin" && !BOT.test(req.headers["user-agent"] || "bot");
  try {
    const r = await fetch(URL_ + "/pipeline", {method:"POST", headers:{Authorization:"Bearer " + KEY, "Content-Type":"application/json"}, signal:AbortSignal.timeout(4000),
      body:JSON.stringify(count ? [["INCR", "visits:total"], ["INCR", day]] : [["GET", "visits:total"], ["GET", day]])});
    if (!r.ok) throw new Error("store " + r.status);
    const [total, today] = (await r.json()).map(q => { if (q.error) throw new Error(q.error); return Number(q.result) || 0; });
    res.status(200).json({total, today});
  } catch (e){ console.error("visits", e.message); res.status(502).json({error:"store not reachable"}); }
};
