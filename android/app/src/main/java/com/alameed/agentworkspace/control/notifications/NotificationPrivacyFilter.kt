package com.alameed.agentworkspace.control.notifications

enum class NotificationPrivacyVerdict {
    SAFE_TO_PROCESS,
    BLOCKED_DISABLED,
    BLOCKED_PACKAGE_NOT_ALLOWED,
    BLOCKED_OTP_OR_VERIFICATION,
    BLOCKED_BANKING_OR_PAYMENT,
    BLOCKED_AUTH_OR_PASSWORD,
    BLOCKED_PRIVATE_OR_UNCERTAIN,
}

data class RawNotificationCandidate(
    val packageName: String,
    val appLabel: String,
    val title: String,
    val body: String,
    val timestampMs: Long,
    val isPrivateVisibility: Boolean,
    val isOngoingSystemService: Boolean = false,
)

data class FilteredNotificationDecision(
    val verdict: NotificationPrivacyVerdict,
    val safeToDisplayLocally: Boolean,
    val safeToSendToServer: Boolean,
    val sanitizedTitle: String,
    val sanitizedPreview: String,
    val reasonArabic: String,
)

/**
 * Local privacy filter run BEFORE any notification text is shown, stored, or sent to Gemini/OpenClaw.
 * Rule: if safety cannot be verified with certainty, DO NOT SEND.
 */
object NotificationPrivacyFilter {

    private val OTP_PATTERNS = listOf(
        Regex("\\b(?:otp|one[-\\s]?time\\s*password|verification\\s*code|2fa|auth\\s*code|security\\s*code)\\b", RegexOption.IGNORE_CASE),
        Regex("(?:رمز\\s*(?:التحقق|التأكيد|الأمان|الدخول|التفعيل)|كود\\s*(?:التحقق|التأكيد|التفعيل)|لا\\s*تشارك\\s*(?:هذا\\s*)?الرمز)", RegexOption.IGNORE_CASE),
        Regex("(?:^|\\s)\\d{4,8}(?:\\s|$)"),
    )

    private val BANKING_PATTERNS = listOf(
        Regex("\\b(?:iban|cvv|cvc|swift|debit\\s*card|credit\\s*card|bank\\s*transfer|balance)\\b", RegexOption.IGNORE_CASE),
        Regex("(?:حسابك\\s*البنكي|تحويل\\s*بنكي|خصم\\s*من\\s*بطاقتك|إيداع|رصيدك\\s*(?:الحالي|المتاح)|رقم\\s*البطاقة|بنك|فوري|انستاباي|instapay|vodafone\\s*cash)", RegexOption.IGNORE_CASE),
        Regex("\\b\\d{4}[-\\s]?\\d{4}[-\\s]?\\d{4}[-\\s]?\\d{4}\\b"),
    )

    private val AUTH_PASSWORD_PATTERNS = listOf(
        Regex("\\b(?:password\\s*reset|reset\\s*your\\s*password|passcode|login\\s*link|magic\\s*link|secret\\s*key|bearer)\\b", RegexOption.IGNORE_CASE),
        Regex("(?:إعادة\\s*تعيين\\s*كلمة\\s*المرور|كلمة\\s*(?:المرور|السر)|رابط\\s*تسجيل\\s*الدخول)", RegexOption.IGNORE_CASE),
    )

    private val FINANCIAL_PACKAGE_HINTS = listOf(
        "bank", "wallet", "pay", "instapay", "fawry", "cash", "cib", "nbe", "banquemisr", "qnb",
        "authenticator", "authy", "1password", "bitwarden", "lastpass",
    )

    fun evaluate(
        candidate: RawNotificationCandidate,
        listenerEnabled: Boolean,
        allowedPackages: Set<String>,
        enforceAllowlist: Boolean = true,
    ): FilteredNotificationDecision {
        if (!listenerEnabled) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_DISABLED,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "قراءة الإشعارات معطّلة من إعدادات المستخدم.",
            )
        }

        val cleanPkg = candidate.packageName.trim().lowercase()
        if (cleanPkg.isBlank() || candidate.isOngoingSystemService) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_PRIVATE_OR_UNCERTAIN,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "تم استبعاد إشعار غير محدد المصدر أو جاري في النظام.",
            )
        }

        if (enforceAllowlist && cleanPkg !in allowedPackages.map { it.trim().lowercase() }) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_PACKAGE_NOT_ALLOWED,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "التطبيق ($cleanPkg) غير مدرج ضمن قائمة التطبيقات المصرح بقراءة إشعاراتها.",
            )
        }

        if (candidate.isPrivateVisibility) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_PRIVATE_OR_UNCERTAIN,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "الإشعار مصنف خاص/سري (VISIBILITY_PRIVATE) وممنوع إرساله.",
            )
        }

        if (FINANCIAL_PACKAGE_HINTS.any { cleanPkg.contains(it) }) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_BANKING_OR_PAYMENT,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "تم حجب إشعار من تطبيق مالي أو تطبيق مصادقة لحماية الخصوصية.",
            )
        }

        val combined = "${candidate.title}\n${candidate.body}".trim()
        if (combined.isBlank()) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_PRIVATE_OR_UNCERTAIN,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "محتوى الإشعار فارغ أو غير قابل للتحقق من سلامته.",
            )
        }

        if (OTP_PATTERNS.any { it.containsMatchIn(combined) }) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_OTP_OR_VERIFICATION,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "تم رصد رمز تحقق / OTP وحجبه محلياً دون إرساله للخادم.",
            )
        }

        if (BANKING_PATTERNS.any { it.containsMatchIn(combined) }) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_BANKING_OR_PAYMENT,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "تم رصد إشعار بنكي أو معاملة مالية وحجبه محلياً.",
            )
        }

        if (AUTH_PASSWORD_PATTERNS.any { it.containsMatchIn(combined) }) {
            return FilteredNotificationDecision(
                verdict = NotificationPrivacyVerdict.BLOCKED_AUTH_OR_PASSWORD,
                safeToDisplayLocally = false,
                safeToSendToServer = false,
                sanitizedTitle = "",
                sanitizedPreview = "",
                reasonArabic = "تم حجب إشعار متعلق بكلمة المرور أو رابط تسجيل دخول.",
            )
        }

        return FilteredNotificationDecision(
            verdict = NotificationPrivacyVerdict.SAFE_TO_PROCESS,
            safeToDisplayLocally = true,
            safeToSendToServer = true,
            sanitizedTitle = candidate.title.trim().take(100),
            sanitizedPreview = candidate.body.trim().take(200),
            reasonArabic = "إشعار عام آمن خالٍ من OTP أو البيانات المالية بعد الفحص المحلي.",
        )
    }
}
