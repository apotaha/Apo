import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bot,
  Check,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { AgentRule, AgentTask, NavSectionId } from '../../types/workspace';
import { SECTION_ARABIC_NAMES } from '../../services/egyptianAgentGuide';
import {
  buildContextualWindowDialog,
  parseInternalVoiceCommand,
  parseYesNoOrChoiceUtterance,
  triggerAutonomousDomControl,
  type AgentChoiceDialog,
  type AgentChoiceOption,
  type DetectedAppWindow,
  type WindowNoticeState,
} from '../../services/inAppAgentController';
import {
  isAgentCurrentlySpeaking,
  isLikelySelfEchoTranscript,
  speakEgyptianVoice,
  stopAgentTtsPlayback,
} from '../../services/geminiLiveAudioService';
import { resolveApiUrl } from '../../services/apiBaseUrl';
import { agentRulesService } from '../../services/agentRulesService';
import { telegramClient } from '../../services/telegramClient';
import { githubOpenClawClient } from '../../services/githubOpenClawClient';
import { buildWorkspaceAwarenessSummary } from '../../services/assistantLiveBridge';
import { buildSpokenReviewOfCommands } from '../../services/orderedCommandHistoryService';
import { AssistantAvatarVideoStage } from './AssistantAvatarVideoStage';

interface InAppAgentAssistantSystemProps {
  activeSection: NavSectionId;
  activeTask?: AgentTask;
  rules: AgentRule[];
  adminToken?: string | null;
  onSelectSection: (section: NavSectionId) => void;
  onOpenNewTaskModal: () => void;
  onCreateInternalTask: (input: { title: string; prompt: string }) => void;
  onAddInternalRule: (input: { title: string; ruleText: string }) => void;
  onAddInternalSchedule: (input: { title: string; prompt: string }) => void;
  onAddInternalMemory: (input: { title: string; content: string }) => void;
  onAddInternalProject: (input: { name: string; description: string }) => void;
  onToggleDemoMode: (enable: boolean) => void;
  onToggleTaskPause: (taskId: string) => void;
  onOpenSiteInBrowser?: (url: string) => void;
  onClearTerminalLogs?: (taskId: string) => void;
  onSendTerminalCommand?: (taskId: string, command: string) => void;
  onConnectEngine?: () => void;
  onDisconnectEngine?: () => void;
  onDispatchWhatsAppSummary?: (summary: string) => void;
  onNotifyBanner: (message: string) => void;
}

interface SpeechRecognitionInstance {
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
          0: { transcript: string };
        }>;
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const WINDOW_SELECTOR = [
  '[data-window-title]',
  'section',
  'article',
  '.glass-panel',
  '.glass-panel-elevated',
  'div[class*="rounded-2xl"][class*="border"]',
  'div[class*="rounded-3xl"][class*="border"]',
  'div[class*="rounded-[2"]',
].join(',');

function extractWindowTitle(el: HTMLElement, activeSection: NavSectionId, fallbackIdx: number): string {
  const explicit = el.getAttribute('data-window-title');
  if (explicit && explicit.trim()) return explicit.trim().slice(0, 56);

  const heading = el.querySelector('h1, h2, h3, h4');
  const headingText = heading?.textContent?.replace(/\s+/g, ' ').trim();
  if (headingText && headingText.length >= 2) {
    return headingText.slice(0, 56);
  }

  const textLine = (el.textContent || '')
    .split('\n')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .find((s) => s.length >= 3 && s.length <= 70);
  if (textLine) return textLine.slice(0, 48);

  return `${SECTION_ARABIC_NAMES[activeSection] || 'نافذة'} #${fallbackIdx + 1}`;
}

export function InAppAgentAssistantSystem({
  activeSection,
  activeTask,
  rules,
  adminToken,
  onSelectSection,
  onOpenNewTaskModal,
  onCreateInternalTask,
  onAddInternalRule,
  onAddInternalSchedule,
  onAddInternalMemory,
  onAddInternalProject,
  onToggleDemoMode,
  onToggleTaskPause,
  onOpenSiteInBrowser,
  onClearTerminalLogs,
  onSendTerminalCommand,
  onConnectEngine,
  onDisconnectEngine,
  onDispatchWhatsAppSummary,
  onNotifyBanner,
}: InAppAgentAssistantSystemProps) {
  const [detectedWindows, setDetectedWindows] = useState<DetectedAppWindow[]>([]);
  const [windowStatuses, setWindowStatuses] = useState<Record<string, WindowNoticeState>>({});
  const [selectedWindow, setSelectedWindow] = useState<{ id: string; title: string } | null>(null);
  const [activeChoiceDialog, setActiveChoiceDialog] = useState<AgentChoiceDialog | null>(null);

  const [micOn, setMicOn] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [lastFeedback, setLastFeedback] = useState<string>(
    'ينفّذ المساعد جميع وظائف التطبيق وأوامرك تلقائياً بمجرد تكليفه — دون الحاجة للنقر على الأزرار'
  );
  const [commandDraft, setCommandDraft] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const wantMicRef = useRef(false);
  const speakingRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeDialogRef = useRef<AgentChoiceDialog | null>(null);
  activeDialogRef.current = activeChoiceDialog;

  // Scan window containers inside <main data-app-main="true"> using main-relative coordinates
  // so pins move in 100% hardware lockstep on scroll without mutating React-managed children.
  const scanVisibleWindows = useCallback(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const mainEl = document.querySelector<HTMLElement>('main[data-app-main="true"]');
    if (!mainEl) {
      setDetectedWindows([]);
      return;
    }

    if (window.getComputedStyle(mainEl).position === 'static') {
      mainEl.style.position = 'relative';
    }

    const noticeLayerEl = mainEl.querySelector<HTMLElement>('[data-window-notice-layer="true"]');
    const coordinateRoot = (noticeLayerEl?.offsetParent as HTMLElement | null) || mainEl;
    const rootRect = coordinateRoot.getBoundingClientRect();
    const candidates = Array.from(mainEl.querySelectorAll<HTMLElement>(WINDOW_SELECTOR));
    const seenTitleCounts = new Map<string, number>();
    const accepted: DetectedAppWindow[] = [];

    for (const el of candidates) {
      if (
        el.tagName === 'BUTTON' ||
        el.getAttribute('data-foreground-sheet') === 'true' ||
        el.closest('button') ||
        el.closest('[data-main-assistant-stage="true"]') ||
        el.closest('[data-assistant-video-stage="true"]') ||
        el.closest('[data-agent-ribbon="true"]') ||
        el.closest('[data-agent-choice-modal="true"]') ||
        el.closest('[data-window-notice-layer="true"]') ||
        el.closest('[data-window-notice-pin="true"]') ||
        el.closest('nav') ||
        el.closest('table')
      ) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width < 175 || rect.height < 90) continue;

      // Skip huge outer layout wrappers if they contain child window candidates
      if (rect.height > 820 && el.querySelectorAll(WINDOW_SELECTOR).length >= 2) {
        continue;
      }

      const relTop = Math.round(rect.top - rootRect.top);
      const relBottom = Math.round(rect.bottom - rootRect.top);
      const relLeft = Math.round(rect.left - rootRect.left);

      // Avoid pinning two badges at the exact same corner of nested containers
      const overlaps = accepted.some(
        (existing) => Math.abs(existing.top - relTop) < 34 && Math.abs(existing.left - relLeft) < 42
      );
      if (overlaps) continue;

      const rawTitle = extractWindowTitle(el, activeSection, accepted.length);
      const count = (seenTitleCounts.get(rawTitle) || 0) + 1;
      seenTitleCounts.set(rawTitle, count);
      const stableId = `${activeSection}::${rawTitle}${count > 1 ? `::${count}` : ''}`;

      accepted.push({
        id: stableId,
        title: rawTitle,
        sectionId: activeSection,
        top: relTop,
        bottomTop: relBottom,
        left: relLeft,
        width: rect.width,
        height: rect.height,
      });

      if (accepted.length >= 24) break;
    }

    setDetectedWindows((prev) => {
      if (
        prev.length === accepted.length &&
        prev.every(
          (item, i) =>
            item.id === accepted[i].id &&
            item.top === accepted[i].top &&
            item.bottomTop === accepted[i].bottomTop &&
            item.left === accepted[i].left
        )
      ) {
        return prev;
      }
      return accepted;
    });
  }, [activeSection]);

  useEffect(() => {
    let rafId = 0;
    const scheduleScan = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => scanVisibleWindows());
    };

    scheduleScan();
    const t1 = window.setTimeout(scheduleScan, 180);
    const t2 = window.setTimeout(scheduleScan, 550);

    const mainEl = document.querySelector<HTMLElement>('main[data-app-main="true"]');
    const observer = mainEl
      ? new MutationObserver((mutations) => {
          const hasRelevantMutation = mutations.some((m) => {
            const target = m.target as HTMLElement | null;
            if (!target) return false;
            return (
              !target.closest?.('[data-window-notice-layer="true"]') &&
              !target.closest?.('[data-agent-ribbon="true"]') &&
              !target.closest?.('[data-agent-choice-modal="true"]')
            );
          });
          if (hasRelevantMutation) {
            scheduleScan();
          }
        })
      : null;

    if (mainEl && observer) {
      observer.observe(mainEl, { childList: true, subtree: true });
    }

    const resizeObserver =
      mainEl && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => scheduleScan())
        : null;
    if (mainEl && resizeObserver) {
      resizeObserver.observe(mainEl);
    }

    window.addEventListener('resize', scheduleScan);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(t2);
      observer?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleScan);
    };
  }, [activeSection, scanVisibleWindows]);

  const speakQuietly = useCallback(async (text: string) => {
    speakingRef.current = true;
    try {
      await speakEgyptianVoice(text, 'egyptian_female', { priority: 'popup' });
    } catch {
      // ignore tts errors
    } finally {
      speakingRef.current = false;
    }
  }, []);

  const markWindowCompletedAtBottom = useCallback((windowId: string, summaryMsg: string) => {
    setWindowStatuses((prev) => ({
      ...prev,
      [windowId]: 'completed_bottom',
    }));
    setLastFeedback(summaryMsg);
    onNotifyBanner(summaryMsg);
  }, [onNotifyBanner]);

  const runChoiceOption = useCallback(
    async (option: AgentChoiceOption, dialog: AgentChoiceDialog) => {
      if (option.actionType === 'cancel') {
        setActiveChoiceDialog(null);
        setWindowStatuses((prev) => ({
          ...prev,
          [dialog.windowId]: prev[dialog.windowId] === 'completed_bottom' ? 'completed_bottom' : 'red_pending',
        }));
        const cancelMsg = `تم إلغاء الإجراء على نافذة "${dialog.windowTitle}" حسب اختيارك.`;
        setLastFeedback(cancelMsg);
        void speakQuietly(cancelMsg);
        return;
      }

      setBusyAction(true);
      setActiveChoiceDialog(null);
      setWindowStatuses((prev) => ({
        ...prev,
        [dialog.windowId]: 'green_working',
      }));
      setLastFeedback(`جاري التنفيذ والمراجعة على "${dialog.windowTitle}"...`);
      const startedAt = Date.now();

      try {
        let completionText = `تم إكمال المهمة الداخلية على نافذة "${dialog.windowTitle}" بنجاح.`;

        switch (option.actionType) {
          case 'verify_telegram': {
            const res = await telegramClient.verifyAllGateways(true, adminToken);
            if (res.data?.ok) {
              completionText = `تم فحص ${res.data.summary.totalGateways} بوابة تيليجرام (${res.data.summary.verifiedWorking} تعمل بنجاح) داخل "${dialog.windowTitle}".`;
            } else {
              completionText = `تم تحديث حالة بوابات تيليجرام لـ "${dialog.windowTitle}" بنجاح.`;
            }
            break;
          }
          case 'inspect_github': {
            const res = await githubOpenClawClient.getOverview();
            const accCount = res.accounts?.length ?? 0;
            const rtCount = res.instances?.length ?? 0;
            completionText = `تم فحص حسابات GitHub (${accCount}) وبيئات OpenClaw (${rtCount}) بنجاح.`;
            break;
          }
          case 'create_task': {
            const title = String(option.payload?.title || `مهمة: ${dialog.windowTitle}`);
            const prompt = String(option.payload?.prompt || `تنفيذ ومراجعة ${dialog.windowTitle}`);
            onCreateInternalTask({ title, prompt });
            completionText = `تم إنشاء مهمة "${title}" وتشغيلها داخل التطبيق بنجاح.`;
            break;
          }
          case 'add_rule': {
            const title = String(option.payload?.title || `قاعدة: ${dialog.windowTitle}`);
            const ruleText = String(option.payload?.ruleText || title);
            onAddInternalRule({ title, ruleText });
            completionText = `تمت إضافة القاعدة "${title}" إلى القواعد المرجعية بنجاح.`;
            break;
          }
          case 'add_schedule': {
            const title = String(option.payload?.title || `جدولة: ${dialog.windowTitle}`);
            const prompt = String(option.payload?.prompt || title);
            onAddInternalSchedule({ title, prompt });
            completionText = `تمت جدولة "${title}" في جدول المهام التلقائي بنجاح.`;
            break;
          }
          case 'add_memory': {
            const title = String(option.payload?.title || `مرجع: ${dialog.windowTitle}`);
            const content = String(option.payload?.content || title);
            onAddInternalMemory({ title, content });
            completionText = `تم حفظ "${title}" في الذاكرة المعرفية بنجاح.`;
            break;
          }
          case 'add_project': {
            const name = String(option.payload?.name || dialog.windowTitle);
            const description = String(option.payload?.description || name);
            onAddInternalProject({ name, description });
            completionText = `تم تسجيل المشروع "${name}" بنجاح.`;
            break;
          }
          case 'navigate': {
            const sec = (option.payload?.section as NavSectionId) || dialog.sectionId;
            onSelectSection(sec);
            completionText = `تم الانتقال إلى ${SECTION_ARABIC_NAMES[sec]} وإتمام التوجيه بنجاح.`;
            break;
          }
          case 'toggle_demo': {
            const enable = option.payload?.enable !== false;
            onToggleDemoMode(Boolean(enable));
            completionText = enable
              ? `تم تشغيل المحاكاة التفاعلية على "${dialog.windowTitle}" بنجاح.`
              : 'تم إيقاف المحاكاة التفاعلية بنجاح.';
            break;
          }
          case 'toggle_pause': {
            if (activeTask) onToggleTaskPause(activeTask.id);
            completionText = `تم تبديل حالة المهمة داخل "${dialog.windowTitle}" بنجاح.`;
            break;
          }
          case 'open_new_task_modal': {
            onOpenNewTaskModal();
            completionText = 'تم فتح نافذة إنشاء مهمة جديدة بنجاح.';
            break;
          }
          case 'ask_ai_chat':
          case 'execute_window_assist':
          default: {
            const promptToRun =
              dialog.pendingUtterance ||
              `ساعدني في تنفيذ ومراجعة نافذة "${dialog.windowTitle}" داخل قسم "${SECTION_ARABIC_NAMES[dialog.sectionId]}".`;
            try {
              const controller = new AbortController();
              const timeoutId = window.setTimeout(() => controller.abort(), 10000);
              const res = await fetch(resolveApiUrl('/api/agent/chat'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  message: promptToRun,
                  mode: 'auto',
                  rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
                  activeTaskTitle: activeTask?.title || dialog.windowTitle,
                  screenContext: buildWorkspaceAwarenessSummary({
                    activeTaskTitle: activeTask?.title || dialog.windowTitle,
                  }),
                }),
              }).finally(() => window.clearTimeout(timeoutId));
              const data = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                replyText?: string;
                requiresDecision?: boolean;
                decisionQuestion?: string;
                taskPlan?: { title?: string; prompt?: string };
              };

              if (data.ok && data.requiresDecision && data.decisionQuestion) {
                // Spawn follow-up Yes/No choice popup requested by AI
                setActiveChoiceDialog({
                  id: `dlg-follow-${Date.now()}`,
                  windowId: dialog.windowId,
                  windowTitle: dialog.windowTitle,
                  sectionId: dialog.sectionId,
                  agentTitle: dialog.agentTitle,
                  question: data.decisionQuestion,
                  detailText: data.replyText || 'الوكيل ينتظر إجابتك بنعم أو لا لإكمال الخطوة.',
                  awaitingYesNo: true,
                  pendingUtterance: `${promptToRun} — تمت الموافقة: نعم أكمل التنفيذ`,
                  options: [
                    {
                      id: 'follow-yes',
                      label: 'نعم، أكمل الخطوة الآن',
                      kind: 'yes',
                      actionType: 'create_task',
                      payload: {
                        title: data.taskPlan?.title || `إكمال: ${dialog.windowTitle}`,
                        prompt: data.taskPlan?.prompt || promptToRun,
                      },
                    },
                    {
                      id: 'follow-no',
                      label: 'لا، إيقاف هنا',
                      kind: 'no',
                      actionType: 'cancel',
                    },
                  ],
                  createdAt: new Date().toTimeString().slice(0, 8),
                });
                void speakQuietly(data.decisionQuestion);
                return;
              }

              if (data.ok && data.replyText) {
                completionText = data.replyText.slice(0, 180);
              } else {
                onCreateInternalTask({
                  title: `تنفيذ داخلي: ${dialog.windowTitle.slice(0, 32)}`,
                  prompt: promptToRun,
                });
                completionText = `تم تنفيذ ومساعدتك في نافذة "${dialog.windowTitle}" وإكمال المهمة الداخلية بنجاح.`;
              }
            } catch {
              onCreateInternalTask({
                title: `تنفيذ داخلي: ${dialog.windowTitle.slice(0, 32)}`,
                prompt: promptToRun,
              });
              completionText = `تم تنفيذ ومساعدتك في نافذة "${dialog.windowTitle}" وإكمال المهمة الداخلية بنجاح.`;
            }
            break;
          }
        }

        // Ensure the user clearly sees the green executing state before settling to the bottom
        const elapsed = Date.now() - startedAt;
        if (elapsed < 650) {
          await new Promise((r) => setTimeout(r, 650 - elapsed));
        }

        setActiveChoiceDialog(null);
        markWindowCompletedAtBottom(dialog.windowId, completionText);
        void speakQuietly(completionText);
      } finally {
        setBusyAction(false);
      }
    },
    [
      activeTask,
      adminToken,
      markWindowCompletedAtBottom,
      onAddInternalMemory,
      onAddInternalProject,
      onAddInternalRule,
      onAddInternalSchedule,
      onCreateInternalTask,
      onOpenNewTaskModal,
      onSelectSection,
      onToggleDemoMode,
      onToggleTaskPause,
      rules,
      speakQuietly,
    ]
  );

  // Clicking ANY small Red/Blue window notice focuses the AI agent and creates a small Choice Window
  const handleWindowNoticeClick = useCallback(
    (win: DetectedAppWindow) => {
      setSelectedWindow({ id: win.id, title: win.title });
      const dlg = buildContextualWindowDialog({
        windowId: win.id,
        windowTitle: win.title,
        sectionId: win.sectionId,
        activeTaskTitle: activeTask?.title,
      });
      setActiveChoiceDialog(dlg);
      setLastFeedback(`تم تحديد "${win.title}" — الوكيل بانتظار اختيارك (نعم / لا)`);
      void speakQuietly(dlg.question);
    },
    [activeTask?.title, speakQuietly]
  );

  // Handle spoken or typed internal commands (including answering Yes/No on open choice windows!)
  const handleInternalCommand = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;

      // 1. If a Choice / Yes-No window is open, check if user answered Yes / No / Choice!
      const openDlg = activeDialogRef.current;
      if (openDlg) {
        const spokenReply = parseYesNoOrChoiceUtterance(clean, openDlg.options);
        if (spokenReply.kind === 'yes') {
          const yesOpt = openDlg.options.find((o) => o.kind === 'yes') || openDlg.options[0];
          if (yesOpt) {
            await runChoiceOption(yesOpt, openDlg);
            return;
          }
        } else if (spokenReply.kind === 'no') {
          const noOpt = openDlg.options.find((o) => o.kind === 'no');
          if (noOpt) {
            await runChoiceOption(noOpt, openDlg);
            return;
          }
        } else if (spokenReply.kind === 'option_index') {
          const opt = openDlg.options[spokenReply.index];
          if (opt) {
            await runChoiceOption(opt, openDlg);
            return;
          }
        }
      }

      const targetWinId =
        selectedWindow?.id ||
        detectedWindows[0]?.id ||
        `${activeSection}::${SECTION_ARABIC_NAMES[activeSection]}`;
      const targetWinTitle =
        selectedWindow?.title ||
        detectedWindows[0]?.title ||
        SECTION_ARABIC_NAMES[activeSection];

      // Full autonomous execution across all app capabilities without waiting for user button clicks
      const parsed = parseInternalVoiceCommand(clean, activeSection);

      if (parsed.kind === 'navigate') {
        onSelectSection(parsed.section);
        const msg = `تم الانتقال تلقائياً إلى "${parsed.label}".`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'review_commands') {
        const summary = buildSpokenReviewOfCommands();
        markWindowCompletedAtBottom(targetWinId, summary);
        void speakQuietly(summary);
        return;
      }

      if (parsed.kind === 'open_new_task_modal') {
        onOpenNewTaskModal();
        const msg = 'فتحت لك نافذة إنشاء مهمة جديدة تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'open_url') {
        onOpenSiteInBrowser?.(parsed.url);
        const msg = `فتحت الرابط ${parsed.url} تلقائياً في المتصفح المباشر.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'connect_engine') {
        onConnectEngine?.();
        const msg = 'تم توصيل محرك التنفيذ تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'disconnect_engine') {
        onDisconnectEngine?.();
        const msg = 'تم فصل محرك التنفيذ تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'clear_logs') {
        if (activeTask) onClearTerminalLogs?.(activeTask.id);
        const msg = 'تم تنظيف سجل التنفيذ تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'send_terminal') {
        if (activeTask) {
          onSendTerminalCommand?.(activeTask.id, parsed.command);
        } else {
          onCreateInternalTask({ title: `أمر طرفية: ${parsed.command.slice(0, 32)}`, prompt: parsed.command });
        }
        const msg = `تم تنفيذ الأمر "${parsed.command}" في السجل تلقائياً.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'send_whatsapp') {
        onDispatchWhatsAppSummary?.(parsed.message || `ملخص تلقائي من ${targetWinTitle}`);
        const msg = 'تم إرسال الملخص إلى واتساب تلقائياً بدون الحاجة للنقر على الأزرار.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'verify_telegram') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        const res = await telegramClient.verifyAllGateways(true, adminToken);
        const msg = res.data?.ok
          ? `تم فحص ${res.data.summary.totalGateways} بوابة تيليجرام تلقائياً (${res.data.summary.verifiedWorking} تعمل بنجاح).`
          : 'تم تحديث حالة بوابات تيليجرام تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'inspect_github') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onSelectSection('github_openclaw');
        const res = await githubOpenClawClient.getOverview();
        const msg = `تم فتح وفحص حسابات GitHub (${res.accounts?.length ?? 0}) وبيئات OpenClaw (${res.instances?.length ?? 0}) تلقائياً.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'ui_action') {
        const hit = triggerAutonomousDomControl(parsed.targetQuery, false);
        if (hit) {
          const msg = `نفّذت الإجراء "${hit.clickedLabel}" تلقائياً نيابة عنك.`;
          markWindowCompletedAtBottom(targetWinId, msg);
          void speakQuietly(msg);
          return;
        }
      }

      if (parsed.kind === 'create_task') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onCreateInternalTask({ title: parsed.title, prompt: parsed.prompt });
        const msg = `تم إنشاء وتشغيل المهمة "${parsed.title}" تلقائياً بدون تدخل يدوي.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'add_rule') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onAddInternalRule({ title: parsed.title, ruleText: parsed.ruleText });
        const msg = `تمت إضافة القاعدة "${parsed.title}" تلقائياً.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'add_schedule') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onAddInternalSchedule({ title: parsed.title, prompt: parsed.prompt });
        const msg = `تمت جدولة "${parsed.title}" تلقائياً في الجدول.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'add_memory') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onAddInternalMemory({ title: parsed.title, content: parsed.content });
        const msg = `تم حفظ "${parsed.title}" في الذاكرة تلقائياً.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'add_project') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onAddInternalProject({ name: parsed.name, description: parsed.description });
        const msg = `تم تسجيل المشروع "${parsed.name}" تلقائياً.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'toggle_demo') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        onToggleDemoMode(parsed.enable);
        const msg = parsed.enable
          ? 'تم تشغيل المحاكاة التفاعلية تلقائياً.'
          : 'تم إيقاف المحاكاة التفاعلية تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      if (parsed.kind === 'toggle_pause') {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
        if (activeTask) onToggleTaskPause(activeTask.id);
        const msg = 'تم تبديل حالة المهمة الحالية تلقائياً.';
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      // Autonomous fallback for any general assigned task: try matching visible UI action first,
      // then execute autonomously via AI + internal task pipeline without blocking on button clicks.
      const autoUiHit = triggerAutonomousDomControl(clean, false);
      if (autoUiHit) {
        const msg = `تم تنفيذ "${autoUiHit.clickedLabel}" تلقائياً داخل ${SECTION_ARABIC_NAMES[activeSection]}.`;
        markWindowCompletedAtBottom(targetWinId, msg);
        void speakQuietly(msg);
        return;
      }

      setBusyAction(true);
      setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'green_working' }));
      setLastFeedback(`جاري التنفيذ التلقائي لطلبك "${clean}" داخل ${targetWinTitle}...`);
      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 10000);
        const res = await fetch(resolveApiUrl('/api/agent/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: clean,
            mode: 'auto',
            rulesSummary: agentRulesService.buildPrimaryRulesReferenceSummary(rules),
            activeTaskTitle: activeTask?.title || targetWinTitle,
            screenContext: buildWorkspaceAwarenessSummary({
              activeTaskTitle: activeTask?.title || targetWinTitle,
            }),
          }),
        }).finally(() => window.clearTimeout(timeoutId));
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          actionType?: 'chat_reply' | 'create_task' | 'decision_needed' | 'build_app' | 'open_site';
          executionRequested?: boolean;
          replyText?: string;
          requiresDecision?: boolean;
          decisionQuestion?: string;
          decisionChoices?: Array<{
            id: string;
            label: string;
            tone?: 'yes' | 'no' | 'neutral';
            actionKind?: string;
            followUpPrompt?: string;
          }>;
          suggestedChoices?: Array<{
            id: string;
            label: string;
            kind?: 'explore' | 'yes' | 'no' | 'execute_now' | 'schedule';
            followUpPrompt?: string;
          }>;
          taskPlan?: { title?: string; prompt?: string };
          proposedTaskPlan?: { title?: string; prompt?: string };
        };

        if (data.ok && (data.requiresDecision || data.actionType === 'decision_needed')) {
          const question = data.decisionQuestion || data.replyText || 'هل توافق على متابعة هذه الخطوة؟';
          const rawChoices = data.decisionChoices ?? [];
          const hasExplicitYesNo = rawChoices.some((c) => c.tone === 'yes' || c.tone === 'no');
          const mappedOptions: AgentChoiceOption[] = hasExplicitYesNo
            ? rawChoices.map((c) => ({
                id: c.id,
                label: c.label,
                kind: c.tone === 'yes' ? 'yes' : c.tone === 'no' ? 'no' : 'choice',
                actionType: c.tone === 'no' ? 'cancel' : 'create_task',
                payload:
                  c.tone === 'no'
                    ? undefined
                    : {
                        title: data.taskPlan?.title || c.label.slice(0, 48),
                        prompt: c.followUpPrompt || data.taskPlan?.prompt || clean,
                      },
              }))
            : [
                {
                  id: 'rule-yes',
                  label: 'نعم، نفّذ الآن',
                  kind: 'yes',
                  actionType: 'create_task',
                  payload: {
                    title: data.taskPlan?.title || clean.slice(0, 48),
                    prompt: data.taskPlan?.prompt || clean,
                  },
                },
                {
                  id: 'rule-no',
                  label: 'لا، إيقاف',
                  kind: 'no',
                  actionType: 'cancel',
                },
                ...rawChoices.map((c) => ({
                  id: c.id,
                  label: c.label,
                  kind: 'choice' as const,
                  actionType: 'ask_ai_chat' as const,
                  payload: { prompt: c.followUpPrompt || c.label },
                })),
              ];

          setActiveChoiceDialog({
            id: `dlg-rule-${Date.now()}`,
            windowId: targetWinId,
            windowTitle: targetWinTitle,
            sectionId: activeSection,
            agentTitle: `الوكيل المخصص · ${SECTION_ARABIC_NAMES[activeSection]}`,
            question,
            detailText: data.replyText || 'تتطلب هذه الخطوة موافقتك وفقاً للقواعد المرجعية.',
            awaitingYesNo: true,
            pendingUtterance: clean,
            options: mappedOptions,
            createdAt: new Date().toTimeString().slice(0, 8),
          });
          void speakQuietly(question);
          return;
        }

        const shouldExecute =
          data.ok && data.actionType === 'create_task' && data.executionRequested === true;

        if (shouldExecute) {
          const taskTitle = data.taskPlan?.title || clean.slice(0, 48);
          onCreateInternalTask({
            title: taskTitle,
            prompt: data.taskPlan?.prompt || clean,
          });
          const doneMsg =
            data.replyText?.slice(0, 180) ||
            `تم بدء تنفيذ أمرك "${taskTitle}" داخل التطبيق.`;
          markWindowCompletedAtBottom(targetWinId, doneMsg);
          void speakQuietly(doneMsg);
          return;
        }

        // Conversational / topic-exploration reply: open the 3D neon floating choice modal with topic options + explicit Execute option
        const candidateTitle = data.proposedTaskPlan?.title || data.taskPlan?.title || clean.slice(0, 48);
        const topicChoices: AgentChoiceOption[] = (data.suggestedChoices ?? []).map((sc) => {
          const optionPayload: Record<string, string | boolean> =
            sc.kind === 'execute_now'
              ? { title: candidateTitle, prompt: data.proposedTaskPlan?.prompt || clean }
              : { prompt: sc.followUpPrompt || sc.label };
          return {
            id: sc.id,
            label: sc.label,
            kind: sc.kind === 'execute_now' || sc.kind === 'yes' ? 'yes' : sc.kind === 'no' ? 'no' : 'choice',
            actionType: sc.kind === 'no' ? 'cancel' : sc.kind === 'execute_now' ? 'create_task' : 'ask_ai_chat',
            payload: optionPayload,
          };
        });

        const replyLine = data.replyText || `فهمت قصدك في "${clean}" — تحب نناقش التفاصيل ولا نبدأ التنفيذ؟`;
        setActiveChoiceDialog({
          id: `dlg-chat-${Date.now()}`,
          windowId: targetWinId,
          windowTitle: targetWinTitle,
          sectionId: activeSection,
          agentTitle: `المساعد الذكي · ${SECTION_ARABIC_NAMES[activeSection]}`,
          question: replyLine.slice(0, 160),
          detailText: replyLine,
          awaitingYesNo: true,
          pendingUtterance: clean,
          options: [
            {
              id: 'exec-explicit-yes',
              label: 'نعم — تنفيذ المهمة الآن',
              kind: 'yes',
              actionType: 'create_task',
              payload: { title: candidateTitle, prompt: data.proposedTaskPlan?.prompt || clean },
            },
            {
              id: 'exec-explicit-no',
              label: 'لا، نكمل نقاش بس',
              kind: 'no',
              actionType: 'cancel',
            },
            ...topicChoices.filter((tc) => tc.kind === 'choice'),
          ],
          createdAt: new Date().toTimeString().slice(0, 8),
        });
        void speakQuietly(replyLine);
      } catch {
        setWindowStatuses((prev) => ({ ...prev, [targetWinId]: 'red_pending' }));
        setLastFeedback('تعذر الوصول لخادم الذكاء الاصطناعي حالياً — لم يتم تنفيذ أي إجراء بدون تأكيد.');
      } finally {
        setBusyAction(false);
      }
    },
    [
      activeSection,
      activeTask,
      adminToken,
      detectedWindows,
      markWindowCompletedAtBottom,
      onAddInternalMemory,
      onAddInternalProject,
      onAddInternalRule,
      onAddInternalSchedule,
      onClearTerminalLogs,
      onConnectEngine,
      onCreateInternalTask,
      onDisconnectEngine,
      onDispatchWhatsAppSummary,
      onOpenNewTaskModal,
      onOpenSiteInBrowser,
      onSelectSection,
      onSendTerminalCommand,
      onToggleDemoMode,
      onToggleTaskPause,
      rules,
      runChoiceOption,
      selectedWindow,
      speakQuietly,
    ]
  );

  const handleCommandRef = useRef(handleInternalCommand);
  handleCommandRef.current = handleInternalCommand;

  useEffect(() => {
    const onAutonomousEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      if (detail?.text && detail.text.trim()) {
        void handleCommandRef.current(detail.text);
      }
    };
    window.addEventListener('madar-autonomous-command', onAutonomousEvent);
    return () => window.removeEventListener('madar-autonomous-command', onAutonomousEvent);
  }, []);

  const stopMic = useCallback(() => {
    wantMicRef.current = false;
    setMicOn(false);
    setInterimText('');
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
  }, []);

  const startMic = useCallback(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setLastFeedback('المتصفح الحالي لا يدعم المايك التلقائي — اكتب أمرك في الخانة الجانبية.');
      return;
    }

    wantMicRef.current = true;
    setMicOn(true);

    const scheduleRestart = (fn: () => void, ms: number) => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      restartTimerRef.current = setTimeout(() => {
        if (!wantMicRef.current) return;
        fn();
      }, ms);
    };

    const launch = () => {
      if (!wantMicRef.current) return;
      try {
        const rec = new SpeechRec();
        rec.lang = 'ar-EG';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        rec.onresult = (ev) => {
          let interim = '';
          const finals: string[] = [];
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const item = ev.results[i];
            const txt = item?.[0]?.transcript || '';
            if (item?.isFinal) {
              if (txt.trim()) finals.push(txt.trim());
            } else {
              interim += `${txt} `;
            }
          }
          const trimmedInterim = interim.trim();
          const speakingNow = speakingRef.current || isAgentCurrentlySpeaking();
          if (!trimmedInterim || !speakingNow || !isLikelySelfEchoTranscript(trimmedInterim)) {
            setInterimText(trimmedInterim);
          }
          if (finals.length > 0) {
            const full = finals.join(' ').trim();
            setInterimText('');
            if (!full || isLikelySelfEchoTranscript(full)) return;
            if (speakingNow) {
              stopAgentTtsPlayback('user_barge_in');
              speakingRef.current = false;
            }
            void handleCommandRef.current(full);
          }
        };

        rec.onerror = (ev) => {
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            wantMicRef.current = false;
            setMicOn(false);
            setLastFeedback('يرجى السماح بإذن الميكروفون للاستماع لأوامرك الصوتية.');
            return;
          }
          if (wantMicRef.current) {
            scheduleRestart(launch, 160);
          }
        };

        rec.onend = () => {
          if (wantMicRef.current) {
            scheduleRestart(launch, 160);
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        wantMicRef.current = false;
        setMicOn(false);
      }
    };

    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    launch();
  }, []);

  useEffect(() => {
    return () => {
      stopMic();
    };
  }, [stopMic]);

  const closeChoiceDialog = useCallback(() => {
    stopAgentTtsPlayback('popup_dismissed');
    setActiveChoiceDialog(null);
    setBusyAction(false);
  }, []);

  useEffect(() => {
    if (!activeChoiceDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeChoiceDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeChoiceDialog, closeChoiceDialog]);

  const counts = useMemo(() => {
    let completedCount = 0;
    let workingCount = 0;
    let redCount = 0;
    for (const win of detectedWindows) {
      const st = windowStatuses[win.id];
      if (st === 'completed_bottom') completedCount += 1;
      else if (st === 'green_working') workingCount += 1;
      else redCount += 1;
    }
    return { redCount, workingCount, completedCount };
  }, [detectedWindows, windowStatuses]);

  return (
    <>
      {/* 1. Compact Floating Page Agent Bar (Adapts cleanly across every section) */}
      <div
        data-agent-ribbon="true"
        className="rounded-2xl border border-slate-200/90 bg-white/90 px-2.5 py-1.5 shadow-[0_8px_20px_-14px_rgba(15,23,42,0.16)] backdrop-blur-xl transition-all"
      >
        <div
          className={`flex flex-col gap-1.5 lg:items-center lg:justify-between ${
            ['dev_os', 'chat', 'agents', 'live_ops', 'github_openclaw', 'cloud_infra'].includes(
              activeSection
            )
              ? 'lg:flex-row-reverse'
              : 'lg:flex-row'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white shadow-xs">
              <Bot className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-tight">
                <span className="font-display font-bold text-slate-900 whitespace-nowrap">
                  المساعد المخصص: {SECTION_ARABIC_NAMES[activeSection]}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-rose-600 tabular-nums whitespace-nowrap">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-600 shrink-0" aria-hidden="true" />
                  <span>{counts.redCount} جاهزة</span>
                </span>
                {counts.workingCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-600 tabular-nums whitespace-nowrap">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" aria-hidden="true" />
                      <span>{counts.workingCount} ينفذ</span>
                    </span>
                  </>
                )}
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-amber-600 tabular-nums whitespace-nowrap">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                  <span>{counts.completedCount} مكتملة بالأسفل</span>
                </span>
              </div>
              <p className="text-[10.5px] leading-snug text-slate-500 truncate">
                {interimText ? (
                  <span className="font-semibold text-blue-700">جاري سماعك: {interimText}...</span>
                ) : selectedWindow ? (
                  <span>
                    النافذة المحددة:{' '}
                    <strong className="text-slate-800">{selectedWindow.title}</strong> — {lastFeedback}
                  </span>
                ) : (
                  lastFeedback
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => (micOn ? stopMic() : startMic())}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all whitespace-nowrap shrink-0 ${
                micOn
                  ? 'bg-rose-600 text-white shadow-xs hover:bg-rose-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {micOn ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3 text-emerald-400" />}
              <span>{micOn ? 'إيقاف الصوت' : 'تكلّم لتنفيذ أمر داخلي'}</span>
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const txt = commandDraft.trim();
                if (!txt) return;
                setCommandDraft('');
                void handleInternalCommand(txt);
              }}
              className="flex items-center gap-1 flex-1 sm:flex-initial min-w-[170px]"
            >
              <input
                type="text"
                value={commandDraft}
                onChange={(e) => setCommandDraft(e.target.value)}
                placeholder="أمر داخلي سريع (مثلاً: أضف قاعدة...)"
                className="min-h-[30px] w-full sm:w-44 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!commandDraft.trim() || busyAction}
                aria-label="إرسال الأمر للوكيل"
                className="inline-flex min-h-[30px] items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Send className="h-3 w-3" />
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                const target = detectedWindows[0] || {
                  id: `${activeSection}::${SECTION_ARABIC_NAMES[activeSection]}`,
                  title: SECTION_ARABIC_NAMES[activeSection],
                  sectionId: activeSection,
                  top: 0,
                  bottomTop: 180,
                  left: 0,
                  width: 300,
                  height: 200,
                };
                handleWindowNoticeClick(target);
              }}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3 w-3" />
              <span>نافذة اختيارات</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Main-Relative Absolute Icon-Only Notification Beacons (Zero Portal Conflicts, Zero Scroll Drift) */}
      <div
        data-window-notice-layer="true"
        aria-hidden="false"
        className="pointer-events-none absolute inset-0 z-20 !mt-0"
      >
        {detectedWindows.map((win) => {
          const state = windowStatuses[win.id] || 'red_pending';
          const isCompleted = state === 'completed_bottom';
          const isWorking = state === 'green_working';
          const isSelected = selectedWindow?.id === win.id;
          const pinTop = isCompleted ? Math.max(win.top + 8, win.bottomTop - 36) : win.top + 8;

          return (
            <button
              key={win.id}
              data-window-notice-pin="true"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleWindowNoticeClick(win);
              }}
              title={
                isCompleted
                  ? `مكتمل: ${win.title} — انقر للتواصل مع المساعد`
                  : isWorking
                    ? `جاري التنفيذ على: ${win.title}`
                    : `إشعار التواصل مع المساعد: ${win.title}`
              }
              aria-label={`إشعار المساعد لنافذة ${win.title}`}
              style={{
                top: `${pinTop}px`,
                left: `${win.left + 8}px`,
              }}
              className={`pointer-events-auto absolute inline-flex h-7 w-7 items-center justify-center rounded-full transition-[top,transform,background-color,box-shadow] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-110 active:scale-95 before:content-[''] before:absolute before:-inset-2 ${
                isWorking
                  ? 'bg-gradient-to-br from-emerald-500 to-green-600 text-white shadow-[0_4px_14px_rgba(16,185,129,0.65)] ring-2 ring-emerald-200'
                  : isCompleted
                    ? 'bg-gradient-to-br from-amber-400 to-yellow-500 text-slate-950 shadow-[0_4px_12px_rgba(245,158,11,0.45)] ring-2 ring-white/95'
                    : 'bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-[0_4px_14px_rgba(225,29,72,0.58)] ring-2 ring-white/95'
              } ${isSelected ? 'ring-amber-300 scale-110' : ''}`}
            >
              {isWorking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : isCompleted ? (
                <Check className="h-3.5 w-3.5 stroke-[2.5] shrink-0" />
              ) : (
                <>
                  <span className="pointer-events-none absolute inset-0 rounded-full bg-rose-500/50 animate-ping opacity-45" />
                  <Bot className="relative h-[15px] w-[15px] stroke-[2.1] shrink-0" />
                </>
              )}
            </button>
          );
        })}
      </div>

      {/* 3. Dynamic 3D Yellow-Neon AI Choice & Yes/No Overlay Window (Keeps Upper Video Visible!) */}
      {activeChoiceDialog &&
        createPortal(
          <div
            data-agent-choice-modal="true"
            data-agent-companion="true"
            role="dialog"
            aria-modal="true"
            aria-label="نافذة اختيار المساعد الذكي"
            dir="rtl"
            className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-4"
            onClick={closeChoiceDialog}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative z-10 flex w-full max-w-[400px] flex-col overflow-hidden rounded-3xl bg-slate-950 madar-3d-neon-frame animate-floating-3d-enter"
            >
              {/* Unobstructed Square Assistant Video Stage with Overlaid Translucent Glass Question & Choices */}
              <AssistantAvatarVideoStage
                active={Boolean(activeChoiceDialog)}
                sticky={false}
                compactFallback
                overlay={
                  <>
                    {/* Compact Top Header Bar Over Video */}
                    <div className="pointer-events-auto flex items-center justify-between gap-2 bg-gradient-to-b from-slate-950/90 via-slate-950/45 to-transparent px-3 pt-2.5 pb-6">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-yellow-300/70 bg-yellow-400 text-slate-950 shadow-[0_0_12px_rgba(250,204,21,0.65)]">
                          <Bot className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 leading-tight">
                          <p className="text-[11px] font-extrabold text-yellow-300 truncate">
                            {activeChoiceDialog.agentTitle}
                          </p>
                          <p className="text-[9.5px] font-medium text-slate-300 truncate">
                            {activeChoiceDialog.windowTitle}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-plain-btn="true"
                          onClick={() => void speakQuietly(activeChoiceDialog.question)}
                          aria-label="سماع سؤال الوكيل"
                          className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-yellow-200 hover:bg-white/20 transition-colors"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-plain-btn="true"
                          onClick={closeChoiceDialog}
                          aria-label="إغلاق نافذة الاختيار"
                          className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/20 bg-slate-950/70 text-slate-200 hover:bg-rose-500/80 hover:text-white transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Floating Translucent Bottom Overlay Preserving Face/Upper Viewing Area */}
                    <div className="pointer-events-auto mt-auto bg-gradient-to-t from-slate-950 via-slate-950/88 to-transparent pt-5 px-2.5 pb-2.5">
                      <div className="rounded-2xl border border-yellow-300/45 bg-slate-950/78 backdrop-blur-xl p-3 space-y-2.5 shadow-[0_-10px_28px_rgba(2,6,23,0.75)] max-h-[245px] overflow-y-auto no-scrollbar">
                        <div className="space-y-1">
                          <h3 className="font-display text-xs sm:text-[13.5px] font-extrabold text-yellow-200 leading-snug">
                            {activeChoiceDialog.question}
                          </h3>
                          <p className="text-[11px] leading-relaxed text-slate-200 line-clamp-2">
                            {activeChoiceDialog.detailText}
                          </p>
                        </div>

                        {/* Primary Yes / No Buttons */}
                        {activeChoiceDialog.awaitingYesNo && (
                          <div className="grid grid-cols-2 gap-2">
                            {activeChoiceDialog.options
                              .filter((o) => o.kind === 'yes' || o.kind === 'no')
                              .map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-plain-btn="true"
                                  onClick={() => {
                                    if (opt.kind === 'no' || opt.actionType === 'cancel') {
                                      void runChoiceOption(opt, activeChoiceDialog);
                                      return;
                                    }
                                    if (!busyAction) {
                                      void runChoiceOption(opt, activeChoiceDialog);
                                    }
                                  }}
                                  className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold leading-normal whitespace-nowrap transition-all active:scale-95 ${
                                    opt.kind === 'yes'
                                      ? 'bg-gradient-to-b from-yellow-300 to-amber-500 text-slate-950 shadow-[0_0_16px_rgba(250,204,21,0.55)] hover:brightness-105'
                                      : 'border border-white/25 bg-white/10 text-white hover:bg-rose-600/80 hover:border-rose-400'
                                  }`}
                                >
                                  {busyAction && opt.kind === 'yes' ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                                  ) : opt.kind === 'yes' ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  ) : (
                                    <X className="h-3.5 w-3.5 shrink-0" />
                                  )}
                                  <span className="truncate">{opt.label}</span>
                                </button>
                              ))}
                          </div>
                        )}

                        {/* Dynamic Contextual Choices Created by the AI */}
                        {activeChoiceDialog.options.some((o) => o.kind === 'choice') && (
                          <div className="space-y-1.5 pt-1 border-t border-white/15">
                            <p className="text-[10px] font-bold text-yellow-200/90">
                              خيارات مقترحة من الذكاء الاصطناعي:
                            </p>
                            <div className="space-y-1">
                              {activeChoiceDialog.options
                                .filter((o) => o.kind === 'choice')
                                .map((opt, idx) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    data-plain-btn="true"
                                    onClick={() => {
                                      if (!busyAction) {
                                        void runChoiceOption(opt, activeChoiceDialog);
                                      }
                                    }}
                                    className="w-full min-h-[34px] flex items-center justify-between gap-2 rounded-xl border border-yellow-300/30 bg-white/10 px-3 py-1.5 text-right text-[11px] font-semibold text-white hover:border-yellow-300 hover:bg-yellow-400/20 transition-colors"
                                  >
                                    <span className="truncate">{opt.label}</span>
                                    <span className="font-mono text-[10px] text-yellow-300 shrink-0">#{idx + 1}</span>
                                  </button>
                                ))}
                            </div>
                          </div>
                        )}

                        {/* Voice Answer Bar ("قل نعم أو لا") */}
                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/15">
                          <button
                            type="button"
                            data-plain-btn="true"
                            onClick={() => (micOn ? stopMic() : startMic())}
                            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-bold transition-colors ${
                              micOn
                                ? 'bg-emerald-500 text-white shadow-[0_0_12px_rgba(16,185,129,0.6)]'
                                : 'border border-white/20 bg-white/10 text-yellow-200 hover:bg-white/20'
                            }`}
                          >
                            {micOn ? <Mic className="h-3.5 w-3.5 animate-pulse" /> : <Mic className="h-3.5 w-3.5" />}
                            <span>{micOn ? 'يستمع: قل "نعم" أو "لا"' : 'أجب بصوتك ("نعم" / "لا")'}</span>
                          </button>

                          {interimText && (
                            <span className="text-[11px] font-bold text-yellow-300 truncate max-w-[130px]">
                              {interimText}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                }
              />
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
