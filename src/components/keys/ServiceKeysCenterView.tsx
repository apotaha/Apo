import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  AiProviderId,
  ProviderKeyPublicRecord,
  ProviderKeyStatus,
  ProviderSummaryStats,
  VaultAuthStatus,
  VaultOverviewResponse,
} from '../../types/workspace';
import {
  addProviderKey,
  deleteProviderKey,
  fetchAdminAuthStatus,
  fetchProviderKeys,
  fetchVaultOverview,
  loginAdminVault,
  logoutAdminVault,
  rotateProviderActiveKey,
  setupAdminPasscode,
  testAllProviderKeys,
  testSingleProviderKey,
  updateProviderKey,
} from '../../services/keyVaultService';

interface ServiceKeysCenterViewProps {
  adminToken: string | null;
  adminExpiresAtMs: number | null;
  onSessionChange: (token: string | null, expiresAtMs: number | null) => void;
}

const PROVIDER_META: Record<
  AiProviderId,
  {
    title: string;
    shortTitle: string;
    subtitle: string;
    hintPlaceholder: string;
    icon: typeof Sparkles;
    accentClass: string;
    badgeClass: string;
    safetyNote: string;
  }
> = {
  gemini: {
    title: 'إدارة مفاتيح Gemini',
    shortTitle: 'مفاتيح Gemini',
    subtitle:
      'عدد غير محدود من مفاتيح Google Gemini — تُستخدم للمحادثة، الرؤية الحاسوبية، الواتساب، والفيديو مع تدوير تلقائي عند تجاوز الحصة.',
    hintPlaceholder: 'AIzaSy...',
    icon: Sparkles,
    accentClass: 'border-blue-300 bg-blue-50 text-blue-800',
    badgeClass: 'bg-blue-600 text-white',
    safetyNote:
      'عند فشل مفتاح أو وصوله لحد الطلبات HTTP 429، الخادم بينقل تلقائياً للمفتاح النشط اللي بعده.',
  },
  groq: {
    title: 'إدارة مفاتيح Groq',
    shortTitle: 'مفاتيح Groq',
    subtitle:
      'عدد غير محدود من مفاتيح Groq السريعة — خزنة مستقلة تماماً عن Gemini و ElevenLabs لتشغيل المحادثات النصية فائقة السرعة.',
    hintPlaceholder: 'gsk_...',
    icon: Cpu,
    accentClass: 'border-emerald-300 bg-emerald-50 text-emerald-800',
    badgeClass: 'bg-emerald-600 text-white',
    safetyNote:
      'إضافة أو إيقاف مفاتيح Groq مستقل تماماً ومش بيأثر بأي شكل على Gemini أو ElevenLabs.',
  },
  elevenlabs: {
    title: 'إدارة مفاتيح ElevenLabs',
    shortTitle: 'مفاتيح ElevenLabs',
    subtitle:
      'مجمع صوتيات غير محدود (تم إلغاء قيد الـ 11 مفتاح القديم نهائياً) للأصوات المصرية والسكرتير الشخصي وإنتاج الفيديو.',
    hintPlaceholder: 'sk_...',
    icon: Mic,
    accentClass: 'border-rose-300 bg-rose-50 text-rose-800',
    badgeClass: 'bg-rose-600 text-white',
    safetyNote:
      'حماية منع خصم الرصيد: لو حصل انقطاع بعد الإرسال أو HTTP 200 اتقطع، الخادم مش بيكرر توليد الصوت على مفتاح تاني أبداً.',
  },
  cloudflare_ai: {
    title: 'مفاتيح Cloudflare Workers AI',
    shortTitle: 'Cloudflare AI',
    subtitle:
      'رموز Cloudflare API Tokens (اختيارية عند عدم تفعيل Binding المباشر) لتشغيل Workers AI وAI Gateway وBrowser REST API بأمان من الخادم فقط.',
    hintPlaceholder: 'cf_token_...',
    icon: Cloud,
    accentClass: 'border-sky-300 bg-sky-50 text-sky-900',
    badgeClass: 'bg-sky-600 text-white',
    safetyNote:
      'يُختبر التوكن مباشرة ضد واجهة Cloudflare /user/tokens/verify على الخادم دون تسريب أي سر إلى المتصفح.',
  },
};

function formatDateTimeArabic(ms: number | null): string {
  if (!ms) return 'لم يتم بعد';
  try {
    return new Date(ms).toLocaleString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

function getKeyStatusBadge(status: ProviderKeyStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'active':
      return {
        label: 'نشط',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'verifying':
      return {
        label: 'جارٍ التحقق',
        className: 'border-sky-200 bg-sky-50 text-sky-800',
      };
    case 'quota_exceeded':
      return {
        label: 'تجاوز الحصة',
        className: 'border-amber-300 bg-amber-50 text-amber-900',
      };
    case 'rate_limited':
      return {
        label: 'تجاوز معدل الطلبات (429)',
        className: 'border-orange-300 bg-orange-50 text-orange-900',
      };
    case 'invalid':
      return {
        label: 'غير صالح',
        className: 'border-red-300 bg-red-50 text-red-800',
      };
    case 'paused':
      return {
        label: 'متوقف مؤقتاً',
        className: 'border-slate-300 bg-slate-100 text-slate-700',
      };
    case 'error':
    default:
      return {
        label: 'به خطأ',
        className: 'border-rose-300 bg-rose-50 text-rose-800',
      };
  }
}

function getConnectivityBadge(
  status: ProviderSummaryStats['connectivityStatus']
): { label: string; className: string } {
  switch (status) {
    case 'connected':
      return {
        label: 'متصل وجاهز',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'degraded':
      return {
        label: 'شغال مع مفاتيح تحتاج مراجعة',
        className: 'border-amber-200 bg-amber-50 text-amber-800',
      };
    case 'all_invalid_or_exhausted':
      return {
        label: 'كل المفاتيح غير صالحة أو مستهلكة',
        className: 'border-red-200 bg-red-50 text-red-800',
      };
    case 'unconfigured':
    default:
      return {
        label: 'غير مهيأ بعد',
        className: 'border-slate-200 bg-slate-100 text-slate-600',
      };
  }
}

export function ServiceKeysCenterView({
  adminToken,
  adminExpiresAtMs,
  onSessionChange,
}: ServiceKeysCenterViewProps) {
  const [activeProvider, setActiveProvider] = useState<AiProviderId>('gemini');
  const [authStatus, setAuthStatus] = useState<VaultAuthStatus | null>(null);
  const [overview, setOverview] = useState<VaultOverviewResponse | null>(null);
  const [keys, setKeys] = useState<ProviderKeyPublicRecord[]>([]);
  const [summary, setSummary] = useState<ProviderSummaryStats | null>(null);

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Admin Passcode form state
  const [passcodeInput, setPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Add-key form state (raw key wiped immediately after submit)
  const [newKeyValue, setNewKeyValue] = useState('');
  const [showNewKey, setShowNewKey] = useState(false);
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [addingKey, setAddingKey] = useState(false);

  // Row operations state
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [togglingKeyId, setTogglingKeyId] = useState<string | null>(null);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editingLabelValue, setEditingLabelValue] = useState('');
  const [savingLabelId, setSavingLabelId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);

  const isSessionExpired =
    Boolean(adminExpiresAtMs) && (adminExpiresAtMs as number) <= Date.now();
  const isUnlocked = Boolean(adminToken) && !isSessionExpired;

  useEffect(() => {
    if (isSessionExpired && adminToken) {
      onSessionChange(null, null);
      setBannerMessage({
        kind: 'info',
        text: 'انتهت مدة جلسة خزنة المفاتيح، من فضلك دخل رمز الإدارة تاني.',
      });
    }
  }, [isSessionExpired, adminToken, onSessionChange]);

  const loadOverviewAndAuth = useCallback(async () => {
    try {
      const [authRes, overviewRes] = await Promise.all([
        fetchAdminAuthStatus(adminToken),
        fetchVaultOverview(),
      ]);
      setAuthStatus(authRes);
      setOverview(overviewRes);
      if (adminToken && !authRes.authenticated) {
        onSessionChange(null, null);
      }
    } catch (err) {
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل حالة خزنة المفاتيح من الخادم.',
      });
    } finally {
      setLoadingInitial(false);
    }
  }, [adminToken, onSessionChange]);

  const loadActiveProviderKeys = useCallback(
    async (providerToLoad: AiProviderId, tokenToUse: string | null) => {
      if (!tokenToUse) {
        setKeys([]);
        return;
      }
      setLoadingKeys(true);
      try {
        const data = await fetchProviderKeys(providerToLoad, tokenToUse);
        setKeys(data.keys);
        setSummary(data.summary);
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 401) {
          onSessionChange(null, null);
        }
        setBannerMessage({
          kind: 'error',
          text: err instanceof Error ? err.message : 'حصلت مشكلة أثناء تحميل قائمة المفاتيح.',
        });
      } finally {
        setLoadingKeys(false);
      }
    },
    [onSessionChange]
  );

  useEffect(() => {
    void loadOverviewAndAuth();
  }, [loadOverviewAndAuth]);

  useEffect(() => {
    if (isUnlocked && adminToken) {
      void loadActiveProviderKeys(activeProvider, adminToken);
    } else {
      setKeys([]);
      setSummary(overview?.providers?.[activeProvider] ?? null);
    }
  }, [isUnlocked, adminToken, activeProvider, overview, loadActiveProviderKeys]);

  const activeSummary = useMemo(() => {
    if (summary && summary.provider === activeProvider) return summary;
    return overview?.providers?.[activeProvider] ?? null;
  }, [summary, overview, activeProvider]);

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPasscode = passcodeInput.trim();
    if (cleanPasscode.length < 6) {
      setBannerMessage({
        kind: 'error',
        text: 'رمز الإدارة لازم يكون 6 حروف أو أرقام على الأقل.',
      });
      return;
    }

    setAuthSubmitting(true);
    setBannerMessage(null);
    try {
      const needsSetup = authStatus?.authMode === 'needs_setup' || authStatus?.configured === false;
      const res = needsSetup
        ? await setupAdminPasscode(cleanPasscode)
        : await loginAdminVault(cleanPasscode);

      setPasscodeInput('');
      setShowPasscode(false);
      onSessionChange(res.token, res.expiresAtMs);
      setBannerMessage({
        kind: 'success',
        text: needsSetup
          ? 'تم ضبط رمز حماية الخزنة وفتحها بنجاح في الجلسة الحالية.'
          : 'تم فتح خزنة مفاتيح الذكاء بنجاح.',
      });
      await loadOverviewAndAuth();
      await loadActiveProviderKeys(activeProvider, res.token);
    } catch (err) {
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل التحقق من رمز الإدارة.',
      });
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLockVault = async () => {
    const current = adminToken;
    onSessionChange(null, null);
    setKeys([]);
    setNewKeyValue('');
    setConfirmDeleteId(null);
    setEditingKeyId(null);
    await logoutAdminVault(current);
    setBannerMessage({
      kind: 'info',
      text: 'تم قفل الخزنة ومسح جلسة الإدارة من الذاكرة المؤقتة بأمان.',
    });
    await loadOverviewAndAuth();
  };

  const handleAddKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    const rawToSend = newKeyValue.trim();
    const labelToSend = newKeyLabel.trim();

    if (!rawToSend) {
      setBannerMessage({
        kind: 'error',
        text: 'اكتب مفتاح الـ API الأول قبل الحفظ.',
      });
      return;
    }

    // Clear raw secret from UI state immediately once submitted
    setNewKeyValue('');
    setShowNewKey(false);
    setAddingKey(true);
    setBannerMessage(null);

    try {
      const res = await addProviderKey(activeProvider, rawToSend, labelToSend, adminToken);
      setNewKeyLabel('');
      setSummary(res.summary);
      await loadActiveProviderKeys(activeProvider, adminToken);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: 'success',
        text: `تم تشفير المفتاح وحفظه في خزنة ${PROVIDER_META[activeProvider].shortTitle} (${res.record.maskedHint}).`,
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إضافة المفتاح للخزنة.',
      });
    } finally {
      setAddingKey(false);
    }
  };

  const handleTestSingleKey = async (keyId: string) => {
    if (!adminToken) return;
    setTestingKeyId(keyId);
    setBannerMessage(null);
    try {
      const res = await testSingleProviderKey(activeProvider, keyId, adminToken);
      setSummary(res.summary);
      await loadActiveProviderKeys(activeProvider, adminToken);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل اختبار المفتاح.',
      });
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleTestAllKeys = async () => {
    if (!adminToken) return;
    setTestingAll(true);
    setBannerMessage(null);
    try {
      const res = await testAllProviderKeys(activeProvider, adminToken);
      setKeys(res.keys);
      setSummary(res.summary);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: res.failedCount === 0 && res.totalTested > 0 ? 'success' : 'info',
        text:
          res.totalTested === 0
            ? 'مفيش مفاتيح مضافة للاختبار حالياً في القسم ده.'
            : `تم اختبار ${res.totalTested} مفتاح: نجح ${res.passedCount} ومحتاج مراجعة ${res.failedCount}.`,
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل اختبار كل المفاتيح.',
      });
    } finally {
      setTestingAll(false);
    }
  };

  const handleRotateProvider = async () => {
    if (!adminToken) return;
    setRotating(true);
    setBannerMessage(null);
    try {
      const res = await rotateProviderActiveKey(activeProvider, adminToken);
      await loadActiveProviderKeys(activeProvider, adminToken);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: 'info',
        text: res.activeKeyId
          ? `تم تدوير الدور للمفتاح النشط التالي (إجمالي التدوير: ${res.totalRotations}).`
          : 'مفيش مفاتيح نشطة جاهزة للتدوير حالياً.',
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تدوير المفتاح النشط.',
      });
    } finally {
      setRotating(false);
    }
  };

  const handleToggleEnabled = async (key: ProviderKeyPublicRecord) => {
    if (!adminToken) return;
    setTogglingKeyId(key.id);
    setBannerMessage(null);
    try {
      const res = await updateProviderKey(
        activeProvider,
        key.id,
        { enabled: !key.enabled },
        adminToken
      );
      setSummary(res.summary);
      await loadActiveProviderKeys(activeProvider, adminToken);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: 'info',
        text: !key.enabled
          ? `تم تفعيل المفتاح (${key.maskedHint}).`
          : `تم إيقاف المفتاح مؤقتاً (${key.maskedHint}).`,
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تغيير حالة المفتاح.',
      });
    } finally {
      setTogglingKeyId(null);
    }
  };

  const handleSaveLabel = async (keyId: string) => {
    if (!adminToken) return;
    setSavingLabelId(keyId);
    setBannerMessage(null);
    try {
      const res = await updateProviderKey(
        activeProvider,
        keyId,
        { label: editingLabelValue.trim() },
        adminToken
      );
      setSummary(res.summary);
      setEditingKeyId(null);
      await loadActiveProviderKeys(activeProvider, adminToken);
      setBannerMessage({
        kind: 'success',
        text: 'تم تحديث الاسم التعريفي للمفتاح.',
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحديث الاسم التعريفي.',
      });
    } finally {
      setSavingLabelId(null);
    }
  };

  const handleConfirmDelete = async (key: ProviderKeyPublicRecord) => {
    if (!adminToken) return;
    setDeletingKeyId(key.id);
    setBannerMessage(null);
    try {
      const res = await deleteProviderKey(activeProvider, key.id, adminToken);
      setSummary(res.summary);
      setConfirmDeleteId(null);
      await loadActiveProviderKeys(activeProvider, adminToken);
      await loadOverviewAndAuth();
      setBannerMessage({
        kind: 'info',
        text:
          key.source === 'env_seed'
            ? `تم مسح المفتاح (${key.maskedHint}) ومنع إعادة استيراده تلقائياً من البيئة.`
            : `تم حذف المفتاح (${key.maskedHint}) نهائياً من الخزنة المشفرة.`,
      });
    } catch (err) {
      if ((err as { status?: number })?.status === 401) onSessionChange(null, null);
      setBannerMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حذف المفتاح.',
      });
    } finally {
      setDeletingKeyId(null);
    }
  };

  const meta = PROVIDER_META[activeProvider];
  const ProviderIcon = meta.icon;
  const encryptionMode = overview?.encryptionMode ?? authStatus?.encryptionMode ?? 'local_file_fallback';
  const productionHardened = overview?.productionHardened ?? authStatus?.productionHardened ?? false;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-violet-600 shrink-0" />
            <span>مركز إدارة مفاتيح الخدمات (عدد غير محدود)</span>
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            خزنة مشفّرة ومستقلة لكل مزوّد ذكاء اصطناعي: Gemini و Groq و ElevenLabs و Cloudflare AI — بدون أي مفاتيح ظاهرة في المتصفح أو APK.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadOverviewAndAuth();
              if (isUnlocked && adminToken) {
                void loadActiveProviderKeys(activeProvider, adminToken);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>تحديث الحالة</span>
          </button>

          {isUnlocked && (
            <button
              type="button"
              onClick={() => void handleLockVault()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-800 hover:bg-rose-100"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>قفل الخزنة</span>
            </button>
          )}
        </div>
      </div>

      {/* Honest Encryption Mode Disclosure */}
      <div
        className={`rounded-2xl border p-4 flex items-start gap-3 ${
          productionHardened
            ? 'border-emerald-200 bg-emerald-50/75 text-emerald-950'
            : 'border-amber-300 bg-amber-50/85 text-amber-950'
        }`}
      >
        {productionHardened ? (
          <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
        ) : (
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
        )}
        <div className="space-y-1 text-xs sm:text-sm">
          <div className="font-bold flex flex-wrap items-center gap-2">
            <span>
              {productionHardened
                ? 'وضع التشفير الإنتاجي مفعّل (AES-256-GCM عبر MADAR_KEYS_MASTER_KEY)'
                : 'وضع الحماية المحلي نشط — التشفير بمفتاح خزنة محلي (.madar_vault_key)'}
            </span>
            <span
              dir="ltr"
              className="rounded-md border border-current/20 bg-white/80 px-2 py-0.5 font-mono text-[11px]"
            >
              {encryptionMode}
            </span>
          </div>
          <p className="text-xs leading-relaxed opacity-90">
            {productionHardened
              ? 'جميع المفاتيح بتتشفّر قبل حفظها في قاعدة SQLite باستخدام مفتاح الخادم الرئيسي، وعمرها ما بترجع للمتصفح غير كقناع مختصر.'
              : 'الخادم شغّل تشفير AES-256-GCM بمفتاح محلي محفوظ بصلاحية 0600 لعدم ضبط MADAR_KEYS_MASTER_KEY بعد. قبل النشر على سيرفر إنتاج (VPS)، حط MADAR_KEYS_MASTER_KEY و MADAR_ADMIN_PASSCODE في متغيرات البيئة.'}
          </p>
        </div>
      </div>

      {/* Cross-Provider Independent Overview Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {(['gemini', 'groq', 'elevenlabs', 'cloudflare_ai'] as AiProviderId[]).map((pid) => {
          const pMeta = PROVIDER_META[pid];
          const PIcon = pMeta.icon;
          const stats = overview?.providers?.[pid];
          const conn = getConnectivityBadge(stats?.connectivityStatus ?? 'unconfigured');
          const isSelected = activeProvider === pid;

          return (
            <button
              key={pid}
              type="button"
              onClick={() => {
                setActiveProvider(pid);
                setConfirmDeleteId(null);
                setEditingKeyId(null);
              }}
              className={`text-right rounded-2xl border p-4 transition-all ${
                isSelected
                  ? 'border-slate-900 bg-white ring-2 ring-slate-900/10 shadow-xs'
                  : 'border-slate-200 bg-white/85 hover:border-slate-300 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-bold text-sm text-slate-900">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-xl border ${pMeta.accentClass}`}>
                    <PIcon className="h-4 w-4" />
                  </span>
                  <span>{pMeta.title}</span>
                </span>
                <span className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${conn.className}`}>
                  {conn.label}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center rounded-xl bg-slate-50 p-2 border border-slate-100">
                <div>
                  <div className="text-[10px] text-slate-500">الإجمالي</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {stats?.totalCount ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">النشط</div>
                  <div className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                    {stats?.activeCount ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">مراجعة/متوقف</div>
                  <div className="font-mono text-sm font-bold text-amber-700 tabular-nums">
                    {(stats?.needsReviewCount ?? 0) + (stats?.invalidCount ?? 0) + (stats?.pausedCount ?? 0)}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {bannerMessage && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold ${
            bannerMessage.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : bannerMessage.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <span className="flex items-start gap-2">
            {bannerMessage.kind === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            ) : bannerMessage.kind === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <Activity className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span>{bannerMessage.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            aria-label="إخفاء التنبيه"
            className="text-current/70 hover:text-current"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Admin Passcode Auth Gate */}
      {loadingInitial ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 flex items-center justify-center gap-2 text-sm font-semibold text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
          <span>جاري فحص حالة الخزنة المشفّرة...</span>
        </div>
      ) : !isUnlocked ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Lock className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                {authStatus?.authMode === 'needs_setup'
                  ? 'تهيئة رمز الإدارة لأول مرة لحماية الخزنة'
                  : 'افتح خزنة المفاتيح برمز الإدارة'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {authStatus?.authMode === 'needs_setup'
                  ? 'عيّن رمز مرور إداري (6 حروف/أرقام على الأقل) لحماية إضافة واختبار وحذف المفاتيح. التوكن بيتحفظ في ذاكرة الصفحة الحالية بس ومش بيتكتب في المتصفح.'
                  : 'دخل رمز الإدارة علشان تفتح قسم إدارة المفاتيح وتضيف أو تختبر أو تدور المفاتيح. الخادم بيشتغل عادي بمفاتيحه الحالية حتى والخزنة مقفولة.'}
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handlePasscodeSubmit(e)} className="flex flex-col sm:flex-row gap-2.5 max-w-xl">
            <div className="relative flex-1 min-w-0">
              <input
                type={showPasscode ? 'text' : 'password'}
                dir="ltr"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={
                  authStatus?.authMode === 'needs_setup'
                    ? 'اختر رمز إدارة قوي (6+ أحرف)...'
                    : 'أدخل رمز الإدارة...'
                }
                autoComplete="current-password"
                className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pr-3 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((p) => !p)}
                aria-label={showPasscode ? 'إخفاء الرمز' : 'إظهار الرمز'}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={authSubmitting}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 text-xs sm:text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-60 shrink-0"
            >
              {authSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Unlock className="h-4 w-4" />
              )}
              <span>
                {authStatus?.authMode === 'needs_setup' ? 'حفظ الرمز وفتح الخزنة' : 'فتح الخزنة'}
              </span>
            </button>
          </form>
        </section>
      ) : (
        /* Unlocked Provider Management Panel */
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5 shadow-xs">
          {/* Active Provider Header + Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex items-start gap-3">
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${meta.accentClass}`}>
                <ProviderIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">{meta.title}</h2>
                <p className="text-xs text-slate-600 mt-0.5">{meta.subtitle}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={testingAll || keys.length === 0}
                onClick={() => void handleTestAllKeys()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {testingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5" />
                )}
                <span>اختبار كل المفاتيح</span>
              </button>

              <button
                type="button"
                disabled={rotating || keys.length === 0}
                onClick={() => void handleRotateProvider()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${rotating ? 'animate-spin' : ''}`} />
                <span>تدوير المفتاح النشط</span>
              </button>
            </div>
          </div>

          {/* Safety Policy Note for Selected Provider */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-slate-600" />
            <span>{meta.safetyNote}</span>
          </div>

          {/* Per-Provider Stats Grid */}
          {activeSummary && (
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="text-[11px] text-slate-500">إجمالي المفاتيح</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {activeSummary.totalCount}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="text-[11px] text-emerald-700">نشط الآن</div>
                <div className="mt-1 font-mono text-lg font-bold text-emerald-900 tabular-nums">
                  {activeSummary.activeCount}
                </div>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <div className="text-[11px] text-amber-800">حصة / تبريد 429</div>
                <div className="mt-1 font-mono text-lg font-bold text-amber-950 tabular-nums">
                  {activeSummary.needsReviewCount}
                </div>
              </div>
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                <div className="text-[11px] text-rose-700">غير صالح / متوقف</div>
                <div className="mt-1 font-mono text-lg font-bold text-rose-950 tabular-nums">
                  {activeSummary.invalidCount + activeSummary.pausedCount}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>آخر اختبار</span>
                </div>
                <div className="mt-1 text-xs font-bold text-slate-800 truncate">
                  {formatDateTimeArabic(activeSummary.lastVerifiedAtMs)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Activity className="h-3 w-3" />
                  <span>آخر استخدام</span>
                </div>
                <div className="mt-1 text-xs font-bold text-slate-800 truncate">
                  {formatDateTimeArabic(activeSummary.lastUsedAtMs)}
                </div>
              </div>
            </div>
          )}

          {/* Add New Key Form (Unlimited) */}
          <form
            onSubmit={(e) => void handleAddKeySubmit(e)}
            className="rounded-2xl border border-violet-200 bg-violet-50/45 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-bold text-slate-900">
                إضافة مفتاح جديد في {meta.shortTitle} (سعة غير محدودة)
              </span>
              <span className="text-[11px] text-slate-600">
                بيتشفر على الخادم بـ AES-256-GCM والمفتاح الخام بيتمسح من الواجهة فور الإرسال
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <div className="relative md:col-span-6 min-w-0">
                <input
                  type={showNewKey ? 'text' : 'password'}
                  dir="ltr"
                  value={newKeyValue}
                  onChange={(e) => setNewKeyValue(e.target.value)}
                  placeholder={`ألصق مفتاح ${meta.shortTitle} هنا (${meta.hintPlaceholder})`}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowNewKey((p) => !p)}
                  aria-label={showNewKey ? 'إخفاء المفتاح' : 'إظهار مؤقت أثناء الكتابة'}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showNewKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              <div className="md:col-span-4 min-w-0">
                <input
                  type="text"
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="اسم تعريفي اختياري (مثلاً: حساب الشركة 2)"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={addingKey}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60"
                >
                  {addingKey ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  <span>إضافة المفتاح</span>
                </button>
              </div>
            </div>
          </form>

          {/* Keys List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                قائمة المفاتيح المحفوظة ({keys.length})
              </h3>
              {loadingKeys && (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>جاري التحديث...</span>
                </span>
              )}
            </div>

            {!loadingKeys && keys.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-1">
                <p className="text-sm font-bold text-slate-700">
                  مفيش مفاتيح مضافة في {meta.shortTitle} لسه
                </p>
                <p className="text-xs text-slate-500">
                  ضيف أول مفتاح من النموذج اللي فوق، وتقدر تضيف أي عدد إضافي في أي وقت للتدوير والحماية من نفاد الحصة.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {keys.map((item) => {
                  const statusInfo = getKeyStatusBadge(item.status);
                  const isEditing = editingKeyId === item.id;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  const isCoolingDown = Boolean(item.cooldownUntilMs && item.cooldownUntilMs > Date.now());

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 hover:border-slate-300 transition-colors"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingLabelValue}
                                  onChange={(e) => setEditingLabelValue(e.target.value)}
                                  placeholder="اكتب الاسم التعريفي..."
                                  className="h-8 rounded-lg border border-violet-300 bg-white px-2.5 text-xs font-bold text-slate-900 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={savingLabelId === item.id}
                                  onClick={() => void handleSaveLabel(item.id)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>حفظ</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingKeyId(null)}
                                  className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="font-bold text-sm text-slate-900">
                                  {item.label || `مفتاح ${meta.shortTitle}`}
                                </span>
                                <span
                                  dir="ltr"
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700"
                                >
                                  {item.maskedHint}
                                </span>
                              </>
                            )}

                            <span className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${statusInfo.className}`}>
                              {statusInfo.label}
                            </span>

                            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                              {item.source === 'env_seed' ? 'بيئة الخادم' : 'خزنة مدار'}
                            </span>

                            {isCoolingDown && item.cooldownUntilMs && (
                              <span className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">
                                تبريد حتى {formatDateTimeArabic(item.cooldownUntilMs)}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums">
                              مرات الاستخدام: <strong className="text-slate-800">{item.usageCount}</strong>
                            </span>
                            <span>آخر اختبار: {formatDateTimeArabic(item.lastVerifiedAtMs)}</span>
                            <span>آخر استخدام: {formatDateTimeArabic(item.lastUsedAtMs)}</span>
                            {item.lastHttpStatus && (
                              <span dir="ltr" className="font-mono">
                                HTTP {item.lastHttpStatus}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={testingKeyId === item.id || testingAll}
                            onClick={() => void handleTestSingleKey(item.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                          >
                            {testingKeyId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Activity className="h-3.5 w-3.5" />
                            )}
                            <span>اختبار</span>
                          </button>

                          <button
                            type="button"
                            disabled={togglingKeyId === item.id}
                            onClick={() => void handleToggleEnabled(item)}
                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-bold disabled:opacity-50 ${
                              item.enabled
                                ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {item.enabled ? (
                              <>
                                <PauseCircle className="h-3.5 w-3.5" />
                                <span>إيقاف مؤقت</span>
                              </>
                            ) : (
                              <>
                                <PlayCircle className="h-3.5 w-3.5" />
                                <span>تفعيل</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingKeyId(item.id);
                              setEditingLabelValue(item.label || '');
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>تعديل الاسم</span>
                          </button>

                          {!isConfirmingDelete ? (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>حذف</span>
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 p-1">
                              <button
                                type="button"
                                disabled={deletingKeyId === item.id}
                                onClick={() => void handleConfirmDelete(item)}
                                className="inline-flex h-6 items-center gap-1 rounded-md bg-rose-600 px-2 text-[11px] font-bold text-white hover:bg-rose-700 disabled:opacity-60"
                              >
                                {deletingKeyId === item.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )}
                                <span>تأكيد الحذف</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex h-6 items-center rounded-md bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                              >
                                تراجع
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {item.lastError && (
                        <div className="rounded-xl border border-rose-200 bg-rose-50/75 px-3 py-2 text-xs text-rose-900">
                          <strong>آخر ملاحظة فحص/تشغيل:</strong> {item.lastError}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sanitized Error & Event Log */}
          {activeSummary && activeSummary.recentErrors.length > 0 && (
            <div className="border-t border-slate-200 pt-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                سجل الأخطاء والأحداث المنقّح ({meta.shortTitle})
              </h3>
              <div className="space-y-1.5">
                {activeSummary.recentErrors.slice(0, 8).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span dir="ltr" className="font-mono text-[11px] text-slate-500">
                        {ev.maskedHint || activeProvider}
                      </span>
                      {ev.httpStatus && (
                        <span
                          dir="ltr"
                          className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700"
                        >
                          HTTP {ev.httpStatus}
                        </span>
                      )}
                      <span className="text-slate-800 font-medium truncate">{ev.message}</span>
                    </div>
                    <span className="text-[10.5px] text-slate-500 shrink-0">
                      {formatDateTimeArabic(ev.createdAtMs)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
