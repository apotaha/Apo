package com.alameed.agentworkspace.approval

import com.alameed.agentworkspace.permissions.PermissionInspectionResult
import com.alameed.agentworkspace.permissions.PermissionTarget
import java.security.MessageDigest

enum class OperationClassification {
    NORMAL_NO_EXTRA_APPROVAL,
    REQUIRES_SYSTEM_PERMISSION,
    SENSITIVE_INDIVIDUAL_APPROVAL,
    UNSUPPORTED,
    UNKNOWN_OR_UNDETERMINED_RISK,
}

enum class OperationRiskLevel(val labelArabic: String) {
    LOW("منخفض"),
    MEDIUM("متوسط"),
    HIGH("مرتفع"),
    CRITICAL("حرج — يتطلب موافقة فردية"),
    UNKNOWN("غير محدد — يتطلب إيقاف وقرار المستخدم"),
}

data class AgentOperationRequest(
    val operationId: String,
    val operationType: String,
    val operationNameArabic: String,
    val target: String,
    val reasonArabic: String,
    val expectedImpactArabic: String,
    val parameters: Map<String, String> = emptyMap(),
    val requiredPermissions: List<PermissionTarget> = emptyList(),
)

data class ApprovalTicket(
    val operationId: String,
    val fingerprintSha256: String,
    val operationType: String,
    val operationNameArabic: String,
    val target: String,
    val reasonArabic: String,
    val expectedImpactArabic: String,
    val riskLevel: OperationRiskLevel,
    val classification: OperationClassification,
    val requestedAtMs: Long,
    val expiresAtMs: Long,
)

sealed interface ApprovalEvaluation {
    data class NormalOperationPermitted(
        val operationId: String,
        val classification: OperationClassification,
        val messageArabic: String,
    ) : ApprovalEvaluation

    data class SystemPermissionNeeded(
        val operationId: String,
        val classification: OperationClassification,
        val missingPermissions: List<PermissionInspectionResult>,
        val messageArabic: String,
    ) : ApprovalEvaluation

    data class IndividualApprovalRequired(
        val ticket: ApprovalTicket,
    ) : ApprovalEvaluation

    data class OperationUnsupported(
        val operationId: String,
        val reasonArabic: String,
    ) : ApprovalEvaluation

    data class UnknownRiskHalted(
        val ticket: ApprovalTicket,
        val reasonArabic: String,
    ) : ApprovalEvaluation
}

sealed interface ApprovalDecisionResult {
    data class ApprovedForOperation(
        val operationId: String,
        val fingerprintSha256: String,
        val messageArabic: String,
    ) : ApprovalDecisionResult

    data class RejectedByUser(
        val operationId: String,
        val messageArabic: String,
    ) : ApprovalDecisionResult

    data class BlockedInvalidOrReplay(
        val operationId: String,
        val reasonCode: String,
        val messageArabic: String,
    ) : ApprovalDecisionResult
}

object OperationFingerprint {
    fun computeSha256(request: AgentOperationRequest): String {
        val canonicalParams = request.parameters.entries
            .sortedBy { it.key }
            .joinToString("&") { (k, v) -> "${k.trim()}=${v.trim()}" }
        val payload = listOf(
            request.operationType.trim().lowercase(),
            request.target.trim(),
            canonicalParams,
        ).joinToString("|")
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(payload.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
