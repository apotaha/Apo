package com.alameed.agentworkspace.security.audit

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.AppOpsManager
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.core.app.NotificationManagerCompat
import java.util.UUID

/**
 * Queries ONLY official Android OS APIs to collect real Device Security Audit probes.
 * Never attempts to mutate developer settings, read passwords, or bypass Package Visibility.
 */
class DeviceSecurityAuditor(private val context: Context) {

    fun runOfficialAudit(): DeviceSecurityAuditReport {
        val snapshot = captureOfficialProbeSnapshot()
        return DeviceSecurityEvaluator.evaluate(
            snapshot = snapshot,
            reportId = "sec_${UUID.randomUUID().toString().take(10)}",
            checkedAtMs = System.currentTimeMillis(),
        )
    }

    private fun captureOfficialProbeSnapshot(): RawSecurityProbeSnapshot {
        val kg = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        val isDeviceSecure = runCatching { kg?.isDeviceSecure }.getOrNull()

        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        @Suppress("DEPRECATION")
        val encryptionCode = runCatching { dpm?.storageEncryptionStatus }.getOrNull()

        val adbEnabled = runCatching {
            Settings.Global.getInt(context.contentResolver, Settings.Global.ADB_ENABLED)
        }.getOrNull()

        val devSettings = runCatching {
            Settings.Global.getInt(context.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED)
        }.getOrNull()

        val securityPatch = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            runCatching { Build.VERSION.SECURITY_PATCH }.getOrNull()
        } else {
            null
        }

        // Accessibility services currently enabled in OS
        var accLookupOk = false
        val accHolders = runCatching {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return@runCatching emptyList()
            accLookupOk = true
            am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                .mapNotNull { info ->
                    val si = info.resolveInfo?.serviceInfo ?: return@mapNotNull null
                    val label = info.resolveInfo.loadLabel(context.packageManager)?.toString() ?: si.packageName
                    SensitivePermissionHolder(
                        packageName = si.packageName,
                        appName = label,
                        permissionKindArabic = "Accessibility Service (مفعّلة)",
                        sourceApi = "AccessibilityManager.getEnabledAccessibilityServiceList",
                    )
                }
        }.getOrDefault(emptyList())

        // Notification listeners (Android allows querying enabled packages via NotificationManagerCompat)
        var notifLookupOk = false
        val notifHolders = runCatching {
            val enabledPkgs = NotificationManagerCompat.getEnabledListenerPackages(context)
            notifLookupOk = true
            enabledPkgs.map { pkg ->
                val label = resolveAppLabelOrPkg(pkg)
                SensitivePermissionHolder(
                    packageName = pkg,
                    appName = label,
                    permissionKindArabic = "Notification Listener (مفعّل)",
                    sourceApi = "NotificationManagerCompat.getEnabledListenerPackages",
                )
            }
        }.getOrDefault(emptyList())

        // Visible launcher packages that declare SYSTEM_ALERT_WINDOW or PACKAGE_USAGE_STATS
        val visibleLauncherPackages = queryVisibleLauncherPackages()
        val overlayHolders = mutableListOf<SensitivePermissionHolder>()
        val usageHolders = mutableListOf<SensitivePermissionHolder>()
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager

        for ((pkg, label) in visibleLauncherPackages) {
            val requestedPerms = readDeclaredPermissionsForVisiblePackage(pkg)
            if ("android.permission.SYSTEM_ALERT_WINDOW" in requestedPerms) {
                val opGranted = checkOtherPackageOp(appOps, AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, pkg)
                val suffix = when (opGranted) {
                    true -> "مفعّل (AppOps ALLOWED)"
                    false -> "مصرّح بالملف (غير ممنوح حالياً)"
                    null -> "مصرّح بالملف (الحالة الفعلية مقيدة بالنظام)"
                }
                overlayHolders.add(
                    SensitivePermissionHolder(
                        packageName = pkg,
                        appName = label,
                        permissionKindArabic = "Overlay — $suffix",
                        sourceApi = "PackageManager (Launcher Visibility)",
                    ),
                )
            }
            if ("android.permission.PACKAGE_USAGE_STATS" in requestedPerms) {
                val opGranted = checkOtherPackageOp(appOps, AppOpsManager.OPSTR_GET_USAGE_STATS, pkg)
                val suffix = when (opGranted) {
                    true -> "مفعّل (AppOps ALLOWED)"
                    false -> "مصرّح بالملف (غير ممنوح حالياً)"
                    null -> "مصرّح بالملف (يتعذر التحقق للحزم الأخرى)"
                }
                usageHolders.add(
                    SensitivePermissionHolder(
                        packageName = pkg,
                        appName = label,
                        permissionKindArabic = "Usage Access — $suffix",
                        sourceApi = "PackageManager (Launcher Visibility)",
                    ),
                )
            }
        }

        val deviceName = "${Build.MANUFACTURER.orEmpty()} ${Build.MODEL.orEmpty()}".trim().ifEmpty { "Android Device" }
        return RawSecurityProbeSnapshot(
            deviceName = deviceName,
            androidVersion = Build.VERSION.RELEASE ?: "unknown",
            apiLevel = Build.VERSION.SDK_INT,
            isDeviceSecure = isDeviceSecure,
            storageEncryptionCode = encryptionCode,
            adbEnabled = adbEnabled,
            developmentSettingsEnabled = devSettings,
            securityPatchLevel = securityPatch,
            accessibilityEnabledServices = accHolders,
            accessibilityLookupSucceeded = accLookupOk,
            notificationListenerApps = notifHolders,
            notificationLookupSucceeded = notifLookupOk,
            overlayHolders = overlayHolders,
            overlayLookupTruncatedByPackageVisibility = true,
            usageAccessHolders = usageHolders,
            usageLookupTruncatedByPackageVisibility = true,
        )
    }

    private fun resolveAppLabelOrPkg(pkg: String): String {
        return runCatching {
            val ai = context.packageManager.getApplicationInfo(pkg, 0)
            context.packageManager.getApplicationLabel(ai).toString()
        }.getOrDefault(pkg)
    }

    private fun queryVisibleLauncherPackages(): List<Pair<String, String>> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.queryIntentActivities(intent, 0)
        }
        return resolved
            .mapNotNull { info ->
                val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                val label = info.loadLabel(context.packageManager)?.toString() ?: pkg
                pkg to label
            }
            .distinctBy { it.first }
    }

    private fun readDeclaredPermissionsForVisiblePackage(pkg: String): Set<String> {
        return runCatching {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    pkg,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(pkg, PackageManager.GET_PERMISSIONS)
            }
            pkgInfo.requestedPermissions?.toSet().orEmpty()
        }.getOrDefault(emptySet())
    }

    private fun checkOtherPackageOp(appOps: AppOpsManager?, opStr: String, pkg: String): Boolean? {
        if (appOps == null) return null
        return runCatching {
            val ai = context.packageManager.getApplicationInfo(pkg, 0)
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(opStr, ai.uid, pkg)
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(opStr, ai.uid, pkg)
            }
            mode == AppOpsManager.MODE_ALLOWED
        }.getOrNull()
    }
}
