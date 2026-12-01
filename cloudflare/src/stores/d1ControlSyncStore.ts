import { containsSensitivePayload, randomHex } from '../cryptoWeb.ts';
import type {
  DeviceLiveStatusRecord,
  RemoteDeviceCommandRecord,
  RemoteDeviceCommandStatus,
  SyncedAgentSummary,
  SyncedControlLogInput,
  SyncedMemorySummary,
  SyncedScheduledSummary,
  SyncedSecurityAuditPayload,
  SyncedTaskSummary,
  WorkspaceChatMessageRecord,
} from '../types.ts';

export interface SyncedControlLogRecord extends SyncedControlLogInput {
  id: string;
  sessionId: string;
  deviceId: string;
  syncedAtMs: number;
}

export interface SyncedSecurityAuditRecord extends SyncedSecurityAuditPayload {
  sessionId: string;
  receivedAtMs: number;
  serverSummaryArabic: string;
  serverRecommendations: string[];
}

export interface BackgroundPendingAlert {
  id: string;
  title: string;
  body: string;
  source: 'whatsapp_closed_app' | 'command_executed' | 'decision_required';
  urgent: boolean;
  taskId?: string;
  commandText?: string;
  createdAt: string;
}

export interface IncomingWhatsAppRecord {
  id: string;
  from: string;
  text: string;
  intent:
    | 'approve'
    | 'reject'
    | 'create_task'
    | 'create_video'
    | 'build_deploy_app'
    | 'server_inspect'
    | 'open_site'
    | 'search'
    | 'chat';
  understoodSummary: string;
  agentReplyText: string;
  targetUrl?: string;
  searchQuery?: string;
  timestamp: string;
}

export interface ServerSecretaryCallRecord {
  id: string;
  callerNumber: string;
  callerName: string;
  scenario: 'phone_off' | 'no_network' | 'busy' | 'normal_screening';
  callerMessage: string;
  secretaryReplyText: string;
  voiceEngineUsed: 'elevenlabs_live' | 'gemini_tts' | 'browser_offline_speech';
  whatsAppSentToCommander: boolean;
  timestamp: string;
}

export interface PairedAndroidTelemetry {
  deviceName: string;
  localIp: string;
  wifiSsid: string;
  gatewayIp: string;
  registeredEmailCount: number;
  authorizedByOwner: boolean;
  reportedAt: string;
}

export interface AnalyzedAndroidCommand {
  operationType:
    | 'inspect_permissions'
    | 'device_security_audit'
    | 'open_app'
    | 'saf_list_files'
    | 'saf_write_file'
    | 'accessibility_tap'
    | 'accessibility_type'
    | 'accessibility_scroll'
    | 'accessibility_read'
    | 'read_notifications'
    | 'send_external_message'
    | 'delete_file'
    | 'billing_payment'
    | 'ambiguous_unclassified_action';
  operationNameArabic: string;
  target: string;
  reasonArabic: string;
  expectedImpactArabic: string;
  parameters: Record<string, string>;
  isAmbiguous: boolean;
  assistantReplyArabic: string;
}

export function deterministicAnalyzeAndroidCommand(rawText: string): AnalyzedAndroidCommand {
  const clean = rawText.trim();
  const lower = clean.toLowerCase();

  if (/(ادفع|دفع|شراء|اشتراك|تحويل\s*مال|pay|billing|purchase)/i.test(lower)) {
    return {
      operationType: 'billing_payment',
      operationNameArabic: 'عملية دفع أو اشتراك مالي',
      target: 'النظام المالي / المتجر',
      reasonArabic: 'اكتشف المحلل إشارة لعملية مالية حساسة.',
      expectedImpactArabic: 'عملية حساسة تبقى موقوفة تماماً حتى الموافقة الصريحة.',
      parameters: { rawCommand: clean },
      isAmbiguous: false,
      assistantReplyArabic: 'رصدت طلباً متعلقاً بالدفع أو الاشتراك — العملية موقوفة لحمايتك وتتطلب موافقة صريحة.',
    };
  }

  if (/(امسح|احذف|delete|remove|wipe)/i.test(lower)) {
    return {
      operationType: 'delete_file',
      operationNameArabic: 'حذف ملف محدد',
      target: 'مسار SAF محدد',
      reasonArabic: 'طلب حذف لا يُنفذ تلقائياً قبل موافقة المستخدم الصريحة.',
      expectedImpactArabic: 'إزالة ملف واحد فقط ضمن نطاق SAF المفوض وبعد موافقة فردية.',
      parameters: { rawCommand: clean },
      isAmbiguous: false,
      assistantReplyArabic: 'هذا الطلب يتضمن حذف ملف ولا يُنفذ تلقائياً؛ راجع التفاصيل على الهاتف وحدد قرارك.',
    };
  }

  if (/(ابعت|ارسل|رد\s*على|واتس|whatsapp|رسالة\s*لـ|send\s*message)/i.test(lower)) {
    return {
      operationType: 'send_external_message',
      operationNameArabic: 'إرسال رسالة خارجية',
      target: 'تطبيق المراسلة',
      reasonArabic: 'تحضير إرسال رسالة خارجية يتوقف دائماً عند موافقة المستخدم.',
      expectedImpactArabic: 'لن تُرسل أي رسالة دون ضغطك على زر الموافقة على الهاتف.',
      parameters: { rawCommand: clean },
      isAmbiguous: false,
      assistantReplyArabic: 'جهزت طلب الرسالة وسيتوقف على الهاتف لأخذ موافقتك قبل الإرسال.',
    };
  }

  if (/(فحص\s*الأمان|فحص\s*امان|فحص\s*الهاتف|تحقق\s*من\s*الأمان|security\s*audit|فحص\s*أمني)/i.test(lower)) {
    return {
      operationType: 'device_security_audit',
      operationNameArabic: 'فحص أمان الجهاز والتطبيقات',
      target: 'بيئة Android الفعلية',
      reasonArabic: 'إجراء فحص حقيقي لصلاحيات وإعدادات الأمان الممكنة عبر Android APIs.',
      expectedImpactArabic: 'فحص قراءة فقط دون تعديل؛ والإرسال للخادم اختياري وبموافقتك.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'الأمر واضح: فحص أمان الجهاز الفعلي بالصلاحيات المتاحة دون أي مبالغة.',
    };
  }

  if (/(صلاحيات|أذونات|inspect\s*permissions|اذونات|افحص\s*التطبيقات)/i.test(lower)) {
    return {
      operationType: 'inspect_permissions',
      operationNameArabic: 'فحص الصلاحيات والتطبيقات الحساسة',
      target: 'PackageManager / Android System',
      reasonArabic: 'قراءة حالة الصلاحيات الحقيقية للتطبيقات والأذونات الخاصة.',
      expectedImpactArabic: 'قراءة فقط دون تعديل أي إعداد في الهاتف.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'سيتم فحص الصلاحيات الحقيقية على الهاتف بعد موافقتك.',
    };
  }

  if (/(اشعارات|إشعارات|notifications|اقرأ\s*الاشعارات)/i.test(lower)) {
    return {
      operationType: 'read_notifications',
      operationNameArabic: 'قراءة الإشعارات المصرح بها (بعد التصفية)',
      target: 'NotificationListenerService',
      reasonArabic: 'عرض الإشعارات المفلترة مع استبعاد رموز OTP والبنوك وكلمات المرور.',
      expectedImpactArabic: 'قراءة آمنة محلياً مع حجب أي بيانات حساسة.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'طلب قراءة الإشعارات المصفاة جاهز؛ يمكنك مراجعته والموافقة عليه من الهاتف.',
    };
  }

  if (/(اعرض\s*ملف|قائمة\s*الملفات|ملفات\s*المجلد|saf|اختر\s*مجلد|المجلد)/i.test(lower)) {
    return {
      operationType: 'saf_list_files',
      operationNameArabic: 'قراءة ملفات المجلد المفوض عبر SAF',
      target: 'Storage Access Framework',
      reasonArabic: 'عرض محتويات المجلد الذي اخترته سابقاً عبر منتقي النظام الرسمي.',
      expectedImpactArabic: 'قراءة فقط داخل المجلد الممنوح دون الوصول لباقي ذاكرة الهاتف.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'سيتم عرض ملفات المجلد المصرح به عبر SAF بعد موافقتك.',
    };
  }

  if (/(اكتب\s*ملف|احفظ\s*ملف|ملف\s*نصي|انشئ\s*ملف|create\s*file)/i.test(lower)) {
    return {
      operationType: 'saf_write_file',
      operationNameArabic: 'حفظ ملف داخل المجلد المفوض عبر SAF',
      target: 'Storage Access Framework',
      reasonArabic: 'كتابة ملف نصي داخل المجلد الذي منحت التطبيق صلاحية الوصول إليه.',
      expectedImpactArabic: 'إنشاء ملف جديد داخل نطاق SAF المحدد فقط.',
      parameters: { fileName: 'madar-note.txt', rawCommand: clean },
      isAmbiguous: false,
      assistantReplyArabic: 'جاهز لحفظ الملف داخل مجلد SAF المصرح به بعد موافقتك.',
    };
  }

  if (/(افتح|شغل|open)\s+(.+)/i.test(clean)) {
    const targetMatch = clean.match(/(?:افتح|شغل|open)\s+(.+)/i);
    const appTarget = (targetMatch?.[1] || clean).trim();
    return {
      operationType: 'open_app',
      operationNameArabic: `فتح تطبيق أو شاشة (${appTarget})`,
      target: appTarget,
      reasonArabic: 'استخدام Intent نظام Android الرسمي لفتح التطبيق المستهدف أو الإعدادات.',
      expectedImpactArabic: 'انتقال آمن إلى التطبيق المطلوب دون أي تغيير دائم.',
      parameters: { targetApp: appTarget },
      isAmbiguous: false,
      assistantReplyArabic: `الأمر واضح: فتح "${appTarget}" عبر نظام Android بعد موافقتك.`,
    };
  }

  if (/(مرر|اسكرول|scroll)/i.test(lower)) {
    return {
      operationType: 'accessibility_scroll',
      operationNameArabic: 'تمرير الشاشة الحالية (Accessibility)',
      target: 'الواجهة النشطة',
      reasonArabic: 'تمرير المحتوى المرئي عبر خدمة إمكانية الوصول فقط إذا كانت مفعّلة.',
      expectedImpactArabic: 'تمرير للأمام على الشاشة الحالية لمرة واحدة.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'تم تحليل طلب التمرير وسيتطلب موافقتك الفردية.',
    };
  }

  if (/(اقرأ\s*الشاشة|اقرا\s*الشاشة|محتوى\s*الشاشة|read\s*screen)/i.test(lower)) {
    return {
      operationType: 'accessibility_read',
      operationNameArabic: 'قراءة النصوص الظاهرة على الشاشة',
      target: 'الواجهة النشطة',
      reasonArabic: 'استخلاص النصوص غير الحساسة من الشاشة الحالية عبر AccessibilityService.',
      expectedImpactArabic: 'قراءة فقط مع تجاهل حقول كلمات المرور والحقول الحساسة.',
      parameters: {},
      isAmbiguous: false,
      assistantReplyArabic: 'طلب قراءة الشاشة جاهز وينتظر موافقتك الفردية.',
    };
  }

  return {
    operationType: 'ambiguous_unclassified_action',
    operationNameArabic: 'أمر غير محدد / يتطلب توضيحاً',
    target: 'غير محدد بدقة',
    reasonArabic: 'لم يطابق الطلب عملية تحكم مفردة واضحة ضمن الصلاحيات المدعومة.',
    expectedImpactArabic: 'لا يوجد تنفيذ آلي للأوامر المبهمة.',
    parameters: { rawCommand: clean },
    isAmbiguous: true,
    assistantReplyArabic:
      'الأمر غير محدد بدقة ضمن عمليات التحكم المصرح بها؛ وضّح الإجراء المطلوب مثل: افتح الإعدادات، افحص أمان الجهاز، أو اقرأ الإشعارات.',
  };
}

export function buildServerSecuritySummary(payload: SyncedSecurityAuditPayload): {
  serverSummaryArabic: string;
  serverRecommendations: string[];
} {
  const passCount = payload.checks.filter((c) => c.status === 'PASS').length;
  const warnCount = payload.checks.filter((c) => c.status === 'WARN').length;
  const criticalCount = payload.checks.filter((c) => c.status === 'CRITICAL').length;
  const unvCount = payload.checks.filter((c) => c.status === 'UNVERIFIABLE').length;

  const serverSummaryArabic = `تقرير ${payload.deviceName} (Android ${payload.androidVersion} · مستوى أمان ${payload.securityPatchLevel}): ${passCount} سليم، ${warnCount} تنبيه، ${criticalCount} حرج، ${unvCount} خارج نطاق التحقق القياسي.`;
  const serverRecommendations = Array.from(
    new Set([
      ...payload.recommendationsArabic,
      ...payload.checks
        .filter((c) => c.recommendationArabic)
        .map((c) => c.recommendationArabic as string),
    ])
  ).slice(0, 10);

  return { serverSummaryArabic, serverRecommendations };
}

export class D1ControlSyncStore {
  private readonly db: D1Database;
  private readonly now: () => number;

  constructor(db: D1Database, now: () => number = () => Date.now()) {
    this.db = db;
    this.now = now;
  }

  public async recordControlLogs(
    sessionId: string,
    deviceId: string,
    entries: SyncedControlLogInput[]
  ): Promise<{ inserted: number; rejectedSensitive: number }> {
    let inserted = 0;
    let rejectedSensitive = 0;
    const syncedAtMs = this.now();

    for (const entry of entries.slice(0, 50)) {
      const safeText = `${entry.operationType || ''}\n${entry.summaryArabic || ''}`;
      if (containsSensitivePayload(safeText)) {
        rejectedSensitive += 1;
        continue;
      }

      const id = `log_${randomHex(8)}`;
      await this.db
        .prepare(
          `INSERT INTO android_control_logs (
            id, session_id, device_id, operation_id, operation_type,
            decision, execution_status, fingerprint_prefix, summary_arabic,
            decided_at_ms, synced_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id,
          sessionId,
          deviceId,
          String(entry.operationId || '').slice(0, 80),
          String(entry.operationType || '').slice(0, 80),
          String(entry.decision || '').slice(0, 48),
          String(entry.executionStatus || '').slice(0, 48),
          String(entry.fingerprintPrefix || '').slice(0, 24),
          String(entry.summaryArabic || '').slice(0, 240),
          Number(entry.decidedAtMs || syncedAtMs),
          syncedAtMs
        )
        .run();
      inserted += 1;
    }

    return { inserted, rejectedSensitive };
  }

  public async listRecentControlLogs(limit = 50, deviceId?: string): Promise<SyncedControlLogRecord[]> {
    const rows = deviceId
      ? await this.db
          .prepare('SELECT * FROM android_control_logs WHERE device_id = ? ORDER BY synced_at_ms DESC LIMIT ?')
          .bind(deviceId, limit)
          .all<any>()
      : await this.db
          .prepare('SELECT * FROM android_control_logs ORDER BY synced_at_ms DESC LIMIT ?')
          .bind(limit)
          .all<any>();

    return (rows.results ?? []).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      deviceId: r.device_id,
      operationId: r.operation_id,
      operationType: r.operation_type,
      decision: r.decision,
      executionStatus: r.execution_status,
      fingerprintPrefix: r.fingerprint_prefix,
      summaryArabic: r.summary_arabic,
      decidedAtMs: r.decided_at_ms,
      syncedAtMs: r.synced_at_ms,
    }));
  }

  public async saveSecurityReport(
    sessionId: string,
    payload: SyncedSecurityAuditPayload,
    serverSummaryArabic: string,
    serverRecommendations: string[]
  ): Promise<SyncedSecurityAuditRecord> {
    const receivedAtMs = this.now();
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO android_security_reports (
          report_id, session_id, device_id, device_name, android_version, api_level,
          security_patch_level, overall_status, checked_at_ms, received_at_ms,
          user_consent_granted, checks_json, unverifiable_json, recommendations_json,
          server_summary_arabic, server_recommendations_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        payload.reportId,
        sessionId,
        payload.deviceId,
        payload.deviceName,
        payload.androidVersion,
        payload.apiLevel,
        payload.securityPatchLevel,
        payload.overallStatus,
        payload.checkedAtMs,
        receivedAtMs,
        payload.userConsentGranted ? 1 : 0,
        JSON.stringify(payload.checks),
        JSON.stringify(payload.unverifiableScopeArabic),
        JSON.stringify(payload.recommendationsArabic),
        serverSummaryArabic,
        JSON.stringify(serverRecommendations)
      )
      .run();

    return {
      ...payload,
      sessionId,
      receivedAtMs,
      serverSummaryArabic,
      serverRecommendations,
    };
  }

  public async getLatestSecurityReport(deviceId?: string): Promise<SyncedSecurityAuditRecord | null> {
    const row = deviceId
      ? await this.db
          .prepare('SELECT * FROM android_security_reports WHERE device_id = ? ORDER BY received_at_ms DESC LIMIT 1')
          .bind(deviceId)
          .first<any>()
      : await this.db
          .prepare('SELECT * FROM android_security_reports ORDER BY received_at_ms DESC LIMIT 1')
          .first<any>();

    if (!row) return null;
    return {
      reportId: row.report_id,
      sessionId: row.session_id,
      deviceId: row.device_id,
      deviceName: row.device_name,
      androidVersion: row.android_version,
      apiLevel: row.api_level,
      securityPatchLevel: row.security_patch_level,
      overallStatus: row.overall_status,
      checkedAtMs: row.checked_at_ms,
      receivedAtMs: row.received_at_ms,
      userConsentGranted: row.user_consent_granted === 1,
      checks: JSON.parse(row.checks_json || '[]'),
      unverifiableScopeArabic: JSON.parse(row.unverifiable_json || '[]'),
      recommendationsArabic: JSON.parse(row.recommendations_json || '[]'),
      serverSummaryArabic: row.server_summary_arabic,
      serverRecommendations: JSON.parse(row.server_recommendations_json || '[]'),
    };
  }

  public async saveChatMessage(record: WorkspaceChatMessageRecord): Promise<WorkspaceChatMessageRecord> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO workspace_chat_messages (
          id, session_id, device_id, role, provider, content, status,
          steps_json, error_message, proposed_command_text, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.id,
        record.sessionId,
        record.deviceId,
        record.role,
        record.provider,
        record.content,
        record.status,
        JSON.stringify(record.steps),
        record.errorMessage,
        record.proposedCommandText,
        record.createdAtMs,
        record.updatedAtMs
      )
      .run();
    return record;
  }

  public async listChatMessages(deviceId: string, limit = 50): Promise<WorkspaceChatMessageRecord[]> {
    const res = await this.db
      .prepare('SELECT * FROM workspace_chat_messages WHERE device_id = ? ORDER BY created_at_ms DESC LIMIT ?')
      .bind(deviceId, limit)
      .all<any>();

    return (res.results ?? []).reverse().map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      deviceId: r.device_id,
      role: r.role,
      provider: r.provider,
      content: r.content,
      status: r.status,
      steps: JSON.parse(r.steps_json || '[]'),
      errorMessage: r.error_message,
      proposedCommandText: r.proposed_command_text,
      createdAtMs: r.created_at_ms,
      updatedAtMs: r.updated_at_ms,
    }));
  }

  public async saveSyncedWorkspaceState(input: {
    phoneNumber?: string;
    rulesSummary?: string;
    agents?: SyncedAgentSummary[];
    tasks?: SyncedTaskSummary[];
    scheduledTasks?: SyncedScheduledSummary[];
    memoryEntries?: SyncedMemorySummary[];
  }): Promise<void> {
    const existing = await this.db
      .prepare('SELECT * FROM workspace_synced_state WHERE id = ?')
      .bind('primary')
      .first<any>();

    const phone = input.phoneNumber ?? existing?.phone_number ?? '+201202592004';
    const rules = input.rulesSummary ?? existing?.rules_summary ?? '';
    const agents = input.agents ? JSON.stringify(input.agents.slice(0, 30)) : existing?.agents_json ?? '[]';
    const tasks = input.tasks ? JSON.stringify(input.tasks.slice(0, 40)) : existing?.tasks_json ?? '[]';
    const scheduled = input.scheduledTasks
      ? JSON.stringify(input.scheduledTasks.slice(0, 30))
      : existing?.scheduled_tasks_json ?? '[]';
    const memory = input.memoryEntries
      ? JSON.stringify(input.memoryEntries.slice(0, 40))
      : existing?.memory_json ?? '[]';

    await this.db
      .prepare(
        `INSERT OR REPLACE INTO workspace_synced_state (
          id, phone_number, rules_summary, agents_json, tasks_json, scheduled_tasks_json, memory_json, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind('primary', phone, rules, agents, tasks, scheduled, memory, this.now())
      .run();
  }

  public async getWorkspaceOverview(): Promise<{
    hasSyncedWorkspaceData: boolean;
    phoneNumber: string;
    rulesSummary: string;
    agents: SyncedAgentSummary[];
    tasks: SyncedTaskSummary[];
    scheduledTasks: SyncedScheduledSummary[];
    memoryEntries: SyncedMemorySummary[];
    updatedAtMs: number;
  }> {
    const row = await this.db
      .prepare('SELECT * FROM workspace_synced_state WHERE id = ?')
      .bind('primary')
      .first<any>();

    if (!row) {
      return {
        hasSyncedWorkspaceData: false,
        phoneNumber: '+201202592004',
        rulesSummary: '',
        agents: [],
        tasks: [],
        scheduledTasks: [],
        memoryEntries: [],
        updatedAtMs: 0,
      };
    }

    const agents = JSON.parse(row.agents_json || '[]') as SyncedAgentSummary[];
    const tasks = JSON.parse(row.tasks_json || '[]') as SyncedTaskSummary[];
    const scheduledTasks = JSON.parse(row.scheduled_tasks_json || '[]') as SyncedScheduledSummary[];
    const memoryEntries = JSON.parse(row.memory_json || '[]') as SyncedMemorySummary[];

    return {
      hasSyncedWorkspaceData:
        agents.length > 0 || tasks.length > 0 || scheduledTasks.length > 0 || memoryEntries.length > 0,
      phoneNumber: row.phone_number,
      rulesSummary: row.rules_summary,
      agents,
      tasks,
      scheduledTasks,
      memoryEntries,
      updatedAtMs: row.updated_at_ms,
    };
  }

  public async upsertDeviceLiveStatus(input: {
    deviceId: string;
    sessionId: string;
    wsConnected?: boolean;
    killSwitchActive?: boolean;
    pendingApprovalCount?: number;
    pendingApprovalSummary?: string;
    lastWsEventMs?: number;
  }): Promise<DeviceLiveStatusRecord> {
    const existing = await this.getDeviceLiveStatus(input.deviceId);
    const nowMs = this.now();
    const next: DeviceLiveStatusRecord = {
      deviceId: input.deviceId,
      sessionId: input.sessionId || existing?.sessionId || '',
      wsConnected: input.wsConnected ?? existing?.wsConnected ?? false,
      killSwitchActive: input.killSwitchActive ?? existing?.killSwitchActive ?? false,
      pendingApprovalCount: input.pendingApprovalCount ?? existing?.pendingApprovalCount ?? 0,
      pendingApprovalSummary: input.pendingApprovalSummary ?? existing?.pendingApprovalSummary ?? '',
      lastWsEventMs: input.lastWsEventMs ?? existing?.lastWsEventMs ?? nowMs,
      updatedAtMs: nowMs,
    };

    await this.db
      .prepare(
        `INSERT OR REPLACE INTO device_live_status (
          device_id, session_id, ws_connected, kill_switch_active,
          pending_approval_count, pending_approval_summary, last_ws_event_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        next.deviceId,
        next.sessionId,
        next.wsConnected ? 1 : 0,
        next.killSwitchActive ? 1 : 0,
        next.pendingApprovalCount,
        next.pendingApprovalSummary.slice(0, 240),
        next.lastWsEventMs,
        next.updatedAtMs
      )
      .run();

    return next;
  }

  public async getDeviceLiveStatus(deviceId: string): Promise<DeviceLiveStatusRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM device_live_status WHERE device_id = ?')
      .bind(deviceId)
      .first<any>();
    if (!row) return null;
    return {
      deviceId: row.device_id,
      sessionId: row.session_id,
      wsConnected: row.ws_connected === 1,
      killSwitchActive: row.kill_switch_active === 1,
      pendingApprovalCount: row.pending_approval_count,
      pendingApprovalSummary: row.pending_approval_summary,
      lastWsEventMs: row.last_ws_event_ms,
      updatedAtMs: row.updated_at_ms,
    };
  }

  public async findRemoteCommandByIdempotencyKey(
    idempotencyKey: string
  ): Promise<RemoteDeviceCommandRecord | null> {
    const clean = idempotencyKey.trim();
    if (!clean) return null;
    const row = await this.db
      .prepare('SELECT * FROM remote_device_commands WHERE idempotency_key = ?')
      .bind(clean)
      .first<any>();
    if (!row) return null;
    return {
      commandId: row.command_id,
      idempotencyKey: row.idempotency_key,
      targetDeviceId: row.target_device_id,
      source: row.source,
      commandText: row.command_text,
      status: row.status,
      resultSummary: row.result_summary,
      createdAtMs: row.created_at_ms,
      updatedAtMs: row.updated_at_ms,
    };
  }

  public async recordRemoteDeviceCommand(input: {
    commandId: string;
    idempotencyKey?: string | null;
    targetDeviceId: string;
    source: 'web' | 'openclaw';
    commandText: string;
    status: RemoteDeviceCommandStatus;
    resultSummary: string;
  }): Promise<RemoteDeviceCommandRecord> {
    const nowMs = this.now();
    const record: RemoteDeviceCommandRecord = {
      commandId: input.commandId,
      idempotencyKey: input.idempotencyKey ? input.idempotencyKey.slice(0, 128) : null,
      targetDeviceId: input.targetDeviceId,
      source: input.source,
      commandText: input.commandText.slice(0, 300),
      status: input.status,
      resultSummary: input.resultSummary.slice(0, 300),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    await this.db
      .prepare(
        `INSERT OR REPLACE INTO remote_device_commands (
          command_id, idempotency_key, target_device_id, source, command_text,
          status, result_summary, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.commandId,
        record.idempotencyKey ?? null,
        record.targetDeviceId,
        record.source,
        record.commandText,
        record.status,
        record.resultSummary,
        record.createdAtMs,
        record.updatedAtMs
      )
      .run();

    return record;
  }

  public async updateRemoteDeviceCommandStatus(
    commandId: string,
    status: RemoteDeviceCommandStatus,
    resultSummary: string
  ): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE remote_device_commands
         SET status = ?, result_summary = ?, updated_at_ms = ?
         WHERE command_id = ?`
      )
      .bind(status, resultSummary.slice(0, 300), this.now(), commandId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  public async listRemoteDeviceCommands(
    targetDeviceId?: string,
    limit = 30
  ): Promise<RemoteDeviceCommandRecord[]> {
    const rows = targetDeviceId
      ? await this.db
          .prepare('SELECT * FROM remote_device_commands WHERE target_device_id = ? ORDER BY created_at_ms DESC LIMIT ?')
          .bind(targetDeviceId, limit)
          .all<any>()
      : await this.db
          .prepare('SELECT * FROM remote_device_commands ORDER BY created_at_ms DESC LIMIT ?')
          .bind(limit)
          .all<any>();

    return (rows.results ?? []).map((r) => ({
      commandId: r.command_id,
      idempotencyKey: r.idempotency_key,
      targetDeviceId: r.target_device_id,
      source: r.source,
      commandText: r.command_text,
      status: r.status,
      resultSummary: r.result_summary,
      createdAtMs: r.created_at_ms,
      updatedAtMs: r.updated_at_ms,
    }));
  }

  // Stateless queues persisted in D1 (alerts, whatsapp incoming, secretary calls, device telemetry)
  public async pushPendingAlert(input: {
    title: string;
    body: string;
    source: BackgroundPendingAlert['source'];
    urgent?: boolean;
    taskId?: string;
    commandText?: string;
  }): Promise<BackgroundPendingAlert> {
    const nowMs = this.now();
    const record: BackgroundPendingAlert = {
      id: `srv-alert-${nowMs}-${Math.floor(Math.random() * 1000)}`,
      title: input.title,
      body: input.body,
      source: input.source,
      urgent: Boolean(input.urgent),
      taskId: input.taskId,
      commandText: input.commandText,
      createdAt: new Date(nowMs).toTimeString().slice(0, 8),
    };
    await this.db
      .prepare(
        `INSERT INTO background_pending_alerts (
          id, title, body, source, urgent, task_id, command_text, created_at_iso, created_at_ms, consumed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .bind(
        record.id,
        record.title.slice(0, 200),
        record.body.slice(0, 2000),
        record.source,
        record.urgent ? 1 : 0,
        record.taskId ?? null,
        record.commandText ?? null,
        record.createdAt,
        nowMs
      )
      .run();
    return record;
  }

  public async listPendingAlerts(consume: boolean, limit = 10): Promise<BackgroundPendingAlert[]> {
    const rows = await this.db
      .prepare('SELECT * FROM background_pending_alerts WHERE consumed = 0 ORDER BY created_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();
    const items: BackgroundPendingAlert[] = (rows.results ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      source: r.source,
      urgent: r.urgent === 1,
      taskId: r.task_id || undefined,
      commandText: r.command_text || undefined,
      createdAt: r.created_at_iso,
    }));
    if (consume && items.length > 0) {
      for (const item of items) {
        await this.db
          .prepare('UPDATE background_pending_alerts SET consumed = 1 WHERE id = ?')
          .bind(item.id)
          .run();
      }
    }
    return items;
  }

  public async saveIncomingWhatsApp(record: IncomingWhatsAppRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO incoming_whatsapp_messages (
          id, sender, text, intent, understood_summary, agent_reply_text,
          target_url, search_query, timestamp_label, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.id,
        record.from,
        record.text,
        record.intent,
        record.understoodSummary,
        record.agentReplyText,
        record.targetUrl ?? null,
        record.searchQuery ?? null,
        record.timestamp,
        this.now()
      )
      .run();
  }

  public async listIncomingWhatsApp(sinceId?: string): Promise<IncomingWhatsAppRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM incoming_whatsapp_messages ORDER BY created_at_ms DESC LIMIT 20')
      .all<any>();
    const all: IncomingWhatsAppRecord[] = (rows.results ?? []).map((r) => ({
      id: r.id,
      from: r.sender,
      text: r.text,
      intent: r.intent,
      understoodSummary: r.understood_summary,
      agentReplyText: r.agent_reply_text,
      targetUrl: r.target_url || undefined,
      searchQuery: r.search_query || undefined,
      timestamp: r.timestamp_label,
    }));
    if (sinceId) {
      const idx = all.findIndex((i) => i.id === sinceId);
      return idx >= 0 ? all.slice(0, idx) : all;
    }
    return all.slice(0, 15);
  }

  public async saveSecretaryCallLog(record: ServerSecretaryCallRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO secretary_call_logs (
          id, caller_number, caller_name, scenario, caller_message,
          secretary_reply_text, voice_engine_used, whatsapp_sent_to_commander,
          timestamp_label, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.id,
        record.callerNumber,
        record.callerName,
        record.scenario,
        record.callerMessage,
        record.secretaryReplyText,
        record.voiceEngineUsed,
        record.whatsAppSentToCommander ? 1 : 0,
        record.timestamp,
        this.now()
      )
      .run();
  }

  public async listSecretaryCallLogs(limit = 20): Promise<ServerSecretaryCallRecord[]> {
    const rows = await this.db
      .prepare('SELECT * FROM secretary_call_logs ORDER BY created_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();
    return (rows.results ?? []).map((r) => ({
      id: r.id,
      callerNumber: r.caller_number,
      callerName: r.caller_name,
      scenario: r.scenario,
      callerMessage: r.caller_message,
      secretaryReplyText: r.secretary_reply_text,
      voiceEngineUsed: r.voice_engine_used,
      whatsAppSentToCommander: r.whatsapp_sent_to_commander === 1,
      timestamp: r.timestamp_label,
    }));
  }

  public async saveDeviceTelemetry(t: PairedAndroidTelemetry): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO android_device_telemetry (
          id, device_name, local_ip, wifi_ssid, gateway_ip,
          registered_email_count, authorized_by_owner, reported_at_label, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'primary',
        t.deviceName,
        t.localIp,
        t.wifiSsid,
        t.gatewayIp,
        t.registeredEmailCount,
        t.authorizedByOwner ? 1 : 0,
        t.reportedAt,
        this.now()
      )
      .run();
  }

  public async getDeviceTelemetry(): Promise<PairedAndroidTelemetry | null> {
    const row = await this.db
      .prepare('SELECT * FROM android_device_telemetry WHERE id = ?')
      .bind('primary')
      .first<any>();
    if (!row) return null;
    return {
      deviceName: row.device_name,
      localIp: row.local_ip,
      wifiSsid: row.wifi_ssid,
      gatewayIp: row.gateway_ip,
      registeredEmailCount: row.registered_email_count,
      authorizedByOwner: row.authorized_by_owner === 1,
      reportedAt: row.reported_at_label,
    };
  }
}
