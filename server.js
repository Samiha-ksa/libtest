const M=new Map(),LS=new Map();
const getStore=()=>({list:async({prefix})=>({blobs:[...M.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))}),get:async k=>M.has(k)?JSON.parse(M.get(k)):null,setJSON:async(k,v)=>{M.set(k,JSON.stringify(v))},delete:async k=>{M.delete(k)}});
const createHash=()=>{let d="";return{update(s){d=s;return this},digest(){return d}}},timingSafeEqual=(a,b)=>a===b;
const randomBytes=n=>({toString:()=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,"0")).join("")});
const Buffer={from:s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
window.demoLS={getItem:k=>LS.has(k)?LS.get(k):null,setItem:(k,v)=>{LS.set(k,String(v))},removeItem:k=>{LS.delete(k)},clear:()=>LS.clear()};
// Shared data API for The Community Library hub.
// Data lives in Netlify Blobs (built in, no database to set up).
// Team data needs the team passcode (TEAM_PASSCODE below).
// Parents can only reach the /api/public/... routes below.
// Used only to sign the messages sent to your Google Sheet script (keep it the same as KEY in google-sheet-script.gs).
const SHEET_KEY = "demo";
// Paste your Google Apps Script web app URL here (see README) to enable "Send to Google Sheet".
const SHEET_URL = "";

const COLLECTIONS = ["libreq", "ev", "plan", "pmeta", "vol", "notice", "lists", "noshows", "imgm", "imgd", "reg", "pubcfg", "flyer"]; // sign-in events, calendar, month meta, volunteer logs, PR notice board, checker lists, no-show list
const validId = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(s);
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const TEAM_PASSCODE = "demo"; // demo only: this file is public, so never put a real password here
const DEFAULT_CANCEL = "Friday at 2:00 PM";
const hash = (s) => createHash("sha256").update(String(s)).digest();
const todayRiyadh = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
// Plain one-line text; no leading = + - @ so a name can never become a spreadsheet formula.
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().replace(/^[=+\-@\s]+/, "").slice(0, max);
const maxOf = (n) => parseInt(n.max, 10) > 0 ? parseInt(n.max, 10) : null;

async function publicApi(req, url, path, store, list) {
  const visible = (n, cfg) => !!(n && cfg && cfg.show && (!n.dateIso || n.dateIso >= todayRiyadh()));
  const regsFor = (id) => list("reg", id + "-");

  if (path === "/public/events" && req.method === "GET") {
    const [notices, cfgs, regs] = await Promise.all([list("notice"), list("pubcfg"), list("reg")]);
    const events = notices.map((n) => {
      const c = cfgs.find((x) => x.id === n.id);
      if (!visible(n, c)) return null;
      const max = maxOf(n);
      const taken = regs.filter((r) => r.eventId === n.id && !r.cancelled && !r.wait).length;
      // Only the fields listed here are ever sent to the public.
      return {
        id: n.id, title: n.title, det: n.det, date: n.date, dateIso: n.dateIso, time: n.time, dur: n.dur, age: n.age,
        loc: n.loc, fm: n.fm, fn: n.fn, co: n.co, wa: c.showWa ? n.wa : "", formUrl: /^https:\/\/(docs\.google\.com\/forms|forms\.gle)\//.test(c.formUrl || "") ? c.formUrl : "", open: !!c.open, adults: !!c.adults,
        cancelBy: c.cancelBy || DEFAULT_CANCEL, flyer: c.flyerV || 0, left: max === null ? null : Math.max(0, max - taken),
      };
    }).filter(Boolean).sort((a, b) => (a.dateIso || "").localeCompare(b.dateIso || ""));
    return json({ events });
  }

  if (path === "/public/calendar" && req.method === "GET") {
    // Only these fields are public: no leader names, phone numbers or registrations.
    const items = (await list("plan")).map((p) => ({ title: p.title, det: p.det || "", date: p.date, st: p.st || "", et: p.et || "", c1: p.c1, c2: p.c2 }))
      .sort((a, b) => (a.date + a.st).localeCompare(b.date + b.st));
    return json({ items });
  }

  if (path === "/public/request" && req.method === "POST") {
    const t = await req.text();
    if (t.length > 800000) return json({ error: "Too large" }, 400);
    let b; try { b = JSON.parse(t); } catch { return json({ error: "bad request" }, 400); }
    const type = ["renew", "damage", "wish", "feedback"].includes(b.type) && b.type, name = clean(b.name, 80);
    const fields = Object.fromEntries(Object.entries(b.fields || {}).slice(0, 6).map(([k, v]) => [clean(k, 40), clean(v, 600)]));
    if (!type || !name || !Object.keys(fields).length) return json({ error: "Please fill in every box." }, 400);
    if ((await list("libreq")).length >= 500) return json({ error: "Please contact the librarian." }, 409);
    const id = "l-" + randomBytes(8).toString("hex");
    const photo = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(b.photo || "") ? b.photo : "";
    await store.setJSON("libreq/" + id, { id, type, name, fields, photo, ts: Date.now() });
    return json({ ok: true });
  }

  if (path === "/public/flyer" && req.method === "GET") {
    const id = url.searchParams.get("id");
    if (!validId(id)) return json({ error: "not found" }, 404);
    const [n, c, f] = await Promise.all(["notice", "pubcfg", "flyer"].map((k) => store.get(k + "/" + id, { type: "json" })));
    const m = visible(n, c) && f && /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(f.data || "");
    if (!m) return json({ error: "not found" }, 404);
    return new Response(Buffer.from(m[2], "base64"), { headers: { "content-type": m[1], "cache-control": "public, max-age=86400" } });
  }

  if (path === "/public/register" && req.method === "POST") {
    const text = await req.text();
    if (text.length > 5000) return json({ error: "Too much text" }, 400);
    let b; try { b = JSON.parse(text); } catch { return json({ error: "bad request" }, 400); }
    if (b.website) return json({ ok: true, results: [] }); // hidden field that only bots fill in
    if (!validId(b.eventId)) return json({ error: "bad request" }, 400);
    const [n, c] = await Promise.all(["notice", "pubcfg"].map((k) => store.get(k + "/" + b.eventId, { type: "json" })));
    if (!visible(n, c) || !c.open) return json({ error: "Registration for this activity is closed." }, 409);
    const adults = !!c.adults;
    const mom = clean(b.mom, 60), phone = String(b.phone ?? "").replace(/[^\d+ ]/g, "").trim().slice(0, 20);
    const digits = phone.replace(/\D/g, "");
    if (!adults && !mom) return json({ error: "Please enter the mother’s name." }, 400);
    if (digits.length < 8) return json({ error: "Please enter a full WhatsApp number." }, 400);
    if (typeof b.member !== "boolean") return json({ error: "Please say whether you are a member." }, 400);
    if (b.agree !== true) return json({ error: "Please agree to the cancellation policy." }, 400);
    const people = (Array.isArray(b.people) ? b.people : []).slice(0, 6)
      .map((p) => ({ name: clean(p && p.name, 60), age: String((p && p.age) ?? "").trim() }));
    if (!people.length || people.some((p) => !p.name || (!adults && !/^\d{1,2}$/.test(p.age))))
      return json({ error: adults ? "Please enter your name." : "Please enter each child’s name and age (digits only)." }, 400);

    const existing = await regsFor(n.id);
    if (existing.length >= 300) return json({ error: "Please contact the coordinator to register." }, 409);
    const max = maxOf(n);
    let taken = existing.filter((r) => !r.cancelled && !r.wait).length;
    const results = [];
    for (const p of people) {
      const same = existing.find((r) => !r.cancelled && r.name.toLowerCase() === p.name.toLowerCase() && r.phone.replace(/\D/g, "") === digits);
      if (same) { results.push({ name: p.name, status: "already" }); continue; }
      const wait = max !== null && taken >= max;
      if (!wait) taken++;
      const r = { id: n.id + "-" + randomBytes(6).toString("hex"), eventId: n.id, name: p.name, age: adults ? "" : p.age,
        mom: adults ? "" : mom, phone, member: b.member, wait, agreedCancelBy: c.cancelBy || DEFAULT_CANCEL, ts: Date.now() };
      await store.setJSON("reg/" + r.id, r);
      existing.push(r);
      results.push({ name: p.name, status: wait ? "waiting" : "registered" });
    }
    return json({ ok: true, results });
  }
  return json({ error: "not found" }, 404);
}

const handle = async (req) => {

  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const store = getStore({ name: "library", consistency: "strong" });

  const list = async (c, start = "") => {
    const { blobs } = await store.list({ prefix: c + "/" + start });
    const all = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
    return all.filter(Boolean);
  };

  try {
    if (path.startsWith("/public/")) return await publicApi(req, url, path, store, list);

    // Everything below this line is for the team only.
    let given = req.headers.get("x-team-key") || "";
    try { given = decodeURIComponent(given); } catch {}
    if (!timingSafeEqual(hash(given), hash(TEAM_PASSCODE))) {
      await new Promise((r) => setTimeout(r, 600));
      return json({ error: "auth" }, 401);
    }

    if (path === "/login") return json({ ok: true });
    if (path === "/libreq") return json({ items: await list("libreq") });

    if (path === "/all" && req.method === "GET") {
      const [plan, pmeta, vol, ev, notice, lists, noshows, imgm, regs, pubcfg] = await Promise.all(["plan", "pmeta", "vol", "ev", "notice", "lists", "noshows", "imgm", "reg", "pubcfg"].map((c) => list(c)));
      return json({
        plan, pmeta, vol, notice, lists, noshows, imgm, regs, pubcfg,
        ev: ev.map((e) => ({ id: e.id, updated: e.updated || 0, date: e.date || "" })),
      });
    }

    if (path === "/get" && req.method === "GET") {
      const c = url.searchParams.get("c"), id = url.searchParams.get("id");
      if (!COLLECTIONS.includes(c) || !validId(id)) return json({ error: "bad request" }, 400);
      return json((await store.get(c + "/" + id, { type: "json" })) || {});
    }

    if (path === "/ev" && req.method === "GET") {
      const ids = (url.searchParams.get("ids") || "").split(",").filter(validId).slice(0, 40);
      const recs = await Promise.all(ids.map((id) => store.get("ev/" + id, { type: "json" })));
      return json(recs.filter(Boolean));
    }

    if (path === "/sheet" && req.method === "POST") {
      if (!SHEET_URL) return json({ ok: false, error: "Google Sheet isn’t connected yet (SHEET_URL is empty in api.mjs)" });
      const b = await req.json();
      const r = await fetch(SHEET_URL, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ ...b, key: SHEET_KEY }),
        redirect: "follow",
      });
      const t = await r.text();
      try { return json(JSON.parse(t)); }
      catch {
        const title = (t.match(/<title>([^<]*)<\/title>/i) || [])[1] || t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
        let hint = "";
        if (/accounts\.google\.com|ServiceLogin/i.test(t)) hint = " – Google is asking for a sign-in. Set Execute as: Me and Who has access: Anyone, then Deploy > New deployment.";
        else if (/start\/apps|authoriz/i.test(t)) hint = " – the script needs permission. In Apps Script press Run on doPost, allow access, then deploy a New version.";
        else if (/doPost/i.test(t)) hint = " – the script has no doPost function. Re-paste the code and deploy a New version.";
        return json({ ok: false, error: `Google sent an unexpected reply (HTTP ${r.status}): ${title}${hint}` });
      }
    }

    if (req.method === "POST" && (path === "/put" || path === "/del")) {
      const b = await req.json();
      if (!COLLECTIONS.includes(b.c)) return json({ error: "bad collection" }, 400);
      if (path === "/put") {
        if (!b.o || !validId(b.o.id)) return json({ error: "bad id" }, 400);
        await store.setJSON(b.c + "/" + b.o.id, b.o);
      } else {
        if (!validId(b.id)) return json({ error: "bad id" }, 400);
        await store.delete(b.c + "/" + b.id);
      }
      return json({ ok: true });
    }
  } catch (e) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
  return json({ error: "not found" }, 404);
};



window.demoFetch=(url,o={})=>url.startsWith("/api/sheet")?Promise.resolve(new Response(JSON.stringify({ok:true,preview:true}))):handle(new Request("https://demo.local"+url,{method:o.method||"GET",headers:o.headers,body:o.body}));
window.flyerData=id=>(JSON.parse(M.get("flyer/"+id)||"{}")).data||"";
window.demoStore=M;window.demoPut=(c,o)=>M.set(c+"/"+o.id,JSON.stringify(o));
