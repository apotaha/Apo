package com.alameed.agentworkspace.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.FactCheck
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.StopCircle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.alameed.agentworkspace.approval.ApprovalTicket
import com.alameed.agentworkspace.control.killswitch.KillSwitchState
import com.alameed.agentworkspace.control.overlay.FloatingOverlayState
import com.alameed.agentworkspace.control.overlay.YellowBlueOutlinedSpeechView
import com.alameed.agentworkspace.control.pipeline.CommandDispatcherUiState
import com.alameed.agentworkspace.control.voice.VoiceCommandUiState
import com.alameed.agentworkspace.control.voice.VoiceMicStatus
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.network.LiveSocketState
import com.alameed.agentworkspace.network.LiveSocketUiState
import com.alameed.agentworkspace.permissions.PermissionInspectionResult
import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionStatus
import com.alameed.agentworkspace.permissions.SystemSettingsNavigator
import com.alameed.agentworkspace.session.ConnectionHealthStatus
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MadarRootScreen(viewModel: MainViewModel) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    val state by viewModel.uiState.collectAsState()
    val auditEntries by viewModel.auditEntries.collectAsState()
    val killSwitch by viewModel.killSwitchState.collectAsState()
    val dispatcherState by viewModel.dispatcherState.collectAsState()
    val voiceState by viewModel.voiceState.collectAsState()
    val overlayState by viewModel.overlayState.collectAsState()
    val notificationState by viewModel.notificationState.collectAsState()
    val wsState by viewModel.wsState.collectAsState()
    val wsUiState by viewModel.wsUiState.collectAsState()
    val accessibilityBound by viewModel.accessibilityBound.collectAsState()

    var selectedTab by remember { mutableIntStateOf(0) }
    var securitySubTab by remember { mutableIntStateOf(0) }
    var activeRuntimePermissionConstant by remember { mutableStateOf<String?>(null) }

    val runtimePermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { _ ->
        activeRuntimePermissionConstant?.let { viewModel.markRuntimePermissionAsked(it) }
        activeRuntimePermissionConstant = null
        viewModel.refreshPermissions()
        viewModel.tryAutoStartAssistantFeatures()
    }

    val startupPermissionsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions(),
    ) { results ->
        results.keys.forEach { viewModel.markRuntimePermissionAsked(it) }
        viewModel.refreshPermissions()
        viewModel.tryAutoStartAssistantFeatures()
    }

    val safTreeLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree(),
    ) { uri ->
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        viewModel.onSafTreePicked(uri, flags)
    }

    // Request official Android runtime permissions on launch and start always-on mic + floating overlay when ready
    LaunchedEffect(Unit) {
        val needed = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            add(Manifest.permission.CAMERA)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
                add(Manifest.permission.READ_MEDIA_IMAGES)
                add(Manifest.permission.READ_MEDIA_VIDEO)
                add(Manifest.permission.READ_MEDIA_AUDIO)
            } else {
                add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        }.filter { perm ->
            ContextCompat.checkSelfPermission(context, perm) != PackageManager.PERMISSION_GRANTED
        }

        if (needed.isNotEmpty()) {
            startupPermissionsLauncher.launch(needed.toTypedArray())
        } else {
            viewModel.tryAutoStartAssistantFeatures()
        }
    }

    // Re-inspect real OS permissions automatically whenever user returns from Android Settings
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.onReturningFromSystemSettings()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    dispatcherState.pendingApprovalTicket?.let { ticket ->
        ApprovalDecisionDialog(
            ticket = ticket,
            onApprove = { viewModel.resolvePendingApproval(approved = true) },
            onReject = { viewModel.resolvePendingApproval(approved = false) },
        )
    }

    var inAppSpeechX by remember { mutableIntStateOf(40) }
    var inAppSpeechY by remember { mutableIntStateOf(460) }
    var inAppSpeechDismissed by remember { mutableStateOf(false) }

    LaunchedEffect(voiceState.partialTranscript, voiceState.lastTranscript) {
        if (voiceState.partialTranscript.isNotBlank() || voiceState.lastTranscript.isNotBlank()) {
            inAppSpeechDismissed = false
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
        containerColor = MadarColors.SurfaceBg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Color.White,
                    titleContentColor = MadarColors.TextPrimary,
                ),
                title = {
                    Column {
                        Text(
                            text = "غرفة الوكلاء — مدار Android Native",
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            text = "مساحة الوكلاء والتحكم الآمن وأمان الجهاز",
                            style = MaterialTheme.typography.labelMedium,
                            color = MadarColors.TextMuted,
                        )
                    }
                },
                actions = {
                    IconButton(onClick = { viewModel.onReturningFromSystemSettings() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "تحديث الفحص")
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar(containerColor = Color.White) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Lock, contentDescription = null) },
                    label = { Text("الاقتران", fontSize = 10.sp, maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Default.Forum, contentDescription = null) },
                    label = { Text("الوكلاء", fontSize = 10.sp, maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Build, contentDescription = null) },
                    label = { Text("التحكم", fontSize = 10.sp, maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 3,
                    onClick = {
                        viewModel.refreshPermissions()
                        selectedTab = 3
                    },
                    icon = { Icon(Icons.Default.Shield, contentDescription = null) },
                    label = { Text("الأمان", fontSize = 10.sp, maxLines = 1) },
                )
                NavigationBarItem(
                    selected = selectedTab == 4,
                    onClick = {
                        selectedTab = 4
                        viewModel.refreshServerLogsAndSecurityReport()
                    },
                    icon = { Icon(Icons.Default.History, contentDescription = null) },
                    label = { Text("السجلات", fontSize = 10.sp, maxLines = 1) },
                )
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            KillSwitchBanner(
                killSwitch = killSwitch,
                onActivateKillSwitch = viewModel::triggerKillSwitch,
                onResetByUser = viewModel::resetKillSwitchManually,
            )

            NeonAlwaysOnVoiceAndOverlayBar(
                voiceState = voiceState,
                overlayState = overlayState,
                lastStatusArabic = dispatcherState.lastStatusArabic,
                onToggleMute = viewModel::toggleVoiceMute,
                onOpenOrToggleOverlay = {
                    val overlayPerm = state.permissions.firstOrNull {
                        it.target == PermissionTarget.OVERLAY_PERMISSION
                    }
                    if (overlayPerm?.status != RealPermissionStatus.GRANTED) {
                        val intent = SystemSettingsNavigator.buildSettingsIntent(
                            context,
                            PermissionTarget.OVERLAY_PERMISSION,
                        )
                        if (intent != null) context.startActivity(intent)
                    } else if (!overlayState.isServiceRunning) {
                        viewModel.startFloatingAssistantOverlay()
                    } else {
                        viewModel.toggleFloatingAssistantVisibility()
                    }
                },
            )

            CriticalPermissionsQuickStrip(
                permissions = state.permissions,
                onEnableTarget = { item ->
                    if (item.target.isManualSystemSetting) {
                        val intent = SystemSettingsNavigator.buildSettingsIntent(context, item.target)
                        if (intent != null) context.startActivity(intent)
                    } else {
                        activeRuntimePermissionConstant = item.androidConstant
                        runtimePermissionLauncher.launch(item.androidConstant)
                    }
                },
            )

            Column(modifier = Modifier.weight(1f)) {
                when (selectedTab) {
                    0 -> PairingAndSessionTab(
                        state = state,
                        wsState = wsState,
                        wsUiState = wsUiState,
                        viewModel = viewModel,
                    )

                    1 -> WorkspaceAndAgentsTab(
                        state = state,
                        viewModel = viewModel,
                    )

                    2 -> SmartControlTab(
                        state = state,
                        dispatcherState = dispatcherState,
                        voiceState = voiceState,
                        overlayState = overlayState,
                        notificationState = notificationState,
                        accessibilityBound = accessibilityBound,
                        viewModel = viewModel,
                        onPickSafFolder = { safTreeLauncher.launch(null) },
                    )

                    3 -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            FilterChip(
                                selected = securitySubTab == 0,
                                onClick = { securitySubTab = 0 },
                                label = { Text("الصلاحيات الفعلية") },
                                modifier = Modifier.weight(1f),
                            )
                            FilterChip(
                                selected = securitySubTab == 1,
                                onClick = { securitySubTab = 1 },
                                label = { Text("فحص أمان الجهاز") },
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (securitySubTab == 0) {
                            PermissionManagementTab(
                                permissions = state.permissions,
                                onPickSafFolder = { safTreeLauncher.launch(null) },
                                onConfirmEnablePermission = { item: PermissionInspectionResult ->
                                    if (item.target.isManualSystemSetting) {
                                        val intent = SystemSettingsNavigator.buildSettingsIntent(context, item.target)
                                        if (intent != null) context.startActivity(intent)
                                    } else {
                                        activeRuntimePermissionConstant = item.androidConstant
                                        runtimePermissionLauncher.launch(item.androidConstant)
                                    }
                                },
                            )
                        } else {
                            DeviceSecurityAuditTab(
                                state = state,
                                viewModel = viewModel,
                            )
                        }
                    }

                    else -> ApprovalAndAuditTab(
                        state = state,
                        dispatcherState = dispatcherState,
                        entries = auditEntries,
                        viewModel = viewModel,
                    )
                }
            }
        }
    }

        // Top-layer borderless in-app speech fallback when system overlay is not active yet
        val inAppSpoken = (voiceState.partialTranscript.ifBlank { voiceState.lastTranscript }).trim()
        if (!overlayState.isServiceRunning && !voiceState.isMuted && inAppSpoken.isNotBlank() && !inAppSpeechDismissed) {
            AndroidView(
                modifier = Modifier.offset { IntOffset(inAppSpeechX, inAppSpeechY) },
                factory = { ctx ->
                    YellowBlueOutlinedSpeechView(
                        context = ctx,
                        initialFontSizeSp = 20f,
                        onMoveBy = { dx, dy ->
                            val maxW = (ctx.resources.displayMetrics.widthPixels - 160).coerceAtLeast(0)
                            val maxH = (ctx.resources.displayMetrics.heightPixels - 140).coerceAtLeast(0)
                            inAppSpeechX = (inAppSpeechX + dx).coerceIn(0, maxW)
                            inAppSpeechY = (inAppSpeechY + dy).coerceIn(0, maxH)
                        },
                        onFontSizeChanged = {},
                        onDoubleTapDismiss = { inAppSpeechDismissed = true },
                    )
                },
                update = { view ->
                    view.captionText = inAppSpoken
                },
            )
        }
    }
}

@Composable
private fun KillSwitchBanner(
    killSwitch: KillSwitchState,
    onActivateKillSwitch: () -> Unit,
    onResetByUser: () -> Unit,
) {
    Surface(
        color = if (killSwitch.isActive) Color(0xFFFEE2E2) else Color.White,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(
            width = 1.dp,
            color = if (killSwitch.isActive) MadarColors.DangerRed else MadarColors.BorderLight,
        ),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (killSwitch.isActive) {
                        "STOP / KILL SWITCH مفعّل — الاستقبال والتنفيذ متوقفان"
                    } else {
                        "بوابة الطوارئ الفورية (ضمن صلاحيات التطبيق فقط)"
                    },
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                    color = if (killSwitch.isActive) MadarColors.DangerRed else MadarColors.TextPrimary,
                )
                if (killSwitch.isActive) {
                    Text(
                        text = "لن يُستأنف التحكم تلقائياً إلا بعد إعادة التمكين يدوياً منك.",
                        fontSize = 11.sp,
                        color = MadarColors.TextMuted,
                    )
                }
            }
            if (killSwitch.isActive) {
                OutlinedButton(onClick = onResetByUser) {
                    Text("إعادة تمكين يدوياً", fontSize = 11.sp)
                }
            } else {
                Button(
                    onClick = onActivateKillSwitch,
                    colors = ButtonDefaults.buttonColors(containerColor = MadarColors.DangerRed),
                ) {
                    Icon(Icons.Default.StopCircle, contentDescription = null)
                    Text(" STOP / KILL SWITCH", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun NeonAlwaysOnVoiceAndOverlayBar(
    voiceState: VoiceCommandUiState,
    overlayState: FloatingOverlayState,
    lastStatusArabic: String?,
    onToggleMute: () -> Unit,
    onOpenOrToggleOverlay: () -> Unit,
) {
    val caption = when {
        voiceState.partialTranscript.isNotBlank() -> "🎙️ ${voiceState.partialTranscript}"
        voiceState.lastTranscript.isNotBlank() -> "✓ ${voiceState.lastTranscript}"
        voiceState.isMuted -> "المايك مكتوم مؤقتاً — اضغط تشغيل للاستماع المستمر"
        else -> lastStatusArabic ?: "المساعد يستمع باستمرار للأوامر الصوتية العربية..."
    }
    Surface(
        color = Color(0xFF0B1120),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(2.dp, Color(0xFFFACC15)),
        shadowElevation = 6.dp,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (voiceState.isMuted) {
                        "مدار · المايك مكتوم"
                    } else if (voiceState.status == VoiceMicStatus.LISTENING) {
                        "مدار · يستمع الآن"
                    } else {
                        "مدار · متصل وجاهز"
                    },
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFFFDE047),
                )
                Text(
                    text = caption,
                    fontSize = 11.5.sp,
                    color = Color.White,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Button(
                onClick = onToggleMute,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (voiceState.isMuted) Color(0xFFE11D48) else Color(0xFF059669),
                ),
            ) {
                Icon(
                    if (voiceState.isMuted) Icons.Default.MicOff else Icons.Default.Mic,
                    contentDescription = null,
                )
                Text(
                    text = if (voiceState.isMuted) " تشغيل" else " كتم",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Button(
                onClick = onOpenOrToggleOverlay,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = Color(0xFFFACC15),
                    contentColor = Color(0xFF0F172A),
                ),
            ) {
                Icon(Icons.Default.PictureInPictureAlt, contentDescription = null)
                Text(
                    text = if (overlayState.isServiceRunning) " العائم" else " تعويم",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
private fun CriticalPermissionsQuickStrip(
    permissions: List<PermissionInspectionResult>,
    onEnableTarget: (PermissionInspectionResult) -> Unit,
) {
    val neededTargets = remember(permissions) {
        val priority = listOf(
            PermissionTarget.RUNTIME_MICROPHONE,
            PermissionTarget.RUNTIME_CAMERA,
            PermissionTarget.RUNTIME_POST_NOTIFICATIONS,
            PermissionTarget.OVERLAY_PERMISSION,
            PermissionTarget.ACCESSIBILITY_SERVICE,
            PermissionTarget.NOTIFICATION_LISTENER,
            PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION,
            PermissionTarget.USAGE_ACCESS,
        )
        priority.mapNotNull { target ->
            permissions.firstOrNull {
                it.target == target &&
                    it.status != RealPermissionStatus.GRANTED &&
                    it.status != RealPermissionStatus.UNSUPPORTED
            }
        }
    }

    if (neededTargets.isEmpty()) return

    Surface(
        color = Color(0xFFFFFBEB),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, Color(0xFFFDE047)),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Text(
                text = "إكمال صلاحيات الأندرويد للتشغيل الكامل فوق التطبيقات:",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFF92400E),
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(neededTargets, key = { it.target.name }) { item ->
                    val shortLabel = when (item.target) {
                        PermissionTarget.RUNTIME_MICROPHONE -> "تفعيل المايك"
                        PermissionTarget.RUNTIME_CAMERA -> "تفعيل الكاميرا"
                        PermissionTarget.RUNTIME_POST_NOTIFICATIONS -> "صلاحية الإشعارات"
                        PermissionTarget.OVERLAY_PERMISSION -> "الظهور فوق التطبيقات"
                        PermissionTarget.ACCESSIBILITY_SERVICE -> "إمكانية الوصول"
                        PermissionTarget.NOTIFICATION_LISTENER -> "قراءة الإشعارات"
                        PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION -> "استثناء البطارية"
                        PermissionTarget.USAGE_ACCESS -> "بيانات الاستخدام"
                        else -> item.titleArabic
                    }
                    OutlinedButton(
                        onClick = { onEnableTarget(item) },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        Text(shortLabel, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
private fun PairingAndSessionTab(
    state: MadarMainUiState,
    wsState: LiveSocketState,
    wsUiState: LiveSocketUiState,
    viewModel: MainViewModel,
) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text("الاقتران الآمن مع خادم مدار (HTTPS + WSS)", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "يُشفّر رمز الجلسة عبر Android Keystore (AES-256-GCM) داخل DataStore، ولا يحتوي APK على أي مفاتيح API.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MadarColors.TextMuted,
                    )

                    OutlinedTextField(
                        value = state.backendUrlInput,
                        onValueChange = viewModel::updateBackendUrl,
                        label = { Text("عنوان الخادم (HTTPS فقط)") },
                        placeholder = { Text("https://example.run.app") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    OutlinedTextField(
                        value = state.pairingCodeInput,
                        onValueChange = viewModel::updatePairingCode,
                        label = { Text("رمز الاقتران أحادي الاستخدام (MDR-...)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = viewModel::testHttpsHealth,
                            enabled = !state.isLoadingNetwork,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("فحص HTTPS")
                        }
                        Button(
                            onClick = viewModel::pairWithServer,
                            enabled = !state.isLoadingNetwork,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("تنفيذ الاقتران")
                        }
                    }

                    state.statusMessageArabic?.let { msg ->
                        Surface(
                            color = if (state.isErrorStatus) Color(0xFFFEF2F2) else Color(0xFFECFDF5),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(
                                1.dp,
                                if (state.isErrorStatus) Color(0xFFFECACA) else Color(0xFFA7F3D0),
                            ),
                        ) {
                            Text(
                                text = msg,
                                modifier = Modifier.padding(10.dp),
                                style = MaterialTheme.typography.bodyMedium,
                                color = if (state.isErrorStatus) MadarColors.DangerRed else Color(0xFF065F46),
                            )
                        }
                    }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("حالة الجلسة وقناة WSS المباشرة", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = when (state.connectionStatus) {
                            ConnectionHealthStatus.CONNECTED -> "الجلسة: متصل ومقترن"
                            ConnectionHealthStatus.REFRESHING -> "الجلسة: جاري التجديد"
                            ConnectionHealthStatus.EXPIRED_OR_REVOKED -> "الجلسة: منتهية أو ملغاة"
                            ConnectionHealthStatus.NETWORK_ERROR -> "الجلسة: خطأ اتصال آمن"
                            ConnectionHealthStatus.UNPAIRED -> "الجلسة: غير مقترن بعد"
                        },
                        fontWeight = FontWeight.Bold,
                    )
                    val wsArabicLabel = when (wsState) {
                        LiveSocketState.DISCONNECTED -> "غير متصل"
                        LiveSocketState.CONNECTING -> "جاري فتح قناة WSS..."
                        LiveSocketState.CONNECTED -> "متصل وموثّق عبر WSS"
                        LiveSocketState.RECONNECTING -> "إعادة الاتصال (${wsUiState.retryAttempt}) خلال ${wsUiState.nextRetryDelayMs / 1000}ث..."
                        LiveSocketState.AUTH_EXPIRED -> "انتهت الجلسة / أُلغيت"
                        LiveSocketState.ERROR -> "انقطع الاتصال"
                    }
                    Text("حالة WSS (/api/android/ws): $wsArabicLabel", fontSize = 12.sp, color = MadarColors.TextMuted)
                    wsUiState.stoppedReasonArabic?.let {
                        Text(it, fontSize = 11.sp, color = MadarColors.DangerRed)
                    }
                    wsUiState.lastErrorArabic?.let {
                        Text(it, fontSize = 11.sp, color = MadarColors.Amber)
                    }
                    state.lastWsEventArabic?.let {
                        Text(it, fontSize = 11.sp, color = MadarColors.PrimaryBlue)
                    }

                    state.activeSession?.let { s ->
                        Text("الجهاز: ${s.deviceName} · ${s.accountLabel}", fontSize = 13.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = viewModel::verifyOrRefreshSession) {
                                Text("تحديث الجلسة")
                            }
                            OutlinedButton(
                                onClick = {
                                    if (wsState == LiveSocketState.CONNECTED) {
                                        viewModel.disconnectWebSocketChannel()
                                    } else {
                                        viewModel.connectWebSocketChannel()
                                    }
                                },
                            ) {
                                Text(if (wsState == LiveSocketState.CONNECTED) "فصل WSS" else "اتصال WSS")
                            }
                        }
                        Button(
                            onClick = viewModel::revokeAndWipeSession,
                            colors = ButtonDefaults.buttonColors(containerColor = MadarColors.DangerRed),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("إلغاء ومسح الجلسة")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ApprovalAndAuditTab(
    state: MadarMainUiState,
    dispatcherState: CommandDispatcherUiState,
    entries: List<AuditDecisionEntry>,
    viewModel: MainViewModel,
) {
    val formatter = remember { SimpleDateFormat("HH:mm:ss", Locale.getDefault()) }
    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            ServerLogsAndSecurityReportSection(
                serverLogs = state.serverControlLogs,
                latestSecurityReport = state.serverLatestSecurityReport,
                isPaired = state.activeSession != null,
                onRefreshFromServer = viewModel::refreshServerLogsAndSecurityReport,
            )
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(16.dp),
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.FactCheck, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("اختبار محرك MadarPermissionApprovalEngine", style = MaterialTheme.typography.titleMedium)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { viewModel.evaluateSampleOperation("normal") }, modifier = Modifier.weight(1f)) {
                            Text("فحص عادي", fontSize = 12.sp)
                        }
                        Button(
                            onClick = { viewModel.evaluateSampleOperation("sensitive") },
                            colors = ButtonDefaults.buttonColors(containerColor = MadarColors.Amber),
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("حساسة (موافقة)", fontSize = 12.sp)
                        }
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { viewModel.evaluateSampleOperation("permission_needed") }, modifier = Modifier.weight(1f)) {
                            Text("إذن نظام مفقود", fontSize = 11.sp)
                        }
                        OutlinedButton(onClick = { viewModel.evaluateSampleOperation("unknown") }, modifier = Modifier.weight(1f)) {
                            Text("عملية مبهمة", fontSize = 11.sp)
                        }
                    }
                    dispatcherState.lastStatusArabic?.let {
                        Text(it, fontSize = 12.sp, color = MadarColors.TextPrimary)
                    }
                }
            }
        }

        item {
            Text("سجل التدقيق المشفر المحلي (${entries.size})", style = MaterialTheme.typography.titleMedium)
        }

        items(entries, key = { "${it.operationId}_${it.decidedAtMs}_${it.decision.name}" }) { entry ->
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(12.dp),
            ) {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(entry.operationType, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        Text(formatter.format(Date(entry.decidedAtMs)), fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = MadarColors.TextMuted)
                    }
                    Text(entry.summaryArabic, fontSize = 12.sp)
                    Text(
                        text = "${entry.decision.name} · ${entry.executionStatus.name} · FP:${entry.fingerprintPrefix}",
                        fontSize = 10.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MadarColors.TextMuted,
                    )
                }
            }
        }
    }
}

@Composable
private fun ApprovalDecisionDialog(
    ticket: ApprovalTicket,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onReject,
        title = { Text("طلب موافقة فردية صريحة") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("العملية: ${ticket.operationNameArabic}", fontWeight = FontWeight.Bold)
                Text("المستهدف: ${ticket.target}")
                Text("السبب: ${ticket.reasonArabic}")
                Text("التأثير المتوقع: ${ticket.expectedImpactArabic}")
                Text(
                    text = "مستوى الخطورة: ${ticket.riskLevel.labelArabic}",
                    color = MadarColors.DangerRed,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "المعرّف: ${ticket.operationId} · البصمة: ${ticket.fingerprintSha256.take(12)}...",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = MadarColors.TextMuted,
                )
            }
        },
        confirmButton = {
            Button(onClick = onApprove) {
                Text("موافقة لهذه العملية فقط")
            }
        },
        dismissButton = {
            OutlinedButton(onClick = onReject) {
                Text("رفض وإيقاف")
            }
        },
    )
}
