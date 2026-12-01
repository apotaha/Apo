import { containsSensitivePayload, isSafeExternalUrl, randomHex } from '../cryptoWeb.ts';
import type { D1AgentsAndInfraStore } from '../stores/d1AgentsAndInfraStore.ts';
import type { BrowserSessionRecord, MadarWorkerEnv } from '../types.ts';

function parseDomainAllowlist(env: MadarWorkerEnv): Set<string> | null {
  const raw = typeof env.BROWSER_ALLOWED_DOMAINS === 'string' ? env.BROWSER_ALLOWED_DOMAINS.trim() : '';
  if (!raw) return null;
  const list = raw
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return list.length > 0 ? new Set(list) : null;
}

function isDomainAllowed(domain: string, allowlist: Set<string> | null): boolean {
  if (!allowlist) return true;
  const lower = domain.toLowerCase();
  for (const allowed of allowlist) {
    if (lower === allowed || lower.endsWith(`.${allowed}`)) return true;
  }
  return false;
}

export class BrowserRenderingService {
  private readonly env: MadarWorkerEnv;
  private readonly store: D1AgentsAndInfraStore;
  private readonly fetchImpl: typeof fetch;

  constructor(env: MadarWorkerEnv, store: D1AgentsAndInfraStore, fetchImpl?: typeof fetch) {
    this.env = env;
    this.store = store;
    this.fetchImpl = fetchImpl ?? fetch.bind(globalThis);
  }

  public getStatus(): {
    bindingAvailable: boolean;
    restApiAvailable: boolean;
    allowlistActive: boolean;
    allowedDomains: string[];
  } {
    const allowlist = parseDomainAllowlist(this.env);
    return {
      bindingAvailable: Boolean(this.env.MADAR_BROWSER),
      restApiAvailable: Boolean(
        (this.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
          (this.env.CLOUDFLARE_API_TOKEN || '').trim()
      ),
      allowlistActive: Boolean(allowlist),
      allowedDomains: allowlist ? Array.from(allowlist) : [],
    };
  }

  public async runSafeRenderJob(params: {
    url: string;
    mode?: 'extract_metadata' | 'screenshot' | 'dom_summary';
    persistentSessionRequired?: boolean;
  }): Promise<{ ok: boolean; session: BrowserSessionRecord; error?: string }> {
    const id = `bsess_${randomHex(6)}`;
    const nowMs = Date.now();
    const targetUrl = params.url.trim();
    const mode = params.mode || 'extract_metadata';

    if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
      const blocked: BrowserSessionRecord = {
        id,
        targetUrl,
        domain: 'blocked',
        mode,
        status: 'blocked_ssrf',
        httpStatus: 400,
        pageTitle: 'محجوب أمنياً (SSRF)',
        summary: 'الرابط يشير إلى عنوان داخلي أو بروتوكول غير مسموح به في Browser Rendering.',
        requiresLinux: false,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(blocked);
      return { ok: false, session: blocked, error: blocked.summary };
    }

    if (containsSensitivePayload(targetUrl)) {
      const blocked: BrowserSessionRecord = {
        id,
        targetUrl: '[REDACTED_SENSITIVE_URL]',
        domain: 'blocked',
        mode,
        status: 'requires_approval',
        httpStatus: 422,
        pageTitle: 'توقف أمني بسبب بيانات حساسة',
        summary: 'تم إيقاف الجلسة لأن الرابط يحتوي على معلمات حساسة.',
        requiresLinux: false,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(blocked);
      return { ok: false, session: blocked, error: blocked.summary };
    }

    const parsed = new URL(targetUrl);
    const domain = parsed.hostname.toLowerCase();
    const allowlist = parseDomainAllowlist(this.env);
    if (!isDomainAllowed(domain, allowlist)) {
      const blocked: BrowserSessionRecord = {
        id,
        targetUrl,
        domain,
        mode,
        status: 'blocked_allowlist',
        httpStatus: 403,
        pageTitle: 'النطاق خارج قائمة السماح',
        summary: `النطاق (${domain}) غير مدرج في BROWSER_ALLOWED_DOMAINS.`,
        requiresLinux: false,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(blocked);
      return { ok: false, session: blocked, error: blocked.summary };
    }

    if (params.persistentSessionRequired) {
      const escalated: BrowserSessionRecord = {
        id,
        targetUrl,
        domain,
        mode,
        status: 'requires_linux',
        httpStatus: null,
        pageTitle: `تصعيد إلى خادم Linux (${domain})`,
        summary:
          'هذه الجلسة تتطلب متصفحاً مستمراً أو ملف تعريف محلي، ولذلك تم تحديد مسارها إلى خادم Linux المستقل.',
        requiresLinux: true,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(escalated);
      return { ok: true, session: escalated };
    }

    try {
      const res = await this.fetchImpl(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MadarBrowserEdge/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(8_000),
      });

      const html = (await res.text().catch(() => '')).slice(0, 180_000);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch?.[1] ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 180) : domain;
      const descMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
      const needsAuth =
        res.status === 401 ||
        res.status === 403 ||
        /type=["']password["']|captcha|sign.?in|log.?in|تسجيل\s*الدخول/i.test(html);

      const session: BrowserSessionRecord = {
        id,
        targetUrl,
        domain,
        mode,
        status: needsAuth ? 'requires_approval' : 'completed',
        httpStatus: res.status,
        pageTitle,
        summary: needsAuth
          ? `توقفت جلسة المتصفح عند (${domain}) لأنها تتطلب تسجيل دخول بشري أو تحقق CAPTCHA.`
          : descMatch?.[1]?.trim() || `تم فحص الصفحة (${pageTitle}) بنجاح عبر HTTP ${res.status}.`,
        requiresLinux: false,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(session);
      return { ok: true, session };
    } catch (err) {
      const failed: BrowserSessionRecord = {
        id,
        targetUrl,
        domain,
        mode,
        status: 'failed',
        httpStatus: null,
        pageTitle: domain,
        summary: err instanceof Error ? err.message : 'تعذر الوصول إلى الصفحة من Cloudflare Edge.',
        requiresLinux: false,
        artifactR2Key: null,
        createdAtMs: nowMs,
      };
      await this.store.saveBrowserSession(failed);
      return { ok: false, session: failed, error: failed.summary };
    }
  }
}
