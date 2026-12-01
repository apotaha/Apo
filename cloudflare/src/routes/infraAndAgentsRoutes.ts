import type { Context, Hono } from 'hono';
import { dispatchManagedAgentTask, runWorkersAiInference } from '../agents/madarAgentRuntime.ts';
import { MadarKvService } from '../kv/kvService.ts';
import { MadarQueueService } from '../queues/madarQueueHandler.ts';
import {
  authorizeInfraAction,
  getSecurityPostureSnapshot,
  verifyTurnstileToken,
} from '../security/rbacAndGuard.ts';
import { BrowserRenderingService } from '../services/browserRenderingService.ts';
import { LinuxOpenClawAdapter } from '../services/linuxOpenClawAdapter.ts';
import { ObservabilityService } from '../services/observabilityService.ts';
import { R2StorageService } from '../services/r2StorageService.ts';
import { VectorizeMemoryService } from '../services/vectorizeMemoryService.ts';
import { WorkerProviderPoolManager } from '../services/workerProviderPool.ts';
import { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import { D1KeyVaultStore } from '../stores/d1KeyVaultStore.ts';
import type { MadarQueueMessage, MadarWorkerEnv, ManagedCloudAgentRecord } from '../types.ts';
import { startOrCreateWorkflowRun } from '../workflows/madarTaskWorkflow.ts';

function getRequestBaseUrl(c: Context<{ Bindings: MadarWorkerEnv }>): string {
  const appUrl = typeof c.env.APP_URL === 'string' ? c.env.APP_URL.trim() : '';
  if (appUrl) return appUrl.replace(/\/+$/, '');
  const u = new URL(c.req.url);
  return `${u.protocol}//${u.host}`;
}

function getAgentDoStub(env: MadarWorkerEnv, agentId: string) {
  if (!env.MADAR_AGENT_DO) return null;
  return env.MADAR_AGENT_DO.get(env.MADAR_AGENT_DO.idFromName(agentId));
}

export function registerInfraAndAgentsRoutes(
  app: Hono<{ Bindings: MadarWorkerEnv }>,
  deps: { fetchImpl?: typeof fetch; now?: () => number }
) {
  const makeServices = async (env: MadarWorkerEnv) => {
    const keyVault = new D1KeyVaultStore(env, { now: deps.now });
    await keyVault.syncLegacyEnvKeys();
    const infraStore = new D1AgentsAndInfraStore(env.DB, deps.now);
    const kv = new MadarKvService(env);
    const r2 = new R2StorageService(env);
    const providerPool = new WorkerProviderPoolManager(keyVault, env, {
      fetchImpl: deps.fetchImpl,
      now: deps.now,
    });
    const queues = new MadarQueueService(env, infraStore);
    const vectorize = new VectorizeMemoryService(env, infraStore, r2);
    const browser = new BrowserRenderingService(env, infraStore, deps.fetchImpl);
    const linuxAdapter = new LinuxOpenClawAdapter(env, infraStore, deps.fetchImpl);
    const observability = new ObservabilityService(env);
    return {
      keyVault,
      infraStore,
      kv,
      r2,
      providerPool,
      queues,
      vectorize,
      browser,
      linuxAdapter,
      observability,
    };
  };

  // ==================== UNIFIED AGENTS CONTROL CENTER ====================
  app.get('/api/agents-center/agents', async (c) => {
    const { infraStore } = await makeServices(c.env);
    const [agents, runs] = await Promise.all([
      infraStore.listAgents(),
      infraStore.listAgentRuns(undefined, 40),
    ]);
    return c.json({ ok: true, agents, recentRuns: runs });
  });

  app.post('/api/agents-center/agents', async (c) => {
    const { keyVault, infraStore, kv } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.create_or_update',
      resourceType: 'managed_agent',
      resourceId: 'new',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as Partial<ManagedCloudAgentRecord>;
    if (!body.name || !String(body.name).trim()) {
      return c.json({ ok: false, error: 'اسم الوكيل مطلوب.' }, 400);
    }
    const agent = await infraStore.upsertAgent({
      ...body,
      name: String(body.name),
    });
    await kv.syncAgentConfig(agent.id, {
      id: agent.id,
      name: agent.name,
      runtimeKind: agent.runtimeKind,
      provider: agent.provider,
      modelName: agent.modelName,
      configVersion: agent.configVersion,
    });
    await infraStore.recordAuditEvent({
      actorRole: auth.actor.role,
      actorLabel: auth.actor.label,
      action: 'agent.upsert',
      resourceType: 'managed_agent',
      resourceId: agent.id,
      outcome: 'allowed',
      detail: `حفظ/إنشاء الوكيل "${agent.name}" (${agent.runtimeKind}).`,
    });
    return c.json({ ok: true, agent }, 201);
  });

  app.patch('/api/agents-center/agents/:agentId', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { keyVault, infraStore, kv } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.update',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const existing = await infraStore.getAgent(agentId);
    if (!existing) {
      return c.json({ ok: false, error: 'الوكيل غير موجود.' }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as Partial<ManagedCloudAgentRecord>;
    const updated = await infraStore.upsertAgent({
      ...existing,
      ...body,
      id: agentId,
      name: typeof body.name === 'string' && body.name.trim() ? body.name : existing.name,
    });
    await kv.syncAgentConfig(updated.id, {
      id: updated.id,
      name: updated.name,
      runtimeKind: updated.runtimeKind,
      provider: updated.provider,
      modelName: updated.modelName,
      configVersion: updated.configVersion,
    });
    await infraStore.recordAuditEvent({
      actorRole: auth.actor.role,
      actorLabel: auth.actor.label,
      action: 'agent.update',
      resourceType: 'managed_agent',
      resourceId: agentId,
      outcome: 'allowed',
      detail: `تحديث إعدادات الوكيل v${updated.configVersion}.`,
    });
    return c.json({ ok: true, agent: updated });
  });

  app.delete('/api/agents-center/agents/:agentId', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'admin',
      action: 'agent.delete',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const deleted = await infraStore.deleteAgent(agentId);
    if (!deleted) {
      return c.json({ ok: false, error: 'الوكيل غير موجود.' }, 404);
    }
    await infraStore.recordAuditEvent({
      actorRole: auth.actor.role,
      actorLabel: auth.actor.label,
      action: 'agent.delete',
      resourceType: 'managed_agent',
      resourceId: agentId,
      outcome: 'allowed',
      detail: `حذف الوكيل ${agentId}.`,
    });
    return c.json({ ok: true, deleted: true });
  });

  app.post('/api/agents-center/agents/:agentId/lifecycle', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.lifecycle',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const agent = await infraStore.getAgent(agentId);
    if (!agent) return c.json({ ok: false, error: 'الوكيل غير موجود.' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      action?: 'start' | 'stop' | 'restart' | 'pause' | 'resume';
    };
    const action = body.action || 'start';
    const nextStatus =
      action === 'start' || action === 'restart'
        ? 'running'
        : action === 'stop'
          ? 'offline'
          : action === 'pause'
            ? 'paused'
            : 'idle';

    const stub = getAgentDoStub(c.env, agentId);
    let doState = null;
    if (stub) {
      const doRes = await stub.fetch(`https://agent.internal/internal/action?agentId=${encodeURIComponent(agentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, action }),
      });
      if (!doRes.ok) {
        const errJson = (await doRes.json().catch(() => ({}))) as { error?: string };
        return c.json({ ok: false, error: errJson.error || 'تعذر تغيير حالة الوكيل.' }, doRes.status as any);
      }
      const okJson = (await doRes.json().catch(() => ({}))) as { state?: unknown };
      doState = okJson.state ?? null;
    }

    const updated = await infraStore.updateAgentStatus(agentId, nextStatus, null);
    await infraStore.recordAuditEvent({
      actorRole: auth.actor.role,
      actorLabel: auth.actor.label,
      action: `agent.${action}`,
      resourceType: 'managed_agent',
      resourceId: agentId,
      outcome: 'allowed',
      detail: `تغيير حالة الوكيل إلى ${nextStatus}.`,
    });
    return c.json({ ok: true, agent: updated, durableObjectState: doState });
  });

  app.post('/api/agents-center/agents/:agentId/dispatch', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { keyVault, infraStore, kv, providerPool, observability } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.dispatch',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const agent = await infraStore.getAgent(agentId);
    if (!agent) return c.json({ ok: false, error: 'الوكيل غير موجود.' }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      taskTitle?: string;
      prompt?: string;
    };
    const prompt = String(body.prompt || body.taskTitle || '').trim();
    if (!prompt) return c.json({ ok: false, error: 'نص المهمة مطلوب.' }, 400);

    const res = await dispatchManagedAgentTask({
      env: c.env,
      store: infraStore,
      kv,
      providerPool,
      agent,
      taskTitle: String(body.taskTitle || prompt.slice(0, 80)),
      prompt,
      fetchImpl: deps.fetchImpl,
    });
    observability.recordMetric({
      category: 'agent_run',
      action: agent.runtimeKind,
      status: res.run.status,
      durationMs: res.run.durationMs,
      tokens: res.run.tokensUsed,
    });
    return c.json({ ok: res.ok, run: res.run, agent: res.agent });
  });

  app.get('/api/agents-center/agents/:agentId/runs', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { infraStore } = await makeServices(c.env);
    const runs = await infraStore.listAgentRuns(agentId === 'all' ? undefined : agentId, 40);
    return c.json({ ok: true, runs });
  });

  app.post('/api/agents-center/runs/:runId/cancel', async (c) => {
    const runId = (c.req.param('runId') || '').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent_run.cancel',
      resourceType: 'agent_run',
      resourceId: runId,
    });
    if (!auth.ok) return auth.response;

    const cancelled = await infraStore.cancelAgentRun(runId);
    if (!cancelled) return c.json({ ok: false, error: 'التنفيذ غير موجود.' }, 404);

    const stub = getAgentDoStub(c.env, cancelled.agentId);
    if (stub) {
      await stub
        .fetch(`https://agent.internal/internal/action?agentId=${encodeURIComponent(cancelled.agentId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agentId: cancelled.agentId, action: 'cancel', runId }),
        })
        .catch(() => undefined);
    }
    await infraStore.updateAgentStatus(cancelled.agentId, 'idle');
    return c.json({ ok: true, run: cancelled });
  });

  app.get('/api/agents-center/agents/:agentId/snapshots', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { infraStore } = await makeServices(c.env);
    const snapshots = await infraStore.listAgentSnapshots(agentId);
    return c.json({ ok: true, snapshots });
  });

  app.post('/api/agents-center/agents/:agentId/snapshots', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.snapshot_save',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as { note?: string };
    const snapshot = await infraStore.createAgentSnapshot(agentId, body.note || '', auth.actor.label);
    if (!snapshot) return c.json({ ok: false, error: 'الوكيل غير موجود.' }, 404);
    return c.json({ ok: true, snapshot }, 201);
  });

  app.post('/api/agents-center/agents/:agentId/snapshots/:snapshotId/restore', async (c) => {
    const agentId = (c.req.param('agentId') || '').trim();
    const snapshotId = (c.req.param('snapshotId') || '').trim();
    const { keyVault, infraStore, kv } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'agent.snapshot_restore',
      resourceType: 'managed_agent',
      resourceId: agentId,
    });
    if (!auth.ok) return auth.response;

    const restored = await infraStore.restoreAgentSnapshot(agentId, snapshotId);
    if (!restored) return c.json({ ok: false, error: 'النسخة غير موجودة.' }, 404);
    await kv.syncAgentConfig(restored.id, {
      id: restored.id,
      name: restored.name,
      runtimeKind: restored.runtimeKind,
      provider: restored.provider,
      modelName: restored.modelName,
      configVersion: restored.configVersion,
    });
    return c.json({ ok: true, agent: restored });
  });

  // ==================== CLOUDFLARE & INFRA CONTROL CENTER ====================
  app.get('/api/infra/overview', async (c) => {
    const { infraStore, r2, observability, linuxAdapter, kv, browser, queues, vectorize } =
      await makeServices(c.env);
    const [usage, r2Summary, dbInfo, linuxNodes, recentAudit] = await Promise.all([
      infraStore.getUsageMetricsSummary(),
      r2.getStorageSummary(),
      infraStore.inspectDatabaseTables(),
      infraStore.listLinuxNodes(),
      infraStore.listAuditEvents(15),
    ]);

    return c.json({
      ok: true,
      runtime: 'cloudflare-workers',
      services: observability.getCloudflareServicesMatrix(),
      bindings: {
        kv: kv.isBound(),
        d1: Boolean(c.env.DB),
        r2: Boolean(c.env.MADAR_R2),
        queues: queues.isBound(),
        workflows: Boolean(c.env.MADAR_TASK_WORKFLOW),
        workersAi: Boolean(c.env.AI),
        aiGateway: Boolean((c.env.AI_GATEWAY_ID || '').trim()),
        vectorize: vectorize.isVectorizeBound(),
        browserRendering: browser.getStatus(),
        analyticsEngine: observability.isAnalyticsEngineBound(),
      },
      usage,
      r2Summary,
      d1SchemaVersion: dbInfo.schemaVersion,
      d1TableCount: dbInfo.tables.length,
      linuxNodes,
      linuxBridgeConfigured: linuxAdapter.isLinuxBridgeConfigured(),
      security: getSecurityPostureSnapshot(c.env),
      recentAudit,
      checkedAtMs: Date.now(),
    });
  });

  // KV Manager
  app.get('/api/infra/kv', async (c) => {
    const { kv } = await makeServices(c.env);
    const prefix = c.req.query('prefix') || undefined;
    const result = await kv.list(prefix, 60);
    return c.json(result);
  });

  app.get('/api/infra/kv/item', async (c) => {
    const { kv } = await makeServices(c.env);
    const key = c.req.query('key') || '';
    const res = await kv.get(key);
    return c.json(res, res.ok ? 200 : 400);
  });

  app.put('/api/infra/kv/item', async (c) => {
    const { keyVault, infraStore, kv } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'kv.put',
      resourceType: 'kv_key',
      resourceId: 'kv',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      key?: string;
      value?: unknown;
      ttlSeconds?: number;
    };
    const res = await kv.put({
      key: String(body.key || ''),
      value: body.value,
      ttlSeconds: body.ttlSeconds,
    });
    if (!res.ok) return c.json(res, res.status as any);
    await infraStore.recordAuditEvent({
      actorRole: auth.actor.role,
      actorLabel: auth.actor.label,
      action: 'kv.put',
      resourceType: 'kv_key',
      resourceId: res.key,
      outcome: 'allowed',
      detail: `تخزين مفتاح KV (${res.byteSize} بايت / TTL ${res.ttlSeconds}s).`,
    });
    return c.json(res);
  });

  app.delete('/api/infra/kv/item', async (c) => {
    const { keyVault, infraStore, kv } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'kv.delete',
      resourceType: 'kv_key',
      resourceId: c.req.query('key') || 'kv',
    });
    if (!auth.ok) return auth.response;
    const res = await kv.delete(c.req.query('key') || '');
    return c.json(res, res.ok ? 200 : (res.status as any));
  });

  // D1 Inspector
  app.get('/api/infra/d1/inspect', async (c) => {
    const { infraStore } = await makeServices(c.env);
    return c.json({ ok: true, ...(await infraStore.inspectDatabaseTables()) });
  });

  app.post('/api/infra/d1/query', async (c) => {
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'admin',
      action: 'd1.select_query',
      resourceType: 'd1_database',
      resourceId: 'DB',
    });
    if (!auth.ok) return auth.response;
    const body = (await c.req.json().catch(() => ({}))) as { sql?: string };
    const result = await infraStore.runSafeReadOnlySelect(String(body.sql || ''));
    return c.json(result, result.ok ? 200 : 400);
  });

  // R2 Storage Manager
  app.get('/api/infra/r2/summary', async (c) => {
    const { r2 } = await makeServices(c.env);
    const [summary, artifacts] = await Promise.all([
      r2.getStorageSummary(),
      r2.listArtifacts(getRequestBaseUrl(c), 30),
    ]);
    return c.json({ ok: true, summary, artifacts });
  });

  app.delete('/api/infra/r2/object', async (c) => {
    const { keyVault, infraStore, r2 } = await makeServices(c.env);
    const keyOrSlug = (c.req.query('key') || c.req.query('slug') || '').trim();
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'admin',
      action: 'r2.delete',
      resourceType: 'r2_object',
      resourceId: keyOrSlug || 'unknown',
    });
    if (!auth.ok) return auth.response;
    const res = await r2.deletePrivateArtifact(keyOrSlug);
    return c.json({ ok: res.deleted, ...res });
  });

  app.post('/api/infra/r2/backup-manifest', async (c) => {
    const { keyVault, infraStore, r2 } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'r2.backup_manifest',
      resourceType: 'r2_bucket',
      resourceId: 'MADAR_R2',
    });
    if (!auth.ok) return auth.response;
    const body = (await c.req.json().catch(() => ({}))) as { note?: string };
    const artifact = await r2.createBackupManifest(getRequestBaseUrl(c), body.note);
    return c.json({ ok: true, artifact }, 201);
  });

  // Durable Objects Monitor
  app.get('/api/infra/durable-objects', async (c) => {
    const { infraStore } = await makeServices(c.env);
    const agents = await infraStore.listAgents();
    let deviceHubStatus: Record<string, unknown> = { bound: Boolean(c.env.MADAR_DEVICE_HUB) };
    try {
      const hub = c.env.MADAR_DEVICE_HUB.get(c.env.MADAR_DEVICE_HUB.idFromName('madar-primary-hub'));
      const res = await hub.fetch('https://hub.internal/internal/status');
      if (res.ok) {
        deviceHubStatus = { bound: true, ...((await res.json()) as Record<string, unknown>) };
      }
    } catch {
      // Ignore if uninitialized
    }

    const agentStates = [];
    for (const a of agents.slice(0, 10)) {
      const stub = getAgentDoStub(c.env, a.id);
      if (stub) {
        const res = await stub
          .fetch(`https://agent.internal/internal/state?agentId=${encodeURIComponent(a.id)}`)
          .catch(() => null);
        if (res && res.ok) {
          const json = (await res.json().catch(() => ({}))) as { state?: unknown };
          agentStates.push({ agentId: a.id, name: a.name, doState: json.state });
          continue;
        }
      }
      agentStates.push({
        agentId: a.id,
        name: a.name,
        doState: { agentId: a.id, status: a.status, lastHeartbeatMs: a.lastHeartbeatMs, runCount: a.totalRuns },
      });
    }
    return c.json({ ok: true, deviceHub: deviceHubStatus, agentDos: agentStates });
  });

  // Queues Monitor
  app.get('/api/infra/queues', async (c) => {
    const { infraStore, queues } = await makeServices(c.env);
    const jobs = await infraStore.listQueueJobs(c.req.query('status') || undefined, 40);
    return c.json({ ok: true, bound: queues.isBound(), jobs });
  });

  app.post('/api/infra/queues/enqueue', async (c) => {
    const { keyVault, infraStore, queues } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'queue.enqueue',
      resourceType: 'queue_job',
      resourceId: 'MADAR_AGENT_QUEUE',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      jobType?: MadarQueueMessage['jobType'];
      agentId?: string;
      payload?: Record<string, unknown>;
      idempotencyKey?: string;
      maxAttempts?: number;
    };
    const res = await queues.enqueueJob({
      jobType: body.jobType || 'agent_task',
      agentId: body.agentId ?? null,
      payload: body.payload ?? {},
      idempotencyKey: body.idempotencyKey,
      maxAttempts: body.maxAttempts,
    });
    return c.json(res, 201);
  });

  app.post('/api/infra/queues/:jobId/cancel', async (c) => {
    const jobId = (c.req.param('jobId') || '').trim();
    const { keyVault, infraStore, queues } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'queue.cancel',
      resourceType: 'queue_job',
      resourceId: jobId,
    });
    if (!auth.ok) return auth.response;
    const job = await queues.cancelJob(jobId);
    if (!job) return c.json({ ok: false, error: 'المهمة غير موجودة في الطابور.' }, 404);
    return c.json({ ok: true, job });
  });

  app.post('/api/infra/queues/:jobId/retry', async (c) => {
    const jobId = (c.req.param('jobId') || '').trim();
    const { keyVault, infraStore, queues } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'queue.retry',
      resourceType: 'queue_job',
      resourceId: jobId,
    });
    if (!auth.ok) return auth.response;
    const res = await queues.retryJob(jobId);
    if (!res.job) return c.json({ ok: false, error: 'المهمة غير موجودة في الطابور.' }, 404);
    return c.json(res);
  });

  // Workflows Manager
  app.get('/api/infra/workflows', async (c) => {
    const { infraStore } = await makeServices(c.env);
    const runs = await infraStore.listWorkflowRuns(30);
    return c.json({ ok: true, bound: Boolean(c.env.MADAR_TASK_WORKFLOW), runs });
  });

  app.post('/api/infra/workflows/start', async (c) => {
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'workflow.start',
      resourceType: 'workflow_run',
      resourceId: 'MADAR_TASK_WORKFLOW',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      workflowName?: string;
      agentId?: string;
      requiresApproval?: boolean;
      steps?: string[];
      payload?: Record<string, unknown>;
    };
    const started = await startOrCreateWorkflowRun({
      env: c.env,
      store: infraStore,
      input: {
        workflowName: body.workflowName || 'madar-agent-workflow',
        agentId: body.agentId ?? null,
        requiresApproval: Boolean(body.requiresApproval),
        steps: Array.isArray(body.steps) ? body.steps : undefined,
        payload: body.payload,
      },
    });
    return c.json(started, 201);
  });

  app.post('/api/infra/workflows/:workflowId/cancel', async (c) => {
    const workflowId = (c.req.param('workflowId') || '').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'workflow.cancel',
      resourceType: 'workflow_run',
      resourceId: workflowId,
    });
    if (!auth.ok) return auth.response;

    const wf = await infraStore.getWorkflowRun(workflowId);
    if (!wf) return c.json({ ok: false, error: 'سير العمل غير موجود.' }, 404);
    const updated = {
      ...wf,
      status: 'cancelled' as const,
      errorMessage: 'تم إلغاء سير العمل يدوياً.',
      updatedAtMs: Date.now(),
    };
    await infraStore.saveWorkflowRun(updated);
    return c.json({ ok: true, workflow: updated });
  });

  // Workers AI & AI Gateway
  app.post('/api/infra/workers-ai/test', async (c) => {
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'workers_ai.test',
      resourceType: 'workers_ai',
      resourceId: 'AI',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as { prompt?: string; model?: string };
    const prompt = String(body.prompt || 'اختبار استجابة Cloudflare Workers AI باللغة العربية باختصار.').trim();
    const internalKeys = await keyVault.listInternalSelectableKeys('cloudflare_ai');
    const result = await runWorkersAiInference({
      env: c.env,
      prompt,
      model: body.model,
      fetchImpl: deps.fetchImpl,
      cloudflareToken: internalKeys[0]?.apiKey ?? null,
    });
    return c.json(result, result.ok ? 200 : 503);
  });

  // Vectorize Semantic Memory (with strict projectId + agentId isolation)
  app.get('/api/infra/memory', async (c) => {
    const { vectorize, infraStore } = await makeServices(c.env);
    const projectId = (c.req.query('projectId') || 'default').trim();
    const agentId = (c.req.query('agentId') || 'global').trim();
    const items = await infraStore.listSemanticMemory(projectId, agentId, 30);
    return c.json({ ok: true, vectorizeBound: vectorize.isVectorizeBound(), items });
  });

  app.post('/api/infra/memory', async (c) => {
    const { keyVault, infraStore, vectorize } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'vectorize.upsert',
      resourceType: 'semantic_memory',
      resourceId: 'MADAR_VECTORIZE',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      projectId?: string;
      agentId?: string;
      title?: string;
      content?: string;
      tags?: string[];
    };
    if (!body.title?.trim() || !body.content?.trim()) {
      return c.json({ ok: false, error: 'العنوان والمحتوى مطلوبان لحفظ الذاكرة الدلالية.' }, 400);
    }
    const res = await vectorize.upsertMemory({
      projectId: body.projectId || 'default',
      agentId: body.agentId || 'global',
      title: body.title,
      content: body.content,
      tags: body.tags,
      baseUrl: getRequestBaseUrl(c),
    });
    return c.json(res, 201);
  });

  app.post('/api/infra/memory/search', async (c) => {
    const { vectorize } = await makeServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      projectId?: string;
      agentId?: string;
      query?: string;
      topK?: number;
    };
    if (!body.query?.trim()) {
      return c.json({ ok: false, error: 'اكتب عبارة البحث الدلالي أولاً.' }, 400);
    }
    const res = await vectorize.searchMemory({
      projectId: body.projectId || 'default',
      agentId: body.agentId || 'global',
      query: body.query,
      topK: body.topK,
    });
    return c.json(res);
  });

  app.delete('/api/infra/memory/:id', async (c) => {
    const id = (c.req.param('id') || '').trim();
    const projectId = (c.req.query('projectId') || 'default').trim();
    const agentId = (c.req.query('agentId') || 'global').trim();
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'vectorize.delete',
      resourceType: 'semantic_memory',
      resourceId: id,
    });
    if (!auth.ok) return auth.response;

    const deleted = await infraStore.deleteSemanticMemoryItem(id, projectId, agentId);
    return c.json({ ok: deleted, deleted }, deleted ? 200 : 404);
  });

  // Browser Rendering
  app.get('/api/infra/browser', async (c) => {
    const { infraStore, browser } = await makeServices(c.env);
    const sessions = await infraStore.listBrowserSessions(25);
    return c.json({ ok: true, status: browser.getStatus(), sessions });
  });

  app.post('/api/infra/browser/render', async (c) => {
    const { keyVault, infraStore, browser } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'browser.render',
      resourceType: 'browser_session',
      resourceId: 'MADAR_BROWSER',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      url?: string;
      mode?: 'extract_metadata' | 'screenshot' | 'dom_summary';
      persistentSessionRequired?: boolean;
    };
    const res = await browser.runSafeRenderJob({
      url: String(body.url || ''),
      mode: body.mode,
      persistentSessionRequired: Boolean(body.persistentSessionRequired),
    });
    return c.json(res, res.ok ? 200 : (res.session.httpStatus || 400) as any);
  });

  // Linux & OpenClaw Adapter (HMAC-SHA256 + Anti-Replay)
  app.get('/api/linux/nodes', async (c) => {
    const { infraStore, linuxAdapter } = await makeServices(c.env);
    const nodes = await infraStore.listLinuxNodes();
    return c.json({
      ok: true,
      linuxBridgeConfigured: linuxAdapter.isLinuxBridgeConfigured(),
      hmacConfigured: linuxAdapter.hasHmacSecret(),
      nodes,
    });
  });

  app.post('/api/linux/heartbeat', async (c) => {
    const { infraStore, linuxAdapter } = await makeServices(c.env);
    const rawBody = await c.req.text();
    const verified = await linuxAdapter.verifySignedIncomingRequest({
      method: 'POST',
      path: '/api/linux/heartbeat',
      bodyStr: rawBody,
      timestampHeader: c.req.header('x-madar-timestamp'),
      nonceHeader: c.req.header('x-madar-nonce'),
      signatureHeader: c.req.header('x-madar-signature'),
      bearerToken: (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '').trim(),
    });
    if (!verified.ok) {
      await infraStore.recordAuditEvent({
        actorRole: 'operator',
        actorLabel: 'linux-node',
        action: 'linux.heartbeat',
        resourceType: 'linux_node',
        resourceId: 'heartbeat',
        outcome: 'denied',
        detail: verified.error,
      });
      return c.json({ ok: false, code: verified.code, error: verified.error }, verified.status as any);
    }

    const parsed = JSON.parse(rawBody || '{}') as {
      nodeId?: string;
      hostname?: string;
      baseUrl?: string;
      openclawStatus?: string;
      capabilities?: string[];
      metrics?: Record<string, unknown>;
    };
    const node = await linuxAdapter.registerHeartbeat({
      nodeId: parsed.nodeId || 'linux-primary',
      hostname: parsed.hostname || 'linux-node',
      baseUrl: parsed.baseUrl || '',
      openclawStatus: parsed.openclawStatus || 'online',
      capabilities: parsed.capabilities,
      metrics: parsed.metrics,
    });
    return c.json({ ok: true, node });
  });

  app.post('/api/linux/openclaw/dispatch', async (c) => {
    const { keyVault, infraStore, linuxAdapter } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'openclaw.dispatch',
      resourceType: 'linux_node',
      resourceId: 'openclaw',
    });
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => ({}))) as {
      command?: string;
      deviceId?: string;
      requiresDeviceApproval?: boolean;
    };
    if (!body.command?.trim()) {
      return c.json({ ok: false, error: 'الأمر المطلوب لـ OpenClaw غير محدد.' }, 400);
    }

    if (!linuxAdapter.isLinuxBridgeConfigured()) {
      return c.json(
        {
          ok: false,
          code: 'LINUX_BRIDGE_NOT_CONFIGURED',
          error: 'خادم Linux المستقل (LINUX_AGENT_BASE_URL) غير مربوط بعد ببيئة Worker.',
        },
        503
      );
    }

    const forwarded = await linuxAdapter.forwardToLinuxNode('/api/openclaw/execute', 'POST', {
      command: body.command.trim(),
      deviceId: body.deviceId || null,
      requiresAndroidApproval: true,
    });
    return c.json(forwarded, forwarded.ok ? 200 : (forwarded.status as any));
  });

  // Security Audit Logs + Turnstile Check
  app.get('/api/infra/audit', async (c) => {
    const { infraStore } = await makeServices(c.env);
    const events = await infraStore.listAuditEvents(60);
    return c.json({ ok: true, posture: getSecurityPostureSnapshot(c.env), events });
  });

  app.post('/api/infra/security/turnstile-verify', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { token?: string };
    const result = await verifyTurnstileToken({
      env: c.env,
      token: String(body.token || ''),
      remoteIp: c.req.header('cf-connecting-ip') || undefined,
      fetchImpl: deps.fetchImpl,
    });
    return c.json(result, result.ok ? 200 : 400);
  });
}
