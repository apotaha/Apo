package com.alameed.agentworkspace.network

import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.core.SystemMadarClock
import java.net.URI
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

enum class LiveSocketState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED,
    RECONNECTING,
    AUTH_EXPIRED,
    ERROR,
}

data class LiveSocketUiState(
    val status: LiveSocketState = LiveSocketState.DISCONNECTED,
    val retryAttempt: Int = 0,
    val nextRetryDelayMs: Long = 0L,
    val lastErrorArabic: String? = null,
    val connectedAtMs: Long? = null,
    val stoppedReasonArabic: String? = null,
)

/**
 * Strict WSS client for real-time communication with /api/android/ws.
 *
 * Phase 5 hardening:
 * - Exponential backoff + jitter via [WssReconnectPolicy]
 * - Guards against duplicate concurrent sockets
 * - Stops immediately if Kill Switch active, logged out, or session expired/revoked
 * - Re-verifies session via [sessionVerifier] before reconnecting
 * - Never auto-resends or auto-executes pending sensitive commands on reconnect
 */
class MadarLiveWebSocketClient(
    private val okHttpClient: OkHttpClient = TlsStrictClientFactory.buildStrictOkHttpClient(),
    private val reconnectPolicy: WssReconnectPolicy = WssReconnectPolicy(),
    private val clock: MadarClock = SystemMadarClock,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) {
    private var activeSocket: WebSocket? = null
    private var activeUrl: String? = null
    private var activeWsPath: String = "/api/android/ws"
    private var reconnectJob: Job? = null
    private var lastMessageCallback: ((String) -> Unit)? = null
    private var sessionVerifier: (suspend () -> AppResult<String>)? = null
    private var killSwitchCheck: () -> Boolean = { false }
    private var networkAvailableCheck: () -> Boolean = { true }

    @Volatile
    private var manualDisconnectRequested: Boolean = false

    @Volatile
    private var sessionInvalidated: Boolean = false

    private val _state = MutableStateFlow(LiveSocketState.DISCONNECTED)
    val state: StateFlow<LiveSocketState> = _state.asStateFlow()

    private val _uiState = MutableStateFlow(LiveSocketUiState())
    val uiState: StateFlow<LiveSocketUiState> = _uiState.asStateFlow()

    fun configureGuards(
        isKillSwitchActive: () -> Boolean,
        isNetworkAvailable: () -> Boolean,
        verifySessionAndGetToken: suspend () -> AppResult<String>,
    ) {
        killSwitchCheck = isKillSwitchActive
        networkAvailableCheck = isNetworkAvailable
        sessionVerifier = verifySessionAndGetToken
    }

    fun resolveWssUrl(httpsBaseUrl: String, path: String = "/api/android/ws"): AppResult<String> {
        val normalizedPath = if (path.startsWith("/")) path else "/$path"
        return when (val checked = TlsStrictClientFactory.validateHttpsBaseUrl(httpsBaseUrl)) {
            is AppResult.Failure -> checked
            is AppResult.Success -> {
                val uri = URI(checked.data)
                val portPart = if (uri.port != -1) ":${uri.port}" else ""
                AppResult.Success("wss://${uri.host}$portPart$normalizedPath")
            }
        }
    }

    @Synchronized
    fun connect(
        httpsBaseUrl: String,
        accessToken: String,
        wsPath: String = "/api/android/ws",
        onMessage: (String) -> Unit,
    ): AppResult<Unit> {
        if (killSwitchCheck()) {
            stopForSafety("تم إيقاف اتصال WSS لأن Kill Switch مفعّل.")
            return AppResult.Failure("Kill Switch مفعّل؛ يمنع فتح اتصال WSS.", "KILL_SWITCH_ACTIVE")
        }
        if (accessToken.isBlank()) {
            return AppResult.Failure("لا يمكن فتح اتصال WSS بدون رمز جلسة صالح.", "MISSING_TOKEN")
        }
        val wssResult = resolveWssUrl(httpsBaseUrl, wsPath)
        if (wssResult is AppResult.Failure) return wssResult

        val wssUrl = (wssResult as AppResult.Success).data
        if (activeSocket != null &&
            activeUrl == wssUrl &&
            (_state.value == LiveSocketState.CONNECTED || _state.value == LiveSocketState.CONNECTING)
        ) {
            // Prevent opening duplicate sockets for the same active target
            lastMessageCallback = onMessage
            return AppResult.Success(Unit)
        }

        reconnectJob?.cancel()
        reconnectJob = null
        manualDisconnectRequested = false
        sessionInvalidated = false
        lastMessageCallback = onMessage
        activeWsPath = wsPath
        activeUrl = wssUrl

        openSocketInternal(wssUrl, accessToken, attempt = 0)
        return AppResult.Success(Unit)
    }

    @Synchronized
    private fun openSocketInternal(wssUrl: String, accessToken: String, attempt: Int) {
        activeSocket?.cancel()
        activeSocket = null

        _state.value = if (attempt > 0) LiveSocketState.RECONNECTING else LiveSocketState.CONNECTING
        _uiState.update {
            it.copy(
                status = _state.value,
                retryAttempt = attempt,
                stoppedReasonArabic = null,
            )
        }

        val request = Request.Builder()
            .url(wssUrl)
            .header("Authorization", "Bearer $accessToken")
            .build()

        val socket = okHttpClient.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    if (activeSocket !== webSocket) {
                        webSocket.close(1000, "Superseded")
                        return
                    }
                    _state.value = LiveSocketState.CONNECTED
                    _uiState.value = LiveSocketUiState(
                        status = LiveSocketState.CONNECTED,
                        retryAttempt = 0,
                        nextRetryDelayMs = 0L,
                        lastErrorArabic = null,
                        connectedAtMs = clock.nowMs(),
                        stoppedReasonArabic = null,
                    )
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (activeSocket !== webSocket) return
                    if (text.contains("\"session:invalidated\"")) {
                        val serverCode = extractJsonField(text, "code") ?: "SESSION_REVOKED"
                        if (serverCode == "ACCESS_TOKEN_EXPIRED" && attempt == 0 && sessionVerifier != null) {
                            activeSocket = null
                            webSocket.close(1000, "Rotating expired access token")
                            scheduleReconnectIfEligible(attempt)
                        } else {
                            markSessionInvalidated("تم إنهاء الجلسة من الخادم ($serverCode).")
                        }
                        return
                    }
                    lastMessageCallback?.invoke(text)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    if (activeSocket !== webSocket) return
                    activeSocket = null
                    if (response?.code == 401) {
                        if (attempt == 0 && sessionVerifier != null) {
                            _state.value = LiveSocketState.RECONNECTING
                            _uiState.update {
                                it.copy(
                                    status = LiveSocketState.RECONNECTING,
                                    lastErrorArabic = "انتهى رمز الوصول القصير — جاري تدوير الجلسة...",
                                )
                            }
                            scheduleReconnectIfEligible(attempt)
                        } else {
                            markSessionInvalidated("انتهت صلاحية الجلسة أو أُلغيت (HTTP 401).")
                        }
                        return
                    }
                    _state.value = LiveSocketState.ERROR
                    _uiState.update {
                        it.copy(
                            status = LiveSocketState.ERROR,
                            lastErrorArabic = "انقطع اتصال WSS (${t.javaClass.simpleName}).",
                        )
                    }
                    scheduleReconnectIfEligible(attempt)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    if (activeSocket !== webSocket) return
                    activeSocket = null
                    if (code == 4401) {
                        if (reason == "ACCESS_TOKEN_EXPIRED" && attempt == 0 && sessionVerifier != null) {
                            scheduleReconnectIfEligible(attempt)
                        } else {
                            markSessionInvalidated("تم إبطال الجلسة من الخادم ($reason).")
                        }
                        return
                    }
                    _state.value = LiveSocketState.DISCONNECTED
                    _uiState.update { it.copy(status = LiveSocketState.DISCONNECTED) }
                    if (!manualDisconnectRequested && code != 1000) {
                        scheduleReconnectIfEligible(attempt)
                    }
                }
            },
        )
        activeSocket = socket
    }

    private fun scheduleReconnectIfEligible(currentAttempt: Int) {
        val nextAttempt = currentAttempt + 1
        val canRetry = reconnectPolicy.shouldReconnect(
            attemptIndex = nextAttempt,
            killSwitchActive = killSwitchCheck(),
            hasPairedSession = sessionVerifier != null,
            sessionInvalidatedOrExpired = sessionInvalidated,
            userManuallyDisconnected = manualDisconnectRequested,
            networkAvailable = networkAvailableCheck(),
        )
        if (!canRetry) {
            val stopMsg = when {
                killSwitchCheck() -> "توقف التوصيل التلقائي لأن Kill Switch مفعّل."
                sessionInvalidated -> "توقف التوصيل التلقائي لانتهاء أو إلغاء الجلسة."
                !networkAvailableCheck() -> "بانتظار عودة اتصال الشبكة."
                else -> "توقفت محاولات إعادة الاتصال؛ يمكنك المحاولة يدوياً."
            }
            _uiState.update { it.copy(stoppedReasonArabic = stopMsg) }
            return
        }

        val delayMs = reconnectPolicy.computeNextDelayMs(currentAttempt)
        _state.value = LiveSocketState.RECONNECTING
        _uiState.update {
            it.copy(
                status = LiveSocketState.RECONNECTING,
                retryAttempt = nextAttempt,
                nextRetryDelayMs = delayMs,
                stoppedReasonArabic = null,
            )
        }

        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            delay(delayMs)
            val verifier = sessionVerifier ?: return@launch
            if (manualDisconnectRequested || sessionInvalidated || killSwitchCheck() || !networkAvailableCheck()) {
                return@launch
            }
            when (val res = verifier()) {
                is AppResult.Success -> {
                    val targetUrl = activeUrl ?: return@launch
                    openSocketInternal(targetUrl, res.data, attempt = nextAttempt)
                }
                is AppResult.Failure -> {
                    if (res.code.contains("REVOKED") ||
                        res.code.contains("EXPIRED") ||
                        res.code.contains("REFRESH_FAILED") ||
                        res.code == "UNPAIRED" ||
                        res.code == "CORRUPTED_SESSION"
                    ) {
                        markSessionInvalidated(res.messageArabic)
                    } else {
                        _state.value = LiveSocketState.ERROR
                        _uiState.update {
                            it.copy(status = LiveSocketState.ERROR, lastErrorArabic = res.messageArabic)
                        }
                        scheduleReconnectIfEligible(nextAttempt)
                    }
                }
            }
        }
    }

    fun onNetworkBecameAvailable() {
        val currentState = _state.value
        if (currentState == LiveSocketState.CONNECTED || currentState == LiveSocketState.CONNECTING) {
            return
        }
        if (manualDisconnectRequested || sessionInvalidated || killSwitchCheck()) {
            return
        }
        if (activeUrl != null && sessionVerifier != null) {
            scheduleReconnectIfEligible(currentAttempt = 0)
        }
    }

    fun markSessionInvalidated(reasonArabic: String) {
        sessionInvalidated = true
        reconnectJob?.cancel()
        reconnectJob = null
        activeSocket?.close(4401, "Session invalidated")
        activeSocket = null
        _state.value = LiveSocketState.AUTH_EXPIRED
        _uiState.update {
            it.copy(
                status = LiveSocketState.AUTH_EXPIRED,
                lastErrorArabic = reasonArabic,
                stoppedReasonArabic = reasonArabic,
            )
        }
    }

    fun stopForSafety(reasonArabic: String) {
        manualDisconnectRequested = true
        reconnectJob?.cancel()
        reconnectJob = null
        activeSocket?.close(1000, "Stopped by safety gate")
        activeSocket = null
        _state.value = LiveSocketState.DISCONNECTED
        _uiState.update {
            it.copy(
                status = LiveSocketState.DISCONNECTED,
                stoppedReasonArabic = reasonArabic,
            )
        }
    }

    fun sendJsonMessage(rawJson: String): Boolean {
        if (killSwitchCheck()) return false
        val socket = activeSocket ?: return false
        if (_state.value != LiveSocketState.CONNECTED) return false
        return socket.send(rawJson)
    }

    fun disconnect() {
        manualDisconnectRequested = true
        reconnectJob?.cancel()
        reconnectJob = null
        activeSocket?.close(1000, "Client closed")
        activeSocket = null
        _state.value = LiveSocketState.DISCONNECTED
        _uiState.update {
            it.copy(
                status = LiveSocketState.DISCONNECTED,
                retryAttempt = 0,
                nextRetryDelayMs = 0L,
            )
        }
    }

    private fun extractJsonField(json: String, field: String): String? {
        val regex = Regex("\"${Regex.escape(field)}\"\\s*:\\s*\"([^\"]+)\"")
        return regex.find(json)?.groupValues?.getOrNull(1)
    }
}
