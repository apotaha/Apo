# Madar (مدار) — Cloudflare Workers Edge Edition

هذا الدليل يوضح بنية نسخة **Cloudflare Workers + D1 + R2 + Durable Objects** المستقلة لمشروع **Madar (مدار)**، مع الإبقاء الكامل على خادم Node.js المرجعي (`server.ts`) وقواعد SQLite المحلية بدون أي حذف أو تعديل مدمّر.

---

## 1. البنية المعمارية للملفات داخل `/cloudflare/`

- `wrangler.jsonc` — إعدادات Worker، وربط `DB` (D1)، و`MADAR_R2` (R2)، و`MADAR_DEVICE_HUB` (Durable Object مع `new_sqlite_classes`)، و`ASSETS` (Workers Static Assets لمجلد `../dist`)، وبيئتي `development` و`production`.
- `tsconfig.json` — إعدادات TypeScript المعزولة بـ `@cloudflare/workers-types` و`strict: true`.
- `migrations/0001_initial_madar_schema.sql` — ترحيل الجداول الكاملة من `pairing.sqlite` و`control_sync.sqlite` و`key_vault.sqlite` بالإضافة إلى `r2_artifacts` و`background_pending_alerts` و`incoming_whatsapp_messages` و`secretary_call_logs` و`android_device_telemetry`.
- `src/index.ts` — موجّه `Hono` الرئيسي لجميع مسارات `/api/*`، وقناتي WebSocket (`/api/android/ws` و`/api/live`)، وقائمة CORS الصريحة (بدون wildcard `*`).
- `src/cryptoWeb.ts` — التشفير وفك التشفير بـ Web Crypto API (`AES-256-GCM`, `HMAC-SHA256`, `PBKDF2-SHA256`) متوافق مع Workers Isolate بدون `node:crypto`.
- `src/stores/d1PairingStore.ts` — الاقتران الفردي الذري وتدوير Refresh Token وكشف إعادة الاستخدام عبر D1.
- `src/stores/d1ControlSyncStore.ts` — سجلات التحكم، تقارير أمان الجهاز، المحادثة، الحالة الحية، والأوامر الممنوعة بالتكرار (`idempotency_key`).
- `src/stores/d1KeyVaultStore.ts` — خزنة المفاتيح المشفرة في D1 مع قمع مفاتيح `.env` المحذوفة (`suppressed_env_keys`) ومصادقة Admin بـ PBKDF2.
- `src/services/workerProviderPool.ts` — تدوير غير محدود لمفاتيح `Gemini` و`Groq` و`ElevenLabs` عبر `fetch` مع قناع الأسرار وعدم إعادة محاولة TTS عند انقطاع Stream بعد HTTP 200 أو انتهاء المهلة بعد الإرسال.
- `src/services/r2StorageService.ts` — تخزين خاص افتراضياً على R2 مع روابط موقّعة بـ HMAC-SHA256 (`/api/artifacts/live/:slug?token=...` و`/api/r2/object/*?token=...`).
- `src/durable/MadarDeviceHub.ts` — Durable Object بالـ Hibernation WebSocket API (`acceptWebSocket`, `webSocketMessage`, `webSocketClose`) لإدارة اتصالات `/api/android/ws`، حظر Kill Switch، منع التكرار، الإلغاء الفوري للجلسات (`close(4401)`)، مع الحفاظ التام على بوابة موافقة المستخدم على الهاتف.
- `src/services/whatsappAndVoice.ts` — إرسال واستقبال واتساب عبر Meta/UltraMsg/CallMeBot/Gateway، ونطق الصوت السحابي، وبناء صفحات الفيديو التفاعلية.

---

## 2. الموارد والـ Bindings المطلوبة على Cloudflare

| Binding | النوع | الاسم الافتراضي (Production) | الغرض |
|---|---|---|---|
| `DB` | D1 Database | `madar-d1-prod` | تخزين الجلسات، السجلات، خزنة المفاتيح المشفرة، فهرس R2، والتنبيهات |
| `MADAR_R2` | R2 Bucket | `madar-r2-artifacts-prod` | حفظ ملفات الفيديو والتطبيقات والملفات الخاصة |
| `MADAR_DEVICE_HUB` | Durable Object | `MadarDeviceHub` | إدارة اتصالات WebSocket للأجهزة المقترنة وإرسال الأوامر عن بُعد |
| `ASSETS` | Workers Static Assets | `../dist` | تقديم واجهة React المبنية بجانب مسارات `/api/*` (أو استضافة مستقلة على Pages) |

---

## 3. قائمة الأسرار (Cloudflare Secrets — لا تُوضع أبداً في الكود أو `wrangler.jsonc` أو APK)

اضبطها عبر `wrangler secret put <NAME> --config cloudflare/wrangler.jsonc --env production`:

- **إلزامي للتشفير والمصادقة:**
  - `MADAR_KEYS_MASTER_KEY` — مفتاح سري بطول 32+ حرف لتشفير مفاتيح الذكاء الاصطناعي بـ `AES-256-GCM`.
  - `MADAR_PAIRING_PEPPER` — سر 32+ حرف لتوقيع رموز الاقتران والجلسات بـ `HMAC-SHA256`.
  - `MADAR_R2_SIGNING_SECRET` — سر لتوقيع روابط الوصول الخاصة لملفات R2.
  - `MADAR_ADMIN_PASSCODE` — (اختياري) كلمة مرور ثابتة لخزنة المفاتيح، أو تُنشأ من الواجهة عبر `/api/admin/auth/setup`.
- **مفاتيح الذكاء الاصطناعي (يمكن أيضاً إضافتها لاحقاً من واجهة الخزنة في D1):**
  - `GEMINI_API_KEY` / `GEMINI_API_KEYS`
  - `GROQ_API_KEY` / `GROQ_API_KEYS`
  - `ELEVENLABS_API_KEY` / `ELEVENLABS_API_KEYS`
- **بوابة OpenClaw الخارجية (إن كنت تستخدم OpenClaw على خادم مستقل):**
  - `OPENCLAW_GATEWAY_URL` — رابط HTTPS لبوابة OpenClaw الخارجية.
  - `OPENCLAW_GATEWAY_TOKEN` — رمز Bearer للمصادقة المتبادلة بين OpenClaw وWorker.
- **قنوات واتساب الاختيارية:**
  - `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_AGENT_DISPLAY_NUMBER`
  - `ULTRAMSG_INSTANCE_ID`, `ULTRAMSG_TOKEN`, `CALLMEBOT_APIKEY`, `WHATSAPP_GATEWAY_URL`

---

## 4. خطوات التجهيز والنشر عبر Wrangler (خطوة بخطوة)

> **ملاحظة:** الخطوات التالية تنفّذها أنت على جهازك أو CI عند ربط حساب Cloudflare؛ لا تقم بوضع `database_id` وهمي في الإنتاج.

### أ) بناء الواجهة وفحص الأنواع والاختبارات
```bash
npm install
npm run build
npm run cf:typecheck
npm run test:cloudflare
npm run test:all
```

### ب) إنشاء D1 و R2 على حسابك في Cloudflare
```bash
npx wrangler login
npx wrangler d1 create madar-d1-prod
npx wrangler r2 bucket create madar-r2-artifacts-prod
```
انسخ `database_id` الناتج وضعه مكان `REPLACE_WITH_PRODUCTION_D1_ID` داخل `cloudflare/wrangler.jsonc`.

### ج) تطبيق ترحيل قاعدة بيانات D1
- محلياً للتجربة:
```bash
npx wrangler d1 migrations apply madar-d1-dev --local --config cloudflare/wrangler.jsonc --env development
```
- على الإنتاج (Remote):
```bash
npx wrangler d1 migrations apply madar-d1-prod --remote --config cloudflare/wrangler.jsonc --env production
```

### د) رفع الأسرار (Secrets)
```bash
npx wrangler secret put MADAR_KEYS_MASTER_KEY --config cloudflare/wrangler.jsonc --env production
npx wrangler secret put MADAR_PAIRING_PEPPER --config cloudflare/wrangler.jsonc --env production
npx wrangler secret put MADAR_R2_SIGNING_SECRET --config cloudflare/wrangler.jsonc --env production
```

### هـ) التشغيل المحلي والنشر
- تشغيل محلي:
```bash
npx wrangler dev --config cloudflare/wrangler.jsonc --env development
```
- النشر للإنتاج:
```bash
npx wrangler deploy --config cloudflare/wrangler.jsonc --env production
```

---

## 5. ربط الواجهة (Cloudflare Pages أو Workers Static Assets) وAndroid

1. **الوضع الموحّد (مُوصى به — نفس النطاق):** Workers Static Assets يقدّم مجلد `dist/` مع Worker تلقائياً، وتظل طلبات الويب نسبية `/api/...` بدون أي تعقيد CORS.
2. **الوضع المنفصل (Cloudflare Pages + Worker مستقل):**
   - اضبط `VITE_API_BASE_URL=https://madar-edge-worker.<subdomain>.workers.dev` أثناء `vite build` على Pages.
   - أضف نطاق Pages (مثل `https://madar-app.pages.dev`) داخل `ALLOWED_ORIGINS` في `cloudflare/wrangler.jsonc`.
   - يحتوي `/public/_redirects` على قاعدة `/* /index.html 200` لتوجيه مسارات SPA.
3. **تطبيق Android Native / Capacitor:**
   - اضبط عنوان الخادم في التطبيق أو `VITE_API_BASE_URL` على رابط Worker بـ `https://`.
   - قناة WebSocket تعمل على `wss://<worker-host>/api/android/ws` مع `Authorization: Bearer <accessToken>`.

---

## 6. الحدود الفنية المهمة (ماذا يعمل على Worker وماذا يعمل خارجياً؟)

1. **ما يعمل بالكامل على Cloudflare Worker:**
   - جميع مسارات المصادقة والاقتران، خزنة المفاتيح المشفرة، تدوير `Gemini / Groq / ElevenLabs`، R2 الخاص، Durable Object WebSocket `/api/android/ws` و`/api/live`، واتساب Cloud/Gateway، وسكرتير المكالمات.
2. **ما لا يعمل داخل Workers Isolate (ويصرّح المسار `/api/server/inspect` بذلك بصدق):**
   - فحص نظام Linux المحلي وقراءة `/proc/net/arp` وواجهات الشبكة في `os.networkInterfaces()` (`hostMetricsAvailable: false`, `linuxArpInspectionAvailable: false`) — متاح فقط على الخادم المرجعي `server.ts`.
   - تشغيل عمليات **OpenClaw** المحلية (`child_process` / CLI / PTY) — يعمل OpenClaw على خادم Linux/VPS مستقل، ويتصل بالـ Worker عبر `OPENCLAW_GATEWAY_URL` و`OPENCLAW_GATEWAY_TOKEN`، مع بقاء موافقة المستخدم الفردية على الهاتف إلزامية في جميع الأحوال.
   - تنفيذ أفعال النظام داخل الهاتف (`AccessibilityService`, `NotificationListenerService`, `MadarPermissionApprovalEngine`, `KillSwitchController`) — يظل بالكامل داخل تطبيق Android Native في `/android/`.
