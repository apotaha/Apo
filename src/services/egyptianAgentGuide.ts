import type {
  AgentTask,
  EngineConnectionStatus,
  NavSectionId,
  SpecializedAgent,
} from '../types/workspace';

export interface PipelineStageDefinition {
  stepNumber: number;
  title: string;
  shortTitle: string;
}

export const PIPELINE_STAGE_DEFINITIONS: PipelineStageDefinition[] = [
  { stepNumber: 1, title: 'استلام الأمر وتحليل المتطلبات', shortTitle: 'استلام الأمر' },
  { stepNumber: 2, title: 'التخطيط وتجهيز بيئة العمل', shortTitle: 'التخطيط والبيئة' },
  { stepNumber: 3, title: 'التنفيذ البرمجي وبناء التعديلات', shortTitle: 'التنفيذ البرمجي' },
  { stepNumber: 4, title: 'التشغيل في المتصفح والاختبار', shortTitle: 'المتصفح والاختبار' },
  { stepNumber: 5, title: 'المراجعة والتدقيق النهائي', shortTitle: 'التدقيق والمراجعة' },
  { stepNumber: 6, title: 'اعتماد النتائج وحفظ المخرجات', shortTitle: 'حفظ المخرجات' },
];

export const SECTION_ARABIC_NAMES: Record<NavSectionId, string> = {
  workspace: 'غرفة التحكم الرئيسية',
  dev_os: 'نظام المطور الشخصي MADAR OS',
  telegram_studio: 'مصنع بوتات وتطبيقات تيليجرام',
  chat: 'المحادثة الشاملة واللايف الصوتي',
  phone_guard: 'حارس الهاتف والتحكم الواقعي',
  browser: 'المتصفح المباشر',
  stages: 'مراحل نماذج الذكاء الاصطناعي',
  rules: 'قواعد الوكيل المرجعية',
  network: 'أمان الشبكة والاتصال',
  agents: 'إدارة الوكلاء المتخصصين',
  live_ops: 'العمليات الذكية والمهام الحية بالخلفية',
  terminal: 'العمليات الذكية والمهام الحية بالخلفية',
  files: 'ملفات المشروع',
  code: 'محرر الأكواد وسجل التغييرات',
  logs: 'سجل التنفيذ والمهام',
  projects: 'إدارة المشاريع',
  memory: 'الذاكرة الدائمة',
  schedule: 'المهام المجدولة',
  artifacts: 'الملفات والنتائج',
  api_keys: 'مركز إدارة مفاتيح الخدمات',
  github_openclaw: 'مركز حسابات GitHub وتشغيل OpenClaw',
  cloud_infra: 'سحابة Cloudflare والخادم',
  executed_commands: 'صفحة الأوامر المنفّذة والمرتّبة',
  settings: 'الربط والإعدادات السحابية',
};

export interface TrackedUserAction {
  id: string;
  timestamp: string;
  buttonLabel: string;
  sectionId: NavSectionId;
  sectionTitle: string;
  stageReached: number;
  stageTitle: string;
  taskTitle: string;
  summary: string;
}

export interface EgyptianAgentReply {
  buttonTitle: string;
  functionExplanation: string;
  currentStage: number;
  currentStageTitle: string;
  stopExplanation: string;
  nextStepAdvice: string;
  taskTitle: string;
  agentArabicName: string;
  isStoppedOrWaiting: boolean;
}

interface GuideContextInput {
  buttonLabel: string;
  hintId?: string;
  activeSection: NavSectionId;
  activeTask?: AgentTask;
  engineStatus: EngineConnectionStatus;
  demoPlaying: boolean;
  demoFrameIndex: number;
  agents: SpecializedAgent[];
}

export function resolveCurrentPipelineStage(
  activeTask: AgentTask | undefined,
  engineStatus: EngineConnectionStatus,
  demoFrameIndex: number,
  activeSection: NavSectionId
): number {
  if (engineStatus === 'demo_simulation') {
    if (demoFrameIndex <= 0) return 2;
    if (demoFrameIndex === 1 || demoFrameIndex === 2) return 4;
    if (demoFrameIndex === 3 || demoFrameIndex === 4) return 5;
    return 6;
  }

  if (activeSection === 'artifacts') return 6;
  if (activeSection === 'code' || activeSection === 'terminal' || activeSection === 'live_ops' || activeSection === 'files') {
    return Math.max(3, activeTask && activeTask.progress >= 60 ? 4 : 3);
  }
  if (activeSection === 'browser') {
    return 4;
  }
  if (activeSection === 'settings') {
    return 2;
  }

  if (!activeTask) return 1;
  if (activeTask.status === 'completed') return 6;
  if (activeTask.status === 'scheduled') return 1;
  if (activeTask.progress >= 85) return 5;
  if (activeTask.progress >= 60) return 4;
  if (activeTask.progress >= 35) return 3;
  if (activeTask.progress >= 15) return 2;
  return 1;
}

function explainButtonFunction(
  cleanLabel: string,
  hintId: string | undefined,
  activeSection: NavSectionId
): { functionText: string; nextAdvice: string; stageBoost?: number } {
  const label = cleanLabel.trim();
  const normalized = `${hintId ?? ''} ${label}`.toLowerCase();

  if (normalized.includes('مهمة جديدة') || normalized.includes('نافذة مهمة')) {
    return {
      functionText:
        'الزرار ده بيفتحلك نافذة كتابة أمر جديد بالعربي عشان تختار المشروع والوكيل المختص، وتبدأ مهمة جديدة فوراً مع التزام الوكيل الكامل بالقواعد المرجعية بتاعتك.',
      nextAdvice:
        'اكتب المطلوب بالعربي في الخانة واضغط "إنشاء وفتح في غرفة التحكم" ولو وصلت لأي خطة مدفوعة أو جزئية مهمة هوقف وأسألك فوراً.',
      stageBoost: 1,
    };
  }

  if (
    normalized.includes('القواعد') ||
    normalized.includes('قاعدة') ||
    normalized.includes('مرجع') ||
    normalized.includes('خطة مدفوعة')
  ) {
    return {
      functionText:
        'الزرار ده بيودّيك أو يشغّل صفحة القواعد المرجعية اللي بتكتب فيها الخطوط الحمراء بالعربي زي منع أي اشتراك مدفوع أو سؤال الوكيل ليك قبل أي خطوة مهمة.',
      nextAdvice:
        'تقدر تكتب أي قاعدة جديدة بالعربي وتحفظها كمرجع رئيسي، أو تجرب نغمة وصوت النافذة العائمة على الهاتف.',
      stageBoost: 2,
    };
  }

  if (
    normalized.includes('أمان الشبكة') ||
    normalized.includes('جودة الاتصال') ||
    normalized.includes('فحص الاتصال') ||
    normalized.includes('الواي فاي')
  ) {
    return {
      functionText:
        'الزرار ده خاص بصفحة فحص جودة الاتصال والأمان الدفاعي، اللي بتقيس سرعة واستقرار النت الحقيقي على جهازك دلوقتي وتساعدك تحمي موبايلك وشبكتك.',
      nextAdvice:
        'اعمل فحص جودة الاتصال الفعلي أو اسأل وكيل الأمان جوه الصفحة دي بأي سؤال في دماغك عن حماية الواي فاي والموبايل.',
      stageBoost: 2,
    };
  }

  if (
    normalized.includes('واتساب') ||
    normalized.includes('01202592004') ||
    normalized.includes('الشرح لواتساب')
  ) {
    return {
      functionText:
        'الزرار ده بيجهزلك رسالة واتساب كاملة على رقمك فيها كل الروابط اللي الوكيل فتحها أو أنشأها في المهمة، ومعاها شرح تفصيلي لكل رابط وسبب إنشائه.',
      nextAdvice:
        'دوس عليه عشان يفتحلك واتساب بالرسالة جاهزة، أو اربط بوابة الإرسال الآلي في الإعدادات عشان توصلك التقارير أوتوماتيك.',
      stageBoost: 6,
    };
  }

  if (
    normalized.includes('إشعارات') ||
    normalized.includes('نافذة') ||
    normalized.includes('نغمة') ||
    normalized.includes('اختبار') ||
    normalized.includes('سماع')
  ) {
    return {
      functionText:
        'الزرار ده خاص بتفعيل أو تجربة النافذة العائمة على سطح الهاتف والصوت المميز عشان تعرف فوراً أول ما الوكيل يخلص مهمة أو يقف يستشيرك.',
      nextAdvice:
        'فعّل إشعارات سطح الهاتف واسمع النغمات المميزة واختار أكتر نغمة واضحة معاك.',
    };
  }

  if (
    normalized.includes('المحاكاة') ||
    normalized.includes('demo') ||
    normalized.includes('تشغيل المحاكاة')
  ) {
    return {
      functionText:
        'الزرار ده بيشغّل أو يوقّف وضع المحاكاة التجريبية في المتصفح عشان تشوف بعينك إزاي الوكيل بيحرّك الماوس، يفتح التبويبات، ويكتب في الحقول.',
      nextAdvice:
        'اتفرج على حركة المؤشر الأحمر جوه نافذة المتصفح، أو جرّب زرار "الخطوة التالية" لو عايز تمشي مرحلة بمرحلة على مهلك.',
      stageBoost: 4,
    };
  }

  if (normalized.includes('الخطوة التالية')) {
    return {
      functionText:
        'الزرار ده بينقلك لحركة الوكيل اللي بعدها في جلسة المتصفح التجريبية عشان تتابع كل نقرة وكتابة بالتفصيل من غير ما تجري بسرعة.',
      nextAdvice:
        'بص على الماوس والنص اللي بيتكتب في الشاشة، ولو خلصت مراجعة تقدر تشغّل العرض التلقائي أو تربط محرك التنفيذ الحقيقي.',
      stageBoost: 4,
    };
  }

  if (normalized.includes('مراحل') || normalized.includes('stages')) {
    return {
      functionText:
        'الزرار ده بيفتحلك صفحة الرسم البياني الديناميكي للمراحل الستة، اللي بتوريك كل نموذج ذكاء اصطناعي وصل لانهي مرحلة بالظبط أو وقف فين.',
      nextAdvice:
        'دوس على أي مرحلة في الرسم البياني عشان تعرف سبب التوقف أو تشوف المهام المربوطة بالنموذج ده.',
    };
  }

  if (normalized.includes('التحكم') || normalized.includes('غرفة التحكم')) {
    return {
      functionText:
        'الزرار ده بيرجّعك لغرفة التحكم الرئيسية اللي مجمعة المتصفح المباشر والطرفية وسجل الأحداث وحالة الوكلاء في مكان واحد.',
      nextAdvice:
        'تقدر من فوق ترتّب النوافذ أو تقسّم الشاشة لو فاتح أكتر من مهمة في نفس الوقت.',
    };
  }

  if (normalized.includes('المتصفح') || normalized.includes('browser')) {
    return {
      functionText:
        'الزرار ده بيفتحلك شاشة المتصفح المباشر بالحجم الكامل عشان تراقب الموقع اللي الوكيل شغّال عليه وحركة الماوس والكتابة والنقرات.',
      nextAdvice:
        'لو لسه مش رابط محرك خارجي، شغّل "المحاكاة التفاعلية" للمعاينة أو اربط عنوان المحرك من الإعدادات.',
      stageBoost: 4,
    };
  }

  if (normalized.includes('الوكلاء')) {
    return {
      functionText:
        'الزرار ده بيدخّلك على لوحة الوكلاء الـ ١١ المتخصصين عشان تشوف كل وكيل شغال في إيه، وتعدّل حالته أو تضيف وكيل جديد بمهام محددة.',
      nextAdvice:
        'اختار أي بطاقة وكيل عشان تشوف سجل عملياته بالتفصيل أو تفتح مهمته في غرفة التحكم.',
      stageBoost: 2,
    };
  }

  if (normalized.includes('الطرفية')) {
    return {
      functionText:
        'الزرار ده بيفتح شاشة الأوامر (الطرفية) عشان تشوف الأوامر اللي اتنفذت ونتايجها، وكمان تبعت أوامر جديدة لمحرك التنفيذ عند الاتصال.',
      nextAdvice:
        'اكتب أي أمر في الشريط اللي تحت ودوس "إرسال"، أو فلتر السجل عشان تشوف الأخطاء والنجاحات بس.',
      stageBoost: 3,
    };
  }

  if (normalized.includes('الملفات')) {
    return {
      functionText:
        'الزرار ده بيعرضلك شجرة ملفات المشروع والملفات الجديدة أو المعدّلة اللي الوكيل اشتغل عليها.',
      nextAdvice:
        'اضغط على أي ملف في الشجرة عشان تفتحه جوه محرر الأكواد وتشوف التعديلات سطر بسطر.',
      stageBoost: 3,
    };
  }

  if (normalized.includes('الأكواد') || normalized.includes('سجل التغييرات') || normalized.includes('محتوى الملف')) {
    return {
      functionText:
        'الزرار ده بيوريك الكود الفعلي والفروقات بين القديم والجديد (الأخضر إضافات والأحمر محذوفات) قبل ما تعتمد أي تعديل.',
      nextAdvice:
        'راجع التغييرات في الملف المختار وتأكد إن التنسيق تمام قبل الانتقال للمخرجات النهائية.',
      stageBoost: 5,
    };
  }

  if (normalized.includes('سجل التنفيذ') || normalized.includes('الأحداث')) {
    return {
      functionText:
        'الزرار ده بيعرضلك خط الزمن الكامل لكل حركة عملها الوكيل في المتصفح أو المهام النشطة والمكتملة.',
      nextAdvice:
        'تقدر تضغط على أي حدث فيه إحداثيات عشان يوجّهك على طول للمكان المقابل في المتصفح.',
      stageBoost: 4,
    };
  }

  if (normalized.includes('المخرجات') || normalized.includes('النتائج') || normalized.includes('تنزيل')) {
    return {
      functionText:
        'الزرار ده خاص بالمخرجات النهائية زي ملفات ZIP وحزم تطبيقات Android APK وفيديوهات اختبار الجلسات وتنزيلها.',
      nextAdvice:
        'نزّل الملف المطلوب أو راجع بصمة التحقق بتاعته، ولو محتاج تعديل جديد افتح المهمة المرتبطة به.',
      stageBoost: 6,
    };
  }

  if (normalized.includes('الربط') || normalized.includes('الإعدادات') || normalized.includes('اتصال')) {
    return {
      functionText:
        'الزرار ده بيودّيك لصفحة الربط السحابي عشان توصل المنصة بخدمات Cloudflare وGitHub ومحرك OpenClaw الحقيقي بدون وضع أي مفاتيح سرية في الواجهة.',
      nextAdvice:
        'حط رابط WebSocket بتاع المحرك في الخانة المخصصة واضغط اتصال عشان البث المباشر يشتغل فوراً.',
      stageBoost: 2,
    };
  }

  if (normalized.includes('تقسيم الشاشة')) {
    return {
      functionText:
        'الزرار ده بيقسم الشاشة نصين عشان تتابع مهمتين شغالين مع بعض في نفس الوقت من غير ما تبدّل بينهم كل شوية.',
      nextAdvice:
        'راقب المتصفح والطرفية لكل مهمة جنباً إلى جنب، ولما تخلص دوس "إلغاء تقسيم المهام".',
    };
  }

  if (normalized.includes('كمبيوتر') || normalized.includes('هاتف')) {
    return {
      functionText:
        'الزرار ده بيبدّل مقاس شاشة المتصفح المباشر ما بين عرض الكمبيوتر العريض وعرض الموبايل عشان نتأكد إن الموقع متجاوب ومظبوط على الاتنين.',
      nextAdvice:
        'بص على شكل الأزرار والنصوص العربية في المقاس الجديد وتأكد إن مفيش حاجة مقطوعة.',
      stageBoost: 4,
    };
  }

  if (
    normalized.includes('رجوع') ||
    normalized.includes('تقدم') ||
    normalized.includes('تحديث الصفحة')
  ) {
    return {
      functionText:
        'الأزرار دي بتتحكم في التنقل جوه المتصفح المباشر (ترجع خطوة، تطلع لقدام، أو تعمل تحديث للصفحة) وبعت الأمر ده مباشرة لمحرك الجلسة.',
      nextAdvice:
        'لو إنت في وضع المحاكاة هينقلك للقطة المناسبة، ولو المحرك مربوط هينفذ الأمر في الجلسة الحقيقية.',
      stageBoost: 4,
    };
  }

  if (normalized.includes('المشاريع')) {
    return {
      functionText:
        'الزرار ده بيفتحلك قائمة المشاريع المحفوظة عشان تكمّل شغل على أي مشروع قديم أو تضيف مستودع جديد.',
      nextAdvice:
        'دوس "استكمال العمل" على أي مشروع عشان يفتحلك آخر مهمة مرتبطة به في غرفة التحكم.',
      stageBoost: 2,
    };
  }

  if (normalized.includes('الذاكرة')) {
    return {
      functionText:
        'الزرار ده بيوصّلك للذاكرة الدائمة اللي بتحفظ القرارات الهندسية والملاحظات المهمة عشان الوكلاء يفتكروها في كل مرة تشتغل فيها.',
      nextAdvice:
        'ضيف أي قاعدة أو قرار مهم هنا عشان كل الوكلاء يلتزموا بيه في المهام الجاية.',
      stageBoost: 5,
    };
  }

  if (normalized.includes('المجدولة')) {
    return {
      functionText:
        'الزرار ده بيفتح جدول المهام التلقائية اللي بتحدد فيها التاريخ والساعة والمنطقة الزمنية عشان الوكيل يشتغل لوحده في الموعد.',
      nextAdvice:
        'فعّل أو عطّل أي مهمة مجدولة من هنا، أو ضيف مهمة دورية جديدة باليوم والساعة.',
      stageBoost: 2,
    };
  }

  if (normalized.includes('إرسال')) {
    return {
      functionText:
        'الزرار ده بيبعت الأمر اللي كتبته لخادم التنفيذ أو للطرفية وبيسجّل النتيجة قدامك في نفس اللحظة.',
      nextAdvice:
        'تابع سطر النتيجة في الطرفية فوق الزرار عشان تتأكد إن الأمر اتنفذ صح.',
      stageBoost: 3,
    };
  }

  return {
    functionText: `الزرار "${label || 'ده'}" نفّذ الإجراء المطلوب في قسم "${SECTION_ARABIC_NAMES[activeSection]}" وسجلته عندي في متابعة الخطوات.`,
    nextAdvice:
      'تقدر تكمل تنفيذ أي خطوة تانية أو تفتح صفحة "مراحل النماذج" عشان تشوف تطور كل نموذج قدامك بالرسم البياني.',
  };
}

export function buildEgyptianAgentReply(input: GuideContextInput): EgyptianAgentReply {
  const {
    buttonLabel,
    hintId,
    activeSection,
    activeTask,
    engineStatus,
    demoPlaying,
    demoFrameIndex,
    agents,
  } = input;

  const cleanLabel = buttonLabel.replace(/\s+/g, ' ').trim() || 'الزرار الحالي';
  const baseStage = resolveCurrentPipelineStage(
    activeTask,
    engineStatus,
    demoFrameIndex,
    activeSection
  );

  const buttonInfo = explainButtonFunction(cleanLabel, hintId, activeSection);
  const effectiveStage = buttonInfo.stageBoost ?? baseStage;
  const stageDef =
    PIPELINE_STAGE_DEFINITIONS[Math.min(Math.max(effectiveStage, 1), 6) - 1];

  const linkedAgent =
    agents.find((a) => a.id === activeTask?.agentId) ?? agents[0];
  const agentArabicName = linkedAgent?.name ?? 'الوكيل الرئيسي المنسّق';
  const taskTitle = activeTask?.title ?? 'مساحة العمل الحالية';

  let stopExplanation = '';
  let isStoppedOrWaiting = false;

  if (activeTask?.status === 'paused') {
    isStoppedOrWaiting = true;
    stopExplanation = `إحنا واقفين دلوقتي عند المرحلة ${stageDef.stepNumber} (${stageDef.title}) لأن المهمة "${taskTitle}" معمولة إيقاف مؤقت مستنيّة منك قرار الاستئناف.`;
  } else if (activeTask?.status === 'completed') {
    stopExplanation = `المهمة دي خلصت تمام ووصلت للمرحلة 6 من 6 (${stageDef.title})، والمخرجات جاهزة للمراجعة والتنزيل.`;
  } else if (engineStatus === 'demo_simulation') {
    stopExplanation = demoPlaying
      ? `إحنا دلوقتي شغالين في المحاكاة التجريبية عند المرحلة ${stageDef.stepNumber} من 6 (${stageDef.title}) وبتابع معاك كل حركة خطوة بخطوة.`
      : `المحاكاة متوقفة مؤقتاً عند المرحلة ${stageDef.stepNumber} (${stageDef.title}) عشان تقدر تراجع الخطوة دي براحتك.`;
    isStoppedOrWaiting = !demoPlaying;
  } else if (engineStatus === 'connected') {
    stopExplanation = `محرك التنفيذ السحابي شغال ومتصل دلوقتي، وإحنا واقفين عند المرحلة ${stageDef.stepNumber} من 6 (${stageDef.title}) بنسبة إنجاز ${activeTask?.progress ?? 50}%.`;
  } else {
    isStoppedOrWaiting = true;
    stopExplanation = `إحنا واقفين دلوقتي عند المرحلة ${stageDef.stepNumber} من 6 (${stageDef.title}) ومستنيين ربط محرك التنفيذ السحابي الحقيقي من الإعدادات، أو تقدر تشغّل المحاكاة التجريبية عشان تجرب التفاعل فوراً.`;
  }

  return {
    buttonTitle: cleanLabel,
    functionExplanation: buttonInfo.functionText,
    currentStage: stageDef.stepNumber,
    currentStageTitle: stageDef.title,
    stopExplanation,
    nextStepAdvice: buttonInfo.nextAdvice,
    taskTitle,
    agentArabicName,
    isStoppedOrWaiting,
  };
}
