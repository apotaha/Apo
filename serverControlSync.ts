import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export interface SyncedControlLogInput {
  operationId: string;
  operationType: string;
  decision: string;
  executionStatus: string;
  fingerprintPrefix: string;
  summaryArabic: string;
  decidedAtMs: number;
}

export interface SyncedSecurityCheckItem {
  checkId: string;
  titleArabic: string;
  status: 'SOUND_PER_AVAILABLE_CHECKS' | 'NEEDS_REVIEW' | 'POTENTIAL_RISK' | 'UNVERIFIABLE';
  summaryArabic: string;
  dataSource: string;
  confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  recommendationArabic: string;
}

export interface SyncedSecurityAuditPayload {
  reportId: string;
  deviceId: string;
  deviceName: string;
  androidVersion: string;
  apiLevel: number;
  securityPatchLevel: string;
  overallStatus: 'SOUND_PER_AVAILABLE_CHECKS' | 'NEEDS_REVIEW' | 'POTENTIAL_RISK' | 'UNVERIFIABLE';
  checkedAtMs: number;
  userConsentGranted: boolean;
  checks: SyncedSecurityCheckItem[];
  unverifiableScopeArabic: string[];
  recommendationsArabic: string[];
}

export interface PersistedSecurityReportRecord {
  reportId: string;
  sessionId: string;
  deviceId: string;
  deviceName: string;
  overallStatus: string;
  securityPatchLevel: string;
  checkedAtMs: number;
  receivedAtMs: number;
  serverSummaryArabic: string;
  serverRecommendations: string[];
  report: SyncedSecurityAuditPayload;
}

const SENSITIVE_CONTENT_PATTERNS: RegExp[] = [
  /\b(?:otp|pin|cvv|cvc|iban|passcode)\b/i,
  /(?:رمز\s*(?:التحقق|التأكيد|الأمان|الدخول)|كود\s*(?:التحقق|التفعيل|الدخول)|كلمة\s*(?:المرور|السر)|الرقم\s*السري)/i,
  /(?:تحويل\s*بنكي|رصيد\s*الحساب|بطاقة\s*(?:ائتمان|بنكية|صراف)|رقم\s*البطاقة|خصم\s*من\s*بطاقتك)/i,
  /\b(?:mdr_at_|mdr_rt_|MDR-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/,
  /(?:verification\s*code|one[-\s]?time\s*password|2fa\s*code|security\s*code)\b/i,
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/,
];

export function containsSensitivePayload(text: string): boolean {
  const sample = String(text || '');
  if (!sample.trim()) return false;
  return SENSITIVE_CONTENT_PATTERNS.some((rx) => rx.test(sample));
}

export type WorkspaceChatStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed';

export interface WorkspaceChatMessageRecord {
  id: string;
  sessionId: string;
  deviceId: string;
  role: 'user' | 'assistant' | 'system';
  provider: 'gemini' | 'groq' | 'openclaw' | 'system';
  content: string;
  status: WorkspaceChatStatus;
  steps: string[];
  errorMessage: string | null;
  proposedCommandText: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SyncedAgentSummary {
  id: string;
  codeName: string;
  name: string;
  specialty: string;
  status: string;
  currentTaskTitle: string | null;
  lastHeartbeat: string;
  capabilities: string[];
}

export interface SyncedTaskSummary {
  id: string;
  title: string;
  agentName: string;
  status: string;
  progress: number;
  updatedAt: string;
  errorMessage: string | null;
}

export interface SyncedScheduledSummary {
  id: string;
  title: string;
  agentName: string;
  scheduleLabel: string;
  nextRunAt: string;
  status: string;
}

export interface SyncedMemorySummary {
  id: string;
  title: string;
  category: string;
  content: string;
  createdAt: string;
}

export interface WorkspaceSyncedOverview {
  hasSyncedWorkspaceData: boolean;
  syncedAtMs: number | null;
  agents: SyncedAgentSummary[];
  tasks: SyncedTaskSummary[];
  scheduledTasks: SyncedScheduledSummary[];
  memoryEntries: SyncedMemorySummary[];
  rulesSummary: string;
}

export interface DeviceLiveStatusRecord {
  deviceId: string;
  sessionId: string;
  wsConnected: boolean;
  killSwitchActive: boolean;
  pendingApprovalCount: number;
  pendingApprovalSummary: string;
  lastWsEventMs: number;
  updatedAtMs: number;
}

export type RemoteDeviceCommandStatus =
  | 'queued'
  | 'dispatched'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'blocked_kill_switch'
  | 'executed'
  | 'failed'
  | 'device_offline';

export interface RemoteDeviceCommandRecord {
  commandId: string;
  targetDeviceId: string;
  source: 'web' | 'openclaw';
  commandText: string;
  status: RemoteDeviceCommandStatus;
  resultSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export class MadarControlSyncStore {
  private readonly db: DatabaseSync;

  constructor(dataDir = path.resolve(process.cwd(), '.madar-data')) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const dbPath = path.join(dataDir, 'madar_control_sync.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS android_control_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        operation_type TEXT NOT NULL,
        decision TEXT NOT NULL,
        execution_status TEXT NOT NULL,
        fingerprint_prefix TEXT NOT NULL,
        summary_arabic TEXT NOT NULL,
        decided_at_ms INTEGER NOT NULL,
        synced_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_control_logs_synced_at
        ON android_control_logs(synced_at_ms DESC);

      CREATE TABLE IF NOT EXISTS android_security_reports (
        report_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        overall_status TEXT NOT NULL,
        security_patch_level TEXT NOT NULL,
        checked_at_ms INTEGER NOT NULL,
        received_at_ms INTEGER NOT NULL,
        server_summary_arabic TEXT NOT NULL,
        recommendations_json TEXT NOT NULL,
        report_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_security_reports_received_at
        ON android_security_reports(received_at_ms DESC);

      CREATE TABLE IF NOT EXISTS workspace_chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        role TEXT NOT NULL,
        provider TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        error_message TEXT,
        proposed_command_text TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_workspace_chat_device_time
        ON workspace_chat_messages(device_id, created_at_ms ASC);

      CREATE TABLE IF NOT EXISTS workspace_synced_state (
        id TEXT PRIMARY KEY,
        agents_json TEXT NOT NULL,
        tasks_json TEXT NOT NULL,
        scheduled_tasks_json TEXT NOT NULL,
        memory_json TEXT NOT NULL,
        phone_number TEXT NOT NULL,
        rules_summary TEXT NOT NULL,
        synced_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS device_live_status (
        device_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        ws_connected INTEGER NOT NULL,
        kill_switch_active INTEGER NOT NULL,
        pending_approval_count INTEGER NOT NULL,
        pending_approval_summary TEXT NOT NULL,
        last_ws_event_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS remote_device_commands (
        command_id TEXT PRIMARY KEY,
        target_device_id TEXT NOT NULL,
        source TEXT NOT NULL,
        command_text TEXT NOT NULL,
        status TEXT NOT NULL,
        result_summary TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_remote_cmd_device_time
        ON remote_device_commands(target_device_id, created_at_ms DESC);
    `);
  }

  public recordControlLogs(
    sessionId: string,
    deviceId: string,
    entries: SyncedControlLogInput[],
  ): { inserted: number; rejectedSensitive: number } {
    const nowMs = Date.now();
    let inserted = 0;
    let rejectedSensitive = 0;
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO android_control_logs (
        id, session_id, device_id, operation_id, operation_type,
        decision, execution_status, fingerprint_prefix, summary_arabic,
        decided_at_ms, synced_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const item of entries.slice(0, 60)) {
      const summary = String(item.summaryArabic || '').slice(0, 400);
      if (containsSensitivePayload(summary) || containsSensitivePayload(item.operationType)) {
        rejectedSensitive += 1;
        continue;
      }
      const rowId = `${deviceId}_${item.operationId}_${item.decidedAtMs}_${crypto.createHash('sha256').update(summary).digest('hex').slice(0, 8)}`;
      const res = stmt.run(
        rowId,
        sessionId,
        deviceId,
        String(item.operationId || '').slice(0, 80),
        String(item.operationType || '').slice(0, 80),
        String(item.decision || '').slice(0, 48),
        String(item.executionStatus || '').slice(0, 48),
        String(item.fingerprintPrefix || '').slice(0, 24),
        summary,
        Number(item.decidedAtMs || nowMs),
        nowMs,
      );
      if (Number(res.changes) > 0) inserted += 1;
    }

    return { inserted, rejectedSensitive };
  }

  public listRecentControlLogs(limit = 50, deviceId?: string): Array<{
    id: string;
    sessionId: string;
    deviceId: string;
    operationId: string;
    operationType: string;
    decision: string;
    executionStatus: string;
    fingerprintPrefix: string;
    summaryArabic: string;
    decidedAtMs: number;
    syncedAtMs: number;
  }> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = (
      deviceId
        ? this.db
            .prepare(
              `SELECT id, session_id, device_id, operation_id, operation_type, decision,
                      execution_status, fingerprint_prefix, summary_arabic, decided_at_ms, synced_at_ms
               FROM android_control_logs WHERE device_id = ? ORDER BY decided_at_ms DESC LIMIT ?`,
            )
            .all(deviceId, safeLimit)
        : this.db
            .prepare(
              `SELECT id, session_id, device_id, operation_id, operation_type, decision,
                      execution_status, fingerprint_prefix, summary_arabic, decided_at_ms, synced_at_ms
               FROM android_control_logs ORDER BY decided_at_ms DESC LIMIT ?`,
            )
            .all(safeLimit)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      deviceId: String(r.device_id),
      operationId: String(r.operation_id),
      operationType: String(r.operation_type),
      decision: String(r.decision),
      executionStatus: String(r.execution_status),
      fingerprintPrefix: String(r.fingerprint_prefix),
      summaryArabic: String(r.summary_arabic),
      decidedAtMs: Number(r.decided_at_ms),
      syncedAtMs: Number(r.synced_at_ms),
    }));
  }

  public saveSecurityReport(
    sessionId: string,
    payload: SyncedSecurityAuditPayload,
    serverSummaryArabic: string,
    serverRecommendations: string[],
  ): PersistedSecurityReportRecord {
    const receivedAtMs = Date.now();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO android_security_reports (
          report_id, session_id, device_id, device_name, overall_status,
          security_patch_level, checked_at_ms, received_at_ms,
          server_summary_arabic, recommendations_json, report_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        payload.reportId,
        sessionId,
        payload.deviceId,
        payload.deviceName,
        payload.overallStatus,
        payload.securityPatchLevel,
        payload.checkedAtMs,
        receivedAtMs,
        serverSummaryArabic,
        JSON.stringify(serverRecommendations),
        JSON.stringify(payload),
      );

    return {
      reportId: payload.reportId,
      sessionId,
      deviceId: payload.deviceId,
      deviceName: payload.deviceName,
      overallStatus: payload.overallStatus,
      securityPatchLevel: payload.securityPatchLevel,
      checkedAtMs: payload.checkedAtMs,
      receivedAtMs,
      serverSummaryArabic,
      serverRecommendations,
      report: payload,
    };
  }

  public getLatestSecurityReport(deviceId?: string): PersistedSecurityReportRecord | null {
    const row = (
      deviceId
        ? this.db
            .prepare(
              `SELECT report_id, session_id, device_id, device_name, overall_status,
                      security_patch_level, checked_at_ms, received_at_ms,
                      server_summary_arabic, recommendations_json, report_json
               FROM android_security_reports WHERE device_id = ? ORDER BY received_at_ms DESC LIMIT 1`,
            )
            .get(deviceId)
        : this.db
            .prepare(
              `SELECT report_id, session_id, device_id, device_name, overall_status,
                      security_patch_level, checked_at_ms, received_at_ms,
                      server_summary_arabic, recommendations_json, report_json
               FROM android_security_reports ORDER BY received_at_ms DESC LIMIT 1`,
            )
            .get()
    ) as Record<string, unknown> | undefined;

    if (!row) return null;
    return {
      reportId: String(row.report_id),
      sessionId: String(row.session_id),
      deviceId: String(row.device_id),
      deviceName: String(row.device_name),
      overallStatus: String(row.overall_status),
      securityPatchLevel: String(row.security_patch_level),
      checkedAtMs: Number(row.checked_at_ms),
      receivedAtMs: Number(row.received_at_ms),
      serverSummaryArabic: String(row.server_summary_arabic),
      serverRecommendations: JSON.parse(String(row.recommendations_json || '[]')) as string[],
      report: JSON.parse(String(row.report_json)) as SyncedSecurityAuditPayload,
    };
  }

  public saveChatMessage(record: WorkspaceChatMessageRecord): WorkspaceChatMessageRecord {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO workspace_chat_messages (
          id, session_id, device_id, role, provider, content, status,
          steps_json, error_message, proposed_command_text, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.sessionId,
        record.deviceId,
        record.role,
        record.provider,
        record.content.slice(0, 6000),
        record.status,
        JSON.stringify(record.steps.slice(0, 12)),
        record.errorMessage ? record.errorMessage.slice(0, 500) : null,
        record.proposedCommandText ? record.proposedCommandText.slice(0, 300) : null,
        record.createdAtMs,
        record.updatedAtMs,
      );
    return record;
  }

  public listChatMessages(deviceId: string, limit = 60): WorkspaceChatMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(120, limit));
    const rows = this.db
      .prepare(
        `SELECT id, session_id, device_id, role, provider, content, status,
                steps_json, error_message, proposed_command_text, created_at_ms, updated_at_ms
         FROM workspace_chat_messages
         WHERE device_id = ?
         ORDER BY created_at_ms DESC
         LIMIT ?`,
      )
      .all(deviceId, safeLimit) as Array<Record<string, unknown>>;

    return rows.reverse().map((r) => ({
      id: String(r.id),
      sessionId: String(r.session_id),
      deviceId: String(r.device_id),
      role: String(r.role) as WorkspaceChatMessageRecord['role'],
      provider: String(r.provider) as WorkspaceChatMessageRecord['provider'],
      content: String(r.content),
      status: String(r.status) as WorkspaceChatStatus,
      steps: JSON.parse(String(r.steps_json || '[]')) as string[],
      errorMessage: r.error_message ? String(r.error_message) : null,
      proposedCommandText: r.proposed_command_text ? String(r.proposed_command_text) : null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    }));
  }

  public saveSyncedWorkspaceState(input: {
    agents?: SyncedAgentSummary[];
    tasks?: SyncedTaskSummary[];
    scheduledTasks?: SyncedScheduledSummary[];
    memoryEntries?: SyncedMemorySummary[];
    phoneNumber?: string;
    rulesSummary?: string;
  }): number {
    const syncedAtMs = Date.now();
    const existing = this.db
      .prepare(
        `SELECT agents_json, tasks_json, scheduled_tasks_json, memory_json, phone_number, rules_summary
         FROM workspace_synced_state WHERE id = 'active'`,
      )
      .get() as Record<string, unknown> | undefined;

    const agentsJson = input.agents
      ? JSON.stringify(input.agents.slice(0, 30))
      : String(existing?.agents_json || '[]');
    const tasksJson = input.tasks
      ? JSON.stringify(input.tasks.slice(0, 50))
      : String(existing?.tasks_json || '[]');
    const scheduledJson = input.scheduledTasks
      ? JSON.stringify(input.scheduledTasks.slice(0, 30))
      : String(existing?.scheduled_tasks_json || '[]');
    const memoryJson = input.memoryEntries
      ? JSON.stringify(input.memoryEntries.slice(0, 40))
      : String(existing?.memory_json || '[]');
    const phone = typeof input.phoneNumber === 'string'
      ? input.phoneNumber.slice(0, 40)
      : String(existing?.phone_number || '');
    const rules = typeof input.rulesSummary === 'string'
      ? input.rulesSummary.slice(0, 4000)
      : String(existing?.rules_summary || '');

    this.db
      .prepare(
        `INSERT OR REPLACE INTO workspace_synced_state (
          id, agents_json, tasks_json, scheduled_tasks_json, memory_json, phone_number, rules_summary, synced_at_ms
        ) VALUES ('active', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(agentsJson, tasksJson, scheduledJson, memoryJson, phone, rules, syncedAtMs);

    return syncedAtMs;
  }

  public getWorkspaceOverview(): WorkspaceSyncedOverview {
    const row = this.db
      .prepare(
        `SELECT agents_json, tasks_json, scheduled_tasks_json, memory_json, rules_summary, synced_at_ms
         FROM workspace_synced_state WHERE id = 'active'`,
      )
      .get() as Record<string, unknown> | undefined;

    if (!row) {
      return {
        hasSyncedWorkspaceData: false,
        syncedAtMs: null,
        agents: [],
        tasks: [],
        scheduledTasks: [],
        memoryEntries: [],
        rulesSummary: '',
      };
    }

    const agents = JSON.parse(String(row.agents_json || '[]')) as SyncedAgentSummary[];
    const tasks = JSON.parse(String(row.tasks_json || '[]')) as SyncedTaskSummary[];
    const scheduledTasks = JSON.parse(
      String(row.scheduled_tasks_json || '[]'),
    ) as SyncedScheduledSummary[];
    const memoryEntries = JSON.parse(String(row.memory_json || '[]')) as SyncedMemorySummary[];

    const hasAnySyncedItems =
      agents.length > 0 ||
      tasks.length > 0 ||
      scheduledTasks.length > 0 ||
      memoryEntries.length > 0;

    return {
      hasSyncedWorkspaceData: hasAnySyncedItems,
      syncedAtMs: Number(row.synced_at_ms),
      agents,
      tasks,
      scheduledTasks,
      memoryEntries,
      rulesSummary: String(row.rules_summary || ''),
    };
  }

  public upsertDeviceLiveStatus(input: {
    deviceId: string;
    sessionId: string;
    wsConnected: boolean;
    killSwitchActive?: boolean;
    pendingApprovalCount?: number;
    pendingApprovalSummary?: string;
    lastWsEventMs?: number;
  }): DeviceLiveStatusRecord {
    const nowMs = Date.now();
    const existing = this.getDeviceLiveStatus(input.deviceId);
    const merged: DeviceLiveStatusRecord = {
      deviceId: input.deviceId,
      sessionId: input.sessionId,
      wsConnected: input.wsConnected,
      killSwitchActive: input.killSwitchActive ?? existing?.killSwitchActive ?? false,
      pendingApprovalCount: input.pendingApprovalCount ?? existing?.pendingApprovalCount ?? 0,
      pendingApprovalSummary: (
        input.pendingApprovalSummary ??
        existing?.pendingApprovalSummary ??
        ''
      ).slice(0, 240),
      lastWsEventMs: input.lastWsEventMs ?? nowMs,
      updatedAtMs: nowMs,
    };

    this.db
      .prepare(
        `INSERT OR REPLACE INTO device_live_status (
          device_id, session_id, ws_connected, kill_switch_active,
          pending_approval_count, pending_approval_summary, last_ws_event_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        merged.deviceId,
        merged.sessionId,
        merged.wsConnected ? 1 : 0,
        merged.killSwitchActive ? 1 : 0,
        merged.pendingApprovalCount,
        merged.pendingApprovalSummary,
        merged.lastWsEventMs,
        merged.updatedAtMs,
      );

    return merged;
  }

  public getDeviceLiveStatus(deviceId: string): DeviceLiveStatusRecord | null {
    const r = this.db
      .prepare(
        `SELECT device_id, session_id, ws_connected, kill_switch_active,
                pending_approval_count, pending_approval_summary, last_ws_event_ms, updated_at_ms
         FROM device_live_status WHERE device_id = ?`,
      )
      .get(deviceId) as Record<string, unknown> | undefined;

    if (!r) return null;
    return {
      deviceId: String(r.device_id),
      sessionId: String(r.session_id),
      wsConnected: Number(r.ws_connected) === 1,
      killSwitchActive: Number(r.kill_switch_active) === 1,
      pendingApprovalCount: Number(r.pending_approval_count),
      pendingApprovalSummary: String(r.pending_approval_summary || ''),
      lastWsEventMs: Number(r.last_ws_event_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  public recordRemoteDeviceCommand(input: {
    commandId: string;
    targetDeviceId: string;
    source: 'web' | 'openclaw';
    commandText: string;
    status: RemoteDeviceCommandStatus;
    resultSummary?: string;
  }): RemoteDeviceCommandRecord {
    const nowMs = Date.now();
    const record: RemoteDeviceCommandRecord = {
      commandId: input.commandId,
      targetDeviceId: input.targetDeviceId,
      source: input.source,
      commandText: input.commandText.slice(0, 400),
      status: input.status,
      resultSummary: (input.resultSummary || '').slice(0, 400),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    this.db
      .prepare(
        `INSERT OR REPLACE INTO remote_device_commands (
          command_id, target_device_id, source, command_text, status, result_summary, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.commandId,
        record.targetDeviceId,
        record.source,
        record.commandText,
        record.status,
        record.resultSummary,
        record.createdAtMs,
        record.updatedAtMs,
      );

    return record;
  }

  public updateRemoteDeviceCommandStatus(
    commandId: string,
    status: RemoteDeviceCommandStatus,
    resultSummary?: string,
  ): RemoteDeviceCommandRecord | null {
    const nowMs = Date.now();
    const existing = this.db
      .prepare(
        `SELECT command_id, target_device_id, source, command_text, status, result_summary, created_at_ms, updated_at_ms
         FROM remote_device_commands WHERE command_id = ?`,
      )
      .get(commandId) as Record<string, unknown> | undefined;

    if (!existing) return null;

    const mergedSummary = (
      typeof resultSummary === 'string' && resultSummary.length > 0
        ? resultSummary
        : String(existing.result_summary || '')
    ).slice(0, 400);

    this.db
      .prepare(
        `UPDATE remote_device_commands SET status = ?, result_summary = ?, updated_at_ms = ? WHERE command_id = ?`,
      )
      .run(status, mergedSummary, nowMs, commandId);

    return {
      commandId: String(existing.command_id),
      targetDeviceId: String(existing.target_device_id),
      source: String(existing.source) as 'web' | 'openclaw',
      commandText: String(existing.command_text),
      status,
      resultSummary: mergedSummary,
      createdAtMs: Number(existing.created_at_ms),
      updatedAtMs: nowMs,
    };
  }

  public listRemoteDeviceCommands(deviceId?: string, limit = 30): RemoteDeviceCommandRecord[] {
    const safeLimit = Math.max(1, Math.min(80, limit));
    const rows = (
      deviceId
        ? this.db
            .prepare(
              `SELECT command_id, target_device_id, source, command_text, status, result_summary, created_at_ms, updated_at_ms
               FROM remote_device_commands WHERE target_device_id = ? ORDER BY created_at_ms DESC LIMIT ?`,
            )
            .all(deviceId, safeLimit)
        : this.db
            .prepare(
              `SELECT command_id, target_device_id, source, command_text, status, result_summary, created_at_ms, updated_at_ms
               FROM remote_device_commands ORDER BY created_at_ms DESC LIMIT ?`,
            )
            .all(safeLimit)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      commandId: String(r.command_id),
      targetDeviceId: String(r.target_device_id),
      source: String(r.source) as 'web' | 'openclaw',
      commandText: String(r.command_text),
      status: String(r.status) as RemoteDeviceCommandStatus,
      resultSummary: String(r.result_summary || ''),
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    }));
  }

  public close(): void {
    this.db.close();
  }
}

export function deterministicAnalyzeAndroidCommand(commandText: string): {
  operationType: string;
  operationNameArabic: string;
  target: string;
  reasonArabic: string;
  expectedImpactArabic: string;
  parameters: Record<string, string>;
  isAmbiguous: boolean;
  assistantReplyArabic: string;
} {
  const clean = commandText.trim();
  const lower = clean.toLowerCase();

  if (!clean || clean.length < 2) {
    return {
      operationType: 'ambiguous_unclassified_action',
      operationNameArabic: 'أمر غير مكتمل',
      target: 'unknown',
      reasonArabic: 'النص المرسل فارغ أو قصير جداً.',
      expectedImpactArabic: 'تم الإيقاف لحين توضيح الأمر.',
      parameters: {},
      isAmbiguous: true,
      assistantReplyArabic: 'من فضلك اذكر الأمر المطلوب بوضوح حتى يتم فحصه عبر محرك الموافقات.',
    };
  }

  if (/(فحص\s*الأمان|أمان\s*الجهاز|تدقيق\s*الأمان|security\s*audit)/i.test(lower)) {
    return {
      operationType: 'device_security_audit',
      operationNameArabic: 'فحص أمان الجهاز (Device Security Audit)',
      target: 'android.device.security',
      reasonArabic: 'طلب المستخدم فحص الإعدادات الأمنية الرسمية للجهاز.',
      expectedImpactArabic: 'قراءة مؤشرات الأمان المتاحة دون تعديل أي إعداد.',
      parameters: { scope: 'official_apis' },
      isAmbiguous: false,
      assistantReplyArabic: 'تم تحليل الأمر: فحص أمان الجهاز عبر الواجهات الرسمية.',
    };
  }

  if (/(صلاحيات|أذونات|فحص\s*الصلاحيات|inspect\s*permissions)/i.test(lower)) {
    return {
      operationType: 'inspect_permissions',
      operationNameArabic: 'فحص حالة الصلاحيات الفعلي',
      target: 'RealPermissionInspector',
      reasonArabic: 'مراجعة حالة الأذونات الرسمية الحالية.',
      expectedImpactArabic: 'قراءة الحالة فقط دون طلب أذونات جديدة.',
      parameters: { mode: 'read_only' },
      isAmbiguous: false,
      assistantReplyArabic: 'تم التعرف على الأمر: فحص حالة الصلاحيات الفعلي.',
    };
  }

  if (/(افتح\s*تطبيق|شغّل|شغل|فتح\s+تطبيق|open\s+app)/i.test(lower)) {
    const appTarget = clean
      .replace(/^(افتح\s*تطبيق|شغّل\s*تطبيق|شغل\s*تطبيق|افتح|شغّل|شغل|open\s+app)/i, '')
      .trim() || 'requested_app';
    return {
      operationType: 'open_app',
      operationNameArabic: `فتح تطبيق: ${appTarget}`,
      target: appTarget,
      reasonArabic: 'طلب المستخدم فتح تطبيق مثبت عبر Android Launcher APIs.',
      expectedImpactArabic: `الانتقال إلى شاشة التطبيق (${appTarget}) إذا كان مرئياً ومصرحاً به.`,
      parameters: { appQuery: appTarget },
      isAmbiguous: false,
      assistantReplyArabic: `جاري تمرير طلب فتح "${appTarget}" عبر بوابة الصلاحيات والموافقات.`,
    };
  }

  if (/(إشعارات|الاشعارات|اقرأ\s*الإشعارات|ملخص\s*الإشعارات|notifications)/i.test(lower)) {
    return {
      operationType: 'read_notifications',
      operationNameArabic: 'مراجعة الإشعارات المصفاة',
      target: 'MadarNotificationListenerService',
      reasonArabic: 'عرض الإشعارات غير الحساسة بعد تصفية OTP والبيانات البنكية محلياً.',
      expectedImpactArabic: 'يتطلب موافقة فردية صريحة وتفعيل Notification Listener.',
      parameters: { privacyFilter: 'strict_local' },
      isAmbiguous: false,
      assistantReplyArabic: 'تم تصنيف الأمر كقراءة إشعارات محمية بمرشح الخصوصية وتنتظر الموافقة.',
    };
  }

  if (/(ملفات|مجلد|saf|اقرأ\s*ملف|حفظ\s*ملف)/i.test(lower)) {
    const isWrite = /(اكتب|أنشئ|انشئ|حفظ|عدل|تعديل|write|save)/i.test(lower);
    return {
      operationType: isWrite ? 'saf_write_file' : 'saf_list_files',
      operationNameArabic: isWrite ? 'كتابة ملف ضمن نطاق SAF' : 'استعراض ملفات SAF المصرح بها',
      target: 'StorageAccessFramework',
      reasonArabic: 'التعامل مع الملفات داخل المجلدات المفوضة فقط عبر SAF.',
      expectedImpactArabic: isWrite
        ? 'سيُكتب داخل المجلد المفوض بعد الموافقة الفردية.'
        : 'استعراض أسماء الملفات المصرح بها فقط.',
      parameters: { mode: isWrite ? 'write' : 'list' },
      isAmbiguous: false,
      assistantReplyArabic: 'تم توجيه الأمر لمدير ملفات SAF عبر محرك الموافقات.',
    };
  }

  if (/(واتساب|ارسل\s*رسالة|أرسل\s*رسالة|نشر|دفع|شراء|حذف|مسح)/i.test(lower)) {
    const opType = /(دفع|شراء)/i.test(lower)
      ? 'billing_payment'
      : /(حذف|مسح)/i.test(lower)
        ? 'delete_file'
        : 'send_external_message';
    return {
      operationType: opType,
      operationNameArabic: `عملية حساسة: ${clean.slice(0, 60)}`,
      target: clean.slice(0, 60),
      reasonArabic: 'العملية ذات أثر خارجي أو مالي أو حذفي.',
      expectedImpactArabic: 'يتطلب موافقة فردية صريحة مقيدة ببصمة هذه العملية فقط.',
      parameters: { rawCommand: clean.slice(0, 120) },
      isAmbiguous: false,
      assistantReplyArabic: 'عملية حساسة — لن يتم أي تنفيذ قبل موافقتك الفردية الصريحة.',
    };
  }

  if (/(اضغط|انقر|اكتب|مرر|تصفح|اقرأ\s*الشاشة|tap|scroll|click)/i.test(lower)) {
    const opType = /(اكتب|type)/i.test(lower)
      ? 'accessibility_type'
      : /(مرر|تصفح|scroll)/i.test(lower)
        ? 'accessibility_scroll'
        : /(اقرأ|read)/i.test(lower)
          ? 'accessibility_read'
          : 'accessibility_tap';
    return {
      operationType: opType,
      operationNameArabic: `تفاعل واجهة: ${clean.slice(0, 50)}`,
      target: clean.slice(0, 60),
      reasonArabic: 'التنقل أو التفاعل المصرح به عبر MadarAccessibilityService.',
      expectedImpactArabic: 'يتطلب تفعيل خدمة الوصول + موافقة فردية وعدم تفعيل Kill Switch.',
      parameters: { query: clean.slice(0, 120) },
      isAmbiguous: false,
      assistantReplyArabic: 'تم تحليل التفاعل وتمريره إلى فحص Accessibility ومحرك الموافقات.',
    };
  }

  return {
    operationType: 'ambiguous_unclassified_action',
    operationNameArabic: `أمر يحتاج توضيحاً: ${clean.slice(0, 50)}`,
    target: 'unknown',
    reasonArabic: 'لم تتطابق الصيغة مع عملية تحكم واضحة ومأمونة.',
    expectedImpactArabic: 'تم إيقاف التنفيذ تلقائياً وسؤال المستخدم.',
    parameters: { rawCommand: clean.slice(0, 120) },
    isAmbiguous: true,
    assistantReplyArabic: `الأمر "${clean.slice(0, 60)}" غير واضح المخاطر؛ تم إيقافه بانتظار توضيحك أو قرارك.`,
  };
}

export function buildServerSecuritySummary(payload: SyncedSecurityAuditPayload): {
  serverSummaryArabic: string;
  serverRecommendations: string[];
} {
  const highRisk = payload.checks.filter((c) => c.status === 'POTENTIAL_RISK');
  const review = payload.checks.filter((c) => c.status === 'NEEDS_REVIEW');
  const unverifiable = payload.checks.filter((c) => c.status === 'UNVERIFIABLE');

  const summary =
    `تقرير فحص أمان (${payload.deviceName} · Android ${payload.androidVersion} · مستوى تصحيح ${payload.securityPatchLevel}): ` +
    `${highRisk.length} ملاحظات خطر محتمل، ${review.length} تحتاج مراجعة، ` +
    `و${unverifiable.length} عناصر غير قابلة للتحقق المباشر ضمن صلاحيات النظام.`;

  const recs = Array.from(
    new Set([
      ...payload.recommendationsArabic,
      ...highRisk.map((c) => c.recommendationArabic),
      ...review.map((c) => c.recommendationArabic),
    ].filter((r) => r && r.trim().length > 0)),
  ).slice(0, 8);

  return {
    serverSummaryArabic: summary,
    serverRecommendations:
      recs.length > 0
        ? recs
        : ['استمر في مراجعة الصلاحيات الحساسة وتحديثات الأمان الدورية من إعدادات الجهاز.'],
  };
}
