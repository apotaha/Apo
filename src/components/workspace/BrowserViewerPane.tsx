import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock3,
  Globe,
  PlayCircle,
  RefreshCw,
} from 'lucide-react';
import type { BrowserSessionPreview } from '../../types/workspace';

interface BrowserViewerPaneProps {
  taskTitle: string;
  session: BrowserSessionPreview;
  onRefreshPreview: () => void;
}

export function BrowserViewerPane({
  taskTitle,
  session,
  onRefreshPreview,
}: BrowserViewerPaneProps) {
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      setViewport(window.innerWidth < 768 ? 'mobile' : 'desktop');
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  const stateLabel =
    session.sessionState === 'demo_simulation'
      ? 'وضع محاكاة (Demo)'
      : session.sessionState === 'awaiting_connection'
        ? 'بانتظار اتصال محرك المتصفح'
        : session.sessionState === 'working'
          ? 'يعمل'
          : session.sessionState === 'connected'
            ? 'متصل'
            : session.sessionState === 'error'
              ? 'حدث خطأ'
              : 'متوقف مؤقتاً';

  return (
    <div className="glass-panel flex flex-col rounded-2xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-l from-blue-50/70 via-white to-emerald-50/60 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Globe className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <div
            dir="ltr"
            className="flex-1 truncate rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono text-slate-700"
          >
            {session.currentUrl}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefreshPreview}
            aria-label="تحديث لقطة المتصفح"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-blue-50 hover:text-blue-600"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x xl:divide-x-reverse divide-slate-200/80">
        <div className="xl:col-span-8 bg-slate-50/90 p-4 sm:p-6 flex flex-col items-center justify-center min-h-[300px]">
          <div
            className={`w-full rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden transition-all duration-300 ${
              viewport === 'mobile' ? 'max-w-[360px]' : 'max-w-full'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
              <span className="font-semibold text-slate-900 truncate">{session.pageTitle}</span>
              <span className="text-[11px] font-medium text-blue-700 whitespace-nowrap shrink-0">
                {stateLabel}
              </span>
            </div>

            <div className="p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900">
                {session.previewHeadings[0] ?? taskTitle}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {session.previewDescription}
              </p>
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 p-4 flex flex-col bg-white/70">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200/80">
            <h4 className="text-sm font-semibold text-slate-900">خطوات تحكم الوكيل</h4>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {session.actionEvents.length} أحداث
            </span>
          </div>

          <ul className="mt-3 space-y-3 flex-1 overflow-y-auto max-h-[320px]">
            {session.actionEvents.map((step) => (
              <li
                key={step.id}
                className="flex items-start gap-2.5 border-b border-slate-100 pb-3 last:border-b-0 last:pb-0"
              >
                <span className="mt-0.5 shrink-0">
                  {step.status === 'done' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  ) : step.status === 'running' ? (
                    <PlayCircle className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  ) : (
                    <Clock3 className="h-4 w-4 text-amber-500" aria-hidden="true" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">{step.label}</p>
                  <p className="text-[11px] text-slate-600">{step.detail}</p>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="font-mono truncate" dir="ltr">
                      {step.target ?? ''}
                    </span>
                    <span className="font-mono tabular-nums shrink-0">{step.timestamp}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
