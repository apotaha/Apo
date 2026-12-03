# قائمة التحقق للإصدار النهائي — تطبيق مدار Android Native (Android Studio)

تم إعداد هذا الدليل لتشغيل اختبارات Gradle وبناء نسختي Debug وRelease وتوقيع حزمة APK/AAB داخل بيئة Android Studio / JDK 21:

## 1. المتطلبات في بيئة البناء
- **JDK 21** (مطلوب وفق `compileOptions` و`kotlinOptions.jvmTarget = '21'` في `android/app/build.gradle`)
- **Android SDK 36** (`compileSdkVersion = 36`, `targetSdkVersion = 36`, `minSdkVersion = 24`)
- **Android Studio Ladybug / Meerkat** أو أعلى (متوافق مع AGP `8.13.0` وKotlin `2.1.10`)

## 2. أوامر التحقق والاختبار قبل الإصدار
من جذر المشروع يمكنك التحقق من الخادم والويب أولاً عبر:
```bash
npm run test:server
npm run lint
npm run build
```

ثم نفّذ الأوامر التالية من داخل مجلد `android/` (في بيئة تحتوي على JDK 21 وAndroid SDK 36):

```bash
# منح صلاحية التنفيذ على Linux/macOS عند الحاجة
chmod +x gradlew

# 1) تشغيل جميع اختبارات الوحدة (Phase 3 + Phase 4 + Phase 5)
./gradlew testDebugUnitTest

# 2) بناء نسخة Debug والتحقق من الموارد والربط
./gradlew assembleDebug

# 3) بناء نسخة Release مع تفعيل R8 (minifyEnabled true + shrinkResources true)
./gradlew assembleRelease

# 4) التحقق من قواعد ProGuard / R8 وعدم حذف أي Serializable DTO
# افحص ملف المخرجات:
# app/build/outputs/mapping/release/mapping.txt
```

## 3. قائمة المراجعة الأمنية قبل التوزيع
- التأكد من عدم تضمين `GEMINI_API_KEY` أو أي مفاتيح OpenClaw أو Cloudflare داخل `local.properties` أو `BuildConfig` أو الكود.
- التأكد من بقاء `android:usesCleartextTraffic="false"` و`network_security_config.xml` مانعاً لأي اتصال HTTP/WS غير مشفر.
- توقيع `assembleRelease` أو `bundleRelease` عبر Keystore الإنتاج الخاص بك في **Build > Generate Signed Bundle / APK** داخل Android Studio.
- التحقق على جهاز Android حقيقي من:
  1. الاقتران برمز أحادي الاستخدام `MDR-...` عبر HTTPS.
  2. استقبال أمر عبر WSS (`/api/android/ws`) وتوقفه إجبارياً أمام `ApprovalDecisionDialog` قبل تنفيذ أي خطوة حساسة.
  3. تفعيل `STOP / KILL SWITCH` والتأكد من إيقاف تنفيذ الأوامر وإيقاف إعادة اتصال WSS تلقائياً.
  4. اختبار المساعد العائم المربع بالإطار الأصفر ثلاثي الأبعاد (السحب وتغيير الحجم والعمل بعد تصغير التطبيق) مع الاستماع الدائم وزر كتم المايك.
  5. التأكد من تفعيل صلاحيات Android المطلوبة على الجهاز (`RECORD_AUDIO`, `CAMERA`, `POST_NOTIFICATIONS`, `SYSTEM_ALERT_WINDOW`, `ACCESSIBILITY_SERVICE`, `BIND_NOTIFICATION_LISTENER_SERVICE`, واستثناء البطارية) والتحقق من SAF وقراءة الإشعارات المصفاة.
