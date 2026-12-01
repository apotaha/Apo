import type {
  AgentActionEvent,
  AgentStatus,
  BrowserTabItem,
  DeliverableArtifact,
  EngineConnectionStatus,
  ProjectFileNode,
  TaskStatus,
  TerminalLogEntry,
} from '../types/workspace';

/**
 * Real-Time Execution Engine Event Protocol
 * Ready to bind with OpenClaw, Playwright Server, or Cloudflare Durable Objects via WebSocket / WebRTC.
 * No fake background events are emitted; events arrive only when connected to a real backend endpoint.
 */
export type EngineStreamEvent =
  | {
      type: 'connection_state';
      status: EngineConnectionStatus;
      message: string;
    }
  | {
      type: 'agent_status';
      agentId: string;
      status: AgentStatus;
      currentTaskTitle?: string;
    }
  | {
      type: 'task_status';
      taskId: string;
      status: TaskStatus;
      progress: number;
      currentStepTitle?: string;
    }
  | {
      type: 'browser_frame';
      taskId: string;
      frameDataUrl: string;
      url: string;
      title: string;
    }
  | {
      type: 'browser_pointer';
      taskId: string;
      xPercent: number;
      yPercent: number;
      action: 'move' | 'click';
      targetLabel?: string;
    }
  | {
      type: 'browser_keyboard';
      taskId: string;
      fieldId: string;
      fieldLabel: string;
      text: string;
    }
  | {
      type: 'browser_tabs';
      taskId: string;
      tabs: BrowserTabItem[];
    }
  | {
      type: 'agent_action';
      taskId: string;
      event: AgentActionEvent;
    }
  | {
      type: 'terminal_log';
      taskId: string;
      entry: TerminalLogEntry;
    }
  | {
      type: 'file_tree_update';
      taskId: string;
      fileTree: ProjectFileNode[];
    }
  | {
      type: 'artifact_ready';
      artifact: DeliverableArtifact;
    };

export type EngineEventListener = (event: EngineStreamEvent) => void;

export class ExecutionEngineClient {
  private socket: WebSocket | null = null;
  private wsEndpoint = '';
  private webrtcUrl = '';
  private status: EngineConnectionStatus = 'disconnected';
  private listeners = new Set<EngineEventListener>();

  public subscribe(listener: EngineEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: EngineStreamEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }

  public getStatus(): EngineConnectionStatus {
    return this.status;
  }

  public getEndpoints(): { wsEndpoint: string; webrtcUrl: string } {
    return { wsEndpoint: this.wsEndpoint, webrtcUrl: this.webrtcUrl };
  }

  public configureEndpoints(wsEndpoint: string, webrtcUrl = ''): void {
    this.wsEndpoint = wsEndpoint.trim();
    this.webrtcUrl = webrtcUrl.trim();
  }

  public connect(wsEndpoint?: string): void {
    const target = (wsEndpoint ?? this.wsEndpoint).trim();
    if (!target || !/^wss?:\/\//i.test(target)) {
      this.status = 'disconnected';
      this.emit({
        type: 'connection_state',
        status: 'disconnected',
        message: 'يرجى إدخال رابط WebSocket صالح (wss://) للاتصال بمحرك التنفيذ الحقيقي.',
      });
      return;
    }
    if (!/^wss:\/\//i.test(target) && !/^ws:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/i.test(target)) {
      this.status = 'error';
      this.emit({
        type: 'connection_state',
        status: 'error',
        message: 'يجب استخدام بروتوكول WSS المشفر (wss://) للاتصالات الخارجية الآمنة.',
      });
      return;
    }

    this.disconnect();
    this.wsEndpoint = target;
    this.status = 'connecting';
    this.emit({
      type: 'connection_state',
      status: 'connecting',
      message: `جاري محاولة الاتصال بالمحرك السحابي (${target})...`,
    });

    try {
      const ws = new WebSocket(target);
      this.socket = ws;

      ws.onopen = () => {
        this.status = 'connected';
        this.emit({
          type: 'connection_state',
          status: 'connected',
          message: 'تم الاتصال بمحرك التنفيذ عبر WebSocket بنجاح.',
        });
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data)) as EngineStreamEvent;
          if (parsed && typeof parsed.type === 'string') {
            this.emit(parsed);
          }
        } catch {
          // Ignore malformed stream frames
        }
      };

      ws.onerror = () => {
        this.status = 'error';
        this.emit({
          type: 'connection_state',
          status: 'error',
          message: 'تعذر الاتصال بنقطة WebSocket. تأكد من تشغيل محرك التنفيذ (OpenClaw / Playwright).',
        });
      };

      ws.onclose = () => {
        if (this.status === 'connected' || this.status === 'connecting') {
          this.status = 'disconnected';
          this.emit({
            type: 'connection_state',
            status: 'disconnected',
            message: 'تم إغلاق الاتصال مع محرك التنفيذ.',
          });
        }
      };
    } catch {
      this.status = 'error';
      this.emit({
        type: 'connection_state',
        status: 'error',
        message: 'فشل إنشاء جلسة WebSocket مع المحرك.',
      });
    }
  }

  public disconnect(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.status = 'disconnected';
  }

  public sendBrowserNavigation(taskId: string, direction: 'back' | 'forward' | 'refresh' | string): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(
        JSON.stringify({ type: 'browser_control', taskId, action: direction })
      );
    }
  }

  public sendTerminalCommand(taskId: string, command: string): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(
        JSON.stringify({ type: 'terminal_exec', taskId, command })
      );
    }
  }
}

export const executionEngineClient = new ExecutionEngineClient();
