import type { AgentRule, AlertSoundPreset } from '../types/workspace';

const RULES_STORAGE_KEY = 'madar_agent_rules_v1';
const ALERT_PREFS_STORAGE_KEY = 'madar_agent_alert_prefs_v1';

export interface AgentAlertPreferences {
  soundEnabled: boolean;
  soundPreset: AlertSoundPreset;
  floatingOnPhoneEnabled: boolean;
}

export const DEFAULT_ALERT_PREFERENCES: AgentAlertPreferences = {
  soundEnabled: true,
  soundPreset: 'crystal_chime',
  floatingOnPhoneEnabled: true,
};

export const DEFAULT_AGENT_RULES: AgentRule[] = [
  {
    id: 'rule-no-paid-plan',
    title: 'عدم الاشتراك في أي خطة مدفوعة قبل الرجوع إليّ',
    ruleText:
      'يُمنع منعاً باتاً الاشتراك في أي خطة مدفوعة، أو ترقية حساب، أو إدخال بيانات بطاقة دفع، أو تأكيد أي عملية مالية قبل التوقف التام وإرسال نافذة عائمة لسؤالي والحصول على موافقتي.',
    category: 'billing',
    severity: 'strict_block',
    enabled: true,
    isPrimaryReference: true,
    triggerKeywords: [
      'اشتراك',
      'خطة مدفوعة',
      'مدفوع',
      'مدفوعة',
      'ترقية',
      'دفع',
      'فاتورة',
      'بطاقة',
      'فيزا',
      'سداد',
      'subscribe',
      'upgrade',
      'billing',
      'payment',
      'checkout',
      'pro plan',
      'pricing',
    ],
    createdAt: '2026-11-29 04:00',
    updatedAt: '2026-11-29 04:00',
  },
  {
    id: 'rule-ask-important-step',
    title: 'التوقف وسؤالي عند الوصول إلى أي جزئية مهمة أو مصيرية',
    ruleText:
      'عند الوصول إلى أي قرار مهم أو خطوة حساسة (مثل تعديل قواعد البيانات، حذف ملفات، تغيير الصلاحيات، أو اعتماد تصميم رئيسي)، يجب على الوكيل التوقف وسؤالي فوراً عبر النافذة العائمة قبل المتابعة.',
    category: 'decision',
    severity: 'ask_before_action',
    enabled: true,
    isPrimaryReference: true,
    triggerKeywords: [
      'حذف',
      'مسح',
      'قاعدة بيانات',
      'صلاحيات',
      'مهمة مصيرية',
      'قرار',
      'تأكيد',
      'تغيير جذري',
      'delete',
      'drop',
      'rm -rf',
      'migrate',
      'permission',
      'confirm',
    ],
    createdAt: '2026-11-29 04:00',
    updatedAt: '2026-11-29 04:00',
  },
  {
    id: 'rule-confirm-publish',
    title: 'الاستئذان قبل النشر العام أو إرسال بيانات خارجية',
    ruleText:
      'لا تقم بنشر المشروع على النطاق العام أو إرسال بيانات أو مفاتيح إلى أي خادم خارجي قبل عرض ملخص التغييرات عليّ وأخذ موافقتي المباشرة.',
    category: 'publishing',
    severity: 'ask_before_action',
    enabled: true,
    isPrimaryReference: true,
    triggerKeywords: [
      'نشر',
      'إطلاق',
      'رفع نهائي',
      'تصدير خارجي',
      'deploy',
      'publish',
      'production',
      'wrangler deploy',
    ],
    createdAt: '2026-11-29 04:00',
    updatedAt: '2026-11-29 04:00',
  },
  {
    id: 'rule-strict-viewport-containment',
    title: 'عدم خروج أي عنصر أو زر عن إطار الصفحة يميناً أو يساراً في الهاتف',
    ruleText:
      'قاعدة صارمة لا يتم تخطيها: يجب أن تبقى جميع الأزرار وحقول الإدخال والبطاقات والنوافذ داخل حدود عرض الشاشة بالكامل (100% من الإطار) في وضع الهاتف وسطح المكتب دون أي خروج أو قص من اليمين أو اليسار.',
    category: 'decision',
    severity: 'strict_block',
    enabled: true,
    isPrimaryReference: true,
    triggerKeywords: [
      'خارج الإطار',
      'تجاوز العرض',
      'إطار الصفحة',
      'تصميم هاتف',
      'overflow-x',
      'horizontal scroll',
    ],
    createdAt: '2026-11-29 05:35',
    updatedAt: '2026-11-29 05:35',
  },
  {
    id: 'rule-no-auto-whatsapp-reply',
    title: 'ممنوع الرد تلقائياً على رسائل واتساب الغير — مراسلة العميد فقط بأي معلومات',
    ruleText:
      'يعمل الوكيل كسكرتير شخصي خاص للعميد: لا يقوم أبداً بالرد على رسائل واتساب الواردة من أي شخص من تلقاء نفسه، بل يراسل العميد فقط على واتسابه بأي معلومات أو رسائل أو مكالمات واردة. وعند انقطاع الشبكة أو إغلاق الهاتف يرد على المتصلين بصوت ElevenLabs ويسجل رسالتهم لإبلاغ العميد.',
    category: 'decision',
    severity: 'strict_block',
    enabled: true,
    isPrimaryReference: true,
    triggerKeywords: [
      'واتساب',
      'whatsapp',
      'رد تلقائي',
      'سكرتير',
      'مكالمة',
      'مغلق',
      'لا توجد شبكة',
    ],
    createdAt: '2026-11-29 12:50',
    updatedAt: '2026-11-29 12:50',
  },
];

export const agentRulesService = {
  loadRules(): AgentRule[] {
    if (typeof window === 'undefined') return DEFAULT_AGENT_RULES;
    try {
      const raw = window.localStorage.getItem(RULES_STORAGE_KEY);
      if (!raw) return DEFAULT_AGENT_RULES;
      const parsed = JSON.parse(raw) as AgentRule[];
      if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_AGENT_RULES;
      let merged = parsed;
      for (const mandatoryId of [
        'rule-strict-viewport-containment',
        'rule-no-auto-whatsapp-reply',
      ]) {
        if (!merged.some((r) => r.id === mandatoryId)) {
          const def = DEFAULT_AGENT_RULES.find((r) => r.id === mandatoryId);
          if (def) merged = [...merged, def];
        }
      }
      return merged;
    } catch {
      return DEFAULT_AGENT_RULES;
    }
  },

  saveRules(rules: AgentRule[]): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
    } catch {
      // Ignore storage quota restrictions
    }
  },

  loadAlertPreferences(): AgentAlertPreferences {
    if (typeof window === 'undefined') return DEFAULT_ALERT_PREFERENCES;
    try {
      const raw = window.localStorage.getItem(ALERT_PREFS_STORAGE_KEY);
      if (!raw) return DEFAULT_ALERT_PREFERENCES;
      return { ...DEFAULT_ALERT_PREFERENCES, ...(JSON.parse(raw) as Partial<AgentAlertPreferences>) };
    } catch {
      return DEFAULT_ALERT_PREFERENCES;
    }
  },

  saveAlertPreferences(prefs: AgentAlertPreferences): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(ALERT_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota restrictions
    }
  },

  matchRuleAgainstText(text: string, rules: AgentRule[]): AgentRule | null {
    const lower = text.toLowerCase();
    const activeRules = rules.filter((r) => r.enabled && r.isPrimaryReference);

    // Check strict blocks first, then ask-before-action
    const sorted = [...activeRules].sort((a, b) => {
      const rank = { strict_block: 0, ask_before_action: 1, notify_only: 2 };
      return rank[a.severity] - rank[b.severity];
    });

    for (const rule of sorted) {
      for (const kw of rule.triggerKeywords) {
        const cleanKw = kw.trim().toLowerCase();
        if (cleanKw && lower.includes(cleanKw)) {
          return rule;
        }
      }
      // Also match key words from the Arabic rule title (>3 chars)
      const titleTokens = rule.title
        .split(/\s+/)
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length >= 4 && !['قبل', 'على', 'عند', 'أو', 'إلى', 'الرجوع'].includes(w));
      if (titleTokens.some((tok) => lower.includes(tok))) {
        return rule;
      }
    }

    return null;
  },

  buildPrimaryRulesReferenceSummary(rules: AgentRule[]): string {
    const activePrimary = rules.filter((r) => r.enabled && r.isPrimaryReference);
    if (activePrimary.length === 0) {
      return 'لا توجد قواعد مرجعية مفعّلة حالياً.';
    }
    return activePrimary
      .map((r, i) => `${i + 1}. ${r.title}: ${r.ruleText}`)
      .join('\n');
  },
};
