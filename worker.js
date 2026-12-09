// senior-grave worker: static assets + /api/names + /api/mod
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
  });

const clean = (s, max = 60) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);

const RATE_SECONDS = 30, RATE_BUCKET_MAX = 5, MAX_PENDING = 500;

async function handleNames(request, env, url) {
  if (!env.GRAVE_KV) return json({ ok: false, error: "kv_missing" }, 500);

  if (request.method === "GET") {
    const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
    return json({ ok: true, entries: [...approved].reverse() });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch (e) { return json({ ok: false, error: "bad_json", msg: String(e) }, 400); }
    if (url.searchParams.has("debug")) return json({ ok: true, echo: body });
    const names = (Array.isArray(body.names) ? body.names : []).map(s => clean(s)).filter(Boolean).slice(0, 20);
    if (!names.length) return json({ ok: false, error: "no_names" }, 400);
    const by = (body.by ? clean(body.by, 40) : "") || "anonymous";

    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const now = Math.floor(Date.now() / 1000);
    const coolKey = `cool:${ip}`;
    const last = parseInt((await env.GRAVE_KV.get(coolKey)) || "0", 10);
    if (now - last < RATE_SECONDS) {
      return json({ ok: false, error: "cooldown", wait: RATE_SECONDS - (now - last) }, 429);
    }
    const hourKey = `hour:${ip}:${Math.floor(now / 3600)}`;
    const bucket = parseInt((await env.GRAVE_KV.get(hourKey)) || "0", 10);
    if (bucket >= RATE_BUCKET_MAX) return json({ ok: false, error: "rate_limited" }, 429);

    const seen = new Set();
    const deduped = names.filter(n => {
      const k = n.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    let pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
    if (pending.length >= MAX_PENDING) return json({ ok: false, error: "queue_full" }, 503);
    pending.push({ id: crypto.randomUUID(), names: deduped, by, at: new Date().toISOString(), ip });
    await env.GRAVE_KV.put("pending", JSON.stringify(pending));

    // rate markers only set on a valid attempt
    await env.GRAVE_KV.put(coolKey, String(now), { expirationTtl: 60 }); // KV min TTL 60
    await env.GRAVE_KV.put(hourKey, String(bucket + 1), { expirationTtl: 3700 });

    return json({ ok: true, msg: "in good hands ✨" });
  }

  return json({ ok: false, error: "method" }, 405);
}

async function handleMod(request, env) {
  if (request.headers.get("X-Mod-Key") !== env.MOD_KEY) return json({ ok: false }, 401);

  if (request.method === "GET") {
    const pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
    const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
    return json({ ok: true, pending, approvedCount: approved.length });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ ok: false }, 400); }
    const { id, action } = body;
    if (!id || !["approve", "reject", "remove"].includes(action)) return json({ ok: false, error: "bad_args" }, 400);

    const pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
    let entry;
    if (action === "remove") {
      const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
      const aidx = approved.findIndex(e => e.id === id || (e.names.join() === String(body.names || "")));
      if (aidx === -1) return json({ ok: false, error: "not_found" }, 404);
      entry = approved.splice(aidx, 1)[0];
      await env.GRAVE_KV.put("approved", JSON.stringify(approved));
      return json({ ok: true, action, entry });
    }
    const idx = pending.findIndex(e => e.id === id);
    if (idx === -1) return json({ ok: false, error: "not_found" }, 404);
    const entry2 = pending.splice(idx, 1)[0];

    if (action === "approve") {
      const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
      approved.push({ names: entry2.names, by: entry2.by, at: entry2.at });
      await env.GRAVE_KV.put("approved", JSON.stringify(approved));
    }
    await env.GRAVE_KV.put("pending", JSON.stringify(pending));
    return json({ ok: true, action, entry: entry2 });
  }

  return json({ ok: false, error: "method" }, 405);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/api/names") return handleNames(request, env, url);
    if (path === "/api/mod") return handleMod(request, env);
    return env.ASSETS.fetch(request);
  },
};
