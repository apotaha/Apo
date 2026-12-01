import { hmacSha256Hex, timingSafeEqualStr } from '../cryptoWeb.ts';
import type { MadarWorkerEnv } from '../types.ts';

export interface R2ArtifactIndexRecord {
  slug: string;
  key: string;
  title: string;
  kind: 'video_story' | 'web_app' | 'file';
  contentType: string;
  byteSize: number;
  visibility: 'private' | 'shared_link';
  ownerDeviceId: string | null;
  liveUrl: string;
  createdAtMs: number;
}

export function sanitizeR2Key(rawKey: string): string | null {
  const clean = rawKey.trim().replace(/^\/+/, '');
  if (!clean || clean.length > 260) return null;
  if (clean.includes('..') || clean.includes('\\') || clean.includes('\0')) return null;
  if (!/^[a-zA-Z0-9._\-\/]+$/.test(clean)) return null;
  return clean;
}

export class R2StorageService {
  private readonly env: MadarWorkerEnv;
  private readonly signingSecret: string;

  constructor(env: MadarWorkerEnv) {
    this.env = env;
    this.signingSecret =
      (typeof env.MADAR_R2_SIGNING_SECRET === 'string' && env.MADAR_R2_SIGNING_SECRET.trim()) ||
      (typeof env.MADAR_KEYS_MASTER_KEY === 'string' && env.MADAR_KEYS_MASTER_KEY.trim()) ||
      'madar-r2-dev-signing-secret';
  }

  public async signArtifactToken(slugOrKey: string): Promise<string> {
    return hmacSha256Hex(this.signingSecret, `artifact:${slugOrKey}`);
  }

  public async verifyArtifactToken(slugOrKey: string, token: string): Promise<boolean> {
    if (!token) return false;
    const expected = await this.signArtifactToken(slugOrKey);
    return timingSafeEqualStr(expected, token.trim());
  }

  public async putPrivateArtifact(params: {
    slug: string;
    key: string;
    title: string;
    kind: 'video_story' | 'web_app' | 'file';
    content: string | Uint8Array;
    contentType: string;
    baseUrl: string;
    visibility?: 'private' | 'shared_link';
    ownerDeviceId?: string | null;
  }): Promise<R2ArtifactIndexRecord> {
    const cleanKey = sanitizeR2Key(params.key) || `files/${params.slug}.txt`;
    const bytes =
      typeof params.content === 'string'
        ? new TextEncoder().encode(params.content)
        : params.content;

    await this.env.MADAR_R2.put(cleanKey, bytes, {
      httpMetadata: { contentType: params.contentType },
      customMetadata: {
        slug: params.slug,
        title: params.title.slice(0, 120),
        kind: params.kind,
        visibility: params.visibility ?? 'private',
      },
    });

    const token = await this.signArtifactToken(params.slug);
    const tokenHash = await hmacSha256Hex(this.signingSecret, token);
    const nowMs = Date.now();
    const visibility = params.visibility ?? 'private';

    await this.env.DB
      .prepare(
        `INSERT OR REPLACE INTO r2_artifacts (
          slug, r2_key, title, kind, content_type, byte_size, visibility,
          owner_device_id, access_token_hash, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        params.slug,
        cleanKey,
        params.title.slice(0, 120),
        params.kind,
        params.contentType,
        bytes.byteLength,
        visibility,
        params.ownerDeviceId ?? null,
        tokenHash,
        nowMs
      )
      .run();

    const baseClean = params.baseUrl.replace(/\/+$/, '');
    const liveUrl = `${baseClean}/api/artifacts/live/${encodeURIComponent(params.slug)}?token=${encodeURIComponent(token)}`;

    return {
      slug: params.slug,
      key: cleanKey,
      title: params.title,
      kind: params.kind,
      contentType: params.contentType,
      byteSize: bytes.byteLength,
      visibility,
      ownerDeviceId: params.ownerDeviceId ?? null,
      liveUrl,
      createdAtMs: nowMs,
    };
  }

  public async listArtifacts(baseUrl: string, limit = 12): Promise<R2ArtifactIndexRecord[]> {
    const res = await this.env.DB
      .prepare('SELECT * FROM r2_artifacts ORDER BY created_at_ms DESC LIMIT ?')
      .bind(limit)
      .all<any>();

    const baseClean = baseUrl.replace(/\/+$/, '');
    const items: R2ArtifactIndexRecord[] = [];
    for (const row of res.results ?? []) {
      const token = await this.signArtifactToken(row.slug);
      items.push({
        slug: row.slug,
        key: row.r2_key,
        title: row.title,
        kind: row.kind,
        contentType: row.content_type,
        byteSize: row.byte_size,
        visibility: row.visibility,
        ownerDeviceId: row.owner_device_id,
        liveUrl: `${baseClean}/api/artifacts/live/${encodeURIComponent(row.slug)}?token=${encodeURIComponent(token)}`,
        createdAtMs: row.created_at_ms,
      });
    }
    return items;
  }

  public async getArtifactBySlug(slug: string): Promise<{
    meta: {
      slug: string;
      r2_key: string;
      content_type: string;
      visibility: string;
      owner_device_id: string | null;
    };
    object: R2ObjectBody;
  } | null> {
    const meta = await this.env.DB
      .prepare('SELECT slug, r2_key, content_type, visibility, owner_device_id FROM r2_artifacts WHERE slug = ?')
      .bind(slug)
      .first<any>();
    if (!meta) return null;
    const obj = await this.env.MADAR_R2.get(meta.r2_key);
    if (!obj) return null;
    return { meta, object: obj };
  }

  public async getObjectByKey(rawKey: string): Promise<R2ObjectBody | null> {
    const cleanKey = sanitizeR2Key(rawKey);
    if (!cleanKey) return null;
    return this.env.MADAR_R2.get(cleanKey);
  }

  public async deletePrivateArtifact(slugOrKey: string): Promise<{ deleted: boolean; key?: string }> {
    const clean = slugOrKey.trim();
    if (!clean) return { deleted: false };
    const row = await this.env.DB
      .prepare('SELECT slug, r2_key FROM r2_artifacts WHERE slug = ? OR r2_key = ?')
      .bind(clean, clean)
      .first<{ slug: string; r2_key: string }>();

    const r2Key = row?.r2_key || sanitizeR2Key(clean);
    if (!r2Key) return { deleted: false };

    await this.env.MADAR_R2.delete(r2Key);
    if (row) {
      await this.env.DB.prepare('DELETE FROM r2_artifacts WHERE slug = ?').bind(row.slug).run();
    }
    return { deleted: Boolean(row) || true, key: r2Key };
  }

  public async getStorageSummary(): Promise<{
    bound: boolean;
    totalFiles: number;
    totalBytes: number;
    byKind: Record<string, { count: number; bytes: number }>;
  }> {
    const rows = await this.env.DB
      .prepare(
        'SELECT kind, COUNT(*) AS cnt, COALESCE(SUM(byte_size), 0) AS total_bytes FROM r2_artifacts GROUP BY kind'
      )
      .all<{ kind: string; cnt: number; total_bytes: number }>();

    let totalFiles = 0;
    let totalBytes = 0;
    const byKind: Record<string, { count: number; bytes: number }> = {};
    for (const r of rows.results ?? []) {
      const cnt = Number(r.cnt ?? 0);
      const bytes = Number(r.total_bytes ?? 0);
      totalFiles += cnt;
      totalBytes += bytes;
      byKind[r.kind] = { count: cnt, bytes };
    }
    return {
      bound: Boolean(this.env.MADAR_R2),
      totalFiles,
      totalBytes,
      byKind,
    };
  }

  public async createBackupManifest(baseUrl: string, note?: string): Promise<R2ArtifactIndexRecord> {
    const summary = await this.getStorageSummary();
    const artifacts = await this.listArtifacts(baseUrl, 50);
    const slug = `backup-manifest-${Date.now()}`;
    const manifest = {
      generatedAt: new Date().toISOString(),
      note: (note || 'نسخة احتياطية لفهرس ملفات مدار السحابية').slice(0, 200),
      summary,
      artifacts: artifacts.map((a) => ({
        slug: a.slug,
        key: a.key,
        title: a.title,
        kind: a.kind,
        byteSize: a.byteSize,
        createdAtMs: a.createdAtMs,
      })),
    };
    return this.putPrivateArtifact({
      slug,
      key: `backups/${slug}.json`,
      title: `نسخة فهرس R2 (${new Date().toISOString().slice(0, 10)})`,
      kind: 'file',
      content: JSON.stringify(manifest, null, 2),
      contentType: 'application/json; charset=utf-8',
      baseUrl,
      visibility: 'private',
    });
  }
}
