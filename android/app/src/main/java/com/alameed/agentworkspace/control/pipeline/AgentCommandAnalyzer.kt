package com.alameed.agentworkspace.control.pipeline

import com.alameed.agentworkspace.approval.AgentOperationRequest
import java.util.UUID

data class CommandAnalysisResult(
    val request: AgentOperationRequest,
    val isAmbiguous: Boolean,
    val assistantReplyArabic: String,
    val analyzerSource: String,
)

/**
 * Pure JVM deterministic command analyzer for Arabic & English device control instructions.
 * Mirrors server-side intent parsing while enforcing local ambiguity halting.
 */
object AgentCommandAnalyzer {

    fun analyzeLocally(
        commandText: String,
        parametersOverride: Map<String, String> = emptyMap(),
    ): CommandAnalysisResult {
        val clean = commandText.trim()
        val lower = clean.lowercase()
        val opId = "op_${UUID.randomUUID().toString().take(8)}"

        if (clean.length < 2) {
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = "ambiguous_unclassified_action",
                    operationNameArabic = "أمر غير مكتمل",
                    target = "unknown",
                    reasonArabic = "لم يُكتب أمر واضح.",
                    expectedImpactArabic = "توقف لحين توضيح المستخدم.",
                ),
                isAmbiguous = true,
                assistantReplyArabic = "اكتب أو قل أمراً واضحاً ليتم فحصه قبل التنفيذ.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(فحص\\s*الأمان|أمان\\s*الجهاز|تدقيق\\s*الأمان|security\\s*audit)").containsMatchIn(lower)) {
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = "device_security_audit",
                    operationNameArabic = "فحص أمان الجهاز عبر الواجهات الرسمية",
                    target = "DeviceSecurityAuditor",
                    reasonArabic = "فحص قفل الشاشة والتشفير وخيارات المطور والتحديث الأمني والصلاحيات الحساسة.",
                    expectedImpactArabic = "قراءة الحالة فقط دون تعديل أي إعداد أو إرسال للخادم إلا بموافقتك.",
                    parameters = mapOf("scope" to "official_apis") + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "سيتم تشغيل فحص أمان الجهاز الرسمي الآن.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(فحص\\s*الصلاحيات|حالة\\s*الصلاحيات|inspect\\s*permissions)").containsMatchIn(lower)) {
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = "inspect_permissions",
                    operationNameArabic = "فحص حالة الصلاحيات الفعلي",
                    target = "RealPermissionInspector",
                    reasonArabic = "قراءة حالة الأذونات من نظام Android مباشرة.",
                    expectedImpactArabic = "قراءة فقط دون طلب تلقائي.",
                    parameters = mapOf("mode" to "read_only") + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "تم تصنيف الأمر كفحص فعلي لصلاحيات النظام.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("^(افتح\\s*تطبيق|شغّل\\s*تطبيق|شغل\\s*تطبيق|افتح|شغّل|شغل|open\\s+app)\\b").containsMatchIn(lower)) {
            val extracted = clean.replace(
                Regex("^(افتح\\s*تطبيق|شغّل\\s*تطبيق|شغل\\s*تطبيق|افتح|شغّل|شغل|open\\s+app)\\s*", RegexOption.IGNORE_CASE),
                "",
            ).trim().ifEmpty { "requested_app" }
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = "open_app",
                    operationNameArabic = "فتح تطبيق: $extracted",
                    target = extracted,
                    reasonArabic = "فتح التطبيق عبر واجهات Android الرسمية وPackage Visibility.",
                    expectedImpactArabic = "الانتقال إلى شاشة التطبيق المطلوب إن كان مثبتاً ومرئياً.",
                    parameters = mapOf("appQuery" to extracted) + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "جاري فحص إطلاق التطبيق \"$extracted\".",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(إشعارات|الاشعارات|اقرأ\\s*الإشعارات|notifications)").containsMatchIn(lower)) {
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = "read_notifications",
                    operationNameArabic = "مراجعة الإشعارات المصفاة محلياً",
                    target = "MadarNotificationListenerService",
                    reasonArabic = "عرض الإشعارات غير الحساسة من التطبيقات المصرح بها فقط.",
                    expectedImpactArabic = "يتطلب صلاحية Notification Listener وموافقة فردية.",
                    parameters = mapOf("privacyFilter" to "strict") + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "الأمر يتطلب التحقق من صلاحية الإشعارات وموافقتك الفردية.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(ملف|مجلد|saf)").containsMatchIn(lower)) {
            val isWrite = Regex("(اكتب|أنشئ|انشئ|احفظ|حفظ|write|save)").containsMatchIn(lower)
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = if (isWrite) "saf_write_file" else "saf_list_files",
                    operationNameArabic = if (isWrite) "كتابة ملف عبر SAF" else "عرض ملفات SAF المصرح بها",
                    target = parametersOverride["treeUri"] ?: "StorageAccessFramework",
                    reasonArabic = "العمل ضمن المجلد المفوّض فقط عبر Storage Access Framework.",
                    expectedImpactArabic = if (isWrite) {
                        "إنشاء أو تعديل ملف داخل المجلد المفوض بعد الموافقة الفردية."
                    } else {
                        "عرض قائمة الملفات داخل المجلد المفوض."
                    },
                    parameters = parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "تم توجيه العملية إلى مدير ملفات SAF.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(واتساب|ارسل\\s*رسالة|أرسل\\s*رسالة|نشر|دفع|شراء|حذف|مسح)").containsMatchIn(lower)) {
            val opType = when {
                Regex("(دفع|شراء)").containsMatchIn(lower) -> "billing_payment"
                Regex("(حذف|مسح)").containsMatchIn(lower) -> "delete_file"
                else -> "send_external_message"
            }
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = opType,
                    operationNameArabic = "عملية حساسة: ${clean.take(50)}",
                    target = clean.take(60),
                    reasonArabic = "إجراء حساس يمس طرفاً خارجياً أو ملفاً أو دفعاً.",
                    expectedImpactArabic = "يتطلب موافقة فردية صريحة مقيدة ببصمة هذه العملية.",
                    parameters = mapOf("rawCommand" to clean.take(120)) + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "عملية حساسة — بانتظار موافقتك الفردية الصريحة.",
                analyzerSource = "local_deterministic",
            )
        }

        if (Regex("(انقر|اضغط|اكتب|مرر|تصفح|اقرأ\\s*الشاشة|tap|scroll|type|read)").containsMatchIn(lower)) {
            val opType = when {
                Regex("(اكتب|type)").containsMatchIn(lower) -> "accessibility_type"
                Regex("(مرر|تصفح|scroll)").containsMatchIn(lower) -> "accessibility_scroll"
                Regex("(اقرأ|read)").containsMatchIn(lower) -> "accessibility_read"
                else -> "accessibility_tap"
            }
            return CommandAnalysisResult(
                request = AgentOperationRequest(
                    operationId = opId,
                    operationType = opType,
                    operationNameArabic = "تفاعل واجهة: ${clean.take(45)}",
                    target = clean.take(60),
                    reasonArabic = "تنفيذ خطوة عبر MadarAccessibilityService مع احترام قيود كلمات المرور.",
                    expectedImpactArabic = "تفاعل على النافذة الحالية بعد الموافقة الفردية.",
                    parameters = mapOf("query" to clean.take(120)) + parametersOverride,
                ),
                isAmbiguous = false,
                assistantReplyArabic = "تم توجيه خطوة التحكم إلى فحص Accessibility والموافقات.",
                analyzerSource = "local_deterministic",
            )
        }

        return CommandAnalysisResult(
            request = AgentOperationRequest(
                operationId = opId,
                operationType = "ambiguous_unclassified_action",
                operationNameArabic = "أمر غير واضح المخاطر: ${clean.take(45)}",
                target = "unknown",
                reasonArabic = "لم تتطابق الصيغة مع إجراء تحكم معروف ومأمون.",
                expectedImpactArabic = "تأثير غير معروف — يوقف المحرك التنفيذ احترازياً.",
                parameters = mapOf("rawCommand" to clean.take(120)) + parametersOverride,
            ),
            isAmbiguous = true,
            assistantReplyArabic = "الأمر غير مفهوم بدقة؛ يرجى التوضيح أو التأكيد الصريح.",
            analyzerSource = "local_deterministic",
        )
    }
}
