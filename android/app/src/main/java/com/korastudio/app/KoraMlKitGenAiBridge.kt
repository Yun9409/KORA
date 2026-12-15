package com.korastudio.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer as AndroidSpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import androidx.core.content.ContextCompat
import com.google.mlkit.genai.agent.Agent
import com.google.mlkit.genai.agent.AgentCompactionConfig
import com.google.mlkit.genai.agent.AgentEvent
import com.google.mlkit.genai.agent.AgentRunner
import com.google.mlkit.genai.common.DownloadCallback
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.ExperimentalGenAiApi
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.FeatureStatusResult
import com.google.mlkit.genai.common.FunctionArgValue
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.common.StreamingCallback
import com.google.mlkit.genai.common.audio.AudioSource
import com.google.mlkit.genai.embedding.Content as EmbeddingContent
import com.google.mlkit.genai.embedding.EmbeddingGeneration
import com.google.mlkit.genai.embedding.EmbeddingModel
import com.google.mlkit.genai.embedding.EmbeddingOptions
import com.google.mlkit.genai.embedding.EmbeddingRequest
import com.google.mlkit.genai.embedding.ImagePart as EmbeddingImagePart
import com.google.mlkit.genai.embedding.Modality
import com.google.mlkit.genai.embedding.Part as EmbeddingPart
import com.google.mlkit.genai.embedding.TaskConfig
import com.google.mlkit.genai.embedding.TextPart as EmbeddingTextPart
import com.google.mlkit.genai.imagedescription.ImageDescriber
import com.google.mlkit.genai.imagedescription.ImageDescriberOptions
import com.google.mlkit.genai.imagedescription.ImageDescription
import com.google.mlkit.genai.imagedescription.ImageDescriptionRequest
import com.google.mlkit.genai.prompt.Content
import com.google.mlkit.genai.prompt.Feature
import com.google.mlkit.genai.prompt.FunctionCallPart
import com.google.mlkit.genai.prompt.FunctionResponsePart
import com.google.mlkit.genai.prompt.GenerateContentRequest
import com.google.mlkit.genai.prompt.SystemInstruction
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures
import com.google.mlkit.genai.proofreading.Proofreader
import com.google.mlkit.genai.proofreading.ProofreaderOptions
import com.google.mlkit.genai.proofreading.Proofreading
import com.google.mlkit.genai.proofreading.ProofreadingRequest
import com.google.mlkit.genai.rewriting.Rewriter
import com.google.mlkit.genai.rewriting.RewriterOptions
import com.google.mlkit.genai.rewriting.Rewriting
import com.google.mlkit.genai.rewriting.RewritingRequest
import com.google.mlkit.genai.schema.tools.FunctionDeclaration
import com.google.mlkit.genai.schema.tools.FunctionSchema
import com.google.mlkit.genai.schema.tools.FunctionType
import com.google.mlkit.genai.speechrecognition.SpeechRecognition
import com.google.mlkit.genai.speechrecognition.SpeechRecognizer
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerOptions
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerRequest
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerResponse
import com.google.mlkit.genai.speechtranslation.SpeechTranslation
import com.google.mlkit.genai.speechtranslation.SpeechTranslator
import com.google.mlkit.genai.speechtranslation.SpeechTranslatorOptions
import com.google.mlkit.genai.speechtranslation.SpeechTranslatorRequest
import com.google.mlkit.genai.speechtranslation.SpeechTranslatorResponse
import com.google.mlkit.genai.speechtranslation.TranslationAudio
import com.google.mlkit.genai.summarization.Summarization
import com.google.mlkit.genai.summarization.SummarizationRequest
import com.google.mlkit.genai.summarization.Summarizer
import com.google.mlkit.genai.summarization.SummarizerOptions
import com.google.mlkit.genai.texttospeech.SpeechSynthesis
import com.google.mlkit.genai.texttospeech.SpeechSynthesizer
import com.google.mlkit.genai.texttospeech.SpeechSynthesizerOptions
import com.google.mlkit.genai.texttospeech.SpeechSynthesizerRequest
import com.google.mlkit.genai.texttospeech.SpeechSynthesizerResponse
import com.google.mlkit.genai.texttospeech.VoiceInfo
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Unified Kotlin bridge for Android ML Kit GenAI APIs.
 */
internal class KoraMlKitGenAiBridge(
    private val context: Context,
    private val aiCoreBridge: KoraAiCoreBridge
) {
    class BridgeException(
        val errorCode: String,
        override val message: String,
        val retryDelaySec: Int = 0,
        cause: Throwable? = null
    ) : Exception(message, cause)

    data class FeatureCapability(
        val id: String,
        val group: String,
        val label: String,
        val status: String, // "available" | "downloadable" | "downloading" | "unavailable" | "sdk_unavailable"
        val reason: String = "",
        val errorCode: String = "",
        val loaded: Boolean = false,
        val engineMode: String = "" // "" | "native" | "device_ondevice" | "hybrid"
    )

    data class CapabilitiesSnapshot(
        val baseModelName: String?,
        val modelName: String,
        val tokenLimit: Int?,
        val supportsSystemPrompt: Boolean,
        val supportsStructuredOutput: Boolean,
        val supportsFunctionCalling: Boolean,
        val features: List<FeatureCapability>
    )

    data class TtsVoiceDescriptor(
        val voiceId: String,
        val displayName: String,
        val locale: String,
        val gender: String,
        val quality: String,
        val status: String
    )

    interface DownloadListener {
        fun onStarted(totalBytes: Long)
        fun onProgress(downloadedBytes: Long, totalBytes: Long, percent: Int)
        fun onCompleted()
        fun onFailed(errorCode: String, message: String)
    }

    interface SpeechListener {
        fun onPartial(text: String)
        fun onFinal(text: String)
        fun onAudioLevel(level: Int)
        fun onCompleted()
        fun onError(errorCode: String, message: String)
    }

    interface SpeechTranslationListener {
        fun onText(translatedText: String, localeTag: String)
        fun onAudio(audioBase64: String, localeTag: String)
        fun onCompleted()
        fun onError(errorCode: String, message: String)
    }

    interface TtsListener {
        fun onStatus(status: String)
        fun onRange(start: Int, end: Int, frame: Int)
        fun onError(errorCode: String, message: String)
    }

    interface AgentListener {
        fun onDelta(delta: String)
        fun onToolCall(name: String, argsJson: String)
        fun onToolResponse(name: String, responseJson: String)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()

    @Volatile private var speechRecognizer: SpeechRecognizer? = null
    @Volatile private var speechRecognizerMode: Int = SpeechRecognizerOptions.Mode.MODE_BASIC
    @Volatile private var speechRecognizerKey: String = ""
    @Volatile private var speechJob: Job? = null
    @Volatile private var androidSpeechRecognizer: AndroidSpeechRecognizer? = null
    @Volatile private var androidSpeechActive: Boolean = false

    @Volatile private var speechTranslator: SpeechTranslator? = null
    @Volatile private var speechTranslatorKey: String = ""
    @Volatile private var speechTranslationJob: Job? = null
    @Volatile private var speechTranslationRecorder: AudioRecord? = null

    @Volatile private var speechSynthesizer: SpeechSynthesizer? = null
    @Volatile private var speechSynthesizerLocaleTag: String = ""
    @Volatile private var androidTts: TextToSpeech? = null
    @Volatile private var ttsJob: Job? = null

    @Volatile private var imageDescriber: ImageDescriber? = null
    @Volatile private var embeddingModel: EmbeddingModel? = null
    @Volatile private var agentRunner: AgentRunner? = null
    @Volatile private var agentRunnerKey: String = ""

    private val summarizers = ConcurrentHashMap<String, Summarizer>()
    private val proofreaders = ConcurrentHashMap<String, Proofreader>()
    private val rewriters = ConcurrentHashMap<String, Rewriter>()
    private val activeDownloadJobs = ConcurrentHashMap<String, Job>()
    private val manuallyCancelledDownloads = ConcurrentHashMap.newKeySet<String>()

    // ==================== Capability Inspection ====================

    @OptIn(ExperimentalGenAiApi::class)
    fun checkAllCapabilities(): CapabilitiesSnapshot {
        val promptInfo = aiCoreBridge.checkStatus()
        val promptFeatures = if (promptInfo.status == "available") {
            aiCoreBridge.getAvailableFeaturesBestEffort()
        } else {
            emptyList()
        }
        val supportsStructuredOutput = promptFeatures.contains(Feature.STRUCTURED_OUTPUT)
        val supportsFunctionCalling = promptFeatures.contains(Feature.FUNCTION_CALLING)

        val promptCap = FeatureCapability(
            id = "prompt",
            group = "generation",
            label = "Prompt (커스텀 생성)",
            status = promptInfo.status,
            reason = promptInfo.reason ?: "",
            errorCode = promptInfo.errorCode ?: "",
            loaded = promptInfo.loaded
        )

        val agentCap = FeatureCapability(
            id = "agent",
            group = "generation",
            label = "AgentRunner (에이전트 · 도구)",
            status = promptInfo.status,
            reason = if (promptInfo.status == "available") {
                if (supportsFunctionCalling) {
                    "네이티브 Function Calling 및 AgentRunner 세션 지원"
                } else {
                    "AgentRunner 세션 및 프롬프트 도구 브릿지 지원"
                }
            } else {
                promptInfo.reason ?: "AICore 기반 필요"
            },
            errorCode = promptInfo.errorCode ?: "",
            loaded = agentRunner != null
        )

        val sttCap = checkSpeechRecognitionCapability()
        val speechTranslationCap = checkSpeechTranslationCapability()
        val ttsCap = checkTtsCapability(Locale.getDefault())
        val imgDescCap = checkImageDescriptionCapability()
        val sumCap = checkSummarizationCapability()
        val proofCap = checkProofreadingCapability()
        val rewriteCap = checkRewritingCapability()
        val embedCap = checkEmbeddingCapability()

        return CapabilitiesSnapshot(
            baseModelName = promptInfo.baseModelName,
            modelName = promptInfo.modelName ?: "Gemini Nano",
            tokenLimit = promptInfo.tokenLimit,
            supportsSystemPrompt = promptInfo.supportsSystemPrompt,
            supportsStructuredOutput = supportsStructuredOutput,
            supportsFunctionCalling = supportsFunctionCalling,
            features = listOf(
                promptCap,
                agentCap,
                sttCap,
                speechTranslationCap,
                ttsCap,
                imgDescCap,
                sumCap,
                proofCap,
                rewriteCap,
                embedCap
            )
        )
    }

    private fun isAndroidSpeechRecognizerAvailable(): Pair<Boolean, Boolean> {
        val onDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            runCatching { AndroidSpeechRecognizer.isOnDeviceRecognitionAvailable(context) }.getOrDefault(false)
        val standard = runCatching { AndroidSpeechRecognizer.isRecognitionAvailable(context) }.getOrDefault(false)
        return Pair(onDevice, onDevice || standard)
    }

    private fun buildAndroidSpeechFallbackCapability(loc: Locale, onDeviceApi: Boolean): FeatureCapability {
        return FeatureCapability(
            id = "speech_recognition",
            group = "audio",
            label = "Speech Recognition (음성 인식)",
            status = "available",
            reason = if (onDeviceApi) {
                "Android 기본 온디바이스 음성 인식 엔진 사용 가능 (${loc.toLanguageTag()} · 오프라인 우선)"
            } else {
                "Android 기본 음성 인식 엔진 폴백 사용 가능 (${loc.toLanguageTag()} · EXTRA_PREFER_OFFLINE)"
            },
            errorCode = "",
            loaded = speechRecognizer != null || androidSpeechActive,
            engineMode = "device_ondevice"
        )
    }

    private fun checkSpeechRecognitionCapability(): FeatureCapability {
        val loc = Locale.getDefault()
        val (hasOnDeviceAndroidStt, hasAnyAndroidStt) = isAndroidSpeechRecognizerAvailable()
        return try {
            val basicClient = getOrCreateSpeechRecognizer(loc, SpeechRecognizerOptions.Mode.MODE_BASIC)
            val basicStatus = runBlocking { withTimeout(8_000L) { basicClient.checkStatus() } }
            if (basicStatus == FeatureStatus.AVAILABLE) {
                return FeatureCapability(
                    id = "speech_recognition",
                    group = "audio",
                    label = "Speech Recognition (음성 인식)",
                    status = "available",
                    reason = "ML Kit ASR (Basic · ${loc.toLanguageTag()}) 온디바이스 음성 인식 사용 가능",
                    errorCode = "",
                    loaded = speechRecognizer != null,
                    engineMode = "native"
                )
            }
            val advClient = getOrCreateSpeechRecognizer(loc, SpeechRecognizerOptions.Mode.MODE_ADVANCED)
            val advStatus = runBlocking { withTimeout(8_000L) { advClient.checkStatus() } }
            if (advStatus == FeatureStatus.AVAILABLE) {
                return FeatureCapability(
                    id = "speech_recognition",
                    group = "audio",
                    label = "Speech Recognition (음성 인식)",
                    status = "available",
                    reason = "ML Kit ASR (Advanced · ${loc.toLanguageTag()}) 온디바이스 음성 인식 사용 가능",
                    errorCode = "",
                    loaded = speechRecognizer != null,
                    engineMode = "native"
                )
            }
            if (hasAnyAndroidStt) {
                return buildAndroidSpeechFallbackCapability(loc, hasOnDeviceAndroidStt)
            }
            val effectiveStatus = if (basicStatus != FeatureStatus.UNAVAILABLE) basicStatus else advStatus
            FeatureCapability(
                id = "speech_recognition",
                group = "audio",
                label = "Speech Recognition (음성 인식)",
                status = mapFeatureStatus(effectiveStatus),
                reason = "Basic=${featureStatusTag(basicStatus)} / Advanced=${featureStatusTag(advStatus)} · ${statusReason(effectiveStatus, "음성 인식")}",
                errorCode = if (effectiveStatus == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = speechRecognizer != null,
                engineMode = "native"
            )
        } catch (t: Throwable) {
            if (hasAnyAndroidStt) {
                return buildAndroidSpeechFallbackCapability(loc, hasOnDeviceAndroidStt)
            }
            val mapped = mapAnyException(t, "음성 인식 상태 확인 실패")
            FeatureCapability(
                id = "speech_recognition",
                group = "audio",
                label = "Speech Recognition (음성 인식)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = speechRecognizer != null
            )
        }
    }

    private fun buildHybridSpeechTranslationCapability(srcLoc: Locale, dstLoc: Locale): FeatureCapability {
        return FeatureCapability(
            id = "speech_translation",
            group = "audio",
            label = "Speech Translation (실시간 음성 번역)",
            status = "available",
            reason = "음성 인식(STT) + 활성 AI Core/LLM 온디바이스 하이브리드 번역 파이프라인 (${srcLoc.toLanguageTag()}→${dstLoc.toLanguageTag()})",
            errorCode = "",
            loaded = speechTranslator != null || androidSpeechActive,
            engineMode = "hybrid"
        )
    }

    private fun checkSpeechTranslationCapability(): FeatureCapability {
        val (srcLoc, dstLoc) = defaultSpeechTranslationLocales()
        val (_, hasAnyAndroidStt) = isAndroidSpeechRecognizerAvailable()
        return try {
            val primaryClient = getOrCreateSpeechTranslator(srcLoc, dstLoc)
            val status = runBlocking { withTimeout(8_000L) { primaryClient.checkStatus() } }
            if (status == FeatureStatus.AVAILABLE) {
                return FeatureCapability(
                    id = "speech_translation",
                    group = "audio",
                    label = "Speech Translation (실시간 음성 번역)",
                    status = "available",
                    reason = "실시간 온디바이스 음성 번역(${srcLoc.toLanguageTag()}→${dstLoc.toLanguageTag()}) 사용 가능",
                    errorCode = "",
                    loaded = speechTranslator != null,
                    engineMode = "native"
                )
            }
            val fallbackClient = getOrCreateSpeechTranslator(Locale.US, Locale.JAPAN)
            val fallbackStatus = runBlocking { withTimeout(8_000L) { fallbackClient.checkStatus() } }
            if (fallbackStatus == FeatureStatus.AVAILABLE) {
                return FeatureCapability(
                    id = "speech_translation",
                    group = "audio",
                    label = "Speech Translation (실시간 음성 번역)",
                    status = "available",
                    reason = "실시간 온디바이스 음성 번역(en-US→ja-JP) 사용 가능",
                    errorCode = "",
                    loaded = speechTranslator != null,
                    engineMode = "native"
                )
            }
            if (hasAnyAndroidStt || checkSpeechRecognitionCapability().status == "available") {
                return buildHybridSpeechTranslationCapability(srcLoc, dstLoc)
            }
            val effectiveStatus = if (status != FeatureStatus.UNAVAILABLE) status else fallbackStatus
            FeatureCapability(
                id = "speech_translation",
                group = "audio",
                label = "Speech Translation (실시간 음성 번역)",
                status = mapFeatureStatus(effectiveStatus),
                reason = statusReason(effectiveStatus, "실시간 음성 번역"),
                errorCode = if (effectiveStatus == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = speechTranslator != null
            )
        } catch (t: Throwable) {
            if (hasAnyAndroidStt || checkSpeechRecognitionCapability().status == "available") {
                return buildHybridSpeechTranslationCapability(srcLoc, dstLoc)
            }
            val mapped = mapAnyException(t, "실시간 음성 번역 상태 확인 실패")
            FeatureCapability(
                id = "speech_translation",
                group = "audio",
                label = "Speech Translation (실시간 음성 번역)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = speechTranslator != null
            )
        }
    }

    private fun checkTtsCapability(locale: Locale): FeatureCapability {
        return try {
            val client = getOrCreateTtsClient(locale)
            val voices = runBlocking {
                withTimeout(8_000L) {
                    client.getSupportedVoices(locale).ifEmpty {
                        client.getSupportedVoices(Locale.US)
                    }
                }
            }
            if (voices.isEmpty()) {
                return FeatureCapability(
                    id = "text_to_speech",
                    group = "audio",
                    label = "Text to Speech (음성 합성)",
                    status = "unavailable",
                    reason = "이 기기에서 지원되는 GenAI TTS 음성 또는 Speech Services를 찾을 수 없습니다.",
                    errorCode = "UNAVAILABLE",
                    loaded = speechSynthesizer != null
                )
            }
            var chosenVoice = voices.first()
            var chosenResult = runBlocking { withTimeout(8_000L) { client.checkStatus(chosenVoice) } }
            if (chosenResult.status != FeatureStatus.AVAILABLE && voices.size > 1) {
                for (candidate in voices.drop(1).take(6)) {
                    val res = runCatching {
                        runBlocking { withTimeout(4_000L) { client.checkStatus(candidate) } }
                    }.getOrNull() ?: continue
                    val curRank = ttsStatusRank(chosenResult)
                    val nextRank = ttsStatusRank(res)
                    if (nextRank > curRank) {
                        chosenVoice = candidate
                        chosenResult = res
                        if (chosenResult.status == FeatureStatus.AVAILABLE &&
                            chosenResult.unavailableReason == FeatureStatusResult.UnavailableReason.NONE
                        ) {
                            break
                        }
                    }
                }
            }
            val effectiveUnavailable =
                chosenResult.status == FeatureStatus.UNAVAILABLE ||
                    chosenResult.unavailableReason != FeatureStatusResult.UnavailableReason.NONE
            val mappedStatus = if (effectiveUnavailable) {
                "unavailable"
            } else {
                mapFeatureStatus(chosenResult.status)
            }
            val reason = when (mappedStatus) {
                "available" -> "사용 가능한 음성 ${voices.size}개 (${chosenVoice.name})"
                "downloadable" -> "TTS 음성(${chosenVoice.name}) 모델을 다운로드할 수 있습니다."
                "downloading" -> "시스템에서 TTS 음성(${chosenVoice.name}) 다운로드가 진행 중입니다. 오래 멈춰 있으면 새로고침 후 재시도하세요."
                else -> ttsUnavailableReason(chosenResult)
            }
            FeatureCapability(
                id = "text_to_speech",
                group = "audio",
                label = "Text to Speech (음성 합성)",
                status = mappedStatus,
                reason = reason,
                errorCode = if (mappedStatus == "unavailable") "UNAVAILABLE" else "",
                loaded = speechSynthesizer != null
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "TTS 상태 확인 실패")
            FeatureCapability(
                id = "text_to_speech",
                group = "audio",
                label = "Text to Speech (음성 합성)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = speechSynthesizer != null
            )
        }
    }

    private fun ttsStatusRank(res: FeatureStatusResult): Int {
        if (res.unavailableReason != FeatureStatusResult.UnavailableReason.NONE) return 0
        return when (res.status) {
            FeatureStatus.AVAILABLE -> 4
            FeatureStatus.DOWNLOADABLE -> 3
            FeatureStatus.DOWNLOADING -> 2
            else -> 0
        }
    }

    private fun checkImageDescriptionCapability(): FeatureCapability {
        return try {
            val client = getOrCreateImageDescriber()
            val code = client.checkFeatureStatus().get(8L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            FeatureCapability(
                id = "image_description",
                group = "vision_text",
                label = "Image Description (이미지 설명)",
                status = mapFeatureStatus(code),
                reason = statusReason(code, "이미지 설명"),
                errorCode = if (code == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = imageDescriber != null
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "이미지 설명 상태 확인 실패")
            FeatureCapability(
                id = "image_description",
                group = "vision_text",
                label = "Image Description (이미지 설명)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = imageDescriber != null
            )
        }
    }

    private fun checkSummarizationCapability(): FeatureCapability {
        return try {
            val client = getOrCreateSummarizer(
                SummarizerOptions.InputType.CONVERSATION,
                SummarizerOptions.OutputType.THREE_BULLETS,
                SummarizerOptions.Language.KOREAN
            )
            val code = client.checkFeatureStatus().get(8L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            FeatureCapability(
                id = "summarization",
                group = "vision_text",
                label = "Summarization (대화 · 문서 요약)",
                status = mapFeatureStatus(code),
                reason = statusReason(code, "요약"),
                errorCode = if (code == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = summarizers.isNotEmpty()
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "요약 API 상태 확인 실패")
            FeatureCapability(
                id = "summarization",
                group = "vision_text",
                label = "Summarization (대화 · 문서 요약)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = summarizers.isNotEmpty()
            )
        }
    }

    private fun checkProofreadingCapability(): FeatureCapability {
        return try {
            val client = getOrCreateProofreader(ProofreaderOptions.InputType.KEYBOARD, ProofreaderOptions.Language.KOREAN)
            val code = client.checkFeatureStatus().get(8L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            FeatureCapability(
                id = "proofreading",
                group = "vision_text",
                label = "Proofreading (맞춤법 · 문장 교정)",
                status = mapFeatureStatus(code),
                reason = statusReason(code, "교정"),
                errorCode = if (code == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = proofreaders.isNotEmpty()
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "교정 API 상태 확인 실패")
            FeatureCapability(
                id = "proofreading",
                group = "vision_text",
                label = "Proofreading (맞춤법 · 문장 교정)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = proofreaders.isNotEmpty()
            )
        }
    }

    private fun checkRewritingCapability(): FeatureCapability {
        return try {
            val client = getOrCreateRewriter(RewriterOptions.OutputType.REPHRASE, RewriterOptions.Language.KOREAN)
            val code = client.checkFeatureStatus().get(8L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            FeatureCapability(
                id = "rewriting",
                group = "vision_text",
                label = "Rewriting (어조 · 스타일 변환)",
                status = mapFeatureStatus(code),
                reason = statusReason(code, "다시 작성"),
                errorCode = if (code == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = rewriters.isNotEmpty()
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "다시 작성 API 상태 확인 실패")
            FeatureCapability(
                id = "rewriting",
                group = "vision_text",
                label = "Rewriting (어조 · 스타일 변환)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = rewriters.isNotEmpty()
            )
        }
    }

    private fun checkEmbeddingCapability(): FeatureCapability {
        return try {
            val model = getOrCreateEmbeddingModel()
                ?: return FeatureCapability(
                    id = "embedding",
                    group = "vision_text",
                    label = "Embedding API (시맨틱 벡터 검색)",
                    status = "unavailable",
                    reason = "이 기기에서 사용 가능한 AICore 임베딩 모델이 없습니다.",
                    errorCode = "UNAVAILABLE",
                    loaded = false
                )
            val code = runBlocking { withTimeout(8_000L) { model.checkStatus() } }
            val sig = runCatching { runBlocking { withTimeout(3_000L) { model.getModelSignature() } } }.getOrNull()
            FeatureCapability(
                id = "embedding",
                group = "vision_text",
                label = "Embedding API (시맨틱 벡터 검색)",
                status = mapFeatureStatus(code),
                reason = if (code == FeatureStatus.AVAILABLE && !sig.isNullOrBlank()) {
                    "임베딩 모델 준비됨 ($sig)"
                } else {
                    statusReason(code, "시맨틱 임베딩")
                },
                errorCode = if (code == FeatureStatus.UNAVAILABLE) "UNAVAILABLE" else "",
                loaded = embeddingModel != null
            )
        } catch (t: Throwable) {
            val mapped = mapAnyException(t, "임베딩 API 상태 확인 실패")
            FeatureCapability(
                id = "embedding",
                group = "vision_text",
                label = "Embedding API (시맨틱 벡터 검색)",
                status = "unavailable",
                reason = mapped.message,
                errorCode = mapped.errorCode,
                loaded = embeddingModel != null
            )
        }
    }

    // ==================== Download & Release ====================

    @Throws(BridgeException::class)
    fun downloadFeature(feature: String, listener: DownloadListener): String {
        val clean = feature.trim().lowercase(Locale.ROOT)
        if (clean == "speech_translation") {
            val (_, hasAnyAndroidStt) = isAndroidSpeechRecognizerAvailable()
            try {
                val (srcLoc, dstLoc) = defaultSpeechTranslationLocales()
                var client = getOrCreateSpeechTranslator(srcLoc, dstLoc)
                var status = runBlocking { withTimeout(10_000L) { client.checkStatus() } }
                if (status == FeatureStatus.UNAVAILABLE) {
                    val fallbackClient = getOrCreateSpeechTranslator(Locale.US, Locale.JAPAN)
                    val fallbackStatus = runBlocking { withTimeout(10_000L) { fallbackClient.checkStatus() } }
                    if (fallbackStatus != FeatureStatus.UNAVAILABLE) {
                        client = fallbackClient
                        status = fallbackStatus
                    }
                }
                if (status == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (status == FeatureStatus.UNAVAILABLE) {
                    if (hasAnyAndroidStt) {
                        listener.onCompleted()
                        return "available"
                    }
                    throw BridgeException("UNAVAILABLE", "이 기기에서 ML Kit 실시간 음성 번역을 다운로드할 수 없습니다.")
                }
                collectDownloadFlow(clean, client.download(), listener)
                val postStatus = runBlocking { withTimeout(8_000L) { client.checkStatus() } }
                if (postStatus != FeatureStatus.AVAILABLE) {
                    resetClientOnDownloadFailure(clean)
                    if (hasAnyAndroidStt) {
                        listener.onCompleted()
                        return "available"
                    }
                    throw BridgeException(
                        "DOWNLOAD_INCOMPLETE",
                        "실시간 음성 번역 모델 다운로드 미완료 [${featureStatusTag(postStatus)}] (${statusReason(postStatus, "실시간 음성 번역")})"
                    )
                }
                return "available"
            } catch (t: Throwable) {
                if (hasAnyAndroidStt) {
                    listener.onCompleted()
                    return "available"
                }
                if (t is BridgeException) throw t
                throw mapAnyException(t, "실시간 음성 번역 다운로드 실패")
            }
        }
        if (clean == "prompt" || clean == "agent") {
            aiCoreBridge.downloadModel(object : KoraAiCoreBridge.DownloadListener {
                override fun onStarted(totalBytes: Long) = listener.onStarted(totalBytes)
                override fun onProgress(downloadedBytes: Long, totalBytes: Long, percent: Int) =
                    listener.onProgress(downloadedBytes, totalBytes, percent)
                override fun onCompleted() = listener.onCompleted()
                override fun onFailed(errorCode: String, message: String) =
                    listener.onFailed(errorCode, message)
            })
            return "available"
        }

        if (clean == "speech_recognition") {
            val (_, hasAnyAndroidStt) = isAndroidSpeechRecognizerAvailable()
            try {
                val loc = Locale.getDefault()
                var modeLabel = "MODE_BASIC"
                var client = getOrCreateSpeechRecognizer(loc, SpeechRecognizerOptions.Mode.MODE_BASIC)
                var status = runBlocking { withTimeout(10_000L) { client.checkStatus() } }
                if (status == FeatureStatus.UNAVAILABLE) {
                    modeLabel = "MODE_ADVANCED"
                    client = getOrCreateSpeechRecognizer(loc, SpeechRecognizerOptions.Mode.MODE_ADVANCED)
                    status = runBlocking { withTimeout(10_000L) { client.checkStatus() } }
                }
                if (status == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (status == FeatureStatus.UNAVAILABLE) {
                    if (hasAnyAndroidStt) {
                        listener.onCompleted()
                        return "available"
                    }
                    throw BridgeException(
                        "UNAVAILABLE",
                        "이 기기에서 ML Kit 음성 인식($modeLabel, ${loc.toLanguageTag()})을 다운로드할 수 없습니다 [${featureStatusTag(status)}]."
                    )
                }
                collectDownloadFlow(clean, client.download(), listener)
                val postStatus = runBlocking { withTimeout(8_000L) { client.checkStatus() } }
                if (postStatus != FeatureStatus.AVAILABLE) {
                    resetClientOnDownloadFailure(clean)
                    if (hasAnyAndroidStt) {
                        listener.onCompleted()
                        return "available"
                    }
                    throw BridgeException(
                        "DOWNLOAD_INCOMPLETE",
                        "음성 인식 모델($modeLabel) 다운로드 미완료 [${featureStatusTag(postStatus)}] (${statusReason(postStatus, "음성 인식")})"
                    )
                }
                return "available"
            } catch (t: Throwable) {
                if (hasAnyAndroidStt) {
                    listener.onCompleted()
                    return "available"
                }
                if (t is BridgeException) throw t
                throw mapAnyException(t, "음성 인식 다운로드 실패")
            }
        }

        if (clean == "text_to_speech") {
            val loc = Locale.getDefault()
            val client = getOrCreateTtsClient(loc)
            val voices = runBlocking {
                withTimeout(8_000L) {
                    client.getSupportedVoices(loc).ifEmpty { client.getSupportedVoices(Locale.US) }
                }
            }
            if (voices.isEmpty()) {
                throw BridgeException("UNAVAILABLE", "다운로드 가능한 TTS 음성을 찾을 수 없습니다.")
            }
            var voice = voices.first()
            var st = runBlocking { withTimeout(8_000L) { client.checkStatus(voice) } }
            if (st.status != FeatureStatus.AVAILABLE && voices.size > 1) {
                for (candidate in voices.drop(1).take(6)) {
                    val res = runCatching {
                        runBlocking { withTimeout(4_000L) { client.checkStatus(candidate) } }
                    }.getOrNull() ?: continue
                    if (ttsStatusRank(res) > ttsStatusRank(st)) {
                        voice = candidate
                        st = res
                    }
                }
            }
            if (st.status == FeatureStatus.AVAILABLE &&
                st.unavailableReason == FeatureStatusResult.UnavailableReason.NONE
            ) {
                listener.onCompleted()
                return "available"
            }
            if (st.status == FeatureStatus.UNAVAILABLE ||
                st.unavailableReason != FeatureStatusResult.UnavailableReason.NONE
            ) {
                throw BridgeException("UNAVAILABLE", ttsUnavailableReason(st))
            }
            collectDownloadFlow(clean, client.download(voice), listener)
            val postSt = runBlocking { withTimeout(8_000L) { client.checkStatus(voice) } }
            if (postSt.status != FeatureStatus.AVAILABLE ||
                postSt.unavailableReason != FeatureStatusResult.UnavailableReason.NONE
            ) {
                resetClientOnDownloadFailure(clean)
                throw BridgeException("DOWNLOAD_INCOMPLETE", "TTS 음성(${voice.name}) 다운로드가 완료되지 않았습니다 (${ttsUnavailableReason(postSt)}).")
            }
            return "available"
        }

        if (clean == "embedding") {
            val model = getOrCreateEmbeddingModel()
                ?: throw BridgeException("UNAVAILABLE", "사용 가능한 임베딩 모델이 없습니다.")
            val status = runBlocking { withTimeout(10_000L) { model.checkStatus() } }
            if (status == FeatureStatus.AVAILABLE) {
                listener.onCompleted()
                return "available"
            }
            if (status == FeatureStatus.UNAVAILABLE) {
                throw BridgeException("UNAVAILABLE", "이 기기에서 임베딩 모델 다운로드를 지원하지 않습니다.")
            }
            collectDownloadFlow(clean, model.download(), listener)
            val postStatus = runBlocking { withTimeout(8_000L) { model.checkStatus() } }
            if (postStatus != FeatureStatus.AVAILABLE) {
                resetClientOnDownloadFailure(clean)
                throw BridgeException(
                    "DOWNLOAD_INCOMPLETE",
                    "임베딩 모델 다운로드 미완료 [${featureStatusTag(postStatus)}] (${statusReason(postStatus, "시맨틱 임베딩")})"
                )
            }
            return "available"
        }

        val callback = createDownloadCallback(listener)
        when (clean) {
            "image_description" -> {
                val client = getOrCreateImageDescriber()
                val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
                if (st == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (st == FeatureStatus.UNAVAILABLE) {
                    throw BridgeException("UNAVAILABLE", "이 기기에서 이미지 설명 모델을 사용할 수 없습니다.")
                }
                client.downloadFeature(callback).get(15L, TimeUnit.MINUTES)
                return "available"
            }
            "summarization" -> {
                val client = getOrCreateSummarizer(
                    SummarizerOptions.InputType.CONVERSATION,
                    SummarizerOptions.OutputType.THREE_BULLETS,
                    SummarizerOptions.Language.KOREAN
                )
                val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
                if (st == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (st == FeatureStatus.UNAVAILABLE) {
                    throw BridgeException("UNAVAILABLE", "이 기기에서 요약 모델을 사용할 수 없습니다.")
                }
                client.downloadFeature(callback).get(15L, TimeUnit.MINUTES)
                return "available"
            }
            "proofreading" -> {
                val client = getOrCreateProofreader(ProofreaderOptions.InputType.KEYBOARD, ProofreaderOptions.Language.KOREAN)
                val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
                if (st == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (st == FeatureStatus.UNAVAILABLE) {
                    throw BridgeException("UNAVAILABLE", "이 기기에서 교정 모델을 사용할 수 없습니다.")
                }
                client.downloadFeature(callback).get(15L, TimeUnit.MINUTES)
                return "available"
            }
            "rewriting" -> {
                val client = getOrCreateRewriter(RewriterOptions.OutputType.REPHRASE, RewriterOptions.Language.KOREAN)
                val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
                if (st == FeatureStatus.AVAILABLE) {
                    listener.onCompleted()
                    return "available"
                }
                if (st == FeatureStatus.UNAVAILABLE) {
                    throw BridgeException("UNAVAILABLE", "이 기기에서 다시 작성 모델을 사용할 수 없습니다.")
                }
                client.downloadFeature(callback).get(15L, TimeUnit.MINUTES)
                return "available"
            }
            else -> throw BridgeException("REQUEST_PROCESSING_ERROR", "알 수 없는 ML Kit 기능입니다: $feature")
        }
    }

    fun releaseFeature(feature: String?): List<String> {
        val clean = (feature ?: "all").trim().lowercase(Locale.ROOT)
        val released = mutableListOf<String>()
        val all = clean.isEmpty() || clean == "all"

        if (all || clean == "agent") {
            synchronized(lock) {
                agentRunner?.let {
                    runCatching { it.close() }
                    agentRunner = null
                    agentRunnerKey = ""
                    released.add("agent")
                }
            }
        }
        if (all || clean == "prompt") {
            if (aiCoreBridge.unload()) {
                released.add("prompt")
            }
        }
        if (all || clean == "speech_recognition") {
            stopSpeechRecognition()
            synchronized(lock) {
                speechRecognizer?.let {
                    runCatching { it.close() }
                    speechRecognizer = null
                    released.add("speech_recognition")
                }
            }
        }
        if (all || clean == "speech_translation") {
            stopSpeechTranslation()
            synchronized(lock) {
                speechTranslator?.let {
                    runCatching { it.close() }
                    speechTranslator = null
                    speechTranslatorKey = ""
                    released.add("speech_translation")
                }
            }
        }
        if (all || clean == "text_to_speech") {
            stopTts()
            synchronized(lock) {
                var ttsReleased = false
                androidTts?.let {
                    runCatching { it.shutdown() }
                    androidTts = null
                    ttsReleased = true
                }
                speechSynthesizer?.let {
                    runCatching { it.close() }
                    speechSynthesizer = null
                    speechSynthesizerLocaleTag = ""
                    ttsReleased = true
                }
                if (ttsReleased) {
                    released.add("text_to_speech")
                }
            }
        }
        if (all || clean == "image_description") {
            synchronized(lock) {
                imageDescriber?.let {
                    runCatching { it.close() }
                    imageDescriber = null
                    released.add("image_description")
                }
            }
        }
        if (all || clean == "summarization") {
            if (summarizers.isNotEmpty()) {
                summarizers.values.forEach { runCatching { it.close() } }
                summarizers.clear()
                released.add("summarization")
            }
        }
        if (all || clean == "proofreading") {
            if (proofreaders.isNotEmpty()) {
                proofreaders.values.forEach { runCatching { it.close() } }
                proofreaders.clear()
                released.add("proofreading")
            }
        }
        if (all || clean == "rewriting") {
            if (rewriters.isNotEmpty()) {
                rewriters.values.forEach { runCatching { it.close() } }
                rewriters.clear()
                released.add("rewriting")
            }
        }
        if (all || clean == "embedding") {
            synchronized(lock) {
                embeddingModel?.let {
                    runCatching { it.close() }
                    embeddingModel = null
                    released.add("embedding")
                }
            }
        }
        return released
    }

    // ==================== 1. AgentRunner & Tool Calling ====================

    data class AgentTurnResult(
        val text: String,
        val toolCallsJson: JSONArray,
        val usedNativeTools: Boolean,
        val sessionId: String
    )

    fun resetAgentSession(sessionId: String) {
        val clean = KoraAiCoreBridge.sanitizeSessionIdOrNull(sessionId) ?: return
        runCatching {
            agentRunner?.let { runner ->
                runBlocking { withTimeout(5_000L) { runner.deleteSession(clean) } }
            }
        }
        aiCoreBridge.clearSessionTurnState(clean)
    }

    @OptIn(ExperimentalGenAiApi::class)
    @Throws(BridgeException::class)
    fun runAgentTurn(
        sessionId: String,
        systemInstruction: String,
        userMessage: String,
        toolsArr: JSONArray?,
        toolResultsArr: JSONArray?,
        temperature: Double,
        topK: Int,
        maxOutputTokens: Int,
        listener: AgentListener
    ): AgentTurnResult {
        val statusInfo = aiCoreBridge.checkStatus()
        if (statusInfo.status != "available") {
            throw BridgeException("UNAVAILABLE", statusInfo.reason ?: "Android AICore를 사용할 수 없습니다.")
        }

        val cleanSession = KoraAiCoreBridge.sanitizeSessionId(sessionId, "kora-agent-default")
        val cleanSys = systemInstruction.trim().ifEmpty { "You are a helpful on-device assistant." }

        // Path A: Native AgentRunner session when no dynamic JS tool schemas are requested
        if ((toolsArr == null || toolsArr.length() == 0) && (toolResultsArr == null || toolResultsArr.length() == 0)) {
            val runner = getOrCreateAgentRunner(
                instructions = cleanSys,
                temperature = temperature.toFloat().coerceIn(0f, 1.5f),
                topK = topK.coerceIn(1, 128),
                maxOutputTokens = maxOutputTokens.coerceIn(128, 4096)
            )
            val session = runner.getOrCreateSession(cleanSession)
            val content = Content.Builder().role(Content.Role.USER).text(userMessage).build()
            val out = StringBuilder()
            val callsOut = JSONArray()
            try {
                runBlocking {
                    withTimeout(120_000L) {
                        session.runAsync(content).collect { event ->
                            when (event) {
                                is AgentEvent.TextMessage -> {
                                    if (event.text.isNotEmpty()) {
                                        out.append(event.text)
                                        listener.onDelta(event.text)
                                    }
                                }
                                is AgentEvent.FunctionCall -> {
                                    val argsObj = JSONObject(event.args.mapValues { it.value?.toString() ?: "" })
                                    callsOut.put(JSONObject().apply {
                                        put("name", event.name)
                                        put("args", argsObj)
                                    })
                                    listener.onToolCall(event.name, argsObj.toString())
                                }
                                is AgentEvent.FunctionResponse -> {
                                    val respObj = JSONObject(event.response.mapValues { it.value?.toString() ?: "" })
                                    listener.onToolResponse(event.name, respObj.toString())
                                }
                                else -> {}
                            }
                        }
                    }
                }
                return AgentTurnResult(
                    text = out.toString(),
                    toolCallsJson = callsOut,
                    usedNativeTools = false,
                    sessionId = cleanSession
                )
            } catch (t: Throwable) {
                throw mapAnyException(t, "AgentRunner 실행 오류")
            }
        }

        // Path B: Dynamic JS tool bridge using Prompt FunctionCalling (when supported) or structured prompt tool bridge
        val availableFeatures = aiCoreBridge.getAvailableFeaturesBestEffort()
        val supportsNativeFn = availableFeatures.contains(Feature.FUNCTION_CALLING)
        val model = aiCoreBridge.getOrCreateModel()
            ?: throw BridgeException("UNAVAILABLE", "AICore GenerativeModel 초기화 실패")
        val futures = GenerativeModelFutures.from(model)

        if (supportsNativeFn && toolsArr != null && toolsArr.length() > 0) {
            val declarations = parseFunctionDeclarations(toolsArr)
            val contents = mutableListOf<Content>()
            if (toolResultsArr != null && toolResultsArr.length() > 0) {
                val cb = Content.Builder().role(Content.Role.USER)
                for (i in 0 until toolResultsArr.length()) {
                    val item = toolResultsArr.optJSONObject(i) ?: continue
                    val callId = item.optString("id", "call_$i")
                    val name = item.optString("name", "")
                    val resultObj = item.optJSONObject("response") ?: JSONObject().put("result", item.optString("result", ""))
                    if (name.isBlank()) continue
                    val map = jsonObjectToMap(resultObj)
                    cb.addPart(FunctionResponsePart.create(callId, name, map))
                }
                if (userMessage.isNotBlank()) {
                    cb.text(userMessage)
                }
                contents.add(cb.build())
            } else {
                contents.add(Content.Builder().role(Content.Role.USER).text(userMessage).build())
            }

            val reqBuilder = GenerateContentRequest.Builder(contents)
            if (cleanSys.isNotEmpty() && statusInfo.supportsSystemPrompt) {
                reqBuilder.systemInstruction = SystemInstruction(cleanSys)
            }
            reqBuilder.setTools(declarations)
            reqBuilder.sessionId = cleanSession
            reqBuilder.enableSessionCacheWrite = true
            reqBuilder.temperature = temperature.toFloat().coerceIn(0f, 1.5f)
            reqBuilder.topK = topK.coerceIn(1, 128)
            reqBuilder.maxOutputTokens = maxOutputTokens.coerceIn(128, 4096)

            return try {
                val resp = futures.generateContent(reqBuilder.build()).get(120L, TimeUnit.SECONDS)
                val firstCand = resp?.candidates?.firstOrNull()
                val text = firstCand?.text ?: ""
                if (text.isNotEmpty()) listener.onDelta(text)
                val callsArr = JSONArray()
                firstCand?.functionCalls?.forEach { fc ->
                    val argsJson = functionArgsToJson(fc.arguments)
                    callsArr.put(JSONObject().apply {
                        put("id", fc.id)
                        put("name", fc.name)
                        put("args", argsJson)
                    })
                    listener.onToolCall(fc.name, argsJson.toString())
                }
                AgentTurnResult(text = text, toolCallsJson = callsArr, usedNativeTools = true, sessionId = cleanSession)
            } catch (t: Throwable) {
                throw mapAnyException(t, "네이티브 도구 호출 오류")
            }
        }

        // Fallback structured prompt tool bridge when device does not advertise Feature.FUNCTION_CALLING
        val toolSpecSb = StringBuilder()
        if (toolsArr != null && toolsArr.length() > 0) {
            toolSpecSb.append("Available tools (respond ONLY with JSON {\"tool_call\":{\"name\":\"...\",\"args\":{...}}} if a tool is needed, otherwise answer normally):\n")
            for (i in 0 until toolsArr.length()) {
                val t = toolsArr.optJSONObject(i) ?: continue
                toolSpecSb.append("- ").append(t.optString("name")).append(": ").append(t.optString("description")).append('\n')
            }
        }
        val promptContent = buildString {
            if (userMessage.isNotBlank()) append(userMessage)
            if (toolResultsArr != null && toolResultsArr.length() > 0) {
                append("\n\n[Tool Results]\n")
                append(toolResultsArr.toString())
            }
        }
        val sys = listOf(cleanSys, toolSpecSb.toString().trim()).filter { it.isNotEmpty() }.joinToString("\n\n")
        val msgArr = com.getcapacitor.JSArray().apply {
            put(JSONObject().apply {
                put("role", "user")
                put("content", promptContent)
            })
        }
        val genRes = aiCoreBridge.generateStream(
            sys,
            msgArr,
            temperature,
            topK,
            0.95,
            -1,
            maxOutputTokens,
            cleanSession,
            true,
            false,
            null,
            object : KoraAiCoreBridge.StreamListener {
                override fun onDelta(delta: String) = listener.onDelta(delta)
                override fun onThought(thought: String) {}
            }
        )
        return AgentTurnResult(
            text = genRes.text ?: "",
            toolCallsJson = JSONArray(),
            usedNativeTools = false,
            sessionId = cleanSession
        )
    }

    // ==================== 2. Speech Recognition (STT) ====================

    @Throws(BridgeException::class)
    fun startSpeechRecognition(localeTag: String?, preferAdvanced: Boolean, listener: SpeechListener) {
        stopSpeechRecognition()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw BridgeException("PERMISSION_DENIED", "마이크(RECORD_AUDIO) 권한이 필요합니다.")
        }
        val loc = parseLocale(localeTag)
        val initialMode = if (preferAdvanced) SpeechRecognizerOptions.Mode.MODE_ADVANCED else SpeechRecognizerOptions.Mode.MODE_BASIC
        val fallbackMode = if (preferAdvanced) SpeechRecognizerOptions.Mode.MODE_BASIC else SpeechRecognizerOptions.Mode.MODE_ADVANCED
        var mlKitClient: SpeechRecognizer? = null
        var mlKitStatus = FeatureStatus.UNAVAILABLE
        try {
            var candidate = getOrCreateSpeechRecognizer(loc, initialMode)
            var status = runBlocking { withTimeout(8_000L) { candidate.checkStatus() } }
            if (status != FeatureStatus.AVAILABLE) {
                candidate = getOrCreateSpeechRecognizer(loc, fallbackMode)
                status = runBlocking { withTimeout(8_000L) { candidate.checkStatus() } }
            }
            mlKitClient = candidate
            mlKitStatus = status
        } catch (_: Throwable) {
            mlKitStatus = FeatureStatus.UNAVAILABLE
        }

        if (mlKitStatus == FeatureStatus.AVAILABLE && mlKitClient != null) {
            val activeClient = mlKitClient
            val req = SpeechRecognizerRequest.builder().apply {
                audioSource = AudioSource.fromMic()
            }.build()

            speechJob = scope.launch {
                try {
                    activeClient.startRecognition(req).collect { resp ->
                        when (resp) {
                            is SpeechRecognizerResponse.PartialTextResponse -> listener.onPartial(resp.text)
                            is SpeechRecognizerResponse.FinalTextResponse -> listener.onFinal(resp.text)
                            is SpeechRecognizerResponse.AudioLevelResponse -> listener.onAudioLevel(resp.audioLevel)
                            is SpeechRecognizerResponse.CompletedResponse -> listener.onCompleted()
                            is SpeechRecognizerResponse.ErrorResponse -> {
                                val mapped = mapAnyException(resp.e, "음성 인식 오류")
                                listener.onError(mapped.errorCode, mapped.message)
                            }
                        }
                    }
                } catch (_: CancellationException) {
                    // normal stop
                } catch (t: Throwable) {
                    val mapped = mapAnyException(t, "음성 인식 중 오류가 발생했습니다")
                    listener.onError(mapped.errorCode, mapped.message)
                }
            }
            return
        }

        val (hasOnDeviceAndroidStt, hasAnyAndroidStt) = isAndroidSpeechRecognizerAvailable()
        if (!hasAnyAndroidStt) {
            val msg = when (mlKitStatus) {
                FeatureStatus.DOWNLOADABLE -> "음성 인식 모델 다운로드가 필요합니다 [${featureStatusTag(mlKitStatus)}]. [AI Core]에서 다운로드해 주세요."
                FeatureStatus.DOWNLOADING -> "음성 인식 모델이 현재 다운로드 중입니다 [${featureStatusTag(mlKitStatus)}]."
                else -> "이 기기에서는 ML Kit 및 Android 기본 음성 인식(${loc.toLanguageTag()})을 사용할 수 없습니다."
            }
            throw BridgeException("UNAVAILABLE", msg)
        }

        startAndroidOnDeviceSpeechRecognition(loc, listener, preferOnDeviceApi = hasOnDeviceAndroidStt)
    }

    private fun startAndroidOnDeviceSpeechRecognition(
        loc: Locale,
        listener: SpeechListener,
        preferOnDeviceApi: Boolean
    ) {
        val initLatch = CountDownLatch(1)
        val initError = AtomicReference<BridgeException?>(null)

        mainHandler.post {
            try {
                destroyAndroidSpeechRecognizerOnMain()
                val useOnDevice = preferOnDeviceApi &&
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    runCatching { AndroidSpeechRecognizer.isOnDeviceRecognitionAvailable(context) }.getOrDefault(false)
                val recognizer = if (useOnDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    AndroidSpeechRecognizer.createOnDeviceSpeechRecognizer(context)
                } else {
                    AndroidSpeechRecognizer.createSpeechRecognizer(context)
                }
                androidSpeechRecognizer = recognizer
                androidSpeechActive = true

                var receivedPartial = false
                var retriedStandard = false

                recognizer.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rmsdB: Float) {
                        val normalized = (((rmsdB + 2f) / 12f) * 100f).roundToInt().coerceIn(0, 100)
                        listener.onAudioLevel(normalized)
                    }
                    override fun onBufferReceived(buffer: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onPartialResults(partialResults: Bundle?) {
                        val text = partialResults
                            ?.getStringArrayList(AndroidSpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                        if (text.isNotEmpty()) {
                            receivedPartial = true
                            listener.onPartial(text)
                        }
                    }
                    override fun onResults(results: Bundle?) {
                        val text = results
                            ?.getStringArrayList(AndroidSpeechRecognizer.RESULTS_RECOGNITION)
                            ?.firstOrNull()
                            ?.trim()
                            .orEmpty()
                        destroyAndroidSpeechRecognizerOnMain()
                        if (text.isNotEmpty()) {
                            listener.onFinal(text)
                        }
                        listener.onCompleted()
                    }
                    override fun onError(error: Int) {
                        val canRetryWithStandard = useOnDevice &&
                            !receivedPartial &&
                            !retriedStandard &&
                            (error == AndroidSpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                                error == AndroidSpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                                error == AndroidSpeechRecognizer.ERROR_SERVER_DISCONNECTED ||
                                error == AndroidSpeechRecognizer.ERROR_CLIENT) &&
                            runCatching { AndroidSpeechRecognizer.isRecognitionAvailable(context) }.getOrDefault(false)
                        if (canRetryWithStandard) {
                            retriedStandard = true
                            destroyAndroidSpeechRecognizerOnMain()
                            startAndroidOnDeviceSpeechRecognition(loc, listener, preferOnDeviceApi = false)
                            return
                        }
                        destroyAndroidSpeechRecognizerOnMain()
                        if (error == AndroidSpeechRecognizer.ERROR_NO_MATCH ||
                            error == AndroidSpeechRecognizer.ERROR_SPEECH_TIMEOUT
                        ) {
                            if (receivedPartial) {
                                listener.onCompleted()
                            } else {
                                listener.onError("NO_MATCH", "음성이 감지되지 않았습니다. 마이크에 대고 다시 말씀해 주세요.")
                            }
                            return
                        }
                        val (errCode, errMsg) = when (error) {
                            AndroidSpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                                "PERMISSION_DENIED" to "마이크 권한이 필요합니다."
                            AndroidSpeechRecognizer.ERROR_AUDIO ->
                                "AUDIO_ERROR" to "마이크 오디오 입력을 읽지 못했습니다."
                            AndroidSpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                                "BUSY" to "기기 음성 인식 엔진이 다른 작업을 처리 중입니다. 잠시 후 다시 시도해 주세요."
                            AndroidSpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
                            AndroidSpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                                "UNSUPPORTED_LANGUAGE" to "기기 오프라인 음성 인식 언어팩(${loc.toLanguageTag()})을 찾을 수 없습니다. Android 음성 설정에서 오프라인 언어를 확인해 주세요."
                            AndroidSpeechRecognizer.ERROR_NETWORK,
                            AndroidSpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                                "UNAVAILABLE" to "오프라인 음성 인식 언어팩이 없어 네트워크 연결이 필요합니다. 기기 음성 설정에서 오프라인 언어팩을 설치해 주세요."
                            else ->
                                "REQUEST_PROCESSING_ERROR" to "Android 음성 인식 오류 (코드 $error)"
                        }
                        listener.onError(errCode, errMsg)
                    }
                    override fun onEvent(eventType: Int, params: Bundle?) {}
                })

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, loc.toLanguageTag())
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, loc.toLanguageTag())
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
                }
                recognizer.startListening(intent)
            } catch (t: Throwable) {
                destroyAndroidSpeechRecognizerOnMain()
                initError.set(mapAnyException(t, "Android 온디바이스 음성 인식 시작 실패"))
            } finally {
                initLatch.countDown()
            }
        }

        initLatch.await(4L, TimeUnit.SECONDS)
        initError.get()?.let { throw it }
    }

    private fun destroyAndroidSpeechRecognizerOnMain() {
        androidSpeechActive = false
        val rec = androidSpeechRecognizer
        androidSpeechRecognizer = null
        if (rec != null) {
            runCatching { rec.stopListening() }
            runCatching { rec.cancel() }
            runCatching { rec.destroy() }
        }
    }

    fun stopSpeechRecognition() {
        val job = speechJob
        speechJob = null
        job?.cancel()
        if (androidSpeechRecognizer != null || androidSpeechActive) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                destroyAndroidSpeechRecognizerOnMain()
            } else {
                mainHandler.post { destroyAndroidSpeechRecognizerOnMain() }
            }
        }
        val client = speechRecognizer ?: return
        runCatching {
            runBlocking { withTimeout(3_000L) { client.stopRecognition() } }
        }
    }

    // ==================== 2b. Speech Translation ====================

    @SuppressLint("MissingPermission")
    @Throws(BridgeException::class)
    fun startSpeechTranslation(
        sourceLocaleTag: String?,
        targetLocaleTag: String?,
        listener: SpeechTranslationListener
    ) {
        stopSpeechTranslation()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw BridgeException("PERMISSION_DENIED", "마이크(RECORD_AUDIO) 권한이 필요합니다.")
        }

        val sourceLocale = parseLocale(sourceLocaleTag)
        val rawTarget = if (targetLocaleTag.isNullOrBlank()) Locale.US else parseLocale(targetLocaleTag)
        val targetLocale = if (sourceLocale.language.equals(rawTarget.language, ignoreCase = true)) {
            if (sourceLocale.language.equals("en", ignoreCase = true)) Locale.KOREA else Locale.US
        } else {
            rawTarget
        }

        val client = getOrCreateSpeechTranslator(sourceLocale, targetLocale)
        val status = runBlocking { withTimeout(10_000L) { client.checkStatus() } }
        if (status != FeatureStatus.AVAILABLE) {
            val msg = when (status) {
                FeatureStatus.DOWNLOADABLE -> "실시간 음성 번역 모델 다운로드가 필요합니다. [설정 → ML Kit GenAI]에서 다운로드해 주세요."
                FeatureStatus.DOWNLOADING -> "실시간 음성 번역 모델이 현재 다운로드 중입니다."
                else -> "이 기기에서는 ML Kit 실시간 음성 번역(${sourceLocale.toLanguageTag()}→${targetLocale.toLanguageTag()})을 사용할 수 없습니다."
            }
            throw BridgeException("UNAVAILABLE", msg)
        }

        val sampleRate = 16_000
        val channelConfig = AudioFormat.CHANNEL_IN_MONO
        val audioFormat = AudioFormat.ENCODING_PCM_16BIT
        val chunkBytes = 3_200 // 100ms @ 16kHz 16-bit mono
        val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioFormat)
        val bufferSize = max(if (minBuf > 0) minBuf * 2 else 6_400, chunkBytes * 2)

        var recorder = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            sampleRate,
            channelConfig,
            audioFormat,
            bufferSize
        )
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { recorder.release() }
            recorder = AudioRecord(
                MediaRecorder.AudioSource.MIC,
                sampleRate,
                channelConfig,
                audioFormat,
                bufferSize
            )
        }
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { recorder.release() }
            throw BridgeException("REQUEST_PROCESSING_ERROR", "마이크 오디오 녹음 장치를 초기화할 수 없습니다.")
        }
        speechTranslationRecorder = recorder

        val audioFlow = flow {
            val buf = ByteArray(chunkBytes)
            try {
                recorder.startRecording()
                while (currentCoroutineContext().isActive) {
                    val read = recorder.read(buf, 0, buf.size)
                    if (read > 0) {
                        emit(TranslationAudio(sourceLocale, buf.copyOf(read)))
                    } else if (read < 0) {
                        break
                    }
                }
            } finally {
                runCatching {
                    if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                        recorder.stop()
                    }
                }
                runCatching { recorder.release() }
                if (speechTranslationRecorder === recorder) {
                    speechTranslationRecorder = null
                }
            }
        }.flowOn(Dispatchers.IO)

        val req = SpeechTranslatorRequest.Builder(audioFlow).build()
        speechTranslationJob = scope.launch {
            try {
                client.startTranslation(req).collect { resp ->
                    when (resp) {
                        is SpeechTranslatorResponse.Text -> {
                            listener.onText(resp.translatedText, resp.locale.toLanguageTag())
                        }
                        is SpeechTranslatorResponse.Audio -> {
                            val b64 = Base64.encodeToString(resp.audioBytes, Base64.NO_WRAP)
                            listener.onAudio(b64, resp.locale.toLanguageTag())
                        }
                        is SpeechTranslatorResponse.CompletedResponse -> {
                            listener.onCompleted()
                        }
                        is SpeechTranslatorResponse.ErrorResponse -> {
                            val mapped = mapAnyException(resp.e, "실시간 음성 번역 오류")
                            listener.onError(mapped.errorCode, mapped.message)
                        }
                    }
                }
            } catch (_: CancellationException) {
                // normal stop
            } catch (t: Throwable) {
                val mapped = mapAnyException(t, "실시간 음성 번역 중 오류가 발생했습니다")
                listener.onError(mapped.errorCode, mapped.message)
            } finally {
                val activeRec = speechTranslationRecorder
                if (activeRec === recorder) {
                    speechTranslationRecorder = null
                    runCatching {
                        if (activeRec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                            activeRec.stop()
                        }
                    }
                    runCatching { activeRec.release() }
                }
            }
        }
    }

    fun stopSpeechTranslation() {
        val job = speechTranslationJob
        speechTranslationJob = null
        val rec = speechTranslationRecorder
        speechTranslationRecorder = null
        if (rec != null) {
            runCatching {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop()
                }
            }
            runCatching { rec.release() }
        }
        job?.cancel()
        val client = speechTranslator ?: return
        runCatching {
            runBlocking { withTimeout(3_000L) { client.stopTranslation() } }
        }
    }

    // ==================== 3. Text to Speech (TTS) ====================

    private fun inferVoiceQuality(voiceName: String): String {
        val lower = voiceName.lowercase(Locale.ROOT)
        return when {
            lower.contains("local") -> "오프라인(로컬)"
            lower.contains("network") -> "네트워크 고품질"
            lower.contains("wavenet") || lower.contains("neural") || lower.contains("-x-") -> "신경망 음성"
            else -> "표준"
        }
    }

    private fun formatVoiceDisplayName(voice: VoiceInfo, index: Int): String {
        val locLabel = voice.locale.getDisplayLanguage(Locale.KOREAN).ifBlank { voice.locale.toLanguageTag() }
        val genderLabel = when (voice.gender) {
            VoiceInfo.Gender.FEMALE -> "여성"
            VoiceInfo.Gender.MALE -> "남성"
            else -> "기본"
        }
        val shortCode = voice.name
            .substringAfter("-x-", "")
            .substringBefore("-")
            .ifBlank { "#${index + 1}" }
            .uppercase(Locale.ROOT)
        return "$locLabel $genderLabel ${index + 1} ($shortCode)"
    }

    @Throws(BridgeException::class)
    fun listTtsVoices(localeTag: String?): List<TtsVoiceDescriptor> {
        val loc = if (localeTag.isNullOrBlank()) Locale.getDefault() else parseLocale(localeTag)
        val client = getOrCreateTtsClient(loc)
        val voices = runBlocking {
            withTimeout(10_000L) {
                val primary = client.getSupportedVoices(loc)
                if (primary.isNotEmpty()) primary else client.getSupportedVoices(Locale.US)
            }
        }
        return voices.mapIndexed { idx, v ->
            val stRes = runCatching {
                runBlocking { withTimeout(3_000L) { client.checkStatus(v) } }
            }.getOrNull()
            val statusStr = when {
                stRes == null -> "available"
                stRes.status == FeatureStatus.UNAVAILABLE ||
                    stRes.unavailableReason != FeatureStatusResult.UnavailableReason.NONE -> "unavailable"
                else -> mapFeatureStatus(stRes.status)
            }
            val genderStr = when (v.gender) {
                VoiceInfo.Gender.FEMALE -> "female"
                VoiceInfo.Gender.MALE -> "male"
                else -> "unknown"
            }
            TtsVoiceDescriptor(
                voiceId = v.name,
                displayName = formatVoiceDisplayName(v, idx),
                locale = v.locale.toLanguageTag(),
                gender = genderStr,
                quality = inferVoiceQuality(v.name),
                status = statusStr
            )
        }
    }

    @Throws(BridgeException::class)
    fun synthesizeTts(
        text: String,
        localeTag: String?,
        voiceName: String?,
        speechRate: Float = 1.0f,
        pitch: Float = 1.0f,
        listener: TtsListener
    ): String {
        val cleanText = text.trim()
        if (cleanText.isEmpty()) {
            throw BridgeException("REQUEST_PROCESSING_ERROR", "음성으로 읽을 텍스트가 비어 있습니다.")
        }
        stopTts()
        val loc = if (localeTag.isNullOrBlank()) Locale.getDefault() else parseLocale(localeTag)
        val client = getOrCreateTtsClient(loc)
        val voices = runBlocking {
            withTimeout(8_000L) {
                client.getSupportedVoices(loc).ifEmpty { client.getSupportedVoices(Locale.US) }
            }
        }
        if (voices.isEmpty()) {
            throw BridgeException("UNAVAILABLE", "이 기기에서 지원되는 ML Kit TTS 음성을 찾을 수 없습니다.")
        }
        val selectedVoice = if (!voiceName.isNullOrBlank()) {
            voices.firstOrNull { it.name.equals(voiceName.trim(), ignoreCase = true) } ?: voices.first()
        } else {
            voices.first()
        }
        val clampedRate = speechRate.coerceIn(0.5f, 2.0f)
        val clampedPitch = pitch.coerceIn(0.5f, 2.0f)
        val needsRateOrPitch = abs(clampedRate - 1.0f) > 0.01f || abs(clampedPitch - 1.0f) > 0.01f

        if (needsRateOrPitch) {
            if (speakWithAndroidTts(cleanText, selectedVoice.locale, selectedVoice.name, clampedRate, clampedPitch, listener)) {
                return selectedVoice.name
            }
        }

        val statusRes = runBlocking { withTimeout(8_000L) { client.checkStatus(selectedVoice) } }
        if (statusRes.status != FeatureStatus.AVAILABLE) {
            val msg = if (statusRes.status == FeatureStatus.DOWNLOADABLE) {
                "TTS 음성(${selectedVoice.name}) 다운로드가 필요합니다."
            } else if (statusRes.status == FeatureStatus.DOWNLOADING) {
                "TTS 음성(${selectedVoice.name})을 다운로드하는 중입니다."
            } else {
                ttsUnavailableReason(statusRes)
            }
            throw BridgeException("UNAVAILABLE", msg)
        }

        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = SpeechSynthesizerRequest(
            SpeechSynthesizerRequest.Input.Text(cleanText, selectedVoice),
            attrs,
            SpeechSynthesizerRequest.QueueMode.QUEUE_FLUSH
        )

        ttsJob = scope.launch {
            try {
                client.synthesize(req).collect { resp ->
                    when (resp) {
                        is SpeechSynthesizerResponse.StatusUpdate -> {
                            listener.onStatus(resp.status.name.lowercase(Locale.ROOT))
                        }
                        is SpeechSynthesizerResponse.RangeStart -> {
                            listener.onRange(resp.start, resp.end, resp.frame)
                        }
                        is SpeechSynthesizerResponse.Error -> {
                            listener.onError("TTS_${resp.errorCode}", "TTS 재생 오류 (코드 ${resp.errorCode})")
                        }
                        is SpeechSynthesizerResponse.AudioAvailable -> {
                            // Audio playback is handled directly by SpeechSynthesizer when AudioAttributes is provided
                        }
                    }
                }
            } catch (ce: CancellationException) {
                listener.onStatus("stop")
            } catch (t: Throwable) {
                val mapped = mapAnyException(t, "TTS 음성 합성 중 오류가 발생했습니다")
                listener.onError(mapped.errorCode, mapped.message)
            }
        }
        return selectedVoice.name
    }

    private fun speakWithAndroidTts(
        text: String,
        locale: Locale,
        voiceId: String,
        speechRate: Float,
        pitch: Float,
        listener: TtsListener
    ): Boolean {
        return try {
            val existing = androidTts
            val engine: TextToSpeech = if (existing != null) {
                existing
            } else {
                val initLatch = CountDownLatch(1)
                var initStatus = TextToSpeech.ERROR
                var created: TextToSpeech? = null
                created = TextToSpeech(context, { st ->
                    initStatus = st
                    initLatch.countDown()
                }, "com.google.android.tts")
                val awaited = initLatch.await(5L, TimeUnit.SECONDS)
                if (!awaited || initStatus != TextToSpeech.SUCCESS) {
                    runCatching { created.shutdown() }
                    return false
                }
                androidTts = created
                created
            }
            engine.language = locale
            val matched = engine.voices?.firstOrNull { it.name.equals(voiceId, ignoreCase = true) }
            if (matched != null) {
                engine.voice = matched
            }
            engine.setSpeechRate(speechRate)
            engine.setPitch(pitch)
            val utteranceId = "kora-tts-${System.currentTimeMillis()}"
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {
                    listener.onStatus("start")
                }

                override fun onDone(id: String?) {
                    listener.onStatus("done")
                }

                @Deprecated("Deprecated in Android API")
                override fun onError(id: String?) {
                    listener.onError("TTS_ANDROID_ERROR", "Android TTS 재생 오류")
                }

                override fun onError(id: String?, errorCode: Int) {
                    listener.onError("TTS_ANDROID_$errorCode", "Android TTS 재생 오류 (코드 $errorCode)")
                }
            })
            val params = Bundle()
            val queued = engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
            queued == TextToSpeech.SUCCESS
        } catch (_: Throwable) {
            false
        }
    }

    fun stopTts() {
        val job = ttsJob
        ttsJob = null
        job?.cancel()
        runCatching { androidTts?.stop() }
        val client = speechSynthesizer ?: return
        runCatching { client.stop() }
    }

    // ==================== 4. Image Description ====================

    @Throws(BridgeException::class)
    fun describeImage(imageInput: String): String {
        val bmp = decodeImageBitmap(imageInput, 1024)
            ?: throw BridgeException("INVALID_INPUT_IMAGE", "이미지를 디코딩할 수 없습니다.")
        try {
            val client = getOrCreateImageDescriber()
            val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            if (st != FeatureStatus.AVAILABLE) {
                throw BridgeException("UNAVAILABLE", statusReason(st, "이미지 설명"))
            }
            val req = ImageDescriptionRequest.builder(bmp).build()
            val res = client.runInference(req).get(60L, TimeUnit.SECONDS)
            return res?.description?.trim() ?: ""
        } catch (t: Throwable) {
            throw mapAnyException(t, "이미지 설명 생성 오류")
        } finally {
            if (!bmp.isRecycled) {
                runCatching { bmp.recycle() }
            }
        }
    }

    // ==================== 5. Summarization ====================

    @Throws(BridgeException::class)
    fun summarizeText(
        text: String,
        inputType: String?,
        outputType: String?,
        language: String?
    ): String {
        val clean = text.trim()
        if (clean.isEmpty()) {
            throw BridgeException("REQUEST_PROCESSING_ERROR", "요약할 텍스트가 비어 있습니다.")
        }
        val inType = if (inputType?.lowercase(Locale.ROOT) == "article") {
            SummarizerOptions.InputType.ARTICLE
        } else {
            SummarizerOptions.InputType.CONVERSATION
        }
        val outType = when (outputType?.lowercase(Locale.ROOT)) {
            "one_bullet", "1" -> SummarizerOptions.OutputType.ONE_BULLET
            "two_bullets", "2" -> SummarizerOptions.OutputType.TWO_BULLETS
            else -> SummarizerOptions.OutputType.THREE_BULLETS
        }
        val lang = when (language?.lowercase(Locale.ROOT)) {
            "en", "english" -> SummarizerOptions.Language.ENGLISH
            "ja", "japanese" -> SummarizerOptions.Language.JAPANESE
            else -> SummarizerOptions.Language.KOREAN
        }
        val client = getOrCreateSummarizer(inType, outType, lang)
        try {
            val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            if (st != FeatureStatus.AVAILABLE) {
                throw BridgeException("UNAVAILABLE", statusReason(st, "요약"))
            }
            val res = client.runInference(SummarizationRequest.builder(clean).build()).get(60L, TimeUnit.SECONDS)
            return res?.summary?.trim() ?: ""
        } catch (t: Throwable) {
            throw mapAnyException(t, "요약 생성 오류")
        }
    }

    // ==================== 6. Proofreading ====================

    @Throws(BridgeException::class)
    fun proofreadText(text: String, inputType: String?, language: String?): List<String> {
        val clean = text.trim()
        if (clean.isEmpty()) {
            throw BridgeException("REQUEST_PROCESSING_ERROR", "교정할 텍스트가 비어 있습니다.")
        }
        val inType = if (inputType?.lowercase(Locale.ROOT) == "voice") {
            ProofreaderOptions.InputType.VOICE
        } else {
            ProofreaderOptions.InputType.KEYBOARD
        }
        val lang = mapProofreadLanguage(language)
        val client = getOrCreateProofreader(inType, lang)
        try {
            val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            if (st != FeatureStatus.AVAILABLE) {
                throw BridgeException("UNAVAILABLE", statusReason(st, "교정"))
            }
            val res = client.runInference(ProofreadingRequest.builder(clean).build()).get(60L, TimeUnit.SECONDS)
            val suggestions = mutableListOf<String>()
            if (res != null) {
                for (item in res.results) {
                    val s = item?.text?.trim()
                    if (!s.isNullOrEmpty()) suggestions.add(s)
                }
            }
            return suggestions
        } catch (t: Throwable) {
            throw mapAnyException(t, "문장 교정 오류")
        }
    }

    // ==================== 7. Rewriting ====================

    @Throws(BridgeException::class)
    fun rewriteText(text: String, tone: String?, language: String?): List<String> {
        val clean = text.trim()
        if (clean.isEmpty()) {
            throw BridgeException("REQUEST_PROCESSING_ERROR", "다시 작성할 텍스트가 비어 있습니다.")
        }
        val outType = when (tone?.lowercase(Locale.ROOT)) {
            "elaborate" -> RewriterOptions.OutputType.ELABORATE
            "emojify" -> RewriterOptions.OutputType.EMOJIFY
            "shorten" -> RewriterOptions.OutputType.SHORTEN
            "friendly" -> RewriterOptions.OutputType.FRIENDLY
            "professional" -> RewriterOptions.OutputType.PROFESSIONAL
            else -> RewriterOptions.OutputType.REPHRASE
        }
        val lang = mapRewriterLanguage(language)
        val client = getOrCreateRewriter(outType, lang)
        try {
            val st = client.checkFeatureStatus().get(10L, TimeUnit.SECONDS) ?: FeatureStatus.UNAVAILABLE
            if (st != FeatureStatus.AVAILABLE) {
                throw BridgeException("UNAVAILABLE", statusReason(st, "다시 작성"))
            }
            val res = client.runInference(RewritingRequest.builder(clean).build()).get(60L, TimeUnit.SECONDS)
            val suggestions = mutableListOf<String>()
            if (res != null) {
                for (item in res.results) {
                    val s = item?.text?.trim()
                    if (!s.isNullOrEmpty()) suggestions.add(s)
                }
            }
            return suggestions
        } catch (t: Throwable) {
            throw mapAnyException(t, "어조 다시 작성 오류")
        }
    }

    // ==================== 8. Embedding API ====================

    data class EmbeddingOutput(
        val vector: FloatArray,
        val dimension: Int,
        val modelSignature: String
    )

    @Throws(BridgeException::class)
    fun generateEmbedding(
        text: String?,
        imageInput: String?,
        taskType: String?,
        documentTitle: String?
    ): EmbeddingOutput {
        val hasImage = !imageInput.isNullOrBlank()
        val hasText = !text.isNullOrBlank()
        if (!hasText && !hasImage) {
            throw BridgeException("REQUEST_PROCESSING_ERROR", "임베딩할 텍스트 또는 이미지가 비어 있습니다.")
        }
        val model = getOrCreateEmbeddingModel(requireImage = hasImage)
            ?: throw BridgeException("UNAVAILABLE", "이 기기에서 사용 가능한 임베딩 모델이 없습니다.")

        val st = runBlocking { withTimeout(10_000L) { model.checkStatus() } }
        if (st != FeatureStatus.AVAILABLE) {
            throw BridgeException("UNAVAILABLE", statusReason(st, "시맨틱 임베딩"))
        }

        val taskConfig: TaskConfig = when (taskType?.lowercase(Locale.ROOT)) {
            "retrieval_document", "document" -> TaskConfig.RetrievalDocument(documentTitle ?: "")
            "semantic_similarity", "similarity" -> TaskConfig.SemanticSimilarity()
            "classification" -> TaskConfig.Classification()
            "clustering" -> TaskConfig.Clustering()
            else -> TaskConfig.RetrievalQuery()
        }

        var imagePart: EmbeddingImagePart? = null
        var decodedBmp: Bitmap? = null
        try {
            val parts = mutableListOf<EmbeddingPart>()
            if (hasImage) {
                decodedBmp = decodeImageBitmap(imageInput!!, 512)
                    ?: throw BridgeException("INVALID_INPUT_IMAGE", "임베딩용 이미지를 디코딩할 수 없습니다.")
                imagePart = EmbeddingImagePart(decodedBmp)
                parts.add(imagePart)
            }
            if (hasText) {
                parts.add(EmbeddingTextPart(text!!.trim()))
            }
            val req = EmbeddingRequest.Builder(EmbeddingContent(parts))
                .setTaskConfig(taskConfig)
                .build()
            val res = runBlocking { withTimeout(30_000L) { model.generateEmbedding(req) } }
            val vec = res.embedding.vector
            return EmbeddingOutput(
                vector = vec,
                dimension = vec.size,
                modelSignature = res.modelSignature
            )
        } catch (t: Throwable) {
            throw mapAnyException(t, "임베딩 생성 오류")
        } finally {
            runCatching { imagePart?.close() }
            if (decodedBmp != null && !decodedBmp.isRecycled) {
                runCatching { decodedBmp.recycle() }
            }
        }
    }

    // ==================== Client Factories & Helpers ====================

    private fun getOrCreateAgentRunner(
        instructions: String,
        temperature: Float,
        topK: Int,
        maxOutputTokens: Int
    ): AgentRunner {
        val key = "$instructions|$temperature|$topK|$maxOutputTokens"
        synchronized(lock) {
            val existing = agentRunner
            if (existing != null && agentRunnerKey == key) {
                return existing
            }
            runCatching { existing?.close() }
            val model = aiCoreBridge.getOrCreateModel()
                ?: throw BridgeException("UNAVAILABLE", "AICore GenerativeModel을 초기화할 수 없습니다.")
            val agent = Agent.builder()
                .setName("KoraAgent")
                .setInstructions(instructions)
                .setMaxTurns(6)
                .setCompactionConfig(AgentCompactionConfig.withTurnInterval(8))
                .build()
            val created = AgentRunner(context, agent, model, temperature, topK, maxOutputTokens)
            agentRunner = created
            agentRunnerKey = key
            return created
        }
    }

    private fun getOrCreateSpeechRecognizer(locale: Locale, mode: Int): SpeechRecognizer {
        val key = "${locale.toLanguageTag()}:$mode"
        synchronized(lock) {
            val existing = speechRecognizer
            if (existing != null && speechRecognizerKey == key && speechRecognizerMode == mode) {
                return existing
            }
            runCatching { existing?.close() }
            val options = SpeechRecognizerOptions.builder().apply {
                this.locale = locale
                this.preferredMode = mode
            }.build()
            val created = SpeechRecognition.getClient(options)
            speechRecognizer = created
            speechRecognizerMode = mode
            speechRecognizerKey = key
            return created
        }
    }

    private fun defaultSpeechTranslationLocales(): Pair<Locale, Locale> {
        val sys = Locale.getDefault()
        return if (sys.language.equals("en", ignoreCase = true)) {
            Locale.US to Locale.KOREA
        } else {
            sys to Locale.US
        }
    }

    private fun getOrCreateSpeechTranslator(sourceLocale: Locale, targetLocale: Locale): SpeechTranslator {
        val key = "${sourceLocale.toLanguageTag()}->${targetLocale.toLanguageTag()}"
        synchronized(lock) {
            val existing = speechTranslator
            if (existing != null && speechTranslatorKey == key) {
                return existing
            }
            runCatching { existing?.close() }
            val options = SpeechTranslatorOptions.Builder(sourceLocale, targetLocale).build()
            val created = SpeechTranslation.getClient(options)
            speechTranslator = created
            speechTranslatorKey = key
            return created
        }
    }

    private fun getOrCreateTtsClient(locale: Locale): SpeechSynthesizer {
        val tag = locale.toLanguageTag()
        synchronized(lock) {
            val existing = speechSynthesizer
            if (existing != null && speechSynthesizerLocaleTag == tag) return existing
            runCatching { existing?.close() }
            val options = SpeechSynthesizerOptions.builder(locale)
                .setVoiceFallbackEnabled(true)
                .build()
            val created = SpeechSynthesis.getClient(options)
            speechSynthesizer = created
            speechSynthesizerLocaleTag = tag
            return created
        }
    }

    private fun getOrCreateImageDescriber(): ImageDescriber {
        synchronized(lock) {
            val existing = imageDescriber
            if (existing != null) return existing
            val created = ImageDescription.getClient(ImageDescriberOptions.builder(context).build())
            imageDescriber = created
            return created
        }
    }

    private fun getOrCreateSummarizer(inputType: Int, outputType: Int, language: Int): Summarizer {
        val key = "$inputType:$outputType:$language"
        return summarizers.computeIfAbsent(key) {
            val opts = SummarizerOptions.builder(context)
                .setInputType(inputType)
                .setOutputType(outputType)
                .setLanguage(language)
                .setLongInputAutoTruncationEnabled(true)
                .build()
            Summarization.getClient(opts)
        }
    }

    private fun getOrCreateProofreader(inputType: Int, language: Int): Proofreader {
        val key = "$inputType:$language"
        return proofreaders.computeIfAbsent(key) {
            val opts = ProofreaderOptions.builder(context)
                .setInputType(inputType)
                .setLanguage(language)
                .build()
            Proofreading.getClient(opts)
        }
    }

    private fun getOrCreateRewriter(outputType: Int, language: Int): Rewriter {
        val key = "$outputType:$language"
        return rewriters.computeIfAbsent(key) {
            val opts = RewriterOptions.builder(context)
                .setOutputType(outputType)
                .setLanguage(language)
                .build()
            Rewriting.getClient(opts)
        }
    }

    private fun getOrCreateEmbeddingModel(requireImage: Boolean = false): EmbeddingModel? {
        synchronized(lock) {
            val existing = embeddingModel
            if (existing != null) {
                if (!requireImage) return existing
                val supportsImg = runCatching {
                    runBlocking { withTimeout(3_000L) { existing.getMetadata()?.supportedModalities?.contains(Modality.IMAGE) == true } }
                }.getOrDefault(false)
                if (supportsImg) return existing
            }
            val models = runBlocking {
                withTimeout(10_000L) {
                    EmbeddingGeneration.getEmbeddingModels(EmbeddingOptions())
                }
            }
            if (models.isEmpty()) return null
            val chosen = models.firstOrNull { candidate ->
                val deprecated = runCatching { runBlocking { withTimeout(2_000L) { candidate.isDeprecated() } } }.getOrDefault(false)
                if (deprecated) return@firstOrNull false
                if (!requireImage) return@firstOrNull true
                runCatching {
                    runBlocking { withTimeout(2_000L) { candidate.getMetadata()?.supportedModalities?.contains(Modality.IMAGE) == true } }
                }.getOrDefault(false)
            } ?: if (!requireImage) models.firstOrNull() else null

            if (chosen != null && chosen !== existing) {
                runCatching { existing?.close() }
                embeddingModel = chosen
            }
            return chosen
        }
    }

    fun cancelFeatureDownload(feature: String?): Boolean {
        val clean = (feature ?: "").trim().lowercase(Locale.ROOT)
        if (clean.isEmpty()) return false
        manuallyCancelledDownloads.add(clean)
        val job = activeDownloadJobs.remove(clean)
        if (job != null) {
            job.cancel(CancellationException("사용자가 다운로드를 취소했습니다."))
            resetClientOnDownloadFailure(clean)
            return true
        }
        return false
    }

    private fun resetClientOnDownloadFailure(cleanFeature: String) {
        synchronized(lock) {
            when (cleanFeature) {
                "speech_recognition" -> {
                    runCatching { speechRecognizer?.close() }
                    speechRecognizer = null
                    speechRecognizerKey = ""
                }
                "speech_translation" -> {
                    runCatching { speechTranslator?.close() }
                    speechTranslator = null
                    speechTranslatorKey = ""
                }
                "text_to_speech" -> {
                    runCatching { speechSynthesizer?.close() }
                    speechSynthesizer = null
                    speechSynthesizerLocaleTag = ""
                }
                "embedding" -> {
                    runCatching { embeddingModel?.close() }
                    embeddingModel = null
                }
            }
        }
    }

    private fun collectDownloadFlow(
        feature: String,
        flow: kotlinx.coroutines.flow.Flow<DownloadStatus>,
        listener: DownloadListener
    ) {
        val clean = feature.trim().lowercase(Locale.ROOT)
        manuallyCancelledDownloads.remove(clean)
        activeDownloadJobs.remove(clean)?.cancel()

        var totalBytes = 0L
        var lastBytes = -1L
        var receivedCompleted = false
        val failedException = AtomicReference<BridgeException?>(null)

        val collectorJob = scope.launch {
            try {
                flow.collect { status ->
                    when (status) {
                        is DownloadStatus.DownloadStarted -> {
                            totalBytes = max(0L, status.bytesToDownload)
                            listener.onStarted(totalBytes)
                        }
                        is DownloadStatus.DownloadProgress -> {
                            val dl = max(0L, status.totalBytesDownloaded)
                            if (dl != lastBytes) {
                                lastBytes = dl
                            }
                            val pct = if (totalBytes > 0L) {
                                ((dl * 100L) / totalBytes).toInt().coerceIn(0, 100)
                            } else {
                                -1
                            }
                            listener.onProgress(dl, totalBytes, pct)
                        }
                        is DownloadStatus.DownloadCompleted -> {
                            receivedCompleted = true
                            listener.onCompleted()
                        }
                        is DownloadStatus.DownloadFailed -> {
                            val mapped = mapAnyException(status.e, "모델 다운로드 실패")
                            failedException.set(mapped)
                            listener.onFailed(mapped.errorCode, mapped.message)
                        }
                    }
                }
            } catch (ce: CancellationException) {
                if (!manuallyCancelledDownloads.contains(clean) && !receivedCompleted && failedException.get() == null) {
                    val rawDetail = ce.cause?.let { "${it.javaClass.simpleName}: ${it.message}" }
                        ?: ce.message
                        ?: "Flow cancelled internally"
                    val mapped = mapAnyException(ce.cause ?: ce, "다운로드 스트림 중단 ($rawDetail)")
                    failedException.set(mapped)
                    listener.onFailed(mapped.errorCode, mapped.message)
                }
            } catch (t: Throwable) {
                val mapped = mapAnyException(t, "모델 다운로드 예외")
                failedException.set(mapped)
                listener.onFailed(mapped.errorCode, mapped.message)
            }
        }
        activeDownloadJobs[clean] = collectorJob

        try {
            val startedAt = System.currentTimeMillis()
            val maxTotalMs = 30 * 60_000L
            runBlocking {
                while (collectorJob.isActive) {
                    if (System.currentTimeMillis() - startedAt > maxTotalMs) {
                        val err = BridgeException("DOWNLOAD_TIMEOUT", "모델 다운로드 제한 시간(30분)을 초과했습니다.")
                        failedException.set(err)
                        collectorJob.cancel(CancellationException(err.message))
                        throw err
                    }
                    kotlinx.coroutines.delay(500L)
                }
                collectorJob.join()
            }
            failedException.get()?.let { throw it }
            if (manuallyCancelledDownloads.remove(clean)) {
                throw BridgeException("CANCELLED", "사용자가 모델 다운로드를 취소했습니다.")
            }
            if (!receivedCompleted) {
                throw BridgeException(
                    "DOWNLOAD_INCOMPLETE",
                    "모델 다운로드가 완료 이벤트 없이 종료되었습니다 (feature=$clean, bytes=${max(0L, lastBytes)}/$totalBytes)."
                )
            }
        } catch (t: Throwable) {
            resetClientOnDownloadFailure(clean)
            if (t is BridgeException) {
                if (failedException.get() == null) {
                    listener.onFailed(t.errorCode, t.message)
                }
                throw t
            }
            val mapped = mapAnyException(t, "모델 다운로드 실패")
            listener.onFailed(mapped.errorCode, mapped.message)
            throw mapped
        } finally {
            activeDownloadJobs.remove(clean, collectorJob)
            manuallyCancelledDownloads.remove(clean)
        }
    }

    private fun createDownloadCallback(listener: DownloadListener): DownloadCallback {
        var totalBytes = 0L
        return object : DownloadCallback {
            override fun onDownloadStarted(totalBytesToDownload: Long) {
                totalBytes = max(0L, totalBytesToDownload)
                listener.onStarted(totalBytes)
            }

            override fun onDownloadProgress(totalBytesDownloaded: Long) {
                val pct = if (totalBytes > 0L) {
                    ((totalBytesDownloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                } else 0
                listener.onProgress(max(0L, totalBytesDownloaded), totalBytes, pct)
            }

            override fun onDownloadCompleted() {
                listener.onCompleted()
            }

            override fun onDownloadFailed(e: GenAiException) {
                val mapped = mapAnyException(e, "모델 다운로드 실패")
                listener.onFailed(mapped.errorCode, mapped.message)
            }
        }
    }

    private fun parseFunctionDeclarations(arr: JSONArray): List<FunctionDeclaration> {
        val list = mutableListOf<FunctionDeclaration>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val name = obj.optString("name", "").trim()
            val desc = obj.optString("description", "").trim()
            if (name.isEmpty()) continue
            val paramsJson = obj.optJSONObject("parameters")
            val schema = if (paramsJson != null) parseFunctionSchema(paramsJson) else null
            list.add(FunctionDeclaration(name, desc, schema))
        }
        return list
    }

    private fun parseFunctionSchema(obj: JSONObject): FunctionSchema {
        val typeStr = obj.optString("type", "object").lowercase(Locale.ROOT)
        val typeCode = when (typeStr) {
            "string" -> FunctionType.STRING
            "integer" -> FunctionType.INTEGER
            "number" -> FunctionType.NUMBER
            "boolean" -> FunctionType.BOOLEAN
            "array" -> FunctionType.ARRAY
            else -> FunctionType.OBJECT
        }
        val desc = obj.optString("description", "").takeIf { it.isNotEmpty() }
        val propsObj = obj.optJSONObject("properties")
        val propsMap = if (propsObj != null) {
            val map = linkedMapOf<String, FunctionSchema>()
            val keys = propsObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val sub = propsObj.optJSONObject(k)
                if (sub != null) {
                    map[k] = parseFunctionSchema(sub)
                }
            }
            map
        } else null
        val reqArr = obj.optJSONArray("required")
        val reqList = if (reqArr != null) {
            (0 until reqArr.length()).mapNotNull { idx -> reqArr.optString(idx).takeIf { it.isNotEmpty() } }
        } else null
        return FunctionSchema(typeCode, desc, propsMap, reqList)
    }

    private fun functionArgsToJson(args: Map<String, FunctionArgValue>): JSONObject {
        val obj = JSONObject()
        args.forEach { (k, v) -> obj.put(k, unwrapArgValue(v)) }
        return obj
    }

    private fun unwrapArgValue(v: FunctionArgValue): Any? {
        return when (v) {
            is FunctionArgValue.StringValue -> v.value
            is FunctionArgValue.IntValue -> v.value
            is FunctionArgValue.LongValue -> v.value
            is FunctionArgValue.DoubleValue -> v.value
            is FunctionArgValue.BoolValue -> v.value
            is FunctionArgValue.ListValue -> JSONArray(v.values.map { unwrapArgValue(it) })
            is FunctionArgValue.MapValue -> JSONObject(v.map.mapValues { unwrapArgValue(it.value) })
            else -> v.toString()
        }
    }

    private fun jsonObjectToMap(obj: JSONObject): Map<String, Any> {
        val map = linkedMapOf<String, Any>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = obj.opt(k)
            if (v != null && v != JSONObject.NULL) {
                map[k] = when (v) {
                    is JSONObject -> jsonObjectToMap(v)
                    is JSONArray -> (0 until v.length()).map { idx -> v.opt(idx) }
                    else -> v
                }
            }
        }
        return map
    }

    private fun decodeImageBitmap(rawInput: String, maxSide: Int): Bitmap? {
        val clean = rawInput.trim()
        if (clean.isEmpty()) return null
        return try {
            val bytes: ByteArray? = when {
                clean.startsWith("data:", ignoreCase = true) -> {
                    val comma = clean.indexOf(',')
                    val b64 = if (comma >= 0) clean.substring(comma + 1) else clean
                    Base64.decode(b64, Base64.DEFAULT)
                }
                clean.startsWith("content://", ignoreCase = true) -> {
                    context.contentResolver.openInputStream(Uri.parse(clean))?.use { it.readBytes() }
                }
                clean.startsWith("file://", ignoreCase = true) -> {
                    val path = Uri.parse(clean).path ?: return null
                    FileInputStream(File(path)).use { it.readBytes() }
                }
                File(clean).exists() -> {
                    FileInputStream(File(clean)).use { it.readBytes() }
                }
                else -> Base64.decode(clean, Base64.DEFAULT)
            }
            if (bytes == null || bytes.isEmpty()) return null
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            val largest = max(bounds.outWidth, bounds.outHeight)
            var sample = 1
            while ((largest / sample) > maxSide * 2) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
            val w = bmp.width
            val h = bmp.height
            if (max(w, h) > maxSide) {
                val scale = maxSide.toDouble() / max(w, h).toDouble()
                val nw = max(1, (w * scale).roundToInt())
                val nh = max(1, (h * scale).roundToInt())
                val scaled = Bitmap.createScaledBitmap(bmp, nw, nh, true)
                if (scaled !== bmp) bmp.recycle()
                scaled
            } else {
                bmp
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun featureStatusTag(code: Int): String = when (code) {
        FeatureStatus.AVAILABLE -> "FeatureStatus.AVAILABLE($code)"
        FeatureStatus.DOWNLOADABLE -> "FeatureStatus.DOWNLOADABLE($code)"
        FeatureStatus.DOWNLOADING -> "FeatureStatus.DOWNLOADING($code)"
        FeatureStatus.UNAVAILABLE -> "FeatureStatus.UNAVAILABLE($code)"
        else -> "FeatureStatus.UNKNOWN($code)"
    }

    private fun mapFeatureStatus(code: Int): String = when (code) {
        FeatureStatus.AVAILABLE -> "available"
        FeatureStatus.DOWNLOADABLE -> "downloadable"
        FeatureStatus.DOWNLOADING -> "downloading"
        else -> "unavailable"
    }

    private fun statusReason(code: Int, label: String): String = when (code) {
        FeatureStatus.AVAILABLE -> "$label 사용 가능"
        FeatureStatus.DOWNLOADABLE -> "$label 온디바이스 모델을 다운로드할 수 있습니다."
        FeatureStatus.DOWNLOADING -> "$label 모델을 다운로드하는 중입니다."
        else -> "이 기기에서는 ML Kit $label 기능을 사용할 수 없습니다."
    }

    private fun ttsUnavailableReason(res: FeatureStatusResult): String = when (res.unavailableReason) {
        FeatureStatusResult.UnavailableReason.SPEECH_SERVICES_MISSING ->
            "Google Speech Services(com.google.android.tts)가 설치되어 있지 않습니다."
        FeatureStatusResult.UnavailableReason.SPEECH_SERVICES_OUTDATED ->
            "Google Speech Services 업데이트가 필요합니다."
        FeatureStatusResult.UnavailableReason.LOCALE_UNSUPPORTED ->
            "요청한 언어가 온디바이스 TTS에서 지원되지 않습니다."
        FeatureStatusResult.UnavailableReason.VOICE_UNSUPPORTED ->
            "선택한 음성이 지원되지 않습니다."
        FeatureStatusResult.UnavailableReason.OS_VERSION_UNSUPPORTED,
        FeatureStatusResult.UnavailableReason.DEVICE_UNSUPPORTED ->
            "이 기기에서는 ML Kit GenAI TTS가 지원되지 않습니다."
        else -> "ML Kit GenAI TTS를 사용할 수 없습니다."
    }

    private fun mapProofreadLanguage(lang: String?): Int = when (lang?.lowercase(Locale.ROOT)) {
        "en", "english" -> ProofreaderOptions.Language.ENGLISH
        "ja", "japanese" -> ProofreaderOptions.Language.JAPANESE
        "de", "german" -> ProofreaderOptions.Language.GERMAN
        "fr", "french" -> ProofreaderOptions.Language.FRENCH
        "it", "italian" -> ProofreaderOptions.Language.ITALIAN
        "es", "spanish" -> ProofreaderOptions.Language.SPANISH
        else -> ProofreaderOptions.Language.KOREAN
    }

    private fun mapRewriterLanguage(lang: String?): Int = when (lang?.lowercase(Locale.ROOT)) {
        "en", "english" -> RewriterOptions.Language.ENGLISH
        "ja", "japanese" -> RewriterOptions.Language.JAPANESE
        "de", "german" -> RewriterOptions.Language.GERMAN
        "fr", "french" -> RewriterOptions.Language.FRENCH
        "it", "italian" -> RewriterOptions.Language.ITALIAN
        "es", "spanish" -> RewriterOptions.Language.SPANISH
        else -> RewriterOptions.Language.KOREAN
    }

    private fun parseLocale(tag: String?): Locale {
        val clean = tag?.trim().orEmpty()
        if (clean.isEmpty()) return Locale.KOREA
        return try {
            val l = Locale.forLanguageTag(clean)
            if (l.language.isNullOrBlank()) Locale.KOREA else l
        } catch (_: Throwable) {
            Locale.KOREA
        }
    }

    fun mapAnyException(raw: Throwable, fallbackPrefix: String): BridgeException {
        if (raw is BridgeException) return raw
        if (raw is KoraAiCoreBridge.AiCoreBridgeException) {
            return BridgeException(raw.errorCode, raw.message ?: fallbackPrefix, raw.retryDelaySec, raw)
        }
        val mapped = KoraAiCoreBridge.mapException(raw, fallbackPrefix)
        val baseMsg = mapped.message ?: fallbackPrefix
        val rawClass = raw.javaClass.simpleName
        val rawErrCode = if (raw is GenAiException) "GenAiException(code=${raw.errorCode})" else rawClass
        val rawText = raw.message?.trim().orEmpty()
        val msg = if (rawText.isNotEmpty() && !baseMsg.contains(rawText)) {
            "$baseMsg [$rawErrCode: $rawText]"
        } else if (!baseMsg.contains(rawErrCode)) {
            "$baseMsg [$rawErrCode]"
        } else {
            baseMsg
        }
        val lower = msg.lowercase(Locale.ROOT)
        val code = if (lower.contains("language") || lower.contains("locale")) "UNSUPPORTED_LANGUAGE" else mapped.errorCode
        return BridgeException(code, msg, mapped.retryDelaySec, raw)
    }
}
