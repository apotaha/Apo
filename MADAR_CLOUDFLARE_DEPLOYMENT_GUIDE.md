# دليل نشر وتشغيل منصة MADAR (مدار) السحابية الهجينة: Cloudflare + Linux/OpenClaw + Android Native

> **ملاحظة تنفيذية مهمة:** جميع إعدادات وأكواد Worker والترحيلات واختبارات المحاكاة الحقيقية في Node/SQLite جاهزة ومحققة محلياً. لم يتم تنفيذ أي نشر خارجي فعلي على Cloudflare أو إنشاء موارد مدفوعة أو تعديل VPS خارجي؛ الأوامر أدناه مخصصة للتنفيذ اليدوي بعد موافقتك وتعبئة المعرفات والأسرار الفعلية.

---

## 1. فصل الحدود المعمارية (Architecture Boundary)

| الطبقة | المسؤوليات الحصرية | قيود الأمان والوصول |
|---|---|---|
| **Cloudflare Edge (`/cloudflare/`)** | بوابة API الموحدة (Hono)، إدارة الوكلاء (`MadarAgentDO`)، مركز الأجهزة الحي (`MadarDeviceHub`)، D1، KV، R2، Queues، Workflows، Workers AI / AI Gateway، Vectorize، Browser Rendering، Turnstile، Access، Analytics Engine. | لا يدير النظام المحلي مباشرة؛ أي أمر يخص الهاتف يمر عبر `MadarDeviceHub` بعلامة `requiresPhoneApprovalGate: true`؛ ولا يخزن أي سر داخل KV أو واجهة React. |
| **خادم Linux المستقل (`/server.ts` + `/serverInfraControl.ts` + OpenClaw)** | تشغيل OpenClaw، مهام Node.js المستمرة، مهام نظام التشغيل، الجلسات المستمرة للمتصفح عند التصعيد (`requires_linux`)، SQLite المحلية (`madar_infra.sqlite`, `madar_keys_vault.sqlite`). | يتواصل مع Cloudflare عبر adapter موقع بـ **HMAC-SHA256** (`X-Madar-Timestamp`, `X-Madar-Nonce`, `X-Madar-Signature`) + منع إعادة الإرسال (`replay_nonces`) ونافذة زمنية ±300 ثانية. |
| **تطبيق Android Native (`/android/`)** | بوابة الموافقة البشرية الفردية (`MadarPermissionApprovalEngine`)، إيقاف الطوارئ الفوري (`KillSwitchController`)، الجلسة المشفرة (`EncryptedSessionStore`)، قناة WSS الحية، وفحص أمان الجهاز بموافقة صريحة. | لا يمكن لأي وكيل في Cloudflare أو Linux أو الويب تجاوز موافقة المستخدم على الهاتف أو تعطيل Kill Switch. |

---

## 2. مصفوفة خدمات Cloudflare المعتمدة (مقابل المؤجلة/الاختيارية)

### خدمات مفعّلة ومضبوطة في `cloudflare/wrangler.jsonc`
- **Cloudflare Workers + Static Assets** (`ASSETS`, `run_worker_first: ["/api/*"]`)
- **Cloudflare D1** (`DB` — مع الترحيلات `0001_initial_madar_schema.sql` و`0002_madar_cloud_agents_platform.sql`)
- **Cloudflare Durable Objects**:
  - `MadarDeviceHub` (هجرة `v1`, SQLite-backed): اتصالات Android WSS والتحكم والـ Kill Switch.
  - `MadarAgentDO` (هجرة `v2`, SQLite-backed): دورة حياة كل وكيل (9 حالات) + سجل التحولات وبث الحالة عبر WSS.
- **Cloudflare KV** (`MADAR_KV`): إعدادات غير حساسة بالبادئات المعتمدة فقط (`platform:`, `agent:cfg:`, `service:status:`, `routing:`, `ref:`, `session:meta:`) وبحد أقصى `64 KB` مع رفض آلي للأسرار.
- **Cloudflare R2** (`MADAR_R2`): تخزين خاص افتراضياً للملفات، مخرجات الوكلاء، ونسخ فهرس احتياطي (`backup-manifest`).
- **Cloudflare Queues** (`MADAR_AGENT_QUEUE` -> `madar-agent-jobs` مع `dead_letter_queue: madar-agent-dlq` وحد أقصى 3 محاولات).
- **Cloudflare Workflows** (`MADAR_TASK_WORKFLOW` -> `MadarTaskWorkflow`): مهام مرحلية قابلة للتوقف عند بوابة الموافقة (`waiting_approval`).
- **Cloudflare Workers AI** (`AI`) + دعم **AI Gateway** (`AI_GATEWAY_ID`).
- **Cloudflare Analytics Engine** (`MADAR_ANALYTICS` -> `madar_telemetry`) + **Workers Observability**.

### خدمات اختيارية/مشروطة (تُفعّل بعد إنشاء الموارد أو الحاجة التشغيلية)
- **Cloudflare Vectorize** (`MADAR_VECTORIZE`): حال عدم الربط، يعمل النظام تلقائياً عبر `d1_metadata_fallback` مع الحفاظ على عزل `projectId:agentId`.
- **Cloudflare Browser Rendering** (`MADAR_BROWSER`): يفحص الروابط ويمنع SSRF ويطبق `BROWSER_ALLOWED_DOMAINS`، ويصعّد الجلسات المستمرة إلى خادم Linux (`requires_linux`).
- **Cloudflare Access & Turnstile**: يُفعّلان عبر الأسرار `CLOUDFLARE_ACCESS_AUD` / `CLOUDFLARE_ACCESS_TEAM_DOMAIN` / `CLOUDFLARE_TURNSTILE_SECRET_KEY`.
- **Cloudflare Containers / Images / Stream**: غير منشأة في `wrangler.jsonc` حالياً لعدم وجود مسار إنتاجي مستديم يتطلبها في هذه المرحلة (مُستضافة بدلاً منها على Linux المستقل وR2).

---

## 3. إنشاء الموارد والترحيلات (Staging أولاً)

### الخطوة 1: إنشاء موارد Staging في حساب Cloudflare
```bash
# 1. التحقق من هوية الحساب
npx wrangler whoami

# 2. إنشاء D1 و KV و R2 و Queues لبيئة staging
npx wrangler d1 create madar-d1-staging
npx wrangler kv namespace create MADAR_KV --env staging
npx wrangler r2 bucket create madar-r2-artifacts-staging
npx wrangler queues create madar-agent-jobs
npx wrangler queues create madar-agent-dlq
```
> انسخ `database_id` و`kv id` الناتجين وضعهم في قسم `"env": { "staging": ... }` داخل `cloudflare/wrangler.jsonc`.

### الخطوة 2: تفعيل Vectorize (اختياري موصى به للذاكرة الدلالية)
```bash
npx wrangler vectorize create madar-memory-index --dimensions=1024 --metric=cosine
```
ثم فك التعليق عن `"vectorize"` في `cloudflare/wrangler.jsonc`.

### الخطوة 3: تنفيذ ترحيلات D1 (بالترتيب مع التحقق والنسخ الاحتياطي)
```bash
# ترحيل محلي أولاً للتحقق
npx wrangler d1 migrations apply DB --local --config cloudflare/wrangler.jsonc

# أخذ نسخة احتياطية قبل الترحيل على staging (إن وُجدت بيانات سابقة)
npx wrangler d1 export madar-d1-staging --remote --output=./backup-pre-0002-staging.sql

# تطبيق الترحيلات 0001 و 0002 على staging
npx wrangler d1 migrations apply DB --env staging --remote --config cloudflare/wrangler.jsonc

# التحقق من نسخة المخطط (يجب أن تكون النتيجة 2)
npx wrangler d1 execute madar-d1-staging --env staging --remote \
  --command "SELECT version, description FROM d1_schema_version ORDER BY version;"
```

---

## 4. ضبط الأسرار (Secrets) — أسماء المتغيرات فقط

لا تضع أي قيمة سرية في `wrangler.jsonc` أو Git أو واجهة React أو Android. استخدم:
```bash
npx wrangler secret put <SECRET_NAME> --env staging --config cloudflare/wrangler.jsonc
```

### قائمة الأسرار المطلوبة على Worker
- `MADAR_KEYS_MASTER_KEY` (مطلوب للإنتاج، 32+ حرفاً لتشفير AES-256-GCM لمفاتيح AI)
- `MADAR_ADMIN_PASSCODE` (اختياري؛ إذا تُرك فارغاً يتم إعداده من شاشة الإعداد الأولي لمرة واحدة)
- `MADAR_PAIRING_PEPPER` (32+ حرفاً لتوقيع جلسات Android)
- `MADAR_R2_SIGNING_SECRET` (لتوقيع روابط R2 المؤقتة)
- `LINUX_AGENT_HMAC_SECRET` (نفس السر المضبوط على خادم Linux لتوقيع HMAC-SHA256)
- `OPENCLAW_GATEWAY_URL` و`OPENCLAW_GATEWAY_TOKEN` (عند ربط OpenClaw على Linux)
- `LINUX_AGENT_BASE_URL` (عنوان خادم Linux المستقل عبر HTTPS)
- `CLOUDFLARE_ACCOUNT_ID` و`CLOUDFLARE_API_TOKEN` (عند استخدام فحص REST أو خزنة `cloudflare_ai`)
- اختياري: `AI_GATEWAY_ID`, `CLOUDFLARE_TURNSTILE_SECRET_KEY`, `CLOUDFLARE_ACCESS_TEAM_DOMAIN`, `CLOUDFLARE_ACCESS_AUD`
- مفاتيح المزودين (اختياري كـ env seed، ويمكن إدارتها مشفرة داخل الخزنة من الواجهة): `GEMINI_API_KEY`, `GROQ_API_KEY`, `ELEVENLABS_API_KEY`

---

## 5. بناء الواجهة والنشر إلى Staging والتحقق ثم Rollback

### البناء والنشر إلى Staging
```bash
# 1. اختبارات النوع والاختبارات البرمجية الكاملة
npm run cf:typecheck
npm run lint
npm run test:cloudflare
npm run test:all

# 2. بناء واجهة React/Vite (ينتج /dist التي يخدمها ASSETS)
npm run build

# 3. النشر إلى staging (لا تنفذ على production إلا بعد نجاح فحوص staging)
npx wrangler deploy --env staging --config cloudflare/wrangler.jsonc
```

### فحوص ما بعد النشر على Staging
1. فحص الصحة: `GET https://<staging-worker>/api/health` -> التأكد من `ok: true` ووجود `cloudflare_ai` ضمن المزودين.
2. فحص البنية والربط: `GET https://<staging-worker>/api/infra/overview` -> التحقق من `d1SchemaVersion: 2` وربط `kv`, `d1`, `r2`, `queues`, `workflows`, `ai`.
3. فحص بوابة Android: إقران جهاز Android عبر `VITE_API_BASE_URL` والتأكد من أن أوامر OpenClaw/Cloudflare تمر عبر `waiting_approval` وأن Kill Switch يوقف الأوامر فوراً (`HTTP 409`).
4. فحص عدم استئناف TTS التلقائي في ElevenLabs عند انقطاع البث (`stream_read_failed`).

### خطة الاسترجاع (Rollback Plan)
1. **استرجاع الكود:**
   ```bash
   npx wrangler rollback --env staging --config cloudflare/wrangler.jsonc
   ```
2. **استرجاع قاعدة D1 في حال تعارض بيانات (نادر — الترحيل 0002 محافظ ويبني `provider_keys_v2` بالنسخ أولاً):**
   ```bash
   npx wrangler d1 execute madar-d1-staging --env staging --remote --file=./backup-pre-0002-staging.sql
   ```
3. **العودة الفورية للخادم المستقل (Node/Linux Fallback):** توجيه `VITE_API_BASE_URL` وموازن الحمل إلى `server.ts` على Linux مع استمرار عمل `madar_infra.sqlite` و`madar_keys_vault.sqlite` بدون توقف.
