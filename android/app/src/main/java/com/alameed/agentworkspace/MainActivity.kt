package com.alameed.agentworkspace

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.viewmodel.compose.viewModel
import com.alameed.agentworkspace.ui.MadarRootScreen
import com.alameed.agentworkspace.ui.MadarTheme
import com.alameed.agentworkspace.ui.MainViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val container = (application as MadarApplication).container
        setContent {
            MadarTheme {
                val mainViewModel: MainViewModel = viewModel(
                    factory = MainViewModel.Factory(
                        application = application,
                        sessionStore = container.sessionStore,
                        pairingRepository = container.pairingRepository,
                        syncClient = container.syncClient,
                        workspaceRepository = container.workspaceRepository,
                        remoteCommandBridge = container.remoteCommandBridge,
                        permissionBridge = container.permissionBridge,
                        permissionInspector = container.permissionInspector,
                        approvalEngine = container.approvalEngine,
                        auditLogStore = container.auditLogStore,
                        persistentMemoryStore = container.persistentConversationMemoryStore,
                        killSwitchController = container.killSwitchController,
                        commandDispatcher = container.commandDispatcher,
                        safeAppLauncher = container.safeAppLauncher,
                        safFileManager = container.safFileManager,
                        notificationControlCenter = container.notificationControlCenter,
                        deviceSecurityAuditor = container.deviceSecurityAuditor,
                        voiceCommandManager = container.voiceCommandManager,
                        latestSecurityReportFlow = container.latestCapturedSecurityReport,
                    ),
                )
                MadarRootScreen(viewModel = mainViewModel)
            }
        }
    }
}
