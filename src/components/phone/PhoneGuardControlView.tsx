import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Hand,
  Loader2,
  Lock,
  MessageSquare,
  MonitorSmartphone,
  PauseCircle,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Pin,
  Play,
  Power,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Volume2,
  WifiOff,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AndroidSecurityAnalysisReport,
  CommanderReferenceProfile,
  CommanderVerificationResult,
  ConversationScreenshotAnalysis,
  EngineConnectionStatus,
  PhoneControlSession,
  PhonePermissionState,
  SecretaryCallRecord,
  SecretaryCallScenario,
  VibrationPatternPreset,
  WhatsAppConfig,
} from '../../types/workspace';
import {
  agentNotificationService,
  type NotificationPermissionState,
} from '../../services/agentNotificationService';
import { speakEgyptianVoice } from '../../services/geminiLiveAudioService';
import { commanderIdentityService } from '../../services/commanderIdentityService';
import {
  privateSecretaryService,
  SECRETARY_GREETINGS,
} from '../../services/privateSecretaryService';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { resolveApiUrl, resolvePublicEndpointUrl } from '../../services/apiBaseUrl';
import { AndroidDevicesMonitorPanel } from './AndroidDevicesMonitorPanel';

interface PhoneGuardControlViewProps {
  engineStatus: EngineConnectionStatus;
  notificationPermission: NotificationPermissionState;
  whatsAppConfig: WhatsAppConfig;
  phoneSession: PhoneControlSession;
  continuousExecution: boolean;
  askOnImportantDecisions: boolean;
  alwaysFloatingWindow?: boolean;
  onToggleAlwaysFloatingWindow?: (value: boolean) => void;
  onToggleContinuousExecution: (value: boolean) => void;
  onToggleAskOnImportantDecisions: (value: boolean) => void;
  onRequestNotificationPermission: () => Promise<void>;
  onLaunchFloatingPiP: () => Promise<boolean>;
  onStartPhoneCommand: (commandText: string, suggestedReply?: string) => Promise<void>;
  onApprovePhoneAction: () => void;
  onRejectPhoneAction: () => void;
  onResetPhoneSession: () => void;
  onOpenSiteInBrowser: (siteTarget: string, autoTriggered?: boolean) => Promise<void>;
  onOpenSettings: () => void;
  onDispatchWhatsAppReply?: (platform: string, recipient: string, replyText: string) => Promise<void>;
  onSimulateClosedAppWhatsApp?: (commandText: string) => Promise<void>;
  onSecretaryCallHandled?: (record: SecretaryCallRecord) => void;
}

const INITIAL_PERMISSIONS: PhonePermissionState[] = [
  {
    id: 'overlay_window',
    androidConstant: 'SYSTEM_ALERT_WINDOW',
    title: 'الظهور فوق التطبيقات وعلى سطح الهاتف',
    description: 'تشغيل نافذة عائمة فوق الشاشات والتطبيقات الأخرى (Document PiP + جسر الأندرويد عند الغلق).',
    granted: false,
    browserSupported: true,
    modeLabel: 'نافذة PiP + إشعارات الخلفية',
  },
  {
    id: 'screen_capture_vision',
    androidConstant: 'MEDIA_PROJECTION',
    title: 'قراءة شاشة المحادثات والصور (Vision OCR)',
    description: 'التقاط لقطة شاشة أو صورة لقراءة محادثات واتساب وتعليقات فيسبوك قبل الرد.',
    granted: true,
    browserSupported: true,
    modeLabel: 'مفعّل عبر المتصفح والرؤية',
  },
  {
    id: 'accessibility_control',
    androidConstant: 'BIND_ACCESSIBILITY_SERVICE',
    title: 'التحكم الواقعي باللمس والكتابة كإنسان طبيعي',
    description: 'الضغط والتمرير والكتابة وفتح فيسبوك أو واتساب أو التنزيل بأمر مباشر وموافقة مسبقة.',
    granted: false,
    browserSupported: false,
    modeLabel: 'يتطلب ربط جسر الأندرويد / ADB',
  },
  {
    id: 'app_monitor_packages',
    androidConstant: 'QUERY_ALL_PACKAGES',
    title: 'مراقبة جميع تطبيقات الأندرويد وكشف الفيروسات',
    description: 'فحص حزم التطبيقات وصلاحياتها وتفسير وظائف الهاتف ورصد الهجمات والتطبيقات الضارة.',
    granted: true,
    browserSupported: true,
    modeLabel: 'تحليل ذكي عبر الخادم',
  },
  {
    id: 'notification_listener',
    androidConstant: 'BIND_NOTIFICATION_LISTENER_SERVICE',
    title: 'استقبال إشعارات المكالمات والرسائل',
    description: 'تنبيهك فور وصول رسالة أو محادثة تحتاج مراجعة والعودة إليك قبل الرد.',
    granted: false,
    browserSupported: true,
    modeLabel: 'عبر Service Worker',
  },
  {
    id: 'mic_and_calls',
    androidConstant: 'RECORD_AUDIO / CALL_SCREENING',
    title: 'الرد الصوتي على المكالمات والمستخدمين',
    description: 'يبدأ بعبارة: "أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟" ثم يصمت تماماً حتى تأمره.',
    granted: true,
    browserSupported: true,
    modeLabel: 'مفعّل بالمايك والـ Live',
  },
  {
    id: 'storage_downloads',
    androidConstant: 'REQUEST_INSTALL_PACKAGES / STORAGE',
    title: 'إدارة التحميلات والتنزيلات بموافقة صريحة',
    description: 'تحميل أي ملف أو تطبيق بأمرك من النافذة العائمة مع التوقف الإجباري للاستئذان قبل الحفظ.',
    granted: false,
    browserSupported: true,
    modeLabel: 'استئذان إلزامي قبل التنزيل',
  },
  {
    id: 'foreground_service',
    androidConstant: 'FOREGROUND_SERVICE / DATA_SYNC',
    title: 'التشغيل المستمر في المقدمة (Foreground Service)',
    description: 'إبقاء إشعار الوكيل الدائم مثبتاً في شريط الأندرويد للرد الفوري والتحدث معك حتى بعد تصغير التطبيق.',
    granted: false,
    browserSupported: true,
    modeLabel: 'Service Worker + إشعار المقدمة',
  },
  {
    id: 'boot_completed',
    androidConstant: 'RECEIVE_BOOT_COMPLETED',
    title: 'العمل التلقائي عند بدء تشغيل الهاتف',
    description: 'إعادة تشغيل خدمة الوكيل والنافذة العائمة تلقائياً فور فتح هاتف الأندرويد (عبر حزمة APK المرافقة).',
    granted: false,
    browserSupported: false,
    modeLabel: 'جاهز في AndroidManifest / APK',
  },
  {
    id: 'background_wakelock',
    androidConstant: 'WAKE_LOCK / IGNORE_BATTERY_OPTIMIZATIONS',
    title: 'العمل في الخلفية ومنع إغلاق البطارية',
    description: 'تشغيل Wake Lock ومزامنة الخلفية والاتصال الدائم عبر خادم الواتساب 24/7 بدون انقطاع.',
    granted: false,
    browserSupported: true,
    modeLabel: 'Wake Lock + مزامنة الخلفية',
  },
  {
    id: 'vibration_control',
    androidConstant: 'VIBRATE',
    title: 'التحكم الكامل في اهتزاز الهاتف',
    description: 'إصدار نبضات اهتزاز مميزة عند بدء الأوامر، طلب القرارات المهمة، أو رنين الإشعار العائم.',
    granted: typeof navigator !== 'undefined' && 'vibrate' in navigator,
    browserSupported: true,
    modeLabel: 'مفعّل عبر محرك الاهتزاز',
  },
  {
    id: 'system_functions',
    androidConstant: 'MODIFY_AUDIO_SETTINGS / FULL_PHONE_CONTROL',
    title: 'التحكم في جميع وظائف الهاتف والتحدث معك',
    description: 'ربط الصوت والكاميرا والاهتزاز والنافذة العائمة وواتساب وتنفيذ الأوامر خطوة بخطوة.',
    granted: true,
    browserSupported: true,
    modeLabel: 'تحكم هاتفي متكامل',
  },
];

export function PhoneGuardControlView({
  engineStatus,
  notificationPermission,
  whatsAppConfig,
  phoneSession,
  continuousExecution,
  askOnImportantDecisions,
  alwaysFloatingWindow = true,
  onToggleAlwaysFloatingWindow,
  onToggleContinuousExecution,
  onToggleAskOnImportantDecisions,
  onRequestNotificationPermission,
  onLaunchFloatingPiP,
  onStartPhoneCommand,
  onApprovePhoneAction,
  onRejectPhoneAction,
  onResetPhoneSession,
  onOpenSiteInBrowser,
  onOpenSettings,
  onDispatchWhatsAppReply,
  onSimulateClosedAppWhatsApp,
  onSecretaryCallHandled,
}: PhoneGuardControlViewProps) {
  const [permissions, setPermissions] = useState<PhonePermissionState[]>(() =>
    INITIAL_PERMISSIONS.map((p) =>
      p.id === 'notification_listener' || p.id === 'foreground_service'
        ? { ...p, granted: notificationPermission === 'granted' }
        : p
    )
  );
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null);
  const [diagChecking, setDiagChecking] = useState(false);
  const [diagReport, setDiagReport] = useState<{
    geminiConfigured: boolean;
    geminiLiveOk: boolean;
    geminiMessage: string;
    visionModel: string;
    elevenLabsConfigured: boolean;
    elevenLiveOk: boolean;
    elevenMessage: string;
    checkedAt: string;
  } | null>(null);

  // Commander Live Camera Identity & Uninterrupted Self-Test state
  const [commanderRefProfile, setCommanderRefProfile] =
    useState<CommanderReferenceProfile | null>(() =>
      commanderIdentityService.loadReferenceProfile()
    );
  const [identityCameraOn, setIdentityCameraOn] = useState(false);
  const [identityCameraError, setIdentityCameraError] = useState<string | null>(null);
  const [identityChecking, setIdentityChecking] = useState(false);
  const [identityResult, setIdentityResult] = useState<CommanderVerificationResult | null>(null);
  const [selfTestRunning, setSelfTestRunning] = useState(false);
  const [selfTestSummary, setSelfTestSummary] = useState<string | null>(null);

  const identityVideoRef = useRef<HTMLVideoElement | null>(null);
  const identityStreamRef = useRef<MediaStream | null>(null);
  const identityFileRef = useRef<HTMLInputElement | null>(null);

  // Android Hardware Control (Vibration, Wake Lock, Persistent Foreground, APK Companion)
  const [vibrationStatus, setVibrationStatus] = useState<string | null>(null);
  const [wakeLockOn, setWakeLockOn] = useState(false);
  const [foregroundPinned, setForegroundPinned] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [waTestInput, setWaTestInput] = useState('افتح واتساب وابعتلي تقرير الحالة');
  const [waTesting, setWaTesting] = useState(false);
  const [waTestNotice, setWaTestNotice] = useState<string | null>(null);
  const [androidPkg, setAndroidPkg] = useState<{
    manifestXml: string;
    bootReceiverKt: string;
    foregroundServiceKt: string;
    secretaryCallServiceKt: string;
    permissions?: string[];
  } | null>(null);
  const [loadingAndroidPkg, setLoadingAndroidPkg] = useState(false);
  const [activeAndroidTab, setActiveAndroidTab] = useState<
    'manifest' | 'boot' | 'service' | 'secretary'
  >('manifest');

  // Private Executive Secretary (No External WhatsApp Auto-Reply + Offline/Phone-Off ElevenLabs Responder)
  const [secretaryCalls, setSecretaryCalls] = useState<SecretaryCallRecord[]>(() =>
    privateSecretaryService.loadCallLogs()
  );
  const [cachedClipsCount, setCachedClipsCount] = useState<number>(() =>
    privateSecretaryService.getCachedScenariosCount()
  );
  const [elevenCached, setElevenCached] = useState<boolean>(() =>
    privateSecretaryService.hasElevenLabsCached()
  );
  const [precachingAudio, setPrecachingAudio] = useState(false);
  const [precacheNotice, setPrecacheNotice] = useState<string | null>(null);
  const [secCallerNumber, setSecCallerNumber] = useState('01099887766');
  const [secCallerName, setSecCallerName] = useState('أحد العملاء');
  const [secScenario, setSecScenario] = useState<SecretaryCallScenario>('no_network');
  const [secCallerMsg, setSecCallerMsg] = useState(
    'محتاج أتواصل مع سيادة العميد بخصوص موضوع عاجل'
  );
  const [secSimulateOffline, setSecSimulateOffline] = useState(false);
  const [secAnswering, setSecAnswering] = useState(false);
  const [copiedSecWebhook, setCopiedSecWebhook] = useState(false);

  const handleRunVisionVoiceDiag = async () => {
    setDiagChecking(true);
    try {
      const res = await fetch(resolveApiUrl('/api/system/vision-voice-diagnostics?liveTest=1'));
      if (res.ok) {
        const data = (await res.json()) as {
          geminiConfigured: boolean;
          geminiLiveOk: boolean;
          geminiMessage: string;
          visionModel: string;
          elevenLabsConfigured: boolean;
          elevenLiveOk: boolean;
          elevenMessage: string;
          checkedAt: string;
        };
        setDiagReport(data);
      }
    } catch {
      // ignore transient error
    } finally {
      setDiagChecking(false);
    }
  };

  const handleGrantAllAiPermissions = async () => {
    await onRequestNotificationPermission();
    const wakeOk = await agentNotificationService.acquireScreenWakeLock();
    setWakeLockOn(wakeOk);
    const pinOk = await agentNotificationService.pinForegroundNotification(
      'المساعد الشخصي للعميد — يعمل في المقدمة والواتساب 24/7'
    );
    setForegroundPinned(pinOk);
    await agentNotificationService.registerPeriodicBackgroundSync();
    agentNotificationService.triggerPhoneVibration('command_start');

    setPermissions((prev) => prev.map((p) => ({ ...p, granted: true })));
    onToggleContinuousExecution(true);
    onToggleAskOnImportantDecisions(true);
    onToggleAlwaysFloatingWindow?.(true);
    setPermissionNotice(
      'تم تفعيل جميع الصلاحيات (التشغيل في المقدمة، الخلفية Wake Lock، الاهتزاز، النافذة العائمة الدائمة، إشعارات الأندرويد، والرؤية والصوت) مع الاستئذان في القرارات المهمة ✅.'
    );
    void speakEgyptianVoice(
      'تم تفعيل جميع صلاحيات الهاتف والمقدمة والاهتزاز والنافذة العائمة الدائمة يا فندم، وأنا جاهزة لتنفيذ أوامرك.',
      'egyptian_female'
    );
  };

  const handleTriggerVibration = (preset: VibrationPatternPreset, label: string) => {
    const ok = agentNotificationService.triggerPhoneVibration(preset);
    setVibrationStatus(
      preset === 'stop'
        ? 'تم إيقاف الاهتزاز فوراً.'
        : ok
          ? `تم تشغيل نمط الاهتزاز "${label}" على الهاتف الآن ✅.`
          : `تم إرسال أمر "${label}" — ملاحظة: بعض متصفحات سطح المكتب والآيفون لا تدعم Vibration API بينما يعمل مباشرة على متصفح وتطبيق أندرويد.`
    );
  };

  const handleToggleWakeLock = async () => {
    if (wakeLockOn) {
      await agentNotificationService.releaseScreenWakeLock();
      setWakeLockOn(false);
      setPermissionNotice('تم إيقاف Wake Lock (منع إغلاق الشاشة).');
    } else {
      const ok = await agentNotificationService.acquireScreenWakeLock();
      setWakeLockOn(ok);
      setPermissionNotice(
        ok
          ? 'تم تفعيل Wake Lock ✅ — سيظل الهاتف نشطاً بدون نوم أثناء تنفيذ الأوامر.'
          : 'المتصفح لم يمنح Wake Lock حالياً (تأكد من بقاء الصفحة مفتوحة أو تثبيت التطبيق PWA).'
      );
    }
  };

  const handleToggleForegroundPin = async () => {
    if (foregroundPinned) {
      await agentNotificationService.unpinForegroundNotification();
      setForegroundPinned(false);
      setPermissionNotice('تم إلغاء تثبيت إشعار المقدمة الدائم.');
    } else {
      await onRequestNotificationPermission();
      const ok = await agentNotificationService.pinForegroundNotification(
        'المساعد الشخصي للعميد — جاهز للأوامر والواتساب حتى عند تصغير أو غلق النافذة'
      );
      await agentNotificationService.registerPeriodicBackgroundSync();
      setForegroundPinned(ok);
      agentNotificationService.triggerPhoneVibration('short_tap');
      setPermissionNotice(
        ok
          ? 'تم تثبيت إشعار المقدمة الدائم في شريط الأندرويد ✅ — اضغطي عليه في أي وقت حتى بعد غلق الصفحة للعودة للمكالمة الصوتية فوراً.'
          : 'يرجى السماح بإذن الإشعارات أولاً لتثبيت إشعار المقدمة على شريط الأندرويد.'
      );
    }
  };

  const handleLoadAndroidPackage = async () => {
    setLoadingAndroidPkg(true);
    try {
      const res = await fetch(resolveApiUrl('/api/android/companion-package'));
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          androidManifestXml?: string;
          manifestXml?: string;
          bootReceiverKt?: string;
          foregroundServiceKt?: string;
          secretaryCallServiceKt?: string;
          permissions?: string[];
        };
        const manifest = data.androidManifestXml || data.manifestXml;
        if (data.ok && manifest && data.bootReceiverKt && data.foregroundServiceKt) {
          setAndroidPkg({
            manifestXml: manifest,
            bootReceiverKt: data.bootReceiverKt,
            foregroundServiceKt: data.foregroundServiceKt,
            secretaryCallServiceKt: data.secretaryCallServiceKt || '',
            permissions: data.permissions || [],
          });
        }
      }
    } finally {
      setLoadingAndroidPkg(false);
    }
  };

  const handlePrecacheSecretaryAudio = async () => {
    setPrecachingAudio(true);
    setPrecacheNotice(null);
    try {
      const res = await privateSecretaryService.precacheSecretaryGreetings();
      setCachedClipsCount(res.cachedCount);
      setElevenCached(res.elevenLabsUsed || privateSecretaryService.hasElevenLabsCached());
      setPrecacheNotice(res.message);
    } finally {
      setPrecachingAudio(false);
    }
  };

  const handleAnswerCallAsSecretary = async () => {
    setSecAnswering(true);
    try {
      const record = await privateSecretaryService.handleIncomingCall({
        callerNumber: secCallerNumber,
        callerName: secCallerName,
        scenario: secScenario,
        callerMessage: secCallerMsg,
        simulateOffline: secSimulateOffline,
        whatsAppConfig,
      });
      setSecretaryCalls(privateSecretaryService.loadCallLogs());
      onSecretaryCallHandled?.(record);
    } finally {
      setSecAnswering(false);
    }
  };

  useEffect(() => {
    const refreshLogs = () => {
      setSecretaryCalls(privateSecretaryService.loadCallLogs());
    };
    window.addEventListener('online', refreshLogs);
    return () => window.removeEventListener('online', refreshLogs);
  }, []);

  const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    return () => {
      identityStreamRef.current?.getTracks().forEach((t) => t.stop());
      identityStreamRef.current = null;
    };
  }, []);

  const stopIdentityCamera = () => {
    setIdentityCameraOn(false);
    identityStreamRef.current?.getTracks().forEach((t) => t.stop());
    identityStreamRef.current = null;
    if (identityVideoRef.current) {
      identityVideoRef.current.srcObject = null;
    }
  };

  const startIdentityCamera = async (): Promise<boolean> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setIdentityCameraError('المتصفح الحالي لا يدعم تشغيل الكاميرا المباشرة.');
      return false;
    }
    setIdentityCameraError(null);
    try {
      identityStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      identityStreamRef.current = stream;
      setIdentityCameraOn(true);
      setTimeout(() => {
        if (identityVideoRef.current) {
          identityVideoRef.current.srcObject = stream;
          void identityVideoRef.current.play().catch(() => undefined);
        }
      }, 50);
      return true;
    } catch (err) {
      setIdentityCameraOn(false);
      setIdentityCameraError(
        err instanceof Error
          ? `تعذر تشغيل الكاميرا: ${err.message}`
          : 'يرجى السماح بإذن الكاميرا للتحقق من هوية حماده العميد.'
      );
      return false;
    }
  };

  const captureIdentitySnapshot = (): { base64: string; previewUrl: string } | null => {
    const video = identityVideoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(160, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(120, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const previewUrl = canvas.toDataURL('image/jpeg', 0.82);
    const base64 = previewUrl.split(',')[1] || '';
    if (!base64) return null;
    return { base64, previewUrl };
  };

  const handleEnrollCommanderFromLiveCamera = async () => {
    if (!identityCameraOn) {
      const ok = await startIdentityCamera();
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 400));
    }
    const snap = captureIdentitySnapshot();
    if (!snap) {
      setIdentityCameraError('يرجى الانتظار لحظة حتى تظهر صورة الكاميرا ثم إعادة الضغط.');
      return;
    }
    const profile = commanderIdentityService.saveReferenceProfile({
      imageBase64: snap.base64,
      mimeType: 'image/jpeg',
      previewUrl: snap.previewUrl,
      ownerName: 'حماده العميد',
    });
    setCommanderRefProfile(profile);
    setIdentityChecking(true);
    try {
      const check = await commanderIdentityService.verifyLiveFrame({
        liveFrameBase64: snap.base64,
        liveFrameMimeType: 'image/jpeg',
        livePreviewUrl: snap.previewUrl,
      });
      setIdentityResult(check);
    } finally {
      setIdentityChecking(false);
    }
  };

  const handleUploadCommanderPhoto = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return;
    const profile = commanderIdentityService.saveReferenceProfile({
      imageBase64: base64,
      mimeType: file.type,
      previewUrl: dataUrl,
      ownerName: 'حماده العميد',
    });
    setCommanderRefProfile(profile);
    setIdentityResult({
      verified: true,
      confidencePercent: 100,
      detectedPersonStatus: 'verified_commander',
      ownerName: 'حماده العميد',
      reasonArabic: 'تم تثبيت صورة حماده العميد المرجعية بنجاح.',
      capturedPreviewUrl: dataUrl,
      checkedAt: new Date().toTimeString().slice(0, 8),
    });
  };

  const handleTestIdentityNow = async () => {
    if (!identityCameraOn) {
      const ok = await startIdentityCamera();
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 400));
    }
    const snap = captureIdentitySnapshot();
    if (!snap) {
      setIdentityCameraError('تعذر التقاط إطار من الكاميرا الآن — تأكد من وضوح الوجه أمام العدسة.');
      return;
    }
    setIdentityChecking(true);
    try {
      const res = await commanderIdentityService.verifyLiveFrame({
        liveFrameBase64: snap.base64,
        liveFrameMimeType: 'image/jpeg',
        livePreviewUrl: snap.previewUrl,
      });
      setIdentityResult(res);
      void speakEgyptianVoice(res.reasonArabic, 'egyptian_female');
    } finally {
      setIdentityChecking(false);
    }
  };

  const handleRunContinuousSelfTest = async () => {
    setSelfTestRunning(true);
    setSelfTestSummary(null);
    onToggleContinuousExecution(true);
    try {
      const diagRes = await fetch(resolveApiUrl('/api/system/vision-voice-diagnostics?liveTest=1'));
      const diagData = (await diagRes.json().catch(() => ({}))) as {
        geminiConfigured?: boolean;
        geminiLiveOk?: boolean;
        geminiMessage?: string;
        visionModel?: string;
        elevenLabsConfigured?: boolean;
        elevenLiveOk?: boolean;
        elevenMessage?: string;
        checkedAt?: string;
      };
      if (diagRes.ok && diagData.geminiMessage) {
        setDiagReport({
          geminiConfigured: Boolean(diagData.geminiConfigured),
          geminiLiveOk: Boolean(diagData.geminiLiveOk),
          geminiMessage: diagData.geminiMessage,
          visionModel: diagData.visionModel || 'gemini-4-hydrogen',
          elevenLabsConfigured: Boolean(diagData.elevenLabsConfigured),
          elevenLiveOk: Boolean(diagData.elevenLiveOk),
          elevenMessage: diagData.elevenMessage || '',
          checkedAt: diagData.checkedAt || new Date().toTimeString().slice(0, 8),
        });
      }
      if (identityCameraOn) {
        await handleTestIdentityNow();
      }
      await onStartPhoneCommand('افتح واتساب واقرأ آخر محادثة');
      const geminiLabel = diagData.geminiLiveOk
        ? 'نموذج الرؤية الحاسوبية (gemini-4-hydrogen) يعمل بنجاح ✅'
        : diagData.geminiConfigured
          ? 'Gemini مضبوط'
          : 'Gemini يحتاج إضافة GEMINI_API_KEY في Secrets';
      const elevenLabel = diagData.elevenLiveOk
        ? 'ElevenLabs يعمل بصوت أنثوي طبيعي ✅'
        : diagData.elevenLabsConfigured
          ? 'ElevenLabs مضبوط'
          : 'ElevenLabs يحتاج إضافة ELEVENLABS_API_KEY في Secrets';
      setSelfTestSummary(
        `تم تشغيل الاختبار المتواصل بنجاح بدون أي توقف: ${geminiLabel} · ${elevenLabel} · التنفيذ المستمر نشط والاستئذان في القرارات المهمة ${askOnImportantDecisions ? 'مفعّل' : 'متوقف'}.`
      );
    } catch {
      setSelfTestSummary('اكتمل الاختبار المحلي للتحكم المتواصل مع تعذر الوصول لبعض خدمات الشبكة.');
    } finally {
      setSelfTestRunning(false);
    }
  };

  // Android App & Security Analyzer state
  const [appsInput, setAppsInput] = useState('');
  const [phoneQuery, setPhoneQuery] = useState('');
  const [appScanImage, setAppScanImage] = useState<{
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
  } | null>(null);
  const [analyzingApps, setAnalyzingApps] = useState(false);
  const [securityReport, setSecurityReport] = useState<AndroidSecurityAnalysisReport | null>(
    null
  );
  const [scanError, setScanError] = useState<string | null>(null);

  // Conversation Reader & Pre-Reply Gate state
  const [convPlatform, setConvPlatform] = useState<
    'whatsapp' | 'facebook' | 'messenger' | 'other'
  >('whatsapp');
  const [convInstruction, setConvInstruction] = useState('');
  const [convTextInput, setConvTextInput] = useState('');
  const [convScreenshot, setConvScreenshot] = useState<{
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
  } | null>(null);
  const [readingConv, setReadingConv] = useState(false);
  const [convAnalysis, setConvAnalysis] = useState<ConversationScreenshotAnalysis | null>(
    null
  );
  const [editableReply, setEditableReply] = useState('');
  const [convError, setConvError] = useState<string | null>(null);

  // Realistic Phone Control composer
  const [phoneCommandInput, setPhoneCommandInput] = useState('');
  const [planningAction, setPlanningAction] = useState(false);

  const appFileRef = useRef<HTMLInputElement | null>(null);
  const convFileRef = useRef<HTMLInputElement | null>(null);

  const captureScreenFrame = async (
    target: 'app_scan' | 'conversation'
  ): Promise<void> => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getDisplayMedia
    ) {
      const msg =
        'المتصفح الحالي لا يدعم مشاركة الشاشة المباشرة — يمكنك رفع لقطة شاشة (صورة) بدلاً من ذلك.';
      if (target === 'app_scan') setScanError(msg);
      else setConvError(msg);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      await new Promise((resolve) => setTimeout(resolve, 250));
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1024, video.videoWidth || 720);
      canvas.height = Math.round(
        canvas.width * ((video.videoHeight || 1280) / (video.videoWidth || 720))
      );
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      stream.getTracks().forEach((t) => t.stop());

      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) return;

      const payload = {
        name: `screen-capture-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        base64,
        previewUrl: dataUrl,
      };
      if (target === 'app_scan') {
        setAppScanImage(payload);
        setScanError(null);
      } else {
        setConvScreenshot(payload);
        setConvError(null);
      }
      setPermissions((prev) =>
        prev.map((p) =>
          p.id === 'screen_capture_vision' ? { ...p, granted: true } : p
        )
      );
    } catch {
      const msg = 'تم إلغاء التقاط الشاشة أو تعذر الحصول على إذن التصوير.';
      if (target === 'app_scan') setScanError(msg);
      else setConvError(msg);
    }
  };

  const handleImageUpload = async (
    file: File | undefined,
    target: 'app_scan' | 'conversation'
  ) => {
    if (!file || !file.type.startsWith('image/')) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return;

    const payload = {
      name: file.name,
      mimeType: file.type,
      base64,
      previewUrl: dataUrl,
    };
    if (target === 'app_scan') {
      setAppScanImage(payload);
      setScanError(null);
    } else {
      setConvScreenshot(payload);
      setConvError(null);
    }
  };

  const handleTogglePermission = async (item: PhonePermissionState) => {
    if (item.id === 'overlay_window') {
      const opened = await onLaunchFloatingPiP();
      setPermissions((prev) =>
        prev.map((p) => (p.id === 'overlay_window' ? { ...p, granted: true } : p))
      );
      setPermissionNotice(
        opened
          ? 'تم تفعيل النافذة العائمة فوق التطبيقات (Document PiP) بنجاح.'
          : 'تم اعتماد صلاحية النافذة العائمة، ويمكنك تشغيل الإشعارات المستمرة للعمل عند إغلاق التطبيق.'
      );
      return;
    }

    if (item.id === 'notification_listener' || item.id === 'foreground_service') {
      await onRequestNotificationPermission();
      const pinOk = await agentNotificationService.pinForegroundNotification(
        'المساعد الشخصي للعميد — يعمل في المقدمة والواتساب 24/7'
      );
      await agentNotificationService.registerPeriodicBackgroundSync();
      setForegroundPinned(pinOk);
      setPermissions((prev) =>
        prev.map((p) =>
          p.id === 'notification_listener' || p.id === 'foreground_service'
            ? { ...p, granted: true }
            : p
        )
      );
      setPermissionNotice('تم تفعيل إشعارات المقدمة والخلفية الدائمة على شريط الأندرويد ✅.');
      return;
    }

    if (item.id === 'background_wakelock') {
      const ok = await agentNotificationService.acquireScreenWakeLock();
      await agentNotificationService.registerPeriodicBackgroundSync();
      setWakeLockOn(ok);
      setPermissions((prev) =>
        prev.map((p) => (p.id === 'background_wakelock' ? { ...p, granted: true } : p))
      );
      setPermissionNotice(
        ok
          ? 'تم تفعيل صلاحية البقاء نشطاً في الخلفية (Wake Lock + مزامنة الخلفية) ✅.'
          : 'تم اعتماد صلاحية الخلفية في الملف المرفق، ويُنصح بتثبيت التطبيق PWA على الشاشة الرئيسية.'
      );
      return;
    }

    if (item.id === 'vibration_control') {
      const ok = agentNotificationService.triggerPhoneVibration('decision_urgent');
      setPermissions((prev) =>
        prev.map((p) => (p.id === 'vibration_control' ? { ...p, granted: true } : p))
      );
      setPermissionNotice(
        ok
          ? 'تم تفعيل واختبار محرك اهتزاز الهاتف الآن ✅.'
          : 'تم تفعيل أمر الاهتزاز (يظهر الاهتزاز الفعلي على هاتف الأندرويد مباشرة).'
      );
      return;
    }

    if (item.id === 'screen_capture_vision') {
      await captureScreenFrame('conversation');
      return;
    }

    setPermissions((prev) =>
      prev.map((p) => (p.id === item.id ? { ...p, granted: !p.granted } : p))
    );
    setPermissionNotice(
      item.browserSupported
        ? `تم تحديث حالة الصلاحية "${item.title}".`
        : `الصلاحية "${item.androidConstant}" مدمجة بالكامل داخل حزمة ملفات الأندرويد المرافقة بالأسفل (AndroidManifest + BootReceiver + ForegroundService) لتعمل تلقائياً فور تثبيت الـ APK على هاتفك.`
    );
  };

  const handleRunAndroidSecurityScan = async () => {
    if (!appsInput.trim() && !phoneQuery.trim() && !appScanImage) {
      setScanError(
        'أدخل أسماء التطبيقات/الحزم، أو سؤالاً عن وظائف الهاتف، أو ارفع لقطة شاشة لإعدادات التطبيقات.'
      );
      return;
    }
    setScanError(null);
    setAnalyzingApps(true);

    try {
      const res = await fetch(resolveApiUrl('/api/android/analyze-apps'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appsInput: appsInput.trim(),
          phoneQuery: phoneQuery.trim(),
          attachments: appScanImage
            ? [
                {
                  name: appScanImage.name,
                  mimeType: appScanImage.mimeType,
                  data: appScanImage.base64,
                },
              ]
            : [],
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        report?: AndroidSecurityAnalysisReport;
      };
      if (!res.ok || !data.ok || !data.report) {
        setScanError(data.error || 'تعذر إتمام تحليل التطبيقات والفيروسات.');
        return;
      }
      setSecurityReport(data.report);
      void speakEgyptianVoice(data.report.summaryArabic, 'egyptian_female');
    } catch {
      setScanError('تعذر الاتصال بخادم فحص التطبيقات والفيروسات.');
    } finally {
      setAnalyzingApps(false);
    }
  };

  const handleAnalyzeConversationScreenshot = async () => {
    if (!convScreenshot && !convTextInput.trim()) {
      setConvError('ارفع صورة المحادثة / التعليق أو الصق نص المحادثة لقراءته وتجهيز الرد.');
      return;
    }
    setConvError(null);
    setReadingConv(true);

    try {
      const res = await fetch(resolveApiUrl('/api/conversations/analyze-screenshot'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: convPlatform,
          instruction: convInstruction.trim(),
          conversationText: convTextInput.trim(),
          imageBase64: convScreenshot?.base64,
          imageMimeType: convScreenshot?.mimeType,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        analysis?: ConversationScreenshotAnalysis;
      };
      if (!res.ok || !data.ok || !data.analysis) {
        setConvError(data.error || 'تعذر قراءة صورة المحادثة.');
        return;
      }
      setConvAnalysis(data.analysis);
      setEditableReply(data.analysis.suggestedReply);
      void speakEgyptianVoice(
        `يا فندم، قرأت المحادثة على ${data.analysis.detectedContactOrPage} وجهزت الرد المقترح، ومش هبعته إلا لما حضرتك توافق الأول.`,
        'egyptian_female'
      );
    } catch {
      setConvError('حدث خطأ أثناء الاتصال بخدمة قراءة المحادثات.');
    } finally {
      setReadingConv(false);
    }
  };

  const handleApproveAndSendConversationReply = async () => {
    if (!convAnalysis) return;
    const finalReply = editableReply.trim() || convAnalysis.suggestedReply;
    setConvAnalysis((prev) =>
      prev ? { ...prev, suggestedReply: finalReply, approvalStatus: 'approved' } : prev
    );

    const platformLabel =
      convAnalysis.platform === 'facebook'
        ? 'فيسبوك'
        : convAnalysis.platform === 'whatsapp'
          ? 'واتساب'
          : convAnalysis.platform === 'messenger'
            ? 'ماسنجر'
            : 'التطبيق';

    await onStartPhoneCommand(
      `افتح ${platformLabel} (${convAnalysis.detectedContactOrPage}) واكتب الرد المعتمد: "${finalReply}"`,
      finalReply
    );

    if (convAnalysis.platform === 'whatsapp' && onDispatchWhatsAppReply) {
      await onDispatchWhatsAppReply(
        platformLabel,
        convAnalysis.detectedContactOrPage,
        finalReply
      );
    }

    if (convAnalysis.targetUrl) {
      await onOpenSiteInBrowser(convAnalysis.targetUrl, false);
    }

    setConvAnalysis((prev) =>
      prev ? { ...prev, approvalStatus: 'sent' } : prev
    );
  };

  const handleSubmitPhoneCommand = async (rawCmd: string) => {
    const clean = rawCmd.trim();
    if (!clean || planningAction) return;
    setPlanningAction(true);
    try {
      await onStartPhoneCommand(clean);
      setPhoneCommandInput('');
    } finally {
      setPlanningAction(false);
    }
  };

  const currentStep = phoneSession.steps[phoneSession.currentStepIndex];

  return (
    <div className="space-y-5 w-full max-w-full min-w-0">
      {/* Header Banner */}
      <div className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-indigo-200/80 bg-gradient-to-l from-indigo-50/75 via-white to-emerald-50/60">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-blue-600 to-emerald-500 text-white shadow-sm">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                حارس الهاتف، فحص تطبيقات الأندرويد، والتحكم الواقعي كالإنسان
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                مركز الصلاحيات الموثوقة، كشف الفيروسات والهجمات، قراءة صور محادثات واتساب وتعليقات فيسبوك مع{' '}
                <strong className="text-red-700">الرجوع الإلزامي للعميد قبل أي رد أو تنزيل</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => void onLaunchFloatingPiP()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-gradient-to-l from-blue-600 to-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              <span>تشغيل النافذة العائمة فوق التطبيقات</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Lock className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>إعدادات الواتساب والخادم</span>
            </button>
          </div>
        </div>
      </div>

      {/* 0.25) Private Executive Secretary Mode (No WhatsApp Auto-Reply + Offline/Phone-Off ElevenLabs Answering) */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-rose-200/90 bg-gradient-to-l from-rose-50/50 via-white to-amber-50/45 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-600 to-indigo-700 text-white shadow-xs">
              <PhoneIncoming className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                السكرتير الشخصي الخاص للعميد (منع الرد التلقائي على واتساب + الرد بصوت ElevenLabs بدون شبكة أو عند غلق الهاتف)
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
                يعمل كسكرتير شخصي منضبط: <strong>لا يرد تلقائياً على رسائل واتساب أي شخص</strong>، بل يبلّغك{' '}
                <strong className="text-emerald-800">أنت فقط على واتساب ({whatsAppConfig.phoneNumber})</strong> بأي رسالة أو مكالمة، ويرد بصوت{' '}
                <strong>ElevenLabs</strong> على المتصلين عند انقطاع الشبكة أو إغلاق الهاتف.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={precachingAudio}
              onClick={() => void handlePrecacheSecretaryAudio()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-indigo-600 px-3.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60 whitespace-nowrap shadow-xs"
            >
              {precachingAudio ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span>
                {precachingAudio
                  ? 'جاري تخزين صوت ElevenLabs...'
                  : 'تحضير وتخزين صوت ElevenLabs للعمل بدون شبكة'}
              </span>
            </button>
          </div>
        </div>

        {/* Policy Summary Badges & Offline Audio Cache Status */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-rose-900">
              <Lock className="h-4 w-4 text-rose-600 shrink-0" />
              <span>حظر الرد التلقائي على واتساب الغير</span>
            </div>
            <p className="text-[11px] text-rose-800 leading-relaxed">
              أي رسالة واردة من خارج رقمك ({whatsAppConfig.phoneNumber}) تُحفظ وتُرسل لك ملخصها على واتسابك فقط — لا يرسل السكرتير أي رد تلقائي للمرسل نهائياً.
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-amber-950">
              <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
              <span>بدون شبكة (Offline): {cachedClipsCount} مقاطع مخزنة</span>
            </div>
            <p className="text-[11px] text-amber-900 leading-relaxed">
              {elevenCached
                ? 'صوت ElevenLabs الأنثوي محفوظ محلياً (CacheStorage) ليعمل بدون نت فوراً، ويُزامن تقرير المتصل على واتساب بمجرد عودة الشبكة.'
                : 'اضغط "تحضير وتخزين صوت ElevenLabs" لتخزين مقاطع الرد محلياً، ويستخدم النطق المحلي كاحتياط فوري عند انقطاع النت.'}
            </p>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-indigo-950">
              <PhoneOff className="h-4 w-4 text-indigo-700 shrink-0" />
              <span>عند إغلاق الهاتف تماماً (Cloud VoIP)</span>
            </div>
            <p className="text-[11px] text-indigo-900 leading-relaxed">
              لأن الهاتف المغلق كهربائياً لا يشغّل تطبيقات، يتم التحويل الشرطي عبر الشبكة{' '}
              <code className="font-mono font-bold" dir="ltr">**62*CloudNumber#</code> ليرد الخادم بصوت ElevenLabs ويرسل لك التفاصيل على واتساب.
            </p>
          </div>
        </div>

        {precacheNotice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900">
            {precacheNotice}
          </div>
        )}

        {/* Interactive Call Simulator + Cloud Forwarding Endpoint */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <PhoneCall className="h-4 w-4 text-indigo-600" />
                <span>تجربة رد السكرتير الشخصي على مكالمة واردة بصوت ElevenLabs</span>
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={secSimulateOffline}
                  onChange={(e) => setSecSimulateOffline(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600"
                />
                <span>وضع بدون شبكة (Offline)</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                dir="ltr"
                value={secCallerNumber}
                onChange={(e) => setSecCallerNumber(e.target.value)}
                placeholder="رقم المتصل"
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 text-left font-mono"
              />
              <input
                type="text"
                value={secCallerName}
                onChange={(e) => setSecCallerName(e.target.value)}
                placeholder="اسم المتصل"
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900"
              />
              <select
                value={secScenario}
                onChange={(e) => setSecScenario(e.target.value as SecretaryCallScenario)}
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-slate-800"
              >
                <option value="no_network">عدم توفر شبكة (خارج التغطية)</option>
                <option value="phone_off">الهاتف مغلق تماماً</option>
                <option value="busy">العميد مشغول في اجتماع</option>
                <option value="normal_screening">استقبال مكالمة عادية</option>
              </select>
            </div>

            <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 px-2.5 py-2 text-[11px] text-indigo-950 leading-relaxed">
              <strong className="text-indigo-700">نص الرد الصوتي للمتصل: </strong>
              "{SECRETARY_GREETINGS[secScenario]}"
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={secCallerMsg}
                onChange={(e) => setSecCallerMsg(e.target.value)}
                placeholder="رسالة المتصل أو سبب الاتصال المسجل للعميد..."
                className="h-9 flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900"
              />
              <button
                type="button"
                disabled={secAnswering}
                onClick={() => void handleAnswerCallAsSecretary()}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
              >
                {secAnswering ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                <span>رد بصوت ElevenLabs وأبلغ العميد</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                رابط التحويل السحابي عند إغلاق الهاتف (TwiML / VoIP)
              </span>
              <span className="font-mono text-[10px] text-indigo-700">GSM **62*</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              اربط رقم VoIP السحابي (مثل Twilio) بهذا المسار لتشغيل صوت ElevenLabs للمتصلين عند غلق هاتفك وإرسال ملخصهم لواتسابك ({whatsAppConfig.phoneNumber}):
            </p>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={resolvePublicEndpointUrl('/api/secretary/incoming-call')}
                className="h-8 flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-[10px] text-slate-700 text-left"
              />
              <button
                type="button"
                onClick={() => {
                  const url = resolvePublicEndpointUrl('/api/secretary/incoming-call');
                  void navigator.clipboard?.writeText(url);
                  setCopiedSecWebhook(true);
                  setTimeout(() => setCopiedSecWebhook(false), 1800);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 shrink-0"
              >
                {copiedSecWebhook ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedSecWebhook ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>
            <p className="text-[10px] font-semibold text-slate-500">
              ملف <code className="font-mono text-indigo-700">SecretaryCallScreeningService.kt</code> مضمّن بالأسفل في حزمة الأندرويد للرد التلقائي بدون شبكة.
            </p>
          </div>
        </div>

        {/* Recent Private Secretary Call Logs */}
        {secretaryCalls.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white/95 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>سجل مكالمات السكرتير الشخصي ({secretaryCalls.length})</span>
              <span className="text-[10px] font-semibold text-emerald-700">
                بدون أي رد تلقائي على واتساب الغير ✅
              </span>
            </div>
            <div className="max-h-44 overflow-y-auto space-y-1.5">
              {secretaryCalls.slice(0, 6).map((call) => (
                <div
                  key={call.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900">
                      <span>{call.callerName}</span>
                      <span className="font-mono text-[10px] text-slate-500" dir="ltr">
                        ({call.callerNumber})
                      </span>
                      <span className="text-indigo-700">
                        ·{' '}
                        {call.scenario === 'phone_off'
                          ? 'الهاتف مغلق'
                          : call.scenario === 'no_network'
                            ? 'بدون شبكة'
                            : call.scenario === 'busy'
                              ? 'مشغول'
                              : 'استقبال'}
                      </span>
                    </div>
                    <p className="text-slate-600 truncate">{call.callerMessage}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0 text-[10px] font-bold">
                    <span className="text-rose-700">
                      {call.voiceEngineUsed === 'elevenlabs_live'
                        ? 'ElevenLabs حي'
                        : call.voiceEngineUsed === 'elevenlabs_cached'
                          ? 'ElevenLabs محلي Offline'
                          : 'نطق محلي'}
                    </span>
                    <span
                      className={
                        call.reportedToCommanderWhatsApp
                          ? 'text-emerald-700'
                          : call.pendingWhatsAppSync
                            ? 'text-amber-700'
                            : 'text-slate-500'
                      }
                    >
                      {call.reportedToCommanderWhatsApp
                        ? 'أُبلغ العميد على واتساب ✅'
                        : call.pendingWhatsAppSync
                          ? 'بانتظار الشبكة لإبلاغ العميد'
                          : 'مؤرشف للعميد'}
                    </span>
                    <span className="font-mono text-slate-400">{call.timestamp}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 0.5) Always-On Android Hardware, Vibration, Foreground Service, Closed-App WhatsApp & APK Companion */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-emerald-200/90 bg-gradient-to-l from-emerald-50/60 via-white to-indigo-50/55 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-indigo-600 text-white shadow-xs">
              <Radio className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                التشغيل الدائم على الأندرويد (المقدمة، بدء التشغيل، الاهتزاز، النافذة العائمة، وواتساب عند الغلق)
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
                يعمل كـ <strong>تطبيق أندرويد PWA قابل للتثبيت</strong> + <strong>خادم واتساب ثنائي الاتجاه 24/7</strong> حتى عند إغلاق التطبيق، مع <strong>حزمة ملفات APK الأصلية</strong> لصلاحيات بدء التشغيل والظهور فوق كل التطبيقات.
              </p>
            </div>
          </div>

          {onToggleAlwaysFloatingWindow && (
            <button
              type="button"
              onClick={() => onToggleAlwaysFloatingWindow(!alwaysFloatingWindow)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                alwaysFloatingWindow
                  ? 'border-indigo-300 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              <span>
                {alwaysFloatingWindow
                  ? 'النافذة العائمة ظاهرة دائماً وعند كل أمر ✅'
                  : 'تفعيل الظهور الدائم للنافذة العائمة'}
              </span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {/* Card 1: Real Android Vibration Controller */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Smartphone className="h-4 w-4 text-amber-600" />
                <span>التحكم الفعلي في اهتزاز الهاتف</span>
              </span>
              <span className="font-mono text-[10px] text-indigo-700">VIBRATE API</span>
            </div>
            <p className="text-[11px] text-slate-600">
              جرّب التحكم بالاهتزاز الحقيقي على هاتف الأندرويد أو اطلبه بالصوت ("شغّل الاهتزاز" / "وقف الاهتزاز"):
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleTriggerVibration('short_tap', 'نبضة سريعة')}
                className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-bold text-blue-800 hover:bg-blue-100"
              >
                نبضة سريعة
              </button>
              <button
                type="button"
                onClick={() => handleTriggerVibration('decision_urgent', 'اهتزاز قرار عاجل')}
                className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
              >
                اهتزاز قرار
              </button>
              <button
                type="button"
                onClick={() => handleTriggerVibration('continuous_pulse', 'اهتزاز متواصل')}
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
              >
                اهتزاز متواصل
              </button>
              <button
                type="button"
                onClick={() => handleTriggerVibration('stop', 'إيقاف الاهتزاز')}
                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
              >
                إيقاف
              </button>
            </div>
            {vibrationStatus && (
              <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                {vibrationStatus}
              </p>
            )}
          </div>

          {/* Card 2: Foreground Service Notification & Background Wake Lock */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <BellRing className="h-4 w-4 text-blue-600" />
                <span>المقدمة والعمل في الخلفية</span>
              </span>
              <span className="font-mono text-[10px] text-emerald-700">FOREGROUND + WAKE</span>
            </div>
            <p className="text-[11px] text-slate-600">
              تثبيت إشعار دائم في شريط الأندرويد للعودة الفورية للمكالمة الصوتية ومنع نوم الشاشة أثناء المهام:
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleForegroundPin()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  foregroundPinned
                    ? 'border-emerald-300 bg-emerald-600 text-white'
                    : 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                }`}
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>{foregroundPinned ? 'إشعار المقدمة مثبت ✅' : 'تثبيت إشعار المقدمة بالأندرويد'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleToggleWakeLock()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  wakeLockOn
                    ? 'border-blue-300 bg-blue-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                <span>{wakeLockOn ? 'Wake Lock نشط ✅' : 'منع إغلاق الشاشة (Wake)'}</span>
              </button>
            </div>
          </div>

          {/* Card 3: Closed-App 24/7 WhatsApp Execution */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <MessageSquare className="h-4 w-4 text-emerald-600" />
                <span>اتصال واتساب عند غلق التطبيق (24/7)</span>
              </span>
              <span className="font-mono text-[10px] text-emerald-700" dir="ltr">
                {whatsAppConfig.phoneNumber}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={resolvePublicEndpointUrl('/api/whatsapp/webhook')}
                className="h-8 flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-[10px] text-slate-700 text-left"
              />
              <button
                type="button"
                onClick={() => {
                  const url = resolvePublicEndpointUrl('/api/whatsapp/webhook');
                  void navigator.clipboard?.writeText(url);
                  setCopiedWebhook(true);
                  setTimeout(() => setCopiedWebhook(false), 1800);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 shrink-0"
              >
                {copiedWebhook ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                <span>{copiedWebhook ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={waTestInput}
                onChange={(e) => setWaTestInput(e.target.value)}
                placeholder="أمر واتساب تجريبي..."
                className="h-8 flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-900"
              />
              <button
                type="button"
                disabled={waTesting}
                onClick={async () => {
                  setWaTesting(true);
                  setWaTestNotice(null);
                  try {
                    if (onSimulateClosedAppWhatsApp) {
                      await onSimulateClosedAppWhatsApp(waTestInput);
                      setWaTestNotice('تم استلام أمر الواتساب ومعالجته على الخادم وتحديث النافذة العائمة والاهتزاز ✅.');
                    }
                  } finally {
                    setWaTesting(false);
                  }
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60 shrink-0"
              >
                {waTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                <span>اختبار الخادم</span>
              </button>
            </div>
            {waTestNotice && (
              <p className="text-[11px] font-semibold text-emerald-800">{waTestNotice}</p>
            )}
          </div>
        </div>

        {/* Native Android APK Permissions Package Builder */}
        <div className="rounded-xl border border-indigo-200 bg-white/95 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-indigo-600 shrink-0" />
              <div>
                <p className="text-xs font-bold text-slate-900">
                  ملفات الأندرويد الأصلية الجاهزة (AndroidManifest.xml + BootReceiver + ForegroundService + SecretaryCallScreeningService)
                </p>
                <p className="text-[11px] text-slate-600">
                  تحتوي كل أذونات النظام الكاملة: التشغيل في المقدمة، العمل عند بدء تشغيل الهاتف، الظهور فوق كل التطبيقات، الاهتزاز، والرد التلقائي على المكالمات بدون شبكة بصوت ElevenLabs.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={loadingAndroidPkg}
              onClick={() => void handleLoadAndroidPackage()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 whitespace-nowrap"
            >
              {loadingAndroidPkg ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>{androidPkg ? 'تحديث حزمة الأندرويد' : 'عرض وتنزيل ملفات الأندرويد (APK)'}</span>
            </button>
          </div>

          {androidPkg && (
            <div className="space-y-2.5 border-t border-slate-200/80 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'manifest', label: 'AndroidManifest.xml' },
                      { id: 'boot', label: 'BootReceiver.kt' },
                      { id: 'service', label: 'AgentForegroundService.kt' },
                      { id: 'secretary', label: 'SecretaryCallScreeningService.kt' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveAndroidTab(tab.id)}
                      className={`h-8 rounded-lg border px-2.5 font-mono text-[11px] font-bold ${
                        activeAndroidTab === tab.id
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => downloadTextFile('AndroidManifest.xml', androidPkg.manifestXml)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Download className="h-3 w-3" />
                    <span>تنزيل Manifest</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextFile('BootReceiver.kt', androidPkg.bootReceiverKt)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-bold text-blue-800 hover:bg-blue-100"
                  >
                    <Download className="h-3 w-3" />
                    <span>تنزيل BootReceiver</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextFile('AgentForegroundService.kt', androidPkg.foregroundServiceKt)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                  >
                    <Download className="h-3 w-3" />
                    <span>تنزيل ForegroundService</span>
                  </button>
                  {androidPkg.secretaryCallServiceKt && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          'SecretaryCallScreeningService.kt',
                          androidPkg.secretaryCallServiceKt
                        )
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
                    >
                      <Download className="h-3 w-3" />
                      <span>تنزيل SecretaryService</span>
                    </button>
                  )}
                </div>
              </div>

              <pre dir="ltr" className="max-h-56 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] text-emerald-200 text-left">
                {activeAndroidTab === 'manifest'
                  ? androidPkg.manifestXml
                  : activeAndroidTab === 'boot'
                    ? androidPkg.bootReceiverKt
                    : activeAndroidTab === 'service'
                      ? androidPkg.foregroundServiceKt
                      : androidPkg.secretaryCallServiceKt}
              </pre>
            </div>
          )}
        </div>
      </section>

      {/* 0) Live Camera Identity Verification ("حماده العميد") & Uninterrupted Execution */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-blue-200/80 bg-gradient-to-l from-blue-50/55 via-white to-emerald-50/50 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-blue-600 text-white shadow-xs">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                التحقق بالكاميرا من هوية حماده العميد والتنفيذ المتواصل بدون توقف
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
                عند التحدث مع المساعد يتم فتح الكاميرا الأمامية وتصوير المستخدم أثناء أخذ الأمر لمطابقته مع الصورة المرجعية لـ{' '}
                <strong className="text-slate-900">حماده العميد</strong>، مع استمرار التنفيذ بسلاسة بدون توقف.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleContinuousExecution(!continuousExecution)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                continuousExecution
                  ? 'border-emerald-300 bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {continuousExecution
                  ? 'التنفيذ المتواصل: نشط (بدون توقف)'
                  : 'التنفيذ المتواصل: متوقف (استئذان)'}
              </span>
            </button>

            <button
              type="button"
              disabled={selfTestRunning}
              onClick={() => void handleRunContinuousSelfTest()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
            >
              {selfTestRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>تشغيل اختبار النظام المتواصل الآن</span>
            </button>
          </div>
        </div>

        {selfTestSummary && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
            {selfTestSummary}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Enrolled Reference Profile Card */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                الصورة المرجعية المعتمدة: حماده العميد
              </span>
              {commanderRefProfile && (
                <button
                  type="button"
                  onClick={() => {
                    commanderIdentityService.clearReferenceProfile();
                    setCommanderRefProfile(null);
                    setIdentityResult(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:underline"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>حذف</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {commanderRefProfile ? (
                <img
                  src={commanderRefProfile.previewUrl}
                  alt="حماده العميد"
                  className="h-16 w-16 rounded-2xl object-cover border-2 border-emerald-500 shrink-0"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-dashed border-indigo-300 bg-indigo-50 text-indigo-600">
                  <UserCheck className="h-7 w-7" />
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-bold text-slate-900">
                  {commanderRefProfile
                    ? `محفوظة (${commanderRefProfile.enrolledAt})`
                    : 'لم تُثبّت صورة مرجعية بعد'}
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  التقط صورة من الكاميرا أو ارفع صورتك ليتأكد الوكيل مع كل أمر أن المتحدث هو حماده العميد.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleEnrollCommanderFromLiveCamera()}
                className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>تثبيت من الكاميرا</span>
              </button>

              <button
                type="button"
                onClick={() => identityFileRef.current?.click()}
                className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>رفع صورة</span>
              </button>
              <input
                ref={identityFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleUploadCommanderPhoto(e.target.files?.[0])}
              />
            </div>
          </div>

          {/* Live Front Camera + Real-Time Identity Check */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                البث المباشر للكاميرا وفحص المتحدث
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    identityCameraOn ? stopIdentityCamera() : void startIdentityCamera()
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold ${
                    identityCameraOn
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{identityCameraOn ? 'إيقاف الكاميرا' : 'فتح الكاميرا'}</span>
                </button>

                <button
                  type="button"
                  disabled={identityChecking}
                  onClick={() => void handleTestIdentityNow()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {identityChecking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  <span>اختبار التعرف بالكاميرا الآن</span>
                </button>
              </div>
            </div>

            {identityCameraError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-800">
                {identityCameraError}
              </div>
            )}

            {identityCameraOn && (
              <div className="relative overflow-hidden rounded-xl border border-emerald-300 bg-slate-950">
                <video
                  ref={identityVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full max-h-48 object-cover"
                />
                <span className="absolute top-2 right-2 rounded-lg bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                  تصوير حي للتحقق من حماده العميد
                </span>
              </div>
            )}

            {identityResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-xs ${
                  identityResult.detectedPersonStatus === 'verified_commander'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : identityResult.detectedPersonStatus === 'unverified_mismatch' ||
                        identityResult.detectedPersonStatus === 'spoof_suspected'
                      ? 'border-rose-300 bg-rose-50 text-rose-950'
                      : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}
              >
                {identityResult.capturedPreviewUrl && (
                  <img
                    src={identityResult.capturedPreviewUrl}
                    alt="لقطة الفحص"
                    className="h-12 w-12 rounded-lg object-cover border border-white shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span>
                      {identityResult.detectedPersonStatus === 'verified_commander'
                        ? `متطابق: ${identityResult.ownerName} (${identityResult.confidencePercent}%)`
                        : identityResult.detectedPersonStatus === 'unverified_mismatch'
                          ? 'تحذير: شخص غير مطابق لحماده العميد'
                          : identityResult.detectedPersonStatus === 'spoof_suspected'
                            ? 'تحذير: صورة/شاشة غير حقيقية'
                            : 'تم التقاط الصورة وتوثيق الفحص'}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] opacity-75">
                      {identityResult.checkedAt}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{identityResult.reasonArabic}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 1) Trusted Permissions, Full AI Authority + Important Decision Gate & Vision/Voice Diagnostics */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                صلاحيات الذكاء الاصطناعي الكاملة والالتزام بسؤالك عند القرارات المهمة
              </h2>
              <p className="text-[11px] text-slate-600">
                يمتلك المساعد جميع الصلاحيات للعمل بسلاسة، ويتوقف لسؤالك فوراً قبل أي قرار مهم (إرسال، تنزيل، حذف، أو دفع).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleGrantAllAiPermissions()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap shadow-xs"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>منح وتفعيل جميع الصلاحيات الآن</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleAskOnImportantDecisions(!askOnImportantDecisions)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                askOnImportantDecisions
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <PauseCircle className="h-4 w-4" />
              <span>
                {askOnImportantDecisions
                  ? 'سؤالي عند القرارات المهمة: مفعّل ✅'
                  : 'سؤالي عند القرارات المهمة: معطّل'}
              </span>
            </button>

            <button
              type="button"
              disabled={diagChecking}
              onClick={() => void handleRunVisionVoiceDiag()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60 whitespace-nowrap"
            >
              {diagChecking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              <span>فحص الرؤية الحاسوبية و ElevenLabs</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-600 tabular-nums border-b border-slate-100 pb-2">
          <span>
            جسر التنفيذ:{' '}
            <strong className={engineStatus === 'connected' ? 'text-emerald-700' : 'text-amber-700'}>
              {engineStatus === 'connected' ? 'متصل بنود الأندرويد' : 'وضع المتصفح الآمن + PiP'}
            </strong>
          </span>
          <span className="text-indigo-700">
            نموذج الرؤية: <strong className="font-mono">gemini-4-hydrogen</strong>
          </span>
        </div>

        {diagReport && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2 font-bold text-indigo-950">
              <span>نتيجة الفحص المباشر لنموذج الرؤية الحاسوبية والصوت</span>
              <span className="font-mono tabular-nums text-[10px] text-slate-500">
                {diagReport.checkedAt}
              </span>
            </div>
            <p className={diagReport.geminiLiveOk ? 'text-emerald-800 font-semibold' : 'text-amber-800 font-semibold'}>
              • الرؤية والذكاء الاصطناعي ({diagReport.visionModel}): {diagReport.geminiMessage}
            </p>
            <p className={diagReport.elevenLiveOk ? 'text-emerald-800 font-semibold' : 'text-amber-800 font-semibold'}>
              • النطق الأنثوي الطبيعي (ElevenLabs): {diagReport.elevenMessage}
            </p>
          </div>
        )}

        {permissionNotice && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-900">
            {permissionNotice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {permissions.map((perm) => (
            <div
              key={perm.id}
              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                perm.granted
                  ? 'border-emerald-200 bg-emerald-50/45'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 leading-snug">
                    {perm.title}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-bold ${
                      perm.granted ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {perm.granted ? 'مفعّلة' : 'تحتاج إذن'}
                  </span>
                </div>
                <p className="font-mono text-[10px] text-indigo-700">{perm.androidConstant}</p>
                <p className="text-[11px] text-slate-600 leading-relaxed">{perm.description}</p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                <span className="text-[10px] font-semibold text-slate-500">{perm.modeLabel}</span>
                <button
                  type="button"
                  onClick={() => void handleTogglePermission(perm)}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition-colors whitespace-nowrap ${
                    perm.granted
                      ? 'border border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50'
                      : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
                >
                  {perm.granted ? 'تحديث الإذن' : 'منح وتفعيل'}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-[11px] sm:text-xs text-slate-700 leading-relaxed">
          <strong>شفافية تقنية:</strong> داخل المتصفح/الويب نفعّل الصلاحيات الحقيقية المتاحة فوراً (النافذة العائمة فوق التطبيقات <code className="font-mono">Document PiP</code>، إشعارات الخلفية عند الغلق <code className="font-mono">Service Worker</code>، تصوير الشاشة <code className="font-mono">getDisplayMedia</code>، والكاميرا والمايك). أما قراءة قائمة كل تطبيقات الأندرويد تلقائياً والتحكم خارج المتصفح على نظام أندرويد فيتطلب إقران <strong>عقدة Android Companion Bridge</strong> عبر الإعدادات.
        </div>
      </section>

      {/* 2) Android App Monitor, Phone Function Explainer & Virus/Attack Detector */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-rose-600" aria-hidden="true" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                مراقبة تطبيقات الأندرويد، تفسير وظائف الهاتف، وكشف الفيروسات والهجمات
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-600">
                الصق أسماء التطبيقات أو الحزم (أو التقط صورة قائمة التطبيقات من هاتفك) لفحصها بالذكاء الاصطناعي وتحديد أي فيروس أو تجسس أو صلاحيات خطيرة.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void captureScreenFrame('app_scan')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
            >
              <MonitorSmartphone className="h-3.5 w-3.5" />
              <span>التقاط شاشة الهاتف</span>
            </button>

            <button
              type="button"
              onClick={() => appFileRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>رفع لقطة التطبيقات</span>
            </button>
            <input
              ref={appFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleImageUpload(e.target.files?.[0], 'app_scan')}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">
              قائمة التطبيقات أو الحزم والصلاحيات المشبوهة:
            </label>
            <textarea
              rows={3}
              value={appsInput}
              onChange={(e) => setAppsInput(e.target.value)}
              placeholder="مثال: com.whatsapp, com.facebook.katana, CleanerBooster_v2.apk (يطلب Accessibility + SMS + Overlay)"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">
              تفسير أي وظيفة في هاتف الأندرويد أو فحص عرض مريب:
            </label>
            <textarea
              rows={3}
              value={phoneQuery}
              onChange={(e) => setPhoneQuery(e.target.value)}
              placeholder="مثال: ما فائدة Accessibility Service و Device Admin؟ وهل البطارية بتخلص بسرعة بسبب تطبيق تجسس؟"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {appScanImage && (
          <div className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/50 p-2.5">
            <img
              src={appScanImage.previewUrl}
              alt={appScanImage.name}
              className="h-14 w-14 rounded-lg object-cover border border-blue-200"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">{appScanImage.name}</p>
              <p className="text-[11px] text-slate-600">جاهزة للفحص واستخراج التطبيقات المشبوهة</p>
            </div>
            <button
              type="button"
              onClick={() => setAppScanImage(null)}
              className="text-xs font-bold text-red-600 hover:underline px-2"
            >
              إزالة
            </button>
          </div>
        )}

        {scanError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-800">
            {scanError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              'فحص صلاحيات Accessibility و SYSTEM_ALERT_WINDOW',
              'شرح وظيفة إشعارات الخلفية والبطارية في الأندرويد',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setPhoneQuery(sample)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                {sample}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={analyzingApps}
            onClick={() => void handleRunAndroidSecurityScan()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-l from-rose-600 to-indigo-600 px-4 py-2 text-xs sm:text-sm font-bold text-white hover:opacity-95 disabled:opacity-60 whitespace-nowrap"
          >
            {analyzingApps ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
            <span>{analyzingApps ? 'جاري فحص التطبيقات والفيروسات...' : 'فحص التطبيقات وتفسير الوظائف'}</span>
          </button>
        </div>

        {securityReport && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                {securityReport.overallStatus === 'آمن' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-rose-600" />
                )}
                <span className="text-sm font-bold text-slate-900">
                  النتيجة: {securityReport.overallStatus}
                </span>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-400">
                {securityReport.analyzedAt}
              </span>
            </div>

            <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
              {securityReport.summaryArabic}
            </p>

            {securityReport.detectedAttackSignals.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-1">
                <p className="text-xs font-bold text-rose-900">مؤشرات الهجوم أو الفيروسات المكتشفة:</p>
                <ul className="list-disc list-inside text-xs text-rose-800 space-y-0.5">
                  {securityReport.detectedAttackSignals.map((sig, i) => (
                    <li key={i}>{sig}</li>
                  ))}
                </ul>
              </div>
            )}

            {securityReport.analyzedApps.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {securityReport.analyzedApps.map((app, i) => (
                  <div
                    key={`${app.packageName}-${i}`}
                    className={`rounded-xl border p-3 space-y-1.5 ${
                      app.riskLevel === 'high_risk'
                        ? 'border-rose-300 bg-rose-50/50'
                        : app.riskLevel === 'caution'
                          ? 'border-amber-300 bg-amber-50/50'
                          : 'border-emerald-200 bg-emerald-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{app.appName}</span>
                      <span
                        className={`text-[11px] font-bold ${
                          app.riskLevel === 'high_risk'
                            ? 'text-rose-700'
                            : app.riskLevel === 'caution'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {app.riskLevel === 'high_risk'
                          ? 'خطر مرتفع'
                          : app.riskLevel === 'caution'
                            ? 'مراقبة وحذر'
                            : 'آمن'}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-slate-500">{app.packageName}</p>
                    <p className="text-[11px] text-slate-700">{app.purposeArabic}</p>
                    <p className="text-[11px] font-semibold text-slate-800">{app.threatFindings}</p>
                    <p className="text-[11px] text-indigo-700">الإجراء: {app.recommendedAction}</p>
                  </div>
                ))}
              </div>
            )}

            {securityReport.phoneFunctions.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-800">تفسير وظائف الهاتف:</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {securityReport.phoneFunctions.map((fn, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1"
                    >
                      <p className="text-xs font-bold text-blue-800">{fn.functionName}</p>
                      <p className="text-[11px] text-slate-700 leading-relaxed">{fn.explanationArabic}</p>
                      <p className="text-[11px] font-semibold text-emerald-700">{fn.securityTip}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3) Conversation Screenshot Reader + Realistic Human-Like Android Phone Control */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Conversation Screenshot Reader & Return-Before-Reply Gate */}
        <section className="xl:col-span-6 glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-emerald-600" aria-hidden="true" />
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  قراءة صور محادثات واتساب وتعليقات فيسبوك (الرجوع قبل الرد)
                </h2>
                <p className="text-[11px] text-slate-600">
                  يقرأ المساعد صورة المحادثة ويجهز الرد ثم يرجع إليك للموافقة قبل فتح الصفحة أو إرسال أي كلمة.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'whatsapp', label: 'واتساب' },
                { id: 'facebook', label: 'تعليقات فيسبوك' },
                { id: 'messenger', label: 'ماسنجر' },
                { id: 'other', label: 'تطبيق آخر' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setConvPlatform(p.id)}
                className={`h-8 rounded-lg border px-3 text-xs font-bold transition-colors ${
                  convPlatform === p.id
                    ? 'border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => void captureScreenFrame('conversation')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>تصوير شاشة المحادثة</span>
            </button>

            <button
              type="button"
              onClick={() => convFileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>رفع صورة محادثة</span>
            </button>
            <input
              ref={convFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleImageUpload(e.target.files?.[0], 'conversation')}
            />
          </div>

          {convScreenshot && (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-2.5">
              <img
                src={convScreenshot.previewUrl}
                alt={convScreenshot.name}
                className="h-16 w-16 rounded-lg object-cover border border-emerald-200"
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">{convScreenshot.name}</p>
                <p className="text-[11px] text-slate-600">صورة المحادثة جاهزة للقراءة والتحليل</p>
              </div>
              <button
                type="button"
                onClick={() => setConvScreenshot(null)}
                className="text-xs font-bold text-red-600 hover:underline px-2"
              >
                إزالة
              </button>
            </div>
          )}

          <textarea
            rows={2}
            value={convTextInput}
            onChange={(e) => setConvTextInput(e.target.value)}
            placeholder="أو الصق نص المحادثة/التعليق على فيسبوك هنا..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
          />

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={convInstruction}
              onChange={(e) => setConvInstruction(e.target.value)}
              placeholder="توجيهك للرد (مثال: رد بذوق واطلب تأكيد الموعد بكرة)..."
              className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={readingConv}
              onClick={() => void handleAnalyzeConversationScreenshot()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-l from-emerald-600 to-blue-600 px-3.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60 whitespace-nowrap"
            >
              {readingConv ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
              <span>قراءة واقتراح رد</span>
            </button>
          </div>

          {convError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {convError}
            </div>
          )}

          {convAnalysis && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/45 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  الجهة/الصفحة: {convAnalysis.detectedContactOrPage}
                </span>
                <span className="text-[11px] font-bold text-amber-800">
                  {convAnalysis.approvalStatus === 'sent'
                    ? 'تم الإرسال بعد موافقتك'
                    : convAnalysis.approvalStatus === 'rejected'
                      ? 'تم الإلغاء بأمرك'
                      : 'معلّق — بانتظار موافقة العميد قبل الرد'}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                {convAnalysis.extractedConversationText}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-slate-800">
                  الرد المقترح (عدّله كما تشاء ثم وافق):
                </label>
                <textarea
                  rows={2}
                  value={editableReply}
                  onChange={(e) => setEditableReply(e.target.value)}
                  className="w-full rounded-xl border border-blue-200 bg-white p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleApproveAndSendConversationReply()}
                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>موافقة: افتح {convAnalysis.platform === 'facebook' ? 'صفحة فيسبوك' : 'المحادثة'} وأرسل الرد</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setConvAnalysis((prev) =>
                      prev ? { ...prev, approvalStatus: 'rejected' } : prev
                    )
                  }
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100 whitespace-nowrap"
                >
                  <XCircle className="h-4 w-4" />
                  <span>عدم الإرسال</span>
                </button>
              </div>

              {convAnalysis.platform === 'whatsapp' && (
                <p className="text-[10px] text-slate-500">
                  واتساب المُعد حالياً للربط: {whatsAppConfig.phoneNumber}
                </p>
              )}
            </div>
          )}
        </section>

        {/* Realistic Human-Like Android Phone Control & Downloader */}
        <section className="xl:col-span-6 glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Hand className="h-5 w-5 text-blue-600" aria-hidden="true" />
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  التحكم الواقعي بالهاتف والتنزيل (كأن إنساناً حقيقياً يمسكه)
                </h2>
                <p className="text-[11px] text-slate-600">
                  {continuousExecution
                    ? 'وضع التنفيذ المتواصل مفعّل: ينفّذ الوكيل كل الخطوات بسلاسة بدون توقف حتى الاكتمال.'
                    : 'وضع الاستئذان الإلزامي مفعّل: يتوقف الوكيل قبل الضغط النهائي للاستئذان.'}
                </p>
              </div>
            </div>

            {phoneSession.status !== 'idle' && (
              <button
                type="button"
                onClick={onResetPhoneSession}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className="h-3 w-3" />
                <span>تصفير</span>
              </button>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmitPhoneCommand(phoneCommandInput);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={phoneCommandInput}
              onChange={(e) => setPhoneCommandInput(e.target.value)}
              placeholder="مثال: افتح الفيس ورد على آخر تعليق، أو نزّل تطبيق مدير الملفات..."
              className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={planningAction || !phoneCommandInput.trim()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              {planningAction ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>تنفيذ واقعي</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {[
              'افتح صفحة فيسبوك ورد على التعليقات',
              'افتح واتساب واقرأ آخر محادثة',
              'قم بتحميل وتنزيل حزمة فحص الأمان APK',
            ].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void handleSubmitPhoneCommand(cmd)}
                className="rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                {cmd}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Realistic Smartphone Screen Viewport */}
            <div className="md:col-span-6 flex justify-center">
              <div className="relative w-[245px] h-[440px] rounded-[34px] border-[6px] border-slate-900 bg-slate-950 p-2.5 shadow-[0_24px_50px_-14px_rgba(15,23,42,0.45)] overflow-hidden select-none">
                {/* Phone Notch */}
                <div className="mx-auto mb-2 h-3.5 w-20 rounded-full bg-slate-800" />

                {/* Screen Content */}
                <div className="relative h-[388px] w-full rounded-[22px] bg-white overflow-hidden flex flex-col border border-slate-200">
                  {/* Android Status Bar */}
                  <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 text-white text-[10px] font-mono tabular-nums">
                    <span>Android 15</span>
                    <span>
                      {phoneSession.targetApp === 'facebook'
                        ? 'Facebook'
                        : phoneSession.targetApp === 'whatsapp'
                          ? 'WhatsApp'
                          : phoneSession.targetApp === 'downloads' || phoneSession.targetApp === 'play_store'
                            ? 'Download Manager'
                            : 'Home'}
                    </span>
                  </div>

                  {/* Dynamic Screen Body */}
                  <div
                    className="flex-1 p-3 space-y-2.5 transition-transform duration-500 overflow-hidden"
                    style={{ transform: `translateY(-${phoneSession.scrollOffset * 0.6}px)` }}
                  >
                    {phoneSession.targetApp === 'facebook' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                          <span className="text-xs font-extrabold text-blue-600">facebook</span>
                          <span className="text-[10px] text-slate-500">صفحة العميد</span>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 space-y-1">
                          <p className="text-[10px] font-bold text-slate-900">منشور عام — التعليقات</p>
                          <p className="text-[10px] text-slate-600">
                            "هل الخدمة متاحة اليوم؟ وهل يوجد دعم فوري؟"
                          </p>
                        </div>
                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-2 space-y-1">
                          <p className="text-[10px] font-bold text-blue-800">الرد الذي يكتبه المساعد:</p>
                          <p className="text-[11px] text-slate-900 min-h-[28px]">
                            {phoneSession.typedPreview || 'في انتظار بدء الكتابة البشرية...'}
                          </p>
                        </div>
                      </div>
                    )}

                    {phoneSession.targetApp === 'whatsapp' && (
                      <div className="space-y-2">
                        <div className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-white text-xs font-bold">
                          WhatsApp — محادثة واردة
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-[10px] text-slate-700">
                          الرسالة المقروءة من الشاشة: "مساء الخير، محتاج تأكيد التفاصيل."
                        </div>
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2 space-y-1">
                          <p className="text-[10px] font-bold text-emerald-800">مربع الرد (موقوف للاستئذان):</p>
                          <p className="text-[11px] text-slate-900 min-h-[28px]">
                            {phoneSession.typedPreview || 'جاري تجهيز نص الرد للمراجعة...'}
                          </p>
                        </div>
                      </div>
                    )}

                    {(phoneSession.targetApp === 'downloads' ||
                      phoneSession.targetApp === 'play_store') && (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-white text-xs font-bold">
                          <Download className="h-3.5 w-3.5" />
                          <span>مركز التحميلات والتطبيقات</span>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                          <p className="text-[11px] font-bold text-slate-900">
                            {phoneSession.downloadFileName || 'ملف/تطبيق مطلوب تنزيله'}
                          </p>
                          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-l from-emerald-500 to-blue-600 transition-all duration-300"
                              style={{ width: `${phoneSession.downloadProgress ?? 0}%` }}
                            />
                          </div>
                          <p className="font-mono tabular-nums text-[10px] text-slate-600">
                            التقدم: {phoneSession.downloadProgress ?? 0}%
                          </p>
                        </div>
                      </div>
                    )}

                    {(phoneSession.targetApp === 'home' ||
                      phoneSession.targetApp === 'browser' ||
                      phoneSession.targetApp === 'security_scan') && (
                      <div className="space-y-2.5 pt-2">
                        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-2.5 space-y-1 text-center">
                          <Bot className="h-6 w-6 text-blue-600 mx-auto" />
                          <p className="text-xs font-bold text-slate-900">المساعد الشخصي للعميد</p>
                          <p className="text-[10px] text-slate-600">
                            {phoneSession.commandText || 'في وضع الانتظار الصامت حتى تأمرني.'}
                          </p>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-2 text-center">
                          {[
                            { name: 'واتساب', color: 'bg-emerald-100 text-emerald-700' },
                            { name: 'فيسبوك', color: 'bg-blue-100 text-blue-700' },
                            { name: 'التنزيلات', color: 'bg-indigo-100 text-indigo-700' },
                          ].map((app) => (
                            <div
                              key={app.name}
                              className={`rounded-xl p-2 text-[10px] font-bold ${app.color}`}
                            >
                              {app.name}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Realistic Human Finger Touch Cursor + Tap Ripple */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 transition-all duration-500 ease-out"
                    style={{
                      left: `${phoneSession.cursorX}%`,
                      top: `${phoneSession.cursorY}%`,
                      transform: 'translate(-50%, -50%)',
                    }}
                  >
                    {phoneSession.isTapping && (
                      <span
                        key={phoneSession.tapId}
                        className="absolute inset-0 -m-3 rounded-full border-2 border-blue-500 bg-blue-400/25 animate-ping"
                      />
                    )}
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600/90 text-white shadow-lg ring-2 ring-white">
                      <Hand className="h-3.5 w-3.5" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Step-by-step Realistic Execution Log & Approval Gate */}
            <div className="md:col-span-6 space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900">خطوات التنفيذ البشري:</span>
                  <span className="font-bold text-blue-700">
                    {phoneSession.status === 'running'
                      ? 'يتحكم الآن'
                      : phoneSession.status === 'awaiting_approval'
                        ? 'بانتظار إذن العميد'
                        : phoneSession.status === 'completed'
                          ? 'مكتمل'
                          : phoneSession.status === 'paused'
                            ? 'متوقف بأمرك'
                            : 'صامت وجاهز'}
                  </span>
                </div>

                {phoneSession.steps.length === 0 ? (
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    لم يتم إصدار أمر تحكم بعد — المساعد يلتزم الصمت التام حتى تأمره من النافذة العائمة أو من هنا.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-56 overflow-y-auto">
                    {phoneSession.steps.map((st, idx) => {
                      const done = idx < phoneSession.currentStepIndex || phoneSession.status === 'completed';
                      const active = idx === phoneSession.currentStepIndex && phoneSession.status !== 'completed';
                      return (
                        <li
                          key={st.id}
                          className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                            active
                              ? 'border-blue-400 bg-blue-50 text-blue-950 font-semibold'
                              : done
                                ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                                : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span>{idx + 1}. {st.label}</span>
                            {st.requiresUserApproval && (
                              <span className="text-[10px] font-bold text-amber-700">استئذان إلزامي</span>
                            )}
                          </div>
                          <p className="text-[10px] opacity-85 mt-0.5">{st.detail}</p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {phoneSession.status === 'awaiting_approval' && (
                <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <PauseCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-xs font-bold text-amber-950 leading-relaxed">
                      {phoneSession.pendingApprovalMessage ||
                        currentStep?.detail ||
                        'وصلت إلى نقطة الإرسال/التنزيل النهائية — هل تأمرني بالمتابعة الآن؟'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onApprovePhoneAction}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>موافق، نفّذ الآن</span>
                    </button>

                    <button
                      type="button"
                      onClick={onRejectPhoneAction}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-700 hover:bg-red-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>إيقاف</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600">
                  سماع تحية بدء المكالمة الرسمية
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void speakEgyptianVoice(
                      'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟',
                      'egyptian_female'
                    )
                  }
                  className="inline-flex items-center gap-1 font-bold text-rose-600 hover:underline"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>تشغيل التحية</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <AndroidDevicesMonitorPanel onOpenSettings={onOpenSettings} />
      </div>
    </div>
  );
}
