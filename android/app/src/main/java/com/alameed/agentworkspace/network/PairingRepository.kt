package com.alameed.agentworkspace.network

import android.os.Build
import com.alameed.agentworkspace.BuildConfig
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.core.SystemMadarClock
import com.alameed.agentworkspace.session.EncryptedSessionStore
import com.alameed.agentworkspace.session.PairedSessionData
import com.alameed.agentworkspace.session.SessionReadState
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient

interface PairingRepository {
    suspend fun checkServerHealth(httpsBaseUrl: String): AppResult<ServerHealthResponse>
    suspend fun pairDevice(
        httpsBaseUrl: String,
        pairingCode: String,
        deviceName: String = defaultDeviceLabel(),
    ): AppResult<PairedSessionData>

    suspend fun verifyOrRefreshSession(): AppResult<PairedSessionData>
    suspend fun revokeAndClearSession(): AppResult<Unit>

    companion object {
        fun defaultDeviceLabel(): String {
            val manufacturer = Build.MANUFACTURER?.trim().orEmpty()
            val model = Build.MODEL?.trim().orEmpty()
            return "$manufacturer $model".trim().ifEmpty { "Android Device" }
        }
    }
}

class NetworkPairingRepository(
    private val sessionStore: EncryptedSessionStore,
    private val clock: MadarClock = SystemMadarClock,
    private val okHttpClient: OkHttpClient = TlsStrictClientFactory.buildStrictOkHttpClient(),
    private val apiFactory: (String) -> MadarApiService = { baseUrlWithSlash ->
        TlsStrictClientFactory.createApiService(baseUrlWithSlash, okHttpClient)
    },
) : PairingRepository {

    private val refreshMutex = Mutex()
    private val json = Json { ignoreUnknownKeys = true }

    override suspend fun checkServerHealth(httpsBaseUrl: String): AppResult<ServerHealthResponse> {
        val urlResult = TlsStrictClientFactory.validateHttpsBaseUrl(httpsBaseUrl)
        if (urlResult is AppResult.Failure) return urlResult
        val normalizedBase = (urlResult as AppResult.Success).data

        return safeApiCall {
            val api = apiFactory(normalizedBase)
            val response = api.getHealth()
            if (response.isSuccessful && response.body()?.ok == true) {
                sessionStore.saveBackendBaseUrl(httpsBaseUrl)
                AppResult.Success(response.body()!!)
            } else {
                AppResult.Failure(
                    "استجاب الخادم برمز HTTP ${response.code()} أثناء فحص /api/health.",
                    "HEALTH_HTTP_${response.code()}",
                )
            }
        }
    }

    override suspend fun pairDevice(
        httpsBaseUrl: String,
        pairingCode: String,
        deviceName: String,
    ): AppResult<PairedSessionData> {
        val cleanCode = pairingCode.trim()
        if (cleanCode.length < 12) {
            return AppResult.Failure("رمز الاقتران قصير جداً أو غير مكتمل.", "INVALID_CODE")
        }

        val urlResult = TlsStrictClientFactory.validateHttpsBaseUrl(httpsBaseUrl)
        if (urlResult is AppResult.Failure) return urlResult
        val normalizedBase = (urlResult as AppResult.Success).data
        val cleanBaseNoSlash = normalizedBase.trimEnd('/')

        val deviceId = sessionStore.getOrCreateDeviceId()
        return safeApiCall {
            val api = apiFactory(normalizedBase)
            val response = api.exchangePairingCode(
                PairingExchangeRequest(
                    pairingCode = cleanCode,
                    deviceId = deviceId,
                    deviceName = deviceName,
                    appVersion = BuildConfig.VERSION_NAME,
                )
            )
            if (response.isSuccessful && response.body()?.ok == true) {
                val body = response.body()!!
                val session = PairedSessionData(
                    sessionId = body.sessionId,
                    deviceId = body.deviceId,
                    deviceName = body.deviceName,
                    accountLabel = body.accountLabel,
                    backendBaseUrl = cleanBaseNoSlash,
                    accessToken = body.accessToken,
                    refreshToken = body.refreshToken,
                    accessExpiresAtMs = body.accessExpiresAtMs,
                    refreshExpiresAtMs = body.refreshExpiresAtMs,
                )
                sessionStore.saveSession(session)
                AppResult.Success(session)
            } else {
                val errBody = response.errorBody()?.string().orEmpty()
                val parsedErr = runCatching {
                    json.decodeFromString<PairingSessionResponse>(errBody)
                }.getOrNull()
                AppResult.Failure(
                    parsedErr?.error ?: "فشل الاقتران بالخادم (HTTP ${response.code()}).",
                    parsedErr?.code ?: "PAIR_HTTP_${response.code()}",
                )
            }
        }
    }

    override suspend fun verifyOrRefreshSession(): AppResult<PairedSessionData> =
        refreshMutex.withLock {
            val current = when (val read = sessionStore.readSession()) {
                is SessionReadState.Loaded -> read.session
                SessionReadState.Empty -> {
                    return@withLock AppResult.Failure(
                        "لا توجد جلسة مقترنة حالياً.",
                        "UNPAIRED",
                    )
                }
                is SessionReadState.CorruptedOrKeyLost -> {
                    return@withLock AppResult.Failure(read.reasonArabic, "CORRUPTED_SESSION")
                }
            }

            val urlResult = TlsStrictClientFactory.validateHttpsBaseUrl(current.backendBaseUrl)
            if (urlResult is AppResult.Failure) return@withLock urlResult
            val baseWithSlash = (urlResult as AppResult.Success).data
            val api = apiFactory(baseWithSlash)

            // Proactively refresh if access token expires within 45 seconds
            val needsRefresh = clock.nowMs() + 45_000L >= current.accessExpiresAtMs
            if (!needsRefresh) {
                val verifyRes = safeApiCall {
                    val res = api.verifySession("Bearer ${current.accessToken}")
                    if (res.isSuccessful && res.body()?.ok == true) {
                        AppResult.Success(current)
                    } else if (res.code() == 401) {
                        AppResult.Failure("SESSION_AUTH_CHECK_401", "HTTP_401")
                    } else {
                        AppResult.Failure(
                            "تعذر التحقق من الجلسة (HTTP ${res.code()}).",
                            "VERIFY_HTTP_${res.code()}",
                        )
                    }
                }
                if (verifyRes is AppResult.Success) {
                    return@withLock verifyRes
                }
                if ((verifyRes as AppResult.Failure).code != "HTTP_401") {
                    return@withLock verifyRes
                }
            }

            // Attempt single-use refresh token rotation
            return@withLock safeApiCall {
                val res = api.refreshSession(
                    SessionRefreshRequest(
                        refreshToken = current.refreshToken,
                        deviceId = current.deviceId,
                    )
                )
                if (res.isSuccessful && res.body()?.ok == true) {
                    val body = res.body()!!
                    val updated = current.copy(
                        accessToken = body.accessToken,
                        refreshToken = body.refreshToken,
                        accessExpiresAtMs = body.accessExpiresAtMs,
                        refreshExpiresAtMs = body.refreshExpiresAtMs,
                    )
                    sessionStore.saveSession(updated)
                    AppResult.Success(updated)
                } else {
                    if (res.code() == 401 || res.code() == 410) {
                        sessionStore.clearSession(resetCryptoKey = false)
                    }
                    val errBody = res.errorBody()?.string().orEmpty()
                    val parsedErr = runCatching {
                        json.decodeFromString<PairingSessionResponse>(errBody)
                    }.getOrNull()
                    AppResult.Failure(
                        parsedErr?.error ?: "انتهت صلاحية الجلسة أو تم إلغاؤها؛ يلزم إعادة الاقتران.",
                        parsedErr?.code ?: "REFRESH_FAILED_${res.code()}",
                    )
                }
            }
        }

    override suspend fun revokeAndClearSession(): AppResult<Unit> {
        val current = (sessionStore.readSession() as? SessionReadState.Loaded)?.session
        if (current != null) {
            val urlResult = TlsStrictClientFactory.validateHttpsBaseUrl(current.backendBaseUrl)
            if (urlResult is AppResult.Success) {
                runCatching {
                    val api = apiFactory(urlResult.data)
                    api.revokeSession(current.sessionId, "Bearer ${current.accessToken}")
                }
            }
        }
        sessionStore.clearSession(resetCryptoKey = false)
        return AppResult.Success(Unit)
    }

    private suspend inline fun <T> safeApiCall(crossinline block: suspend () -> AppResult<T>): AppResult<T> {
        return try {
            block()
        } catch (e: SSLPeerUnverifiedException) {
            AppResult.Failure(
                "فشل التحقق من هوية شهادة TLS للخادم — تم رفض الاتصال غير الموثوق.",
                "TLS_HOSTNAME_FAILED",
                e,
            )
        } catch (e: SSLHandshakeException) {
            AppResult.Failure(
                "فشل مصافحة TLS / شهادة الأمان للخادم.",
                "TLS_HANDSHAKE_FAILED",
                e,
            )
        } catch (e: Exception) {
            AppResult.Failure(
                "تعذر الاتصال الآمن بالخادم عبر HTTPS: ${e.javaClass.simpleName}",
                "NETWORK_ERROR",
                e,
            )
        }
    }
}
