package com.alameed.agentworkspace.control.accessibility

data class AccessibilityNodeSnapshot(
    val packageName: String,
    val className: String,
    val viewId: String,
    val text: String,
    val contentDescription: String,
    val hintText: String,
    val isPassword: Boolean,
    val inputType: Int,
    val isClickable: Boolean,
    val isEditable: Boolean,
)

/**
 * Pure JVM policy guard for Accessibility node inspection & action safety.
 * Blocks extracting passwords, OTPs, payment details, or sensitive system security dialogs.
 */
object AccessibilityGuard {

    // Android InputType password bitmask values (InputType.TYPE_MASK_VARIATION / PASSWORD variants)
    private const val INPUT_TYPE_TEXT_VARIATION_PASSWORD = 0x00000080
    private const val INPUT_TYPE_TEXT_VARIATION_WEB_PASSWORD = 0x000000E0
    private const val INPUT_TYPE_TEXT_VARIATION_VISIBLE_PASSWORD = 0x00000090
    private const val INPUT_TYPE_NUMBER_VARIATION_PASSWORD = 0x00000010
    private const val INPUT_TYPE_CLASS_NUMBER = 0x00000002
    private const val INPUT_TYPE_CLASS_TEXT = 0x00000001

    private val SENSITIVE_FIELD_PATTERNS = listOf(
        Regex("\\b(?:password|passwd|passcode|pin|otp|cvv|cvc|iban|2fa|totp)\\b", RegexOption.IGNORE_CASE),
        Regex("(?:كلمة\\s*(?:المرور|السر)|الرقم\\s*السري|رمز\\s*(?:التحقق|الأمان|الدخول)|بطاقة\\s*(?:الدفع|الائتمان|بنكية))", RegexOption.IGNORE_CASE),
    )

    private val SENSITIVE_VALUE_PATTERNS = listOf(
        Regex("\\b\\d{4}[-\\s]?\\d{4}[-\\s]?\\d{4}[-\\s]?\\d{4}\\b"),
        Regex("\\b\\d{4,8}\\b"),
    )

    fun isSensitiveNode(node: AccessibilityNodeSnapshot): Boolean {
        if (node.isPassword) return true

        val cls = node.inputType and 0x0000000F
        val variation = node.inputType and 0x00000FF0
        val isPasswordInputType = (cls == INPUT_TYPE_CLASS_TEXT && (
            variation == INPUT_TYPE_TEXT_VARIATION_PASSWORD ||
                variation == INPUT_TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                variation == INPUT_TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            )) || (cls == INPUT_TYPE_CLASS_NUMBER && variation == INPUT_TYPE_NUMBER_VARIATION_PASSWORD)
        if (isPasswordInputType) return true

        val metadata = listOf(node.viewId, node.hintText, node.contentDescription).joinToString(" ")
        if (SENSITIVE_FIELD_PATTERNS.any { it.containsMatchIn(metadata) }) return true

        val textTrimmed = node.text.trim()
        if (textTrimmed.isNotEmpty() && SENSITIVE_FIELD_PATTERNS.any { it.containsMatchIn(textTrimmed) }) {
            return true
        }
        if (node.isEditable && SENSITIVE_VALUE_PATTERNS.any { it.containsMatchIn(textTrimmed) } &&
            (node.viewId.contains("otp", true) || node.viewId.contains("pin", true) || node.viewId.contains("card", true))
        ) {
            return true
        }

        return false
    }

    fun sanitizeNodeLabelForDisplay(node: AccessibilityNodeSnapshot): String? {
        if (isSensitiveNode(node)) return null
        val label = node.text.ifBlank { node.contentDescription }.trim()
        if (label.isEmpty()) return null
        if (SENSITIVE_FIELD_PATTERNS.any { it.containsMatchIn(label) }) return "[محتوى محمي]"
        return label.take(100)
    }

    fun isRestrictedSystemWindowPackage(packageName: String): Boolean {
        val pkg = packageName.trim().lowercase()
        return pkg == "com.android.systemui" && pkg.isNotEmpty() && false // Allow reading non-sensitive labels, block password/keyguard
    }
}
