import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { randomHex } from '../cryptoWeb.ts';
import { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { MadarWorkerEnv, WorkflowRunRecord, WorkflowStepState } from '../types.ts';

export interface MadarWorkflowParams {
  workflowId?: string;
  workflowName: string;
  agentId?: string | null;
  requiresApproval?: boolean;
  steps?: string[];
  payload?: Record<string, unknown>;
}

export async function runMadarTaskWorkflowSteps(params: {
  store: D1AgentsAndInfraStore;
  workflowId: string;
  workflowName: string;
  agentId?: string | null;
  requiresApproval?: boolean;
  stepNames?: string[];
  payload?: Record<string, unknown>;
}): Promise<WorkflowRunRecord> {
  const existing = await params.store.getWorkflowRun(params.workflowId);
  if (existing?.status === 'cancelled') {
    return existing;
  }

  const names =
    params.stepNames && params.stepNames.length > 0
      ? params.stepNames.slice(0, 8)
      : [
          'تحضير السياق والتحقق من الصلاحيات',
          'التنفيذ السحابي المرحلي',
          'التدقيق والحفظ في D1',
        ];

  const steps: WorkflowStepState[] = names.map((name) => ({
    name,
    status: 'pending',
    detail: '',
  }));

  const now0 = Date.now();
  const baseRun: WorkflowRunRecord = existing ?? {
    id: params.workflowId,
    workflowName: params.workflowName,
    agentId: params.agentId ?? null,
    status: 'running',
    currentStep: steps[0].name,
    steps,
    payload: params.payload ?? {},
    result: null,
    errorMessage: null,
    createdAtMs: now0,
    updatedAtMs: now0,
  };
  await params.store.saveWorkflowRun(baseRun);

  for (let i = 0; i < steps.length; i += 1) {
    const latest = await params.store.getWorkflowRun(params.workflowId);
    if (latest?.status === 'cancelled') {
      return latest;
    }

    const isApprovalGate = params.requiresApproval && i === steps.length - 1;
    steps[i] = {
      name: steps[i].name,
      status: isApprovalGate ? 'waiting_approval' : 'completed',
      detail: isApprovalGate
        ? 'بانتظار موافقة العميد الفردية قبل استكمال الخطوة الحساسة.'
        : `تم تنفيذ المرحلة (${steps[i].name}) بنجاح.`,
      atMs: Date.now(),
    };

    const runState: WorkflowRunRecord = {
      ...baseRun,
      status: isApprovalGate ? 'waiting_approval' : i === steps.length - 1 ? 'completed' : 'running',
      currentStep: steps[i].name,
      steps: [...steps],
      result:
        !isApprovalGate && i === steps.length - 1
          ? { ok: true, completedSteps: steps.length, completedAtMs: Date.now() }
          : null,
      updatedAtMs: Date.now(),
    };
    await params.store.saveWorkflowRun(runState);

    if (isApprovalGate) {
      return runState;
    }
  }

  return (await params.store.getWorkflowRun(params.workflowId)) ?? baseRun;
}

export async function startOrCreateWorkflowRun(params: {
  env: MadarWorkerEnv;
  store: D1AgentsAndInfraStore;
  input: MadarWorkflowParams;
}): Promise<{ ok: true; executedViaBinding: boolean; workflow: WorkflowRunRecord }> {
  const workflowId = (params.input.workflowId || `wf_${randomHex(6)}`).trim();
  const nowMs = Date.now();

  if (params.env.MADAR_TASK_WORKFLOW) {
    const names =
      params.input.steps && params.input.steps.length > 0
        ? params.input.steps.slice(0, 8)
        : ['تحضير السياق والتحقق من الصلاحيات', 'التنفيذ السحابي المرحلي', 'التدقيق والحفظ في D1'];

    const initial: WorkflowRunRecord = {
      id: workflowId,
      workflowName: params.input.workflowName || 'madar-agent-workflow',
      agentId: params.input.agentId ?? null,
      status: 'queued',
      currentStep: names[0],
      steps: names.map((name) => ({ name, status: 'pending', detail: '' })),
      payload: params.input.payload ?? {},
      result: null,
      errorMessage: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await params.store.saveWorkflowRun(initial);
    await params.env.MADAR_TASK_WORKFLOW.create({
      id: workflowId,
      params: { ...params.input, workflowId },
    });
    return { ok: true, executedViaBinding: true, workflow: initial };
  }

  const workflow = await runMadarTaskWorkflowSteps({
    store: params.store,
    workflowId,
    workflowName: params.input.workflowName || 'madar-agent-workflow',
    agentId: params.input.agentId ?? null,
    requiresApproval: params.input.requiresApproval,
    stepNames: params.input.steps,
    payload: params.input.payload,
  });
  return { ok: true, executedViaBinding: false, workflow };
}

export class MadarTaskWorkflow extends WorkflowEntrypoint<MadarWorkerEnv, MadarWorkflowParams> {
  async run(event: WorkflowEvent<MadarWorkflowParams>, step: WorkflowStep): Promise<unknown> {
    const store = new D1AgentsAndInfraStore(this.env.DB);
    const workflowId = event.payload.workflowId || event.instanceId;

    const result = await step.do('execute-madar-workflow', async () => {
      const wf = await runMadarTaskWorkflowSteps({
        store,
        workflowId,
        workflowName: event.payload.workflowName || 'madar-agent-workflow',
        agentId: event.payload.agentId ?? null,
        requiresApproval: event.payload.requiresApproval,
        stepNames: event.payload.steps,
        payload: event.payload.payload,
      });
      return JSON.parse(JSON.stringify(wf)) as Record<string, any>;
    });

    return result;
  }
}
