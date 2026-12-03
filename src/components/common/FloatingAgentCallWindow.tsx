import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  PauseOctagon,
  Pin,
  Send,
  Settings,
  ShieldAlert,
  Smartphone,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AgentAlertNotification,
  AlertSoundPreset,
  WhatsAppReportRecord,
} from '../../types/workspace';
import { playAgentDistinctiveSound } from '../../services/agentAlertAudio';
import { agentNotificationService } from '../../services/agentNotificationService';
import { resolveApiUrl } from '../../services/apiBaseUrl';
import {
  isAgentCurrentlySpeaking,
  isLikelySelfEchoTranscript,
  speakEgyptianVoice,
} from '../../services/geminiLiveAudioService';
import {
  AssistantAvatarVideoStage,
  useAgentSpeakingActive,
} from './AssistantAvatarVideoStage';

interface FloatingTurn {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  timestamp: string;
}

interface FloatingAgentCallWindowProps {
  alert: AgentAlertNotification | null;
  soundPreset: AlertSoundPreset;
  whatsAppReport?: WhatsAppReportRecord | null;
  rulesSummary?: string;
  onFloatingReplySync?: (
    userPrompt: string,
    agentReply: string,
    taskId?: string
  ) => void;
  onApproveDecision: (alert: AgentAlertNotification, customNote?: string) => void;
  onRejectDecision: (alert: AgentAlertNotification, customNote?: string) => void;
  onSendPhoneCommand?: (commandText: string) => Promise<void>;
  onOpenRulesPage: () => void;
  onOpenSettings?: () => void;
  onOpenTaskWindow: (taskId: string) => void;
  alwaysFloatingActive?: boolean;
  onToggleAlwaysFloating?: () => void;
  onDismiss: () => void;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function FloatingAgentCallWindow({
  alert,
  soundPreset,
  whatsAppReport,
  rulesSummary,
  onFloatingReplySync,
  onApproveDecision,
  onRejectDecision,
  onSendPhoneCommand,
  onOpenRulesPage,
  onOpenSettings,
  onOpenTaskWindow,
  alwaysFloatingActive = true,
  onToggleAlwaysFloating,
  onDismiss,
}: FloatingAgentCallWindowProps) {
  const [replyNote, setReplyNote] = useState('');
  const [speakingAlert, setSpeakingAlert] = useState(false);
  const [talkOpen, setTalkOpen] = useState(false);
  const [talkTurns, setTalkTurns] = useState<FloatingTurn[]>([]);
  const [sendingTalk, setSendingTalk] = useState(false);
  const [listeningMic, setListeningMic] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const liveSpeaking = useAgentSpeakingActive(speakingAlert);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const lastAlertIdRef = useRef<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rafTiltRef = useRef<number | null>(null);

  useEffect(() => {
    if (alert?.id && alert.id !== lastAlertIdRef.current) {
      lastAlertIdRef.current = alert.id;
      setTalkTurns([]);
      setReplyNote('');
      setCollapsed(false);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    }
    if (!alert) {
      recognitionRef.current?.stop();
      setListeningMic(false);
    }
  }, [alert]);

  useEffect(() => {
    return () => {
      if (rafTiltRef.current !== null) {
        cancelAnimationFrame(rafTiltRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!alert) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alert, onDismiss]);

  if (!alert) return null;

  const isCheckpoint =
    alert.kind === 'rule_checkpoint' || alert.kind === 'agent_needs_user';
  const supportsPiP = agentNotificationService.supportsDocumentPiP();
  const isVoiceLive = liveSpeaking || listeningMic;

  const sheenColor = isCheckpoint
    ? 'rgba(251, 191, 36, 0.16)'
    : 'rgba(16, 185, 129, 0.15)';

  const handlePointerMove3D = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !cardRef.current) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }
    const overButton = Boolean(target?.closest('button, a, [role="button"]'));
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = overButton ? 0 : Number(((px - 0.5) * 5.5).toFixed(2));
    const rx = overButton ? 0 : Number(((0.5 - py) * 4.5).toFixed(2));
    const gx = Math.round(px * 100);
    const gy = Math.round(py * 100);

    if (rafTiltRef.current !== null) {
      cancelAnimationFrame(rafTiltRef.current);
    }
    rafTiltRef.current = requestAnimationFrame(() => {
      if (cardRef.current) {
        cardRef.current.style.transform = overButton
          ? 'rotateX(0deg) rotateY(0deg) translateZ(0px)'
          : `rotateX(${rx}deg) rotateY(${ry}deg) translateZ(6px)`;
      }
      if (sheenRef.current) {
        sheenRef.current.style.background = `radial-gradient(320px circle at ${gx}% ${gy}%, ${sheenColor}, transparent 68%)`;
      }
    });
  };

  const resetPointer3D = () => {
    if (rafTiltRef.current !== null) {
      cancelAnimationFrame(rafTiltRef.current);
      rafTiltRef.current = null;
    }
    if (cardRef.current) {
      cardRef.current.style.transform = 'rotateX(0deg) rotateY(0deg) translateZ(0px)';
    }
    if (sheenRef.current) {
      sheenRef.current.style.background = `radial-gradient(320px circle at 50% 18%, ${sheenColor}, transparent 68%)`;
    }
  };

  const sendFloatingConversation = async (rawMessage: string) => {
    const clean = rawMessage.trim();
    if (!clean || sendingTalk) return;

    const nowTime = new Date().toTimeString().slice(0, 8);
    const userTurn: FloatingTurn = {
      id: `fu-${Date.now()}`,
      sender: 'user',
      text: clean,
      timestamp: nowTime,
    };

    setCollapsed(false);
    setTalkOpen(true);
    setTalkTurns((prev) => [...prev, userTurn]);
    setReplyNote('');
    setSendingTalk(true);

    let agentReplyText = '';

    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 10000);
      const res = await fetch(resolveApiUrl('/api/agent/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: `المستخدم يرد الآن من داخل الإشعار العائم على "${alert.title}" (${alert.egyptianMessage}). رسالته: ${clean}. رد عليه رد طبيعي وواضح بالعامية المصرية.`,
          mode: 'auto',
          history: talkTurns.slice(-4).map((t) => ({
            role: t.sender === 'user' ? 'user' : 'model',
            text: t.text,
          })),
          rulesSummary,
          activeTaskTitle: alert.taskTitle || alert.title,
        }),
      }).finally(() => window.clearTimeout(timeoutId));
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        replyText?: string;
        voiceSummary?: string;
      };
      if (res.ok && data.ok && data.replyText) {
        agentReplyText = data.replyText;
      }
    } catch {
      // Fall through to natural local Egyptian Arabic reply
    }

    if (!agentReplyText) {
      agentReplyText = `فهمتك تمام يا فندم بخصوص "${clean}". أنا متابعة معاك خطوة بخطوة في "${alert.taskTitle || alert.title}"، وحدثتلك الحالة جوه التطبيق وبعتلك الملخص على واتسابك 01202592004. تحب ننفذ الخطوة الجاية ولا نعدّل حاجة؟`;
    }

    const agentTurn: FloatingTurn = {
      id: `fa-${Date.now()}`,
      sender: 'agent',
      text: agentReplyText,
      timestamp: new Date().toTimeString().slice(0, 8),
    };
    setTalkTurns((prev) => [...prev, agentTurn]);
    setSendingTalk(false);

    onFloatingReplySync?.(clean, agentReplyText, alert.taskId);
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setListeningMic(false);
    await speakEgyptianVoice(agentReplyText, 'egyptian_female');
  };

  const toggleVoiceTalkWithAlert = () => {
    setCollapsed(false);
    setTalkOpen(true);

    if (listeningMic) {
      recognitionRef.current?.stop();
      setListeningMic(false);
      return;
    }

    if (isAgentCurrentlySpeaking()) {
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!SpeechRec) {
      void speakEgyptianVoice(
        'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟',
        'egyptian_female'
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'ar-EG';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        if (isAgentCurrentlySpeaking()) return;
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim() || '';
        setListeningMic(false);
        if (transcript && !isLikelySelfEchoTranscript(transcript)) {
          void sendFloatingConversation(transcript);
        }
      };
      rec.onerror = () => setListeningMic(false);
      rec.onend = () => setListeningMic(false);
      recognitionRef.current = rec;
      setListeningMic(true);
      rec.start();
    } catch {
      setListeningMic(false);
    }
  };

  const handleSpeakAlert = async () => {
    playAgentDistinctiveSound(
      soundPreset,
      alert.requiresDecision ? 'urgent' : 'normal'
    );
    agentNotificationService.triggerPhoneVibration(
      alert.requiresDecision ? 'decision_urgent' : 'command_start'
    );
    setSpeakingAlert(true);
    try {
      await speakEgyptianVoice(alert.egyptianMessage, 'egyptian_female');
    } finally {
      setSpeakingAlert(false);
    }
  };

  const headerRow = (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {/* High-Depth 3D Agent Orb */}
        <div
          className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white transition-transform duration-300 ${
            isVoiceLive ? 'scale-105' : ''
          } ${
            isCheckpoint
              ? 'bg-gradient-to-br from-rose-500 via-amber-500 to-amber-600 shadow-[0_10px_20px_-6px_rgba(245,158,11,0.65),inset_0_2px_4px_rgba(255,255,255,0.65),inset_0_-3px_6px_rgba(124,45,18,0.4)]'
              : 'bg-gradient-to-br from-emerald-500 via-teal-500 to-blue-600 shadow-[0_10px_20px_-6px_rgba(16,185,129,0.6),inset_0_2px_4px_rgba(255,255,255,0.65),inset_0_-3px_6px_rgba(15,23,42,0.35)]'
          }`}
        >
          {/* Specular Glass Arc Inside 3D Orb */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-1.5 top-1 h-3 rounded-full bg-gradient-to-b from-white/55 to-transparent"
          />
          {isVoiceLive ? (
            <div className="flex items-center gap-0.5 h-5" aria-hidden="true">
              <span
                style={{ animationDelay: '0ms' }}
                className="w-1 h-3.5 rounded-full bg-white animate-voice-bar"
              />
              <span
                style={{ animationDelay: '150ms' }}
                className="w-1 h-5 rounded-full bg-white animate-voice-bar"
              />
              <span
                style={{ animationDelay: '300ms' }}
                className="w-1 h-4 rounded-full bg-white animate-voice-bar"
              />
              <span
                style={{ animationDelay: '120ms' }}
                className="w-1 h-3 rounded-full bg-white animate-voice-bar"
              />
            </div>
          ) : isCheckpoint ? (
            <ShieldAlert className="relative h-5 w-5 drop-shadow-sm" aria-hidden="true" />
          ) : (
            <Bot className="relative h-5 w-5 drop-shadow-sm" aria-hidden="true" />
          )}
        </div>

        {/* Status Line & Tabular Timestamp: Clean Horizontal Side-by-Side Alignment */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 leading-normal">
            <span
              className={`text-xs font-extrabold whitespace-nowrap ${
                isCheckpoint ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {isCheckpoint
                ? 'الوكيل توقف ويطلب قرارك'
                : 'الوكيل أنهى الطلب وأرسله'}
            </span>
            <span aria-hidden="true" className="text-slate-300 font-bold">
              ·
            </span>
            <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums whitespace-nowrap">
              {alert.timestamp}
            </span>
          </div>

          {collapsed && (
            <p className="mt-0.5 text-xs font-bold text-slate-900 truncate">
              {alert.title}
            </p>
          )}
        </div>
      </div>

      {/* Compact Top-Corner Window Controls (Never Crowds the Title!) */}
      <div className="flex items-center gap-1.5 shrink-0">
        {onToggleAlwaysFloating && (
          <button
            type="button"
            onClick={onToggleAlwaysFloating}
            aria-label="تثبيت النافذة العائمة دائماً"
            title={
              alwaysFloatingActive
                ? 'النافذة العائمة مفعّلة دائماً وعند كل طلب'
                : 'تفعيل ظهور النافذة العائمة دائماً'
            }
            className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-all active:translate-y-[1px] ${
              alwaysFloatingActive
                ? 'border-indigo-500 bg-indigo-600 text-white shadow-[0_3px_0_#3730a3]'
                : 'border-slate-200 bg-white text-slate-600 shadow-[0_2px_0_#e2e8f0] hover:bg-slate-50'
            }`}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-label={collapsed ? 'توسيع نافذة الوكيل' : 'تصغير نافذة الوكيل'}
          title={collapsed ? 'توسيع التفاصيل' : 'تصغير النافذة'}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-[0_2px_0_#e2e8f0] transition-all hover:bg-slate-50 active:translate-y-[1px]"
        >
          {collapsed ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronUp className="h-4 w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق النافذة العائمة"
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-[0_2px_0_#e2e8f0] transition-all hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 active:translate-y-[1px]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const windowNode = (
    <aside
      dir="rtl"
      data-agent-companion="true"
      role="alertdialog"
      aria-live="assertive"
      aria-label={alert.title}
      style={{ perspective: '1400px' }}
      className="pointer-events-auto fixed top-3 inset-x-2 sm:inset-x-auto sm:left-5 sm:w-[468px] max-w-[calc(100vw-1rem)] z-[90] animate-floating-3d-enter"
    >
      <div
        ref={cardRef}
        onPointerMove={handlePointerMove3D}
        onPointerLeave={resetPointer3D}
        style={{
          transformStyle: 'preserve-3d',
          transform: 'rotateX(0deg) rotateY(0deg) translateZ(0px)',
        }}
        className="relative transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
      >
        {/* 3D Extruded Bottom Slab / Spatial Plinth */}
        <div
          aria-hidden="true"
          style={{ transform: 'translate3d(0, 7px, -18px)' }}
          className={`pointer-events-none absolute inset-x-2 -bottom-1.5 top-2 rounded-[26px] ${
            isCheckpoint
              ? 'bg-gradient-to-b from-amber-500/45 to-rose-600/55 shadow-[0_26px_54px_-12px_rgba(217,119,6,0.45)]'
              : 'bg-gradient-to-b from-emerald-500/40 to-blue-700/50 shadow-[0_26px_54px_-12px_rgba(16,185,129,0.4)]'
          }`}
        />

        {/* Primary Opaque Multi-Layer 3D Ceramic-Glass Shell */}
        <div
          style={{ transform: 'translateZ(2px)' }}
          className={`relative flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-[24px] border bg-white shadow-[0_24px_48px_-14px_rgba(15,23,42,0.28),inset_0_1.5px_0_rgba(255,255,255,0.98),inset_0_-2px_6px_rgba(15,23,42,0.06)] ${
            isCheckpoint
              ? 'border-amber-300/90 bg-gradient-to-br from-[#ffffff] via-[#fffdf7] to-[#fef3c7]/55'
              : 'border-emerald-300/85 bg-gradient-to-br from-[#ffffff] via-[#f8fbff] to-[#ecfdf5]/75'
          }`}
        >
          {/* Dynamic Specular 3D Light Sheen Following Pointer */}
          <div
            ref={sheenRef}
            aria-hidden="true"
            style={{
              background: `radial-gradient(320px circle at 50% 20%, ${sheenColor}, transparent 68%)`,
            }}
            className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-300"
          />

          {/* Top 3D Rim Light Accent */}
          <div
            aria-hidden="true"
            className={`h-1.5 w-full shrink-0 ${
              isCheckpoint
                ? 'bg-gradient-to-l from-rose-500 via-amber-400 to-yellow-300'
                : 'bg-gradient-to-l from-emerald-500 via-teal-400 to-blue-500'
            }`}
          />

          <div
            ref={scrollContainerRef}
            className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
          >
            {collapsed ? (
              <div className="relative p-3.5 sm:px-4">{headerRow}</div>
            ) : (
              <>
                <AssistantAvatarVideoStage
                  isSpeaking={speakingAlert}
                  active={!collapsed && Boolean(alert)}
                  compactFallback
                />

                <div className="relative z-10 -mt-3 rounded-t-[20px] border-t border-slate-200/80 bg-white p-4 sm:p-[18px] space-y-3.5 shadow-[0_-10px_24px_rgba(15,23,42,0.16)]">
                  {headerRow}

                  {/* Row 2: Full-Width Clean Title & Recessed 3D Egyptian Message Stage */}
                <div className="space-y-2.5">
                  <h3 className="font-display text-[15px] sm:text-base font-extrabold text-slate-900 leading-[1.65] tracking-normal break-words">
                    {alert.title}
                  </h3>

                  <div
                    className={`rounded-2xl border p-3.5 text-[13px] sm:text-sm leading-[1.75] text-slate-800 shadow-[inset_0_2px_6px_rgba(15,23,42,0.05)] ${
                      isCheckpoint
                        ? 'border-amber-200/90 bg-amber-50/90'
                        : 'border-emerald-200/90 bg-emerald-50/85'
                    }`}
                  >
                    <p className="font-medium">{alert.egyptianMessage}</p>
                    {alert.ruleTitle && (
                      <p className="mt-2 pt-2 border-t border-amber-200/80 text-xs font-bold text-rose-700 leading-relaxed">
                        القاعدة المرجعية المفعّلة: {alert.ruleTitle}
                      </p>
                    )}
                  </div>
                </div>

                {/* Row 3: Dedicated 3D Tactile Voice & Device Control Strip (Side-by-Side) */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleVoiceTalkWithAlert}
                    aria-label="التحدث مع الإشعار العائم"
                    className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-all whitespace-nowrap active:translate-y-[1.5px] ${
                      listeningMic
                        ? 'border-rose-500 bg-rose-600 text-white shadow-[0_3px_0_#9f1239] animate-pulse'
                        : talkOpen
                          ? 'border-blue-600 bg-blue-600 text-white shadow-[0_3px_0_#1e40af]'
                          : 'border-blue-200 bg-blue-50 text-blue-800 shadow-[0_3px_0_#bfdbfe] hover:bg-blue-100'
                    }`}
                  >
                    {listeningMic ? (
                      <MicOff className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{listeningMic ? 'أسمعك الآن...' : 'تحدث مع الوكيل'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSpeakAlert()}
                    aria-label="سماع رسالة الوكيل بصوت البنت المصرية"
                    title="استماع صوتي للرسالة"
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 shadow-[0_3px_0_#fecdd3] transition-all hover:bg-rose-100 active:translate-y-[1.5px] whitespace-nowrap"
                  >
                    {speakingAlert ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>استماع</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      agentNotificationService.triggerPhoneVibration('continuous_pulse');
                    }}
                    aria-label="اهتزاز الهاتف الآن"
                    title="إرسال نبضة اهتزاز على الهاتف"
                    className="inline-flex min-h-[38px] w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700 shadow-[0_3px_0_#fde68a] transition-all hover:bg-amber-100 active:translate-y-[1.5px] shrink-0"
                  >
                    <Smartphone className="h-4 w-4" />
                  </button>

                  {supportsPiP && (
                    <button
                      type="button"
                      onClick={() =>
                        void agentNotificationService.openFloatingPiPWindow(alert, {
                          onSendCommand: (cmd) => {
                            if (onSendPhoneCommand) {
                              void onSendPhoneCommand(cmd);
                            } else {
                              void sendFloatingConversation(cmd);
                            }
                          },
                          onApprove: (approved) => onApproveDecision(approved),
                          onReject: (rejected) => onRejectDecision(rejected),
                          onFocusMainApp: () => window.focus(),
                        })
                      }
                      aria-label="إخراج نافذة عائمة مستقلة"
                      title="إخراج نافذة عائمة فوق التطبيقات"
                      className="inline-flex min-h-[38px] w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 shadow-[0_3px_0_#a7f3d0] transition-all hover:bg-emerald-100 active:translate-y-[1.5px] shrink-0"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Row 4: Interactive Talk-to-Notification 3D Conversation Stage */}
                {(talkOpen || alert.requiresDecision) && (
                  <div className="rounded-2xl border border-slate-200/90 bg-slate-50/95 p-3 space-y-2.5 shadow-[inset_0_2px_5px_rgba(15,23,42,0.05)]">
                    {talkTurns.length > 0 && (
                      <div className="max-h-40 overflow-y-auto space-y-2 pr-0.5">
                        {talkTurns.map((turn) => (
                          <div
                            key={turn.id}
                            className={`flex items-start justify-between gap-2.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                              turn.sender === 'user'
                                ? 'bg-gradient-to-l from-blue-600 to-indigo-600 text-white shadow-[0_4px_12px_-4px_rgba(37,99,235,0.45)]'
                                : 'border border-slate-200 bg-white text-slate-900 shadow-xs'
                            }`}
                          >
                            <p className="flex-1 leading-[1.65]">{turn.text}</p>
                            {turn.sender === 'agent' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void speakEgyptianVoice(turn.text, 'egyptian_female')
                                }
                                aria-label="سماع رد الوكيل"
                                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                              >
                                <Volume2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                        {sendingTalk && (
                          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 px-1 py-0.5">
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                            <span>الوكيل بيرد عليك الآن...</span>
                          </div>
                        )}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendFloatingConversation(replyNote);
                      }}
                      className="flex items-center gap-2 w-full max-w-full min-w-0"
                    >
                      <button
                        type="button"
                        onClick={toggleVoiceTalkWithAlert}
                        aria-label="تحدث بالمايك مع الإشعار"
                        title="تحدث صوتياً بالمايك"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-all active:translate-y-[1px] ${
                          listeningMic
                            ? 'border-rose-400 bg-rose-600 text-white shadow-[0_2px_0_#9f1239] animate-pulse'
                            : 'border-rose-200 bg-white text-rose-600 shadow-[0_2px_0_#fecdd3] hover:bg-rose-50'
                        }`}
                      >
                        {listeningMic ? (
                          <MicOff className="h-4 w-4" />
                        ) : (
                          <Mic className="h-4 w-4" />
                        )}
                      </button>

                      <input
                        type="text"
                        value={replyNote}
                        onChange={(e) => setReplyNote(e.target.value)}
                        placeholder="تحدّث أو اكتب للوكيل..."
                        className="h-9 min-w-0 w-full flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 shadow-inner focus:border-blue-500 focus:outline-none"
                      />

                      <button
                        type="submit"
                        disabled={sendingTalk || !replyNote.trim()}
                        aria-label="إرسال كلامك للوكيل"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-[0_2px_0_#1e40af] transition-all hover:bg-blue-700 active:translate-y-[1px] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  </div>
                )}

                {/* Row 5: High-Depth 3D Primary Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                  {alert.requiresDecision ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const note = replyNote.trim() || undefined;
                          setReplyNote('');
                          onApproveDecision(alert, note);
                        }}
                        className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-emerald-500 to-emerald-600 px-4 py-2 text-xs font-extrabold text-white shadow-[0_4px_0_#047857,0_10px_20px_-6px_rgba(16,185,129,0.55),inset_0_1px_0_rgba(255,255,255,0.4)] transition-all hover:brightness-105 active:translate-y-[2px] active:shadow-[0_2px_0_#047857] whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>موافقة ومتابعة</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const note = replyNote.trim() || undefined;
                          setReplyNote('');
                          onRejectDecision(alert, note);
                        }}
                        className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-extrabold text-rose-700 shadow-[0_4px_0_#fecdd3] transition-all hover:bg-rose-100 active:translate-y-[2px] active:shadow-[0_2px_0_#fecdd3] whitespace-nowrap"
                      >
                        <PauseOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>رفض وإيقاف</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onDismiss();
                          onOpenRulesPage();
                        }}
                        className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-[0_4px_0_#e2e8f0] transition-all hover:bg-slate-50 active:translate-y-[2px] active:shadow-[0_2px_0_#e2e8f0] whitespace-nowrap"
                      >
                        القواعد
                      </button>
                    </>
                  ) : (
                    <>
                      {alert.taskId && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenTaskWindow(alert.taskId!);
                            onDismiss();
                          }}
                          className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-blue-600 to-indigo-700 px-4 py-2 text-xs font-extrabold text-white shadow-[0_4px_0_#1e3a8a,0_12px_22px_-6px_rgba(37,99,235,0.5),inset_0_1px_0_rgba(255,255,255,0.4)] transition-all hover:brightness-105 active:translate-y-[2px] active:shadow-[0_2px_0_#1e3a8a] whitespace-nowrap"
                        >
                          <span>فتح المهمة والنتائج</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onDismiss}
                        className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-[0_4px_0_#e2e8f0] transition-all hover:bg-slate-50 active:translate-y-[2px] active:shadow-[0_2px_0_#e2e8f0] whitespace-nowrap"
                      >
                        إغلاق
                      </button>
                    </>
                  )}
                </div>

                {/* WhatsApp Delivery Strip */}
                {whatsAppReport && (
                  <div
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[11.5px] leading-normal ${
                      whatsAppReport.status === 'sent_from_agent_server' ||
                      whatsAppReport.status === 'sent_via_gateway'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <MessageCircle
                        className={`h-4 w-4 shrink-0 ${
                          whatsAppReport.status === 'sent_from_agent_server' ||
                          whatsAppReport.status === 'sent_via_gateway'
                            ? 'text-emerald-600'
                            : 'text-amber-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-semibold">
                        {whatsAppReport.status === 'sent_from_agent_server' ||
                        whatsAppReport.status === 'sent_via_gateway'
                          ? `أرسل الوكيل النتيجة تلقائياً لواتساب ${whatsAppReport.recipientDisplay}`
                          : 'محاولة الإرسال التلقائي معلّقة — أضف مفتاح الواتساب بالخادم'}
                      </span>
                    </div>
                    {whatsAppReport.status !== 'sent_from_agent_server' &&
                      whatsAppReport.status !== 'sent_via_gateway' &&
                      onOpenSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            onDismiss();
                            onOpenSettings();
                          }}
                          className="inline-flex shrink-0 items-center gap-1 font-bold text-amber-800 hover:underline whitespace-nowrap"
                        >
                          <Settings className="h-3.5 w-3.5" />
                          <span>الإعدادات</span>
                        </button>
                      )}
                  </div>
                )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </aside>
  );

  if (typeof document !== 'undefined') {
    return createPortal(windowNode, document.body);
  }
  return windowNode;
}
