import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  FileCode2,
  PlayCircle,
} from 'lucide-react';
import type { AgentTask } from '../../types/workspace';
import { TaskStatusLabel } from '../common/TaskStatusLabel';

interface ExecutionTrackerPanelProps {
  task: AgentTask;
  onOpenCodeFile?: () => void;
}

export function ExecutionTrackerPanel({
  task,
  onOpenCodeFile,
}: ExecutionTrackerPanelProps) {
  const completedSteps = task.steps.filter((s) => s.status === 'completed');
  const currentStep = task.steps.find((s) => s.status === 'current');
  const remainingSteps = task.steps.filter((s) => s.status === 'remaining');

  return (
    <aside className="glass-panel rounded-2xl p-4 sm:p-5 space-y-5 flex flex-col">
      <div className="space-y-2 border-b border-slate-200/80 pb-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-blue-600">متابعة التنفيذ</span>
          <TaskStatusLabel status={task.status} />
        </div>
        <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
          {task.title}
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">{task.arabicPrompt}</p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-600 font-medium">نسبة التقدم</span>
          <span className="font-mono tabular-nums font-bold text-emerald-600">
            {task.progress}%
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-gradient-to-l from-emerald-500 via-blue-500 to-sky-400 transition-all duration-300"
            style={{ width: `${task.progress}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
          <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-2.5">
            <span className="block text-[11px] text-blue-700 font-medium">وقت البدء</span>
            <span className="mt-0.5 block font-mono tabular-nums text-slate-900 font-semibold">
              {task.startedAt}
            </span>
          </div>
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-2.5">
            <span className="block text-[11px] text-emerald-700 font-medium">مدة التنفيذ</span>
            <span className="mt-0.5 block font-mono tabular-nums text-slate-900 font-semibold">
              {task.durationLabel}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-slate-700">الخطوة الحالية</h3>
        {currentStep ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 flex items-start gap-2.5">
            <PlayCircle className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900">{currentStep.title}</p>
              {currentStep.durationLabel && (
                <p className="mt-0.5 text-[11px] text-emerald-700 font-medium">
                  {currentStep.durationLabel}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">لا توجد خطوة نشطة حالياً.</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 text-xs">
        <div className="space-y-1.5">
          <h3 className="font-semibold text-slate-700">
            الخطوات المكتملة ({completedSteps.length})
          </h3>
          {completedSteps.length === 0 ? (
            <p className="text-slate-400">لم تكتمل خطوات بعد.</p>
          ) : (
            <ul className="space-y-1.5">
              {completedSteps.map((s) => (
                <li key={s.id} className="flex items-start gap-2 text-slate-700">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                  <span className="flex-1">{s.title}</span>
                  {s.durationLabel && (
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      {s.durationLabel}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-1.5">
          <h3 className="font-semibold text-slate-700">
            الخطوات المتبقية ({remainingSteps.length})
          </h3>
          {remainingSteps.length === 0 ? (
            <p className="text-slate-400">لا توجد خطوات متبقية.</p>
          ) : (
            <ul className="space-y-1.5">
              {remainingSteps.map((s) => (
                <li key={s.id} className="flex items-start gap-2 text-slate-500">
                  <Clock3 className="h-3.5 w-3.5 shrink-0 text-amber-500 mt-0.5" />
                  <span>{s.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-200/80 pt-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-700">
            الملفات المنشأة والمعدلة ({task.codeChanges.length})
          </h3>
          {task.codeChanges.length > 0 && onOpenCodeFile && (
            <button
              type="button"
              onClick={onOpenCodeFile}
              className="text-[11px] font-semibold text-blue-600 hover:underline"
            >
              عرض في محرر الأكواد
            </button>
          )}
        </div>
        {task.codeChanges.length === 0 ? (
          <p className="text-xs text-slate-400">لم تُعدّل ملفات في هذه المهمة بعد.</p>
        ) : (
          <ul className="space-y-1.5">
            {task.codeChanges.map((f) => (
              <li
                key={f.path}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                  <span dir="ltr" className="truncate font-mono text-[11px] text-slate-800">
                    {f.path}
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-emerald-700 shrink-0 font-medium" dir="ltr">
                  +{f.additions}/-{f.deletions}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t border-slate-200/80 pt-3">
        <h3 className="text-xs font-semibold text-slate-700">
          التنبيهات والأخطاء ({task.warningsAndErrors.length})
        </h3>
        {task.warningsAndErrors.length === 0 ? (
          <p className="text-xs text-slate-400">لا توجد أخطاء أو تحذيرات مسجلة.</p>
        ) : (
          <ul className="space-y-2">
            {task.warningsAndErrors.map((w) => (
              <li
                key={w.id}
                className={`rounded-xl border px-3 py-2 text-xs leading-relaxed flex items-start gap-2 ${
                  w.level === 'error'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{w.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
