/**
 * BDHVS V2 — License server (Cloudflare Worker).
 *
 * Endpoints:
 *   POST /verify            { key, deviceId }            -> { token } | { valid:false, reason }
 *   POST /admin/create      { days, deviceLimit, note }  -> { key }           (cần Bearer ADMIN_TOKEN)
 *   POST /admin/revoke      { key }                       -> { ok }            (cần Bearer ADMIN_TOKEN)
 *   POST /admin/extend      { key, days }                 -> { ok, expiresAt } (cần Bearer ADMIN_TOKEN)
 *   GET  /admin/list                                      -> { keys: [...] }   (cần Bearer ADMIN_TOKEN)
 *
 * Bindings (xem wrangler.toml + secrets):
 *   LICENSES    : KV namespace   (lưu từng key)
 *   SIGN_KEY    : secret         (JWK khóa riêng ECDSA P-256, dạng chuỗi JSON)
 *   ADMIN_TOKEN : secret         (mật khẩu gọi các endpoint /admin)
 *
 * Mỗi key lưu trong KV: {
 *   createdAt, expiresAt, deviceLimit, revoked, note,
 *   devices: { [deviceId]: firstSeenMs }
 * }
 */

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // token cache 24h, hết thì extension gọi lại

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra }
  });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};

// ---- base64url ----
function b64url(bytes) {
  let bin = "";
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---- ký ECDSA P-256 ----
let _signKey = null;
async function getSignKey(env) {
  if (_signKey) return _signKey;
  const jwk = JSON.parse(env.SIGN_KEY);
  _signKey = await crypto.subtle.importKey(
    "jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );
  return _signKey;
}

async function signToken(env, payload) {
  const p = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await getSignKey(env);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(p)
  );
  return p + "." + b64url(sig);
}

function randomKey() {
  // Dạng XXXX-XXXX-XXXX-XXXX (chữ hoa + số, bỏ ký tự dễ nhầm).
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (let i = 0; i < 16; i++) {
    s += abc[buf[i] % abc.length];
    if (i % 4 === 3 && i < 15) s += "-";
  }
  return s;
}

function adminOk(request, env) {
  const h = request.headers.get("Authorization") || "";
  const token = h.replace(/^Bearer\s+/i, "");
  return env.ADMIN_TOKEN && token === env.ADMIN_TOKEN;
}

async function handleVerify(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ valid: false, reason: "invalid" }, 400); }
  const key = String(body.key || "").trim();
  const deviceId = String(body.deviceId || "").trim();
  if (!key || !deviceId) return json({ valid: false, reason: "invalid" }, 400);

  const raw = await env.LICENSES.get(key);
  if (!raw) return json({ valid: false, reason: "invalid-key" });

  const rec = JSON.parse(raw);
  const now = Date.now();
  if (rec.revoked) return json({ valid: false, reason: "revoked" });
  if (rec.expiresAt && now > rec.expiresAt) return json({ valid: false, reason: "expired" });

  rec.devices = rec.devices || {};
  if (!(deviceId in rec.devices)) {
    const count = Object.keys(rec.devices).length;
    if (rec.deviceLimit && count >= rec.deviceLimit) {
      return json({ valid: false, reason: "device-limit" });
    }
    rec.devices[deviceId] = now;
    await env.LICENSES.put(key, JSON.stringify(rec));
  }

  const token = await signToken(env, {
    v: 1,
    valid: true,
    key,
    deviceId,
    iat: now,
    exp: now + TOKEN_TTL_MS,
    licenseExp: rec.expiresAt || 0,
    deviceLimit: rec.deviceLimit || 0
  });
  return json({ valid: true, token });
}

async function handleAdmin(request, env, path) {
  if (!adminOk(request, env)) return json({ error: "unauthorized" }, 401);

  if (path === "/admin/list" && request.method === "GET") {
    const list = await env.LICENSES.list();
    const keys = [];
    for (const k of list.keys) {
      const rec = JSON.parse((await env.LICENSES.get(k.name)) || "{}");
      keys.push({
        key: k.name,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
        deviceLimit: rec.deviceLimit,
        devices: Object.keys(rec.devices || {}).length,
        revoked: !!rec.revoked,
        note: rec.note || ""
      });
    }
    return json({ keys });
  }

  let body = {};
  try { body = await request.json(); } catch {}

  if (path === "/admin/create") {
    const days = Number(body.days) || 0;
    const deviceLimit = Number(body.deviceLimit) || 0;
    const now = Date.now();
    // Ưu tiên expiresAt (mốc tuyệt đối, ms) nếu có; nếu không thì tính từ days.
    const expiresAt = Number(body.expiresAt) > 0
      ? Number(body.expiresAt)
      : (days > 0 ? now + days * 86400000 : 0);
    const key = randomKey();
    const rec = {
      createdAt: now,
      expiresAt,
      deviceLimit,
      revoked: false,
      note: String(body.note || ""),
      devices: {}
    };
    await env.LICENSES.put(key, JSON.stringify(rec));
    return json({ key, expiresAt: rec.expiresAt, deviceLimit });
  }

  if (path === "/admin/revoke") {
    const key = String(body.key || "").trim();
    const raw = await env.LICENSES.get(key);
    if (!raw) return json({ error: "not-found" }, 404);
    const rec = JSON.parse(raw);
    rec.revoked = true;
    await env.LICENSES.put(key, JSON.stringify(rec));
    return json({ ok: true });
  }

  if (path === "/admin/extend") {
    const key = String(body.key || "").trim();
    const days = Number(body.days) || 0;
    const raw = await env.LICENSES.get(key);
    if (!raw) return json({ error: "not-found" }, 404);
    const rec = JSON.parse(raw);
    const base = rec.expiresAt && rec.expiresAt > Date.now() ? rec.expiresAt : Date.now();
    rec.expiresAt = base + days * 86400000;
    rec.revoked = false;
    await env.LICENSES.put(key, JSON.stringify(rec));
    return json({ ok: true, expiresAt: rec.expiresAt });
  }

  return json({ error: "not-found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    try {
      if (path === "/verify" && request.method === "POST") return await handleVerify(request, env);
      if (path.startsWith("/admin/")) return await handleAdmin(request, env, path);
      if (path === "/") return json({ ok: true, service: "bdhvs-license" });
      return json({ error: "not-found" }, 404);
    } catch (e) {
      return json({ valid: false, reason: "server", error: String(e && e.message || e) }, 500);
    }
  }
};
