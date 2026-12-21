# === key_tool.py ===
# Tool cho NGƯỜI BÁN (admin): tạo & quản lý License Key cho BDHVS V2.
# Khác tool offline cũ: key được tạo/kiểm tra trên SERVER Cloudflare (xác thực online),
# nên có thể thu hồi, giới hạn thiết bị và xem số máy đã dùng.
#
# Chỉ cần Python + Tkinter (không thư viện ngoài). KHÔNG gửi tool này cho khách.
#
# Chạy:  python server/key_tool.py

import calendar
import json
import os
import threading
import tkinter as tk
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta

import ui_kit as ui

PERMANENT = "2099-12-31"
CONFIG_PATH = os.path.join(os.path.expanduser("~"), ".bdhvs_key_tool.json")

DEVICE_OPTIONS = {
    "1 thiết bị": 1,
    "2 thiết bị": 2,
    "3 thiết bị": 3,
    "5 thiết bị": 5,
    "Không giới hạn": 0,
}


# ------------------------------------------------------------ cấu hình
def load_config():
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_config(cfg):
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f)
    except Exception:
        pass


# ------------------------------------------------------------ gọi API server
def api_call(base, token, method, path, body=None):
    """Gọi endpoint /admin của Worker. Trả (ok, data|lỗi)."""
    if not base or not token:
        return False, "Chưa cấu hình máy chủ (URL + Admin token)."
    url = base.rstrip("/") + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url, data=data, method=method,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
            # UA kiểu trình duyệt: tránh Cloudflare chặn client thư viện (403).
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) BDHVS-KeyTool/1.0",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return True, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body_text = ""
        try:
            body_text = e.read().decode("utf-8", "replace")
        except Exception:
            pass
        err = None
        try:
            err = json.loads(body_text).get("error")
        except Exception:
            pass
        if e.code == 401:
            return False, "Admin token sai — kiểm tra lại (phải trùng ADMIN_TOKEN đã nạp vào Worker)."
        return False, err or f"Lỗi HTTP {e.code}: {body_text[:150]}"
    except urllib.error.URLError as e:
        return False, f"Không kết nối được máy chủ: {e.reason}"
    except Exception as e:
        return False, f"Lỗi: {e}"


def run_async(root, fn, on_done):
    """Chạy fn() ở thread phụ, trả kết quả về UI qua root.after."""
    def worker():
        result = fn()
        root.after(0, lambda: on_done(result))
    threading.Thread(target=worker, daemon=True).start()


def add_months(d, months):
    m = d.month - 1 + months
    y = d.year + m // 12
    m = m % 12 + 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def fmt_dt(ms):
    if not ms:
        return "vĩnh viễn"
    return datetime.fromtimestamp(ms / 1000).strftime("%d/%m/%Y")


# ------------------------------------------------------------ cửa sổ quản lý key
def open_manage_window(root, cfg):
    win = tk.Toplevel(root)
    win.configure(bg=ui.BG)
    ui.setup_window(win, "Quản lý License Key", 760, 620, resizable=True)
    ui.HeaderBar(win, "Danh sách License Key", "Thu hồi hoặc gia hạn key đã cấp", icon="key").pack(fill=tk.X)

    body = tk.Frame(win, bg=ui.BG, padx=ui.S(20), pady=ui.S(14))
    body.pack(fill=tk.BOTH, expand=True)

    bar = tk.Frame(body, bg=ui.BG)
    bar.pack(fill=tk.X, pady=(0, ui.S(10)))
    status = ui.StatusBanner(body)

    # vùng cuộn
    canvas = tk.Canvas(body, bg=ui.BG, highlightthickness=0)
    scroll = tk.Scrollbar(body, orient="vertical", command=canvas.yview)
    rows_frame = tk.Frame(canvas, bg=ui.BG)
    rows_frame.bind("<Configure>", lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
    canvas.create_window((0, 0), window=rows_frame, anchor="nw", width=ui.S(700))
    canvas.configure(yscrollcommand=scroll.set)

    def render(keys):
        for w in rows_frame.winfo_children():
            w.destroy()
        if not keys:
            tk.Label(rows_frame, text="(chưa có key nào)", bg=ui.BG, fg=ui.INK_FAINT,
                     font=(ui.FONT, 10)).pack(pady=ui.S(20))
            return
        for k in keys:
            card = tk.Frame(rows_frame, bg=ui.SURFACE_SOFT, padx=ui.S(12), pady=ui.S(10))
            card.pack(fill=tk.X, pady=ui.S(5))
            top = tk.Frame(card, bg=ui.SURFACE_SOFT)
            top.pack(fill=tk.X)
            dot = "⛔ " if k.get("revoked") else "✅ "
            tk.Label(top, text=dot + k["key"], bg=ui.SURFACE_SOFT, fg=ui.INK,
                     font=(ui.FONT_MONO, 11, "bold")).pack(side=tk.LEFT)
            meta = (f"hết hạn {fmt_dt(k.get('expiresAt'))}  ·  thiết bị "
                    f"{k.get('devices', 0)}/{k.get('deviceLimit') or '∞'}"
                    + (f"  ·  {k['note']}" if k.get("note") else ""))
            tk.Label(card, text=meta, bg=ui.SURFACE_SOFT, fg=ui.INK_SOFT,
                     font=(ui.FONT, 9), anchor="w").pack(fill=tk.X, pady=(ui.S(3), ui.S(6)))
            btns = tk.Frame(card, bg=ui.SURFACE_SOFT)
            btns.pack(fill=tk.X)

            def do_revoke(key=k["key"]):
                ok, data = api_call(cfg.get("url"), cfg.get("token"), "POST", "/admin/revoke", {"key": key})
                status.show(f"Đã thu hồi {key}." if ok else str(data), "success" if ok else "error", 4000)
                refresh()

            def do_extend(key=k["key"]):
                ok, data = api_call(cfg.get("url"), cfg.get("token"), "POST", "/admin/extend",
                                    {"key": key, "days": 30})
                status.show(f"Gia hạn +30 ngày: {key}." if ok else str(data),
                            "success" if ok else "error", 4000)
                refresh()

            if not k.get("revoked"):
                ui.RoundedButton(btns, "Thu hồi", command=do_revoke, variant="secondary",
                                 height=30, font_size=9, bold=False).pack(side=tk.LEFT)
            ui.RoundedButton(btns, "+30 ngày", command=do_extend, variant="chip",
                             height=30, font_size=9, bold=False).pack(side=tk.LEFT, padx=(ui.S(6), 0))

    def refresh():
        status.show("Đang tải danh sách…", "info")
        def done(res):
            ok, data = res
            if ok:
                status.hide()
                render(data.get("keys", []))
            else:
                status.show(str(data), "error")
        run_async(win, lambda: api_call(cfg.get("url"), cfg.get("token"), "GET", "/admin/list"), done)

    ui.RoundedButton(bar, "Làm mới", command=refresh, variant="secondary",
                     height=34, font_size=10).pack(side=tk.LEFT)
    status.pack(fill=tk.X, pady=(0, ui.S(8)))
    canvas.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
    scroll.pack(side=tk.RIGHT, fill=tk.Y)
    refresh()


# ------------------------------------------------------------ cửa sổ chính
def main():
    ui.enable_dpi_awareness()
    root = tk.Tk()
    ui.init_scale(root)
    ui.setup_window(root, "License BDHVS V2", 640, 860, resizable=True)
    cfg = load_config()

    ui.HeaderBar(root, "License BDHVS V2", "Tạo mã kích hoạt — xác thực qua máy chủ Cloudflare",
                 icon="key").pack(fill=tk.X)

    body = tk.Frame(root, bg=ui.BG, padx=ui.S(28), pady=ui.S(18))
    body.pack(fill=tk.BOTH, expand=True)

    # ---------- Cấu hình máy chủ ----------
    tk.Label(body, text="MÁY CHỦ", bg=ui.BG, fg=ui.INK_FAINT,
             font=(ui.FONT, 8, "bold")).pack(anchor="w")
    url_field = ui.OutlinedField(body, "URL Worker", mono=True,
                                 helper="Ví dụ: https://bdhvs-license.xxx.workers.dev")
    url_field.pack(fill=tk.X, pady=(ui.S(4), ui.S(10)))
    url_field.set(cfg.get("url", ""))
    token_field = ui.OutlinedField(body, "Admin token", mono=True,
                                   helper="Đúng giá trị đã nạp vào Worker (ADMIN_TOKEN)")
    token_field.pack(fill=tk.X)
    token_field.set(cfg.get("token", ""))
    token_field.input.configure(show="\u25cf")  # ẩn token mặc định

    server_status = ui.StatusBanner(body)

    def save_and_test():
        cfg["url"] = url_field.get()
        cfg["token"] = token_field.get()
        save_config(cfg)
        server_status.show("Đang kiểm tra kết nối…", "info")
        def done(res):
            ok, data = res
            if ok:
                n = len(data.get("keys", []))
                server_status.show(f"Kết nối OK. Đang có {n} key.", "success", 4000)
            else:
                server_status.show(str(data), "error")
        run_async(root, lambda: api_call(cfg["url"], cfg["token"], "GET", "/admin/list"), done)

    def toggle_token():
        masked = token_field.input.cget("show") != ""
        token_field.input.configure(show="" if masked else "\u25cf")
        eye_btn.set_text("Ẩn token" if masked else "Hiện token")

    cfg_actions = tk.Frame(body, bg=ui.BG)
    cfg_actions.pack(fill=tk.X, pady=(ui.S(10), ui.S(4)))
    ui.RoundedButton(cfg_actions, "Lưu & kiểm tra kết nối", command=save_and_test,
                     variant="secondary", height=36, font_size=10).pack(side=tk.LEFT)
    eye_btn = ui.RoundedButton(cfg_actions, "Hiện token", command=toggle_token,
                               variant="ghost", height=36, font_size=10, bold=False)
    eye_btn.pack(side=tk.LEFT, padx=(ui.S(8), 0))
    ui.RoundedButton(cfg_actions, "Quản lý key", command=lambda: open_manage_window(root, cfg),
                     variant="ghost", height=36, font_size=10, bold=False).pack(side=tk.LEFT, padx=(ui.S(8), 0))
    server_status.pack(fill=tk.X, pady=(ui.S(6), ui.S(16)))

    tk.Frame(body, bg=ui.BORDER, height=1).pack(fill=tk.X, pady=(0, ui.S(16)))

    # ---------- Tạo key ----------
    tk.Label(body, text="TẠO KEY MỚI", bg=ui.BG, fg=ui.INK_FAINT,
             font=(ui.FONT, 8, "bold")).pack(anchor="w")

    note_field = ui.OutlinedField(body, "Ghi chú (tên khách hàng)", helper="Giúp bạn nhớ key này cấp cho ai")
    note_field.pack(fill=tk.X, pady=(ui.S(4), ui.S(14)))

    device_field = ui.OutlinedSelect(body, "Số thiết bị cho phép", list(DEVICE_OPTIONS),
                                     helper="1 key dùng tối đa bao nhiêu máy")
    device_field.pack(fill=tk.X, pady=(0, ui.S(14)))
    device_field.select("2 thiết bị")

    expiry_field = ui.OutlinedField(body, "Ngày hết hạn (YYYY-MM-DD)", helper="")
    expiry_field.pack(fill=tk.X)
    expiry_field.set(add_months(date.today(), 1).isoformat())

    chips_frame = tk.Frame(body, bg=ui.BG)
    chips_frame.pack(fill=tk.X, pady=(ui.S(8), 0))
    tk.Label(chips_frame, text="Chọn nhanh:", bg=ui.BG, fg=ui.INK_SOFT,
             font=(ui.FONT, 9)).pack(side=tk.LEFT, anchor=tk.N, pady=(ui.S(6), 0), padx=(0, ui.S(8)))
    chip_rows = tk.Frame(chips_frame, bg=ui.BG)
    chip_rows.pack(side=tk.LEFT, fill=tk.X)
    preset_rows = [
        [("7 ngày", lambda: date.today() + timedelta(days=7)),
         ("30 ngày", lambda: date.today() + timedelta(days=30)),
         ("3 tháng", lambda: add_months(date.today(), 3))],
        [("6 tháng", lambda: add_months(date.today(), 6)),
         ("1 năm", lambda: add_months(date.today(), 12)),
         ("Vĩnh viễn", lambda: datetime.strptime(PERMANENT, "%Y-%m-%d").date())],
    ]
    presets = [p for row in preset_rows for p in row]
    chips = []

    def describe_expiry():
        value = expiry_field.get() or PERMANENT
        for (label, fn), chip in zip(presets, chips):
            chip.set_variant("chip-active" if fn().isoformat() == value else "chip")
        try:
            d = datetime.strptime(value, "%Y-%m-%d").date()
        except ValueError:
            expiry_field.set_helper("Ngày không hợp lệ — đúng định dạng: 2027-12-31", error=True)
            return None
        if value == PERMANENT:
            expiry_field.set_helper("Bản quyền vĩnh viễn")
        elif d < date.today():
            expiry_field.set_helper("Ngày này đã qua — key sẽ hết hạn ngay", error=True)
        else:
            expiry_field.set_helper(f"Dùng được {(d - date.today()).days} ngày, đến {d.strftime('%d/%m/%Y')}")
        return value

    def pick(fn):
        expiry_field.set(fn().isoformat())
        describe_expiry()

    for i, row in enumerate(preset_rows):
        row_frame = tk.Frame(chip_rows, bg=ui.BG)
        row_frame.pack(fill=tk.X, pady=(ui.S(6) if i else 0, 0))
        for label, fn in row:
            chip = ui.RoundedButton(row_frame, label, command=lambda f=fn: pick(f), variant="chip",
                                    height=30, font_size=9, bold=False)
            chip.pack(side=tk.LEFT, padx=(0, ui.S(6)))
            chips.append(chip)
    expiry_field.input.bind("<KeyRelease>", lambda e: describe_expiry())
    describe_expiry()

    create_btn = ui.RoundedButton(body, "Tạo License Key", height=46, font_size=11)
    create_btn.pack(fill=tk.X, pady=(ui.S(18), ui.S(16)))

    output_field = ui.OutlinedField(body, "License Key", mono=True, readonly=True, font_size=12,
                                    justify="center")
    output_field.pack(fill=tk.X)

    actions = tk.Frame(body, bg=ui.BG)
    actions.pack(fill=tk.X, pady=(ui.S(12), ui.S(10)))
    status = ui.StatusBanner(body)

    def generate():
        value = describe_expiry()
        if not value:
            expiry_field.focus()
            return
        if value == PERMANENT:
            expires_at = 0
        else:
            d = datetime.strptime(value, "%Y-%m-%d")
            # cuối ngày để key còn hiệu lực hết ngày hết hạn
            expires_at = int(datetime(d.year, d.month, d.day, 23, 59, 59).timestamp() * 1000)
        body_req = {
            "expiresAt": expires_at,
            "deviceLimit": DEVICE_OPTIONS[device_field.value()],
            "note": note_field.get(),
        }
        create_btn.set_enabled(False)
        create_btn.set_text("Đang tạo…")
        status.show("Đang gọi máy chủ…", "info")

        def done(res):
            create_btn.set_enabled(True)
            create_btn.set_text("Tạo License Key")
            ok, data = res
            if not ok:
                status.show(str(data), "error")
                return
            key = data.get("key", "")
            output_field.set(key)
            ui.copy_to_clipboard(root, key)
            label = "vĩnh viễn" if value == PERMANENT else f"đến {datetime.strptime(value, '%Y-%m-%d').strftime('%d/%m/%Y')}"
            status.show(f"Đã tạo key ({label}) và copy vào clipboard. Gửi key cho khách.", "success")

        run_async(root, lambda: api_call(cfg.get("url"), cfg.get("token"), "POST", "/admin/create", body_req), done)

    create_btn._command = generate

    def copy_key():
        key = output_field.get()
        if not key:
            status.show('Chưa có key. Bấm "Tạo License Key" trước.', "info", 3000)
            return
        ui.copy_to_clipboard(root, key)
        copy_btn.set_text("Đã copy  ✓")
        root.after(2000, lambda: copy_btn.set_text("Copy key"))

    copy_btn = ui.RoundedButton(actions, "Copy key", command=copy_key, variant="secondary",
                                height=38, font_size=10)
    copy_btn.pack(side=tk.LEFT)
    status.pack(fill=tk.X)

    if not cfg.get("url") or not cfg.get("token"):
        server_status.show("Lần đầu dùng: nhập URL Worker + Admin token rồi bấm \"Lưu & kiểm tra\".", "info")
        url_field.focus()
    else:
        note_field.focus()
    root.mainloop()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as e:
        try:
            from tkinter import messagebox
            messagebox.showerror("Lỗi", f"Lỗi: {e}")
        except Exception:
            print(f"Lỗi: {e}")
