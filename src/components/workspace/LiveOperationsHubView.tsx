import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Code2,
  Cpu,
  ExternalLink,
  Globe,
  Layers,
  Loader2,
  MessageSquareText,
  MousePointer2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  Tv,
  Wifi,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { AgentTask, ScheduledTaskItem, SpecializedAgent } from '../../types/workspace';
import {
  developerOsClient,
  type DevOsOverviewResponse,
  type DevTaskRecord,
} from '../../services/developerOsClient';
import {
  telegramClient,
  type TelegramBotPublicRecord,
  type TelegramGatewayLiveRecord,
  type TelegramGatewaysReportResponse,
  type TelegramMiniAppRecord,
  type TelegramOverviewResponse,
} from '../../services/telegramClient';
import { resolveApiUrl } from '../../services/apiBaseUrl';

export type OperationsSubView = 'hub' | 'tasks_shorts' | 'telegram_shorts';

interface LiveOperationsHubViewProps {
  tasks: AgentTask[];
  agents: SpecializedAgent[];
  scheduledTasks: ScheduledTaskItem[];
  adminToken?: string | null;
  onOpenTaskWindow: (taskId: string) => void;
  onToggleTaskPause: (taskId: string) => void;
  onToggleScheduledTask: (scheduleId: string) => void;
  onCreateInstantTaskFromSchedule: (item: ScheduledTaskItem) => void;
  onOpenChat: () => void;
  onOpenTelegramStudio: () => void;
  onOpenAgentsView: () => void;
  onOpenDevOsView: () => void;
  onOpenBrowserView: () => void;
}

type LiveTaskKind =
  | 'browser_app'
  | 'telegram_bot'
  | 'telegram_miniapp'
  | 'dev_pipeline'
  | 'scheduled_job';

interface UnifiedScheduleRow {
  id: string;
  source: 'workspace' | 'dev_os' | 'telegram' | 'scheduled';
  taskKind: LiveTaskKind;
  sourceLabel: string;
  title: string;
  description: string;
  assignedAgentName: string;
  assignedAgentCode: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  stageLabel: string;
  progress: number;
  accuracyPct: number;
  scheduleTimeLabel: string;
  durationLabel: string;
  startedAtMs: number | null;
  liveStatus: 'running' | 'completed' | 'waiting_approval' | 'scheduled' | 'error' | 'paused';
  statusArabic: string;
  backgroundCommand: string;
  logsPreview: string[];
  stepsDone: number;
  stepsTotal: number;
  metricsLogsCount: number;
  originalTaskId?: string;
  workspaceTask?: AgentTask;
  devTask?: DevTaskRecord;
  tgBot?: TelegramBotPublicRecord;
  tgMiniApp?: TelegramMiniAppRecord;
  scheduledItem?: ScheduledTaskItem;
  gatewayMatch?: TelegramGatewayLiveRecord;
}

function formatMsTime(ts?: number | null): string {
  if (!ts) return 'الآن';
  try {
    return new Date(ts).toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return 'الآن';
  }
}

function formatElapsedDuration(startedAtMs: number | null | undefined, nowMs: number, fallback: string): string {
  if (!startedAtMs || startedAtMs <= 0) return fallback;
  const diffSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function mapDevStatus(status: DevTaskRecord['status']): {
  liveStatus: UnifiedScheduleRow['liveStatus'];
  label: string;
} {
  switch (status) {
    case 'RUNNING':
    case 'QUEUED':
    case 'RETRYING':
      return { liveStatus: 'running', label: 'ينفذ بالخلفية' };
    case 'COMPLETED':
      return { liveStatus: 'completed', label: 'مكتمل' };
    case 'WAITING_APPROVAL':
      return { liveStatus: 'waiting_approval', label: 'بانتظار موافقة' };
    case 'FAILED':
    case 'CANCELLED':
      return { liveStatus: 'error', label: 'تعثر' };
    case 'PAUSED':
      return { liveStatus: 'paused', label: 'متوقف مؤقتاً' };
    default:
      return { liveStatus: 'scheduled', label: 'مجدول' };
  }
}

function mapWorkspaceStatus(status: AgentTask['status']): {
  liveStatus: UnifiedScheduleRow['liveStatus'];
  label: string;
} {
  switch (status) {
    case 'active':
      return { liveStatus: 'running', label: 'يعمل الآن' };
    case 'completed':
      return { liveStatus: 'completed', label: 'منجز' };
    case 'scheduled':
      return { liveStatus: 'scheduled', label: 'مجدول ذكياً' };
    case 'failed':
      return { liveStatus: 'error', label: 'يتطلب فحص' };
    case 'paused':
    default:
      return { liveStatus: 'paused', label: 'متوقف مؤقتاً' };
  }
}

export function LiveOperationsHubView({
  tasks,
  agents,
  scheduledTasks,
  adminToken,
  onOpenTaskWindow,
  onToggleTaskPause,
  onToggleScheduledTask,
  onCreateInstantTaskFromSchedule,
  onOpenChat,
  onOpenTelegramStudio,
  onOpenAgentsView,
  onOpenDevOsView,
  onOpenBrowserView,
}: LiveOperationsHubViewProps) {
  const [subView, setSubView] = useState<OperationsSubView>('hub');
  const [devOsOverview, setDevOsOverview] = useState<DevOsOverviewResponse | null>(null);
  const [tgOverview, setTgOverview] = useState<TelegramOverviewResponse | null>(null);
  const [gatewayReport, setGatewayReport] = useState<TelegramGatewaysReportResponse | null>(null);
  const [loadingSync, setLoadingSync] = useState(false);
  const [verifyingGateways, setVerifyingGateways] = useState(false);
  const [livePolling, setLivePolling] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(Date.now());
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [filterMode, setFilterMode] = useState<
    'all' | 'running' | 'telegram' | 'scheduled' | 'waiting_approval' | 'completed'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'live_page' | 'direct_ai' | 'logs_code'>('live_page');
  const [inspectedGatewayId, setInspectedGatewayId] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);

  // Interactive test/command states inside Live Page Inspector
  const [directAiDraft, setDirectAiDraft] = useState('');
  const [directAiBusy, setDirectAiBusy] = useState(false);
  const [directAiReplies, setDirectAiReplies] = useState<Record<string, Array<{ at: string; prompt: string; reply: string }>>>({});
  const [botTestDraft, setBotTestDraft] = useState('/start');
  const [botTestBusy, setBotTestBusy] = useState(false);
  const [botTestLogs, setBotTestLogs] = useState<Record<string, Array<{ at: string; input: string; reply: string }>>>({});

  const syncAllTelemetry = useCallback(async () => {
    setLoadingSync(true);
    try {
      const [devRes, tgRes, gwRes] = await Promise.allSettled([
        developerOsClient.getOverview(),
        telegramClient.getOverview(adminToken),
        telegramClient.getGatewaysLiveStatus(adminToken),
      ]);
      if (devRes.status === 'fulfilled' && devRes.value?.ok) {
        setDevOsOverview(devRes.value);
      }
      if (tgRes.status === 'fulfilled' && tgRes.value?.data?.ok) {
        setTgOverview(tgRes.value.data);
      }
      if (gwRes.status === 'fulfilled' && gwRes.value?.data?.ok) {
        setGatewayReport(gwRes.value.data);
      }
      setLastSyncedAt(Date.now());
    } finally {
      setLoadingSync(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void syncAllTelemetry();
  }, [syncAllTelemetry]);

  useEffect(() => {
    if (!livePolling) return;
    const timer = window.setInterval(() => {
      void syncAllTelemetry();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [livePolling, syncAllTelemetry]);

  useEffect(() => {
    if (!livePolling && !inspectedTaskId) return;
    const ticker = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(ticker);
  }, [livePolling, inspectedTaskId]);

  const handleOpenAndVerifyTelegramGateways = useCallback(async () => {
    setSubView('telegram_shorts');
    setVerifyingGateways(true);
    setStatusFeedback(null);
    try {
      const res = await telegramClient.verifyAllGateways(true, adminToken);
      if (res.data?.ok) {
        setGatewayReport(res.data);
        setLastSyncedAt(Date.now());
        setStatusFeedback(
          `تم فحص ${res.data.summary.totalGateways} بوابة تيليجرام بالوقت الفعلي: ${res.data.summary.verifiedWorking} تعمل بنجاح.`
        );
      } else {
        const snap = await telegramClient.getGatewaysLiveStatus(adminToken);
        if (snap.data?.ok) {
          setGatewayReport(snap.data);
          setLastSyncedAt(Date.now());
        }
        if (res.status === 401) {
          setStatusFeedback(
            'تم عرض الفحص المباشر للحالة. لإجراء فحص getMe/node --test الكامل، افتح جلسة الخزنة (API Keys).'
          );
        }
      }
    } finally {
      setVerifyingGateways(false);
    }
  }, [adminToken]);

  const handleVerifySingleBotPulse = useCallback(
    async (botId: string) => {
      setVerifyingGateways(true);
      try {
        await telegramClient.runBotAction(botId, { action: 'test' }, adminToken);
        await syncAllTelemetry();
      } finally {
        setVerifyingGateways(false);
      }
    },
    [adminToken, syncAllTelemetry]
  );

  const unifiedRows = useMemo<UnifiedScheduleRow[]>(() => {
    const rows: UnifiedScheduleRow[] = [];
    const gateways = gatewayReport?.gateways || [];

    for (const dt of devOsOverview?.tasks || []) {
      const st = mapDevStatus(dt.status);
      const isTg =
        dt.title.includes('تيليجرام') ||
        dt.title.toLowerCase().includes('telegram') ||
        dt.requiredTools.some((t) => t.toLowerCase().includes('telegram'));
      const totalSteps = Math.max(dt.subSteps.length, 1);
      const doneSteps = dt.subSteps.filter((s) => s.status === 'completed').length;
      const computedPct = Math.round((doneSteps / totalSteps) * 100);
      const progress = dt.status === 'COMPLETED' ? 100 : computedPct;
      const lastLog = dt.logs[dt.logs.length - 1]?.message;
      const latestTool = dt.subSteps.find((s) => s.status === 'running' || s.status === 'completed')?.toolName;

      rows.push({
        id: `dev-${dt.id}`,
        source: isTg ? 'telegram' : 'dev_os',
        taskKind: 'dev_pipeline',
        sourceLabel: isTg ? 'مسار تيليجرام بالخلفية' : 'مسار تنفيذ ذكي',
        title: dt.title,
        description: dt.description || lastLog || 'تنفيذ تلقائي موزع عبر وكلاء MADAR',
        assignedAgentName: dt.assignedAgentCode || 'ORCHESTRATOR',
        assignedAgentCode: dt.assignedAgentCode || 'ORCHESTRATOR',
        priority: dt.priority || 'high',
        stageLabel: `${doneSteps}/${totalSteps} خطوات`,
        progress,
        accuracyPct: dt.status === 'FAILED' ? Math.max(0, computedPct - 10) : progress,
        scheduleTimeLabel: formatMsTime(dt.updatedAtMs || dt.createdAtMs),
        durationLabel: formatElapsedDuration(
          dt.startedAtMs || dt.createdAtMs,
          dt.status === 'COMPLETED' || dt.status === 'FAILED' ? dt.updatedAtMs : nowMs,
          dt.attempts > 1 ? `محاولة ${dt.attempts}` : '00:00'
        ),
        startedAtMs: dt.startedAtMs || dt.createdAtMs,
        liveStatus: st.liveStatus,
        statusArabic: st.label,
        backgroundCommand: latestTool
          ? `$ madar-exec --agent ${dt.assignedAgentCode} --tool ${latestTool}`
          : `$ madar-agent dispatch "${dt.title.slice(0, 32)}"`,
        logsPreview: dt.logs.slice(-6).map((l) => `[${l.level}] ${l.message}`),
        stepsDone: doneSteps,
        stepsTotal: totalSteps,
        metricsLogsCount: dt.logs.length,
        devTask: dt,
      });
    }

    for (const wt of tasks) {
      const st = mapWorkspaceStatus(wt.status);
      const doneSteps = wt.steps.filter((s) => s.status === 'completed').length;
      const totalSteps = Math.max(wt.steps.length, 1);
      const realStepPct = Math.round((doneSteps / totalSteps) * 100);
      const cmdLog = [...wt.terminalLogs].reverse().find((l) => l.level === 'cmd');
      rows.push({
        id: `ws-${wt.id}`,
        source: 'workspace',
        taskKind: 'browser_app',
        sourceLabel: wt.browserSession.generatedPreviewHtml ? 'صفحة تطبيق حي' : 'جلسة متصفح حي',
        title: wt.title,
        description: wt.arabicPrompt,
        assignedAgentName: wt.agentName,
        assignedAgentCode: wt.agentId,
        priority: wt.status === 'active' ? 'high' : 'medium',
        stageLabel: `${doneSteps}/${totalSteps} مراحل`,
        progress: wt.status === 'completed' ? 100 : wt.progress,
        accuracyPct: wt.status === 'failed' ? realStepPct : Math.max(realStepPct, wt.progress),
        scheduleTimeLabel: wt.startedAt || wt.updatedAt || 'الآن',
        durationLabel: wt.durationLabel || '00:00',
        startedAtMs: null,
        liveStatus: st.liveStatus,
        statusArabic: st.label,
        backgroundCommand: cmdLog?.text || `$ ai-runner execute --task ${wt.id}`,
        logsPreview: wt.terminalLogs.slice(-6).map((l) => l.text),
        stepsDone: doneSteps,
        stepsTotal: totalSteps,
        metricsLogsCount: wt.terminalLogs.length + wt.browserSession.actionEvents.length,
        originalTaskId: wt.id,
        workspaceTask: wt,
      });
    }

    for (const bot of tgOverview?.bots || []) {
      const isRunning = bot.status === 'running' || bot.pollingActiveInProcess;
      const hasErr = bot.status === 'error' || Boolean(bot.lastError);
      const gwMatch = gateways.find((g) => g.botId === bot.id);
      const checksDone = gwMatch ? gwMatch.checksPassed : bot.tokenStatus === 'verified' ? 2 : 1;
      const checksTotal = gwMatch ? gwMatch.checksTotal : 3;
      const realHealthPct = gwMatch
        ? Math.round((gwMatch.checksPassed / Math.max(gwMatch.checksTotal, 1)) * 100)
        : bot.messageCount > 0
          ? Math.round(((bot.messageCount - bot.errorCount) / Math.max(bot.messageCount, 1)) * 100)
          : isRunning
            ? 100
            : 50;

      rows.push({
        id: `tgbot-${bot.id}`,
        source: 'telegram',
        taskKind: 'telegram_bot',
        sourceLabel: 'بوابة بوت تيليجرام',
        title: bot.name,
        description: `${bot.runtimeMode === 'webhook' ? 'Webhook HTTPS' : 'Long Polling'} · ${bot.description}`,
        assignedAgentName: 'مهندس تيليجرام',
        assignedAgentCode: `@${bot.username.replace(/^@/, '')}`,
        priority: isRunning ? 'high' : 'medium',
        stageLabel: bot.tokenStatus === 'verified' ? 'موثق ويعمل' : 'جاهز محلياً',
        progress: realHealthPct,
        accuracyPct: realHealthPct,
        scheduleTimeLabel: formatMsTime(bot.lastActivityAtMs || bot.updatedAtMs),
        durationLabel: gwMatch ? `${gwMatch.latencyMs}ms` : bot.runtimeMode,
        startedAtMs: bot.lastActivityAtMs || bot.createdAtMs,
        liveStatus: hasErr ? 'error' : isRunning ? 'running' : bot.status === 'stopped' ? 'paused' : 'scheduled',
        statusArabic: hasErr ? 'تنبيه بوابة' : isRunning ? 'بث نشط' : bot.status === 'stopped' ? 'متوقف' : 'مهيأ',
        backgroundCommand: `$ tg-worker --bot ${bot.id} --mode ${bot.runtimeMode}`,
        logsPreview: [
          `الرسائل المعالجة: ${bot.messageCount} · الأخطاء: ${bot.errorCount}`,
          bot.lastError ? `آخر تنبيه: ${bot.lastError}` : 'لا توجد أخطاء نشطة بالبوابة',
        ],
        stepsDone: checksDone,
        stepsTotal: checksTotal,
        metricsLogsCount: bot.messageCount,
        tgBot: bot,
        gatewayMatch: gwMatch,
      });
    }

    for (const app of tgOverview?.miniApps || []) {
      const gwMatch = gateways.find((g) => g.miniAppId === app.id);
      const checksDone = gwMatch ? gwMatch.checksPassed : app.isPublished ? 2 : 1;
      const checksTotal = gwMatch ? gwMatch.checksTotal : 2;
      const pct = Math.round((checksDone / Math.max(checksTotal, 1)) * 100);
      rows.push({
        id: `tgapp-${app.id}`,
        source: 'telegram',
        taskKind: 'telegram_miniapp',
        sourceLabel: 'تطبيق تيليجرام مصغر',
        title: app.name,
        description: `${app.kind} · ${app.rtlSupported ? 'RTL عربي' : 'LTR'} · ${app.publicUrl || app.slug}`,
        assignedAgentName: 'مصمم Mini Apps',
        assignedAgentCode: `/${app.slug}`,
        priority: app.isPublished ? 'high' : 'medium',
        stageLabel: app.isPublished ? 'منشور حي' : 'مسودة محلية',
        progress: pct,
        accuracyPct: pct,
        scheduleTimeLabel: formatMsTime(app.updatedAtMs),
        durationLabel: gwMatch ? `${gwMatch.latencyMs}ms` : `${app.sessionTtlSec}s TTL`,
        startedAtMs: app.createdAtMs,
        liveStatus: app.isPublished ? 'running' : 'scheduled',
        statusArabic: app.isPublished ? 'صفحة حية' : 'مهيأ',
        backgroundCommand: `$ miniapp-serve --slug ${app.slug}`,
        logsPreview: [
          `الرابط: ${app.publicUrl || 'محلي'}`,
          `الجلسات الموثقة · مدة الجلسة ${app.sessionTtlSec}ث`,
        ],
        stepsDone: checksDone,
        stepsTotal: checksTotal,
        metricsLogsCount: gwMatch?.messageCount ?? 0,
        tgMiniApp: app,
        gatewayMatch: gwMatch,
      });
    }

    for (const st of scheduledTasks) {
      rows.push({
        id: `sch-${st.id}`,
        source: 'scheduled',
        taskKind: 'scheduled_job',
        sourceLabel: 'جدول ذكي',
        title: st.title,
        description: st.arabicPrompt,
        assignedAgentName: st.agentName,
        assignedAgentCode: st.agentId,
        priority: st.enabled ? 'medium' : 'low',
        stageLabel: st.recurrence === 'daily' ? 'يومي تلقائي' : st.recurrence === 'weekly' ? 'أسبوعي' : 'مرة واحدة',
        progress: st.enabled ? 100 : 0,
        accuracyPct: st.enabled ? 100 : 0,
        scheduleTimeLabel: `${st.date} ${st.time}`,
        durationLabel: st.timezone,
        startedAtMs: null,
        liveStatus: st.enabled ? 'scheduled' : 'paused',
        statusArabic: st.enabled ? 'مجدول ونشط' : 'معلّق',
        backgroundCommand: `$ madar-cron schedule "${st.date} ${st.time}" --agent ${st.agentId}`,
        logsPreview: [`موعد التشغيل القادم: ${st.date} ${st.time}`, `النمط: ${st.recurrence}`],
        stepsDone: st.enabled ? 1 : 0,
        stepsTotal: 1,
        metricsLogsCount: 1,
        scheduledItem: st,
      });
    }

    return rows;
  }, [devOsOverview, gatewayReport, nowMs, scheduledTasks, tasks, tgOverview]);

  const inspectedTask = useMemo(
    () => unifiedRows.find((r) => r.id === inspectedTaskId) || null,
    [inspectedTaskId, unifiedRows]
  );

  const inspectedGateway = useMemo(
    () => (gatewayReport?.gateways || []).find((g) => g.gatewayId === inspectedGatewayId) || null,
    [gatewayReport, inspectedGatewayId]
  );

  const openLivePageInspector = useCallback((row: UnifiedScheduleRow, tab: 'live_page' | 'direct_ai' | 'logs_code' = 'live_page') => {
    setInspectedTaskId(row.id);
    setInspectorTab(tab);
  }, []);

  const handleRowPrimaryAction = useCallback(
    async (row: UnifiedScheduleRow) => {
      setBusyRowId(row.id);
      setStatusFeedback(null);
      try {
        if (row.workspaceTask) {
          onToggleTaskPause(row.workspaceTask.id);
          setStatusFeedback(
            row.workspaceTask.status === 'paused'
              ? `تم استئناف مهمة "${row.title}" في الوقت الفعلي.`
              : `تم إيقاف مهمة "${row.title}" مؤقتاً.`
          );
        } else if (row.devTask) {
          const action: 'approve' | 'pause' | 'resume' | 'retry' =
            row.devTask.status === 'WAITING_APPROVAL'
              ? 'approve'
              : row.devTask.status === 'RUNNING' || row.devTask.status === 'QUEUED'
                ? 'pause'
                : row.devTask.status === 'FAILED'
                  ? 'retry'
                  : 'resume';
          await developerOsClient.transitionTask(row.devTask.id, action, adminToken);
          await syncAllTelemetry();
          setStatusFeedback(`تم تنفيذ إجراء (${action}) على مهمة "${row.title}" بنجاح.`);
        } else if (row.tgBot) {
          const isRunning = row.tgBot.status === 'running' || row.tgBot.pollingActiveInProcess;
          const act = isRunning ? 'test' : 'start';
          await telegramClient.runBotAction(row.tgBot.id, { action: act }, adminToken);
          await syncAllTelemetry();
          setStatusFeedback(
            act === 'test'
              ? `تم فحص بوت "${row.title}" وتحديث حالته الحية.`
              : `تم تشغيل بوابة بوت "${row.title}" الآن.`
          );
        } else if (row.tgMiniApp) {
          await handleOpenAndVerifyTelegramGateways();
        } else if (row.scheduledItem) {
          onToggleScheduledTask(row.scheduledItem.id);
          setStatusFeedback(
            row.scheduledItem.enabled
              ? `تم تعليق المهمة المجدولة "${row.title}".`
              : `تم تفعيل المهمة المجدولة "${row.title}".`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء على الخادم.';
        setStatusFeedback(msg);
      } finally {
        setBusyRowId(null);
      }
    },
    [
      adminToken,
      handleOpenAndVerifyTelegramGateways,
      onToggleScheduledTask,
      onToggleTaskPause,
      syncAllTelemetry,
    ]
  );

  const handleRunBotTestMessage = useCallback(
    async (botId: string) => {
      const txt = botTestDraft.trim() || '/start';
      setBotTestBusy(true);
      try {
        const res = await telegramClient.simulateTestingUpdate(
          {
            botId,
            scenario: 'message',
            text: txt,
          },
          adminToken
        );
        const replyText =
          res.data?.replyText ||
          res.data?.simulation?.replyText ||
          res.data?.message ||
          (res.data?.ok ? 'تمت معالجة الرسالة وتحديث سجل البوت الفعلي بنجاح.' : res.data?.error || 'تعذر الاختبار');
        setBotTestLogs((prev) => ({
          ...prev,
          [botId]: [
            ...(prev[botId] || []),
            { at: formatMsTime(Date.now()), input: txt, reply: String(replyText) },
          ],
        }));
        await syncAllTelemetry();
      } finally {
        setBotTestBusy(false);
      }
    },
    [adminToken, botTestDraft, syncAllTelemetry]
  );

  const handleSendDirectInstruction = useCallback(
    async (row: UnifiedScheduleRow) => {
      const instruction = directAiDraft.trim();
      if (!instruction) return;
      setDirectAiBusy(true);
      setDirectAiDraft('');
      try {
        let reply = '';
        if (row.tgBot) {
          const res = await telegramClient.developBotViaChat(row.tgBot.id, instruction, adminToken);
          reply = res.data?.summary || res.data?.message || res.data?.error || 'تم إرسال طلب تطوير البوت.';
        } else if (row.devTask) {
          const res = await developerOsClient.dispatchCentralIntelligence(
            `${instruction} (بخصوص المهمة: ${row.title})`,
            row.devTask.projectId,
            adminToken
          );
          reply = res.reportArabic || `تم إسناد الأمر للوكلاء: ${res.selectedAgents.join('، ')}`;
        } else {
          const res = await fetch(resolveApiUrl('/api/agent/chat'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: `بخصوص نافذة "${row.title}": ${instruction}`,
              mode: 'auto',
              activeTaskTitle: row.title,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as { replyText?: string; error?: string };
          reply = data.replyText || data.error || 'تم تسجيل التوجيه وتنفيذه بواسطة الوكيل.';
        }

        setDirectAiReplies((prev) => ({
          ...prev,
          [row.id]: [
            ...(prev[row.id] || []),
            { at: formatMsTime(Date.now()), prompt: instruction, reply },
          ],
        }));
        await syncAllTelemetry();
      } finally {
        setDirectAiBusy(false);
      }
    },
    [adminToken, directAiDraft, syncAllTelemetry]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (filterMode === 'running' && row.liveStatus !== 'running') return false;
      if (filterMode === 'telegram' && row.source !== 'telegram') return false;
      if (filterMode === 'scheduled' && row.liveStatus !== 'scheduled') return false;
      if (filterMode === 'waiting_approval' && row.liveStatus !== 'waiting_approval') return false;
      if (filterMode === 'completed' && row.liveStatus !== 'completed') return false;
      if (!q) return true;
      return `${row.title} ${row.description} ${row.assignedAgentName} ${row.backgroundCommand}`
        .toLowerCase()
        .includes(q);
    });
  }, [filterMode, searchQuery, unifiedRows]);

  const autoBackgroundFeed = useMemo(() => {
    const entries: Array<{ id: string; time: string; agent: string; cmd: string; level: string }> = [];
    for (const wt of tasks) {
      for (const log of wt.terminalLogs.slice(-3)) {
        entries.push({
          id: `${wt.id}-${log.id}`,
          time: log.timestamp,
          agent: wt.agentName,
          cmd: log.text,
          level: log.level,
        });
      }
    }
    for (const dt of (devOsOverview?.tasks || []).slice(0, 6)) {
      for (const lg of dt.logs.slice(-2)) {
        entries.push({
          id: `dev-${dt.id}-${lg.atMs}`,
          time: formatMsTime(lg.atMs),
          agent: dt.assignedAgentCode,
          cmd: lg.message,
          level: lg.level,
        });
      }
    }
    return entries.slice(0, 14);
  }, [devOsOverview, tasks]);

  const agentDistribution = useMemo(() => {
    const counts = new Map<string, { name: string; count: number; busy: boolean }>();
    for (const a of agents) {
      counts.set(a.name, { name: a.name, count: 0, busy: a.status === 'working' });
    }
    for (const row of unifiedRows) {
      const existing = counts.get(row.assignedAgentName) || {
        name: row.assignedAgentName,
        count: 0,
        busy: row.liveStatus === 'running',
      };
      existing.count += 1;
      if (row.liveStatus === 'running') existing.busy = true;
      counts.set(row.assignedAgentName, existing);
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [agents, unifiedRows]);

  const stats = useMemo(() => {
    const running = unifiedRows.filter((r) => r.liveStatus === 'running').length;
    const telegramCount = unifiedRows.filter((r) => r.source === 'telegram').length;
    const completed = unifiedRows.filter((r) => r.liveStatus === 'completed').length;
    const gatewaysLive = gatewayReport?.summary?.verifiedWorking ?? tgOverview?.bots?.length ?? 0;
    return {
      total: unifiedRows.length,
      running,
      telegramCount,
      completed,
      gatewaysLive,
    };
  }, [gatewayReport, tgOverview, unifiedRows]);

  const getTaskShortsTheme = (status: UnifiedScheduleRow['liveStatus']) => {
    if (status === 'running') {
      return {
        borderClass: 'border-amber-400/90 shadow-[0_14px_30px_-10px_rgba(251,191,36,0.45)]',
        statusTextClass: 'text-amber-300',
        chipDot: 'bg-amber-400',
        avatarGrad: 'from-amber-500 to-orange-600',
        topBadgeType: 'flame' as const,
      };
    }
    if (status === 'error') {
      return {
        borderClass: 'border-rose-500/90 shadow-[0_14px_30px_-10px_rgba(244,63,94,0.48)]',
        statusTextClass: 'text-rose-300',
        chipDot: 'bg-rose-500',
        avatarGrad: 'from-rose-500 to-red-700',
        topBadgeType: 'alert' as const,
      };
    }
    if (status === 'completed') {
      return {
        borderClass: 'border-emerald-400/90 shadow-[0_14px_30px_-10px_rgba(16,185,129,0.42)]',
        statusTextClass: 'text-emerald-300',
        chipDot: 'bg-emerald-400',
        avatarGrad: 'from-emerald-500 to-teal-600',
        topBadgeType: 'check' as const,
      };
    }
    return {
      borderClass: 'border-sky-400/85 shadow-[0_14px_30px_-10px_rgba(56,189,248,0.38)]',
      statusTextClass: 'text-sky-300',
      chipDot: 'bg-sky-400',
      avatarGrad: 'from-sky-500 to-blue-700',
      topBadgeType: 'schedule' as const,
    };
  };

  const getGatewayShortsTheme = (health: TelegramGatewayLiveRecord['healthState']) => {
    if (health === 'live_ok') {
      return {
        borderClass: 'border-emerald-400/90 shadow-[0_14px_30px_-10px_rgba(16,185,129,0.45)]',
        statusTextClass: 'text-emerald-300',
        chipDot: 'bg-emerald-400',
        avatarGrad: 'from-emerald-500 to-cyan-600',
        label: 'تعمل الآن',
      };
    }
    if (health === 'stopped') {
      return {
        borderClass: 'border-rose-500/90 shadow-[0_14px_30px_-10px_rgba(244,63,94,0.48)]',
        statusTextClass: 'text-rose-300',
        chipDot: 'bg-rose-500',
        avatarGrad: 'from-rose-500 to-red-700',
        label: 'متوقفة',
      };
    }
    return {
      borderClass: 'border-amber-400/90 shadow-[0_14px_30px_-10px_rgba(251,191,36,0.45)]',
      statusTextClass: 'text-amber-300',
      chipDot: 'bg-amber-400',
      avatarGrad: 'from-amber-500 to-orange-600',
      label: health === 'needs_token' ? 'تحتاج Token' : 'تحت الفحص',
    };
  };

  return (
    <div className="space-y-5">
      {/* Executive Operations Command Header */}
      <section className="relative overflow-hidden rounded-[26px] border border-slate-200/90 bg-white p-5 sm:p-7 shadow-[0_14px_38px_-20px_rgba(15,23,42,0.14)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_90%_0%,rgba(37,99,235,0.06),transparent_65%),radial-gradient(ellipse_45%_40%_at_10%_100%,rgba(16,185,129,0.05),transparent_60%)]"
        />

        <div className="relative space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-2 max-w-3xl">
              {/* Unboxed typographic telemetry metadata */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
                <span className="font-semibold text-blue-700">تنفيذ ذكي تلقائي بالخلفية</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  {livePolling && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                  )}
                  <span>{livePolling ? 'مراقبة حية نشطة' : 'مراقبة متوقفة مؤقتاً'}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11.5px] text-slate-500 tabular-nums">
                  آخر مزامنة {formatMsTime(lastSyncedAt)}
                </span>
              </div>

              <h1 className="font-display text-lg sm:text-2xl font-bold text-slate-900 leading-relaxed [text-wrap:balance]">
                مركز العمليات الذكية وتوزيع المهام التلقائي
              </h1>

              <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
                تحدّث مع الذكاء الاصطناعي ليوزع المهام على الوكلاء ويستدعي أوامر الخلفية والاختبارات وبوتات تيليجرام تلقائياً دون أي تشغيل يدوي للطرفية.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {subView !== 'hub' && (
                <button
                  type="button"
                  onClick={() => setSubView('hub')}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowRight className="h-4 w-4" />
                  <span>العودة للجدول</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenChat}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <MessageSquareText className="h-4 w-4 text-emerald-400" />
                <span>أمر جديد بالمحادثة</span>
              </button>
              <button
                type="button"
                onClick={() => setLivePolling((p) => !p)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                {livePolling ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{livePolling ? 'إيقاف التحديث' : 'تشغيل التحديث'}</span>
              </button>
              <button
                type="button"
                onClick={() => void syncAllTelemetry()}
                disabled={loadingSync}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSync ? 'animate-spin text-blue-600' : ''}`} />
                <span>تحديث</span>
              </button>
            </div>
          </div>

          {/* Segmented Mode Navigation Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 border-t border-slate-100">
            <div
              role="tablist"
              aria-label="أوضاع عرض العمليات"
              className="inline-flex flex-wrap items-center gap-1 rounded-2xl bg-slate-100/90 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'hub'}
                onClick={() => setSubView('hub')}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl px-4 py-1.5 text-[13px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                  subView === 'hub'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-4 w-4 text-blue-600" />
                <span>جدول العمليات</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'tasks_shorts'}
                onClick={() => setSubView('tasks_shorts')}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl px-4 py-1.5 text-[13px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                  subView === 'tasks_shorts'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Tv className="h-4 w-4 text-amber-600" />
                <span>نوافذ المهام الحية</span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">{stats.total}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'telegram_shorts'}
                onClick={() => void handleOpenAndVerifyTelegramGateways()}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl px-4 py-1.5 text-[13px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                  subView === 'telegram_shorts'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Radio className="h-4 w-4 text-emerald-600" />
                <span>بوابات تيليجرام</span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">{stats.gatewaysLive}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenTelegramStudio}
              className="inline-flex min-h-[38px] items-center gap-1.5 text-[13px] font-semibold text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Send className="h-3.5 w-3.5" />
              <span>فتح مصنع بوتات تيليجرام</span>
            </button>
          </div>

          {/* Two Featured Quick-Launch Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={() => setSubView('tasks_shorts')}
              className={`group flex items-center justify-between gap-4 rounded-2xl border p-4 sm:p-5 text-right transition-all duration-200 hover:-translate-y-0.5 ${
                subView === 'tasks_shorts'
                  ? 'border-amber-300 bg-amber-50/70 shadow-sm'
                  : 'border-slate-800/90 bg-gradient-to-l from-[#111827] via-[#0F172A] to-[#1E293B] text-white shadow-sm hover:shadow-md'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl ${
                    subView === 'tasks_shorts'
                      ? 'bg-amber-500 text-white'
                      : 'bg-amber-400/15 text-amber-300 border border-amber-400/25'
                  }`}
                >
                  <Tv className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <p
                    className={`font-display text-[13px] sm:text-[15px] font-bold leading-normal ${
                      subView === 'tasks_shorts' ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    نوافذ المهام الحية بنمط شورتس
                  </p>
                  <p
                    className={`text-[11px] sm:text-xs leading-normal truncate ${
                      subView === 'tasks_shorts' ? 'text-slate-600' : 'text-slate-300'
                    }`}
                  >
                    شاشات هاتفية متوازية تعرض كل مهمة وأوامر الخلفية الآن ({stats.total})
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-xl px-3 py-2 text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                  subView === 'tasks_shorts'
                    ? 'bg-slate-900 text-white'
                    : 'bg-amber-400 text-slate-950 group-hover:bg-amber-300'
                }`}
              >
                عرض مباشر
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleOpenAndVerifyTelegramGateways()}
              className={`group flex items-center justify-between gap-3 rounded-2xl border p-4 sm:p-5 text-right transition-all duration-200 hover:-translate-y-0.5 ${
                subView === 'telegram_shorts'
                  ? 'border-emerald-300 bg-emerald-50/70 shadow-sm'
                  : 'border-slate-800/90 bg-gradient-to-l from-[#0B1D26] via-[#0F172A] to-[#0B2520] text-white shadow-sm hover:shadow-md'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div
                  className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl ${
                    subView === 'telegram_shorts'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/25'
                  }`}
                >
                  <Radio className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <p
                    className={`font-display text-[13px] sm:text-[15px] font-bold leading-normal ${
                      subView === 'telegram_shorts' ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    متابعة وفحص بوابات تيليجرام بالوقت الفعلي
                  </p>
                  <p
                    className={`text-[11px] sm:text-xs leading-normal truncate ${
                      subView === 'telegram_shorts' ? 'text-slate-600' : 'text-slate-300'
                    }`}
                  >
                    فحص فوري للبوتات وWebhooks وMini Apps ({stats.gatewaysLive} عاملة)
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-xl px-3 py-2 text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors ${
                  subView === 'telegram_shorts'
                    ? 'bg-slate-900 text-white'
                    : 'bg-emerald-400 text-slate-950 group-hover:bg-emerald-300'
                }`}
              >
                {verifyingGateways ? 'جاري الفحص...' : 'فحص ومتابعة'}
              </span>
            </button>
          </div>

          {statusFeedback && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-[13px] font-medium text-emerald-900 flex items-center justify-between gap-3">
              <span>{statusFeedback}</span>
              <button
                type="button"
                onClick={() => setStatusFeedback(null)}
                className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-950 transition-colors"
                aria-label="إغلاق التنبيه"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* VIEW MODE A: MAIN HUB */}
      {subView === 'hub' && (
        <div className="space-y-5">
          {/* Unified Architectural KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-[13px] font-medium text-slate-500 truncate">إجمالي العمليات</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <Workflow className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {stats.total}
              </p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500">مهام وأوامر موزعة</p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-[13px] font-medium text-slate-500 truncate">قيد التنفيذ الآن</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Zap className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {stats.running}
              </p>
              <p className="mt-1 text-[11px] sm:text-xs text-amber-700 font-medium">تعمل بالخلفية تلقائياً</p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-[13px] font-medium text-slate-500 truncate">عمليات تيليجرام</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                  <Send className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {stats.telegramCount}
              </p>
              <p className="mt-1 text-[11px] sm:text-xs text-slate-500">بوتات وتطبيقات مصغرة</p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-[13px] font-medium text-slate-500 truncate">مكتملة ومختبرة</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {stats.completed}
              </p>
              <p className="mt-1 text-[11px] sm:text-xs text-emerald-700 font-medium">اجتازت التحقق التلقائي</p>
            </div>
          </div>

          {/* Agent Work Distribution Strip */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Bot className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    توزيع المهام على الوكلاء المتخصصين
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAgentsView}
                className="text-[13px] font-semibold text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap shrink-0"
              >
                إدارة الوكلاء (+15)
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {agentDistribution.map((ag) => (
                <div
                  key={ag.name}
                  className={`rounded-xl border px-3.5 py-3 flex items-center justify-between gap-2.5 transition-colors ${
                    ag.busy
                      ? 'border-amber-200/90 bg-amber-50/45'
                      : 'border-slate-200/80 bg-slate-50/60'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[13px] font-semibold text-slate-900 truncate">{ag.name}</p>
                    <p className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-500">
                      {ag.busy && (
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                      )}
                      <span>{ag.busy ? 'ينفذ بالخلفية' : 'متاح للتوزيع'}</span>
                    </p>
                  </div>
                  <span className="font-display text-lg font-bold text-slate-900 tabular-nums shrink-0">
                    {ag.count}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Smart Task Schedule Table */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 mt-0.5">
                  <CalendarClock className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                    جدول المهام الذكي والتنفيذ التلقائي
                  </h2>
                  <p className="text-[13px] text-slate-500 mt-0.5">
                    متابعة الأوامر الصادرة بالمحادثة، عمليات تيليجرام، ومهام الخلفية الموزعة على الوكلاء
                  </p>
                </div>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="h-4 w-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث في المهام أو الوكلاء..."
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50/70 pr-10 pl-3.5 py-2 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none transition-colors"
                />
              </div>
            </div>

            {/* Clean Segmented Filter Tabs */}
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100/90 p-1">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'running', label: 'قيد التنفيذ' },
                  { id: 'telegram', label: 'تيليجرام' },
                  { id: 'scheduled', label: 'مجدولة' },
                  { id: 'waiting_approval', label: 'بانتظار موافقة' },
                  { id: 'completed', label: 'مكتملة' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    filterMode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200/90">
              <table className="w-full min-w-[780px] text-right">
                <thead className="bg-slate-50/90 text-xs font-semibold text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3.5">المهمة وأمر الخلفية</th>
                    <th className="px-4 py-3.5">الوكيل المسؤول</th>
                    <th className="px-4 py-3.5">التقدم والمرحلة</th>
                    <th className="px-4 py-3.5">الجدولة والتوقيت</th>
                    <th className="px-4 py-3.5">الحالة الحية</th>
                    <th className="px-4 py-3.5">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[13px]">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                        لا توجد مهام مطابقة للتصفية الحالية — يمكنك إنشاء مهمة جديدة من المحادثة الشاملة.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/75 transition-colors">
                        <td className="px-4 py-3.5 max-w-[310px]">
                          <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500 mb-1">
                            <span className="font-medium text-slate-600">{row.sourceLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                row.priority === 'critical' || row.priority === 'high'
                                  ? 'font-semibold text-rose-600'
                                  : 'text-slate-500'
                              }
                            >
                              {row.priority === 'high' || row.priority === 'critical' ? 'أولوية عالية' : 'تلقائي'}
                            </span>
                          </div>
                          <p className="font-display font-bold text-slate-900 truncate">{row.title}</p>
                          <p className="mt-1 font-mono text-[11px] text-slate-500 truncate" dir="ltr">
                            {row.backgroundCommand}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-800">
                            <Bot className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                            <span>{row.assignedAgentName}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 min-w-[150px]">
                          <div className="flex items-center justify-between text-xs mb-1.5">
                            <span className="text-slate-600">{row.stageLabel}</span>
                            <span className="font-display font-bold text-slate-900 tabular-nums">
                              {row.progress}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                row.liveStatus === 'completed'
                                  ? 'bg-emerald-500'
                                  : row.liveStatus === 'error'
                                    ? 'bg-rose-500'
                                    : 'bg-amber-500'
                              }`}
                              style={{ width: `${row.progress}%` }}
                            />
                          </div>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-mono text-xs text-slate-700 tabular-nums">
                            <Clock3 className="h-3.5 w-3.5 text-slate-400" />
                            <span>{row.scheduleTimeLabel}</span>
                          </div>
                          <span className="text-[11.5px] text-slate-500">{row.durationLabel}</span>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                              row.liveStatus === 'running'
                                ? 'text-amber-700'
                                : row.liveStatus === 'completed'
                                  ? 'text-emerald-700'
                                  : row.liveStatus === 'error'
                                    ? 'text-rose-700'
                                    : 'text-sky-700'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-2 w-2 rounded-full ${
                                row.liveStatus === 'running'
                                  ? 'bg-amber-500 animate-pulse'
                                  : row.liveStatus === 'completed'
                                    ? 'bg-emerald-500'
                                    : row.liveStatus === 'error'
                                      ? 'bg-rose-500'
                                      : 'bg-sky-500'
                              }`}
                            />
                            {row.statusArabic}
                          </span>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openLivePageInspector(row, 'live_page')}
                            className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                          >
                            فتح الصفحة الحية
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Read-Only Background Terminal Execution Stream */}
          <section className="rounded-2xl border border-slate-800 bg-[#0B1120] p-5 text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-800/90">
              <div className="flex items-center gap-2.5">
                <Terminal className="h-4 w-4 text-amber-400" />
                <h3 className="font-display text-sm sm:text-[15px] font-bold text-white">
                  سجل أوامر الخلفية والاختبارات التلقائية
                </h3>
              </div>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {autoBackgroundFeed.length} سجل مباشر
              </span>
            </div>

            <div className="mt-3.5 space-y-1.5 max-h-60 overflow-y-auto font-mono text-xs leading-relaxed" dir="ltr">
              {autoBackgroundFeed.length === 0 ? (
                <p className="text-slate-400 text-center py-5 font-sans text-sm" dir="rtl">
                  سيظهر هنا كل أمر ينفذه الذكاء الاصطناعي في الخلفية فور بدئه.
                </p>
              ) : (
                autoBackgroundFeed.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-2.5 rounded-lg bg-slate-900/75 px-3 py-2 border border-slate-800/70"
                  >
                    <span className="text-slate-500 shrink-0 tabular-nums">{item.time}</span>
                    <span className="text-sky-400 shrink-0 font-semibold">[{item.agent}]</span>
                    <span
                      className={
                        item.level === 'error'
                          ? 'text-rose-400'
                          : item.level === 'success'
                            ? 'text-emerald-400'
                            : item.level === 'cmd'
                              ? 'text-amber-300'
                              : 'text-slate-200'
                      }
                    >
                      {item.cmd}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* VIEW MODE B: ADAPTIVE REAL-TIME INTERACTIVE MINI-PAGE TASK WINDOWS */}
      {subView === 'tasks_shorts' && (
        <section className="rounded-[26px] bg-[#070A12] border border-slate-800 p-4 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 border border-amber-400/35 text-amber-300">
                <Tv className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-white">
                  نوافذ المهام الحية بالوقت الفعلي (رؤية وتفاعل مباشر)
                </h2>
                <p className="text-xs text-slate-400">
                  كل نافذة تتكيف مع نوع مهمتها وتعرض الصفحة أو البوت أو المسار الحي بمعدلات فعلية مع تحكم فوري
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleOpenAndVerifyTelegramGateways()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>فحص بوابات تيليجرام</span>
              </button>
              <button
                type="button"
                onClick={() => setSubView('hub')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>الجدول الذكي</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 max-w-6xl mx-auto">
            {unifiedRows.map((row) => {
              const theme = getTaskShortsTheme(row.liveStatus);
              const isBusy = busyRowId === row.id;
              const primaryActionLabel = row.workspaceTask
                ? row.workspaceTask.status === 'paused'
                  ? 'استئناف'
                  : 'إيقاف مؤقت'
                : row.devTask
                  ? row.devTask.status === 'WAITING_APPROVAL'
                    ? 'موافقة'
                    : row.devTask.status === 'RUNNING' || row.devTask.status === 'QUEUED'
                      ? 'إيقاف'
                      : row.devTask.status === 'FAILED'
                        ? 'إعادة'
                        : 'تشغيل'
                  : row.tgBot
                    ? row.tgBot.status === 'running' || row.tgBot.pollingActiveInProcess
                      ? 'فحص حي'
                      : 'تشغيل'
                    : row.tgMiniApp
                      ? 'فحص الصفحة'
                      : row.scheduledItem?.enabled
                        ? 'تعليق'
                        : 'تفعيل';

              return (
                <article
                  key={row.id}
                  data-window-title={row.title}
                  className={`group relative rounded-[24px] border-[1.5px] ${theme.borderClass} bg-gradient-to-b from-[#0E1628] via-[#090F1D] to-[#050811] overflow-hidden text-right transition-transform duration-200 hover:-translate-y-0.5 flex flex-col justify-between min-h-[430px]`}
                >
                  {/* Top Phone Chrome Header Bar with Real Accuracy & Live Timer */}
                  <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2 border-b border-white/10 bg-black/35">
                    <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900/90 border border-white/15 px-2 py-1 font-mono text-[11px] font-bold text-white tabular-nums">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          row.liveStatus === 'running' ? 'bg-amber-400 animate-ping' : theme.chipDot
                        }`}
                      />
                      <span>{row.progress}%</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-sky-300">{row.durationLabel}</span>
                    </div>

                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 truncate max-w-[140px]">
                      {row.taskKind === 'browser_app' ? (
                        <Globe className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      ) : row.taskKind === 'telegram_bot' || row.taskKind === 'telegram_miniapp' ? (
                        <Send className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      ) : row.taskKind === 'scheduled_job' ? (
                        <CalendarClock className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      ) : (
                        <Cpu className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                      )}
                      <span className="truncate">{row.sourceLabel}</span>
                    </div>
                  </div>

                  {/* Adaptive Interactive Live Mini-Page Body (Click to open Full Live Page) */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openLivePageInspector(row, 'live_page')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openLivePageInspector(row, 'live_page');
                      }
                    }}
                    className="flex-1 p-3 flex flex-col justify-between gap-2.5 cursor-pointer text-right focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    {/* 1) ADAPTIVE VIEW: BROWSER / LIVE BUILT APP PAGE */}
                    {row.taskKind === 'browser_app' && row.workspaceTask && (
                      <div className="rounded-xl border border-white/12 bg-slate-950/90 overflow-hidden flex flex-col flex-1">
                        <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-900/95 border-b border-white/10" dir="ltr">
                          <span className="font-mono text-[10px] text-sky-300 truncate">
                            {row.workspaceTask.browserSession.currentUrl}
                          </span>
                          <span className="font-mono text-[9.5px] text-emerald-400 shrink-0">
                            {row.workspaceTask.browserSession.sessionState}
                          </span>
                        </div>

                        {row.workspaceTask.browserSession.generatedPreviewHtml ? (
                          <div className="relative flex-1 min-h-[168px] bg-white overflow-hidden">
                            <iframe
                              title={row.title}
                              sandbox="allow-scripts"
                              srcDoc={row.workspaceTask.browserSession.generatedPreviewHtml}
                              className="pointer-events-none h-[340px] w-[200%] origin-top-right scale-50 border-0 bg-white"
                            />
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-slate-950/85 to-transparent" />
                          </div>
                        ) : (
                          <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                            <div className="flex items-center justify-between gap-2 text-[10.5px]">
                              <span className="text-slate-200 font-semibold truncate">
                                {row.workspaceTask.browserSession.pageTitle}
                              </span>
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-amber-300 shrink-0">
                                <MousePointer2 className="h-3 w-3" />
                                {Math.round(row.workspaceTask.browserSession.cursor.xPercent)}%,
                                {Math.round(row.workspaceTask.browserSession.cursor.yPercent)}%
                              </span>
                            </div>

                            <div className="space-y-1">
                              {row.workspaceTask.steps.slice(0, 3).map((stp) => (
                                <div key={stp.id} className="flex items-center justify-between gap-1.5 text-[10.5px] rounded-lg bg-white/5 px-2 py-1">
                                  <span className="text-slate-200 truncate">{stp.title}</span>
                                  <span
                                    className={`font-mono text-[10px] shrink-0 ${
                                      stp.status === 'completed'
                                        ? 'text-emerald-400'
                                        : stp.status === 'current'
                                          ? 'text-amber-300'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {stp.status === 'completed' ? '✓' : stp.status === 'current' ? '●' : '○'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2) ADAPTIVE VIEW: TELEGRAM BOT LIVE SCREEN */}
                    {row.taskKind === 'telegram_bot' && row.tgBot && (
                      <div className="rounded-xl border border-emerald-400/25 bg-[#0A1926] p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                          <span className="text-emerald-300 truncate" dir="ltr">
                            {row.assignedAgentCode}
                          </span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                            {row.tgBot.runtimeMode === 'webhook' ? 'Webhook' : 'Polling'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10.5px] tabular-nums">
                          <div className="rounded-lg bg-black/45 border border-white/10 px-2 py-1.5">
                            <span className="block text-[9.5px] text-slate-400">الرسائل</span>
                            <span className="text-white font-bold">{row.tgBot.messageCount}</span>
                          </div>
                          <div className="rounded-lg bg-black/45 border border-white/10 px-2 py-1.5">
                            <span className="block text-[9.5px] text-slate-400">الأخطاء</span>
                            <span className={row.tgBot.errorCount > 0 ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                              {row.tgBot.errorCount}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          {(row.gatewayMatch?.checks || []).slice(0, 2).map((chk, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-1 text-[10.5px] rounded-lg bg-black/35 px-2 py-1">
                              <span className="text-slate-200 truncate">{chk.label}</span>
                              <span className={chk.ok ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                                {chk.ok ? '✓' : '!'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 3) ADAPTIVE VIEW: TELEGRAM MINI APP LIVE PAGE */}
                    {row.taskKind === 'telegram_miniapp' && row.tgMiniApp && (
                      <div className="rounded-xl border border-sky-400/25 bg-[#091624] p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-mono text-sky-300 truncate" dir="ltr">
                            /{row.tgMiniApp.slug}
                          </span>
                          <span className="text-[10px] text-emerald-300 font-semibold">
                            {row.tgMiniApp.isPublished ? 'منشور حي' : 'محلي'}
                          </span>
                        </div>
                        <div className="rounded-lg bg-black/45 border border-white/10 p-2 space-y-1 text-[10.5px]">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">النوع</span>
                            <span className="text-white font-mono">{row.tgMiniApp.kind}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">الاتجاه</span>
                            <span className="text-sky-300">{row.tgMiniApp.rtlSupported ? 'RTL عربي' : 'LTR'}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">مدة الجلسة</span>
                            <span className="text-white font-mono tabular-nums">{row.tgMiniApp.sessionTtlSec}s</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 4) ADAPTIVE VIEW: DEV PIPELINE MULTI-AGENT EXECUTION */}
                    {row.taskKind === 'dev_pipeline' && row.devTask && (
                      <div className="rounded-xl border border-white/12 bg-black/55 p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-sky-300">
                          <span className="truncate">{row.assignedAgentCode}</span>
                          <span className="text-slate-400 tabular-nums">{row.scheduleTimeLabel}</span>
                        </div>

                        <div className="space-y-1">
                          {row.devTask.subSteps.slice(0, 3).map((stp) => (
                            <div key={stp.stepId} className="flex items-center justify-between gap-1.5 rounded-lg bg-white/5 px-2 py-1 text-[10.5px]">
                              <span className="text-slate-200 truncate">{stp.title}</span>
                              <span className="font-mono text-[10px] shrink-0 text-amber-300">
                                {stp.status === 'completed' ? '✓' : stp.status === 'running' ? '⟳' : '•'}
                              </span>
                            </div>
                          ))}
                        </div>

                        <p className="font-mono text-[10px] text-slate-300/90 line-clamp-1" dir="ltr">
                          {row.backgroundCommand}
                        </p>
                      </div>
                    )}

                    {/* 5) ADAPTIVE VIEW: SCHEDULED SMART JOB */}
                    {row.taskKind === 'scheduled_job' && row.scheduledItem && (
                      <div className="rounded-xl border border-sky-400/20 bg-[#0A1322] p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="text-sky-300 font-semibold">{row.stageLabel}</span>
                          <span className="font-mono text-slate-300 tabular-nums">{row.scheduledItem.time}</span>
                        </div>
                        <div className="rounded-lg bg-black/45 border border-white/10 p-2 text-[11px] text-slate-200 space-y-1">
                          <p className="line-clamp-2 leading-relaxed">{row.description}</p>
                          <p className="font-mono text-[10px] text-slate-400">{row.scheduledItem.date} · {row.scheduledItem.timezone}</p>
                        </div>
                      </div>
                    )}

                    {/* Real Progress Bar + Title */}
                    <div className="space-y-1.5 pt-1">
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            row.liveStatus === 'completed'
                              ? 'bg-emerald-400'
                              : row.liveStatus === 'error'
                                ? 'bg-rose-500'
                                : row.liveStatus === 'running'
                                  ? 'bg-amber-400'
                                  : 'bg-sky-400'
                          }`}
                          style={{ width: `${row.progress}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${theme.chipDot}`} />
                            <span className={`text-[10.5px] font-semibold ${theme.statusTextClass}`}>
                              {row.statusArabic}
                            </span>
                          </div>
                          <h3 className="font-display text-sm font-bold text-white line-clamp-1">
                            {row.title}
                          </h3>
                        </div>
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/40 bg-gradient-to-br ${theme.avatarGrad} font-mono text-[10px] font-bold text-white`}
                        >
                          {row.source === 'telegram' ? 'TG' : row.source === 'workspace' ? 'UI' : 'AI'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Real Telemetry + Real Working Action Strip */}
                  <div className="px-3 pb-3 pt-2 border-t border-white/10 bg-black/45 space-y-2">
                    <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-300 tabular-nums">
                      <span>الخطوات {row.stepsDone}/{row.stepsTotal}</span>
                      <span>الدقة {row.accuracyPct}%</span>
                      <span>{row.metricsLogsCount} سجل</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => openLivePageInspector(row, 'live_page')}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white text-slate-950 px-2.5 py-1.5 text-[11px] font-bold hover:bg-sky-100 transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span>فتح كصفحة حية</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRowPrimaryAction(row)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-slate-900 text-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                        ) : (
                          <Zap className="h-3 w-3 text-amber-400 shrink-0" />
                        )}
                        <span>{primaryActionLabel}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* VIEW MODE C: REAL-TIME TELEGRAM GATEWAYS LIVE WINDOWS */}
      {subView === 'telegram_shorts' && (
        <section className="rounded-[26px] bg-[#070A12] border border-slate-800 p-4 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/15 border border-emerald-400/35 text-emerald-300">
                <Wifi className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-white">
                  المراقبة الحية لبوابات تيليجرام والتحقق الفوري
                </h2>
                <p className="text-xs text-slate-400 tabular-nums">
                  {gatewayReport
                    ? `الإجمالي: ${gatewayReport.summary.totalGateways} بوابة · تعمل بنجاح: ${gatewayReport.summary.verifiedWorking} · تحتاج انتباه: ${gatewayReport.summary.needsAttention}`
                    : 'جاري تحميل حالة بوابات تيليجرام...'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleOpenAndVerifyTelegramGateways()}
                disabled={verifyingGateways}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${verifyingGateways ? 'animate-spin' : ''}`} />
                <span>{verifyingGateways ? 'جاري الفحص الفعلي...' : 'إعادة فحص البوابات'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubView('tasks_shorts')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-400/15 border border-amber-400/35 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-400/25 transition-colors whitespace-nowrap"
              >
                <Tv className="h-3.5 w-3.5" />
                <span>نوافذ المهام</span>
              </button>
              <button
                type="button"
                onClick={onOpenTelegramStudio}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                <span>استوديو تيليجرام</span>
              </button>
            </div>
          </div>

          {!gatewayReport || gatewayReport.gateways.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
              <Send className="h-8 w-8 text-sky-400 mx-auto" />
              <p className="font-display text-base font-bold text-white">
                لا توجد بوابات تيليجرام منشأة بعد في الخادم المحلي
              </p>
              <p className="text-[13px] text-slate-400 max-w-md mx-auto leading-relaxed">
                اطلب من الذكاء الاصطناعي في المحادثة إنشاء بوت تيليجرام أو Mini App، وسيظهر هنا فوراً داخل نوافذ الفحص الحية.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onOpenChat}
                  className="min-h-[40px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  إنشاء بوت عبر المحادثة
                </button>
                <button
                  type="button"
                  onClick={onOpenTelegramStudio}
                  className="min-h-[40px] rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition-colors"
                >
                  فتح مصنع تيليجرام
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 max-w-6xl mx-auto">
              {gatewayReport.gateways.map((gw) => {
                const theme = getGatewayShortsTheme(gw.healthState);
                const healthPct = Math.round((gw.checksPassed / Math.max(gw.checksTotal, 1)) * 100);
                return (
                  <article
                    key={gw.gatewayId}
                    data-window-title={gw.name}
                    className={`group relative rounded-[24px] border-[1.5px] ${theme.borderClass} bg-gradient-to-b from-[#111827] via-[#09131D] to-[#05070C] overflow-hidden text-right transition-transform duration-200 hover:-translate-y-0.5 flex flex-col justify-between min-h-[410px]`}
                  >
                    <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2 border-b border-white/10 bg-black/35">
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900/90 border border-white/15 px-2 py-1 font-mono text-[11px] font-semibold text-white tabular-nums">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            gw.healthState === 'live_ok' ? 'bg-emerald-400 animate-ping' : theme.chipDot
                          }`}
                        />
                        <span>{healthPct}%</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-emerald-300">{gw.latencyMs}ms</span>
                      </div>
                      <span className="font-mono text-[10.5px] text-sky-300 truncate" dir="ltr">
                        {gw.usernameOrSlug}
                      </span>
                    </div>

                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setInspectedGatewayId(gw.gatewayId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setInspectedGatewayId(gw.gatewayId);
                        }
                      }}
                      className="flex-1 p-3 flex flex-col justify-between gap-2.5 cursor-pointer"
                    >
                      <div className="rounded-xl bg-black/60 border border-white/10 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-sky-300">
                          <span>{gw.runtimeMode}</span>
                          <span>{gw.kind === 'bot' ? 'BOT' : 'MINI APP'}</span>
                        </div>
                        {gw.checks.slice(0, 3).map((chk, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-1 text-[10.5px]">
                            <span className="text-slate-200 truncate">{chk.label}</span>
                            <span className={`shrink-0 font-bold ${chk.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                              {chk.ok ? '✓' : '•'}
                            </span>
                          </div>
                        ))}
                      </div>

                      {gw.recentEvents.length > 0 && (
                        <p className="text-[10.5px] text-slate-300/90 line-clamp-2 font-mono px-0.5 leading-relaxed">
                          › {gw.recentEvents[0]}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="min-w-0">
                          <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${theme.statusTextClass}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${theme.chipDot}`} />
                            {theme.label}
                          </span>
                          <h3 className="font-display text-sm font-bold text-white line-clamp-1">{gw.name}</h3>
                        </div>
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/40 bg-gradient-to-br ${theme.avatarGrad} font-mono text-[10px] font-bold text-white`}
                        >
                          {gw.kind === 'bot' ? 'BOT' : 'APP'}
                        </div>
                      </div>
                    </div>

                    <div className="px-3 pb-3 pt-2 border-t border-white/10 bg-black/45 space-y-2">
                      <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-300 tabular-nums">
                        <span>فحوصات {gw.checksPassed}/{gw.checksTotal}</span>
                        <span>رسائل {gw.messageCount}</span>
                        <span>أخطاء {gw.errorCount}</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setInspectedGatewayId(gw.gatewayId)}
                          className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white text-slate-950 px-2.5 py-1.5 text-[11px] font-bold hover:bg-emerald-100 transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span>فتح التفاعل الحي</span>
                        </button>
                        {gw.botId ? (
                          <button
                            type="button"
                            disabled={verifyingGateways}
                            onClick={() => void handleVerifySingleBotPulse(gw.botId!)}
                            className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-slate-900 text-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <ShieldCheck className="h-3 w-3 text-emerald-400 shrink-0" />
                            <span>فحص البوت</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={onOpenTelegramStudio}
                            className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-slate-900 text-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            <Smartphone className="h-3 w-3 text-sky-400 shrink-0" />
                            <span>استوديو التطبيق</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* FULL INTERACTIVE LIVE PAGE INSPECTOR MODAL FOR TASK WINDOW */}
      {inspectedTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-5"
          onClick={() => setInspectedTaskId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            {/* Header with Real Live Metrics */}
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-blue-700">
                    <span>{inspectedTask.sourceLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{inspectedTask.assignedAgentName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-600 tabular-nums">{inspectedTask.durationLabel}</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900 truncate">
                    {inspectedTask.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">{inspectedTask.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedTaskId(null)}
                  className="rounded-xl p-2 text-slate-500 hover:bg-slate-200/70 transition-colors shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Real Telemetry Bar + Live Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/75 p-1">
                  <button
                    type="button"
                    onClick={() => setInspectorTab('live_page')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                      inspectorTab === 'live_page' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    الرؤية الحية للصفحة
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab('direct_ai')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                      inspectorTab === 'direct_ai' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    توجيه وتنفيذ مباشر
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab('logs_code')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                      inspectorTab === 'logs_code' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    السجل والأكواد ({inspectedTask.metricsLogsCount})
                  </button>
                </div>

                <div className="flex items-center gap-3 font-mono text-xs text-slate-700 tabular-nums">
                  <span>الإنجاز: <strong className="text-slate-950">{inspectedTask.progress}%</strong></span>
                  <span>الدقة: <strong className="text-emerald-700">{inspectedTask.accuracyPct}%</strong></span>
                  <span>الخطوات: <strong className="text-blue-700">{inspectedTask.stepsDone}/{inspectedTask.stepsTotal}</strong></span>
                </div>
              </div>
            </div>

            {/* Body Content — Acts as a Real Live Interactive Page */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {inspectorTab === 'live_page' && (
                <>
                  {/* Workspace Live Browser / HTML Page View */}
                  {inspectedTask.taskKind === 'browser_app' && inspectedTask.workspaceTask && (
                    <div className="space-y-4">
                      {inspectedTask.workspaceTask.browserSession.generatedPreviewHtml ? (
                        <div className="rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                          <div className="flex items-center justify-between gap-2 bg-slate-900 px-3.5 py-2 text-xs text-slate-200" dir="ltr">
                            <span className="font-mono truncate">{inspectedTask.workspaceTask.browserSession.currentUrl}</span>
                            <span className="text-emerald-400 font-semibold shrink-0">Live Interactive View</span>
                          </div>
                          <iframe
                            title={inspectedTask.title}
                            sandbox="allow-scripts"
                            srcDoc={inspectedTask.workspaceTask.browserSession.generatedPreviewHtml}
                            className="w-full h-[340px] border-0 bg-white"
                          />
                        </div>
                      ) : (
                        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-slate-900">
                              {inspectedTask.workspaceTask.browserSession.pageTitle}
                            </span>
                            <span className="font-mono text-blue-700" dir="ltr">
                              {inspectedTask.workspaceTask.browserSession.currentUrl}
                            </span>
                          </div>
                          <div className="space-y-2">
                            {inspectedTask.workspaceTask.steps.map((stp) => (
                              <div key={stp.id} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-900">{stp.title}</span>
                                <span className={`font-semibold ${stp.status === 'completed' ? 'text-emerald-600' : stp.status === 'current' ? 'text-amber-600' : 'text-slate-500'}`}>
                                  {stp.status === 'completed' ? 'مكتمل ✓' : stp.status === 'current' ? 'جاري التنفيذ' : 'منتظر'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Telegram Bot Live Interactive Console */}
                  {inspectedTask.taskKind === 'telegram_bot' && inspectedTask.tgBot && (
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-emerald-900">
                              وحدة اختبار وتشغيل البوت التفاعلية بالوقت الفعلي
                            </p>
                            <p className="text-[11.5px] text-emerald-700">
                              أرسل أمراً فعلياً للبوت ({inspectedTask.assignedAgentCode}) وشاهد استجابته الفورية على الخادم
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleVerifySingleBotPulse(inspectedTask.tgBot!.id)}
                              disabled={verifyingGateways}
                              className="min-h-[34px] rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              فحص الاتصال الحي
                            </button>
                          </div>
                        </div>

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRunBotTestMessage(inspectedTask.tgBot!.id);
                          }}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="text"
                            value={botTestDraft}
                            onChange={(e) => setBotTestDraft(e.target.value)}
                            placeholder="اكتب رسالة أو أمر للبوت (مثلاً: /start)"
                            className="flex-1 min-h-[40px] rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={botTestBusy}
                            className="min-h-[40px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            {botTestBusy ? 'جاري الإرسال...' : 'إرسال للبوت'}
                          </button>
                        </form>

                        {(botTestLogs[inspectedTask.tgBot.id] || []).length > 0 && (
                          <div className="space-y-2 max-h-44 overflow-y-auto pt-1">
                            {(botTestLogs[inspectedTask.tgBot.id] || []).map((entry, idx) => (
                              <div key={idx} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs space-y-1">
                                <div className="flex items-center justify-between text-[11px] text-slate-500">
                                  <span>أنت: <strong className="text-slate-900">{entry.input}</strong></span>
                                  <span className="font-mono tabular-nums">{entry.at}</span>
                                </div>
                                <p className="text-emerald-800 font-medium">{entry.reply}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Telegram Mini App Live Page View */}
                  {inspectedTask.taskKind === 'telegram_miniapp' && inspectedTask.tgMiniApp && (
                    <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 space-y-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">معلومات الصفحة المصغرة الحية</span>
                        <span className="font-mono text-sky-700" dir="ltr">/{inspectedTask.tgMiniApp.slug}</span>
                      </div>
                      <p className="text-slate-700">{inspectedTask.description}</p>
                      {inspectedTask.tgMiniApp.publicUrl && (
                        <p className="font-mono text-[11.5px] text-blue-700 bg-white border border-sky-200 rounded-xl px-3 py-2" dir="ltr">
                          {inspectedTask.tgMiniApp.publicUrl}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Dev OS Pipeline Sub-Steps Live Controls */}
                  {inspectedTask.taskKind === 'dev_pipeline' && inspectedTask.devTask && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">خطوات التنفيذ الفعلية بالخلفية</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              { id: 'approve', label: 'موافقة وتشغيل', show: inspectedTask.devTask.status === 'WAITING_APPROVAL' },
                              { id: 'pause', label: 'إيقاف مؤقت', show: inspectedTask.devTask.status === 'RUNNING' || inspectedTask.devTask.status === 'QUEUED' },
                              { id: 'resume', label: 'استئناف', show: inspectedTask.devTask.status === 'PAUSED' },
                              { id: 'retry', label: 'إعادة التنفيذ', show: inspectedTask.devTask.status === 'FAILED' || inspectedTask.devTask.status === 'CANCELLED' },
                            ] as const
                          )
                            .filter((b) => b.show)
                            .map((btn) => (
                              <button
                                key={btn.id}
                                type="button"
                                onClick={() => void handleRowPrimaryAction(inspectedTask)}
                                className="min-h-[34px] rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                              >
                                {btn.label}
                              </button>
                            ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        {inspectedTask.devTask.subSteps.map((stp) => (
                          <div
                            key={stp.stepId}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-bold text-slate-900">{stp.title}</p>
                              <p className="font-mono text-[11px] text-slate-500">
                                {stp.toolName} · محاولات: {stp.attempts}
                              </p>
                              {stp.outputSummary && (
                                <p className="text-[11.5px] text-emerald-700">{stp.outputSummary}</p>
                              )}
                              {stp.errorMessage && (
                                <p className="text-[11.5px] text-rose-600">{stp.errorMessage}</p>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded-lg px-2 py-1 text-[11px] font-bold ${
                                stp.status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : stp.status === 'running'
                                    ? 'bg-amber-100 text-amber-800'
                                    : stp.status === 'failed'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {stp.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Scheduled Smart Task Live Controls */}
                  {inspectedTask.taskKind === 'scheduled_job' && inspectedTask.scheduledItem && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900">جدولة ذكية نشطة</p>
                          <p className="text-slate-600 mt-0.5">
                            التوقيت: {inspectedTask.scheduledItem.date} {inspectedTask.scheduledItem.time} ({inspectedTask.scheduledItem.timezone})
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onToggleScheduledTask(inspectedTask.scheduledItem!.id)}
                            className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-800 hover:bg-slate-100"
                          >
                            {inspectedTask.scheduledItem.enabled ? 'تعليق الجدولة' : 'تفعيل الجدولة'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onCreateInstantTaskFromSchedule(inspectedTask.scheduledItem!);
                              setInspectedTaskId(null);
                            }}
                            className="min-h-[36px] rounded-xl bg-blue-600 px-3 py-1.5 font-bold text-white hover:bg-blue-700"
                          >
                            تنفيذ فوري الآن
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {inspectorTab === 'direct_ai' && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <p className="text-xs font-bold text-slate-900">
                      أرسل أمراً أو تعديلاً مباشراً لتنفيذه على "{inspectedTask.title}"
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSendDirectInstruction(inspectedTask);
                      }}
                      className="space-y-2.5"
                    >
                      <textarea
                        rows={3}
                        value={directAiDraft}
                        onChange={(e) => setDirectAiDraft(e.target.value)}
                        placeholder="مثلاً: راجع الأخطاء وأضف ميزة جديدة أو حدّث الواجهة..."
                        className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={directAiBusy || !directAiDraft.trim()}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {directAiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          <span>تنفيذ فوري بواسطة الذكاء الاصطناعي</span>
                        </button>
                      </div>
                    </form>
                  </div>

                  {(directAiReplies[inspectedTask.id] || []).map((item, idx) => (
                    <div key={idx} className="rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 text-xs space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-blue-800 font-semibold">
                        <span>طلبك: {item.prompt}</span>
                        <span className="font-mono tabular-nums">{item.at}</span>
                      </div>
                      <p className="text-slate-800 leading-relaxed">{item.reply}</p>
                    </div>
                  ))}
                </div>
              )}

              {inspectorTab === 'logs_code' && (
                <div className="space-y-4">
                  <div className="rounded-xl bg-[#0B1120] p-3.5 text-slate-100 font-mono text-xs space-y-1.5 max-h-60 overflow-y-auto" dir="ltr">
                    <div className="text-amber-300">{inspectedTask.backgroundCommand}</div>
                    {inspectedTask.logsPreview.map((lg, i) => (
                      <div key={i} className="text-slate-300 leading-relaxed">
                        › {lg}
                      </div>
                    ))}
                  </div>

                  {inspectedTask.workspaceTask && inspectedTask.workspaceTask.codeChanges.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                        <Code2 className="h-4 w-4 text-indigo-600" />
                        <span>الملفات والأكواد المرتبطة ({inspectedTask.workspaceTask.codeChanges.length})</span>
                      </div>
                      {inspectedTask.workspaceTask.codeChanges.slice(0, 3).map((cf) => (
                        <div key={cf.path} className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                          <div className="flex items-center justify-between text-xs font-mono text-slate-700" dir="ltr">
                            <span>{cf.path}</span>
                            <span className="text-emerald-700">+{cf.additions} / -{cf.deletions}</span>
                          </div>
                          <pre className="rounded-lg bg-slate-900 text-slate-200 p-2.5 text-[11px] font-mono overflow-x-auto max-h-36" dir="ltr">
                            {cf.content.slice(0, 600)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Page Links */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleRowPrimaryAction(inspectedTask)}
                disabled={busyRowId === inspectedTask.id}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
              >
                <Activity className="h-3.5 w-3.5 text-emerald-600" />
                <span>تحديث / تبديل الحالة</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {inspectedTask.originalTaskId && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = inspectedTask.originalTaskId!;
                      setInspectedTaskId(null);
                      onOpenTaskWindow(id);
                    }}
                    className="min-h-[40px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                  >
                    فتح في غرفة التحكم
                  </button>
                )}
                {inspectedTask.taskKind === 'browser_app' && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTaskId(null);
                      onOpenBrowserView();
                    }}
                    className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
                  >
                    فتح المتصفح المباشر
                  </button>
                )}
                {inspectedTask.source === 'telegram' && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTaskId(null);
                      onOpenTelegramStudio();
                    }}
                    className="min-h-[40px] rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors whitespace-nowrap"
                  >
                    فتح استوديو تيليجرام
                  </button>
                )}
                {inspectedTask.taskKind === 'dev_pipeline' && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTaskId(null);
                      onOpenDevOsView();
                    }}
                    className="min-h-[40px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    فتح نظام المطور OS
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInspectedTaskId(null)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Inspector Modal for Clicked Telegram Gateway Window */}
      {inspectedGateway && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
          onClick={() => setInspectedGatewayId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-emerald-700">
                  {inspectedGateway.kind === 'bot' ? 'بوابة بوت تيليجرام' : 'تطبيق Telegram Mini App'} ·{' '}
                  {inspectedGateway.runtimeMode} · {inspectedGateway.latencyMs}ms
                </p>
                <h3 className="font-display text-lg font-bold text-slate-900">{inspectedGateway.name}</h3>
                <p className="font-mono text-xs text-slate-500">{inspectedGateway.usernameOrSlug}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedGatewayId(null)}
                className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 transition-colors"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              {inspectedGateway.checks.map((chk, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs ${
                    chk.ok ? 'border-emerald-200 bg-emerald-50/70' : 'border-amber-200 bg-amber-50/70'
                  }`}
                >
                  <div>
                    <p className="font-semibold text-slate-900">{chk.label}</p>
                    <p className="text-[11.5px] text-slate-600 mt-0.5">{chk.detail}</p>
                  </div>
                  {chk.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  )}
                </div>
              ))}
            </div>

            {inspectedGateway.botId && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunBotTestMessage(inspectedGateway.botId!);
                }}
                className="flex items-center gap-2 pt-1"
              >
                <input
                  type="text"
                  value={botTestDraft}
                  onChange={(e) => setBotTestDraft(e.target.value)}
                  placeholder="اختبار رسالة حية (/start)..."
                  className="flex-1 min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={botTestBusy}
                  className="min-h-[38px] rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {botTestBusy ? 'يرسل...' : 'إرسال اختبار'}
                </button>
              </form>
            )}

            {inspectedGateway.botId && (botTestLogs[inspectedGateway.botId] || []).length > 0 && (
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {(botTestLogs[inspectedGateway.botId] || []).map((entry, i) => (
                  <div key={i} className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs">
                    <span className="font-semibold text-slate-900">{entry.input}:</span>{' '}
                    <span className="text-emerald-800">{entry.reply}</span>
                  </div>
                ))}
              </div>
            )}

            {inspectedGateway.lastError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                آخر خطأ مسجل: {inspectedGateway.lastError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {inspectedGateway.botId && (
                <button
                  type="button"
                  disabled={verifyingGateways}
                  onClick={() => void handleVerifySingleBotPulse(inspectedGateway.botId!)}
                  className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  اختبار البوابة الآن
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setInspectedGatewayId(null);
                  onOpenTelegramStudio();
                }}
                className="min-h-[40px] rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors whitespace-nowrap"
              >
                إدارة في استوديو تيليجرام
              </button>
              <button
                type="button"
                onClick={() => setInspectedGatewayId(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
