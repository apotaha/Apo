import { useState } from 'react';
import { X } from 'lucide-react';
import { AVAILABLE_TIMEZONES } from '../../data/demoData';
import type {
  AgentTask,
  NewTaskDraft,
  ProjectItem,
  SpecializedAgent,
} from '../../types/workspace';

interface NewTaskModalProps {
  open: boolean;
  projects: ProjectItem[];
  agents: SpecializedAgent[];
  activeRulesCount?: number;
  onClose: () => void;
  onCreateTask: (draft: NewTaskDraft) => Promise<void>;
}

const ARABIC_PROMPT_EXAMPLES = [
  'افتح المتصفح واختبر تدفق تسجيل الدخول وإضافة منتج إلى السلة في متجر أفق.',
  'تحقق من توافق صفحة الفواتير للغة العربية RTL على شاشات الهاتف.',
  'قم ببناء حزمة APK تجريبية جديدة وارفعها في قسم المخرجات.',
];

export function NewTaskModal({
  open,
  projects,
  agents,
  activeRulesCount = 0,
  onClose,
  onCreateTask,
}: NewTaskModalProps) {
  const [arabicPrompt, setArabicPrompt] = useState('');
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [agentId, setAgentId] = useState(agents[0]?.id ?? '');
  const [executionMode, setExecutionMode] =
    useState<AgentTask['executionMode']>('browser_automation');
  const [scheduleNow, setScheduleNow] = useState(false);
  const [scheduledDate, setScheduledDate] = useState('2026-11-29');
  const [scheduledTime, setScheduledTime] = useState('09:00');
  const [timezone, setTimezone] = useState('Asia/Riyadh');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!arabicPrompt.trim()) {
      setErrorText('يرجى كتابة الأمر المطلوب تنفيذه باللغة العربية.');
      return;
    }

    setErrorText('');
    setSubmitting(true);
    try {
      await onCreateTask({
        arabicPrompt,
        title,
        projectId: projectId || projects[0]?.id || '',
        agentId: agentId || agents[0]?.id || '',
        executionMode,
        scheduleNow,
        scheduledDate,
        scheduledTime,
        timezone,
      });
      setArabicPrompt('');
      setTitle('');
      setScheduleNow(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-task-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-elevated w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl pb-safe"
      >
        <div className="flex items-center justify-between border-b border-slate-200/80 bg-gradient-to-l from-blue-50/70 via-white to-emerald-50/60 px-5 py-4">
          <div>
            <h2 id="new-task-title" className="text-base sm:text-lg font-bold text-slate-900">
              إطلاق مهمة جديدة في غرفة التحكم
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              اكتب الأمر باللغة العربية واختر المشروع والوكيل المختص.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-5">
          <div>
            <label
              htmlFor="task-arabic-prompt"
              className="block text-sm font-semibold text-slate-800 mb-1.5"
            >
              الأمر التنفيذي (باللغة العربية)
            </label>
            <textarea
              id="task-arabic-prompt"
              rows={4}
              value={arabicPrompt}
              onChange={(e) => setArabicPrompt(e.target.value)}
              placeholder="مثال: افتح المتصفح وانتقل إلى صفحة الدفع لاختبار النموذج على الجوال..."
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
            {errorText && <p className="mt-1.5 text-xs font-medium text-red-600">{errorText}</p>}

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">أمثلة سريعة:</span>
              {ARABIC_PROMPT_EXAMPLES.map((example, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setArabicPrompt(example)}
                  className="rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 transition-colors"
                >
                  مثال {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="task-title" className="block text-xs font-semibold text-slate-700 mb-1.5">
                عنوان مختصر للمهمة (اختياري)
              </label>
              <input
                id="task-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="يُستخرج تلقائياً من الأمر"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="task-mode" className="block text-xs font-semibold text-slate-700 mb-1.5">
                بيئة التنفيذ
              </label>
              <select
                id="task-mode"
                value={executionMode}
                onChange={(e) =>
                  setExecutionMode(e.target.value as AgentTask['executionMode'])
                }
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="browser_automation">جلسة المتصفح المباشر (Browser Agent)</option>
                <option value="repo_pr">تطوير وتعديل المستودع (Web/Backend)</option>
                <option value="cloud_sandbox">حاوية بناء سحابية (APK / ZIP)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="task-project" className="block text-xs font-semibold text-slate-700 mb-1.5">
                المشروع المرتبط
              </label>
              <select
                id="task-project"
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
              <label htmlFor="task-agent" className="block text-xs font-semibold text-slate-700 mb-1.5">
                الوكيل المختص
              </label>
              <select
                id="task-agent"
                value={agentId}
                onChange={(e) => setAgentId(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.codeName} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleNow}
                onChange={(e) => setScheduleNow(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 bg-white text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm font-semibold text-slate-800">
                جدولة المهمة للتنفيذ في وقت محدد لاحقاً
              </span>
            </label>

            {scheduleNow && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">التاريخ</label>
                  <input
                    type="date"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-mono tabular-nums text-slate-900"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">الساعة</label>
                  <input
                    type="time"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-mono tabular-nums text-slate-900"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    المنطقة الزمنية
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
                  >
                    {AVAILABLE_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
            <p className="text-xs text-slate-600">
              {activeRulesCount > 0
                ? `يلتزم الوكيل تلقائياً بعدد (${activeRulesCount}) قاعدة مرجعية محفوظة وسيتوقف لسؤالك عند أي جزئية مهمة أو خطة مدفوعة.`
                : 'يتم إرسال المهمة لمحرك التنفيذ عند الاتصال أو إضافتها للعرض التجريبي.'}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[40px] rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 shadow-sm"
              >
                {submitting ? 'جاري الإنشاء...' : scheduleNow ? 'حفظ وجدولة المهمة' : 'إنشاء وفتح في غرفة التحكم'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
