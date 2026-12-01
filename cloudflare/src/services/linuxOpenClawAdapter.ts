import { hmacSha256Hex, isSafeExternalUrl, randomHex, timingSafeEqualStr } from '../cryptoWeb.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { LinuxNodeRecord, MadarWorkerEnv } from '../types.ts';

const MAX_REPLAY_SKEW_MS = 5 * 60 * 1000; // +-300s

export class LinuxOpenClawAdapter {
  private readonly env: MadarWorkerEnv;
  private readonly store: D1AgentsAndInfraStore;
  private readonly fetchImpl: typeof fetch;

  constructor(env: MadarWorkerEnv, store: D1AgentsAndInfraStore, fetchImpl?: typeof fetch) {
    this.env = env;
    this.store = store;
    this.fetchImpl = fetchImpl ?? fetch.bind(globalThis);
  }

  public isLinuxBridgeConfigured(): boolean {
    const baseUrl = (this.env.LINUX_AGENT_BASE_URL || '').trim();
    return Boolean(baseUrl && isSafeExternalUrl(baseUrl));
  }

  public hasHmacSecret(): boolean {
    return Boolean((this.env.LINUX_AGENT_HMAC_SECRET || '').trim().length >= 16);
  }

  public async buildSignedHeaders(method: string, path: string, bodyStr: string): Promise<Record<string, string>> {
    const timestamp = String(Date.now());
    const nonce = randomHex(12);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Madar-Timestamp': timestamp,
      'X-Madar-Nonce': nonce,
    };
    const hmacSecret = (this.env.LINUX_AGENT_HMAC_SECRET || '').trim();
    if (hmacSecret) {
      const canonical = `${timestamp}.${nonce}.${method.toUpperCase()}.${path}.${bodyStr}`;
      headers['X-Madar-Signature'] = await hmacSha256Hex(hmacSecret, canonical);
    }
    const openclawToken = (this.env.OPENCLAW_GATEWAY_TOKEN || '').trim();
    if (openclawToken) {
      headers.Authorization = `Bearer ${openclawToken}`;
    }
    return headers;
  }

  public async verifySignedIncomingRequest(params: {
    method: string;
    path: string;
    bodyStr: string;
    timestampHeader?: string;
    nonceHeader?: string;
    signatureHeader?: string;
    bearerToken?: string;
  }): Promise<{ ok: true } | { ok: false; status: number; code: string; error: string }> {
    const hmacSecret = (this.env.LINUX_AGENT_HMAC_SECRET || '').trim();
    const gatewayToken = (this.env.OPENCLAW_GATEWAY_TOKEN || '').trim();

    if (!hmacSecret && !gatewayToken) {
      return {
        ok: false,
        status: 503,
        code: 'LINUX_BRIDGE_AUTH_NOT_CONFIGURED',
        error: 'أسرار الربط بين Cloudflare وخادم Linux/OpenClaw غير مضبوطة.',
      };
    }

    if (gatewayToken && params.bearerToken && !timingSafeEqualStr(params.bearerToken, gatewayToken)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_BEARER_TOKEN',
        error: 'رمز تفويض OpenClaw/Linux غير صالح.',
      };
    }

    if (hmacSecret) {
      const ts = Number((params.timestampHeader || '').trim());
      const nonce = (params.nonceHeader || '').trim();
      const sig = (params.signatureHeader || '').trim();
      if (!Number.isFinite(ts) || !nonce || !sig) {
        return {
          ok: false,
          status: 401,
          code: 'MISSING_HMAC_HEADERS',
          error: 'التوقيع الأمني (X-Madar-Timestamp / Nonce / Signature) مفقود.',
        };
      }
      if (Math.abs(Date.now() - ts) > MAX_REPLAY_SKEW_MS) {
        return {
          ok: false,
          status: 401,
          code: 'TIMESTAMP_EXPIRED',
          error: 'انتهت صلاحية الطابع الزمني للطلب الموقع.',
        };
      }
      const canonical = `${ts}.${nonce}.${params.method.toUpperCase()}.${params.path}.${params.bodyStr}`;
      const expectedSig = await hmacSha256Hex(hmacSecret, canonical);
      if (!timingSafeEqualStr(expectedSig, sig)) {
        return {
          ok: false,
          status: 401,
          code: 'INVALID_HMAC_SIGNATURE',
          error: 'فشل التحقق من توقيع HMAC-SHA256 للطلب الوارد.',
        };
      }
      const nonceAccepted = await this.store.consumeReplayNonce(nonce, 'linux_bridge', MAX_REPLAY_SKEW_MS);
      if (!nonceAccepted) {
        return {
          ok: false,
          status: 409,
          code: 'REPLAY_DETECTED',
          error: 'تم رفض الطلب بسبب تكرار Nonce (حماية Anti-Replay).',
        };
      }
    }

    return { ok: true };
  }

  public async registerHeartbeat(input: {
    nodeId: string;
    hostname: string;
    baseUrl: string;
    openclawStatus: string;
    capabilities?: string[];
    metrics?: Record<string, unknown>;
  }): Promise<LinuxNodeRecord> {
    const nowMs = Date.now();
    const record: LinuxNodeRecord = {
      nodeId: input.nodeId.trim().slice(0, 80) || 'linux-primary',
      hostname: input.hostname.trim().slice(0, 120) || 'linux-node',
      baseUrl: input.baseUrl.trim().slice(0, 240) || '',
      openclawStatus: input.openclawStatus.trim().slice(0, 40) || 'online',
      capabilities: Array.isArray(input.capabilities) ? input.capabilities.slice(0, 20).map(String) : ['openclaw', 'node_persistent'],
      metrics: input.metrics ?? {},
      lastHeartbeatMs: nowMs,
      createdAtMs: nowMs,
    };
    await this.store.upsertLinuxNode(record);
    return record;
  }

  public async forwardToLinuxNode(path: string, method: 'GET' | 'POST', bodyObj?: Record<string, unknown>): Promise<{
    ok: boolean;
    status: number;
    data?: Record<string, unknown>;
    error?: string;
  }> {
    const baseUrl = (this.env.LINUX_AGENT_BASE_URL || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !isSafeExternalUrl(baseUrl)) {
      return {
        ok: false,
        status: 503,
        error: 'عنوان خادم Linux المستقل (LINUX_AGENT_BASE_URL) غير مضبوط أو غير آمن.',
      };
    }

    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const headers = await this.buildSignedHeaders(method, path, bodyStr);

    try {
      const res = await this.fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: method === 'POST' ? bodyStr : undefined,
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok, status: res.status, data: json };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : 'تعذر الوصول إلى خادم Linux المستقل.',
      };
    }
  }
}
