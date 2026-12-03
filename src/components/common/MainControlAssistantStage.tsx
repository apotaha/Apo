import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Activity,
  Bot,
  CalendarClock,
  Cloud,
  Code2,
  Cpu,
  Database,
  ExternalLink,
  FolderGit2,
  FolderTree,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  LayoutGrid,
  ListChecks,
  Maximize2,
  MessageCircle,
  MessageSquareText,
  Mic,
  MicOff,
  Move,
  Pin,
  PackageCheck,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Type,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../../types/workspace';
import {
  dispatchAssistantCommand,
  dispatchAssistantMicAction,
  dispatchAssistantOpenDrawer,
  dispatchAssistantSpeakStatus,
  getAssistantLiveSnapshot,
  subscribeAssistantLiveSnapshot,
  type AssistantLiveSnapshot,
} from '../../services/assistantLiveBridge';
import { AssistantAvatarVideoStage, useAgentSpeakingActive } from './AssistantAvatarVideoStage';
import { triggerSpeechOverlayPreviewToggle } from './FloatingLiveSpeechOverlay';

interface MainControlAssistantStageProps {
  activeSection: NavSectionId;
  activeTaskTitle?: string;
  onSelectSection: (section: NavSectionId) => void;
  onOpenPhoneSurfacePiP?: () => Promise<boolean>;
}

interface VideoPageIconItem {
  id: NavSectionId;
  label: string;
  icon: typeof Layers;
  activeGlow: string;
}

interface FloatingStageBox {
  floating: boolean;
  x: number;
  y: number;
  size: number;
}

const STAGE_BOX_STORAGE_KEY = 'madar_stage_box_v1';
const MIN_STAGE_SIZE = 148;
const MAX_STAGE_SIZE = 420;
const DEFAULT_STAGE_SIZE = 320;

function getStageHeightForWidth(widthPx: number): number {
  return Math.round((widthPx * 5) / 4);
}

function clampStageBox(raw: FloatingStageBox): FloatingStageBox {
  if (typeof window === 'undefined') return raw;
  const maxWidthByHeight = Math.floor(((window.innerHeight - 84) * 4) / 5);
  const maxAllowedSize = Math.max(
    MIN_STAGE_SIZE,
    Math.min(MAX_STAGE_SIZE, window.innerWidth - 20, maxWidthByHeight)
  );
  const size = Math.min(Math.max(Math.round(raw.size), MIN_STAGE_SIZE), maxAllowedSize);
  const height = getStageHeightForWidth(size);
  const maxX = Math.max(8, window.innerWidth - size - 8);
  const maxY = Math.max(56, window.innerHeight - height - 16);
  return {
    floating: Boolean(raw.floating),
    x: Math.min(Math.max(Math.round(raw.x), 8), maxX),
    y: Math.min(Math.max(Math.round(raw.y), 56), maxY),
    size,
  };
}

function loadInitialStageBox(): FloatingStageBox {
  const defaultSize =
    typeof window !== 'undefined'
      ? Math.min(DEFAULT_STAGE_SIZE, Math.max(240, window.innerWidth - 32))
      : DEFAULT_STAGE_SIZE;
  const fallback: FloatingStageBox = {
    floating: false,
    x: typeof window !== 'undefined' ? Math.max(12, Math.round((window.innerWidth - defaultSize) / 2)) : 16,
    y: 72,
    size: defaultSize,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STAGE_BOX_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<FloatingStageBox>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.size === 'number'
    ) {
      return clampStageBox({
        floating: Boolean(parsed.floating),
        x: parsed.x,
        y: parsed.y,
        size: parsed.size,
      });
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

const VIDEO_PAGE_ITEMS: VideoPageIconItem[] = [
  {
    id: 'workspace',
    label: 'غرفة التحكم',
    icon: Layers,
    activeGlow: 'from-blue-500 to-indigo-600 shadow-[0_0_16px_rgba(59,130,246,0.7)]',
  },
  {
    id: 'dev_os',
    label: 'نظام المطور OS',
    icon: Cpu,
    activeGlow: 'from-slate-600 to-slate-900 shadow-[0_0_16px_rgba(148,163,184,0.65)]',
  },
  {
    id: 'telegram_studio',
    label: 'بوتات تيليجرام',
    icon: Send,
    activeGlow: 'from-sky-400 to-blue-600 shadow-[0_0_16px_rgba(56,189,248,0.7)]',
  },
  {
    id: 'chat',
    label: 'المحادثة الشاملة',
    icon: MessageSquareText,
    activeGlow: 'from-emerald-500 to-teal-600 shadow-[0_0_16px_rgba(16,185,129,0.7)]',
  },
  {
    id: 'executed_commands',
    label: 'الأوامر المنفّذة',
    icon: ListChecks,
    activeGlow: 'from-amber-400 to-yellow-500 shadow-[0_0_16px_rgba(250,204,21,0.75)]',
  },
  {
    id: 'phone_guard',
    label: 'حارس الهاتف',
    icon: Smartphone,
    activeGlow: 'from-indigo-500 to-violet-600 shadow-[0_0_16px_rgba(99,102,241,0.7)]',
  },
  {
    id: 'browser',
    label: 'المتصفح المباشر',
    icon: Globe,
    activeGlow: 'from-teal-400 to-emerald-600 shadow-[0_0_16px_rgba(20,184,166,0.7)]',
  },
  {
    id: 'stages',
    label: 'مراحل النماذج',
    icon: GitBranch,
    activeGlow: 'from-amber-400 to-orange-500 shadow-[0_0_16px_rgba(251,191,36,0.7)]',
  },
  {
    id: 'rules',
    label: 'قواعد الوكيل',
    icon: ShieldCheck,
    activeGlow: 'from-rose-500 to-red-600 shadow-[0_0_16px_rgba(244,63,94,0.7)]',
  },
  {
    id: 'agents',
    label: 'الوكلاء',
    icon: Bot,
    activeGlow: 'from-cyan-400 to-sky-600 shadow-[0_0_16px_rgba(34,211,238,0.7)]',
  },
  {
    id: 'live_ops',
    label: 'العمليات الذكية',
    icon: Activity,
    activeGlow: 'from-pink-500 to-rose-600 shadow-[0_0_16px_rgba(236,72,153,0.7)]',
  },
  {
    id: 'network',
    label: 'أمان الشبكة',
    icon: Wifi,
    activeGlow: 'from-emerald-400 to-green-600 shadow-[0_0_16px_rgba(52,211,153,0.7)]',
  },
  {
    id: 'files',
    label: 'الملفات',
    icon: FolderTree,
    activeGlow: 'from-amber-400 to-yellow-600 shadow-[0_0_16px_rgba(245,158,11,0.7)]',
  },
  {
    id: 'code',
    label: 'الأكواد',
    icon: Code2,
    activeGlow: 'from-indigo-400 to-blue-700 shadow-[0_0_16px_rgba(129,140,248,0.7)]',
  },
  {
    id: 'logs',
    label: 'السجل',
    icon: Activity,
    activeGlow: 'from-teal-500 to-cyan-700 shadow-[0_0_16px_rgba(45,212,191,0.7)]',
  },
  {
    id: 'projects',
    label: 'المشاريع',
    icon: FolderGit2,
    activeGlow: 'from-blue-500 to-sky-600 shadow-[0_0_16px_rgba(59,130,246,0.7)]',
  },
  {
    id: 'memory',
    label: 'الذاكرة الدائمة',
    icon: Database,
    activeGlow: 'from-emerald-500 to-green-700 shadow-[0_0_16px_rgba(16,185,129,0.7)]',
  },
  {
    id: 'schedule',
    label: 'الجدولة',
    icon: CalendarClock,
    activeGlow: 'from-amber-400 to-amber-600 shadow-[0_0_16px_rgba(245,158,11,0.7)]',
  },
  {
    id: 'artifacts',
    label: 'المخرجات',
    icon: PackageCheck,
    activeGlow: 'from-green-500 to-emerald-600 shadow-[0_0_16px_rgba(34,197,94,0.7)]',
  },
  {
    id: 'api_keys',
    label: 'مفاتيح الذكاء',
    icon: KeyRound,
    activeGlow: 'from-violet-500 to-purple-700 shadow-[0_0_16px_rgba(139,92,246,0.7)]',
  },
  {
    id: 'github_openclaw',
    label: 'GitHub & OpenClaw',
    icon: FolderGit2,
    activeGlow: 'from-slate-600 to-zinc-900 shadow-[0_0_16px_rgba(161,161,170,0.65)]',
  },
  {
    id: 'cloud_infra',
    label: 'السحابة و OpenClaw',
    icon: Cloud,
    activeGlow: 'from-sky-400 to-blue-600 shadow-[0_0_16px_rgba(56,189,248,0.7)]',
  },
  {
    id: 'settings',
    label: 'الإعدادات',
    icon: Settings2,
    activeGlow: 'from-rose-500 to-red-700 shadow-[0_0_16px_rgba(244,63,94,0.7)]',
  },
];

export function MainControlAssistantStage({
  activeSection,
  activeTaskTitle: _activeTaskTitle,
  onSelectSection,
  onOpenPhoneSurfacePiP,
}: MainControlAssistantStageProps) {
  const [liveState, setLiveState] = useState<AssistantLiveSnapshot>(() =>
    getAssistantLiveSnapshot()
  );
  const speakingNow = useAgentSpeakingActive(liveState.speaking);
  const [showAllPagesGrid, setShowAllPagesGrid] = useState(false);
  const [showQuickInput, setShowQuickInput] = useState(false);
  const [quickPrompt, setQuickPrompt] = useState('');
  const [stageBox, setStageBox] = useState<FloatingStageBox>(() => loadInitialStageBox());

  const boxRef = useRef<HTMLDivElement | null>(null);
  const stageBoxRef = useRef(stageBox);
  stageBoxRef.current = stageBox;

  const dragSessionRef = useRef<{
    mode: 'idle' | 'move' | 'resize';
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originSize: number;
  }>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    originSize: DEFAULT_STAGE_SIZE,
  });

  useEffect(() => {
    return subscribeAssistantLiveSnapshot(setLiveState);
  }, []);

  // Automatically promote the single video assistant card to floating over messages/pages when requested
  useEffect(() => {
    const onEnsureFloating = (ev: Event) => {
      const forceFloat = (ev as CustomEvent<{ forceFloat?: boolean }>).detail?.forceFloat !== false;
      if (!forceFloat) return;
      setStageBox((prev) => {
        if (prev.floating) return prev;
        const compactForChatSize = Math.min(prev.size, 188);
        const targetX =
          typeof window !== 'undefined'
            ? Math.max(12, window.innerWidth - compactForChatSize - 16)
            : prev.x;
        return clampStageBox({
          floating: true,
          x: targetX,
          y: 66,
          size: compactForChatSize,
        });
      });
    };
    window.addEventListener('madar-stage-ensure-floating', onEnsureFloating);
    return () => window.removeEventListener('madar-stage-ensure-floating', onEnsureFloating);
  }, []);

  // Persist geometry & keep clamped across window resize / orientation change
  useEffect(() => {
    try {
      window.localStorage.setItem(STAGE_BOX_STORAGE_KEY, JSON.stringify(stageBox));
    } catch {
      // ignore storage errors
    }
  }, [stageBox]);

  useEffect(() => {
    const onResize = () => setStageBox((prev) => clampStageBox(prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isMiniMode = stageBox.size <= 225;

  const handleStagePointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, input, form, [data-resize-grip="true"]')) return;

    const rect = boxRef.current?.getBoundingClientRect();
    const current = stageBoxRef.current;
    const originX = current.floating ? current.x : rect ? Math.round(rect.left) : current.x;
    const originY = current.floating ? current.y : rect ? Math.round(rect.top) : current.y;

    dragSessionRef.current = {
      mode: 'move',
      startX: e.clientX,
      startY: e.clientY,
      originX,
      originY,
      originSize: current.size,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failure on older browsers
    }
  }, []);

  const handleStagePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (sess.mode !== 'move') return;
    const dx = e.clientX - sess.startX;
    const dy = e.clientY - sess.startY;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4 && !stageBoxRef.current.floating) return;

    setStageBox((prev) =>
      clampStageBox({
        ...prev,
        floating: true,
        x: sess.originX + dx,
        y: sess.originY + dy,
      })
    );
  }, []);

  const handleStagePointerEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragSessionRef.current.mode === 'move') {
      dragSessionRef.current.mode = 'idle';
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  }, []);

  const handleResizePointerDown = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const rect = boxRef.current?.getBoundingClientRect();
    const current = stageBoxRef.current;
    dragSessionRef.current = {
      mode: 'resize',
      startX: e.clientX,
      startY: e.clientY,
      originX: current.floating ? current.x : rect ? Math.round(rect.left) : current.x,
      originY: current.floating ? current.y : rect ? Math.round(rect.top) : current.y,
      originSize: current.size,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }, []);

  const handleResizePointerMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const sess = dragSessionRef.current;
    if (sess.mode !== 'resize') return;
    e.stopPropagation();
    // Bottom-left handle in RTL: dragging outward (left = negative dx, down = positive dy) enlarges square
    const dx = sess.startX - e.clientX;
    const dy = e.clientY - sess.startY;
    const dominantDelta = Math.abs(dy) > Math.abs(dx) ? dy : dx;
    const nextSize = sess.originSize + dominantDelta;
    setStageBox((prev) =>
      clampStageBox({
        ...prev,
        size: nextSize,
      })
    );
  }, []);

  const handleResizePointerEnd = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragSessionRef.current.mode === 'resize') {
      dragSessionRef.current.mode = 'idle';
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  }, []);

  const toggleFloatingMode = () => {
    setStageBox((prev) => {
      if (prev.floating) {
        return clampStageBox({ ...prev, floating: false });
      }
      const rect = boxRef.current?.getBoundingClientRect();
      return clampStageBox({
        ...prev,
        floating: true,
        x: rect ? Math.round(rect.left) : prev.x,
        y: rect ? Math.round(rect.top) : prev.y,
      });
    });
  };

  const toggleExpandCompactSize = () => {
    setStageBox((prev) =>
      clampStageBox({
        ...prev,
        size: prev.size <= 225 ? DEFAULT_STAGE_SIZE : 172,
      })
    );
  };

  const stageCard = (
    <div
      ref={boxRef}
      style={{
        width: `${stageBox.size}px`,
        height: `${getStageHeightForWidth(stageBox.size)}px`,
        transform: stageBox.floating ? 'translate3d(0,0,0)' : undefined,
        ...(stageBox.floating
          ? {
              position: 'fixed' as const,
              left: `${stageBox.x}px`,
              top: `${stageBox.y}px`,
              zIndex: 65,
            }
          : {}),
      }}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerEnd}
      onPointerCancel={handleStagePointerEnd}
      className="relative aspect-[4/5] rounded-2xl sm:rounded-3xl overflow-hidden bg-slate-950 madar-3d-neon-frame cursor-grab active:cursor-grabbing touch-none select-none transition-[border-color] duration-200"
    >
      {/* Dynamic Animated 3D Neon Edge Glow Highlight */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-10 rounded-2xl sm:rounded-3xl ring-1 ring-inset ${
          speakingNow
            ? 'ring-yellow-200 shadow-[inset_0_0_24px_rgba(253,224,71,0.55)]'
            : liveState.listening
              ? 'ring-yellow-300/80 shadow-[inset_0_0_16px_rgba(250,204,21,0.32)]'
              : 'ring-yellow-400/50'
        }`}
      />

      <AssistantAvatarVideoStage
        isSpeaking={speakingNow}
        active
        fillContainer
        sticky={false}
        compactFallback
        className="h-full w-full"
        overlay={
          <>
            {/* Top Contrast Scrim: Minimal Glowing Indicator Dot + Compact Action Icons (Zero Text Clutter) */}
            <div
              className={`bg-gradient-to-b from-slate-950/75 via-slate-950/25 to-transparent flex items-start justify-between gap-1.5 ${
                isMiniMode ? 'px-1.5 pt-1.5 pb-2' : 'px-2.5 pt-2.5 pb-4'
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-1 inline-block h-2.5 w-2.5 rounded-full shrink-0 ring-2 ring-slate-950/80 ${
                  speakingNow
                    ? 'bg-yellow-300 animate-ping shadow-[0_0_10px_#fde047]'
                    : liveState.micMuted
                      ? 'bg-rose-500 shadow-[0_0_8px_#f43f5e]'
                      : liveState.listening
                        ? 'bg-emerald-400 animate-pulse shadow-[0_0_10px_#34d399]'
                        : 'bg-yellow-400'
                }`}
              />

              {/* Top Compact Floating Assistant Actions */}
              <div className="pointer-events-auto flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-plain-btn="true"
                  data-mic-toggle-btn="true"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() =>
                    dispatchAssistantMicAction(
                      liveState.micMuted ||
                        liveState.micBlockedPendingGesture ||
                        !liveState.listening
                        ? 'start'
                        : 'stop'
                    )
                  }
                  title={
                    liveState.micMuted
                      ? 'تشغيل المايك'
                      : liveState.micBlockedPendingGesture || !liveState.listening
                        ? 'اضغط لتفعيل إذن المايك والاستماع المستمر الآن'
                        : 'المايك مفتوح — اضغط للكتم'
                  }
                  aria-label={
                    liveState.micMuted
                      ? 'تشغيل المايك'
                      : liveState.micBlockedPendingGesture || !liveState.listening
                        ? 'تفعيل إذن المايك الآن'
                        : 'كتم المايك'
                  }
                  className={`flex items-center justify-center rounded-xl border backdrop-blur-md transition-all active:scale-95 ${
                    isMiniMode ? 'h-6 w-6' : 'h-7 w-7'
                  } ${
                    liveState.micMuted
                      ? 'border-rose-400/80 bg-rose-600/90 text-white shadow-[0_0_10px_rgba(244,63,94,0.65)]'
                      : liveState.listening && !liveState.micBlockedPendingGesture
                        ? 'border-emerald-300/80 bg-emerald-500/85 text-white shadow-[0_0_12px_rgba(16,185,129,0.7)]'
                        : 'border-amber-300/85 bg-amber-500/85 text-slate-950 animate-pulse shadow-[0_0_12px_rgba(251,191,36,0.7)]'
                  }`}
                >
                  {liveState.micMuted ? (
                    <MicOff className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  data-plain-btn="true"
                  onClick={toggleFloatingMode}
                  title={stageBox.floating ? 'إرجاع للأعلى (تثبيت)' : 'فك التثبيت لوضع عائم فوق جميع الصفحات'}
                  aria-label={stageBox.floating ? 'تثبيت الفيديو بالأعلى' : 'تعويم الفيديو فوق الصفحات'}
                  className={`flex ${isMiniMode ? 'h-6 w-6' : 'h-7 w-7'} items-center justify-center rounded-xl border backdrop-blur-md transition-all active:scale-95 ${
                    stageBox.floating
                      ? 'border-yellow-300 bg-yellow-400/90 text-slate-950 shadow-[0_0_12px_rgba(250,204,21,0.75)]'
                      : 'border-white/25 bg-slate-950/65 text-yellow-200 hover:bg-white/20'
                  }`}
                >
                  {stageBox.floating ? <Pin className="h-3.5 w-3.5" /> : <Move className="h-3.5 w-3.5" />}
                </button>

                <button
                  type="button"
                  data-plain-btn="true"
                  onClick={toggleExpandCompactSize}
                  title={isMiniMode ? 'تكبير نافذة المساعد' : 'تصغير سريع للزاوية'}
                  aria-label={isMiniMode ? 'تكبير نافذة المساعد' : 'تصغير نافذة المساعد'}
                  className={`flex ${isMiniMode ? 'h-6 w-6' : 'h-7 w-7'} items-center justify-center rounded-xl border border-white/25 bg-slate-950/65 text-slate-100 backdrop-blur-md hover:bg-white/20 transition-all active:scale-95`}
                >
                  <Maximize2 className="h-3 w-3" />
                </button>

                {!isMiniMode && (
                  <>
                    <button
                      type="button"
                      data-plain-btn="true"
                      onClick={() => triggerSpeechOverlayPreviewToggle()}
                      title="إظهار وتعديل حجم الخط الحر للكلام على الشاشة"
                      aria-label="إظهار وتعديل خط الكلام الحر"
                      className="flex h-7 w-7 items-center justify-center rounded-xl border border-yellow-300/60 bg-slate-950/70 text-yellow-300 backdrop-blur-md hover:bg-white/20 transition-all active:scale-95"
                    >
                      <Type className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      data-plain-btn="true"
                      onClick={() => dispatchAssistantSpeakStatus()}
                      title="استمع لتقرير المساعد الحالي"
                      aria-label="استمع لتقرير المساعد الحالي"
                      className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/60 text-slate-200 backdrop-blur-md hover:bg-white/20 hover:text-white transition-all active:scale-95"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      data-plain-btn="true"
                      onClick={() => setShowQuickInput((v) => !v)}
                      title="إرسال أمر سريع للمساعد"
                      aria-label="إرسال أمر سريع للمساعد"
                      className={`flex h-7 w-7 items-center justify-center rounded-xl border backdrop-blur-md transition-all active:scale-95 ${
                        showQuickInput
                          ? 'border-yellow-300/80 bg-yellow-500/85 text-slate-950'
                          : 'border-white/20 bg-slate-950/60 text-slate-200 hover:bg-white/20 hover:text-white'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </button>

                    {onOpenPhoneSurfacePiP && (
                      <button
                        type="button"
                        data-plain-btn="true"
                        onClick={() => void onOpenPhoneSurfacePiP()}
                        title="نافذة عائمة فوق تطبيقات الهاتف"
                        aria-label="نافذة عائمة فوق تطبيقات الهاتف"
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/60 text-slate-200 backdrop-blur-md hover:bg-white/20 hover:text-white transition-all active:scale-95"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      data-plain-btn="true"
                      onClick={() => dispatchAssistantOpenDrawer('voice')}
                      title="فتح نافذة المحادثة الكاملة"
                      aria-label="فتح نافذة المحادثة الكاملة"
                      className="flex h-7 w-7 items-center justify-center rounded-xl border border-yellow-300/70 bg-gradient-to-br from-yellow-400 to-amber-500 text-slate-950 backdrop-blur-md hover:brightness-110 transition-all active:scale-95 shadow-[0_0_12px_rgba(250,204,21,0.65)]"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Expandable All-Pages Icon Matrix Overlay (Inside Video Stage) */}
            {showAllPagesGrid && !isMiniMode && (
              <div className="pointer-events-auto mx-2.5 my-auto rounded-2xl border border-yellow-300/45 bg-slate-950/86 backdrop-blur-xl p-2 shadow-2xl">
                <div className="flex items-center justify-between px-1 pb-1.5 mb-1.5 border-b border-white/10">
                  <span className="text-[10.5px] font-bold text-yellow-200">
                    التنقل السريع بين جميع الصفحات ({VIDEO_PAGE_ITEMS.length})
                  </span>
                  <button
                    type="button"
                    data-plain-btn="true"
                    onClick={() => setShowAllPagesGrid(false)}
                    aria-label="إغلاق شبكة الصفحات"
                    className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-6 gap-1.5 max-h-[165px] overflow-y-auto no-scrollbar p-0.5">
                  {VIDEO_PAGE_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-plain-btn="true"
                        onClick={() => {
                          onSelectSection(item.id);
                          setShowAllPagesGrid(false);
                        }}
                        title={item.label}
                        aria-label={item.label}
                        className={`group flex flex-col items-center justify-center gap-0.5 rounded-xl border py-1.5 px-1 transition-all ${
                          isActive
                            ? `border-yellow-200 bg-gradient-to-br ${item.activeGlow} text-white scale-[1.03]`
                            : 'border-white/15 bg-white/10 text-slate-200 hover:bg-white/20 hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="text-[8.5px] font-semibold leading-tight truncate max-w-full">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Bottom Contrast Scrim: Quick Input + Page Icons (Speech Renders Exclusively On Screen Layer) */}
            <div
              className={`bg-gradient-to-t from-slate-950/88 via-slate-950/35 to-transparent space-y-1.5 ${
                isMiniMode ? 'px-1.5 pt-2 pb-1.5' : 'px-2.5 pt-4 pb-2.5'
              }`}
            >

              {/* Optional Inline Command Input Over Video */}
              {showQuickInput && !isMiniMode && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = quickPrompt.trim();
                    if (!clean) return;
                    setQuickPrompt('');
                    dispatchAssistantCommand(clean);
                  }}
                  className="pointer-events-auto flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={quickPrompt}
                    onChange={(e) => setQuickPrompt(e.target.value)}
                    placeholder="وجّه أمرك للمساعد فوراً..."
                    className="h-7 min-w-0 flex-1 rounded-xl border border-yellow-300/40 bg-slate-950/85 px-2.5 text-[11px] text-white placeholder:text-slate-400 backdrop-blur-md focus:border-yellow-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-plain-btn="true"
                    disabled={!quickPrompt.trim()}
                    aria-label="إرسال للمساعد"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-yellow-300/70 bg-gradient-to-br from-yellow-400 to-amber-500 text-slate-950 disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}

              {/* Compact Floating Page Navigation Icons Hovering Over Video */}
              {!isMiniMode && (
                <div className="pointer-events-auto flex items-center gap-1.5 pl-4">
                  <button
                    type="button"
                    data-plain-btn="true"
                    onClick={() => setShowAllPagesGrid((v) => !v)}
                    title="كل الصفحات"
                    aria-label="عرض جميع صفحات التطبيق"
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border backdrop-blur-md transition-all active:scale-95 ${
                      showAllPagesGrid
                        ? 'border-yellow-300 bg-yellow-400/90 text-slate-950'
                        : 'border-white/20 bg-slate-900/70 text-yellow-200 hover:bg-white/20 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>

                  <div
                    role="navigation"
                    aria-label="أيقونات صفحات التطبيق فوق الفيديو"
                    className="flex flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 px-0.5"
                  >
                    {VIDEO_PAGE_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-plain-btn="true"
                          onClick={() => onSelectSection(item.id)}
                          title={item.label}
                          aria-label={item.label}
                          aria-current={isActive ? 'page' : undefined}
                          className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border backdrop-blur-md transition-all active:scale-95 ${
                            isActive
                              ? `border-yellow-200 bg-gradient-to-br ${item.activeGlow} text-white scale-105`
                              : 'border-white/15 bg-slate-900/65 text-slate-200 hover:bg-white/20 hover:text-white'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute -bottom-0.5 h-1 w-2.5 rounded-full bg-yellow-300 shadow-[0_0_6px_#fde047]"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </>
        }
      />

      {/* Dedicated Corner Resize Handle (Bottom-Left in RTL -> Touch + Mouse Friendly) */}
      <button
        type="button"
        data-plain-btn="true"
        data-resize-grip="true"
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerEnd}
        onPointerCancel={handleResizePointerEnd}
        title="اسحب لتكبير أو تصغير مربع المساعد"
        aria-label="اسحب زاوية المربع لتغيير الحجم"
        className="pointer-events-auto absolute bottom-1 left-1 z-30 flex h-6 w-6 cursor-nesw-resize items-center justify-center rounded-lg border border-yellow-300/80 bg-slate-950/85 text-yellow-300 shadow-[0_0_10px_rgba(250,204,21,0.55)] hover:bg-yellow-400 hover:text-slate-950 touch-none"
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 4L4 12M7 12H4V9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );

  if (stageBox.floating) {
    return (
      <section
        data-main-assistant-stage="true"
        aria-label="المساعد الشخصي العائم فوق الصفحات"
        className="w-full"
      >
        {stageCard}
      </section>
    );
  }

  return (
    <section
      data-main-assistant-stage="true"
      aria-label="المساعد الشخصي المباشر في نافذة التحكم الرئيسية"
      className="sticky top-[50px] lg:top-[58px] z-0 w-full flex justify-center pt-0.5 pb-1"
    >
      {stageCard}
    </section>
  );
}
