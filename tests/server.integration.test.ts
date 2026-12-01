import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createMadarServer } from '../server.ts';

async function startTestInstance(extra?: {
  now?: () => number;
  accessTokenTtlMs?: number;
  refreshTokenTtlMs?: number;
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'madar-phase5-test-'));
  const instance = await createMadarServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpDir,
    skipVite: true,
    now: extra?.now,
    accessTokenTtlMs: extra?.accessTokenTtlMs,
    refreshTokenTtlMs: extra?.refreshTokenTtlMs,
  });
  const baseUrl = `http://127.0.0.1:${instance.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${instance.port}`;

  return {
    ...instance,
    tmpDir,
    baseUrl,
    wsBaseUrl,
    cleanup: async () => {
      await instance.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function pairDevice(baseUrl: string, deviceId = 'dev-pixel9-01') {
  const createRes = await fetch(`${baseUrl}/api/auth/pairing/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountLabel: 'العميد',
      expectedDeviceName: 'Pixel 9 Pro',
      ttlSeconds: 300,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {
    ok: boolean;
    requestId: string;
    pairingCode: string;
  };
  assert.equal(created.ok, true);
  assert.ok(created.pairingCode.startsWith('MDR-'));

  const exRes = await fetch(`${baseUrl}/api/auth/pairing/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairingCode: created.pairingCode,
      deviceId,
      deviceName: 'Pixel 9 Pro',
      appVersion: '1.0',
    }),
  });
  assert.equal(exRes.status, 200);
  const exchanged = (await exRes.json()) as {
    ok: boolean;
    sessionId: string;
    deviceId: string;
    accessToken: string;
    refreshToken: string;
  };
  assert.equal(exchanged.ok, true);
  assert.ok(exchanged.accessToken.startsWith('mdr_at_'));
  assert.ok(exchanged.refreshToken.startsWith('mdr_rt_'));
  return { created, exchanged };
}

function connectWs(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ ws: WebSocket; firstMessage: Record<string, unknown> }>((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = (code: number) => {
      cleanup();
      reject(new Error(`WS closed prematurely (${code})`));
    };
    const onMessage = (raw: Buffer | string) => {
      cleanup();
      const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
      resolve({ ws, firstMessage: parsed });
    };
    const cleanup = () => {
      ws.off('error', onErr);
      ws.off('close', onClose);
      ws.off('message', onMessage);
    };
    ws.on('error', onErr);
    ws.on('close', onClose);
    ws.on('message', onMessage);
  });
}

function waitForWsMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 3000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('Timed out waiting for WS message'));
    }, timeoutMs);
    const handler = (raw: Buffer | string) => {
      try {
        const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', handler);
          resolve(parsed);
        }
      } catch {
        // ignore non-json
      }
    };
    ws.on('message', handler);
  });
}

test('1. Preserves legacy Web/WhatsApp/Health routes alongside SQLite sync context', async () => {
  const srv = await startTestInstance();
  try {
    const health = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const healthJson = (await health.json()) as { ok: boolean; fullPermissionsWithDecisionGate: boolean };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.fullPermissionsWithDecisionGate, true);

    const syncRes = await fetch(`${srv.baseUrl}/api/system/sync-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rulesSummary: 'أبلغني قبل أي خطوة خارجية',
        agents: [
          {
            id: 'ag-1',
            codeName: 'A1',
            name: 'وكيل الحماية',
            specialty: 'أمن واختبارات',
            status: 'working',
            currentTaskTitle: 'فحص الجاهزية',
            lastHeartbeat: 'الآن',
            capabilities: ['security'],
          },
        ],
        tasks: [
          {
            id: 'tsk-1',
            title: 'مهمة حية',
            agentName: 'وكيل الحماية',
            status: 'active',
            progress: 60,
            updatedAt: 'الآن',
          },
        ],
        scheduledTasks: [],
        memoryEntries: [
          {
            id: 'mem-1',
            title: 'سياسة التشغيل',
            category: 'security',
            content: 'عدم إرسال بيانات حساسة',
            createdAt: '2026-11-29',
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    const alertsRes = await fetch(`${srv.baseUrl}/api/system/pending-alerts`);
    assert.equal(alertsRes.status, 200);

    const telemetryBlocked = await fetch(`${srv.baseUrl}/api/android/device-telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Pixel 9 Pro', authorizedByOwner: false }),
    });
    assert.equal(telemetryBlocked.status, 403);

    const telemetryRes = await fetch(`${srv.baseUrl}/api/android/device-telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Pixel 9 Pro', localIp: '10.0.0.5', authorizedByOwner: true }),
    });
    assert.equal(telemetryRes.status, 200);
    const telemetryGet = await fetch(`${srv.baseUrl}/api/android/device-telemetry`);
    assert.equal(telemetryGet.status, 200);

    const waInRes = await fetch(`${srv.baseUrl}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '201202592004', body: 'فحص الأمان' }),
    });
    assert.equal(waInRes.status, 200);
    const waList = await fetch(`${srv.baseUrl}/api/whatsapp/incoming`);
    assert.equal(waList.status, 200);
  } finally {
    await srv.cleanup();
  }
});

test('2. Enforces single-use pairing codes, token rotation, replay protection, and revocation', async () => {
  const srv = await startTestInstance();
  try {
    const { created, exchanged } = await pairDevice(srv.baseUrl, 'dev-pair-test');

    // Single-use pairing code cannot be exchanged twice
    const replayPair = await fetch(`${srv.baseUrl}/api/auth/pairing/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: created.pairingCode,
        deviceId: 'dev-pair-test',
        deviceName: 'Pixel 9 Pro',
      }),
    });
    assert.equal(replayPair.status, 410);

    // Verify works with valid bearer
    const verifyOk = await fetch(`${srv.baseUrl}/api/auth/session/verify`, {
      headers: { Authorization: `Bearer ${exchanged.accessToken}` },
    });
    assert.equal(verifyOk.status, 200);

    // Refresh rotates access + refresh tokens
    const refreshRes = await fetch(`${srv.baseUrl}/api/auth/session/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refreshToken: exchanged.refreshToken,
        deviceId: exchanged.deviceId,
      }),
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = (await refreshRes.json()) as { accessToken: string; refreshToken: string };
    assert.notEqual(refreshed.accessToken, exchanged.accessToken);
    assert.notEqual(refreshed.refreshToken, exchanged.refreshToken);

    // Replaying old refresh token detects replay and revokes session!
    const replayRefresh = await fetch(`${srv.baseUrl}/api/auth/session/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refreshToken: exchanged.refreshToken,
        deviceId: exchanged.deviceId,
      }),
    });
    assert.equal(replayRefresh.status, 401);

    // Previously issued access token is now rejected
    const verifyAfterRevoke = await fetch(`${srv.baseUrl}/api/auth/session/verify`, {
      headers: { Authorization: `Bearer ${refreshed.accessToken}` },
    });
    assert.equal(verifyAfterRevoke.status, 401);
  } finally {
    await srv.cleanup();
  }
});

test('3. Authenticated Android workspace overview, chat errors, control logs, and security reports', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenClawUrl = process.env.OPENCLAW_GATEWAY_URL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENCLAW_GATEWAY_URL;

  const srv = await startTestInstance();
  try {
    // Rejects unauthenticated access
    const unauthLogs = await fetch(`${srv.baseUrl}/api/android/control/logs`);
    assert.equal(unauthLogs.status, 401);

    const { exchanged } = await pairDevice(srv.baseUrl, 'dev-workspace-01');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${exchanged.accessToken}`,
    };

    // Sync real workspace context
    await fetch(`${srv.baseUrl}/api/system/sync-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rulesSummary: 'تأكيد المستخدم أولاً',
        agents: [
          {
            id: 'ag-real-1',
            codeName: 'OP-1',
            name: 'وكيل التشغيل',
            specialty: 'إدارة المهام',
            status: 'working',
            currentTaskTitle: 'تشغيل فحص فعلي',
            lastHeartbeat: 'الآن',
            capabilities: ['android'],
          },
        ],
        tasks: [],
        scheduledTasks: [],
        memoryEntries: [],
      }),
    });

    const overviewRes = await fetch(`${srv.baseUrl}/api/android/workspace/overview`, {
      headers: authHeaders,
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as {
      ok: boolean;
      hasSyncedWorkspaceData: boolean;
      agents: Array<{ id: string }>;
    };
    assert.equal(overview.hasSyncedWorkspaceData, true);
    assert.equal(overview.agents.length, 1);

    // Chat returns honest 503 when Gemini / OpenClaw keys are absent, and persists failed state
    const chatGemini = await fetch(`${srv.baseUrl}/api/android/workspace/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'مرحبا مدار', provider: 'gemini' }),
    });
    assert.equal(chatGemini.status, 503);
    const chatGeminiBody = (await chatGemini.json()) as { code: string; assistantMessage: { status: string } };
    assert.equal(chatGeminiBody.code, 'GEMINI_NOT_CONFIGURED');
    assert.equal(chatGeminiBody.assistantMessage.status, 'failed');

    const chatOc = await fetch(`${srv.baseUrl}/api/android/workspace/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'نفذ عبر openclaw', provider: 'openclaw' }),
    });
    assert.equal(chatOc.status, 503);
    const chatOcBody = (await chatOc.json()) as { code: string };
    assert.equal(chatOcBody.code, 'OPENCLAW_NOT_CONFIGURED');

    // Sensitive content blocked in chat & analyze
    const chatSens = await fetch(`${srv.baseUrl}/api/android/workspace/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'كلمة المرور 123456 OTP', provider: 'gemini' }),
    });
    assert.equal(chatSens.status, 422);

    // Chat history returns stored messages
    const histRes = await fetch(`${srv.baseUrl}/api/android/workspace/chat`, { headers: authHeaders });
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as { messages: Array<{ id: string }> };
    assert.equal(histJson.messages.length, 4);

    // Control log sync + retrieval
    const logSync = await fetch(`${srv.baseUrl}/api/android/control/sync-log`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        entries: [
          {
            operationId: 'op-test-1',
            operationType: 'device_security_audit',
            decision: 'CONTROL_EXECUTED',
            executionStatus: 'EXECUTED_SUCCESS',
            fingerprintPrefix: 'abc123def456',
            summaryArabic: 'فحص أمان مكتمل',
            decidedAtMs: Date.now(),
          },
        ],
      }),
    });
    assert.equal(logSync.status, 200);
    const logsGet = await fetch(`${srv.baseUrl}/api/android/control/logs`, { headers: authHeaders });
    const logsJson = (await logsGet.json()) as { logs: Array<{ operationId: string }> };
    assert.equal(logsJson.logs[0]?.operationId, 'op-test-1');

    // Security audit report consent + sensitive rejection + storage
    const noConsent = await fetch(`${srv.baseUrl}/api/android/security-audit/report`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        reportId: 'rep-1',
        userConsentGranted: false,
        checks: [],
      }),
    });
    assert.equal(noConsent.status, 403);

    const withConsent = await fetch(`${srv.baseUrl}/api/android/security-audit/report`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        reportId: 'rep-valid-1',
        deviceId: exchanged.deviceId,
        deviceName: 'Pixel 9 Pro',
        androidVersion: '15',
        apiLevel: 35,
        securityPatchLevel: '2026-11-05',
        overallStatus: 'SOUND_PER_AVAILABLE_CHECKS',
        checkedAtMs: Date.now(),
        userConsentGranted: true,
        checks: [
          {
            checkId: 'lockscreen',
            titleArabic: 'قفل الشاشة',
            status: 'SOUND_PER_AVAILABLE_CHECKS',
            summaryArabic: 'مفعّل',
            dataSource: 'KeyguardManager',
            confidenceLevel: 'HIGH',
            recommendationArabic: 'حافظ على القفل',
          },
        ],
        unverifiableScopeArabic: [],
        recommendationsArabic: ['تحديث دوري'],
      }),
    });
    assert.equal(withConsent.status, 201);

    const latestSec = await fetch(`${srv.baseUrl}/api/android/security-audit/latest`, {
      headers: authHeaders,
    });
    assert.equal(latestSec.status, 200);
    const latestJson = (await latestSec.json()) as { latestReport: { reportId: string } };
    assert.equal(latestJson.latestReport.reportId, 'rep-valid-1');
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenClawUrl !== undefined) process.env.OPENCLAW_GATEWAY_URL = prevOpenClawUrl;
    await srv.cleanup();
  }
});

test('4. Live WSS channel, Web/OpenClaw guarded command delivery, Kill Switch lock, and live revocation', async () => {
  const prevOcToken = process.env.OPENCLAW_GATEWAY_TOKEN;
  process.env.OPENCLAW_GATEWAY_TOKEN = 'test_openclaw_secret_token_xyz';

  const srv = await startTestInstance();
  try {
    // Unauthenticated WSS rejected with 401
    await assert.rejects(
      () => connectWs(`${srv.wsBaseUrl}/api/android/ws`),
      (err: Error) => /401|Unexpected server response/.test(err.message),
    );

    const { exchanged } = await pairDevice(srv.baseUrl, 'dev-ws-01');
    const { ws, firstMessage } = await connectWs(`${srv.wsBaseUrl}/api/android/ws`, {
      Authorization: `Bearer ${exchanged.accessToken}`,
    });
    assert.equal(firstMessage.type, 'connected');
    assert.equal(firstMessage.deviceId, exchanged.deviceId);

    // Send Web command -> delivered via WSS -> phone acks awaiting_approval -> executed
    const cmdWaiter = waitForWsMessage(ws, (m) => m.type === 'remote:command');
    const dispatchRes = await fetch(
      `${srv.baseUrl}/api/web/devices/${encodeURIComponent(exchanged.deviceId)}/command`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commandText: 'انقر على زر حفظ', source: 'web' }),
      },
    );
    assert.equal(dispatchRes.status, 202);
    const wsFrame = await cmdWaiter;
    assert.equal(wsFrame.requiresPhoneApprovalGate, true);
    const commandId = String(wsFrame.commandId);

    const ackWaiter = waitForWsMessage(ws, (m) => m.type === 'remote:command_status_ack');
    ws.send(
      JSON.stringify({
        type: 'remote:command_status',
        commandId,
        status: 'awaiting_approval',
        resultSummary: 'بانتظار موافقة المستخدم الفردية على الهاتف',
      }),
    );
    await ackWaiter;

    // OpenClaw endpoint auth enforcement & delivery
    const ocBadAuth = await fetch(
      `${srv.baseUrl}/api/openclaw/devices/${encodeURIComponent(exchanged.deviceId)}/command`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong_token',
        },
        body: JSON.stringify({ commandText: 'فحص الصلاحيات' }),
      },
    );
    assert.equal(ocBadAuth.status, 401);

    const ocWaiter = waitForWsMessage(ws, (m) => m.type === 'remote:command' && m.source === 'openclaw');
    const ocValid = await fetch(
      `${srv.baseUrl}/api/openclaw/devices/${encodeURIComponent(exchanged.deviceId)}/command`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test_openclaw_secret_token_xyz',
        },
        body: JSON.stringify({ commandText: 'فحص الصلاحيات' }),
      },
    );
    assert.equal(ocValid.status, 202);
    const ocFrame = await ocWaiter;
    assert.equal(ocFrame.source, 'openclaw');

    // Activate Kill Switch from phone over WSS -> blocks subsequent remote commands
    const ksAckWaiter = waitForWsMessage(ws, (m) => m.type === 'kill_switch:ack');
    ws.send(JSON.stringify({ type: 'kill_switch:activated', reasonArabic: 'اختبار الإيقاف الفوري' }));
    await ksAckWaiter;

    const blockedByKs = await fetch(
      `${srv.baseUrl}/api/openclaw/devices/${encodeURIComponent(exchanged.deviceId)}/command`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test_openclaw_secret_token_xyz',
        },
        body: JSON.stringify({ commandText: 'افتح تطبيق الكاميرا' }),
      },
    );
    assert.equal(blockedByKs.status, 409);
    const blockedJson = (await blockedByKs.json()) as { code: string };
    assert.equal(blockedJson.code, 'KILL_SWITCH_ACTIVE');

    // Web overview reflects live status and remote command states
    const webOverviewRes = await fetch(`${srv.baseUrl}/api/web/devices/overview`);
    const webOverview = (await webOverviewRes.json()) as {
      devices: Array<{ deviceId: string; wsConnected: boolean; killSwitchActive: boolean }>;
      remoteCommands: Array<{ commandId: string; status: string }>;
    };
    const devEntry = webOverview.devices.find((d) => d.deviceId === exchanged.deviceId);
    assert.ok(devEntry);
    assert.equal(devEntry.wsConnected, true);
    assert.equal(devEntry.killSwitchActive, true);
    assert.equal(webOverview.remoteCommands.find((c) => c.commandId === commandId)?.status, 'awaiting_approval');

    // Revoking session immediately invalidates live WSS with session:invalidated + 4401
    const closedPromise = new Promise<{ code: number; invalidatedMsg: Record<string, unknown> | null }>(
      (resolve) => {
        let invalidatedMsg: Record<string, unknown> | null = null;
        ws.on('message', (raw) => {
          const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (parsed.type === 'session:invalidated') invalidatedMsg = parsed;
        });
        ws.on('close', (code) => resolve({ code, invalidatedMsg }));
      },
    );

    const revokeRes = await fetch(
      `${srv.baseUrl}/api/auth/sessions/${encodeURIComponent(exchanged.sessionId)}/revoke`,
      { method: 'POST' },
    );
    assert.equal(revokeRes.status, 200);

    const closed = await closedPromise;
    assert.equal(closed.code, 4401);
    assert.equal(closed.invalidatedMsg?.code, 'SESSION_REVOKED');
  } finally {
    if (prevOcToken === undefined) {
      delete process.env.OPENCLAW_GATEWAY_TOKEN;
    } else {
      process.env.OPENCLAW_GATEWAY_TOKEN = prevOcToken;
    }
    await srv.cleanup();
  }
});

test('5. Node.js Unified Agents Control Center, Infra Control parity, and cloudflare_ai key vault', async () => {
  const srv = await startTestInstance();
  try {
    // 1. Key Vault overview includes cloudflare_ai & admin setup + add cloudflare_ai key
    const ov = await fetch(`${srv.baseUrl}/api/keys/overview`);
    assert.equal(ov.status, 200);
    const ovJson = (await ov.json()) as {
      ok: boolean;
      providers: Record<string, { provider: string }>;
    };
    assert.ok(ovJson.providers.cloudflare_ai);

    const setupRes = await fetch(`${srv.baseUrl}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'NodeInfraTest#2026' }),
    });
    assert.equal(setupRes.status, 201);
    const setupJson = (await setupRes.json()) as { token: string };
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${setupJson.token}`,
    };

    const addCfKey = await fetch(`${srv.baseUrl}/api/keys/cloudflare_ai`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ apiKey: 'cf_node_test_token_1234567890abcdef1234', label: 'Node CF Token' }),
    });
    assert.equal(addCfKey.status, 201);

    // 2. Unified Agents Control Center: seed, create, lifecycle, snapshot, openclaw approval dispatch, cancel
    const agentsList = await fetch(`${srv.baseUrl}/api/agents-center/agents`);
    assert.equal(agentsList.status, 200);
    const agentsJson = (await agentsList.json()) as { ok: boolean; agents: Array<{ id: string }> };
    assert.ok(agentsJson.agents.length >= 4);

    // Unauthenticated mutation blocked with 401 when vault admin auth is configured
    const unauthCreate = await fetch(`${srv.baseUrl}/api/agents-center/agents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'وكيل غير مصرح' }),
    });
    assert.equal(unauthCreate.status, 401);

    const createAgent = await fetch(`${srv.baseUrl}/api/agents-center/agents`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'وكيل عقدة لينكس للاختبار',
        codeName: 'LNX-TST-1',
        runtimeKind: 'openclaw_agent',
        executionTarget: 'linux_server',
        provider: 'openclaw',
        modelName: 'openclaw-linux-bridge',
        specialty: 'تشغيل ومراقبة مهام Linux',
      }),
    });
    assert.equal(createAgent.status, 201);
    const createdAgentJson = (await createAgent.json()) as { agent: { id: string; specialty: string } };
    const agentId = createdAgentJson.agent.id;

    const snap = await fetch(`${srv.baseUrl}/api/agents-center/agents/${agentId}/snapshots`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ note: 'نسخة أولى' }),
    });
    assert.equal(snap.status, 201);
    const snapJson = (await snap.json()) as { snapshot: { id: string } };

    await fetch(`${srv.baseUrl}/api/agents-center/agents/${agentId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ specialty: 'تخصص معدل' }),
    });

    const restore = await fetch(
      `${srv.baseUrl}/api/agents-center/agents/${agentId}/snapshots/${snapJson.snapshot.id}/restore`,
      { method: 'POST', headers: adminHeaders }
    );
    assert.equal(restore.status, 200);
    const restoreJson = (await restore.json()) as { agent: { specialty: string } };
    assert.equal(restoreJson.agent.specialty, 'تشغيل ومراقبة مهام Linux');

    const dispatch = await fetch(`${srv.baseUrl}/api/agents-center/agents/${agentId}/dispatch`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ taskTitle: 'مهمة اختبار OpenClaw', prompt: 'فحص النظام' }),
    });
    assert.equal(dispatch.status, 200);
    const dispatchJson = (await dispatch.json()) as { run: { id: string; status: string } };
    assert.equal(dispatchJson.run.status, 'waiting_approval');

    const cancelRun = await fetch(`${srv.baseUrl}/api/agents-center/runs/${dispatchJson.run.id}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(cancelRun.status, 200);

    // 3. Infra Overview, KV strict secret block + put/get, D1 read-only query, Queues, Workflows, Semantic Memory, Browser SSRF, Linux nodes
    const infraOv = await fetch(`${srv.baseUrl}/api/infra/overview`);
    assert.equal(infraOv.status, 200);
    const infraOvJson = (await infraOv.json()) as { runtime: string; services: Array<{ id: string }> };
    assert.equal(infraOvJson.runtime, 'linux-node-server');
    assert.ok(infraOvJson.services.length >= 10);

    const badKv = await fetch(`${srv.baseUrl}/api/infra/kv/item`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ key: 'platform:leak', value: { apiKey: 'AIzaSyTestSecret1234567890' } }),
    });
    assert.equal(badKv.status, 422);

    const okKv = await fetch(`${srv.baseUrl}/api/infra/kv/item`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ key: 'platform:ui', value: { rtl: true } }),
    });
    assert.equal(okKv.status, 200);

    const d1Bad = await fetch(`${srv.baseUrl}/api/infra/d1/query`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ sql: 'DELETE FROM managed_agents' }),
    });
    assert.equal(d1Bad.status, 400);

    const d1Good = await fetch(`${srv.baseUrl}/api/infra/d1/query`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ sql: 'SELECT id, name FROM managed_agents LIMIT 5' }),
    });
    assert.equal(d1Good.status, 200);

    const memAdd = await fetch(`${srv.baseUrl}/api/infra/memory`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        projectId: 'node-proj-1',
        agentId,
        title: 'ملخص Linux',
        content: 'تشغيل OpenClaw عبر خادم Linux المستقل.',
      }),
    });
    assert.equal(memAdd.status, 201);

    const memSearch = await fetch(`${srv.baseUrl}/api/infra/memory/search`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ projectId: 'node-proj-1', agentId, query: 'OpenClaw' }),
    });
    assert.equal(memSearch.status, 200);
    const memSearchJson = (await memSearch.json()) as { matches: Array<{ projectId: string }> };
    assert.equal(memSearchJson.matches.length, 1);

    const ssrf = await fetch(`${srv.baseUrl}/api/infra/browser/render`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: 'http://127.0.0.1:3000/secret' }),
    });
    assert.equal(ssrf.status, 400);

    const linuxNodes = await fetch(`${srv.baseUrl}/api/linux/nodes`);
    assert.equal(linuxNodes.status, 200);
    const linuxJson = (await linuxNodes.json()) as { nodes: Array<{ nodeId: string }> };
    assert.ok(linuxJson.nodes.length >= 1);

    const ocDispatch = await fetch(`${srv.baseUrl}/api/linux/openclaw/dispatch`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ command: 'تحقق من خدمة OpenClaw' }),
    });
    assert.equal(ocDispatch.status, 200);
    const ocJson = (await ocDispatch.json()) as { requiresAndroidApproval: boolean };
    assert.equal(ocJson.requiresAndroidApproval, true);
  } finally {
    await srv.cleanup();
  }
});

