package com.alameed.agentworkspace.ui

import android.app.Application
import android.net.Uri
import android.provider.Settings
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.approval.ApprovalTicket
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.control.accessibility.AccessibilityRuntimeBridge
import com.alameed.agentworkspace.control.accessibility.VisibleUiElement
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.control.killswitch.KillSwitchState
import com.alameed.agentworkspace.control.launcher.LaunchableAppInfo
import com.alameed.agentworkspace.control.launcher.SafeAppLauncher
import com.alameed.agentworkspace.control.notifications.NotificationControlCenter
import com.alameed.agentworkspace.control.notifications.NotificationPrivacyState
import com.alameed.agentworkspace.control.notifications.SafeCapturedNotification
import com.alameed.agentworkspace.control.overlay.FloatingAssistantController
import com.alameed.agentworkspace.control.overlay.FloatingOverlayState
import com.alameed.agentworkspace.control.pipeline.AgentCommandDispatcher
import com.alameed.agentworkspace.control.pipeline.CommandDispatcherUiState
import com.alameed.agentworkspace.control.pipeline.RemoteBridgeHandleResult
import com.alameed.agentworkspace.control.pipeline.RemoteCommandBridge
import com.alameed.agentworkspace.control.saf.GrantedSafRoot
import com.alameed.agentworkspace.control.saf.SafDocumentItem
import com.alameed.agentworkspace.control.saf.SafFileManager
import com.alameed.agentworkspace.control.voice.ArabicVoiceCommandManager
import com.alameed.agentworkspace.control.voice.VoiceCommandUiState
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.memory.MemoryVaultState
import com.alameed.agentworkspace.memory.PersistentConversationMemoryStore
import com.alameed.agentworkspace.network.AndroidSyncClient
import com.alameed.agentworkspace.network.LiveSocketState
import com.alameed.agentworkspace.network.LiveSocketUiState
import com.alameed.agentworkspace.network.PairingRepository
import com.alameed.agentworkspace.network.SecurityAuditSubmitRequest
import com.alameed.agentworkspace.network.SecurityAuditSubmitResponse
import com.alameed.agentworkspace.network.ServerControlLogEntryDto
import com.alameed.agentworkspace.network.ServerPersistedSecurityReportDto
import com.alameed.agentworkspace.network.SyncedSecurityCheckDto
import com.alameed.agentworkspace.network.WorkspaceChatMessageDto
import com.alameed.agentworkspace.network.WorkspaceOverviewResponse
import com.alameed.agentworkspace.network.WorkspaceRepository
import com.alameed.agentworkspace.permissions.AndroidSystemPermissionBridge
import com.alameed.agentworkspace.permissions.PermissionInspectionResult
import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.RealPermissionStatus
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditReport
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditor
import com.alameed.agentworkspace.session.ConnectionHealthStatus
import com.alameed.agentworkspace.session.EncryptedSessionStore
import com.alameed.agentworkspace.session.PairedSessionData
import com.alameed.agentworkspace.session.SessionReadState
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class MadarMainUiState(
    val backendUrlInput: String = "",
    val pairingCodeInput: String = "",
    val commandInput: String = "",
    val isLoadingNetwork: Boolean = false,
    val connectionStatus: ConnectionHealthStatus = ConnectionHealthStatus.UNPAIRED,
    val activeSession: PairedSessionData? = null,
    val statusMessageArabic: String? = null,
    val isErrorStatus: Boolean = false,
    val lastWsEventArabic: String? = null,
    val permissions: List<PermissionInspectionResult> = emptyList(),
    val launchableApps: List<LaunchableAppInfo> = emptyList(),
    val safRoots: List<GrantedSafRoot> = emptyList(),
    val selectedSafRootUri: String? = null,
    val safDocuments: List<SafDocumentItem> = emptyList(),
    val safPreviewText: String? = null,
    val accessibilityElements: List<VisibleUiElement> = emptyList(),
    val securityAuditReport: DeviceSecurityAuditReport? = null,
    val serverSecurityReportResponse: SecurityAuditSubmitResponse? = null,
    val isSyncingSecurityReport: Boolean = false,
    val chatMessages: List<WorkspaceChatMessageDto> = emptyList(),
    val chatInput: String = "",
    val chatProvider: String = "gemini",
    val isChatLoading: Boolean = false,
    val chatErrorArabic: String? = null,
    val workspaceOverview: WorkspaceOverviewResponse? = null,
    val isOverviewLoading: Boolean = false,
    val serverControlLogs: List<ServerControlLogEntryDto> = emptyList(),
    val serverLatestSecurityReport: ServerPersistedSecurityReportDto? = null,
)

class MainViewModel(
    private val application: Application,
    private val sessionStore: EncryptedSessionStore,
    private val pairingRepository: PairingRepository,
    private val syncClient: AndroidSyncClient,
    private val workspaceRepository: WorkspaceRepository,
    private val remoteCommandBridge: RemoteCommandBridge,
    private val permissionBridge: AndroidSystemPermissionBridge,
    private val permissionInspector: RealPermissionInspector,
    private val approvalEngine: MadarPermissionApprovalEngine,
    private val auditLogStore: AuditLogStore,
    private val persistentMemoryStore: PersistentConversationMemoryStore,
    private val killSwitchController: KillSwitchController,
    private val commandDispatcher: AgentCommandDispatcher,
    private val safeAppLauncher: SafeAppLauncher,
    private val safFileManager: SafFileManager,
    private val notificationControlCenter: NotificationControlCenter,
    private val deviceSecurityAuditor: DeviceSecurityAuditor,
    private val voiceCommandManager: ArabicVoiceCommandManager,
    private val latestSecurityReportFlow: MutableStateFlow<DeviceSecurityAuditReport?>,
) : ViewModel() {

    private val _uiState = MutableStateFlow(MadarMainUiState())
    val uiState: StateFlow<MadarMainUiState> = _uiState.asStateFlow()

    val auditEntries: StateFlow<List<AuditDecisionEntry>> = auditLogStore.entriesFlow
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val memoryVaultState: StateFlow<MemoryVaultState> = persistentMemoryStore.state

    val killSwitchState: StateFlow<KillSwitchState> = killSwitchController.state
    val dispatcherState: StateFlow<CommandDispatcherUiState> = commandDispatcher.state
    val voiceState: StateFlow<VoiceCommandUiState> = voiceCommandManager.state
    val overlayState: StateFlow<FloatingOverlayState> = FloatingAssistantController.state
    val notificationState: StateFlow<NotificationPrivacyState> = notificationControlCenter.state
    val wsState: StateFlow<LiveSocketState> = syncClient.webSocketClient.state
    val wsUiState: StateFlow<LiveSocketUiState> = syncClient.webSocketClient.uiState
    val accessibilityBound: StateFlow<Boolean> = AccessibilityRuntimeBridge.isServiceBound

    init {
        refreshPermissions()
        refreshSafRoots()
        refreshLaunchableApps()
        loadInitialSession()
        viewModelScope.launch {
            persistentMemoryStore.loadOrRefreshState()
        }
        viewModelScope.launch {
            latestSecurityReportFlow.collect { report ->
                if (report != null) {
                    _uiState.update { it.copy(securityAuditReport = report) }
                }
            }
        }
        viewModelScope.launch {
            wsState.collect { socketState ->
                if (socketState == LiveSocketState.AUTH_EXPIRED) {
                    _uiState.update { curr ->
                        curr.copy(
                            connectionStatus = ConnectionHealthStatus.EXPIRED_OR_REVOKED,
                            statusMessageArabic = wsUiState.value.stoppedReasonArabic
                                ?: "تم إبطال أو انتهاء صلاحية جلسة الاتصال من الخادم.",
                            isErrorStatus = true,
                        )
                    }
                }
            }
        }
    }

    private fun loadInitialSession() {
        viewModelScope.launch {
            val savedUrl = sessionStore.getBackendBaseUrl()
            when (val read = sessionStore.readSession()) {
                is SessionReadState.Loaded -> {
                    _uiState.update {
                        it.copy(
                            backendUrlInput = read.session.backendBaseUrl.ifBlank { savedUrl },
                            activeSession = read.session,
                            connectionStatus = ConnectionHealthStatus.CONNECTED,
                            statusMessageArabic = "تم فك تشفير الجلسة المحفوظة عبر Android Keystore بنجاح.",
                            isErrorStatus = false,
                        )
                    }
                }
                is SessionReadState.CorruptedOrKeyLost -> {
                    _uiState.update {
                        it.copy(
                            backendUrlInput = savedUrl,
                            activeSession = null,
                            connectionStatus = ConnectionHealthStatus.EXPIRED_OR_REVOKED,
                            statusMessageArabic = read.reasonArabic,
                            isErrorStatus = true,
                        )
                    }
                }
                SessionReadState.Empty -> {
                    _uiState.update {
                        it.copy(
                            backendUrlInput = savedUrl,
                            activeSession = null,
                            connectionStatus = ConnectionHealthStatus.UNPAIRED,
                        )
                    }
                }
            }
        }
    }

    fun updateBackendUrl(value: String) {
        _uiState.update { it.copy(backendUrlInput = value) }
    }

    fun updatePairingCode(value: String) {
        _uiState.update { it.copy(pairingCodeInput = value) }
    }

    fun updateCommandInput(value: String) {
        _uiState.update { it.copy(commandInput = value) }
    }

    fun testHttpsHealth() {
        val url = _uiState.value.backendUrlInput
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingNetwork = true, statusMessageArabic = null) }
            when (val res = pairingRepository.checkServerHealth(url)) {
                is AppResult.Success -> _uiState.update {
                    it.copy(
                        isLoadingNetwork = false,
                        statusMessageArabic = "اتصال HTTPS سليم بالخادم — Gemini: ${
                            if (res.data.geminiConfigured) "مفعّل" else "غير مضبوط"
                        }",
                        isErrorStatus = false,
                    )
                }
                is AppResult.Failure -> _uiState.update {
                    it.copy(isLoadingNetwork = false, statusMessageArabic = res.messageArabic, isErrorStatus = true)
                }
            }
        }
    }

    fun pairWithServer() {
        val url = _uiState.value.backendUrlInput
        val code = _uiState.value.pairingCodeInput
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingNetwork = true, statusMessageArabic = null) }
            when (val res = pairingRepository.pairDevice(url, code)) {
                is AppResult.Success -> _uiState.update {
                    it.copy(
                        isLoadingNetwork = false,
                        pairingCodeInput = "",
                        activeSession = res.data,
                        connectionStatus = ConnectionHealthStatus.CONNECTED,
                        statusMessageArabic = "تم الاقتران الآمن وحفظ الجلسة مشفرة بـ AES-256-GCM في DataStore.",
                        isErrorStatus = false,
                    )
                }
                is AppResult.Failure -> _uiState.update {
                    it.copy(isLoadingNetwork = false, statusMessageArabic = res.messageArabic, isErrorStatus = true)
                }
            }
        }
    }

    fun verifyOrRefreshSession() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingNetwork = true, connectionStatus = ConnectionHealthStatus.REFRESHING) }
            when (val res = pairingRepository.verifyOrRefreshSession()) {
                is AppResult.Success -> _uiState.update {
                    it.copy(
                        isLoadingNetwork = false,
                        activeSession = res.data,
                        connectionStatus = ConnectionHealthStatus.CONNECTED,
                        statusMessageArabic = "الجلسة نشطة وموثقة مع الخادم.",
                        isErrorStatus = false,
                    )
                }
                is AppResult.Failure -> {
                    val revoked = res.code.contains("REVOKED") || res.code.contains("EXPIRED") || res.code == "UNPAIRED"
                    _uiState.update {
                        it.copy(
                            isLoadingNetwork = false,
                            activeSession = if (revoked) null else it.activeSession,
                            connectionStatus = if (revoked) ConnectionHealthStatus.EXPIRED_OR_REVOKED else ConnectionHealthStatus.NETWORK_ERROR,
                            statusMessageArabic = res.messageArabic,
                            isErrorStatus = true,
                        )
                    }
                }
            }
        }
    }

    fun connectWebSocketChannel() {
        viewModelScope.launch {
            val res = syncClient.connectControlWebSocket { frame ->
                viewModelScope.launch {
                    when (val handled = remoteCommandBridge.onIncomingWebSocketFrame(frame)) {
                        is RemoteBridgeHandleResult.DispatchedOrPending -> {
                            _uiState.update {
                                it.copy(lastWsEventArabic = "أمر وارد عبر WSS (${handled.status}): ${handled.detailArabic.take(120)}")
                            }
                            pushDeviceLiveStatusToServer()
                        }
                        is RemoteBridgeHandleResult.Rejected -> {
                            _uiState.update {
                                it.copy(lastWsEventArabic = "رُفض أمر WSS (${handled.code}): ${handled.reasonArabic.take(120)}")
                            }
                            pushDeviceLiveStatusToServer()
                        }
                        is RemoteBridgeHandleResult.NonCommandFrame -> {
                            _uiState.update {
                                it.copy(lastWsEventArabic = "رسالة WSS (${handled.frameType}): ${frame.take(120)}")
                            }
                        }
                    }
                }
            }
            if (res is AppResult.Failure) {
                _uiState.update { it.copy(statusMessageArabic = res.messageArabic, isErrorStatus = true) }
            } else {
                pushDeviceLiveStatusToServer()
            }
        }
    }

    fun disconnectWebSocketChannel() {
        syncClient.webSocketClient.disconnect()
    }

    fun revokeAndWipeSession() {
        viewModelScope.launch {
            syncClient.webSocketClient.disconnect()
            _uiState.update { it.copy(isLoadingNetwork = true) }
            pairingRepository.revokeAndClearSession()
            _uiState.update {
                it.copy(
                    isLoadingNetwork = false,
                    activeSession = null,
                    connectionStatus = ConnectionHealthStatus.UNPAIRED,
                    chatMessages = emptyList(),
                    workspaceOverview = null,
                    serverControlLogs = emptyList(),
                    serverLatestSecurityReport = null,
                    statusMessageArabic = "تم إلغاء الجلسة ومسح بياناتها المشفرة محلياً ومن الخادم.",
                    isErrorStatus = false,
                )
            }
        }
    }

    fun onReturningFromSystemSettings() {
        refreshPermissions()
        refreshSafRoots()
        refreshLaunchableApps()
        tryAutoStartAssistantFeatures()
    }

    fun tryAutoStartAssistantFeatures() {
        if (killSwitchController.isActive) return
        val micGranted = permissionInspector.inspect(PermissionTarget.RUNTIME_MICROPHONE).status ==
            RealPermissionStatus.GRANTED
        if (micGranted && !voiceState.value.isMuted) {
            startAlwaysOnVoiceListening()
        }
        if (Settings.canDrawOverlays(application) && !overlayState.value.isServiceRunning) {
            FloatingAssistantController.start(application)
        }
    }

    fun markRuntimePermissionAsked(permissionConstant: String) {
        permissionBridge.markRuntimePermissionRequested(permissionConstant)
    }

    fun refreshPermissions() {
        val list = permissionInspector.inspectAll()
        _uiState.update { it.copy(permissions = list) }
    }

    fun refreshLaunchableApps() {
        viewModelScope.launch {
            val apps = withContext(Dispatchers.Default) { safeAppLauncher.listLaunchableApps() }
            _uiState.update { it.copy(launchableApps = apps) }
        }
    }

    fun triggerKillSwitch() {
        viewModelScope.launch {
            killSwitchController.activate()
            FloatingAssistantController.stop(application)
            syncClient.webSocketClient.sendJsonMessage(
                """{"type":"kill_switch:activated","reasonArabic":"تفعيل STOP / KILL SWITCH من المستخدم"}""",
            )
            pushDeviceLiveStatusToServer()
        }
    }

    fun resetKillSwitchManually() {
        viewModelScope.launch {
            killSwitchController.resetByUser()
            pushDeviceLiveStatusToServer()
        }
    }

    private fun pushDeviceLiveStatusToServer() {
        val pendingTicket = dispatcherState.value.pendingApprovalTicket
        val pendingCount = if (pendingTicket != null) 1 else 0
        val pendingSummary = pendingTicket?.operationNameArabic?.replace("\"", "'").orEmpty()
        val payload = """{"type":"device:status","killSwitchActive":${killSwitchController.isActive},"pendingApprovalCount":$pendingCount,"pendingApprovalSummary":"$pendingSummary"}"""
        syncClient.webSocketClient.sendJsonMessage(payload)
    }

    fun updateChatInput(value: String) {
        _uiState.update { it.copy(chatInput = value) }
    }

    fun setChatProvider(provider: String) {
        val clean = when (provider) {
            "openclaw" -> "openclaw"
            "groq" -> "groq"
            else -> "gemini"
        }
        _uiState.update { it.copy(chatProvider = clean) }
    }

    fun refreshWorkspaceChatAndOverview() {
        if (_uiState.value.activeSession == null) return
        viewModelScope.launch {
            _uiState.update { it.copy(isChatLoading = true, chatErrorArabic = null) }
            when (val histRes = workspaceRepository.fetchChatHistory()) {
                is AppResult.Success -> _uiState.update {
                    it.copy(isChatLoading = false, chatMessages = histRes.data)
                }
                is AppResult.Failure -> _uiState.update {
                    it.copy(isChatLoading = false, chatErrorArabic = histRes.messageArabic)
                }
            }
        }
        refreshWorkspaceOverviewOnly()
    }

    fun refreshWorkspaceOverviewOnly() {
        if (_uiState.value.activeSession == null) return
        viewModelScope.launch {
            _uiState.update { it.copy(isOverviewLoading = true) }
            when (val res = workspaceRepository.fetchWorkspaceOverview()) {
                is AppResult.Success -> _uiState.update {
                    it.copy(
                        isOverviewLoading = false,
                        workspaceOverview = res.data,
                        serverLatestSecurityReport = res.data.latestSecurityReport ?: it.serverLatestSecurityReport,
                    )
                }
                is AppResult.Failure -> _uiState.update {
                    it.copy(isOverviewLoading = false, chatErrorArabic = res.messageArabic)
                }
            }
        }
    }

    fun sendWorkspaceChatMessage() {
        val text = _uiState.value.chatInput.trim()
        val provider = _uiState.value.chatProvider
        if (text.isEmpty() || _uiState.value.isChatLoading) return

        val nowMs = System.currentTimeMillis()
        val tempUserId = "tmp_u_${UUID.randomUUID().toString().take(8)}"
        val tempAssistantId = "tmp_a_${UUID.randomUUID().toString().take(8)}"
        val sessionId = _uiState.value.activeSession?.sessionId.orEmpty()
        val deviceId = _uiState.value.activeSession?.deviceId.orEmpty()

        val pendingUser = WorkspaceChatMessageDto(
            id = tempUserId,
            sessionId = sessionId,
            deviceId = deviceId,
            role = "user",
            provider = provider,
            content = text,
            status = "pending",
            steps = listOf("تجهيز الرسالة للإرسال الآمن عبر HTTPS"),
            createdAtMs = nowMs,
            updatedAtMs = nowMs,
        )
        val runningAssistant = WorkspaceChatMessageDto(
            id = tempAssistantId,
            sessionId = sessionId,
            deviceId = deviceId,
            role = "assistant",
            provider = provider,
            content = "جاري معالجة الطلب عبر $provider على الخادم...",
            status = "running",
            steps = listOf(
                "1. التحقق من الجلسة النشطة",
                "2. توجيه الطلب إلى $provider عبر الخادم",
            ),
            createdAtMs = nowMs + 1,
            updatedAtMs = nowMs + 1,
        )

        viewModelScope.launch {
            _uiState.update { curr ->
                curr.copy(
                    chatInput = "",
                    isChatLoading = true,
                    chatErrorArabic = null,
                    chatMessages = curr.chatMessages + listOf(pendingUser, runningAssistant),
                )
            }
            persistentMemoryStore.appendConversationRecord(
                role = "user",
                content = text,
                source = "agent_chat",
                topicTag = provider,
            )
            when (val res = workspaceRepository.sendChatMessage(text, provider)) {
                is AppResult.Success -> {
                    val payload = res.data
                    payload.assistantMessage?.content?.let { assistantText ->
                        persistentMemoryStore.appendConversationRecord(
                            role = "assistant",
                            content = assistantText,
                            source = "agent_chat",
                            topicTag = provider,
                        )
                    }
                    _uiState.update { curr ->
                        val withoutTemp = curr.chatMessages.filterNot {
                            it.id == tempUserId || it.id == tempAssistantId
                        }
                        val appended = buildList {
                            addAll(withoutTemp)
                            payload.userMessage?.let { u -> if (none { it.id == u.id }) add(u) }
                            payload.assistantMessage?.let { a -> if (none { it.id == a.id }) add(a) }
                        }
                        curr.copy(
                            isChatLoading = false,
                            chatMessages = appended,
                            chatErrorArabic = if (!payload.ok) payload.error else null,
                        )
                    }
                }
                is AppResult.Failure -> _uiState.update { curr ->
                    val failedUpdated = curr.chatMessages.map { msg ->
                        when (msg.id) {
                            tempUserId -> msg.copy(status = "completed", updatedAtMs = System.currentTimeMillis())
                            tempAssistantId -> msg.copy(
                                content = "فشل إرسال الرسالة إلى الخادم.",
                                status = "failed",
                                steps = msg.steps + "3. فشل الاتصال (${res.code})",
                                errorMessage = res.messageArabic,
                                updatedAtMs = System.currentTimeMillis(),
                            )
                            else -> msg
                        }
                    }
                    curr.copy(
                        isChatLoading = false,
                        chatMessages = failedUpdated,
                        chatErrorArabic = res.messageArabic,
                    )
                }
            }
        }
    }

    fun refreshServerLogsAndSecurityReport() {
        if (_uiState.value.activeSession == null) return
        viewModelScope.launch {
            when (val logsRes = workspaceRepository.fetchServerControlLogs()) {
                is AppResult.Success -> _uiState.update { it.copy(serverControlLogs = logsRes.data) }
                is AppResult.Failure -> _uiState.update {
                    it.copy(statusMessageArabic = logsRes.messageArabic, isErrorStatus = true)
                }
            }
            when (val secRes = workspaceRepository.fetchLatestServerSecurityReport()) {
                is AppResult.Success -> _uiState.update { it.copy(serverLatestSecurityReport = secRes.data) }
                is AppResult.Failure -> _uiState.update {
                    it.copy(statusMessageArabic = secRes.messageArabic, isErrorStatus = true)
                }
            }
        }
    }

    fun submitControlCommand(rawCommand: String = _uiState.value.commandInput, source: String = "app") {
        val clean = rawCommand.trim()
        if (clean.isEmpty()) return
        if (source == "app") _uiState.update { it.copy(commandInput = "") }
        viewModelScope.launch {
            persistentMemoryStore.appendConversationRecord(
                role = "user",
                content = clean,
                source = source,
                topicTag = "control_command",
            )
            commandDispatcher.submitCommand(
                rawCommandText = clean,
                source = source,
                useServerAnalyzerIfPaired = _uiState.value.activeSession != null,
            )
        }
    }

    fun refreshPersistentMemoryVault() {
        viewModelScope.launch {
            persistentMemoryStore.loadOrRefreshState()
        }
    }

    fun setMemoryQuotaGb(gb: Float) {
        viewModelScope.launch {
            persistentMemoryStore.setQuotaGigabytes(gb)
        }
    }

    fun deleteMemoryEntry(entryId: String) {
        viewModelScope.launch {
            persistentMemoryStore.deleteEntry(entryId)
        }
    }

    fun trimOldestPersistentMemory(percent: Int = 25) {
        viewModelScope.launch {
            val removed = persistentMemoryStore.evictOldestPercent(percent)
            if (removed > 0) {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = "mem_trim_${System.currentTimeMillis()}",
                        operationType = "memory_vault_trim",
                        requestedAtMs = System.currentTimeMillis(),
                        decision = AuditUserDecision.APPROVED,
                        decidedAtMs = System.currentTimeMillis(),
                        executionStatus = AuditExecutionState.EXECUTED_SUCCESS,
                        fingerprintPrefix = "trim_$removed",
                        summaryArabic = "فرّغ المستخدم يدوياً أقدم $removed سجل من الذاكرة الدائمة.",
                    ),
                )
            }
        }
    }

    fun wipeAllPersistentMemoryConfirmedByUser() {
        viewModelScope.launch {
            val wiped = persistentMemoryStore.wipeAllMemory(confirmedByUser = true)
            if (wiped) {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = "mem_wipe_${System.currentTimeMillis()}",
                        operationType = "memory_vault_wipe_all",
                        requestedAtMs = System.currentTimeMillis(),
                        decision = AuditUserDecision.APPROVED,
                        decidedAtMs = System.currentTimeMillis(),
                        executionStatus = AuditExecutionState.EXECUTED_SUCCESS,
                        fingerprintPrefix = "manual_wipe",
                        summaryArabic = "مسح المستخدم يدوياً جميع محادثات الذاكرة الدائمة بعد تأكيد صريح.",
                    ),
                )
            }
        }
    }

    fun launchVisibleAppSafely(app: LaunchableAppInfo) {
        viewModelScope.launch {
            val req = AgentOperationRequest(
                operationId = "op_${UUID.randomUUID().toString().take(8)}",
                operationType = "open_app",
                operationNameArabic = "فتح تطبيق: ${app.label}",
                target = app.packageName,
                reasonArabic = "اختار المستخدم فتح التطبيق من مشغّل التطبيقات الآمن.",
                expectedImpactArabic = "فتح الشاشة الرئيسية للتطبيق (${app.label}).",
                parameters = mapOf("appQuery" to app.packageName),
            )
            commandDispatcher.submitStructuredRequest(req)
        }
    }

    fun inspectSafeAccessibilityElements() {
        viewModelScope.launch {
            val req = AgentOperationRequest(
                operationId = "op_${UUID.randomUUID().toString().take(8)}",
                operationType = "accessibility_read",
                operationNameArabic = "قراءة عناصر الواجهة الآمنة",
                target = "MadarAccessibilityService",
                reasonArabic = "عرض العناصر النصية غير الحساسة التي تسمح بها Accessibility APIs.",
                expectedImpactArabic = "قراءة العناصر مع استبعاد حقول كلمات المرور وOTP.",
            )
            val res = commandDispatcher.submitStructuredRequest(req)
            if (res is AppResult.Success) {
                val bridgeRes = AccessibilityRuntimeBridge.readSafeVisibleElements()
                if (bridgeRes is AppResult.Success) {
                    _uiState.update { it.copy(accessibilityElements = bridgeRes.data) }
                }
            }
        }
    }

    fun startAlwaysOnVoiceListening() {
        voiceCommandManager.startAlwaysOnListening { transcript ->
            submitControlCommand(rawCommand = transcript, source = "voice")
        }
    }

    fun toggleVoiceMute() {
        voiceCommandManager.toggleMute { transcript ->
            submitControlCommand(rawCommand = transcript, source = "voice")
        }
    }

    fun startVoiceListeningManually() {
        voiceCommandManager.startListeningManually { transcript ->
            submitControlCommand(rawCommand = transcript, source = "voice")
        }
    }

    fun stopVoiceListeningManually() {
        voiceCommandManager.stopListeningManually()
    }

    fun startFloatingAssistantOverlay(): Boolean {
        val started = FloatingAssistantController.start(application)
        refreshPermissions()
        return started
    }

    fun stopFloatingAssistantOverlay() {
        FloatingAssistantController.stop(application)
    }

    fun toggleFloatingAssistantVisibility() {
        FloatingAssistantController.toggleVisibility(application)
    }

    fun onSafTreePicked(treeUri: Uri?, takeFlags: Int) {
        if (treeUri == null) return
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) { safFileManager.persistTreeAccess(treeUri, takeFlags) }
            refreshPermissions()
            refreshSafRoots()
            if (res is AppResult.Success) {
                loadSafTreeDocuments(res.data.uriString)
            }
        }
    }

    fun refreshSafRoots() {
        viewModelScope.launch {
            val roots = withContext(Dispatchers.IO) { safFileManager.listGrantedRoots() }
            _uiState.update {
                it.copy(
                    safRoots = roots,
                    selectedSafRootUri = it.selectedSafRootUri?.takeIf { sel -> roots.any { r -> r.uriString == sel } }
                        ?: roots.firstOrNull()?.uriString,
                )
            }
            _uiState.value.selectedSafRootUri?.let { loadSafTreeDocuments(it) }
        }
    }

    fun loadSafTreeDocuments(treeUriString: String) {
        _uiState.update { it.copy(selectedSafRootUri = treeUriString, safPreviewText = null) }
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) { safFileManager.listDocumentsInTree(treeUriString) }
            if (res is AppResult.Success) {
                _uiState.update { it.copy(safDocuments = res.data) }
            }
        }
    }

    fun readSafDocumentViaPipeline(doc: SafDocumentItem) {
        viewModelScope.launch {
            val req = AgentOperationRequest(
                operationId = "op_${UUID.randomUUID().toString().take(8)}",
                operationType = "saf_read_file",
                operationNameArabic = "قراءة ملف SAF: ${doc.name}",
                target = doc.uriString,
                reasonArabic = "عرض محتوى الملف داخل المجلد المفوّض فقط.",
                expectedImpactArabic = "قراءة النص محلياً دون إرساله للخادم.",
                parameters = mapOf("documentUri" to doc.uriString, "fileName" to doc.name),
            )
            val res = commandDispatcher.submitStructuredRequest(req)
            if (res is AppResult.Success) {
                val textRes = withContext(Dispatchers.IO) { safFileManager.readTextDocument(doc.uriString) }
                if (textRes is AppResult.Success) {
                    _uiState.update { it.copy(safPreviewText = textRes.data) }
                }
            }
        }
    }

    fun createSampleSafNote(fileName: String, content: String) {
        val treeUri = _uiState.value.selectedSafRootUri ?: return
        viewModelScope.launch {
            val req = AgentOperationRequest(
                operationId = "op_${UUID.randomUUID().toString().take(8)}",
                operationType = "saf_write_file",
                operationNameArabic = "كتابة ملف SAF: $fileName",
                target = treeUri,
                reasonArabic = "حفظ ملاحظة نصية داخل المجلد المصرح به عبر SAF.",
                expectedImpactArabic = "إنشاء أو تحديث ملف ($fileName) داخل المجلد المختار فقط.",
                parameters = mapOf("treeUri" to treeUri, "fileName" to fileName, "content" to content),
            )
            val res = commandDispatcher.submitStructuredRequest(req)
            if (res is AppResult.Success) {
                loadSafTreeDocuments(treeUri)
            }
        }
    }

    fun revokeSafRoot(treeUriString: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { safFileManager.revokeTreeAccess(treeUriString) }
            _uiState.update { it.copy(safDocuments = emptyList(), safPreviewText = null) }
            refreshPermissions()
            refreshSafRoots()
        }
    }

    fun setNotificationReadingEnabled(enabled: Boolean) {
        notificationControlCenter.setNotificationReadingEnabled(enabled)
    }

    fun toggleNotificationPackageAllowed(packageName: String) {
        notificationControlCenter.toggleAllowedPackage(packageName)
    }

    fun summarizeSafeNotificationOnServer(notif: SafeCapturedNotification) {
        viewModelScope.launch {
            val res = syncClient.summarizeSafeNotification(
                packageName = notif.packageName,
                appLabel = notif.appLabel,
                sanitizedTitle = notif.sanitizedTitle,
                sanitizedPreview = notif.sanitizedPreview,
            )
            if (res is AppResult.Success) {
                notificationControlCenter.attachServerSummary(notif.id, res.data)
            } else if (res is AppResult.Failure) {
                _uiState.update { it.copy(statusMessageArabic = res.messageArabic, isErrorStatus = true) }
            }
        }
    }

    fun runDeviceSecurityAudit() {
        viewModelScope.launch {
            val report = withContext(Dispatchers.Default) { deviceSecurityAuditor.runOfficialAudit() }
            latestSecurityReportFlow.value = report
            _uiState.update {
                it.copy(
                    securityAuditReport = report,
                    serverSecurityReportResponse = null,
                )
            }
        }
    }

    /**
     * Requires explicit user approval before sending DeviceSecurityAuditReport over HTTPS.
     */
    fun requestSendSecurityReportToServer() {
        val report = _uiState.value.securityAuditReport ?: return
        viewModelScope.launch {
            val req = AgentOperationRequest(
                operationId = "sec_sync_${report.reportId}",
                operationType = "security_audit_sync_server",
                operationNameArabic = "إرسال تقرير أمان الجهاز إلى خادم مدار",
                target = "POST /api/android/security-audit/report",
                reasonArabic = "مزامنة نتائج الفحص الأمني الرسمية دون كلمات مرور أو محتوى ملفات أو إشعارات.",
                expectedImpactArabic = "إرسال ملخص نتائج الفحص والتوصيات عبر HTTPS بجلستك المقترنة.",
                parameters = mapOf("reportId" to report.reportId),
            )
            commandDispatcher.submitStructuredRequest(req)
        }
    }

    fun resolvePendingApproval(approved: Boolean) {
        val ticket = dispatcherState.value.pendingApprovalTicket ?: return
        val req = dispatcherState.value.pendingRequest ?: return
        viewModelScope.launch {
            val dispatchOutcome = commandDispatcher.resolvePendingApproval(ticket, approved, req)
            remoteCommandBridge.notifyApprovalOutcome(req.operationId, dispatchOutcome)
            pushDeviceLiveStatusToServer()
            if (approved && dispatchOutcome is AppResult.Success &&
                req.operationType == "security_audit_sync_server"
            ) {
                sendSecurityAuditReportAfterConsent()
            }
        }
    }

    private suspend fun sendSecurityAuditReportAfterConsent() {
        val report = _uiState.value.securityAuditReport ?: return
        _uiState.update { it.copy(isSyncingSecurityReport = true) }
        val payload = SecurityAuditSubmitRequest(
            reportId = report.reportId,
            deviceId = _uiState.value.activeSession?.deviceId ?: "unpaired",
            deviceName = report.deviceName,
            androidVersion = report.androidVersion,
            apiLevel = report.apiLevel,
            securityPatchLevel = report.securityPatchLevel,
            overallStatus = report.overallStatus.name,
            checkedAtMs = report.checkedAtMs,
            userConsentGranted = true,
            checks = report.checks.map { c ->
                SyncedSecurityCheckDto(
                    checkId = c.checkId,
                    titleArabic = c.titleArabic,
                    status = c.status.name,
                    summaryArabic = c.summaryArabic,
                    dataSource = c.dataSource,
                    confidenceLevel = c.confidenceLevel.name,
                    recommendationArabic = c.recommendationArabic,
                )
            },
            unverifiableScopeArabic = report.unverifiableScopeArabic,
            recommendationsArabic = report.recommendationsArabic,
        )
        when (val res = syncClient.submitSecurityAuditReport(payload)) {
            is AppResult.Success -> {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = "sec_sync_done_${report.reportId}",
                        operationType = "security_audit_sync_server",
                        requestedAtMs = System.currentTimeMillis(),
                        decision = AuditUserDecision.SECURITY_AUDIT_SYNCED,
                        decidedAtMs = System.currentTimeMillis(),
                        executionStatus = AuditExecutionState.EXECUTED_SUCCESS,
                        fingerprintPrefix = report.reportId.take(12),
                        summaryArabic = "أُرسل تقرير أمان الجهاز بعد موافقة المستخدم للخادم.",
                    ),
                )
                _uiState.update {
                    it.copy(
                        isSyncingSecurityReport = false,
                        serverSecurityReportResponse = res.data,
                        statusMessageArabic = "✅ تم استلام تقرير الأمان في الخادم وتحديث التوصيات.",
                        isErrorStatus = false,
                    )
                }
            }
            is AppResult.Failure -> {
                _uiState.update {
                    it.copy(
                        isSyncingSecurityReport = false,
                        statusMessageArabic = res.messageArabic,
                        isErrorStatus = true,
                    )
                }
            }
        }
    }

    fun evaluateSampleOperation(kind: String) {
        val opId = "sample_${UUID.randomUUID().toString().take(8)}"
        val req = when (kind) {
            "normal" -> AgentOperationRequest(
                operationId = opId,
                operationType = "inspect_permissions",
                operationNameArabic = "فحص حالة صلاحيات النظام",
                target = "RealPermissionInspector",
                reasonArabic = "التحقق من الصلاحيات الرسمية المتاحة دون طلب تلقائي.",
                expectedImpactArabic = "قراءة الحالة فقط دون أي تعديل.",
                parameters = mapOf("scope" to "read_only"),
            )
            "sensitive" -> AgentOperationRequest(
                operationId = opId,
                operationType = "send_external_message",
                operationNameArabic = "إرسال تقرير عبر واتساب",
                target = "WhatsApp:+201202592004",
                reasonArabic = "إبلاغ العميد بنتيجة الفحص.",
                expectedImpactArabic = "سيتم إرسال رسالة خارجية للمستلم المحدد.",
                parameters = mapOf("recipient" to "+201202592004"),
            )
            "permission_needed" -> AgentOperationRequest(
                operationId = opId,
                operationType = "accessibility_tap",
                operationNameArabic = "النقر داخل تطبيق خارجي",
                target = "com.example.targetapp",
                reasonArabic = "اختبار تحقق المحرك من صلاحية Accessibility.",
                expectedImpactArabic = "يتطلب تفعيل Accessibility والموافقة الفردية.",
            )
            else -> AgentOperationRequest(
                operationId = opId,
                operationType = "ambiguous_unclassified_action",
                operationNameArabic = "عملية غير مصنفة أو مبهمة",
                target = "unknown_component",
                reasonArabic = "اختبار توقف المحرك عند عدم تحديد الخطورة.",
                expectedImpactArabic = "تأثير غير معروف.",
            )
        }
        viewModelScope.launch {
            commandDispatcher.submitStructuredRequest(req)
        }
    }

    class Factory(
        private val application: Application,
        private val sessionStore: EncryptedSessionStore,
        private val pairingRepository: PairingRepository,
        private val syncClient: AndroidSyncClient,
        private val workspaceRepository: WorkspaceRepository,
        private val remoteCommandBridge: RemoteCommandBridge,
        private val permissionBridge: AndroidSystemPermissionBridge,
        private val permissionInspector: RealPermissionInspector,
        private val approvalEngine: MadarPermissionApprovalEngine,
        private val auditLogStore: AuditLogStore,
        private val persistentMemoryStore: PersistentConversationMemoryStore,
        private val killSwitchController: KillSwitchController,
        private val commandDispatcher: AgentCommandDispatcher,
        private val safeAppLauncher: SafeAppLauncher,
        private val safFileManager: SafFileManager,
        private val notificationControlCenter: NotificationControlCenter,
        private val deviceSecurityAuditor: DeviceSecurityAuditor,
        private val voiceCommandManager: ArabicVoiceCommandManager,
        private val latestSecurityReportFlow: MutableStateFlow<DeviceSecurityAuditReport?>,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return MainViewModel(
                application = application,
                sessionStore = sessionStore,
                pairingRepository = pairingRepository,
                syncClient = syncClient,
                workspaceRepository = workspaceRepository,
                remoteCommandBridge = remoteCommandBridge,
                permissionBridge = permissionBridge,
                permissionInspector = permissionInspector,
                approvalEngine = approvalEngine,
                auditLogStore = auditLogStore,
                persistentMemoryStore = persistentMemoryStore,
                killSwitchController = killSwitchController,
                commandDispatcher = commandDispatcher,
                safeAppLauncher = safeAppLauncher,
                safFileManager = safFileManager,
                notificationControlCenter = notificationControlCenter,
                deviceSecurityAuditor = deviceSecurityAuditor,
                voiceCommandManager = voiceCommandManager,
                latestSecurityReportFlow = latestSecurityReportFlow,
            ) as T
        }
    }
}
