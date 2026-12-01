import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cloud,
  ExternalLink,
  Gauge,
  HardDrive,
  Info,
  Lock,
  Mail,
  Network,
  RefreshCw,
  Send,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { EngineConnectionStatus } from '../../types/workspace';
import { resolveApiUrl } from '../../services/apiBaseUrl';

interface NetworkSecurityViewProps {
  engineStatus: EngineConnectionStatus;
  activeRulesCount: number;
  onOpenSettings: () => void;
  onOpenPhoneGuard?: () => void;
}

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  type?: string;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface RealConnectionProbe {
  online: boolean;
  isHttps: boolean;
  host: string;
  effectiveType: string;
  connectionType: string;
  downlinkMbps: number | null;
  browserRttMs: number | null;
  measuredLatencyMs: number | null;
  jitterMs: number | null;
  qualityLabel: 'ممتاز' | 'جيد جداً' | 'متوسط' | 'ضعيف' | 'غير متصل';
  lastChecked: string;
}

interface SecurityAdvisorMessage {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  timestamp: string;
}

interface DefenseChecklistItem {
  id: string;
  title: string;
  detail: string;
  checked: boolean;
}

interface ServerInspectionSnapshot {
  checkedAt: string;
  host: {
    hostname: string;
    platform: string;
    uptimeSec: number;
    freeMemoryMb: number;
    totalMemoryMb: number;
    cpuCount: number;
  };
  ownNetworkInterfaces: Array<{
    name: string;
    address: string;
    family: string;
    internal: boolean;
  }>;
  authorizedLanNeighbors: Array<{
    ip: string;
    mac: string;
    iface: string;
  }>;
  pairedOwnerDevice: {
    deviceName: string;
    localIp: string;
    wifiSsid: string;
    gatewayIp: string;
    registeredEmailCount: number;
    authorizedByOwner: boolean;
    reportedAt: string;
  } | null;
  cloudflare: {
    workersConfigured: boolean;
    r2Configured: boolean;
    r2Bucket: string | null;
    workersSubdomain: string | null;
  };
  hostedArtifactsCount: number;
  recentArtifacts: Array<{
    slug: string;
    key: string;
    title: string;
    kind: string;
    storedInR2: boolean;
    liveUrl: string;
    createdAt: string;
  }>;
}

interface CloudflareVerifySnapshot {
  workersConfigured: boolean;
  r2Configured: boolean;
  r2Bucket: string | null;
  workersSubdomain: string | null;
  tokenVerified: boolean;
  tokenStatusMessage: string;
}

const DEFENSE_CHECKLIST_STORAGE = 'madar_network_defense_checklist_v1';

const INITIAL_DEFENSE_ITEMS: DefenseChecklistItem[] = [
  {
    id: 'def-wpa3',
    title: 'تفعيل تشفير WPA3 أو WPA2-AES في إعدادات الراوتر',
    detail: 'يمنع فك تشفير حركة الواي فاي المنزلية ويحمي الأجهزة المتصلة.',
    checked: true,
  },
  {
    id: 'def-wps',
    title: 'إيقاف ميزة WPS وتغيير كلمة مرور لوحة الراوتر الافتراضية',
    detail: 'يسد أشهر ثغرات الدخول غير المصرح به على شبكات الواي فاي.',
    checked: false,
  },
  {
    id: 'def-doh',
    title: 'تفعيل DNS المشفر (DNS-over-HTTPS) على الهاتف والمتصفح',
    detail: 'يحمي استعلامات التصفح من التنصت أو التوجيه الخاطئ على الشبكات العامة.',
    checked: true,
  },
  {
    id: 'def-2fa',
    title: 'تفعيل المصادقة الثنائية (2FA) على الإيميل والحسابات المهمة',
    detail: 'يمنع أي شخص من الدخول لحسابك حتى لو تم تسريب كلمة المرور.',
    checked: true,
  },
  {
    id: 'def-vpn-public',
    title: 'تجنب إدخال كلمات المرور أو الحسابات البنكية على شبكات واي فاي عامة مفتوحة',
    detail: 'الشبكات العامة غير المشفرة تزيد خطر الهجمات الوسيطة؛ استخدم بيانات الهاتف أو VPN موثوق.',
    checked: false,
  },
];

function getNavigatorConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

function translateConnectionType(raw?: string): string {
  switch (raw) {
    case 'wifi':
      return 'واي فاي (Wi-Fi)';
    case 'cellular':
      return 'بيانات الهاتف (Cellular)';
    case 'ethernet':
      return 'سلكي (Ethernet)';
    case 'none':
      return 'بدون اتصال';
    default:
      return 'غير مُفصح عنه من المتصفح';
  }
}

function generateEgyptianSecurityReply(
  question: string,
  probe: RealConnectionProbe,
  defenseScore: number,
  engineStatus: EngineConnectionStatus
): string {
  const q = question.toLowerCase();

  if (
    q.includes('باسورد') ||
    q.includes('كلمة سر') ||
    q.includes('قفل') ||
    q.includes('ايميل') ||
    q.includes('تجسس') ||
    (q.includes('اختراق') && (q.includes('غيري') || q.includes('شخص') || q.includes('جهاز') || q.includes('هاتف')))
  ) {
    return (
      'خلي بالك: مقدرش ولا ينفع أعرف أو أفك كلمة مرور أي هاتف عبر الواي فاي، ولا ألتقط إيميلات أو كلمات مرور أي شخص على الشبكة. ده ممنوع أمنياً وكمان غير ممكن تقنياً بسبب تشفير الهواتف. أما لو عايز الوكيل يتعامل مع موبايلك الشخصي إنت بشكل شرعي كإنسان، لازم تفتح القفل بنفسك الأول وتربطه بموافقتك عبر أداة أتمتة رسمية مصرّح بيها زي OpenClaw Mobile Node أو ADB over Wi-Fi.'
    );
  }

  if (q.includes('واي فاي') && (q.includes('كل الشبكات') || q.includes('الأجهزة') || q.includes('اي بي'))) {
    return (
      `بصراحة تامة: المتصفح جوه الموبايل أو الكمبيوتر معزول أمنياً، عشان كده مفيش أي موقع يقدر يعمل مسح لشبكات الواي فاي القريبة أو يجيب الـ IP الداخلي لبقية الموبايلات لوحده. ${
        engineStatus === 'connected'
          ? 'بس بما إن محرك التنفيذ مربوط، تقدر توصل واجهة الراوتر المصرّح بيها عشان تشوف أجهزتك إنت.'
          : 'اللي قدامنا دلوقتي هو قياس اتصالك الفعلي المباشر (الحالة: ' +
            probe.qualityLabel +
            ' وزمن الاستجابة ' +
            (probe.measuredLatencyMs ?? '--') +
            ' مللي ثانية)، ولو عايز تراقب أجهزتك إنت فعلياً افتح صفحة إدارة الراوتر الرسمية (زي 192.168.1.1) أو اربط وكيل شبكة محلّي مصرّح به.'
      }`
    );
  }

  if (q.includes('جودة') || q.includes('سرعة') || q.includes('نت') || q.includes('اتصال') || q.includes('بطيء')) {
    return `نتيجة الفحص الحقيقي لاتصالك دلوقتي: الحالة "${probe.qualityLabel}"، زمن الاستجابة الفعلي ${
      probe.measuredLatencyMs !== null ? `${probe.measuredLatencyMs} مللي ثانية` : 'غير مقاس'
    }، والتذبذب (Jitter) ${
      probe.jitterMs !== null ? `${probe.jitterMs} مللي ثانية` : '--'
    }${
      probe.downlinkMbps !== null
        ? `، وسرعة التنزيل التقديرية من المتصفح ${probe.downlinkMbps} ميجابت/ثانية`
        : ''
    }. ${
      (probe.measuredLatencyMs ?? 0) > 180
        ? 'الاستجابة عالية شوية؛ جرّب تقرّب من الراوتر أو تقفل التحميلات في الخلفية.'
        : 'الخط مستقر وجاهز لتشغيل مهام الوكيل بدون تقطيع.'
    }`;
  }

  if (q.includes('حماية') || q.includes('هجمات') || q.includes('تأمين') || q.includes('موبايل') || q.includes('هاتف')) {
    return `مؤشر جاهزية الأمان الدفاعي عندك دلوقتي ${defenseScore}%. عشان تأمن موبايلك وشبكتك فعلياً: 1) اتأكد إن الاتصال مشفر بـ HTTPS (${
      probe.isHttps ? 'مفعل حالياً عندك ✓' : 'انتبه: الاتصال غير مشفر!'
    }). 2) اقفل WPS في الراوتر وفعّل تشفير WPA3 أو WPA2-AES. 3) فعّل DNS المشفر DoH على الموبايل. 4) لو لاحظت استهلاك غريب أو جهاز مش بتاعك في جدول الراوتر، غيّر باسورد الواي فاي فوراً وحط باسورد طويل.`;
  }

  return `أنا متابع حالة الاتصال الفعلي عندك (${probe.qualityLabel} · ${
    probe.measuredLatencyMs ?? '--'
  } مللي ثانية · تشفير ${probe.isHttps ? 'HTTPS آمن' : 'غير مشفر'}) ومستوى جاهزيتك الدفاعية ${defenseScore}%. اسألني عن جودة الاتصال، تأمين الواي فاي ضد المتطفلين، حماية موبايلك من الشبكات العامة، أو فحص أمان التصفح وهرد عليك فوراً بالخطوات العملية.`;
}

export function NetworkSecurityView({
  engineStatus,
  activeRulesCount,
  onOpenSettings,
  onOpenPhoneGuard,
}: NetworkSecurityViewProps) {
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<RealConnectionProbe>(() => {
    const conn = getNavigatorConnection();
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return {
      online,
      isHttps:
        typeof window !== 'undefined' ? window.isSecureContext : false,
      host: typeof window !== 'undefined' ? window.location.host : '',
      effectiveType: conn?.effectiveType?.toUpperCase() ?? 'غير متاح',
      connectionType: translateConnectionType(conn?.type),
      downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
      browserRttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
      measuredLatencyMs: null,
      jitterMs: null,
      qualityLabel: online ? 'جيد جداً' : 'غير متصل',
      lastChecked: 'بانتظار القياس',
    };
  });

  const [checklist, setChecklist] = useState<DefenseChecklistItem[]>(() => {
    if (typeof window === 'undefined') return INITIAL_DEFENSE_ITEMS;
    try {
      const raw = window.localStorage.getItem(DEFENSE_CHECKLIST_STORAGE);
      if (!raw) return INITIAL_DEFENSE_ITEMS;
      const parsed = JSON.parse(raw) as DefenseChecklistItem[];
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : INITIAL_DEFENSE_ITEMS;
    } catch {
      return INITIAL_DEFENSE_ITEMS;
    }
  });

  const [questionInput, setQuestionInput] = useState('');
  const [messages, setMessages] = useState<SecurityAdvisorMessage[]>([
    {
      id: 'sec-welcome',
      sender: 'agent',
      text: 'أهلاً بيك في مركز أمان الشبكة والاتصال! عملتلك فحص حقيقي للاتصال على جهازك دلوقتي. اسألني عن جودة النت، إزاي تأمّن الواي فاي والموبايل من الهجمات، أو لو لاحظت أي حاجة غريبة على شبكتك.',
      timestamp: new Date().toTimeString().slice(0, 8),
    },
  ]);

  const [serverInspect, setServerInspect] = useState<ServerInspectionSnapshot | null>(null);
  const [cfVerify, setCfVerify] = useState<CloudflareVerifySnapshot | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [telemetrySubmitting, setTelemetrySubmitting] = useState(false);
  const [telemetryNotice, setTelemetryNotice] = useState<string | null>(null);
  const [telemetryForm, setTelemetryForm] = useState({
    deviceName: 'هاتف حماده العميد المقترن',
    localIp: '192.168.1.25',
    wifiSsid: 'Home-WiFi-Authorized',
    gatewayIp: '192.168.1.1',
    registeredEmailCount: 2,
    authorizedByOwner: true,
  });

  const loadAuthorizedServerState = useCallback(async (verifyCloudflare = false) => {
    setInspectLoading(true);
    try {
      const [inspectRes, cfRes] = await Promise.all([
        fetch(resolveApiUrl('/api/server/inspect')),
        fetch(resolveApiUrl(`/api/cloudflare/status${verifyCloudflare ? '?verify=1' : ''}`)),
      ]);
      if (inspectRes.ok) {
        const data = (await inspectRes.json()) as { ok?: boolean } & ServerInspectionSnapshot;
        if (data.ok) {
          setServerInspect(data);
        }
      }
      if (cfRes.ok) {
        const cfData = (await cfRes.json()) as { ok?: boolean } & CloudflareVerifySnapshot;
        if (cfData.ok) {
          setCfVerify(cfData);
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setInspectLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAuthorizedServerState(false);
  }, [loadAuthorizedServerState]);

  const handleRegisterOwnerDeviceTelemetry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!telemetryForm.authorizedByOwner || telemetrySubmitting) return;
    setTelemetrySubmitting(true);
    setTelemetryNotice(null);
    try {
      const res = await fetch(resolveApiUrl('/api/android/device-telemetry'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(telemetryForm),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setTelemetryNotice('تم تسجيل قراءة جهازك المقترن بموافقتك وإضافتها لفحص السيرفر الحي ✅');
        setTelemetryOpen(false);
        await loadAuthorizedServerState(false);
      } else {
        setTelemetryNotice(data.error || 'تعذر تسجيل قراءة الجهاز المقترن.');
      }
    } catch {
      setTelemetryNotice('تعذر الاتصال بالخادم لتحديث قراءة الجهاز المقترن.');
    } finally {
      setTelemetrySubmitting(false);
    }
  };

  const runLiveConnectionProbe = useCallback(async () => {
    setProbing(true);
    const conn = getNavigatorConnection();
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const isHttps = typeof window !== 'undefined' ? window.isSecureContext : false;
    const host = typeof window !== 'undefined' ? window.location.host : '';

    if (!online) {
      setProbe({
        online: false,
        isHttps,
        host,
        effectiveType: 'غير متصل',
        connectionType: 'بدون اتصال',
        downlinkMbps: null,
        browserRttMs: null,
        measuredLatencyMs: null,
        jitterMs: null,
        qualityLabel: 'غير متصل',
        lastChecked: new Date().toTimeString().slice(0, 8),
      });
      setProbing(false);
      return;
    }

    const samples: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now();
      try {
        await fetch(`/manifest.webmanifest?probe=${Date.now()}-${i}`, {
          cache: 'no-store',
        });
        samples.push(Math.round(performance.now() - start));
      } catch {
        // Ignore single sample failure
      }
    }

    const avgLatency =
      samples.length > 0
        ? Math.round(samples.reduce((sum, v) => sum + v, 0) / samples.length)
        : typeof conn?.rtt === 'number'
          ? conn.rtt
          : null;

    const jitter =
      samples.length > 1
        ? Math.round(Math.max(...samples) - Math.min(...samples))
        : 0;

    let quality: RealConnectionProbe['qualityLabel'] = 'جيد جداً';
    if (!online) quality = 'غير متصل';
    else if (avgLatency !== null) {
      if (avgLatency <= 80) quality = 'ممتاز';
      else if (avgLatency <= 160) quality = 'جيد جداً';
      else if (avgLatency <= 320) quality = 'متوسط';
      else quality = 'ضعيف';
    }

    setProbe({
      online,
      isHttps,
      host,
      effectiveType: conn?.effectiveType?.toUpperCase() ?? 'غير متاح',
      connectionType: translateConnectionType(conn?.type),
      downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
      browserRttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
      measuredLatencyMs: avgLatency,
      jitterMs: samples.length > 1 ? jitter : null,
      qualityLabel: quality,
      lastChecked: new Date().toTimeString().slice(0, 8),
    });
    setProbing(false);
  }, []);

  useEffect(() => {
    void runLiveConnectionProbe();
    const conn = getNavigatorConnection();
    const onChange = () => {
      void runLiveConnectionProbe();
    };
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    conn?.addEventListener?.('change', onChange);
    return () => {
      window.removeEventListener('online', onChange);
      window.removeEventListener('offline', onChange);
      conn?.removeEventListener?.('change', onChange);
    };
  }, [runLiveConnectionProbe]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFENSE_CHECKLIST_STORAGE, JSON.stringify(checklist));
    } catch {
      // Ignore storage failures
    }
  }, [checklist]);

  const defenseScore = Math.round(
    (checklist.filter((c) => c.checked).length / checklist.length) * 100
  );

  const askSecurityAgent = (textToAsk: string) => {
    const clean = textToAsk.trim();
    if (!clean) return;
    const nowTime = new Date().toTimeString().slice(0, 8);
    const replyText = generateEgyptianSecurityReply(
      clean,
      probe,
      defenseScore,
      engineStatus
    );

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: 'user', text: clean, timestamp: nowTime },
      {
        id: `a-${Date.now() + 1}`,
        sender: 'agent',
        text: replyText,
        timestamp: nowTime,
      },
    ]);
    setQuestionInput('');
  };

  const QUICK_QUESTIONS = [
    'جودة الاتصال عندي عاملة إزاي دلوقتي؟',
    'إزاي أحمي شبكة الواي فاي من الاختراق؟',
    'إزاي أأمن موبايلي من هجمات الشبكات العامة؟',
    'ليه مش ظاهر كل الأجهزة المتصلة بالواي فاي؟',
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            أمان الشبكة وفحص جودة الاتصال
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            فحص فعلي وحقيقي لجودة الاتصال والتشفير على جهازك، مع تحصين دفاعي ومستشار أمان تفاعلي بالعامية المصرية.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onOpenPhoneGuard && (
            <button
              type="button"
              onClick={onOpenPhoneGuard}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs sm:text-sm font-bold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              <span>حارس الهاتف وفحص التطبيقات</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void runLiveConnectionProbe()}
            disabled={probing}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:opacity-95 disabled:opacity-60 whitespace-nowrap shadow-sm"
          >
            <RefreshCw
              className={`h-4 w-4 ${probing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{probing ? 'جاري الفحص الفعلي...' : 'فحص الاتصال الآن'}</span>
          </button>
        </div>
      </div>

      {/* Real Browser Telemetry Cards */}
      <section
        aria-label="القياسات الفعلية للاتصال"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <div className="glass-panel rounded-2xl p-4 border-emerald-200/80 bg-gradient-to-br from-emerald-50/80 to-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-800">حالة وجودة الاتصال</span>
            {probe.online ? (
              <Wifi className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <WifiOff className="h-4 w-4 text-red-600" aria-hidden="true" />
            )}
          </div>
          <p className="mt-2 text-lg sm:text-xl font-bold text-slate-900">
            {probe.qualityLabel}
          </p>
          <p className="mt-1 text-[11px] text-slate-600">{probe.connectionType}</p>
        </div>

        <div className="glass-panel rounded-2xl p-4 border-blue-200/80 bg-gradient-to-br from-blue-50/80 to-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-blue-800">زمن الاستجابة الفعلي</span>
            <Gauge className="h-4 w-4 text-blue-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-lg sm:text-xl font-bold text-blue-700 font-mono tabular-nums">
            {probe.measuredLatencyMs !== null ? `${probe.measuredLatencyMs} ms` : '--'}
          </p>
          <p className="mt-1 text-[11px] text-slate-600">
            التذبذب:{' '}
            <span className="font-mono tabular-nums">
              {probe.jitterMs !== null ? `${probe.jitterMs} ms` : '--'}
            </span>
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 border-amber-200/80 bg-gradient-to-br from-amber-50/80 to-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-amber-800">السرعة والشبكة</span>
            <Activity className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-lg sm:text-xl font-bold text-slate-900 font-mono tabular-nums">
            {probe.downlinkMbps !== null ? `${probe.downlinkMbps} Mbps` : probe.effectiveType}
          </p>
          <p className="mt-1 text-[11px] text-slate-600">
            النوع الفعّال: {probe.effectiveType} · فحص {probe.lastChecked}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 border-sky-200/80 bg-gradient-to-br from-sky-50/80 to-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-sky-800">تشفير الجلسة والأمان</span>
            <Lock
              className={`h-4 w-4 ${probe.isHttps ? 'text-emerald-600' : 'text-red-600'}`}
              aria-hidden="true"
            />
          </div>
          <p className="mt-2 text-lg sm:text-xl font-bold text-slate-900">
            {probe.isHttps ? 'مشفر (HTTPS)' : 'غير مشفر'}
          </p>
          <p className="mt-1 text-[11px] text-slate-600">
            جاهزية الدفاع: {defenseScore}% · {activeRulesCount} قواعد حماية
          </p>
        </div>
      </section>

      {/* Honest Boundary & Authorized Local Agent Card */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 border-amber-200/90 bg-gradient-to-l from-amber-50/60 via-white to-blue-50/50 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 border border-amber-200">
            <Info className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <h2 className="font-bold text-slate-900">
              حدود المتصفح الحقيقية وحماية الخصوصية على الشبكة
            </h2>
            <p>
              المتصفح يعرض لك هنا القياسات <strong>الحقيقية فقط</strong> لاتصال جهازك (الاستجابة، السرعة التقديرية، وتشفير HTTPS) دون اختراع أي أجهزة أو عناوين IP وهمية.
            </p>
            <p>
              لأسباب أمنية في أنظمة الهواتف والمتصفحات، لا يمكن لموقع ويب مسح شبكات الواي فاي المحيطة أو سحب عناوين IP الخاصة بالهواتف الأخرى بدون ربط <strong>وكيل شبكة محلي مصرّح به على الراوتر</strong>، كما يُمنع تماماً كسر أو معرفة كلمات مرور الهواتف أو التقاط إيميلات المستخدمين الآخرين. التحكم في هاتفك الشخصي يتطلب فتح القفل من قِبَلك أولاً ثم إقرانه رسمياً بعقدة أتمتة معتمدة.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-slate-700">
            <Smartphone className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span>
              حالة وكيل مراقبة الشبكة المصرّح به:{' '}
              <strong className={engineStatus === 'connected' ? 'text-emerald-700' : 'text-amber-700'}>
                {engineStatus === 'connected'
                  ? 'متصل بالخادم المحلي'
                  : 'غير متصل بعد (تظهر قياسات المتصفح الفعلية فقط)'}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
          >
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>إعدادات الربط</span>
          </button>
        </div>
      </section>

      {/* Authorized Server + Cloudflare Workers/R2 + Own Paired Device Inspection */}
      <section className="glass-panel-elevated rounded-2xl border-indigo-200/90 bg-gradient-to-l from-indigo-50/50 via-white to-emerald-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white shadow-xs">
              <Server className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                إدارة السيرفر، Cloudflare / R2، والشبكة المصرح بها + الهاتف المقترن
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                فحص حي لموارد الخادم، واجهات الشبكة المحلية المصرح بها، حالة ربط Cloudflare Workers ومخزن R2، وقراءة جهازك الشخصي المقترن بموافقتك الصريحة فقط.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={inspectLoading}
              onClick={() => void loadAuthorizedServerState(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${inspectLoading ? 'animate-spin' : ''}`} />
              <span>{inspectLoading ? 'جاري الفحص...' : 'فحص السيرفر و Cloudflare و R2 الآن'}</span>
            </button>
          </div>
        </div>

        {/* Summary Metrics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
            <div className="flex items-center justify-between text-slate-500">
              <span>الخادم الفعلي</span>
              <Server className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="font-bold text-slate-900 font-mono truncate" dir="ltr">
              {serverInspect?.host.hostname ?? '...'}
            </p>
            <p className="text-[11px] text-slate-600">
              الرام المتاح:{' '}
              <span className="font-mono font-semibold">
                {serverInspect
                  ? `${serverInspect.host.freeMemoryMb}/${serverInspect.host.totalMemoryMb} MB`
                  : '--'}
              </span>{' '}
              · تشغيل{' '}
              <span className="font-mono">
                {serverInspect ? `${Math.round(serverInspect.host.uptimeSec / 60)} د` : '--'}
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
            <div className="flex items-center justify-between text-slate-500">
              <span>Cloudflare Workers</span>
              <Cloud className="h-4 w-4 text-amber-600" />
            </div>
            <p
              className={`font-bold ${
                cfVerify?.tokenVerified
                  ? 'text-emerald-700'
                  : serverInspect?.cloudflare.workersConfigured
                    ? 'text-blue-700'
                    : 'text-amber-700'
              }`}
            >
              {cfVerify?.tokenVerified
                ? 'متصل ومُعتمد ✅'
                : serverInspect?.cloudflare.workersConfigured
                  ? 'مهيأ بانتظار التحقق'
                  : 'بانتظار مفاتيح Secrets'}
            </p>
            <p className="text-[11px] text-slate-600 truncate">
              {cfVerify?.tokenStatusMessage ?? 'اضغط فحص السيرفر للتحقق المباشر'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
            <div className="flex items-center justify-between text-slate-500">
              <span>مخزن R2 ("أرتو")</span>
              <HardDrive className="h-4 w-4 text-emerald-600" />
            </div>
            <p
              className={`font-bold ${
                serverInspect?.cloudflare.r2Configured ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {serverInspect?.cloudflare.r2Configured
                ? `متصل (${serverInspect.cloudflare.r2Bucket ?? 'R2'}) ✅`
                : 'بث مباشر محلي (أضف R2 في Secrets)'}
            </p>
            <p className="text-[11px] text-slate-600">
              روابط مستضافة جاهزة: {serverInspect?.hostedArtifactsCount ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
            <div className="flex items-center justify-between text-slate-500">
              <span>هاتفك المقترن بموافقتك</span>
              <Mail className="h-4 w-4 text-blue-600" />
            </div>
            <p className="font-bold text-slate-900 truncate">
              {serverInspect?.pairedOwnerDevice
                ? `${serverInspect.pairedOwnerDevice.localIp} · ${serverInspect.pairedOwnerDevice.registeredEmailCount} إيميل`
                : 'غير مسجّل بعد'}
            </p>
            <p className="text-[11px] text-slate-600">
              {serverInspect?.pairedOwnerDevice
                ? `${serverInspect.pairedOwnerDevice.wifiSsid} (${serverInspect.pairedOwnerDevice.reportedAt})`
                : 'خاص بهاتف العميد المصرح به فقط'}
            </p>
          </div>
        </div>

        {/* Own Interfaces + Authorized ARP Cache + Owner Paired Device Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                <Network className="h-4 w-4 text-blue-600" />
                <span>واجهات الخادم وعقد الشبكة المصرح بها (LAN / ARP)</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {serverInspect?.checkedAt ?? ''}
              </span>
            </div>

            {serverInspect && serverInspect.ownNetworkInterfaces.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {serverInspect.ownNetworkInterfaces.map((ni, idx) => (
                  <span
                    key={`${ni.name}-${idx}`}
                    dir="ltr"
                    className="rounded-lg border border-blue-200 bg-blue-50/70 px-2 py-0.5 font-mono text-[11px] text-blue-900"
                  >
                    {ni.name}: {ni.address}
                  </span>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <span className="block text-[11px] font-semibold text-slate-700">
                الأجهزة الظاهرة في ذاكرة الشبكة المحلية للخادم (/proc/net/arp):
              </span>
              {serverInspect && serverInspect.authorizedLanNeighbors.length > 0 ? (
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {serverInspect.authorizedLanNeighbors.map((n, idx) => (
                    <div
                      key={`${n.ip}-${idx}`}
                      dir="ltr"
                      className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700"
                    >
                      <span>{n.ip}</span>
                      <span className="text-slate-500">{n.mac} ({n.iface})</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  لا توجد أجهزة خارجية مسجلة في جدول الشبكة المحلية الحالي للخادم.
                </p>
              )}
            </div>

            <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 leading-relaxed">
              حدود الأمان الصارمة: لا يخترق التطبيق أي شبكة واي فاي خارجية ولا يفحص هواتف الغير؛ يقتصر الفحص على سيرفرك المصرح به وجهازك الشخصي المقترن بموافقتك.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                <Smartphone className="h-4 w-4 text-emerald-600" />
                <span>قراءة هاتفك المقترن والروابط المخزنة في R2</span>
              </span>
              <button
                type="button"
                onClick={() => setTelemetryOpen((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
              >
                <span>{telemetryOpen ? 'إغلاق النموذج' : 'إرسال قراءة جهازي المقترن بموافقتي'}</span>
              </button>
            </div>

            {telemetryNotice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900">
                {telemetryNotice}
              </div>
            )}

            {telemetryOpen && (
              <form onSubmit={(e) => void handleRegisterOwnerDeviceTelemetry(e)} className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={telemetryForm.deviceName}
                    onChange={(e) => setTelemetryForm((f) => ({ ...f, deviceName: e.target.value }))}
                    placeholder="اسم جهازك"
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={telemetryForm.localIp}
                    onChange={(e) => setTelemetryForm((f) => ({ ...f, localIp: e.target.value }))}
                    placeholder="192.168.1.25"
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 text-left"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={telemetryForm.wifiSsid}
                    onChange={(e) => setTelemetryForm((f) => ({ ...f, wifiSsid: e.target.value }))}
                    placeholder="SSID الواي فاي الخاص بك"
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 text-left"
                  />
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={telemetryForm.registeredEmailCount}
                    onChange={(e) =>
                      setTelemetryForm((f) => ({
                        ...f,
                        registeredEmailCount: Number(e.target.value || 0),
                      }))
                    }
                    placeholder="عدد الإيميلات على هاتفك"
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={telemetryForm.authorizedByOwner}
                    onChange={(e) =>
                      setTelemetryForm((f) => ({ ...f, authorizedByOwner: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                  />
                  <span>أقرّ أن هذا هاتفي الشخصي المقترن بموافقتي الصريحة</span>
                </label>
                <button
                  type="submit"
                  disabled={!telemetryForm.authorizedByOwner || telemetrySubmitting}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <span>{telemetrySubmitting ? 'جاري التسجيل...' : 'تأكيد وإرسال قراءة هاتفي'}</span>
                </button>
              </form>
            )}

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-slate-700">
                أحدث الملفات والفيديوهات المرفوعة (R2 / الروابط الحية):
              </span>
              {serverInspect && serverInspect.recentArtifacts.length > 0 ? (
                <div className="max-h-32 overflow-y-auto space-y-1.5">
                  {serverInspect.recentArtifacts.map((art) => (
                    <div
                      key={art.slug}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 truncate">{art.title}</p>
                        <p className="text-[10px] text-slate-500 font-mono truncate" dir="ltr">
                          {art.key} · {art.storedInR2 ? 'R2' : 'Hosted'} · {art.createdAt}
                        </p>
                      </div>
                      <a
                        href={art.liveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-blue-200 bg-white px-2 text-[10px] font-bold text-blue-700 hover:bg-blue-50"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>فتح</span>
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  لم يتم رفع فيديوهات أو تطبيقات بعد — أرسل طلباً على الواتساب أو من المحادثة الشاملة وسيظهر الرابط هنا فوراً.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Defense Hardening Checklist + Interactive Egyptian Security Agent */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Defensive Checklist */}
        <section className="lg:col-span-5 glass-panel rounded-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-emerald-50/60 px-4 py-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">
                تحصين الهاتف والشبكة ضد الاختراق
              </h2>
            </div>
            <span className="font-mono tabular-nums text-xs font-bold text-emerald-700">
              {defenseScore}%
            </span>
          </div>

          <div className="p-3.5 space-y-2.5">
            {checklist.map((item) => (
              <label
                key={item.id}
                className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                  item.checked
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={() =>
                    setChecklist((prev) =>
                      prev.map((c) =>
                        c.id === item.id ? { ...c, checked: !c.checked } : c
                      )
                    )
                  }
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-slate-900">{item.title}</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              </label>
            ))}
          </div>
        </section>

        {/* Interactive Egyptian Arabic Security Advisor */}
        <section className="lg:col-span-7 glass-panel-elevated rounded-2xl overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-gradient-to-l from-blue-50 via-white to-rose-50/60 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-emerald-500 text-white shadow-xs">
                <Bot className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  مستشار الأمان والتعرف على الهجمات (بالعامية المصرية)
                </h2>
                <p className="text-[11px] text-slate-600">
                  اسأل الوكيل عن حماية شبكتك أو هاتفك أو تحليل جودة الاتصال الحالية
                </p>
              </div>
            </div>
            <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" aria-hidden="true" />
          </div>

          <div className="p-3 border-b border-slate-200/70 bg-slate-50/70 flex flex-wrap gap-1.5">
            {QUICK_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => askSecurityAgent(q)}
                className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 transition-colors text-right"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="p-4 space-y-3 max-h-[320px] min-h-[220px] overflow-y-auto bg-white/70">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col gap-1 ${
                  msg.sender === 'user' ? 'items-start' : 'items-end'
                }`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                    msg.sender === 'user'
                      ? 'bg-blue-600 text-white rounded-tr-xs'
                      : 'border border-emerald-200 bg-emerald-50/70 text-slate-900 rounded-tl-xs'
                  }`}
                >
                  {msg.sender === 'agent' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 mb-1">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      <span>رد وكيل الأمان</span>
                    </span>
                  )}
                  <p>{msg.text}</p>
                </div>
                <span className="font-mono text-[10px] text-slate-400 px-1">
                  {msg.timestamp}
                </span>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askSecurityAgent(questionInput);
            }}
            className="flex items-center gap-2 border-t border-slate-200/80 bg-white p-3"
          >
            <input
              type="text"
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
              placeholder="اسأل الوكيل عن حماية الواي فاي أو أمان الهاتف أو جودة الاتصال..."
              className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 text-xs font-bold text-white hover:opacity-95 shrink-0"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>اسأل الوكيل</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
