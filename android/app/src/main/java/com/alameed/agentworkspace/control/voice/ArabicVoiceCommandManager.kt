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
    IDLE("الميكروفون متوقف (بانتظار أمرك اليدوي)"),
    LISTENING("جاري الاستماع الآن للأمر العربي..."),
    PROCESSING("جاري معالجة النص الصوتي..."),
    ERROR("تعذر إتمام التعرف الصوتي"),
}

data class VoiceCommandUiState(
    val status: VoiceMicStatus = VoiceMicStatus.IDLE,
    val isRecognitionAvailable: Boolean = true,
    val partialTranscript: String = "",
    val lastTranscript: String = "",
    val errorArabic: String? = null,
)

/**
 * Official Android SpeechRecognizer wrapper for Arabic voice commands.
 * - Never listens in background without user action.
 * - Never saves audio recordings to disk.
 * - Passes recognized text to the command pipeline (never executes directly).
 */
class ArabicVoiceCommandManager(
    private val context: Context,
    private val permissionInspector: RealPermissionInspector,
    private val killSwitchController: KillSwitchController,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null

    private val _state = MutableStateFlow(
        VoiceCommandUiState(
            isRecognitionAvailable = SpeechRecognizer.isRecognitionAvailable(context),
        ),
    )
    val state: StateFlow<VoiceCommandUiState> = _state.asStateFlow()

    init {
        killSwitchController.registerOnStopListener {
            stopListeningManually()
        }
    }

    fun startListeningManually(onFinalTranscript: (String) -> Unit) {
        if (killSwitchController.isActive) {
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                errorArabic = "الاستماع الصوتي متوقف لأن Kill Switch مفعّل.",
            )
            return
        }

        val micStatus = permissionInspector.inspect(PermissionTarget.RUNTIME_MICROPHONE)
        if (micStatus.status != RealPermissionStatus.GRANTED) {
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                errorArabic = "يلزم منح صلاحية الميكروفون يدوياً أولاً من شاشة الصلاحيات.",
            )
            return
        }

        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            _state.value = _state.value.copy(
                status = VoiceMicStatus.ERROR,
                isRecognitionAvailable = false,
                errorArabic = "خدمة التعرف على الكلام (SpeechRecognizer) غير متوفرة على هذا الجهاز.",
            )
            return
        }

        mainHandler.post {
            recognizer?.destroy()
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
                        _state.value = _state.value.copy(
                            status = VoiceMicStatus.ERROR,
                            errorArabic = mapSpeechErrorArabic(error),
                        )
                    }

                    override fun onResults(results: Bundle?) {
                        val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        val text = matches?.firstOrNull()?.trim().orEmpty()
                        if (text.isBlank()) {
                            _state.value = _state.value.copy(
                                status = VoiceMicStatus.ERROR,
                                errorArabic = "لم يُلتقط نص واضح باللغة العربية.",
                            )
                            return
                        }
                        _state.value = _state.value.copy(
                            status = VoiceMicStatus.IDLE,
                            partialTranscript = "",
                            lastTranscript = text,
                            errorArabic = null,
                        )
                        onFinalTranscript(text)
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

    fun stopListeningManually() {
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
