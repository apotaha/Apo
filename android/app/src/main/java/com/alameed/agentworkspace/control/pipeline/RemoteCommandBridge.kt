package com.alameed.agentworkspace.control.pipeline

import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.network.CommandDeduplicator
import java.util.Collections
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

sealed interface RemoteBridgeHandleResult {
    data class DispatchedOrPending(
        val commandId: String,
        val status: String,
        val detailArabic: String,
    ) : RemoteBridgeHandleResult

    data class Rejected(
        val commandId: String,
        val code: String,
        val reasonArabic: String,
    ) : RemoteBridgeHandleResult

    data class NonCommandFrame(
        val frameType: String,
    ) : RemoteBridgeHandleResult
}

/**
 * Unified OpenClaw / Web -> Server -> Paired Device (WSS) -> AgentCommandDispatcher bridge.
 *
 * Security invariants:
 * 1. Verifies paired session validity BEFORE accepting or executing any remote command.
 * 2. Deduplicates commandId so duplicate WSS deliveries never re-run.
 * 3. Rejects immediately if KillSwitchController is active.
 * 4. Routes 100% of commands through AgentCommandDispatcher -> MadarPermissionApprovalEngine,
 *    never executing sensitive operations without explicit individual phone user approval.
 */
class RemoteCommandBridge(
    private val killSwitchController: KillSwitchController,
    private val commandDispatcher: AgentCommandDispatcher,
    private val auditLogStore: AuditLogStore,
    private val deduplicator: CommandDeduplicator = CommandDeduplicator(),
    private val verifySessionValid: suspend () -> AppResult<Unit>,
    private val sendStatusFrame: (String) -> Boolean = { false },
    private val useServerAnalyzer: Boolean = false,
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val trackedRemoteIds = Collections.synchronizedSet(mutableSetOf<String>())

    suspend fun onIncomingWebSocketFrame(rawJson: String): RemoteBridgeHandleResult {
        val parsed = runCatching {
            json.parseToJsonElement(rawJson) as? JsonObject
        }.getOrNull() ?: return RemoteBridgeHandleResult.NonCommandFrame("invalid_json")

        val frameType = parsed["type"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (frameType != "remote:command") {
            return RemoteBridgeHandleResult.NonCommandFrame(frameType)
        }

        val commandId = parsed["commandId"]?.jsonPrimitive?.contentOrNull.orEmpty().trim()
        val source = parsed["source"]?.jsonPrimitive?.contentOrNull.orEmpty().ifBlank { "openclaw" }
        val commandText = parsed["commandText"]?.jsonPrimitive?.contentOrNull.orEmpty().trim()

        if (commandId.isBlank() || commandText.isBlank()) {
            return RemoteBridgeHandleResult.Rejected(
                commandId = commandId,
                code = "MALFORMED_REMOTE_COMMAND",
                reasonArabic = "رسالة الأمر الواردة عبر WSS غير مكتملة.",
            )
        }

        // 1. Validate active session BEFORE accepting/executing
        val sessionCheck = verifySessionValid()
        if (sessionCheck is AppResult.Failure) {
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = commandId,
                    operationType = "remote_command_gate",
                    requestedAtMs = System.currentTimeMillis(),
                    decision = AuditUserDecision.BLOCKED_REPLAY_OR_MISMATCH,
                    decidedAtMs = System.currentTimeMillis(),
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = commandId.take(12),
                    summaryArabic = "رُفض أمر بعيد ($source) لانتهاء أو عدم صلاحية الجلسة.",
                ),
            )
            emitRemoteStatus(commandId, "rejected", sessionCheck.messageArabic)
            return RemoteBridgeHandleResult.Rejected(
                commandId = commandId,
                code = "INVALID_SESSION",
                reasonArabic = sessionCheck.messageArabic,
            )
        }

        // 2. Deduplicate commandId to block replay/duplicate WSS frames
        if (!deduplicator.tryAcquire(commandId)) {
            return RemoteBridgeHandleResult.Rejected(
                commandId = commandId,
                code = "DUPLICATE_COMMAND_ID",
                reasonArabic = "تم تجاهل تكرار الأمر ($commandId) للحماية من إعادة التنفيذ.",
            )
        }

        // 3. Reject immediately if Kill Switch is active
        if (killSwitchController.isActive) {
            val reason = "توقف استقبال الأمر البعيد ($source): وضع Kill Switch مفعّل."
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = commandId,
                    operationType = "remote_command_gate",
                    requestedAtMs = System.currentTimeMillis(),
                    decision = AuditUserDecision.KILL_SWITCH_TRIGGERED,
                    decidedAtMs = System.currentTimeMillis(),
                    executionStatus = AuditExecutionState.STOPPED_BY_KILL_SWITCH,
                    fingerprintPrefix = commandId.take(12),
                    summaryArabic = reason,
                ),
            )
            emitRemoteStatus(commandId, "blocked_kill_switch", reason)
            return RemoteBridgeHandleResult.Rejected(
                commandId = commandId,
                code = "KILL_SWITCH_ACTIVE",
                reasonArabic = reason,
            )
        }

        // 4. Route strictly through AgentCommandDispatcher + MadarPermissionApprovalEngine
        trackedRemoteIds.add(commandId)
        val dispatchResult = commandDispatcher.submitCommand(
            rawCommandText = commandText,
            source = source,
            useServerAnalyzerIfPaired = useServerAnalyzer,
            commandIdOverride = commandId,
        )

        return when (dispatchResult) {
            is AppResult.Success -> {
                trackedRemoteIds.remove(commandId)
                emitRemoteStatus(commandId, "executed", dispatchResult.data)
                RemoteBridgeHandleResult.DispatchedOrPending(
                    commandId = commandId,
                    status = "executed",
                    detailArabic = dispatchResult.data,
                )
            }

            is AppResult.Failure -> {
                when (dispatchResult.code) {
                    "AWAITING_USER_APPROVAL", "UNKNOWN_RISK_HALTED" -> {
                        emitRemoteStatus(commandId, "awaiting_approval", dispatchResult.messageArabic)
                        RemoteBridgeHandleResult.DispatchedOrPending(
                            commandId = commandId,
                            status = "awaiting_approval",
                            detailArabic = dispatchResult.messageArabic,
                        )
                    }
                    "KILL_SWITCH_ACTIVE", "STOPPED_BY_KILL_SWITCH" -> {
                        trackedRemoteIds.remove(commandId)
                        emitRemoteStatus(commandId, "blocked_kill_switch", dispatchResult.messageArabic)
                        RemoteBridgeHandleResult.Rejected(
                            commandId = commandId,
                            code = dispatchResult.code,
                            reasonArabic = dispatchResult.messageArabic,
                        )
                    }
                    else -> {
                        trackedRemoteIds.remove(commandId)
                        emitRemoteStatus(commandId, "failed", dispatchResult.messageArabic)
                        RemoteBridgeHandleResult.Rejected(
                            commandId = commandId,
                            code = dispatchResult.code,
                            reasonArabic = dispatchResult.messageArabic,
                        )
                    }
                }
            }
        }
    }

    fun notifyApprovalOutcome(operationId: String, result: AppResult<String>) {
        if (!trackedRemoteIds.remove(operationId)) return
        when (result) {
            is AppResult.Success -> emitRemoteStatus(operationId, "executed", result.data)
            is AppResult.Failure -> {
                val status = when (result.code) {
                    "USER_REJECTED" -> "rejected"
                    "KILL_SWITCH_ACTIVE", "STOPPED_BY_KILL_SWITCH" -> "blocked_kill_switch"
                    else -> "failed"
                }
                emitRemoteStatus(operationId, status, result.messageArabic)
            }
        }
    }

    private fun emitRemoteStatus(commandId: String, status: String, resultSummary: String) {
        val frame = buildJsonObject {
            put("type", "remote:command_status")
            put("commandId", commandId)
            put("status", status)
            put("resultSummary", resultSummary.take(240))
        }.toString()
        sendStatusFrame(frame)
    }
}
