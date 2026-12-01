import { containsSensitivePayload } from '../cryptoWeb.ts';
import {
  D1ControlSyncStore,
  deterministicAnalyzeAndroidCommand,
} from '../stores/d1ControlSyncStore.ts';
import { D1PairingStore } from '../stores/d1PairingStore.ts';
import type {
  MadarWorkerEnv,
  RemoteDeviceCommandStatus,
  SyncedControlLogInput,
} from '../types.ts';

interface AttachedSocketMeta {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  rawToken: string;
  connectedAtMs: number;
}

/**
 * MadarDeviceHub Durable Object
 * Authoritative live connection registry & command router for paired Android devices (/api/android/ws).
 * - Verifies session token on WS connect & on every frame.
 * - Enforces command deduplication & Kill Switch block.
 * - NEVER bypasses Android's individual MadarPermissionApprovalEngine gate.
 */
export class MadarDeviceHub {
  private readonly ctx: DurableObjectState;
  private readonly env: MadarWorkerEnv;
  private readonly pairingStore: D1PairingStore;
  private readonly controlSyncStore: D1ControlSyncStore;

  constructor(ctx: DurableObjectState, env: MadarWorkerEnv) {
    this.ctx = ctx;
    this.env = env;
    this.pairingStore = new D1PairingStore(env);
    this.controlSyncStore = new D1ControlSyncStore(env.DB);
  }

  public async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // 1) WebSocket Upgrade forwarded by Hono Worker after initial Bearer verification
    if (url.pathname === '/internal/ws') {
      const upgrade = request.headers.get('Upgrade') || '';
      if (upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }

      const sessionId = url.searchParams.get('sessionId') || '';
      const deviceId = url.searchParams.get('deviceId') || '';
      const deviceName = url.searchParams.get('deviceName') || 'Android Device';
      const rawToken = url.searchParams.get('token') || '';

      if (!sessionId || !deviceId || !rawToken) {
        return new Response('Missing authenticated session metadata', { status: 401 });
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const attachment: AttachedSocketMeta = {
        sessionId,
        deviceId,
        deviceName,
        rawToken,
        connectedAtMs: Date.now(),
      };

      this.ctx.acceptWebSocket(server, [`dev:${deviceId}`, `sess:${sessionId}`]);
      server.serializeAttachment(attachment);

      await this.controlSyncStore.upsertDeviceLiveStatus({
        deviceId,
        sessionId,
        wsConnected: true,
        lastWsEventMs: Date.now(),
      });

      server.send(
        JSON.stringify({
          type: 'connected',
          sessionId,
          deviceId,
          serverTimeMs: Date.now(),
        })
      );

      return new Response(null, { status: 101, webSocket: client });
    }

    // 2) Dispatch Remote Command with Idempotency, Kill Switch, and Android Approval Gate
    if (url.pathname === '/internal/dispatch' && request.method === 'POST') {
      const body = (await request.json()) as {
        commandId: string;
        idempotencyKey?: string;
        targetDeviceId: string;
        source: 'web' | 'openclaw';
        commandText: string;
      };

      const targetDeviceId = (body.targetDeviceId || '').trim();
      const commandText = (body.commandText || '').trim();
      const idempotencyKey = (body.idempotencyKey || '').trim() || undefined;

      // Command Deduplication check
      if (idempotencyKey) {
        const existing = await this.controlSyncStore.findRemoteCommandByIdempotencyKey(
          idempotencyKey
        );
        if (existing) {
          return Response.json({
            ok: true,
            deduplicated: true,
            delivered: existing.status === 'dispatched' || existing.status === 'awaiting_approval',
            command: existing,
            message: 'تم رصد طلب مكرر بنفس معرّف التنفيذ (Idempotency) — تم إرجاع النتيجة السابقة بدون تكرار.',
          });
        }
      }

      // Check Kill Switch before dispatch
      const liveStatus = await this.controlSyncStore.getDeviceLiveStatus(targetDeviceId);
      if (liveStatus?.killSwitchActive) {
        const blocked = await this.controlSyncStore.recordRemoteDeviceCommand({
          commandId: body.commandId,
          idempotencyKey,
          targetDeviceId,
          source: body.source,
          commandText,
          status: 'blocked_kill_switch',
          resultSummary: 'مرفوض: وضع Kill Switch مفعّل على الهاتف المقترن.',
        });
        return Response.json(
          {
            ok: false,
            code: 'KILL_SWITCH_ACTIVE',
            error:
              'وضع Kill Switch مفعّل على الهاتف؛ يمنع إرسال أي أوامر حتى يُلغى يدوياً من الهاتف.',
            command: blocked,
          },
          { status: 409 }
        );
      }

      const sockets = this.ctx.getWebSockets(`dev:${targetDeviceId}`);
      let sent = 0;

      for (const ws of sockets) {
        const meta = (ws.deserializeAttachment() as AttachedSocketMeta | null) ?? null;
        if (!meta) continue;
        const verified = await this.pairingStore.verifyAccessToken(meta.rawToken);
        if (!verified.ok) {
          try {
            ws.send(
              JSON.stringify({
                type: 'session:invalidated',
                code: verified.code,
                messageArabic: verified.error,
                serverTimeMs: Date.now(),
              })
            );
            ws.close(4401, verified.code);
          } catch {
            // Socket already closing
          }
          continue;
        }

        try {
          ws.send(
            JSON.stringify({
              type: 'remote:command',
              commandId: body.commandId,
              source: body.source,
              commandText,
              requiresPhoneApprovalGate: true,
              issuedAtMs: Date.now(),
            })
          );
          sent += 1;
        } catch {
          // Ignore broken pipe
        }
      }

      if (sent === 0) {
        await this.controlSyncStore.upsertDeviceLiveStatus({
          deviceId: targetDeviceId,
          sessionId: liveStatus?.sessionId || '',
          wsConnected: false,
          lastWsEventMs: Date.now(),
        });
        const offlineCmd = await this.controlSyncStore.recordRemoteDeviceCommand({
          commandId: body.commandId,
          idempotencyKey,
          targetDeviceId,
          source: body.source,
          commandText,
          status: 'device_offline',
          resultSummary: 'الجهاز غير متصل بقناة WSS (/api/android/ws) حالياً.',
        });
        return Response.json(
          {
            ok: false,
            code: 'DEVICE_OFFLINE',
            error:
              'الجهاز غير متصل بقناة WSS الآن؛ افتح اتصال WSS من التطبيق أولاً ولن يُنفذ شيء في الخفاء.',
            command: offlineCmd,
          },
          { status: 409 }
        );
      }

      const dispatched = await this.controlSyncStore.recordRemoteDeviceCommand({
        commandId: body.commandId,
        idempotencyKey,
        targetDeviceId,
        source: body.source,
        commandText,
        status: 'dispatched',
        resultSummary:
          'أُرسل الأمر عبر Durable Object WSS وبانتظار فحص الصلاحيات وموافقة المستخدم الفردية على الهاتف.',
      });

      return Response.json(
        {
          ok: true,
          deduplicated: false,
          socketCount: sent,
          message:
            'تم إرسال الأمر إلى الهاتف عبر WSS وسيمر إجبارياً عبر محرك الموافقات وKill Switch على الجهاز.',
          command: dispatched,
        },
        { status: 202 }
      );
    }

    // 3) Live Revocation of Session WebSockets
    if (url.pathname === '/internal/revoke-session' && request.method === 'POST') {
      const body = (await request.json()) as { sessionId?: string; deviceId?: string };
      const sessionId = (body.sessionId || '').trim();
      const sockets = sessionId
        ? this.ctx.getWebSockets(`sess:${sessionId}`)
        : this.ctx.getWebSockets();

      let closed = 0;
      for (const ws of sockets) {
        const meta = (ws.deserializeAttachment() as AttachedSocketMeta | null) ?? null;
        if (sessionId && meta && meta.sessionId !== sessionId) continue;
        try {
          ws.send(
            JSON.stringify({
              type: 'session:invalidated',
              code: 'SESSION_REVOKED',
              messageArabic: 'تم إلغاء هذه الجلسة من الخادم — توقف الاتصال فوراً.',
              serverTimeMs: Date.now(),
            })
          );
          ws.close(4401, 'Session revoked');
          closed += 1;
        } catch {
          // Ignore
        }
        if (meta?.deviceId) {
          await this.controlSyncStore.upsertDeviceLiveStatus({
            deviceId: meta.deviceId,
            sessionId: meta.sessionId,
            wsConnected: false,
            lastWsEventMs: Date.now(),
          });
        }
      }

      return Response.json({ ok: true, closed });
    }

    // 4) Inspect Connected Device Sessions inside Durable Object
    if (url.pathname === '/internal/status' && request.method === 'GET') {
      const allSockets = this.ctx.getWebSockets();
      const connectedSessions: Array<{ deviceId: string; sessionId: string }> = [];
      for (const ws of allSockets) {
        const meta = (ws.deserializeAttachment() as AttachedSocketMeta | null) ?? null;
        if (meta) {
          connectedSessions.push({ deviceId: meta.deviceId, sessionId: meta.sessionId });
        }
      }
      return Response.json({ ok: true, connectedSessions });
    }

    return new Response('Not Found inside MadarDeviceHub', { status: 404 });
  }

  public async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const meta = (ws.deserializeAttachment() as AttachedSocketMeta | null) ?? null;
    if (!meta) {
      ws.close(4401, 'Missing session');
      return;
    }

    try {
      const rawText =
        typeof message === 'string' ? message : new TextDecoder().decode(message);
      const msg = JSON.parse(rawText) as {
        type?: string;
        requestId?: string;
        commandText?: string;
        entries?: SyncedControlLogInput[];
        operationId?: string;
        operationType?: string;
        summary?: string;
        reasonArabic?: string;
        killSwitchActive?: boolean;
        pendingApprovalCount?: number;
        pendingApprovalSummary?: string;
        commandId?: string;
        status?: RemoteDeviceCommandStatus;
        resultSummary?: string;
      };

      const authRecheck = await this.pairingStore.verifyAccessToken(meta.rawToken);
      if (!authRecheck.ok) {
        ws.send(
          JSON.stringify({
            type: 'session:invalidated',
            code: authRecheck.code,
            messageArabic: authRecheck.error,
          })
        );
        ws.close(4401, authRecheck.code);
        return;
      }

      if (msg.type === 'ping') {
        await this.controlSyncStore.upsertDeviceLiveStatus({
          deviceId: meta.deviceId,
          sessionId: meta.sessionId,
          wsConnected: true,
          lastWsEventMs: Date.now(),
        });
        ws.send(JSON.stringify({ type: 'pong', serverTimeMs: Date.now() }));
        return;
      }

      if (msg.type === 'device:status') {
        const updated = await this.controlSyncStore.upsertDeviceLiveStatus({
          deviceId: meta.deviceId,
          sessionId: meta.sessionId,
          wsConnected: true,
          killSwitchActive:
            typeof msg.killSwitchActive === 'boolean' ? msg.killSwitchActive : undefined,
          pendingApprovalCount:
            typeof msg.pendingApprovalCount === 'number'
              ? Math.max(0, Math.min(20, msg.pendingApprovalCount))
              : undefined,
          pendingApprovalSummary:
            typeof msg.pendingApprovalSummary === 'string'
              ? msg.pendingApprovalSummary
              : undefined,
          lastWsEventMs: Date.now(),
        });
        ws.send(
          JSON.stringify({
            type: 'device:status_ack',
            status: updated,
            serverTimeMs: Date.now(),
          })
        );
        return;
      }

      if (msg.type === 'remote:command_status' && msg.commandId && msg.status) {
        const allowedStatuses = new Set<RemoteDeviceCommandStatus>([
          'awaiting_approval',
          'approved',
          'rejected',
          'blocked_kill_switch',
          'executed',
          'failed',
        ]);
        if (allowedStatuses.has(msg.status)) {
          const safeSummary =
            typeof msg.resultSummary === 'string' && !containsSensitivePayload(msg.resultSummary)
              ? msg.resultSummary
              : 'تحديث حالة الأمر من الهاتف';
          await this.controlSyncStore.updateRemoteDeviceCommandStatus(
            String(msg.commandId).slice(0, 80),
            msg.status,
            safeSummary
          );
        }
        ws.send(
          JSON.stringify({
            type: 'remote:command_status_ack',
            commandId: msg.commandId,
            serverTimeMs: Date.now(),
          })
        );
        return;
      }

      if (msg.type === 'command:analyze') {
        const text = String(msg.commandText || '').trim();
        if (containsSensitivePayload(text)) {
          ws.send(
            JSON.stringify({
              type: 'command:rejected',
              requestId: msg.requestId || '',
              code: 'SENSITIVE_PAYLOAD_BLOCKED',
              error: 'يمنع إرسال كلمات مرور أو رموز تحقق لتحليل الأوامر.',
            })
          );
          return;
        }
        const analysis = deterministicAnalyzeAndroidCommand(text);
        ws.send(
          JSON.stringify({
            type: 'command:analysis',
            requestId: msg.requestId || '',
            analysis,
          })
        );
        return;
      }

      if (msg.type === 'execution:sync') {
        const safeOperationId =
          typeof msg.operationId === 'string' && msg.operationId.trim()
            ? msg.operationId.trim().slice(0, 80)
            : `ws_${Date.now()}`;
        const items: SyncedControlLogInput[] = Array.isArray(msg.entries)
          ? msg.entries
          : [
              {
                operationId: safeOperationId,
                operationType: String(msg.operationType || 'unknown').slice(0, 80),
                decision: 'CONTROL_EXECUTED',
                executionStatus: 'EXECUTED_SUCCESS',
                fingerprintPrefix: 'ws',
                summaryArabic: String(msg.summary || 'مزامنة تنفيذ').slice(0, 240),
                decidedAtMs: Date.now(),
              },
            ];
        const stats = await this.controlSyncStore.recordControlLogs(
          meta.sessionId,
          meta.deviceId,
          items
        );
        ws.send(
          JSON.stringify({
            type: 'execution:synced',
            inserted: stats.inserted,
            rejectedSensitive: stats.rejectedSensitive,
            serverTimeMs: Date.now(),
          })
        );
        return;
      }

      if (msg.type === 'kill_switch:activated') {
        await this.controlSyncStore.upsertDeviceLiveStatus({
          deviceId: meta.deviceId,
          sessionId: meta.sessionId,
          wsConnected: true,
          killSwitchActive: true,
          pendingApprovalCount: 0,
          pendingApprovalSummary: '',
          lastWsEventMs: Date.now(),
        });
        const stats = await this.controlSyncStore.recordControlLogs(meta.sessionId, meta.deviceId, [
          {
            operationId: `ks_${Date.now()}`,
            operationType: 'kill_switch',
            decision: 'KILL_SWITCH_TRIGGERED',
            executionStatus: 'STOPPED_BY_KILL_SWITCH',
            fingerprintPrefix: 'killswitch',
            summaryArabic: String(msg.reasonArabic || 'تفعيل STOP / KILL SWITCH من الجهاز'),
            decidedAtMs: Date.now(),
          },
        ]);
        ws.send(
          JSON.stringify({
            type: 'kill_switch:ack',
            inserted: stats.inserted,
            serverTimeMs: Date.now(),
          })
        );
        return;
      }

      if (msg.type === 'kill_switch:reset') {
        await this.controlSyncStore.upsertDeviceLiveStatus({
          deviceId: meta.deviceId,
          sessionId: meta.sessionId,
          wsConnected: true,
          killSwitchActive: false,
          lastWsEventMs: Date.now(),
        });
        ws.send(
          JSON.stringify({
            type: 'kill_switch:reset_ack',
            serverTimeMs: Date.now(),
          })
        );
      }
    } catch {
      // Ignore malformed JSON frames
    }
  }

  public async webSocketClose(ws: WebSocket): Promise<void> {
    const meta = (ws.deserializeAttachment() as AttachedSocketMeta | null) ?? null;
    if (!meta) return;
    const remaining = this.ctx.getWebSockets(`dev:${meta.deviceId}`).filter((s) => s !== ws);
    if (remaining.length === 0) {
      await this.controlSyncStore.upsertDeviceLiveStatus({
        deviceId: meta.deviceId,
        sessionId: meta.sessionId,
        wsConnected: false,
        lastWsEventMs: Date.now(),
      });
    }
  }

  public async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
