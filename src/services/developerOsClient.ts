import { resolveApiUrl } from './apiBaseUrl';

export type DevTaskStatus =
  | 'CREATED'
  | 'QUEUED'
  | 'RUNNING'
  | 'WAITING_APPROVAL'
  | 'PAUSED'
  | 'RETRYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type DevProjectKind =
  | 'web_app'
  | 'admin_dashboard'
  | 'inventory_system'
  | 'accounting_system'
  | 'erp_lite'
  | 'api_backend'
  | 'database_service'
  | 'cli_tool'
  | 'android_app'
  | 'ai_app'
  | 'custom';

export type DevProjectStatus = 'active' | 'in_progress' | 'ready' | 'closed' | 'archived';

export type KnowledgeCategory =
  | 'tech_preference'
  | 'coding_standard'
  | 'approved_stack'
  | 'architecture_decision'
  | 'project_overview'
  | 'resolved_bug'
  | 'conversation_summary'
  | 'test_result'
  | 'system_doc'
  | 'saved_command'
  | 'automation_procedure'
  | 'lesson_learned'
  | 'security_note'
  | 'reference';

export interface DevProjectRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: DevProjectKind;
  rootPath: string;
  repositoryUrl: string;
  gitBranch: string;
  language: string;
  techStack: string[];
  status: DevProjectStatus;
  progressPercent: number;
  version: string;
  openBugs: Array<{
    id: string;
    title: string;
    severity: string;
    status: 'open' | 'resolved';
    createdAtMs: number;
  }>;
  testCommand: string;
  lastTestResult: {
    ok?: boolean;
    verified?: boolean;
    exitCode?: number | null;
    stdout?: string;
    stderr?: string;
    durationMs?: number;
    commandLine?: string;
  } | null;
  isActiveWorkspace: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DevFileTreeNode {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  sizeBytes?: number;
  children?: DevFileTreeNode[];
}

export interface DevFileSnapshotRecord {
  id: string;
  projectId: string;
  filePath: string;
  versionNum: number;
  changeType: 'added' | 'modified' | 'deleted';
  diffSummary: string;
  additions: number;
  deletions: number;
  diffLines: Array<{ lineNumber: number; type: 'add' | 'remove' | 'context'; content: string }>;
  authorAgent: string;
  createdAtMs: number;
}

export interface DevTaskSubStep {
  stepId: string;
  title: string;
  idempotencyKey: string;
  toolName: string;
  status: string;
  attempts: number;
  outputSummary: string;
  errorMessage: string | null;
}

export interface DevTaskRecord {
  id: string;
  title: string;
  description: string;
  projectId: string | null;
  assignedAgentId: string;
  assignedAgentCode: string;
  requiredTools: string[];
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: DevTaskStatus;
  subSteps: DevTaskSubStep[];
  outputs: Array<{ stepId?: string; summary?: string; atMs?: number }>;
  errors: string[];
  attempts: number;
  maxAttempts: number;
  failureReason: string | null;
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected';
  logs: Array<{ atMs: number; level: string; message: string }>;
  createdAtMs: number;
  startedAtMs: number | null;
  updatedAtMs: number;
}

export interface DevAutomationStep {
  id: string;
  title: string;
  actionType: string;
  agentCode: string;
  mode: 'sequential' | 'parallel' | 'conditional';
  condition: 'always' | 'on_prev_success' | 'on_prev_failure';
  sensitiveAction: boolean;
  detail?: string;
}

export interface DevAutomationRecord {
  id: string;
  name: string;
  description: string;
  projectId: string | null;
  triggerType: 'manual' | 'scheduled' | 'event';
  triggerConfig: Record<string, unknown>;
  steps: DevAutomationStep[];
  retryPolicy: { maxRetries: number; backoffMs: number };
  enabled: boolean;
  status: 'active' | 'paused' | 'cancelled';
  executionTarget: string;
  caveats: {
    hostUptimeDependent?: boolean;
    executionTarget?: string;
    connectivityNote?: string;
    costNote?: string;
  };
  lastRunAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DevAutomationRunRecord {
  id: string;
  automationId: string;
  status: string;
  triggerSource: string;
  stepResults: Array<{
    stepId: string;
    title: string;
    status: string;
    detail?: string;
    exitCode?: number | null;
  }>;
  waitingStepId: string | null;
  errorMessage: string | null;
  startedAtMs: number;
  finishedAtMs: number | null;
}

export interface DevKnowledgeItemRecord {
  id: string;
  projectId: string | null;
  sharedScope: 'project_only' | 'shared_opted_in';
  category: KnowledgeCategory;
  title: string;
  content: string;
  source: string;
  tags: string[];
  trustLevel: 'reference_only';
  injectionWarnings: string[];
  createdAtMs: number;
  updatedAtMs: number;
  relevanceScore?: number;
}

export interface WorkforceRoleSpec {
  id: string;
  codeName: string;
  name: string;
  specialty: string;
  permissionTier: 'read_only' | 'standard_dev' | 'orchestrator' | 'privileged_ops';
  allowedTools: string[];
  permissions: string[];
  provider: string;
  modelName: string;
  executionTarget: string;
  requiresApprovalFor: string[];
}

export interface DevOsOverviewResponse {
  ok: boolean;
  ownerIdentity: {
    name: string;
    englishName: string;
    mode: string;
    publicSignupDisabled: boolean;
    adminAuthConfigured: boolean;
  };
  summary: {
    projectsCount: number;
    activeProject: DevProjectRecord | null;
    tasksCount: number;
    runningOrQueuedTasks: number;
    waitingApprovalTasks: number;
    automationsCount: number;
    activeAutomationsCount: number;
    knowledgeCount: number;
    workforceAgentsCount: number;
  };
  protectedRules: Array<{
    id: string;
    title: string;
    ruleText: string;
    immutableByAgents: boolean;
  }>;
  projects: DevProjectRecord[];
  tasks: DevTaskRecord[];
  automations: DevAutomationRecord[];
  workforceAgents: any[];
  hostCaveats: {
    localSchedulerActive: boolean;
    hostPlatform: string;
    uptimeDependentNote: string;
  };
}

function makeHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), init);
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string; code?: string };
  if (!res.ok) {
    throw Object.assign(new Error(data.error || `خطأ من الخادم (HTTP ${res.status})`), {
      status: res.status,
      code: data.code,
      payload: data,
    });
  }
  return data;
}

export const developerOsClient = {
  getOverview: () => requestJson<DevOsOverviewResponse>('/api/dev-os/overview'),

  killAll: (token?: string | null) =>
    requestJson<{ ok: boolean; message: string; summary: Record<string, number> }>(
      '/api/dev-os/security/kill-all',
      { method: 'POST', headers: makeHeaders(token) }
    ),

  dispatchCentralIntelligence: (
    prompt: string,
    projectId?: string | null,
    token?: string | null
  ) =>
    requestJson<{
      ok: boolean;
      intent: string;
      selectedAgents: string[];
      project: DevProjectRecord | null;
      task: DevTaskRecord;
      contextUsed?: Array<{ id: string; title: string; trustLevel: string; source: string }>;
      verificationReceipt: Record<string, unknown>;
      reportArabic: string;
    }>('/api/dev-os/intelligence/dispatch', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ prompt, projectId: projectId || undefined }),
    }),

  createFactoryProject: (
    input: {
      name: string;
      description?: string;
      kind: DevProjectKind;
      language?: string;
      techStack?: string[];
      runVerificationTests?: boolean;
    },
    token?: string | null
  ) =>
    requestJson<{
      ok: boolean;
      project: DevProjectRecord;
      fileTree: DevFileTreeNode[];
      stages: Array<{ stage: number; title: string; status: string; detail: string }>;
      testVerification: { ok: boolean; exitCode: number | null; stdout: string; stderr: string };
      initialTask: DevTaskRecord;
      knowledge: DevKnowledgeItemRecord;
    }>('/api/dev-os/factory/create', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  listProjects: (status = 'all') =>
    requestJson<{ ok: boolean; projects: DevProjectRecord[] }>(
      `/api/dev-os/projects?status=${encodeURIComponent(status)}`
    ),

  getProjectDetail: (projectId: string) =>
    requestJson<{
      ok: boolean;
      project: DevProjectRecord;
      fileTree: DevFileTreeNode[];
      snapshots: DevFileSnapshotRecord[];
      packageInfo: {
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
        scripts: Record<string, string>;
      };
      tasks: DevTaskRecord[];
      knowledge: DevKnowledgeItemRecord[];
    }>(`/api/dev-os/projects/${encodeURIComponent(projectId)}`),

  updateProject: (projectId: string, patch: Partial<DevProjectRecord>, token?: string | null) =>
    requestJson<{ ok: boolean; project: DevProjectRecord }>(
      `/api/dev-os/projects/${encodeURIComponent(projectId)}`,
      {
        method: 'PATCH',
        headers: makeHeaders(token),
        body: JSON.stringify(patch),
      }
    ),

  projectLifecycle: (
    projectId: string,
    action: 'open' | 'archive' | 'close' | 'restore' | 'complete',
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; project: DevProjectRecord }>(
      `/api/dev-os/projects/${encodeURIComponent(projectId)}/lifecycle`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ action }),
      }
    ),

  readProjectFile: (projectId: string, filePath: string) =>
    requestJson<{ ok: boolean; path: string; content: string; trustNote: string }>(
      `/api/dev-os/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(filePath)}`
    ),

  writeProjectFile: (
    projectId: string,
    filePath: string,
    content: string,
    summary?: string,
    token?: string | null
  ) =>
    requestJson<{
      ok: boolean;
      path: string;
      snapshot: DevFileSnapshotRecord;
      fileTree: DevFileTreeNode[];
    }>(`/api/dev-os/projects/${encodeURIComponent(projectId)}/file`, {
      method: 'PUT',
      headers: makeHeaders(token),
      body: JSON.stringify({ path: filePath, content, summary }),
    }),

  rollbackSnapshot: (projectId: string, snapshotId: string, token?: string | null) =>
    requestJson<{
      ok: boolean;
      restoredPath: string;
      restoredContent: string;
      snapshot: DevFileSnapshotRecord;
    }>(`/api/dev-os/projects/${encodeURIComponent(projectId)}/rollback`, {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ snapshotId }),
    }),

  runProjectCommand: (projectId: string, command: string, token?: string | null) =>
    requestJson<{
      ok: boolean;
      verified: boolean;
      exitCode: number | null;
      stdout: string;
      stderr: string;
      durationMs: number;
      commandLine: string;
      error?: string;
    }>(`/api/dev-os/projects/${encodeURIComponent(projectId)}/command`, {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ command }),
    }),

  runProjectGit: (projectId: string, action: 'status' | 'log' | 'init', token?: string | null) =>
    requestJson<{
      ok: boolean;
      stdout?: string;
      stderr?: string;
      message?: string;
    }>(`/api/dev-os/projects/${encodeURIComponent(projectId)}/git`, {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ action }),
    }),

  listTasks: (projectId?: string) =>
    requestJson<{ ok: boolean; tasks: DevTaskRecord[] }>(
      `/api/dev-os/tasks${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`
    ),

  createTask: (
    input: {
      title: string;
      description?: string;
      projectId?: string | null;
      assignedAgentCode?: string;
      priority?: 'low' | 'medium' | 'high' | 'critical';
      requiresApproval?: boolean;
      subSteps?: Array<{ stepId: string; title: string; idempotencyKey: string; toolName?: string }>;
    },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; task: DevTaskRecord }>('/api/dev-os/tasks', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  transitionTask: (
    taskId: string,
    action: 'run' | 'resume' | 'retry' | 'pause' | 'cancel' | 'approve' | 'reject' | 'request_approval',
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; task: DevTaskRecord; executedSteps?: string[]; skippedSteps?: string[] }>(
      `/api/dev-os/tasks/${encodeURIComponent(taskId)}/transition`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ action }),
      }
    ),

  listWorkforce: () =>
    requestJson<{
      ok: boolean;
      totalCount: number;
      workforce15Specs: WorkforceRoleSpec[];
      agents: any[];
    }>('/api/dev-os/workforce'),

  listAutomations: () =>
    requestJson<{ ok: boolean; automations: DevAutomationRecord[]; runs: DevAutomationRunRecord[] }>(
      '/api/dev-os/automations'
    ),

  previewAutomationFromPrompt: (prompt: string) =>
    requestJson<{ ok: boolean; preview: any }>('/api/dev-os/automations/preview-from-prompt', {
      method: 'POST',
      headers: makeHeaders(),
      body: JSON.stringify({ prompt }),
    }),

  createAutomation: (input: Partial<DevAutomationRecord>, token?: string | null) =>
    requestJson<{ ok: boolean; automation: DevAutomationRecord }>('/api/dev-os/automations', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  automationAction: (
    automationId: string,
    action: 'run_now' | 'pause' | 'resume' | 'activate' | 'cancel',
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; automation?: DevAutomationRecord; run?: DevAutomationRunRecord }>(
      `/api/dev-os/automations/${encodeURIComponent(automationId)}/action`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ action }),
      }
    ),

  approveAutomationRun: (runId: string, approve: boolean, token?: string | null) =>
    requestJson<{ ok: boolean; status: string }>(
      `/api/dev-os/automations/runs/${encodeURIComponent(runId)}/approve`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ approve }),
      }
    ),

  listKnowledge: (params: { q?: string; projectId?: string | null; includeShared?: boolean; category?: string }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.projectId) sp.set('projectId', params.projectId);
    if (params.includeShared === false) sp.set('includeShared', 'false');
    if (params.category && params.category !== 'all') sp.set('category', params.category);
    return requestJson<{ ok: boolean; trustPolicy: string; items: DevKnowledgeItemRecord[] }>(
      `/api/dev-os/knowledge?${sp.toString()}`
    );
  },

  addKnowledge: (
    input: {
      projectId?: string | null;
      sharedScope?: 'project_only' | 'shared_opted_in';
      category: KnowledgeCategory;
      title: string;
      content: string;
      source?: string;
      tags?: string[];
    },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; item: DevKnowledgeItemRecord }>('/api/dev-os/knowledge', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  deleteKnowledge: (itemId: string, token?: string | null) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/dev-os/knowledge/${encodeURIComponent(itemId)}`,
      { method: 'DELETE', headers: makeHeaders(token) }
    ),
};
