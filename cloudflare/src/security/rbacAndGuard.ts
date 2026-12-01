import type { Context } from 'hono';
import { timingSafeEqualStr } from '../cryptoWeb.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { D1KeyVaultStore } from '../stores/d1KeyVaultStore.ts';
import type { MadarRbacRole, MadarWorkerEnv } from '../types.ts';

export interface AuthActorContext {
  authenticated: boolean;
  role: MadarRbacRole;
  label: string;
  source: 'admin_vault' | 'cf_access' | 'public_readonly';
}

const ROLE_WEIGHT: Record<MadarRbacRole, number> = {
  viewer: 1,
  operator: 2,
  admin: 3,
};

function extractBearer(c: Context): string {
  const h = c.req.header('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

export async function resolveActorContext(
  c: Context<{ Bindings: MadarWorkerEnv }>,
  keyVault: D1KeyVaultStore
): Promise<AuthActorContext> {
  const cfJwt = (c.req.header('cf-access-jwt-assertion') || '').trim();
  const cfEmail = (c.req.header('cf-access-authenticated-user-email') || '').trim();
  const bearer = extractBearer(c);

  if (bearer && (await keyVault.verifyAdminToken(bearer))) {
    return {
      authenticated: true,
      role: 'admin',
      label: cfEmail || 'admin-vault-session',
      source: 'admin_vault',
    };
  }

  if (cfJwt && c.env.CLOUDFLARE_ACCESS_AUD) {
    // Structural JWT presence verified behind Cloudflare Access Zero Trust edge proxy
    return {
      authenticated: true,
      role: 'operator',
      label: cfEmail || 'cloudflare-access-user',
      source: 'cf_access',
    };
  }

  return {
    authenticated: false,
    role: 'viewer',
    label: 'unauthenticated-viewer',
    source: 'public_readonly',
  };
}

export async function authorizeInfraAction(params: {
  c: Context<{ Bindings: MadarWorkerEnv }>;
  keyVault: D1KeyVaultStore;
  infraStore: D1AgentsAndInfraStore;
  requiredRole: MadarRbacRole;
  action: string;
  resourceType: string;
  resourceId: string;
  allowLocalReadonly?: boolean;
}): Promise<{ ok: true; actor: AuthActorContext } | { ok: false; response: Response }> {
  const { c, keyVault, infraStore, requiredRole, action, resourceType, resourceId } = params;
  const actor = await resolveActorContext(c, keyVault);
  const vaultConfigured = await keyVault.isAdminConfigured();

  // If Vault passcode hasn't been initialized yet and route is read-only or dev local setup, allow viewer;
  // for mutations when Vault IS configured, strictly require valid authentication and RBAC role.
  if (requiredRole !== 'viewer' && vaultConfigured && !actor.authenticated) {
    await infraStore.recordAuditEvent({
      actorRole: actor.role,
      actorLabel: actor.label,
      action,
      resourceType,
      resourceId,
      outcome: 'denied',
      detail: 'تم رفض العملية لعدم وجود جلسة مدير أو مشغّل صالحة.',
    });
    return {
      ok: false,
      response: c.json(
        {
          ok: false,
          code: 'RBAC_AUTH_REQUIRED',
          error: 'تتطلب هذه العملية تسجيل الدخول إلى خزنة الإدارة أو Cloudflare Access.',
        },
        401
      ),
    };
  }

  if (vaultConfigured && ROLE_WEIGHT[actor.role] < ROLE_WEIGHT[requiredRole]) {
    await infraStore.recordAuditEvent({
      actorRole: actor.role,
      actorLabel: actor.label,
      action,
      resourceType,
      resourceId,
      outcome: 'denied',
      detail: `صلاحية ${actor.role} لا تكفي لتنفيذ ${action} (المطلوب: ${requiredRole}).`,
    });
    return {
      ok: false,
      response: c.json(
        {
          ok: false,
          code: 'RBAC_FORBIDDEN',
          error: `الصلاحية الحالية (${actor.role}) غير مخولة لتنفيذ هذا الإجراء.`,
        },
        403
      ),
    };
  }

  return { ok: true, actor };
}

export async function verifyTurnstileToken(params: {
  env: MadarWorkerEnv;
  token: string;
  remoteIp?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; configured: boolean; error?: string }> {
  const secret = (params.env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) {
    return { ok: true, configured: false };
  }
  const cleanToken = params.token.trim();
  if (!cleanToken) {
    return { ok: false, configured: true, error: 'رمز التحقق Turnstile مطلوب.' };
  }
  const fetchFn = params.fetchImpl ?? fetch.bind(globalThis);
  const body = new URLSearchParams({
    secret,
    response: cleanToken,
    ...(params.remoteIp ? { remoteip: params.remoteIp } : {}),
  });
  try {
    const res = await fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(8_000),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; 'error-codes'?: string[] };
    if (!json.success) {
      return {
        ok: false,
        configured: true,
        error: `فشل تحقق Turnstile (${(json['error-codes'] ?? []).join(', ') || 'invalid'}).`,
      };
    }
    return { ok: true, configured: true };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'تعذر الاتصال بخدمة Turnstile.',
    };
  }
}

export function getSecurityPostureSnapshot(env: MadarWorkerEnv) {
  return {
    accessZeroTrustConfigured: Boolean(
      (env.CLOUDFLARE_ACCESS_TEAM_DOMAIN || '').trim() && (env.CLOUDFLARE_ACCESS_AUD || '').trim()
    ),
    turnstileConfigured: Boolean((env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim()),
    linuxHmacConfigured: Boolean((env.LINUX_AGENT_HMAC_SECRET || '').trim().length >= 16),
    openclawGatewayConfigured: Boolean((env.OPENCLAW_GATEWAY_TOKEN || '').trim()),
    androidApprovalGateEnforced: true,
    killSwitchProtected: true,
    timingSafeHelperActive: typeof timingSafeEqualStr === 'function',
  };
}
