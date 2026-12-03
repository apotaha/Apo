package com.alameed.agentworkspace.control.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.alameed.agentworkspace.control.killswitch.KillSwitchController
import com.alameed.agentworkspace.permissions.PermissionTarget
import com.alameed.agentworkspace.permissions.RealPermissionInspector
import com.alameed.agentworkspace.permissions.RealPermissionStatus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class VoiceMicStatus(val labelArabic: String) {
    IDLE("الميكروفون مكتوم مؤقتاً"),
    LISTENING("جاري الاستماع دائماً للأمر العربي..."),
    PROCESSING("جاري معالجة النص الصوتي..."),
    ERROR("تعذر إتمام التعرف الصوتي"),
}

data class VoiceCommandUiState(
    val status: VoiceMicStatus = VoiceMicStatus.IDLE,
    val isRecognitionAvailable: Boolean = true,
    val partialTranscript: String = "",
    val lastTranscript: String = "",
    val errorArabic: String? = null,
    val isMuted: Boolean = false,
    val isContinuousMode: Boolean = false,
)

/**
 * Official Android SpeechRecognizer wrapper for Arabic voice commands.
 * - Supports always-on continuous command capture from startup when unmuted.
 * - Provides instant one-tap Mute / Unmute toggle.
 * - Never saves raw audio recordings to disk.
 * - Passes recognized text to the command pipeline (never executes directly).
 */
class ArabicVoiceCommandManager(
    private val context: Context,
    private val permissionInspector: RealPermissionInspector,
    private val killSwitchController: KillSwitchController,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var continuousSessionActive: Boolean = false
    private var continuousCallback: ((String) -> Unit)? = null
    private var pendingRestartRunnable: Runnable? = null

    private val _state = MutableStateFlow(
        VoiceCommandUiState(
            isRecognitionAvailable = SpeechRecognizer.isRecognitionAvailable(context),
        ),
    )
    val state: StateFlow<VoiceCommandUiState> = _state.asStateFlow()

    init {
        killSwitchController.registerOnStopListener {
            continuousSessionActive = false
            stopListeningManually()
        }
    }

    fun startAlwaysOnListening(onFinalTranscript: (String) -> Unit) {
        continuousCallback = onFinalTranscript
        if (_state.value.isMuted) {
            return
        }
        if (continuousSessionActive &&
            (_state.value.status == VoiceMicStatus.LISTENING || _state.value.status == VoiceMicStatus.PROCESSING)
        ) {
            return
        }
        continuousSessionActive = true
        _state.value = _state.value.copy(
            isContinuousMode = true,
            isMuted = false,
            errorArabic = null,
        )
        launchRecognizerOnce(onFinalTranscript)
    }

    fun setMuted(muted: Boolean, onFinalTranscript: ((String) -> Unit)? = null) {
        if (onFinalTranscript != null) {
            continuousCallback = onFinalTranscript
        }
        if (muted) {
            continuousSessionActive = false
            cancelScheduledRestart()
            _state.value = _state.value.copy(
                isMuted = true,
                isContinuousMode = false,
                partialTranscript = "",
                errorArabic = null,
            )
            stopRecognizerInternal()
        } else {
            _state.value = _state.value.copy(
                isMuted = false,
                errorArabic = null,
            )
            val callback = continuousCallback ?: return
            startAlwaysOnListening(callback)
        }
    }

    fun toggleMute(onFinalTranscript: (String) -> Unit) {
        continuousCallback = onFinalTranscript
        setMuted(!_state.value.isMuted, onFinalTranscript)
    }

    fun startListeningManually(onFinalTranscript: (String) -> Unit) {
        continuousCallback = onFinalTranscript
        continuousSessionActive = true
        _state.value = _state.value.copy(
            isMuted = false,
            isContinuousMode = true,
            errorArabic = null,
        )
        launchRecognizerOnce(onFinalTranscript)
    }

    private fun launchRecognizerOnce(onFinalTranscript: (String) -> Unit) {
        cancelScheduledRestart()
        if (killSwitchController.isActive) {
            continuousSessionActive = false
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                isContinuousMode = false,
                errorArabic = "الاستماع الصوتي متوقف لأن Kill Switch مفعّل.",
            )
            return
        }

        if (_state.value.isMuted) {
            return
        }

        val micStatus = permissionInspector.inspect(PermissionTarget.RUNTIME_MICROPHONE)
        if (micStatus.status != RealPermissionStatus.GRANTED) {
            continuousSessionActive = false
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                isContinuousMode = false,
                errorArabic = "يلزم منح صلاحية الميكروفون لتشغيل الاستماع الدائم.",
            )
            return
        }

        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            continuousSessionActive = false
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                isRecognitionAvailable = false,
                isContinuousMode = false,
                errorArabic = "خدمة التعرف على الكلام (SpeechRecognizer) غير متوفرة على هذا الجهاز.",
            )
            return
        }

        mainHandler.post {
            if (_state.value.isMuted || killSwitchController.isActive) return@post
            runCatching { recognizer?.destroy() }
            val instance = SpeechRecognizer.createSpeechRecognizer(context)
            recognizer = instance
            instance.setRecognitionListener(
                object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        _state.value = _state.value.copy(
                            status = VoiceMicStatus.LISTENING,
                            partialTranscript = "",
                            errorArabic = null,
                        )
                    }

                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {}
                    override fun onBufferReceived(buffer: ByteArray?) {}

                    override fun onEndOfSpeech() {
                        _state.value = _state.value.copy(status = VoiceMicStatus.PROCESSING)
                    }

                    override fun onError(error: Int) {
                        val isPermissionFatal = error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS
                        val isSilentTimeout =
                            error == SpeechRecognizer.ERROR_NO_MATCH ||
                                error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                        if (isPermissionFatal) {
                            continuousSessionActive = false
                            _state.value = _state.value.copy(
                                status = VoiceMicStatus.ERROR,
                                isContinuousMode = false,
                                errorArabic = mapSpeechErrorArabic(error),
                            )
                            return
                        }

                        if (continuousSessionActive && !_state.value.isMuted && !killSwitchController.isActive) {
                            _state.value = _state.value.copy(
                                status = if (isSilentTimeout) VoiceMicStatus.LISTENING else VoiceMicStatus.ERROR,
                                errorArabic = if (isSilentTimeout) null else mapSpeechErrorArabic(error),
                            )
                            scheduleRestart(delayMs = if (isSilentTimeout) 280L else 600L)
                        } else {
                            _state.value = _state.value.copy(
                                status = VoiceMicStatus.ERROR,
                                errorArabic = mapSpeechErrorArabic(error),
                            )
                        }
                    }

                    override fun onResults(results: Bundle?) {
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val text = matches?.firstOrNull()?.trim().orEmpty()
                        if (text.isNotBlank()) {
                            _state.value = _state.value.copy(
                                status = if (continuousSessionActive && !_state.value.isMuted) {
                                    VoiceMicStatus.LISTENING
                                } else {
                                    VoiceMicStatus.IDLE
                                },
                                partialTranscript = "",
                                lastTranscript = text,
                                errorArabic = null,
                            )
                            onFinalTranscript(text)
                        } else {
                            _state.value = _state.value.copy(
                                partialTranscript = "",
                                status = if (continuousSessionActive && !_state.value.isMuted) {
                                    VoiceMicStatus.LISTENING
                                } else {
                                    VoiceMicStatus.IDLE
                                },
                            )
                        }
                        if (continuousSessionActive && !_state.value.isMuted && !killSwitchController.isActive) {
                            scheduleRestart(delayMs = 260L)
                        }
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        val text = partialResults
                            ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            .orEmpty()
                        if (text.isNotBlank()) {
                            _state.value = _state.value.copy(partialTranscript = text)
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) {}
                },
            )

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-EG")
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "ar-SA")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            instance.startListening(intent)
        }
    }

    private fun scheduleRestart(delayMs: Long) {
        cancelScheduledRestart()
        val runnable = Runnable {
            val cb = continuousCallback ?: return@Runnable
            if (continuousSessionActive && !_state.value.isMuted && !killSwitchController.isActive) {
                launchRecognizerOnce(cb)
            }
        }
        pendingRestartRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun cancelScheduledRestart() {
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null
    }

    fun stopListeningManually() {
        continuousSessionActive = false
        cancelScheduledRestart()
        _state.value = _state.value.copy(
            status = VoiceMicStatus.IDLE,
            isContinuousMode = false,
            partialTranscript = "",
        )
        stopRecognizerInternal()
    }

    private fun stopRecognizerInternal() {
        mainHandler.post {
            runCatching { recognizer?.stopListening() }
            runCatching { recognizer?.cancel() }
            runCatching { recognizer?.destroy() }
            recognizer = null
            _state.value = _state.value.copy(
                status = VoiceMicStatus.IDLE,
                partialTranscript = "",
            )
        }
    }

    companion object {
        fun mapSpeechErrorArabic(errorCode: Int): String {
            return when (errorCode) {
                SpeechRecognizer.ERROR_AUDIO -> "تعذر التقاط الصوت من الميكروفون."
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                    "انقطع اتصال الشبكة المطلوب لخدمة التعرف على الكلام."
                SpeechRecognizer.ERROR_NO_MATCH -> "لم يتم التعرف على كلام عربي واضح؛ حاول التحدث بوضوح."
                SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "انتهت مهلة الانتظار دون رصد كلام."
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "صلاحية الميكروفون غير ممنوحة."
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "محرك التعرف الصوتي مشغول حالياً."
                else -> "حدث خطأ في التعرف على الصوت (رمز $errorCode)."
            }
        }
    }
}
