import { randomHex } from '../cryptoWeb.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { MadarQueueMessage, MadarWorkerEnv, QueueJobRecord } from '../types.ts';

export class MadarQueueService {
  private readonly env: MadarWorkerEnv;
  private readonly store: D1AgentsAndInfraStore;

  constructor(env: MadarWorkerEnv, store: D1AgentsAndInfraStore) {
    this.env = env;
    this.store = store;
  }

  public isBound(): boolean {
    return Boolean(this.env.MADAR_AGENT_QUEUE);
  }

  public async enqueueJob(params: {
    jobType: MadarQueueMessage['jobType'];
    agentId?: string | null;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    maxAttempts?: number;
  }): Promise<{ ok: true; duplicate: boolean; dispatchedToBinding: boolean; job: QueueJobRecord }> {
    const cleanKey = (params.idempotencyKey || `qkey_${randomHex(8)}`).trim().slice(0, 120);
    const existing = await this.store.getQueueJob(cleanKey);
    if (existing) {
      return {
        ok: true,
        duplicate: true,
        dispatchedToBinding: false,
        job: existing,
      };
    }

    const nowMs = Date.now();
    const job: QueueJobRecord = {
      id: `qjob_${randomHex(6)}`,
      idempotencyKey: cleanKey,
      jobType: params.jobType,
      agentId: params.agentId ?? null,
      payload: params.payload ?? {},
      status: 'queued',
      attempts: 0,
      maxAttempts: Math.max(1, Math.min(8, Number(params.maxAttempts ?? 3))),
      lastError: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await this.store.saveQueueJob(job);

    let dispatchedToBinding = false;
    if (this.env.MADAR_AGENT_QUEUE) {
      await this.env.MADAR_AGENT_QUEUE.send({
        jobId: job.id,
        idempotencyKey: job.idempotencyKey,
        jobType: job.jobType,
        agentId: job.agentId ?? undefined,
        payload: job.payload,
        enqueuedAtMs: nowMs,
      });
      dispatchedToBinding = true;
    }

    return { ok: true, duplicate: false, dispatchedToBinding, job };
  }

  public async cancelJob(jobId: string): Promise<QueueJobRecord | null> {
    const job = await this.store.getQueueJob(jobId);
    if (!job) return null;
    if (job.status === 'completed' || job.status === 'cancelled') return job;
    const updated: QueueJobRecord = {
      ...job,
      status: 'cancelled',
      lastError: 'تم إلغاء المهمة من الطابور يدوياً.',
      updatedAtMs: Date.now(),
    };
    await this.store.saveQueueJob(updated);
    return updated;
  }

  public async retryJob(jobId: string): Promise<{ ok: boolean; job: QueueJobRecord | null; dispatchedToBinding: boolean }> {
    const job = await this.store.getQueueJob(jobId);
    if (!job) return { ok: false, job: null, dispatchedToBinding: false };
    const updated: QueueJobRecord = {
      ...job,
      status: 'queued',
      lastError: null,
      updatedAtMs: Date.now(),
    };
    await this.store.saveQueueJob(updated);
    let dispatchedToBinding = false;
    if (this.env.MADAR_AGENT_QUEUE) {
      await this.env.MADAR_AGENT_QUEUE.send({
        jobId: updated.id,
        idempotencyKey: `${updated.idempotencyKey}:retry:${updated.attempts + 1}`,
        jobType: updated.jobType,
        agentId: updated.agentId ?? undefined,
        payload: updated.payload,
        enqueuedAtMs: Date.now(),
      });
      dispatchedToBinding = true;
    }
    return { ok: true, job: updated, dispatchedToBinding };
  }
}

export async function handleMadarQueueBatch(
  batch: MessageBatch<MadarQueueMessage>,
  _env: MadarWorkerEnv,
  store: D1AgentsAndInfraStore,
  executor?: (msg: MadarQueueMessage) => Promise<void>
): Promise<{ acked: number; retried: number; dlq: number }> {
  let acked = 0;
  let retried = 0;
  let dlq = 0;

  for (const msg of batch.messages) {
    const body = msg.body;
    const job = await store.getQueueJob(body.jobId);
    if (job && job.status === 'cancelled') {
      msg.ack();
      acked += 1;
      continue;
    }

    const attempts = (job?.attempts ?? 0) + 1;
    const maxAttempts = job?.maxAttempts ?? 3;
    try {
      if (job) {
        await store.saveQueueJob({
          ...job,
          status: 'processing',
          attempts,
          updatedAtMs: Date.now(),
        });
      }
      if (executor) {
        await executor(body);
      }
      if (job) {
        await store.saveQueueJob({
          ...job,
          status: 'completed',
          attempts,
          lastError: null,
          updatedAtMs: Date.now(),
        });
      }
      msg.ack();
      acked += 1;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'فشل تنفيذ مهمة الطابور.';
      if (attempts >= maxAttempts) {
        if (job) {
          await store.saveQueueJob({
            ...job,
            status: 'dlq',
            attempts,
            lastError: errMsg.slice(0, 400),
            updatedAtMs: Date.now(),
          });
        }
        msg.ack();
        dlq += 1;
      } else {
        if (job) {
          await store.saveQueueJob({
            ...job,
            status: 'retrying',
            attempts,
            lastError: errMsg.slice(0, 400),
            updatedAtMs: Date.now(),
          });
        }
        msg.retry({ delaySeconds: Math.min(300, Math.pow(2, attempts) * 5) });
        retried += 1;
      }
    }
  }

  return { acked, retried, dlq };
}
