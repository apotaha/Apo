package com.alameed.agentworkspace.control.overlay

import android.Manifest
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.LinearInterpolator
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.alameed.agentworkspace.MadarApplication
import com.alameed.agentworkspace.MainActivity
import com.alameed.agentworkspace.R
import com.alameed.agentworkspace.approval.ApprovalTicket
import com.alameed.agentworkspace.control.voice.VoiceMicStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

data class FloatingOverlayState(
    val isServiceRunning: Boolean = false,
    val isExpanded: Boolean = false,
    val isPanelVisible: Boolean = true,
)

/**
 * Coordinates the 3D Yellow-Neon Floating Assistant service over all phone apps.
 */
object FloatingAssistantController {
    private val _state = MutableStateFlow(FloatingOverlayState())
    val state: StateFlow<FloatingOverlayState> = _state.asStateFlow()

    fun start(context: Context): Boolean {
        if (!Settings.canDrawOverlays(context)) return false
        val intent = Intent(context, MadarFloatingAssistantService::class.java)
        ContextCompat.startForegroundService(context, intent)
        return true
    }

    fun stop(context: Context) {
        context.stopService(Intent(context, MadarFloatingAssistantService::class.java))
        _state.value = FloatingOverlayState(isServiceRunning = false, isExpanded = false, isPanelVisible = true)
    }

    fun toggleVisibility(context: Context) {
        if (!_state.value.isServiceRunning) return
        val intent = Intent(context, MadarFloatingAssistantService::class.java).apply {
            action = ACTION_TOGGLE_VISIBILITY
        }
        context.startService(intent)
    }

    internal fun updateRunning(running: Boolean) {
        _state.value = _state.value.copy(isServiceRunning = running)
    }

    internal fun updateExpanded(expanded: Boolean) {
        _state.value = _state.value.copy(isExpanded = expanded)
    }

    internal fun updateVisible(visible: Boolean) {
        _state.value = _state.value.copy(isPanelVisible = visible)
    }

    const val ACTION_TOGGLE_VISIBILITY = "com.alameed.agentworkspace.action.TOGGLE_OVERLAY"
    const val ACTION_STOP_OVERLAY = "com.alameed.agentworkspace.action.STOP_OVERLAY"
}

class MadarFloatingAssistantService : Service() {

    private var windowManager: WindowManager? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var rootView: View? = null
    private var squareStageView: FrameLayout? = null
    private var squareCardDrawable: GradientDrawable? = null
    private var coreRingDrawable: GradientDrawable? = null
    private var expandedPanel: LinearLayout? = null
    private var muteButton: Button? = null
    private var coreCircleView: LinearLayout? = null
    private var approvalBox: LinearLayout? = null
    private var approvalDesc: TextView? = null
    private var currentTicket: ApprovalTicket? = null
    private var neonAnimator: ValueAnimator? = null

    private var isMicListening: Boolean = false
    private var isMicMuted: Boolean = false

    private var freeSpeechView: YellowBlueOutlinedSpeechView? = null
    private var freeSpeechParams: WindowManager.LayoutParams? = null
    private var freeSpeechDismissed: Boolean = false
    private var freeSpeechPreviewPinned: Boolean = false
    private var lastShownSpeechToken: String = ""

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }

        ensureNotificationChannel()
        val notification = buildForegroundNotification()
        val micGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val fgsType = if (micGranted) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            }
            startForeground(NOTIFICATION_ID, notification, fgsType)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        setupOverlayWindow()
        setupFreeSpeechOverlayWindow()
        startNeonPulseAnimator()
        observeDispatcherAndVoiceState()
        startAlwaysOnVoiceIfReady()
        FloatingAssistantController.updateRunning(true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            FloatingAssistantController.ACTION_STOP_OVERLAY -> {
                stopSelf()
                return START_NOT_STICKY
            }
            FloatingAssistantController.ACTION_TOGGLE_VISIBILITY -> {
                val v = rootView
                if (v != null) {
                    val nowVisible = v.visibility != View.VISIBLE
                    v.visibility = if (nowVisible) View.VISIBLE else View.GONE
                    FloatingAssistantController.updateVisible(nowVisible)
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun Int.dpToPx(): Int = (this * resources.displayMetrics.density).toInt().coerceAtLeast(1)

    private fun startAlwaysOnVoiceIfReady() {
        val app = application as? MadarApplication ?: return
        val micGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
        if (micGranted && !app.container.killSwitchController.isActive) {
            app.container.voiceCommandManager.startAlwaysOnListening { transcript ->
                serviceScope.launch {
                    app.container.persistentConversationMemoryStore.appendConversationRecord(
                        role = "user",
                        content = transcript,
                        source = "floating_voice",
                        topicTag = "voice_transcript",
                    )
                    app.container.commandDispatcher.submitCommand(
                        rawCommandText = transcript,
                        source = "floating_voice",
                    )
                }
            }
        }
    }

    private fun setupOverlayWindow() {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        windowManager = wm

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val defaultSizePx = 200.dpToPx()
        val defaultHeightPx = (defaultSizePx * 5) / 4
        val minSizePx = 136.dpToPx()
        val maxSizePx = 320.dpToPx()

        val params = WindowManager.LayoutParams(
            defaultSizePx,
            defaultHeightPx,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 24.dpToPx()
            y = 140.dpToPx()
        }
        layoutParams = params

        val outerWrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            clipToPadding = false
        }

        // 3D Yellow-Neon Draggable & Resizable Square Assistant Container
        val cardBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = 24.dpToPx().toFloat()
            colors = intArrayOf(
                Color.parseColor("#EE090E1A"),
                Color.parseColor("#F5111827"),
            )
            gradientType = GradientDrawable.LINEAR_GRADIENT
            setStroke(3.dpToPx(), Color.parseColor("#FACC15"))
        }
        squareCardDrawable = cardBg

        val squareStage = FrameLayout(this).apply {
            background = cardBg
            elevation = 16.dpToPx().toFloat()
            setPadding(8.dpToPx(), 8.dpToPx(), 8.dpToPx(), 8.dpToPx())
        }
        squareStageView = squareStage

        // Center Glowing Assistant Avatar Core
        val ringBg = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor("#22FACC15"))
            setStroke(2.dpToPx(), Color.parseColor("#FDE047"))
        }
        coreRingDrawable = ringBg

        val coreCircle = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = ringBg
            setPadding(10.dpToPx(), 10.dpToPx(), 10.dpToPx(), 10.dpToPx())
        }
        val coreTitle = TextView(this).apply {
            text = "مدار"
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#FEF08A"))
            gravity = Gravity.CENTER
        }
        coreCircle.addView(coreTitle)
        coreCircleView = coreCircle

        val coreLp = FrameLayout.LayoutParams(78.dpToPx(), 78.dpToPx()).apply {
            gravity = Gravity.CENTER
        }
        squareStage.addView(coreCircle, coreLp)

        // Top Bar: Compact Mic Icon Toggle + Tools + Hide (Zero Status Text Clutter)
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val muteBtn = Button(this).apply {
            text = "🎙"
            textSize = 12f
            setTextColor(Color.WHITE)
            setPadding(4.dpToPx(), 0, 4.dpToPx(), 0)
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#059669"))
                cornerRadius = 12.dpToPx().toFloat()
            }
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                app.container.voiceCommandManager.toggleMute { transcript ->
                    serviceScope.launch {
                        app.container.persistentConversationMemoryStore.appendConversationRecord(
                            role = "user",
                            content = transcript,
                            source = "floating_voice",
                            topicTag = "voice_transcript",
                        )
                        app.container.commandDispatcher.submitCommand(
                            rawCommandText = transcript,
                            source = "floating_voice",
                        )
                    }
                }
            }
        }
        muteButton = muteBtn

        val expandBtn = Button(this).apply {
            text = "⚙"
            textSize = 12f
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(4.dpToPx(), 0, 4.dpToPx(), 0)
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FACC15"))
                cornerRadius = 12.dpToPx().toFloat()
            }
            setOnClickListener { toggleExpandedPanel() }
        }

        val hideBtn = Button(this).apply {
            text = "×"
            textSize = 12f
            setTextColor(Color.WHITE)
            setPadding(4.dpToPx(), 0, 4.dpToPx(), 0)
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#334155"))
                cornerRadius = 12.dpToPx().toFloat()
            }
            setOnClickListener {
                val v = rootView ?: return@setOnClickListener
                v.visibility = View.GONE
                FloatingAssistantController.updateVisible(false)
            }
        }

        val btnMarginLp = LinearLayout.LayoutParams(
            26.dpToPx(),
            26.dpToPx(),
        ).apply { marginEnd = 4.dpToPx() }
        topBar.addView(muteBtn, btnMarginLp)
        topBar.addView(expandBtn, btnMarginLp)
        topBar.addView(hideBtn, LinearLayout.LayoutParams(26.dpToPx(), 26.dpToPx()))

        squareStage.addView(
            topBar,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.START,
            ),
        )

        // Bottom Translucent Yes/No Approval Overlay (Speech Renders Exclusively On Free Screen Layer)
        val bottomHud = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }

        val pendingBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(8.dpToPx(), 6.dpToPx(), 8.dpToPx(), 6.dpToPx())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D90F172A"))
                setStroke(1.dpToPx(), Color.parseColor("#FACC15"))
                cornerRadius = 12.dpToPx().toFloat()
            }
        }
        val pendingText = TextView(this).apply {
            textSize = 10f
            maxLines = 2
            setTextColor(Color.parseColor("#FEF08A"))
        }
        val yesNoRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val approveBtn = Button(this).apply {
            text = "نعم · موافقة"
            textSize = 10f
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#059669"))
                cornerRadius = 10.dpToPx().toFloat()
            }
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                currentTicket?.let { t ->
                    serviceScope.launch { app.container.commandDispatcher.resolvePendingApproval(t, true) }
                }
            }
        }
        val rejectBtn = Button(this).apply {
            text = "لا · رفض"
            textSize = 10f
            minHeight = 0
            minimumHeight = 0
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#DC2626"))
                cornerRadius = 10.dpToPx().toFloat()
            }
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                currentTicket?.let { t ->
                    serviceScope.launch { app.container.commandDispatcher.resolvePendingApproval(t, false) }
                }
            }
        }
        yesNoRow.addView(
            approveBtn,
            LinearLayout.LayoutParams(0, 28.dpToPx(), 1f).apply { marginEnd = 4.dpToPx() },
        )
        yesNoRow.addView(
            rejectBtn,
            LinearLayout.LayoutParams(0, 28.dpToPx(), 1f),
        )
        pendingBox.addView(pendingText)
        pendingBox.addView(yesNoRow)

        bottomHud.addView(
            pendingBox,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { marginEnd = 24.dpToPx() },
        )

        squareStage.addView(
            bottomHud,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.START,
            ),
        )

        // Dedicated Bottom-End Corner Resize Handle (keeps square 1:1)
        val resizeHandle = TextView(this).apply {
            text = "↘"
            textSize = 12f
            gravity = Gravity.CENTER
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0F172A"))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FACC15"))
                cornerRadius = 8.dpToPx().toFloat()
            }
        }
        var resizeStartX = 0f
        var resizeStartY = 0f
        var startSizePx = defaultSizePx
        resizeHandle.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    resizeStartX = event.rawX
                    resizeStartY = event.rawY
                    startSizePx = params.width
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - resizeStartX).toInt()
                    val dy = (event.rawY - resizeStartY).toInt()
                    val delta = if (kotlin.math.abs(dy) >= kotlin.math.abs(dx)) (dy * 4) / 5 else dx
                    val nextWidth = (startSizePx + delta).coerceIn(minSizePx, maxSizePx)
                    val nextHeight = (nextWidth * 5) / 4
                    params.width = nextWidth
                    squareStageView?.layoutParams = squareStageView?.layoutParams?.apply {
                        height = nextHeight
                    }
                    val scaledCorePx = (nextWidth * 0.36f).toInt().coerceIn(44.dpToPx(), 112.dpToPx())
                    coreCircleView?.layoutParams = coreCircleView?.layoutParams?.apply {
                        width = scaledCorePx
                        height = scaledCorePx
                    }
                    params.height = WindowManager.LayoutParams.WRAP_CONTENT
                    wm.updateViewLayout(outerWrapper, params)
                    true
                }
                else -> false
            }
        }

        squareStage.addView(
            resizeHandle,
            FrameLayout.LayoutParams(22.dpToPx(), 22.dpToPx(), Gravity.BOTTOM or Gravity.END),
        )

        // Drag the square assistant anywhere over all phone apps
        var dragInitX = 0
        var dragInitY = 0
        var dragTouchX = 0f
        var dragTouchY = 0f
        var dragged = false

        squareStage.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    dragInitX = params.x
                    dragInitY = params.y
                    dragTouchX = event.rawX
                    dragTouchY = event.rawY
                    dragged = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - dragTouchX).toInt()
                    val dy = (event.rawY - dragTouchY).toInt()
                    if (kotlin.math.abs(dx) > 8 || kotlin.math.abs(dy) > 8) dragged = true
                    params.x = (dragInitX + dx).coerceAtLeast(0)
                    params.y = (dragInitY + dy).coerceAtLeast(0)
                    wm.updateViewLayout(outerWrapper, params)
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!dragged) toggleExpandedPanel()
                    true
                }
                else -> false
            }
        }

        // Optional Expandable Control Drawer Below Square Card
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(10.dpToPx(), 10.dpToPx(), 10.dpToPx(), 10.dpToPx())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F50F172A"))
                setStroke(2.dpToPx(), Color.parseColor("#FACC15"))
                cornerRadius = 18.dpToPx().toFloat()
            }
        }

        val input = EditText(this).apply {
            hint = "اكتب أمراً لمدار..."
            textSize = 12f
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#94A3B8"))
        }

        val sendBtn = Button(this).apply {
            text = "إرسال عبر محرك الموافقات"
            textSize = 11f
            setTextColor(Color.parseColor("#0F172A"))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FACC15"))
                cornerRadius = 12.dpToPx().toFloat()
            }
            setOnClickListener {
                val cmd = input.text.toString().trim()
                if (cmd.isNotEmpty()) {
                    input.setText("")
                    val app = application as? MadarApplication ?: return@setOnClickListener
                    serviceScope.launch {
                        app.container.persistentConversationMemoryStore.appendConversationRecord(
                            role = "user",
                            content = cmd,
                            source = "floating_manual",
                            topicTag = "command",
                        )
                        app.container.commandDispatcher.submitCommand(cmd, source = "floating")
                    }
                }
            }
        }

        val openWorkspaceBtn = Button(this).apply {
            text = "فتح غرفة الوكلاء"
            textSize = 11f
            setOnClickListener {
                val i = Intent(this@MadarFloatingAssistantService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                startActivity(i)
            }
        }

        val killSwitchBtn = Button(this).apply {
            text = "STOP / KILL SWITCH"
            textSize = 11f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#DC2626"))
                cornerRadius = 12.dpToPx().toFloat()
            }
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                serviceScope.launch {
                    app.container.killSwitchController.activate("أوقف المستخدم المساعد العائم عبر STOP / KILL SWITCH")
                }
            }
        }

        val toggleFreeSpeechBtn = Button(this).apply {
            text = "خط الشاشة الحر (تكبير/تصغير)"
            textSize = 11f
            setOnClickListener {
                freeSpeechPreviewPinned = !freeSpeechPreviewPinned
                freeSpeechDismissed = false
                refreshFreeSpeechOverlay(
                    partial = "",
                    last = (application as? MadarApplication)?.container?.voiceCommandManager?.state?.value?.lastTranscript.orEmpty(),
                )
            }
        }

        val closeBtn = Button(this).apply {
            text = "إيقاف وإغلاق العائم"
            textSize = 11f
            setOnClickListener { stopSelf() }
        }

        panel.addView(input)
        panel.addView(sendBtn)
        panel.addView(toggleFreeSpeechBtn)
        panel.addView(openWorkspaceBtn)
        panel.addView(killSwitchBtn)
        panel.addView(closeBtn)

        outerWrapper.addView(
            squareStage,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                defaultHeightPx,
            ),
        )
        outerWrapper.addView(
            panel,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = 6.dpToPx() },
        )
        params.height = WindowManager.LayoutParams.WRAP_CONTENT

        expandedPanel = panel
        approvalBox = pendingBox
        approvalDesc = pendingText
        rootView = outerWrapper

        wm.addView(outerWrapper, params)
    }

    private fun setupFreeSpeechOverlayWindow() {
        val wm = windowManager ?: return
        val prefs = getSharedPreferences(SPEECH_PREFS_NAME, MODE_PRIVATE)
        val savedX = prefs.getInt(KEY_SPEECH_X, 24.dpToPx())
        val savedY = prefs.getInt(KEY_SPEECH_Y, (resources.displayMetrics.heightPixels * 0.62f).toInt())
        val savedFontSp = prefs.getFloat(KEY_SPEECH_FONT_SP, 20f)

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val fParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = savedX
            y = savedY
        }

        val view = YellowBlueOutlinedSpeechView(
            context = this,
            initialFontSizeSp = savedFontSp,
            onMoveBy = { dx, dy ->
                val maxX = (resources.displayMetrics.widthPixels - 80.dpToPx()).coerceAtLeast(0)
                val maxY = (resources.displayMetrics.heightPixels - 60.dpToPx()).coerceAtLeast(0)
                fParams.x = (fParams.x + dx).coerceIn(0, maxX)
                fParams.y = (fParams.y + dy).coerceIn(0, maxY)
                runCatching { wm.updateViewLayout(freeSpeechView, fParams) }
                prefs.edit()
                    .putInt(KEY_SPEECH_X, fParams.x)
                    .putInt(KEY_SPEECH_Y, fParams.y)
                    .apply()
            },
            onFontSizeChanged = { newSp ->
                prefs.edit().putFloat(KEY_SPEECH_FONT_SP, newSp).apply()
            },
            onDoubleTapDismiss = {
                freeSpeechDismissed = true
                freeSpeechPreviewPinned = false
                freeSpeechView?.visibility = View.GONE
            },
        ).apply {
            visibility = View.GONE
        }

        freeSpeechParams = fParams
        freeSpeechView = view
        wm.addView(view, fParams)
    }

    private fun refreshFreeSpeechOverlay(partial: String, last: String) {
        val view = freeSpeechView ?: return
        val spoken = partial.trim().ifBlank { last.trim() }
        val token = spoken
        if (token.isNotBlank() && token != lastShownSpeechToken) {
            lastShownSpeechToken = token
            freeSpeechDismissed = false
        }
        val textToShow = when {
            isMicMuted && !freeSpeechPreviewPinned -> ""
            spoken.isNotBlank() && !freeSpeechDismissed -> spoken
            freeSpeechPreviewPinned && !freeSpeechDismissed ->
                "الكلام المباشر يظهر هنا — اسحب للنقل أو اسحب الزاوية لتكبير الخط"
            else -> ""
        }
        if (textToShow.isBlank()) {
            view.visibility = View.GONE
        } else {
            view.captionText = textToShow
            view.visibility = View.VISIBLE
        }
    }

    private fun startNeonPulseAnimator() {
        neonAnimator?.cancel()
        val anim = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1400L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener { a ->
                val f = a.animatedValue as Float
                val strokeColor = when {
                    isMicMuted -> Color.parseColor("#FB7185")
                    f > 0.5f -> Color.parseColor("#FEF08A")
                    else -> Color.parseColor("#EAB308")
                }
                squareCardDrawable?.setStroke(3.dpToPx(), strokeColor)
                val ringColor = when {
                    isMicMuted -> Color.parseColor("#F43F5E")
                    isMicListening -> Color.parseColor("#4ADE80")
                    else -> Color.parseColor("#FACC15")
                }
                coreRingDrawable?.setStroke(2.dpToPx(), ringColor)
            }
        }
        anim.start()
        neonAnimator = anim
    }

    private fun toggleExpandedPanel() {
        val panel = expandedPanel ?: return
        val wm = windowManager ?: return
        val params = layoutParams ?: return
        val expand = panel.visibility != View.VISIBLE
        panel.visibility = if (expand) View.VISIBLE else View.GONE
        params.height = WindowManager.LayoutParams.WRAP_CONTENT
        runCatching { wm.updateViewLayout(rootView, params) }
        FloatingAssistantController.updateExpanded(expand)
    }

    private fun observeDispatcherAndVoiceState() {
        val app = application as? MadarApplication ?: return
        serviceScope.launch {
            app.container.commandDispatcher.state.collectLatest { st ->
                refreshCaptionAndControls()
                val ticket = st.pendingApprovalTicket
                currentTicket = ticket
                if (ticket != null) {
                    approvalDesc?.text = "سؤال موافقة: ${ticket.operationNameArabic}"
                    approvalBox?.visibility = View.VISIBLE
                } else {
                    approvalBox?.visibility = View.GONE
                }
            }
        }

        serviceScope.launch {
            app.container.voiceCommandManager.state.collectLatest { voice ->
                isMicMuted = voice.isMuted
                isMicListening = voice.status == VoiceMicStatus.LISTENING
                refreshCaptionAndControls()
                refreshFreeSpeechOverlay(
                    partial = voice.partialTranscript,
                    last = voice.lastTranscript,
                )
            }
        }
    }

    private fun refreshCaptionAndControls() {
        muteButton?.apply {
            text = if (isMicMuted) "🔇" else "🎙"
            background = GradientDrawable().apply {
                setColor(
                    if (isMicMuted) Color.parseColor("#E11D48") else Color.parseColor("#059669"),
                )
                cornerRadius = 12.dpToPx().toFloat()
            }
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.floating_assistant_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildForegroundNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, MadarFloatingAssistantService::class.java).apply {
                action = FloatingAssistantController.ACTION_STOP_OVERLAY
            },
            PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("مساعد مدار العائم نشط")
            .setContentText("نافذة المساعد الصوتية الفورية تعمل فوق التطبيقات")
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentIntent(openIntent)
            .addAction(0, "إيقاف المساعد", stopIntent)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        FloatingAssistantController.updateRunning(false)
        neonAnimator?.cancel()
        neonAnimator = null
        freeSpeechView?.let { runCatching { windowManager?.removeView(it) } }
        freeSpeechView = null
        freeSpeechParams = null
        rootView?.let { runCatching { windowManager?.removeView(it) } }
        rootView = null
        serviceScope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "madar_floating_assistant_channel"
        private const val NOTIFICATION_ID = 4041
        private const val SPEECH_PREFS_NAME = "madar_floating_speech_prefs"
        private const val KEY_SPEECH_X = "speech_x"
        private const val KEY_SPEECH_Y = "speech_y"
        private const val KEY_SPEECH_FONT_SP = "speech_font_sp_v2"
    }
}
