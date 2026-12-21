// ---- Câu hỏi trên trang bài học (câu hỏi trong video + câu hỏi ôn tập) ----
// Dùng el() và $() từ popup.js; readPageQuestions/submitAnswer/seekVideo từ quiz.js.

const quizEl = $("#quiz");
const RESULTS_KEY = "quizResults"; // { problemId: { status, score, total, attempts, feedback, answer[], at } }

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const letter = (i) => String.fromCharCode(65 + i);

// [nhãn, class màu, icon Lucide]
const STATUS = {
  correct: ["Đúng", "ok", "check"],
  incorrect: ["Sai", "bad", "x"],
  "partially-correct": ["Đúng một phần", "ok", "contrast"],
  submitted: ["Đã gửi", "sent", "send"],
  unanswered: ["Chưa làm", "todo", null],
  "": ["Chưa làm", "todo", null]
};

const isDone = (s) => s && s !== "unanswered";

const runInTab = async (tab, func, args = []) => {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func, args });
  return result;
};

/** Trạng thái hiển thị: ưu tiên kết quả mới nhất (từ trang hoặc từ lần gửi qua extension). */
function currentState(q, saved) {
  const useSaved = saved && (q.attempts == null || (saved.attempts ?? 0) >= q.attempts);
  return useSaved
    ? { status: saved.status, attempts: saved.attempts, score: saved.score, total: saved.total, answer: saved.answer }
    : {
        status: q.status,
        attempts: q.attempts,
        score: q.score,
        total: q.total,
        answer: q.options.filter((o) => o.checked).map((o) => o.value)
      };
}

/** Chép văn bản vào clipboard, đổi icon nút thành dấu tích trong giây lát. */
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const old = [...btn.childNodes];
    btn.replaceChildren(icon("check", { size: 14 }), btn.dataset.done || "");
    btn.classList.add("copied");
    setTimeout(() => { btn.replaceChildren(...old); btn.classList.remove("copied"); }, 1500);
  } catch {
    btn.title = "Không chép được vào clipboard";
  }
}

/** Câu hỏi + các đáp án dạng văn bản. */
function questionToText(q, n) {
  const lines = [`Câu ${n}: ${q.question || q.title || q.problemId}`];
  q.options.forEach((o, i) => lines.push(`${letter(i)}. ${o.text || o.value}`));
  return lines.join("\n");
}

/**
 * Đọc danh sách đáp án người dùng dán vào. Nhận các dạng:
 *   const answers = ["C", "C", "A", ...];   (có thể "A,C" cho câu nhiều đáp án)
 *   1.C 2.A 3-B  /  1: C  /  Câu 1: C
 *   C, C, A, B   /   C C A B   /   CCAB
 * Trả về mảng theo thứ tự câu: [["C"], ["C"], ["A","C"], ...] (ô trống = bỏ qua câu đó).
 */
function parseAnswerList(text) {
  const letters = (s) => s.toUpperCase().split(/[\s,&+/]+/).filter((x) => /^[A-H]$/.test(x));

  // 1. Các chuỗi trong nháy: "C", 'A', "A,C"
  const quoted = [...text.matchAll(/["'`]\s*([A-Ha-h](?:\s*[,&+/]\s*[A-Ha-h])*)\s*["'`]/g)];
  if (quoted.length) return quoted.map((m) => letters(m[1]));

  // 2. Có đánh số: 1.C  2) A  Câu 3: B
  const numbered = [...text.matchAll(/(\d+)\s*[.:)\-]?\s*([A-Ha-h](?:\s*[,&+/]\s*[A-Ha-h])*)(?![A-Za-z])/g)];
  if (numbered.length) {
    const out = [];
    for (const m of numbered) out[Number(m[1]) - 1] = letters(m[2]);
    return Array.from(out, (x) => x || []);
  }

  // 3. Chữ cái rời: C, C, A  hoặc  C C A
  const loose = text.match(/(?<![A-Za-z])[A-H](?![A-Za-z])/g);
  if (loose && loose.length > 1) return loose.map((l) => [l]);

  // 4. Viết liền: CCAB
  const compact = text.replace(/\s+/g, "").toUpperCase();
  if (/^[A-H]+$/.test(compact)) return [...compact].map((l) => [l]);
  return loose ? loose.map((l) => [l]) : [];
}

function questionItem(tab, q, idx, saved) {
  let state = currentState(q, saved);

  const tag = el("span", { className: "tag" });
  const info = el("span", { className: "result muted" });
  const paint = () => {
    const [label, cls, ic] = STATUS[state.status] || STATUS[""];
    tag.replaceChildren(ic ? icon(ic, { size: 12 }) : "", label);
    tag.className = `tag st-${cls}`;
    const parts = [];
    if (state.status === "correct" || state.status === "incorrect" || state.status === "partially-correct") {
      if (state.total != null) parts.push(`${state.score ?? 0}/${state.total} điểm`);
    }
    if (state.attempts) parts.push(`đã dùng ${state.attempts} lượt`);
    info.textContent = parts.join(" · ");
    info.className = "result muted";
  };

  const head = el("div", { className: "q-head" }, el("b", { textContent: `Câu ${idx + 1}` }));
  if (q.seconds != null) {
    const seek = el("button", { className: "seek", title: "Tua video tới câu hỏi" }, icon("play", { size: 12 }), mmss(q.seconds));
    seek.addEventListener("click", async () => {
      // Tua về trước 1 giây để khi phát, câu hỏi bật lên đúng lúc.
      const r = await runInTab(tab, seekVideo, [q.videoId, Math.max(0, q.seconds - 1)]);
      info.textContent = r?.ok ? `Đã tua tới ${mmss(q.seconds)}.` : r?.error;
      info.className = r?.ok ? "result muted" : "result bad";
    });
    head.append(seek);
  }
  const copyBtn = el("button", { className: "icon-btn", type: "button", title: "Sao chép câu hỏi và đáp án" }, icon("copy", { size: 14 }));
  copyBtn.addEventListener("click", () => copyText(api.text(), copyBtn));
  head.append(tag, copyBtn);

  const li = el("li", { className: "q" }, head,
    el("div", { className: "q-text", textContent: q.question || q.title || `Câu hỏi ${q.problemId}`, title: q.problemId })
  );

  const form = el("form", { className: "answer" });
  q.options.forEach((o, i) => {
    form.append(el("label", { className: "opt" },
      el("input", { type: o.multi ? "checkbox" : "radio", name: q.problemId, value: i,
        checked: state.answer?.includes(o.value) }),
      el("b", { textContent: `${letter(i)}.` }),
      el("span", { textContent: o.text || o.value })
    ));
  });
  const send = el("button", { type: "submit", className: "send", textContent: "Gửi" });
  form.append(el("div", { className: "send-row" }, send, info));
  if (q.options.length && q.submitUrl) li.append(form);
  else if (!q.found) li.append(el("div", { className: "result muted", textContent: "Câu hỏi chưa tải trên trang." }));

  const picked = () => [...form.querySelectorAll("input:checked")].map((i) => q.options[Number(i.value)]);
  const sameAs = (a, b) => a.length === b.length && a.every((v) => b.includes(v));

  const api = {
    li,
    /** Văn bản để sao chép: câu hỏi và các đáp án. */
    text: () => questionToText(q, idx + 1),
    /** Đã chọn đáp án và khác với đáp án đã gửi trước đó. */
    dirty: () => {
      const p = picked().map((o) => o.value);
      return p.length > 0 && !(isDone(state.status) && sameAs(p, state.answer || []));
    },
    async submit() {
      const p = picked();
      if (!p.length) { info.textContent = "Chưa chọn đáp án."; info.className = "result bad"; return false; }
      send.disabled = true;
      info.textContent = "Đang gửi…"; info.className = "result muted";
      try {
        const r = await runInTab(tab, submitAnswer, [q.submitUrl, p.map((o) => [o.name, o.value])]);
        if (!r?.ok) throw new Error(r?.error || "Gửi thất bại.");
        const rec = { ...r, answer: p.map((o) => o.value), at: Date.now() };
        const { [RESULTS_KEY]: all = {} } = await chrome.storage.local.get(RESULTS_KEY);
        all[q.problemId] = rec;
        await chrome.storage.local.set({ [RESULTS_KEY]: all });
        state = rec;
        paint();
        api.onChange?.();
        return true;
      } catch (err) {
        info.textContent = err.message || String(err); info.className = "result bad";
        return false;
      } finally {
        syncSend();
      }
    }
  };

  // Chỉ cho gửi khi đã chọn đáp án và đáp án khác lần gửi trước -> tránh mất lượt vì bấm lại.
  function syncSend() {
    const can = api.dirty();
    send.disabled = !can;
    send.title = can ? "" : picked().length ? "Đáp án chưa đổi so với lần gửi trước" : "Chưa chọn đáp án";
  }

  /** Chọn đáp án theo chữ cái (["C"] hoặc ["A","C"] cho câu nhiều đáp án). Trả lỗi nếu không hợp lệ. */
  const toIdxs = (letters) => letters.map((l) => l.charCodeAt(0) - 65);
  /** Kiểm tra đáp án có hợp lệ với câu này không (không thay đổi gì). Trả "" nếu hợp lệ. */
  api.validate = (letters) => {
    if (!letters?.length) return "thiếu đáp án";
    if (!q.options.length) return "câu hỏi chưa tải đáp án";
    const multi = q.options.some((o) => o.multi);
    if (!multi && letters.length > 1) return `chỉ được chọn 1 đáp án (đang có ${letters.join(", ")})`;
    const bad = toIdxs(letters).find((i) => i < 0 || i >= q.options.length);
    if (bad != null) return `không có đáp án ${letter(bad)} (chỉ có A–${letter(q.options.length - 1)})`;
    return "";
  };
  api.select = (letters) => {
    const idxs = toIdxs(letters);
    form.querySelectorAll("input").forEach((inp, i) => (inp.checked = idxs.includes(i)));
    syncSend();
  };

  form.addEventListener("submit", (e) => { e.preventDefault(); if (api.dirty()) api.submit(); });
  form.addEventListener("change", () => { syncSend(); api.onChange?.(); });
  api.isDone = () => isDone(state.status);
  paint();
  syncSend();
  return api;
}

async function loadPageQuestions() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  quizEl.replaceChildren();
  if (!tab?.url || !/binhdanhocvuso\.gov\.vn\/courses\/.*\/courseware\//.test(tab.url)) return;

  let result;
  try { result = await runInTab(tab, readPageQuestions); } catch { return; }
  if (!result?.ok || !result.questions.length) return;

  // Lưu vào ngân hàng câu hỏi để ôn tập trong Bảng học tập.
  const path = new URL(tab.url).pathname;
  saveQuestionsToBank(result.questions, {
    unitId: path.match(/\/courseware\/[^/]+\/([^/]+)/)?.[1] || "",
    unitTitle: result.unit || tab.title || "",
    unitUrl: tab.url,
    courseId: decodeURIComponent(path.match(/\/courses\/([^/]+)/)?.[1] || "")
  });

  const { [RESULTS_KEY]: results = {} } = await chrome.storage.local.get(RESULTS_KEY);
  const items = result.questions.map((q, i) => questionItem(tab, q, i, results[q.problemId]));
  const hasVideo = result.questions.some((q) => q.seconds != null);

  const summary = el("div", { className: "meta muted" });
  const sendAll = el("button", { className: "send-all" });
  let armed = false;
  const refresh = () => {
    const done = items.filter((it) => it.isDone()).length;
    const pending = items.filter((it) => it.dirty()).length;
    const progress = result.questions[0]?.progress;
    summary.textContent = `Đã làm ${done}/${items.length} câu` + (progress ? ` · ${progress}` : "");
    sendAll.textContent = armed ? `Bấm lần nữa để gửi ${pending} câu` : `Gửi tất cả (${pending})`;
    sendAll.disabled = pending === 0;
    sendAll.classList.toggle("armed", armed);
  };
  items.forEach((it) => (it.onChange = () => { armed = false; refresh(); }));

  // Gửi hàng loạt: bấm 2 lần để xác nhận, vì mỗi lần gửi đều tính 1 lượt làm bài.
  sendAll.addEventListener("click", async () => {
    if (!armed) { armed = true; refresh(); return; }
    armed = false;
    sendAll.disabled = true;
    for (const it of items.filter((x) => x.dirty())) await it.submit();
    refresh();
  });

  const copyAll = el("button", { className: "secondary-btn", type: "button", title: "Sao chép tất cả câu hỏi và đáp án" },
    icon("clipboard-list", { size: 14 }), "Sao chép tất cả");
  copyAll.dataset.done = "Đã sao chép";
  copyAll.addEventListener("click", () => copyText(items.map((it) => it.text()).join("\n\n"), copyAll));

  // Điền đáp án từ danh sách dán vào (chỉ chọn, không gửi).
  const fillBtn = el("button", { className: "secondary-btn", type: "button", title: "Dán danh sách đáp án để tự chọn" },
    icon("list-checks", { size: 14 }), "Điền đáp án");
  const fillInput = el("textarea", { rows: 4, className: "fill-input",
    placeholder: 'Dán đáp án theo thứ tự câu, ví dụ:\nconst answers = ["C", "C", "A", "B"];\nhoặc: C, C, A, B  ·  1C 2C 3A 4B  ·  CCAB' });
  const fillMsg = el("div", { className: "result muted" });
  const fillPanel = el("div", { className: "fill-panel hidden" },
    fillInput,
    el("div", { className: "send-row" },
      el("button", { type: "button", className: "send", onclick: () => {
        const list = parseAnswerList(fillInput.value);
        const fail = (lines) => {
          fillMsg.replaceChildren(el("div", { textContent: "Chưa điền gì vì danh sách đáp án không hợp lệ:" }),
            el("ul", { className: "fill-errors" }, lines.map((t) => el("li", { textContent: t }))));
          fillMsg.className = "result bad";
        };
        if (!list.length) return fail(["Không đọc được đáp án nào."]);

        // Kiểm tra toàn bộ trước; chỉ điền khi mọi câu đều hợp lệ.
        const problems = [];
        if (list.length !== items.length) {
          problems.push(`Có ${list.length} đáp án nhưng trang có ${items.length} câu.`);
        }
        items.forEach((it, i) => {
          if (i >= list.length) return;
          const err = it.validate(list[i]);
          if (err) problems.push(`Câu ${i + 1}: ${err}.`);
        });
        if (problems.length) return fail(problems);

        items.forEach((it, i) => it.select(list[i]));
        armed = false;
        refresh();
        fillMsg.textContent = `Đã chọn đáp án cho ${items.length}/${items.length} câu. Kiểm tra lại rồi bấm "Gửi tất cả".`;
        fillMsg.className = "result ok";
      } }, "Điền"),
      el("button", { type: "button", className: "secondary-btn", onclick: () => fillPanel.classList.add("hidden") }, "Đóng")
    ),
    fillMsg
  );
  fillBtn.addEventListener("click", () => { fillPanel.classList.toggle("hidden"); fillInput.focus(); });

  const box = el("section", { className: "quiz" },
    el("div", { className: "quiz-head" },
      el("h2", { textContent: hasVideo ? "Câu hỏi trong video" : "Câu hỏi trên trang" }),
      el("div", { className: "head-actions" }, fillBtn, copyAll, sendAll)
    ),
    summary,
    fillPanel,
    el("ol", { className: "q-list" }, items.map((it) => it.li))
  );
  refresh();
  quizEl.replaceChildren(box);
}

// Chỉ chạy phần câu hỏi khi đã kích hoạt bản quyền.
licenseReady.then((st) => {
  if (!st.active) return;
  loadPageQuestions();

  // Bấm bài học trong popup -> tab chuyển trang -> tải lại câu hỏi của trang mới.
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (info.status !== "complete") return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === tabId) loadPageQuestions();
  });
});
