import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createMadarCloudflareApp,
  MadarAgentDO,
  MadarDeviceHub,
} from '../cloudflare/src/index.ts';
import { hmacSha256Hex } from '../cloudflare/src/cryptoWeb.ts';
import { handleMadarQueueBatch } from '../cloudflare/src/queues/madarQueueHandler.ts';
import { D1AgentsAndInfraStore } from '../cloudflare/src/stores/d1AgentsAndInfraStore.ts';
import type { MadarQueueMessage, MadarWorkerEnv } from '../cloudflare/src/types.ts';

// ---------------------------------------------------------------------------
// Real SQLite-backed Cloudflare D1 Adapter (executes actual D1 migration SQL)
// ---------------------------------------------------------------------------
function createD1FromSqlite(migrationSql: string): {
  db: D1Database;
  rawSql: DatabaseSync;
} {
  const rawSql = new DatabaseSync(':memory:');
  rawSql.exec(migrationSql);

  const makeStatement = (query: string, boundArgs: unknown[] = []): D1PreparedStatement => {
    const stmtProxy: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return makeStatement(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = rawSql.prepare(query);
        const row = stmt.get(...(boundArgs as any[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const stmt = rawSql.prepare(query);
        const res = stmt.run(...(boundArgs as any[]));
        return {
          success: true,
          results: [] as T[],
          meta: {
            duration: 1,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
            changed_db: Number(res.changes ?? 0) > 0,
            changes: Number(res.changes ?? 0),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const stmt = rawSql.prepare(query);
        const rows = stmt.all(...(boundArgs as any[])) as T[];
        return {
          success: true,
          results: rows,
          meta: {
            duration: 1,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        const stmt = rawSql.prepare(query);
        const rows = stmt.all(...(boundArgs as any[])) as Record<string, unknown>[];
        return rows.map((r) => Object.values(r) as unknown as T);
      },
    };
    return stmtProxy;
  };

  const db: D1Database = {
    prepare(query: string) {
      return makeStatement(query, []);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      for (const s of statements) {
        out.push(await s.all<T>());
      }
      return out;
    },
    async exec(query: string): Promise<D1ExecResult> {
      rawSql.exec(query);
      return { count: 1, duration: 1 };
    },
    async withSession(): Promise<any> {
      return db;
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
  };

  return { db, rawSql };
}

// ---------------------------------------------------------------------------
// In-Memory Cloudflare R2 Bucket Adapter
// ---------------------------------------------------------------------------
function createMemoryR2Bucket(): R2Bucket {
  const store = new Map<
    string,
    {
      bytes: Uint8Array;
      httpMetadata?: R2HTTPMetadata;
      customMetadata?: Record<string, string>;
      uploaded: Date;
    }
  >();

  return {
    async put(key: string, value: any, options?: R2PutOptions) {
      let bytes: Uint8Array;
      if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = value;
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        bytes = new TextEncoder().encode(String(value ?? ''));
      }
      const entry = {
        bytes,
        httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
        customMetadata: options?.customMetadata,
        uploaded: new Date(),
      };
      store.set(key, entry);
      return {
        key,
        version: 'v1',
        size: bytes.byteLength,
        etag: 'etag-test',
        httpEtag: '"etag-test"',
        uploaded: entry.uploaded,
        checksums: {} as R2Checksums,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        writeHttpMetadata() {},
      } as R2Object;
    },
    async get(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      const bodyStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes);
          controller.close();
        },
      });
      return {
        key,
        version: 'v1',
        size: entry.bytes.byteLength,
        etag: 'etag-test',
        httpEtag: '"etag-test"',
        uploaded: entry.uploaded,
        checksums: {} as R2Checksums,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        body: bodyStream,
        bodyUsed: false,
        async arrayBuffer() {
          return entry.bytes.buffer.slice(
            entry.bytes.byteOffset,
            entry.bytes.byteOffset + entry.bytes.byteLength
          );
        },
        async text() {
          return new TextDecoder().decode(entry.bytes);
        },
        async json<T = unknown>() {
          return JSON.parse(new TextDecoder().decode(entry.bytes)) as T;
        },
        async blob() {
          return new Blob([entry.bytes as unknown as BlobPart]);
        },
        async bytes() {
          return entry.bytes;
        },
        writeHttpMetadata() {},
      } as unknown as R2ObjectBody;
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      list.forEach((k) => store.delete(k));
    },
    async head(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key,
        version: 'v1',
        size: entry.bytes.byteLength,
        etag: 'etag-test',
        httpEtag: '"etag-test"',
        uploaded: entry.uploaded,
        checksums: {} as R2Checksums,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        writeHttpMetadata() {},
      } as R2Object;
    },
    async list(opts?: R2ListOptions) {
      const prefix = opts?.prefix ?? '';
      const limit = opts?.limit ?? 1000;
      const objects = Array.from(store.entries())
        .filter(([k]) => !prefix || k.startsWith(prefix))
        .slice(0, limit)
        .map(([key, entry]) => ({
          key,
          version: 'v1',
          size: entry.bytes.byteLength,
          etag: 'etag-test',
          httpEtag: '"etag-test"',
          uploaded: entry.uploaded,
          checksums: {} as R2Checksums,
          httpMetadata: entry.httpMetadata,
          customMetadata: entry.customMetadata,
          writeHttpMetadata() {},
        })) as unknown as R2Object[];
      return { objects, truncated: false, delimitedPrefixes: [] };
    },
    async createMultipartUpload() {
      throw new Error('Not implemented in test harness');
    },
    resumeMultipartUpload() {
      throw new Error('Not implemented in test harness');
    },
  };
}

// ---------------------------------------------------------------------------
// Workers WebSocketPair & Hibernation DurableObjectNamespace Test Harness
// ---------------------------------------------------------------------------
class MockEdgeWebSocket {
  public readyState = 1; // OPEN
  public accepted = false;
  public closedCode: number | null = null;
  public closedReason: string | null = null;
  public receivedFrames: string[] = [];
  private attachment: unknown = null;
  private peer: MockEdgeWebSocket | null = null;
  private listeners = new Map<string, Array<(ev: any) => void>>();
  public hubHandler: MadarDeviceHub | null = null;

  public setPeer(peer: MockEdgeWebSocket) {
    this.peer = peer;
  }

  public accept() {
    this.accepted = true;
  }

  public serializeAttachment(val: unknown) {
    this.attachment = val;
  }

  public deserializeAttachment() {
    return this.attachment;
  }

  public addEventListener(event: string, fn: (ev: any) => void) {
    const arr = this.listeners.get(event) ?? [];
    arr.push(fn);
    this.listeners.set(event, arr);
  }

  public send(data: string | ArrayBuffer) {
    if (this.readyState !== 1) return;
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    if (this.peer) {
      this.peer.receivedFrames.push(text);
      for (const fn of this.peer.listeners.get('message') ?? []) {
        fn({ data: text });
      }
    }
  }

  public async sendFromClientToHub(data: string) {
    if (this.peer?.hubHandler) {
      await this.peer.hubHandler.webSocketMessage(this.peer as unknown as WebSocket, data);
    }
  }

  public close(code = 1000, reason = '') {
    this.readyState = 3; // CLOSED
    this.closedCode = code;
    this.closedReason = reason;
    if (this.peer) {
      this.peer.readyState = 3;
      this.peer.closedCode = code;
      this.peer.closedReason = reason;
      for (const fn of this.peer.listeners.get('close') ?? []) {
        fn({ code, reason });
      }
    }
  }
}

class MockWebSocketPair {
  public 0: MockEdgeWebSocket;
  public 1: MockEdgeWebSocket;

  constructor() {
    const a = new MockEdgeWebSocket();
    const b = new MockEdgeWebSocket();
    a.setPeer(b);
    b.setPeer(a);
    this[0] = a;
    this[1] = b;
  }
}

function installGlobalWebSocketPair() {
  if (!(globalThis as any).WebSocketPair) {
    (globalThis as any).WebSocketPair = MockWebSocketPair;
  }
  const OrigResponse = globalThis.Response;
  if (!(OrigResponse as any).__madar101Patched) {
    const PatchedResponse = function (
      body?: BodyInit | null,
      init?: ResponseInit & { webSocket?: unknown }
    ) {
      if (init && init.status === 101) {
        const fakeRes = {
          status: 101,
          statusText: 'Switching Protocols',
          ok: false,
          headers: new Headers(init.headers),
          webSocket: init.webSocket,
          body: null,
          bodyUsed: false,
          clone() {
            return fakeRes;
          },
        };
        Object.setPrototypeOf(fakeRes, OrigResponse.prototype);
        return fakeRes as unknown as Response;
      }
      return new OrigResponse(body, init);
    } as unknown as typeof Response;
    PatchedResponse.prototype = OrigResponse.prototype;
    PatchedResponse.json = OrigResponse.json.bind(OrigResponse);
    PatchedResponse.redirect = OrigResponse.redirect.bind(OrigResponse);
    PatchedResponse.error = OrigResponse.error.bind(OrigResponse);
    (PatchedResponse as any).__madar101Patched = true;
    globalThis.Response = PatchedResponse;
  }
}

function createMockDurableObjectNamespace(getEnv: () => MadarWorkerEnv): DurableObjectNamespace {
  installGlobalWebSocketPair();
  let hubInstance: MadarDeviceHub | null = null;
  const acceptedSockets: Array<{ ws: MockEdgeWebSocket; tags: string[] }> = [];

  const state = {
    id: { toString: () => 'do-madar-hub-test', equals: () => true, name: 'madar-primary-hub' },
    storage: {} as DurableObjectStorage,
    acceptWebSocket(ws: WebSocket, tags: string[] = []) {
      const mockWs = ws as unknown as MockEdgeWebSocket;
      mockWs.accepted = true;
      mockWs.hubHandler = hubInstance;
      acceptedSockets.push({ ws: mockWs, tags });
    },
    getWebSockets(tag?: string) {
      return acceptedSockets
        .filter((item) => item.ws.readyState === 1 && (!tag || item.tags.includes(tag)))
        .map((item) => item.ws as unknown as WebSocket);
    },
    waitUntil() {},
    blockConcurrencyWhile: async <T>(cb: () => Promise<T>) => cb(),
  } as unknown as DurableObjectState;

  return {
    idFromName(name: string) {
      return { toString: () => `id:${name}`, equals: () => true, name } as DurableObjectId;
    },
    idFromString(hex: string) {
      return { toString: () => hex, equals: () => true } as DurableObjectId;
    },
    newUniqueId() {
      return { toString: () => 'unique', equals: () => true } as DurableObjectId;
    },
    get() {
      if (!hubInstance) {
        hubInstance = new MadarDeviceHub(state, getEnv());
      }
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(String(input), init);
          return hubInstance!.fetch(req);
        },
      } as unknown as DurableObjectStub;
    },
    jurisdiction() {
      return this;
    },
  } as unknown as DurableObjectNamespace;
}

function createMemoryKvNamespace(): KVNamespace {
  const kvStore = new Map<string, { value: string; metadata?: unknown; expiration?: number }>();
  return {
    async get(key: string, type?: any) {
      const entry = kvStore.get(key);
      if (!entry) return null;
      if (type === 'json') return JSON.parse(entry.value);
      return entry.value;
    },
    async put(key: string, value: string | ArrayBuffer | ReadableStream, options?: KVNamespacePutOptions) {
      const str = typeof value === 'string' ? value : new TextDecoder().decode(value as ArrayBuffer);
      const expiration = options?.expirationTtl ? Math.floor(Date.now() / 1000) + options.expirationTtl : undefined;
      kvStore.set(key, { value: str, metadata: options?.metadata, expiration });
    },
    async delete(key: string) {
      kvStore.delete(key);
    },
    async list(options?: KVNamespaceListOptions) {
      const prefix = options?.prefix ?? '';
      const limit = options?.limit ?? 1000;
      const keys = Array.from(kvStore.entries())
        .filter(([k]) => !prefix || k.startsWith(prefix))
        .slice(0, limit)
        .map(([name, entry]) => ({
          name,
          expiration: entry.expiration,
          metadata: entry.metadata,
        }));
      return { keys, list_complete: true, cacheStatus: null };
    },
    async getWithMetadata() {
      return { value: null, metadata: null, cacheStatus: null };
    },
  } as unknown as KVNamespace;
}

function createMockAgentDoNamespace(getEnv: () => MadarWorkerEnv): DurableObjectNamespace {
  const instances = new Map<string, MadarAgentDO>();
  return {
    idFromName(name: string) {
      return { toString: () => `agent:${name}`, equals: () => true, name } as DurableObjectId;
    },
    idFromString(hex: string) {
      return { toString: () => hex, equals: () => true } as DurableObjectId;
    },
    newUniqueId() {
      return { toString: () => `agent:${Date.now()}`, equals: () => true } as DurableObjectId;
    },
    get(id: DurableObjectId) {
      const key = id.toString();
      if (!instances.has(key)) {
        const storageMap = new Map<string, unknown>();
        const storage = {
          async get(k: string) {
            return storageMap.get(k);
          },
          async put(k: string, v: unknown) {
            storageMap.set(k, v);
          },
          async delete(k: string) {
            return storageMap.delete(k);
          },
        } as unknown as DurableObjectStorage;
        const state = {
          id,
          storage,
          acceptWebSocket() {},
          getWebSockets() {
            return [];
          },
          waitUntil() {},
          blockConcurrencyWhile: async <T>(cb: () => Promise<T>) => cb(),
        } as unknown as DurableObjectState;
        instances.set(key, new MadarAgentDO(state, getEnv()));
      }
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          const req = input instanceof Request ? input : new Request(String(input), init);
          return instances.get(key)!.fetch(req);
        },
      } as unknown as DurableObjectStub;
    },
    jurisdiction() {
      return this;
    },
  } as unknown as DurableObjectNamespace;
}

function createMemoryQueue(): { queue: Queue<MadarQueueMessage>; sentMessages: MadarQueueMessage[] } {
  const sentMessages: MadarQueueMessage[] = [];
  const queue = {
    async send(body: MadarQueueMessage) {
      sentMessages.push(body);
    },
    async sendBatch(batch: Array<{ body: MadarQueueMessage }>) {
      for (const item of batch) sentMessages.push(item.body);
    },
  } as unknown as Queue<MadarQueueMessage>;
  return { queue, sentMessages };
}

function createWorkerHarness(options: {
  envOverrides?: Partial<MadarWorkerEnv>;
  fetchImpl?: typeof fetch;
  now?: () => number;
} = {}) {
  const migration1Path = path.resolve(
    process.cwd(),
    'cloudflare/migrations/0001_initial_madar_schema.sql'
  );
  const migration2Path = path.resolve(
    process.cwd(),
    'cloudflare/migrations/0002_madar_cloud_agents_platform.sql'
  );
  const migration3Path = path.resolve(
    process.cwd(),
    'cloudflare/migrations/0003_madar_telegram_factory.sql'
  );
  const migrationSql = `${fs.readFileSync(migration1Path, 'utf8')}\n${fs.readFileSync(migration2Path, 'utf8')}\n${fs.readFileSync(migration3Path, 'utf8')}`;
  const { db, rawSql } = createD1FromSqlite(migrationSql);
  const r2 = createMemoryR2Bucket();
  const kv = createMemoryKvNamespace();
  const { queue, sentMessages } = createMemoryQueue();

  let env!: MadarWorkerEnv;
  const doNamespace = createMockDurableObjectNamespace(() => env);
  const agentDoNamespace = createMockAgentDoNamespace(() => env);

  env = {
    DB: db,
    MADAR_KV: kv,
    MADAR_R2: r2,
    MADAR_DEVICE_HUB: doNamespace,
    MADAR_AGENT_DO: agentDoNamespace,
    MADAR_AGENT_QUEUE: queue,
    ENVIRONMENT: 'test',
    ALLOWED_ORIGINS: 'https://madar-app.pages.dev,http://localhost:3000',
    MADAR_KEYS_MASTER_KEY: 'madar-cf-test-master-key-32-chars-minimum!!',
    MADAR_PAIRING_PEPPER: 'madar-cf-test-pairing-pepper-32-chars-min!!',
    MADAR_R2_SIGNING_SECRET: 'madar-cf-test-r2-signing-secret-32-chars!!',
    MADAR_ADMIN_PASSCODE: 'CfTestAdmin#2026',
    ...options.envOverrides,
  };

  const app = createMadarCloudflareApp({
    fetchImpl: options.fetchImpl,
    now: options.now,
  });

  const execCtx: ExecutionContext = {
    waitUntil() {},
    passThroughOnException() {},
    props: {},
  };

  async function req(
    pathname: string,
    init: RequestInit = {}
  ): Promise<Response> {
    const request = new Request(`https://madar-worker.example.com${pathname}`, init);
    return app.fetch(request, env, execCtx);
  }

  async function jsonReq(
    pathname: string,
    init: RequestInit = {}
  ): Promise<{ status: number; headers: Headers; body: any }> {
    const res = await req(pathname, init);
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // keep raw text
    }
    return { status: res.status, headers: res.headers, body: parsed };
  }

  async function loginAdmin(passcode = 'CfTestAdmin#2026'): Promise<string> {
    const res = await jsonReq('/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    return String(res.body.token);
  }

  async function pairAndroidDevice(deviceId = 'dev-cf-pixel9', deviceName = 'Pixel 9 Pro') {
    const created = await jsonReq('/api/auth/pairing/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountLabel: 'حساب العميد', expectedDeviceName: deviceName }),
    });
    assert.equal(created.status, 201);
    const exchanged = await jsonReq('/api/auth/pairing/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: created.body.pairingCode,
        deviceId,
        deviceName,
        appVersion: '5.0.0',
      }),
    });
    assert.equal(exchanged.status, 200);
    return {
      pairingCode: String(created.body.pairingCode),
      requestId: String(created.body.requestId),
      sessionId: String(exchanged.body.sessionId),
      accessToken: String(exchanged.body.accessToken),
      refreshToken: String(exchanged.body.refreshToken),
      deviceId,
    };
  }

  return {
    app,
    env,
    db,
    rawSql,
    r2,
    kv,
    queue,
    sentMessages,
    req,
    jsonReq,
    loginAdmin,
    pairAndroidDevice,
  };
}

// ---------------------------------------------------------------------------
// Tests 1–10
// ---------------------------------------------------------------------------

test('1. D1 schema migration creates all Madar tables and records schema version', () => {
  const harness = createWorkerHarness();
  const tables = harness.rawSql
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
    .all() as Array<{ name: string }>;
  const names = new Set(tables.map((t) => t.name));

  const requiredTables = [
    'd1_schema_version',
    'pairing_requests',
    'device_sessions',
    'android_control_logs',
    'android_security_reports',
    'workspace_chat_messages',
    'workspace_synced_state',
    'device_live_status',
    'remote_device_commands',
    'provider_keys',
    'provider_key_events',
    'suppressed_env_keys',
    'admin_auth_credentials',
    'admin_sessions',
    'provider_rotation_state',
    'r2_artifacts',
    'background_pending_alerts',
    'incoming_whatsapp_messages',
    'secretary_call_logs',
    'android_device_telemetry',
  ];

  for (const t of requiredTables) {
    assert.ok(names.has(t), `Missing D1 table: ${t}`);
  }
});

test('2. Strict CORS allowlist (never wildcard *) & Cache-Control: no-store on auth routes', async () => {
  const harness = createWorkerHarness();

  const allowedRes = await harness.req('/api/health', {
    headers: { Origin: 'https://madar-app.pages.dev' },
  });
  assert.equal(allowedRes.status, 200);
  assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://madar-app.pages.dev');

  const blockedRes = await harness.req('/api/health', {
    headers: { Origin: 'https://evil-attacker.example.com' },
  });
  assert.equal(blockedRes.status, 200);
  assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);

  const authStatus = await harness.req('/api/admin/auth/status');
  assert.equal(authStatus.headers.get('cache-control'), 'no-store');
});

test('3. Admin vault auth: setup required (412), login, unauthorized rejection (401), and logout', async () => {
  const harness = createWorkerHarness({
    envOverrides: { MADAR_ADMIN_PASSCODE: '' },
  });

  const beforeSetup = await harness.jsonReq('/api/keys/gemini');
  assert.equal(beforeSetup.status, 412);
  assert.equal(beforeSetup.body.code, 'VAULT_PASSCODE_NOT_SET');

  const setup = await harness.jsonReq('/api/admin/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'StrongMadarPass#99' }),
  });
  assert.equal(setup.status, 201);
  assert.ok(setup.body.token);

  const wrongLogin = await harness.jsonReq('/api/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'WrongPass123' }),
  });
  assert.equal(wrongLogin.status, 401);

  const unauthKeys = await harness.jsonReq('/api/keys/gemini');
  assert.equal(unauthKeys.status, 401);
  assert.equal(unauthKeys.body.code, 'ADMIN_AUTH_REQUIRED');

  const authKeys = await harness.jsonReq('/api/keys/gemini', {
    headers: { Authorization: `Bearer ${setup.body.token}` },
  });
  assert.equal(authKeys.status, 200);

  await harness.jsonReq('/api/admin/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${setup.body.token}` },
  });

  const afterLogout = await harness.jsonReq('/api/keys/gemini', {
    headers: { Authorization: `Bearer ${setup.body.token}` },
  });
  assert.equal(afterLogout.status, 401);
});

test('4. Device pairing: single-use code consumption, refresh token rotation, and reuse revocation', async () => {
  const harness = createWorkerHarness();
  const paired = await harness.pairAndroidDevice('dev-reuse-check', 'Samsung S24');

  // Re-using single-use pairing code must fail with 409 ALREADY_USED
  const reuseCode = await harness.jsonReq('/api/auth/pairing/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairingCode: paired.pairingCode,
      deviceId: 'dev-attacker',
      deviceName: 'Attacker Device',
    }),
  });
  assert.equal(reuseCode.status, 409);
  assert.equal(reuseCode.body.code, 'ALREADY_USED');

  // Refresh session rotates both access & refresh tokens
  const refreshed = await harness.jsonReq('/api/auth/session/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      refreshToken: paired.refreshToken,
      deviceId: paired.deviceId,
    }),
  });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.body.accessToken, paired.accessToken);
  assert.notEqual(refreshed.body.refreshToken, paired.refreshToken);

  // Reusing OLD refresh token triggers theft/reuse revocation across entire session!
  const reuseRefresh = await harness.jsonReq('/api/auth/session/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      refreshToken: paired.refreshToken,
      deviceId: paired.deviceId,
    }),
  });
  assert.equal(reuseRefresh.status, 401);
  assert.equal(reuseRefresh.body.code, 'REFRESH_TOKEN_REUSED');

  // Verify the newly rotated access token is ALSO revoked now
  const verifyAfterRevoke = await harness.jsonReq('/api/auth/session/verify', {
    headers: { Authorization: `Bearer ${refreshed.body.accessToken}` },
  });
  assert.equal(verifyAfterRevoke.status, 401);
});

test('5. D1 encrypted AI key vault (AES-256-GCM), provider isolation, and suppressed_env_keys', async () => {
  const rawSeedGemini = 'AIzaSySeedEnvGeminiKeyValue1234567890';
  const harness = createWorkerHarness({
    envOverrides: { GEMINI_API_KEY: rawSeedGemini },
  });
  const adminToken = await harness.loginAdmin();

  const rawVaultGem = 'AIzaSyManualVaultGeminiKey_SecretXYZ987654';
  const rawVaultGroq = 'gsk_testGroqVaultKey_SecretABCDEF123456';
  const rawVaultEleven = 'sk_testElevenVaultKey_Secret1234567890';

  const rGem = await harness.jsonReq('/api/keys/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: rawVaultGem, label: 'Main Gemini' }),
  });
  assert.equal(rGem.status, 201);

  // Cross-provider validation: Gemini key rejected under Groq
  const rCross = await harness.jsonReq('/api/keys/groq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: rawVaultGem, label: 'Wrong Provider' }),
  });
  assert.equal(rCross.status, 400);

  // Duplicate rejected (409)
  const rDup = await harness.jsonReq('/api/keys/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: rawVaultGem, label: 'Dup' }),
  });
  assert.equal(rDup.status, 409);

  await harness.jsonReq('/api/keys/groq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: rawVaultGroq, label: 'Groq Main' }),
  });
  await harness.jsonReq('/api/keys/elevenlabs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: rawVaultEleven, label: 'Eleven Main' }),
  });

  // Verify raw SQLite rows store AES-256-GCM ciphertext and NEVER contain plaintext keys
  const rows = harness.rawSql
    .prepare('SELECT id, provider, source, masked_hint, encrypted_payload FROM provider_keys')
    .all() as Array<{
    id: string;
    provider: string;
    source: string;
    masked_hint: string;
    encrypted_payload: string;
  }>;
  assert.equal(rows.length, 4);
  for (const row of rows) {
    const payload = JSON.parse(row.encrypted_payload) as {
      v: number;
      iv: string;
      tag: string;
      ct: string;
    };
    assert.equal(payload.v, 1);
    assert.ok(payload.iv && payload.tag && payload.ct);
    assert.ok(!row.encrypted_payload.includes(rawVaultGem));
    assert.ok(!row.encrypted_payload.includes(rawVaultGroq));
    assert.ok(!row.encrypted_payload.includes(rawVaultEleven));
    assert.ok(!row.masked_hint.includes('Secret'));
  }

  // Delete seeded env key and confirm it stays suppressed on subsequent requests
  const seedRow = rows.find((r) => r.source === 'env_seed');
  assert.ok(seedRow);
  const delRes = await harness.jsonReq(`/api/keys/gemini/${seedRow.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(delRes.status, 200);

  const listAfter = await harness.jsonReq('/api/keys/gemini', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(listAfter.body.keys.length, 1);
  assert.equal(listAfter.body.keys[0].label, 'Main Gemini');
});

test('6. Multi-provider AI rotation, failover, cooldown recovery & ElevenLabs strict NON-RETRY on stream abort', async () => {
  let fakeNow = 1_700_000_000_000;
  const geminiCalls: Array<{ url: string; key: string | null }> = [];
  const groqCalls: Array<{ key: string | null }> = [];
  const elevenCalls: Array<{ url: string; key: string | null }> = [];

  let mode: 'failover_gemini_groq' | 'eleven_200_stream_abort' | 'eleven_abort_error' =
    'failover_gemini_groq';

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));

    if (url.includes('generativelanguage.googleapis.com')) {
      const apiKey = headers.get('x-goog-api-key');
      geminiCalls.push({ url, key: apiKey });
      if (apiKey?.includes('Key1')) {
        return new Response('rate limited', { status: 429, headers: { 'retry-after': '30' } });
      }
      return Response.json({
        candidates: [{ content: { parts: [{ text: 'الرد نجح من المفتاح التاني' }] } }],
      });
    }

    if (url.includes('api.groq.com')) {
      const auth = headers.get('authorization');
      groqCalls.push({ key: auth });
      if (auth?.includes('GroqBad1')) {
        return new Response(
          JSON.stringify({ error: { message: 'invalid_api_key GroqBad1_Secret' } }),
          { status: 401 }
        );
      }
      return Response.json({
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'Groq ok via key #2' } }],
      });
    }

    if (url.includes('api.elevenlabs.io/v1/voices')) {
      return Response.json({ voices: [{ voice_id: 'ar-fem-1', name: 'Noura', labels: { gender: 'female', language: 'ar' } }] });
    }

    if (url.includes('api.elevenlabs.io/v1/text-to-speech')) {
      const key = headers.get('xi-api-key');
      elevenCalls.push({ url, key });
      if (mode === 'eleven_200_stream_abort') {
        // Return HTTP 200 whose arrayBuffer() fails mid-stream!
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          async arrayBuffer() {
            throw new Error('STREAM_READ_FAILED mid-chunk');
          },
        } as unknown as Response;
      }
      if (mode === 'eleven_abort_error') {
        throw Object.assign(new Error('The operation was aborted due to timeout'), {
          name: 'AbortError',
        });
      }
    }

    return new Response('Not Found', { status: 404 });
  };

  const harness = createWorkerHarness({ fetchImpl: mockFetch, now: () => fakeNow });
  const adminToken = await harness.loginAdmin();

  await harness.jsonReq('/api/keys/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'AIzaTestGemKey1_RateLimitValue999', label: 'Gem 1' }),
  });
  await harness.jsonReq('/api/keys/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'AIzaTestGemKey2_HealthyValue999', label: 'Gem 2' }),
  });

  // Trigger Gemini via /api/system/vision-voice-diagnostics?liveTest=1
  const gemDiag = await harness.jsonReq('/api/system/vision-voice-diagnostics?liveTest=1');
  assert.equal(gemDiag.status, 200);
  assert.equal(gemDiag.body.geminiLiveOk, true);
  assert.equal(geminiCalls.length, 2);
  // Confirm API key sent via x-goog-api-key header, NOT URL query param
  assert.ok(!geminiCalls[0].url.includes('AIzaTestGemKey1'));

  // Advance clock beyond 30s retry-after and verify Key1 auto-recovers on next check
  fakeNow += 40_000;
  const gemListRecovered = await harness.jsonReq('/api/keys/gemini', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(gemListRecovered.body.summary.activeCount, 2);

  // Groq failover + secret redaction check
  await harness.jsonReq('/api/keys/groq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'gsk_GroqBad1_SecretValue123456', label: 'Groq 1' }),
  });
  await harness.jsonReq('/api/keys/groq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'gsk_GroqGood2_SecretValue123456', label: 'Groq 2' }),
  });

  const groqChat = await harness.jsonReq('/api/groq/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'اختبار التدوير على Cloudflare' }),
  });
  assert.equal(groqChat.status, 200);
  assert.equal(groqChat.body.text, 'Groq ok via key #2');
  assert.equal(groqCalls.length, 2);

  const groqAfter = await harness.jsonReq('/api/keys/groq', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const invalidGroq = groqAfter.body.keys.find((k: any) => k.label === 'Groq 1');
  assert.equal(invalidGroq.status, 'invalid');
  assert.ok(!(invalidGroq.lastError || '').includes('GroqBad1_Secret'));

  // ElevenLabs NON-RETRY invariant: add TWO ElevenLabs keys, abort HTTP 200 stream on first key
  await harness.jsonReq('/api/keys/elevenlabs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'sk_eleven_key_1_abcdefghijklmnop', label: 'Eleven 1' }),
  });
  await harness.jsonReq('/api/keys/elevenlabs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ apiKey: 'sk_eleven_key_2_abcdefghijklmnop', label: 'Eleven 2' }),
  });

  mode = 'eleven_200_stream_abort';
  elevenCalls.length = 0;
  const ttsRes1 = await harness.jsonReq('/api/voice/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'أهلاً بحضرتك يا فندم', persona: 'egyptian_female' }),
  });
  assert.equal(ttsRes1.status, 200);
  assert.equal(ttsRes1.body.engine, 'browser_speech');
  assert.equal(ttsRes1.body.ambiguousExecution, true);
  assert.equal(elevenCalls.length, 1, 'MUST NOT retry ElevenLabs TTS on another key after HTTP 200 stream abort');

  // Advance clock & test post-send AbortError timeout also does NOT retry across keys
  fakeNow += 30_000;
  mode = 'eleven_abort_error';
  elevenCalls.length = 0;
  const ttsRes2 = await harness.jsonReq('/api/voice/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'اختبار المهلة', persona: 'young_man' }),
  });
  assert.equal(ttsRes2.body.ambiguousExecution, true);
  assert.equal(elevenCalls.length, 1, 'MUST NOT retry ElevenLabs TTS on another key after post-send AbortError');
});

test('7. R2 private-by-default upload, anonymous access denied, path traversal blocked, signed/Bearer allowed', async () => {
  const harness = createWorkerHarness();
  const adminToken = await harness.loginAdmin();

  const badKey = await harness.jsonReq('/api/cloudflare/r2/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: '../secret/escape.html', htmlContent: '<h1>bad</h1>' }),
  });
  assert.equal(badKey.status, 400);

  const upload = await harness.jsonReq('/api/cloudflare/r2/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'تطبيق خاص للعميد',
      kind: 'web_app',
      htmlContent: '<html><body><h1>تطبيق مدار الخاص</h1></body></html>',
    }),
  });
  assert.equal(upload.status, 200);
  assert.equal(upload.body.storedInR2, true);
  assert.equal(upload.body.visibility, 'private');

  const slug = String(upload.body.slug);
  const key = String(upload.body.key);

  // Anonymous request without token or Bearer must be rejected
  const anonArtifact = await harness.jsonReq(`/api/artifacts/live/${slug}`);
  assert.equal(anonArtifact.status, 403);
  assert.equal(anonArtifact.body.code, 'ARTIFACT_AUTH_REQUIRED');

  const anonRaw = await harness.jsonReq(`/api/r2/object/${key}`);
  assert.equal(anonRaw.status, 401);
  assert.equal(anonRaw.body.code, 'R2_PRIVATE_ACCESS_DENIED');

  // Signed liveUrl works
  const liveUrlObj = new URL(upload.body.liveUrl);
  const signedArtifact = await harness.req(liveUrlObj.pathname + liveUrlObj.search);
  assert.equal(signedArtifact.status, 200);
  const html = await signedArtifact.text();
  assert.ok(html.includes('تطبيق مدار الخاص'));

  // Admin Bearer token also works on raw object endpoint
  const adminRaw = await harness.req(`/api/r2/object/${key}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminRaw.status, 200);
});

test('8. Durable Object (MadarDeviceHub): WSS auth, command dispatch + deduplication, Kill Switch block, Android approval gate & live revoke', async () => {
  const harness = createWorkerHarness();
  const paired = await harness.pairAndroidDevice('dev-hub-pixel', 'Pixel Hub');

  // Unauthenticated WS upgrade rejected (401)
  const unauthWs = await harness.jsonReq('/api/android/ws', {
    headers: { Upgrade: 'websocket', Authorization: 'Bearer bad-token' },
  });
  assert.equal(unauthWs.status, 401);

  // Authenticated WS upgrade succeeds (101)
  const wsRes = await harness.req('/api/android/ws', {
    headers: {
      Upgrade: 'websocket',
      Authorization: `Bearer ${paired.accessToken}`,
    },
  });
  assert.equal(wsRes.status, 101);
  const clientWs = (wsRes as unknown as { webSocket: MockEdgeWebSocket }).webSocket;
  assert.ok(clientWs);
  assert.equal(clientWs.receivedFrames.length, 1);
  assert.equal(JSON.parse(clientWs.receivedFrames[0]).type, 'connected');

  // Dispatch remote command with Idempotency-Key -> status MUST stay 'dispatched' (never executed without Android approval!)
  const dispatch1 = await harness.jsonReq(`/api/web/devices/${paired.deviceId}/command`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem-open-wa-1',
    },
    body: JSON.stringify({ commandText: 'افتح واتساب وابعت ملخص للعميد' }),
  });
  assert.equal(dispatch1.status, 202);
  assert.equal(dispatch1.body.deduplicated, false);
  assert.equal(dispatch1.body.command.status, 'dispatched');

  const wsCmdFrame = JSON.parse(clientWs.receivedFrames[1]);
  assert.equal(wsCmdFrame.type, 'remote:command');
  assert.equal(wsCmdFrame.requiresPhoneApprovalGate, true);

  // Duplicate Idempotency-Key returns deduplicated=true and does NOT send a second WS frame
  const dispatchDup = await harness.jsonReq(`/api/web/devices/${paired.deviceId}/command`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem-open-wa-1',
    },
    body: JSON.stringify({ commandText: 'افتح واتساب وابعت ملخص للعميد' }),
  });
  assert.equal(dispatchDup.status, 200);
  assert.equal(dispatchDup.body.deduplicated, true);
  assert.equal(clientWs.receivedFrames.length, 2);

  // Device activates Kill Switch via WS -> server blocks remote commands with 409 KILL_SWITCH_ACTIVE
  await clientWs.sendFromClientToHub(
    JSON.stringify({ type: 'kill_switch:activated', reasonArabic: 'تفعيل يدوي من الهاتف' })
  );
  const blockedDispatch = await harness.jsonReq(`/api/web/devices/${paired.deviceId}/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commandText: 'افتح الإعدادات' }),
  });
  assert.equal(blockedDispatch.status, 409);
  assert.equal(blockedDispatch.body.code, 'KILL_SWITCH_ACTIVE');

  // Reset Kill Switch then test live session revocation closes WS with code 4401
  await clientWs.sendFromClientToHub(JSON.stringify({ type: 'kill_switch:reset' }));
  const revokeRes = await harness.jsonReq(`/api/auth/sessions/${paired.sessionId}/revoke`, {
    method: 'POST',
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(clientWs.closedCode, 4401);
  assert.ok(
    clientWs.receivedFrames.some((raw) => JSON.parse(raw).code === 'SESSION_REVOKED')
  );
});

test('9. OpenClaw external bridge: honest 503 when unset, auth check, and approval-gated dispatch when configured', async () => {
  // Part A: Unconfigured OpenClaw returns honest 503
  const unconfigured = createWorkerHarness();
  const pairedA = await unconfigured.pairAndroidDevice('dev-oc-1', 'Pixel OC1');

  const chatUnset = await unconfigured.jsonReq('/api/android/workspace/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${pairedA.accessToken}`,
    },
    body: JSON.stringify({ message: 'نفّذ سكربت OpenClaw', provider: 'openclaw' }),
  });
  assert.equal(chatUnset.status, 503);
  assert.equal(chatUnset.body.code, 'OPENCLAW_NOT_CONFIGURED');

  const cmdUnset = await unconfigured.jsonReq(`/api/openclaw/devices/${pairedA.deviceId}/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer any' },
    body: JSON.stringify({ commandText: 'افتح الكاميرا' }),
  });
  assert.equal(cmdUnset.status, 503);
  assert.equal(cmdUnset.body.code, 'OPENCLAW_NOT_CONFIGURED');

  // Part B: Configured OpenClaw Gateway + Token
  const configured = createWorkerHarness({
    envOverrides: {
      OPENCLAW_GATEWAY_URL: 'https://openclaw-vps.example.com/api/agent',
      OPENCLAW_GATEWAY_TOKEN: 'oc-bridge-secret-token-2026',
    },
    fetchImpl: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('openclaw-vps.example.com')) {
        return Response.json({
          reply: 'تم إعداد خطة التنفيذ في OpenClaw.',
          proposedCommand: 'افتح واتساب',
        });
      }
      return new Response('Not found', { status: 404 });
    },
  });
  const pairedB = await configured.pairAndroidDevice('dev-oc-2', 'Pixel OC2');

  // Connect WS so command dispatch delivers cleanly
  const wsRes = await configured.req('/api/android/ws', {
    headers: { Upgrade: 'websocket', Authorization: `Bearer ${pairedB.accessToken}` },
  });
  assert.equal(wsRes.status, 101);

  const chatOk = await configured.jsonReq('/api/android/workspace/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${pairedB.accessToken}`,
    },
    body: JSON.stringify({ message: 'جهّز رسالة واتساب', provider: 'openclaw' }),
  });
  assert.equal(chatOk.status, 200);
  assert.equal(chatOk.body.assistantMessage.status, 'awaiting_approval');
  assert.equal(chatOk.body.assistantMessage.proposedCommandText, 'افتح واتساب');

  const badAuth = await configured.jsonReq(`/api/openclaw/devices/${pairedB.deviceId}/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
    body: JSON.stringify({ commandText: 'افتح واتساب' }),
  });
  assert.equal(badAuth.status, 401);

  const goodCmd = await configured.jsonReq(`/api/openclaw/devices/${pairedB.deviceId}/command`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer oc-bridge-secret-token-2026',
    },
    body: JSON.stringify({ commandText: 'افتح واتساب' }),
  });
  assert.equal(goodCmd.status, 202);
  assert.equal(goodCmd.body.command.source, 'openclaw');
  assert.equal(goodCmd.body.command.status, 'dispatched');
});

test('10. Edge inspection honesty (/api/server/inspect) & legacy routes compatibility', async () => {
  const harness = createWorkerHarness();
  const paired = await harness.pairAndroidDevice('dev-legacy', 'Pixel Legacy');

  const inspect = await harness.jsonReq('/api/server/inspect');
  assert.equal(inspect.status, 200);
  assert.equal(inspect.body.runtime, 'cloudflare-workers');
  assert.equal(inspect.body.hostMetricsAvailable, false);
  assert.equal(inspect.body.linuxArpInspectionAvailable, false);

  // WhatsApp webhook NEVER auto-replies to external senders
  const waWebhook = await harness.jsonReq('/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: '201000000001', text: 'مرحبا، أين العميد؟' }),
  });
  assert.equal(waWebhook.status, 200);
  assert.equal(waWebhook.body.autoRepliedExternal, false);

  const pending = await harness.jsonReq('/api/system/pending-alerts');
  assert.equal(pending.status, 200);
  assert.ok(pending.body.alerts.length >= 1);

  // Security audit requires explicit consent
  const noConsent = await harness.jsonReq('/api/android/security-audit/report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${paired.accessToken}`,
    },
    body: JSON.stringify({
      reportId: 'rep-1',
      userConsentGranted: false,
      checks: [],
    }),
  });
  assert.equal(noConsent.status, 403);

  const withConsent = await harness.jsonReq('/api/android/security-audit/report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${paired.accessToken}`,
    },
    body: JSON.stringify({
      reportId: 'rep-1',
      userConsentGranted: true,
      androidVersion: '15',
      apiLevel: 35,
      overallStatus: 'SECURE',
      checks: [{ id: 'c1', titleArabic: 'قفل الشاشة', status: 'PASS', detailArabic: 'مفعّل' }],
    }),
  });
  assert.equal(withConsent.status, 201);

  const latest = await harness.jsonReq('/api/android/security-audit/latest', {
    headers: { Authorization: `Bearer ${paired.accessToken}` },
  });
  assert.equal(latest.status, 200);
  assert.equal(latest.body.latestReport.reportId, 'rep-1');
});

test('11. D1 0002 migration + cloudflare_ai encrypted Key Vault CRUD & verification', async () => {
  const cfToken = 'cf_test_token_alpha_beta_gamma_9988';
  const harness = createWorkerHarness({
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/user/tokens/verify')) {
        return new Response(
          JSON.stringify({ success: true, result: { status: 'active' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    },
  });

  // Verify 0002 & 0003 migrations are both applied
  const v2Row = harness.rawSql
    .prepare('SELECT version FROM d1_schema_version WHERE version = 2')
    .get() as { version: number };
  assert.equal(v2Row.version, 2);
  const vRow = harness.rawSql
    .prepare('SELECT MAX(version) as v FROM d1_schema_version')
    .get() as { v: number };
  assert.equal(vRow.v, 3);

  // Login admin vault auth using MADAR_ADMIN_PASSCODE
  const token = await harness.loginAdmin();

  // Add cloudflare_ai key (and reject cross-provider Gemini/Groq prefixes)
  const badCross = await harness.jsonReq('/api/keys/cloudflare_ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apiKey: 'AIzaSyFakeWrongProviderKey99999999', label: 'Wrong' }),
  });
  assert.equal(badCross.status, 400);

  const added = await harness.jsonReq('/api/keys/cloudflare_ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apiKey: cfToken, label: 'Cloudflare Primary Token' }),
  });
  assert.equal(added.status, 201);
  assert.equal(added.body.record.provider, 'cloudflare_ai');
  assert.ok(!JSON.stringify(added.body).includes(cfToken));

  // Verify raw SQL never contains plaintext token
  const rawRows = harness.rawSql.prepare('SELECT encrypted_payload FROM provider_keys WHERE provider = ?').all('cloudflare_ai') as Array<{ encrypted_payload: string }>;
  assert.equal(rawRows.length, 1);
  assert.ok(!rawRows[0].encrypted_payload.includes(cfToken));

  // Verify live key check hits /user/tokens/verify and marks active
  const verifyRes = await harness.jsonReq(`/api/keys/cloudflare_ai/${added.body.record.id}/test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.body.record.status, 'active');
});

test('12. Unified Agents Control Center (/api/agents-center/*): seed, create, DO lifecycle, dispatch, cancel, snapshot save & restore', async () => {
  const harness = createWorkerHarness();
  const token = await harness.loginAdmin();
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // Default 4 seeded agents
  const listRes = await harness.jsonReq('/api/agents-center/agents');
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.agents.length, 4);

  // Unauthenticated mutation blocked by RBAC
  const unauthCreate = await harness.jsonReq('/api/agents-center/agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'غير مصرح' }),
  });
  assert.equal(unauthCreate.status, 401);

  // Create custom Cloudflare agent
  const created = await harness.jsonReq('/api/agents-center/agents', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'وكيل الحوكمة السحابية',
      codeName: 'CF-GOV-1',
      runtimeKind: 'cloudflare_agent',
      executionTarget: 'cloudflare_worker',
      provider: 'openclaw',
      modelName: 'openclaw-linux-bridge',
      specialty: 'مراقبة العقد وتجهيز خطط التشغيل',
      requiresAndroidApproval: true,
    }),
  });
  assert.equal(created.status, 201);
  const agentId = String(created.body.agent.id);

  // Start lifecycle via MadarAgentDO
  const startRes = await harness.jsonReq(`/api/agents-center/agents/${agentId}/lifecycle`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ action: 'start' }),
  });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.body.agent.status, 'running');
  assert.equal(startRes.body.durableObjectState.status, 'running');

  // Save config snapshot before edit
  const snapRes = await harness.jsonReq(`/api/agents-center/agents/${agentId}/snapshots`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ note: 'نسخة أولية مستقرة' }),
  });
  assert.equal(snapRes.status, 201);
  const snapshotId = String(snapRes.body.snapshot.id);

  // Edit agent specialty & KV config sync
  const editRes = await harness.jsonReq(`/api/agents-center/agents/${agentId}`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ specialty: 'تخصص معدل مؤقتاً' }),
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.body.agent.specialty, 'تخصص معدل مؤقتاً');

  // Restore snapshot -> reverts specialty
  const restoreRes = await harness.jsonReq(
    `/api/agents-center/agents/${agentId}/snapshots/${snapshotId}/restore`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
  );
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.body.agent.specialty, 'مراقبة العقد وتجهيز خطط التشغيل');

  // Dispatch task -> creates waiting_approval run for openclaw (preserving approval gate)
  const dispatchRes = await harness.jsonReq(`/api/agents-center/agents/${agentId}/dispatch`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ taskTitle: 'تجهيز فحص النظام', prompt: 'افحص حالة العقد السحابية' }),
  });
  assert.equal(dispatchRes.status, 200);
  assert.equal(dispatchRes.body.run.status, 'waiting_approval');

  // Cancel run
  const cancelRunRes = await harness.jsonReq(`/api/agents-center/runs/${dispatchRes.body.run.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelRunRes.status, 200);
  assert.equal(cancelRunRes.body.run.status, 'cancelled');

  // Delete agent
  const delRes = await harness.jsonReq(`/api/agents-center/agents/${agentId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deleted, true);
});

test('13. Cloudflare KV service: prefix allowlist, 64KB cap, strict secret rejection, put/get/list/delete', async () => {
  const harness = createWorkerHarness();
  const token = await harness.loginAdmin();
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // Reject unapproved prefix
  const badPrefix = await harness.jsonReq('/api/infra/kv/item', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ key: 'random:foo', value: { enabled: true } }),
  });
  assert.equal(badPrefix.status, 400);

  // Reject secret field or secret token in value
  const secretKeyField = await harness.jsonReq('/api/infra/kv/item', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ key: 'platform:cfg', value: { apiKey: 'AIzaSyFakeSecretValue1234567890' } }),
  });
  assert.equal(secretKeyField.status, 422);

  // Reject oversized > 64KB payload
  const oversized = await harness.jsonReq('/api/infra/kv/item', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ key: 'platform:large', value: { data: 'x'.repeat(70 * 1024) } }),
  });
  assert.equal(oversized.status, 413);

  // Valid put / get / list / delete
  const putOk = await harness.jsonReq('/api/infra/kv/item', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ key: 'platform:feature_flags', value: { arabicRtl: true, maxAgents: 25 }, ttlSeconds: 600 }),
  });
  assert.equal(putOk.status, 200);

  const getOk = await harness.jsonReq('/api/infra/kv/item?key=platform%3Afeature_flags');
  assert.equal(getOk.status, 200);
  assert.equal(getOk.body.found, true);
  assert.equal(getOk.body.value.arabicRtl, true);

  const listOk = await harness.jsonReq('/api/infra/kv?prefix=platform%3A');
  assert.equal(listOk.status, 200);
  assert.ok(listOk.body.keys.some((k: { key: string }) => k.key === 'platform:feature_flags'));

  const delOk = await harness.jsonReq('/api/infra/kv/item?key=platform%3Afeature_flags', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delOk.status, 200);
});

test('14. R2 summary/backup-manifest/delete & D1 read-only SQL inspector safety', async () => {
  const harness = createWorkerHarness();
  const token = await harness.loginAdmin();
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // Create backup manifest in R2
  const manifest = await harness.jsonReq('/api/infra/r2/backup-manifest', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ note: 'نسخة اختبارية' }),
  });
  assert.equal(manifest.status, 201);
  const slug = String(manifest.body.artifact.slug);

  const r2Summary = await harness.jsonReq('/api/infra/r2/summary');
  assert.equal(r2Summary.status, 200);
  assert.ok(r2Summary.body.summary.totalFiles >= 1);

  const delR2 = await harness.jsonReq(`/api/infra/r2/object?slug=${encodeURIComponent(slug)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delR2.status, 200);
  assert.equal(delR2.body.deleted, true);

  // D1 inspect tables
  const inspect = await harness.jsonReq('/api/infra/d1/inspect');
  assert.equal(inspect.status, 200);
  assert.ok(inspect.body.tables.length >= 10);

  // Safe SELECT query succeeds
  const safeQuery = await harness.jsonReq('/api/infra/d1/query', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ sql: 'SELECT id, name, status FROM managed_agents LIMIT 10' }),
  });
  assert.equal(safeQuery.status, 200);
  assert.equal(safeQuery.body.ok, true);

  // Blocks sensitive table provider_keys & destructive mutations
  const blockedTable = await harness.jsonReq('/api/infra/d1/query', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ sql: 'SELECT * FROM provider_keys' }),
  });
  assert.equal(blockedTable.status, 400);

  const blockedDrop = await harness.jsonReq('/api/infra/d1/query', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ sql: 'DROP TABLE managed_agents' }),
  });
  assert.equal(blockedDrop.status, 400);
});

test('15. Cloudflare Queues (idempotency, retry, cancel, consumer DLQ) & Workflows (pause approval & cancel)', async () => {
  const harness = createWorkerHarness();
  const token = await harness.loginAdmin();
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // Queue enqueue + idempotency deduplication
  const q1 = await harness.jsonReq('/api/infra/queues/enqueue', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      jobType: 'agent_task',
      idempotencyKey: 'idem-queue-test-1',
      maxAttempts: 2,
      payload: { task: 'تحليل يومي' },
    }),
  });
  assert.equal(q1.status, 201);
  assert.equal(q1.body.duplicate, false);

  const qDup = await harness.jsonReq('/api/infra/queues/enqueue', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      jobType: 'agent_task',
      idempotencyKey: 'idem-queue-test-1',
      payload: { task: 'مكرر' },
    }),
  });
  assert.equal(qDup.status, 201);
  assert.equal(qDup.body.duplicate, true);
  assert.equal(qDup.body.job.id, q1.body.job.id);

  // Queue consumer retry -> DLQ after maxAttempts
  const store = new D1AgentsAndInfraStore(harness.env.DB);
  let retryCalls = 0;
  let ackCalls = 0;
  const makeBatch = (job: MadarQueueMessage) =>
    ({
      queue: 'madar-agent-tasks',
      messages: [
        {
          id: 'm1',
          timestamp: new Date(),
          body: job,
          attempts: 1,
          ack() {
            ackCalls += 1;
          },
          retry() {
            retryCalls += 1;
          },
        },
      ],
      ackAll() {},
      retryAll() {},
    }) as unknown as MessageBatch<MadarQueueMessage>;

  const msgBody = harness.sentMessages[0];
  const r1 = await handleMadarQueueBatch(makeBatch(msgBody), harness.env, store, async () => {
    throw new Error('Upstream transient failure');
  });
  assert.equal(r1.retried, 1);
  assert.equal(retryCalls, 1);

  const r2 = await handleMadarQueueBatch(makeBatch(msgBody), harness.env, store, async () => {
    throw new Error('Permanent failure');
  });
  assert.equal(r2.dlq, 1);
  assert.equal(ackCalls, 1);

  // Retry from API resets to queued, Cancel sets cancelled
  const retryApi = await harness.jsonReq(`/api/infra/queues/${q1.body.job.id}/retry`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(retryApi.status, 200);
  assert.equal(retryApi.body.job.status, 'queued');

  const cancelApi = await harness.jsonReq(`/api/infra/queues/${q1.body.job.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelApi.status, 200);
  assert.equal(cancelApi.body.job.status, 'cancelled');

  // Workflows: approval pause + completed + cancel
  const wfApproval = await harness.jsonReq('/api/infra/workflows/start', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      workflowName: 'deploy-check',
      requiresApproval: true,
      steps: ['التحقق من السياسات', 'تأكيد العميد', 'النشر النهائي'],
    }),
  });
  assert.equal(wfApproval.status, 201);
  assert.equal(wfApproval.body.workflow.status, 'waiting_approval');

  const wfCancel = await harness.jsonReq(`/api/infra/workflows/${wfApproval.body.workflow.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(wfCancel.status, 200);
  assert.equal(wfCancel.body.workflow.status, 'cancelled');
});

test('16. Vectorize Semantic Memory: strict projectId:agentId isolation (D1 fallback & bound AI+Vectorize)', async () => {
  // 16a. D1 fallback with strict isolation
  const fallbackHarness = createWorkerHarness();
  const tokenA = await fallbackHarness.loginAdmin();
  const authHeadersA = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` };

  await fallbackHarness.jsonReq('/api/infra/memory', {
    method: 'POST',
    headers: authHeadersA,
    body: JSON.stringify({
      projectId: 'proj-alpha',
      agentId: 'ag-1',
      title: 'خطة الأمان السحابية',
      content: 'تشمل مفاتيح Cloudflare المشفرة وبوابة Android الإلزامية.',
      tags: ['أمان', 'cloudflare'],
    }),
  });
  await fallbackHarness.jsonReq('/api/infra/memory', {
    method: 'POST',
    headers: authHeadersA,
    body: JSON.stringify({
      projectId: 'proj-beta',
      agentId: 'ag-2',
      title: 'سر مشروع بيتا',
      content: 'بيانات خاصة لا يجب أن تظهر في مشروع ألفا.',
    }),
  });

  const searchAlpha = await fallbackHarness.jsonReq('/api/infra/memory/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'proj-alpha', agentId: 'ag-1', query: 'Cloudflare بيتا' }),
  });
  assert.equal(searchAlpha.status, 200);
  assert.equal(searchAlpha.body.mode, 'd1_metadata_fallback');
  assert.equal(searchAlpha.body.matches.length, 1);
  assert.equal(searchAlpha.body.matches[0].projectId, 'proj-alpha');

  // 16b. Bound Workers AI + Vectorize namespace verification
  const upsertedVectors: any[] = [];
  const queriedNamespaces: string[] = [];
  const boundHarness = createWorkerHarness({
    envOverrides: {
      AI: {
        async run() {
          return { data: [[0.11, 0.22, 0.33]] };
        },
      } as unknown as Ai,
      MADAR_VECTORIZE: {
        async upsert(vectors: any[]) {
          upsertedVectors.push(...vectors);
          return { count: vectors.length, ids: vectors.map((v) => v.id) };
        },
        async query(_vector: number[], opts: any) {
          queriedNamespaces.push(opts.namespace);
          const scoped = upsertedVectors.filter((v) => v.namespace === opts.namespace);
          return { count: scoped.length, matches: scoped.map((v) => ({ id: v.id, score: 0.94, namespace: v.namespace })) };
        },
      } as unknown as VectorizeIndex,
    },
  });
  const tokenB = await boundHarness.loginAdmin();
  const authHeadersB = { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` };

  const addedVec = await boundHarness.jsonReq('/api/infra/memory', {
    method: 'POST',
    headers: authHeadersB,
    body: JSON.stringify({
      projectId: 'proj-vec',
      agentId: 'ag-vec',
      title: 'فهرس Vectorize',
      content: 'ذاكرة متجهة معزولة لمشروع proj-vec.',
    }),
  });
  assert.equal(addedVec.status, 201);
  assert.equal(addedVec.body.vectorBackend, 'vectorize');
  assert.equal(upsertedVectors[0].namespace, 'proj-vec:ag-vec');

  const searchVec = await boundHarness.jsonReq('/api/infra/memory/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'proj-vec', agentId: 'ag-vec', query: 'فهرس' }),
  });
  assert.equal(searchVec.status, 200);
  assert.equal(searchVec.body.mode, 'vectorize');
  assert.deepEqual(queriedNamespaces, ['proj-vec:ag-vec']);
  assert.equal(searchVec.body.matches.length, 1);

  const delMem = await boundHarness.jsonReq(`/api/infra/memory/${addedVec.body.item.id}?projectId=proj-vec&agentId=ag-vec`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(delMem.status, 200);
  assert.equal(delMem.body.deleted, true);
});

test('17. Browser Rendering: SSRF protection, domain allowlist, persistent-session Linux escalation & safe HTML extraction', async () => {
  const harness = createWorkerHarness({
    envOverrides: {
      BROWSER_ALLOWED_DOMAINS: 'example.com,docs.cloudflare.com',
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.startsWith('https://docs.cloudflare.com')) {
        return new Response('<html><head><title>Cloudflare Docs</title><meta name="description" content="Edge docs"></head><body>OK</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response('Not Found', { status: 404 });
    },
  });
  const token = await harness.loginAdmin();
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  // SSRF block
  const ssrf = await harness.jsonReq('/api/infra/browser/render', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
  });
  assert.equal(ssrf.status, 400);
  assert.equal(ssrf.body.session.status, 'blocked_ssrf');

  // Allowlist block
  const blockedDomain = await harness.jsonReq('/api/infra/browser/render', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ url: 'https://unlisted-external.org/page' }),
  });
  assert.equal(blockedDomain.status, 403);
  assert.equal(blockedDomain.body.session.status, 'blocked_allowlist');

  // Persistent session escalation to Linux
  const escalated = await harness.jsonReq('/api/infra/browser/render', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ url: 'https://example.com/portal', persistentSessionRequired: true }),
  });
  assert.equal(escalated.status, 200);
  assert.equal(escalated.body.session.status, 'requires_linux');
  assert.equal(escalated.body.session.requiresLinux, true);

  // Allowed public page extraction
  const rendered = await harness.jsonReq('/api/infra/browser/render', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ url: 'https://docs.cloudflare.com/workers/', mode: 'extract_metadata' }),
  });
  assert.equal(rendered.status, 200);
  assert.equal(rendered.body.session.status, 'completed');
  assert.equal(rendered.body.session.pageTitle, 'Cloudflare Docs');
});

test('18. Linux/OpenClaw HMAC-SHA256 + Anti-Replay (409 on replay, 401 on bad sig/expired ts), RBAC guard & Audit Log', async () => {
  const hmacSecret = 'madar-linux-hmac-super-secret-key-2026';
  const harness = createWorkerHarness({
    envOverrides: {
      LINUX_AGENT_HMAC_SECRET: hmacSecret,
      OPENCLAW_GATEWAY_TOKEN: 'oc-gateway-token-2026',
    },
  });

  const payload = JSON.stringify({
    nodeId: 'linux-vps-01',
    hostname: 'madar-openclaw-01',
    baseUrl: 'https://linux.example.com',
    openclawStatus: 'online',
    capabilities: ['openclaw', 'systemd', 'browser_persistent'],
  });
  const ts = String(Date.now());
  const nonce = 'nonce-unique-11223344';
  const sig = await hmacSha256Hex(hmacSecret, `${ts}.${nonce}.POST./api/linux/heartbeat.${payload}`);

  // Bad signature -> 401
  const badSig = await harness.jsonReq('/api/linux/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer oc-gateway-token-2026',
      'X-Madar-Timestamp': ts,
      'X-Madar-Nonce': nonce,
      'X-Madar-Signature': '0000deadbeef',
    },
    body: payload,
  });
  assert.equal(badSig.status, 401);
  assert.equal(badSig.body.code, 'INVALID_HMAC_SIGNATURE');

  // Expired timestamp -> 401
  const oldTs = String(Date.now() - 10 * 60 * 1000);
  const expiredSig = await hmacSha256Hex(hmacSecret, `${oldTs}.${nonce}.POST./api/linux/heartbeat.${payload}`);
  const expiredRes = await harness.jsonReq('/api/linux/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer oc-gateway-token-2026',
      'X-Madar-Timestamp': oldTs,
      'X-Madar-Nonce': nonce,
      'X-Madar-Signature': expiredSig,
    },
    body: payload,
  });
  assert.equal(expiredRes.status, 401);
  assert.equal(expiredRes.body.code, 'TIMESTAMP_EXPIRED');

  // Valid signed heartbeat -> 200
  const okHb = await harness.jsonReq('/api/linux/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer oc-gateway-token-2026',
      'X-Madar-Timestamp': ts,
      'X-Madar-Nonce': nonce,
      'X-Madar-Signature': sig,
    },
    body: payload,
  });
  assert.equal(okHb.status, 200);
  assert.equal(okHb.body.node.nodeId, 'linux-vps-01');

  // Replay exact same signed request -> 409 REPLAY_DETECTED
  const replayRes = await harness.jsonReq('/api/linux/heartbeat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer oc-gateway-token-2026',
      'X-Madar-Timestamp': ts,
      'X-Madar-Nonce': nonce,
      'X-Madar-Signature': sig,
    },
    body: payload,
  });
  assert.equal(replayRes.status, 409);
  assert.equal(replayRes.body.code, 'REPLAY_DETECTED');

  // Setup admin vault auth -> verifies RBAC rejects unauthenticated infra mutations with 401
  await harness.jsonReq('/api/admin/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'CfTestAdmin#2026' }),
  });
  const unauthMutation = await harness.jsonReq('/api/infra/kv/item', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'platform:locked', value: { v: 1 } }),
  });
  assert.equal(unauthMutation.status, 401);

  // Audit log recorded allowed & denied events
  const auditRes = await harness.jsonReq('/api/infra/audit');
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.body.events.some((e: { outcome: string }) => e.outcome === 'denied'));
});

test('19. Cloudflare Worker Telegram Bot Factory: rejects long_polling, secures Webhook & verifies Mini App initData via WebCrypto', async () => {
  const tgCalls: Array<{ method: string; body: any }> = [];
  const harness = createWorkerHarness({
    fetchImpl: async (input, init) => {
      const m = String(input).match(/\/bot[^/]+\/([A-Za-z0-9_]+)$/);
      if (m) {
        tgCalls.push({ method: m[1], body: init?.body ? JSON.parse(String(init.body)) : {} });
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    },
  });

  await harness.jsonReq('/api/admin/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: 'CfTestAdmin#2026' }),
  });
  const adminToken = await harness.loginAdmin('CfTestAdmin#2026');

  // Workers must reject long_polling mode
  const badPoll = await harness.jsonReq('/api/telegram/bots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ name: 'Edge Poll Bot', runtimeMode: 'long_polling' }),
  });
  assert.equal(badPoll.status, 400);
  assert.equal(badPoll.body.code, 'WORKER_LONG_POLLING_UNSUPPORTED');

  // Register Webhook bot cleanly on D1 + KV
  const botToken = '771234567:AAHEdgeWorkerBotTokenVerifySecret123';
  const created = await harness.jsonReq('/api/telegram/bots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      name: 'Edge Orders Bot',
      username: '@edge_orders_bot',
      runtimeMode: 'webhook',
      botToken,
    }),
  });
  assert.equal(created.status, 201);
  const botId = created.body.bot.id;
  const webhookSecret = created.body.webhookSecret;
  assert.ok(!JSON.stringify(created.body.bot).includes(botToken));

  // Verify KV metadata stored (non-secret)
  const kvMeta = (await harness.env.MADAR_KV!.get(`tg:bot-meta:${botId}`, 'json')) as any;
  assert.equal(kvMeta.runtimeMode, 'webhook');

  // Invalid Webhook secret -> 403
  const badWh = await harness.jsonReq(`/api/telegram/webhook/${botId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
    body: JSON.stringify({ update_id: 5001, message: { chat: { id: 10 }, from: { id: 10 }, text: '/start' } }),
  });
  assert.equal(badWh.status, 403);

  // Valid Webhook -> processes, replies via Telegram API, deduplicates retry
  const okWh = await harness.jsonReq(`/api/telegram/webhook/${botId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
    body: JSON.stringify({ update_id: 5001, message: { chat: { id: 10 }, from: { id: 10 }, text: '/start' } }),
  });
  assert.equal(okWh.status, 200);
  assert.equal(tgCalls.some((c) => c.method === 'sendMessage'), true);

  const dupWh = await harness.jsonReq(`/api/telegram/webhook/${botId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
    body: JSON.stringify({ update_id: 5001, message: { chat: { id: 10 }, from: { id: 10 }, text: '/start' } }),
  });
  assert.equal(dupWh.status, 200);
  assert.equal(dupWh.body.duplicate, true);

  // Dangerous terminal attempt blocked
  const dangerWh = await harness.jsonReq(`/api/telegram/webhook/${botId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret },
    body: JSON.stringify({ update_id: 5002, message: { chat: { id: 10 }, from: { id: 10 }, text: '/exec rm -rf /' } }),
  });
  assert.equal(dangerWh.status, 200);
  assert.equal(dangerWh.body.dangerousBlocked, true);

  // Edge Mini App + WebCrypto HMAC-SHA256 initData verify + replay guard
  const maRes = await harness.jsonReq('/api/telegram/mini-apps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ botId, name: 'Edge Mini Store', kind: 'store' }),
  });
  assert.equal(maRes.status, 201);
  const miniAppId = maRes.body.miniAppId;

  const nowSec = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: 777, username: 'edge_user', role: 'admin' });
  const checkStr = `auth_date=${nowSec}\nuser=${userJson}`;
  const sk = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', sk).update(checkStr).digest('hex');
  const signedInitData = new URLSearchParams({ auth_date: String(nowSec), user: userJson, hash }).toString();

  const badInit = await harness.jsonReq(`/api/telegram/mini-apps/${miniAppId}/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: signedInitData.replace('edge_user', 'spoof') }),
  });
  assert.equal(badInit.status, 401);

  const okInit = await harness.jsonReq(`/api/telegram/mini-apps/${miniAppId}/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: signedInitData }),
  });
  assert.equal(okInit.status, 200);
  assert.equal(okInit.body.assignedRole, 'customer');

  const replayInit = await harness.jsonReq(`/api/telegram/mini-apps/${miniAppId}/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: signedInitData }),
  });
  assert.equal(replayInit.status, 409);

  // Edge Telegram Kill Switch
  const killRes = await harness.jsonReq('/api/telegram/security/kill-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(killRes.status, 200);
  assert.equal(killRes.body.stoppedBots, 1);
});


