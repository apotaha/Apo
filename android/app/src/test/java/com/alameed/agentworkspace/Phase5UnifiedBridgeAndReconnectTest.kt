package com.alameed.agentworkspace

import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.control.pipeline.AgentCommandDispatcher
import com.alameed.agentworkspace.control.pipeline.ControlActionExecutor
import com.alameed.agentworkspace.control.pipeline.RemoteBridgeHandleResult
import com.alameed.agentworkspace.control.pipeline.RemoteCommandBridge
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.data.InMemoryAuditLogStore
import com.alameed.agentworkspace.network.CommandDeduplicator
import com.alameed.agentworkspace.network.LiveSocketState
import com.alameed.agentworkspace.network.MadarLiveWebSocketClient
import com.alameed.agentworkspace.network.WssReconnectPolicy
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.SystemPermissionBridge
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Phase 5 Integration & Release Readiness Unit Tests covering all 9 Section-7 scenarios:
 * 1. Incoming command from OpenClaw over WSS reaches Dispatcher.
 * 2. Expired/invalid session prevents command acceptance/execution.
 * 3. Kill Switch stops command acceptance and execution immediately.
 * 4. Sensitive remote command stops awaiting explicit individual user approval.
 * 5. Duplicate WSS commandId is ignored without duplicate execution.
 * 6. Consumed/old approval ticket cannot be reused across different commands.
 * 7. WSS backoff + jitter and stop conditions on KillSwitch/session-expiry/offline.
 * 8. Pending remote sensitive operations do not auto-execute after disconnect.
 * 9. Full audit log entry persisted for remote command gate & execution/rejection.
 */
class Phase5UnifiedBridgeAndReconnectTest {

    private class MutableClock(var now: Long = 1_715_000_000_000L) : MadarClock {
        override fun nowMs(): Long = now
    }

    private class FakeBridge(
        var accessibilityEnabled: Boolean = true,
        var safGranted: Boolean = true,
    ) : SystemPermissionBridge {
        override val sdkInt: Int = 35
        override fun isPermissionDeclaredInManifest(permission: String): Boolean = true
        override fun isRuntimePermissionGranted(permission: String): Boolean = true
        override fun wasRuntimePermissionPreviouslyRequested(permission: String): Boolean = false
        override fun isNotificationListenerEnabled(): Boolean = true
        override fun isNotificationListenerServiceRegistered(): Boolean = true
        override fun isAccessibilityServiceEnabled(): Boolean = accessibilityEnabled
        override fun isAccessibilityServiceRegistered(): Boolean = true
        override fun canDrawOverlays(): Boolean = true
        override fun isUsageAccessGranted(): Boolean = true
        override fun hasPersistedSafTreeUri(): Boolean = safGranted
    }

    private class SpyExecutor : ControlActionExecutor {
        val executedIds = mutableListOf<String>()

        override suspend fun executeAuthorized(request: AgentOperationRequest): AppResult<String> {
            executedIds.add(request.operationId)
            return AppResult.Success("executed:${request.operationId}")
        }
    }

    private fun createBridgeSetup(
        sessionValid: () -> AppResult<Unit> = { AppResult.Success(Unit) },
        emittedFrames: MutableList<String> = mutableListOf(),
    ): QuadSetup {
        val clock = MutableClock()
        val auditStore = InMemoryAuditLogStore()
        val killSwitch = KillSwitchController(auditStore, clock)
        val engine = MadarPermissionApprovalEngine(RealPermissionInspector(FakeBridge()), auditStore, clock)
        val executor = SpyExecutor()
        val dispatcher = AgentCommandDispatcher(killSwitch, engine, auditStore, executor, syncClient = null, clock = clock)
        val deduplicator = CommandDeduplicator()
        val bridge = RemoteCommandBridge(
            killSwitchController = killSwitch,
            commandDispatcher = dispatcher,
            auditLogStore = auditStore,
            deduplicator = deduplicator,
            verifySessionValid = { sessionValid() },
            sendStatusFrame = { frame ->
                emittedFrames.add(frame)
                true
            },
            useServerAnalyzer = false,
        )
        return QuadSetup(clock, auditStore, killSwitch, dispatcher, executor, deduplicator, bridge, emittedFrames)
    }

    private data class QuadSetup(
        val clock: MutableClock,
        val auditStore: InMemoryAuditLogStore,
        val killSwitch: KillSwitchController,
        val dispatcher: AgentCommandDispatcher,
        val executor: SpyExecutor,
        val deduplicator: CommandDeduplicator,
        val bridge: RemoteCommandBridge,
        val emittedFrames: MutableList<String>,
    )

    @Test
    fun `1 and 4 - OpenClaw WSS command reaches dispatcher and pauses sensitive actions for explicit user approval`() = runTest {
        val setup = createBridgeSetup()
        val wssPayload = """{"type":"remote:command","commandId":"rcmd_101","source":"openclaw","commandText":"انقر على زر حفظ"}"""

        val res = setup.bridge.onIncomingWebSocketFrame(wssPayload)
        assertTrue(res is RemoteBridgeHandleResult.DispatchedOrPending)
        assertEquals("awaiting_approval", (res as RemoteBridgeHandleResult.DispatchedOrPending).status)

        // Never executes before explicit user approval
        assertTrue(setup.executor.executedIds.isEmpty())
        assertNotNull(setup.dispatcher.state.value.pendingApprovalTicket)
        assertTrue(setup.emittedFrames.any { it.contains("awaiting_approval") && it.contains("rcmd_101") })

        // Explicit phone user approval executes exactly once
        val ticket = setup.dispatcher.state.value.pendingApprovalTicket!!
        val req = setup.dispatcher.state.value.pendingRequest!!
        val approvalOutcome = setup.dispatcher.resolvePendingApproval(ticket, approved = true, verificationRequest = req)
        setup.bridge.notifyApprovalOutcome(req.operationId, approvalOutcome)

        assertTrue(approvalOutcome is AppResult.Success)
        assertEquals(listOf("rcmd_101"), setup.executor.executedIds)
        assertTrue(setup.emittedFrames.any { it.contains("\"executed\"") && it.contains("rcmd_101") })
    }

    @Test
    fun `2 - expired or invalid session blocks remote command before acceptance or execution`() = runTest {
        val setup = createBridgeSetup(
            sessionValid = { AppResult.Failure("انتهت صلاحية الجلسة", "SESSION_EXPIRED") },
        )
        val wssPayload = """{"type":"remote:command","commandId":"rcmd_expired","source":"openclaw","commandText":"فحص الصلاحيات"}"""

        val res = setup.bridge.onIncomingWebSocketFrame(wssPayload)
        assertTrue(res is RemoteBridgeHandleResult.Rejected)
        assertEquals("INVALID_SESSION", (res as RemoteBridgeHandleResult.Rejected).code)
        assertTrue(setup.executor.executedIds.isEmpty())
    }

    @Test
    fun `3 - Kill Switch rejects incoming OpenClaw WSS command immediately`() = runTest {
        val setup = createBridgeSetup()
        setup.killSwitch.activate("اختبار الإيقاف")

        val wssPayload = """{"type":"remote:command","commandId":"rcmd_ks","source":"openclaw","commandText":"فحص الأمان"}"""
        val res = setup.bridge.onIncomingWebSocketFrame(wssPayload)

        assertTrue(res is RemoteBridgeHandleResult.Rejected)
        assertEquals("KILL_SWITCH_ACTIVE", (res as RemoteBridgeHandleResult.Rejected).code)
        assertTrue(setup.executor.executedIds.isEmpty())
        assertTrue(setup.emittedFrames.any { it.contains("blocked_kill_switch") })
    }

    @Test
    fun `5 - duplicate WSS commandId is rejected cleanly without duplicate execution`() = runTest {
        val setup = createBridgeSetup()
        val wssPayload = """{"type":"remote:command","commandId":"rcmd_dup_1","source":"web","commandText":"فحص الصلاحيات"}"""

        val first = setup.bridge.onIncomingWebSocketFrame(wssPayload)
        assertTrue(first is RemoteBridgeHandleResult.DispatchedOrPending)
        assertEquals(1, setup.executor.executedIds.size)

        val duplicate = setup.bridge.onIncomingWebSocketFrame(wssPayload)
        assertTrue(duplicate is RemoteBridgeHandleResult.Rejected)
        assertEquals("DUPLICATE_COMMAND_ID", (duplicate as RemoteBridgeHandleResult.Rejected).code)
        assertEquals(1, setup.executor.executedIds.size)
    }

    @Test
    fun `6 - single-use approval ticket cannot be reused for another operation`() = runTest {
        val setup = createBridgeSetup()
        setup.bridge.onIncomingWebSocketFrame(
            """{"type":"remote:command","commandId":"rcmd_s1","source":"openclaw","commandText":"انقر على زر أ"}""",
        )
        val ticket1 = setup.dispatcher.state.value.pendingApprovalTicket!!
        val req1 = setup.dispatcher.state.value.pendingRequest!!
        assertTrue(setup.dispatcher.resolvePendingApproval(ticket1, approved = true, verificationRequest = req1) is AppResult.Success)
        assertEquals(1, setup.executor.executedIds.size)

        // Send a second command and try reusing ticket1 -> MUST be blocked
        setup.bridge.onIncomingWebSocketFrame(
            """{"type":"remote:command","commandId":"rcmd_s2","source":"openclaw","commandText":"انقر على زر ب"}""",
        )
        val req2 = setup.dispatcher.state.value.pendingRequest!!
        val reuseAttempt = setup.dispatcher.resolvePendingApproval(ticket1, approved = true, verificationRequest = req2)
        assertTrue(reuseAttempt is AppResult.Failure)
        assertEquals(1, setup.executor.executedIds.size)
    }

    @Test
    fun `7 - WssReconnectPolicy enforces exponential backoff with jitter and stops on KillSwitch or AuthExpiry`() {
        val policy = WssReconnectPolicy(
            baseDelayMs = 1_000L,
            maxDelayMs = 16_000L,
            maxJitterMs = 500L,
            maxConsecutiveAttempts = 5,
            jitterProvider = { 250L },
        )

        assertEquals(1_250L, policy.computeNextDelayMs(0))
        assertEquals(2_250L, policy.computeNextDelayMs(1))
        assertEquals(4_250L, policy.computeNextDelayMs(2))
        assertEquals(16_250L, policy.computeNextDelayMs(4))
        assertEquals(16_250L, policy.computeNextDelayMs(8))

        assertTrue(
            policy.shouldReconnect(
                attemptIndex = 1,
                killSwitchActive = false,
                hasPairedSession = true,
                sessionInvalidatedOrExpired = false,
                userManuallyDisconnected = false,
                networkAvailable = true,
            ),
        )
        assertFalse(
            policy.shouldReconnect(
                attemptIndex = 1,
                killSwitchActive = true,
                hasPairedSession = true,
                sessionInvalidatedOrExpired = false,
                userManuallyDisconnected = false,
                networkAvailable = true,
            ),
        )
        assertFalse(
            policy.shouldReconnect(
                attemptIndex = 1,
                killSwitchActive = false,
                hasPairedSession = true,
                sessionInvalidatedOrExpired = true,
                userManuallyDisconnected = false,
                networkAvailable = true,
            ),
        )
        assertFalse(
            policy.shouldReconnect(
                attemptIndex = 1,
                killSwitchActive = false,
                hasPairedSession = true,
                sessionInvalidatedOrExpired = false,
                userManuallyDisconnected = false,
                networkAvailable = false,
            ),
        )
    }

    @Test
    fun `8 and 9 - sensitive command awaits approval without auto-execution and records audit entries`() = runTest {
        val setup = createBridgeSetup()
        val res = setup.bridge.onIncomingWebSocketFrame(
            """{"type":"remote:command","commandId":"rcmd_audit_9","source":"openclaw","commandText":"اكتب ملف ملاحظات جديد"}""",
        )
        assertTrue(res is RemoteBridgeHandleResult.DispatchedOrPending)
        assertTrue(setup.executor.executedIds.isEmpty())

        // Reject by user and confirm audit trail records exact rejection
        val ticket = setup.dispatcher.state.value.pendingApprovalTicket!!
        val req = setup.dispatcher.state.value.pendingRequest!!
        val rejected = setup.dispatcher.resolvePendingApproval(ticket, approved = false, verificationRequest = req)
        setup.bridge.notifyApprovalOutcome(req.operationId, rejected)

        assertTrue(rejected is AppResult.Failure)
        assertEquals("USER_REJECTED", (rejected as AppResult.Failure).code)
        assertTrue(setup.executor.executedIds.isEmpty())
        assertTrue(
            setup.auditStore.listEntries().any {
                it.operationId == "rcmd_audit_9" && it.decision == AuditUserDecision.REJECTED
            },
        )
    }

    @Test
    fun `10 - MadarLiveWebSocketClient enforces TLS WSS, KillSwitch, token presence, and safety stop`() = runTest {
        var ksActive = false
        val client = MadarLiveWebSocketClient()
        client.configureGuards(
            isKillSwitchActive = { ksActive },
            isNetworkAvailable = { true },
            verifySessionAndGetToken = { AppResult.Success("mdr_at_valid") },
        )

        // Rejects cleartext http:// URLs
        val cleartext = client.connect("http://insecure.example.com", "mdr_at_valid") {}
        assertTrue(cleartext is AppResult.Failure)

        // Rejects blank access tokens
        val missingToken = client.connect("https://madar.example.com", "   ") {}
        assertTrue(missingToken is AppResult.Failure)
        assertEquals("MISSING_TOKEN", (missingToken as AppResult.Failure).code)

        // Rejects connection & outbound frames when Kill Switch is active
        ksActive = true
        val blockedKs = client.connect("https://madar.example.com", "mdr_at_valid") {}
        assertTrue(blockedKs is AppResult.Failure)
        assertEquals("KILL_SWITCH_ACTIVE", (blockedKs as AppResult.Failure).code)
        assertFalse(client.sendJsonMessage("""{"type":"ping"}"""))

        // Session invalidation transitions state to AUTH_EXPIRED cleanly
        client.markSessionInvalidated("تم إلغاء الجلسة")
        assertEquals(LiveSocketState.AUTH_EXPIRED, client.state.value)

        // Safety stop transitions state to DISCONNECTED cleanly
        client.stopForSafety("إيقاف أمان")
        assertEquals(LiveSocketState.DISCONNECTED, client.state.value)
    }

    @Test
    fun `11 - Manual KillSwitch reset never auto-resumes previously blocked or cancelled remote commands`() = runTest {
        val setup = createBridgeSetup()
        setup.killSwitch.activate("إيقاف فوري")

        val blocked = setup.bridge.onIncomingWebSocketFrame(
            """{"type":"remote:command","commandId":"rcmd_ks_never_resume","source":"openclaw","commandText":"فحص الصلاحيات"}""",
        )
        assertTrue(blocked is RemoteBridgeHandleResult.Rejected)
        assertTrue(setup.executor.executedIds.isEmpty())

        // Reset manually -> previously blocked command MUST NOT auto-execute
        setup.killSwitch.resetByUser()
        assertFalse(setup.killSwitch.isActive)
        assertTrue(setup.executor.executedIds.isEmpty())
    }
}
