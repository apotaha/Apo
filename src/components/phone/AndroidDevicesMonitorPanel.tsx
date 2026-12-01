import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { resolveApiUrl } from '../../services/apiBaseUrl';

interface DeviceSecurityCheckSummary {
  checkId: string;
  titleArabic: string;
  status: string;
  summaryArabic: string;
}

interface PairedAndroidDeviceOverview {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  accountLabel: string;
  appVersion: string;
  status: 'active' | 'expired' | 'revoked';
  createdAtMs: number;
  lastSeenAtMs: number;
  wsConnected: boolean;
  killSwitchActive: boolean;
  pendingApprovalCount: number;
  pendingApprovalSummary: string;
  lastWsEventMs: number;
  latestSecurityReport: {
    reportId: string;
    overallStatus: string;
    securityPatchLevel: string;
    checkedAtMs: number;
    receivedAtMs: number;
    serverSummaryArabic: string;
    serverRecommendations: string[];
    report?: {
      androidVersion?: string;
      checks?: DeviceSecurityCheckSummary[];
    };
  } | null;
}

interface SyncedAndroidControlLog {
  id: string;
  deviceId: string;
  operationId: string;
  operationType: string;
  decision: string;
  executionStatus: string;
  fingerprintPrefix: string;
  summaryArabic: string;
  decidedAtMs: number;
}

interface RemoteCommandRecord {
  commandId: string;
  targetDeviceId: string;
  source: 'web' | 'openclaw';
  commandText: string;
  status: string;
  resultSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface AndroidDevicesMonitorPanelProps {
  onOpenSettings?: () => void;
}

function formatTimeArabic(ms: number): string {
  if (!ms) return 'غير مسجل';
  return new Date(ms).toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AndroidDevicesMonitorPanel({
  onOpenSettings,
}: AndroidDevicesMonitorPanelProps) {
  const [devices, setDevices] = useState<PairedAndroidDeviceOverview[]>([]);
  const [recentLogs, setRecentLogs] = useState<SyncedAndroidControlLog[]>([]);
  const [remoteCommands, setRemoteCommands] = useState<RemoteCommandRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [commandInput, setCommandInput] = useState('');
  const [commandSource, setCommandSource] = useState<'web' | 'openclaw'>('web');
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/web/devices/overview'));
      if (!res.ok) {
        setLoadError(`تعذر جلب حالة الأجهزة المقترنة من الخادم (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        devices?: PairedAndroidDeviceOverview[];
        recentLogs?: SyncedAndroidControlLog[];
        remoteCommands?: RemoteCommandRecord[];
      };
      if (data.ok) {
        setLoadError(null);
        const list = Array.isArray(data.devices) ? data.devices : [];
        setDevices(list);
        setRecentLogs(Array.isArray(data.recentLogs) ? data.recentLogs : []);
        setRemoteCommands(Array.isArray(data.remoteCommands) ? data.remoteCommands : []);
        if (!selectedDeviceId && list.length > 0) {
          const active = list.find((d) => d.status === 'active') ?? list[0];
          setSelectedDeviceId(active.deviceId);
        }
      }
    } catch {
      setLoadError('تعذر الاتصال بالخادم لجلب بيانات أجهزة Android المقترنة.');
    } finally {
      setLoading(false);
    }
  }, [selectedDeviceId]);

  useEffect(() => {
    void loadOverview();
    const id = setInterval(() => void loadOverview(), 5000);
    return () => clearInterval(id);
  }, [loadOverview]);

  const handleDispatchRemoteCommand = async () => {
    const clean = commandInput.trim();
    if (!clean || !selectedDeviceId) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await fetch(
        resolveApiUrl(`/api/web/devices/${encodeURIComponent(selectedDeviceId)}/command`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            commandText: clean,
            source: commandSource,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        setFeedback({
          ok: true,
          text:
            data.message ||
            'تم إرسال الأمر إلى الهاتف عبر WSS وينتظر الموافقة الفردية على الجهاز.',
        });
        setCommandInput('');
      } else {
        setFeedback({
          ok: false,
          text: data.error || 'تعذر إرسال الأمر إلى الهاتف.',
        });
      }
      await loadOverview();
    } catch {
      setFeedback({ ok: false, text: 'تعذر الاتصال بالخادم لإرسال الأمر.' });
    } finally {
      setSending(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      const res = await fetch(
        resolveApiUrl(`/api/auth/sessions/${encodeURIComponent(sessionId)}/revoke`),
        { method: 'POST' },
      );
      if (!res.ok) {
        setFeedback({ ok: false, text: `تعذر إلغاء الجلسة على الخادم (HTTP ${res.status}).` });
      } else {
        setFeedback({ ok: true, text: 'تم إلغاء الجلسة وفصل قناة WSS الفوري بنجاح.' });
      }
      await loadOverview();
    } catch {
      setFeedback({ ok: false, text: 'تعذر الاتصال بالخادم لإلغاء الجلسة.' });
    }
  };

  return (
    <section className="glass-panel rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              مراقبة أجهزة Android Native المقترنة وقناة WSS
            </h3>
            <p className="text-xs text-slate-600">
              عرض الحالة الحقيقية فقط من الخادم: اتصال WSS، حالة Kill Switch، الموافقات المعلقة، تقارير الأمان، وسجلات التحكم المزامنة.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
            >
              إدارة رموز الاقتران
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
          {loadError}
        </div>
      )}

      {devices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center space-y-1.5">
          <p className="text-xs font-bold text-slate-800">
            لا توجد أجهزة Android مقترنة مسجلة على الخادم حالياً
          </p>
          <p className="text-[11px] text-slate-600">
            أنشئ رمز اقتران أحادي الاستخدام من صفحة الإعدادات ثم أدخله في تطبيق Android Native لتظهر هنا حالته المباشرة وتقاريره.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Real Paired Devices Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {devices.map((dev) => (
              <div
                key={dev.sessionId}
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  dev.killSwitchActive
                    ? 'border-red-300 bg-red-50/50'
                    : dev.status === 'active'
                      ? 'border-slate-200 bg-white'
                      : 'border-slate-200 bg-slate-50/70 opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {dev.deviceName}
                    </p>
                    <p dir="ltr" className="font-mono text-[10px] text-slate-500 truncate">
                      {dev.deviceId} · {dev.accountLabel}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        dev.wsConnected
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {dev.wsConnected ? (
                        <Wifi className="h-3 w-3" />
                      ) : (
                        <WifiOff className="h-3 w-3" />
                      )}
                      <span>{dev.wsConnected ? 'WSS متصل' : 'WSS غير متصل'}</span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        dev.killSwitchActive
                          ? 'bg-red-100 text-red-700'
                          : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {dev.killSwitchActive ? (
                        <ShieldAlert className="h-3 w-3" />
                      ) : (
                        <ShieldCheck className="h-3 w-3" />
                      )}
                      <span>
                        {dev.killSwitchActive ? 'Kill Switch مفعّل' : 'التحكم جاهز'}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>حالة الجلسة: {dev.status}</span>
                  <span>آخر اتصال: {formatTimeArabic(dev.lastWsEventMs || dev.lastSeenAtMs)}</span>
                </div>

                {dev.pendingApprovalCount > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-semibold text-amber-900 flex items-start gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      موافقات معلقة على الهاتف ({dev.pendingApprovalCount}):{' '}
                      {dev.pendingApprovalSummary || 'ينتظر قرار المستخدم على الهاتف'}
                    </span>
                  </div>
                )}

                {dev.latestSecurityReport && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-2 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2 font-bold text-emerald-900">
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        تقرير أمان الجهاز ({dev.latestSecurityReport.overallStatus})
                      </span>
                      <span className="text-[10px] text-emerald-700">
                        تصحيح {dev.latestSecurityReport.securityPatchLevel || 'غير متاح'} ·{' '}
                        {formatTimeArabic(dev.latestSecurityReport.receivedAtMs)}
                      </span>
                    </div>
                    <p className="text-emerald-900/90 leading-relaxed">
                      {dev.latestSecurityReport.serverSummaryArabic}
                    </p>
                    {dev.latestSecurityReport.serverRecommendations?.length > 0 && (
                      <ul className="list-disc list-inside text-[10px] text-emerald-900/80 space-y-0.5 pt-0.5">
                        {dev.latestSecurityReport.serverRecommendations.slice(0, 3).map((rec, idx) => (
                          <li key={idx}>{rec}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {dev.status === 'active' && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleRevokeSession(dev.sessionId)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-[10px] font-bold text-red-700 hover:bg-red-50"
                    >
                      <ShieldOff className="h-3 w-3" />
                      <span>إلغاء وفصل الجلسة</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Safe Remote Command Dispatch via Server -> WSS -> Android Approval Engine */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">
                إرسال أمر موجّه إلى الهاتف عبر جسر WSS الآمن (Web / OpenClaw)
              </p>
              <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5">
                لن ينفذ الهاتف أي عملية حساسة قبل موافقة المستخدم الفردية على الجهاز
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="md:col-span-4 h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
              >
                {devices.map((d) => (
                  <option key={d.sessionId} value={d.deviceId}>
                    {d.deviceName} ({d.wsConnected ? 'متصل WSS' : 'غير متصل'})
                  </option>
                ))}
              </select>

              <select
                value={commandSource}
                onChange={(e) =>
                  setCommandSource(e.target.value === 'openclaw' ? 'openclaw' : 'web')
                }
                className="md:col-span-2 h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-900"
              >
                <option value="web">مصدر: Web</option>
                <option value="openclaw">مصدر: OpenClaw</option>
              </select>

              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder="مثال: فحص الأمان أو افتح تطبيق الكاميرا"
                className="md:col-span-4 h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900"
              />

              <button
                type="button"
                disabled={sending || !commandInput.trim() || !selectedDeviceId}
                onClick={() => void handleDispatchRemoteCommand()}
                className="md:col-span-2 inline-flex h-9 items-center justify-center gap-1 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>إرسال للهاتف</span>
              </button>
            </div>

            {feedback && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                  feedback.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </div>

          {/* Remote Commands & Synced Audit Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <Send className="h-3.5 w-3.5 text-indigo-600" />
                <span>الأوامر المرسلة عبر جسر WSS ({remoteCommands.length})</span>
              </div>
              {remoteCommands.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  لم تُرسل أوامر عن بُعد بعد.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {remoteCommands.slice(0, 8).map((cmd) => (
                    <div
                      key={cmd.commandId}
                      className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2 font-bold text-slate-800">
                        <span className="truncate">{cmd.commandText}</span>
                        <span className="font-mono text-[10px] text-indigo-700">
                          {cmd.source} · {cmd.status}
                        </span>
                      </div>
                      {cmd.resultSummary && (
                        <p className="text-slate-600 mt-0.5">{cmd.resultSummary}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <History className="h-3.5 w-3.5 text-emerald-600" />
                <span>سجلات التحكم المزامنة من Android ({recentLogs.length})</span>
              </div>
              {recentLogs.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  لا توجد سجلات تحكم مزامنة من الهاتف حتى الآن.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {recentLogs.slice(0, 8).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2 font-bold text-slate-800">
                        <span>{log.operationType}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatTimeArabic(log.decidedAtMs)}
                        </span>
                      </div>
                      <p className="text-slate-600">{log.summaryArabic}</p>
                      <p dir="ltr" className="font-mono text-[10px] text-slate-500">
                        {log.decision} · {log.executionStatus}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
