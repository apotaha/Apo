import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Bot,
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  ListTodo,
  Lock,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import {
  infraControlClient,
  type BrowserSessionRecord,
  type D1InspectResponse,
  type InfraOverviewResponse,
  type KvListItem,
  type LinuxNodeRecord,
  type QueueJobRecord,
  type R2ArtifactItem,
  type SecurityAuditEventRecord,
  type SemanticMemoryRecord,
  type WorkflowRunRecord,
} from '../../services/infraControlClient';

interface CloudflareControlCenterViewProps {
  adminToken: string | null;
  onOpenAgentsCenter: () => void;
  onOpenKeyCenter: () => void;
  onOpenPhoneGuard: () => void;
  onOpenGitHubOpenClaw?: () => void;
}

type InfraSubTab =
  | 'overview'
  | 'runtime_ai'
  | 'storage'
  | 'orchestration'
  | 'linux_openclaw'
  | 'security_audit';

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

export function CloudflareControlCenterView({
  adminToken,
  onOpenAgentsCenter,
  onOpenKeyCenter,
  onOpenPhoneGuard,
  onOpenGitHubOpenClaw,
}: CloudflareControlCenterViewProps) {
  const [activeTab, setActiveTab] = useState<InfraSubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [overview, setOverview] = useState<InfraOverviewResponse | null>(null);

  // Runtime & Workers AI & DO
  const [doData, setDoData] = useState<{
    deviceHub: Record<string, unknown>;
    agentDos: Array<{ agentId: string; name: string; doState: Record<string, unknown> }>;
  } | null>(null);
  const [aiPrompt, setAiPrompt] = useState('لخّص دور شبكة Cloudflare Edge في منصة مدار في سطرين بالعربية.');
  const [aiModel, setAiModel] = useState('@cf/meta/llama-3.1-8b-instruct');
  const [aiResult, setAiResult] = useState<{
    ok: boolean;
    mode: string;
    model: string;
    text: string;
    tokensEstimate: number;
    gatewayUsed: boolean;
    error?: string;
  } | null>(null);

  // Storage: KV, D1, R2
  const [kvPrefix, setKvPrefix] = useState('');
  const [kvKeys, setKvKeys] = useState<KvListItem[]>([]);
  const [kvSelectedKey, setKvSelectedKey] = useState<string | null>(null);
  const [kvSelectedValue, setKvSelectedValue] = useState<unknown>(null);
  const [kvPutKey, setKvPutKey] = useState('platform:sample-config');
  const [kvPutVal, setKvPutVal] = useState('{"mode":"hybrid","arabicRtl":true}');
  const [kvPutTtl, setKvPutTtl] = useState(3600);

  const [d1Inspect, setD1Inspect] = useState<D1InspectResponse | null>(null);
  const [d1Sql, setD1Sql] = useState('SELECT id, code_name, runtime_kind, status, total_runs FROM managed_agents LIMIT 10');
  const [d1QueryResult, setD1QueryResult] = useState<{ columns: string[]; rows: Array<Record<string, unknown>> } | null>(null);

  const [r2Data, setR2Data] = useState<{
    summary: InfraOverviewResponse['r2Summary'];
    artifacts: R2ArtifactItem[];
  } | null>(null);
  const [backupNote, setBackupNote] = useState('');

  // Orchestration: Queues, Workflows, Vectorize Memory, Browser Rendering
  const [queueJobs, setQueueJobs] = useState<QueueJobRecord[]>([]);
  const [queueType, setQueueType] = useState<QueueJobRecord['jobType']>('agent_task');
  const [queuePayloadText, setQueuePayloadText] = useState('{"task":"فحص حالة النظام","priority":"normal"}');
  const [queueIdemKey, setQueueIdemKey] = useState('');

  const [workflows, setWorkflows] = useState<WorkflowRunRecord[]>([]);
  const [wfName, setWfName] = useState('madar-cloud-pipeline');
  const [wfRequiresApproval, setWfRequiresApproval] = useState(true);

  const [memProjectId, setMemProjectId] = useState('default');
  const [memAgentId, setMemAgentId] = useState('global');
  const [memItems, setMemItems] = useState<SemanticMemoryRecord[]>([]);
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memSearchQuery, setMemSearchQuery] = useState('');
  const [memSearchMode, setMemSearchMode] = useState<string | null>(null);

  const [browserStatus, setBrowserStatus] = useState<InfraOverviewResponse['bindings']['browserRendering'] | null>(null);
  const [browserSessions, setBrowserSessions] = useState<BrowserSessionRecord[]>([]);
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [browserMode, setBrowserMode] = useState<'extract_metadata' | 'screenshot' | 'dom_summary'>('extract_metadata');
  const [browserPersistent, setBrowserPersistent] = useState(false);

  // Linux & OpenClaw
  const [linuxInfo, setLinuxInfo] = useState<{
    linuxBridgeConfigured: boolean;
    hmacConfigured: boolean;
    nodes: LinuxNodeRecord[];
  } | null>(null);
  const [openclawCmd, setOpenclawCmd] = useState('');
  const [openclawDeviceId, setOpenclawDeviceId] = useState('');

  // Audit
  const [auditEvents, setAuditEvents] = useState<SecurityAuditEventRecord[]>([]);

  const loadAllInfra = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, kvRes, d1Res, r2Res, doRes, qRes, wfRes, memRes, brRes, lxRes, auRes] = await Promise.all([
        infraControlClient.getOverview(),
        infraControlClient.listKv(kvPrefix || undefined),
        infraControlClient.inspectD1(),
        infraControlClient.getR2Summary(),
        infraControlClient.getDurableObjects(),
        infraControlClient.listQueues(),
        infraControlClient.listWorkflows(),
        infraControlClient.listSemanticMemory(memProjectId, memAgentId),
        infraControlClient.listBrowserSessions(),
        infraControlClient.listLinuxNodes(),
        infraControlClient.getAuditEvents(),
      ]);
      setOverview(ov);
      setKvKeys(kvRes.keys);
      setD1Inspect(d1Res);
      setR2Data({ summary: r2Res.summary, artifacts: r2Res.artifacts });
      setDoData({ deviceHub: doRes.deviceHub, agentDos: doRes.agentDos });
      setQueueJobs(qRes.jobs);
      setWorkflows(wfRes.runs);
      setMemItems(memRes.items);
      setBrowserStatus(brRes.status);
      setBrowserSessions(brRes.sessions);
      setLinuxInfo({
        linuxBridgeConfigured: lxRes.linuxBridgeConfigured,
        hmacConfigured: lxRes.hmacConfigured,
        nodes: lxRes.nodes,
      });
      setAuditEvents(auRes.events);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات البنية السحابية.',
      });
    } finally {
      setLoading(false);
    }
  }, [kvPrefix, memProjectId, memAgentId]);

  useEffect(() => {
    void loadAllInfra();
  }, [loadAllInfra]);

  const handleActionError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    setBanner({ kind: 'error', text: msg });
  };

  // --- Handlers ---
  const handleRunWorkersAiTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('workers_ai');
    setBanner(null);
    try {
      const res = await infraControlClient.testWorkersAi(aiPrompt, aiModel, adminToken);
      setAiResult(res);
      setBanner({
        kind: res.ok ? 'success' : 'error',
        text: res.ok ? `تم تنفيذ الاستدلال عبر (${res.mode}).` : res.error || 'تعذر تشغيل Workers AI.',
      });
    } catch (err: any) {
      if (err?.payload) setAiResult(err.payload);
      handleActionError(err, 'فشل اختبار Workers AI.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePutKv = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('kv_put');
    try {
      let parsed: unknown = kvPutVal;
      try {
        parsed = JSON.parse(kvPutVal);
      } catch {
        parsed = kvPutVal;
      }
      const res = await infraControlClient.putKvItem(kvPutKey, parsed, kvPutTtl, adminToken);
      setBanner({
        kind: 'success',
        text: `تم حفظ المفتاح (${res.key}) في KV بحجم ${res.byteSize} بايت و TTL ${res.ttlSeconds}s.`,
      });
      const listRes = await infraControlClient.listKv(kvPrefix || undefined);
      setKvKeys(listRes.keys);
    } catch (err) {
      handleActionError(err, 'تعذر حفظ المفتاح في KV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspectKv = async (key: string) => {
    try {
      const res = await infraControlClient.getKvItem(key);
      setKvSelectedKey(key);
      setKvSelectedValue(res.value);
    } catch (err) {
      handleActionError(err, 'تعذر قراءة مفتاح KV.');
    }
  };

  const handleDeleteKv = async (key: string) => {
    setBusyAction(`kv_del_${key}`);
    try {
      await infraControlClient.deleteKvItem(key, adminToken);
      if (kvSelectedKey === key) setKvSelectedKey(null);
      const listRes = await infraControlClient.listKv(kvPrefix || undefined);
      setKvKeys(listRes.keys);
      setBanner({ kind: 'info', text: `تم حذف مفتاح KV (${key}).` });
    } catch (err) {
      handleActionError(err, 'تعذر حذف مفتاح KV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunD1Select = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('d1_query');
    try {
      const res = await infraControlClient.queryD1Select(d1Sql, adminToken);
      setD1QueryResult({ columns: res.columns, rows: res.rows });
      setBanner({ kind: 'success', text: `تم تنفيذ الاستعلام بنجاح (${res.rows.length} صفوف).` });
    } catch (err) {
      handleActionError(err, 'تم رفض أو فشل استعلام D1.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBackupManifest = async () => {
    setBusyAction('r2_manifest');
    try {
      const res = await infraControlClient.createR2BackupManifest(backupNote || 'نسخة احتياطية إدارية من مدار', adminToken);
      setBackupNote('');
      setBanner({ kind: 'success', text: `تم إنشاء سجل النسخة الاحتياطية في R2 (${res.artifact.key}).` });
      const summary = await infraControlClient.getR2Summary();
      setR2Data({ summary: summary.summary, artifacts: summary.artifacts });
    } catch (err) {
      handleActionError(err, 'تعذر إنشاء نسخة R2.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteR2 = async (key: string) => {
    setBusyAction(`r2_del_${key}`);
    try {
      await infraControlClient.deleteR2Object(key, adminToken);
      const summary = await infraControlClient.getR2Summary();
      setR2Data({ summary: summary.summary, artifacts: summary.artifacts });
      setBanner({ kind: 'info', text: `تم حذف الملف (${key}) من R2.` });
    } catch (err) {
      handleActionError(err, 'تعذر حذف الملف من R2.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnqueueJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('q_enqueue');
    try {
      const parsed = JSON.parse(queuePayloadText || '{}') as Record<string, unknown>;
      const res = await infraControlClient.enqueueJob(
        {
          jobType: queueType,
          payload: parsed,
          idempotencyKey: queueIdemKey.trim() || undefined,
        },
        adminToken
      );
      setQueueIdemKey('');
      setBanner({
        kind: 'success',
        text: res.duplicate
          ? `تم منع التكرار عبر Idempotency Key وإرجاع المهمة الموجودة (${res.job.id}).`
          : `تمت إضافة المهمة (${res.job.id}) إلى الطابور.`,
      });
      const list = await infraControlClient.listQueues();
      setQueueJobs(list.jobs);
    } catch (err) {
      handleActionError(err, 'تعذر إضافة المهمة إلى الطابور (تأكد من صحة JSON).');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('wf_start');
    try {
      const res = await infraControlClient.startWorkflow(
        {
          workflowName: wfName.trim() || 'madar-cloud-pipeline',
          requiresApproval: wfRequiresApproval,
        },
        adminToken
      );
      setBanner({
        kind: 'success',
        text: `بدأ مسار العمل (${res.workflow.id}) — الحالة: ${res.workflow.status}.`,
      });
      const wfList = await infraControlClient.listWorkflows();
      setWorkflows(wfList.runs);
    } catch (err) {
      handleActionError(err, 'تعذر تشغيل سير العمل.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('mem_save');
    try {
      const res = await infraControlClient.saveSemanticMemory(
        { projectId: memProjectId, agentId: memAgentId, title: memTitle, content: memContent },
        adminToken
      );
      setMemTitle('');
      setMemContent('');
      setMemSearchMode(res.vectorBackend);
      setBanner({ kind: 'success', text: `تم حفظ الذاكرة المعزولة (${res.item.namespaceKey}) عبر ${res.vectorBackend}.` });
      const list = await infraControlClient.listSemanticMemory(memProjectId, memAgentId);
      setMemItems(list.items);
    } catch (err) {
      handleActionError(err, 'تعذر حفظ الذاكرة الدلالية.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSearchMemory = async () => {
    if (!memSearchQuery.trim()) {
      const list = await infraControlClient.listSemanticMemory(memProjectId, memAgentId);
      setMemItems(list.items);
      setMemSearchMode(null);
      return;
    }
    try {
      const res = await infraControlClient.searchSemanticMemory({
        projectId: memProjectId,
        agentId: memAgentId,
        query: memSearchQuery,
      });
      setMemItems(res.matches);
      setMemSearchMode(res.mode);
    } catch (err) {
      handleActionError(err, 'تعذر البحث في الذاكرة.');
    }
  };

  const handleRunBrowser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('browser_run');
    try {
      const res = await infraControlClient.runBrowserRender(
        { url: browserUrl, mode: browserMode, persistentSessionRequired: browserPersistent },
        adminToken
      );
      setBanner({
        kind: res.session.status === 'completed' ? 'success' : 'info',
        text: `${res.session.pageTitle}: ${res.session.summary}`,
      });
      const br = await infraControlClient.listBrowserSessions();
      setBrowserSessions(br.sessions);
    } catch (err: any) {
      const br = await infraControlClient.listBrowserSessions().catch(() => null);
      if (br) setBrowserSessions(br.sessions);
      handleActionError(err, 'تم حظر أو تعذر تنفيذ جلسة المتصفح.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDispatchOpenClaw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openclawCmd.trim()) return;
    setBusyAction('openclaw_cmd');
    try {
      const res = await infraControlClient.dispatchOpenClawCommand(
        openclawCmd.trim(),
        openclawDeviceId.trim() || undefined,
        adminToken
      );
      setOpenclawCmd('');
      setBanner({
        kind: res.ok ? 'success' : 'info',
        text: res.ok
          ? 'تم إرسال الأمر إلى خادم Linux / OpenClaw مع فرض بوابة موافقة Android.'
          : res.error || 'جسر Linux غير مربوط بعد.',
      });
    } catch (err) {
      handleActionError(err, 'تعذر إرسال أمر OpenClaw (خادم Linux الخارجي غير مربوط بعد).');
    } finally {
      setBusyAction(null);
    }
  };

  const TABS: Array<{ id: InfraSubTab; label: string; icon: typeof Cloud }> = [
    { id: 'overview', label: 'الإدارة العامة والخدمات', icon: Cloud },
    { id: 'runtime_ai', label: 'Workers و DO و Workers AI', icon: Sparkles },
    { id: 'storage', label: 'KV و D1 و R2', icon: Database },
    { id: 'orchestration', label: 'Queues و Workflows و Vectorize و المتصفح', icon: Workflow },
    { id: 'linux_openclaw', label: 'خادم Linux و OpenClaw', icon: Server },
    { id: 'security_audit', label: 'الأمان والتدقيق والاستهلاك', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <Cloud className="h-5 w-5 text-sky-600 shrink-0" />
            <span>مركز تحكم Cloudflare السحابي وخادم Linux / OpenClaw</span>
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            إدارة حقيقية وشفافة لخدمات Edge (Workers, DO, KV, D1, R2, Queues, Workflows, AI, Vectorize, Browser) مع فصل تام لخادم Linux وبوابة Android.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAllInfra()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث الكل</span>
          </button>

          <button
            type="button"
            onClick={onOpenAgentsCenter}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>الوكلاء الموحدون</span>
          </button>

          <button
            type="button"
            onClick={onOpenKeyCenter}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 text-xs font-bold text-violet-800 hover:bg-violet-100 whitespace-nowrap"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>خزنة المفاتيح</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="أقسام التحكم السحابي" className="flex flex-wrap gap-2">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Feedback Banner */}
      {banner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            banner.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : banner.kind === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {banner.kind === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{banner.text}</span>
            {banner.text.includes('خزنة الإدارة') && (
              <button
                type="button"
                onClick={onOpenKeyCenter}
                className="rounded-lg border border-current/25 bg-white px-2 py-0.5 text-[11px] font-bold"
              >
                افتح الخزنة لتسجيل الدخول
              </button>
            )}
          </div>
          <button type="button" onClick={() => setBanner(null)} aria-label="إخفاء التنبيه">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: OVERVIEW & MATRIX ==================== */}
      {activeTab === 'overview' && overview && (
        <div className="space-y-5">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] text-slate-500">البيئة الحالية</div>
              <div className="mt-1 font-mono text-xs font-bold text-slate-900">{overview.runtime}</div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="text-[11px] text-emerald-700">الوكلاء النشطون</div>
              <div className="mt-1 font-mono text-lg font-bold text-emerald-900 tabular-nums">
                {overview.usage.runningAgents} / {overview.usage.totalAgents}
              </div>
            </div>
            <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-3.5">
              <div className="text-[11px] text-blue-700">إصدار D1 & الجداول</div>
              <div className="mt-1 font-mono text-lg font-bold text-blue-900 tabular-nums">
                v{overview.d1SchemaVersion} · {overview.d1TableCount}
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
              <div className="text-[11px] text-amber-800">ملفات R2 المسجلة</div>
              <div className="mt-1 font-mono text-lg font-bold text-amber-950 tabular-nums">
                {overview.r2Summary.totalFiles} ({formatBytes(overview.r2Summary.totalBytes)})
              </div>
            </div>
            <div className="rounded-2xl border border-violet-200 bg-violet-50/70 p-3.5">
              <div className="text-[11px] text-violet-700">مستندات الذاكرة</div>
              <div className="mt-1 font-mono text-lg font-bold text-violet-900 tabular-nums">
                {overview.usage.semanticMemoryCount}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] text-slate-500">عُقد Linux المسجلة</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {overview.usage.linuxNodesCount}
              </div>
            </div>
          </div>

          {/* 19 Services Suitability & Real Binding Matrix */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                مصفوفة خدمات Cloudflare — التقييم الصريح وحالة الربط الفعلية
              </h2>
              <span className="text-[11px] text-slate-500">
                لا يتم إخفاء أي خدمة غير مربوطة أو محاكاة توفرها في البيئة المحلية
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-3 font-bold">الخدمة</th>
                    <th className="py-2 px-3 font-bold">حالة الربط الفعلية</th>
                    <th className="py-2 px-3 font-bold">التقييم والوظيفة في مدار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.services.map((svc) => (
                    <tr key={svc.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">{svc.name}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                            svc.bound
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {svc.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{svc.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Architectural Separation & Android Gate Guarantee */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="glass-panel rounded-2xl p-4 space-y-1.5">
              <div className="font-bold text-sm text-sky-800 flex items-center gap-1.5">
                <Cloud className="h-4 w-4" />
                <span>نطاق Cloudflare Edge</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                بوابات API في Hono، خزنة المفاتيح المشفرة، Durable Objects لحالة الأجهزة والوكلاء، KV للإعدادات السريعة، D1، R2، Queues، Workflows، Vectorize، وWorkers AI.
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4 space-y-1.5">
              <div className="font-bold text-sm text-amber-800 flex items-center gap-1.5">
                <Server className="h-4 w-4" />
                <span>خادم Linux + OpenClaw</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                يعمل باستقلالية كاملة للمهام الطويلة، نظام الملفات المحلي، متصفح Playwright المستمر، وتشغيل OpenClaw عبر قناة موقّعة بـ HMAC-SHA256 + Anti-Replay.
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4 space-y-1.5">
              <div className="font-bold text-sm text-emerald-800 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" />
                <span>بوابة الموافقة على Android Native</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                لا يستطيع Worker ولا خادم Linux تجاوز MadarPermissionApprovalEngine أو KillSwitchController أو إرسال أي رد واتساب لجهة خارجية دون إذنك.
              </p>
              <button
                type="button"
                onClick={onOpenPhoneGuard}
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                فتح لوحة حارس الهاتف والتحكم ←
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: WORKERS, DO & WORKERS AI ==================== */}
      {activeTab === 'runtime_ai' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Workers AI & AI Gateway Tester */}
          <div className="xl:col-span-6 glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-600" />
                <span>Cloudflare Workers AI و AI Gateway</span>
              </h2>
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                  overview?.bindings.workersAi
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {overview?.bindings.workersAi ? 'CONNECTED' : 'UNCONFIGURED IN SANDBOX'}
              </span>
            </div>

            <form onSubmit={(e) => void handleRunWorkersAiTest(e)} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">النموذج (Model ID)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">النص التجريبي</label>
                <textarea
                  rows={3}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={busyAction === 'workers_ai'}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{busyAction === 'workers_ai' ? 'جاري الاختبار...' : 'اختبار الاستدلال الفعلي'}</span>
              </button>
            </form>

            {aiResult && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <div className="font-mono text-[11px] text-slate-600">
                  Mode: <strong>{aiResult.mode}</strong> · Gateway: {aiResult.gatewayUsed ? 'Yes' : 'Direct'} · Tokens: {aiResult.tokensEstimate}
                </div>
                <p className="text-slate-900 leading-relaxed">{aiResult.text || aiResult.error}</p>
              </div>
            )}
          </div>

          {/* Durable Objects Inspector */}
          <div className="xl:col-span-6 glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-blue-600" />
              <span>مراقبة Durable Objects (DeviceHub + MadarAgentDO)</span>
            </h2>

            {doData && (
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="font-bold text-slate-800 mb-1">حالة MadarDeviceHub</div>
                  <pre dir="ltr" className="font-mono text-[11px] text-slate-600 overflow-x-auto">
                    {JSON.stringify(doData.deviceHub, null, 2)}
                  </pre>
                </div>

                <div className="space-y-2 max-h-[280px] overflow-y-auto">
                  {doData.agentDos.map((item) => (
                    <div key={item.agentId} className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{item.name}</span>
                        <span className="font-mono text-[11px] text-slate-600">
                          {String(item.doState?.status ?? 'idle')}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[10.5px] text-slate-500" dir="ltr">
                        {item.agentId} · runs={String(item.doState?.runCount ?? 0)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: STORAGE (KV, D1, R2) ==================== */}
      {activeTab === 'storage' && (
        <div className="space-y-5">
          {/* KV Namespace Manager */}
          <section className="glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-emerald-600" />
                <span>إدارة Cloudflare KV (بيانات غير حساسة فقط + TTL + حماية منع الأسرار)</span>
              </h2>
              <div className="flex items-center gap-2">
                <select
                  aria-label="بادئة KV"
                  value={kvPrefix}
                  onChange={(e) => setKvPrefix(e.target.value)}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                >
                  <option value="">كل البادئات المعتمدة</option>
                  <option value="platform:">platform:</option>
                  <option value="agent:cfg:">agent:cfg:</option>
                  <option value="service:status:">service:status:</option>
                  <option value="routing:">routing:</option>
                  <option value="ref:">ref:</option>
                  <option value="session:meta:">session:meta:</option>
                </select>
              </div>
            </div>

            <form onSubmit={(e) => void handlePutKv(e)} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                dir="ltr"
                value={kvPutKey}
                onChange={(e) => setKvPutKey(e.target.value)}
                placeholder="platform:config-key"
                className="md:col-span-3 h-9 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
              />
              <input
                type="text"
                dir="ltr"
                value={kvPutVal}
                onChange={(e) => setKvPutVal(e.target.value)}
                placeholder='{"key":"value"}'
                className="md:col-span-5 h-9 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
              />
              <input
                type="number"
                min={60}
                value={kvPutTtl}
                onChange={(e) => setKvPutTtl(Number(e.target.value))}
                placeholder="TTL (sec)"
                className="md:col-span-2 h-9 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busyAction === 'kv_put'}
                className="md:col-span-2 h-9 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
              >
                حفظ في KV
              </button>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
                {kvKeys.length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد مفاتيح KV حالياً.</p>
                ) : (
                  kvKeys.map((k) => (
                    <div
                      key={k.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => void handleInspectKv(k.key)}
                        className="font-mono text-slate-800 hover:text-blue-600 truncate text-left"
                        dir="ltr"
                      >
                        {k.key}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteKv(k.key)}
                        aria-label={`حذف ${k.key}`}
                        className="text-rose-600 hover:text-rose-800 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="font-bold text-slate-800 mb-1">معاينة قيمة KV المحددة</div>
                {kvSelectedKey ? (
                  <pre dir="ltr" className="font-mono text-[11px] text-slate-700 overflow-x-auto">
                    {JSON.stringify({ key: kvSelectedKey, value: kvSelectedValue }, null, 2)}
                  </pre>
                ) : (
                  <p className="text-slate-500">اضغط على أي مفتاح لعرض محتواه المخزّن.</p>
                )}
              </div>
            </div>
          </section>

          {/* D1 Inspector + R2 Manager Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* D1 Database Inspector */}
            <section className="xl:col-span-6 glass-panel rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Database className="h-4 w-4 text-blue-600" />
                  <span>فاحص قاعدة بيانات D1 (الإصدار v{d1Inspect?.schemaVersion ?? 2})</span>
                </h2>
              </div>

              {d1Inspect && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[160px] overflow-y-auto">
                  {d1Inspect.tables.map((t) => (
                    <div key={t.name} className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs">
                      <div className="font-mono text-[11px] font-bold text-slate-800 truncate" dir="ltr">
                        {t.name}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">{t.rowCount} صف</div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={(e) => void handleRunD1Select(e)} className="space-y-2">
                <label className="block text-[11px] font-bold text-slate-700">
                  استعلام قراءة آمن (SELECT فقط — جداول الأسرار محظورة برمجياً)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={d1Sql}
                    onChange={(e) => setD1Sql(e.target.value)}
                    className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busyAction === 'd1_query'}
                    className="h-9 rounded-xl bg-blue-600 px-3.5 text-xs font-bold text-white hover:bg-blue-700 shrink-0"
                  >
                    تنفيذ
                  </button>
                </div>
              </form>

              {d1QueryResult && (
                <div className="overflow-x-auto max-h-[200px] rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-[11px] font-mono" dir="ltr">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        {d1QueryResult.columns.map((c) => (
                          <th key={c} className="px-2.5 py-1.5 font-bold text-slate-700">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {d1QueryResult.rows.map((row, idx) => (
                        <tr key={idx}>
                          {d1QueryResult.columns.map((c) => (
                            <td key={c} className="px-2.5 py-1.5 text-slate-700 whitespace-nowrap">
                              {String(row[c] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* R2 Storage Manager */}
            <section className="xl:col-span-6 glass-panel rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Archive className="h-4 w-4 text-amber-600" />
                  <span>مدير تخزين R2 والنسخ الاحتياطي</span>
                </h2>
                <span className="font-mono text-xs text-slate-600 tabular-nums">
                  {r2Data?.summary.totalFiles ?? 0} ملف · {formatBytes(r2Data?.summary.totalBytes ?? 0)}
                </span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={backupNote}
                  onChange={(e) => setBackupNote(e.target.value)}
                  placeholder="وصف سجل النسخة الاحتياطية..."
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs"
                />
                <button
                  type="button"
                  disabled={busyAction === 'r2_manifest'}
                  onClick={() => void handleCreateBackupManifest()}
                  className="h-9 rounded-xl bg-amber-600 px-3.5 text-xs font-bold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
                >
                  إنشاء Backup Manifest
                </button>
              </div>

              <div className="space-y-1.5 max-h-[260px] overflow-y-auto">
                {(r2Data?.artifacts ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد كائنات مسجلة في R2 حالياً.</p>
                ) : (
                  r2Data?.artifacts.map((art) => (
                    <div
                      key={art.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">{art.title}</div>
                        <div className="font-mono text-[10.5px] text-slate-500 truncate" dir="ltr">
                          {art.key} · {formatBytes(art.byteSize)} · {art.visibility}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteR2(art.key)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-bold text-rose-700 shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>حذف</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: QUEUES, WORKFLOWS, VECTORIZE, BROWSER ==================== */}
      {activeTab === 'orchestration' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Queues Monitor */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ListTodo className="h-4 w-4 text-blue-600" />
              <span>طابور المهام (Cloudflare Queues & DLQ)</span>
            </h2>

            <form onSubmit={(e) => void handleEnqueueJob(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <select
                value={queueType}
                onChange={(e) => setQueueType(e.target.value as QueueJobRecord['jobType'])}
                className="sm:col-span-4 h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs"
              >
                <option value="agent_task">agent_task</option>
                <option value="file_processing">file_processing</option>
                <option value="notification">notification</option>
                <option value="sync">sync</option>
                <option value="memory_index">memory_index</option>
              </select>
              <input
                type="text"
                dir="ltr"
                value={queueIdemKey}
                onChange={(e) => setQueueIdemKey(e.target.value)}
                placeholder="Idempotency Key (اختياري)"
                className="sm:col-span-5 h-9 rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busyAction === 'q_enqueue'}
                className="sm:col-span-3 h-9 rounded-xl bg-blue-600 text-xs font-bold text-white hover:bg-blue-700"
              >
                إضافة للطابور
              </button>
              <input
                type="text"
                dir="ltr"
                value={queuePayloadText}
                onChange={(e) => setQueuePayloadText(e.target.value)}
                className="sm:col-span-12 h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
              />
            </form>

            <div className="space-y-1.5 max-h-[240px] overflow-y-auto">
              {queueJobs.length === 0 ? (
                <p className="text-xs text-slate-500">الطابور فارغ حالياً.</p>
              ) : (
                queueJobs.map((j) => (
                  <div key={j.id} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 truncate" dir="ltr">
                        {j.id} · {j.jobType}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        الحالة: <strong>{j.status}</strong> · المحاولات: {j.attempts}/{j.maxAttempts}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await infraControlClient.retryQueueJob(j.id, adminToken);
                          const q = await infraControlClient.listQueues();
                          setQueueJobs(q.jobs);
                        }}
                        className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await infraControlClient.cancelQueueJob(j.id, adminToken);
                          const q = await infraControlClient.listQueues();
                          setQueueJobs(q.jobs);
                        }}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Workflows Manager */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Workflow className="h-4 w-4 text-violet-600" />
              <span>مسارات العمل متعددة الخطوات (Cloudflare Workflows)</span>
            </h2>

            <form onSubmit={(e) => void handleStartWorkflow(e)} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                dir="ltr"
                value={wfName}
                onChange={(e) => setWfName(e.target.value)}
                className="h-9 flex-1 min-w-[160px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
              />
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={wfRequiresApproval}
                  onChange={(e) => setWfRequiresApproval(e.target.checked)}
                />
                <span>توقف عند بوابة الموافقة</span>
              </label>
              <button
                type="submit"
                disabled={busyAction === 'wf_start'}
                className="h-9 rounded-xl bg-violet-600 px-3.5 text-xs font-bold text-white hover:bg-violet-700"
              >
                تشغيل Workflow
              </button>
            </form>

            <div className="space-y-2 max-h-[240px] overflow-y-auto">
              {workflows.length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد مسارات عمل مسجلة بعد.</p>
              ) : (
                workflows.map((wf) => (
                  <div key={wf.id} className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900" dir="ltr">
                        {wf.workflowName} ({wf.id})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-bold">
                          {wf.status}
                        </span>
                        {wf.status !== 'completed' && wf.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await infraControlClient.cancelWorkflow(wf.id, adminToken);
                              const list = await infraControlClient.listWorkflows();
                              setWorkflows(list.runs);
                            }}
                            className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700"
                          >
                            إلغاء
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      الخطوة الحالية: {wf.currentStep}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Vectorize Semantic Memory */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-600" />
                <span>الذاكرة الدلالية (Vectorize + R2) — معزولة بـ Project & Agent</span>
              </h2>
              {memSearchMode && <span className="font-mono text-[10.5px] text-slate-500">{memSearchMode}</span>}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                dir="ltr"
                value={memProjectId}
                onChange={(e) => setMemProjectId(e.target.value)}
                placeholder="projectId"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
              />
              <input
                type="text"
                dir="ltr"
                value={memAgentId}
                onChange={(e) => setMemAgentId(e.target.value)}
                placeholder="agentId"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
              />
            </div>

            <form onSubmit={(e) => void handleSaveMemory(e)} className="space-y-2">
              <input
                type="text"
                required
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder="عنوان المعلومة الدلالية..."
                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="النص أو القرار المراد فهرسته..."
                  className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={busyAction === 'mem_save'}
                  className="h-8 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white shrink-0"
                >
                  حفظ وفهرسة
                </button>
              </div>
            </form>

            <div className="flex gap-2">
              <input
                type="text"
                value={memSearchQuery}
                onChange={(e) => setMemSearchQuery(e.target.value)}
                placeholder="بحث دلالي داخل هذا النطاق المعزول..."
                className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleSearchMemory()}
                className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1.5 max-h-[180px] overflow-y-auto">
              {memItems.map((m) => (
                <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900">{m.title}</div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{m.contentPreview}</p>
                    <div className="font-mono text-[10px] text-slate-400">
                      {m.namespaceKey} {typeof m.score === 'number' ? `· score=${m.score}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await infraControlClient.deleteSemanticMemory(m.id, memProjectId, memAgentId, adminToken);
                      const list = await infraControlClient.listSemanticMemory(memProjectId, memAgentId);
                      setMemItems(list.items);
                    }}
                    className="text-rose-600 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Browser Rendering Safe Controller */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Globe className="h-4 w-4 text-sky-600" />
                <span>المتصفح السحابي (Browser Rendering + SSRF Guard)</span>
              </h2>
              <span className="font-mono text-[10.5px] text-slate-500">
                {browserStatus?.bindingAvailable ? 'MADAR_BROWSER Bound' : 'Safe HTTP Edge Guard'}
              </span>
            </div>

            <form onSubmit={(e) => void handleRunBrowser(e)} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={browserUrl}
                  onChange={(e) => setBrowserUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
                />
                <select
                  value={browserMode}
                  onChange={(e) => setBrowserMode(e.target.value as any)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="extract_metadata">استخراج البيانات</option>
                  <option value="dom_summary">ملخص DOM</option>
                  <option value="screenshot">لقطة شاشة</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={browserPersistent}
                    onChange={(e) => setBrowserPersistent(e.target.checked)}
                  />
                  <span>جلسة متصفح مستمرة (يُصعّد إلى Linux)</span>
                </label>
                <button
                  type="submit"
                  disabled={busyAction === 'browser_run'}
                  className="h-8 rounded-xl bg-sky-600 px-3.5 text-xs font-bold text-white hover:bg-sky-700"
                >
                  تشغيل الفحص الآمن
                </button>
              </div>
            </form>

            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {browserSessions.map((bs) => (
                <div key={bs.id} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 truncate">{bs.pageTitle}</span>
                    <span className="font-mono text-[10.5px] font-bold text-slate-700">{bs.status}</span>
                  </div>
                  <p className="text-[11px] text-slate-600">{bs.summary}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 5: LINUX NODE & OPENCLAW ==================== */}
      {activeTab === 'linux_openclaw' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-7 glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Server className="h-4 w-4 text-amber-600" />
                <span>عُقد خادم Linux المستقلة وتشغيل OpenClaw</span>
              </h2>
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <span
                  className={`rounded-md border px-2 py-0.5 ${
                    linuxInfo?.hmacConfigured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  HMAC-SHA256: {linuxInfo?.hmacConfigured ? 'ACTIVE' : 'NOT SET'}
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 ${
                    linuxInfo?.linuxBridgeConfigured
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  Bridge URL: {linuxInfo?.linuxBridgeConfigured ? 'CONFIGURED' : 'LOCAL ONLY'}
                </span>
                {onOpenGitHubOpenClaw && (
                  <button
                    type="button"
                    onClick={onOpenGitHubOpenClaw}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                  >
                    إدارة GitHub & Multi-OpenClaw
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-3">
              {(linuxInfo?.nodes ?? []).map((node) => (
                <div key={node.nodeId} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-slate-900">{node.hostname}</span>
                    <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                      {node.openclawStatus}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                    nodeId={node.nodeId} · caps=[{node.capabilities.join(', ')}] · lastHeartbeat={formatDateTime(node.lastHeartbeatMs)}
                  </div>
                  <pre dir="ltr" className="rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700 overflow-x-auto">
                    {JSON.stringify(node.metrics, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          </section>

          <section className="xl:col-span-5 glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-slate-700" />
              <span>إرسال أمر مُوقّع إلى OpenClaw على Linux</span>
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              تُوقّع الأوامر الموجهة لخادم Linux بـ HMAC-SHA256 مع Nonce لمنع التكرار (Anti-Replay ±300s)، وأي أمر يمس هاتف Android يمر إجبارياً عبر بوابة الموافقة على الجهاز.
            </p>
            <form onSubmit={(e) => void handleDispatchOpenClaw(e)} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">معرّف جهاز Android المستهدف (اختياري)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={openclawDeviceId}
                  onChange={(e) => setOpenclawDeviceId(e.target.value)}
                  placeholder="android-device-id"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">نص الأمر لـ OpenClaw</label>
                <textarea
                  rows={3}
                  required
                  value={openclawCmd}
                  onChange={(e) => setOpenclawCmd(e.target.value)}
                  placeholder="مثال: فحص حالة خدمة OpenClaw أو تجهيز بيئة Linux المستمرة..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busyAction === 'openclaw_cmd'}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>إرسال موقّع إلى OpenClaw</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* ==================== TAB 6: SECURITY, RBAC, AUDIT & TELEMETRY ==================== */}
      {activeTab === 'security_audit' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="glass-panel rounded-2xl p-4 space-y-1.5 text-xs">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Lock className="h-4 w-4 text-slate-700" />
                <span>حالة الحماية و Zero Trust</span>
              </div>
              <div className="space-y-1 text-slate-600">
                <div>Cloudflare Access JWT: {overview.security.accessZeroTrustConfigured ? 'مفعّل' : 'غير مضبوط بعد'}</div>
                <div>Turnstile Verification: {overview.security.turnstileConfigured ? 'مفعّل' : 'غير مضبوط بعد'}</div>
                <div>Linux HMAC + Anti-Replay: {overview.security.linuxHmacConfigured ? 'مفعّل' : 'غير مضبوط بعد'}</div>
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-4 space-y-1.5 text-xs">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>ضمانات بوابة Android</span>
              </div>
              <div className="space-y-1 text-slate-600">
                <div>MadarPermissionApprovalEngine: <strong className="text-emerald-700">مفروض إجبارياً</strong></div>
                <div>KillSwitchController: <strong className="text-emerald-700">محمي ومفعّل</strong></div>
                <div>Timing-Safe Compare: <strong className="text-emerald-700">مفعّل</strong></div>
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-4 space-y-1.5 text-xs">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Activity className="h-4 w-4 text-blue-600" />
                <span>الاستهلاك والمراقبة</span>
              </div>
              <div className="space-y-1 text-slate-600 font-mono tabular-nums">
                <div>Agent Runs: {overview.usage.totalAgentRuns}</div>
                <div>Total Tokens: {overview.usage.totalAgentTokens}</div>
                <div>Browser Sessions: {overview.usage.browserSessionsCount}</div>
              </div>
            </div>
          </div>

          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">سجل أحداث التدقيق والأمان (RBAC & Anti-Replay Audit)</h2>
            {auditEvents.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد أحداث تدقيق مسجلة حتى الآن.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2.5 font-bold">الوقت</th>
                      <th className="py-2 px-2.5 font-bold">الدور</th>
                      <th className="py-2 px-2.5 font-bold">الإجراء</th>
                      <th className="py-2 px-2.5 font-bold">النتيجة</th>
                      <th className="py-2 px-2.5 font-bold">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 px-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {formatDateTime(ev.createdAtMs)}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-[11px] text-slate-700">{ev.actorRole}</td>
                        <td className="py-2 px-2.5 font-mono text-[11px] text-slate-900">{ev.action}</td>
                        <td className="py-2 px-2.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${
                              ev.outcome === 'allowed'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {ev.outcome}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 text-slate-700">{ev.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
