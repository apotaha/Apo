import type {
  AgentTask,
  WhatsAppConfig,
  WhatsAppLinkDetail,
  WhatsAppReportRecord,
} from '../types/workspace';
import { resolveApiUrl } from './apiBaseUrl';

const WHATSAPP_CONFIG_STORAGE = 'madar_whatsapp_config_v1';
const WHATSAPP_OUTBOX_STORAGE = 'madar_whatsapp_outbox_v1';

export const DEFAULT_WHATSAPP_NUMBER = '01202592004';

export const DEFAULT_WHATSAPP_CONFIG: WhatsAppConfig = {
  phoneNumber: DEFAULT_WHATSAPP_NUMBER,
  autoPrepareOnTaskComplete: true,
  autoPrepareOnAlert: true,
  gatewayWebhookUrl: '',
};

/**
 * Normalizes Egyptian local numbers like 01202592004 to international digits (201202592004)
 * while preserving numbers that already include a country code.
 */
export function normalizeWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '201202592004';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) {
    return `2${digits}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `20${digits}`;
  }
  return digits;
}

export function buildWaMeUrl(rawPhone: string, messageText: string): string {
  const international = normalizeWhatsAppDigits(rawPhone);
  return `https://wa.me/${international}?text=${encodeURIComponent(messageText)}`;
}

export function extractDetailedTaskLinks(task: AgentTask): WhatsAppLinkDetail[] {
  const links: WhatsAppLinkDetail[] = [];
  const seen = new Set<string>();

  const pushLink = (label: string, url: string, explanation: string) => {
    const cleanUrl = url.trim();
    if (!cleanUrl || seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    links.push({ label, url: cleanUrl, explanation });
  };

  if (task.previewResultUrl) {
    pushLink(
      'رابط المعاينة النهائية للمشروع',
      task.previewResultUrl,
      `هذا هو رابط المعاينة المباشر الناتج عن تنفيذ مهمة "${task.title}" لمشروع (${task.projectName}). ${task.previewResultSummary}`
    );
  }

  if (task.browserSession.currentUrl) {
    const latestBrowserEvent = task.browserSession.actionEvents[0];
    pushLink(
      `رابط جلسة المتصفح الحالية (${task.browserSession.pageTitle})`,
      task.browserSession.currentUrl,
      `الصفحة النشطة التي عمل عليها الوكيل (${task.agentName}) داخل المتصفح المباشر${
        latestBrowserEvent
          ? `؛ وآخر إجراء تم عليها هو: "${latestBrowserEvent.detail}"`
          : ''
      }.`
    );
  }

  for (const tab of task.browserSession.tabs) {
    pushLink(
      `تبويب المتصفح: ${tab.title}`,
      tab.url,
      `تبويب عمل مرتبط بمهمة "${task.title}" استخدمه الوكيل لمراجعة الصفحة والتحقق من المحتوى أو العناصر التفاعلية.`
    );
  }

  return links;
}

export function buildDetailedTaskWhatsAppReport(
  task: AgentTask,
  config: WhatsAppConfig,
  eventSummary = 'تقرير حالة المهمة والروابط المنفذة'
): WhatsAppReportRecord {
  const links = extractDetailedTaskLinks(task);
  const completedSteps = task.steps.filter((s) => s.status === 'completed');
  const currentStep = task.steps.find((s) => s.status === 'current');

  const statusArabic =
    task.status === 'completed'
      ? 'مكتملة'
      : task.status === 'paused'
        ? 'متوقفة بانتظار قرارك'
        : task.status === 'failed'
          ? 'تحتاج مراجعة'
          : task.status === 'scheduled'
            ? 'مجدولة'
            : 'نشطة قيد التنفيذ';

  const lines: string[] = [
    '🤖 تقرير الوكيل الذكي — AI Agent Workspace',
    `📌 الحدث: ${eventSummary}`,
    `📝 المهمة: ${task.title}`,
    `📁 المشروع: ${task.projectName} | الوكيل: ${task.agentName}`,
    `📊 الحالة: ${statusArabic} (${task.progress}%)`,
    '',
    '🔗 الروابط الناتجة والشرح التفصيلي للعملية:',
  ];

  if (links.length === 0) {
    lines.push('• لا توجد روابط خارجية منشأة لهذه المهمة بعد.');
  } else {
    links.forEach((item, index) => {
      lines.push(`${index + 1}) ${item.label}`);
      lines.push(`الرابط: ${item.url}`);
      lines.push(`الشرح التفصيلي: ${item.explanation}`);
      lines.push('');
    });
  }

  if (completedSteps.length > 0 || currentStep) {
    lines.push('⚙️ ملخص خطوات التنفيذ:');
    completedSteps.forEach((step) => {
      lines.push(`✅ ${step.title}`);
    });
    if (currentStep) {
      lines.push(`⏳ المرحلة الحالية: ${currentStep.title}`);
    }
  }

  const messageText = lines.join('\n').trim();
  const international = normalizeWhatsAppDigits(config.phoneNumber);

  return {
    id: `wa-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    taskId: task.id,
    taskTitle: task.title,
    recipientDisplay: config.phoneNumber || DEFAULT_WHATSAPP_NUMBER,
    recipientInternational: `+${international}`,
    eventSummary,
    links,
    messageText,
    waMeUrl: buildWaMeUrl(config.phoneNumber, messageText),
    status: 'prepared_for_whatsapp_link',
    createdAt: new Date().toTimeString().slice(0, 8),
  };
}

export function buildCustomAgentWhatsAppReport(options: {
  config: WhatsAppConfig;
  taskId?: string;
  title: string;
  eventSummary: string;
  userPrompt?: string;
  replyText: string;
  links?: WhatsAppLinkDetail[];
}): WhatsAppReportRecord {
  const { config, taskId, title, eventSummary, userPrompt, replyText, links = [] } = options;
  const lines: string[] = [
    '🤖 رد تلقائي من الوكيل — AI Agent Workspace',
    `📌 ${eventSummary}: ${title}`,
  ];
  if (userPrompt) {
    lines.push(`🗣️ طلبك: ${userPrompt}`);
  }
  lines.push('');
  lines.push('💬 الرد والتفاصيل:');
  lines.push(replyText);

  if (links.length > 0) {
    lines.push('');
    lines.push('🔗 الروابط والمصادر:');
    links.forEach((lnk, idx) => {
      lines.push(`${idx + 1}) ${lnk.label}`);
      lines.push(`الرابط: ${lnk.url}`);
      if (lnk.explanation) lines.push(`الشرح: ${lnk.explanation}`);
    });
  }

  const messageText = lines.join('\n').trim();
  const international = normalizeWhatsAppDigits(config.phoneNumber);

  return {
    id: `wa-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    taskId: taskId || `cmd-${Date.now()}`,
    taskTitle: title,
    recipientDisplay: config.phoneNumber || DEFAULT_WHATSAPP_NUMBER,
    recipientInternational: `+${international}`,
    eventSummary,
    links,
    messageText,
    waMeUrl: buildWaMeUrl(config.phoneNumber, messageText),
    status: 'prepared_for_whatsapp_link',
    createdAt: new Date().toTimeString().slice(0, 8),
  };
}

export const whatsappReportService = {
  loadConfig(): WhatsAppConfig {
    if (typeof window === 'undefined') return DEFAULT_WHATSAPP_CONFIG;
    try {
      const raw = window.localStorage.getItem(WHATSAPP_CONFIG_STORAGE);
      if (!raw) return DEFAULT_WHATSAPP_CONFIG;
      const parsed = JSON.parse(raw) as Partial<WhatsAppConfig>;
      return {
        ...DEFAULT_WHATSAPP_CONFIG,
        ...parsed,
        phoneNumber: parsed.phoneNumber?.trim() || DEFAULT_WHATSAPP_NUMBER,
      };
    } catch {
      return DEFAULT_WHATSAPP_CONFIG;
    }
  },

  saveConfig(config: WhatsAppConfig): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(WHATSAPP_CONFIG_STORAGE, JSON.stringify(config));
    } catch {
      // Ignore storage failures
    }
  },

  loadOutbox(): WhatsAppReportRecord[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(WHATSAPP_OUTBOX_STORAGE);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as WhatsAppReportRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveOutbox(records: WhatsAppReportRecord[]): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        WHATSAPP_OUTBOX_STORAGE,
        JSON.stringify(records.slice(0, 20))
      );
    } catch {
      // Ignore storage failures
    }
  },

  async fetchServerStatus(): Promise<{
    cloudApiConfigured: boolean;
    ultramsgConfigured: boolean;
    callmebotConfigured: boolean;
    gatewayConfigured: boolean;
    anyProviderConfigured: boolean;
    agentDisplayNumber: string | null;
  }> {
    try {
      const res = await fetch(resolveApiUrl('/api/whatsapp/status'));
      if (!res.ok) {
        return {
          cloudApiConfigured: false,
          ultramsgConfigured: false,
          callmebotConfigured: false,
          gatewayConfigured: false,
          anyProviderConfigured: false,
          agentDisplayNumber: null,
        };
      }
      return (await res.json()) as {
        cloudApiConfigured: boolean;
        ultramsgConfigured: boolean;
        callmebotConfigured: boolean;
        gatewayConfigured: boolean;
        anyProviderConfigured: boolean;
        agentDisplayNumber: string | null;
      };
    } catch {
      return {
        cloudApiConfigured: false,
        ultramsgConfigured: false,
        callmebotConfigured: false,
        gatewayConfigured: false,
        anyProviderConfigured: false,
        agentDisplayNumber: null,
      };
    }
  },

  async dispatchReport(
    report: WhatsAppReportRecord,
    config: WhatsAppConfig,
    eventKind: 'decision_required' | 'task_completed' | 'manual_report' = 'decision_required'
  ): Promise<WhatsAppReportRecord> {
    // 1. Prefer server-side autonomous Agent WhatsApp sender (/api/whatsapp/send)
    try {
      const serverRes = await fetch(resolveApiUrl('/api/whatsapp/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: report.recipientInternational,
          message: report.messageText,
          eventKind,
          taskTitle: report.taskTitle,
          links: report.links,
        }),
      });
      const serverJson = (await serverRes.json().catch(() => ({}))) as {
        ok?: boolean;
        mode?: string;
        fromDisplayNumber?: string;
        error?: string;
      };

      if (serverRes.ok && serverJson.ok) {
        return {
          ...report,
          status: 'sent_from_agent_server',
          fromDisplayNumber: serverJson.fromDisplayNumber ?? 'رقم الوكيل المخصص',
          gatewayMessage: `أرسل الوكيل الرسالة تلقائياً (${
            serverJson.fromDisplayNumber ?? 'بوابة الوكيل'
          }) إلى ${report.recipientInternational}.`,
        };
      }

      if (serverJson.mode && serverJson.mode !== 'unconfigured') {
        return {
          ...report,
          status: 'gateway_failed',
          gatewayMessage:
            serverJson.error || 'تعذر إرسال رسالة الواتساب عبر خادم الوكيل.',
        };
      }
    } catch {
      // Fall through to optional custom gateway or honest unconfigured status
    }

    // 2. Fallback to optional user-configured HTTPS webhook gateway
    const gatewayUrl = config.gatewayWebhookUrl.trim();
    if (gatewayUrl) {
      try {
        const response = await fetch(gatewayUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: report.recipientInternational,
            eventKind,
            taskId: report.taskId,
            taskTitle: report.taskTitle,
            eventSummary: report.eventSummary,
            message: report.messageText,
            links: report.links,
            createdAt: report.createdAt,
          }),
        });

        if (!response.ok) {
          return {
            ...report,
            status: 'gateway_failed',
            gatewayMessage: `فشلت بوابة الإرسال المخصصة (HTTP ${response.status}).`,
          };
        }

        return {
          ...report,
          status: 'sent_via_gateway',
          fromDisplayNumber: 'بوابة الوكيل المخصصة',
          gatewayMessage: `تم الإرسال الآلي عبر البوابة إلى ${report.recipientInternational}.`,
        };
      } catch {
        return {
          ...report,
          status: 'gateway_failed',
          gatewayMessage: 'تعذر الوصول إلى رابط بوابة الإرسال الآلي.',
        };
      }
    }

    // 3. Honest reporting when server WhatsApp delivery credentials are not yet configured
    return {
      ...report,
      status: 'server_unconfigured',
      gatewayMessage:
        'الرد محفوظ في سجل الواتساب والنافذة العائمة؛ وليصلك تلقائياً على واتساب 01202592004 دون ضغط أي زر أضف CALLMEBOT_APIKEY أو مفاتيح UltraMsg/Meta Cloud API في Settings > Secrets.',
    };
  },
};
