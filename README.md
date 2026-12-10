# Network Monitoring Collector v0.2.0

Collector độc lập cho hệ thống Network Monitoring: Node.js 22, ICMP, SNMPv2c, HTTP(S). Bản này được xây lại theo module/profile từ Collector MVP, giữ API contract của Backend gốc. Không yêu cầu đổi schema hay deploy Backend mới.

## 1. Thay thế bản cũ (WSL Ubuntu)

Giải nén ZIP ra thư mục tạm. Trong repository Collector hiện có, commit các thay đổi hợp lệ trước (không commit `.env*` hay thông tin SNMP thật), rồi tạo branch thử nghiệm `git switch -c feat/collector-profiles`. Dừng riêng Collector cũ bằng `docker compose stop collector`. Giữ nguyên `.git`, `.env`, `.env.local`, `.env.production` và các Docker volumes. Copy nội dung thư mục giải nén vào repo hiện có (bao gồm file ẩn `.gitignore`, `.dockerignore`, `.env.example`), kiểm tra diff. Có thể xóa file `index.js` cũ ở root vì entrypoint mới là `src/index.js`. Không chạy đồng thời hai Collector gửi cùng ID về một Backend. Nếu trước đó đã tùy chỉnh subnet/IP, giữ cấu hình tương ứng và chỉnh `config/devices.json` cho lab. `DEVICES_JSON` nếu còn được đặt sẽ ưu tiên hơn file JSON; bỏ biến này nếu muốn dùng cấu hình mới. Không dùng `docker compose down -v`.

## 2. Chạy hai Cisco Simulator như trước

Backend local phải đang chạy và có network `nms-cloud`, service alias `backend` (đã thiết lập ở MVP). Kiểm tra `docker network inspect nms-cloud`. Nếu chạy với cloud mà network chưa có, tạo `docker network create nms-cloud` một lần. Hai simulator và Collector chung lab subnet 172.30.250.0/24. Không mở UDP 161 ra Internet.

Ví dụ `.env.local` (giữ key thực tế của Backend local):

```dotenv
CLOUD_API_URL=http://backend:9000/api/v1
COLLECTOR_KEY=replace-with-your-local-key
POLL_SECONDS=15
POLL_CONCURRENCY=2
DEVICES_FILE=config/devices.json
```

```bash
# Trong repo Collector hiện có; dùng .env nếu chưa tách môi trường.
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local up -d router1 router2
docker compose --env-file .env.local up -d --build --no-deps collector
docker compose --env-file .env.local ps -a
docker compose --env-file .env.local logs --tail=40 collector
```

Mở http://localhost:9000/api/v1/dashboard. ID router-01/router-02 giữ nguyên; Backend upsert cùng ID. Đợi ít nhất hai mẫu hợp lệ mới đánh giá tốc độ interface. Log `uploaded` chỉ được ghi sau HTTP 2xx và response `{ "success": true }`.

Muốn chạy Cloud, dùng `.env.production` với `CLOUD_API_URL=https://network-monitoring-system.duckdns.org/api/v1` và key Cloud; thực hiện `docker compose --env-file .env.production up -d --no-deps --force-recreate collector`. Không cần build lại nếu không sửa code. Dashboard Cloud: https://network-monitoring-system.duckdns.org/api/v1/dashboard. Một Collector chỉ gửi về một môi trường ở mỗi thời điểm. `.env*` chỉ chứa secret cục bộ; không commit, không gửi qua chat. Nếu biến được export trong shell, nó có thể ghi đè `--env-file`; unset biến xung đột trước khi chạy.

## 3. Thử thêm Linux Net-SNMP Agent (tùy chọn)

`compose.linux.yaml` là overlay, giữ hai Cisco simulator và tạo thêm Debian container chạy `snmpd`, địa chỉ 172.30.250.13. Không phải router Cisco và không phải số liệu thiết bị vật lý. CPU/RAM mà agent nhìn thấy có thể là của kernel/host, không nhất thiết là tài nguyên cgroup của container. File `config/devices.linux-lab.json` có 3 thiết bị. Community `public` chỉ dùng ở lab cô lập.

```bash
# DEVICES_JSON phải không được đặt (hoặc rỗng) để overlay có hiệu lực.
docker compose --env-file .env.local -f compose.yaml -f compose.linux.yaml up -d --build linux1 collector
docker compose --env-file .env.local -f compose.yaml -f compose.linux.yaml logs --tail=40 linux1 collector
```

Mong đợi log `linux-01 profile=linux` và một thiết bị mới trên Dashboard. Nếu CPU/RAM thiếu, kiểm tra agent/MIB; không coi dữ liệu thiếu là 0. Các lệnh sau dừng lab Linux và chuyển Collector về cấu hình hai router:

```bash
docker compose --env-file .env.local -f compose.yaml -f compose.linux.yaml stop linux1
docker compose --env-file .env.local up -d --no-deps --force-recreate collector
```

Backend MVP không có xóa thiết bị; Linux-01 cũ vẫn xuất hiện và trở thành UNKNOWN khi stale. Không xóa DB để dọn giao diện.

## 4. Thiết bị ngoài Docker lab (GNS3/EVE-NG/Containerlab/thiết bị được phép giám sát)

Điều kiện: có đường định tuyến từ máy chạy Collector tới IP quản trị, cho phép ICMP và UDP SNMP (thường 161), cấu hình SNMP agent read-only. Không có khả năng tự động mở bridge/VPN hay bật SNMP trên thiết bị. Chỉ truy vấn thiết bị được phép. SNMPv2c không mã hóa community và payload; dùng trong lab hoặc mạng quản trị tin cậy, không truy vấn qua Internet. Hạ tầng doanh nghiệp cần SNMPv3 authPriv, ACL và quản lý secret phù hợp; chưa có trong bản này.

Copy `config/devices.multi.example.json` thành `config/devices.local.json` (đã ignore) và chỉnh IP/ID/name/source/profile. Dùng `community_env: "LAB_SNMP_COMMUNITY"` cùng biến môi trường tương ứng, hoặc `community` trong file local không commit. Ví dụ:

```json
[{"id":"switch-01","name":"Switch lab","host":"192.168.100.12","source":"virtual","profile":"generic-snmp","port":161,"community_env":"LAB_SNMP_COMMUNITY"}]
```

`source`: simulator, virtual, real. `profile`: auto, generic-snmp, cisco-ios, linux. ID duy nhất trên một Backend, không tái sử dụng ID cho thiết bị khác. Host IPv4 hoặc hostname. Profile auto sử dụng sysObjectID, có fallback nhận diện Cisco IOS từ mô tả, không biết thì generic. Các thiết bị khác hãng có thể cung cấp các metric chuẩn, nhưng chưa có bộ MIB riêng xác thực cho MikroTik/Juniper/Arista.

Cách dễ nhất trên Linux/WSL khi host đã có route phù hợp: chạy trực tiếp (không cần Docker Collector):

```bash
sudo apt-get install -y iputils-ping
npm install
# .env.external riêng (đã ignore): CLOUD_API_URL=http://localhost:9000/api/v1 hoặc HTTPS Cloud;
# COLLECTOR_KEY, DEVICES_FILE=config/devices.local.json, LAB_SNMP_COMMUNITY, POLL_SECONDS=15
node --env-file=.env.external src/index.js
```

Hoặc dùng Compose riêng với `network_mode: host` (Linux, với WSL tùy engine/topology; phải xác nhận host network thực tế). Dùng tên project riêng để tránh xóa container lab vô tình. Dừng Collector lab trước nếu cùng device ID.

```bash
docker compose -p nms-external --env-file .env.external -f compose.external.yaml up -d --build
docker compose -p nms-external --env-file .env.external -f compose.external.yaml logs --tail=40 collector
```

Trong host mode, local API URL là `http://localhost:9000/api/v1` nếu cùng Docker host, không phải `backend:9000`. Nếu cần thêm biến community khác, khai báo vào `environment` Compose hoặc dùng file local. HTTP từ host khác bị chặn mặc định; `ALLOW_INSECURE_HTTP=true` chỉ dùng mạng thử nghiệm tin cậy.

## 5. Profiles và module

- `src/collectors/`: ICMP, SNMP client, SNMP orchestration và chuẩn hóa interfaces.
- `src/profiles/`: generic dùng SNMPv2-MIB + IF-MIB; Cisco thêm CPU/MEMORY POOL MIB; Linux thêm HOST-RESOURCES-MIB; registry chọn profile. Thêm profile bằng file export `{id,tables,metrics}` rồi đăng ký registry. Các field mới ngoài IngestDto không được gửi nếu chưa nâng Backend.
- `src/services/`: cấu hình, polling giới hạn đồng thời, upload HTTP có retry cho lỗi tạm thời (cùng UUID để Backend deduplicate).
- `src/utils/`: xử lý giá trị SNMP, Counter64 BigInt, tốc độ dùng delta và monotonic clock. Lấy mẫu đầu, reset/wrap, discontinuity hoặc khoảng cách quá lớn: bỏ qua tốc độ; không đoán. Nếu thiết bị reset mà counter đã vượt giá trị cũ và không báo discontinuity/uptime, không thể phát hiện chắc chắn. Tốc độ là xấp xỉ theo thời điểm lấy mẫu tổng hợp, không đo liên tục.

## 6. API contract và giới hạn

POST `${CLOUD_API_URL}/metrics/ingest`, header `x-collector-key`, JSON theo `backend/src/modules/monitoring/ingest.dto.ts` của MVP. Bắt buộc `device_id`, UUID v4 `sample_id`, `name`, `host`, `source`, `observed_at`, `snmp_ok`. Các metric không có dữ liệu được bỏ qua; tối đa 128 interfaces. Không gửi profile, sysObjectID, community hoặc trường mới vì Backend cấm thuộc tính ngoài DTO. `sysUpTime` là thời gian hoạt động SNMP subsystem, không nhất thiết uptime hệ điều hành. ICMP mất 100% khác với lỗi thực thi ping (unknown). SNMP status dựa trên ít nhất một system OID hợp lệ, không đảm bảo mọi table đọc được. Các bảng SNMP giới hạn 1024 hàng, deadline 8s mỗi walk; bảng lỗi bỏ qua. Poll interval là mục tiêu, thiết bị lỗi hoặc số lượng lớn làm vòng lấy mẫu dài hơn. Backend stale mặc định 75s; cần điều chỉnh nếu chu kỳ thực tế dài. Không có persistent queue; có thể mất mẫu khi Cloud lỗi kéo dài. Không có API lấy cấu hình động, heartbeat riêng, per-collector credential hay SNMPv3; Backend hiện yêu cầu snmp_ok và cảnh báo khi false nên chưa hỗ trợ ICMP-only đúng nghĩa. Tính năng này cần nâng cấp Backend đồng thời. Không tự nhận đã tương thích với mọi model thiết bị.

## 7. Kiểm thử và kết quả tại thời điểm đóng gói

```bash
npm test
```

14 test chạy bằng Node.js 22, không cần net-snmp cài sẵn: profile selection, Cisco/Linux math, counter, ping parsing, config validation, SNMP mock, giới hạn concurrency, HTTP server local mô phỏng backend, retry. Đã kiểm tra syntax toàn bộ JS và parse YAML. Chưa chạy Docker build, SNMP thật hoặc NestJS hiện tại vì môi trường tạo ZIP không có Docker và npm registry trả EAI_AGAIN. Phiên bản net-snmp giữ 3.17.0 như MVP; chưa có package-lock vì không tải được registry. Sau khi thử thành công trên WSL, tạo lockfile bằng `npm install --package-lock-only` và commit lockfile để build sau dùng npm ci. Đây không phải release production đã kiểm chứng.

Kịch bản kiểm thử trên WSL: (1) hai router đều gửi mẫu, (2) stop router1 và kiểm tra cảnh báo, (3) start lại, (4) thêm Linux và kiểm tra profile/metric, (5) đổi môi trường collector sang Cloud, (6) theo dõi dữ liệu lịch sử tăng. Khi log HTTP 401: key sai, HTTP 400: kiểm tra DTO và đồng hồ, SNMP false: kiểm tra IP/port/community/ACL, ICMP unknown: kiểm tra quyền ping/DNS. Không tắt kiểm tra TLS.

## Tài liệu kỹ thuật
- net-snmp API: https://www.npmjs.com/package/net-snmp
- SNMPv2-MIB: https://www.rfc-editor.org/rfc/rfc3418
- IF-MIB: https://www.rfc-editor.org/rfc/rfc2863
- HOST-RESOURCES-MIB: https://www.rfc-editor.org/rfc/rfc2790
