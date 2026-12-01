export type AiProviderId = 'gemini' | 'groq' | 'elevenlabs' | 'cloudflare_ai';

export type ProviderKeyStatus =
  | 'active'
  | 'verifying'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'invalid'
  | 'paused'
  | 'error';

export type VoicePersonaId = 'egyptian_female' | 'child' | 'young_man' | 'woman';

export type RemoteDeviceCommandStatus =
  | 'dispatched'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'blocked_kill_switch'
  | 'device_offline'
  | 'executed'
  | 'failed';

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

export type MadarRbacRole = 'admin' | 'operator' | 'viewer';

export interface MadarWorkerEnv {
  // Core Cloudflare Bindings
  DB: D1Database;
  MADAR_R2: R2Bucket;
  MADAR_DEVICE_HUB: DurableObjectNamespace;
  MADAR_AGENT_DO?: DurableObjectNamespace;
  MADAR_KV?: KVNamespace;
  MADAR_AGENT_QUEUE?: Queue<MadarQueueMessage>;
  MADAR_TASK_WORKFLOW?: Workflow;
  AI?: Ai;
  MADAR_VECTORIZE?: VectorizeIndex;
  MADAR_BROWSER?: Fetcher;
  MADAR_ANALYTICS?: AnalyticsEngineDataset;
  ASSETS?: Fetcher;

  // Configuration Vars
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
  APP_URL?: string;
  MADAR_GROQ_MODEL?: string;
  MADAR_GEMINI_MODEL?: string;
  MADAR_WORKERS_AI_MODEL?: string;
  MADAR_EMBEDDING_MODEL?: string;
  AI_GATEWAY_ID?: string;
  BROWSER_ALLOWED_DOMAINS?: string;

  // Secrets (configured via `wrangler secret put`)
  MADAR_KEYS_MASTER_KEY?: string;
  MADAR_ADMIN_PASSCODE?: string;
  MADAR_PAIRING_PEPPER?: string;
  MADAR_R2_SIGNING_SECRET?: string;

  // Linux Service Adapter & OpenClaw External Gateway
  LINUX_AGENT_BASE_URL?: string;
  LINUX_AGENT_HMAC_SECRET?: string;
  OPENCLAW_GATEWAY_URL?: string;
  OPENCLAW_GATEWAY_TOKEN?: string;

  // Security & Zero Trust
  CLOUDFLARE_ACCESS_TEAM_DOMAIN?: string;
  CLOUDFLARE_ACCESS_AUD?: string;
  CLOUDFLARE_TURNSTILE_SECRET_KEY?: string;

  // AI Provider Seed Secrets
  GEMINI_API_KEY?: string;
  GEMINI_API_KEYS?: string;
  GROQ_API_KEY?: string;
  GROQ_API_KEYS?: string;
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_API_KEYS?: string;
  ELEVENLABS_VOICE_FEMALE?: string;
  ELEVENLABS_VOICE_CHILD?: string;
  ELEVENLABS_VOICE_YOUNG_MAN?: string;
  ELEVENLABS_VOICE_WOMAN?: string;

  // WhatsApp Gateway Secrets
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_AGENT_DISPLAY_NUMBER?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  ULTRAMSG_INSTANCE_ID?: string;
  ULTRAMSG_TOKEN?: string;
  CALLMEBOT_APIKEY?: string;
  WHATSAPP_GATEWAY_URL?: string;

  // Cloudflare Management Metadata (optional for remote API verification)
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_WORKERS_SUBDOMAIN?: string;
  CLOUDFLARE_R2_BUCKET?: string;
  CLOUDFLARE_R2_PUBLIC_URL?: string;

  // Index signature for numbered env keys (e.g. GEMINI_API_KEY_1..N)
  [key: string]: unknown;
}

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

export interface MadarQueueMessage {
  jobId: string;
  idempotencyKey: string;
  jobType: 'agent_task' | 'agent_execution' | 'file_processing' | 'notification' | 'sync' | 'memory_index';
  agentId?: string;
  payload: Record<string, unknown>;
  attempt?: number;
  enqueuedAtMs: number;
}

export interface QueueJobRecord {
  id: string;
  idempotencyKey: string;
  jobType: MadarQueueMessage['jobType'];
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
  actorRole: MadarRbacRole | 'system' | 'openclaw' | 'android';
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: 'allowed' | 'denied' | 'blocked';
  detail: string;
  createdAtMs: number;
}

export interface ProviderKeyPublicRecord {
  id: string;
  provider: AiProviderId;
  label: string;
  maskedHint: string;
  status: ProviderKeyStatus;
  enabled: boolean;
  source: 'vault' | 'env_seed';
  usageCount: number;
  cooldownUntilMs: number | null;
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ProviderKeyInternalRecord extends ProviderKeyPublicRecord {
  apiKey: string;
  rotationCursor: number;
}

export interface ProviderKeyEventRecord {
  id: string;
  provider: AiProviderId;
  keyId: string | null;
  maskedHint: string;
  eventType: string;
  httpStatus: number | null;
  message: string;
  createdAtMs: number;
}

export interface ProviderSummaryStats {
  provider: AiProviderId;
  totalCount: number;
  activeCount: number;
  needsReviewCount: number;
  invalidCount: number;
  pausedCount: number;
  connectivityStatus:
    | 'unconfigured'
    | 'connected'
    | 'degraded'
    | 'all_invalid_or_exhausted';
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  recentErrors: ProviderKeyEventRecord[];
}

export interface SyncedControlLogInput {
  operationId: string;
  operationType: string;
  decision: string;
  executionStatus: string;
  fingerprintPrefix: string;
  summaryArabic: string;
  decidedAtMs: number;
}

export interface SyncedSecurityAuditPayload {
  reportId: string;
  deviceId: string;
  deviceName: string;
  androidVersion: string;
  apiLevel: number;
  securityPatchLevel: string;
  overallStatus: 'GOOD' | 'WARNING' | 'CRITICAL' | 'UNVERIFIABLE';
  checkedAtMs: number;
  userConsentGranted: boolean;
  checks: Array<{
    id: string;
    titleArabic: string;
    status: 'PASS' | 'WARN' | 'CRITICAL' | 'UNVERIFIABLE';
    evidenceArabic: string;
    recommendationArabic?: string;
  }>;
  unverifiableScopeArabic: string[];
  recommendationsArabic: string[];
}

export interface WorkspaceChatMessageRecord {
  id: string;
  sessionId: string;
  deviceId: string;
  role: 'user' | 'assistant' | 'system';
  provider: 'gemini' | 'groq' | 'openclaw';
  content: string;
  status: 'completed' | 'awaiting_approval' | 'failed';
  steps: string[];
  errorMessage: string | null;
  proposedCommandText: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DeviceLiveStatusRecord {
  deviceId: string;
  sessionId: string;
  wsConnected: boolean;
  killSwitchActive: boolean;
  pendingApprovalCount: number;
  pendingApprovalSummary: string;
  lastWsEventMs: number;
  updatedAtMs: number;
}

export interface RemoteDeviceCommandRecord {
  commandId: string;
  idempotencyKey?: string | null;
  targetDeviceId: string;
  source: 'web' | 'openclaw';
  commandText: string;
  status: RemoteDeviceCommandStatus;
  resultSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SyncedAgentSummary {
  id: string;
  codeName: string;
  specialty: string;
  status: string;
  tasksCompleted: number;
  currentTask: string;
}

export interface SyncedTaskSummary {
  id: string;
  title: string;
  status: string;
  assignedAgentName: string;
  progress: number;
  createdAt: string;
}

export interface SyncedScheduledSummary {
  id: string;
  title: string;
  scheduledAt: string;
  status: string;
}

export interface SyncedMemorySummary {
  id: string;
  category: string;
  summary: string;
  createdAt: string;
}
