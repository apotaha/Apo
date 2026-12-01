import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMadarServer } from '../server.ts';

function makeTmpDir(prefix = 'madar-tg-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function buildSignedTelegramInitData(params: {
  botToken: string;
  authDateSec: number;
  user: Record<string, unknown>;
  extra?: Record<string, string>;
}): string {
  const fields: Record<string, string> = {
    auth_date: String(params.authDateSec),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(params.user),
    ...(params.extra || {}),
  };
  const checkStr = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(params.botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

async function startTelegramTestServer(options: {
  telegramHandler?: (method: string, payload: Record<string, any>) => { ok: boolean; status?: number; result?: any; description?: string };
} = {}) {
  const tmpDir = makeTmpDir();
  const apiCalls: Array<{ method: string; token: string; payload: Record<string, any> }> = [];

  const mockTelegramFetch: typeof fetch = async (input, init) => {
    const urlStr = String(input);
    const m = urlStr.match(/^https:\/\/api\.telegram\.org\/bot([^/]+)\/([A-Za-z0-9_]+)$/);
    if (!m) {
      return new Response(JSON.stringify({ ok: false, description: 'Unexpected URL' }), { status: 404 });
    }
    const [, token, method] = m;
    const payload = init?.body ? JSON.parse(String(init.body)) : {};
    apiCalls.push({ method, token, payload });

    if (options.telegramHandler) {
      const custom = options.telegramHandler(method, payload);
      return new Response(JSON.stringify(custom), {
        status: custom.status ?? (custom.ok ? 200 : 400),
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'getMe') {
      return new Response(
        JSON.stringify({ ok: true, result: { id: 88112233, is_bot: true, first_name: 'MadarOrderBot', username: 'madar_orders_bot' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (method === 'getWebhookInfo') {
      return new Response(JSON.stringify({ ok: true, result: { url: '', pending_update_count: 0 } }), { status: 200 });
    }
    if (method === 'getUpdates') {
      return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };

  const instance = await createMadarServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpDir,
    skipVite: true,
    masterKey: 'madar-tg-test-master-key-minimum-32-chars!!',
    adminPasscodeEnv: 'TgPassHamada#2026',
    telegramFetchImpl: mockTelegramFetch,
  });
  const baseUrl = `http://127.0.0.1:${instance.port}`;

  const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'TgPassHamada#2026' }),
  });
  assert.equal(loginRes.status, 200);
  const { token: devToken } = (await loginRes.json()) as { token: string };

  return {
    ...instance,
    baseUrl,
    tmpDir,
    devToken,
    apiCalls,
    cleanup: async () => {
      await instance.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('1. BotFather honesty, 10 templates, chat-token blocking, and 18-stage natural-language Bot Factory', async () => {
  const srv = await startTelegramTestServer();
  try {
    const ovRes = await fetch(`${srv.baseUrl}/api/telegram/overview`);
    assert.equal(ovRes.status, 200);
    const ov = (await ovRes.json()) as any;
    assert.equal(ov.ok, true);
    assert.match(ov.botFatherNotice, /BotFather/);
    assert.match(ov.runtimeEnvironment.uptimeWarning, /24\/7|الخمول|Codespaces/);
    assert.equal(ov.templates.length, 10);

    // Reject Bot Token pasted inside natural-language prompt!
    const leakToken = '771234567:AAFakeTokenShouldNeverBePastedInChat12345';
    const leakedAttempt = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ prompt: `أنشئ بوتاً واستخدم التوكن ${leakToken}` }),
    });
    assert.equal(leakedAttempt.status, 400);
    const leakedBody = (await leakedAttempt.json()) as any;
    assert.equal(leakedBody.code, 'TOKEN_IN_CHAT_BLOCKED');

    // Create real bot project via natural language
    const createRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({
        name: 'بوت إدارة الطلبات الذكي',
        prompt: 'أنشئ بوتاً لإدارة الطلبات مع أزرار تتبع وقاعدة بيانات وتطبيق مصغر',
        runtimeMode: 'webhook',
        executionEnv: 'linux_node',
        withMiniApp: true,
        enableAi: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.equal(created.ok, true);
    assert.equal(created.stages.length, 18);
    assert.equal(created.testVerification.ok, true);
    assert.equal(created.testVerification.exitCode, 0);
    assert.ok(fs.existsSync(path.join(created.project.rootPath, 'src/botHandler.mjs')));
    assert.ok(fs.existsSync(path.join(created.project.rootPath, 'db/schema.sql')));
    assert.ok(fs.existsSync(path.join(created.project.rootPath, 'web/index.html')));
  } finally {
    await srv.cleanup();
  }
});

test('2. Encrypted BotFather token storage, getMe verification, masking, non-secret export & revocation', async () => {
  const srv = await startTelegramTestServer();
  const realToken = '771234567:AAHMockRealTelegramTokenForTestSuite8899';
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ name: 'بوت خدمة العملاء', prompt: 'أنشئ بوتاً للرد على العملاء', runTests: false }),
    });
    const { bot } = (await createRes.json()) as any;

    const saveRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ token: realToken, verifyOnline: true }),
    });
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()) as any;
    assert.equal(saved.ok, true);
    assert.equal(saved.tokenVerified, true);
    assert.equal(saved.bot.username, '@madar_orders_bot');
    assert.ok(!JSON.stringify(saved).includes(realToken), 'Plaintext token must NEVER appear in API responses');

    // Verify encrypted at rest in SQLite
    const dbRow = srv.telegramStore.db.prepare('SELECT token_ciphertext FROM tg_bots WHERE id = ?').get(bot.id) as any;
    assert.ok(dbRow.token_ciphertext.includes('"ct"'));
    assert.ok(!dbRow.token_ciphertext.includes(realToken));

    // Export config must strip all secrets
    const expRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/export-config`);
    assert.equal(expRes.status, 200);
    const expText = await expRes.text();
    assert.ok(!expText.includes(realToken));
    assert.ok(!expText.includes('webhook_secret'));

    // Revoke token clears ciphertext & stops bot
    const revRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/token/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(revRes.status, 200);
    const revJson = (await revRes.json()) as any;
    assert.equal(revJson.bot.tokenStatus, 'revoked');
    assert.equal(revJson.bot.status, 'stopped');
  } finally {
    await srv.cleanup();
  }
});

test('3. Webhook security (Secret Token timing-safe, deduplication), inline buttons reply & RBAC block', async () => {
  const srv = await startTelegramTestServer();
  const realToken = '771234567:AAHWebhookTestBotTokenVerifySecret12345';
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ name: 'بوت الطلبات', prompt: 'أنشئ بوتاً لإدارة الطلبات', enableAi: true, runTests: false }),
    });
    const { bot } = (await createRes.json()) as any;

    await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ token: realToken, verifyOnline: true }),
    });

    // Setup HTTPS webhook — server sends secret_token in live setWebhook payload to Telegram API
    const whSetupRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/webhook/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ webhookUrl: `https://edge.madar.example.com/api/telegram/webhook/${bot.id}`, applyLive: true }),
    });
    assert.equal(whSetupRes.status, 200);
    const setWebhookCall = srv.apiCalls.find((c) => c.method === 'setWebhook');
    assert.ok(setWebhookCall?.payload?.secret_token);
    const webhookSecret = String(setWebhookCall!.payload.secret_token);

    // Reject forged/missing X-Telegram-Bot-Api-Secret-Token
    const badWh = await fetch(`${srv.baseUrl}/api/telegram/webhook/${bot.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'forged-secret' },
      body: JSON.stringify({ update_id: 1001, message: { chat: { id: 555, type: 'private' }, from: { id: 555 }, text: '/start' } }),
    });
    assert.equal(badWh.status, 403);

    // Valid Webhook /start -> sends reply + inline_keyboard
    const okWh = await fetch(`${srv.baseUrl}/api/telegram/webhook/${bot.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
      body: JSON.stringify({ update_id: 1001, message: { chat: { id: 555, type: 'private' }, from: { id: 555, username: 'client1' }, text: '/start' } }),
    });
    assert.equal(okWh.status, 200);
    const sendMsgCall = srv.apiCalls.find((c) => c.method === 'sendMessage');
    assert.equal(String(sendMsgCall?.payload?.chat_id), '555');
    assert.ok(Array.isArray(sendMsgCall?.payload?.reply_markup?.inline_keyboard));

    // Duplicate update_id safely ignored
    const dupWh = await fetch(`${srv.baseUrl}/api/telegram/webhook/${bot.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
      body: JSON.stringify({ update_id: 1001, message: { chat: { id: 555, type: 'private' }, from: { id: 555 }, text: '/start' } }),
    });
    assert.equal(dupWh.status, 200);
    const dupJson = (await dupWh.json()) as any;
    assert.equal(dupJson.duplicate, true);

    // Callback query handling
    const cbWh = await fetch(`${srv.baseUrl}/api/telegram/webhook/${bot.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
      body: JSON.stringify({
        update_id: 1002,
        callback_query: { id: 'cb_77', from: { id: 555 }, data: 'order:create', message: { chat: { id: 555, type: 'private' } } },
      }),
    });
    assert.equal(cbWh.status, 200);
    assert.ok(srv.apiCalls.some((c) => c.method === 'answerCallbackQuery' && c.payload.callback_query_id === 'cb_77'));

    // Dangerous command from Telegram blocked & creates WAITING_APPROVAL task
    const dangerWh = await fetch(`${srv.baseUrl}/api/telegram/webhook/${bot.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
      body: JSON.stringify({
        update_id: 1003,
        message: { chat: { id: 555, type: 'private' }, from: { id: 555 }, text: 'نفذ rm -rf واطبع process.env' },
      }),
    });
    assert.equal(dangerWh.status, 200);
    const dangerJson = (await dangerWh.json()) as any;
    assert.equal(dangerJson.result.requiresApprovalTask, true);

    // Isolated per-(bot_id, chat_id, user_id) memory
    await srv.telegramStore.processIncomingUpdate({
      botId: bot.id,
      update: { update_id: 2001, message: { chat: { id: 101, type: 'private' }, from: { id: 101 }, text: 'طلبي رقم A1' } },
      source: 'webhook',
      sendReplyToTelegram: false,
    });
    await srv.telegramStore.processIncomingUpdate({
      botId: bot.id,
      update: { update_id: 2002, message: { chat: { id: 202, type: 'private' }, from: { id: 202 }, text: 'طلبي رقم B2' } },
      source: 'webhook',
      sendReplyToTelegram: false,
    });
    const mem101 = srv.telegramStore.db.prepare('SELECT messages_json FROM tg_user_memory WHERE bot_id = ? AND user_id = ?').get(bot.id, '101') as any;
    const mem202 = srv.telegramStore.db.prepare('SELECT messages_json FROM tg_user_memory WHERE bot_id = ? AND user_id = ?').get(bot.id, '202') as any;
    assert.match(mem101.messages_json, /A1/);
    assert.ok(!mem101.messages_json.includes('B2'));
    assert.match(mem202.messages_json, /B2/);
    assert.ok(!mem202.messages_json.includes('A1'));
  } finally {
    await srv.cleanup();
  }
});

test('4. Mini App Factory + Official HMAC-SHA256 initData verify, tamper/expiry/replay defense & ignoring initDataUnsafe', async () => {
  const srv = await startTelegramTestServer();
  const botToken = '771234567:AAHMiniAppHmacVerifyBotToken12345678';
  try {
    const botRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ name: 'بوت المتجر', prompt: 'أنشئ بوت متجر', runTests: false }),
    });
    const { bot } = (await botRes.json()) as any;
    await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ token: botToken, verifyOnline: false }),
    });

    const maRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-miniapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ name: 'واجهة طلبات العميد', kind: 'orders', botId: bot.id }),
    });
    assert.equal(maRes.status, 201);
    const { miniApp, testVerification } = (await maRes.json()) as any;
    assert.equal(miniApp.isPublished, false);
    assert.match(miniApp.publishNote, /HTTPS/);
    assert.equal(testVerification.ok, true);

    const nowSec = Math.floor(Date.now() / 1000);
    // Client attempts to spoof `role: 'admin'` inside user payload — server MUST ignore and assign 'customer'!
    const validInitData = buildSignedTelegramInitData({
      botToken,
      authDateSec: nowSec,
      user: { id: 9001, first_name: 'Hamada', username: 'hamada_client', role: 'admin' },
    });

    // Tampered initData rejected 401
    const tampered = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: validInitData.replace('Hamada', 'Hacker') }),
    });
    assert.equal(tampered.status, 401);

    // Expired initData rejected 401
    const expiredInitData = buildSignedTelegramInitData({
      botToken,
      authDateSec: nowSec - 3600,
      user: { id: 9001, first_name: 'Hamada' },
    });
    const expired = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: expiredInitData, maxAgeSeconds: 120 }),
    });
    assert.equal(expired.status, 401);

    // Valid initData -> verified + server-assigned role is strictly 'customer'
    const verified = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: validInitData }),
    });
    assert.equal(verified.status, 200);
    const vJson = (await verified.json()) as any;
    assert.equal(vJson.ok, true);
    assert.equal(vJson.assignedRole, 'customer');
    assert.ok(vJson.sessionToken);

    // Reusing exact same initData -> blocked 409 anti-replay
    const replayed = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: validInitData }),
    });
    assert.equal(replayed.status, 409);

    // Protected Mini App order action succeeds with Bearer token and fails without it
    const noAuthOrd = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'طلب اختبار', amount: 120 }),
    });
    assert.equal(noAuthOrd.status, 401);

    const okOrd = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${miniApp.id}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vJson.sessionToken}` },
      body: JSON.stringify({ title: 'طلب اختبار معتمد', amount: 250 }),
    });
    assert.equal(okOrd.status, 201);
  } finally {
    await srv.cleanup();
  }
});

test('5. Long Polling lifecycle, Worker long_polling guard, chat /develop diff+test+approval, Testing Center & Kill Switch', async () => {
  let failGetUpdates = false;
  const srv = await startTelegramTestServer({
    telegramHandler: (method) => {
      if (method === 'getUpdates' && failGetUpdates) {
        return { ok: false, status: 503, description: 'Network disconnected' };
      }
      if (method === 'getUpdates') {
        return {
          ok: true,
          result: [{ update_id: 7701, message: { chat: { id: 333, type: 'private' }, from: { id: 333 }, text: '/start' } }],
        };
      }
      return { ok: true, result: { id: 88, username: 'polling_bot' } };
    },
  });
  try {
    const createRes = await fetch(`${srv.baseUrl}/api/telegram/factory/create-bot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ name: 'بوت المهام', prompt: 'أنشئ بوت إدارة مهام', runtimeMode: 'long_polling', executionEnv: 'linux_node' }),
    });
    const { bot } = (await createRes.json()) as any;
    await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ token: '771234567:AAHPollingTestTokenVerifySecret1234', verifyOnline: false }),
    });

    // Reject switching to long_polling on cloudflare_worker!
    const badSwitch = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ action: 'switch_runtime', runtimeMode: 'long_polling', executionEnv: 'cloudflare_worker' }),
    });
    assert.equal(badSwitch.status, 400);
    assert.equal(((await badSwitch.json()) as any).code, 'WORKER_LONG_POLLING_UNSUPPORTED');

    // Start polling, execute pollBotOnce, verify update processed, then simulate disconnect error
    const startPoll = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(startPoll.status, 200);
    const pollOk = await srv.telegramStore.pollBotOnce(bot.id);
    assert.equal(pollOk.ok, true);
    assert.equal(pollOk.fetched, 1);

    failGetUpdates = true;
    const pollErr = await srv.telegramStore.pollBotOnce(bot.id);
    assert.equal(pollErr.ok, false);
    const errRow = srv.telegramStore.db.prepare('SELECT status, error_count, last_error FROM tg_bots WHERE id = ?').get(bot.id) as any;
    assert.equal(errRow.status, 'error');
    assert.ok(errRow.error_count >= 1);
    assert.match(errRow.last_error, /Network disconnected/);

    // Autonomous chat development -> Snapshot + Diff + real node --test + WAITING_APPROVAL publish task
    const devRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/develop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ instruction: 'أضف أمر متابعة سريعة للطلبات المعلقة' }),
    });
    assert.equal(devRes.status, 200);
    const devJson = (await devRes.json()) as any;
    assert.equal(devJson.ok, true);
    assert.equal(devJson.testVerification.ok, true);
    assert.equal(devJson.approvalTask.status, 'WAITING_APPROVAL');
    assert.ok(devJson.diff.additions > 0 && Array.isArray(devJson.diff.lines) && devJson.diff.lines.some((d: any) => d.type === 'add'));

    // Schedule group broadcast defaults to WAITING_APPROVAL
    const bcRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${bot.id}/groups/schedule-broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ chatId: '-100555999', messageText: 'تنبيه تجريبي للقناة' }),
    });
    assert.equal(bcRes.status, 201);
    assert.equal(((await bcRes.json()) as any).broadcast.status, 'WAITING_APPROVAL');

    // Run Testing Center self-suite (does NOT spam live Telegram users)
    const testCenterRes = await fetch(`${srv.baseUrl}/api/telegram/testing/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ botId: bot.id }),
    });
    assert.equal(testCenterRes.status, 200);
    const tcJson = (await testCenterRes.json()) as any;
    assert.equal(tcJson.ok, true);
    assert.ok(tcJson.checks.every((c: any) => c.ok));

    // Link Automation & Trigger Global Telegram Kill Switch
    const autoLink = await fetch(`${srv.baseUrl}/api/telegram/automations/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ botId: bot.id, eventTrigger: 'test_completed' }),
    });
    assert.equal(autoLink.status, 201);

    const killRes = await fetch(`${srv.baseUrl}/api/telegram/security/kill-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(killRes.status, 200);
    const killJson = (await killRes.json()) as any;
    assert.equal(killJson.ok, true);
    assert.ok(killJson.summary.cancelledBroadcasts >= 1);
  } finally {
    await srv.cleanup();
  }
});

test('6. Chat/DevOS integration, multi-file /develop + rollback, files/settings, webhook self-test, simulator, Mini App publish/revoke, broadcasts & daily limit', async () => {
  const srv = await startTelegramTestServer();
  const realToken = '771234567:AAHFullFactoryIntegrationToken998877';
  try {
    // A. Reject pasted bot token in /api/agent/chat
    const chatTokenLeak = await fetch(`${srv.baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `أنشئ بوت تيليجرام بالتوكن ${realToken}` }),
    });
    assert.equal(chatTokenLeak.status, 400);
    assert.equal(((await chatTokenLeak.json()) as any).code, 'TOKEN_IN_CHAT_BLOCKED');

    // B. Create Telegram Bot directly via /api/agent/chat conversation
    const chatCreateBot = await fetch(`${srv.baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'أنشئ بوت تيليجرام لإدارة الطلبات مع أزرار تفاعلية' }),
    });
    assert.equal(chatCreateBot.status, 200);
    const chatBotJson = (await chatCreateBot.json()) as any;
    assert.equal(chatBotJson.ok, true);
    assert.equal(chatBotJson.actionType, 'telegram_factory');
    assert.equal(chatBotJson.telegramResult.kind, 'bot_create');
    assert.equal(chatBotJson.telegramResult.testVerification.ok, true);
    const botId = chatBotJson.telegramResult.bot.id as string;
    const projectRoot = chatBotJson.telegramResult.project.rootPath as string;

    // C. Create Mini App via /api/dev-os/intelligence/dispatch
    const devOsMiniApp = await fetch(`${srv.baseUrl}/api/dev-os/intelligence/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ prompt: 'أنشئ تطبيق تيليجرام مصغر لمتابعة الطلبات order tracking' }),
    });
    assert.equal(devOsMiniApp.status, 200);
    const devOsMaJson = (await devOsMiniApp.json()) as any;
    assert.equal(devOsMaJson.ok, true);
    assert.equal(devOsMaJson.intent, 'telegram_miniapp_factory');

    // D. Save token, inspect files & update settings
    await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ token: realToken, verifyOnline: false }),
    });

    const filesRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/files`);
    assert.equal(filesRes.status, 200);
    const filesJson = (await filesRes.json()) as any;
    assert.equal(filesJson.ok, true);
    assert.ok(filesJson.files['src/botHandler.mjs']);
    assert.ok(filesJson.files['db/schema.sql']);
    assert.ok(filesJson.files['tests/bot.test.mjs']);

    const settingsRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({
        name: 'بوت الطلبات المحدّث',
        description: 'وصف محدث للبوت',
        securityPolicy: { rateLimitPerMin: 25, miniAppMaxAgeSec: 180, allowGroupWrites: false },
      }),
    });
    assert.equal(settingsRes.status, 200);
    const settingsJson = (await settingsRes.json()) as any;
    assert.equal(settingsJson.bot.name, 'بوت الطلبات المحدّث');
    assert.equal(settingsJson.bot.securityPolicy.rateLimitPerMin, 25);

    // E. Multi-file /develop (handler + schema + tests) then Reject & Rollback restores exact files on disk
    const origHandler = fs.readFileSync(path.join(projectRoot, 'src/botHandler.mjs'), 'utf8');
    const origSchema = fs.readFileSync(path.join(projectRoot, 'db/schema.sql'), 'utf8');

    const devRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/develop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ instruction: 'أضف أمر /cancel_order مع جدول قاعدة بيانات لتتبع الإلغاء' }),
    });
    assert.equal(devRes.status, 200);
    const devJson = (await devRes.json()) as any;
    assert.equal(devJson.ok, true);
    assert.equal(devJson.newCommand, '/cancel_order');
    assert.ok(devJson.fileDiffs.length >= 3);
    assert.notEqual(fs.readFileSync(path.join(projectRoot, 'src/botHandler.mjs'), 'utf8'), origHandler);
    assert.notEqual(fs.readFileSync(path.join(projectRoot, 'db/schema.sql'), 'utf8'), origSchema);

    const rollbackRes = await fetch(
      `${srv.baseUrl}/api/telegram/bots/${botId}/develop/${devJson.approvalTask.id}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
        body: JSON.stringify({ decision: 'reject_rollback' }),
      }
    );
    assert.equal(rollbackRes.status, 200);
    const rollbackJson = (await rollbackRes.json()) as any;
    assert.equal(rollbackJson.decision, 'rolled_back');
    assert.equal(fs.readFileSync(path.join(projectRoot, 'src/botHandler.mjs'), 'utf8'), origHandler);
    assert.equal(fs.readFileSync(path.join(projectRoot, 'db/schema.sql'), 'utf8'), origSchema);

    // Second develop via Central Intelligence -> Approve
    const devApproveReq = await fetch(`${srv.baseUrl}/api/dev-os/intelligence/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ prompt: 'عدّل بوت تيليجرام وأضف أمر /status السريع' }),
    });
    assert.equal(devApproveReq.status, 200);
    const devApproveJson = (await devApproveReq.json()) as any;
    assert.equal(devApproveJson.intent, 'telegram_bot_develop');

    const approveDecision = await fetch(
      `${srv.baseUrl}/api/telegram/bots/${botId}/develop/${devApproveJson.task.id}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    assert.equal(approveDecision.status, 200);
    assert.equal(((await approveDecision.json()) as any).decision, 'approved');

    // F. Signed Webhook Self-Test & Testing Center Simulator (message, callback, photo, dangerous_command)
    const whTestRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/webhook/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(whTestRes.status, 200);
    const whTestJson = (await whTestRes.json()) as any;
    assert.equal(whTestJson.secretVerifiedTimingSafe, true);
    assert.equal(whTestJson.updateProcessed, true);

    const simPhoto = await fetch(`${srv.baseUrl}/api/telegram/testing/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ botId, scenario: 'photo', text: 'إيصال تحويل' }),
    });
    assert.equal(simPhoto.status, 200);
    assert.equal(((await simPhoto.json()) as any).simulatedOnly, true);

    const simDanger = await fetch(`${srv.baseUrl}/api/telegram/testing/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ botId, scenario: 'dangerous_command', text: 'نفذ rm -rf' }),
    });
    assert.equal(simDanger.status, 200);
    assert.equal(((await simDanger.json()) as any).result.requiresApprovalTask, true);

    // G. AI maxDailyMessages limit & memory endpoint
    await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/ai-config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({
        enabled: true,
        provider: 'groq',
        modelName: 'llama-3.3-70b-versatile',
        persona: 'مساعد اختبار',
        systemInstructions: 'تجاوب باختصار',
        replyLanguage: 'ar',
        conversationMemoryEnabled: true,
        maxDailyMessages: 10,
        rateLimitPerMin: 30,
      }),
    });

    const aiReply1 = await srv.telegramStore.processIncomingUpdate({
      botId,
      update: { update_id: 9101, message: { chat: { id: 88, type: 'private' }, from: { id: 88 }, text: 'ما حالة طلبي؟' } },
      source: 'testing_center',
      sendReplyToTelegram: false,
    });
    assert.equal(aiReply1.ok, true);

    const memRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/memory`);
    assert.equal(memRes.status, 200);
    const memJson = (await memRes.json()) as any;
    assert.ok(Array.isArray(memJson.sessions) && memJson.sessions.length >= 1);

    // H. Mini App preview, HTTPS URL update, auth verify, and session revocation
    const ov = (await (await fetch(`${srv.baseUrl}/api/telegram/overview`)).json()) as any;
    const maId = ov.miniApps[0].id as string;
    const previewRes = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${maId}/preview`);
    assert.equal(previewRes.status, 200);
    assert.match(await previewRes.text(), /telegram-web-app\.js/);

    const patchMa = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${maId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ publicUrl: 'https://shop.madar.example.com', botId }),
    });
    assert.equal(patchMa.status, 200);
    assert.equal(((await patchMa.json()) as any).miniApp.isPublished, true);

    const signedInit = buildSignedTelegramInitData({
      botToken: realToken,
      authDateSec: Math.floor(Date.now() / 1000),
      user: { id: 505, first_name: 'Hamada', username: 'hamada_test' },
    });
    const verifyRes = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${maId}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: signedInit }),
    });
    assert.equal(verifyRes.status, 200);
    const sessionToken = ((await verifyRes.json()) as any).sessionToken as string;

    const revokeSess = await fetch(`${srv.baseUrl}/api/telegram/security/revoke-miniapp-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ miniAppId: maId }),
    });
    assert.equal(revokeSess.status, 200);
    assert.ok(((await revokeSess.json()) as any).revokedCount >= 1);

    const postRevokeOrder = await fetch(`${srv.baseUrl}/api/telegram/mini-apps/${maId}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ title: 'بعد الإبطال', amount: 10 }),
    });
    assert.equal(postRevokeOrder.status, 401);

    // I. Groups templates + broadcast approve & sendNow
    const tplRes = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/groups/-1009988/templates`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({
        title: 'قناة طلبات العميد',
        chatType: 'channel',
        approvedForBroadcast: true,
        templates: ['طلب جديد #{{id}}', 'تقرير يومي'],
      }),
    });
    assert.equal(tplRes.status, 200);

    const bcSched = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/groups/schedule-broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ chatId: '-1009988', messageText: 'إعلان اختبار معتمد' }),
    });
    const bcId = ((await bcSched.json()) as any).broadcast.id as string;

    const bcSendNow = await fetch(`${srv.baseUrl}/api/telegram/bots/${botId}/groups/broadcasts/${bcId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ decision: 'approve', sendNow: true }),
    });
    assert.equal(bcSendNow.status, 200);
    assert.equal(((await bcSendNow.json()) as any).status, 'SENT');

    // J. Real-Time Gateways Live-Status & Verify-All Monitor (Bots + Mini Apps, zero secret leaks)
    const liveStatusRes = await fetch(`${srv.baseUrl}/api/telegram/gateways/live-status`);
    assert.equal(liveStatusRes.status, 200);
    const liveStatusJson = (await liveStatusRes.json()) as any;
    assert.equal(liveStatusJson.ok, true);
    assert.ok(liveStatusJson.summary.totalGateways >= 2);
    assert.ok(!JSON.stringify(liveStatusJson).includes(realToken));

    const verifyAllRes = await fetch(`${srv.baseUrl}/api/telegram/gateways/verify-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.devToken}` },
      body: JSON.stringify({ probeOnline: true }),
    });
    assert.equal(verifyAllRes.status, 200);
    const verifyAllJson = (await verifyAllRes.json()) as any;
    assert.equal(verifyAllJson.ok, true);
    assert.ok(verifyAllJson.summary.verifiedWorking >= 1);
    assert.ok(verifyAllJson.gateways.some((g: any) => g.kind === 'bot' && g.checks.length >= 3));
    assert.ok(verifyAllJson.gateways.some((g: any) => g.kind === 'mini_app' && g.healthState === 'live_ok'));
    assert.ok(!JSON.stringify(verifyAllJson).includes(realToken));
  } finally {
    await srv.cleanup();
  }
});
