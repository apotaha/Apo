package com.alameed.agentworkspace.data

import kotlinx.serialization.Serializable

@Serializable
enum class AuditUserDecision {
    AUTO_ALLOWED_NORMAL,
    APPROVED,
    REJECTED,
    EXPIRED,
    BLOCKED_UNSUPPORTED,
    BLOCKED_UNKNOWN_RISK,
    BLOCKED_MISSING_PERMISSION,
    BLOCKED_REPLAY_OR_MISMATCH,
    KILL_SWITCH_TRIGGERED,
    CONTROL_EXECUTED,
    CONTROL_EXECUTION_FAILED,
    NOTIFICATION_FILTERED,
    SECURITY_AUDIT_SYNCED,
}

@Serializable
enum class AuditExecutionState {
    NOT_EXECUTED_PHASE3_FOUNDATION,
    BLOCKED_BY_ENGINE,
    READY_FOR_AUTHORIZED_DISPATCH,
    EXECUTED_SUCCESS,
    STOPPED_BY_KILL_SWITCH,
    EXECUTION_FAILED,
}

/**
 * Local audit log entry.
 * Intentionally stores NO passwords, NO access/refresh tokens, NO API keys, and NO sensitive raw payloads.
 */
@Serializable
data class AuditDecisionEntry(
    val operationId: String,
    val operationType: String,
    val requestedAtMs: Long,
    val decision: AuditUserDecision,
    val decidedAtMs: Long,
    val executionStatus: AuditExecutionState,
    val fingerprintPrefix: String,
    val summaryArabic: String,
)

@Serializable
data class PersistedApprovalTicketRecord(
    val operationId: String,
    val fingerprintSha256: String,
    val operationType: String,
    val expiresAtMs: Long,
    val consumed: Boolean,
)

@Serializable
data class PersistedAuditSnapshot(
    val entries: List<AuditDecisionEntry> = emptyList(),
    val tickets: List<PersistedApprovalTicketRecord> = emptyList(),
)
