/* Service worker: nhắc học (alarms + notifications). */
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

// ---------------- Dọn dữ liệu của tính năng tóm tắt AI đã bỏ ----------------
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.remove("summaries");
  await store.update(KEYS.settings, (s) => { delete s.apiKey; delete s.model; });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "test-reminder") {
    runReminder(true).then(() => sendResponse({ ok: true }));
    return true;
  }
});
