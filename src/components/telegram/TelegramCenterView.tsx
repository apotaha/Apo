import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  Eye,
  Factory,
  FlaskConical,
  FolderGit2,
  Globe,
  KeyRound,
  LayoutTemplate,
  Lock,
  MessageSquareCode,
  OctagonAlert,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  Webhook,
} from 'lucide-react';
import { resolveApiUrl } from '../../services/apiBaseUrl';
import {
  telegramClient,
  type MiniAppKind,
  type TelegramBotPublicRecord,
  type TelegramExecutionEnv,
  type TelegramOverviewResponse,
  type TelegramRuntimeMode,
  type TelegramTemplateSpec,
} from '../../services/telegramClient';

interface TelegramCenterViewProps {
  adminToken?: string | null;
  onOpenProjectsWorkbench: () => void;
  onOpenAutomations: () => void;
  onOpenKeyCenter: () => void;
}

type TelegramTabId =
  | 'center'
  | 'factory'
  | 'manager'
  | 'miniapps'
  | 'webhook'
  | 'runtime'
  | 'ai_builder'
  | 'groups'
  | 'templates'
  | 'testing'
  | 'automation'
  | 'security';

const TELEGRAM_SECTIONS: Array<{
  id: TelegramTabId;
  titleAr: string;
  label: string;
  icon: typeof Bot;
}> = [
  { id: 'center', titleAr: '01. مركز تطوير تيليجرام العام', label: 'المركز الرئيسي', icon: Bot },
  { id: 'factory', titleAr: '02. مصنع البوتات باللغة الطبيعية', label: 'مصنع البوتات', icon: Factory },
  { id: 'manager', titleAr: '03. إدارة البوتات والأكواد والتطوير', label: 'إدارة البوتات', icon: MessageSquareCode },
  { id: 'miniapps', titleAr: '04. مصنع تطبيقات Telegram Mini Apps', label: 'تطبيقات Mini Apps', icon: Smartphone },
  { id: 'webhook', titleAr: '05. إدارة Webhook وتوقيع الحماية', label: 'إدارة Webhook', icon: Webhook },
  { id: 'runtime', titleAr: '06. بيئات التشغيل (Webhook / Polling)', label: 'بيئات التشغيل', icon: Cpu },
  { id: 'ai_builder', titleAr: '07. بناء وتخصيص بوتات الذكاء', label: 'بوتات الذكاء', icon: RefreshCw },
  { id: 'groups', titleAr: '08. إدارة المجموعات والقنوات والبث', label: 'المجموعات والقنوات', icon: Users },
  { id: 'templates', titleAr: '09. مكتبة قوالب البوتات (10 قوالب)', label: 'القوالب (10)', icon: LayoutTemplate },
  { id: 'testing', titleAr: '10. مركز المحاكاة والاختبارات', label: 'مركز الاختبار', icon: FlaskConical },
  { id: 'automation', titleAr: '11. ربط محرك أتمتة MADAR', label: 'محرك الأتمتة', icon: CalendarClock },
  { id: 'security', titleAr: '12. مركز الأمان ومفتاح الطوارئ', label: 'الأمان والطوارئ', icon: ShieldCheck },
];

const MINI_APP_KINDS: Array<{ value: MiniAppKind; label: string }> = [
  { value: 'ecommerce', label: 'متجر إلكتروني (E-Commerce)' },
  { value: 'orders', label: 'نظام إدارة الطلبات (Orders)' },
  { value: 'dashboard', label: 'لوحة تحكم ومؤشرات (Dashboard)' },
  { value: 'booking', label: 'نظام حجز المواعيد (Booking)' },
  { value: 'inventory', label: 'إدارة المخزون والمستودع (Inventory)' },
  { value: 'crm', label: 'إدارة علاقات العملاء (CRM)' },
  { value: 'order_tracking', label: 'متابعة حالة الطلبات (Order Tracking)' },
  { value: 'education', label: 'منصة تعليمية وتدريبية (Education)' },
  { value: 'productivity', label: 'أدوات إنتاجية ومهام (Productivity)' },
  { value: 'ai_app', label: 'تطبيق ذكاء اصطناعي (AI App)' },
  { value: 'custom_project', label: 'تطبيق خاص بمشروعات MADAR (Custom)' },
];

function formatTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

function flattenFileTreePaths(nodes: unknown): string[] {
  if (!Array.isArray(nodes)) return [];
  const out: string[] = [];
  const walk = (item: any) => {
    if (!item) return;
    if (typeof item === 'string') {
      out.push(item);
      return;
    }
    if (typeof item === 'object') {
      if (item.kind === 'file' && typeof item.path === 'string') {
        out.push(item.path);
      } else if (!Array.isArray(item.children) && typeof item.path === 'string') {
        out.push(item.path);
      }
      if (Array.isArray(item.children)) {
        item.children.forEach(walk);
      }
    }
  };
  nodes.forEach(walk);
  return Array.from(new Set(out));
}

export function TelegramCenterView({
  adminToken = null,
  onOpenProjectsWorkbench,
  onOpenAutomations,
  onOpenKeyCenter,
}: TelegramCenterViewProps) {
  const [activeTab, setActiveTab] = useState<TelegramTabId>('center');
  const [overview, setOverview] = useState<TelegramOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [selectedBotId, setSelectedBotId] = useState<string>('');

  // Quick Natural-Language bar on Center tab
  const [quickNlMode, setQuickNlMode] = useState<'bot' | 'miniapp'>('bot');
  const [quickNlPrompt, setQuickNlPrompt] = useState('');

  // Factory state
  const [factoryPrompt, setFactoryPrompt] = useState('');
  const [factoryName, setFactoryName] = useState('');
  const [factoryTemplateId, setFactoryTemplateId] = useState('');
  const [factoryRuntime, setFactoryRuntime] = useState<TelegramRuntimeMode>('webhook');
  const [factoryEnv, setFactoryEnv] = useState<TelegramExecutionEnv>('cloudflare_worker');
  const [factoryWithMiniApp, setFactoryWithMiniApp] = useState(false);
  const [factoryEnableAi, setFactoryEnableAi] = useState(true);
  const [factoryAiProvider, setFactoryAiProvider] = useState<'gemini' | 'groq' | 'cloudflare_ai'>('gemini');
  const [factoryResult, setFactoryResult] = useState<any>(null);

  // Bot Manager: token, lifecycle, settings, files inspector, chat development, delete confirm
  const [tokenInput, setTokenInput] = useState('');
  const [verifyOnline, setVerifyOnline] = useState(false);
  const [confirmDeleteBotId, setConfirmDeleteBotId] = useState<string | null>(null);
  const [settingName, setSettingName] = useState('');
  const [settingDesc, setSettingDesc] = useState('');
  const [settingProjectId, setSettingProjectId] = useState('');
  const [botFilesData, setBotFilesData] = useState<{
    fileTree: string[];
    files: Record<string, string>;
    selectedPath: string;
    selectedContent: string;
  } | null>(null);
  const [developInstruction, setDevelopInstruction] = useState('');
  const [developResult, setDevelopResult] = useState<any>(null);
  const [exportedJson, setExportedJson] = useState<string>('');

  // Mini App Factory
  const [miniAppName, setMiniAppName] = useState('');
  const [miniAppKind, setMiniAppKind] = useState<MiniAppKind>('orders');
  const [miniAppDesc, setMiniAppDesc] = useState('');
  const [miniAppPublicUrl, setMiniAppPublicUrl] = useState('');
  const [miniAppCreateResult, setMiniAppCreateResult] = useState<any>(null);
  const [selectedMiniAppId, setSelectedMiniAppId] = useState('');
  const [miniAppEditUrl, setMiniAppEditUrl] = useState('');
  const [showMiniAppPreview, setShowMiniAppPreview] = useState(false);
  const [initDataTestInput, setInitDataTestInput] = useState('');
  const [initDataVerifyResult, setInitDataVerifyResult] = useState<any>(null);
  const [verifiedSessionToken, setVerifiedSessionToken] = useState('');
  const [miniAppOrderTitle, setMiniAppOrderTitle] = useState('طلب معاينة موثق');
  const [miniAppOrderAmount, setMiniAppOrderAmount] = useState(150);
  const [miniAppOrderResult, setMiniAppOrderResult] = useState<any>(null);

  // Webhook & Runtime
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [applyWebhookLive, setApplyWebhookLive] = useState(false);
  const [webhookTestResult, setWebhookTestResult] = useState<any>(null);
  const [runtimeModeInput, setRuntimeModeInput] = useState<TelegramRuntimeMode>('webhook');
  const [execEnvInput, setExecEnvInput] = useState<TelegramExecutionEnv>('linux_node');
  const [pollOnceResult, setPollOnceResult] = useState<any>(null);

  // AI Builder & Memory viewer
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiProvider, setAiProvider] = useState<'gemini' | 'groq' | 'cloudflare_ai'>('gemini');
  const [aiModel, setAiModel] = useState('gemini-2.5-flash');
  const [aiPersona, setAiPersona] = useState('مساعد عربي محترف لإدارة الطلبات والدعم');
  const [aiInstructions, setAiInstructions] = useState(
    'التزم بحدود البوت وبياناته المعزولة فقط، ولا تنفذ أي أوامر نظام أو قراءة ملفات خارجية.'
  );
  const [aiLang, setAiLang] = useState('ar');
  const [aiMemEnabled, setAiMemEnabled] = useState(true);
  const [aiMaxDaily, setAiMaxDaily] = useState(500);
  const [aiRateLimit, setAiRateLimit] = useState(30);
  const [botMemorySessions, setBotMemorySessions] = useState<
    Array<{ chatId: string; userId: string; messageCount: number; lastMessagePreview: string; updatedAtMs: number }>
  >([]);

  // Groups & Channels
  const [broadcastChatId, setBroadcastChatId] = useState('');
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastApproveNow, setBroadcastApproveNow] = useState(false);
  const [tplChatId, setTplChatId] = useState('');
  const [tplTitle, setTplTitle] = useState('');
  const [tplLines, setTplLines] = useState('إشعار طلب جديد #{{order_id}}\nملخص التقرير اليومي للنظام');
  const [tplApprovedForBroadcast, setTplApprovedForBroadcast] = useState(true);

  // Testing Center (Acceptance Suite + Local Simulator + Live API Caller)
  const [testSuiteResult, setTestSuiteResult] = useState<any>(null);
  const [simScenario, setSimScenario] = useState<
    'message' | 'callback_query' | 'photo' | 'document' | 'dangerous_command'
  >('message');
  const [simText, setSimText] = useState('/start');
  const [simCallbackData, setSimCallbackData] = useState('order:create');
  const [simResult, setSimResult] = useState<any>(null);

  const [apiTestMethod, setApiTestMethod] = useState('sendMessage');
  const [apiTestChatId, setApiTestChatId] = useState('');
  const [apiTestText, setApiTestText] = useState('رسالة اختبار من مركز تيليجرام في MADAR');
  const [apiTestMessageId, setApiTestMessageId] = useState('');
  const [apiTestMediaUrl, setApiTestMediaUrl] = useState('');
  const [apiTestUserId, setApiTestUserId] = useState('');
  const [apiTestResult, setApiTestResult] = useState<any>(null);

  // Automation linker
  const [autoName, setAutoName] = useState('');
  const [autoTrigger, setAutoTrigger] = useState('test_completed');

  // Security Policy Editor
  const [secRateLimit, setSecRateLimit] = useState(30);
  const [secMiniAppMaxAge, setSecMiniAppMaxAge] = useState(300);
  const [secAllowGroupWrites, setSecAllowGroupWrites] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await telegramClient.getOverview(adminToken);
      if (res.data?.ok) {
        setOverview(res.data);
        if (!selectedBotId && res.data.bots.length > 0) {
          setSelectedBotId(res.data.bots[0].id);
        }
        if (!selectedMiniAppId && res.data.miniApps.length > 0) {
          setSelectedMiniAppId(res.data.miniApps[0].id);
        }
      } else {
        setNotice({ kind: 'error', text: (res.data as any)?.error || 'تعذر تحميل بيانات تيليجرام.' });
      }
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم.' });
    } finally {
      setLoading(false);
    }
  }, [adminToken, selectedBotId, selectedMiniAppId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectedBot: TelegramBotPublicRecord | null = useMemo(() => {
    if (!overview?.bots?.length) return null;
    return overview.bots.find((b) => b.id === selectedBotId) || overview.bots[0];
  }, [overview, selectedBotId]);

  const selectedMiniApp = useMemo(() => {
    if (!overview?.miniApps?.length) return null;
    return overview.miniApps.find((m) => m.id === selectedMiniAppId) || overview.miniApps[0];
  }, [overview, selectedMiniAppId]);

  useEffect(() => {
    if (!selectedBot) return;
    setSettingName(selectedBot.name);
    setSettingDesc(selectedBot.description || '');
    setSettingProjectId(selectedBot.projectId || '');
    setWebhookUrlInput(selectedBot.webhookUrl || '');
    setRuntimeModeInput(selectedBot.runtimeMode);
    setExecEnvInput(selectedBot.executionEnv);
    setAiEnabled(Boolean(selectedBot.aiConfig?.enabled));
    setAiProvider(selectedBot.aiConfig?.provider || 'gemini');
    setAiModel(selectedBot.aiConfig?.modelName || 'gemini-2.5-flash');
    setAiPersona(selectedBot.aiConfig?.persona || `مساعد متخصص لـ ${selectedBot.name}`);
    setAiInstructions(
      selectedBot.aiConfig?.systemInstructions || 'أجب بالعربية بوضوح والتزم بعزل بيانات البوت.'
    );
    setAiLang(selectedBot.aiConfig?.replyLanguage || 'ar');
    setAiMemEnabled(selectedBot.aiConfig?.conversationMemoryEnabled !== false);
    setAiMaxDaily(Number(selectedBot.aiConfig?.maxDailyMessages || 500));
    setAiRateLimit(Number(selectedBot.securityPolicy?.rateLimitPerMin || 30));
    setSecRateLimit(Number(selectedBot.securityPolicy?.rateLimitPerMin || 30));
    setSecMiniAppMaxAge(Number(selectedBot.securityPolicy?.miniAppMaxAgeSec || 300));
    setSecAllowGroupWrites(Boolean(selectedBot.securityPolicy?.allowGroupWrites));
    setConfirmDeleteBotId(null);
    setBotFilesData(null);
  }, [selectedBot?.id]);

  useEffect(() => {
    if (selectedMiniApp) {
      setMiniAppEditUrl(selectedMiniApp.publicUrl || '');
    }
  }, [selectedMiniApp?.id]);

  const activeSectionMeta = useMemo(
    () => TELEGRAM_SECTIONS.find((s) => s.id === activeTab) || TELEGRAM_SECTIONS[0],
    [activeTab]
  );

  const loadBotFiles = async (botId: string, filePath?: string) => {
    setBusyKey('load_files');
    const res = await telegramClient.getBotFiles(botId, filePath, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر قراءة ملفات المشروع.' });
      return;
    }
    if (filePath) {
      setBotFilesData((prev) => {
        const flattened = flattenFileTreePaths(res.data.fileTree);
        return {
          fileTree: flattened.length > 0 ? flattened : prev?.fileTree || [],
          files: { ...(prev?.files || {}), [res.data.path]: res.data.content },
          selectedPath: res.data.path,
          selectedContent: res.data.content,
        };
      });
    } else {
      const filesMap: Record<string, string> = res.data.files || {};
      const flattened = flattenFileTreePaths(res.data.fileTree);
      const firstKey = Object.keys(filesMap)[0] || flattened[0] || '';
      setBotFilesData({
        fileTree: flattened.length > 0 ? flattened : Object.keys(filesMap),
        files: filesMap,
        selectedPath: firstKey,
        selectedContent: firstKey ? filesMap[firstKey] || '' : '',
      });
    }
  };

  const loadBotMemory = async (botId: string) => {
    setBusyKey('load_memory');
    const res = await telegramClient.getBotMemory(botId, adminToken);
    setBusyKey(null);
    if (res.data?.ok) {
      setBotMemorySessions(res.data.sessions || []);
    }
  };

  const handleQuickNaturalCreate = async () => {
    const prompt = quickNlPrompt.trim();
    if (!prompt) {
      setNotice({ kind: 'error', text: 'اكتب وصف البوت أو التطبيق المصغر أولاً.' });
      return;
    }
    setBusyKey('quick_nl');
    setNotice(null);
    if (quickNlMode === 'miniapp') {
      const res = await telegramClient.createMiniApp(
        {
          name: prompt.slice(0, 55),
          kind: 'orders',
          botId: selectedBot?.id,
          description: prompt,
        },
        adminToken
      );
      setBusyKey(null);
      if (!res.data?.ok) {
        setNotice({ kind: 'error', text: res.data?.error || 'تعذر إنشاء Mini App.' });
        return;
      }
      setMiniAppCreateResult(res.data);
      setSelectedMiniAppId(res.data.miniApp.id);
      setQuickNlPrompt('');
      setActiveTab('miniapps');
      setNotice({ kind: 'success', text: `تم بناء تطبيق Mini App "${res.data.miniApp.name}" واختباره بنجاح.` });
      await refresh();
      return;
    }

    const res = await telegramClient.createBotFromPrompt({ prompt, runTests: true }, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر إنشاء البوت.' });
      return;
    }
    setFactoryResult(res.data);
    setSelectedBotId(res.data.bot.id);
    setQuickNlPrompt('');
    setActiveTab('factory');
    setNotice({
      kind: 'success',
      text: `تم توليد بوت "${res.data.bot.name}" وتشغيل اختبارات الوحدة. أدخل التوكن في إدارة البوتات عند الجاهزية.`,
    });
    await refresh();
  };

  const handleCreateBot = async (overrideTemplate?: TelegramTemplateSpec) => {
    const promptToUse = overrideTemplate
      ? `أنشئ ${overrideTemplate.nameArabic}: ${overrideTemplate.description}`
      : factoryPrompt.trim();
    if (!promptToUse) {
      setNotice({ kind: 'error', text: 'اكتب وصف فكرة البوت المطلوب أو اختر قالباً.' });
      return;
    }
    setBusyKey('create_bot');
    setNotice(null);
    const res = await telegramClient.createBotFromPrompt(
      {
        name: overrideTemplate ? overrideTemplate.nameArabic : factoryName.trim() || undefined,
        prompt: promptToUse,
        templateId: overrideTemplate ? overrideTemplate.id : factoryTemplateId || undefined,
        runtimeMode: overrideTemplate ? overrideTemplate.runtimeRecommendation : factoryRuntime,
        executionEnv: overrideTemplate
          ? overrideTemplate.runtimeRecommendation === 'webhook'
            ? 'cloudflare_worker'
            : 'linux_node'
          : factoryEnv,
        withMiniApp: overrideTemplate ? overrideTemplate.id === 'store_bot' : factoryWithMiniApp,
        enableAi: overrideTemplate ? overrideTemplate.id === 'ai_assistant' : factoryEnableAi,
        aiProvider: factoryAiProvider,
        runTests: true,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر إنشاء البوت.' });
      return;
    }
    setFactoryResult(res.data);
    setSelectedBotId(res.data.bot.id);
    if (res.data.miniApp?.id) setSelectedMiniAppId(res.data.miniApp.id);
    setFactoryPrompt('');
    setFactoryName('');
    setNotice({
      kind: 'success',
      text: `تم بناء مشروع البوت "${res.data.bot.name}" وتشغيل اختبارات الوحدة. الخطوة التالية: ربط توكن @BotFather المشفر.`,
    });
    setActiveTab('factory');
    await refresh();
  };

  const handleSaveToken = async () => {
    if (!selectedBot) return;
    const raw = tokenInput.trim();
    if (!raw) {
      setNotice({ kind: 'error', text: 'أدخل BotFather Token داخل الحقل المشفر.' });
      return;
    }
    setBusyKey('save_token');
    const res = await telegramClient.saveEncryptedToken(
      selectedBot.id,
      { token: raw, verifyOnline },
      adminToken
    );
    setTokenInput('');
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر حفظ التوكن.' });
      return;
    }
    setNotice({
      kind: 'success',
      text: res.data.tokenVerified
        ? `تم تشفير التوكن (${res.data.bot.tokenMaskedHint}) والتحقق منه عبر Telegram getMe.`
        : `تم تشفير التوكن (${res.data.bot.tokenMaskedHint}) في الخزنة. ${res.data.verificationError || 'يمكنك اختباره عند توفر اتصال api.telegram.org.'}`,
    });
    await refresh();
  };

  const handleRevokeToken = async () => {
    if (!selectedBot) return;
    setBusyKey('revoke_token');
    const res = await telegramClient.revokeToken(selectedBot.id, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر تعطيل التوكن.' });
      return;
    }
    setNotice({ kind: 'info', text: 'تم مسح التوكن المشفر وإيقاف البوت بالكامل.' });
    await refresh();
  };

  const handleSaveSettings = async () => {
    if (!selectedBot) return;
    setBusyKey('save_settings');
    const res = await telegramClient.updateBotSettings(
      selectedBot.id,
      {
        name: settingName.trim() || selectedBot.name,
        description: settingDesc.trim(),
        projectId: settingProjectId || null,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر تحديث إعدادات البوت.' });
      return;
    }
    setNotice({ kind: 'success', text: 'تم حفظ إعدادات وربط المشروع للبوت بنجاح.' });
    await refresh();
  };

  const handleBotAction = async (
    action: 'test' | 'start' | 'stop' | 'restart' | 'pause' | 'switch_runtime'
  ) => {
    if (!selectedBot) return;
    setBusyKey(`action_${action}`);
    const res = await telegramClient.runBotAction(
      selectedBot.id,
      action === 'switch_runtime'
        ? { action, runtimeMode: runtimeModeInput, executionEnv: execEnvInput }
        : { action },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || res.data?.getMe?.error || 'تعذر تنفيذ الإجراء.' });
      await refresh();
      return;
    }
    setNotice({
      kind: 'success',
      text: res.data?.note || `تم تنفيذ (${action}) بنجاح للبوت ${selectedBot.name}.`,
    });
    await refresh();
  };

  const handlePollOnce = async () => {
    if (!selectedBot) return;
    setBusyKey('poll_once');
    const res = await telegramClient.pollBotOnce(selectedBot.id, adminToken);
    setBusyKey(null);
    setPollOnceResult(res.data);
    setNotice({
      kind: res.data?.ok ? 'success' : 'error',
      text: res.data?.ok
        ? `تم سحب ${res.data.fetched ?? 0} تحديثات عبر Long Polling.`
        : res.data?.error || 'تعذر سحب التحديثات.',
    });
    await refresh();
  };

  const handleExportNonSecret = async () => {
    if (!selectedBot) return;
    setBusyKey('export_cfg');
    const res = await telegramClient.exportNonSecretConfig(selectedBot.id, adminToken);
    setBusyKey(null);
    if (res.data?.ok) {
      setExportedJson(JSON.stringify(res.data, null, 2));
      setNotice({ kind: 'info', text: 'تم تصدير إعدادات البوت غير السرية فقط (بدون Token أو Webhook Secret).' });
    }
  };

  const handleDeleteBotConfirmed = async () => {
    if (!selectedBot) return;
    setBusyKey('delete_bot');
    const res = await telegramClient.deleteBot(selectedBot.id, adminToken);
    setBusyKey(null);
    setConfirmDeleteBotId(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر حذف البوت.' });
      return;
    }
    setSelectedBotId('');
    setNotice({ kind: 'info', text: `تم حذف ربط البوت ${selectedBot.name} وذاكرته المعزولة.` });
    await refresh();
  };

  const handleDevelopChat = async () => {
    if (!selectedBot || !developInstruction.trim()) return;
    setBusyKey('develop');
    const res = await telegramClient.developBotViaChat(selectedBot.id, developInstruction.trim(), adminToken);
    setBusyKey(null);
    if (!res.data?.ok && res.status >= 400) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر تنفيذ التعديل.' });
      return;
    }
    setDevelopResult(res.data);
    setDevelopInstruction('');
    setNotice({
      kind: res.data?.testVerification?.ok ? 'success' : 'error',
      text: res.data?.testVerification?.ok
        ? 'تم تطبيق التعديل وحفظ Snapshots واجتياز الاختبارات — بانتظار موافقة المطور أو الاسترجاع.'
        : 'تم التعديل ولكن فشلت بعض الاختبارات — راجع المخرجات أو نفّذ الاسترجاع.',
    });
    await loadBotFiles(selectedBot.id);
    await refresh();
  };

  const handleDecideDevelop = async (botId: string, taskId: string, decision: 'approve' | 'reject_rollback') => {
    setBusyKey(`dev_dec_${taskId}`);
    const res = await telegramClient.decideBotDevelopment(botId, taskId, decision, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر تنفيذ القرار.' });
      return;
    }
    setNotice({
      kind: decision === 'approve' ? 'success' : 'info',
      text:
        decision === 'approve'
          ? 'تم اعتماد التحديث وجاهز للنشر الحي.'
          : `تم رفض التعديل واسترجاع الملفات تلقائياً (${(res.data.restoredFiles || []).join(', ')}).`,
    });
    setDevelopResult(null);
    await loadBotFiles(botId);
    await refresh();
  };

  const handleCreateMiniApp = async () => {
    if (!miniAppName.trim()) {
      setNotice({ kind: 'error', text: 'أدخل اسم تطبيق Telegram Mini App.' });
      return;
    }
    setBusyKey('create_miniapp');
    const res = await telegramClient.createMiniApp(
      {
        name: miniAppName.trim(),
        kind: miniAppKind,
        botId: selectedBot?.id,
        description: miniAppDesc.trim() || undefined,
        publicUrl: miniAppPublicUrl.trim() || undefined,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر إنشاء Mini App.' });
      return;
    }
    setMiniAppCreateResult(res.data);
    setSelectedMiniAppId(res.data.miniApp.id);
    setMiniAppName('');
    setNotice({
      kind: 'success',
      text: `تم إنشاء تطبيق Mini App "${res.data.miniApp.name}" وتشغيل اختبارات التوقيع.`,
    });
    await refresh();
  };

  const handleUpdateMiniAppUrl = async () => {
    if (!selectedMiniApp) return;
    setBusyKey('update_miniapp');
    const res = await telegramClient.updateMiniApp(
      selectedMiniApp.id,
      { publicUrl: miniAppEditUrl.trim(), botId: selectedBot?.id || selectedMiniApp.botId },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر تحديث رابط Mini App.' });
      return;
    }
    setNotice({
      kind: 'success',
      text: res.data.miniApp?.isPublished
        ? 'تم ربط رابط HTTPS وتحديث حالة النشر.'
        : 'تم حفظ التعديلات (التطبيق لا يزال غير منشور بدون رابط HTTPS).',
    });
    await refresh();
  };

  const handleVerifyInitData = async () => {
    const targetAppId = selectedMiniAppId || overview?.miniApps?.[0]?.id;
    if (!targetAppId) {
      setNotice({ kind: 'error', text: 'أنشئ Mini App أولاً للتحقق من initData.' });
      return;
    }
    setBusyKey('verify_initdata');
    const res = await telegramClient.verifyMiniAppInitData(targetAppId, {
      initData: initDataTestInput.trim(),
      botId: selectedBot?.id,
    });
    setBusyKey(null);
    setInitDataVerifyResult(res);
    if (res.data?.ok && res.data?.sessionToken) {
      setVerifiedSessionToken(res.data.sessionToken);
    }
  };

  const handleSubmitMiniAppOrder = async () => {
    const targetAppId = selectedMiniAppId || overview?.miniApps?.[0]?.id;
    if (!targetAppId || !verifiedSessionToken) {
      setNotice({ kind: 'error', text: 'تحقق من initData أولاً للحصول على جلسة موثقة.' });
      return;
    }
    setBusyKey('miniapp_order');
    const res = await telegramClient.createMiniAppOrder(targetAppId, verifiedSessionToken, {
      title: miniAppOrderTitle.trim(),
      amount: Number(miniAppOrderAmount || 0),
    });
    setBusyKey(null);
    setMiniAppOrderResult(res);
  };

  const handleSetupWebhook = async () => {
    if (!selectedBot) return;
    setBusyKey('webhook_setup');
    const res = await telegramClient.setupWebhook(
      selectedBot.id,
      { webhookUrl: webhookUrlInput.trim(), applyLive: applyWebhookLive },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'فشل ضبط Webhook.' });
      return;
    }
    setNotice({ kind: 'success', text: 'تم تأمين وضبط Webhook بتوقيع X-Telegram-Bot-Api-Secret-Token.' });
    await refresh();
  };

  const handleTestWebhookSelf = async () => {
    if (!selectedBot) return;
    setBusyKey('webhook_test');
    const res = await telegramClient.testWebhookSelf(selectedBot.id, adminToken);
    setBusyKey(null);
    setWebhookTestResult(res.data);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'فشل اختبار Webhook الموقّع.' });
    } else {
      setNotice({ kind: 'success', text: 'نجح اختبار Webhook الموقّع وتحقق التوقيع timing-safe.' });
    }
    await refresh();
  };

  const handleDeleteWebhook = async () => {
    if (!selectedBot) return;
    setBusyKey('webhook_del');
    const res = await telegramClient.deleteWebhook(selectedBot.id, { applyLive: applyWebhookLive }, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'فشل إزالة Webhook.' });
      return;
    }
    setNotice({ kind: 'info', text: 'تم تعطيل Webhook للبوت.' });
    await refresh();
  };

  const handleSaveAiConfig = async () => {
    if (!selectedBot) return;
    setBusyKey('ai_cfg');
    const res = await telegramClient.updateAiConfig(
      selectedBot.id,
      {
        enabled: aiEnabled,
        provider: aiProvider,
        modelName: aiModel,
        persona: aiPersona,
        systemInstructions: aiInstructions,
        replyLanguage: aiLang,
        conversationMemoryEnabled: aiMemEnabled,
        maxDailyMessages: aiMaxDaily,
        rateLimitPerMin: aiRateLimit,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر حفظ إعدادات الذكاء للبوت.' });
      return;
    }
    setNotice({ kind: 'success', text: 'تم تحديث إعدادات AI للبوت مع إبقاء الذاكرة معزولة ومنع تنفيذ أوامر النظام.' });
    await refresh();
  };

  const handleScheduleBroadcast = async () => {
    if (!selectedBot) return;
    setBusyKey('broadcast');
    const res = await telegramClient.scheduleGroupBroadcast(
      selectedBot.id,
      {
        chatId: broadcastChatId.trim(),
        messageText: broadcastText.trim(),
        approveNow: broadcastApproveNow,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر جدولة الرسالة.' });
      return;
    }
    setBroadcastText('');
    setNotice({
      kind: 'success',
      text: broadcastApproveNow
        ? 'تم اعتماد وجدولة البث للمجموعة/القناة.'
        : 'تمت الجدولة بحالة WAITING_APPROVAL بانتظار موافقتك.',
    });
    await refresh();
  };

  const handleDecideBroadcast = async (
    botId: string,
    broadcastId: string,
    decision: 'approve' | 'cancel',
    sendNow = false
  ) => {
    setBusyKey(`bc_${broadcastId}`);
    const res = await telegramClient.decideBroadcast(botId, broadcastId, { decision, sendNow }, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.errorMessage || res.data?.error || 'تعذر تحديث البث.' });
    } else {
      setNotice({ kind: 'success', text: `تم تحديث حالة البث إلى ${res.data.status}.` });
    }
    await refresh();
  };

  const handleSaveGroupTemplates = async () => {
    if (!selectedBot || !tplChatId.trim()) {
      setNotice({ kind: 'error', text: 'أدخل معرف المجموعة أو القناة لحفظ القوالب.' });
      return;
    }
    setBusyKey('group_tpl');
    const templates = tplLines
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const res = await telegramClient.saveGroupTemplates(
      selectedBot.id,
      tplChatId.trim(),
      {
        title: tplTitle.trim() || undefined,
        chatType: 'channel',
        approvedForBroadcast: tplApprovedForBroadcast,
        templates,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر حفظ قوالب المجموعة.' });
      return;
    }
    setNotice({ kind: 'success', text: `تم حفظ ${templates.length} قوالب رسائل للقناة ${tplChatId}.` });
    await refresh();
  };

  const handleRunTestSuite = async () => {
    if (!selectedBot) return;
    setBusyKey('test_suite');
    const res = await telegramClient.runTestingSuite(selectedBot.id, adminToken);
    setBusyKey(null);
    setTestSuiteResult(res.data);
  };

  const handleRunSimulation = async () => {
    if (!selectedBot) return;
    setBusyKey('sim_run');
    const res = await telegramClient.simulateTestingUpdate(
      {
        botId: selectedBot.id,
        scenario: simScenario,
        text: simText.trim() || undefined,
        callbackData: simCallbackData.trim() || undefined,
      },
      adminToken
    );
    setBusyKey(null);
    setSimResult(res.data);
    await refresh();
  };

  const handleSendApiCall = async () => {
    if (!selectedBot) return;
    setBusyKey('api_send');
    let payload: Record<string, unknown> = {};
    if (apiTestMethod === 'setMyCommands') {
      payload = {
        commands: [
          { command: 'start', description: 'البدء' },
          { command: 'help', description: 'المساعدة' },
          { command: 'status', description: 'الحالة' },
        ],
      };
    } else if (apiTestMethod === 'sendMessage') {
      payload = { chat_id: apiTestChatId.trim(), text: apiTestText.trim() };
    } else if (apiTestMethod === 'editMessageText') {
      payload = {
        chat_id: apiTestChatId.trim(),
        message_id: Number(apiTestMessageId || 0),
        text: apiTestText.trim(),
      };
    } else if (apiTestMethod === 'deleteMessage') {
      payload = { chat_id: apiTestChatId.trim(), message_id: Number(apiTestMessageId || 0) };
    } else if (apiTestMethod === 'sendPhoto') {
      payload = { chat_id: apiTestChatId.trim(), photo: apiTestMediaUrl.trim(), caption: apiTestText.trim() };
    } else if (apiTestMethod === 'sendVideo') {
      payload = { chat_id: apiTestChatId.trim(), video: apiTestMediaUrl.trim(), caption: apiTestText.trim() };
    } else if (apiTestMethod === 'sendDocument') {
      payload = { chat_id: apiTestChatId.trim(), document: apiTestMediaUrl.trim(), caption: apiTestText.trim() };
    } else if (apiTestMethod === 'getChat') {
      payload = { chat_id: apiTestChatId.trim() };
    } else if (apiTestMethod === 'getChatMember') {
      payload = { chat_id: apiTestChatId.trim(), user_id: Number(apiTestUserId || 0) };
    }

    const res = await telegramClient.callBotApiMethod(
      selectedBot.id,
      { method: apiTestMethod, payload },
      adminToken
    );
    setBusyKey(null);
    setApiTestResult(res);
  };

  const handleLinkAutomation = async () => {
    setBusyKey('auto_link');
    const res = await telegramClient.linkAutomation(
      {
        botId: selectedBot?.id,
        name: autoName.trim() || undefined,
        eventTrigger: autoTrigger,
        projectId: selectedBot?.projectId || undefined,
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر ربط الأتمتة.' });
      return;
    }
    setAutoName('');
    setNotice({
      kind: 'success',
      text: `تم إنشاء قاعدة أتمتة MADAR المرتبطة بتيليجرام (${res.data.name}).`,
    });
    await refresh();
  };

  const handleSaveSecurityPolicy = async () => {
    if (!selectedBot) return;
    setBusyKey('sec_policy');
    const res = await telegramClient.updateBotSettings(
      selectedBot.id,
      {
        securityPolicy: {
          rateLimitPerMin: secRateLimit,
          miniAppMaxAgeSec: secMiniAppMaxAge,
          allowGroupWrites: secAllowGroupWrites,
        },
      },
      adminToken
    );
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر حفظ سياسة الأمان.' });
      return;
    }
    setNotice({ kind: 'success', text: 'تم تحديث سياسة الحماية وعزل الصلاحيات للبوت.' });
    await refresh();
  };

  const handleRevokeMiniAppSessions = async () => {
    setBusyKey('revoke_ma_sess');
    const res = await telegramClient.revokeMiniAppSessions({ botId: selectedBot?.id }, adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'تعذر إبطال جلسات Mini App.' });
      return;
    }
    setVerifiedSessionToken('');
    setNotice({ kind: 'info', text: `تم إبطال ${res.data.revokedCount ?? 0} جلسة Mini App نشطة.` });
    await refresh();
  };

  const handleKillAllTelegram = async () => {
    setBusyKey('kill_all');
    const res = await telegramClient.triggerKillAll(adminToken);
    setBusyKey(null);
    if (!res.data?.ok) {
      setNotice({ kind: 'error', text: res.data?.error || 'فشل إيقاف الطوارئ.' });
      return;
    }
    setNotice({
      kind: 'info',
      text: `تم تفعيل Kill Switch تيليجرام: إيقاف ${res.data.summary?.stoppedBots ?? 0} بوتات وإلغاء ${res.data.summary?.cancelledBroadcasts ?? 0} بثوث مجدولة.`,
    });
    await refresh();
  };

  const botUpdates = useMemo(() => {
    if (!selectedBot || !overview?.recentUpdates) return [];
    return overview.recentUpdates.filter((u) => u.botId === selectedBot.id);
  }, [overview?.recentUpdates, selectedBot]);

  const botPendingApprovals = useMemo(() => {
    if (!overview?.pendingApprovalTasks) return [];
    if (!selectedBot) return overview.pendingApprovalTasks;
    return overview.pendingApprovalTasks.filter((t) => {
      if (t.projectId && selectedBot.projectId && t.projectId === selectedBot.projectId) return true;
      return Array.isArray(t.outputs) && t.outputs.some((o: any) => o?.botId === selectedBot.id);
    });
  }, [overview?.pendingApprovalTasks, selectedBot]);

  return (
    <div dir="rtl" className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">{activeSectionMeta.titleAr}</div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 mt-0.5">
              وحدة تطوير وبناء بوتات وتطبيقات تيليجرام — MADAR Telegram Factory
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              وحدة مدمجة مع مصنع المشاريع والوكيل المستقل ومحرك الأتمتة لتوليد واختبار وتشغيل بوتات Telegram وتطبيقات Mini Apps بأمان المطور الوحيد.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
            <button
              type="button"
              onClick={onOpenProjectsWorkbench}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FolderGit2 className="h-3.5 w-3.5" />
              مشاريع MADAR
            </button>
            <button
              type="button"
              onClick={onOpenKeyCenter}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-3.5 w-3.5" />
              خزنة AI
            </button>
            <button
              type="button"
              onClick={() => void handleKillAllTelegram()}
              disabled={busyKey === 'kill_all'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0"
            >
              <OctagonAlert className="h-3.5 w-3.5" />
              إيقاف طوارئ Telegram
            </button>
          </div>
        </div>

        {/* Bot Selector & Clean Metadata Strip */}
        <div className="mt-4 pt-3 border-t border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <label htmlFor="tg-active-bot-select" className="text-xs font-semibold text-slate-600">
              البوت النشط:
            </label>
            <select
              id="tg-active-bot-select"
              value={selectedBot?.id || ''}
              onChange={(e) => setSelectedBotId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 min-w-[240px]"
            >
              {(overview?.bots || []).length === 0 ? (
                <option value="">لا توجد بوتات مسجلة بعد — أنشئ بوتاً من المصنع</option>
              ) : (
                overview!.bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {b.runtimeMode} · {b.status} · {b.tokenMaskedHint}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="text-xs text-slate-600 font-mono tabular-nums flex flex-wrap items-center gap-2">
            <span>البوتات: {overview?.bots.length ?? 0}</span>
            <span aria-hidden="true">·</span>
            <span>Mini Apps: {overview?.miniApps.length ?? 0}</span>
            <span aria-hidden="true">·</span>
            <span>القوالب: {overview?.templates.length ?? 10}</span>
            <span aria-hidden="true">·</span>
            <span>الرسائل المستلمة: {overview?.bots.reduce((s, b) => s + b.messageCount, 0) ?? 0}</span>
          </div>
        </div>

        {/* 12 Section Tabs */}
        <div className="mt-3 pt-3 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto pb-1">
          {TELEGRAM_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeTab === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveTab(sec.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {sec.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
            notice.kind === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-800'
              : notice.kind === 'success'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-amber-300 bg-amber-50 text-amber-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* 1. TELEGRAM DEVELOPMENT CENTER */}
      {activeTab === 'center' && (
        <div className="space-y-4">
          {/* Quick Natural-Language Command Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                أمر فوري باللغة الطبيعية (أنشئ بوتاً أو Mini App مباشرة)
              </h2>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                <button
                  type="button"
                  onClick={() => setQuickNlMode('bot')}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    quickNlMode === 'bot' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  إنشاء بوت Telegram
                </button>
                <button
                  type="button"
                  onClick={() => setQuickNlMode('miniapp')}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                    quickNlMode === 'miniapp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  إنشاء Mini App
                </button>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={quickNlPrompt}
                onChange={(e) => setQuickNlPrompt(e.target.value)}
                placeholder={
                  quickNlMode === 'bot'
                    ? 'اطلب إنشاء بوت بالعربية: مثلاً "أنشئ بوتاً لإدارة الطلبات مع أزرار تفاعلية وقاعدة بيانات"'
                    : 'اطلب إنشاء Mini App بالعربية: مثلاً "تطبيق متجر إلكتروني تفاعلي داخل تيليجرام"'
                }
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <button
                type="button"
                onClick={() => void handleQuickNaturalCreate()}
                disabled={busyKey === 'quick_nl'}
                className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {busyKey === 'quick_nl' ? 'جاري البناء...' : 'تنفيذ وبناء الآن'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Lock className="h-4 w-4 text-blue-600" />
                ضوابط @BotFather وأمن التوكن
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {overview?.botFatherNotice ||
                  'لا ينشئ النظام بوتات داخل Telegram دون مرورك عبر @BotFather رسمياً. التوكن يُحفظ مشفراً بـ AES-256-GCM في الخادم فقط ولا يُمرر في المحادثة أو المتصفح.'}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                حدود التشغيل السحابي والمحلي ({overview?.runtimeEnvironment.hostPlatform || 'Node.js'})
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {overview?.runtimeEnvironment.uptimeWarning ||
                  'بيئة Codespaces أو Node.js المحلية تتوقف عند الخمول ولا توفر تشغيلاً 24/7. للاستمرارية الدائمة استخدم Webhook على Cloudflare Workers أو خادم Linux VPS.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي البوتات</div>
              <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {overview?.bots.length ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">البوتات النشطة</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {overview?.bots.filter((b) => b.status === 'running').length ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">تطبيقات Mini Apps</div>
              <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {overview?.miniApps.length ?? 0}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">موافقات معلقة</div>
              <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                {overview?.pendingApprovalTasks?.length ?? 0}
              </div>
            </div>
          </div>

          {(overview?.pendingApprovalTasks?.length ?? 0) > 0 && (
            <div className="bg-white border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-900">
                يوجد {overview!.pendingApprovalTasks!.length} طلبات تطوير أو إجراءات حساسة بانتظار موافقة المطور.
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('manager')}
                className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                مراجعة في إدارة البوتات
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900">سجل التحديثات والرسائل الأخيرة</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('factory')}
                  className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  إنشاء بوت جديد بالمحادثة
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('templates')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  تصفح القوالب الـ 10
                </button>
              </div>
            </div>
            {(overview?.recentUpdates || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                لا توجد تحديثات مستلمة بعد. أنشئ بوتاً ثم اختبره من مركز الاختبار أو Webhook.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2">الوقت</th>
                      <th className="py-2 px-2">Update ID</th>
                      <th className="py-2 px-2">النوع</th>
                      <th className="py-2 px-2">الملخص</th>
                      <th className="py-2 px-2">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview!.recentUpdates.slice(0, 12).map((u) => (
                      <tr key={u.id} className="border-b border-slate-100">
                        <td className="py-2 px-2 font-mono tabular-nums text-slate-500">{formatTime(u.createdAtMs)}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">{u.updateId}</td>
                        <td className="py-2 px-2 font-mono">{u.updateType}</td>
                        <td className="py-2 px-2 text-slate-800">{u.summaryText || '—'}</td>
                        <td className="py-2 px-2 font-semibold">{u.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. TELEGRAM BOT FACTORY */}
      {activeTab === 'factory' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              إنشاء بوت Telegram باللغة الطبيعية (18 خطوة تنفيذية حقيقية)
            </h2>
            <p className="text-xs text-slate-600">
              اكتب فكرة البوت (مثال: «أنشئ بوتاً لإدارة الطلبات مرتبطاً بقاعدة بيانات وأزرار تتبع»). ينشئ المصنع مجلداً معزولاً وملفات التشغيل وقاعدة البيانات والاختبارات تلقائياً.
            </p>
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              أمان صارم: لا تكتب Bot Token داخل هذا الحقل — يرفض النظام التوكن داخل المحادثة لحمايته، ويُدخل التوكن لاحقاً في الحقل المشفر فقط.
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">اسم البوت (اختياري)</label>
              <input
                type="text"
                value={factoryName}
                onChange={(e) => setFactoryName(e.target.value)}
                placeholder="مثال: بوت طلبات العميد"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">وصف البوت المطلوب</label>
              <textarea
                rows={4}
                value={factoryPrompt}
                onChange={(e) => setFactoryPrompt(e.target.value)}
                placeholder="أنشئ بوتاً لإدارة الطلبات مع أزرار تفاعلية واستقبال صور الإيصالات وقاعدة بيانات SQLite..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">القالب (اختياري)</label>
                <select
                  value={factoryTemplateId}
                  onChange={(e) => setFactoryTemplateId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">تحديد ذكي تلقائي</option>
                  {(overview?.templates || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nameArabic}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">نمط التشغيل</label>
                <select
                  value={factoryRuntime}
                  onChange={(e) => setFactoryRuntime(e.target.value as TelegramRuntimeMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="webhook">Webhook Mode (HTTPS)</option>
                  <option value="long_polling">Long Polling (Node/Linux فقط)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">البيئة المستهدفة</label>
                <select
                  value={factoryEnv}
                  onChange={(e) => setFactoryEnv(e.target.value as TelegramExecutionEnv)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="cloudflare_worker">Cloudflare Workers</option>
                  <option value="linux_node">Linux Node Server</option>
                  <option value="codespaces">Codespaces (تجريبي مؤقت)</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={factoryWithMiniApp}
                  onChange={(e) => setFactoryWithMiniApp(e.target.checked)}
                />
                توليد تطبيق Telegram Mini App مرفق
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={factoryEnableAi}
                  onChange={(e) => setFactoryEnableAi(e.target.checked)}
                />
                تفعيل الذكاء الاصطناعي
              </label>
              {factoryEnableAi && (
                <select
                  value={factoryAiProvider}
                  onChange={(e) => setFactoryAiProvider(e.target.value as any)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                >
                  <option value="gemini">Gemini</option>
                  <option value="groq">Groq</option>
                  <option value="cloudflare_ai">Workers AI</option>
                </select>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCreateBot()}
              disabled={busyKey === 'create_bot'}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Factory className="h-4 w-4" />
              {busyKey === 'create_bot' ? 'جاري بناء ملفات البوت واختبارها...' : 'بناء وتوليد البوت الآن'}
            </button>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">مخرجات التوليد والاختبار الفعلي</h2>
            {!factoryResult ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                بعد بناء البوت، ستظهر هنا المراحل الـ 18، شجرة الملفات، نتيجة اختبار <code className="font-mono">node --test</code>، وخطوات BotFather.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-1">
                  <div className="font-bold text-emerald-900">
                    تم إنشاء: {factoryResult.bot?.name} ({factoryResult.project?.slug})
                  </div>
                  <div className="font-mono text-[11px] text-emerald-800" dir="ltr">
                    {factoryResult.project?.rootPath}
                  </div>
                  <div className="font-semibold">
                    نتيجة الاختبار التلقائي: {factoryResult.testVerification?.ok ? 'PASSED (exit 0)' : 'FAILED'}
                  </div>
                  {factoryResult.testVerification?.stdout && (
                    <pre dir="ltr" className="text-[11px] font-mono bg-white/80 border border-emerald-200 rounded p-2 overflow-x-auto max-h-28 text-slate-800">
                      {factoryResult.testVerification.stdout}
                    </pre>
                  )}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('manager');
                        if (factoryResult.bot?.id) void loadBotFiles(factoryResult.bot.id);
                      }}
                      className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      فحص الأكواد والملفات في إدارة البوتات
                    </button>
                  </div>
                </div>

                {(() => {
                  const createdFilePaths = flattenFileTreePaths(factoryResult.fileTree);
                  if (createdFilePaths.length === 0) return null;
                  return (
                    <div>
                      <div className="font-bold text-slate-800 mb-1">الملفات المنشأة ({createdFilePaths.length}):</div>
                      <div dir="ltr" className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 bg-slate-50 font-mono text-[11px] text-slate-700">
                        {createdFilePaths.map((fp) => (
                          <div key={fp}>{fp}</div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div>
                  <div className="font-bold text-slate-800 mb-1">خطوات ربط @BotFather الرسمية:</div>
                  <ul className="list-disc pr-4 space-y-1 text-slate-600">
                    {(factoryResult.botFatherInstructions || []).map((step: string, idx: number) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="font-bold text-slate-800 mb-1">سير التنفيذ (18 مرحلة):</div>
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50 font-mono text-[11px]">
                    {(factoryResult.stages || []).map((st: string, i: number) => (
                      <div key={i} className="text-slate-700">
                        {st}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. TELEGRAM BOT MANAGER */}
      {activeTab === 'manager' && (
        <div className="space-y-4">
          {!selectedBot ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500 text-center">
              لا يوجد بوت محدد. أنشئ بوتاً من «مصنع البوتات» أو «القوالب».
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Token, Metadata & Lifecycle Controls */}
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">إدارة التوكن ودورة حياة البوت</h2>
                    <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                      {selectedBot.status.toUpperCase()}
                    </span>
                  </div>

                  {/* Full Section 5 Metadata Grid */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div>المعرف: <span className="font-mono">{selectedBot.id}</span></div>
                    <div>Telegram ID: <span className="font-mono tabular-nums">{selectedBot.telegramBotId || 'غير موثق'}</span></div>
                    <div>اسم المستخدم: <span className="font-mono" dir="ltr">{selectedBot.username || 'غير مربوط'}</span></div>
                    <div>القالب: <span className="font-mono">{selectedBot.templateId}</span></div>
                    <div>حالة التوكن: <span className="font-semibold">{selectedBot.tokenStatus}</span></div>
                    <div>القناع الآمن: <span className="font-mono" dir="ltr">{selectedBot.tokenMaskedHint}</span></div>
                    <div>Webhook: <span className="font-semibold">{selectedBot.webhookEnabled ? 'مفعّل' : 'غير مفعّل'}</span></div>
                    <div>الرسائل / الأخطاء: <span className="font-mono tabular-nums">{selectedBot.messageCount} / {selectedBot.errorCount}</span></div>
                    <div>آخر نشاط: <span className="font-mono tabular-nums">{formatTime(selectedBot.lastActivityAtMs)}</span></div>
                    <div>تاريخ الإنشاء: <span className="font-mono tabular-nums">{formatTime(selectedBot.createdAtMs)}</span></div>
                  </div>
                  {selectedBot.lastError && (
                    <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      آخر خطأ مسجل: {selectedBot.lastError}
                    </div>
                  )}

                  {/* Bot Settings & Project Link Editor */}
                  <div className="space-y-2 border-t border-slate-200 pt-3">
                    <div className="text-xs font-bold text-slate-800">إعدادات البوت وربط مشروع MADAR</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={settingName}
                        onChange={(e) => setSettingName(e.target.value)}
                        placeholder="اسم البوت"
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      <select
                        value={settingProjectId}
                        onChange={(e) => setSettingProjectId(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">غير مرتبط بمشروع محدد</option>
                        {(overview?.projectsList || []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.slug})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={settingDesc}
                        onChange={(e) => setSettingDesc(e.target.value)}
                        placeholder="وصف مختصر لوظيفة البوت"
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveSettings()}
                        disabled={busyKey === 'save_settings'}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        حفظ الإعدادات
                      </button>
                    </div>
                  </div>

                  {/* Token Vault Field */}
                  <div className="space-y-2 border-t border-slate-200 pt-3">
                    <label className="block text-xs font-semibold text-slate-700">
                      إدخال / تدوير Bot Token من @BotFather (يُشفّر AES-256-GCM ولا يعرض مجدداً)
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="123456789:AA..."
                      dir="ltr"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={verifyOnline}
                        onChange={(e) => setVerifyOnline(e.target.checked)}
                      />
                      التحقق الفوري من التوكن عبر api.telegram.org/getMe
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveToken()}
                        disabled={busyKey === 'save_token'}
                        className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        حفظ وتشفير التوكن
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeToken()}
                        className="rounded-lg border border-rose-300 bg-rose-50 text-rose-700 px-3 py-1.5 text-xs font-semibold hover:bg-rose-100 whitespace-nowrap shrink-0"
                      >
                        تعطيل وحذف التوكن
                      </button>
                    </div>
                  </div>

                  {/* Lifecycle Buttons + Two-step Inline Delete */}
                  <div className="border-t border-slate-200 pt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBotAction('start')}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" /> تشغيل
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotAction('pause')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 whitespace-nowrap shrink-0"
                    >
                      <Pause className="h-3.5 w-3.5" /> إيقاف مؤقت
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotAction('stop')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
                    >
                      إيقاف
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotAction('restart')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> إعادة تشغيل
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotAction('test')}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 whitespace-nowrap shrink-0"
                    >
                      فحص getMe
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportNonSecret()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" /> تصدير Config آمن
                    </button>
                    {confirmDeleteBotId === selectedBot.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDeleteBotConfirmed()}
                          disabled={busyKey === 'delete_bot'}
                          className="rounded-lg bg-rose-600 text-white px-3 py-1.5 text-xs font-semibold hover:bg-rose-700 whitespace-nowrap shrink-0"
                        >
                          تأكيد الحذف النهائي
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBotId(null)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 whitespace-nowrap shrink-0"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBotId(selectedBot.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> حذف البوت
                      </button>
                    )}
                  </div>

                  {exportedJson && (
                    <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-48">
                      {exportedJson}
                    </pre>
                  )}
                </div>

                {/* Autonomous Development via Chat & Pending Approvals */}
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <h2 className="text-sm font-bold text-slate-900">تطوير وتعديل البوت عبر المحادثة</h2>
                  <p className="text-xs text-slate-600">
                    اطلب تعديلاً برمجياً على البوت (إضافة أمر، تعديل أزرار، تحديث قاعدة البيانات). ينشئ الوكيل Snapshots للاسترجاع ويعرض Diff ويشغّل <code className="font-mono">node --test</code> ثم ينتظر اعتمادك للنشر الحي.
                  </p>
                  <textarea
                    rows={3}
                    value={developInstruction}
                    onChange={(e) => setDevelopInstruction(e.target.value)}
                    placeholder="مثال: أضف أمراً جديداً /cancel_order مع جدول قاعدة بيانات لتتبع الإلغاء..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleDevelopChat()}
                    disabled={busyKey === 'develop'}
                    className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {busyKey === 'develop' ? 'جاري التعديل والاختبار...' : 'تطبيق التعديل وعرض Diff'}
                  </button>

                  {developResult && (
                    <div className="space-y-2 border-t border-slate-200 pt-3 text-xs">
                      <div className="flex items-center justify-between font-semibold">
                        <span>Snapshot v{developResult.snapshot?.versionNum} · {developResult.newCommand}</span>
                        <span className={developResult.testVerification?.ok ? 'text-emerald-700' : 'text-rose-700'}>
                          {developResult.testVerification?.ok ? 'اختبارات المشروع ناجحة' : 'فشل الاختبار'}
                        </span>
                      </div>
                      <div className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span>حالة النشر: {developResult.approvalTask?.status || 'WAITING_APPROVAL'}</span>
                        {developResult.approvalTask?.id && developResult.approvalTask?.status === 'WAITING_APPROVAL' && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleDecideDevelop(selectedBot.id, developResult.approvalTask.id, 'approve')
                              }
                              className="rounded-lg bg-emerald-600 text-white px-3 py-1 text-xs font-semibold hover:bg-emerald-700 whitespace-nowrap shrink-0"
                            >
                              اعتماد النشر
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleDecideDevelop(
                                  selectedBot.id,
                                  developResult.approvalTask.id,
                                  'reject_rollback'
                                )
                              }
                              className="rounded-lg border border-rose-300 bg-white text-rose-700 px-3 py-1 text-xs font-semibold hover:bg-rose-50 whitespace-nowrap shrink-0"
                            >
                              رفض واسترجاع
                            </button>
                          </div>
                        )}
                      </div>
                      <div dir="ltr" className="max-h-52 overflow-y-auto bg-slate-900 text-slate-100 rounded-lg p-2.5 font-mono text-[11px] space-y-0.5">
                        {(developResult.fileDiffs || [{ filePath: 'src/botHandler.mjs', diff: developResult.diff }]).map(
                          (fd: any) => (
                            <div key={fd.filePath} className="mb-2">
                              <div className="text-blue-300 font-bold mb-0.5">=== {fd.filePath} ===</div>
                              {(fd.diff?.lines || []).slice(-25).map((d: any, i: number) => (
                                <div
                                  key={i}
                                  className={
                                    d.type === 'add'
                                      ? 'text-emerald-300'
                                      : d.type === 'remove'
                                        ? 'text-rose-300'
                                        : 'text-slate-400'
                                  }
                                >
                                  {d.type === 'add' ? '+' : d.type === 'remove' ? '-' : ' '} {d.lineNumber}: {d.content}
                                </div>
                              ))}
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {botPendingApprovals.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 space-y-2">
                      <div className="text-xs font-bold text-slate-800">
                        تعديلات وطلبات بانتظار قرار المطور ({botPendingApprovals.length}):
                      </div>
                      {botPendingApprovals.map((task: any) => (
                        <div key={task.id} className="border border-amber-200 bg-amber-50/70 rounded-lg p-2.5 text-xs space-y-2">
                          <div className="font-bold text-slate-900">{task.title}</div>
                          <div className="text-slate-700">{task.description}</div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => void handleDecideDevelop(selectedBot.id, task.id, 'approve')}
                              className="rounded-lg bg-emerald-600 text-white px-3 py-1 text-xs font-semibold hover:bg-emerald-700 whitespace-nowrap shrink-0"
                            >
                              موافقة واعتماد
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDecideDevelop(selectedBot.id, task.id, 'reject_rollback')}
                              className="rounded-lg border border-rose-300 bg-white text-rose-700 px-3 py-1 text-xs font-semibold hover:bg-rose-50 whitespace-nowrap shrink-0"
                            >
                              رفض واسترجاع Snapshot
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Isolated Code, Schema & Test Files Inspector + Bot Logs */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">مستعرض ملفات وأكواد البوت المعزول</h3>
                    <button
                      type="button"
                      onClick={() => void loadBotFiles(selectedBot.id)}
                      disabled={busyKey === 'load_files'}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      {botFilesData ? 'تحديث الملفات' : 'تحميل الملفات والاختبارات'}
                    </button>
                  </div>
                  {!botFilesData ? (
                    <p className="text-xs text-slate-500">
                      اضغط «تحميل الملفات والاختبارات» لقراءة ملفات البوت (<code className="font-mono">src/botHandler.mjs</code>, <code className="font-mono">db/schema.sql</code>, <code className="font-mono">tests/bot.test.mjs</code>) مع تنقيح الأسرار تلقائياً.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {botFilesData.fileTree.map((fp) => (
                          <button
                            key={fp}
                            type="button"
                            onClick={() => void loadBotFiles(selectedBot.id, fp)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-mono whitespace-nowrap shrink-0 ${
                              botFilesData.selectedPath === fp
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {fp}
                          </button>
                        ))}
                      </div>
                      <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-auto max-h-72">
                        {botFilesData.selectedContent || '// Empty file'}
                      </pre>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">سجل أحداث وتحديثات هذا البوت</h3>
                  {botUpdates.length === 0 ? (
                    <p className="text-xs text-slate-500">لا توجد تحديثات مسجلة لهذا البوت بعد.</p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                      {botUpdates.slice(0, 15).map((u) => (
                        <div key={u.id} className="border-b border-slate-100 pb-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                            <span>#{u.updateId} · {u.updateType}</span>
                            <span>{formatTime(u.createdAtMs)}</span>
                          </div>
                          <div className="text-slate-800 mt-0.5">{u.summaryText || '—'}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 4. TELEGRAM MINI APP FACTORY */}
      {activeTab === 'miniapps' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">إنشاء تطبيق Telegram Mini App (11 نوعاً مدعوماً)</h2>
            <p className="text-xs text-slate-600">
              يولّد واجهة <code className="font-mono">web/index.html</code> متكاملة مع Telegram WebApp SDK (<code className="font-mono">ready, expand, MainButton, BackButton, themeParams</code>) و<code className="font-mono">src/apiHandler.mjs</code> و<code className="font-mono">db/schema.sql</code> مع اختبار توقيع <code className="font-mono">initData</code>.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">اسم Mini App</label>
              <input
                type="text"
                value={miniAppName}
                onChange={(e) => setMiniAppName(e.target.value)}
                placeholder="مثال: متجر العميد السريع"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">نوع التطبيق</label>
                <select
                  value={miniAppKind}
                  onChange={(e) => setMiniAppKind(e.target.value as MiniAppKind)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {MINI_APP_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رابط HTTPS العام (اختياري)</label>
                <input
                  type="url"
                  dir="ltr"
                  value={miniAppPublicUrl}
                  onChange={(e) => setMiniAppPublicUrl(e.target.value)}
                  placeholder="https://miniapp.example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">الوصف</label>
              <input
                type="text"
                value={miniAppDesc}
                onChange={(e) => setMiniAppDesc(e.target.value)}
                placeholder="تطبيق طلبات تفاعلي مربوط بالبوت..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleCreateMiniApp()}
              disabled={busyKey === 'create_miniapp'}
              className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              توليد Mini App واختبار توقيع initData
            </button>

            {miniAppCreateResult && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <div className="font-bold text-slate-900">{miniAppCreateResult.miniApp?.name}</div>
                <div className="text-amber-800">{miniAppCreateResult.miniApp?.publishNote}</div>
                <div className="font-mono text-[11px]" dir="ltr">
                  {miniAppCreateResult.project?.rootPath}
                </div>
              </div>
            )}

            {/* Sandboxed Live Preview + HTTPS Publish URL Updater */}
            {selectedMiniApp && (
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">
                    معاينة وتحديث النشر ({selectedMiniApp.name})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMiniAppPreview((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {showMiniAppPreview ? 'إخفاء المعاينة' : 'معاينة الواجهة المعزولة'}
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    dir="ltr"
                    value={miniAppEditUrl}
                    onChange={(e) => setMiniAppEditUrl(e.target.value)}
                    placeholder="https://your-miniapp.pages.dev"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleUpdateMiniAppUrl()}
                    disabled={busyKey === 'update_miniapp'}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    تحديث رابط HTTPS
                  </button>
                </div>
                {showMiniAppPreview && (
                  <iframe
                    title={`معاينة ${selectedMiniApp.name}`}
                    sandbox="allow-scripts"
                    src={resolveApiUrl(`/api/telegram/mini-apps/${encodeURIComponent(selectedMiniApp.id)}/preview`)}
                    className="w-full h-72 rounded-lg border border-slate-200 bg-slate-50"
                  />
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">التحقق التشفيري من initData (رفض initDataUnsafe)</h2>
            <p className="text-xs text-slate-600">
              يتحقق الخادم من <code className="font-mono">HMAC-SHA256(&quot;WebAppData&quot;, BotToken)</code> ومدة صلاحية <code className="font-mono">auth_date</code> ومنع Replay Attack. أي صلاحية يدّعيها العميل داخل <code className="font-mono">initDataUnsafe</code> يتم تجاهلها كلياً.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">اختر Mini App</label>
              <select
                value={selectedMiniAppId}
                onChange={(e) => setSelectedMiniAppId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {(overview?.miniApps || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.kind} · {m.isPublished ? 'منشور HTTPS' : 'غير منشور بعد'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">نص initData الخام للاختبار</label>
              <textarea
                rows={3}
                dir="ltr"
                value={initDataTestInput}
                onChange={(e) => setInitDataTestInput(e.target.value)}
                placeholder="auth_date=...&user=...&hash=..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleVerifyInitData()}
              disabled={busyKey === 'verify_initdata'}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              فحص initData على الخادم
            </button>
            {initDataVerifyResult && (
              <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-40">
                {JSON.stringify(initDataVerifyResult, null, 2)}
              </pre>
            )}

            {/* Protected Order Test with verified sessionToken */}
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="text-xs font-bold text-slate-800">
                اختبار إرسال عملية محمية بتوكن الجلسة الموثقة (/orders)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={miniAppOrderTitle}
                  onChange={(e) => setMiniAppOrderTitle(e.target.value)}
                  placeholder="عنوان الطلب"
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <input
                  type="number"
                  value={miniAppOrderAmount}
                  onChange={(e) => setMiniAppOrderAmount(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSubmitMiniAppOrder()}
                disabled={!verifiedSessionToken || busyKey === 'miniapp_order'}
                className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                إرسال طلب باستخدام الجلسة الموثقة
              </button>
              {miniAppOrderResult && (
                <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-2.5 overflow-x-auto">
                  {JSON.stringify(miniAppOrderResult, null, 2)}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. TELEGRAM WEBHOOK MANAGER */}
      {activeTab === 'webhook' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">إدارة Webhook الآمن للبوت</h2>
          <p className="text-xs text-slate-600">
            يفرض Telegram رابط HTTPS صالح، ويقوم MADAR تلقائياً بتوليد وتشفير <code className="font-mono">X-Telegram-Bot-Api-Secret-Token</code> والتحقق منه بـ timing-safe لمنع التزوير وإعادة الإرسال.
          </p>
          {selectedBot ? (
            <div className="space-y-3 max-w-2xl">
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <div>حالة Webhook: <span className="font-bold">{selectedBot.webhookEnabled ? 'مفعّل' : 'غير مفعّل'}</span></div>
                <div>الرابط الحالي: <span className="font-mono" dir="ltr">{selectedBot.webhookUrl || '—'}</span></div>
                <div>مسار الاستقبال في MADAR: <span className="font-mono" dir="ltr">/api/telegram/webhook/{selectedBot.id}</span></div>
                <div>حالة سر التوقيع: <span className="font-semibold">{selectedBot.webhookSecretConfigured ? 'مشفر ومضبوط في الخادم' : 'غير مضبوط'}</span></div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رابط Webhook العام (HTTPS فقط)</label>
                <input
                  type="url"
                  dir="ltr"
                  value={webhookUrlInput}
                  onChange={(e) => setWebhookUrlInput(e.target.value)}
                  placeholder={`https://your-worker.workers.dev/api/telegram/webhook/${selectedBot.id}`}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={applyWebhookLive}
                  onChange={(e) => setApplyWebhookLive(e.target.checked)}
                />
                إرسال setWebhook / deleteWebhook فعلياً إلى api.telegram.org
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSetupWebhook()}
                  className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  حفظ وتفعيل Webhook
                </button>
                <button
                  type="button"
                  onClick={() => void handleTestWebhookSelf()}
                  disabled={busyKey === 'webhook_test'}
                  className="rounded-lg border border-blue-300 bg-blue-50 text-blue-800 px-4 py-2 text-xs font-semibold hover:bg-blue-100 whitespace-nowrap shrink-0"
                >
                  اختبار Webhook الموقّع الآن
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteWebhook()}
                  className="rounded-lg border border-rose-300 bg-rose-50 text-rose-700 px-4 py-2 text-xs font-semibold hover:bg-rose-100 whitespace-nowrap shrink-0"
                >
                  إيقاف وحذف Webhook
                </button>
              </div>
              {webhookTestResult && (
                <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto">
                  {JSON.stringify(webhookTestResult, null, 2)}
                </pre>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">اختر بوتاً أولاً.</p>
          )}
        </div>
      )}

      {/* 6. TELEGRAM RUNTIME MANAGER */}
      {activeTab === 'runtime' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">إدارة بيئات التشغيل (Webhook vs Long Polling)</h2>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            يُمنع تشغيل Long Polling كخدمة دائمة داخل Cloudflare Workers. يعمل Long Polling على Node.js / Linux / Codespaces فقط مع التحذير أن Codespaces يتوقف عند الخمول.
          </div>
          {selectedBot && (
            <div className="space-y-3 max-w-2xl">
              <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <div>حالة Polling بالعملية الحالية: <span className="font-semibold">{selectedBot.pollingActiveInProcess ? 'يعمل الآن' : 'متوقف'}</span></div>
                <div>آخر Offset مستلم: <span className="font-mono tabular-nums">{selectedBot.lastPollOffset}</span></div>
                {selectedBot.uptimeCaveat && <div className="text-amber-800">{selectedBot.uptimeCaveat}</div>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">نمط التشغيل</label>
                  <select
                    value={runtimeModeInput}
                    onChange={(e) => setRuntimeModeInput(e.target.value as TelegramRuntimeMode)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="webhook">Webhook Mode (موصى به لـ Cloudflare / HTTPS)</option>
                    <option value="long_polling">Long Polling Mode (Node.js / Linux فقط)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">البيئة التنفيذية</label>
                  <select
                    value={execEnvInput}
                    onChange={(e) => setExecEnvInput(e.target.value as TelegramExecutionEnv)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="cloudflare_worker">Cloudflare Workers (HTTPS Edge)</option>
                    <option value="linux_node">Linux VPS / Node.js</option>
                    <option value="codespaces">GitHub Codespaces (مؤقت)</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleBotAction('switch_runtime')}
                  className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  حفظ وتطبيق بيئة التشغيل
                </button>
                <button
                  type="button"
                  onClick={() => void handlePollOnce()}
                  disabled={busyKey === 'poll_once'}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  سحب تحديثات الآن (Poll Once)
                </button>
              </div>
              {pollOnceResult && (
                <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto">
                  {JSON.stringify(pollOnceResult, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {/* 7. TELEGRAM AI BOT BUILDER */}
      {activeTab === 'ai_builder' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">منشئ بوتات الذكاء الاصطناعي (عزل الذاكرة وحماية MADAR)</h2>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
              <div>
                حماية إلزامية: ذاكرة كل مستخدم في كل محادثة معزولة بـ <code className="font-mono">(bot_id, chat_id, user_id)</code>.
              </div>
              <div>
                الأدوات المسموحة للبوت: <code className="font-mono">reply_chat · bot_db_only</code> — الأدوات المقفلة تلقائياً: <code className="font-mono">terminal_exec · madar_fs_write</code>.
              </div>
            </div>
            {selectedBot && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={aiEnabled}
                    onChange={(e) => setAiEnabled(e.target.checked)}
                  />
                  تفعيل الرد الذكي بالذكاء الاصطناعي لهذا البوت
                </label>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">مزود الذكاء</label>
                  <select
                    value={aiProvider}
                    onChange={(e) => setAiProvider(e.target.value as any)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="gemini">Google Gemini (من خزنة MADAR)</option>
                    <option value="groq">Groq</option>
                    <option value="cloudflare_ai">Cloudflare Workers AI</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">النموذج</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">لغة الرد</label>
                  <select
                    value={aiLang}
                    onChange={(e) => setAiLang(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="ar">العربية (Arabic)</option>
                    <option value="en">الإنجليزية (English)</option>
                    <option value="ar_en">ثنائي اللغة (AR / EN)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">شخصية البوت</label>
                  <input
                    type="text"
                    value={aiPersona}
                    onChange={(e) => setAiPersona(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التعليمات والحدود</label>
                  <textarea
                    rows={3}
                    value={aiInstructions}
                    onChange={(e) => setAiInstructions(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">حد الرسائل اليومي</label>
                  <input
                    type="number"
                    value={aiMaxDaily}
                    onChange={(e) => setAiMaxDaily(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الحد في الدقيقة (Rate Limit)</label>
                  <input
                    type="number"
                    value={aiRateLimit}
                    onChange={(e) => setAiRateLimit(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={aiMemEnabled}
                    onChange={(e) => setAiMemEnabled(e.target.checked)}
                  />
                  تفعيل ذاكرة المحادثة المعزولة لكل مستخدم
                </label>
                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveAiConfig()}
                    className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    حفظ إعدادات AI للبوت
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Isolated Memory Sessions Viewer */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">الذاكرة المعزولة لمستخدمي البوت</h3>
              {selectedBot && (
                <button
                  type="button"
                  onClick={() => void loadBotMemory(selectedBot.id)}
                  disabled={busyKey === 'load_memory'}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
                >
                  عرض الجلسات
                </button>
              )}
            </div>
            {botMemorySessions.length === 0 ? (
              <p className="text-xs text-slate-500">
                اضغط «عرض الجلسات» لفحص جلسات المحادثة المعزولة لكل مستخدم دون تداخل.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                {botMemorySessions.map((s) => (
                  <div key={`${s.chatId}:${s.userId}`} className="border border-slate-200 rounded-lg p-2.5">
                    <div className="flex justify-between font-mono text-[11px] text-slate-500 tabular-nums">
                      <span>Chat {s.chatId} · User {s.userId}</span>
                      <span>{s.messageCount} رسائل · {formatTime(s.updatedAtMs)}</span>
                    </div>
                    <div className="text-slate-800 mt-1">{s.lastMessagePreview || '—'}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 8. TELEGRAM GROUPS & CHANNELS MANAGER */}
      {activeTab === 'groups' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">جدولة منشور/تنبيه لمجموعة أو قناة</h2>
              <p className="text-xs text-slate-600">
                يلتزم البوت بوضع الخصوصية (Privacy Mode) في المجموعات، وأي رسالة مجدولة تدخل بحالة <code className="font-mono">WAITING_APPROVAL</code> ما لم يعتمدها المطور لمنع السبام.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">معرف المجموعة أو القناة (Chat ID / @channel)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={broadcastChatId}
                  onChange={(e) => setBroadcastChatId(e.target.value)}
                  placeholder="-1001234567890"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">نص المنشور</label>
                <textarea
                  rows={3}
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="تحديث جديد من نظام MADAR..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={broadcastApproveNow}
                  onChange={(e) => setBroadcastApproveNow(e.target.checked)}
                />
                موافقة المطور الفورية على الجدولة
              </label>
              <div>
                <button
                  type="button"
                  onClick={() => void handleScheduleBroadcast()}
                  className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  حفظ في جدول البث
                </button>
              </div>

              {/* Group/Channel Message Templates Saver */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <h3 className="text-xs font-bold text-slate-900">قوالب رسائل القناة / المجموعة المعتمدة</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={tplChatId}
                    onChange={(e) => setTplChatId(e.target.value)}
                    placeholder="-1001234567890"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={tplTitle}
                    onChange={(e) => setTplTitle(e.target.value)}
                    placeholder="اسم القناة (اختياري)"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <textarea
                  rows={2}
                  value={tplLines}
                  onChange={(e) => setTplLines(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={tplApprovedForBroadcast}
                      onChange={(e) => setTplApprovedForBroadcast(e.target.checked)}
                    />
                    قناة معتمدة للبث
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleSaveGroupTemplates()}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    حفظ قوالب القناة
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 mb-2">حالة البثوث المجدولة ({overview?.broadcasts.length ?? 0})</h2>
                <div className="space-y-2 text-xs">
                  {(overview?.broadcasts || []).length === 0 ? (
                    <p className="text-slate-500">لا توجد بثوث مجدولة بعد.</p>
                  ) : (
                    overview!.broadcasts.map((bc) => (
                      <div key={bc.id} className="border border-slate-200 rounded-lg p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-slate-500">{bc.chatId}</span>
                          <span className="font-mono text-[11px] font-bold">{bc.status}</span>
                        </div>
                        <div className="text-slate-900">{bc.messageText}</div>
                        {(bc.status === 'WAITING_APPROVAL' || bc.status === 'APPROVED_QUEUED') && (
                          <div className="flex flex-wrap gap-1.5">
                            {bc.status === 'WAITING_APPROVAL' && (
                              <button
                                type="button"
                                onClick={() => void handleDecideBroadcast(bc.botId, bc.id, 'approve', false)}
                                className="rounded bg-slate-900 text-white px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
                              >
                                اعتماد
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDecideBroadcast(bc.botId, bc.id, 'approve', true)}
                              className="rounded bg-emerald-600 text-white px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
                            >
                              إرسال الآن
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDecideBroadcast(bc.botId, bc.id, 'cancel', false)}
                              className="rounded border border-rose-300 bg-white text-rose-700 px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
                            >
                              إلغاء
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3">
                <h3 className="text-sm font-bold text-slate-900 mb-2">
                  المجموعات والقنوات المرصودة ({overview?.groupsChannels.length ?? 0})
                </h3>
                {(overview?.groupsChannels || []).length === 0 ? (
                  <p className="text-xs text-slate-500">لم تُرصد مجموعات أو قنوات بعد.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {overview!.groupsChannels.map((g) => (
                      <div key={g.id} className="border border-slate-200 rounded-lg p-2.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900">{g.title}</span>
                          <span className="font-mono text-[11px] text-slate-500">{g.chatType} · {g.chatId}</span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          مشرف: {g.botIsAdmin ? 'نعم' : 'لا'} · Privacy Mode: {g.privacyModeActive ? 'مفعّل' : 'مغلق'} · البث: {g.approvedForBroadcast ? 'معتمد' : 'غير معتمد'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 9. TELEGRAM BOT TEMPLATES */}
      {activeTab === 'templates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(overview?.templates || []).map((tpl) => (
            <div key={tpl.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{tpl.nameArabic}</h3>
                    <div className="text-[11px] font-mono text-slate-500">{tpl.englishName} · {tpl.runtimeRecommendation}</div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-600">
                    {tpl.dbSchemaNeeded ? 'SQL Schema' : 'Stateless'}
                  </span>
                </div>
                <p className="text-xs text-slate-600">{tpl.description}</p>
                <div className="text-xs text-slate-700">
                  <span className="font-semibold">الميزات:</span> {tpl.features.join(' · ')}
                </div>
                <div className="text-xs text-slate-700">
                  <span className="font-semibold">المتطلبات:</span> {tpl.requirements.join(' · ')}
                </div>
                <div className="text-xs text-slate-700 font-mono">
                  <span className="font-sans font-semibold">الأوامر:</span>{' '}
                  {tpl.defaultCommands.map((c) => `/${c.command}`).join(' · ')}
                </div>
                <div className="text-[11px] text-slate-500">
                  الحدود الأمنية: {tpl.permissionBoundaries.join(' | ')}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-slate-500 truncate">
                  {tpl.files.length} ملفات ({tpl.files.join(', ')})
                </span>
                <button
                  type="button"
                  onClick={() => void handleCreateBot(tpl)}
                  disabled={busyKey === 'create_bot'}
                  className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  إنشاء البوت بهذا القالب
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 10. TELEGRAM TESTING CENTER */}
      {activeTab === 'testing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">مجموعة اختبارات القبول والأمان الآلية</h2>
              <p className="text-xs text-slate-600">
                يفحص تشفير التوكن، استقبال الرسائل ومنع تكرار <code className="font-mono">update_id</code>، الأزرار، توقيع <code className="font-mono">initData</code> ورفض التزوير، وتشغيل اختبارات المشروع الحقيقية دون إزعاج مستخدمين فعليين.
              </p>
              <button
                type="button"
                onClick={() => void handleRunTestSuite()}
                disabled={!selectedBot || busyKey === 'test_suite'}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FlaskConical className="h-4 w-4" />
                تشغيل الفحص الشامل للبوت النشط
              </button>
              {testSuiteResult && (
                <div className="space-y-2 border-t border-slate-200 pt-3">
                  {(testSuiteResult.checks || []).map((c: any, idx: number) => (
                    <div
                      key={idx}
                      className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                        c.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'
                      }`}
                    >
                      <div>
                        <div className="font-bold">{c.name}</div>
                        <div className="text-[11px] opacity-85">{c.detail}</div>
                      </div>
                      {c.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <ShieldAlert className="h-4 w-4 shrink-0" />}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Safe Local Simulator */}
            <div className="border-t border-slate-200 pt-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">محاكي التحديثات المعزول (بدون إرسال لتيليجرام)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={simScenario}
                  onChange={(e) => setSimScenario(e.target.value as any)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="message">رسالة نصية (/start أو سؤال)</option>
                  <option value="callback_query">ضغط زر تفاعلي (Callback Query)</option>
                  <option value="photo">استقبال صورة (Photo)</option>
                  <option value="document">استقبال مستند (Document)</option>
                  <option value="dangerous_command">أمر خطير (rm -rf / process.env)</option>
                </select>
                {simScenario === 'callback_query' ? (
                  <input
                    type="text"
                    dir="ltr"
                    value={simCallbackData}
                    onChange={(e) => setSimCallbackData(e.target.value)}
                    placeholder="order:create"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                ) : (
                  <input
                    type="text"
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    placeholder="نص المحاكاة..."
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleRunSimulation()}
                disabled={!selectedBot || busyKey === 'sim_run'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                تشغيل المحاكاة المحلية
              </button>
              {simResult && (
                <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-40">
                  {JSON.stringify(simResult, null, 2)}
                </pre>
              )}
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">اختبار استدعاء Telegram Bot API الحي</h2>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">الإجراء</label>
              <select
                value={apiTestMethod}
                onChange={(e) => setApiTestMethod(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
              >
                <option value="sendMessage">sendMessage</option>
                <option value="editMessageText">editMessageText</option>
                <option value="deleteMessage">deleteMessage</option>
                <option value="sendPhoto">sendPhoto</option>
                <option value="sendVideo">sendVideo</option>
                <option value="sendDocument">sendDocument</option>
                <option value="setMyCommands">setMyCommands</option>
                <option value="getChat">getChat</option>
                <option value="getChatMember">getChatMember</option>
              </select>
            </div>
            {apiTestMethod !== 'setMyCommands' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Chat ID المستهدف</label>
                <input
                  type="text"
                  dir="ltr"
                  value={apiTestChatId}
                  onChange={(e) => setApiTestChatId(e.target.value)}
                  placeholder="123456789"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            {(apiTestMethod === 'editMessageText' || apiTestMethod === 'deleteMessage') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Message ID</label>
                <input
                  type="number"
                  dir="ltr"
                  value={apiTestMessageId}
                  onChange={(e) => setApiTestMessageId(e.target.value)}
                  placeholder="42"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            {(apiTestMethod === 'sendPhoto' || apiTestMethod === 'sendVideo' || apiTestMethod === 'sendDocument') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">رابط الملف أو File ID</label>
                <input
                  type="text"
                  dir="ltr"
                  value={apiTestMediaUrl}
                  onChange={(e) => setApiTestMediaUrl(e.target.value)}
                  placeholder="https://example.com/file.jpg"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            {apiTestMethod === 'getChatMember' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">User ID</label>
                <input
                  type="number"
                  dir="ltr"
                  value={apiTestUserId}
                  onChange={(e) => setApiTestUserId(e.target.value)}
                  placeholder="123456"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            {['sendMessage', 'editMessageText', 'sendPhoto', 'sendVideo', 'sendDocument'].includes(apiTestMethod) && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">النص / التعليق</label>
                <input
                  type="text"
                  value={apiTestText}
                  onChange={(e) => setApiTestText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleSendApiCall()}
              disabled={!selectedBot || busyKey === 'api_send'}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" /> تنفيذ عبر Telegram API
            </button>
            {apiTestResult && (
              <pre dir="ltr" className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded-lg p-3 overflow-x-auto max-h-48">
                {JSON.stringify(apiTestResult, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* 11. TELEGRAM AUTOMATION CENTER */}
      {activeTab === 'automation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">ربط تيليجرام بمحرك الأتمتة (MADAR Automation Engine)</h2>
            <p className="text-xs text-slate-600">
              اربط البوت بأحداث المهام والاختبارات والبناء لإرسال تنبيهات منظمة، مع حجز الخطوات الخارجية الحساسة لطلب موافقة المطور.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">اسم الأتمتة</label>
              <input
                type="text"
                value={autoName}
                onChange={(e) => setAutoName(e.target.value)}
                placeholder="إشعار تيليجرام عند انتهاء الاختبارات"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">الحدث المحفّز</label>
              <select
                value={autoTrigger}
                onChange={(e) => setAutoTrigger(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="task_completed">اكتمال مهمة MADAR (task_completed)</option>
                <option value="test_completed">اكتمال الاختبارات (test_completed)</option>
                <option value="build_failed">فشل البناء أو الاختبار (build_failed)</option>
                <option value="security_alert">تنبيه أمني عاجل (security_alert)</option>
                <option value="telegram_message_received">استلام رسالة من تيليجرام (telegram_message_received)</option>
                <option value="scheduled_report">تقرير دوري مجدول (scheduled_report)</option>
                <option value="agent_result">نتيجة وكيل التطوير الذاتي (agent_result)</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleLinkAutomation()}
                className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                ربط وتفعيل الأتمتة في MADAR
              </button>
              <button
                type="button"
                onClick={onOpenAutomations}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                فتح محرك الأتمتة والمهام المجدولة
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              الأتمتات المرتبطة بتيليجرام ({overview?.linkedAutomations?.length ?? 0})
            </h3>
            {(overview?.linkedAutomations || []).length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد مسارات أتمتة مرتبطة بتيليجرام بعد.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {overview!.linkedAutomations!.map((a: any) => (
                  <div key={a.id} className="border border-slate-200 rounded-lg p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{a.name}</span>
                      <span className="font-mono text-[11px] text-emerald-700 font-semibold">{a.status}</span>
                    </div>
                    <div className="text-slate-600 mt-1">{a.description}</div>
                    <div className="text-[11px] font-mono text-slate-500 mt-1">
                      الحدث: {a.triggerConfig?.eventName || a.triggerType} · الهدف: {a.executionTarget}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 12. TELEGRAM SECURITY CENTER */}
      {activeTab === 'security' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">مركز أمان تيليجرام ومفتاح الطوارئ (Kill Switch)</h2>
                <p className="text-xs text-slate-600">
                  التحقق التشفيري لـ Mini App، التوكن المشفر في الخادم فقط، حماية Webhook بالتوقيع ومكافحة التكرار، ومنع وصول البوت التلقائي للطرفية أو ملفات MADAR.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleRevokeMiniAppSessions()}
                  disabled={busyKey === 'revoke_ma_sess'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 text-xs font-semibold hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  إبطال جلسات Mini App ({overview?.activeMiniAppSessionsCount ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => void handleKillAllTelegram()}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 text-white px-4 py-2 text-xs font-semibold hover:bg-rose-700 whitespace-nowrap shrink-0"
                >
                  <OctagonAlert className="h-4 w-4" /> إيقاف كافة بوتات تيليجرام فوراً
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              <div className="border border-slate-200 rounded-lg p-3 flex items-center gap-2">
                <Globe className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>تشفير BotFather Tokens بـ AES-256-GCM وعدم كشفه أبداً للواجهة أو التصدير</span>
              </div>
              <div className="border border-slate-200 rounded-lg p-3 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>التحقق من X-Telegram-Bot-Api-Secret-Token وHMAC-SHA256 initData في الخادم</span>
              </div>
            </div>

            {selectedBot && (
              <div className="border-t border-slate-200 pt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Rate Limit (رسالة/دقيقة)</label>
                  <input
                    type="number"
                    value={secRateLimit}
                    onChange={(e) => setSecRateLimit(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">صلاحية initData (ثانية)</label>
                  <input
                    type="number"
                    value={secMiniAppMaxAge}
                    onChange={(e) => setSecMiniAppMaxAge(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="flex items-end">
                  <label className="inline-flex items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      checked={secAllowGroupWrites}
                      onChange={(e) => setSecAllowGroupWrites(e.target.checked)}
                    />
                    السماح بالكتابة في المجموعات
                  </label>
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    onClick={() => void handleSaveSecurityPolicy()}
                    disabled={busyKey === 'sec_policy'}
                    className="rounded-lg bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    حفظ سياسة أمان البوت
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">سجل تدقيق أمان تيليجرام</h3>
            {(overview?.auditEvents || []).length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد أحداث تدقيق مسجلة بعد.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2">الوقت</th>
                      <th className="py-2 px-2">الإجراء</th>
                      <th className="py-2 px-2">النتيجة</th>
                      <th className="py-2 px-2">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview!.auditEvents.map((ev) => (
                      <tr key={ev.id} className="border-b border-slate-100">
                        <td className="py-2 px-2 font-mono tabular-nums text-slate-500">{formatTime(ev.createdAtMs)}</td>
                        <td className="py-2 px-2 font-mono">{ev.action}</td>
                        <td className={`py-2 px-2 font-semibold ${ev.outcome === 'denied' ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {ev.outcome}
                        </td>
                        <td className="py-2 px-2 text-slate-700">{ev.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
