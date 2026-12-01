import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  GitBranch,
  HardDrive,
  KeyRound,
  Loader2,
  MessageCircle,
  PlugZap,
  RefreshCw,
  RotateCw,
  Send,
  Server,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Volume2,
} from 'lucide-react';
import type {
  AgentTask,
  ElevenLabsPoolStatus,
  EngineConnectionStatus,
  IncomingWhatsAppCommand,
  IntegrationConfig,
  IntegrationProviderId,
  VoicePersonaId,
  WhatsAppConfig,
  WhatsAppReportRecord,
} from '../../types/workspace';
import { workspaceService } from '../../services/workspaceService';
import {
  buildDetailedTaskWhatsAppReport,
  normalizeWhatsAppDigits,
  whatsappReportService,
} from '../../services/whatsappReportService';
import {
  fetchElevenLabsPoolStatus,
  rotateElevenLabsKey,
  speakEgyptianVoice,
} from '../../services/geminiLiveAudioService';
import {
  getConfiguredNativeApiBaseUrl,
  getPlatformName,
  isNativePlatform,
  resolveApiUrl,
  resolvePublicEndpointUrl,
  saveNativeApiBaseUrl,
  testBackendHealth,
} from '../../services/apiBaseUrl';

interface SettingsViewProps {
  integrations: IntegrationConfig[];
  engineStatus: EngineConnectionStatus;
  wsEndpoint: string;
  activeTask?: AgentTask;
  whatsAppConfig: WhatsAppConfig;
  whatsAppOutbox: WhatsAppReportRecord[];
  incomingWhatsAppCommands?: IncomingWhatsAppCommand[];
  onSimulateIncomingWhatsApp?: (text: string) => Promise<void>;
  onRefreshIncomingWhatsApp?: () => Promise<void>;
  onUpdateWhatsAppConfig: (updated: WhatsAppConfig) => void;
  onDispatchWhatsAppReport: (task: AgentTask, summary?: string) => Promise<void>;
  onFlushPendingWhatsApp?: () => Promise<number>;
  onUpdateIntegration: (updated: IntegrationConfig) => void;
  onConnectEngine: (wsUrl: string) => void;
  onDisconnectEngine: () => void;
  onOpenKeyCenter?: () => void;
}

export function SettingsView({
  integrations,
  engineStatus,
  wsEndpoint,
  activeTask,
  whatsAppConfig,
  whatsAppOutbox,
  incomingWhatsAppCommands = [],
  onSimulateIncomingWhatsApp,
  onRefreshIncomingWhatsApp,
  onUpdateWhatsAppConfig,
  onDispatchWhatsAppReport,
  onFlushPendingWhatsApp,
  onUpdateIntegration,
  onConnectEngine,
  onDisconnectEngine,
  onOpenKeyCenter,
}: SettingsViewProps) {
  const [testingId, setTestingId] = useState<IntegrationProviderId | null>(null);
  const [statusMessages, setStatusMessages] = useState<Record<string, string>>({});
  const [wsInput, setWsInput] = useState(wsEndpoint);
  const [copiedReport, setCopiedReport] = useState(false);
  const [sendingGateway, setSendingGateway] = useState(false);
  const [flushingPending, setFlushingPending] = useState(false);
  const [flushNotice, setFlushNotice] = useState<string | null>(null);
  const [waInboundDraft, setWaInboundDraft] = useState('');
  const [sendingInboundTest, setSendingInboundTest] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [serverWaStatus, setServerWaStatus] = useState<{
    cloudApiConfigured: boolean;
    ultramsgConfigured: boolean;
    callmebotConfigured: boolean;
    gatewayConfigured: boolean;
    anyProviderConfigured: boolean;
    agentDisplayNumber: string | null;
  }>({
    cloudApiConfigured: false,
    ultramsgConfigured: false,
    callmebotConfigured: false,
    gatewayConfigured: false,
    anyProviderConfigured: false,
    agentDisplayNumber: null,
  });

  const [elevenStatus, setElevenStatus] = useState<ElevenLabsPoolStatus | null>(null);
  const [geminiServerReady, setGeminiServerReady] = useState<boolean>(false);
  const [rotatingEleven, setRotatingEleven] = useState(false);
  const [testingVoicePersona, setTestingVoicePersona] = useState<VoicePersonaId | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [cfStatus, setCfStatus] = useState<{
    workersConfigured: boolean;
    r2Configured: boolean;
    r2Bucket: string | null;
    workersSubdomain: string | null;
    tokenVerified: boolean;
    tokenStatusMessage: string;
    artifactsCount: number;
  }>({
    workersConfigured: false,
    r2Configured: false,
    r2Bucket: null,
    workersSubdomain: null,
    tokenVerified: false,
    tokenStatusMessage: 'اضغط فحص ربط Cloudflare و R2 الآن للتحقق من الحالة الفعلية على الخادم.',
    artifactsCount: 0,
  });
  const [verifyingCf, setVerifyingCf] = useState(false);
  const [nativeApiBaseInput, setNativeApiBaseInput] = useState(() =>
    getConfiguredNativeApiBaseUrl()
  );
  const [testingBackend, setTestingBackend] = useState(false);
  const [backendTestResult, setBackendTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [creatingPairing, setCreatingPairing] = useState(false);
  const [activePairingCode, setActivePairingCode] = useState<{
    requestId: string;
    pairingCode: string;
    expiresInSeconds: number;
  } | null>(null);
  const [copiedPairingCode, setCopiedPairingCode] = useState(false);
  const [pairedSessions, setPairedSessions] = useState<
    Array<{
      sessionId: string;
      deviceId: string;
      deviceName: string;
      status: 'active' | 'expired' | 'revoked';
      createdAtMs: number;
    }>
  >([]);
  const nativePlatform = isNativePlatform();
  const runtimePlatformName = getPlatformName();

  const refreshPairedSessions = async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/sessions'));
      if (res.ok) {
        const d = (await res.json()) as {
          ok?: boolean;
          sessions?: Array<{
            sessionId: string;
            deviceId: string;
            deviceName: string;
            status: 'active' | 'expired' | 'revoked';
            createdAtMs: number;
          }>;
        };
        if (d.ok && Array.isArray(d.sessions)) {
          setPairedSessions(d.sessions);
        }
      }
    } catch {
      // Ignore transient refresh failure
    }
  };

  const refreshCloudflareStatus = async (verifyLive = false) => {
    setVerifyingCf(true);
    try {
      const res = await fetch(
        resolveApiUrl(`/api/cloudflare/status${verifyLive ? '?verify=1' : ''}`)
      );
      if (res.ok) {
        const d = (await res.json()) as {
          ok?: boolean;
          workersConfigured?: boolean;
          r2Configured?: boolean;
          r2Bucket?: string | null;
          workersSubdomain?: string | null;
          tokenVerified?: boolean;
          tokenStatusMessage?: string;
          artifacts?: unknown[];
        };
        if (d.ok) {
          setCfStatus({
            workersConfigured: Boolean(d.workersConfigured),
            r2Configured: Boolean(d.r2Configured),
            r2Bucket: d.r2Bucket ?? null,
            workersSubdomain: d.workersSubdomain ?? null,
            tokenVerified: Boolean(d.tokenVerified),
            tokenStatusMessage:
              d.tokenStatusMessage || 'تم تحديث حالة Cloudflare من الخادم.',
            artifactsCount: Array.isArray(d.artifacts) ? d.artifacts.length : 0,
          });
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setVerifyingCf(false);
    }
  };

  useEffect(() => {
    void whatsappReportService.fetchServerStatus().then(setServerWaStatus);
    void fetchElevenLabsPoolStatus().then(setElevenStatus);
    void refreshCloudflareStatus(false);
    void refreshPairedSessions();
    void fetch(resolveApiUrl('/api/health'))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { geminiConfigured?: boolean } | null) => {
        if (d && typeof d.geminiConfigured === 'boolean') {
          setGeminiServerReady(d.geminiConfigured);
        }
      })
      .catch(() => undefined);
    void onRefreshIncomingWhatsApp?.();
  }, [onRefreshIncomingWhatsApp]);

  const handleRotateElevenLabs = async () => {
    setRotatingEleven(true);
    try {
      const next = await rotateElevenLabsKey();
      if (next) setElevenStatus(next);
    } finally {
      setRotatingEleven(false);
    }
  };

  const handleTestVoicePersona = async (persona: VoicePersonaId, sample: string) => {
    setTestingVoicePersona(persona);
    setVoiceFeedback(null);
    try {
      const res = await speakEgyptianVoice(sample, persona);
      if (res.poolStatus) setElevenStatus(res.poolStatus);
      if (res.ok) {
        setVoiceFeedback(
          res.engine === 'elevenlabs' && res.keySlotUsed
            ? `تم التشغيل بنجاح عبر ElevenLabs (المفتاح #${res.keySlotUsed}) وتم تحديث الدور للمفتاح التالي.`
            : 'تم التشغيل بصوت مصري طبيعي فوري (مع إمكانية إضافة أي عدد من مفاتيح ElevenLabs من مركز المفاتيح أو Secrets).'
        );
      } else {
        setVoiceFeedback(res.error || 'تعذر تشغيل الصوت التجريبي.');
      }
    } finally {
      setTestingVoicePersona(null);
    }
  };

  const liveDraftReport = useMemo(() => {
    if (!activeTask) return null;
    return buildDetailedTaskWhatsAppReport(
      activeTask,
      whatsAppConfig,
      'تقرير فوري بالروابط والشرح التفصيلي للعملية'
    );
  }, [activeTask, whatsAppConfig]);

  const handleCopyDraft = async () => {
    if (!liveDraftReport || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(liveDraftReport.messageText);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const getProviderIcon = (id: IntegrationProviderId) => {
    switch (id) {
      case 'cloudflare':
        return Cloud;
      case 'github':
        return GitBranch;
      case 'openclaw':
        return Server;
    }
  };

  const handleFieldChange = (
    config: IntegrationConfig,
    field: 'endpointUrl' | 'identifierValue' | 'secondaryValue',
    value: string
  ) => {
    onUpdateIntegration({
      ...config,
      [field]: value,
      connectionState:
        field === 'endpointUrl' && value.trim().length > 0
          ? 'configured_awaiting_backend'
          : config.connectionState,
    });
  };

  const handleTestConnection = async (config: IntegrationConfig) => {
    setTestingId(config.id);
    try {
      const result = await workspaceService.testConnection(config);
      setStatusMessages((prev) => ({
        ...prev,
        [config.id]: result.message,
      }));
      onUpdateIntegration({
        ...config,
        mode: result.mode === 'remote' && result.reachable ? 'cloud_ready' : 'demo',
        connectionState: result.reachable
          ? 'verified'
          : config.endpointUrl
            ? 'configured_awaiting_backend'
            : 'disconnected_demo',
        lastCheckedAt: new Date(result.checkedAt).toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">الإعدادات والربط بمحرك التنفيذ والواتساب</h1>
        <p className="mt-0.5 text-sm text-slate-600">
          اربط تقارير الواتساب الفورية مع الروابط والشرح التفصيلي، والبث المباشر للمتصفح والطرفية وخدمات Cloudflare وGitHub.
        </p>
      </div>

      {/* Security Banner */}
      <div className="glass-panel rounded-2xl border-emerald-200 bg-gradient-to-l from-emerald-50/70 to-white p-4 sm:p-5 flex items-start gap-3">
        <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 text-sm">
          <h2 className="font-bold text-slate-900">
            فصل المفاتيح السرية عن واجهة المتصفح
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            لا تُخزّن أي مفاتيح API (مثل مفاتيح ElevenLabs أو Gemini أو Groq أو GitHub أو توكنات WhatsApp) داخل المتصفح. تُدار جميع مفاتيح الذكاء بأمان وتشفير AES-256-GCM على الخادم أو من <span className="font-bold text-slate-900">مركز إدارة مفاتيح الخدمات</span>.
          </p>
        </div>
      </div>

      {/* Unlimited ElevenLabs Pool & Egyptian Voice Control */}
      <section className="glass-panel-elevated rounded-2xl border-rose-200/90 bg-gradient-to-l from-rose-50/55 via-white to-amber-50/45 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 via-amber-500 to-blue-600 text-white shadow-xs">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                مجمع مفاتيح ElevenLabs غير المحدود والأصوات المصرية
              </h2>
              <p className="text-xs text-slate-600">
                سعة غير محدودة من مفاتيح ElevenLabs مع تدوير تلقائي ومنع إعادة الإرسال بعد استجابة HTTP 200 لتجنب أي سحب رصيد مكرر.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                geminiServerReady
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              Gemini API: {geminiServerReady ? 'مفعّل على الخادم' : 'غير مضبوط بعد'}
            </span>
            <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800 tabular-nums">
              مفاتيح ElevenLabs المضافة: {elevenStatus?.configuredCount ?? 0} (سعة غير محدودة)
            </span>
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">
              المفتاح النشط: {elevenStatus?.activeSlot ? `#${elevenStatus.activeSlot}` : 'البديل المصري'}
            </span>
            <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 tabular-nums">
              تبديلات: {elevenStatus?.totalRotations ?? 0}
            </span>
            {onOpenKeyCenter && (
              <button
                type="button"
                onClick={onOpenKeyCenter}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-bold text-white hover:bg-violet-700"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>فتح مركز إدارة المفاتيح</span>
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Unlimited Server Key Slots Grid */}
        {(elevenStatus?.slots?.length ?? 0) === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white/80 p-4 text-center text-xs text-slate-600">
            لا توجد مفاتيح ElevenLabs مضبوطة حالياً. تقدر تضيف أي عدد غير محدود من المفاتيح من{' '}
            {onOpenKeyCenter ? (
              <button
                type="button"
                onClick={onOpenKeyCenter}
                className="font-bold text-violet-700 underline hover:text-violet-900"
              >
                مركز إدارة مفاتيح الخدمات
              </button>
            ) : (
              <strong>مركز إدارة مفاتيح الخدمات</strong>
            )}
            .
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {(elevenStatus?.slots ?? []).map((slot) => {
              const isActive = elevenStatus?.activeSlot === slot.slot;
              const statusStyle =
                slot.status === 'ready'
                  ? isActive
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-950 shadow-2xs'
                    : 'border-blue-200 bg-blue-50/60 text-slate-800'
                  : slot.status === 'cooldown'
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : slot.status === 'invalid'
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-slate-200 bg-slate-50/70 text-slate-500';

              const statusLabel =
                slot.status === 'ready'
                  ? isActive
                    ? 'نشط الآن'
                    : 'جاهز بالدور'
                  : slot.status === 'cooldown'
                    ? 'استراحة مؤقتة'
                    : slot.status === 'invalid'
                      ? 'مفتاح مرفوض'
                      : 'متوقف مؤقتاً';

              return (
                <div
                  key={slot.keyId || slot.slot}
                  className={`rounded-xl border p-2.5 text-xs space-y-1 ${statusStyle}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold truncate">{slot.label || `مفتاح #${slot.slot}`}</span>
                    <span className="text-[10px] font-bold shrink-0">{statusLabel}</span>
                  </div>
                  <div dir="ltr" className="font-mono text-[10px] text-slate-500 truncate">
                    {slot.maskedHint || slot.envName}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-600 tabular-nums">
                    <span>استخدام: {slot.usageCount}</span>
                    {slot.lastUsedAt && <span className="font-mono">{slot.lastUsedAt}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Rotation & Persona Voice Test Controls */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={rotatingEleven}
            onClick={() => void handleRotateElevenLabs()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
          >
            <RotateCw className={`h-3.5 w-3.5 ${rotatingEleven ? 'animate-spin' : ''}`} />
            <span>تدوير للمفتاح التالي</span>
          </button>

          <button
            type="button"
            disabled={testingVoicePersona !== null}
            onClick={() =>
              void handleTestVoicePersona(
                'egyptian_female',
                'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟'
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-500 to-amber-500 px-3.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
          >
            {testingVoicePersona === 'egyptian_female' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
            <span>اختبار صوت البنت المصرية</span>
          </button>

          <button
            type="button"
            disabled={testingVoicePersona !== null}
            onClick={() =>
              void handleTestVoicePersona(
                'child',
                'يا سلام! الذكاء الاصطناعي النهارده بيساعدني في المذاكرة واللعب بطريقة جميلة أوي!'
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>صوت طفل مصري</span>
          </button>

          <button
            type="button"
            disabled={testingVoicePersona !== null}
            onClick={() =>
              void handleTestVoicePersona(
                'young_man',
                'أهلاً يا شباب، مع تدوير المفاتيح الصوتي نقدر نعمل فيديوهات احترافية بالعامية المصرية في ثواني.'
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3 text-xs font-bold text-blue-800 hover:bg-blue-50 disabled:opacity-60"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>صوت شاب مصري</span>
          </button>

          <button
            type="button"
            disabled={testingVoicePersona !== null}
            onClick={() =>
              void handleTestVoicePersona(
                'woman',
                'أهم حاجة عندنا إن الشغل يطلع مظبوط ويريّح كل اللي في البيت من غير أي تعب.'
              )
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 text-xs font-bold text-rose-800 hover:bg-rose-50 disabled:opacity-60"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>صوت امرأة مصرية</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-600 rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
          تقدر تضيف عدد غير محدود من مفاتيح ElevenLabs من{' '}
          {onOpenKeyCenter ? (
            <button
              type="button"
              onClick={onOpenKeyCenter}
              className="font-bold text-violet-700 underline hover:text-violet-900"
            >
              مركز إدارة مفاتيح الخدمات
            </button>
          ) : (
            <strong>مركز إدارة مفاتيح الخدمات</strong>
          )}{' '}
          أو عبر متغيرات البيئة في الخادم (<span dir="ltr" className="font-mono font-semibold">ELEVENLABS_API_KEYS</span> أو{' '}
          <span dir="ltr" className="font-mono font-semibold">ELEVENLABS_API_KEY_1..N</span>). الصوت المصري الفوري بيشتغل كمان كبديل احتياطي عند غياب مفاتيح ElevenLabs.
        </p>

        {voiceFeedback && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900">
            {voiceFeedback}
          </div>
        )}
      </section>

      {/* WhatsApp Persistent Reporting Bridge */}
      <section className="glass-panel-elevated rounded-2xl border-emerald-200/90 bg-gradient-to-l from-emerald-50/50 via-white to-sky-50/40 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-500 text-white shadow-xs">
              <MessageCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                الوكيل المراسل عبر واتساب (إرسال الروابط والشرح التفصيلي)
              </h2>
              <p className="text-xs text-slate-600">
                يُجهّز أو يرسل الوكيل رسائل واتساب إلى رقمك شاملةً روابط المعاينة والجلسات مع شرح تفصيلي لكل عملية.
              </p>
            </div>
          </div>

          <span className="text-xs font-bold text-emerald-700 font-mono" dir="ltr">
            +{normalizeWhatsAppDigits(whatsAppConfig.phoneNumber)}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              رقم الواتساب المستلم للتقارير والروابط
            </label>
            <input
              type="tel"
              dir="ltr"
              value={whatsAppConfig.phoneNumber}
              onChange={(e) =>
                onUpdateWhatsAppConfig({
                  ...whatsAppConfig,
                  phoneNumber: e.target.value,
                })
              }
              placeholder="01202592004"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-500 focus:outline-none text-left"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              رابط بوابة الإرسال الآلي (اختياري — Cloud API / OpenClaw Webhook)
            </label>
            <input
              type="url"
              dir="ltr"
              value={whatsAppConfig.gatewayWebhookUrl}
              onChange={(e) =>
                onUpdateWhatsAppConfig({
                  ...whatsAppConfig,
                  gatewayWebhookUrl: e.target.value,
                })
              }
              placeholder="https://your-worker.example.workers.dev/whatsapp/send"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none text-left"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={whatsAppConfig.autoPrepareOnTaskComplete}
              onChange={(e) =>
                onUpdateWhatsAppConfig({
                  ...whatsAppConfig,
                  autoPrepareOnTaskComplete: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>إرسال تلقائي من الوكيل عند انتهاء تنفيذ أي مهمة</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={whatsAppConfig.autoPrepareOnAlert}
              onChange={(e) =>
                onUpdateWhatsAppConfig({
                  ...whatsAppConfig,
                  autoPrepareOnAlert: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>إرسال تلقائي من الوكيل فقط عند الحاجة لاتخاذ قرار أو التوقف</span>
          </label>
        </div>

        <div
          className={`text-xs leading-relaxed rounded-xl border px-3.5 py-3 space-y-2.5 ${
            serverWaStatus.anyProviderConfigured || whatsAppConfig.gatewayWebhookUrl.trim()
              ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950'
              : 'border-amber-300 bg-amber-50/85 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              {serverWaStatus.anyProviderConfigured || whatsAppConfig.gatewayWebhookUrl.trim()
                ? `الإرسال التلقائي المباشر من الخادم مفعّل (${serverWaStatus.agentDisplayNumber ?? 'بوابة الوكيل'}) إلى +${normalizeWhatsAppDigits(whatsAppConfig.phoneNumber)}`
                : 'مطلوب ربط قناة إرسال واحدة على الخادم ليصل الرد تلقائياً بدون ضغط أي زر'}
            </span>
            <button
              type="button"
              onClick={() => void whatsappReportService.fetchServerStatus().then(setServerWaStatus)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3 w-3" />
              <span>فحص القنوات</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                serverWaStatus.cloudApiConfigured
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                  : 'border-slate-200 bg-white/80 text-slate-600'
              }`}
            >
              Meta Cloud API: {serverWaStatus.cloudApiConfigured ? 'متصل ✅' : 'غير مضبوط'}
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                serverWaStatus.ultramsgConfigured
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                  : 'border-slate-200 bg-white/80 text-slate-600'
              }`}
            >
              UltraMsg: {serverWaStatus.ultramsgConfigured ? 'متصل ✅' : 'غير مضبوط'}
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                serverWaStatus.callmebotConfigured
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                  : 'border-slate-200 bg-white/80 text-slate-600'
              }`}
            >
              CallMeBot: {serverWaStatus.callmebotConfigured ? 'متصل ✅' : 'غير مضبوط'}
            </span>
            <span
              className={`rounded-lg border px-2 py-0.5 font-semibold ${
                serverWaStatus.gatewayConfigured || whatsAppConfig.gatewayWebhookUrl.trim()
                  ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                  : 'border-slate-200 bg-white/80 text-slate-600'
              }`}
            >
              Webhook: {serverWaStatus.gatewayConfigured || whatsAppConfig.gatewayWebhookUrl.trim() ? 'متصل ✅' : 'غير مضبوط'}
            </span>
          </div>

          {!serverWaStatus.anyProviderConfigured && !whatsAppConfig.gatewayWebhookUrl.trim() && (
            <p className="text-[11px] leading-relaxed">
              لن يطلب الوكيل منك الضغط على أي زر بعد ربط قناة واحدة في <strong>Settings &gt; Secrets</strong>:
              أسرع خيار مجاني هو إضافة <span dir="ltr" className="font-mono font-bold">CALLMEBOT_APIKEY</span>، أو{' '}
              <span dir="ltr" className="font-mono font-bold">ULTRAMSG_INSTANCE_ID</span> +{' '}
              <span dir="ltr" className="font-mono font-bold">ULTRAMSG_TOKEN</span>، أو{' '}
              <span dir="ltr" className="font-mono font-bold">WHATSAPP_ACCESS_TOKEN</span> +{' '}
              <span dir="ltr" className="font-mono font-bold">WHATSAPP_PHONE_NUMBER_ID</span>، وسيرسل الوكيل كل نتيجة تلقائياً لواتساب{' '}
              <span dir="ltr" className="font-mono font-bold">{whatsAppConfig.phoneNumber}</span> فور الانتهاء.
            </p>
          )}
        </div>

        {liveDraftReport && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                نموذج رسالة الوكيل التلقائية للمهمة الحالية ({liveDraftReport.links.length} روابط)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyDraft()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {copiedReport ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>تم النسخ</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>نسخ النص</span>
                    </>
                  )}
                </button>

                {activeTask && (
                  <button
                    type="button"
                    disabled={sendingGateway}
                    onClick={async () => {
                      setSendingGateway(true);
                      try {
                        await onDispatchWhatsAppReport(
                          activeTask,
                          'اختبار الإرسال المباشر التلقائي من الوكيل'
                        );
                      } finally {
                        setSendingGateway(false);
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{sendingGateway ? 'جاري إرسال الوكيل...' : 'اختبار إرسال الوكيل التلقائي الآن'}</span>
                  </button>
                )}
              </div>
            </div>

            <pre className="max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-800 leading-relaxed font-sans">
              {liveDraftReport.messageText}
            </pre>
          </div>
        )}

        {whatsAppOutbox.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-700">
                سجل رسائل الوكيل التلقائية لواتساب ({whatsAppOutbox.length})
              </h3>
              {onFlushPendingWhatsApp &&
                whatsAppOutbox.some(
                  (item) =>
                    item.status !== 'sent_from_agent_server' &&
                    item.status !== 'sent_via_gateway'
                ) && (
                  <button
                    type="button"
                    disabled={flushingPending}
                    onClick={async () => {
                      setFlushingPending(true);
                      setFlushNotice(null);
                      try {
                        const sentCount = await onFlushPendingWhatsApp();
                        setFlushNotice(
                          sentCount > 0
                            ? `أرسل الوكيل ${sentCount} تقارير معلّقة تلقائياً إلى واتساب.`
                            : 'لا تزال البوابة غير متصلة في الخادم — تأكد من إضافة مفتاح الواتساب في Secrets ثم أعد المحاولة.'
                        );
                      } finally {
                        setFlushingPending(false);
                      }
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3 w-3 ${flushingPending ? 'animate-spin' : ''}`} />
                    <span>
                      {flushingPending ? 'جاري الإرسال التلقائي...' : 'إعادة إرسال التقارير المعلقة تلقائياً الآن'}
                    </span>
                  </button>
                )}
            </div>
            {flushNotice && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-900">
                {flushNotice}
              </div>
            )}
            <div className="space-y-2 max-h-52 overflow-y-auto">
              {whatsAppOutbox.slice(0, 8).map((item) => {
                const delivered =
                  item.status === 'sent_from_agent_server' ||
                  item.status === 'sent_via_gateway';
                return (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {item.taskTitle} · {item.links.length} روابط
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {item.gatewayMessage ?? item.eventSummary} ·{' '}
                        <span className="font-mono">{item.createdAt}</span>
                      </p>
                    </div>
                    <span
                      className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold self-start sm:self-auto ${
                        delivered
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {delivered ? 'أرسل الوكيل تلقائياً ✅' : 'معلّق (بانتظار مفتاح الخادم)'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Two-Way WhatsApp Incoming Reply Comprehension Box */}
        <div className="rounded-xl border border-sky-200 bg-sky-50/55 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                فهم الردود الواردة من الواتساب (تفاعل ثنائي الاتجاه)
              </h3>
              <p className="text-[11px] text-slate-600">
                عندما ترد على الوكيل من واتسابك (موافقة، رفض، طلب بحث أو فتح موقع أو مهمة)، يفهم الوكيل كلامك فوراً وينفذه داخل التطبيق ويرد عليك على الواتساب.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onRefreshIncomingWhatsApp?.()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-white px-2.5 text-[11px] font-bold text-sky-700 hover:bg-sky-50"
            >
              <RefreshCw className="h-3 w-3" />
              <span>تحديث الوارد</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-sky-200 bg-white px-3 py-2 text-[11px]">
            <div className="min-w-0 space-y-0.5">
              <span className="font-bold text-slate-700">رابط Webhook للاستقبال من Meta / UltraMsg:</span>
              <p dir="ltr" className="font-mono text-sky-800 truncate">
                {resolvePublicEndpointUrl('/api/whatsapp/webhook')}
              </p>
              <p className="text-[10px] text-slate-500">
                أضف <span dir="ltr" className="font-mono font-semibold">WHATSAPP_VERIFY_TOKEN</span> في Settings &gt; Secrets لتأكيد الربط الرسمي.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const url = resolvePublicEndpointUrl('/api/whatsapp/webhook');
                void navigator.clipboard?.writeText(url);
                setCopiedWebhook(true);
                setTimeout(() => setCopiedWebhook(false), 1800);
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 self-start sm:self-auto"
            >
              {copiedWebhook ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedWebhook ? 'تم نسخ الرابط' : 'نسخ رابط الاستقبال'}</span>
            </button>
          </div>

          {onSimulateIncomingWhatsApp && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const clean = waInboundDraft.trim();
                if (!clean || sendingInboundTest) return;
                setSendingInboundTest(true);
                try {
                  setWaInboundDraft('');
                  await onSimulateIncomingWhatsApp(clean);
                } finally {
                  setSendingInboundTest(false);
                }
              }}
              className="flex items-center gap-1.5 w-full max-w-full min-w-0"
            >
              <input
                type="text"
                value={waInboundDraft}
                onChange={(e) => setWaInboundDraft(e.target.value)}
                placeholder="اختبر فهم الوكيل لردك من واتساب (مثلاً: موافق كمل، أو افتح موقع يوتيوب)..."
                className="h-9 min-w-0 w-full flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingInboundTest || !waInboundDraft.trim()}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-sky-600 px-3 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                {sendingInboundTest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>اختبار الرد الوارد</span>
              </button>
            </form>
          )}

          {incomingWhatsAppCommands.length > 0 && (
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {incomingWhatsAppCommands.slice(0, 6).map((cmd) => (
                <div
                  key={cmd.id}
                  className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-bold text-slate-900">"{cmd.text}"</span>
                    <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                      نية مفهومة: {cmd.intent}
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-800 font-medium">{cmd.understoodSummary}</p>
                  <p className="text-[11px] text-slate-600">رد الوكيل على واتساب: {cmd.agentReplyText}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Cloudflare Workers & R2 ("أرتو") Server Connection Verifier */}
      <section className="glass-panel-elevated rounded-2xl border-amber-200/90 bg-gradient-to-l from-amber-50/55 via-white to-indigo-50/40 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-xs">
              <HardDrive className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                إدارة السيرفر — Cloudflare Workers و مخزن R2 ("أرتو")
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                يرفع الوكيل الفيديوهات تلقائياً إلى R2 ويرسل رابطها عبر واتساب{' '}
                <span dir="ltr" className="font-mono font-semibold">{whatsAppConfig.phoneNumber}</span>، كما يبني وينشر التطبيقات مباشرة على Cloudflare Workers.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={verifyingCf}
            onClick={() => void refreshCloudflareStatus(true)}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60 self-start sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifyingCf ? 'animate-spin' : ''}`} />
            <span>{verifyingCf ? 'جاري التحقق...' : 'فحص ربط Cloudflare و R2 الآن'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`rounded-lg border px-2.5 py-1 font-bold ${
              cfStatus.tokenVerified
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : cfStatus.workersConfigured
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            Workers API:{' '}
            {cfStatus.tokenVerified
              ? 'مُعتمد ونشط ✅'
              : cfStatus.workersConfigured
                ? 'مهيأ (اضغط فحص الآن)'
                : 'بانتظار الإضافة في Secrets'}
          </span>

          <span
            className={`rounded-lg border px-2.5 py-1 font-bold ${
              cfStatus.r2Configured
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            مخزن R2 ("أرتو"): {cfStatus.r2Configured ? `متصل (${cfStatus.r2Bucket || 'R2'}) ✅` : 'مؤقت على الخادم حتى إضافة مفاتيح R2'}
          </span>

          <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700">
            روابط مستضافة: {cfStatus.artifactsCount}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white/85 px-3.5 py-2.5 text-xs text-slate-700 space-y-1.5">
          <p className="font-semibold text-slate-900">{cfStatus.tokenStatusMessage}</p>
          <p className="text-[11px] leading-relaxed text-slate-600">
            أسماء المتغيرات المطلوبة في <strong>Settings &gt; Secrets</strong> على الخادم:{' '}
            <span dir="ltr" className="font-mono font-semibold">
              CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, CLOUDFLARE_R2_BUCKET, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY
            </span>{' '}
            (واختيارياً{' '}
            <span dir="ltr" className="font-mono font-semibold">
              CLOUDFLARE_R2_PUBLIC_URL, CLOUDFLARE_WORKERS_SUBDOMAIN
            </span>
            ). يمكنك أيضاً مراسلة السيرفر من واتساب رقمك بطلب مثل: «اعمل فيديو وارفع الرابط» أو «ابني وانشر تطبيق» أو «حالة السيرفر وكلاودفلير».
          </p>
        </div>
      </section>

      {/* Direct WebSocket / WebRTC Live Execution Engine Stream Connector */}
      <section className="glass-panel-elevated rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-600">
              <PlugZap className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                نفق البث الحي لمحرك التنفيذ (WebSocket / WebRTC)
              </h3>
              <p className="text-xs text-slate-600">
                يستقبل بث المتصفح وإحداثيات الماوس والنقر والكتابة وسجلات Terminal وحالات الوكلاء الـ 11.
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-bold ${
              engineStatus === 'connected'
                ? 'text-emerald-700'
                : engineStatus === 'error'
                  ? 'text-red-600'
                  : 'text-slate-500'
            }`}
          >
            {engineStatus === 'connected'
              ? 'متصل بالمحرك الحي'
              : engineStatus === 'connecting'
                ? 'جاري الاتصال...'
                : engineStatus === 'error'
                  ? 'تعذر الاتصال'
                  : 'غير متصل'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="url"
            dir="ltr"
            value={wsInput}
            onChange={(e) => setWsInput(e.target.value)}
            placeholder="wss://runner.example.com/ws/control-room"
            className="h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none text-left"
          />

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onConnectEngine(wsInput)}
              className="min-h-[44px] rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-sm"
            >
              اتصال بالمحرك
            </button>
            {engineStatus === 'connected' && (
              <button
                type="button"
                onClick={onDisconnectEngine}
                className="min-h-[44px] rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                قطع الاتصال
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Capacitor Android HTTPS Backend Connector */}
      <section className="glass-panel-elevated rounded-2xl border-indigo-200/80 bg-gradient-to-l from-indigo-50/55 via-white to-sky-50/45 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                خادم HTTPS لتطبيق Android (Capacitor Bridge)
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                عند تشغيل التطبيق بصيغة APK على Android، تتصل الواجهة عبر HTTPS وWSS بهذا الخادم دون حفظ أي مفاتيح API داخل الهاتف. على الويب تبقى المسارات النسبية تعمل كما هي.
              </p>
            </div>
          </div>

          <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 shrink-0">
            البيئة الحالية: {nativePlatform ? `Android Native (${runtimePlatformName})` : 'Web Browser'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="url"
            dir="ltr"
            value={nativeApiBaseInput}
            onChange={(e) => setNativeApiBaseInput(e.target.value)}
            placeholder="https://your-workspace-server.example.com"
            className="h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none text-left"
          />

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const saved = saveNativeApiBaseUrl(nativeApiBaseInput);
                if (!saved.ok) {
                  setBackendTestResult({ ok: false, message: saved.error || 'عنوان غير صالح.' });
                  return;
                }
                setNativeApiBaseInput(saved.normalizedUrl);
                setBackendTestResult({
                  ok: true,
                  message: saved.normalizedUrl
                    ? `تم حفظ عنوان خادم HTTPS لتطبيق Android: ${saved.normalizedUrl}`
                    : 'تم مسح عنوان الخادم المخصص (سيعتمد الويب على نفس النطاق).',
                });
              }}
              className="min-h-[44px] rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap"
            >
              حفظ العنوان
            </button>

            <button
              type="button"
              disabled={testingBackend}
              onClick={async () => {
                setTestingBackend(true);
                try {
                  const res = await testBackendHealth(nativeApiBaseInput || undefined);
                  setBackendTestResult({
                    ok: res.ok,
                    message: res.ok
                      ? `تم التحقق الفعلي من الخادم (${res.urlTested}) — Gemini: ${res.geminiConfigured ? 'مفعّل' : 'غير مضبوط'}`
                      : `${res.error || 'فشل الاتصال'} (${res.urlTested})`,
                  });
                } finally {
                  setTestingBackend(false);
                }
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingBackend ? 'animate-spin' : ''}`} />
              <span>{testingBackend ? 'جاري الفحص...' : 'اختبار اتصال HTTPS'}</span>
            </button>
          </div>
        </div>

        {backendTestResult && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              backendTestResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {backendTestResult.message}
          </div>
        )}

        {/* Session Pairing Token Generator & Paired Android Sessions */}
        <div className="rounded-xl border border-slate-200/80 bg-white/90 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                اقتران تطبيق Android Native الآمن (Session Pairing Token)
              </h4>
              <p className="text-[11px] text-slate-600">
                ينشئ الخادم رمز اقتران عشوائياً أحادي الاستخدام وصالحاً لـ 5 دقائق فقط، ويستبدله التطبيق برمز جلسة مشفر بـ AES-256-GCM داخل Android Keystore.
              </p>
            </div>
            <button
              type="button"
              disabled={creatingPairing}
              onClick={async () => {
                setCreatingPairing(true);
                try {
                  const res = await fetch(resolveApiUrl('/api/auth/pairing/create'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      accountLabel: 'حساب العميد الرئيسي',
                      expectedDeviceName: 'Android Native Client',
                    }),
                  });
                  if (res.ok) {
                    const data = (await res.json()) as {
                      ok?: boolean;
                      requestId?: string;
                      pairingCode?: string;
                      expiresInSeconds?: number;
                    };
                    if (data.ok && data.pairingCode && data.requestId) {
                      setActivePairingCode({
                        requestId: data.requestId,
                        pairingCode: data.pairingCode,
                        expiresInSeconds: data.expiresInSeconds ?? 300,
                      });
                    }
                  }
                } finally {
                  setCreatingPairing(false);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{creatingPairing ? 'جاري التوليد...' : 'توليد رمز اقتران أحادي الاستخدام'}</span>
            </button>
          </div>

          {activePairingCode && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 text-xs">
              <div className="space-y-0.5 min-w-0">
                <span className="font-bold text-indigo-950">
                  رمز الاقتران المؤقت (صالح {activePairingCode.expiresInSeconds} ثانية — استخدام واحد):
                </span>
                <p dir="ltr" className="font-mono font-bold text-indigo-800 break-all">
                  {activePairingCode.pairingCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(activePairingCode.pairingCode);
                  setCopiedPairingCode(true);
                  setTimeout(() => setCopiedPairingCode(false), 1800);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
              >
                {copiedPairingCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedPairingCode ? 'تم النسخ' : 'نسخ الرمز'}</span>
              </button>
            </div>
          )}

          {pairedSessions.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                <span>الأجهزة والجلسات المقترنة ({pairedSessions.length})</span>
                <button
                  type="button"
                  onClick={() => void refreshPairedSessions()}
                  className="text-indigo-700 hover:underline"
                >
                  تحديث القائمة
                </button>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {pairedSessions.slice(0, 6).map((s) => (
                  <div
                    key={s.sessionId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{s.deviceName}</p>
                      <p dir="ltr" className="font-mono text-[10px] text-slate-500 truncate">
                        {s.deviceId} · {s.status}
                      </p>
                    </div>
                    {s.status === 'active' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(
                            resolveApiUrl(`/api/auth/sessions/${encodeURIComponent(s.sessionId)}/revoke`),
                            { method: 'POST' }
                          );
                          await refreshPairedSessions();
                        }}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 text-[10px] font-bold text-red-700 hover:bg-red-100"
                      >
                        <ShieldOff className="h-3 w-3" />
                        <span>إلغاء الجلسة</span>
                      </button>
                    ) : (
                      <span className="rounded-md bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                        {s.status === 'revoked' ? 'ملغاة' : 'منتهية'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Cloud Providers */}
      <div className="space-y-4">
        {integrations.map((config) => {
          const Icon = getProviderIcon(config.id);
          const isTesting = testingId === config.id;
          const feedback = statusMessages[config.id];

          const providerIconStyle =
            config.id === 'cloudflare'
              ? 'border-amber-200 bg-amber-50 text-amber-600'
              : config.id === 'github'
                ? 'border-blue-200 bg-blue-50 text-blue-600'
                : 'border-emerald-200 bg-emerald-50 text-emerald-600';

          const stateLabel =
            config.connectionState === 'verified'
              ? 'متصل ومؤكد'
              : config.connectionState === 'configured_awaiting_backend'
                ? 'مهيأ — بانتظار البوابة'
                : 'وضع تجريبي (غير متصل)';

          return (
            <section
              key={config.id}
              className="glass-panel rounded-2xl p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${providerIconStyle}`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{config.name}</h3>
                    <p className="text-xs sm:text-sm text-slate-600">{config.subtitle}</p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    config.connectionState === 'verified'
                      ? 'text-emerald-700'
                      : config.connectionState === 'configured_awaiting_backend'
                        ? 'text-amber-700'
                        : 'text-slate-500'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{stateLabel}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    رابط نقطة النهاية (Endpoint URL)
                  </label>
                  <input
                    type="url"
                    dir="ltr"
                    value={config.endpointUrl}
                    onChange={(e) => handleFieldChange(config, 'endpointUrl', e.target.value)}
                    placeholder={`https://api.example.workers.dev/${config.id}`}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none text-left"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {config.identifierLabel}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={config.identifierValue}
                    onChange={(e) => handleFieldChange(config, 'identifierValue', e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none text-left"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {config.secondaryLabel}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={config.secondaryValue}
                    onChange={(e) => handleFieldChange(config, 'secondaryValue', e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none text-left"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                <p className="text-xs text-slate-500">{config.securityNote}</p>

                <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto">
                  <span className="text-[11px] text-slate-500">
                    آخر فحص: {config.lastCheckedAt}
                  </span>
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => handleTestConnection(config)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isTesting ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{isTesting ? 'جاري الفحص...' : 'اختبار الاتصال'}</span>
                  </button>
                </div>
              </div>

              {feedback && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs font-medium text-blue-900">
                  {feedback}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
