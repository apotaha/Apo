package com.alameed.agentworkspace

import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.control.pipeline.AgentCommandDispatcher
import com.alameed.agentworkspace.control.pipeline.ControlActionExecutor
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.data.InMemoryAuditLogStore
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.SystemPermissionBridge
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CommandPipelineAndKillSwitchTest {

    private class MutableClock(var now: Long = 1_710_000_000_000L) : MadarClock {
        override fun nowMs(): Long = now
    }

    private class ConfigurableBridge(
        var accessibilityEnabled: Boolean = true,
        var overlayGranted: Boolean = false,
        var notificationsEnabled: Boolean = true,
        var safGranted: Boolean = true,
        var micGranted: Boolean = true,
    ) : SystemPermissionBridge {
        override val sdkInt: Int = 35
        override fun isPermissionDeclaredInManifest(permission: String): Boolean = true
        override fun isRuntimePermissionGranted(permission: String): Boolean = micGranted
        override fun wasRuntimePermissionPreviouslyRequested(permission: String): Boolean = false
        override fun isNotificationListenerEnabled(): Boolean = notificationsEnabled
        override fun isNotificationListenerServiceRegistered(): Boolean = true
        override fun isAccessibilityServiceEnabled(): Boolean = accessibilityEnabled
        override fun isAccessibilityServiceRegistered(): Boolean = true
        override fun canDrawOverlays(): Boolean = overlayGranted
        override fun isUsageAccessGranted(): Boolean = false
        override fun hasPersistedSafTreeUri(): Boolean = safGranted
    }

    private class RecordingExecutor(
        private val inFlightGate: CompletableDeferred<Unit>? = null,
    ) : ControlActionExecutor {
        val executedRequests = mutableListOf<AgentOperationRequest>()

        override suspend fun executeAuthorized(request: AgentOperationRequest): AppResult<String> {
            inFlightGate?.await()
            executedRequests.add(request)
            return AppResult.Success("executed:${request.operationType}")
        }
    }

    @Test
    fun `rejects execution when required system permission is missing`() = runTest {
        val auditStore = InMemoryAuditLogStore()
        val bridge = ConfigurableBridge(accessibilityEnabled = false)
        val killSwitch = KillSwitchController(auditStore, MutableClock())
        val engine = MadarPermissionApprovalEngine(RealPermissionInspector(bridge), auditStore, MutableClock())
        val executor = RecordingExecutor()
        val dispatcher = AgentCommandDispatcher(killSwitch, engine, auditStore, executor)

        val result = dispatcher.submitCommand("انقر على زر الإرسال")
        assertTrue(result is AppResult.Failure)
        assertEquals("MISSING_SYSTEM_PERMISSION", (result as AppResult.Failure).code)
        assertTrue(executor.executedRequests.isEmpty())
        assertTrue(auditStore.listEntries().any { it.decision == AuditUserDecision.BLOCKED_MISSING_PERMISSION })
    }

    @Test
    fun `pauses sensitive command without executing until explicit single-use approval and blocks replay`() = runTest {
        val clock = MutableClock()
        val auditStore = InMemoryAuditLogStore()
        val bridge = ConfigurableBridge(accessibilityEnabled = true)
        val killSwitch = KillSwitchController(auditStore, clock)
        val engine = MadarPermissionApprovalEngine(RealPermissionInspector(bridge), auditStore, clock)
        val executor = RecordingExecutor()
        val dispatcher = AgentCommandDispatcher(killSwitch, engine, auditStore, executor)

        val firstAttempt = dispatcher.submitCommand("انقر على زر حفظ")
        assertTrue(firstAttempt is AppResult.Failure)
        assertEquals("AWAITING_USER_APPROVAL", (firstAttempt as AppResult.Failure).code)
        assertTrue(executor.executedRequests.isEmpty())

        val pendingTicket = dispatcher.state.value.pendingApprovalTicket
        val pendingReq = dispatcher.state.value.pendingRequest
        assertNotNull(pendingTicket)
        assertNotNull(pendingReq)

        // Mutated parameter attempt must fail fingerprint verification
        val tamperedReq = pendingReq!!.copy(parameters = mapOf("query" to "tampered"))
        val tamperedRes = dispatcher.resolvePendingApproval(pendingTicket!!, approved = true, verificationRequest = tamperedReq)
        assertTrue(tamperedRes is AppResult.Failure)
        assertEquals("FINGERPRINT_MISMATCH", (tamperedRes as AppResult.Failure).code)
        assertTrue(executor.executedRequests.isEmpty())

        // Fresh valid approval executes once
        val secondAttempt = dispatcher.submitCommand("انقر على زر حفظ")
        assertEquals("AWAITING_USER_APPROVAL", (secondAttempt as AppResult.Failure).code)
        val ticket2 = dispatcher.state.value.pendingApprovalTicket!!
        val req2 = dispatcher.state.value.pendingRequest!!

        val approvedRes = dispatcher.resolvePendingApproval(ticket2, approved = true, verificationRequest = req2)
        assertTrue(approvedRes is AppResult.Success)
        assertEquals(1, executor.executedRequests.size)

        // Replaying the same consumed ticket must fail
        val replayRes = dispatcher.resolvePendingApproval(ticket2, approved = true, verificationRequest = req2)
        assertTrue(replayRes is AppResult.Failure)
        assertEquals("ALREADY_CONSUMED", (replayRes as AppResult.Failure).code)
        assertEquals(1, executor.executedRequests.size)
    }

    @Test
    fun `user rejection blocks execution permanently for that ticket`() = runTest {
        val auditStore = InMemoryAuditLogStore()
        val bridge = ConfigurableBridge(safGranted = true)
        val killSwitch = KillSwitchController(auditStore, MutableClock())
        val engine = MadarPermissionApprovalEngine(RealPermissionInspector(bridge), auditStore, MutableClock())
        val executor = RecordingExecutor()
        val dispatcher = AgentCommandDispatcher(killSwitch, engine, auditStore, executor)

        val pending = dispatcher.submitCommand("اكتب ملف ملاحظات")
        assertEquals("AWAITING_USER_APPROVAL", (pending as AppResult.Failure).code)
        val ticket = dispatcher.state.value.pendingApprovalTicket!!
        val req = dispatcher.state.value.pendingRequest!!

        val rejected = dispatcher.resolvePendingApproval(ticket, approved = false, verificationRequest = req)
        assertTrue(rejected is AppResult.Failure)
        assertEquals("USER_REJECTED", (rejected as AppResult.Failure).code)
        assertTrue(executor.executedRequests.isEmpty())
        assertTrue(auditStore.listEntries().any { it.decision == AuditUserDecision.REJECTED })
    }

    @Test
    fun `kill switch rejects new commands cancels in-flight steps and does not auto-resume`() = runTest {
        val clock = MutableClock()
        val auditStore = InMemoryAuditLogStore()
        val bridge = ConfigurableBridge()
        val killSwitch = KillSwitchController(auditStore, clock)
        val engine = MadarPermissionApprovalEngine(RealPermissionInspector(bridge), auditStore, clock)
        val gate = CompletableDeferred<Unit>()
        val executor = RecordingExecutor(inFlightGate = gate)
        val dispatcher = AgentCommandDispatcher(killSwitch, engine, auditStore, executor)

        // Launch an in-flight normal command that waits on the gate inside executor
        val inFlightJob = async {
            dispatcher.submitCommand("فحص أمان الجهاز")
        }
        testScheduler.advanceUntilIdle()

        // Activate Kill Switch while in-flight job is suspended
        val ksState = killSwitch.activate("اختبار الإيقاف الفوري")
        assertTrue(ksState.isActive)
        assertEquals(1, ksState.cancelledPendingCount)
        assertTrue(inFlightJob.isCancelled)
        assertTrue(executor.executedRequests.isEmpty())

        // Must NOT auto-resume; subsequent command must be rejected immediately
        val blockedNext = dispatcher.submitCommand("فحص الصلاحيات")
        assertTrue(blockedNext is AppResult.Failure)
        assertEquals("KILL_SWITCH_ACTIVE", (blockedNext as AppResult.Failure).code)
        assertTrue(killSwitch.isActive)
        assertNull(dispatcher.state.value.pendingApprovalTicket)

        val decisions = auditStore.listEntries()
        assertTrue(
            decisions.any {
                it.decision == AuditUserDecision.KILL_SWITCH_TRIGGERED &&
                    it.executionStatus == AuditExecutionState.STOPPED_BY_KILL_SWITCH
            },
        )

        // Only explicit user reset re-enables control
        val resetState = killSwitch.resetByUser()
        assertFalse(resetState.isActive)
    }
}
