import { randomHex } from '../cryptoWeb.ts';
import type { MadarKvService } from '../kv/kvService.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type {
  AgentRunRecord,
  MadarWorkerEnv,
  ManagedCloudAgentRecord,
} from '../types.ts';
import { ProviderExecutionError, type WorkerProviderPoolManager } from '../services/workerProviderPool.ts';

export interface WorkersAiExecutionResult {
  ok: boolean;
  mode: 'workers_ai_binding' | 'ai_gateway' | 'cloudflare_rest_api' | 'unconfigured';
  model: string;
  text: string;
  tokensEstimate: number;
  gatewayUsed: boolean;
  error?: string;
}

export async function runWorkersAiInference(params: {
  env: MadarWorkerEnv;
  prompt: string;
  systemPrompt?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  cloudflareToken?: string | null;
}): Promise<WorkersAiExecutionResult> {
  const model = (params.model || params.env.MADAR_WORKERS_AI_MODEL || '@cf/meta/llama-3.1-8b-instruct').trim();
  const messages = [
    ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
    { role: 'user', content: params.prompt },
  ];
  const gatewayId = (params.env.AI_GATEWAY_ID || '').trim();
  const accountId = (params.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const fetchFn = params.fetchImpl ?? fetch.bind(globalThis);

  if (params.env.AI) {
    try {
      const options = gatewayId ? { gateway: { id: gatewayId } } : undefined;
      const output = (await params.env.AI.run(model, { messages }, options)) as {
        response?: string;
        result?: { response?: string };
      };
      const text = (output?.response || output?.result?.response || '').trim() || JSON.stringify(output);
      return {
        ok: true,
        mode: gatewayId ? 'ai_gateway' : 'workers_ai_binding',
        model,
        text,
        tokensEstimate: Math.max(12, Math.round((params.prompt.length + text.length) / 3.5)),
        gatewayUsed: Boolean(gatewayId),
      };
    } catch (err) {
      return {
        ok: false,
        mode: gatewayId ? 'ai_gateway' : 'workers_ai_binding',
        model,
        text: '',
        tokensEstimate: 0,
        gatewayUsed: Boolean(gatewayId),
        error: err instanceof Error ? err.message : 'تعذر تشغيل Cloudflare Workers AI.',
      };
    }
  }

  const cfToken = params.cloudflareToken || (params.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (cfToken && accountId) {
    const cleanModel = model.replace(/^\/+/, '');
    const endpoint = gatewayId
      ? `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(accountId)}/${encodeURIComponent(gatewayId)}/workers-ai/${cleanModel}`
      : `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${cleanModel}`;

    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfToken}`,
        },
        body: JSON.stringify({ messages }),
        signal: AbortSignal.timeout(25_000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        result?: { response?: string };
        response?: string;
        errors?: Array<{ message?: string }>;
      };
      if (!res.ok || json.success === false) {
        return {
          ok: false,
          mode: gatewayId ? 'ai_gateway' : 'cloudflare_rest_api',
          model,
          text: '',
          tokensEstimate: 0,
          gatewayUsed: Boolean(gatewayId),
          error: json.errors?.[0]?.message || `Cloudflare AI HTTP ${res.status}`,
        };
      }
      const text = (json.result?.response || json.response || '').trim();
      return {
        ok: true,
        mode: gatewayId ? 'ai_gateway' : 'cloudflare_rest_api',
        model,
        text,
        tokensEstimate: Math.max(12, Math.round((params.prompt.length + text.length) / 3.5)),
        gatewayUsed: Boolean(gatewayId),
      };
    } catch (err) {
      return {
        ok: false,
        mode: gatewayId ? 'ai_gateway' : 'cloudflare_rest_api',
        model,
        text: '',
        tokensEstimate: 0,
        gatewayUsed: Boolean(gatewayId),
        error: err instanceof Error ? err.message : 'فشل الاتصال بواجهة Cloudflare Workers AI.',
      };
    }
  }

  return {
    ok: false,
    mode: 'unconfigured',
    model,
    text: '',
    tokensEstimate: 0,
    gatewayUsed: false,
    error: 'Workers AI binding غير متاح في هذه الجلسة كما أن CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN غير مضبوطين.',
  };
}

export async function dispatchManagedAgentTask(params: {
  env: MadarWorkerEnv;
  store: D1AgentsAndInfraStore;
  kv: MadarKvService;
  providerPool: WorkerProviderPoolManager;
  agent: ManagedCloudAgentRecord;
  taskTitle: string;
  prompt: string;
  inputPayload?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; run: AgentRunRecord; agent: ManagedCloudAgentRecord }> {
  const { env, store, kv, providerPool, agent } = params;
  const startedAtMs = Date.now();
  const runId = `run_${randomHex(6)}`;
  const logs: Array<{ atMs: number; level: 'info' | 'warn' | 'error'; message: string }> = [
    { atMs: startedAtMs, level: 'info', message: `بدء تنفيذ المهمة عبر الوكيل "${agent.name}" (${agent.runtimeKind}).` },
  ];

  const doStub = env.MADAR_AGENT_DO
    ? env.MADAR_AGENT_DO.get(env.MADAR_AGENT_DO.idFromName(agent.id))
    : null;

  if (doStub) {
    await doStub
      .fetch(`https://agent.internal/internal/action?agentId=${encodeURIComponent(agent.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agent.id, action: 'dispatch', runId, taskTitle: params.taskTitle }),
      })
      .catch(() => undefined);
  }
  await store.updateAgentStatus(agent.id, 'busy', null);
  await kv.syncAgentConfig(agent.id, {
    id: agent.id,
    name: agent.name,
    runtimeKind: agent.runtimeKind,
    provider: agent.provider,
    modelName: agent.modelName,
    configVersion: agent.configVersion,
  });

  let outputSummary = '';
  let status: AgentRunRecord['status'] = 'completed';
  let errorMessage: string | null = null;
  let tokensUsed = 0;

  try {
    if (agent.provider === 'gemini') {
      const res = await providerPool.generateGeminiContent({
        model: agent.modelName || undefined,
        contents: params.prompt,
        systemInstruction: `أنت الوكيل "${agent.name}". التخصص: ${agent.specialty}. أجب باختصار عربي واضح ودقيق.`,
      });
      outputSummary = res.text || 'تم التنفيذ عبر Gemini.';
      tokensUsed = Math.max(20, Math.round((params.prompt.length + outputSummary.length) / 3.5));
      logs.push({ atMs: Date.now(), level: 'info', message: `استجابة Gemini عبر المفتاح ${res.maskedHint}.` });
    } else if (agent.provider === 'groq') {
      const res = await providerPool.runWithGroqChat({
        model: agent.modelName || undefined,
        messages: [
          { role: 'system', content: `أنت الوكيل "${agent.name}". التخصص: ${agent.specialty}. أجب بالعربية بدقة.` },
          { role: 'user', content: params.prompt },
        ],
      });
      outputSummary = res.text || 'تم التنفيذ عبر Groq.';
      tokensUsed = Math.max(20, Math.round((params.prompt.length + outputSummary.length) / 3.5));
      logs.push({ atMs: Date.now(), level: 'info', message: `استجابة Groq عبر المفتاح ${res.maskedHint}.` });
    } else if (agent.provider === 'openclaw') {
      status = 'waiting_approval';
      outputSummary = 'تم تجهيز المهمة لبوابة OpenClaw على خادم Linux، وتخضع لتفويض Android عند تنفيذ أوامر الجهاز.';
      logs.push({
        atMs: Date.now(),
        level: 'info',
        message: 'توجيه المهمة عبر عقدة Linux / OpenClaw مع احترام بوابة الموافقة على Android.',
      });
    } else {
      const aiRes = await runWorkersAiInference({
        env,
        prompt: params.prompt,
        systemPrompt: `أنت الوكيل "${agent.name}". التخصص: ${agent.specialty}. أجب بالعربية باختصار واضح.`,
        model: agent.modelName,
        fetchImpl: params.fetchImpl,
      });
      if (!aiRes.ok) {
        status = 'failed';
        errorMessage = aiRes.error || 'تعذر تشغيل Cloudflare Workers AI.';
        outputSummary = errorMessage;
        logs.push({ atMs: Date.now(), level: 'error', message: errorMessage });
      } else {
        outputSummary = aiRes.text;
        tokensUsed = aiRes.tokensEstimate;
        logs.push({
          atMs: Date.now(),
          level: 'info',
          message: `استجابة Cloudflare Workers AI (${aiRes.mode}${aiRes.gatewayUsed ? ' + AI Gateway' : ''}).`,
        });
      }
    }
  } catch (err) {
    status = 'failed';
    errorMessage =
      err instanceof ProviderExecutionError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'فشل تنفيذ مهمة الوكيل.';
    outputSummary = errorMessage;
    logs.push({ atMs: Date.now(), level: 'error', message: errorMessage });
  }

  const finishedAtMs = Date.now();
  const run: AgentRunRecord = {
    id: runId,
    agentId: agent.id,
    taskTitle: params.taskTitle,
    inputPayload: params.inputPayload ?? { prompt: params.prompt },
    status,
    executionTarget: agent.executionTarget,
    providerUsed: agent.provider,
    modelUsed: agent.modelName,
    tokensUsed,
    durationMs: Math.max(1, finishedAtMs - startedAtMs),
    outputSummary,
    errorMessage,
    stageLogs: logs,
    startedAtMs,
    finishedAtMs,
  };
  await store.saveAgentRun(run);
  await store.incrementAgentUsage(agent.id, tokensUsed);

  const finalAgentStatus =
    status === 'failed' ? 'error' : status === 'waiting_approval' ? 'waiting_approval' : 'idle';
  if (doStub) {
    await doStub
      .fetch(`https://agent.internal/internal/action?agentId=${encodeURIComponent(agent.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: agent.id,
          action: status === 'failed' ? 'fail' : status === 'waiting_approval' ? 'await_approval' : 'complete',
          runId,
          error: errorMessage,
        }),
      })
      .catch(() => undefined);
  }
  const updatedAgent = (await store.updateAgentStatus(agent.id, finalAgentStatus, errorMessage)) ?? agent;
  return { ok: status !== 'failed', run, agent: updatedAgent };
}
