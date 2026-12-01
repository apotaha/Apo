import type { AiProviderId } from './types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteCount: number): string {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  return timingSafeEqualBytes(encoder.encode(a), encoder.encode(b));
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array> {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return new Uint8Array(digest);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(input));
}

export async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return bytesToHex(new Uint8Array(sig));
}

async function importAesGcmKey(masterKey: string): Promise<CryptoKey> {
  const digest = await sha256Bytes(masterKey);
  return crypto.subtle.importKey(
    'raw',
    digest as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts plaintext using AES-256-GCM via Web Crypto API.
 * Wire format `{ v: 1, iv, tag, ct }` matches Node serverKeyVaultStore.ts cleanly.
 */
export async function encryptAes256Gcm(plaintext: string, masterKey: string): Promise<string> {
  const key = await importAesGcmKey(masterKey);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherWithTag = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      key,
      encoder.encode(plaintext)
    )
  );
  // Web Crypto appends the 16-byte authentication tag at the end of ciphertext
  const splitIdx = Math.max(0, cipherWithTag.length - 16);
  const ct = cipherWithTag.subarray(0, splitIdx);
  const tag = cipherWithTag.subarray(splitIdx);

  return JSON.stringify({
    v: 1,
    iv: bytesToBase64(iv),
    tag: bytesToBase64(tag),
    ct: bytesToBase64(ct),
  });
}

export async function decryptAes256Gcm(payloadJson: string, masterKey: string): Promise<string> {
  const parsed = JSON.parse(payloadJson) as { v: number; iv: string; tag: string; ct: string };
  const iv = base64ToBytes(parsed.iv);
  const tag = base64ToBytes(parsed.tag);
  const ct = base64ToBytes(parsed.ct);

  const combined = new Uint8Array(ct.length + tag.length);
  combined.set(ct, 0);
  combined.set(tag, ct.length);

  const key = await importAesGcmKey(masterKey);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, tagLength: 128 },
    key,
    combined as BufferSource
  );
  return decoder.decode(plainBuf);
}

/**
 * Passcode hashing via PBKDF2-SHA256 (Web Crypto standard in Cloudflare Workers).
 */
export async function hashPasscodePbkdf2(passcode: string, saltHex?: string): Promise<string> {
  const salt = saltHex ? hexToBytes(saltHex) ?? new Uint8Array(16) : crypto.getRandomValues(new Uint8Array(16));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return `pbkdf2_v1$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPasscodePbkdf2(passcode: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2_v1') return false;
  const [, saltHex, expectedHex] = parts;
  const expected = hexToBytes(expectedHex);
  const salt = hexToBytes(saltHex);
  if (!expected || !salt) return false;

  const actualString = await hashPasscodePbkdf2(passcode, saltHex);
  const actualHex = actualString.split('$')[2] || '';
  const actual = hexToBytes(actualHex);
  if (!actual) return false;
  return timingSafeEqualBytes(actual, expected);
}

export function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) return '****';
  if (clean.length <= 10) {
    return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

export function validateRawApiKey(
  provider: AiProviderId,
  raw: string
): { ok: true; key: string } | { ok: false; error: string } {
  const clean = raw.trim();
  if (!clean || clean.length < 16 || clean.length > 256 || /\s/.test(clean)) {
    return {
      ok: false,
      error: 'صيغة المفتاح مش مظبوطة — لازم يكون مفتاح API صالح وبدون مسافات.',
    };
  }
  if (/^(MY_|YOUR_|TEST_PLACEHOLDER|EXAMPLE|REPLACE)/i.test(clean)) {
    return {
      ok: false,
      error: 'ده نص تجريبي مش مفتاح حقيقي.',
    };
  }
  if (provider === 'gemini' && clean.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'ده مفتاح Groq (يبدأ بـ gsk_) مش مفتاح Gemini! ضيفه في قسم Groq.',
    };
  }
  if (provider === 'groq' && clean.startsWith('AIza')) {
    return {
      ok: false,
      error: 'ده مفتاح Gemini (يبدأ بـ AIza) مش مفتاح Groq! ضيفه في قسم Gemini.',
    };
  }
  if (provider === 'elevenlabs' && (clean.startsWith('gsk_') || clean.startsWith('AIza'))) {
    return {
      ok: false,
      error: 'المفتاح ده يخص خدمة تانية مش ElevenLabs! اتأكد من القسم الصحيح.',
    };
  }
  if (provider === 'cloudflare_ai') {
    if (clean.startsWith('gsk_') || clean.startsWith('AIza') || clean.startsWith('sk_')) {
      return {
        ok: false,
        error: 'المفتاح ده يخص مزود تاني مش Cloudflare API Token! أضفه في القسم الصحيح.',
      };
    }
    if (clean.length < 32 || !/^[A-Za-z0-9_\-]+$/.test(clean)) {
      return {
        ok: false,
        error: 'صيغة Cloudflare API Token غير صالحة (يجب أن يكون 32 حرفاً على الأقل بدون رموز خاصة).',
      };
    }
  }
  if (provider === 'groq' && !clean.startsWith('gsk_') && clean.length < 24) {
    return {
      ok: false,
      error: 'مفتاح Groq الحقيقي عادةً بيبدأ بـ gsk_ ويكون أطول من 24 حرف.',
    };
  }
  return { ok: true, key: clean };
}

export function redactSecrets(text: string, knownSecrets: string[] = []): string {
  if (!text) return '';
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 8 && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_KEY]');
    }
  }
  out = out.replace(/\bAIza[0-9A-Za-z\-_]{18,}\b/g, 'AIza••••[REDACTED]');
  out = out.replace(/\bgsk_[0-9A-Za-z\-_]{16,}\b/g, 'gsk_••••[REDACTED]');
  out = out.replace(/\bsk_[0-9A-Za-z\-_]{18,}\b/g, 'sk_••••[REDACTED]');
  out = out.replace(/Bearer\s+[A-Za-z0-9_\-]{24,}/gi, 'Bearer [REDACTED]');
  out = out.replace(/([?&](?:key|api_key|token)=)([^&\s]+)/gi, '$1[REDACTED]');
  return out;
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function containsSensitivePayload(text: string): boolean {
  const lower = text.toLowerCase();
  if (/(كلمة\s*المرور|كلمه\s*السر|كلمة\s*السر|password\s*[:=]|passcode\s*[:=]|pin\s*[:=])/i.test(text)) {
    return true;
  }
  if (/(otp|رمز\s*التحقق|كود\s*التحقق|verification\s*code)\s*[:=]?\s*\d{4,8}/i.test(text)) {
    return true;
  }
  if (/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(text) || /\bcvv\s*[:=]?\s*\d{3,4}\b/i.test(lower)) {
    return true;
  }
  return false;
}
