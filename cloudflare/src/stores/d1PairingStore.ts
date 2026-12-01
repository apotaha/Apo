import { hmacSha256Hex, randomHex, timingSafeEqualStr } from '../cryptoWeb.ts';
import type { MadarWorkerEnv } from '../types.ts';

export interface PairingRequestRecord {
  id: string;
  accountLabel: string;
  expectedDeviceName: string;
  codeHint: string;
  createdAtMs: number;
  expiresAtMs: number;
  consumedAtMs: number | null;
  consumedDeviceId: string | null;
  revokedAtMs: number | null;
  status: 'pending' | 'consumed' | 'revoked' | 'expired';
}

export interface DeviceSessionPublicRecord {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  appVersion: string;
  accountLabel: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  accessExpiresAtMs: number;
  refreshExpiresAtMs: number;
  revokedAtMs: number | null;
  revokedReason: string | null;
  status: 'active' | 'revoked' | 'expired';
}

export interface IssuedSessionTokens {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  accountLabel: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAtMs: number;
  refreshExpiresAtMs: number;
  tokenType: 'Bearer';
}

interface D1PairingRow {
  id: string;
  code_hash: string;
  code_hint: string;
  account_label: string;
  expected_device_name: string;
  created_at_ms: number;
  expires_at_ms: number;
  consumed_at_ms: number | null;
  consumed_device_id: string | null;
  revoked_at_ms: number | null;
}

interface D1SessionRow {
  session_id: string;
  device_id: string;
  device_name: string;
  app_version: string;
  account_label: string;
  access_token_hash: string;
  refresh_token_hash: string;
  previous_refresh_hash: string | null;
  access_expires_at_ms: number;
  refresh_expires_at_ms: number;
  created_at_ms: number;
  last_seen_at_ms: number;
  revoked_at_ms: number | null;
  revoked_reason: string | null;
}

const DEFAULT_PAIRING_TTL_MS = 10 * 60 * 1000;
const DEFAULT_ACCESS_TTL_MS = 15 * 60 * 1000;
const DEFAULT_REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class D1PairingStore {
  private readonly db: D1Database;
  private readonly pepper: string;
  private readonly now: () => number;
  private readonly pairingTtlMs: number;
  private readonly accessTokenTtlMs: number;
  private readonly refreshTokenTtlMs: number;
  private readonly rateBuckets = new Map<string, { count: number; windowStartMs: number }>();

  constructor(
    env: MadarWorkerEnv,
    options: {
      now?: () => number;
      pairingTtlMs?: number;
      accessTokenTtlMs?: number;
      refreshTokenTtlMs?: number;
    } = {}
  ) {
    this.db = env.DB;
    const configuredPepper =
      (typeof env.MADAR_PAIRING_PEPPER === 'string' && env.MADAR_PAIRING_PEPPER.trim()) ||
      (typeof env.MADAR_KEYS_MASTER_KEY === 'string' && env.MADAR_KEYS_MASTER_KEY.trim()) ||
      'madar-dev-ephemeral-pepper';
    this.pepper = configuredPepper;
    this.now = options.now ?? (() => Date.now());
    this.pairingTtlMs = options.pairingTtlMs ?? DEFAULT_PAIRING_TTL_MS;
    this.accessTokenTtlMs = options.accessTokenTtlMs ?? DEFAULT_ACCESS_TTL_MS;
    this.refreshTokenTtlMs = options.refreshTokenTtlMs ?? DEFAULT_REFRESH_TTL_MS;
  }

  private async hashSecret(raw: string): Promise<string> {
    return hmacSha256Hex(this.pepper, raw.trim());
  }

  private generatePairingCode(): string {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let body = '';
    for (let i = 0; i < 8; i += 1) {
      body += alphabet[bytes[i] % alphabet.length];
    }
    return `MDR-${body.slice(0, 4)}-${body.slice(4, 8)}`;
  }

  private generateOpaqueToken(prefix: string): string {
    return `${prefix}_${randomHex(32)}`;
  }

  private checkRateLimit(clientKey: string): boolean {
    const nowMs = this.now();
    const bucket = this.rateBuckets.get(clientKey);
    if (!bucket || nowMs - bucket.windowStartMs > 60_000) {
      this.rateBuckets.set(clientKey, { count: 1, windowStartMs: nowMs });
      return true;
    }
    bucket.count += 1;
    return bucket.count <= 10;
  }

  public async createPairingRequest(input: {
    accountLabel?: string;
    expectedDeviceName?: string;
    ttlSeconds?: number;
  }): Promise<{
    requestId: string;
    pairingCode: string;
    codeHint: string;
    expiresAtMs: number;
    accountLabel: string;
    expectedDeviceName: string;
  }> {
    const nowMs = this.now();
    const requestId = `pair_${randomHex(8)}`;
    const pairingCode = this.generatePairingCode();
    const codeHash = await this.hashSecret(pairingCode.toUpperCase());
    const codeHint = `${pairingCode.slice(0, 8)}••••`;
    const accountLabel = (input.accountLabel || 'حساب العميد الرئيسي').trim().slice(0, 80);
    const expectedDeviceName = (input.expectedDeviceName || 'Android Native').trim().slice(0, 80);
    const ttlMs = input.ttlSeconds
      ? Math.max(60_000, Math.min(3600_000, input.ttlSeconds * 1000))
      : this.pairingTtlMs;
    const expiresAtMs = nowMs + ttlMs;

    await this.db
      .prepare(
        `INSERT INTO pairing_requests (
          id, code_hash, code_hint, account_label, expected_device_name,
          created_at_ms, expires_at_ms, consumed_at_ms, consumed_device_id, revoked_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`
      )
      .bind(requestId, codeHash, codeHint, accountLabel, expectedDeviceName, nowMs, expiresAtMs)
      .run();

    return {
      requestId,
      pairingCode,
      codeHint,
      expiresAtMs,
      accountLabel,
      expectedDeviceName,
    };
  }

  public async exchangePairingCode(input: {
    pairingCode: string;
    deviceId: string;
    deviceName: string;
    appVersion?: string;
    clientKey?: string;
  }): Promise<
    | { ok: true; session: IssuedSessionTokens }
    | { ok: false; status: number; code: string; error: string }
  > {
    const clientKey = input.clientKey || 'default';
    if (!this.checkRateLimit(clientKey)) {
      return {
        ok: false,
        status: 429,
        code: 'RATE_LIMITED',
        error: 'تم تجاوز عدد محاولات الاقتران المسموح بها مؤقتاً. انتظر دقيقة وحاول مجدداً.',
      };
    }

    const normalizedCode = (input.pairingCode || '').trim().toUpperCase();
    const deviceId = (input.deviceId || '').trim().slice(0, 128);
    const deviceName = (input.deviceName || 'Android Device').trim().slice(0, 80);
    const appVersion = (input.appVersion || '1.0.0').trim().slice(0, 32);

    if (!normalizedCode || !deviceId) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_FIELDS',
        error: 'رمز الاقتران ومعرّف الجهاز مطلوبان لإتمام الربط.',
      };
    }

    const nowMs = this.now();
    const codeHash = await this.hashSecret(normalizedCode);

    // Atomic single-use claim: only succeeds if not consumed, not revoked, and not expired
    const claimRes = await this.db
      .prepare(
        `UPDATE pairing_requests
         SET consumed_at_ms = ?, consumed_device_id = ?
         WHERE code_hash = ?
           AND consumed_at_ms IS NULL
           AND revoked_at_ms IS NULL
           AND expires_at_ms > ?`
      )
      .bind(nowMs, deviceId, codeHash, nowMs)
      .run();

    const row = await this.db
      .prepare('SELECT * FROM pairing_requests WHERE code_hash = ?')
      .bind(codeHash)
      .first<D1PairingRow>();

    if (!row) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_PAIRING_CODE',
        error: 'رمز الاقتران غير صحيح.',
      };
    }

    if (Number(claimRes.meta?.changes ?? 0) === 0) {
      if (row.revoked_at_ms) {
        return {
          ok: false,
          status: 401,
          code: 'PAIRING_REVOKED',
          error: 'تم إلغاء طلب الاقتران هذا من لوحة التحكم.',
        };
      }
      if (row.consumed_at_ms) {
        return {
          ok: false,
          status: 409,
          code: 'ALREADY_USED',
          error: 'رمز الاقتران مستخدم بالفعل من قبل (يُستخدم لمرة واحدة فقط).',
        };
      }
      return {
        ok: false,
        status: 401,
        code: 'PAIRING_EXPIRED',
        error: 'انتهت صلاحية رمز الاقتران — أنشئ رمزاً جديداً من إعدادات الويب.',
      };
    }

    const sessionId = `sess_${randomHex(10)}`;
    const accessToken = this.generateOpaqueToken('mdr_at');
    const refreshToken = this.generateOpaqueToken('mdr_rt');
    const accessHash = await this.hashSecret(accessToken);
    const refreshHash = await this.hashSecret(refreshToken);
    const accessExpiresAtMs = nowMs + this.accessTokenTtlMs;
    const refreshExpiresAtMs = nowMs + this.refreshTokenTtlMs;

    await this.db
      .prepare(
        `INSERT INTO device_sessions (
          session_id, device_id, device_name, app_version, account_label,
          access_token_hash, refresh_token_hash, previous_refresh_hash,
          access_expires_at_ms, refresh_expires_at_ms,
          created_at_ms, last_seen_at_ms, revoked_at_ms, revoked_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, NULL)`
      )
      .bind(
        sessionId,
        deviceId,
        deviceName,
        appVersion,
        row.account_label,
        accessHash,
        refreshHash,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        nowMs,
        nowMs
      )
      .run();

    return {
      ok: true,
      session: {
        sessionId,
        deviceId,
        deviceName,
        accountLabel: row.account_label,
        accessToken,
        refreshToken,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        tokenType: 'Bearer',
      },
    };
  }

  public async verifyAccessToken(rawToken: string): Promise<
    | { ok: true; session: DeviceSessionPublicRecord }
    | { ok: false; status: number; code: string; error: string }
  > {
    const clean = (rawToken || '').trim();
    if (!clean) {
      return {
        ok: false,
        status: 401,
        code: 'MISSING_TOKEN',
        error: 'مطلوب رمز وصول صالح (Bearer Access Token).',
      };
    }

    const tokenHash = await this.hashSecret(clean);
    const row = await this.db
      .prepare('SELECT * FROM device_sessions WHERE access_token_hash = ?')
      .bind(tokenHash)
      .first<D1SessionRow>();

    if (!row || !timingSafeEqualStr(row.access_token_hash, tokenHash)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_TOKEN',
        error: 'الجلسة غير صالحة أو أُعيد تدويرها.',
      };
    }
    if (row.revoked_at_ms) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_REVOKED',
        error: 'تم إلغاء تفويض هذا الجهاز من لوحة التحكم.',
      };
    }
    const nowMs = this.now();
    if (nowMs > row.access_expires_at_ms) {
      return {
        ok: false,
        status: 401,
        code: 'ACCESS_TOKEN_EXPIRED',
        error: 'انتهت صلاحية رمز الوصول المؤقت؛ يرجى تجديده عبر refresh token.',
      };
    }

    await this.db
      .prepare('UPDATE device_sessions SET last_seen_at_ms = ? WHERE session_id = ?')
      .bind(nowMs, row.session_id)
      .run();

    return { ok: true, session: this.toPublicSession(row, nowMs) };
  }

  public async refreshSession(input: {
    refreshToken: string;
    deviceId: string;
  }): Promise<
    | { ok: true; session: IssuedSessionTokens }
    | { ok: false; status: number; code: string; error: string }
  > {
    const cleanRefresh = (input.refreshToken || '').trim();
    const deviceId = (input.deviceId || '').trim();
    if (!cleanRefresh || !deviceId) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_FIELDS',
        error: 'رمز التحديث ومعرّف الجهاز مطلوبان.',
      };
    }

    const presentedHash = await this.hashSecret(cleanRefresh);
    const row = await this.db
      .prepare(
        `SELECT * FROM device_sessions
         WHERE refresh_token_hash = ? OR previous_refresh_hash = ?`
      )
      .bind(presentedHash, presentedHash)
      .first<D1SessionRow>();

    if (!row) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_REFRESH_TOKEN',
        error: 'رمز التحديث غير صالح.',
      };
    }

    const nowMs = this.now();

    if (row.revoked_at_ms) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_REVOKED',
        error: 'تم إلغاء هذه الجلسة ولا يمكن تجديدها.',
      };
    }

    // Reuse detection: previously rotated refresh token presented again -> revoke immediately!
    if (row.previous_refresh_hash && timingSafeEqualStr(row.previous_refresh_hash, presentedHash)) {
      await this.db
        .prepare('UPDATE device_sessions SET revoked_at_ms = ?, revoked_reason = ? WHERE session_id = ?')
        .bind(nowMs, 'refresh_token_reuse_detected', row.session_id)
        .run();
      return {
        ok: false,
        status: 401,
        code: 'REFRESH_TOKEN_REUSED',
        error: 'رُصدت إعادة استخدام لرمز تحديث سابق؛ تم إبطال الجلسة فوراً لحماية الحساب.',
      };
    }

    if (row.device_id !== deviceId) {
      return {
        ok: false,
        status: 403,
        code: 'DEVICE_MISMATCH',
        error: 'معرّف الجهاز لا يطابق الجلسة المصرح بها.',
      };
    }

    if (nowMs > row.refresh_expires_at_ms) {
      return {
        ok: false,
        status: 401,
        code: 'REFRESH_TOKEN_EXPIRED',
        error: 'انتهت صلاحية جلسة الجهاز؛ يلزم إعادة الاقتران من الإعدادات.',
      };
    }

    const newAccessToken = this.generateOpaqueToken('mdr_at');
    const newRefreshToken = this.generateOpaqueToken('mdr_rt');
    const newAccessHash = await this.hashSecret(newAccessToken);
    const newRefreshHash = await this.hashSecret(newRefreshToken);
    const accessExpiresAtMs = nowMs + this.accessTokenTtlMs;
    const refreshExpiresAtMs = nowMs + this.refreshTokenTtlMs;

    const updateRes = await this.db
      .prepare(
        `UPDATE device_sessions
         SET access_token_hash = ?,
             refresh_token_hash = ?,
             previous_refresh_hash = ?,
             access_expires_at_ms = ?,
             refresh_expires_at_ms = ?,
             last_seen_at_ms = ?
         WHERE session_id = ? AND refresh_token_hash = ? AND revoked_at_ms IS NULL`
      )
      .bind(
        newAccessHash,
        newRefreshHash,
        presentedHash,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        nowMs,
        row.session_id,
        row.refresh_token_hash
      )
      .run();

    if (Number(updateRes.meta?.changes ?? 0) === 0) {
      return {
        ok: false,
        status: 409,
        code: 'CONCURRENT_REFRESH_CONFLICT',
        error: 'تعذر تدوير الجلسة لوجود تحديث متزامن؛ أعد المحاولة برمز التحديث الأحدث.',
      };
    }

    return {
      ok: true,
      session: {
        sessionId: row.session_id,
        deviceId: row.device_id,
        deviceName: row.device_name,
        accountLabel: row.account_label,
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        tokenType: 'Bearer',
      },
    };
  }

  public async revokeSession(sessionId: string, reason = 'manual_revocation'): Promise<boolean> {
    const nowMs = this.now();
    const res = await this.db
      .prepare(
        `UPDATE device_sessions
         SET revoked_at_ms = ?, revoked_reason = ?
         WHERE session_id = ? AND revoked_at_ms IS NULL`
      )
      .bind(nowMs, reason, sessionId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  public async revokePairingRequest(requestId: string): Promise<boolean> {
    const nowMs = this.now();
    const res = await this.db
      .prepare(
        `UPDATE pairing_requests
         SET revoked_at_ms = ?
         WHERE id = ? AND consumed_at_ms IS NULL AND revoked_at_ms IS NULL`
      )
      .bind(nowMs, requestId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  public async listPairingRequests(): Promise<PairingRequestRecord[]> {
    const nowMs = this.now();
    const res = await this.db
      .prepare('SELECT * FROM pairing_requests ORDER BY created_at_ms DESC LIMIT 20')
      .all<D1PairingRow>();

    return (res.results ?? []).map((row) => ({
      id: row.id,
      accountLabel: row.account_label,
      expectedDeviceName: row.expected_device_name,
      codeHint: row.code_hint,
      createdAtMs: row.created_at_ms,
      expiresAtMs: row.expires_at_ms,
      consumedAtMs: row.consumed_at_ms,
      consumedDeviceId: row.consumed_device_id,
      revokedAtMs: row.revoked_at_ms,
      status: row.revoked_at_ms
        ? 'revoked'
        : row.consumed_at_ms
          ? 'consumed'
          : nowMs > row.expires_at_ms
            ? 'expired'
            : 'pending',
    }));
  }

  public async listSessions(): Promise<DeviceSessionPublicRecord[]> {
    const nowMs = this.now();
    const res = await this.db
      .prepare('SELECT * FROM device_sessions ORDER BY created_at_ms DESC LIMIT 50')
      .all<D1SessionRow>();
    return (res.results ?? []).map((r) => this.toPublicSession(r, nowMs));
  }

  private toPublicSession(row: D1SessionRow, nowMs: number): DeviceSessionPublicRecord {
    const status: DeviceSessionPublicRecord['status'] = row.revoked_at_ms
      ? 'revoked'
      : nowMs > row.refresh_expires_at_ms
        ? 'expired'
        : 'active';
    return {
      sessionId: row.session_id,
      deviceId: row.device_id,
      deviceName: row.device_name,
      appVersion: row.app_version,
      accountLabel: row.account_label,
      createdAtMs: row.created_at_ms,
      lastSeenAtMs: row.last_seen_at_ms,
      accessExpiresAtMs: row.access_expires_at_ms,
      refreshExpiresAtMs: row.refresh_expires_at_ms,
      revokedAtMs: row.revoked_at_ms,
      revokedReason: row.revoked_reason,
      status,
    };
  }
}
