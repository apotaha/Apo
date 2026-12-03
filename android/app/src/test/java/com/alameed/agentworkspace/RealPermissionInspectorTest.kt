package com.alameed.agentworkspace

import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.RealPermissionStatus
import com.alameed.agentworkspace.permissions.SystemPermissionBridge
import org.junit.Assert.assertEquals
import org.junit.Test

class RealPermissionInspectorTest {

    private class ConfigurableBridge(
        override val sdkInt: Int = 35,
        val declaredPerms: Set<String> = emptySet(),
        val grantedRuntimePerms: Set<String> = emptySet(),
        val askedRuntimePerms: Set<String> = emptySet(),
        val overlayGranted: Boolean = false,
        val safGranted: Boolean = false,
        val accessibilityRegistered: Boolean = false,
        val accessibilityEnabled: Boolean = false,
    ) : SystemPermissionBridge {
        override fun isPermissionDeclaredInManifest(permission: String) = permission in declaredPerms
        override fun isRuntimePermissionGranted(permission: String) = permission in grantedRuntimePerms
        override fun wasRuntimePermissionPreviouslyRequested(permission: String) = permission in askedRuntimePerms
        override fun isNotificationListenerEnabled() = false
        override fun isNotificationListenerServiceRegistered() = false
        override fun isAccessibilityServiceEnabled() = accessibilityEnabled
        override fun isAccessibilityServiceRegistered() = accessibilityRegistered
        override fun canDrawOverlays() = overlayGranted
        override fun isUsageAccessGranted() = false
        override fun hasPersistedSafTreeUri() = safGranted
    }

    @Test
    fun `distinguishes all five official permission states accurately`() {
        val mic = PermissionTarget.RUNTIME_MICROPHONE.androidConstant
        val cam = PermissionTarget.RUNTIME_CAMERA.androidConstant
        val notif = PermissionTarget.RUNTIME_POST_NOTIFICATIONS.androidConstant
        val overlay = PermissionTarget.OVERLAY_PERMISSION.androidConstant

        val inspector = RealPermissionInspector(
            ConfigurableBridge(
                sdkInt = 34,
                declaredPerms = setOf(mic, cam, notif, overlay),
                grantedRuntimePerms = setOf(mic),
                askedRuntimePerms = setOf(mic, cam),
                overlayGranted = false,
                safGranted = true,
                accessibilityRegistered = false,
            ),
        )

        assertEquals(RealPermissionStatus.GRANTED, inspector.inspect(PermissionTarget.RUNTIME_MICROPHONE).status)
        assertEquals(RealPermissionStatus.DENIED, inspector.inspect(PermissionTarget.RUNTIME_CAMERA).status)
        assertEquals(RealPermissionStatus.NOT_REQUESTED, inspector.inspect(PermissionTarget.RUNTIME_POST_NOTIFICATIONS).status)
        assertEquals(RealPermissionStatus.MANUAL_REQUIRED, inspector.inspect(PermissionTarget.OVERLAY_PERMISSION).status)
        assertEquals(RealPermissionStatus.GRANTED, inspector.inspect(PermissionTarget.STORAGE_ACCESS_FRAMEWORK).status)
        assertEquals(RealPermissionStatus.UNSUPPORTED, inspector.inspect(PermissionTarget.ACCESSIBILITY_SERVICE).status)
    }

    @Test
    fun `reports UNSUPPORTED when Android SDK level is below permission minimum`() {
        val notif = PermissionTarget.RUNTIME_POST_NOTIFICATIONS.androidConstant
        val oldApiInspector = RealPermissionInspector(
            ConfigurableBridge(sdkInt = 31, declaredPerms = setOf(notif)),
        )
        assertEquals(
            RealPermissionStatus.UNSUPPORTED,
            oldApiInspector.inspect(PermissionTarget.RUNTIME_POST_NOTIFICATIONS).status,
        )
    }

    @Test
    fun `inspects battery optimization exemption truthfully`() {
        val batteryPerm = PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION.androidConstant
        val grantedInspector = RealPermissionInspector(
            object : SystemPermissionBridge by ConfigurableBridge(
                sdkInt = 35,
                declaredPerms = setOf(batteryPerm),
            ) {
                override fun isIgnoringBatteryOptimizations() = true
            },
        )
        assertEquals(
            RealPermissionStatus.GRANTED,
            grantedInspector.inspect(PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION).status,
        )
    }
}
