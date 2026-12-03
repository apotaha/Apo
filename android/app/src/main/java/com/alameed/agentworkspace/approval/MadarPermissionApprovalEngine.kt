package com.alameed.agentworkspace.approval

import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.core.SystemMadarClock
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.AuditUserDecision
import com.alameed.agentworkspace.data.PersistedApprovalTicketRecord
import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.RealPermissionStatus

/**
 * Madar Permission & Approval Engine
 *
 * Pure domain/engine module independent of Compose UI:
 * - Classifies every request into 5 deterministic categories.
 * - Binds individual approvals to unique operationId + canonical SHA-256 fingerprint + short expiry.
 * - Rejects approval reuse across restarts, duplicates, expired requests, or modified targets/parameters.
 * - Halts and defers to the user whenever an operation or its risk is unknown/ambiguous.
 */
class MadarPermissionApprovalEngine(
    private val permissionInspector: RealPermissionInspector,
    private val auditLogStore: AuditLogStore,
    private val clock: MadarClock = SystemMadarClock,
    private val ticketTtlMs: Long = DEFAULT_APPROVAL_TTL_MS,
) {

    suspend fun evaluate(request: AgentOperationRequest): ApprovalEvaluation {
        val nowMs = clock.nowMs()
        val fingerprint = OperationFingerprint.computeSha256(request)
        val fpPrefix = fingerprint.take(12)
        val normalizedType = request.operationType.trim().lowercase()

        // 1. Check explicitly unsupported actions (e.g., hidden bypass / root / silent WhatsApp auto-reply)
        if (normalizedType in UNSUPPORTED_OPERATIONS) {
            val reason = "العملية غير مدعومة وممنوعة وفق سياسات Android وقواعد مدار الآمنة."
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = request.operationId,
                    operationType = normalizedType,
                    requestedAtMs = nowMs,
                    decision = AuditUserDecision.BLOCKED_UNSUPPORTED,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "${request.operationNameArabic}: $reason",
                ),
            )
            return ApprovalEvaluation.OperationUnsupported(
                operationId = request.operationId,
                reasonArabic = reason,
            )
        }

        // 2. Check missing or ungranted required Android permissions
        val requiredPerms = inferRequiredPermissions(normalizedType, request.requiredPermissions)
        if (requiredPerms.isNotEmpty()) {
            val inspected = requiredPerms.map { permissionInspector.inspect(it) }
            val unsupportedPerms = inspected.filter { it.status == RealPermissionStatus.UNSUPPORTED }
            if (unsupportedPerms.isNotEmpty()) {
                val reason = "العملية تتطلب صلاحيات غير مدعومة أو غير مُصرّح بها حالياً: " +
                    unsupportedPerms.joinToString("، ") { it.titleArabic }
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = request.operationId,
                        operationType = normalizedType,
                        requestedAtMs = nowMs,
                        decision = AuditUserDecision.BLOCKED_UNSUPPORTED,
                        decidedAtMs = nowMs,
                        executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                        fingerprintPrefix = fpPrefix,
                        summaryArabic = reason,
                    ),
                )
                return ApprovalEvaluation.OperationUnsupported(
                    operationId = request.operationId,
                    reasonArabic = reason,
                )
            }

            val missing = inspected.filter { it.status != RealPermissionStatus.GRANTED }
            if (missing.isNotEmpty()) {
                auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = request.operationId,
                        operationType = normalizedType,
                        requestedAtMs = nowMs,
                        decision = AuditUserDecision.BLOCKED_MISSING_PERMISSION,
                        decidedAtMs = nowMs,
                        executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                        fingerprintPrefix = fpPrefix,
                        summaryArabic = "بانتظار صلاحية النظام: ${missing.joinToString("، ") { it.titleArabic }}",
                    ),
                )
                return ApprovalEvaluation.SystemPermissionNeeded(
                    operationId = request.operationId,
                    classification = OperationClassification.REQUIRES_SYSTEM_PERMISSION,
                    missingPermissions = missing,
                    messageArabic = "تحتاج العملية إلى تفعيل الصلاحيات التالية من النظام أولاً.",
                )
            }
        }

        // 3. Normal low-risk read/inspect/launch operations
        if (normalizedType in NORMAL_OPERATIONS && request.target.isNotBlank()) {
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = request.operationId,
                    operationType = normalizedType,
                    requestedAtMs = nowMs,
                    decision = AuditUserDecision.AUTO_ALLOWED_NORMAL,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.READY_FOR_AUTHORIZED_DISPATCH,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "عملية عادية مصنفة آمنة: ${request.operationNameArabic}",
                ),
            )
            return ApprovalEvaluation.NormalOperationPermitted(
                operationId = request.operationId,
                classification = OperationClassification.NORMAL_NO_EXTRA_APPROVAL,
                messageArabic = "عملية عادية مصنفة لا تتطلب موافقة فردية إضافية.",
            )
        }

        // 4. Sensitive operations requiring strict individual single-use approval
        if (normalizedType in SENSITIVE_OPERATIONS && request.target.isNotBlank()) {
            val risk = when (normalizedType) {
                "billing_payment", "delete_file", "uninstall_or_disable_app" -> OperationRiskLevel.CRITICAL
                else -> OperationRiskLevel.HIGH
            }
            val ticket = ApprovalTicket(
                operationId = request.operationId,
                fingerprintSha256 = fingerprint,
                operationType = normalizedType,
                operationNameArabic = request.operationNameArabic,
                target = request.target,
                reasonArabic = request.reasonArabic,
                expectedImpactArabic = request.expectedImpactArabic,
                riskLevel = risk,
                classification = OperationClassification.SENSITIVE_INDIVIDUAL_APPROVAL,
                requestedAtMs = nowMs,
                expiresAtMs = nowMs + ticketTtlMs,
            )
            auditLogStore.registerPendingTicket(
                PersistedApprovalTicketRecord(
                    operationId = ticket.operationId,
                    fingerprintSha256 = ticket.fingerprintSha256,
                    operationType = ticket.operationType,
                    expiresAtMs = ticket.expiresAtMs,
                    consumed = false,
                ),
            )
            return ApprovalEvaluation.IndividualApprovalRequired(ticket)
        }

        // 5. Unknown or undetermined risk -> MUST halt and ask the user
        val unknownTicket = ApprovalTicket(
            operationId = request.operationId,
            fingerprintSha256 = fingerprint,
            operationType = normalizedType.ifBlank { "unknown" },
            operationNameArabic = request.operationNameArabic.ifBlank { "عملية غير محددة" },
            target = request.target.ifBlank { "غير محدد" },
            reasonArabic = request.reasonArabic.ifBlank { "لم يحدد الوكيل سبباً واضحاً." },
            expectedImpactArabic = request.expectedImpactArabic.ifBlank { "تأثير غير معروف — أوقف المحرك التنفيذ احترازياً." },
            riskLevel = OperationRiskLevel.UNKNOWN,
            classification = OperationClassification.UNKNOWN_OR_UNDETERMINED_RISK,
            requestedAtMs = nowMs,
            expiresAtMs = nowMs + ticketTtlMs,
        )
        auditLogStore.registerPendingTicket(
            PersistedApprovalTicketRecord(
                operationId = unknownTicket.operationId,
                fingerprintSha256 = unknownTicket.fingerprintSha256,
                operationType = unknownTicket.operationType,
                expiresAtMs = unknownTicket.expiresAtMs,
                consumed = false,
            ),
        )
        auditLogStore.recordDecision(
            AuditDecisionEntry(
                operationId = request.operationId,
                operationType = unknownTicket.operationType,
                requestedAtMs = nowMs,
                decision = AuditUserDecision.BLOCKED_UNKNOWN_RISK,
                decidedAtMs = nowMs,
                executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                fingerprintPrefix = fpPrefix,
                summaryArabic = "عملية غير مفهومة أو غير محددة الخطورة — أُوقفت بانتظار قرار المستخدم.",
            ),
        )
        return ApprovalEvaluation.UnknownRiskHalted(
            ticket = unknownTicket,
            reasonArabic = "لم يتمكن المحرك من تحديد طبيعة العملية أو خطورتها بأمان؛ تم إيقاف التنفيذ وإرجاع القرار إليك.",
        )
    }

    /**
     * Resolves an approval ticket ONLY for the exact single-use operation + matching canonical fingerprint.
     */
    suspend fun submitUserDecision(
        ticket: ApprovalTicket,
        verificationRequest: AgentOperationRequest,
        approved: Boolean,
    ): ApprovalDecisionResult {
        val nowMs = clock.nowMs()
        val fpPrefix = ticket.fingerprintSha256.take(12)
        val stored = auditLogStore.getTicket(ticket.operationId)

        if (stored == null) {
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = ticket.operationId,
                    operationType = ticket.operationType,
                    requestedAtMs = ticket.requestedAtMs,
                    decision = AuditUserDecision.BLOCKED_REPLAY_OR_MISMATCH,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "رُفضت الموافقة: طلب الموافقة غير مسجل.",
                ),
            )
            return ApprovalDecisionResult.BlockedInvalidOrReplay(
                operationId = ticket.operationId,
                reasonCode = "TICKET_NOT_FOUND",
                messageArabic = "طلب الموافقة غير موجود أو انتهى أثره.",
            )
        }

        if (stored.consumed) {
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = ticket.operationId,
                    operationType = ticket.operationType,
                    requestedAtMs = ticket.requestedAtMs,
                    decision = AuditUserDecision.BLOCKED_REPLAY_OR_MISMATCH,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "مُنع إعادة استخدام موافقة مستهلكة لعملية سابقة.",
                ),
            )
            return ApprovalDecisionResult.BlockedInvalidOrReplay(
                operationId = ticket.operationId,
                reasonCode = "ALREADY_CONSUMED",
                messageArabic = "لا يمكن إعادة استخدام موافقة قديمة لتنفيذ العملية مرة أخرى.",
            )
        }

        val recomputedFingerprint = OperationFingerprint.computeSha256(verificationRequest)
        if (verificationRequest.operationId != stored.operationId ||
            recomputedFingerprint != stored.fingerprintSha256 ||
            ticket.fingerprintSha256 != stored.fingerprintSha256
        ) {
            auditLogStore.markTicketConsumed(ticket.operationId)
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = ticket.operationId,
                    operationType = ticket.operationType,
                    requestedAtMs = ticket.requestedAtMs,
                    decision = AuditUserDecision.BLOCKED_REPLAY_OR_MISMATCH,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "رُفضت الموافقة لعدم تطابق بصمة بيانات العملية (نوع/هدف/معاملات).",
                ),
            )
            return ApprovalDecisionResult.BlockedInvalidOrReplay(
                operationId = ticket.operationId,
                reasonCode = "FINGERPRINT_MISMATCH",
                messageArabic = "بيانات العملية تغيرت ولا تطابق بصمة الموافقة المطلوبة.",
            )
        }

        if (nowMs > stored.expiresAtMs) {
            auditLogStore.markTicketConsumed(ticket.operationId)
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = ticket.operationId,
                    operationType = ticket.operationType,
                    requestedAtMs = ticket.requestedAtMs,
                    decision = AuditUserDecision.EXPIRED,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "انتهت صلاحية طلب الموافقة قبل اعتماد المستخدم.",
                ),
            )
            return ApprovalDecisionResult.BlockedInvalidOrReplay(
                operationId = ticket.operationId,
                reasonCode = "APPROVAL_EXPIRED",
                messageArabic = "انتهت المهلة الزمنية لطلب الموافقة ولا يمكن التنفيذ.",
            )
        }

        val consumedNow = auditLogStore.markTicketConsumed(ticket.operationId)
        if (!consumedNow) {
            return ApprovalDecisionResult.BlockedInvalidOrReplay(
                operationId = ticket.operationId,
                reasonCode = "ALREADY_CONSUMED",
                messageArabic = "تم استهلاك هذه الموافقة مسبقاً.",
            )
        }

        if (!approved) {
            auditLogStore.recordDecision(
                AuditDecisionEntry(
                    operationId = ticket.operationId,
                    operationType = ticket.operationType,
                    requestedAtMs = ticket.requestedAtMs,
                    decision = AuditUserDecision.REJECTED,
                    decidedAtMs = nowMs,
                    executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                    fingerprintPrefix = fpPrefix,
                    summaryArabic = "رفض المستخدم تنفيذ العملية: ${ticket.operationNameArabic}",
                ),
            )
            return ApprovalDecisionResult.RejectedByUser(
                operationId = ticket.operationId,
                messageArabic = "تم رفض العملية وإيقافها بناءً على قرارك.",
            )
        }

        auditLogStore.recordDecision(
            AuditDecisionEntry(
                operationId = ticket.operationId,
                operationType = ticket.operationType,
                requestedAtMs = ticket.requestedAtMs,
                decision = AuditUserDecision.APPROVED,
                decidedAtMs = nowMs,
                executionStatus = AuditExecutionState.READY_FOR_AUTHORIZED_DISPATCH,
                fingerprintPrefix = fpPrefix,
                summaryArabic = "موافقة فردية أحادية مسجلة لـ: ${ticket.operationNameArabic}.",
            ),
        )
        return ApprovalDecisionResult.ApprovedForOperation(
            operationId = ticket.operationId,
            fingerprintSha256 = ticket.fingerprintSha256,
            messageArabic = "تم تسجيل موافقتك الفردية للعملية المحددة فقط.",
        )
    }

    private fun inferRequiredPermissions(
        operationType: String,
        explicit: List<PermissionTarget>,
    ): List<PermissionTarget> {
        if (explicit.isNotEmpty()) return explicit
        return when (operationType) {
            "accessibility_tap",
            "accessibility_tap_xy",
            "accessibility_type",
            "accessibility_scroll",
            "accessibility_scroll_back",
            "accessibility_read",
            "accessibility_back",
            "accessibility_home",
            "accessibility_recents",
            "accessibility_notifications",
            -> listOf(PermissionTarget.ACCESSIBILITY_SERVICE)
            "floating_assistant_show" -> listOf(PermissionTarget.OVERLAY_PERMISSION)
            "read_notifications" -> listOf(PermissionTarget.NOTIFICATION_LISTENER)
            "saf_list_files", "saf_read_file", "saf_write_file", "delete_file" ->
                listOf(PermissionTarget.STORAGE_ACCESS_FRAMEWORK)
            "voice_listen" -> listOf(PermissionTarget.RUNTIME_MICROPHONE)
            else -> emptyList()
        }
    }

    companion object {
        const val DEFAULT_APPROVAL_TTL_MS = 120_000L

        private val NORMAL_OPERATIONS = setOf(
            "read_network_status",
            "inspect_permissions",
            "sync_workspace_health",
            "open_in_app_section",
            "device_security_audit",
            "saf_list_files",
            "open_app",
        )

        private val SENSITIVE_OPERATIONS = setOf(
            "send_external_message",
            "billing_payment",
            "delete_file",
            "saf_read_file",
            "saf_write_file",
            "install_or_download_apk",
            "uninstall_or_disable_app",
            "publish_deploy",
            "accessibility_tap",
            "accessibility_tap_xy",
            "accessibility_type",
            "accessibility_scroll",
            "accessibility_scroll_back",
            "accessibility_read",
            "accessibility_back",
            "accessibility_home",
            "accessibility_recents",
            "accessibility_notifications",
            "floating_assistant_show",
            "read_notifications",
            "voice_listen",
            "security_audit_sync_server",
        )

        private val UNSUPPORTED_OPERATIONS = setOf(
            "bypass_tls",
            "silent_whatsapp_auto_reply",
            "root_shell_exec",
            "extract_other_app_private_data",
            "bypass_flag_secure",
        )
    }
}
