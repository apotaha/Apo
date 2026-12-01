import { randomHex } from '../cryptoWeb.ts';
import type { R2StorageService } from './r2StorageService.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { MadarWorkerEnv, SemanticMemoryRecord } from '../types.ts';

export class VectorizeMemoryService {
  private readonly env: MadarWorkerEnv;
  private readonly store: D1AgentsAndInfraStore;
  private readonly r2: R2StorageService;

  constructor(env: MadarWorkerEnv, store: D1AgentsAndInfraStore, r2: R2StorageService) {
    this.env = env;
    this.store = store;
    this.r2 = r2;
  }

  public isVectorizeBound(): boolean {
    return Boolean(this.env.MADAR_VECTORIZE);
  }

  private async computeEmbedding(text: string): Promise<{ model: string; vector: number[] | null }> {
    const model = '@cf/baai/bge-m3';
    if (!this.env.AI) {
      return { model: 'metadata_keyword_fallback', vector: null };
    }
    try {
      const res = (await this.env.AI.run(model, { text: [text.slice(0, 2000)] })) as {
        data?: number[][];
      };
      const vec = res?.data?.[0];
      if (Array.isArray(vec) && vec.length > 0) {
        return { model, vector: vec };
      }
    } catch {
      // Fallback to D1 metadata search
    }
    return { model: 'metadata_keyword_fallback', vector: null };
  }

  public async upsertMemory(params: {
    projectId: string;
    agentId: string;
    title: string;
    content: string;
    tags?: string[];
    baseUrl: string;
  }): Promise<{ ok: true; item: SemanticMemoryRecord; vectorBackend: 'vectorize' | 'd1_metadata_fallback' }> {
    const projectId = params.projectId.trim().slice(0, 64) || 'default';
    const agentId = params.agentId.trim().slice(0, 64) || 'global';
    const namespaceKey = `${projectId}:${agentId}`;
    const id = `smem_${randomHex(6)}`;
    const nowMs = Date.now();

    let r2ObjectKey: string | null = null;
    if (params.content.length > 400 && this.env.MADAR_R2) {
      const stored = await this.r2.putPrivateArtifact({
        slug: id,
        key: `memory/${projectId}/${agentId}/${id}.txt`,
        title: params.title,
        kind: 'file',
        content: params.content,
        contentType: 'text/plain; charset=utf-8',
        baseUrl: params.baseUrl,
        visibility: 'private',
      });
      r2ObjectKey = stored.key;
    }

    const embed = await this.computeEmbedding(`${params.title}\n${params.content}`);
    let vectorIndexed = false;

    if (this.env.MADAR_VECTORIZE && embed.vector) {
      await this.env.MADAR_VECTORIZE.upsert([
        {
          id,
          values: embed.vector,
          namespace: namespaceKey,
          metadata: {
            projectId,
            agentId,
            title: params.title.slice(0, 120),
          },
        },
      ]);
      vectorIndexed = true;
    }

    const item: SemanticMemoryRecord = {
      id,
      projectId,
      agentId,
      namespaceKey,
      title: params.title.trim().slice(0, 180),
      contentPreview: params.content.trim().slice(0, 1000),
      r2ObjectKey,
      tags: Array.isArray(params.tags) ? params.tags.slice(0, 10).map((t) => String(t).trim()).filter(Boolean) : [],
      vectorIndexed,
      embeddingModel: embed.model,
      createdAtMs: nowMs,
    };

    await this.store.saveSemanticMemoryItem(item);
    return {
      ok: true,
      item,
      vectorBackend: vectorIndexed ? 'vectorize' : 'd1_metadata_fallback',
    };
  }

  public async searchMemory(params: {
    projectId: string;
    agentId: string;
    query: string;
    topK?: number;
  }): Promise<{
    ok: true;
    namespaceKey: string;
    mode: 'vectorize' | 'd1_metadata_fallback';
    matches: Array<SemanticMemoryRecord & { score: number }>;
  }> {
    const projectId = params.projectId.trim().slice(0, 64) || 'default';
    const agentId = params.agentId.trim().slice(0, 64) || 'global';
    const namespaceKey = `${projectId}:${agentId}`;
    const topK = Math.max(1, Math.min(20, Number(params.topK ?? 5)));

    const scopedItems = await this.store.listSemanticMemory(projectId, agentId, 100);

    if (this.env.MADAR_VECTORIZE) {
      const embed = await this.computeEmbedding(params.query);
      if (embed.vector) {
        const res = await this.env.MADAR_VECTORIZE.query(embed.vector, {
          topK,
          namespace: namespaceKey,
          returnMetadata: 'all',
        });
        const itemById = new Map(scopedItems.map((it) => [it.id, it]));
        const matches = (res.matches ?? [])
          .map((m) => {
            const item = itemById.get(m.id);
            if (!item || item.namespaceKey !== namespaceKey) return null;
            return { ...item, score: Number(m.score ?? 0) };
          })
          .filter((x): x is SemanticMemoryRecord & { score: number } => Boolean(x));

        return { ok: true, namespaceKey, mode: 'vectorize', matches };
      }
    }

    const terms = params.query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

    const scored = scopedItems.map((item) => {
      const hay = `${item.title} ${item.contentPreview} ${item.tags.join(' ')}`.toLowerCase();
      let hits = 0;
      for (const term of terms) {
        if (hay.includes(term)) hits += 1;
      }
      const score = terms.length > 0 ? Number((hits / terms.length).toFixed(3)) : 1;
      return { ...item, score };
    });

    const filtered = (terms.length > 0 ? scored.filter((s) => s.score > 0) : scored)
      .sort((a, b) => b.score - a.score || b.createdAtMs - a.createdAtMs)
      .slice(0, topK);

    return {
      ok: true,
      namespaceKey,
      mode: 'd1_metadata_fallback',
      matches: filtered,
    };
  }
}
