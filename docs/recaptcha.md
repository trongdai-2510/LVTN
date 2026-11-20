# Google reCAPTCHA v3 — Song Thành

Triển khai và kiểm tra ngày 20/11/2026. Mã nguồn thực tế: Next.js 16.4.3 / React 19, NestJS 11, PostgreSQL + Knex. Không thêm dependency hoặc migration.

## Phạm vi và kết quả khảo sát

| Điểm nhận dữ liệu | Action | Cơ chế |
| --- | --- | --- |
| `POST /public/contact-requests` | `contact_submit` | ContactForm tại `/lien-he`, gồm ngữ cảnh dịch vụ |
| `POST /public/quote-requests` | `quotation_submit` | HomeQuoteRequestForm và QuoteRequestForm trong modal sản phẩm |
| `POST /auth/login` | `admin_login` | LoginForm tại `/admin/login` |

Ba endpoint đã có giới hạn 5 lần/phút/IP qua global ThrottlerGuard; giữ nguyên. Giữ ValidationPipe whitelist/transform, guards phân quyền, JWT, refresh rotation, CSP, Helmet, CORS, HTTP timeouts và cấu hình trusted proxy. Express đã giới hạn JSON ở 100 KiB. Bổ sung giới hạn 5.000 ký tự cho nội dung liên hệ, 2.048 cho source_page, cùng chống bản ghi trùng trong 60 giây.

Không có luồng quên mật khẩu công khai hay gửi email SMTP trong mã nguồn hiện tại. Đặt lại mật khẩu chỉ qua endpoint quản trị có đăng nhập/phân quyền; không gắn CAPTCHA vào thao tác đó. Danh sách liên hệ/báo giá và dashboard đọc dữ liệu hiện có. Request bị reCAPTCHA từ chối không đến service nghiệp vụ nên không tạo khách hàng, liên hệ, báo giá, phiên đăng nhập hay tác dụng phụ tiếp theo. Audit interceptor hiện có đã che các trường token/secret và không ghi request công khai chưa đăng nhập.

Không tải CAPTCHA khi chỉ xem trang chủ/sản phẩm/tin tức/tìm kiếm. Trên trang có form, script chỉ tải sau tương tác với form. Không tạo token khi tải trang, focus hoặc nhập liệu.

## Loại khóa và tài liệu nguồn

Cặp khóa do người dùng cung cấp đã được xác minh thật thành công bằng **Classic v3**: `api.js?render=SITE_KEY` ở trình duyệt và `POST https://www.google.com/recaptcha/api/siteverify` từ máy chủ. Không sử dụng `enterprise.js`, Google Cloud assessment, project ID, API key hay service account trong luồng này. Không thể thay thông tin xác thực Cloud assessment vào `RECAPTCHA_SECRET_KEY`.

- [Google: reCAPTCHA v3](https://developers.google.com/recaptcha/docs/v3): execute khi thực hiện action, xác minh action/score ở backend.
- [Google: server verification](https://developers.google.com/recaptcha/docs/verify): token một lần, hạn hai phút, API Classic và mã lỗi.
- [Google: asynchronous loading](https://developers.google.com/recaptcha/docs/loading): đợi API ready trước execute. Project tải sau tương tác form để giữ yêu cầu không tải trên trang xem nội dung.
- [Google: FAQ](https://developers.google.com/recaptcha/docs/faq): CSP, nhận diện reCAPTCHA, liên kết quyền riêng tư/điều khoản và cảnh báo quota.
- [Google: hostname validation](https://developers.google.com/recaptcha/docs/domain_validation): cấu hình domain cho site key.
- [Next.js: Turbopack root](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopack): cho phép hai app đọc helper trong `shared/`.

Mỗi form hiển thị nhận diện reCAPTCHA và liên kết chính sách/điều khoản Google. Badge được ẩn bằng CSS theo điều kiện hiển thị nhận diện trong luồng người dùng của Google.

## Cấu hình môi trường

Khóa thật đã được ghi vào các file local bị Git bỏ qua: `api/.env`, `frontend/.env.local`, `admin/.env.local`. Không chép secret sang frontend, admin, tài liệu hay file example.

| Biến | Nơi đặt | Giá trị/ý nghĩa |
| --- | --- | --- |
| `RECAPTCHA_ENABLED` | API | `true`; chỉ development/test được đặt `false` |
| `RECAPTCHA_SECRET_KEY` | API | Secret từ Google; không có tiền tố NEXT_PUBLIC |
| `RECAPTCHA_ALLOWED_HOSTNAMES` | API | Danh sách hostname chính xác, phân cách dấu phẩy |
| `RECAPTCHA_MIN_SCORE` | API | Mặc định `0.5` cho liên hệ/báo giá; phạm vi 0–1 |
| `RECAPTCHA_ADMIN_MIN_SCORE` | API | Mặc định `0.5` cho đăng nhập; điều chỉnh riêng |
| `RECAPTCHA_TIMEOUT_MS` | API | Mặc định `5000`; số nguyên 100–30000 |
| `NEXT_PUBLIC_RECAPTCHA_ENABLED` | Cả hai Next app | `true`, phải đồng bộ với API |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | Cả hai Next app | Site key công khai từ Google |
| `API_BASE_URL` | Frontend | URL API dùng SSR và rewrite; local `http://localhost:4000` |

API xác thực cấu hình ngay khi khởi động. Production mặc định bật và không cho tắt xác minh; thiếu secret/hostname hoặc score/timeout sai làm khởi động thất bại với tên biến rõ ràng. Next cũng báo lỗi nếu bật mà thiếu site key. Biến NEXT_PUBLIC được nhúng lúc build: phải restart dev server hoặc build lại cả hai app sau khi thay đổi.

### Localhost

Local hiện bật xác minh thật, ngưỡng 0.5, hostname `localhost,127.0.0.1`, timeout 5 giây. Google đã chấp nhận token từ **localhost** cho cả ba action. Chưa xác minh thật origin `127.0.0.1`.

### Staging và production

1. Đăng ký khóa loại reCAPTCHA v3 tại [Google reCAPTCHA Admin](https://www.google.com/recaptcha/admin); khuyến nghị tách khóa dev và production.
2. Thêm domain frontend và admin trong cấu hình Google. Nhập hostname, không thêm protocol/port/path. Giữ domain validation của Google bật.
3. Đặt `NODE_ENV=production` cho cả staging và production; dùng các biến trên. Ví dụ nếu triển khai ở domain của root `.env.example`, API có thể đặt `RECAPTCHA_ALLOWED_HOSTNAMES=songthanhelectric.com.vn,www.songthanhelectric.com.vn`. Thêm đúng hostname admin/staging đang sử dụng; không dùng wildcard. Cần xác nhận domain triển khai thực tế trước khi áp dụng ví dụ.
4. Đặt site key đúng ở cả hai Next app, secret chỉ ở API; build/deploy đồng bộ để tránh frontend thiếu token trong khi API đã bắt buộc.
5. Cấu hình trusted proxy theo hạ tầng thực tế. Proxy phải thay header forwarding do client tự gửi và API chỉ tin IP/CIDR proxy được cấu hình. Nếu API chỉ thấy một IP của Next/proxy, giới hạn hiện có sẽ được dùng chung cho nhiều khách; không nới trust proxy bằng cách tin mọi IP.
6. Theo dõi score/action ở console Google và log từ chối để điều chỉnh ngưỡng. Không coi timeout/quota/upstream error là yêu cầu hợp lệ.

Trong development/test được kiểm soát, muốn tắt phải đặt `RECAPTCHA_ENABLED=false` ở API và `NEXT_PUBLIC_RECAPTCHA_ENABLED=false` ở cả hai client rồi restart/build lại. Không có token đặc biệt hay khóa giả dùng để vượt guard. Các test tự động inject cấu hình và mock fetch trong process test; không mở endpoint bypass.

## Luồng xử lý và lỗi

Helper `shared/recaptcha.ts` giữ một promise tải script cho mỗi trình duyệt/app, dùng `grecaptcha.ready`, có timeout tải/execute 15 giây, cho phép tải lại sau lỗi. Mỗi submit gọi execute mới. Các submit lock được giữ ở form; bổ sung lock đồng bộ cho Admin. Chỉ reset form/xóa giỏ báo giá sau khi API thành công. Lỗi hiển thị tiếng Việt qua trạng thái lỗi hiện có, bổ sung aria-busy và lỗi đăng nhập có role alert.

RecaptchaGuard chạy sau rate limiting và trước service nghiệp vụ. Service gửi token trực tiếp đến Google, kiểm tra success, error codes, action, exact hostname, score hữu hạn trong khoảng hợp lệ và challenge_ts tối đa 120 giây, dung sai tương lai 30 giây. Không sử dụng action/score/hostname do client tự khai. Google từ chối token đã dùng; không lưu token hay secret trong log. Request Google có timeout và không theo redirect.

| Mã | HTTP | Xử lý |
| --- | --- | --- |
| `RECAPTCHA_REJECTED` | 403 | Token thiếu/sai/hết hạn/tái sử dụng, action/hostname/score không đạt; cho gửi lại với token mới |
| `RECAPTCHA_UNAVAILABLE` | 503 | Lỗi mạng, timeout, HTTP lỗi hoặc JSON upstream không hợp lệ; từ chối an toàn, thử lại sau |
| `PUBLIC_REQUEST_DUPLICATE` | 409 | Nội dung giống bản ghi còn hoạt động trong 60 giây; thông báo đã tiếp nhận |
| `TOO_MANY_REQUESTS` | 429 | Giới hạn hiện hữu 5 lần/phút/IP |
| `PAYLOAD_TOO_LARGE` | 413 | Vượt giới hạn JSON có sẵn; không ghi dữ liệu |

Điểm đăng nhập thấp chỉ từ chối lần thử, không sửa trạng thái tài khoản hoặc tạo refresh session. Lần gửi lại có token mới và vẫn chịu giới hạn hiện tại. Không bổ sung khóa tài khoản/IP vĩnh viễn.

Chống trùng dùng PostgreSQL advisory transaction lock theo hash của nội dung đã chuẩn hóa, kiểm tra bản ghi trong 60 giây rồi mới tạo khách hàng/bản ghi nghiệp vụ. Báo giá so sánh thêm sản phẩm/biến thể/số lượng/trạng thái số lượng/ghi chú; thay đổi nội dung hoặc số lượng vẫn được tiếp nhận. Cơ chế khóa nằm trong transaction hiện tại, dùng được giữa nhiều API process dùng chung database, không đổi schema. Đây là cửa sổ chống gửi lặp ngắn, không phải idempotency vô hạn.

## Kiểm thử đã thực hiện

| Loại | Kết quả | Mức độ thực tế |
| --- | --- | --- |
| API unit | 218 bài đạt, gồm 5 nhóm test reCAPTCHA và các trường hợp con | Mock Google, không gọi Google trong unit test |
| Frontend suite | 47 bài đạt | Gồm regression hiển thị route/trang công khai |
| Admin unit | 26 bài đạt | Bộ kiểm thử hiện có |
| Integration mới | 5 bài đạt | HTTP Nest thật; Google mock. PostgreSQL thật cho public writes và JWT/refresh/logout, toàn bộ dữ liệu thử rollback |
| Playwright | 7 bài đạt trên Chrome | Production build thật; script Google và POST nghiệp vụ được mock/intercept; mobile 390px, desktop 1440px |
| Google thật | Cả 3 action được chấp nhận; cả 3 token dùng lại bị từ chối | Trình duyệt Chrome → Google thật → RecaptchaService thật; không submit nghiệp vụ vào production |
| Typecheck | Cả API, frontend và admin đạt | `tsc --noEmit` |
| Build | Cả ba app đạt | API Nest, frontend webpack, admin Turbopack |
| Secret scan | Không thấy secret thật trong frontend/admin static bundle và standalone output | Đọc secret local vào bộ nhớ để đối chiếu; không in giá trị |
| PowerShell / standalone / Git | Script QA parse thành công; chạy helper chép assets; HTML, JS, CSS và CSP của hai standalone server đạt; diff whitespace sạch | Không chạy suite QA tạo/xóa dữ liệu diện rộng |
| Lint | Chưa chạy | Repository không có script lint hoặc cấu hình ESLint; không tự thêm bộ công cụ chỉ cho thay đổi này |

Playwright kiểm tra: giữ nội dung sau xác minh lỗi, retry token mới, không mint token khi focus, một script cho nhiều form, khóa submit liên tiếp, liên hệ mobile/desktop, báo giá trang chủ, modal sản phẩm, lỗi tải script và phục hồi, lỗi Google, đăng nhập thất bại/thành công, bàn phím Enter, session/returnTo và không có pageerror. Đã xem ảnh mobile của liên hệ và đăng nhập.

Integration kiểm tra: truy cập API trực tiếp thiếu/sai token; replay; sai action/hostname/score; Google offline; rate limit; validation; payload quá lớn/malformed JSON; không gọi service nghiệp vụ khi bị chặn. PostgreSQL kiểm tra bản ghi trùng và bản ghi có nội dung/số lượng khác; login đúng/sai mật khẩu; low score không khóa tài khoản/không tạo session; JWT /me; refresh rotation/replay; logout/revocation. Dữ liệu QA được rollback, không tạo chức năng quên mật khẩu mới.

### Lệnh chạy lại

Chạy từ thư mục `api`:

```powershell
node --require ts-node/register --test --test-concurrency=2 tests/unit/*.test.ts
node --require ts-node/register --test --test-concurrency=1 tests/integration/recaptcha.test.ts tests/integration/publicSubmission.test.ts tests/integration/recaptchaAuth.test.ts
npm.cmd run typecheck
npm.cmd run build
```

Chạy `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run build` từ `frontend`; chạy `node --test tests/unit/*.test.mjs`, `npm.cmd run typecheck`, `npm.cmd run build` từ `admin`.

Sau build và với PostgreSQL local đang chạy, từ `admin`:

```powershell
node node_modules/@playwright/test/cli.js test --config tests/recaptcha.config.ts
```

Config này chỉ chọn bài reCAPTCHA, không chạy global teardown có xóa dữ liệu của suite E2E mặc định. Không đặt mock vào runtime ứng dụng. Các port local là 3000/3001/4000.

Với cả ba app local đang chạy, từ root:

```powershell
node scripts/qa/recaptcha-live.mjs
```

Lệnh live chỉ sinh/xác minh token trên các URL localhost cố định, không ghi token ra file và không gửi form nghiệp vụ. Google có thể đánh giá tự động hóa thấp; không hạ ngưỡng hoặc báo pass nếu live test bị từ chối. Bài test thực tế ngày triển khai đã đạt ngưỡng cấu hình 0.5.

Log kiểm tra ở `tmp/recaptcha-*.log`; ảnh ở `tmp/recaptcha-browser/`. Đây là artifact local bị Git bỏ qua.

### Lỗi phát hiện và khắc phục

- Turbopack không đọc được helper ngoài thư mục admin: cấu hình root cho hai app theo tài liệu Next.js. Standalone output vì vậy giữ thêm thư mục app (`.next/standalone/admin/server.js`, tương tự frontend). Script production QA đã hỗ trợ cả output cũ và mới, gồm chép static/public assets đúng nơi.
- Payload vượt 100 KiB đã bị Express chặn nhưng ApiErrorFilter cũ chuyển thành HTTP 500: trả đúng 413. Malformed JSON trả 400 và không phản chiếu nội dung/token trong lỗi. Có integration regression test.
- Admin chỉ có loading state, thiếu lock đồng bộ: thêm ref lock để chặn submit liên tiếp trong thời gian tạo token.
- CSP cũ thiếu script Google: bổ sung đúng hai script origin/path Google hướng dẫn; token thật đã chạy thành công.
- Lỗi type/fixture trong test mới được sửa trước khi chạy lại thành công; không sửa nghiệp vụ để chiều test.
- Một lần chạy lại unit suite gặp `ENOSPC` do ổ C hết chỗ trong test workbook 20 MB có sẵn. Chuyển TEMP/TMP của process kiểm thử sang `D:\SongThanhRuntime\recaptcha-tests-20261120` ngoài workspace để giữ nguyên điều kiện kiểm tra đường dẫn import. Thư mục tạm bên trong workspace nằm trong development allowlist và không phù hợp với bài test “outside roots”. Không xóa dữ liệu cá nhân hoặc sửa logic import để chiều môi trường test.

### Giới hạn và phát hiện còn lại

- Chưa triển khai hoặc xác minh live trên domain staging/production; cần đúng domain ở Google Console và allowlist API. Chưa thử trình duyệt Firefox/Safari, thiết bị iOS/Android thật, hoặc token hết hạn thật sau hai phút; expiry đã được mock trong unit test.
- Live Google test và HTTP/DB rollback test được tách biệt. Không tuyên bố đã tạo liên hệ/báo giá production hay đăng nhập tài khoản quản trị thật qua browser trong live test. Thành công nghiệp vụ kiểm tra bằng HTTP/DB rollback và UI mock như bảng trên.
- Rate limiting hiện tại lưu theo process như trước. Nhiều replica cần rate-limit storage dùng chung ở hạ tầng nếu cần cùng một quota trên toàn cụm; chống trùng nghiệp vụ đã dùng database lock.
- Build hiển thị cảnh báo bảo mật Next.js có sẵn. `npm audit --omit=dev --json` tại admin xác nhận một dependency mức moderate (Next.js, nhiều advisory), không có high/critical trong kết quả đó. Không nâng cấp framework/dependency trong phạm vi tích hợp này. Chi tiết [advisory Next.js](https://github.com/advisories/GHSA-mfr8-8qww-v76h), audit local `tmp/recaptcha-admin-audit.json`. Không đồng nhất kiểm tra dependency này với một audit bảo mật toàn hệ thống.

## File được thêm/chỉnh sửa

| Nhóm | File |
| --- | --- |
| Backend xác minh | `api/src/common/recaptcha/recaptcha.config.ts`, `recaptcha.service.ts`, `recaptcha.guard.ts`, `recaptcha.module.ts`; `api/src/config/env.ts` |
| Backend tích hợp | `api/src/modules/public/public.controller.ts`, `public.module.ts`, `public.dto.ts`, `public.repository.ts`, `publicSubmission.ts`; `api/src/modules/auth/auth.controller.ts`, `auth.module.ts`; `api/src/common/errors/error.filter.ts` |
| Client dùng chung | `shared/recaptcha.ts` |
| Website | `frontend/src/features/contact-request/ContactForm.tsx`; `frontend/src/features/quote-request/HomeQuoteRequestForm.tsx`, `QuoteRequestForm.tsx`; `frontend/src/lib/api/public-contact-requests.ts`, `public-quote-requests.ts`, `public-fetcher.ts`; `frontend/src/components/ui/RecaptchaNotice.tsx`; `frontend/src/styles/globals.css`; `frontend/next.config.ts` |
| Admin | `admin/src/features/auth/LoginForm.tsx`, `auth.store.ts`; `admin/src/components/ui/RecaptchaNotice.tsx`; `admin/src/styles/globals.css`; `admin/next.config.ts` |
| Cấu hình mẫu | `.env.example`, `api/.env.example`, `frontend/.env.example`, `admin/.env.example` |
| Test | `api/tests/unit/recaptcha.test.ts`; `api/tests/integration/recaptcha.test.ts`, `publicSubmission.test.ts`, `recaptchaAuth.test.ts`; `admin/tests/recaptcha.config.ts`, `admin/tests/e2e/recaptcha.spec.ts`; `scripts/qa/recaptcha-live.mjs` |
| Tài liệu/QA runtime | `README.md`, `docs/recaptcha.md`, `scripts/qa/run-current-suite.ps1` |
| Chỉ local, Git bỏ qua | `api/.env`, `frontend/.env.local`, `admin/.env.local` |
