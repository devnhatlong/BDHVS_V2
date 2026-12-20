/**
 * Các hàm inject vào trang bài học (world: "MAIN" để đọc được biến của trang).
 * Mỗi hàm phải tự chứa toàn bộ logic, không dùng biến bên ngoài.
 */

/**
 * Đọc InVideoQuizXBlockV2.config: { videoId: { "giây": "problemId", ... } }
 * và lấy nội dung câu hỏi từ phần tử có id problem_<problemId>.
 */
function readVideoQuizzes() {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const config = window.InVideoQuizXBlockV2?.config;
  if (!config) return { ok: false, error: "Trang này không có câu hỏi trong video." };

  const findProblem = (pid) =>
    document.getElementById(`problem_${pid}`) ||
    document.querySelector(`[data-problem-id$="${pid}"], [data-usage-id$="${pid}"], [id*="${pid}"]`);

  const videos = [];
  for (const [videoId, map] of Object.entries(config)) {
    const questions = Object.entries(map || {})
      .map(([sec, pid]) => {
        const el = findProblem(pid);
        const root = el?.querySelector(".problem") || el;
        const title = clean(el?.querySelector(".problem-header")?.textContent);
        const question = clean(
          root?.querySelector("legend, .problem-group-label, .question-description, p")?.textContent
        );
        // Đáp án: lấy từ input radio/checkbox để biết name (input_<pid>_2_1) và value (choice_N).
        const inputs = [...(root?.querySelectorAll("input[type=radio], input[type=checkbox]") || [])];
        const options = inputs.map((inp) => ({
          name: inp.name,
          value: inp.value,
          multi: inp.type === "checkbox",
          checked: inp.checked,
          text: clean((inp.closest("label") || document.querySelector(`label[for="${inp.id}"]`))?.textContent)
        }));

        // URL nộp bài: data-url của khối problem, nếu không có thì tự dựng từ course id.
        let handler = el?.closest("[data-url]")?.dataset.url || el?.querySelector("[data-url]")?.dataset.url || "";
        if (!handler) {
          const course = location.pathname.match(/\/courses\/course-v1:([^/]+)/)?.[1];
          if (course) {
            const key = decodeURIComponent(course);
            handler = `/courses/course-v1:${key}/xblock/block-v1:${key}+type@problem+block@${pid}/handler/xmodule_handler`;
          }
        }
        const submitUrl = handler ? new URL(handler.replace(/\/+$/, "") + "/problem_check", location.origin).href : "";

        const feedback = clean(el?.querySelector(".submission-feedback")?.textContent);
        return { seconds: Number(sec), problemId: pid, title, question, options, submitUrl, feedback, found: !!el };
      })
      .sort((a, b) => a.seconds - b.seconds);
    videos.push({ videoId, questions });
  }
  return { ok: true, videos };
}

/**
 * Nộp đáp án: POST form-urlencoded tới .../xmodule_handler/problem_check
 * pairs: [[name, value], ...]  vd [["input_<pid>_2_1", "choice_1"]]
 * Server trả: { success: "correct"|"incorrect"|<thông báo lỗi>, contents, current_score, total_possible, attempts_used }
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

    // Đọc dòng "đã dùng x/y lượt" từ HTML server trả về (không ghi đè lên trang để khỏi hỏng JS của trang).
    let feedback = "";
    if (data.contents) {
      const doc = new DOMParser().parseFromString(data.contents, "text/html");
      feedback = clean(doc.querySelector(".submission-feedback")?.textContent);
    }

    const known = data.success === "correct" || data.success === "incorrect";
    return {
      ok: known,
      error: known ? "" : clean(data.success) || "Server không chấp nhận câu trả lời.",
      correct: data.success === "correct",
      score: data.current_score,
      total: data.total_possible,
      attempts: data.attempts_used,
      feedback
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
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
