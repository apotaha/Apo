package com.alameed.agentworkspace

import com.alameed.agentworkspace.security.audit.DeviceSecurityEvaluator
import com.alameed.agentworkspace.security.audit.RawSecurityProbeSnapshot
import com.alameed.agentworkspace.security.audit.SecurityCheckStatus
import com.alameed.agentworkspace.security.audit.SensitivePermissionHolder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceSecurityEvaluatorTest {

    @Test
    fun `reports sound lock screen without revealing lock type and captures real patch date`() {
        val report = DeviceSecurityEvaluator.evaluate(
            snapshot = RawSecurityProbeSnapshot(
                deviceName = "Pixel 9",
                androidVersion = "15",
                apiLevel = 35,
                isDeviceSecure = true,
                storageEncryptionCode = 5, // ENCRYPTION_STATUS_ACTIVE_PER_USER
                adbEnabled = 0,
                developmentSettingsEnabled = 0,
                securityPatchLevel = "2026-11-05",
                accessibilityEnabledServices = emptyList(),
                accessibilityLookupSucceeded = true,
                notificationListenerApps = emptyList(),
                notificationLookupSucceeded = true,
                overlayHolders = emptyList(),
                overlayLookupTruncatedByPackageVisibility = true,
                usageAccessHolders = emptyList(),
                usageLookupTruncatedByPackageVisibility = true,
            ),
            reportId = "sec-test-1",
            checkedAtMs = 1_710_000_000_000L,
        )

        val lock = report.checks.first { it.checkId == "lock_screen" }
        assertEquals(SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS, lock.status)
        assertFalse(lock.summaryArabic.contains("1234"))
        assertFalse(lock.summaryArabic.contains("pattern", ignoreCase = true))

        val enc = report.checks.first { it.checkId == "device_encryption" }
        assertEquals(SecurityCheckStatus.SOUND_PER_AVAILABLE_CHECKS, enc.status)

        val patch = report.checks.first { it.checkId == "security_patch" }
        assertTrue(patch.summaryArabic.contains("2026-11-05"))
        assertTrue(report.unverifiableScopeArabic.any { it.contains("Package Visibility") })
    }

    @Test
    fun `flags insecure lock screen and enabled ADB as risk or review`() {
        val report = DeviceSecurityEvaluator.evaluate(
            snapshot = RawSecurityProbeSnapshot(
                deviceName = "Test Phone",
                androidVersion = "14",
                apiLevel = 34,
                isDeviceSecure = false,
                storageEncryptionCode = 1, // INACTIVE
                adbEnabled = 1,
                developmentSettingsEnabled = 1,
                securityPatchLevel = null,
                accessibilityEnabledServices = listOf(
                    SensitivePermissionHolder("com.other.helper", "Helper", "Accessibility", "AccessibilityManager"),
                ),
                accessibilityLookupSucceeded = true,
                notificationListenerApps = listOf(
                    SensitivePermissionHolder("com.other.notif", "Notif", "Notification Listener", "NotificationManagerCompat"),
                ),
                notificationLookupSucceeded = true,
                overlayHolders = emptyList(),
                overlayLookupTruncatedByPackageVisibility = true,
                usageAccessHolders = emptyList(),
                usageLookupTruncatedByPackageVisibility = true,
            ),
            reportId = "sec-test-2",
            checkedAtMs = 1_710_000_000_000L,
        )

        assertEquals(SecurityCheckStatus.POTENTIAL_RISK, report.overallStatus)
        assertEquals(SecurityCheckStatus.POTENTIAL_RISK, report.checks.first { it.checkId == "lock_screen" }.status)
        assertEquals(SecurityCheckStatus.NEEDS_REVIEW, report.checks.first { it.checkId == "developer_adb" }.status)
        assertEquals(SecurityCheckStatus.UNVERIFIABLE, report.checks.first { it.checkId == "security_patch" }.status)
        assertEquals(2, report.sensitiveHolders.size)
    }

    @Test
    fun `marks all unreadable probes honestly as unverifiable without guessing`() {
        val report = DeviceSecurityEvaluator.evaluate(
            snapshot = RawSecurityProbeSnapshot(
                deviceName = "Restricted Device",
                androidVersion = "15",
                apiLevel = 35,
                isDeviceSecure = null,
                storageEncryptionCode = null,
                adbEnabled = null,
                developmentSettingsEnabled = null,
                securityPatchLevel = null,
                accessibilityEnabledServices = emptyList(),
                accessibilityLookupSucceeded = false,
                notificationListenerApps = emptyList(),
                notificationLookupSucceeded = false,
                overlayHolders = emptyList(),
                overlayLookupTruncatedByPackageVisibility = true,
                usageAccessHolders = emptyList(),
                usageLookupTruncatedByPackageVisibility = true,
            ),
            reportId = "sec-test-3",
            checkedAtMs = 1_710_000_000_000L,
        )

        assertEquals(SecurityCheckStatus.UNVERIFIABLE, report.overallStatus)
        assertTrue(report.checks.all { it.status == SecurityCheckStatus.UNVERIFIABLE })
        assertTrue(report.unverifiableScopeArabic.size >= 5)
    }
}
