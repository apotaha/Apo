package com.alameed.agentworkspace.control.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.alameed.agentworkspace.MadarApplication
import com.alameed.agentworkspace.core.AppResult
import java.lang.ref.WeakReference
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class VisibleUiElement(
    val packageName: String,
    val className: String,
    val viewId: String,
    val label: String,
    val isClickable: Boolean,
    val isEditable: Boolean,
)

/**
 * Singleton runtime bridge populated ONLY when Android binds MadarAccessibilityService.
 * Every action verifies KillSwitch is inactive and respects AccessibilityGuard + system restrictions.
 */
object AccessibilityRuntimeBridge {
    private var serviceRef: WeakReference<MadarAccessibilityService>? = null

    private val _isServiceBound = MutableStateFlow(false)
    val isServiceBound: StateFlow<Boolean> = _isServiceBound.asStateFlow()

    internal fun attach(service: MadarAccessibilityService) {
        serviceRef = WeakReference(service)
        _isServiceBound.value = true
    }

    internal fun detach(service: MadarAccessibilityService) {
        if (serviceRef?.get() === service) {
            serviceRef = null
            _isServiceBound.value = false
        }
    }

    fun readSafeVisibleElements(): AppResult<List<VisibleUiElement>> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("تم إيقاف التحكم الفوري (Kill Switch مفعّل).", "KILL_SWITCH_ACTIVE")
        }
        return AppResult.Success(svc.collectSafeVisibleElements())
    }

    fun performSafeTapByText(targetText: String): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض النقر لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        return svc.tapNodeMatchingText(targetText)
    }

    fun performSafeTypeText(textToType: String, targetHintOrId: String? = null): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفضت الكتابة لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        return svc.typeIntoSafeEditableNode(textToType, targetHintOrId)
    }

    fun performSafeScrollForward(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض التمرير لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        return svc.scrollActiveWindowForward()
    }

    fun performNavigateBack(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض الرجوع لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        val ok = svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        return if (ok) AppResult.Success("تم تنفيذ الرجوع للخلف بأمان.")
        else AppResult.Failure("تعذر تنفيذ إجراء الرجوع في النافذة الحالية.", "BACK_FAILED")
    }

    fun performNavigateHome(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض الانتقال للشاشة الرئيسية لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        val ok = svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        return if (ok) AppResult.Success("تم الانتقال إلى الشاشة الرئيسية للهاتف بأمان.")
        else AppResult.Failure("تعذر فتح الشاشة الرئيسية حالياً.", "HOME_FAILED")
    }

    fun performOpenRecents(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض عرض التطبيقات المفتوحة لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        val ok = svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS)
        return if (ok) AppResult.Success("تم فتح قائمة التطبيقات المفتوحة بنجاح.")
        else AppResult.Failure("تعذر فتح التطبيقات المفتوحة حالياً.", "RECENTS_FAILED")
    }

    fun performOpenNotifications(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض فتح شريط الإشعارات لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        val ok = svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS)
        return if (ok) AppResult.Success("تم فتح لوحة الإشعارات بنجاح.")
        else AppResult.Failure("تعذر فتح لوحة الإشعارات حالياً.", "NOTIFICATIONS_SHADE_FAILED")
    }

    fun performSafeScrollBackward(): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض التمرير لأعلى لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        return svc.scrollActiveWindowBackward()
    }

    fun performSafeTapAtPercent(xPercent: Float, yPercent: Float): AppResult<String> {
        val svc = serviceRef?.get()
            ?: return AppResult.Failure("خدمة إمكانية الوصول غير مفعّلة من إعدادات Android.", "ACCESSIBILITY_NOT_BOUND")
        if (svc.isKillSwitchActive()) {
            return AppResult.Failure("رُفض النقر الإحداثي لأن Kill Switch مفعّل.", "KILL_SWITCH_ACTIVE")
        }
        return svc.tapAtScreenPercent(xPercent, yPercent)
    }
}

class MadarAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        AccessibilityRuntimeBridge.attach(this)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Passive observation only; never executes actions autonomously on events.
    }

    override fun onInterrupt() {
        // Respect OS interruption cleanly.
    }

    override fun onDestroy() {
        AccessibilityRuntimeBridge.detach(this)
        super.onDestroy()
    }

    internal fun isKillSwitchActive(): Boolean {
        val app = application as? MadarApplication ?: return true
        return app.container.killSwitchController.isActive
    }

    internal fun collectSafeVisibleElements(): List<VisibleUiElement> {
        val root = rootInActiveWindow ?: return emptyList()
        val results = mutableListOf<VisibleUiElement>()
        traverseNodes(root) { node ->
            val snapshot = toSnapshot(node)
            val safeLabel = AccessibilityGuard.sanitizeNodeLabelForDisplay(snapshot)
            if (safeLabel != null && results.size < 40) {
                results.add(
                    VisibleUiElement(
                        packageName = snapshot.packageName,
                        className = snapshot.className,
                        viewId = snapshot.viewId,
                        label = safeLabel,
                        isClickable = snapshot.isClickable,
                        isEditable = snapshot.isEditable,
                    ),
                )
            }
        }
        return results
    }

    internal fun tapNodeMatchingText(query: String): AppResult<String> {
        val clean = query.trim()
        if (clean.isEmpty()) return AppResult.Failure("نص العنصر المستهدف فارغ.", "EMPTY_TARGET")
        val root = rootInActiveWindow
            ?: return AppResult.Failure("لا توجد نافذة نشطة قابلة للقراءة حالياً.", "NO_ACTIVE_WINDOW")

        var matched: AccessibilityNodeInfo? = null
        traverseNodes(root) { node ->
            if (matched != null) return@traverseNodes
            val snap = toSnapshot(node)
            if (AccessibilityGuard.isSensitiveNode(snap)) return@traverseNodes
            val combined = "${snap.text} ${snap.contentDescription} ${snap.viewId}"
            if (combined.contains(clean, ignoreCase = true)) {
                matched = findClickableAncestorOrSelf(node)
            }
        }

        val targetNode = matched
            ?: return AppResult.Failure("لم يتم العثور على عنصر آمن يطابق \"$clean\".", "NODE_NOT_FOUND")
        if (isKillSwitchActive()) {
            return AppResult.Failure("توقف التنفيذ بسبب تفعيل Kill Switch.", "KILL_SWITCH_ACTIVE")
        }

        val clicked = targetNode.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        return if (clicked) {
            AppResult.Success("تم النقر على العنصر \"$clean\" بنجاح.")
        } else {
            AppResult.Failure("رفضت الواجهة أو النظام النقر المباشر على العنصر.", "CLICK_REJECTED")
        }
    }

    internal fun typeIntoSafeEditableNode(text: String, hintOrId: String?): AppResult<String> {
        val root = rootInActiveWindow
            ?: return AppResult.Failure("لا توجد نافذة نشطة حالياً.", "NO_ACTIVE_WINDOW")

        var candidate: AccessibilityNodeInfo? = null
        traverseNodes(root) { node ->
            if (candidate != null) return@traverseNodes
            if (!node.isEditable) return@traverseNodes
            val snap = toSnapshot(node)
            if (AccessibilityGuard.isSensitiveNode(snap)) return@traverseNodes
            if (hintOrId.isNullOrBlank() ||
                snap.viewId.contains(hintOrId, true) ||
                snap.hintText.contains(hintOrId, true)
            ) {
                candidate = node
            }
        }

        val target = candidate
            ?: return AppResult.Failure(
                "لم يُعثر على حقل إدخال نصي غير حساس متاح للكتابة.",
                "NO_SAFE_EDITABLE_NODE",
            )
        if (isKillSwitchActive()) {
            return AppResult.Failure("توقف التنفيذ بسبب تفعيل Kill Switch.", "KILL_SWITCH_ACTIVE")
        }

        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        val ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        return if (ok) {
            AppResult.Success("تم إدخال النص في الحقل المصرح به.")
        } else {
            AppResult.Failure("تعذر كتابة النص في العنصر المحدد.", "SET_TEXT_FAILED")
        }
    }

    internal fun scrollActiveWindowForward(): AppResult<String> {
        val root = rootInActiveWindow
            ?: return AppResult.Failure("لا توجد نافذة نشطة حالياً.", "NO_ACTIVE_WINDOW")

        var scrollable: AccessibilityNodeInfo? = null
        traverseNodes(root) { node ->
            if (scrollable == null && node.isScrollable) {
                scrollable = node
            }
        }
        val scroller = scrollable
        if (scroller != null && scroller.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)) {
            return AppResult.Success("تم تمرير الواجهة للأمام بأمان.")
        }

        val metrics = resources.displayMetrics
        val path = Path().apply {
            moveTo(metrics.widthPixels * 0.5f, metrics.heightPixels * 0.7f)
            lineTo(metrics.widthPixels * 0.5f, metrics.heightPixels * 0.3f)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 280L))
            .build()
        val dispatched = dispatchGesture(gesture, null, null)
        return if (dispatched) {
            AppResult.Success("تم تمرير الشاشة عبر إيماءة رسمية.")
        } else {
            AppResult.Failure("تعذر تمرير الشاشة الحالية.", "SCROLL_FAILED")
        }
    }

    internal fun scrollActiveWindowBackward(): AppResult<String> {
        val root = rootInActiveWindow
            ?: return AppResult.Failure("لا توجد نافذة نشطة حالياً.", "NO_ACTIVE_WINDOW")

        var scrollable: AccessibilityNodeInfo? = null
        traverseNodes(root) { node ->
            if (scrollable == null && node.isScrollable) {
                scrollable = node
            }
        }
        val scroller = scrollable
        if (scroller != null && scroller.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)) {
            return AppResult.Success("تم تمرير الواجهة لأعلى بأمان.")
        }

        val metrics = resources.displayMetrics
        val path = Path().apply {
            moveTo(metrics.widthPixels * 0.5f, metrics.heightPixels * 0.3f)
            lineTo(metrics.widthPixels * 0.5f, metrics.heightPixels * 0.75f)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 280L))
            .build()
        val dispatched = dispatchGesture(gesture, null, null)
        return if (dispatched) {
            AppResult.Success("تم تمرير الشاشة لأعلى عبر إيماءة رسمية.")
        } else {
            AppResult.Failure("تعذر تمرير الشاشة لأعلى حالياً.", "SCROLL_BACK_FAILED")
        }
    }

    internal fun tapAtScreenPercent(xPercent: Float, yPercent: Float): AppResult<String> {
        if (isKillSwitchActive()) {
            return AppResult.Failure("توقف التنفيذ بسبب تفعيل Kill Switch.", "KILL_SWITCH_ACTIVE")
        }
        val clampedX = xPercent.coerceIn(2f, 98f)
        val clampedY = yPercent.coerceIn(2f, 98f)
        val metrics = resources.displayMetrics
        val pxX = metrics.widthPixels * (clampedX / 100f)
        val pxY = metrics.heightPixels * (clampedY / 100f)
        val path = Path().apply {
            moveTo(pxX, pxY)
            lineTo(pxX + 1f, pxY + 1f)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 80L))
            .build()
        val dispatched = dispatchGesture(gesture, null, null)
        return if (dispatched) {
            AppResult.Success("تم النقر الإحداثي عند (${clampedX.toInt()}%, ${clampedY.toInt()}%) بنجاح.")
        } else {
            AppResult.Failure("تعذر تنفيذ الإيماءة الإحداثية على الشاشة.", "TAP_XY_FAILED")
        }
    }

    private fun findClickableAncestorOrSelf(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var current: AccessibilityNodeInfo? = node
        var depth = 0
        while (current != null && depth < 6) {
            if (current.isClickable) return current
            current = current.parent
            depth += 1
        }
        return node
    }

    private fun traverseNodes(node: AccessibilityNodeInfo?, visitor: (AccessibilityNodeInfo) -> Unit) {
        if (node == null) return
        visitor(node)
        for (i in 0 until node.childCount) {
            traverseNodes(node.getChild(i), visitor)
        }
    }

    private fun toSnapshot(node: AccessibilityNodeInfo): AccessibilityNodeSnapshot {
        val hint = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            node.hintText?.toString().orEmpty()
        } else {
            ""
        }
        return AccessibilityNodeSnapshot(
            packageName = node.packageName?.toString().orEmpty(),
            className = node.className?.toString().orEmpty(),
            viewId = node.viewIdResourceName.orEmpty(),
            text = node.text?.toString().orEmpty(),
            contentDescription = node.contentDescription?.toString().orEmpty(),
            hintText = hint,
            isPassword = node.isPassword,
            inputType = node.inputType,
            isClickable = node.isClickable,
            isEditable = node.isEditable,
        )
    }
}
