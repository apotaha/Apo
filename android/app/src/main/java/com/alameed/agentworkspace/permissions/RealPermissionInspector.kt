package com.alameed.agentworkspace.permissions

/**
 * RealPermissionInspector reads actual OS permission states from Android APIs.
 * - Never returns fake or simulated GRANTED states.
 * - Never triggers automatic permission requests.
 * - Separates permission availability from operation execution authorization.
 */
class RealPermissionInspector(
    private val bridge: SystemPermissionBridge,
) {

    fun inspectAll(): List<PermissionInspectionResult> {
        return PermissionTarget.entries.map { inspect(it) }
    }

    fun inspect(target: PermissionTarget): PermissionInspectionResult {
        val sdk = bridge.sdkInt
        if (sdk < target.minApiLevel) {
            return PermissionInspectionResult(
                target = target,
                titleArabic = target.titleArabic,
                androidConstant = target.androidConstant,
                status = RealPermissionStatus.UNSUPPORTED,
                sdkIntChecked = sdk,
                isDeclaredOrRegistered = false,
                reasonArabic = "غير مدعومة على إصدار Android الحالي (API $sdk < ${target.minApiLevel}).",
            )
        }

        return when (target) {
            PermissionTarget.RUNTIME_MICROPHONE,
            PermissionTarget.RUNTIME_CAMERA,
            PermissionTarget.RUNTIME_POST_NOTIFICATIONS,
            -> inspectRuntimePermission(target, sdk)

            PermissionTarget.NOTIFICATION_LISTENER -> {
                val registered = bridge.isNotificationListenerServiceRegistered()
                val status = when {
                    !registered -> RealPermissionStatus.UNSUPPORTED
                    bridge.isNotificationListenerEnabled() -> RealPermissionStatus.GRANTED
                    else -> RealPermissionStatus.MANUAL_REQUIRED
                }
                val reason = when (status) {
                    RealPermissionStatus.GRANTED -> "مفعّلة يدوياً من إعدادات الوصول للإشعارات."
                    RealPermissionStatus.MANUAL_REQUIRED -> "تتطلب تفعيلاً يدوياً من إعدادات النظام (Notification Access)."
                    else -> "خدمة قراءة الإشعارات غير مسجلة في Manifest في هذه المرحلة."
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = registered,
                    reasonArabic = reason,
                )
            }

            PermissionTarget.ACCESSIBILITY_SERVICE -> {
                val registered = bridge.isAccessibilityServiceRegistered()
                val status = when {
                    !registered -> RealPermissionStatus.UNSUPPORTED
                    bridge.isAccessibilityServiceEnabled() -> RealPermissionStatus.GRANTED
                    else -> RealPermissionStatus.MANUAL_REQUIRED
                }
                val reason = when (status) {
                    RealPermissionStatus.GRANTED -> "خدمة إمكانية الوصول مفعّلة يدوياً في إعدادات النظام."
                    RealPermissionStatus.MANUAL_REQUIRED -> "تتطلب تفعيلاً يدوياً صريحاً من إعدادات إمكانية الوصول."
                    else -> "خدمة Accessibility غير مسجلة في Manifest في هذه المرحلة التأسيسية."
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = registered,
                    reasonArabic = reason,
                )
            }

            PermissionTarget.OVERLAY_PERMISSION -> {
                val declared = bridge.isPermissionDeclaredInManifest(target.androidConstant)
                val status = when {
                    !declared -> RealPermissionStatus.UNSUPPORTED
                    bridge.canDrawOverlays() -> RealPermissionStatus.GRANTED
                    else -> RealPermissionStatus.MANUAL_REQUIRED
                }
                val reason = when (status) {
                    RealPermissionStatus.GRANTED -> "مفعّلة عبر Settings.canDrawOverlays."
                    RealPermissionStatus.MANUAL_REQUIRED -> "تتطلب تفعيلاً يدوياً من إعدادات الظهور فوق التطبيقات."
                    else -> "صلاحية SYSTEM_ALERT_WINDOW غير مصرح بها في Manifest هذه المرحلة."
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = declared,
                    reasonArabic = reason,
                )
            }

            PermissionTarget.USAGE_ACCESS -> {
                val declared = bridge.isPermissionDeclaredInManifest(target.androidConstant)
                val status = when {
                    !declared -> RealPermissionStatus.UNSUPPORTED
                    bridge.isUsageAccessGranted() -> RealPermissionStatus.GRANTED
                    else -> RealPermissionStatus.MANUAL_REQUIRED
                }
                val reason = when (status) {
                    RealPermissionStatus.GRANTED -> "مفعّلة عبر AppOpsManager (OPSTR_GET_USAGE_STATS)."
                    RealPermissionStatus.MANUAL_REQUIRED -> "تتطلب تفعيلاً يدوياً من إعدادات الوصول لبيانات الاستخدام."
                    else -> "صلاحية PACKAGE_USAGE_STATS غير مصرح بها في Manifest هذه المرحلة."
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = declared,
                    reasonArabic = reason,
                )
            }

            PermissionTarget.STORAGE_ACCESS_FRAMEWORK -> {
                val granted = bridge.hasPersistedSafTreeUri()
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = if (granted) {
                        RealPermissionStatus.GRANTED
                    } else {
                        RealPermissionStatus.MANUAL_REQUIRED
                    },
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = true,
                    reasonArabic = if (granted) {
                        "يوجد مجلد مفوّض فعلياً عبر Storage Access Framework."
                    } else {
                        "يتطلب اختيار المستخدم يدوياً لمجلد عبر Storage Access Framework."
                    },
                )
            }

            PermissionTarget.FOREGROUND_SERVICE -> {
                val declared = bridge.isPermissionDeclaredInManifest(target.androidConstant)
                val status = if (!declared) {
                    RealPermissionStatus.UNSUPPORTED
                } else if (bridge.isRuntimePermissionGranted(target.androidConstant)) {
                    RealPermissionStatus.GRANTED
                } else {
                    RealPermissionStatus.DENIED
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = declared,
                    reasonArabic = when (status) {
                        RealPermissionStatus.GRANTED -> "صلاحية الخدمة الأمامية ممنوحة في النظام."
                        RealPermissionStatus.DENIED -> "صلاحية الخدمة الأمامية مرفوضة من النظام."
                        else -> "صلاحية FOREGROUND_SERVICE غير مصرح بها في Manifest هذه المرحلة."
                    },
                )
            }

            PermissionTarget.BATTERY_OPTIMIZATION_EXEMPTION -> {
                val declared = bridge.isPermissionDeclaredInManifest(target.androidConstant)
                val status = when {
                    !declared -> RealPermissionStatus.UNSUPPORTED
                    bridge.isIgnoringBatteryOptimizations() -> RealPermissionStatus.GRANTED
                    else -> RealPermissionStatus.MANUAL_REQUIRED
                }
                PermissionInspectionResult(
                    target = target,
                    titleArabic = target.titleArabic,
                    androidConstant = target.androidConstant,
                    status = status,
                    sdkIntChecked = sdk,
                    isDeclaredOrRegistered = declared,
                    reasonArabic = when (status) {
                        RealPermissionStatus.GRANTED -> "التطبيق مستثنى فعلياً من قيود توفير البطارية للعمل المستمر."
                        RealPermissionStatus.MANUAL_REQUIRED -> "يتطلب موافقة يدوية لتعطيل تحسين البطارية لضمان عدم إغلاق المساعد."
                        else -> "صلاحية REQUEST_IGNORE_BATTERY_OPTIMIZATIONS غير مصرح بها في Manifest."
                    },
                )
            }
        }
    }

    private fun inspectRuntimePermission(
        target: PermissionTarget,
        sdk: Int,
    ): PermissionInspectionResult {
        val declared = bridge.isPermissionDeclaredInManifest(target.androidConstant)
        if (!declared) {
            return PermissionInspectionResult(
                target = target,
                titleArabic = target.titleArabic,
                androidConstant = target.androidConstant,
                status = RealPermissionStatus.UNSUPPORTED,
                sdkIntChecked = sdk,
                isDeclaredOrRegistered = false,
                reasonArabic = "غير مصرح بهذه الصلاحية في Manifest في هذه المرحلة التأسيسية.",
            )
        }

        val status = when {
            bridge.isRuntimePermissionGranted(target.androidConstant) -> RealPermissionStatus.GRANTED
            bridge.wasRuntimePermissionPreviouslyRequested(target.androidConstant) -> {
                RealPermissionStatus.DENIED
            }
            else -> RealPermissionStatus.NOT_REQUESTED
        }

        val reason = when (status) {
            RealPermissionStatus.GRANTED -> "الصلاحية ممنوحة فعلياً من نظام Android."
            RealPermissionStatus.DENIED -> "سبق رفض الصلاحية أو إلغاؤها من المستخدم."
            RealPermissionStatus.NOT_REQUESTED -> "لم يسبق طلب هذه الصلاحية من المستخدم بعد."
            else -> ""
        }

        return PermissionInspectionResult(
            target = target,
            titleArabic = target.titleArabic,
            androidConstant = target.androidConstant,
            status = status,
            sdkIntChecked = sdk,
            isDeclaredOrRegistered = true,
            reasonArabic = reason,
        )
    }
}
