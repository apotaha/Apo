package com.alameed.agentworkspace.permissions

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * Builds official Android Settings Intents for granting system permissions.
 */
object SystemSettingsNavigator {

    @SuppressLint("BatteryLife")
    fun buildSettingsIntent(context: Context, target: PermissionTarget): Intent? {
        val packageUri = Uri.parse("package:${context.packageName}")
        return when (target) {
            PermissionTarget.ACCESSIBILITY_SERVICE ->
                Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)

            PermissionTarget.OVERLAY_PERMISSION ->
                Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri)

            PermissionTarget.NOTIFICATION_LISTENER ->
                Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)

            PermissionTarget.USAGE_ACCESS ->
                Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
                    data = packageUri
                }

            PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION ->
                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri)

            PermissionTarget.RUNTIME_MICROPHONE,
            PermissionTarget.RUNTIME_CAMERA,
            PermissionTarget.RUNTIME_POST_NOTIFICATIONS,
            PermissionTarget.FOREGROUND_SERVICE,
            -> if (target == PermissionTarget.RUNTIME_POST_NOTIFICATIONS &&
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
            }

            PermissionTarget.STORAGE_ACCESS_FRAMEWORK -> null
        }?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
