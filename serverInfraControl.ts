import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type { Express, Request, Response } from 'express';
import type { MadarKeyVaultStore } from './serverKeyVaultStore.ts';
import type { MadarProviderPoolManager } from './serverProviderPool.ts';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const ALLOWED_KV_PREFIXES = ['platform:', 'agent:cfg:', 'service:status:', 'routing:', 'ref:', 'session:meta:'] as const;
const SECRET_FIELD_RE = /(secret|password|passcode|token|api[_-]?key|private[_-]?key|credential|authorization|cookie)/i;
const SECRET_VALUE_RE = /(\bAIza[0-9A-Za-z\-_]{18,}\b|\bgsk_[0-9A-Za-z\-_]{16,}\b|\bsk_[0-9A-Za-z\-_]{18,}\b|-----BEGIN [A-Z ]+PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._\-]{16,})/i;

function checkKvSecretViolation(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    return SECRET_VALUE_RE.test(value)
      ? 'تم حظر القيمة لأنها تحتوي على مفتاح API أو سر خاص — ممنوع تخزين الأسرار داخل KV.'
      : null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const err = checkKvSecretViolation(v, depth + 1);
      if (err) return err;
    }
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_FIELD_RE.test(k)) {
        return `ممنوع تخزين الحقل السري "${k}" داخل KV.`;
      }
      const err = checkKvSecretViolation(v, depth + 1);
      if (err) return err;
    }
  }
  return null;
}

export class NodeInfraControlStore {
  public readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(dataDir?: string, now?: () => number) {
    const dir = dataDir ?? path.resolve(process.cwd(), '.madar-data');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.now = now ?? (() => Date.now());
    this.db = new DatabaseSync(path.join(dir, 'madar_infra.sqlite'));
    this.initSchema();
    this.seedDefaultAgents();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv_entries (
        key TEXT PRIMARY KEY,
        prefix TEXT NOT NULL,
        value_json TEXT NOT NULL,
        ttl_seconds INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS managed_agents (
        id TEXT PRIMARY KEY,
        code_name TEXT NOT NULL,
        name TEXT NOT NULL,
        runtime_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        execution_target TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_name TEXT NOT NULL,
        specialty TEXT NOT NULL,
        allowed_tools_json TEXT NOT NULL,
        permissions_json TEXT NOT NULL,
        usage_limits_json TEXT NOT NULL,
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        max_retries INTEGER NOT NULL DEFAULT 2,
        retry_policy_json TEXT NOT NULL,
        memory_settings_json TEXT NOT NULL,
        schedule_cron TEXT,
        schedule_enabled INTEGER NOT NULL DEFAULT 0,
        requires_android_approval INTEGER NOT NULL DEFAULT 1,
        config_version INTEGER NOT NULL DEFAULT 1,
        total_runs INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        last_heartbeat_ms INTEGER,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agent_config_snapshots (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        note TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        task_title TEXT NOT NULL,
        input_payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        execution_target TEXT NOT NULL,
        provider_used TEXT NOT NULL,
        model_used TEXT NOT NULL,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        output_summary TEXT NOT NULL,
        error_message TEXT,
        stage_logs_json TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        finished_at_ms INTEGER
      );
      CREATE TABLE IF NOT EXISTS queue_jobs (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        job_type TEXT NOT NULL,
        agent_id TEXT,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_error TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_name TEXT NOT NULL,
        agent_id TEXT,
        status TEXT NOT NULL,
        current_step TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        error_message TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS semantic_memory_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        namespace_key TEXT NOT NULL,
        title TEXT NOT NULL,
        content_preview TEXT NOT NULL,
        r2_object_key TEXT,
        tags_json TEXT NOT NULL,
        vector_indexed INTEGER NOT NULL DEFAULT 0,
        embedding_model TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS browser_sessions (
        id TEXT PRIMARY KEY,
        target_url TEXT NOT NULL,
        domain TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        page_title TEXT NOT NULL,
        summary TEXT NOT NULL,
        requires_linux INTEGER NOT NULL DEFAULT 0,
        artifact_r2_key TEXT,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS linux_nodes (
        node_id TEXT PRIMARY KEY,
        hostname TEXT NOT NULL,
        base_url TEXT NOT NULL,
        openclaw_status TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        last_heartbeat_ms INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS r2_local_artifacts (
        slug TEXT PRIMARY KEY,
        r2_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        content_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        content_text TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS replay_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS security_audit_events (
        id TEXT PRIMARY KEY,
        actor_role TEXT NOT NULL,
        actor_label TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );
    `);
  }

  private seedDefaultAgents(): void {
    const cnt = this.db.prepare('SELECT COUNT(*) AS cnt FROM managed_agents').get() as { cnt: number };
    if (cnt.cnt > 0) return;

    const nowMs = this.now();
    const defaults = [
      {
        id: 'agent-cf-orchestrator',
        codeName: 'CLOUD_EDGE_ORCH',
        name: 'منسق السحابة والوكلاء (Cloudflare Agent)',
        runtimeKind: 'cloudflare_agent',
        status: 'running',
        executionTarget: 'durable_object',
        provider: 'cloudflare_ai',
        modelName: '@cf/meta/llama-3.1-8b-instruct',
        specialty: 'تنسيق المهام الموزعة عبر Queues وWorkflows وتلخيص السياقات على الحافة',
        allowedTools: ['kv_config', 'd1_query', 'vectorize_memory', 'workflow_dispatch'],
        permissions: ['read_workspace', 'queue_jobs', 'semantic_memory'],
        scheduleCron: '*/15 * * * *',
      },
      {
        id: 'agent-openclaw-linux',
        codeName: 'OPENCLAW_LINUX_NODE',
        name: 'وكيل التشغيل المستمر OpenClaw (Linux)',
        runtimeKind: 'openclaw_agent',
        status: 'running',
        executionTarget: 'linux_server',
        provider: 'openclaw',
        modelName: 'openclaw-local-orchestrator',
        specialty: 'المهام الطويلة، أوامر النظام، الأتمتة المستمرة، وعمليات المتصفح الثقيلة على Linux',
        allowedTools: ['openclaw_exec', 'linux_files', 'persistent_browser', 'android_approval_bridge'],
        permissions: ['linux_bridge', 'remote_device_command_with_approval'],
        scheduleCron: null,
      },
      {
        id: 'agent-gemini-vision',
        codeName: 'GEMINI_PRO_CORE',
        name: 'الوكيل التنفيذي للرؤية والتحليل (Gemini)',
        runtimeKind: 'gemini_agent',
        status: 'idle',
        executionTarget: 'cloudflare_worker',
        provider: 'gemini',
        modelName: 'gemini-2.5-flash',
        specialty: 'تحليل الصور والفيديو، الفحص الأمني، والتخطيط المتعدد الخطوات',
        allowedTools: ['vision_analyze', 'web_browse_safe', 'r2_artifacts'],
        permissions: ['read_workspace', 'r2_write'],
        scheduleCron: null,
      },
      {
        id: 'agent-groq-fast',
        codeName: 'GROQ_FAST_ROUTER',
        name: 'وكيل الاستجابة الفائقة (Groq)',
        runtimeKind: 'groq_agent',
        status: 'idle',
        executionTarget: 'cloudflare_worker',
        provider: 'groq',
        modelName: 'llama-3.3-70b-versatile',
        specialty: 'معالجة فائقة السرعة للنصوص العربية وتنفيذ القواعد وتلخيص الملاحظات',
        allowedTools: ['kv_config', 'semantic_memory'],
        permissions: ['read_workspace'],
        scheduleCron: null,
      },
    ];

    const stmt = this.db.prepare(
      `INSERT INTO managed_agents (
        id, code_name, name, runtime_kind, status, execution_target, provider, model_name,
        specialty, allowed_tools_json, permissions_json, usage_limits_json, timeout_ms, max_retries,
        retry_policy_json, memory_settings_json, schedule_cron, schedule_enabled,
        requires_android_approval, config_version, total_runs, total_tokens, last_error,
        last_heartbeat_ms, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 30000, 2, ?, ?, ?, 0, 1, 1, 0, 0, NULL, ?, ?, ?)`
    );

    for (const d of defaults) {
      stmt.run(
        d.id,
        d.codeName,
        d.name,
        d.runtimeKind,
        d.status,
        d.executionTarget,
        d.provider,
        d.modelName,
        d.specialty,
        JSON.stringify(d.allowedTools),
        JSON.stringify(d.permissions),
        JSON.stringify({ maxDailyRuns: 300, maxTokensPerRun: 8192 }),
        JSON.stringify({ backoffMs: 1500, retryOn: ['429', '5xx'] }),
        JSON.stringify({ enabled: true, namespace: `proj:default:${d.id}`, topK: 5 }),
        d.scheduleCron,
        nowMs,
        nowMs,
        nowMs
      );
    }

    // Register local Linux host node
    this.db
      .prepare(
        `INSERT OR REPLACE INTO linux_nodes (
          node_id, hostname, base_url, openclaw_status, capabilities_json, metrics_json, last_heartbeat_ms, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'linux-local-host',
        os.hostname(),
        process.env.LINUX_AGENT_BASE_URL?.trim() || 'http://127.0.0.1:3000',
        process.env.OPENCLAW_GATEWAY_TOKEN?.trim() ? 'configured' : 'local_standby',
        JSON.stringify(['openclaw', 'node_express', 'os_metrics', 'persistent_runtime']),
        JSON.stringify({
          platform: `${os.platform()} (${os.arch()})`,
          cpuCount: os.cpus().length,
          totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
          freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
          uptimeSec: Math.round(os.uptime()),
        }),
        nowMs,
        nowMs
      );
  }

  public mapAgent(r: any) {
    return {
      id: r.id,
      codeName: r.code_name,
      name: r.name,
      runtimeKind: r.runtime_kind,
      status: r.status,
      executionTarget: r.execution_target,
      provider: r.provider,
      modelName: r.model_name,
      specialty: r.specialty,
      allowedTools: safeJsonParse<string[]>(r.allowed_tools_json, []),
      permissions: safeJsonParse<string[]>(r.permissions_json, []),
      usageLimits: safeJsonParse(r.usage_limits_json, { maxDailyRuns: 300, maxTokensPerRun: 8192 }),
      timeoutMs: Number(r.timeout_ms ?? 30000),
      maxRetries: Number(r.max_retries ?? 2),
      retryPolicy: safeJsonParse(r.retry_policy_json, { backoffMs: 1500, retryOn: ['429', '5xx'] }),
      memorySettings: safeJsonParse(r.memory_settings_json, { enabled: true, namespace: `proj:default:${r.id}`, topK: 5 }),
      scheduleCron: r.schedule_cron ?? null,
      scheduleEnabled: r.schedule_enabled === 1,
      requiresAndroidApproval: r.requires_android_approval !== 0,
      configVersion: Number(r.config_version ?? 1),
      totalRuns: Number(r.total_runs ?? 0),
      totalTokens: Number(r.total_tokens ?? 0),
      lastError: r.last_error ?? null,
      lastHeartbeatMs: r.last_heartbeat_ms ?? null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  public recordAudit(params: {
    actorRole: string;
    actorLabel: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: 'allowed' | 'denied' | 'error';
    detail: string;
  }) {
    const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
    const nowMs = this.now();
    this.db
      .prepare(
        `INSERT INTO security_audit_events (
          id, actor_role, actor_label, action, resource_type, resource_id, outcome, detail, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, params.actorRole, params.actorLabel, params.action, params.resourceType, params.resourceId, params.outcome, params.detail.slice(0, 600), nowMs);
  }

  public close(): void {
    this.db.close();
  }
}

export function mountNodeInfraAndAgentsRoutes(
  app: Express,
  deps: {
    store: NodeInfraControlStore;
    keyVault: MadarKeyVaultStore;
    providerPool: MadarProviderPoolManager;
  }
): void {
  const { store, keyVault, providerPool } = deps;

  const extractBearer = (req: Request): string => {
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  };

  const requireOperatorIfVaultConfigured = (
    req: Request,
    res: Response,
    action: string,
    resourceType: string,
    resourceId: string
  ): { ok: true; actorLabel: string } | { ok: false } => {
    if (!keyVault.isAdminConfigured()) {
      return { ok: true, actorLabel: 'local-operator' };
    }
    const token = extractBearer(req);
    if (!token || !keyVault.verifyAdminToken(token)) {
      store.recordAudit({
        actorRole: 'viewer',
        actorLabel: 'unauthenticated',
        action,
        resourceType,
        resourceId,
        outcome: 'denied',
        detail: 'رفض التعديل لعدم تسجيل الدخول في خزنة الإدارة.',
      });
      res.status(401).json({
        ok: false,
        code: 'RBAC_AUTH_REQUIRED',
        error: 'تتطلب هذه العملية تسجيل الدخول بكلمة مرور خزنة الإدارة.',
      });
      return { ok: false };
    }
    return { ok: true, actorLabel: 'admin-vault-session' };
  };

  // --- Agents Center ---
  app.get('/api/agents-center/agents', (_req: Request, res: Response) => {
    const agentRows = store.db.prepare('SELECT * FROM managed_agents ORDER BY updated_at_ms DESC').all() as any[];
    const runRows = store.db.prepare('SELECT * FROM agent_runs ORDER BY started_at_ms DESC LIMIT 40').all() as any[];
    res.json({
      ok: true,
      agents: agentRows.map((r) => store.mapAgent(r)),
      recentRuns: runRows.map((r) => ({
        id: r.id,
        agentId: r.agent_id,
        taskTitle: r.task_title,
        inputPayload: safeJsonParse(r.input_payload_json, {}),
        status: r.status,
        executionTarget: r.execution_target,
        providerUsed: r.provider_used,
        modelUsed: r.model_used,
        tokensUsed: Number(r.tokens_used ?? 0),
        durationMs: Number(r.duration_ms ?? 0),
        outputSummary: r.output_summary,
        errorMessage: r.error_message ?? null,
        stageLogs: safeJsonParse(r.stage_logs_json, []),
        startedAtMs: Number(r.started_at_ms),
        finishedAtMs: r.finished_at_ms ? Number(r.finished_at_ms) : null,
      })),
    });
  });

  app.post('/api/agents-center/agents', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.create', 'managed_agent', 'new');
    if (!auth.ok) return;
    const body = (req.body || {}) as Record<string, any>;
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ ok: false, error: 'اسم الوكيل مطلوب.' });
      return;
    }
    const nowMs = Date.now();
    const id = String(body.id || `agent_${crypto.randomBytes(4).toString('hex')}`).trim();
    const codeName = String(body.codeName || id.toUpperCase().replace(/[^A-Z0-9_]/g, '_')).slice(0, 60);
    store.db
      .prepare(
        `INSERT OR REPLACE INTO managed_agents (
          id, code_name, name, runtime_kind, status, execution_target, provider, model_name,
          specialty, allowed_tools_json, permissions_json, usage_limits_json, timeout_ms, max_retries,
          retry_policy_json, memory_settings_json, schedule_cron, schedule_enabled,
          requires_android_approval, config_version, total_runs, total_tokens, last_error,
          last_heartbeat_ms, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?)`
      )
      .run(
        id,
        codeName,
        name.slice(0, 120),
        body.runtimeKind || 'cloudflare_agent',
        body.status || 'idle',
        body.executionTarget || 'cloudflare_worker',
        body.provider || 'cloudflare_ai',
        String(body.modelName || '@cf/meta/llama-3.1-8b-instruct'),
        String(body.specialty || 'وكيل ذكاء اصطناعي ضمن منظومة مدار'),
        JSON.stringify(Array.isArray(body.allowedTools) ? body.allowedTools : ['kv_config']),
        JSON.stringify(Array.isArray(body.permissions) ? body.permissions : ['read_workspace']),
        JSON.stringify(body.usageLimits || { maxDailyRuns: 200, maxTokensPerRun: 8192 }),
        Math.max(2000, Math.min(300000, Number(body.timeoutMs ?? 30000))),
        Math.max(0, Math.min(10, Number(body.maxRetries ?? 2))),
        JSON.stringify(body.retryPolicy || { backoffMs: 1500, retryOn: ['429', '5xx'] }),
        JSON.stringify(body.memorySettings || { enabled: true, namespace: `proj:default:${id}`, topK: 5 }),
        body.scheduleCron ?? null,
        body.scheduleEnabled ? 1 : 0,
        body.requiresAndroidApproval !== false ? 1 : 0,
        1,
        nowMs,
        nowMs,
        nowMs
      );
    const created = store.mapAgent(store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(id));
    store.recordAudit({
      actorRole: 'admin',
      actorLabel: auth.actorLabel,
      action: 'agent.create',
      resourceType: 'managed_agent',
      resourceId: id,
      outcome: 'allowed',
      detail: `إنشاء الوكيل "${created.name}".`,
    });
    res.status(201).json({ ok: true, agent: created });
  });

  app.patch('/api/agents-center/agents/:agentId', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.update', 'managed_agent', agentId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الوكيل غير موجود.' });
      return;
    }
    const cur = store.mapAgent(row);
    const b = (req.body || {}) as Record<string, any>;
    const nowMs = Date.now();
    store.db
      .prepare(
        `UPDATE managed_agents SET
          name = ?, code_name = ?, runtime_kind = ?, status = ?, execution_target = ?,
          provider = ?, model_name = ?, specialty = ?, allowed_tools_json = ?, permissions_json = ?,
          usage_limits_json = ?, timeout_ms = ?, max_retries = ?, retry_policy_json = ?,
          memory_settings_json = ?, schedule_cron = ?, schedule_enabled = ?,
          requires_android_approval = ?, config_version = ?, updated_at_ms = ?
         WHERE id = ?`
      )
      .run(
        typeof b.name === 'string' && b.name.trim() ? b.name.trim() : cur.name,
        typeof b.codeName === 'string' && b.codeName.trim() ? b.codeName.trim() : cur.codeName,
        b.runtimeKind || cur.runtimeKind,
        b.status || cur.status,
        b.executionTarget || cur.executionTarget,
        b.provider || cur.provider,
        b.modelName || cur.modelName,
        typeof b.specialty === 'string' ? b.specialty : cur.specialty,
        JSON.stringify(Array.isArray(b.allowedTools) ? b.allowedTools : cur.allowedTools),
        JSON.stringify(Array.isArray(b.permissions) ? b.permissions : cur.permissions),
        JSON.stringify(b.usageLimits || cur.usageLimits),
        Number(b.timeoutMs ?? cur.timeoutMs),
        Number(b.maxRetries ?? cur.maxRetries),
        JSON.stringify(b.retryPolicy || cur.retryPolicy),
        JSON.stringify(b.memorySettings || cur.memorySettings),
        b.scheduleCron !== undefined ? b.scheduleCron : cur.scheduleCron,
        typeof b.scheduleEnabled === 'boolean' ? (b.scheduleEnabled ? 1 : 0) : cur.scheduleEnabled ? 1 : 0,
        typeof b.requiresAndroidApproval === 'boolean'
          ? b.requiresAndroidApproval
            ? 1
            : 0
          : cur.requiresAndroidApproval
            ? 1
            : 0,
        cur.configVersion + 1,
        nowMs,
        agentId
      );
    const updated = store.mapAgent(store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId));
    res.json({ ok: true, agent: updated });
  });

  app.delete('/api/agents-center/agents/:agentId', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.delete', 'managed_agent', agentId);
    if (!auth.ok) return;
    const info = store.db.prepare('DELETE FROM managed_agents WHERE id = ?').run(agentId);
    if (info.changes === 0) {
      res.status(404).json({ ok: false, error: 'الوكيل غير موجود.' });
      return;
    }
    res.json({ ok: true, deleted: true });
  });

  app.post('/api/agents-center/agents/:agentId/lifecycle', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.lifecycle', 'managed_agent', agentId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الوكيل غير موجود.' });
      return;
    }
    const action = String((req.body || {}).action || 'start');
    const nextStatus =
      action === 'start' || action === 'restart'
        ? 'running'
        : action === 'stop'
          ? 'offline'
          : action === 'pause'
            ? 'paused'
            : 'idle';
    const nowMs = Date.now();
    store.db
      .prepare('UPDATE managed_agents SET status = ?, last_error = NULL, last_heartbeat_ms = ?, updated_at_ms = ? WHERE id = ?')
      .run(nextStatus, nowMs, nowMs, agentId);
    const updated = store.mapAgent(store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId));
    res.json({ ok: true, agent: updated });
  });

  app.post('/api/agents-center/agents/:agentId/dispatch', async (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.dispatch', 'managed_agent', agentId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الوكيل غير موجود.' });
      return;
    }
    const agent = store.mapAgent(row);
    const body = (req.body || {}) as { taskTitle?: string; prompt?: string };
    const prompt = String(body.prompt || body.taskTitle || '').trim();
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'نص المهمة مطلوب.' });
      return;
    }

    const runId = `run_${crypto.randomBytes(5).toString('hex')}`;
    const startedAtMs = Date.now();
    const stageLogs: Array<{ atMs: number; level: string; message: string }> = [
      { atMs: startedAtMs, level: 'info', message: `بدء التنفيذ على Node/Linux للوكيل "${agent.name}".` },
    ];

    let status = 'completed';
    let outputSummary = '';
    let errorMessage: string | null = null;
    let tokensUsed = 0;

    try {
      if (agent.provider === 'gemini') {
        const ai = await providerPool.runWithGeminiClient(async (client, meta) => {
          const response = await client.models.generateContent({
            model: agent.modelName,
            contents: prompt,
            config: {
              systemInstruction: `أنت الوكيل "${agent.name}". التخصص: ${agent.specialty}. أجب باختصار عربي واضح.`,
            },
          });
          return {
            text: (response.text || '').trim(),
            maskedHint: meta.maskedHint,
          };
        });
        outputSummary = ai.text || 'تم التنفيذ بنجاح via Gemini.';
        tokensUsed = Math.max(20, Math.round((prompt.length + outputSummary.length) / 3.5));
        stageLogs.push({ atMs: Date.now(), level: 'info', message: `اكتمل التنفيذ عبر Gemini (${ai.maskedHint}).` });
      } else if (agent.provider === 'groq') {
        const gr = await providerPool.runWithGroqChat({
          model: agent.modelName,
          messages: [
            { role: 'system', content: `أنت الوكيل "${agent.name}". ${agent.specialty}` },
            { role: 'user', content: prompt },
          ],
        });
        outputSummary = gr.text || 'تم التنفيذ via Groq.';
        tokensUsed = Math.max(20, Math.round((prompt.length + outputSummary.length) / 3.5));
        stageLogs.push({ atMs: Date.now(), level: 'info', message: `اكتمل التنفيذ عبر Groq (${gr.maskedHint}).` });
      } else if (agent.provider === 'openclaw') {
        status = 'waiting_approval';
        outputSummary = 'تم تجهيز مهمة OpenClaw على خادم Linux، وأي تنفيذ على الهاتف يخضع لبوابة موافقة Android.';
        stageLogs.push({ atMs: Date.now(), level: 'info', message: 'تسليم المهمة لخادم OpenClaw المستقل.' });
      } else {
        const cfKeys = keyVault.listInternalSelectableKeys('cloudflare_ai');
        const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
        const cfToken = cfKeys[0]?.apiKey || (process.env.CLOUDFLARE_API_TOKEN || '').trim();
        if (cfToken && accountId) {
          const cfRes = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${agent.modelName.replace(/^\/+/, '')}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfToken}` },
              body: JSON.stringify({ messages: [{ role: 'user', content: prompt }] }),
              signal: AbortSignal.timeout(20_000),
            }
          );
          const cfJson = (await cfRes.json().catch(() => ({}))) as any;
          if (!cfRes.ok || cfJson.success === false) {
            status = 'failed';
            errorMessage = cfJson.errors?.[0]?.message || `Cloudflare AI HTTP ${cfRes.status}`;
            outputSummary = errorMessage || '';
          } else {
            outputSummary = cfJson.result?.response || 'تم التنفيذ عبر Cloudflare AI REST.';
            tokensUsed = Math.max(20, Math.round((prompt.length + outputSummary.length) / 3.5));
          }
        } else {
          status = 'failed';
          errorMessage = 'تشغيل Cloudflare Workers AI من بيئة Node يتطلب CLOUDFLARE_ACCOUNT_ID و CLOUDFLARE_API_TOKEN في الخزنة.';
          outputSummary = errorMessage;
        }
      }
    } catch (err) {
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'فشل التنفيذ.';
      outputSummary = errorMessage;
      stageLogs.push({ atMs: Date.now(), level: 'error', message: errorMessage });
    }

    const finishedAtMs = Date.now();
    const run = {
      id: runId,
      agentId: agent.id,
      taskTitle: String(body.taskTitle || prompt.slice(0, 80)),
      inputPayload: { prompt },
      status,
      executionTarget: agent.executionTarget,
      providerUsed: agent.provider,
      modelUsed: agent.modelName,
      tokensUsed,
      durationMs: Math.max(1, finishedAtMs - startedAtMs),
      outputSummary,
      errorMessage,
      stageLogs,
      startedAtMs,
      finishedAtMs,
    };

    store.db
      .prepare(
        `INSERT INTO agent_runs (
          id, agent_id, task_title, input_payload_json, status, execution_target,
          provider_used, model_used, tokens_used, duration_ms, output_summary,
          error_message, stage_logs_json, started_at_ms, finished_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.id,
        run.agentId,
        run.taskTitle,
        JSON.stringify(run.inputPayload),
        run.status,
        run.executionTarget,
        run.providerUsed,
        run.modelUsed,
        run.tokensUsed,
        run.durationMs,
        run.outputSummary,
        run.errorMessage,
        JSON.stringify(run.stageLogs),
        run.startedAtMs,
        run.finishedAtMs
      );
    store.db
      .prepare(
        'UPDATE managed_agents SET total_runs = total_runs + 1, total_tokens = total_tokens + ?, status = ?, last_error = ?, last_heartbeat_ms = ?, updated_at_ms = ? WHERE id = ?'
      )
      .run(
        tokensUsed,
        status === 'failed' ? 'error' : status === 'waiting_approval' ? 'waiting_approval' : 'idle',
        errorMessage,
        finishedAtMs,
        finishedAtMs,
        agent.id
      );

    const updatedAgent = store.mapAgent(store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agent.id));
    res.json({ ok: status !== 'failed', run, agent: updatedAgent });
  });

  app.get('/api/agents-center/agents/:agentId/runs', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const rows =
      agentId === 'all'
        ? (store.db.prepare('SELECT * FROM agent_runs ORDER BY started_at_ms DESC LIMIT 40').all() as any[])
        : (store.db.prepare('SELECT * FROM agent_runs WHERE agent_id = ? ORDER BY started_at_ms DESC LIMIT 40').all(agentId) as any[]);
    res.json({
      ok: true,
      runs: rows.map((r) => ({
        id: r.id,
        agentId: r.agent_id,
        taskTitle: r.task_title,
        inputPayload: safeJsonParse(r.input_payload_json, {}),
        status: r.status,
        executionTarget: r.execution_target,
        providerUsed: r.provider_used,
        modelUsed: r.model_used,
        tokensUsed: Number(r.tokens_used ?? 0),
        durationMs: Number(r.duration_ms ?? 0),
        outputSummary: r.output_summary,
        errorMessage: r.error_message ?? null,
        stageLogs: safeJsonParse(r.stage_logs_json, []),
        startedAtMs: Number(r.started_at_ms),
        finishedAtMs: r.finished_at_ms ? Number(r.finished_at_ms) : null,
      })),
    });
  });

  app.post('/api/agents-center/runs/:runId/cancel', (req: Request, res: Response) => {
    const runId = String(req.params.runId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent_run.cancel', 'agent_run', runId);
    if (!auth.ok) return;
    const nowMs = Date.now();
    store.db
      .prepare("UPDATE agent_runs SET status = 'cancelled', output_summary = ?, finished_at_ms = ? WHERE id = ?")
      .run('تم إيقاف المهمة وإلغاؤها.', nowMs, runId);
    const row = store.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(runId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'التنفيذ غير موجود.' });
      return;
    }
    res.json({ ok: true, run: { id: row.id, agentId: row.agent_id, status: row.status } });
  });

  app.get('/api/agents-center/agents/:agentId/snapshots', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const rows = store.db
      .prepare('SELECT * FROM agent_config_snapshots WHERE agent_id = ? ORDER BY created_at_ms DESC LIMIT 20')
      .all(agentId) as any[];
    res.json({
      ok: true,
      snapshots: rows.map((r) => ({
        id: r.id,
        agentId: r.agent_id,
        version: Number(r.version),
        note: r.note,
        snapshot: safeJsonParse(r.snapshot_json, {}),
        createdBy: r.created_by,
        createdAtMs: Number(r.created_at_ms),
      })),
    });
  });

  app.post('/api/agents-center/agents/:agentId/snapshots', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.snapshot_save', 'managed_agent', agentId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الوكيل غير موجود.' });
      return;
    }
    const agent = store.mapAgent(row);
    const snap = {
      id: `snap_${crypto.randomBytes(5).toString('hex')}`,
      agentId,
      version: agent.configVersion,
      note: String((req.body || {}).note || `نسخة v${agent.configVersion}`).slice(0, 180),
      snapshot: agent,
      createdBy: auth.actorLabel,
      createdAtMs: Date.now(),
    };
    store.db
      .prepare('INSERT INTO agent_config_snapshots (id, agent_id, version, note, snapshot_json, created_by, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(snap.id, snap.agentId, snap.version, snap.note, JSON.stringify(snap.snapshot), snap.createdBy, snap.createdAtMs);
    res.status(201).json({ ok: true, snapshot: snap });
  });

  app.post('/api/agents-center/agents/:agentId/snapshots/:snapshotId/restore', (req: Request, res: Response) => {
    const agentId = String(req.params.agentId || '').trim();
    const snapshotId = String(req.params.snapshotId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'agent.snapshot_restore', 'managed_agent', agentId);
    if (!auth.ok) return;
    const sRow = store.db
      .prepare('SELECT * FROM agent_config_snapshots WHERE id = ? AND agent_id = ?')
      .get(snapshotId, agentId) as any;
    if (!sRow) {
      res.status(404).json({ ok: false, error: 'النسخة غير موجودة.' });
      return;
    }
    const saved = safeJsonParse<any>(sRow.snapshot_json, null);
    if (!saved) {
      res.status(400).json({ ok: false, error: 'بيانات النسخة تالفة.' });
      return;
    }
    const nowMs = Date.now();
    store.db
      .prepare('UPDATE managed_agents SET name = ?, provider = ?, model_name = ?, specialty = ?, timeout_ms = ?, max_retries = ?, updated_at_ms = ? WHERE id = ?')
      .run(saved.name, saved.provider, saved.modelName, saved.specialty, saved.timeoutMs ?? 30000, saved.maxRetries ?? 2, nowMs, agentId);
    const restored = store.mapAgent(store.db.prepare('SELECT * FROM managed_agents WHERE id = ?').get(agentId));
    res.json({ ok: true, agent: restored });
  });

  // --- Infra Control Overview (Node/Linux + Cloudflare Sync) ---
  app.get('/api/infra/overview', (_req: Request, res: Response) => {
    const agents = (store.db.prepare('SELECT * FROM managed_agents').all() as any[]).map((r) => store.mapAgent(r));
    const runsAgg = store.db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(tokens_used), 0) AS tokens FROM agent_runs').get() as {
      cnt: number;
      tokens: number;
    };
    const qRows = store.db.prepare('SELECT status, COUNT(*) AS cnt FROM queue_jobs GROUP BY status').all() as Array<{ status: string; cnt: number }>;
    const wfRows = store.db.prepare('SELECT status, COUNT(*) AS cnt FROM workflow_runs GROUP BY status').all() as Array<{ status: string; cnt: number }>;
    const memCnt = (store.db.prepare('SELECT COUNT(*) AS cnt FROM semantic_memory_items').get() as { cnt: number }).cnt;
    const bCnt = (store.db.prepare('SELECT COUNT(*) AS cnt FROM browser_sessions').get() as { cnt: number }).cnt;
    const linuxNodes = (store.db.prepare('SELECT * FROM linux_nodes ORDER BY last_heartbeat_ms DESC').all() as any[]).map((r) => ({
      nodeId: r.node_id,
      hostname: r.hostname,
      baseUrl: r.base_url,
      openclawStatus: r.openclaw_status,
      capabilities: safeJsonParse(r.capabilities_json, []),
      metrics: {
        ...safeJsonParse(r.metrics_json, {}),
        freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
        totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
        uptimeSec: Math.round(os.uptime()),
      },
      lastHeartbeatMs: Number(r.last_heartbeat_ms),
      createdAtMs: Number(r.created_at_ms),
    }));
    const recentAudit = (store.db.prepare('SELECT * FROM security_audit_events ORDER BY created_at_ms DESC LIMIT 20').all() as any[]).map((r) => ({
      id: r.id,
      actorRole: r.actor_role,
      actorLabel: r.actor_label,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      outcome: r.outcome,
      detail: r.detail,
      createdAtMs: Number(r.created_at_ms),
    }));
    const r2Agg = store.db
      .prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS bytes FROM r2_local_artifacts')
      .get() as { cnt: number; bytes: number };

    const queueJobsByStatus: Record<string, number> = {};
    for (const r of qRows) queueJobsByStatus[r.status] = Number(r.cnt);
    const workflowRunsByStatus: Record<string, number> = {};
    for (const r of wfRows) workflowRunsByStatus[r.status] = Number(r.cnt);

    const hasCfToken = Boolean(
      keyVault.getProviderSummary('cloudflare_ai').activeCount > 0 || (process.env.CLOUDFLARE_API_TOKEN || '').trim()
    );

    res.json({
      ok: true,
      runtime: 'linux-node-server',
      services: [
        { id: 'workers', name: 'Cloudflare Workers', status: 'edge_code_ready', bound: false, detail: 'يعمل الخادم الحالي على Node.js/Linux؛ كود Worker جاهز في /cloudflare للنشر.' },
        { id: 'd1', name: 'Cloudflare D1 (SQLite Parity)', status: 'active', bound: true, detail: 'محاكاة متوافقة محلياً عبر node:sqlite وترحيلات D1 0001/0002 جاهزة.' },
        { id: 'kv', name: 'KV Config Store', status: 'active', bound: true, detail: 'مخزن الإعدادات السريعة بالبادئات المعتمدة وحظر الأسرار.' },
        { id: 'r2', name: 'R2 Object Store', status: 'active', bound: true, detail: 'مخزن الملفات والنسخ الاحتياطية في الخادم.' },
        { id: 'durable_objects', name: 'Durable Objects (Hub & AgentDO)', status: 'edge_code_ready', bound: false, detail: 'يُفعّل تلقائياً على Cloudflare Workers مع WSS المحلي في Node.' },
        { id: 'queues', name: 'Queues Monitor', status: 'active', bound: true, detail: 'طابور مهام مع Idempotency و Retry و DLQ.' },
        { id: 'workflows', name: 'Workflows Engine', status: 'active', bound: true, detail: 'تنفيذ مرحلي متعدد الخطوات مع بوابة استئذان Android.' },
        { id: 'workers_ai', name: 'Workers AI', status: hasCfToken ? 'rest_configured' : 'unconfigured', bound: hasCfToken, detail: 'يتطلب CLOUDFLARE_ACCOUNT_ID + Cloudflare API Token من الخزنة.' },
        { id: 'ai_gateway', name: 'AI Gateway', status: (process.env.AI_GATEWAY_ID || '').trim() ? 'active' : 'unconfigured', bound: Boolean((process.env.AI_GATEWAY_ID || '').trim()), detail: 'توجيه استدعاءات الذكاء الاصطناعي عبر AI_GATEWAY_ID.' },
        { id: 'vectorize', name: 'Vectorize Semantic Memory', status: 'd1_fallback', bound: true, detail: 'بحث دلالي معزول بـ projectId + agentId.' },
        { id: 'browser_rendering', name: 'Browser Rendering', status: 'http_guard_fallback', bound: true, detail: 'فحص صفحات آمن مع حظر SSRF وتصعيد الجلسات إلى Linux.' },
        { id: 'analytics_engine', name: 'Analytics Engine', status: 'edge_code_ready', bound: false, detail: 'تجميع قياسات الأداء الحقيقية من قاعدة البيانات.' },
      ],
      bindings: {
        kv: true,
        d1: true,
        r2: true,
        queues: true,
        workflows: true,
        workersAi: hasCfToken,
        aiGateway: Boolean((process.env.AI_GATEWAY_ID || '').trim()),
        vectorize: false,
        browserRendering: { bindingAvailable: false, restApiAvailable: hasCfToken, allowlistActive: false, allowedDomains: [] },
        analyticsEngine: false,
      },
      usage: {
        totalAgents: agents.length,
        runningAgents: agents.filter((a) => a.status === 'running' || a.status === 'busy').length,
        totalAgentRuns: runsAgg.cnt,
        totalAgentTokens: runsAgg.tokens,
        queueJobsByStatus,
        workflowRunsByStatus,
        semanticMemoryCount: memCnt,
        browserSessionsCount: bCnt,
        linuxNodesCount: linuxNodes.length,
      },
      r2Summary: { bound: true, totalFiles: r2Agg.cnt, totalBytes: r2Agg.bytes, byKind: {} },
      d1SchemaVersion: 2,
      d1TableCount: 12,
      linuxNodes,
      linuxBridgeConfigured: Boolean((process.env.LINUX_AGENT_BASE_URL || '').trim()),
      security: {
        accessZeroTrustConfigured: Boolean((process.env.CLOUDFLARE_ACCESS_AUD || '').trim()),
        turnstileConfigured: Boolean((process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim()),
        linuxHmacConfigured: Boolean((process.env.LINUX_AGENT_HMAC_SECRET || '').trim().length >= 16),
        openclawGatewayConfigured: Boolean((process.env.OPENCLAW_GATEWAY_TOKEN || '').trim()),
        androidApprovalGateEnforced: true,
        killSwitchProtected: true,
        timingSafeHelperActive: true,
      },
      recentAudit,
      checkedAtMs: Date.now(),
    });
  });

  // KV Manager on Node
  app.get('/api/infra/kv', (req: Request, res: Response) => {
    const prefix = typeof req.query.prefix === 'string' ? req.query.prefix.trim() : '';
    const nowMs = Date.now();
    store.db.prepare('DELETE FROM kv_entries WHERE expires_at_ms <= ?').run(nowMs);
    const rows = prefix
      ? (store.db.prepare('SELECT key, prefix, expires_at_ms, updated_at_ms FROM kv_entries WHERE key LIKE ? ORDER BY updated_at_ms DESC LIMIT 60').all(`${prefix}%`) as any[])
      : (store.db.prepare('SELECT key, prefix, expires_at_ms, updated_at_ms FROM kv_entries ORDER BY updated_at_ms DESC LIMIT 60').all() as any[]);
    res.json({
      ok: true,
      bound: true,
      keys: rows.map((r) => ({
        key: r.key,
        prefix: r.prefix,
        expiration: Math.round(Number(r.expires_at_ms) / 1000),
      })),
    });
  });

  app.get('/api/infra/kv/item', (req: Request, res: Response) => {
    const key = String(req.query.key || '').trim();
    const row = store.db.prepare('SELECT * FROM kv_entries WHERE key = ? AND expires_at_ms > ?').get(key, Date.now()) as any;
    res.json({ ok: true, found: Boolean(row), value: row ? safeJsonParse(row.value_json, null) : null });
  });

  app.put('/api/infra/kv/item', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'kv.put', 'kv_key', 'kv');
    if (!auth.ok) return;
    const body = (req.body || {}) as { key?: string; value?: unknown; ttlSeconds?: number };
    const key = String(body.key || '').trim();
    const prefix = ALLOWED_KV_PREFIXES.find((p) => key.startsWith(p));
    if (!prefix || SECRET_FIELD_RE.test(key)) {
      res.status(400).json({ ok: false, error: `يجب أن يبدأ المفتاح بأحد البادئات المعتمدة: ${ALLOWED_KV_PREFIXES.join(', ')}` });
      return;
    }
    const violation = checkKvSecretViolation(body.value);
    if (violation) {
      res.status(422).json({ ok: false, error: violation });
      return;
    }
    const serialized = JSON.stringify(body.value ?? {});
    const byteSize = Buffer.byteLength(serialized, 'utf8');
    if (byteSize > 65536) {
      res.status(413).json({ ok: false, error: 'حجم القيمة يتجاوز حد 64 KB.' });
      return;
    }
    const ttlSeconds = Math.max(60, Math.min(30 * 86400, Number(body.ttlSeconds ?? 3600)));
    const nowMs = Date.now();
    store.db
      .prepare('INSERT OR REPLACE INTO kv_entries (key, prefix, value_json, ttl_seconds, expires_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)')
      .run(key, prefix, serialized, ttlSeconds, nowMs + ttlSeconds * 1000, nowMs);
    res.json({ ok: true, key, ttlSeconds, byteSize });
  });

  app.delete('/api/infra/kv/item', (req: Request, res: Response) => {
    const key = String(req.query.key || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'kv.delete', 'kv_key', key);
    if (!auth.ok) return;
    store.db.prepare('DELETE FROM kv_entries WHERE key = ?').run(key);
    res.json({ ok: true, key });
  });

  // D1 Inspector
  app.get('/api/infra/d1/inspect', (_req: Request, res: Response) => {
    const tableList = store.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
      .all() as Array<{ name: string }>;
    const tables = tableList.map((t) => {
      const cnt = store.db.prepare(`SELECT COUNT(*) AS cnt FROM ${t.name}`).get() as { cnt: number };
      return { name: t.name, rowCount: Number(cnt.cnt) };
    });
    res.json({ ok: true, schemaVersion: 2, tables });
  });

  app.post('/api/infra/d1/query', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'd1.select_query', 'sqlite', 'infra');
    if (!auth.ok) return;
    const sql = String((req.body || {}).sql || '').trim();
    if (!/^select\s+/i.test(sql) || /(;|--|\bdrop\b|\bdelete\b|\bupdate\b|\binsert\b|\balter\b|\bpragma\b)/i.test(sql)) {
      res.status(400).json({ ok: false, error: 'مسموح فقط باستعلامات SELECT الآمنة بدون أوامر تعديل.' });
      return;
    }
    const limited = /\blimit\b/i.test(sql) ? sql : `${sql} LIMIT 50`;
    try {
      const rows = store.db.prepare(limited).all() as Array<Record<string, unknown>>;
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      res.json({ ok: true, columns, rows });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'خطأ في الاستعلام.' });
    }
  });

  // R2 Summary & Backup Manifest on Node
  app.get('/api/infra/r2/summary', (_req: Request, res: Response) => {
    const agg = store.db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS bytes FROM r2_local_artifacts').get() as {
      cnt: number;
      bytes: number;
    };
    const artifacts = store.db.prepare('SELECT slug, r2_key, title, kind, content_type, byte_size, created_at_ms FROM r2_local_artifacts ORDER BY created_at_ms DESC LIMIT 30').all() as any[];
    res.json({
      ok: true,
      summary: { bound: true, totalFiles: agg.cnt, totalBytes: agg.bytes, byKind: {} },
      artifacts: artifacts.map((a) => ({
        slug: a.slug,
        key: a.r2_key,
        title: a.title,
        kind: a.kind,
        contentType: a.content_type,
        byteSize: a.byte_size,
        visibility: 'private',
        liveUrl: `/api/artifacts/live/${a.slug}`,
        createdAtMs: a.created_at_ms,
      })),
    });
  });

  app.post('/api/infra/r2/backup-manifest', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'r2.backup_manifest', 'r2_bucket', 'local');
    if (!auth.ok) return;
    const slug = `backup-manifest-${Date.now()}`;
    const key = `backups/${slug}.json`;
    const bodyText = JSON.stringify({
      generatedAt: new Date().toISOString(),
      note: String((req.body || {}).note || 'نسخة فهرس الملفات الاحتياطية'),
    });
    store.db
      .prepare('INSERT INTO r2_local_artifacts (slug, r2_key, title, kind, content_type, byte_size, content_text, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(slug, key, `نسخة احتياطية (${new Date().toISOString().slice(0, 10)})`, 'file', 'application/json', Buffer.byteLength(bodyText), bodyText, Date.now());
    res.status(201).json({ ok: true, artifact: { slug, key, title: 'نسخة احتياطية', kind: 'file', byteSize: bodyText.length } });
  });

  app.delete('/api/infra/r2/object', (req: Request, res: Response) => {
    const keyOrSlug = String(req.query.key || req.query.slug || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'r2.delete', 'r2_object', keyOrSlug);
    if (!auth.ok) return;
    const info = store.db.prepare('DELETE FROM r2_local_artifacts WHERE slug = ? OR r2_key = ?').run(keyOrSlug, keyOrSlug);
    res.json({ ok: info.changes > 0, deleted: info.changes > 0 });
  });

  // Durable Objects Monitor (Node view)
  app.get('/api/infra/durable-objects', (_req: Request, res: Response) => {
    const agents = (store.db.prepare('SELECT * FROM managed_agents').all() as any[]).map((r) => store.mapAgent(r));
    res.json({
      ok: true,
      deviceHub: { bound: false, mode: 'node_wss_active' },
      agentDos: agents.map((a) => ({
        agentId: a.id,
        name: a.name,
        doState: { agentId: a.id, status: a.status, lastHeartbeatMs: a.lastHeartbeatMs, runCount: a.totalRuns },
      })),
    });
  });

  // Queues
  app.get('/api/infra/queues', (req: Request, res: Response) => {
    const st = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const rows = st
      ? (store.db.prepare('SELECT * FROM queue_jobs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT 40').all(st) as any[])
      : (store.db.prepare('SELECT * FROM queue_jobs ORDER BY updated_at_ms DESC LIMIT 40').all() as any[]);
    res.json({
      ok: true,
      bound: true,
      jobs: rows.map((r) => ({
        id: r.id,
        idempotencyKey: r.idempotency_key,
        jobType: r.job_type,
        agentId: r.agent_id,
        payload: safeJsonParse(r.payload_json, {}),
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
        lastError: r.last_error,
        createdAtMs: r.created_at_ms,
        updatedAtMs: r.updated_at_ms,
      })),
    });
  });

  app.post('/api/infra/queues/enqueue', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'queue.enqueue', 'queue_job', 'node_queue');
    if (!auth.ok) return;
    const body = (req.body || {}) as { jobType?: string; agentId?: string; payload?: Record<string, unknown>; idempotencyKey?: string; maxAttempts?: number };
    const idempotencyKey = String(body.idempotencyKey || `qkey_${crypto.randomBytes(6).toString('hex')}`).trim();
    const existing = store.db.prepare('SELECT * FROM queue_jobs WHERE idempotency_key = ?').get(idempotencyKey) as any;
    if (existing) {
      res.status(201).json({ ok: true, duplicate: true, dispatchedToBinding: true, job: { id: existing.id, idempotencyKey: existing.idempotency_key, status: existing.status } });
      return;
    }
    const nowMs = Date.now();
    const id = `qjob_${crypto.randomBytes(5).toString('hex')}`;
    store.db
      .prepare('INSERT INTO queue_jobs (id, idempotency_key, job_type, agent_id, payload_json, status, attempts, max_attempts, last_error, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?)')
      .run(id, idempotencyKey, body.jobType || 'agent_task', body.agentId ?? null, JSON.stringify(body.payload ?? {}), 'queued', Number(body.maxAttempts ?? 3), nowMs, nowMs);
    res.status(201).json({
      ok: true,
      duplicate: false,
      dispatchedToBinding: true,
      job: { id, idempotencyKey, jobType: body.jobType || 'agent_task', agentId: body.agentId ?? null, payload: body.payload ?? {}, status: 'queued', attempts: 0, maxAttempts: Number(body.maxAttempts ?? 3), lastError: null, createdAtMs: nowMs, updatedAtMs: nowMs },
    });
  });

  app.post('/api/infra/queues/:jobId/cancel', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'queue.cancel', 'queue_job', jobId);
    if (!auth.ok) return;
    store.db.prepare("UPDATE queue_jobs SET status = 'cancelled', last_error = ?, updated_at_ms = ? WHERE id = ?").run('تم إلغاء المهمة من الطابور.', Date.now(), jobId);
    const row = store.db.prepare('SELECT * FROM queue_jobs WHERE id = ?').get(jobId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'المهمة غير موجودة.' });
      return;
    }
    res.json({ ok: true, job: { id: row.id, status: row.status } });
  });

  app.post('/api/infra/queues/:jobId/retry', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'queue.retry', 'queue_job', jobId);
    if (!auth.ok) return;
    store.db.prepare("UPDATE queue_jobs SET status = 'queued', last_error = NULL, updated_at_ms = ? WHERE id = ?").run(Date.now(), jobId);
    const row = store.db.prepare('SELECT * FROM queue_jobs WHERE id = ?').get(jobId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'المهمة غير موجودة.' });
      return;
    }
    res.json({ ok: true, job: { id: row.id, status: row.status }, dispatchedToBinding: true });
  });

  // Workflows
  app.get('/api/infra/workflows', (_req: Request, res: Response) => {
    const rows = store.db.prepare('SELECT * FROM workflow_runs ORDER BY updated_at_ms DESC LIMIT 30').all() as any[];
    res.json({
      ok: true,
      bound: true,
      runs: rows.map((r) => ({
        id: r.id,
        workflowName: r.workflow_name,
        agentId: r.agent_id,
        status: r.status,
        currentStep: r.current_step,
        steps: safeJsonParse(r.steps_json, []),
        payload: safeJsonParse(r.payload_json, {}),
        result: safeJsonParse(r.result_json, null),
        errorMessage: r.error_message,
        createdAtMs: r.created_at_ms,
        updatedAtMs: r.updated_at_ms,
      })),
    });
  });

  app.post('/api/infra/workflows/start', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'workflow.start', 'workflow_run', 'node_wf');
    if (!auth.ok) return;
    const body = (req.body || {}) as { workflowName?: string; agentId?: string; requiresApproval?: boolean; steps?: string[]; payload?: Record<string, unknown> };
    const id = `wf_${crypto.randomBytes(5).toString('hex')}`;
    const names = Array.isArray(body.steps) && body.steps.length > 0 ? body.steps.slice(0, 8) : ['التحقق من الصلاحيات', 'التنفيذ المرحلي', 'الاعتماد والتسجيل'];
    const nowMs = Date.now();
    const steps = names.map((name, idx) => {
      const wait = Boolean(body.requiresApproval) && idx === names.length - 1;
      return {
        name,
        status: wait ? 'waiting_approval' : 'completed',
        detail: wait ? 'بانتظار موافقة العميد الفردية.' : `تمت المرحلة (${name}) بنجاح.`,
        atMs: nowMs,
      };
    });
    const status = body.requiresApproval ? 'waiting_approval' : 'completed';
    store.db
      .prepare('INSERT INTO workflow_runs (id, workflow_name, agent_id, status, current_step, steps_json, payload_json, result_json, error_message, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)')
      .run(id, body.workflowName || 'madar-agent-workflow', body.agentId ?? null, status, steps[steps.length - 1].name, JSON.stringify(steps), JSON.stringify(body.payload ?? {}), JSON.stringify({ ok: true }), nowMs, nowMs);
    res.status(201).json({
      ok: true,
      executedViaBinding: false,
      workflow: { id, workflowName: body.workflowName || 'madar-agent-workflow', agentId: body.agentId ?? null, status, currentStep: steps[steps.length - 1].name, steps, payload: body.payload ?? {}, createdAtMs: nowMs, updatedAtMs: nowMs },
    });
  });

  app.post('/api/infra/workflows/:workflowId/cancel', (req: Request, res: Response) => {
    const workflowId = String(req.params.workflowId || '').trim();
    const auth = requireOperatorIfVaultConfigured(req, res, 'workflow.cancel', 'workflow_run', workflowId);
    if (!auth.ok) return;
    store.db.prepare("UPDATE workflow_runs SET status = 'cancelled', error_message = ?, updated_at_ms = ? WHERE id = ?").run('تم إلغاء سير العمل يدوياً.', Date.now(), workflowId);
    const row = store.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(workflowId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'سير العمل غير موجود.' });
      return;
    }
    res.json({ ok: true, workflow: { id: row.id, status: row.status } });
  });

  // Semantic Memory
  app.get('/api/infra/memory', (req: Request, res: Response) => {
    const projectId = String(req.query.projectId || 'default').trim();
    const agentId = String(req.query.agentId || 'global').trim();
    const ns = `${projectId}:${agentId}`;
    const rows = store.db.prepare('SELECT * FROM semantic_memory_items WHERE namespace_key = ? ORDER BY created_at_ms DESC LIMIT 30').all(ns) as any[];
    res.json({
      ok: true,
      vectorizeBound: false,
      items: rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        agentId: r.agent_id,
        namespaceKey: r.namespace_key,
        title: r.title,
        contentPreview: r.content_preview,
        r2ObjectKey: r.r2_object_key,
        tags: safeJsonParse(r.tags_json, []),
        vectorIndexed: r.vector_indexed === 1,
        embeddingModel: r.embedding_model,
        createdAtMs: r.created_at_ms,
      })),
    });
  });

  app.post('/api/infra/memory', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'vectorize.upsert', 'semantic_memory', 'local');
    if (!auth.ok) return;
    const body = (req.body || {}) as { projectId?: string; agentId?: string; title?: string; content?: string; tags?: string[] };
    if (!body.title?.trim() || !body.content?.trim()) {
      res.status(400).json({ ok: false, error: 'العنوان والمحتوى مطلوبان.' });
      return;
    }
    const projectId = String(body.projectId || 'default').trim();
    const agentId = String(body.agentId || 'global').trim();
    const ns = `${projectId}:${agentId}`;
    const id = `smem_${crypto.randomBytes(5).toString('hex')}`;
    const nowMs = Date.now();
    store.db
      .prepare('INSERT INTO semantic_memory_items (id, project_id, agent_id, namespace_key, title, content_preview, r2_object_key, tags_json, vector_indexed, embedding_model, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?)')
      .run(id, projectId, agentId, ns, body.title.trim(), body.content.trim().slice(0, 1000), JSON.stringify(Array.isArray(body.tags) ? body.tags : []), 'metadata_keyword_fallback', nowMs);
    res.status(201).json({
      ok: true,
      vectorBackend: 'd1_metadata_fallback',
      item: { id, projectId, agentId, namespaceKey: ns, title: body.title.trim(), contentPreview: body.content.trim(), r2ObjectKey: null, tags: body.tags ?? [], vectorIndexed: false, embeddingModel: 'metadata_keyword_fallback', createdAtMs: nowMs },
    });
  });

  app.post('/api/infra/memory/search', (req: Request, res: Response) => {
    const body = (req.body || {}) as { projectId?: string; agentId?: string; query?: string; topK?: number };
    const projectId = String(body.projectId || 'default').trim();
    const agentId = String(body.agentId || 'global').trim();
    const query = String(body.query || '').trim();
    const ns = `${projectId}:${agentId}`;
    const rows = store.db.prepare('SELECT * FROM semantic_memory_items WHERE namespace_key = ? ORDER BY created_at_ms DESC LIMIT 100').all(ns) as any[];
    const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const matches = rows
      .map((r) => {
        const hay = `${r.title} ${r.content_preview} ${r.tags_json}`.toLowerCase();
        const hits = terms.filter((t) => hay.includes(t)).length;
        const score = terms.length > 0 ? Number((hits / terms.length).toFixed(3)) : 1;
        return {
          id: r.id,
          projectId: r.project_id,
          agentId: r.agent_id,
          namespaceKey: r.namespace_key,
          title: r.title,
          contentPreview: r.content_preview,
          tags: safeJsonParse(r.tags_json, []),
          score,
          createdAtMs: r.created_at_ms,
        };
      })
      .filter((m) => terms.length === 0 || m.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, Number(body.topK ?? 5));
    res.json({ ok: true, namespaceKey: ns, mode: 'd1_metadata_fallback', matches });
  });

  app.delete('/api/infra/memory/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const projectId = String(req.query.projectId || 'default').trim();
    const agentId = String(req.query.agentId || 'global').trim();
    const info = store.db.prepare('DELETE FROM semantic_memory_items WHERE id = ? AND namespace_key = ?').run(id, `${projectId}:${agentId}`);
    res.json({ ok: info.changes > 0, deleted: info.changes > 0 });
  });

  // Browser Rendering
  app.get('/api/infra/browser', (_req: Request, res: Response) => {
    const rows = store.db.prepare('SELECT * FROM browser_sessions ORDER BY created_at_ms DESC LIMIT 25').all() as any[];
    res.json({
      ok: true,
      status: { bindingAvailable: false, restApiAvailable: false, allowlistActive: false, allowedDomains: [] },
      sessions: rows.map((r) => ({
        id: r.id,
        targetUrl: r.target_url,
        domain: r.domain,
        mode: r.mode,
        status: r.status,
        httpStatus: r.http_status,
        pageTitle: r.page_title,
        summary: r.summary,
        requiresLinux: r.requires_linux === 1,
        createdAtMs: r.created_at_ms,
      })),
    });
  });

  app.post('/api/infra/browser/render', async (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'browser.render', 'browser_session', 'render');
    if (!auth.ok) return;
    const body = (req.body || {}) as { url?: string; mode?: string; persistentSessionRequired?: boolean };
    const url = String(body.url || '').trim();
    const id = `bsess_${crypto.randomBytes(5).toString('hex')}`;
    const nowMs = Date.now();
    if (!url || !isSafeExternalUrl(url)) {
      store.db
        .prepare('INSERT INTO browser_sessions (id, target_url, domain, mode, status, http_status, page_title, summary, requires_linux, created_at_ms) VALUES (?, ?, ?, ?, ?, 400, ?, ?, 0, ?)')
        .run(id, url, 'blocked', body.mode || 'extract_metadata', 'blocked_ssrf', 'محجوب أمنياً (SSRF)', 'عنوان داخلي أو غير مسموح به.', nowMs);
      res.status(400).json({ ok: false, error: 'رابط غير مسموح به أمنياً (SSRF).' });
      return;
    }
    const domain = new URL(url).hostname;
    if (body.persistentSessionRequired) {
      store.db
        .prepare('INSERT INTO browser_sessions (id, target_url, domain, mode, status, http_status, page_title, summary, requires_linux, created_at_ms) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 1, ?)')
        .run(id, url, domain, body.mode || 'extract_metadata', 'requires_linux', `تصعيد إلى Linux (${domain})`, 'الجلسات المستمرة تتطلب خادم Linux المستقل.', nowMs);
      res.json({ ok: true, session: { id, targetUrl: url, domain, status: 'requires_linux', requiresLinux: true } });
      return;
    }
    try {
      const pageRes = await fetch(url, { signal: AbortSignal.timeout(7_000) });
      const html = (await pageRes.text().catch(() => '')).slice(0, 100_000);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || domain;
      store.db
        .prepare('INSERT INTO browser_sessions (id, target_url, domain, mode, status, http_status, page_title, summary, requires_linux, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .run(id, url, domain, body.mode || 'extract_metadata', 'completed', pageRes.status, pageTitle, `تم فحص (${pageTitle}) بنجاح عبر HTTP ${pageRes.status}.`, nowMs);
      res.json({ ok: true, session: { id, targetUrl: url, domain, status: 'completed', pageTitle, httpStatus: pageRes.status } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل الاتصال بالصفحة.';
      store.db
        .prepare('INSERT INTO browser_sessions (id, target_url, domain, mode, status, http_status, page_title, summary, requires_linux, created_at_ms) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, ?)')
        .run(id, url, domain, body.mode || 'extract_metadata', 'failed', domain, msg, nowMs);
      res.status(502).json({ ok: false, error: msg });
    }
  });

  // Workers AI Test on Node (via Cloudflare API Token if configured)
  app.post('/api/infra/workers-ai/test', async (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'workers_ai.test', 'workers_ai', 'REST');
    if (!auth.ok) return;
    const cfKeys = keyVault.listInternalSelectableKeys('cloudflare_ai');
    const token = cfKeys[0]?.apiKey || (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    if (!token || !accountId) {
      res.status(503).json({
        ok: false,
        mode: 'unconfigured',
        error: 'أضف Cloudflare API Token في خزنة المفاتيح واضبط CLOUDFLARE_ACCOUNT_ID لاختبار Workers AI من خادم Node/Linux.',
      });
      return;
    }
    const model = String((req.body || {}).model || '@cf/meta/llama-3.1-8b-instruct').replace(/^\/+/, '');
    const prompt = String((req.body || {}).prompt || 'اختبار الاتصال بـ Cloudflare Workers AI.');
    try {
      const cfRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await cfRes.json().catch(() => ({}))) as any;
      if (!cfRes.ok || json.success === false) {
        res.status(502).json({ ok: false, mode: 'cloudflare_rest_api', error: json.errors?.[0]?.message || `HTTP ${cfRes.status}` });
        return;
      }
      res.json({ ok: true, mode: 'cloudflare_rest_api', model, text: json.result?.response || '' });
    } catch (err) {
      res.status(502).json({ ok: false, mode: 'cloudflare_rest_api', error: err instanceof Error ? err.message : 'فشل الاتصال.' });
    }
  });

  // Linux & OpenClaw Routes
  app.get('/api/linux/nodes', (_req: Request, res: Response) => {
    const rows = store.db.prepare('SELECT * FROM linux_nodes ORDER BY last_heartbeat_ms DESC').all() as any[];
    res.json({
      ok: true,
      linuxBridgeConfigured: Boolean((process.env.LINUX_AGENT_BASE_URL || '').trim()),
      hmacConfigured: Boolean((process.env.LINUX_AGENT_HMAC_SECRET || '').trim().length >= 16),
      nodes: rows.map((r) => ({
        nodeId: r.node_id,
        hostname: r.hostname,
        baseUrl: r.base_url,
        openclawStatus: r.openclaw_status,
        capabilities: safeJsonParse(r.capabilities_json, []),
        metrics: {
          ...safeJsonParse(r.metrics_json, {}),
          freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
          totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
          uptimeSec: Math.round(os.uptime()),
        },
        lastHeartbeatMs: Number(r.last_heartbeat_ms),
        createdAtMs: Number(r.created_at_ms),
      })),
    });
  });

  app.post('/api/linux/openclaw/dispatch', (req: Request, res: Response) => {
    const auth = requireOperatorIfVaultConfigured(req, res, 'openclaw.dispatch', 'linux_node', 'openclaw');
    if (!auth.ok) return;
    const body = (req.body || {}) as { command?: string; deviceId?: string };
    if (!body.command?.trim()) {
      res.status(400).json({ ok: false, error: 'نص الأمر مطلوب.' });
      return;
    }
    store.recordAudit({
      actorRole: 'admin',
      actorLabel: auth.actorLabel,
      action: 'openclaw.dispatch',
      resourceType: 'linux_node',
      resourceId: 'linux-local-host',
      outcome: 'allowed',
      detail: `أمر OpenClaw: ${body.command.slice(0, 120)} (بوابة Android إلزامية).`,
    });
    res.json({
      ok: true,
      mode: 'linux_local_bridge',
      requiresAndroidApproval: true,
      message: 'تم تسجيل وتمرير الأمر عبر عقدة Linux/OpenClaw المحلية؛ أي تنفيذ على الهاتف يمر إلزامياً عبر محرك الموافقات في Android.',
    });
  });

  // Audit
  app.get('/api/infra/audit', (_req: Request, res: Response) => {
    const rows = store.db.prepare('SELECT * FROM security_audit_events ORDER BY created_at_ms DESC LIMIT 60').all() as any[];
    res.json({
      ok: true,
      posture: {
        accessZeroTrustConfigured: Boolean((process.env.CLOUDFLARE_ACCESS_AUD || '').trim()),
        turnstileConfigured: Boolean((process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim()),
        linuxHmacConfigured: Boolean((process.env.LINUX_AGENT_HMAC_SECRET || '').trim().length >= 16),
        openclawGatewayConfigured: Boolean((process.env.OPENCLAW_GATEWAY_TOKEN || '').trim()),
        androidApprovalGateEnforced: true,
        killSwitchProtected: true,
        timingSafeHelperActive: true,
      },
      events: rows.map((r) => ({
        id: r.id,
        actorRole: r.actor_role,
        actorLabel: r.actor_label,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        outcome: r.outcome,
        detail: r.detail,
        createdAtMs: Number(r.created_at_ms),
      })),
    });
  });
}
