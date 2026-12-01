import type { MadarWorkerEnv } from '../types.ts';

export type MadarKvPrefix =
  | 'platform:'
  | 'agent:cfg:'
  | 'service:status:'
  | 'routing:'
  | 'ref:'
  | 'session:meta:';

const ALLOWED_KV_PREFIXES: readonly MadarKvPrefix[] = [
  'platform:',
  'agent:cfg:',
  'service:status:',
  'routing:',
  'ref:',
  'session:meta:',
];

const DEFAULT_TTL_BY_PREFIX: Record<MadarKvPrefix, number> = {
  'platform:': 3600,
  'agent:cfg:': 86400,
  'service:status:': 300,
  'routing:': 1800,
  'ref:': 86400,
  'session:meta:': 3600,
};

const MAX_KV_VALUE_BYTES = 64 * 1024; // 64 KB cap for fast config values

const SECRET_KEY_NAME_RE =
  /(secret|password|passcode|token|api[_-]?key|private[_-]?key|credential|authorization|cookie)/i;

const SECRET_VALUE_RE =
  /(\bAIza[0-9A-Za-z\-_]{18,}\b|\bgsk_[0-9A-Za-z\-_]{16,}\b|\bsk_[0-9A-Za-z\-_]{18,}\b|-----BEGIN [A-Z ]+PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._\-]{16,})/i;

export interface KvEntrySummary {
  key: string;
  prefix: MadarKvPrefix;
  expiration?: number;
  metadata?: Record<string, unknown>;
}

function detectPrefix(key: string): MadarKvPrefix | null {
  const found = ALLOWED_KV_PREFIXES.find((p) => key.startsWith(p));
  return found ?? null;
}

function containsForbiddenSecretField(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (SECRET_VALUE_RE.test(value)) {
      return 'تم حظر القيمة لأنها تحتوي على مفتاح API أو سر خاص — ممنوع تخزين الأسرار داخل KV.';
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const err = containsForbiddenSecretField(item, depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_NAME_RE.test(k)) {
        return `ممنوع تخزين الحقل السري "${k}" داخل Cloudflare KV — استخدم Secrets/D1 المشفر بدلاً منه.`;
      }
      const err = containsForbiddenSecretField(v, depth + 1);
      if (err) return err;
    }
  }
  return null;
}

export class MadarKvService {
  private readonly kv?: KVNamespace;

  constructor(env: MadarWorkerEnv) {
    this.kv = env.MADAR_KV;
  }

  public isBound(): boolean {
    return Boolean(this.kv);
  }

  public validateKey(rawKey: string): { ok: true; key: string; prefix: MadarKvPrefix } | { ok: false; error: string } {
    const key = rawKey.trim();
    if (!key || key.length > 180 || /\s/.test(key) || !/^[a-zA-Z0-9:._\-]+$/.test(key)) {
      return {
        ok: false,
        error: 'اسم المفتاح في KV غير صالح؛ يجب أن يحتوي على أحرف إنجليزية وأرقام و(: . _ -) بدون مسافات.',
      };
    }
    const prefix = detectPrefix(key);
    if (!prefix) {
      return {
        ok: false,
        error: `يجب أن يبدأ مفتاح KV بأحد البادئات المعتمدة: ${ALLOWED_KV_PREFIXES.join(', ')}`,
      };
    }
    if (SECRET_KEY_NAME_RE.test(key)) {
      return {
        ok: false,
        error: 'ممنوع استخدام أسماء مفاتيح تشير إلى أسرار أو كلمات مرور أو توكنات داخل KV.',
      };
    }
    return { ok: true, key, prefix };
  }

  public async get<T = unknown>(rawKey: string): Promise<{ ok: true; found: boolean; value: T | null } | { ok: false; error: string }> {
    if (!this.kv) {
      return { ok: false, error: 'ربط Cloudflare KV (MADAR_KV) غير مفعل في بيئة التشغيل الحالية.' };
    }
    const valid = this.validateKey(rawKey);
    if (!valid.ok) return valid;
    const raw = await this.kv.get(valid.key, 'json');
    return { ok: true, found: raw !== null, value: (raw as T) ?? null };
  }

  public async put(params: {
    key: string;
    value: unknown;
    ttlSeconds?: number;
    metadata?: Record<string, unknown>;
  }): Promise<{ ok: true; key: string; ttlSeconds: number; byteSize: number } | { ok: false; status: number; error: string }> {
    if (!this.kv) {
      return { ok: false, status: 503, error: 'ربط Cloudflare KV (MADAR_KV) غير مفعل في البيئة الحالية.' };
    }
    const valid = this.validateKey(params.key);
    if (!valid.ok) {
      return { ok: false, status: 400, error: valid.error };
    }
    if (params.value === undefined || params.value === null) {
      return { ok: false, status: 400, error: 'القيمة مطلوبة لتخزينها في KV.' };
    }

    const secretViolation = containsForbiddenSecretField(params.value);
    if (secretViolation) {
      return { ok: false, status: 422, error: secretViolation };
    }

    const serialized = JSON.stringify(params.value);
    const byteSize = new TextEncoder().encode(serialized).byteLength;
    if (byteSize > MAX_KV_VALUE_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `حجم القيمة (${byteSize} بايت) يتجاوز الحد المسموح في KV (64 KB) — استخدم D1 أو R2 للمحتوى الكبير.`,
      };
    }

    const ttlRaw =
      typeof params.ttlSeconds === 'number' && Number.isFinite(params.ttlSeconds)
        ? Math.round(params.ttlSeconds)
        : DEFAULT_TTL_BY_PREFIX[valid.prefix];
    const ttlSeconds = Math.max(60, Math.min(30 * 86400, ttlRaw));

    await this.kv.put(valid.key, serialized, {
      expirationTtl: ttlSeconds,
      metadata: {
        ...(params.metadata ?? {}),
        prefix: valid.prefix,
        updatedAtMs: Date.now(),
      },
    });

    return { ok: true, key: valid.key, ttlSeconds, byteSize };
  }

  public async delete(rawKey: string): Promise<{ ok: true; key: string } | { ok: false; status: number; error: string }> {
    if (!this.kv) {
      return { ok: false, status: 503, error: 'ربط Cloudflare KV (MADAR_KV) غير مفعل في البيئة الحالية.' };
    }
    const valid = this.validateKey(rawKey);
    if (!valid.ok) {
      return { ok: false, status: 400, error: valid.error };
    }
    await this.kv.delete(valid.key);
    return { ok: true, key: valid.key };
  }

  public async list(prefix?: string, limit = 50): Promise<{ ok: boolean; bound: boolean; keys: KvEntrySummary[]; error?: string }> {
    if (!this.kv) {
      return {
        ok: false,
        bound: false,
        keys: [],
        error: 'ربط Cloudflare KV (MADAR_KV) غير مفعل في البيئة الحالية.',
      };
    }
    const cleanPrefix = prefix?.trim();
    if (cleanPrefix && !ALLOWED_KV_PREFIXES.some((p) => cleanPrefix.startsWith(p) || p.startsWith(cleanPrefix))) {
      return {
        ok: false,
        bound: true,
        keys: [],
        error: `البادئة غير مسموح بها. البادئات المتاحة: ${ALLOWED_KV_PREFIXES.join(', ')}`,
      };
    }
    const listed = await this.kv.list({
      prefix: cleanPrefix || undefined,
      limit: Math.max(1, Math.min(100, limit)),
    });
    const keys: KvEntrySummary[] = [];
    for (const item of listed.keys) {
      const p = detectPrefix(item.name);
      if (!p) continue;
      keys.push({
        key: item.name,
        prefix: p,
        expiration: item.expiration,
        metadata: (item.metadata as Record<string, unknown> | undefined) ?? undefined,
      });
    }
    return { ok: true, bound: true, keys };
  }

  public async bumpConfigVersion(scope = 'global'): Promise<number> {
    if (!this.kv) return 1;
    const key = `platform:cfg_version:${scope.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const current = (await this.kv.get(key, 'json').catch(() => null)) as { version?: number } | null;
    const nextVersion = Number(current?.version ?? 0) + 1;
    await this.kv.put(
      key,
      JSON.stringify({ version: nextVersion, updatedAtMs: Date.now() }),
      { expirationTtl: 86400 }
    );
    return nextVersion;
  }

  public async syncAgentConfig(agentId: string, cfg: Record<string, unknown>): Promise<void> {
    if (!this.kv) return;
    await this.put({
      key: `agent:cfg:${agentId.replace(/[^a-zA-Z0-9._-]/g, '_')}`,
      value: cfg,
      ttlSeconds: 86400,
    });
  }
}
