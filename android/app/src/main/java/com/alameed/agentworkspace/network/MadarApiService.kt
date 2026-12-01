package com.alameed.agentworkspace.network

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path

interface MadarApiService {

    @GET("api/health")
    suspend fun getHealth(): Response<ServerHealthResponse>

    @POST("api/auth/pairing/exchange")
    suspend fun exchangePairingCode(
        @Body request: PairingExchangeRequest,
    ): Response<PairingSessionResponse>

    @POST("api/auth/session/refresh")
    suspend fun refreshSession(
        @Body request: SessionRefreshRequest,
    ): Response<PairingSessionResponse>

    @GET("api/auth/session/verify")
    suspend fun verifySession(
        @Header("Authorization") bearerHeader: String,
    ): Response<SessionVerifyResponse>

    @POST("api/auth/sessions/{sessionId}/revoke")
    suspend fun revokeSession(
        @Path("sessionId") sessionId: String,
        @Header("Authorization") bearerHeader: String,
    ): Response<RevokeResponse>

    @POST("api/android/control/analyze")
    suspend fun analyzeControlCommand(
        @Header("Authorization") bearerHeader: String,
        @Body request: ControlAnalyzeRequest,
    ): Response<ControlAnalyzeResponse>

    @POST("api/android/control/sync-log")
    suspend fun syncControlLogs(
        @Header("Authorization") bearerHeader: String,
        @Body request: SyncControlLogsRequest,
    ): Response<SyncControlLogsResponse>

    @POST("api/android/security-audit/report")
    suspend fun submitSecurityAuditReport(
        @Header("Authorization") bearerHeader: String,
        @Body request: SecurityAuditSubmitRequest,
    ): Response<SecurityAuditSubmitResponse>

    @POST("api/android/notifications/summarize")
    suspend fun summarizeSafeNotification(
        @Header("Authorization") bearerHeader: String,
        @Body request: NotificationSummarizeRequest,
    ): Response<NotificationSummarizeResponse>

    @GET("api/android/workspace/chat")
    suspend fun getWorkspaceChatHistory(
        @Header("Authorization") bearerHeader: String,
    ): Response<WorkspaceChatHistoryResponse>

    @POST("api/android/workspace/chat")
    suspend fun sendWorkspaceChatMessage(
        @Header("Authorization") bearerHeader: String,
        @Body request: WorkspaceChatSendRequest,
    ): Response<WorkspaceChatSendResponse>

    @GET("api/android/workspace/overview")
    suspend fun getWorkspaceOverview(
        @Header("Authorization") bearerHeader: String,
    ): Response<WorkspaceOverviewResponse>

    @GET("api/android/control/logs")
    suspend fun getServerControlLogs(
        @Header("Authorization") bearerHeader: String,
    ): Response<ServerControlLogsResponse>

    @GET("api/android/security-audit/latest")
    suspend fun getLatestServerSecurityReport(
        @Header("Authorization") bearerHeader: String,
    ): Response<ServerLatestSecurityResponse>
}
