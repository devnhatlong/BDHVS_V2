/**
 * Tạo cặp khóa ECDSA P-256 cho việc ký/xác minh license.
 * Chạy:  node server/gen-keys.mjs
 *
 * - PRIVATE (bí mật): nạp vào Worker bằng `npx wrangler secret put SIGN_KEY`
 *   rồi dán đúng dòng JSON in ra ở mục PRIVATE.
 * - PUBLIC (không bí mật): dán {x, y} vào extension/lib/license.js (LICENSE_PUBKEY_JWK).
 */
const pair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]
);
const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);

// Giữ gọn: bỏ các field không cần cho import.
const privJwk = { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d };
const pubJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };

console.log("\n==================== PRIVATE (SIGN_KEY) ====================");
console.log("Nạp vào Worker:  npx wrangler secret put SIGN_KEY");
console.log("Khi được hỏi, dán NGUYÊN dòng JSON dưới đây:\n");
console.log(JSON.stringify(privJwk));

console.log("\n==================== PUBLIC (nhúng vào extension) ====================");
console.log("Dán vào extension/lib/license.js, biến LICENSE_PUBKEY_JWK:\n");
console.log(JSON.stringify(pubJwk, null, 2));
console.log("\n=====================================================================\n");
