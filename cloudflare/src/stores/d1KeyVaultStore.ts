import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  hashPasscodePbkdf2,
  hmacSha256Hex,
  maskApiKey,
  randomHex,
  redactSecrets,
  sha256Hex,
  timingSafeEqualStr,
  validateRawApiKey,
  verifyPasscodePbkdf2,
} from '../cryptoWeb.ts';
import type {
  AiProviderId,
  MadarWorkerEnv,
  ProviderKeyEventRecord,
  ProviderKeyInternalRecord,
  ProviderKeyPublicRecord,
  ProviderKeyStatus,
  ProviderSummaryStats,
} from '../types.ts';

const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export class D1KeyVaultStore {
  public readonly encryptionMode = 'aes-256-gcm' as const;
  public readonly productionHardened: boolean;
  private readonly db: D1Database;
  private readonly env: MadarWorkerEnv;
  private readonly masterKey: string;
  private readonly hmacPepper: string;
  private readonly adminPasscodeOverride: string | null;
  private readonly now: () => number;
  private readonly rateBuckets = new Map<string, { count: number; windowStartMs: number }>();

  constructor(env: MadarWorkerEnv, options: { now?: () => number } = {}) {
    this.db = env.DB;
    this.env = env;
    this.now = options.now ?? (() => Date.now());

    const explicitMaster =
      typeof env.MADAR_KEYS_MASTER_KEY === 'string' ? env.MADAR_KEYS_MASTER_KEY.trim() : '';
    const explicitPepper =
      typeof env.MADAR_PAIRING_PEPPER === 'string' ? env.MADAR_PAIRING_PEPPER.trim() : '';

    this.productionHardened = explicitMaster.length >= 16;
    this.masterKey = explicitMaster || 'madar-dev-local-vault-key-change-in-production';
    this.hmacPepper = explicitPepper || this.masterKey;

    const envPasscode =
      typeof env.MADAR_ADMIN_PASSCODE === 'string' ? env.MADAR_ADMIN_PASSCODE.trim() : '';
    this.adminPasscodeOverride = envPasscode.length >= 4 ? envPasscode : null;
  }

  private async computeKeyHmac(provider: AiProviderId, rawKey: string): Promise<string> {
    return hmacSha256Hex(this.hmacPepper, `${provider}:${rawKey}`);
  }

  public async getAllKnownSecrets(): Promise<string[]> {
    const res = await this.db
      .prepare('SELECT encrypted_payload FROM provider_keys')
      .all<{ encrypted_payload: string }>();
    const secrets: string[] = [];
    for (const row of res.results ?? []) {
      try {
        secrets.push(await decryptAes256Gcm(row.encrypted_payload, this.masterKey));
      } catch {
        // Ignore undecryptable row if master key changed
      }
    }
    return secrets;
  }

  public async logEvent(params: {
    provider: AiProviderId;
    keyId: string | null;
    maskedHint: string;
    eventType: string;
    httpStatus?: number | null;
    message: string;
  }): Promise<void> {
    const knownSecrets = await this.getAllKnownSecrets();
    const sanitized = redactSecrets(params.message, knownSecrets).slice(0, 500);
    await this.db
      .prepare(
        `INSERT INTO provider_key_events (
          id, provider, key_id, masked_hint, event_type, http_status, message, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        `kev_${randomHex(7)}`,
        params.provider,
        params.keyId,
        params.maskedHint,
        params.eventType,
        params.httpStatus ?? null,
        sanitized,
        this.now()
      )
      .run();

    await this.db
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
      .bind(params.provider, params.provider)
      .run();
  }

  private mapPublicRow(row: any): ProviderKeyPublicRecord {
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

  public async addKey(params: {
    provider: AiProviderId;
    apiKey: string;
    label?: string;
    source?: 'vault' | 'env_seed';
    initialStatus?: ProviderKeyStatus;
  }): Promise<
    | { ok: true; record: ProviderKeyPublicRecord }
    | { ok: false; status: number; code: string; error: string }
  > {
    const validated = validateRawApiKey(params.provider, params.apiKey);
    if (!validated.ok) {
      return { ok: false, status: 400, code: 'INVALID_KEY_FORMAT', error: validated.error };
    }
    const cleanKey = validated.key;
    const keyHmac = await this.computeKeyHmac(params.provider, cleanKey);

    const existing = await this.db
      .prepare('SELECT id FROM provider_keys WHERE provider = ? AND key_hmac = ?')
      .bind(params.provider, keyHmac)
      .first<{ id: string }>();

    if (existing) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_KEY',
        error: 'المفتاح ده متسجل فعلاً في نفس الخدمة قبل كده.',
      };
    }

    if ((params.source ?? 'vault') === 'vault') {
      await this.db
        .prepare('DELETE FROM suppressed_env_keys WHERE provider = ? AND key_hmac = ?')
        .bind(params.provider, keyHmac)
        .run();
    }

    const nowMs = this.now();
    const id = `key_${params.provider}_${randomHex(6)}`;
    const countRow = await this.db
      .prepare('SELECT COUNT(*) AS cnt FROM provider_keys WHERE provider = ?')
      .bind(params.provider)
      .first<{ cnt: number }>();

    const providerLabel =
      params.provider === 'gemini'
        ? 'Gemini'
        : params.provider === 'groq'
          ? 'Groq'
          : params.provider === 'cloudflare_ai'
            ? 'Cloudflare AI'
            : 'ElevenLabs';
    const defaultLabel = `مفتاح ${providerLabel} #${Number(countRow?.cnt ?? 0) + 1}`;
    const label = (params.label || '').trim().slice(0, 80) || defaultLabel;
    const maskedHint = maskApiKey(cleanKey);
    const encryptedPayload = await encryptAes256Gcm(cleanKey, this.masterKey);
    const status: ProviderKeyStatus = params.initialStatus ?? 'active';

    await this.db
      .prepare(
        `INSERT INTO provider_keys (
          id, provider, label, masked_hint, key_hmac, encrypted_payload,
          status, enabled, source, usage_count, rotation_cursor, cooldown_until_ms,
          last_verified_at_ms, last_used_at_ms, last_http_status, last_error,
          created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 0, NULL, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .bind(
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
      )
      .run();

    await this.logEvent({
      provider: params.provider,
      keyId: id,
      maskedHint,
      eventType: 'key_added',
      message: `تمت إضافة المفتاح (${label}) وتشفيره في خزنة D1.`,
    });

    const inserted = await this.getPublicKey(params.provider, id);
    return { ok: true, record: inserted! };
  }

  public async syncLegacyEnvKeys(): Promise<number> {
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

      const pushIfValid = (raw: unknown, label: string) => {
        if (typeof raw !== 'string') return;
        const clean = raw.trim();
        if (!clean || seen.has(clean)) return;
        const v = validateRawApiKey(provider, clean);
        if (!v.ok) return;
        seen.add(v.key);
        collected.push({ key: v.key, label });
      };

      pushIfValid(this.env[prefix], `${prefix} (Worker Secret)`);

      const numberedNames = Object.keys(this.env)
        .filter((k) => new RegExp(`^${prefix}_\\d+$`).test(k))
        .sort((a, b) => Number(a.split('_').pop()) - Number(b.split('_').pop()));
      for (const name of numberedNames) {
        pushIfValid(this.env[name], `${name} (Worker Secret)`);
      }

      const bulkStr = typeof this.env[bulkName] === 'string' ? (this.env[bulkName] as string) : '';
      const bulkRaw = bulkStr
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
        const keyHmac = await this.computeKeyHmac(provider, item.key);
        const suppressed = await this.db
          .prepare('SELECT 1 FROM suppressed_env_keys WHERE provider = ? AND key_hmac = ?')
          .bind(provider, keyHmac)
          .first();
        if (suppressed) continue;

        const existing = await this.db
          .prepare('SELECT id FROM provider_keys WHERE provider = ? AND key_hmac = ?')
          .bind(provider, keyHmac)
          .first();
        if (existing) continue;

        const res = await this.addKey({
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

  public async refreshCooldowns(provider?: AiProviderId): Promise<void> {
    const nowMs = this.now();
    if (provider) {
      await this.db
        .prepare(
          `UPDATE provider_keys
           SET status = 'active', cooldown_until_ms = NULL, updated_at_ms = ?
           WHERE provider = ?
             AND enabled = 1
             AND status IN ('rate_limited', 'quota_exceeded', 'error')
             AND cooldown_until_ms IS NOT NULL
             AND cooldown_until_ms <= ?`
        )
        .bind(nowMs, provider, nowMs)
        .run();
    } else {
      await this.db
        .prepare(
          `UPDATE provider_keys
           SET status = 'active', cooldown_until_ms = NULL, updated_at_ms = ?
           WHERE enabled = 1
             AND status IN ('rate_limited', 'quota_exceeded', 'error')
             AND cooldown_until_ms IS NOT NULL
             AND cooldown_until_ms <= ?`
        )
        .bind(nowMs, nowMs)
        .run();
    }
  }

  public async getPublicKey(
    provider: AiProviderId,
    keyId: string
  ): Promise<ProviderKeyPublicRecord | null> {
    await this.refreshCooldowns(provider);
    const row = await this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, status, enabled, source, usage_count,
                cooldown_until_ms, last_verified_at_ms, last_used_at_ms, last_http_status,
                last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? AND id = ?`
      )
      .bind(provider, keyId)
      .first<any>();
    return row ? this.mapPublicRow(row) : null;
  }

  public async listPublicKeys(provider: AiProviderId): Promise<ProviderKeyPublicRecord[]> {
    await this.refreshCooldowns(provider);
    const res = await this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, status, enabled, source, usage_count,
                cooldown_until_ms, last_verified_at_ms, last_used_at_ms, last_http_status,
                last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? ORDER BY created_at_ms ASC`
      )
      .bind(provider)
      .all<any>();
    return (res.results ?? []).map((r) => this.mapPublicRow(r));
  }

  public async getInternalKey(
    provider: AiProviderId,
    keyId: string
  ): Promise<ProviderKeyInternalRecord | null> {
    await this.refreshCooldowns(provider);
    const row = await this.db
      .prepare(
        `SELECT id, provider, label, masked_hint, encrypted_payload, status, enabled, source,
                usage_count, rotation_cursor, cooldown_until_ms, last_verified_at_ms,
                last_used_at_ms, last_http_status, last_error, created_at_ms, updated_at_ms
         FROM provider_keys WHERE provider = ? AND id = ?`
      )
      .bind(provider, keyId)
      .first<any>();
    if (!row) return null;
    try {
      const apiKey = await decryptAes256Gcm(row.encrypted_payload, this.masterKey);
      return {
        ...this.mapPublicRow(row),
        apiKey,
        rotationCursor: Number(row.rotation_cursor || 0),
      };
    } catch {
      await this.markKeyState({
        provider,
        keyId,
        status: 'error',
        lastError: 'تعذر فك تشفير المفتاح بالمفتاح الرئيسي الحالي (MADAR_KEYS_MASTER_KEY).',
      });
      return null;
    }
  }

  public async listInternalSelectableKeys(
    provider: AiProviderId
  ): Promise<ProviderKeyInternalRecord[]> {
    await this.refreshCooldowns(provider);
    const res = await this.db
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
      .bind(provider)
      .all<any>();

    const out: ProviderKeyInternalRecord[] = [];
    for (const row of res.results ?? []) {
      try {
        const apiKey = await decryptAes256Gcm(row.encrypted_payload, this.masterKey);
        out.push({
          ...this.mapPublicRow(row),
          apiKey,
          rotationCursor: Number(row.rotation_cursor || 0),
        });
      } catch {
        await this.markKeyState({
          provider,
          keyId: row.id,
          status: 'error',
          lastError: 'فشل فك تشفير المفتاح — راجع MADAR_KEYS_MASTER_KEY.',
        });
      }
    }
    return out;
  }

  public async updateKeyMetadata(params: {
    provider: AiProviderId;
    keyId: string;
    label?: string;
    enabled?: boolean;
  }): Promise<ProviderKeyPublicRecord | null> {
    const existing = await this.getPublicKey(params.provider, params.keyId);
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
      } else {
        nextStatus = 'active';
        cooldown = null;
      }
    }

    await this.db
      .prepare(
        `UPDATE provider_keys
         SET label = ?, enabled = ?, status = ?, cooldown_until_ms = ?, updated_at_ms = ?
         WHERE provider = ? AND id = ?`
      )
      .bind(nextLabel, nextEnabled ? 1 : 0, nextStatus, cooldown, nowMs, params.provider, params.keyId)
      .run();

    await this.logEvent({
      provider: params.provider,
      keyId: params.keyId,
      maskedHint: existing.maskedHint,
      eventType:
        typeof params.enabled === 'boolean'
          ? nextEnabled
            ? 'key_enabled'
            : 'key_paused'
          : 'key_renamed',
      message:
        typeof params.enabled === 'boolean'
          ? nextEnabled
            ? `تم تفعيل المفتاح "${nextLabel}".`
            : `تم إيقاف المفتاح "${nextLabel}" مؤقتاً.`
          : `تم تعديل اسم المفتاح إلى "${nextLabel}".`,
    });

    return this.getPublicKey(params.provider, params.keyId);
  }

  public async deleteKey(provider: AiProviderId, keyId: string): Promise<boolean> {
    const row = await this.db
      .prepare('SELECT id, label, masked_hint, key_hmac, source FROM provider_keys WHERE provider = ? AND id = ?')
      .bind(provider, keyId)
      .first<{
        id: string;
        label: string;
        masked_hint: string;
        key_hmac: string;
        source: 'vault' | 'env_seed';
      }>();
    if (!row) return false;

    if (row.source === 'env_seed') {
      await this.db
        .prepare(
          'INSERT OR REPLACE INTO suppressed_env_keys (provider, key_hmac, suppressed_at_ms) VALUES (?, ?, ?)'
        )
        .bind(provider, row.key_hmac, this.now())
        .run();
    }

    const res = await this.db
      .prepare('DELETE FROM provider_keys WHERE provider = ? AND id = ?')
      .bind(provider, keyId)
      .run();

    if (Number(res.meta?.changes ?? 0) > 0) {
      await this.logEvent({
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

  public async markKeyCursorUsed(provider: AiProviderId, keyId: string): Promise<void> {
    const nowMs = this.now();
    await this.db
      .prepare(
        `INSERT INTO provider_rotation_state (provider, next_sequence, total_rotations, active_key_id, updated_at_ms)
         VALUES (?, 1, 0, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           next_sequence = next_sequence + 1,
           active_key_id = excluded.active_key_id,
           updated_at_ms = excluded.updated_at_ms`
      )
      .bind(provider, keyId, nowMs)
      .run();

    const seqRow = await this.db
      .prepare('SELECT next_sequence FROM provider_rotation_state WHERE provider = ?')
      .bind(provider)
      .first<{ next_sequence: number }>();

    await this.db
      .prepare('UPDATE provider_keys SET rotation_cursor = ?, updated_at_ms = ? WHERE provider = ? AND id = ?')
      .bind(Number(seqRow?.next_sequence ?? 1), nowMs, provider, keyId)
      .run();
  }

  public async incrementTotalRotations(
    provider: AiProviderId,
    activeKeyId?: string | null
  ): Promise<number> {
    const nowMs = this.now();
    await this.db
      .prepare(
        `INSERT INTO provider_rotation_state (provider, next_sequence, total_rotations, active_key_id, updated_at_ms)
         VALUES (?, 1, 1, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           total_rotations = total_rotations + 1,
           active_key_id = COALESCE(excluded.active_key_id, provider_rotation_state.active_key_id),
           updated_at_ms = excluded.updated_at_ms`
      )
      .bind(provider, activeKeyId ?? null, nowMs)
      .run();

    const row = await this.db
      .prepare('SELECT total_rotations FROM provider_rotation_state WHERE provider = ?')
      .bind(provider)
      .first<{ total_rotations: number }>();
    return Number(row?.total_rotations ?? 0);
  }

  public async getRotationState(
    provider: AiProviderId
  ): Promise<{ totalRotations: number; activeKeyId: string | null }> {
    const row = await this.db
      .prepare('SELECT total_rotations, active_key_id FROM provider_rotation_state WHERE provider = ?')
      .bind(provider)
      .first<{ total_rotations: number; active_key_id: string | null }>();
    return {
      totalRotations: Number(row?.total_rotations ?? 0),
      activeKeyId: row?.active_key_id ?? null,
    };
  }

  public async markKeySuccess(params: {
    provider: AiProviderId;
    keyId: string;
    verified?: boolean;
    used?: boolean;
    httpStatus?: number | null;
  }): Promise<void> {
    const nowMs = this.now();
    await this.db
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
      .bind(
        params.httpStatus ?? 200,
        params.used ? 1 : 0,
        params.used ? 1 : 0,
        nowMs,
        params.verified ? 1 : 0,
        nowMs,
        nowMs,
        params.provider,
        params.keyId
      )
      .run();
  }

  public async markKeyState(params: {
    provider: AiProviderId;
    keyId: string;
    status: ProviderKeyStatus;
    httpStatus?: number | null;
    lastError?: string | null;
    cooldownUntilMs?: number | null;
    verifiedAtNow?: boolean;
    logEventType?: string;
  }): Promise<void> {
    const nowMs = this.now();
    const existing = await this.getPublicKey(params.provider, params.keyId);
    if (!existing) return;

    const cleanErr = params.lastError
      ? redactSecrets(params.lastError, await this.getAllKnownSecrets()).slice(0, 400)
      : null;

    await this.db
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
      .bind(
        params.status,
        params.httpStatus ?? null,
        cleanErr,
        params.cooldownUntilMs ?? null,
        params.verifiedAtNow ? 1 : 0,
        nowMs,
        nowMs,
        params.provider,
        params.keyId
      )
      .run();

    if (params.logEventType && cleanErr) {
      await this.logEvent({
        provider: params.provider,
        keyId: params.keyId,
        maskedHint: existing.maskedHint,
        eventType: params.logEventType,
        httpStatus: params.httpStatus ?? null,
        message: cleanErr,
      });
    }
  }

  public async listProviderEvents(
    provider: AiProviderId,
    limit = 25
  ): Promise<ProviderKeyEventRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT id, provider, key_id, masked_hint, event_type, http_status, message, created_at_ms
         FROM provider_key_events
         WHERE provider = ?
         ORDER BY created_at_ms DESC
         LIMIT ?`
      )
      .bind(provider, limit)
      .all<any>();
    return (res.results ?? []).map((r) => ({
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

  public async getProviderSummary(provider: AiProviderId): Promise<ProviderSummaryStats> {
    const keys = await this.listPublicKeys(provider);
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
      recentErrors: await this.listProviderEvents(provider, 20),
    };
  }

  // --- Admin Auth for Key Vault ---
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

  public async isAdminConfigured(): Promise<boolean> {
    if (this.adminPasscodeOverride && this.adminPasscodeOverride.length >= 4) {
      return true;
    }
    const row = await this.db
      .prepare('SELECT id FROM admin_auth_credentials WHERE id = ?')
      .bind('primary_admin')
      .first();
    return Boolean(row);
  }

  public async getAdminAuthMode(): Promise<'env_passcode' | 'local_passcode' | 'needs_setup'> {
    if (this.adminPasscodeOverride && this.adminPasscodeOverride.length >= 4) {
      return 'env_passcode';
    }
    const row = await this.db
      .prepare('SELECT id FROM admin_auth_credentials WHERE id = ?')
      .bind('primary_admin')
      .first();
    return row ? 'local_passcode' : 'needs_setup';
  }

  private async issueAdminSession(): Promise<{ token: string; expiresAtMs: number }> {
    const nowMs = this.now();
    const token = `mdr_adm_${randomHex(28)}`;
    const tokenHash = await sha256Hex(token);
    const expiresAtMs = nowMs + ADMIN_SESSION_TTL_MS;
    await this.db
      .prepare(
        'INSERT INTO admin_sessions (token_hash, created_at_ms, expires_at_ms, revoked_at_ms) VALUES (?, ?, ?, NULL)'
      )
      .bind(tokenHash, nowMs, expiresAtMs)
      .run();
    return { token, expiresAtMs };
  }

  public async setupAdminPasscode(passcode: string): Promise<
    | { ok: true; token: string; expiresAtMs: number }
    | { ok: false; status: number; error: string }
  > {
    const clean = (passcode || '').trim();
    if (clean.length < 6) {
      return {
        ok: false,
        status: 400,
        error: 'كلمة مرور الخزنة لازم تكون 6 حروف أو أرقام على الأقل.',
      };
    }
    if (await this.isAdminConfigured()) {
      return {
        ok: false,
        status: 409,
        error: 'الخزنة متأمّنة بكلمة مرور بالفعل — سجل الدخول بدل الإعداد.',
      };
    }
    const nowMs = this.now();
    const hash = await hashPasscodePbkdf2(clean);
    await this.db
      .prepare(
        'INSERT INTO admin_auth_credentials (id, passcode_hash, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?)'
      )
      .bind('primary_admin', hash, nowMs, nowMs)
      .run();

    const session = await this.issueAdminSession();
    return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
  }

  public async loginAdmin(
    passcode: string,
    clientKey = 'admin'
  ): Promise<
    | { ok: true; token: string; expiresAtMs: number }
    | { ok: false; status: number; error: string }
  > {
    if (!this.checkAdminRateLimit(clientKey)) {
      return {
        ok: false,
        status: 429,
        error: 'محاولات دخول كتير ورا بعض — استنى دقيقة وحاول تاني.',
      };
    }
    const clean = (passcode || '').trim();
    if (!clean) {
      return { ok: false, status: 400, error: 'أدخل كلمة مرور خزنة المفاتيح.' };
    }
    if (this.adminPasscodeOverride) {
      if (!timingSafeEqualStr(clean, this.adminPasscodeOverride)) {
        return { ok: false, status: 401, error: 'كلمة مرور الخزنة غلط.' };
      }
      const session = await this.issueAdminSession();
      return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
    }

    const row = await this.db
      .prepare('SELECT passcode_hash FROM admin_auth_credentials WHERE id = ?')
      .bind('primary_admin')
      .first<{ passcode_hash: string }>();
    if (!row) {
      return {
        ok: false,
        status: 412,
        error: 'لسه ماتعملش كلمة مرور للخزنة — اعمل كلمة مرور الأول.',
      };
    }
    const valid = await verifyPasscodePbkdf2(clean, row.passcode_hash);
    if (!valid) {
      return { ok: false, status: 401, error: 'كلمة مرور الخزنة غلط.' };
    }
    const session = await this.issueAdminSession();
    return { ok: true, token: session.token, expiresAtMs: session.expiresAtMs };
  }

  public async verifyAdminToken(rawToken: string): Promise<boolean> {
    const clean = (rawToken || '').trim();
    if (!clean) return false;
    const tokenHash = await sha256Hex(clean);
    const row = await this.db
      .prepare('SELECT expires_at_ms, revoked_at_ms FROM admin_sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .first<{ expires_at_ms: number; revoked_at_ms: number | null }>();
    if (!row || row.revoked_at_ms) return false;
    return this.now() <= row.expires_at_ms;
  }

  public async revokeAdminToken(rawToken: string): Promise<void> {
    const clean = (rawToken || '').trim();
    if (!clean) return;
    const tokenHash = await sha256Hex(clean);
    await this.db
      .prepare('UPDATE admin_sessions SET revoked_at_ms = ? WHERE token_hash = ?')
      .bind(this.now(), tokenHash)
      .run();
  }
}
