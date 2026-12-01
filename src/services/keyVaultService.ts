import type {
  AiProviderId,
  ProviderKeyPublicRecord,
  ProviderSummaryStats,
  VaultAuthStatus,
  VaultOverviewResponse,
} from '../types/workspace';
import { resolveApiUrl } from './apiBaseUrl';

export interface ProviderKeysResponse {
  ok: boolean;
  summary: ProviderSummaryStats;
  keys: ProviderKeyPublicRecord[];
}

export interface TestSingleKeyResponse {
  ok: boolean;
  record: ProviderKeyPublicRecord | null;
  message: string;
  summary: ProviderSummaryStats;
}

export interface TestAllKeysResponse {
  ok: boolean;
  totalTested: number;
  passedCount: number;
  failedCount: number;
  results: Array<{ keyId: string; ok: boolean; message: string }>;
  summary: ProviderSummaryStats;
  keys: ProviderKeyPublicRecord[];
}

function buildAuthHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & {
    ok?: boolean;
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    throw Object.assign(new Error(data.error || `خطأ من الخادم (HTTP ${res.status})`), {
      status: res.status,
      code: data.code,
    });
  }
  return data;
}

export async function fetchAdminAuthStatus(token: string | null): Promise<VaultAuthStatus> {
  const res = await fetch(resolveApiUrl('/api/admin/auth/status'), {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  return parseJsonOrThrow<VaultAuthStatus & { ok: boolean }>(res);
}

export async function setupAdminPasscode(
  passcode: string
): Promise<{ ok: boolean; token: string; expiresAtMs: number; authMode: string }> {
  const res = await fetch(resolveApiUrl('/api/admin/auth/setup'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  return parseJsonOrThrow(res);
}

export async function loginAdminVault(
  passcode: string
): Promise<{ ok: boolean; token: string; expiresAtMs: number; authMode: string }> {
  const res = await fetch(resolveApiUrl('/api/admin/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  return parseJsonOrThrow(res);
}

export async function logoutAdminVault(token: string | null): Promise<void> {
  if (!token) return;
  await fetch(resolveApiUrl('/api/admin/auth/logout'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

export async function fetchVaultOverview(): Promise<VaultOverviewResponse> {
  const res = await fetch(resolveApiUrl('/api/keys/overview'));
  return parseJsonOrThrow(res);
}

export async function fetchProviderKeys(
  provider: AiProviderId,
  token: string
): Promise<ProviderKeysResponse> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}`), {
    headers: buildAuthHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function addProviderKey(
  provider: AiProviderId,
  apiKey: string,
  label: string,
  token: string
): Promise<{ ok: boolean; record: ProviderKeyPublicRecord; summary: ProviderSummaryStats }> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}`), {
    method: 'POST',
    headers: buildAuthHeaders(token),
    body: JSON.stringify({ apiKey, label }),
  });
  return parseJsonOrThrow(res);
}

export async function updateProviderKey(
  provider: AiProviderId,
  keyId: string,
  patch: { label?: string; enabled?: boolean },
  token: string
): Promise<{ ok: boolean; record: ProviderKeyPublicRecord; summary: ProviderSummaryStats }> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}/${encodeURIComponent(keyId)}`), {
    method: 'PATCH',
    headers: buildAuthHeaders(token),
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow(res);
}

export async function deleteProviderKey(
  provider: AiProviderId,
  keyId: string,
  token: string
): Promise<{ ok: boolean; deleted: boolean; summary: ProviderSummaryStats }> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}/${encodeURIComponent(keyId)}`), {
    method: 'DELETE',
    headers: buildAuthHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function testSingleProviderKey(
  provider: AiProviderId,
  keyId: string,
  token: string
): Promise<TestSingleKeyResponse> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}/${encodeURIComponent(keyId)}/test`), {
    method: 'POST',
    headers: buildAuthHeaders(token),
  });
  const data = (await res.json().catch(() => ({}))) as TestSingleKeyResponse & {
    error?: string;
  };
  if (res.status >= 400) {
    throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  }
  return data;
}

export async function testAllProviderKeys(
  provider: AiProviderId,
  token: string
): Promise<TestAllKeysResponse> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}/test-all`), {
    method: 'POST',
    headers: buildAuthHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function rotateProviderActiveKey(
  provider: AiProviderId,
  token: string
): Promise<ProviderSummaryStats & { ok: boolean; activeKeyId: string | null; totalRotations: number }> {
  const res = await fetch(resolveApiUrl(`/api/keys/${provider}/rotate`), {
    method: 'POST',
    headers: buildAuthHeaders(token),
  });
  return parseJsonOrThrow(res);
}
