package com.alameed.agentworkspace.control.killswitch

import com.alameed.agentworkspace.core.MadarClock
import com.alameed.agentworkspace.core.SystemMadarClock
import com.alameed.agentworkspace.data.AuditDecisionEntry
import com.alameed.agentworkspace.data.AuditExecutionState
import com.alameed.agentworkspace.data.AuditLogStore
import com.alameed.agentworkspace.data.AuditUserDecision
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class KillSwitchState(
    val isActive: Boolean = false,
    val activatedAtMs: Long? = null,
    val reasonArabic: String = "",
    val cancelledPendingCount: Int = 0,
    val generation: Long = 0L,
)

/**
 * Global STOP / KILL SWITCH coordinator for Madar Smart Device Control.
 *
 * Honest scope boundary:
 * - Immediately stops Madar's incoming command acceptance, cancels queued/in-flight control Jobs,
 *   blocks Accessibility/Launcher/Voice/Floating dispatch, and records the stop event in the audit log.
 * - Never auto-resumes control without explicit user intervention.
 * - Does NOT claim to terminate third-party OS/system processes outside app permissions.
 */
class KillSwitchController(
    private val auditLogStore: AuditLogStore,
    private val clock: MadarClock = SystemMadarClock,
) {
    private val generationCounter = AtomicLong(0L)
    private val trackedJobs = CopyOnWriteArrayList<Job>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    private val _state = MutableStateFlow(KillSwitchState())
    val state: StateFlow<KillSwitchState> = _state.asStateFlow()

    val isActive: Boolean
        get() = _state.value.isActive

    val currentGeneration: Long
        get() = generationCounter.get()

    fun registerOnStopListener(listener: () -> Unit) {
        listeners.addIfAbsent(listener)
    }

    fun trackExecutionJob(job: Job) {
        if (isActive) {
            job.cancel()
            return
        }
        trackedJobs.add(job)
        job.invokeOnCompletion { trackedJobs.remove(job) }
    }

    suspend fun activate(reasonArabic: String = "أوقف المستخدم تنفيذ التحكم عبر STOP / KILL SWITCH"): KillSwitchState {
        val gen = generationCounter.incrementAndGet()
        val nowMs = clock.nowMs()

        var cancelledCount = 0
        val snapshot = trackedJobs.toList()
        trackedJobs.clear()
        for (job in snapshot) {
            if (job.isActive) {
                job.cancel()
                cancelledCount += 1
            }
        }

        val updated = KillSwitchState(
            isActive = true,
            activatedAtMs = nowMs,
            reasonArabic = reasonArabic,
            cancelledPendingCount = cancelledCount,
            generation = gen,
        )
        _state.value = updated

        for (listener in listeners) {
            runCatching { listener() }
        }

        auditLogStore.recordDecision(
            AuditDecisionEntry(
                operationId = "ks_$nowMs",
                operationType = "kill_switch",
                requestedAtMs = nowMs,
                decision = AuditUserDecision.KILL_SWITCH_TRIGGERED,
                decidedAtMs = nowMs,
                executionStatus = AuditExecutionState.STOPPED_BY_KILL_SWITCH,
                fingerprintPrefix = "killswitch",
                summaryArabic = "تفعيل STOP / KILL SWITCH: إيقاف استقبال الأوامر وإلغاء $cancelledCount عمليات معلقة ضمن صلاحيات التطبيق.",
            ),
        )
        return updated
    }

    suspend fun resetByUser(): KillSwitchState {
        val nowMs = clock.nowMs()
        val gen = generationCounter.incrementAndGet()
        val updated = KillSwitchState(
            isActive = false,
            activatedAtMs = null,
            reasonArabic = "",
            cancelledPendingCount = 0,
            generation = gen,
        )
        _state.value = updated
        auditLogStore.recordDecision(
            AuditDecisionEntry(
                operationId = "ks_reset_$nowMs",
                operationType = "kill_switch_reset",
                requestedAtMs = nowMs,
                decision = AuditUserDecision.APPROVED,
                decidedAtMs = nowMs,
                executionStatus = AuditExecutionState.READY_FOR_AUTHORIZED_DISPATCH,
                fingerprintPrefix = "userreset",
                summaryArabic = "أعاد المستخدم يدوياً تمكين استقبال أوامر التحكم بعد الإيقاف الفوري.",
            ),
        )
        return updated
    }
}
