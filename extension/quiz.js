/**
 * Các hàm inject vào trang bài học (world: "MAIN" để đọc được biến của trang).
 * Mỗi hàm phải tự chứa toàn bộ logic, không dùng biến bên ngoài.
 */

/**
 * Đọc mọi câu hỏi (khối .problems-wrapper) trên trang bài học.
 *
 * Cấu trúc một câu (Open edX capa problem):
 *   div#problem_<pid>.problems-wrapper[data-url][data-attempts-used][data-problem-score][data-problem-total-possible]
 *     .problem-progress              "1 điểm (có tích lũy, không hiển thị kết quả)"
 *     .wrapper-problem-response > p  nội dung câu hỏi
 *     input[name=input_<pid>_2_1][value=choice_N] + label  đáp án
 *     span.status.(submitted|correct|incorrect|unanswered)
 *
 * Câu hỏi trong video: InVideoQuizXBlockV2.config = { videoId: { "giây": pid } }
 */
function readPageQuestions() {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const textOf = (node) => {
    if (!node) return "";
    const c = node.cloneNode(true);
    c.querySelectorAll(".sr, script, style").forEach((n) => n.remove());
    return clean(c.textContent);
  };

  // pid -> { videoId, seconds }
  const inVideo = new Map();
  for (const [videoId, map] of Object.entries(window.InVideoQuizXBlockV2?.config || {})) {
    for (const [sec, pid] of Object.entries(map || {})) inVideo.set(pid, { videoId, seconds: Number(sec) });
  }

  const course = location.pathname.match(/\/courses\/(course-v1:[^/]+)/)?.[1];
  const fallbackHandler = (pid) => {
    if (!course) return "";
    const key = decodeURIComponent(course).replace(/^course-v1:/, "");
    return `/courses/course-v1:${key}/xblock/block-v1:${key}+type@problem+block@${pid}/handler/xmodule_handler`;
  };

  const parse = (wrapper, pid) => {
    const root = wrapper?.querySelector(".problem") || wrapper;
    const options = [...(root?.querySelectorAll("input[type=radio], input[type=checkbox]") || [])].map((inp) => ({
      name: inp.name,
      value: inp.value,
      multi: inp.type === "checkbox",
      checked: inp.checked,
      text: textOf(inp.closest("label") || document.querySelector(`label[for="${inp.id}"]`))
    }));

    const statusEl = root?.querySelector(".indicator-container .status, span.status");
    const status = ["correct", "incorrect", "partially-correct", "submitted", "unanswered"]
      .find((s) => statusEl?.classList.contains(s)) || "";

    const ds = wrapper?.dataset || {};
    const handler = ds.url || fallbackHandler(pid);
    const num = (v) => (v == null || v === "None" || v === "" ? null : Number(v));

    return {
      problemId: pid,
      found: !!wrapper,
      title: textOf(wrapper?.querySelector(".problem-header")),
      question: textOf(root?.querySelector(".wrapper-problem-response > p, legend, .problem-group-label, p")),
      progress: textOf(wrapper?.querySelector(".problem-progress")),
      options,
      status,
      attempts: num(ds.attemptsUsed),
      score: num(ds.problemScore),
      total: num(ds.problemTotalPossible),
      feedback: textOf(wrapper?.querySelector(".submission-feedback")),
      submitUrl: handler ? new URL(handler.replace(/\/+$/, "") + "/problem_check", location.origin).href : "",
      ...(inVideo.get(pid) || {})
    };
  };

  const questions = [];
  const seen = new Set();
  document.querySelectorAll(".problems-wrapper[id^='problem_']").forEach((w) => {
    const pid = w.id.slice("problem_".length);
    if (seen.has(pid)) return;
    seen.add(pid);
    questions.push(parse(w, pid));
  });
  // Câu hỏi video chưa có trong DOM thì vẫn liệt kê (để tua).
  for (const pid of inVideo.keys()) if (!seen.has(pid)) questions.push(parse(null, pid));

  return {
    ok: true,
    unit: clean(document.querySelector(".unit-title, h2.hd-2, .sequence .nav-item.active")?.textContent),
    questions
  };
}

/**
 * Nộp đáp án: POST form-urlencoded tới .../xmodule_handler/problem_check
 * pairs: [[name, value], ...]  vd [["input_<pid>_2_1", "choice_1"]]
 * Server trả: { success: "correct"|"incorrect"|"submitted"|<thông báo lỗi>,
 *               contents, current_score, total_possible, attempts_used }
 * "submitted" = bài cấu hình không hiển thị kết quả.
 */
async function submitAnswer(url, pairs) {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const token = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || "";
  try {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-CSRFToken": token,
        "X-Requested-With": "XMLHttpRequest"
      },
      body: new URLSearchParams(pairs)
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();

    // Đọc dòng phản hồi từ HTML server trả về (không ghi đè lên trang để khỏi hỏng JS của trang).
    let feedback = "";
    if (data.contents) {
      const doc = new DOMParser().parseFromString(data.contents, "text/html");
      const fb = doc.querySelector(".submission-feedback");
      fb?.querySelectorAll(".sr").forEach((n) => n.remove());
      feedback = clean(fb?.textContent);
    }

    const status = ["correct", "incorrect", "partially-correct", "submitted"].includes(data.success)
      ? data.success : "";
    return {
      ok: !!status,
      error: status ? "" : clean(data.success) || "Server không chấp nhận câu trả lời.",
      status,
      score: data.current_score,
      total: data.total_possible,
      attempts: data.attempts_used,
      feedback
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/** Tải HTML một trang bài học bằng phiên đăng nhập của tab (để quét tiến độ). */
async function fetchPageHtml(url) {
  try {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    if (/\/login|\/signin/.test(new URL(res.url).pathname)) return { ok: false, error: "Chưa đăng nhập hoặc phiên đã hết hạn" };
    return { ok: true, url: res.url, html: await res.text() };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/**
 * Lấy nội dung bài để tóm tắt: phụ đề video (edX: .video[data-metadata].transcriptTranslationUrl)
 * và văn bản của các khối HTML trên trang.
 */
async function readLessonText() {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const transcripts = [];

  for (const v of document.querySelectorAll(".video[data-metadata], [data-metadata]")) {
    let meta;
    try { meta = JSON.parse(v.getAttribute("data-metadata")); } catch { continue; }
    const base = meta?.transcriptTranslationUrl;
    if (!base) continue;
    const langs = [...new Set([meta.transcriptLanguage, ...Object.keys(meta.transcriptLanguages || {}), "vi", "en"].filter(Boolean))];
    for (const lang of langs) {
      try {
        const res = await fetch(new URL(base.replace("__lang__", lang), location.origin), { credentials: "include" });
        if (!res.ok) continue;
        const raw = await res.text();
        let text = "";
        try {
          const j = JSON.parse(raw);
          text = (j.text || []).join(" ");
        } catch {
          // Dạng .srt: bỏ số thứ tự và dòng thời gian.
          text = raw.replace(/^\d+\s*$/gm, "").replace(/^[\d:,.]+\s*-->.*$/gm, "");
        }
        text = clean(new DOMParser().parseFromString(text, "text/html").body.textContent);
        if (text) { transcripts.push(text); break; }
      } catch { /* thử ngôn ngữ khác */ }
    }
  }

  const texts = [...document.querySelectorAll(".xblock-student_view-html")]
    .map((n) => clean(n.innerText || n.textContent))
    .filter(Boolean);

  return {
    ok: true,
    url: location.href,
    title: clean(document.querySelector(".unit-title, h2.hd-2, .sequence-title, h1")?.textContent) || document.title,
    transcript: transcripts.join("\n\n"),
    text: texts.join("\n\n")
  };
}

/**
 * Tua video videoId tới giây seconds.
 * Trình phát chỉ nhận lệnh tua khi đang chạy, nên: bấm phát -> chờ chạy -> tua.
 */
async function seekVideo(videoId, seconds) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const box =
    document.getElementById(`video_${videoId}`) ||
    document.querySelector(`[id*="${videoId}"].video, [id*="${videoId}"]`) ||
    document.querySelector(".video");
  if (!box) return { ok: false, error: "Không tìm thấy video trên trang." };

  box.scrollIntoView({ behavior: "smooth", block: "center" });

  // Nếu khung câu hỏi trong video đang mở thì đóng/continue trước, tránh lỗi giao diện.
  const visible = (n) => n && n.offsetParent !== null;
  const cont = [...document.querySelectorAll(".in-video-continue, button[class*='continue']")].find(visible);
  if (cont) { cont.click(); await sleep(300); }

  // 1. Trình phát video của Open edX (lưu state trong jQuery data).
  const $ = window.jQuery;
  const holder = box.matches(".video") ? box : box.querySelector(".video") || box;
  const state = $ && ($(holder).data("video-player-state") || $(box).data("video-player-state"));
  const vp = state?.videoPlayer;
  const yp = vp?.player; // YT.Player hoặc HTML5 wrapper của edX
  if (yp?.seekTo) {
    try {
      const isPlaying = () => yp.getPlayerState?.() === 1; // 1 = PLAYING
      if (!isPlaying()) {
        vp.play ? vp.play() : yp.playVideo?.();
        for (let i = 0; i < 30 && !isPlaying(); i++) await sleep(100); // chờ tối đa 3 giây
      }
      vp.seekTo ? vp.seekTo(seconds) : yp.seekTo(seconds, true);
      return { ok: true, via: "edx" };
    } catch (e) { /* thử cách khác */ }
  }

  // 2. Video HTML5.
  const video = box.querySelector("video");
  if (video) {
    if (video.paused) await video.play().catch(() => {});
    video.currentTime = seconds;
    return { ok: true, via: "html5" };
  }

  // 3. YouTube iframe (cần enablejsapi=1).
  const yt = box.querySelector("iframe[src*='youtube']");
  if (yt) {
    const send = (func, args = []) =>
      yt.contentWindow.postMessage(JSON.stringify({ event: "command", func, args }), "*");
    send("playVideo");
    await sleep(800);
    send("seekTo", [seconds, true]);
    return { ok: true, via: "youtube" };
  }
  return { ok: false, error: "Không điều khiển được trình phát video." };
}
