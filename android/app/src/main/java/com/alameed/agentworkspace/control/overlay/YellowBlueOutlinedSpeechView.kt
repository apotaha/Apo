package com.alameed.agentworkspace.control.overlay

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max

/**
 * Borderless, window-free floating speech caption view rendered directly over the Android screen.
 * - Zero background box or outer card frame.
 * - Crisp yellow outline (#FACC15) surrounding pure luminous white inner glyphs (#FFFFFF).
 * - Supports single-finger move drag, two-finger pinch-to-zoom, and smart corner pull scaling.
 */
class YellowBlueOutlinedSpeechView(
    context: Context,
    initialFontSizeSp: Float = 20f,
    private val onMoveBy: (dx: Int, dy: Int) -> Unit,
    private val onFontSizeChanged: (newSizeSp: Float) -> Unit,
    private val onDoubleTapDismiss: () -> Unit,
) : View(context) {

    var captionText: String = ""
        set(value) {
            if (field != value) {
                field = value
                rebuildLayouts = true
                requestLayout()
                invalidate()
            }
        }

    var fontSizeSp: Float = initialFontSizeSp.coerceIn(MIN_FONT_SP, MAX_FONT_SP)
        set(value) {
            val clamped = value.coerceIn(MIN_FONT_SP, MAX_FONT_SP)
            if (field != clamped) {
                field = clamped
                syncPaintSizes()
                rebuildLayouts = true
                requestLayout()
                invalidate()
                onFontSizeChanged(clamped)
            }
        }

    private val strokePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
        color = Color.parseColor("#FACC15")
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
    }

    private val fillPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.WHITE
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
    }

    private val hintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FDE047")
        textSize = spToPx(11f)
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        setShadowLayer(4f, 0f, 1.5f, Color.parseColor("#E6020617"))
    }

    private var strokeLayout: StaticLayout? = null
    private var fillLayout: StaticLayout? = null
    private var rebuildLayouts = true
    private var lastMeasuredMaxContentWidth = 0

    private var isInteracting = false
    private val hideHintRunnable = Runnable {
        isInteracting = false
        invalidate()
    }

    private enum class TouchMode { NONE, MOVE, SCALE }
    private var touchMode = TouchMode.NONE
    private var lastRawX = 0f
    private var lastRawY = 0f
    private var scaleStartFontSp = initialFontSizeSp
    private var scaleStartX = 0f
    private var scaleStartY = 0f

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                fontSizeSp *= detector.scaleFactor
                bumpInteractionHint()
                return true
            }
        },
    )

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(e: MotionEvent): Boolean {
                onDoubleTapDismiss()
                return true
            }
        },
    )

    init {
        setBackgroundColor(Color.TRANSPARENT)
        syncPaintSizes()
    }

    private fun spToPx(sp: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, resources.displayMetrics)

    private fun dpToPx(dp: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, dp, resources.displayMetrics)

    private fun syncPaintSizes() {
        val textPx = spToPx(fontSizeSp)
        strokePaint.textSize = textPx
        strokePaint.strokeWidth = (textPx * 0.13f).coerceAtLeast(dpToPx(2.0f))
        strokePaint.setShadowLayer(
            dpToPx(3.0f),
            0f,
            dpToPx(1.5f),
            Color.parseColor("#CC020617"),
        )
        fillPaint.textSize = textPx
    }

    private fun bumpInteractionHint() {
        isInteracting = true
        removeCallbacks(hideHintRunnable)
        postDelayed(hideHintRunnable, 1900L)
        invalidate()
    }

    private fun ensureLayouts(maxContentWidth: Int) {
        if (!rebuildLayouts && lastMeasuredMaxContentWidth == maxContentWidth && strokeLayout != null) {
            return
        }
        val text = captionText
        val safeWidth = maxContentWidth.coerceAtLeast(1)
        strokeLayout = StaticLayout.Builder
            .obtain(text, 0, text.length, strokePaint, safeWidth)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setIncludePad(false)
            .setLineSpacing(0f, 1.18f)
            .build()
        fillLayout = StaticLayout.Builder
            .obtain(text, 0, text.length, fillPaint, safeWidth)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setIncludePad(false)
            .setLineSpacing(0f, 1.18f)
            .build()
        lastMeasuredMaxContentWidth = maxContentWidth
        rebuildLayouts = false
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val maxScreenContentWidth = (resources.displayMetrics.widthPixels * 0.90f).toInt()
        val pad = ceil(strokePaint.strokeWidth + dpToPx(10f)).toInt()
        val extraBottomForHint = dpToPx(18f).toInt()

        if (captionText.isBlank()) {
            setMeasuredDimension(1, 1)
            return
        }

        ensureLayouts(maxScreenContentWidth)
        val layout = fillLayout ?: strokeLayout
        var widestLine = 0f
        if (layout != null) {
            for (i in 0 until layout.lineCount) {
                widestLine = max(widestLine, layout.getLineWidth(i))
            }
        }
        val contentHeight = layout?.height ?: 0
        val desiredW = (ceil(widestLine).toInt() + pad * 2).coerceAtMost(resources.displayMetrics.widthPixels)
        val desiredH = contentHeight + pad * 2 + extraBottomForHint
        setMeasuredDimension(desiredW.coerceAtLeast(dpToPx(72f).toInt()), desiredH)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (captionText.isBlank()) return
        val maxScreenContentWidth = (resources.displayMetrics.widthPixels * 0.90f).toInt()
        ensureLayouts(maxScreenContentWidth)

        val sLayout = strokeLayout ?: return
        val fLayout = fillLayout ?: return
        val dx = (width - sLayout.width) / 2f
        val dy = dpToPx(10f) + strokePaint.strokeWidth / 2f

        canvas.save()
        canvas.translate(dx, dy)
        sLayout.draw(canvas)
        fLayout.draw(canvas)
        canvas.restore()

        if (isInteracting) {
            val hint = "⇵ ${fontSizeSp.toInt()} · اسحب للنقل أو التكبير"
            canvas.drawText(hint, width / 2f, height - dpToPx(4f), hintPaint)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)

        if (event.pointerCount >= 2 || scaleDetector.isInProgress) {
            touchMode = TouchMode.SCALE
            bumpInteractionHint()
            return true
        }

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                bumpInteractionHint()
                lastRawX = event.rawX
                lastRawY = event.rawY
                scaleStartX = event.rawX
                scaleStartY = event.rawY
                scaleStartFontSp = fontSizeSp

                val scaleZone = dpToPx(34f)
                val nearBottomOrSideEdge =
                    event.y >= height - scaleZone ||
                        event.x <= scaleZone ||
                        event.x >= width - scaleZone
                touchMode = if (nearBottomOrSideEdge) TouchMode.SCALE else TouchMode.MOVE
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                when (touchMode) {
                    TouchMode.MOVE -> {
                        val dx = (event.rawX - lastRawX).toInt()
                        val dy = (event.rawY - lastRawY).toInt()
                        lastRawX = event.rawX
                        lastRawY = event.rawY
                        if (dx != 0 || dy != 0) {
                            onMoveBy(dx, dy)
                        }
                    }
                    TouchMode.SCALE -> {
                        val dy = event.rawY - scaleStartY
                        val dx = event.rawX - scaleStartX
                        val dominantDelta = if (abs(dy) >= abs(dx)) dy else dx
                        val spDelta = dominantDelta / resources.displayMetrics.density * 0.22f
                        fontSizeSp = scaleStartFontSp + spDelta
                    }
                    TouchMode.NONE -> Unit
                }
                bumpInteractionHint()
                return true
            }
            MotionEvent.ACTION_POINTER_UP -> {
                touchMode = TouchMode.NONE
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                touchMode = TouchMode.NONE
                bumpInteractionHint()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    companion object {
        const val MIN_FONT_SP = 13f
        const val MAX_FONT_SP = 56f
    }
}
