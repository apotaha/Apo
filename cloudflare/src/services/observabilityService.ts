import type { MadarWorkerEnv } from '../types.ts';

export class ObservabilityService {
  private readonly env: MadarWorkerEnv;

  constructor(env: MadarWorkerEnv) {
    this.env = env;
  }

  public isAnalyticsEngineBound(): boolean {
    return Boolean(this.env.MADAR_ANALYTICS);
  }

  public recordMetric(params: {
    category: string;
    action: string;
    status: string;
    durationMs?: number;
    tokens?: number;
  }): void {
    if (!this.env.MADAR_ANALYTICS) return;
    try {
      this.env.MADAR_ANALYTICS.writeDataPoint({
        blobs: [params.category, params.action, params.status],
        doubles: [Number(params.durationMs ?? 0), Number(params.tokens ?? 0)],
        indexes: [params.category],
      });
    } catch {
      // Non-fatal telemetry write
    }
  }

  public getCloudflareServicesMatrix() {
    return [
      {
        id: 'workers',
        name: 'Cloudflare Workers',
        status: 'active',
        bound: true,
        detail: 'بيئة التشغيل الرئيسية للـ API وتنسيق الحافة',
      },
      {
        id: 'd1',
        name: 'Cloudflare D1',
        status: this.env.DB ? 'active' : 'unconfigured',
        bound: Boolean(this.env.DB),
        detail: 'قاعدة البيانات الرئيسية للجلسات والمفاتيح المشفرة والوكلاء وسجلات التدقيق',
      },
      {
        id: 'kv',
        name: 'Cloudflare KV',
        status: this.env.MADAR_KV ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_KV),
        detail: 'تخزين الإعدادات السريعة وحالات التوجيه والـ TTL بدون أي أسرار',
      },
      {
        id: 'r2',
        name: 'Cloudflare R2',
        status: this.env.MADAR_R2 ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_R2),
        detail: 'تخزين الكائنات والنسخ الاحتياطية وملفات الوسائط الخاصة',
      },
      {
        id: 'durable_objects',
        name: 'Durable Objects (Hub & AgentDO)',
        status: this.env.MADAR_DEVICE_HUB || this.env.MADAR_AGENT_DO ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_DEVICE_HUB || this.env.MADAR_AGENT_DO),
        detail: 'إدارة الجلسات الحية WebSocket وحالة كل وكيل بآلة حالات 9 مراحل',
      },
      {
        id: 'queues',
        name: 'Cloudflare Queues',
        status: this.env.MADAR_AGENT_QUEUE ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_AGENT_QUEUE),
        detail: 'معالجة المهام غير المتزامنة مع Retry و Dead-Letter Queue',
      },
      {
        id: 'workflows',
        name: 'Cloudflare Workflows',
        status: this.env.MADAR_TASK_WORKFLOW ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_TASK_WORKFLOW),
        detail: 'تشغيل المهام المتعددة الخطوات مع بوابة استئذان Android',
      },
      {
        id: 'workers_ai',
        name: 'Workers AI',
        status: this.env.AI ? 'active' : this.env.CLOUDFLARE_API_TOKEN ? 'rest_configured' : 'unconfigured',
        bound: Boolean(this.env.AI),
        detail: 'تشغيل نماذج الاستدلال والتضمين الدلالي @cf/*',
      },
      {
        id: 'ai_gateway',
        name: 'AI Gateway',
        status: (this.env.AI_GATEWAY_ID || '').trim() ? 'active' : 'unconfigured',
        bound: Boolean((this.env.AI_GATEWAY_ID || '').trim()),
        detail: 'بوابة توجيه ومراقبة وحماية استدعاءات النماذج',
      },
      {
        id: 'vectorize',
        name: 'Cloudflare Vectorize',
        status: this.env.MADAR_VECTORIZE ? 'active' : 'd1_fallback',
        bound: Boolean(this.env.MADAR_VECTORIZE),
        detail: 'الذاكرة الدلالية المعزولة لكل مشروع ووكيل',
      },
      {
        id: 'browser_rendering',
        name: 'Browser Rendering',
        status: this.env.MADAR_BROWSER ? 'active' : 'http_guard_fallback',
        bound: Boolean(this.env.MADAR_BROWSER),
        detail: 'فحص صفحات الويب مع منع SSRF وتصعيد الجلسات المستمرة إلى Linux',
      },
      {
        id: 'analytics_engine',
        name: 'Analytics Engine',
        status: this.env.MADAR_ANALYTICS ? 'active' : 'unconfigured',
        bound: Boolean(this.env.MADAR_ANALYTICS),
        detail: 'تجميع قياسات الأداء والأحداث التشغيلية',
      },
    ];
  }
}
