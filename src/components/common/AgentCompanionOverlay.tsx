import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  GitBranch,
  History,
  Layers,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  PauseCircle,
  Play,
  Plus,
  Radio,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AgentDecisionChoice,
  AgentRule,
  AgentTask,
  EngineConnectionStatus,
  NavSectionId,
  ProjectItem,
  SpecializedAgent,
  SuggestedChatChoice,
} from '../../types/workspace';
import {
  buildEgyptianAgentReply,
  PIPELINE_STAGE_DEFINITIONS,
  SECTION_ARABIC_NAMES,
  type EgyptianAgentReply,
  type TrackedUserAction,
} from '../../services/egyptianAgentGuide';
import {
  getRemainingSpokenText,
  isAgentCurrentlySpeaking,
  isLikelySelfEchoTranscript,
  speakEgyptianVoice,
  stopAgentTtsPlayback,
  subscribeAgentSpeakingChange,
  subscribeSpeechInterrupt,
  type SpeechChannelPriority,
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
import { agentNotificationService } from '../../services/agentNotificationService';
import {
  privateSecretaryService,
  SECRETARY_GREETINGS,
} from '../../services/privateSecretaryService';
import {
  buildWorkspaceAwarenessSummary,
  dispatchAssistantFloatOverPages,
  publishAssistantLiveSnapshot,
  scanVisibleScreenControls,
  type VisitedSectionRecord,
} from '../../services/assistantLiveBridge';
import {
  appendSavedChatArchive,
  buildSpokenReviewOfCommands,
  recordOrderedCommand,
  updateOrderedCommand,
} from '../../services/orderedCommandHistoryService';
import { OrderedCommandsProgressPanel } from './OrderedCommandsProgressPanel';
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
  onScheduleTaskFromChat?: (
    plan: ChatTaskPlanPayload,
    originalPrompt: string,
    scheduledDate: string,
    scheduledTime: string
  ) => { taskId: string; scheduleId: string };
  onBuildAppFromChat: (app: GeneratedAppPayload, originalPrompt: string) => string;
  onTriggerDecisionAlert: (
    title: string,
    question: string,
    taskId?: string,
    choices?: AgentDecisionChoice[]
  ) => void;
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
const COMPANION_TURNS_KEY = 'madar_companion_voice_turns_v1';

const DOCK_WIDTH_EST = 152;
const DOCK_HEIGHT_EST = 42;

function getSectionFloatingDockAnchor(
  section: NavSectionId,
  viewportW: number,
  viewportH: number,
  bottomNavShown: boolean
): { left: number; top: number } {
  const safeBottom = bottomNavShown ? 108 : 58;
  const maxLeft = Math.max(8, viewportW - DOCK_WIDTH_EST - 8);
  const maxTop = Math.max(66, viewportH - safeBottom);
  const midTop = Math.max(76, Math.round(viewportH * 0.48));
  const upperTop = Math.max(62, Math.round(viewportH * 0.16));
  const centerLeft = Math.max(8, Math.round((viewportW - DOCK_WIDTH_EST) / 2));

  switch (section) {
    case 'workspace':
      return { left: 12, top: maxTop };
    case 'dev_os':
      return { left: maxLeft, top: maxTop };
    case 'telegram_studio':
      return { left: 12, top: midTop };
    case 'chat':
      return { left: maxLeft, top: upperTop };
    case 'phone_guard':
      return { left: centerLeft, top: maxTop };
    case 'browser':
      return { left: 12, top: upperTop };
    case 'stages':
      return { left: maxLeft, top: midTop };
    case 'rules':
      return { left: 12, top: maxTop };
    case 'agents':
      return { left: maxLeft, top: maxTop };
    case 'live_ops':
      return { left: 12, top: midTop };
    case 'network':
      return { left: maxLeft, top: upperTop };
    case 'files':
      return { left: 12, top: upperTop };
    case 'code':
      return { left: centerLeft, top: maxTop };
    case 'logs':
      return { left: maxLeft, top: midTop };
    case 'projects':
      return { left: 12, top: maxTop };
    case 'memory':
      return { left: maxLeft, top: maxTop };
    case 'schedule':
      return { left: 12, top: midTop };
    case 'artifacts':
      return { left: centerLeft, top: maxTop };
    case 'api_keys':
      return { left: maxLeft, top: upperTop };
    case 'github_openclaw':
      return { left: 12, top: upperTop };
    case 'cloud_infra':
      return { left: maxLeft, top: midTop };
    case 'settings':
      return { left: centerLeft, top: maxTop };
    default:
      return { left: 12, top: maxTop };
  }
}

interface VoiceTurn {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  intentBadge?: string;
  timestamp: string;
  searchHits?: InAppSearchHit[];
  suggestedChoices?: SuggestedChatChoice[];
  proposedTaskPlan?: ChatTaskPlanPayload;
  sourcePrompt?: string;
  createdTaskId?: string;
  createdTaskTitle?: string;
  scheduledTaskId?: string;
  scheduledLabel?: string;
}

interface ContinuousSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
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
  abort?: () => void;
}

function isSpeechAddressedToAssistant(rawText: string): boolean {
  const clean = rawText.trim();
  if (!clean) return false;

  // Explicit wake/address cues directed at the assistant
  if (
    /(يا\s*مساعد|المساعد|يا\s*سكرتير|يا\s*وكيل|يا\s*مدار|انت\s*معايا|انت\s*سامعني|سامعني|رد\s*عليا|بتكلم\s*معاك|بكلمك|اسمعني|لو\s*سمحت|من\s*فضلك)/i.test(
      clean
    )
  ) {
    return true;
  }

  // Known navigation or in-app search commands
  if (detectVoiceNavigationIntent(clean).type !== null) return true;
  if (extractInAppSearchQuery(clean) !== null) return true;

  // Clear action/command/app-topic requests
  if (
    /(افتح|اقفل|غلق|شغ[ّ]?ل|وق[ّ]?ف|روح|وديني|اعرض|وريني|هاتلي\s*(صفحة|المهام|السجل|التقرير|المشاريع|الأوامر)|نف[ّ]?ذ|اعمل|انش[ئإ]|أنش[ئإ]|ابني|صم[ّ]?م|احفظ|سج[ّ]?ل|امسح|احذف|دور|ابحث|راجع|اشرح|قولي|ق[و]?ل\s*لي|فهمني|ترجم|لخ[ّ]?ص|اختبر|افحص|حالة|تقرير|السيرفر|المشاريع|المهام|الأوامر|الاوامر|القواعد|الرسائل|الاعدادات|الإعدادات|تيليجرام|واتساب|فيسبوك|موبايل|الهاتف|الاهتزاز|المتصفح)/i.test(
      clean
    )
  ) {
    return true;
  }

  // Side chatter explicitly addressed to another person or casual call greeting without app intent
  if (
    /(^|\s)(يا\s*(محمد|أحمد|احمد|محمود|مصطفى|علي|حسن|حسين|خالد|عمر|كريم|طارق|إبراهيم|ابراهيم|حاج|ابني|بنتي|صاحبي)|ألو\s*إزيك|ازيك\s*عامل|هات\s*الشاي|هات\s*المية|تعالى\s*هنا|جايلك\s*حالا|كلمني\s*بعدين|سلام\s*دلوقتي)/i.test(
      clean
    )
  ) {
    return false;
  }

  // Direct confirmations / short control words / genuine questions
  if (
    /(^|\s)(نعم|ايوة|أيوه|لا|لأ|موافق|تمام|حاضر|استنى|انتظر|بس|اسكت|كمل|تقدر|ينفع|عايز|محتاج|ايه|إيه|فين|ازاي|إزاي|ليه|كام|امتى|مين|هل|ممكن)(\s|$)/i.test(
      clean
    )
  ) {
    return true;
  }

  return false;
}

let sharedMicChimeCtx: AudioContext | null = null;

function playMicActivationTone(active: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedMicChimeCtx || sharedMicChimeCtx.state === 'closed') {
      sharedMicChimeCtx = new AudioCtx();
    }
    const ctx = sharedMicChimeCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = active ? [580, 880] : [560, 360];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(active ? 0.12 : 0.09, now + idx * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.14);
    });
  } catch {
    // ignore Web Audio blocks prior to user gesture
  }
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
  onScheduleTaskFromChat,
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
  const [recentSections, setRecentSections] = useState<VisitedSectionRecord[]>(() => [
    {
      sectionId: activeSection,
      label: SECTION_ARABIC_NAMES[activeSection] || 'غرفة التحكم',
      timestamp: new Date().toTimeString().slice(0, 8),
    },
  ]);
  const [visibleUiControls, setVisibleUiControls] = useState<string[]>([]);

  // Draggable non-blocking floating micro-dock position (dynamically adapts per page while keeping drag support)
  const [orbPos, setOrbPos] = useState<{ left: number; top: number }>(() => {
    if (typeof window === 'undefined') return { left: 12, top: 520 };
    try {
      const saved = window.localStorage.getItem(LAUNCHER_POS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { left?: number; top?: number };
        if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
          return {
            left: Math.min(Math.max(parsed.left, 8), Math.max(8, window.innerWidth - DOCK_WIDTH_EST - 8)),
            top: Math.min(Math.max(parsed.top, 60), Math.max(60, window.innerHeight - DOCK_HEIGHT_EST - 64)),
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return getSectionFloatingDockAnchor(activeSection, window.innerWidth, window.innerHeight, false);
  });
  const [isDraggingDock, setIsDraggingDock] = useState(false);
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
    originLeft: 12,
    originTop: 500,
  });

  // Continuous Voice HUD state
  const [continuousMicOn, setContinuousMicOn] = useState(false);
  const [micBlockedPendingGesture, setMicBlockedPendingGesture] = useState(false);
  const [micStatusNote, setMicStatusNote] = useState<string>(
    'متصل دائماً بك — يتابع عملك في التطبيق لحظة بلحظة'
  );
  const [liveInterimTranscript, setLiveInterimTranscript] = useState('');
  const [lastConfirmedTranscript, setLastConfirmedTranscript] = useState('');
  const [voiceInputDraft, setVoiceInputDraft] = useState('');
  const [processingCommand, setProcessingCommand] = useState(false);
  const [scheduleDraftByTurnId, setScheduleDraftByTurnId] = useState<
    Record<string, { open: boolean; date: string; time: string }>
  >({});
  const [voiceTurns, setVoiceTurns] = useState<VoiceTurn[]>(() => {
    const defaultWelcome: VoiceTurn[] = [
      {
        id: 'v-welcome',
        sender: 'agent',
        text: CALL_OPENING_GREETING,
        intentBadge: 'متصل دائماً بك',
        timestamp: new Date().toTimeString().slice(0, 8),
      },
    ];
    if (typeof window === 'undefined') return defaultWelcome;
    try {
      const saved = window.localStorage.getItem(COMPANION_TURNS_KEY);
      if (!saved) return defaultWelcome;
      const parsed = JSON.parse(saved) as VoiceTurn[];
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultWelcome;
    } catch {
      return defaultWelcome;
    }
  });

  const recognitionRef = useRef<ContinuousSpeechRecognition | null>(null);
  const wantContinuousRef = useRef(true);
  const userManuallyMutedRef = useRef(false);
  const hasUserGestureRef = useRef(false);
  const agentSpeakingRef = useRef(false);
  const activeSpeechPriorityRef = useRef<SpeechChannelPriority>('background');
  const pausedSpeechRef = useRef<{ remainingText: string; priority: SpeechChannelPriority } | null>(
    null
  );
  const resumePausedSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakWithMicPauseRef = useRef<
    (text: string, priority?: SpeechChannelPriority) => Promise<void>
  >(async () => {});
  const actuallyListeningRef = useRef(false);
  const preferVadFallbackRef = useRef(false);
  const consecutiveSpeechErrorRef = useRef(0);
  const lastInterimInSessionRef = useRef('');
  const lastDispatchedUtteranceRef = useRef<{ text: string; at: number }>({
    text: '',
    at: 0,
  });
  const vadActiveRef = useRef(false);
  const vadStreamRef = useRef<MediaStream | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const vadPollTimerRef = useRef<number | null>(null);
  const vadRecorderRef = useRef<MediaRecorder | null>(null);
  const vadRecordingBusyRef = useRef(false);
  const hardwareMicStreamsRef = useRef<MediaStream[]>([]);
  const hardwareMicAudioCtxRef = useRef<AudioContext | null>(null);
  const hardwareMicAnalysersRef = useRef<AnalyserNode[]>([]);
  const hardwareMicMonitorTimerRef = useRef<number | null>(null);
  const activePhoneMicCountRef = useRef(0);
  const hardwareMicConflictRef = useRef(false);
  const micBlockedPendingGestureRef = useRef(false);
  const hasPlayedMicOnChimeRef = useRef(false);
  const resumeListeningRef = useRef<() => void>(() => {});
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceTurnsEndRef = useRef<HTMLDivElement | null>(null);
  const drawerScrollRef = useRef<HTMLDivElement | null>(null);
  const hasGreetedCallRef = useRef(false);

  const setMicBlockedState = useCallback((blocked: boolean) => {
    micBlockedPendingGestureRef.current = blocked;
    setMicBlockedPendingGesture(blocked);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    dispatchAssistantFloatOverPages(true);
    if (drawerScrollRef.current) {
      drawerScrollRef.current.scrollTop = 0;
    }
  }, [drawerOpen]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          COMPANION_TURNS_KEY,
          JSON.stringify(voiceTurns.slice(-80))
        );
      } catch {
        // ignore storage quota errors
      }
      const newest = voiceTurns[voiceTurns.length - 1];
      if (newest && newest.id !== 'v-welcome') {
        appendSavedChatArchive({
          id: newest.id,
          sender: newest.sender,
          text: newest.text,
          channel: 'companion',
          timestamp: newest.timestamp,
          intentBadge: newest.intentBadge,
        });
      }
    }
    if (voiceTurns.length > 1 || Boolean(liveInterimTranscript) || processingCommand) {
      voiceTurnsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [voiceTurns, liveInterimTranscript, processingCommand]);

  const [micMuted, setMicMuted] = useState(false);

  const stopVadCapture = useCallback(() => {
    vadActiveRef.current = false;
    vadRecordingBusyRef.current = false;
    if (vadPollTimerRef.current !== null) {
      window.clearInterval(vadPollTimerRef.current);
      vadPollTimerRef.current = null;
    }
    try {
      if (vadRecorderRef.current && vadRecorderRef.current.state !== 'inactive') {
        vadRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    vadRecorderRef.current = null;
    const sharedHardwareStream = hardwareMicStreamsRef.current[0];
    if (vadStreamRef.current && vadStreamRef.current !== sharedHardwareStream) {
      try {
        vadStreamRef.current.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
    }
    vadStreamRef.current = null;
    if (vadAudioCtxRef.current) {
      void vadAudioCtxRef.current.close().catch(() => undefined);
      vadAudioCtxRef.current = null;
    }
  }, []);

  const releaseHardwarePhoneMics = useCallback(() => {
    if (hardwareMicMonitorTimerRef.current !== null) {
      window.clearInterval(hardwareMicMonitorTimerRef.current);
      hardwareMicMonitorTimerRef.current = null;
    }
    hardwareMicAnalysersRef.current = [];
    hardwareMicStreamsRef.current.forEach((stream) => {
      try {
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        // ignore
      }
    });
    hardwareMicStreamsRef.current = [];
    activePhoneMicCountRef.current = 0;
    if (hardwareMicAudioCtxRef.current) {
      void hardwareMicAudioCtxRef.current.close().catch(() => undefined);
      hardwareMicAudioCtxRef.current = null;
    }
  }, []);

  const ensureHardwarePhoneMics = useCallback(
    async (
      fromUserGesture: boolean
    ): Promise<{ granted: boolean; micCount: number; blockedReason?: string }> => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        return { granted: false, micCount: 0, blockedReason: 'unsupported' };
      }

      const existingLive = hardwareMicStreamsRef.current.filter((s) =>
        s.getAudioTracks().some((t) => t.readyState === 'live')
      );
      if (existingLive.length > 0) {
        if (
          hardwareMicAudioCtxRef.current &&
          hardwareMicAudioCtxRef.current.state === 'suspended'
        ) {
          void hardwareMicAudioCtxRef.current.resume().catch(() => undefined);
        }
        activePhoneMicCountRef.current = existingLive.length;
        setMicBlockedState(false);
        return { granted: true, micCount: existingLive.length };
      }

      if (!fromUserGesture && navigator.permissions?.query) {
        try {
          const perm = await navigator.permissions.query({
            name: 'microphone' as PermissionName,
          });
          if (perm.state === 'denied') {
            setMicBlockedState(true);
            return { granted: false, micCount: 0, blockedReason: 'not-allowed' };
          }
        } catch {
          // Permissions API optional on some mobile browsers
        }
      }

      let primaryStream: MediaStream | null = null;
      try {
        try {
          primaryStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: { ideal: true },
              noiseSuppression: { ideal: true },
              autoGainControl: { ideal: true },
              channelCount: { ideal: 2 },
            },
          });
        } catch {
          primaryStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      } catch (err) {
        const errName = (err as { name?: string })?.name || '';
        const blocked =
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          errName === 'SecurityError';
        if (blocked) {
          setMicBlockedState(true);
        }
        return {
          granted: false,
          micCount: 0,
          blockedReason: blocked ? 'not-allowed' : errName || 'error',
        };
      }

      if (!wantContinuousRef.current || userManuallyMutedRef.current) {
        primaryStream.getTracks().forEach((t) => t.stop());
        return { granted: false, micCount: 0, blockedReason: 'muted' };
      }

      const activeStreams: MediaStream[] = [primaryStream];
      const primaryDeviceId =
        primaryStream.getAudioTracks()[0]?.getSettings?.().deviceId || '';

      // Discover and keep ALL accessible hardware microphones on the phone active simultaneously
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
        const seenIds = new Set<string>(primaryDeviceId ? [primaryDeviceId] : []);

        for (const dev of audioInputs) {
          if (activeStreams.length >= 4) break;
          if (
            seenIds.has(dev.deviceId) ||
            dev.deviceId === 'default' ||
            dev.deviceId === 'communications'
          ) {
            continue;
          }
          seenIds.add(dev.deviceId);
          try {
            const extraStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                deviceId: { exact: dev.deviceId },
                echoCancellation: { ideal: true },
                noiseSuppression: { ideal: true },
                autoGainControl: { ideal: true },
              },
            });
            const primaryStillLive = primaryStream
              .getAudioTracks()
              .some((t) => t.readyState === 'live');
            if (!primaryStillLive) {
              // Single-mic Android HAL dropped primary when opening second hardware mic; revert to multi-channel primary
              extraStream.getTracks().forEach((t) => t.stop());
              try {
                const recovered = await navigator.mediaDevices.getUserMedia({
                  audio: {
                    echoCancellation: { ideal: true },
                    noiseSuppression: { ideal: true },
                    autoGainControl: { ideal: true },
                    channelCount: { ideal: 2 },
                  },
                });
                primaryStream.getTracks().forEach((t) => t.stop());
                activeStreams[0] = recovered;
              } catch {
                // ignore
              }
              break;
            }
            activeStreams.push(extraStream);
          } catch {
            // Skip busy/exclusive secondary device ID cleanly
          }
        }
      } catch {
        // enumerateDevices unsupported; keep multi-channel primary stream
      }

      releaseHardwarePhoneMics();
      hardwareMicStreamsRef.current = activeStreams;
      activePhoneMicCountRef.current = activeStreams.length;
      setMicBlockedState(false);

      // Attach silent AnalyserNodes (never connected to speaker destination) to keep every phone mic continuously warm & monitored
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          hardwareMicAudioCtxRef.current = ctx;
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => undefined);
          }
          const analysers: AnalyserNode[] = [];
          activeStreams.forEach((stream) => {
            try {
              const src = ctx.createMediaStreamSource(stream);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 512;
              src.connect(analyser);
              analysers.push(analyser);
            } catch {
              // ignore unattachable stream
            }
          });
          hardwareMicAnalysersRef.current = analysers;
          const timeBuf = new Uint8Array(512);
          hardwareMicMonitorTimerRef.current = window.setInterval(() => {
            if (!wantContinuousRef.current || userManuallyMutedRef.current) return;
            const liveCount = hardwareMicStreamsRef.current.filter((s) =>
              s.getAudioTracks().some((t) => t.readyState === 'live')
            ).length;
            if (liveCount === 0 && !hardwareMicConflictRef.current) {
              releaseHardwarePhoneMics();
              return;
            }
            for (const an of hardwareMicAnalysersRef.current) {
              an.getByteTimeDomainData(timeBuf);
            }
          }, 220);
        }
      } catch {
        // Keep raw MediaStreams active even if AudioContext fails
      }

      return { granted: true, micCount: activeStreams.length };
    },
    [releaseHardwarePhoneMics, setMicBlockedState]
  );

  const clearPausedSpeech = useCallback(() => {
    pausedSpeechRef.current = null;
    if (resumePausedSpeechTimerRef.current) {
      clearTimeout(resumePausedSpeechTimerRef.current);
      resumePausedSpeechTimerRef.current = null;
    }
  }, []);

  const scheduleResumePausedSpeech = useCallback((delayMs = 1500) => {
    if (resumePausedSpeechTimerRef.current) {
      clearTimeout(resumePausedSpeechTimerRef.current);
      resumePausedSpeechTimerRef.current = null;
    }
    if (!pausedSpeechRef.current) return;
    resumePausedSpeechTimerRef.current = setTimeout(() => {
      resumePausedSpeechTimerRef.current = null;
      const pending = pausedSpeechRef.current;
      if (!pending || userManuallyMutedRef.current) return;
      if (agentSpeakingRef.current || isAgentCurrentlySpeaking()) return;
      pausedSpeechRef.current = null;
      void speakWithMicPauseRef.current(pending.remainingText, pending.priority);
    }, delayMs);
  }, []);

  const stopContinuousMic = useCallback(
    (manualMute = true) => {
      if (manualMute) {
        userManuallyMutedRef.current = true;
        setMicMuted(true);
        hasPlayedMicOnChimeRef.current = false;
        playMicActivationTone(false);
        clearPausedSpeech();
      }
      wantContinuousRef.current = false;
      actuallyListeningRef.current = false;
      hardwareMicConflictRef.current = false;
      lastInterimInSessionRef.current = '';
      setContinuousMicOn(false);
      setMicBlockedState(false);
      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      if (recognitionRef.current) {
        const prevRec = recognitionRef.current;
        prevRec.onstart = null;
        prevRec.onspeechstart = null;
        prevRec.onspeechend = null;
        prevRec.onresult = null;
        prevRec.onerror = null;
        prevRec.onend = null;
        try {
          if (typeof prevRec.abort === 'function') {
            prevRec.abort();
          } else {
            prevRec.stop();
          }
        } catch {
          // Ignore already stopped
        }
        recognitionRef.current = null;
      }
      stopVadCapture();
      releaseHardwarePhoneMics();
      setLiveInterimTranscript('');
      setMicStatusNote('المايك مغلق — اضغط تشغيل المايك للاستماع الفوري');
    },
    [clearPausedSpeech, releaseHardwarePhoneMics, setMicBlockedState, stopVadCapture]
  );

  const speakWithMicPause = useCallback(
    async (text: string, priority: SpeechChannelPriority = 'background') => {
      activeSpeechPriorityRef.current = priority;
      agentSpeakingRef.current = true;
      setSpeakingReply(true);
      setMicStatusNote('المساعد يتحدث الآن — والمايك مفتوح دائماً لسماعك فوراً');
      if (
        wantContinuousRef.current &&
        !userManuallyMutedRef.current &&
        !actuallyListeningRef.current &&
        !vadActiveRef.current
      ) {
        resumeListeningRef.current();
      }
      try {
        await speakEgyptianVoice(text, 'egyptian_female', { priority });
      } finally {
        setSpeakingReply(false);
        agentSpeakingRef.current = false;
        if (wantContinuousRef.current && !userManuallyMutedRef.current) {
          setMicStatusNote(
            pausedSpeechRef.current
              ? 'متوقف مؤقتاً حتى ينتهي الصوت الخارجي...'
              : 'المايك مفتوح ومستمر — تكلّم الآن وسأسمعك فوراً...'
          );
          if (!actuallyListeningRef.current && !vadActiveRef.current) {
            resumeListeningRef.current();
          }
        }
      }
    },
    []
  );
  speakWithMicPauseRef.current = speakWithMicPause;

  const executeVoiceCommand = useCallback(
    async (rawUtterance: string) => {
      const clean = rawUtterance.trim();
      if (!clean) return;

      const nowTime = new Date().toTimeString().slice(0, 8);
      setLastConfirmedTranscript(clean);
      setVoiceTurns((prev) => [
        ...prev,
        {
          id: `vu-${Date.now()}`,
          sender: 'user',
          text: clean,
          timestamp: nowTime,
        },
      ]);

      // 0.0) Assistant Command Self-Review ("راجع الأوامر / الأوامر التي تم تنفيذها / أقرب أمر")
      const wantsCommandReview =
        /(راجع|مراجعة|مراجعه|الأوامر\s*التي\s*تم|الأوامر\s*المنفذة|أقرب\s*أمر|قريبة\s*من\s*التنفيذ|وصلنا\s*لفين\s*في\s*الأوامر|ايه\s*اللي\s*اتنفذ)/i.test(
          clean
        ) && !/(افتح|اعرض|روح|وديني)\s*(صفحة)?\s*الأوامر/i.test(clean);

      if (wantsCommandReview) {
        const reviewReply = buildSpokenReviewOfCommands();
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: reviewReply,
            intentBadge: 'مراجعة الأوامر والنجوم',
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ]);
        await speakWithMicPause(reviewReply);
        return;
      }

      let orderedRecordId: string | null = null;
      const ensureOrderedCommand = () => {
        if (!orderedRecordId) {
          orderedRecordId = recordOrderedCommand({
            commandText: clean,
            source: 'companion_voice',
            progressPercent: 25,
            latestCheckpointNote: 'تم استلام الأمر وجاري التوجيه للتنفيذ',
          }).id;
        }
        return orderedRecordId;
      };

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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: replyText,
          latestCheckpointNote: 'تم تنفيذ أمر الاهتزاز',
          planSteps: [
            { id: 'vib-1', title: 'استلام أمر الاهتزاز', status: 'completed' },
            { id: 'vib-2', title: 'تنفيذ الأمر على محرك الهاتف', status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: replyText,
          latestCheckpointNote: 'تفعيل التشغيل في المقدمة والخدمة المستمرة',
          planSteps: [
            { id: 'fg-1', title: 'تفعيل منع إغلاق الشاشة', status: 'completed' },
            { id: 'fg-2', title: 'تثبيت إشعار الخدمة المستمر', status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: replyText,
          latestCheckpointNote: 'تفعيل النافذة العائمة الدائمة',
          planSteps: [
            { id: 'pip-1', title: 'تهيئة طبقة الظهور العائم', status: 'completed' },
            { id: 'pip-2', title: 'تثبيت النافذة فوق الشاشات', status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: cacheRes.message,
          latestCheckpointNote: 'تجهيز وتخزين صوت السكرتير دون شبكة',
          planSteps: [
            { id: 'sec-1', title: 'تخزين مقاطع صوت السكرتير', status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: summaryReply,
          latestCheckpointNote: 'تنفيذ وضع السكرتير الشخصي',
          planSteps: [
            { id: 'sec-mode-1', title: 'تفعيل رد السكرتير الشخصي', status: 'completed' },
          ],
        });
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

          updateOrderedCommand(ensureOrderedCommand(), {
            status: 'completed',
            progressPercent: 100,
            assistantReply: replyText,
            latestCheckpointNote: 'فحص الخادم و Cloudflare / R2',
            planSteps: [
              { id: 'srv-1', title: 'فحص الخادم والشبكة', status: 'completed' },
              { id: 'srv-2', title: 'التحقق من Cloudflare و R2', status: 'completed' },
            ],
          });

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
      if (looksLikePhoneControlCmd && onExecutePhoneCommand) {
        await onExecutePhoneCommand(clean);
        const replyText = `حاضر يا فندم، بدأت تنفيذ "${clean}" بالتحكم الواقعي المتواصل بدون توقف حتى إتمام كل الخطوات.`;
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'in_progress',
          progressPercent: 75,
          assistantReply: replyText,
          latestCheckpointNote: `جاري تنفيذ أمر التحكم: ${clean}`,
          planSteps: [
            { id: 'ph-1', title: 'تحليل أمر التحكم الواقعي', status: 'completed' },
            { id: 'ph-2', title: 'إرسال الأمر لجسر التنفيذ', status: 'current' },
          ],
        });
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
        await speakWithMicPause(replyText, 'background');
        return;
      }

      // 2) Check direct voice page navigation (unless it's an external site request)
      const looksLikeExternalSite = /(https?:\/\/|www\.|\.com|\.net|\.org|موقع\s+)/i.test(clean);
      const navIntent = looksLikeExternalSite
        ? { type: 'unknown' as const }
        : detectVoiceNavigationIntent(clean);
      if (navIntent.type === 'new_task') {
        const replyText = 'تمام يا فندم، فتحتلك نافذة إنشاء مهمة جديدة دلوقتي.';
        onOpenNewTask();
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          assistantReply: replyText,
          latestCheckpointNote: 'فتح نافذة مهمة جديدة',
          planSteps: [
            { id: 'nt-1', title: 'استلام طلب مهمة جديدة', status: 'completed' },
            { id: 'nt-2', title: 'فتح نافذة إنشاء المهمة', status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          targetSection: navIntent.section,
          assistantReply: replyText,
          latestCheckpointNote: `تم الانتقال إلى ${navIntent.label}`,
          planSteps: [
            { id: 'nav-1', title: 'تحديد الصفحة المستهدفة', status: 'completed' },
            { id: 'nav-2', title: `فتح ${navIntent.label}`, status: 'completed' },
          ],
        });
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
        updateOrderedCommand(ensureOrderedCommand(), {
          status: internalParsed.kind === 'create_task' ? 'in_progress' : 'completed',
          progressPercent: internalParsed.kind === 'create_task' ? 45 : 100,
          assistantReply: autoReply,
          latestCheckpointNote: autoReply,
          planSteps: [
            { id: 'int-1', title: 'تحليل الأمر الداخلي', status: 'completed' },
            {
              id: 'int-2',
              title: 'التنفيذ داخل التطبيق',
              status: internalParsed.kind === 'create_task' ? 'current' : 'completed',
            },
          ],
        });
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
      const searchQuery = extractInAppSearchQuery(clean);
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

        updateOrderedCommand(ensureOrderedCommand(), {
          status: 'completed',
          progressPercent: 100,
          targetSection: hits[0]?.targetSection,
          linkedTaskId: hits[0]?.targetTaskId,
          assistantReply: replyText,
          latestCheckpointNote: hits.length > 0 ? `الانتقال إلى ${hits[0].title}` : 'بحث داخلي مكتمل',
          planSteps: [
            { id: 'sr-1', title: `البحث عن "${searchQuery}"`, status: 'completed' },
            { id: 'sr-2', title: `عرض النتائج (${hits.length})`, status: 'completed' },
          ],
        });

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

      // 3) Full AI Voice Command Execution via /api/agent/chat with Live Screen & Icon Context
      setProcessingCommand(true);
      try {
        const response = await fetch(resolveApiUrl('/api/agent/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: clean,
            mode: 'auto',
            attachments: [],
            history: voiceTurns.slice(-4).map((t) => ({
              role: t.sender === 'user' ? 'user' : 'model',
              text: t.text,
            })),
            rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
            activeTaskTitle: activeTask?.title,
            screenContext: buildWorkspaceAwarenessSummary({ activeTaskTitle: activeTask?.title }),
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          actionType?: 'chat_reply' | 'create_task' | 'build_app' | 'decision_needed' | 'open_site';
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
        let createdTaskTitle: string | undefined;
        let intentBadge = 'مناقشة تفاعلية';

        const shouldExecuteTaskNow =
          data.actionType === 'create_task' &&
          Boolean(data.taskPlan?.title) &&
          data.executionRequested === true;

        if (data.actionType === 'open_site' && data.siteTarget) {
          intentBadge = `فتح موقع: ${data.siteTarget}`;
          void onOpenSiteInBrowser?.(data.siteTarget, true);
          updateOrderedCommand(ensureOrderedCommand(), {
            status: 'completed',
            progressPercent: 100,
            targetSection: 'browser',
            latestCheckpointNote: `تم فتح ${data.siteTarget} في المتصفح المباشر`,
            planSteps: [
              { id: 'site-1', title: 'تحديد الموقع المطلوب', status: 'completed' },
              { id: 'site-2', title: `فتح ${data.siteTarget}`, status: 'completed' },
            ],
          });
        } else if (data.actionType === 'build_app' && data.generatedApp?.previewHtml) {
          createdTaskId = onBuildAppFromChat(
            data.generatedApp,
            clean || data.generatedApp.appTitle
          );
          createdTaskTitle = data.generatedApp.appTitle;
          intentBadge = `بناء تطبيق: ${data.generatedApp.appTitle}`;
          updateOrderedCommand(ensureOrderedCommand(), {
            title: `بناء: ${data.generatedApp.appTitle}`,
            linkedTaskId: createdTaskId,
            targetSection: 'workspace',
            status: 'completed',
            progressPercent: 100,
            latestCheckpointNote: `تم بناء التطبيق "${data.generatedApp.appTitle}" بنجاح`,
          });
        } else if (shouldExecuteTaskNow && data.taskPlan?.title) {
          createdTaskId = onCreateTaskFromChat(
            data.taskPlan,
            clean,
            Boolean(data.requiresDecision),
            data.decisionQuestion
          );
          createdTaskTitle = data.taskPlan.title;
          intentBadge = `مهمة جديدة: ${data.taskPlan.title}`;
          updateOrderedCommand(ensureOrderedCommand(), {
            title: data.taskPlan.title,
            linkedTaskId: createdTaskId,
            targetSection: 'workspace',
            status: data.requiresDecision ? 'paused' : 'in_progress',
            progressPercent: 20,
            planSteps: (
              data.taskPlan.steps ?? ['تحليل المتطلبات', 'إعداد خطة التنفيذ', 'تنفيذ المخرجات', 'المراجعة النهائية']
            ).map((st, idx) => ({
              id: `ord-tstep-${idx}`,
              title: st,
              status: idx === 0 ? 'current' : 'remaining',
            })),
            latestCheckpointNote: `بدأت مهمة "${data.taskPlan.title}" في غرفة التحكم`,
          });
        }

        if (data.requiresDecision || data.actionType === 'decision_needed') {
          onTriggerDecisionAlert(
            'قرار مطلوب من الوكيل',
            data.decisionQuestion || data.replyText || 'الوكيل ينتظر قرارك.',
            createdTaskId ?? activeTask?.id,
            data.decisionChoices
          );
          intentBadge = 'بانتظار قرارك';
          updateOrderedCommand(ensureOrderedCommand(), {
            status: 'paused',
            progressPercent: 75,
            latestCheckpointNote: data.decisionQuestion || 'متوقف بانتظار قرارك',
          });
        }

        const candidatePlan =
          !shouldExecuteTaskNow && !createdTaskId
            ? data.proposedTaskPlan || (data.taskPlan?.title ? data.taskPlan : undefined)
            : undefined;

        const spoken = data.voiceSummary || data.replyText || 'أهلاً بك، أنا معك للمناقشة أو التنفيذ وقت ما تأمر.';
        setVoiceTurns((prev) => [
          ...prev,
          {
            id: `va-${Date.now()}`,
            sender: 'agent',
            text: data.replyText || spoken,
            intentBadge,
            timestamp: new Date().toTimeString().slice(0, 8),
            suggestedChoices: Array.isArray(data.suggestedChoices) ? data.suggestedChoices : undefined,
            proposedTaskPlan: candidatePlan,
            sourcePrompt: clean,
            createdTaskId,
            createdTaskTitle,
          },
        ]);
        // Decision alerts already speak immediately with popup priority; do not speak twice
        if (!data.requiresDecision && data.actionType !== 'decision_needed') {
          await speakWithMicPause(spoken, 'background');
        }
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

  const dispatchSpokenUtterance = useCallback(
    (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;
      if (isLikelySelfEchoTranscript(clean)) return;

      const wasSpeakingOrPaused =
        Boolean(pausedSpeechRef.current) ||
        agentSpeakingRef.current ||
        isAgentCurrentlySpeaking();

      if (wasSpeakingOrPaused) {
        if (!isSpeechAddressedToAssistant(clean)) {
          // Side voice / speech not addressed to the assistant: pause current reply and resume once external voice finishes
          if (!pausedSpeechRef.current) {
            const remaining = getRemainingSpokenText();
            if (remaining) {
              pausedSpeechRef.current = {
                remainingText: remaining,
                priority: activeSpeechPriorityRef.current,
              };
            }
          }
          if (agentSpeakingRef.current || isAgentCurrentlySpeaking()) {
            stopAgentTtsPlayback('pause_for_voice');
            agentSpeakingRef.current = false;
            setSpeakingReply(false);
          }
          lastInterimInSessionRef.current = '';
          setLiveInterimTranscript('');
          setMicStatusNote('صوت خارجي غير موجه للمساعد — سأكمل كلامي بعد انتهاء الصوت...');
          scheduleResumePausedSpeech(1400);
          return;
        }
        clearPausedSpeech();
        stopAgentTtsPlayback('user_barge_in');
        agentSpeakingRef.current = false;
        setSpeakingReply(false);
      }

      const now = Date.now();
      const prev = lastDispatchedUtteranceRef.current;
      if (prev.text === clean.toLowerCase() && now - prev.at < 2000) {
        return;
      }
      lastDispatchedUtteranceRef.current = { text: clean.toLowerCase(), at: now };
      lastInterimInSessionRef.current = '';
      setLiveInterimTranscript('');
      setLastConfirmedTranscript(clean);
      void executeVoiceCommandRef.current(clean);
    },
    [clearPausedSpeech, scheduleResumePausedSpeech]
  );

  const startVadCapture = useCallback(async () => {
    if (typeof window === 'undefined' || vadActiveRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      actuallyListeningRef.current = false;
      setContinuousMicOn(false);
      setMicBlockedState(true);
      setMicStatusNote(
        'المتصفح الحالي لا يدعم الالتقاط الصوتي المباشر — اضغط على المايك أو اكتب أمرك.'
      );
      return;
    }

    try {
      const wSpeechCheck = window as unknown as {
        SpeechRecognition?: new () => ContinuousSpeechRecognition;
        webkitSpeechRecognition?: new () => ContinuousSpeechRecognition;
      };
      const hasBrowserSpeechRec = Boolean(
        wSpeechCheck.SpeechRecognition || wSpeechCheck.webkitSpeechRecognition
      );

      let stream =
        hardwareMicStreamsRef.current.find((s) =>
          s.getAudioTracks().some((t) => t.readyState === 'live')
        ) || null;
      if (!stream) {
        const hw = await ensureHardwarePhoneMics(hasUserGestureRef.current);
        if (!hw.granted) {
          actuallyListeningRef.current = false;
          setContinuousMicOn(false);
          setMicBlockedState(true);
          setMicStatusNote('اضغط على زر المايك أو أي مكان بالشاشة لمنح إذن تشغيل المايك.');
          return;
        }
        stream =
          hardwareMicStreamsRef.current.find((s) =>
            s.getAudioTracks().some((t) => t.readyState === 'live')
          ) || null;
      }
      if (!stream || !wantContinuousRef.current || userManuallyMutedRef.current) {
        return;
      }

      stopVadCapture();
      vadActiveRef.current = true;
      vadStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      const audioCtx = AudioCtx ? new AudioCtx() : null;
      vadAudioCtxRef.current = audioCtx;
      let analyser: AnalyserNode | null = null;
      let freqBuf: Uint8Array<ArrayBuffer> | null = null;

      if (audioCtx) {
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => undefined);
        }
        const src = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        freqBuf = new Uint8Array(analyser.fftSize);
      }

      actuallyListeningRef.current = true;
      setContinuousMicOn(true);
      setMicBlockedState(false);
      setMicMuted(false);
      if (!hasPlayedMicOnChimeRef.current) {
        hasPlayedMicOnChimeRef.current = true;
        playMicActivationTone(true);
      }
      setMicStatusNote(
        activePhoneMicCountRef.current > 1
          ? `متصل دائماً — ${activePhoneMicCountRef.current} مايكات بالهاتف نشطة وتلتقط كلامك`
          : 'متصل دائماً — المايك مفتوح ويلتقط كلامك مباشرة'
      );

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      let speechActive = false;
      let speechStartMs = 0;
      let lastLoudMs = 0;
      let chunks: BlobPart[] = [];

      const finishSegment = (shouldTranscribe: boolean) => {
        speechActive = false;
        const rec = vadRecorderRef.current;
        vadRecorderRef.current = null;
        if (!rec) return;
        rec.onstop = async () => {
          const captured = chunks;
          chunks = [];
          if (!shouldTranscribe || captured.length === 0 || vadRecordingBusyRef.current) {
            if (!agentSpeakingRef.current) setLiveInterimTranscript('');
            return;
          }
          const blob = new Blob(captured, {
            type: rec.mimeType || preferredMime || 'audio/webm',
          });
          if (blob.size < 1800) {
            setLiveInterimTranscript('');
            return;
          }
          vadRecordingBusyRef.current = true;
          try {
            const base64Audio = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(String(reader.result || ''));
              reader.onerror = () => resolve('');
              reader.readAsDataURL(blob);
            });
            if (!base64Audio) {
              setLiveInterimTranscript('');
              return;
            }
            const res = await fetch(resolveApiUrl('/api/voice/transcribe'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64: base64Audio,
                mimeType: blob.type || 'audio/webm',
                language: 'ar-EG',
              }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              transcript?: string;
              code?: string;
            };
            const text = (data.transcript || '').trim();
            setLiveInterimTranscript('');
            if (res.status === 503 || data.code === 'VOICE_TRANSCRIBE_UNAVAILABLE') {
              if (hasBrowserSpeechRec) {
                preferVadFallbackRef.current = false;
                consecutiveSpeechErrorRef.current = 0;
                stopVadCapture();
                window.setTimeout(() => {
                  resumeListeningRef.current();
                }, 140);
                return;
              }
              setMicStatusNote('المايك مفتوح — أضف مفتاح Gemini في الإعدادات لتفريغ الصوت على الخادم');
              return;
            }
            if (res.ok && data.ok && text) {
              dispatchSpokenUtterance(text);
            }
          } catch {
            setLiveInterimTranscript('');
          } finally {
            vadRecordingBusyRef.current = false;
          }
        };
        try {
          if (rec.state !== 'inactive') rec.stop();
        } catch {
          // ignore
        }
      };

      vadPollTimerRef.current = window.setInterval(() => {
        if (!vadActiveRef.current || !wantContinuousRef.current || userManuallyMutedRef.current) {
          return;
        }
        if (!analyser || !freqBuf) return;

        analyser.getByteTimeDomainData(freqBuf);
        let sumSq = 0;
        for (let i = 0; i < freqBuf.length; i += 1) {
          const norm = (freqBuf[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / freqBuf.length);
        const nowMs = Date.now();

        if (rms > 0.013) {
          lastLoudMs = nowMs;
          if (!speechActive && !vadRecordingBusyRef.current) {
            try {
              const recorder = preferredMime
                ? new MediaRecorder(stream, { mimeType: preferredMime })
                : new MediaRecorder(stream);
              chunks = [];
              recorder.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) {
                  chunks.push(ev.data);
                }
              };
              recorder.start(200);
              vadRecorderRef.current = recorder;
              speechActive = true;
              speechStartMs = nowMs;
              setLiveInterimTranscript('جاري الاستماع لصوتك...');
            } catch {
              // ignore recorder start glitch
            }
          }
        } else if (speechActive) {
          const silentFor = nowMs - lastLoudMs;
          const totalLen = nowMs - speechStartMs;
          if ((silentFor >= 750 && totalLen >= 350) || totalLen >= 8500) {
            setLiveInterimTranscript('جاري تفريغ كلامك...');
            finishSegment(true);
          }
        }
      }, 90);
    } catch {
      actuallyListeningRef.current = false;
      setContinuousMicOn(false);
      setMicBlockedState(true);
      setMicStatusNote('المساعد متصل بك — المس الشاشة أو زر المايك للسماح بالاستماع.');
    }
  }, [dispatchSpokenUtterance, ensureHardwarePhoneMics, setMicBlockedState, stopVadCapture]);

  const startContinuousMic = useCallback(
    async (fromUserGesture = false) => {
      if (typeof window === 'undefined') return;
      const w = window as unknown as {
        SpeechRecognition?: new () => ContinuousSpeechRecognition;
        webkitSpeechRecognition?: new () => ContinuousSpeechRecognition;
      };
      const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;

      userManuallyMutedRef.current = false;
      setMicMuted(false);
      wantContinuousRef.current = true;

      if (fromUserGesture) {
        hasUserGestureRef.current = true;
      }

      setMicStatusNote('جاري طلب إذن الميكروفون وتشغيل كل مايكات الهاتف...');

      if (!hardwareMicConflictRef.current) {
        const hw = await ensureHardwarePhoneMics(fromUserGesture || hasUserGestureRef.current);
        if (!wantContinuousRef.current || userManuallyMutedRef.current) return;
        if (!hw.granted && hw.blockedReason === 'not-allowed') {
          actuallyListeningRef.current = false;
          setContinuousMicOn(false);
          setMicBlockedState(true);
          setMicStatusNote('مطلوب إذن الميكروفون — اضغط على زر المايك أو الشاشة للتفعيل الآن');
          return;
        }
        if (hw.granted && !hasPlayedMicOnChimeRef.current && (fromUserGesture || hasUserGestureRef.current)) {
          hasPlayedMicOnChimeRef.current = true;
          playMicActivationTone(true);
        }
      }

      if (!SpeechRec || preferVadFallbackRef.current) {
        setMicStatusNote('جاري فتح المايك والالتقاط الصوتي المباشر...');
        void startVadCapture();
        return;
      }

      setMicBlockedState(false);

      const scheduleNextListen = (launchFn: () => void, delayMs: number) => {
        if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
        restartTimerRef.current = setTimeout(() => {
          if (!wantContinuousRef.current || userManuallyMutedRef.current) return;
          if (preferVadFallbackRef.current) {
            void startVadCapture();
            return;
          }
          launchFn();
        }, delayMs);
      };

      const launchRecognizer = () => {
        if (!wantContinuousRef.current || userManuallyMutedRef.current) return;
        if (preferVadFallbackRef.current) {
          void startVadCapture();
          return;
        }
        // Keep active hardware phone mics running; stop only VAD recorder if active
        stopVadCapture();
        if (recognitionRef.current) {
          const prevRec = recognitionRef.current;
          prevRec.onstart = null;
          prevRec.onspeechstart = null;
          prevRec.onspeechend = null;
          prevRec.onresult = null;
          prevRec.onerror = null;
          prevRec.onend = null;
          try {
            if (typeof prevRec.abort === 'function') {
              prevRec.abort();
            } else {
              prevRec.stop();
            }
          } catch {
            // ignore
          }
          recognitionRef.current = null;
        }
        try {
          const isAndroidDevice =
            typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
          const rec = new SpeechRec();
          rec.lang = 'ar-EG';
          // Android Chrome stalls after the first phrase when continuous = true; use rapid restart loop on Android
          rec.continuous = !isAndroidDevice;
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          lastInterimInSessionRef.current = '';

          rec.onstart = () => {
            actuallyListeningRef.current = true;
            consecutiveSpeechErrorRef.current = 0;
            setMicBlockedState(false);
            setContinuousMicOn(true);
            if (!hasPlayedMicOnChimeRef.current) {
              hasPlayedMicOnChimeRef.current = true;
              playMicActivationTone(true);
            }
            setMicStatusNote(
              activePhoneMicCountRef.current > 1
                ? `متصل دائماً — ${activePhoneMicCountRef.current} مايكات بالهاتف نشطة (ar-EG)`
                : 'متصل دائماً — المايك مفتوح ومستمر (ar-EG)'
            );
          };

          rec.onresult = (ev) => {
            consecutiveSpeechErrorRef.current = 0;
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
            const trimmedInterim = interim.trim();
            const speakingNow = agentSpeakingRef.current || isAgentCurrentlySpeaking();
            if (trimmedInterim) {
              // Strictly ignore any sound/words echoed from the device speaker
              if (!isLikelySelfEchoTranscript(trimmedInterim)) {
                lastInterimInSessionRef.current = trimmedInterim;
                const addressed = isSpeechAddressedToAssistant(trimmedInterim);
                if (speakingNow) {
                  // Pause assistant speech politely whenever external non-device voice is detected
                  if (!pausedSpeechRef.current) {
                    const remaining = getRemainingSpokenText();
                    if (remaining) {
                      pausedSpeechRef.current = {
                        remainingText: remaining,
                        priority: activeSpeechPriorityRef.current,
                      };
                    }
                  }
                  stopAgentTtsPlayback('pause_for_voice');
                  agentSpeakingRef.current = false;
                  setSpeakingReply(false);
                  scheduleResumePausedSpeech(2100);
                } else if (pausedSpeechRef.current && !addressed) {
                  scheduleResumePausedSpeech(1800);
                }

                // Always show non-echo live words on screen immediately so user sees what is captured
                setLiveInterimTranscript(trimmedInterim);
              }
            } else if (finals.length === 0) {
              lastInterimInSessionRef.current = '';
              setLiveInterimTranscript('');
            }
            if (finals.length > 0) {
              const fullFinal = finals.join(' ').trim();
              dispatchSpokenUtterance(fullFinal);
            }
          };

          rec.onerror = (ev) => {
            actuallyListeningRef.current = false;
            const errCode = ev?.error || '';
            if (errCode === 'no-speech' || errCode === 'aborted') {
              if (wantContinuousRef.current && !userManuallyMutedRef.current) {
                scheduleNextListen(launchRecognizer, isAndroidDevice ? 70 : 120);
              }
              return;
            }
            if (errCode === 'not-allowed') {
              if (hasUserGestureRef.current && hardwareMicStreamsRef.current.length > 0) {
                preferVadFallbackRef.current = true;
                void startVadCapture();
                return;
              }
              setContinuousMicOn(false);
              setMicBlockedState(true);
              setMicStatusNote('اضغط على زر المايك أو أي مكان بالشاشة لتفعيل المايك مباشرة');
              return;
            }
            if (
              errCode === 'audio-capture' &&
              hardwareMicStreamsRef.current.length > 0 &&
              !hardwareMicConflictRef.current
            ) {
              // On OEM Android devices where concurrent getUserMedia blocks SpeechRecognition HAL, release hardware stream once and retry
              hardwareMicConflictRef.current = true;
              releaseHardwarePhoneMics();
              scheduleNextListen(launchRecognizer, 120);
              return;
            }
            if (
              errCode === 'service-not-allowed' ||
              errCode === 'network' ||
              errCode === 'language-not-supported' ||
              errCode === 'audio-capture'
            ) {
              consecutiveSpeechErrorRef.current += 1;
              const shouldSwitchToVad =
                errCode === 'service-not-allowed' ||
                errCode === 'language-not-supported' ||
                consecutiveSpeechErrorRef.current >= 2;
              if (shouldSwitchToVad) {
                preferVadFallbackRef.current = true;
                try {
                  rec.stop();
                } catch {
                  // ignore
                }
                void startVadCapture();
                return;
              }
            }
            if (wantContinuousRef.current && !userManuallyMutedRef.current) {
              scheduleNextListen(launchRecognizer, 150);
            }
          };

          rec.onend = () => {
            actuallyListeningRef.current = false;
            const lingeringInterim = lastInterimInSessionRef.current.trim();
            if (lingeringInterim && !isLikelySelfEchoTranscript(lingeringInterim)) {
              dispatchSpokenUtterance(lingeringInterim);
            }
            lastInterimInSessionRef.current = '';

            if (wantContinuousRef.current && !userManuallyMutedRef.current) {
              if (preferVadFallbackRef.current) {
                void startVadCapture();
              } else {
                scheduleNextListen(launchRecognizer, isAndroidDevice ? 60 : 120);
              }
            } else {
              setContinuousMicOn(false);
            }
          };

          recognitionRef.current = rec;
          rec.start();
        } catch {
          actuallyListeningRef.current = false;
          if (hardwareMicStreamsRef.current.length > 0) {
            // Hardware mics are active; fallback cleanly to VAD monitor instead of appearing dead
            void startVadCapture();
            return;
          }
          setContinuousMicOn(false);
          if (wantContinuousRef.current && !userManuallyMutedRef.current) {
            setMicBlockedState(true);
            setMicStatusNote('المساعد متصل بك — المس الشاشة أو زر المايك لتفعيل السمع التلقائي.');
            scheduleNextListen(launchRecognizer, 450);
          }
        }
      };

      resumeListeningRef.current = () => {
        if (!wantContinuousRef.current || userManuallyMutedRef.current) return;
        if (preferVadFallbackRef.current || !SpeechRec) {
          if (!vadActiveRef.current) {
            void startVadCapture();
          }
          return;
        }
        if (!actuallyListeningRef.current) {
          scheduleNextListen(launchRecognizer, 120);
        }
      };

      launchRecognizer();
    },
    [
      dispatchSpokenUtterance,
      ensureHardwarePhoneMics,
      releaseHardwarePhoneMics,
      scheduleResumePausedSpeech,
      setMicBlockedState,
      startVadCapture,
      stopVadCapture,
    ]
  );

  // Sync speaking video state with global TTS while keeping microphone continuously open
  useEffect(() => {
    const unsubInterrupt = subscribeSpeechInterrupt(({ reason }) => {
      if (reason === 'pause_for_voice') {
        setSpeakingReply(false);
        agentSpeakingRef.current = false;
        return;
      }
      if (
        reason === 'popup_override' ||
        reason === 'manual_stop' ||
        reason === 'popup_dismissed' ||
        reason === 'user_barge_in' ||
        reason === 'new_speech'
      ) {
        if (reason !== 'new_speech') {
          clearPausedSpeech();
        }
        setSpeakingReply(false);
        agentSpeakingRef.current = false;
        if (
          wantContinuousRef.current &&
          !userManuallyMutedRef.current &&
          !actuallyListeningRef.current &&
          !vadActiveRef.current
        ) {
          resumeListeningRef.current();
        }
      }
    });
    const unsubGlobalSpeak = subscribeAgentSpeakingChange((speaking) => {
      agentSpeakingRef.current = speaking;
      setSpeakingReply(speaking);
      if (
        wantContinuousRef.current &&
        !userManuallyMutedRef.current &&
        !actuallyListeningRef.current &&
        !vadActiveRef.current
      ) {
        resumeListeningRef.current();
      }
    });
    return () => {
      unsubInterrupt();
      unsubGlobalSpeak();
    };
  }, [clearPausedSpeech]);

  // Keep the assistant continuously connected while the app is open, requesting hardware mic & unlocking on first interaction
  useEffect(() => {
    if (typeof window === 'undefined') return;
    void startContinuousMic(false);

    const handleUserGestureUnlock = (ev: Event) => {
      hasUserGestureRef.current = true;
      if (userManuallyMutedRef.current) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-mic-toggle-btn="true"]')) return;
      const hasHardwareOrVad =
        activePhoneMicCountRef.current > 0 || vadActiveRef.current || hardwareMicConflictRef.current;
      if (
        actuallyListeningRef.current &&
        !micBlockedPendingGestureRef.current &&
        hasHardwareOrVad
      ) {
        window.removeEventListener('pointerdown', handleUserGestureUnlock);
        window.removeEventListener('keydown', handleUserGestureUnlock);
        return;
      }
      preferVadFallbackRef.current = false;
      void startContinuousMic(true);
    };

    window.addEventListener('pointerdown', handleUserGestureUnlock, { passive: true });
    window.addEventListener('keydown', handleUserGestureUnlock, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleUserGestureUnlock);
      window.removeEventListener('keydown', handleUserGestureUnlock);
      wantContinuousRef.current = false;
      actuallyListeningRef.current = false;
      clearPausedSpeech();
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      stopVadCapture();
      releaseHardwarePhoneMics();
    };
  }, [clearPausedSpeech, releaseHardwarePhoneMics, startContinuousMic, stopVadCapture]);

  useEffect(() => {
    const handleCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (
        target.closest('[data-agent-choice-modal="true"]') ||
        target.closest('[data-live-speech-overlay="true"]') ||
        target.closest('[role="alertdialog"]') ||
        target.closest('[data-resize-grip="true"]')
      ) {
        return;
      }

      const clickable = target.closest('button, [role="button"], [role="tab"], [role="menuitem"], a[href]') as HTMLElement | null;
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

  // Continuously record visited pages and refresh live visible icons on screen
  useEffect(() => {
    const label = SECTION_ARABIC_NAMES[activeSection] || 'غرفة التحكم';
    const stamp = new Date().toTimeString().slice(0, 8);
    setRecentSections((prev) => {
      const next = [
        { sectionId: activeSection, label, timestamp: stamp },
        ...prev.filter((item) => item.sectionId !== activeSection),
      ].slice(0, 12);
      return next;
    });
    setSelectedReply(
      buildEgyptianAgentReply({
        buttonLabel: label,
        activeSection,
        activeTask,
        engineStatus,
        demoPlaying,
        demoFrameIndex,
        agents,
      })
    );
  }, [activeSection, activeTask, engineStatus, demoPlaying, demoFrameIndex, agents]);

  useEffect(() => {
    const refreshControls = () => {
      setVisibleUiControls(scanVisibleScreenControls());
    };
    const t1 = window.setTimeout(refreshControls, 140);
    const t2 = window.setTimeout(refreshControls, 550);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeSection, drawerOpen, actionLog.length]);

  const activeReply =
    selectedReply ??
    buildEgyptianAgentReply({
      buttonLabel: SECTION_ARABIC_NAMES[activeSection] || 'غرفة التحكم',
      activeSection,
      activeTask,
      engineStatus,
      demoPlaying,
      demoFrameIndex,
      agents,
    });

  // Publish live state continuously to MainControlAssistantStage & AI Context Bridge
  useEffect(() => {
    const latestAgentTurn = [...voiceTurns].reverse().find((t) => t.sender === 'agent');
    publishAssistantLiveSnapshot({
      connected: true,
      listening: continuousMicOn,
      micMuted,
      speaking: speakingReply,
      processing: processingCommand,
      micBlockedPendingGesture,
      statusNote: micStatusNote,
      interimTranscript: liveInterimTranscript,
      lastTranscript: lastConfirmedTranscript,
      lastAgentReply: latestAgentTurn?.text || activeReply.functionExplanation,
      currentStage: activeReply.currentStage,
      currentStageTitle: activeReply.currentStageTitle,
      activeSection,
      activeSectionLabel: SECTION_ARABIC_NAMES[activeSection] || 'غرفة التحكم',
      drawerOpen,
      recentSections,
      recentActions: actionLog.slice(0, 10).map((a) => ({
        buttonLabel: a.buttonLabel,
        sectionTitle: a.sectionTitle,
        stageReached: a.stageReached,
        timestamp: a.timestamp,
      })),
      visibleUiControls,
    });
  }, [
    actionLog,
    activeReply.currentStage,
    activeReply.currentStageTitle,
    activeReply.functionExplanation,
    activeSection,
    continuousMicOn,
    drawerOpen,
    micMuted,
    liveInterimTranscript,
    lastConfirmedTranscript,
    micBlockedPendingGesture,
    micStatusNote,
    processingCommand,
    recentSections,
    speakingReply,
    visibleUiControls,
    voiceTurns,
  ]);

  const handleOpenVoiceAssistant = useCallback(() => {
    hasUserGestureRef.current = true;
    setDrawerTab('voice');
    setDrawerOpen(true);
    if (!userManuallyMutedRef.current) {
      preferVadFallbackRef.current = false;
      consecutiveSpeechErrorRef.current = 0;
      hardwareMicConflictRef.current = false;
      void startContinuousMic(true);
    }
    if (!hasGreetedCallRef.current) {
      hasGreetedCallRef.current = true;
      void speakWithMicPause(CALL_OPENING_GREETING);
    }
  }, [speakWithMicPause, startContinuousMic]);

  // Listen to bridge events triggered from MainControlAssistantStage overlay controls
  useEffect(() => {
    const onCommand = (ev: Event) => {
      const text = (ev as CustomEvent<{ text?: string }>).detail?.text;
      if (text && text.trim()) {
        clearPausedSpeech();
        void executeVoiceCommandRef.current(text.trim());
      }
    };
    const onMicAction = (ev: Event) => {
      hasUserGestureRef.current = true;
      const action = (ev as CustomEvent<{ action?: 'start' | 'stop' | 'toggle' }>).detail?.action || 'toggle';
      if (action === 'start') {
        preferVadFallbackRef.current = false;
        consecutiveSpeechErrorRef.current = 0;
        hardwareMicConflictRef.current = false;
        void startContinuousMic(true);
      } else if (action === 'stop') {
        stopContinuousMic(true);
      } else if (
        userManuallyMutedRef.current ||
        micBlockedPendingGestureRef.current ||
        !actuallyListeningRef.current
      ) {
        preferVadFallbackRef.current = false;
        consecutiveSpeechErrorRef.current = 0;
        hardwareMicConflictRef.current = false;
        void startContinuousMic(true);
      } else {
        stopContinuousMic(true);
      }
    };
    const onOpenChat = (ev: Event) => {
      hasUserGestureRef.current = true;
      const tab = (ev as CustomEvent<{ tab?: 'voice' | 'guide' }>).detail?.tab || 'voice';
      setDrawerTab(tab);
      setDrawerOpen(true);
      if (!userManuallyMutedRef.current) {
        void startContinuousMic(true);
      }
    };
    const onSpeakLast = () => {
      hasUserGestureRef.current = true;
      const latestAgentTurn = [...voiceTurns].reverse().find((t) => t.sender === 'agent');
      const speech =
        latestAgentTurn?.text ||
        `${activeReply.functionExplanation} ${activeReply.stopExplanation}`;
      clearPausedSpeech();
      void speakWithMicPause(speech);
    };

    window.addEventListener('madar-assistant-command', onCommand);
    window.addEventListener('madar-assistant-mic-toggle', onMicAction);
    window.addEventListener('madar-assistant-open-chat', onOpenChat);
    window.addEventListener('madar-assistant-speak-last', onSpeakLast);
    return () => {
      window.removeEventListener('madar-assistant-command', onCommand);
      window.removeEventListener('madar-assistant-mic-toggle', onMicAction);
      window.removeEventListener('madar-assistant-open-chat', onOpenChat);
      window.removeEventListener('madar-assistant-speak-last', onSpeakLast);
    };
  }, [
    activeReply.functionExplanation,
    activeReply.stopExplanation,
    clearPausedSpeech,
    speakWithMicPause,
    startContinuousMic,
    stopContinuousMic,
    voiceTurns,
  ]);

  useEffect(() => {
    if (openCallRequested) {
      handleOpenVoiceAssistant();
      onCallRequestHandled?.();
    }
  }, [openCallRequested, handleOpenVoiceAssistant, onCallRequestHandled]);

  const handleCloseDrawer = () => {
    setDrawerOpen(false);
    // Keep the assistant continuously connected & monitoring in the background while the app stays open
    if (speakingReply) {
      setSpeakingReply(false);
      agentSpeakingRef.current = false;
      stopAgentTtsPlayback();
    }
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

  // Dynamically move the compact floating control dock to page-specific non-blocking anchors as user switches pages
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setOrbPos(
      getSectionFloatingDockAnchor(
        activeSection,
        window.innerWidth,
        window.innerHeight,
        bottomNavVisible
      )
    );
  }, [activeSection, bottomNavVisible]);

  useEffect(() => {
    const onResize = () => {
      setOrbPos((prev) => ({
        left: Math.min(Math.max(prev.left, 8), Math.max(8, window.innerWidth - DOCK_WIDTH_EST - 8)),
        top: Math.min(Math.max(prev.top, 60), Math.max(60, window.innerHeight - DOCK_HEIGHT_EST - 64)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <div data-agent-companion="true">
      {/* Compact Draggable Multi-Button Floating Micro-Dock — Shifts Smoothly Across Pages */}
      {!drawerOpen && (
        <div
          onPointerDown={(e) => {
            if ((e.target as HTMLElement | null)?.closest('button')) return;
            dragStateRef.current = {
              dragging: true,
              moved: false,
              startX: e.clientX,
              startY: e.clientY,
              originLeft: orbPos.left,
              originTop: orbPos.top,
            };
          }}
          onPointerMove={(e) => {
            if (!dragStateRef.current.dragging) return;
            const dx = e.clientX - dragStateRef.current.startX;
            const dy = e.clientY - dragStateRef.current.startY;
            if (Math.hypot(dx, dy) > 6) {
              dragStateRef.current.moved = true;
              setIsDraggingDock(true);
            }
            const nextLeft = Math.min(
              Math.max(8, dragStateRef.current.originLeft + dx),
              Math.max(8, window.innerWidth - DOCK_WIDTH_EST - 8)
            );
            const nextTop = Math.min(
              Math.max(58, dragStateRef.current.originTop + dy),
              Math.max(58, window.innerHeight - DOCK_HEIGHT_EST - (bottomNavVisible ? 74 : 20))
            );
            setOrbPos({ left: nextLeft, top: nextTop });
          }}
          onPointerUp={() => {
            if (!dragStateRef.current.dragging) return;
            dragStateRef.current.dragging = false;
            setIsDraggingDock(false);
            try {
              window.localStorage.setItem(LAUNCHER_POS_KEY, JSON.stringify(orbPos));
            } catch {
              // ignore
            }
          }}
          style={{ left: `${orbPos.left}px`, top: `${orbPos.top}px`, touchAction: 'none' }}
          aria-label="أزرار المساعد العائمة سريعة التنقل"
          className={`fixed z-30 flex items-center gap-1 rounded-2xl border border-white/25 bg-slate-950/82 p-1 backdrop-blur-xl shadow-[0_14px_30px_-8px_rgba(15,23,42,0.5)] cursor-grab active:cursor-grabbing ${
            isDraggingDock ? '' : 'transition-[left,top] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]'
          }`}
        >
          <button
            type="button"
            data-plain-btn="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              handleOpenVoiceAssistant();
            }}
            aria-label="المساعد الشخصي للعميد — فتح المحادثة"
            title="المساعد الشخصي للعميد"
            className="relative flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 via-emerald-500 to-indigo-600 text-white shadow-xs hover:scale-105 active:scale-95 transition-transform"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            <span
              className={`absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950 ${
                continuousMicOn && !micMuted ? 'bg-emerald-400 animate-ping' : 'bg-sky-400'
              }`}
            />
          </button>

          <button
            type="button"
            data-plain-btn="true"
            data-mic-toggle-btn="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              hasUserGestureRef.current = true;
              if (micMuted || micBlockedPendingGesture || !continuousMicOn) {
                preferVadFallbackRef.current = false;
                consecutiveSpeechErrorRef.current = 0;
                hardwareMicConflictRef.current = false;
                void startContinuousMic(true);
              } else {
                stopContinuousMic(true);
              }
            }}
            aria-label={
              micMuted
                ? 'تشغيل المايك المستمر'
                : micBlockedPendingGesture || !continuousMicOn
                  ? 'تفعيل إذن المايك الآن'
                  : 'غلق المايك المستمر'
            }
            title={
              micMuted
                ? 'المايك مغلق — اضغط لتشغيله'
                : micBlockedPendingGesture || !continuousMicOn
                  ? 'اضغط لتفعيل إذن المايك الآن'
                  : 'المايك مفتوح — اضغط لغلقه'
            }
            className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-all active:scale-95 ${
              micMuted
                ? 'border-rose-400/80 bg-rose-600/90 text-white'
                : continuousMicOn && !micBlockedPendingGesture
                  ? 'border-emerald-300/60 bg-emerald-500/90 text-white'
                  : 'border-amber-300/70 bg-amber-500/90 text-slate-950 animate-pulse'
            }`}
          >
            {micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            data-plain-btn="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              hasUserGestureRef.current = true;
              clearPausedSpeech();
              void speakWithMicPause(
                `${activeReply.functionExplanation} ${activeReply.stopExplanation}`
              );
            }}
            aria-label="شرح صوتي فوري لهذه الصفحة"
            title="سماع شرح الصفحة الحالية"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-sky-300 hover:bg-white/20 hover:text-white transition-all active:scale-95"
          >
            <Volume2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-plain-btn="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              hasUserGestureRef.current = true;
              onOpenNewTask();
            }}
            aria-label="إطلاق مهمة سريعة"
            title="مهمة جديدة سريعة"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-amber-300 hover:bg-white/20 hover:text-white transition-all active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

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
            {/* Single Floating Video Assistant Floats Seamlessly Above This Drawer — No Duplicate Video Here */}
            <div ref={drawerScrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
              <div className="relative z-10 bg-white">
                {/* Header & Window Close Controls */}
                <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-gradient-to-l from-blue-50 via-white to-emerald-50 px-3.5 sm:px-5 py-3">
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
                          ? 'المساعد الشخصي للعميد — المراسلة والتنفيذ'
                          : 'متابعة الخطوات — شرح بالعامية المصرية'}
                      </h2>
                      <p className="text-[11px] text-slate-600 truncate">
                        {drawerTab === 'voice'
                          ? `متابع معك في: ${SECTION_ARABIC_NAMES[activeSection]} · ${visibleUiControls.length} عنصر مرئي`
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

                {/* 3. Cleanly Aligned Mode Tabs */}
                <div className="grid grid-cols-2 gap-2 border-b border-slate-200/80 bg-slate-50/90 px-3.5 sm:px-5 py-2.5">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('voice')}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-colors ${
                      drawerTab === 'voice'
                        ? 'bg-gradient-to-l from-blue-600 to-emerald-500 text-white shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>المراسلة والأوامر</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDrawerTab('guide')}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition-colors ${
                      drawerTab === 'guide'
                        ? 'bg-amber-400 text-slate-950 shadow-xs'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Compass className="h-3.5 w-3.5 shrink-0" />
                    <span>متابعة المراحل ({activeReply.currentStage}/6)</span>
                  </button>
                </div>

                {drawerTab === 'voice' ? (
                  <div className="p-3.5 sm:p-5 space-y-3.5">
                  {/* Ordered Commands Progress, Plans, 5-Stars & Hamada El-Ameed Archive */}
                  <OrderedCommandsProgressPanel
                    compact={true}
                    onSpeakReview={(summary) => {
                      void speakWithMicPause(summary);
                    }}
                    onOpenExecutedCommandsPage={() => {
                      handleCloseDrawer();
                      onSelectSection('executed_commands');
                    }}
                    onJumpToLatestProgress={(cmd) => {
                      handleCloseDrawer();
                      if (cmd.linkedTaskId && tasks.some((t) => t.id === cmd.linkedTaskId)) {
                        onOpenTaskWindow(cmd.linkedTaskId);
                      } else if (cmd.targetSection) {
                        onSelectSection(cmd.targetSection);
                      } else {
                        onSelectSection('executed_commands');
                      }
                    }}
                  />

                  {/* Organized Quick Action Grid */}
                  <div className="rounded-2xl border border-slate-200/90 bg-slate-50/85 p-3">
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        'راجع الأوامر المنفذة',
                        'افتح صفحة الأوامر',
                        'افتح حارس الهاتف',
                        'افتح القواعد',
                      ].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => void executeVoiceCommand(chip)}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-blue-200/90 bg-white px-2.5 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-50 transition-colors text-center"
                        >
                          <Sparkles className="h-3 w-3 shrink-0 text-amber-500" aria-hidden="true" />
                          <span className="truncate">{chip}</span>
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

                        {turn.sender === 'agent' && turn.suggestedChoices && turn.suggestedChoices.length > 0 && (
                          <div className="space-y-1.5 pt-1.5 border-t border-slate-200/80">
                            <span className="block text-[10px] font-bold text-blue-800">
                              اختيارات متابعة تفاعلية:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {turn.suggestedChoices.map((ch) => (
                                <button
                                  key={ch.id}
                                  type="button"
                                  onClick={() => {
                                    if (ch.kind === 'execute_now') {
                                      const planToRun: ChatTaskPlanPayload = turn.proposedTaskPlan ?? {
                                        title: (turn.sourcePrompt || turn.text).slice(0, 52),
                                        agentSpecialty: 'مساعد التنفيذ الميداني',
                                        steps: ['مراجعة المعطيات', 'تنفيذ الخطوات المتفق عليها', 'تسليم المخرج النهائي'],
                                      };
                                      const newId = onCreateTaskFromChat(
                                        planToRun,
                                        turn.sourcePrompt || turn.text,
                                        false
                                      );
                                      recordOrderedCommand({
                                        commandText: turn.sourcePrompt || planToRun.title,
                                        source: 'companion_voice',
                                        title: planToRun.title,
                                        linkedTaskId: newId,
                                        targetSection: 'workspace',
                                        status: 'in_progress',
                                        progressPercent: 25,
                                        latestCheckpointNote: `بدأ التنفيذ الصريح لمهمة "${planToRun.title}"`,
                                      });
                                      setVoiceTurns((prev) =>
                                        prev.map((t) =>
                                          t.id === turn.id
                                            ? { ...t, createdTaskId: newId, createdTaskTitle: planToRun.title }
                                            : t
                                        )
                                      );
                                      return;
                                    }
                                    if (ch.kind === 'schedule') {
                                      const today = new Date().toISOString().slice(0, 10);
                                      setScheduleDraftByTurnId((prev) => ({
                                        ...prev,
                                        [turn.id]: prev[turn.id] ?? { open: true, date: today, time: '18:00' },
                                      }));
                                      return;
                                    }
                                    void executeVoiceCommand(ch.followUpPrompt || ch.label);
                                  }}
                                  className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                                    ch.kind === 'yes' || ch.kind === 'execute_now'
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : ch.kind === 'no'
                                        ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                                        : ch.kind === 'schedule'
                                          ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                          : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300 hover:bg-blue-50'
                                  }`}
                                >
                                  <Sparkles className="h-3 w-3 shrink-0 text-blue-600" />
                                  <span>{ch.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {turn.sender === 'agent' &&
                          turn.proposedTaskPlan &&
                          !turn.createdTaskId &&
                          !turn.scheduledTaskId && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50/75 p-2 space-y-2 text-xs">
                              <p className="font-bold text-slate-900">
                                خطة مقترحة جاهزة عند أمرك: {turn.proposedTaskPlan.title}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const plan = turn.proposedTaskPlan!;
                                    const newId = onCreateTaskFromChat(
                                      plan,
                                      turn.sourcePrompt || turn.text,
                                      false
                                    );
                                    recordOrderedCommand({
                                      commandText: turn.sourcePrompt || plan.title,
                                      source: 'companion_voice',
                                      title: plan.title,
                                      linkedTaskId: newId,
                                      targetSection: 'workspace',
                                      status: 'in_progress',
                                      progressPercent: 20,
                                      latestCheckpointNote: `بدأ تنفيذ "${plan.title}" بأمر المستخدم`,
                                    });
                                    setVoiceTurns((prev) =>
                                      prev.map((t) =>
                                        t.id === turn.id
                                          ? { ...t, createdTaskId: newId, createdTaskTitle: plan.title }
                                          : t
                                      )
                                    );
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                                >
                                  <Play className="h-3 w-3" />
                                  <span>تنفيذ المهمة الآن</span>
                                </button>

                                {onScheduleTaskFromChat && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const today = new Date().toISOString().slice(0, 10);
                                      setScheduleDraftByTurnId((prev) => ({
                                        ...prev,
                                        [turn.id]: {
                                          open: !(prev[turn.id]?.open ?? false),
                                          date: prev[turn.id]?.date || today,
                                          time: prev[turn.id]?.time || '18:00',
                                        },
                                      }));
                                    }}
                                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                                  >
                                    <Calendar className="h-3 w-3" />
                                    <span>جدولة المهمة بوقت محدد</span>
                                  </button>
                                )}
                              </div>

                              {scheduleDraftByTurnId[turn.id]?.open && onScheduleTaskFromChat && (
                                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-white p-1.5">
                                  <input
                                    type="date"
                                    value={scheduleDraftByTurnId[turn.id].date}
                                    onChange={(e) =>
                                      setScheduleDraftByTurnId((prev) => ({
                                        ...prev,
                                        [turn.id]: { ...prev[turn.id], date: e.target.value },
                                      }))
                                    }
                                    className="h-7 rounded border border-slate-200 px-1.5 text-[10px] font-mono"
                                  />
                                  <Clock className="h-3 w-3 text-slate-500" />
                                  <input
                                    type="time"
                                    value={scheduleDraftByTurnId[turn.id].time}
                                    onChange={(e) =>
                                      setScheduleDraftByTurnId((prev) => ({
                                        ...prev,
                                        [turn.id]: { ...prev[turn.id], time: e.target.value },
                                      }))
                                    }
                                    className="h-7 rounded border border-slate-200 px-1.5 text-[10px] font-mono"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const draft = scheduleDraftByTurnId[turn.id];
                                      const plan = turn.proposedTaskPlan!;
                                      const scheduled = onScheduleTaskFromChat(
                                        plan,
                                        turn.sourcePrompt || turn.text,
                                        draft.date,
                                        draft.time
                                      );
                                      recordOrderedCommand({
                                        commandText: `جدولة: ${plan.title} (${draft.date} ${draft.time})`,
                                        source: 'companion_voice',
                                        title: `مجدولة: ${plan.title}`,
                                        linkedTaskId: scheduled.taskId,
                                        targetSection: 'schedule',
                                        status: 'paused',
                                        progressPercent: 15,
                                        latestCheckpointNote: `تمت الجدولة ليوم ${draft.date} الساعة ${draft.time}`,
                                      });
                                      setScheduleDraftByTurnId((prev) => ({
                                        ...prev,
                                        [turn.id]: { ...draft, open: false },
                                      }));
                                      setVoiceTurns((prev) =>
                                        prev.map((t) =>
                                          t.id === turn.id
                                            ? {
                                                ...t,
                                                scheduledTaskId: scheduled.taskId,
                                                scheduledLabel: `${draft.date} · ${draft.time}`,
                                              }
                                            : t
                                        )
                                      );
                                    }}
                                    className="inline-flex h-7 items-center gap-1 rounded bg-blue-600 px-2 text-[10px] font-bold text-white hover:bg-blue-700"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>تأكيد</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                        {turn.createdTaskId && (
                          <button
                            type="button"
                            onClick={() => onOpenTaskWindow(turn.createdTaskId!)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-blue-600 px-2.5 text-[11px] font-bold text-white hover:bg-blue-700"
                          >
                            <Layers className="h-3 w-3" />
                            <span>فتح المهمة: {turn.createdTaskTitle || 'متابعة التنفيذ'}</span>
                          </button>
                        )}

                        {turn.scheduledTaskId && turn.scheduledLabel && (
                          <button
                            type="button"
                            onClick={() => onOpenTaskWindow(turn.scheduledTaskId!)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-700"
                          >
                            <Calendar className="h-3 w-3" />
                            <span>مجدولة ({turn.scheduledLabel}) — فتح</span>
                          </button>
                        )}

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
              ) : (
              <div className="p-4 sm:p-5 space-y-4">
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

            {/* Pinned Bottom Composer Inside Assistant Chat Tab */}
            {drawerTab === 'voice' && (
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
