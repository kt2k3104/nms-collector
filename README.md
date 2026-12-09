# Network Monitoring System — MVP

Bản MVP được xây dựng từ `network-monitoring-system.rar` (backend TikTok do sinh viên cung cấp). Không sử dụng code training của công ty. Giữ NestJS 10, TypeORM, PostgreSQL, CommonEntity, UserRepository, cấu trúc Auth/DTO/JWT, Swagger và yarn.lock gốc; rút gọn phần Auth, thay nghiệp vụ TikTok bằng module monitoring. OID map trong collector dựa trên Cisco profile của source cũ.

## 1. Chạy local

Yêu cầu: Docker Desktop đang chạy Linux containers, Docker Compose v2; Internet để tải image và dependency. Dùng thư mục mới, không ghi đè source cũ.

1. Sao chép `.env.example` thành `.env` (PowerShell: `Copy-Item .env.example .env`; Linux/WSL: `cp .env.example .env`). Thay tất cả giá trị `replace-with-...` bằng mật khẩu và khóa ngẫu nhiên khác nhau. Dùng chuỗi ký tự hex để tránh lỗi nội suy Compose. `DB_SYNC=true` chỉ dùng với database MVP mới. Không trỏ tới database TikTok hoặc database quan trọng.
2. `docker compose up -d --build`
3. `docker compose ps`
4. `docker compose logs -f backend collector` (Ctrl+C thoát xem log, không dừng container).
5. Mở http://localhost:9000/api/v1/health và http://localhost:9000/api/docs.
6. Mở http://localhost:9000/api/v1/dashboard, đăng nhập theo `ADMIN_EMAIL` và `ADMIN_PASSWORD` trong `.env`. Tài khoản được seed lần đầu, đổi env không tự đổi mật khẩu trong DB. Giao diện cập nhật mỗi 5 giây, collector mặc định polling mỗi 15 giây (có thể lâu hơn khi timeout). Traffic bps chỉ có sau hai mẫu hợp lệ.

Để dừng: `docker compose down`. Dữ liệu lưu trong volume `nms_db`. **Không chạy `docker compose down -v` nếu cần giữ dữ liệu.**

Nếu subnet 172.30.250.0/24 trùng mạng trên máy, đổi subnet, IP hai router trong Compose và `DEVICES_JSON` (đối với compose.lab.yaml: cập nhật cấu hình DEVICES_JSON hoặc mặc định trong collector/index.js).

## 2. Các API chính

Base URL `http://localhost:9000/api/v1`.

| Method | Route | Xác thực | Mục đích |
|---|---|---|---|
| GET | /health | Không | Kiểm tra backend đã khởi động |
| POST | /auth/login | Email/password | Nhận data.access_token (1h) |
| GET | /auth/me | Bearer JWT | Thông tin tài khoản |
| POST | /metrics/ingest | x-collector-key | Collector gửi mẫu |
| GET | /devices | Bearer JWT | Danh sách, mẫu mới nhất, trạng thái và cảnh báo |
| GET | /devices/:id/metrics?limit=60 | Bearer JWT | Lịch sử tăng dần theo thời gian |

Swagger: gọi login, copy `data.access_token`, bấm Authorize và dán token (không thêm Bearer nếu Swagger tự thêm). Gọi GET /devices. Không dùng ingestion thủ công để giả lập kết quả thực nghiệm thực tế.

Dashboard HTML là giao diện kiểm chứng tối thiểu không phụ thuộc Next.js. Frontend Next.js có thể gọi cùng API (mặc định CORS http://localhost:3000). Access token chỉ lưu trong bộ nhớ của dashboard. Đăng xuất là xóa token phía trình duyệt; token còn hiệu lực tối đa 1h, không có refresh hoặc thu hồi session.

## 3. Kiến trúc và dữ liệu

- Hai container SNMP simulator ở Docker network `lab`, IP riêng .11 và .12. Không publish UDP 161 ra host/internet. Collector truy vấn ICMP và SNMPv2c read-only `public` trong lab.
- Collector chạy riêng, gửi HTTP JSON đến backend; khi triển khai qua Internet phải dùng HTTPS.
- Backend quản lý thiết bị theo ID do collector cấu hình. Thiết bị tự xuất hiện khi nhận mẫu đầu tiên; chưa có CRUD thiết bị trên Web. Backend không gửi SNMP và không cần vào mạng lab. PostgreSQL lưu `users`, `devices`, `metric_samples`. Mỗi mẫu dùng UUID để chống ghi trùng khi retry. Metric snapshot dạng JSONB; index theo device + thời gian.
- `ONLINE` = SNMP có phản hồi; `DEGRADED` = ICMP phản hồi nhưng SNMP không thu được dữ liệu; `UNREACHABLE` = ICMP không phản hồi và SNMP thất bại; `UNKNOWN` = thiếu dữ liệu đo để kết luận hoặc mẫu quá cũ. Đây là trạng thái quan sát từ Collector, không phải xác định nguyên nhân gốc.
- Ngưỡng cố định (demo): CPU >80%, RAM >85%, RTT >100 ms, packet loss >10%, admin up/oper down. Cảnh báo là các điều kiện trên từng mẫu, không có workflow incident, email, WebSocket, xác nhận cảnh báo hay tự phục hồi. Các điều kiện mẫu cũ lưu trong DB; giao diện xem điều kiện hiện tại.
- CPU/RAM simulator là số mô phỏng của agent, không phản ánh tài nguyên router Cisco thật; latency/loss đo bằng ping, counters lấy từ SNMP interface. Dữ liệu thiếu hiển thị `—`, không tự sinh giá trị giả. RTT là ICMP RTT từ Collector đến node, không đại diện QoS end-to-end doanh nghiệp. Uptime là sysUpTime của agent. Tốc độ bps tính từ chênh lệch counter; bỏ mẫu khi counter giảm hoặc agent uptime giảm; chưa xử lý đầy đủ wrap/discontinuity. CPU lấy trung bình các giá trị hợp lệ trong bảng CPU 5s, RAM cộng các pool used/free có cùng index.
- Tham khảo: https://hub.docker.com/r/nasrhassanein/snmpd-cisco ; https://www.npmjs.com/package/net-snmp ; RFC 3416, RFC 2863, RFC 792.

## 4. Thực nghiệm tối thiểu để chụp và viết báo cáo

A. Bình thường: chạy hai simulator, chụp dashboard sau khi có vài mẫu. Ghi timestamp, RTT, CPU/RAM, trạng thái interface và dữ liệu lịch sử.

B. Mất kết nối có chủ đích: ghi giờ UTC khi chạy `docker compose stop router1`. Đợi dashboard xuất hiện `UNREACHABLE` hoặc trạng thái tương ứng kết quả đo. Ghi thời gian sample và thời điểm quan sát trên Web. Chạy `docker compose start router1`, quan sát khôi phục. Lặp ít nhất 3 lần nếu có thể. Tính thời gian phát hiện = timestamp ghi nhận sự cố trong thử nghiệm trừ timestamp thao tác gây sự cố (đồng bộ đồng hồ); độ trễ nhận = received_at - observed_at, bao gồm thời gian polling, xử lý, truyền. Không ghi số liệu nếu chưa đo.

C. Mất Collector: `docker compose stop collector`, sau thời gian STALE_SECONDS kể từ mẫu cuối cùng trạng thái phải chuyển UNKNOWN thay vì kết luận thiết bị mất kết nối. `docker compose start collector` để khôi phục.

D. Cảnh báo vượt ngưỡng: quan sát các mẫu thật trả từ simulator. Nếu không xuất hiện tự nhiên, đánh giá luật cảnh báo bằng unit test và ghi rõ đây là kiểm thử phần mềm với input kiểm soát, không phải đo quá tải Cisco thật. Không sửa giá trị DB để tạo minh chứng thực nghiệm mạng.

Kiểm tra DB: `docker compose exec postgres psql -U nms -d network_monitoring_mvp` (thay user/db theo .env), sau đó `SELECT device_id,observed_at,received_at,alerts FROM metric_samples ORDER BY id DESC LIMIT 10;`.

## 5. Tách môi trường local và Cloud (sau khi local chạy)

Trên VPS có Docker, copy code và `.env` với khóa riêng, khởi chạy `docker compose up -d --build postgres backend`. Backend publish vào loopback 127.0.0.1:9000; cần HTTPS reverse proxy có chứng chỉ hợp lệ tới port này, mở 443, cấu hình CORS đúng frontend, không công khai DB/SNMP. Kiểm tra health qua tên miền. Máy local dùng cùng COLLECTOR_KEY, thêm `CLOUD_API_URL=https://<domain>/api/v1` vào `.env`. Dừng lab full compose trước, rồi `docker compose -f compose.lab.yaml up -d --build`. Mạng lab không kết nối PostgreSQL; Collector gửi dữ liệu qua HTTPS tới VPS. Kiểm tra dashboard trên VPS để chứng minh hai môi trường tách biệt. Không ghi báo cáo là đã deploy Cloud nếu mới thử local.

## 6. Kiểm tra và xử lý lỗi

- Lỗi build: xem `docker compose build backend` / `docker compose build collector`, gửi lỗi đầu tiên. Backend giữ lockfile Yarn gốc; chưa có lockfile collector. Môi trường kiểm tra của ChatGPT không có Docker và không kết nối npm registry, do đó chưa xác nhận dependency build hoặc chạy end-to-end. Đã kiểm tra cú pháp TS/JS, parse YAML và test trực tiếp logic cảnh báo thuần. Đây là mã MVP cần chạy xác nhận trên máy sinh viên.
- Backend báo DB error: kiểm tra postgres health, POSTGRES_* và DB_SYNC. Không reset volume vô điều kiện.
- API 401 ingestion: xác nhận COLLECTOR_KEY giống nhau ở hai service.
- Nếu SNMP thất bại: `docker compose exec collector ping -c 3 172.30.250.11`; kiểm tra `docker compose logs router1 collector` và image; xác nhận UDP 161, SNMP version 2c/community public. Không mở port SNMP ra Internet.
- CPU/RAM trống: kiểm tra OID được agent hỗ trợ, không thay bằng random phía backend. OID standard hệ thống có thể vẫn hoạt động.
- Chạy unit tests sau khi build: `docker compose exec backend yarn test --runInBand`.

## 7. Giới hạn của MVP

Dùng schema sync cho DB demo mới thay vì migrations; chưa có rate limiting, quản lý nhiều user, refresh tokens, token revocation, secret rotation, queue bền vững, retention, backup, TLS trong lab, dynamic profiles hoặc CRUD thiết bị trên web. Chỉ triển khai local mặc định. Trước khi mở Internet cần thiết lập HTTPS, secret mạnh, giới hạn truy cập/rate limit và cấu hình Swagger phù hợp. Không đánh đồng simulator với Cisco IOS thật, hay dữ liệu mô phỏng với doanh nghiệp thật. Các mục báo cáo chưa thực hiện nên đưa vào hạn chế/hướng phát triển.
# nms-collector
