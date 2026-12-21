/* Bảng học tập: Tiến độ · Ôn tập · Nhắc học & Cài đặt */

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  children.flat().forEach((c) => c != null && c !== false && node.append(c));
  return node;
};
const fmt = (ts) => (ts ? new Date(ts).toLocaleString("vi-VN") : "");
const fmtDate = (d) => (d ? d.toLocaleDateString("vi-VN") : "");
const seqHash = (id) => (id || "").split("block@").pop();
const letter = (i) => String.fromCharCode(65 + i);
const bar = (value, max) =>
  el("div", { className: "bar", title: `${value}/${max}` },
    el("div", { className: "bar-fill", style: `width:${max ? Math.round((value / max) * 100) : 0}%` }));

/** Tab binhdanhocvuso đang mở (để dùng phiên đăng nhập khi quét). */
async function findSiteTab(origin) {
  const tabs = await chrome.tabs.query({ url: "https://*.binhdanhocvuso.gov.vn/*" });
  return tabs.find((t) => origin && t.url?.startsWith(origin)) || tabs[0];
}

/** Mở link bài học trong tab binhdanhocvuso đang có (hoặc tab mới). */
async function openLesson(url) {
  const tab = await findSiteTab(new URL(url).origin);
  if (tab) {
    await chrome.tabs.update(tab.id, { url, active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    chrome.tabs.create({ url });
  }
}
const lessonLink = (url, text) =>
  el("a", { href: url, textContent: text, onclick: (e) => { if (!e.ctrlKey) { e.preventDefault(); openLesson(url); } } });

// =====================================================================
// Tiến độ
// =====================================================================
let scanning = false;
let onlyPending = false;

async function renderProgress(statusText = "") {
  const root = $("#tab-progress");
  const data = await store.get(KEYS.courses, null);
  const scan = await store.get(KEYS.scan, {});

  if (!data?.courses?.length) {
    root.replaceChildren(el("p", {
      className: "empty",
      textContent: "Chưa có danh sách bài học. Mở popup của extension trên trang khóa học và bấm \"Lấy danh sách bài học\"."
    }));
    return;
  }

  const scanBtn = el("button", { disabled: scanning, onclick: () => scanAll() },
    icon(scanning ? "loader-circle" : "refresh-cw", { className: scanning ? "spin" : "" }),
    scanning ? "Đang quét…" : "Quét tiến độ câu hỏi");
  const filter = el("label", { className: "check" },
    el("input", { type: "checkbox", checked: onlyPending, onchange: (e) => { onlyPending = e.target.checked; renderProgress(); } }),
    " Chỉ hiện mục chưa xong");

  const toolbar = el("div", { className: "toolbar" }, scanBtn, filter,
    el("span", { className: "muted", textContent: statusText || `Danh sách cập nhật ${fmt(data.savedAt)}` }));

  const hint = el("p", {
    className: "muted small",
    textContent: "Quét = tải từng trang bài bằng phiên đăng nhập của tab binhdanhocvuso đang mở để đếm số câu đã nộp. Quét chỉ đọc, không nộp bài và không đánh dấu đã xem."
  });

  const blocks = data.courses.map((c) => {
    const items = c.chapters.flatMap((ch) => ch.items);
    const prog = items.map((it) => itemProgress(it, scan));
    const doneItems = prog.filter((p) => p.done).length;
    const qTotal = prog.reduce((n, p) => n + (p.total || 0), 0);
    const qDone = prog.reduce((n, p) => n + Math.min(p.answered || 0, p.total || 0), 0);
    const unscanned = items.filter((it, i) => (prog[i].total ?? 0) > 0 && prog[i].answered == null).length;

    const rows = [];
    c.chapters.forEach((ch) => {
      const chRows = ch.items
        .map((it) => ({ it, p: itemProgress(it, scan) }))
        .filter(({ p }) => !onlyPending || !p.done)
        .map(({ it, p }) => {
          const due = itemDue(it);
          const overdue = due && due < new Date() && !p.done;
          const state = p.done ? ["Xong", "ok"] : p.answered > 0 ? ["Đang làm", "warn"] : p.answered === 0 ? ["Chưa làm", "todo"] : ["Chưa quét", "todo"];
          return el("tr", {},
            el("td", {}, lessonLink(it.url, it.title), it.graded ? el("span", { className: "tag", textContent: "tính điểm" }) : null),
            el("td", { className: "num" },
              p.total ? el("div", {}, `${p.answered ?? "?"}/${p.total}`, bar(p.answered || 0, p.total)) : "–"),
            el("td", {}, el("span", { className: `tag st-${state[1]}`, textContent: state[0] }),
              p.error ? el("div", { className: "error small", textContent: p.error }) : null),
            el("td", { className: overdue ? "error" : "" }, due ? fmtDate(due) : "–"),
            el("td", { className: "muted small" }, fmt(p.scannedAt))
          );
        });
      if (chRows.length) rows.push(el("tr", { className: "chapter" }, el("td", { colSpan: 5, textContent: ch.title })), ...chRows);
    });

    return el("section", { className: "card" },
      el("h2", {}, lessonLink(c.url, c.name)),
      el("div", { className: "stats" },
        el("div", {}, el("b", { textContent: `${doneItems}/${items.length}` }), " mục đã xong", bar(doneItems, items.length)),
        el("div", {}, el("b", { textContent: `${qDone}/${qTotal}` }), " câu hỏi đã nộp", bar(qDone, qTotal)),
        unscanned ? el("div", { className: "muted", textContent: `${unscanned} mục chưa quét` }) : null
      ),
      c.error ? el("p", { className: "error", textContent: c.error }) : null,
      el("table", { className: "progress" },
        el("thead", {}, el("tr", {}, ["Mục", "Câu hỏi đã nộp", "Trạng thái", "Hạn", "Quét lúc"].map((h) => el("th", { textContent: h })))),
        el("tbody", {}, rows.length ? rows : el("tr", {}, el("td", { colSpan: 5, className: "muted", textContent: "Không có mục nào." })))
      )
    );
  });

  root.replaceChildren(toolbar, hint, ...blocks);
}

async function scanAll() {
  const data = await store.get(KEYS.courses, null);
  if (!data?.courses?.length || scanning) return;
  const tab = await findSiteTab(data.origin);
  if (!tab) {
    renderProgress("⚠ Hãy mở một tab binhdanhocvuso.gov.vn (đã đăng nhập) rồi bấm quét lại.");
    return;
  }

  scanning = true;
  const jobs = data.courses.flatMap((c) => c.chapters.flatMap((ch) => ch.items.filter((it) => it.url).map((it) => ({ c, it }))));
  let i = 0;
  let failed = 0;
  for (const { c, it } of jobs) {
    i++;
    await renderProgress(`Đang quét ${i}/${jobs.length}: ${it.title}`);
    let rec;
    try {
      const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fetchPageHtml, args: [it.url] });
      if (!r?.ok) throw new Error(r?.error || "Không tải được trang");
      const page = parseUnitHtml(r.html);
      rec = { total: page.questions.length, answered: page.questions.filter(isAnswered).length, at: Date.now() };
      await saveQuestionsToBank(page.questions, { unitId: seqHash(it.id), unitTitle: it.title, unitUrl: it.url, courseId: c.id });
    } catch (e) {
      failed++;
      rec = { error: e.message || String(e), at: Date.now() };
    }
    await store.update(KEYS.scan, (s) => { s[it.id] = rec; });
  }
  scanning = false;
  renderProgress(`Đã quét ${jobs.length} mục${failed ? ` · ${failed} mục lỗi` : ""} · ${fmt(Date.now())}`);
}

// =====================================================================
// Ôn tập (thẻ ghi nhớ theo hộp Leitner)
// =====================================================================
const BOX_DAYS = [0, 1, 3, 7, 14, 30];
let reviewMode = "cards";
let reviewUnit = "";
let reviewSearch = "";
let currentCard = null;

async function renderReview() {
  const root = $("#tab-review");
  const bank = Object.values(await store.get(KEYS.bank, {}));
  const flash = await store.get(KEYS.cards, {});

  if (!bank.length) {
    root.replaceChildren(el("p", {
      className: "empty",
      textContent: "Chưa có câu hỏi nào. Mở các trang câu hỏi (popup sẽ tự lưu) hoặc bấm \"Quét tiến độ câu hỏi\" ở tab Tiến độ để lưu toàn bộ câu hỏi của khóa."
    }));
    return;
  }

  const units = [...new Set(bank.map((q) => q.unitTitle).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi", { numeric: true }));
  const pool = bank.filter((q) => !reviewUnit || q.unitTitle === reviewUnit);
  const now = Date.now();
  const due = pool.filter((q) => (flash[q.problemId]?.next ?? 0) <= now);
  const learned = pool.filter((q) => (flash[q.problemId]?.box ?? 0) >= 3).length;

  const unitSel = el("select", { onchange: (e) => { reviewUnit = e.target.value; currentCard = null; renderReview(); } },
    el("option", { value: "", textContent: `Tất cả (${bank.length} câu)` }),
    units.map((u) => el("option", { value: u, textContent: u, selected: u === reviewUnit })));
  const modeBtns = el("div", { className: "seg" },
    el("button", { textContent: "Thẻ ôn tập", className: reviewMode === "cards" ? "on" : "", onclick: () => { reviewMode = "cards"; renderReview(); } }),
    el("button", { textContent: "Danh sách", className: reviewMode === "list" ? "on" : "", onclick: () => { reviewMode = "list"; renderReview(); } }));

  const toolbar = el("div", { className: "toolbar" }, unitSel, modeBtns,
    el("span", { className: "muted", textContent: `${pool.length} câu · ${due.length} đến hạn ôn · ${learned} đã nhớ` }));

  const note = el("p", {
    className: "muted small",
    textContent: "Bài ôn tập được cài \"không hiển thị kết quả\" nên ở đây chỉ có đáp án bạn đã nộp, không có đáp án đúng. Hãy đối chiếu với nội dung bài giảng."
  });

  const body = reviewMode === "cards" ? renderCard(due, pool, flash) : renderList(pool);
  root.replaceChildren(toolbar, note, body);
}

function renderCard(due, pool, flash) {
  if (!due.length) {
    return el("div", { className: "card center" },
      el("div", { className: "hero-icon" }, icon("party-popper", { size: 40 })),
      el("h2", { textContent: "Đã ôn hết các thẻ đến hạn" }),
      el("p", { className: "muted", textContent: "Quay lại sau để ôn tiếp, hoặc ôn lại tất cả ngay." }),
      el("button", {
        textContent: "Ôn lại tất cả ngay", onclick: async () => {
          await store.update(KEYS.cards, (f) => { pool.forEach((q) => { if (f[q.problemId]) f[q.problemId].next = 0; }); });
          renderReview();
        }
      }));
  }

  if (!currentCard || !due.some((q) => q.problemId === currentCard)) {
    currentCard = due[Math.floor(Math.random() * due.length)].problemId;
  }
  const q = due.find((x) => x.problemId === currentCard);
  const box = flash[q.problemId]?.box ?? 0;

  const opts = q.options.map((o, i) =>
    el("label", { className: "opt" },
      el("input", { type: q.multi ? "checkbox" : "radio", name: "card", value: o.value }),
      el("b", { textContent: `${letter(i)}.` }),
      el("span", { textContent: o.text }),
      el("span", { className: "mark" })));

  const feedback = el("div", { className: "feedback" });
  const grade = el("div", { className: "grade hidden" },
    el("button", { className: "secondary", onclick: () => rate(q.problemId, false) }, icon("rotate-ccw"), "Ôn lại"),
    el("button", { onclick: () => rate(q.problemId, true) }, icon("check"), "Đã nhớ"));

  const check = el("button", {
    textContent: "Kiểm tra", onclick: () => {
      const picked = [...document.querySelectorAll("input[name=card]:checked")].map((i) => i.value);
      opts.forEach((lab, i) => {
        const v = q.options[i].value;
        const mark = lab.querySelector(".mark");
        if (q.answer?.includes(v)) {
          lab.classList.add(q.status === "correct" ? "is-right" : q.status === "incorrect" ? "is-wrong" : "is-submitted");
          const [ic, txt] = q.status === "correct" ? ["check", "bạn đã nộp · đúng"]
            : q.status === "incorrect" ? ["x", "bạn đã nộp · sai"] : ["arrow-left", "bạn đã nộp"];
          mark.replaceChildren(icon(ic, { size: 14 }), txt);
        }
      });
      const same = picked.length && q.answer?.length && picked.length === q.answer.length && picked.every((v) => q.answer.includes(v));
      feedback.textContent = !q.answer?.length
        ? "Bạn chưa nộp câu này trên hệ thống."
        : same ? "Bạn chọn giống đáp án đã nộp." : picked.length ? "Bạn chọn khác đáp án đã nộp - xem lại bài giảng nhé." : "";
      check.classList.add("hidden");
      grade.classList.remove("hidden");
    }
  });

  return el("div", { className: "card flash" },
    el("div", { className: "muted small" },
      `${q.unitTitle || ""} · hộp ${box}/${BOX_DAYS.length - 1} · còn ${due.length} thẻ đến hạn`),
    el("h2", { textContent: q.question }),
    el("div", { className: "opts" }, opts),
    el("div", { className: "actions" }, check, grade),
    feedback,
    q.unitUrl ? el("div", { className: "small" }, lessonLink(q.unitUrl, "Mở bài học"), icon("external-link", { size: 12 })) : null
  );
}

async function rate(pid, remembered) {
  await store.update(KEYS.cards, (f) => {
    const box = remembered ? Math.min((f[pid]?.box ?? 0) + 1, BOX_DAYS.length - 1) : 0;
    f[pid] = { box, next: Date.now() + BOX_DAYS[box] * 86400000 };
  });
  currentCard = null;
  renderReview();
}

function renderList(pool) {
  const search = el("input", { type: "search", placeholder: "Tìm câu hỏi…", value: reviewSearch, className: "search" });
  const list = el("ol", { className: "qlist" });
  const paint = () => {
    const kw = reviewSearch.toLowerCase();
    list.replaceChildren(...pool
      .filter((q) => !kw || q.question.toLowerCase().includes(kw) || q.options.some((o) => o.text.toLowerCase().includes(kw)))
      .map((q) => el("li", {},
        el("div", { className: "q-text", textContent: q.question }),
        el("ul", {}, q.options.map((o, i) =>
          el("li", { className: q.answer?.includes(o.value) ? "submitted" : "" },
            `${letter(i)}. ${o.text}`, q.answer?.includes(o.value) ? el("span", { className: "tag st-sent", textContent: "đã nộp" }) : null))),
        el("div", { className: "muted small", textContent: q.unitTitle || "" }))));
  };
  search.addEventListener("input", () => { reviewSearch = search.value; paint(); });
  paint();
  return el("div", { className: "card" }, search, list);
}

// =====================================================================
// Nhắc học & Cài đặt
// =====================================================================
async function renderSettings() {
  const root = $("#tab-settings");
  const s = await getSettings();
  const save = (patch) => store.update(KEYS.settings, (cur) => ({ ...cur, ...patch }));

  root.replaceChildren(
    el("section", { className: "card" },
      el("h2", {}, icon("bell", { size: 18 }), "Nhắc học"),
      el("label", { className: "check" },
        el("input", { type: "checkbox", checked: s.remindEnabled, onchange: (e) => save({ remindEnabled: e.target.checked }) }),
        " Bật nhắc học hằng ngày"),
      el("div", { className: "field" }, el("span", { textContent: "Giờ nhắc" }),
        el("input", { type: "time", value: s.remindTime, onchange: (e) => save({ remindTime: e.target.value }) })),
      el("div", { className: "field" }, el("span", { textContent: "Báo \"sắp hết hạn\" trước" }),
        el("input", { type: "number", min: 1, max: 30, value: s.dueDays, onchange: (e) => save({ dueDays: Number(e.target.value) || 3 }) }),
        el("span", { textContent: "ngày" })),
      el("p", {
        className: "muted small",
        textContent: "Thông báo dựa trên danh sách bài học và lần quét tiến độ gần nhất. Hạn nộp lấy từ trang khóa học (khóa hiện tại chưa đặt hạn cho mục nào)."
      }),
      el("button", { className: "secondary", textContent: "Gửi thử thông báo", onclick: () => chrome.runtime.sendMessage({ type: "test-reminder" }) })
    )
  );

  // --- Bản quyền ---
  const key = await licenseGetKey();
  root.append(
    el("section", { className: "card" },
      el("h2", {}, icon("check", { size: 18 }), "Bản quyền"),
      el("div", { className: "field" }, el("span", { textContent: "Trạng thái" }),
        el("b", { textContent: "Đã kích hoạt", style: "color:#047857" })),
      el("div", { className: "field" }, el("span", { textContent: "Mã kích hoạt" }),
        el("code", { textContent: licenseMaskKey(key) })),
      el("div", { className: "field" }, el("span", { textContent: "Thời hạn" }),
        el("b", { textContent: licenseFormatRemaining(licenseExp) })),
      el("button", {
        className: "secondary", textContent: "Đổi mã kích hoạt",
        onclick: async () => { await licenseClear(); location.reload(); }
      })
    )
  );
}

// =====================================================================
// Điều hướng tab
// =====================================================================
const RENDER = { progress: renderProgress, review: renderReview, settings: renderSettings };
let activeTab = location.hash.slice(1) in RENDER ? location.hash.slice(1) : "progress";

function showTab(name) {
  activeTab = name;
  location.hash = name;
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === `tab-${name}`));
  RENDER[name]();
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// Dữ liệu thay đổi (popup lấy lại danh sách…) -> vẽ lại tab Tiến độ (trừ khi đang quét).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || scanning) return;
  if (activeTab === "progress" && (changes[KEYS.courses] || changes[KEYS.scan])) renderProgress();
});

// Cổng kích hoạt: chưa có license -> ẩn nội dung, hiện màn nhập mã.
let licenseExp = 0;
licenseReady.then((st) => {
  if (st.active) {
    licenseExp = st.licenseExp || 0;
    hydrateIcons();
    showTab(activeTab);
    return;
  }
  document.querySelector("header.top nav").style.display = "none";
  document.querySelectorAll(".tab").forEach((t) => (t.style.display = "none"));
  licenseRenderGate($("#gate"), st, () => location.reload());
});
