import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GoogleGenAI } from '@google/genai';
import { createMadarServer } from '../server.ts';
import {
  MadarKeyVaultStore,
  redactSecrets,
} from '../serverKeyVaultStore.ts';
import {
  MadarProviderPoolManager,
  ProviderExecutionError,
  type ProviderPoolOptions,
} from '../serverProviderPool.ts';

function makeTmpDir(prefix = 'madar-keys-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startVaultServer(extra: {
  dataDir?: string;
  now?: () => number;
  masterKey?: string;
  adminPasscodeEnv?: string;
  providerPoolOptions?: ProviderPoolOptions;
} = {}) {
  const tmpDir = extra.dataDir ?? makeTmpDir();
  const ownDir = !extra.dataDir;
  const instance = await createMadarServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tmpDir,
    skipVite: true,
    now: extra.now,
    masterKey: extra.masterKey ?? 'madar-test-master-key-32-chars-minimum!!',
    adminPasscodeEnv: extra.adminPasscodeEnv ?? 'TestAdminPass#2026',
    providerPoolOptions: extra.providerPoolOptions,
  });
  const baseUrl = `http://127.0.0.1:${instance.port}`;
  return {
    ...instance,
    tmpDir,
    baseUrl,
    cleanup: async () => {
      await instance.close();
      if (ownDir) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  };
}

async function loginAdmin(baseUrl: string, passcode = 'TestAdminPass#2026'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { ok: boolean; token: string };
  assert.equal(data.ok, true);
  assert.ok(data.token.length > 20);
  return data.token;
}

async function addKeyViaApi(
  baseUrl: string,
  token: string,
  provider: 'gemini' | 'groq' | 'elevenlabs',
  apiKey: string,
  label = ''
) {
  const res = await fetch(`${baseUrl}/api/keys/${provider}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ apiKey, label }),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

test('1 & 2 & 4: Unlimited Gemini (14), ElevenLabs (14 - no 11 cap), and batch 25 keys + persistence across reopen', async () => {
  const tmpDir = makeTmpDir();
  const s1 = await startVaultServer({ dataDir: tmpDir });
  try {
    const token = await loginAdmin(s1.baseUrl);

    for (let i = 1; i <= 14; i += 1) {
      const r = await addKeyViaApi(
        s1.baseUrl,
        token,
        'gemini',
        `AIzaTestUnlimitedGemKey_${String(i).padStart(2, '0')}_SecretValue`,
        `Gemini #${i}`
      );
      assert.equal(r.status, 201);
    }

    for (let i = 1; i <= 14; i += 1) {
      const r = await addKeyViaApi(
        s1.baseUrl,
        token,
        'elevenlabs',
        `sk_test_unlimited_eleven_${String(i).padStart(2, '0')}_abcdef`,
        `Eleven #${i}`
      );
      assert.equal(r.status, 201);
    }

    for (let i = 1; i <= 25; i += 1) {
      const r = await addKeyViaApi(
        s1.baseUrl,
        token,
        'groq',
        `gsk_test_unlimited_groq_${String(i).padStart(2, '0')}_secret999`,
        `Groq #${i}`
      );
      assert.equal(r.status, 201);
    }

    const elevenRes = await fetch(`${s1.baseUrl}/api/elevenlabs/status`);
    assert.equal(elevenRes.status, 200);
    const elevenData = (await elevenRes.json()) as {
      ok: boolean;
      configuredCount: number;
      unlimitedPool: boolean;
      slots: Array<unknown>;
    };
    assert.equal(elevenData.configuredCount, 14);
    assert.equal(elevenData.unlimitedPool, true);
    assert.equal(elevenData.slots.length, 14);
  } finally {
    await s1.close();
  }

  // Reopen on same SQLite directory and confirm persistence
  const s2 = await startVaultServer({ dataDir: tmpDir });
  try {
    const token2 = await loginAdmin(s2.baseUrl);
    const gemList = (await (
      await fetch(`${s2.baseUrl}/api/keys/gemini`, {
        headers: { Authorization: `Bearer ${token2}` },
      })
    ).json()) as { keys: Array<{ label: string }> };
    const groqList = (await (
      await fetch(`${s2.baseUrl}/api/keys/groq`, {
        headers: { Authorization: `Bearer ${token2}` },
      })
    ).json()) as { keys: Array<{ label: string }> };
    const elevenList = (await (
      await fetch(`${s2.baseUrl}/api/keys/elevenlabs`, {
        headers: { Authorization: `Bearer ${token2}` },
      })
    ).json()) as { keys: Array<{ label: string }> };

    assert.equal(gemList.keys.length, 14);
    assert.equal(elevenList.keys.length, 14);
    assert.equal(groqList.keys.length, 25);
  } finally {
    await s2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3: Groq live chat endpoints (/api/groq/chat, /api/agent/chat provider=groq, /api/android/workspace/chat provider=groq)', async () => {
  const groqPrompts: string[] = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.groq.com/openai/v1/chat/completions')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        messages?: Array<{ role: string; content: string }>;
        response_format?: { type?: string };
      };
      groqPrompts.push(parsed.messages?.[parsed.messages.length - 1]?.content || '');
      const content = parsed.response_format?.type === 'json_object'
        ? JSON.stringify({
            actionType: 'chat_reply',
            replyText: 'أهلاً يا فندم، رديت عليك من محرك Groq السريع!',
            voiceSummary: 'تمام يا فندم.',
            requiresDecision: false,
            decisionQuestion: '',
            siteTarget: { url: '', query: '', wantsLogin: false },
            taskPlan: { title: '', agentSpecialty: '', steps: [] },
            generatedApp: { appTitle: '', summary: '', previewHtml: '', files: [] },
          })
        : 'أهلاً يا فندم! ده رد مباشر من Groq.';
      return new Response(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [{ message: { content } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  const s = await startVaultServer({
    providerPoolOptions: { fetchImpl: mockFetch },
  });
  try {
    const token = await loginAdmin(s.baseUrl);
    await addKeyViaApi(s.baseUrl, token, 'groq', 'gsk_live_test_key_0001_abcdefgh', 'Groq 1');
    await addKeyViaApi(s.baseUrl, token, 'groq', 'gsk_live_test_key_0002_abcdefgh', 'Groq 2');

    // Direct /api/groq/chat
    const r1 = await fetch(`${s.baseUrl}/api/groq/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'اختبر Groq المباشر' }),
    });
    assert.equal(r1.status, 200);
    const d1 = (await r1.json()) as { ok: boolean; text: string; maskedHint: string };
    assert.equal(d1.ok, true);
    assert.match(d1.text, /Groq/);
    assert.ok(!d1.maskedHint.includes('abcdefgh'));

    // /api/agent/chat with provider: 'groq'
    const r2 = await fetch(`${s.baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'ازيك يا مدار',
        mode: 'auto',
        provider: 'groq',
      }),
    });
    assert.equal(r2.status, 200);
    const d2 = (await r2.json()) as { ok: boolean; provider: string; replyText: string };
    assert.equal(d2.ok, true);
    assert.equal(d2.provider, 'groq');
    assert.match(d2.replyText, /Groq/);

    // /api/android/workspace/chat with paired session + provider: 'groq'
    const createPair = (await (
      await fetch(`${s.baseUrl}/api/auth/pairing/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountLabel: 'Test', expectedDeviceName: 'Pixel' }),
      })
    ).json()) as { pairingCode: string };

    const exchanged = (await (
      await fetch(`${s.baseUrl}/api/auth/pairing/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: createPair.pairingCode,
          deviceId: 'dev-groq-1',
          deviceName: 'Pixel',
        }),
      })
    ).json()) as { accessToken: string };

    const r3 = await fetch(`${s.baseUrl}/api/android/workspace/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${exchanged.accessToken}`,
      },
      body: JSON.stringify({
        message: 'رد عليا من الموبايل بـ Groq',
        provider: 'groq',
      }),
    });
    assert.equal(r3.status, 200);
    const d3 = (await r3.json()) as {
      ok: boolean;
      assistantMessage?: { provider: string; content: string; status: string };
    };
    assert.equal(d3.ok, true);
    assert.equal(d3.assistantMessage?.provider, 'groq');
    assert.equal(d3.assistantMessage?.status, 'completed');
    assert.equal(groqPrompts.length, 3);
  } finally {
    await s.cleanup();
  }
});

test('5, 6, 7: Input validation, deduplication, cross-provider prefix rejection, AES-256-GCM disk check & secret redaction', async () => {
  const s = await startVaultServer();
  try {
    const token = await loginAdmin(s.baseUrl);
    const rawGem = 'AIzaSyTestSecretKey9876543210XYZ';
    const rawGroq = 'gsk_TestSecretKey9876543210XYZABC';

    // Reject empty, spaces, short, placeholder
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'gemini', '')).status, 400);
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'gemini', 'AIza test space 123456')).status, 400);
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'gemini', 'AIza123')).status, 400);
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'gemini', 'MY_GEMINI_API_KEY')).status, 400);
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'groq', 'placeholder_value_1234')).status, 400);

    // Cross-provider prefix rejection
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'gemini', rawGroq)).status, 400);
    assert.equal((await addKeyViaApi(s.baseUrl, token, 'groq', rawGem)).status, 400);

    // Valid add + duplicate rejection (409)
    const addOk = await addKeyViaApi(s.baseUrl, token, 'gemini', rawGem, 'Primary');
    assert.equal(addOk.status, 201);
    const rec = addOk.body.record as { maskedHint: string };
    assert.ok(!JSON.stringify(addOk.body).includes(rawGem));
    assert.ok(rec.maskedHint.startsWith('AIza'));
    assert.ok(rec.maskedHint.endsWith('0XYZ'));

    const dup = await addKeyViaApi(s.baseUrl, token, 'gemini', rawGem, 'Duplicate');
    assert.equal(dup.status, 409);

    // Check raw SQLite file bytes contain NO plaintext key
    const sqliteRaw = fs.readFileSync(path.join(s.tmpDir, 'madar_keys_vault.sqlite'));
    assert.equal(sqliteRaw.includes(Buffer.from(rawGem)), false);

    // Log redaction check
    s.keyVault.logEvent({
      provider: 'gemini',
      keyId: null,
      maskedHint: rec.maskedHint,
      eventType: 'TEST_LEAK_GUARD',
      httpStatus: 401,
      message: `Upstream error with ${rawGem} and Bearer tok_super_secret_token12345 and xi-api-key=sk_1234567890abcdef`,
    });
    const summary = s.keyVault.getProviderSummary('gemini');
    const lastLog = summary.recentErrors[0]?.message || '';
    assert.ok(!lastLog.includes(rawGem));
    assert.ok(!lastLog.includes('tok_super_secret_token12345'));
    assert.ok(!lastLog.includes('sk_1234567890abcdef'));
    assert.equal(redactSecrets(`fail ${rawGroq}`).includes(rawGroq), false);
  } finally {
    await s.cleanup();
  }
});

test('8: Single & batch verification classifies active (200), invalid (401/403), rate_limited (429), quota_exceeded (402)', async () => {
  const groqStatuses = new Map<string, { status: number; body: string }>([
    ['gsk_key_ok_123456789012', { status: 200, body: JSON.stringify({ data: [] }) }],
    ['gsk_key_bad_123456789012', { status: 401, body: 'invalid_api_key' }],
    ['gsk_key_rate_12345678901', { status: 429, body: 'rate limit rpm exceeded' }],
    ['gsk_key_quota_1234567890', { status: 402, body: 'insufficient_quota' }],
  ]);

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const auth = headers?.Authorization || '';
    const token = auth.replace(/^Bearer\s+/i, '');
    if (url.includes('api.groq.com/openai/v1/models')) {
      const cfg = groqStatuses.get(token) ?? { status: 500, body: 'unknown' };
      return new Response(cfg.body, { status: cfg.status });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof fetch;

  const s = await startVaultServer({
    providerPoolOptions: { fetchImpl: mockFetch },
  });
  try {
    const adminToken = await loginAdmin(s.baseUrl);
    for (const k of groqStatuses.keys()) {
      await addKeyViaApi(s.baseUrl, adminToken, 'groq', k);
    }

    const testAllRes = await fetch(`${s.baseUrl}/api/keys/groq/test-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(testAllRes.status, 200);
    const data = (await testAllRes.json()) as {
      ok: boolean;
      totalTested: number;
      passedCount: number;
      failedCount: number;
      keys: Array<{ id: string; maskedHint: string; status: string }>;
    };

    assert.equal(data.totalTested, 4);
    assert.equal(data.passedCount, 1);
    assert.equal(data.failedCount, 3);

    const statuses = new Set(data.keys.map((k) => k.status));
    assert.ok(statuses.has('active'));
    assert.ok(statuses.has('invalid'));
    assert.ok(statuses.has('rate_limited'));
    assert.ok(statuses.has('quota_exceeded'));

    // Also test single key check
    const activeKey = data.keys.find((k) => k.status === 'active')!;
    const singleRes = await fetch(`${s.baseUrl}/api/keys/groq/${activeKey.id}/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(singleRes.status, 200);
    const singleData = (await singleRes.json()) as { ok: boolean; record: { status: string } };
    assert.equal(singleData.ok, true);
    assert.equal(singleData.record.status, 'active');
  } finally {
    await s.cleanup();
  }
});

test('9 & 10: Auto-failover on 401/429/5xx + timed cooldown automatic recovery', async () => {
  let fakeNow = 1_750_000_000_000;
  let k1FailMode: '429' | 'ok' = '429';
  const callsByKey: string[] = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const token = (headers?.Authorization || '').replace(/^Bearer\s+/i, '');
    if (url.includes('api.groq.com/openai/v1/chat/completions')) {
      callsByKey.push(token);
      if (token === 'gsk_fail_invalid_00000001') {
        return new Response('invalid_api_key', { status: 401 });
      }
      if (token === 'gsk_fail_rate_00000000002' && k1FailMode === '429') {
        return new Response('rate limit exceeded', {
          status: 429,
          headers: { 'retry-after': '15' },
        });
      }
      if (token === 'gsk_fail_server503_000003') {
        return new Response('upstream overload', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [{ message: { content: `OK from ${token.slice(-4)}` } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  const s = await startVaultServer({
    now: () => fakeNow,
    providerPoolOptions: { fetchImpl: mockFetch, now: () => fakeNow },
  });
  try {
    const adminToken = await loginAdmin(s.baseUrl);
    await addKeyViaApi(s.baseUrl, adminToken, 'groq', 'gsk_fail_invalid_00000001', 'Invalid');
    const rRate = await addKeyViaApi(s.baseUrl, adminToken, 'groq', 'gsk_fail_rate_00000000002', 'Rate');
    const rateKeyId = (rRate.body.record as { id: string }).id;
    await addKeyViaApi(s.baseUrl, adminToken, 'groq', 'gsk_fail_server503_000003', 'Err503');
    await addKeyViaApi(s.baseUrl, adminToken, 'groq', 'gsk_healthy_backup_000004', 'Healthy');

    // Request 1 fails over across 401 -> 429 -> 503 -> Healthy key #4
    const res1 = await fetch(`${s.baseUrl}/api/groq/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'تجربة التبديل' }),
    });
    assert.equal(res1.status, 200);
    const d1 = (await res1.json()) as { ok: boolean; text: string };
    assert.equal(d1.ok, true);
    assert.match(d1.text, /0004/);

    // Verify rate-limited key is skipped while still inside cooldown
    callsByKey.length = 0;
    const res2 = await fetch(`${s.baseUrl}/api/groq/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'الطلب التاني أثناء التبريد' }),
    });
    assert.equal(res2.status, 200);
    assert.ok(!callsByKey.includes('gsk_fail_rate_00000000002'));

    // Advance clock past retry-after (15s) and switch k1 back to 200 -> should recover automatically!
    k1FailMode = 'ok';
    fakeNow += 40_000;
    const recoveredList = (await (
      await fetch(`${s.baseUrl}/api/keys/groq`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { keys: Array<{ id: string; status: string }> };
    const rateKeyRec = recoveredList.keys.find((k) => k.id === rateKeyId)!;
    assert.equal(rateKeyRec.status, 'active');

    // Should now pick the recovered key on rotation
    const callsAfterRecovery = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${s.baseUrl}/api/groq/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `دورة ${i}` }),
      });
      assert.equal(r.status, 200);
      const body = (await r.json()) as { keyIdUsed: string };
      callsAfterRecovery.add(body.keyIdUsed);
    }
    assert.ok(callsAfterRecovery.has(rateKeyId));
  } finally {
    await s.cleanup();
  }
});

test('11: Concurrent burst distributes requests cleanly across active keys via mutex without race errors', async () => {
  const usedGemKeys = new Map<string, number>();
  const usedGroqKeys = new Map<string, number>();

  const mockGeminiFactory = (apiKey: string) =>
    ({
      models: {
        generateContent: async () => {
          usedGemKeys.set(apiKey, (usedGemKeys.get(apiKey) || 0) + 1);
          return { text: JSON.stringify({ ok: true, keySuffix: apiKey.slice(-4) }) };
        },
      },
    }) as unknown as GoogleGenAI;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const token = (headers?.Authorization || '').replace(/^Bearer\s+/i, '');
    if (url.includes('api.groq.com/openai/v1/chat/completions')) {
      usedGroqKeys.set(token, (usedGroqKeys.get(token) || 0) + 1);
      return new Response(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [{ message: { content: 'concurrent groq ok' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  const s = await startVaultServer({
    providerPoolOptions: {
      geminiClientFactory: mockGeminiFactory,
      fetchImpl: mockFetch,
    },
  });
  try {
    const token = await loginAdmin(s.baseUrl);
    for (let i = 1; i <= 4; i += 1) {
      await addKeyViaApi(s.baseUrl, token, 'gemini', `AIzaConcurrentGemKey_000${i}_12345`);
    }
    for (let i = 1; i <= 3; i += 1) {
      await addKeyViaApi(s.baseUrl, token, 'groq', `gsk_concurrent_groq_key_000${i}_12345`);
    }

    const gemPromises = Array.from({ length: 8 }, () =>
      s.providerPool.runWithGeminiClient(async (client) => client.models.generateContent({ model: 'x', contents: 'hi' }))
    );
    const groqPromises = Array.from({ length: 6 }, (_, i) =>
      fetch(`${s.baseUrl}/api/groq/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `msg ${i}` }),
      })
    );

    await Promise.all(gemPromises);
    const groqResponses = await Promise.all(groqPromises);
    for (const r of groqResponses) assert.equal(r.status, 200);

    assert.equal(usedGemKeys.size, 4);
    assert.equal(usedGroqKeys.size, 3);
  } finally {
    await s.cleanup();
  }
});

test('12: Enable, pause, rename, delete + deleted env_seed key stays suppressed across restart', async () => {
  const tmpDir = makeTmpDir();
  const prevEnvKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'gsk_env_seeded_persistent_suppression_99';

  try {
    const s1 = await startVaultServer({ dataDir: tmpDir });
    let seededId = '';
    try {
      const token = await loginAdmin(s1.baseUrl);
      const list1 = (await (
        await fetch(`${s1.baseUrl}/api/keys/groq`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json()) as { keys: Array<{ id: string; source: string; label: string; enabled: boolean }> };

      const seeded = list1.keys.find((k) => k.source === 'env_seed');
      assert.ok(seeded);
      seededId = seeded.id;

      // Rename + Pause + Resume
      const patch1 = await fetch(`${s1.baseUrl}/api/keys/groq/${seededId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ label: 'مفتاح البيئة الأساسي', enabled: false }),
      });
      assert.equal(patch1.status, 200);
      const d1 = (await patch1.json()) as { record: { label: string; enabled: boolean; status: string } };
      assert.equal(d1.record.label, 'مفتاح البيئة الأساسي');
      assert.equal(d1.record.enabled, false);
      assert.equal(d1.record.status, 'paused');

      // Delete env_seed key
      const del = await fetch(`${s1.baseUrl}/api/keys/groq/${seededId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(del.status, 200);
    } finally {
      await s1.close();
    }

    // Restart with env var STILL present — deleted env_seed key MUST stay suppressed!
    const s2 = await startVaultServer({ dataDir: tmpDir });
    try {
      const token2 = await loginAdmin(s2.baseUrl);
      const list2 = (await (
        await fetch(`${s2.baseUrl}/api/keys/groq`, {
          headers: { Authorization: `Bearer ${token2}` },
        })
      ).json()) as { keys: Array<{ id: string }> };
      assert.equal(list2.keys.length, 0);
    } finally {
      await s2.close();
    }
  } finally {
    if (prevEnvKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevEnvKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('13: CRITICAL ElevenLabs NEVER repeats/retries TTS on HTTP 200 stream abort OR post-send timeout', async () => {
  // Scenario A: HTTP 200 returned, stream arrayBuffer() fails -> MUST call TTS endpoint EXACTLY ONCE
  let ttsCallsA = 0;
  const mockFetchStreamAbort = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v1/voices')) {
      return new Response(JSON.stringify({ voices: [] }), { status: 200 });
    }
    if (url.includes('/v1/text-to-speech/')) {
      ttsCallsA += 1;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: async () => {
          throw new Error('stream_read_failed_connection_reset');
        },
      } as unknown as Response;
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  const sA = await startVaultServer({
    providerPoolOptions: { fetchImpl: mockFetchStreamAbort },
  });
  try {
    const token = await loginAdmin(sA.baseUrl);
    await addKeyViaApi(sA.baseUrl, token, 'elevenlabs', 'sk_eleven_no_double_bill_01_aaaaaa', 'E1');
    await addKeyViaApi(sA.baseUrl, token, 'elevenlabs', 'sk_eleven_no_double_bill_02_bbbbbb', 'E2');

    // Direct pool check must throw ambiguous non-retryable error after 1 call
    await assert.rejects(
      () => sA.providerPool.synthesizeElevenLabsAudio('اختبار عدم التكرار', 'egyptian_female'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderExecutionError);
        assert.equal(err.code, 'ELEVENLABS_AMBIGUOUS_NO_RETRY');
        assert.equal(err.ambiguousExecution, true);
        return true;
      }
    );
    assert.equal(ttsCallsA, 1);

    // /api/voice/speak degrades cleanly to browser_speech with ambiguousExecution=true and ONLY 1 TTS attempt
    ttsCallsA = 0;
    const speakRes = await fetch(`${sA.baseUrl}/api/voice/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'اختبار الصوت', persona: 'egyptian_female' }),
    });
    assert.equal(speakRes.status, 200);
    const speakData = (await speakRes.json()) as {
      ok: boolean;
      engine: string;
      ambiguousExecution: boolean;
      warningArabic?: string;
    };
    assert.equal(speakData.ok, true);
    assert.equal(speakData.engine, 'browser_speech');
    assert.equal(speakData.ambiguousExecution, true);
    assert.ok(speakData.warningArabic);
    assert.equal(ttsCallsA, 1);
  } finally {
    await sA.cleanup();
  }

  // Scenario B: Post-send AbortError / timeout -> MUST call TTS endpoint EXACTLY ONCE (never fail over to key #2)
  let ttsCallsB = 0;
  const mockFetchTimeout = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v1/voices')) {
      return new Response(JSON.stringify({ voices: [] }), { status: 200 });
    }
    if (url.includes('/v1/text-to-speech/')) {
      ttsCallsB += 1;
      const timeoutErr = new Error('The operation was aborted due to timeout (AbortError)');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  const sB = await startVaultServer({
    providerPoolOptions: { fetchImpl: mockFetchTimeout },
  });
  try {
    const token = await loginAdmin(sB.baseUrl);
    await addKeyViaApi(sB.baseUrl, token, 'elevenlabs', 'sk_eleven_timeout_01_aaaaaa', 'E1');
    await addKeyViaApi(sB.baseUrl, token, 'elevenlabs', 'sk_eleven_timeout_02_bbbbbb', 'E2');

    await assert.rejects(
      () => sB.providerPool.synthesizeElevenLabsAudio('اختبار مهلة الإرسال', 'egyptian_female'),
      (err: unknown) => {
        assert.ok(err instanceof ProviderExecutionError);
        assert.equal(err.ambiguousExecution, true);
        return true;
      }
    );
    assert.equal(ttsCallsB, 1);
  } finally {
    await sB.cleanup();
  }
});

test('14 & 15: Strict provider isolation + clear 503 exhaustion when all keys of one provider fail', async () => {
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('api.groq.com/openai/v1/chat/completions')) {
      return new Response(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [{ message: { content: 'Groq شغال رغم تعطل Gemini' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/v1/voices')) {
      return new Response(JSON.stringify({ voices: [] }), { status: 200 });
    }
    if (url.includes('/v1/text-to-speech/')) {
      return new Response(Uint8Array.from([1, 2, 3, 4]), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  const mockGeminiFactory = () =>
    ({
      models: {
        generateContent: async () => {
          const e = new Error('API_KEY_INVALID 401');
          throw e;
        },
      },
    }) as unknown as GoogleGenAI;

  const s = await startVaultServer({
    providerPoolOptions: {
      fetchImpl: mockFetch,
      geminiClientFactory: mockGeminiFactory,
    },
  });
  try {
    const token = await loginAdmin(s.baseUrl);
    await addKeyViaApi(s.baseUrl, token, 'gemini', 'AIzaDeadKey0000000000001');
    await addKeyViaApi(s.baseUrl, token, 'groq', 'gsk_isolated_working_key_123');
    await addKeyViaApi(s.baseUrl, token, 'elevenlabs', 'sk_isolated_working_key_123');

    // Trigger Gemini failure
    const gemFail = await fetch(`${s.baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'تجربة تعطل Gemini', provider: 'gemini' }),
    });
    assert.ok(gemFail.status === 401 || gemFail.status === 403 || gemFail.status === 503);

    // Exhausted second call returns 503 GEMINI_NOT_CONFIGURED (all keys invalid)
    const gemExhausted = await fetch(`${s.baseUrl}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'تجربة استنفاد Gemini', provider: 'gemini' }),
    });
    assert.equal(gemExhausted.status, 503);
    const exhaustedJson = (await gemExhausted.json()) as { ok: boolean; error: string };
    assert.equal(exhaustedJson.ok, false);
    assert.ok(exhaustedJson.error.length > 10);

    // Meanwhile Groq & ElevenLabs remain 100% operational!
    const groqOk = await fetch(`${s.baseUrl}/api/groq/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'اتأكد من استقلالية Groq' }),
    });
    assert.equal(groqOk.status, 200);

    const elevenOk = await s.providerPool.synthesizeElevenLabsAudio('اختبار استقلالية الصوت', 'egyptian_female');
    assert.ok(elevenOk && elevenOk.audioBase64.length > 0);
  } finally {
    await s.cleanup();
  }
});

test('16: SQLite schema migration applies v2, v3, and v4 cleanly on an existing v1 vault database', async () => {
  const tmpDir = makeTmpDir();
  const masterKey = 'migration-master-key-minimum-32-chars!!';
  const dbPath = path.join(tmpDir, 'madar_keys_vault.sqlite');

  // Manually create v1 database with one encrypted key row
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_ms INTEGER NOT NULL
    );
    CREATE TABLE provider_keys (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq', 'elevenlabs')),
      label TEXT NOT NULL,
      masked_hint TEXT NOT NULL,
      key_hmac TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      enabled INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'vault',
      usage_count INTEGER NOT NULL DEFAULT 0,
      rotation_cursor INTEGER NOT NULL DEFAULT 0,
      cooldown_until_ms INTEGER,
      last_verified_at_ms INTEGER,
      last_used_at_ms INTEGER,
      last_http_status INTEGER,
      last_error TEXT,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      UNIQUE(provider, key_hmac)
    );
    CREATE TABLE provider_key_events (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq', 'elevenlabs')),
      key_id TEXT,
      masked_hint TEXT NOT NULL,
      event_type TEXT NOT NULL,
      http_status INTEGER,
      message TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );
  `);

  const rawV1Key = 'gsk_v1_migrated_key_9988776655';
  const aesKey = crypto.createHmac('sha256', 'madar-key-vault-aes-v1').update(masterKey).digest();
  const hmacPepper = crypto.createHmac('sha256', 'madar-key-vault-hmac-v1').update(masterKey).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const ct = Buffer.concat([cipher.update(rawV1Key, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const encryptedPayload = JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  });
  const keyHmac = crypto.createHmac('sha256', hmacPepper).update(`groq:${rawV1Key}`).digest('hex');

  db.prepare(
    `INSERT INTO provider_keys (id, provider, label, masked_hint, key_hmac, encrypted_payload, status, enabled, source, usage_count, rotation_cursor, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 'vault', 0, 1, 1000, 1000)`
  ).run('key_v1_legacy', 'groq', 'Legacy V1', 'gsk_••••6655', keyHmac, encryptedPayload);
  db.prepare(`INSERT INTO schema_migrations (version, name, applied_at_ms) VALUES (1, 'create_provider_keys_and_events', 1000)`).run();
  db.close();

  const store = new MadarKeyVaultStore({ dataDir: tmpDir, masterKey });
  try {
    const migrations = store.getAppliedMigrations();
    assert.deepEqual(
      migrations.map((m) => m.version),
      [1, 2, 3, 4]
    );
    const decrypted = store.listInternalSelectableKeys('groq');
    assert.equal(decrypted.length, 1);
    assert.equal(decrypted[0].apiKey, rawV1Key);

    const addedCf = store.addKey({
      provider: 'cloudflare_ai',
      apiKey: 'cf_token_migrated_v4_1234567890abcdef1234',
      label: 'CF Token',
    });
    assert.equal(addedCf.ok, true);
    if (addedCf.ok) {
      assert.equal(addedCf.record.provider, 'cloudflare_ai');
    }
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('17: Admin auth lifecycle (412 unconfigured -> setup -> login -> logout revocation -> 401) & static zero-secret scan', async () => {
  const s = await startVaultServer({ adminPasscodeEnv: '' });
  try {
    // Overview is safe & unauthenticated
    const ov = await fetch(`${s.baseUrl}/api/keys/overview`);
    assert.equal(ov.status, 200);

    // Keys list without setup returns 412
    const preSetup = await fetch(`${s.baseUrl}/api/keys/gemini`);
    assert.equal(preSetup.status, 412);

    // Setup passcode
    const setupRes = await fetch(`${s.baseUrl}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'StrongMadarPass#99' }),
    });
    assert.equal(setupRes.status, 201);
    const setupData = (await setupRes.json()) as { token: string };
    assert.ok(setupData.token);

    // Duplicate setup blocked
    const dupSetup = await fetch(`${s.baseUrl}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'AnotherPass#88' }),
    });
    assert.equal(dupSetup.status, 409);

    // Valid token accesses protected endpoints
    const okRes = await fetch(`${s.baseUrl}/api/keys/gemini`, {
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    assert.equal(okRes.status, 200);

    // Logout revokes token -> subsequent request returns 401
    await fetch(`${s.baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    const afterLogout = await fetch(`${s.baseUrl}/api/keys/gemini`, {
      headers: { Authorization: `Bearer ${setupData.token}` },
    });
    assert.equal(afterLogout.status, 401);

    // Unauthenticated call returns 401
    const noToken = await fetch(`${s.baseUrl}/api/keys/groq`);
    assert.equal(noToken.status, 401);
  } finally {
    await s.cleanup();
  }

  // Static check: ensure zero hardcoded API keys exist in /src or /android
  const scanDirs = [path.resolve(process.cwd(), 'src'), path.resolve(process.cwd(), 'android')];
  const secretRegex = /AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z_-]{20,}|sk_[0-9A-Za-z_-]{20,}/;

  const walk = (dir: string): string[] => {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === '.gradle') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) results.push(...walk(full));
      else if (/\.(ts|tsx|js|jsx|kt|xml|gradle|properties)$/i.test(entry.name)) results.push(full);
    }
    return results;
  };

  for (const dir of scanDirs) {
    for (const file of walk(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(secretRegex.test(content), false, `Potential hardcoded API secret found in ${file}`);
    }
  }
});
