import { resolveApiUrl } from './apiBaseUrl';

export type GitHubAuthMethod = 'oauth' | 'pat' | 'github_app';
export type GitHubAuthStatus = 'connected' | 'expired' | 'needs_reauth' | 'revoked' | 'disabled';
export type GitHubAccountStatus = 'active' | 'disabled' | 'disconnected';
export type OpenClawRuntimeStatus = 'stopped' | 'starting' | 'running' | 'degraded' | 'disconnected' | 'error';
export type OpenClawTaskStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'WAITING_APPROVAL'
  | 'DEFERRED_RESOURCES'
  | 'DEFERRED_RATE_LIMIT'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';
export type OpenClawPermissionLevel = 'read_only' | 'branch_dev' | 'standard_dev' | 'privileged_approval';

export interface GitHubAccountPermissions {
  scopes: string[];
  canReadRepos: boolean;
  canWriteBranches: boolean;
  canDispatchOpenClaw: boolean;
  canMerge: boolean;
  canDeploy: boolean;
}

export interface GitHubAccountRecord {
  id: string;
  githubAccountId: string;
  username: string;
  displayName: string;
  description: string;
  category: string;
  accountType: string;
  authMethod: GitHubAuthMethod;
  authStatus: GitHubAuthStatus;
  accountStatus: GitHubAccountStatus;
  ownerConsentConfirmed: boolean;
  tokenMaskedHint: string;
  tokenExpiresAtMs: number | null;
  permissions: GitHubAccountPermissions;
  repositoriesCount: number;
  assignedProjects: Array<{
    projectId: string;
    repoFullName: string;
    branch: string;
    runtimeId: string | null;
  }>;
  assignedRuntimes: Array<{
    id: string;
    name: string;
    providerId: string;
    runtimeStatus: OpenClawRuntimeStatus;
  }>;
  usageInfo: {
    rateLimitLimit: number;
    rateLimitRemaining: number;
    rateLimitResetMs: number | null;
    codespacesMinutesUsed: number;
    storageMb: number;
    capturedAtMs: number;
  } | null;
  lastConnectionMs: number | null;
  lastHealthCheckMs: number | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface GitHubRepositoryRecord {
  id: string;
  accountId: string;
  repoId: string;
  fullName: string;
  ownerLogin: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  permissions: Record<string, boolean>;
  language: string;
  htmlUrl: string;
  syncedAtMs: number;
}

export interface OpenClawProviderRecord {
  id: string;
  name: string;
  adapterKind: string;
  supportsFullLinux: boolean;
  supportsLongPolling247: boolean;
  isEphemeral: boolean;
  capabilities: string[];
  caveatNote: string;
  enabled: boolean;
}

export interface OpenClawInstanceRecord {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  isEphemeral: boolean;
  supportsFullLinux: boolean;
  githubAccountId: string | null;
  allowedRepos: string[];
  projectId: string | null;
  branch: string;
  runtimeStatus: OpenClawRuntimeStatus;
  openclawVersion: string;
  memoryNamespace: string;
  config: Record<string, unknown>;
  capabilities: string[];
  resourceLimits: { maxConcurrentTasks: number; maxMemoryMb: number };
  resourceUsage: { cpuPercent: number; memoryMb: number; activeTasks: number };
  activeProcessAttached: boolean;
  ephemeralWarning: string;
  lastHealthCheckMs: number | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface OpenClawTaskRecord {
  id: string;
  idempotencyKey: string;
  title: string;
  taskType: string;
  accountId: string;
  projectId: string | null;
  repoFullName: string;
  branch: string;
  runtimeId: string | null;
  assignedAgentCode: string;
  permissionLevel: OpenClawPermissionLevel;
  status: OpenClawTaskStatus;
  priority: 'low' | 'medium' | 'high' | 'critical';
  attempts: number;
  maxAttempts: number;
  requiresApproval: boolean;
  approvalReason: string | null;
  routingReason: string;
  resultSummary: string;
  errorMessage: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AccountAuditLogRecord {
  id: string;
  actorRole: string;
  actorLabel: string;
  action: string;
  accountId: string | null;
  runtimeId: string | null;
  resourceType: string;
  resourceId: string;
  outcome: string;
  detail: string;
  createdAtMs: number;
}

export interface RuntimeLogRecord {
  id: string;
  runtimeId: string;
  taskId: string | null;
  level: string;
  message: string;
  createdAtMs: number;
}

export interface GitHubOpenClawOverviewResponse {
  ok: boolean;
  summary: {
    totalAccounts: number;
    connectedAccounts: number;
    needsReauthAccounts: number;
    totalRepositories: number;
    assignedProjectsCount: number;
    totalInstances: number;
    runningInstances: number;
    stoppedInstances: number;
    runningTasks: number;
    waitingApprovalTasks: number;
    failedTasks: number;
    recentConnectionErrors: Array<{ accountId: string; username: string; error: string }>;
  };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  accounts: GitHubAccountRecord[];
  allAccountsMini: Array<{
    id: string;
    username: string;
    displayName: string;
    authStatus: GitHubAuthStatus;
    accountStatus: GitHubAccountStatus;
  }>;
  providers: OpenClawProviderRecord[];
  instances: OpenClawInstanceRecord[];
  tasks: OpenClawTaskRecord[];
  repositories: GitHubRepositoryRecord[];
  assignments: Array<{
    id: string;
    projectId: string;
    accountId: string;
    repoFullName: string;
    branch: string;
    runtimeId: string | null;
    updatedAtMs: number;
  }>;
  auditLogs: AccountAuditLogRecord[];
  recentLogs: RuntimeLogRecord[];
  oauthConfigured: boolean;
}

async function apiRequest<T>(
  path: string,
  options: RequestInit & { adminToken?: string | null } = {}
): Promise<T> {
  const { adminToken, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (rest.body && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (adminToken) {
    reqHeaders.set('Authorization', `Bearer ${adminToken}`);
  }
  const resp = await fetch(resolveApiUrl(path), {
    ...rest,
    headers: reqHeaders,
  });
  const payload = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok || payload?.ok === false) {
    const err = new Error(payload?.error || `HTTP ${resp.status}`) as Error & {
      status?: number;
      code?: string;
      payload?: unknown;
    };
    err.status = resp.status;
    err.code = payload?.code;
    err.payload = payload;
    throw err;
  }
  return payload as T;
}

export const githubOpenClawClient = {
  getOverview(params: { page?: number; pageSize?: number; q?: string; status?: string } = {}) {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.q) qs.set('q', params.q);
    if (params.status) qs.set('status', params.status);
    return apiRequest<GitHubOpenClawOverviewResponse>(`/api/github-openclaw/overview?${qs.toString()}`);
  },

  getOAuthUrl(params: { category?: string; description?: string; consent?: boolean } = {}) {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.description) qs.set('description', params.description);
    if (params.consent !== undefined) qs.set('consent', String(params.consent));
    return apiRequest<{ ok: boolean; url: string; redirectUri: string }>(`/api/github-openclaw/oauth/url?${qs.toString()}`);
  },

  connectAccount(
    body: {
      token: string;
      refreshToken?: string;
      authMethod?: GitHubAuthMethod;
      displayName?: string;
      description?: string;
      category?: string;
      ownerConsentConfirmed: boolean;
      tokenExpiresInSec?: number;
      permissions?: Partial<GitHubAccountPermissions>;
    },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; account: GitHubAccountRecord; repositories: GitHubRepositoryRecord[] }>(
      '/api/github-openclaw/accounts',
      { method: 'POST', body: JSON.stringify(body), adminToken }
    );
  },

  getAccountDetail(accountId: string) {
    return apiRequest<{
      ok: boolean;
      account: GitHubAccountRecord;
      repositories: GitHubRepositoryRecord[];
      auditLogs: AccountAuditLogRecord[];
    }>(`/api/github-openclaw/accounts/${encodeURIComponent(accountId)}`);
  },

  updateAccountMeta(
    accountId: string,
    body: { displayName?: string; description?: string; category?: string },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; account: GitHubAccountRecord }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}`,
      { method: 'PATCH', body: JSON.stringify(body), adminToken }
    );
  },

  updateAccountPermissions(
    accountId: string,
    body: Partial<Omit<GitHubAccountPermissions, 'scopes'>>,
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; account: GitHubAccountRecord }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}/permissions`,
      { method: 'POST', body: JSON.stringify(body), adminToken }
    );
  },

  changeAccountStatus(
    accountId: string,
    action: 'disable' | 'enable' | 'disconnect_revoke',
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; account: GitHubAccountRecord }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}/status`,
      { method: 'POST', body: JSON.stringify({ action }), adminToken }
    );
  },

  checkAccountHealth(accountId: string) {
    return apiRequest<{ ok: boolean; authStatus: GitHubAuthStatus; rateLimitRemaining?: number; rateLimitLimit?: number }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}/health-check`,
      { method: 'POST' }
    );
  },

  syncRepositories(accountId: string) {
    return apiRequest<{ ok: boolean; repositories: GitHubRepositoryRecord[] }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}/sync-repos`,
      { method: 'POST' }
    );
  },

  refreshAccountToken(accountId: string, adminToken?: string | null) {
    return apiRequest<{ ok: boolean; account: GitHubAccountRecord }>(
      `/api/github-openclaw/accounts/${encodeURIComponent(accountId)}/refresh`,
      { method: 'POST', adminToken }
    );
  },

  assignProject(
    body: { projectId: string; accountId: string; repoFullName: string; branch?: string; runtimeId?: string | null },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; assignment: unknown }>('/api/github-openclaw/assignments', {
      method: 'POST',
      body: JSON.stringify(body),
      adminToken,
    });
  },

  registerProvider(
    body: {
      id?: string;
      name: string;
      adapterKind?: string;
      supportsFullLinux?: boolean;
      supportsLongPolling247?: boolean;
      isEphemeral?: boolean;
      capabilities?: string[];
      caveatNote?: string;
    },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; providerId: string }>('/api/github-openclaw/providers', {
      method: 'POST',
      body: JSON.stringify(body),
      adminToken,
    });
  },

  createInstance(
    body: {
      name: string;
      providerId: string;
      githubAccountId?: string | null;
      allowedRepos?: string[];
      projectId?: string | null;
      branch?: string;
      openclawVersion?: string;
      maxConcurrentTasks?: number;
      maxMemoryMb?: number;
    },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; instance: OpenClawInstanceRecord }>('/api/github-openclaw/instances', {
      method: 'POST',
      body: JSON.stringify(body),
      adminToken,
    });
  },

  controlInstance(
    runtimeId: string,
    action: 'start' | 'stop' | 'restart' | 'health_check' | 'simulate_disconnect' | 'reconnect',
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; instance: OpenClawInstanceRecord; detail?: string; reachable?: boolean }>(
      `/api/github-openclaw/instances/${encodeURIComponent(runtimeId)}/action`,
      { method: 'POST', body: JSON.stringify({ action }), adminToken }
    );
  },

  upgradeInstance(runtimeId: string, targetVersion: string, adminToken?: string | null) {
    return apiRequest<{ ok: boolean; backupId: string; previousVersion: string; currentVersion: string; instance: OpenClawInstanceRecord }>(
      `/api/github-openclaw/instances/${encodeURIComponent(runtimeId)}/upgrade`,
      { method: 'POST', body: JSON.stringify({ targetVersion }), adminToken }
    );
  },

  getInstanceLogs(runtimeId: string) {
    return apiRequest<{ ok: boolean; logs: RuntimeLogRecord[] }>(
      `/api/github-openclaw/instances/${encodeURIComponent(runtimeId)}/logs`
    );
  },

  inspectRuntimeRepo(runtimeId: string, repoFullName: string, file?: string) {
    const qs = new URLSearchParams({ repo: repoFullName });
    if (file) qs.set('file', file);
    return apiRequest<{
      ok: boolean;
      exists: boolean;
      runtimeId: string;
      repoFullName: string;
      files: string[];
      dependencies: Record<string, string>;
      selectedFile: string | null;
      fileContent: string | null;
    }>(`/api/github-openclaw/instances/${encodeURIComponent(runtimeId)}/repo-inspect?${qs.toString()}`);
  },

  orchestrateTask(
    body: {
      idempotencyKey?: string;
      title: string;
      taskType?: string;
      accountId: string;
      projectId?: string | null;
      repoFullName: string;
      branch?: string;
      runtimeId?: string | null;
      assignedAgentCode?: string;
      permissionLevel?: OpenClawPermissionLevel;
      priority?: 'low' | 'medium' | 'high' | 'critical';
      commandPayload?: { action?: string; relPath?: string; newContent?: string; branchName?: string; message?: string };
    },
    adminToken?: string | null
  ) {
    return apiRequest<{ ok: boolean; waitingApproval?: boolean; deduplicated?: boolean; task: OpenClawTaskRecord }>(
      '/api/github-openclaw/orchestrate',
      { method: 'POST', body: JSON.stringify(body), adminToken }
    );
  },

  decideTask(taskId: string, decision: 'approve' | 'cancel', adminToken?: string | null) {
    return apiRequest<{ ok: boolean; task: OpenClawTaskRecord }>(
      `/api/github-openclaw/tasks/${encodeURIComponent(taskId)}/decision`,
      { method: 'POST', body: JSON.stringify({ decision }), adminToken }
    );
  },

  triggerKillAll(adminToken?: string | null) {
    return apiRequest<{ ok: boolean; message: string; summary: { stoppedInstances: number; cancelledTasks: number } }>(
      '/api/github-openclaw/security/kill-all',
      { method: 'POST', adminToken }
    );
  },
};
