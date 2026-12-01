# MADAR — Multi-Account GitHub & OpenClaw Orchestration System

دليل معماري وتشغيلي لنظام إدارة عدد غير محدود من حسابات GitHub وتشغيل ومراقبة نسخ OpenClaw المتعددة المعزولة داخل منصة **MADAR**.

---

## 1. البنية المعمارية وحدود البيئات (حقائق أساسية)

1. **GitHub ليس بيئة تشغيل (Not a Runtime):**
   - يُستخدم GitHub لحفظ الأكواد والمستودعات، والفروع، والـ Pull Requests، والتحقق من الصلاحيات.
   - لا يتم تثبيت أو تشغيل OpenClaw داخل مستودعات GitHub نفسها.
2. **GitHub Codespaces (بيئة مؤقتة / Ephemeral):**
   - يمكن تشغيل OpenClaw داخل حاوية Codespaces عند الحاجة، لكن **Codespaces تتوقف عند الخمول (Idle Timeout) أو بلوغ حدود الاستخدام**، وعند توقفها يتوقف OpenClaw بداخلها.
   - لذلك تتضمن MADAR مراقبة حالة Codespace وفحص الاتصال وإظهار تنبيه `ephemeral` بوضوح.
3. **Node.js / Linux Runtime المستقل (`linux_node_runtime`):**
   - البيئة المفضلة للتشغيل المستقل والمعزول لكل حساب/فريق، مع مساحة عمل مستقلة (`.madar-data/openclaw-runtimes/<runtimeId>`) وذاكرة معزولة (`ocmem:<runtimeId>`) وحدود مهام متوازية.
4. **Cloudflare Workers (`cloudflare_worker_compat`):**
   - تُستخدم للوظائف المتوافقة فقط (Webhooks / Edge Dispatch / التدقيق السريع).
   - **ليست بديلاً لبيئة Linux كاملة** ولا تدعم Long Polling الدائم أو تشغيل أدوات Linux الثقيلة (`WORKER_FULL_LINUX_UNSUPPORTED`).
5. **عدم ادعاء التشغيل من الإعدادات فقط:**
   - أي بيئة OpenClaw جديدة تبدأ بحالة `stopped` ولا تتحول إلى `running` إلا بعد التنفيذ والتحقق الفعلي عبر `start` و `health_check`.

---

## 2. قاعدة البيانات (SQLite + Migrations)

ملف القاعدة: `.madar-data/madar_github_openclaw.sqlite` (تُدار الترحيلات في `db_migrations`):

1. `github_accounts` — الحسابات غير المحدودة (`id` داخلي مستقر + `github_account_id` + `username` + `auth_status` + `token_ciphertext` المشفر بـ AES-256-GCM + `refresh_token_ciphertext`).
2. `github_account_permissions` — نطاقات GitHub OAuth وصلاحيات الحساب (`can_read_repos`, `can_write_branches`, `can_dispatch_openclaw`, `can_merge`, `can_deploy`).
3. `github_repositories` — المستودعات المكتشفة لكل حساب بصورة معزولة.
4. `github_project_assignments` — تخصيص المشروعات إلى حساب ومستودع وفرع وبيئة تشغيل (`allow_cross_account = 0`).
5. `openclaw_runtime_providers` — مزودو بيئات التشغيل القابلون للتوسع (`linux_node_runtime`, `github_codespaces`, `cloudflare_worker_compat`, ومزودو Adapter المخصصون).
6. `openclaw_instances` — نسخ OpenClaw المستقلة وحدودها واستخدام الموارد وذاكرتها المعزولة.
7. `openclaw_runtime_health` — سجل فحوصات الصحة والاتصال وحالة Codespaces.
8. `openclaw_tasks` — طابور المهام مع `idempotency_key` لمنع التكرار وحالات `WAITING_APPROVAL`, `DEFERRED_RATE_LIMIT`, `DEFERRED_RESOURCES`.
9. `openclaw_task_executions` — نتائج محاولات التنفيذ والاختبارات والـ Diff.
10. `openclaw_execution_logs` — السجل المباشر لعمليات كل بيئة OpenClaw.
11. `github_usage_snapshots` — لقطات Rate Limit واستهلاك Codespaces والتخزين لكل حساب.
12. `account_audit_logs` — سجل التدقيق الأمني لجميع العمليات الحساسة ومحاولات الاختراق أو الوصول المتبادل.
13. `openclaw_instance_backups` — نسخ احتياطية آلية قبل ترقية إصدار OpenClaw.

---

## 3. إعداد GitHub OAuth

أضف المتغيرات التالية في بيئة الخادم (انظر `.env.example`):

- `GITHUB_OAUTH_CLIENT_ID`
- `GITHUB_OAUTH_CLIENT_SECRET`

وسجّل رابطَي الـ Callback في إعدادات تطبيق GitHub OAuth App:
- **Development Callback URL**: `https://ais-dev-wlzxurcqss6hi5iwbyocpf-18268119213.europe-west2.run.app/api/github-openclaw/oauth/callback`
- **Shared / Deployed Callback URL**: `https://ais-pre-wlzxurcqss6hi5iwbyocpf-18268119213.europe-west2.run.app/api/github-openclaw/oauth/callback`

---

## 4. الضمانات الأمنية والحوكمة

- **منع الوصول المتبادل (Cross-Account Isolation):** يُرفض أي طلب للوصول إلى مستودع أو بيئة لا تتبع الحساب المصرح به (`403 CROSS_ACCOUNT_ACCESS_DENIED` / `PROJECT_ACCOUNT_ISOLATION`).
- **منع التحايل على Rate Limits:** عند بلوغ حد GitHub API لحساب، تُؤجَّل المهمة (`429 DEFERRED_RATE_LIMIT`) ولا تُرحَّل تلقائياً إلى حساب آخر.
- **بوابة موافقة المطور:** عمليات Merge، Deploy، حذف المستودعات/الملفات، تعديل الصلاحيات، تدوير الأسرار، والأوامر الخطرة (`rm -rf` وغيرها) تتوقف تلقائياً في حالة `WAITING_APPROVAL`.
- **تشفير الأسرار وحمايتها:** جميع الرموز مشفرة بـ AES-256-GCM في الخادم فقط، ومقنّعة في الواجهة والسجلات، مع رفض أي مهمة تحتوي على GitHub Token مكشوف (`SECRET_IN_TASK_BLOCKED`).
- **Kill Switch المركزي:** `POST /api/github-openclaw/security/kill-all` يوقف فوراً جميع نسخ OpenClaw العاملة ويلغي المهام النشطة والمعلقة.
