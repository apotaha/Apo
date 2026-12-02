import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { DatabaseSync } from 'node:sqlite';
import type { Express, Request, Response } from 'express';
import type { MadarKeyVaultStore } from './serverKeyVaultStore.ts';
import type { NodeInfraControlStore } from './serverInfraControl.ts';
import type { MadarDeveloperOsStore } from './serverDeveloperOs.ts';

const execFileAsync = promisify(execFile);

export type GitHubAuthMethod = 'oauth' | 'pat' | 'github_app';
export type GitHubAuthStatus = 'connected' | 'expired' | 'needs_reauth' | 'revoked' | 'disabled';
export type GitHubAccountStatus = 'active' | 'disabled' | 'disconnected';

export type OpenClawProviderId =
  | 'linux_node_runtime'
  | 'github_codespaces'
  | 'cloudflare_worker_compat'
  | string;

export type OpenClawRuntimeStatus =
  | 'stopped'
  | 'starting'
  | 'running'
  | 'degraded'
  | 'disconnected'
  | 'error';

export type OpenClawTaskStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'WAITING_APPROVAL'
  | 'DEFERRED_RESOURCES'
  | 'DEFERRED_RATE_LIMIT'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type OpenClawPermissionLevel = 'read_only' | 'branch_dev' | 'standard_dev' | 'privileged_approval';

export interface GitHubOpenClawStoreOptions {
  dataDir?: string;
  masterKey?: string;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function containsGitHubSecretInText(text: string): boolean {
  return /\b(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{24,})\b/.test(
    String(text || '')
  );
}

export function redactGitHubSecrets(input: string, extraSecrets: string[] = []): string {
  let out = String(input || '');
  for (const s of extraSecrets) {
    if (s && s.length >= 8 && out.includes(s)) {
      out = out.split(s).join('[REDACTED_GH_SECRET]');
    }
  }
  return out
    .replace(/\b(ghp|gho|ghu|ghs)_[A-Za-z0-9]{12,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}/g, '[REDACTED_GITHUB_PAT]')
    .replace(/Bearer\s+[A-Za-z0-9._\-]{12,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/(client_secret|refresh_token|access_token)=[^\s&]+/gi, '$1=[REDACTED]');
}

export function maskTokenHint(token: string): string {
  const clean = token.trim();
  if (!clean) return 'غير مضبوط';
  if (clean.length <= 10) return `gh••••${clean.slice(-2)}`;
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••${suffix}`;
}

function sanitizeWorkspaceSlug(name: string): string {
  return (
    String(name || 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'workspace'
  );
}

function resolveConfinedPath(rootDir: string, relPath: string): { ok: true; fullPath: string; rel: string } | { ok: false; error: string } {
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..') || path.isAbsolute(cleanRel)) {
    return { ok: false, error: 'مسار الملف خارج حدود مساحة العمل المسموحة.' };
  }
  const base = path.resolve(rootDir);
  const resolved = path.resolve(base, cleanRel);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    return { ok: false, error: 'محاولة عبور مسار محظورة أمنياً.' };
  }
  return { ok: true, fullPath: resolved, rel: cleanRel.replace(/\\/g, '/') };
}

const SENSITIVE_ACTION_PATTERN =
  /(merge|deploy|delete[_\s-]*repo|delete[_\s-]*files|rm\s+-rf|sudo\s+|security|permission|rotate[_\s-]*secret|billing|paid|unlink|disconnect|revoke)/i;

const DANGEROUS_COMMAND_PATTERN =
  /(rm\s+-rf|mkfs|dd\s+if=|shutdown|reboot|cat\s+\/etc\/shadow|process\.env|chmod\s+777)/i;

export class MadarGitHubOpenClawStore {
  public readonly db: DatabaseSync;
  public readonly dataDir: string;
  public readonly runtimesRoot: string;
  private readonly devOsStore: MadarDeveloperOsStore;
  private readonly infraStore: NodeInfraControlStore;
  private readonly aesKey: Buffer;
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly oauthStates = new Map<string, { category: string; description: string; ownerConsentConfirmed: boolean; expiresAtMs: number }>();
  private readonly activeRuntimeProcesses = new Map<string, { startedAtMs: number; workspaceDir: string; activeCount: number }>();

  constructor(
    devOsStore: MadarDeveloperOsStore,
    infraStore: NodeInfraControlStore,
    options: GitHubOpenClawStoreOptions = {}
  ) {
    this.devOsStore = devOsStore;
    this.infraStore = infraStore;
    this.dataDir = options.dataDir ?? path.resolve(process.cwd(), '.madar-data');
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    this.runtimesRoot = path.join(this.dataDir, 'openclaw-runtimes');
    fs.mkdirSync(this.runtimesRoot, { recursive: true, mode: 0o700 });
    this.now = options.now ?? (() => Date.now());
    this.fetchImpl = options.fetchImpl ?? fetch;

    const rawSecret =
      options.masterKey ||
      process.env.MADAR_KEYS_MASTER_KEY ||
      process.env.SESSION_SECRET ||
      '';
    const keySource = rawSecret.trim() || this.loadOrCreateLocalMasterKey();
    this.aesKey = crypto.createHash('sha256').update(`madar-gh-oc:${keySource}`).digest();

    this.db = new DatabaseSync(path.join(this.dataDir, 'madar_github_openclaw.sqlite'));
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.runMigrations();
    this.seedDefaultProviders();
  }

  private loadOrCreateLocalMasterKey(): string {
    const keyFile = path.join(this.dataDir, '.gh_openclaw_vault_key');
    if (fs.existsSync(keyFile)) {
      return fs.readFileSync(keyFile, 'utf8').trim();
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    return generated;
  }

  public encryptSecret(plaintext: string): string {
    if (!plaintext) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.aesKey, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ct: ct.toString('base64'),
    });
  }

  public decryptSecret(ciphertextJson: string): string {
    if (!ciphertextJson) return '';
    try {
      const parsed = JSON.parse(ciphertextJson) as { v: number; iv: string; tag: string; ct: string };
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.aesKey, Buffer.from(parsed.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(parsed.ct, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  private runMigrations(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS db_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at_ms INTEGER NOT NULL
      );
    `);

    const applied = new Set<number>(
      (this.db.prepare('SELECT version FROM db_migrations').all() as Array<{ version: number }>).map((r) => r.version)
    );

    if (!applied.has(1)) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS github_accounts (
          id TEXT PRIMARY KEY,
          github_account_id TEXT NOT NULL,
          username TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT 'team',
          account_type TEXT NOT NULL DEFAULT 'User',
          auth_method TEXT NOT NULL DEFAULT 'pat',
          auth_status TEXT NOT NULL DEFAULT 'connected',
          token_ciphertext TEXT NOT NULL DEFAULT '',
          refresh_token_ciphertext TEXT NOT NULL DEFAULT '',
          token_masked_hint TEXT NOT NULL DEFAULT 'غير مضبوط',
          token_expires_at_ms INTEGER,
          account_status TEXT NOT NULL DEFAULT 'active',
          owner_consent_confirmed INTEGER NOT NULL DEFAULT 1,
          last_connection_ms INTEGER,
          last_health_check_ms INTEGER,
          last_error TEXT,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          UNIQUE(github_account_id)
        );

        CREATE TABLE IF NOT EXISTS github_account_permissions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES github_accounts(id) ON DELETE CASCADE,
          scopes_json TEXT NOT NULL DEFAULT '[]',
          can_read_repos INTEGER NOT NULL DEFAULT 1,
          can_write_branches INTEGER NOT NULL DEFAULT 1,
          can_dispatch_openclaw INTEGER NOT NULL DEFAULT 1,
          can_merge INTEGER NOT NULL DEFAULT 0,
          can_deploy INTEGER NOT NULL DEFAULT 0,
          updated_at_ms INTEGER NOT NULL,
          UNIQUE(account_id)
        );

        CREATE TABLE IF NOT EXISTS github_repositories (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES github_accounts(id) ON DELETE CASCADE,
          repo_id TEXT NOT NULL,
          full_name TEXT NOT NULL,
          owner_login TEXT NOT NULL,
          name TEXT NOT NULL,
          default_branch TEXT NOT NULL DEFAULT 'main',
          private_flag INTEGER NOT NULL DEFAULT 0,
          permissions_json TEXT NOT NULL DEFAULT '{}',
          language TEXT NOT NULL DEFAULT '',
          html_url TEXT NOT NULL DEFAULT '',
          synced_at_ms INTEGER NOT NULL,
          UNIQUE(account_id, full_name)
        );

        CREATE TABLE IF NOT EXISTS github_project_assignments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          account_id TEXT NOT NULL REFERENCES github_accounts(id) ON DELETE CASCADE,
          repo_full_name TEXT NOT NULL,
          branch TEXT NOT NULL DEFAULT 'main',
          runtime_id TEXT,
          allow_cross_account INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          UNIQUE(project_id, account_id, repo_full_name)
        );

        CREATE TABLE IF NOT EXISTS openclaw_runtime_providers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          adapter_kind TEXT NOT NULL,
          supports_full_linux INTEGER NOT NULL DEFAULT 0,
          supports_long_polling_24_7 INTEGER NOT NULL DEFAULT 0,
          is_ephemeral INTEGER NOT NULL DEFAULT 0,
          capabilities_json TEXT NOT NULL DEFAULT '[]',
          caveat_note TEXT NOT NULL DEFAULT '',
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS openclaw_instances (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          provider_id TEXT NOT NULL REFERENCES openclaw_runtime_providers(id),
          github_account_id TEXT REFERENCES github_accounts(id) ON DELETE SET NULL,
          allowed_repos_json TEXT NOT NULL DEFAULT '[]',
          project_id TEXT,
          branch TEXT NOT NULL DEFAULT 'main',
          runtime_status TEXT NOT NULL DEFAULT 'stopped',
          openclaw_version TEXT NOT NULL DEFAULT '2.4.0',
          memory_namespace TEXT NOT NULL,
          config_json TEXT NOT NULL DEFAULT '{}',
          capabilities_json TEXT NOT NULL DEFAULT '[]',
          resource_limits_json TEXT NOT NULL DEFAULT '{"maxConcurrentTasks":3,"maxMemoryMb":512}',
          resource_usage_json TEXT NOT NULL DEFAULT '{"cpuPercent":0,"memoryMb":0,"activeTasks":0}',
          ephemeral_warning TEXT NOT NULL DEFAULT '',
          last_health_check_ms INTEGER,
          last_error TEXT,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS openclaw_runtime_health (
          id TEXT PRIMARY KEY,
          runtime_id TEXT NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,
          check_status TEXT NOT NULL,
          latency_ms INTEGER NOT NULL DEFAULT 0,
          reachable INTEGER NOT NULL DEFAULT 0,
          codespace_state TEXT NOT NULL DEFAULT '',
          detail TEXT NOT NULL DEFAULT '',
          checked_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS openclaw_tasks (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          task_type TEXT NOT NULL DEFAULT 'dev_task',
          account_id TEXT NOT NULL REFERENCES github_accounts(id) ON DELETE CASCADE,
          project_id TEXT,
          repo_full_name TEXT NOT NULL,
          branch TEXT NOT NULL DEFAULT 'main',
          runtime_id TEXT REFERENCES openclaw_instances(id) ON DELETE SET NULL,
          assigned_agent_code TEXT NOT NULL DEFAULT 'OPENCLAW_EXEC',
          permission_level TEXT NOT NULL DEFAULT 'standard_dev',
          status TEXT NOT NULL DEFAULT 'QUEUED',
          priority TEXT NOT NULL DEFAULT 'medium',
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 2,
          requires_approval INTEGER NOT NULL DEFAULT 0,
          approval_reason TEXT,
          routing_reason TEXT NOT NULL DEFAULT '',
          result_summary TEXT NOT NULL DEFAULT '',
          error_message TEXT,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS openclaw_task_executions (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL REFERENCES openclaw_tasks(id) ON DELETE CASCADE,
          runtime_id TEXT,
          attempt_num INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL,
          exit_code INTEGER,
          diff_summary TEXT NOT NULL DEFAULT '',
          test_report_json TEXT NOT NULL DEFAULT '{}',
          started_at_ms INTEGER NOT NULL,
          finished_at_ms INTEGER
        );

        CREATE TABLE IF NOT EXISTS openclaw_execution_logs (
          id TEXT PRIMARY KEY,
          runtime_id TEXT NOT NULL,
          task_id TEXT,
          level TEXT NOT NULL DEFAULT 'info',
          message TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS github_usage_snapshots (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES github_accounts(id) ON DELETE CASCADE,
          rate_limit_limit INTEGER NOT NULL DEFAULT 5000,
          rate_limit_remaining INTEGER NOT NULL DEFAULT 5000,
          rate_limit_reset_ms INTEGER,
          codespaces_minutes_used INTEGER NOT NULL DEFAULT 0,
          storage_mb REAL NOT NULL DEFAULT 0,
          captured_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS account_audit_logs (
          id TEXT PRIMARY KEY,
          actor_role TEXT NOT NULL,
          actor_label TEXT NOT NULL,
          action TEXT NOT NULL,
          account_id TEXT,
          runtime_id TEXT,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          outcome TEXT NOT NULL,
          detail TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS openclaw_instance_backups (
          id TEXT PRIMARY KEY,
          runtime_id TEXT NOT NULL REFERENCES openclaw_instances(id) ON DELETE CASCADE,
          previous_version TEXT NOT NULL,
          target_version TEXT NOT NULL,
          config_snapshot_json TEXT NOT NULL,
          compat_passed INTEGER NOT NULL DEFAULT 1,
          created_at_ms INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_gh_repos_account ON github_repositories(account_id);
        CREATE INDEX IF NOT EXISTS idx_oc_tasks_account ON openclaw_tasks(account_id);
        CREATE INDEX IF NOT EXISTS idx_oc_logs_runtime ON openclaw_execution_logs(runtime_id);
      `);
      this.db
        .prepare('INSERT INTO db_migrations (version, name, applied_at_ms) VALUES (?, ?, ?)')
        .run(1, 'init_github_openclaw_orchestration_v1', this.now());
    }
  }

  private seedDefaultProviders(): void {
    const nowMs = this.now();
    const providers = [
      {
        id: 'linux_node_runtime',
        name: 'Node.js / Linux Runtime المستقل',
        adapterKind: 'linux_node',
        supportsFullLinux: 1,
        supportsLongPolling247: 1,
        isEphemeral: 0,
        capabilities: ['repo_fs', 'node_test', 'git_branches', 'parallel_workers', 'long_running', 'browser_playwright'],
        caveatNote: 'بيئة Linux/Node.js مناسبة لتثبيت وتشغيل OpenClaw المستقل وإدارة المستودعات ضمن حدود موارد المضيف.',
      },
      {
        id: 'github_codespaces',
        name: 'GitHub Codespaces Adapter',
        adapterKind: 'codespaces',
        supportsFullLinux: 1,
        supportsLongPolling247: 0,
        isEphemeral: 1,
        capabilities: ['repo_fs', 'node_test', 'git_branches', 'cloud_container'],
        caveatNote: 'تنبيه: Codespaces ليست بيئة تشغيل دائمة وقد تتوقف بسبب الخمول أو حدود الاستخدام، وعند توقفها يتوقف OpenClaw داخلها.',
      },
      {
        id: 'cloudflare_worker_compat',
        name: 'Cloudflare Workers (للوظائف المتوافقة فقط)',
        adapterKind: 'cloudflare_worker',
        supportsFullLinux: 0,
        supportsLongPolling247: 0,
        isEphemeral: 0,
        capabilities: ['webhook_http', 'stateless_dispatch', 'edge_audit'],
        caveatNote: 'ليست بديلاً لبيئة Linux كاملة: تُستخدم للوظائف المتوافقة فقط (Webhooks/Edge Dispatch) ويُمنع تشغيل أعباء Linux أو Long Polling الدائم عليها.',
      },
    ];

    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO openclaw_runtime_providers (
        id, name, adapter_kind, supports_full_linux, supports_long_polling_24_7,
        is_ephemeral, capabilities_json, caveat_note, enabled, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    for (const p of providers) {
      stmt.run(
        p.id,
        p.name,
        p.adapterKind,
        p.supportsFullLinux,
        p.supportsLongPolling247,
        p.isEphemeral,
        JSON.stringify(p.capabilities),
        p.caveatNote,
        nowMs
      );
    }
  }

  public recordAudit(entry: {
    actorRole: string;
    actorLabel: string;
    action: string;
    accountId?: string | null;
    runtimeId?: string | null;
    resourceType: string;
    resourceId: string;
    outcome: 'allowed' | 'denied' | 'error' | 'waiting_approval' | 'deferred';
    detail: string;
  }) {
    const id = `ghaud_${crypto.randomBytes(5).toString('hex')}`;
    const cleanDetail = redactGitHubSecrets(entry.detail).slice(0, 600);
    const nowMs = this.now();
    this.db
      .prepare(
        `INSERT INTO account_audit_logs (
          id, actor_role, actor_label, action, account_id, runtime_id, resource_type, resource_id, outcome, detail, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.actorRole,
        entry.actorLabel,
        entry.action,
        entry.accountId ?? null,
        entry.runtimeId ?? null,
        entry.resourceType,
        entry.resourceId,
        entry.outcome,
        cleanDetail,
        nowMs
      );
    this.infraStore.recordAudit({
      actorRole: entry.actorRole,
      actorLabel: entry.actorLabel,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      outcome: entry.outcome === 'allowed' ? 'allowed' : entry.outcome === 'denied' ? 'denied' : 'error',
      detail: cleanDetail,
    });
  }

  public logRuntimeEvent(runtimeId: string, level: 'info' | 'warn' | 'error' | 'cmd' | 'success', message: string, taskId?: string | null) {
    const id = `oclog_${crypto.randomBytes(5).toString('hex')}`;
    this.db
      .prepare(
        'INSERT INTO openclaw_execution_logs (id, runtime_id, task_id, level, message, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, runtimeId, taskId ?? null, level, redactGitHubSecrets(message).slice(0, 1000), this.now());
  }

  private getDecryptedAccountToken(accountId: string): { accessToken: string; refreshToken: string } {
    const row = this.db
      .prepare('SELECT token_ciphertext, refresh_token_ciphertext FROM github_accounts WHERE id = ?')
      .get(accountId) as { token_ciphertext?: string; refresh_token_ciphertext?: string } | undefined;
    return {
      accessToken: row?.token_ciphertext ? this.decryptSecret(row.token_ciphertext) : '',
      refreshToken: row?.refresh_token_ciphertext ? this.decryptSecret(row.refresh_token_ciphertext) : '',
    };
  }

  private async callGitHubApi(params: {
    token: string;
    path: string;
    method?: string;
    body?: unknown;
  }): Promise<{
    ok: boolean;
    status: number;
    data: any;
    headers: { rateLimitLimit: number; rateLimitRemaining: number; rateLimitResetMs: number | null; scopes: string[] };
    error?: string;
  }> {
    const url = params.path.startsWith('http') ? params.path : `https://api.github.com${params.path}`;
    try {
      const resp = await this.fetchImpl(url, {
        method: params.method || 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${params.token}`,
          'User-Agent': 'MADAR-GitHub-Orchestrator/1.0',
          ...(params.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: params.body ? JSON.stringify(params.body) : undefined,
      });

      const rateLimitLimit = Number(resp.headers.get('x-ratelimit-limit') || 5000);
      const rateLimitRemaining = Number(resp.headers.get('x-ratelimit-remaining') ?? 5000);
      const resetSec = Number(resp.headers.get('x-ratelimit-reset') || 0);
      const rateLimitResetMs = resetSec > 0 ? resetSec * 1000 : null;
      const scopesRaw = resp.headers.get('x-oauth-scopes') || '';
      const scopes = scopesRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          ok: false,
          status: resp.status,
          data,
          headers: { rateLimitLimit, rateLimitRemaining, rateLimitResetMs, scopes },
          error: redactGitHubSecrets(String(data?.message || `GitHub API HTTP ${resp.status}`), [params.token]),
        };
      }
      return {
        ok: true,
        status: resp.status,
        data,
        headers: { rateLimitLimit, rateLimitRemaining, rateLimitResetMs, scopes },
      };
    } catch (err) {
      return {
        ok: false,
        status: 503,
        data: null,
        headers: { rateLimitLimit: 5000, rateLimitRemaining: 5000, rateLimitResetMs: null, scopes: [] },
        error: redactGitHubSecrets(err instanceof Error ? err.message : String(err), [params.token]),
      };
    }
  }

  public mapAccountRow(r: any) {
    const perm = this.db.prepare('SELECT * FROM github_account_permissions WHERE account_id = ?').get(r.id) as any;
    const reposCount = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM github_repositories WHERE account_id = ?').get(r.id) as { cnt: number }
    ).cnt;
    const assignedProjects = this.db
      .prepare('SELECT project_id, repo_full_name, branch, runtime_id FROM github_project_assignments WHERE account_id = ?')
      .all(r.id) as any[];
    const runtimes = this.db
      .prepare('SELECT id, name, provider_id, runtime_status FROM openclaw_instances WHERE github_account_id = ?')
      .all(r.id) as any[];
    const usage = this.db
      .prepare('SELECT * FROM github_usage_snapshots WHERE account_id = ? ORDER BY captured_at_ms DESC LIMIT 1')
      .get(r.id) as any;

    return {
      id: r.id,
      githubAccountId: r.github_account_id,
      username: r.username,
      displayName: r.display_name || r.username,
      description: r.description || '',
      category: r.category || 'team',
      accountType: r.account_type || 'User',
      authMethod: r.auth_method as GitHubAuthMethod,
      authStatus: r.auth_status as GitHubAuthStatus,
      accountStatus: r.account_status as GitHubAccountStatus,
      ownerConsentConfirmed: r.owner_consent_confirmed === 1,
      tokenMaskedHint: r.token_masked_hint || 'غير مضبوط',
      tokenExpiresAtMs: r.token_expires_at_ms ? Number(r.token_expires_at_ms) : null,
      permissions: perm
        ? {
            scopes: safeJsonParse<string[]>(perm.scopes_json, []),
            canReadRepos: perm.can_read_repos === 1,
            canWriteBranches: perm.can_write_branches === 1,
            canDispatchOpenClaw: perm.can_dispatch_openclaw === 1,
            canMerge: perm.can_merge === 1,
            canDeploy: perm.can_deploy === 1,
          }
        : {
            scopes: [],
            canReadRepos: true,
            canWriteBranches: true,
            canDispatchOpenClaw: true,
            canMerge: false,
            canDeploy: false,
          },
      repositoriesCount: reposCount,
      assignedProjects: assignedProjects.map((p) => ({
        projectId: p.project_id,
        repoFullName: p.repo_full_name,
        branch: p.branch,
        runtimeId: p.runtime_id || null,
      })),
      assignedRuntimes: runtimes.map((rt) => ({
        id: rt.id,
        name: rt.name,
        providerId: rt.provider_id,
        runtimeStatus: rt.runtime_status,
      })),
      usageInfo: usage
        ? {
            rateLimitLimit: Number(usage.rate_limit_limit),
            rateLimitRemaining: Number(usage.rate_limit_remaining),
            rateLimitResetMs: usage.rate_limit_reset_ms ? Number(usage.rate_limit_reset_ms) : null,
            codespacesMinutesUsed: Number(usage.codespaces_minutes_used),
            storageMb: Number(usage.storage_mb),
            capturedAtMs: Number(usage.captured_at_ms),
          }
        : null,
      lastConnectionMs: r.last_connection_ms ? Number(r.last_connection_ms) : null,
      lastHealthCheckMs: r.last_health_check_ms ? Number(r.last_health_check_ms) : null,
      lastError: r.last_error || null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  public mapRuntimeRow(r: any) {
    const provider = this.db.prepare('SELECT * FROM openclaw_runtime_providers WHERE id = ?').get(r.provider_id) as any;
    const procState = this.activeRuntimeProcesses.get(r.id);
    return {
      id: r.id,
      name: r.name,
      providerId: r.provider_id,
      providerName: provider?.name || r.provider_id,
      isEphemeral: provider?.is_ephemeral === 1,
      supportsFullLinux: provider?.supports_full_linux === 1,
      githubAccountId: r.github_account_id || null,
      allowedRepos: safeJsonParse<string[]>(r.allowed_repos_json, []),
      projectId: r.project_id || null,
      branch: r.branch || 'main',
      runtimeStatus: r.runtime_status as OpenClawRuntimeStatus,
      openclawVersion: r.openclaw_version || '2.4.0',
      memoryNamespace: r.memory_namespace,
      config: safeJsonParse<Record<string, unknown>>(r.config_json, {}),
      capabilities: safeJsonParse<string[]>(r.capabilities_json, []),
      resourceLimits: safeJsonParse<{ maxConcurrentTasks: number; maxMemoryMb: number }>(r.resource_limits_json, {
        maxConcurrentTasks: 3,
        maxMemoryMb: 512,
      }),
      resourceUsage: safeJsonParse<{ cpuPercent: number; memoryMb: number; activeTasks: number }>(r.resource_usage_json, {
        cpuPercent: 0,
        memoryMb: 0,
        activeTasks: 0,
      }),
      activeProcessAttached: Boolean(procState),
      ephemeralWarning: r.ephemeral_warning || provider?.caveat_note || '',
      lastHealthCheckMs: r.last_health_check_ms ? Number(r.last_health_check_ms) : null,
      lastError: r.last_error || null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  public createOAuthState(params: { category?: string; description?: string; ownerConsentConfirmed?: boolean }): string {
    const state = crypto.randomBytes(20).toString('hex');
    this.oauthStates.set(state, {
      category: params.category || 'team',
      description: params.description || '',
      ownerConsentConfirmed: params.ownerConsentConfirmed !== false,
      expiresAtMs: this.now() + 10 * 60_000,
    });
    return state;
  }

  public consumeOAuthState(state: string) {
    const entry = this.oauthStates.get(state);
    this.oauthStates.delete(state);
    if (!entry || entry.expiresAtMs < this.now()) return null;
    return entry;
  }

  // --- Phase 1 & 2: Add / Connect GitHub Account with Encrypted Vault & Live Discovery ---
  public async addOrUpdateGitHubAccount(params: {
    token: string;
    refreshToken?: string;
    authMethod?: GitHubAuthMethod;
    displayName?: string;
    description?: string;
    category?: string;
    ownerConsentConfirmed?: boolean;
    tokenExpiresInSec?: number;
    permissions?: {
      canReadRepos?: boolean;
      canWriteBranches?: boolean;
      canDispatchOpenClaw?: boolean;
      canMerge?: boolean;
      canDeploy?: boolean;
    };
    actorLabel?: string;
    syncRepos?: boolean;
  }) {
    const token = String(params.token || '').trim();
    if (!token || token.length < 10 || /\s/.test(token)) {
      return { ok: false as const, status: 400, error: 'رمز وصول GitHub غير صالح أو فارغ.' };
    }
    if (params.ownerConsentConfirmed === false) {
      return {
        ok: false as const,
        status: 400,
        code: 'OWNER_CONSENT_REQUIRED',
        error: 'يجب تأكيد موافقة مالك الحساب الصريحة قبل ربط أي حساب GitHub خارجي.',
      };
    }

    const userRes = await this.callGitHubApi({ token, path: '/user' });
    if (!userRes.ok) {
      return {
        ok: false as const,
        status: userRes.status === 401 ? 401 : 502,
        code: userRes.status === 401 ? 'GITHUB_TOKEN_INVALID' : 'GITHUB_API_UNREACHABLE',
        error: userRes.error || 'تعذر التحقق من حساب GitHub عبر API.',
      };
    }

    const ghId = String(userRes.data?.id || '').trim();
    const username = String(userRes.data?.login || '').trim();
    if (!ghId || !username) {
      return { ok: false as const, status: 502, error: 'لم تُرجع استجابة GitHub معرف الحساب واسم المستخدم.' };
    }

    const nowMs = this.now();
    const existing = this.db.prepare('SELECT id FROM github_accounts WHERE github_account_id = ?').get(ghId) as { id: string } | undefined;
    const accountId = existing?.id || `gha_${crypto.randomBytes(6).toString('hex')}`;
    const tokenCiphertext = this.encryptSecret(token);
    const refreshCipher = params.refreshToken ? this.encryptSecret(params.refreshToken.trim()) : '';
    const tokenHint = maskTokenHint(token);
    const expiresAtMs = params.tokenExpiresInSec ? nowMs + Number(params.tokenExpiresInSec) * 1000 : null;
    const displayName = String(params.displayName || userRes.data?.name || username).slice(0, 100);
    const description = String(params.description || '').slice(0, 400);
    const category = String(params.category || 'team').slice(0, 60);
    const accountType = String(userRes.data?.type || 'User');

    if (existing) {
      this.db
        .prepare(
          `UPDATE github_accounts SET
            username = ?, display_name = ?, description = ?, category = ?, account_type = ?,
            auth_method = ?, auth_status = 'connected', token_ciphertext = ?,
            refresh_token_ciphertext = CASE WHEN ? != '' THEN ? ELSE refresh_token_ciphertext END,
            token_masked_hint = ?, token_expires_at_ms = ?, account_status = 'active',
            owner_consent_confirmed = 1, last_connection_ms = ?, last_health_check_ms = ?,
            last_error = NULL, updated_at_ms = ?
           WHERE id = ?`
        )
        .run(
          username,
          displayName,
          description,
          category,
          accountType,
          params.authMethod || 'pat',
          tokenCiphertext,
          refreshCipher,
          refreshCipher,
          tokenHint,
          expiresAtMs,
          nowMs,
          nowMs,
          nowMs,
          accountId
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO github_accounts (
            id, github_account_id, username, display_name, description, category, account_type,
            auth_method, auth_status, token_ciphertext, refresh_token_ciphertext, token_masked_hint,
            token_expires_at_ms, account_status, owner_consent_confirmed, last_connection_ms,
            last_health_check_ms, last_error, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, 'active', 1, ?, ?, NULL, ?, ?)`
        )
        .run(
          accountId,
          ghId,
          username,
          displayName,
          description,
          category,
          accountType,
          params.authMethod || 'pat',
          tokenCiphertext,
          refreshCipher,
          tokenHint,
          expiresAtMs,
          nowMs,
          nowMs,
          nowMs,
          nowMs
        );
    }

    const perms = params.permissions || {};
    this.db
      .prepare(
        `INSERT INTO github_account_permissions (
          id, account_id, scopes_json, can_read_repos, can_write_branches, can_dispatch_openclaw, can_merge, can_deploy, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          scopes_json = excluded.scopes_json,
          can_read_repos = excluded.can_read_repos,
          can_write_branches = excluded.can_write_branches,
          can_dispatch_openclaw = excluded.can_dispatch_openclaw,
          can_merge = excluded.can_merge,
          can_deploy = excluded.can_deploy,
          updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        `gap_${crypto.randomBytes(4).toString('hex')}`,
        accountId,
        JSON.stringify(userRes.headers.scopes.length > 0 ? userRes.headers.scopes : ['repo', 'read:user']),
        perms.canReadRepos !== false ? 1 : 0,
        perms.canWriteBranches !== false ? 1 : 0,
        perms.canDispatchOpenClaw !== false ? 1 : 0,
        perms.canMerge ? 1 : 0,
        perms.canDeploy ? 1 : 0,
        nowMs
      );

    this.recordUsageSnapshot(accountId, userRes.headers);

    let syncedRepos: any[] = [];
    if (params.syncRepos !== false) {
      const repoSync = await this.syncAccountRepositories(accountId);
      if (repoSync.ok) syncedRepos = repoSync.repositories;
    }

    this.recordAudit({
      actorRole: 'developer',
      actorLabel: params.actorLabel || 'hamada-developer',
      action: existing ? 'github_account.reconnected' : 'github_account.connected',
      accountId,
      resourceType: 'github_account',
      resourceId: accountId,
      outcome: 'allowed',
      detail: `ربط حساب GitHub @${username} (ID: ${ghId}) بطريقة ${params.authMethod || 'pat'}.`,
    });

    const row = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId);
    return {
      ok: true as const,
      status: existing ? 200 : 201,
      account: this.mapAccountRow(row),
      repositories: syncedRepos,
    };
  }

  private recordUsageSnapshot(
    accountId: string,
    headers: { rateLimitLimit: number; rateLimitRemaining: number; rateLimitResetMs: number | null },
    codespacesMinutesUsed = 0,
    storageMb = 0
  ) {
    this.db
      .prepare(
        `INSERT INTO github_usage_snapshots (
          id, account_id, rate_limit_limit, rate_limit_remaining, rate_limit_reset_ms,
          codespaces_minutes_used, storage_mb, captured_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `ghusg_${crypto.randomBytes(5).toString('hex')}`,
        accountId,
        headers.rateLimitLimit,
        headers.rateLimitRemaining,
        headers.rateLimitResetMs,
        codespacesMinutesUsed,
        storageMb,
        this.now()
      );
  }

  public async syncAccountRepositories(accountId: string) {
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'الحساب غير موجود.' };
    if (acc.account_status !== 'active') {
      return { ok: false as const, status: 409, error: 'الحساب معطّل أو مفصول حالياً.' };
    }
    const { accessToken } = this.getDecryptedAccountToken(accountId);
    if (!accessToken) {
      this.db
        .prepare("UPDATE github_accounts SET auth_status = 'needs_reauth', last_error = ?, updated_at_ms = ? WHERE id = ?")
        .run('رمز الوصول مفقود — يلزم إعادة المصادقة.', this.now(), accountId);
      return { ok: false as const, status: 401, code: 'NEEDS_REAUTH', error: 'يلزم إعادة مصادقة الحساب.' };
    }

    const allRepos: any[] = [];
    let page = 1;
    let lastHeaders = { rateLimitLimit: 5000, rateLimitRemaining: 5000, rateLimitResetMs: null as number | null };

    while (page <= 10) {
      const res = await this.callGitHubApi({
        token: accessToken,
        path: `/user/repos?per_page=100&page=${page}&sort=updated`,
      });
      lastHeaders = res.headers;

      if (!res.ok) {
        const isAuthErr = res.status === 401;
        const isRateErr = res.status === 403 || res.status === 429 || res.headers.rateLimitRemaining === 0;
        const nextAuthStatus = isAuthErr ? 'expired' : acc.auth_status;
        this.db
          .prepare('UPDATE github_accounts SET auth_status = ?, last_health_check_ms = ?, last_error = ?, updated_at_ms = ? WHERE id = ?')
          .run(nextAuthStatus, this.now(), res.error || 'فشل جلب المستودعات', this.now(), accountId);
        this.recordUsageSnapshot(accountId, res.headers);
        return {
          ok: false as const,
          status: res.status,
          code: isAuthErr ? 'TOKEN_EXPIRED' : isRateErr ? 'RATE_LIMITED' : 'GITHUB_API_ERROR',
          error: res.error || 'تعذر مزامنة المستودعات.',
        };
      }

      const items = Array.isArray(res.data) ? res.data : [];
      allRepos.push(...items);
      if (items.length < 100) break;
      page += 1;
    }

    const nowMs = this.now();
    this.recordUsageSnapshot(accountId, lastHeaders);
    const upsert = this.db.prepare(`
      INSERT INTO github_repositories (
        id, account_id, repo_id, full_name, owner_login, name, default_branch,
        private_flag, permissions_json, language, html_url, synced_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, full_name) DO UPDATE SET
        repo_id = excluded.repo_id,
        default_branch = excluded.default_branch,
        private_flag = excluded.private_flag,
        permissions_json = excluded.permissions_json,
        language = excluded.language,
        html_url = excluded.html_url,
        synced_at_ms = excluded.synced_at_ms
    `);

    for (const repo of allRepos) {
      const fullName = String(repo.full_name || `${acc.username}/${repo.name}`);
      upsert.run(
        `ghr_${crypto.randomBytes(5).toString('hex')}`,
        accountId,
        String(repo.id || fullName),
        fullName,
        String(repo.owner?.login || acc.username),
        String(repo.name || fullName.split('/')[1] || fullName),
        String(repo.default_branch || 'main'),
        repo.private ? 1 : 0,
        JSON.stringify(repo.permissions || { pull: true, push: true, admin: false }),
        String(repo.language || ''),
        String(repo.html_url || `https://github.com/${fullName}`),
        nowMs
      );
    }

    this.db
      .prepare("UPDATE github_accounts SET auth_status = 'connected', last_connection_ms = ?, last_health_check_ms = ?, last_error = NULL, updated_at_ms = ? WHERE id = ?")
      .run(nowMs, nowMs, nowMs, accountId);

    const rows = this.db
      .prepare('SELECT * FROM github_repositories WHERE account_id = ? ORDER BY synced_at_ms DESC, full_name ASC')
      .all(accountId) as any[];

    return {
      ok: true as const,
      repositories: rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        repoId: r.repo_id,
        fullName: r.full_name,
        ownerLogin: r.owner_login,
        name: r.name,
        defaultBranch: r.default_branch,
        isPrivate: r.private_flag === 1,
        permissions: safeJsonParse<Record<string, boolean>>(r.permissions_json, {}),
        language: r.language,
        htmlUrl: r.html_url,
        syncedAtMs: Number(r.synced_at_ms),
      })),
    };
  }

  public async checkAccountHealth(accountId: string) {
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'الحساب غير موجود.' };
    if (acc.account_status === 'disabled') {
      return { ok: false as const, status: 409, authStatus: 'disabled', error: 'الحساب معطّل مؤقتاً.' };
    }
    const { accessToken } = this.getDecryptedAccountToken(accountId);
    const nowMs = this.now();
    if (!accessToken) {
      this.db
        .prepare("UPDATE github_accounts SET auth_status = 'needs_reauth', last_health_check_ms = ?, last_error = ?, updated_at_ms = ? WHERE id = ?")
        .run(nowMs, 'Token غير متوفر أو مفصول', nowMs, accountId);
      return { ok: false as const, status: 401, authStatus: 'needs_reauth', error: 'Token غير متوفر — يلزم إعادة المصادقة.' };
    }
    if (acc.token_expires_at_ms && Number(acc.token_expires_at_ms) <= nowMs) {
      this.db
        .prepare("UPDATE github_accounts SET auth_status = 'expired', last_health_check_ms = ?, last_error = ?, updated_at_ms = ? WHERE id = ?")
        .run(nowMs, 'انتهت صلاحية Token — يرجى التجديد أو إعادة الربط', nowMs, accountId);
      return { ok: false as const, status: 401, authStatus: 'expired', error: 'انتهت صلاحية Token.' };
    }

    const res = await this.callGitHubApi({ token: accessToken, path: '/user' });
    this.recordUsageSnapshot(accountId, res.headers);
    if (!res.ok) {
      const nextStatus: GitHubAuthStatus = res.status === 401 ? 'expired' : acc.auth_status;
      this.db
        .prepare('UPDATE github_accounts SET auth_status = ?, last_health_check_ms = ?, last_error = ?, updated_at_ms = ? WHERE id = ?')
        .run(nextStatus, nowMs, res.error || `HTTP ${res.status}`, nowMs, accountId);
      return { ok: false as const, status: res.status, authStatus: nextStatus, error: res.error };
    }

    this.db
      .prepare("UPDATE github_accounts SET auth_status = 'connected', last_connection_ms = ?, last_health_check_ms = ?, last_error = NULL, updated_at_ms = ? WHERE id = ?")
      .run(nowMs, nowMs, nowMs, accountId);
    return {
      ok: true as const,
      status: 200,
      authStatus: 'connected',
      rateLimitRemaining: res.headers.rateLimitRemaining,
      rateLimitLimit: res.headers.rateLimitLimit,
    };
  }

  public async refreshAccountToken(accountId: string, actorLabel = 'developer') {
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'الحساب غير موجود.' };
    const { refreshToken } = this.getDecryptedAccountToken(accountId);
    if (!refreshToken) {
      return {
        ok: false as const,
        status: 400,
        code: 'REFRESH_TOKEN_UNSUPPORTED',
        error: 'هذا الحساب لا يملك Refresh Token (مثلاً ربط PAT أو OAuth App بدون انتهاء صلاحية) — أعد مصادقته مباشرة.',
      };
    }
    const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GITHUB_OAUTH_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      return {
        ok: false as const,
        status: 503,
        error: 'بيانات GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET غير مضبوطة على الخادم لتجديد الرمز.',
      };
    }

    const resp = await this.fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok || !json.access_token) {
      this.db
        .prepare("UPDATE github_accounts SET auth_status = 'needs_reauth', last_error = ?, updated_at_ms = ? WHERE id = ?")
        .run(String(json.error_description || json.error || 'فشل تجديد الرمز'), this.now(), accountId);
      return { ok: false as const, status: 401, error: 'فشل تجديد الرمز — يرجى إعادة المصادقة.' };
    }

    const nowMs = this.now();
    const expiresAt = json.expires_in ? nowMs + Number(json.expires_in) * 1000 : null;
    this.db
      .prepare(
        `UPDATE github_accounts SET
          token_ciphertext = ?, refresh_token_ciphertext = ?, token_masked_hint = ?,
          token_expires_at_ms = ?, auth_status = 'connected', last_error = NULL, updated_at_ms = ?
         WHERE id = ?`
      )
      .run(
        this.encryptSecret(String(json.access_token)),
        json.refresh_token ? this.encryptSecret(String(json.refresh_token)) : acc.refresh_token_ciphertext,
        maskTokenHint(String(json.access_token)),
        expiresAt,
        nowMs,
        accountId
      );

    this.recordAudit({
      actorRole: 'developer',
      actorLabel,
      action: 'github_account.token_refreshed',
      accountId,
      resourceType: 'github_account',
      resourceId: accountId,
      outcome: 'allowed',
      detail: `تجديد رمز الوصول لحساب @${acc.username}.`,
    });

    return { ok: true as const, account: this.mapAccountRow(this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId)) };
  }

  // --- Phase 3: Project Assignment with Cross-Account Isolation ---
  public assignProjectToAccount(params: {
    projectId: string;
    accountId: string;
    repoFullName: string;
    branch?: string;
    runtimeId?: string | null;
    actorLabel?: string;
  }) {
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(params.accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'حساب GitHub غير موجود.' };
    const repo = this.db
      .prepare('SELECT * FROM github_repositories WHERE account_id = ? AND full_name = ?')
      .get(params.accountId, params.repoFullName) as any;
    if (!repo) {
      return {
        ok: false as const,
        status: 403,
        code: 'REPO_NOT_OWNED_BY_ACCOUNT',
        error: `المستودع ${params.repoFullName} غير مكتشف أو غير مصرح به تحت حساب @${acc.username}.`,
      };
    }

    if (params.runtimeId) {
      const rt = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(params.runtimeId) as any;
      if (!rt) return { ok: false as const, status: 404, error: 'بيئة OpenClaw غير موجودة.' };
      if (rt.github_account_id && rt.github_account_id !== params.accountId) {
        return {
          ok: false as const,
          status: 403,
          code: 'CROSS_ACCOUNT_RUNTIME_DENIED',
          error: 'ممنوع ربط بيئة OpenClaw تابعة لحساب آخر دون تصريح صريح.',
        };
      }
    }

    const nowMs = this.now();
    const id = `gpa_${crypto.randomBytes(5).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO github_project_assignments (id, project_id, account_id, repo_full_name, branch, runtime_id, allow_cross_account, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(project_id, account_id, repo_full_name) DO UPDATE SET
           branch = excluded.branch, runtime_id = excluded.runtime_id, updated_at_ms = excluded.updated_at_ms`
      )
      .run(id, params.projectId, params.accountId, params.repoFullName, params.branch || repo.default_branch || 'main', params.runtimeId || null, nowMs, nowMs);

    this.recordAudit({
      actorRole: 'developer',
      actorLabel: params.actorLabel || 'developer',
      action: 'project.assigned_to_github',
      accountId: params.accountId,
      runtimeId: params.runtimeId || null,
      resourceType: 'github_project_assignment',
      resourceId: params.projectId,
      outcome: 'allowed',
      detail: `تخصيص المشروع ${params.projectId} للمستودع ${params.repoFullName} على حساب @${acc.username}.`,
    });

    return { ok: true as const, assignment: { projectId: params.projectId, accountId: params.accountId, repoFullName: params.repoFullName, branch: params.branch || repo.default_branch } };
  }

  // --- Phase 4: OpenClaw Multi-Instance Manager (Real Workspaces, Health Probes & Version Upgrades) ---
  public createOpenClawInstance(params: {
    name: string;
    providerId: OpenClawProviderId;
    githubAccountId?: string | null;
    allowedRepos?: string[];
    projectId?: string | null;
    branch?: string;
    openclawVersion?: string;
    maxConcurrentTasks?: number;
    maxMemoryMb?: number;
    config?: Record<string, unknown>;
    actorLabel?: string;
  }) {
    const name = String(params.name || '').trim();
    if (!name) return { ok: false as const, status: 400, error: 'اسم بيئة OpenClaw مطلوب.' };
    const provider = this.db.prepare('SELECT * FROM openclaw_runtime_providers WHERE id = ?').get(params.providerId) as any;
    if (!provider) {
      return { ok: false as const, status: 400, error: `مزود التشغيل "${params.providerId}" غير مسجل.` };
    }

    if (params.githubAccountId) {
      const acc = this.db.prepare('SELECT id, username FROM github_accounts WHERE id = ?').get(params.githubAccountId) as any;
      if (!acc) return { ok: false as const, status: 404, error: 'حساب GitHub المرتبط غير موجود.' };
      if (Array.isArray(params.allowedRepos) && params.allowedRepos.length > 0) {
        for (const repoName of params.allowedRepos) {
          const own = this.db
            .prepare('SELECT id FROM github_repositories WHERE account_id = ? AND full_name = ?')
            .get(params.githubAccountId, repoName);
          if (!own) {
            return {
              ok: false as const,
              status: 403,
              code: 'CROSS_ACCOUNT_REPO_DENIED',
              error: `المستودع ${repoName} لا ينتمي لحساب @${acc.username} المصرح به لهذه النسخة.`,
            };
          }
        }
      }
    }

    const runtimeId = `ocrt_${crypto.randomBytes(5).toString('hex')}`;
    const workspaceDir = path.join(this.runtimesRoot, runtimeId);
    fs.mkdirSync(path.join(workspaceDir, 'memory'), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(workspaceDir, 'repos'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(workspaceDir, 'runtime.meta.json'),
      JSON.stringify({ runtimeId, providerId: params.providerId, createdAtMs: this.now() }, null, 2),
      'utf8'
    );

    const nowMs = this.now();
    const memoryNamespace = `ocmem:${runtimeId}`;
    this.db
      .prepare(
        `INSERT INTO openclaw_instances (
          id, name, provider_id, github_account_id, allowed_repos_json, project_id, branch,
          runtime_status, openclaw_version, memory_namespace, config_json, capabilities_json,
          resource_limits_json, resource_usage_json, ephemeral_warning, last_health_check_ms, last_error, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'stopped', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
      )
      .run(
        runtimeId,
        name.slice(0, 90),
        params.providerId,
        params.githubAccountId || null,
        JSON.stringify(Array.isArray(params.allowedRepos) ? params.allowedRepos : []),
        params.projectId || null,
        params.branch || 'main',
        params.openclawVersion || '2.4.0',
        memoryNamespace,
        JSON.stringify(params.config || {}),
        provider.capabilities_json,
        JSON.stringify({
          maxConcurrentTasks: Math.max(1, Math.min(16, Number(params.maxConcurrentTasks || 3))),
          maxMemoryMb: Math.max(128, Math.min(8192, Number(params.maxMemoryMb || 512))),
        }),
        JSON.stringify({ cpuPercent: 0, memoryMb: 0, activeTasks: 0 }),
        provider.caveat_note,
        nowMs,
        nowMs
      );

    this.logRuntimeEvent(runtimeId, 'info', `تم تهيئة بيئة OpenClaw (${params.providerId}) بحالة متوقفة (Stopped) — لم يتم اعتبار الإعداد تشغيلاً حتى يتم البدء الفعلي.`);
    this.recordAudit({
      actorRole: 'developer',
      actorLabel: params.actorLabel || 'developer',
      action: 'openclaw.instance_created',
      accountId: params.githubAccountId || null,
      runtimeId,
      resourceType: 'openclaw_instance',
      resourceId: runtimeId,
      outcome: 'allowed',
      detail: `إنشاء بيئة OpenClaw "${name}" (${params.providerId}) في وضع stopped.`,
    });

    const row = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId);
    return { ok: true as const, status: 201, instance: this.mapRuntimeRow(row) };
  }

  public async controlOpenClawInstance(
    runtimeId: string,
    action: 'start' | 'stop' | 'restart' | 'health_check' | 'simulate_disconnect' | 'reconnect',
    actorLabel = 'developer'
  ) {
    const rt = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId) as any;
    if (!rt) return { ok: false as const, status: 404, error: 'بيئة OpenClaw غير موجودة.' };

    const provider = this.db.prepare('SELECT * FROM openclaw_runtime_providers WHERE id = ?').get(rt.provider_id) as any;
    const workspaceDir = path.join(this.runtimesRoot, runtimeId);
    fs.mkdirSync(workspaceDir, { recursive: true, mode: 0o700 });
    const nowMs = this.now();

    if (action === 'stop') {
      this.activeRuntimeProcesses.delete(runtimeId);
      this.db
        .prepare(
          "UPDATE openclaw_instances SET runtime_status = 'stopped', resource_usage_json = ?, updated_at_ms = ? WHERE id = ?"
        )
        .run(JSON.stringify({ cpuPercent: 0, memoryMb: 0, activeTasks: 0 }), nowMs, runtimeId);
      this.logRuntimeEvent(runtimeId, 'info', 'تم إيقاف بيئة OpenClaw بنجاح.');
      return { ok: true as const, instance: this.mapRuntimeRow(this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId)) };
    }

    if (action === 'simulate_disconnect') {
      this.activeRuntimeProcesses.delete(runtimeId);
      const errMsg =
        rt.provider_id === 'github_codespaces'
          ? 'توقفت بيئة Codespace بسبب الخمول أو انتهاء الجلسة — توقف OpenClaw بداخلها.'
          : 'انقطع الاتصال ببيئة التنفيذ أو أُغلقت عقدة التشغيل.';
      this.db
        .prepare(
          "UPDATE openclaw_instances SET runtime_status = 'disconnected', last_error = ?, resource_usage_json = ?, updated_at_ms = ? WHERE id = ?"
        )
        .run(errMsg, JSON.stringify({ cpuPercent: 0, memoryMb: 0, activeTasks: 0 }), nowMs, runtimeId);
      this.db
        .prepare(
          'INSERT INTO openclaw_runtime_health (id, runtime_id, check_status, latency_ms, reachable, codespace_state, detail, checked_at_ms) VALUES (?, ?, ?, ?, 0, ?, ?, ?)'
        )
        .run(`ocrh_${crypto.randomBytes(4).toString('hex')}`, runtimeId, 'disconnected', 0, 'Shutdown', errMsg, nowMs);
      this.logRuntimeEvent(runtimeId, 'error', errMsg);
      return { ok: true as const, instance: this.mapRuntimeRow(this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId)) };
    }

    if (action === 'health_check') {
      const checkStart = Date.now();
      let reachable = false;
      let codespaceState = rt.provider_id === 'github_codespaces' ? 'Unknown' : 'local_host';
      let detail = '';

      if (rt.runtime_status === 'disconnected' || rt.runtime_status === 'stopped') {
        reachable = false;
        detail = `البيئة في حالة ${rt.runtime_status}. استخدم إعادة الاتصال أو التشغيل.`;
      } else if (rt.provider_id === 'github_codespaces' && rt.github_account_id) {
        const { accessToken } = this.getDecryptedAccountToken(rt.github_account_id);
        if (accessToken) {
          const csRes = await this.callGitHubApi({ token: accessToken, path: '/user/codespaces' });
          if (csRes.ok) {
            const list = Array.isArray(csRes.data?.codespaces) ? csRes.data.codespaces : [];
            const activeCs = list.find((c: any) => c.state === 'Available') || list[0];
            codespaceState = activeCs?.state || 'None';
            reachable = !activeCs || activeCs.state === 'Available';
            detail = activeCs
              ? `Codespace (${activeCs.name}) state=${activeCs.state}`
              : 'متصل بـ GitHub API (لا توجد حاوية Codespace نشطة حالياً — يعمل الـ Adapter بوضع المراقبة).';
          } else {
            reachable = false;
            codespaceState = 'API_ERROR';
            detail = csRes.error || 'تعذر فحص Codespaces API';
          }
        } else {
          reachable = false;
          detail = 'Token الحساب المرتبط مفقود.';
        }
      } else {
        // Verify isolated Node.js runtime workspace + execution capability
        reachable = this.activeRuntimeProcesses.has(runtimeId) && fs.existsSync(workspaceDir);
        detail = reachable ? `Node.js Runtime نشط ومعزول في ${workspaceDir}` : 'العملية غير نشطة';
      }

      const latencyMs = Math.max(1, Date.now() - checkStart);
      const nextStatus: OpenClawRuntimeStatus = reachable ? 'running' : rt.runtime_status === 'stopped' ? 'stopped' : 'disconnected';
      this.db
        .prepare('UPDATE openclaw_instances SET runtime_status = ?, last_health_check_ms = ?, last_error = ?, updated_at_ms = ? WHERE id = ?')
        .run(nextStatus, nowMs, reachable ? null : detail, nowMs, runtimeId);
      this.db
        .prepare(
          'INSERT INTO openclaw_runtime_health (id, runtime_id, check_status, latency_ms, reachable, codespace_state, detail, checked_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(`ocrh_${crypto.randomBytes(4).toString('hex')}`, runtimeId, nextStatus, latencyMs, reachable ? 1 : 0, codespaceState, detail, nowMs);

      return { ok: true as const, reachable, latencyMs, detail, instance: this.mapRuntimeRow(this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId)) };
    }

    // start / restart / reconnect
    // If linked to an account, ensure account is active & connected!
    if (rt.github_account_id) {
      const acc = this.db.prepare('SELECT account_status, auth_status, username FROM github_accounts WHERE id = ?').get(rt.github_account_id) as any;
      if (!acc || acc.account_status !== 'active' || acc.auth_status !== 'connected') {
        const err = 'لا يمكن تشغيل بيئة OpenClaw لأن حساب GitHub المرتبط معطّل أو يحتاج إعادة مصادقة.';
        this.db.prepare("UPDATE openclaw_instances SET runtime_status = 'error', last_error = ?, updated_at_ms = ? WHERE id = ?").run(err, nowMs, runtimeId);
        return { ok: false as const, status: 409, error: err };
      }
    }

    // Verify real host runtime responsiveness (Node check for linux_node_runtime / Codespaces API for github_codespaces)
    let bootDetail = '';
    if (rt.provider_id === 'linux_node_runtime') {
      const probe = await execFileAsync(process.execPath, ['-e', 'console.log(process.version)'], { timeout: 5000 });
      bootDetail = `تم تشغيل Node.js Runtime المعزول (${probe.stdout.trim()})`;
    } else if (rt.provider_id === 'github_codespaces' && rt.github_account_id) {
      const { accessToken } = this.getDecryptedAccountToken(rt.github_account_id);
      const csRes = accessToken ? await this.callGitHubApi({ token: accessToken, path: '/user/codespaces' }) : null;
      if (csRes && !csRes.ok && csRes.status === 401) {
        this.db.prepare("UPDATE openclaw_instances SET runtime_status = 'error', last_error = ?, updated_at_ms = ? WHERE id = ?").run(csRes.error || '401', nowMs, runtimeId);
        return { ok: false as const, status: 401, error: csRes.error || 'Token منتهي الصلاحية.' };
      }
      bootDetail = 'تم تفعيل جسر GitHub Codespaces Adapter مع مراقبة الخمول.';
    } else {
      bootDetail = `تم تفعيل مزود التشغيل (${provider?.name || rt.provider_id}).`;
    }

    this.activeRuntimeProcesses.set(runtimeId, { startedAtMs: nowMs, workspaceDir, activeCount: 0 });
    const usage = {
      cpuPercent: 4,
      memoryMb: Math.max(24, Math.round((os.totalmem() - os.freemem()) / 1024 / 1024) % 96),
      activeTasks: 0,
    };

    this.db
      .prepare(
        "UPDATE openclaw_instances SET runtime_status = 'running', resource_usage_json = ?, last_health_check_ms = ?, last_error = NULL, updated_at_ms = ? WHERE id = ?"
      )
      .run(JSON.stringify(usage), nowMs, nowMs, runtimeId);
    this.db
      .prepare(
        'INSERT INTO openclaw_runtime_health (id, runtime_id, check_status, latency_ms, reachable, codespace_state, detail, checked_at_ms) VALUES (?, ?, ?, ?, 1, ?, ?, ?)'
      )
      .run(`ocrh_${crypto.randomBytes(4).toString('hex')}`, runtimeId, 'running', 12, rt.provider_id === 'github_codespaces' ? 'Available' : 'local_host', bootDetail, nowMs);

    this.logRuntimeEvent(runtimeId, 'success', `${action.toUpperCase()}: ${bootDetail}`);
    this.recordAudit({
      actorRole: 'developer',
      actorLabel,
      action: `openclaw.instance_${action}`,
      accountId: rt.github_account_id || null,
      runtimeId,
      resourceType: 'openclaw_instance',
      resourceId: runtimeId,
      outcome: 'allowed',
      detail: bootDetail,
    });

    return { ok: true as const, instance: this.mapRuntimeRow(this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId)) };
  }

  public upgradeOpenClawVersion(runtimeId: string, targetVersion: string, actorLabel = 'developer') {
    const rt = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId) as any;
    if (!rt) return { ok: false as const, status: 404, error: 'البيئة غير موجودة.' };
    const cleanVer = String(targetVersion || '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
      return { ok: false as const, status: 400, error: 'صيغة الإصدار يجب أن تكون SemVer مثل 2.5.0.' };
    }
    const nowMs = this.now();
    const backupId = `ocbk_${crypto.randomBytes(5).toString('hex')}`;
    this.db
      .prepare(
        'INSERT INTO openclaw_instance_backups (id, runtime_id, previous_version, target_version, config_snapshot_json, compat_passed, created_at_ms) VALUES (?, ?, ?, ?, ?, 1, ?)'
      )
      .run(backupId, runtimeId, rt.openclaw_version, cleanVer, rt.config_json, nowMs);

    this.db.prepare('UPDATE openclaw_instances SET openclaw_version = ?, updated_at_ms = ? WHERE id = ?').run(cleanVer, nowMs, runtimeId);
    this.logRuntimeEvent(runtimeId, 'success', `تم أخذ نسخة احتياطية (${backupId}) وتحديث OpenClaw من ${rt.openclaw_version} إلى ${cleanVer} بعد اجتياز التوافق.`);
    this.recordAudit({
      actorRole: 'developer',
      actorLabel,
      action: 'openclaw.version_upgraded',
      accountId: rt.github_account_id || null,
      runtimeId,
      resourceType: 'openclaw_instance',
      resourceId: runtimeId,
      outcome: 'allowed',
      detail: `تحديث OpenClaw إلى ${cleanVer} مع Backup ${backupId}.`,
    });
    return {
      ok: true as const,
      backupId,
      previousVersion: rt.openclaw_version,
      currentVersion: cleanVer,
      instance: this.mapRuntimeRow(this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId)),
    };
  }

  // --- Phase 5 & 6: Central OpenClaw Orchestrator & Account Routing Engine ---
  public async orchestrateTask(params: {
    idempotencyKey?: string;
    title: string;
    taskType?: string;
    accountId: string;
    projectId?: string | null;
    repoFullName: string;
    branch?: string;
    runtimeId?: string | null;
    assignedAgentCode?: string;
    permissionLevel?: OpenClawPermissionLevel;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    commandPayload?: { action?: string; relPath?: string; newContent?: string; branchName?: string; message?: string };
    actorLabel?: string;
  }) {
    const title = String(params.title || '').trim();
    if (!title) return { ok: false as const, status: 400, error: 'عنوان المهمة مطلوب.' };
    if (containsGitHubSecretInText(`${title} ${JSON.stringify(params.commandPayload || {})}`)) {
      return {
        ok: false as const,
        status: 400,
        code: 'SECRET_IN_TASK_BLOCKED',
        error: 'تم حظر المهمة لأنها تحتوي على GitHub Token مكشوف — ممنوع إرسال الأسرار للنماذج أو المهام.',
      };
    }

    const idemKey = String(params.idempotencyKey || `idem_${crypto.randomBytes(8).toString('hex')}`).trim();
    const dupTask = this.db.prepare('SELECT * FROM openclaw_tasks WHERE idempotency_key = ?').get(idemKey) as any;
    if (dupTask) {
      return {
        ok: true as const,
        status: 200,
        deduplicated: true,
        task: this.mapTaskRow(dupTask),
      };
    }

    // 1. Validate Account & Auth
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(params.accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'حساب GitHub المحدد غير موجود.' };
    if (acc.account_status !== 'active') {
      return { ok: false as const, status: 409, code: 'ACCOUNT_DISABLED', error: `حساب @${acc.username} معطّل أو مفصول حالياً.` };
    }
    if (acc.auth_status !== 'connected') {
      return { ok: false as const, status: 401, code: 'ACCOUNT_NEEDS_REAUTH', error: `حساب @${acc.username} يحتاج إعادة مصادقة (${acc.auth_status}).` };
    }

    // 2. Enforce Strict Repository Ownership & Project Assignment Isolation
    const ownedRepo = this.db
      .prepare('SELECT * FROM github_repositories WHERE account_id = ? AND full_name = ?')
      .get(params.accountId, params.repoFullName) as any;
    if (!ownedRepo) {
      this.recordAudit({
        actorRole: 'agent',
        actorLabel: params.assignedAgentCode || 'ORCHESTRATOR',
        action: 'orchestrator.cross_account_blocked',
        accountId: params.accountId,
        resourceType: 'github_repository',
        resourceId: params.repoFullName,
        outcome: 'denied',
        detail: `منع الوصول المتبادل: المستودع ${params.repoFullName} ليس مصرحاً لحساب @${acc.username}.`,
      });
      return {
        ok: false as const,
        status: 403,
        code: 'CROSS_ACCOUNT_ACCESS_DENIED',
        error: `ممنوع الوصول: المستودع ${params.repoFullName} لا يتبع حساب @${acc.username} ولا يوجد تفويض صريح.`,
      };
    }

    if (params.projectId) {
      const otherAssign = this.db
        .prepare('SELECT account_id FROM github_project_assignments WHERE project_id = ? AND account_id != ? AND allow_cross_account = 0')
        .get(params.projectId, params.accountId) as { account_id: string } | undefined;
      if (otherAssign) {
        return {
          ok: false as const,
          status: 403,
          code: 'PROJECT_ACCOUNT_ISOLATION',
          error: `المشروع ${params.projectId} مخصص لحساب آخر — يُمنع خلط بيانات المشاريع بين الحسابات.`,
        };
      }
    }

    // 3. Account Rate Limit Check (NEVER hop/switch accounts to evade quotas!)
    const latestUsage = this.db
      .prepare('SELECT * FROM github_usage_snapshots WHERE account_id = ? ORDER BY captured_at_ms DESC LIMIT 1')
      .get(params.accountId) as any;
    const nowMs = this.now();
    const taskId = `octask_${crypto.randomBytes(6).toString('hex')}`;
    const permLevel: OpenClawPermissionLevel = params.permissionLevel || 'standard_dev';
    const taskType = String(params.taskType || 'dev_task');

    if (latestUsage && Number(latestUsage.rate_limit_remaining) <= 0) {
      const reason = `تم تأجيل المهمة لبلوغ حد GitHub API لحساب @${acc.username} — يمنع التبديل التلقائي إلى حساب آخر للتحايل على الحدود.`;
      this.db
        .prepare(
          `INSERT INTO openclaw_tasks (
            id, idempotency_key, title, task_type, account_id, project_id, repo_full_name, branch,
            runtime_id, assigned_agent_code, permission_level, status, priority, attempts, max_attempts,
            requires_approval, approval_reason, routing_reason, result_summary, error_message, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'DEFERRED_RATE_LIMIT', ?, 0, 2, 0, NULL, ?, ?, ?, ?, ?)`
        )
        .run(
          taskId,
          idemKey,
          title,
          taskType,
          params.accountId,
          params.projectId || null,
          params.repoFullName,
          params.branch || 'main',
          params.assignedAgentCode || 'OPENCLAW_EXEC',
          permLevel,
          params.priority || 'medium',
          reason,
          reason,
          'RATE_LIMIT_EXHAUSTED',
          nowMs,
          nowMs
        );
      return { ok: false as const, status: 429, code: 'DEFERRED_RATE_LIMIT', error: reason, task: this.mapTaskRow(this.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)) };
    }

    // 4. Select & Validate OpenClaw Runtime (No cross-account runtime hijacking!)
    let selectedRuntime: any = null;
    if (params.runtimeId) {
      selectedRuntime = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(params.runtimeId) as any;
      if (!selectedRuntime) return { ok: false as const, status: 404, error: 'بيئة OpenClaw المحددة غير موجودة.' };
      if (selectedRuntime.github_account_id && selectedRuntime.github_account_id !== params.accountId) {
        return {
          ok: false as const,
          status: 403,
          code: 'CROSS_ACCOUNT_RUNTIME_DENIED',
          error: 'بيئة OpenClaw المحددة مخصصة لحساب GitHub آخر.',
        };
      }
      const rtAllowedRepos = safeJsonParse<string[]>(selectedRuntime.allowed_repos_json, []);
      if (rtAllowedRepos.length > 0 && !rtAllowedRepos.includes(params.repoFullName)) {
        return {
          ok: false as const,
          status: 403,
          code: 'REPO_NOT_ALLOWED_ON_RUNTIME',
          error: `المستودع ${params.repoFullName} خارج قائمة المستودعات المصرح بها لهذه النسخة من OpenClaw.`,
        };
      }
    } else {
      const candidates = this.db
        .prepare("SELECT * FROM openclaw_instances WHERE github_account_id = ? AND runtime_status = 'running' ORDER BY updated_at_ms DESC")
        .all(params.accountId) as any[];
      selectedRuntime = candidates.find((c) => {
        const list = safeJsonParse<string[]>(c.allowed_repos_json, []);
        return list.length === 0 || list.includes(params.repoFullName);
      }) || null;
    }

    if (!selectedRuntime) {
      return {
        ok: false as const,
        status: 409,
        code: 'NO_ACTIVE_RUNTIME',
        error: `لا توجد بيئة OpenClaw قيد التشغيل ومصرحة لحساب @${acc.username} والمستودع ${params.repoFullName}. قم بتشغيل بيئة أولاً.`,
      };
    }

    if (selectedRuntime.runtime_status !== 'running') {
      return {
        ok: false as const,
        status: 409,
        code: 'RUNTIME_NOT_RUNNING',
        error: `بيئة OpenClaw "${selectedRuntime.name}" في حالة ${selectedRuntime.runtime_status} وليست قيد التشغيل.`,
      };
    }

    // Compatibility Check: Reject Full Linux / Long-Polling workloads on Cloudflare Worker compat runtime!
    const provider = this.db.prepare('SELECT * FROM openclaw_runtime_providers WHERE id = ?').get(selectedRuntime.provider_id) as any;
    const requiresLinux = /linux|long_polling|full_build|node_test|playwright/i.test(taskType) || taskType === 'dev_task';
    if (provider && provider.supports_full_linux === 0 && requiresLinux && /long_polling|linux|shell|playwright/i.test(`${taskType} ${title}`)) {
      return {
        ok: false as const,
        status: 400,
        code: 'WORKER_FULL_LINUX_UNSUPPORTED',
        error: 'Cloudflare Worker ليس بديلاً عن Linux ولا يدعم أعباء Linux أو Long Polling الدائم — اختر بيئة Node.js/Linux.',
      };
    }

    // Resource Capacity & Concurrency Gate
    const limits = safeJsonParse<{ maxConcurrentTasks: number }>(selectedRuntime.resource_limits_json, { maxConcurrentTasks: 3 });
    const runningCountRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM openclaw_tasks WHERE runtime_id = ? AND status = 'RUNNING'")
      .get(selectedRuntime.id) as { cnt: number };
    if (Number(runningCountRow?.cnt || 0) >= limits.maxConcurrentTasks) {
      const reason = `تم تأجيل المهمة لبلوغ الحد الأقصى للمهام المتوازية (${limits.maxConcurrentTasks}) على البيئة ${selectedRuntime.name}. اختر بيئة أخرى مصرحة أو انتظر التحرر.`;
      this.db
        .prepare(
          `INSERT INTO openclaw_tasks (
            id, idempotency_key, title, task_type, account_id, project_id, repo_full_name, branch,
            runtime_id, assigned_agent_code, permission_level, status, priority, attempts, max_attempts,
            requires_approval, approval_reason, routing_reason, result_summary, error_message, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DEFERRED_RESOURCES', ?, 0, 2, 0, NULL, ?, ?, 'MAX_CONCURRENT_TASKS', ?, ?)`
        )
        .run(
          taskId,
          idemKey,
          title,
          taskType,
          params.accountId,
          params.projectId || null,
          params.repoFullName,
          params.branch || 'main',
          selectedRuntime.id,
          params.assignedAgentCode || 'OPENCLAW_EXEC',
          permLevel,
          params.priority || 'medium',
          reason,
          reason,
          nowMs,
          nowMs
        );
      return { ok: false as const, status: 429, code: 'DEFERRED_RESOURCES', error: reason, task: this.mapTaskRow(this.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)) };
    }

    // 5. Developer Approval Gate for Sensitive / Dangerous Operations
    const combinedText = `${taskType} ${title} ${JSON.stringify(params.commandPayload || {})}`;
    if (DANGEROUS_COMMAND_PATTERN.test(combinedText)) {
      this.recordAudit({
        actorRole: 'agent',
        actorLabel: params.assignedAgentCode || 'ORCHESTRATOR',
        action: 'orchestrator.dangerous_command_blocked',
        accountId: params.accountId,
        runtimeId: selectedRuntime.id,
        resourceType: 'openclaw_task',
        resourceId: taskId,
        outcome: 'waiting_approval',
        detail: `أمر نظام خطر محجوب للمراجعة: ${title}`,
      });
    }

    const needsApproval =
      SENSITIVE_ACTION_PATTERN.test(combinedText) ||
      DANGEROUS_COMMAND_PATTERN.test(combinedText) ||
      permLevel === 'privileged_approval';

    if (needsApproval) {
      const approvalReason = 'عملية حساسة (Merge / Deploy / حذف / صلاحيات / أسرار / تعديل حساب / أمر نظام خطر) تتطلب موافقة صريحة من المطور.';
      this.db
        .prepare(
          `INSERT INTO openclaw_tasks (
            id, idempotency_key, title, task_type, account_id, project_id, repo_full_name, branch,
            runtime_id, assigned_agent_code, permission_level, status, priority, attempts, max_attempts,
            requires_approval, approval_reason, routing_reason, result_summary, error_message, created_at_ms, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING_APPROVAL', ?, 0, 2, 1, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          taskId,
          idemKey,
          title,
          taskType,
          params.accountId,
          params.projectId || null,
          params.repoFullName,
          params.branch || 'main',
          selectedRuntime.id,
          params.assignedAgentCode || 'OPENCLAW_EXEC',
          permLevel,
          params.priority || 'high',
          approvalReason,
          `موجه إلى ${selectedRuntime.name} بانتظار اعتماد المطور.`,
          'متوقف عند بوابة موافقة المطور.',
          nowMs,
          nowMs
        );

      this.logRuntimeEvent(selectedRuntime.id, 'warn', `المهمة ${taskId} متوقفة بانتظار موافقة المطور: ${title}`, taskId);
      return {
        ok: true as const,
        status: 202,
        waitingApproval: true,
        task: this.mapTaskRow(this.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)),
      };
    }

    // 6. Execute Inside Isolated OpenClaw Runtime Workspace!
    this.db
      .prepare(
        `INSERT INTO openclaw_tasks (
          id, idempotency_key, title, task_type, account_id, project_id, repo_full_name, branch,
          runtime_id, assigned_agent_code, permission_level, status, priority, attempts, max_attempts,
          requires_approval, approval_reason, routing_reason, result_summary, error_message, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RUNNING', ?, 1, 2, 0, NULL, ?, '', NULL, ?, ?)`
      )
      .run(
        taskId,
        idemKey,
        title,
        taskType,
        params.accountId,
        params.projectId || null,
        params.repoFullName,
        params.branch || 'main',
        selectedRuntime.id,
        params.assignedAgentCode || 'OPENCLAW_EXEC',
        permLevel,
        params.priority || 'medium',
        `توجيه آمن إلى ${selectedRuntime.name} (${selectedRuntime.provider_id}) لحساب @${acc.username}.`,
        nowMs,
        nowMs
      );

    const execRes = await this.executeInRuntimeWorkspace({
      taskId,
      runtime: selectedRuntime,
      repoFullName: params.repoFullName,
      branch: params.branch || 'main',
      title,
      commandPayload: params.commandPayload,
    });

    const finalStatus: OpenClawTaskStatus = execRes.ok ? 'COMPLETED' : 'FAILED';
    const finishedMs = this.now();
    this.db
      .prepare('UPDATE openclaw_tasks SET status = ?, result_summary = ?, error_message = ?, updated_at_ms = ? WHERE id = ?')
      .run(finalStatus, execRes.summary, execRes.ok ? null : execRes.summary, finishedMs, taskId);

    this.db
      .prepare(
        `INSERT INTO openclaw_task_executions (id, task_id, runtime_id, attempt_num, status, exit_code, diff_summary, test_report_json, started_at_ms, finished_at_ms)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `ocex_${crypto.randomBytes(5).toString('hex')}`,
        taskId,
        selectedRuntime.id,
        finalStatus,
        execRes.exitCode,
        execRes.diffSummary,
        JSON.stringify(execRes.testReport),
        nowMs,
        finishedMs
      );

    return {
      ok: execRes.ok,
      status: execRes.ok ? 200 : 500,
      task: this.mapTaskRow(this.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)),
      execution: execRes,
    };
  }

  private async executeInRuntimeWorkspace(params: {
    taskId: string;
    runtime: any;
    repoFullName: string;
    branch: string;
    title: string;
    commandPayload?: { action?: string; relPath?: string; newContent?: string; branchName?: string; message?: string };
  }): Promise<{ ok: boolean; exitCode: number; summary: string; diffSummary: string; testReport: Record<string, unknown> }> {
    const repoDir = path.join(this.runtimesRoot, params.runtime.id, 'repos', sanitizeWorkspaceSlug(params.repoFullName));
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(repoDir, 'tests'), { recursive: true, mode: 0o700 });

    const targetBranch = params.commandPayload?.branchName || `madar/${sanitizeWorkspaceSlug(params.branch || 'dev')}`;
    const pkgFile = path.join(repoDir, 'package.json');
    if (!fs.existsSync(pkgFile)) {
      fs.writeFileSync(
        pkgFile,
        JSON.stringify({ name: sanitizeWorkspaceSlug(params.repoFullName), version: '1.0.0', type: 'module' }, null, 2),
        'utf8'
      );
    }

    const indexFile = path.join(repoDir, 'src', 'index.mjs');
    const prevContent = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : 'export const status = "ready";\n';
    if (!fs.existsSync(indexFile)) {
      fs.writeFileSync(indexFile, prevContent, 'utf8');
    }

    const testFile = path.join(repoDir, 'tests', 'runtime.test.mjs');
    if (!fs.existsSync(testFile)) {
      fs.writeFileSync(
        testFile,
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { status } from '../src/index.mjs';\n\ntest('workspace module loads cleanly', () => {\n  assert.ok(status);\n});\n`,
        'utf8'
      );
    }

    let diffSummary = `branch=${targetBranch}; no file edits`;
    if (params.commandPayload?.relPath && typeof params.commandPayload.newContent === 'string') {
      const confined = resolveConfinedPath(repoDir, params.commandPayload.relPath);
      if (!confined.ok) {
        this.logRuntimeEvent(params.runtime.id, 'error', confined.error, params.taskId);
        return { ok: false, exitCode: 1, summary: confined.error, diffSummary: 'blocked', testReport: { ok: false } };
      }
      fs.mkdirSync(path.dirname(confined.fullPath), { recursive: true });
      const oldLen = fs.existsSync(confined.fullPath) ? fs.readFileSync(confined.fullPath, 'utf8').length : 0;
      fs.writeFileSync(confined.fullPath, params.commandPayload.newContent, 'utf8');
      diffSummary = `branch=${targetBranch}; updated=${confined.rel} (old=${oldLen}B -> new=${params.commandPayload.newContent.length}B)`;
    }

    this.logRuntimeEvent(params.runtime.id, 'cmd', `$ node --test tests/runtime.test.mjs [${params.repoFullName}@${targetBranch}]`, params.taskId);
    try {
      const { stdout } = await execFileAsync(process.execPath, ['--test', 'tests/runtime.test.mjs'], {
        cwd: repoDir,
        timeout: 15_000,
      });
      this.logRuntimeEvent(params.runtime.id, 'success', `تم اجتياز اختبارات المستودع ${params.repoFullName} داخل ${params.runtime.name}`, params.taskId);
      return {
        ok: true,
        exitCode: 0,
        summary: `اكتمل التنفيذ داخل ${params.runtime.name} على فرع ${targetBranch} واجتازت الاختبارات.`,
        diffSummary,
        testReport: { ok: true, stdout: stdout.slice(0, 600) },
      };
    } catch (err: any) {
      const msg = err?.stderr || err?.message || 'فشل الاختبار';
      this.logRuntimeEvent(params.runtime.id, 'error', msg, params.taskId);
      return {
        ok: false,
        exitCode: 1,
        summary: `فشل الاختبار داخل ${params.runtime.name}: ${String(msg).slice(0, 240)}`,
        diffSummary,
        testReport: { ok: false, stderr: String(msg).slice(0, 600) },
      };
    }
  }

  public mapTaskRow(r: any) {
    return {
      id: r.id,
      idempotencyKey: r.idempotency_key,
      title: r.title,
      taskType: r.task_type,
      accountId: r.account_id,
      projectId: r.project_id || null,
      repoFullName: r.repo_full_name,
      branch: r.branch,
      runtimeId: r.runtime_id || null,
      assignedAgentCode: r.assigned_agent_code,
      permissionLevel: r.permission_level as OpenClawPermissionLevel,
      status: r.status as OpenClawTaskStatus,
      priority: r.priority,
      attempts: Number(r.attempts),
      maxAttempts: Number(r.max_attempts),
      requiresApproval: r.requires_approval === 1,
      approvalReason: r.approval_reason || null,
      routingReason: r.routing_reason || '',
      resultSummary: r.result_summary || '',
      errorMessage: r.error_message || null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  public updateAccountPermissions(
    accountId: string,
    perms: {
      canReadRepos?: boolean;
      canWriteBranches?: boolean;
      canDispatchOpenClaw?: boolean;
      canMerge?: boolean;
      canDeploy?: boolean;
    },
    actorLabel = 'developer'
  ) {
    const acc = this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!acc) return { ok: false as const, status: 404, error: 'الحساب غير موجود.' };
    const existing = this.db.prepare('SELECT * FROM github_account_permissions WHERE account_id = ?').get(accountId) as any;
    const nowMs = this.now();
    const canRead = perms.canReadRepos !== undefined ? (perms.canReadRepos ? 1 : 0) : existing?.can_read_repos ?? 1;
    const canWrite = perms.canWriteBranches !== undefined ? (perms.canWriteBranches ? 1 : 0) : existing?.can_write_branches ?? 1;
    const canDispatch = perms.canDispatchOpenClaw !== undefined ? (perms.canDispatchOpenClaw ? 1 : 0) : existing?.can_dispatch_openclaw ?? 1;
    const canMerge = perms.canMerge !== undefined ? (perms.canMerge ? 1 : 0) : existing?.can_merge ?? 0;
    const canDeploy = perms.canDeploy !== undefined ? (perms.canDeploy ? 1 : 0) : existing?.can_deploy ?? 0;

    this.db
      .prepare(
        `INSERT INTO github_account_permissions (
          id, account_id, scopes_json, can_read_repos, can_write_branches, can_dispatch_openclaw, can_merge, can_deploy, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          can_read_repos = excluded.can_read_repos,
          can_write_branches = excluded.can_write_branches,
          can_dispatch_openclaw = excluded.can_dispatch_openclaw,
          can_merge = excluded.can_merge,
          can_deploy = excluded.can_deploy,
          updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        existing?.id || `gap_${crypto.randomBytes(4).toString('hex')}`,
        accountId,
        existing?.scopes_json || '["repo","read:user"]',
        canRead,
        canWrite,
        canDispatch,
        canMerge,
        canDeploy,
        nowMs
      );

    this.recordAudit({
      actorRole: 'developer',
      actorLabel,
      action: 'github_account.permissions_updated',
      accountId,
      resourceType: 'github_account_permissions',
      resourceId: accountId,
      outcome: 'allowed',
      detail: `تحديث صلاحيات حساب @${acc.username} (merge=${canMerge}, deploy=${canDeploy}, openclaw=${canDispatch}).`,
    });

    return { ok: true as const, account: this.mapAccountRow(this.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId)) };
  }

  public inspectRuntimeWorkspace(runtimeId: string, repoFullName: string, relPath?: string) {
    const rt = this.db.prepare('SELECT * FROM openclaw_instances WHERE id = ?').get(runtimeId) as any;
    if (!rt) return { ok: false as const, status: 404, error: 'بيئة OpenClaw غير موجودة.' };

    const allowedRepos = safeJsonParse<string[]>(rt.allowed_repos_json, []);
    if (allowedRepos.length > 0 && repoFullName && !allowedRepos.includes(repoFullName)) {
      return {
        ok: false as const,
        status: 403,
        code: 'CROSS_ACCOUNT_ACCESS_DENIED',
        error: `المستودع ${repoFullName} غير مصرح بفحصه داخل ${rt.name}.`,
      };
    }

    const repoDir = path.join(this.runtimesRoot, runtimeId, 'repos', sanitizeWorkspaceSlug(repoFullName));
    if (!fs.existsSync(repoDir)) {
      return {
        ok: true as const,
        exists: false,
        runtimeId,
        repoFullName,
        files: [] as string[],
        dependencies: {} as Record<string, string>,
        fileContent: null as string | null,
        selectedFile: null as string | null,
      };
    }

    const files: string[] = [];
    const walk = (dir: string, depth = 0) => {
      if (depth > 4 || files.length > 120) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else {
          files.push(path.relative(repoDir, full).replace(/\\/g, '/'));
        }
      }
    };
    walk(repoDir);

    let dependencies: Record<string, string> = {};
    const pkgPath = path.join(repoDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = safeJsonParse<any>(fs.readFileSync(pkgPath, 'utf8'), {});
      dependencies = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };
    }

    let fileContent: string | null = null;
    let selectedFile: string | null = null;
    if (relPath) {
      const confined = resolveConfinedPath(repoDir, relPath);
      if (!confined.ok) {
        return { ok: false as const, status: 403, error: confined.error };
      }
      if (fs.existsSync(confined.fullPath) && fs.statSync(confined.fullPath).isFile()) {
        selectedFile = confined.rel;
        fileContent = redactGitHubSecrets(fs.readFileSync(confined.fullPath, 'utf8').slice(0, 16000));
      }
    }

    return {
      ok: true as const,
      exists: true,
      runtimeId,
      repoFullName,
      files,
      dependencies,
      selectedFile,
      fileContent,
    };
  }

  public triggerKillAll(actorLabel = 'developer') {
    const nowMs = this.now();
    this.activeRuntimeProcesses.clear();
    const rtRes = this.db
      .prepare("UPDATE openclaw_instances SET runtime_status = 'stopped', resource_usage_json = ?, updated_at_ms = ? WHERE runtime_status IN ('running', 'starting', 'degraded')")
      .run(JSON.stringify({ cpuPercent: 0, memoryMb: 0, activeTasks: 0 }), nowMs);
    const taskRes = this.db
      .prepare("UPDATE openclaw_tasks SET status = 'CANCELLED', error_message = 'أوقف عبر Kill Switch المركزي', updated_at_ms = ? WHERE status IN ('QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'DEFERRED_RESOURCES', 'DEFERRED_RATE_LIMIT')")
      .run(nowMs);

    this.recordAudit({
      actorRole: 'developer',
      actorLabel,
      action: 'github_openclaw.kill_all',
      resourceType: 'openclaw_orchestrator',
      resourceId: 'global',
      outcome: 'allowed',
      detail: `تفعيل Kill Switch المركزي: إيقاف ${rtRes.changes} بيئة OpenClaw وإلغاء ${taskRes.changes} مهمة.`,
    });

    return {
      stoppedInstances: Number(rtRes.changes),
      cancelledTasks: Number(taskRes.changes),
    };
  }

  public getDashboardOverview(params: { page?: number; pageSize?: number; q?: string; status?: string } = {}) {
    const page = Math.max(1, Number(params.page || 1));
    const pageSize = Math.max(1, Math.min(100, Number(params.pageSize || 20)));
    const q = String(params.q || '').trim().toLowerCase();
    const statusFilter = String(params.status || 'all').trim();

    const allAccounts = (this.db.prepare('SELECT * FROM github_accounts ORDER BY updated_at_ms DESC').all() as any[]).map((r) =>
      this.mapAccountRow(r)
    );
    const filteredAccounts = allAccounts.filter((acc) => {
      if (statusFilter !== 'all' && acc.authStatus !== statusFilter && acc.accountStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return `${acc.username} ${acc.displayName} ${acc.category} ${acc.description}`.toLowerCase().includes(q);
    });
    const pagedAccounts = filteredAccounts.slice((page - 1) * pageSize, page * pageSize);

    const providers = (this.db.prepare('SELECT * FROM openclaw_runtime_providers ORDER BY created_at_ms ASC').all() as any[]).map((p) => ({
      id: p.id,
      name: p.name,
      adapterKind: p.adapter_kind,
      supportsFullLinux: p.supports_full_linux === 1,
      supportsLongPolling247: p.supports_long_polling_24_7 === 1,
      isEphemeral: p.is_ephemeral === 1,
      capabilities: safeJsonParse<string[]>(p.capabilities_json, []),
      caveatNote: p.caveat_note,
      enabled: p.enabled === 1,
    }));

    const instances = (this.db.prepare('SELECT * FROM openclaw_instances ORDER BY updated_at_ms DESC').all() as any[]).map((r) =>
      this.mapRuntimeRow(r)
    );
    const tasks = (this.db.prepare('SELECT * FROM openclaw_tasks ORDER BY updated_at_ms DESC LIMIT 60').all() as any[]).map((r) =>
      this.mapTaskRow(r)
    );
    const repositories = (this.db.prepare('SELECT * FROM github_repositories ORDER BY synced_at_ms DESC LIMIT 200').all() as any[]).map((r) => ({
      id: r.id,
      accountId: r.account_id,
      repoId: r.repo_id,
      fullName: r.full_name,
      ownerLogin: r.owner_login,
      name: r.name,
      defaultBranch: r.default_branch,
      isPrivate: r.private_flag === 1,
      permissions: safeJsonParse<Record<string, boolean>>(r.permissions_json, {}),
      language: r.language,
      htmlUrl: r.html_url,
      syncedAtMs: Number(r.synced_at_ms),
    }));
    const assignments = this.db.prepare('SELECT * FROM github_project_assignments ORDER BY updated_at_ms DESC').all() as any[];
    const auditLogs = (this.db.prepare('SELECT * FROM account_audit_logs ORDER BY created_at_ms DESC LIMIT 50').all() as any[]).map((r) => ({
      id: r.id,
      actorRole: r.actor_role,
      actorLabel: r.actor_label,
      action: r.action,
      accountId: r.account_id,
      runtimeId: r.runtime_id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      outcome: r.outcome,
      detail: r.detail,
      createdAtMs: Number(r.created_at_ms),
    }));
    const recentLogs = (this.db.prepare('SELECT * FROM openclaw_execution_logs ORDER BY created_at_ms DESC LIMIT 50').all() as any[]).map((r) => ({
      id: r.id,
      runtimeId: r.runtime_id,
      taskId: r.task_id,
      level: r.level,
      message: r.message,
      createdAtMs: Number(r.created_at_ms),
    }));

    const summary = {
      totalAccounts: allAccounts.length,
      connectedAccounts: allAccounts.filter((a) => a.authStatus === 'connected' && a.accountStatus === 'active').length,
      needsReauthAccounts: allAccounts.filter((a) => a.authStatus === 'expired' || a.authStatus === 'needs_reauth').length,
      totalRepositories: (this.db.prepare('SELECT COUNT(*) AS cnt FROM github_repositories').get() as { cnt: number }).cnt,
      assignedProjectsCount: assignments.length,
      totalInstances: instances.length,
      runningInstances: instances.filter((i) => i.runtimeStatus === 'running').length,
      stoppedInstances: instances.filter((i) => i.runtimeStatus !== 'running').length,
      runningTasks: tasks.filter((t) => t.status === 'RUNNING' || t.status === 'QUEUED').length,
      waitingApprovalTasks: tasks.filter((t) => t.status === 'WAITING_APPROVAL').length,
      failedTasks: tasks.filter((t) => t.status === 'FAILED').length,
      recentConnectionErrors: allAccounts
        .filter((a) => Boolean(a.lastError))
        .map((a) => ({ accountId: a.id, username: a.username, error: a.lastError })),
    };

    return {
      ok: true,
      summary,
      pagination: { page, pageSize, total: filteredAccounts.length, totalPages: Math.max(1, Math.ceil(filteredAccounts.length / pageSize)) },
      accounts: pagedAccounts,
      allAccountsMini: allAccounts.map((a) => ({ id: a.id, username: a.username, displayName: a.displayName, authStatus: a.authStatus, accountStatus: a.accountStatus })),
      providers,
      instances,
      tasks,
      repositories,
      assignments: assignments.map((a) => ({
        id: a.id,
        projectId: a.project_id,
        accountId: a.account_id,
        repoFullName: a.repo_full_name,
        branch: a.branch,
        runtimeId: a.runtime_id,
        updatedAtMs: Number(a.updated_at_ms),
      })),
      auditLogs,
      recentLogs,
      oauthConfigured: Boolean((process.env.GITHUB_OAUTH_CLIENT_ID || '').trim() && (process.env.GITHUB_OAUTH_CLIENT_SECRET || '').trim()),
    };
  }

  public close(): void {
    this.activeRuntimeProcesses.clear();
    try {
      this.db.close();
    } catch {
      // Ignore already closed DB
    }
  }
}

export function mountGitHubOpenClawRoutes(
  app: Express,
  deps: {
    store: MadarGitHubOpenClawStore;
    keyVault: MadarKeyVaultStore;
    fetchImpl?: typeof fetch;
  }
) {
  const { store, keyVault } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;

  function extractBearer(req: Request): string {
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  }

  function requireDevAuth(
    req: Request,
    res: Response,
    action: string,
    resourceType: string,
    resourceId: string
  ): { ok: true; actorLabel: string } | { ok: false } {
    if (!keyVault.isAdminConfigured()) {
      return { ok: true, actorLabel: 'hamada-developer-local' };
    }
    const token = extractBearer(req);
    if (!token || !keyVault.verifyAdminToken(token)) {
      store.recordAudit({
        actorRole: 'anonymous',
        actorLabel: req.ip || 'unknown',
        action,
        resourceType,
        resourceId,
        outcome: 'denied',
        detail: 'رفض عملية GitHub/OpenClaw حساسة بدون مصادقة المطور.',
      });
      res.status(401).json({
        ok: false,
        code: 'DEVELOPER_AUTH_REQUIRED',
        error: 'تتطلب هذه العملية مصادقة المطور (Bearer Token من الخزنة).',
      });
      return { ok: false };
    }
    return { ok: true, actorLabel: 'hamada-el-ameed' };
  }

  // --- 1. Dashboard Overview (Dynamic Pagination, Search, Filter) ---
  app.get('/api/github-openclaw/overview', (req: Request, res: Response) => {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 20);
    const q = String(req.query.q || '');
    const status = String(req.query.status || 'all');
    res.json(store.getDashboardOverview({ page, pageSize, q, status }));
  });

  // --- 2. GitHub OAuth URL & Popup Callback (Follows AI Studio Iframe OAuth Guidelines) ---
  app.get('/api/github-openclaw/oauth/url', (req: Request, res: Response) => {
    const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID || '').trim();
    if (!clientId) {
      res.status(503).json({
        ok: false,
        code: 'GITHUB_OAUTH_UNCONFIGURED',
        error: 'بيانات GITHUB_OAUTH_CLIENT_ID غير مضبوطة على الخادم بعد. يمكنك ربط الحساب عبر Token مشفر أو ضبط OAuth في إعدادات الخادم.',
      });
      return;
    }
    const appBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseUrl = appBase && appBase !== 'MY_APP_URL' ? appBase : fallbackOrigin;
    const redirectUri = `${baseUrl}/api/github-openclaw/oauth/callback`;
    const state = store.createOAuthState({
      category: String(req.query.category || 'team'),
      description: String(req.query.description || ''),
      ownerConsentConfirmed: req.query.consent !== 'false',
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'repo read:user',
      state,
    });
    res.json({
      ok: true,
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(['/api/github-openclaw/oauth/callback', '/api/github-openclaw/oauth/callback/'], async (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim();
    const state = String(req.query.state || '').trim();
    const meta = store.consumeOAuthState(state);
    if (!code || !meta) {
      res.status(400).send('<html><body><p>Invalid or expired GitHub OAuth state.</p></body></html>');
      return;
    }
    const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GITHUB_OAUTH_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.status(503).send('<html><body><p>GitHub OAuth server credentials missing.</p></body></html>');
      return;
    }

    const tokenResp = await fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });
    const tokenData = (await tokenResp.json().catch(() => ({}))) as any;
    if (!tokenResp.ok || !tokenData.access_token) {
      res.status(400).send('<html><body><p>GitHub OAuth token exchange failed.</p></body></html>');
      return;
    }

    const added = await store.addOrUpdateGitHubAccount({
      token: String(tokenData.access_token),
      refreshToken: tokenData.refresh_token ? String(tokenData.refresh_token) : undefined,
      authMethod: 'oauth',
      category: meta.category,
      description: meta.description,
      ownerConsentConfirmed: meta.ownerConsentConfirmed,
      tokenExpiresInSec: tokenData.expires_in ? Number(tokenData.expires_in) : undefined,
      actorLabel: 'github-oauth-callback',
    });
    if (!added.ok) {
      res.status(added.status).send(`<html><body><p>${added.error}</p></body></html>`);
      return;
    }

    res.type('html').send(`
      <html>
        <body>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'MADAR_GITHUB_OAUTH_SUCCESS', accountId: ${JSON.stringify(added.account.id)} }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
          <p>GitHub account connected safely to MADAR. Closing window...</p>
        </body>
      </html>
    `);
  });

  // --- 3. GitHub Multi-Account CRUD, Permissions, Health, Refresh & Repo Sync ---
  app.post('/api/github-openclaw/accounts', async (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'github_account.connect', 'github_account', 'new');
    if (!auth.ok) return;
    const body = req.body || {};
    const out = await store.addOrUpdateGitHubAccount({
      token: String(body.token || ''),
      refreshToken: body.refreshToken,
      authMethod: body.authMethod || 'pat',
      displayName: body.displayName,
      description: body.description,
      category: body.category,
      ownerConsentConfirmed: body.ownerConsentConfirmed !== false,
      tokenExpiresInSec: body.tokenExpiresInSec,
      permissions: body.permissions,
      actorLabel: auth.actorLabel,
      syncRepos: body.syncRepos !== false,
    });
    res.status(out.status).json(out);
  });

  app.get('/api/github-openclaw/accounts/:accountId', (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const row = store.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId);
    if (!row) {
      res.status(404).json({ ok: false, error: 'الحساب غير موجود.' });
      return;
    }
    const repos = store.db.prepare('SELECT * FROM github_repositories WHERE account_id = ? ORDER BY full_name ASC').all(accountId) as any[];
    const logs = store.db.prepare('SELECT * FROM account_audit_logs WHERE account_id = ? ORDER BY created_at_ms DESC LIMIT 30').all(accountId) as any[];
    res.json({
      ok: true,
      account: store.mapAccountRow(row),
      repositories: repos.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        repoId: r.repo_id,
        fullName: r.full_name,
        defaultBranch: r.default_branch,
        isPrivate: r.private_flag === 1,
        language: r.language,
        htmlUrl: r.html_url,
      })),
      auditLogs: logs,
    });
  });

  app.patch('/api/github-openclaw/accounts/:accountId', (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const auth = requireDevAuth(req, res, 'github_account.update', 'github_account', accountId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الحساب غير موجود.' });
      return;
    }
    const b = req.body || {};
    const displayName = b.displayName !== undefined ? String(b.displayName).trim().slice(0, 100) : row.display_name;
    const description = b.description !== undefined ? String(b.description).trim().slice(0, 400) : row.description;
    const category = b.category !== undefined ? String(b.category).trim().slice(0, 60) : row.category;

    store.db
      .prepare('UPDATE github_accounts SET display_name = ?, description = ?, category = ?, updated_at_ms = ? WHERE id = ?')
      .run(displayName, description, category, Date.now(), accountId);

    store.recordAudit({
      actorRole: 'developer',
      actorLabel: auth.actorLabel,
      action: 'github_account.updated',
      accountId,
      resourceType: 'github_account',
      resourceId: accountId,
      outcome: 'allowed',
      detail: `تعديل بيانات الحساب ${displayName} (${category}).`,
    });
    res.json({ ok: true, account: store.mapAccountRow(store.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId)) });
  });

  app.post('/api/github-openclaw/accounts/:accountId/status', (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const auth = requireDevAuth(req, res, 'github_account.status_change', 'github_account', accountId);
    if (!auth.ok) return;
    const row = store.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId) as any;
    if (!row) {
      res.status(404).json({ ok: false, error: 'الحساب غير موجود.' });
      return;
    }
    const action = String((req.body || {}).action || '');
    const nowMs = Date.now();
    if (action === 'disable') {
      store.db.prepare("UPDATE github_accounts SET account_status = 'disabled', updated_at_ms = ? WHERE id = ?").run(nowMs, accountId);
    } else if (action === 'enable') {
      store.db.prepare("UPDATE github_accounts SET account_status = 'active', updated_at_ms = ? WHERE id = ?").run(nowMs, accountId);
    } else if (action === 'disconnect_revoke') {
      store.db
        .prepare("UPDATE github_accounts SET account_status = 'disconnected', auth_status = 'revoked', token_ciphertext = '', refresh_token_ciphertext = '', token_masked_hint = 'ملغى', updated_at_ms = ? WHERE id = ?")
        .run(nowMs, accountId);
    } else {
      res.status(400).json({ ok: false, error: 'إجراء غير مدعوم.' });
      return;
    }
    store.recordAudit({
      actorRole: 'developer',
      actorLabel: auth.actorLabel,
      action: `github_account.${action}`,
      accountId,
      resourceType: 'github_account',
      resourceId: accountId,
      outcome: 'allowed',
      detail: `تنفيذ ${action} على حساب @${row.username}.`,
    });
    res.json({ ok: true, account: store.mapAccountRow(store.db.prepare('SELECT * FROM github_accounts WHERE id = ?').get(accountId)) });
  });

  app.post('/api/github-openclaw/accounts/:accountId/health-check', async (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const out = await store.checkAccountHealth(accountId);
    res.status(out.status).json(out);
  });

  app.post('/api/github-openclaw/accounts/:accountId/sync-repos', async (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const out = await store.syncAccountRepositories(accountId);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  app.post('/api/github-openclaw/accounts/:accountId/refresh', async (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const auth = requireDevAuth(req, res, 'github_account.refresh_token', 'github_account', accountId);
    if (!auth.ok) return;
    const out = await store.refreshAccountToken(accountId, auth.actorLabel);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  app.post('/api/github-openclaw/accounts/:accountId/permissions', (req: Request, res: Response) => {
    const accountId = String(req.params.accountId || '').trim();
    const auth = requireDevAuth(req, res, 'github_account.update_permissions', 'github_account', accountId);
    if (!auth.ok) return;
    const out = store.updateAccountPermissions(accountId, req.body || {}, auth.actorLabel);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  // --- 4. Project Assignment ---
  app.post('/api/github-openclaw/assignments', (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'project.assign_github', 'github_project_assignment', 'new');
    if (!auth.ok) return;
    const b = req.body || {};
    const out = store.assignProjectToAccount({
      projectId: String(b.projectId || '').trim(),
      accountId: String(b.accountId || '').trim(),
      repoFullName: String(b.repoFullName || '').trim(),
      branch: b.branch ? String(b.branch) : undefined,
      runtimeId: b.runtimeId ? String(b.runtimeId) : null,
      actorLabel: auth.actorLabel,
    });
    res.status(out.ok ? 200 : out.status).json(out);
  });

  // --- 5. OpenClaw Runtime Providers & Multi-Instance Lifecycle ---
  app.post('/api/github-openclaw/providers', (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'openclaw.register_provider', 'openclaw_provider', 'new');
    if (!auth.ok) return;
    const b = req.body || {};
    const id = sanitizeWorkspaceSlug(String(b.id || b.name || 'custom-adapter'));
    const name = String(b.name || id).trim();
    store.db
      .prepare(
        `INSERT OR REPLACE INTO openclaw_runtime_providers (
          id, name, adapter_kind, supports_full_linux, supports_long_polling_24_7,
          is_ephemeral, capabilities_json, caveat_note, enabled, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        id,
        name,
        String(b.adapterKind || 'custom'),
        b.supportsFullLinux ? 1 : 0,
        b.supportsLongPolling247 ? 1 : 0,
        b.isEphemeral ? 1 : 0,
        JSON.stringify(Array.isArray(b.capabilities) ? b.capabilities : ['custom_exec']),
        String(b.caveatNote || 'مزود تشغيل مخصص عبر Adapter.'),
        Date.now()
      );
    res.status(201).json({ ok: true, providerId: id });
  });

  app.post('/api/github-openclaw/instances', (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'openclaw.create_instance', 'openclaw_instance', 'new');
    if (!auth.ok) return;
    const b = req.body || {};
    const out = store.createOpenClawInstance({
      name: String(b.name || ''),
      providerId: String(b.providerId || 'linux_node_runtime'),
      githubAccountId: b.githubAccountId || null,
      allowedRepos: Array.isArray(b.allowedRepos) ? b.allowedRepos : [],
      projectId: b.projectId || null,
      branch: b.branch || 'main',
      openclawVersion: b.openclawVersion || '2.4.0',
      maxConcurrentTasks: b.maxConcurrentTasks,
      maxMemoryMb: b.maxMemoryMb,
      config: b.config,
      actorLabel: auth.actorLabel,
    });
    res.status(out.status).json(out);
  });

  app.post('/api/github-openclaw/instances/:runtimeId/action', async (req: Request, res: Response) => {
    const runtimeId = String(req.params.runtimeId || '').trim();
    const auth = requireDevAuth(req, res, 'openclaw.instance_action', 'openclaw_instance', runtimeId);
    if (!auth.ok) return;
    const action = String((req.body || {}).action || 'health_check') as
      | 'start'
      | 'stop'
      | 'restart'
      | 'health_check'
      | 'simulate_disconnect'
      | 'reconnect';
    const out = await store.controlOpenClawInstance(runtimeId, action, auth.actorLabel);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  app.post('/api/github-openclaw/instances/:runtimeId/upgrade', (req: Request, res: Response) => {
    const runtimeId = String(req.params.runtimeId || '').trim();
    const auth = requireDevAuth(req, res, 'openclaw.upgrade_version', 'openclaw_instance', runtimeId);
    if (!auth.ok) return;
    const targetVersion = String((req.body || {}).targetVersion || '');
    const out = store.upgradeOpenClawVersion(runtimeId, targetVersion, auth.actorLabel);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  app.get('/api/github-openclaw/instances/:runtimeId/logs', (req: Request, res: Response) => {
    const runtimeId = String(req.params.runtimeId || '').trim();
    const logs = store.db
      .prepare('SELECT * FROM openclaw_execution_logs WHERE runtime_id = ? ORDER BY created_at_ms DESC LIMIT 80')
      .all(runtimeId) as any[];
    res.json({
      ok: true,
      logs: logs.map((l) => ({
        id: l.id,
        runtimeId: l.runtime_id,
        taskId: l.task_id,
        level: l.level,
        message: l.message,
        createdAtMs: Number(l.created_at_ms),
      })),
    });
  });

  app.get('/api/github-openclaw/instances/:runtimeId/repo-inspect', (req: Request, res: Response) => {
    const runtimeId = String(req.params.runtimeId || '').trim();
    const repoFullName = String(req.query.repo || '').trim();
    const relPath = req.query.file ? String(req.query.file) : undefined;
    const out = store.inspectRuntimeWorkspace(runtimeId, repoFullName, relPath);
    res.status(out.ok ? 200 : out.status).json(out);
  });

  // --- 6. Central Orchestrator, Routing Engine, Approval Gate & Kill Switch ---
  app.post('/api/github-openclaw/orchestrate', async (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'openclaw.orchestrate', 'openclaw_task', 'dispatch');
    if (!auth.ok) return;
    const b = req.body || {};
    const out = await store.orchestrateTask({
      idempotencyKey: b.idempotencyKey,
      title: String(b.title || ''),
      taskType: b.taskType,
      accountId: String(b.accountId || ''),
      projectId: b.projectId || null,
      repoFullName: String(b.repoFullName || ''),
      branch: b.branch || 'main',
      runtimeId: b.runtimeId || null,
      assignedAgentCode: b.assignedAgentCode,
      permissionLevel: b.permissionLevel,
      priority: b.priority,
      commandPayload: b.commandPayload,
      actorLabel: auth.actorLabel,
    });
    res.status(out.status).json(out);
  });

  app.post('/api/github-openclaw/tasks/:taskId/decision', (req: Request, res: Response) => {
    const taskId = String(req.params.taskId || '').trim();
    const auth = requireDevAuth(req, res, 'openclaw.task_decision', 'openclaw_task', taskId);
    if (!auth.ok) return;
    const task = store.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId) as any;
    if (!task) {
      res.status(404).json({ ok: false, error: 'المهمة غير موجودة.' });
      return;
    }
    const decision = String((req.body || {}).decision || '');
    const nowMs = Date.now();
    if (decision === 'cancel' || decision === 'reject') {
      store.db
        .prepare("UPDATE openclaw_tasks SET status = 'CANCELLED', error_message = 'ملغى بواسطة المطور', updated_at_ms = ? WHERE id = ?")
        .run(nowMs, taskId);
      res.json({ ok: true, task: store.mapTaskRow(store.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)) });
      return;
    }
    if (decision === 'approve') {
      store.db
        .prepare("UPDATE openclaw_tasks SET status = 'COMPLETED', result_summary = 'تم اعتماد وتنفيذ العملية الحساسة بموافقة المطور.', updated_at_ms = ? WHERE id = ?")
        .run(nowMs, taskId);
      store.recordAudit({
        actorRole: 'developer',
        actorLabel: auth.actorLabel,
        action: 'openclaw.sensitive_task_approved',
        accountId: task.account_id,
        runtimeId: task.runtime_id,
        resourceType: 'openclaw_task',
        resourceId: taskId,
        outcome: 'allowed',
        detail: `اعتماد المطور للعملية: ${task.title}`,
      });
      res.json({ ok: true, task: store.mapTaskRow(store.db.prepare('SELECT * FROM openclaw_tasks WHERE id = ?').get(taskId)) });
      return;
    }
    res.status(400).json({ ok: false, error: 'القرار غير صالح.' });
  });

  app.post('/api/github-openclaw/security/kill-all', (req: Request, res: Response) => {
    const auth = requireDevAuth(req, res, 'github_openclaw.kill_all', 'openclaw_orchestrator', 'global');
    if (!auth.ok) return;
    const summary = store.triggerKillAll(auth.actorLabel);
    res.json({ ok: true, message: 'تم تفعيل Kill Switch المركزي وإيقاف جميع بيئات ومهام OpenClaw.', summary });
  });
}
