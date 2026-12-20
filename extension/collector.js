/**
 * Hàm này được inject vào tab đang mở (chrome.scripting.executeScript),
 * nên phải tự chứa toàn bộ logic, không dùng biến bên ngoài.
 *
 * - Tìm các khóa học có trên trang (dashboard "Khóa học của tôi" hoặc trang một khóa).
 * - Tải trang mục lục /courses/<id>/course/ bằng phiên đăng nhập hiện tại.
 * - Phân tích HTML thành: Chương -> Mục (sequential).
 */
async function collectCourses() {
  const origin = location.origin;
  const COURSE_RE = /\/courses\/(course-v1:[^/?#]+)/;

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  // 1. Thu thập course id từ URL hiện tại và từ các link trên trang.
  const ids = new Map(); // id -> tên hiển thị trên dashboard (nếu có)
  const addId = (raw, name) => {
    let id;
    try { id = decodeURIComponent(raw); } catch { id = raw; }
    if (!ids.has(id) || (!ids.get(id) && name)) ids.set(id, name || "");
  };

  const here = location.pathname.match(COURSE_RE);
  if (here) addId(here[1], "");

  document.querySelectorAll("a[href*='/courses/course-v1:']").forEach((a) => {
    const m = a.getAttribute("href").match(COURSE_RE);
    if (!m) return;
    // Tên khóa trên thẻ dashboard: tìm tiêu đề gần nhất trong thẻ chứa link.
    const card = a.closest("article, li, .course, .course-item, .card, [class*='course']");
    const title = card?.querySelector("h2, h3, h4, .course-title, [class*='title']");
    addId(m[1], clean(title?.textContent));
  });

  if (!ids.size) {
    return { ok: false, error: "Không tìm thấy khóa học nào trên trang này." };
  }

  // 2. Phân tích trang mục lục.
  const parseOutline = (doc) => {
    const chapters = [];
    doc.querySelectorAll("#course-outline-block-tree > li.section, li.outline-item.section").forEach((sec) => {
      const btn = sec.querySelector(":scope > .section-name, :scope > button");
      const chapter = {
        id: btn?.id || "",
        title: clean(sec.querySelector(".section-title")?.textContent),
        scored: sec.classList.contains("scored"),
        items: []
      };
      sec.querySelectorAll("li.subsection").forEach((sub) => {
        const a = sub.querySelector("a.subsection-text, a");
        const title = clean(sub.querySelector(".subsection-title")?.textContent);
        const q = title.match(/\((\d+)\s*câu hỏi\)/i);
        const subtitle = sub.querySelector(".subtitle-name")?.getAttribute("data-string") || "";
        // Hạn nộp: edX ghi vào data-datetime của .localized-datetime (để trống nếu không có hạn).
        const due = [...sub.querySelectorAll(".localized-datetime[data-datetime]")]
          .map((n) => n.getAttribute("data-datetime"))
          .find((v) => v && v !== "None") || "";
        chapter.items.push({
          id: a?.id || "",
          title,
          questions: q ? Number(q[1]) : null,
          note: clean(subtitle),
          url: a ? new URL(a.getAttribute("href"), origin).href : "",
          graded: sub.classList.contains("graded"),
          current: sub.classList.contains("current"),
          completed:
            sub.classList.contains("complete") ||
            sub.classList.contains("completed") ||
            !!sub.querySelector(".complete-checkmark, .fa-check, .fa-check-circle"),
          startTime: sub.getAttribute("data-start-time") || "",
          due
        });
      });
      chapters.push(chapter);
    });
    return chapters;
  };

  const isOutlinePage = (id) =>
    location.pathname.replace(/\/+$/, "") === `/courses/${id}/course` &&
    document.querySelector("#course-outline-block-tree");

  // 3. Lấy mục lục từng khóa.
  const courses = [];
  for (const [id, dashName] of ids) {
    const url = `${origin}/courses/${id}/course/`;
    try {
      let doc;
      if (isOutlinePage(id)) {
        doc = document;
      } else {
        const res = await fetch(url, { credentials: "include" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (/\/login|\/signin/.test(new URL(res.url).pathname)) {
          throw new Error("Chưa đăng nhập hoặc phiên đã hết hạn");
        }
        doc = new DOMParser().parseFromString(await res.text(), "text/html");
      }
      const chapters = parseOutline(doc);
      courses.push({
        id,
        url,
        name: clean(doc.querySelector(".page-title")?.textContent) || dashName || id,
        chapters,
        error: chapters.length ? "" : "Không đọc được mục lục (có thể chưa ghi danh)."
      });
    } catch (e) {
      courses.push({ id, url, name: dashName || id, chapters: [], error: String(e.message || e) });
    }
  }

  return { ok: true, fetchedAt: new Date().toISOString(), origin, courses };
}
