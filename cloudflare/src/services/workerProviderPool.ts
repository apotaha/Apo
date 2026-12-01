import { bytesToBase64, redactSecrets } from '../cryptoWeb.ts';
import { D1KeyVaultStore } from '../stores/d1KeyVaultStore.ts';
import type {
  AiProviderId,
  MadarWorkerEnv,
  ProviderKeyInternalRecord,
  ProviderKeyPublicRecord,
  ProviderKeyStatus,
  ProviderSummaryStats,
  VoicePersonaId,
} from '../types.ts';

export interface ClassifiedUpstreamError {
  httpStatus: number | null;
  keyStatus: ProviderKeyStatus;
  retryAfterMs: number;
  shouldSwitchKey: boolean;
  ambiguousExecution: boolean;
  arabicMessage: string;
  diagnosticCode: string;
}

export interface GroqChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqChatResult {
  ok: true;
  text: string;
  model: string;
  keyIdUsed: string;
  maskedHint: string;
}

export interface GeminiGenerateParams {
  model?: string;
  contents: unknown;
  systemInstruction?: string;
  generationConfig?: Record<string, unknown>;
  tools?: unknown[];
}

export interface GeminiGenerateResult {
  text: string;
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string } }> };
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
    };
  }>;
  keyIdUsed: string;
  maskedHint: string;
}

export class ProviderExecutionError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly provider: AiProviderId;
  public readonly ambiguousExecution: boolean;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    provider: AiProviderId;
    ambiguousExecution?: boolean;
  }) {
    super(params.message);
    this.name = 'ProviderExecutionError';
    this.status = params.status;
    this.code = params.code;
    this.provider = params.provider;
    this.ambiguousExecution = Boolean(params.ambiguousExecution);
  }
}

export function classifyUpstreamError(
  provider: AiProviderId,
  err: unknown,
  httpStatusOverride?: number | null,
  retryAfterHeader?: string | null,
  knownSecrets: string[] = []
): ClassifiedUpstreamError {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const cleanDiag = redactSecrets(rawMessage, knownSecrets);
  const lower = cleanDiag.toLowerCase();

  let httpStatus: number | null = httpStatusOverride ?? null;
  if (httpStatus === null && err && typeof err === 'object') {
    const maybeStatus =
      (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    if (typeof maybeStatus === 'number' && Number.isFinite(maybeStatus)) {
      httpStatus = maybeStatus;
    }
  }
  if (httpStatus === null) {
    const match = cleanDiag.match(/\b(400|401|402|403|404|422|429|500|502|503|504)\b/);
    if (match) httpStatus = Number(match[1]);
  }

  let retryAfterMs = 60_000;
  if (retryAfterHeader) {
    const sec = Number(retryAfterHeader.trim());
    if (Number.isFinite(sec) && sec > 0) {
      retryAfterMs = Math.min(3600_000, Math.max(5_000, sec * 1000));
    }
  }

  const isAmbiguousAbort =
    lower.includes('ambiguous_execution') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborterror') ||
    lower.includes('aborted') ||
    lower.includes('econnreset') ||
    lower.includes('socket hang up') ||
    lower.includes('stream_read_failed');

  const isPreConnectNetworkFail =
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('enetunreach');

  const providerLabel =
    provider === 'gemini'
      ? 'Gemini'
      : provider === 'groq'
        ? 'Groq'
        : provider === 'cloudflare_ai'
          ? 'Cloudflare AI'
          : 'ElevenLabs';

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid_api_key') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized')
  ) {
    return {
      httpStatus: httpStatus ?? 401,
      keyStatus: 'invalid',
      retryAfterMs: 0,
      shouldSwitchKey: true,
      ambiguousExecution: false,
      diagnosticCode: `${provider.toUpperCase()}_KEY_INVALID`,
      arabicMessage: `مفتاح ${providerLabel} مرفوض أو مش صالح (HTTP ${httpStatus ?? 401}). استبعدناه مؤقتاً وهنجرب المفتاح اللي بعده لو متاح.`,
    };
  }

  if (
    httpStatus === 402 ||
    lower.includes('quota') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit') ||
    lower.includes('billing') ||
    lower.includes('resource_exhausted')
  ) {
    const isRateInsteadOfQuota =
      httpStatus === 429 &&
      (lower.includes('rate limit') ||
        lower.includes('too many requests') ||
        lower.includes('rpm') ||
        lower.includes('tpm')) &&
      !lower.includes('quota') &&
      !lower.includes('credit') &&
      !lower.includes('billing');

    if (isRateInsteadOfQuota) {
      return {
        httpStatus: 429,
        keyStatus: 'rate_limited',
        retryAfterMs,
        shouldSwitchKey: true,
        ambiguousExecution: false,
        diagnosticCode: `${provider.toUpperCase()}_RATE_LIMITED`,
        arabicMessage: `المفتاح ده في ${providerLabel} وصل لحد الطلبات المؤقت (HTTP 429 Rate Limit) — ريّحناه ${Math.round(retryAfterMs / 1000)} ثانية وهنجرب غيره.`,
      };
    }

    return {
      httpStatus: httpStatus ?? 429,
      keyStatus: 'quota_exceeded',
      retryAfterMs: Math.max(retryAfterMs, 10 * 60 * 1000),
      shouldSwitchKey: true,
      ambiguousExecution: false,
      diagnosticCode: `${provider.toUpperCase()}_QUOTA_EXCEEDED`,
      arabicMessage: `حصة أو رصيد مفتاح ${providerLabel} خلصت (HTTP ${httpStatus ?? 429} Quota Exceeded) — نقلنا للمفتاح اللي بعده.`,
    };
  }

  if (httpStatus === 429) {
    return {
      httpStatus: 429,
      keyStatus: 'rate_limited',
      retryAfterMs,
      shouldSwitchKey: true,
      ambiguousExecution: false,
      diagnosticCode: `${provider.toUpperCase()}_RATE_LIMITED`,
      arabicMessage: `مفتاح ${providerLabel} عدى معدل الطلبات المسموح دلوقتي (HTTP 429) — اتعمله تبريد مؤقت.`,
    };
  }

  if (httpStatus !== null && httpStatus >= 500) {
    return {
      httpStatus,
      keyStatus: 'error',
      retryAfterMs: 30_000,
      shouldSwitchKey: true,
      ambiguousExecution: false,
      diagnosticCode: `${provider.toUpperCase()}_UPSTREAM_${httpStatus}`,
      arabicMessage: `سيرفر ${providerLabel} رجع خطأ مؤقت (HTTP ${httpStatus}) — ${cleanDiag.slice(0, 140)}`,
    };
  }

  if (isPreConnectNetworkFail) {
    return {
      httpStatus: null,
      keyStatus: 'error',
      retryAfterMs: 20_000,
      shouldSwitchKey: true,
      ambiguousExecution: false,
      diagnosticCode: `${provider.toUpperCase()}_NETWORK_UNREACHABLE`,
      arabicMessage: `تعذر الوصول لخدمة ${providerLabel} من السيرفر قبل إرسال الطلب (${cleanDiag.slice(0, 120)}).`,
    };
  }

  if (isAmbiguousAbort) {
    return {
      httpStatus,
      keyStatus: 'error',
      retryAfterMs: 30_000,
      shouldSwitchKey: false,
      ambiguousExecution: true,
      diagnosticCode: `${provider.toUpperCase()}_AMBIGUOUS_TIMEOUT`,
      arabicMessage: `الاتصال مع ${providerLabel} قطع أو أخد وقت طويل بعد إرسال الطلب (${cleanDiag.slice(0, 120)}) — وقفنا الإعادة التلقائية عشان مانكررش العملية أو نخصم رصيد مرتين.`,
    };
  }

  return {
    httpStatus,
    keyStatus: 'error',
    retryAfterMs: 30_000,
    shouldSwitchKey: false,
    ambiguousExecution: false,
    diagnosticCode: `${provider.toUpperCase()}_EXECUTION_ERROR`,
    arabicMessage: `حصل خطأ في ${providerLabel}: ${cleanDiag.slice(0, 180)}`,
  };
}

export class WorkerProviderPoolManager {
  public readonly vault: D1KeyVaultStore;
  private readonly env: MadarWorkerEnv;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly defaultGroqModel: string;
  private readonly defaultGeminiModel: string;
  private readonly mutexChains = new Map<AiProviderId, Promise<void>>();
  private cachedAccountFemaleVoiceId: string | null = null;
  private cachedVoiceLookupAt = 0;

  constructor(
    vault: D1KeyVaultStore,
    env: MadarWorkerEnv,
    options: { fetchImpl?: typeof fetch; now?: () => number } = {}
  ) {
    this.vault = vault;
    this.env = env;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.now = options.now ?? (() => Date.now());
    this.defaultGroqModel =
      (typeof env.MADAR_GROQ_MODEL === 'string' && env.MADAR_GROQ_MODEL.trim()) ||
      'llama-3.3-70b-versatile';
    this.defaultGeminiModel =
      (typeof env.MADAR_GEMINI_MODEL === 'string' && env.MADAR_GEMINI_MODEL.trim()) ||
      'gemini-2.5-flash';
  }

  private async withProviderMutex<T>(
    provider: AiProviderId,
    work: () => Promise<T>
  ): Promise<T> {
    const prev = this.mutexChains.get(provider) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextChain = prev.then(() => gate, () => gate);
    this.mutexChains.set(provider, nextChain);
    await prev.catch(() => undefined);
    try {
      return await work();
    } finally {
      release();
    }
  }

  public async leaseOrderedCandidates(
    provider: AiProviderId,
    maxCandidates?: number
  ): Promise<ProviderKeyInternalRecord[]> {
    return this.withProviderMutex(provider, async () => {
      const selectable = await this.vault.listInternalSelectableKeys(provider);
      if (selectable.length === 0) return [];
      const first = selectable[0];
      await this.vault.markKeyCursorUsed(provider, first.id);
      if (selectable.length > 1) {
        await this.vault.incrementTotalRotations(provider, first.id);
      } else {
        await this.vault.getRotationState(provider);
      }
      return maxCandidates ? selectable.slice(0, maxCandidates) : selectable;
    });
  }

  public async rotateActiveKey(
    provider: AiProviderId
  ): Promise<ProviderSummaryStats & { activeKeyId: string | null; totalRotations: number }> {
    await this.withProviderMutex(provider, async () => {
      const selectable = await this.vault.listInternalSelectableKeys(provider);
      if (selectable.length > 0) {
        await this.vault.markKeyCursorUsed(provider, selectable[0].id);
        await this.vault.incrementTotalRotations(provider, selectable[0].id);
      }
    });
    const summary = await this.vault.getProviderSummary(provider);
    const rot = await this.vault.getRotationState(provider);
    return {
      ...summary,
      activeKeyId: rot.activeKeyId,
      totalRotations: rot.totalRotations,
    };
  }

  public async getSafeLegacyElevenLabsStatus() {
    const keys = await this.vault.listPublicKeys('elevenlabs');
    const rot = await this.vault.getRotationState('elevenlabs');
    const activeIdx = keys.findIndex(
      (k) => k.id === rot.activeKeyId && k.enabled && k.status === 'active'
    );
    const fallbackIdx = keys.findIndex((k) => k.enabled && k.status === 'active');
    const resolvedIdx = activeIdx >= 0 ? activeIdx : fallbackIdx;

    return {
      configuredCount: keys.length,
      activeSlot: resolvedIdx >= 0 ? resolvedIdx + 1 : null,
      activeKeyId: resolvedIdx >= 0 ? keys[resolvedIdx].id : null,
      totalRotations: rot.totalRotations,
      unlimitedPool: true as const,
      slots: keys.map((k, index) => ({
        slot: index + 1,
        keyId: k.id,
        label: k.label,
        maskedHint: k.maskedHint,
        envName: k.source === 'env_seed' ? k.label : k.maskedHint,
        configured: k.enabled,
        status: (
          !k.enabled || k.status === 'paused'
            ? 'empty'
            : k.status === 'active'
              ? 'ready'
              : k.status === 'invalid'
                ? 'invalid'
                : 'cooldown'
        ) as 'ready' | 'cooldown' | 'invalid' | 'empty',
        keyStatus: k.status,
        usageCount: k.usageCount,
        lastUsedAt: k.lastUsedAtMs ? new Date(k.lastUsedAtMs).toTimeString().slice(0, 8) : null,
        lastError: k.lastError,
      })),
    };
  }

  public async hasActiveOrConfiguredKeys(provider: AiProviderId): Promise<boolean> {
    const summary = await this.vault.getProviderSummary(provider);
    return summary.activeCount > 0;
  }

  public async acquireActiveGeminiKey(): Promise<{
    apiKey: string;
    keyId: string;
    maskedHint: string;
  } | null> {
    const candidates = await this.leaseOrderedCandidates('gemini', 1);
    if (candidates.length === 0) return null;
    const picked = candidates[0];
    return {
      apiKey: picked.apiKey,
      keyId: picked.id,
      maskedHint: picked.maskedHint,
    };
  }

  public async generateGeminiContent(
    params: GeminiGenerateParams,
    options: { nonIdempotent?: boolean } = {}
  ): Promise<GeminiGenerateResult> {
    const candidates = await this.leaseOrderedCandidates('gemini');
    if (candidates.length === 0) {
      const summary = await this.vault.getProviderSummary('gemini');
      const reason =
        summary.totalCount === 0
          ? 'مافيش ولا مفتاح Gemini متسجل في الخزنة دلوقتي. ضيف مفتاح واحد على الأقل من «مركز إدارة مفاتيح الخدمات».'
          : 'كل مفاتيح Gemini المسجلة دلوقتي إما موقوفة، غير صالحة، أو خلصت حصتها مؤقتاً. راجع «مركز إدارة مفاتيح الخدمات».';
      throw new ProviderExecutionError({
        message: reason,
        status: 503,
        code: 'GEMINI_NOT_CONFIGURED',
        provider: 'gemini',
      });
    }

    const model = params.model || this.defaultGeminiModel;
    const normalizedContents =
      typeof params.contents === 'string'
        ? [{ role: 'user', parts: [{ text: params.contents }] }]
        : params.contents;

    const requestBody: Record<string, unknown> = {
      contents: normalizedContents,
    };
    if (params.systemInstruction) {
      requestBody.systemInstruction = { parts: [{ text: params.systemInstruction }] };
    }
    if (params.generationConfig) {
      requestBody.generationConfig = params.generationConfig;
    }
    if (params.tools && params.tools.length > 0) {
      requestBody.tools = params.tools;
    }

    let lastClassified: ClassifiedUpstreamError | null = null;
    const knownSecrets = await this.vault.getAllKnownSecrets();

    for (let i = 0; i < candidates.length; i += 1) {
      const keyRec = candidates[i];
      try {
        const res = await this.fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': keyRec.apiKey,
            },
            body: JSON.stringify(requestBody),
            signal: AbortSignal.timeout(25_000),
          }
        );

        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: GeminiGenerateResult['candidates'];
          };
          const text =
            data.candidates?.[0]?.content?.parts
              ?.map((p) => p.text || '')
              .filter(Boolean)
              .join('') || '';
          await this.vault.markKeySuccess({
            provider: 'gemini',
            keyId: keyRec.id,
            used: true,
            verified: true,
            httpStatus: res.status,
          });
          return {
            text,
            candidates: data.candidates,
            keyIdUsed: keyRec.id,
            maskedHint: keyRec.maskedHint,
          };
        }

        const errText = await res.text().catch(() => '');
        const retryAfter = res.headers?.get?.('retry-after') ?? null;
        const classified = classifyUpstreamError(
          'gemini',
          new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`),
          res.status,
          retryAfter,
          knownSecrets
        );
        lastClassified = classified;

        await this.vault.markKeyState({
          provider: 'gemini',
          keyId: keyRec.id,
          status: classified.keyStatus,
          httpStatus: classified.httpStatus,
          lastError: classified.arabicMessage,
          cooldownUntilMs:
            classified.keyStatus === 'invalid' ? null : this.now() + classified.retryAfterMs,
          logEventType: classified.diagnosticCode,
        });

        if (!classified.shouldSwitchKey || i === candidates.length - 1) {
          throw new ProviderExecutionError({
            message: classified.arabicMessage,
            status: classified.httpStatus ?? res.status,
            code: classified.diagnosticCode,
            provider: 'gemini',
          });
        }
      } catch (err) {
        if (err instanceof ProviderExecutionError) throw err;
        const classified = classifyUpstreamError('gemini', err, null, null, knownSecrets);
        lastClassified = classified;

        await this.vault.markKeyState({
          provider: 'gemini',
          keyId: keyRec.id,
          status: classified.keyStatus,
          httpStatus: classified.httpStatus,
          lastError: classified.arabicMessage,
          cooldownUntilMs:
            classified.keyStatus === 'invalid' ? null : this.now() + classified.retryAfterMs,
          logEventType: classified.diagnosticCode,
        });

        if (
          (options.nonIdempotent && classified.ambiguousExecution) ||
          !classified.shouldSwitchKey ||
          i === candidates.length - 1
        ) {
          throw new ProviderExecutionError({
            message: classified.arabicMessage,
            status: classified.httpStatus ?? 502,
            code: classified.diagnosticCode,
            provider: 'gemini',
            ambiguousExecution: classified.ambiguousExecution,
          });
        }
      }
    }

    throw new ProviderExecutionError({
      message:
        lastClassified?.arabicMessage || 'كل مفاتيح Gemini المتاحة فشلت أو وصلت للحد الأقصى مؤقتاً.',
      status: lastClassified?.httpStatus ?? 503,
      code: lastClassified?.diagnosticCode ?? 'GEMINI_ALL_KEYS_EXHAUSTED',
      provider: 'gemini',
    });
  }

  public async runWithGroqChat(params: {
    messages: GroqChatMessage[];
    model?: string;
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
    nonIdempotent?: boolean;
  }): Promise<GroqChatResult> {
    const candidates = await this.leaseOrderedCandidates('groq');
    if (candidates.length === 0) {
      const summary = await this.vault.getProviderSummary('groq');
      const reason =
        summary.totalCount === 0
          ? 'مافيش أي مفتاح Groq متسجل حالياً. ضيف مفتاح Groq في «مركز إدارة مفاتيح الخدمات» عشان الوكيل يشتغل بيه.'
          : 'كل مفاتيح Groq المسجلة غير صالحة أو موقوفة أو وصلت للحد المؤقت. راجع حالة المفاتيح من مركز الإدارة.';
      throw new ProviderExecutionError({
        message: reason,
        status: 503,
        code: 'GROQ_NOT_CONFIGURED',
        provider: 'groq',
      });
    }

    const model = params.model || this.defaultGroqModel;
    let lastClassified: ClassifiedUpstreamError | null = null;
    const knownSecrets = await this.vault.getAllKnownSecrets();

    for (let i = 0; i < candidates.length; i += 1) {
      const keyRec = candidates[i];
      try {
        const res = await this.fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${keyRec.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: params.messages,
            temperature: params.temperature ?? 0.4,
            max_tokens: params.maxTokens ?? 1400,
            ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
          signal: AbortSignal.timeout(20_000),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            model?: string;
          };
          const text = (data.choices?.[0]?.message?.content || '').trim();
          await this.vault.markKeySuccess({
            provider: 'groq',
            keyId: keyRec.id,
            used: true,
            verified: true,
            httpStatus: res.status,
          });
          return {
            ok: true,
            text,
            model: data.model || model,
            keyIdUsed: keyRec.id,
            maskedHint: keyRec.maskedHint,
          };
        }

        const errText = await res.text().catch(() => '');
        const retryAfter = res.headers?.get?.('retry-after') ?? null;
        const classified = classifyUpstreamError(
          'groq',
          new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`),
          res.status,
          retryAfter,
          knownSecrets
        );
        lastClassified = classified;

        await this.vault.markKeyState({
          provider: 'groq',
          keyId: keyRec.id,
          status: classified.keyStatus,
          httpStatus: classified.httpStatus,
          lastError: classified.arabicMessage,
          cooldownUntilMs:
            classified.keyStatus === 'invalid' ? null : this.now() + classified.retryAfterMs,
          logEventType: classified.diagnosticCode,
        });

        if (!classified.shouldSwitchKey || i === candidates.length - 1) {
          throw new ProviderExecutionError({
            message: classified.arabicMessage,
            status: classified.httpStatus ?? res.status,
            code: classified.diagnosticCode,
            provider: 'groq',
          });
        }
      } catch (err) {
        if (err instanceof ProviderExecutionError) throw err;
        const classified = classifyUpstreamError('groq', err, null, null, knownSecrets);
        lastClassified = classified;

        await this.vault.markKeyState({
          provider: 'groq',
          keyId: keyRec.id,
          status: classified.keyStatus,
          httpStatus: classified.httpStatus,
          lastError: classified.arabicMessage,
          cooldownUntilMs: this.now() + classified.retryAfterMs,
          logEventType: classified.diagnosticCode,
        });

        if (
          (params.nonIdempotent && classified.ambiguousExecution) ||
          !classified.shouldSwitchKey ||
          i === candidates.length - 1
        ) {
          throw new ProviderExecutionError({
            message: classified.arabicMessage,
            status: classified.httpStatus ?? 502,
            code: classified.diagnosticCode,
            provider: 'groq',
            ambiguousExecution: classified.ambiguousExecution,
          });
        }
      }
    }

    throw new ProviderExecutionError({
      message:
        lastClassified?.arabicMessage || 'كل مفاتيح Groq المتاحة فشلت أو وصلت للحد الأقصى مؤقتاً.',
      status: lastClassified?.httpStatus ?? 503,
      code: lastClassified?.diagnosticCode ?? 'GROQ_ALL_KEYS_EXHAUSTED',
      provider: 'groq',
    });
  }

  private resolveElevenVoiceConfig(persona: VoicePersonaId): {
    voiceId: string;
    stability: number;
    similarityBoost: number;
    style: number;
  } {
    switch (persona) {
      case 'child':
        return {
          voiceId: (this.env.ELEVENLABS_VOICE_CHILD || '').trim() || 'jBpfuIE2acCO8z3wKNLl',
          stability: 0.4,
          similarityBoost: 0.8,
          style: 0.5,
        };
      case 'young_man':
        return {
          voiceId: (this.env.ELEVENLABS_VOICE_YOUNG_MAN || '').trim() || 'TX3LPaxmHKxFdv7VOQHJ',
          stability: 0.46,
          similarityBoost: 0.82,
          style: 0.38,
        };
      case 'woman':
        return {
          voiceId: (this.env.ELEVENLABS_VOICE_WOMAN || '').trim() || 'XB0fDUnXU5powFXDhCwa',
          stability: 0.5,
          similarityBoost: 0.85,
          style: 0.35,
        };
      case 'egyptian_female':
      default:
        return {
          voiceId: (this.env.ELEVENLABS_VOICE_FEMALE || '').trim() || '9BWtsMINqrJLrRacOk9x',
          stability: 0.48,
          similarityBoost: 0.85,
          style: 0.38,
        };
    }
  }

  private async resolveAccountArabicFemaleVoiceId(
    apiKey: string,
    defaultVoiceId: string
  ): Promise<string> {
    if ((this.env.ELEVENLABS_VOICE_FEMALE || '').trim()) {
      return this.env.ELEVENLABS_VOICE_FEMALE!.trim();
    }
    const nowMs = this.now();
    if (this.cachedAccountFemaleVoiceId && nowMs - this.cachedVoiceLookupAt < 10 * 60 * 1000) {
      return this.cachedAccountFemaleVoiceId;
    }

    try {
      const res = await this.fetchImpl('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': apiKey },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return defaultVoiceId;
      const data = (await res.json()) as {
        voices?: Array<{
          voice_id?: string;
          name?: string;
          labels?: { gender?: string; accent?: string; language?: string; description?: string };
          verified_languages?: Array<{ language?: string; accent?: string }>;
        }>;
      };
      const voices = data.voices ?? [];
      const isFemale = (v: (typeof voices)[number]) =>
        (v.labels?.gender || '').toLowerCase() === 'female' ||
        /aria|sarah|charlotte|alice|lily|laura|matilda|jessica|rachel|noura|layla|salma|amira/i.test(
          v.name || ''
        );
      const supportsArabic = (v: (typeof voices)[number]) =>
        (v.labels?.language || '').toLowerCase().includes('ar') ||
        (v.labels?.accent || '').toLowerCase().includes('arab') ||
        (v.labels?.accent || '').toLowerCase().includes('egypt') ||
        (v.labels?.description || '').toLowerCase().includes('arab') ||
        (v.verified_languages || []).some((vl) =>
          (vl.language || '').toLowerCase().startsWith('ar')
        );

      const picked =
        voices.find((v) => isFemale(v) && supportsArabic(v)) ||
        voices.find((v) => isFemale(v) && /aria|sarah|lily|laura/i.test(v.name || '')) ||
        voices.find((v) => isFemale(v));

      if (picked?.voice_id) {
        this.cachedAccountFemaleVoiceId = picked.voice_id;
        this.cachedVoiceLookupAt = nowMs;
        return picked.voice_id;
      }
    } catch {
      // Non-fatal fallback
    }
    return defaultVoiceId;
  }

  /**
   * Unlimited ElevenLabs TTS rotation across ALL active keys in D1 vault.
   * CRITICAL SAFEGUARD: NEVER retries TTS on another key if HTTP 200 was already returned
   * (stream read error) or post-dispatch timeout/abort occurred.
   */
  public async synthesizeElevenLabsAudio(
    text: string,
    persona: VoicePersonaId
  ): Promise<{
    audioBase64: string;
    mimeType: string;
    keyIdUsed: string;
    keySlotUsed: number;
  } | null> {
    const candidates = await this.leaseOrderedCandidates('elevenlabs');
    if (candidates.length === 0) return null;

    const allPublic = await this.vault.listPublicKeys('elevenlabs');
    const slotById = new Map<string, number>();
    allPublic.forEach((k, idx) => slotById.set(k.id, idx + 1));

    const voiceCfg = this.resolveElevenVoiceConfig(persona);
    const knownSecrets = await this.vault.getAllKnownSecrets();

    for (let i = 0; i < candidates.length; i += 1) {
      const keyRec = candidates[i];
      const resolvedVoiceId =
        persona === 'egyptian_female' || persona === 'woman'
          ? await this.resolveAccountArabicFemaleVoiceId(keyRec.apiKey, voiceCfg.voiceId)
          : voiceCfg.voiceId;

      const modelPayloads: Array<Record<string, unknown>> = [
        {
          text,
          model_id: 'eleven_v3',
          language_code: 'ar',
          voice_settings: {
            stability: voiceCfg.stability,
            similarity_boost: voiceCfg.similarityBoost,
            style: voiceCfg.style,
            use_speaker_boost: true,
          },
        },
        {
          text,
          model_id: 'eleven_multilingual_v2',
          voice_settings: {
            stability: voiceCfg.stability,
            similarity_boost: voiceCfg.similarityBoost,
            style: voiceCfg.style,
            use_speaker_boost: true,
          },
        },
      ];

      let explicitNonExecutionSwitch = false;

      for (const payload of modelPayloads) {
        try {
          const res = await this.fetchImpl(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolvedVoiceId)}`,
            {
              method: 'POST',
              headers: {
                'xi-api-key': keyRec.apiKey,
                'Content-Type': 'application/json',
                Accept: 'audio/mpeg',
              },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(25_000),
            }
          );

          if (res.ok) {
            try {
              const arrayBuf = await res.arrayBuffer();
              const audioBase64 = bytesToBase64(new Uint8Array(arrayBuf));
              await this.vault.markKeySuccess({
                provider: 'elevenlabs',
                keyId: keyRec.id,
                used: true,
                verified: true,
                httpStatus: res.status,
              });
              return {
                audioBase64,
                mimeType: 'audio/mpeg',
                keyIdUsed: keyRec.id,
                keySlotUsed: slotById.get(keyRec.id) ?? i + 1,
              };
            } catch (readErr) {
              await this.vault.markKeyState({
                provider: 'elevenlabs',
                keyId: keyRec.id,
                status: 'error',
                httpStatus: res.status,
                lastError:
                  'تم قبول طلب الصوت (HTTP 200) لكن قراءة الملف الصوتي اتقطعت — وقفنا إعادة المحاولة التلقائية حفاظاً على الرصيد.',
                cooldownUntilMs: this.now() + 20_000,
                logEventType: 'ELEVENLABS_STREAM_READ_ABORTED_NO_RETRY',
              });
              throw new ProviderExecutionError({
                message: `طلب الصوت اتقبل من الخادم لكن قراءة الصوت اتقطعت (${readErr instanceof Error ? readErr.message : 'stream_error'}) — مانفذناش محاولة تانية عشان مانخصمش رصيد مرتين.`,
                status: 502,
                code: 'ELEVENLABS_AMBIGUOUS_NO_RETRY',
                provider: 'elevenlabs',
                ambiguousExecution: true,
              });
            }
          }

          const errText = await res.text().catch(() => '');
          if (
            (res.status === 400 || res.status === 404 || res.status === 422) &&
            payload.model_id === 'eleven_v3'
          ) {
            continue;
          }

          const retryAfter = res.headers?.get?.('retry-after') ?? null;
          const classified = classifyUpstreamError(
            'elevenlabs',
            new Error(`HTTP ${res.status}: ${errText.slice(0, 220)}`),
            res.status,
            retryAfter,
            knownSecrets
          );

          await this.vault.markKeyState({
            provider: 'elevenlabs',
            keyId: keyRec.id,
            status: classified.keyStatus,
            httpStatus: classified.httpStatus,
            lastError: classified.arabicMessage,
            cooldownUntilMs:
              classified.keyStatus === 'invalid' ? null : this.now() + classified.retryAfterMs,
            logEventType: classified.diagnosticCode,
          });

          if (classified.shouldSwitchKey) {
            explicitNonExecutionSwitch = true;
            break;
          }
          throw new ProviderExecutionError({
            message: classified.arabicMessage,
            status: classified.httpStatus ?? res.status,
            code: classified.diagnosticCode,
            provider: 'elevenlabs',
          });
        } catch (err) {
          if (err instanceof ProviderExecutionError) throw err;
          const classified = classifyUpstreamError('elevenlabs', err, null, null, knownSecrets);

          await this.vault.markKeyState({
            provider: 'elevenlabs',
            keyId: keyRec.id,
            status: classified.keyStatus,
            httpStatus: classified.httpStatus,
            lastError: classified.arabicMessage,
            cooldownUntilMs: this.now() + classified.retryAfterMs,
            logEventType: classified.diagnosticCode,
          });

          if (classified.ambiguousExecution || !classified.shouldSwitchKey) {
            throw new ProviderExecutionError({
              message: classified.arabicMessage,
              status: classified.httpStatus ?? 504,
              code: classified.diagnosticCode,
              provider: 'elevenlabs',
              ambiguousExecution: true,
            });
          }

          explicitNonExecutionSwitch = true;
          break;
        }
      }

      if (explicitNonExecutionSwitch) {
        continue;
      }
    }

    return null;
  }

  public async testSingleKey(
    provider: AiProviderId,
    keyId: string
  ): Promise<{
    ok: boolean;
    record: ProviderKeyPublicRecord | null;
    message: string;
  }> {
    const internal = await this.vault.getInternalKey(provider, keyId);
    if (!internal) {
      return {
        ok: false,
        record: await this.vault.getPublicKey(provider, keyId),
        message: 'المفتاح ده مش موجود أو تعذر فك تشفيره.',
      };
    }

    await this.vault.markKeyState({
      provider,
      keyId,
      status: 'verifying',
      lastError: null,
    });

    const knownSecrets = await this.vault.getAllKnownSecrets();

    try {
      if (provider === 'gemini') {
        const res = await this.fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.defaultGeminiModel)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': internal.apiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
              generationConfig: { maxOutputTokens: 4 },
            }),
            signal: AbortSignal.timeout(10_000),
          }
        );
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          const retryAfter = res.headers?.get?.('retry-after') ?? null;
          throw Object.assign(new Error(`HTTP ${res.status}: ${errBody.slice(0, 180)}`), {
            status: res.status,
            retryAfter,
          });
        }
        await this.vault.markKeySuccess({
          provider: 'gemini',
          keyId,
          verified: true,
          used: false,
          httpStatus: res.status,
        });
        await this.vault.logEvent({
          provider: 'gemini',
          keyId,
          maskedHint: internal.maskedHint,
          eventType: 'key_verified',
          httpStatus: res.status,
          message: `اختبار مفتاح Gemini (${internal.label}) نجح ومستعد للشغل.`,
        });
        return {
          ok: true,
          record: await this.vault.getPublicKey('gemini', keyId),
          message: `مفتاح "${internal.label}" شغال تمام ومربوط بـ Gemini.`,
        };
      }

      if (provider === 'groq') {
        const res = await this.fetchImpl('https://api.groq.com/openai/v1/models', {
          method: 'GET',
          headers: { Authorization: `Bearer ${internal.apiKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          const retryAfter = res.headers?.get?.('retry-after') ?? null;
          throw Object.assign(new Error(`HTTP ${res.status}: ${errBody.slice(0, 180)}`), {
            status: res.status,
            retryAfter,
          });
        }
        await this.vault.markKeySuccess({
          provider: 'groq',
          keyId,
          verified: true,
          used: false,
          httpStatus: res.status,
        });
        await this.vault.logEvent({
          provider: 'groq',
          keyId,
          maskedHint: internal.maskedHint,
          eventType: 'key_verified',
          httpStatus: res.status,
          message: `اختبار مفتاح Groq (${internal.label}) نجح ومستعد للشغل.`,
        });
        return {
          ok: true,
          record: await this.vault.getPublicKey('groq', keyId),
          message: `مفتاح "${internal.label}" شغال تمام ومربوط بـ Groq.`,
        };
      }

      if (provider === 'cloudflare_ai') {
        const res = await this.fetchImpl('https://api.cloudflare.com/client/v4/user/tokens/verify', {
          method: 'GET',
          headers: { Authorization: `Bearer ${internal.apiKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          const retryAfter = res.headers?.get?.('retry-after') ?? null;
          throw Object.assign(new Error(`HTTP ${res.status}: ${errBody.slice(0, 180)}`), {
            status: res.status,
            retryAfter,
          });
        }
        await this.vault.markKeySuccess({
          provider: 'cloudflare_ai',
          keyId,
          verified: true,
          used: false,
          httpStatus: res.status,
        });
        await this.vault.logEvent({
          provider: 'cloudflare_ai',
          keyId,
          maskedHint: internal.maskedHint,
          eventType: 'key_verified',
          httpStatus: res.status,
          message: `اختبار رمز Cloudflare API (${internal.label}) نجح ومستعد للشغل.`,
        });
        return {
          ok: true,
          record: await this.vault.getPublicKey('cloudflare_ai', keyId),
          message: `رمز "${internal.label}" شغال ومفعل مع Cloudflare API.`,
        };
      }

      // ElevenLabs non-billable verification (/v1/user, fallback /v1/voices)
      let res = await this.fetchImpl('https://api.elevenlabs.io/v1/user', {
        method: 'GET',
        headers: { 'xi-api-key': internal.apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 401 || res.status === 403) {
        const voicesRes = await this.fetchImpl('https://api.elevenlabs.io/v1/voices', {
          method: 'GET',
          headers: { 'xi-api-key': internal.apiKey },
          signal: AbortSignal.timeout(10_000),
        });
        if (voicesRes.ok) {
          res = voicesRes;
        }
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const retryAfter = res.headers?.get?.('retry-after') ?? null;
        throw Object.assign(new Error(`HTTP ${res.status}: ${errBody.slice(0, 180)}`), {
          status: res.status,
          retryAfter,
        });
      }

      let quotaInfo = '';
      try {
        const body = (await res.json()) as {
          subscription?: { character_count?: number; character_limit?: number };
        };
        if (
          body.subscription &&
          typeof body.subscription.character_limit === 'number' &&
          typeof body.subscription.character_count === 'number'
        ) {
          const remaining = body.subscription.character_limit - body.subscription.character_count;
          if (remaining <= 0) {
            await this.vault.markKeyState({
              provider: 'elevenlabs',
              keyId,
              status: 'quota_exceeded',
              httpStatus: 200,
              verifiedAtNow: true,
              cooldownUntilMs: this.now() + 15 * 60 * 1000,
              lastError: 'المفتاح سليم لكن رصيد الحروف بتاعه خلص (0 متبقي).',
              logEventType: 'ELEVENLABS_QUOTA_EXCEEDED',
            });
            return {
              ok: false,
              record: await this.vault.getPublicKey('elevenlabs', keyId),
              message: `مفتاح "${internal.label}" صحيح لكن رصيد الحروف فيه خلصان.`,
            };
          }
          quotaInfo = ` (متبقي ${remaining.toLocaleString('en-US')} حرف)`;
        }
      } catch {
        // Ignore parse issues
      }

      await this.vault.markKeySuccess({
        provider: 'elevenlabs',
        keyId,
        verified: true,
        used: false,
        httpStatus: res.status,
      });
      await this.vault.logEvent({
        provider: 'elevenlabs',
        keyId,
        maskedHint: internal.maskedHint,
        eventType: 'key_verified',
        httpStatus: res.status,
        message: `اختبار مفتاح ElevenLabs (${internal.label}) نجح${quotaInfo}.`,
      });
      return {
        ok: true,
        record: await this.vault.getPublicKey('elevenlabs', keyId),
        message: `مفتاح "${internal.label}" شغال تمام${quotaInfo}.`,
      };
    } catch (err) {
      const retryAfter =
        err && typeof err === 'object' && typeof (err as { retryAfter?: unknown }).retryAfter === 'string'
          ? (err as { retryAfter: string }).retryAfter
          : null;
      const classified = classifyUpstreamError(provider, err, null, retryAfter, knownSecrets);
      await this.vault.markKeyState({
        provider,
        keyId,
        status: classified.keyStatus,
        httpStatus: classified.httpStatus,
        lastError: classified.arabicMessage,
        cooldownUntilMs:
          classified.keyStatus === 'invalid' ? null : this.now() + classified.retryAfterMs,
        verifiedAtNow: true,
        logEventType: classified.diagnosticCode,
      });
      return {
        ok: false,
        record: await this.vault.getPublicKey(provider, keyId),
        message: classified.arabicMessage,
      };
    }
  }

  public async testAllKeys(provider: AiProviderId): Promise<{
    totalTested: number;
    passedCount: number;
    failedCount: number;
    results: Array<{ keyId: string; ok: boolean; message: string }>;
    summary: ProviderSummaryStats;
    keys: ProviderKeyPublicRecord[];
  }> {
    const allKeys = (await this.vault.listPublicKeys(provider)).filter((k) => k.enabled);
    const results: Array<{ keyId: string; ok: boolean; message: string }> = [];
    let passedCount = 0;
    let failedCount = 0;

    for (const k of allKeys) {
      const outcome = await this.testSingleKey(provider, k.id);
      if (outcome.ok) passedCount += 1;
      else failedCount += 1;
      results.push({ keyId: k.id, ok: outcome.ok, message: outcome.message });
    }

    return {
      totalTested: allKeys.length,
      passedCount,
      failedCount,
      results,
      summary: await this.vault.getProviderSummary(provider),
      keys: await this.vault.listPublicKeys(provider),
    };
  }
}
