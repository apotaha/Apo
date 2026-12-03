import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Globe,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Video,
  Volume2,
  VolumeX,
  Workflow,
  X,
} from 'lucide-react';
import type {
  AgentDecisionChoice,
  AgentRule,
  AgentTask,
  GeneratedVideoStory,
  SuggestedChatChoice,
  VisionImageAnalysisReport,
  WhatsAppConfig,
} from '../../types/workspace';
import { agentRulesService } from '../../services/agentRulesService';
import { resolveApiUrl } from '../../services/apiBaseUrl';
import { buildWorkspaceAwarenessSummary } from '../../services/assistantLiveBridge';
import {
  GeminiLiveSessionController,
  speakAgentTextViaGeminiTts,
  speakEgyptianVoice,
  stopAgentTtsPlayback,
} from '../../services/geminiLiveAudioService';
import {
  extractVideoKeyframesForAnalysis,
  formatVideoDuration,
  type ExtractedVideoPackage,
} from '../../services/videoLayerExtractor';
import { AiVideoStoryPlayer } from './AiVideoStoryPlayer';
import {
  appendSavedChatArchive,
  buildSpokenReviewOfCommands,
  recordOrderedCommand,
  updateOrderedCommand,
} from '../../services/orderedCommandHistoryService';
import { OrderedCommandsProgressPanel } from '../common/OrderedCommandsProgressPanel';

const HUB_MESSAGES_STORAGE_KEY = 'madar_hub_messages_v1';

export interface GeneratedAppPayload {
  appTitle: string;
  summary: string;
  previewHtml: string;
  files: Array<{ path: string; language: string; content: string }>;
}

export interface ChatTaskPlanPayload {
  title: string;
  agentSpecialty?: string;
  steps?: string[];
  suggestedTimeLabel?: string;
}

interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl: string;
  kind: 'image' | 'video';
  source?: 'upload' | 'camera';
}

interface HubMessage {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  timestamp: string;
  attachments?: Array<{ name: string; kind: 'image' | 'video'; previewUrl: string }>;
  sources?: Array<{ title: string; uri: string }>;
  createdTaskId?: string;
  createdTaskTitle?: string;
  scheduledTaskId?: string;
  scheduledLabel?: string;
  proposedTaskPlan?: ChatTaskPlanPayload;
  suggestedChoices?: SuggestedChatChoice[];
  sourcePrompt?: string;
  builtApp?: GeneratedAppPayload;
  videoStory?: GeneratedVideoStory;
  liveUrl?: string;
  storedInR2?: boolean;
  visionAnalysis?: VisionImageAnalysisReport;
  decisionHandled?: 'approved' | 'rejected';
  siteTarget?: string;
  requiresDecision?: boolean;
  decisionQuestion?: string;
  telegramResult?: any;
}

export interface ChatCommandSyncPayload {
  title: string;
  egyptianSummary: string;
  promptText: string;
  replyText: string;
  links?: Array<{ label: string; url: string; explanation: string }>;
  taskId?: string;
}

interface AgentCommandHubProps {
  activeTask?: AgentTask;
  rules: AgentRule[];
  whatsAppConfig: WhatsAppConfig;
  whatsAppServerReady: boolean;
  agentVoiceEnabled: boolean;
  onToggleAgentVoice: () => void;
  onCreateTaskFromChat: (
    plan: ChatTaskPlanPayload,
    originalPrompt: string,
    requiresDecision: boolean,
    decisionQuestion?: string
  ) => string;
  onScheduleTaskFromChat?: (
    plan: ChatTaskPlanPayload,
    originalPrompt: string,
    scheduledDate: string,
    scheduledTime: string
  ) => { taskId: string; scheduleId: string };
  onBuildAppFromChat: (
    app: GeneratedAppPayload,
    originalPrompt: string
  ) => string;
  onTriggerDecisionAlert: (
    title: string,
    question: string,
    taskId?: string,
    choices?: AgentDecisionChoice[]
  ) => void;
  onAutoSyncCommandResult?: (payload: ChatCommandSyncPayload) => void;
  onOpenSiteInBrowser?: (siteTarget: string, autoTriggered?: boolean) => Promise<void> | void;
  onOpenTaskWindow: (taskId: string) => void;
  onOpenCodeTab: () => void;
  onOpenTelegramStudio?: () => void;
  onOpenExecutedCommands?: () => void;
}

type ChatMode = 'auto' | 'vision' | 'search' | 'plan_task' | 'build_app' | 'video_story';

const MODE_LABELS: Array<{ id: ChatMode; label: string; icon: typeof Sparkles }> = [
  { id: 'auto', label: 'الوضع الذكي الشامل', icon: Sparkles },
  { id: 'vision', label: 'الرؤية الحاسوبية (صورة / كاميرا)', icon: Eye },
  { id: 'video_story', label: 'فيديو AI بأصوات مصرية', icon: Film },
  { id: 'search', label: 'بحث الويب والمصادر', icon: Search },
  { id: 'plan_task', label: 'إنشاء خطة ومهمة', icon: Workflow },
  { id: 'build_app', label: 'بناء موقع أو تطبيق كامل', icon: Code2 },
];

export function AgentCommandHub({
  activeTask,
  rules,
  whatsAppConfig,
  whatsAppServerReady,
  agentVoiceEnabled,
  onToggleAgentVoice,
  onCreateTaskFromChat,
  onScheduleTaskFromChat,
  onBuildAppFromChat,
  onTriggerDecisionAlert,
  onAutoSyncCommandResult,
  onOpenSiteInBrowser,
  onOpenTaskWindow,
  onOpenCodeTab,
  onOpenTelegramStudio,
  onOpenExecutedCommands,
}: AgentCommandHubProps) {
  const [mode, setMode] = useState<ChatMode>('auto');
  const [chatProvider, setChatProvider] = useState<'gemini' | 'groq'>('gemini');
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [scheduleDraftByMsgId, setScheduleDraftByMsgId] = useState<
    Record<string, { open: boolean; date: string; time: string }>
  >({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [messages, setMessages] = useState<HubMessage[]>(() => {
    const welcome: HubMessage[] = [
      {
        id: 'hub-welcome',
        sender: 'agent',
        text: 'أهلاً بك يا فندم في المحادثة الشاملة! تقدر هنا تكلمني لايف بالصوت والكاميرا (يراني أثناء الكلام)، ترفع صور لقراءتها وتحليلها بدقة، تحلّل أي فيديو (من دقيقة حتى ساعة+) بالرابط أو الرفع وتعيد إنتاجه بشخصيات جديدة وتصميم عالي الجودة، أو تطلب فتح أي موقع بأمان.',
        timestamp: new Date().toTimeString().slice(0, 8),
      },
    ];
    if (typeof window === 'undefined') return welcome;
    try {
      const saved = window.localStorage.getItem(HUB_MESSAGES_STORAGE_KEY);
      if (!saved) return welcome;
      const parsed = JSON.parse(saved) as HubMessage[];
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : welcome;
    } catch {
      return welcome;
    }
  });

  // Gemini Live voice + 1 FPS computer vision state
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>(
    'idle'
  );
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [liveAgentTranscript, setLiveAgentTranscript] = useState('');
  const [liveCameraOn, setLiveCameraOn] = useState(false);
  const [liveCameraFacing, setLiveCameraFacing] = useState<'user' | 'environment'>('user');
  const [liveCameraError, setLiveCameraError] = useState<string | null>(null);

  // Long-Video Analyzer & Character Recast Studio state
  const [videoSourceUrl, setVideoSourceUrl] = useState('');
  const [recastCharacterPrompt, setRecastCharacterPrompt] = useState(
    'استبدل الشخصيات الأصلية بشخصيات جديدة بالكامل: طفل مصري ذكي، وشاب مصري أنيق، وبنت مصرية محترفة'
  );
  const [extractedLongVideo, setExtractedLongVideo] = useState<ExtractedVideoPackage | null>(
    null
  );
  const [extractingVideoFrames, setExtractingVideoFrames] = useState(false);

  // Composer Standalone Camera Capture (Front/Rear) for Computer Vision
  const [composerCameraOpen, setComposerCameraOpen] = useState(false);
  const [composerCameraFacing, setComposerCameraFacing] = useState<'user' | 'environment'>(
    'environment'
  );
  const [composerCameraError, setComposerCameraError] = useState<string | null>(null);

  // Live Vision + ElevenLabs Readiness Diagnostics
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagStatus, setDiagStatus] = useState<{
    geminiConfigured: boolean;
    geminiLiveOk: boolean;
    geminiMessage: string;
    elevenLabsConfigured: boolean;
    elevenLiveOk: boolean;
    elevenMessage: string;
    checkedAt?: string;
  } | null>(null);

  const liveControllerRef = useRef<GeminiLiveSessionController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const longVideoFileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveFrameTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const composerVideoRef = useRef<HTMLVideoElement | null>(null);
  const composerStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        // Persist stripped messages (avoid blowing localStorage quota with giant base64 attachments)
        const compact = messages.slice(-60).map((m) => ({
          ...m,
          attachments: undefined,
        }));
        window.localStorage.setItem(HUB_MESSAGES_STORAGE_KEY, JSON.stringify(compact));
      } catch {
        // ignore storage quota errors
      }
      const newest = messages[messages.length - 1];
      if (newest && newest.id !== 'hub-welcome') {
        appendSavedChatArchive({
          id: newest.id,
          sender: newest.sender,
          text: newest.text,
          channel: 'hub',
          timestamp: newest.timestamp,
          linkedTaskId: newest.createdTaskId,
        });
      }
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const stopLiveCamera = () => {
    if (liveFrameTimerRef.current) {
      clearInterval(liveFrameTimerRef.current);
      liveFrameTimerRef.current = null;
    }
    liveStreamRef.current?.getTracks().forEach((t) => t.stop());
    liveStreamRef.current = null;
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
    setLiveCameraOn(false);
  };

  const startLiveCamera = async (facing: 'user' | 'environment' = liveCameraFacing) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setLiveCameraError('المتصفح الحالي لا يدعم الكاميرا المباشرة.');
      return;
    }
    setLiveCameraError(null);
    try {
      stopLiveCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      liveStreamRef.current = stream;
      setLiveCameraFacing(facing);
      setLiveCameraOn(true);

      setTimeout(() => {
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          void liveVideoRef.current.play().catch(() => undefined);
        }
      }, 40);

      liveFrameTimerRef.current = setInterval(() => {
        const video = liveVideoRef.current;
        if (!video || video.readyState < 2 || !video.videoWidth) return;
        const maxDim = 512;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(160, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(120, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpegBase64 = canvas.toDataURL('image/jpeg', 0.72).split(',')[1] || '';
        if (jpegBase64) {
          liveControllerRef.current?.sendVideoFrame(jpegBase64);
        }
      }, 1000);
    } catch (err) {
      stopLiveCamera();
      setLiveCameraError(
        err instanceof Error ? `تعذر فتح الكاميرا: ${err.message}` : 'يرجى السماح بإذن الكاميرا.'
      );
    }
  };

  const runVisionVoiceDiagnostics = async (liveTest = false) => {
    setDiagLoading(true);
    try {
      const res = await fetch(
        resolveApiUrl(`/api/system/vision-voice-diagnostics${liveTest ? '?liveTest=1' : ''}`)
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        geminiConfigured: boolean;
        geminiLiveOk: boolean;
        geminiMessage: string;
        elevenLabsConfigured: boolean;
        elevenLiveOk: boolean;
        elevenMessage: string;
        checkedAt?: string;
      };
      setDiagStatus(data);
    } catch {
      // Ignore silent network failure
    } finally {
      setDiagLoading(false);
    }
  };

  const stopComposerCamera = () => {
    composerStreamRef.current?.getTracks().forEach((t) => t.stop());
    composerStreamRef.current = null;
    if (composerVideoRef.current) {
      composerVideoRef.current.srcObject = null;
    }
    setComposerCameraOpen(false);
  };

  const startComposerCamera = async (
    facing: 'user' | 'environment' = composerCameraFacing
  ) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setComposerCameraError('المتصفح الحالي لا يدعم تشغيل الكاميرا المباشرة.');
      return;
    }
    setComposerCameraError(null);
    try {
      composerStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      composerStreamRef.current = stream;
      setComposerCameraFacing(facing);
      setComposerCameraOpen(true);
      setTimeout(() => {
        if (composerVideoRef.current) {
          composerVideoRef.current.srcObject = stream;
          void composerVideoRef.current.play().catch(() => undefined);
        }
      }, 45);
    } catch (err) {
      stopComposerCamera();
      setComposerCameraError(
        err instanceof Error
          ? `تعذر فتح الكاميرا: ${err.message}`
          : 'يرجى السماح بإذن الكاميرا لالتقاط الصورة.'
      );
    }
  };

  useEffect(() => {
    void runVisionVoiceDiagnostics(false);
    return () => {
      stopLiveCamera();
      stopComposerCamera();
      liveControllerRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    liveControllerRef.current?.setSpeakerMuted(!agentVoiceEnabled);
    if (!agentVoiceEnabled) {
      stopAgentTtsPlayback();
    }
  }, [agentVoiceEnabled]);

  const handleLongVideoFilePicked = async (file: File | undefined) => {
    if (!file) return;
    setErrorBanner(null);
    setExtractingVideoFrames(true);
    try {
      const result = await extractVideoKeyframesForAnalysis(file, 10);
      setExtractedLongVideo(result);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'تعذر استخراج إطارات الفيديو — تأكد من صيغة الفيديو (MP4 / WebM).'
      );
    } finally {
      setExtractingVideoFrames(false);
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList) return;
    const next: AttachmentItem[] = [];
    for (const file of Array.from(fileList).slice(0, 4)) {
      const isImage = file.type.startsWith('image/');
      const isVideo = file.type.startsWith('video/');
      if (!isImage && !isVideo) continue;
      if (isVideo) {
        // Use temporal keyframe extractor automatically so even 1-hour videos work seamlessly
        setMode('video_story');
        await handleLongVideoFilePicked(file);
        continue;
      }
      if (file.size > 14 * 1024 * 1024) {
        setErrorBanner(`الصورة "${file.name}" أكبر من 14 ميجابايت؛ اختر صورة أصغر.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      const base64Data = dataUrl.split(',')[1] || '';
      if (!base64Data) continue;
      next.push({
        id: `att-${Date.now()}-${Math.random()}`,
        name: file.name,
        mimeType: file.type,
        base64Data,
        previewUrl: dataUrl,
        kind: 'image',
        source: 'upload',
      });
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
    if (next.length > 0 && mode === 'auto') {
      setMode('vision');
    }
  };

  const toggleLiveSession = async () => {
    if (liveStatus === 'live' || liveStatus === 'connecting') {
      stopLiveCamera();
      liveControllerRef.current?.stop();
      liveControllerRef.current = null;
      setLiveStatus('idle');
      setLiveNotice(null);
      setAudioLevel(0);
      return;
    }

    setLiveUserTranscript('');
    setLiveAgentTranscript('أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟');
    const controller = new GeminiLiveSessionController({
      onStatusChange: (status, msg) => {
        setLiveStatus(status);
        if (msg) setLiveNotice(msg);
        if (status === 'idle' || status === 'error') {
          stopLiveCamera();
        }
      },
      onInputTranscript: (txt) => {
        setLiveUserTranscript((prev) => `${prev} ${txt}`.trim());
      },
      onOutputTranscript: (txt) => {
        setLiveAgentTranscript((prev) => `${prev} ${txt}`.trim());
      },
      onAudioLevel: (lvl) => setAudioLevel(lvl),
    });
    controller.setSpeakerMuted(!agentVoiceEnabled);
    controller.setMicMuted(micMuted);
    liveControllerRef.current = controller;
    await controller.start();
    if (agentVoiceEnabled) {
      void speakEgyptianVoice(
        'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟',
        'egyptian_female'
      );
    }
  };

  const handleSpeakEgyptianFemale = async (id: string, text: string) => {
    setSpeakingId(id);
    try {
      const res = await speakEgyptianVoice(text, 'egyptian_female');
      if (!res.ok && res.error) {
        setErrorBanner(res.error);
      }
    } finally {
      setSpeakingId((curr) => (curr === id ? null : curr));
    }
  };

  const handleSend = async (
    overrideText?: string,
    overrideMode?: ChatMode,
    overrideAttachments?: AttachmentItem[]
  ) => {
    const promptText = (overrideText ?? input).trim();
    const activeMode = overrideMode ?? mode;
    const sentAttachments = overrideAttachments ?? [...attachments];
    const hasVideoSource = Boolean(videoSourceUrl.trim() || extractedLongVideo);
    if (
      !promptText &&
      sentAttachments.length === 0 &&
      !(activeMode === 'video_story' && hasVideoSource)
    ) {
      if (activeMode === 'vision') {
        setErrorBanner(
          'ارفع صورة من زر المعرض أو التقط صورة مباشرة بالكاميرا ليحللها نموذج الرؤية الحاسوبية.'
        );
      }
      return;
    }

    setErrorBanner(null);
    const nowTime = new Date().toTimeString().slice(0, 8);

    const displayUserText =
      promptText ||
      (extractedLongVideo
        ? `تحليل وإعادة إنتاج فيديو "${extractedLongVideo.fileName}" (${extractedLongVideo.durationLabel}) بشخصيات جديدة`
        : videoSourceUrl.trim()
          ? `تحليل وإعادة إنتاج الفيديو من الرابط: ${videoSourceUrl.trim()}`
          : sentAttachments[0]?.source === 'camera'
            ? 'تحليل الصورة الملتقطة بالكاميرا بنموذج الرؤية الحاسوبية'
            : 'تحليل الصورة المرفوعة بنموذج الرؤية الحاسوبية');

    const userMsg: HubMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: displayUserText,
      timestamp: nowTime,
      attachments: sentAttachments.map((a) => ({
        name: a.name,
        kind: a.kind,
        previewUrl: a.previewUrl,
      })),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    if (!overrideAttachments) setAttachments([]);

    if (
      /(راجع|مراجعة|الأوامر\s*المنفذة|الأوامر\s*التي\s*تم|أقرب\s*أمر)/i.test(displayUserText) &&
      !/(افتح\s*صفحة)/i.test(displayUserText)
    ) {
      const reviewSummary = buildSpokenReviewOfCommands();
      setMessages((prev) => [
        ...prev,
        {
          id: `rev-${Date.now()}`,
          sender: 'agent',
          text: reviewSummary,
          timestamp: new Date().toTimeString().slice(0, 8),
        },
      ]);
      if (agentVoiceEnabled) {
        void speakEgyptianVoice(reviewSummary, 'egyptian_female');
      }
      return;
    }

    setLoading(true);

    const wantsVideoStory =
      activeMode === 'video_story' ||
      hasVideoSource ||
      (activeMode === 'auto' &&
        sentAttachments.length === 0 &&
        /(انش[اأإ]|اعمل|اصنع|جهّز|عاوز|عايز|شبيه).*فيديو|فيديو.*(ذكاء|صناعي|اصطناعي|اطفال|طفل|شاب|امر[اأ]ة|طبقات|شخصيات)/i.test(
          promptText
        ));

    const firstImageAttachment = sentAttachments.find((a) => a.kind === 'image');
    const wantsComputerVision =
      !wantsVideoStory &&
      Boolean(firstImageAttachment) &&
      (activeMode === 'vision' || activeMode === 'auto');

    try {
      if (activeMode === 'vision' && !firstImageAttachment) {
        setMessages((prev) => [
          ...prev,
          {
            id: `vis-hint-${Date.now()}`,
            sender: 'agent',
            text: 'نموذج الرؤية الحاسوبية جاهز! من فضلك ارفع صورة أو اضغط على أيقونة الكاميرا بالأسفل لالتقاط صورة مباشرة، وسأقوم بتحليلها واستخراج النصوص والأجسام والقرارات المهمة فوراً.',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        return;
      }

      if (wantsComputerVision && firstImageAttachment) {
        const visionRes = await fetch(resolveApiUrl('/api/vision/analyze-image'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: firstImageAttachment.base64Data,
            mimeType: firstImageAttachment.mimeType,
            prompt: promptText,
            source: firstImageAttachment.source ?? 'upload',
            rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
          }),
        });
        const visionData = (await visionRes.json()) as {
          ok?: boolean;
          error?: string;
          analysis?: VisionImageAnalysisReport;
        };

        if (!visionRes.ok || !visionData.ok || !visionData.analysis) {
          const errText = visionData.error || 'تعذر تشغيل تحليل الرؤية الحاسوبية.';
          setErrorBanner(errText);
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              sender: 'agent',
              text: errText,
              timestamp: new Date().toTimeString().slice(0, 8),
            },
          ]);
          return;
        }

        const analysis = visionData.analysis;
        const visOrder = recordOrderedCommand({
          commandText: displayUserText,
          source: 'command_hub',
          progressPercent: 100,
          status: analysis.requiresImportantDecision ? 'paused' : 'completed',
          latestCheckpointNote: analysis.titleArabic,
        });
        updateOrderedCommand(visOrder.id, {
          assistantReply: analysis.spokenSummaryEgyptian || analysis.sceneOverviewArabic,
        });

        if (analysis.requiresImportantDecision && analysis.importantDecisionQuestion) {
          onTriggerDecisionAlert(
            'قرار مهم مكتشف عبر الرؤية الحاسوبية',
            analysis.importantDecisionQuestion,
            activeTask?.id
          );
        }

        onAutoSyncCommandResult?.({
          title: analysis.titleArabic,
          egyptianSummary: analysis.spokenSummaryEgyptian,
          promptText: displayUserText,
          replyText: `${analysis.sceneOverviewArabic}\n\nالنص المستخرج (OCR):\n${analysis.extractedTextOcr}\n\nالفحص الأمني:\n${analysis.securityAndPrivacyNotes}`,
          taskId: activeTask?.id,
        });

        setMessages((prev) => [
          ...prev,
          {
            id: `vis-${Date.now()}`,
            sender: 'agent',
            text: analysis.spokenSummaryEgyptian || analysis.sceneOverviewArabic,
            timestamp: analysis.analyzedAt || new Date().toTimeString().slice(0, 8),
            visionAnalysis: analysis,
            requiresDecision: analysis.requiresImportantDecision,
            decisionQuestion: analysis.importantDecisionQuestion,
          },
        ]);

        if (agentVoiceEnabled && analysis.spokenSummaryEgyptian) {
          void speakEgyptianVoice(analysis.spokenSummaryEgyptian, 'egyptian_female');
        }
        return;
      }

      if (wantsVideoStory) {
        const useAnalyzeEndpoint = Boolean(videoSourceUrl.trim() || extractedLongVideo);
        const videoRes = await fetch(
          resolveApiUrl(useAnalyzeEndpoint ? '/api/video/analyze-and-recreate' : '/api/agent/video-story'),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              useAnalyzeEndpoint
                ? {
                    videoUrl: videoSourceUrl.trim() || undefined,
                    videoFileName: extractedLongVideo?.fileName,
                    durationLabel: extractedLongVideo?.durationLabel,
                    durationSec: extractedLongVideo?.durationSeconds,
                    aspectRatioLabel: extractedLongVideo?.aspectRatioLabel,
                    keyframes: extractedLongVideo?.keyframes,
                    characterReplacementPrompt: recastCharacterPrompt.trim(),
                    prompt: promptText,
                    rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
                  }
                : {
                    prompt: promptText,
                    rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
                  }
            ),
          }
        );
        const videoData = (await videoRes.json()) as {
          ok?: boolean;
          error?: string;
          videoStory?: GeneratedVideoStory;
          liveUrl?: string;
          storedInR2?: boolean;
          r2ObjectUrl?: string;
        };

        if (!videoRes.ok || !videoData.ok || !videoData.videoStory) {
          const errText = videoData.error || 'تعذر إنشاء الفيديو الصوتي.';
          setErrorBanner(errText);
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              sender: 'agent',
              text: errText,
              timestamp: new Date().toTimeString().slice(0, 8),
            },
          ]);
          return;
        }

        let liveUrl = videoData.liveUrl;
        let storedInR2 = Boolean(videoData.storedInR2);
        if (!liveUrl) {
          try {
            const r2Res = await fetch(resolveApiUrl('/api/cloudflare/r2/upload'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: videoData.videoStory.title,
                kind: 'video_story',
                videoStory: videoData.videoStory,
              }),
            });
            const r2Data = (await r2Res.json().catch(() => ({}))) as {
              ok?: boolean;
              liveUrl?: string;
              storedInR2?: boolean;
            };
            if (r2Res.ok && r2Data.ok && r2Data.liveUrl) {
              liveUrl = r2Data.liveUrl;
              storedInR2 = Boolean(r2Data.storedInR2);
            }
          } catch {
            // Non-fatal if upload fails
          }
        }

        const layerNote = videoData.videoStory.layerAnalysis
          ? ` مع تحليل الطبقات الـ 4 واستبدال الشخصيات بـ (${videoData.videoStory.layerAnalysis.recastCharacters
              .map((c) => c.newCharacterName)
              .join('، ')})`
          : '';
        const storageNote = storedInR2
          ? ' وتم حفظه داخل Cloudflare R2 مع تجهيز الرابط المباشر.'
          : liveUrl
            ? ' وتم تجهيز رابط المشاهدة المباشر على الخادم.'
            : '';
        const replyText = `جهزتلك فيديو HD "${videoData.videoStory.title}"${layerNote} بأصوات مصرية متعددة (${videoData.videoStory.scenes
          .map((s) => s.recastCharacterName || s.characterLabel)
          .join('، ')}).${storageNote}`;
        const replyMessage: HubMessage = {
          id: `v-${Date.now()}`,
          sender: 'agent',
          text: replyText,
          timestamp: new Date().toTimeString().slice(0, 8),
          videoStory: videoData.videoStory,
          liveUrl,
          storedInR2,
        };
        setMessages((prev) => [...prev, replyMessage]);

        const videoLinks: Array<{ label: string; url: string; explanation: string }> = [];
        if (liveUrl) {
          videoLinks.push({
            label: storedInR2 ? 'رابط الفيديو داخل Cloudflare R2' : 'رابط مشاهدة الفيديو المباشر',
            url: liveUrl,
            explanation: 'صفحة مشاهدة وتشغيل الفيديو كاملةً بالصوت',
          });
        }
        if (videoData.videoStory.sourceUrl) {
          videoLinks.push({
            label: 'رابط الفيديو المرجعي الذي تم تحليله',
            url: videoData.videoStory.sourceUrl,
            explanation: 'مصدر تحليل الطبقات وبناء الفيديو المشابه بشخصيات جديدة',
          });
        }

        onAutoSyncCommandResult?.({
          title: `فيديو HD جاهز: ${videoData.videoStory.title}`,
          egyptianSummary: replyText,
          promptText: displayUserText,
          replyText: `${replyText}${liveUrl ? `\n\n🔗 رابط المشاهدة المباشر:\n${liveUrl}` : ''}\n\nملخص المشاهد:\n${videoData.videoStory.scenes
            .map((s) => `• ${s.recastCharacterName || s.characterLabel}: ${s.egyptianDialogue}`)
            .join('\n')}`,
          links: videoLinks.length > 0 ? videoLinks : undefined,
          taskId: activeTask?.id,
        });

        if (agentVoiceEnabled) {
          void speakEgyptianVoice(replyText, 'egyptian_female');
        }
        return;
      }

      const response = await fetch(resolveApiUrl('/api/agent/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: promptText,
          mode: activeMode,
          provider: chatProvider,
          attachments: sentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            data: a.base64Data,
          })),
          history: messages.slice(-6).map((m) => ({
            role: m.sender === 'user' ? 'user' : 'model',
            text: m.text,
          })),
          rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
          activeTaskTitle: activeTask?.title,
          screenContext: buildWorkspaceAwarenessSummary({ activeTaskTitle: activeTask?.title }),
        }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        actionType?:
          | 'chat_reply'
          | 'create_task'
          | 'build_app'
          | 'decision_needed'
          | 'open_site'
          | 'telegram_factory';
        executionRequested?: boolean;
        replyText?: string;
        voiceSummary?: string;
        requiresDecision?: boolean;
        decisionQuestion?: string;
        decisionChoices?: AgentDecisionChoice[];
        suggestedChoices?: SuggestedChatChoice[];
        siteTarget?: string;
        taskPlan?: ChatTaskPlanPayload;
        proposedTaskPlan?: ChatTaskPlanPayload;
        generatedApp?: GeneratedAppPayload;
        telegramResult?: any;
        sources?: Array<{ title: string; uri: string }>;
      };

      if (!response.ok || !data.ok) {
        const errText = data.error || 'تعذر تنفيذ الطلب من الخادم.';
        setErrorBanner(errText);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            sender: 'agent',
            text: errText,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        return;
      }

      let createdTaskId: string | undefined;
      let createdTaskTitle: string | undefined;
      let builtApp: GeneratedAppPayload | undefined;
      let builtLiveUrl: string | undefined;
      let builtStoredInR2 = false;

      const shouldExecuteTaskNow =
        data.actionType === 'create_task' &&
        Boolean(data.taskPlan?.title) &&
        (data.executionRequested === true || activeMode === 'plan_task');

      if (data.actionType === 'open_site' && data.siteTarget) {
        void onOpenSiteInBrowser?.(data.siteTarget, true);
        const siteEntry = recordOrderedCommand({
          commandText: displayUserText,
          source: 'command_hub',
          progressPercent: 100,
          status: 'completed',
          targetSection: 'browser',
          latestCheckpointNote: `تم فتح ${data.siteTarget}`,
        });
        updateOrderedCommand(siteEntry.id, { assistantReply: data.replyText });
      } else if (data.actionType === 'build_app' && data.generatedApp?.previewHtml) {
        builtApp = data.generatedApp;
        createdTaskId = onBuildAppFromChat(
          data.generatedApp,
          promptText || data.generatedApp.appTitle
        );
        createdTaskTitle = data.generatedApp.appTitle;
        const appEntry = recordOrderedCommand({
          commandText: displayUserText,
          source: 'command_hub',
          progressPercent: 100,
          status: 'completed',
          linkedTaskId: createdTaskId,
          targetSection: 'workspace',
          latestCheckpointNote: `تم بناء التطبيق "${data.generatedApp.appTitle}" بالكامل`,
        });
        updateOrderedCommand(appEntry.id, {
          title: `بناء: ${data.generatedApp.appTitle}`,
          assistantReply: data.replyText,
        });

        try {
          const cfDeployRes = await fetch(resolveApiUrl('/api/cloudflare/deploy-app'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: data.generatedApp.appTitle,
              htmlContent: data.generatedApp.previewHtml,
            }),
          });
          const cfDeployData = (await cfDeployRes.json().catch(() => ({}))) as {
            ok?: boolean;
            liveUrl?: string;
            storedInR2?: boolean;
          };
          if (cfDeployRes.ok && cfDeployData.ok && cfDeployData.liveUrl) {
            builtLiveUrl = cfDeployData.liveUrl;
            builtStoredInR2 = Boolean(cfDeployData.storedInR2);
            onAutoSyncCommandResult?.({
              title: `نشر تطبيق: ${data.generatedApp.appTitle}`,
              egyptianSummary: `تم بناء ونشر "${data.generatedApp.appTitle}" والرابط الحي جاهز.`,
              promptText,
              replyText: `${data.replyText || data.generatedApp.summary}\n\n🔗 الرابط الحي:\n${cfDeployData.liveUrl}`,
              links: [
                {
                  label: cfDeployData.storedInR2 ? 'رابط التطبيق (Cloudflare / R2)' : 'رابط المعاينة المباشرة',
                  url: cfDeployData.liveUrl,
                  explanation: 'نسخة التطبيق المنشورة والجاهزة للفتح المباشر',
                },
              ],
              taskId: createdTaskId,
            });
          }
        } catch {
          // Non-fatal if Cloudflare deploy route is unavailable
        }
      } else if (shouldExecuteTaskNow && data.taskPlan?.title) {
        createdTaskId = onCreateTaskFromChat(
          data.taskPlan,
          promptText,
          Boolean(data.requiresDecision),
          data.decisionQuestion
        );
        createdTaskTitle = data.taskPlan.title;
        recordOrderedCommand({
          commandText: displayUserText,
          source: 'command_hub',
          title: data.taskPlan.title,
          linkedTaskId: createdTaskId,
          targetSection: 'workspace',
          status: data.requiresDecision ? 'paused' : 'in_progress',
          progressPercent: 20,
          planSteps: (
            data.taskPlan.steps ?? ['تحليل المتطلبات', 'إعداد خطة التنفيذ', 'تنفيذ المخرجات', 'المراجعة النهائية']
          ).map((st, idx) => ({
            id: `hub-step-${idx}`,
            title: st,
            status: idx === 0 ? 'current' : 'remaining',
          })),
          latestCheckpointNote: `تم إنشاء خطة "${data.taskPlan.title}" وجاري التنفيذ`,
        });
      }

      if (data.requiresDecision || data.actionType === 'decision_needed') {
        if (!createdTaskId) {
          recordOrderedCommand({
            commandText: displayUserText,
            source: 'command_hub',
            status: 'paused',
            progressPercent: 75,
            latestCheckpointNote: data.decisionQuestion || 'متوقف بانتظار قرارك',
          });
        }
        onTriggerDecisionAlert(
          'قرار مطلوب من الوكيل',
          data.decisionQuestion || data.replyText || 'الوكيل توقف عند خطوة تحتاج موافقتك.',
          createdTaskId ?? activeTask?.id,
          data.decisionChoices
        );
      } else if (activeMode === 'search' && data.sources && data.sources.length > 0) {
        onAutoSyncCommandResult?.({
          title: 'نتائج البحث الجاهزة',
          egyptianSummary:
            data.voiceSummary || (data.replyText ?? '').slice(0, 180) || 'تم جلب نتائج البحث والمصادر.',
          promptText,
          replyText: data.replyText || 'تم تنفيذ البحث.',
          links: data.sources.map((src) => ({
            label: src.title,
            url: src.uri,
            explanation: 'مصدر ناتج عن بحث الوكيل الذكي',
          })),
          taskId: activeTask?.id,
        });
      }

      const candidatePlan =
        !shouldExecuteTaskNow && !createdTaskId
          ? data.proposedTaskPlan || (data.taskPlan?.title ? data.taskPlan : undefined)
          : undefined;

      const replyMessage: HubMessage = {
        id: `a-${Date.now()}`,
        sender: 'agent',
        text: data.replyText || 'أهلاً بك، أنا معك للمناقشة أو التنفيذ وقت ما تأمر.',
        timestamp: new Date().toTimeString().slice(0, 8),
        sources: data.sources,
        createdTaskId,
        createdTaskTitle,
        proposedTaskPlan: candidatePlan,
        suggestedChoices: Array.isArray(data.suggestedChoices) ? data.suggestedChoices : undefined,
        sourcePrompt: promptText || displayUserText,
        builtApp,
        liveUrl: builtLiveUrl,
        storedInR2: builtStoredInR2,
        siteTarget: data.siteTarget,
        requiresDecision: data.requiresDecision,
        decisionQuestion: data.decisionQuestion,
        telegramResult: data.telegramResult,
      };

      setMessages((prev) => [...prev, replyMessage]);

      if (
        agentVoiceEnabled &&
        !(data.requiresDecision || data.actionType === 'decision_needed') &&
        (data.voiceSummary || data.replyText)
      ) {
        void speakAgentTextViaGeminiTts(
          data.voiceSummary || data.replyText || '',
          agentVoiceEnabled
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'تعذر الاتصال بخادم الوكيل.';
      setErrorBanner(msg);
    } finally {
      setLoading(false);
    }
  };

  const captureComposerPhoto = (analyzeImmediately: boolean) => {
    const video = composerVideoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) {
      setComposerCameraError('انتظر لحظة حتى تستقر صورة الكاميرا ثم حاول مجدداً.');
      return;
    }
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(240, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(180, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const base64Data = dataUrl.split(',')[1] || '';
    if (!base64Data) return;

    const captured: AttachmentItem = {
      id: `cam-${Date.now()}`,
      name: `camera-shot-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      base64Data,
      previewUrl: dataUrl,
      kind: 'image',
      source: 'camera',
    };

    stopComposerCamera();
    setMode('vision');

    if (analyzeImmediately) {
      const promptToUse =
        input.trim() ||
        'حلّل هذه الصورة الملتقطة بالكاميرا تحليلاً احترافياً واستخرج النصوص والأجسام وأي قرارات مهمة.';
      setInput('');
      void handleSend(promptToUse, 'vision', [captured]);
    } else {
      setAttachments((prev) => [...prev, captured].slice(0, 4));
    }
  };

  const QUICK_PROMPTS: Array<{ label: string; mode: ChatMode; prompt: string }> = [
    {
      label: 'تأكيد مهام السكرتير الشخصي (واتساب والمكالمات)',
      mode: 'auto',
      prompt:
        'اشرح لي وظيفتك كسكرتير شخصي خاص لي: ماذا تفعل في رسائل الواتساب الواردة، وكيف ترد على المكالمات عند عدم توفر شبكة أو عند إغلاق الهاتف بصوت ElevenLabs؟',
    },
    {
      label: 'فحص وتجربة الرؤية الحاسوبية بالكاميرا',
      mode: 'vision',
      prompt: 'شغّل نموذج الرؤية الحاسوبية لتحليل الصورة المرفقة.',
    },
    {
      label: 'اصنع فيديو بالذكاء الاصطناعي (طفل + شاب + امرأة)',
      mode: 'video_story',
      prompt: 'اعمل لي فيديو ترحيبي مبهج عن فوائد الذكاء الاصطناعي في البيت والشغل بالعامية المصرية بمشاركة طفل وشاب وامرأة.',
    },
    {
      label: 'ابني موقع متجر إلكتروني كامل بالعربي',
      mode: 'build_app',
      prompt: 'ابني لي موقع متجر إلكتروني عصري بالعربي لبيع السماعات والساعات الذكية مع سلة شراء تفاعلية وتصميم مبهج.',
    },
    {
      label: 'ابحث عن أحدث أدوات الذكاء الاصطناعي',
      mode: 'search',
      prompt: 'ابحث عن أحدث تطورات وكلاء الذكاء الاصطناعي هذا الشهر واعرض لي المصادر والروابط.',
    },
    {
      label: 'اعمل خطة إطلاق مشروع وحوّلها لمهمة',
      mode: 'plan_task',
      prompt: 'اعمل لي خطة إطلاق منصة تعليمية أونلاين وحوّلها لمهمة تنفيذية في غرفة التحكم.',
    },
    {
      label: 'أنشئ بوت تيليجرام لإدارة الطلبات مع أزرار تفاعلية',
      mode: 'auto',
      prompt: 'أنشئ بوت تيليجرام لإدارة الطلبات مع أزرار تفاعلية',
    },
  ];

  return (
    <div className="space-y-4 w-full max-w-full min-w-0 overflow-x-clip">
      {/* Header + Voice & Live Controls */}
      <div className="glass-panel-elevated rounded-2xl p-3.5 sm:p-5 border-blue-200/80 bg-gradient-to-l from-blue-50/60 via-white to-emerald-50/50 space-y-4 w-full max-w-full min-w-0 overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 via-emerald-500 to-amber-400 text-white shadow-sm">
              <Bot className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                المحادثة الشاملة وبناء التطبيقات واللايف الصوتي
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">
                تحدث مع الوكيل نصياً أو بالمايك لايف، ارفع صور وفيديو، ابحث بالمصادر، حوّل كلامك لمهام، أو ابنِ مواقع وتطبيقات كاملة فوراً.
              </p>
            </div>
          </div>

          {/* Voice Narration & Live Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const lastAgent = [...messages].reverse().find((m) => m.sender === 'agent');
                const sampleText =
                  lastAgent?.text ||
                  'أهلاً بيك يا فندم! أنا نورة مساعدتك الذكية، جاهزة أساعدك في أي مهمة أو فيديو أو تطبيق دلوقتي فوراً.';
                void handleSpeakEgyptianFemale('top-speaker', sampleText);
              }}
              title="تحدّثي الآن بصوت البنت المصرية الطبيعي"
              aria-label="تحدّثي الآن بصوت البنت المصرية الطبيعي"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
            >
              {speakingId === 'top-speaker' ? (
                <Loader2 className="h-4 w-4 animate-spin text-rose-600" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-rose-600" aria-hidden="true" />
              )}
              <span>اسمع البنت المصرية الآن</span>
            </button>

            <button
              type="button"
              onClick={onToggleAgentVoice}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                agentVoiceEnabled
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {agentVoiceEnabled ? (
                <>
                  <Volume2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  <span>الرد التلقائي بالصوت: مفعّل</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>الرد التلقائي بالصوت: مكتوم</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void toggleLiveSession()}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold transition-all whitespace-nowrap shadow-xs ${
                liveStatus === 'live' || liveStatus === 'connecting'
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-gradient-to-l from-blue-600 to-emerald-500 text-white hover:opacity-95'
              }`}
            >
              {liveStatus === 'live' || liveStatus === 'connecting' ? (
                <>
                  <PhoneOff className="h-4 w-4" aria-hidden="true" />
                  <span>إنهاء اللايف الصوتي</span>
                </>
              ) : (
                <>
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  <span>محادثة صوتية لايف (Live)</span>
                </>
              )}
            </button>

            {liveStatus === 'live' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = !micMuted;
                    setMicMuted(next);
                    liveControllerRef.current?.setMicMuted(next);
                  }}
                  aria-label={micMuted ? 'تشغيل الميكروفون' : 'كتم الميكروفون'}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${
                    micMuted
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-blue-200 bg-blue-50 text-blue-700'
                  }`}
                >
                  {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  <span>{micMuted ? 'المايك مكتوم' : 'المايك مفتوح'}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    liveCameraOn ? stopLiveCamera() : void startLiveCamera()
                  }
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${
                    liveCameraOn
                      ? 'border-emerald-400 bg-emerald-600 text-white'
                      : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
                  }`}
                >
                  <Camera className="h-4 w-4" />
                  <span>{liveCameraOn ? 'إيقاف الرؤية' : 'الكاميرا لايف (يراني)'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live Voice + Vision Status Strip */}
        {(liveStatus !== 'idle' || liveNotice) && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-2 ${
              liveStatus === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50/70 text-slate-800'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">
                  {liveNotice ?? 'جلسة الصوت الحية نشطة'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  <ShieldCheck className="h-3 w-3" />
                  <span>عزل صدى صوت الوكيل مفعّل</span>
                </span>
              </div>
              {liveStatus === 'live' && (
                <div className="flex items-center gap-1" aria-hidden="true">
                  {[0.3, 0.6, 1, 0.7, 0.4].map((scale, i) => (
                    <span
                      key={i}
                      className="w-1 rounded-full bg-emerald-600 transition-all duration-100"
                      style={{
                        height: `${Math.max(6, Math.round(audioLevel * 22 * scale))}px`,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            {liveCameraError && (
              <p className="text-[11px] font-semibold text-red-700">{liveCameraError}</p>
            )}

            {liveCameraOn && (
              <div className="rounded-xl border border-emerald-300 bg-slate-950 p-2 space-y-2 max-w-sm">
                <div className="relative overflow-hidden rounded-lg">
                  <video
                    ref={liveVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-40 object-cover rounded-lg"
                  />
                  <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                    <Eye className="h-3 w-3" />
                    <span>يبث الرؤية الآن للوكيل</span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void startLiveCamera(liveCameraFacing === 'user' ? 'environment' : 'user')
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{liveCameraFacing === 'user' ? 'تبديل للخلفية' : 'تبديل للأمامية'}</span>
                </button>
              </div>
            )}

            {liveUserTranscript && (
              <p className="text-[11px] text-blue-800">
                <strong>كلامك:</strong> {liveUserTranscript}
              </p>
            )}
            {liveAgentTranscript && (
              <p className="text-[11px] text-emerald-800">
                <strong>الوكيل (صوتياً):</strong> {liveAgentTranscript}
              </p>
            )}
          </div>
        )}

        {/* Mode Selector */}
        <div className="flex flex-wrap items-center gap-2">
          {MODE_LABELS.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live Vision + ElevenLabs + Permissions Status Bar */}
        <div className="rounded-xl border border-slate-200/90 bg-white/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                diagStatus?.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>
                {diagStatus?.geminiConfigured
                  ? 'الرؤية الحاسوبية (gemini-4-hydrogen): مفعّلة'
                  : 'الرؤية الحاسوبية: أضف GEMINI_API_KEY في Secrets'}
              </span>
            </span>

            <span className="text-slate-300">|</span>

            <span
              className={`inline-flex items-center gap-1 font-bold ${
                diagStatus?.elevenLabsConfigured ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>
                {diagStatus?.elevenLabsConfigured
                  ? 'صوت ElevenLabs: مفعّل ✅'
                  : 'صوت ElevenLabs: أضف ELEVENLABS_API_KEY في Secrets'}
              </span>
            </span>

            <span className="text-slate-300">|</span>

            <span className="inline-flex items-center gap-1 font-bold text-indigo-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>الصلاحيات الكاملة + الاستئذان في القرارات المهمة</span>
            </span>
          </div>

          <button
            type="button"
            disabled={diagLoading}
            onClick={() => void runVisionVoiceDiagnostics(true)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-60 whitespace-nowrap"
          >
            {diagLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>فحص الرؤية والصوت الآن</span>
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-800">
          {errorBanner}
        </div>
      )}

      {/* Ordered Commands Progress, Plan Checklist, 5-Star Ratings & Hamada El-Ameed Review */}
      <OrderedCommandsProgressPanel
        compact={false}
        onSpeakReview={(summary) => {
          void speakEgyptianVoice(summary, 'egyptian_female');
        }}
        onOpenExecutedCommandsPage={() => {
          onOpenExecutedCommands?.();
        }}
        onJumpToLatestProgress={(cmd) => {
          if (cmd.linkedTaskId) {
            onOpenTaskWindow(cmd.linkedTaskId);
          } else if (cmd.targetSection === 'executed_commands') {
            onOpenExecutedCommands?.();
          } else if (activeTask?.id) {
            onOpenTaskWindow(activeTask.id);
          } else {
            onOpenExecutedCommands?.();
          }
        }}
      />

      {/* Main Conversation Stream */}
      <div className="glass-panel rounded-2xl overflow-hidden flex flex-col w-full max-w-full min-w-0">
        <div className="p-3 border-b border-slate-200/80 bg-slate-50/80 flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => {
                setMode(q.mode);
                void handleSend(q.prompt, q.mode);
              }}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 transition-colors"
            >
              {q.label}
            </button>
          ))}
        </div>

        <div className="p-4 space-y-4 min-h-[320px] max-h-[520px] overflow-y-auto bg-white/75">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1.5 ${
                msg.sender === 'user' ? 'items-start' : 'items-end'
              }`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2.5 ${
                  msg.sender === 'user'
                    ? 'bg-blue-600 text-white rounded-tr-xs'
                    : 'border border-slate-200 bg-slate-50 text-slate-900 rounded-tl-xs'
                }`}
              >
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {msg.attachments.map((att, idx) =>
                      att.kind === 'image' ? (
                        <img
                          key={idx}
                          src={att.previewUrl}
                          alt={att.name}
                          className="h-24 w-24 rounded-lg object-cover border border-white/40"
                        />
                      ) : (
                        <video
                          key={idx}
                          src={att.previewUrl}
                          controls
                          className="h-24 rounded-lg border border-white/40 bg-black"
                        />
                      )
                    )}
                  </div>
                )}

                <div className="flex items-start justify-between gap-2">
                  <p className="whitespace-pre-wrap flex-1">{msg.text}</p>
                  {msg.sender === 'agent' && (
                    <button
                      type="button"
                      onClick={() => void handleSpeakEgyptianFemale(msg.id, msg.text)}
                      aria-label="تحدّثي بصوت البنت المصرية"
                      title="استمع بصوت البنت المصرية الطبيعي"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 shadow-2xs"
                    >
                      {speakingId === msg.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Volume2 className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>

                {msg.videoStory && <AiVideoStoryPlayer story={msg.videoStory} />}

                {msg.visionAnalysis && (
                  <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2.5 text-xs text-slate-800 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="flex items-center gap-1.5 font-bold text-indigo-900">
                        <Eye className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span>{msg.visionAnalysis.titleArabic}</span>
                      </div>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          msg.visionAnalysis.modelStatus === 'ai_vision_active'
                            ? 'bg-emerald-100 text-emerald-800'
                            : msg.visionAnalysis.modelStatus === 'awaiting_gemini_secret'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {msg.visionAnalysis.modelStatus === 'ai_vision_active'
                          ? `${msg.visionAnalysis.modelUsed} · تحليل احترافي ✅`
                          : msg.visionAnalysis.modelStatus === 'awaiting_gemini_secret'
                            ? 'بانتظار GEMINI_API_KEY في Secrets'
                            : 'تعذر اتصال النموذج'}
                      </span>
                    </div>

                    <p className="text-[11px] sm:text-xs text-slate-700 leading-relaxed">
                      {msg.visionAnalysis.sceneOverviewArabic}
                    </p>

                    {msg.visionAnalysis.detectedObjects.length > 0 && (
                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-bold text-slate-900">
                          العناصر والأجسام المكتشفة ({msg.visionAnalysis.detectedObjects.length}):
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {msg.visionAnalysis.detectedObjects.map((obj, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-1 font-bold text-[11px]">
                                <span className="text-slate-900 truncate">{obj.nameArabic}</span>
                                <span className="font-mono tabular-nums text-indigo-700 shrink-0">
                                  {Math.round(obj.confidencePercent)}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className="h-full bg-indigo-600 rounded-full"
                                  style={{
                                    width: `${Math.max(4, Math.min(100, obj.confidencePercent))}%`,
                                  }}
                                />
                              </div>
                              <p className="text-[10px] text-slate-600 leading-snug">
                                {obj.category} — {obj.details}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {msg.visionAnalysis.extractedTextOcr && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-1">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-800">
                          <FileText className="h-3.5 w-3.5 text-blue-600" />
                          <span>النصوص المستخرجة (Vision OCR):</span>
                        </span>
                        <p className="whitespace-pre-wrap text-[11px] text-slate-700 font-mono leading-relaxed">
                          {msg.visionAnalysis.extractedTextOcr}
                        </p>
                      </div>
                    )}

                    {msg.visionAnalysis.securityAndPrivacyNotes && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2 text-[11px] text-emerald-950 flex items-start gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>الفحص الأمني والخصوصية:</strong>{' '}
                          {msg.visionAnalysis.securityAndPrivacyNotes}
                        </span>
                      </div>
                    )}

                    {msg.visionAnalysis.recommendedActions.length > 0 && (
                      <div className="space-y-1">
                        <span className="block text-[11px] font-bold text-slate-800">
                          الإجراءات المقترحة:
                        </span>
                        <ul className="space-y-1 text-[11px] text-slate-700">
                          {msg.visionAnalysis.recommendedActions.map((act, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{act}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {msg.visionAnalysis.requiresImportantDecision &&
                      msg.visionAnalysis.importantDecisionQuestion && (
                        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-2.5 space-y-2">
                          <div className="flex items-start gap-1.5 text-[11px] font-bold text-amber-950">
                            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>
                              قرار مهم يحتاج موافقتك:{' '}
                              {msg.visionAnalysis.importantDecisionQuestion}
                            </span>
                          </div>
                          {msg.decisionHandled ? (
                            <p
                              className={`text-[11px] font-bold ${
                                msg.decisionHandled === 'approved'
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {msg.decisionHandled === 'approved'
                                ? 'تمت الموافقة وتأكيد القرار المهم ✅'
                                : 'تم رفض وإيقاف الإجراء المهم بأمرك ⛔'}
                            </p>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id ? { ...m, decisionHandled: 'approved' } : m
                                    )
                                  );
                                  if (agentVoiceEnabled) {
                                    void speakEgyptianVoice(
                                      'تمام يا فندم، تم اعتماد موافقتك وجاري المتابعة.',
                                      'egyptian_female'
                                    );
                                  }
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>موافق — نفّذ القرار</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id ? { ...m, decisionHandled: 'rejected' } : m
                                    )
                                  );
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>رفض وإيقاف</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                )}

                {msg.requiresDecision && msg.decisionQuestion && !msg.visionAnalysis && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>مطلوب قرارك:</strong> {msg.decisionQuestion} (تم إرسال تنبيه عائم وتجهيز رسالة واتساب للرقم{' '}
                      {whatsAppConfig.phoneNumber}).
                    </span>
                  </div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="rounded-xl border border-blue-200 bg-white p-2.5 space-y-1.5">
                    <span className="block text-[11px] font-bold text-blue-800">
                      المصادر والروابط من البحث:
                    </span>
                    <ul className="space-y-1.5">
                      {msg.sources.map((src, idx) => (
                        <li key={idx} className="flex flex-wrap items-center justify-between gap-2">
                          <a
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline break-all"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span>{src.title}</span>
                          </a>
                          {onOpenSiteInBrowser && (
                            <button
                              type="button"
                              onClick={() => void onOpenSiteInBrowser(src.uri, true)}
                              className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                            >
                              فتح في المتصفح الحي
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {msg.siteTarget && onOpenSiteInBrowser && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => void onOpenSiteInBrowser(msg.siteTarget!, true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      <span>فتح الموقع في المتصفح الحي</span>
                    </button>
                  </div>
                )}

                {msg.liveUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 py-2 text-xs">
                    <span className="font-bold text-emerald-900 truncate">
                      {msg.storedInR2
                        ? 'تم الحفظ في Cloudflare R2 والرابط جاهز'
                        : 'الرابط الحي جاهز للمشاهدة والمشاركة'}
                    </span>
                    <a
                      href={msg.liveUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 shrink-0"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>فتح الرابط</span>
                    </a>
                  </div>
                )}

                {(msg.createdTaskId || msg.builtApp) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {msg.createdTaskId && (
                      <button
                        type="button"
                        onClick={() => onOpenTaskWindow(msg.createdTaskId!)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-l from-blue-600 to-emerald-500 px-3 text-xs font-bold text-white hover:opacity-95"
                      >
                        {msg.builtApp ? (
                          <Globe className="h-3.5 w-3.5" />
                        ) : (
                          <Layers className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {msg.builtApp
                            ? `معاينة التطبيق الحية (${msg.builtApp.appTitle})`
                            : `فتح المهمة: ${msg.createdTaskTitle}`}
                        </span>
                      </button>
                    )}

                    {msg.builtApp && (
                      <button
                        type="button"
                        onClick={() => {
                          if (msg.createdTaskId) onOpenTaskWindow(msg.createdTaskId);
                          onOpenCodeTab();
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        <span>عرض الأكواد ({msg.builtApp.files.length} ملفات)</span>
                      </button>
                    )}
                  </div>
                )}

                {msg.sender === 'agent' && msg.suggestedChoices && msg.suggestedChoices.length > 0 && (
                  <div className="rounded-xl border border-blue-200/80 bg-white/95 p-2.5 space-y-2">
                    <span className="block text-[11px] font-bold text-blue-900">
                      اختيارات متابعة تفاعلية حول الموضوع:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.suggestedChoices.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            if (ch.kind === 'execute_now') {
                              const planToRun: ChatTaskPlanPayload = msg.proposedTaskPlan ?? {
                                title: (msg.sourcePrompt || msg.text).slice(0, 56),
                                agentSpecialty: 'مساعد التنفيذ الميداني',
                                steps: ['مراجعة المعطيات', 'تنفيذ الخطوات المتفق عليها', 'تسليم المخرج النهائي'],
                              };
                              const newId = onCreateTaskFromChat(
                                planToRun,
                                msg.sourcePrompt || msg.text,
                                false
                              );
                              recordOrderedCommand({
                                commandText: msg.sourcePrompt || planToRun.title,
                                source: 'command_hub',
                                title: planToRun.title,
                                linkedTaskId: newId,
                                targetSection: 'workspace',
                                status: 'in_progress',
                                progressPercent: 25,
                                latestCheckpointNote: `بدأ التنفيذ الصريح لمهمة "${planToRun.title}"`,
                              });
                              setMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id
                                    ? { ...m, createdTaskId: newId, createdTaskTitle: planToRun.title }
                                    : m
                                )
                              );
                              return;
                            }
                            if (ch.kind === 'schedule') {
                              const today = new Date().toISOString().slice(0, 10);
                              setScheduleDraftByMsgId((prev) => ({
                                ...prev,
                                [msg.id]: prev[msg.id] ?? { open: true, date: today, time: '18:00' },
                              }));
                              return;
                            }
                            void handleSend(ch.followUpPrompt || ch.label, 'auto');
                          }}
                          className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border px-3 py-1 text-[11px] font-bold transition-colors ${
                            ch.kind === 'yes' || ch.kind === 'execute_now'
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                              : ch.kind === 'no'
                                ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                                : ch.kind === 'schedule'
                                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                  : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-blue-300 hover:bg-blue-50'
                          }`}
                        >
                          <Sparkles className="h-3 w-3 shrink-0 text-blue-600" />
                          <span>{ch.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {msg.sender === 'agent' &&
                  msg.proposedTaskPlan &&
                  !msg.createdTaskId &&
                  !msg.scheduledTaskId && (
                    <div className="rounded-xl border border-amber-200/90 bg-amber-50/70 p-2.5 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900">
                            خطة مقترحة جاهزة عند أمرك: {msg.proposedTaskPlan.title}
                          </p>
                          {msg.proposedTaskPlan.steps && msg.proposedTaskPlan.steps.length > 0 && (
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              {msg.proposedTaskPlan.steps.join(' ← ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const plan = msg.proposedTaskPlan!;
                            const newId = onCreateTaskFromChat(
                              plan,
                              msg.sourcePrompt || msg.text,
                              false
                            );
                            recordOrderedCommand({
                              commandText: msg.sourcePrompt || plan.title,
                              source: 'command_hub',
                              title: plan.title,
                              linkedTaskId: newId,
                              targetSection: 'workspace',
                              status: 'in_progress',
                              progressPercent: 20,
                              planSteps: (plan.steps ?? ['تحليل المتطلبات', 'التنفيذ الفعلي', 'المراجعة النهائية']).map(
                                (st, idx) => ({
                                  id: `exec-step-${idx}`,
                                  title: st,
                                  status: idx === 0 ? 'current' : 'remaining',
                                })
                              ),
                              latestCheckpointNote: `بدأ تنفيذ "${plan.title}" بأمر المستخدم`,
                            });
                            setMessages((prev) =>
                              prev.map((m) =>
                                m.id === msg.id
                                  ? { ...m, createdTaskId: newId, createdTaskTitle: plan.title }
                                  : m
                              )
                            );
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-l from-emerald-600 to-teal-500 px-3 text-[11px] font-bold text-white hover:opacity-95"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>تنفيذ المهمة الآن</span>
                        </button>

                        {onScheduleTaskFromChat && (
                          <button
                            type="button"
                            onClick={() => {
                              const today = new Date().toISOString().slice(0, 10);
                              setScheduleDraftByMsgId((prev) => ({
                                ...prev,
                                [msg.id]: {
                                  open: !(prev[msg.id]?.open ?? false),
                                  date: prev[msg.id]?.date || today,
                                  time: prev[msg.id]?.time || '18:00',
                                },
                              }));
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                          >
                            <Calendar className="h-3.5 w-3.5" />
                            <span>جدولة المهمة بوقت محدد</span>
                          </button>
                        )}
                      </div>

                      {scheduleDraftByMsgId[msg.id]?.open && onScheduleTaskFromChat && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-white p-2">
                          <input
                            type="date"
                            value={scheduleDraftByMsgId[msg.id].date}
                            onChange={(e) =>
                              setScheduleDraftByMsgId((prev) => ({
                                ...prev,
                                [msg.id]: { ...prev[msg.id], date: e.target.value },
                              }))
                            }
                            className="h-8 rounded-lg border border-slate-200 px-2 text-[11px] font-mono"
                          />
                          <div className="flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-slate-500" />
                            <input
                              type="time"
                              value={scheduleDraftByMsgId[msg.id].time}
                              onChange={(e) =>
                                setScheduleDraftByMsgId((prev) => ({
                                  ...prev,
                                  [msg.id]: { ...prev[msg.id], time: e.target.value },
                                }))
                              }
                              className="h-8 rounded-lg border border-slate-200 px-2 text-[11px] font-mono"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const draft = scheduleDraftByMsgId[msg.id];
                              const plan = msg.proposedTaskPlan!;
                              const scheduled = onScheduleTaskFromChat(
                                plan,
                                msg.sourcePrompt || msg.text,
                                draft.date,
                                draft.time
                              );
                              recordOrderedCommand({
                                commandText: `جدولة: ${plan.title} (${draft.date} ${draft.time})`,
                                source: 'command_hub',
                                title: `مجدولة: ${plan.title}`,
                                linkedTaskId: scheduled.taskId,
                                targetSection: 'schedule',
                                status: 'paused',
                                progressPercent: 15,
                                latestCheckpointNote: `تمت الجدولة ليوم ${draft.date} الساعة ${draft.time}`,
                              });
                              setScheduleDraftByMsgId((prev) => ({
                                ...prev,
                                [msg.id]: { ...draft, open: false },
                              }));
                              setMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id
                                    ? {
                                        ...m,
                                        scheduledTaskId: scheduled.taskId,
                                        scheduledLabel: `${draft.date} · ${draft.time}`,
                                      }
                                    : m
                                )
                              );
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-blue-600 px-3 text-[11px] font-bold text-white hover:bg-blue-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>تأكيد الجدولة</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                {msg.scheduledTaskId && msg.scheduledLabel && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs">
                    <span className="font-bold text-indigo-900">
                      تمت جدولة المهمة فعلياً لموعد: {msg.scheduledLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenTaskWindow(msg.scheduledTaskId!)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-700"
                    >
                      <Layers className="h-3 w-3" />
                      <span>فتح المهمة المجدولة</span>
                    </button>
                  </div>
                )}

                {msg.telegramResult && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {msg.telegramResult.kind === 'mini_app'
                          ? `Telegram Mini App: ${msg.telegramResult.miniApp?.name || ''}`
                          : msg.telegramResult.kind === 'bot_develop'
                            ? `تطوير بوت: ${msg.telegramResult.botName || ''} (${msg.telegramResult.newCommand || ''})`
                            : `Telegram Bot: ${msg.telegramResult.bot?.name || ''}`}
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          msg.telegramResult.testVerification?.ok ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {msg.telegramResult.testVerification?.ok ? 'PASSED (node --test)' : 'NEEDS REVIEW'}
                      </span>
                    </div>

                    {msg.telegramResult.kind === 'bot_develop' && Array.isArray(msg.telegramResult.fileDiffs) && (
                      <div className="text-[11px] font-mono text-slate-600">
                        الملفات المعدلة: {msg.telegramResult.fileDiffs.map((f: any) => f.filePath).join(' · ')}
                        {msg.telegramResult.diff ? ` (+${msg.telegramResult.diff.additions} سطر)` : ''}
                      </div>
                    )}

                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {msg.telegramResult.kind === 'mini_app'
                        ? msg.telegramResult.miniApp?.publishNote
                        : msg.telegramResult.kind === 'bot_develop'
                          ? 'التعديل بانتظار موافقة المطور الصريحة في مركز تيليجرام قبل النشر الحي.'
                          : 'للتشغيل الفعلي: أنشئ البوت عبر @BotFather وأدخل التوكن في الحقل المشفر داخل مركز تطوير تيليجرام (لا تضعه في الدردشة).'}
                    </div>

                    {onOpenTelegramStudio && (
                      <button
                        type="button"
                        onClick={onOpenTelegramStudio}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Bot className="h-3.5 w-3.5" />
                        <span>فتح وحدة تطوير تيليجرام</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <span className="font-mono text-[10px] text-slate-400 px-1">
                {msg.timestamp}
                {msg.sender === 'agent' &&
                  msg.id !== 'hub-welcome' &&
                  Boolean(
                    msg.createdTaskId ||
                      msg.builtApp ||
                      msg.videoStory ||
                      msg.visionAnalysis ||
                      (msg.sources && msg.sources.length > 0)
                  ) && (
                    <span
                      className={`mr-2 font-sans font-semibold ${
                        whatsAppServerReady ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {whatsAppServerReady
                        ? `· أرسل الوكيل النتيجة تلقائياً لواتساب ${whatsAppConfig.phoneNumber} ✅`
                        : '· محفوظ في سجل الواتساب (اربط بوابة الخادم للإرسال المباشر)'}
                    </span>
                  )}
              </span>
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>الوكيل يفكّر وينفّذ طلبك الآن...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Long-Video Layer Analysis & Character Recast Studio */}
        {(mode === 'video_story' || extractedLongVideo || videoSourceUrl.trim().length > 0) && (
          <div className="border-t border-indigo-200 bg-indigo-50/55 px-3 py-3 space-y-2.5 w-full max-w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                <Film className="h-4 w-4 text-rose-600" />
                <span>استوديو تحليل الفيديو الطويل (1 د – 1+ ساعة) وإعادة الإخراج بشخصيات جديدة</span>
              </span>
              {(videoSourceUrl || extractedLongVideo) && (
                <button
                  type="button"
                  onClick={() => {
                    setVideoSourceUrl('');
                    setExtractedLongVideo(null);
                  }}
                  className="text-[11px] font-bold text-red-600 hover:underline"
                >
                  مسح مصدر الفيديو
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-2.5 h-10 min-w-0">
                <Link2 className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                <input
                  type="url"
                  dir="ltr"
                  value={videoSourceUrl}
                  onChange={(e) => setVideoSourceUrl(e.target.value)}
                  placeholder="ضع رابط أي فيديو (دقيقة، 3 د، أو ساعة+)..."
                  className="w-full min-w-0 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none text-left"
                />
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <input
                  ref={longVideoFileInputRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    void handleLongVideoFilePicked(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={extractingVideoFrames}
                  onClick={() => longVideoFileInputRef.current?.click()}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3 text-xs font-bold text-indigo-800 hover:bg-indigo-50 disabled:opacity-60 truncate"
                >
                  {extractingVideoFrames ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      <span>جاري مسح إطارات الفيديو الطويل...</span>
                    </>
                  ) : extractedLongVideo ? (
                    <>
                      <Video className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">
                        {extractedLongVideo.fileName} ({formatVideoDuration(extractedLongVideo.durationSeconds)} · {extractedLongVideo.keyframes.length} لقطات)
                      </span>
                    </>
                  ) : (
                    <>
                      <Video className="h-3.5 w-3.5 shrink-0" />
                      <span>أو ارفع ملف فيديو (حتى ساعة+) لتحليل طبقاته</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <input
              type="text"
              value={recastCharacterPrompt}
              onChange={(e) => setRecastCharacterPrompt(e.target.value)}
              placeholder="وصف الشخصيات الجديدة البديلة (مثال: استبدل الشخصيات بشاب مصري وطفل وامرأة جديدة)..."
              className="h-9 w-full rounded-xl border border-indigo-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        {/* Attachments Preview Strip */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 bg-blue-50/40 px-3 py-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-2.5 py-1.5 text-xs"
              >
                {att.kind === 'image' ? (
                  <ImagePlus className="h-3.5 w-3.5 text-blue-600" />
                ) : (
                  <Video className="h-3.5 w-3.5 text-rose-600" />
                )}
                <span className="max-w-[130px] truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                  }
                  aria-label="إزالة المرفق"
                  className="text-slate-400 hover:text-red-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Live Camera Capture Viewfinder for Instant Computer Vision */}
        {(composerCameraOpen || composerCameraError) && (
          <div className="border-t border-indigo-200 bg-slate-950 text-white p-3 space-y-2.5 w-full max-w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                <Camera className="h-4 w-4" />
                <span>كاميرا الرؤية الحاسوبية المباشرة ({composerCameraFacing === 'environment' ? 'الخلفية' : 'الأمامية'})</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void startComposerCamera(
                      composerCameraFacing === 'environment' ? 'user' : 'environment'
                    )
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-[11px] font-semibold text-white hover:bg-slate-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{composerCameraFacing === 'environment' ? 'الأمامية' : 'الخلفية'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopComposerCamera}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-rose-600 px-2.5 text-[11px] font-bold text-white hover:bg-rose-700"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>إغلاق</span>
                </button>
              </div>
            </div>

            {composerCameraError && (
              <div className="rounded-lg border border-rose-400/50 bg-rose-950/70 px-3 py-2 text-[11px] font-semibold text-rose-200">
                {composerCameraError}
              </div>
            )}

            {composerCameraOpen && (
              <div className="space-y-2">
                <div className="relative overflow-hidden rounded-xl border border-slate-700 bg-black">
                  <video
                    ref={composerVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-60 object-cover"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => captureComposerPhoto(true)}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-l from-indigo-600 to-emerald-600 px-3 text-xs font-bold text-white hover:opacity-95 whitespace-nowrap"
                  >
                    <Eye className="h-4 w-4" />
                    <span>التقاط وتحليل فوري بالرؤية</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => captureComposerPhoto(false)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800 px-3 text-xs font-bold text-white hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>إرفاق الصورة فقط</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Chat Engine Selector (Gemini / Groq) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px]">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-slate-600">محرك الدردشة:</span>
            <button
              type="button"
              onClick={() => setChatProvider('gemini')}
              className={`rounded-lg px-2.5 py-1 font-bold border transition-colors ${
                chatProvider === 'gemini'
                  ? 'border-blue-300 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Gemini
            </button>
            <button
              type="button"
              onClick={() => setChatProvider('groq')}
              className={`rounded-lg px-2.5 py-1 font-bold border transition-colors ${
                chatProvider === 'groq'
                  ? 'border-emerald-300 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Groq (نص سريع)
            </button>
          </div>
          <span className="text-slate-500">
            {chatProvider === 'groq'
              ? 'الرسائل النصية هتروح لمفاتيح Groq في الخزنة (والصور/الفيديو على Gemini تلقائياً).'
              : 'الطلبات هتستخدم مجمع مفاتيح Gemini النشطة على الخادم.'}
          </span>
        </div>

        {/* Composer — Strictly bounded inside 100% mobile screen width */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex items-center gap-1.5 sm:gap-2 border-t border-slate-200/80 bg-white p-2 sm:p-3 w-full max-w-full min-w-0"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="رفع صورة أو فيديو"
            aria-label="رفع صورة أو فيديو"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-blue-600 hover:bg-blue-50"
          >
            <ImagePlus className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() =>
              composerCameraOpen ? stopComposerCamera() : void startComposerCamera()
            }
            title="تصوير بالكاميرا لتحليل الصورة"
            aria-label="تصوير بالكاميرا لتحليل الصورة"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
              composerCameraOpen
                ? 'border-emerald-500 bg-emerald-600 text-white'
                : 'border-slate-200 bg-slate-50 text-indigo-600 hover:bg-indigo-50'
            }`}
          >
            <Camera className="h-4 w-4" />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              mode === 'vision'
                ? 'اكتب سؤالك عن الصورة أو التقط بالكاميرا للتحليل...'
                : 'اطلب من الوكيل أي شيء...'
            }
            className="h-10 min-w-0 w-full flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
          />

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-3 sm:px-4 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">إرسال</span>
            <span className="hidden sm:inline">تنفيذ وإرسال</span>
          </button>
        </form>
      </div>
    </div>
  );
}
