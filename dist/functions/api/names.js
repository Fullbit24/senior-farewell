// POST /api/names  -> submit names into pending
// GET  /api/names  -> approved entries, newest first
const MAX_NAMES = 20;
const NAME_MAX = 60;
const RATE_SECONDS = 30;          // per-IP cooldown
const RATE_BUCKET_MAX = 5;        // max submits per hour per IP
const MAX_PENDING = 500;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
  });

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

export const onRequestPost = async ({ request, env }) => {
  if (!env.GRAVE_KV) return json({ ok: false, error: "kv_missing" }, 500);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }

  const names = (Array.isArray(body.names) ? body.names : [])
    .map(clean).filter(Boolean).slice(0, MAX_NAMES);
  if (!names.length) return json({ ok: false, error: "no_names" }, 400);
  const by = clean(body.by).slice(0, 40) || "anonymous";

  // per-IP rate limiting (two layers: cooldown + hourly bucket)
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const now = Math.floor(Date.now() / 1000);
  const coolKey = `cool:${ip}`;
  const last = parseInt((await env.GRAVE_KV.get(coolKey)) || "0", 10);
  if (now - last < RATE_SECONDS) {
    return json({ ok: false, error: "cooldown", wait: RATE_SECONDS - (now - last) }, 429);
  }
  const hourKey = `hour:${ip}:${Math.floor(now / 3600)}`;
  const bucket = parseInt((await env.GRAVE_KV.get(hourKey)) || "0", 10);
  if (bucket >= RATE_BUCKET_MAX) {
    return json({ ok: false, error: "rate_limited" }, 429);
  }
  await env.GRAVE_KV.put(coolKey, String(now), { expirationTtl: RATE_SECONDS });
  await env.GRAVE_KV.put(hourKey, String(bucket + 1), { expirationTtl: 3700 });

  // dupe filter within one submission
  const seen = new Set();
  const deduped = names.filter(n => {
    const k = n.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // cap pending queue so nobody floods the moderator
  let pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
  if (pending.length >= MAX_PENDING) return json({ ok: false, error: "queue_full" }, 503);
  pending.push({ id: crypto.randomUUID(), names: deduped, by, at: new Date().toISOString(), ip });
  await env.GRAVE_KV.put("pending", JSON.stringify(pending));

  return json({ ok: true, msg: "in good hands ✨" });
};

export const onRequestGet = async ({ env }) => {
  if (!env.GRAVE_KV) return json({ ok: false, error: "kv_missing" }, 500);
  const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
  const entries = [...approved].reverse(); // newest first
  return json({ ok: true, entries });
};
