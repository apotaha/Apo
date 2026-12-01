package com.alameed.agentworkspace.network

import com.alameed.agentworkspace.core.AppResult
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient

/**
 * Authenticated HTTPS repository for Android Workspace Chat (Gemini + OpenClaw),
 * Agents Management overview, and Server Control Logs / Security Reports.
 * Zero mock data: returns real server state or explicit failure.
 */
class WorkspaceRepository(
    private val pairingRepository: PairingRepository,
    private val okHttpClient: OkHttpClient = TlsStrictClientFactory.buildStrictOkHttpClient(),
    private val apiFactory: (String) -> MadarApiService = { baseUrlWithSlash ->
        TlsStrictClientFactory.createApiService(baseUrlWithSlash, okHttpClient)
    },
) {
    private val json = Json { ignoreUnknownKeys = true }

    private suspend fun withAuthenticatedApi(): AppResult<Pair<MadarApiService, String>> {
        val sessionRes = pairingRepository.verifyOrRefreshSession()
        if (sessionRes is AppResult.Failure) return sessionRes
        val session = (sessionRes as AppResult.Success).data

        val baseRes = TlsStrictClientFactory.validateHttpsBaseUrl(session.backendBaseUrl)
        if (baseRes is AppResult.Failure) return baseRes
        val api = apiFactory((baseRes as AppResult.Success).data)
        return AppResult.Success(api to "Bearer ${session.accessToken}")
    }

    suspend fun fetchChatHistory(): AppResult<List<WorkspaceChatMessageDto>> {
        val apiPair = when (val r = withAuthenticatedApi()) {
            is AppResult.Success -> r.data
            is AppResult.Failure -> return r
        }
        return try {
            val res = apiPair.first.getWorkspaceChatHistory(apiPair.second)
            if (res.isSuccessful && res.body()?.ok == true) {
                AppResult.Success(res.body()!!.messages)
            } else {
                AppResult.Failure(
                    "تعذر تحميل سجل المحادثة من الخادم (HTTP ${res.code()}).",
                    "CHAT_HISTORY_HTTP_${res.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("خطأ اتصال أثناء جلب سجل المحادثة: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun sendChatMessage(
        message: String,
        provider: String,
    ): AppResult<WorkspaceChatSendResponse> {
        val clean = message.trim()
        if (clean.isEmpty()) {
            return AppResult.Failure("اكتب رسالة أولاً.", "EMPTY_MESSAGE")
        }
        val apiPair = when (val r = withAuthenticatedApi()) {
            is AppResult.Success -> r.data
            is AppResult.Failure -> return r
        }
        return try {
            val res = apiPair.first.sendWorkspaceChatMessage(
                bearerHeader = apiPair.second,
                request = WorkspaceChatSendRequest(message = clean, provider = provider),
            )
            val body = res.body()
            if (res.isSuccessful && body?.ok == true) {
                AppResult.Success(body)
            } else {
                val errBody = res.errorBody()?.string().orEmpty()
                val parsed = runCatching {
                    json.decodeFromString<WorkspaceChatSendResponse>(errBody)
                }.getOrNull()
                if (parsed?.assistantMessage != null) {
                    AppResult.Success(parsed)
                } else {
                    AppResult.Failure(
                        parsed?.error ?: "فشل إرسال الرسالة إلى الخادم (HTTP ${res.code()}).",
                        parsed?.code ?: "CHAT_SEND_HTTP_${res.code()}",
                    )
                }
            }
        } catch (e: Exception) {
            AppResult.Failure("تعذر إرسال الرسالة عبر HTTPS: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun fetchWorkspaceOverview(): AppResult<WorkspaceOverviewResponse> {
        val apiPair = when (val r = withAuthenticatedApi()) {
            is AppResult.Success -> r.data
            is AppResult.Failure -> return r
        }
        return try {
            val res = apiPair.first.getWorkspaceOverview(apiPair.second)
            if (res.isSuccessful && res.body()?.ok == true) {
                AppResult.Success(res.body()!!)
            } else {
                AppResult.Failure(
                    "تعذر تحميل بيانات الوكلاء والمهام من الخادم (HTTP ${res.code()}).",
                    "OVERVIEW_HTTP_${res.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("خطأ اتصال أثناء تحديث لوحة الوكلاء: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun fetchServerControlLogs(): AppResult<List<ServerControlLogEntryDto>> {
        val apiPair = when (val r = withAuthenticatedApi()) {
            is AppResult.Success -> r.data
            is AppResult.Failure -> return r
        }
        return try {
            val res = apiPair.first.getServerControlLogs(apiPair.second)
            if (res.isSuccessful && res.body()?.ok == true) {
                AppResult.Success(res.body()!!.logs)
            } else {
                AppResult.Failure(
                    "تعذر جلب سجلات الخادم (HTTP ${res.code()}).",
                    "SERVER_LOGS_HTTP_${res.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("تعذر الوصول لسجلات الخادم: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }

    suspend fun fetchLatestServerSecurityReport(): AppResult<ServerPersistedSecurityReportDto?> {
        val apiPair = when (val r = withAuthenticatedApi()) {
            is AppResult.Success -> r.data
            is AppResult.Failure -> return r
        }
        return try {
            val res = apiPair.first.getLatestServerSecurityReport(apiPair.second)
            if (res.isSuccessful && res.body()?.ok == true) {
                AppResult.Success(res.body()!!.latestReport)
            } else {
                AppResult.Failure(
                    "تعذر جلب آخر تقرير أمان من الخادم (HTTP ${res.code()}).",
                    "SEC_LATEST_HTTP_${res.code()}",
                )
            }
        } catch (e: Exception) {
            AppResult.Failure("خطأ اتصال أثناء جلب تقرير الأمان: ${e.javaClass.simpleName}", "NETWORK_ERROR", e)
        }
    }
}
