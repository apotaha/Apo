import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  CheckCircle2,
  Clock3,
  Cpu,
  PauseCircle,
  PlayCircle,
  Search,
} from 'lucide-react';
import type {
  AgentStatus,
  AgentTask,
  EngineConnectionStatus,
  SpecializedAgent,
} from '../../types/workspace';

interface ModelStagesViewProps {
  agents: SpecializedAgent[];
  tasks: AgentTask[];
  engineStatus: EngineConnectionStatus;
  onOpenTaskWindow: (taskId: string) => void;
  onOpenAgentsView: () => void;
}

interface StageDefinition {
  stepNumber: number;
  title: string;
  shortTitle: string;
  description: string;
}

const PIPELINE_STAGES: StageDefinition[] = [
  {
    stepNumber: 1,
    title: 'استلام الأمر وتحليل المتطلبات',
    shortTitle: 'استلام الأمر',
    description: 'قراءة التعليمات العربية وتحديد المشروع والملفات المستهدفة.',
  },
  {
    stepNumber: 2,
    title: 'التخطيط وتجهيز بيئة العمل',
    shortTitle: 'التخطيط والبيئة',
    description: 'إعداد المسار البرمجي والتحقق من الصلاحيات ونقاط الاتصال.',
  },
  {
    stepNumber: 3,
    title: 'التنفيذ البرمجي وبناء التعديلات',
    shortTitle: 'التنفيذ البرمجي',
    description: 'توليد التعديلات البرمجية أو تشغيل أوامر البناء داخل الحاوية.',
  },
  {
    stepNumber: 4,
    title: 'التشغيل في المتصفح والاختبار',
    shortTitle: 'المتصفح والاختبار',
    description: 'التحقق البصري في المتصفح وفحص التجاوب وتدفقات الاستخدام.',
  },
  {
    stepNumber: 5,
    title: 'المراجعة والتدقيق النهائي',
    shortTitle: 'التدقيق والمراجعة',
    description: 'فحص الأخطاء والتحذيرات ومطابقة المخرجات مع الذاكرة الدائمة.',
  },
  {
    stepNumber: 6,
    title: 'اعتماد النتائج وحفظ المخرجات',
    shortTitle: 'حفظ المخرجات',
    description: 'تجهيز الحزم النهائية والتقارير وإغلاق المهمة بنجاح.',
  },
];

const ARABIC_MODEL_NAMES: Record<string, string> = {
  'agent-main': 'النموذج الرئيسي المنسّق',
  'agent-android': 'نموذج بناء تطبيقات أندرويد',
  'agent-web': 'نموذج تطوير واجهات الويب',
  'agent-backend': 'نموذج الخادم والواجهات البرمجية',
  'agent-database': 'نموذج هندسة قواعد البيانات',
  'agent-browser': 'نموذج التحكم بالمتصفح المباشر',
  'agent-automation': 'نموذج الأتمتة والجدولة',
  'agent-video': 'نموذج توثيق الفيديو والتسجيل',
  'agent-research': 'نموذج البحث والتحليل التقني',
  'agent-qa': 'نموذج فحص الجودة والاختبارات',
  'agent-devops': 'نموذج النشر والبنية السحابية',
};

interface ComputedModelStage {
  agent: SpecializedAgent;
  arabicModelName: string;
  currentStage: number; // 1..6 (or 0 if idle/available before starting)
  reachedStages: number; // highest completed or active stage
  progressPercent: number;
  stopReason: string;
  linkedTask?: AgentTask;
  statusCategory: 'working' | 'stopped' | 'completed' | 'failed' | 'ready';
}

function computeModelStageInfo(
  agent: SpecializedAgent,
  tasks: AgentTask[]
): ComputedModelStage {
  const linkedTask = tasks.find(
    (t) => agent.assignedTaskIds.includes(t.id) || t.agentId === agent.id
  );
  const arabicModelName = ARABIC_MODEL_NAMES[agent.id] ?? agent.name;
  const latestLog = agent.operationLogs[agent.operationLogs.length - 1]?.message;

  if (agent.status === 'completed') {
    return {
      agent,
      arabicModelName,
      currentStage: 6,
      reachedStages: 6,
      progressPercent: 100,
      stopReason: latestLog ?? 'أتم النموذج جميع المراحل الست وحفظ المخرجات بنجاح.',
      linkedTask,
      statusCategory: 'completed',
    };
  }

  if (agent.status === 'failed') {
    return {
      agent,
      arabicModelName,
      currentStage: 2,
      reachedStages: 2,
      progressPercent: 28,
      stopReason:
        latestLog ??
        'توقف النموذج عند مرحلة التخطيط وتجهيز البيئة بسبب عدم اكتمال الربط السحابي.',
      linkedTask,
      statusCategory: 'failed',
    };
  }

  if (agent.status === 'waiting') {
    const stageNum = linkedTask ? 2 : 2;
    return {
      agent,
      arabicModelName,
      currentStage: stageNum,
      reachedStages: stageNum,
      progressPercent: 34,
      stopReason:
        latestLog ?? 'توقف النموذج مؤقتاً عند المرحلة الثانية بانتظار التأكيد أو حلول الموعد.',
      linkedTask,
      statusCategory: 'stopped',
    };
  }

  if (agent.status === 'working') {
    const progress = linkedTask?.progress ?? 58;
    const mappedStage =
      progress >= 85
        ? 5
        : progress >= 60
          ? 4
          : progress >= 35
            ? 3
            : 2;

    return {
      agent,
      arabicModelName,
      currentStage: mappedStage,
      reachedStages: mappedStage,
      progressPercent: progress,
      stopReason:
        latestLog ?? `يعمل النموذج حالياً في ${PIPELINE_STAGES[mappedStage - 1].title}.`,
      linkedTask,
      statusCategory: 'working',
    };
  }

  // available / ready
  return {
    agent,
    arabicModelName,
    currentStage: 1,
    reachedStages: 1,
    progressPercent: 16,
    stopReason: latestLog ?? 'أنهى المهام السابقة وجاهز عند نقطة الاستلام لبدء مهمة جديدة.',
    linkedTask,
    statusCategory: 'ready',
  };
}

type StageFilter = 'all' | ComputedModelStage['statusCategory'];

export function ModelStagesView({
  agents,
  tasks,
  engineStatus,
  onOpenTaskWindow,
  onOpenAgentsView,
}: ModelStagesViewProps) {
  const [statusFilter, setStatusFilter] = useState<StageFilter>('all');
  const [stageStepFilter, setStageStepFilter] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectedNode, setInspectedNode] = useState<{
    agentId: string;
    stepNumber: number;
  } | null>(null);

  const modelStages = useMemo(
    () => agents.map((agent) => computeModelStageInfo(agent, tasks)),
    [agents, tasks]
  );

  const stageCounts = useMemo(() => {
    return PIPELINE_STAGES.map((stage) => ({
      ...stage,
      count: modelStages.filter((m) => m.currentStage === stage.stepNumber).length,
    }));
  }, [modelStages]);

  const summary = useMemo(() => {
    return {
      total: modelStages.length,
      working: modelStages.filter((m) => m.statusCategory === 'working').length,
      stopped: modelStages.filter((m) => m.statusCategory === 'stopped').length,
      completed: modelStages.filter((m) => m.statusCategory === 'completed').length,
      failed: modelStages.filter((m) => m.statusCategory === 'failed').length,
      ready: modelStages.filter((m) => m.statusCategory === 'ready').length,
    };
  }, [modelStages]);

  const filteredModels = useMemo(() => {
    return modelStages.filter((item) => {
      const matchesStatus =
        statusFilter === 'all' || item.statusCategory === statusFilter;
      const matchesStage =
        stageStepFilter === null || item.currentStage === stageStepFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        q.length === 0 ||
        item.arabicModelName.toLowerCase().includes(q) ||
        item.agent.specialty.toLowerCase().includes(q) ||
        item.stopReason.toLowerCase().includes(q);
      return matchesStatus && matchesStage && matchesSearch;
    });
  }, [modelStages, statusFilter, stageStepFilter, searchQuery]);

  const statusMeta = (status: AgentStatus) => {
    switch (status) {
      case 'working':
        return {
          label: 'يعمل الآن',
          colorClass: 'text-emerald-700',
          borderClass: 'border-emerald-300',
          bgClass: 'bg-emerald-50',
          icon: PlayCircle,
        };
      case 'waiting':
        return {
          label: 'متوقف بانتظار قرار',
          colorClass: 'text-amber-700',
          borderClass: 'border-amber-300',
          bgClass: 'bg-amber-50',
          icon: PauseCircle,
        };
      case 'completed':
        return {
          label: 'مكتمل جميع المراحل',
          colorClass: 'text-blue-700',
          borderClass: 'border-blue-300',
          bgClass: 'bg-blue-50',
          icon: CheckCircle2,
        };
      case 'failed':
        return {
          label: 'توقف بسبب خطأ',
          colorClass: 'text-red-700',
          borderClass: 'border-red-300',
          bgClass: 'bg-red-50',
          icon: AlertTriangle,
        };
      case 'available':
        return {
          label: 'جاهز عند البداية',
          colorClass: 'text-sky-700',
          borderClass: 'border-sky-300',
          bgClass: 'bg-sky-50',
          icon: Clock3,
        };
    }
  };

  const STAGE_BAR_COLORS = [
    'from-blue-500 to-sky-400',
    'from-amber-400 to-yellow-400',
    'from-emerald-500 to-green-400',
    'from-sky-500 to-blue-400',
    'from-rose-500 to-red-400',
    'from-green-500 to-emerald-400',
  ];

  const maxStageCount = Math.max(1, ...stageCounts.map((s) => s.count));

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            مسار مراحل نماذج الذكاء الاصطناعي
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            رسم بياني ديناميكي يوضح بدقة المرحلة التي وصل إليها أو توقف عندها كل نموذج ذكاء اصطناعي.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAgentsView}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 self-start sm:self-auto whitespace-nowrap transition-colors"
        >
          <span>إدارة الوكلاء</span>
          <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Honest Data Source Notice */}
      <div className="glass-panel rounded-2xl border-blue-200/80 bg-gradient-to-l from-blue-50/70 via-white to-amber-50/70 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {engineStatus === 'connected'
            ? 'يتم تحديث مراحل النماذج لحظياً من محرك التنفيذ السحابي المتصل.'
            : 'تُعرض المراحل الحالية استناداً إلى حالة المهام والوكلاء في الجلسة، وتتحدث تلقائياً فور ربط المحرك السحابي.'}
        </span>
        <span className="font-mono tabular-nums font-bold text-emerald-700">
          إجمالي النماذج: {summary.total}
        </span>
      </div>

      {/* Summary Counts Strip */}
      <section aria-label="ملخص حالات المراحل" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="glass-panel rounded-2xl p-3.5 sm:p-4 border-emerald-200/80 bg-gradient-to-br from-emerald-50/80 to-white">
          <p className="text-[11px] font-medium text-emerald-800">يعمل الآن</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-emerald-600 font-mono tabular-nums">
            {summary.working}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5 sm:p-4 border-amber-200/80 bg-gradient-to-br from-amber-50/80 to-white">
          <p className="text-[11px] font-medium text-amber-800">متوقف عند مرحلة</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-amber-600 font-mono tabular-nums">
            {summary.stopped}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5 sm:p-4 border-blue-200/80 bg-gradient-to-br from-blue-50/80 to-white">
          <p className="text-[11px] font-medium text-blue-800">أتم المراحل (٦/٦)</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-blue-600 font-mono tabular-nums">
            {summary.completed}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5 sm:p-4 border-red-200/80 bg-gradient-to-br from-red-50/80 to-white">
          <p className="text-[11px] font-medium text-red-800">توقف بسبب خطأ</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-red-600 font-mono tabular-nums">
            {summary.failed}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-3.5 sm:p-4 border-sky-200/80 bg-gradient-to-br from-sky-50/80 to-white col-span-2 sm:col-span-1">
          <p className="text-[11px] font-medium text-sky-800">جاهز عند البداية</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-sky-600 font-mono tabular-nums">
            {summary.ready}
          </p>
        </div>
      </section>

      {/* Dynamic Distribution Bar Chart Across the 6 Pipeline Stages */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              الرسم البياني لتوزّع النماذج حسب المرحلة
            </h2>
            <p className="text-xs text-slate-600">
              اضغط على أي مرحلة لتصفية النماذج المتوقفة أو العاملة عندها.
            </p>
          </div>
          {stageStepFilter !== null && (
            <button
              type="button"
              onClick={() => setStageStepFilter(null)}
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              إظهار كل المراحل
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {stageCounts.map((stage, idx) => {
            const isSelected = stageStepFilter === stage.stepNumber;
            const barHeightPercent = Math.max(12, Math.round((stage.count / maxStageCount) * 100));
            const barGradient = STAGE_BAR_COLORS[idx % STAGE_BAR_COLORS.length];
            return (
              <button
                key={stage.stepNumber}
                type="button"
                onClick={() =>
                  setStageStepFilter(isSelected ? null : stage.stepNumber)
                }
                className={`flex flex-col justify-between rounded-xl border p-3 text-right transition-all ${
                  isSelected
                    ? 'border-blue-400 bg-blue-50/80 shadow-sm'
                    : 'border-slate-200 bg-slate-50/60 hover:bg-white hover:border-blue-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="text-[11px] font-medium text-slate-600">
                    مرحلة {stage.stepNumber}
                  </span>
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-900">
                    {stage.count}
                  </span>
                </div>

                {/* Vertical Dynamic Bar */}
                <div className="my-3 h-16 w-full flex items-end rounded-lg bg-slate-100 p-1.5 border border-slate-200/70">
                  <div
                    className={`w-full rounded-md transition-all duration-500 ${
                      stage.count > 0
                        ? `bg-gradient-to-t ${barGradient}`
                        : 'bg-slate-200/80'
                    }`}
                    style={{ height: `${stage.count > 0 ? barHeightPercent : 8}%` }}
                  />
                </div>

                <span className="text-xs font-semibold text-slate-800 leading-snug">
                  {stage.shortTitle}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Filter & Search Bar */}
      <div className="glass-panel rounded-2xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl border border-slate-200 bg-slate-100/80 p-1">
          {[
            { id: 'all', label: 'الكل' },
            { id: 'working', label: 'يعمل الآن' },
            { id: 'stopped', label: 'توقف مؤقتاً' },
            { id: 'failed', label: 'فشل' },
            { id: 'completed', label: 'مكتمل' },
            { id: 'ready', label: 'جاهز' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as StageFilter)}
              className={`min-h-[36px] shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                statusFilter === tab.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم النموذج أو المرحلة..."
            className="h-10 w-full md:w-64 rounded-xl border border-slate-200 bg-white pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Per-Model Dynamic Pipeline Diagrams */}
      <div className="space-y-4">
        {filteredModels.length === 0 ? (
          <div className="glass-panel rounded-2xl p-10 text-center text-sm text-slate-600">
            لا توجد نماذج مطابقة للتصفية الحالية.
          </div>
        ) : (
          filteredModels.map((model) => {
            const meta = statusMeta(model.agent.status);
            const StatusIcon = meta.icon;
            const currentStageInfo = PIPELINE_STAGES[model.currentStage - 1];
            const activeInspectedStep =
              inspectedNode?.agentId === model.agent.id
                ? inspectedNode.stepNumber
                : model.currentStage;
            const activeInspectedDef = PIPELINE_STAGES[activeInspectedStep - 1];

            return (
              <article
                key={model.agent.id}
                className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4"
              >
                {/* Model Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${meta.borderClass} ${meta.bgClass} ${meta.colorClass}`}
                    >
                      <Cpu className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-bold text-slate-900">
                          {model.arabicModelName}
                        </h2>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${meta.colorClass}`}
                        >
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{meta.label}</span>
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {model.agent.specialty} · آخر تحديث: {model.agent.lastUpdated}
                      </p>
                    </div>
                  </div>

                  {/* Exact Current / Stopped Stage Summary */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-right sm:text-left">
                      <p className="text-xs font-bold text-slate-900">
                        {model.statusCategory === 'completed'
                          ? 'وصل إلى المرحلة ٦ من ٦'
                          : model.statusCategory === 'working'
                            ? `يعمل في المرحلة ${model.currentStage} من ٦`
                            : model.statusCategory === 'ready'
                              ? 'في المرحلة ١ من ٦'
                              : `توقف عند المرحلة ${model.currentStage} من ٦`}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {currentStageInfo.shortTitle}
                      </p>
                    </div>
                    <div className="flex h-10 min-w-[54px] items-center justify-center rounded-xl border border-blue-200 bg-blue-50 px-2.5 font-mono tabular-nums text-xs font-bold text-blue-700">
                      {model.progressPercent}%
                    </div>
                  </div>
                </div>

                {/* Dynamic Interactive Stage Flowchart (Desktop horizontal RTL / Mobile 2-col responsive grid) */}
                <div className="relative pt-1">
                  {/* Connector line on desktop */}
                  <div
                    aria-hidden="true"
                    className="hidden lg:block absolute top-[22px] right-8 left-8 h-[4px] rounded-full bg-slate-200"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        model.statusCategory === 'failed'
                          ? 'bg-gradient-to-l from-emerald-500 to-red-500'
                          : model.statusCategory === 'stopped'
                            ? 'bg-gradient-to-l from-emerald-500 to-amber-500'
                            : 'bg-gradient-to-l from-emerald-500 to-blue-600'
                      }`}
                      style={{
                        width: `${Math.max(
                          0,
                          ((model.currentStage - 1) / (PIPELINE_STAGES.length - 1)) * 100
                        )}%`,
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 relative z-10">
                    {PIPELINE_STAGES.map((stage) => {
                      const isPast =
                        stage.stepNumber < model.currentStage ||
                        (model.statusCategory === 'completed' && stage.stepNumber <= 6);
                      const isCurrent =
                        stage.stepNumber === model.currentStage &&
                        model.statusCategory !== 'completed';
                      const isInspected = activeInspectedStep === stage.stepNumber;

                      let nodeStyle =
                        'border-slate-200 bg-slate-50/90 text-slate-500 hover:bg-white';
                      let numBg = 'bg-slate-200 text-slate-700';
                      let badgeText = 'قادمة';

                      if (isPast) {
                        nodeStyle =
                          'border-emerald-300 bg-emerald-50 text-emerald-900';
                        numBg = 'bg-emerald-600 text-white';
                        badgeText = 'مكتملة';
                      } else if (isCurrent) {
                        if (model.statusCategory === 'failed') {
                          nodeStyle =
                            'border-red-400 bg-red-50 text-red-900 shadow-xs';
                          numBg = 'bg-red-600 text-white';
                          badgeText = 'توقف بخطأ';
                        } else if (model.statusCategory === 'stopped') {
                          nodeStyle =
                            'border-amber-400 bg-amber-50 text-amber-900 shadow-xs';
                          numBg = 'bg-amber-500 text-white';
                          badgeText = 'متوقف هنا';
                        } else if (model.statusCategory === 'working') {
                          nodeStyle =
                            'border-emerald-500 bg-gradient-to-br from-emerald-500 to-green-600 text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.5)]';
                          numBg = 'bg-white/25 text-white';
                          badgeText = 'يعمل هنا';
                        } else {
                          nodeStyle =
                            'border-blue-400 bg-blue-50 text-blue-900';
                          numBg = 'bg-blue-600 text-white';
                          badgeText = 'نقطة البدء';
                        }
                      }

                      return (
                        <button
                          key={stage.stepNumber}
                          type="button"
                          onClick={() =>
                            setInspectedNode({
                              agentId: model.agent.id,
                              stepNumber: stage.stepNumber,
                            })
                          }
                          className={`flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-right transition-all ${nodeStyle} ${
                            isInspected ? 'ring-2 ring-blue-500/40' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between w-full gap-1">
                            <span
                              className={`flex h-6 w-6 items-center justify-center rounded-lg font-mono tabular-nums text-xs font-bold ${numBg}`}
                            >
                              {stage.stepNumber}
                            </span>
                            <span className="text-[10px] font-semibold opacity-95">
                              {badgeText}
                            </span>
                          </div>
                          <span className="text-xs font-semibold leading-snug">
                            {stage.shortTitle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Stage Detail Box */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-blue-700">
                        تفاصيل المرحلة {activeInspectedDef.stepNumber}: {activeInspectedDef.title}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {activeInspectedStep === model.currentStage
                        ? model.stopReason
                        : activeInspectedDef.description}
                    </p>
                  </div>

                  {model.linkedTask && (
                    <button
                      type="button"
                      onClick={() => onOpenTaskWindow(model.linkedTask!.id)}
                      className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      <span>فتح المهمة المرتبطة</span>
                      <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
