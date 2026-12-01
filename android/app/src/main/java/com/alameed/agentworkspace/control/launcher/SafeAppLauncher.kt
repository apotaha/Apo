package com.alameed.agentworkspace.control.launcher

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import com.alameed.agentworkspace.core.AppResult

data class LaunchableAppInfo(
    val packageName: String,
    val label: String,
)

/**
 * Official Android Launcher integration respecting Android 11+ Package Visibility (<queries>).
 * Never uses hidden APIs or broad QUERY_ALL_PACKAGES.
 */
class SafeAppLauncher(private val context: Context) {

    fun listLaunchableApps(): List<LaunchableAppInfo> {
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0L))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(intent, 0)
        }

        return resolved
            .mapNotNull { info ->
                val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                if (pkg == context.packageName) return@mapNotNull null
                val label = info.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { pkg }
                LaunchableAppInfo(packageName = pkg, label = label)
            }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase() }
    }

    fun launchApp(targetQueryOrPackage: String): AppResult<LaunchableAppInfo> {
        val clean = targetQueryOrPackage.trim()
        if (clean.isEmpty()) {
            return AppResult.Failure("اسم التطبيق أو الحزمة غير محدد.", "EMPTY_APP_TARGET")
        }

        val apps = listLaunchableApps()
        val matched = apps.firstOrNull { it.packageName.equals(clean, ignoreCase = true) }
            ?: apps.firstOrNull { it.label.equals(clean, ignoreCase = true) }
            ?: apps.firstOrNull {
                it.label.contains(clean, ignoreCase = true) ||
                    it.packageName.contains(clean, ignoreCase = true)
            }
            ?: return AppResult.Failure(
                "التطبيق \"$clean\" غير ظاهر ضمن التطبيقات القابلة للتشغيل في قيود Package Visibility الحالية.",
                "APP_NOT_VISIBLE_OR_MISSING",
            )

        val launchIntent = context.packageManager.getLaunchIntentForPackage(matched.packageName)
            ?: return AppResult.Failure(
                "لا يوفّر النظام واجهة تشغيل رئيسية للتطبيق (${matched.label}).",
                "NO_LAUNCH_INTENT",
            )

        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching {
            context.startActivity(launchIntent)
            matched
        }.fold(
            onSuccess = { AppResult.Success(it) },
            onFailure = {
                AppResult.Failure("رفض النظام فتح التطبيق (${matched.label}).", "LAUNCH_FAILED", it)
            },
        )
    }
}
