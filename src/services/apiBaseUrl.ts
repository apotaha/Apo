import { Capacitor } from '@capacitor/core';

const ANDROID_API_BASE_STORAGE_KEY = 'madar_android_api_base_url_v1';

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function isValidHttpsBackendUrl(raw: string): boolean {
  const clean = normalizeBaseUrl(raw);
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getPlatformName(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

export function getConfiguredNativeApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(ANDROID_API_BASE_STORAGE_KEY);
      if (saved && isValidHttpsBackendUrl(saved)) {
        return normalizeBaseUrl(saved);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL)
      : '';
  if (envUrl && isValidHttpsBackendUrl(envUrl)) {
    return normalizeBaseUrl(envUrl);
  }

  return '';
}

export function saveNativeApiBaseUrl(rawUrl: string): {
  ok: boolean;
  normalizedUrl: string;
  error?: string;
} {
  const clean = normalizeBaseUrl(rawUrl);
  if (!clean) {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(ANDROID_API_BASE_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
    return { ok: true, normalizedUrl: '' };
  }

  if (!isValidHttpsBackendUrl(clean)) {
    return {
      ok: false,
      normalizedUrl: '',
      error: 'يجب أن يبدأ عنوان الخادم بـ https:// لضمان تشفير الاتصال.',
    };
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ANDROID_API_BASE_STORAGE_KEY, clean);
    } catch {
      return {
        ok: false,
        normalizedUrl: '',
        error: 'تعذر حفظ عنوان الخادم في التخزين المحلي.',
      };
    }
  }

  return { ok: true, normalizedUrl: clean };
}

function getWebEnvApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL)
      : '';
  return envUrl && isValidHttpsBackendUrl(envUrl) ? normalizeBaseUrl(envUrl) : '';
}

/**
 * On Web, preserves relative '/api/...' paths when VITE_API_BASE_URL is empty,
 * or prefixes configured HTTPS Worker URL when deployed separately (e.g. Cloudflare Pages).
 * On Capacitor Native (Android), prefixes the configured HTTPS backend URL.
 */
export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (!isNativePlatform()) {
    const webBase = getWebEnvApiBaseUrl();
    return webBase ? `${webBase}${normalizedPath}` : normalizedPath;
  }

  const base = getConfiguredNativeApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

/**
 * Resolves full HTTPS URL for sharing webhooks (e.g. WhatsApp / VoIP).
 */
export function resolvePublicEndpointUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (isNativePlatform()) {
    const base = getConfiguredNativeApiBaseUrl();
    return base ? `${base}${normalizedPath}` : normalizedPath;
  }
  const webBase = getWebEnvApiBaseUrl();
  if (webBase) {
    return `${webBase}${normalizedPath}`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${normalizedPath}`;
  }
  return normalizedPath;
}

/**
 * Resolves WebSocket URL:
 * - On Web: uses wss:// of VITE_API_BASE_URL if set, otherwise current window.location ws/wss.
 * - On Capacitor Native: requires a configured HTTPS backend URL and uses wss://.
 */
export function resolveWsUrl(path: string): string | null {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (!isNativePlatform()) {
    const webBase = getWebEnvApiBaseUrl();
    if (webBase) {
      try {
        const parsed = new URL(webBase);
        return `wss://${parsed.host}${normalizedPath}`;
      } catch {
        // Fallback to window.location below
      }
    }
    if (typeof window === 'undefined') return null;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${normalizedPath}`;
  }

  const base = getConfiguredNativeApiBaseUrl();
  if (!base) {
    return null;
  }

  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'https:') return null;
    return `wss://${parsed.host}${normalizedPath}`;
  } catch {
    return null;
  }
}

export async function testBackendHealth(overrideHttpsUrl?: string): Promise<{
  ok: boolean;
  urlTested: string;
  geminiConfigured?: boolean;
  error?: string;
}> {
  const targetBase = overrideHttpsUrl
    ? normalizeBaseUrl(overrideHttpsUrl)
    : isNativePlatform()
      ? getConfiguredNativeApiBaseUrl()
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';

  if (isNativePlatform() && (!targetBase || !isValidHttpsBackendUrl(targetBase))) {
    return {
      ok: false,
      urlTested: targetBase || 'غير محدد',
      error: 'يرجى إدخال عنوان خادم HTTPS صالح (https://...) أولاً.',
    };
  }

  const healthUrl = targetBase ? `${targetBase}/api/health` : '/api/health';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(healthUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        ok: false,
        urlTested: healthUrl,
        error: `استجاب الخادم بالحالة HTTP ${res.status}.`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      geminiConfigured?: boolean;
    };
    return {
      ok: Boolean(data.ok),
      urlTested: healthUrl,
      geminiConfigured: Boolean(data.geminiConfigured),
      error: data.ok ? undefined : 'رد الخادم غير متوافق مع /api/health.',
    };
  } catch (err) {
    return {
      ok: false,
      urlTested: healthUrl,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'انتهت مهلة الاتصال بالخادم.'
          : 'تعذر الوصول إلى الخادم عبر HTTPS.',
    };
  }
}
