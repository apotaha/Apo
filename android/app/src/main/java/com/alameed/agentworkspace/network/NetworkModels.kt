package com.alameed.agentworkspace.network

import kotlinx.serialization.Serializable

@Serializable
data class ServerHealthResponse(
    val ok: Boolean = false,
    val geminiConfigured: Boolean = false,
    val visionModelReady: Boolean = false,
    val visionModelName: String = "",
    val liveModelName: String = "",
    val whatsappCloudConfigured: Boolean = false,
    val fullPermissionsWithDecisionGate: Boolean = false,
)

@Serializable
data class PairingExchangeRequest(
    val pairingCode: String,
    val deviceId: String,
    val deviceName: String,
    val appVersion: String = "1.0",
)

@Serializable
data class PairingSessionResponse(
    val ok: Boolean = false,
    val sessionId: String = "",
    val deviceId: String = "",
    val deviceName: String = "",
    val accountLabel: String = "",
    val accessToken: String = "",
    val refreshToken: String = "",
    val accessExpiresAtMs: Long = 0L,
    val refreshExpiresAtMs: Long = 0L,
    val code: String? = null,
    val error: String? = null,
)

@Serializable
data class SessionRefreshRequest(
    val refreshToken: String,
    val deviceId: String,
)

@Serializable
data class SessionPublicInfo(
    val sessionId: String,
    val deviceId: String,
    val deviceName: String,
    val accountLabel: String,
    val appVersion: String,
    val createdAtMs: Long,
    val accessExpiresAtMs: Long,
    val refreshExpiresAtMs: Long,
    val lastSeenAtMs: Long,
    val status: String,
)

@Serializable
data class SessionVerifyResponse(
    val ok: Boolean = false,
    val session: SessionPublicInfo? = null,
    val code: String? = null,
    val error: String? = null,
)

@Serializable
data class RevokeResponse(
    val ok: Boolean = false,
    val revoked: Boolean = false,
    val error: String? = null,
)

@Serializable
data class ControlAnalyzeRequest(
    val commandText: String,
    val source: String = "android",
)

@Serializable
data class AnalyzedCommandDto(
    val operationType: String,
    val operationNameArabic: String,
    val target: String,
    val reasonArabic: String,
    val expectedImpactArabic: String,
    val parameters: Map<String, String> = emptyMap(),
    val isAmbiguous: Boolean = false,
    val assistantReplyArabic: String = "",
)

@Serializable
data class ControlAnalyzeResponse(
    val ok: Boolean = false,
    val analyzer: String = "",
    val sessionId: String = "",
    val analysis: AnalyzedCommandDto? = null,
    val code: String? = null,
    val error: String? = null,
)

@Serializable
data class SyncedControlLogItem(
    val operationId: String,
    val operationType: String,
    val decision: String,
    val executionStatus: String,
    val fingerprintPrefix: String,
    val summaryArabic: String,
    val decidedAtMs: Long,
)

@Serializable
data class SyncControlLogsRequest(
    val entries: List<SyncedControlLogItem>,
)

@Serializable
data class SyncControlLogsResponse(
    val ok: Boolean = false,
    val inserted: Int = 0,
    val rejectedSensitive: Int = 0,
    val serverTimestampMs: Long = 0L,
    val error: String? = null,
)

@Serializable
data class SyncedSecurityCheckDto(
    val checkId: String,
    val titleArabic: String,
    val status: String,
    val summaryArabic: String,
    val dataSource: String,
    val confidenceLevel: String,
    val recommendationArabic: String,
)

@Serializable
data class SecurityAuditSubmitRequest(
    val reportId: String,
    val deviceId: String,
    val deviceName: String,
    val androidVersion: String,
    val apiLevel: Int,
    val securityPatchLevel: String,
    val overallStatus: String,
    val checkedAtMs: Long,
    val userConsentGranted: Boolean,
    val checks: List<SyncedSecurityCheckDto>,
    val unverifiableScopeArabic: List<String>,
    val recommendationsArabic: List<String>,
)

@Serializable
data class SecurityAuditSubmitResponse(
    val ok: Boolean = false,
    val reportId: String = "",
    val receivedAtMs: Long = 0L,
    val serverSummaryArabic: String = "",
    val serverRecommendations: List<String> = emptyList(),
    val code: String? = null,
    val error: String? = null,
)

@Serializable
data class NotificationSummarizeRequest(
    val packageName: String,
    val appLabel: String,
    val sanitizedTitle: String,
    val sanitizedPreview: String,
    val privacyVerifiedSafe: Boolean,
)

@Serializable
data class NotificationSummarizeResponse(
    val ok: Boolean = false,
    val summaryArabic: String = "",
    val analyzer: String = "",
    val code: String? = null,
    val error: String? = null,
)

@Serializable
data class WorkspaceChatMessageDto(
    val id: String = "",
    val sessionId: String = "",
    val deviceId: String = "",
    val role: String = "assistant",
    val provider: String = "gemini",
    val content: String = "",
    val status: String = "completed",
    val steps: List<String> = emptyList(),
    val errorMessage: String? = null,
    val proposedCommandText: String? = null,
    val createdAtMs: Long = 0L,
    val updatedAtMs: Long = 0L,
)

@Serializable
data class WorkspaceChatHistoryResponse(
    val ok: Boolean = false,
    val messages: List<WorkspaceChatMessageDto> = emptyList(),
    val error: String? = null,
)

@Serializable
data class WorkspaceChatSendRequest(
    val message: String,
    val provider: String = "gemini",
)

@Serializable
data class WorkspaceChatSendResponse(
    val ok: Boolean = false,
    val code: String? = null,
    val error: String? = null,
    val userMessage: WorkspaceChatMessageDto? = null,
    val assistantMessage: WorkspaceChatMessageDto? = null,
)

@Serializable
data class SyncedAgentDto(
    val id: String = "",
    val codeName: String = "",
    val name: String = "",
    val specialty: String = "",
    val status: String = "",
    val currentTaskTitle: String? = null,
    val lastHeartbeat: String = "",
    val capabilities: List<String> = emptyList(),
)

@Serializable
data class SyncedTaskDto(
    val id: String = "",
    val title: String = "",
    val agentName: String = "",
    val status: String = "",
    val progress: Int = 0,
    val updatedAt: String = "",
    val errorMessage: String? = null,
)

@Serializable
data class SyncedScheduledDto(
    val id: String = "",
    val title: String = "",
    val agentName: String = "",
    val scheduleLabel: String = "",
    val nextRunAt: String = "",
    val status: String = "",
)

@Serializable
data class SyncedMemoryDto(
    val id: String = "",
    val title: String = "",
    val category: String = "",
    val content: String = "",
    val createdAt: String = "",
)

@Serializable
data class DeviceLiveStatusDto(
    val deviceId: String = "",
    val sessionId: String = "",
    val wsConnected: Boolean = false,
    val killSwitchActive: Boolean = false,
    val pendingApprovalCount: Int = 0,
    val pendingApprovalSummary: String = "",
    val lastWsEventMs: Long = 0L,
    val updatedAtMs: Long = 0L,
)

@Serializable
data class ServerPersistedSecurityReportDto(
    val reportId: String = "",
    val sessionId: String = "",
    val deviceId: String = "",
    val deviceName: String = "",
    val overallStatus: String = "",
    val securityPatchLevel: String = "",
    val checkedAtMs: Long = 0L,
    val receivedAtMs: Long = 0L,
    val serverSummaryArabic: String = "",
    val serverRecommendations: List<String> = emptyList(),
)

@Serializable
data class WorkspaceOverviewResponse(
    val ok: Boolean = false,
    val hasSyncedWorkspaceData: Boolean = false,
    val syncedAtMs: Long? = null,
    val agents: List<SyncedAgentDto> = emptyList(),
    val tasks: List<SyncedTaskDto> = emptyList(),
    val scheduledTasks: List<SyncedScheduledDto> = emptyList(),
    val memoryEntries: List<SyncedMemoryDto> = emptyList(),
    val rulesSummary: String = "",
    val deviceLiveStatus: DeviceLiveStatusDto? = null,
    val latestSecurityReport: ServerPersistedSecurityReportDto? = null,
    val error: String? = null,
)

@Serializable
data class ServerControlLogEntryDto(
    val id: String = "",
    val sessionId: String = "",
    val deviceId: String = "",
    val operationId: String = "",
    val operationType: String = "",
    val decision: String = "",
    val executionStatus: String = "",
    val fingerprintPrefix: String = "",
    val summaryArabic: String = "",
    val decidedAtMs: Long = 0L,
    val syncedAtMs: Long = 0L,
)

@Serializable
data class ServerControlLogsResponse(
    val ok: Boolean = false,
    val logs: List<ServerControlLogEntryDto> = emptyList(),
    val error: String? = null,
)

@Serializable
data class ServerLatestSecurityResponse(
    val ok: Boolean = false,
    val latestReport: ServerPersistedSecurityReportDto? = null,
    val error: String? = null,
)

