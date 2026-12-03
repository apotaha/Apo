import type {
  AgentRule,
  AgentTask,
  NavSectionId,
  ProjectItem,
  SpecializedAgent,
} from '../types/workspace';

export interface InAppSearchHit {
  id: string;
  kind: 'section' | 'task' | 'agent' | 'rule' | 'project';
  kindLabel: string;
  title: string;
  subtitle: string;
  targetSection: NavSectionId;
  targetTaskId?: string;
}

const SECTION_KEYWORDS: Array<{
  section: NavSectionId;
  label: string;
  keywords: string[];
}> = [
  {
    section: 'workspace',
    label: 'غرفة التحكم الرئيسية',
    keywords: ['غرفة التحكم', 'التحكم', 'الرئيسية', 'الشاشة الرئيسية', 'الداشبورد', 'لوحة التحكم'],
  },
  {
    section: 'chat',
    label: 'المحادثة الشاملة',
    keywords: ['المحادثة', 'الشات', 'المحادثة الشاملة', 'الدردشة', 'كلم الوكيل'],
  },
  {
    section: 'phone_guard',
    label: 'حارس الهاتف والتحكم الواقعي',
    keywords: [
      'حارس الهاتف',
      'التحكم بالهاتف',
      'التحكم في الهاتف',
      'تطبيقات الهاتف',
      'فحص التطبيقات',
      'كشف الفيروسات',
      'الفيسبوك',
      'الفيس',
      'الواتس',
      'المحادثات',
      'الصلاحيات',
    ],
  },
  {
    section: 'browser',
    label: 'المتصفح المباشر',
    keywords: ['المتصفح', 'المتصفح المباشر', 'البراوزر', 'صفحة الويب'],
  },
  {
    section: 'stages',
    label: 'مراحل النماذج والرسم البياني',
    keywords: ['المراحل', 'الرسم البياني', 'مراحل النماذج', 'وصل لفين'],
  },
  {
    section: 'rules',
    label: 'القواعد المرجعية',
    keywords: ['القواعد', 'القاعدة', 'القوانين', 'القواعد المرجعية', 'المحظورات'],
  },
  {
    section: 'network',
    label: 'أمان الشبكة والواي فاي',
    keywords: ['الشبكة', 'الواي فاي', 'الوايفاي', 'أمان الشبكة', 'الأجهزة المتصلة', 'الحماية'],
  },
  {
    section: 'agents',
    label: 'فريق الوكلاء',
    keywords: ['الوكلاء', 'العملاء', 'فريق الوكلاء', 'الايجنت'],
  },
  {
    section: 'executed_commands',
    label: 'صفحة الأوامر المنفّذة والمرتّبة',
    keywords: [
      'الأوامر المنفذة',
      'صفحة الأوامر',
      'الأوامر التي تم تنفيذها',
      'عرض الأوامر',
      'سجل الأوامر',
      'الأوامر المرتبة',
      'اوامر منفذة',
      'تاريخ الأوامر',
    ],
  },
  {
    section: 'dev_os',
    label: 'نظام المطور MADAR OS',
    keywords: ['نظام المطور', 'مدار', 'madar os', 'ديف او اس', 'بيئة التطوير'],
  },
  {
    section: 'telegram_studio',
    label: 'مصنع بوتات وتطبيقات تيليجرام',
    keywords: ['تيليجرام', 'تليجرام', 'بوتات تيليجرام', 'مصنع تيليجرام', 'بوت تيليجرام'],
  },
  {
    section: 'live_ops',
    label: 'العمليات الذكية وبوابات تيليجرام',
    keywords: ['العمليات', 'العمليات الذكية', 'المهام الحية', 'الشورتس', 'الطرفية', 'الترمينال', 'مهام الخلفية'],
  },
  {
    section: 'terminal',
    label: 'الطرفية الحية والأوامر التقنية',
    keywords: ['شاشة الترمينال', 'نافذة الطرفية'],
  },
  {
    section: 'files',
    label: 'الملفات',
    keywords: ['الملفات', 'شجرة الملفات', 'ملفات المشروع'],
  },
  {
    section: 'code',
    label: 'محرر الأكواد والتغييرات',
    keywords: ['الأكواد', 'الكود', 'البرمجة', 'التعديلات'],
  },
  {
    section: 'logs',
    label: 'سجل الأحداث',
    keywords: ['السجل', 'الأحداث', 'سجل الأحداث', 'اللوجز', 'سجل التنفيذ'],
  },
  {
    section: 'artifacts',
    label: 'المخرجات والتنزيلات',
    keywords: ['المخرجات', 'النتائج', 'الملفات الناتجة', 'الفيديوهات'],
  },
  {
    section: 'projects',
    label: 'المشاريع',
    keywords: ['المشاريع', 'المشروعات'],
  },
  {
    section: 'memory',
    label: 'الذاكرة المعرفية',
    keywords: ['الذاكرة', 'الملاحظات', 'الذاكرة المعرفية'],
  },
  {
    section: 'schedule',
    label: 'الجدولة والمواعيد',
    keywords: ['الجدولة', 'المواعيد', 'المهام المجدولة'],
  },
  {
    section: 'api_keys',
    label: 'مركز مفاتيح الذكاء والخزنة (API Keys)',
    keywords: ['مركز المفاتيح', 'مفاتيح الذكاء', 'الخزنة', 'api keys', 'المفاتيح السرية'],
  },
  {
    section: 'cloud_infra',
    label: 'السحابة و Cloudflare و OpenClaw',
    keywords: ['السحابة', 'كلاودفلير', 'cloudflare', 'البنية السحابية', 'سحابة كلاودفلير'],
  },
  {
    section: 'github_openclaw',
    label: 'إدارة حسابات GitHub وتشغيل OpenClaw',
    keywords: ['جيت هاب', 'github', 'openclaw', 'حسابات جيت هاب', 'اوبن كلو', 'المستودعات'],
  },
  {
    section: 'settings',
    label: 'الإعدادات والربط ومفاتيح ElevenLabs والواتساب',
    keywords: ['الإعدادات', 'الضبط', 'المفاتيح', 'الواتساب', 'elevenlabs', 'الربط'],
  },
];

export function detectVoiceNavigationIntent(transcript: string): {
  type: 'section' | 'new_task' | null;
  section?: NavSectionId;
  label?: string;
} {
  const clean = transcript.trim().toLowerCase();
  if (!clean) return { type: null };

  if (/(افتح|اعمل|انشئ|أضف|اضف|جهز)\s*(مهمة|تاسك)\s*(جديدة|جديد)?/.test(clean)) {
    return { type: 'new_task', label: 'نافذة إنشاء مهمة جديدة' };
  }

  const hasNavVerb =
    /(افتح|روح|وديني|انتقل|اعرض|وريني|شغل|خش|ادخل|عايز|عاوز|هات|ارجع)\s*/.test(clean);

  // Allow direct single-phrase section commands OR verb+section commands
  for (const item of SECTION_KEYWORDS) {
    const matchedKw = item.keywords.find((kw) => clean.includes(kw.toLowerCase()));
    if (matchedKw) {
      // Avoid hijacking a search query like "ابحث عن الوكلاء"
      const isExplicitSearch = /^(ابحث|دور|فتش|هاتلي بحث)/.test(clean);
      if (!isExplicitSearch && (hasNavVerb || clean.length <= matchedKw.length + 12)) {
        return {
          type: 'section',
          section: item.section,
          label: item.label,
        };
      }
    }
  }

  return { type: null };
}

export function extractInAppSearchQuery(transcript: string): string | null {
  const clean = transcript.trim();
  const match = clean.match(
    /^(?:من فضلك\s+)?(?:ابحث(?:\s+لي)?|دو[رّ]|فتش|هات|اعرض\s+نتائج)\s+(?:عن|على|في التطبيق عن|جوه التطبيق عن)?\s*(.+)$/i
  );
  if (match && match[1]) {
    return match[1]
      .replace(/(داخل التطبيق|جوه التطبيق|في التطبيق|في البرنامج)$/i, '')
      .trim();
  }
  return null;
}

export function searchAcrossWorkspace(params: {
  query: string;
  tasks: AgentTask[];
  agents: SpecializedAgent[];
  rules: AgentRule[];
  projects: ProjectItem[];
}): InAppSearchHit[] {
  const q = params.query.trim().toLowerCase();
  if (!q) return [];
  const hits: InAppSearchHit[] = [];

  for (const sec of SECTION_KEYWORDS) {
    if (
      sec.label.toLowerCase().includes(q) ||
      sec.keywords.some((k) => k.toLowerCase().includes(q) || q.includes(k.toLowerCase()))
    ) {
      hits.push({
        id: `sec-${sec.section}`,
        kind: 'section',
        kindLabel: 'صفحة بالتطبيق',
        title: sec.label,
        subtitle: `انتقال مباشر إلى قسم ${sec.label}`,
        targetSection: sec.section,
      });
    }
  }

  for (const task of params.tasks) {
    const hay = `${task.title} ${task.arabicPrompt} ${task.projectName} ${task.agentName}`.toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        id: `task-${task.id}`,
        kind: 'task',
        kindLabel: 'مهمة',
        title: task.title,
        subtitle: `${task.projectName} · ${task.agentName} (${task.progress}%)`,
        targetSection: 'workspace',
        targetTaskId: task.id,
      });
    }
  }

  for (const agent of params.agents) {
    const hay = `${agent.name} ${agent.specialty} ${agent.description} ${agent.currentTaskTitle}`.toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        id: `agent-${agent.id}`,
        kind: 'agent',
        kindLabel: 'وكيل ذكي',
        title: agent.name,
        subtitle: `${agent.specialty} · ${agent.currentTaskTitle}`,
        targetSection: 'agents',
      });
    }
  }

  for (const rule of params.rules) {
    const hay = `${rule.title} ${rule.ruleText} ${rule.triggerKeywords.join(' ')}`.toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        id: `rule-${rule.id}`,
        kind: 'rule',
        kindLabel: 'قاعدة مرجعية',
        title: rule.title,
        subtitle: rule.ruleText,
        targetSection: 'rules',
      });
    }
  }

  for (const proj of params.projects) {
    const hay = `${proj.name} ${proj.description} ${proj.stack}`.toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        id: `proj-${proj.id}`,
        kind: 'project',
        kindLabel: 'مشروع',
        title: proj.name,
        subtitle: `${proj.stack} · ${proj.description}`,
        targetSection: 'projects',
      });
    }
  }

  return hits.slice(0, 12);
}
