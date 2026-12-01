import { randomHex } from '../cryptoWeb.ts';
import type {
  AgentConfigSnapshotRecord,
  AgentRunRecord,
  BrowserSessionRecord,
  LinuxNodeRecord,
  ManagedCloudAgentRecord,
  QueueJobRecord,
  SecurityAuditEventRecord,
  SemanticMemoryRecord,
  WorkflowRunRecord,
} from '../types.ts';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class D1AgentsAndInfraStore {
  private readonly db: D1Database;
  private readonly now: () => number;

  constructor(db: D1Database, now?: () => number) {
    this.db = db;
    this.now = now ?? (() => Date.now());
  }

  private mapAgentRow(row: any): ManagedCloudAgentRecord {
    return {
      id: row.id,
      codeName: row.code_name,
      name: row.name,
      runtimeKind: row.runtime_kind,
      status: row.status,
      executionTarget: row.execution_target,
      provider: row.provider,
      modelName: row.model_name,
      specialty: row.specialty,
      allowedTools: safeJsonParse<string[]>(row.allowed_tools_json, []),
      permissions: safeJsonParse<string[]>(row.permissions_json, []),
      usageLimits: safeJsonParse(row.usage_limits_json, { maxDailyRuns: 200, maxTokensPerRun: 8192 }),
      timeoutMs: Number(row.timeout_ms ?? 30000),
      maxRetries: Number(row.max_retries ?? 2),
      retryPolicy: safeJsonParse(row.retry_policy_json, { backoffMs: 1500, retryOn: ['429', '5xx'] }),
      memorySettings: safeJsonParse(row.memory_settings_json, {
        enabled: true,
        namespace: `agent:${row.id}`,
        topK: 5,
      }),
      scheduleCron: row.schedule_cron ?? null,
      scheduleEnabled: row.schedule_enabled === 1,
      requiresAndroidApproval: row.requires_android_approval !== 0,
      configVersion: Number(row.config_version ?? 1),
      totalRuns: Number(row.total_runs ?? 0),
      totalTokens: Number(row.total_tokens ?? 0),
      lastError: row.last_error ?? null,
      lastHeartbeatMs: row.last_heartbeat_ms ?? null,
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  public async seedDefaultsIfEmpty(): Promise<void> {
    const countRow = await this.db
      .prepare('SELECT COUNT(*) AS cnt FROM managed_agents')
      .first<{ cnt: number }>();
    if (Number(countRow?.cnt ?? 0) > 0) return;

    const nowMs = this.now();
    const defaults: Array<Omit<ManagedCloudAgentRecord, 'createdAtMs' | 'updatedAtMs'>> = [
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
        usageLimits: { maxDailyRuns: 500, maxTokensPerRun: 8192 },
        timeoutMs: 30000,
        maxRetries: 2,
        retryPolicy: { backoffMs: 1500, retryOn: ['429', '5xx', 'timeout'] },
        memorySettings: { enabled: true, namespace: 'proj:default:agent-cf-orchestrator', topK: 5 },
        scheduleCron: '*/15 * * * *',
        scheduleEnabled: false,
        requiresAndroidApproval: true,
        configVersion: 1,
        totalRuns: 0,
        totalTokens: 0,
        lastError: null,
        lastHeartbeatMs: nowMs,
      },
      {
        id: 'agent-openclaw-linux',
        codeName: 'OPENCLAW_LINUX_NODE',
        name: 'وكيل التشغيل المستمر OpenClaw (Linux)',
        runtimeKind: 'openclaw_agent',
        status: 'idle',
        executionTarget: 'linux_server',
        provider: 'openclaw',
        modelName: 'openclaw-local-orchestrator',
        specialty: 'المهام الطويلة، أوامر النظام، الأتمتة المستمرة، وعمليات المتصفح الثقيلة على Linux',
        allowedTools: ['openclaw_exec', 'linux_files', 'persistent_browser', 'android_approval_bridge'],
        permissions: ['linux_bridge', 'remote_device_command_with_approval'],
        usageLimits: { maxDailyRuns: 200, maxTokensPerRun: 16384 },
        timeoutMs: 60000,
        maxRetries: 2,
        retryPolicy: { backoffMs: 2000, retryOn: ['5xx', 'network'] },
        memorySettings: { enabled: true, namespace: 'proj:default:agent-openclaw-linux', topK: 5 },
        scheduleCron: null,
        scheduleEnabled: false,
        requiresAndroidApproval: true,
        configVersion: 1,
        totalRuns: 0,
        totalTokens: 0,
        lastError: null,
        lastHeartbeatMs: nowMs,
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
        usageLimits: { maxDailyRuns: 300, maxTokensPerRun: 8192 },
        timeoutMs: 35000,
        maxRetries: 2,
        retryPolicy: { backoffMs: 1200, retryOn: ['429', '5xx'] },
        memorySettings: { enabled: true, namespace: 'proj:default:agent-gemini-vision', topK: 4 },
        scheduleCron: null,
        scheduleEnabled: false,
        requiresAndroidApproval: true,
        configVersion: 1,
        totalRuns: 0,
        totalTokens: 0,
        lastError: null,
        lastHeartbeatMs: nowMs,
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
        usageLimits: { maxDailyRuns: 600, maxTokensPerRun: 4096 },
        timeoutMs: 20000,
        maxRetries: 2,
        retryPolicy: { backoffMs: 800, retryOn: ['429', '5xx'] },
        memorySettings: { enabled: true, namespace: 'proj:default:agent-groq-fast', topK: 4 },
        scheduleCron: null,
        scheduleEnabled: false,
        requiresAndroidApproval: true,
        configVersion: 1,
        totalRuns: 0,
        totalTokens: 0,
        lastError: null,
        lastHeartbeatMs: nowMs,
      },
    ];

    for (const a of defaults) {
      await this.upsertAgent(a);
    }
  }

  public async listAgents(): Promise<ManagedCloudAgentRecord[]> {
    await this.seedDefaultsIfEmpty();
    const res = await this.db
      .prepare('SELECT * FROM managed_agents ORDER BY updated_at_ms DESC')
      .all<any>();
    return (res.results ?? []).map((r) => this.mapAgentRow(r));
  }

  public async getAgent(agentId: string): Promise<ManagedCloudAgentRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM managed_agents WHERE id = ?')
      .bind(agentId)
      .first<any>();
    return row ? this.mapAgentRow(row) : null;
  }

  public async upsertAgent(
    input: Partial<ManagedCloudAgentRecord> & { id?: string; name: string }
  ): Promise<ManagedCloudAgentRecord> {
    const nowMs = this.now();
    const id = (input.id || `agent_${randomHex(5)}`).trim();
    const existing = await this.getAgent(id);

    const record: ManagedCloudAgentRecord = {
      id,
      codeName: (input.codeName || existing?.codeName || id.toUpperCase().replace(/[^A-Z0-9_]/g, '_')).slice(0, 60),
      name: input.name.trim().slice(0, 120),
      runtimeKind: input.runtimeKind || existing?.runtimeKind || 'cloudflare_agent',
      status: input.status || existing?.status || 'idle',
      executionTarget: input.executionTarget || existing?.executionTarget || 'cloudflare_worker',
      provider: input.provider || existing?.provider || 'cloudflare_ai',
      modelName: (input.modelName || existing?.modelName || '@cf/meta/llama-3.1-8b-instruct').slice(0, 120),
      specialty: (input.specialty || existing?.specialty || 'وكيل ذكاء اصطناعي لإدارة مهام مدار').slice(0, 400),
      allowedTools: Array.isArray(input.allowedTools) ? input.allowedTools : existing?.allowedTools ?? ['kv_config'],
      permissions: Array.isArray(input.permissions) ? input.permissions : existing?.permissions ?? ['read_workspace'],
      usageLimits: input.usageLimits ?? existing?.usageLimits ?? { maxDailyRuns: 200, maxTokensPerRun: 8192 },
      timeoutMs: Math.max(2000, Math.min(300000, Number(input.timeoutMs ?? existing?.timeoutMs ?? 30000))),
      maxRetries: Math.max(0, Math.min(10, Number(input.maxRetries ?? existing?.maxRetries ?? 2))),
      retryPolicy: input.retryPolicy ?? existing?.retryPolicy ?? { backoffMs: 1500, retryOn: ['429', '5xx'] },
      memorySettings: input.memorySettings ?? existing?.memorySettings ?? {
        enabled: true,
        namespace: `proj:default:${id}`,
        topK: 5,
      },
      scheduleCron: input.scheduleCron !== undefined ? input.scheduleCron : existing?.scheduleCron ?? null,
      scheduleEnabled:
        typeof input.scheduleEnabled === 'boolean' ? input.scheduleEnabled : existing?.scheduleEnabled ?? false,
      requiresAndroidApproval:
        typeof input.requiresAndroidApproval === 'boolean'
          ? input.requiresAndroidApproval
          : existing?.requiresAndroidApproval ?? true,
      configVersion: existing ? existing.configVersion + 1 : Number(input.configVersion ?? 1),
      totalRuns: Number(input.totalRuns ?? existing?.totalRuns ?? 0),
      totalTokens: Number(input.totalTokens ?? existing?.totalTokens ?? 0),
      lastError: input.lastError !== undefined ? input.lastError : existing?.lastError ?? null,
      lastHeartbeatMs: input.lastHeartbeatMs !== undefined ? input.lastHeartbeatMs : existing?.lastHeartbeatMs ?? nowMs,
      createdAtMs: existing?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
    };

    await this.db
      .prepare(
        `INSERT OR REPLACE INTO managed_agents (
          id, code_name, name, runtime_kind, status, execution_target, provider, model_name,
          specialty, allowed_tools_json, permissions_json, usage_limits_json, timeout_ms, max_retries,
          retry_policy_json, memory_settings_json, schedule_cron, schedule_enabled,
          requires_android_approval, config_version, total_runs, total_tokens, last_error,
          last_heartbeat_ms, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.id,
        record.codeName,
        record.name,
        record.runtimeKind,
        record.status,
        record.executionTarget,
        record.provider,
        record.modelName,
        record.specialty,
        JSON.stringify(record.allowedTools),
        JSON.stringify(record.permissions),
        JSON.stringify(record.usageLimits),
        record.timeoutMs,
        record.maxRetries,
        JSON.stringify(record.retryPolicy),
        JSON.stringify(record.memorySettings),
        record.scheduleCron,
        record.scheduleEnabled ? 1 : 0,
        record.requiresAndroidApproval ? 1 : 0,
        record.configVersion,
        record.totalRuns,
        record.totalTokens,
        record.lastError,
        record.lastHeartbeatMs,
        record.createdAtMs,
        record.updatedAtMs
      )
      .run();

    return record;
  }

  public async updateAgentStatus(
    agentId: string,
    status: ManagedCloudAgentRecord['status'],
    lastError?: string | null
  ): Promise<ManagedCloudAgentRecord | null> {
    const existing = await this.getAgent(agentId);
    if (!existing) return null;
    const nowMs = this.now();
    await this.db
      .prepare(
        `UPDATE managed_agents
         SET status = ?, last_error = ?, last_heartbeat_ms = ?, updated_at_ms = ?
         WHERE id = ?`
      )
      .bind(status, lastError === undefined ? existing.lastError : lastError, nowMs, nowMs, agentId)
      .run();
    return this.getAgent(agentId);
  }

  public async incrementAgentUsage(agentId: string, tokensDelta: number): Promise<void> {
    const nowMs = this.now();
    await this.db
      .prepare(
        `UPDATE managed_agents
         SET total_runs = total_runs + 1,
             total_tokens = total_tokens + ?,
             last_heartbeat_ms = ?,
             updated_at_ms = ?
         WHERE id = ?`
      )
      .bind(Math.max(0, Math.round(tokensDelta)), nowMs, nowMs, agentId)
      .run();
  }

  public async deleteAgent(agentId: string): Promise<boolean> {
    const res = await this.db.prepare('DELETE FROM managed_agents WHERE id = ?').bind(agentId).run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  // Snapshots
  public async createAgentSnapshot(
    agentId: string,
    note: string,
    createdBy = 'admin'
  ): Promise<AgentConfigSnapshotRecord | null> {
    const agent = await this.getAgent(agentId);
    if (!agent) return null;
    const snap: AgentConfigSnapshotRecord = {
      id: `snap_${randomHex(6)}`,
      agentId,
      version: agent.configVersion,
      note: (note || `نسخة إعدادات v${agent.configVersion}`).slice(0, 180),
      snapshot: agent,
      createdBy,
      createdAtMs: this.now(),
    };
    await this.db
      .prepare(
        `INSERT INTO agent_config_snapshots (
          id, agent_id, version, note, snapshot_json, created_by, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(snap.id, snap.agentId, snap.version, snap.note, JSON.stringify(snap.snapshot), snap.createdBy, snap.createdAtMs)
      .run();
    return snap;
  }

  public async listAgentSnapshots(agentId: string): Promise<AgentConfigSnapshotRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM agent_config_snapshots WHERE agent_id = ? ORDER BY created_at_ms DESC LIMIT 20')
      .bind(agentId)
      .all<any>();
    return (rows.results ?? []).map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      version: Number(r.version),
      note: r.note,
      snapshot: safeJsonParse(r.snapshot_json, {}),
      createdBy: r.created_by,
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  public async restoreAgentSnapshot(agentId: string, snapshotId: string): Promise<ManagedCloudAgentRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM agent_config_snapshots WHERE id = ? AND agent_id = ?')
      .bind(snapshotId, agentId)
      .first<any>();
    if (!row) return null;
    const saved = safeJsonParse<ManagedCloudAgentRecord | null>(row.snapshot_json, null);
    if (!saved) return null;
    return this.upsertAgent({
      ...saved,
      id: agentId,
    });
  }

  // Runs & Stage Logs
  public async saveAgentRun(run: AgentRunRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO agent_runs (
          id, agent_id, task_title, input_payload_json, status, execution_target,
          provider_used, model_used, tokens_used, duration_ms, output_summary,
          error_message, stage_logs_json, started_at_ms, finished_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        run.id,
        run.agentId,
        run.taskTitle.slice(0, 200),
        JSON.stringify(run.inputPayload ?? {}),
        run.status,
        run.executionTarget,
        run.providerUsed,
        run.modelUsed,
        run.tokensUsed,
        run.durationMs,
        run.outputSummary.slice(0, 2000),
        run.errorMessage,
        JSON.stringify(run.stageLogs ?? []),
        run.startedAtMs,
        run.finishedAtMs
      )
      .run();
  }

  public async listAgentRuns(agentId?: string, limit = 30): Promise<AgentRunRecord[]> {
    const res = agentId
      ? await this.db
          .prepare('SELECT * FROM agent_runs WHERE agent_id = ? ORDER BY started_at_ms DESC LIMIT ?')
          .bind(agentId, limit)
          .all<any>()
      : await this.db
          .prepare('SELECT * FROM agent_runs ORDER BY started_at_ms DESC LIMIT ?')
          .bind(limit)
          .all<any>();
    return (res.results ?? []).map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      taskTitle: r.task_title,
      inputPayload: safeJsonParse<Record<string, unknown>>(r.input_payload_json, {}),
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
    }));
  }

  public async cancelAgentRun(runId: string): Promise<AgentRunRecord | null> {
    const row = await this.db.prepare('SELECT * FROM agent_runs WHERE id = ?').bind(runId).first<any>();
    if (!row) return null;
    const nowMs = this.now();
    const logs = safeJsonParse<Array<{ atMs: number; level: string; message: string }>>(row.stage_logs_json, []);
    logs.push({ atMs: nowMs, level: 'warn', message: 'تم إيقاف وإلغاء المهمة بطلب من المشغّل.' });
    await this.db
      .prepare(
        `UPDATE agent_runs
         SET status = 'cancelled', output_summary = ?, stage_logs_json = ?, finished_at_ms = ?
         WHERE id = ?`
      )
      .bind('تم إيقاف تنفيذ المهمة وإلغاؤها.', JSON.stringify(logs), nowMs, runId)
      .run();
    const updated = await this.listAgentRuns(row.agent_id, 10);
    return updated.find((u) => u.id === runId) ?? null;
  }

  // Queue Jobs
  public async saveQueueJob(job: QueueJobRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO queue_jobs (
          id, idempotency_key, job_type, agent_id, payload_json, status,
          attempts, max_attempts, last_error, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        job.id,
        job.idempotencyKey,
        job.jobType,
        job.agentId,
        JSON.stringify(job.payload ?? {}),
        job.status,
        job.attempts,
        job.maxAttempts,
        job.lastError,
        job.createdAtMs,
        job.updatedAtMs
      )
      .run();
  }

  public async getQueueJob(idOrKey: string): Promise<QueueJobRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM queue_jobs WHERE id = ? OR idempotency_key = ?')
      .bind(idOrKey, idOrKey)
      .first<any>();
    if (!row) return null;
    return {
      id: row.id,
      idempotencyKey: row.idempotency_key,
      jobType: row.job_type,
      agentId: row.agent_id ?? null,
      payload: safeJsonParse(row.payload_json, {}),
      status: row.status,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      lastError: row.last_error ?? null,
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  public async listQueueJobs(status?: string, limit = 40): Promise<QueueJobRecord[]> {
    const res = status
      ? await this.db
          .prepare('SELECT * FROM queue_jobs WHERE status = ? ORDER BY updated_at_ms DESC LIMIT ?')
          .bind(status, limit)
          .all<any>()
      : await this.db
          .prepare('SELECT * FROM queue_jobs ORDER BY updated_at_ms DESC LIMIT ?')
          .bind(limit)
          .all<any>();
    return (res.results ?? []).map((row) => ({
      id: row.id,
      idempotencyKey: row.idempotency_key,
      jobType: row.job_type,
      agentId: row.agent_id ?? null,
      payload: safeJsonParse(row.payload_json, {}),
      status: row.status,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      lastError: row.last_error ?? null,
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    }));
  }

  // Workflows
  public async saveWorkflowRun(run: WorkflowRunRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO workflow_runs (
          id, workflow_name, agent_id, status, current_step, steps_json,
          payload_json, result_json, error_message, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        run.id,
        run.workflowName,
        run.agentId,
        run.status,
        run.currentStep,
        JSON.stringify(run.steps),
        JSON.stringify(run.payload),
        run.result ? JSON.stringify(run.result) : null,
        run.errorMessage,
        run.createdAtMs,
        run.updatedAtMs
      )
      .run();
  }

  public async getWorkflowRun(id: string): Promise<WorkflowRunRecord | null> {
    const row = await this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').bind(id).first<any>();
    if (!row) return null;
    return {
      id: row.id,
      workflowName: row.workflow_name,
      agentId: row.agent_id ?? null,
      status: row.status,
      currentStep: row.current_step,
      steps: safeJsonParse(row.steps_json, []),
      payload: safeJsonParse(row.payload_json, {}),
      result: safeJsonParse(row.result_json, null),
      errorMessage: row.error_message ?? null,
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  public async listWorkflowRuns(limit = 30): Promise<WorkflowRunRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM workflow_runs ORDER BY updated_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();
    return (rows.results ?? []).map((row) => ({
      id: row.id,
      workflowName: row.workflow_name,
      agentId: row.agent_id ?? null,
      status: row.status,
      currentStep: row.current_step,
      steps: safeJsonParse(row.steps_json, []),
      payload: safeJsonParse(row.payload_json, {}),
      result: safeJsonParse(row.result_json, null),
      errorMessage: row.error_message ?? null,
      createdAtMs: Number(row.created_at_ms),
      updatedAtMs: Number(row.updated_at_ms),
    }));
  }

  // Semantic Memory (Strict projectId + agentId namespace isolation)
  public async saveSemanticMemoryItem(item: SemanticMemoryRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO semantic_memory_items (
          id, project_id, agent_id, namespace_key, title, content_preview,
          r2_object_key, tags_json, vector_indexed, embedding_model, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        item.id,
        item.projectId,
        item.agentId,
        item.namespaceKey,
        item.title.slice(0, 180),
        item.contentPreview.slice(0, 1200),
        item.r2ObjectKey,
        JSON.stringify(item.tags),
        item.vectorIndexed ? 1 : 0,
        item.embeddingModel,
        item.createdAtMs
      )
      .run();
  }

  public async listSemanticMemory(projectId: string, agentId: string, limit = 30): Promise<SemanticMemoryRecord[]> {
    const ns = `${projectId}:${agentId}`;
    const rows = await this.db
      .prepare('SELECT * FROM semantic_memory_items WHERE namespace_key = ? ORDER BY created_at_ms DESC LIMIT ?')
      .bind(ns, limit)
      .all<any>();
    return (rows.results ?? []).map((r) => ({
      id: r.id,
      projectId: r.project_id,
      agentId: r.agent_id,
      namespaceKey: r.namespace_key,
      title: r.title,
      contentPreview: r.content_preview,
      r2ObjectKey: r.r2_object_key ?? null,
      tags: safeJsonParse<string[]>(r.tags_json, []),
      vectorIndexed: r.vector_indexed === 1,
      embeddingModel: r.embedding_model,
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  public async deleteSemanticMemoryItem(id: string, projectId: string, agentId: string): Promise<boolean> {
    const ns = `${projectId}:${agentId}`;
    const res = await this.db
      .prepare('DELETE FROM semantic_memory_items WHERE id = ? AND namespace_key = ?')
      .bind(id, ns)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  // Browser Sessions
  public async saveBrowserSession(rec: BrowserSessionRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO browser_sessions (
          id, target_url, domain, mode, status, http_status, page_title,
          summary, requires_linux, artifact_r2_key, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        rec.id,
        rec.targetUrl,
        rec.domain,
        rec.mode,
        rec.status,
        rec.httpStatus,
        rec.pageTitle.slice(0, 200),
        rec.summary.slice(0, 1500),
        rec.requiresLinux ? 1 : 0,
        rec.artifactR2Key,
        rec.createdAtMs
      )
      .run();
  }

  public async listBrowserSessions(limit = 25): Promise<BrowserSessionRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM browser_sessions ORDER BY created_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();
    return (rows.results ?? []).map((r) => ({
      id: r.id,
      targetUrl: r.target_url,
      domain: r.domain,
      mode: r.mode,
      status: r.status,
      httpStatus: r.http_status !== null ? Number(r.http_status) : null,
      pageTitle: r.page_title,
      summary: r.summary,
      requiresLinux: r.requires_linux === 1,
      artifactR2Key: r.artifact_r2_key ?? null,
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  // Linux Nodes
  public async upsertLinuxNode(node: LinuxNodeRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO linux_nodes (
          node_id, hostname, base_url, openclaw_status, capabilities_json,
          metrics_json, last_heartbeat_ms, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        node.nodeId,
        node.hostname,
        node.baseUrl,
        node.openclawStatus,
        JSON.stringify(node.capabilities),
        JSON.stringify(node.metrics),
        node.lastHeartbeatMs,
        node.createdAtMs
      )
      .run();
  }

  public async listLinuxNodes(): Promise<LinuxNodeRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM linux_nodes ORDER BY last_heartbeat_ms DESC')
      .all<any>();
    return (rows.results ?? []).map((r) => ({
      nodeId: r.node_id,
      hostname: r.hostname,
      baseUrl: r.base_url,
      openclawStatus: r.openclaw_status,
      capabilities: safeJsonParse<string[]>(r.capabilities_json, []),
      metrics: safeJsonParse(r.metrics_json, {}),
      lastHeartbeatMs: Number(r.last_heartbeat_ms),
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  // Anti-Replay Nonces
  public async consumeReplayNonce(nonce: string, source: string, ttlMs = 300_000): Promise<boolean> {
    const nowMs = this.now();
    await this.db.prepare('DELETE FROM replay_nonces WHERE expires_at_ms <= ?').bind(nowMs).run();
    const existing = await this.db
      .prepare('SELECT nonce FROM replay_nonces WHERE nonce = ?')
      .bind(nonce)
      .first<{ nonce: string }>();
    if (existing) {
      return false;
    }
    await this.db
      .prepare('INSERT INTO replay_nonces (nonce, source, expires_at_ms, created_at_ms) VALUES (?, ?, ?, ?)')
      .bind(nonce, source, nowMs + ttlMs, nowMs)
      .run();
    return true;
  }

  // Security Audit Events
  public async recordAuditEvent(ev: Omit<SecurityAuditEventRecord, 'id' | 'createdAtMs'>): Promise<SecurityAuditEventRecord> {
    const full: SecurityAuditEventRecord = {
      id: `aud_${randomHex(6)}`,
      ...ev,
      detail: ev.detail.slice(0, 600),
      createdAtMs: this.now(),
    };
    await this.db
      .prepare(
        `INSERT INTO security_audit_events (
          id, actor_role, actor_label, action, resource_type, resource_id,
          outcome, detail, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        full.id,
        full.actorRole,
        full.actorLabel,
        full.action,
        full.resourceType,
        full.resourceId,
        full.outcome,
        full.detail,
        full.createdAtMs
      )
      .run();
    return full;
  }

  public async listAuditEvents(limit = 50): Promise<SecurityAuditEventRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM security_audit_events ORDER BY created_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();
    return (rows.results ?? []).map((r) => ({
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
  }

  // D1 Inspection & Usage Aggregation
  public async inspectDatabaseTables(): Promise<{
    schemaVersion: number;
    tables: Array<{ name: string; rowCount: number }>;
  }> {
    const verRow = await this.db
      .prepare('SELECT MAX(version) AS v FROM d1_schema_version')
      .first<{ v: number }>()
      .catch(() => null);

    const tableListRes = await this.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
      .all<{ name: string }>();

    const tables: Array<{ name: string; rowCount: number }> = [];
    for (const t of tableListRes.results ?? []) {
      const safeName = t.name.replace(/[^a-zA-Z0-9_]/g, '');
      if (!safeName) continue;
      const cntRow = await this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM ${safeName}`)
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 }));
      tables.push({ name: safeName, rowCount: Number(cntRow?.cnt ?? 0) });
    }
    return {
      schemaVersion: Number(verRow?.v ?? 1),
      tables,
    };
  }

  public async runSafeReadOnlySelect(sql: string): Promise<{ ok: true; columns: string[]; rows: any[] } | { ok: false; error: string }> {
    const trimmed = sql.trim();
    if (!/^select\s+/i.test(trimmed)) {
      return { ok: false, error: 'مسموح فقط باستعلامات القراءة الآمنة (SELECT).' };
    }
    if (/(;|--|\bdrop\b|\bdelete\b|\bupdate\b|\binsert\b|\balter\b|\bpragma\b|\battach\b)/i.test(trimmed)) {
      return { ok: false, error: 'الاستعلام يحتوي على أوامر تعديل أو تعليقات غير مسموح بها.' };
    }
    if (/(provider_keys|encrypted_payload|admin_auth_credentials|admin_sessions|key_hmac)/i.test(trimmed)) {
      return { ok: false, error: 'ممنوع الاستعلام المباشر عن جداول الأسرار والمفاتيح المشفرة.' };
    }
    const limitedSql = /\blimit\b/i.test(trimmed) ? trimmed : `${trimmed} LIMIT 50`;
    try {
      const res = await this.db.prepare(limitedSql).all<Record<string, unknown>>();
      const rows = res.results ?? [];
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      return { ok: true, columns, rows };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تنفيذ استعلام D1.',
      };
    }
  }

  public async getUsageMetricsSummary(): Promise<{
    totalAgents: number;
    runningAgents: number;
    totalAgentRuns: number;
    totalAgentTokens: number;
    queueJobsByStatus: Record<string, number>;
    workflowRunsByStatus: Record<string, number>;
    semanticMemoryCount: number;
    browserSessionsCount: number;
    linuxNodesCount: number;
  }> {
    const [agents, runsAgg, queueRows, wfRows, memRow, browserRow, linuxRow] = await Promise.all([
      this.listAgents(),
      this.db
        .prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(tokens_used), 0) AS tokens FROM agent_runs')
        .first<{ cnt: number; tokens: number }>(),
      this.db.prepare('SELECT status, COUNT(*) AS cnt FROM queue_jobs GROUP BY status').all<{ status: string; cnt: number }>(),
      this.db.prepare('SELECT status, COUNT(*) AS cnt FROM workflow_runs GROUP BY status').all<{ status: string; cnt: number }>(),
      this.db.prepare('SELECT COUNT(*) AS cnt FROM semantic_memory_items').first<{ cnt: number }>(),
      this.db.prepare('SELECT COUNT(*) AS cnt FROM browser_sessions').first<{ cnt: number }>(),
      this.db.prepare('SELECT COUNT(*) AS cnt FROM linux_nodes').first<{ cnt: number }>(),
    ]);

    const queueJobsByStatus: Record<string, number> = {};
    for (const r of queueRows.results ?? []) queueJobsByStatus[r.status] = Number(r.cnt ?? 0);
    const workflowRunsByStatus: Record<string, number> = {};
    for (const r of wfRows.results ?? []) workflowRunsByStatus[r.status] = Number(r.cnt ?? 0);

    return {
      totalAgents: agents.length,
      runningAgents: agents.filter((a) => a.status === 'running' || a.status === 'busy').length,
      totalAgentRuns: Number(runsAgg?.cnt ?? 0),
      totalAgentTokens: Number(runsAgg?.tokens ?? 0),
      queueJobsByStatus,
      workflowRunsByStatus,
      semanticMemoryCount: Number(memRow?.cnt ?? 0),
      browserSessionsCount: Number(browserRow?.cnt ?? 0),
      linuxNodesCount: Number(linuxRow?.cnt ?? 0),
    };
  }
}
