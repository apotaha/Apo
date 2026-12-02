import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  Bot,
  Check,
  Clock,
  Cloud,
  Code2,
  Cpu,
  Database,
  Download,
  Film,
  FlaskConical,
  Globe,
  History,
  KeyRound,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  StopCircle,
  Trash2,
  Wifi,
  Workflow,
  X,
} from 'lucide-react';
import type {
  AgentStatus,
  AgentTask,
  SpecializedAgent,
} from '../../types/workspace';
import { AgentStatusLabel } from '../common/TaskStatusLabel';
import {
  infraControlClient,
  type AgentConfigSnapshotRecord,
  type AgentRunRecord,
  type AgentRuntimeKind,
  type ManagedCloudAgentRecord,
  type UnifiedAgentLifecycleStatus,
} from '../../services/infraControlClient';
import { developerOsClient, type WorkforceRoleSpec } from '../../services/developerOsClient';

interface AgentsViewProps {
  agents: SpecializedAgent[];
  tasks: AgentTask[];
  selectedAgent: SpecializedAgent | null;
  activeRulesCount?: number;
  adminToken?: string | null;
  onSelectAgent: (agent: SpecializedAgent | null) => void;
  onSaveAgent: (agent: SpecializedAgent) => void;
  onAddAgent: (agent: Omit<SpecializedAgent, 'id' | 'lastUpdated' | 'isDemo'>) => void;
  onOpenTaskWindow: (taskId: string) => void;
  onOpenRulesPage: () => void;
  onOpenNetworkPage: () => void;
  onOpenCloudInfra?: () => void;
  onOpenKeyCenter?: () => void;
}

const RUNTIME_LABELS: Record<AgentRuntimeKind, { label: string; short: string; className: string }> = {
  cloudflare_agent: {
    label: 'Cloudflare Agent (Edge / DO)',
    short: 'Cloudflare',
    className: 'border-sky-200 bg-sky-50 text-sky-800',
  },
  openclaw_agent: {
    label: 'OpenClaw Agent (Linux Node)',
    short: 'OpenClaw Linux',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  gemini_agent: {
    label: 'Gemini Agent (Vision & Plan)',
    short: 'Gemini',
    className: 'border-blue-200 bg-blue-50 text-blue-800',
  },
  groq_agent: {
    label: 'Groq Agent (Ultra Fast)',
    short: 'Groq',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  internal_agent: {
    label: 'Internal Agent (Core)',
    short: 'Internal',
    className: 'border-slate-200 bg-slate-100 text-slate-700',
  },
};

const LIFECYCLE_STATUS_META: Record<
  UnifiedAgentLifecycleStatus,
  { label: string; className: string }
> = {
  offline: { label: 'متوقف (Offline)', className: 'border-slate-200 bg-slate-100 text-slate-700' },
  starting: { label: 'جارٍ التشغيل', className: 'border-sky-200 bg-sky-50 text-sky-800' },
  running: { label: 'نشط ويعمل', className: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
  idle: { label: 'جاهز (Idle)', className: 'border-blue-200 bg-blue-50 text-blue-800' },
  busy: { label: 'مشغول بمهمة', className: 'border-violet-200 bg-violet-50 text-violet-800' },
  waiting_approval: {
    label: 'بانتظار موافقة العميد',
    className: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  paused: { label: 'معلّق مؤقتاً', className: 'border-orange-200 bg-orange-50 text-orange-800' },
  stopping: { label: 'جارٍ الإيقاف', className: 'border-slate-300 bg-slate-100 text-slate-700' },
  error: { label: 'خطأ (Error)', className: 'border-rose-300 bg-rose-50 text-rose-800' },
};

const MODEL_SUGGESTIONS: Record<string, string[]> = {
  cloudflare_ai: ['@cf/meta/llama-3.1-8b-instruct', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/qwen/qwen2.5-coder-32b-instruct'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-4-hydrogen'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
  openclaw: ['openclaw-local-orchestrator', 'openclaw-linux-browser'],
  internal: ['madar-rule-engine-v2', '@cf/meta/llama-3.1-8b-instruct'],
};

const getAgentIcon = (codeName: string) => {
  const lower = codeName.toLowerCase();
  if (lower.includes('android')) return Smartphone;
  if (lower.includes('web')) return Code2;
  if (lower.includes('backend')) return Server;
  if (lower.includes('database')) return Database;
  if (lower.includes('browser')) return Globe;
  if (lower.includes('automation')) return Workflow;
  if (lower.includes('video')) return Film;
  if (lower.includes('research')) return Search;
  if (lower.includes('qa')) return FlaskConical;
  if (lower.includes('devops') || lower.includes('openclaw')) return Cpu;
  if (lower.includes('cloud')) return Cloud;
  return Bot;
};

function formatTimeArabic(ms: number | null): string {
  if (!ms) return '—';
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

export function AgentsView({
  agents,
  tasks,
  selectedAgent,
  activeRulesCount = 0,
  adminToken = null,
  onSelectAgent,
  onSaveAgent,
  onAddAgent,
  onOpenTaskWindow,
  onOpenRulesPage,
  onOpenNetworkPage,
  onOpenCloudInfra,
  onOpenKeyCenter,
}: AgentsViewProps) {
  const [viewMode, setViewMode] = useState<'cloud_center' | 'local_workspace'>('cloud_center');

  // --- Cloud / Unified Agents Center State ---
  const [cloudAgents, setCloudAgents] = useState<ManagedCloudAgentRecord[]>([]);
  const [recentRuns, setRecentRuns] = useState<AgentRunRecord[]>([]);
  const [selectedCloudAgentId, setSelectedCloudAgentId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<AgentConfigSnapshotRecord[]>([]);
  const [workforceSpecs, setWorkforceSpecs] = useState<Record<string, WorkforceRoleSpec>>({});
  const [loadingCloud, setLoadingCloud] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [runtimeFilter, setRuntimeFilter] = useState<AgentRuntimeKind | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<UnifiedAgentLifecycleStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Dispatch task state
  const [dispatchTitle, setDispatchTitle] = useState('');
  const [dispatchPrompt, setDispatchPrompt] = useState('');
  const [snapshotNote, setSnapshotNote] = useState('');

  // Create / Edit Unified Agent Form State
  const [cloudFormOpen, setCloudFormOpen] = useState(false);
  const [editingCloudAgentId, setEditingCloudAgentId] = useState<string | null>(null);
  const [fCodeName, setFCodeName] = useState('CUSTOM_CF_AGENT');
  const [fName, setFName] = useState('');
  const [fRuntimeKind, setFRuntimeKind] = useState<AgentRuntimeKind>('cloudflare_agent');
  const [fExecTarget, setFExecTarget] = useState<ManagedCloudAgentRecord['executionTarget']>('durable_object');
  const [fProvider, setFProvider] = useState<ManagedCloudAgentRecord['provider']>('cloudflare_ai');
  const [fModelName, setFModelName] = useState('@cf/meta/llama-3.1-8b-instruct');
  const [fSpecialty, setFSpecialty] = useState('');
  const [fTools, setFTools] = useState('kv_config, d1_query, vectorize_memory');
  const [fPermissions, setFPermissions] = useState('read_workspace, queue_jobs');
  const [fMaxDailyRuns, setFMaxDailyRuns] = useState(300);
  const [fMaxTokensPerRun, setFMaxTokensPerRun] = useState(8192);
  const [fTimeoutMs, setFTimeoutMs] = useState(30000);
  const [fMaxRetries, setFMaxRetries] = useState(2);
  const [fBackoffMs, setFBackoffMs] = useState(1500);
  const [fRetryOn, setFRetryOn] = useState('429, 5xx, timeout');
  const [fMemoryEnabled, setFMemoryEnabled] = useState(true);
  const [fMemoryNamespace, setFMemoryNamespace] = useState('proj:default:custom');
  const [fMemoryTopK, setFMemoryTopK] = useState(5);
  const [fCron, setFCron] = useState('');
  const [fCronEnabled, setFCronEnabled] = useState(false);
  const [fRequiresAndroidApproval, setFRequiresAndroidApproval] = useState(true);

  // --- Legacy Local Workspace Agents Modal/Form State ---
  const [editingAgent, setEditingAgent] = useState<SpecializedAgent | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [codeNameInput, setCodeNameInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [specialtyInput, setSpecialtyInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [statusInput, setStatusInput] = useState<AgentStatus>('available');
  const [capabilitiesInput, setCapabilitiesInput] = useState('');

  const loadCloudAgents = useCallback(async () => {
    setLoadingCloud(true);
    try {
      const [data, wfRes] = await Promise.all([
        infraControlClient.listAgents(),
        developerOsClient.listWorkforce().catch(() => null),
      ]);
      const nextAgents = Array.isArray(data?.agents) ? data.agents : [];
      const nextRuns = Array.isArray(data?.recentRuns) ? data.recentRuns : [];
      setCloudAgents(nextAgents);
      setRecentRuns(nextRuns);
      if (wfRes?.workforce15Specs) {
        const specMap: Record<string, WorkforceRoleSpec> = {};
        for (const s of wfRes.workforce15Specs) specMap[s.codeName] = s;
        setWorkforceSpecs(specMap);
      }
      setSelectedCloudAgentId((prev) => {
        if (prev && nextAgents.some((a) => a.id === prev)) return prev;
        return nextAgents[0]?.id ?? null;
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل قائمة الوكلاء الموحدة من الخادم.',
      });
    } finally {
      setLoadingCloud(false);
    }
  }, []);

  const loadSnapshotsFor = useCallback(async (agentId: string) => {
    try {
      const res = await infraControlClient.listSnapshots(agentId);
      setSnapshots(res.snapshots);
    } catch {
      setSnapshots([]);
    }
  }, []);

  useEffect(() => {
    void loadCloudAgents();
  }, [loadCloudAgents]);

  useEffect(() => {
    if (selectedCloudAgentId) {
      void loadSnapshotsFor(selectedCloudAgentId);
    }
  }, [selectedCloudAgentId, loadSnapshotsFor]);

  const selectedCloudAgent = useMemo(
    () => cloudAgents.find((a) => a.id === selectedCloudAgentId) ?? null,
    [cloudAgents, selectedCloudAgentId]
  );

  const filteredCloudAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cloudAgents.filter((a) => {
      if (runtimeFilter !== 'all' && a.runtimeKind !== runtimeFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.codeName.toLowerCase().includes(q) ||
        a.specialty.toLowerCase().includes(q) ||
        a.modelName.toLowerCase().includes(q)
      );
    });
  }, [cloudAgents, runtimeFilter, statusFilter, searchQuery]);

  const selectedAgentRuns = useMemo(
    () => (selectedCloudAgent ? recentRuns.filter((r) => r.agentId === selectedCloudAgent.id) : []),
    [recentRuns, selectedCloudAgent]
  );

  const cloudStats = useMemo(() => {
    const totalRuns = cloudAgents.reduce((acc, a) => acc + (Number(a.totalRuns) || 0), 0);
    const totalTokens = cloudAgents.reduce((acc, a) => acc + (Number(a.totalTokens) || 0), 0);
    const runningCount = cloudAgents.filter((a) => a.status === 'running' || a.status === 'busy').length;
    const errorCount = cloudAgents.filter((a) => a.status === 'error').length;
    return { totalRuns, totalTokens, runningCount, errorCount };
  }, [cloudAgents]);

  const openCloudCreate = () => {
    setEditingCloudAgentId(null);
    setFCodeName(`MADAR_AGENT_${Math.floor(100 + Math.random() * 899)}`);
    setFName('');
    setFRuntimeKind('cloudflare_agent');
    setFExecTarget('durable_object');
    setFProvider('cloudflare_ai');
    setFModelName('@cf/meta/llama-3.1-8b-instruct');
    setFSpecialty('');
    setFTools('kv_config, d1_query, vectorize_memory');
    setFPermissions('read_workspace, queue_jobs');
    setFMaxDailyRuns(300);
    setFMaxTokensPerRun(8192);
    setFTimeoutMs(30000);
    setFMaxRetries(2);
    setFBackoffMs(1500);
    setFRetryOn('429, 5xx, timeout');
    setFMemoryEnabled(true);
    setFMemoryNamespace('proj:default:custom');
    setFMemoryTopK(5);
    setFCron('');
    setFCronEnabled(false);
    setFRequiresAndroidApproval(true);
    setCloudFormOpen(true);
  };

  const openCloudEdit = (agent: ManagedCloudAgentRecord) => {
    setEditingCloudAgentId(agent.id);
    setFCodeName(agent.codeName);
    setFName(agent.name);
    setFRuntimeKind(agent.runtimeKind);
    setFExecTarget(agent.executionTarget);
    setFProvider(agent.provider);
    setFModelName(agent.modelName);
    setFSpecialty(agent.specialty);
    setFTools(agent.allowedTools.join(', '));
    setFPermissions(agent.permissions.join(', '));
    setFMaxDailyRuns(agent.usageLimits.maxDailyRuns);
    setFMaxTokensPerRun(agent.usageLimits.maxTokensPerRun);
    setFTimeoutMs(agent.timeoutMs);
    setFMaxRetries(agent.maxRetries);
    setFBackoffMs(agent.retryPolicy.backoffMs);
    setFRetryOn(agent.retryPolicy.retryOn.join(', '));
    setFMemoryEnabled(agent.memorySettings.enabled);
    setFMemoryNamespace(agent.memorySettings.namespace);
    setFMemoryTopK(agent.memorySettings.topK);
    setFCron(agent.scheduleCron || '');
    setFCronEnabled(agent.scheduleEnabled);
    setFRequiresAndroidApproval(agent.requiresAndroidApproval);
    setCloudFormOpen(true);
  };

  const handleCloudFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) return;
    setBusyAction('save_agent');
    setNotice(null);
    const payload: Partial<ManagedCloudAgentRecord> = {
      codeName: fCodeName.trim(),
      name: fName.trim(),
      runtimeKind: fRuntimeKind,
      executionTarget: fExecTarget,
      provider: fProvider,
      modelName: fModelName.trim(),
      specialty: fSpecialty.trim(),
      allowedTools: fTools
        .split(/[،,]/)
        .map((s) => s.trim())
        .filter(Boolean),
      permissions: fPermissions
        .split(/[،,]/)
        .map((s) => s.trim())
        .filter(Boolean),
      usageLimits: {
        maxDailyRuns: Math.max(1, Number(fMaxDailyRuns || 200)),
        maxTokensPerRun: Math.max(128, Number(fMaxTokensPerRun || 8192)),
      },
      timeoutMs: Math.max(2000, Number(fTimeoutMs || 30000)),
      maxRetries: Math.max(0, Number(fMaxRetries ?? 2)),
      retryPolicy: {
        backoffMs: Math.max(200, Number(fBackoffMs || 1500)),
        retryOn: fRetryOn
          .split(/[،,]/)
          .map((s) => s.trim())
          .filter(Boolean),
      },
      memorySettings: {
        enabled: fMemoryEnabled,
        namespace: fMemoryNamespace.trim() || 'proj:default:global',
        topK: Math.max(1, Math.min(20, Number(fMemoryTopK || 5))),
      },
      scheduleCron: fCron.trim() || null,
      scheduleEnabled: fCronEnabled,
      requiresAndroidApproval: fRequiresAndroidApproval,
    };

    try {
      const res = editingCloudAgentId
        ? await infraControlClient.updateAgent(editingCloudAgentId, payload, adminToken)
        : await infraControlClient.createAgent(payload, adminToken);
      setCloudFormOpen(false);
      setEditingCloudAgentId(null);
      setSelectedCloudAgentId(res.agent.id);
      setNotice({
        kind: 'success',
        text: editingCloudAgentId
          ? `تم تحديث إعدادات "${res.agent.name}" (الإصدار v${res.agent.configVersion}).`
          : `تم إنشاء الوكيل "${res.agent.name}" ومزامنته مع D1 و KV.`,
      });
      await loadCloudAgents();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات الوكيل.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLifecycle = async (
    agentId: string,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'resume'
  ) => {
    setBusyAction(`lc_${agentId}_${action}`);
    setNotice(null);
    try {
      const res = await infraControlClient.lifecycleAction(agentId, action, adminToken);
      setNotice({
        kind: 'info',
        text: `تم تنفيذ (${action}) للوكيل "${res.agent.name}" — الحالة الآن: ${LIFECYCLE_STATUS_META[res.agent.status]?.label ?? res.agent.status}.`,
      });
      await loadCloudAgents();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تنفيذ إجراء دورة الحياة.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteCloudAgent = async (agentId: string) => {
    setBusyAction(`del_${agentId}`);
    setNotice(null);
    try {
      await infraControlClient.deleteAgent(agentId, adminToken);
      setConfirmDeleteId(null);
      setNotice({ kind: 'info', text: 'تم حذف الوكيل نهائياً من قاعدة D1/SQLite.' });
      await loadCloudAgents();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حذف الوكيل.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDispatchTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCloudAgent || !dispatchPrompt.trim()) return;
    setBusyAction('dispatch');
    setNotice(null);
    try {
      const res = await infraControlClient.dispatchTask(
        selectedCloudAgent.id,
        dispatchTitle.trim() || dispatchPrompt.trim().slice(0, 60),
        dispatchPrompt.trim(),
        adminToken
      );
      setDispatchTitle('');
      setDispatchPrompt('');
      setNotice({
        kind: res.ok ? 'success' : 'error',
        text: res.ok
          ? `انتهى تنفيذ المهمة (${res.run.status}) عبر ${res.run.providerUsed} خلال ${res.run.durationMs}ms.`
          : res.run.errorMessage || 'تعذر إكمال تنفيذ المهمة.',
      });
      await loadCloudAgents();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إرسال المهمة للوكيل.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelRun = async (runId: string) => {
    setBusyAction(`cancel_run_${runId}`);
    try {
      await infraControlClient.cancelRun(runId, adminToken);
      setNotice({ kind: 'info', text: 'تم إيقاف وإلغاء التشغيل وتسجيل الحدث.' });
      await loadCloudAgents();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إلغاء التشغيل.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSnapshot = async () => {
    if (!selectedCloudAgent) return;
    setBusyAction('save_snap');
    try {
      const res = await infraControlClient.saveSnapshot(
        selectedCloudAgent.id,
        snapshotNote.trim() || `نسخة إعدادات v${selectedCloudAgent.configVersion}`,
        adminToken
      );
      setSnapshotNote('');
      setNotice({
        kind: 'success',
        text: `تم حفظ نسخة الإعدادات (${res.snapshot.id}) بنجاح.`,
      });
      await loadSnapshotsFor(selectedCloudAgent.id);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ نسخة الإعدادات.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreSnapshot = async (snapshotId: string) => {
    if (!selectedCloudAgent) return;
    setBusyAction(`restore_${snapshotId}`);
    try {
      const res = await infraControlClient.restoreSnapshot(selectedCloudAgent.id, snapshotId, adminToken);
      setNotice({
        kind: 'success',
        text: `تمت استعادة إعدادات "${res.agent.name}" (الإصدار الجديد v${res.agent.configVersion}).`,
      });
      await loadCloudAgents();
      await loadSnapshotsFor(selectedCloudAgent.id);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر استعادة النسخة.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const exportAgentsReport = (format: 'json' | 'csv') => {
    let blob: Blob;
    let filename: string;
    if (format === 'json') {
      blob = new Blob(
        [JSON.stringify({ exportedAt: new Date().toISOString(), agents: cloudAgents, recentRuns }, null, 2)],
        { type: 'application/json;charset=utf-8' }
      );
      filename = `madar-agents-report-${Date.now()}.json`;
    } else {
      const header = ['id', 'codeName', 'name', 'runtimeKind', 'provider', 'modelName', 'status', 'totalRuns', 'totalTokens'];
      const lines = [
        header.join(','),
        ...cloudAgents.map((a) =>
          [a.id, a.codeName, `"${a.name.replace(/"/g, '""')}"`, a.runtimeKind, a.provider, a.modelName, a.status, a.totalRuns, a.totalTokens].join(',')
        ),
      ];
      blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
      filename = `madar-agents-report-${Date.now()}.csv`;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // --- Legacy Local Agents Helpers ---
  const openEdit = (agent: SpecializedAgent) => {
    setEditingAgent(agent);
    setCreatingNew(false);
    setCodeNameInput(agent.codeName);
    setNameInput(agent.name);
    setSpecialtyInput(agent.specialty);
    setDescInput(agent.description);
    setStatusInput(agent.status);
    setCapabilitiesInput(agent.capabilities.join('، '));
  };

  const openCreate = () => {
    setEditingAgent(null);
    setCreatingNew(true);
    setCodeNameInput('Custom Agent');
    setNameInput('');
    setSpecialtyInput('');
    setDescInput('');
    setStatusInput('available');
    setCapabilitiesInput('تحليل المتطلبات، تعديل الأكواد');
  };

  const handleCloseForm = () => {
    setEditingAgent(null);
    setCreatingNew(false);
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim() || !specialtyInput.trim()) return;
    const capabilities = capabilitiesInput
      .split(/[،,]/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (editingAgent) {
      const updated: SpecializedAgent = {
        ...editingAgent,
        codeName: codeNameInput.trim() || editingAgent.codeName,
        name: nameInput.trim(),
        specialty: specialtyInput.trim(),
        description: descInput.trim(),
        status: statusInput,
        capabilities,
        lastUpdated: 'الآن',
      };
      onSaveAgent(updated);
      if (selectedAgent?.id === updated.id) onSelectAgent(updated);
    } else if (creatingNew) {
      onAddAgent({
        codeName: codeNameInput.trim() || 'Custom Agent',
        name: nameInput.trim(),
        specialty: specialtyInput.trim(),
        description: descInput.trim(),
        status: statusInput,
        currentTaskTitle: 'جاهز لاستلام المهام',
        assignedTaskIds: [],
        capabilities,
        operationLogs: [],
      });
    }
    handleCloseForm();
  };

  const activeDetails = selectedAgent
    ? agents.find((a) => a.id === selectedAgent.id) ?? selectedAgent
    : null;

  const AGENT_ACCENTS = [
    'bg-blue-50 text-blue-600 border-blue-200',
    'bg-emerald-50 text-emerald-600 border-emerald-200',
    'bg-amber-50 text-amber-600 border-amber-200',
    'bg-rose-50 text-rose-600 border-rose-200',
    'bg-sky-50 text-sky-600 border-sky-200',
    'bg-green-50 text-green-600 border-green-200',
  ];

  return (
    <div className="space-y-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <Bot className="h-5 w-5 text-blue-600 shrink-0" />
            <span>مركز إدارة الوكلاء الموحّد (Cloudflare + OpenClaw + Local)</span>
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            إدارة كاملة لـ 5 تصنيفات وكلاء و9 حالات تشغيل، مع إرسال المهام واللوجز والحفظ والاستعادة عبر D1/SQLite وDurable Objects.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setViewMode('cloud_center')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                viewMode === 'cloud_center'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              الوكلاء الموحدون ({cloudAgents.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('local_workspace')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                viewMode === 'local_workspace'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              وكلاء مساحة العمل ({agents.length})
            </button>
          </div>

          {onOpenCloudInfra && (
            <button
              type="button"
              onClick={onOpenCloudInfra}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-bold text-sky-800 hover:bg-sky-100 whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>لوحة Cloudflare و Linux</span>
            </button>
          )}
        </div>
      </div>

      {viewMode === 'cloud_center' ? (
        <div className="space-y-5">
          {/* Metrics Strip + Export + Create */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] text-slate-500">إجمالي الوكلاء</div>
              <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {cloudAgents.length}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="text-[11px] text-emerald-700">قيد التشغيل / مشغول</div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-900 tabular-nums">
                {cloudStats.runningCount}
              </div>
            </div>
            <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-3.5">
              <div className="text-[11px] text-blue-700">إجمالي التشغيلات</div>
              <div className="mt-1 font-mono text-xl font-bold text-blue-900 tabular-nums">
                {cloudStats.totalRuns}
              </div>
            </div>
            <div className="rounded-2xl border border-violet-200 bg-violet-50/70 p-3.5">
              <div className="text-[11px] text-violet-700">التوكنز المستهلكة</div>
              <div className="mt-1 font-mono text-xl font-bold text-violet-900 tabular-nums">
                {cloudStats.totalTokens}
              </div>
            </div>
            <div className="col-span-2 lg:col-span-1 rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5">
              <div className="text-[11px] text-rose-700">وكلاء بحاجة فحص (Error)</div>
              <div className="mt-1 font-mono text-xl font-bold text-rose-900 tabular-nums">
                {cloudStats.errorCount}
              </div>
            </div>
          </div>

          {/* Action Toolbar & Filters */}
          <div className="glass-panel rounded-2xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="h-4 w-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث بالاسم أو الكود أو الموديل..."
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white pr-9 pl-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <select
                aria-label="تصفية حسب التصنيف"
                value={runtimeFilter}
                onChange={(e) => setRuntimeFilter(e.target.value as AgentRuntimeKind | 'all')}
                className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="all">كل التصنيفات (5)</option>
                <option value="cloudflare_agent">Cloudflare Agent</option>
                <option value="openclaw_agent">OpenClaw Agent</option>
                <option value="gemini_agent">Gemini Agent</option>
                <option value="groq_agent">Groq Agent</option>
                <option value="internal_agent">Internal Agent</option>
              </select>

              <select
                aria-label="تصفية حسب الحالة"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as UnifiedAgentLifecycleStatus | 'all')}
                className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="all">كل الحالات (9)</option>
                {(Object.keys(LIFECYCLE_STATUS_META) as UnifiedAgentLifecycleStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {LIFECYCLE_STATUS_META[st].label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadCloudAgents()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingCloud ? 'animate-spin' : ''}`} />
                <span>تحديث</span>
              </button>

              <button
                type="button"
                onClick={() => exportAgentsReport('json')}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>تصدير JSON</span>
              </button>

              <button
                type="button"
                onClick={() => exportAgentsReport('csv')}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>تصدير CSV</span>
              </button>

              <button
                type="button"
                onClick={openCloudCreate}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>إنشاء وكيل جديد</span>
              </button>
            </div>
          </div>

          {/* Feedback Notice */}
          {notice && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs font-semibold ${
                notice.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : notice.kind === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {notice.kind === 'error' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                ) : (
                  <Activity className="h-4 w-4 shrink-0" />
                )}
                <span>{notice.text}</span>
                {notice.text.includes('خزنة الإدارة') && onOpenKeyCenter && (
                  <button
                    type="button"
                    onClick={onOpenKeyCenter}
                    className="inline-flex items-center gap-1 rounded-lg border border-current/25 bg-white px-2 py-0.5 text-[11px] font-bold"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>فتح الخزنة الآن</span>
                  </button>
                )}
              </div>
              <button type="button" onClick={() => setNotice(null)} aria-label="إغلاق التنبيه">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Create / Edit Unified Agent Form */}
          {cloudFormOpen && (
            <form onSubmit={(e) => void handleCloudFormSubmit(e)} className="glass-panel rounded-2xl p-5 space-y-4 border-blue-200">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {editingCloudAgentId ? `تعديل إعدادات الوكيل: ${fName}` : 'إنشاء وكيل ذكاء اصطناعي جديد'}
                </h2>
                <button
                  type="button"
                  onClick={() => setCloudFormOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">اسم الوكيل</label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder="مثال: وكيل متابعة العملاء"
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الكود البرمجي</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fCodeName}
                    onChange={(e) => setFCodeName(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">تصنيف الوكيل</label>
                  <select
                    value={fRuntimeKind}
                    onChange={(e) => {
                      const next = e.target.value as AgentRuntimeKind;
                      setFRuntimeKind(next);
                      if (next === 'openclaw_agent') {
                        setFExecTarget('linux_server');
                        setFProvider('openclaw');
                        setFModelName('openclaw-local-orchestrator');
                      } else if (next === 'gemini_agent') {
                        setFExecTarget('cloudflare_worker');
                        setFProvider('gemini');
                        setFModelName('gemini-2.5-flash');
                      } else if (next === 'groq_agent') {
                        setFExecTarget('cloudflare_worker');
                        setFProvider('groq');
                        setFModelName('llama-3.3-70b-versatile');
                      } else if (next === 'cloudflare_agent') {
                        setFExecTarget('durable_object');
                        setFProvider('cloudflare_ai');
                        setFModelName('@cf/meta/llama-3.1-8b-instruct');
                      } else {
                        setFExecTarget('hybrid');
                        setFProvider('internal');
                      }
                    }}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="cloudflare_agent">Cloudflare Agent</option>
                    <option value="openclaw_agent">OpenClaw Agent (Linux)</option>
                    <option value="gemini_agent">Gemini Agent</option>
                    <option value="groq_agent">Groq Agent</option>
                    <option value="internal_agent">Internal Agent</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">بيئة التنفيذ المستهدفة</label>
                  <select
                    value={fExecTarget}
                    onChange={(e) => setFExecTarget(e.target.value as ManagedCloudAgentRecord['executionTarget'])}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="durable_object">Durable Object + Worker</option>
                    <option value="cloudflare_worker">Cloudflare Worker Edge</option>
                    <option value="linux_server">Linux Server / OpenClaw</option>
                    <option value="hybrid">هجين (Cloudflare + Linux)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">مزوّد النموذج (Provider)</label>
                  <select
                    value={fProvider}
                    onChange={(e) => {
                      const pv = e.target.value as ManagedCloudAgentRecord['provider'];
                      setFProvider(pv);
                      setFModelName(MODEL_SUGGESTIONS[pv]?.[0] || fModelName);
                    }}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="cloudflare_ai">Cloudflare Workers AI</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="groq">Groq Fast Inference</option>
                    <option value="openclaw">OpenClaw Gateway (Linux)</option>
                    <option value="internal">Internal Engine</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">النموذج المستخدم (Model)</label>
                  <input
                    type="text"
                    dir="ltr"
                    list="madar-agent-models"
                    value={fModelName}
                    onChange={(e) => setFModelName(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900"
                  />
                  <datalist id="madar-agent-models">
                    {(MODEL_SUGGESTIONS[fProvider] ?? []).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">التخصص والدور</label>
                  <input
                    type="text"
                    value={fSpecialty}
                    onChange={(e) => setFSpecialty(e.target.value)}
                    placeholder="تلخيص الطلبات، فحص الروابط، تشغيل الأتمتة..."
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الأدوات المسموحة (Tools)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fTools}
                    onChange={(e) => setFTools(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الصلاحيات (Permissions)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fPermissions}
                    onChange={(e) => setFPermissions(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الحد اليومي للتشغيل</label>
                  <input
                    type="number"
                    min={1}
                    value={fMaxDailyRuns}
                    onChange={(e) => setFMaxDailyRuns(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">حد التوكنز/تشغيل</label>
                  <input
                    type="number"
                    min={128}
                    value={fMaxTokensPerRun}
                    onChange={(e) => setFMaxTokensPerRun(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Timeout (ms)</label>
                  <input
                    type="number"
                    min={2000}
                    max={300000}
                    value={fTimeoutMs}
                    onChange={(e) => setFTimeoutMs(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Max Retries</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={fMaxRetries}
                    onChange={(e) => setFMaxRetries(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Backoff (ms)</label>
                  <input
                    type="number"
                    min={200}
                    value={fBackoffMs}
                    onChange={(e) => setFBackoffMs(Number(e.target.value))}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">أكواد إعادة المحاولة</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fRetryOn}
                    onChange={(e) => setFRetryOn(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end rounded-xl border border-slate-200 bg-slate-50/75 p-3">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fMemoryEnabled}
                    onChange={(e) => setFMemoryEnabled(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>تفعيل الذاكرة الدلالية</span>
                </label>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">نطاق الذاكرة (Namespace)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fMemoryNamespace}
                    onChange={(e) => setFMemoryNamespace(e.target.value)}
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الجدولة (Cron)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={fCron}
                    onChange={(e) => setFCron(e.target.value)}
                    placeholder="*/15 * * * *"
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fCronEnabled}
                      onChange={(e) => setFCronEnabled(e.target.checked)}
                    />
                    <span>جدولة مفعّلة</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fRequiresAndroidApproval}
                      onChange={(e) => setFRequiresAndroidApproval(e.target.checked)}
                    />
                    <span>بوابة موافقة Android</span>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCloudFormOpen(false)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busyAction === 'save_agent'}
                  className="h-9 rounded-xl bg-blue-600 px-5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {busyAction === 'save_agent' ? 'جاري الحفظ...' : editingCloudAgentId ? 'حفظ التعديلات' : 'إنشاء الوكيل'}
                </button>
              </div>
            </form>
          )}

          {/* Split Layout: Agents List + Deep Operations Workbench */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left/Right Agents Grid */}
            <div className="xl:col-span-5 space-y-3">
              {filteredCloudAgents.length === 0 ? (
                <div key="empty-cloud-agents" className="glass-panel rounded-2xl p-6 text-center text-xs text-slate-500">
                  لا يوجد وكلاء مطابقون لمعايير التصفية الحالية.
                </div>
              ) : (
                filteredCloudAgents.map((agent) => {
                  const Icon = getAgentIcon(agent.codeName || '');
                  const rt = RUNTIME_LABELS[agent.runtimeKind] ?? RUNTIME_LABELS.internal_agent;
                  const st = LIFECYCLE_STATUS_META[agent.status] ?? LIFECYCLE_STATUS_META.idle;
                  const isSelected = selectedCloudAgentId === agent.id;
                  return (
                    <div
                      key={agent.id}
                      onClick={() => setSelectedCloudAgentId(agent.id)}
                      className={`glass-panel rounded-2xl p-4 space-y-3 cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-500 bg-white ring-2 ring-blue-500/15'
                          : 'hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 truncate">{agent.name}</h3>
                            <p className="text-[11px] text-slate-500 font-mono truncate" dir="ltr">
                              {agent.codeName} · v{agent.configVersion}
                            </p>
                          </div>
                        </div>
                        <span className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold shrink-0 ${st.className}`}>
                          {st.label}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600 line-clamp-2">{agent.specialty}</p>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-md border px-2 py-0.5 font-semibold ${rt.className}`}>
                            {rt.short}
                          </span>
                          {workforceSpecs[agent.codeName] && (
                            <span className="font-mono text-[10.5px] font-semibold text-slate-600">
                              RBAC: {workforceSpecs[agent.codeName].permissionTier}
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums">
                          {agent.provider} / {agent.totalRuns} تشغيل · {agent.totalTokens} توكن
                        </span>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleLifecycle(agent.id, 'start')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                        >
                          <Play className="h-3 w-3" />
                          <span>تشغيل</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleLifecycle(agent.id, 'pause')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-bold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                        >
                          <PauseCircle className="h-3 w-3" />
                          <span>تعليق</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleLifecycle(agent.id, 'restart')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 text-[11px] font-bold text-sky-800 hover:bg-sky-100 whitespace-nowrap"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>إعادة</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleLifecycle(agent.id, 'stop')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                        >
                          <Square className="h-3 w-3" />
                          <span>إيقاف</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCloudEdit(agent)}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-blue-50 whitespace-nowrap"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>تعديل</span>
                        </button>

                        {confirmDeleteId === agent.id ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-1.5 py-0.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteCloudAgent(agent.id)}
                              className="text-[10.5px] font-bold text-rose-700 hover:underline"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[10.5px] text-slate-600"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(agent.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Deep Inspection & Operations Workbench */}
            <div className="xl:col-span-7 space-y-4">
              {selectedCloudAgent ? (
                <div key={`detail-${selectedCloudAgent.id}`} className="glass-panel rounded-2xl p-5 space-y-5">
                  {/* Agent Detail Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold text-slate-900">{selectedCloudAgent.name}</h2>
                        <span
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                            (LIFECYCLE_STATUS_META[selectedCloudAgent.status] ?? LIFECYCLE_STATUS_META.idle).className
                          }`}
                        >
                          {(LIFECYCLE_STATUS_META[selectedCloudAgent.status] ?? LIFECYCLE_STATUS_META.idle).label}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {(RUNTIME_LABELS[selectedCloudAgent.runtimeKind] ?? RUNTIME_LABELS.internal_agent).label} · المزود:{' '}
                        <span className="font-mono">{selectedCloudAgent.provider}</span> · النموذج:{' '}
                        <span className="font-mono">{selectedCloudAgent.modelName}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openCloudEdit(selectedCloudAgent)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>تعديل الإعدادات الكاملة</span>
                    </button>
                  </div>

                  {/* Policy / Tools / Limits Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-3 space-y-1">
                      <div className="font-bold text-slate-800 flex items-center justify-between gap-1">
                        <span>الأدوات والصلاحيات (RBAC)</span>
                        <span className="text-[10px] font-semibold text-amber-800">
                          مقفلة ضد التعديل الذاتي
                        </span>
                      </div>
                      {workforceSpecs[selectedCloudAgent.codeName] && (
                        <div className="text-[11px] font-mono text-blue-700" dir="ltr">
                          Tier: {workforceSpecs[selectedCloudAgent.codeName].permissionTier}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-600 font-mono" dir="ltr">
                        Tools: {(selectedCloudAgent.allowedTools ?? []).join(', ') || 'none'}
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono" dir="ltr">
                        Perms: {(selectedCloudAgent.permissions ?? []).join(', ') || 'none'}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-3 space-y-1">
                      <div className="font-bold text-slate-800">الحدود وإعادة المحاولة</div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                        حد يومي: {selectedCloudAgent.usageLimits?.maxDailyRuns ?? 300} · توكنز: {selectedCloudAgent.usageLimits?.maxTokensPerRun ?? 8192}
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                        Timeout: {selectedCloudAgent.timeoutMs ?? 30000}ms · Retries: {selectedCloudAgent.maxRetries ?? 2} (backoff {selectedCloudAgent.retryPolicy?.backoffMs ?? 1500}ms)
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-3 space-y-1">
                      <div className="font-bold text-slate-800">الذاكرة والجدولة والأمان</div>
                      <div className="text-[11px] text-slate-600">
                        الذاكرة: {selectedCloudAgent.memorySettings?.enabled ? `مفعلة (topK=${selectedCloudAgent.memorySettings?.topK ?? 5})` : 'معطلة'}
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono">
                        Cron: {selectedCloudAgent.scheduleEnabled ? selectedCloudAgent.scheduleCron || 'active' : 'معطل'} · بوابة Android: {selectedCloudAgent.requiresAndroidApproval ? 'مفعلة' : 'اختيارية'}
                      </div>
                    </div>
                  </div>

                  {/* Last Error Inspector */}
                  {selectedCloudAgent.lastError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2">
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                      <div>
                        <strong>فاحص آخر خطأ مسجل:</strong> {selectedCloudAgent.lastError}
                      </div>
                    </div>
                  )}

                  {/* Dispatch Task Form */}
                  <form onSubmit={(e) => void handleDispatchTask(e)} className="rounded-2xl border border-blue-200 bg-blue-50/45 p-4 space-y-2.5">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Send className="h-3.5 w-3.5 text-blue-600" />
                      <span>إرسال مهمة تشغيلية مباشرة لهذا الوكيل</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={dispatchTitle}
                        onChange={(e) => setDispatchTitle(e.target.value)}
                        placeholder="عنوان مختصر للمهمة (اختياري)"
                        className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900"
                      />
                      <input
                        type="text"
                        required
                        value={dispatchPrompt}
                        onChange={(e) => setDispatchPrompt(e.target.value)}
                        placeholder="اكتب المهمة أو الطلب المراد تنفيذه الآن..."
                        className="sm:col-span-2 h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={busyAction === 'dispatch'}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{busyAction === 'dispatch' ? 'جارٍ التنفيذ...' : 'تشغيل المهمة الآن'}</span>
                      </button>
                    </div>
                  </form>

                  {/* Live Runs & Stage Logs + Cancel */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-900">
                        المهام الجارية وسجل التشغيل المرحلي ({selectedAgentRuns.length})
                      </h3>
                      <span className="text-[11px] text-slate-500 font-mono">
                        آخر نبضة: {formatTimeArabic(selectedCloudAgent.lastHeartbeatMs)}
                      </span>
                    </div>

                    {selectedAgentRuns.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                        لم يتم تشغيل مهام عبر هذا الوكيل بعد. أرسل أول مهمة من الأعلى.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                        {selectedAgentRuns.slice(0, 10).map((run) => (
                          <div key={run.id} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 truncate">{run.taskTitle}</span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono text-[10.5px] text-slate-500 tabular-nums">
                                  {run.durationMs}ms · {run.tokensUsed} tokens
                                </span>
                                <span
                                  className={`rounded-md border px-2 py-0.5 text-[10.5px] font-bold ${
                                    run.status === 'completed'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : run.status === 'failed'
                                        ? 'border-rose-200 bg-rose-50 text-rose-800'
                                        : run.status === 'cancelled'
                                          ? 'border-slate-200 bg-slate-100 text-slate-700'
                                          : 'border-amber-200 bg-amber-50 text-amber-900'
                                  }`}
                                >
                                  {run.status}
                                </span>
                                {(run.status === 'running' || run.status === 'waiting_approval') && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCancelRun(run.id)}
                                    className="inline-flex h-6 items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 text-[10.5px] font-bold text-rose-700"
                                  >
                                    <StopCircle className="h-3 w-3" />
                                    <span>إلغاء</span>
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-slate-700 leading-relaxed">{run.outputSummary}</p>
                            {run.stageLogs.length > 0 && (
                              <div className="rounded-lg bg-slate-50 p-2 space-y-1 font-mono text-[10.5px] text-slate-600">
                                {run.stageLogs.map((lg, idx) => (
                                  <div key={idx}>
                                    [{new Date(lg.atMs).toLocaleTimeString('en-GB')}] {lg.level.toUpperCase()}: {lg.message}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Configuration Snapshots Save & Restore */}
                  <div className="border-t border-slate-200 pt-4 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <History className="h-4 w-4 text-violet-600" />
                        <span>حفظ واستعادة نسخ الإعدادات (Snapshots)</span>
                      </h3>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={snapshotNote}
                          onChange={(e) => setSnapshotNote(e.target.value)}
                          placeholder="ملاحظة للنسخة (اختياري)"
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyAction === 'save_snap'}
                          onClick={() => void handleSaveSnapshot()}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-violet-600 px-3 text-xs font-bold text-white hover:bg-violet-700 whitespace-nowrap"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>حفظ نسخة</span>
                        </button>
                      </div>
                    </div>

                    {snapshots.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {snapshots.slice(0, 4).map((snap) => (
                          <div
                            key={snap.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-slate-800 truncate">{snap.note}</div>
                              <div className="text-[10.5px] text-slate-500 font-mono">
                                v{snap.version} · {formatTimeArabic(snap.createdAtMs)}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleRestoreSnapshot(snap.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-violet-200 bg-white px-2.5 text-[11px] font-bold text-violet-700 hover:bg-violet-50 shrink-0"
                            >
                              <Clock className="h-3 w-3" />
                              <span>استعادة</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div key="empty-cloud-agent-detail" className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-500">
                  اختر وكيلاً من القائمة لعرض تفاصيله، تشغيل المهام، مراجعة اللوجز، وحفظ النسخ.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Legacy Local Workspace Specialized Agents View (100% Preserved) */
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">لوحة الوكلاء المتخصصين في غرفة التحكم</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                اضغط على أي وكيل لفتح مساحة تفاصيله والمهام المسندة وسجل عملياته.
              </p>
            </div>

            <button
              type="button"
              onClick={openCreate}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-95 self-start sm:self-auto whitespace-nowrap shadow-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>إضافة وكيل محلي</span>
            </button>
          </div>

          {(creatingNew || editingAgent) && (
            <form onSubmit={handleSubmitForm} className="glass-panel rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {editingAgent ? `تعديل بيانات: ${editingAgent.codeName}` : 'إضافة وكيل جديد'}
                </h2>
                <button
                  type="button"
                  onClick={handleCloseForm}
                  aria-label="إغلاق"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">المعرّف الإنجليزي</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={codeNameInput}
                    onChange={(e) => setCodeNameInput(e.target.value)}
                    placeholder="Security Agent"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none text-left"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">اسم الوكيل</label>
                  <input
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="مثال: وكيل الأمان والمراجعة"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التخصص</label>
                  <input
                    type="text"
                    required
                    value={specialtyInput}
                    onChange={(e) => setSpecialtyInput(e.target.value)}
                    placeholder="مثال: تدقيق الصلاحيات"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الحالة</label>
                  <select
                    value={statusInput}
                    onChange={(e) => setStatusInput(e.target.value as AgentStatus)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="available">متاح</option>
                    <option value="working">يعمل</option>
                    <option value="waiting">ينتظر</option>
                    <option value="completed">مكتمل</option>
                    <option value="failed">فشل</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">وصف الدور</label>
                  <input
                    type="text"
                    value={descInput}
                    onChange={(e) => setDescInput(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">المهارات (مفصولة بفاصلة)</label>
                  <input
                    type="text"
                    value={capabilitiesInput}
                    onChange={(e) => setCapabilitiesInput(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleCloseForm}
                  className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  حفظ
                </button>
              </div>
            </form>
          )}

          {/* Local Agent Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {agents.map((agent, idx) => {
              const Icon = getAgentIcon(agent.codeName);
              const isSelected = activeDetails?.id === agent.id;
              const accentClass = AGENT_ACCENTS[idx % AGENT_ACCENTS.length];
              return (
                <article
                  key={agent.id}
                  onClick={() => onSelectAgent(agent)}
                  className={`glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-all hover:border-blue-300 hover:-translate-y-0.5 ${
                    isSelected ? 'border-blue-400 bg-blue-50/40 ring-2 ring-blue-500/20' : ''
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${accentClass}`}>
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="text-sm font-bold text-slate-900 truncate text-right">{agent.name}</h2>
                          <p dir="ltr" className="text-[11px] text-slate-500 truncate text-right">{agent.codeName}</p>
                        </div>
                      </div>
                      <AgentStatusLabel status={agent.status} />
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{agent.description}</p>

                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/90 px-3 py-2 text-xs">
                      <span className="block text-[10px] font-medium text-slate-500">المهمة الحالية</span>
                      <span className="mt-0.5 block font-medium text-slate-800 truncate">{agent.currentTaskTitle}</span>
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-between border-t border-slate-200/80 pt-3 text-xs text-slate-500"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="font-mono tabular-nums" dir="ltr">
                      {agent.lastUpdated}
                    </span>

                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`حالة ${agent.codeName}`}
                        value={agent.status}
                        onChange={(e) => onSaveAgent({ ...agent, status: e.target.value as AgentStatus })}
                        className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="available">متاح</option>
                        <option value="working">يعمل</option>
                        <option value="waiting">ينتظر</option>
                        <option value="completed">مكتمل</option>
                        <option value="failed">فشل</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => openEdit(agent)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Pencil className="h-3 w-3" />
                        <span>تعديل</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Quick-Access Panel for Rules & Defensive Network Security */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-red-200/70 bg-gradient-to-l from-red-50/50 via-white to-emerald-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            قواعد الوكيل المرجعية وأمان الشبكة
          </h2>
          <p className="text-xs text-slate-600">
            تحكم في القواعد الصارمة التي لا يتخطاها أي وكيل (مثل منع الاشتراكات المدفوعة)، أو افحص جودة الاتصال وحماية الهاتف.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenRulesPage}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-l from-red-500 via-rose-500 to-amber-500 px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-sm hover:opacity-95 whitespace-nowrap"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>قواعد الوكيل المرجعية ({activeRulesCount})</span>
          </button>

          <button
            type="button"
            onClick={onOpenNetworkPage}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs sm:text-sm font-bold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
          >
            <Wifi className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>فحص الشبكة والأمان</span>
          </button>
        </div>
      </section>

      {/* Selected Local Agent Detail Workspace Modal */}
      {activeDetails && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => onSelectAgent(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-panel-elevated w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 pb-safe space-y-5"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-3">
                  <h2 dir="ltr" className="text-lg font-bold text-slate-900">
                    {activeDetails.codeName}
                  </h2>
                  <AgentStatusLabel status={activeDetails.status} />
                </div>
                <p className="text-sm text-slate-600">
                  {activeDetails.name} · {activeDetails.specialty}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onSelectAgent(null)}
                aria-label="إغلاق تفاصيل الوكيل"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-slate-700 leading-relaxed">{activeDetails.description}</p>

            <div className="text-xs text-slate-600">
              <span className="font-bold text-slate-900">القدرات: </span>
              <span>{activeDetails.capabilities.join(' · ')}</span>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800">المهام المرتبطة بهذا الوكيل</h3>
              {tasks.filter((t) => activeDetails.assignedTaskIds.includes(t.id) || t.agentId === activeDetails.id)
                .length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد مهام نشطة مسندة حالياً.</p>
              ) : (
                <div className="space-y-2">
                  {tasks
                    .filter((t) => activeDetails.assignedTaskIds.includes(t.id) || t.agentId === activeDetails.id)
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onSelectAgent(null);
                          onOpenTaskWindow(t.id);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-900 hover:bg-blue-50 hover:border-blue-200 text-right"
                      >
                        <span className="truncate font-medium">{t.title}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-600 shrink-0">
                          <span>فتح في غرفة التحكم</span>
                          <ArrowUpLeft className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800">سجل عمليات الوكيل</h3>
              {activeDetails.operationLogs.length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد عمليات مسجلة بعد.</p>
              ) : (
                <ul className="space-y-2">
                  {activeDetails.operationLogs.map((log) => (
                    <li
                      key={log.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-xs"
                    >
                      <span
                        className={
                          log.status === 'error'
                            ? 'text-red-700 font-medium'
                            : log.status === 'running'
                              ? 'text-emerald-700 font-medium'
                              : 'text-slate-700'
                        }
                      >
                        {log.message}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">{log.timestamp}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
