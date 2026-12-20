// ---- Tóm tắt bài học bằng AI (trong popup) ----
// Việc gọi AI chạy trong service worker để không bị hủy khi popup đóng; kết quả lưu vào storage.

const summaryEl = $("#summary");

function renderSummaryBox(tab, rec) {
  const btn = el("button", { className: "send" },
    icon(rec?.status === "done" ? "refresh-cw" : "sparkles", { size: 14 }),
    rec?.status === "done" ? "Tóm tắt lại" : "Tóm tắt bài này");
  const body = el("div", { className: "summary-body" });

  if (rec?.status === "pending") {
    btn.disabled = true;
    body.append(el("div", { className: "muted", textContent: `Đang tóm tắt (${rec.source || "nội dung bài"})… có thể đóng popup, kết quả sẽ được lưu.` }));
  } else if (rec?.status === "error") {
    body.append(el("div", { className: "error", textContent: rec.error }));
  } else if (rec?.status === "done") {
    body.append(
      el("div", { className: "muted small", textContent: `Nguồn: ${rec.source} · ${new Date(rec.at).toLocaleString("vi-VN")}` }),
      el("div", { className: "summary-text", textContent: rec.summary })
    );
  }

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    body.replaceChildren(el("div", { className: "muted", textContent: "Đang đọc phụ đề và nội dung bài…" }));
    try {
      const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readLessonText });
      if (!r?.transcript && !r?.text) throw new Error("Bài này không có phụ đề hay văn bản để tóm tắt.");
      await chrome.runtime.sendMessage({ type: "summarize", payload: r });
    } catch (e) {
      body.replaceChildren(el("div", { className: "error", textContent: e.message || String(e) }));
      btn.disabled = false;
    }
  });

  const details = el("details", { className: "summary", open: !!rec },
    el("summary", { textContent: "Tóm tắt bài học (AI)" }),
    el("div", { className: "send-row" }, btn),
    body
  );
  summaryEl.replaceChildren(details);
}

let summaryTab = null;

async function loadSummary() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  summaryEl.replaceChildren();
  summaryTab = null;
  if (!tab?.url || !/binhdanhocvuso\.gov\.vn\/courses\/.*\/courseware\//.test(tab.url)) return;
  summaryTab = tab;
  const all = await store.get(KEYS.summaries, {});
  renderSummaryBox(tab, all[pageKey(tab.url)]);
}

// Cập nhật khi service worker lưu kết quả.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[KEYS.summaries] || !summaryTab) return;
  const rec = changes[KEYS.summaries].newValue?.[pageKey(summaryTab.url)];
  if (rec) renderSummaryBox(summaryTab, rec);
});

// Tab chuyển sang bài khác -> tải lại.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status === "complete" && tabId === summaryTab?.id) loadSummary();
  else if (info.status === "complete" && !summaryTab) {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (t?.id === tabId) loadSummary();
  }
});

loadSummary();
