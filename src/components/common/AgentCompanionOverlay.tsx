import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Camera,
  CheckCircle2,
  Compass,
  ExternalLink,
  Eye,
  GitBranch,
  History,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  PauseCircle,
  Radio,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AgentRule,
  AgentTask,
  CommanderReferenceProfile,
  CommanderVerificationResult,
  EngineConnectionStatus,
  NavSectionId,
  ProjectItem,
  SpecializedAgent,
} from '../../types/workspace';
import {
  buildEgyptianAgentReply,
  PIPELINE_STAGE_DEFINITIONS,
  SECTION_ARABIC_NAMES,
  type EgyptianAgentReply,
  type TrackedUserAction,
} from '../../services/egyptianAgentGuide';
import {
  isAgentCurrentlySpeaking,
  isLikelySelfEchoTranscript,
  speakEgyptianVoice,
  stopAgentTtsPlayback,
} from '../../services/geminiLiveAudioService';
import {
  detectVoiceNavigationIntent,
  extractInAppSearchQuery,
  searchAcrossWorkspace,
  type InAppSearchHit,
} from '../../services/voiceCommandRouter';
import { agentRulesService } from '../../services/agentRulesService';
import { parseInternalVoiceCommand } from '../../services/inAppAgentController';
import { resolveApiUrl } from '../../services/apiBaseUrl';
import { commanderIdentityService } from '../../services/commanderIdentityService';
import { agentNotificationService } from '../../services/agentNotificationService';
import {
  privateSecretaryService,
  SECRETARY_GREETINGS,
} from '../../services/privateSecretaryService';
import type {
  ChatCommandSyncPayload,
  ChatTaskPlanPayload,
  GeneratedAppPayload,
} from '../chat/AgentCommandHub';

interface AgentCompanionOverlayProps {
  activeSection: NavSectionId;
  activeTask?: AgentTask;
  tasks: AgentTask[];
  agents: SpecializedAgent[];
  rules: AgentRule[];
  projects: ProjectItem[];
  engineStatus: EngineConnectionStatus;
  demoPlaying: boolean;
  demoFrameIndex: number;
  actionLog: TrackedUserAction[];
  onRecordAction: (entry: TrackedUserAction) => void;
  onSelectSection: (section: NavSectionId) => void;
  onOpenNewTask: () => void;
  onOpenTaskWindow: (taskId: string) => void;
  onCreateTaskFromChat: (
    plan: ChatTaskPlanPayload,
    originalPrompt: string,
    requiresDecision: boolean,
    decisionQuestion?: string
  ) => string;
  onBuildAppFromChat: (app: GeneratedAppPayload, originalPrompt: string) => string;
  onTriggerDecisionAlert: (title: string, question: string, taskId?: string) => void;
  onAutoSyncCommandResult: (payload: ChatCommandSyncPayload) => void;
  onOpenSiteInBrowser?: (siteTarget: string, autoTriggered?: boolean) => Promise<void> | void;
  onExecutePhoneCommand?: (command: string) => Promise<void>;
  onOpenPhoneSurfacePiP?: () => Promise<boolean>;
  openCallRequested?: boolean;
  onCallRequestHandled?: () => void;
  externalStandalone?: boolean;
  onNavigateToStages: () => void;
  onNavigateToSettings: () => void;
}

const CALL_OPENING_GREETING = 'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟';
const LAUNCHER_POS_KEY = 'madar_floating_orb_pos_v1';

interface VoiceTurn {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  intentBadge?: string;
  timestamp: string;
  searchHits?: InAppSearchHit[];
  capturedSnapshotUrl?: string;
  identityResult?: CommanderVerificationResult;
}

interface ContinuousSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult:
    | ((ev: {
        resultIndex: number;
        results: ArrayLike<{
          isFinal: boolean;
          0: { transcript: string; confidence?: number };
        }>;
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function AgentCompanionOverlay({
  activeSection,
  activeTask,
  tasks,
  agents,
  rules,
  projects,
  engineStatus,
  demoPlaying,
  demoFrameIndex,
  actionLog,
  onRecordAction,
  onSelectSection,
  onOpenNewTask,
  onOpenTaskWindow,
  onCreateTaskFromChat,
  onBuildAppFromChat,
  onTriggerDecisionAlert,
  onAutoSyncCommandResult,
  onOpenSiteInBrowser,
  onExecutePhoneCommand,
  onOpenPhoneSurfacePiP,
  openCallRequested,
  onCallRequestHandled,
  externalStandalone = false,
  onNavigateToStages,
  onNavigateToSettings,
}: AgentCompanionOverlayProps) {
  const [drawerOpen, setDrawerOpen] = useState(Boolean(externalStandalone));
  const [drawerTab, setDrawerTab] = useState<'voice' | 'guide'>('voice');
  const [selectedReply, setSelectedReply] = useState<EgyptianAgentReply | null>(null);
  const [speakingReply, setSpeakingReply] = useState(false);
  const [bottomNavVisible, setBottomNavVisible] = useState(false);

  // Draggable non-blocking floating orb position (never covers buttons or commands)
  const [orbPos, setOrbPos] = useState<{ left: number; top: number }>(() => {
    if (typeof window === 'undefined') return { left: 16, top: 520 };
    try {
      const saved = window.localStorage.getItem(LAUNCHER_POS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { left?: number; top?: number };
        if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
          return {
            left: Math.min(Math.max(parsed.left, 8), Math.max(8, window.innerWidth - 60)),
            top: Math.min(Math.max(parsed.top, 64), Math.max(64, window.innerHeight - 120)),
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return {
      left: 14,
      top: Math.max(80, window.innerHeight - 136),
    };
  });
  const dragStateRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    originLeft: 14,
    originTop: 500,
  });

  // Continuous Voice + Real-Time Computer Vision HUD state
  const [continuousMicOn, setContinuousMicOn] = useState(false);
  const [micStatusNote, setMicStatusNote] = useState<string>('جاهز للرد عند اتصالك فقط — صامت حتى تأمره');
  const [liveInterimTranscript, setLiveInterimTranscript] = useState('');
  const [lastConfirmedTranscript, setLastConfirmedTranscript] = useState('');
  const [voiceInputDraft, setVoiceInputDraft] = useState('');
  const [processingCommand, setProcessingCommand] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [referenceProfile, setReferenceProfile] = useState<CommanderReferenceProfile | null>(() =>
    commanderIdentityService.loadReferenceProfile()
  );
  const [latestIdentityResult, setLatestIdentityResult] =
    useState<CommanderVerificationResult | null>(null);
  const [identityChecking, setIdentityChecking] = useState(false);
  const [voiceTurns, setVoiceTurns] = useState<VoiceTurn[]>([
    {
      id: 'v-welcome',
      sender: 'agent',
      text: CALL_OPENING_GREETING,
      intentBadge: 'تحية بدء المكالمة',
      timestamp: new Date().toTimeString().slice(0, 8),
    },
  ]);

  const recognitionRef = useRef<ContinuousSpeechRecognition | null>(null);
  const wantContinuousRef = useRef(false);
  const agentSpeakingRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceTurnsEndRef = useRef<HTMLDivElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraOnRef = useRef(false);
  const hasGreetedCallRef = useRef(false);
  const refPhotoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    voiceTurnsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [voiceTurns, liveInterimTranscript, processingCommand]);

  const stopCamera = useCallback(() => {
    cameraOnRef.current = false;
    setCameraOn(false);
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (facing: 'user' | 'environment' = cameraFacing): Promise<boolean> => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('المتصفح لا يدعم تشغيل الكاميرا الحية.');
        return false;
      }
      setCameraError(null);
      try {
        cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        cameraStreamRef.current = stream;
        cameraOnRef.current = true;
        setCameraOn(true);
        setCameraFacing(facing);
        setTimeout(() => {
          if (cameraVideoRef.current) {
            cameraVideoRef.current.srcObject = stream;
            void cameraVideoRef.current.play().catch(() => undefined);
          }
        }, 40);
        return true;
      } catch (err) {
        cameraOnRef.current = false;
        setCameraOn(false);
        setCameraError(
          err instanceof Error
            ? `تعذر فتح الكاميرا: ${err.message}`
            : 'يرجى السماح بإذن الكاميرا للتحقق من هوية حماده العميد.'
        );
        return false;
      }
    },
    [cameraFacing]
  );

  const captureCameraFrame = useCallback((): {
    base64: string;
    previewUrl: string;
  } | null => {
    const video = cameraVideoRef.current;
    if (!cameraOnRef.current || !video || video.readyState < 2 || !video.videoWidth) {
      return null;
    }
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(160, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(120, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const previewUrl = canvas.toDataURL('image/jpeg', 0.8);
    const base64 = previewUrl.split(',')[1] || '';
    if (!base64) return null;
    return { base64, previewUrl };
  }, []);

  const handleEnrollCommanderFromCamera = useCallback(async () => {
    if (!cameraOnRef.current) {
      await startCamera('user');
      await new Promise((r) => setTimeout(r, 350));
    }
    const captured = captureCameraFrame();
    if (!captured) {
      setCameraError('افتح الكاميرا ووجّه وجهك إليها أولاً ثم اضغط اعتماد صورة حماده العميد.');
      return;
    }
    const saved = commanderIdentityService.saveReferenceProfile({
      imageBase64: captured.base64,
      mimeType: 'image/jpeg',
      previewUrl: captured.previewUrl,
      ownerName: 'حماده العميد',
    });
    setReferenceProfile(saved);
    setIdentityChecking(true);
    try {
      const checkRes = await commanderIdentityService.verifyLiveFrame({
        liveFrameBase64: captured.base64,
        liveFrameMimeType: 'image/jpeg',
        livePreviewUrl: captured.previewUrl,
      });
      setLatestIdentityResult(checkRes);
    } finally {
      setIdentityChecking(false);
    }
  }, [captureCameraFrame, startCamera]);

  const handleUploadCommanderReference = useCallback(async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return;
    const saved = commanderIdentityService.saveReferenceProfile({
      imageBase64: base64,
      mimeType: file.type,
      previewUrl: dataUrl,
      ownerName: 'حماده العميد',
    });
    setReferenceProfile(saved);
    setLatestIdentityResult({
      verified: true,
      confidencePercent: 100,
      detectedPersonStatus: 'verified_commander',
      ownerName: 'حماده العميد',
      reasonArabic: 'تم حفظ الصورة المرجعية لـ حماده العميد بنجاح للمقارنة مع الكاميرا أثناء كل أمر.',
      capturedPreviewUrl: dataUrl,
      checkedAt: new Date().toTimeString().slice(0, 8),
    });
  }, []);

  const stopContinuousMic = useCallback(() => {
    wantContinuousRef.current = false;
    setContinuousMicOn(false);
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already stopped
    }
    recognitionRef.current = null;
    setLiveInterimTranscript('');
    setMicStatusNote('تم إيقاف المايك مؤقتاً — اضغط لإعادة التشغيل');
  }, []);

  const speakWithMicPause = useCallback(async (text: string) => {
    agentSpeakingRef.current = true;
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    setLiveInterimTranscript('');
    setSpeakingReply(true);
    setMicStatusNote('الوكيل يتحدث الآن (المايك معزول حتى ينتهي)...');
    try {
      await speakEgyptianVoice(text, 'egyptian_female');
    } finally {
      setSpeakingReply(false);
      agentSpeakingRef.current = false;
      if (wantContinuousRef.current) {
        setMicStatusNote('المايك مفتوح ومستمر (ar-EG) — تكلّم الآن...');
      }
    }
  }, []);

  const executeVoiceCommand = useCallback(
    async (rawUtterance: string, forceAttachVision = false) => {
      const clean = rawUtterance.trim();
      if (!clean) return;

      const captured = captureCameraFrame();
      const cameraFrame = captured?.base64 ?? null;
      const hasVisionQuery =
        forceAttachVision ||
        (Boolean(cameraFrame) &&
          /(شاي[ف]|بص|شوف|اقر[اأ]|حلل|صورت[يى]|قدامي|الكاميرا|هذا|دي|إيه ده|ايه ده|لون|ورقة)/i.test(
            clean
          ));

      // Verify who is speaking in front of the camera during command intake
      let identityResult: CommanderVerificationResult | undefined;
      if (captured) {
        setIdentityChecking(true);
        try {
          identityResult = await commanderIdentityService.verifyLiveFrame({
            liveFrameBase64: captured.base64,
            liveFrameMimeType: 'image/jpeg',
            livePreviewUrl: captured.previewUrl,
          });
          setLatestIdentityResult(identityResult);
        } finally {
          setIdentityChecking(false);
        }
      }

      const nowTime = new Date().toTimeString().slice(0, 8);
      setLastConfirmedTranscript(clean);
      setVoiceTurns((prev) => [
        ...prev,
        {
          id: `vu-${Date.now()}`,
          sender: 'user',
          text: clean,
          timestamp: nowTime,
          capturedSnapshotUrl: captured?.previewUrl,
          identityResult,
        },
      ]);

      // Block sensitive execution ONLY when an enrolled reference photo is set AND AI detects another person or spoof
      const currentReference = commanderIdentityService.loadReferenceProfile();
      if (
        currentReference &&
        identityResult &&
        (identityResult.detectedPersonStatus === 'unverified_mismatch' ||
          identityResult.detectedPersonStatus === 'spoof_suspected')
      ) {
        const warningText = `تحذير أمني: الشخص الظاهر أمام الكاميرا الآن غير مطابق لصورة حماده العميد (${identityResult.reasonArabic})، لذلك توقفت عن تنفيذ الأمر حمايةً للحساب.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: warningText,
            intentBadge: 'حظر أمني: غير مطابق للعميد',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(warningText);
        return;
      }

      // 0) Real Android Hardware / Foreground / Vibration / Floating Window voice commands
      const isStopVibrateCmd = /(وقف|ايقاف|إيقاف|اقفل)\s*(ال)?اهتزاز/i.test(clean);
      const isVibrateCmd = /(اهتزاز|هز\s*(ال)?تليفون|ذبذبة|رجة|vibrate)/i.test(clean);
      const isForegroundCmd = /(في المقدمة|المقدمة|الخلفية|wake\s*lock|صاحي|ايقونة\s*مستمرة|اشعار\s*مستمر)/i.test(clean);
      const isFloatingPiPCmd = /(النافذة العائمة|نافذة عائمة|ثبت النافذة|فوق التطبيقات)/i.test(clean);

      if (isStopVibrateCmd || isVibrateCmd) {
        const stopped = isStopVibrateCmd;
        const ok = agentNotificationService.triggerPhoneVibration(
          stopped ? 'stop' : /(متواصل|قوي|طويل)/i.test(clean) ? 'continuous_pulse' : 'decision_urgent'
        );
        const replyText = stopped
          ? 'تمام يا فندم، أوقفت الاهتزاز على الهاتف فوراً.'
          : ok
            ? 'حاضر يا فندم، شغّلتلك الاهتزاز على الهاتف دلوقتي وبعتلك إشعار التأكيد.'
            : 'تم تسجيل أمر الاهتزاز، وملاحظة إن المتصفح الحالي على سطح المكتب لا يدعم محرك الاهتزاز الفعلي — على هاتفك الأندرويد هيهتز فوراً.';
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: stopped ? 'إيقاف الاهتزاز' : 'تحكم بالاهتزاز',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        onAutoSyncCommandResult({
          title: stopped ? 'إيقاف اهتزاز الهاتف' : 'تشغيل اهتزاز الهاتف',
          promptText: clean,
          replyText,
          egyptianSummary: replyText,
        });
        await speakWithMicPause(replyText);
        return;
      }

      if (isForegroundCmd) {
        agentNotificationService.triggerPhoneVibration('short_tap');
        const wakeOk = await agentNotificationService.acquireScreenWakeLock();
        const pinned = await agentNotificationService.pinForegroundNotification(
          'المساعد الشخصي للعميد — نشط في المقدمة والواتساب 24/7'
        );
        const replyText = `تمام يا فندم، فعّلتلك وضع التشغيل في المقدمة وإبقاء الخدمة نشطة${wakeOk ? ' مع منع إغلاق الشاشة (Wake Lock)' : ''}${pinned ? ' وتثبيت إشعار النظام الدائم على الأندرويد' : ''}.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: 'التشغيل في المقدمة',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        onAutoSyncCommandResult({
          title: 'تفعيل التشغيل في المقدمة والخلفية',
          promptText: clean,
          replyText,
          egyptianSummary: replyText,
        });
        await speakWithMicPause(replyText);
        return;
      }

      if (isFloatingPiPCmd && onOpenPhoneSurfacePiP) {
        agentNotificationService.triggerPhoneVibration('command_start');
        const pipOk = await onOpenPhoneSurfacePiP();
        const replyText = pipOk
          ? 'فتحتلك النافذة العائمة الدائمة فوق الشاشات دلوقتي وهتفضل ظاهرة معاك عند كل طلب يا فندم.'
          : 'النافذة العائمة داخل التطبيق شغالة ومثبتة دائماً، ولو حابب تطلع بره المتصفح على الأندرويد اضغط تثبيت التطبيق من الأعلى.';
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: 'النافذة العائمة الدائمة',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        onAutoSyncCommandResult({
          title: 'تفعيل النافذة العائمة الدائمة',
          promptText: clean,
          replyText,
          egyptianSummary: replyText,
        });
        await speakWithMicPause(replyText);
        return;
      }

      // 0.5) Private Executive Secretary voice commands (Offline / Phone-Off ElevenLabs + Strict WhatsApp Policy)
      const isPrecacheVoiceCmd =
        /(تحضير|خز[نّ]|جه[زّ]|حفظ).*(صوت|eleven|اليفن|بدون نت|بدون شبكة)/i.test(clean);
      const isSecretaryModeCmd =
        /(سكرتير|اختبر السكرتير|رد بدون شبكة|وضع الهاتف المغلق|مكالم|عدم توفر شبكة|تليفون مقفول|الهاتف مغلق|واتساب تلقا[ئىي])/i.test(
          clean
        );

      if (isPrecacheVoiceCmd) {
        const cacheRes = await privateSecretaryService.precacheSecretaryGreetings();
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: cacheRes.message,
            intentBadge: 'تخزين صوت السكرتير بدون شبكة',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(cacheRes.message);
        return;
      }

      if (isSecretaryModeCmd && !/(افتح|اقر[اأ])/i.test(clean)) {
        const scenario = /(مقفول|مغلق|غلق الهاتف|إغلاق الهاتف)/i.test(clean)
          ? ('phone_off' as const)
          : ('no_network' as const);
        const greetingToPlay = SECRETARY_GREETINGS[scenario];
        const summaryReply =
          scenario === 'phone_off'
            ? `تحت أمرك يا فندم بصفتي السكرتير الشخصي للعميد: لو التليفون مقفول أو مفيش شبكة، برد فوراً على المتصلين بصوت طبيعي ذكي: "${greetingToPlay}" — وبدون ما أذكر أي تفاصيل خاصة أو تقنية للمتصل، وببلغك أنت فقط على واتسابك.`
            : `أنا السكرتير الشخصي الخاص لسيادة العميد: عند انقطاع الشبكة برد على المكالمات تلقائياً بصوت طبيعي مخزّن: "${greetingToPlay}" وبحفظ رسالة المتصل لأبلغك أنت فقط على واتسابك فور عودة الشبكة بدون ما أرد على واتساب أي طرف تالت.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: summaryReply,
            intentBadge:
              scenario === 'phone_off'
                ? 'السكرتير: وضع الهاتف المغلق'
                : 'السكرتير: وضع عدم توفر شبكة',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        agentSpeakingRef.current = true;
        try {
          recognitionRef.current?.stop();
        } catch {
          // ignore
        }
        setSpeakingReply(true);
        try {
          await privateSecretaryService.speakAsSecretary(scenario, greetingToPlay);
        } finally {
          setSpeakingReply(false);
          agentSpeakingRef.current = false;
        }
        return;
      }

      // 0.7) Authorized Server + Cloudflare Workers/R2 ("أرتو") + Own Paired Device live inspection
      const isServerInspectCmd =
        /(حالة السيرفر|حالة الخادم|فحص السيرفر|فحص الخادم|السيلفر|كلاودفلير|cloudflare|\br2\b|ارتو|أرتو|عناوين ip|اي بي الاجهزة|الايميلات على هاتف)/i.test(
          clean
        );
      if (isServerInspectCmd) {
        try {
          const [insRes, cfRes] = await Promise.all([
            fetch(resolveApiUrl('/api/server/inspect')),
            fetch(resolveApiUrl('/api/cloudflare/status?verify=1')),
          ]);
          const ins = (await insRes.json().catch(() => ({}))) as {
            ok?: boolean;
            host?: { hostname?: string; freeMemoryMb?: number; totalMemoryMb?: number };
            ownNetworkInterfaces?: Array<{ name: string; address: string }>;
            authorizedLanNeighbors?: Array<{ ip: string; mac: string }>;
            pairedOwnerDevice?: { localIp?: string; registeredEmailCount?: number } | null;
            hostedArtifactsCount?: number;
          };
          const cf = (await cfRes.json().catch(() => ({}))) as {
            workersConfigured?: boolean;
            r2Configured?: boolean;
            r2Bucket?: string | null;
            tokenVerified?: boolean;
          };
          const ipList = (ins.ownNetworkInterfaces ?? []).map((n) => `${n.name}: ${n.address}`).join('، ');
          const lanCount = (ins.authorizedLanNeighbors ?? []).length;
          const pairedPart = ins.pairedOwnerDevice
            ? `، وهاتفك المقترن بموافقتك عنوانه ${ins.pairedOwnerDevice.localIp} وعليه ${ins.pairedOwnerDevice.registeredEmailCount} إيميل`
            : '';
          const replyText = `تقرير الخادم الفعلي الآن (${ins.host?.hostname || 'server'}): الرام المتاح ${ins.host?.freeMemoryMb ?? '--'} من ${ins.host?.totalMemoryMb ?? '--'} ميجا. واجهات الخادم: ${ipList || 'محلية'}، والأجهزة المسجلة في شبكة الخادم المصرح بها ${lanCount}${pairedPart}. Cloudflare Workers: ${cf.tokenVerified ? 'نشط ومُعتمد ✅' : cf.workersConfigured ? 'مهيأ' : 'بانتظار Secrets'}، ومخزن R2: ${cf.r2Configured ? `متصل (${cf.r2Bucket || 'R2'}) ✅` : 'بث مباشر محلي مؤقت'}، وعدد الروابط المرفوعة ${ins.hostedArtifactsCount ?? 0}.`;

          setVoiceTurns((prev) => [
            ...prev,
            {
              id: `va-${Date.now()}`,
              sender: 'agent',
              text: replyText,
              intentBadge: 'فحص السيرفر و Cloudflare/R2',
              timestamp: new Date().toTimeString().slice(0, 8),
            },
          ]);
          onAutoSyncCommandResult({
            title: 'فحص السيرفر و Cloudflare / R2',
            promptText: clean,
            replyText,
            egyptianSummary: replyText,
          });
          await speakWithMicPause(replyText);
          return;
        } catch {
          // Fall through to AI chat if needed
        }
      }

      // 1) Realistic phone control / download / social reply commands (continuous uninterrupted flow)
      const looksLikePhoneControlCmd =
        /(فيس|فيسبوك|facebook|واتس|واتساب|whatsapp|تحميل|تنزيل|نز[ّل]|حم[ّل]|موبايل|الهاتف|هاتف|تطبيقات|فيروس)/i.test(
          clean
        );
      if (looksLikePhoneControlCmd && onExecutePhoneCommand && !hasVisionQuery) {
        await onExecutePhoneCommand(clean);
        const replyText = `حاضر يا فندم، بدأت تنفيذ "${clean}" بالتحكم الواقعي المتواصل بدون توقف حتى إتمام كل الخطوات.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: 'تحكم متواصل بالهاتف',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(replyText);
        return;
      }

      // 2) Check direct voice page navigation (unless it's a visual question or external site request)
      const looksLikeExternalSite = /(https?:\/\/|www\.|\.com|\.net|\.org|موقع\s+)/i.test(clean);
      const navIntent =
        hasVisionQuery || looksLikeExternalSite
          ? { type: 'unknown' as const }
          : detectVoiceNavigationIntent(clean);
      if (navIntent.type === 'new_task') {
        const replyText = 'تمام يا فندم، فتحتلك نافذة إنشاء مهمة جديدة دلوقتي.';
        onOpenNewTask();
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: 'تنقل صوتي',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(replyText);
        return;
      }

      if (navIntent.type === 'section' && navIntent.section) {
        onSelectSection(navIntent.section);
        const replyText = `حاضر، نقلتك فوراً لصفحة ${navIntent.label}. تقدر تأمرني بأي حاجة تانية وأنا صامت حتى تأمرني.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: `انتقال: ${navIntent.label}`,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(replyText);
        return;
      }

      // 2.5) Autonomous execution of all direct internal app commands without button clicks
      const internalParsed = parseInternalVoiceCommand(clean, activeSection);
      if (internalParsed.kind !== 'ai_assist') {
        window.dispatchEvent(
          new CustomEvent('madar-autonomous-command', { detail: { text: clean } })
        );
        const autoReply = `حاضر يا فندم، بدأت تنفيذ أمرك "${clean}" داخل التطبيق تلقائياً بدون الحاجة لأي نقر منك.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: autoReply,
            intentBadge: 'تنفيذ داخلي تلقائي',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(autoReply);
        return;
      }

      // 3) Check In-App Search command ("ابحث لي عن ... داخل التطبيق")
      const searchQuery = hasVisionQuery ? null : extractInAppSearchQuery(clean);
      if (searchQuery && !looksLikeExternalSite) {
        const hits = searchAcrossWorkspace({
          query: searchQuery,
          tasks,
          agents,
          rules,
          projects,
        });
        const replyText =
          hits.length > 0
            ? `لقيتلك ${hits.length} نتيجة مطابقة لـ "${searchQuery}" جوه التطبيق: أقرب نتيجة هي "${hits[0].title}". فتحتهالك وتقدر تضغط على أي نتيجة تحت.`
            : `دورتلك جوه التطبيق على "${searchQuery}" ومفيش تطابق مباشر في المهام أو القواعد، تحب أبحث لك عنه على الإنترنت أو أنفذه كأمر جديد؟`;

        if (hits.length > 0) {
          if (hits[0].targetTaskId) {
            onOpenTaskWindow(hits[0].targetTaskId);
          } else {
            onSelectSection(hits[0].targetSection);
          }
        }

        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: replyText,
            intentBadge: `بحث داخلي (${hits.length})`,
            searchHits: hits,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(replyText);
        return;
      }

      // 3) Full AI Voice + Live Vision Command Execution via /api/agent/chat
      setProcessingCommand(true);
      try {
        const visionAttachments = cameraFrame
          ? [
              {
                name: 'live-camera-frame.jpg',
                mimeType: 'image/jpeg',
                data: cameraFrame,
              },
            ]
          : [];

        const response = await fetch(resolveApiUrl('/api/agent/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: clean,
            mode: 'auto',
            attachments: visionAttachments,
            history: voiceTurns.slice(-4).map((t) => ({
              role: t.sender === 'user' ? 'user' : 'model',
              text: t.text,
            })),
            rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
            activeTaskTitle: activeTask?.title,
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          actionType?: 'chat_reply' | 'create_task' | 'build_app' | 'decision_needed' | 'open_site';
          replyText?: string;
          voiceSummary?: string;
          requiresDecision?: boolean;
          decisionQuestion?: string;
          siteTarget?: string;
          taskPlan?: ChatTaskPlanPayload;
          generatedApp?: GeneratedAppPayload;
          sources?: Array<{ title: string; uri: string }>;
        };

        if (!response.ok || !data.ok) {
          const fallbackReply = `استلمت أمرك "${clean}" يا فندم، لكن الخادم محتاج ضبط مفتاح الذكاء الاصطناعي، ومع ذلك أقدر أفتحلك أي صفحة أو أبحثلك جوه التطبيق فوراً.`;
          setVoiceTurns((prev) => [
            ...prev,
            {
              id: `va-${Date.now()}`,
              sender: 'agent',
              text: data.error || fallbackReply,
              intentBadge: 'رد صوتي',
              timestamp: new Date().toTimeString().slice(0, 8),
            },
          ]);
          await speakWithMicPause(fallbackReply);
          return;
        }

        let createdTaskId: string | undefined;
        let intentBadge = cameraFrame ? 'تحليل رؤية + صوت' : 'أمر صوتي منفّذ';

        if (data.actionType === 'open_site' && data.siteTarget) {
          intentBadge = `فتح موقع: ${data.siteTarget}`;
          void onOpenSiteInBrowser?.(data.siteTarget, true);
        } else if (data.actionType === 'build_app' && data.generatedApp?.previewHtml) {
          createdTaskId = onBuildAppFromChat(
            data.generatedApp,
            clean || data.generatedApp.appTitle
          );
          intentBadge = `بناء تطبيق: ${data.generatedApp.appTitle}`;
        } else if (data.actionType === 'create_task' && data.taskPlan?.title) {
          createdTaskId = onCreateTaskFromChat(
            data.taskPlan,
            clean,
            Boolean(data.requiresDecision),
            data.decisionQuestion
          );
          intentBadge = `مهمة جديدة: ${data.taskPlan.title}`;
        }

        if (data.requiresDecision || data.actionType === 'decision_needed') {
          onTriggerDecisionAlert(
            'قرار مطلوب من الوكيل',
            data.decisionQuestion || data.replyText || 'الوكيل ينتظر قرارك.',
            createdTaskId ?? activeTask?.id
          );
          intentBadge = 'بانتظار قرارك';
        } else if (
          data.actionType !== 'build_app' &&
          data.actionType !== 'create_task' &&
          data.actionType !== 'open_site'
        ) {
          onAutoSyncCommandResult({
            title: cameraFrame ? 'رؤية وتحليل مباشر' : 'أمر صوتي منفّذ',
            egyptianSummary: data.voiceSummary || (data.replyText ?? '').slice(0, 180),
            promptText: clean,
            replyText: data.replyText || 'تم تنفيذ أمرك الصوتي بنجاح.',
            links: (data.sources ?? []).map((src) => ({
              label: src.title,
              url: src.uri,
              explanation: 'رابط مرتبط بالأمر الصوتي',
            })),
            taskId: activeTask?.id,
          });
        }

        const spoken = data.voiceSummary || data.replyText || 'تم تنفيذ أمرك بنجاح.';
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: data.replyText || spoken,
            intentBadge,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(spoken);
      } catch {
        const offlineMsg = `حصل مشكلة بسيطة في الشبكة أثناء تنفيذ "${clean}". جرب تقوله تاني أو افتح أي صفحة بصوتك.`;
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: offlineMsg,
            intentBadge: 'تنبيه اتصال',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(offlineMsg);
      } finally {
        setProcessingCommand(false);
      }
    },
    [
      activeTask?.id,
      activeTask?.title,
      agents,
      captureCameraFrame,
      onAutoSyncCommandResult,
      onBuildAppFromChat,
      onCreateTaskFromChat,
      onOpenNewTask,
      onOpenSiteInBrowser,
      onOpenTaskWindow,
      onSelectSection,
      onTriggerDecisionAlert,
      projects,
      rules,
      speakWithMicPause,
      tasks,
      voiceTurns,
      onExecutePhoneCommand,
    ]
  );

  const executeVoiceCommandRef = useRef(executeVoiceCommand);
  executeVoiceCommandRef.current = executeVoiceCommand;

  const startContinuousMic = useCallback(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => ContinuousSpeechRecognition;
      webkitSpeechRecognition?: new () => ContinuousSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!SpeechRec) {
      wantContinuousRef.current = false;
      setContinuousMicOn(false);
      setMicStatusNote(
        'المتصفح الحالي لا يدعم التعرّف التلقائي المستمر على المايك — يمكنك الكتابة في المربع أدناه وسيرد الوكيل صوتياً فوراً.'
      );
      return;
    }

    wantContinuousRef.current = true;
    setContinuousMicOn(true);
    setMicStatusNote('المايك المستمر شغّال الآن — تكلّم بحرية وسأعرض ترجمة كلامك مباشرة');

    const scheduleNextListen = (launchFn: () => void, delayMs: number) => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      restartTimerRef.current = setTimeout(() => {
        if (!wantContinuousRef.current) return;
        if (agentSpeakingRef.current || isAgentCurrentlySpeaking()) {
          scheduleNextListen(launchFn, 400);
          return;
        }
        launchFn();
      }, delayMs);
    };

    const launchRecognizer = () => {
      if (!wantContinuousRef.current) return;
      if (agentSpeakingRef.current || isAgentCurrentlySpeaking()) {
        scheduleNextListen(launchRecognizer, 400);
        return;
      }
      try {
        const rec = new SpeechRec();
        rec.lang = 'ar-EG';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        rec.onstart = () => {
          setMicStatusNote('المايك مفتوح ومستمر (ar-EG) — تكلّم الآن...');
        };

        rec.onresult = (ev) => {
          // Strict acoustic barrier: never capture interim or final words while speaker is active
          if (agentSpeakingRef.current || isAgentCurrentlySpeaking()) {
            setLiveInterimTranscript('');
            return;
          }
          let interim = '';
          const finals: string[] = [];
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const resItem = ev.results[i];
            const piece = resItem?.[0]?.transcript || '';
            if (resItem?.isFinal) {
              if (piece.trim()) finals.push(piece.trim());
            } else {
              interim += `${piece} `;
            }
          }
          setLiveInterimTranscript(interim.trim());
          if (finals.length > 0) {
            const fullFinal = finals.join(' ').trim();
            setLiveInterimTranscript('');
            if (isLikelySelfEchoTranscript(fullFinal)) {
              return;
            }
            setLastConfirmedTranscript(fullFinal);
            void executeVoiceCommandRef.current(fullFinal);
          }
        };

        rec.onerror = (ev) => {
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            wantContinuousRef.current = false;
            setContinuousMicOn(false);
            setMicStatusNote('يرجى السماح بإذن الميكروفون في المتصفح لتشغيل الاستماع المستمر.');
            return;
          }
          // Transient errors (no-speech, aborted, audio-capture, network) keep listening seamlessly
          if (wantContinuousRef.current) {
            scheduleNextListen(
              launchRecognizer,
              agentSpeakingRef.current || isAgentCurrentlySpeaking() ? 450 : 180
            );
          }
        };

        rec.onend = () => {
          if (wantContinuousRef.current) {
            scheduleNextListen(
              launchRecognizer,
              agentSpeakingRef.current || isAgentCurrentlySpeaking() ? 450 : 150
            );
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        setMicStatusNote('تعذر بدء الميكروفون — تأكد من إذن الصوت أو اكتب أمرك بالأسفل.');
        setContinuousMicOn(false);
        wantContinuousRef.current = false;
      }
    };

    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    launchRecognizer();
  }, []);

  useEffect(() => {
    return () => {
      wantContinuousRef.current = false;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    const handleCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (
        target.closest('[data-agent-companion="true"]') ||
        target.closest('[data-agent-choice-modal="true"]') ||
        target.closest('[role="alertdialog"]')
      ) {
        return;
      }

      const clickable = target.closest('button, [role="button"]') as HTMLElement | null;
      if (!clickable) return;

      if ((clickable as HTMLButtonElement).disabled) {
        return;
      }

      const rawLabel =
        clickable.getAttribute('data-agent-label') ||
        clickable.getAttribute('aria-label') ||
        clickable.getAttribute('title') ||
        clickable.innerText ||
        '';
      const cleanLabel = rawLabel.replace(/\s+/g, ' ').trim();
      if (!cleanLabel) return;

      const hintId = clickable.getAttribute('data-agent-hint') ?? undefined;
      const rect = clickable.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const reply = buildEgyptianAgentReply({
        buttonLabel: cleanLabel,
        hintId,
        activeSection,
        activeTask,
        engineStatus,
        demoPlaying,
        demoFrameIndex,
        agents,
      });

      // Keep UI clean: update selectedReply silently without rendering any floating marker over buttons
      setSelectedReply(reply);

      const nowTime = new Date().toTimeString().slice(0, 8);
      onRecordAction({
        id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        timestamp: nowTime,
        buttonLabel: cleanLabel,
        sectionId: activeSection,
        sectionTitle: SECTION_ARABIC_NAMES[activeSection],
        stageReached: reply.currentStage,
        stageTitle: reply.currentStageTitle,
        taskTitle: reply.taskTitle,
        summary: reply.functionExplanation,
      });
    };

    document.addEventListener('click', handleCaptureClick, true);
    return () => document.removeEventListener('click', handleCaptureClick, true);
  }, [
    activeSection,
    activeTask,
    engineStatus,
    demoPlaying,
    demoFrameIndex,
    agents,
    onRecordAction,
  ]);

  const activeReply =
    selectedReply ??
    buildEgyptianAgentReply({
      buttonLabel: 'غرفة التحكم',
      activeSection,
      activeTask,
      engineStatus,
      demoPlaying,
      demoFrameIndex,
      agents,
    });

  const handleOpenVoiceAssistant = useCallback(() => {
    setDrawerTab('voice');
    setDrawerOpen(true);
    if (!cameraOnRef.current) {
      void startCamera('user');
    }
    if (!hasGreetedCallRef.current) {
      hasGreetedCallRef.current = true;
      void speakWithMicPause(CALL_OPENING_GREETING).then(() => {
        startContinuousMic();
      });
    } else {
      startContinuousMic();
    }
  }, [speakWithMicPause, startContinuousMic, startCamera]);

  useEffect(() => {
    if (openCallRequested) {
      handleOpenVoiceAssistant();
      onCallRequestHandled?.();
    }
  }, [openCallRequested, handleOpenVoiceAssistant, onCallRequestHandled]);

  const handleCloseDrawer = () => {
    setDrawerOpen(false);
    stopContinuousMic();
    stopCamera();
    stopAgentTtsPlayback();
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncBottomNavVisibility = () => {
      if (externalStandalone) {
        setBottomNavVisible(false);
        return;
      }
      const navEl = document.querySelector('[data-mobile-bottom-nav="true"]') as HTMLElement | null;
      const isShown = Boolean(
        navEl && window.getComputedStyle(navEl).display !== 'none' && navEl.offsetHeight > 0
      );
      setBottomNavVisible(isShown);
    };
    syncBottomNavVisibility();
    window.addEventListener('resize', syncBottomNavVisibility);
    return () => window.removeEventListener('resize', syncBottomNavVisibility);
  }, [drawerOpen, externalStandalone]);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleBottomNavClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-mobile-bottom-nav="true"] button')) {
        setDrawerOpen(false);
      }
    };
    document.addEventListener('click', handleBottomNavClick, true);
    return () => document.removeEventListener('click', handleBottomNavClick, true);
  }, [drawerOpen]);

  useEffect(() => {
    if (externalStandalone && !cameraOnRef.current) {
      void startCamera('user');
    }
  }, [externalStandalone, startCamera]);

  useEffect(() => {
    const onResize = () => {
      setOrbPos((prev) => ({
        left: Math.min(Math.max(prev.left, 8), Math.max(8, window.innerWidth - 60)),
        top: Math.min(Math.max(prev.top, 64), Math.max(64, window.innerHeight - 120)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <div data-agent-companion="true">
      {/* Hidden Background Computer Vision Video Stream (Runs Silently in Background, Never Visible) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-px w-px overflow-hidden opacity-0"
      >
        <video ref={cameraVideoRef} autoPlay playsInline muted className="h-32 w-32" />
      </div>
      {/* Compact Draggable Floating Launcher — Never Covers Buttons or Commands */}
      <button
        type="button"
        onPointerDown={(e) => {
          dragStateRef.current = {
            dragging: true,
            moved: false,
            startX: e.clientX,
            startY: e.clientY,
            originLeft: orbPos.left,
            originTop: orbPos.top,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragStateRef.current.dragging) return;
          const dx = e.clientX - dragStateRef.current.startX;
          const dy = e.clientY - dragStateRef.current.startY;
          if (Math.hypot(dx, dy) > 6) {
            dragStateRef.current.moved = true;
          }
          const nextLeft = Math.min(
            Math.max(8, dragStateRef.current.originLeft + dx),
            Math.max(8, window.innerWidth - 60)
          );
          const nextTop = Math.min(
            Math.max(64, dragStateRef.current.originTop + dy),
            Math.max(64, window.innerHeight - 120)
          );
          setOrbPos({ left: nextLeft, top: nextTop });
        }}
        onPointerUp={(e) => {
          if (!dragStateRef.current.dragging) return;
          dragStateRef.current.dragging = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          try {
            window.localStorage.setItem(LAUNCHER_POS_KEY, JSON.stringify(orbPos));
          } catch {
            // ignore
          }
          if (!dragStateRef.current.moved) {
            handleOpenVoiceAssistant();
          }
        }}
        style={{ left: `${orbPos.left}px`, top: `${orbPos.top}px`, touchAction: 'none' }}
        aria-label="المساعد الشخصي للعميد (اسحب للتحريك أو انقر للتحدث)"
        title="المساعد الشخصي للعميد — اسحب للتحريك"
        className="fixed z-30 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-300/90 bg-gradient-to-br from-blue-600 via-emerald-500 to-indigo-600 text-white shadow-[0_12px_28px_-6px_rgba(37,99,235,0.45)] hover:scale-105 active:scale-95 transition-transform cursor-grab active:cursor-grabbing"
      >
        <MessageCircle className="h-5 w-5" aria-hidden="true" />
        <span
          className={`absolute -top-1 -right-1 h-3 w-3 rounded-full ring-2 ring-white ${
            continuousMicOn ? 'bg-red-500 animate-ping' : 'bg-emerald-400'
          }`}
        />
      </button>

      {/* Full-Screen Voice HUD & Egyptian Companion Window (Respects MobileBottomNav inside App, Full Page Outside) */}
      {drawerOpen && (
        <div
          className={`fixed top-0 inset-x-0 flex flex-col overflow-hidden bg-white ${
            bottomNavVisible
              ? 'bottom-[calc(53px+max(2px,env(safe-area-inset-bottom)))] z-40'
              : 'bottom-0 z-50'
          }`}
          role="dialog"
          aria-modal="true"
          aria-label="المساعد الشخصي للعميد ومتابعة المراحل"
        >
          <div className="w-full h-full flex flex-col overflow-hidden bg-white">
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-slate-200/80 bg-gradient-to-l from-blue-50 via-white to-emerald-50 px-3.5 sm:px-5 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 via-emerald-500 to-rose-500 text-white shadow-sm">
                  {drawerTab === 'voice' ? (
                    <Radio className={`h-5 w-5 ${continuousMicOn ? 'animate-pulse' : ''}`} />
                  ) : (
                    <Bot className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    {drawerTab === 'voice'
                      ? 'المساعد الشخصي للعميد — صوت ورؤية بالخلفية'
                      : 'متابعة الخطوات — شرح بالعامية المصرية'}
                  </h2>
                  <p className="text-[11px] text-slate-600 truncate">
                    {drawerTab === 'voice'
                      ? micStatusNote
                      : `الوكيل المتابع: ${activeReply.agentArabicName}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenPhoneSurfacePiP && (
                  <button
                    type="button"
                    onClick={() => void onOpenPhoneSurfacePiP()}
                    title="إظهار نافذة عائمة فوق التطبيقات"
                    aria-label="إظهار نافذة عائمة فوق التطبيقات"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    handleCloseDrawer();
                    onSelectSection('phone_guard');
                  }}
                  title="حارس الهاتف والتحكم الواقعي"
                  aria-label="حارس الهاتف والتحكم الواقعي"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                >
                  <Smartphone className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={handleCloseDrawer}
                  aria-label="إغلاق المساعد الصوتي"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="shrink-0 flex items-center gap-1.5 border-b border-slate-200/80 bg-slate-50/90 px-3.5 py-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerTab('voice');
                  startContinuousMic();
                }}
                className={`flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-colors ${
                  drawerTab === 'voice'
                    ? 'bg-gradient-to-l from-blue-600 to-emerald-500 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>المايك المستمر والتنقل</span>
              </button>

              <button
                type="button"
                onClick={() => setDrawerTab('guide')}
                className={`flex-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-colors ${
                  drawerTab === 'guide'
                    ? 'bg-amber-400 text-slate-950 shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                <span>متابعة المراحل ({activeReply.currentStage}/6)</span>
              </button>
            </div>

            {drawerTab === 'voice' ? (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 space-y-3">
                {/* Continuous Mic + Live Speech-to-Text Verification HUD */}
                <div
                  className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
                    continuousMicOn
                      ? 'border-blue-300 bg-gradient-to-br from-blue-50/90 via-white to-emerald-50/70'
                      : 'border-slate-200 bg-slate-50/80'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          continuousMicOn ? stopContinuousMic() : startContinuousMic()
                        }
                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-all ${
                          continuousMicOn
                            ? 'bg-red-600 text-white hover:bg-red-700 shadow-xs'
                            : 'bg-gradient-to-l from-blue-600 to-emerald-500 text-white hover:opacity-95'
                        }`}
                      >
                        {continuousMicOn ? (
                          <>
                            <MicOff className="h-3.5 w-3.5" />
                            <span>إيقاف المايك</span>
                          </>
                        ) : (
                          <>
                            <Mic className="h-3.5 w-3.5" />
                            <span>تشغيل المايك المستمر</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => (cameraOn ? stopCamera() : void startCamera())}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-all ${
                          cameraOn
                            ? 'border-emerald-400 bg-emerald-600 text-white shadow-xs'
                            : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{cameraOn ? 'الرؤية بالخلفية: نشطة' : 'تشغيل الرؤية بالخلفية'}</span>
                      </button>
                    </div>

                    {/* Live Animated Waveform */}
                    <div className="flex items-center gap-1 h-7" aria-hidden="true">
                      {[10, 18, 24, 15, 22, 12, 19].map((h, idx) => (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all ${
                            continuousMicOn
                              ? 'bg-gradient-to-t from-blue-600 to-emerald-400 animate-pulse'
                              : 'bg-slate-300'
                          }`}
                          style={{
                            height: continuousMicOn ? `${h}px` : '6px',
                            animationDelay: `${idx * 90}ms`,
                          }}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Commander Biometric Identity Bar ("حماده العميد") — Icon-Only, Zero Vision Images */}
                  <div className="rounded-xl border border-indigo-200/90 bg-white/95 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                            referenceProfile
                              ? 'bg-emerald-100 text-emerald-700 border border-emerald-300'
                              : 'bg-indigo-100 text-indigo-700'
                          }`}
                        >
                          {referenceProfile ? (
                            <ShieldCheck className="h-4 w-4" />
                          ) : (
                            <UserCheck className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900">
                              حارس الهوية: حماده العميد
                            </span>
                            {identityChecking && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 truncate">
                            {latestIdentityResult
                              ? latestIdentityResult.reasonArabic
                              : referenceProfile
                                ? 'يتم تصوير المتحدث عند كل أمر ومطابقته تلقائياً بصورة حماده العميد.'
                                : 'التقط أو ارفع صورة مرجعية لـ حماده العميد للتحقق البصري أثناء الكلام.'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleEnrollCommanderFromCamera()}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-700"
                        >
                          <Camera className="h-3 w-3" />
                          <span>{referenceProfile ? 'تحديث من الكاميرا' : 'تثبيت صورة حماده العميد'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => refPhotoInputRef.current?.click()}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <Upload className="h-3 w-3" />
                          <span>رفع</span>
                        </button>
                        <input
                          ref={refPhotoInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadCommanderReference(e.target.files?.[0])}
                        />
                      </div>
                    </div>

                    {latestIdentityResult && (
                      <div
                        className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                          latestIdentityResult.detectedPersonStatus === 'verified_commander'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : latestIdentityResult.detectedPersonStatus === 'unverified_mismatch' ||
                                latestIdentityResult.detectedPersonStatus === 'spoof_suspected'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-200'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1">
                          {latestIdentityResult.detectedPersonStatus === 'verified_commander' ? (
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                          )}
                          <span>
                            {latestIdentityResult.detectedPersonStatus === 'verified_commander'
                              ? `تم التأكد: المتحدث هو حماده العميد (${latestIdentityResult.confidencePercent}%)`
                              : latestIdentityResult.detectedPersonStatus === 'unverified_mismatch'
                                ? 'تنبيه: الشخص أمام الكاميرا غير مطابق لحماده العميد'
                                : latestIdentityResult.detectedPersonStatus === 'spoof_suspected'
                                  ? 'تنبيه أمني: صورة/شاشة غير حقيقية'
                                  : 'تم التصوير أثناء أخذ الأمر'}
                          </span>
                        </span>
                        <span className="font-mono tabular-nums text-[10px]">
                          {latestIdentityResult.checkedAt}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Silent Background Computer Vision Error Alert Only (Zero Visible Video Preview) */}
                  {cameraError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-800">
                      {cameraError}
                    </div>
                  )}

                  {/* Live Speech-to-Text Translation / Verification Box */}
                  <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-blue-700">
                        ترجمة صوتك المباشرة (مع عزل صدى الوكيل):
                      </span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {speakingReply
                          ? 'ECHO-GUARD'
                          : continuousMicOn
                            ? 'LIVE STT'
                            : 'PAUSED'}
                      </span>
                    </div>

                    <p className="min-h-[26px] text-xs sm:text-sm font-semibold text-slate-900 leading-relaxed break-words">
                      {liveInterimTranscript ? (
                        <span className="text-blue-700">{liveInterimTranscript}...</span>
                      ) : lastConfirmedTranscript ? (
                        <span className="text-emerald-800">
                          آخر ما تم نقله: "{lastConfirmedTranscript}"
                        </span>
                      ) : (
                        <span className="text-slate-400 font-normal">
                          تكلّم الآن (مثلاً: "افتح القواعد" أو "شايف إيه في الكاميرا" أو "افتح موقع يوتيوب")...
                        </span>
                      )}
                    </p>
                  </div>

                  {/* Quick Voice Command Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'افتح حارس الهاتف',
                      'اختبر السكرتير بدون شبكة',
                      'افتح القواعد',
                      'افتح صفحة فيسبوك',
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => void executeVoiceCommand(chip)}
                        className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                      >
                        "{chip}"
                      </button>
                    ))}
                  </div>
                </div>

                {/* Voice Conversation & Search Results Stream */}
                <div className="space-y-2.5">
                  {voiceTurns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`flex flex-col gap-1 ${
                        turn.sender === 'user' ? 'items-start' : 'items-end'
                      }`}
                    >
                      <div
                        className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed space-y-2 break-words ${
                          turn.sender === 'user'
                            ? 'bg-blue-600 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1.5 flex-1 min-w-0">
                            {turn.intentBadge && (
                              <span className="inline-block rounded-md bg-emerald-100 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                {turn.intentBadge}
                              </span>
                            )}
                            {turn.identityResult && (
                              <span className="block text-[10px] font-bold leading-snug text-white/90">
                                {turn.identityResult.detectedPersonStatus === 'verified_commander'
                                  ? `تحقق بالخلفية: حماده العميد (${turn.identityResult.confidencePercent}%)`
                                  : turn.identityResult.detectedPersonStatus === 'unverified_mismatch'
                                    ? 'تحقق بالخلفية: غير مطابق لحماده العميد'
                                    : 'تم التحقق بالرؤية الخلفية أثناء الأمر'}
                              </span>
                            )}
                            <p className="whitespace-pre-wrap break-words">{turn.text}</p>
                          </div>

                          {turn.sender === 'agent' && (
                            <button
                              type="button"
                              onClick={() => void speakWithMicPause(turn.text)}
                              aria-label="سماع الرد بصوت البنت المصرية"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                            >
                              <Volume2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {turn.searchHits && turn.searchHits.length > 0 && (
                          <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
                            {turn.searchHits.map((hit) => (
                              <button
                                key={hit.id}
                                type="button"
                                onClick={() => {
                                  if (hit.targetTaskId) {
                                    onOpenTaskWindow(hit.targetTaskId);
                                  } else {
                                    onSelectSection(hit.targetSection);
                                  }
                                }}
                                className="w-full text-right rounded-xl border border-blue-200 bg-white p-2 hover:bg-blue-50 transition-colors flex items-start justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <span className="text-[10px] font-bold text-blue-700">
                                    {hit.kindLabel}
                                  </span>
                                  <p className="text-xs font-bold text-slate-900 truncate">
                                    {hit.title}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {hit.subtitle}
                                  </p>
                                </div>
                                <Search className="h-3.5 w-3.5 text-blue-600 shrink-0 mt-1" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 px-1">
                        {turn.timestamp}
                      </span>
                    </div>
                  ))}

                  {processingCommand && (
                    <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>جاري تنفيذ أمرك الصوتي الآن...</span>
                    </div>
                  )}
                  <div ref={voiceTurnsEndRef} />
                </div>
                </div>

                {/* Pinned Bottom Composer Inside Full-Screen Assistant */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = voiceInputDraft.trim();
                    if (!text) return;
                    setVoiceInputDraft('');
                    void executeVoiceCommand(text);
                  }}
                  className="shrink-0 flex items-center gap-2 border-t border-slate-200/90 bg-white px-3.5 sm:px-5 py-3 w-full max-w-full min-w-0"
                >
                  <input
                    type="text"
                    value={voiceInputDraft}
                    onChange={(e) => setVoiceInputDraft(e.target.value)}
                    placeholder="أو اكتب / صحّح أي أمر لإرساله فوراً..."
                    className="h-11 min-w-0 w-full flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={processingCommand || !voiceInputDraft.trim()}
                    aria-label="إرسال الأمر الصوتي"
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 text-xs sm:text-sm font-bold text-white hover:opacity-95 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    <span>إرسال</span>
                  </button>
                </form>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4">
                {/* Button Function Explanation */}
                <div className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50/80 to-white p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700">
                      <Sparkles className="h-4 w-4 text-amber-500" aria-hidden="true" />
                      <span>الزرار اللي دوست عليه: "{activeReply.buttonTitle}"</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void speakWithMicPause(
                          `${activeReply.functionExplanation} ${activeReply.stopExplanation}`
                        )
                      }
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-bold text-rose-700"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>استمع</span>
                    </button>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                    {activeReply.functionExplanation}
                  </p>
                </div>

                {/* Stop Point & Current Stage Indicator */}
                <div
                  className={`rounded-2xl border p-4 space-y-3 ${
                    activeReply.isStoppedOrWaiting
                      ? 'border-amber-300 bg-amber-50/70'
                      : 'border-emerald-300 bg-emerald-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      {activeReply.isStoppedOrWaiting ? (
                        <PauseCircle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      )}
                      <span>إحنا واقفين فين دلوقتي؟ (المرحلة {activeReply.currentStage} من 6)</span>
                    </span>
                    <span className="text-[11px] font-semibold text-slate-700">
                      {activeReply.currentStageTitle}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                    {activeReply.stopExplanation}
                  </p>

                  {/* Mini 6-stage visual progress tracker */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
                    {PIPELINE_STAGE_DEFINITIONS.map((st) => {
                      const isDone = st.stepNumber < activeReply.currentStage;
                      const isHere = st.stepNumber === activeReply.currentStage;
                      return (
                        <div
                          key={st.stepNumber}
                          className={`rounded-xl border px-2 py-1.5 text-center transition-colors ${
                            isDone
                              ? 'border-emerald-300 bg-emerald-100/80 text-emerald-900'
                              : isHere
                                ? activeReply.isStoppedOrWaiting
                                  ? 'border-amber-400 bg-amber-400 text-slate-950 font-bold shadow-xs'
                                  : 'border-blue-500 bg-blue-600 text-white font-bold shadow-xs'
                                : 'border-slate-200 bg-white/80 text-slate-500'
                          }`}
                        >
                          <div className="font-mono text-[10px] font-bold">{st.stepNumber}</div>
                          <div className="text-[10px] leading-tight truncate">{st.shortTitle}</div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="rounded-xl border border-white/80 bg-white/85 px-3 py-2 text-xs text-slate-700">
                    <strong className="text-blue-700">الخطوة الجاية اللي أنصحك بيها: </strong>
                    <span>{activeReply.nextStepAdvice}</span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleCloseDrawer();
                      onNavigateToStages();
                    }}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-l from-amber-400 to-yellow-400 px-4 py-2 text-xs font-bold text-slate-950 hover:opacity-95 whitespace-nowrap shadow-xs"
                  >
                    <GitBranch className="h-4 w-4" aria-hidden="true" />
                    <span>عرض الرسم البياني لكل المراحل</span>
                  </button>

                  {engineStatus === 'disconnected' && (
                    <button
                      type="button"
                      onClick={() => {
                        handleCloseDrawer();
                        onNavigateToSettings();
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                    >
                      <span>ربط محرك التنفيذ</span>
                    </button>
                  )}
                </div>

                {/* Live User Action & Stage Trail */}
                <div className="space-y-2 border-t border-slate-200/80 pt-3">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                    <span className="inline-flex items-center gap-1.5">
                      <History className="h-4 w-4 text-blue-600" aria-hidden="true" />
                      <span>متابعة خطواتك والمراحل اللي وصلنالها</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {actionLog.length} خطوة
                    </span>
                  </div>

                  {actionLog.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                      كل زرار هتضغط عليه في التطبيق هيتسجّل هنا تلقائياً مع المرحلة اللي وصلنالها وشرح وظيفته.
                    </p>
                  ) : (
                    <ul className="max-h-44 overflow-y-auto space-y-1.5">
                      {actionLog.slice(0, 12).map((item) => (
                        <li
                          key={item.id}
                          className="flex items-start justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900">"{item.buttonLabel}"</span>
                              <span className="text-[11px] font-semibold text-blue-700">
                                · مرحلة {item.stageReached}/6 ({item.stageTitle})
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">
                              في قسم: {item.sectionTitle}
                            </p>
                          </div>
                          <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                            {item.timestamp}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
