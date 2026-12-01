package com.alameed.agentworkspace.security.audit

enum class SecurityCheckStatus(val labelArabic: String) {
    SOUND_PER_AVAILABLE_CHECKS("سليم وفق الفحوص المتاحة"),
    NEEDS_REVIEW("يحتاج مراجعة"),
    POTENTIAL_RISK("خطر محتمل"),
    UNVERIFIABLE("غير قابل للتحقق"),
}

enum class ConfidenceLevel(val labelArabic: String) {
    HIGH("ثقة عالية (قراءة نظامية مباشرة)"),
    MEDIUM("ثقة متوسطة"),
    LOW("ثقة منخفضة (محدودة بصلاحيات التطبيق)"),
    NONE("غير متاح من واجهات النظام"),
}

data class SecurityCheckResult(
    val checkId: String,
    val titleArabic: String,
    val status: SecurityCheckStatus,
    val summaryArabic: String,
    val dataSource: String,
    val confidenceLevel: ConfidenceLevel,
    val recommendationArabic: String,
)

data class SensitivePermissionHolder(
    val packageName: String,
    val appName: String,
    val permissionKindArabic: String,
    val sourceApi: String,
)

data class DeviceSecurityAuditReport(
    val reportId: String,
    val deviceName: String,
    val androidVersion: String,
    val apiLevel: Int,
    val securityPatchLevel: String,
    val overallStatus: SecurityCheckStatus,
    val checkedAtMs: Long,
    val checks: List<SecurityCheckResult>,
    val sensitiveHolders: List<SensitivePermissionHolder>,
    val unverifiableScopeArabic: List<String>,
    val recommendationsArabic: List<String>,
)

data class RawSecurityProbeSnapshot(
    val deviceName: String,
    val androidVersion: String,
    val apiLevel: Int,
    val isDeviceSecure: Boolean?,
    val storageEncryptionCode: Int?, // DevicePolicyManager.ENCRYPTION_STATUS_* or null if unavailable
    val adbEnabled: Int?, // Settings.Global ADB_ENABLED: 1, 0, or null
    val developmentSettingsEnabled: Int?, // Settings.Global DEVELOPMENT_SETTINGS_ENABLED: 1, 0, or null
    val securityPatchLevel: String?, // Build.VERSION.SECURITY_PATCH
    val accessibilityEnabledServices: List<SensitivePermissionHolder>,
    val accessibilityLookupSucceeded: Boolean,
    val notificationListenerApps: List<SensitivePermissionHolder>,
    val notificationLookupSucceeded: Boolean,
    val overlayHolders: List<SensitivePermissionHolder>,
    val overlayLookupTruncatedByPackageVisibility: Boolean,
    val usageAccessHolders: List<SensitivePermissionHolder>,
    val usageLookupTruncatedByPackageVisibility: Boolean,
)

/**
 * Pure JVM evaluator turning verified OS probe readings into an honest Arabic Device Security Audit report.
 * Never guesses unknown fields, never reveals lock type/PIN, and never claims "hacked".
 */
object DeviceSecurityEvaluator {

    private const val ENC_UNSUPPORTED = 0
    private const val ENC_INACTIVE = 1
    private const val ENC_ACTIVATING = 2
    private const val ENC_ACTIVE = 3
    private const val ENC_ACTIVE_DEFAULT_KEY = 4
    private const val ENC_ACTIVE_PER_USER = 5

    fun evaluate(snapshot: RawSecurityProbeSnapshot, reportId: String, checkedAtMs: Long): DeviceSecurityAuditReport {
        val checks = mutableListOf<SecurityCheckResult>()
        val unverifiableNotes = mutableListOf<String>()
        val recommendations = mutableListOf<String>()

        // 1. Lock Screen Status (without exposing password/PIN type)
        val lockCheck = when (snapshot.isDeviceSecure) {
            true -> SecurityCheckResult(
                checkId = "lock_screen",
                titleArabic = "حالة قفل الشاشة",
                status = SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS,
                summaryArabic = "يوجد قفل شاشة آمن مفعّل على الجهاز (دون كشف نوع القفل أو بيانات الاعتماد).",
                dataSource = "KeyguardManager.isDeviceSecure()",
                confidenceLevel = ConfidenceLevel.HIGH,
                recommendationArabic = "حافظ على تفعيل قفل الشاشة الآمن ومهلة القفل التلقائي القصيرة.",
            )
            false -> {
                recommendations.add("فعّل قفل شاشة آمناً (PIN / نمط / بصمة) من إعدادات الأمان في الجهاز.")
                SecurityCheckResult(
                    checkId = "lock_screen",
                    titleArabic = "حالة قفل الشاشة",
                    status = SecurityCheckStatus.POTENTIAL_RISK,
                    summaryArabic = "لا يوجد قفل شاشة آمن مفعّل وفق KeyguardManager.",
                    dataSource = "KeyguardManager.isDeviceSecure()",
                    confidenceLevel = ConfidenceLevel.HIGH,
                    recommendationArabic = "يُنصح بتعيين قفل شاشة قوي فوراً لحماية الجهاز والبيانات المحلية.",
                )
            }
            null -> {
                unverifiableNotes.add("تعذر قراءة حالة قفل الشاشة من KeyguardManager.")
                SecurityCheckResult(
                    checkId = "lock_screen",
                    titleArabic = "حالة قفل الشاشة",
                    status = SecurityCheckStatus.UNVERIFIABLE,
                    summaryArabic = "تعذر تحديد حالة قفل الشاشة من واجهة النظام الحالية.",
                    dataSource = "KeyguardManager.isDeviceSecure()",
                    confidenceLevel = ConfidenceLevel.NONE,
                    recommendationArabic = "تحقق يدوياً من إعدادات الأمان > قفل الشاشة.",
                )
            }
        }
        checks.add(lockCheck)

        // 2. Device Storage Encryption
        val encCheck = when (snapshot.storageEncryptionCode) {
            ENC_ACTIVE, ENC_ACTIVE_PER_USER -> SecurityCheckResult(
                checkId = "device_encryption",
                titleArabic = "تشفير تخزين الجهاز",
                status = SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS,
                summaryArabic = "تخزين الجهاز مشفّر ومفعّل وفق النظام.",
                dataSource = "DevicePolicyManager.getStorageEncryptionStatus()",
                confidenceLevel = ConfidenceLevel.HIGH,
                recommendationArabic = "لا يلزم إجراء إضافي؛ التشفير النظامي مفعّل.",
            )
            ENC_ACTIVE_DEFAULT_KEY -> {
                recommendations.add("التشفير يعمل بالمفتاح الافتراضي؛ تأكد من ربط قفل شاشة قوي لحماية المفتاح.")
                SecurityCheckResult(
                    checkId = "device_encryption",
                    titleArabic = "تشفير تخزين الجهاز",
                    status = SecurityCheckStatus.NEEDS_REVIEW,
                    summaryArabic = "الجهاز مشفّر بمفتاح افتراضي (ACTIVE_DEFAULT_KEY) — يُنصح بتأكيد ربطه بقفل شاشة.",
                    dataSource = "DevicePolicyManager.getStorageEncryptionStatus()",
                    confidenceLevel = ConfidenceLevel.HIGH,
                    recommendationArabic = "فعّل قفل شاشة آمن لضمان حماية مفتاح التشفير.",
                )
            }
            ENC_INACTIVE -> {
                recommendations.add("تشفير التخزين غير مفعّل (INACTIVE) — راجع إعدادات تشفير الجهاز.")
                SecurityCheckResult(
                    checkId = "device_encryption",
                    titleArabic = "تشفير تخزين الجهاز",
                    status = SecurityCheckStatus.POTENTIAL_RISK,
                    summaryArabic = "تشير واجهة النظام إلى أن التشفير غير مفعّل (INACTIVE).",
                    dataSource = "DevicePolicyManager.getStorageEncryptionStatus()",
                    confidenceLevel = ConfidenceLevel.HIGH,
                    recommendationArabic = "فعّل تشفير الجهاز من إعدادات الأمان.",
                )
            }
            ENC_ACTIVATING -> SecurityCheckResult(
                checkId = "device_encryption",
                titleArabic = "تشفير تخزين الجهاز",
                status = SecurityCheckStatus.NEEDS_REVIEW,
                summaryArabic = "تشفير الجهاز قيد التفعيل حالياً (ACTIVATING).",
                dataSource = "DevicePolicyManager.getStorageEncryptionStatus()",
                confidenceLevel = ConfidenceLevel.MEDIUM,
                recommendationArabic = "انتظر اكتمال التشفير وأعد الفحص.",
            )
            else -> {
                unverifiableNotes.add("حالة التشفير غير متاحة أو غير مدعومة من DevicePolicyManager على هذا الطراز.")
                SecurityCheckResult(
                    checkId = "device_encryption",
                    titleArabic = "تشفير تخزين الجهاز",
                    status = SecurityCheckStatus.UNVERIFIABLE,
                    summaryArabic = "حالة تشفير الجهاز غير معروفة أو غير متاحة للتطبيق.",
                    dataSource = "DevicePolicyManager.getStorageEncryptionStatus()",
                    confidenceLevel = ConfidenceLevel.NONE,
                    recommendationArabic = "راجع حالة التشفير يدوياً من إعدادات الأمان > التشفير وبيانات الاعتماد.",
                )
            }
        }
        checks.add(encCheck)

        // 3. Developer Options & USB Debugging
        val devCheck = when {
            snapshot.adbEnabled == 1 -> {
                recommendations.add("تصحيح أخطاء USB (ADB) مفعّل — أوقفه إذا لم تكن في جلسة تطوير حالية.")
                SecurityCheckResult(
                    checkId = "developer_adb",
                    titleArabic = "خيارات المطور وUSB Debugging",
                    status = SecurityCheckStatus.NEEDS_REVIEW,
                    summaryArabic = "تصحيح أخطاء USB مفعّل حالياً (ADB_ENABLED = 1).",
                    dataSource = "Settings.Global (ADB_ENABLED / DEVELOPMENT_SETTINGS_ENABLED)",
                    confidenceLevel = ConfidenceLevel.HIGH,
                    recommendationArabic = "عطّل تصحيح USB وخيارات المطور عند الانتهاء من التطوير.",
                )
            }
            snapshot.developmentSettingsEnabled == 1 && snapshot.adbEnabled == 0 -> SecurityCheckResult(
                checkId = "developer_adb",
                titleArabic = "خيارات المطور وUSB Debugging",
                status = SecurityCheckStatus.NEEDS_REVIEW,
                summaryArabic = "خيارات المطور مفعّلة بينما تصحيح أخطاء USB غير مفعّل.",
                dataSource = "Settings.Global (DEVELOPMENT_SETTINGS_ENABLED)",
                confidenceLevel = ConfidenceLevel.HIGH,
                recommendationArabic = "راجع حاجتك لبقاء خيارات المطور مفعّلة.",
            )
            snapshot.adbEnabled == 0 && snapshot.developmentSettingsEnabled == 0 -> SecurityCheckResult(
                checkId = "developer_adb",
                titleArabic = "خيارات المطور وUSB Debugging",
                status = SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS,
                summaryArabic = "خيارات المطور وتصحيح USB غير مفعّلين.",
                dataSource = "Settings.Global (ADB_ENABLED / DEVELOPMENT_SETTINGS_ENABLED)",
                confidenceLevel = ConfidenceLevel.HIGH,
                recommendationArabic = "الإعداد سليم ولا يلزم تغيير.",
            )
            else -> {
                unverifiableNotes.add("تعذر قراءة بعض مفاتيح Settings.Global لخيارات المطور أو USB Debugging.")
                SecurityCheckResult(
                    checkId = "developer_adb",
                    titleArabic = "خيارات المطور وUSB Debugging",
                    status = SecurityCheckStatus.UNVERIFIABLE,
                    summaryArabic = "تعذر التحقق من إعدادات المطور عبر الواجهة الرسمية في هذا النظام.",
                    dataSource = "Settings.Global",
                    confidenceLevel = ConfidenceLevel.NONE,
                    recommendationArabic = "تحقق يدوياً من الإعدادات > النظام > خيارات المطور.",
                )
            }
        }
        checks.add(devCheck)

        // 4. Security Patch Level (raw actual date, no speculative "up-to-date" claims without benchmark)
        val patchStr = snapshot.securityPatchLevel?.trim().orEmpty()
        val patchCheck = if (patchStr.isNotEmpty()) {
            SecurityCheckResult(
                checkId = "security_patch",
                titleArabic = "مستوى التحديث الأمني (Security Patch)",
                status = SecurityCheckStatus.NEEDS_REVIEW,
                summaryArabic = "التاريخ الفعلي المسجل من النظام: $patchStr (قارنه بآخر نشرة أمنية من الشركة المصنعة؛ لا يحدد التطبيق حداثته دون مرجع مقارنة خارجي).",
                dataSource = "Build.VERSION.SECURITY_PATCH (API ${snapshot.apiLevel})",
                confidenceLevel = ConfidenceLevel.HIGH,
                recommendationArabic = "تأكد من توافق التاريخ ($patchStr) مع آخر تحديث أمان متاح لهاتفك في إعدادات النظام.",
            )
        } else {
            unverifiableNotes.add("لم يُرجع النظام تاريخ Build.VERSION.SECURITY_PATCH.")
            SecurityCheckResult(
                checkId = "security_patch",
                titleArabic = "مستوى التحديث الأمني (Security Patch)",
                status = SecurityCheckStatus.UNVERIFIABLE,
                summaryArabic = "تعذر قراءة مستوى تصحيح الأمان من خصائص النظام.",
                dataSource = "Build.VERSION.SECURITY_PATCH",
                confidenceLevel = ConfidenceLevel.NONE,
                recommendationArabic = "راجع مستوى تصحيح الأمان من الإعدادات > حول الهاتف.",
            )
        }
        checks.add(patchCheck)

        // 5. Sensitive Permission Review (strictly within official API & Package Visibility scope)
        val allHolders = snapshot.accessibilityEnabledServices +
            snapshot.notificationListenerApps +
            snapshot.overlayHolders +
            snapshot.usageAccessHolders

        if (snapshot.overlayLookupTruncatedByPackageVisibility || snapshot.usageLookupTruncatedByPackageVisibility) {
            unverifiableNotes.add(
                "بموجب قيود Android Package Visibility، يفحص التطبيق فقط تطبيقات Launcher الظاهرة ولا يستطيع فحص جميع الحزم النظامية المخفية أو الجزم بعدم وجود برامج تجسس.",
            )
        }
        if (!snapshot.notificationLookupSucceeded) {
            unverifiableNotes.add(
                "لا يتيح Android قراءة قائمة جميع التطبيقات المالكة لـ Notification Listener لتطبيق عادي عبر Settings.Secure.",
            )
        }

        val permReviewCheck = if (!snapshot.accessibilityLookupSucceeded) {
            SecurityCheckResult(
                checkId = "sensitive_permissions_review",
                titleArabic = "مراجعة الصلاحيات الحساسة",
                status = SecurityCheckStatus.UNVERIFIABLE,
                summaryArabic = "تعذر الوصول لقائمة خدمات إمكانية الوصول أو الصلاحيات الحساسة.",
                dataSource = "AccessibilityManager / PackageManager",
                confidenceLevel = ConfidenceLevel.NONE,
                recommendationArabic = "راجع التطبيقات ذات الصلاحيات الخاصة يدوياً من إعدادات الخصوصية.",
            )
        } else {
            val accCount = snapshot.accessibilityEnabledServices.size
            val overlayCount = snapshot.overlayHolders.size
            val notifCount = snapshot.notificationListenerApps.size
            val usageCount = snapshot.usageAccessHolders.size
            val status = if (accCount > 1 || notifCount > 0 || overlayCount > 2) {
                SecurityCheckStatus.NEEDS_REVIEW
            } else {
                SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS
            }
            if (accCount > 0) {
                recommendations.add("راجع الخدمات المفعّلة في إمكانية الوصول ($accCount خدمة ظاهرة) وأوقف ما لا تستخدمه.")
            }
            SecurityCheckResult(
                checkId = "sensitive_permissions_review",
                titleArabic = "مراجعة الصلاحيات الحساسة للتطبيقات الظاهرة",
                status = status,
                summaryArabic = "Accessibility مفعّل: $accCount | Overlay ظاهر: $overlayCount | Notification Listener ظاهر: $notifCount | Usage Access ظاهر: $usageCount.",
                dataSource = "AccessibilityManager + NotificationManagerCompat + PackageManager (Launcher Visibility)",
                confidenceLevel = if (snapshot.overlayLookupTruncatedByPackageVisibility) ConfidenceLevel.LOW else ConfidenceLevel.MEDIUM,
                recommendationArabic = "لا يغني هذا الفحص عن المراجعة اليدوية لإعدادات التطبيقات الخاصة بسبب قيود Package Visibility.",
            )
        }
        checks.add(permReviewCheck)

        val overall = when {
            checks.any { it.status == SecurityCheckStatus.POTENTIAL_RISK } -> SecurityCheckStatus.POTENTIAL_RISK
            checks.any { it.status == SecurityCheckStatus.NEEDS_REVIEW } -> SecurityCheckStatus.NEEDS_REVIEW
            checks.all { it.status == SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS } -> SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS
            else -> SecurityCheckStatus.UNVERIFIABLE
        }

        return DeviceSecurityAuditReport(
            reportId = reportId,
            deviceName = snapshot.deviceName,
            androidVersion = snapshot.androidVersion,
            apiLevel = snapshot.apiLevel,
            securityPatchLevel = patchStr.ifEmpty { "غير متاح" },
            overallStatus = overall,
            checkedAtMs = checkedAtMs,
            checks = checks,
            sensitiveHolders = allHolders,
            unverifiableScopeArabic = unverifiableNotes,
            recommendationsArabic = recommendations.distinct(),
        )
    }
}
