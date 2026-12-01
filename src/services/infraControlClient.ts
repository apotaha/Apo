import { resolveApiUrl } from './apiBaseUrl';
import type { AiProviderId } from '../types/workspace';

export type UnifiedAgentLifecycleStatus =
  | 'offline'
  | 'starting'
  | 'running'
  | 'idle'
  | 'busy'
  | 'waiting_approval'
  | 'paused'
  | 'stopping'
  | 'error';

export type AgentRuntimeKind =
  | 'cloudflare_agent'
  | 'openclaw_agent'
  | 'gemini_agent'
  | 'groq_agent'
  | 'internal_agent';

export interface ManagedCloudAgentRecord {
  id: string;
  codeName: string;
  name: string;
  runtimeKind: AgentRuntimeKind;
  status: UnifiedAgentLifecycleStatus;
  executionTarget: 'cloudflare_worker' | 'durable_object' | 'linux_server' | 'hybrid';
  provider: AiProviderId | 'openclaw' | 'internal';
  modelName: string;
  specialty: string;
  allowedTools: string[];
  permissions: string[];
  usageLimits: {
    maxDailyRuns: number;
    maxTokensPerRun: number;
  };
  timeoutMs: number;
  maxRetries: number;
  retryPolicy: {
    backoffMs: number;
    retryOn: string[];
  };
  memorySettings: {
    enabled: boolean;
    namespace: string;
    topK: number;
  };
  scheduleCron: string | null;
  scheduleEnabled: boolean;
  requiresAndroidApproval: boolean;
  configVersion: number;
  totalRuns: number;
  totalTokens: number;
  lastError: string | null;
  lastHeartbeatMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AgentConfigSnapshotRecord {
  id: string;
  agentId: string;
  version: number;
  note: string;
  snapshot: ManagedCloudAgentRecord | Record<string, unknown>;
  createdBy: string;
  createdAtMs: number;
}

export interface AgentRunRecord {
  id: string;
  agentId: string;
  taskTitle: string;
  inputPayload: Record<string, unknown>;
  status: 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
  executionTarget: string;
  providerUsed: string;
  modelUsed: string;
  tokensUsed: number;
  durationMs: number;
  outputSummary: string;
  errorMessage: string | null;
  stageLogs: Array<{ atMs: number; level: string; message: string }>;
  startedAtMs: number;
  finishedAtMs: number | null;
}

export interface CloudflareServiceMatrixItem {
  id: string;
  name: string;
  status: string;
  bound: boolean;
  detail: string;
}

export interface InfraOverviewResponse {
  ok: boolean;
  runtime: string;
  services: CloudflareServiceMatrixItem[];
  bindings: {
    kv: boolean;
    d1: boolean;
    r2: boolean;
    queues: boolean;
    workflows: boolean;
    workersAi: boolean;
    aiGateway: boolean;
    vectorize: boolean;
    browserRendering: {
      bindingAvailable: boolean;
      restApiAvailable: boolean;
      allowlistActive: boolean;
      allowedDomains: string[];
    };
    analyticsEngine: boolean;
  };
  usage: {
    totalAgents: number;
    runningAgents: number;
    totalAgentRuns: number;
    totalAgentTokens: number;
    queueJobsByStatus: Record<string, number>;
    workflowRunsByStatus: Record<string, number>;
    semanticMemoryCount: number;
    browserSessionsCount: number;
    linuxNodesCount: number;
  };
  r2Summary: {
    bound: boolean;
    totalFiles: number;
    totalBytes: number;
    byKind: Record<string, { count: number; bytes: number }>;
  };
  d1SchemaVersion: number;
  d1TableCount: number;
  linuxNodes: LinuxNodeRecord[];
  linuxBridgeConfigured: boolean;
  security: {
    accessZeroTrustConfigured: boolean;
    turnstileConfigured: boolean;
    linuxHmacConfigured: boolean;
    openclawGatewayConfigured: boolean;
    androidApprovalGateEnforced: boolean;
    killSwitchProtected: boolean;
    timingSafeHelperActive: boolean;
  };
  recentAudit: SecurityAuditEventRecord[];
  checkedAtMs: number;
}

export interface KvListItem {
  key: string;
  prefix?: string;
  expiration?: number;
}

export interface D1InspectResponse {
  ok: boolean;
  schemaVersion: number;
  tables: Array<{ name: string; rowCount: number }>;
}

export interface R2ArtifactItem {
  slug: string;
  key: string;
  title: string;
  kind: string;
  contentType: string;
  byteSize: number;
  visibility: string;
  liveUrl: string;
  createdAtMs: number;
}

export interface QueueJobRecord {
  id: string;
  idempotencyKey: string;
  jobType: 'agent_task' | 'agent_execution' | 'file_processing' | 'notification' | 'sync' | 'memory_index';
  agentId: string | null;
  payload: Record<string, unknown>;
  status: 'queued' | 'processing' | 'retrying' | 'completed' | 'dlq' | 'cancelled';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WorkflowStepState {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'waiting_approval' | 'failed' | 'skipped';
  detail: string;
  atMs?: number;
}

export interface WorkflowRunRecord {
  id: string;
  workflowName: string;
  agentId: string | null;
  status: 'queued' | 'pending' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
  currentStep: string;
  steps: WorkflowStepState[];
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SemanticMemoryRecord {
  id: string;
  projectId: string;
  agentId: string;
  namespaceKey: string;
  title: string;
  contentPreview: string;
  r2ObjectKey: string | null;
  tags: string[];
  vectorIndexed: boolean;
  embeddingModel: string;
  createdAtMs: number;
  score?: number;
}

export interface BrowserSessionRecord {
  id: string;
  targetUrl: string;
  domain: string;
  mode: 'extract_metadata' | 'screenshot' | 'dom_summary';
  status: 'completed' | 'blocked_ssrf' | 'blocked_allowlist' | 'requires_approval' | 'requires_linux' | 'failed';
  httpStatus: number | null;
  pageTitle: string;
  summary: string;
  requiresLinux: boolean;
  artifactR2Key: string | null;
  createdAtMs: number;
}

export interface LinuxNodeRecord {
  nodeId: string;
  hostname: string;
  baseUrl: string;
  openclawStatus: string;
  capabilities: string[];
  metrics: Record<string, unknown>;
  lastHeartbeatMs: number;
  createdAtMs: number;
}

export interface SecurityAuditEventRecord {
  id: string;
  actorRole: string;
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: 'allowed' | 'denied' | 'blocked';
  detail: string;
  createdAtMs: number;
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

export const infraControlClient = {
  // ---- Agents Center ----
  listAgents: () =>
    requestJson<{ ok: boolean; agents: ManagedCloudAgentRecord[]; recentRuns: AgentRunRecord[] }>(
      '/api/agents-center/agents'
    ),

  createAgent: (input: Partial<ManagedCloudAgentRecord>, token?: string | null) =>
    requestJson<{ ok: boolean; agent: ManagedCloudAgentRecord }>('/api/agents-center/agents', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  updateAgent: (agentId: string, patch: Partial<ManagedCloudAgentRecord>, token?: string | null) =>
    requestJson<{ ok: boolean; agent: ManagedCloudAgentRecord }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}`,
      {
        method: 'PATCH',
        headers: makeHeaders(token),
        body: JSON.stringify(patch),
      }
    ),

  deleteAgent: (agentId: string, token?: string | null) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}`,
      {
        method: 'DELETE',
        headers: makeHeaders(token),
      }
    ),

  lifecycleAction: (
    agentId: string,
    action: 'start' | 'stop' | 'restart' | 'pause' | 'resume',
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; agent: ManagedCloudAgentRecord; durableObjectState?: unknown }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/lifecycle`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ action }),
      }
    ),

  dispatchTask: (
    agentId: string,
    taskTitle: string,
    prompt: string,
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; run: AgentRunRecord; agent: ManagedCloudAgentRecord }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/dispatch`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ taskTitle, prompt }),
      }
    ),

  listAgentRuns: (agentId: string) =>
    requestJson<{ ok: boolean; runs: AgentRunRecord[] }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/runs`
    ),

  cancelRun: (runId: string, token?: string | null) =>
    requestJson<{ ok: boolean; run: AgentRunRecord }>(
      `/api/agents-center/runs/${encodeURIComponent(runId)}/cancel`,
      {
        method: 'POST',
        headers: makeHeaders(token),
      }
    ),

  listSnapshots: (agentId: string) =>
    requestJson<{ ok: boolean; snapshots: AgentConfigSnapshotRecord[] }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/snapshots`
    ),

  saveSnapshot: (agentId: string, note: string, token?: string | null) =>
    requestJson<{ ok: boolean; snapshot: AgentConfigSnapshotRecord }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/snapshots`,
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ note }),
      }
    ),

  restoreSnapshot: (agentId: string, snapshotId: string, token?: string | null) =>
    requestJson<{ ok: boolean; agent: ManagedCloudAgentRecord }>(
      `/api/agents-center/agents/${encodeURIComponent(agentId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
      {
        method: 'POST',
        headers: makeHeaders(token),
      }
    ),

  // ---- Infra Overview & Services ----
  getOverview: () => requestJson<InfraOverviewResponse>('/api/infra/overview'),

  // KV
  listKv: (prefix?: string) =>
    requestJson<{ ok: boolean; bound: boolean; keys: KvListItem[] }>(
      `/api/infra/kv${prefix ? `?prefix=${encodeURIComponent(prefix)}` : ''}`
    ),

  getKvItem: (key: string) =>
    requestJson<{ ok: boolean; found: boolean; value: unknown }>(
      `/api/infra/kv/item?key=${encodeURIComponent(key)}`
    ),

  putKvItem: (key: string, value: unknown, ttlSeconds: number, token?: string | null) =>
    requestJson<{ ok: boolean; key: string; ttlSeconds: number; byteSize: number }>('/api/infra/kv/item', {
      method: 'PUT',
      headers: makeHeaders(token),
      body: JSON.stringify({ key, value, ttlSeconds }),
    }),

  deleteKvItem: (key: string, token?: string | null) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/infra/kv/item?key=${encodeURIComponent(key)}`,
      {
        method: 'DELETE',
        headers: makeHeaders(token),
      }
    ),

  // D1
  inspectD1: () => requestJson<D1InspectResponse>('/api/infra/d1/inspect'),

  queryD1Select: (sql: string, token?: string | null) =>
    requestJson<{ ok: boolean; columns: string[]; rows: Array<Record<string, unknown>>; error?: string }>(
      '/api/infra/d1/query',
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ sql }),
      }
    ),

  // R2
  getR2Summary: () =>
    requestJson<{
      ok: boolean;
      summary: InfraOverviewResponse['r2Summary'];
      artifacts: R2ArtifactItem[];
    }>('/api/infra/r2/summary'),

  deleteR2Object: (keyOrSlug: string, token?: string | null) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/infra/r2/object?key=${encodeURIComponent(keyOrSlug)}`,
      {
        method: 'DELETE',
        headers: makeHeaders(token),
      }
    ),

  createR2BackupManifest: (note: string, token?: string | null) =>
    requestJson<{ ok: boolean; artifact: R2ArtifactItem }>('/api/infra/r2/backup-manifest', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ note }),
    }),

  // Durable Objects
  getDurableObjects: () =>
    requestJson<{
      ok: boolean;
      deviceHub: Record<string, unknown>;
      agentDos: Array<{ agentId: string; name: string; doState: Record<string, unknown> }>;
    }>('/api/infra/durable-objects'),

  // Queues
  listQueues: (status?: string) =>
    requestJson<{ ok: boolean; bound: boolean; jobs: QueueJobRecord[] }>(
      `/api/infra/queues${status ? `?status=${encodeURIComponent(status)}` : ''}`
    ),

  enqueueJob: (
    payload: {
      jobType: QueueJobRecord['jobType'];
      agentId?: string;
      payload: Record<string, unknown>;
      idempotencyKey?: string;
      maxAttempts?: number;
    },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; duplicate: boolean; dispatchedToBinding: boolean; job: QueueJobRecord }>(
      '/api/infra/queues/enqueue',
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify(payload),
      }
    ),

  cancelQueueJob: (jobId: string, token?: string | null) =>
    requestJson<{ ok: boolean; job: QueueJobRecord }>(
      `/api/infra/queues/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST', headers: makeHeaders(token) }
    ),

  retryQueueJob: (jobId: string, token?: string | null) =>
    requestJson<{ ok: boolean; job: QueueJobRecord }>(
      `/api/infra/queues/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST', headers: makeHeaders(token) }
    ),

  // Workflows
  listWorkflows: () =>
    requestJson<{ ok: boolean; bound: boolean; runs: WorkflowRunRecord[] }>('/api/infra/workflows'),

  startWorkflow: (
    input: {
      workflowName: string;
      agentId?: string;
      requiresApproval?: boolean;
      steps?: string[];
      payload?: Record<string, unknown>;
    },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; executedViaBinding: boolean; workflow: WorkflowRunRecord }>(
      '/api/infra/workflows/start',
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify(input),
      }
    ),

  cancelWorkflow: (workflowId: string, token?: string | null) =>
    requestJson<{ ok: boolean; workflow: WorkflowRunRecord }>(
      `/api/infra/workflows/${encodeURIComponent(workflowId)}/cancel`,
      { method: 'POST', headers: makeHeaders(token) }
    ),

  // Workers AI Test
  testWorkersAi: (prompt: string, model: string, token?: string | null) =>
    requestJson<{
      ok: boolean;
      mode: string;
      model: string;
      text: string;
      tokensEstimate: number;
      gatewayUsed: boolean;
      error?: string;
    }>('/api/infra/workers-ai/test', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify({ prompt, model }),
    }),

  // Semantic Memory / Vectorize
  listSemanticMemory: (projectId: string, agentId: string) =>
    requestJson<{ ok: boolean; vectorizeBound: boolean; items: SemanticMemoryRecord[] }>(
      `/api/infra/memory?projectId=${encodeURIComponent(projectId)}&agentId=${encodeURIComponent(agentId)}`
    ),

  saveSemanticMemory: (
    input: { projectId: string; agentId: string; title: string; content: string; tags?: string[] },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; item: SemanticMemoryRecord; vectorBackend: string }>('/api/infra/memory', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  searchSemanticMemory: (input: { projectId: string; agentId: string; query: string; topK?: number }) =>
    requestJson<{
      ok: boolean;
      namespaceKey: string;
      mode: string;
      matches: SemanticMemoryRecord[];
    }>('/api/infra/memory/search', {
      method: 'POST',
      headers: makeHeaders(),
      body: JSON.stringify(input),
    }),

  deleteSemanticMemory: (id: string, projectId: string, agentId: string, token?: string | null) =>
    requestJson<{ ok: boolean; deleted: boolean }>(
      `/api/infra/memory/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}&agentId=${encodeURIComponent(agentId)}`,
      { method: 'DELETE', headers: makeHeaders(token) }
    ),

  // Browser Rendering
  listBrowserSessions: () =>
    requestJson<{
      ok: boolean;
      status: InfraOverviewResponse['bindings']['browserRendering'];
      sessions: BrowserSessionRecord[];
    }>('/api/infra/browser'),

  runBrowserRender: (
    input: { url: string; mode?: 'extract_metadata' | 'screenshot' | 'dom_summary'; persistentSessionRequired?: boolean },
    token?: string | null
  ) =>
    requestJson<{ ok: boolean; session: BrowserSessionRecord; error?: string }>('/api/infra/browser/render', {
      method: 'POST',
      headers: makeHeaders(token),
      body: JSON.stringify(input),
    }),

  // Linux & OpenClaw
  listLinuxNodes: () =>
    requestJson<{
      ok: boolean;
      linuxBridgeConfigured: boolean;
      hmacConfigured: boolean;
      nodes: LinuxNodeRecord[];
    }>('/api/linux/nodes'),

  dispatchOpenClawCommand: (command: string, deviceId?: string, token?: string | null) =>
    requestJson<{ ok: boolean; status?: number; data?: Record<string, unknown>; error?: string }>(
      '/api/linux/openclaw/dispatch',
      {
        method: 'POST',
        headers: makeHeaders(token),
        body: JSON.stringify({ command, deviceId }),
      }
    ),

  // Audit & Security
  getAuditEvents: () =>
    requestJson<{
      ok: boolean;
      posture: InfraOverviewResponse['security'];
      events: SecurityAuditEventRecord[];
    }>('/api/infra/audit'),
};
