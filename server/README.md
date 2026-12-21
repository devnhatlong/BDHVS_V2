# BDHVS V2 — License server

Server cấp & kiểm tra mã kích hoạt, chạy trên **Cloudflare Workers** (miễn phí).
Token được **ký bằng ECDSA P-256**: extension chỉ giữ public key để xác minh,
nên không ai dựng server giả trả "hợp lệ" được.

> ⚠️ Giới hạn cần biết: extension chạy trong trình duyệt nên người có kỹ năng vẫn
> có thể sửa code để bỏ qua kiểm tra. License + obfuscate chặn ~95% (người dùng
> thường), không phải DRM tuyệt đối. Đừng kỳ vọng chống được mọi reverse-engineer.

---

## 1. Chuẩn bị (một lần)

**Tạo tài khoản Cloudflare** (miễn phí): vào https://dash.cloudflare.com/sign-up,
đăng ký bằng email, xác nhận email. Không cần thẻ, không cần mua domain.

Cài **Node.js** (https://nodejs.org) nếu chưa có.

```bash
cd server
npx wrangler login     # mở trình duyệt, bấm Allow để liên kết máy với tài khoản Cloudflare
```

> `wrangler` là công cụ deploy của Cloudflare. **Luôn gõ kèm `npx` phía trước** (`npx wrangler ...`)
> — npx tự tải, khỏi cài riêng. Nếu lần đầu npx hỏi tải gói, gõ `y` rồi Enter.
> (Muốn gõ gọn `wrangler ...` thì cài một lần: `npm install -g wrangler`.)

## 2. Tạo KV lưu key

```bash
npx wrangler kv namespace create LICENSES
```

Lệnh in ra một dòng `id = "..."`. Mở `wrangler.toml`, thay `CHANGE_ME_KV_ID`
bằng id đó.

## 3. Tạo cặp khóa ký

```bash
node gen-keys.mjs
```

- Mục **PUBLIC**: copy đoạn JSON `{kty, crv, x, y}` dán vào
  `extension/lib/license.js` → biến `LICENSE_PUBKEY_JWK`.
- Mục **PRIVATE**: để nguyên đó cho bước sau (đừng commit, đừng chia sẻ).

## 4. Nạp secrets cho Worker

```bash
npx wrangler secret put SIGN_KEY
# -> dán NGUYÊN dòng JSON PRIVATE ở bước 3

npx wrangler secret put ADMIN_TOKEN
# -> tự nghĩ 1 mật khẩu mạnh (dùng để tạo/thu hồi key)
```

## 5. Deploy

```bash
npx wrangler deploy
```

Xong sẽ có URL dạng `https://bdhvs-license.<account>.workers.dev`.
Mở `extension/lib/license.js`, sửa `LICENSE_API` thành URL này (không có `/` cuối).

## 6. Build lại extension

```bash
cd ..
npm run pack        # obfuscate + đóng gói, đã có public key + URL
```

---

## Tạo key bằng giao diện (khuyên dùng) — `key_tool.py`

Giao diện Tkinter giống bộ license_tool cũ, nhưng tạo/thu hồi key qua máy chủ.
Chỉ cần Python (có sẵn Tkinter), không thư viện ngoài:

```bash
python server/key_tool.py
```

- Lần đầu: nhập **URL Worker** + **Admin token** → bấm **Lưu & kiểm tra kết nối**
  (lưu vào `~/.bdhvs_key_tool.json`, lần sau tự nhớ).
- **Tạo key**: nhập ghi chú (tên khách), chọn số thiết bị + hạn dùng → **Tạo License Key**
  (key tự copy vào clipboard, gửi cho khách).
- **Quản lý key**: xem danh sách, **Thu hồi**, **+30 ngày**.

> Không gửi `key_tool.py` (và Admin token) cho khách. Đây là tool của người bán.

Đóng gói thành .exe (chạy không cần cài Python) — chạy ở thư mục gốc dự án:

```bat
python -m PyInstaller --noconfirm --onefile --windowed --name "License BDHVS V2" ^
  --icon "assets/logo.ico" --add-data "assets;assets" ^
  --paths server --distpath server/dist --workpath server/build --specpath server ^
  server/key_tool.py
```

Kết quả: `server/dist/License BDHVS V2.exe` (đã nhúng logo owl + icon). Chỉ cần cài
PyInstaller một lần: `python -m pip install pyinstaller`.

> `--icon` và `--add-data` tính theo `--specpath` (thư mục `server/`), nên dùng `assets/...`
> chứ không phải `server/assets/...`. Logo nằm ở `server/assets/` (tạo từ `extension/icons/owl128.png`).

## Quản lý key bằng dòng lệnh — `admin.mjs`

Nếu thích CLI, đặt biến môi trường rồi dùng `admin.mjs`:

**PowerShell:**
```powershell
$env:WORKER_URL="https://bdhvs-license.xxx.workers.dev"
$env:ADMIN_TOKEN="mật-khẩu-admin-của-bạn"

node server/admin.mjs create --days 30 --devices 2 --note "Nguyen Van A"
node server/admin.mjs list
node server/admin.mjs revoke ABCD-EFGH-IJKL-MNPQ
node server/admin.mjs extend ABCD-EFGH-IJKL-MNPQ --days 30
```

- `create --days N --devices M` → tạo key hết hạn sau N ngày, tối đa M thiết bị
  (`--days 0` = vĩnh viễn, `--devices 0` = không giới hạn thiết bị).
- `list` → xem mọi key, số thiết bị đã dùng, còn hạn hay không.
- `revoke` → khóa ngay một key (lần kiểm tra tiếp theo của user sẽ bị chặn,
  chậm nhất sau ~24h do token cache).
- `extend` → gia hạn thêm ngày.

Gửi dòng key cho người dùng → họ dán vào ô "Kích hoạt" khi mở extension.

---

## Gói miễn phí Cloudflare đủ không?

Dư sức cho hàng nghìn người dùng: Workers free 100.000 request/ngày, KV free
100.000 lượt đọc/ngày. Mỗi lần mở extension chỉ kiểm tra lại tối đa 1 lần/24h.
