package com.alameed.agentworkspace.control.overlay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.alameed.agentworkspace.MadarApplication
import com.alameed.agentworkspace.MainActivity
import com.alameed.agentworkspace.R
import com.alameed.agentworkspace.approval.ApprovalTicket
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
 * Coordinates the Floating Assistant service strictly after user enables OVERLAY_PERMISSION manually.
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
    private var rootView: View? = null
    private var expandedPanel: LinearLayout? = null
    private var bubbleButton: Button? = null
    private var statusLabel: TextView? = null
    private var approvalBox: LinearLayout? = null
    private var approvalDesc: TextView? = null
    private var currentTicket: ApprovalTicket? = null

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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        setupOverlayWindow()
        observeDispatcherState()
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

    private fun setupOverlayWindow() {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        windowManager = wm

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = 24
            y = 180
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(8, 8, 8, 8)
        }

        val bubble = Button(this).apply {
            text = "مدار"
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#2563EB"))
                cornerRadius = 40f
            }
            setPadding(28, 16, 28, 16)
        }

        var initialX = 0
        var initialY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false

        bubble.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (touchX - event.rawX).toInt()
                    val dy = (event.rawY - touchY).toInt()
                    if (kotlin.math.abs(dx) > 10 || kotlin.math.abs(dy) > 10) moved = true
                    params.x = initialX + dx
                    params.y = initialY + dy
                    wm.updateViewLayout(container, params)
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) toggleExpandedPanel()
                    true
                }
                else -> false
            }
        }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(24, 24, 24, 24)
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                setStroke(2, Color.parseColor("#CBD5E1"))
                cornerRadius = 28f
            }
        }

        val title = TextView(this).apply {
            text = "مساعد مدار العائم (HTTPS/WSS)"
            textSize = 14f
            setTextColor(Color.parseColor("#0F172A"))
        }

        val status = TextView(this).apply {
            text = "جاهز — كل أمر يمر عبر محرك الموافقات"
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
        }

        val input = EditText(this).apply {
            hint = "اكتب أمراً لتحليله عبر الخادم والمحرك..."
            textSize = 13f
            setTextColor(Color.parseColor("#0F172A"))
        }

        val sendBtn = Button(this).apply {
            text = "إرسال عبر محرك الموافقات"
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#2563EB"))
                cornerRadius = 18f
            }
            setOnClickListener {
                val cmd = input.text.toString().trim()
                if (cmd.isNotEmpty()) {
                    input.setText("")
                    val app = application as? MadarApplication ?: return@setOnClickListener
                    serviceScope.launch {
                        app.container.commandDispatcher.submitCommand(cmd, source = "floating")
                    }
                }
            }
        }

        val pendingBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(16, 16, 16, 16)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FEF3C7"))
                cornerRadius = 16f
            }
        }
        val pendingText = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#92400E"))
        }
        val approveBtn = Button(this).apply {
            text = "موافقة فردية لهذه العملية"
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                currentTicket?.let { t ->
                    serviceScope.launch { app.container.commandDispatcher.resolvePendingApproval(t, true) }
                }
            }
        }
        val rejectBtn = Button(this).apply {
            text = "رفض وإيقاف"
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                currentTicket?.let { t ->
                    serviceScope.launch { app.container.commandDispatcher.resolvePendingApproval(t, false) }
                }
            }
        }
        pendingBox.addView(pendingText)
        pendingBox.addView(approveBtn)
        pendingBox.addView(rejectBtn)

        val openWorkspaceBtn = Button(this).apply {
            text = "فتح غرفة الوكلاء"
            setOnClickListener {
                val i = Intent(this@MadarFloatingAssistantService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                startActivity(i)
            }
        }

        val killSwitchBtn = Button(this).apply {
            text = "STOP / KILL SWITCH"
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#DC2626"))
                cornerRadius = 18f
            }
            setOnClickListener {
                val app = application as? MadarApplication ?: return@setOnClickListener
                serviceScope.launch {
                    app.container.killSwitchController.activate("أوقف المستخدم المساعد العائم عبر STOP / KILL SWITCH")
                }
            }
        }

        val closeBtn = Button(this).apply {
            text = "إغلاق النافذة العائمة"
            setOnClickListener { stopSelf() }
        }

        panel.addView(title)
        panel.addView(status)
        panel.addView(input)
        panel.addView(sendBtn)
        panel.addView(pendingBox)
        panel.addView(openWorkspaceBtn)
        panel.addView(killSwitchBtn)
        panel.addView(closeBtn)

        container.addView(bubble)
        container.addView(panel)

        bubbleButton = bubble
        expandedPanel = panel
        statusLabel = status
        approvalBox = pendingBox
        approvalDesc = pendingText
        rootView = container

        wm.addView(container, params)
    }

    private fun toggleExpandedPanel() {
        val panel = expandedPanel ?: return
        val expand = panel.visibility != View.VISIBLE
        panel.visibility = if (expand) View.VISIBLE else View.GONE
        FloatingAssistantController.updateExpanded(expand)
    }

    private fun observeDispatcherState() {
        val app = application as? MadarApplication ?: return
        serviceScope.launch {
            app.container.commandDispatcher.state.collectLatest { st ->
                statusLabel?.text = st.lastStatusArabic ?: "متصل بالمحرك المحلي — جاهز"
                val ticket = st.pendingApprovalTicket
                currentTicket = ticket
                if (ticket != null) {
                    approvalDesc?.text = "طلب موافقة فردية: ${ticket.operationNameArabic}\n${ticket.expectedImpactArabic}"
                    approvalBox?.visibility = View.VISIBLE
                } else {
                    approvalBox?.visibility = View.GONE
                }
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
            .setContentText("جميع الأوامر تمر عبر محرك الصلاحيات والموافقات")
            .setSmallIcon(R.mipmap.ic_launcher_round)
            .setContentIntent(openIntent)
            .addAction(0, "إيقاف المساعد", stopIntent)
            .setOngoing(true)
            .build()
    }

    override fun onDestroy() {
        FloatingAssistantController.updateRunning(false)
        rootView?.let { runCatching { windowManager?.removeView(it) } }
        rootView = null
        serviceScope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "madar_floating_assistant_channel"
        private const val NOTIFICATION_ID = 4041
    }
}
