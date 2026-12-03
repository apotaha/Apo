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
  PauseOctagon,
  Pin,
  Settings,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AgentAlertNotification,
  AgentDecisionChoice,
  AlertSoundPreset,
  WhatsAppReportRecord,
} from '../../types/workspace';
import { playAgentDistinctiveSound } from '../../services/agentAlertAudio';
import { agentNotificationService } from '../../services/agentNotificationService';
import {
  speakEgyptianVoice,
  stopAgentTtsPlayback,
  subscribeSpeechInterrupt,
} from '../../services/geminiLiveAudioService';
import {
  AssistantAvatarVideoStage,
  useAgentSpeakingActive,
} from './AssistantAvatarVideoStage';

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
  onSelectDecisionChoice?: (
    alert: AgentAlertNotification,
    choice: AgentDecisionChoice
  ) => void;
  onSendPhoneCommand?: (commandText: string) => Promise<void>;
  onOpenRulesPage: () => void;
  onOpenSettings?: () => void;
  onOpenTaskWindow: (taskId: string) => void;
  alwaysFloatingActive?: boolean;
  onToggleAlwaysFloating?: () => void;
  onDismiss: () => void;
}

export function FloatingAgentCallWindow({
  alert,
  soundPreset,
  whatsAppReport,
  onApproveDecision,
  onRejectDecision,
  onSelectDecisionChoice,
  onSendPhoneCommand,
  onOpenRulesPage,
  onOpenSettings,
  onOpenTaskWindow,
  alwaysFloatingActive = true,
  onToggleAlwaysFloating,
  onDismiss,
}: FloatingAgentCallWindowProps) {
  const [speakingAlert, setSpeakingAlert] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const liveSpeaking = useAgentSpeakingActive(speakingAlert);

  const lastAlertIdRef = useRef<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const rafTiltRef = useRef<number | null>(null);

  useEffect(() => {
    if (alert?.id && alert.id !== lastAlertIdRef.current) {
      lastAlertIdRef.current = alert.id;
      setCollapsed(false);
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
    return subscribeSpeechInterrupt(() => {
      setSpeakingAlert(false);
    });
  }, []);

  useEffect(() => {
    if (!alert) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopAgentTtsPlayback('popup_dismissed');
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alert, onDismiss]);

  if (!alert) return null;

  const isCheckpoint =
    alert.requiresDecision ||
    alert.kind === 'rule_checkpoint' ||
    alert.kind === 'agent_needs_user';
  const supportsPiP = agentNotificationService.supportsDocumentPiP();

  const sheenColor = isCheckpoint
    ? 'rgba(250, 204, 21, 0.2)'
    : 'rgba(16, 185, 129, 0.16)';

  const handlePointerMove3D = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !cardRef.current) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const target = e.target as HTMLElement | null;
    const overButton = Boolean(target?.closest('button, a, [role="button"]'));
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = overButton ? 0 : Number(((px - 0.5) * 5).toFixed(2));
    const rx = overButton ? 0 : Number(((0.5 - py) * 4).toFixed(2));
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
      await speakEgyptianVoice(alert.egyptianMessage, 'egyptian_female', {
        priority: 'popup',
      });
    } finally {
      setSpeakingAlert(false);
    }
  };

  const handleChoiceClick = (choice: AgentDecisionChoice) => {
    agentNotificationService.triggerPhoneVibration(
      choice.tone === 'no' ? 'short_tap' : 'task_done'
    );
    if (onSelectDecisionChoice) {
      onSelectDecisionChoice(alert, choice);
      return;
    }
    if (choice.actionKind === 'open_rules') {
      onDismiss();
      onOpenRulesPage();
      return;
    }
    if (choice.actionKind === 'reject' || choice.tone === 'no') {
      onRejectDecision(alert, choice.label);
      return;
    }
    onApproveDecision(alert, choice.label);
  };

  const resolvedChoices: AgentDecisionChoice[] =
    alert.choices && alert.choices.length > 0
      ? alert.choices
      : isCheckpoint
        ? [
            {
              id: 'choice-yes',
              label: 'نعم — موافقة ومتابعة',
              tone: 'yes',
              actionKind: 'approve',
            },
            {
              id: 'choice-no',
              label: 'لا — رفض وإيقاف',
              tone: 'no',
              actionKind: 'reject',
            },
          ]
        : [];

  const yesNoChoices = resolvedChoices.filter(
    (c) => c.tone === 'yes' || c.tone === 'no'
  );
  const extraChoices = resolvedChoices.filter(
    (c) => c.tone !== 'yes' && c.tone !== 'no'
  );

  const windowNode = (
    <aside
      dir="rtl"
      data-agent-companion="true"
      role="alertdialog"
      aria-live="assertive"
      aria-label={alert.title}
      style={{ perspective: '1400px' }}
      className="pointer-events-auto fixed top-3 inset-x-2 sm:inset-x-auto sm:left-5 sm:w-[412px] max-w-[calc(100vw-1rem)] z-[90] animate-floating-3d-enter"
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
        <div
          style={{ transform: 'translateZ(2px)' }}
          className="madar-3d-neon-frame relative flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-3xl bg-slate-950"
        >
          <div
            ref={sheenRef}
            aria-hidden="true"
            style={{
              background: `radial-gradient(320px circle at 50% 20%, ${sheenColor}, transparent 68%)`,
            }}
            className="pointer-events-none absolute inset-0 z-20 transition-opacity duration-300"
          />

          {collapsed ? (
            <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-950 text-white">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                    isCheckpoint
                      ? 'border-yellow-300 bg-yellow-400 text-slate-950'
                      : 'border-emerald-300 bg-emerald-500 text-white'
                  }`}
                >
                  {isCheckpoint ? (
                    <ShieldAlert className="h-4 w-4" />
                  ) : (
                    <Bot className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 leading-tight">
                  <p className="text-[11px] font-extrabold text-yellow-300 truncate">
                    {isCheckpoint ? 'الوكيل توقف ويطلب قرارك' : 'الوكيل أنهى الطلب'}
                  </p>
                  <p className="text-xs font-bold text-white truncate">
                    {alert.title}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-plain-btn="true"
                  onClick={() => setCollapsed(false)}
                  aria-label="توسيع نافذة الوكيل"
                  className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-yellow-200 hover:bg-white/20"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  data-plain-btn="true"
                  onClick={() => {
                    stopAgentTtsPlayback('popup_dismissed');
                    onDismiss();
                  }}
                  aria-label="إغلاق"
                  className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-slate-200 hover:bg-rose-500/80 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <AssistantAvatarVideoStage
              isSpeaking={liveSpeaking}
              active={!collapsed && Boolean(alert)}
              sticky={false}
              compactFallback
              overlay={
                <>
                  {/* Compact Top Header Bar Over Unified Assistant Video */}
                  <div className="pointer-events-auto flex items-center justify-between gap-2 bg-gradient-to-b from-slate-950/92 via-slate-950/50 to-transparent px-3 pt-2.5 pb-6">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border shadow-[0_0_12px_rgba(250,204,21,0.65)] ${
                          isCheckpoint
                            ? 'border-yellow-300/80 bg-yellow-400 text-slate-950'
                            : 'border-emerald-300/80 bg-emerald-500 text-white'
                        }`}
                      >
                        {isCheckpoint ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <Bot className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0 leading-tight">
                        <p className="text-[11px] font-extrabold text-yellow-300 truncate">
                          {isCheckpoint
                            ? 'الوكيل توقف ويطلب قرارك'
                            : 'الوكيل أنهى الطلب وأرسله'}
                        </p>
                        <p className="font-mono text-[9.5px] font-semibold text-slate-300 tabular-nums">
                          {alert.timestamp}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-plain-btn="true"
                        onClick={() => void handleSpeakAlert()}
                        aria-label="سماع رسالة الوكيل"
                        title="استماع للقرار صوتياً"
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-yellow-200 hover:bg-white/20 transition-colors"
                      >
                        {speakingAlert ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        data-plain-btn="true"
                        onClick={() =>
                          agentNotificationService.triggerPhoneVibration('continuous_pulse')
                        }
                        aria-label="اهتزاز الهاتف"
                        title="نبضة اهتزاز"
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-amber-300 hover:bg-white/20 transition-colors"
                      >
                        <Smartphone className="h-3.5 w-3.5" />
                      </button>

                      {supportsPiP && (
                        <button
                          type="button"
                          data-plain-btn="true"
                          onClick={() =>
                            void agentNotificationService.openFloatingPiPWindow(alert, {
                              onSendCommand: (cmd) => {
                                if (onSendPhoneCommand) void onSendPhoneCommand(cmd);
                              },
                              onApprove: (approved) => onApproveDecision(approved),
                              onReject: (rejected) => onRejectDecision(rejected),
                              onSelectChoice: (a, ch) => handleChoiceClick(ch),
                              onFocusMainApp: () => window.focus(),
                            })
                          }
                          aria-label="إخراج نافذة عائمة مستقلة"
                          title="نافذة عائمة فوق التطبيقات"
                          className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-emerald-300 hover:bg-white/20 transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {onToggleAlwaysFloating && (
                        <button
                          type="button"
                          data-plain-btn="true"
                          onClick={onToggleAlwaysFloating}
                          aria-label="تثبيت النافذة العائمة"
                          className={`flex h-7 w-7 items-center justify-center rounded-xl border transition-colors ${
                            alwaysFloatingActive
                              ? 'border-yellow-300 bg-yellow-400 text-slate-950'
                              : 'border-white/20 bg-slate-950/70 text-slate-200 hover:bg-white/20'
                          }`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        data-plain-btn="true"
                        onClick={() => setCollapsed(true)}
                        aria-label="تصغير النافذة"
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-slate-200 hover:bg-white/20 transition-colors"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        data-plain-btn="true"
                        onClick={() => {
                          stopAgentTtsPlayback('popup_dismissed');
                          onDismiss();
                        }}
                        aria-label="إغلاق النافذة"
                        className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-slate-200 hover:bg-rose-500/80 hover:text-white transition-colors"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Floating Translucent Decision / Choices Sheet Over Bottom of Video */}
                  <div className="pointer-events-auto mt-auto bg-gradient-to-t from-slate-950 via-slate-950/90 to-transparent pt-5 px-2.5 pb-2.5">
                    <div className="rounded-2xl border border-yellow-300/45 bg-slate-950/82 backdrop-blur-xl p-3 space-y-2.5 shadow-[0_-10px_28px_rgba(2,6,23,0.78)] max-h-[255px] overflow-y-auto no-scrollbar">
                      <div className="space-y-1">
                        <h3 className="font-display text-xs sm:text-[13.5px] font-extrabold text-yellow-200 leading-snug">
                          {alert.title}
                        </h3>
                        <p className="text-[11.5px] leading-relaxed text-slate-100">
                          {alert.egyptianMessage}
                        </p>
                        {alert.ruleTitle && (
                          <p className="text-[10.5px] font-bold text-amber-300 border-t border-white/10 pt-1">
                            القاعدة المفعّلة: {alert.ruleTitle}
                          </p>
                        )}
                      </div>

                      {isCheckpoint ? (
                        <div className="space-y-2 pt-0.5">
                          {yesNoChoices.length > 0 && (
                            <div className="grid grid-cols-2 gap-2">
                              {yesNoChoices.map((choice) => (
                                <button
                                  key={choice.id}
                                  type="button"
                                  data-plain-btn="true"
                                  onClick={() => handleChoiceClick(choice)}
                                  className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold transition-all active:scale-95 ${
                                    choice.tone === 'yes'
                                      ? 'bg-gradient-to-b from-yellow-300 to-amber-500 text-slate-950 shadow-[0_0_16px_rgba(250,204,21,0.55)] hover:brightness-105'
                                      : 'border border-rose-400/50 bg-rose-500/20 text-rose-100 hover:bg-rose-600/80 hover:text-white'
                                  }`}
                                >
                                  {choice.tone === 'yes' ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <PauseOctagon className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span className="truncate">{choice.label}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {extraChoices.length > 0 && (
                            <div className="space-y-1 border-t border-white/15 pt-1.5">
                              {extraChoices.map((choice, idx) => (
                                <button
                                  key={choice.id}
                                  type="button"
                                  data-plain-btn="true"
                                  onClick={() => handleChoiceClick(choice)}
                                  className="w-full min-h-[34px] flex items-center justify-between gap-2 rounded-xl border border-yellow-300/35 bg-white/10 px-3 py-1.5 text-right text-[11px] font-bold text-white hover:border-yellow-300 hover:bg-yellow-400/20 transition-colors"
                                >
                                  <span className="inline-flex items-center gap-1.5 truncate">
                                    <Sparkles className="h-3 w-3 text-yellow-300 shrink-0" />
                                    <span className="truncate">{choice.label}</span>
                                  </span>
                                  <span className="font-mono text-[10px] text-yellow-300 shrink-0">
                                    #{idx + 1}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                          {!resolvedChoices.some((c) => c.actionKind === 'open_rules') && (
                            <button
                              type="button"
                              data-plain-btn="true"
                              onClick={() => {
                                onDismiss();
                                onOpenRulesPage();
                              }}
                              className="w-full min-h-[32px] rounded-xl border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/15 transition-colors"
                            >
                              مراجعة القواعد الحاكمة
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {alert.taskId && (
                            <button
                              type="button"
                              data-plain-btn="true"
                              onClick={() => {
                                onOpenTaskWindow(alert.taskId!);
                                onDismiss();
                              }}
                              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-yellow-300 to-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 shadow-[0_0_16px_rgba(250,204,21,0.45)] hover:brightness-105"
                            >
                              <span>فتح المهمة والنتائج</span>
                            </button>
                          )}
                          <button
                            type="button"
                            data-plain-btn="true"
                            onClick={onDismiss}
                            className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-bold text-white hover:bg-white/20"
                          >
                            إغلاق
                          </button>
                        </div>
                      )}

                      {whatsAppReport && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/15 bg-white/5 px-2.5 py-1.5 text-[10.5px] text-slate-200">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <MessageCircle className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                            <span className="truncate">
                              {whatsAppReport.status === 'sent_from_agent_server' ||
                              whatsAppReport.status === 'sent_via_gateway'
                                ? `تم إبلاغ واتساب ${whatsAppReport.recipientDisplay}`
                                : 'سجل التنبيه محفوظ — اضبط بوابة الواتساب للإرسال المباشر'}
                            </span>
                          </div>
                          {whatsAppReport.status !== 'sent_from_agent_server' &&
                            whatsAppReport.status !== 'sent_via_gateway' &&
                            onOpenSettings && (
                              <button
                                type="button"
                                data-plain-btn="true"
                                onClick={() => {
                                  onDismiss();
                                  onOpenSettings();
                                }}
                                className="inline-flex shrink-0 items-center gap-1 font-bold text-yellow-300 hover:underline"
                              >
                                <Settings className="h-3 w-3" />
                                <span>الإعدادات</span>
                              </button>
                            )}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              }
            />
          )}
        </div>
      </div>
    </aside>
  );

  if (typeof document !== 'undefined') {
    return createPortal(windowNode, document.body);
  }
  return windowNode;
}
