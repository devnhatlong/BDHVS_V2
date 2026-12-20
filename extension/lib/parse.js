/**
 * Phân tích HTML trang bài học (tải về khi quét tiến độ) trong trang của extension.
 * Mỗi câu hỏi: div#problem_<pid>.problems-wrapper[data-attempts-used][data-content="<html câu hỏi>"]
 * Khi trang chưa chạy JS, nội dung câu hỏi nằm trong data-content.
 */
function parseUnitHtml(html) {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const parseHtml = (s) => new DOMParser().parseFromString(s, "text/html");
  const textOf = (node) => {
    if (!node) return "";
    const c = node.cloneNode(true);
    c.querySelectorAll(".sr, script, style").forEach((n) => n.remove());
    return clean(c.textContent);
  };

  const doc = parseHtml(html);
  let wrappers = [...doc.querySelectorAll(".problems-wrapper[id^='problem_']")];

  // Một số bản LMS nhúng các unit dưới dạng HTML đã escape trong .seq_contents.
  if (!wrappers.length) {
    for (const sc of doc.querySelectorAll(".seq_contents")) {
      wrappers.push(...parseHtml(sc.textContent).querySelectorAll(".problems-wrapper[id^='problem_']"));
    }
  }

  const seen = new Set();
  const questions = [];
  for (const w of wrappers) {
    const pid = w.id.slice("problem_".length);
    if (seen.has(pid)) continue;
    seen.add(pid);

    const body = w.querySelector(".problem") ? w : w.dataset.content ? parseHtml(w.dataset.content) : w;
    const root = body.querySelector(".problem") || body;
    const options = [...root.querySelectorAll("input[type=radio], input[type=checkbox]")].map((inp) => ({
      name: inp.name,
      value: inp.value,
      multi: inp.type === "checkbox",
      checked: inp.checked || inp.hasAttribute("checked"),
      text: textOf(inp.closest("label") || root.querySelector(`label[for="${inp.id}"]`))
    }));
    const statusEl = root.querySelector(".indicator-container .status, span.status");
    const status = ["correct", "incorrect", "partially-correct", "submitted", "unanswered"]
      .find((s) => statusEl?.classList.contains(s)) || "";

    questions.push({
      problemId: pid,
      question: textOf(root.querySelector(".wrapper-problem-response > p, legend, .problem-group-label, p")),
      options,
      status,
      attempts: Number(w.dataset.attemptsUsed || 0)
    });
  }

  const title = clean(
    doc.querySelector(".unit-title, h2.hd-2, .sequence-title")?.textContent || doc.title
  );
  return { title, questions };
}
