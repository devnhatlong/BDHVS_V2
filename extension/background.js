/* Service worker: nhắc học (alarms + notifications) và tóm tắt bài bằng Claude API. */
importScripts("lib/store.js");

// ---------------- Nhắc học ----------------
const ALARM = "remind-daily";

async function scheduleReminder() {
  const s = await getSettings();
  await chrome.alarms.clear(ALARM);
  if (!s.remindEnabled) return;
  const [h, m] = (s.remindTime || "20:00").split(":").map(Number);
  const next = new Date();
  next.setHours(h || 0, m || 0, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  chrome.alarms.create(ALARM, { when: next.getTime(), periodInMinutes: 24 * 60 });
}

/** Tạo nội dung nhắc từ dữ liệu đã lưu. force=true: luôn hiện (dùng cho nút "Gửi thử"). */
async function runReminder(force = false) {
  const s = await getSettings();
  const data = await store.get(KEYS.courses, null);
  const scan = await store.get(KEYS.scan, {});
  if (!data?.courses?.length) {
    if (force) notify("Nhắc học BDHVS", "Chưa có danh sách bài học. Mở popup và bấm \"Lấy danh sách bài học\".", "");
    return;
  }

  const now = Date.now();
  const soon = now + (Number(s.dueDays) || 3) * 86400000;
  const lines = [];
  let firstUrl = "";
  let totalPending = 0;

  for (const c of data.courses) {
    const items = c.chapters.flatMap((ch) => ch.items);
    const pending = items.filter((it) => !itemProgress(it, scan).done);
    const dueSoon = pending.filter((it) => {
      const d = itemDue(it);
      return d && d.getTime() <= soon;
    });
    totalPending += pending.length;
    if (!pending.length) continue;
    firstUrl ||= c.url;
    let line = `${shorten(c.name, 60)}: còn ${pending.length}/${items.length} mục`;
    if (dueSoon.length) line += ` · ${dueSoon.length} mục sắp hết hạn`;
    lines.push(line);
  }

  if (!totalPending) {
    if (force) notify("Nhắc học BDHVS", "Bạn đã hoàn thành tất cả các mục. Tuyệt vời!", "");
    return;
  }
  notify("Nhắc học BDHVS", lines.join("\n"), firstUrl);
}

/** Cắt chuỗi ở ranh giới từ, bỏ dấu câu thừa ở cuối, thêm "…". */
function shorten(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(" ") > max * 0.6 ? cut.lastIndexOf(" ") : max).replace(/[\s,;:.\-–]+$/, "") + "…";
}

function notify(title, message, url) {
  const id = `remind:${Date.now()}`;
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icons/owl128.png",
    title,
    message,
    priority: 1
  });
  if (url) store.update("notifyUrls", (m) => { m[id] = url; });
}

chrome.notifications.onClicked.addListener(async (id) => {
  const urls = await store.get("notifyUrls", {});
  if (urls[id]) chrome.tabs.create({ url: urls[id] });
  chrome.notifications.clear(id);
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) runReminder(); });
chrome.runtime.onInstalled.addListener(scheduleReminder);
chrome.runtime.onStartup.addListener(scheduleReminder);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[KEYS.settings]) scheduleReminder();
});

// ---------------- Tóm tắt bằng Claude ----------------
const API_URL = "https://api.anthropic.com/v1/messages";
// Các model hỗ trợ fallbacks phía server khi bị bộ lọc an toàn từ chối.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

const SYSTEM_PROMPT = `Bạn là trợ lý học tập cho cán bộ, công chức đang học khóa "Bình dân học vụ số".
Người dùng gửi phụ đề video bài giảng và/hoặc văn bản của một bài học. Hãy viết bản tóm tắt bằng tiếng Việt để người học đọc lại nhanh:
- Mở đầu bằng 1–2 câu nêu bài học nói về điều gì.
- "Ý chính": 4–8 gạch đầu dòng, mỗi dòng một ý ngắn gọn.
- "Thuật ngữ cần nhớ": các khái niệm, văn bản pháp lý, số liệu quan trọng (nếu có), kèm giải thích một dòng.
Chỉ dùng thông tin có trong nội dung được cung cấp; phụ đề tự động có thể sai chính tả, hãy hiểu theo ngữ cảnh.
Trình bày bằng văn bản thuần, dùng "- " cho gạch đầu dòng, không dùng bảng.`;

async function callClaude(settings, userText) {
  const body = {
    model: settings.model,
    max_tokens: 16000,
    output_config: { effort: "low" },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userText }]
  };
  const headers = {
    "content-type": "application/json",
    "x-api-key": settings.apiKey,
    "anthropic-version": "2026-10-21",
    "anthropic-dangerous-direct-browser-access": "true"
  };
  if (FALLBACK_MODELS.has(settings.model)) {
    body.fallbacks = "default";
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
  }

  const res = await fetch(API_URL, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new Error("API key không hợp lệ. Kiểm tra lại trong Cài đặt.");
    if (res.status === 429) throw new Error("Đang bị giới hạn tốc độ, thử lại sau ít phút.");
    if (res.status === 529) throw new Error("Máy chủ AI đang quá tải, thử lại sau.");
    throw new Error(msg);
  }
  if (data.stop_reason === "refusal") throw new Error("AI từ chối tóm tắt nội dung này.");

  let text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  if (data.stop_reason === "max_tokens") text += "\n…(bản tóm tắt bị cắt do quá dài)";
  if (!text) throw new Error("AI không trả về nội dung.");
  return text;
}

async function summarize({ url, title, transcript, text }) {
  const key = pageKey(url);
  const settings = await getSettings();
  const save = (rec) => store.update(KEYS.summaries, (all) => { all[key] = { url, title, ...rec, at: Date.now() }; });

  if (!settings.apiKey) {
    await save({ status: "error", error: "Chưa có API key. Vào Bảng học tập → Cài đặt để nhập." });
    return;
  }
  const parts = [];
  if (transcript) parts.push(`<phu_de_video>\n${transcript}\n</phu_de_video>`);
  if (text) parts.push(`<van_ban_bai_hoc>\n${text}\n</van_ban_bai_hoc>`);
  const source = [transcript && "phụ đề video", text && "văn bản bài"].filter(Boolean).join(" + ");

  await save({ status: "pending", source });
  try {
    const summary = await callClaude(settings, `Bài học: ${title}\n\n${parts.join("\n\n")}`);
    await save({ status: "done", source, summary });
  } catch (e) {
    await save({ status: "error", source, error: e.message || String(e) });
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "summarize") {
    summarize(msg.payload);
    sendResponse({ ok: true });
  } else if (msg?.type === "test-reminder") {
    runReminder(true).then(() => sendResponse({ ok: true }));
    return true;
  }
});
