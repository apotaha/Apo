package com.alameed.agentworkspace.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.alameed.agentworkspace.memory.MEMORY_BYTES_PER_GB
import com.alameed.agentworkspace.memory.MEMORY_MAX_QUOTA_GB
import com.alameed.agentworkspace.memory.MEMORY_MIN_QUOTA_GB
import com.alameed.agentworkspace.memory.PersistedConversationRecord
import com.alameed.agentworkspace.memory.PersistentConversationMemoryStore
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alameed.agentworkspace.network.ServerControlLogEntryDto
import com.alameed.agentworkspace.network.ServerPersistedSecurityReportDto
import com.alameed.agentworkspace.network.WorkspaceChatMessageDto
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun WorkspaceAndAgentsTab(
    state: MadarMainUiState,
    viewModel: MainViewModel,
) {
    var subTab by remember { mutableIntStateOf(0) }

    LaunchedEffect(state.activeSession?.sessionId) {
        if (state.activeSession != null) {
            viewModel.refreshWorkspaceChatAndOverview()
        }
    }

    val memoryState by viewModel.memoryVaultState.collectAsState()

    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(
                selected = subTab == 0,
                onClick = { subTab = 0 },
                label = { Text("محادثة الوكلاء (${state.chatMessages.size})") },
            )
            FilterChip(
                selected = subTab == 1,
                onClick = {
                    subTab = 1
                    viewModel.refreshWorkspaceOverviewOnly()
                },
                label = { Text("لوحة الوكلاء والمهام") },
            )
            FilterChip(
                selected = subTab == 2,
                onClick = {
                    subTab = 2
                    viewModel.refreshPersistentMemoryVault()
                },
                label = { Text("ذاكرة المساعد (${memoryState.entryCount})") },
            )
        }

        if (subTab == 2) {
            PersistentMemoryVaultSubTab(viewModel = viewModel)
            return
        }

        if (state.activeSession == null) {
            Surface(
                color = Color(0xFFFFFBEB),
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, Color(0xFFFDE68A)),
            ) {
                Text(
                    text = "يرجى إتمام الاقتران بالخادم من تبويب «الاقتران» أولاً حتى يتم تحميل محادثات الوكلاء والبيانات الحقيقية عبر HTTPS.",
                    modifier = Modifier.padding(14.dp),
                    color = Color(0xFF92400E),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            return
        }

        if (subTab == 0) {
            WorkspaceChatSubTab(state = state, viewModel = viewModel)
        } else {
            AgentsDashboardSubTab(state = state, viewModel = viewModel)
        }
    }
}

@Composable
private fun WorkspaceChatSubTab(
    state: MadarMainUiState,
    viewModel: MainViewModel,
) {
    val formatter = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }
    val dispatcherState by viewModel.dispatcherState.collectAsState()

    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Provider switch & refresh
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            border = BorderStroke(1.dp, MadarColors.BorderLight),
            shape = RoundedCornerShape(14.dp),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = state.chatProvider == "gemini",
                        onClick = { viewModel.setChatProvider("gemini") },
                        label = { Text("Gemini (الخادم)") },
                    )
                    FilterChip(
                        selected = state.chatProvider == "groq",
                        onClick = { viewModel.setChatProvider("groq") },
                        label = { Text("Groq (الخادم)") },
                    )
                    FilterChip(
                        selected = state.chatProvider == "openclaw",
                        onClick = { viewModel.setChatProvider("openclaw") },
                        label = { Text("OpenClaw") },
                    )
                }
                OutlinedButton(
                    onClick = { viewModel.refreshWorkspaceChatAndOverview() },
                    enabled = !state.isChatLoading,
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = null)
                    Text(" تحديث", fontSize = 11.sp)
                }
            }
        }

        state.chatErrorArabic?.let { err ->
            Surface(
                color = Color(0xFFFEF2F2),
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, Color(0xFFFECACA)),
            ) {
                Text(
                    text = err,
                    color = MadarColors.DangerRed,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(10.dp),
                )
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (state.chatMessages.isEmpty() && !state.isChatLoading) {
                item {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        border = BorderStroke(1.dp, MadarColors.BorderLight),
                        shape = RoundedCornerShape(14.dp),
                    ) {
                        Text(
                            text = "مفيش رسائل مسجلة للجلسة دي لسه. اكتب سؤالك أو طلبك وهيتبعت لـ Gemini أو Groq أو OpenClaw عبر الخادم.",
                            modifier = Modifier.padding(14.dp),
                            color = MadarColors.TextMuted,
                            fontSize = 13.sp,
                        )
                    }
                }
            }

            items(state.chatMessages, key = { it.id }) { msg ->
                ChatMessageCard(
                    msg = msg,
                    timeText = formatter.format(Date(msg.createdAtMs)),
                    onProposeToApprovalEngine = { cmd ->
                        viewModel.submitControlCommand(rawCommand = cmd, source = "agent_chat")
                    },
                )
            }

            if (state.isChatLoading) {
                item {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(8.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator()
                        Text("  جاري التواصل مع الخادم...", fontSize = 12.sp, color = MadarColors.TextMuted)
                    }
                }
            }
        }

        dispatcherState.lastStatusArabic?.let { dispatchNote ->
            Surface(
                color = if (dispatcherState.isError) Color(0xFFFEF2F2) else Color(0xFFECFDF5),
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(
                    1.dp,
                    if (dispatcherState.isError) Color(0xFFFECACA) else Color(0xFFA7F3D0),
                ),
            ) {
                Text(
                    text = dispatchNote,
                    color = if (dispatcherState.isError) MadarColors.DangerRed else Color(0xFF065F46),
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = state.chatInput,
                onValueChange = viewModel::updateChatInput,
                placeholder = { Text("اكتب للوكيل عبر ${state.chatProvider}...") },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            Button(
                onClick = viewModel::sendWorkspaceChatMessage,
                enabled = !state.isChatLoading && state.chatInput.isNotBlank(),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "إرسال")
            }
        }
    }
}

@Composable
private fun ChatMessageCard(
    msg: WorkspaceChatMessageDto,
    timeText: String,
    onProposeToApprovalEngine: (String) -> Unit,
) {
    val isUser = msg.role == "user"
    val (statusLabel, statusColor) = when (msg.status) {
        "pending" -> "قيد الانتظار" to Color(0xFF64748B)
        "running" -> "قيد التنفيذ" to MadarColors.PrimaryBlue
        "awaiting_approval" -> "يتطلب موافقة" to MadarColors.Amber
        "failed" -> "فشل" to MadarColors.DangerRed
        else -> "مكتمل" to Color(0xFF059669)
    }

    Card(
        colors = CardDefaults.cardColors(
            containerColor = if (isUser) Color(0xFFEFF6FF) else Color.White,
        ),
        border = BorderStroke(
            1.dp,
            if (isUser) Color(0xFFBFDBFE) else MadarColors.BorderLight,
        ),
        shape = RoundedCornerShape(14.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (isUser) "أنت · ${msg.provider}" else "الوكيل (${msg.provider})",
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.sp,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        color = statusColor.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text(
                            text = statusLabel,
                            color = statusColor,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                    Text(timeText, fontSize = 10.sp, color = MadarColors.TextMuted)
                }
            }

            Text(msg.content, fontSize = 13.sp, color = MadarColors.TextPrimary)

            if (msg.steps.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("خطوات التنفيذ:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = MadarColors.TextMuted)
                    msg.steps.forEach { step ->
                        Text("• $step", fontSize = 11.sp, color = MadarColors.TextMuted)
                    }
                }
            }

            msg.errorMessage?.takeIf { it.isNotBlank() }?.let { err ->
                Surface(
                    color = Color(0xFFFEF2F2),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text(
                        text = "الخطأ الفعلي: $err",
                        color = MadarColors.DangerRed,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(8.dp),
                    )
                }
            }

            msg.proposedCommandText?.takeIf { it.isNotBlank() }?.let { cmd ->
                OutlinedButton(
                    onClick = { onProposeToApprovalEngine(cmd) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("مراجعة الأمر عبر محرك الموافقات: \"$cmd\"", fontSize = 11.sp)
                }
            }
        }
    }
}

@Composable
private fun AgentsDashboardSubTab(
    state: MadarMainUiState,
    viewModel: MainViewModel,
) {
    val overview = state.workspaceOverview
    val timeFmt = remember { SimpleDateFormat("HH:mm:ss", Locale.getDefault()) }

    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(14.dp),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("حالة المزامنة من الخادم", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        Text(
                            text = if (overview?.syncedAtMs != null) {
                                "آخر مزامنة: ${timeFmt.format(Date(overview.syncedAtMs))}"
                            } else {
                                "لا توجد مزامنة من واجهة الويب بعد"
                            },
                            fontSize = 11.sp,
                            color = MadarColors.TextMuted,
                        )
                    }
                    OutlinedButton(
                        onClick = { viewModel.refreshWorkspaceOverviewOnly() },
                        enabled = !state.isOverviewLoading,
                    ) {
                        Icon(Icons.Default.CloudSync, contentDescription = null)
                        Text(" مزامنة", fontSize = 11.sp)
                    }
                }
            }
        }

        if (overview == null || !overview.hasSyncedWorkspaceData) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFFF8FAFC)),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text("لا توجد بيانات متوفرة من الخادم حالياً", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(
                            text = "لم تُرسل مساحة العمل على الويب قائمة الوكلاء والمهام أو الذاكرة المشتركة بعد. لا يعرض مدار أي بيانات وهمية هنا.",
                            fontSize = 12.sp,
                            color = MadarColors.TextMuted,
                        )
                    }
                }
            }
            return@LazyColumn
        }

        item {
            Text("الوكلاء النشطون (${overview.agents.size})", style = MaterialTheme.typography.titleMedium)
        }

        items(overview.agents, key = { it.id }) { agent ->
            val isConnected = agent.status !in setOf("offline", "disconnected", "error", "stopped")
            val connectionLabel = when (agent.status.lowercase(Locale.ROOT)) {
                "working", "active", "running" -> "متصل · قيد العمل"
                "thinking" -> "متصل · يخطط"
                "waiting_user" -> "متصل · ينتظر قرارك"
                "idle", "ready" -> "متصل · جاهز"
                else -> "غير متصل (${agent.status})"
            }
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(12.dp),
            ) {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.SmartToy, contentDescription = null, tint = MadarColors.PrimaryBlue)
                            Text("${agent.codeName} · ${agent.name}", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        }
                        Surface(
                            color = if (isConnected) Color(0xFFECFDF5) else Color(0xFFFEF2F2),
                            shape = RoundedCornerShape(8.dp),
                        ) {
                            Text(
                                text = connectionLabel,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (isConnected) Color(0xFF065F46) else MadarColors.DangerRed,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                            )
                        }
                    }
                    Text(agent.specialty, fontSize = 12.sp, color = MadarColors.TextMuted)
                    agent.currentTaskTitle?.let {
                        Text("المهمة الحالية: $it", fontSize = 11.sp, color = Color(0xFF065F46))
                    }
                    Text("آخر نبضة: ${agent.lastHeartbeat}", fontSize = 10.sp, color = MadarColors.TextMuted)
                }
            }
        }

        val currentTasks = overview.tasks.filter {
            it.status.lowercase(Locale.ROOT) !in setOf("completed", "failed", "cancelled", "stopped")
        }
        val finishedTasks = overview.tasks.filter {
            it.status.lowercase(Locale.ROOT) in setOf("completed", "failed", "cancelled", "stopped")
        }

        if (currentTasks.isNotEmpty()) {
            item {
                Text("المهام الحالية (${currentTasks.size})", style = MaterialTheme.typography.titleMedium)
            }
            items(currentTasks, key = { it.id }) { task ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(task.title, fontWeight = FontWeight.Bold, fontSize = 12.sp, modifier = Modifier.weight(1f))
                            Text("${task.status} (${task.progress}%)", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = MadarColors.PrimaryBlue)
                        }
                        Text("${task.agentName} · ${task.updatedAt}", fontSize = 11.sp, color = MadarColors.TextMuted)
                        task.errorMessage?.let {
                            Text("ملاحظة: $it", fontSize = 11.sp, color = MadarColors.DangerRed)
                        }
                    }
                }
            }
        }

        if (finishedTasks.isNotEmpty()) {
            item {
                Text("المهام المكتملة والفاشلة (${finishedTasks.size})", style = MaterialTheme.typography.titleMedium)
            }
            items(finishedTasks, key = { it.id }) { task ->
                val isFailed = task.status.lowercase(Locale.ROOT) in setOf("failed", "cancelled", "stopped")
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = if (isFailed) Color(0xFFFEF2F2) else Color.White,
                    ),
                    border = BorderStroke(1.dp, if (isFailed) Color(0xFFFECACA) else MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(task.title, fontWeight = FontWeight.Bold, fontSize = 12.sp, modifier = Modifier.weight(1f))
                            Text(
                                text = "${task.status} (${task.progress}%)",
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                color = if (isFailed) MadarColors.DangerRed else Color(0xFF065F46),
                            )
                        }
                        Text("${task.agentName} · ${task.updatedAt}", fontSize = 11.sp, color = MadarColors.TextMuted)
                        task.errorMessage?.let {
                            Text("السبب: $it", fontSize = 11.sp, color = MadarColors.DangerRed)
                        }
                    }
                }
            }
        }

        if (overview.scheduledTasks.isNotEmpty()) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Default.Schedule, contentDescription = null, tint = MadarColors.Amber)
                    Text("المهام المجدولة (${overview.scheduledTasks.size})", style = MaterialTheme.typography.titleMedium)
                }
            }
            items(overview.scheduledTasks, key = { it.id }) { sch ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                        Text(sch.title, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        Text("${sch.agentName} · ${sch.scheduleLabel} · القادم: ${sch.nextRunAt}", fontSize = 11.sp, color = MadarColors.TextMuted)
                    }
                }
            }
        }

        if (overview.memoryEntries.isNotEmpty()) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Icons.Default.Memory, contentDescription = null, tint = MadarColors.PrimaryBlue)
                    Text("الذاكرة المشتركة (${overview.memoryEntries.size})", style = MaterialTheme.typography.titleMedium)
                }
            }
            items(overview.memoryEntries, key = { it.id }) { mem ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(mem.title, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            Text(mem.category, fontSize = 10.sp, color = MadarColors.PrimaryBlue)
                        }
                        Text(mem.content, fontSize = 11.sp, color = MadarColors.TextMuted)
                    }
                }
            }
        }
    }
}

@Composable
fun ServerLogsAndSecurityReportSection(
    serverLogs: List<ServerControlLogEntryDto>,
    latestSecurityReport: ServerPersistedSecurityReportDto?,
    isPaired: Boolean,
    onRefreshFromServer: () -> Unit,
) {
    val formatter = remember { SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()) }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Card(
            colors = CardDefaults.cardColors(containerColor = Color.White),
            border = BorderStroke(1.dp, MadarColors.BorderLight),
            shape = RoundedCornerShape(14.dp),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Security, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("التقارير وسجلات الخادم المزامنة", style = MaterialTheme.typography.titleMedium)
                    }
                    OutlinedButton(
                        onClick = onRefreshFromServer,
                        enabled = isPaired,
                    ) {
                        Text("جلب من الخادم", fontSize = 11.sp)
                    }
                }

                if (!isPaired) {
                    Text(
                        text = "اقترن بالخادم لعرض آخر تقرير فحص أمان وسجلات التنفيذ المحفوظة على الخادم.",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )
                } else {
                    if (latestSecurityReport != null) {
                        Surface(
                            color = Color(0xFFECFDF5),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFFA7F3D0)),
                        ) {
                            Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    text = "آخر تقرير أمان محفوظ (${latestSecurityReport.overallStatus}) · ${
                                        formatter.format(Date(latestSecurityReport.receivedAtMs))
                                    }",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp,
                                    color = Color(0xFF065F46),
                                )
                                Text(
                                    text = "تصحيح الأمان: ${latestSecurityReport.securityPatchLevel} · تاريخ الفحص: ${
                                        formatter.format(Date(latestSecurityReport.checkedAtMs))
                                    }",
                                    fontSize = 11.sp,
                                    color = Color(0xFF047857),
                                )
                                Text(latestSecurityReport.serverSummaryArabic, fontSize = 12.sp, color = Color(0xFF064E3B))
                                if (latestSecurityReport.serverRecommendations.isNotEmpty()) {
                                    Text("توصيات الخادم:", fontWeight = FontWeight.Bold, fontSize = 11.sp, color = Color(0xFF065F46))
                                    latestSecurityReport.serverRecommendations.forEach { rec ->
                                        Text("• $rec", fontSize = 11.sp, color = Color(0xFF064E3B))
                                    }
                                }
                            }
                        }
                    } else {
                        Text(
                            text = "لا يوجد تقرير أمان محفوظ على الخادم لهذا الجهاز بعد.",
                            fontSize = 12.sp,
                            color = MadarColors.TextMuted,
                        )
                    }

                    Text("سجلات التحكم على الخادم (${serverLogs.size})", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    if (serverLogs.isEmpty()) {
                        Text("لا توجد سجلات مزامنة على الخادم حتى الآن.", fontSize = 11.sp, color = MadarColors.TextMuted)
                    } else {
                        serverLogs.take(15).forEach { log ->
                            Surface(
                                color = Color(0xFFF8FAFC),
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, MadarColors.BorderLight),
                            ) {
                                Column(modifier = Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                        Text(log.operationType, fontWeight = FontWeight.Bold, fontSize = 11.sp)
                                        Text(formatter.format(Date(log.decidedAtMs)), fontSize = 10.sp, color = MadarColors.TextMuted)
                                    }
                                    Text(log.summaryArabic, fontSize = 11.sp)
                                    Text(
                                        text = "${log.decision} · ${log.executionStatus}",
                                        fontSize = 10.sp,
                                        fontFamily = FontFamily.Monospace,
                                        color = MadarColors.TextMuted,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PersistentMemoryVaultSubTab(viewModel: MainViewModel) {
    val memoryState by viewModel.memoryVaultState.collectAsState()
    var sliderGb by remember(memoryState.quotaGb) { mutableFloatStateOf(memoryState.quotaGb) }
    var searchQuery by remember { mutableStateOf("") }
    var showWipeConfirmDialog by remember { mutableStateOf(false) }
    val formatter = remember { SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()) }

    if (showWipeConfirmDialog) {
        AlertDialog(
            onDismissRequest = { showWipeConfirmDialog = false },
            icon = { Icon(Icons.Default.Warning, contentDescription = null, tint = MadarColors.DangerRed) },
            title = { Text("تأكيد مسح ذاكرة المساعد بالكامل") },
            text = {
                Text(
                    "سيتم مسح جميع سجلات المحادثات والأوامر الصوتية المحفوظة محلياً (${memoryState.entryCount} سجل) بشكل نهائي ولا يمكن استرجاعها. لا يتم المسح أبداً دون تأكيدك اليدوي.",
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showWipeConfirmDialog = false
                        viewModel.wipeAllPersistentMemoryConfirmedByUser()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MadarColors.DangerRed),
                ) {
                    Text("نعم، امسح الذاكرة نهائياً")
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { showWipeConfirmDialog = false }) {
                    Text("إلغاء")
                }
            },
        )
    }

    val filteredEntries = remember(memoryState.recentEntries, searchQuery) {
        val q = searchQuery.trim()
        if (q.isEmpty()) {
            memoryState.recentEntries
        } else {
            memoryState.recentEntries.filter {
                it.content.contains(q, ignoreCase = true) ||
                    it.source.contains(q, ignoreCase = true) ||
                    it.topicTag.contains(q, ignoreCase = true)
            }
        }
    }

    val usageRatio = if (memoryState.quotaBytes > 0L) {
        (memoryState.usedBytes.toFloat() / memoryState.quotaBytes.toFloat()).coerceIn(0f, 1f)
    } else {
        0f
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(14.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(Icons.Default.Memory, contentDescription = null, tint = MadarColors.PrimaryBlue)
                            Text("ذاكرة المحادثات الدائمة المشفرة (1 – 3 GB)", style = MaterialTheme.typography.titleMedium)
                        }
                        IconButton(onClick = { viewModel.refreshPersistentMemoryVault() }) {
                            Icon(Icons.Default.Refresh, contentDescription = "تحديث الذاكرة")
                        }
                    }

                    Text(
                        text = "تُحفظ كل محادثاتك وأوامرك الصوتية داخل مخزن مشفّر بـ Android Keystore AES-256-GCM ولا تُحذف تلقائياً بين الجلسات.",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )

                    LinearProgressIndicator(
                        progress = { usageRatio },
                        modifier = Modifier.fillMaxWidth(),
                        color = if (usageRatio > 0.85f) MadarColors.Amber else MadarColors.PrimaryBlue,
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "المستخدم: ${formatStorageBytes(memoryState.usedBytes)}",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "الحد المحدد: ${PersistentConversationMemoryStore.formatGbLabel(memoryState.quotaGb)} GB (${memoryState.entryCount} سجل)",
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace,
                            color = MadarColors.PrimaryBlue,
                        )
                    }

                    Text(
                        text = "المساحة المتاحة فعلياً على الجهاز (StatFs): ${formatStorageBytes(memoryState.deviceAvailableBytes)} · السقف الفعلي الآمن: ${formatStorageBytes(memoryState.effectiveCapBytes)}",
                        fontSize = 11.sp,
                        color = if (memoryState.deviceAvailableBytes < MEMORY_BYTES_PER_GB) MadarColors.Amber else MadarColors.TextMuted,
                    )

                    memoryState.lastStatusArabic?.let { note ->
                        Surface(
                            color = Color(0xFFECFDF5),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, Color(0xFFA7F3D0)),
                        ) {
                            Text(
                                text = note,
                                fontSize = 11.sp,
                                color = Color(0xFF065F46),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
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
                shape = RoundedCornerShape(14.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "تخصيص حجم الذاكرة الدائمة: ${PersistentConversationMemoryStore.formatGbLabel(sliderGb)} GB",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                    )
                    Slider(
                        value = sliderGb,
                        onValueChange = { sliderGb = it },
                        onValueChangeFinished = { viewModel.setMemoryQuotaGb(sliderGb) },
                        valueRange = MEMORY_MIN_QUOTA_GB..MEMORY_MAX_QUOTA_GB,
                        steps = 19,
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        listOf(1.0f, 2.0f, 3.0f).forEach { presetGb ->
                            FilterChip(
                                selected = kotlin.math.abs(memoryState.quotaGb - presetGb) < 0.08f,
                                onClick = {
                                    sliderGb = presetGb
                                    viewModel.setMemoryQuotaGb(presetGb)
                                },
                                label = { Text("${presetGb.toInt()} GB") },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { viewModel.trimOldestPersistentMemory(25) },
                            enabled = memoryState.entryCount > 0,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("تفريغ أقدم 25%", fontSize = 12.sp)
                        }
                        Button(
                            onClick = { showWipeConfirmDialog = true },
                            enabled = memoryState.entryCount > 0,
                            colors = ButtonDefaults.buttonColors(containerColor = MadarColors.DangerRed),
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Default.Delete, contentDescription = null)
                            Text(" مسح الكل يدوياً", fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        item {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                placeholder = { Text("ابحث في الذاكرة الدائمة...") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        if (filteredEntries.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text(
                        text = if (memoryState.entryCount == 0) {
                            "الذاكرة الدائمة فارغة حالياً. أي رسالة أو أمر صوتي ستحفظ تلقائياً هنا بأمان."
                        } else {
                            "لا توجد نتائج مطابقة للبحث في الذاكرة."
                        },
                        modifier = Modifier.padding(14.dp),
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )
                }
            }
        } else {
            items(filteredEntries, key = { it.id }) { entry ->
                MemoryVaultRecordCard(
                    entry = entry,
                    formattedTime = formatter.format(Date(entry.timestampMs)),
                    onDelete = { viewModel.deleteMemoryEntry(entry.id) },
                )
            }
        }
    }
}

@Composable
private fun MemoryVaultRecordCard(
    entry: PersistedConversationRecord,
    formattedTime: String,
    onDelete: () -> Unit,
) {
    val isUser = entry.role == "user"
    Card(
        colors = CardDefaults.cardColors(
            containerColor = if (isUser) Color(0xFFEFF6FF) else Color.White,
        ),
        border = BorderStroke(1.dp, if (isUser) Color(0xFFBFDBFE) else MadarColors.BorderLight),
        shape = RoundedCornerShape(12.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "${if (isUser) "أنت" else "المساعد"} · ${entry.source} (${entry.topicTag})",
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.sp,
                    color = MadarColors.PrimaryBlue,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = formattedTime,
                    fontSize = 10.sp,
                    color = MadarColors.TextMuted,
                )
                IconButton(onClick = onDelete) {
                    Icon(
                        Icons.Default.Delete,
                        contentDescription = "حذف السجل",
                        tint = MadarColors.DangerRed,
                    )
                }
            }
            Text(
                text = entry.content,
                fontSize = 12.sp,
                color = MadarColors.TextPrimary,
            )
        }
    }
}

private fun formatStorageBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val gb = bytes.toDouble() / MEMORY_BYTES_PER_GB.toDouble()
    if (gb >= 0.95) {
        return String.format(Locale.US, "%.2f GB", gb)
    }
    val mb = bytes.toDouble() / (1024.0 * 1024.0)
    if (mb >= 1.0) {
        return String.format(Locale.US, "%.1f MB", mb)
    }
    val kb = bytes.toDouble() / 1024.0
    return String.format(Locale.US, "%.1f KB", kb)
}
