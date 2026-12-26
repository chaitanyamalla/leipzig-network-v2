// Feedback from the page, sent on as an e-mail through Resend (resend.com). Nothing is stored here.
// Needs RESEND_API_KEY in the Vercel project. Without an own domain Resend delivers only to the address its account was opened with,
// so open it with the address below (or set FEEDBACK_TO). Until the key is there GET says ready: false and the page opens the visitor's mail program instead.
const KEY = process.env.RESEND_API_KEY, TO = process.env.FEEDBACK_TO || "malla_007@outlook.de", FROM = process.env.FEEDBACK_FROM || "Leipzig Netz <onboarding@resend.dev>";
const MAIL = /^[^\s@<>,;"]{1,64}@[^\s@<>,;"]{1,180}\.[a-z]{2,24}$/i;
let sent = [];                                                   // times of the last messages: a brake against floods (per running copy of this function)

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") return res.status(200).json({ready:!!KEY});
  if (req.method !== "POST"){ res.setHeader("Allow", "GET, POST"); return res.status(405).end(); }
  if (!KEY) return res.status(503).json({error:"no mail key"});
  if (req.headers["sec-fetch-site"] !== "same-origin") return res.status(403).json({error:"only from the page"});
  let b; try { b = typeof req.body === "string" ? JSON.parse(req.body) : req.body; } catch { b = null; }
  const text = typeof b?.text === "string" ? b.text.trim().slice(0, 2000) : "", from = typeof b?.mail === "string" ? b.mail.trim() : "", info = typeof b?.info === "string" ? b.info.replace(/\s+/g, " ").slice(0, 200) : "";
  if (text.length < 3 || from && !MAIL.test(from)) return res.status(400).json({error:"text or address missing"});
  if (b.site) return res.status(200).json({ok:true});            // a field people never see: only robots fill it in
  const now = Date.now(); sent = sent.filter(t => now - t < 600000); if (sent.length >= 10) return res.status(429).json({error:"too many"});
  sent.push(now);
  try {
    const r = await fetch("https://api.resend.com/emails", {method:"POST", headers:{Authorization:"Bearer " + KEY, "Content-Type":"application/json"}, signal:AbortSignal.timeout(8000),
      body:JSON.stringify({from:FROM, to:[TO], subject:"Feedback Leipzig Netz", text:text + "\n\n--\n" + info + (from ? "\n" + from : ""), ...(from ? {reply_to:from} : {})})});
    if (!r.ok) throw new Error("mail " + r.status);
    res.status(200).json({ok:true});
  } catch (e){ console.error("feedback", e.message); res.status(502).json({error:"not sent"}); }
};
