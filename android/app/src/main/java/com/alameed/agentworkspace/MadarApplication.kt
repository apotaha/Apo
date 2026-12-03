package com.alameed.agentworkspace

import android.app.Application
import com.alameed.agentworkspace.approval.MadarPermissionApprovalEngine
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.control.launcher.SafeAppLauncher
import com.alameed.agentworkspace.control.notifications.NotificationControlCenter
import com.alameed.agentworkspace.control.pipeline.AgentCommandDispatcher
import com.alameed.agentworkspace.control.pipeline.AndroidControlActionExecutor
import com.alameed.agentworkspace.control.pipeline.RemoteCommandBridge
import com.alameed.agentworkspace.control.saf.SafFileManager
import com.alameed.agentworkspace.control.voice.ArabicVoiceCommandManager
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.core.SystemMadarClock
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.DataStoreAuditLogStore
import com.alameed.agentworkspace.memory.AndroidEncryptedFileVaultBackend
import com.alameed.agentworkspace.memory.PersistentConversationMemoryStore
import com.alameed.agentworkspace.network.AndroidNetworkConnectivityMonitor
import com.alameed.agentworkspace.network.AndroidSyncClient
import com.alameed.agentworkspace.network.CommandDeduplicator
import com.alameed.agentworkspace.network.NetworkPairingRepository
import com.alameed.agentworkspace.network.PairingRepository
import com.alameed.agentworkspace.network.WorkspaceRepository
import com.alameed.agentworkspace.permissions.AndroidSystemPermissionBridge
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.security.AndroidKeystoreAesGcmProvider
import com.alameed.agentworkspace.security.CryptoCipherProvider
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditReport
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditor
import com.alameed.agentworkspace.session.DataStoreEncryptedSessionStore
import com.alameed.agentworkspace.session.EncryptedSessionStore
import kotlinx.coroutines.flow.MutableStateFlow

class MadarApplication : Application() {
    lateinit var container: MadarAppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = MadarAppContainer(this)
    }
}

class MadarAppContainer(app: Application) {
    private val cipherProvider: CryptoCipherProvider = AndroidKeystoreAesGcmProvider()
    val sessionStore: EncryptedSessionStore = DataStoreEncryptedSessionStore(
        context = app,
        cipherProvider = cipherProvider,
    )
    val auditLogStore: AuditLogStore = DataStoreAuditLogStore(
        context = app,
        cipherProvider = cipherProvider,
    )
    val persistentConversationMemoryStore: PersistentConversationMemoryStore =
        PersistentConversationMemoryStore(
            backend = AndroidEncryptedFileVaultBackend(
                appFilesDir = app.filesDir,
                cipherProvider = cipherProvider,
            ),
        )
    val pairingRepository: PairingRepository = NetworkPairingRepository(
        sessionStore = sessionStore,
        clock = SystemMadarClock,
    )
    val syncClient: AndroidSyncClient = AndroidSyncClient(
        pairingRepository = pairingRepository,
    )
    val workspaceRepository: WorkspaceRepository = WorkspaceRepository(
        pairingRepository = pairingRepository,
    )
    val permissionBridge: AndroidSystemPermissionBridge = AndroidSystemPermissionBridge(app)
    val permissionInspector: RealPermissionInspector = RealPermissionInspector(
        bridge = permissionBridge,
    )
    val approvalEngine: MadarPermissionApprovalEngine = MadarPermissionApprovalEngine(
        permissionInspector = permissionInspector,
        auditLogStore = auditLogStore,
        clock = SystemMadarClock,
    )
    val killSwitchController: KillSwitchController = KillSwitchController(
        auditLogStore = auditLogStore,
        clock = SystemMadarClock,
    )
    val safeAppLauncher: SafeAppLauncher = SafeAppLauncher(app)
    val safFileManager: SafFileManager = SafFileManager(app)
    val notificationControlCenter: NotificationControlCenter = NotificationControlCenter(app)
    val deviceSecurityAuditor: DeviceSecurityAuditor = DeviceSecurityAuditor(app)
    val voiceCommandManager: ArabicVoiceCommandManager = ArabicVoiceCommandManager(
        context = app,
        permissionInspector = permissionInspector,
        killSwitchController = killSwitchController,
    )

    internal val latestCapturedSecurityReport = MutableStateFlow<DeviceSecurityAuditReport?>(null)

    private val controlExecutor: AndroidControlActionExecutor = AndroidControlActionExecutor(
        permissionInspector = permissionInspector,
        safeAppLauncher = safeAppLauncher,
        safFileManager = safFileManager,
        notificationControlCenter = notificationControlCenter,
        deviceSecurityAuditor = deviceSecurityAuditor,
        onSecurityAuditCaptured = { report -> latestCapturedSecurityReport.value = report },
    )

    val commandDispatcher: AgentCommandDispatcher = AgentCommandDispatcher(
        killSwitchController = killSwitchController,
        approvalEngine = approvalEngine,
        auditLogStore = auditLogStore,
        executor = controlExecutor,
        syncClient = syncClient,
        clock = SystemMadarClock,
    )

    val commandDeduplicator: CommandDeduplicator = CommandDeduplicator()

    val connectivityMonitor: AndroidNetworkConnectivityMonitor = AndroidNetworkConnectivityMonitor(
        context = app,
        onNetworkRestored = {
            syncClient.webSocketClient.onNetworkBecameAvailable()
        },
    )

    val remoteCommandBridge: RemoteCommandBridge = RemoteCommandBridge(
        killSwitchController = killSwitchController,
        commandDispatcher = commandDispatcher,
        auditLogStore = auditLogStore,
        deduplicator = commandDeduplicator,
        verifySessionValid = {
            when (val verified = pairingRepository.verifyOrRefreshSession()) {
                is AppResult.Success -> AppResult.Success(Unit)
                is AppResult.Failure -> verified
            }
        },
        sendStatusFrame = { frame -> syncClient.webSocketClient.sendJsonMessage(frame) },
        useServerAnalyzer = true,
    )

    init {
        syncClient.webSocketClient.configureGuards(
            isKillSwitchActive = { killSwitchController.isActive },
            isNetworkAvailable = { connectivityMonitor.isNetworkCurrentlyAvailable() },
            verifySessionAndGetToken = {
                when (val res = pairingRepository.verifyOrRefreshSession()) {
                    is AppResult.Success -> AppResult.Success(res.data.accessToken)
                    is AppResult.Failure -> res
                }
            },
        )
        killSwitchController.registerOnStopListener {
            syncClient.webSocketClient.stopForSafety("توقف اتصال WSS فوراً عبر STOP / KILL SWITCH.")
        }
        connectivityMonitor.startMonitoring()
    }
}
