const $ = (s) => document.querySelector(s);
const statusEl = $("#status");
const resultEl = $("#result");
const loadBtn = $("#load");
const copyBtn = $("#copy");

let lastData = null;

const setStatus = (text, cls = "muted") => {
  statusEl.textContent = text;
  statusEl.className = cls;
};

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  children.flat().forEach((c) => c != null && node.append(c));
  return node;
};

const STORAGE_KEY = "lastData";

async function openInCurrentTab(e) {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return; // Ctrl/giữa chuột: vẫn mở tab mới
  e.preventDefault();
  const url = e.currentTarget.href; // phải lấy trước await: sau đó currentTarget thành null
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await chrome.tabs.update(tab.id, { url });
}

const formatTime = (ts) => new Date(ts).toLocaleString("vi-VN");

function render(data) {
  resultEl.replaceChildren();
  for (const course of data.courses) {
    const total = course.chapters.reduce((n, c) => n + c.items.length, 0);
    const done = course.chapters.reduce((n, c) => n + c.items.filter((i) => i.completed).length, 0);

    const box = el("section", { className: "course" },
      el("h2", { textContent: course.name }),
      el("div", {
        className: course.error ? "meta error" : "meta muted",
        textContent: course.error || `${course.chapters.length} bài · ${total} mục · đã xong ${done}/${total}`
      })
    );

    course.chapters.forEach((ch, idx) => {
      const list = el("ul", {},
        ch.items.map((it) =>
          el("li", {},
            el("a", { href: it.url, textContent: it.title, title: it.note, onclick: openInCurrentTab }),
            it.completed ? el("span", { className: "tag done", textContent: "đã xong" }) : null,
            it.graded ? el("span", { className: "tag", textContent: "tính điểm" }) : null
          )
        )
      );
      box.append(el("details", { open: idx === 0 }, el("summary", { textContent: ch.title }), list));
    });

    resultEl.append(box);
  }
}

loadBtn.addEventListener("click", async () => {
  loadBtn.disabled = true;
  copyBtn.disabled = true;
  resultEl.replaceChildren();
  setStatus("Đang lấy danh sách bài học…");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url || !/^https:\/\/[^/]*binhdanhocvuso\.gov\.vn\//.test(tab.url)) {
      throw new Error("Hãy mở trang binhdanhocvuso.gov.vn (đã đăng nhập) rồi thử lại.");
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectCourses
    });

    if (!result?.ok) throw new Error(result?.error || "Không lấy được dữ liệu.");

    lastData = { ...result, savedAt: Date.now() };
    await chrome.storage.local.set({ [STORAGE_KEY]: lastData });
    render(lastData);
    copyBtn.disabled = false;
    setStatus(`Đã lấy ${result.courses.length} khóa học.`);
  } catch (e) {
    setStatus(e.message || String(e), "error");
  } finally {
    loadBtn.disabled = false;
  }
});

// ---- Câu hỏi trong video ----
const quizEl = $("#quiz");
const RESULTS_KEY = "quizResults"; // { problemId: { correct, score, total, attempts, feedback, answer, at } }

const resultText = (r) =>
  `${r.correct ? "✔ Đúng" : "✘ Sai"} · ${r.score}/${r.total} điểm` +
  (r.feedback ? ` · ${r.feedback}` : r.attempts != null ? ` · đã dùng ${r.attempts} lượt` : "");

function renderAnswerForm(tab, q, results) {
  const letter = (i) => String.fromCharCode(65 + i);
  const form = el("form", { className: "answer" });

  q.options.forEach((o, i) => {
    form.append(el("label", { className: "opt" },
      el("input", { type: o.multi ? "checkbox" : "radio", name: q.problemId, value: i, checked: o.checked }),
      el("b", { textContent: `${letter(i)}. ` }),
      o.text || o.value
    ));
  });

  const send = el("button", { type: "submit", className: "send", textContent: "Gửi" });
  const out = el("span", { className: "result" });
  const showResult = (r) => {
    out.textContent = resultText(r);
    out.className = `result ${r.correct ? "ok" : "bad"}`;
  };
  if (results[q.problemId]) showResult(results[q.problemId]);
  else if (q.feedback) { out.textContent = q.feedback; out.className = "result muted"; }

  form.append(el("div", { className: "send-row" }, send, out));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const picked = [...form.querySelectorAll("input:checked")].map((i) => q.options[Number(i.value)]);
    if (!picked.length) { out.textContent = "Chưa chọn đáp án."; out.className = "result bad"; return; }

    send.disabled = true;
    out.textContent = "Đang gửi…"; out.className = "result muted";
    try {
      const [{ result: r }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: submitAnswer,
        args: [q.submitUrl, picked.map((o) => [o.name, o.value])]
      });
      if (!r?.ok) throw new Error(r?.error || "Gửi thất bại.");
      const saved = { ...r, answer: picked.map((o) => o.value), at: Date.now() };
      const { [RESULTS_KEY]: all = {} } = await chrome.storage.local.get(RESULTS_KEY);
      all[q.problemId] = saved;
      await chrome.storage.local.set({ [RESULTS_KEY]: all });
      showResult(saved);
    } catch (err) {
      out.textContent = err.message || String(err); out.className = "result bad";
    } finally {
      send.disabled = false;
    }
  });
  return form;
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

async function loadVideoQuizzes() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/binhdanhocvuso\.gov\.vn\/courses\/.*\/courseware\//.test(tab.url)) return;

  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: readVideoQuizzes
    });
  } catch { return; }
  if (!result?.ok || !result.videos.some((v) => v.questions.length)) return;

  const { [RESULTS_KEY]: results = {} } = await chrome.storage.local.get(RESULTS_KEY);

  const box = el("section", { className: "quiz" }, el("h2", { textContent: "Câu hỏi trong video" }));
  const msg = el("div", {
    className: "meta muted",
    textContent: "Bấm mốc thời gian để tua video, hoặc chọn đáp án rồi bấm Gửi để nộp ngay."
  });
  box.append(msg);

  for (const v of result.videos) {
    box.append(el("ul", {},
      v.questions.map((q) => {
        const btn = el("button", { className: "seek", textContent: `▶ ${mmss(q.seconds)}` });
        btn.addEventListener("click", async () => {
          // Tua về trước 1 giây để khi phát, câu hỏi bật lên đúng lúc.
          const [{ result: r }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: seekVideo,
            args: [v.videoId, Math.max(0, q.seconds - 1)]
          });
          msg.textContent = r?.ok ? `Đã tua tới ${mmss(q.seconds)}.` : r?.error;
          msg.className = r?.ok ? "meta muted" : "meta error";
        });
        const text = q.question || q.title || `Câu hỏi ${q.problemId}`;
        const li = el("li", {}, btn, " ", el("span", { textContent: text, title: q.problemId }));
        if (q.options.length && q.submitUrl) li.append(renderAnswerForm(tab, q, results));
        return li;
      })
    ));
  }
  quizEl.replaceChildren(box);
}

loadVideoQuizzes();

// Mở popup: hiển thị lại danh sách đã lưu, không cần lấy lại
chrome.storage.local.get(STORAGE_KEY).then(({ [STORAGE_KEY]: saved }) => {
  if (!saved?.courses) return;
  lastData = saved;
  render(saved);
  copyBtn.disabled = false;
  setStatus(`Đã lưu ${saved.courses.length} khóa học · cập nhật ${formatTime(saved.savedAt)}. Bấm "Lấy danh sách bài học" để làm mới.`);
});

copyBtn.addEventListener("click", async () => {
  if (!lastData) return;
  await navigator.clipboard.writeText(JSON.stringify(lastData, null, 2));
  setStatus("Đã sao chép JSON vào clipboard.");
});
