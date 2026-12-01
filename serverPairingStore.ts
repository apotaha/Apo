import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export interface PairingRequestRecord {
  id: string;
  accountLabel: string;
  expectedDeviceName: string;
  createdAtMs: number;
  expiresAtMs: number;
  consumedAtMs: number | null;
  revokedAtMs: number | null;
  failedAttempts: number;
  status: 'pending' | 'consumed' | 'revoked' | 'expired' | 'locked';
}

export interface DeviceSessionPublicRecord {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  accountLabel: string;
  appVersion: string;
  createdAtMs: number;
  accessExpiresAtMs: number;
  refreshExpiresAtMs: number;
  lastSeenAtMs: number;
  revokedAtMs: number | null;
  status: 'active' | 'expired' | 'revoked';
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
}

export interface PairingStoreOptions {
  dataDir?: string;
  now?: () => number;
  pairingTtlMs?: number;
  accessTokenTtlMs?: number;
  refreshTokenTtlMs?: number;
}

interface RateBucket {
  count: number;
  windowStartMs: number;
  blockedUntilMs: number;
}

export class MadarPairingStore {
  private readonly db: DatabaseSync;
  private readonly pepper: string;
  private readonly now: () => number;
  private readonly pairingTtlMs: number;
  private readonly accessTokenTtlMs: number;
  private readonly refreshTokenTtlMs: number;
  private readonly rateBuckets = new Map<string, RateBucket>();

  constructor(options: PairingStoreOptions = {}) {
    const dataDir = options.dataDir ?? path.resolve(process.cwd(), '.madar-data');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

    const pepperPath = path.join(dataDir, '.madar_pepper');
    if (fs.existsSync(pepperPath)) {
      this.pepper = fs.readFileSync(pepperPath, 'utf8').trim();
    } else {
      this.pepper = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(pepperPath, this.pepper, { mode: 0o600 });
    }

    const dbPath = path.join(dataDir, 'madar_sessions.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.now = options.now ?? (() => Date.now());
    this.pairingTtlMs = options.pairingTtlMs ?? 5 * 60 * 1000;
    this.accessTokenTtlMs = options.accessTokenTtlMs ?? 15 * 60 * 1000;
    this.refreshTokenTtlMs = options.refreshTokenTtlMs ?? 7 * 24 * 60 * 60 * 1000;

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS pairing_requests (
        id TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        account_label TEXT NOT NULL,
        expected_device_name TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        consumed_at_ms INTEGER,
        revoked_at_ms INTEGER,
        failed_attempts INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS device_sessions (
        session_id TEXT PRIMARY KEY,
        pairing_request_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        account_label TEXT NOT NULL,
        app_version TEXT NOT NULL,
        access_token_hash TEXT NOT NULL,
        refresh_token_hash TEXT NOT NULL,
        previous_refresh_hash TEXT,
        created_at_ms INTEGER NOT NULL,
        access_expires_at_ms INTEGER NOT NULL,
        refresh_expires_at_ms INTEGER NOT NULL,
        last_seen_at_ms INTEGER NOT NULL,
        revoked_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_device_sessions_access_hash
        ON device_sessions(access_token_hash);
      CREATE INDEX IF NOT EXISTS idx_device_sessions_refresh_hash
        ON device_sessions(refresh_token_hash);
    `);
  }

  private hashSecret(value: string): string {
    return crypto.createHmac('sha256', this.pepper).update(value).digest('hex');
  }

  private checkRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
    const currentMs = this.now();
    const bucket = this.rateBuckets.get(clientKey);
    if (!bucket) {
      this.rateBuckets.set(clientKey, {
        count: 1,
        windowStartMs: currentMs,
        blockedUntilMs: 0,
      });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (bucket.blockedUntilMs > currentMs) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((bucket.blockedUntilMs - currentMs) / 1000),
      };
    }

    if (currentMs - bucket.windowStartMs > 60_000) {
      bucket.count = 1;
      bucket.windowStartMs = currentMs;
      bucket.blockedUntilMs = 0;
      return { allowed: true, retryAfterSec: 0 };
    }

    bucket.count += 1;
    if (bucket.count > 10) {
      bucket.blockedUntilMs = currentMs + 5 * 60 * 1000;
      return { allowed: false, retryAfterSec: 300 };
    }

    return { allowed: true, retryAfterSec: 0 };
  }

  public createPairingRequest(params?: {
    accountLabel?: string;
    expectedDeviceName?: string;
    ttlSeconds?: number;
  }): {
    requestId: string;
    pairingCode: string;
    accountLabel: string;
    expectedDeviceName: string;
    createdAtMs: number;
    expiresAtMs: number;
    expiresInSeconds: number;
  } {
    const currentMs = this.now();
    const boundedTtlMs =
      typeof params?.ttlSeconds === 'number' && Number.isFinite(params.ttlSeconds)
        ? Math.max(30, Math.min(600, Math.floor(params.ttlSeconds))) * 1000
        : this.pairingTtlMs;

    const requestId = `pair_${crypto.randomUUID()}`;
    // 128-bit cryptographic entropy, URL-safe, formatted cleanly
    const rawRandom = crypto.randomBytes(16).toString('base64url');
    const pairingCode = `MDR-${rawRandom}`;
    const codeHash = this.hashSecret(pairingCode);
    const accountLabel = (params?.accountLabel || 'حساب العميد الرئيسي').trim().slice(0, 80);
    const expectedDeviceName = (params?.expectedDeviceName || 'جهاز Android Native')
      .trim()
      .slice(0, 80);
    const expiresAtMs = currentMs + boundedTtlMs;

    this.db
      .prepare(
        `INSERT INTO pairing_requests (
          id, code_hash, account_label, expected_device_name,
          created_at_ms, expires_at_ms, consumed_at_ms, revoked_at_ms, failed_attempts
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 0)`
      )
      .run(requestId, codeHash, accountLabel, expectedDeviceName, currentMs, expiresAtMs);

    return {
      requestId,
      pairingCode,
      accountLabel,
      expectedDeviceName,
      createdAtMs: currentMs,
      expiresAtMs,
      expiresInSeconds: Math.round(boundedTtlMs / 1000),
    };
  }

  public exchangePairingCode(params: {
    pairingCode: string;
    deviceId: string;
    deviceName: string;
    appVersion?: string;
    clientKey?: string;
  }):
    | { ok: true; session: IssuedSessionTokens }
    | { ok: false; status: number; code: string; error: string } {
    const rate = this.checkRateLimit(params.clientKey || 'global');
    if (!rate.allowed) {
      return {
        ok: false,
        status: 429,
        code: 'RATE_LIMITED',
        error: `تم تجاوز حد المحاولات المسموح. انتظر ${rate.retryAfterSec} ثانية قبل إعادة المحاولة.`,
      };
    }

    const cleanCode = params.pairingCode.trim();
    const cleanDeviceId = params.deviceId.trim().slice(0, 120);
    const cleanDeviceName = params.deviceName.trim().slice(0, 80) || 'هاتف Android';
    const appVersion = (params.appVersion || '1.0').trim().slice(0, 32);

    if (!cleanCode || cleanCode.length < 12 || !cleanDeviceId) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_INPUT',
        error: 'رمز الاقتران أو معرّف الجهاز غير مكتمل.',
      };
    }

    const currentMs = this.now();
    const codeHash = this.hashSecret(cleanCode);

    const row = this.db
      .prepare(
        `SELECT id, account_label, expected_device_name, expires_at_ms, consumed_at_ms, revoked_at_ms, failed_attempts
         FROM pairing_requests WHERE code_hash = ?`
      )
      .get(codeHash) as
      | {
          id: string;
          account_label: string;
          expected_device_name: string;
          expires_at_ms: number;
          consumed_at_ms: number | null;
          revoked_at_ms: number | null;
          failed_attempts: number;
        }
      | undefined;

    if (!row) {
      // Increment attempt counter on active unconsumed requests to defend against guessing
      this.db
        .prepare(
          `UPDATE pairing_requests
           SET failed_attempts = failed_attempts + 1,
               revoked_at_ms = CASE WHEN failed_attempts + 1 >= 5 THEN ? ELSE revoked_at_ms END
           WHERE consumed_at_ms IS NULL AND revoked_at_ms IS NULL AND expires_at_ms > ?`
        )
        .run(currentMs, currentMs);

      return {
        ok: false,
        status: 401,
        code: 'INVALID_PAIRING_CODE',
        error: 'رمز الاقتران غير صحيح أو تم إبطاله.',
      };
    }

    if (row.revoked_at_ms !== null) {
      return {
        ok: false,
        status: 410,
        code: 'PAIRING_REVOKED',
        error: 'تم إلغاء رمز الاقتران ولا يمكن استخدامه.',
      };
    }

    if (row.consumed_at_ms !== null) {
      return {
        ok: false,
        status: 410,
        code: 'PAIRING_ALREADY_USED',
        error: 'رمز الاقتران أحادي الاستخدام وقد استُخدم بالفعل.',
      };
    }

    if (row.expires_at_ms <= currentMs) {
      return {
        ok: false,
        status: 410,
        code: 'PAIRING_EXPIRED',
        error: 'انتهت صلاحية رمز الاقتران. أنشئ رمزاً جديداً من الخادم.',
      };
    }

    // Atomic single-use consume check
    const consumeResult = this.db
      .prepare(
        `UPDATE pairing_requests
         SET consumed_at_ms = ?
         WHERE id = ? AND consumed_at_ms IS NULL AND revoked_at_ms IS NULL AND expires_at_ms > ?`
      )
      .run(currentMs, row.id, currentMs);

    if (Number(consumeResult.changes) !== 1) {
      return {
        ok: false,
        status: 410,
        code: 'PAIRING_ALREADY_USED',
        error: 'تم استهلاك رمز الاقتران مسبقاً.',
      };
    }

    const sessionId = `sess_${crypto.randomUUID()}`;
    const accessToken = `mdr_at_${crypto.randomBytes(32).toString('base64url')}`;
    const refreshToken = `mdr_rt_${crypto.randomBytes(32).toString('base64url')}`;
    const accessExpiresAtMs = currentMs + this.accessTokenTtlMs;
    const refreshExpiresAtMs = currentMs + this.refreshTokenTtlMs;

    this.db
      .prepare(
        `INSERT INTO device_sessions (
          session_id, pairing_request_id, device_id, device_name, account_label, app_version,
          access_token_hash, refresh_token_hash, previous_refresh_hash,
          created_at_ms, access_expires_at_ms, refresh_expires_at_ms, last_seen_at_ms, revoked_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL)`
      )
      .run(
        sessionId,
        row.id,
        cleanDeviceId,
        cleanDeviceName,
        row.account_label,
        appVersion,
        this.hashSecret(accessToken),
        this.hashSecret(refreshToken),
        currentMs,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        currentMs
      );

    return {
      ok: true,
      session: {
        sessionId,
        deviceId: cleanDeviceId,
        deviceName: cleanDeviceName,
        accountLabel: row.account_label,
        accessToken,
        refreshToken,
        accessExpiresAtMs,
        refreshExpiresAtMs,
      },
    };
  }

  public verifyAccessToken(rawToken: string):
    | { ok: true; session: DeviceSessionPublicRecord }
    | { ok: false; status: number; code: string; error: string } {
    const token = rawToken.trim();
    if (!token) {
      return {
        ok: false,
        status: 401,
        code: 'MISSING_TOKEN',
        error: 'رمز الجلسة مفقود.',
      };
    }

    const currentMs = this.now();
    const tokenHash = this.hashSecret(token);

    const row = this.db
      .prepare(
        `SELECT session_id, device_id, device_name, account_label, app_version,
                created_at_ms, access_expires_at_ms, refresh_expires_at_ms, last_seen_at_ms, revoked_at_ms
         FROM device_sessions WHERE access_token_hash = ?`
      )
      .get(tokenHash) as
      | {
          session_id: string;
          device_id: string;
          device_name: string;
          account_label: string;
          app_version: string;
          created_at_ms: number;
          access_expires_at_ms: number;
          refresh_expires_at_ms: number;
          last_seen_at_ms: number;
          revoked_at_ms: number | null;
        }
      | undefined;

    if (!row) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_SESSION',
        error: 'رمز الجلسة غير صالح.',
      };
    }

    if (row.revoked_at_ms !== null) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_REVOKED',
        error: 'تم إلغاء هذه الجلسة من الخادم.',
      };
    }

    if (row.access_expires_at_ms <= currentMs) {
      return {
        ok: false,
        status: 401,
        code: 'ACCESS_TOKEN_EXPIRED',
        error: 'انتهت صلاحية رمز الوصول؛ يلزم التجديد.',
      };
    }

    this.db
      .prepare(`UPDATE device_sessions SET last_seen_at_ms = ? WHERE session_id = ?`)
      .run(currentMs, row.session_id);

    return {
      ok: true,
      session: {
        sessionId: row.session_id,
        deviceId: row.device_id,
        deviceName: row.device_name,
        accountLabel: row.account_label,
        appVersion: row.app_version,
        createdAtMs: row.created_at_ms,
        accessExpiresAtMs: row.access_expires_at_ms,
        refreshExpiresAtMs: row.refresh_expires_at_ms,
        lastSeenAtMs: currentMs,
        revokedAtMs: row.revoked_at_ms,
        status: 'active',
      },
    };
  }

  public refreshSession(params: {
    refreshToken: string;
    deviceId: string;
  }):
    | { ok: true; session: IssuedSessionTokens }
    | { ok: false; status: number; code: string; error: string } {
    const cleanRefresh = params.refreshToken.trim();
    const cleanDeviceId = params.deviceId.trim();
    if (!cleanRefresh || !cleanDeviceId) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_REFRESH_INPUT',
        error: 'بيانات تجديد الجلسة غير مكتملة.',
      };
    }

    const currentMs = this.now();
    const refreshHash = this.hashSecret(cleanRefresh);

    // Detect reuse of an already-rotated refresh token and revoke the entire session
    const replayed = this.db
      .prepare(`SELECT session_id FROM device_sessions WHERE previous_refresh_hash = ?`)
      .get(refreshHash) as { session_id: string } | undefined;

    if (replayed) {
      this.db
        .prepare(`UPDATE device_sessions SET revoked_at_ms = ? WHERE session_id = ?`)
        .run(currentMs, replayed.session_id);
      return {
        ok: false,
        status: 401,
        code: 'REFRESH_TOKEN_REUSED',
        error: 'تم رصد إعادة استخدام رمز تجديد قديم؛ أُبطلت الجلسة للأمان.',
      };
    }

    const row = this.db
      .prepare(
        `SELECT session_id, device_id, device_name, account_label, refresh_expires_at_ms, revoked_at_ms
         FROM device_sessions WHERE refresh_token_hash = ?`
      )
      .get(refreshHash) as
      | {
          session_id: string;
          device_id: string;
          device_name: string;
          account_label: string;
          refresh_expires_at_ms: number;
          revoked_at_ms: number | null;
        }
      | undefined;

    if (!row || row.device_id !== cleanDeviceId) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_REFRESH_TOKEN',
        error: 'رمز التجديد غير صالح أو لا يطابق الجهاز.',
      };
    }

    if (row.revoked_at_ms !== null) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_REVOKED',
        error: 'تم إلغاء الجلسة ولا يمكن تجديدها.',
      };
    }

    if (row.refresh_expires_at_ms <= currentMs) {
      return {
        ok: false,
        status: 401,
        code: 'REFRESH_EXPIRED',
        error: 'انتهت صلاحية الجلسة بالكامل؛ يلزم إعادة الاقتران.',
      };
    }

    const newAccessToken = `mdr_at_${crypto.randomBytes(32).toString('base64url')}`;
    const newRefreshToken = `mdr_rt_${crypto.randomBytes(32).toString('base64url')}`;
    const accessExpiresAtMs = currentMs + this.accessTokenTtlMs;
    const refreshExpiresAtMs = currentMs + this.refreshTokenTtlMs;

    this.db
      .prepare(
        `UPDATE device_sessions
         SET access_token_hash = ?,
             refresh_token_hash = ?,
             previous_refresh_hash = ?,
             access_expires_at_ms = ?,
             refresh_expires_at_ms = ?,
             last_seen_at_ms = ?
         WHERE session_id = ? AND revoked_at_ms IS NULL`
      )
      .run(
        this.hashSecret(newAccessToken),
        this.hashSecret(newRefreshToken),
        refreshHash,
        accessExpiresAtMs,
        refreshExpiresAtMs,
        currentMs,
        row.session_id
      );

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
      },
    };
  }

  public revokeSession(sessionId: string): boolean {
    const currentMs = this.now();
    const res = this.db
      .prepare(
        `UPDATE device_sessions SET revoked_at_ms = ? WHERE session_id = ? AND revoked_at_ms IS NULL`
      )
      .run(currentMs, sessionId.trim());
    return Number(res.changes) > 0;
  }

  public revokePairingRequest(requestId: string): boolean {
    const currentMs = this.now();
    const res = this.db
      .prepare(
        `UPDATE pairing_requests SET revoked_at_ms = ? WHERE id = ? AND consumed_at_ms IS NULL AND revoked_at_ms IS NULL`
      )
      .run(currentMs, requestId.trim());
    return Number(res.changes) > 0;
  }

  public listPairingRequests(): PairingRequestRecord[] {
    const currentMs = this.now();
    const rows = this.db
      .prepare(
        `SELECT id, account_label, expected_device_name, created_at_ms, expires_at_ms,
                consumed_at_ms, revoked_at_ms, failed_attempts
         FROM pairing_requests ORDER BY created_at_ms DESC LIMIT 20`
      )
      .all() as Array<{
      id: string;
      account_label: string;
      expected_device_name: string;
      created_at_ms: number;
      expires_at_ms: number;
      consumed_at_ms: number | null;
      revoked_at_ms: number | null;
      failed_attempts: number;
    }>;

    return rows.map((r) => {
      const status: PairingRequestRecord['status'] =
        r.consumed_at_ms !== null
          ? 'consumed'
          : r.revoked_at_ms !== null
            ? r.failed_attempts >= 5
              ? 'locked'
              : 'revoked'
            : r.expires_at_ms <= currentMs
              ? 'expired'
              : 'pending';

      return {
        id: r.id,
        accountLabel: r.account_label,
        expectedDeviceName: r.expected_device_name,
        createdAtMs: r.created_at_ms,
        expiresAtMs: r.expires_at_ms,
        consumedAtMs: r.consumed_at_ms,
        revokedAtMs: r.revoked_at_ms,
        failedAttempts: r.failed_attempts,
        status,
      };
    });
  }

  public listSessions(): DeviceSessionPublicRecord[] {
    const currentMs = this.now();
    const rows = this.db
      .prepare(
        `SELECT session_id, device_id, device_name, account_label, app_version,
                created_at_ms, access_expires_at_ms, refresh_expires_at_ms, last_seen_at_ms, revoked_at_ms
         FROM device_sessions ORDER BY created_at_ms DESC LIMIT 30`
      )
      .all() as Array<{
      session_id: string;
      device_id: string;
      device_name: string;
      account_label: string;
      app_version: string;
      created_at_ms: number;
      access_expires_at_ms: number;
      refresh_expires_at_ms: number;
      last_seen_at_ms: number;
      revoked_at_ms: number | null;
    }>;

    return rows.map((r) => ({
      sessionId: r.session_id,
      deviceId: r.device_id,
      deviceName: r.device_name,
      accountLabel: r.account_label,
      appVersion: r.app_version,
      createdAtMs: r.created_at_ms,
      accessExpiresAtMs: r.access_expires_at_ms,
      refreshExpiresAtMs: r.refresh_expires_at_ms,
      lastSeenAtMs: r.last_seen_at_ms,
      revokedAtMs: r.revoked_at_ms,
      status:
        r.revoked_at_ms !== null
          ? 'revoked'
          : r.refresh_expires_at_ms <= currentMs
            ? 'expired'
            : 'active',
    }));
  }

  public close(): void {
    this.db.close();
  }
}
