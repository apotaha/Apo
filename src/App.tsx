import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  DEMO_AGENTS,
  DEMO_ARTIFACTS,
  DEMO_BROWSER_SIMULATION_FRAMES,
  DEMO_INTEGRATIONS,
  DEMO_MEMORY,
  DEMO_PROJECTS,
  DEMO_SCHEDULED_TASKS,
  DEMO_TASKS,
} from './data/demoData';
import { cloudflareClient } from './services/cloudflareClient';
import { executionEngineClient } from './services/executionEngineClient';
import { workspaceService } from './services/workspaceService';
import { resolveApiUrl, resolvePublicEndpointUrl } from './services/apiBaseUrl';
import type { TrackedUserAction } from './services/egyptianAgentGuide';
import {
  agentRulesService,
  type AgentAlertPreferences,
} from './services/agentRulesService';
import {
  agentNotificationService,
  type NotificationPermissionState,
} from './services/agentNotificationService';
import {
  buildCustomAgentWhatsAppReport,
  buildDetailedTaskWhatsAppReport,
  whatsappReportService,
} from './services/whatsappReportService';
import { privateSecretaryService } from './services/privateSecretaryService';
import type {
  AgentAlertNotification,
  AgentDecisionChoice,
  AgentRule,
  AgentTask,
  BackgroundPendingAlert,
  EngineConnectionStatus,
  IncomingWhatsAppCommand,
  IntegrationConfig,
  MemoryEntry,
  NavSectionId,
  NewTaskDraft,
  PhoneAppScreenId,
  PhoneControlSession,
  PhoneControlStep,
  ProjectItem,
  ScheduledTaskItem,
  SpecializedAgent,
  WhatsAppConfig,
  WhatsAppReportRecord,
} from './types/workspace';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { AgentCompanionOverlay } from './components/common/AgentCompanionOverlay';
import { FloatingAgentCallWindow } from './components/common/FloatingAgentCallWindow';
import { InAppAgentAssistantSystem } from './components/common/InAppAgentAssistantSystem';
import { MainControlAssistantStage } from './components/common/MainControlAssistantStage';
import { FloatingLiveSpeechOverlay } from './components/common/FloatingLiveSpeechOverlay';
import { OfflineIndicator } from './components/common/OfflineIndicator';
import { ViewErrorBoundary } from './components/common/ViewErrorBoundary';
import { ControlRoomWorkspace } from './components/workspace/ControlRoomWorkspace';
import { LiveBrowserWindow } from './components/workspace/LiveBrowserWindow';
import { AgentEventsPanel } from './components/workspace/AgentEventsPanel';
import { LiveOperationsHubView } from './components/workspace/LiveOperationsHubView';
import { ProjectFilesWindow } from './components/workspace/ProjectFilesWindow';
import { CodeDiffPane } from './components/workspace/CodeDiffPane';
import { DashboardView } from './components/dashboard/DashboardView';
import { NewTaskModal } from './components/tasks/NewTaskModal';
import { ModelStagesView } from './components/stages/ModelStagesView';
import { RulesView } from './components/rules/RulesView';
import { AgentsView } from './components/agents/AgentsView';
import { ProjectsView } from './components/projects/ProjectsView';
import { MemoryView } from './components/memory/MemoryView';
import { ScheduleView } from './components/schedule/ScheduleView';
import { ArtifactsView } from './components/artifacts/ArtifactsView';
import { SettingsView } from './components/settings/SettingsView';
import { ServiceKeysCenterView } from './components/keys/ServiceKeysCenterView';
import { CloudflareControlCenterView } from './components/cloud/CloudflareControlCenterView';
import { DeveloperOsHubView } from './components/devos/DeveloperOsHubView';
import { TelegramCenterView } from './components/telegram/TelegramCenterView';
import { GitHubOpenClawCenterView } from './components/github/GitHubOpenClawCenterView';
import { NetworkSecurityView } from './components/network/NetworkSecurityView';
import { PhoneGuardControlView } from './components/phone/PhoneGuardControlView';
import { AndroidDevicesMonitorPanel } from './components/phone/AndroidDevicesMonitorPanel';
import {
  AgentCommandHub,
  type ChatCommandSyncPayload,
  type ChatTaskPlanPayload,
  type GeneratedAppPayload,
} from './components/chat/AgentCommandHub';
import {
  speakAgentTextViaGeminiTts,
  speakEgyptianVoice,
  stopAgentTtsPlayback,
} from './services/geminiLiveAudioService';
import {
  syncOrderedCommandsWithTasks,
  upsertTaskIntoOrderedCommands,
} from './services/orderedCommandHistoryService';
import { ExecutedCommandsView } from './components/workspace/ExecutedCommandsView';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSectionId>('workspace');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newTaskModalOpen, setNewTaskModalOpen] = useState(false);
  // Admin vault token held strictly in React memory state (never localStorage/sessionStorage)
  const [adminVaultToken, setAdminVaultToken] = useState<string | null>(null);
  const [adminVaultExpiresAt, setAdminVaultExpiresAt] = useState<number | null>(null);

  const [tasks, setTasks] = useState<AgentTask[]>(DEMO_TASKS);
  const [openTaskIds, setOpenTaskIds] = useState<string[]>(['task-101', 'task-102']);
  const [activeWindowTaskId, setActiveWindowTaskId] = useState<string>('task-101');

  const [agents, setAgents] = useState<SpecializedAgent[]>(DEMO_AGENTS);
  const [selectedAgent, setSelectedAgent] = useState<SpecializedAgent | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>(DEMO_PROJECTS);
  const [memoryEntries, setMemoryEntries] = useState<MemoryEntry[]>(DEMO_MEMORY);
  const [scheduledTasks, setScheduledTasks] =
    useState<ScheduledTaskItem[]>(DEMO_SCHEDULED_TASKS);
  const [artifacts, setArtifacts] = useState(DEMO_ARTIFACTS);
  const [integrations, setIntegrations] =
    useState<IntegrationConfig[]>(DEMO_INTEGRATIONS);

  const [engineStatus, setEngineStatus] =
    useState<EngineConnectionStatus>('disconnected');
  const [wsEndpoint, setWsEndpoint] = useState('');
  const [demoPlaying, setDemoPlaying] = useState(false);
  const [demoFrameIndex, setDemoFrameIndex] = useState(0);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [userActionLog, setUserActionLog] = useState<TrackedUserAction[]>([]);
  const [agentRules, setAgentRules] = useState<AgentRule[]>(() =>
    agentRulesService.loadRules()
  );
  const [alertPrefs, setAlertPrefs] = useState<AgentAlertPreferences>(() =>
    agentRulesService.loadAlertPreferences()
  );
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionState>(() =>
      agentNotificationService.getPermissionStatus()
    );
  const [floatingAlert, setFloatingAlert] = useState<AgentAlertNotification | null>(
    null
  );
  const [whatsAppConfig, setWhatsAppConfig] = useState<WhatsAppConfig>(() =>
    whatsappReportService.loadConfig()
  );
  const [whatsAppOutbox, setWhatsAppOutbox] = useState<WhatsAppReportRecord[]>(() =>
    whatsappReportService.loadOutbox()
  );
  const [latestWhatsAppReport, setLatestWhatsAppReport] =
    useState<WhatsAppReportRecord | null>(null);
  const [whatsAppServerReady, setWhatsAppServerReady] = useState(false);
  const [agentVoiceEnabled, setAgentVoiceEnabled] = useState(true);
  const [incomingWhatsAppCommands, setIncomingWhatsAppCommands] = useState<
    IncomingWhatsAppCommand[]
  >([]);
  const [openCallRequested, setOpenCallRequested] = useState(false);
  const [phoneSession, setPhoneSession] = useState<PhoneControlSession>({
    id: 'phone-idle',
    commandText: '',
    targetApp: 'home',
    steps: [],
    currentStepIndex: 0,
    status: 'idle',
    cursorX: 50,
    cursorY: 50,
    isTapping: false,
    tapId: 0,
    scrollOffset: 0,
    typedPreview: '',
    downloadProgress: 0,
    autoContinueWithoutPause: true,
    askOnImportantDecisions: true,
  });
  const [continuousPhoneExecution, setContinuousPhoneExecution] = useState(true);
  const [askOnImportantDecisions, setAskOnImportantDecisions] = useState(true);
  const [alwaysFloatingWindow, setAlwaysFloatingWindow] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = window.localStorage.getItem('madar_always_floating_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const clickCounterRef = useRef(1);
  const continuousPhoneExecutionRef = useRef(continuousPhoneExecution);
  continuousPhoneExecutionRef.current = continuousPhoneExecution;
  const askOnImportantDecisionsRef = useRef(askOnImportantDecisions);
  askOnImportantDecisionsRef.current = askOnImportantDecisions;
  const alwaysFloatingWindowRef = useRef(alwaysFloatingWindow);
  alwaysFloatingWindowRef.current = alwaysFloatingWindow;
  const processedWaIdsRef = useRef<Set<string>>(new Set());
  const alertPrefsRef = useRef(alertPrefs);
  alertPrefsRef.current = alertPrefs;
  const agentRulesRef = useRef(agentRules);
  agentRulesRef.current = agentRules;
  const whatsAppConfigRef = useRef(whatsAppConfig);
  whatsAppConfigRef.current = whatsAppConfig;
  const whatsAppOutboxRef = useRef(whatsAppOutbox);
  whatsAppOutboxRef.current = whatsAppOutbox;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const activeTaskIdRef = useRef(activeWindowTaskId);
  activeTaskIdRef.current = activeWindowTaskId;
  const agentVoiceEnabledRef = useRef(agentVoiceEnabled);
  agentVoiceEnabledRef.current = agentVoiceEnabled;
  const floatingAlertRef = useRef(floatingAlert);
  floatingAlertRef.current = floatingAlert;

  const activeRulesCount = useMemo(
    () => agentRules.filter((r) => r.enabled && r.isPrimaryReference).length,
    [agentRules]
  );

  const handleDispatchWhatsAppReport = useCallback(
    async (
      task: AgentTask,
      summary?: string,
      eventKind: 'decision_required' | 'task_completed' | 'manual_report' = 'decision_required'
    ) => {
      const draft = buildDetailedTaskWhatsAppReport(
        task,
        whatsAppConfigRef.current,
        summary
      );
      const result = await whatsappReportService.dispatchReport(
        draft,
        whatsAppConfigRef.current,
        eventKind
      );
      setLatestWhatsAppReport(result);
      setWhatsAppOutbox((prev) => [result, ...prev].slice(0, 20));
      if (
        result.status === 'sent_from_agent_server' ||
        result.status === 'sent_via_gateway'
      ) {
        setWhatsAppServerReady(true);
        setNoticeBanner(result.gatewayMessage ?? 'أرسل الوكيل التقرير تلقائياً إلى واتساب.');
      }
    },
    []
  );

  const handleDispatchCustomWhatsAppReport = useCallback(
    async (options: {
      taskId?: string;
      title: string;
      eventSummary: string;
      userPrompt?: string;
      replyText: string;
      links?: Array<{ label: string; url: string; explanation: string }>;
      eventKind?: 'decision_required' | 'task_completed' | 'manual_report';
    }) => {
      const draft = buildCustomAgentWhatsAppReport({
        config: whatsAppConfigRef.current,
        taskId: options.taskId,
        title: options.title,
        eventSummary: options.eventSummary,
        userPrompt: options.userPrompt,
        replyText: options.replyText,
        links: options.links,
      });
      const result = await whatsappReportService.dispatchReport(
        draft,
        whatsAppConfigRef.current,
        options.eventKind ?? 'task_completed'
      );
      setLatestWhatsAppReport(result);
      setWhatsAppOutbox((prev) => [result, ...prev].slice(0, 20));
      if (
        result.status === 'sent_from_agent_server' ||
        result.status === 'sent_via_gateway'
      ) {
        setWhatsAppServerReady(true);
        setNoticeBanner(result.gatewayMessage ?? 'أرسل الوكيل النتيجة تلقائياً إلى واتساب.');
      }
    },
    []
  );

  const handleFlushPendingWhatsApp = useCallback(async (): Promise<number> => {
    const status = await whatsappReportService.fetchServerStatus();
    const ready =
      status.anyProviderConfigured ||
      Boolean(whatsAppConfigRef.current.gatewayWebhookUrl.trim());
    setWhatsAppServerReady(ready);
    if (!ready) return 0;

    const current = whatsAppOutboxRef.current;
    let sentCount = 0;
    const updatedOutbox: WhatsAppReportRecord[] = [];
    for (const item of current) {
      if (
        item.status === 'sent_from_agent_server' ||
        item.status === 'sent_via_gateway'
      ) {
        updatedOutbox.push(item);
        continue;
      }
      const res = await whatsappReportService.dispatchReport(
        item,
        whatsAppConfigRef.current,
        'task_completed'
      );
      if (
        res.status === 'sent_from_agent_server' ||
        res.status === 'sent_via_gateway'
      ) {
        sentCount += 1;
      }
      updatedOutbox.push(res);
    }
    if (sentCount > 0) {
      setWhatsAppOutbox(updatedOutbox);
      setNoticeBanner(`أرسل الوكيل ${sentCount} رسائل معلّقة تلقائياً إلى واتساب.`);
    }
    return sentCount;
  }, []);

  const triggerAgentFloatingAlert = useCallback(
    (
      payload: Omit<AgentAlertNotification, 'id' | 'timestamp'>,
      options?: { skipAutoWhatsApp?: boolean; overrideTask?: AgentTask }
    ) => {
      const nowTime = new Date().toTimeString().slice(0, 8);
      const fullAlert: AgentAlertNotification = {
        ...payload,
        id: `alert-${Date.now()}`,
        timestamp: nowTime,
      };
      setFloatingAlert(fullAlert);
      agentNotificationService.triggerPhoneVibration(
        payload.requiresDecision ? 'decision_urgent' : 'command_start'
      );
      void agentNotificationService.dispatchPhoneSurfaceNotification(
        fullAlert,
        alertPrefsRef.current
      );
      if (agentNotificationService.getPermissionStatus() === 'granted') {
        void agentNotificationService.pinForegroundNotification(fullAlert.title);
      }
      if (agentNotificationService.isFloatingPiPOpen()) {
        void agentNotificationService.openFloatingPiPWindow(fullAlert, {
          onApprove: () => setFloatingAlert(null),
          onReject: () => setFloatingAlert(null),
          onFocusMainApp: () => setActiveSection('phone_guard'),
        });
      }

      if (agentVoiceEnabledRef.current) {
        void speakAgentTextViaGeminiTts(
          payload.egyptianMessage,
          true,
          'egyptian_female',
          { priority: 'popup' }
        );
      }

      if (options?.skipAutoWhatsApp) return;

      const cfg = whatsAppConfigRef.current;
      const shouldPrepareWhatsApp =
        (payload.kind === 'task_completed' && cfg.autoPrepareOnTaskComplete) ||
        (payload.kind !== 'task_completed' && cfg.autoPrepareOnAlert);

      if (shouldPrepareWhatsApp) {
        const targetTask =
          options?.overrideTask ??
          tasksRef.current.find((t) => t.id === (payload.taskId ?? activeTaskIdRef.current)) ??
          tasksRef.current[0];
        if (targetTask) {
          void handleDispatchWhatsAppReport(
            targetTask,
            payload.title,
            payload.kind === 'task_completed' ? 'task_completed' : 'decision_required'
          );
        }
      }
    },
    [handleDispatchWhatsAppReport]
  );

  const handleBrowseAndOpenSite = useCallback(
    async (siteTarget: string, wantsLogin = false) => {
      const cleanTarget = siteTarget.trim();
      if (!cleanTarget) return;
      const nowTime = new Date().toTimeString().slice(0, 8);
      const targetTaskId = activeTaskIdRef.current || tasksRef.current[0]?.id;

      setNoticeBanner(`جاري البحث وفتح "${cleanTarget}" في المتصفح الحي...`);
      setActiveSection('workspace');

      try {
        const res = await fetch(resolveApiUrl('/api/web/browse'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            queryOrUrl: cleanTarget,
            wantsLogin,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          url?: string;
          title?: string;
          summary?: string;
          links?: Array<{ label: string; url: string }>;
          requiresLogin?: boolean;
          stopReason?: string | null;
        };

        const finalUrl = data.url || cleanTarget;
        const pageTitle = data.title || cleanTarget;
        const stopped = Boolean(data.requiresLogin || data.stopReason || !res.ok || !data.ok);
        const stopMessage =
          data.stopReason ||
          data.error ||
          'وصل الوكيل لبوابة تسجيل دخول أو تحقق وتوقف لاستشارتك بأمان.';

        if (targetTaskId) {
          setTasks((prev) =>
            prev.map((t) =>
              t.id === targetTaskId
                ? {
                    ...t,
                    status: stopped ? 'paused' : t.status,
                    previewResultUrl: finalUrl,
                    previewResultSummary: data.summary || stopMessage,
                    browserSession: {
                      ...t.browserSession,
                      currentUrl: finalUrl,
                      pageTitle,
                      sessionState: stopped ? 'paused' : 'connected',
                      previewHeadings: [pageTitle],
                      previewDescription: data.summary || stopMessage,
                      actionEvents: [
                        {
                          id: `browse-${Date.now()}`,
                          timestamp: nowTime,
                          type: 'navigate' as const,
                          label: stopped
                            ? `توقف عند بوابة دخول: ${pageTitle}`
                            : `فتح موقع: ${pageTitle}`,
                          detail: stopped ? stopMessage : finalUrl,
                          status: (stopped ? 'pending' : 'done') as 'pending' | 'done',
                        },
                        ...t.browserSession.actionEvents.slice(0, 14),
                      ],
                    },
                  }
                : t
            )
          );
        }

        if (stopped) {
          // Escalate simultaneously to BOTH Floating Call Window and WhatsApp
          triggerAgentFloatingAlert(
            {
              kind: 'agent_needs_user',
              title: `توقف الوكيل في: ${pageTitle}`,
              egyptianMessage: `يا فندم أنا فتحت "${pageTitle}" ووقفت عند الخطوة دي: ${stopMessage}. بعتلك على واتسابك والنافذة العائمة عشان تديني الإذن أو تكمّل تسجيل الدخول بنفسك.`,
              detail: `${stopMessage}\nالرابط: ${finalUrl}`,
              taskId: targetTaskId,
              taskTitle: pageTitle,
              requiresDecision: true,
              decisionStatus: 'pending',
            },
            { skipAutoWhatsApp: true }
          );

          void handleDispatchCustomWhatsAppReport({
            taskId: targetTaskId,
            title: `تنبيه عاجل — توقف الوكيل في ${pageTitle}`,
            eventSummary: 'توقف عند تسجيل الدخول / نقطة تحقق',
            userPrompt: cleanTarget,
            replyText: stopMessage,
            links: [
              {
                label: pageTitle,
                url: finalUrl,
                explanation: stopMessage,
              },
              ...(data.links ?? []).slice(0, 3).map((l) => ({
                label: l.label,
                url: l.url,
                explanation: 'رابط فرعي داخل الصفحة',
              })),
            ],
            eventKind: 'decision_required',
          });
        } else {
          setNoticeBanner(`تم فتح "${pageTitle}" في المتصفح الحي بنجاح.`);
          void handleDispatchCustomWhatsAppReport({
            taskId: targetTaskId,
            title: `تم فتح الموقع: ${pageTitle}`,
            eventSummary: 'استعراض موقع ويب بنجاح',
            userPrompt: cleanTarget,
            replyText: data.summary || `تم فتح ${finalUrl} بنجاح.`,
            links: [
              {
                label: pageTitle,
                url: finalUrl,
                explanation: 'الرابط المفتوح في المتصفح الحي',
              },
              ...(data.links ?? []).slice(0, 4).map((l) => ({
                label: l.label,
                url: l.url,
                explanation: 'رابط مستخرج من الصفحة',
              })),
            ],
            eventKind: 'task_completed',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر فتح الموقع.';
        triggerAgentFloatingAlert(
          {
            kind: 'agent_needs_user',
            title: `تعذر إكمال فتح: ${cleanTarget}`,
            egyptianMessage: `واجهت مشكلة وأنا بفتح "${cleanTarget}": ${msg}. تحب نعيد المحاولة ولا تفتحه يدوياً؟`,
            detail: msg,
            taskId: targetTaskId,
            requiresDecision: true,
            decisionStatus: 'pending',
          },
          { skipAutoWhatsApp: true }
        );
        void handleDispatchCustomWhatsAppReport({
          taskId: targetTaskId,
          title: `توقف عند فتح: ${cleanTarget}`,
          eventSummary: 'مشكلة اتصال أو وصول للموقع',
          userPrompt: cleanTarget,
          replyText: msg,
          eventKind: 'decision_required',
        });
      }
    },
    [handleDispatchCustomWhatsAppReport, triggerAgentFloatingAlert]
  );

  const applyIncomingWhatsAppCommands = useCallback(
    (items: IncomingWhatsAppCommand[]) => {
      if (!Array.isArray(items) || items.length === 0) return;
      setIncomingWhatsAppCommands(items);

      for (const cmd of [...items].reverse()) {
        if (processedWaIdsRef.current.has(cmd.id)) continue;
        processedWaIdsRef.current.add(cmd.id);

        if (cmd.intent === 'approve') {
          const pendingAlert = floatingAlertRef.current;
          const targetId = pendingAlert?.taskId || activeTaskIdRef.current;
          if (targetId) {
            setTasks((prev) =>
              prev.map((t) =>
                t.id === targetId ? { ...t, status: 'active' } : t
              )
            );
          }
          setFloatingAlert(null);
          setNoticeBanner(`تم تنفيذ موافقتك الواردة من واتساب: "${cmd.text}" ✅`);
        } else if (cmd.intent === 'reject') {
          const pendingAlert = floatingAlertRef.current;
          const targetId = pendingAlert?.taskId || activeTaskIdRef.current;
          if (targetId) {
            setTasks((prev) =>
              prev.map((t) =>
                t.id === targetId ? { ...t, status: 'paused' } : t
              )
            );
          }
          setFloatingAlert(null);
          setNoticeBanner(`تم تنفيذ إيقاف الخطوة بناءً على ردك من واتساب: "${cmd.text}"`);
        } else if (cmd.intent === 'open_site' && (cmd.targetUrl || cmd.text)) {
          void handleBrowseAndOpenSite(cmd.targetUrl || cmd.text, true);
        } else {
          setNoticeBanner(`فهم الوكيل ردك على واتساب (${cmd.understoodSummary})`);
          if (alwaysFloatingWindowRef.current) {
            triggerAgentFloatingAlert(
              {
                kind: 'task_completed',
                title: `أمر مستلم عبر واتساب (${cmd.from})`,
                egyptianMessage: `يا فندم نفذتلك الأمر اللي بعته على واتساب: "${cmd.text}". ${cmd.understoodSummary}`,
                detail: cmd.understoodSummary,
                requiresDecision: false,
              },
              { skipAutoWhatsApp: true }
            );
          }
        }
      }
    },
    [handleBrowseAndOpenSite, triggerAgentFloatingAlert]
  );

  const handleRefreshIncomingWhatsApp = useCallback(async () => {
    try {
      const [waRes, alertsRes] = await Promise.all([
        fetch(resolveApiUrl('/api/whatsapp/incoming')),
        fetch(resolveApiUrl('/api/system/pending-alerts?consume=1')),
      ]);
      if (waRes.ok) {
        const data = (await waRes.json()) as {
          ok?: boolean;
          commands?: IncomingWhatsAppCommand[];
        };
        if (data.ok && data.commands) {
          applyIncomingWhatsAppCommands(data.commands);
        }
      }
      if (alertsRes.ok) {
        const alertsData = (await alertsRes.json()) as {
          ok?: boolean;
          alerts?: BackgroundPendingAlert[];
        };
        if (alertsData.ok && Array.isArray(alertsData.alerts) && alertsData.alerts.length > 0) {
          const newest = alertsData.alerts[0];
          triggerAgentFloatingAlert(
            {
              kind: 'task_completed',
              title: newest.title,
              egyptianMessage: newest.body,
              detail: newest.commandText ? `الأمر المنفّذ في الخلفية: ${newest.commandText}` : newest.body,
              requiresDecision: false,
            },
            { skipAutoWhatsApp: true }
          );
        }
      }
    } catch {
      // Ignore background poll error
    }
  }, [applyIncomingWhatsAppCommands, triggerAgentFloatingAlert]);

  const handleSimulateIncomingWhatsApp = useCallback(
    async (text: string) => {
      const res = await fetch(resolveApiUrl('/api/whatsapp/webhook'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: whatsAppConfigRef.current.phoneNumber,
          text,
          activeTaskTitle:
            tasksRef.current.find((t) => t.id === activeTaskIdRef.current)?.title ||
            'المهمة الحالية',
        }),
      });
      if (res.ok) {
        await handleRefreshIncomingWhatsApp();
      }
    },
    [handleRefreshIncomingWhatsApp]
  );

  const handleCreateTaskFromChat = useCallback(
    (
      plan: ChatTaskPlanPayload,
      originalPrompt: string,
      requiresDecision: boolean,
      decisionQuestion?: string
    ): string => {
      const id = `task-${Date.now()}`;
      const nowTime = new Date().toTimeString().slice(0, 8);
      const chosenProject = projects[0];
      const chosenAgent =
        agents.find((a) =>
          plan.agentSpecialty
            ? a.specialty.includes(plan.agentSpecialty) || a.name.includes(plan.agentSpecialty)
            : false
        ) ?? agents[0];

      const steps = (plan.steps && plan.steps.length > 0
        ? plan.steps
        : ['تحليل المتطلبات', 'إعداد خطة التنفيذ', 'تنفيذ المخرجات', 'المراجعة النهائية']
      ).map((st, idx) => ({
        id: `step-${id}-${idx}`,
        title: st,
        status: (idx === 0 ? 'current' : 'remaining') as 'current' | 'remaining',
      }));

      const newTask: AgentTask = {
        id,
        title: plan.title,
        arabicPrompt: originalPrompt,
        projectId: chosenProject?.id ?? 'proj-1',
        projectName: chosenProject?.name ?? 'مساحة العمل',
        agentId: chosenAgent?.id ?? 'agent-1',
        agentName: chosenAgent?.name ?? 'الوكيل المنسّق',
        status: requiresDecision ? 'paused' : 'active',
        progress: 20,
        createdAt: 'الآن',
        startedAt: nowTime,
        durationLabel: 'جاري الآن',
        updatedAt: 'الآن',
        executionMode: 'cloud_sandbox',
        isDemo: false,
        steps,
        warningsAndErrors: requiresDecision && decisionQuestion
          ? [
              {
                id: `dec-${id}`,
                level: 'warn',
                message: decisionQuestion,
                timestamp: nowTime,
              },
            ]
          : [],
        browserSession: {
          currentUrl: 'https://workspace.agent.local/task-plan',
          pageTitle: plan.title,
          viewportMode: typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop',
          sessionState: requiresDecision ? 'paused' : 'working',
          tabs: [
            {
              id: `tab-${id}`,
              title: plan.title,
              url: 'https://workspace.agent.local/task-plan',
              active: true,
            },
          ],
          canGoBack: false,
          canGoForward: false,
          scrollYPercent: 0,
          activePageId: 'search_home',
          cursor: { xPercent: 50, yPercent: 40, visible: false, clicking: false, clickId: 0 },
          typedInputs: {},
          activeTypingField: null,
          previewHeadings: [plan.title],
          previewDescription: originalPrompt,
          actionEvents: [
            {
              id: `ev-${id}`,
              timestamp: nowTime,
              type: 'create_project',
              label: 'تحويل المحادثة إلى مهمة',
              detail: `تم إنشاء مهمة "${plan.title}" من المحادثة الشاملة`,
              status: 'done',
            },
          ],
        },
        terminalLogs: [
          {
            id: `log-${id}`,
            timestamp: nowTime,
            level: 'info',
            text: `تم إنشاء المهمة من المحادثة: ${plan.title}`,
          },
        ],
        fileTree: [],
        codeChanges: [],
        previewResultUrl: 'https://workspace.agent.local/task-plan',
        previewResultSummary: originalPrompt,
      };

      setTasks((prev) => [newTask, ...prev]);
      setOpenTaskIds((prev) => [id, ...prev]);
      setActiveWindowTaskId(id);
      upsertTaskIntoOrderedCommands(newTask, 'command_hub');

      if (!requiresDecision) {
        triggerAgentFloatingAlert(
          {
            kind: 'task_completed',
            title: `تم إنشاء خطة ومهمة: ${plan.title}`,
            egyptianMessage: `جهزتلك مهمة "${plan.title}" في غرفة التحكم وبعتلك تفاصيلها تلقائياً على الواتساب.`,
            detail: originalPrompt,
            taskId: id,
            taskTitle: plan.title,
            requiresDecision: false,
          },
          { overrideTask: newTask }
        );
      }
      return id;
    },
    [projects, agents, triggerAgentFloatingAlert]
  );

  const handleScheduleTaskFromChat = useCallback(
    (
      plan: ChatTaskPlanPayload,
      originalPrompt: string,
      scheduledDate: string,
      scheduledTime: string
    ): { taskId: string; scheduleId: string } => {
      const chosenProject = projects[0];
      const chosenAgent =
        agents.find((a) =>
          plan.agentSpecialty
            ? a.specialty.includes(plan.agentSpecialty) || a.name.includes(plan.agentSpecialty)
            : false
        ) ?? agents[0];

      const scheduleItem = workspaceService.createScheduledTask({
        title: plan.title,
        arabicPrompt: originalPrompt,
        projectId: chosenProject?.id ?? 'proj-1',
        projectName: chosenProject?.name ?? 'مساحة العمل',
        agentId: chosenAgent?.id ?? 'agent-1',
        agentName: chosenAgent?.name ?? 'الوكيل المنسّق',
        recurrence: 'once',
        date: scheduledDate,
        time: scheduledTime,
        timezone: 'Africa/Cairo',
        enabled: true,
      });
      setScheduledTasks((prev) => [scheduleItem, ...prev]);

      const scheduledTask = workspaceService.buildTaskFromDraft(
        {
          title: plan.title,
          arabicPrompt: originalPrompt,
          projectId: chosenProject?.id ?? 'proj-1',
          agentId: chosenAgent?.id ?? 'agent-1',
          executionMode: 'cloud_sandbox',
          scheduleNow: true,
          scheduledDate,
          scheduledTime,
          timezone: 'Africa/Cairo',
        },
        chosenProject,
        chosenAgent
      );
      setTasks((prev) => [scheduledTask, ...prev]);
      upsertTaskIntoOrderedCommands(scheduledTask, 'command_hub');
      setNoticeBanner(`تمت جدولة المهمة "${plan.title}" ليوم ${scheduledDate} الساعة ${scheduledTime}.`);
      return { taskId: scheduledTask.id, scheduleId: scheduleItem.id };
    },
    [projects, agents]
  );

  const handleBuildAppFromChat = useCallback(
    (app: GeneratedAppPayload, originalPrompt: string): string => {
      const id = `app-${Date.now()}`;
      const nowTime = new Date().toTimeString().slice(0, 8);
      const chosenProject = projects[0];
      const webAgent =
        agents.find((a) => a.codeName.toLowerCase().includes('web')) ?? agents[0];

      const mapLang = (raw: string): 'typescript' | 'tsx' | 'json' | 'css' | 'markdown' => {
        const l = raw.toLowerCase();
        if (l.includes('tsx')) return 'tsx';
        if (l.includes('json')) return 'json';
        if (l.includes('css')) return 'css';
        if (l.includes('md')) return 'markdown';
        return 'typescript';
      };

      const generatedFiles =
        app.files && app.files.length > 0
          ? app.files
          : [
              {
                path: 'index.html',
                language: 'html',
                content: app.previewHtml,
              },
            ];

      const newTask: AgentTask = {
        id,
        title: `بناء: ${app.appTitle}`,
        arabicPrompt: originalPrompt,
        projectId: chosenProject?.id ?? 'proj-1',
        projectName: app.appTitle,
        agentId: webAgent?.id ?? 'agent-2',
        agentName: webAgent?.name ?? 'وكيل تطوير الويب',
        status: 'completed',
        progress: 100,
        createdAt: 'الآن',
        startedAt: nowTime,
        durationLabel: 'اكتمل الآن',
        updatedAt: 'الآن',
        executionMode: 'cloud_sandbox',
        isDemo: false,
        steps: [
          { id: `${id}-s1`, title: 'تحليل فكرة التطبيق وتصميم الواجهة', status: 'completed' },
          { id: `${id}-s2`, title: 'توليد الأكواد والملفات الكاملة', status: 'completed' },
          { id: `${id}-s3`, title: 'تجهيز المعاينة الحية داخل المتصفح', status: 'completed' },
        ],
        warningsAndErrors: [],
        browserSession: {
          currentUrl: `https://preview.local/${encodeURIComponent(app.appTitle)}`,
          pageTitle: app.appTitle,
          viewportMode: typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop',
          sessionState: 'connected',
          tabs: [
            {
              id: `tab-${id}`,
              title: app.appTitle,
              url: `https://preview.local/${encodeURIComponent(app.appTitle)}`,
              active: true,
            },
          ],
          canGoBack: false,
          canGoForward: false,
          scrollYPercent: 0,
          activePageId: 'search_home',
          cursor: { xPercent: 50, yPercent: 45, visible: false, clicking: false, clickId: 0 },
          typedInputs: {},
          activeTypingField: null,
          previewHeadings: [app.appTitle],
          previewDescription: app.summary,
          generatedPreviewHtml: app.previewHtml,
          actionEvents: [
            {
              id: `ev-${id}`,
              timestamp: nowTime,
              type: 'save_results',
              label: 'اكتمال بناء التطبيق والمعاينة الحية',
              detail: app.summary,
              status: 'done',
            },
          ],
        },
        terminalLogs: [
          {
            id: `log-${id}-1`,
            timestamp: nowTime,
            level: 'cmd',
            text: `build-app --title "${app.appTitle}"`,
          },
          {
            id: `log-${id}-2`,
            timestamp: nowTime,
            level: 'success',
            text: `تم بناء ${generatedFiles.length} ملفات وتجهيز المعاينة الحية للتطبيق بنجاح.`,
          },
        ],
        fileTree: generatedFiles.map((f, idx) => ({
          id: `ft-${id}-${idx}`,
          name: f.path.split('/').pop() || f.path,
          path: f.path,
          kind: 'file',
          language: mapLang(f.language),
          status: 'added',
        })),
        codeChanges: generatedFiles.map((f) => {
          const lines = f.content.split('\n');
          return {
            path: f.path,
            language: mapLang(f.language),
            changeType: 'added',
            additions: lines.length,
            deletions: 0,
            content: f.content,
            diffSummary: `ملف مولّد لتطبيق ${app.appTitle}`,
            diffLines: lines.slice(0, 80).map((line, i) => ({
              type: 'add',
              lineNumber: String(i + 1),
              content: line,
            })),
          };
        }),
        previewResultUrl: resolvePublicEndpointUrl(`/?app=${encodeURIComponent(app.appTitle)}`),
        previewResultSummary: app.summary,
      };

      setTasks((prev) => [newTask, ...prev]);
      setOpenTaskIds((prev) => [id, ...prev]);
      setActiveWindowTaskId(id);
      upsertTaskIntoOrderedCommands(newTask, 'command_hub');

      triggerAgentFloatingAlert(
        {
          kind: 'task_completed',
          title: `تم بناء التطبيق بالكامل: ${app.appTitle}`,
          egyptianMessage: `تم بحمد الله بناء "${app.appTitle}" وتجهيز كل الأكواد والمعاينة الحية داخل المتصفح المباشر!`,
          detail: app.summary,
          taskId: id,
          taskTitle: `بناء: ${app.appTitle}`,
          requiresDecision: false,
        },
        { overrideTask: newTask }
      );

      return id;
    },
    [projects, agents, triggerAgentFloatingAlert]
  );

  useEffect(() => {
    void agentNotificationService.registerServiceWorker();
    setNotificationPermission(agentNotificationService.getPermissionStatus());

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const assistantParam = params.get('assistant');
      if (assistantParam === 'call') {
        setOpenCallRequested(true);
      } else if (assistantParam === 'floating') {
        setActiveSection('phone_guard');
        setOpenCallRequested(true);
      }
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const onSwMessage = (ev: MessageEvent) => {
        const data = ev.data as {
          type?: string;
          action?: string;
          taskId?: string;
        } | undefined;
        if (data?.type === 'AGENT_NOTIFICATION_ACTION') {
          if (data.action === 'open_call') {
            setOpenCallRequested(true);
          }
          if (data.taskId) {
            setActiveWindowTaskId(data.taskId);
            setActiveSection('workspace');
          }
        }
      };
      navigator.serviceWorker.addEventListener('message', onSwMessage);
      return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
    return undefined;
  }, []);

  const handleStartPhoneCommand = useCallback(
    async (commandText: string, suggestedReply?: string) => {
      const clean = commandText.trim();
      if (!clean) return;

      const isContinuous = continuousPhoneExecutionRef.current;
      const askImportant = askOnImportantDecisionsRef.current;
      agentNotificationService.triggerPhoneVibration('command_start');
      setActiveSection('phone_guard');
      setNoticeBanner(
        isContinuous && askImportant
          ? `بدأ المساعد تنفيذ "${clean}" بالصلاحيات الكاملة والاستمرار بدون توقف — وسيسألك عند أي قرار مهم...`
          : isContinuous
            ? `بدأ المساعد تنفيذ "${clean}" بالتحكم المتواصل بدون توقف...`
            : `بدأ المساعد تنفيذ "${clean}" بالتحكم البشري مع التوقف قبل أي إرسال أو تنزيل...`
      );

      if (alwaysFloatingWindowRef.current) {
        triggerAgentFloatingAlert(
          {
            kind: 'task_completed',
            title: `جاري تنفيذ طلبك: ${clean.slice(0, 48)}`,
            egyptianMessage: `حاضر يا فندم، بدأت تنفيذ "${clean}" دلوقتي وبعتلك المتابعة على النافذة العائمة وواتساب.`,
            detail: clean,
            taskTitle: clean,
            requiresDecision: false,
          },
          { skipAutoWhatsApp: true }
        );
      }

      try {
        const res = await fetch(resolveApiUrl('/api/phone/plan-action'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            command: clean,
            suggestedReply,
            continuousExecution: isContinuous,
            askOnImportantDecisions: askImportant,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          targetApp?: PhoneAppScreenId;
          downloadFileName?: string;
          pendingApprovalMessage?: string;
          steps?: PhoneControlStep[];
        };

        const rawSteps: PhoneControlStep[] =
          data.steps && data.steps.length > 0
            ? data.steps
            : [
                {
                  id: `ps-${Date.now()}-1`,
                  screen: 'home',
                  actionType: 'tap',
                  label: 'فتح التطبيق المطلوب',
                  detail: clean,
                  xPercent: 50,
                  yPercent: 45,
                },
                {
                  id: `ps-${Date.now()}-2`,
                  screen: data.targetApp ?? 'home',
                  actionType: isContinuous && !askImportant ? 'tap' : 'wait_approval',
                  label:
                    isContinuous && !askImportant
                      ? 'تنفيذ ومتابعة الخطوة حتى الاكتمال'
                      : 'التوقف قبل القرار المهم للاستئذان',
                  detail:
                    isContinuous && !askImportant
                      ? 'تمت متابعة التنفيذ حتى الاكتمال بدون توقف.'
                      : data.pendingApprovalMessage ||
                        'وصلت لقرار مهم — هل تأمرني بالمتابعة وتنفيذه الآن يا فندم؟',
                  xPercent: 50,
                  yPercent: 75,
                  requiresUserApproval: askImportant || !isContinuous,
                },
              ];

        const steps =
          isContinuous && !askImportant
            ? rawSteps.map((s) => ({
                ...s,
                actionType: s.actionType === 'wait_approval' ? ('tap' as const) : s.actionType,
                requiresUserApproval: false,
              }))
            : rawSteps;

        const first = steps[0];
        setPhoneSession({
          id: `psess-${Date.now()}`,
          commandText: clean,
          targetApp: first.screen || data.targetApp || 'home',
          steps,
          currentStepIndex: 0,
          status: 'running',
          cursorX: first.xPercent,
          cursorY: first.yPercent,
          isTapping: first.actionType === 'tap',
          tapId: 1,
          scrollOffset: first.actionType === 'scroll' ? 28 : 0,
          typedPreview: first.typedText || '',
          pendingApprovalMessage: data.pendingApprovalMessage,
          downloadProgress: first.actionType === 'download' ? 35 : 0,
          downloadFileName: data.downloadFileName,
          autoContinueWithoutPause: isContinuous && !askImportant,
          askOnImportantDecisions: askImportant,
        });

        if (activeTaskIdRef.current) {
          executionEngineClient.sendTerminalCommand(activeTaskIdRef.current, `[PHONE-BRIDGE] ${clean}`);
        }
      } catch {
        setNoticeBanner('تعذر تخطيط أمر التحكم بالهاتف الآن.');
      }
    },
    [triggerAgentFloatingAlert]
  );

  const handleApprovePhoneAction = useCallback(() => {
    setPhoneSession((prev) => {
      if (prev.steps.length === 0) return prev;
      const nextIdx = Math.min(prev.currentStepIndex + 1, prev.steps.length - 1);
      const isLast = prev.currentStepIndex >= prev.steps.length - 1;
      const nextStep = prev.steps[nextIdx];
      return {
        ...prev,
        currentStepIndex: nextIdx,
        status: isLast ? 'completed' : 'running',
        targetApp: nextStep.screen,
        cursorX: nextStep.xPercent,
        cursorY: nextStep.yPercent,
        isTapping: true,
        tapId: prev.tapId + 1,
        downloadProgress:
          prev.targetApp === 'downloads' || prev.targetApp === 'play_store'
            ? 100
            : prev.downloadProgress,
      };
    });
    setNoticeBanner('تمت موافقة العميد وتنفيذ الخطوة النهائية على الهاتف بنجاح.');
  }, []);

  const handleRejectPhoneAction = useCallback(() => {
    setPhoneSession((prev) => ({
      ...prev,
      status: 'paused',
      isTapping: false,
    }));
    setNoticeBanner('تم إيقاف الإجراء وعدم إرسال أو تنزيل أي شيء.');
  }, []);

  const handleResetPhoneSession = useCallback(() => {
    setPhoneSession({
      id: 'phone-idle',
      commandText: '',
      targetApp: 'home',
      steps: [],
      currentStepIndex: 0,
      status: 'idle',
      cursorX: 50,
      cursorY: 50,
      isTapping: false,
      tapId: 0,
      scrollOffset: 0,
      typedPreview: '',
      downloadProgress: 0,
      autoContinueWithoutPause:
        continuousPhoneExecutionRef.current && !askOnImportantDecisionsRef.current,
      askOnImportantDecisions: askOnImportantDecisionsRef.current,
    });
  }, []);

  useEffect(() => {
    if (phoneSession.status !== 'running' || phoneSession.steps.length === 0) {
      return;
    }

    const currentStep = phoneSession.steps[phoneSession.currentStepIndex];
    if (!currentStep) return;

    const shouldPauseForApproval =
      (currentStep.requiresUserApproval || currentStep.actionType === 'wait_approval') &&
      (askOnImportantDecisionsRef.current ||
        (!continuousPhoneExecutionRef.current && !phoneSession.autoContinueWithoutPause));

    if (shouldPauseForApproval) {
      setPhoneSession((prev) => ({
        ...prev,
        status: 'awaiting_approval',
        isTapping: false,
      }));
      triggerAgentFloatingAlert({
        kind: 'rule_checkpoint',
        title: 'استئذان إلزامي قبل الرد أو التنزيل',
        egyptianMessage:
          phoneSession.pendingApprovalMessage ||
          currentStep.detail ||
          'يا فندم، وصلت عند خطوة الإرسال أو التنزيل ووقفت عشان أستأذن حضرتك الأول. أوافق وأكمّل ولا أوقف؟',
        detail: currentStep.detail,
        taskId: 'phone-approval',
        taskTitle: phoneSession.commandText,
        requiresDecision: true,
        decisionStatus: 'pending',
      });
      return;
    }

    const timer = setTimeout(() => {
      setPhoneSession((prev) => {
        if (prev.status !== 'running') return prev;
        const nextIdx = prev.currentStepIndex + 1;
        if (nextIdx >= prev.steps.length) {
          return {
            ...prev,
            status: 'completed',
            isTapping: false,
            downloadProgress:
              prev.targetApp === 'downloads' || prev.targetApp === 'play_store'
                ? 100
                : prev.downloadProgress,
          };
        }
        const nextStep = prev.steps[nextIdx];
        return {
          ...prev,
          currentStepIndex: nextIdx,
          targetApp: nextStep.screen,
          cursorX: nextStep.xPercent,
          cursorY: nextStep.yPercent,
          isTapping: nextStep.actionType === 'tap',
          tapId: prev.tapId + 1,
          scrollOffset: nextStep.actionType === 'scroll' ? prev.scrollOffset + 24 : prev.scrollOffset,
          typedPreview: nextStep.typedText ? nextStep.typedText : prev.typedPreview,
          downloadProgress:
            nextStep.actionType === 'download'
              ? Math.min(100, (prev.downloadProgress ?? 0) + 55)
              : prev.downloadProgress,
        };
      });
    }, 950);

    return () => clearTimeout(timer);
  }, [
    phoneSession.status,
    phoneSession.currentStepIndex,
    phoneSession.steps,
    phoneSession.pendingApprovalMessage,
    phoneSession.commandText,
    phoneSession.autoContinueWithoutPause,
    triggerAgentFloatingAlert,
  ]);

  const lastCompletedPhoneSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      phoneSession.status === 'completed' &&
      phoneSession.id !== 'phone-idle' &&
      phoneSession.id !== lastCompletedPhoneSessionIdRef.current
    ) {
      lastCompletedPhoneSessionIdRef.current = phoneSession.id;
      agentNotificationService.triggerPhoneVibration('task_done');
      if (alwaysFloatingWindowRef.current) {
        triggerAgentFloatingAlert(
          {
            kind: 'task_completed',
            title: `تم تنفيذ الطلب بالكامل: ${phoneSession.commandText.slice(0, 48)}`,
            egyptianMessage: `تمام يا فندم! نفّذت طلبك "${phoneSession.commandText}" بالكامل وبعتلك ملخص النتيجة على واتسابك والنافذة العائمة.`,
            detail: phoneSession.typedPreview || phoneSession.commandText,
            taskTitle: phoneSession.commandText,
            requiresDecision: false,
          },
          { skipAutoWhatsApp: true }
        );
      }
      void handleDispatchCustomWhatsAppReport({
        title: `تم تنفيذ أمر الهاتف: ${phoneSession.commandText}`,
        eventSummary: 'اكتمال تنفيذ أمر التحكم بالهاتف بنجاح',
        userPrompt: phoneSession.commandText,
        replyText: `تمت جميع خطوات "${phoneSession.commandText}" بنجاح وإشعارك بالنافذة العائمة والاهتزاز.`,
        eventKind: 'task_completed',
      });
    }
  }, [
    phoneSession.status,
    phoneSession.id,
    phoneSession.commandText,
    phoneSession.typedPreview,
    triggerAgentFloatingAlert,
    handleDispatchCustomWhatsAppReport,
  ]);

  const handleLaunchFloatingPiP = useCallback(async (): Promise<boolean> => {
    const pipAlert: AgentAlertNotification = floatingAlertRef.current ?? {
      id: `pip-${Date.now()}`,
      kind: 'agent_needs_user',
      title: 'المساعد الشخصي للعميد',
      egyptianMessage: 'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟',
      detail: 'نافذة عائمة متصلة بالتطبيق.',
      timestamp: new Date().toTimeString().slice(0, 8),
      requiresDecision: phoneSession.status === 'awaiting_approval',
    };

    return agentNotificationService.openFloatingPiPWindow(pipAlert, {
      onSendCommand: (cmd) => {
        void handleStartPhoneCommand(cmd);
      },
      onApprove: () => {
        handleApprovePhoneAction();
        setFloatingAlert(null);
      },
      onReject: () => {
        handleRejectPhoneAction();
        setFloatingAlert(null);
      },
      onFocusMainApp: () => setActiveSection('phone_guard'),
    });
  }, [
    phoneSession.status,
    handleStartPhoneCommand,
    handleApprovePhoneAction,
    handleRejectPhoneAction,
  ]);

  useEffect(() => {
    agentRulesService.saveRules(agentRules);
  }, [agentRules]);

  useEffect(() => {
    try {
      window.localStorage.setItem('madar_always_floating_v1', String(alwaysFloatingWindow));
    } catch {
      // ignore storage error
    }
  }, [alwaysFloatingWindow]);

  useEffect(() => {
    syncOrderedCommandsWithTasks(tasks);
  }, [tasks]);

  useEffect(() => {
    agentRulesService.saveAlertPreferences(alertPrefs);
  }, [alertPrefs]);

  useEffect(() => {
    whatsappReportService.saveConfig(whatsAppConfig);
    void whatsappReportService.fetchServerStatus().then((status) => {
      const ready =
        status.anyProviderConfigured ||
        Boolean(whatsAppConfig.gatewayWebhookUrl.trim());
      setWhatsAppServerReady(ready);
    });
  }, [whatsAppConfig]);

  // Keep server-side workspace & closed-app context synchronized with real (non-demo) state
  useEffect(() => {
    const rulesSummary = agentRulesService.buildPrimaryRulesReferenceSummary(agentRules);
    void fetch(resolveApiUrl('/api/system/sync-context'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: whatsAppConfig.phoneNumber,
        rulesSummary,
        agents: agents
          .filter((a) => !a.isDemo)
          .map((a) => ({
            id: a.id,
            codeName: a.codeName,
            name: a.name,
            specialty: a.specialty,
            status: a.status,
            currentTaskTitle: a.currentTaskTitle ?? null,
            lastHeartbeat: a.lastUpdated,
            capabilities: a.capabilities,
          })),
        tasks: tasks
          .filter((t) => !t.isDemo)
          .map((t) => ({
            id: t.id,
            title: t.title,
            agentName: t.agentName,
            status: t.status,
            progress: t.progress,
            updatedAt: t.updatedAt,
            errorMessage: t.warningsAndErrors?.[0]?.message ?? null,
          })),
        scheduledTasks: scheduledTasks
          .filter((s) => !s.isDemo)
          .map((s) => ({
            id: s.id,
            title: s.title,
            agentName: s.agentName,
            scheduleLabel: s.recurrence,
            nextRunAt: `${s.date} ${s.time}`,
            status: s.enabled ? 'enabled' : 'disabled',
          })),
        memoryEntries: memoryEntries
          .filter((m) => !m.isDemo)
          .map((m) => ({
            id: m.id,
            title: m.title,
            category: m.category,
            content: m.content,
            createdAt: m.createdAt,
          })),
      }),
    }).catch(() => undefined);
  }, [whatsAppConfig.phoneNumber, agentRules, agents, tasks, scheduledTasks, memoryEntries]);

  useEffect(() => {
    if (notificationPermission === 'granted') {
      void agentNotificationService.pinForegroundNotification(
        'المساعد الشخصي للعميد — جاهز دائماً في المقدمة والواتساب'
      );
      void agentNotificationService.registerPeriodicBackgroundSync();
    }
  }, [notificationPermission]);

  useEffect(() => {
    void handleFlushPendingWhatsApp();
    void privateSecretaryService.flushPendingSecretaryReports(whatsAppConfigRef.current);

    const handleBackOnline = () => {
      void handleFlushPendingWhatsApp();
      void privateSecretaryService
        .flushPendingSecretaryReports(whatsAppConfigRef.current)
        .then((flushed) => {
          if (flushed > 0) {
            setNoticeBanner(
              `تم إرسال ${flushed} تقارير مكالمات السكرتير الشخصي المسجلة بدون شبكة إلى واتسابك ✅.`
            );
          }
        });
    };

    window.addEventListener('online', handleBackOnline);
    return () => window.removeEventListener('online', handleBackOnline);
  }, [handleFlushPendingWhatsApp]);

  useEffect(() => {
    whatsappReportService.saveOutbox(whatsAppOutbox);
  }, [whatsAppOutbox]);

  useEffect(() => {
    void handleRefreshIncomingWhatsApp();
    const timer = setInterval(() => {
      void handleRefreshIncomingWhatsApp();
    }, 5000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void handleRefreshIncomingWhatsApp();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [handleRefreshIncomingWhatsApp]);

  const handleRecordUserAction = useCallback((entry: TrackedUserAction) => {
    setUserActionLog((prev) => [entry, ...prev].slice(0, 30));
  }, []);

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeWindowTaskId) ?? tasks[0],
    [tasks, activeWindowTaskId]
  );

  const activeTasksCount = useMemo(
    () => tasks.filter((t) => t.status === 'active').length,
    [tasks]
  );

  // Subscribe to real-time WebSocket Execution Engine stream
  useEffect(() => {
    const unsubscribe = executionEngineClient.subscribe((event) => {
      switch (event.type) {
        case 'connection_state':
          setEngineStatus(event.status);
          setNoticeBanner(event.message);
          break;
        case 'agent_status':
          setAgents((prev) =>
            prev.map((a) =>
              a.id === event.agentId
                ? {
                    ...a,
                    status: event.status,
                    currentTaskTitle: event.currentTaskTitle ?? a.currentTaskTitle,
                    lastUpdated: 'الآن',
                  }
                : a
            )
          );
          break;
        case 'task_status':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? { ...t, status: event.status, progress: event.progress }
                : t
            )
          );
          if (event.status === 'completed') {
            triggerAgentFloatingAlert({
              kind: 'task_completed',
              title: 'تمت المهمة بنجاح',
              egyptianMessage:
                'مبروك! الوكيل خلّص المهمة المطلوبة بالكامل وجهّز النتائج عشان تراجعها.',
              detail: 'اكتملت جميع المراحل في محرك التنفيذ.',
              taskId: event.taskId,
              requiresDecision: false,
            });
          }
          break;
        case 'browser_frame':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? {
                    ...t,
                    browserSession: {
                      ...t.browserSession,
                      currentUrl: event.url,
                      pageTitle: event.title,
                      remoteStreamUrl: event.frameDataUrl,
                      sessionState: 'working',
                    },
                  }
                : t
            )
          );
          break;
        case 'browser_pointer':
          setTasks((prev) =>
            prev.map((t) => {
              if (t.id !== event.taskId) return t;
              const isClick = event.action === 'click';
              if (isClick) clickCounterRef.current += 1;
              return {
                ...t,
                browserSession: {
                  ...t.browserSession,
                  cursor: {
                    xPercent: event.xPercent,
                    yPercent: event.yPercent,
                    visible: true,
                    clicking: isClick,
                    clickId: clickCounterRef.current,
                    targetLabel: event.targetLabel,
                  },
                },
              };
            })
          );
          break;
        case 'browser_keyboard':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? {
                    ...t,
                    browserSession: {
                      ...t.browserSession,
                      typedInputs: {
                        ...t.browserSession.typedInputs,
                        [event.fieldId]: event.text,
                      },
                      activeTypingField: {
                        fieldId: event.fieldId,
                        fieldLabel: event.fieldLabel,
                        value: event.text,
                        isTyping: true,
                      },
                    },
                  }
                : t
            )
          );
          break;
        case 'browser_tabs':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? {
                    ...t,
                    browserSession: { ...t.browserSession, tabs: event.tabs },
                  }
                : t
            )
          );
          break;
        case 'agent_action':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? {
                    ...t,
                    browserSession: {
                      ...t.browserSession,
                      actionEvents: [event.event, ...t.browserSession.actionEvents],
                    },
                  }
                : t
            )
          );
          break;
        case 'terminal_log':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId
                ? { ...t, terminalLogs: [...t.terminalLogs, event.entry] }
                : t
            )
          );
          break;
        case 'file_tree_update':
          setTasks((prev) =>
            prev.map((t) =>
              t.id === event.taskId ? { ...t, fileTree: event.fileTree } : t
            )
          );
          break;
        case 'artifact_ready':
          setArtifacts((prev) => [event.artifact, ...prev]);
          break;
      }
    });

    return unsubscribe;
  }, []);

  // Apply a single explicit Demo Simulation frame (ONLY when Demo Mode is toggled on)
  const applyDemoFrame = (
    frameIdx: number,
    options?: { suppressFloatingAlert?: boolean }
  ) => {
    const frame = DEMO_BROWSER_SIMULATION_FRAMES[frameIdx];
    if (!frame || !activeTask) return;

    const nowTime = new Date().toTimeString().slice(0, 8);
    if (frame.isClick) {
      clickCounterRef.current += 1;
    }

    const stageProgressByFrame = [28, 46, 64, 78, 90, 100];
    const nextProgress = stageProgressByFrame[frameIdx] ?? activeTask.progress;

    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== activeTask.id) return t;
        return {
          ...t,
          progress: Math.max(t.progress, nextProgress),
          browserSession: {
            ...t.browserSession,
            currentUrl: frame.url,
            pageTitle: frame.pageTitle,
            activePageId: frame.activePageId,
            scrollYPercent: frame.scrollYPercent,
            sessionState: 'demo_simulation',
            tabs: frame.tabs ?? t.browserSession.tabs,
            cursor: {
              xPercent: frame.cursorX,
              yPercent: frame.cursorY,
              visible: true,
              clicking: frame.isClick,
              clickId: clickCounterRef.current,
              targetLabel: frame.event.label,
            },
            typedInputs: frame.typing
              ? { ...t.browserSession.typedInputs, [frame.typing.fieldId]: frame.typing.text }
              : t.browserSession.typedInputs,
            activeTypingField: frame.typing
              ? {
                  fieldId: frame.typing.fieldId,
                  fieldLabel: frame.typing.fieldLabel,
                  value: frame.typing.text,
                  isTyping: true,
                }
              : null,
            actionEvents: [
              {
                ...frame.event,
                id: `demo-ev-${Date.now()}`,
                timestamp: nowTime,
              },
              ...t.browserSession.actionEvents.slice(0, 14),
            ],
          },
        };
      })
    );

    // Check saved rules at sensitive checkout/confirmation step or completion frame
    if (frameIdx === 4) {
      const matchedRule = agentRulesService.matchRuleAgainstText(
        `${frame.event.detail} تأكيد ودفع`,
        agentRulesRef.current
      );
      if (matchedRule) {
        setDemoPlaying(false);
        triggerAgentFloatingAlert({
          kind: 'rule_checkpoint',
          title: 'توقف الوكيل عند خطوة مهمة أو مالية',
          egyptianMessage: `استنى لحظة! أنا وصلت لخطوة "${frame.event.detail}"، ووقفّت التنفيذ فوراً عشان ألتزم بقاعدتك المرجعية وأسألك الأول قبل ما أدوس تأكيد.`,
          detail: frame.event.detail,
          ruleId: matchedRule.id,
          ruleTitle: matchedRule.title,
          taskId: activeTask.id,
          taskTitle: activeTask.title,
          requiresDecision: true,
          decisionStatus: 'pending',
        });
      }
    } else if (frameIdx === 5) {
      setDemoPlaying(false);
      if (!options?.suppressFloatingAlert) {
        triggerAgentFloatingAlert({
          kind: 'task_completed',
          title: `انتهت مهمة: ${activeTask.title}`,
          egyptianMessage:
            'تمام كده! خلّصت جولة المتصفح بالكامل وحفظتلك التقرير النهائي. دوس على الزرار لو تحب تشوف النتيجة.',
          detail: frame.event.detail,
          taskId: activeTask.id,
          taskTitle: activeTask.title,
          requiresDecision: false,
        });
      }
    }
  };

  useEffect(() => {
    if (engineStatus !== 'demo_simulation' || !demoPlaying) {
      return;
    }
    const currentFrame = DEMO_BROWSER_SIMULATION_FRAMES[demoFrameIndex];
    const timer = setTimeout(() => {
      applyDemoFrame(demoFrameIndex);
      setDemoFrameIndex(
        (prev) => (prev + 1) % DEMO_BROWSER_SIMULATION_FRAMES.length
      );
    }, currentFrame?.delayMs ?? 1500);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineStatus, demoPlaying, demoFrameIndex, activeTask?.id]);

  const handleToggleDemoMode = (enable: boolean) => {
    if (enable) {
      setEngineStatus('demo_simulation');
      setDemoFrameIndex(0);
      setDemoPlaying(true);
      applyDemoFrame(0);
      setNoticeBanner(
        'تم تفعيل وضع المحاكاة التجريبية لمعاينة حركة المؤشر والنقرات والكتابة. لا يمثل هذا تنفيذاً حقيقياً.'
      );
    } else {
      setDemoPlaying(false);
      setEngineStatus('disconnected');
      setNoticeBanner(
        'تم إنهاء المحاكاة التجريبية. النافذة الآن بانتظار اتصال محرك التنفيذ الحقيقي.'
      );
    }
  };

  const handleOpenTaskWindow = (taskId: string) => {
    setOpenTaskIds((prev) => (prev.includes(taskId) ? prev : [...prev, taskId]));
    setActiveWindowTaskId(taskId);
    setActiveSection('workspace');
  };

  const handleCloseTaskWindow = (taskId: string) => {
    setOpenTaskIds((prev) => {
      const next = prev.filter((id) => id !== taskId);
      if (activeWindowTaskId === taskId) {
        setActiveWindowTaskId(next[0] ?? tasks[0]?.id ?? '');
      }
      return next;
    });
  };

  const handleCreateTask = async (draft: NewTaskDraft) => {
    const project = projects.find((p) => p.id === draft.projectId);
    const agent = agents.find((a) => a.id === draft.agentId);
    const matchedRule = agentRulesService.matchRuleAgainstText(
      `${draft.title} ${draft.arabicPrompt}`,
      agentRules
    );

    const { task, notice } = await workspaceService.submitNewTask(draft, project, agent);
    const guardedTask = matchedRule
      ? {
          ...task,
          status: 'paused' as const,
          warningsAndErrors: [
            ...task.warningsAndErrors,
            {
              id: `rule-warn-${Date.now()}`,
              level: 'warn' as const,
              message: `تم إيقاف التنفيذ مؤقتاً التزاماً بالقاعدة المرجعية: ${matchedRule.title}`,
              timestamp: new Date().toTimeString().slice(0, 8),
            },
          ],
        }
      : task;

    setTasks((prev) => [guardedTask, ...prev]);
    upsertTaskIntoOrderedCommands(guardedTask, 'workspace_task');

    if (draft.scheduleNow) {
      const scheduleEntry = workspaceService.createScheduledTask({
        title: guardedTask.title,
        arabicPrompt: guardedTask.arabicPrompt,
        projectId: guardedTask.projectId,
        projectName: guardedTask.projectName,
        agentId: guardedTask.agentId,
        agentName: guardedTask.agentName,
        date: draft.scheduledDate,
        time: draft.scheduledTime,
        timezone: draft.timezone,
        recurrence: 'once',
        enabled: true,
      });
      setScheduledTasks((prev) => [scheduleEntry, ...prev]);
      setActiveSection('schedule');
    } else {
      setOpenTaskIds((prev) => [...prev, guardedTask.id]);
      setActiveWindowTaskId(guardedTask.id);
      setActiveSection('workspace');
    }

    if (matchedRule) {
      triggerAgentFloatingAlert({
        kind: 'rule_checkpoint',
        title: 'توقف الوكيل لمراجعتك حسب القواعد المحفوظة',
        egyptianMessage: `قبل ما أبدأ في "${guardedTask.title}"، لقيت إنها بتلمس قاعدة محفوظة عندك ("${matchedRule.title}"). تحب أكمّل وأشترك/أنفذ ولا أوقف؟`,
        detail: matchedRule.ruleText,
        ruleId: matchedRule.id,
        ruleTitle: matchedRule.title,
        taskId: guardedTask.id,
        taskTitle: guardedTask.title,
        requiresDecision: true,
        decisionStatus: 'pending',
      });
    } else if (whatsAppConfigRef.current.autoPrepareOnTaskComplete) {
      void handleDispatchWhatsAppReport(
        guardedTask,
        'تم استلام وتجهيز المهمة الجديدة تلقائياً',
        'task_completed'
      );
    }

    setNoticeBanner(notice);
  };

  const handleToggleTaskPause = (taskId: string) => {
    setTasks((prev) =>
      prev.map((task) => {
        if (task.id !== taskId) return task;
        const nextStatus = task.status === 'paused' ? 'active' : 'paused';
        return {
          ...task,
          status: nextStatus,
          browserSession: {
            ...task.browserSession,
            sessionState: nextStatus === 'paused' ? 'paused' : task.browserSession.sessionState,
          },
        };
      })
    );
  };

  const handleBrowserNav = (taskId: string, action: 'back' | 'forward' | 'refresh') => {
    executionEngineClient.sendBrowserNavigation(taskId, action);
    if (engineStatus === 'demo_simulation') {
      const nextIdx =
        action === 'back'
          ? Math.max(0, demoFrameIndex - 1)
          : (demoFrameIndex + 1) % DEMO_BROWSER_SIMULATION_FRAMES.length;
      setDemoFrameIndex(nextIdx);
      applyDemoFrame(nextIdx);
    }
  };

  const handleSelectBrowserTab = (taskId: string, tabId: string) => {
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        const selected = t.browserSession.tabs.find((tb) => tb.id === tabId);
        return {
          ...t,
          browserSession: {
            ...t.browserSession,
            currentUrl: selected?.url ?? t.browserSession.currentUrl,
            pageTitle: selected?.title ?? t.browserSession.pageTitle,
            tabs: t.browserSession.tabs.map((tb) => ({
              ...tb,
              active: tb.id === tabId,
            })),
          },
        };
      })
    );
  };

  const handleCloseBrowserTab = (taskId: string, tabId: string) => {
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        const remaining = t.browserSession.tabs.filter((tb) => tb.id !== tabId);
        if (remaining.length > 0 && !remaining.some((tb) => tb.active)) {
          remaining[0] = { ...remaining[0], active: true };
        }
        return {
          ...t,
          browserSession: {
            ...t.browserSession,
            tabs: remaining,
          },
        };
      })
    );
  };

  const handleOpenNewBrowserTab = (taskId: string) => {
    const newTabId = `tab-${Date.now()}`;
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        return {
          ...t,
          browserSession: {
            ...t.browserSession,
            tabs: [
              ...t.browserSession.tabs.map((tb) => ({ ...tb, active: false })),
              {
                id: newTabId,
                title: 'تبويب جديد',
                url: 'https://preview.ofoq-store.example.dev/',
                active: true,
              },
            ],
          },
        };
      })
    );
  };

  const handleSendTerminalCommand = async (taskId: string, command: string) => {
    const nowTime = new Date().toTimeString().slice(0, 8);
    const matchedRule = agentRulesService.matchRuleAgainstText(command, agentRules);

    if (matchedRule) {
      setTasks((prev) =>
        prev.map((task) =>
          task.id === taskId
            ? {
                ...task,
                status: 'paused',
                terminalLogs: [
                  ...task.terminalLogs,
                  { id: `cmd-${Date.now()}`, timestamp: nowTime, level: 'cmd', text: command },
                  {
                    id: `rule-${Date.now() + 1}`,
                    timestamp: nowTime,
                    level: 'warn',
                    text: `توقف التنفيذ لحين موافقتك التزاماً بالقاعدة: ${matchedRule.title}`,
                  },
                ],
              }
            : task
        )
      );

      triggerAgentFloatingAlert({
        kind: 'rule_checkpoint',
        title: 'توقف أمر الطرفية بانتظار موافقتك',
        egyptianMessage: `الأمر "${command}" اللي اتكتب في الطرفية مرتبط بقاعدتك ("${matchedRule.title}"). وقفت التنفيذ عشان أستشيرك الأول: أنفذه ولا ألغيه؟`,
        detail: matchedRule.ruleText,
        ruleId: matchedRule.id,
        ruleTitle: matchedRule.title,
        taskId,
        requiresDecision: true,
        decisionStatus: 'pending',
      });
      return;
    }

    executionEngineClient.sendTerminalCommand(taskId, command);
    const dispatchResult = await cloudflareClient.sendTaskCommand(taskId, command);

    setTasks((prev) =>
      prev.map((task) =>
        task.id === taskId
          ? {
              ...task,
              terminalLogs: [
                ...task.terminalLogs,
                { id: `cmd-${Date.now()}`, timestamp: nowTime, level: 'cmd', text: command },
                {
                  id: `res-${Date.now() + 1}`,
                  timestamp: nowTime,
                  level: dispatchResult.mode === 'remote' && dispatchResult.ok ? 'success' : 'info',
                  text: dispatchResult.message,
                },
              ],
            }
          : task
      )
    );
  };

  const handleClearTerminalLogs = (taskId: string) => {
    setTasks((prev) =>
      prev.map((task) => (task.id === taskId ? { ...task, terminalLogs: [] } : task))
    );
  };

  const handleConnectEngine = (wsUrl: string) => {
    setWsEndpoint(wsUrl);
    executionEngineClient.connect(wsUrl);
  };

  const handleDisconnectEngine = () => {
    executionEngineClient.disconnect();
    setEngineStatus('disconnected');
    setNoticeBanner('تم قطع الاتصال بمحرك التنفيذ.');
  };

  const isExternalAssistantMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('assistant') === 'external';

  return (
    <div dir="rtl" className="min-h-screen flex control-room-backdrop text-slate-900 w-full max-w-full overflow-x-clip">
      {!isExternalAssistantMode && (
        <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        openWindowsCount={openTaskIds.length}
        activeTasksCount={activeTasksCount}
          activeRulesCount={activeRulesCount}
        />
      )}

      <div className="flex-1 flex flex-col min-w-0 max-w-full">
        {!isExternalAssistantMode && (
          <TopBar
            activeSection={activeSection}
            onSelectSection={setActiveSection}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenNewTask={() => setNewTaskModalOpen(true)}
          />
        )}

        <OfflineIndicator />

        <main
          data-app-main="true"
          className="relative flex-1 px-2 sm:px-6 lg:px-7 pt-2 pb-24 lg:py-4 max-w-[1600px] w-full min-w-0 mx-auto space-y-0 overflow-x-clip"
        >
          {!isExternalAssistantMode && (
            <MainControlAssistantStage
              activeSection={activeSection}
              activeTaskTitle={activeTask?.title}
              onSelectSection={setActiveSection}
              onOpenPhoneSurfacePiP={handleLaunchFloatingPiP}
            />
          )}

          <div
            data-foreground-sheet="true"
            className="relative z-10 -mt-3 rounded-t-3xl border-t border-white/95 bg-[#f6f9ff]/95 backdrop-blur-xl pt-3 px-0.5 sm:px-1.5 shadow-[0_-14px_30px_-10px_rgba(15,23,42,0.14)] space-y-3.5"
          >
          <InAppAgentAssistantSystem
            activeSection={activeSection}
            activeTask={activeTask}
            rules={agentRules}
            adminToken={adminVaultToken}
            onSelectSection={setActiveSection}
            onOpenNewTaskModal={() => setNewTaskModalOpen(true)}
            onCreateInternalTask={({ title, prompt }) => {
              handleCreateTaskFromChat(
                {
                  title,
                  agentSpecialty: agents[0]?.specialty,
                  steps: [prompt],
                },
                prompt,
                false
              );
            }}
            onAddInternalRule={({ title, ruleText }) => {
              const now = new Date();
              const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
                2,
                '0'
              )}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(
                2,
                '0'
              )}:${String(now.getMinutes()).padStart(2, '0')}`;
              setAgentRules((prev) => [
                {
                  id: `rule-${Date.now()}`,
                  title,
                  ruleText,
                  category: 'general',
                  severity: 'ask_before_action',
                  enabled: true,
                  isPrimaryReference: true,
                  triggerKeywords: [title.split(' ')[0] || 'قاعدة'],
                  createdAt: stamp,
                  updatedAt: stamp,
                },
                ...prev,
              ]);
            }}
            onAddInternalSchedule={({ title, prompt }) => {
              const now = new Date();
              const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
                2,
                '0'
              )}-${String(now.getDate()).padStart(2, '0')}`;
              setScheduledTasks((prev) => [
                workspaceService.createScheduledTask({
                  title,
                  arabicPrompt: prompt,
                  projectId: projects[0]?.id || 'proj-1',
                  projectName: projects[0]?.name || 'المشروع الرئيسي',
                  agentId: agents[0]?.id || 'agent-1',
                  agentName: agents[0]?.name || 'الوكيل الرئيسي',
                  date: dateStr,
                  time: '09:00',
                  timezone: 'Africa/Cairo',
                  recurrence: 'daily',
                  enabled: true,
                }),
                ...prev,
              ]);
            }}
            onAddInternalMemory={({ title, content }) => {
              setMemoryEntries((prev) => [
                workspaceService.createMemoryEntry({
                  title,
                  content,
                  category: 'decision',
                  projectId: projects[0]?.id || 'proj-1',
                  projectName: projects[0]?.name || 'المشروع الرئيسي',
                  author: 'المساعد الداخلي',
                }),
                ...prev,
              ]);
            }}
            onAddInternalProject={({ name, description }) => {
              const now = new Date();
              const formatted = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
                2,
                '0'
              )}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(
                2,
                '0'
              )}:${String(now.getMinutes()).padStart(2, '0')}`;
              setProjects((prev) => [
                {
                  id: `proj-${Math.floor(1000 + Math.random() * 9000)}`,
                  name,
                  description,
                  repository: 'local/workspace',
                  branch: 'main',
                  stack: 'TypeScript · MADAR',
                  status: 'in_progress',
                  progress: 15,
                  lastWorkedAt: formatted,
                  activeTasksCount: 0,
                  isDemo: !cloudflareClient.isRemoteConfigured(),
                },
                ...prev,
              ]);
            }}
            onToggleDemoMode={handleToggleDemoMode}
            onToggleTaskPause={handleToggleTaskPause}
            onOpenSiteInBrowser={(url) => void handleBrowseAndOpenSite(url, false)}
            onClearTerminalLogs={handleClearTerminalLogs}
            onSendTerminalCommand={handleSendTerminalCommand}
            onConnectEngine={() => handleConnectEngine(wsEndpoint)}
            onDisconnectEngine={handleDisconnectEngine}
            onDispatchWhatsAppSummary={(summary) =>
              void handleDispatchCustomWhatsAppReport({
                taskId: activeTask?.id,
                title: 'تنفيذ تلقائي بواسطة المساعد',
                eventSummary: summary,
                userPrompt: summary,
                replyText: summary,
                eventKind: 'task_completed',
              })
            }
            onNotifyBanner={setNoticeBanner}
          />

          {noticeBanner && (
            <div
              role="status"
              className="glass-panel flex items-center justify-between gap-3 rounded-xl border-blue-200 bg-gradient-to-l from-blue-50/90 via-white to-amber-50/80 px-4 py-2.5 text-xs sm:text-sm text-slate-800"
            >
              <span className="font-medium">{noticeBanner}</span>
              <button
                type="button"
                onClick={() => setNoticeBanner(null)}
                aria-label="إغلاق التنبيه"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <ViewErrorBoundary
            sectionKey={activeSection}
            onResetToWorkspace={() => setActiveSection('workspace')}
          >
          {activeSection === 'workspace' && (
            <ControlRoomWorkspace
              tasks={tasks}
              agents={agents}
              openTaskIds={openTaskIds}
              activeTaskId={activeWindowTaskId}
              engineStatus={engineStatus}
              demoPlaying={demoPlaying}
              onSelectTaskWindow={setActiveWindowTaskId}
              onCloseTaskWindow={handleCloseTaskWindow}
              onOpenNewTaskModal={() => setNewTaskModalOpen(true)}
              onToggleTaskPause={handleToggleTaskPause}
              onToggleDemoMode={handleToggleDemoMode}
              onToggleDemoPlay={() => setDemoPlaying((p) => !p)}
              onResetDemo={() => {
                setDemoFrameIndex(0);
                applyDemoFrame(0);
              }}
              onStepDemo={() => {
                const next = (demoFrameIndex + 1) % DEMO_BROWSER_SIMULATION_FRAMES.length;
                setDemoFrameIndex(next);
                applyDemoFrame(next);
              }}
              onBrowserNav={handleBrowserNav}
              onSelectBrowserTab={handleSelectBrowserTab}
              onCloseBrowserTab={handleCloseBrowserTab}
              onOpenNewBrowserTab={handleOpenNewBrowserTab}
              onSendTerminalCommand={handleSendTerminalCommand}
              onClearTerminalLogs={handleClearTerminalLogs}
              onOpenSettings={() => setActiveSection('settings')}
              onOpenCodeTab={() => setActiveSection('code')}
              onSelectAgent={(ag) => {
                setSelectedAgent(ag);
                setActiveSection('agents');
              }}
              whatsAppConfig={whatsAppConfig}
              onDispatchWhatsAppReport={handleDispatchWhatsAppReport}
            />
          )}

          {activeSection === 'chat' && (
            <AgentCommandHub
              activeTask={activeTask}
              rules={agentRules}
              whatsAppConfig={whatsAppConfig}
              whatsAppServerReady={whatsAppServerReady}
              agentVoiceEnabled={agentVoiceEnabled}
              onToggleAgentVoice={() => {
                setAgentVoiceEnabled((prev) => {
                  const next = !prev;
                  if (!next) {
                    stopAgentTtsPlayback();
                  } else {
                    void speakEgyptianVoice(
                      'أهلاً بيك يا فندم! صوتي اشتغل دلوقتي وجاهزة أرد عليك بالعامية المصرية.',
                      'egyptian_female'
                    );
                  }
                  return next;
                });
              }}
              onCreateTaskFromChat={handleCreateTaskFromChat}
              onScheduleTaskFromChat={handleScheduleTaskFromChat}
              onBuildAppFromChat={handleBuildAppFromChat}
              onTriggerDecisionAlert={(title, question, taskId, choices) =>
                triggerAgentFloatingAlert({
                  kind: 'agent_needs_user',
                  title,
                  egyptianMessage: question,
                  detail: question,
                  taskId,
                  requiresDecision: true,
                  decisionStatus: 'pending',
                  choices,
                })
              }
              onAutoSyncCommandResult={(payload: ChatCommandSyncPayload) => {
                void handleDispatchCustomWhatsAppReport({
                  taskId: payload.taskId,
                  title: payload.title,
                  eventSummary: 'طلب منفّذ من المحادثة الشاملة',
                  userPrompt: payload.promptText,
                  replyText: payload.replyText,
                  links: payload.links,
                  eventKind: 'task_completed',
                });
                triggerAgentFloatingAlert(
                  {
                    kind: 'task_completed',
                    title: payload.title,
                    egyptianMessage: payload.egyptianSummary,
                    detail: payload.replyText,
                    taskId: payload.taskId,
                    requiresDecision: false,
                  },
                  { skipAutoWhatsApp: true }
                );
              }}
              onOpenTaskWindow={handleOpenTaskWindow}
              onOpenSiteInBrowser={handleBrowseAndOpenSite}
              onOpenCodeTab={() => setActiveSection('code')}
              onOpenTelegramStudio={() => setActiveSection('telegram_studio')}
              onOpenExecutedCommands={() => setActiveSection('executed_commands')}
            />
          )}

          {activeSection === 'executed_commands' && (
            <ExecutedCommandsView
              tasks={tasks}
              onOpenTaskWindow={handleOpenTaskWindow}
              onSelectSection={setActiveSection}
              onOpenAssistantMessagesDrawer={() => {
                window.dispatchEvent(
                  new CustomEvent('madar-assistant-open-chat', { detail: { tab: 'voice' } })
                );
              }}
            />
          )}

          {activeSection === 'browser' && activeTask && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <div className="xl:col-span-8">
                <LiveBrowserWindow
                  taskTitle={activeTask.title}
                  session={activeTask.browserSession}
                  engineStatus={engineStatus}
                  demoPlaying={demoPlaying}
                  onToggleDemoMode={handleToggleDemoMode}
                  onToggleDemoPlay={() => setDemoPlaying((p) => !p)}
                  onResetDemo={() => {
                    setDemoFrameIndex(0);
                    applyDemoFrame(0);
                  }}
                  onStepDemo={() => {
                    const next = (demoFrameIndex + 1) % DEMO_BROWSER_SIMULATION_FRAMES.length;
                    setDemoFrameIndex(next);
                    applyDemoFrame(next);
                  }}
                  onNavigateControl={(action) => handleBrowserNav(activeTask.id, action)}
                  onSelectTab={(tabId) => handleSelectBrowserTab(activeTask.id, tabId)}
                  onCloseTab={(tabId) => handleCloseBrowserTab(activeTask.id, tabId)}
                  onOpenNewTab={() => handleOpenNewBrowserTab(activeTask.id)}
                  onOpenSettings={() => setActiveSection('settings')}
                />
              </div>
              <div className="xl:col-span-4">
                <AgentEventsPanel
                  events={activeTask.browserSession.actionEvents}
                  isDemoMode={engineStatus === 'demo_simulation'}
                />
              </div>
            </div>
          )}

          {activeSection === 'stages' && (
            <ModelStagesView
              agents={agents}
              tasks={tasks}
              engineStatus={engineStatus}
              onOpenTaskWindow={handleOpenTaskWindow}
              onOpenAgentsView={() => setActiveSection('agents')}
            />
          )}

          {activeSection === 'rules' && (
            <RulesView
              rules={agentRules}
              alertPrefs={alertPrefs}
              permissionStatus={notificationPermission}
              onAddRule={(input) => {
                const now = new Date();
                const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
                  2,
                  '0'
                )}-${String(now.getDate()).padStart(2, '0')} ${String(
                  now.getHours()
                ).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                setAgentRules((prev) => [
                  {
                    ...input,
                    id: `rule-${Date.now()}`,
                    createdAt: stamp,
                    updatedAt: stamp,
                  },
                  ...prev,
                ]);
                setNoticeBanner('تم حفظ القاعدة الجديدة واعتمادها في مرجع الوكيل الرئيسي.');
              }}
              onUpdateRule={(updated) =>
                setAgentRules((prev) =>
                  prev.map((r) => (r.id === updated.id ? updated : r))
                )
              }
              onDeleteRule={(ruleId) =>
                setAgentRules((prev) => prev.filter((r) => r.id !== ruleId))
              }
              onUpdateAlertPrefs={setAlertPrefs}
              onRequestPermission={async () => {
                const next =
                  await agentNotificationService.requestPhoneNotificationPermission();
                setNotificationPermission(next);
                setNoticeBanner(
                  next === 'granted'
                    ? 'تم تفعيل إشعارات سطح الهاتف والنافذة العائمة بنجاح.'
                    : 'تعمل النافذة العائمة داخل التطبيق مع النغمة المميزة، ولإظهارها خارج المتصفح يرجى السماح بالإشعارات من إعدادات المتصفح.'
                );
              }}
              onTriggerTestFloatingAlert={(scenario) => {
                if (scenario === 'paid_plan_stop') {
                  const billingRule =
                    agentRules.find((r) => r.enabled && r.category === 'billing') ??
                    agentRules[0];
                  triggerAgentFloatingAlert({
                    kind: 'rule_checkpoint',
                    title: 'تنبيه عاجل: محاولة اشتراك في خطة مدفوعة',
                    egyptianMessage:
                      'استنى يا فندم! وأنا شغال قابلت زر "اشترك في الخطة المدفوعة بـ 29$". وقفت فوراً وملمستش حاجة عشان قاعدتك بتمنع أي اشتراك قبل ما أرجعلك. تحب أكمل ولا أرفض؟',
                    detail: billingRule?.ruleText ?? 'منع الاشتراك في أي خطة مدفوعة قبل الرجوع إليك.',
                    ruleId: billingRule?.id,
                    ruleTitle:
                      billingRule?.title ?? 'عدم الاشتراك في أي خطة مدفوعة قبل الرجوع إليّ',
                    taskId: activeTask?.id,
                    taskTitle: activeTask?.title,
                    requiresDecision: true,
                    decisionStatus: 'pending',
                    choices: [
                      {
                        id: 'paid-yes',
                        label: 'نعم — وافق على الاشتراك',
                        tone: 'yes',
                        actionKind: 'approve',
                      },
                      {
                        id: 'paid-no',
                        label: 'لا — ارفض وأوقف العملية',
                        tone: 'no',
                        actionKind: 'reject',
                      },
                      {
                        id: 'paid-rules',
                        label: 'فتح القواعد المالية',
                        tone: 'neutral',
                        actionKind: 'open_rules',
                      },
                    ],
                  });
                } else {
                  triggerAgentFloatingAlert({
                    kind: 'task_completed',
                    title: `انتهت المهمة: ${activeTask?.title ?? 'مهمة الوكيل'}`,
                    egyptianMessage:
                      'أنا خلّصت المهمة كلها تمام وبعتلك النافذة العائمة بالصوت المميز عشان تيجي تراجع النتائج والمخرجات في غرفة التحكم.',
                    detail: 'تم إنهاء كافة الخطوات وحفظ التقرير النهائي.',
                    taskId: activeTask?.id,
                    taskTitle: activeTask?.title,
                    requiresDecision: false,
                  });
                }
              }}
            />
          )}

          {activeSection === 'agents' && (
            <AgentsView
              agents={agents}
              tasks={tasks}
              selectedAgent={selectedAgent}
              activeRulesCount={activeRulesCount}
              adminToken={adminVaultToken}
              onSelectAgent={setSelectedAgent}
              onSaveAgent={(updated) =>
                setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)))
              }
              onAddAgent={(input) =>
                setAgents((prev) => [
                  {
                    ...input,
                    id: `agent-${Math.floor(1000 + Math.random() * 9000)}`,
                    lastUpdated: 'الآن',
                    isDemo: !cloudflareClient.isRemoteConfigured(),
                  },
                  ...prev,
                ])
              }
              onOpenTaskWindow={handleOpenTaskWindow}
              onOpenRulesPage={() => setActiveSection('rules')}
              onOpenNetworkPage={() => setActiveSection('network')}
              onOpenCloudInfra={() => setActiveSection('cloud_infra')}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
            />
          )}

          {activeSection === 'network' && (
            <NetworkSecurityView
              engineStatus={engineStatus}
              activeRulesCount={activeRulesCount}
              onOpenSettings={() => setActiveSection('settings')}
              onOpenPhoneGuard={() => setActiveSection('phone_guard')}
            />
          )}

          {activeSection === 'phone_guard' && (
            <PhoneGuardControlView
              engineStatus={engineStatus}
              notificationPermission={notificationPermission}
              whatsAppConfig={whatsAppConfig}
              phoneSession={phoneSession}
              continuousExecution={continuousPhoneExecution}
              askOnImportantDecisions={askOnImportantDecisions}
              alwaysFloatingWindow={alwaysFloatingWindow}
              onToggleAlwaysFloatingWindow={setAlwaysFloatingWindow}
              onToggleContinuousExecution={setContinuousPhoneExecution}
              onToggleAskOnImportantDecisions={setAskOnImportantDecisions}
              onRequestNotificationPermission={async () => {
                const next =
                  await agentNotificationService.requestPhoneNotificationPermission();
                setNotificationPermission(next);
              }}
              onLaunchFloatingPiP={handleLaunchFloatingPiP}
              onStartPhoneCommand={handleStartPhoneCommand}
              onApprovePhoneAction={() => {
                handleApprovePhoneAction();
                setFloatingAlert(null);
              }}
              onRejectPhoneAction={() => {
                handleRejectPhoneAction();
                setFloatingAlert(null);
              }}
              onResetPhoneSession={handleResetPhoneSession}
              onOpenSiteInBrowser={handleBrowseAndOpenSite}
              onOpenSettings={() => setActiveSection('settings')}
              onDispatchWhatsAppReply={async (platform, recipient, replyText) => {
                await handleDispatchCustomWhatsAppReport({
                  title: `رد معتمد على ${platform}: ${recipient}`,
                  eventSummary: `تمت الموافقة على إرسال الرد على ${platform}`,
                  userPrompt: `الرد على ${recipient}`,
                  replyText,
                  eventKind: 'task_completed',
                });
              }}
              onSimulateClosedAppWhatsApp={handleSimulateIncomingWhatsApp}
              onSecretaryCallHandled={(record) => {
                setNoticeBanner(
                  record.reportedToCommanderWhatsApp
                    ? `رد السكرتير الشخصي على ${record.callerName} بصوت ElevenLabs وأرسل لك الملخص على واتساب ✅.`
                    : record.pendingWhatsAppSync
                      ? `رد السكرتير على ${record.callerName} بدون شبكة وحفظ رسالته لإرسالها إلى واتسابك فور عودة الاتصال.`
                      : `رد السكرتير الشخصي على ${record.callerName} وتم تسجيل المكالمة لك.`
                );
                triggerAgentFloatingAlert(
                  {
                    kind: 'agent_needs_user',
                    title: `تقرير السكرتير الشخصي — مكالمة من ${record.callerName}`,
                    egyptianMessage: `يا فندم رديت بصوت السكرتير على ${record.callerName} (${record.callerNumber})، رسالته: "${record.callerMessage}". ومرديتش على واتساب أي شخص تاني — بلغتك أنت بس.`,
                    detail: record.callerMessage,
                    requiresDecision: true,
                    decisionStatus: 'pending',
                  },
                  { skipAutoWhatsApp: true }
                );
              }}
            />
          )}

          {(activeSection === 'live_ops' || activeSection === 'terminal') && (
            <LiveOperationsHubView
              tasks={tasks}
              agents={agents}
              scheduledTasks={scheduledTasks}
              adminToken={adminVaultToken}
              onOpenTaskWindow={handleOpenTaskWindow}
              onToggleTaskPause={handleToggleTaskPause}
              onToggleScheduledTask={(id) =>
                setScheduledTasks((prev) =>
                  prev.map((item) =>
                    item.id === id ? { ...item, enabled: !item.enabled } : item
                  )
                )
              }
              onCreateInstantTaskFromSchedule={(item) => {
                handleCreateTaskFromChat(
                  {
                    title: item.title,
                    agentSpecialty: item.agentName,
                    steps: [
                      'تجهيز سياق المهمة المجدولة',
                      'تنفيذ الخطوات عبر الوكيل المختص',
                      'مراجعة المخرجات وتوثيق النتيجة',
                    ],
                  },
                  item.arabicPrompt,
                  false
                );
                setNoticeBanner(`تم إطلاق تنفيذ فوري للمهمة المجدولة: ${item.title}`);
              }}
              onOpenChat={() => setActiveSection('chat')}
              onOpenTelegramStudio={() => setActiveSection('telegram_studio')}
              onOpenAgentsView={() => setActiveSection('agents')}
              onOpenDevOsView={() => setActiveSection('dev_os')}
              onOpenBrowserView={() => setActiveSection('browser')}
            />
          )}

          {activeSection === 'files' && activeTask && (
            <ProjectFilesWindow
              projectName={activeTask.projectName}
              fileTree={activeTask.fileTree}
              onSelectFile={() => setActiveSection('code')}
            />
          )}

          {activeSection === 'code' && activeTask && (
            <CodeDiffPane files={activeTask.codeChanges} />
          )}

          {activeSection === 'logs' && (
            <div className="space-y-5">
              <AndroidDevicesMonitorPanel
                onOpenSettings={() => setActiveSection('settings')}
              />
              {activeTask && (
                <AgentEventsPanel
                  events={activeTask.browserSession.actionEvents}
                  isDemoMode={engineStatus === 'demo_simulation'}
                />
              )}
              <DashboardView
                tasks={tasks}
                openTaskIds={openTaskIds}
                onOpenTaskWindow={handleOpenTaskWindow}
                onOpenNewTaskModal={() => setNewTaskModalOpen(true)}
                onNavigateToSection={(sec) => setActiveSection(sec)}
              />
            </div>
          )}

          {activeSection === 'artifacts' && (
            <ArtifactsView
              artifacts={artifacts}
              onOpenTaskWindow={handleOpenTaskWindow}
            />
          )}

          {activeSection === 'dev_os' && (
            <DeveloperOsHubView
              adminToken={adminVaultToken}
              onOpenProjectsWorkbench={() => setActiveSection('projects')}
              onOpenAgentsWorkforce={() => setActiveSection('agents')}
              onOpenAutomations={() => setActiveSection('schedule')}
              onOpenKnowledge={() => setActiveSection('memory')}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
            />
          )}

          {activeSection === 'telegram_studio' && (
            <TelegramCenterView
              adminToken={adminVaultToken}
              onOpenProjectsWorkbench={() => setActiveSection('projects')}
              onOpenAutomations={() => setActiveSection('schedule')}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
            />
          )}

          {activeSection === 'projects' && (
            <ProjectsView
              projects={projects}
              tasks={tasks}
              adminToken={adminVaultToken}
              onAddProject={(input) => {
                const now = new Date();
                const formatted = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
                  2,
                  '0'
                )}-${String(now.getDate()).padStart(2, '0')} ${String(
                  now.getHours()
                ).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                setProjects((prev) => [
                  {
                    ...input,
                    id: `proj-${Math.floor(1000 + Math.random() * 9000)}`,
                    lastWorkedAt: formatted,
                    activeTasksCount: 0,
                    isDemo: !cloudflareClient.isRemoteConfigured(),
                  },
                  ...prev,
                ]);
              }}
              onResumeProject={(projectId) => {
                const existing = tasks.find((t) => t.projectId === projectId);
                if (existing) handleOpenTaskWindow(existing.id);
                else setNewTaskModalOpen(true);
              }}
            />
          )}

          {activeSection === 'memory' && (
            <MemoryView
              entries={memoryEntries}
              projects={projects}
              adminToken={adminVaultToken}
              onAddEntry={(input) =>
                setMemoryEntries((prev) => [
                  workspaceService.createMemoryEntry(input),
                  ...prev,
                ])
              }
              onDeleteEntry={(id) =>
                setMemoryEntries((prev) => prev.filter((m) => m.id !== id))
              }
            />
          )}

          {activeSection === 'schedule' && (
            <ScheduleView
              scheduledTasks={scheduledTasks}
              projects={projects}
              agents={agents}
              adminToken={adminVaultToken}
              onAddSchedule={(input) =>
                setScheduledTasks((prev) => [
                  workspaceService.createScheduledTask(input),
                  ...prev,
                ])
              }
              onToggleEnabled={(id) =>
                setScheduledTasks((prev) =>
                  prev.map((item) =>
                    item.id === id ? { ...item, enabled: !item.enabled } : item
                  )
                )
              }
              onDeleteSchedule={(id) =>
                setScheduledTasks((prev) => prev.filter((item) => item.id !== id))
              }
            />
          )}

          {activeSection === 'api_keys' && (
            <ServiceKeysCenterView
              adminToken={adminVaultToken}
              adminExpiresAtMs={adminVaultExpiresAt}
              onSessionChange={(nextToken, nextExpiresAt) => {
                setAdminVaultToken(nextToken);
                setAdminVaultExpiresAt(nextExpiresAt);
              }}
            />
          )}

          {activeSection === 'github_openclaw' && (
            <GitHubOpenClawCenterView
              adminToken={adminVaultToken}
              projects={projects}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
            />
          )}

          {activeSection === 'cloud_infra' && (
            <CloudflareControlCenterView
              adminToken={adminVaultToken}
              onOpenAgentsCenter={() => setActiveSection('agents')}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
              onOpenPhoneGuard={() => setActiveSection('phone_guard')}
              onOpenGitHubOpenClaw={() => setActiveSection('github_openclaw')}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              integrations={integrations}
              engineStatus={engineStatus}
              wsEndpoint={wsEndpoint}
              activeTask={activeTask}
              whatsAppConfig={whatsAppConfig}
              whatsAppOutbox={whatsAppOutbox}
              incomingWhatsAppCommands={incomingWhatsAppCommands}
              onSimulateIncomingWhatsApp={handleSimulateIncomingWhatsApp}
              onRefreshIncomingWhatsApp={handleRefreshIncomingWhatsApp}
              onUpdateWhatsAppConfig={setWhatsAppConfig}
              onDispatchWhatsAppReport={handleDispatchWhatsAppReport}
              onFlushPendingWhatsApp={handleFlushPendingWhatsApp}
              onUpdateIntegration={(updated) =>
                setIntegrations((prev) =>
                  prev.map((item) => (item.id === updated.id ? updated : item))
                )
              }
              onConnectEngine={handleConnectEngine}
              onDisconnectEngine={handleDisconnectEngine}
              onOpenKeyCenter={() => setActiveSection('api_keys')}
            />
          )}
          </ViewErrorBoundary>
          </div>
        </main>
      </div>

      <NewTaskModal
        open={newTaskModalOpen}
        projects={projects}
        agents={agents}
        activeRulesCount={activeRulesCount}
        onClose={() => setNewTaskModalOpen(false)}
        onCreateTask={handleCreateTask}
      />

      {!isExternalAssistantMode && (
        <MobileBottomNav
          activeSection={activeSection}
          onSelectSection={setActiveSection}
        />
      )}

      <FloatingAgentCallWindow
        alert={floatingAlert}
        soundPreset={alertPrefs.soundPreset}
        whatsAppReport={latestWhatsAppReport}
        rulesSummary={agentRulesService.buildPrimaryRulesReferenceSummary(agentRules)}
        onFloatingReplySync={(userPrompt, agentReply, taskId) => {
          const nowTime = new Date().toTimeString().slice(0, 8);
          if (taskId) {
            setTasks((prev) =>
              prev.map((t) =>
                t.id === taskId
                  ? {
                      ...t,
                      terminalLogs: [
                        ...t.terminalLogs,
                        {
                          id: `flt-u-${Date.now()}`,
                          timestamp: nowTime,
                          level: 'info',
                          text: `تحدثت مع الإشعار العائم: ${userPrompt}`,
                        },
                        {
                          id: `flt-a-${Date.now() + 1}`,
                          timestamp: nowTime,
                          level: 'success',
                          text: `رد الوكيل: ${agentReply}`,
                        },
                      ],
                    }
                  : t
              )
            );
          }
          void handleDispatchCustomWhatsAppReport({
            taskId,
            title: floatingAlert?.title || 'محادثة الإشعار العائم',
            eventSummary: 'رد تلقائي بعد التحدث مع الإشعار العائم',
            userPrompt,
            replyText: agentReply,
            eventKind: 'task_completed',
          });
        }}
        onApproveDecision={(approvedAlert, customNote) => {
          const nowTime = new Date().toTimeString().slice(0, 8);
          if (approvedAlert.taskId === 'phone-approval') {
            handleApprovePhoneAction();
            setFloatingAlert(null);
            return;
          }
          if (approvedAlert.taskId) {
            setTasks((prev) =>
              prev.map((t) =>
                t.id === approvedAlert.taskId
                  ? {
                      ...t,
                      status: 'active',
                      terminalLogs: customNote
                        ? [
                            ...t.terminalLogs,
                            {
                              id: `note-${Date.now()}`,
                              timestamp: nowTime,
                              level: 'info',
                              text: `رد المستخدم من النافذة العائمة: ${customNote}`,
                            },
                          ]
                        : t.terminalLogs,
                    }
                  : t
              )
            );
          }
          if (engineStatus === 'demo_simulation') {
            setDemoPlaying(false);
            setDemoFrameIndex(5);
            applyDemoFrame(5, { suppressFloatingAlert: true });
          }
          setFloatingAlert(null);
          setNoticeBanner(
            customNote
              ? `تم إرسال ردك للوكيل ("${customNote}") واستئناف التنفيذ.`
              : 'تم تسجيل موافقتك الصريحة واستئناف تنفيذ المهمة.'
          );
        }}
        onRejectDecision={(rejectedAlert, customNote) => {
          const nowTime = new Date().toTimeString().slice(0, 8);
          if (rejectedAlert.taskId === 'phone-approval') {
            handleRejectPhoneAction();
            setFloatingAlert(null);
            return;
          }
          if (rejectedAlert.taskId) {
            setTasks((prev) =>
              prev.map((t) =>
                t.id === rejectedAlert.taskId
                  ? {
                      ...t,
                      status: 'paused',
                      terminalLogs: customNote
                        ? [
                            ...t.terminalLogs,
                            {
                              id: `rej-${Date.now()}`,
                              timestamp: nowTime,
                              level: 'warn',
                              text: `رفض المستخدم مع ملاحظة: ${customNote}`,
                            },
                          ]
                        : t.terminalLogs,
                    }
                  : t
              )
            );
          }
          setDemoPlaying(false);
          setFloatingAlert(null);
          setNoticeBanner('تم رفض الخطوة وإيقاف المهمة بأمان التزاماً بقواعدك المرجعية.');
        }}
        onSelectDecisionChoice={(selectedAlert, choice) => {
          if (choice.actionKind === 'open_rules') {
            setFloatingAlert(null);
            setActiveSection('rules');
            return;
          }
          if (choice.actionKind === 'reject' || choice.tone === 'no') {
            if (selectedAlert.taskId === 'phone-approval') {
              handleRejectPhoneAction();
              setFloatingAlert(null);
              return;
            }
            if (selectedAlert.taskId) {
              const nowTime = new Date().toTimeString().slice(0, 8);
              setTasks((prev) =>
                prev.map((t) =>
                  t.id === selectedAlert.taskId
                    ? {
                        ...t,
                        status: 'paused',
                        terminalLogs: [
                          ...t.terminalLogs,
                          {
                            id: `choice-rej-${Date.now()}`,
                            timestamp: nowTime,
                            level: 'warn',
                            text: `اختار المستخدم من النافذة العائمة: ${choice.label}`,
                          },
                        ],
                      }
                    : t
                )
              );
            }
            setDemoPlaying(false);
            setFloatingAlert(null);
            setNoticeBanner(`تم تنفيذ اختيارك ("${choice.label}") وإيقاف الخطوة بأمان.`);
            return;
          }
          if (selectedAlert.taskId === 'phone-approval') {
            handleApprovePhoneAction();
            setFloatingAlert(null);
            return;
          }
          if (selectedAlert.taskId) {
            const nowTime = new Date().toTimeString().slice(0, 8);
            setTasks((prev) =>
              prev.map((t) =>
                t.id === selectedAlert.taskId
                  ? {
                      ...t,
                      status: 'active',
                      terminalLogs: [
                        ...t.terminalLogs,
                        {
                          id: `choice-ok-${Date.now()}`,
                          timestamp: nowTime,
                          level: 'info',
                          text: `اختار المستخدم من النافذة العائمة: ${choice.label}`,
                        },
                      ],
                    }
                  : t
              )
            );
          }
          setFloatingAlert(null);
          setNoticeBanner(`تم تنفيذ اختيارك ("${choice.label}") واستئناف العمل.`);
        }}
        onSendPhoneCommand={handleStartPhoneCommand}
        onOpenRulesPage={() => setActiveSection('rules')}
        onOpenSettings={() => setActiveSection('settings')}
        onOpenTaskWindow={handleOpenTaskWindow}
        alwaysFloatingActive={alwaysFloatingWindow}
        onToggleAlwaysFloating={() => setAlwaysFloatingWindow((v) => !v)}
        onDismiss={() => setFloatingAlert(null)}
      />

      <AgentCompanionOverlay
        activeSection={activeSection}
        activeTask={activeTask}
        tasks={tasks}
        agents={agents}
        rules={agentRules}
        projects={projects}
        engineStatus={engineStatus}
        demoPlaying={demoPlaying}
        demoFrameIndex={demoFrameIndex}
        actionLog={userActionLog}
        onRecordAction={handleRecordUserAction}
        onSelectSection={setActiveSection}
        onOpenNewTask={() => setNewTaskModalOpen(true)}
        onOpenTaskWindow={handleOpenTaskWindow}
        onCreateTaskFromChat={handleCreateTaskFromChat}
        onScheduleTaskFromChat={handleScheduleTaskFromChat}
        onBuildAppFromChat={handleBuildAppFromChat}
        onTriggerDecisionAlert={(title, question, taskId, choices) =>
          triggerAgentFloatingAlert({
            kind: 'agent_needs_user',
            title,
            egyptianMessage: question,
            detail: question,
            taskId,
            requiresDecision: true,
            decisionStatus: 'pending',
            choices,
          })
        }
        onAutoSyncCommandResult={(payload: ChatCommandSyncPayload) => {
          void handleDispatchCustomWhatsAppReport({
            taskId: payload.taskId,
            title: payload.title,
            eventSummary: 'أمر صوتي منفّذ من المساعد الشخصي للعميد',
            userPrompt: payload.promptText,
            replyText: payload.replyText,
            links: payload.links,
            eventKind: 'task_completed',
          });
        }}
        onOpenSiteInBrowser={handleBrowseAndOpenSite}
        onExecutePhoneCommand={handleStartPhoneCommand}
        onOpenPhoneSurfacePiP={handleLaunchFloatingPiP}
        openCallRequested={openCallRequested}
        onCallRequestHandled={() => setOpenCallRequested(false)}
        externalStandalone={isExternalAssistantMode}
        onNavigateToStages={() => setActiveSection('stages')}
        onNavigateToSettings={() => setActiveSection('settings')}
      />

      <FloatingLiveSpeechOverlay />
    </div>
  );
}
