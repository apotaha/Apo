import { DurableObject } from 'cloudflare:workers';
import type { MadarWorkerEnv, UnifiedAgentLifecycleStatus } from '../types.ts';

export interface AgentDoSnapshot {
  agentId: string;
  status: UnifiedAgentLifecycleStatus;
  activeRunId: string | null;
  activeTaskTitle: string | null;
  lastError: string | null;
  lastTransitionAtMs: number;
  lastHeartbeatMs: number;
  runCount: number;
  connectedWsCount: number;
  recentEvents: Array<{
    atMs: number;
    from: UnifiedAgentLifecycleStatus;
    to: UnifiedAgentLifecycleStatus;
    reason: string;
  }>;
}

const VALID_TRANSITIONS: Record<UnifiedAgentLifecycleStatus, UnifiedAgentLifecycleStatus[]> = {
  offline: ['starting', 'running', 'idle', 'paused', 'error'],
  starting: ['running', 'idle', 'busy', 'error', 'stopping', 'offline'],
  running: ['idle', 'busy', 'waiting_approval', 'paused', 'stopping', 'error', 'offline'],
  idle: ['running', 'busy', 'waiting_approval', 'paused', 'stopping', 'error', 'offline'],
  busy: ['idle', 'running', 'waiting_approval', 'paused', 'stopping', 'error', 'offline'],
  waiting_approval: ['busy', 'running', 'idle', 'paused', 'stopping', 'error', 'offline'],
  paused: ['starting', 'running', 'idle', 'stopping', 'offline', 'error'],
  stopping: ['offline', 'idle', 'error'],
  error: ['starting', 'idle', 'running', 'paused', 'offline'],
};

/**
 * Per-agent Durable Object implementing a 9-state lifecycle state machine,
 * active run lock, Hibernation WebSocket status subscribers, and alarm cleanup.
 */
export class MadarAgentDO extends DurableObject<MadarWorkerEnv> {
  private readonly storageKey = 'madar_agent_do_state_v1';

  private async loadState(agentIdFallback = 'default'): Promise<AgentDoSnapshot> {
    const stored = await this.ctx.storage.get<AgentDoSnapshot>(this.storageKey);
    if (stored) {
      return {
        ...stored,
        connectedWsCount: this.ctx.getWebSockets().length,
      };
    }
    const now = Date.now();
    return {
      agentId: agentIdFallback,
      status: 'offline',
      activeRunId: null,
      activeTaskTitle: null,
      lastError: null,
      lastTransitionAtMs: now,
      lastHeartbeatMs: now,
      runCount: 0,
      connectedWsCount: this.ctx.getWebSockets().length,
      recentEvents: [],
    };
  }

  private async saveState(state: AgentDoSnapshot): Promise<void> {
    const trimmed: AgentDoSnapshot = {
      ...state,
      connectedWsCount: this.ctx.getWebSockets().length,
      recentEvents: state.recentEvents.slice(0, 25),
    };
    await this.ctx.storage.put(this.storageKey, trimmed);
    this.broadcast({ type: 'agent_do_state', state: trimmed });
  }

  private broadcast(payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(serialized);
      } catch {
        // Ignore stale socket
      }
    }
  }

  private transition(
    state: AgentDoSnapshot,
    next: UnifiedAgentLifecycleStatus,
    reason: string,
    overrides: Partial<AgentDoSnapshot> = {}
  ): { ok: true; state: AgentDoSnapshot } | { ok: false; error: string } {
    if (state.status !== next && !VALID_TRANSITIONS[state.status]?.includes(next)) {
      return {
        ok: false,
        error: `انتقال الحالة غير مسموح من ${state.status} إلى ${next}.`,
      };
    }
    const now = Date.now();
    const updated: AgentDoSnapshot = {
      ...state,
      ...overrides,
      status: next,
      lastTransitionAtMs: now,
      lastHeartbeatMs: now,
      recentEvents: [
        { atMs: now, from: state.status, to: next, reason },
        ...state.recentEvents,
      ].slice(0, 25),
    };
    return { ok: true, state: updated };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const agentIdParam = url.searchParams.get('agentId') || 'agent';

    if (url.pathname === '/internal/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      const state = await this.loadState(agentIdParam);
      server.send(JSON.stringify({ type: 'agent_do_state', state }));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'GET' && url.pathname === '/internal/state') {
      const state = await this.loadState(agentIdParam);
      return Response.json({ ok: true, state });
    }

    if (request.method === 'POST' && url.pathname === '/internal/action') {
      const body = (await request.json().catch(() => ({}))) as {
        agentId?: string;
        action?: 'start' | 'stop' | 'restart' | 'pause' | 'resume' | 'dispatch' | 'complete' | 'cancel' | 'fail' | 'heartbeat' | 'await_approval';
        runId?: string;
        taskTitle?: string;
        error?: string;
      };
      const state = await this.loadState(body.agentId || agentIdParam);
      const action = body.action || 'heartbeat';

      if (action === 'heartbeat') {
        const next = { ...state, lastHeartbeatMs: Date.now() };
        await this.saveState(next);
        return Response.json({ ok: true, state: next });
      }

      let result: { ok: true; state: AgentDoSnapshot } | { ok: false; error: string };
      switch (action) {
        case 'start':
          result = this.transition(state, 'running', 'تشغيل الوكيل السحابي', {
            lastError: null,
          });
          break;
        case 'stop':
          result = this.transition(state, 'offline', 'إيقاف الوكيل يدوياً', {
            activeRunId: null,
            activeTaskTitle: null,
          });
          break;
        case 'restart':
          result = this.transition(
            { ...state, status: 'starting', activeRunId: null, activeTaskTitle: null },
            'running',
            'إعادة تشغيل الوكيل السحابي',
            { lastError: null }
          );
          break;
        case 'pause':
          result = this.transition(state, 'paused', 'إيقاف مؤقت للوكيل');
          break;
        case 'resume':
          result = this.transition(state, 'idle', 'استئناف جاهزية الوكيل');
          break;
        case 'dispatch':
          result = this.transition(state, 'busy', `تنفيذ مهمة: ${body.taskTitle || 'مهمة سحابية'}`, {
            activeRunId: body.runId || `run_${Date.now()}`,
            activeTaskTitle: body.taskTitle || 'مهمة وكيل',
            lastError: null,
            runCount: state.runCount + 1,
          });
          break;
        case 'await_approval':
          result = this.transition(state, 'waiting_approval', 'بانتظار موافقة العميد من Android', {
            activeRunId: body.runId || state.activeRunId,
            activeTaskTitle: body.taskTitle || state.activeTaskTitle,
          });
          break;
        case 'complete':
          result = this.transition(state, 'idle', 'اكتمال تنفيذ المهمة بنجاح', {
            activeRunId: null,
            activeTaskTitle: null,
            lastError: null,
          });
          break;
        case 'cancel':
          result = this.transition(state, 'idle', 'إلغاء المهمة الجارية', {
            activeRunId: null,
            activeTaskTitle: null,
          });
          break;
        case 'fail':
          result = this.transition(state, 'error', body.error || 'خطأ أثناء التنفيذ', {
            activeRunId: null,
            activeTaskTitle: null,
            lastError: body.error || 'خطأ أثناء التنفيذ',
          });
          break;
        default:
          return Response.json({ ok: false, error: 'إجراء غير معروف للوكيل.' }, { status: 400 });
      }

      if (!result.ok) {
        return Response.json({ ok: false, error: result.error }, { status: 409 });
      }
      await this.saveState(result.state);
      return Response.json({ ok: true, state: result.state });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    try {
      const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
      const parsed = JSON.parse(text) as { type?: string };
      if (parsed.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', atMs: Date.now() }));
      }
    } catch {
      // Ignore invalid client frame
    }
  }

  async webSocketClose(): Promise<void> {
    // State updates naturally on next query
  }
}
