import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export type AiProviderId = 'gemini' | 'groq' | 'elevenlabs' | 'cloudflare_ai';

export type ProviderKeyStatus =
  | 'active'
  | 'verifying'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'invalid'
  | 'paused'
  | 'error';

export type EncryptionMode = 'env_master_key' | 'local_file_fallback';

export interface ProviderKeyPublicRecord {
  id: string;
  provider: AiProviderId;
  label: string;
  maskedHint: string;
  status: ProviderKeyStatus;
  enabled: boolean;
  source: 'vault' | 'env_seed';
  usageCount: number;
  cooldownUntilMs: number | null;
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ProviderKeyInternalRecord extends ProviderKeyPublicRecord {
  apiKey: string;
  rotationCursor: number;
}

export interface ProviderKeyEventRecord {
  id: string;
  provider: AiProviderId;
  keyId: string | null;
  maskedHint: string;
  eventType: string;
  httpStatus: number | null;
  message: string;
  createdAtMs: number;
}

export interface ProviderSummaryStats {
  provider: AiProviderId;
  totalCount: number;
  activeCount: number;
  needsReviewCount: number;
  invalidCount: number;
  pausedCount: number;
  connectivityStatus:
    | 'connected'
    | 'degraded'
    | 'unconfigured'
    | 'all_invalid_or_exhausted';
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  recentErrors: ProviderKeyEventRecord[];
}

export interface KeyVaultStoreOptions {
  dataDir?: string;
  now?: () => number;
  masterKey?: string;
  adminPasscodeEnv?: string;
}

const PLACEHOLDER_PATTERNS = [
  /^my_gemini/i,
  /^my_elevenlabs/i,
  /^your[_-]?api[_-]?key/i,
  /^replace[_-]?me/i,
  /^placeholder/i,
  /^changeme/i,
  /^xxx+$/i,
  /^test_?key$/i,
];

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let out = String(input || '');
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
  }
  out = out
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{12,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/\b(?:sk|xi)_[0-9A-Za-z_-]{12,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/(xi-api-key|x-goog-api-key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED_KEY]');
  return out;
}

export function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (clean.length <= 8) {
    return `••••${clean.slice(-2)}`;
  }
  const prefixLen = clean.startsWith('AIza') || clean.startsWith('gsk_') || clean.startsWith('sk_') ? 4 : 3;
  return `${clean.slice(0, prefixLen)}••••${clean.slice(-4)}`;
}

export function validateRawApiKey(
  provider: AiProviderId,
  rawKey: string
): { ok: true; key: string } | { ok: false; error: string } {
  if (typeof rawKey !== 'string') {
    return { ok: false, error: 'المفتاح لازم يكون نص سليم.' };
  }
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return { ok: false, error: 'المفتاح فاضي — من فضلك اكتب المفتاح الأول.' };
  }
  if (/[\s\r\n\t]/.test(trimmed)) {
    return {
      ok: false,
      error: 'المفتاح فيه مسافات أو أسطر فاضية — امسح المسافات وجرّب تاني.',
    };
  }
  if (trimmed.length < 12) {
    return {
      ok: false,
      error: 'المفتاح قصير أوي ومش كامل — تأكد إنك نسخت المفتاح كله صح.',
    };
  }
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      ok: false,
      error: 'ده نص تجريبي أو placeholder مش مفتاح حقيقي.',
    };
  }
  if (provider === 'gemini' && trimmed.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'المفتاح ده شكله مفتاح Groq مش Gemini — ضيفه في قسم Groq.',
    };
  }
  if (provider === 'groq' && trimmed.startsWith('AIza')) {
    return {
      ok: false,
      error: 'المفتاح ده شكله مفتاح Gemini مش Groq — ضيفه في قسم Gemini.',
    };
  }
  if (provider === 'cloudflare_ai') {
    if (trimmed.startsWith('gsk_') || trimmed.startsWith('AIza') || trimmed.startsWith('sk_')) {
      return {
        ok: false,
        error: 'المفتاح ده يخص مزود آخر مش Cloudflare API Token — أضفه في قسمه الصحيح.',
      };
    }
    if (trimmed.length < 32 || !/^[A-Za-z0-9_\-]+$/.test(trimmed)) {
      return {
        ok: false,
        error: 'صيغة Cloudflare API Token غير صالحة (يجب أن يكون 32 حرفاً على الأقل بدون رموز خاصة).',
      };
    }
  }
  return { ok: true, key: trimmed };
}

export class MadarKeyVaultStore {
  public readonly db: DatabaseSync;
  public readonly encryptionMode: EncryptionMode;
  public readonly productionHardened: boolean;
  private readonly aesKey: Buffer;
  private readonly hmacPepper: Buffer;
  private readonly now: () => number;
  private readonly adminPasscodeOverride: string | undefined;
  private readonly rateBuckets = new Map<string, { count: number; windowStartMs: number }>();

  constructor(options: KeyVaultStoreOptions = {}) {
    const dataDir = options.dataDir ?? path.resolve(process.cwd(), '.madar-data');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.now = options.now ?? (() => Date.now());
    this.adminPasscodeOverride = options.adminPasscodeEnv ?? process.env.MADAR_ADMIN_PASSCODE?.trim();

    const envMaster = (options.masterKey ?? process.env.MADAR_KEYS_MASTER_KEY ?? '').trim();
    if (envMaster.length >= 16) {
      this.encryptionMode = 'env_master_key';
      this.productionHardened = true;
      this.aesKey = crypto
        .createHmac('sha256', 'madar-key-vault-aes-v1')
        .update(envMaster)
        .digest();
      this.hmacPepper = crypto
        .createHmac('sha256', 'madar-key-vault-hmac-v1')
        .update(envMaster)
        .digest();
    } else {
      this.encryptionMode = 'local_file_fallback';
      this.productionHardened = false;
      const keyFilePath = path.join(dataDir, '.madar_vault_key');
      let fileSecret = '';
      if (fs.existsSync(keyFilePath)) {
        fileSecret = fs.readFileSync(keyFilePath, 'utf8').trim();
      }
      if (!fileSecret || fileSecret.length < 32) {
        fileSecret = crypto.randomBytes(32).toString('hex');
        fs.writeFileSync(keyFilePath, fileSecret, { mode: 0o600 });
      }
      this.aesKey = crypto
        .createHmac('sha256', 'madar-key-vault-aes-local-v1')
        .update(fileSecret)
        .digest();
      this.hmacPepper = crypto
        .createHmac('sha256', 'madar-key-vault-hmac-local-v1')
        .update(fileSecret)
        .digest();
    }

    const dbPath = path.join(dataDir, 'madar_keys_vault.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.runMigrations();
  }

  private runMigrations(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at_ms INTEGER NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations')
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    const migrations: Array<{ version: number; name: string; sql: string }> = [
      {
        version: 1,
        name: 'create_provider_keys_and_events',
        sql: `
          CREATE TABLE IF NOT EXISTS provider_keys (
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
          CREATE INDEX IF NOT EXISTS idx_provider_keys_provider_status
            ON provider_keys(provider, enabled, status, rotation_cursor);

          CREATE TABLE IF NOT EXISTS provider_key_events (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq', 'elevenlabs')),
            key_id TEXT,
            masked_hint TEXT NOT NULL,
            event_type TEXT NOT NULL,
            http_status INTEGER,
            message TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_provider_key_events_provider_time
            ON provider_key_events(provider, created_at_ms DESC);
        `,
      },
      {
        version: 2,
        name: 'create_suppressed_env_and_admin_auth',
        sql: `
          CREATE TABLE IF NOT EXISTS suppressed_env_keys (
            provider TEXT NOT NULL,
            key_hmac TEXT NOT NULL,
            suppressed_at_ms INTEGER NOT NULL,
            PRIMARY KEY (provider, key_hmac)
          );

          CREATE TABLE IF NOT EXISTS admin_auth_credentials (
            id TEXT PRIMARY KEY,
            passcode_hash TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
          );

          CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash TEXT PRIMARY KEY,
            created_at_ms INTEGER NOT NULL,
            expires_at_ms INTEGER NOT NULL,
            revoked_at_ms INTEGER
          );
        `,
      },
      {
        version: 3,
        name: 'create_provider_rotation_state',
        sql: `
          CREATE TABLE IF NOT EXISTS provider_rotation_state (
            provider TEXT PRIMARY KEY CHECK(provider IN ('gemini', 'groq', 'elevenlabs')),
            next_sequence INTEGER NOT NULL DEFAULT 1,
            total_rotations INTEGER NOT NULL DEFAULT 0,
            active_key_id TEXT,
            updated_at_ms INTEGER NOT NULL
          );
        `,
      },
      {
        version: 4,
        name: 'expand_provider_checks_for_cloudflare_ai',
        sql: `
          CREATE TABLE IF NOT EXISTS provider_keys_v4 (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq', 'elevenlabs', 'cloudflare_ai')),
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
          INSERT OR IGNORE INTO provider_keys_v4
          SELECT id, provider, label, masked_hint, key_hmac, encrypted_payload, status, enabled, source,
                 usage_count, rotation_cursor, cooldown_until_ms, last_verified_at_ms, last_used_at_ms,
                 last_http_status, last_error, created_at_ms, updated_at_ms
          FROM provider_keys;
          DROP TABLE IF EXISTS provider_keys;
          ALTER TABLE provider_keys_v4 RENAME TO provider_keys;
          CREATE INDEX IF NOT EXISTS idx_provider_keys_provider_status
            ON provider_keys(provider, enabled, status, rotation_cursor);

          CREATE TABLE IF NOT EXISTS provider_key_events_v4 (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq', 'elevenlabs', 'cloudflare_ai')),
            key_id TEXT,
            masked_hint TEXT NOT NULL,
            event_type TEXT NOT NULL,
            http_status INTEGER,
            message TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL
          );
          INSERT OR IGNORE INTO provider_key_events_v4
          SELECT id, provider, key_id, masked_hint, event_type, http_status, message, created_at_ms
          FROM provider_key_events;
          DROP TABLE IF EXISTS provider_key_events;
          ALTER TABLE provider_key_events_v4 RENAME TO provider_key_events;
          CREATE INDEX IF NOT EXISTS idx_provider_key_events_provider_time
            ON provider_key_events(provider, created_at_ms DESC);

          CREATE TABLE IF NOT EXISTS provider_rotation_state_v4 (
            provider TEXT PRIMARY KEY CHECK(provider IN ('gemini', 'groq', 'elevenlabs', 'cloudflare_ai')),
            next_sequence INTEGER NOT NULL DEFAULT 1,
            total_rotations INTEGER NOT NULL DEFAULT 0,
            active_key_id TEXT,
            updated_at_ms INTEGER NOT NULL
          );
          INSERT OR IGNORE INTO provider_rotation_state_v4
          SELECT provider, next_sequence, total_rotations, active_key_id, updated_at_ms
          FROM provider_rotation_state;
          DROP TABLE IF EXISTS provider_rotation_state;
          ALTER TABLE provider_rotation_state_v4 RENAME TO provider_rotation_state;
        `,
      },
    ];

    for (const m of migrations) {
      if (applied.has(m.version)) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(m.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at_ms) VALUES (?, ?, ?)')
          .run(m.version, m.name, this.now());
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  public getAppliedMigrations(): Array<{ version: number; name: string; appliedAtMs: number }> {
    const rows = this.db
      .prepare('SELECT version, name, applied_at_ms FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string; applied_at_ms: number }>;
    return rows.map((r) => ({
      version: r.version,
      name: r.name,
      appliedAtMs: r.applied_at_ms,
    }));
  }

  private encryptKey(rawKey: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.aesKey, iv);
    const ct = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ct: ct.toString('base64'),
    });
  }

  private decryptKey(payloadJson: string): string {
    const parsed = JSON.parse(payloadJson) as { v: number; iv: string; tag: string; ct: string };
    const iv = Buffer.from(parsed.iv, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    const ct = Buffer.from(parsed.ct, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.aesKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  }

  private computeKeyHmac(provider: AiProviderId, rawKey: string): string {
    return crypto
      .createHmac('sha256', this.hmacPepper)
      .update(`${provider}:${rawKey}`)
      .digest('hex');
  }

  public getAllKnownSecrets(): string[] {
    const rows = this.db
      .prepare('SELECT encrypted_payload FROM provider_keys')
      .all() as Array<{ encrypted_payload: string }>;
    const secrets: string[] = [];
    for (const row of rows) {
      try {
        secrets.push(this.decryptKey(row.encrypted_payload));
      } catch {
        // Ignore undecryptable row if master key changed
      }
    }
    return secrets;
  }

  public logEvent(params: {
    provider: AiProviderId;
    keyId: string | null;
    maskedHint: string;
    eventType: string;
    httpStatus?: number | null;
    message: string;
  }): void {
    const sanitized = redactSecrets(params.message, this.getAllKnownSecrets()).slice(0, 500);
    this.db
      .prepare(
        `INSERT INTO provider_key_events (
          id, provider, key_id, masked_hint, event_type, http_status, message, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `kev_${crypto.randomUUID().slice(0, 14)}`,
        params.provider,
        params.keyId,
        params.maskedHint,
        params.eventType,
        params.httpStatus ?? null,
        sanitized,
        this.now()
      );

    // Keep latest 120 events per provider
    this.db
      .prepare(
        `DELETE FROM provider_key_events
         WHERE provider = ?
           AND id NOT IN (
             SELECT id FROM provider_key_events
             WHERE provider = ?
             ORDER BY created_at_ms DESC
             LIMIT 120
           )`
      )
      .run(params.provider, params.provider);
  }

  private mapPublicRow(row: {
    id: string;
    provider: AiProviderId;
    label: string;
    masked_hint: string;
    status: ProviderKeyStatus;
    enabled: number;
    source: 'vault' | 'env_seed';
    usage_count: number;
    cooldown_until_ms: number | null;
    last_verified_at_ms: number | null;
    last_used_at_ms: number | null;
    last_http_status: number | null;
    last_error: string | null;
    created_at_ms: number;
    updated_at_ms: number;
  }): ProviderKeyPublicRecord {
    return {
      id: row.id,
      provider: row.provider,
      label: row.label,
      maskedHint: row.masked_hint,
      status: row.status,
      enabled: row.enabled === 1,
      source: row.source,
      usageCount: row.usage_count,
      cooldownUntilMs: row.cooldown_until_ms,
      lastVerifiedAtMs: row.last_verified_at_ms,
      lastUsedAtMs: row.last_used_at_ms,
      lastHttpStatus: row.last_http_status,
      lastError: row.last_error,
      createdAtMs: row.created_at_ms,
      updatedAtMs: row.updated_at_ms,
    };
  }

  public addKey(params: {
    provider: AiProviderId;
    apiKey: string;
    label?: string;
    source?: 'vault' | 'env_seed';
    initialStatus?: ProviderKeyStatus;
  }):
    | { ok: true; record: ProviderKeyPublicRecord }
    | { ok: false; status: number; code: string; error: string } {
    const validated = validateRawApiKey(params.provider, params.apiKey);
    if (!validated.ok) {
      return { ok: false, status: 400, code: 'INVALID_KEY_FORMAT', error: validated.error };
    }
    const cleanKey = validated.key;
    const keyHmac = this.computeKeyHmac(params.provider, cleanKey);

    const existing = this.db
      .prepare('SELECT id FROM provider_keys WHERE provider = ? AND key_hmac = ?')
      .get(params.provider, keyHmac) as { id: string } | undefined;
    if (existing) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_KEY',
        error: 'المفتاح ده متسجل فعلاً في نفس الخدمة قبل كده.',
      };
    }

    // Clear suppression if manually re-added from UI
    if ((params.source ?? 'vault') === 'vault') {
      this.db
        .prepare('DELETE FROM suppressed_env_keys WHERE provider = ? AND key_hmac = ?')
        .run(params.provider, keyHmac);
    }

    const nowMs = this.now();
    const id = `key_${params.provider}_${crypto.randomUUID().slice(0, 12)}`;
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM provider_keys WHERE provider = ?')
      .get(params.provider) as { cnt: number };
    const providerLabel =
      params.provider === 'gemini'
        ? 'Gemini'
        : params.provider === 'groq'
          ? 'Groq'
          : params.provider === 'cloudflare_ai'
            ? 'Cloudflare AI'
            : 'ElevenLabs';
    const defaultLabel = `مفتاح ${providerLabel} #${countRow.cnt + 1}`;
    const label = (params.label || '').trim().slice(0, 80) || defaultLabel;
    const maskedHint = maskApiKey(cleanKey);
    const encryptedPayload = this.encryptKey(cleanKey);
    const status: ProviderKeyStatus = params.initialStatus ?? 'active';

    this.db
      .prepare(
        `INSERT INTO provider_keys (
          id, provider, label, masked_hint, key_hmac, encrypted_payload,
          status, enabled, source, usage_count, rotation_cursor, cooldown_until_ms,
          last_verified_at_ms, last_used_at_ms, last_http_status, last_error,
          created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 0, NULL, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        params.provider,
        label,
        maskedHint,
        keyHmac,
        encryptedPayload,
        status,
        params.source ?? 'vault',
        nowMs,
        nowMs
      );

    this.logEvent({
      provider: params.provider,
      keyId: id,
      maskedHint,
      eventType: 'key_added',
      message: `تمت إضافة المفتاح (${label}) وتشفيره في الخزنة.`,
    });

    const inserted = this.getPublicKey(params.provider, id)!;
    return { ok: true, record: inserted };
  }

  public syncLegacyEnvKeys(env: Record<string, string | undefined> = process.env): number {
    const collectProviderEnvKeys = (provider: AiProviderId): Array<{ key: string; label: string }> => {
      const prefix =
        provider === 'gemini'
          ? 'GEMINI_API_KEY'
          : provider === 'groq'
            ? 'GROQ_API_KEY'
            : provider === 'cloudflare_ai'
              ? 'CLOUDFLARE_API_TOKEN'
              : 'ELEVENLABS_API_KEY';
      const bulkName = `${prefix}S`;

      const collected: Array<{ key: string; label: string }> = [];
      const seen = new Set<string>();
      const pushIfValid = (raw: string | undefined, label: string) => {
        const clean = (raw || '').trim();
        if (!clean || seen.has(clean)) return;
        const v = validateRawApiKey(provider, clean);
        if (!v.ok) return;
        seen.add(v.key);
        collected.push({ key: v.key, label });
      };

      pushIfValid(env[prefix], `${prefix} (بيئة)`);

      // Scan ALL numbered env keys dynamically (no 11-slot ceiling!)
      const numberedNames = Object.keys(env)
        .filter((k) => new RegExp(`^${prefix}_\\d+$`).test(k))
        .sort((a, b) => Number(a.split('_').pop()) - Number(b.split('_').pop()));
      for (const name of numberedNames) {
        pushIfValid(env[name], `${name} (بيئة)`);
      }

      const bulkRaw = (env[bulkName] || '')
        .split(/[\n,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      bulkRaw.forEach((val, idx) => pushIfValid(val, `${bulkName} #${idx + 1}`));

      return collected;
    };

    let added = 0;
    const providers: AiProviderId[] = ['gemini', 'groq', 'elevenlabs', 'cloudflare_ai'];
    for (const provider of providers) {
      const candidates = collectProviderEnvKeys(provider);
      for (const item of candidates) {
        const keyHmac = this.computeKeyHmac(provider, item.key);
        const suppressed = this.db
          .prepare('SELECT 1 FROM suppressed_env_keys WHERE provider = ? AND key_hmac = ?')
          .get(provider, keyHmac);
        if (suppressed) continue;

        const res = this.addKey({
          provider,
          apiKey: item.key,
          label: item.label,
          source: 'env_seed',
          initialStatus: 'active',
        });
        if (res.ok) added += 1;
      }
    }
    return added;
  }

  public refreshCooldowns(provider?: AiProviderId): void {
    const nowMs = this.now();
    if (provider) {
      this.db
        .prepare(
          `UPDATE provider_keys
           SET status = 'active', cooldown_until_ms = NULL, updated_at_ms = ?
           WHERE provider = ?
             AND enabled = 1
             AND status IN ('rate_limited', 'quota_exceeded', 'error')
             AND cooldown_until_ms IS NOT NULL
             AND cooldown_until_ms <= ?`
        )
        .run(nowMs, provider, nowMs);
    } else {
      this.db
        .prepare(
          `UPDATE provider_keys
           SET status = 'active', cooldown_until_ms = NULL, updated_at_ms = ?
           WHERE enabled = 1
             AND status IN ('rate_limited', 'quota_exceeded', 'error')
             AND cooldown_until_ms IS NOT NULL
             AND cooldown_until_ms <= ?`
        )
        .run(nowMs, nowMs);
    }
  }

  public getPublicKey(provider: AiProviderId, keyId: string): ProviderKeyPublicRecord | null {
    this.refreshCooldowns(provider);
    const row = this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, status, enabled, source, usage_count,
                cooldown_until_ms, last_verified_at_ms, last_used_at_ms, last_http_status,
                last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? AND id = ?`
      )
      .get(provider, keyId) as any;
    return row ? this.mapPublicRow(row) : null;
  }

  public listPublicKeys(provider: AiProviderId): ProviderKeyPublicRecord[] {
    this.refreshCooldowns(provider);
    const rows = this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, status, enabled, source, usage_count,
                cooldown_until_ms, last_verified_at_ms, last_used_at_ms, last_http_status,
                last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? ORDER BY created_at_ms ASC`
      )
      .all(provider) as any[];
    return rows.map((r) => this.mapPublicRow(r));
  }

  public getInternalKey(provider: AiProviderId, keyId: string): ProviderKeyInternalRecord | null {
    this.refreshCooldowns(provider);
    const row = this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, encrypted_payload, status, enabled, source,
                usage_count, rotation_cursor, cooldown_until_ms, last_verified_at_ms,
                last_used_at_ms, last_http_status, last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? AND id = ?`
      )
      .get(provider, keyId) as any;
    if (!row) return null;
    try {
      const apiKey = this.decryptKey(row.encrypted_payload);
      return {
        ...this.mapPublicRow(row),
        apiKey,
        rotationCursor: Number(row.rotation_cursor || 0),
      };
    } catch {
      this.markKeyState({
        provider,
        keyId,
        status: 'error',
        lastError: 'تعذر فك تشفير المفتاح بالمفتاح الرئيسي الحالي.',
      });
      return null;
    }
  }

  public listInternalSelectableKeys(provider: AiProviderId): ProviderKeyInternalRecord[] {
    this.refreshCooldowns(provider);
    const rows = this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, encrypted_payload, status, enabled, source,
                usage_count, rotation_cursor, cooldown_until_ms, last_verified_at_ms,
                last_used_at_ms, last_http_status, last_error, created_at_ms, updated_at_ms
         FROM provider_keys
         WHERE provider = ?
           AND enabled = 1
           AND status = 'active'
         ORDER BY rotation_cursor ASC, created_at_ms ASC`
      )
      .all(provider) as any[];

    const result: ProviderKeyInternalRecord[] = [];
    for (const row of rows) {
      try {
        const apiKey = this.decryptKey(row.encrypted_payload);
        result.push({
          ...this.mapPublicRow(row),
          apiKey,
          rotationCursor: Number(row.rotation_cursor || 0),
        });
      } catch {
        this.markKeyState({
          provider,
          keyId: row.id,
          status: 'error',
          lastError: 'فشل فك تشفير المفتاح — راجع MADAR_KEYS_MASTER_KEY.',
        });
      }
    }
    return result;
  }

  public updateKeyMetadata(params: {
    provider: AiProviderId;
    keyId: string;
    label?: string;
    enabled?: boolean;
  }): ProviderKeyPublicRecord | null {
    const existing = this.getPublicKey(params.provider, params.keyId);
    if (!existing) return null;

    const nowMs = this.now();
    const nextLabel =
      typeof params.label === 'string' && params.label.trim()
        ? params.label.trim().slice(0, 80)
        : existing.label;

    const nextEnabled = typeof params.enabled === 'boolean' ? params.enabled : existing.enabled;
    let nextStatus = existing.status;
    let cooldown = existing.cooldownUntilMs;

    if (typeof params.enabled === 'boolean') {
      if (!nextEnabled) {
        nextStatus = 'paused';
      } else if (existing.status === 'paused' || existing.status === 'error' || existing.status === 'rate_limited' || existing.status === 'quota_exceeded') {
        nextStatus = 'active';
        cooldown = null;
      } else if (existing.status === 'invalid') {
        // Allow user to re-enable for re-test if they explicitly turned it back on
        nextStatus = 'active';
        cooldown = null;
      }
    }

    this.db
      .prepare(
        `UPDATE provider_keys
         SET label = ?, enabled = ?, status = ?, cooldown_until_ms = ?, updated_at_ms = ?
         WHERE provider = ? AND id = ?`
      )
      .run(nextLabel, nextEnabled ? 1 : 0, nextStatus, cooldown, nowMs, params.provider, params.keyId);

    this.logEvent({
      provider: params.provider,
      keyId: params.keyId,
      maskedHint: existing.maskedHint,
      eventType: typeof params.enabled === 'boolean' ? (nextEnabled ? 'key_enabled' : 'key_paused') : 'key_renamed',
      message:
        typeof params.enabled === 'boolean'
          ? nextEnabled
            ? `تم تفعيل المفتاح "${nextLabel}".`
            : `تم إيقاف المفتاح "${nextLabel}" مؤقتاً.`
          : `تم تعديل اسم المفتاح إلى "${nextLabel}".`,
    });

    return this.getPublicKey(params.provider, params.keyId);
  }

  public deleteKey(provider: AiProviderId, keyId: string): boolean {
    const row = this.db
      .prepare('SELECT id, label, masked_hint, key_hmac, source FROM provider_keys WHERE provider = ? AND id = ?')
      .get(provider, keyId) as
      | { id: string; label: string; masked_hint: string; key_hmac: string; source: 'vault' | 'env_seed' }
      | undefined;
    if (!row) return false;

    if (row.source === 'env_seed') {
      this.db
        .prepare(
          'INSERT OR REPLACE INTO suppressed_env_keys (provider, key_hmac, suppressed_at_ms) VALUES (?, ?, ?)'
        )
        .run(provider, row.key_hmac, this.now());
    }

    const res = this.db
      .prepare('DELETE FROM provider_keys WHERE provider = ? AND id = ?')
      .run(provider, keyId);
    if (Number(res.changes) > 0) {
      this.logEvent({
        provider,
        keyId,
        maskedHint: row.masked_hint,
        eventType: 'key_deleted',
        message: `تم حذف المفتاح "${row.label}" من الخزنة.`,
      });
      return true;
    }
    return false;
  }

  public markKeyCursorUsed(provider: AiProviderId, keyId: string): void {
    const nowMs = this.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO provider_rotation_state (provider, next_sequence, total_rotations, active_key_id, updated_at_ms)
           VALUES (?, 1, 0, ?, ?)
           ON CONFLICT(provider) DO UPDATE SET
             next_sequence = next_sequence + 1,
             active_key_id = excluded.active_key_id,
             updated_at_ms = excluded.updated_at_ms`
        )
        .run(provider, keyId, nowMs);
      const seqRow = this.db
        .prepare('SELECT next_sequence FROM provider_rotation_state WHERE provider = ?')
        .get(provider) as { next_sequence: number };
      this.db
        .prepare(
          `UPDATE provider_keys
           SET rotation_cursor = ?, updated_at_ms = ?
           WHERE provider = ? AND id = ?`
        )
        .run(seqRow.next_sequence, nowMs, provider, keyId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public incrementTotalRotations(provider: AiProviderId, activeKeyId?: string | null): number {
    const nowMs = this.now();
    this.db
      .prepare(
        `INSERT INTO provider_rotation_state (provider, next_sequence, total_rotations, active_key_id, updated_at_ms)
         VALUES (?, 1, 1, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           total_rotations = total_rotations + 1,
           active_key_id = COALESCE(excluded.active_key_id, provider_rotation_state.active_key_id),
           updated_at_ms = excluded.updated_at_ms`
      )
      .run(provider, activeKeyId ?? null, nowMs);
    const row = this.db
      .prepare('SELECT total_rotations FROM provider_rotation_state WHERE provider = ?')
      .get(provider) as { total_rotations: number } | undefined;
    return row?.total_rotations ?? 0;
  }

  public getRotationState(provider: AiProviderId): { totalRotations: number; activeKeyId: string | null } {
    const row = this.db
      .prepare('SELECT total_rotations, active_key_id FROM provider_rotation_state WHERE provider = ?')
      .get(provider) as { total_rotations: number; active_key_id: string | null } | undefined;
    return {
      totalRotations: row?.total_rotations ?? 0,
      activeKeyId: row?.active_key_id ?? null,
    };
  }

  public markKeySuccess(params: {
    provider: AiProviderId;
    keyId: string;
    verified?: boolean;
    used?: boolean;
    httpStatus?: number | null;
  }): void {
    const nowMs = this.now();
    const existing = this.getPublicKey(params.provider, params.keyId);
    if (!existing) return;

    this.db
      .prepare(
        `UPDATE provider_keys
         SET status = CASE WHEN enabled = 1 THEN 'active' ELSE 'paused' END,
             cooldown_until_ms = NULL,
             last_error = NULL,
             last_http_status = COALESCE(?, last_http_status),
             usage_count = usage_count + ?,
             last_used_at_ms = CASE WHEN ? = 1 THEN ? ELSE last_used_at_ms END,
             last_verified_at_ms = CASE WHEN ? = 1 THEN ? ELSE last_verified_at_ms END,
             updated_at_ms = ?
         WHERE provider = ? AND id = ?`
      )
      .run(
        params.httpStatus ?? 200,
        params.used ? 1 : 0,
        params.used ? 1 : 0,
        nowMs,
        params.verified ? 1 : 0,
        nowMs,
        nowMs,
        params.provider,
        params.keyId
      );
  }

  public markKeyState(params: {
    provider: AiProviderId;
    keyId: string;
    status: ProviderKeyStatus;
    httpStatus?: number | null;
    lastError?: string | null;
    cooldownUntilMs?: number | null;
    verifiedAtNow?: boolean;
    logEventType?: string;
  }): void {
    const nowMs = this.now();
    const existing = this.getPublicKey(params.provider, params.keyId);
    if (!existing) return;

    const cleanErr = params.lastError
      ? redactSecrets(params.lastError, this.getAllKnownSecrets()).slice(0, 400)
      : null;

    this.db
      .prepare(
        `UPDATE provider_keys
         SET status = ?,
             last_http_status = ?,
             last_error = ?,
             cooldown_until_ms = ?,
             last_verified_at_ms = CASE WHEN ? = 1 THEN ? ELSE last_verified_at_ms END,
             updated_at_ms = ?
         WHERE provider = ? AND id = ?`
      )
      .run(
        params.status,
        params.httpStatus ?? null,
        cleanErr,
        params.cooldownUntilMs ?? null,
        params.verifiedAtNow ? 1 : 0,
        nowMs,
        nowMs,
        params.provider,
        params.keyId
      );

    if (params.logEventType && cleanErr) {
      this.logEvent({
        provider: params.provider,
        keyId: params.keyId,
        maskedHint: existing.maskedHint,
        eventType: params.logEventType,
        httpStatus: params.httpStatus ?? null,
        message: cleanErr,
      });
    }
  }

  public listProviderEvents(provider: AiProviderId, limit = 25): ProviderKeyEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, provider, key_id, masked_hint, event_type, http_status, message, created_at_ms
         FROM provider_key_events
         WHERE provider = ?
         ORDER BY created_at_ms DESC
         LIMIT ?`
      )
      .all(provider, limit) as any[];
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      keyId: r.key_id,
      maskedHint: r.masked_hint,
      eventType: r.event_type,
      httpStatus: r.http_status,
      message: r.message,
      createdAtMs: r.created_at_ms,
    }));
  }

  public getProviderSummary(provider: AiProviderId): ProviderSummaryStats {
    const keys = this.listPublicKeys(provider);
    const activeCount = keys.filter((k) => k.enabled && k.status === 'active').length;
    const invalidCount = keys.filter((k) => k.status === 'invalid').length;
    const pausedCount = keys.filter((k) => !k.enabled || k.status === 'paused').length;
    const needsReviewCount = keys.filter(
      (k) => k.status === 'quota_exceeded' || k.status === 'rate_limited' || k.status === 'error'
    ).length;

    const connectivityStatus: ProviderSummaryStats['connectivityStatus'] =
      keys.length === 0
        ? 'unconfigured'
        : activeCount > 0 && needsReviewCount === 0 && invalidCount === 0
          ? 'connected'
          : activeCount > 0
            ? 'degraded'
            : 'all_invalid_or_exhausted';

    const lastVerifiedAtMs = keys.reduce<number | null>(
      (max, k) => (k.lastVerifiedAtMs && (!max || k.lastVerifiedAtMs > max) ? k.lastVerifiedAtMs : max),
      null
    );
    const lastUsedAtMs = keys.reduce<number | null>(
      (max, k) => (k.lastUsedAtMs && (!max || k.lastUsedAtMs > max) ? k.lastUsedAtMs : max),
      null
    );

    return {
      provider,
      totalCount: keys.length,
      activeCount,
      needsReviewCount,
      invalidCount,
      pausedCount,
      connectivityStatus,
      lastVerifiedAtMs,
      lastUsedAtMs,
      recentErrors: this.listProviderEvents(provider, 20),
    };
  }

  // --- Admin Auth for Key Vault Protection ---
  private hashPasscode(passcode: string, saltHex?: string): string {
    const salt = saltHex || crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
    return `${salt}:${derived}`;
  }

  private verifyPasscodeHash(passcode: string, storedHash: string): boolean {
    const [salt, expectedHex] = storedHash.split(':');
    if (!salt || !expectedHex) return false;
    const actual = crypto.scryptSync(passcode, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }

  private checkAdminRateLimit(clientKey: string): boolean {
    const nowMs = this.now();
    const bucket = this.rateBuckets.get(clientKey);
    if (!bucket || nowMs - bucket.windowStartMs > 60_000) {
      this.rateBuckets.set(clientKey, { count: 1, windowStartMs: nowMs });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= 12;
  }

  public isAdminConfigured(): boolean {
    if (this.adminPasscodeOverride && this.adminPasscodeOverride.length >= 4) {
      return true;
    }
    const row = this.db
      .prepare('SELECT id FROM admin_auth_credentials WHERE id = ?')
      .get('primary_admin');
    return Boolean(row);
  }

  public getAdminAuthMode(): 'env_passcode' | 'local_passcode' | 'needs_setup' {
    if (this.adminPasscodeOverride && this.adminPasscodeOverride.length >= 4) {
      return 'env_passcode';
    }
    const row = this.db
      .prepare('SELECT id FROM admin_auth_credentials WHERE id = ?')
      .get('primary_admin');
    return row ? 'local_passcode' : 'needs_setup';
  }

  public setupAdminPasscode(passcode: string):
    | { ok: true; token: string; expiresAtMs: number }
    | { ok: false; status: number; error: string } {
    const clean = (passcode || '').trim();
    if (clean.length < 6) {
      return {
        ok: false,
        status: 400,
        error: 'كلمة مرور الخزنة لازم تكون 6 حروف أو أرقام على الأقل.',
      };
    }
    if (this.isAdminConfigured()) {
      return {
        ok: false,
        status: 409,
        error: 'الخزنة متأمّنة بكلمة مرور بالفعل — سجل الدخول بدل الإعداد.',
      };
    }
    const nowMs = this.now();
    const hash = this.hashPasscode(clean);
    this.db
      .prepare(
        'INSERT INTO admin_auth_credentials (id, passcode_hash, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?)'
      )
      .run('primary_admin', hash, nowMs, nowMs);

    const session = this.issueAdminSession();
    return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
  }

  public loginAdmin(passcode: string, clientKey = 'admin'):
    | { ok: true; token: string; expiresAtMs: number }
    | { ok: false; status: number; error: string } {
    if (!this.checkAdminRateLimit(clientKey)) {
      return {
        ok: false,
        status: 429,
        error: 'عملت محاولات دخول كتير أوي في دقيقة واحدة — استنى دقيقة وحاول تاني.',
      };
    }
    const clean = (passcode || '').trim();
    if (!clean) {
      return { ok: false, status: 400, error: 'اكتب كلمة مرور الخزنة الأول.' };
    }

    if (this.adminPasscodeOverride && this.adminPasscodeOverride.length >= 4) {
      const a = Buffer.from(clean);
      const b = Buffer.from(this.adminPasscodeOverride);
      const match = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!match) {
        return { ok: false, status: 401, error: 'كلمة مرور الخزنة مش صح.' };
      }
      const session = this.issueAdminSession();
      return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
    }

    const row = this.db
      .prepare('SELECT passcode_hash FROM admin_auth_credentials WHERE id = ?')
      .get('primary_admin') as { passcode_hash: string } | undefined;
    if (!row) {
      return {
        ok: false,
        status: 412,
        error: 'الخزنة لسه متعملهاش كلمة مرور — أنشئ كلمة المرور الأول.',
      };
    }
    if (!this.verifyPasscodeHash(clean, row.passcode_hash)) {
      return { ok: false, status: 401, error: 'كلمة مرور الخزنة مش صح.' };
    }
    const session = this.issueAdminSession();
    return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
  }

  private issueAdminSession(): { token: string; expiresAtMs: number } {
    const nowMs = this.now();
    const token = `mdr_adm_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = crypto
      .createHmac('sha256', this.hmacPepper)
      .update(token)
      .digest('hex');
    const expiresAtMs = nowMs + 12 * 60 * 60 * 1000;
    this.db
      .prepare(
        'INSERT INTO admin_sessions (token_hash, created_at_ms, expires_at_ms, revoked_at_ms) VALUES (?, ?, ?, NULL)'
      )
      .run(tokenHash, nowMs, expiresAtMs);
    return { token, expiresAtMs };
  }

  public verifyAdminToken(rawToken: string): boolean {
    const clean = (rawToken || '').trim();
    if (!clean) return false;
    const tokenHash = crypto
      .createHmac('sha256', this.hmacPepper)
      .update(clean)
      .digest('hex');
    const row = this.db
      .prepare('SELECT expires_at_ms, revoked_at_ms FROM admin_sessions WHERE token_hash = ?')
      .get(tokenHash) as { expires_at_ms: number; revoked_at_ms: number | null } | undefined;
    if (!row || row.revoked_at_ms !== null) return false;
    return row.expires_at_ms > this.now();
  }

  public revokeAdminToken(rawToken: string): void {
    const clean = (rawToken || '').trim();
    if (!clean) return;
    const tokenHash = crypto
      .createHmac('sha256', this.hmacPepper)
      .update(clean)
      .digest('hex');
    this.db
      .prepare('UPDATE admin_sessions SET revoked_at_ms = ? WHERE token_hash = ?')
      .run(this.now(), tokenHash);
  }

  public close(): void {
    this.db.close();
  }
}
