/**
 * Lưu trữ dùng chung cho popup, bảng học tập (dashboard) và service worker.
 * Tất cả nằm trong chrome.storage.local của máy này.
 */
const KEYS = {
  courses: "lastData",        // { courses: [...], savedAt }  (mục lục)
  results: "quizResults",     // { problemId: { status, attempts, answer[], at } }  (gửi qua extension)
  bank: "questionBank",       // { problemId: { question, options[], answer[], status, unitId, unitTitle, unitUrl, courseId, seenAt } }
  scan: "unitScan",           // { itemId: { total, answered, title, at, error } }
  cards: "flashState",        // { problemId: { box, next } }
  settings: "settings",
  summaries: "summaries"      // { pageKey: { status, title, url, summary, source, at, error } }
};

const DEFAULT_SETTINGS = {
  remindEnabled: false,
  remindTime: "20:00",
  dueDays: 3,
  apiKey: "",
  model: "claude-opus-5-5"
};

const store = {
  async get(key, def) {
    const o = await chrome.storage.local.get(key);
    return o[key] ?? def;
  },
  async set(key, val) {
    await chrome.storage.local.set({ [key]: val });
  },
  async update(key, fn, def = {}) {
    const cur = await store.get(key, def);
    const next = fn(cur) ?? cur;
    await store.set(key, next);
    return next;
  }
};

async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await store.get(KEYS.settings, {})) };
}

/** Khóa trang dùng cho tóm tắt: bỏ query/hash. */
const pageKey = (url) => {
  try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, ""); } catch { return url; }
};

const isAnswered = (q) => (q.attempts ?? 0) > 0 || ["correct", "incorrect", "partially-correct", "submitted"].includes(q.status);

/** Lưu các câu hỏi đọc được vào ngân hàng ôn tập. meta: { unitId, unitTitle, unitUrl, courseId } */
async function saveQuestionsToBank(questions, meta = {}) {
  const usable = questions.filter((q) => q.question && q.options?.length);
  if (!usable.length) return;
  await store.update(KEYS.bank, (bank) => {
    for (const q of usable) {
      const old = bank[q.problemId] || {};
      const answer = q.options.filter((o) => o.checked).map((o) => o.value);
      bank[q.problemId] = {
        ...old,
        problemId: q.problemId,
        question: q.question,
        options: q.options.map((o) => ({ text: o.text, value: o.value })),
        multi: q.options.some((o) => o.multi),
        answer: answer.length ? answer : old.answer || [],
        status: q.status || old.status || "",
        attempts: Math.max(q.attempts ?? 0, old.attempts ?? 0),
        unitId: meta.unitId || old.unitId || "",
        unitTitle: meta.unitTitle || old.unitTitle || "",
        unitUrl: meta.unitUrl || old.unitUrl || "",
        courseId: meta.courseId || old.courseId || "",
        seenAt: Date.now()
      };
    }
  });
}

/** Một mục (subsection) đã xong chưa: theo mục lục, hoặc đã nộp hết câu hỏi theo lần quét. */
function itemProgress(item, scan) {
  const s = scan?.[item.id];
  const total = item.questions ?? s?.total ?? null;
  const answered = s?.answered ?? null;
  const done = !!item.completed || (total != null && total > 0 && answered != null && answered >= total);
  return { total, answered, done, scannedAt: s?.at, error: s?.error };
}

/** Hạn nộp của mục (Date) nếu có. */
function itemDue(item) {
  if (!item.due) return null;
  const d = new Date(item.due);
  return isNaN(d) ? null : d;
}
