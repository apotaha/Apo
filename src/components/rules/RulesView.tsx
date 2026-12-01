import { useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  ClipboardCopy,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AgentRule,
  AgentRuleCategory,
  AgentRuleSeverity,
  AlertSoundPreset,
} from '../../types/workspace';
import { SOUND_PRESET_LABELS, playAgentDistinctiveSound } from '../../services/agentAlertAudio';
import {
  agentRulesService,
  type AgentAlertPreferences,
} from '../../services/agentRulesService';
import type { NotificationPermissionState } from '../../services/agentNotificationService';

interface RulesViewProps {
  rules: AgentRule[];
  alertPrefs: AgentAlertPreferences;
  permissionStatus: NotificationPermissionState;
  onAddRule: (
    rule: Omit<AgentRule, 'id' | 'createdAt' | 'updatedAt'>
  ) => void;
  onUpdateRule: (rule: AgentRule) => void;
  onDeleteRule: (ruleId: string) => void;
  onUpdateAlertPrefs: (prefs: AgentAlertPreferences) => void;
  onRequestPermission: () => void;
  onTriggerTestFloatingAlert: (scenario: 'completion' | 'paid_plan_stop') => void;
}

const CATEGORY_LABELS: Record<AgentRuleCategory, string> = {
  billing: 'الاشتراكات والمدفوعات',
  decision: 'جزئية مهمة واستشارة',
  security: 'الأمان والبيانات',
  publishing: 'النشر والإرسال الخارجي',
  general: 'قاعدة عامة',
};

const SEVERITY_META: Record<
  AgentRuleSeverity,
  { label: string; colorClass: string; badgeClass: string }
> = {
  strict_block: {
    label: 'منع تام قبل موافقتي',
    colorClass: 'text-red-700',
    badgeClass: 'border-red-200 bg-red-50 text-red-700',
  },
  ask_before_action: {
    label: 'توقف وسؤالي فوراً',
    colorClass: 'text-amber-700',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  notify_only: {
    label: 'تنبيه صوتي ونافذة عائمة',
    colorClass: 'text-blue-700',
    badgeClass: 'border-blue-200 bg-blue-50 text-blue-700',
  },
};

export function RulesView({
  rules,
  alertPrefs,
  permissionStatus,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onUpdateAlertPrefs,
  onRequestPermission,
  onTriggerTestFloatingAlert,
}: RulesViewProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AgentRule | null>(null);
  const [titleInput, setTitleInput] = useState('');
  const [ruleTextInput, setRuleTextInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<AgentRuleCategory>('billing');
  const [severityInput, setSeverityInput] = useState<AgentRuleSeverity>('strict_block');
  const [keywordsInput, setKeywordsInput] = useState('');
  const [isPrimaryInput, setIsPrimaryInput] = useState(true);
  const [copiedRef, setCopiedRef] = useState(false);

  const primaryActiveCount = rules.filter((r) => r.enabled && r.isPrimaryReference).length;

  const openCreate = () => {
    setEditingRule(null);
    setTitleInput('');
    setRuleTextInput('');
    setCategoryInput('decision');
    setSeverityInput('ask_before_action');
    setKeywordsInput('');
    setIsPrimaryInput(true);
    setFormOpen(true);
  };

  const openEdit = (rule: AgentRule) => {
    setEditingRule(rule);
    setTitleInput(rule.title);
    setRuleTextInput(rule.ruleText);
    setCategoryInput(rule.category);
    setSeverityInput(rule.severity);
    setKeywordsInput(rule.triggerKeywords.join('، '));
    setIsPrimaryInput(rule.isPrimaryReference);
    setFormOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleInput.trim() || !ruleTextInput.trim()) return;

    const triggerKeywords = keywordsInput
      .split(/[،,]/)
      .map((k) => k.trim())
      .filter(Boolean);

    if (editingRule) {
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}`;
      onUpdateRule({
        ...editingRule,
        title: titleInput.trim(),
        ruleText: ruleTextInput.trim(),
        category: categoryInput,
        severity: severityInput,
        isPrimaryReference: isPrimaryInput,
        triggerKeywords,
        updatedAt: stamp,
      });
    } else {
      onAddRule({
        title: titleInput.trim(),
        ruleText: ruleTextInput.trim(),
        category: categoryInput,
        severity: severityInput,
        enabled: true,
        isPrimaryReference: isPrimaryInput,
        triggerKeywords,
      });
    }

    setFormOpen(false);
    setEditingRule(null);
  };

  const handleCopyReference = async () => {
    try {
      await navigator.clipboard.writeText(
        agentRulesService.buildPrimaryRulesReferenceSummary(rules)
      );
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            قواعد الوكيل المرجعية والحدود الصارمة
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            اكتب قواعدك باللغة العربية لتكون المرجع الرئيسي الذي لا يتخطاه الوكيل أبداً، مع إظهار نافذة عائمة وصوت مميز عند أي جزئية مهمة أو عند انتهاء المهام.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:opacity-95 self-start sm:self-auto whitespace-nowrap shadow-sm"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>إضافة قاعدة جديدة</span>
        </button>
      </div>

      {/* Floating Phone Surface & Sound Settings Panel */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4 border-blue-200/80">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 via-emerald-500 to-amber-400 text-white shadow-sm">
              <BellRing className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                النافذة العائمة على سطح الهاتف والصوت المميز للوكيل
              </h2>
              <p className="text-xs text-slate-600">
                عند انتهاء أي مهمة أو عند احتياج الوكيل لسؤالك، تخرج نافذة عائمة مع نغمة رنين خاصة تميّز تواصل الوكيل معك.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRequestPermission}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                permissionStatus === 'granted'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                  : 'border-blue-300 bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {permissionStatus === 'granted'
                  ? 'إشعارات سطح الهاتف مفعّلة'
                  : permissionStatus === 'denied'
                    ? 'الإشعارات محجوبة من المتصفح'
                    : 'تفعيل كافة أذونات التنبيه والطفو'}
              </span>
            </button>

            <button
              type="button"
              onClick={async () => {
                if (navigator.mediaDevices?.getUserMedia) {
                  try {
                    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
                    s.getTracks().forEach((t) => t.stop());
                  } catch {
                    // User declined or unavailable
                  }
                }
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700 hover:bg-sky-100 whitespace-nowrap"
            >
              <span>تفعيل إذن الميكروفون (لايف)</span>
            </button>

            <button
              type="button"
              onClick={() => onTriggerTestFloatingAlert('paid_plan_stop')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              <span>تجربة توقف عند خطة مدفوعة</span>
            </button>

            <button
              type="button"
              onClick={() => onTriggerTestFloatingAlert('completion')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>تجربة نافذة انتهاء المهمة</span>
            </button>
          </div>
        </div>

        <p className="rounded-xl border border-blue-200/80 bg-blue-50/60 px-3.5 py-2 text-[11px] text-slate-700 leading-relaxed">
          ملاحظة تقنية: في تطبيقات الويب وPWA على المتصفح، يطلب التطبيق جميع الأذونات المتاحة فعلياً (إشعارات سطح الهاتف في الخلفية عبر Service Worker، النافذة العائمة Picture-in-Picture، والميكروفون). أما إذن نظام أندرويد الكامل «الظهور فوق جميع التطبيقات الأخرى» (SYSTEM_ALERT_WINDOW) فلا يمنحه المتصفح إلا عند تغليف التطبيق كحزمة Android APK أصلية.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(Object.keys(SOUND_PRESET_LABELS) as AlertSoundPreset[]).map((presetKey) => {
            const preset = SOUND_PRESET_LABELS[presetKey];
            const isSelected = alertPrefs.soundPreset === presetKey;
            return (
              <div
                key={presetKey}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${
                  isSelected
                    ? 'border-blue-400 bg-blue-50/70 shadow-xs'
                    : 'border-slate-200 bg-white/80 hover:border-blue-200'
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-slate-900">{preset.name}</p>
                  <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                    {preset.description}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateAlertPrefs({ ...alertPrefs, soundPreset: presetKey });
                      playAgentDistinctiveSound(presetKey, 'normal');
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isSelected ? 'مُختارة · سماع' : 'اختيار وسماع'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/90 px-4 py-2.5 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={alertPrefs.soundEnabled}
              onChange={(e) =>
                onUpdateAlertPrefs({ ...alertPrefs, soundEnabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            {alertPrefs.soundEnabled ? (
              <Volume2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
            <span>تشغيل الصوت المميز تلقائياً عند تواصل الوكيل أو انتهاء المهام</span>
          </label>

          <span className="font-mono tabular-nums font-bold text-blue-700">
            القواعد المرجعية المفعّلة: {primaryActiveCount}
          </span>
        </div>
      </section>

      {/* Add / Edit Rule Form */}
      {formOpen && (
        <form onSubmit={handleSubmit} className="glass-panel-elevated rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              {editingRule ? 'تعديل قاعدة مرجعية' : 'كتابة قاعدة جديدة لا يتخطاها الوكيل'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              aria-label="إغلاق نموذج القاعدة"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                عنوان القاعدة (بالعربي)
              </label>
              <input
                type="text"
                required
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="مثال: ممنوع حذف أي ملفات قبل سؤالي"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">التصنيف</label>
              <select
                value={categoryInput}
                onChange={(e) => setCategoryInput(e.target.value as AgentRuleCategory)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                {(Object.keys(CATEGORY_LABELS) as AgentRuleCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                مستوى الإلزام والتوقف
              </label>
              <select
                value={severityInput}
                onChange={(e) => setSeverityInput(e.target.value as AgentRuleSeverity)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="strict_block">منع تام قبل موافقتي</option>
                <option value="ask_before_action">توقف وسؤالي فوراً</option>
                <option value="notify_only">تنبيه صوتي ونافذة عائمة</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              نص القاعدة التفصيلي باللغة العربية (مرجع الوكيل)
            </label>
            <textarea
              required
              rows={3}
              value={ruleTextInput}
              onChange={(e) => setRuleTextInput(e.target.value)}
              placeholder="اكتب التعليمات الدقيقة التي يجب أن يلتزم بها الوكيل ولا يتخطاها..."
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                كلمات المراقبة التلقائية (مفصولة بفاصلة)
              </label>
              <input
                type="text"
                value={keywordsInput}
                onChange={(e) => setKeywordsInput(e.target.value)}
                placeholder="مثال: اشتراك، خطة مدفوعة، دفع، ترقية، حذف"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <label className="inline-flex items-center gap-2.5 cursor-pointer pt-4">
              <input
                type="checkbox"
                checked={isPrimaryInput}
                onChange={(e) => setIsPrimaryInput(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-xs sm:text-sm font-semibold text-slate-800">
                جعلها مرجعاً رئيسياً لا يتخطاه الوكيل في كل المهام
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="min-h-[40px] rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-5 py-2 text-xs font-bold text-white hover:opacity-95"
            >
              حفظ القاعدة في المرجع
            </button>
          </div>
        </form>
      )}

      {/* Saved Rules List */}
      <div className="space-y-3">
        {rules.map((rule) => {
          const sev = SEVERITY_META[rule.severity];
          return (
            <article
              key={rule.id}
              className={`glass-panel rounded-2xl p-4 sm:p-5 space-y-3 transition-opacity ${
                rule.enabled ? 'opacity-100' : 'opacity-65'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${sev.badgeClass}`}
                  >
                    {rule.severity === 'strict_block' ? (
                      <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm sm:text-base font-bold text-slate-900">
                        {rule.title}
                      </h3>
                      <span className={`text-xs font-bold ${sev.colorClass}`}>
                        · {sev.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {CATEGORY_LABELS[rule.category]} · آخر حفظ:{' '}
                      <span dir="ltr" className="font-mono">
                        {rule.updatedAt}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRule({ ...rule, enabled: !rule.enabled })
                    }
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      rule.enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{rule.enabled ? 'مفعّلة' : 'معطّلة'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRule({
                        ...rule,
                        isPrimaryReference: !rule.isPrimaryReference,
                      })
                    }
                    className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      rule.isPrimaryReference
                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {rule.isPrimaryReference ? 'مرجع رئيسي' : 'مرجع ثانوي'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEdit(rule)}
                    aria-label={`تعديل قاعدة ${rule.title}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-blue-50 hover:text-blue-700"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteRule(rule.id)}
                    aria-label={`حذف قاعدة ${rule.title}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <p className="rounded-xl border border-slate-200/80 bg-slate-50/90 p-3 text-xs sm:text-sm text-slate-800 leading-relaxed">
                {rule.ruleText}
              </p>

              {rule.triggerKeywords.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">كلمات التوقف التلقائي: </span>
                  <span>{rule.triggerKeywords.join(' · ')}</span>
                </p>
              )}
            </article>
          );
        })}
      </div>

      {/* Compiled Primary Reference Box */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3 bg-gradient-to-l from-amber-50/50 via-white to-blue-50/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              المرجع الرئيسي المعتمد لدى الوكيل ({primaryActiveCount} قواعد نشطة)
            </h2>
            <p className="text-xs text-slate-600">
              يُفحص هذا المرجع تلقائياً قبل إطلاق أي مهمة جديدة أو أمر طرفية أو خطوة دفع في المتصفح.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyReference}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ClipboardCopy className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            <span>{copiedRef ? 'تم النسخ' : 'نسخ المرجع'}</span>
          </button>
        </div>

        <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700 leading-relaxed font-sans">
          {agentRulesService.buildPrimaryRulesReferenceSummary(rules)}
        </pre>
      </section>
    </div>
  );
}
