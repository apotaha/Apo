import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  Factory,
  FolderGit2,
  KeyRound,
  Layers,
  ListChecks,
  OctagonAlert,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import {
  developerOsClient,
  type DevOsOverviewResponse,
  type DevProjectKind,
  type DevTaskRecord,
  type DevTaskStatus,
} from '../../services/developerOsClient';

interface DeveloperOsHubViewProps {
  adminToken?: string | null;
  onOpenProjectsWorkbench: () => void;
  onOpenAgentsWorkforce: () => void;
  onOpenAutomations: () => void;
  onOpenKnowledge: () => void;
  onOpenKeyCenter: () => void;
}

const PROJECT_KIND_OPTIONS: Array<{ value: DevProjectKind; label: string }> = [
  { value: 'inventory_system', label: 'نظام مخزون وإدارة مستودعات' },
  { value: 'accounting_system', label: 'نظام محاسبة وفواتير' },
  { value: 'erp_lite', label: 'نظام ERP متكامل مصغر' },
  { value: 'web_app', label: 'تطبيق ويب متكامل' },
  { value: 'admin_dashboard', label: 'لوحة تحكم إدارية' },
  { value: 'api_backend', label: 'خدمة API وخدمات خلفية' },
  { value: 'database_service', label: 'قاعدة بيانات ومخططات' },
  { value: 'android_app', label: 'تطبيق Android (Kotlin / Compose)' },
  { value: 'cli_tool', label: 'أداة سطر أوامر للمطور' },
  { value: 'ai_app', label: 'تطبيق ذكاء اصطناعي' },
];

const TASK_STATUS_META: Record<DevTaskStatus, { label: string; className: string }> = {
  CREATED: { label: 'CREATED · مُنشأة', className: 'border-slate-300 bg-slate-50 text-slate-700' },
  QUEUED: { label: 'QUEUED · بالطابور', className: 'border-sky-300 bg-sky-50 text-sky-800' },
  RUNNING: { label: 'RUNNING · قيد التنفيذ', className: 'border-blue-300 bg-blue-50 text-blue-800' },
  WAITING_APPROVAL: { label: 'WAITING_APPROVAL · بانتظار موافقتك', className: 'border-amber-300 bg-amber-50 text-amber-900' },
  PAUSED: { label: 'PAUSED · متوقفة مؤقتاً', className: 'border-orange-300 bg-orange-50 text-orange-800' },
  RETRYING: { label: 'RETRYING · إعادة محاولة', className: 'border-violet-300 bg-violet-50 text-violet-800' },
  COMPLETED: { label: 'COMPLETED · مكتملة وموثقة', className: 'border-emerald-300 bg-emerald-50 text-emerald-800' },
  FAILED: { label: 'FAILED · فشل موثق', className: 'border-rose-300 bg-rose-50 text-rose-800' },
  CANCELLED: { label: 'CANCELLED · ملغاة', className: 'border-slate-300 bg-slate-100 text-slate-600' },
};

function formatTimeShort(ms: number | null): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

export function DeveloperOsHubView({
  adminToken = null,
  onOpenProjectsWorkbench,
  onOpenAgentsWorkforce,
  onOpenAutomations,
  onOpenKnowledge,
  onOpenKeyCenter,
}: DeveloperOsHubViewProps) {
  const [overview, setOverview] = useState<DevOsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Central Intelligence
  const [ciPrompt, setCiPrompt] = useState('');
  const [ciProjectId, setCiProjectId] = useState<string>('');
  const [ciResult, setCiResult] = useState<{
    intent: string;
    selectedAgents: string[];
    reportArabic: string;
    verificationReceipt: Record<string, unknown>;
    task: DevTaskRecord;
  } | null>(null);

  // 15-Stage Project Factory
  const [factoryOpen, setFactoryOpen] = useState(false);
  const [fName, setFName] = useState('');
  const [fKind, setFKind] = useState<DevProjectKind>('inventory_system');
  const [fDesc, setFDesc] = useState('');
  const [fRunTests, setFRunTests] = useState(true);
  const [factoryReceipt, setFactoryReceipt] = useState<{
    projectName: string;
    slug: string;
    stages: Array<{ stage: number; title: string; status: string; detail: string }>;
    testVerification: { ok: boolean; exitCode: number | null; stdout: string; stderr: string };
  } | null>(null);

  // Task filter + Quick Task Creation
  const [taskStatusFilter, setTaskStatusFilter] = useState<DevTaskStatus | 'ALL'>('ALL');
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [tTitle, setTTitle] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tAgentCode, setTAgentCode] = useState('DEVELOPER');
  const [tPriority, setTPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [tRequiresApproval, setTRequiresApproval] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await developerOsClient.getOverview();
      setOverview(data);
      setCiProjectId((prev) => prev || data.summary.activeProject?.id || data.projects[0]?.id || '');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات نظام المطور.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredTasks = useMemo(() => {
    const list = overview?.tasks ?? [];
    if (taskStatusFilter === 'ALL') return list;
    return list.filter((t) => t.status === taskStatusFilter);
  }, [overview?.tasks, taskStatusFilter]);

  const handleDispatchIntelligence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ciPrompt.trim()) return;
    setBusyKey('ci');
    setNotice(null);
    try {
      const res = await developerOsClient.dispatchCentralIntelligence(
        ciPrompt.trim(),
        ciProjectId || null,
        adminToken
      );
      setCiResult({
        intent: res.intent,
        selectedAgents: res.selectedAgents,
        reportArabic: res.reportArabic,
        verificationReceipt: res.verificationReceipt,
        task: res.task,
      });
      setCiPrompt('');
      setNotice({
        kind: res.ok ? 'success' : 'info',
        text: res.reportArabic,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تنفيذ الطلب عبر العقل المركزي.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunFactory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) return;
    setBusyKey('factory');
    setNotice(null);
    try {
      const res = await developerOsClient.createFactoryProject(
        {
          name: fName.trim(),
          description: fDesc.trim() || undefined,
          kind: fKind,
          runVerificationTests: fRunTests,
        },
        adminToken
      );
      setFactoryReceipt({
        projectName: res.project.name,
        slug: res.project.slug,
        stages: res.stages,
        testVerification: res.testVerification,
      });
      setFName('');
      setFDesc('');
      setFactoryOpen(false);
      setNotice({
        kind: res.testVerification.ok ? 'success' : 'info',
        text: `تم إنشاء المشروع المعزول "${res.project.name}" عبر الـ 15 مرحلة (${res.project.slug}).`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إنشاء المشروع عبر مصنع المشاريع.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim()) return;
    setBusyKey('create_task');
    try {
      const res = await developerOsClient.createTask(
        {
          title: tTitle.trim(),
          description: tDesc.trim() || tTitle.trim(),
          projectId: ciProjectId || null,
          assignedAgentCode: tAgentCode,
          priority: tPriority,
          requiresApproval: tRequiresApproval,
          subSteps: [
            {
              stepId: 's1',
              title: 'فحص سياق المشروع المعزول',
              idempotencyKey: `step1_${Date.now()}`,
              toolName: 'read_project',
            },
            {
              stepId: 's2',
              title: 'تنفيذ التحقق والاختبار الفعلي',
              idempotencyKey: `step2_${Date.now()}`,
              toolName: tAgentCode === 'SECURITY' ? 'security_scan' : 'run_tests',
            },
          ],
        },
        adminToken
      );
      setTTitle('');
      setTDesc('');
      setNewTaskOpen(false);
      setNotice({ kind: 'success', text: `أُنشئت المهمة "${res.task.title}" وأُسندت إلى ${res.task.assignedAgentCode}.` });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إنشاء المهمة.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTaskAction = async (
    taskId: string,
    action: 'run' | 'resume' | 'retry' | 'pause' | 'cancel' | 'approve' | 'reject'
  ) => {
    setBusyKey(`task_${taskId}_${action}`);
    setNotice(null);
    try {
      const res = await developerOsClient.transitionTask(taskId, action, adminToken);
      const skipped = res.skippedSteps?.length ? ` · تم تخطي ${res.skippedSteps.length} خطوة مكتملة (Idempotent)` : '';
      setNotice({
        kind: res.task.status === 'FAILED' ? 'error' : 'success',
        text: `حالة المهمة الآن: ${res.task.status}${skipped}`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة المهمة.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleKillAll = async () => {
    setBusyKey('kill_all');
    try {
      const res = await developerOsClient.killAll(adminToken);
      setNotice({
        kind: 'info',
        text: `${res.message} (مهام: ${res.summary.haltedTasks ?? 0}، أتمتة: ${res.summary.pausedAutomations ?? 0})`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تنفيذ إيقاف الطوارئ.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const authRequiredButLocked = Boolean(overview?.ownerIdentity.adminAuthConfigured && !adminToken);

  return (
    <div className="space-y-5">
      {/* Header & Single-Developer Auth + Emergency Kill Switch */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Cpu className="h-5 w-5 text-blue-600 shrink-0" />
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              MADAR Personal Developer OS — حماده العميد
            </h1>
            <span className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              بيئة مطور وحيد (Single-Owner)
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600">
            العقل المركزي للتنفيذ الموثق بالأدوات الفعلية، مصنع المشاريع (15 مرحلة)، تنسيق المهام (9 حالات)، وفرض حدود الأمان والصلاحيات.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {authRequiredButLocked && (
            <button
              type="button"
              onClick={onOpenKeyCenter}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>فتح خزنة المصادقة للمطور</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setFactoryOpen((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Factory className="h-3.5 w-3.5" />
            <span>مصنع المشاريع (15 مرحلة)</span>
          </button>

          <button
            type="button"
            disabled={busyKey === 'kill_all'}
            onClick={() => void handleKillAll()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-600 px-3.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap"
          >
            <OctagonAlert className="h-3.5 w-3.5" />
            <span>إيقاف الطوارئ Kill Switch</span>
          </button>

          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            notice.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : notice.kind === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.kind === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="إغلاق التنبيه">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={onOpenProjectsWorkbench}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-right hover:border-blue-300 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500">المشاريع المعزولة</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {overview?.summary.projectsCount ?? 0}
          </div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">المهام المسجلة (9 حالات)</div>
          <div className="mt-1 font-mono text-xl font-bold text-blue-700 tabular-nums">
            {overview?.summary.tasksCount ?? 0}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAgentsWorkforce}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-right hover:border-blue-300 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500">قوة الوكلاء المتخصصة</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {overview?.summary.workforceAgentsCount ?? 15}
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenAutomations}
          className="rounded-xl border border-slate-200 bg-white p-3.5 text-right hover:border-blue-300 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500">مسارات الأتمتة</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {overview?.summary.automationsCount ?? 0}
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenKnowledge}
          className="col-span-2 md:col-span-1 rounded-xl border border-slate-200 bg-white p-3.5 text-right hover:border-blue-300 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500">عناصر المعرفة والسياق</div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {overview?.summary.knowledgeCount ?? 0}
          </div>
        </button>
      </div>

      {/* Central Intelligence Dispatch */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-blue-600" />
              <span>MADAR Central Intelligence — نقطة التنفيذ المركزية</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يحلل الطلب، يربطه بالمشروع والوكلاء الـ15، وينفذ أدوات حقيقية على القرص مع التحقق من النتيجة قبل إعلان الاكتمال.
            </p>
          </div>

          <select
            aria-label="المشروع المستهدف"
            value={ciProjectId}
            onChange={(e) => setCiProjectId(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800"
          >
            <option value="">بدون ربط بمشروع محدد (عام)</option>
            {(overview?.projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.slug})
              </option>
            ))}
          </select>
        </div>

        <form onSubmit={(e) => void handleDispatchIntelligence(e)} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={ciPrompt}
            onChange={(e) => setCiPrompt(e.target.value)}
            placeholder="مثال: أنشئ لي نظام محاسبة ومخزون كامل باختباراته، أو: اختبر المشروع الحالي، أو: افحص الأمان..."
            className="h-11 flex-1 rounded-lg border border-slate-200 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busyKey === 'ci' || !ciPrompt.trim()}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
          >
            <Send className="h-4 w-4" />
            <span>{busyKey === 'ci' ? 'جارٍ التنفيذ والتحقق...' : 'تنفيذ وتحقق فعلي'}</span>
          </button>
        </form>

        {ciResult && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900">نتيجة التنفيذ الموثقة:</span>
              <div className="flex flex-wrap items-center gap-2 font-mono" dir="ltr">
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700">
                  intent: {ciResult.intent}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700">
                  agents: {ciResult.selectedAgents.join(', ')}
                </span>
              </div>
            </div>
            <p className="text-sm text-slate-800">{ciResult.reportArabic}</p>
            {ciResult.verificationReceipt.stdout ? (
              <pre dir="ltr" className="rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-700 overflow-x-auto text-left">
                {String(ciResult.verificationReceipt.stdout)}
              </pre>
            ) : null}
          </div>
        )}
      </section>

      {/* 15-Stage Project Factory Drawer */}
      {factoryOpen && (
        <form onSubmit={(e) => void handleRunFactory(e)} className="rounded-xl border border-blue-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Factory className="h-4 w-4 text-blue-600" />
              <span>تشغيل مصنع المشاريع (15 مرحلة معزولة على القرص)</span>
            </h2>
            <button type="button" onClick={() => setFactoryOpen(false)} aria-label="إغلاق" className="p-1 text-slate-500 hover:text-slate-900">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">اسم المشروع الجديد</label>
              <input
                type="text"
                required
                value={fName}
                onChange={(e) => setFName(e.target.value)}
                placeholder="مثال: نظام مستودعات الصيدليات الذكي"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">نوع النظام / المشروع</label>
              <select
                value={fKind}
                onChange={(e) => setFKind(e.target.value as DevProjectKind)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
              >
                {PROJECT_KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">الوصف والمواصفات</label>
            <textarea
              rows={2}
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              placeholder="اكتب المتطلبات الأساسية وسينشئ المصنع مجلداً معزولاً، قاعدة بيانات، كود، اختبارات، وتوثيق README..."
              className="w-full rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={fRunTests}
                onChange={(e) => setFRunTests(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>تشغيل اختبارات التحقق الفعلية فوراً بعد التوليد</span>
            </label>

            <button
              type="submit"
              disabled={busyKey === 'factory'}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Factory className="h-3.5 w-3.5" />
              <span>{busyKey === 'factory' ? 'جارٍ بناء المشروع...' : 'إنشاء المشروع عبر 15 مرحلة'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Last 15-Stage Factory Execution Receipt */}
      {factoryReceipt && (
        <section className="rounded-xl border border-emerald-200 bg-white p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                تقرير مصنع المشاريع: {factoryReceipt.projectName} (<span dir="ltr" className="font-mono">{factoryReceipt.slug}</span>)
              </h3>
              <p className="text-xs text-slate-600">
                رمز خروج الاختبارات: <span dir="ltr" className="font-mono font-bold tabular-nums">{factoryReceipt.testVerification.exitCode ?? '—'}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenProjectsWorkbench}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100"
            >
              <FolderGit2 className="h-3.5 w-3.5" />
              <span>فتح المشروع في بيئة التطوير</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {factoryReceipt.stages.map((st) => (
              <div key={st.stage} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px]">
                <div className="font-mono font-bold text-slate-700 tabular-nums">مرحلة {st.stage}/15</div>
                <div className="font-semibold text-slate-900 mt-0.5 truncate" title={st.title}>{st.title}</div>
                <div className={st.status === 'completed' ? 'text-emerald-700 mt-0.5' : 'text-rose-700 mt-0.5'}>
                  {st.detail}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Task Orchestration (All 9 States + Idempotent Sub-Steps) */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-blue-600" />
              <span>إدارة وتنسيق المهام التنفيذية (9 حالات · Idempotent)</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يدعم الاستئناف الآمن بعد إعادة التشغيل مع حفظ حالة كل خطوة فرعية وسجلات التنفيذ والأخطاء.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="تصفية حسب حالة المهمة"
              value={taskStatusFilter}
              onChange={(e) => setTaskStatusFilter(e.target.value as DevTaskStatus | 'ALL')}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">كل الحالات (9)</option>
              {(Object.keys(TASK_STATUS_META) as DevTaskStatus[]).map((st) => (
                <option key={st} value={st}>
                  {TASK_STATUS_META[st].label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setNewTaskOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>إنشاء مهمة منظمة</span>
            </button>
          </div>
        </div>

        {newTaskOpen && (
          <form onSubmit={(e) => void handleCreateTask(e)} className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={tTitle}
                onChange={(e) => setTTitle(e.target.value)}
                placeholder="عنوان المهمة..."
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 md:col-span-2"
              />
              <select
                value={tAgentCode}
                onChange={(e) => setTAgentCode(e.target.value)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="DEVELOPER">DEVELOPER · التطوير العام</option>
                <option value="TESTING">TESTING · الاختبارات</option>
                <option value="SECURITY">SECURITY · الأمان</option>
                <option value="SOFTWARE_ARCHITECT">SOFTWARE_ARCHITECT · المعماري</option>
                <option value="ANDROID_DEVELOPER">ANDROID_DEVELOPER · أندرويد</option>
                <option value="DATABASE">DATABASE · قواعد البيانات</option>
              </select>
              <select
                value={tPriority}
                onChange={(e) => setTPriority(e.target.value as any)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="low">أولوية منخفضة</option>
                <option value="medium">أولوية متوسطة</option>
                <option value="high">أولوية عالية</option>
                <option value="critical">حرجة</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-semibold">
                <input
                  type="checkbox"
                  checked={tRequiresApproval}
                  onChange={(e) => setTRequiresApproval(e.target.checked)}
                />
                <span>تتطلب موافقة صريحة قبل التنفيذ (WAITING_APPROVAL)</span>
              </label>
              <button
                type="submit"
                disabled={busyKey === 'create_task'}
                className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
              >
                حفظ في قائمة المهام
              </button>
            </div>
          </form>
        )}

        {filteredTasks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
            لا توجد مهام مطابقة لهذا المرشح حالياً.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
            {filteredTasks.map((task) => {
              const meta = TASK_STATUS_META[task.status] || TASK_STATUS_META.CREATED;
              return (
                <div key={task.id} className="p-3.5 sm:p-4 bg-white space-y-2.5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums" dir="ltr">
                          {task.id}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{task.title}</h3>
                        <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${meta.className}`} dir="ltr">
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{task.description}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {(task.status === 'CREATED' || task.status === 'QUEUED' || task.status === 'PAUSED' || task.status === 'RETRYING') && (
                        <button
                          type="button"
                          onClick={() => void handleTaskAction(task.id, task.status === 'PAUSED' ? 'resume' : 'run')}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <Play className="h-3 w-3" />
                          <span>{task.status === 'PAUSED' ? 'استئناف' : 'تشغيل'}</span>
                        </button>
                      )}
                      {task.status === 'FAILED' && (
                        <button
                          type="button"
                          onClick={() => void handleTaskAction(task.id, 'retry')}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-2.5 text-xs font-bold text-violet-800 hover:bg-violet-100"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>إعادة المحاولة</span>
                        </button>
                      )}
                      {task.status === 'WAITING_APPROVAL' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleTaskAction(task.id, 'approve')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>اعتماد وتنفيذ</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTaskAction(task.id, 'reject')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                          >
                            <X className="h-3 w-3" />
                            <span>رفض</span>
                          </button>
                        </>
                      )}
                      {task.status !== 'CANCELLED' && task.status !== 'COMPLETED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleTaskAction(task.id, 'pause')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Pause className="h-3 w-3" />
                            <span>إيقاف</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTaskAction(task.id, 'cancel')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            <X className="h-3 w-3" />
                            <span>إلغاء</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Bot className="h-3.5 w-3.5 text-blue-600" />
                      <span>الوكيل: </span>
                      <span dir="ltr" className="font-mono font-semibold text-slate-800">{task.assignedAgentCode}</span>
                    </span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      attempts: {task.attempts}/{task.maxAttempts}
                    </span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      updated: {formatTimeShort(task.updatedAtMs)}
                    </span>
                  </div>

                  {task.subSteps.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                      {task.subSteps.map((st) => (
                        <div key={st.stepId} className="rounded border border-slate-200 bg-slate-50/80 px-2.5 py-2 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 truncate">{st.title}</span>
                            <span dir="ltr" className="font-mono text-[10px] font-bold text-slate-600">
                              {st.status}
                            </span>
                          </div>
                          {st.outputSummary && (
                            <div className="text-slate-600 mt-1 truncate">{st.outputSummary}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Protected Rules & Host Caveats */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>قواعد المطور المحمية (مقفلة ضد التعديل من الوكلاء)</span>
          </h2>
          <div className="space-y-2">
            {(overview?.protectedRules ?? []).map((r) => (
              <div key={r.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="text-xs font-bold text-slate-900">{r.title}</div>
                <p className="text-xs text-slate-600 mt-0.5">{r.ruleText}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600" />
            <span>شفافية بيئة التشغيل والجدولة المحلية</span>
          </h2>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-950 space-y-1.5">
            <p className="font-semibold">بيئة الاستضافة الحالية: <span dir="ltr" className="font-mono">{overview?.hostCaveats.hostPlatform || 'Linux/Node'}</span></p>
            <p>{overview?.hostCaveats.uptimeDependentNote}</p>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenProjectsWorkbench}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Terminal className="h-3.5 w-3.5 text-blue-600" />
              <span>محرر الملفات والطرفية الحقيقية</span>
            </button>
            <button
              type="button"
              onClick={onOpenAutomations}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <span>إدارة مسارات الأتمتة</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
