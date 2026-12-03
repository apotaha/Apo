package com.alameed.agentworkspace.permissions

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.AppOpsManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Queries real Android OS APIs without requesting permissions automatically.
 */
interface SystemPermissionBridge {
    val sdkInt: Int
    fun isPermissionDeclaredInManifest(permission: String): Boolean
    fun isRuntimePermissionGranted(permission: String): Boolean
    fun wasRuntimePermissionPreviouslyRequested(permission: String): Boolean
    fun markRuntimePermissionRequested(permission: String) {}
    fun isNotificationListenerEnabled(): Boolean
    fun isNotificationListenerServiceRegistered(): Boolean
    fun isAccessibilityServiceEnabled(): Boolean
    fun isAccessibilityServiceRegistered(): Boolean
    fun canDrawOverlays(): Boolean
    fun isUsageAccessGranted(): Boolean
    fun hasPersistedSafTreeUri(): Boolean
    fun isIgnoringBatteryOptimizations(): Boolean = false
}

class AndroidSystemPermissionBridge(
    private val context: Context,
) : SystemPermissionBridge {

    private val promptHistoryPrefs by lazy {
        context.getSharedPreferences("madar_perm_prompt_history", Context.MODE_PRIVATE)
    }

    override val sdkInt: Int
        get() = Build.VERSION.SDK_INT

    override fun isPermissionDeclaredInManifest(permission: String): Boolean {
        return runCatching {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.GET_PERMISSIONS,
                )
            }
            pkgInfo.requestedPermissions?.any { it == permission } == true
        }.getOrDefault(false)
    }

    override fun isRuntimePermissionGranted(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    override fun wasRuntimePermissionPreviouslyRequested(permission: String): Boolean {
        return promptHistoryPrefs.getBoolean("asked_$permission", false)
    }

    override fun markRuntimePermissionRequested(permission: String) {
        promptHistoryPrefs.edit().putBoolean("asked_$permission", true).apply()
    }

    override fun isNotificationListenerEnabled(): Boolean {
        return NotificationManagerCompat
            .getEnabledListenerPackages(context)
            .contains(context.packageName)
    }

    private fun getDeclaredServicePermissions(): List<String> {
        return runCatching {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(PackageManager.GET_SERVICES.toLong()),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.GET_SERVICES,
                )
            }
            pkgInfo.services?.mapNotNull { it.permission }.orEmpty()
        }.getOrDefault(emptyList())
    }

    override fun isNotificationListenerServiceRegistered(): Boolean {
        return isPermissionDeclaredInManifest("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE") ||
            getDeclaredServicePermissions().any {
                it == "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
            }
    }

    override fun isAccessibilityServiceEnabled(): Boolean {
        val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
            ?: return false
        val enabledList = am.getEnabledAccessibilityServiceList(
            AccessibilityServiceInfo.FEEDBACK_ALL_MASK,
        )
        return enabledList.any {
            it.resolveInfo?.serviceInfo?.packageName == context.packageName
        }
    }

    override fun isAccessibilityServiceRegistered(): Boolean {
        return getDeclaredServicePermissions().any {
            it == "android.permission.BIND_ACCESSIBILITY_SERVICE"
        }
    }

    override fun canDrawOverlays(): Boolean {
        return Settings.canDrawOverlays(context)
    }

    override fun isUsageAccessGranted(): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
            ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    override fun hasPersistedSafTreeUri(): Boolean {
        return context.contentResolver.persistedUriPermissions.any { it.isReadPermission }
    }

    override fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }
}
