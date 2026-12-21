const $ = (s) => document.querySelector(s);
const statusEl = $("#status");
const resultEl = $("#result");
const loadBtn = $("#load");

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

    const data = { ...result, savedAt: Date.now() };
    await chrome.storage.local.set({ [STORAGE_KEY]: data });
    render(data);
    setStatus(`Đã lấy ${result.courses.length} khóa học.`);
  } catch (e) {
    setStatus(e.message || String(e), "error");
  } finally {
    loadBtn.disabled = false;
  }
});

// Khởi động ứng dụng khi đã kích hoạt bản quyền.
function startApp() {
  // Mở popup: hiển thị lại danh sách đã lưu, không cần lấy lại
  chrome.storage.local.get(STORAGE_KEY).then(({ [STORAGE_KEY]: saved }) => {
    if (!saved?.courses) return;
    render(saved);
    setStatus(`Đã lưu ${saved.courses.length} khóa học · cập nhật ${formatTime(saved.savedAt)}. Bấm "Lấy danh sách bài học" để làm mới.`);
  });

  hydrateIcons();

  $("#dashboard").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
  });
}

// Cổng kích hoạt: chưa có license -> ẩn giao diện, hiện màn nhập mã.
licenseReady.then((st) => {
  if (st.active) {
    startApp();
    document.body.appendChild(
      el("div", { className: "lic-foot", textContent: "Bản quyền: " + licenseFormatRemaining(st.licenseExp) })
    );
    return;
  }
  document.body.classList.add("gated");
  document.querySelector("header").style.display = "none";
  statusEl.style.display = "none";
  resultEl.style.display = "none";
  const q = document.getElementById("quiz");
  if (q) q.style.display = "none";
  licenseRenderGate($("#gate"), st, () => location.reload());
});
