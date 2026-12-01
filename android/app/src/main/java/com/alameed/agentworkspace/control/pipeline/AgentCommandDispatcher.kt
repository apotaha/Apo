package com.alameed.agentworkspace.control.pipeline

import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.approval.ApprovalDecisionResult
import com.alameed.agentworkspace.approval.ApprovalEvaluation
import com.alameed.agentworkspace.approval.ApprovalTicket
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.approval.OperationFingerprint
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.core.SystemMadarClock
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.network.AndroidSyncClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class CommandDispatcherUiState(
    val isBusy: Boolean = false,
    val lastCommandText: String = "",
    val lastStatusArabic: String? = null,
    val isError: Boolean = false,
    val pendingApprovalTicket: ApprovalTicket? = null,
    val pendingRequest: AgentOperationRequest? = null,
    val lastSyncNoteArabic: String? = null,
)

/**
 * Enforces the mandatory 10-step execution pipeline for ALL control commands (Voice, Floating, UI, Agent):
 * 1. Receive -> 2. Analyze -> 3. Identify operation type -> 4. RealPermissionInspector ->
 * 5. KillSwitch check -> 6. MadarPermissionApprovalEngine -> 7. User approval if required ->
 * 8. Execute authorized step only -> 9. Record in DataStoreAuditLogStore -> 10. Sync to server (HTTPS/WSS).
 */
class AgentCommandDispatcher(
    private val killSwitchController: KillSwitchController,
    private val approvalEngine: MadarPermissionApprovalEngine,
    private val auditLogStore: AuditLogStore,
    private val executor: ControlActionExecutor,
    private val syncClient: AndroidSyncClient? = null,
    private val clock: MadarClock = SystemMadarClock,
) {
    private val _state = MutableStateFlow(CommandDispatcherUiState())
    val state: StateFlow<CommandDispatcherUiState> = _state.asStateFlow()

    init {
        killSwitchController.registerOnStopListener {
            _state.update {
                it.copy(
                    isBusy = false,
                    pendingApprovalTicket = null,
                    pendingRequest = null,
                    lastStatusArabic = "🛑 تم إيقاف استقبال وتنفيذ الأوامر فوراً عبر STOP / KILL SWITCH.",
                    isError = true,
                )
            }
        }
    }

    suspend fun submitCommand(
        rawCommandText: String,
        source: String = "app",
        parametersOverride: Map<String, String> = emptyMap(),
        useServerAnalyzerIfPaired: Boolean = false,
        commandIdOverride: String? = null,
    ): AppResult<String> {
        val generationAtStart = killSwitchController.currentGeneration
        currentCoroutineContext().job.let { killSwitchController.trackExecutionJob(it) }

        if (killSwitchController.isActive) {
            val msg = "تم رفض الأمر: وضع STOP / KILL SWITCH مفعّل ولا تُستقبل أوامر جديدة إلا بعد إعادة التمكين يدوياً."
            _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = true) }
            return AppResult.Failure(msg, "KILL_SWITCH_ACTIVE")
        }

        _state.update { it.copy(isBusy = true, lastCommandText = rawCommandText, isError = false) }

        // Step 2 & 3: Analyze command and identify operationType
        var analyzed = AgentCommandAnalyzer.analyzeLocally(rawCommandText, parametersOverride)
        if (!commandIdOverride.isNullOrBlank()) {
            analyzed = analyzed.copy(
                request = analyzed.request.copy(operationId = commandIdOverride.trim()),
            )
        }
        if (useServerAnalyzerIfPaired && syncClient != null) {
            val remote = syncClient.analyzeCommandOnServer(rawCommandText, source)
            if (remote is AppResult.Success) {
                val dto = remote.data
                analyzed = CommandAnalysisResult(
                    request = analyzed.request.copy(
                        operationType = dto.operationType,
                        operationNameArabic = dto.operationNameArabic,
                        target = dto.target,
                        reasonArabic = dto.reasonArabic,
                        expectedImpactArabic = dto.expectedImpactArabic,
                        parameters = analyzed.request.parameters + dto.parameters,
                    ),
                    isAmbiguous = dto.isAmbiguous,
                    assistantReplyArabic = dto.assistantReplyArabic,
                    analyzerSource = "server_gemini_or_deterministic",
                )
            }
        }

        if (killSwitchController.isActive || killSwitchController.currentGeneration != generationAtStart) {
            val msg = "توقف التنفيذ بسبب تفعيل Kill Switch أثناء تحليل الأمر."
            _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = true) }
            return AppResult.Failure(msg, "KILL_SWITCH_ACTIVE")
        }

        return submitStructuredRequest(analyzed.request, generationAtStart)
    }

    suspend fun submitStructuredRequest(
        request: AgentOperationRequest,
        expectedGeneration: Long = killSwitchController.currentGeneration,
    ): AppResult<String> {
        currentCoroutineContext().job.let { killSwitchController.trackExecutionJob(it) }

        // Step 5: Kill switch check BEFORE evaluation & dispatch
        if (killSwitchController.isActive || killSwitchController.currentGeneration != expectedGeneration) {
            val msg = "رُفضت العملية (${request.operationNameArabic}) لأن Kill Switch مفعّل."
            _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = true) }
            return AppResult.Failure(msg, "KILL_SWITCH_ACTIVE")
        }

        // Step 4 & 6: Inspect real permissions + evaluate via MadarPermissionApprovalEngine
        return when (val eval = approvalEngine.evaluate(request)) {
            is ApprovalEvaluation.NormalOperationPermitted -> {
                executeAndRecord(request, expectedGeneration)
            }

            is ApprovalEvaluation.SystemPermissionNeeded -> {
                val names = eval.missingPermissions.joinToString("، ") { it.titleArabic }
                val msg = "🔒 ${eval.messageArabic}: $names"
                _state.update {
                    it.copy(
                        isBusy = false,
                        pendingApprovalTicket = null,
                        pendingRequest = null,
                        lastStatusArabic = msg,
                        isError = true,
                    )
                }
                syncRecentAuditToServer()
                AppResult.Failure(msg, "MISSING_SYSTEM_PERMISSION")
            }

            is ApprovalEvaluation.OperationUnsupported -> {
                val msg = "⛔ ${eval.reasonArabic}"
                _state.update {
                    it.copy(
                        isBusy = false,
                        pendingApprovalTicket = null,
                        pendingRequest = null,
                        lastStatusArabic = msg,
                        isError = true,
                    )
                }
                syncRecentAuditToServer()
                AppResult.Failure(msg, "UNSUPPORTED_OPERATION")
            }

            is ApprovalEvaluation.IndividualApprovalRequired -> {
                val msg = "⏸ بانتظار موافقتك الفردية: ${eval.ticket.operationNameArabic}"
                _state.update {
                    it.copy(
                        isBusy = false,
                        pendingApprovalTicket = eval.ticket,
                        pendingRequest = request,
                        lastStatusArabic = msg,
                        isError = false,
                    )
                }
                AppResult.Failure(msg, "AWAITING_USER_APPROVAL")
            }

            is ApprovalEvaluation.UnknownRiskHalted -> {
                val msg = "⚠️ ${eval.reasonArabic}"
                _state.update {
                    it.copy(
                        isBusy = false,
                        pendingApprovalTicket = eval.ticket,
                        pendingRequest = request,
                        lastStatusArabic = msg,
                        isError = false,
                    )
                }
                AppResult.Failure(msg, "UNKNOWN_RISK_HALTED")
            }
        }
    }

    /**
     * Step 7 & 8: Resolve explicit single-use approval and execute ONLY if approved and KillSwitch is off.
     */
    suspend fun resolvePendingApproval(
        ticket: ApprovalTicket,
        approved: Boolean,
        verificationRequest: AgentOperationRequest? = _state.value.pendingRequest,
    ): AppResult<String> {
        val genAtClick = killSwitchController.currentGeneration
        val req = verificationRequest ?: return AppResult.Failure("لا يوجد طلب معلق للتحقق.", "NO_PENDING_REQ")

        if (killSwitchController.isActive) {
            val msg = "لا يمكن المتابعة لأن Kill Switch مفعّل."
            _state.update {
                it.copy(
                    isBusy = false,
                    pendingApprovalTicket = null,
                    pendingRequest = null,
                    lastStatusArabic = msg,
                    isError = true,
                )
            }
            return AppResult.Failure(msg, "KILL_SWITCH_ACTIVE")
        }

        val decision = approvalEngine.submitUserDecision(ticket, req, approved)
        _state.update { it.copy(pendingApprovalTicket = null, pendingRequest = null) }

        return when (decision) {
            is ApprovalDecisionResult.RejectedByUser -> {
                val msg = "🛑 ${decision.messageArabic}"
                _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = false) }
                syncRecentAuditToServer()
                AppResult.Failure(msg, "USER_REJECTED")
            }

            is ApprovalDecisionResult.BlockedInvalidOrReplay -> {
                val msg = "⛔ ${decision.messageArabic}"
                _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = true) }
                syncRecentAuditToServer()
                AppResult.Failure(msg, decision.reasonCode)
            }

            is ApprovalDecisionResult.ApprovedForOperation -> {
                executeAndRecord(req, genAtClick)
            }
        }
    }

    private suspend fun executeAndRecord(
        request: AgentOperationRequest,
        expectedGeneration: Long,
    ): AppResult<String> {
        // Re-check Kill Switch immediately before physical dispatch
        if (killSwitchController.isActive || killSwitchController.currentGeneration != expectedGeneration) {
            val nowMs = clock.nowMs()
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = request.operationId,
                    operationType = request.operationType,
                    requestedAtMs = nowMs,
                    decision = AuditUserDecision.KILL_SWITCH_TRIGGERED,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.STOPPED_BY_KILL_SWITCH,
                    fingerprintPrefix = OperationFingerprint.computeSha256(request).take(12),
                    summaryArabic = "أُلغيت الخطوة المعلقة (${request.operationNameArabic}) بسبب Kill Switch.",
                ),
            )
            val msg = "🛑 توقف التنفيذ فور تفعيل Kill Switch."
            _state.update { it.copy(isBusy = false, lastStatusArabic = msg, isError = true) }
            syncRecentAuditToServer()
            return AppResult.Failure(msg, "STOPPED_BY_KILL_SWITCH")
        }

        val execResult = try {
            executor.executeAuthorized(request)
        } catch (ce: CancellationException) {
            val nowMs = clock.nowMs()
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = request.operationId,
                    operationType = request.operationType,
                    requestedAtMs = nowMs,
                    decision = AuditUserDecision.KILL_SWITCH_TRIGGERED,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.STOPPED_BY_KILL_SWITCH,
                    fingerprintPrefix = OperationFingerprint.computeSha256(request).take(12),
                    summaryArabic = "أُوقفت العملية الجارية (${request.operationNameArabic}) فور الإلغاء.",
                ),
            )
            throw ce
        }

        val nowMs = clock.nowMs()
        val fpPrefix = OperationFingerprint.computeSha256(request).take(12)

        return when (execResult) {
            is AppResult.Success -> {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = request.operationId,
                        operationType = request.operationType,
                        requestedAtMs = nowMs,
                        decision = AuditUserDecision.CONTROL_EXECUTED,
                        decidedAtMs = nowMs,
                        executionStatus = AuditExecutionState.EXECUTED_SUCCESS,
                        fingerprintPrefix = fpPrefix,
                        summaryArabic = execResult.data,
                    ),
                )
                _state.update {
                    it.copy(isBusy = false, lastStatusArabic = "✅ ${execResult.data}", isError = false)
                }
                syncRecentAuditToServer(execResult.data, request.operationType, request.operationId)
                execResult
            }

            is AppResult.Failure -> {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = request.operationId,
                        operationType = request.operationType,
                        requestedAtMs = nowMs,
                        decision = AuditUserDecision.CONTROL_EXECUTION_FAILED,
                        decidedAtMs = nowMs,
                        executionStatus = AuditExecutionState.EXECUTION_FAILED,
                        fingerprintPrefix = fpPrefix,
                        summaryArabic = "تعذر التنفيذ (${request.operationType}): ${execResult.messageArabic}",
                    ),
                )
                _state.update {
                    it.copy(
                        isBusy = false,
                        lastStatusArabic = "⚠️ ${execResult.messageArabic}",
                        isError = true,
                    )
                }
                syncRecentAuditToServer()
                execResult
            }
        }
    }

    private suspend fun syncRecentAuditToServer(
        latestSummary: String? = null,
        opType: String? = null,
        operationId: String? = null,
    ) {
        val client = syncClient ?: return
        val recent = auditLogStore.listEntries().take(10)
        val syncRes = client.syncAuditEntries(recent)
        if (latestSummary != null && opType != null) {
            val frame = buildJsonObject {
                put("type", "execution:sync")
                if (!operationId.isNullOrBlank()) {
                    put("operationId", operationId)
                }
                put("operationType", opType)
                put("summary", latestSummary.take(120))
            }.toString()
            client.webSocketClient.sendJsonMessage(frame)
        }
        if (syncRes is AppResult.Success) {
            _state.update {
                it.copy(lastSyncNoteArabic = "تمت مزامنة السجل الآمن مع الخادم (${syncRes.data.inserted} إدخال جديد).")
            }
        }
    }
}
