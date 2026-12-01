import {
  CheckCircle2,
  Clock3,
  Download,
  ExternalLink,
  FolderPlus,
  Globe,
  Keyboard,
  MousePointerClick,
  Play,
  Save,
  Search,
  ScrollText,
  XCircle,
} from 'lucide-react';
import type { AgentActionEvent, AgentActionType } from '../../types/workspace';

interface AgentEventsPanelProps {
  events: AgentActionEvent[];
  isDemoMode: boolean;
  onFocusEventCoords?: (event: AgentActionEvent) => void;
}

const ACTION_ICONS: Record<AgentActionType, typeof Globe> = {
  open_browser: Globe,
  navigate: ExternalLink,
  search: Search,
  click: MousePointerClick,
  type_text: Keyboard,
  scroll: ScrollText,
  open_tab: ExternalLink,
  close_tab: XCircle,
  download_file: Download,
  create_project: FolderPlus,
  run_test: Play,
  save_results: Save,
};

const ACTION_BADGE_COLORS: Record<AgentActionType, string> = {
  open_browser: 'bg-blue-100 text-blue-600',
  navigate: 'bg-sky-100 text-sky-600',
  search: 'bg-amber-100 text-amber-700',
  click: 'bg-rose-100 text-rose-600',
  type_text: 'bg-emerald-100 text-emerald-700',
  scroll: 'bg-yellow-100 text-amber-700',
  open_tab: 'bg-indigo-100 text-indigo-600',
  close_tab: 'bg-red-100 text-red-600',
  download_file: 'bg-green-100 text-green-700',
  create_project: 'bg-blue-100 text-blue-700',
  run_test: 'bg-emerald-100 text-emerald-700',
  save_results: 'bg-teal-100 text-teal-700',
};

export function AgentEventsPanel({
  events,
  isDemoMode,
  onFocusEventCoords,
}: AgentEventsPanelProps) {
  return (
    <div className="glass-panel rounded-2xl flex flex-col overflow-hidden h-full">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-emerald-50/50 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">سجل أحداث الوكيل المباشر</h3>
          <p className="text-[11px] text-slate-500">
            {isDemoMode
              ? 'أحداث المحاكاة التجريبية — ليست تنفيذاً حقيقياً'
              : 'يستقبل الأحداث من محرك التنفيذ عند الاتصال'}
          </p>
        </div>
        <span className="font-mono tabular-nums text-xs font-semibold text-blue-600">
          {events.length} حدث
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 max-h-[420px]">
        {events.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            لا توجد أحداث مرئية مسجلة حتى الآن.
          </div>
        ) : (
          events.map((ev) => {
            const Icon = ACTION_ICONS[ev.type] ?? Globe;
            const iconColors = ACTION_BADGE_COLORS[ev.type] ?? 'bg-blue-100 text-blue-600';
            return (
              <div
                key={ev.id}
                onClick={() => ev.coords && onFocusEventCoords?.(ev)}
                className={`rounded-xl border border-slate-200/80 bg-white p-3 transition-colors ${
                  ev.coords ? 'cursor-pointer hover:bg-blue-50/40' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${iconColors}`}>
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">{ev.label}</span>
                        {ev.isDemo && (
                          <span className="text-[10px] font-semibold text-amber-700">محاكاة</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                        {ev.detail}
                      </p>
                      {ev.target && (
                        <p
                          dir="ltr"
                          className="mt-1 truncate font-mono text-[11px] text-slate-400 text-left"
                        >
                          {ev.target}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {ev.timestamp}
                    </span>
                    {ev.status === 'done' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-label="تم" />
                    ) : ev.status === 'running' ? (
                      <Clock3 className="h-3.5 w-3.5 text-blue-600" aria-label="جاري" />
                    ) : ev.status === 'error' ? (
                      <XCircle className="h-3.5 w-3.5 text-red-600" aria-label="خطأ" />
                    ) : (
                      <Clock3 className="h-3.5 w-3.5 text-slate-400" aria-label="ينتظر" />
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
