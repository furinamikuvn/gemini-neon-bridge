# Security Policy & Risk Disclosure

## 1. Mô Hình Đe Dọa (Threat Model)
Dự án này nối **Gemini Web (Cloud)** với dữ liệu trên **máy cá nhân** thông qua Custom MCP (`Model Context Protocol`) và tự động hóa trình duyệt qua Chrome Extension MV3 (`0%` CDP). Vì có đường truyền từ Internet vào máy cục bộ, bạn bắt buộc phải nắm rõ các rủi ro sau trước khi triển khai:

1. **Rủi ro lộ Secret Path URL (nếu không dùng Cloudflare Access OAuth):**
   - Khi chạy nhánh 0đ không thẻ (chỉ dùng đường dẫn bí mật `/mcp-<48_hex_token>`), bất kỳ ai biết chính xác URL này đều có thể gọi các tool chỉ-đọc trong `ALLOWED_DIRS` lúc server đang bật.
   - **Biện pháp bắt buộc:** Tuyệt đối không chụp ảnh, quay video hay chia sẻ màn hình để lộ URL chứa token; không commit `.secret_key`; tắt terminal chạy MCP ngay khi ngừng sử dụng. Nếu có điều kiện, hãy ưu tiên bật **Cloudflare Access (Managed OAuth 2.1)**.

2. **Rủi ro lộ dữ liệu bí mật dạng văn bản thuần (Plaintext Secrets):**
   - `readonly_mcp.py` đã chặn `.env`, `.key`, `.pem`, `id_rsa`, `secrets.json`, `credentials.json`, tuy nhiên nếu bạn đặt API key hoặc thông tin nhạy cảm trực tiếp bên trong mã nguồn `.py`, `.rs`, `.ts`, `.md`, AI trên cloud vẫn có thể đọc được.
   - **Biện pháp bắt buộc:** Chỉ trỏ `ALLOWED_DIRS` vào các thư mục mã nguồn sạch, tuyệt đối không trỏ vào gốc ổ đĩa (`C:\`, `D:\`) hay thư mục chứa ví/tài liệu cá nhân.

3. **Nghiêm cấm mở tool Ghi/Xóa/Chạy lệnh (`write_file`, `run_command`) qua MCP Web:**
   - Một đoạn văn bản độc hại ẩn trong repo tải từ Internet (*Indirect Prompt Injection*) có thể đánh lừa mô hình gọi công cụ phá hỏng hoặc trích xuất dữ liệu máy nếu bạn mở quyền ghi file hoặc thực thi shell. Giữ server ở chế độ **Read-Only** tuyệt đối.

4. **Kiểm toán Extension MV3 trước khi Load Unpacked:**
   - Extension yêu cầu quyền `https://gemini.google.com/*` và `http://127.0.0.1/*`, chỉ kích hoạt logic tự động khi URL có hash `#neon_job=...&neon_port=...`. Toàn bộ mã nguồn trong `extension/` được giữ nguyên dạng rõ ràng, không obfuscate để người dùng tự kiểm tra trước khi nạp vào trình duyệt.

5. **Tài khoản, ToS & Giao diện Web:**
   - Công cụ sử dụng đúng giao diện web chính chủ của Gemini (Custom App + UI trình duyệt), không dùng API lậu. Tuy nhiên Google có thể thay đổi DOM selector bất kỳ lúc nào.
   - **Cảnh báo Điều khoản Dịch vụ (ToS):** Việc tự động hóa gửi request liên tục với tần suất cao hoặc lạm dụng xoay nhiều tài khoản nhằm cày/vượt hạn mức gói web có nguy cơ vi phạm ToS của Google và dẫn đến khóa tính năng hoặc đình chỉ tài khoản. Người dùng tự chịu trách nhiệm với tần suất sử dụng; khuyến nghị chỉ dùng cho các phiên review kiến trúc bình thường hoặc chuyển sang Gemini API chính thức nếu cần chạy automation dày đặc.
