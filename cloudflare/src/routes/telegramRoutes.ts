import type { Context, Hono } from 'hono';
import {
  bytesToHex,
  decryptAes256Gcm,
  encryptAes256Gcm,
  randomHex,
  redactSecrets,
  sha256Hex,
  timingSafeEqualStr,
} from '../cryptoWeb.ts';
import { authorizeInfraAction } from '../security/rbacAndGuard.ts';
import { WorkerProviderPoolManager } from '../services/workerProviderPool.ts';
import { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import { D1KeyVaultStore } from '../stores/d1KeyVaultStore.ts';
import type { MadarWorkerEnv } from '../types.ts';

const encoder = new TextEncoder();

function getEdgeMasterSecret(env: MadarWorkerEnv): string {
  const explicit =
    typeof env.MADAR_KEYS_MASTER_KEY === 'string' ? env.MADAR_KEYS_MASTER_KEY.trim() : '';
  return explicit.length >= 16 ? explicit : 'madar-dev-local-vault-key-change-in-production';
}

function maskTelegramToken(rawToken: string): string {
  const clean = rawToken.trim();
  if (clean.length < 14) return '••••';
  return `${clean.slice(0, 5)}••••${clean.slice(-4)}`;
}

function validateTelegramTokenFormat(raw: string): boolean {
  return /^\d{5,15}:[A-Za-z0-9_-]{24,}$/.test(raw.trim());
}

async function hmacSha256Bytes(key: string | Uint8Array, message: string): Promise<Uint8Array> {
  const keyBytes = typeof key === 'string' ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
  return new Uint8Array(sig);
}

/**
 * Official Telegram Mini App `initData` HMAC-SHA256 verification for Cloudflare Workers (WebCrypto):
 * 1. secret_key = HMAC_SHA256("WebAppData", botToken)
 * 2. data_check_string = sorted key=value pairs excluding hash joined by "\n"
 * 3. expected_hash = hex(HMAC_SHA256(secret_key, data_check_string))
 * 4. Validate auth_date freshness (`maxAgeSeconds`) and prevent replay.
 */
export async function verifyTelegramInitDataWeb(params: {
  initDataRaw: string;
  botToken: string;
  maxAgeSeconds?: number;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      user: { id: string; username?: string; firstName?: string };
      authDate: number;
      replayDigest: string;
    }
  | { ok: false; code: string; error: string }
> {
  const raw = (params.initDataRaw || '').trim();
  const botToken = (params.botToken || '').trim();
  if (!raw || !botToken) {
    return {
      ok: false,
      code: 'INIT_DATA_MISSING',
      error: 'بيانات initData أو توكن البوت غير متوفرة.',
    };
  }

  const search = new URLSearchParams(raw);
  const hash = (search.get('hash') || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    return {
      ok: false,
      code: 'INVALID_INIT_DATA_HASH',
      error: 'توقيع hash مفقود أو صيغته غير صالحة.',
    };
  }

  const pairs: string[] = [];
  search.forEach((value, key) => {
    if (key !== 'hash') pairs.push(`${key}=${value}`);
  });
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join('\n');

  const secretKey = await hmacSha256Bytes('WebAppData', botToken);
  const expectedBytes = await hmacSha256Bytes(secretKey, dataCheckString);
  const expectedHash = bytesToHex(expectedBytes);
  if (!timingSafeEqualStr(hash, expectedHash)) {
    return {
      ok: false,
      code: 'INIT_DATA_SIGNATURE_MISMATCH',
      error: 'فشل التحقق التشفيري من توقيع Telegram initData.',
    };
  }

  const authDate = Number(search.get('auth_date') || 0);
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const maxAge = Math.max(30, Math.min(86_400, Number(params.maxAgeSeconds || 300)));
  if (!Number.isFinite(authDate) || authDate <= 0 || nowSec - authDate > maxAge || authDate > nowSec + 120) {
    return {
      ok: false,
      code: 'INIT_DATA_EXPIRED',
      error: 'انتهت صلاحية auth_date لبيانات Telegram Mini App.',
    };
  }

  let parsedUser: { id?: number | string; username?: string; first_name?: string } = {};
  try {
    parsedUser = JSON.parse(search.get('user') || '{}');
  } catch {
    return {
      ok: false,
      code: 'INVALID_USER_PAYLOAD',
      error: 'تعذر قراءة بيانات المستخدم الموقعة.',
    };
  }

  const replayDigest = await sha256Hex(`${authDate}:${hash}`);
  return {
    ok: true,
    user: {
      id: String(parsedUser.id ?? '0'),
      username: typeof parsedUser.username === 'string' ? parsedUser.username : undefined,
      firstName: typeof parsedUser.first_name === 'string' ? parsedUser.first_name : undefined,
    },
    authDate,
    replayDigest,
  };
}

function mapEdgeBot(row: any) {
  let aiConfig = {};
  let securityPolicy = {};
  try {
    aiConfig = JSON.parse(row.ai_config_json || '{}');
  } catch {
    aiConfig = {};
  }
  try {
    securityPolicy = JSON.parse(row.security_policy_json || '{}');
  } catch {
    securityPolicy = {};
  }
  return {
    id: row.id,
    name: row.name,
    username: row.username || '',
    templateId: row.template_id,
    runtimeMode: row.runtime_mode,
    executionEnv: row.execution_env,
    status: row.status,
    webhookEnabled: row.webhook_enabled === 1,
    hasWebhookSecret: Boolean(row.webhook_secret_ciphertext),
    hasBotToken: Boolean(row.token_ciphertext),
    tokenMaskedHint: row.token_masked_hint || 'غير مضبوط',
    tokenStatus: row.token_status || 'missing',
    aiConfig,
    securityPolicy,
    messageCount: Number(row.message_count || 0),
    errorCount: Number(row.error_count || 0),
    lastError: row.last_error || null,
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export function registerTelegramRoutes(
  app: Hono<{ Bindings: MadarWorkerEnv }>,
  deps: { fetchImpl?: typeof fetch; now?: () => number }
) {
  const getNow = () => deps.now?.() ?? Date.now();
  const makeServices = async (env: MadarWorkerEnv) => {
    const keyVault = new D1KeyVaultStore(env, { now: deps.now });
    await keyVault.syncLegacyEnvKeys();
    const infraStore = new D1AgentsAndInfraStore(env.DB, deps.now);
    const providerPool = new WorkerProviderPoolManager(keyVault, env, {
      fetchImpl: deps.fetchImpl,
      now: deps.now,
    });
    return { keyVault, infraStore, providerPool };
  };

  app.get('/api/telegram/bots', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    c.header('Cache-Control', 'no-store');
    const rows = await c.env.DB.prepare('SELECT * FROM tg_bots ORDER BY updated_at_ms DESC').all<any>();
    return c.json({
      ok: true,
      runtime: 'cloudflare-workers',
      bots: (rows.results ?? []).map(mapEdgeBot),
    });
  });

  app.post('/api/telegram/bots', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    c.header('Cache-Control', 'no-store');
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'telegram.edge_register_bot',
      resourceType: 'tg_bot',
      resourceId: 'new',
    });
    if (!auth.ok) return auth.response;

    const b = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      username?: string;
      templateId?: string;
      runtimeMode?: string;
      botToken?: string;
      aiConfig?: Record<string, unknown>;
    };

    if (b.runtimeMode === 'long_polling') {
      return c.json(
        {
          ok: false,
          code: 'WORKER_LONG_POLLING_UNSUPPORTED',
          error:
            'Cloudflare Workers لا يدعم تشغيل Long Polling كعملية مستمرة. اختر Webhook Mode في بيئة Cloudflare أو استخدم خادم Node.js/Linux للـ Long Polling.',
        },
        400
      );
    }

    const name = String(b.name || '').trim();
    if (!name) {
      return c.json({ ok: false, error: 'اسم البوت مطلوب.' }, 400);
    }

    const masterSecret = getEdgeMasterSecret(c.env);
    const botId = b.id && /^[a-zA-Z0-9_-]{4,64}$/.test(b.id) ? b.id : `tgbot_${randomHex(5)}`;
    const webhookSecret = `tgsec_${randomHex(16)}`;
    const encryptedWebhookSecret = await encryptAes256Gcm(webhookSecret, masterSecret);

    let encryptedToken = '';
    let maskedHint = 'غير مضبوط';
    let tokenStatus = 'missing';
    if (typeof b.botToken === 'string' && b.botToken.trim()) {
      if (!validateTelegramTokenFormat(b.botToken)) {
        return c.json({ ok: false, code: 'INVALID_BOT_TOKEN_FORMAT', error: 'صيغة Telegram Bot Token غير صالحة.' }, 400);
      }
      encryptedToken = await encryptAes256Gcm(b.botToken.trim(), masterSecret);
      maskedHint = maskTelegramToken(b.botToken);
      tokenStatus = 'configured';
    }

    const nowMs = getNow();
    await c.env.DB.prepare(
      `INSERT INTO tg_bots (
        id, name, username, template_id, runtime_mode, execution_env, status, webhook_enabled,
        webhook_secret_ciphertext, token_ciphertext, token_masked_hint, token_status,
        ai_config_json, security_policy_json, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, 'webhook', 'cloudflare_worker', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        botId,
        name,
        String(b.username || ''),
        String(b.templateId || 'order_management'),
        encryptedToken ? 'running' : 'configured',
        1,
        encryptedWebhookSecret,
        encryptedToken,
        maskedHint,
        tokenStatus,
        JSON.stringify(b.aiConfig || { enabled: false, provider: 'gemini' }),
        JSON.stringify({ blockAutomaticFileOrTerminalAccess: true, miniAppMaxAgeSec: 300 }),
        nowMs,
        nowMs
      )
      .run();

    if (c.env.MADAR_KV) {
      await c.env.MADAR_KV.put(
        `tg:bot-meta:${botId}`,
        JSON.stringify({ id: botId, name, runtimeMode: 'webhook', executionEnv: 'cloudflare_worker', updatedAtMs: nowMs })
      );
    }

    const saved = await c.env.DB.prepare('SELECT * FROM tg_bots WHERE id = ?').bind(botId).first<any>();
    return c.json({ ok: true, bot: mapEdgeBot(saved), webhookSecret }, 201);
  });

  app.post('/api/telegram/webhook/:botId', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    const botId = c.req.param('botId') || '';
    const botRow = await c.env.DB.prepare('SELECT * FROM tg_bots WHERE id = ?').bind(botId).first<any>();
    if (!botRow) {
      return c.json({ ok: false, error: 'Bot not found' }, 404);
    }

    const masterSecret = getEdgeMasterSecret(c.env);
    const expectedSecret = botRow.webhook_secret_ciphertext
      ? await decryptAes256Gcm(botRow.webhook_secret_ciphertext, masterSecret)
      : '';
    const providedSecret = c.req.header('x-telegram-bot-api-secret-token') || '';
    if (!expectedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
      return c.json(
        { ok: false, code: 'INVALID_WEBHOOK_SECRET_TOKEN', error: 'Invalid Telegram webhook secret token.' },
        403
      );
    }

    if (botRow.status === 'stopped' || botRow.status === 'paused') {
      return c.json({ ok: false, code: 'BOT_PAUSED_OR_STOPPED', error: 'البوت متوقف حالياً.' }, 423);
    }

    const update = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const updateId = Number(update.update_id);
    if (!Number.isFinite(updateId)) {
      return c.json({ ok: false, error: 'Invalid update_id' }, 400);
    }

    const dup = await c.env.DB.prepare('SELECT id FROM tg_updates_log WHERE bot_id = ? AND update_id = ?')
      .bind(botId, updateId)
      .first<any>();
    if (dup) {
      return c.json({ ok: true, duplicate: true, message: 'Duplicate update_id ignored safely.' });
    }

    const msg = update.message || update.channel_post || null;
    const cb = update.callback_query || null;
    const chatId = String(msg?.chat?.id ?? cb?.message?.chat?.id ?? 'unknown');
    const senderId = String(msg?.from?.id ?? cb?.from?.id ?? '0');
    const incomingText = String(msg?.text || cb?.data || '').trim();
    const updateType = cb ? 'callback_query' : 'message';

    // Strict RBAC guard: never run MADAR terminal/files from Telegram message
    const dangerousCmd = /(\/exec\b|\/terminal\b|rm\s+-rf|sudo\s+|cat\s+\.env|madar_vault)/i.test(incomingText);
    let replyText = '';
    if (dangerousCmd) {
      replyText = 'غير مسموح بتنفيذ أوامر النظام أو الوصول إلى ملفات MADAR من تيليجرام — يتطلب موافقة المطور الصريحة.';
    } else if (cb) {
      replyText = `تمت معالجة الزر (${cb.data}) عبر Cloudflare Edge للبوت ${botRow.name}.`;
    } else if (incomingText === '/start') {
      replyText = `مرحباً بك في ${botRow.name} (Cloudflare Edge Webhook).`;
    } else {
      let aiCfg: { enabled?: boolean; provider?: string } = {};
      try {
        aiCfg = JSON.parse(botRow.ai_config_json || '{}');
      } catch {
        aiCfg = {};
      }
      if (aiCfg.enabled && incomingText) {
        const { providerPool } = await makeServices(c.env);
        if (aiCfg.provider === 'gemini' && (await providerPool.hasActiveOrConfiguredKeys('gemini'))) {
          try {
            const aiOut = await providerPool.generateGeminiContent({
              contents: `أجب باختصار وبالعربية بصفتك البوت ${botRow.name} على رسالة العميل دون كشف أي أسرار: ${incomingText.slice(0, 500)}`,
            });
            replyText = redactSecrets(aiOut.text || `استلمت رسالتك: ${incomingText}`);
          } catch {
            replyText = `تم استلام رسالتك في ${botRow.name}: ${incomingText}`;
          }
        } else {
          replyText = `[Edge AI] تم استلام رسالتك في ${botRow.name}: ${incomingText}`;
        }
      } else {
        replyText = `تمت معالجة رسالتك (${incomingText.slice(0, 120) || 'تحديث'}) بنجاح.`;
      }
    }

    const nowMs = getNow();
    await c.env.DB.prepare(
      `INSERT INTO tg_updates_log (
        id, bot_id, update_id, chat_id, sender_id, update_type, summary_text, status, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        `tgu_${randomHex(5)}`,
        botId,
        updateId,
        chatId,
        senderId,
        updateType,
        redactSecrets(incomingText).slice(0, 280),
        dangerousCmd ? 'waiting_approval' : 'processed',
        nowMs
      )
      .run();

    await c.env.DB.prepare('UPDATE tg_bots SET message_count = message_count + 1, updated_at_ms = ? WHERE id = ?')
      .bind(nowMs, botId)
      .run();

    if (botRow.token_ciphertext && chatId !== 'unknown') {
      const botToken = await decryptAes256Gcm(botRow.token_ciphertext, masterSecret);
      const fetchFn = deps.fetchImpl ?? fetch.bind(globalThis);
      await fetchFn(`https://api.telegram.org/bot${botToken}/${cb ? 'answerCallbackQuery' : 'sendMessage'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          cb
            ? { callback_query_id: cb.id, text: replyText.slice(0, 180) }
            : { chat_id: chatId, text: replyText }
        ),
      }).catch(() => undefined);
    }

    return c.json({ ok: true, replyText, dangerousBlocked: dangerousCmd });
  });

  app.post('/api/telegram/mini-apps', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'operator',
      action: 'telegram.edge_register_miniapp',
      resourceType: 'tg_mini_app',
      resourceId: 'new',
    });
    if (!auth.ok) return auth.response;

    const b = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      botId?: string;
      name?: string;
      kind?: string;
      slug?: string;
      publicUrl?: string;
    };
    if (!b.botId || !b.name) {
      return c.json({ ok: false, error: 'معرف البوت واسم Mini App مطلوبان.' }, 400);
    }
    const id = b.id && /^[a-zA-Z0-9_-]{4,64}$/.test(b.id) ? b.id : `tgapp_${randomHex(5)}`;
    const nowMs = getNow();
    const publicUrl = String(b.publicUrl || '');
    await c.env.DB.prepare(
      `INSERT INTO tg_mini_apps (
        id, bot_id, name, kind, slug, public_url, is_published, session_ttl_sec, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 300, ?, ?)`
    )
      .bind(
        id,
        b.botId,
        String(b.name),
        String(b.kind || 'orders'),
        String(b.slug || id),
        publicUrl,
        publicUrl.startsWith('https://') ? 1 : 0,
        nowMs,
        nowMs
      )
      .run();

    return c.json({ ok: true, miniAppId: id }, 201);
  });

  app.post('/api/telegram/mini-apps/:appId/auth/verify', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    c.header('Cache-Control', 'no-store');
    const appId = c.req.param('appId') || '';
    const maRow = await c.env.DB.prepare('SELECT * FROM tg_mini_apps WHERE id = ? OR slug = ?')
      .bind(appId, appId)
      .first<any>();
    if (!maRow) {
      return c.json({ ok: false, error: 'تطبيق Mini App غير موجود.' }, 404);
    }

    const botRow = await c.env.DB.prepare('SELECT token_ciphertext FROM tg_bots WHERE id = ?')
      .bind(maRow.bot_id)
      .first<any>();
    const masterSecret = getEdgeMasterSecret(c.env);
    const botToken = botRow?.token_ciphertext
      ? await decryptAes256Gcm(botRow.token_ciphertext, masterSecret)
      : '';
    if (!botToken) {
      return c.json({ ok: false, code: 'BOT_TOKEN_MISSING', error: 'توكن البوت غير مضبوط للتحقق.' }, 400);
    }

    const b = (await c.req.json().catch(() => ({}))) as { initData?: string; maxAgeSeconds?: number };
    const nowMs = getNow();
    const verified = await verifyTelegramInitDataWeb({
      initDataRaw: String(b.initData || ''),
      botToken,
      maxAgeSeconds: Number(b.maxAgeSeconds || maRow.session_ttl_sec || 300),
      nowMs,
    });
    if (!verified.ok) {
      return c.json({ ok: false, code: verified.code, error: verified.error }, 401);
    }

    const replayKey = `${maRow.id}:${verified.replayDigest}`;
    const existing = await c.env.DB.prepare('SELECT token_hash FROM tg_mini_app_sessions WHERE replay_key = ?')
      .bind(replayKey)
      .first<any>();
    if (existing) {
      return c.json(
        { ok: false, code: 'INIT_DATA_REPLAY_BLOCKED', error: 'تم منع إعادة استخدام نفس initData.' },
        409
      );
    }

    const sessionToken = `tgsess_cf_${randomHex(20)}`;
    const tokenHash = await sha256Hex(sessionToken);
    const expiresAtMs = nowMs + 15 * 60_000;
    const assignedRole = 'customer'; // Server assigns role strictly (ignores initDataUnsafe)

    await c.env.DB.prepare(
      `INSERT INTO tg_mini_app_sessions (
        token_hash, mini_app_id, bot_id, telegram_user_id, telegram_username, role, auth_date, replay_key, expires_at_ms, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        tokenHash,
        maRow.id,
        maRow.bot_id,
        verified.user.id,
        verified.user.username || '',
        assignedRole,
        verified.authDate,
        replayKey,
        expiresAtMs,
        nowMs
      )
      .run();

    return c.json({
      ok: true,
      sessionToken,
      expiresAtMs,
      verifiedUser: verified.user,
      assignedRole,
    });
  });

  app.post('/api/telegram/security/kill-all', async (c: Context<{ Bindings: MadarWorkerEnv }>) => {
    const { keyVault, infraStore } = await makeServices(c.env);
    const auth = await authorizeInfraAction({
      c,
      keyVault,
      infraStore,
      requiredRole: 'admin',
      action: 'telegram.edge_kill_all',
      resourceType: 'tg_security_center',
      resourceId: 'global',
    });
    if (!auth.ok) return auth.response;

    const nowMs = getNow();
    const res = await c.env.DB.prepare(
      "UPDATE tg_bots SET status = 'stopped', webhook_enabled = 0, updated_at_ms = ? WHERE status IN ('running', 'configured', 'paused')"
    )
      .bind(nowMs)
      .run();

    return c.json({
      ok: true,
      stoppedBots: Number(res.meta?.changes ?? 0),
    });
  });
}
