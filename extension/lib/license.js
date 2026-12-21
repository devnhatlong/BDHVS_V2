/**
 * Kích hoạt bản quyền (license) phía extension.
 *
 * Luồng: nhập key -> gọi server /verify (kèm deviceId) -> server ký token bằng
 * khóa RIÊNG (ECDSA P-256) -> extension xác minh CHỮ KÝ bằng PUBLIC KEY nhúng sẵn.
 * Nhờ ký bất đối xứng, không ai dựng server dỏm trả "hợp lệ" được (không có khóa riêng).
 *
 * Token được cache; hết hạn cache thì tự gọi lại server. Mất mạng vẫn chạy tạm
 * trong thời gian ân hạn (miễn license chưa hết hạn).
 *
 * >>> SAU KHI deploy server, SỬA 2 hằng số bên dưới (xem server/README.md). <<<
 */

// URL server Cloudflare Worker của bạn (KHÔNG có dấu / ở cuối).
const LICENSE_API = "https://bdhvs-license.dev-nhatlong.workers.dev";

// Public key để xác minh chữ ký (lấy từ: node server/gen-keys.mjs).
// Đây KHÔNG phải bí mật — nhúng thẳng vào extension là đúng.
const LICENSE_PUBKEY_JWK = {
  "kty": "EC",
  "crv": "P-256",
  "x": "GMcon8PC7XTIKvRwojHMe-b6j-QtTfdSh6pjjB1JsRM",
  "y": "ZIx84PyOL67ypp2QJAscF96Zlhtu4r512MoAun9cdiE"
}

const LICENSE_GRACE_MS = 7 * 24 * 60 * 60 * 1000; // mất mạng: cho chạy thêm 7 ngày

// ---- tiện ích base64url ----
function _b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function _b64urlToStr(s) {
  return new TextDecoder().decode(_b64urlToBytes(s));
}

let _pubKeyPromise = null;
function _importPubKey() {
  if (!_pubKeyPromise) {
    _pubKeyPromise = crypto.subtle.importKey(
      "jwk", LICENSE_PUBKEY_JWK, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]
    );
  }
  return _pubKeyPromise;
}

/** Xác minh token đã ký. Trả payload nếu chữ ký đúng + đúng key/device, ngược lại null. */
async function licenseVerifyToken(token, expectedKey, deviceId) {
  try {
    const [p, sig] = String(token).split(".");
    if (!p || !sig) return null;
    const key = await _importPubKey();
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key, _b64urlToBytes(sig), new TextEncoder().encode(p)
    );
    if (!ok) return null;
    const payload = JSON.parse(_b64urlToStr(p));
    if (payload.valid !== true) return null;
    if (expectedKey && payload.key !== expectedKey) return null;
    if (deviceId && payload.deviceId !== deviceId) return null;
    return payload;
  } catch {
    return null;
  }
}

/** ID thiết bị ổn định cho bản cài này (ngẫu nhiên, lưu local). */
async function licenseDeviceId() {
  const o = await chrome.storage.local.get("licenseDeviceId");
  if (o.licenseDeviceId) return o.licenseDeviceId;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ licenseDeviceId: id });
  return id;
}

async function _getStored() {
  const o = await chrome.storage.local.get(["licenseKey", "licenseToken"]);
  return { key: o.licenseKey || "", token: o.licenseToken || "" };
}

/**
 * Trạng thái kích hoạt hiện tại.
 * Trả { active, reason, licenseExp, offline }.
 */
async function licenseEnsure() {
  const { key, token } = await _getStored();
  if (!key) return { active: false, reason: "no-key" };
  const deviceId = await licenseDeviceId();
  const now = Date.now();

  // 1. Dùng token cache nếu còn hạn re-check.
  if (token) {
    const p = await licenseVerifyToken(token, key, deviceId);
    if (p && p.exp > now) return { active: true, licenseExp: p.licenseExp };
  }

  // 2. Gọi server xác minh lại.
  try {
    const res = await fetch(LICENSE_API + "/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, deviceId })
    });
    const data = await res.json().catch(() => ({}));
    if (data.token) {
      const p = await licenseVerifyToken(data.token, key, deviceId);
      if (p && p.exp > now) {
        await chrome.storage.local.set({ licenseToken: data.token });
        return { active: true, licenseExp: p.licenseExp };
      }
      return { active: false, reason: "bad-token" };
    }
    return { active: false, reason: data.reason || "invalid" };
  } catch {
    // 3. Mất mạng: cho chạy tạm bằng token cũ trong thời gian ân hạn.
    if (token) {
      const p = await licenseVerifyToken(token, key, deviceId);
      if (p && p.licenseExp && now < p.licenseExp && now < p.exp + LICENSE_GRACE_MS) {
        return { active: true, licenseExp: p.licenseExp, offline: true };
      }
    }
    return { active: false, reason: "offline" };
  }
}

/** Nhập key mới: lưu, xóa token cũ, xác minh ngay. */
async function licenseActivate(key) {
  await chrome.storage.local.set({ licenseKey: String(key || "").trim(), licenseToken: "" });
  return licenseEnsure();
}

/** Mô tả thời hạn còn lại cho người dùng. exp = mốc ms, 0 = vĩnh viễn. */
function licenseFormatRemaining(exp) {
  if (!exp) return "Vĩnh viễn";
  const days = Math.ceil((exp - Date.now()) / 86400000);
  if (days <= 0) return "Đã hết hạn";
  const d = new Date(exp).toLocaleDateString("vi-VN");
  return `Còn ${days} ngày (đến ${d})`;
}

/** Che bớt key để hiển thị: HYJ3-••••-••••-QY3L */
function licenseMaskKey(key) {
  if (!key || key.length <= 8) return key || "";
  return key.slice(0, 4) + "-••••-••••-" + key.slice(-4);
}

/** Lấy key đang lưu (để hiển thị). */
async function licenseGetKey() {
  const o = await chrome.storage.local.get("licenseKey");
  return o.licenseKey || "";
}

/** Xóa kích hoạt (để đổi key). */
async function licenseClear() {
  await chrome.storage.local.remove(["licenseKey", "licenseToken"]);
}

/** Promise dùng chung: các màn chỉ chạy khi đã kích hoạt. */
const licenseReady = licenseEnsure();

const LICENSE_MESSAGES = {
  "no-key": "Nhập mã kích hoạt để bắt đầu dùng.",
  "invalid-key": "Mã kích hoạt không đúng.",
  "invalid": "Mã kích hoạt không đúng.",
  "revoked": "Mã này đã bị thu hồi.",
  "expired": "Mã kích hoạt đã hết hạn.",
  "device-limit": "Mã đã dùng trên quá số thiết bị cho phép.",
  "offline": "Không kết nối được máy chủ kích hoạt. Kiểm tra mạng rồi thử lại.",
  "bad-token": "Phản hồi kích hoạt không hợp lệ. Thử lại sau.",
  "server": "Máy chủ kích hoạt gặp lỗi. Thử lại sau."
};

/**
 * Vẽ màn hình nhập key vào `mount`. Khi kích hoạt thành công gọi onActivated().
 */
function licenseRenderGate(mount, status, onActivated) {
  const E = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    kids.flat().forEach((k) => k != null && n.append(k));
    return n;
  };
  const input = E("input", {
    type: "text", id: "licenseKey", placeholder: "Dán mã kích hoạt của bạn",
    autocomplete: "off", spellcheck: false
  });
  const msg = E("div", {
    className: "lic-msg" + (status && status.reason !== "no-key" ? " bad" : ""),
    textContent: LICENSE_MESSAGES[status?.reason] || LICENSE_MESSAGES["no-key"]
  });
  const btn = E("button", { className: "lic-btn", textContent: "Kích hoạt" });

  async function submit() {
    const key = input.value.trim();
    if (!key) { msg.textContent = "Hãy nhập mã."; msg.className = "lic-msg bad"; return; }
    btn.disabled = true;
    msg.textContent = "Đang kích hoạt…"; msg.className = "lic-msg";
    const st = await licenseActivate(key);
    if (st.active) {
      msg.textContent = "Kích hoạt thành công!"; msg.className = "lic-msg ok";
      onActivated && onActivated(st);
    } else {
      msg.textContent = LICENSE_MESSAGES[st.reason] || "Kích hoạt thất bại.";
      msg.className = "lic-msg bad";
      btn.disabled = false;
    }
  }
  btn.addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });

  mount.replaceChildren(
    E("div", { className: "lic-card" },
      E("h2", { className: "lic-title", textContent: "Kích hoạt BDHVS V2" }),
      E("p", { className: "lic-sub", textContent: "Phần mềm cần mã kích hoạt để sử dụng." }),
      input, btn, msg
    )
  );
  setTimeout(() => input.focus(), 50);
}
