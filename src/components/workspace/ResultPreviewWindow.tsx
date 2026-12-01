import { ExternalLink, Layers } from 'lucide-react';
import type { AgentTask } from '../../types/workspace';

interface ResultPreviewWindowProps {
  task: AgentTask;
  onFocusBrowser: () => void;
}

export function ResultPreviewWindow({
  task,
  onFocusBrowser,
}: ResultPreviewWindowProps) {
  return (
    <div className="glass-panel rounded-2xl overflow-hidden flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-gradient-to-l from-emerald-50/70 via-white to-blue-50/60 px-4 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-blue-600" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">معاينة المشروع الناتج</h3>
        </div>
        <button
          type="button"
          onClick={onFocusBrowser}
          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
        >
          <span>فتح في المتصفح</span>
          <ExternalLink className="h-3 w-3" />
        </button>
      </div>

      <div className="p-4 space-y-4 flex-1 flex flex-col justify-between">
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-500">المشروع: {task.projectName}</p>
          <p className="text-sm text-slate-700 leading-relaxed">{task.previewResultSummary}</p>
          <div
            dir="ltr"
            className="rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2 font-mono text-xs text-blue-700 truncate"
          >
            {task.previewResultUrl}
          </div>
        </div>

        <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-4 text-xs text-slate-700 leading-relaxed">
          عند اكتمال النشر على بيئة المعاينة (Cloudflare Pages Preview)، يتم ربط رابط المعاينة المباشر هنا للتحقق النهائي.
        </div>
      </div>
    </div>
  );
}
