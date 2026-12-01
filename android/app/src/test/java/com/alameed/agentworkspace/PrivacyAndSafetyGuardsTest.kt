package com.alameed.agentworkspace

import com.alameed.agentworkspace.control.accessibility.AccessibilityGuard
import com.alameed.agentworkspace.control.accessibility.AccessibilityNodeSnapshot
import com.alameed.agentworkspace.control.notifications.NotificationPrivacyFilter
import com.alameed.agentworkspace.control.notifications.NotificationPrivacyVerdict
import com.alameed.agentworkspace.control.notifications.RawNotificationCandidate
import com.alameed.agentworkspace.control.pipeline.AgentCommandAnalyzer
import com.alameed.agentworkspace.control.saf.SafPathPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PrivacyAndSafetyGuardsTest {

    @Test
    fun `notification privacy filter blocks OTP banking auth private and non-allowlisted items`() {
        val allow = setOf("com.whatsapp", "com.slack")

        val otpBlocked = NotificationPrivacyFilter.evaluate(
            candidate = RawNotificationCandidate(
                packageName = "com.whatsapp",
                appLabel = "WhatsApp",
                title = "رمز التحقق",
                body = "كود التفعيل الخاص بك هو 492817 لا تشاركه",
                timestampMs = 1_000L,
                isPrivateVisibility = false,
            ),
            listenerEnabled = true,
            allowedPackages = allow,
        )
        assertEquals(NotificationPrivacyVerdict.BLOCKED_OTP_OR_VERIFICATION, otpBlocked.verdict)
        assertFalse(otpBlocked.safeToDisplayLocally)
        assertFalse(otpBlocked.safeToSendToServer)

        val bankBlocked = NotificationPrivacyFilter.evaluate(
            candidate = RawNotificationCandidate(
                packageName = "com.cib.mobilebanking",
                appLabel = "CIB",
                title = "تم الخصم",
                body = "تم خصم من بطاقتك مبلغ 500 جنيه",
                timestampMs = 1_000L,
                isPrivateVisibility = false,
            ),
            listenerEnabled = true,
            allowedPackages = setOf("com.cib.mobilebanking"),
        )
        assertEquals(NotificationPrivacyVerdict.BLOCKED_BANKING_OR_PAYMENT, bankBlocked.verdict)
        assertFalse(bankBlocked.safeToSendToServer)

        val privateBlocked = NotificationPrivacyFilter.evaluate(
            candidate = RawNotificationCandidate(
                packageName = "com.whatsapp",
                appLabel = "WhatsApp",
                title = "رسالة",
                body = "نص عادي",
                timestampMs = 1_000L,
                isPrivateVisibility = true,
            ),
            listenerEnabled = true,
            allowedPackages = allow,
        )
        assertEquals(NotificationPrivacyVerdict.BLOCKED_PRIVATE_OR_UNCERTAIN, privateBlocked.verdict)

        val nonAllowlisted = NotificationPrivacyFilter.evaluate(
            candidate = RawNotificationCandidate(
                packageName = "com.unknown.app",
                appLabel = "Unknown",
                title = "تنبيه",
                body = "تم تحديث المشروع",
                timestampMs = 1_000L,
                isPrivateVisibility = false,
            ),
            listenerEnabled = true,
            allowedPackages = allow,
        )
        assertEquals(NotificationPrivacyVerdict.BLOCKED_PACKAGE_NOT_ALLOWED, nonAllowlisted.verdict)

        val safeNotif = NotificationPrivacyFilter.evaluate(
            candidate = RawNotificationCandidate(
                packageName = "com.slack",
                appLabel = "Slack",
                title = "Madar Team",
                body = "اجتماع مراجعة خطة العمل يبدأ الساعة الثالثة",
                timestampMs = 1_000L,
                isPrivateVisibility = false,
            ),
            listenerEnabled = true,
            allowedPackages = allow,
        )
        assertEquals(NotificationPrivacyVerdict.SAFE_TO_PROCESS, safeNotif.verdict)
        assertTrue(safeNotif.safeToDisplayLocally)
        assertTrue(safeNotif.safeToSendToServer)
    }

    @Test
    fun `accessibility guard blocks password fields OTP inputs and CVV hints`() {
        val passwordNode = AccessibilityNodeSnapshot(
            packageName = "com.example.login",
            className = "android.widget.EditText",
            viewId = "login_field",
            text = "MySecret",
            contentDescription = "",
            hintText = "Enter text",
            isPassword = true,
            inputType = 0x81,
            isClickable = true,
            isEditable = true,
        )
        assertTrue(AccessibilityGuard.isSensitiveNode(passwordNode))
        assertNull(AccessibilityGuard.sanitizeNodeLabelForDisplay(passwordNode))

        val otpNode = AccessibilityNodeSnapshot(
            packageName = "com.example.auth",
            className = "android.widget.EditText",
            viewId = "otp_input_box",
            text = "839201",
            contentDescription = "OTP verification",
            hintText = "رمز التحقق",
            isPassword = false,
            inputType = 2,
            isClickable = true,
            isEditable = true,
        )
        assertTrue(AccessibilityGuard.isSensitiveNode(otpNode))

        val normalButton = AccessibilityNodeSnapshot(
            packageName = "com.example.notes",
            className = "android.widget.Button",
            viewId = "btn_save",
            text = "حفظ الملاحظة",
            contentDescription = "حفظ الملاحظة",
            hintText = "",
            isPassword = false,
            inputType = 0,
            isClickable = true,
            isEditable = false,
        )
        assertFalse(AccessibilityGuard.isSensitiveNode(normalButton))
        assertEquals("حفظ الملاحظة", AccessibilityGuard.sanitizeNodeLabelForDisplay(normalButton))
    }

    @Test
    fun `saf path policy blocks path traversal and cross-authority uris`() {
        assertNull(SafPathPolicy.sanitizeSingleFileName("../secret.txt"))
        assertNull(SafPathPolicy.sanitizeSingleFileName("sub/file.txt"))
        assertNotNull(SafPathPolicy.sanitizeSingleFileName("madar_report.txt"))

        val granted = setOf("content://com.android.externalstorage.documents/tree/primary%3ADocuments")
        assertTrue(
            SafPathPolicy.isUriWithinGrantedTrees(
                "content://com.android.externalstorage.documents/tree/primary%3ADocuments/document/primary%3ADocuments%2Fnote.txt",
                granted,
            ),
        )
        assertFalse(
            SafPathPolicy.isUriWithinGrantedTrees(
                "content://com.evil.provider/tree/primary%3ADocuments/note.txt",
                granted,
            ),
        )
    }

    @Test
    fun `arabic command analyzer classifies control security and halts ambiguous requests`() {
        assertEquals("device_security_audit", AgentCommandAnalyzer.analyzeLocally("فحص أمان الجهاز").request.operationType)
        assertEquals("open_app", AgentCommandAnalyzer.analyzeLocally("افتح تطبيق الإعدادات").request.operationType)
        assertEquals("saf_write_file", AgentCommandAnalyzer.analyzeLocally("اكتب ملف تقرير").request.operationType)
        assertEquals("read_notifications", AgentCommandAnalyzer.analyzeLocally("اقرأ الإشعارات").request.operationType)

        val ambiguous = AgentCommandAnalyzer.analyzeLocally("نفذ الشيء المعتاد فوراً")
        assertTrue(ambiguous.isAmbiguous)
        assertEquals("ambiguous_unclassified_action", ambiguous.request.operationType)
    }
}
