package com.alameed.agentworkspace

import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.approval.ApprovalDecisionResult
import com.alameed.agentworkspace.approval.ApprovalEvaluation
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.approval.OperationClassification
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.data.InMemoryAuditLogStore
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.SystemPermissionBridge
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MadarPermissionApprovalEngineTest {

    private class MutableClock(var currentMs: Long = 1_700_000_000_000L) : MadarClock {
        override fun nowMs(): Long = currentMs
    }

    private class FakeBridge(
        override val sdkInt: Int = 35,
        var accessibilityDeclared: Boolean = true,
        var accessibilityEnabled: Boolean = false,
    ) : SystemPermissionBridge {
        override fun isPermissionDeclaredInManifest(permission: String): Boolean = true
        override fun isRuntimePermissionGranted(permission: String): Boolean = true
        override fun wasRuntimePermissionPreviouslyRequested(permission: String): Boolean = false
        override fun isNotificationListenerEnabled(): Boolean = false
        override fun isNotificationListenerServiceRegistered(): Boolean = true
        override fun isAccessibilityServiceEnabled(): Boolean = accessibilityEnabled
        override fun isAccessibilityServiceRegistered(): Boolean = accessibilityDeclared
        override fun canDrawOverlays(): Boolean = false
        override fun isUsageAccessGranted(): Boolean = false
        override fun hasPersistedSafTreeUri(): Boolean = false
    }

    @Test
    fun `classifies normal, permission-needed, sensitive, unsupported, and unknown operations`() = runTest {
        val auditStore = InMemoryAuditLogStore()
        val engine = MadarPermissionApprovalEngine(
            permissionInspector = RealPermissionInspector(FakeBridge()),
            auditLogStore = auditStore,
            clock = MutableClock(),
        )

        val normal = engine.evaluate(
            AgentOperationRequest(
                operationId = "op-1",
                operationType = "inspect_permissions",
                operationNameArabic = "فحص الصلاحيات",
                target = "system",
                reasonArabic = "فحص الحالة",
                expectedImpactArabic = "قراءة فقط",
            ),
        )
        assertTrue(normal is ApprovalEvaluation.NormalOperationPermitted)

        val needPerm = engine.evaluate(
            AgentOperationRequest(
                operationId = "op-2",
                operationType = "accessibility_tap",
                operationNameArabic = "نقر عبر الوصول",
                target = "com.example",
                reasonArabic = "اختبار",
                expectedImpactArabic = "ضغط",
            ),
        )
        assertTrue(needPerm is ApprovalEvaluation.SystemPermissionNeeded)

        val sensitive = engine.evaluate(
            AgentOperationRequest(
                operationId = "op-3",
                operationType = "send_external_message",
                operationNameArabic = "إرسال رسالة",
                target = "WhatsApp:+201202592004",
                reasonArabic = "إبلاغ",
                expectedImpactArabic = "إرسال خارجي",
                parameters = mapOf("recipient" to "+201202592004"),
            ),
        )
        assertTrue(sensitive is ApprovalEvaluation.IndividualApprovalRequired)

        val unsupported = engine.evaluate(
            AgentOperationRequest(
                operationId = "op-4",
                operationType = "bypass_tls",
                operationNameArabic = "تجاوز TLS",
                target = "network",
                reasonArabic = "غير مسموح",
                expectedImpactArabic = "ممنوع",
            ),
        )
        assertTrue(unsupported is ApprovalEvaluation.OperationUnsupported)

        val unknown = engine.evaluate(
            AgentOperationRequest(
                operationId = "op-5",
                operationType = "unrecognized_custom_action",
                operationNameArabic = "عملية مبهمة",
                target = "unknown",
                reasonArabic = "غير محدد",
                expectedImpactArabic = "مجهول",
            ),
        )
        assertTrue(unknown is ApprovalEvaluation.UnknownRiskHalted)
        assertEquals(
            OperationClassification.UNKNOWN_OR_UNDETERMINED_RISK,
            (unknown as ApprovalEvaluation.UnknownRiskHalted).ticket.classification,
        )
    }

    @Test
    fun `prevents approval reuse, parameter tampering, and expired approvals across restart`() = runTest {
        val clock = MutableClock()
        val auditStore = InMemoryAuditLogStore()
        val inspector = RealPermissionInspector(FakeBridge())

        val engine1 = MadarPermissionApprovalEngine(inspector, auditStore, clock, ticketTtlMs = 60_000L)
        val req = AgentOperationRequest(
            operationId = "op-sensitive-1",
            operationType = "send_external_message",
            operationNameArabic = "إرسال واتساب",
            target = "WhatsApp:+201202592004",
            reasonArabic = "تقرير",
            expectedImpactArabic = "إرسال",
            parameters = mapOf("msg" to "report_a"),
        )
        val eval = engine1.evaluate(req) as ApprovalEvaluation.IndividualApprovalRequired

        // 1. Parameter mismatch must be rejected
        val tamperedReq = req.copy(parameters = mapOf("msg" to "different_payload"))
        val mismatchResult = engine1.submitUserDecision(eval.ticket, tamperedReq, approved = true)
        assertTrue(mismatchResult is ApprovalDecisionResult.BlockedInvalidOrReplay)
        assertEquals(
            "FINGERPRINT_MISMATCH",
            (mismatchResult as ApprovalDecisionResult.BlockedInvalidOrReplay).reasonCode,
        )

        // 2. Fresh request -> approve once -> replay after simulated restart (new engine instance sharing store)
        val req2 = req.copy(operationId = "op-sensitive-2")
        val eval2 = engine1.evaluate(req2) as ApprovalEvaluation.IndividualApprovalRequired
        val approvedFirst = engine1.submitUserDecision(eval2.ticket, req2, approved = true)
        assertTrue(approvedFirst is ApprovalDecisionResult.ApprovedForOperation)

        val engineAfterRestart = MadarPermissionApprovalEngine(inspector, auditStore, clock)
        val replayAttempt = engineAfterRestart.submitUserDecision(eval2.ticket, req2, approved = true)
        assertTrue(replayAttempt is ApprovalDecisionResult.BlockedInvalidOrReplay)
        assertEquals(
            "ALREADY_CONSUMED",
            (replayAttempt as ApprovalDecisionResult.BlockedInvalidOrReplay).reasonCode,
        )

        // 3. Expired ticket must be rejected
        val req3 = req.copy(operationId = "op-sensitive-3")
        val eval3 = engineAfterRestart.evaluate(req3) as ApprovalEvaluation.IndividualApprovalRequired
        clock.currentMs += 61_000L
        val expiredAttempt = engineAfterRestart.submitUserDecision(eval3.ticket, req3, approved = true)
        assertTrue(expiredAttempt is ApprovalDecisionResult.BlockedInvalidOrReplay)
        assertEquals(
            "APPROVAL_EXPIRED",
            (expiredAttempt as ApprovalDecisionResult.BlockedInvalidOrReplay).reasonCode,
        )

        val decisions = auditStore.listEntries().map { it.decision }
        assertTrue(decisions.contains(AuditUserDecision.APPROVED))
        assertTrue(decisions.contains(AuditUserDecision.EXPIRED))
        assertTrue(decisions.contains(AuditUserDecision.BLOCKED_REPLAY_OR_MISMATCH))
    }
}
