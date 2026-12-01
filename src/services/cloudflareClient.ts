import type {
  AgentTask,
  IntegrationConfig,
  IntegrationProviderId,
  NewTaskDraft,
} from '../types/workspace';

export interface CloudflareClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export interface CloudDispatchResponse<T> {
  ok: boolean;
  mode: 'demo' | 'remote';
  message: string;
  timestamp: string;
  data?: T;
}

export interface CloudHealthCheckResult {
  provider: IntegrationProviderId;
  reachable: boolean;
  mode: 'demo' | 'remote';
  message: string;
  checkedAt: string;
}

/**
 * Independent API Client designed to communicate with Cloudflare Workers / OpenClaw / GitHub
 * backend proxies. It intentionally stores NO API keys, tokens, or passwords in the browser;
 * authentication must be handled via HttpOnly sessions or server-side Worker secrets.
 */
export class CloudflareWorkspaceClient {
  private baseUrl: string;
  private timeoutMs: number;

  constructor(options: CloudflareClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  public setBaseUrl(url: string): void {
    this.baseUrl = url.trim().replace(/\/+$/, '');
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public isRemoteConfigured(): boolean {
    if (!this.baseUrl) return false;
    try {
      const parsed = new URL(this.baseUrl);
      if (parsed.protocol === 'https:') return true;
      return (
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      );
    } catch {
      return false;
    }
  }

  private async requestJson<T>(
    path: string,
    init?: RequestInit
  ): Promise<CloudDispatchResponse<T>> {
    if (!this.isRemoteConfigured()) {
      return {
        ok: false,
        mode: 'demo',
        message: 'لم يتم ربط عنوان خادم Cloudflare Worker بعد — يعمل التطبيق حالياً ببيانات تجريبية.',
        timestamp: new Date().toISOString(),
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          ok: false,
          mode: 'remote',
          message: `تعذر إتمام الطلب عبر الخادم السحابي (HTTP ${response.status}).`,
          timestamp: new Date().toISOString(),
        };
      }

      const payload = (await response.json()) as T;
      return {
        ok: true,
        mode: 'remote',
        message: 'تم التنفيذ بنجاح عبر المحرك السحابي.',
        timestamp: new Date().toISOString(),
        data: payload,
      };
    } catch (error) {
      const reason =
        error instanceof Error && error.name === 'AbortError'
          ? 'انتهت مهلة الاتصال بالخادم السحابي.'
          : 'تعذر الوصول إلى نقطة النهاية المحددة. تأكد من تفعيل الخادم وسياسة CORS.';

      return {
        ok: false,
        mode: 'remote',
        message: reason,
        timestamp: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async testIntegrationConnection(
    config: IntegrationConfig
  ): Promise<CloudHealthCheckResult> {
    const checkedAt = new Date().toISOString();

    if (!config.endpointUrl || !/^https?:\/\//i.test(config.endpointUrl)) {
      return {
        provider: config.id,
        reachable: false,
        mode: 'demo',
        message: 'لا يوجد رابط نقطة نهاية صالح؛ الوضع التجريبي نشط دون اتصال فعلي.',
        checkedAt,
      };
    }

    // Attempt lightweight health probe only when user explicitly configured a real endpoint
    if (this.isRemoteConfigured()) {
      const result = await this.requestJson<{ status: string }>(
        `/api/integrations/${config.id}/health`,
        { method: 'GET' }
      );
      return {
        provider: config.id,
        reachable: result.ok,
        mode: 'remote',
        message: result.message,
        checkedAt,
      };
    }

    return {
      provider: config.id,
      reachable: false,
      mode: 'demo',
      message: 'تم حفظ الإعدادات محلياً. يتطلب الفحص الفعلي تشغيل بوابة Cloudflare Worker.',
      checkedAt,
    };
  }

  public async dispatchNewTask(
    draft: NewTaskDraft
  ): Promise<CloudDispatchResponse<{ taskId: string }>> {
    if (!this.isRemoteConfigured()) {
      return {
        ok: true,
        mode: 'demo',
        message: 'تم إنشاء المهمة داخل بيئة العرض التجريبية (لم يتم الإرسال إلى محرك سحابي خارجي).',
        timestamp: new Date().toISOString(),
      };
    }

    return this.requestJson<{ taskId: string }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(draft),
    });
  }

  public async sendTaskCommand(
    taskId: string,
    command: string
  ): Promise<CloudDispatchResponse<AgentTask>> {
    if (!this.isRemoteConfigured()) {
      return {
        ok: true,
        mode: 'demo',
        message: 'تم تسجيل الأمر في سجل الجلسة التجريبية فقط.',
        timestamp: new Date().toISOString(),
      };
    }

    return this.requestJson<AgentTask>(`/api/tasks/${encodeURIComponent(taskId)}/commands`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    });
  }
}

export const cloudflareClient = new CloudflareWorkspaceClient();
