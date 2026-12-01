import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Globe2,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import { AVAILABLE_TIMEZONES } from '../../data/demoData';
import {
  developerOsClient,
  type DevAutomationRecord,
  type DevAutomationRunRecord,
  type DevAutomationStep,
  type DevProjectRecord,
} from '../../services/developerOsClient';
import type {
  ProjectItem,
  RecurrencePattern,
  ScheduledTaskItem,
  SpecializedAgent,
} from '../../types/workspace';

interface ScheduleViewProps {
  scheduledTasks: ScheduledTaskItem[];
  projects: ProjectItem[];
  agents: SpecializedAgent[];
  adminToken?: string | null;
  onAddSchedule: (item: Omit<ScheduledTaskItem, 'id' | 'isDemo'>) => void;
  onToggleEnabled: (id: string) => void;
  onDeleteSchedule: (id: string) => void;
}

const RECURRENCE_LABELS: Record<RecurrencePattern, string> = {
  once: 'مرة واحدة',
  daily: 'يومياً',
  weekly: 'أسبوعياً',
  cron: 'نمط مخصص',
};

const TRIGGER_LABELS: Record<'manual' | 'scheduled' | 'event', string> = {
  manual: 'يدوي',
  scheduled: 'مجدول زمنياً',
  event: 'عند حدث',
};

const MODE_LABELS: Record<'sequential' | 'parallel' | 'conditional', string> = {
  sequential: 'متسلسل',
  parallel: 'متوازي',
  conditional: 'شرطي',
};

const AGENT_ROLE_OPTIONS = [
  { code: 'PROJECT_MANAGER', label: 'مدير المشاريع' },
  { code: 'DEVELOPER', label: 'المطور العام' },
  { code: 'TESTING', label: 'وكيل الاختبارات' },
  { code: 'DEBUGGING', label: 'وكيل تتبع الأخطاء' },
  { code: 'SECURITY', label: 'وكيل الأمان' },
  { code: 'DOCUMENTATION', label: 'وكيل التوثيق' },
  { code: 'CLOUD_INFRASTRUCTURE', label: 'وكيل السحابة' },
  { code: 'AUTOMATION', label: 'وكيل الأتمتة' },
];

export function ScheduleView({
  scheduledTasks,
  projects,
  agents,
  adminToken,
  onAddSchedule,
  onToggleEnabled,
  onDeleteSchedule,
}: ScheduleViewProps) {
  const [activeTab, setActiveTab] = useState<'automation_engine' | 'quick_local'>('automation_engine');

  // --- Quick local schedule state (100% preserved) ---
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [arabicPrompt, setArabicPrompt] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '');
  const [date, setDate] = useState('2026-11-30');
  const [time, setTime] = useState('09:00');
  const [timezone, setTimezone] = useState('Asia/Riyadh');
  const [recurrence, setRecurrence] = useState<RecurrencePattern>('daily');

  // --- MADAR Automation Engine state ---
  const [automations, setAutomations] = useState<DevAutomationRecord[]>([]);
  const [runs, setRuns] = useState<DevAutomationRunRecord[]>([]);
  const [devProjects, setDevProjects] = useState<DevProjectRecord[]>([]);
  const [loadingEngine, setLoadingEngine] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Prompt-to-preview builder
  const [promptInput, setPromptInput] = useState('');
  const [previewDraft, setPreviewDraft] = useState<{
    name: string;
    description: string;
    triggerType: 'manual' | 'scheduled' | 'event';
    triggerConfig: Record<string, unknown>;
    steps: DevAutomationStep[];
    caveats: {
      hostUptimeDependent?: boolean;
      executionTarget?: string;
      connectivityNote?: string;
      costNote?: string;
    };
  } | null>(null);

  // Manual workflow builder
  const [showManualBuilder, setShowManualBuilder] = useState(false);
  const [autoName, setAutoName] = useState('');
  const [autoDesc, setAutoDesc] = useState('');
  const [autoProjectId, setAutoProjectId] = useState('');
  const [autoTriggerType, setAutoTriggerType] = useState<'manual' | 'scheduled' | 'event'>('manual');
  const [autoIntervalMin, setAutoIntervalMin] = useState(60);
  const [autoEventName, setAutoEventName] = useState('file_saved');
  const [autoMaxRetries, setAutoMaxRetries] = useState(1);
  const [autoSteps, setAutoSteps] = useState<DevAutomationStep[]>([
    {
      id: 'st-1',
      title: 'تشغيل اختبارات التحقق الفعلية للمشروع',
      actionType: 'run_tests',
      agentCode: 'TESTING',
      mode: 'sequential',
      condition: 'always',
      sensitiveAction: false,
    },
    {
      id: 'st-2',
      title: 'توثيق النتيجة في قاعدة المعرفة',
      actionType: 'knowledge_log',
      agentCode: 'DOCUMENTATION',
      mode: 'sequential',
      condition: 'on_prev_success',
      sensitiveAction: false,
    },
  ]);

  const loadEngineData = useCallback(async () => {
    setLoadingEngine(true);
    try {
      const [autoRes, projRes] = await Promise.all([
        developerOsClient.listAutomations(),
        developerOsClient.listProjects('all'),
      ]);
      setAutomations(autoRes.automations);
      setRuns(autoRes.runs);
      setDevProjects(projRes.projects);
      if (!autoProjectId && projRes.projects[0]) {
        setAutoProjectId(projRes.projects[0].id);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات محرك الأتمتة.',
      });
    } finally {
      setLoadingEngine(false);
    }
  }, [autoProjectId]);

  useEffect(() => {
    void loadEngineData();
  }, [loadEngineData]);

  const handleSubmitQuick = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !arabicPrompt.trim()) return;
    const proj = projects.find((p) => p.id === projectId);
    const ag = agents.find((a) => a.id === agentId);
    onAddSchedule({
      title: title.trim(),
      arabicPrompt: arabicPrompt.trim(),
      projectId: proj?.id ?? 'proj-custom',
      projectName: proj?.name ?? 'مشروع عام',
      agentId: ag?.id ?? 'agent-automation',
      agentName: ag?.codeName ?? 'Automation Agent',
      date,
      time,
      timezone,
      recurrence,
      enabled: true,
    });
    setTitle('');
    setArabicPrompt('');
    setShowCreate(false);
  };

  const handlePreviewPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim()) return;
    setBusyId('preview');
    setFeedback(null);
    try {
      const res = await developerOsClient.previewAutomationFromPrompt(promptInput.trim());
      setPreviewDraft(res.preview);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل توليد معاينة الأتمتة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPreview = async () => {
    if (!previewDraft) return;
    setBusyId('activate_preview');
    setFeedback(null);
    try {
      await developerOsClient.createAutomation(
        {
          name: previewDraft.name,
          description: previewDraft.description,
          projectId: autoProjectId || devProjects[0]?.id || null,
          triggerType: previewDraft.triggerType,
          triggerConfig: previewDraft.triggerConfig,
          steps: previewDraft.steps,
          enabled: true,
          executionTarget: previewDraft.caveats.executionTarget || 'linux_server',
          caveats: previewDraft.caveats,
        },
        adminToken
      );
      setPreviewDraft(null);
      setPromptInput('');
      setFeedback({ kind: 'success', text: 'تم اعتماد وتفعيل الأتمتة بعد مراجعة المعاينة بنجاح.' });
      await loadEngineData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'يتطلب إنشاء الأتمتة فتح خزنة المطور (Admin Vault).',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateManualAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoName.trim() || autoSteps.length === 0) return;
    setBusyId('create_manual');
    setFeedback(null);
    try {
      await developerOsClient.createAutomation(
        {
          name: autoName.trim(),
          description: autoDesc.trim() || autoName.trim(),
          projectId: autoProjectId || null,
          triggerType: autoTriggerType,
          triggerConfig:
            autoTriggerType === 'scheduled'
              ? { intervalMinutes: Math.max(1, autoIntervalMin) }
              : autoTriggerType === 'event'
                ? { eventName: autoEventName }
                : {},
          steps: autoSteps,
          retryPolicy: { maxRetries: autoMaxRetries, backoffMs: 1000 },
          enabled: true,
        },
        adminToken
      );
      setAutoName('');
      setAutoDesc('');
      setShowManualBuilder(false);
      setFeedback({ kind: 'success', text: 'تم إنشاء خطة الأتمتة متعددة الخطوات بنجاح.' });
      await loadEngineData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ الأتمتة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleAutomationAction = async (
    automationId: string,
    action: 'run_now' | 'pause' | 'resume' | 'cancel'
  ) => {
    setBusyId(`${automationId}:${action}`);
    setFeedback(null);
    try {
      const res = await developerOsClient.automationAction(automationId, action, adminToken);
      if (action === 'run_now' && res.run) {
        setFeedback({
          kind: res.run.status === 'FAILED' ? 'error' : 'success',
          text:
            res.run.status === 'WAITING_APPROVAL'
              ? 'توقف التشغيل عند خطوة حساسة — بانتظار موافقتك الصريحة أدناه.'
              : `حالة التشغيل الآن: ${res.run.status}`,
        });
      }
      await loadEngineData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تنفيذ إجراء الأتمتة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveRun = async (runId: string, approve: boolean) => {
    setBusyId(runId);
    setFeedback(null);
    try {
      await developerOsClient.approveAutomationRun(runId, approve, adminToken);
      setFeedback({
        kind: 'success',
        text: approve ? 'تمت الموافقة على الخطوة الحساسة واكتمال التشغيل.' : 'تم رفض الخطوة وإلغاء التشغيل بأمان.',
      });
      await loadEngineData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة الموافقة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const addManualStep = () => {
    setAutoSteps((prev) => [
      ...prev,
      {
        id: `st-${prev.length + 1}`,
        title: 'فحص أمني أو خطوة مراجعة مخصصة',
        actionType: 'check_project',
        agentCode: 'SECURITY',
        mode: 'sequential',
        condition: 'on_prev_success',
        sensitiveAction: false,
      },
    ]);
  };

  return (
    <div className="space-y-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">محرك الأتمتة والجدولة (MADAR Automation Engine)</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            خطوط تشغيل متعددة الخطوات (متسلسل / متوازي / شرطي) مع معاينة قبل التفعيل وبوابة موافقة للخطوات الحساسة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('automation_engine')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                activeTab === 'automation_engine'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              محرك الأتمتة ({automations.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('quick_local')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                activeTab === 'quick_local'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              الجدولة السريعة ({scheduledTasks.length})
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'automation_engine' ? (
        <div className="space-y-5">
          {!adminToken && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                القراءة متاحة، أما إنشاء أتمتة أو تشغيلها أو اعتماد خطواتها الحساسة فيتطلب فتح جلسة المطور من «مفاتيح الخدمات» أو «نظام المطور OS».
              </span>
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
                feedback.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Prompt-to-Preview Box */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-blue-600" />
                  <span>توليد خطة أتمتة من وصف عربي أو إنجليزي (معاينة قبل التفعيل)</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  اكتب ما تريد أتمتته ليفككه النظام إلى خطوات واضحة ويعرض محاذير الاستضافة والتكلفة قبل اعتمادك.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadEngineData()}
                  disabled={loadingEngine}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingEngine ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualBuilder((v) => !v)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-800 hover:bg-blue-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>بناء أتمتة يدوياً</span>
                </button>
              </div>
            </div>

            <form onSubmit={handlePreviewPrompt} className="flex flex-col sm:flex-row gap-2.5">
              <select
                value={autoProjectId}
                onChange={(e) => setAutoProjectId(e.target.value)}
                aria-label="المشروع المرتبط"
                className="h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 sm:w-52"
              >
                <option value="">أتمتة عامة للمطور</option>
                {devProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.slug})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="مثال: كل ساعة افحص ملفات المشروع وشغل الاختبارات ثم احفظ التقرير أو استأذن قبل النشر"
                className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busyId === 'preview' || !promptInput.trim()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Workflow className="h-4 w-4" />
                <span>{busyId === 'preview' ? 'جاري التحليل...' : 'معاينة الخطوات'}</span>
              </button>
            </form>

            {/* Preview Confirmation Drawer */}
            {previewDraft && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-blue-900">معاينة ما قبل التفعيل: {previewDraft.name}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      نوع المشغل: <strong>{TRIGGER_LABELS[previewDraft.triggerType]}</strong> · عدد الخطوات: {previewDraft.steps.length}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewDraft(null)}
                    className="rounded-lg p-1 text-slate-500 hover:bg-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  {previewDraft.steps.map((st, idx) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[11px] text-slate-400">#{idx + 1}</span>
                        <span className="font-semibold text-slate-900 truncate">{st.title}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[11px]">
                        <span className="font-mono text-slate-600">{st.agentCode}</span>
                        <span className="text-slate-500">{MODE_LABELS[st.mode]}</span>
                        {st.sensitiveAction && (
                          <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                            <ShieldAlert className="h-3.5 w-3.5" /> يتطلب موافقة
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Honest Host / Connectivity / Cost Caveats */}
                <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-3 text-[11.5px] text-amber-950 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                    <span>تنبيهات التشغيل الحقيقية قبل التفعيل:</span>
                  </div>
                  <div>• بيئة التنفيذ: {previewDraft.caveats.executionTarget || 'linux_server'} (المجدول المحلي يعمل أثناء تشغيل خادم Node فقط).</div>
                  {previewDraft.caveats.connectivityNote && <div>• الاتصال: {previewDraft.caveats.connectivityNote}</div>}
                  {previewDraft.caveats.costNote && <div>• التكلفة: {previewDraft.caveats.costNote}</div>}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewDraft(null)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    إلغاء المعاينة
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'activate_preview'}
                    onClick={() => void handleConfirmPreview()}
                    className="h-8 rounded-lg bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busyId === 'activate_preview' ? 'جاري التفعيل...' : 'اعتماد وتفعيل الأتمتة'}
                  </button>
                </div>
              </div>
            )}

            {/* Manual Multi-step Form */}
            {showManualBuilder && (
              <form onSubmit={handleCreateManualAutomation} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                  <h3 className="text-xs font-bold text-slate-900">منشئ خط أنابيب الأتمتة (Multi-Step Pipeline)</h3>
                  <button type="button" onClick={() => setShowManualBuilder(false)} className="text-slate-500 hover:text-slate-800">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">اسم الأتمتة</label>
                    <input
                      type="text"
                      required
                      value={autoName}
                      onChange={(e) => setAutoName(e.target.value)}
                      placeholder="مثال: فحص وتوثيق جودة الإصدار"
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">المشغّل (Trigger)</label>
                    <select
                      value={autoTriggerType}
                      onChange={(e) => setAutoTriggerType(e.target.value as 'manual' | 'scheduled' | 'event')}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                    >
                      <option value="manual">يدوي (Manual)</option>
                      <option value="scheduled">مجدول زمنياً (Interval)</option>
                      <option value="event">عند حدث (Event)</option>
                    </select>
                  </div>
                  <div>
                    {autoTriggerType === 'scheduled' ? (
                      <>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">كل (دقيقة)</label>
                        <input
                          type="number"
                          min={1}
                          value={autoIntervalMin}
                          onChange={(e) => setAutoIntervalMin(Number(e.target.value))}
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs tabular-nums"
                        />
                      </>
                    ) : autoTriggerType === 'event' ? (
                      <>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">اسم الحدث</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={autoEventName}
                          onChange={(e) => setAutoEventName(e.target.value)}
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs"
                        />
                      </>
                    ) : (
                      <>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">محاولات الإعادة</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          value={autoMaxRetries}
                          onChange={(e) => setAutoMaxRetries(Number(e.target.value))}
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs tabular-nums"
                        />
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-800">الخطوات ({autoSteps.length})</span>
                    <button
                      type="button"
                      onClick={addManualStep}
                      className="text-xs font-bold text-blue-700 hover:underline"
                    >
                      + إضافة خطوة
                    </button>
                  </div>

                  {autoSteps.map((st, idx) => (
                    <div key={st.id} className="grid grid-cols-1 md:grid-cols-12 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 items-center">
                      <input
                        type="text"
                        value={st.title}
                        onChange={(e) =>
                          setAutoSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                        className="md:col-span-4 h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
                      />
                      <select
                        value={st.actionType}
                        onChange={(e) =>
                          setAutoSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, actionType: e.target.value } : x)))
                        }
                        className="md:col-span-2 h-8 rounded-lg border border-slate-200 px-2 text-xs"
                      >
                        <option value="run_tests">run_tests</option>
                        <option value="check_project">check_project</option>
                        <option value="knowledge_log">knowledge_log</option>
                        <option value="sensitive_release">sensitive_release</option>
                      </select>
                      <select
                        value={st.agentCode}
                        onChange={(e) =>
                          setAutoSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, agentCode: e.target.value } : x)))
                        }
                        className="md:col-span-2 h-8 rounded-lg border border-slate-200 px-2 text-xs"
                      >
                        {AGENT_ROLE_OPTIONS.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={st.mode}
                        onChange={(e) =>
                          setAutoSteps((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, mode: e.target.value as 'sequential' | 'parallel' | 'conditional' } : x
                            )
                          )
                        }
                        className="md:col-span-2 h-8 rounded-lg border border-slate-200 px-2 text-xs"
                      >
                        <option value="sequential">متسلسل</option>
                        <option value="parallel">متوازي</option>
                        <option value="conditional">شرطي</option>
                      </select>
                      <label className="md:col-span-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={st.sensitiveAction}
                          onChange={(e) =>
                            setAutoSteps((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, sensitiveAction: e.target.checked } : x))
                            )
                          }
                        />
                        <span>خطوة حساسة</span>
                      </label>
                    </div>
                  ))}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowManualBuilder(false)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={busyId === 'create_manual'}
                    className="h-8 rounded-lg bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    حفظ خطة الأتمتة
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Automations List + Execution History */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">قائمة الأتمتة المسجلة ({automations.length})</h2>
              {automations.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  لا توجد خطوط أتمتة مسجلة بعد. جرّب كتابة وصف بالأعلى لمعاينة وتوليد أول أتمتة.
                </div>
              ) : (
                automations.map((auto) => (
                  <div key={auto.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900">{auto.name}</h3>
                          <span
                            className={`text-[11px] font-bold ${
                              auto.status === 'active'
                                ? 'text-emerald-700'
                                : auto.status === 'paused'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {auto.status === 'active' ? 'نشطة' : auto.status === 'paused' ? 'موقفة مؤقتاً' : 'ملغاة'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">{auto.description}</p>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {TRIGGER_LABELS[auto.triggerType]} · {auto.steps.length} خطوات · الهدف: {auto.executionTarget}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyId !== null || auto.status === 'cancelled'}
                          onClick={() => void handleAutomationAction(auto.id, 'run_now')}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>تشغيل الآن</span>
                        </button>
                        {auto.status === 'active' ? (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleAutomationAction(auto.id, 'pause')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            <span>إيقاف مؤقت</span>
                          </button>
                        ) : auto.status === 'paused' ? (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleAutomationAction(auto.id, 'resume')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-bold text-blue-800 hover:bg-blue-100"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>استئناف</span>
                          </button>
                        ) : null}
                        {auto.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleAutomationAction(auto.id, 'cancel')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                          >
                            <Square className="h-3 w-3" />
                            <span>إلغاء</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1 border-t border-slate-100 pt-2.5">
                      {auto.steps.map((s, idx) => (
                        <div key={s.id} className="flex items-center justify-between text-[11.5px] text-slate-700">
                          <span>
                            <span className="font-mono text-slate-400 ml-1">{idx + 1}.</span>
                            {s.title}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {s.agentCode} · {MODE_LABELS[s.mode]} {s.sensitiveAction ? '· يتطلب موافقة' : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Execution History + Approval Gates */}
            <div className="xl:col-span-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">سجل تنفيذ الأتمتة وبوابات الموافقة ({runs.length})</h2>
              {runs.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  لم يتم تسجيل تشغيلات بعد.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                  {runs.map((run) => (
                    <div key={run.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-800" dir="ltr">
                          {run.id} · {run.triggerSource}
                        </span>
                        <span
                          className={`font-mono font-bold ${
                            run.status === 'COMPLETED'
                              ? 'text-emerald-700'
                              : run.status === 'WAITING_APPROVAL'
                                ? 'text-amber-700'
                                : run.status === 'FAILED' || run.status === 'CANCELLED'
                                  ? 'text-rose-700'
                                  : 'text-blue-700'
                          }`}
                        >
                          {run.status}
                        </span>
                      </div>

                      <div className="space-y-1">
                        {run.stepResults.map((sr, idx) => (
                          <div key={`${sr.stepId}-${idx}`} className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]">
                            <div className="flex items-center justify-between font-semibold text-slate-800">
                              <span>{sr.title}</span>
                              <span className="font-mono">{sr.status}</span>
                            </div>
                            {sr.detail && <div className="text-slate-600 mt-0.5">{sr.detail}</div>}
                          </div>
                        ))}
                      </div>

                      {run.status === 'WAITING_APPROVAL' && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                          <span className="text-[11px] font-bold text-amber-900">
                            بانتظار موافقة المطور لإتمام الخطوة الحساسة
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busyId === run.id}
                              onClick={() => void handleApproveRun(run.id, true)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>موافقة</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === run.id}
                              onClick={() => void handleApproveRun(run.id, false)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>رفض</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Quick Local Schedule Tab (100% Preserved Original Functionality) */
        <div className="space-y-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>جدولة مهمة محلية سريعة</span>
            </button>
          </div>

          {showCreate && (
            <form onSubmit={handleSubmitQuick} className="glass-panel rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                <h2 className="text-sm font-bold text-slate-900">إعداد موعد تنفيذ جديد</h2>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  aria-label="إغلاق"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">عنوان المهمة</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="مثال: فحص روابط المتجر"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">المشروع</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الوكيل</label>
                  <select
                    value={agentId}
                    onChange={(e) => setAgentId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.codeName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الأمر العربي للتنفيذ</label>
                <textarea
                  rows={2}
                  required
                  value={arabicPrompt}
                  onChange={(e) => setArabicPrompt(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التاريخ</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    dir="ltr"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الساعة</label>
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    dir="ltr"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">المنطقة الزمنية</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {AVAILABLE_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التكرار</label>
                  <select
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as RecurrencePattern)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="once">مرة واحدة</option>
                    <option value="daily">يومياً</option>
                    <option value="weekly">أسبوعياً</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  حفظ الجدولة
                </button>
              </div>
            </form>
          )}

          <div className="glass-panel rounded-2xl divide-y divide-slate-200/80 overflow-hidden">
            {scheduledTasks.length === 0 ? (
              <div className="p-10 text-center">
                <CalendarClock className="mx-auto h-8 w-8 text-amber-500" aria-hidden="true" />
                <p className="mt-3 text-sm font-bold text-slate-900">لا توجد مهام مجدولة حالياً</p>
              </div>
            ) : (
              scheduledTasks.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 sm:p-5 hover:bg-amber-50/25 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-sm sm:text-base font-bold text-slate-900">{item.title}</h2>
                      <span className={`text-xs font-bold ${item.enabled ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {item.enabled ? 'مفعّلة' : 'متوقفة مؤقتاً'}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600">{item.arabicPrompt}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{item.projectName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.agentName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-blue-700">{RECURRENCE_LABELS[item.recurrence]}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-4 shrink-0 border-t border-slate-100 pt-3 lg:border-t-0 lg:pt-0">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums" dir="ltr">
                        <CalendarClock className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                        {item.date}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums" dir="ltr">
                        <Clock3 className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                        {item.time}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono" dir="ltr">
                        <Globe2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        {item.timezone}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleEnabled(item.id)}
                        className="min-h-[36px] rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                      >
                        {item.enabled ? 'تعطيل' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSchedule(item.id)}
                        aria-label={`حذف ${item.title}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
