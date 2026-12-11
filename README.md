# Gemini Neon Bridge & Local Read-Only MCP

Bộ công cụ mã nguồn mở giúp:
1. **Kết nối Gemini Web (`gemini.google.com`) đọc trực tiếp mã nguồn trên máy cá nhân (Chỉ-Đọc / Read-Only)** thông qua giao thức chính chủ **Custom MCP (`Model Context Protocol`)** với chi phí **0đ** (không cần thuê VPS, không cần thẻ Visa/Mastercard).
2. **Làm cầu nối "Song Não" (`/neon`):** Cho IDE Agent cục bộ (`4 Hydrogen` — context `1M`, chạy compiler/test) đối thoại phản biện chéo với `Gemini 4 Neon Cao` trên Web (tận dụng quota Pro Web, không đốt quota IDE), chạy qua **Chrome Extension MV3 `0%` CDP** để vẫn giữ nguyên quyền gọi `@LocalReadOnly`.

> **Cảnh báo bảo mật quan trọng:** Vui lòng đọc kỹ [SECURITY.md](./SECURITY.md) và Mục 4 bên dưới trước khi mở đường truyền MCP từ Internet vào máy tính cá nhân.

---

## Cấu Trúc Dự Án

```text
gemini-neon-bridge/
├── README.md
├── SECURITY.md
├── .gitignore
├── mcp-server/                  # MCP Server Python chỉ-đọc (FastMCP + Read-Only Git/Code Tools)
│   ├── readonly_mcp.py
│   ├── requirements.txt
│   └── start_mcp.bat
├── extension/                   # Chrome Extension MV3 (0% CDP, 0% giật focus, Khiên 4 Tầng)
│   ├── manifest.json
│   ├── rpc_hook.js
│   ├── background.js
│   └── content.js
├── bridge/                      # CLI điều phối đa tài khoản, Sticky Session & Handoff theo dự án
│   ├── neon-bridge.js
│   ├── package.json
│   ├── config/pool_state.example.json
│   └── modules/
└── skill/
    └── neon/SKILL.md            # File SKILL.md gắn cho Agent IDE (hỗ trợ lệnh /neon*)
```

---

## Phần 1: Cơ Chế Hoạt Động (Vì Sao Gemini Web Đọc Được File Máy?)

Gemini Web chạy trên cloud nên không tự truy cập được `127.0.0.1` hay ổ đĩa của bạn. Nó hoạt động qua tính năng chính chủ **Connected Apps / Custom MCP (`+ Tuỳ chỉnh`)**:

```text
Gemini Web (Cloud) ──HTTPS──▶ Cloudflare Tunnel ──▶ readonly_mcp.py (localhost:8091) ──▶ Thư mục dự án (Read-Only)
```

1. **Cloudflare Tunnel (`cloudflared`):** Mở một kết nối mã hóa đi ra (outbound) từ máy bạn lên Cloudflare — không cần mở port modem/router, tắt terminal là ngắt hoàn toàn.
2. **Bảo mật 2 lựa chọn:**
   - **Nhánh A (Có thẻ Visa/Mastercard/PayPal):** Bật **Cloudflare Access (Managed OAuth 2.1)** chỉ cho phép email của bạn đăng nhập.
   - **Nhánh B (0đ, không cần thẻ):** Dùng `cloudflared` CLI trỏ DNS về máy + khóa bằng **Secret Path Token ngẫu nhiên** (`/mcp-<48_hex_token>`) sinh tự động trong `readonly_mcp.py`. Ai quét tên miền gốc hay `/mcp` đều dính `404`.
3. **Bí mật kỹ thuật với Bridge (`0%` CDP):** Gemini Web sẽ vô hiệu hóa Custom MCP nếu phát hiện trình duyệt gắn kênh gỡ lỗi CDP (`Playwright`, `--remote-debugging-port`). Do đó, phần cầu nối `/neon` sử dụng **Chrome Extension MV3** chạy trực tiếp trong Chrome bình thường (`0%` CDP) để vừa gọi được `@LocalReadOnly` vừa giữ Khiên 4 Tầng chống hạ cấp ngầm.

---

## Phần 2: Hướng Dẫn Tự Dựng MCP Local Read-Only (5 Bước)

> **Điều kiện trước khi làm:** Tài khoản Google cá nhân trên `https://gemini.google.com/apps` đã hiện nút **`+ Tuỳ chỉnh`** (`Add a custom app`) trong mục *Tuỳ chỉnh $\rightarrow$ Trình kết nối*.

### Bước 1: Lấy tên miền miễn phí trỏ về Cloudflare
*(Nếu đã có sẵn tên miền trên Cloudflare, bỏ qua bước này.)*
1. Đăng ký 1 tên miền miễn phí tại nhà cung cấp tên miền bất kỳ (ví dụ **DigitalPlat Domains** xác minh bằng GitHub) và chọn một đuôi tên miền còn trống.
2. Thêm tên miền vào **Cloudflare (gói Free)** để nhận 2 địa chỉ Nameserver (`xxx.ns.cloudflare.com`).
3. Dán 2 Nameserver đó vào phần quản lý DNS bên DigitalPlat và đợi 5–15 phút tới khi Cloudflare báo **Active**.

### Bước 2: Cài & cấu hình Cloudflare Tunnel
- **Nếu dùng Nhánh A (có thẻ quốc tế / muốn OAuth 2.1):** Tạo Tunnel & Access Application trong *Cloudflare Zero Trust*, bật *Managed OAuth + DCR* và thêm 6 Redirect URI của Google:
  - `https://oauth-redirect.googleusercontent.com/r/*`
  - `https://oauth-redirect.googleusercontent.com/a/*`
  - `https://oauth-redirect-sandbox.googleusercontent.com/r/*`
  - `https://oauth-redirect-sandbox.googleusercontent.com/a/*`
  - `https://oauth-redirect-test.googleusercontent.com/r/*`
  - `https://oauth-redirect-test.googleusercontent.com/a/*`
- **Nếu dùng Nhánh B (0đ, không thẻ — dùng CLI):** Mở PowerShell chạy:
  ```powershell
  winget install --id Cloudflare.cloudflared
  cloudflared tunnel login
  cloudflared tunnel create my-mcp-tunnel
  cloudflared tunnel route dns my-mcp-tunnel mcp.your-domain.example
  ```
  Tạo file `%USERPROFILE%\.cloudflared\config.yml`:
  ```yaml
  tunnel: <TUNNEL_ID_CUA_BAN>
  credentials-file: C:\Users\<USER>\.cloudflared\<TUNNEL_ID_CUA_BAN>.json

  ingress:
    - hostname: mcp.your-domain.example
      service: http://localhost:8091
    - service: http_status:404
  ```

### Bước 3: Chỉnh thư mục dự án & chạy MCP Server Python
1. Mở `mcp-server/readonly_mcp.py`, sửa `ALLOWED_DIRS` trỏ đúng vào thư mục mã nguồn sạch của bạn (ví dụ `D:\Projects\MyApp`) và đặt biến môi trường `MCP_PUBLIC_HOST=https://mcp.your-domain.example`.
2. Cài môi trường ảo và chạy thử:
   ```powershell
   cd mcp-server
   python -m venv .venv
   .\.venv\Scripts\pip install -r requirements.txt
   .\.venv\Scripts\python.exe readonly_mcp.py
   ```
   Copy dòng URL có dạng `https://mcp.your-domain.example/mcp-...` (giữ bí mật tuyệt đối!).
3. Mở thêm 1 cửa sổ PowerShell bật Tunnel (hoặc dùng `start_mcp.bat`):
   ```powershell
   cloudflared tunnel run my-mcp-tunnel
   ```

### Bước 4: Gắn vào Gemini Web
1. Vào **gemini.google.com $\rightarrow$ Tuỳ chỉnh $\rightarrow$ Trình kết nối $\rightarrow$ `+ Tuỳ chỉnh`**.
2. Dán URL vừa copy (nếu dùng Nhánh B để trống 2 ô OAuth bên dưới) $\rightarrow$ xác nhận kết nối.
3. Trong cửa sổ chat mới, gõ `@LocalReadOnly` (hoặc cài quyền `Luôn cho phép` trong phần *Xem xét quyền*) và thử: *"@LocalReadOnly liệt kê các root và đọc thử README.md"*.

---

## Phần 3: Cài Đặt Cầu Nối `/neon` & Zero-CDP Extension (Tuỳ Chọn Cho IDE)

Nếu bạn muốn tự động hóa nối Antigravity / IDE với Gemini Web (`4 Neon Cao`):

1. **Cấu hình Pool tài khoản:**
   Copy `bridge/config/pool_state.example.json` thành `bridge/config/pool_state.json`.
   *(Tuỳ chọn cài `npm install` trong `bridge/` nếu muốn dùng thêm fallback Playwright `--transport playwright`; nếu chỉ dùng Extension Zero-CDP thì Node.js thuần chạy ngay không cần `npm install`!)*
2. **Đăng nhập Google Pro & Load Unpacked Extension (làm 1 lần cho mỗi Profile `1..3`):**
   ```powershell
   node bridge/neon-bridge.js --login 1
   node bridge/neon-bridge.js --install-extension 1
   ```
   Mở Chrome theo lệnh in ra $\rightarrow$ gõ `chrome://extensions` $\rightarrow$ bật **Developer mode** $\rightarrow$ **Load unpacked** $\rightarrow$ chọn thư mục `extension/` $\rightarrow$ đóng Chrome.
3. **Kiểm tra trạng thái Pool:**
   ```powershell
   node bridge/neon-bridge.js --status
   ```
   Thấy `[EXT]` ở cột trạng thái là sẵn sàng.
4. **Cài Skill `/neon` cho IDE:** Copy thư mục `skill/neon/` vào thư mục cấu hình skills của IDE (sửa đường dẫn trỏ tới `bridge/neon-bridge.js` nếu cần).

### Skill `/neon` làm gì và có ích gì?
- **Vai trò:** Là bộ quy tắc điều phối giúp AI Agent trong IDE (Antigravity, Cursor, Claude Code, Codex...) **tự động** gọi `bridge/neon-bridge.js` đúng thời điểm, thay vì bạn phải tự chạy lệnh hoặc copy-paste qua lại giữa IDE và trình duyệt.
- **Các lệnh hỗ trợ:**
  - `/neon <đề bài>`: Gửi bài toán sang `4 Neon Cao` (tự đọc repo qua `@LocalReadOnly`) để lập kế hoạch, rồi trả về IDE tự chia việc thi công & chạy test.
  - `/neon-plan <đề bài>`: Chỉ lập kế hoạch để bạn duyệt trước khi sửa code.
  - `/neon-tranh-bien <đề bài / lỗi>`: Kích hoạt **Đối thoại Song Não 2 chiều (`--mode dialectic`)** — IDE đọc compiler/test thật để kiểm chứng và phản biện ngược lại Gemini Web, lặp cho tới khi chốt phương án sạch nhất.
  - `/neon-tiep <nội dung>`: Nối tiếp đúng phiên chat đang dở của từng thư mục dự án (và tự nhắc Neon đọc lại file mới trên đĩa sau khi IDE vừa sửa code).
  - `/neon-status` / `/neon-login [1|2|3]`: Kiểm tra trạng thái Pool tài khoản hoặc mở Chrome đăng nhập.
- **Lợi ích thực tế:**
  - **Tiết kiệm quota IDE:** IDE dùng model nhanh/rẻ quota để viết code & chạy test; việc suy luận nặng và kiểm toán lần 2 đẩy sang quỹ quota riêng của Gemini Web Pro.
  - **Chống đồng thuận mù quáng:** Ép cả 2 bên phải đưa bằng chứng (`file:line`, `git diff`, log compiler) trước khi chốt phương án.
  - **Tối ưu sẵn cho repo lớn:** Tự áp dụng ngân sách tool-call, ưu tiên `read_code_batch` (`500 KB`), `read_file` (`350 KB`), `read_file_lines` (`2500` dòng/lần) để không bị chạm trần số bước gọi tool trên Gemini Web.

---

## Phần 4: Rủi Ro Tiềm Ẩn & Giới Hạn Thực Tế

1. **Rò rỉ Secret Path URL (Nhánh B không dùng OAuth):** URL `/mcp-<token>` chính là chìa khóa đọc dữ liệu. Không bao giờ đăng URL đó lên mạng hoặc lộ file `.secret_key`. Tắt terminal khi không dùng.
2. **Rò rỉ bí mật trong mã nguồn:** Dù server chặn `.env`, `.key`, `.pem`, AI vẫn đọc được nếu bạn hardcode API key/mật khẩu ngay trong file code thường.
3. **Không mở quyền Ghi / Shell (`run_command`):** Nếu ai đó sửa server thêm tool ghi file hoặc chạy lệnh qua internet, chỉ một prompt injection ẩn trong tài liệu tải về có thể gây hại cho máy tính. **Giữ nguyên chế độ Read-Only.**
4. **Độ ổn định DOM & Rủi ro vi phạm Điều khoản Dịch vụ (ToS) nếu lạm dụng:**
   - Extension bám DOM của `gemini.google.com` nên có thể cần cập nhật selector khi Google thay đổi giao diện.
   - **Cảnh báo ToS:** Việc dùng công cụ tự động gửi request liên tục, dồn dập hoặc lạm dụng xoay vòng nhiều tài khoản để cày/vượt giới hạn gói web có thể vi phạm Điều khoản Dịch vụ (Terms of Service) của Google, dẫn đến hạn chế tính năng hoặc khóa tài khoản. Chỉ nên dùng cho luồng review/phản biện ở nhịp độ sử dụng thông thường; nếu cần automation tần suất cao hãy sử dụng Gemini API chính thức.
5. **Không thay thế IDE Agent:** Gemini Web + MCP mạnh về đọc tổng thể, lên plan và phản biện chéo, nhưng chậm hơn IDE khi cần sửa liên hoàn nhiều file và chạy compiler/test tức thì.
