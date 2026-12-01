import { resolveApiUrl } from './apiBaseUrl';

export type TelegramRuntimeMode = 'webhook' | 'long_polling';
export type TelegramExecutionEnv = 'cloudflare_worker' | 'linux_node' | 'codespaces';
export type TelegramBotStatus = 'draft' | 'configured' | 'running' | 'paused' | 'stopped' | 'error';
export type TelegramTokenStatus = 'missing' | 'unverified' | 'verified' | 'revoked';
export type MiniAppKind =
  | 'ecommerce'
  | 'orders'
  | 'dashboard'
  | 'booking'
  | 'inventory'
  | 'crm'
  | 'order_tracking'
  | 'education'
  | 'productivity'
  | 'ai_app'
  | 'custom_project';

export interface TelegramTemplateSpec {
  id: string;
  nameArabic: string;
  englishName: string;
  description: string;
  features: string[];
  requirements: string[];
  files: string[];
  runtimeRecommendation: TelegramRuntimeMode;
  dbSchemaNeeded: boolean;
  defaultCommands: Array<{ command: string; description: string }>;
  defaultInlineButtons: Array<{ text: string; callback_data: string }>;
  permissionBoundaries: string[];
  botFatherSteps: string[];
}

export interface TelegramBotPublicRecord {
  id: string;
  name: string;
  username: string;
  telegramBotId: string;
  description: string;
  projectId: string | null;
  templateId: string;
  runtimeMode: TelegramRuntimeMode;
  executionEnv: TelegramExecutionEnv;
  status: TelegramBotStatus;
  webhookUrl: string;
  webhookEnabled: boolean;
  webhookSecretConfigured?: boolean;
  hasWebhookSecret?: boolean;
  hasBotToken?: boolean;
  tokenMaskedHint: string;
  tokenStatus: TelegramTokenStatus;
  aiConfig: {
    enabled?: boolean;
    provider?: 'gemini' | 'groq' | 'cloudflare_ai';
    modelName?: string;
    persona?: string;
    systemInstructions?: string;
    replyLanguage?: string;
    conversationMemoryEnabled?: boolean;
    maxDailyMessages?: number;
    allowedTools?: string[];
    allowedProjectIds?: string[];
  };
  securityPolicy: {
    rateLimitPerMin?: number;
    requireDevApprovalForSensitive?: boolean;
    isolatedMemory?: boolean;
    privacyModeRespect?: boolean;
    allowGroupWrites?: boolean;
    miniAppMaxAgeSec?: number;
    blockAutomaticFileOrTerminalAccess?: boolean;
  };
  lastPollOffset: number;
  lastActivityAtMs: number | null;
  messageCount: number;
  errorCount: number;
  lastError: string | null;
  pollingActiveInProcess?: boolean;
  uptimeCaveat?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TelegramMiniAppRecord {
  id: string;
  botId: string | null;
  projectId: string | null;
  name: string;
  kind: MiniAppKind;
  slug: string;
  publicUrl: string;
  isPublished: boolean;
  rtlSupported: boolean;
  themeSupport: string;
  sessionTtlSec: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TelegramUpdateLogRecord {
  id: string;
  botId: string;
  updateId: number;
  chatId: string;
  chatType: string;
  senderId: string;
  senderUsername: string;
  updateType: string;
  summaryText: string;
  status: string;
  errorMessage: string | null;
  createdAtMs: number;
}

export interface TelegramGroupChannelRecord {
  id: string;
  botId: string;
  chatId: string;
  title: string;
  chatType: string;
  botIsAdmin: boolean;
  privacyModeActive: boolean;
  canPostMessages: boolean;
  canDeleteMessages: boolean;
  approvedForBroadcast: boolean;
  templates: string[];
  lastEventAtMs: number;
}

export interface TelegramBroadcastRecord {
  id: string;
  botId: string;
  chatId: string;
  messageText: string;
  scheduleAtMs: number;
  status: string;
  errorMessage: string | null;
  createdAtMs: number;
}

export interface TelegramAuditEventRecord {
  id: string;
  actorRole: string;
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: string;
  detail: string;
  createdAtMs: number;
}

export interface TelegramProjectSummaryRecord {
  id: string;
  name: string;
  slug: string;
  kind: string;
  updatedAtMs: number;
}

export interface TelegramOverviewResponse {
  ok: boolean;
  ownerIdentity: string;
  botFatherNotice: string;
  runtimeEnvironment: {
    hostPlatform: string;
    isCodespaces: boolean;
    uptimeWarning: string;
  };
  templates: TelegramTemplateSpec[];
  bots: TelegramBotPublicRecord[];
  projectsList?: TelegramProjectSummaryRecord[];
  linkedAutomations?: Array<Record<string, any>>;
  pendingApprovalTasks?: Array<Record<string, any>>;
  activeMiniAppSessionsCount?: number;
  miniApps: TelegramMiniAppRecord[];
  recentUpdates: TelegramUpdateLogRecord[];
  groupsChannels: TelegramGroupChannelRecord[];
  broadcasts: TelegramBroadcastRecord[];
  auditEvents: TelegramAuditEventRecord[];
}

export interface TelegramGatewayLiveRecord {
  gatewayId: string;
  kind: 'bot' | 'mini_app';
  botId: string | null;
  miniAppId: string | null;
  name: string;
  usernameOrSlug: string;
  runtimeMode: string;
  status: string;
  healthState: 'live_ok' | 'degraded' | 'stopped' | 'needs_token';
  latencyMs: number;
  checksPassed: number;
  checksTotal: number;
  checks: Array<{ label: string; ok: boolean; detail: string }>;
  messageCount: number;
  errorCount: number;
  lastError: string | null;
  lastActivityAtMs: number | null;
  recentEvents: string[];
  webhookUrl: string;
  publicUrl: string;
}

export interface TelegramGatewaysReportResponse {
  ok: boolean;
  summary: {
    totalGateways: number;
    botsCount: number;
    miniAppsCount: number;
    verifiedWorking: number;
    needsAttention: number;
    stoppedCount: number;
    totalDurationMs: number;
    checkedAtMs: number;
  };
  gateways: TelegramGatewayLiveRecord[];
}

async function tgFetch<T = any>(
  pathname: string,
  options: {
    method?: string;
    adminToken?: string | null;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.adminToken) headers.Authorization = `Bearer ${options.adminToken}`;

  const res = await fetch(resolveApiUrl(pathname), {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let parsed: any = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { ok: false, error: text || `HTTP ${res.status}` };
  }
  return { status: res.status, data: parsed as T };
}

export const telegramClient = {
  getOverview(adminToken?: string | null) {
    return tgFetch<TelegramOverviewResponse>('/api/telegram/overview', { adminToken });
  },

  createBotFromPrompt(
    payload: {
      name?: string;
      prompt: string;
      templateId?: string;
      runtimeMode?: TelegramRuntimeMode;
      executionEnv?: TelegramExecutionEnv;
      withMiniApp?: boolean;
      enableAi?: boolean;
      aiProvider?: 'gemini' | 'groq' | 'cloudflare_ai';
      runTests?: boolean;
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>('/api/telegram/factory/create-bot', {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  saveEncryptedToken(
    botId: string,
    payload: { token: string; verifyOnline?: boolean },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/token`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  revokeToken(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/token/revoke`, {
      method: 'POST',
      adminToken,
      body: {},
    });
  },

  runBotAction(
    botId: string,
    payload: {
      action: 'test' | 'start' | 'stop' | 'restart' | 'pause' | 'link_project' | 'switch_runtime';
      projectId?: string;
      runtimeMode?: TelegramRuntimeMode;
      executionEnv?: TelegramExecutionEnv;
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/action`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  getBotFiles(botId: string, filePath?: string, adminToken?: string | null) {
    const qs = filePath ? `?path=${encodeURIComponent(filePath)}` : '';
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/files${qs}`, {
      adminToken,
    });
  },

  updateBotSettings(
    botId: string,
    payload: {
      name?: string;
      description?: string;
      projectId?: string | null;
      securityPolicy?: {
        rateLimitPerMin?: number;
        miniAppMaxAgeSec?: number;
        allowGroupWrites?: boolean;
      };
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/settings`, {
      method: 'PATCH',
      adminToken,
      body: payload,
    });
  },

  pollBotOnce(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/poll-once`, {
      method: 'POST',
      adminToken,
      body: {},
    });
  },

  testWebhookSelf(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/webhook/test`, {
      method: 'POST',
      adminToken,
      body: {},
    });
  },

  getBotMemory(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/memory`, {
      adminToken,
    });
  },

  exportNonSecretConfig(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/export-config`, {
      adminToken,
    });
  },

  deleteBot(botId: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}`, {
      method: 'DELETE',
      adminToken,
    });
  },

  setupWebhook(
    botId: string,
    payload: { webhookUrl: string; applyLive?: boolean },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/webhook/setup`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  deleteWebhook(botId: string, payload: { applyLive?: boolean } = {}, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/webhook/delete`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  callBotApiMethod(
    botId: string,
    payload: { method: string; payload: Record<string, unknown> },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/api/send`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  updateAiConfig(
    botId: string,
    payload: {
      enabled: boolean;
      provider: 'gemini' | 'groq' | 'cloudflare_ai';
      modelName: string;
      persona: string;
      systemInstructions: string;
      replyLanguage: string;
      conversationMemoryEnabled: boolean;
      maxDailyMessages: number;
      rateLimitPerMin: number;
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/ai-config`, {
      method: 'PUT',
      adminToken,
      body: payload,
    });
  },

  developBotViaChat(botId: string, instruction: string, adminToken?: string | null) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/develop`, {
      method: 'POST',
      adminToken,
      body: { instruction },
    });
  },

  decideBotDevelopment(
    botId: string,
    taskId: string,
    decision: 'approve' | 'reject_rollback',
    adminToken?: string | null
  ) {
    return tgFetch<any>(
      `/api/telegram/bots/${encodeURIComponent(botId)}/develop/${encodeURIComponent(taskId)}/decision`,
      {
        method: 'POST',
        adminToken,
        body: { decision },
      }
    );
  },

  createMiniApp(
    payload: {
      name: string;
      kind: MiniAppKind;
      botId?: string;
      description?: string;
      publicUrl?: string;
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>('/api/telegram/factory/create-miniapp', {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  updateMiniApp(
    appId: string,
    payload: { publicUrl?: string; botId?: string | null },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/mini-apps/${encodeURIComponent(appId)}`, {
      method: 'PATCH',
      adminToken,
      body: payload,
    });
  },

  verifyMiniAppInitData(
    appId: string,
    payload: { initData: string; botId?: string; maxAgeSeconds?: number }
  ) {
    return tgFetch<any>(`/api/telegram/mini-apps/${encodeURIComponent(appId)}/auth/verify`, {
      method: 'POST',
      body: payload,
    });
  },

  createMiniAppOrder(
    appId: string,
    sessionToken: string,
    payload: { title: string; amount?: number }
  ) {
    return tgFetch<any>(`/api/telegram/mini-apps/${encodeURIComponent(appId)}/orders`, {
      method: 'POST',
      adminToken: sessionToken,
      body: payload,
    });
  },

  scheduleGroupBroadcast(
    botId: string,
    payload: { chatId: string; messageText: string; scheduleAtMs?: number; approveNow?: boolean },
    adminToken?: string | null
  ) {
    return tgFetch<any>(`/api/telegram/bots/${encodeURIComponent(botId)}/groups/schedule-broadcast`, {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  decideBroadcast(
    botId: string,
    broadcastId: string,
    payload: { decision: 'approve' | 'cancel'; sendNow?: boolean },
    adminToken?: string | null
  ) {
    return tgFetch<any>(
      `/api/telegram/bots/${encodeURIComponent(botId)}/groups/broadcasts/${encodeURIComponent(broadcastId)}/decision`,
      {
        method: 'POST',
        adminToken,
        body: payload,
      }
    );
  },

  saveGroupTemplates(
    botId: string,
    chatId: string,
    payload: {
      title?: string;
      chatType?: string;
      approvedForBroadcast?: boolean;
      templates: string[];
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>(
      `/api/telegram/bots/${encodeURIComponent(botId)}/groups/${encodeURIComponent(chatId)}/templates`,
      {
        method: 'PUT',
        adminToken,
        body: payload,
      }
    );
  },

  linkAutomation(
    payload: { botId?: string; name?: string; eventTrigger?: string; projectId?: string },
    adminToken?: string | null
  ) {
    return tgFetch<any>('/api/telegram/automations/link', {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  runTestingSuite(botId: string, adminToken?: string | null) {
    return tgFetch<any>('/api/telegram/testing/run', {
      method: 'POST',
      adminToken,
      body: { botId },
    });
  },

  simulateTestingUpdate(
    payload: {
      botId: string;
      scenario: 'message' | 'callback_query' | 'photo' | 'document' | 'dangerous_command';
      text?: string;
      callbackData?: string;
      senderId?: string;
    },
    adminToken?: string | null
  ) {
    return tgFetch<any>('/api/telegram/testing/simulate', {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  revokeMiniAppSessions(
    payload: { botId?: string; miniAppId?: string } = {},
    adminToken?: string | null
  ) {
    return tgFetch<any>('/api/telegram/security/revoke-miniapp-sessions', {
      method: 'POST',
      adminToken,
      body: payload,
    });
  },

  getGatewaysLiveStatus(adminToken?: string | null) {
    return tgFetch<TelegramGatewaysReportResponse>('/api/telegram/gateways/live-status', {
      adminToken,
    });
  },

  verifyAllGateways(probeOnline = true, adminToken?: string | null) {
    return tgFetch<TelegramGatewaysReportResponse>('/api/telegram/gateways/verify-all', {
      method: 'POST',
      adminToken,
      body: { probeOnline },
    });
  },

  triggerKillAll(adminToken?: string | null) {
    return tgFetch<any>('/api/telegram/security/kill-all', {
      method: 'POST',
      adminToken,
      body: {},
    });
  },
};
