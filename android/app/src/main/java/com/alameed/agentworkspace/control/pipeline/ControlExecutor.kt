package com.alameed.agentworkspace.control.pipeline

import com.alameed.agentworkspace.approval.AgentOperationRequest
import com.alameed.agentworkspace.control.accessibility.AccessibilityRuntimeBridge
import com.alameed.agentworkspace.control.launcher.SafeAppLauncher
import com.alameed.agentworkspace.control.notifications.NotificationControlCenter
import com.alameed.agentworkspace.control.saf.SafFileManager
import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.security.audit.DeviceSecurityAuditor

interface ControlActionExecutor {
    suspend fun executeAuthorized(request: AgentOperationRequest): AppResult<String>
}

class AndroidControlActionExecutor(
    private val permissionInspector: RealPermissionInspector,
    private val safeAppLauncher: SafeAppLauncher,
    private val safFileManager: SafFileManager,
    private val notificationControlCenter: NotificationControlCenter,
    private val deviceSecurityAuditor: DeviceSecurityAuditor,
    private val onSecurityAuditCaptured: ((com.alameed.agentworkspace.security.audit.DeviceSecurityAuditReport) -> Unit)? = null,
) : ControlActionExecutor {

    override suspend fun executeAuthorized(request: AgentOperationRequest): AppResult<String> {
        return when (request.operationType.trim().lowercase()) {
            "inspect_permissions" -> {
                val results = permissionInspector.inspectAll()
                val grantedCount = results.count {
                    it.status == com.alameed.agentworkspace.permissions.RealPermissionStatus.GRANTED
                }
                AppResult.Success("تم فحص ${results.size} صلاحيات فعلية ($grantedCount ممنوحة حالياً).")
            }

            "device_security_audit" -> {
                val report = deviceSecurityAuditor.runOfficialAudit()
                onSecurityAuditCaptured?.invoke(report)
                AppResult.Success(
                    "اكتمل فحص أمان الجهاز (${report.overallStatus.labelArabic}) عبر واجهات Android الرسمية.",
                )
            }

            "open_app" -> {
                val query = request.parameters["appQuery"] ?: request.target
                when (val launched = safeAppLauncher.launchApp(query)) {
                    is AppResult.Success -> AppResult.Success("تم فتح تطبيق ${launched.data.label} بنجاح.")
                    is AppResult.Failure -> launched
                }
            }

            "saf_list_files" -> {
                val treeUri = request.parameters["treeUri"]
                    ?: safFileManager.listGrantedRoots().firstOrNull()?.uriString
                    ?: return AppResult.Failure("لا يوجد مجلد مفوّض عبر SAF حالياً.", "NO_SAF_TREE")
                when (val listRes = safFileManager.listDocumentsInTree(treeUri)) {
                    is AppResult.Success -> AppResult.Success("تم عرض ${listRes.data.size} عنصر داخل نطاق SAF المصرح به.")
                    is AppResult.Failure -> listRes
                }
            }

            "saf_read_file" -> {
                val docUri = request.parameters["documentUri"]
                    ?: return AppResult.Failure("معرّف ملف SAF غير محدد.", "NO_SAF_DOC")
                when (val readRes = safFileManager.readTextDocument(docUri)) {
                    is AppResult.Success -> AppResult.Success("تمت قراءة الملف ضمن نطاق SAF (${readRes.data.length} حرف).")
                    is AppResult.Failure -> readRes
                }
            }

            "saf_write_file" -> {
                val treeUri = request.parameters["treeUri"]
                    ?: safFileManager.listGrantedRoots().firstOrNull { it.canWrite }?.uriString
                    ?: return AppResult.Failure("لا يوجد مجلد بكتابة مفوّضة في SAF.", "NO_WRITABLE_SAF")
                val fileName = request.parameters["fileName"] ?: "madar_note.txt"
                val content = request.parameters["content"] ?: "ملاحظة مسجلة من مدار"
                when (val writeRes = safFileManager.writeTextFileInTree(treeUri, fileName, content)) {
                    is AppResult.Success -> AppResult.Success("تم حفظ الملف ${writeRes.data.name} داخل مجلد SAF.")
                    is AppResult.Failure -> writeRes
                }
            }

            "accessibility_read" -> {
                when (val elements = AccessibilityRuntimeBridge.readSafeVisibleElements()) {
                    is AppResult.Success -> AppResult.Success(
                        "تمت قراءة ${elements.data.size} عنصر واجهة آمن (تم استثناء أي حقول كلمات مرور/OTP).",
                    )
                    is AppResult.Failure -> elements
                }
            }

            "accessibility_tap" -> {
                val query = request.parameters["query"] ?: request.target
                AccessibilityRuntimeBridge.performSafeTapByText(query)
            }

            "accessibility_type" -> {
                val text = request.parameters["textToType"] ?: request.parameters["query"] ?: ""
                val targetHint = request.parameters["targetHint"]
                AccessibilityRuntimeBridge.performSafeTypeText(text, targetHint)
            }

            "accessibility_scroll" -> {
                AccessibilityRuntimeBridge.performSafeScrollForward()
            }

            "accessibility_scroll_back" -> {
                AccessibilityRuntimeBridge.performSafeScrollBackward()
            }

            "accessibility_back" -> {
                AccessibilityRuntimeBridge.performNavigateBack()
            }

            "accessibility_home" -> {
                AccessibilityRuntimeBridge.performNavigateHome()
            }

            "accessibility_recents" -> {
                AccessibilityRuntimeBridge.performOpenRecents()
            }

            "accessibility_notifications" -> {
                AccessibilityRuntimeBridge.performOpenNotifications()
            }

            "accessibility_tap_xy" -> {
                val x = request.parameters["xPercent"]?.toFloatOrNull() ?: 50f
                val y = request.parameters["yPercent"]?.toFloatOrNull() ?: 50f
                AccessibilityRuntimeBridge.performSafeTapAtPercent(x, y)
            }

            "read_notifications" -> {
                val st = notificationControlCenter.state.value
                if (!st.listenerEnabledByUser) {
                    AppResult.Failure("قراءة الإشعارات معطّلة من إعدادات الخصوصية داخل التطبيق.", "NOTIF_DISABLED_IN_APP")
                } else {
                    AppResult.Success(
                        "الإشعارات المصفاة الجاهزة للعرض: ${st.safeFeed.size} (تم حجب ${st.blockedSensitiveCount} إشعار حساس محلياً).",
                    )
                }
            }

            "security_audit_sync_server" -> {
                AppResult.Success("تم التصريح بموافقة المستخدم لإرسال تقرير أمان الجهاز إلى الخادم.")
            }

            else -> AppResult.Failure(
                "لا يوجد منفّذ مباشر مسجل للعملية (${request.operationType}) — تم توثيق القرار بأمان دون تنفيذ.",
                "NO_DIRECT_EXECUTOR",
            )
        }
    }
}
