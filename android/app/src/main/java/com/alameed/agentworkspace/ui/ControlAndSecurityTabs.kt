package com.alameed.agentworkspace.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alameed.agentworkspace.control.notifications.NotificationPrivacyState
import com.alameed.agentworkspace.control.overlay.FloatingOverlayState
import com.alameed.agentworkspace.control.pipeline.CommandDispatcherUiState
import com.alameed.agentworkspace.control.voice.VoiceCommandUiState
import com.alameed.agentworkspace.control.voice.VoiceMicStatus
import com.alameed.agentworkspace.permissions.PermissionInspectionResult
import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionStatus
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditReport
import com.alameed.agentworkspace.security.audit.SecurityCheckStatus
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun PermissionManagementTab(
    permissions: List<PermissionInspectionResult>,
    onConfirmEnablePermission: (PermissionInspectionResult) -> Unit,
    onPickSafFolder: () -> Unit,
) {
    var pendingSettingsConfirm by remember { mutableStateOf<PermissionInspectionResult?>(null) }

    pendingSettingsConfirm?.let { targetItem ->
        AlertDialog(
            onDismissRequest = { pendingSettingsConfirm = null },
            title = { Text("تأكيد فتح إعدادات النظام / الإذن") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(targetItem.titleArabic, fontWeight = FontWeight.Bold)
                    Text(targetItem.target.whyMadarNeedsArabic)
                    Text(
                        text = "طريقة التفعيل: ${targetItem.target.howToEnableArabic}",
                        fontSize = 13.sp,
                        color = MadarColors.TextMuted,
                    )
                }
            },
            confirmButton = {
                Button(onClick = {
                    val chosen = targetItem
                    pendingSettingsConfirm = null
                    onConfirmEnablePermission(chosen)
                }) {
                    Text("موافق — المتابعة الآن")
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { pendingSettingsConfirm = null }) {
                    Text("إلغاء")
                }
            },
        )
    }

    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Surface(
                color = Color(0xFFEFF6FF),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, Color(0xFFBFDBFE)),
            ) {
                Text(
                    text = "قراءة فعلية مباشرة عبر Android APIs. لا يطلب التطبيق أي صلاحية تلقائياً عند التشغيل، ولا يفتح إعدادات النظام إلا بعد تأكيدك الصريح هنا، ويُعيد الفحص تلقائياً عند عودتك.",
                    modifier = Modifier.padding(12.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color(0xFF1E3A8A),
                )
            }
        }

        items(permissions, key = { it.target.name }) { item ->
            val (badgeColor, badgeText) = when (item.status) {
                RealPermissionStatus.GRANTED -> Color(0xFF10B981) to "GRANTED · ممنوحة"
                RealPermissionStatus.DENIED -> Color(0xFFDC2626) to "DENIED · مرفوضة"
                RealPermissionStatus.NOT_REQUESTED -> Color(0xFF64748B) to "NOT_REQUESTED · لم تُطلب"
                RealPermissionStatus.MANUAL_REQUIRED -> Color(0xFFD97706) to "MANUAL_REQUIRED · يدوي"
                RealPermissionStatus.UNSUPPORTED -> Color(0xFF475569) to "UNSUPPORTED · غير مدعومة"
            }

            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, MadarColors.BorderLight),
                shape = RoundedCornerShape(14.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = item.titleArabic,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.weight(1f),
                        )
                        Surface(
                            color = badgeColor.copy(alpha = 0.12f),
                            shape = RoundedCornerShape(8.dp),
                        ) {
                            Text(
                                text = badgeText,
                                color = badgeColor,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }

                    Text(
                        text = "${item.androidConstant} (API ${item.sdkIntChecked})",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MadarColors.TextMuted,
                    )
                    Text(text = "الوظيفة: ${item.target.descriptionArabic}", fontSize = 13.sp)
                    Text(text = "احتياج مدار: ${item.target.whyMadarNeedsArabic}", fontSize = 13.sp, color = MadarColors.TextMuted)
                    Text(text = "التفعيل: ${item.target.howToEnableArabic}", fontSize = 12.sp, color = MadarColors.PrimaryBlue)
                    Text(text = "الحالة الحالية: ${item.reasonArabic}", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)

                    if (item.status != RealPermissionStatus.GRANTED && item.status != RealPermissionStatus.UNSUPPORTED) {
                        OutlinedButton(
                            onClick = {
                                if (item.target == PermissionTarget.STORAGE_ACCESS_FRAMEWORK) {
                                    onPickSafFolder()
                                } else {
                                    pendingSettingsConfirm = item
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                when {
                                    item.target == PermissionTarget.STORAGE_ACCESS_FRAMEWORK -> "اختيار مجلد رسمي عبر SAF"
                                    item.target.isManualSystemSetting -> "فتح إعدادات Android للتفعيل اليدوي"
                                    else -> "طلب الإذن الرسمي من النظام"
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SmartControlTab(
    state: MadarMainUiState,
    dispatcherState: CommandDispatcherUiState,
    voiceState: VoiceCommandUiState,
    overlayState: FloatingOverlayState,
    notificationState: NotificationPrivacyState,
    accessibilityBound: Boolean,
    viewModel: MainViewModel,
    onPickSafFolder: () -> Unit,
) {
    var safNoteName by remember { mutableStateOf("madar_note.txt") }
    var safNoteContent by remember { mutableStateOf("ملاحظة آمنة داخل نطاق SAF") }

    LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 1. Command Dispatcher + Arabic Voice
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
                    Text("بوابة أوامر التحكم والأوامر الصوتية العربية", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = "كل أمر يمر بـ: تحليل -> فحص الصلاحيات -> فحص Kill Switch -> MadarPermissionApprovalEngine -> موافقة فردية عند الحاجة.",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )

                    OutlinedTextField(
                        value = state.commandInput,
                        onValueChange = viewModel::updateCommandInput,
                        label = { Text("أمر تحكم بالعربية أو الإنجليزية") },
                        placeholder = { Text("مثال: فحص الأمان، افتح تطبيق الكاميرا، اقرأ الإشعارات") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Button(
                            onClick = { viewModel.submitControlCommand() },
                            enabled = state.commandInput.isNotBlank(),
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("تمرير عبر المحرك")
                        }
                        OutlinedButton(
                            onClick = {
                                if (voiceState.status == VoiceMicStatus.LISTENING) {
                                    viewModel.stopVoiceListeningManually()
                                } else {
                                    viewModel.startVoiceListeningManually()
                                }
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(
                                if (voiceState.status == VoiceMicStatus.LISTENING) Icons.Default.MicOff else Icons.Default.Mic,
                                contentDescription = null,
                            )
                            Text(
                                text = if (voiceState.status == VoiceMicStatus.LISTENING) "إيقاف المايك" else "أمر صوتي عربي",
                                fontSize = 12.sp,
                            )
                        }
                    }

                    Surface(
                        color = if (voiceState.status == VoiceMicStatus.LISTENING) Color(0xFFDBEAFE) else Color(0xFFF8FAFC),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, MadarColors.BorderLight),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth().padding(10.dp)) {
                            Text("حالة الميكروفون: ${voiceState.status.labelArabic}", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            if (voiceState.partialTranscript.isNotBlank()) {
                                Text("استماع جاري: ${voiceState.partialTranscript}", fontSize = 12.sp)
                            }
                            if (voiceState.lastTranscript.isNotBlank()) {
                                Text("آخر نص صوتي: ${voiceState.lastTranscript}", fontSize = 12.sp)
                            }
                            voiceState.errorArabic?.let {
                                Text(it, fontSize = 12.sp, color = MadarColors.DangerRed)
                            }
                        }
                    }

                    dispatcherState.lastStatusArabic?.let { msg ->
                        Surface(
                            color = if (dispatcherState.isError) Color(0xFFFEF2F2) else Color(0xFFECFDF5),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MadarColors.BorderLight),
                        ) {
                            Column(modifier = Modifier.fillMaxWidth().padding(10.dp)) {
                                Text(msg, fontSize = 13.sp)
                                dispatcherState.lastSyncNoteArabic?.let { syncNote ->
                                    Text(syncNote, fontSize = 11.sp, color = MadarColors.TextMuted)
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2. Floating Assistant & Accessibility Service Control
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
                        Icon(Icons.Default.PictureInPictureAlt, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("المساعد العائم وخدمة Accessibility", style = MaterialTheme.typography.titleMedium)
                    }
                    Text(
                        text = "Accessibility Service: ${if (accessibilityBound) "مرتبطة ونشطة ✅" else "غير مفعّلة في النظام 🔒"} | المساعد العائم: ${if (overlayState.isServiceRunning) "يعمل" else "متوقف"}",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                if (overlayState.isServiceRunning) {
                                    viewModel.stopFloatingAssistantOverlay()
                                } else {
                                    viewModel.startFloatingAssistantOverlay()
                                }
                            },
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(if (overlayState.isServiceRunning) "إيقاف المساعد العائم" else "تشغيل المساعد العائم")
                        }
                        if (overlayState.isServiceRunning) {
                            OutlinedButton(
                                onClick = viewModel::toggleFloatingAssistantVisibility,
                                modifier = Modifier.weight(1f),
                            ) {
                                Text(if (overlayState.isPanelVisible) "إخفاء الفقاعة" else "إظهار الفقاعة")
                            }
                        }
                    }

                    OutlinedButton(
                        onClick = viewModel::inspectSafeAccessibilityElements,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("فحص عناصر الواجهة الآمنة (تستبعد كلمات المرور وOTP)")
                    }

                    if (state.accessibilityElements.isNotEmpty()) {
                        state.accessibilityElements.take(6).forEach { el ->
                            Text(
                                text = "• [${el.packageName}] ${el.label}",
                                fontSize = 11.sp,
                                color = MadarColors.TextPrimary,
                            )
                        }
                    }
                }
            }
        }

        // 3. SAF File Manager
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
                        Icon(Icons.Default.FolderOpen, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("مدير الملفات الآمن (Storage Access Framework)", style = MaterialTheme.typography.titleMedium)
                    }
                    Button(onClick = onPickSafFolder, modifier = Modifier.fillMaxWidth()) {
                        Text("اختيار مجلد مصرح به عبر SAF")
                    }

                    state.safRoots.forEach { root ->
                        Surface(
                            color = Color(0xFFF8FAFC),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, MadarColors.BorderLight),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(root.displayName, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                    Text(if (root.canWrite) "صلاحية قراءة وكتابة" else "قراءة فقط", fontSize = 11.sp, color = MadarColors.TextMuted)
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    OutlinedButton(onClick = { viewModel.loadSafTreeDocuments(root.uriString) }) {
                                        Text("عرض", fontSize = 11.sp)
                                    }
                                    OutlinedButton(onClick = { viewModel.revokeSafRoot(root.uriString) }) {
                                        Text("إلغاء", fontSize = 11.sp, color = MadarColors.DangerRed)
                                    }
                                }
                            }
                        }
                    }

                    if (state.selectedSafRootUri != null) {
                        OutlinedTextField(
                            value = safNoteName,
                            onValueChange = { safNoteName = it },
                            label = { Text("اسم ملف للكتابة داخل المجلد المفوّض") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = safNoteContent,
                            onValueChange = { safNoteContent = it },
                            label = { Text("محتوى الملف") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = { viewModel.createSampleSafNote(safNoteName, safNoteContent) },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("حفظ الملف عبر الموافقة الفردية وSAF")
                        }
                    }

                    state.safDocuments.take(8).forEach { doc ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("${if (doc.isDirectory) "📁" else "📄"} ${doc.name}", fontSize = 12.sp, modifier = Modifier.weight(1f))
                            if (!doc.isDirectory) {
                                OutlinedButton(onClick = { viewModel.readSafDocumentViaPipeline(doc) }) {
                                    Text("قراءة", fontSize = 11.sp)
                                }
                            }
                        }
                    }

                    state.safPreviewText?.let { preview ->
                        Surface(color = Color(0xFFF1F5F9), shape = RoundedCornerShape(8.dp)) {
                            Text(preview.take(400), modifier = Modifier.padding(10.dp), fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        // 4. Notification Privacy Manager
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
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = MadarColors.PrimaryBlue)
                            Text("قراءة الإشعارات المصفاة", style = MaterialTheme.typography.titleMedium)
                        }
                        Switch(
                            checked = notificationState.listenerEnabledByUser,
                            onCheckedChange = viewModel::setNotificationReadingEnabled,
                        )
                    }
                    Text(
                        text = "يتم تصفية OTP والرسائل البنكية وكلمات المرور محلياً ومنع إرسالها للخادم. المحجوبة محلياً: ${notificationState.blockedSensitiveCount}",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )
                    notificationState.lastBlockedReasonArabic?.let {
                        Text(it, fontSize = 11.sp, color = MadarColors.Amber)
                    }

                    if (state.launchableApps.isNotEmpty()) {
                        Text("تطبيقات مسموح بقراءة إشعاراتها (${notificationState.allowedPackages.size} مختارة):", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        state.launchableApps.take(5).forEach { app ->
                            val selected = app.packageName in notificationState.allowedPackages
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(app.label, fontSize = 12.sp, modifier = Modifier.weight(1f))
                                OutlinedButton(onClick = { viewModel.toggleNotificationPackageAllowed(app.packageName) }) {
                                    Text(if (selected) "مسموح ✓" else "تفعيل السماح", fontSize = 11.sp)
                                }
                            }
                        }
                    }

                    notificationState.safeFeed.take(5).forEach { notif ->
                        Surface(color = Color(0xFFF8FAFC), shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, MadarColors.BorderLight)) {
                            Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text("${notif.appLabel}: ${notif.sanitizedTitle}", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                Text(notif.sanitizedPreview, fontSize = 12.sp)
                                notif.serverSummaryArabic?.let {
                                    Text("ملخص الخادم: $it", fontSize = 11.sp, color = MadarColors.PrimaryBlue)
                                }
                                OutlinedButton(onClick = { viewModel.summarizeSafeNotificationOnServer(notif) }) {
                                    Text("تلخيص هذا الإشعار الآمن عبر الخادم", fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }

        // 5. Safe App Launcher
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
                        Icon(Icons.Default.OpenInNew, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("مشغّل التطبيقات الآمن (${state.launchableApps.size})", style = MaterialTheme.typography.titleMedium)
                    }
                    Text(
                        text = "يعرض فقط التطبيقات المرئية ضمن قيود Android Package Visibility ويُطلقها عبر خط أنابيب الموافقات.",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )
                    state.launchableApps.take(8).forEach { app ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(app.label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                Text(app.packageName, fontSize = 10.sp, fontFamily = FontFamily.Monospace, color = MadarColors.TextMuted)
                            }
                            OutlinedButton(onClick = { viewModel.launchVisibleAppSafely(app) }) {
                                Text("فتح", fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun DeviceSecurityAuditTab(
    state: MadarMainUiState,
    viewModel: MainViewModel,
) {
    val report: DeviceSecurityAuditReport? = state.securityAuditReport
    val formatter = remember { SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault()) }

    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.Shield, contentDescription = null, tint = MadarColors.PrimaryBlue)
                        Text("Device Security Audit — فحص أمان الجهاز", style = MaterialTheme.typography.titleMedium)
                    }
                    Text(
                        text = "يعتمد حصراً على واجهات Android الرسمية دون تخمين أو كشف كلمات مرور أو ادعاء اكتشاف كل تطبيقات الجهاز.",
                        fontSize = 12.sp,
                        color = MadarColors.TextMuted,
                    )
                    Button(
                        onClick = viewModel::runDeviceSecurityAudit,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("تشغيل فحص أمان الجهاز الآن")
                    }
                }
            }
        }

        if (report != null) {
            item {
                val badgeColor = when (report.overallStatus) {
                    SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS -> Color(0xFF10B981)
                    SecurityCheckStatus.NEEDS_REVIEW -> MadarColors.Amber
                    SecurityCheckStatus.POTENTIAL_RISK -> MadarColors.DangerRed
                    SecurityCheckStatus.UNVERIFIABLE -> Color(0xFF64748B)
                }
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, badgeColor.copy(alpha = 0.4f)),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text("التصنيف العام: ${report.overallStatus.labelArabic}", color = badgeColor, fontWeight = FontWeight.Bold)
                        Text("الجهاز: ${report.deviceName} · Android ${report.androidVersion} (API ${report.apiLevel})", fontSize = 12.sp)
                        Text("مستوى التصحيح الأمني: ${report.securityPatchLevel}", fontSize = 12.sp)
                        Text("وقت الفحص: ${formatter.format(Date(report.checkedAtMs))}", fontSize = 11.sp, color = MadarColors.TextMuted)

                        Button(
                            onClick = viewModel::requestSendSecurityReportToServer,
                            enabled = !state.isSyncingSecurityReport,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("إرسال التقرير للخادم عبر HTTPS (بموافقتك الفردية)")
                        }

                        state.serverSecurityReportResponse?.let { srv ->
                            Surface(color = Color(0xFFECFDF5), shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, Color(0xFFA7F3D0))) {
                                Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("تقرير الخادم (${srv.reportId}):", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = Color(0xFF065F46))
                                    Text(srv.serverSummaryArabic, fontSize = 12.sp)
                                    srv.serverRecommendations.forEach { r ->
                                        Text("• $r", fontSize = 11.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            items(report.checks, key = { it.checkId }) { chk ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.White),
                    border = BorderStroke(1.dp, MadarColors.BorderLight),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("${chk.titleArabic} — ${chk.status.labelArabic}", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        Text(chk.summaryArabic, fontSize = 12.sp)
                        Text("المصدر: ${chk.dataSource}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = MadarColors.TextMuted)
                        Text("مستوى الثقة: ${chk.confidenceLevel.labelArabic}", fontSize = 11.sp, color = MadarColors.PrimaryBlue)
                        Text("التوصية: ${chk.recommendationArabic}", fontSize = 12.sp)
                    }
                }
            }

            if (report.sensitiveHolders.isNotEmpty()) {
                item {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        border = BorderStroke(1.dp, MadarColors.BorderLight),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Default.Security, contentDescription = null, tint = MadarColors.Amber)
                                Text("التطبيقات والخدمات ذات الصلاحيات الحساسة (${report.sensitiveHolders.size})", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }
                            report.sensitiveHolders.take(15).forEach { h ->
                                Text("• ${h.appName} (${h.packageName}): ${h.permissionKindArabic} [${h.sourceApi}]", fontSize = 11.sp)
                            }
                        }
                    }
                }
            }

            if (report.unverifiableScopeArabic.isNotEmpty()) {
                item {
                    Surface(
                        color = Color(0xFFFFFBEB),
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, Color(0xFFFDE68A)),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("ما لم يتمكن التطبيق من فحصه (حدود الصلاحيات):", fontWeight = FontWeight.Bold, fontSize = 12.sp, color = Color(0xFF92400E))
                            report.unverifiableScopeArabic.forEach { u ->
                                Text("• $u", fontSize = 11.sp, color = Color(0xFF92400E))
                            }
                        }
                    }
                }
            }
        }
    }
}
