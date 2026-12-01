package com.alameed.agentworkspace.control.notifications

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.alameed.agentworkspace.MadarApplication
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditUserDecision
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class SafeCapturedNotification(
    val id: String,
    val packageName: String,
    val appLabel: String,
    val timestampMs: Long,
    val sanitizedTitle: String,
    val sanitizedPreview: String,
    val serverSummaryArabic: String? = null,
)

data class NotificationPrivacyState(
    val listenerEnabledByUser: Boolean = true,
    val allowedPackages: Set<String> = emptySet(),
    val safeFeed: List<SafeCapturedNotification> = emptyList(),
    val blockedSensitiveCount: Int = 0,
    val lastBlockedReasonArabic: String? = null,
)

/**
 * Coordinates NotificationListener privacy settings, allowed apps, and filtered notification feed.
 * Never persists sensitive notification content in the audit log or sends unverified notifications.
 */
class NotificationControlCenter(private val context: Context) {

    private val prefs by lazy {
        context.getSharedPreferences("madar_notif_privacy_prefs", Context.MODE_PRIVATE)
    }

    private val _state = MutableStateFlow(loadInitialState())
    val state: StateFlow<NotificationPrivacyState> = _state.asStateFlow()

    private fun loadInitialState(): NotificationPrivacyState {
        val enabled = prefs.getBoolean("notif_reading_enabled", false)
        val allowed = prefs.getStringSet("allowed_packages", emptySet())?.toSet().orEmpty()
        return NotificationPrivacyState(
            listenerEnabledByUser = enabled,
            allowedPackages = allowed,
        )
    }

    fun setNotificationReadingEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("notif_reading_enabled", enabled).apply()
        _state.value = _state.value.copy(
            listenerEnabledByUser = enabled,
            safeFeed = if (!enabled) emptyList() else _state.value.safeFeed,
        )
    }

    fun toggleAllowedPackage(packageName: String) {
        val clean = packageName.trim()
        if (clean.isEmpty()) return
        val current = _state.value.allowedPackages.toMutableSet()
        if (clean in current) current.remove(clean) else current.add(clean)
        prefs.edit().putStringSet("allowed_packages", current).apply()
        _state.value = _state.value.copy(allowedPackages = current)
    }

    fun clearSafeFeed() {
        _state.value = _state.value.copy(safeFeed = emptyList())
    }

    internal fun onFilteredDecision(
        candidate: RawNotificationCandidate,
        decision: FilteredNotificationDecision,
    ) {
        if (decision.safeToDisplayLocally) {
            val item = SafeCapturedNotification(
                id = "${candidate.packageName}_${candidate.timestampMs}",
                packageName = candidate.packageName,
                appLabel = candidate.appLabel,
                timestampMs = candidate.timestampMs,
                sanitizedTitle = decision.sanitizedTitle,
                sanitizedPreview = decision.sanitizedPreview,
            )
            _state.value = _state.value.copy(
                safeFeed = (listOf(item) + _state.value.safeFeed).take(25),
            )
        } else if (
            decision.verdict == NotificationPrivacyVerdict.BLOCKED_OTP_OR_VERIFICATION ||
            decision.verdict == NotificationPrivacyVerdict.BLOCKED_BANKING_OR_PAYMENT ||
            decision.verdict == NotificationPrivacyVerdict.BLOCKED_AUTH_OR_PASSWORD ||
            decision.verdict == NotificationPrivacyVerdict.BLOCKED_PRIVATE_OR_UNCERTAIN
        ) {
            _state.value = _state.value.copy(
                blockedSensitiveCount = _state.value.blockedSensitiveCount + 1,
                lastBlockedReasonArabic = "${candidate.appLabel}: ${decision.reasonArabic}",
            )
        }
    }

    internal fun attachServerSummary(notificationId: String, summaryArabic: String) {
        _state.value = _state.value.copy(
            safeFeed = _state.value.safeFeed.map {
                if (it.id == notificationId) it.copy(serverSummaryArabic = summaryArabic) else it
            },
        )
    }
}

class MadarNotificationListenerService : NotificationListenerService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val statusBarNotif = sbn ?: return
        val pkg = statusBarNotif.packageName ?: return
        if (pkg == packageName) return

        val app = application as? MadarApplication ?: return
        val center = app.container.notificationControlCenter
        val currentState = center.state.value

        val notif = statusBarNotif.notification ?: return
        val extras = notif.extras
        val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val body = extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
            ?: extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()

        val appLabel = runCatching {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString()
        }.getOrDefault(pkg)

        val candidate = RawNotificationCandidate(
            packageName = pkg,
            appLabel = appLabel,
            title = title,
            body = body,
            timestampMs = statusBarNotif.postTime,
            isPrivateVisibility = notif.visibility == Notification.VISIBILITY_PRIVATE ||
                notif.visibility == Notification.VISIBILITY_SECRET,
            isOngoingSystemService = (notif.flags and Notification.FLAG_ONGOING_EVENT) != 0,
        )

        val decision = NotificationPrivacyFilter.evaluate(
            candidate = candidate,
            listenerEnabled = currentState.listenerEnabledByUser,
            allowedPackages = currentState.allowedPackages,
            enforceAllowlist = true,
        )

        center.onFilteredDecision(candidate, decision)

        if (!decision.safeToDisplayLocally) {
            if (decision.verdict == NotificationPrivacyVerdict.BLOCKED_OTP_OR_VERIFICATION ||
                decision.verdict == NotificationPrivacyVerdict.BLOCKED_BANKING_OR_PAYMENT ||
                decision.verdict == NotificationPrivacyVerdict.BLOCKED_AUTH_OR_PASSWORD
            ) {
                scope.launch {
                    app.container.auditLogStore.recordDecision(
                        AuditDecisionEntry(
                            operationId = "notif_${statusBarNotif.postTime}",
                            operationType = "notification_privacy_filter",
                            requestedAtMs = statusBarNotif.postTime,
                            decision = AuditUserDecision.NOTIFICATION_FILTERED,
                            decidedAtMs = System.currentTimeMillis(),
                            executionStatus = AuditExecutionState.BLOCKED_BY_ENGINE,
                            fingerprintPrefix = "privacy",
                            summaryArabic = "حُجب إشعار حساس من ($appLabel) محلياً دون إرساله أو حفظ نصه.",
                        ),
                    )
                }
            }
            return
        }

        // Only safe, verified, allowlisted notifications may be summarized on server
        if (decision.safeToSendToServer) {
            val notifId = "${candidate.packageName}_${candidate.timestampMs}"
            scope.launch {
                app.container.auditLogStore.recordDecision(
                    AuditDecisionEntry(
                        operationId = "notif_read_${statusBarNotif.postTime}",
                        operationType = "read_notifications",
                        requestedAtMs = statusBarNotif.postTime,
                        decision = AuditUserDecision.NOTIFICATION_FILTERED,
                        decidedAtMs = System.currentTimeMillis(),
                        executionStatus = AuditExecutionState.EXECUTED_SUCCESS,
                        fingerprintPrefix = "safenotif",
                        summaryArabic = "استعراض إشعار مصفى آمن من $appLabel.",
                    ),
                )
            }
        }
    }
}
