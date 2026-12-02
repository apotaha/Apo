import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  Eye,
  FolderGit2,
  GitBranch,
  KeyRound,
  Layers,
  Lock,
  PauseCircle,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Unlink,
  UserCheck,
  Workflow,
  X,
} from 'lucide-react';
import {
  githubOpenClawClient,
  type GitHubAccountRecord,
  type GitHubOpenClawOverviewResponse,
  type OpenClawInstanceRecord,
  type OpenClawPermissionLevel,
  type RuntimeLogRecord,
} from '../../services/githubOpenClawClient';
import type { ProjectItem } from '../../types/workspace';

interface GitHubOpenClawCenterViewProps {
  adminToken: string | null;
  projects: ProjectItem[];
  onOpenKeyCenter?: () => void;
}

type SubTabId =
  | 'dashboard'
  | 'accounts'
  | 'repos_projects'
  | 'openclaw'
  | 'orchestrator'
  | 'audit';

function formatTs(ms: number | null | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

function authStatusLabel(status: string): { label: string; tone: string } {
  switch (status) {
    case 'connected':
      return { label: 'متصل', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'expired':
      return { label: 'منتهي الصلاحية', tone: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'needs_reauth':
      return { label: 'يحتاج إعادة مصادقة', tone: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'revoked':
      return { label: 'مفصول / ملغى', tone: 'bg-slate-100 text-slate-600 border-slate-300' };
    default:
      return { label: status, tone: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function runtimeStatusLabel(status: string): { label: string; tone: string } {
  switch (status) {
    case 'running':
      return { label: 'يعمل فعلياً', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'stopped':
      return { label: 'متوقف', tone: 'bg-slate-100 text-slate-700 border-slate-200' };
    case 'disconnected':
      return { label: 'منقطع الاتصال', tone: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'error':
      return { label: 'خطأ', tone: 'bg-rose-50 text-rose-700 border-rose-200' };
    default:
      return { label: status, tone: 'bg-sky-50 text-sky-700 border-sky-200' };
  }
}

export function GitHubOpenClawCenterView({
  adminToken,
  projects,
  onOpenKeyCenter,
}: GitHubOpenClawCenterViewProps) {
  const [activeTab, setActiveTab] = useState<SubTabId>('dashboard');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Overview & Pagination/Filter
  const [overview, setOverview] = useState<GitHubOpenClawOverviewResponse | null>(null);
  const [page, setPage] = useState(1);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'repos'>('updated');

  // Account Profile Drawer / Modal
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [accountDetail, setAccountDetail] = useState<{
    account: GitHubAccountRecord;
    repositories: GitHubOpenClawOverviewResponse['repositories'];
    auditLogs: GitHubOpenClawOverviewResponse['auditLogs'];
  } | null>(null);
  const [editMeta, setEditMeta] = useState<{ displayName: string; category: string; description: string }>({
    displayName: '',
    category: 'team',
    description: '',
  });

  // Connect Account Form (OAuth + Encrypted Token)
  const [connToken, setConnToken] = useState('');
  const [connMethod, setConnMethod] = useState<'pat' | 'github_app' | 'oauth'>('pat');
  const [connName, setConnName] = useState('');
  const [connCategory, setConnCategory] = useState('production');
  const [connDesc, setConnDesc] = useState('');
  const [connConsent, setConnConsent] = useState(false);

  // Project Assignment & Repo Inspect
  const [assignProjectId, setAssignProjectId] = useState(projects[0]?.id || 'proj-101');
  const [assignAccountId, setAssignAccountId] = useState('');
  const [assignRepo, setAssignRepo] = useState('');
  const [assignBranch, setAssignBranch] = useState('main');
  const [assignRuntimeId, setAssignRuntimeId] = useState('');

  const [inspectRuntimeId, setInspectRuntimeId] = useState('');
  const [inspectRepo, setInspectRepo] = useState('');
  const [inspectData, setInspectData] = useState<{
    exists: boolean;
    files: string[];
    dependencies: Record<string, string>;
    selectedFile: string | null;
    fileContent: string | null;
  } | null>(null);

  // OpenClaw Multi-Instance Manager
  const [rtName, setRtName] = useState('');
  const [rtProviderId, setRtProviderId] = useState('linux_node_runtime');
  const [rtAccountId, setRtAccountId] = useState('');
  const [rtAllowedRepo, setRtAllowedRepo] = useState('');
  const [rtBranch, setRtBranch] = useState('main');
  const [rtMaxConcurrent, setRtMaxConcurrent] = useState(3);
  const [rtMaxMemMb, setRtMaxMemMb] = useState(512);
  const [rtUpgradeTarget, setRtUpgradeTarget] = useState('2.5.0');
  const [selectedLogsRuntimeId, setSelectedLogsRuntimeId] = useState<string>('');
  const [runtimeLogs, setRuntimeLogs] = useState<RuntimeLogRecord[]>([]);

  // Custom Provider Adapter Registration
  const [customProvName, setCustomProvName] = useState('');
  const [customProvKind, setCustomProvKind] = useState('ssh_vps');
  const [customProvFullLinux, setCustomProvFullLinux] = useState(true);
  const [customProvNote, setCustomProvNote] = useState('');

  // Central Orchestrator Form
  const [orchTitle, setOrchTitle] = useState('');
  const [orchTaskType, setOrchTaskType] = useState('dev_task');
  const [orchAccountId, setOrchAccountId] = useState('');
  const [orchProjectId, setOrchProjectId] = useState(projects[0]?.id || '');
  const [orchRepo, setOrchRepo] = useState('');
  const [orchBranch, setOrchBranch] = useState('madar/feature-dev');
  const [orchRuntimeId, setOrchRuntimeId] = useState('');
  const [orchAgentCode, setOrchAgentCode] = useState('OPENCLAW_EXEC');
  const [orchPermLevel, setOrchPermLevel] = useState<OpenClawPermissionLevel>('standard_dev');
  const [orchPriority, setOrchPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [orchIdemKey, setOrchIdemKey] = useState('');
  const [orchFilePath, setOrchFilePath] = useState('');
  const [orchFileContent, setOrchFileContent] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await githubOpenClawClient.getOverview({
        page,
        pageSize: 12,
        q: searchQ,
        status: statusFilter,
      });
      setOverview(res);
      if (!assignAccountId && res.allAccountsMini.length > 0) {
        setAssignAccountId(res.allAccountsMini[0].id);
        setOrchAccountId(res.allAccountsMini[0].id);
        setRtAccountId(res.allAccountsMini[0].id);
      }
      if (!selectedLogsRuntimeId && res.instances.length > 0) {
        setSelectedLogsRuntimeId(res.instances[0].id);
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل بيانات مركز GitHub و OpenClaw.',
      });
    } finally {
      setLoading(false);
    }
  }, [page, searchQ, statusFilter, assignAccountId, selectedLogsRuntimeId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Listen for GitHub OAuth Popup postMessage
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.data && ev.data.type === 'MADAR_GITHUB_OAUTH_SUCCESS') {
        setBanner({
          kind: 'success',
          text: `تم ربط حساب GitHub عبر OAuth بنجاح (${ev.data.accountId}).`,
        });
        void loadOverview();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadOverview]);

  useEffect(() => {
    if (!selectedLogsRuntimeId) return;
    void githubOpenClawClient
      .getInstanceLogs(selectedLogsRuntimeId)
      .then((r) => setRuntimeLogs(r.logs))
      .catch(() => {});
  }, [selectedLogsRuntimeId, overview]);

  const sortedAccounts = useMemo(() => {
    const list = [...(overview?.accounts || [])];
    if (sortBy === 'name') {
      return list.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ar'));
    }
    if (sortBy === 'repos') {
      return list.sort((a, b) => b.repositoriesCount - a.repositoriesCount);
    }
    return list;
  }, [overview?.accounts, sortBy]);

  const reposForAccount = useCallback(
    (accId: string) => (overview?.repositories || []).filter((r) => r.accountId === accId),
    [overview?.repositories]
  );

  const openAccountProfile = async (accId: string) => {
    setSelectedAccountId(accId);
    setBusy(`profile:${accId}`);
    try {
      const detail = await githubOpenClawClient.getAccountDetail(accId);
      setAccountDetail(detail);
      setEditMeta({
        displayName: detail.account.displayName,
        category: detail.account.category,
        description: detail.account.description,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر فتح ملف الحساب.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleStartGitHubOAuth = async () => {
    if (!connConsent) {
      setBanner({
        kind: 'error',
        text: 'يرجى تأكيد موافقة مالك الحساب أولاً قبل فتح مصادقة GitHub OAuth.',
      });
      return;
    }
    setBusy('oauth_url');
    try {
      const res = await githubOpenClawClient.getOAuthUrl({
        category: connCategory,
        description: connDesc,
        consent: connConsent,
      });
      // Open external GitHub OAuth authorize URL directly in a popup (per AI Studio OAuth rules)
      const popup = window.open(res.url, 'madar_github_oauth', 'width=640,height=740,menubar=no,toolbar=no');
      if (!popup) {
        setBanner({
          kind: 'info',
          text: `تم حظر النافذة المنبثقة من المتصفح. اسمح بالنوافذ المنبثقة لهذا الموقع أو أضف Callback URL: ${res.redirectUri}`,
        });
      } else {
        setBanner({ kind: 'info', text: 'تم فتح نافذة مصادقة GitHub الرسمية — أكمل التفويض لإتمام الربط.' });
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر بدء GitHub OAuth.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleConnectToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connConsent) {
      setBanner({
        kind: 'error',
        text: 'يجب تأكيد موافقة مالك الحساب الصريحة قبل ربط أي حساب GitHub.',
      });
      return;
    }
    setBusy('connect_token');
    try {
      const res = await githubOpenClawClient.connectAccount(
        {
          token: connToken,
          authMethod: connMethod,
          displayName: connName || undefined,
          category: connCategory,
          description: connDesc,
          ownerConsentConfirmed: connConsent,
        },
        adminToken
      );
      setConnToken('');
      setConnName('');
      setConnDesc('');
      setBanner({
        kind: 'success',
        text: `تم ربط حساب @${res.account.username} وتشفير رمز الوصول واكتشاف ${res.repositories.length} مستودع.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل ربط حساب GitHub.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRunAccountAction = async (
    accountId: string,
    action: 'health' | 'sync' | 'refresh' | 'disable' | 'enable' | 'revoke'
  ) => {
    setBusy(`acc:${action}:${accountId}`);
    try {
      if (action === 'health') {
        const res = await githubOpenClawClient.checkAccountHealth(accountId);
        setBanner({
          kind: 'success',
          text: `نتيجة فحص الحساب: ${res.authStatus} · المتبقي من Rate Limit: ${res.rateLimitRemaining ?? '—'}`,
        });
      } else if (action === 'sync') {
        const res = await githubOpenClawClient.syncRepositories(accountId);
        setBanner({
          kind: 'success',
          text: `تمت مزامنة ${res.repositories.length} مستودع بنجاح.`,
        });
      } else if (action === 'refresh') {
        await githubOpenClawClient.refreshAccountToken(accountId, adminToken);
        setBanner({ kind: 'success', text: 'تم تجديد Token بنجاح واستعادة حالة الاتصال.' });
      } else if (action === 'disable') {
        await githubOpenClawClient.changeAccountStatus(accountId, 'disable', adminToken);
        setBanner({ kind: 'info', text: 'تم تعطيل الحساب مؤقتاً.' });
      } else if (action === 'enable') {
        await githubOpenClawClient.changeAccountStatus(accountId, 'enable', adminToken);
        setBanner({ kind: 'success', text: 'تمت إعادة تفعيل الحساب.' });
      } else if (action === 'revoke') {
        await githubOpenClawClient.changeAccountStatus(accountId, 'disconnect_revoke', adminToken);
        setBanner({ kind: 'info', text: 'تم فصل الحساب وإلغاء ومسح رموز الوصول المشفرة.' });
      }
      await loadOverview();
      if (selectedAccountId === accountId) {
        await openAccountProfile(accountId);
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'فشل تنفيذ العملية على الحساب.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAccountMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccountId) return;
    setBusy('save_meta');
    try {
      await githubOpenClawClient.updateAccountMeta(selectedAccountId, editMeta, adminToken);
      setBanner({ kind: 'success', text: 'تم حفظ تعديلات اسم الحساب وتصنيفه ووصفه.' });
      await loadOverview();
      await openAccountProfile(selectedAccountId);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر تعديل بيانات الحساب.' });
    } finally {
      setBusy(null);
    }
  };

  const handleTogglePermission = async (
    accountId: string,
    key: 'canReadRepos' | 'canWriteBranches' | 'canDispatchOpenClaw' | 'canMerge' | 'canDeploy',
    nextVal: boolean
  ) => {
    setBusy(`perm:${key}`);
    try {
      await githubOpenClawClient.updateAccountPermissions(accountId, { [key]: nextVal }, adminToken);
      setBanner({ kind: 'success', text: 'تم تحديث صلاحية الحساب وتسجيل الحدث في سجل التدقيق.' });
      await loadOverview();
      if (selectedAccountId === accountId) await openAccountProfile(accountId);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر تحديث الصلاحيات.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAssignProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('assign_project');
    try {
      await githubOpenClawClient.assignProject(
        {
          projectId: assignProjectId,
          accountId: assignAccountId,
          repoFullName: assignRepo,
          branch: assignBranch,
          runtimeId: assignRuntimeId || null,
        },
        adminToken
      );
      setBanner({ kind: 'success', text: `تم تخصيص المشروع ${assignProjectId} للمستودع ${assignRepo} مع عزل كامل عن الحسابات الأخرى.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تخصيص المشروع.' });
    } finally {
      setBusy(null);
    }
  };

  const handleInspectWorkspace = async (file?: string) => {
    if (!inspectRuntimeId || !inspectRepo) return;
    setBusy('inspect_repo');
    try {
      const res = await githubOpenClawClient.inspectRuntimeRepo(inspectRuntimeId, inspectRepo, file);
      setInspectData({
        exists: res.exists,
        files: res.files,
        dependencies: res.dependencies,
        selectedFile: res.selectedFile,
        fileContent: res.fileContent,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تعذر فحص ملفات المستودع.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateInstance = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('create_instance');
    try {
      const res = await githubOpenClawClient.createInstance(
        {
          name: rtName,
          providerId: rtProviderId,
          githubAccountId: rtAccountId || null,
          allowedRepos: rtAllowedRepo ? [rtAllowedRepo] : [],
          branch: rtBranch,
          maxConcurrentTasks: rtMaxConcurrent,
          maxMemoryMb: rtMaxMemMb,
        },
        adminToken
      );
      setRtName('');
      setBanner({
        kind: 'success',
        text: `تم إنشاء بيئة "${res.instance.name}" في وضع متوقف (stopped) — اضغط "تشغيل فعلي" للتحقق والبدء.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل إنشاء بيئة OpenClaw.' });
    } finally {
      setBusy(null);
    }
  };

  const handleInstanceAction = async (
    rt: OpenClawInstanceRecord,
    action: 'start' | 'stop' | 'restart' | 'health_check' | 'simulate_disconnect' | 'reconnect'
  ) => {
    setBusy(`rt:${action}:${rt.id}`);
    try {
      const res = await githubOpenClawClient.controlInstance(rt.id, action, adminToken);
      setBanner({
        kind: res.instance.runtimeStatus === 'disconnected' ? 'info' : 'success',
        text: res.detail || `حالة البيئة "${rt.name}" الآن: ${runtimeStatusLabel(res.instance.runtimeStatus).label}`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل التحكم بالبيئة.' });
    } finally {
      setBusy(null);
    }
  };

  const handleUpgradeInstance = async (runtimeId: string) => {
    setBusy(`upgrade:${runtimeId}`);
    try {
      const res = await githubOpenClawClient.upgradeInstance(runtimeId, rtUpgradeTarget, adminToken);
      setBanner({
        kind: 'success',
        text: `تم إنشاء نسخة احتياطية (${res.backupId}) وترقية OpenClaw من ${res.previousVersion} إلى ${res.currentVersion}.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تحديث إصدار OpenClaw.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRegisterProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('reg_provider');
    try {
      await githubOpenClawClient.registerProvider(
        {
          name: customProvName,
          adapterKind: customProvKind,
          supportsFullLinux: customProvFullLinux,
          supportsLongPolling247: customProvFullLinux,
          caveatNote: customProvNote || undefined,
        },
        adminToken
      );
      setCustomProvName('');
      setCustomProvNote('');
      setBanner({ kind: 'success', text: 'تم تسجيل مزود التشغيل الجديد في النظام بنجاح.' });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تسجيل مزود التشغيل.' });
    } finally {
      setBusy(null);
    }
  };

  const handleOrchestrate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('orchestrate');
    try {
      const res = await githubOpenClawClient.orchestrateTask(
        {
          idempotencyKey: orchIdemKey.trim() || undefined,
          title: orchTitle,
          taskType: orchTaskType,
          accountId: orchAccountId,
          projectId: orchProjectId || null,
          repoFullName: orchRepo,
          branch: orchBranch,
          runtimeId: orchRuntimeId || null,
          assignedAgentCode: orchAgentCode,
          permissionLevel: orchPermLevel,
          priority: orchPriority,
          commandPayload: orchFilePath
            ? { action: 'edit_and_test', relPath: orchFilePath, newContent: orchFileContent, branchName: orchBranch }
            : { action: 'run_tests', branchName: orchBranch },
        },
        adminToken
      );
      if (res.waitingApproval) {
        setBanner({
          kind: 'info',
          text: `المهمة "${res.task.title}" توقفت عند بوابة موافقة المطور (${res.task.id}) — راجعها ووافق عليها أو ألغها.`,
        });
      } else if (res.deduplicated) {
        setBanner({ kind: 'info', text: `منع التنفيذ المكرر (Idempotency): المهمة (${res.task.id}) موجودة مسبقاً.` });
      } else {
        setBanner({ kind: 'success', text: `تم توجيه وتنفيذ المهمة (${res.task.id}) داخل بيئة OpenClaw المعزولة.` });
      }
      setOrchTitle('');
      setOrchIdemKey('');
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'تم رفض أو تأجيل المهمة.' });
      await loadOverview();
    } finally {
      setBusy(null);
    }
  };

  const handleTaskDecision = async (taskId: string, decision: 'approve' | 'cancel') => {
    setBusy(`dec:${taskId}`);
    try {
      await githubOpenClawClient.decideTask(taskId, decision, adminToken);
      setBanner({
        kind: decision === 'approve' ? 'success' : 'info',
        text: decision === 'approve' ? 'تم اعتماد العملية الحساسة وتنفيذها.' : 'تم إلغاء العملية الحساسة بأمان.',
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تسجيل القرار.' });
    } finally {
      setBusy(null);
    }
  };

  const handleKillAll = async () => {
    setBusy('kill_all');
    try {
      const res = await githubOpenClawClient.triggerKillAll(adminToken);
      setBanner({
        kind: 'info',
        text: `${res.message} (بيئات متوقفة: ${res.summary.stoppedInstances} · مهام ملغاة: ${res.summary.cancelledTasks})`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'فشل تفعيل Kill Switch.' });
    } finally {
      setBusy(null);
    }
  };

  const summary = overview?.summary;

  return (
    <div dir="rtl" className="space-y-5 pb-12">
      {/* Header */}
      <header className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 border border-slate-200/80">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <FolderGit2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">
                مركز إدارة حسابات GitHub وتشغيل OpenClaw المركزي
              </h1>
              <p className="text-xs text-slate-600">
                توسع ديناميكي لعدد غير محدود من الحسابات (10، 50 أو أكثر) · عزل تام للمستودعات والأسرار · تشغيل وإدارة عدة نسخ OpenClaw مستقلة
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!adminToken && onOpenKeyCenter && (
            <button
              type="button"
              onClick={onOpenKeyCenter}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-800 hover:bg-amber-100"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>فتح خزنة المصادقة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث البيانات</span>
          </button>
          <button
            type="button"
            onClick={() => void handleKillAll()}
            disabled={busy === 'kill_all'}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-bold text-white hover:bg-rose-700 shadow-sm"
          >
            <Power className="h-3.5 w-3.5" />
            <span>Kill Switch المركزي</span>
          </button>
        </div>
      </header>

      {/* Banner */}
      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 ${
            banner.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : banner.kind === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-sky-200 bg-sky-50 text-sky-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="shrink-0 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white/90 p-1.5">
        {[
          { id: 'dashboard', label: 'لوحة القيادة والحسابات', icon: Layers },
          { id: 'accounts', label: 'ربط وإدارة الحسابات', icon: UserCheck },
          { id: 'repos_projects', label: 'المستودعات والمشروعات وفحص الكود', icon: Code2 },
          { id: 'openclaw', label: 'بيئات OpenClaw المتعددة', icon: Server },
          { id: 'orchestrator', label: 'منسق المهام والموافقات', icon: Workflow },
          { id: 'audit', label: 'الأمان وسجل التدقيق', icon: ShieldCheck },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as SubTabId)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-all ${
                active
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* ==================== TAB 1: DASHBOARD ==================== */}
      {activeTab === 'dashboard' && (
        <div className="space-y-5">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">إجمالي حسابات GitHub</div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{summary?.totalAccounts ?? 0}</div>
              <div className="text-[10.5px] text-emerald-700 mt-0.5">متصلة: {summary?.connectedAccounts ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">تحتاج إعادة مصادقة</div>
              <div className="text-2xl font-black text-amber-700 mt-1 tabular-nums">{summary?.needsReauthAccounts ?? 0}</div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">منتهية / تحتاج توثيق</div>
            </div>
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">المستودعات المكتشفة</div>
              <div className="text-2xl font-black text-blue-700 mt-1 tabular-nums">{summary?.totalRepositories ?? 0}</div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">مشروعات مخصصة: {summary?.assignedProjectsCount ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">بيئات OpenClaw</div>
              <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{summary?.totalInstances ?? 0}</div>
              <div className="text-[10.5px] text-emerald-700 mt-0.5">
                عاملة: {summary?.runningInstances ?? 0} · متوقفة: {summary?.stoppedInstances ?? 0}
              </div>
            </div>
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">المهام النشطة / المعلقة</div>
              <div className="text-2xl font-black text-indigo-700 mt-1 tabular-nums">{summary?.runningTasks ?? 0}</div>
              <div className="text-[10.5px] text-amber-700 mt-0.5">بانتظار موافقة: {summary?.waitingApprovalTasks ?? 0}</div>
            </div>
            <div className="glass-panel rounded-2xl p-3.5 border border-slate-200/80">
              <div className="text-[11px] font-semibold text-slate-500">المهام الفاشلة / أخطاء</div>
              <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">{summary?.failedTasks ?? 0}</div>
              <div className="text-[10.5px] text-rose-600 mt-0.5">
                أخطاء اتصال: {summary?.recentConnectionErrors?.length ?? 0}
              </div>
            </div>
          </div>

          {/* Search, Filter, Sort & Paginated Accounts List */}
          <section className="glass-panel rounded-2xl p-5 space-y-4 border border-slate-200/80">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">
                قائمة الحسابات القابلة للتوسع (صفحة {overview?.pagination.page ?? 1} من {overview?.pagination.totalPages ?? 1} · الإجمالي {overview?.pagination.total ?? 0})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute right-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQ}
                    onChange={(e) => {
                      setPage(1);
                      setSearchQ(e.target.value);
                    }}
                    placeholder="بحث باسم الحساب أو الفئة..."
                    className="h-8.5 w-56 rounded-xl border border-slate-200 bg-white pr-8 pl-3 text-xs"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setPage(1);
                    setStatusFilter(e.target.value);
                  }}
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                >
                  <option value="all">كل الحالات</option>
                  <option value="connected">متصل</option>
                  <option value="expired">منتهي الصلاحية</option>
                  <option value="needs_reauth">يحتاج إعادة مصادقة</option>
                  <option value="disabled">معطّل</option>
                  <option value="revoked">ملغى</option>
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                >
                  <option value="updated">الأحدث تحديثاً</option>
                  <option value="name">ترتيب أبجدي</option>
                  <option value="repos">الأكثر مستودعات</option>
                </select>
              </div>
            </div>

            {sortedAccounts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                لا توجد حسابات مطابقة. انتقل إلى تبويب "ربط وإدارة الحسابات" لإضافة أول حساب GitHub عبر OAuth أو Token مشفر.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {sortedAccounts.map((acc) => {
                  const st = authStatusLabel(acc.authStatus);
                  return (
                    <div
                      key={acc.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 hover:border-slate-300 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-slate-900 truncate">{acc.displayName}</span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              {acc.category}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                            @{acc.username} · ghId={acc.githubAccountId}
                          </div>
                        </div>
                        <span className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold shrink-0 ${st.tone}`}>
                          {acc.accountStatus === 'disabled' ? 'معطّل' : st.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                        <div>
                          <div className="text-slate-400">المستودعات</div>
                          <div className="font-bold text-slate-900 tabular-nums">{acc.repositoriesCount}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">بيئات OpenClaw</div>
                          <div className="font-bold text-slate-900 tabular-nums">{acc.assignedRuntimes.length}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">Rate Limit</div>
                          <div className="font-mono font-bold text-slate-800 tabular-nums">
                            {acc.usageInfo ? `${acc.usageInfo.rateLimitRemaining}/${acc.usageInfo.rateLimitLimit}` : '—'}
                          </div>
                        </div>
                      </div>

                      {acc.lastError && (
                        <div className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-700">
                          {acc.lastError}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void openAccountProfile(acc.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[11px] font-bold text-white hover:bg-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>ملف الحساب (13 مؤشراً)</span>
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleRunAccountAction(acc.id, 'health')}
                            className="h-8 rounded-lg border border-slate-200 px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            فحص
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRunAccountAction(acc.id, 'sync')}
                            className="h-8 rounded-lg border border-slate-200 px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            مزامنة
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination Bar */}
            {overview && overview.pagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 border-t border-slate-200/80 text-xs">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-lg border border-slate-200 px-3 font-bold disabled:opacity-40"
                >
                  الصفحة السابقة
                </button>
                <span className="font-mono text-slate-600">
                  {page} / {overview.pagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= overview.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="h-8 rounded-lg border border-slate-200 px-3 font-bold disabled:opacity-40"
                >
                  الصفحة التالية
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 2: ACCOUNTS MANAGER ==================== */}
      {activeTab === 'accounts' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-5 glass-panel rounded-2xl p-5 space-y-4 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-emerald-600" />
              <span>إضافة وربط حساب GitHub جديد (دون حد أقصى)</span>
            </h2>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <label className="flex items-start gap-2 font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={connConsent}
                  onChange={(e) => setConnConsent(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  أؤكد موافقة مالك هذا الحساب الصريحة وأنه مفوض للاستخدام داخل MADAR (لا يُفترض أن جميع الحسابات مملوكة لشخص واحد).
                </span>
              </label>

              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleStartGitHubOAuth()}
                  disabled={busy === 'oauth_url'}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>ربط رسمي عبر GitHub OAuth</span>
                </button>
                <span className="text-[11px] text-slate-500">
                  {overview?.oauthConfigured ? 'OAuth مهيأ على الخادم' : 'أو استخدم ربط Token مشفر أدناه'}
                </span>
              </div>
            </div>

            <form onSubmit={(e) => void handleConnectToken(e)} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">اسم العرض بالحساب</label>
                  <input
                    type="text"
                    value={connName}
                    onChange={(e) => setConnName(e.target.value)}
                    placeholder="مثال: فريق الإنتاج / العميل A"
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">التصنيف</label>
                  <select
                    value={connCategory}
                    onChange={(e) => setConnCategory(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                  >
                    <option value="production">إنتاج (Production)</option>
                    <option value="team">فريق (Team)</option>
                    <option value="client">عميل خارجي (Client)</option>
                    <option value="sandbox">تجارب (Sandbox)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">آلية المصادقة</label>
                <select
                  value={connMethod}
                  onChange={(e) => setConnMethod(e.target.value as any)}
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                >
                  <option value="pat">Fine-Grained / Personal Access Token (مشفر AES-256-GCM)</option>
                  <option value="github_app">GitHub App Installation Token</option>
                  <option value="oauth">OAuth Access Token</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">رمز الوصول (يُحفظ مشفراً في الخادم فقط ولا يُرسل للمتصفح أو النماذج)</label>
                <input
                  type="password"
                  required
                  dir="ltr"
                  value={connToken}
                  onChange={(e) => setConnToken(e.target.value)}
                  placeholder="ghp_... أو github_pat_..."
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">وصف الحساب ونطاق مسؤوليته</label>
                <input
                  type="text"
                  value={connDesc}
                  onChange={(e) => setConnDesc(e.target.value)}
                  placeholder="مثال: مستودعات بوتات العملاء مع منع Merge التلقائي"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3"
                />
              </div>

              <button
                type="submit"
                disabled={busy === 'connect_token'}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>تحقق وربط الحساب واكتشاف المستودعات</span>
              </button>
            </form>
          </section>

          <section className="xl:col-span-7 glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900">إدارة الحسابات وصلاحياتها ودورة حياة التوثيق</h2>
            <div className="space-y-2.5 max-h-[600px] overflow-y-auto">
              {(overview?.accounts || []).map((acc) => {
                const st = authStatusLabel(acc.authStatus);
                return (
                  <div key={acc.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 text-sm">{acc.displayName}</span>
                        <span className="mr-2 font-mono text-[11px] text-slate-500" dir="ltr">
                          @{acc.username} · {acc.tokenMaskedHint}
                        </span>
                      </div>
                      <span className={`rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${st.tone}`}>
                        {acc.accountStatus === 'disabled' ? 'معطّل مؤقتاً' : st.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRunAccountAction(acc.id, 'health')}
                        className="h-7 rounded-lg border border-slate-200 px-2.5 font-semibold hover:bg-slate-50"
                      >
                        اختبار الاتصال
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRunAccountAction(acc.id, 'sync')}
                        className="h-7 rounded-lg border border-slate-200 px-2.5 font-semibold hover:bg-slate-50"
                      >
                        اكتشاف المستودعات
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRunAccountAction(acc.id, 'refresh')}
                        className="h-7 rounded-lg border border-sky-200 bg-sky-50 px-2.5 font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        تجديد Token
                      </button>
                      {acc.accountStatus === 'active' ? (
                        <button
                          type="button"
                          onClick={() => void handleRunAccountAction(acc.id, 'disable')}
                          className="h-7 rounded-lg border border-amber-200 bg-amber-50 px-2.5 font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          تعطيل مؤقت
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRunAccountAction(acc.id, 'enable')}
                          className="h-7 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          إعادة تفعيل
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRunAccountAction(acc.id, 'revoke')}
                        className="h-7 rounded-lg border border-rose-200 bg-rose-50 px-2.5 font-semibold text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1"
                      >
                        <Unlink className="h-3 w-3" />
                        <span>فصل وإلغاء</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void openAccountProfile(acc.id)}
                        className="h-7 rounded-lg bg-slate-900 px-2.5 font-bold text-white"
                      >
                        التفاصيل والصلاحيات
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 3: REPOSITORIES, PROJECTS & CODE INSPECTOR ==================== */}
      {activeTab === 'repos_projects' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-5 glass-panel rounded-2xl p-5 space-y-4 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-blue-600" />
              <span>تخصيص مشروع لحساب ومستودع محدد (عزل كامل)</span>
            </h2>

            <form onSubmit={(e) => void handleAssignProject(e)} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">المشروع</label>
                <input
                  type="text"
                  required
                  value={assignProjectId}
                  onChange={(e) => setAssignProjectId(e.target.value)}
                  placeholder="معرّف المشروع مثل proj-101"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">حساب GitHub المصرّح به</label>
                <select
                  value={assignAccountId}
                  onChange={(e) => {
                    setAssignAccountId(e.target.value);
                    const firstRepo = reposForAccount(e.target.value)[0];
                    setAssignRepo(firstRepo?.fullName || '');
                  }}
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                >
                  <option value="">— اختر حساباً —</option>
                  {(overview?.allAccountsMini || []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName} (@{a.username})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">المستودع التابع للحساب</label>
                <select
                  value={assignRepo}
                  onChange={(e) => setAssignRepo(e.target.value)}
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                >
                  <option value="">— اختر مستودعاً —</option>
                  {reposForAccount(assignAccountId).map((r) => (
                    <option key={r.id} value={r.fullName}>
                      {r.fullName} ({r.defaultBranch})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الفرع</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={assignBranch}
                    onChange={(e) => setAssignBranch(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">بيئة OpenClaw (اختياري)</label>
                  <select
                    value={assignRuntimeId}
                    onChange={(e) => setAssignRuntimeId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                  >
                    <option value="">تلقائي حسب الحساب</option>
                    {(overview?.instances || [])
                      .filter((i) => !i.githubAccountId || i.githubAccountId === assignAccountId)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} ({i.providerId})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <button
                type="submit"
                disabled={busy === 'assign_project'}
                className="h-9 w-full rounded-xl bg-blue-600 text-xs font-bold text-white hover:bg-blue-700"
              >
                حفظ التخصيص وعزل المشروع
              </button>
            </form>

            <div className="pt-3 border-t border-slate-200/80 space-y-2">
              <h3 className="text-xs font-bold text-slate-800">التخصيصات الحالية ({overview?.assignments.length ?? 0})</h3>
              <div className="space-y-1.5 max-h-[220px] overflow-y-auto text-xs">
                {(overview?.assignments || []).map((a) => (
                  <div key={a.id} className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 font-mono">{a.projectId}</div>
                      <div className="text-[11px] text-slate-500 font-mono truncate">
                        {a.repoFullName} @ {a.branch}
                      </div>
                    </div>
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">معزول</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="xl:col-span-7 glass-panel rounded-2xl p-5 space-y-4 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Code2 className="h-4 w-4 text-indigo-600" />
              <span>إدارة المستودع برمجياً داخل OpenClaw (فحص الملفات · الاعتماديات · قراءة الكود)</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <select
                value={inspectRuntimeId}
                onChange={(e) => setInspectRuntimeId(e.target.value)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-2.5"
              >
                <option value="">— اختر بيئة OpenClaw —</option>
                {(overview?.instances || []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
              <select
                value={inspectRepo}
                onChange={(e) => setInspectRepo(e.target.value)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
              >
                <option value="">— اختر المستودع —</option>
                {(overview?.repositories || []).map((r) => (
                  <option key={r.id} value={r.fullName}>
                    {r.fullName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleInspectWorkspace()}
                disabled={!inspectRuntimeId || !inspectRepo || busy === 'inspect_repo'}
                className="h-9 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white disabled:opacity-40"
              >
                فحص مساحة العمل والاعتماديات
              </button>
            </div>

            {inspectData && (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 text-xs">
                {!inspectData.exists ? (
                  <p className="text-slate-500">لم تُنشأ مساحة عمل لهذا المستودع داخل هذه البيئة بعد — شغّل مهمة برمجية من تبويب "منسق المهام".</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {inspectData.files.map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => void handleInspectWorkspace(f)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
                            inspectData.selectedFile === f
                              ? 'border-indigo-500 bg-indigo-50 text-indigo-800 font-bold'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>

                    {Object.keys(inspectData.dependencies).length > 0 && (
                      <div className="rounded-lg bg-slate-50 p-2.5 font-mono text-[11px]" dir="ltr">
                        deps: {JSON.stringify(inspectData.dependencies)}
                      </div>
                    )}

                    {inspectData.fileContent !== null && (
                      <pre dir="ltr" className="max-h-56 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-emerald-300">
                        {inspectData.fileContent}
                      </pre>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-slate-200/80">
              <h3 className="text-xs font-bold text-slate-800 mb-2">
                المستودعات المكتشفة ({overview?.repositories.length ?? 0})
              </h3>
              <div className="overflow-x-auto max-h-[260px]">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-2 font-bold">المستودع</th>
                      <th className="py-2 px-2 font-bold">الفرع</th>
                      <th className="py-2 px-2 font-bold">الخصوصية</th>
                      <th className="py-2 px-2 font-bold">اللغة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.repositories || []).map((repo) => (
                      <tr key={repo.id}>
                        <td className="py-2 px-2 font-mono text-[11px] text-slate-900">{repo.fullName}</td>
                        <td className="py-2 px-2 font-mono text-[11px] text-slate-600">{repo.defaultBranch}</td>
                        <td className="py-2 px-2">{repo.isPrivate ? 'خاص' : 'عام'}</td>
                        <td className="py-2 px-2 font-mono text-[11px] text-slate-600">{repo.language || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 4: OPENCLAW MULTI-INSTANCE MANAGER ==================== */}
      {activeTab === 'openclaw' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-5 space-y-4">
            <div className="glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Server className="h-4 w-4 text-amber-600" />
                <span>إنشاء بيئة OpenClaw مستقلة جديدة</span>
              </h2>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                تنبيه معماري: لا يُثبت OpenClaw داخل مستودعات GitHub. كل بيئة تُنشأ بمساحة عمل وذاكرة معزولة وبحالة مبدئية <strong>متوقفة (stopped)</strong> حتى تبدأها فعلياً.
              </p>

              <form onSubmit={(e) => void handleCreateInstance(e)} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">اسم النسخة / البيئة</label>
                  <input
                    type="text"
                    required
                    value={rtName}
                    onChange={(e) => setRtName(e.target.value)}
                    placeholder="مثال: openclaw-team-alpha"
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">مزود بيئة التشغيل (Runtime Adapter)</label>
                  <select
                    value={rtProviderId}
                    onChange={(e) => setRtProviderId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                  >
                    {(overview?.providers || []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.isEphemeral ? '(مؤقتة)' : p.supportsFullLinux ? '(Linux كامل)' : '(Edge متوافق فقط)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">الحساب المصرّح</label>
                    <select
                      value={rtAccountId}
                      onChange={(e) => setRtAccountId(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                    >
                      <option value="">بدون ربط بحساب محدد</option>
                      {(overview?.allAccountsMini || []).map((a) => (
                        <option key={a.id} value={a.id}>
                          @{a.username}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">المستودع المصرح (اختياري)</label>
                    <select
                      value={rtAllowedRepo}
                      onChange={(e) => setRtAllowedRepo(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                    >
                      <option value="">كل مستودعات الحساب</option>
                      {reposForAccount(rtAccountId).map((r) => (
                        <option key={r.id} value={r.fullName}>
                          {r.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">الفرع</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={rtBranch}
                      onChange={(e) => setRtBranch(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">أقصى مهام متوازية</label>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={rtMaxConcurrent}
                      onChange={(e) => setRtMaxConcurrent(Number(e.target.value))}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">حد الذاكرة MB</label>
                    <input
                      type="number"
                      min={128}
                      max={8192}
                      value={rtMaxMemMb}
                      onChange={(e) => setRtMaxMemMb(Number(e.target.value))}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy === 'create_instance'}
                  className="h-9 w-full rounded-xl bg-slate-900 text-xs font-bold text-white hover:bg-slate-800"
                >
                  إنشاء بيئة OpenClaw (Stopped)
                </button>
              </form>
            </div>

            {/* Custom Provider Adapter Registration */}
            <div className="glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
              <h3 className="text-xs font-bold text-slate-900">تسجيل مزود تشغيل مستقبلي (Extensible Runtime Adapter)</h3>
              <form onSubmit={(e) => void handleRegisterProvider(e)} className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={customProvName}
                    onChange={(e) => setCustomProvName(e.target.value)}
                    placeholder="اسم المزود (مثال: AWS EC2 Runner)"
                    className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5"
                  />
                  <select
                    value={customProvKind}
                    onChange={(e) => setCustomProvKind(e.target.value)}
                    className="h-8.5 rounded-xl border border-slate-200 bg-white px-2"
                  >
                    <option value="ssh_vps">خادم VPS / SSH</option>
                    <option value="docker_host">حاوية Docker مستقلة</option>
                    <option value="cloud_vm">آلة سحابية (VM)</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={customProvNote}
                  onChange={(e) => setCustomProvNote(e.target.value)}
                  placeholder="ملاحظة تقنية / قيود البيئة..."
                  className="h-8.5 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={customProvFullLinux}
                      onChange={(e) => setCustomProvFullLinux(e.target.checked)}
                    />
                    <span>يدعم Linux الكامل و Long Polling</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busy === 'reg_provider'}
                    className="h-8 rounded-lg border border-slate-300 bg-white px-3 font-bold text-slate-800 hover:bg-slate-50"
                  >
                    إضافة مزود
                  </button>
                </div>
              </form>
            </div>
          </section>

          <section className="xl:col-span-7 space-y-4">
            <div className="glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  مركز التحكم في نسخ OpenClaw ({overview?.instances.length ?? 0})
                </h2>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500">نسخة التحديث:</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={rtUpgradeTarget}
                    onChange={(e) => setRtUpgradeTarget(e.target.value)}
                    className="h-7 w-20 rounded-lg border border-slate-200 px-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-3 max-h-[420px] overflow-y-auto">
                {(overview?.instances || []).map((rt) => {
                  const st = runtimeStatusLabel(rt.runtimeStatus);
                  return (
                    <div key={rt.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-slate-900">{rt.name}</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              v{rt.openclawVersion}
                            </span>
                            {rt.isEphemeral && (
                              <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                بيئة مؤقتة (Ephemeral)
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10.5px] text-slate-500" dir="ltr">
                            {rt.id} · {rt.providerId} · memNs={rt.memoryNamespace}
                          </div>
                        </div>
                        <span className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${st.tone}`}>
                          {st.label}
                        </span>
                      </div>

                      {rt.ephemeralWarning && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600">
                          {rt.ephemeralWarning}
                        </div>
                      )}

                      {rt.lastError && (
                        <div className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-700">
                          {rt.lastError}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'start')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 font-bold text-white"
                        >
                          <Play className="h-3 w-3" />
                          <span>تشغيل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'stop')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700"
                        >
                          <PauseCircle className="h-3 w-3" />
                          <span>إيقاف</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'restart')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700"
                        >
                          <RotateCw className="h-3 w-3" />
                          <span>إعادة تشغيل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'health_check')}
                          className="h-7 rounded-lg border border-sky-200 bg-sky-50 px-2.5 font-semibold text-sky-800"
                        >
                          فحص صحة
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'simulate_disconnect')}
                          className="h-7 rounded-lg border border-amber-200 bg-amber-50 px-2.5 font-semibold text-amber-800"
                        >
                          محاكاة انقطاع
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInstanceAction(rt, 'reconnect')}
                          className="h-7 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 font-semibold text-emerald-800"
                        >
                          إعادة ربط
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUpgradeInstance(rt.id)}
                          className="h-7 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 font-semibold text-indigo-800"
                        >
                          ترقية + Backup
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedLogsRuntimeId(rt.id)}
                          className="h-7 rounded-lg bg-slate-900 px-2.5 font-bold text-white"
                        >
                          السجل المباشر
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Runtime Live Logs */}
            <div className="glass-panel rounded-2xl p-4 space-y-2 border border-slate-200/80">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Terminal className="h-4 w-4 text-emerald-600" />
                  <span>السجل المباشر لبيئة OpenClaw ({selectedLogsRuntimeId || '—'})</span>
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] space-y-1" dir="ltr">
                {runtimeLogs.length === 0 ? (
                  <div className="text-slate-500">No runtime logs yet.</div>
                ) : (
                  runtimeLogs.map((l) => (
                    <div
                      key={l.id}
                      className={
                        l.level === 'error'
                          ? 'text-rose-400'
                          : l.level === 'warn'
                          ? 'text-amber-300'
                          : l.level === 'success'
                          ? 'text-emerald-300'
                          : 'text-slate-300'
                      }
                    >
                      [{l.level}] {l.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 5: CENTRAL ORCHESTRATOR & APPROVAL GATE ==================== */}
      {activeTab === 'orchestrator' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-5 glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-indigo-600" />
              <span>توجيه وتشغيل مهمة عبر OpenClaw Orchestrator</span>
            </h2>

            <form onSubmit={(e) => void handleOrchestrate(e)} className="space-y-2.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">عنوان ووصف المهمة</label>
                <input
                  type="text"
                  required
                  value={orchTitle}
                  onChange={(e) => setOrchTitle(e.target.value)}
                  placeholder="مثال: تحديث وحدة التحقق وتشغيل الاختبارات (أو Merge / Deploy للمراجعة)"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">حساب GitHub</label>
                  <select
                    required
                    value={orchAccountId}
                    onChange={(e) => {
                      setOrchAccountId(e.target.value);
                      const r = reposForAccount(e.target.value)[0];
                      setOrchRepo(r?.fullName || '');
                    }}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                  >
                    <option value="">— اختر حساباً —</option>
                    {(overview?.allAccountsMini || []).map((a) => (
                      <option key={a.id} value={a.id}>
                        @{a.username} ({a.authStatus})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">المستودع</label>
                  <select
                    required
                    value={orchRepo}
                    onChange={(e) => setOrchRepo(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                  >
                    <option value="">— اختر مستودعاً —</option>
                    {reposForAccount(orchAccountId).map((r) => (
                      <option key={r.id} value={r.fullName}>
                        {r.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">بيئة OpenClaw</label>
                  <select
                    value={orchRuntimeId}
                    onChange={(e) => setOrchRuntimeId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5"
                  >
                    <option value="">توجيه تلقائي لأقرب بيئة عاملة</option>
                    {(overview?.instances || []).map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.runtimeStatus})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الفرع</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={orchBranch}
                    onChange={(e) => setOrchBranch(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الوكيل</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={orchAgentCode}
                    onChange={(e) => setOrchAgentCode(e.target.value)}
                    className="h-8.5 w-full rounded-xl border border-slate-200 bg-white px-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">مستوى الصلاحية</label>
                  <select
                    value={orchPermLevel}
                    onChange={(e) => setOrchPermLevel(e.target.value as OpenClawPermissionLevel)}
                    className="h-8.5 w-full rounded-xl border border-slate-200 bg-white px-2"
                  >
                    <option value="read_only">قراءة فقط</option>
                    <option value="branch_dev">فرع تطوير</option>
                    <option value="standard_dev">تطوير واختبار</option>
                    <option value="privileged_approval">حساس (موافقة مطور)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الأولوية</label>
                  <select
                    value={orchPriority}
                    onChange={(e) => setOrchPriority(e.target.value as any)}
                    className="h-8.5 w-full rounded-xl border border-slate-200 bg-white px-2"
                  >
                    <option value="low">منخفضة</option>
                    <option value="medium">متوسطة</option>
                    <option value="high">عالية</option>
                    <option value="critical">حرجة</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={orchProjectId}
                  onChange={(e) => setOrchProjectId(e.target.value)}
                  placeholder="projectId (اختياري)"
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={orchIdemKey}
                  onChange={(e) => setOrchIdemKey(e.target.value)}
                  placeholder="idempotencyKey (اختياري)"
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={orchTaskType}
                  onChange={(e) => setOrchTaskType(e.target.value)}
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2"
                >
                  <option value="dev_task">مهمة تطوير + اختبارات</option>
                  <option value="long_polling">خدمة Long Polling (Linux فقط)</option>
                  <option value="webhook_dispatch">Webhook متوافق مع Worker</option>
                  <option value="merge_pr">دمج Merge (يتطلب موافقة)</option>
                  <option value="deploy_prod">نشر Deploy (يتطلب موافقة)</option>
                </select>
                <input
                  type="text"
                  dir="ltr"
                  value={orchFilePath}
                  onChange={(e) => setOrchFilePath(e.target.value)}
                  placeholder="ملف للتعديل مثل src/index.mjs"
                  className="h-8.5 rounded-xl border border-slate-200 bg-white px-2.5 font-mono"
                />
              </div>

              {orchFilePath && (
                <textarea
                  rows={2}
                  dir="ltr"
                  value={orchFileContent}
                  onChange={(e) => setOrchFileContent(e.target.value)}
                  placeholder="المحتوى الجديد للملف داخل فرع المهمة..."
                  className="w-full rounded-xl border border-slate-200 bg-white p-2.5 font-mono"
                />
              )}

              <button
                type="submit"
                disabled={busy === 'orchestrate'}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-700"
              >
                <Send className="h-3.5 w-3.5" />
                <span>توجيه وتنفيذ المهمة</span>
              </button>
            </form>
          </section>

          <section className="xl:col-span-7 glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900">
              طابور المهام وبوابة موافقات المطور ({overview?.tasks.length ?? 0})
            </h2>
            <div className="space-y-2.5 max-h-[580px] overflow-y-auto">
              {(overview?.tasks || []).map((t) => (
                <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">{t.title}</div>
                      <div className="font-mono text-[10.5px] text-slate-500" dir="ltr">
                        {t.id} · repo={t.repoFullName} · branch={t.branch} · agent={t.assignedAgentCode}
                      </div>
                    </div>
                    <span
                      className={`rounded-md px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                        t.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : t.status === 'WAITING_APPROVAL'
                          ? 'bg-amber-50 text-amber-800'
                          : t.status === 'FAILED' || t.status === 'CANCELLED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-sky-50 text-sky-700'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>

                  {t.routingReason && <div className="text-[11px] text-slate-600">{t.routingReason}</div>}
                  {t.resultSummary && (
                    <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">{t.resultSummary}</div>
                  )}
                  {t.errorMessage && (
                    <div className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">{t.errorMessage}</div>
                  )}

                  {t.status === 'WAITING_APPROVAL' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleTaskDecision(t.id, 'approve')}
                        className="h-7 rounded-lg bg-emerald-600 px-3 font-bold text-white"
                      >
                        موافقة وتنفيذ
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTaskDecision(t.id, 'cancel')}
                        className="h-7 rounded-lg border border-rose-200 bg-rose-50 px-3 font-bold text-rose-700"
                      >
                        رفض وإلغاء
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 6: SECURITY & AUDIT LOGS ==================== */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="glass-panel rounded-2xl p-4 space-y-1 border border-slate-200/80">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Lock className="h-4 w-4 text-emerald-600" />
                <span>خزنة الأسرار المشفرة (AES-256-GCM)</span>
              </div>
              <p className="text-slate-600">
                لا تُخزّن أي رموز GitHub بصورة نصية مكشوفة ولا تُرسل لـ Gemini أو OpenClaw أو المتصفح.
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4 space-y-1 border border-slate-200/80">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                <span>عزل الحسابات والمشاريع ومنع التبديل للتحايل</span>
              </div>
              <p className="text-slate-600">
                تؤجَّل المهام عند بلوغ Rate Limit لحساب محدد ولا يُسمح مطلقاً بنقلها لحساب آخر لتجاوز الحصص.
              </p>
            </div>
            <div className="glass-panel rounded-2xl p-4 space-y-1 border border-slate-200/80">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <span>بوابة موافقة المطور الإلزامية</span>
              </div>
              <p className="text-slate-600">
                أي دمج أو نشر أو حذف أو تعديل صلاحيات أو أمر نظام خطر يقف تلقائياً في حالة WAITING_APPROVAL.
              </p>
            </div>
          </div>

          <section className="glass-panel rounded-2xl p-5 space-y-3 border border-slate-200/80">
            <h2 className="text-sm font-bold text-slate-900">سجل تدقيق الحسابات والعمليات الحساسة</h2>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 font-bold">الوقت</th>
                    <th className="py-2 px-2 font-bold">الفاعل</th>
                    <th className="py-2 px-2 font-bold">الحدث</th>
                    <th className="py-2 px-2 font-bold">النتيجة</th>
                    <th className="py-2 px-2 font-bold">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.auditLogs || []).map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 px-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatTs(ev.createdAtMs)}
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px] text-slate-700">{ev.actorLabel}</td>
                      <td className="py-2 px-2 font-mono text-[11px] text-slate-900">{ev.action}</td>
                      <td className="py-2 px-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${
                            ev.outcome === 'allowed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : ev.outcome === 'denied'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {ev.outcome}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-slate-700">{ev.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== ACCOUNT PROFILE MODAL (ALL 13 REQUIRED FIELDS) ==================== */}
      {selectedAccountId && accountDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setSelectedAccountId(null);
            setAccountDetail(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  ملف الحساب المستقل: {accountDetail.account.displayName} (@{accountDetail.account.username})
                </h3>
                <p className="font-mono text-[11px] text-slate-500" dir="ltr">
                  internalId={accountDetail.account.id} · githubId={accountDetail.account.githubAccountId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedAccountId(null);
                  setAccountDetail(null);
                }}
                className="h-8 w-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-slate-400">آلية المصادقة</div>
                <div className="font-bold text-slate-900 font-mono">{accountDetail.account.authMethod}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-slate-400">حالة الاتصال</div>
                <div className="font-bold text-slate-900">{authStatusLabel(accountDetail.account.authStatus).label}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-slate-400">آخر اتصال</div>
                <div className="font-bold text-slate-900">{formatTs(accountDetail.account.lastConnectionMs)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-slate-400">مؤشر Token (مقنّع)</div>
                <div className="font-mono font-bold text-slate-900">{accountDetail.account.tokenMaskedHint}</div>
              </div>
            </div>

            {/* Edit Metadata */}
            <form onSubmit={(e) => void handleSaveAccountMeta(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="text"
                value={editMeta.displayName}
                onChange={(e) => setEditMeta((m) => ({ ...m, displayName: e.target.value }))}
                placeholder="اسم العرض"
                className="h-8.5 rounded-xl border border-slate-200 px-3"
              />
              <input
                type="text"
                value={editMeta.category}
                onChange={(e) => setEditMeta((m) => ({ ...m, category: e.target.value }))}
                placeholder="التصنيف"
                className="h-8.5 rounded-xl border border-slate-200 px-3"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={editMeta.description}
                  onChange={(e) => setEditMeta((m) => ({ ...m, description: e.target.value }))}
                  placeholder="الوصف"
                  className="h-8.5 flex-1 rounded-xl border border-slate-200 px-3"
                />
                <button type="submit" className="h-8.5 rounded-xl bg-slate-900 px-3 font-bold text-white">
                  حفظ
                </button>
              </div>
            </form>

            {/* Permissions & Scopes */}
            <div className="rounded-xl border border-slate-200 p-3 space-y-2 text-xs">
              <div className="font-bold text-slate-900">
                الصلاحيات والنطاقات ({accountDetail.account.permissions.scopes.join(', ') || 'repo'})
              </div>
              <div className="flex flex-wrap gap-3">
                {[
                  { key: 'canReadRepos', label: 'قراءة المستودعات' },
                  { key: 'canWriteBranches', label: 'إنشاء وتعديل الفروع' },
                  { key: 'canDispatchOpenClaw', label: 'تشغيل مهام OpenClaw' },
                  { key: 'canMerge', label: 'تصريح Merge (يتطلب موافقة)' },
                  { key: 'canDeploy', label: 'تصريح Deploy (يتطلب موافقة)' },
                ].map((item) => {
                  const k = item.key as keyof typeof accountDetail.account.permissions;
                  const val = Boolean(accountDetail.account.permissions[k]);
                  return (
                    <label key={item.key} className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={val}
                        onChange={(e) => void handleTogglePermission(accountDetail.account.id, item.key as any, e.target.checked)}
                      />
                      <span>{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <div className="font-bold text-slate-900">المشروعات المخصصة ({accountDetail.account.assignedProjects.length})</div>
                {accountDetail.account.assignedProjects.length === 0 ? (
                  <p className="text-slate-500">لا توجد مشروعات مخصصة بعد.</p>
                ) : (
                  accountDetail.account.assignedProjects.map((p) => (
                    <div key={`${p.projectId}:${p.repoFullName}`} className="font-mono text-[11px] text-slate-700">
                      {p.projectId} → {p.repoFullName} ({p.branch})
                    </div>
                  ))
                )}
              </div>
              <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <div className="font-bold text-slate-900">بيئات OpenClaw المرتبطة ({accountDetail.account.assignedRuntimes.length})</div>
                {accountDetail.account.assignedRuntimes.length === 0 ? (
                  <p className="text-slate-500">لا توجد بيئات OpenClaw مخصصة بعد.</p>
                ) : (
                  accountDetail.account.assignedRuntimes.map((r) => (
                    <div key={r.id} className="font-mono text-[11px] text-slate-700">
                      {r.name} ({r.providerId}) — {r.runtimeStatus}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-3 space-y-1.5 text-xs">
              <div className="font-bold text-slate-900">سجل الأحداث الخاص بالحساب ({accountDetail.auditLogs.length})</div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {accountDetail.auditLogs.map((l) => (
                  <div key={l.id} className="text-[11px] text-slate-600">
                    <span className="font-mono text-slate-400">{formatTs(l.createdAtMs)}</span> ·{' '}
                    <span className="font-bold text-slate-800">{l.action}</span> — {l.detail}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
