import { cloudflareClient } from './cloudflareClient';
import type {
  AgentTask,
  DeliverableArtifact,
  IntegrationConfig,
  MemoryEntry,
  NewTaskDraft,
  ProjectItem,
  ScheduledTaskItem,
  SpecializedAgent,
} from '../types/workspace';

export const workspaceService = {
  buildTaskFromDraft(
    draft: NewTaskDraft,
    project: ProjectItem | undefined,
    agent: SpecializedAgent | undefined
  ): AgentTask {
    const now = new Date();
    const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const timePart = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    const timeFormatted = `${datePart} ${timePart}`;

    const isScheduled = draft.scheduleNow;
    const derivedTitle =
      draft.title.trim() ||
      draft.arabicPrompt.trim().slice(0, 56) + (draft.arabicPrompt.trim().length > 56 ? '...' : '');

    return {
      id: `task-${Math.floor(1000 + Math.random() * 9000)}`,
      title: derivedTitle,
      arabicPrompt: draft.arabicPrompt.trim(),
      projectId: project?.id ?? 'proj-custom',
      projectName: project?.name ?? 'مشروع غير محدد',
      agentId: agent?.id ?? 'agent-main',
      agentName: agent ? `${agent.codeName} · ${agent.name}` : 'Main Agent',
      status: isScheduled ? 'scheduled' : 'active',
      progress: isScheduled ? 0 : 12,
      createdAt: timeFormatted,
      startedAt: isScheduled ? `مجدولة (${draft.scheduledTime})` : `${timePart}:00`,
      durationLabel: isScheduled ? 'لم تبدأ بعد' : '00:01 دقيقة',
      updatedAt: timeFormatted,
      scheduledFor: isScheduled ? `${draft.scheduledDate} ${draft.scheduledTime}` : undefined,
      timezone: isScheduled ? draft.timezone : undefined,
      executionMode: draft.executionMode,
      isDemo: !cloudflareClient.isRemoteConfigured(),
      steps: [
        {
          id: 'step-1',
          title: 'استلام الأمر العربي وتجهيز سياق التنفيذ',
          status: 'completed',
          durationLabel: '00:01',
        },
        {
          id: 'step-2',
          title: isScheduled
            ? `انتظار موعد التشغيل (${draft.scheduledDate} ${draft.scheduledTime})`
            : 'انتظار بث محرك التنفيذ (OpenClaw / Playwright)',
          status: 'current',
        },
        {
          id: 'step-3',
          title: 'تنفيذ الخطوات وحفظ النتائج النهائية',
          status: 'remaining',
        },
      ],
      warningsAndErrors: cloudflareClient.isRemoteConfigured()
        ? []
        : [
            {
              id: 'w-init',
              level: 'warn',
              message: 'بانتظار ربط محرك التنفيذ السحابي لإرسال الأوامر الفعلية.',
              timestamp: `${timePart}:00`,
            },
          ],
      browserSession: {
        currentUrl: project?.repository
          ? `https://preview.local.dev/${project.id}`
          : 'https://preview.local.dev/session',
        pageTitle: derivedTitle,
        viewportMode: 'desktop',
        sessionState: 'awaiting_connection',
        tabs: [
          {
            id: 'tab-init',
            title: derivedTitle,
            url: 'https://preview.local.dev/session',
            active: true,
          },
        ],
        canGoBack: false,
        canGoForward: false,
        scrollYPercent: 0,
        activePageId: 'search_home',
        cursor: {
          xPercent: 50,
          yPercent: 50,
          visible: false,
          clicking: false,
          clickId: 0,
        },
        typedInputs: {},
        activeTypingField: null,
        previewHeadings: [derivedTitle, 'بانتظار اتصال محرك التنفيذ الحقيقي'],
        previewDescription:
          'تم إنشاء المهمة بنجاح. بمجرد ربط محرك المتصفح السحابي ستظهر الجلسة الحية هنا.',
        actionEvents: [
          {
            id: 'ev-init-1',
            timestamp: `${timePart}:00`,
            type: 'create_project',
            label: 'إنشاء مهمة',
            detail: 'تسجيل الأمر العربي وإسناده للوكيل المختص',
            target: agent?.codeName ?? 'Main Agent',
            status: 'done',
            isDemo: true,
          },
        ],
      },
      terminalLogs: [
        {
          id: 'tl-init-1',
          timestamp: `${timePart}:00`,
          level: 'info',
          text: `تم تسجيل الأمر للوكيل: ${agent?.codeName ?? 'Main Agent'}`,
        },
        {
          id: 'tl-init-2',
          timestamp: `${timePart}:00`,
          level: 'warn',
          text: cloudflareClient.isRemoteConfigured()
            ? 'جاري التنسيق مع بوابة Cloudflare Worker...'
            : 'محرك التنفيذ غير متصل؛ اربط WebSocket / Cloudflare Worker من الإعدادات.',
        },
      ],
      fileTree: [],
      codeChanges: [],
      previewResultUrl: 'https://preview.local.dev/session',
      previewResultSummary: 'بانتظار مخرجات المهمة من محرك التنفيذ.',
    };
  },

  async submitNewTask(
    draft: NewTaskDraft,
    project: ProjectItem | undefined,
    agent: SpecializedAgent | undefined
  ): Promise<{ task: AgentTask; notice: string }> {
    const dispatchResult = await cloudflareClient.dispatchNewTask(draft);
    const task = this.buildTaskFromDraft(draft, project, agent);
    return {
      task,
      notice: dispatchResult.message,
    };
  },

  async testConnection(config: IntegrationConfig) {
    if (config.id === 'cloudflare' && config.endpointUrl) {
      cloudflareClient.setBaseUrl(config.endpointUrl);
    }
    return cloudflareClient.testIntegrationConnection(config);
  },

  createDemoDownloadFile(artifact: DeliverableArtifact): void {
    const summaryContent = [
      `اسم الملف: ${artifact.name}`,
      `النوع: ${artifact.type.toUpperCase()}`,
      `المشروع: ${artifact.projectName}`,
      `المهمة المرتبطة: ${artifact.taskTitle}`,
      `الحجم التقديري: ${artifact.sizeLabel}`,
      `البصمة: ${artifact.checksum}`,
      `تاريخ الإنشاء: ${artifact.createdAt}`,
      '',
      'ملاحظة: هذا ملف تعريفي تجريبي ناتج عن واجهة التحكم قبل الربط الفعلي مع Cloudflare R2.',
    ].join('\n');

    const blob = new Blob([summaryContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${artifact.name}.demo-manifest.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  createMemoryEntry(input: Omit<MemoryEntry, 'id' | 'createdAt' | 'isDemo'>): MemoryEntry {
    const now = new Date();
    const createdAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    return {
      ...input,
      id: `mem-${Math.floor(1000 + Math.random() * 9000)}`,
      createdAt,
      isDemo: !cloudflareClient.isRemoteConfigured(),
    };
  },

  createScheduledTask(input: Omit<ScheduledTaskItem, 'id' | 'isDemo'>): ScheduledTaskItem {
    return {
      ...input,
      id: `sch-${Math.floor(1000 + Math.random() * 9000)}`,
      isDemo: !cloudflareClient.isRemoteConfigured(),
    };
  },
};
