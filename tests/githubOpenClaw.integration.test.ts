import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMadarServer } from '../server.ts';

function makeGitHubMockFetch() {
  const tokenMap: Record<
    string,
    {
      id: number;
      login: string;
      name: string;
      expired?: boolean;
      rateRemaining?: number;
      repos: Array<{ id: number; full_name: string; name: string; default_branch: string; private: boolean; language: string }>;
      codespaces?: Array<{ name: string; state: string }>;
    }
  > = {};

  for (let i = 1; i <= 12; i += 1) {
    const login = `gh-team-${i}`;
    tokenMap[`ghp_valid_token_account_${i}_secret123`] = {
      id: 9000 + i,
      login,
      name: `فريق التطوير ${i}`,
      rateRemaining: i === 4 ? 0 : 4990,
      repos: [
        {
          id: 50000 + i * 10 + 1,
          full_name: `${login}/core-service-${i}`,
          name: `core-service-${i}`,
          default_branch: 'main',
          private: i % 2 === 0,
          language: 'TypeScript',
        },
        {
          id: 50000 + i * 10 + 2,
          full_name: `${login}/bot-worker-${i}`,
          name: `bot-worker-${i}`,
          default_branch: 'main',
          private: false,
          language: 'JavaScript',
        },
      ],
      codespaces: i === 3 ? [{ name: 'cs-madar-team3', state: 'Available' }] : [],
    };
  }

  // OAuth refreshed token for account 2
  tokenMap['gho_refreshed_token_account_2_xyz987'] = {
    ...tokenMap['ghp_valid_token_account_2_secret123'],
    expired: false,
    rateRemaining: 5000,
  };

  let expireAccount2 = false;

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);

    if (url === 'https://github.com/login/oauth/access_token') {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as { grant_type?: string; refresh_token?: string; code?: string };
      if (parsedBody.grant_type === 'refresh_token' && parsedBody.refresh_token === 'ghr_refresh_token_account_2_abc') {
        expireAccount2 = false;
        return new Response(
          JSON.stringify({
            access_token: 'gho_refreshed_token_account_2_xyz987',
            refresh_token: 'ghr_refresh_token_account_2_new',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsedBody.code === 'oauth_code_acc_1') {
        return new Response(
          JSON.stringify({
            access_token: 'ghp_valid_token_account_1_secret123',
            refresh_token: 'ghr_refresh_1',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'bad_verification_code' }), { status: 400 });
    }

    const authHeader =
      init?.headers instanceof Headers
        ? init.headers.get('Authorization') || ''
        : String((init?.headers as Record<string, string> | undefined)?.Authorization || '');
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const acct = tokenMap[token];

    if (!acct || (acct.id === 9002 && expireAccount2)) {
      return new Response(JSON.stringify({ message: 'Bad credentials / token expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0' },
      });
    }

    const commonHeaders = {
      'Content-Type': 'application/json',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(acct.rateRemaining ?? 4990),
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800),
      'x-oauth-scopes': 'repo, read:user',
    };

    if (url.endsWith('/user')) {
      return new Response(
        JSON.stringify({
          id: acct.id,
          login: acct.login,
          name: acct.name,
          type: 'User',
        }),
        { status: 200, headers: commonHeaders }
      );
    }

    if (url.includes('/user/repos')) {
      return new Response(JSON.stringify(acct.repos), { status: 200, headers: commonHeaders });
    }

    if (url.endsWith('/user/codespaces')) {
      return new Response(JSON.stringify({ codespaces: acct.codespaces || [] }), { status: 200, headers: commonHeaders });
    }

    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: commonHeaders });
  };

  return {
    fetchImpl: mockFetch as typeof fetch,
    setExpireAccount2: (val: boolean) => {
      expireAccount2 = val;
    },
  };
}

test('Multi-Account GitHub (12+ dynamic accounts) & Multi-OpenClaw Orchestration integration suite', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'madar-gh-oc-test-'));
  const prevClientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const prevClientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  process.env.GITHUB_OAUTH_CLIENT_ID = 'test_gh_client_id';
  process.env.GITHUB_OAUTH_CLIENT_SECRET = 'test_gh_client_secret';

  const ghMock = makeGitHubMockFetch();
  const srv = await createMadarServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: tempDir,
    skipVite: true,
    masterKey: 'test-master-key-gh-openclaw-2026',
    adminPasscodeEnv: '123456',
    githubFetchImpl: ghMock.fetchImpl,
  });

  const baseUrl = `http://127.0.0.1:${srv.port}`;

  try {
    // 0. Authenticate developer against Key Vault
    const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: '123456' }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { token: string };
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginJson.token}`,
    };

    // Unauthorized sensitive write must be blocked
    const unauthConn = await fetch(`${baseUrl}/api/github-openclaw/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'ghp_valid_token_account_1_secret123', ownerConsentConfirmed: true }),
    });
    assert.equal(unauthConn.status, 401);

    // 1. OAuth URL generation, Consent rejection & OAuth Callback flow
    const consentRejected = await fetch(`${baseUrl}/api/github-openclaw/accounts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        token: 'ghp_valid_token_account_1_secret123',
        ownerConsentConfirmed: false,
      }),
    });
    assert.equal(consentRejected.status, 400);

    const oauthUrlRes = await fetch(`${baseUrl}/api/github-openclaw/oauth/url?category=production`);
    assert.equal(oauthUrlRes.status, 200);
    const oauthUrlJson = (await oauthUrlRes.json()) as { ok: boolean; url: string; redirectUri: string };
    assert.equal(oauthUrlJson.ok, true);
    assert.match(oauthUrlJson.url, /https:\/\/github\.com\/login\/oauth\/authorize/);
    assert.match(oauthUrlJson.redirectUri, /\/api\/github-openclaw\/oauth\/callback$/);
    const oauthState = new URL(oauthUrlJson.url).searchParams.get('state') || '';
    const oauthCbRes = await fetch(`${baseUrl}/api/github-openclaw/oauth/callback?code=oauth_code_acc_1&state=${encodeURIComponent(oauthState)}`);
    assert.equal(oauthCbRes.status, 200);
    const oauthCbHtml = await oauthCbRes.text();
    assert.match(oauthCbHtml, /MADAR_GITHUB_OAUTH_SUCCESS/);

    // 2. Dynamically connect 12 independent GitHub accounts (verifying unlimited scale without code edits!)
    const connectedAccounts: Array<{ id: string; username: string }> = [];
    for (let i = 1; i <= 12; i += 1) {
      const res = await fetch(`${baseUrl}/api/github-openclaw/accounts`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          token: `ghp_valid_token_account_${i}_secret123`,
          refreshToken: i === 2 ? 'ghr_refresh_token_account_2_abc' : undefined,
          authMethod: i === 2 ? 'oauth' : 'pat',
          displayName: `حساب الفريق ${i}`,
          category: i <= 4 ? 'production' : 'client',
          description: `حساب مستقل رقم ${i}`,
          ownerConsentConfirmed: true,
        }),
      });
      assert.equal(res.status, i === 1 ? 200 : 201, `Account ${i} failed`);
      const body = (await res.json()) as any;
      assert.equal(body.ok, true);
      assert.equal(body.repositories.length, 2);
      // Secret MUST never leak in response
      assert.equal(JSON.stringify(body).includes(`ghp_valid_token_account_${i}_secret123`), false);
      connectedAccounts.push({ id: body.account.id, username: body.account.username });
    }

    // Verify dynamic pagination & search/filter on 12 accounts
    const page1 = await fetch(`${baseUrl}/api/github-openclaw/overview?page=1&pageSize=5`);
    const p1Json = (await page1.json()) as any;
    assert.equal(p1Json.summary.totalAccounts, 12);
    assert.equal(p1Json.summary.totalRepositories, 24);
    assert.equal(p1Json.accounts.length, 5);
    assert.equal(p1Json.pagination.totalPages, 3);

    const search11 = await fetch(`${baseUrl}/api/github-openclaw/overview?q=${encodeURIComponent('gh-team-11')}`);
    const s11Json = (await search11.json()) as any;
    assert.equal(s11Json.accounts.length, 1);
    assert.equal(s11Json.accounts[0].username, 'gh-team-11');

    // 3. Project Assignment & Strict Cross-Account Isolation
    const acc1 = connectedAccounts[0];
    const acc2 = connectedAccounts[1];
    const acc3 = connectedAccounts[2];
    const acc4RateLimited = connectedAccounts[3];

    const badAssign = await fetch(`${baseUrl}/api/github-openclaw/assignments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        projectId: 'proj-alpha',
        accountId: acc1.id,
        repoFullName: `${acc2.username}/core-service-2`, // belongs to account 2!
      }),
    });
    assert.equal(badAssign.status, 403);

    const goodAssign = await fetch(`${baseUrl}/api/github-openclaw/assignments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        projectId: 'proj-alpha',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/core-service-1`,
        branch: 'main',
      }),
    });
    assert.equal(goodAssign.status, 200);

    // 4. Create 4 independent OpenClaw instances (2 linux_node_runtime, 1 github_codespaces, 1 cloudflare_worker_compat)
    // Verify initial state is strictly 'stopped' (NOT faked as running!)
    const createRt = async (payload: Record<string, unknown>) => {
      const r = await fetch(`${baseUrl}/api/github-openclaw/instances`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      const j = (await r.json()) as any;
      assert.equal(j.instance.runtimeStatus, 'stopped');
      return j.instance;
    };

    const rt1 = await createRt({
      name: 'oc-node-team1',
      providerId: 'linux_node_runtime',
      githubAccountId: acc1.id,
      allowedRepos: [`${acc1.username}/core-service-1`],
      maxConcurrentTasks: 2,
    });
    const rt2 = await createRt({
      name: 'oc-node-team2',
      providerId: 'linux_node_runtime',
      githubAccountId: acc2.id,
      allowedRepos: [`${acc2.username}/core-service-2`],
      maxConcurrentTasks: 1,
    });
    const rt3Codespace = await createRt({
      name: 'oc-codespace-team3',
      providerId: 'github_codespaces',
      githubAccountId: acc3.id,
      allowedRepos: [`${acc3.username}/core-service-3`],
    });
    const rtWorker = await createRt({
      name: 'oc-cf-worker-team1',
      providerId: 'cloudflare_worker_compat',
      githubAccountId: acc1.id,
      allowedRepos: [`${acc1.username}/bot-worker-1`],
    });

    assert.equal(rt3Codespace.isEphemeral, true);
    assert.equal(rtWorker.supportsFullLinux, false);

    // Register a custom extensible future provider adapter dynamically
    const customProvRes = await fetch(`${baseUrl}/api/github-openclaw/providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Dedicated VPS Cluster',
        adapterKind: 'ssh_vps',
        supportsFullLinux: true,
        supportsLongPolling247: true,
      }),
    });
    assert.equal(customProvRes.status, 201);

    // Dispatching while runtime is 'stopped' must fail cleanly
    const stoppedDispatch = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Run tests while stopped',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/core-service-1`,
        runtimeId: rt1.id,
      }),
    });
    assert.equal(stoppedDispatch.status, 409);

    // 5. Start all 4 runtimes genuinely & run parallel tasks across accounts
    for (const rt of [rt1, rt2, rt3Codespace, rtWorker]) {
      const startRes = await fetch(`${baseUrl}/api/github-openclaw/instances/${rt.id}/action`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ action: 'start' }),
      });
      assert.equal(startRes.status, 200);
      const sj = (await startRes.json()) as any;
      assert.equal(sj.instance.runtimeStatus, 'running');
    }

    // Execute real isolated tasks concurrently on rt1 and rt2
    const [exec1, exec2] = await Promise.all([
      fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          idempotencyKey: 'task-idem-acc1-001',
          title: 'Update module & run node tests on team1',
          accountId: acc1.id,
          projectId: 'proj-alpha',
          repoFullName: `${acc1.username}/core-service-1`,
          branch: 'feat/health',
          runtimeId: rt1.id,
          commandPayload: {
            relPath: 'src/index.mjs',
            newContent: 'export const status = "verified-by-openclaw-1";\n',
            branchName: 'feat/health',
          },
        }),
      }),
      fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          idempotencyKey: 'task-idem-acc2-001',
          title: 'Update module & run node tests on team2',
          accountId: acc2.id,
          repoFullName: `${acc2.username}/core-service-2`,
          branch: 'feat/v2',
          runtimeId: rt2.id,
          commandPayload: {
            relPath: 'src/index.mjs',
            newContent: 'export const status = "verified-by-openclaw-2";\n',
            branchName: 'feat/v2',
          },
        }),
      }),
    ]);

    assert.equal(exec1.status, 200);
    assert.equal(exec2.status, 200);
    const e1Json = (await exec1.json()) as any;
    const e2Json = (await exec2.json()) as any;
    assert.equal(e1Json.task.status, 'COMPLETED');
    assert.equal(e2Json.task.status, 'COMPLETED');

    // Inspect workspace files safely
    const inspectRes = await fetch(
      `${baseUrl}/api/github-openclaw/instances/${rt1.id}/repo-inspect?repo=${encodeURIComponent(`${acc1.username}/core-service-1`)}&file=src/index.mjs`
    );
    assert.equal(inspectRes.status, 200);
    const inspectJson = (await inspectRes.json()) as any;
    assert.equal(inspectJson.exists, true);
    assert.ok(inspectJson.files.includes('src/index.mjs'));
    assert.match(inspectJson.fileContent, /verified-by-openclaw-1/);

    // 6. Idempotency check
    const dupExec = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        idempotencyKey: 'task-idem-acc1-001',
        title: 'Duplicate run',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/core-service-1`,
        runtimeId: rt1.id,
      }),
    });
    assert.equal(dupExec.status, 200);
    const dupJson = (await dupExec.json()) as any;
    assert.equal(dupJson.deduplicated, true);
    assert.equal(dupJson.task.id, e1Json.task.id);

    // 7. Cross-account & Project isolation denials
    const crossRepo = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Try cross-account repo',
        accountId: acc1.id,
        repoFullName: `${acc2.username}/core-service-2`,
      }),
    });
    assert.equal(crossRepo.status, 403);
    assert.equal(((await crossRepo.json()) as any).code, 'CROSS_ACCOUNT_ACCESS_DENIED');

    const crossProj = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Try mixing proj-alpha into account 2',
        accountId: acc2.id,
        projectId: 'proj-alpha',
        repoFullName: `${acc2.username}/core-service-2`,
      }),
    });
    assert.equal(crossProj.status, 403);
    assert.equal(((await crossProj.json()) as any).code, 'PROJECT_ACCOUNT_ISOLATION');

    // 8. Worker vs Full-Linux incompatibility check
    const workerLinuxErr = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Start long_polling linux shell daemon',
        taskType: 'long_polling',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/bot-worker-1`,
        runtimeId: rtWorker.id,
      }),
    });
    assert.equal(workerLinuxErr.status, 400);
    assert.equal(((await workerLinuxErr.json()) as any).code, 'WORKER_FULL_LINUX_UNSUPPORTED');

    // 9. Rate-limit deferral without switching to another account!
    const rt4 = await createRt({
      name: 'oc-node-team4',
      providerId: 'linux_node_runtime',
      githubAccountId: acc4RateLimited.id,
      allowedRepos: [`${acc4RateLimited.username}/core-service-4`],
    });
    await fetch(`${baseUrl}/api/github-openclaw/instances/${rt4.id}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'start' }),
    });
    const rateLimitedDispatch = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Task during exhausted quota',
        accountId: acc4RateLimited.id,
        repoFullName: `${acc4RateLimited.username}/core-service-4`,
        runtimeId: rt4.id,
      }),
    });
    assert.equal(rateLimitedDispatch.status, 429);
    const rlJson = (await rateLimitedDispatch.json()) as any;
    assert.equal(rlJson.code, 'DEFERRED_RATE_LIMIT');
    assert.equal(rlJson.task.accountId, acc4RateLimited.id);

    // 10. Secret leak prevention in task payload
    const secretLeak = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Leaked ghp_1234567890ABCDEFGHIJKLMNOPQRST token',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/core-service-1`,
        runtimeId: rt1.id,
      }),
    });
    assert.equal(secretLeak.status, 400);
    assert.equal(((await secretLeak.json()) as any).code, 'SECRET_IN_TASK_BLOCKED');

    // 11. Resource capacity deferral (simulate running task hitting maxConcurrentTasks=1 on rt2)
    srv.githubOpenClawStore.db
      .prepare(
        `INSERT INTO openclaw_tasks (
          id, idempotency_key, title, task_type, account_id, project_id, repo_full_name, branch,
          runtime_id, assigned_agent_code, permission_level, status, priority, attempts, max_attempts,
          requires_approval, approval_reason, routing_reason, result_summary, error_message, created_at_ms, updated_at_ms
        ) VALUES ('octask_busy_1', 'idem_busy_1', 'Active task', 'dev_task', ?, NULL, ?, 'main', ?, 'OPENCLAW_EXEC', 'standard_dev', 'RUNNING', 'high', 1, 2, 0, NULL, '', '', NULL, ?, ?)`
      )
      .run(acc2.id, `${acc2.username}/core-service-2`, rt2.id, Date.now(), Date.now());

    const capDefer = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Overflow concurrency task',
        accountId: acc2.id,
        repoFullName: `${acc2.username}/core-service-2`,
        runtimeId: rt2.id,
      }),
    });
    assert.equal(capDefer.status, 429);
    assert.equal(((await capDefer.json()) as any).code, 'DEFERRED_RESOURCES');

    // 12. Developer Approval Gate for Sensitive / Merge / Deploy / Dangerous commands
    const sensitiveMerge = await fetch(`${baseUrl}/api/github-openclaw/orchestrate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Merge feat/health into main and deploy',
        taskType: 'merge_pr',
        accountId: acc1.id,
        repoFullName: `${acc1.username}/core-service-1`,
        runtimeId: rt1.id,
      }),
    });
    assert.equal(sensitiveMerge.status, 202);
    const smJson = (await sensitiveMerge.json()) as any;
    assert.equal(smJson.waitingApproval, true);
    assert.equal(smJson.task.status, 'WAITING_APPROVAL');

    const approvedRes = await fetch(`${baseUrl}/api/github-openclaw/tasks/${smJson.task.id}/decision`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approvedRes.status, 200);
    assert.equal(((await approvedRes.json()) as any).task.status, 'COMPLETED');

    // 13. Codespace Disconnect & Reconnect Recovery
    const disconnRes = await fetch(`${baseUrl}/api/github-openclaw/instances/${rt3Codespace.id}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'simulate_disconnect' }),
    });
    assert.equal(disconnRes.status, 200);
    assert.equal(((await disconnRes.json()) as any).instance.runtimeStatus, 'disconnected');

    const hcFailed = await fetch(`${baseUrl}/api/github-openclaw/instances/${rt3Codespace.id}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'health_check' }),
    });
    assert.equal(((await hcFailed.json()) as any).reachable, false);

    const reconnRes = await fetch(`${baseUrl}/api/github-openclaw/instances/${rt3Codespace.id}/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'reconnect' }),
    });
    assert.equal(reconnRes.status, 200);
    assert.equal(((await reconnRes.json()) as any).instance.runtimeStatus, 'running');

    // 14. Token Expiry Detection + OAuth Refresh Flow
    ghMock.setExpireAccount2(true);
    const expiredHealth = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc2.id}/health-check`, {
      method: 'POST',
    });
    assert.equal(expiredHealth.status, 401);
    assert.equal(((await expiredHealth.json()) as any).authStatus, 'expired');

    const refreshedRes = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc2.id}/refresh`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(refreshedRes.status, 200);
    assert.equal(((await refreshedRes.json()) as any).account.authStatus, 'connected');

    // 15. OpenClaw Version Upgrade with Backup
    const upgradeRes = await fetch(`${baseUrl}/api/github-openclaw/instances/${rt1.id}/upgrade`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ targetVersion: '2.6.1' }),
    });
    assert.equal(upgradeRes.status, 200);
    const upJson = (await upgradeRes.json()) as any;
    assert.equal(upJson.currentVersion, '2.6.1');
    assert.ok(upJson.backupId);

    // 16. Account Edit Metadata, Permissions Update, Disable/Enable, Revoke
    const editRes = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc3.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ displayName: 'حساب الإنتاج المعدل', category: 'vip-client' }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(((await editRes.json()) as any).account.displayName, 'حساب الإنتاج المعدل');

    const permRes = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc3.id}/permissions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ canMerge: true, canDeploy: false }),
    });
    assert.equal(permRes.status, 200);
    assert.equal(((await permRes.json()) as any).account.permissions.canMerge, true);

    const disableRes = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc3.id}/status`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'disable' }),
    });
    assert.equal(((await disableRes.json()) as any).account.accountStatus, 'disabled');

    const revokeRes = await fetch(`${baseUrl}/api/github-openclaw/accounts/${acc3.id}/status`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'disconnect_revoke' }),
    });
    const revJson = (await revokeRes.json()) as any;
    assert.equal(revJson.account.authStatus, 'revoked');

    // 17. Central Kill Switch stops all running runtimes & cancels pending tasks
    const killRes = await fetch(`${baseUrl}/api/github-openclaw/security/kill-all`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(killRes.status, 200);
    const killJson = (await killRes.json()) as any;
    assert.ok(killJson.summary.stoppedInstances >= 4);

    const finalOv = await (await fetch(`${baseUrl}/api/github-openclaw/overview`)).json() as any;
    assert.equal(finalOv.summary.runningInstances, 0);
  } finally {
    await srv.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (prevClientId === undefined) delete process.env.GITHUB_OAUTH_CLIENT_ID;
    else process.env.GITHUB_OAUTH_CLIENT_ID = prevClientId;
    if (prevClientSecret === undefined) delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    else process.env.GITHUB_OAUTH_CLIENT_SECRET = prevClientSecret;
  }
});
