import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  MousePointer2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  BrowserSessionPreview,
  EngineConnectionStatus,
} from '../../types/workspace';
import { BrowserSessionStatusLabel } from '../common/TaskStatusLabel';

interface LiveBrowserWindowProps {
  taskTitle: string;
  session: BrowserSessionPreview;
  engineStatus: EngineConnectionStatus;
  demoPlaying: boolean;
  onToggleDemoMode: (enable: boolean) => void;
  onToggleDemoPlay: () => void;
  onResetDemo: () => void;
  onStepDemo: () => void;
  onNavigateControl: (action: 'back' | 'forward' | 'refresh') => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: () => void;
  onOpenSettings: () => void;
}

export function LiveBrowserWindow({
  taskTitle,
  session,
  engineStatus,
  demoPlaying,
  onToggleDemoMode,
  onToggleDemoPlay,
  onResetDemo,
  onStepDemo,
  onNavigateControl,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
  onOpenSettings,
}: LiveBrowserWindowProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [autoViewportMode, setAutoViewportMode] = useState<'desktop' | 'mobile'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => {
      setAutoViewportMode(window.innerWidth < 768 ? 'mobile' : 'desktop');
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    if (videoRef.current && session.remoteStreamUrl) {
      videoRef.current.src = session.remoteStreamUrl;
    }
  }, [session.remoteStreamUrl]);

  const isDemoMode = engineStatus === 'demo_simulation';
  const isLiveConnected = engineStatus === 'connected';

  const effectiveStatus = isDemoMode
    ? 'demo_simulation'
    : isLiveConnected
      ? session.sessionState
      : engineStatus === 'error'
        ? 'error'
        : 'awaiting_connection';

  return (
    <div className="glass-panel-elevated rounded-2xl overflow-hidden flex flex-col">
      {/* Demo Warning Strip */}
      {isDemoMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <span>
              <strong className="font-semibold">وضع المحاكاة التجريبية: </strong>
              عرض تفاعلي للمؤشر والنقرات والكتابة ولا يمثل تنفيذاً حقيقياً من محرك خارجي.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleDemoPlay}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-400 px-2.5 text-[11px] font-semibold text-slate-950 hover:bg-amber-300"
            >
              {demoPlaying ? (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  <span>إيقاف مؤقت</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>تشغيل</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onStepDemo}
              className="inline-flex h-8 items-center rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100/70"
            >
              الخطوة التالية
            </button>
            <button
              type="button"
              onClick={onResetDemo}
              aria-label="إعادة ضبط المحاكاة"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300 bg-white text-amber-800 hover:bg-amber-100/70"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onToggleDemoMode(false)}
              className="inline-flex h-8 items-center rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
            >
              إنهاء المحاكاة
            </button>
          </div>
        </div>
      )}

      {/* Browser Tabs Row */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 px-2.5 sm:px-3 pt-2.5 pb-1.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-0">
          {session.tabs.map((tab) => (
            <div
              key={tab.id}
              className={`group flex items-center gap-1.5 rounded-t-lg border px-2.5 sm:px-3 py-1.5 text-xs transition-colors shrink-0 max-w-[155px] sm:max-w-[200px] ${
                tab.active
                  ? 'border-slate-200 border-b-white bg-white text-blue-700 font-semibold shadow-xs'
                  : 'border-transparent bg-slate-200/50 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="truncate text-right"
              >
                {tab.title}
              </button>
              {session.tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => onCloseTab(tab.id)}
                  aria-label={`إغلاق تبويب ${tab.title}`}
                  className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={onOpenNewTab}
            aria-label="فتح تبويب متصفح جديد"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0 px-1">
          <BrowserSessionStatusLabel state={effectiveStatus} />
        </div>
      </div>

      {/* Browser Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-2.5 sm:px-4 py-2">
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0" dir="ltr">
          <button
            type="button"
            onClick={() => onNavigateControl('back')}
            disabled={!session.canGoBack && !isDemoMode}
            aria-label="رجوع"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-35"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigateControl('forward')}
            disabled={!session.canGoForward && !isDemoMode}
            aria-label="تقدم"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-35"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigateControl('refresh')}
            aria-label="تحديث الصفحة"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3 py-1.5">
          <span
            dir="ltr"
            className="truncate font-mono text-[11px] sm:text-xs text-slate-800 select-all"
          >
            {session.currentUrl}
          </span>
          <span className="hidden md:inline truncate max-w-[180px] text-[11px] text-slate-500">
            {session.pageTitle}
          </span>
        </div>
      </div>

      {/* Main Live Browser Canvas */}
      <div className="relative flex-1 bg-gradient-to-br from-sky-50 via-white to-emerald-50/60 p-2.5 sm:p-5 flex items-center justify-center min-h-[380px] sm:min-h-[500px]">
        {session.generatedPreviewHtml && !isDemoMode && !isLiveConnected ? (
          <div
            className={`relative w-full h-[390px] sm:h-[500px] rounded-xl border border-emerald-200 bg-white overflow-hidden shadow-xl transition-all duration-300 ${
              autoViewportMode === 'mobile' ? 'max-w-[390px]' : 'max-w-full'
            }`}
          >
            <iframe
              title={taskTitle}
              sandbox="allow-scripts"
              srcDoc={session.generatedPreviewHtml}
              className="h-full w-full border-0 bg-white"
            />
          </div>
        ) : !isDemoMode && !isLiveConnected ? (
          <div className="w-full max-w-xl rounded-2xl border border-blue-100 bg-white/95 p-6 sm:p-8 text-center space-y-5 shadow-[0_14px_36px_-16px_rgba(37,99,235,0.2)]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500 to-sky-400 text-white shadow-md">
              <WifiOff className="h-6 w-6" aria-hidden="true" />
            </div>

            <div className="space-y-2">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                بانتظار اتصال محرك المتصفح السحابي
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                هذه النافذة مهيأة لاستقبال بث المتصفح الحقيقي وأحداث الماوس والنقر والكتابة عبر WebSocket أو WebRTC من OpenClaw أو Playwright. لا يتم تشغيل أي متصفح وهمي عند غياب الاتصال.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
              <span>المهمة المحددة: {taskTitle}</span>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 font-semibold">
                جاهز للبث المباشر (WebSocket / WebRTC)
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onToggleDemoMode(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-emerald-500 to-blue-600 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white hover:opacity-95 transition-opacity shadow-md"
              >
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>تجربة المحاكاة التفاعلية</span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Settings2 className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                <span>إعدادات الاتصال بالمحرك</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`relative w-full h-[380px] sm:h-[490px] rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xl transition-all duration-300 ${
              autoViewportMode === 'mobile' ? 'max-w-[390px]' : 'max-w-full'
            }`}
          >
            {isLiveConnected && session.remoteStreamUrl ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-contain bg-slate-900"
              />
            ) : (
              <div className="relative h-full w-full overflow-hidden bg-gradient-to-b from-white to-sky-50/40 text-slate-900">
                <div
                  className="transition-transform duration-700 ease-out p-4 sm:p-6 space-y-5"
                  style={{
                    transform: `translateY(-${session.scrollYPercent * 0.45}%)`,
                  }}
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                    <span className="text-sm font-bold text-blue-700">متجر أفق الإلكتروني</span>
                    <div className="flex items-center gap-3 text-xs text-slate-600">
                      <span>الرئيسية</span>
                      <span>المنتجات</span>
                      <span className="font-semibold text-emerald-600">السلة (1)</span>
                    </div>
                  </div>

                  {session.activePageId === 'search_home' && (
                    <div className="space-y-4">
                      <div className="rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 p-5 text-white shadow-sm">
                        <p className="text-xs text-yellow-200 font-semibold">عروض التجهيز المكتبي</p>
                        <h4 className="mt-1 text-lg font-bold">تصفح أحدث الأدوات التقنية</h4>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700">
                          البحث في المتجر
                        </label>
                        <div className="flex items-center gap-2">
                          <div
                            className={`flex-1 rounded-lg border px-3 py-2 text-sm bg-white ${
                              session.activeTypingField?.fieldId === 'search'
                                ? 'border-blue-500 ring-2 ring-blue-500/20'
                                : 'border-slate-300'
                            }`}
                          >
                            <span>
                              {session.activeTypingField?.fieldId === 'search'
                                ? session.activeTypingField.value
                                : session.typedInputs.search || 'ابحث عن منتج...'}
                            </span>
                            {session.activeTypingField?.fieldId === 'search' && (
                              <span className="inline-block w-0.5 h-4 bg-blue-600 align-middle mr-0.5 animate-pulse" />
                            )}
                          </div>
                          <span className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white">
                            بحث
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {session.activePageId === 'product_catalog' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
                        <div className="h-24 rounded-lg bg-gradient-to-br from-sky-100 to-emerald-100 flex items-center justify-center text-xs font-medium text-slate-700">
                          شاشة تصميم 4K
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-900">
                            شاشة تصميم 4K احترافية
                          </span>
                          <span className="font-mono tabular-nums text-xs font-bold text-blue-700">
                            1,850 ر.س
                          </span>
                        </div>
                        <div className="rounded-lg bg-emerald-500 py-2 text-center text-xs font-semibold text-white">
                          أضف إلى السلة
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                        <div className="h-24 rounded-lg bg-amber-50 flex items-center justify-center text-xs font-medium text-amber-800">
                          مصباح مكتب معماري
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-900">
                            مصباح مكتب معماري
                          </span>
                          <span className="font-mono tabular-nums text-xs font-bold text-slate-700">
                            320 ر.س
                          </span>
                        </div>
                        <div className="rounded-lg border border-slate-200 py-2 text-center text-xs font-medium text-slate-700">
                          عرض التفاصيل
                        </div>
                      </div>
                    </div>
                  )}

                  {session.activePageId === 'checkout_form' && (
                    <div className="space-y-4">
                      <h4 className="text-base font-bold text-slate-900">
                        إتمام الطلب والدفع السريع
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <span className="text-xs text-slate-600">الاسم الكامل</span>
                          <div
                            className={`rounded-lg border bg-white px-3 py-2 text-sm ${
                              session.activeTypingField?.fieldId === 'customerName'
                                ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                                : 'border-slate-300'
                            }`}
                          >
                            <span>
                              {session.activeTypingField?.fieldId === 'customerName'
                                ? session.activeTypingField.value
                                : session.typedInputs.customerName || 'خالد المنصور'}
                            </span>
                            {session.activeTypingField?.fieldId === 'customerName' && (
                              <span className="inline-block w-0.5 h-4 bg-emerald-600 align-middle mr-0.5 animate-pulse" />
                            )}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <span className="text-xs text-slate-600">المدينة</span>
                          <div className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                            {session.typedInputs.city || 'الرياض'}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
                        <div className="flex justify-between">
                          <span className="text-slate-600">المجموع الفرعي</span>
                          <span className="font-mono tabular-nums font-medium">1,850.00 ر.س</span>
                        </div>
                        <div className="flex justify-between border-t border-slate-100 pt-2 font-bold text-slate-900">
                          <span>الإجمالي شامل الضريبة</span>
                          <span className="font-mono tabular-nums text-blue-700">2,127.50 ر.س</span>
                        </div>
                      </div>

                      <div className="rounded-lg bg-gradient-to-l from-blue-600 to-emerald-500 py-2.5 text-center text-xs font-semibold text-white">
                        تأكيد ومراجعة الطلب
                      </div>
                    </div>
                  )}

                  {session.activePageId === 'test_report' && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 space-y-2">
                      <p className="text-xs font-semibold text-emerald-700">
                        اكتمل فحص مسار الشراء (محاكاة تجريبية)
                      </p>
                      <h4 className="text-base font-bold text-slate-900">
                        توافق RTL ونموذج الدفع جاهزان للمراجعة
                      </h4>
                      <p className="text-xs text-slate-600">
                        تم اختبار الحقول والتنقل وحفظ تقرير المعاينة ضمن الجلسة التجريبية.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Visible Animated Agent Mouse Cursor + Click Ripple */}
            {session.cursor.visible && (
              <div
                className="pointer-events-none absolute inset-0 overflow-hidden"
                aria-hidden="true"
              >
                {session.cursor.clicking && (
                  <span
                    key={session.cursor.clickId}
                    className="animate-click-ripple absolute h-8 w-8 rounded-full border-2 border-red-500 bg-amber-400/35"
                    style={{
                      left: `${session.cursor.xPercent}%`,
                      top: `${session.cursor.yPercent}%`,
                    }}
                  />
                )}

                <div
                  className="absolute transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    left: `${session.cursor.xPercent}%`,
                    top: `${session.cursor.yPercent}%`,
                    transform: session.cursor.clicking ? 'scale(0.88)' : 'scale(1)',
                  }}
                >
                  <MousePointer2
                    className="h-6 w-6 text-red-500 drop-shadow-[0_4px_10px_rgba(0,0,0,0.28)] fill-white"
                  />
                  {session.cursor.targetLabel && (
                    <div className="mt-1 mr-3 whitespace-nowrap rounded-md border border-blue-200 bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow-md">
                      {session.cursor.targetLabel}
                    </div>
                  )}
                </div>
              </div>
            )}

            {session.activeTypingField && session.activeTypingField.isTyping && (
              <div className="pointer-events-none absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-xs rounded-xl border border-emerald-200 bg-white/95 backdrop-blur-md px-3 py-2 text-xs text-slate-800 shadow-lg">
                <span className="text-emerald-600 font-semibold">يكتب الآن في {session.activeTypingField.fieldLabel}: </span>
                <span className="font-mono text-blue-700">{session.activeTypingField.value}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
