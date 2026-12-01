package com.alameed.agentworkspace.network

import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.data.AuditDecisionEntry
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient

/**
 * Coordinates authenticated HTTPS/WSS synchronization with Madar Server.
 * Never attaches secrets or bypassed TLS; requires valid paired session via PairingRepository.
 */
class AndroidSyncClient(
    private val pairingRepository: PairingRepository,
    val webSocketClient: MadarLiveWebSocketClient = MadarLiveWebSocketClient(),
    private val okHttpClient: OkHttpClient = TlsStrictClientFactory.buildStrictOkHttpClient(),
    private val apiFactory: (String) -> MadarApiService = { baseUrlWithSlash ->
        TlsStrictClientFactory.createApiService(baseUrlWithSlash, okHttpClient)
    },
) {
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun connectControlWebSocket(onServerMessage: (String) -> Unit): AppResult<Unit> {
        return when (val sessionRes = pairingRepository.verifyOrRefreshSession()) {
            is AppResult.Failure -> sessionRes
            is AppResult.Success -> {
                val session = sessionRes.data
                webSocketClient.connect(
                    httpsBaseUrl = session.backendBaseUrl,
                    accessToken = session.accessToken,
                    wsPath = "/api/android/ws",
                    onMessage = onServerMessage,
                )
            }
        }
    }

    suspend fun analyzeCommandOnServer(
        commandText: String,
        source: String,
    ): AppResult<AnalyzedCommandDto> {
        val sessionRes = pairingRepository.verifyOrRefreshSession()
        if (sessionRes is AppResult.Failure) return sessionRes
        val session = (sessionRes as AppResult.Success).data

        val baseRes = TlsStrictClientFactory.validateHttpsBaseUrl(session.backendBaseUrl)
        if (baseRes is AppResult.Failure) return baseRes
        val api = apiFactory((baseRes as AppResult.Success).data)

        return try {
            val response = api.analyzeControlCommand(
                bearerHeader = "Bearer ${session.accessToken}",
                request = ControlAnalyzeRequest(commandText = commandText, source = source),
            )
            if (response.isSuccessful && response.body()?.ok == true && response.body()?.analysis != null) {
                AppResult.Success(response.body()!!.analysis!!)
            } else {
                val errBody = response.errorBody()?.string().orEmpty()
                val parsed = runCatching { json.decodeFromString<ControlAnalyzeResponse>(errBody) }.getOrNull()
                AppResult.Failure(
                    parsed?.error ?: "تعذر تحليل الأمر عبر الخادم (HTTP ${response.code()}).",
                    parsed?.code ?: "ANALYZE_HTTP_${response.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("خطأ اتصال آمن أثناء تحليل الأمر: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun syncAuditEntries(entries: List<AuditDecisionEntry>): AppResult<SyncControlLogsResponse> {
        if (entries.isEmpty()) {
            return AppResult.Success(SyncControlLogsResponse(ok = true, inserted = 0))
        }
        val sessionRes = pairingRepository.verifyOrRefreshSession()
        if (sessionRes is AppResult.Failure) return sessionRes
        val session = (sessionRes as AppResult.Success).data

        val baseRes = TlsStrictClientFactory.validateHttpsBaseUrl(session.backendBaseUrl)
        if (baseRes is AppResult.Failure) return baseRes
        val api = apiFactory((baseRes as AppResult.Success).data)

        val payload = SyncControlLogsRequest(
            entries = entries.take(30).map {
                SyncedControlLogItem(
                    operationId = it.operationId,
                    operationType = it.operationType,
                    decision = it.decision.name,
                    executionStatus = it.executionStatus.name,
                    fingerprintPrefix = it.fingerprintPrefix,
                    summaryArabic = it.summaryArabic,
                    decidedAtMs = it.decidedAtMs,
                )
            },
        )

        return try {
            val response = api.syncControlLogs("Bearer ${session.accessToken}", payload)
            if (response.isSuccessful && response.body()?.ok == true) {
                AppResult.Success(response.body()!!)
            } else {
                AppResult.Failure(
                    "فشل مزامنة سجل التدقيق (HTTP ${response.code()}).",
                    "SYNC_HTTP_${response.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("تعذر مزامنة السجل عبر HTTPS: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun submitSecurityAuditReport(
        request: SecurityAuditSubmitRequest,
    ): AppResult<SecurityAuditSubmitResponse> {
        if (!request.userConsentGranted) {
            return AppResult.Failure(
                "لا يمكن إرسال تقرير الأمان للخادم بدون موافقة المستخدم الصريحة.",
                "CONSENT_REQUIRED",
            )
        }

        val sessionRes = pairingRepository.verifyOrRefreshSession()
        if (sessionRes is AppResult.Failure) return sessionRes
        val session = (sessionRes as AppResult.Success).data

        val baseRes = TlsStrictClientFactory.validateHttpsBaseUrl(session.backendBaseUrl)
        if (baseRes is AppResult.Failure) return baseRes
        val api = apiFactory((baseRes as AppResult.Success).data)

        return try {
            val response = api.submitSecurityAuditReport(
                bearerHeader = "Bearer ${session.accessToken}",
                request = request.copy(deviceId = session.deviceId),
            )
            if (response.isSuccessful && response.body()?.ok == true) {
                AppResult.Success(response.body()!!)
            } else {
                val errBody = response.errorBody()?.string().orEmpty()
                val parsed = runCatching {
                    json.decodeFromString<SecurityAuditSubmitResponse>(errBody)
                }.getOrNull()
                AppResult.Failure(
                    parsed?.error ?: "فشل إرسال تقرير الأمان للخادم (HTTP ${response.code()}).",
                    parsed?.code ?: "AUDIT_SYNC_HTTP_${response.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("خطأ أثناء إرسال تقرير الأمان: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun summarizeSafeNotification(
        packageName: String,
        appLabel: String,
        sanitizedTitle: String,
        sanitizedPreview: String,
    ): AppResult<String> {
        val sessionRes = pairingRepository.verifyOrRefreshSession()
        if (sessionRes is AppResult.Failure) return sessionRes
        val session = (sessionRes as AppResult.Success).data

        val baseRes = TlsStrictClientFactory.validateHttpsBaseUrl(session.backendBaseUrl)
        if (baseRes is AppResult.Failure) return baseRes
        val api = apiFactory((baseRes as AppResult.Success).data)

        return try {
            val response = api.summarizeSafeNotification(
                bearerHeader = "Bearer ${session.accessToken}",
                request = NotificationSummarizeRequest(
                    packageName = packageName,
                    appLabel = appLabel,
                    sanitizedTitle = sanitizedTitle,
                    sanitizedPreview = sanitizedPreview,
                    privacyVerifiedSafe = true,
                ),
            )
            if (response.isSuccessful && response.body()?.ok == true) {
                AppResult.Success(response.body()!!.summaryArabic)
            } else {
                AppResult.Failure(
                    "رفض الخادم تلخيص الإشعار (HTTP ${response.code()}).",
                    "NOTIF_HTTP_${response.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("تعذر تلخيص الإشعار عبر HTTPS: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }
}
