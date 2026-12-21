/**
 * CLI quản lý license key (gọi các endpoint /admin của Worker).
 *
 * Đặt 2 biến môi trường trước khi chạy:
 *   WORKER_URL   = https://bdhvs-license.<account>.workers.dev
 *   ADMIN_TOKEN  = (đúng giá trị đã nạp vào Worker)
 *
 * Ví dụ (PowerShell):
 *   $env:WORKER_URL="https://bdhvs-license.xxx.workers.dev"; $env:ADMIN_TOKEN="..."
 *   node server/admin.mjs create --days 30 --devices 2 --note "Nguyen Van A"
 *   node server/admin.mjs list
 *   node server/admin.mjs revoke ABCD-EFGH-IJKL-MNPQ
 *   node server/admin.mjs extend ABCD-EFGH-IJKL-MNPQ --days 30
 */
const BASE = process.env.WORKER_URL;
const TOKEN = process.env.ADMIN_TOKEN;
if (!BASE || !TOKEN) {
  console.error("Thiếu WORKER_URL hoặc ADMIN_TOKEN (biến môi trường).");
  process.exit(1);
}

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name, def) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : def;
};

async function call(method, path, body) {
  const res = await fetch(BASE.replace(/\/+$/, "") + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { console.error("Lỗi", res.status, data); process.exit(1); }
  return data;
}

const fmt = (ts) => (ts ? new Date(ts).toLocaleString("vi-VN") : "vĩnh viễn");

if (cmd === "create") {
  const r = await call("POST", "/admin/create", {
    days: Number(flag("days", 0)),
    deviceLimit: Number(flag("devices", 1)),
    note: flag("note", "")
  });
  console.log("\n✅ Đã tạo key:\n");
  console.log("   " + r.key);
  console.log("   Hết hạn :", fmt(r.expiresAt));
  console.log("   Thiết bị:", r.deviceLimit || "không giới hạn");
  console.log("\nGửi dòng key trên cho người dùng.\n");
} else if (cmd === "list") {
  const r = await call("GET", "/admin/list");
  if (!r.keys.length) {
    console.log("(chưa có key nào)");
  } else {
    for (const k of r.keys) {
      console.log(
        `${k.revoked ? "⛔" : "✅"} ${k.key}  | hết hạn ${fmt(k.expiresAt)}` +
        ` | thiết bị ${k.devices}/${k.deviceLimit || "∞"}` +
        (k.note ? ` | ${k.note}` : "")
      );
    }
  }
} else if (cmd === "revoke") {
  const key = args[1];
  if (!key) { console.error("Cần: node server/admin.mjs revoke <KEY>"); process.exit(1); }
  await call("POST", "/admin/revoke", { key });
  console.log("⛔ Đã thu hồi:", key);
} else if (cmd === "extend") {
  const key = args[1];
  const days = Number(flag("days", 0));
  if (!key || !days) { console.error("Cần: node server/admin.mjs extend <KEY> --days <N>"); process.exit(1); }
  const r = await call("POST", "/admin/extend", { key, days });
  console.log("✅ Gia hạn:", key, "-> hết hạn", fmt(r.expiresAt));
} else {
  console.log("Lệnh: create | list | revoke <KEY> | extend <KEY> --days <N>");
}
