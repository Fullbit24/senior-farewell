// Moderator endpoints. Key lives ONLY in Pages env vars, never in the repo.
// GET  /api/mod  (X-Mod-Key)              -> pending queue
// POST /api/mod  (X-Mod-Key) {id, action} -> action: approve | reject
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
  });

const check = (request, env) =>
  request.headers.get("X-Mod-Key") === env.MOD_KEY;

export const onRequestGet = async ({ request, env }) => {
  if (!check(request, env)) return json({ ok: false }, 401);
  const pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
  const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
  return json({ ok: true, pending, approvedCount: approved.length });
};

export const onRequestPost = async ({ request, env }) => {
  if (!check(request, env)) return json({ ok: false }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false }, 400); }
  const { id, action } = body;
  if (!id || !["approve", "reject"].includes(action)) return json({ ok: false, error: "bad_args" }, 400);

  const pending = JSON.parse((await env.GRAVE_KV.get("pending")) || "[]");
  const idx = pending.findIndex(e => e.id === id);
  if (idx === -1) return json({ ok: false, error: "not_found" }, 404);
  const [entry] = pending.splice(idx, 1);

  if (action === "approve") {
    const approved = JSON.parse((await env.GRAVE_KV.get("approved")) || "[]");
    approved.push({ names: entry.names, by: entry.by, at: entry.at });
    await env.GRAVE_KV.put("approved", JSON.stringify(approved));
  }
  await env.GRAVE_KV.put("pending", JSON.stringify(pending));
  return json({ ok: true, action, entry });
};
