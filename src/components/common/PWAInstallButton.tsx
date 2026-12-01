import { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="تثبيت التطبيق على الهاتف"
        title="تثبيت التطبيق على شاشة الأندرويد الرئيسية"
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-400/50 bg-gradient-to-b from-indigo-500 via-indigo-600 to-blue-700 text-white font-bold shadow-[0_3px_0_#1e3a8a,0_8px_16px_-6px_rgba(37,99,235,0.5),inset_0_1.5px_0_rgba(255,255,255,0.5)] hover:brightness-105 active:translate-y-[1.5px] transition-all whitespace-nowrap shrink-0 ${
          compact ? 'h-10 px-2.5 text-xs' : 'min-h-[40px] px-3.5 py-2 text-xs'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>تثبيت على الهاتف</span>
      </button>
    );
  }

  if (isIOS || !compact) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          aria-label="دليل التثبيت كتطبيق هاتف"
          title="تثبيت كتطبيق مستقل على الهاتف"
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-gradient-to-b from-white to-indigo-50 text-indigo-800 font-bold shadow-[0_3px_0_#c7d2fe,inset_0_1.5px_0_#ffffff] hover:bg-indigo-100 active:translate-y-[1.5px] transition-all whitespace-nowrap shrink-0 ${
            compact ? 'h-10 px-2.5 text-xs' : 'min-h-[40px] px-3.5 py-2 text-xs'
          }`}
        >
          <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>تثبيت على الهاتف</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setShowGuide(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-3"
            >
              <h3 className="text-base font-bold text-slate-900">
                تثبيت التطبيق على هاتفك (Android / iOS)
              </h3>
              {isIOS ? (
                <p className="text-xs text-slate-600 leading-relaxed">
                  1. اضغط على زر <strong>المشاركة (Share)</strong> في متصفح Safari.
                  <br />
                  2. اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </p>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  1. افتح قائمة المتصفح (<strong>⋮</strong>) في Chrome على الأندرويد.
                  <br />
                  2. اضغط على <strong>تثبيت التطبيق / Install app</strong> أو <strong>Add to Home screen</strong> ليعمل في نافذة مستقلة مع الإشعارات والاهتزاز والنافذة العائمة.
                </p>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full h-10 rounded-xl bg-blue-600 text-xs font-bold text-white hover:bg-blue-700"
              >
                حسناً
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
