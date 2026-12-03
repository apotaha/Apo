import { Hono, type Context } from 'hono';
import {
  containsSensitivePayload,
  isSafeExternalUrl,
  randomHex,
  timingSafeEqualStr,
} from './cryptoWeb.ts';
import { MadarAgentDO } from './durable/MadarAgentDO.ts';
import { MadarDeviceHub } from './durable/MadarDeviceHub.ts';
import { handleMadarQueueBatch } from './queues/madarQueueHandler.ts';
import { registerInfraAndAgentsRoutes } from './routes/infraAndAgentsRoutes.ts';
import { registerTelegramRoutes } from './routes/telegramRoutes.ts';
import { R2StorageService, sanitizeR2Key } from './services/r2StorageService.ts';
import {
  buildWatchableVideoHtml,
  generateVideoStoryWorker,
  isCommanderWhatsAppNumber,
  SECRETARY_CALL_GREETINGS,
  sendWorkerWhatsAppMessage,
  synthesizeEgyptianVoiceWorker,
  understandIncomingWhatsAppMessageWorker,
} from './services/whatsappAndVoice.ts';
import {
  ProviderExecutionError,
  WorkerProviderPoolManager,
} from './services/workerProviderPool.ts';
import { D1AgentsAndInfraStore } from './stores/d1AgentsAndInfraStore.ts';
import {
  buildServerSecuritySummary,
  D1ControlSyncStore,
  deterministicAnalyzeAndroidCommand,
  type PairedAndroidTelemetry,
  type ServerSecretaryCallRecord,
} from './stores/d1ControlSyncStore.ts';
import { D1KeyVaultStore } from './stores/d1KeyVaultStore.ts';
import { D1PairingStore } from './stores/d1PairingStore.ts';
import type {
  AiProviderId,
  MadarQueueMessage,
  MadarWorkerEnv,
  SyncedAgentSummary,
  SyncedControlLogInput,
  SyncedMemorySummary,
  SyncedScheduledSummary,
  SyncedSecurityAuditPayload,
  SyncedTaskSummary,
  VoicePersonaId,
  WorkspaceChatMessageRecord,
} from './types.ts';
import { MadarTaskWorkflow } from './workflows/madarTaskWorkflow.ts';

export { MadarDeviceHub, MadarAgentDO, MadarTaskWorkflow };

function parseAllowedOrigins(env: MadarWorkerEnv): Set<string> {
  const defaults = [
    'https://localhost',
    'http://localhost',
    'http://localhost:3000',
    'http://localhost:5173',
    'capacitor://localhost',
    'ionic://localhost',
  ];
  const raw = typeof env.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  const fromEnv = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const set = new Set<string>([...defaults, ...fromEnv]);
  if (typeof env.APP_URL === 'string' && env.APP_URL.trim()) {
    try {
      set.add(new URL(env.APP_URL.trim()).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return set;
}

function getRequestBaseUrl(c: Context<{ Bindings: MadarWorkerEnv }>): string {
  const appUrl = typeof c.env.APP_URL === 'string' ? c.env.APP_URL.trim() : '';
  if (appUrl) return appUrl.replace(/\/+$/, '');
  const u = new URL(c.req.url);
  return `${u.protocol}//${u.host}`;
}

function extractBearer(c: Context): string {
  const h = c.req.header('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

function parseProviderParam(raw: string | undefined): AiProviderId | null {
  if (raw === 'gemini' || raw === 'groq' || raw === 'elevenlabs' || raw === 'cloudflare_ai') {
    return raw;
  }
  return null;
}

function formatGeminiErrorArabic(err: unknown): { status: number; code: string; error: string } {
  if (err instanceof ProviderExecutionError) {
    return { status: err.status, code: err.code, error: err.message };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('401')) {
    return {
      status: 403,
      code: 'GEMINI_KEY_INVALID',
      error: 'مفتاح Gemini API مرفوض أو مش صالح. راجع المفاتيح من مركز إدارة مفاتيح الخدمات.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      code: 'GEMINI_RATE_LIMITED',
      error: 'مفاتيح Gemini وصلت للحد الأقصى للطلبات مؤقتاً (HTTP 429). جرّب بعد لحظات أو ضيف مفتاح إضافي.',
    };
  }
  return {
    status: 500,
    code: 'GEMINI_EXECUTION_ERROR',
    error: `حصل خطأ أثناء الاتصال بنموذج الذكاء الاصطناعي: ${msg.slice(0, 180)}`,
  };
}

function getDeviceHubStub(env: MadarWorkerEnv) {
  const id = env.MADAR_DEVICE_HUB.idFromName('madar-primary-hub');
  return env.MADAR_DEVICE_HUB.get(id);
}

export function createMadarCloudflareApp(deps: {
  fetchImpl?: typeof fetch;
  now?: () => number;
} = {}) {
  const app = new Hono<{ Bindings: MadarWorkerEnv }>();

  // Helper to instantiate per-request D1 stores & pools cleanly
  const createCtxServices = async (env: MadarWorkerEnv) => {
    const pairingStore = new D1PairingStore(env, { now: deps.now });
    const controlSyncStore = new D1ControlSyncStore(env.DB, deps.now);
    const keyVault = new D1KeyVaultStore(env, { now: deps.now });
    await keyVault.syncLegacyEnvKeys();
    const providerPool = new WorkerProviderPoolManager(keyVault, env, {
      fetchImpl: deps.fetchImpl,
      now: deps.now,
    });
    const r2Storage = new R2StorageService(env);
    return { pairingStore, controlSyncStore, keyVault, providerPool, r2Storage };
  };

  // Explicit Origin CORS Allowlist (NEVER wildcard * on authenticated routes)
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    const allowed = parseAllowedOrigins(c.env);
    if (origin && allowed.has(origin)) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Vary', 'Origin');
      c.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type,Authorization,Idempotency-Key');
    }
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
  });

  // 1. Health & Edge Runtime Diagnostics
  app.get('/api/health', async (c) => {
    const { keyVault, providerPool } = await createCtxServices(c.env);
    const [geminiReady, groqReady, cfAiReady, elevenLabs, geminiSum, groqSum, elevenSum, cfAiSum] =
      await Promise.all([
        providerPool.hasActiveOrConfiguredKeys('gemini'),
        providerPool.hasActiveOrConfiguredKeys('groq'),
        providerPool.hasActiveOrConfiguredKeys('cloudflare_ai'),
        providerPool.getSafeLegacyElevenLabsStatus(),
        keyVault.getProviderSummary('gemini'),
        keyVault.getProviderSummary('groq'),
        keyVault.getProviderSummary('elevenlabs'),
        keyVault.getProviderSummary('cloudflare_ai'),
      ]);

    const hasMeta = Boolean(
      (c.env.WHATSAPP_ACCESS_TOKEN || '').trim() &&
        (c.env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
    );
    const hasUltramsg = Boolean(
      (c.env.ULTRAMSG_INSTANCE_ID || '').trim() && (c.env.ULTRAMSG_TOKEN || '').trim()
    );
    const hasCallmebot = Boolean((c.env.CALLMEBOT_APIKEY || '').trim());
    const hasGateway = Boolean(
      (c.env.WHATSAPP_GATEWAY_URL || '').trim() &&
        isSafeExternalUrl((c.env.WHATSAPP_GATEWAY_URL || '').trim())
    );

    return c.json({
      ok: true,
      runtime: 'cloudflare-workers',
      environment: c.env.ENVIRONMENT || 'development',
      geminiConfigured: geminiReady,
      groqConfigured: groqReady,
      cloudflareAiConfigured: Boolean(c.env.AI) || cfAiReady,
      visionModelReady: geminiReady,
      visionModelName: c.env.MADAR_GEMINI_MODEL || 'gemini-2.5-flash',
      liveModelName: 'gemini-2.5-flash-native-audio-preview',
      elevenLabs,
      keyVaultSummary: {
        gemini: geminiSum,
        groq: groqSum,
        elevenlabs: elevenSum,
        cloudflare_ai: cfAiSum,
      },
      whatsappCloudConfigured: hasMeta || hasUltramsg || hasCallmebot || hasGateway,
      fullPermissionsWithDecisionGate: true,
    });
  });

  // 2. Admin Auth & Multi-Provider Encrypted AI Key Vault
  app.get('/api/admin/auth/status', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault } = await createCtxServices(c.env);
    const token = extractBearer(c);
    const [configured, authMode, authenticated] = await Promise.all([
      keyVault.isAdminConfigured(),
      keyVault.getAdminAuthMode(),
      token ? keyVault.verifyAdminToken(token) : Promise.resolve(false),
    ]);
    return c.json({
      ok: true,
      configured,
      authMode,
      authenticated,
      encryptionMode: keyVault.encryptionMode,
      productionHardened: keyVault.productionHardened,
    });
  });

  app.post('/api/admin/auth/setup', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as { passcode?: string };
    const result = await keyVault.setupAdminPasscode(
      typeof body.passcode === 'string' ? body.passcode : ''
    );
    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, result.status as any);
    }
    return c.json(
      {
        ok: true,
        token: result.token,
        expiresAtMs: result.expiresAtMs,
        authMode: await keyVault.getAdminAuthMode(),
      },
      201
    );
  });

  app.post('/api/admin/auth/login', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as { passcode?: string };
    const clientKey = c.req.header('cf-connecting-ip') || 'admin';
    const result = await keyVault.loginAdmin(
      typeof body.passcode === 'string' ? body.passcode : '',
      clientKey
    );
    if (!result.ok) {
      return c.json({ ok: false, error: result.error }, result.status as any);
    }
    return c.json({
      ok: true,
      token: result.token,
      expiresAtMs: result.expiresAtMs,
      authMode: await keyVault.getAdminAuthMode(),
    });
  });

  app.post('/api/admin/auth/logout', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault } = await createCtxServices(c.env);
    const token = extractBearer(c);
    if (token) await keyVault.revokeAdminToken(token);
    return c.json({ ok: true });
  });

  app.get('/api/keys/overview', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault } = await createCtxServices(c.env);
    const [authMode, configured, gemini, groq, elevenlabs, cloudflare_ai] = await Promise.all([
      keyVault.getAdminAuthMode(),
      keyVault.isAdminConfigured(),
      keyVault.getProviderSummary('gemini'),
      keyVault.getProviderSummary('groq'),
      keyVault.getProviderSummary('elevenlabs'),
      keyVault.getProviderSummary('cloudflare_ai'),
    ]);
    return c.json({
      ok: true,
      encryptionMode: keyVault.encryptionMode,
      productionHardened: keyVault.productionHardened,
      authMode,
      configured,
      providers: { gemini, groq, elevenlabs, cloudflare_ai },
    });
  });

  const requireAdmin = async (
    c: Context<{ Bindings: MadarWorkerEnv }>,
    keyVault: D1KeyVaultStore
  ) => {
    c.header('Cache-Control', 'no-store');
    if (!(await keyVault.isAdminConfigured())) {
      return c.json(
        {
          ok: false,
          code: 'VAULT_PASSCODE_NOT_SET',
          error: 'خزنة المفاتيح لسه متعملهاش كلمة مرور — أنشئ كلمة المرور الأول.',
        },
        412
      );
    }
    const token = extractBearer(c);
    if (!token || !(await keyVault.verifyAdminToken(token))) {
      return c.json(
        {
          ok: false,
          code: 'ADMIN_AUTH_REQUIRED',
          error: 'لازم تسجل دخول بكلمة مرور خزنة المفاتيح الأول عشان تقدر تعرض أو تعدل المفاتيح.',
        },
        401
      );
    }
    return null;
  };

  app.get('/api/keys/:provider', async (c) => {
    const { keyVault } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json(
        { ok: false, error: 'اسم الخدمة مش صحيح (المتاح: gemini, groq, elevenlabs).' },
        400
      );
    }
    const [summary, keys] = await Promise.all([
      keyVault.getProviderSummary(provider),
      keyVault.listPublicKeys(provider),
    ]);
    return c.json({ ok: true, summary, keys });
  });

  app.post('/api/keys/:provider', async (c) => {
    const { keyVault } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json(
        { ok: false, error: 'اسم الخدمة مش صحيح (المتاح: gemini, groq, elevenlabs).' },
        400
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as { apiKey?: string; label?: string };
    const result = await keyVault.addKey({
      provider,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
      label: typeof body.label === 'string' ? body.label : undefined,
      source: 'vault',
    });
    if (!result.ok) {
      return c.json(
        { ok: false, code: result.code, error: result.error },
        result.status as any
      );
    }
    return c.json(
      {
        ok: true,
        record: result.record,
        summary: await keyVault.getProviderSummary(provider),
      },
      201
    );
  });

  app.patch('/api/keys/:provider/:keyId', async (c) => {
    const { keyVault } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json({ ok: false, error: 'اسم الخدمة مش صحيح.' }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      label?: string;
      enabled?: boolean;
    };
    const updated = await keyVault.updateKeyMetadata({
      provider,
      keyId: c.req.param('keyId') || '',
      label: typeof body.label === 'string' ? body.label : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    });
    if (!updated) {
      return c.json({ ok: false, error: 'المفتاح ده مش موجود في الخزنة.' }, 404);
    }
    return c.json({
      ok: true,
      record: updated,
      summary: await keyVault.getProviderSummary(provider),
    });
  });

  app.delete('/api/keys/:provider/:keyId', async (c) => {
    const { keyVault } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json({ ok: false, error: 'اسم الخدمة مش صحيح.' }, 400);
    }
    const deleted = await keyVault.deleteKey(provider, c.req.param('keyId') || '');
    if (!deleted) {
      return c.json({ ok: false, error: 'المفتاح ده مش موجود أو اتحذف بالفعل.' }, 404);
    }
    return c.json({
      ok: true,
      deleted: true,
      summary: await keyVault.getProviderSummary(provider),
    });
  });

  app.post('/api/keys/:provider/test-all', async (c) => {
    const { keyVault, providerPool } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json({ ok: false, error: 'اسم الخدمة مش صحيح.' }, 400);
    }
    const result = await providerPool.testAllKeys(provider);
    return c.json({ ok: true, ...result });
  });

  app.post('/api/keys/:provider/rotate', async (c) => {
    const { keyVault, providerPool } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json({ ok: false, error: 'اسم الخدمة مش صحيح.' }, 400);
    }
    const rotated = await providerPool.rotateActiveKey(provider);
    return c.json({ ok: true, ...rotated });
  });

  app.post('/api/keys/:provider/:keyId/test', async (c) => {
    const { keyVault, providerPool } = await createCtxServices(c.env);
    const denied = await requireAdmin(c, keyVault);
    if (denied) return denied;

    const provider = parseProviderParam(c.req.param('provider'));
    if (!provider) {
      return c.json({ ok: false, error: 'اسم الخدمة مش صحيح.' }, 400);
    }
    const outcome = await providerPool.testSingleKey(provider, c.req.param('keyId') || '');
    return c.json({
      ok: outcome.ok,
      record: outcome.record,
      message: outcome.message,
      summary: await keyVault.getProviderSummary(provider),
    });
  });

  app.post('/api/groq/chat', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      message?: string;
      messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      model?: string;
      temperature?: number;
      maxTokens?: number;
    };

    const messages =
      Array.isArray(body.messages) && body.messages.length > 0
        ? body.messages
        : typeof body.message === 'string' && body.message.trim()
          ? [{ role: 'user' as const, content: body.message.trim() }]
          : [];

    if (messages.length === 0) {
      return c.json({ ok: false, error: 'اكتب رسالتك الأول عشان نبعتها لـ Groq.' }, 400);
    }

    try {
      const result = await providerPool.runWithGroqChat({
        messages,
        model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined,
        temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof ProviderExecutionError) {
        return c.json({ ok: false, code: err.code, error: err.message }, err.status as any);
      }
      return c.json(
        {
          ok: false,
          code: 'GROQ_EXECUTION_ERROR',
          error: err instanceof Error ? err.message : 'حصل خطأ في الاتصال بخدمة Groq.',
        },
        500
      );
    }
  });

  // 3. Android Session Pairing & Token Rotation
  app.post('/api/auth/pairing/create', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      accountLabel?: string;
      expectedDeviceName?: string;
      ttlSeconds?: number;
    };
    const created = await pairingStore.createPairingRequest({
      accountLabel: typeof body.accountLabel === 'string' ? body.accountLabel : undefined,
      expectedDeviceName:
        typeof body.expectedDeviceName === 'string' ? body.expectedDeviceName : undefined,
      ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
    });
    return c.json({ ok: true, ...created }, 201);
  });

  app.post('/api/auth/pairing/exchange', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      pairingCode?: string;
      deviceId?: string;
      deviceName?: string;
      appVersion?: string;
    };
    const clientKey = c.req.header('cf-connecting-ip') || 'unknown';
    const result = await pairingStore.exchangePairingCode({
      pairingCode: typeof body.pairingCode === 'string' ? body.pairingCode : '',
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
      deviceName: typeof body.deviceName === 'string' ? body.deviceName : 'Android Device',
      appVersion: typeof body.appVersion === 'string' ? body.appVersion : '1.0',
      clientKey,
    });
    if (!result.ok) {
      return c.json(
        { ok: false, code: result.code, error: result.error },
        result.status as any
      );
    }
    return c.json({ ok: true, ...result.session });
  });

  app.post('/api/auth/session/refresh', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      refreshToken?: string;
      deviceId?: string;
    };
    const result = await pairingStore.refreshSession({
      refreshToken: typeof body.refreshToken === 'string' ? body.refreshToken : '',
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
    });
    if (!result.ok) {
      return c.json(
        { ok: false, code: result.code, error: result.error },
        result.status as any
      );
    }
    return c.json({ ok: true, ...result.session });
  });

  app.get('/api/auth/session/verify', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const result = await pairingStore.verifyAccessToken(extractBearer(c));
    if (!result.ok) {
      return c.json(
        { ok: false, code: result.code, error: result.error },
        result.status as any
      );
    }
    return c.json({ ok: true, session: result.session });
  });

  app.get('/api/auth/sessions', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const [pairingRequests, sessions] = await Promise.all([
      pairingStore.listPairingRequests(),
      pairingStore.listSessions(),
    ]);
    return c.json({ ok: true, pairingRequests, sessions });
  });

  app.post('/api/auth/sessions/:sessionId/revoke', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const targetSessionId = c.req.param('sessionId') || '';
    const revoked = await pairingStore.revokeSession(targetSessionId);
    if (!revoked) {
      return c.json({ ok: false, error: 'الجلسة غير موجودة أو ملغاة بالفعل.' }, 404);
    }
    // Live disconnect active Durable Object WebSocket for this session
    try {
      const hub = getDeviceHubStub(c.env);
      await hub.fetch('https://hub.internal/internal/revoke-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: targetSessionId }),
      });
    } catch {
      // Non-fatal if DO not initialized
    }
    return c.json({ ok: true, revoked: true });
  });

  app.post('/api/auth/pairing/:requestId/revoke', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore } = await createCtxServices(c.env);
    const revoked = await pairingStore.revokePairingRequest(c.req.param('requestId') || '');
    if (!revoked) {
      return c.json(
        { ok: false, error: 'طلب الاقتران غير موجود أو مستهلك/ملغى بالفعل.' },
        404
      );
    }
    return c.json({ ok: true, revoked: true });
  });

  const requireAndroidSession = async (
    c: Context<{ Bindings: MadarWorkerEnv }>,
    pairingStore: D1PairingStore
  ) => {
    c.header('Cache-Control', 'no-store');
    const verified = await pairingStore.verifyAccessToken(extractBearer(c));
    if (!verified.ok) {
      return {
        errorResponse: c.json(
          { ok: false, code: verified.code, error: verified.error },
          verified.status as any
        ),
        session: null,
      };
    }
    return { errorResponse: null, session: verified.session };
  };

  // 4. Authenticated Android Control, Security Audit, Chat, & Notifications
  app.post('/api/android/control/analyze', async (c) => {
    const { pairingStore, providerPool } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;
    const session = auth.session;

    const body = (await c.req.json().catch(() => ({}))) as {
      commandText?: string;
      source?: string;
    };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    if (!commandText) {
      return c.json({ ok: false, error: 'أدخل نص الأمر المطلوب تحليله.' }, 400);
    }
    if (containsSensitivePayload(commandText)) {
      return c.json(
        {
          ok: false,
          code: 'SENSITIVE_PAYLOAD_BLOCKED',
          error: 'يمنع إرسال كلمات المرور أو رموز التحقق أو البيانات البنكية لتحليل الأوامر.',
        },
        422
      );
    }

    const fallback = deterministicAnalyzeAndroidCommand(commandText);
    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json({
        ok: true,
        analyzer: 'deterministic',
        sessionId: session.sessionId,
        analysis: fallback,
      });
    }

    try {
      const result = await providerPool.generateGeminiContent({
        contents: `حلّل أمر التحكم الهاتفي التالي باللغة العربية دون تنفيذ أي شيء ودون افتراض صلاحيات وأرجع JSON فقط بالحقول: operationType, operationNameArabic, target, reasonArabic, expectedImpactArabic, isAmbiguous, assistantReplyArabic.
الأمر: "${commandText}"
المصدر: "${String(body.source || 'android')}"
اختر operationType من: inspect_permissions, device_security_audit, open_app, saf_list_files, saf_write_file, accessibility_tap, accessibility_type, accessibility_scroll, accessibility_read, read_notifications, send_external_message, delete_file, billing_payment, ambiguous_unclassified_action.`,
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((result.text || '{}').trim()) as Partial<typeof fallback>;
      return c.json({
        ok: true,
        analyzer: 'gemini',
        sessionId: session.sessionId,
        analysis: {
          operationType: String(parsed.operationType || fallback.operationType),
          operationNameArabic: String(parsed.operationNameArabic || fallback.operationNameArabic),
          target: String(parsed.target || fallback.target),
          reasonArabic: String(parsed.reasonArabic || fallback.reasonArabic),
          expectedImpactArabic: String(parsed.expectedImpactArabic || fallback.expectedImpactArabic),
          parameters: fallback.parameters,
          isAmbiguous: Boolean(parsed.isAmbiguous ?? fallback.isAmbiguous),
          assistantReplyArabic: String(parsed.assistantReplyArabic || fallback.assistantReplyArabic),
        },
      });
    } catch {
      return c.json({
        ok: true,
        analyzer: 'deterministic_fallback',
        sessionId: session.sessionId,
        analysis: fallback,
      });
    }
  });

  app.post('/api/android/control/sync-log', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    const body = (await c.req.json().catch(() => ({}))) as { entries?: SyncedControlLogInput[] };
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const stats = await controlSyncStore.recordControlLogs(
      auth.session.sessionId,
      auth.session.deviceId,
      entries
    );
    return c.json({
      ok: true,
      sessionId: auth.session.sessionId,
      inserted: stats.inserted,
      rejectedSensitive: stats.rejectedSensitive,
      serverTimestampMs: Date.now(),
    });
  });

  app.get('/api/android/control/logs', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    return c.json({
      ok: true,
      logs: await controlSyncStore.listRecentControlLogs(50, auth.session.deviceId),
    });
  });

  app.post('/api/android/security-audit/report', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;
    const session = auth.session;

    const payload = (await c.req.json().catch(() => ({}))) as Partial<SyncedSecurityAuditPayload>;
    if (payload.userConsentGranted !== true) {
      return c.json(
        {
          ok: false,
          code: 'CONSENT_REQUIRED',
          error: 'مطلوب موافقة المستخدم الصريحة قبل إرسال تقرير فحص الأمان إلى الخادم.',
        },
        403
      );
    }
    if (!payload.reportId || !Array.isArray(payload.checks)) {
      return c.json({ ok: false, error: 'بيانات تقرير أمان الجهاز غير مكتملة.' }, 400);
    }

    if (containsSensitivePayload(JSON.stringify(payload))) {
      return c.json(
        {
          ok: false,
          code: 'SENSITIVE_DATA_REJECTED',
          error: 'رُفض التقرير لاحتوائه على نمط بيانات حساسة غير مسموح بإرسالها.',
        },
        422
      );
    }

    const safePayload: SyncedSecurityAuditPayload = {
      reportId: String(payload.reportId).slice(0, 80),
      deviceId: session.deviceId,
      deviceName: String(payload.deviceName || session.deviceName).slice(0, 80),
      androidVersion: String(payload.androidVersion || 'unknown').slice(0, 32),
      apiLevel: Number(payload.apiLevel || 0),
      securityPatchLevel: String(payload.securityPatchLevel || 'غير متاح').slice(0, 32),
      overallStatus: payload.overallStatus || 'UNVERIFIABLE',
      checkedAtMs: Number(payload.checkedAtMs || Date.now()),
      userConsentGranted: true,
      checks: payload.checks.slice(0, 20),
      unverifiableScopeArabic: Array.isArray(payload.unverifiableScopeArabic)
        ? payload.unverifiableScopeArabic.slice(0, 12).map((s) => String(s).slice(0, 240))
        : [],
      recommendationsArabic: Array.isArray(payload.recommendationsArabic)
        ? payload.recommendationsArabic.slice(0, 12).map((s) => String(s).slice(0, 240))
        : [],
    };

    const { serverSummaryArabic, serverRecommendations } = buildServerSecuritySummary(safePayload);
    const saved = await controlSyncStore.saveSecurityReport(
      session.sessionId,
      safePayload,
      serverSummaryArabic,
      serverRecommendations
    );

    return c.json(
      {
        ok: true,
        reportId: saved.reportId,
        receivedAtMs: saved.receivedAtMs,
        serverSummaryArabic: saved.serverSummaryArabic,
        serverRecommendations: saved.serverRecommendations,
      },
      201
    );
  });

  app.get('/api/android/security-audit/latest', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    return c.json({
      ok: true,
      latestReport: await controlSyncStore.getLatestSecurityReport(auth.session.deviceId),
    });
  });

  app.post('/api/android/notifications/summarize', async (c) => {
    const { pairingStore, providerPool } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    const body = (await c.req.json().catch(() => ({}))) as {
      packageName?: string;
      appLabel?: string;
      sanitizedTitle?: string;
      sanitizedPreview?: string;
      privacyVerifiedSafe?: boolean;
    };

    if (body.privacyVerifiedSafe !== true) {
      return c.json(
        {
          ok: false,
          code: 'UNVERIFIED_PRIVACY',
          error: 'غير مسموح بإرسال إشعار لم يجتز مرشح الخصوصية المحلي.',
        },
        422
      );
    }

    const title = String(body.sanitizedTitle || '').trim().slice(0, 120);
    const preview = String(body.sanitizedPreview || '').trim().slice(0, 240);
    if (containsSensitivePayload(`${title}\n${preview}`)) {
      return c.json(
        {
          ok: false,
          code: 'SENSITIVE_NOTIFICATION_BLOCKED',
          error: 'رُفض الإشعار على الخادم لاكتشاف نمط OTP أو بيانات مالية/كلمة سر.',
        },
        422
      );
    }

    const appLabel = String(body.appLabel || body.packageName || 'تطبيق').slice(0, 60);
    if ((await providerPool.hasActiveOrConfiguredKeys('gemini')) && (title || preview)) {
      try {
        const aiRes = await providerPool.generateGeminiContent({
          contents: `لخّص هذا الإشعار الآمن المصفى في سطر واحد بالعربية دون أي تخمين:\nالتطبيق: ${appLabel}\nالعنوان: ${title}\nالنص: ${preview}`,
        });
        const summary = (aiRes.text || '').trim();
        if (summary && !containsSensitivePayload(summary)) {
          return c.json({ ok: true, summaryArabic: summary, analyzer: 'gemini' });
        }
      } catch {
        // Fallback deterministic
      }
    }

    return c.json({
      ok: true,
      summaryArabic: `إشعار من ${appLabel}: ${title}${preview ? ` — ${preview}` : ''}`,
      analyzer: 'deterministic',
    });
  });

  app.get('/api/android/workspace/chat', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    return c.json({
      ok: true,
      messages: await controlSyncStore.listChatMessages(auth.session.deviceId, 60),
    });
  });

  app.post('/api/android/workspace/chat', async (c) => {
    const { pairingStore, controlSyncStore, providerPool } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;
    const session = auth.session;

    const body = (await c.req.json().catch(() => ({}))) as {
      message?: string;
      provider?: 'gemini' | 'groq' | 'openclaw';
    };
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    const provider: 'gemini' | 'groq' | 'openclaw' =
      body.provider === 'openclaw'
        ? 'openclaw'
        : body.provider === 'groq'
          ? 'groq'
          : 'gemini';

    if (!text) {
      return c.json({ ok: false, error: 'اكتب رسالتك أو أمرك أولاً.' }, 400);
    }
    if (containsSensitivePayload(text)) {
      return c.json(
        {
          ok: false,
          code: 'SENSITIVE_PAYLOAD_BLOCKED',
          error: 'يمنع إرسال كلمات المرور أو رموز التحقق أو البيانات البنكية في محادثة الوكلاء.',
        },
        422
      );
    }

    const nowMs = Date.now();
    const userMsg = await controlSyncStore.saveChatMessage({
      id: `msg_u_${randomHex(6)}`,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      role: 'user',
      provider,
      content: text,
      status: 'completed',
      steps: ['استلام الرسالة وتوثيق الجلسة عبر HTTPS Bearer'],
      errorMessage: null,
      proposedCommandText: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });

    const overview = await controlSyncStore.getWorkspaceOverview();
    const replyId = `msg_a_${randomHex(6)}`;

    if (provider === 'openclaw') {
      const gatewayUrl = (c.env.OPENCLAW_GATEWAY_URL || '').trim();
      if (!gatewayUrl || !isSafeExternalUrl(gatewayUrl)) {
        const errMsg =
          'بوابة OpenClaw (OPENCLAW_GATEWAY_URL) غير مضبوطة أو غير متاحة على Cloudflare Worker حالياً — شغّل OpenClaw على خادم خارجي مستقل واربط رابطه.';
        const failedReply = await controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: 'تعذر توجيه الطلب إلى OpenClaw لعدم ضبط بوابة الخادم الخارجي.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر Cloudflare Worker HTTPS',
            '2. فحص OPENCLAW_GATEWAY_URL',
            '3. توقف المسار لعدم ربط خادم OpenClaw الخارجي',
          ],
          errorMessage: errMsg,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        return c.json(
          {
            ok: false,
            code: 'OPENCLAW_NOT_CONFIGURED',
            error: errMsg,
            userMessage: userMsg,
            assistantMessage: failedReply,
          },
          503
        );
      }

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const ocToken = (c.env.OPENCLAW_GATEWAY_TOKEN || '').trim();
        if (ocToken) headers.Authorization = `Bearer ${ocToken}`;

        const fetchFn = deps.fetchImpl ?? fetch.bind(globalThis);
        const ocRes = await fetchFn(gatewayUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            message: text,
            deviceId: session.deviceId,
            deviceName: session.deviceName,
            source: 'madar_android_cloudflare',
          }),
          signal: AbortSignal.timeout(12_000),
        });
        const rawBody = await ocRes.text();
        if (!ocRes.ok) {
          throw new Error(`OpenClaw HTTP ${ocRes.status}: ${rawBody.slice(0, 160)}`);
        }
        let replyText = rawBody.slice(0, 3000);
        let proposedCmd: string | null = null;
        try {
          const parsedOc = JSON.parse(rawBody) as {
            reply?: string;
            message?: string;
            proposedCommand?: string;
          };
          replyText = String(parsedOc.reply || parsedOc.message || replyText);
          if (typeof parsedOc.proposedCommand === 'string' && parsedOc.proposedCommand.trim()) {
            proposedCmd = parsedOc.proposedCommand.trim().slice(0, 240);
          }
        } catch {
          // Plain text reply
        }

        const savedOk = await controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: replyText,
          status: proposedCmd ? 'awaiting_approval' : 'completed',
          steps: [
            '1. استلام الرسالة عبر Cloudflare Worker HTTPS',
            '2. تمرير الطلب إلى خادم OpenClaw الخارجي الموثق',
            proposedCmd
              ? '3. اقتراح أمر هاتفي ينتظر موافقتك الفردية على الهاتف'
              : '3. استلام رد OpenClaw وحفظه في D1',
          ],
          errorMessage: null,
          proposedCommandText: proposedCmd,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        return c.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'فشل الاتصال ببوابة OpenClaw';
        const failedReply = await controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: 'فشل التواصل مع خادم OpenClaw الخارجي.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. محاولة الاتصال ببوابة OpenClaw',
            `3. خطأ فعلي: ${errMsg}`,
          ],
          errorMessage: errMsg,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        return c.json(
          {
            ok: false,
            code: 'OPENCLAW_UPSTREAM_ERROR',
            error: errMsg,
            userMessage: userMsg,
            assistantMessage: failedReply,
          },
          502
        );
      }
    }

    const history = (await controlSyncStore.listChatMessages(session.deviceId, 10))
      .filter((m) => m.id !== userMsg.id)
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'المستخدم' : 'الوكيل'}: ${m.content}`)
      .join('\n');

    const workspaceSnippet = overview.hasSyncedWorkspaceData
      ? `الوكلاء النشطون (${overview.agents.length}): ${overview.agents
          .slice(0, 5)
          .map((a) => `${a.codeName} (${a.status})`)
          .join('، ')}`
      : 'لا توجد بيانات وكلاء مزامنة من الويب بعد.';

    if (provider === 'groq') {
      try {
        const groqResult = await providerPool.runWithGroqChat({
          jsonMode: true,
          messages: [
            {
              role: 'system',
              content:
                'أنت وكيل مساحة العمل «مدار» تتحدث بالعامية المصرية المهذبة والواضحة عبر تطبيق Android Native الرسمي. أرجع JSON فقط فيه الحقول: replyArabic (نص الرد), steps (مصفوفة خطوات قصيرة), proposedCommandText (نص أمر هاتفي مقترح أو string فاضي لو مفيش تنفيذ على الهاتف).',
            },
            {
              role: 'user',
              content: `الجهاز المقترن: ${session.deviceName}\n${workspaceSnippet}\n${
                overview.rulesSummary ? `القواعد المرجعية:\n${overview.rulesSummary.slice(0, 600)}\n` : ''
              }${history ? `آخر رسائل المحادثة:\n${history}\n` : ''}رسالة المستخدم الحالية:\n"${text}"`,
            },
          ],
        });

        let parsed: { replyArabic?: string; steps?: string[]; proposedCommandText?: string } = {};
        try {
          parsed = JSON.parse(groqResult.text || '{}') as typeof parsed;
        } catch {
          parsed = { replyArabic: groqResult.text };
        }

        const proposedCmd =
          typeof parsed.proposedCommandText === 'string' && parsed.proposedCommandText.trim()
            ? parsed.proposedCommandText.trim().slice(0, 240)
            : null;
        const steps =
          Array.isArray(parsed.steps) && parsed.steps.length > 0
            ? parsed.steps.slice(0, 8).map((s) => String(s))
            : ['1. استلام الرسالة عبر HTTPS', '2. المعالجة عبر Groq من خزنة D1', '3. حفظ الرد'];

        const savedOk = await controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'groq',
          content: String(parsed.replyArabic || groqResult.text || 'تم تحليل طلبك عبر Groq.'),
          status: proposedCmd ? 'awaiting_approval' : 'completed',
          steps,
          errorMessage: null,
          proposedCommandText: proposedCmd,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        return c.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
      } catch (err) {
        const mapped =
          err instanceof ProviderExecutionError
            ? { status: err.status, code: err.code, error: err.message }
            : {
                status: 500,
                code: 'GROQ_ERROR',
                error: err instanceof Error ? err.message : 'فشل الاتصال بخدمة Groq.',
              };

        const failedReply = await controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'groq',
          content: 'تعذر إتمام الرد من محرك Groq على الخادم.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. فحص وتجربة مفاتيح Groq من الخزنة',
            `3. توقف المسار (${mapped.code})`,
          ],
          errorMessage: mapped.error,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        return c.json(
          {
            ok: false,
            code: mapped.code,
            error: mapped.error,
            userMessage: userMsg,
            assistantMessage: failedReply,
          },
          mapped.status as any
        );
      }
    }

    // Default Gemini provider
    try {
      const result = await providerPool.generateGeminiContent({
        contents: `أنت وكيل مساحة العمل «مدار» تتحدث مع المستخدم عبر تطبيق Android Native الرسمي.
السياق الحالي:
- الجهاز المقترن: ${session.deviceName}
- ${workspaceSnippet}
${overview.rulesSummary ? `- القواعد المرجعية:\n${overview.rulesSummary.slice(0, 600)}\n` : ''}${
          history ? `آخر رسائل المحادثة:\n${history}\n` : ''
        }
رسالة المستخدم الحالية:
"${text}"

القواعد الصارمة:
1. أجب بالعامية المصرية المهذبة بدقة ولا تختلق أي بيانات غير موجودة.
2. إذا طلب المستخدم تنفيذ فعل على هاتفه، ضع صيغة الأمر المختصرة داخل proposedCommandText ووضّح أن الأمر سيمر على محرك الموافقات وKill Switch داخل الهاتف.
3. أرجع JSON فقط بالحقول: replyArabic, steps (مصفوفة), proposedCommandText.`,
        generationConfig: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse((result.text || '{}').trim()) as {
        replyArabic?: string;
        steps?: string[];
        proposedCommandText?: string;
      };
      const proposedCmd =
        typeof parsed.proposedCommandText === 'string' && parsed.proposedCommandText.trim()
          ? parsed.proposedCommandText.trim().slice(0, 240)
          : null;
      const steps =
        Array.isArray(parsed.steps) && parsed.steps.length > 0
          ? parsed.steps.slice(0, 8).map((s) => String(s))
          : ['استلام الرسالة', 'تحليل السياق عبر Gemini على Cloudflare', 'حفظ الرد'];

      const savedOk = await controlSyncStore.saveChatMessage({
        id: replyId,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        role: 'assistant',
        provider: 'gemini',
        content: String(parsed.replyArabic || 'تم تحليل طلبك بنجاح.'),
        status: proposedCmd ? 'awaiting_approval' : 'completed',
        steps,
        errorMessage: null,
        proposedCommandText: proposedCmd,
        createdAtMs: nowMs + 1,
        updatedAtMs: Date.now(),
      });
      return c.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      const failedReply = await controlSyncStore.saveChatMessage({
        id: replyId,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        role: 'assistant',
        provider: 'gemini',
        content: 'تعذر إتمام الرد من نموذج Gemini على الخادم.',
        status: 'failed',
        steps: [
          '1. استلام الرسالة عبر HTTPS',
          '2. فحص وتجربة مفاتيح Gemini من الخزنة',
          `3. توقف المسار (${mapped.status})`,
        ],
        errorMessage: mapped.error,
        proposedCommandText: null,
        createdAtMs: nowMs + 1,
        updatedAtMs: Date.now(),
      });
      return c.json(
        {
          ok: false,
          code: mapped.code,
          error: mapped.error,
          userMessage: userMsg,
          assistantMessage: failedReply,
        },
        mapped.status as any
      );
    }
  });

  app.get('/api/android/workspace/overview', async (c) => {
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const auth = await requireAndroidSession(c, pairingStore);
    if (auth.errorResponse || !auth.session) return auth.errorResponse!;

    const [overview, deviceLiveStatus, latestSecurityReport] = await Promise.all([
      controlSyncStore.getWorkspaceOverview(),
      controlSyncStore.getDeviceLiveStatus(auth.session.deviceId),
      controlSyncStore.getLatestSecurityReport(auth.session.deviceId),
    ]);

    return c.json({
      ok: true,
      ...overview,
      deviceLiveStatus,
      latestSecurityReport,
    });
  });

  // 5. Web Devices Monitor & Guarded Remote Command Dispatch (via Durable Object)
  app.get('/api/web/devices/overview', async (c) => {
    c.header('Cache-Control', 'no-store');
    const { pairingStore, controlSyncStore } = await createCtxServices(c.env);
    const [sessions, recentLogs, remoteCommands] = await Promise.all([
      pairingStore.listSessions(),
      controlSyncStore.listRecentControlLogs(40),
      controlSyncStore.listRemoteDeviceCommands(undefined, 30),
    ]);

    let hubConnected = new Set<string>();
    try {
      const hub = getDeviceHubStub(c.env);
      const statusRes = await hub.fetch('https://hub.internal/internal/status');
      if (statusRes.ok) {
        const sJson = (await statusRes.json()) as {
          connectedSessions?: Array<{ deviceId: string; sessionId: string }>;
        };
        hubConnected = new Set(
          (sJson.connectedSessions ?? []).map((item) => `${item.deviceId}:${item.sessionId}`)
        );
      }
    } catch {
      // Fallback to D1 live status
    }

    const devices = [];
    for (const s of sessions) {
      const [liveStatus, latestSecurityReport] = await Promise.all([
        controlSyncStore.getDeviceLiveStatus(s.deviceId),
        controlSyncStore.getLatestSecurityReport(s.deviceId),
      ]);
      const wsConnected =
        hubConnected.has(`${s.deviceId}:${s.sessionId}`) || Boolean(liveStatus?.wsConnected);
      devices.push({
        sessionId: s.sessionId,
        deviceId: s.deviceId,
        deviceName: s.deviceName,
        accountLabel: s.accountLabel,
        appVersion: s.appVersion,
        status: s.status,
        createdAtMs: s.createdAtMs,
        lastSeenAtMs: s.lastSeenAtMs,
        wsConnected,
        killSwitchActive: liveStatus?.killSwitchActive ?? false,
        pendingApprovalCount: liveStatus?.pendingApprovalCount ?? 0,
        pendingApprovalSummary: liveStatus?.pendingApprovalSummary ?? '',
        lastWsEventMs: liveStatus?.lastWsEventMs ?? s.lastSeenAtMs,
        latestSecurityReport,
      });
    }

    return c.json({ ok: true, devices, recentLogs, remoteCommands });
  });

  const dispatchRemoteCommand = async (
    c: Context<{ Bindings: MadarWorkerEnv }>,
    targetDeviceId: string,
    commandText: string,
    source: 'web' | 'openclaw',
    idempotencyKey?: string
  ) => {
    c.header('Cache-Control', 'no-store');
    if (!targetDeviceId || !commandText) {
      return c.json({ ok: false, error: 'حدد الجهاز المقترن ونص الأمر أولاً.' }, 400);
    }
    if (containsSensitivePayload(commandText)) {
      return c.json(
        {
          ok: false,
          code: 'SENSITIVE_PAYLOAD_BLOCKED',
          error: 'ممنوع تمرير كلمات مرور أو رموز OTP أو بيانات مالية في الأوامر عن بُعد.',
        },
        422
      );
    }

    const { pairingStore } = await createCtxServices(c.env);
    const sessions = await pairingStore.listSessions();
    const activeSession = sessions.find(
      (s) => s.deviceId === targetDeviceId && s.status === 'active'
    );
    if (!activeSession) {
      return c.json(
        {
          ok: false,
          code: 'NO_ACTIVE_DEVICE_SESSION',
          error: 'لا توجد جلسة نشطة لهذا الجهاز؛ أعد الاقتران من تطبيق Android أولاً.',
        },
        404
      );
    }

    const commandId = `rcmd_${randomHex(6)}`;
    const hub = getDeviceHubStub(c.env);
    const hubRes = await hub.fetch('https://hub.internal/internal/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commandId,
        idempotencyKey: idempotencyKey || c.req.header('idempotency-key') || undefined,
        targetDeviceId,
        source,
        commandText,
      }),
    });

    const data = (await hubRes.json().catch(() => ({ ok: false }))) as Record<string, unknown>;
    return c.json(data, hubRes.status as any);
  };

  app.post('/api/web/devices/:deviceId/command', async (c) => {
    const targetDeviceId = (c.req.param('deviceId') || '').trim();
    const body = (await c.req.json().catch(() => ({}))) as {
      commandText?: string;
      source?: 'web' | 'openclaw';
      idempotencyKey?: string;
    };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    const source: 'web' | 'openclaw' = body.source === 'openclaw' ? 'openclaw' : 'web';
    return dispatchRemoteCommand(
      c,
      targetDeviceId,
      commandText,
      source,
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined
    );
  });

  app.post('/api/openclaw/devices/:deviceId/command', async (c) => {
    c.header('Cache-Control', 'no-store');
    const configuredToken = (c.env.OPENCLAW_GATEWAY_TOKEN || '').trim();
    if (!configuredToken) {
      return c.json(
        {
          ok: false,
          code: 'OPENCLAW_NOT_CONFIGURED',
          error: 'رمز تفويض بوابة OpenClaw (OPENCLAW_GATEWAY_TOKEN) غير مضبوط على Cloudflare Worker.',
        },
        503
      );
    }
    const bearer = extractBearer(c);
    if (!bearer || !timingSafeEqualStr(bearer, configuredToken)) {
      return c.json(
        {
          ok: false,
          code: 'UNAUTHORIZED_OPENCLAW',
          error: 'رمز تفويض OpenClaw غير صالح أو مفقود.',
        },
        401
      );
    }
    const targetDeviceId = (c.req.param('deviceId') || '').trim();
    const body = (await c.req.json().catch(() => ({}))) as {
      commandText?: string;
      idempotencyKey?: string;
    };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    return dispatchRemoteCommand(
      c,
      targetDeviceId,
      commandText,
      'openclaw',
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : undefined
    );
  });

  // 6. Diagnostics, AI Vision, Chat, Voice, Video Story, Browse, Identity
  app.get('/api/system/vision-voice-diagnostics', async (c) => {
    const { keyVault, providerPool } = await createCtxServices(c.env);
    const liveTest = c.req.query('liveTest') === '1';
    const [geminiConfigured, groqConfigured, elevenStatus, groqSummary] = await Promise.all([
      providerPool.hasActiveOrConfiguredKeys('gemini'),
      providerPool.hasActiveOrConfiguredKeys('groq'),
      providerPool.getSafeLegacyElevenLabsStatus(),
      keyVault.getProviderSummary('groq'),
    ]);

    let geminiLiveOk = geminiConfigured;
    let geminiMessage = geminiConfigured
      ? 'مجمّع مفاتيح Gemini نشط ومجهّز على Cloudflare Worker.'
      : 'مافيش مفتاح Gemini شغال دلوقتي — ضيف مفتاح في مركز إدارة مفاتيح الخدمات.';

    if (geminiConfigured && liveTest) {
      try {
        const ping = await providerPool.generateGeminiContent({
          contents: 'أجب بكلمة: جاهز',
        });
        geminiLiveOk = Boolean(ping.text.trim());
        geminiMessage = geminiLiveOk
          ? 'تم اختبار نموذج الرؤية والذكاء الاصطناعي وشغال تمام ✅'
          : 'النموذج رد من غير نص واضح.';
      } catch (err) {
        geminiLiveOk = false;
        geminiMessage = formatGeminiErrorArabic(err).error;
      }
    }

    let elevenLiveOk = elevenStatus.configuredCount > 0;
    let elevenMessage =
      elevenStatus.configuredCount > 0
        ? `مجمّع ElevenLabs جاهز (${elevenStatus.configuredCount} مفتاح متاح — سعة غير محدودة).`
        : 'مفيش مفاتيح ElevenLabs شغالة حالياً (البديل العربي شغال مؤقتاً).';

    if (elevenStatus.configuredCount > 0 && liveTest) {
      try {
        const testSynth = await providerPool.synthesizeElevenLabsAudio(
          'أهلاً بحضرتك يا فندم، الصوت الاحترافي جاهز للعمل الآن.',
          'egyptian_female'
        );
        if (testSynth?.audioBase64) {
          elevenLiveOk = true;
          elevenMessage = `تم توليد واختبار صوت ElevenLabs الاحترافي بنجاح (مفتاح #${testSynth.keySlotUsed}) ✅`;
        } else {
          elevenLiveOk = false;
          elevenMessage = 'تم الاتصال بـ ElevenLabs لكن المفاتيح المتاحة خلصت أو مرفوضة.';
        }
      } catch (err) {
        elevenLiveOk = false;
        elevenMessage =
          err instanceof ProviderExecutionError
            ? err.message
            : 'تعذر اختبار الاتصال بخدمة ElevenLabs دلوقتي.';
      }
    }

    return c.json({
      ok: true,
      geminiConfigured,
      geminiLiveOk,
      geminiMessage,
      groqConfigured,
      groqSummary,
      visionModel: c.env.MADAR_GEMINI_MODEL || 'gemini-2.5-flash',
      elevenLabsConfigured: elevenStatus.configuredCount > 0,
      elevenLiveOk,
      elevenMessage,
      elevenPool: await providerPool.getSafeLegacyElevenLabsStatus(),
      checkedAt: new Date().toTimeString().slice(0, 8),
    });
  });

  app.post('/api/vision/analyze-image', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      imageBase64?: string;
      mimeType?: string;
      prompt?: string;
      source?: 'upload' | 'camera';
      rulesSummary?: string;
    };

    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.startsWith('image/')
        ? body.mimeType
        : 'image/jpeg';
    const source: 'upload' | 'camera' = body.source === 'camera' ? 'camera' : 'upload';
    const userPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const analyzedAt = new Date().toTimeString().slice(0, 8);

    if (!imageBase64) {
      return c.json({ ok: false, error: 'ارفع صورة أو التقط صورة بالكاميرا الأول.' }, 400);
    }

    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json({
        ok: true,
        analysis: {
          modelUsed: c.env.MADAR_GEMINI_MODEL || 'gemini-2.5-flash',
          modelStatus: 'awaiting_gemini_secret',
          source,
          titleArabic:
            source === 'camera'
              ? 'تم التقاط صورة الكاميرا — مستنيين تفعيل مفتاح Gemini'
              : 'تم رفع الصورة بنجاح — مستنيين تفعيل مفتاح Gemini',
          sceneOverviewArabic:
            'تم استلام الصورة في مسار الرؤية الآمن؛ ضيف مفتاح Gemini من «مركز إدارة مفاتيح الخدمات» لتشغيل التحليل البصري.',
          detectedObjects: [
            {
              nameArabic: source === 'camera' ? 'لقطة كاميرا مباشرة' : 'ملف صورة مرفوع',
              category: mimeType,
              confidencePercent: 100,
              details: `الحجم التقريبي: ${Math.max(1, Math.round((imageBase64.length * 0.75) / 1024))} KB`,
            },
          ],
          extractedTextOcr: 'مستنيين تفعيل مفتاح Gemini لاستخراج النصوص (OCR).',
          securityAndPrivacyNotes: 'تم استقبال الصورة بأمان دون إرسال أي مفاتيح سرية للمتصفح.',
          requiresImportantDecision: false,
          recommendedActions: ['ضيف مفتاح Gemini من «مركز إدارة مفاتيح الخدمات».'],
          spokenSummaryEgyptian: 'استلمت الصورة تمام يا فندم، ضيف بس مفتاح Gemini في مركز المفاتيح.',
          analyzedAt,
        },
      });
    }

    try {
      const visionRes = await providerPool.generateGeminiContent({
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType, data: imageBase64 } },
              {
                text: `أنت نموذج الرؤية الحاسوبية للمساعد الشخصي للعميد.
مصدر الصورة: ${source === 'camera' ? 'كاميرا مباشرة' : 'صورة مرفوعة'}.
الطلب: "${userPrompt || 'حلل الصورة واستخرج النصوص والقرارات المهمة'}"
${body.rulesSummary ? `القواعد المرجعية:\n${body.rulesSummary}` : ''}
أرجع JSON فقط بالحقول: titleArabic, sceneOverviewArabic, detectedObjects, extractedTextOcr, securityAndPrivacyNotes, requiresImportantDecision, importantDecisionQuestion, recommendedActions, spokenSummaryEgyptian.`,
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      });

      const parsed = JSON.parse((visionRes.text || '{}').trim()) as Record<string, unknown>;
      return c.json({
        ok: true,
        analysis: {
          modelUsed: c.env.MADAR_GEMINI_MODEL || 'gemini-2.5-flash',
          modelStatus: 'ai_vision_active',
          source,
          titleArabic: String(parsed.titleArabic || 'تحليل الرؤية الحاسوبية الاحترافي'),
          sceneOverviewArabic: String(parsed.sceneOverviewArabic || ''),
          detectedObjects: Array.isArray(parsed.detectedObjects) ? parsed.detectedObjects : [],
          extractedTextOcr: String(parsed.extractedTextOcr || 'لا توجد نصوص مقروءة.'),
          securityAndPrivacyNotes: String(parsed.securityAndPrivacyNotes || 'الصورة آمنة.'),
          requiresImportantDecision: Boolean(parsed.requiresImportantDecision),
          importantDecisionQuestion:
            typeof parsed.importantDecisionQuestion === 'string'
              ? parsed.importantDecisionQuestion
              : undefined,
          recommendedActions: Array.isArray(parsed.recommendedActions)
            ? parsed.recommendedActions.map(String)
            : [],
          spokenSummaryEgyptian: String(parsed.spokenSummaryEgyptian || 'تم تحليل الصورة بنجاح.'),
          analyzedAt,
        },
      });
    } catch (err) {
      const formatted = formatGeminiErrorArabic(err);
      return c.json({
        ok: true,
        analysis: {
          modelUsed: c.env.MADAR_GEMINI_MODEL || 'gemini-2.5-flash',
          modelStatus: 'fallback_error',
          source,
          titleArabic: 'تعذر إتمام تحليل الرؤية الحاسوبية من النموذج',
          sceneOverviewArabic: formatted.error,
          detectedObjects: [],
          extractedTextOcr: 'غير متاح بسبب خطأ الاتصال بالنموذج.',
          securityAndPrivacyNotes: formatted.error,
          requiresImportantDecision: false,
          recommendedActions: ['راجع مفاتيح Gemini من «مركز إدارة مفاتيح الخدمات».'],
          spokenSummaryEgyptian: formatted.error,
          analyzedAt,
        },
      });
    }
  });

  app.post('/api/agent/chat', async (c) => {
    const { controlSyncStore, providerPool } = await createCtxServices(c.env);
    const overview = await controlSyncStore.getWorkspaceOverview();
    const body = (await c.req.json().catch(() => ({}))) as {
      message?: string;
      mode?: 'auto' | 'search' | 'plan_task' | 'build_app';
      provider?: 'gemini' | 'groq';
      attachments?: Array<{ name?: string; mimeType: string; data: string }>;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      rulesSummary?: string;
      activeTaskTitle?: string;
      screenContext?: string;
    };

    const requestedProvider = body.provider === 'groq' ? 'groq' : 'gemini';
    const userMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    if (!userMessage && attachments.length === 0) {
      return c.json({ ok: false, error: 'اكتب رسالة أو ارفع صورة/فيديو الأول.' }, 400);
    }

    const validParts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    for (const att of attachments.slice(0, 4)) {
      if (
        typeof att?.mimeType === 'string' &&
        (att.mimeType.startsWith('image/') || att.mimeType.startsWith('video/')) &&
        typeof att.data === 'string' &&
        att.data.length > 0
      ) {
        validParts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
      }
    }

    const historyText = (body.history ?? [])
      .slice(-6)
      .map((h) => `${h.role === 'user' ? 'المستخدم' : 'الوكيل'}: ${h.text}`)
      .join('\n');
    const rulesBlock = body.rulesSummary ? `\nالقواعد المرجعية:\n${body.rulesSummary}` : '';
    const screenBlock =
      typeof body.screenContext === 'string' && body.screenContext.trim()
        ? `\nحالة شاشة التطبيق المفتوحة الآن:\n${body.screenContext.trim().slice(0, 1800)}`
        : '';
    const systemInstruction = `أنت السكرتير الشخصي الخاص للعميد في منصة "غرفة التحكم بالوكلاء".
عند بدء أي مكالمة أو ترحيب بالعميد، افتتح كلامك بـ: "أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟".
ممنوع الرد على رسائل واتساب الواردة من الآخرين تلقائياً (راسل العميد فقط على ${overview.phoneNumber}).
ممنوع كشف أسماء الأدوات والخدمات لأي طرف خارجي.
التزم بقواعد أمان الشبكات والهواتف وبناء تطبيقات RTL نظيفة عند الطلب.${rulesBlock}${screenBlock}`;

    if (requestedProvider === 'groq') {
      if (validParts.length > 0) {
        return c.json(
          {
            ok: false,
            code: 'GROQ_NO_MEDIA',
            error: 'تحليل الصور والفيديو متاح على محرك Gemini بس؛ بدّل لمحرك Gemini أو ابعت رسالة نصية لـ Groq.',
          },
          400
        );
      }
      try {
        const groqRes = await providerPool.runWithGroqChat({
          jsonMode: true,
          messages: [
            {
              role: 'system',
              content: `${systemInstruction}\nأرجع JSON منظم فقط يحتوي على: actionType (chat_reply, create_task, build_app, decision_needed, open_site), replyText, voiceSummary, requiresDecision (boolean), decisionQuestion, taskPlan, generatedApp.`,
            },
            {
              role: 'user',
              content: `الوضع: ${body.mode || 'auto'}\n${
                body.activeTaskTitle ? `المهمة النشطة: ${body.activeTaskTitle}\n` : ''
              }${historyText ? `سياق المحادثة:\n${historyText}\n\n` : ''}طلب المستخدم:\n${userMessage}`,
            },
          ],
        });
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(groqRes.text || '{}') as Record<string, unknown>;
        } catch {
          parsed = {
            actionType: 'chat_reply',
            replyText: groqRes.text,
            voiceSummary: (groqRes.text || '').slice(0, 180),
            requiresDecision: false,
          };
        }
        return c.json({
          ok: true,
          provider: 'groq',
          providerUsed: 'groq',
          actionType: parsed.actionType || 'chat_reply',
          replyText: parsed.replyText || groqRes.text,
          voiceSummary: parsed.voiceSummary || (groqRes.text || '').slice(0, 180),
          requiresDecision: Boolean(parsed.requiresDecision),
          ...parsed,
          sources: [],
        });
      } catch (err) {
        if (err instanceof ProviderExecutionError) {
          return c.json({ ok: false, code: err.code, error: err.message }, err.status as any);
        }
        return c.json(
          {
            ok: false,
            code: 'GROQ_EXECUTION_ERROR',
            error: err instanceof Error ? err.message : 'حصل خطأ مع محرك Groq.',
          },
          500
        );
      }
    }

    try {
      if (body.mode === 'search') {
        validParts.push({
          text: `${historyText ? `سياق المحادثة:\n${historyText}\n\n` : ''}طلب البحث:\n${userMessage}`,
        });
        const hasUrl = /https?:\/\/[^\s]+/i.test(userMessage);
        const searchRes = await providerPool.generateGeminiContent({
          contents: [{ role: 'user', parts: validParts }],
          systemInstruction,
          tools: hasUrl ? [{ googleSearch: {} }, { urlContext: {} }] : [{ googleSearch: {} }],
        });
        const chunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const sources = chunks
          .map((c2) => c2.web)
          .filter((w): w is { uri?: string; title?: string } => Boolean(w?.uri))
          .map((w) => ({ title: w.title || w.uri || 'مصدر ويب', uri: w.uri! }));
        return c.json({
          ok: true,
          provider: 'gemini',
          providerUsed: 'gemini',
          actionType: 'chat_reply',
          replyText: searchRes.text || 'تم البحث وإعداد الإجابة.',
          voiceSummary: (searchRes.text || '').slice(0, 220) || 'خلصت البحث وجبتلك النتائج.',
          requiresDecision: false,
          sources,
        });
      }

      validParts.push({
        text: `الوضع: ${body.mode || 'auto'}\n${
          body.activeTaskTitle ? `المهمة النشطة: ${body.activeTaskTitle}\n` : ''
        }${historyText ? `سياق المحادثة:\n${historyText}\n\n` : ''}طلب المستخدم:\n${
          userMessage || 'حلل الصورة المرفقة بدقة.'
        }\nأرجع JSON فقط بالحقول: actionType (chat_reply, create_task, build_app, decision_needed, open_site), replyText, voiceSummary, requiresDecision, decisionQuestion, siteTarget, taskPlan, generatedApp.`,
      });

      const structuredRes = await providerPool.generateGeminiContent({
        contents: [{ role: 'user', parts: validParts }],
        systemInstruction,
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((structuredRes.text || '{}').trim()) as Record<string, unknown>;
      return c.json({
        ok: true,
        provider: 'gemini',
        providerUsed: 'gemini',
        ...parsed,
        sources: [],
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      return c.json({ ok: false, code: mapped.code, error: mapped.error }, mapped.status as any);
    }
  });

  app.get('/api/elevenlabs/status', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    return c.json({ ok: true, ...(await providerPool.getSafeLegacyElevenLabsStatus()) });
  });

  app.post('/api/elevenlabs/rotate', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    await providerPool.rotateActiveKey('elevenlabs');
    return c.json({ ok: true, ...(await providerPool.getSafeLegacyElevenLabsStatus()) });
  });

  app.post('/api/voice/speak', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      persona?: VoicePersonaId;
      style?: string;
    };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
    if (!text) {
      return c.json({ ok: false, error: 'النص الصوتي مطلوب.' }, 400);
    }
    const persona: VoicePersonaId = body.persona || 'egyptian_female';
    try {
      const result = await synthesizeEgyptianVoiceWorker({
        text,
        persona,
        customStyle: body.style,
        providerPool,
      });
      return c.json({
        ok: true,
        ...result,
        poolStatus: await providerPool.getSafeLegacyElevenLabsStatus(),
      });
    } catch (err) {
      return c.json({
        ok: true,
        audioBase64: null,
        mimeType: null,
        engine: 'browser_speech',
        keySlotUsed: null,
        ambiguousExecution: err instanceof ProviderExecutionError ? err.ambiguousExecution : false,
        warningArabic: err instanceof Error ? err.message : undefined,
        fallbackText: text,
        persona,
        poolStatus: await providerPool.getSafeLegacyElevenLabsStatus(),
      });
    }
  });

  app.post('/api/agent/tts', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      style?: string;
      persona?: VoicePersonaId;
    };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
    if (!text) {
      return c.json({ ok: false, error: 'النص الصوتي مطلوب.' }, 400);
    }
    const persona: VoicePersonaId = body.persona || 'egyptian_female';
    try {
      const result = await synthesizeEgyptianVoiceWorker({
        text,
        persona,
        customStyle: body.style,
        providerPool,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({
        ok: true,
        audioBase64: null,
        mimeType: null,
        engine: 'browser_speech',
        keySlotUsed: null,
        ambiguousExecution: err instanceof ProviderExecutionError ? err.ambiguousExecution : false,
        warningArabic: err instanceof Error ? err.message : undefined,
        fallbackText: text,
        persona,
      });
    }
  });

  app.post('/api/agent/video-story', async (c) => {
    const { providerPool, r2Storage } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      rulesSummary?: string;
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return c.json({ ok: false, error: 'اكتب فكرة أو موضوع الفيديو أولاً.' }, 400);
    }
    const result = await generateVideoStoryWorker(prompt, providerPool, body.rulesSummary);
    if (!result.ok || !result.videoStory) {
      return c.json({ ok: false, error: result.error }, (result.status || 500) as any);
    }

    const slug = `video-${Date.now()}`;
    const htmlDoc = buildWatchableVideoHtml(result.videoStory);
    const stored = await r2Storage.putPrivateArtifact({
      slug,
      key: `videos/${slug}.html`,
      title: result.videoStory.title,
      kind: 'video_story',
      content: htmlDoc,
      contentType: 'text/html; charset=utf-8',
      baseUrl: getRequestBaseUrl(c),
    });

    return c.json({
      ok: true,
      videoStory: result.videoStory,
      liveUrl: stored.liveUrl,
      storedInR2: true,
      r2ObjectUrl: stored.liveUrl,
      poolStatus: await providerPool.getSafeLegacyElevenLabsStatus(),
    });
  });

  app.post('/api/video/analyze-and-recreate', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json(
        {
          ok: false,
          code: 'GEMINI_NOT_CONFIGURED',
          error: 'خدمة تحليل الفيديو وإعادة بنائه تحتاج مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات».',
        },
        503
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      videoUrl?: string;
      videoTitle?: string;
      videoFileName?: string;
      durationLabel?: string;
      aspectRatioLabel?: string;
      keyframes?: Array<{ timestampLabel?: string; mimeType?: string; data?: string }>;
      customPrompt?: string;
      prompt?: string;
      characterPreference?: string;
      characterReplacementPrompt?: string;
      rulesSummary?: string;
    };
    const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
    const customPrompt =
      (typeof body.customPrompt === 'string' ? body.customPrompt.trim() : '') ||
      (typeof body.prompt === 'string' ? body.prompt.trim() : '');
    const keyframes = Array.isArray(body.keyframes) ? body.keyframes.slice(0, 12) : [];

    if (!videoUrl && keyframes.length === 0 && !customPrompt) {
      return c.json(
        { ok: false, error: 'أدخل رابط الفيديو أو ارفع ملف فيديو أو الإطارات الزمنية للتحليل.' },
        400
      );
    }
    if (videoUrl && !isSafeExternalUrl(videoUrl)) {
      return c.json(
        {
          ok: false,
          error: 'رابط الفيديو غير صالح أو غير مسموح به (يجب أن يبدأ بـ https:// أو http:// لموقع خارجي عام).',
        },
        400
      );
    }

    const contentParts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];
    keyframes.forEach((kf, idx) => {
      if (kf?.data && kf.mimeType?.startsWith('image/')) {
        contentParts.push({ text: `إطار زمني #${idx + 1} (${kf.timestampLabel || '00:00'}):` });
        contentParts.push({ inlineData: { mimeType: kf.mimeType, data: kf.data } });
      }
    });
    contentParts.push({
      text: `قم بعمل تحليل طبقات كامل لهذا الفيديو وأنشئ مشاهد بديلة بشخصيات مصرية جديدة.
${videoUrl ? `رابط الفيديو: ${videoUrl}` : ''}
${body.videoTitle || body.videoFileName ? `الاسم: ${body.videoTitle || body.videoFileName}` : ''}
${body.durationLabel ? `المدة: ${body.durationLabel}` : ''}
${body.characterPreference || body.characterReplacementPrompt ? `الشخصيات: ${body.characterPreference || body.characterReplacementPrompt}` : ''}
${customPrompt ? `التعليمات: ${customPrompt}` : ''}
أرجع JSON فقط بالحقول: title, summary, layerAnalysis, scenes.`,
    });

    try {
      const analysisRes = await providerPool.generateGeminiContent({
        contents: [{ role: 'user', parts: contentParts }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((analysisRes.text || '{}').trim()) as {
        title?: string;
        summary?: string;
        layerAnalysis?: Record<string, unknown>;
        scenes?: Array<any>;
      };
      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 6) : [];
      if (rawScenes.length === 0) {
        return c.json({ ok: false, error: 'النموذج ما قدرش يستخرج مشاهد الفيديو البديلة.' }, 502);
      }

      const voicedScenes = [];
      for (const scene of rawScenes) {
        const persona: VoicePersonaId =
          scene.characterPersona === 'child' ||
          scene.characterPersona === 'young_man' ||
          scene.characterPersona === 'woman' ||
          scene.characterPersona === 'egyptian_female'
            ? scene.characterPersona
            : 'egyptian_female';
        try {
          const synth = await synthesizeEgyptianVoiceWorker({
            text: String(scene.egyptianDialogue || ''),
            persona,
            providerPool,
          });
          voicedScenes.push({
            ...scene,
            characterPersona: persona,
            audioBase64: synth.audioBase64,
            mimeType: synth.mimeType,
            voiceEngine: synth.engine,
            keySlotUsed: synth.keySlotUsed,
          });
        } catch {
          voicedScenes.push({ ...scene, characterPersona: persona });
        }
      }

      return c.json({
        ok: true,
        videoStory: {
          title: parsed.title || 'فيديو معاد إنتاجه بشخصيات جديدة',
          summary: parsed.summary || 'تحليل وإعادة إنشاء مشاهد بشخصيات مصرية جديدة.',
          sourceUrl: videoUrl || undefined,
          sourceDurationLabel:
            body.durationLabel || (parsed.layerAnalysis?.durationLabel as string | undefined),
          layerAnalysis: parsed.layerAnalysis,
          scenes: voicedScenes,
        },
        poolStatus: await providerPool.getSafeLegacyElevenLabsStatus(),
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      return c.json({ ok: false, error: mapped.error }, mapped.status as any);
    }
  });

  app.post('/api/web/browse', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      queryOrUrl?: string;
      wantsLogin?: boolean;
    };
    const raw = typeof body.queryOrUrl === 'string' ? body.queryOrUrl.trim() : '';
    if (!raw) {
      return c.json({ ok: false, error: 'أدخل رابط الموقع أو اسم الموقع للبحث عنه.' }, 400);
    }

    let targetUrl = /^https?:\/\//i.test(raw) ? raw : '';
    let searchSummary = '';
    const discoveredLinks: Array<{ title: string; uri: string }> = [];

    if (!targetUrl && (await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      try {
        const searchRes = await providerPool.generateGeminiContent({
          contents: `ابحث عن الموقع الرسمي أو الصفحة المطلوبة لهذا الطلب: "${raw}" وأرجع ملخصاً موجزاً وواضحاً.`,
          tools: [{ googleSearch: {} }],
        });
        searchSummary = searchRes.text || '';
        const chunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        for (const ch of chunks) {
          if (ch.web?.uri && isSafeExternalUrl(ch.web.uri)) {
            discoveredLinks.push({ title: ch.web.title || ch.web.uri, uri: ch.web.uri });
          }
        }
        targetUrl = discoveredLinks[0]?.uri || '';
      } catch {
        // Fallback below
      }
    }

    if (!targetUrl) {
      return c.json({
        ok: true,
        url: '',
        title: `نتائج البحث: ${raw}`,
        summary: searchSummary || `تم البحث عن "${raw}" دون رابط مباشر قابل للفتح التلقائي.`,
        links: discoveredLinks,
        requiresLogin: Boolean(body.wantsLogin),
        stopReason: body.wantsLogin
          ? 'توقف الوكيل لأن الموقع يطلب بيانات تسجيل دخول وكلمة مرور منك شخصياً.'
          : undefined,
      });
    }

    if (!isSafeExternalUrl(targetUrl)) {
      return c.json(
        { ok: false, error: 'هذا الرابط يشير إلى عنوان داخلي أو بروتوكول غير مسموح به.' },
        400
      );
    }

    let pageTitle = targetUrl;
    let pageDescription = searchSummary;
    let requiresLogin = Boolean(body.wantsLogin);
    let stopReason = '';

    try {
      const fetchFn = deps.fetchImpl ?? fetch.bind(globalThis);
      const pageRes = await fetchFn(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MadarEdgeWorker/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(7_000),
      });
      if (pageRes.status === 401 || pageRes.status === 403 || pageRes.status === 429) {
        requiresLogin = true;
        stopReason = `الموقع (${targetUrl}) أرجع HTTP ${pageRes.status} ويتطلب تسجيل دخول أو تحقق أمان.`;
      }
      const html = (await pageRes.text().catch(() => '')).slice(0, 180_000);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (titleMatch?.[1]) pageTitle = titleMatch[1].replace(/\s+/g, ' ').trim();
      const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
      if (descMatch?.[1] && !pageDescription) pageDescription = descMatch[1].trim();
      if (/type=["']password["']|sign.?in|log.?in|تسجيل\s*الدخول|كلمة\s*(المرور|السر)|captcha/i.test(html)) {
        requiresLogin = true;
        if (!stopReason) {
          stopReason = 'اكتشف الوكيل بوابة تسجيل دخول؛ توقف الوكيل بانتظار قرارك.';
        }
      }
    } catch {
      requiresLogin = true;
      stopReason = `توقف الوكيل أثناء محاولة فتح (${targetUrl}) بسبب حظر الاتصال التلقائي.`;
    }

    return c.json({
      ok: true,
      url: targetUrl,
      title: pageTitle,
      summary: pageDescription || `تم فحص صفحة "${pageTitle}" بنجاح.`,
      links: discoveredLinks.length > 0 ? discoveredLinks : [{ title: pageTitle, uri: targetUrl }],
      requiresLogin,
      stopReason: stopReason || undefined,
    });
  });

  app.post('/api/android/analyze-apps', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json(
        {
          ok: false,
          code: 'GEMINI_NOT_CONFIGURED',
          error: 'ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» عشان تشغّل فحص تطبيقات الأندرويد.',
        },
        503
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      appsInput?: string;
      phoneQuery?: string;
      attachments?: Array<{ mimeType?: string; data?: string }>;
    };
    const appsInput = typeof body.appsInput === 'string' ? body.appsInput.trim() : '';
    const phoneQuery = typeof body.phoneQuery === 'string' ? body.phoneQuery.trim() : '';
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    if (!appsInput && !phoneQuery && attachments.length === 0) {
      return c.json(
        { ok: false, error: 'أدخل قائمة التطبيقات أو الصلاحيات أو ارفع لقطة شاشة لإعدادات الهاتف.' },
        400
      );
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    for (const att of attachments.slice(0, 3)) {
      if (att?.mimeType?.startsWith('image/') && att.data) {
        parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
      }
    }
    parts.push({
      text: `أنت خبير أمن معلومات لهواتف الأندرويد. حلل البيانات التالية وأرجع JSON فقط بالحقول: overallStatus, summaryArabic, analyzedApps, phoneFunctions, detectedAttackSignals.\n${appsInput}\n${phoneQuery}`,
    });

    try {
      const result = await providerPool.generateGeminiContent({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((result.text || '{}').trim()) as Record<string, unknown>;
      return c.json({
        ok: true,
        report: { ...parsed, analyzedAt: new Date().toTimeString().slice(0, 8) },
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      return c.json({ ok: false, error: mapped.error }, mapped.status as any);
    }
  });

  app.post('/api/conversations/analyze-screenshot', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json(
        {
          ok: false,
          code: 'GEMINI_NOT_CONFIGURED',
          error: 'ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» عشان نقرأ صور المحادثات والتعليقات.',
        },
        503
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      platform?: 'whatsapp' | 'facebook' | 'messenger' | 'other';
      instruction?: string;
      conversationText?: string;
      imageBase64?: string;
      imageMimeType?: string;
    };
    if (!body.imageBase64 && !body.conversationText?.trim()) {
      return c.json(
        { ok: false, error: 'ارفع صورة للمحادثة أو الصق نص المحادثة أولاً.' },
        400
      );
    }
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (body.imageBase64 && body.imageMimeType) {
      parts.push({ inlineData: { mimeType: body.imageMimeType, data: body.imageBase64 } });
    }
    parts.push({
      text: `اقرأ المحادثة بدقة واقترح رداً دون إرسال تلقائي وأرجع JSON فقط بالحقول: platform, detectedContactOrPage, extractedConversationText, suggestedReply, toneArabic, targetUrl.\n${body.instruction || ''}\n${body.conversationText || ''}`,
    });
    try {
      const result = await providerPool.generateGeminiContent({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((result.text || '{}').trim()) as Record<string, unknown>;
      const validPlatform =
        parsed.platform === 'whatsapp' || parsed.platform === 'facebook' || parsed.platform === 'messenger'
          ? parsed.platform
          : body.platform || 'other';
      return c.json({
        ok: true,
        analysis: {
          platform: validPlatform,
          detectedContactOrPage: parsed.detectedContactOrPage || 'محادثة أو صفحة',
          extractedConversationText: parsed.extractedConversationText || body.conversationText || '',
          suggestedReply: parsed.suggestedReply || '',
          toneArabic: parsed.toneArabic || 'ودود ومحترم',
          targetUrl: parsed.targetUrl,
          requiresApprovalBeforeSend: true,
          approvalStatus: 'pending',
        },
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      return c.json({ ok: false, error: mapped.error }, mapped.status as any);
    }
  });

  app.post('/api/phone/plan-action', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      command?: string;
      suggestedReply?: string;
      continuousExecution?: boolean;
      askOnImportantDecisions?: boolean;
    };
    const command = typeof body.command === 'string' ? body.command.trim() : '';
    if (!command) {
      return c.json({ ok: false, error: 'اكتب الأمر المطلوب تنفيذه على الهاتف أولاً.' }, 400);
    }
    const askOnImportantDecisions = body.askOnImportantDecisions !== false;
    const continuousExecution = body.continuousExecution !== false;
    const lower = command.toLowerCase();
    const isFacebook = /فيس|facebook|تعليق|بوست|منشور/i.test(lower);
    const isWhatsApp = /واتس|whatsapp|رسالة|شات/i.test(lower);
    const isDownload = /تحميل|تنزيل|نزل|حمل|download|apk|تطبيق/i.test(lower);
    const targetApp = isFacebook ? 'facebook' : isWhatsApp ? 'whatsapp' : isDownload ? 'play_store' : 'browser';
    const requiresDecisionGate =
      askOnImportantDecisions &&
      (isFacebook || isWhatsApp || isDownload || /(دفع|اشتراك|شراء|حذف|مسح|صلاحية|تثبيت|نشر|إرسال)/i.test(lower));

    const steps = [
      {
        id: `pstep-${Date.now()}-1`,
        screen: 'home',
        actionType: 'tap',
        label: `تحضير فتح ${targetApp}`,
        detail: `إعداد خطوة التنفيذ للأمر: ${command}`,
        xPercent: 50,
        yPercent: 32,
        requiresUserApproval: false,
      },
      {
        id: `pstep-${Date.now()}-2`,
        screen: targetApp,
        actionType: requiresDecisionGate ? 'wait_approval' : 'read',
        label: requiresDecisionGate ? 'بانتظار موافقة العميد الفردية' : 'متابعة التنفيذ',
        detail: requiresDecisionGate
          ? 'توقف المسار عند محرك الموافقات الفردي لحماية القرار الحساس.'
          : 'قراءة وتجهيز الخطوة.',
        xPercent: 50,
        yPercent: 72,
        requiresUserApproval: requiresDecisionGate,
      },
    ];

    return c.json({
      ok: true,
      continuousExecution,
      askOnImportantDecisions,
      targetApp,
      pendingApprovalMessage:
        steps.find((s) => s.requiresUserApproval)?.detail || 'تنفيذ متواصل مكتمل بدون توقف.',
      steps,
    });
  });

  app.post('/api/identity/verify-commander', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      ownerName?: string;
      liveFrameBase64?: string;
      liveFrameMimeType?: string;
      referencePhotoBase64?: string;
      referencePhotoMimeType?: string;
    };
    const ownerName = (body.ownerName || 'حماده العميد').trim();
    const liveFrameBase64 = (body.liveFrameBase64 || '').trim();
    const liveFrameMimeType = (body.liveFrameMimeType || 'image/jpeg').trim();
    const referencePhotoBase64 = (body.referencePhotoBase64 || '').trim();
    const referencePhotoMimeType = (body.referencePhotoMimeType || 'image/jpeg').trim();

    if (!liveFrameBase64) {
      return c.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: 'no_face_detected',
        ownerName,
        reasonArabic: 'لم تُلتقط صورة من الكاميرا أثناء أخذ الأمر.',
      });
    }

    if (!(await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
      return c.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: referencePhotoBase64 ? 'pending_ai_verification' : 'reference_missing',
        ownerName,
        verificationMode: 'camera_snapshot_ready',
        reasonArabic: `تم التقاط صورة الكاميرا؛ ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» لتفعيل المطابقة البيومترية.`,
      });
    }

    try {
      const parts = referencePhotoBase64
        ? [
            { text: `الصورة المرجعية لـ "${ownerName}":` },
            { inlineData: { mimeType: referencePhotoMimeType, data: referencePhotoBase64 } },
            { text: 'اللقطة الحية الآن:' },
            { inlineData: { mimeType: liveFrameMimeType, data: liveFrameBase64 } },
            {
              text: 'قارن الوجهين وتحقق من الحماية ضد التصوير من شاشة (anti-spoof) وأرجع JSON فقط بالحقول: isSamePerson, hasLiveHumanFace, isScreenOrPhotoSpoof, confidencePercent, status, reasonArabic.',
            },
          ]
        : [
            { inlineData: { mimeType: liveFrameMimeType, data: liveFrameBase64 } },
            {
              text: 'افحص وجود وجه بشري حي وعدم وجود تزوير شاشة وأرجع JSON فقط بالحقول: hasLiveHumanFace, isScreenOrPhotoSpoof, reasonArabic.',
            },
          ];

      const aiRes = await providerPool.generateGeminiContent({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const parsed = JSON.parse((aiRes.text || '{}').trim()) as any;
      if (!referencePhotoBase64) {
        const status = parsed.isScreenOrPhotoSpoof
          ? 'spoof_suspected'
          : !parsed.hasLiveHumanFace
            ? 'no_face_detected'
            : 'reference_missing';
        return c.json({
          ok: true,
          verified: false,
          confidencePercent: 0,
          detectedPersonStatus: status,
          ownerName,
          reasonArabic:
            status === 'reference_missing'
              ? `تم رصد وجه بشري حي أمام الكاميرا. اضغط "اعتماد كصورة ${ownerName}".`
              : parsed.reasonArabic || 'لم يظهر وجه واضح.',
        });
      }

      const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidencePercent || 0))));
      const verified = Boolean(
        parsed.isSamePerson &&
          parsed.hasLiveHumanFace &&
          !parsed.isScreenOrPhotoSpoof &&
          confidence >= 60
      );
      return c.json({
        ok: true,
        verified,
        confidencePercent: confidence,
        detectedPersonStatus: parsed.isScreenOrPhotoSpoof
          ? 'spoof_suspected'
          : !parsed.hasLiveHumanFace
            ? 'no_face_detected'
            : verified
              ? 'verified_commander'
              : 'unverified_mismatch',
        ownerName,
        reasonArabic:
          parsed.reasonArabic ||
          (verified
            ? `تم التحقق: المتحدث هو ${ownerName} (${confidence}%).`
            : `الشخص الظاهر غير مطابق لصورة ${ownerName}.`),
      });
    } catch (err) {
      const formatted = formatGeminiErrorArabic(err);
      return c.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: 'pending_ai_verification',
        ownerName,
        reasonArabic: `تعذر إتمام المطابقة: ${formatted.error}`,
      });
    }
  });

  // 7. WhatsApp & Private Secretary Routes (D1-persisted)
  app.get('/api/whatsapp/status', (c) => {
    const cloudApiConfigured = Boolean(
      (c.env.WHATSAPP_ACCESS_TOKEN || '').trim() && (c.env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
    );
    const ultramsgConfigured = Boolean(
      (c.env.ULTRAMSG_INSTANCE_ID || '').trim() && (c.env.ULTRAMSG_TOKEN || '').trim()
    );
    const callmebotConfigured = Boolean((c.env.CALLMEBOT_APIKEY || '').trim());
    const gatewayConfigured = Boolean(
      (c.env.WHATSAPP_GATEWAY_URL || '').trim() &&
        isSafeExternalUrl((c.env.WHATSAPP_GATEWAY_URL || '').trim())
    );
    return c.json({
      cloudApiConfigured,
      ultramsgConfigured,
      callmebotConfigured,
      gatewayConfigured,
      anyProviderConfigured:
        cloudApiConfigured || ultramsgConfigured || callmebotConfigured || gatewayConfigured,
      agentDisplayNumber: (c.env.WHATSAPP_AGENT_DISPLAY_NUMBER || '').trim() || null,
    });
  });

  app.post('/api/whatsapp/send', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      to?: string;
      message?: string;
      eventKind?: 'decision_required' | 'task_completed' | 'manual_report';
      taskTitle?: string;
      links?: Array<{ label: string; url: string; explanation: string }>;
    };
    const result = await sendWorkerWhatsAppMessage(c.env, {
      to: body.to,
      message: typeof body.message === 'string' ? body.message : '',
      eventKind: body.eventKind,
      taskTitle: body.taskTitle,
      links: body.links,
    });
    return c.json(
      {
        ok: result.ok,
        mode: result.mode,
        messageId: result.messageId ?? null,
        fromDisplayNumber: result.fromDisplayNumber,
        to: result.to,
        error: result.error,
      },
      result.httpStatus as any
    );
  });

  app.get('/api/whatsapp/webhook', (c) => {
    const mode = c.req.query('hub.mode') || '';
    const token = c.req.query('hub.verify_token') || '';
    const challenge = c.req.query('hub.challenge') || '';
    const expected = (c.env.WHATSAPP_VERIFY_TOKEN || '').trim();
    if (mode === 'subscribe' && expected && token && timingSafeEqualStr(token, expected)) {
      return c.text(challenge, 200);
    }
    return c.text('Forbidden', 403);
  });

  app.post('/api/whatsapp/webhook', async (c) => {
    const { controlSyncStore, providerPool, r2Storage } = await createCtxServices(c.env);
    const overview = await controlSyncStore.getWorkspaceOverview();
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const extractedMessages: Array<{ from: string; text: string }> = [];

    const entry = Array.isArray(body.entry) ? body.entry : [];
    for (const item of entry) {
      const changes = Array.isArray((item as any).changes) ? (item as any).changes : [];
      for (const ch of changes) {
        for (const m of ch?.value?.messages ?? []) {
          if (m?.text?.body) {
            extractedMessages.push({ from: m.from || '01202592004', text: m.text.body });
          }
        }
      }
    }
    const ultraData = body.data as { from?: string; body?: string } | undefined;
    if (ultraData?.body) {
      extractedMessages.push({ from: ultraData.from || '01202592004', text: ultraData.body });
    }
    const flatText =
      typeof body.text === 'string'
        ? body.text
        : typeof body.message === 'string'
          ? body.message
          : '';
    if (extractedMessages.length === 0 && flatText.trim()) {
      extractedMessages.push({
        from: typeof body.from === 'string' ? body.from : '01202592004',
        text: flatText.trim(),
      });
    }

    if (extractedMessages.length === 0) {
      return c.json({ ok: true, processed: 0 });
    }

    const baseUrl = getRequestBaseUrl(c);
    const processed = [];

    for (const msg of extractedMessages.slice(0, 5)) {
      const isFromCommander = isCommanderWhatsAppNumber(msg.from, overview.phoneNumber);
      const understood = await understandIncomingWhatsAppMessageWorker(
        msg.from,
        msg.text,
        isFromCommander,
        providerPool,
        overview.rulesSummary
      );
      let finalReply = understood.agentReplyText;
      let executedArtifactUrl: string | undefined;
      let storedInR2 = false;

      if (isFromCommander && understood.intent === 'create_video') {
        const videoGen = await generateVideoStoryWorker(
          msg.text,
          providerPool,
          overview.rulesSummary
        );
        if (videoGen.ok && videoGen.videoStory) {
          const slug = `video-${Date.now()}`;
          const stored = await r2Storage.putPrivateArtifact({
            slug,
            key: `videos/${slug}.html`,
            title: videoGen.videoStory.title,
            kind: 'video_story',
            content: buildWatchableVideoHtml(videoGen.videoStory),
            contentType: 'text/html; charset=utf-8',
            baseUrl,
          });
          executedArtifactUrl = stored.liveUrl;
          storedInR2 = true;
          finalReply = `تم إنشاء الفيديو "${videoGen.videoStory.title}" وحفظه في Cloudflare R2 ✅\n🔗 الرابط:\n${stored.liveUrl}`;
        }
      }

      const recordToSave = {
        ...understood,
        agentReplyText: finalReply,
        targetUrl: executedArtifactUrl || understood.targetUrl,
      };
      await controlSyncStore.saveIncomingWhatsApp(recordToSave);
      processed.push({ ...recordToSave, executedArtifactUrl, storedInR2 });

      if (isFromCommander) {
        await controlSyncStore.pushPendingAlert({
          title: `أمر من العميد عبر واتساب (${understood.intent})`,
          body: finalReply,
          source: 'whatsapp_closed_app',
          urgent: understood.intent === 'approve' || understood.intent === 'reject',
          commandText: msg.text,
        });
      } else {
        // STRICT RULE: NEVER auto-reply to external WhatsApp senders
        await controlSyncStore.pushPendingAlert({
          title: `رسالة واتساب واردة من ${msg.from} (بانتظار أمرك)`,
          body: `📩 رسالة من (${msg.from}): "${msg.text}"\n🔒 لم أرد تلقائياً التزاماً بتعليماتك.`,
          source: 'decision_required',
          urgent: true,
          commandText: msg.text,
        });
      }
    }

    return c.json({
      ok: true,
      processed: processed.length,
      autoRepliedExternal: false,
      items: processed,
    });
  });

  app.get('/api/whatsapp/incoming', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    return c.json({
      ok: true,
      items: await controlSyncStore.listIncomingWhatsApp(c.req.query('sinceId') || undefined),
    });
  });

  app.get('/api/secretary/greeting-audio', async (c) => {
    const { providerPool } = await createCtxServices(c.env);
    const scenarioRaw = c.req.query('scenario') || 'phone_off';
    const scenario: ServerSecretaryCallRecord['scenario'] =
      scenarioRaw === 'no_network' ||
      scenarioRaw === 'phone_off' ||
      scenarioRaw === 'busy' ||
      scenarioRaw === 'normal_screening'
        ? scenarioRaw
        : 'phone_off';
    const customText = (c.req.query('text') || '').trim().slice(0, 450) || SECRETARY_CALL_GREETINGS[scenario];

    try {
      const synth = await synthesizeEgyptianVoiceWorker({
        text: customText,
        persona: 'egyptian_female',
        providerPool,
      });
      const binStr = atob(synth.audioBase64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': synth.mimeType,
          'Cache-Control': 'public, max-age=86400',
          'X-Voice-Engine': synth.engine,
        },
      });
    } catch {
      return c.json(
        { ok: false, error: 'تعذر توليد الصوت السحابي حالياً — يعمل النطق المحلي على الهاتف بديلاً.' },
        503
      );
    }
  });

  app.post('/api/secretary/incoming-call', async (c) => {
    const { controlSyncStore, providerPool } = await createCtxServices(c.env);
    const overview = await controlSyncStore.getWorkspaceOverview();
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const callerNumber = String(body.from || body.From || body.Caller || body.callerNumber || 'متصل غير معروف').trim();
    const callerName = String(body.callerName || body.CallerName || callerNumber).trim();
    const scenarioRaw = String(body.scenario || body.CallStatus || 'phone_off').toLowerCase();
    const scenario: ServerSecretaryCallRecord['scenario'] =
      scenarioRaw.includes('network') || scenarioRaw.includes('unreachable')
        ? 'no_network'
        : scenarioRaw.includes('busy')
          ? 'busy'
          : scenarioRaw.includes('normal')
            ? 'normal_screening'
            : 'phone_off';
    const rawSpeech = String(body.callerMessage || body.SpeechResult || body.TranscriptionText || '').trim();
    const callerMessage = rawSpeech || 'لم يترك المتصل رسالة صوتية بعد.';
    const ownerPhone =
      typeof body.ownerPhone === 'string' && body.ownerPhone.trim()
        ? body.ownerPhone.trim()
        : overview.phoneNumber;

    let greetingText = SECRETARY_CALL_GREETINGS[scenario];
    if ((await providerPool.hasActiveOrConfiguredKeys('gemini')) && rawSpeech) {
      try {
        const aiReply = await providerPool.generateGeminiContent({
          contents: `أنت السكرتير الشخصي الخاص للعميد، ترد على مكالمة من "${callerName}". قال: "${rawSpeech}". رد بجملتين بالعامية المصرية المهذبة دون ذكر أي أداة ذكاء اصطناعي أو بيانات سرية.`,
        });
        const cleanSpoken = (aiReply.text || '')
          .replace(/elevenlabs|gemini|cloudflare|ذكاء اصطناعي|روبوت|r2/gi, '')
          .trim();
        if (cleanSpoken.length > 8) greetingText = cleanSpoken.slice(0, 380);
      } catch {
        // Fallback static greeting
      }
    }

    let voiceEngineUsed: ServerSecretaryCallRecord['voiceEngineUsed'] = 'browser_offline_speech';
    try {
      const synth = await synthesizeEgyptianVoiceWorker({
        text: greetingText,
        persona: 'egyptian_female',
        providerPool,
      });
      voiceEngineUsed = synth.engine === 'elevenlabs' ? 'elevenlabs_live' : 'gemini_tts';
    } catch {
      voiceEngineUsed = 'browser_offline_speech';
    }

    const baseAppUrl = getRequestBaseUrl(c);
    const greetingAudioUrl = `${baseAppUrl}/api/secretary/greeting-audio?scenario=${encodeURIComponent(scenario)}&text=${encodeURIComponent(greetingText)}`;
    const commanderReport = `📞 تقرير السكرتير الشخصي:\nالمتصل: ${callerName} (${callerNumber})\nالرسالة: "${callerMessage}"\nالرد: "${greetingText}"`;
    const waSend = await sendWorkerWhatsAppMessage(c.env, {
      to: ownerPhone,
      message: commanderReport,
      eventKind: 'decision_required',
      taskTitle: `مكالمة استقبلها السكرتير من ${callerName}`,
    });

    const callRecord: ServerSecretaryCallRecord = {
      id: `sec-srv-${Date.now()}`,
      callerNumber,
      callerName,
      scenario,
      callerMessage,
      secretaryReplyText: greetingText,
      voiceEngineUsed,
      whatsAppSentToCommander: Boolean(waSend.ok),
      timestamp: new Date().toTimeString().slice(0, 8),
    };
    await controlSyncStore.saveSecretaryCallLog(callRecord);
    await controlSyncStore.pushPendingAlert({
      title: `السكرتير رد على مكالمة من ${callerName}`,
      body: commanderReport,
      source: 'decision_required',
      urgent: true,
      commandText: callerMessage,
    });

    const acceptHeader = c.req.header('accept') || '';
    if (acceptHeader.includes('xml') || Boolean(body.CallSid || body.AccountSid)) {
      return c.body(
        `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${greetingAudioUrl}</Play>
  <Gather input="speech" language="ar-EG" timeout="6" action="${baseAppUrl}/api/secretary/incoming-call" method="POST">
    <Pause length="1"/>
  </Gather>
</Response>`,
        200,
        { 'Content-Type': 'text/xml; charset=utf-8' }
      );
    }

    return c.json({
      ok: true,
      greetingAudioUrl,
      spokenReplyText: greetingText,
      whatsAppSent: Boolean(waSend.ok),
      record: callRecord,
    });
  });

  app.get('/api/secretary/calls', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    return c.json({ ok: true, calls: await controlSyncStore.listSecretaryCallLogs(20) });
  });

  // 8. Cloudflare R2 Artifacts (Private-by-default) & Edge Inspection
  app.get('/api/cloudflare/status', async (c) => {
    const { r2Storage } = await createCtxServices(c.env);
    const artifacts = await r2Storage.listArtifacts(getRequestBaseUrl(c), 12);
    return c.json({
      ok: true,
      runtime: 'cloudflare-workers-native',
      workersConfigured: true,
      r2Configured: Boolean(c.env.MADAR_R2),
      d1Configured: Boolean(c.env.DB),
      durableObjectsConfigured: Boolean(c.env.MADAR_DEVICE_HUB),
      r2Bucket: c.env.CLOUDFLARE_R2_BUCKET || 'MADAR_R2 (Worker Binding)',
      workersSubdomain: c.env.CLOUDFLARE_WORKERS_SUBDOMAIN || null,
      tokenVerified: true,
      tokenStatusMessage: 'Worker شغال بربط أصلي مباشر مع D1 و R2 و Durable Objects ✅',
      artifacts: artifacts.map((a) => ({
        slug: a.slug,
        key: a.key,
        title: a.title,
        kind: a.kind,
        storedInR2: true,
        liveUrl: a.liveUrl,
        createdAt: new Date(a.createdAtMs).toTimeString().slice(0, 8),
      })),
    });
  });

  app.post('/api/cloudflare/r2/upload', async (c) => {
    const { r2Storage } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      kind?: 'video_story' | 'web_app' | 'file';
      key?: string;
      htmlContent?: string;
      textContent?: string;
      videoStory?: any;
      visibility?: 'private' | 'shared_link';
    };

    let slug = `item-${Date.now()}`;
    let kind: 'video_story' | 'web_app' | 'file' = body.kind || 'file';
    let title = (body.title || '').trim() || 'ملف العميد';
    let contentStr = '';
    let contentType = 'text/html; charset=utf-8';

    if (body.videoStory && Array.isArray(body.videoStory.scenes)) {
      kind = 'video_story';
      slug = `video-${Date.now()}`;
      title = body.videoStory.title || title;
      contentStr = buildWatchableVideoHtml(body.videoStory);
    } else if (typeof body.htmlContent === 'string' && body.htmlContent.trim()) {
      kind = body.kind || 'web_app';
      slug = `app-${Date.now()}`;
      contentStr = body.htmlContent;
    } else if (typeof body.textContent === 'string' && body.textContent.trim()) {
      contentStr = body.textContent;
      contentType = 'text/plain; charset=utf-8';
    } else {
      return c.json({ ok: false, error: 'لا يوجد محتوى أو فيديو لرفعه على R2.' }, 400);
    }

    const folder = kind === 'video_story' ? 'videos' : kind === 'web_app' ? 'apps' : 'files';
    const rawKey = body.key || `${folder}/${slug}.${contentType.startsWith('text/plain') ? 'txt' : 'html'}`;
    const cleanKey = sanitizeR2Key(rawKey);
    if (!cleanKey) {
      return c.json({ ok: false, error: 'مسار الملف داخل R2 غير صالح أو يحتوي على أحرف غير مسموحة.' }, 400);
    }

    const stored = await r2Storage.putPrivateArtifact({
      slug,
      key: cleanKey,
      title,
      kind,
      content: contentStr,
      contentType,
      baseUrl: getRequestBaseUrl(c),
      visibility: body.visibility === 'shared_link' ? 'shared_link' : 'private',
    });

    const objToken = await r2Storage.signArtifactToken(cleanKey);
    const r2ObjectUrl = `${getRequestBaseUrl(c)}/api/r2/object/${cleanKey}?token=${encodeURIComponent(objToken)}`;

    return c.json({
      ok: true,
      slug,
      key: cleanKey,
      title,
      visibility: stored.visibility,
      storedInR2: true,
      liveUrl: stored.liveUrl,
      r2ObjectUrl,
    });
  });

  app.get('/api/artifacts/live/:slug', async (c) => {
    const { keyVault, pairingStore, r2Storage } = await createCtxServices(c.env);
    const slug = (c.req.param('slug') || '').trim();
    const queryToken = c.req.query('token') || '';
    const bearer = extractBearer(c);

    const tokenValid = queryToken ? await r2Storage.verifyArtifactToken(slug, queryToken) : false;
    const adminValid = bearer ? await keyVault.verifyAdminToken(bearer) : false;
    const deviceValid = bearer ? (await pairingStore.verifyAccessToken(bearer)).ok : false;

    if (!tokenValid && !adminValid && !deviceValid) {
      return c.json(
        { ok: false, code: 'ARTIFACT_AUTH_REQUIRED', error: 'هذا الملف خاص في R2 ويتطلب تصريح وصول أو رابطاً موقعاً.' },
        403
      );
    }

    const found = await r2Storage.getArtifactBySlug(slug);
    if (!found) {
      return c.text('لم يتم العثور على هذا الملف داخل R2.', 404);
    }
    return new Response(found.object.body, {
      status: 200,
      headers: {
        'Content-Type': found.meta.content_type || 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
      },
    });
  });

  app.get('/api/r2/object/*', async (c) => {
    const { keyVault, pairingStore, r2Storage } = await createCtxServices(c.env);
    const rawKey = c.req.path.replace(/^\/api\/r2\/object\//, '');
    const cleanKey = sanitizeR2Key(rawKey);
    if (!cleanKey) {
      return c.json({ ok: false, error: 'مسار الملف داخل R2 غير صالح.' }, 400);
    }

    const queryToken = c.req.query('token') || '';
    const bearer = extractBearer(c);
    const tokenValid = queryToken ? await r2Storage.verifyArtifactToken(cleanKey, queryToken) : false;
    const adminValid = bearer ? await keyVault.verifyAdminToken(bearer) : false;
    const deviceValid = bearer ? (await pairingStore.verifyAccessToken(bearer)).ok : false;

    if (!tokenValid && !adminValid && !deviceValid) {
      return c.json(
        { ok: false, code: 'R2_PRIVATE_ACCESS_DENIED', error: 'الوصول المباشر لملفات R2 الخاصة محجوب بدون تفويض.' },
        401
      );
    }

    const obj = await r2Storage.getObjectByKey(cleanKey);
    if (!obj) {
      return c.text('Object not found in R2', 404);
    }
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
        'Cache-Control': 'private, no-store',
      },
    });
  });

  app.post('/api/cloudflare/deploy-app', async (c) => {
    const { providerPool, r2Storage } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      htmlContent?: string;
      prompt?: string;
    };
    let html = typeof body.htmlContent === 'string' ? body.htmlContent.trim() : '';
    let title = (body.title || '').trim() || 'تطبيق العميد';

    if (!html && body.prompt) {
      try {
        const gen = await providerPool.generateGeminiContent({
          contents: `أنشئ صفحة ويب عربية RTL متكاملة في ملف HTML واحد لهذا الطلب:\n"${body.prompt}"\nأرجع JSON فقط بالحقول: appTitle, previewHtml.`,
          generationConfig: { responseMimeType: 'application/json' },
        });
        const parsed = JSON.parse((gen.text || '{}').trim()) as {
          appTitle?: string;
          previewHtml?: string;
        };
        title = parsed.appTitle || title;
        html = parsed.previewHtml || '';
      } catch (err) {
        const mapped = formatGeminiErrorArabic(err);
        return c.json({ ok: false, code: mapped.code, error: mapped.error }, mapped.status as any);
      }
    }

    if (!html) {
      return c.json({ ok: false, error: 'كود HTML أو وصف التطبيق مطلوب.' }, 400);
    }

    const slug = `app-${Date.now()}`;
    const stored = await r2Storage.putPrivateArtifact({
      slug,
      key: `apps/${slug}.html`,
      title,
      kind: 'web_app',
      content: html,
      contentType: 'text/html; charset=utf-8',
      baseUrl: getRequestBaseUrl(c),
    });

    return c.json({
      ok: true,
      title,
      deployedToCloudflare: true,
      workerUrl: stored.liveUrl,
      storedInR2: true,
      liveUrl: stored.liveUrl,
    });
  });

  app.get('/api/server/inspect', async (c) => {
    const { controlSyncStore, r2Storage } = await createCtxServices(c.env);
    const [pairedOwnerDevice, artifacts] = await Promise.all([
      controlSyncStore.getDeviceTelemetry(),
      r2Storage.listArtifacts(getRequestBaseUrl(c), 8),
    ]);

    return c.json({
      ok: true,
      runtime: 'cloudflare-workers',
      checkedAt: new Date().toTimeString().slice(0, 8),
      hostMetricsAvailable: false,
      linuxArpInspectionAvailable: false,
      limitationNoteArabic:
        'بيئة Cloudflare Workers سحابية معزولة لا تقرأ /proc/net/arp أو واجهات الشبكة المحلية للسيرفر؛ استخدم خادم Node.js المرجعي إذا احتجت فحص نظام Linux المحلي.',
      host: {
        hostname: 'cloudflare-workers-edge',
        platform: 'Cloudflare Workers (V8 Isolate)',
        uptimeSec: 0,
        freeMemoryMb: 0,
        totalMemoryMb: 0,
        cpuCount: 1,
      },
      ownNetworkInterfaces: [],
      authorizedLanNeighbors: [],
      pairedOwnerDevice,
      cloudflare: {
        workersConfigured: true,
        r2Configured: Boolean(c.env.MADAR_R2),
        d1Configured: Boolean(c.env.DB),
        r2Bucket: c.env.CLOUDFLARE_R2_BUCKET || 'MADAR_R2',
        workersSubdomain: c.env.CLOUDFLARE_WORKERS_SUBDOMAIN || null,
      },
      hostedArtifactsCount: artifacts.length,
      recentArtifacts: artifacts.map((a) => ({
        slug: a.slug,
        key: a.key,
        title: a.title,
        kind: a.kind,
        storedInR2: true,
        liveUrl: a.liveUrl,
        createdAt: new Date(a.createdAtMs).toTimeString().slice(0, 8),
      })),
    });
  });

  app.post('/api/android/device-telemetry', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as Partial<PairedAndroidTelemetry>;
    if (!body.authorizedByOwner) {
      return c.json({ ok: false, error: 'مطلوب تفويض صريح من صاحب الهاتف المقترن فقط.' }, 403);
    }
    const telemetry: PairedAndroidTelemetry = {
      deviceName: String(body.deviceName || 'هاتف العميد المقترن').slice(0, 80),
      localIp: String(body.localIp || 'غير محدد').slice(0, 48),
      wifiSsid: String(body.wifiSsid || 'الشبكة الحالية').slice(0, 64),
      gatewayIp: String(body.gatewayIp || '192.168.1.1').slice(0, 48),
      registeredEmailCount: Math.max(0, Math.min(50, Number(body.registeredEmailCount || 0))),
      authorizedByOwner: true,
      reportedAt: new Date().toTimeString().slice(0, 8),
    };
    await controlSyncStore.saveDeviceTelemetry(telemetry);
    return c.json({ ok: true, telemetry });
  });

  app.get('/api/android/device-telemetry', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    return c.json({ ok: true, telemetry: await controlSyncStore.getDeviceTelemetry() });
  });

  app.post('/api/system/sync-context', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      phoneNumber?: string;
      rulesSummary?: string;
      agents?: SyncedAgentSummary[];
      tasks?: SyncedTaskSummary[];
      scheduledTasks?: SyncedScheduledSummary[];
      memoryEntries?: SyncedMemorySummary[];
    };
    await controlSyncStore.saveSyncedWorkspaceState({
      phoneNumber: typeof body.phoneNumber === 'string' && body.phoneNumber.trim() ? body.phoneNumber.trim() : undefined,
      rulesSummary: typeof body.rulesSummary === 'string' ? body.rulesSummary.slice(0, 4000) : undefined,
      agents: Array.isArray(body.agents) ? body.agents : undefined,
      tasks: Array.isArray(body.tasks) ? body.tasks : undefined,
      scheduledTasks: Array.isArray(body.scheduledTasks) ? body.scheduledTasks : undefined,
      memoryEntries: Array.isArray(body.memoryEntries) ? body.memoryEntries : undefined,
    });
    return c.json({ ok: true, updatedAt: new Date().toISOString() });
  });

  app.get('/api/system/pending-alerts', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    const consume = c.req.query('consume') === '1';
    return c.json({ ok: true, alerts: await controlSyncStore.listPendingAlerts(consume, 10) });
  });

  app.post('/api/system/pending-alerts', async (c) => {
    const { controlSyncStore } = await createCtxServices(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      body?: string;
      source?: 'whatsapp_closed_app' | 'command_executed' | 'decision_required';
      urgent?: boolean;
      taskId?: string;
      commandText?: string;
    };
    const rec = await controlSyncStore.pushPendingAlert({
      title: String(body.title || 'تحديث المساعد الشخصي'),
      body: String(body.body || 'تم تنفيذ أمر جديد.'),
      source: body.source || 'command_executed',
      urgent: Boolean(body.urgent),
      taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
      commandText: typeof body.commandText === 'string' ? body.commandText : undefined,
    });
    return c.json({ ok: true, alert: rec });
  });

  app.get('/api/android/companion-package', (c) => {
    const appUrl = getRequestBaseUrl(c);
    return c.json({
      ok: true,
      appUrl,
      runtime: 'cloudflare-workers',
      message: 'استخدم مشروع Android Native المرفق في /android/ مع ضبط عنوان الخادم على هذا الرابط.',
    });
  });

  // 9. Authenticated WebSocket Endpoints
  app.get('/api/android/ws', async (c) => {
    const upgrade = c.req.header('upgrade') || '';
    if (upgrade.toLowerCase() !== 'websocket') {
      return c.json({ ok: false, error: 'يتطلب هذا المسار ترقية WebSocket (/api/android/ws).' }, 426);
    }

    const token = extractBearer(c);
    const { pairingStore } = await createCtxServices(c.env);
    const verified = await pairingStore.verifyAccessToken(token);
    if (!verified.ok) {
      return c.json(
        { ok: false, code: verified.code, error: verified.error },
        401
      );
    }

    const hub = getDeviceHubStub(c.env);
    const forwardUrl = new URL('https://hub.internal/internal/ws');
    forwardUrl.searchParams.set('sessionId', verified.session.sessionId);
    forwardUrl.searchParams.set('deviceId', verified.session.deviceId);
    forwardUrl.searchParams.set('deviceName', verified.session.deviceName);
    forwardUrl.searchParams.set('token', token);

    return hub.fetch(
      new Request(forwardUrl.toString(), {
        method: 'GET',
        headers: c.req.raw.headers,
      })
    );
  });

  app.get('/api/live', async (c) => {
    const upgrade = c.req.header('upgrade') || '';
    if (upgrade.toLowerCase() !== 'websocket') {
      return c.json({ ok: false, error: 'يتطلب هذا المسار ترقية WebSocket (/api/live).' }, 426);
    }

    const token = extractBearer(c);
    const { pairingStore, providerPool } = await createCtxServices(c.env);
    if (token) {
      const verified = await pairingStore.verifyAccessToken(token);
      if (!verified.ok) {
        return c.json({ ok: false, code: verified.code, error: verified.error }, 401);
      }
    }

    const acquired = await providerPool.acquireActiveGeminiKey();
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    if (!acquired) {
      server.send(
        JSON.stringify({
          type: 'error',
          message:
            'مافيش مفتاح Gemini نشط حالياً — ضيف مفتاح في «مركز إدارة مفاتيح الخدمات» عشان تشغّل المكالمة الصوتية الحية.',
        })
      );
      server.close(1011, 'GEMINI_NOT_CONFIGURED');
      return new Response(null, { status: 101, webSocket: client });
    }

    // Open upstream WebSocket to Google Gemini Live BidiGenerateContent API
    try {
      const fetchFn = deps.fetchImpl ?? fetch.bind(globalThis);
      const upstreamRes = await fetchFn(
        `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
          acquired.apiKey
        )}`,
        {
          headers: { Upgrade: 'websocket' },
        }
      );

      const upstreamWs = (upstreamRes as unknown as { webSocket?: WebSocket }).webSocket;
      if (!upstreamWs) {
        server.send(
          JSON.stringify({
            type: 'error',
            message: 'تعذر فتح قناة Gemini Live المباشرة حالياً عبر Workers.',
          })
        );
        server.close(1011, 'LIVE_UPSTREAM_UNAVAILABLE');
        return new Response(null, { status: 101, webSocket: client });
      }

      upstreamWs.accept();
      server.addEventListener('message', (ev) => {
        try {
          upstreamWs.send(ev.data as string | ArrayBuffer);
        } catch {
          // Ignore send after close
        }
      });
      upstreamWs.addEventListener('message', (ev) => {
        try {
          server.send(ev.data as string | ArrayBuffer);
        } catch {
          // Ignore send after close
        }
      });
      server.addEventListener('close', () => {
        try {
          upstreamWs.close();
        } catch {
          // Ignore
        }
      });
      upstreamWs.addEventListener('close', () => {
        try {
          server.close();
        } catch {
          // Ignore
        }
      });
    } catch {
      server.send(
        JSON.stringify({
          type: 'error',
          message: 'تعذر الاتصال بخدمة Gemini Live الآن.',
        })
      );
      server.close(1011, 'LIVE_CONNECT_FAILED');
    }

    return new Response(null, { status: 101, webSocket: client });
  });

  // 9B. Unified Agents Control Center & Cloudflare/Linux Infrastructure Control Center
  registerInfraAndAgentsRoutes(app, deps);

  // 9C. MADAR Telegram Bot & Mini App Edge Factory
  registerTelegramRoutes(app, deps);

  // 10. Static SPA Assets Fallback (Cloudflare Workers Static Assets)
  app.all('*', async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ ok: false, error: 'نقطة النهاية المطلوبة غير موجودة.' }, 404);
    }
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Madar Cloudflare Worker API is running.', 200);
  });

  return app;
}

const defaultApp = createMadarCloudflareApp();

export default {
  fetch(request: Request, env: MadarWorkerEnv, ctx: ExecutionContext) {
    return defaultApp.fetch(request, env, ctx);
  },
  async queue(batch: MessageBatch<MadarQueueMessage>, env: MadarWorkerEnv) {
    const store = new D1AgentsAndInfraStore(env.DB);
    await handleMadarQueueBatch(batch, env, store);
  },
};
