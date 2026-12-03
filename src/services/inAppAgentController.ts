import type { NavSectionId } from '../types/workspace';
import { SECTION_ARABIC_NAMES } from './egyptianAgentGuide';
import { detectVoiceNavigationIntent } from './voiceCommandRouter';

export type WindowNoticeState = 'red_pending' | 'green_working' | 'completed_bottom';

export interface DetectedAppWindow {
  id: string;
  title: string;
  sectionId: NavSectionId;
  top: number;
  bottomTop: number;
  left: number;
  width: number;
  height: number;
}

export interface AgentChoiceOption {
  id: string;
  label: string;
  kind: 'yes' | 'no' | 'choice';
  actionType:
    | 'execute_window_assist'
    | 'create_task'
    | 'add_rule'
    | 'add_schedule'
    | 'add_memory'
    | 'add_project'
    | 'navigate'
    | 'toggle_demo'
    | 'toggle_pause'
    | 'verify_telegram'
    | 'inspect_github'
    | 'open_new_task_modal'
    | 'ask_ai_chat'
    | 'cancel';
  payload?: Record<string, string | boolean>;
}

export interface AgentChoiceDialog {
  id: string;
  windowId: string;
  windowTitle: string;
  sectionId: NavSectionId;
  agentTitle: string;
  question: string;
  detailText: string;
  awaitingYesNo: boolean;
  options: AgentChoiceOption[];
  pendingUtterance?: string;
  createdAt: string;
}

export type SpokenReplyIntent =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'option_index'; index: number }
  | { kind: 'none' };

export type ParsedInternalCommand =
  | { kind: 'navigate'; section: NavSectionId; label: string }
  | { kind: 'open_new_task_modal' }
  | { kind: 'create_task'; title: string; prompt: string }
  | { kind: 'add_rule'; title: string; ruleText: string }
  | { kind: 'add_schedule'; title: string; prompt: string }
  | { kind: 'add_memory'; title: string; content: string }
  | { kind: 'add_project'; name: string; description: string }
  | { kind: 'toggle_demo'; enable: boolean }
  | { kind: 'toggle_pause' }
  | { kind: 'verify_telegram' }
  | { kind: 'inspect_github' }
  | { kind: 'connect_engine' }
  | { kind: 'disconnect_engine' }
  | { kind: 'clear_logs' }
  | { kind: 'send_terminal'; command: string }
  | { kind: 'open_url'; url: string }
  | { kind: 'send_whatsapp'; message: string }
  | { kind: 'dispatch_cloud_agent'; prompt: string }
  | { kind: 'ui_action'; targetQuery: string }
  | { kind: 'review_commands' }
  | { kind: 'ai_assist'; prompt: string };

export function parseYesNoOrChoiceUtterance(
  transcript: string,
  options: AgentChoiceOption[]
): SpokenReplyIntent {
  const clean = transcript.trim().toLowerCase();
  if (!clean) return { kind: 'none' };

  if (
    /^(نعم|ايوه|أيوة|ايوة|ايوا|أيو|موافق|تمام|ماشي|حاضر|نفذ|كمل|أكيد|اكيد|yes|ok|okay)\b/.test(
      clean
    ) ||
    /\b(نعم نفذ|موافق نفذ|كمل المهمة|اعملها)\b/.test(clean)
  ) {
    return { kind: 'yes' };
  }

  if (
    /^(لا|لأ|لاء|لاا|الغي|إلغاء|الغاء|ارفض|مرفوض|توقف|وقف|بلاش|مش عايز|no|cancel|stop)\b/.test(
      clean
    )
  ) {
    return { kind: 'no' };
  }

  if (/(الاختيار الأول|الخيار الأول|الأول|رقم 1|رقم واحد|واحد)/.test(clean)) {
    return { kind: 'option_index', index: 0 };
  }
  if (/(الاختيار الثاني|الخيار الثاني|الثاني|التاني|رقم 2|رقم اتنين|اتنين)/.test(clean)) {
    return { kind: 'option_index', index: 1 };
  }
  if (/(الاختيار الثالث|الخيار الثالث|الثالث|التالت|رقم 3|رقم تلاتة|تلاتة)/.test(clean)) {
    return { kind: 'option_index', index: 2 };
  }

  for (let i = 0; i < options.length; i += 1) {
    const lbl = options[i].label.toLowerCase();
    if (lbl && (clean.includes(lbl) || lbl.includes(clean))) {
      return { kind: 'option_index', index: i };
    }
  }

  return { kind: 'none' };
}

export function parseInternalVoiceCommand(
  transcript: string,
  activeSection: NavSectionId
): ParsedInternalCommand {
  const clean = transcript.trim();
  const lower = clean.toLowerCase();

  // 1. Explicit internal simulation / pause / engine / log controls
  if (/(شغل|ابدأ|فعل)\s*(ال)?محاكاة/i.test(lower)) {
    return { kind: 'toggle_demo', enable: true };
  }
  if (/(وقف|ايقاف|إيقاف|اقفل)\s*(ال)?محاكاة/i.test(lower)) {
    return { kind: 'toggle_demo', enable: false };
  }
  if (/(وقف|ايقاف|إيقاف|استئناف|كمل)\s*(ال)?مهمة\s*(ال)?حالية/i.test(lower)) {
    return { kind: 'toggle_pause' };
  }
  if (/(وصل|اتصال|شغل)\s*(ب|ال)?محرك/i.test(lower)) {
    return { kind: 'connect_engine' };
  }
  if (/(افصل|قطع|ايقاف)\s*(ال)?محرك/i.test(lower)) {
    return { kind: 'disconnect_engine' };
  }
  if (/(امسح|نظف|حذف)\s*(السجل|الترمينال|اللوج)/i.test(lower)) {
    return { kind: 'clear_logs' };
  }

  // 2. Open site/URL directly in Live Browser
  const urlMatch = clean.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    return { kind: 'open_url', url: urlMatch[0] };
  }

  // 3. Verify Telegram gateways, inspect GitHub/OpenClaw, or send WhatsApp report
  if (/(افحص|فحص|اختبر|تأكد من|شغل)\s*(بوابات|بوتات|تيليجرام)/i.test(lower)) {
    return { kind: 'verify_telegram' };
  }
  if (/(افحص|تحديث|اعرض|مراقبة)\s*(حسابات\s*)?(جيت\s*هاب|github|openclaw|اوبن\s*كلو)/i.test(lower)) {
    return { kind: 'inspect_github' };
  }
  const waMatch = clean.match(/(?:أرسل|ارسل|ابعت)\s+(?:تقرير|ملخص|رسالة)?\s*(?:على\s*)?(?:واتساب|whatsapp)\s*(.*)$/i);
  if (waMatch) {
    return { kind: 'send_whatsapp', message: (waMatch[1] || clean).trim() };
  }

  // 4. Terminal command execution
  const termMatch = clean.match(/(?:نفذ في الترمينال|شغل أمر|اكتب في الترمينال|terminal)\s*:?\s*(.+)$/i);
  if (termMatch && termMatch[1]) {
    return { kind: 'send_terminal', command: termMatch[1].trim() };
  }

  // 5. Direct UI control automation ("اضغط على زر ...", "فعل خيار ...", "تحديث القائمة")
  const uiMatch = clean.match(/^(?:اضغط|انقر|شغل زر|فعل زر|تصدير|تحديث|حفظ نسخة)\s*(?:على)?\s*(?:زر)?\s*(.+)$/i);
  if (uiMatch) {
    const query = (uiMatch[1] || clean).trim();
    if (query.length >= 2) {
      return { kind: 'ui_action', targetQuery: query };
    }
  }

  // 3. Create internal rule
  const ruleMatch = clean.match(/(?:أضف|اضف|انشئ|أنشئ|اكتب|سجل)\s+قاعدة(?:\s+جديدة)?(?:\s*:|\s+باسم|\s+تمنع|\s+تنص على)?\s*(.+)$/i);
  if (ruleMatch && ruleMatch[1]) {
    const body = ruleMatch[1].trim();
    return {
      kind: 'add_rule',
      title: body.slice(0, 48),
      ruleText: body,
    };
  }

  // 4. Create internal scheduled task
  const schedMatch = clean.match(/(?:جدول|جدولة|اعمل موعد|أضف موعد)\s*(?:مهمة)?\s*(.+)$/i);
  if (schedMatch && schedMatch[1]) {
    const body = schedMatch[1].trim();
    return {
      kind: 'add_schedule',
      title: body.slice(0, 48),
      prompt: body,
    };
  }

  // 5. Add internal memory entry
  const memMatch = clean.match(/(?:احفظ في الذاكرة|أضف للذاكرة|اضف ملاحظة|احفظ ملاحظة)\s*(.+)$/i);
  if (memMatch && memMatch[1]) {
    const body = memMatch[1].trim();
    return {
      kind: 'add_memory',
      title: body.slice(0, 44),
      content: body,
    };
  }

  // 6. Add internal project
  const projMatch = clean.match(/(?:أنشئ|انشئ|أضف|اضف)\s+مشروع(?:\s+جديد)?(?:\s+باسم|\s*:)?\s*(.+)$/i);
  if (projMatch && projMatch[1]) {
    const body = projMatch[1].trim();
    return {
      kind: 'add_project',
      name: body.slice(0, 40),
      description: `مشروع مضاف صوتياً من قسم ${SECTION_ARABIC_NAMES[activeSection]}: ${body}`,
    };
  }

  // 7. Create internal task directly
  const taskMatch = clean.match(/(?:أنشئ|انشئ|أضف|اضف|اعمل|نفذ)\s+مهمة(?:\s+جديدة)?(?:\s*:|\s+لـ|\s+عن)?\s*(.*)$/i);
  if (taskMatch) {
    const body = (taskMatch[1] || '').trim();
    if (!body || body.length < 4) {
      return { kind: 'open_new_task_modal' };
    }
    return {
      kind: 'create_task',
      title: body.slice(0, 52),
      prompt: body,
    };
  }

  // 8. Command self-review & ordered history queries
  if (
    /(راجع|مراجعة|مراجعه|اعرض|قولي|ايه اللي)\s*(كل\s*)?(الأوامر|الاوامر|المهام\s*المنفذة|قريبة\s*من|اقتربت)/i.test(
      lower
    ) &&
    !/(صفحة الأوامر|افتح صفحة الأوامر)/i.test(lower)
  ) {
    return { kind: 'review_commands' };
  }

  // 9. Additional internal section shortcuts
  if (/(افتح|روح|اعرض|انتقل|عرض)\s*(ل|الى)?(صفحة\s*)?(الأوامر\s*المنفذة|الأوامر\s*التي\s*تم\s*تنفيذها|سجل\s*الأوامر|الأوامر\s*المرتبة)/i.test(lower)) {
    return { kind: 'navigate', section: 'executed_commands', label: SECTION_ARABIC_NAMES.executed_commands };
  }
  if (/(افتح|روح|اعرض|انتقل)\s*(ل)?(مصنع\s*)?تيليجرام/i.test(lower)) {
    return { kind: 'navigate', section: 'telegram_studio', label: SECTION_ARABIC_NAMES.telegram_studio };
  }
  if (/(افتح|روح|اعرض|انتقل)\s*(ل)?(مفاتيح|مركز المفاتيح|الخزنة|api)/i.test(lower)) {
    return { kind: 'navigate', section: 'api_keys', label: SECTION_ARABIC_NAMES.api_keys };
  }
  if (/(افتح|روح|اعرض|انتقل)\s*(ل)?(كلاودفلير|cloudflare|السحابة)/i.test(lower)) {
    return { kind: 'navigate', section: 'cloud_infra', label: SECTION_ARABIC_NAMES.cloud_infra };
  }
  if (/(افتح|روح|اعرض|انتقل)\s*(ل)?(نظام المطور|مدار|madar os)/i.test(lower)) {
    return { kind: 'navigate', section: 'dev_os', label: SECTION_ARABIC_NAMES.dev_os };
  }

  const nav = detectVoiceNavigationIntent(clean);
  if (nav.type === 'new_task') {
    return { kind: 'open_new_task_modal' };
  }
  if (nav.type === 'section' && nav.section) {
    return {
      kind: 'navigate',
      section: nav.section,
      label: nav.label || SECTION_ARABIC_NAMES[nav.section],
    };
  }

  return { kind: 'ai_assist', prompt: clean };
}

export function triggerAutonomousDomControl(
  queryText: string,
  allowDestructive = false
): { clickedLabel: string } | null {
  if (typeof document === 'undefined') return null;
  const mainEl = document.querySelector<HTMLElement>('main[data-app-main="true"]');
  if (!mainEl) return null;

  const normalized = queryText
    .replace(/(اضغط|انقر|على|زر|الزر|من فضلك|تلقائياً)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!normalized || normalized.length < 2) return null;
  const tokens = normalized.split(' ').filter((t) => t.length >= 2);

  const controls = Array.from(
    mainEl.querySelectorAll<HTMLElement>('button:not([disabled]), [role="tab"]:not([disabled]), a[href]')
  );

  let bestBtn: HTMLElement | null = null;
  let bestScore = 0;

  for (const el of controls) {
    if (
      el.closest('[data-agent-ribbon="true"]') ||
      el.closest('[data-window-notice-layer="true"]') ||
      el.closest('[data-agent-choice-modal="true"]')
    ) {
      continue;
    }

    const label = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`
      .replace(/\s+/g, ' ')
      .trim();
    const lowerLabel = label.toLowerCase();
    if (!lowerLabel) continue;

    if (!allowDestructive && /(حذف|delete|إزالة|remove|destroy)/i.test(lowerLabel)) {
      continue;
    }

    let score = 0;
    if (lowerLabel === normalized) score += 100;
    else if (lowerLabel.includes(normalized)) score += 60;
    else if (normalized.includes(lowerLabel) && lowerLabel.length >= 3) score += 45;

    for (const tok of tokens) {
      if (lowerLabel.includes(tok)) score += 15;
    }

    if (score > bestScore) {
      bestScore = score;
      bestBtn = el;
    }
  }

  if (!bestBtn || bestScore < 15) return null;

  const clickedLabel =
    (bestBtn.textContent || bestBtn.getAttribute('aria-label') || queryText)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);

  bestBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  bestBtn.click();
  return { clickedLabel };
}

export function buildContextualWindowDialog(params: {
  windowId: string;
  windowTitle: string;
  sectionId: NavSectionId;
  activeTaskTitle?: string;
}): AgentChoiceDialog {
  const { windowId, windowTitle, sectionId, activeTaskTitle } = params;
  const sectionArabic = SECTION_ARABIC_NAMES[sectionId] || 'الصفحة الحالية';
  const nowStr = new Date().toTimeString().slice(0, 8);

  const commonYesNo: AgentChoiceOption[] = [
    {
      id: 'yes-assist',
      label: 'نعم، نفّذ الآن',
      kind: 'yes',
      actionType: 'execute_window_assist',
      payload: { windowTitle, sectionId },
    },
    {
      id: 'no-cancel',
      label: 'لا، إلغاء',
      kind: 'no',
      actionType: 'cancel',
    },
  ];

  let question = `تم تحديد نافذة "${windowTitle}" داخل ${sectionArabic}. هل تريد أن أتولى تنفيذ ومساعدتك في هذه النافذة الآن؟`;
  let detailText = 'يمكنك الرد بالضغط على "نعم" أو "لا" أو قول ذلك بالصوت مباشرة.';
  let extraChoices: AgentChoiceOption[] = [];

  switch (sectionId) {
    case 'live_ops':
    case 'terminal':
      question = `اخترت نافذة "${windowTitle}" في العمليات الذكية. هل تريد تنفيذ فحص وتحديث فوري لهذه النافذة؟`;
      detailText = 'يمكنني فحص بوابات تيليجرام أو إنشاء مهمة تنفيذ جديدة بالخلفية وإتمامها.';
      extraChoices = [
        {
          id: 'ch-tg-verify',
          label: 'فحص جميع بوابات تيليجرام الآن',
          kind: 'choice',
          actionType: 'verify_telegram',
        },
        {
          id: 'ch-new-task',
          label: 'إنشاء مهمة خلفية جديدة لهذه النافذة',
          kind: 'choice',
          actionType: 'create_task',
          payload: {
            title: `تنفيذ ومراجعة: ${windowTitle}`,
            prompt: `نفّذ وراجع نافذة "${windowTitle}" في العمليات الذكية وتأكد من جاهزيتها.`,
          },
        },
      ];
      break;

    case 'telegram_studio':
      question = `تم تحديد "${windowTitle}" داخل مصنع تيليجرام. هل أبدأ التحقق من البوتات وتشغيل هذه الخطوة لك؟`;
      detailText = 'أستطيع فحص البوابات أو فتح نافذة إعداد مهمة بوت جديدة داخل التطبيق.';
      extraChoices = [
        {
          id: 'ch-tg-check',
          label: 'فحص وتنشيط بوابات تيليجرام',
          kind: 'choice',
          actionType: 'verify_telegram',
        },
        {
          id: 'ch-tg-ops',
          label: 'فتح مراقبة العمليات الحية لتيليجرام',
          kind: 'choice',
          actionType: 'navigate',
          payload: { section: 'live_ops' },
        },
      ];
      break;

    case 'github_openclaw':
      question = `حددت "${windowTitle}" في إدارة GitHub و OpenClaw. هل تريد أن أفحص الحسابات والبيئات المتصلة وأؤكد جاهزيتها؟`;
      extraChoices = [
        {
          id: 'ch-gh-inspect',
          label: 'تحديث وفحص حسابات GitHub و OpenClaw',
          kind: 'choice',
          actionType: 'inspect_github',
        },
        {
          id: 'ch-gh-keys',
          label: 'فتح مركز المفاتيح للربط',
          kind: 'choice',
          actionType: 'navigate',
          payload: { section: 'api_keys' },
        },
      ];
      break;

    case 'rules':
      question = `أنت الآن على "${windowTitle}" في القواعد المرجعية. هل تريد أن أضيف قاعدة حماية جديدة أو أفعّل المتابعة هنا؟`;
      extraChoices = [
        {
          id: 'ch-add-rule',
          label: 'إضافة قاعدة استشارة قبل أي تعديل مهم',
          kind: 'choice',
          actionType: 'add_rule',
          payload: {
            title: `قاعدة حماية (${windowTitle.slice(0, 22)})`,
            ruleText: `توقف واسألني بنعم أو لا قبل تنفيذ أي خطوة حساسة داخل ${windowTitle}`,
          },
        },
      ];
      break;

    case 'schedule':
      question = `اخترت "${windowTitle}" في الجدول التلقائي. هل تريد جدولة مهمة دورية تلقائية مرتبطة بهذه النافذة؟`;
      extraChoices = [
        {
          id: 'ch-add-sched',
          label: 'إضافة مهمة مجدولة يومياً الآن',
          kind: 'choice',
          actionType: 'add_schedule',
          payload: {
            title: `متابعة تلقائية: ${windowTitle.slice(0, 28)}`,
            prompt: `مراجعة وتشغيل مهام ${windowTitle} تلقائياً`,
          },
        },
      ];
      break;

    case 'memory':
      question = `حددت "${windowTitle}" في الذاكرة المعرفية. هل تريد حفظ ملخص أو قرار جديد داخل الذاكرة؟`;
      extraChoices = [
        {
          id: 'ch-add-mem',
          label: 'حفظ قرار مرجعي لهذه النافذة',
          kind: 'choice',
          actionType: 'add_memory',
          payload: {
            title: `مرجع: ${windowTitle.slice(0, 28)}`,
            content: `تم اعتماد ومراجعة إعدادات نافذة "${windowTitle}" بواسطة المساعد الداخلي.`,
          },
        },
      ];
      break;

    case 'projects':
      question = `أنت في نافذة "${windowTitle}" بقسم المشاريع. هل تريد متابعة المشروع أو إنشاء مهمة تطوير له؟`;
      extraChoices = [
        {
          id: 'ch-proj-task',
          label: 'إنشاء مهمة تطوير لهذا المشروع',
          kind: 'choice',
          actionType: 'create_task',
          payload: {
            title: `تطوير ${windowTitle.slice(0, 32)}`,
            prompt: `تحليل وتطوير نافذة "${windowTitle}" وإعداد تقرير الجاهزية.`,
          },
        },
      ];
      break;

    case 'browser':
    case 'workspace':
      question = `اخترت نافذة "${windowTitle}"${activeTaskTitle ? ` (${activeTaskTitle})` : ''}. هل تريد مني تنفيذ خطوة المعاينة وإكمال حالة هذه النافذة؟`;
      extraChoices = [
        {
          id: 'ch-ws-demo',
          label: 'تشغيل المعاينة التفاعلية بالمتصفح',
          kind: 'choice',
          actionType: 'toggle_demo',
          payload: { enable: true },
        },
        {
          id: 'ch-ws-modal',
          label: 'فتح نافذة إنشاء مهمة جديدة',
          kind: 'choice',
          actionType: 'open_new_task_modal',
        },
      ];
      break;

    default:
      extraChoices = [
        {
          id: 'ch-default-task',
          label: 'تسجيل مهمة متابعة داخلية لهذه النافذة',
          kind: 'choice',
          actionType: 'create_task',
          payload: {
            title: `مساعدة في: ${windowTitle.slice(0, 30)}`,
            prompt: `تنفيذ ومساعدة المستخدم داخل نافذة "${windowTitle}" في قسم ${sectionArabic}.`,
          },
        },
      ];
      break;
  }

  return {
    id: `dlg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    windowId,
    windowTitle,
    sectionId,
    agentTitle: `الوكيل المخصص · ${sectionArabic}`,
    question,
    detailText,
    awaitingYesNo: true,
    options: [...commonYesNo, ...extraChoices],
    createdAt: nowStr,
  };
}
