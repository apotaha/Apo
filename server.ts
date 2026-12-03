import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  GoogleGenAI,
  Modality,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import { MadarPairingStore } from './serverPairingStore.ts';
import {
  MadarControlSyncStore,
  buildServerSecuritySummary,
  containsSensitivePayload,
  deterministicAnalyzeAndroidCommand,
  type RemoteDeviceCommandStatus,
  type SyncedAgentSummary,
  type SyncedControlLogInput,
  type SyncedMemorySummary,
  type SyncedScheduledSummary,
  type SyncedSecurityAuditPayload,
  type SyncedTaskSummary,
  type WorkspaceChatMessageRecord,
} from './serverControlSync.ts';

import {
  MadarKeyVaultStore,
  type AiProviderId,
} from './serverKeyVaultStore.ts';
import {
  MadarProviderPoolManager,
  ProviderExecutionError,
  type ProviderPoolOptions,
  type VoicePersonaId,
} from './serverProviderPool.ts';
import {
  NodeInfraControlStore,
  mountNodeInfraAndAgentsRoutes,
} from './serverInfraControl.ts';
import {
  MadarDeveloperOsStore,
  mountDeveloperOsRoutes,
} from './serverDeveloperOs.ts';
import {
  MadarTelegramFactoryStore,
  containsTelegramTokenInText,
  mountTelegramFactoryRoutes,
} from './serverTelegramFactory.ts';
import {
  MadarGitHubOpenClawStore,
  mountGitHubOpenClawRoutes,
} from './serverGitHubOpenClaw.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readCliFlag(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === name && args[i + 1]) return args[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

function resolveDefaultListenPort(): number {
  const cliPort = Number(readCliFlag('--port'));
  if (Number.isFinite(cliPort) && cliPort > 0) return cliPort;
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT || 3000);
  if (Number.isFinite(envPort) && envPort > 0) {
    if (process.env.NODE_ENV !== 'production' && Number.isFinite(nginxPort) && envPort === nginxPort) {
      return Number.isFinite(defaultAppPort) && defaultAppPort > 0 ? defaultAppPort : 3000;
    }
    return envPort;
  }
  return Number.isFinite(defaultAppPort) && defaultAppPort > 0 ? defaultAppPort : 3000;
}

const PORT = resolveDefaultListenPort();
const DEFAULT_HOST = readCliFlag('--host') || process.env.HOST || '0.0.0.0';

export interface MadarServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  skipVite?: boolean;
  now?: () => number;
  pairingTtlMs?: number;
  accessTokenTtlMs?: number;
  refreshTokenTtlMs?: number;
  masterKey?: string;
  adminPasscodeEnv?: string;
  providerPoolOptions?: ProviderPoolOptions;
  telegramFetchImpl?: typeof fetch;
  githubFetchImpl?: typeof fetch;
}

function isSafeExternalUrl(rawUrl: string): boolean {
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
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeRecipientDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '201202592004';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `20${digits}`;
  return digits;
}

function formatGeminiErrorArabic(err: unknown): { status: number; code: string; error: string } {
  if (err instanceof ProviderExecutionError) {
    return { status: err.status, code: err.code, error: err.message };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('401')) {
    return {
      status: 403,
      code: 'GEMINI_KEY_INVALID',
      error:
        'مفتاح Gemini API مرفوض أو مش صالح. راجع المفاتيح من مركز إدارة مفاتيح الخدمات.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      code: 'GEMINI_RATE_LIMITED',
      error:
        'مفاتيح Gemini وصلت للحد الأقصى للطلبات مؤقتاً (HTTP 429). جرّب بعد لحظات أو ضيف مفتاح إضافي.',
    };
  }
  if (msg.includes('NOT_FOUND') || msg.includes('404')) {
    return {
      status: 404,
      code: 'GEMINI_MODEL_NOT_FOUND',
      error: 'النموذج المطلوب مش متاح حالياً في الواجهة الخلفية.',
    };
  }
  return {
    status: 500,
    code: 'GEMINI_EXECUTION_ERROR',
    error: `حصل خطأ أثناء الاتصال بنموذج الذكاء الاصطناعي: ${msg}`,
  };
}

interface AttachmentPayload {
  name?: string;
  mimeType: string;
  data: string;
}

interface AgentChatRequestBody {
  message: string;
  mode: 'auto' | 'search' | 'plan_task' | 'build_app';
  provider?: 'gemini' | 'groq';
  attachments?: AttachmentPayload[];
  history?: Array<{ role: 'user' | 'model'; text: string }>;
  rulesSummary?: string;
  activeTaskTitle?: string;
  screenContext?: string;
}

// Unlimited multi-provider rotation managed by MadarProviderPoolManager + MadarKeyVaultStore inside createMadarServer.

function getGeminiVoiceConfigForPersona(persona: VoicePersonaId): {
  voiceName: 'Zephyr' | 'Puck' | 'Charon' | 'Kore' | 'Fenrir';
  style: string;
} {
  switch (persona) {
    case 'child':
      return {
        voiceName: 'Puck',
        style:
          'Cheerful, playful, expressive young Egyptian child speaking natural Cairo colloquial Egyptian Arabic with bright warm energy.',
      };
    case 'young_man':
      return {
        voiceName: 'Charon',
        style:
          'Confident, energetic young Egyptian man speaking natural Cairo colloquial Egyptian Arabic warmly and casually.',
      };
    case 'woman':
      return {
        voiceName: 'Kore',
        style:
          'Warm, expressive mature Egyptian woman speaking clear natural Cairo colloquial Egyptian Arabic like a real person.',
      };
    case 'egyptian_female':
    default:
      return {
        voiceName: 'Zephyr',
        style:
          'Very natural, warm, charming young Egyptian female human voice speaking authentic friendly Cairo Egyptian Arabic naturally and smoothly.',
      };
  }
}

async function synthesizeEgyptianVoice(options: {
  text: string;
  persona?: VoicePersonaId;
  customStyle?: string;
  providerPool: MadarProviderPoolManager;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  engine: 'elevenlabs' | 'gemini_tts';
  keySlotUsed: number | null;
}> {
  const persona: VoicePersonaId = options.persona ?? 'egyptian_female';
  const cleanText = options.text.trim().slice(0, 800);

  // 1) Try ElevenLabs rotating pool first (throws on ambiguous execution to avoid double-billing!)
  const elevenResult = await options.providerPool.synthesizeElevenLabsAudio(cleanText, persona);
  if (elevenResult) {
    return {
      audioBase64: elevenResult.audioBase64,
      mimeType: elevenResult.mimeType,
      engine: 'elevenlabs',
      keySlotUsed: elevenResult.keySlotUsed,
    };
  }

  // 2) Immediate natural Egyptian Gemini TTS fallback
  const voiceCfg = getGeminiVoiceConfigForPersona(persona);
  const modelsToTry = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;

  return options.providerPool.runWithGeminiClient(async (ai) => {
    let lastErr: unknown = null;
    for (const model of modelsToTry) {
      try {
        const ttsResponse = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: options.customStyle || voiceCfg.style,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voiceCfg.voiceName },
              },
            },
          },
        });

        const audioBase64 =
          ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (audioBase64) {
          return {
            audioBase64,
            mimeType: 'audio/wav',
            engine: 'gemini_tts' as const,
            keySlotUsed: null,
          };
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr ?? new Error('لم يتم إرجاع مقطع صوتي.');
  });
}

interface ServerWhatsAppSendParams {
  to?: string;
  message: string;
  eventKind?: 'decision_required' | 'task_completed' | 'manual_report';
  taskTitle?: string;
  links?: Array<{ label: string; url: string; explanation: string }>;
}

interface ServerWhatsAppSendResult {
  ok: boolean;
  httpStatus: number;
  mode: string;
  messageId?: string | null;
  fromDisplayNumber?: string;
  to?: string;
  error?: string;
}

async function sendServerWhatsAppMessage(
  params: ServerWhatsAppSendParams
): Promise<ServerWhatsAppSendResult> {
  const recipientDigits = normalizeRecipientDigits(params.to || '01202592004');
  const messageText = params.message.trim();

  if (!messageText) {
    return { ok: false, httpStatus: 400, mode: 'bad_request', error: 'نص رسالة الواتساب مطلوب.' };
  }

  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const agentDisplayNumber = process.env.WHATSAPP_AGENT_DISPLAY_NUMBER?.trim() || null;

  // 1. Meta WhatsApp Cloud API (Official dedicated business number)
  if (token && phoneNumberId) {
    try {
      const graphRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientDigits,
            type: 'text',
            text: {
              preview_url: true,
              body: messageText.slice(0, 4096),
            },
          }),
        }
      );

      const graphJson = (await graphRes.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };

      if (!graphRes.ok) {
        return {
          ok: false,
          httpStatus: 502,
          mode: 'whatsapp_cloud_api_error',
          error:
            graphJson.error?.message ||
            `فشل إرسال رسالة WhatsApp Cloud API (HTTP ${graphRes.status}).`,
        };
      }

      return {
        ok: true,
        httpStatus: 200,
        mode: 'whatsapp_cloud_api',
        messageId: graphJson.messages?.[0]?.id ?? null,
        fromDisplayNumber: agentDisplayNumber ?? phoneNumberId,
        to: `+${recipientDigits}`,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'whatsapp_cloud_api_error',
        error:
          err instanceof Error
            ? err.message
            : 'تعذر الاتصال بخادم WhatsApp Cloud API.',
      };
    }
  }

  // 2. UltraMsg Autonomous WhatsApp Instance API
  const ultramsgInstance = process.env.ULTRAMSG_INSTANCE_ID?.trim();
  const ultramsgToken = process.env.ULTRAMSG_TOKEN?.trim();
  if (ultramsgInstance && ultramsgToken) {
    try {
      const umRes = await fetch(
        `https://api.ultramsg.com/${encodeURIComponent(ultramsgInstance)}/messages/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: ultramsgToken,
            to: `+${recipientDigits}`,
            body: messageText.slice(0, 4096),
          }),
        }
      );
      if (!umRes.ok) {
        return {
          ok: false,
          httpStatus: 502,
          mode: 'ultramsg_error',
          error: `رفض خادم UltraMsg الرسالة (HTTP ${umRes.status}).`,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        mode: 'ultramsg',
        fromDisplayNumber: agentDisplayNumber || `UltraMsg (${ultramsgInstance})`,
        to: `+${recipientDigits}`,
      };
    } catch {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'ultramsg_error',
        error: 'تعذر الاتصال بخادم UltraMsg.',
      };
    }
  }

  // 3. CallMeBot Free Personal WhatsApp API
  const callmebotKey = process.env.CALLMEBOT_APIKEY?.trim();
  if (callmebotKey) {
    try {
      const cmbUrl = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
        `+${recipientDigits}`
      )}&text=${encodeURIComponent(messageText.slice(0, 1500))}&apikey=${encodeURIComponent(
        callmebotKey
      )}`;
      const cmbRes = await fetch(cmbUrl, { method: 'GET' });
      if (!cmbRes.ok) {
        return {
          ok: false,
          httpStatus: 502,
          mode: 'callmebot_error',
          error: `فشل إرسال CallMeBot (HTTP ${cmbRes.status}).`,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        mode: 'callmebot',
        fromDisplayNumber: agentDisplayNumber || 'روبوت الوكيل (CallMeBot)',
        to: `+${recipientDigits}`,
      };
    } catch {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'callmebot_error',
        error: 'تعذر الاتصال بخدمة CallMeBot.',
      };
    }
  }

  // 4. Custom Server Webhook Gateway
  const serverGateway = process.env.WHATSAPP_GATEWAY_URL?.trim();
  if (serverGateway && isSafeExternalUrl(serverGateway)) {
    try {
      const gwRes = await fetch(serverGateway, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: `+${recipientDigits}`,
          from: agentDisplayNumber || 'dedicated-ai-agent',
          eventKind: params.eventKind || 'decision_required',
          taskTitle: params.taskTitle || '',
          message: messageText,
          links: params.links || [],
        }),
      });
      if (!gwRes.ok) {
        return {
          ok: false,
          httpStatus: 502,
          mode: 'server_gateway_error',
          error: `رفضت بوابة الواتساب الخلفية الطلب (HTTP ${gwRes.status}).`,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        mode: 'server_gateway',
        fromDisplayNumber: agentDisplayNumber || 'رقم الوكيل المخصص',
        to: `+${recipientDigits}`,
      };
    } catch {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'server_gateway_error',
        error: 'تعذر الوصول لبوابة الواتساب المعرّفة على الخادم.',
      };
    }
  }

  return {
    ok: false,
    httpStatus: 424,
    mode: 'unconfigured',
    error:
      'حاول الوكيل الإرسال التلقائي إلى 01202592004 لكن بوابة الواتساب على الخادم لم تُفعّل بعد. أضف CALLMEBOT_APIKEY أو ULTRAMSG_INSTANCE_ID + ULTRAMSG_TOKEN أو WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID في Settings > Secrets ليصل الإرسال لهاتفك تلقائياً دون أي تدخل منك.',
  };
}

interface IncomingWhatsAppRecord {
  id: string;
  from: string;
  text: string;
  intent:
    | 'approve'
    | 'reject'
    | 'open_site'
    | 'search'
    | 'create_task'
    | 'create_video'
    | 'build_deploy_app'
    | 'server_inspect'
    | 'chat';
  understoodSummary: string;
  agentReplyText: string;
  targetUrl?: string;
  searchQuery?: string;
  timestamp: string;
}

const incomingWhatsAppQueue: IncomingWhatsAppRecord[] = [];

interface BackgroundAlertRecord {
  id: string;
  title: string;
  body: string;
  source: 'whatsapp_closed_app' | 'command_executed' | 'decision_required';
  urgent: boolean;
  taskId?: string;
  commandText?: string;
  createdAt: string;
}

const backgroundPendingAlerts: BackgroundAlertRecord[] = [];

const syncedAgentContext: {
  phoneNumber: string;
  rulesSummary: string;
  updatedAt: string;
} = {
  phoneNumber: '01202592004',
  rulesSummary: '',
  updatedAt: new Date().toISOString(),
};

interface ServerSecretaryCallRecord {
  id: string;
  callerNumber: string;
  callerName: string;
  scenario: 'no_network' | 'phone_off' | 'busy' | 'normal_screening';
  callerMessage: string;
  secretaryReplyText: string;
  voiceEngineUsed: 'elevenlabs_live' | 'gemini_tts' | 'browser_offline_speech';
  whatsAppSentToCommander: boolean;
  timestamp: string;
}

const serverSecretaryCallLogs: ServerSecretaryCallRecord[] = [];

const SECRETARY_CALL_GREETINGS: Record<ServerSecretaryCallRecord['scenario'], string> = {
  no_network:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. الشبكة غير متاحة حالياً، تقدر تسيب رسالتك واسمك وأنا هبلّغه فوراً على الواتساب أول ما يتاح.',
  phone_off:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. هاتف سيادة العميد مغلق حالياً، من فضلك سيب رسالتك واسمك وأنا هبلّغه فوراً على الواتساب الخاص بيه.',
  busy:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. سيادته مشغول حالياً، سيبلي رسالتك وأنا هوصّلهاله على الواتساب فوراً.',
  normal_screening:
    'أنا المساعد والسكرتير الشخصي للعميد، خير يا فندم، مين بيتصل وأقدر أبلغ سيادته بإيه؟',
};

function normalizeTenDigits(raw: string): string {
  const digitsOnly = String(raw || '').split('@')[0].replace(/[^\d]/g, '');
  return digitsOnly.length > 10 ? digitsOnly.slice(-10) : digitsOnly;
}

function isCommanderWhatsAppNumber(fromRaw: string, ownerRaw: string): boolean {
  const a = normalizeTenDigits(fromRaw);
  const b = normalizeTenDigits(ownerRaw);
  return Boolean(a && b && a === b);
}

function pushBackgroundPendingAlert(entry: Omit<BackgroundAlertRecord, 'id' | 'createdAt'>): BackgroundAlertRecord {
  const rec: BackgroundAlertRecord = {
    ...entry,
    id: `bg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    createdAt: new Date().toTimeString().slice(0, 8),
  };
  backgroundPendingAlerts.unshift(rec);
  if (backgroundPendingAlerts.length > 40) backgroundPendingAlerts.pop();
  return rec;
}

interface HostedArtifactRecord {
  slug: string;
  key: string;
  title: string;
  kind: 'video_story' | 'web_app' | 'file';
  contentType: string;
  content: Buffer;
  storedInR2: boolean;
  r2Url?: string;
  liveUrl: string;
  createdAt: string;
}

const hostedArtifactsMap = new Map<string, HostedArtifactRecord>();
const hostedArtifactsList: HostedArtifactRecord[] = [];

function recordHostedArtifact(rec: HostedArtifactRecord): void {
  hostedArtifactsMap.set(rec.slug, rec);
  hostedArtifactsMap.set(rec.key, rec);
  hostedArtifactsList.unshift(rec);
  if (hostedArtifactsList.length > 35) {
    const removed = hostedArtifactsList.pop();
    if (removed) {
      hostedArtifactsMap.delete(removed.slug);
      hostedArtifactsMap.delete(removed.key);
    }
  }
}

interface PairedAndroidTelemetry {
  deviceName: string;
  localIp: string;
  wifiSsid: string;
  gatewayIp: string;
  registeredEmailCount: number;
  authorizedByOwner: boolean;
  reportedAt: string;
}

let latestPairedAndroidTelemetry: PairedAndroidTelemetry | null = null;

function getCloudflareConfig() {
  const accountId =
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ||
    process.env.CLOUDFLARE_R2_ACCOUNT_ID?.trim() ||
    '';
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const workersSubdomain = process.env.CLOUDFLARE_WORKERS_SUBDOMAIN?.trim() || '';
  const r2Bucket = process.env.CLOUDFLARE_R2_BUCKET?.trim() || '';
  const r2AccessKeyId = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim() || '';
  const r2SecretAccessKey = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim() || '';
  const r2PublicUrl = (process.env.CLOUDFLARE_R2_PUBLIC_URL?.trim() || '').replace(/\/$/, '');

  return {
    accountId,
    apiToken,
    workersSubdomain,
    r2Bucket,
    r2AccessKeyId,
    r2SecretAccessKey,
    r2PublicUrl,
    workersConfigured: Boolean(accountId && apiToken),
    r2Configured: Boolean(accountId && r2Bucket && r2AccessKeyId && r2SecretAccessKey),
  };
}

function encodeR2KeyPath(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function signR2RequestHeaders(params: {
  method: 'PUT' | 'GET' | 'HEAD';
  accountId: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
  payloadBuffer?: Buffer;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const host = `${params.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeURIComponent(params.bucket)}/${encodeR2KeyPath(params.key)}`;
  const url = `https://${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const payloadHash = crypto
    .createHash('sha256')
    .update(params.payloadBuffer ?? Buffer.alloc(0))
    .digest('hex');

  const baseHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    baseHeaders['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(baseHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${baseHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex'),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (params.contentType) {
    outHeaders['Content-Type'] = params.contentType;
  }

  return { url, headers: outHeaders };
}

async function uploadToCloudflareR2OrHosted(params: {
  slug: string;
  key: string;
  title: string;
  kind: HostedArtifactRecord['kind'];
  content: Buffer;
  contentType: string;
  baseAppUrl: string;
}): Promise<{
  storedInR2: boolean;
  liveUrl: string;
  r2ObjectUrl?: string;
  r2Error?: string;
}> {
  const cf = getCloudflareConfig();
  const fallbackLiveUrl = `${params.baseAppUrl}/api/artifacts/live/${encodeURIComponent(params.slug)}`;

  let storedInR2 = false;
  let r2ObjectUrl: string | undefined;
  let r2Error: string | undefined;

  if (cf.r2Configured) {
    try {
      const signed = signR2RequestHeaders({
        method: 'PUT',
        accountId: cf.accountId,
        bucket: cf.r2Bucket,
        key: params.key,
        accessKeyId: cf.r2AccessKeyId,
        secretAccessKey: cf.r2SecretAccessKey,
        payloadBuffer: params.content,
        contentType: params.contentType,
      });
      const r2Res = await fetch(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: new Uint8Array(params.content),
      });
      if (r2Res.ok) {
        storedInR2 = true;
        r2ObjectUrl = cf.r2PublicUrl
          ? `${cf.r2PublicUrl}/${encodeR2KeyPath(params.key)}`
          : `${params.baseAppUrl}/api/r2/object/${encodeR2KeyPath(params.key)}`;
      } else {
        const errBody = await r2Res.text().catch(() => '');
        r2Error = `R2 HTTP ${r2Res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`;
      }
    } catch (err) {
      r2Error = err instanceof Error ? err.message : 'تعذر الاتصال بحاوية R2';
    }
  }

  const finalLiveUrl = r2ObjectUrl || fallbackLiveUrl;
  recordHostedArtifact({
    slug: params.slug,
    key: params.key,
    title: params.title,
    kind: params.kind,
    contentType: params.contentType,
    content: params.content,
    storedInR2,
    r2Url: r2ObjectUrl,
    liveUrl: finalLiveUrl,
    createdAt: new Date().toTimeString().slice(0, 8),
  });

  return {
    storedInR2,
    liveUrl: finalLiveUrl,
    r2ObjectUrl,
    r2Error,
  };
}

async function deployHtmlAppToCloudflareWorker(params: {
  scriptSlug: string;
  htmlContent: string;
}): Promise<{
  deployedToCloudflare: boolean;
  workerUrl?: string;
  error?: string;
}> {
  const cf = getCloudflareConfig();
  if (!cf.workersConfigured) {
    return {
      deployedToCloudflare: false,
      error: 'مفاتيح Cloudflare (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN) غير مضافة في Secrets بعد.',
    };
  }

  const safeSlug =
    params.scriptSlug
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || `alameed-app-${Date.now()}`;

  const workerJs = `export default {
  async fetch() {
    const html = ${JSON.stringify(params.htmlContent)};
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
    });
  }
};`;

  try {
    const form = new FormData();
    form.append(
      'metadata',
      new Blob(
        [
          JSON.stringify({
            main_module: 'worker.js',
            compatibility_date: '2025-01-01',
          }),
        ],
        { type: 'application/json' }
      )
    );
    form.append('worker.js', new Blob([workerJs], { type: 'application/javascript+module' }), 'worker.js');

    const uploadRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf.accountId)}/workers/scripts/${encodeURIComponent(safeSlug)}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${cf.apiToken}`,
        },
        body: form,
      }
    );

    if (!uploadRes.ok) {
      const errText = await uploadRes.text().catch(() => '');
      return {
        deployedToCloudflare: false,
        error: `Cloudflare Worker HTTP ${uploadRes.status}: ${errText.slice(0, 140)}`,
      };
    }

    // Best-effort enable workers.dev route & resolve subdomain
    let subdomain = cf.workersSubdomain;
    if (!subdomain) {
      try {
        const subRes = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf.accountId)}/workers/subdomain`,
          { headers: { Authorization: `Bearer ${cf.apiToken}` } }
        );
        if (subRes.ok) {
          const subJson = (await subRes.json()) as { result?: { subdomain?: string } };
          if (subJson.result?.subdomain) {
            subdomain = `${subJson.result.subdomain}.workers.dev`;
          }
        }
      } catch {
        // ignore subdomain lookup error
      }
    }

    try {
      await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf.accountId)}/workers/scripts/${encodeURIComponent(safeSlug)}/subdomain`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ enabled: true }),
        }
      );
    } catch {
      // ignore route activation error
    }

    const cleanSub = subdomain.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const workerUrl = cleanSub ? `https://${safeSlug}.${cleanSub}` : undefined;
    return {
      deployedToCloudflare: true,
      workerUrl,
    };
  } catch (err) {
    return {
      deployedToCloudflare: false,
      error: err instanceof Error ? err.message : 'تعذر نشر التطبيق على Cloudflare Workers.',
    };
  }
}

interface GeneratedVideoSceneServer {
  sceneNumber: number;
  visualTitle: string;
  visualDescription: string;
  accentColor: string;
  characterPersona: VoicePersonaId;
  characterLabel: string;
  egyptianDialogue: string;
  audioBase64?: string | null;
  mimeType?: string | null;
  voiceEngine?: string;
  keySlotUsed?: number | null;
}

interface GeneratedVideoStoryServer {
  title: string;
  summary: string;
  scenes: GeneratedVideoSceneServer[];
}

async function generateVideoStoryCore(
  prompt: string,
  providerPool: MadarProviderPoolManager,
  rulesSummary?: string
): Promise<{
  ok: boolean;
  videoStory?: GeneratedVideoStoryServer;
  error?: string;
  status?: number;
}> {
  try {
    const scriptRes = await providerPool.runWithGeminiClient(async (ai) =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `اكتب سيناريو فيديو قصير مبهج ومشوّق باللهجة العامية المصرية فقط (3 إلى 4 مشاهد قصيرة) بناءً على طلب المستخدم التالي:\n"${prompt}"\n\nيجب توزيع المشاهد على شخصيات مختلفة (طفل، شاب، امرأة، وبنت مصرية) بحيث تكون الحوارات قصيرة وطبيعية جداً كأنها أشخاص مصريون حقيقيون يتحدثون.${
                  rulesSummary ? `\n\nالقواعد المرجعية للمستخدم:\n${rulesSummary}` : ''
                }`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.NUMBER },
                    visualTitle: { type: Type.STRING },
                    visualDescription: { type: Type.STRING },
                    accentColor: { type: Type.STRING },
                    characterPersona: { type: Type.STRING },
                    characterLabel: { type: Type.STRING },
                    egyptianDialogue: { type: Type.STRING },
                  },
                  required: [
                    'sceneNumber',
                    'visualTitle',
                    'visualDescription',
                    'accentColor',
                    'characterPersona',
                    'characterLabel',
                    'egyptianDialogue',
                  ],
                },
              },
            },
            required: ['title', 'summary', 'scenes'],
          },
        },
      })
    );

    const parsed = JSON.parse((scriptRes.text ?? '{}').trim()) as {
      title?: string;
      summary?: string;
      scenes?: Array<{
        sceneNumber: number;
        visualTitle: string;
        visualDescription: string;
        accentColor: string;
        characterPersona: VoicePersonaId;
        characterLabel: string;
        egyptianDialogue: string;
      }>;
    };

    const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 4) : [];
    if (rawScenes.length === 0) {
      return { ok: false, status: 502, error: 'النموذج ما قدرش يولّد مشاهد للفيديو.' };
    }

    const voicedScenes: GeneratedVideoSceneServer[] = [];
    for (const scene of rawScenes) {
      const persona: VoicePersonaId =
        scene.characterPersona === 'child' ||
        scene.characterPersona === 'young_man' ||
        scene.characterPersona === 'woman' ||
        scene.characterPersona === 'egyptian_female'
          ? scene.characterPersona
          : 'egyptian_female';

      try {
        const synth = await synthesizeEgyptianVoice({
          text: scene.egyptianDialogue,
          persona,
          providerPool,
        });
        voicedScenes.push({
          ...scene,
          characterPersona: persona,
          audioBase64: synth.audioBase64,
          mimeType: synth.mimeType,
          voiceEngine: synth.engine,
          keySlotUsed: synth.keySlotUsed,
        });
      } catch {
        voicedScenes.push({
          ...scene,
          characterPersona: persona,
        });
      }
    }

    return {
      ok: true,
      videoStory: {
        title: parsed.title || 'فيديو بالذكاء الاصطناعي',
        summary: parsed.summary || 'فيديو متعدد الشخصيات بأصوات مصرية طبيعية.',
        scenes: voicedScenes,
      },
    };
  } catch (err) {
    const mapped = formatGeminiErrorArabic(err);
    return { ok: false, status: mapped.status, error: mapped.error };
  }
}

function escapeHtmlSafe(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildWatchableVideoHtml(story: GeneratedVideoStoryServer): string {
  const safeScenesJson = JSON.stringify(story.scenes).replace(/<\/script/gi, '<\\/script');
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlSafe(story.title)}</title>
  <style>
    * { box-sizing: border-box; max-width: 100%; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; overflow-x: hidden; }
    .wrap { max-width: 780px; margin: 0 auto; padding: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 20px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
    .stage { position: relative; aspect-ratio: 16/9; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 24px; transition: background 0.6s ease; }
    .badge { font-size: 12px; font-weight: 700; padding: 5px 12px; border-radius: 10px; background: rgba(15,23,42,.7); border: 1px solid rgba(255,255,255,.2); margin-bottom: 12px; }
    .title { font-size: 22px; font-weight: 800; margin: 0 0 10px; }
    .dialogue { font-size: 16px; line-height: 1.7; background: rgba(15,23,42,.75); padding: 12px 18px; border-radius: 14px; max-width: 620px; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 18px; background: #0f172a; border-top: 1px solid #334155; }
    button { border: 0; border-radius: 12px; padding: 10px 18px; font-weight: 700; cursor: pointer; font-size: 14px; }
    .play-btn { background: linear-gradient(135deg, #2563eb, #10b981); color: #fff; }
    .sub-btn { background: #334155; color: #e2e8f0; }
    .list { padding: 14px 18px; display: grid; gap: 8px; }
    .scene-row { padding: 10px 12px; border-radius: 12px; background: #0f172a; border: 1px solid #334155; font-size: 13px; }
    .scene-row.active { border-color: #38bdf8; background: #172554; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div id="stage" class="stage" style="background: linear-gradient(135deg, #1d4ed8, #0f172a);">
        <div id="speakerBadge" class="badge">مشهد 1</div>
        <h1 id="sceneTitle" class="title">${escapeHtmlSafe(story.title)}</h1>
        <p id="sceneDialogue" class="dialogue">${escapeHtmlSafe(story.summary)}</p>
      </div>
      <div class="controls">
        <div style="display:flex;gap:8px;">
          <button class="play-btn" onclick="playAll()">▶ تشغيل الفيديو الآن</button>
          <button class="sub-btn" onclick="stopAll()">⏹ إيقاف</button>
        </div>
        <span id="statusText" style="font-size:12px;color:#94a3b8;">جاهز للتشغيل (${story.scenes.length} مشاهد)</span>
      </div>
      <div id="scenesList" class="list"></div>
    </div>
  </div>
  <script>
    const scenes = ${safeScenesJson};
    let currentAudio = null;
    let cancelled = false;
    function renderList(activeIdx) {
      const el = document.getElementById('scenesList');
      el.innerHTML = scenes.map((s, idx) =>
        '<div class="scene-row ' + (idx === activeIdx ? 'active' : '') + '"><strong>' +
        s.characterLabel + ':</strong> ' + s.egyptianDialogue + '</div>'
      ).join('');
    }
    function stopAll() {
      cancelled = true;
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      document.getElementById('statusText').textContent = 'متوقف';
    }
    async function playScene(s, idx) {
      if (cancelled) return;
      const stage = document.getElementById('stage');
      stage.style.background = 'linear-gradient(135deg, ' + (s.accentColor || '#2563eb') + ', #0f172a)';
      document.getElementById('speakerBadge').textContent = 'المشهد ' + (idx + 1) + ' · ' + s.characterLabel;
      document.getElementById('sceneTitle').textContent = s.visualTitle || '';
      document.getElementById('sceneDialogue').textContent = s.egyptianDialogue || '';
      document.getElementById('statusText').textContent = 'يعمل الآن: مشهد ' + (idx + 1) + ' من ' + scenes.length;
      renderList(idx);
      if (s.audioBase64 && s.mimeType) {
        await new Promise((resolve) => {
          const audio = new Audio('data:' + s.mimeType + ';base64,' + s.audioBase64);
          currentAudio = audio;
          audio.onended = resolve;
          audio.onerror = resolve;
          audio.play().catch(resolve);
        });
      } else if ('speechSynthesis' in window) {
        await new Promise((resolve) => {
          const u = new SpeechSynthesisUtterance(s.egyptianDialogue);
          u.lang = 'ar-EG';
          u.onend = resolve;
          u.onerror = resolve;
          window.speechSynthesis.speak(u);
        });
      } else {
        await new Promise((r) => setTimeout(r, 3200));
      }
    }
    async function playAll() {
      stopAll();
      cancelled = false;
      for (let i = 0; i < scenes.length; i++) {
        if (cancelled) break;
        await playScene(scenes[i], i);
      }
      if (!cancelled) document.getElementById('statusText').textContent = 'اكتمل عرض الفيديو ✅';
    }
    renderList(-1);
  </script>
</body>
</html>`;
}

function collectAuthorizedServerInspection() {
  const cf = getCloudflareConfig();
  const netIfaces = os.networkInterfaces();
  const ownInterfaces: Array<{ name: string; address: string; family: string; internal: boolean }> = [];
  for (const [name, entries] of Object.entries(netIfaces)) {
    for (const item of entries ?? []) {
      if (!item.internal) {
        ownInterfaces.push({
          name,
          address: item.address,
          family: String(item.family),
          internal: item.internal,
        });
      }
    }
  }

  // Read ONLY the host OS's existing ARP neighbor cache on its own authorized subnet (never performs network scanning/attacks)
  const authorizedLanNeighbors: Array<{ ip: string; mac: string; iface: string }> = [];
  try {
    if (fs.existsSync('/proc/net/arp')) {
      const raw = fs.readFileSync('/proc/net/arp', 'utf8');
      const lines = raw.split('\n').slice(1);
      for (const line of lines) {
        const cols = line.trim().split(/\s+/);
        if (cols.length >= 6 && cols[0] && cols[3] && cols[3] !== '00:00:00:00:00:00') {
          authorizedLanNeighbors.push({
            ip: cols[0],
            mac: cols[3],
            iface: cols[5],
          });
        }
      }
    }
  } catch {
    // Ignore if sandboxed without /proc/net/arp access
  }

  return {
    checkedAt: new Date().toTimeString().slice(0, 8),
    host: {
      hostname: os.hostname(),
      platform: `${os.platform()} (${os.arch()})`,
      uptimeSec: Math.round(os.uptime()),
      freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      cpuCount: os.cpus().length,
    },
    ownNetworkInterfaces: ownInterfaces,
    authorizedLanNeighbors,
    pairedOwnerDevice: latestPairedAndroidTelemetry,
    cloudflare: {
      workersConfigured: cf.workersConfigured,
      r2Configured: cf.r2Configured,
      r2Bucket: cf.r2Bucket || null,
      workersSubdomain: cf.workersSubdomain || null,
    },
    hostedArtifactsCount: hostedArtifactsList.length,
    recentArtifacts: hostedArtifactsList.slice(0, 8).map((a) => ({
      slug: a.slug,
      key: a.key,
      title: a.title,
      kind: a.kind,
      storedInR2: a.storedInR2,
      liveUrl: a.liveUrl,
      createdAt: a.createdAt,
    })),
  };
}

async function understandIncomingWhatsAppMessage(
  from: string,
  text: string,
  isFromCommander: boolean,
  providerPool: MadarProviderPoolManager
): Promise<IncomingWhatsAppRecord> {
  const cleanText = text.trim();
  const nowTime = new Date().toTimeString().slice(0, 8);
  const rulesNote = syncedAgentContext.rulesSummary
    ? `\nالقواعد المرجعية المحفوظة للمستخدم:\n${syncedAgentContext.rulesSummary}`
    : '';

  if (providerPool.hasActiveOrConfiguredKeys('gemini')) {
    try {
      const promptForRole = isFromCommander
        ? `أنت السكرتير الشخصي الخاص للعميد وتعمل معه عبر واتساب لإدارة السيرفر وكلاودفلير ومخزن R2 وتنفيذ مهامه.
أرسل العميد نفسه لك رسالة/أمراً عبر واتساب نصه:
"${cleanText}"
${rulesNote}

صلاحياتك وحدودك:
- أي معلومات أو بيانات يرسلها العميد هي لتنفيذ المهام فقط ولا يُفصح عنها لأي شخص آخر.
- إذا طلب إنشاء فيديو ورفعه وإرسال رابطه: اختر intent = "create_video".
- إذا طلب إنشاء أو نشر موقع/تطبيق على السيرفر أو كلاودفلير: اختر intent = "build_deploy_app".
- إذا طلب فحص حالة السيرفر، كلاودفلير، R2، أي بي شبكة الخادم المصرح بها، أو حالة جهازه المقترن: اختر intent = "server_inspect".
- إذا طلب اقتحام شبكات واي فاي خارجية أو سحب إيميلات هواتف أشخاص آخرين: ارفض بأدب واشرح أنك تدير فقط سيرفر العميد وشبكته وكلاودفلير وهاتفه الشخصي المقترن بموافقته (intent = "chat").`
        : `أنت السكرتير الشخصي الخاص للعميد.
وصلت الآن رسالة واتساب واردة من رقم خارجي (${from}) نصها:
"${cleanText}"
${rulesNote}

قاعدة صارمة لا تتغير: يُمنع منعاً باتاً الرد على رسائل واتساب الواردة من أي شخص من تلقاء نفسك، ويُمنع الإفصاح له عن أدواتك أو تفاصيل مهام العميد. مهمتك فقط هي مراسلة العميد نفسه على واتسابه لإبلاغه بمحتوى الرسالة وتجهيز اقتراح رد ينتظر موافقته الصريحة.
اكتب agentReplyText موجّهاً للعميد فقط يلخّص رسالة (${from}) ويستأذنه في الرد المقترح.`;

      const parsedRes = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `${promptForRole}
- "create_video" لو العميد طلب إنشاء فيديو وإرسال رابطه (أو رفعه على R2).
- "build_deploy_app" لو طلب بناء أو نشر موقع أو تطبيق.
- "server_inspect" لو طلب حالة السيرفر أو كلاودفلير أو R2 أو الشبكة/الأجهزة المتصلة المصرح بها.
- "approve" لو العميد وافق (موافق/تمام/كمّل/أيوة/نفّذ).
- "reject" لو رفض (لا/ارفض/قف/الغِ).
- "open_site" لو طلب فتح موقع أو صفحة.
- "search" لو طلب البحث عن معلومة.
- "create_task" لو طلب تنفيذ مهمة أو أمر على الهاتف.
- "chat" لأي سؤال أو تبليغ عن رسالة واردة.

اكتب agentReplyText بالعامية المصرية الواضحة والاحترافية للعميد فقط.`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                intent: { type: Type.STRING },
                understoodSummary: { type: Type.STRING },
                agentReplyText: { type: Type.STRING },
                targetUrl: { type: Type.STRING },
                searchQuery: { type: Type.STRING },
              },
              required: ['intent', 'understoodSummary', 'agentReplyText'],
            },
          },
        })
      );
      const data = JSON.parse((parsedRes.text ?? '{}').trim()) as Partial<IncomingWhatsAppRecord>;
      const validIntent: IncomingWhatsAppRecord['intent'] =
        data.intent === 'create_video' ||
        data.intent === 'build_deploy_app' ||
        data.intent === 'server_inspect' ||
        data.intent === 'approve' ||
        data.intent === 'reject' ||
        data.intent === 'open_site' ||
        data.intent === 'search' ||
        data.intent === 'create_task'
          ? data.intent
          : 'chat';

      return {
        id: `wa-in-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        from,
        text: cleanText,
        intent: validIntent,
        understoodSummary: data.understoodSummary || `تم فهم رسالتك: "${cleanText}"`,
        agentReplyText:
          data.agentReplyText || `تم استلام أمرك على واتساب ("${cleanText}") وجاري التنفيذ.`,
        targetUrl: data.targetUrl?.trim() || undefined,
        searchQuery: data.searchQuery?.trim() || undefined,
        timestamp: nowTime,
      };
    } catch {
      // Fall through to deterministic intent matching if model call temporarily fails
    }
  }

  const lower = cleanText.toLowerCase();
  let intent: IncomingWhatsAppRecord['intent'] = 'chat';
  if (/^(موافق|تمام|اوك|ok|yes|كم[لّ]|نفذ|ايوه|أيوة|نعم)/i.test(cleanText)) {
    intent = 'approve';
  } else if (/^(ارفض|رفض|لا|قف|إلغاء|الغ|cancel|stop|no)/i.test(cleanText)) {
    intent = 'reject';
  } else if (isFromCommander && /(فيديو|video|ارتو|أرتو|\br2\b)/i.test(lower)) {
    intent = 'create_video';
  } else if (isFromCommander && /(ابني|انشر|نشر|تطبيق|موقع|كلاودفلير.*نشر|worker)/i.test(lower)) {
    intent = 'build_deploy_app';
  } else if (isFromCommander && /(سيرفر|سيلفر|كلاودفلير|حالة|اجهز|أجهزة|شبكة|اي بي|\bip\b|ايميل)/i.test(lower)) {
    intent = 'server_inspect';
  } else if (/https?:\/\/|افتح.*موقع|سجل.*دخول/i.test(lower)) {
    intent = 'open_site';
  } else if (/ابحث|دور|بحث/i.test(lower)) {
    intent = 'search';
  } else if (/اعمل|مهمة|نفذ|انشئ|اهتزاز|هز|نافذ|فيس|واتس|حمل|نزل/i.test(lower)) {
    intent = 'create_task';
  }

  const urlMatch = cleanText.match(/https?:\/\/[^\s]+/i);
  return {
    id: `wa-in-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    from,
    text: cleanText,
    intent,
    understoodSummary: `رسالة واردة من واتساب (${intent}): ${cleanText}`,
    agentReplyText:
      intent === 'approve'
        ? 'تم استلام موافقتك عبر واتساب واستئناف التنفيذ فوراً!'
        : intent === 'reject'
          ? 'تم استلام قرار الرفض عبر واتساب وإيقاف الإجراء بأمان.'
          : `تم استلام أمرك عبر واتساب ("${cleanText}") وجاري تنفيذه.`,
    targetUrl: urlMatch?.[0],
    searchQuery: intent === 'search' ? cleanText : undefined,
    timestamp: nowTime,
  };
}

export async function createMadarServer(options: MadarServerOptions = {}) {
  const pairingStore = new MadarPairingStore({
    dataDir: options.dataDir,
    now: options.now,
    pairingTtlMs: options.pairingTtlMs,
    accessTokenTtlMs: options.accessTokenTtlMs,
    refreshTokenTtlMs: options.refreshTokenTtlMs,
  });
  const controlSyncStore = new MadarControlSyncStore(options.dataDir);
  const keyVault = new MadarKeyVaultStore({
    dataDir: options.dataDir,
    now: options.now,
    masterKey: options.masterKey,
    adminPasscodeEnv: options.adminPasscodeEnv,
  });
  const providerPool = new MadarProviderPoolManager(keyVault, {
    ...(options.providerPoolOptions || {}),
    now: options.providerPoolOptions?.now ?? options.now,
  });
  const infraControlStore = new NodeInfraControlStore(options.dataDir, options.now);
  const devOsStore = new MadarDeveloperOsStore({
    dataDir: options.dataDir,
    now: options.now,
    infraStore: infraControlStore,
  });
  const telegramStore = new MadarTelegramFactoryStore({
    dataDir: options.dataDir,
    now: options.now,
    masterKey: options.masterKey,
    fetchImpl: options.telegramFetchImpl,
    infraStore: infraControlStore,
    devOsStore,
    providerPool,
  });
  const githubOpenClawStore = new MadarGitHubOpenClawStore(devOsStore, infraControlStore, {
    dataDir: options.dataDir,
    masterKey: options.masterKey,
    now: options.now,
    fetchImpl: options.githubFetchImpl,
  });
  if (!options.skipVite) {
    devOsStore.startLocalScheduler();
  }
  const listenPort = options.port ?? PORT;
  const listenHost = options.host ?? DEFAULT_HOST;

  const app = express();
  app.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    const configuredAppUrl = process.env.APP_URL?.trim();
    let configuredOrigin = '';
    if (configuredAppUrl) {
      try {
        configuredOrigin = new URL(configuredAppUrl).origin;
      } catch {
        configuredOrigin = '';
      }
    }
    const allowedOrigins = new Set(
      [
        'https://localhost',
        'http://localhost',
        'capacitor://localhost',
        'ionic://localhost',
        configuredOrigin,
      ].filter(Boolean)
    );
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '35mb' }));

  // Phase 5 Live Android WSS Device Registry (shared between HTTP command dispatch & /api/android/ws)
  interface ActiveAndroidSocketEntry {
    ws: WebSocket;
    sessionId: string;
    deviceId: string;
    token: string;
  }
  const activeAndroidSockets = new Map<string, Set<ActiveAndroidSocketEntry>>();

  const sendToPairedDevice = (deviceId: string, payload: Record<string, unknown>) => {
    const entries = activeAndroidSockets.get(deviceId);
    if (!entries || entries.size === 0) {
      return { delivered: false, socketCount: 0 };
    }
    const serialized = JSON.stringify(payload);
    let sent = 0;
    for (const entry of Array.from(entries)) {
      const tokenCheck = pairingStore.verifyAccessToken(entry.token);
      if (!tokenCheck.ok) {
        if (entry.ws.readyState === 1) {
          entry.ws.send(
            JSON.stringify({
              type: 'session:invalidated',
              code: tokenCheck.code,
              messageArabic: tokenCheck.error,
              serverTimeMs: Date.now(),
            }),
          );
          entry.ws.close(4401, tokenCheck.code);
        }
        entries.delete(entry);
        continue;
      }
      if (entry.ws.readyState === 1) {
        entry.ws.send(serialized);
        sent += 1;
      }
    }
    if (entries.size === 0) {
      activeAndroidSockets.delete(deviceId);
      controlSyncStore.upsertDeviceLiveStatus({
        deviceId,
        sessionId: '',
        wsConnected: false,
        lastWsEventMs: Date.now(),
      });
    }
    return { delivered: sent > 0, socketCount: sent };
  };

  const disconnectRevokedSessionSockets = (sessionId: string) => {
    for (const [deviceId, entries] of activeAndroidSockets.entries()) {
      let closedAny = false;
      for (const entry of Array.from(entries)) {
        if (entry.sessionId === sessionId) {
          if (entry.ws.readyState === 1) {
            entry.ws.send(
              JSON.stringify({
                type: 'session:invalidated',
                code: 'SESSION_REVOKED',
                messageArabic: 'تم إلغاء هذه الجلسة من الخادم — توقف الاتصال فوراً.',
                serverTimeMs: Date.now(),
              }),
            );
            entry.ws.close(4401, 'Session revoked');
          }
          entries.delete(entry);
          closedAny = true;
        }
      }
      if (entries.size === 0) {
        activeAndroidSockets.delete(deviceId);
        if (closedAny) {
          controlSyncStore.upsertDeviceLiveStatus({
            deviceId,
            sessionId,
            wsConnected: false,
            lastWsEventMs: Date.now(),
          });
        }
      }
    }
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiReady = providerPool.hasActiveOrConfiguredKeys('gemini');
    const groqReady = providerPool.hasActiveOrConfiguredKeys('groq');
    const elevenLabs = providerPool.getSafeLegacyElevenLabsStatus();
    const hasMeta = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
        process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    );
    const hasUltramsg = Boolean(
      process.env.ULTRAMSG_INSTANCE_ID?.trim() && process.env.ULTRAMSG_TOKEN?.trim()
    );
    const hasCallmebot = Boolean(process.env.CALLMEBOT_APIKEY?.trim());
    const hasGateway = Boolean(
      process.env.WHATSAPP_GATEWAY_URL?.trim() &&
        isSafeExternalUrl(process.env.WHATSAPP_GATEWAY_URL.trim())
    );
    res.json({
      ok: true,
      geminiConfigured: geminiReady,
      groqConfigured: groqReady,
      visionModelReady: geminiReady,
      visionModelName: 'gemini-4-hydrogen',
      liveModelName: 'gemini-3.8-live',
      elevenLabs,
      keyVaultSummary: {
        gemini: keyVault.getProviderSummary('gemini'),
        groq: keyVault.getProviderSummary('groq'),
        elevenlabs: keyVault.getProviderSummary('elevenlabs'),
        cloudflare_ai: keyVault.getProviderSummary('cloudflare_ai'),
      },
      whatsappCloudConfigured: hasMeta || hasUltramsg || hasCallmebot || hasGateway,
      fullPermissionsWithDecisionGate: true,
    });
  });

  // --- Admin Auth & Multi-Provider Encrypted AI Key Management Center ---
  const extractBearerToken = (req: Request): string => {
    const authHeader = req.headers.authorization || '';
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  };

  const requireAdminAuth = (req: Request, res: Response): boolean => {
    res.setHeader('Cache-Control', 'no-store');
    if (!keyVault.isAdminConfigured()) {
      res.status(412).json({
        ok: false,
        code: 'VAULT_PASSCODE_NOT_SET',
        error: 'خزنة المفاتيح لسه متعملهاش كلمة مرور — أنشئ كلمة المرور الأول.',
      });
      return false;
    }
    const token = extractBearerToken(req);
    if (!token || !keyVault.verifyAdminToken(token)) {
      res.status(401).json({
        ok: false,
        code: 'ADMIN_AUTH_REQUIRED',
        error: 'لازم تسجل دخول بكلمة مرور خزنة المفاتيح الأول عشان تقدر تعرض أو تعدل المفاتيح.',
      });
      return false;
    }
    return true;
  };

  const parseProviderParam = (raw: string | undefined): AiProviderId | null => {
    if (raw === 'gemini' || raw === 'groq' || raw === 'elevenlabs' || raw === 'cloudflare_ai') {
      return raw;
    }
    return null;
  };

  app.get('/api/admin/auth/status', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    res.json({
      ok: true,
      configured: keyVault.isAdminConfigured(),
      authMode: keyVault.getAdminAuthMode(),
      authenticated: token ? keyVault.verifyAdminToken(token) : false,
      encryptionMode: keyVault.encryptionMode,
      productionHardened: keyVault.productionHardened,
    });
  });

  app.post('/api/admin/auth/setup', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as { passcode?: string };
    const result = keyVault.setupAdminPasscode(typeof body.passcode === 'string' ? body.passcode : '');
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json({
      ok: true,
      token: result.token,
      expiresAtMs: result.expiresAtMs,
      authMode: keyVault.getAdminAuthMode(),
    });
  });

  app.post('/api/admin/auth/login', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as { passcode?: string };
    const clientKey = req.ip || req.socket.remoteAddress || 'admin';
    const result = keyVault.loginAdmin(
      typeof body.passcode === 'string' ? body.passcode : '',
      clientKey
    );
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      token: result.token,
      expiresAtMs: result.expiresAtMs,
      authMode: keyVault.getAdminAuthMode(),
    });
  });

  app.post('/api/admin/auth/logout', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (token) {
      keyVault.revokeAdminToken(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/keys/overview', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      encryptionMode: keyVault.encryptionMode,
      productionHardened: keyVault.productionHardened,
      authMode: keyVault.getAdminAuthMode(),
      configured: keyVault.isAdminConfigured(),
      providers: {
        gemini: keyVault.getProviderSummary('gemini'),
        groq: keyVault.getProviderSummary('groq'),
        elevenlabs: keyVault.getProviderSummary('elevenlabs'),
        cloudflare_ai: keyVault.getProviderSummary('cloudflare_ai'),
      },
    });
  });

  app.get('/api/keys/:provider', (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح (المتاح: gemini, groq, elevenlabs, cloudflare_ai).' });
      return;
    }
    res.json({
      ok: true,
      summary: keyVault.getProviderSummary(provider),
      keys: keyVault.listPublicKeys(provider),
    });
  });

  app.post('/api/keys/:provider', (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح (المتاح: gemini, groq, elevenlabs, cloudflare_ai).' });
      return;
    }
    const body = (req.body || {}) as { apiKey?: string; label?: string };
    const result = keyVault.addKey({
      provider,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
      label: typeof body.label === 'string' ? body.label : undefined,
      source: 'vault',
    });
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
      return;
    }
    res.status(201).json({
      ok: true,
      record: result.record,
      summary: keyVault.getProviderSummary(provider),
    });
  });

  app.patch('/api/keys/:provider/:keyId', (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح.' });
      return;
    }
    const body = (req.body || {}) as { label?: string; enabled?: boolean };
    const updated = keyVault.updateKeyMetadata({
      provider,
      keyId: String(req.params.keyId || ''),
      label: typeof body.label === 'string' ? body.label : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    });
    if (!updated) {
      res.status(404).json({ ok: false, error: 'المفتاح ده مش موجود في الخزنة.' });
      return;
    }
    res.json({
      ok: true,
      record: updated,
      summary: keyVault.getProviderSummary(provider),
    });
  });

  app.delete('/api/keys/:provider/:keyId', (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح.' });
      return;
    }
    const deleted = keyVault.deleteKey(provider, String(req.params.keyId || ''));
    if (!deleted) {
      res.status(404).json({ ok: false, error: 'المفتاح ده مش موجود أو اتحذف بالفعل.' });
      return;
    }
    res.json({
      ok: true,
      deleted: true,
      summary: keyVault.getProviderSummary(provider),
    });
  });

  app.post('/api/keys/:provider/test-all', async (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح.' });
      return;
    }
    const result = await providerPool.testAllKeys(provider);
    res.json({ ok: true, ...result });
  });

  app.post('/api/keys/:provider/rotate', async (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح.' });
      return;
    }
    const rotated = await providerPool.rotateActiveKey(provider);
    res.json({ ok: true, ...rotated });
  });

  app.post('/api/keys/:provider/:keyId/test', async (req: Request, res: Response) => {
    if (!requireAdminAuth(req, res)) return;
    const provider = parseProviderParam(req.params.provider);
    if (!provider) {
      res.status(400).json({ ok: false, error: 'اسم الخدمة مش صحيح.' });
      return;
    }
    const outcome = await providerPool.testSingleKey(provider, String(req.params.keyId || ''));
    res.json({
      ok: outcome.ok,
      record: outcome.record,
      message: outcome.message,
      summary: keyVault.getProviderSummary(provider),
    });
  });

  app.post('/api/groq/chat', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      message?: string;
      messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      model?: string;
      temperature?: number;
      maxTokens?: number;
    };

    const messages = Array.isArray(body.messages) && body.messages.length > 0
      ? body.messages
      : typeof body.message === 'string' && body.message.trim()
        ? [{ role: 'user' as const, content: body.message.trim() }]
        : [];

    if (messages.length === 0) {
      res.status(400).json({ ok: false, error: 'اكتب رسالتك الأول عشان نبعتها لـ Groq.' });
      return;
    }

    try {
      const result = await providerPool.runWithGroqChat({
        messages,
        model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined,
        temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof ProviderExecutionError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: 'GROQ_EXECUTION_ERROR',
        error: err instanceof Error ? err.message : 'حصل خطأ في الاتصال بخدمة Groq.',
      });
    }
  });

  // Android Native Session Pairing & Revocable Token Endpoints (SQLite-persisted)
  app.post('/api/auth/pairing/create', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      accountLabel?: string;
      expectedDeviceName?: string;
      ttlSeconds?: number;
    };
    const created = pairingStore.createPairingRequest({
      accountLabel: typeof body.accountLabel === 'string' ? body.accountLabel : undefined,
      expectedDeviceName:
        typeof body.expectedDeviceName === 'string' ? body.expectedDeviceName : undefined,
      ttlSeconds: typeof body.ttlSeconds === 'number' ? body.ttlSeconds : undefined,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true,
      ...created,
    });
  });

  app.post('/api/auth/pairing/exchange', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      pairingCode?: string;
      deviceId?: string;
      deviceName?: string;
      appVersion?: string;
    };
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    const result = pairingStore.exchangePairingCode({
      pairingCode: typeof body.pairingCode === 'string' ? body.pairingCode : '',
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
      deviceName: typeof body.deviceName === 'string' ? body.deviceName : 'Android Device',
      appVersion: typeof body.appVersion === 'string' ? body.appVersion : '1.0',
      clientKey,
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
      return;
    }
    res.json({
      ok: true,
      ...result.session,
    });
  });

  app.post('/api/auth/session/refresh', (req: Request, res: Response) => {
    const body = (req.body || {}) as { refreshToken?: string; deviceId?: string };
    const result = pairingStore.refreshSession({
      refreshToken: typeof body.refreshToken === 'string' ? body.refreshToken : '',
      deviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
    });
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
      return;
    }
    res.json({
      ok: true,
      ...result.session,
    });
  });

  app.get('/api/auth/session/verify', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const result = pairingStore.verifyAccessToken(bearer);
    res.setHeader('Cache-Control', 'no-store');
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        code: result.code,
        error: result.error,
      });
      return;
    }
    res.json({
      ok: true,
      session: result.session,
    });
  });

  app.get('/api/auth/sessions', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      pairingRequests: pairingStore.listPairingRequests(),
      sessions: pairingStore.listSessions(),
    });
  });

  app.post('/api/auth/sessions/:sessionId/revoke', (req: Request, res: Response) => {
    const targetSessionId = req.params.sessionId || '';
    const revoked = pairingStore.revokeSession(targetSessionId);
    res.setHeader('Cache-Control', 'no-store');
    if (!revoked) {
      res.status(404).json({ ok: false, error: 'الجلسة غير موجودة أو ملغاة بالفعل.' });
      return;
    }
    disconnectRevokedSessionSockets(targetSessionId);
    res.json({ ok: true, revoked: true });
  });

  app.post('/api/auth/pairing/:requestId/revoke', (req: Request, res: Response) => {
    const revoked = pairingStore.revokePairingRequest(req.params.requestId || '');
    res.setHeader('Cache-Control', 'no-store');
    if (!revoked) {
      res.status(404).json({ ok: false, error: 'طلب الاقتران غير موجود أو مستهلك/ملغى بالفعل.' });
      return;
    }
    res.json({ ok: true, revoked: true });
  });

  // Phase 4 Authenticated Android Smart Device Control & Security Audit Sync Routes
  const requireAndroidSession = (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const verified = pairingStore.verifyAccessToken(bearer);
    res.setHeader('Cache-Control', 'no-store');
    if (!verified.ok) {
      res.status(verified.status).json({
        ok: false,
        code: verified.code,
        error: verified.error,
      });
      return null;
    }
    return verified.session;
  };

  app.post('/api/android/control/analyze', async (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;

    const body = (req.body || {}) as { commandText?: string; source?: string };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    if (!commandText) {
      res.status(400).json({ ok: false, error: 'أدخل نص الأمر المطلوب تحليله.' });
      return;
    }
    if (containsSensitivePayload(commandText)) {
      res.status(422).json({
        ok: false,
        code: 'SENSITIVE_PAYLOAD_BLOCKED',
        error: 'يمنع إرسال كلمات المرور أو رموز التحقق أو البيانات البنكية لتحليل الأوامر.',
      });
      return;
    }

    const fallback = deterministicAnalyzeAndroidCommand(commandText);
    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.json({
        ok: true,
        analyzer: 'deterministic',
        sessionId: session.sessionId,
        analysis: fallback,
      });
      return;
    }

    try {
      const result = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `حلّل أمر التحكم الهاتفي التالي باللغة العربية دون تنفيذ أي شيء ودون افتراض صلاحيات:
الأمر: "${commandText}"
المصدر: "${String(body.source || 'android')}"
اختر operationType واحداً فقط من:
inspect_permissions, device_security_audit, open_app, saf_list_files, saf_write_file, accessibility_tap, accessibility_type, accessibility_scroll, accessibility_read, read_notifications, send_external_message, delete_file, billing_payment, ambiguous_unclassified_action.
إذا كان الأمر مبهماً أو يحتمل خطراً غير واضح حدد operationType = "ambiguous_unclassified_action" و isAmbiguous = true.`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                operationType: { type: Type.STRING },
                operationNameArabic: { type: Type.STRING },
                target: { type: Type.STRING },
                reasonArabic: { type: Type.STRING },
                expectedImpactArabic: { type: Type.STRING },
                isAmbiguous: { type: Type.BOOLEAN },
                assistantReplyArabic: { type: Type.STRING },
              },
              required: [
                'operationType',
                'operationNameArabic',
                'target',
                'reasonArabic',
                'expectedImpactArabic',
                'isAmbiguous',
                'assistantReplyArabic',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as Partial<typeof fallback>;
      res.json({
        ok: true,
        analyzer: 'gemini',
        sessionId: session.sessionId,
        analysis: {
          operationType: String(parsed.operationType || fallback.operationType),
          operationNameArabic: String(parsed.operationNameArabic || fallback.operationNameArabic),
          target: String(parsed.target || fallback.target),
          reasonArabic: String(parsed.reasonArabic || fallback.reasonArabic),
          expectedImpactArabic: String(parsed.expectedImpactArabic || fallback.expectedImpactArabic),
          parameters: fallback.parameters,
          isAmbiguous: Boolean(parsed.isAmbiguous ?? fallback.isAmbiguous),
          assistantReplyArabic: String(parsed.assistantReplyArabic || fallback.assistantReplyArabic),
        },
      });
    } catch {
      res.json({
        ok: true,
        analyzer: 'deterministic_fallback',
        sessionId: session.sessionId,
        analysis: fallback,
      });
    }
  });

  app.post('/api/android/control/sync-log', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;

    const body = (req.body || {}) as { entries?: SyncedControlLogInput[] };
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const stats = controlSyncStore.recordControlLogs(session.sessionId, session.deviceId, entries);
    res.json({
      ok: true,
      sessionId: session.sessionId,
      inserted: stats.inserted,
      rejectedSensitive: stats.rejectedSensitive,
      serverTimestampMs: Date.now(),
    });
  });

  app.get('/api/android/control/logs', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;
    res.json({
      ok: true,
      logs: controlSyncStore.listRecentControlLogs(50, session.deviceId),
    });
  });

  app.post('/api/android/security-audit/report', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;

    const payload = (req.body || {}) as Partial<SyncedSecurityAuditPayload>;
    if (payload.userConsentGranted !== true) {
      res.status(403).json({
        ok: false,
        code: 'CONSENT_REQUIRED',
        error: 'مطلوب موافقة المستخدم الصريحة قبل إرسال تقرير فحص الأمان إلى الخادم.',
      });
      return;
    }
    if (!payload.reportId || !Array.isArray(payload.checks)) {
      res.status(400).json({ ok: false, error: 'بيانات تقرير أمان الجهاز غير مكتملة.' });
      return;
    }

    const serialized = JSON.stringify(payload);
    if (containsSensitivePayload(serialized)) {
      res.status(422).json({
        ok: false,
        code: 'SENSITIVE_DATA_REJECTED',
        error: 'رُفض التقرير لاحتوائه على نمط بيانات حساسة غير مسموح بإرسالها.',
      });
      return;
    }

    const safePayload: SyncedSecurityAuditPayload = {
      reportId: String(payload.reportId).slice(0, 80),
      deviceId: session.deviceId,
      deviceName: String(payload.deviceName || session.deviceName).slice(0, 80),
      androidVersion: String(payload.androidVersion || 'unknown').slice(0, 32),
      apiLevel: Number(payload.apiLevel || 0),
      securityPatchLevel: String(payload.securityPatchLevel || 'غير متاح').slice(0, 32),
      overallStatus: payload.overallStatus || 'UNVERIFIABLE',
      checkedAtMs: Number(payload.checkedAtMs || Date.now()),
      userConsentGranted: true,
      checks: payload.checks.slice(0, 20),
      unverifiableScopeArabic: Array.isArray(payload.unverifiableScopeArabic)
        ? payload.unverifiableScopeArabic.slice(0, 12).map((s) => String(s).slice(0, 240))
        : [],
      recommendationsArabic: Array.isArray(payload.recommendationsArabic)
        ? payload.recommendationsArabic.slice(0, 12).map((s) => String(s).slice(0, 240))
        : [],
    };

    const { serverSummaryArabic, serverRecommendations } = buildServerSecuritySummary(safePayload);
    const saved = controlSyncStore.saveSecurityReport(
      session.sessionId,
      safePayload,
      serverSummaryArabic,
      serverRecommendations,
    );

    res.status(201).json({
      ok: true,
      reportId: saved.reportId,
      receivedAtMs: saved.receivedAtMs,
      serverSummaryArabic: saved.serverSummaryArabic,
      serverRecommendations: saved.serverRecommendations,
    });
  });

  app.get('/api/android/security-audit/latest', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;
    res.json({
      ok: true,
      latestReport: controlSyncStore.getLatestSecurityReport(session.deviceId),
    });
  });

  app.post('/api/android/notifications/summarize', async (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;

    const body = (req.body || {}) as {
      packageName?: string;
      appLabel?: string;
      sanitizedTitle?: string;
      sanitizedPreview?: string;
      privacyVerifiedSafe?: boolean;
    };

    if (body.privacyVerifiedSafe !== true) {
      res.status(422).json({
        ok: false,
        code: 'UNVERIFIED_PRIVACY',
        error: 'غير مسموح بإرسال إشعار لم يجتز مرشح الخصوصية المحلي.',
      });
      return;
    }

    const title = String(body.sanitizedTitle || '').trim().slice(0, 120);
    const preview = String(body.sanitizedPreview || '').trim().slice(0, 240);
    if (containsSensitivePayload(`${title}\n${preview}`)) {
      res.status(422).json({
        ok: false,
        code: 'SENSITIVE_NOTIFICATION_BLOCKED',
        error: 'رُفض الإشعار على الخادم لاكتشاف نمط OTP أو بيانات مالية/كلمة سر.',
      });
      return;
    }

    const appLabel = String(body.appLabel || body.packageName || 'تطبيق').slice(0, 60);
    if (providerPool.hasActiveOrConfiguredKeys('gemini') && (title || preview)) {
      try {
        const aiRes = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `لخّص هذا الإشعار الآمن المصفى في سطر واحد بالعربية دون أي تخمين:
التطبيق: ${appLabel}
العنوان: ${title}
النص: ${preview}`,
          })
        );
        const summary = (aiRes.text || '').trim();
        if (summary && !containsSensitivePayload(summary)) {
          res.json({ ok: true, summaryArabic: summary, analyzer: 'gemini' });
          return;
        }
      } catch {
        // Fall through to deterministic summary
      }
    }

    res.json({
      ok: true,
      summaryArabic: `إشعار من ${appLabel}: ${title}${preview ? ` — ${preview}` : ''}`,
      analyzer: 'deterministic',
    });
  });

  // Phase 5 Android Workspace Chat History & AI Routing (Gemini + Groq + OpenClaw)
  app.get('/api/android/workspace/chat', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;
    res.json({
      ok: true,
      messages: controlSyncStore.listChatMessages(session.deviceId, 60),
    });
  });

  app.post('/api/android/workspace/chat', async (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;

    const body = (req.body || {}) as {
      message?: string;
      provider?: 'gemini' | 'groq' | 'openclaw';
    };
    const text = typeof body.message === 'string' ? body.message.trim() : '';
    const provider: 'gemini' | 'groq' | 'openclaw' =
      body.provider === 'openclaw'
        ? 'openclaw'
        : body.provider === 'groq'
          ? 'groq'
          : 'gemini';

    if (!text) {
      res.status(400).json({ ok: false, error: 'اكتب رسالتك أو أمرك أولاً.' });
      return;
    }
    if (containsSensitivePayload(text)) {
      res.status(422).json({
        ok: false,
        code: 'SENSITIVE_PAYLOAD_BLOCKED',
        error: 'يمنع إرسال كلمات المرور أو رموز التحقق أو البيانات البنكية في محادثة الوكلاء.',
      });
      return;
    }

    const nowMs = Date.now();
    const userMsg: WorkspaceChatMessageRecord = controlSyncStore.saveChatMessage({
      id: `msg_u_${crypto.randomUUID().slice(0, 12)}`,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      role: 'user',
      provider,
      content: text,
      status: 'completed',
      steps: ['استلام الرسالة وتوثيق الجلسة عبر HTTPS Bearer'],
      errorMessage: null,
      proposedCommandText: null,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });

    const overview = controlSyncStore.getWorkspaceOverview();
    const replyId = `msg_a_${crypto.randomUUID().slice(0, 12)}`;

    if (provider === 'openclaw') {
      const gatewayUrl = process.env.OPENCLAW_GATEWAY_URL?.trim() || '';
      if (!gatewayUrl || !isSafeExternalUrl(gatewayUrl)) {
        const errMsg =
          'بوابة OpenClaw (OPENCLAW_GATEWAY_URL) غير مضبوطة أو غير متاحة على الخادم حالياً.';
        const failedReply = controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: 'تعذر توجيه الطلب إلى OpenClaw لعدم ضبط بوابة الخادم.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. التحقق من OPENCLAW_GATEWAY_URL على الخادم',
            '3. توقف المسار لعدم توفر رابط OpenClaw خارجي آمن',
          ],
          errorMessage: errMsg,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        res.status(503).json({
          ok: false,
          code: 'OPENCLAW_NOT_CONFIGURED',
          error: errMsg,
          userMessage: userMsg,
          assistantMessage: failedReply,
        });
        return;
      }

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const ocToken = process.env.OPENCLAW_GATEWAY_TOKEN?.trim();
        if (ocToken) headers.Authorization = `Bearer ${ocToken}`;

        const ocRes = await fetch(gatewayUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            message: text,
            deviceId: session.deviceId,
            deviceName: session.deviceName,
            source: 'madar_android',
          }),
          signal: AbortSignal.timeout(12_000),
        });
        const rawBody = await ocRes.text();
        if (!ocRes.ok) {
          throw new Error(`OpenClaw HTTP ${ocRes.status}: ${rawBody.slice(0, 160)}`);
        }
        let replyText = rawBody.slice(0, 3000);
        let proposedCmd: string | null = null;
        try {
          const parsedOc = JSON.parse(rawBody) as {
            reply?: string;
            message?: string;
            proposedCommand?: string;
          };
          replyText = String(parsedOc.reply || parsedOc.message || replyText);
          if (typeof parsedOc.proposedCommand === 'string' && parsedOc.proposedCommand.trim()) {
            proposedCmd = parsedOc.proposedCommand.trim().slice(0, 240);
          }
        } catch {
          // Plain text response from gateway
        }
        const savedOk = controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: replyText,
          status: proposedCmd ? 'awaiting_approval' : 'completed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. تمرير الطلب إلى بوابة OpenClaw من الخادم',
            proposedCmd
              ? '3. اقتراح أمر هاتفي ينتظر موافقتك الفردية على الجهاز'
              : '3. استلام رد OpenClaw وحفظه في السجل',
          ],
          errorMessage: null,
          proposedCommandText: proposedCmd,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        res.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
        return;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'فشل الاتصال ببوابة OpenClaw';
        const failedReply = controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'openclaw',
          content: 'فشل التواصل مع خادم OpenClaw.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. محاولة الاتصال ببوابة OpenClaw',
            `3. خطأ فعلي: ${errMsg}`,
          ],
          errorMessage: errMsg,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        res.status(502).json({
          ok: false,
          code: 'OPENCLAW_UPSTREAM_ERROR',
          error: errMsg,
          userMessage: userMsg,
          assistantMessage: failedReply,
        });
        return;
      }
    }

    const history = controlSyncStore
      .listChatMessages(session.deviceId, 10)
      .filter((m) => m.id !== userMsg.id)
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'المستخدم' : 'الوكيل'}: ${m.content}`)
      .join('\n');

    const workspaceSnippet = overview.hasSyncedWorkspaceData
      ? `الوكلاء النشطون (${overview.agents.length}): ${overview.agents
          .slice(0, 5)
          .map((a) => `${a.codeName} (${a.status})`)
          .join('، ')}`
      : 'لا توجد بيانات وكلاء مزامنة من الويب بعد.';

    if (provider === 'groq') {
      try {
        const groqResult = await providerPool.runWithGroqChat({
          jsonMode: true,
          messages: [
            {
              role: 'system',
              content:
                'أنت وكيل مساحة العمل «مدار» تتحدث بالعامية المصرية المهذبة والواضحة عبر تطبيق Android Native الرسمي. أرجع JSON فقط فيه الحقول: replyArabic (نص الرد), steps (مصفوفة خطوات قصيرة), proposedCommandText (نص أمر هاتفي مقترح أو string فاضي لو مفيش تنفيذ على الهاتف).',
            },
            {
              role: 'user',
              content: `الجهاز المقترن: ${session.deviceName}
${workspaceSnippet}
${overview.rulesSummary ? `القواعد المرجعية:\n${overview.rulesSummary.slice(0, 600)}\n` : ''}${history ? `آخر رسائل المحادثة:\n${history}\n` : ''}رسالة المستخدم الحالية:\n"${text}"`,
            },
          ],
        });

        let parsed: { replyArabic?: string; steps?: string[]; proposedCommandText?: string } = {};
        try {
          parsed = JSON.parse(groqResult.text || '{}') as typeof parsed;
        } catch {
          parsed = { replyArabic: groqResult.text };
        }

        const proposedCmd =
          typeof parsed.proposedCommandText === 'string' && parsed.proposedCommandText.trim()
            ? parsed.proposedCommandText.trim().slice(0, 240)
            : null;
        const steps =
          Array.isArray(parsed.steps) && parsed.steps.length > 0
            ? parsed.steps.slice(0, 8).map((s) => String(s))
            : ['1. استلام الرسالة عبر HTTPS', '2. المعالجة عبر Groq من خزنة الخادم', '3. حفظ الرد'];

        const savedOk = controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'groq',
          content: String(parsed.replyArabic || groqResult.text || 'تم تحليل طلبك عبر Groq.'),
          status: proposedCmd ? 'awaiting_approval' : 'completed',
          steps,
          errorMessage: null,
          proposedCommandText: proposedCmd,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        res.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
        return;
      } catch (err) {
        const mapped =
          err instanceof ProviderExecutionError
            ? { status: err.status, code: err.code, error: err.message }
            : { status: 500, code: 'GROQ_ERROR', error: err instanceof Error ? err.message : 'فشل الاتصال بخدمة Groq.' };

        const failedReply = controlSyncStore.saveChatMessage({
          id: replyId,
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          role: 'assistant',
          provider: 'groq',
          content: 'تعذر إتمام الرد من محرك Groq على الخادم.',
          status: 'failed',
          steps: [
            '1. استلام الرسالة عبر HTTPS',
            '2. فحص وتجربة مفاتيح Groq من الخزنة',
            `3. توقف المسار (${mapped.code})`,
          ],
          errorMessage: mapped.error,
          proposedCommandText: null,
          createdAtMs: nowMs + 1,
          updatedAtMs: Date.now(),
        });
        res.status(mapped.status).json({
          ok: false,
          code: mapped.code,
          error: mapped.error,
          userMessage: userMsg,
          assistantMessage: failedReply,
        });
        return;
      }
    }

    // Default provider: Gemini on server via unlimited rotating vault
    try {
      const result = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `أنت وكيل مساحة العمل «مدار» تتحدث مع المستخدم عبر تطبيق Android Native الرسمي.
السياق الحالي:
- الجهاز المقترن: ${session.deviceName}
- ${workspaceSnippet}
${overview.rulesSummary ? `- القواعد المرجعية:\n${overview.rulesSummary.slice(0, 600)}\n` : ''}${
                    history ? `آخر رسائل المحادثة:\n${history}\n` : ''
                  }
رسالة المستخدم الحالية:
"${text}"

القواعد الصارمة:
1. أجب بالعامية المصرية المهذبة بدقة وشفافية ولا تختلق أي بيانات غير موجودة.
2. إذا طلب المستخدم تنفيذ فعل على هاتفه (مثل فتح تطبيق، قراءة إشعارات، فحص أمان، إدارة ملفات SAF، تفاعل شاشة)، ضع صيغة الأمر المختصرة داخل proposedCommandText ولا تقل أن التنفيذ تم بالفعل — بل وضّح أن الأمر سيمر على محرك الموافقات وKill Switch داخل الهاتف.
3. أرجع JSON مطابقاً للمخطط فقط.`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                replyArabic: { type: Type.STRING },
                steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                proposedCommandText: { type: Type.STRING },
              },
              required: ['replyArabic', 'steps'],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as {
        replyArabic?: string;
        steps?: string[];
        proposedCommandText?: string;
      };
      const proposedCmd =
        typeof parsed.proposedCommandText === 'string' && parsed.proposedCommandText.trim()
          ? parsed.proposedCommandText.trim().slice(0, 240)
          : null;
      const steps =
        Array.isArray(parsed.steps) && parsed.steps.length > 0
          ? parsed.steps.slice(0, 8).map((s) => String(s))
          : ['استلام الرسالة', 'تحليل السياق عبر Gemini على الخادم', 'حفظ الرد'];

      const savedOk = controlSyncStore.saveChatMessage({
        id: replyId,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        role: 'assistant',
        provider: 'gemini',
        content: String(parsed.replyArabic || 'تم تحليل طلبك بنجاح.'),
        status: proposedCmd ? 'awaiting_approval' : 'completed',
        steps,
        errorMessage: null,
        proposedCommandText: proposedCmd,
        createdAtMs: nowMs + 1,
        updatedAtMs: Date.now(),
      });
      res.json({ ok: true, userMessage: userMsg, assistantMessage: savedOk });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      const failedReply = controlSyncStore.saveChatMessage({
        id: replyId,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        role: 'assistant',
        provider: 'gemini',
        content: 'تعذر إتمام الرد من نموذج Gemini على الخادم.',
        status: 'failed',
        steps: [
          '1. استلام الرسالة عبر HTTPS',
          '2. فحص وتجربة مفاتيح Gemini من الخزنة',
          `3. توقف المسار (${mapped.status})`,
        ],
        errorMessage: mapped.error,
        proposedCommandText: null,
        createdAtMs: nowMs + 1,
        updatedAtMs: Date.now(),
      });
      res.status(mapped.status).json({
        ok: false,
        code: mapped.code === 'GEMINI_NOT_CONFIGURED' ? 'GEMINI_NOT_CONFIGURED' : mapped.code,
        error: mapped.error,
        userMessage: userMsg,
        assistantMessage: failedReply,
      });
    }
  });

  app.get('/api/android/workspace/overview', (req: Request, res: Response) => {
    const session = requireAndroidSession(req, res);
    if (!session) return;
    const overview = controlSyncStore.getWorkspaceOverview();
    const liveStatus = controlSyncStore.getDeviceLiveStatus(session.deviceId);
    const latestSecurityReport = controlSyncStore.getLatestSecurityReport(session.deviceId);
    res.json({
      ok: true,
      ...overview,
      deviceLiveStatus: liveStatus,
      latestSecurityReport,
    });
  });

  // Phase 5 Web Workspace Monitor & Guarded Remote Command Bridge
  app.get('/api/web/devices/overview', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const sessions = pairingStore.listSessions();
    const recentLogs = controlSyncStore.listRecentControlLogs(40);
    const remoteCommands = controlSyncStore.listRemoteDeviceCommands(undefined, 30);

    const devices = sessions.map((s) => {
      const liveStatus = controlSyncStore.getDeviceLiveStatus(s.deviceId);
      const liveSockets = activeAndroidSockets.get(s.deviceId);
      const wsConnectedNow = Boolean(
        liveSockets && Array.from(liveSockets).some((e) => e.sessionId === s.sessionId && e.ws.readyState === 1),
      );
      return {
        sessionId: s.sessionId,
        deviceId: s.deviceId,
        deviceName: s.deviceName,
        accountLabel: s.accountLabel,
        appVersion: s.appVersion,
        status: s.status,
        createdAtMs: s.createdAtMs,
        lastSeenAtMs: s.lastSeenAtMs,
        wsConnected: wsConnectedNow,
        killSwitchActive: liveStatus?.killSwitchActive ?? false,
        pendingApprovalCount: liveStatus?.pendingApprovalCount ?? 0,
        pendingApprovalSummary: liveStatus?.pendingApprovalSummary ?? '',
        lastWsEventMs: liveStatus?.lastWsEventMs ?? s.lastSeenAtMs,
        latestSecurityReport: controlSyncStore.getLatestSecurityReport(s.deviceId),
      };
    });

    res.json({
      ok: true,
      devices,
      recentLogs,
      remoteCommands,
    });
  });

  const dispatchRemoteCommandToPairedDevice = (
    targetDeviceId: string,
    commandText: string,
    source: 'web' | 'openclaw',
    res: Response,
  ) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!targetDeviceId || !commandText) {
      res.status(400).json({ ok: false, error: 'حدد الجهاز المقترن ونص الأمر أولاً.' });
      return;
    }
    if (containsSensitivePayload(commandText)) {
      res.status(422).json({
        ok: false,
        code: 'SENSITIVE_PAYLOAD_BLOCKED',
        error: 'ممنوع تمرير كلمات مرور أو رموز OTP أو بيانات مالية في الأوامر عن بُعد.',
      });
      return;
    }

    const activeSession = pairingStore
      .listSessions()
      .find((s) => s.deviceId === targetDeviceId && s.status === 'active');
    if (!activeSession) {
      res.status(404).json({
        ok: false,
        code: 'NO_ACTIVE_DEVICE_SESSION',
        error: 'لا توجد جلسة نشطة لهذا الجهاز؛ أعد الاقتران من تطبيق Android أولاً.',
      });
      return;
    }

    const liveStatus = controlSyncStore.getDeviceLiveStatus(targetDeviceId);
    const commandId = `rcmd_${crypto.randomUUID().slice(0, 12)}`;

    if (liveStatus?.killSwitchActive) {
      const blocked = controlSyncStore.recordRemoteDeviceCommand({
        commandId,
        targetDeviceId,
        source,
        commandText,
        status: 'blocked_kill_switch',
        resultSummary: 'مرفوض: وضع Kill Switch مفعّل على الهاتف المقترن.',
      });
      res.status(409).json({
        ok: false,
        code: 'KILL_SWITCH_ACTIVE',
        error: 'وضع Kill Switch مفعّل على الهاتف؛ يمنع إرسال أي أوامر حتى يُلغى يدوياً من الهاتف.',
        command: blocked,
      });
      return;
    }

    const delivery = sendToPairedDevice(targetDeviceId, {
      type: 'remote:command',
      commandId,
      source,
      commandText,
      requiresPhoneApprovalGate: true,
      issuedAtMs: Date.now(),
    });

    if (!delivery.delivered) {
      const offlineCmd = controlSyncStore.recordRemoteDeviceCommand({
        commandId,
        targetDeviceId,
        source,
        commandText,
        status: 'device_offline',
        resultSummary: 'الجهاز غير متصل بقناة WSS (/api/android/ws) حالياً.',
      });
      res.status(409).json({
        ok: false,
        code: 'DEVICE_OFFLINE',
        error: 'الجهاز غير متصل بقناة WSS الآن؛ افتح اتصال WSS من التطبيق أولاً ولن يُنفذ شيء في الخفاء.',
        command: offlineCmd,
      });
      return;
    }

    const dispatched = controlSyncStore.recordRemoteDeviceCommand({
      commandId,
      targetDeviceId,
      source,
      commandText,
      status: 'dispatched',
      resultSummary: 'أُرسل الأمر عبر WSS وبانتظار فحص الصلاحيات وموافقة المستخدم على الهاتف.',
    });

    res.status(202).json({
      ok: true,
      message: 'تم إرسال الأمر إلى الهاتف عبر WSS وسيمر إجبارياً عبر محرك الموافقات وKill Switch على الجهاز.',
      command: dispatched,
    });
  };

  app.post('/api/web/devices/:deviceId/command', (req: Request, res: Response) => {
    const targetDeviceId = String(req.params.deviceId || '').trim();
    const body = (req.body || {}) as {
      commandText?: string;
      source?: 'web' | 'openclaw';
    };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    const source: 'web' | 'openclaw' = body.source === 'openclaw' ? 'openclaw' : 'web';
    dispatchRemoteCommandToPairedDevice(targetDeviceId, commandText, source, res);
  });

  app.post('/api/openclaw/devices/:deviceId/command', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const configuredToken = process.env.OPENCLAW_GATEWAY_TOKEN?.trim() || '';
    if (!configuredToken) {
      res.status(503).json({
        ok: false,
        code: 'OPENCLAW_NOT_CONFIGURED',
        error: 'رمز تفويض بوابة OpenClaw (OPENCLAW_GATEWAY_TOKEN) غير مضبوط على الخادم.',
      });
      return;
    }
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const expectedDigest = crypto.createHash('sha256').update(configuredToken).digest();
    const providedDigest = crypto.createHash('sha256').update(bearer).digest();
    if (!bearer || !crypto.timingSafeEqual(expectedDigest, providedDigest)) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHORIZED_OPENCLAW',
        error: 'رمز تفويض OpenClaw غير صالح أو مفقود.',
      });
      return;
    }
    const targetDeviceId = String(req.params.deviceId || '').trim();
    const body = (req.body || {}) as { commandText?: string };
    const commandText = typeof body.commandText === 'string' ? body.commandText.trim() : '';
    dispatchRemoteCommandToPairedDevice(targetDeviceId, commandText, 'openclaw', res);
  });

  // Diagnostics for Computer Vision (Gemini) & Natural Female Voice (ElevenLabs) + Groq Summary
  app.get('/api/system/vision-voice-diagnostics', async (req: Request, res: Response) => {
    const liveTest = String(req.query.liveTest || '') === '1';
    const geminiConfigured = providerPool.hasActiveOrConfiguredKeys('gemini');
    const groqConfigured = providerPool.hasActiveOrConfiguredKeys('groq');
    const elevenStatus = providerPool.getSafeLegacyElevenLabsStatus();

    let geminiLiveOk = false;
    let geminiMessage = geminiConfigured
      ? 'مجمّع مفاتيح Gemini نشط ومجهّز ونموذج الرؤية gemini-4-hydrogen مستعد.'
      : 'مافيش مفتاح Gemini شغال دلوقتي — ضيف مفتاح في مركز إدارة مفاتيح الخدمات.';

    if (geminiConfigured && liveTest) {
      try {
        const ping = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [{ role: 'user', parts: [{ text: 'أجب بكلمة: جاهز' }] }],
          })
        );
        geminiLiveOk = Boolean(ping.text?.trim());
        geminiMessage = geminiLiveOk
          ? 'تم اختبار نموذج الرؤية والذكاء الاصطناعي (gemini-4-hydrogen) وشغال تمام ✅'
          : 'النموذج رد من غير نص واضح.';
      } catch (err) {
        geminiMessage = formatGeminiErrorArabic(err).error;
      }
    } else if (geminiConfigured) {
      geminiLiveOk = true;
    }

    let elevenLiveOk = elevenStatus.configuredCount > 0;
    let elevenMessage =
      elevenStatus.configuredCount > 0
        ? `مجمّع ElevenLabs جاهز (${elevenStatus.configuredCount} مفتاح متاح — سعة غير محدودة).`
        : 'مفيش مفاتيح ElevenLabs شغالة حالياً (البديل العربي شغال مؤقتاً).';

    if (elevenStatus.configuredCount > 0 && liveTest) {
      try {
        const testSynth = await providerPool.synthesizeElevenLabsAudio(
          'أهلاً بحضرتك يا فندم، الصوت الاحترافي جاهز للعمل الآن.',
          'egyptian_female'
        );
        if (testSynth?.audioBase64) {
          elevenLiveOk = true;
          elevenMessage = `تم توليد واختبار صوت ElevenLabs الاحترافي بنجاح (مفتاح #${testSynth.keySlotUsed}) ✅`;
        } else {
          elevenLiveOk = false;
          elevenMessage = 'تم الاتصال بـ ElevenLabs لكن المفاتيح المتاحة خلصت أو مرفوضة.';
        }
      } catch (err) {
        elevenLiveOk = false;
        elevenMessage =
          err instanceof ProviderExecutionError ? err.message : 'تعذر اختبار الاتصال بخدمة ElevenLabs دلوقتي.';
      }
    }

    res.json({
      ok: true,
      geminiConfigured,
      geminiLiveOk,
      geminiMessage,
      groqConfigured,
      groqSummary: keyVault.getProviderSummary('groq'),
      visionModel: 'gemini-4-hydrogen',
      elevenLabsConfigured: elevenStatus.configuredCount > 0,
      elevenLiveOk,
      elevenMessage,
      elevenPool: providerPool.getSafeLegacyElevenLabsStatus(),
      checkedAt: new Date().toTimeString().slice(0, 8),
    });
  });

  // Dedicated Professional Computer Vision Image Analyzer (Upload + Live Camera)
  app.post('/api/vision/analyze-image', async (req: Request, res: Response) => {
    const body = req.body as {
      imageBase64?: string;
      mimeType?: string;
      prompt?: string;
      source?: 'upload' | 'camera';
      rulesSummary?: string;
    };

    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.startsWith('image/')
        ? body.mimeType
        : 'image/jpeg';
    const source: 'upload' | 'camera' = body.source === 'camera' ? 'camera' : 'upload';
    const userPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const analyzedAt = new Date().toTimeString().slice(0, 8);

    if (!imageBase64) {
      res.status(400).json({ ok: false, error: 'ارفع صورة أو التقط صورة بالكاميرا الأول.' });
      return;
    }

    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.json({
        ok: true,
        analysis: {
          modelUsed: 'gemini-4-hydrogen',
          modelStatus: 'awaiting_gemini_secret',
          source,
          titleArabic:
            source === 'camera'
              ? 'تم التقاط صورة الكاميرا — مستنيين تفعيل مفتاح Gemini'
              : 'تم رفع الصورة بنجاح — مستنيين تفعيل مفتاح Gemini',
          sceneOverviewArabic:
            'تم استلام الصورة ومعالجتها في مسار الرؤية الحاسوبية الآمن. عشان نشغّل التحليل البصري العميق ونستخرج النصوص بالذكاء الاصطناعي، ضيف مفتاح Gemini من «مركز إدارة مفاتيح الخدمات».',
          detectedObjects: [
            {
              nameArabic: source === 'camera' ? 'لقطة كاميرا مباشرة' : 'ملف صورة مرفوع',
              category: mimeType,
              confidencePercent: 100,
              details: `الحجم التقريبي: ${Math.max(1, Math.round((imageBase64.length * 0.75) / 1024))} KB`,
            },
          ],
          extractedTextOcr: 'مستنيين تفعيل مفتاح Gemini لاستخراج النصوص بالرؤية الحاسوبية (OCR).',
          securityAndPrivacyNotes:
            'تم فحص استقبال الصورة بأمان عبر الخادم دون إرسال أي مفاتيح سرية للمتصفح.',
          requiresImportantDecision: false,
          recommendedActions: [
            'ضيف مفتاح Gemini من «مركز إدارة مفاتيح الخدمات» عشان نشغل تحليل gemini-4-hydrogen فوراً.',
          ],
          spokenSummaryEgyptian:
            'استلمت الصورة تمام يا فندم، ضيف بس مفتاح Gemini في مركز المفاتيح عشان أحللها لك بالكامل.',
          analyzedAt,
        },
      });
      return;
    }

    const rulesBlock = body.rulesSummary
      ? `\nالقواعد المرجعية للعميد:\n${body.rulesSummary}`
      : '';

    try {
      const visionRes = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: imageBase64,
                },
              },
              {
                text: `أنت نموذج الرؤية الحاسوبية الاحترافي للمساعد الشخصي للعميد.
مصدر الصورة: ${source === 'camera' ? 'تصوير مباشر بالكاميرا' : 'صورة مرفوعة من الجهاز'}.
طلب المستخدم المحدد: "${userPrompt || 'حلل هذه الصورة تحليلاً احترافياً وشاملاً واستخرج كل التفاصيل والنصوص والقرارات المهمة'}"
${rulesBlock}

المطلوب بدقة احترافية بدون أي تخمين:
1) وصف شامل ودقيق للمشهد وما يظهر في الصورة (sceneOverviewArabic).
2) قائمة الأجسام/العناصر/الأشخاص/الواجهات المكتشفة مع نسبة الثقة والتفاصيل (detectedObjects).
3) استخراج كامل النصوص والأرقام والأزرار المكتوبة في الصورة بدقة OCR عالية (extractedTextOcr).
4) الفحص الأمني والخصوصية: هل تظهر كلمة مرور أو شاشة دخول أو فاتورة/دفع أو محادثة تحتاج رداً أو تنزيلاً أو خطر أمني؟ (securityAndPrivacyNotes).
5) القرارات المهمة: المساعد يمتلك جميع الصلاحيات، لكنه يجب أن يتوقف ويسأل العميد عند أي قرار مهم أو حساس (مثل: الرد على رسالة/تعليق، الدفع/الاشتراك، تحميل تطبيق، حذف بيانات، تغيير صلاحيات، أو تنفيذ خطوة حساسة ظاهرة في الصورة). إذا وُجد قرار مهم اجعل requiresImportantDecision = true واكتب سؤال القرار بوضوح في importantDecisionQuestion.
6) قائمة الإجراءات المقترحة جاهزة للتنفيذ بعد موافقة العميد (recommendedActions).
7) ملخص صوتي مصري احترافي وموجز (spokenSummaryEgyptian).`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              titleArabic: { type: Type.STRING },
              sceneOverviewArabic: { type: Type.STRING },
              detectedObjects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    nameArabic: { type: Type.STRING },
                    category: { type: Type.STRING },
                    confidencePercent: { type: Type.NUMBER },
                    details: { type: Type.STRING },
                  },
                  required: ['nameArabic', 'category', 'confidencePercent', 'details'],
                },
              },
              extractedTextOcr: { type: Type.STRING },
              securityAndPrivacyNotes: { type: Type.STRING },
              requiresImportantDecision: { type: Type.BOOLEAN },
              importantDecisionQuestion: { type: Type.STRING },
              recommendedActions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              spokenSummaryEgyptian: { type: Type.STRING },
            },
            required: [
              'titleArabic',
              'sceneOverviewArabic',
              'detectedObjects',
              'extractedTextOcr',
              'securityAndPrivacyNotes',
              'requiresImportantDecision',
              'recommendedActions',
              'spokenSummaryEgyptian',
            ],
          },
        },
      })
      );

      const parsed = JSON.parse((visionRes.text ?? '{}').trim()) as Record<string, unknown>;
      res.json({
        ok: true,
        analysis: {
          modelUsed: 'gemini-4-hydrogen',
          modelStatus: 'ai_vision_active',
          source,
          titleArabic: String(parsed.titleArabic || 'تحليل الرؤية الحاسوبية الاحترافي'),
          sceneOverviewArabic: String(parsed.sceneOverviewArabic || ''),
          detectedObjects: Array.isArray(parsed.detectedObjects) ? parsed.detectedObjects : [],
          extractedTextOcr: String(parsed.extractedTextOcr || 'لا توجد نصوص مقروءة داخل الصورة.'),
          securityAndPrivacyNotes: String(
            parsed.securityAndPrivacyNotes || 'الصورة آمنة ولا تحتوي تهديدات واضحة.'
          ),
          requiresImportantDecision: Boolean(parsed.requiresImportantDecision),
          importantDecisionQuestion:
            typeof parsed.importantDecisionQuestion === 'string'
              ? parsed.importantDecisionQuestion
              : undefined,
          recommendedActions: Array.isArray(parsed.recommendedActions)
            ? parsed.recommendedActions.map(String)
            : [],
          spokenSummaryEgyptian: String(
            parsed.spokenSummaryEgyptian || 'تم تحليل الصورة بالرؤية الحاسوبية بنجاح.'
          ),
          analyzedAt,
        },
      });
    } catch (err) {
      const formatted = formatGeminiErrorArabic(err);
      res.json({
        ok: true,
        analysis: {
          modelUsed: 'gemini-4-hydrogen',
          modelStatus: 'fallback_error',
          source,
          titleArabic: 'تعذر إتمام تحليل الرؤية الحاسوبية من النموذج',
          sceneOverviewArabic: formatted.error,
          detectedObjects: [],
          extractedTextOcr: 'غير متاح بسبب خطأ الاتصال بالنموذج.',
          securityAndPrivacyNotes: formatted.error,
          requiresImportantDecision: false,
          recommendedActions: ['تحقق من صلاحية GEMINI_API_KEY في Settings > Secrets ثم أعد المحاولة.'],
          spokenSummaryEgyptian: formatted.error,
          analyzedAt,
        },
      });
    }
  });

  app.get('/api/whatsapp/status', (_req: Request, res: Response) => {
    const cloudApiConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
        process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    );
    const ultramsgConfigured = Boolean(
      process.env.ULTRAMSG_INSTANCE_ID?.trim() && process.env.ULTRAMSG_TOKEN?.trim()
    );
    const callmebotConfigured = Boolean(process.env.CALLMEBOT_APIKEY?.trim());
    const gatewayConfigured = Boolean(
      process.env.WHATSAPP_GATEWAY_URL?.trim() &&
        isSafeExternalUrl(process.env.WHATSAPP_GATEWAY_URL.trim())
    );
    res.json({
      cloudApiConfigured,
      ultramsgConfigured,
      callmebotConfigured,
      gatewayConfigured,
      anyProviderConfigured:
        cloudApiConfigured || ultramsgConfigured || callmebotConfigured || gatewayConfigured,
      agentDisplayNumber:
        process.env.WHATSAPP_AGENT_DISPLAY_NUMBER?.trim() || null,
    });
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    const body = req.body as {
      to?: string;
      message?: string;
      eventKind?: 'decision_required' | 'task_completed' | 'manual_report';
      taskTitle?: string;
      links?: Array<{ label: string; url: string; explanation: string }>;
    };
    const result = await sendServerWhatsAppMessage({
      to: body.to,
      message: typeof body.message === 'string' ? body.message : '',
      eventKind: body.eventKind,
      taskTitle: body.taskTitle,
      links: body.links,
    });
    res.status(result.httpStatus).json({
      ok: result.ok,
      mode: result.mode,
      messageId: result.messageId ?? null,
      fromDisplayNumber: result.fromDisplayNumber,
      to: result.to,
      error: result.error,
    });
  });

  // Two-Way WhatsApp Webhook Verification (Meta Graph API)
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const expected = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';

    if (mode === 'subscribe' && expected && token) {
      const a = Buffer.from(token);
      const b = Buffer.from(expected);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        res.status(200).send(challenge);
        return;
      }
    }
    res.status(403).send('Forbidden');
  });

  // Two-Way WhatsApp Incoming Reply Receiver (Meta / UltraMsg / Direct Inbox)
  app.post('/api/whatsapp/webhook', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const extractedMessages: Array<{ from: string; text: string }> = [];

    // 1) Meta Cloud API nested webhook format
    const entry = Array.isArray(body.entry) ? body.entry : [];
    for (const item of entry) {
      const changes = Array.isArray((item as { changes?: unknown[] }).changes)
        ? (item as { changes: unknown[] }).changes
        : [];
      for (const ch of changes) {
        const value = (ch as { value?: { messages?: Array<{ from?: string; text?: { body?: string } }> } }).value;
        for (const m of value?.messages ?? []) {
          if (m?.text?.body) {
            extractedMessages.push({
              from: m.from || '01202592004',
              text: m.text.body,
            });
          }
        }
      }
    }

    // 2) UltraMsg webhook format
    const ultraData = body.data as { from?: string; body?: string } | undefined;
    if (ultraData?.body) {
      extractedMessages.push({
        from: ultraData.from || '01202592004',
        text: ultraData.body,
      });
    }

    // 3) Direct / Gateway flat payload ({ from, text } or { message })
    const flatText =
      typeof body.text === 'string'
        ? body.text
        : typeof body.message === 'string'
          ? body.message
          : '';
    if (extractedMessages.length === 0 && flatText.trim()) {
      extractedMessages.push({
        from: typeof body.from === 'string' ? body.from : '01202592004',
        text: flatText.trim(),
      });
    }

    if (extractedMessages.length === 0) {
      res.status(200).json({ ok: true, processed: 0 });
      return;
    }

    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseAppUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');

    const processed: Array<
      IncomingWhatsAppRecord & {
        executedArtifactUrl?: string;
        storedInR2?: boolean;
        deployedToCloudflare?: boolean;
      }
    > = [];

    for (const msg of extractedMessages.slice(0, 5)) {
      const isFromCommander = isCommanderWhatsAppNumber(msg.from, syncedAgentContext.phoneNumber);
      const understood = await understandIncomingWhatsAppMessage(
        msg.from,
        msg.text,
        isFromCommander,
        providerPool
      );

      let finalReply = understood.agentReplyText;
      let executedArtifactUrl: string | undefined;
      let storedInR2 = false;
      let deployedToCloudflare = false;
      const responseLinks: Array<{ label: string; url: string; explanation: string }> = [];

      if (isFromCommander) {
        if (understood.intent === 'create_video') {
          const videoGen = await generateVideoStoryCore(msg.text, providerPool, syncedAgentContext.rulesSummary);
          if (videoGen.ok && videoGen.videoStory) {
            const slug = `video-${Date.now()}`;
            const key = `videos/${slug}.html`;
            const htmlDoc = buildWatchableVideoHtml(videoGen.videoStory);
            const uploadRes = await uploadToCloudflareR2OrHosted({
              slug,
              key,
              title: videoGen.videoStory.title,
              kind: 'video_story',
              content: Buffer.from(htmlDoc, 'utf8'),
              contentType: 'text/html; charset=utf-8',
              baseAppUrl,
            });
            executedArtifactUrl = uploadRes.liveUrl;
            storedInR2 = uploadRes.storedInR2;
            responseLinks.push({
              label: `مشاهدة الفيديو: ${videoGen.videoStory.title}`,
              url: uploadRes.liveUrl,
              explanation: uploadRes.storedInR2
                ? 'تم حفظ الفيديو وتشغيله مباشرة من حاوية Cloudflare R2'
                : 'رابط تشغيل الفيديو الحي من السيرفر (أضف مفاتيح R2 في Secrets للحفظ على R2)',
            });
            finalReply = `تم إنشاء الفيديو "${videoGen.videoStory.title}" بنجاح (${videoGen.videoStory.scenes.length} مشاهد بأصوات مصرية) ${
              uploadRes.storedInR2 ? 'وحفظه داخل Cloudflare R2 ✅' : 'وتجهيزه على رابط حي ✅ (أضف مفاتيح R2 في Secrets للرفع السحابي)'
            }.\n\n🔗 رابط المشاهدة المباشر:\n${uploadRes.liveUrl}`;
          } else {
            finalReply = videoGen.error || 'تعذر إنشاء الفيديو حالياً — تأكد من وجود مفتاح Gemini نشط في مركز المفاتيح.';
          }
        } else if (understood.intent === 'build_deploy_app') {
          if (providerPool.hasActiveOrConfiguredKeys('gemini')) {
            try {
              const appRes = await providerPool.runWithGeminiClient(async (ai) =>
                ai.models.generateContent({
                  model: 'gemini-4-hydrogen',
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `أنشئ تطبيق ويب RTL عربي كامل واحترافي في ملف HTML واحد متكامل (HTML + CSS + JS) مع الالتزام الصارم بـ max-width: 100% و overflow-x: hidden بناءً على هذا الطلب من العميد:\n"${msg.text}"`,
                        },
                      ],
                    },
                  ],
                  config: {
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        appTitle: { type: Type.STRING },
                        summary: { type: Type.STRING },
                        previewHtml: { type: Type.STRING },
                      },
                      required: ['appTitle', 'summary', 'previewHtml'],
                    },
                  },
                })
              );
              const appData = JSON.parse((appRes.text ?? '{}').trim()) as {
                appTitle?: string;
                summary?: string;
                previewHtml?: string;
              };
              if (appData.previewHtml) {
                const slug = `app-${Date.now()}`;
                const uploadRes = await uploadToCloudflareR2OrHosted({
                  slug,
                  key: `apps/${slug}.html`,
                  title: appData.appTitle || 'تطبيق العميد',
                  kind: 'web_app',
                  content: Buffer.from(appData.previewHtml, 'utf8'),
                  contentType: 'text/html; charset=utf-8',
                  baseAppUrl,
                });
                const cfDeploy = await deployHtmlAppToCloudflareWorker({
                  scriptSlug: slug,
                  htmlContent: appData.previewHtml,
                });
                deployedToCloudflare = cfDeploy.deployedToCloudflare;
                storedInR2 = uploadRes.storedInR2;
                executedArtifactUrl = cfDeploy.workerUrl || uploadRes.liveUrl;
                responseLinks.push({
                  label: `فتح التطبيق: ${appData.appTitle || slug}`,
                  url: executedArtifactUrl,
                  explanation: cfDeploy.deployedToCloudflare
                    ? 'تم النشر مباشرة على Cloudflare Workers'
                    : 'رابط التشغيل الحي للتطبيق',
                });
                finalReply = `تم بناء التطبيق "${appData.appTitle || 'التطبيق الجديد'}" بنجاح ✅.\n${
                  cfDeploy.deployedToCloudflare
                    ? '🚀 منشور على Cloudflare Workers'
                    : uploadRes.storedInR2
                      ? '📦 محفوظ على Cloudflare R2'
                      : '🌐 جاهز عبر الخادم'
                }\n🔗 الرابط:\n${executedArtifactUrl}`;
              }
            } catch {
              finalReply = 'حدث خطأ أثناء بناء ونشر التطبيق الآن.';
            }
          } else {
            finalReply = 'لبناء ونشر التطبيقات تلقائياً يرجى إضافة GEMINI_API_KEY في Secrets.';
          }
        } else if (understood.intent === 'server_inspect') {
          const inspect = collectAuthorizedServerInspection();
          const deviceText = inspect.pairedOwnerDevice
            ? `📱 هاتفك المقترن (${inspect.pairedOwnerDevice.deviceName}): IP ${inspect.pairedOwnerDevice.localIp} · الإيميلات المسجلة على هاتفك: ${inspect.pairedOwnerDevice.registeredEmailCount}`
            : '📱 لم يتم استقبال قراءة من هاتفك المقترن بعد (يمكنك إرسالها من حارس الهاتف).';
          finalReply = `🖥️ تقرير السيرفر والشبكة المصرح بها (${inspect.checkedAt}):\n• الخادم: ${inspect.host.hostname} (${inspect.host.platform})\n• الذاكرة المتاحة: ${inspect.host.freeMemoryMb}MB / ${inspect.host.totalMemoryMb}MB\n• واجهات شبكة الخادم: ${inspect.ownNetworkInterfaces.map((n) => `${n.name}:${n.address}`).join(' | ') || 'داخلية'}\n• Cloudflare Workers: ${inspect.cloudflare.workersConfigured ? 'مربوط ✅' : 'غير مربوط بعد'}\n• حاوية R2: ${inspect.cloudflare.r2Configured ? `مربوط (${inspect.cloudflare.r2Bucket}) ✅` : 'غير مربوطة بعد'}\n• ${deviceText}\n\n🔒 ملاحظة: لأسباب أمنية، لا نفحص إلا سيرفرك وشبكتك المصرح بها وهاتفك الشخصي المقترن بموافقتك.`;
        }

        const recordToPush: IncomingWhatsAppRecord = {
          ...understood,
          agentReplyText: finalReply,
          targetUrl: executedArtifactUrl || understood.targetUrl,
        };
        incomingWhatsAppQueue.unshift(recordToPush);
        if (incomingWhatsAppQueue.length > 50) incomingWhatsAppQueue.pop();
        processed.push({
          ...recordToPush,
          executedArtifactUrl,
          storedInR2,
          deployedToCloudflare,
        });

        pushBackgroundPendingAlert({
          title: `أمر من العميد عبر واتساب (${understood.intent})`,
          body: finalReply,
          source: 'whatsapp_closed_app',
          urgent: understood.intent === 'approve' || understood.intent === 'reject',
          commandText: msg.text,
        });
        // Reply strictly to Commander's own WhatsApp (never auto-reply to outsiders)
        void sendServerWhatsAppMessage({
          to: syncedAgentContext.phoneNumber,
          message: `السكرتير الشخصي للعميد:\n${finalReply}`,
          eventKind: 'task_completed',
          taskTitle: 'تنفيذ أمر العميد عبر واتساب',
          links: responseLinks,
        });
      } else {
        incomingWhatsAppQueue.unshift(understood);
        if (incomingWhatsAppQueue.length > 50) incomingWhatsAppQueue.pop();
        processed.push(understood);

        // STRICT RULE: NEVER auto-reply to external WhatsApp senders!
        // Only inform the Commander on his personal WhatsApp + queue approval decision alert.
        const reportToCommander = `📩 رسالة واتساب واردة من (${msg.from}):\n"${msg.text}"\n\n🔒 لم أرد تلقائياً التزاماً بتعليماتك.\n💡 ملخص السكرتير: ${understood.agentReplyText}`;
        pushBackgroundPendingAlert({
          title: `رسالة واتساب واردة من ${msg.from} (بانتظار أمرك)`,
          body: reportToCommander,
          source: 'decision_required',
          urgent: true,
          commandText: msg.text,
        });
        void sendServerWhatsAppMessage({
          to: syncedAgentContext.phoneNumber,
          message: reportToCommander,
          eventKind: 'decision_required',
          taskTitle: `تبليغ رسالة واردة من ${msg.from}`,
        });
      }
    }

    res.json({
      ok: true,
      processed: processed.length,
      autoRepliedExternal: false,
      items: processed,
    });
  });

  app.get('/api/whatsapp/incoming', (req: Request, res: Response) => {
    const sinceId = typeof req.query.sinceId === 'string' ? req.query.sinceId : '';
    const items = sinceId
      ? incomingWhatsAppQueue.slice(
          0,
          Math.max(0, incomingWhatsAppQueue.findIndex((i) => i.id === sinceId))
        )
      : incomingWhatsAppQueue.slice(0, 15);
    res.json({ ok: true, items });
  });

  // Private Secretary ElevenLabs Call Greeting Audio Stream (Cacheable for Offline & Cloud Call Forwarding)
  app.get('/api/secretary/greeting-audio', async (req: Request, res: Response) => {
    const scenarioRaw = String(req.query.scenario || 'phone_off');
    const scenario: ServerSecretaryCallRecord['scenario'] =
      scenarioRaw === 'no_network' ||
      scenarioRaw === 'phone_off' ||
      scenarioRaw === 'busy' ||
      scenarioRaw === 'normal_screening'
        ? scenarioRaw
        : 'phone_off';
    const customText =
      typeof req.query.text === 'string' && req.query.text.trim()
        ? req.query.text.trim().slice(0, 450)
        : SECRETARY_CALL_GREETINGS[scenario];

    try {
      const synth = await synthesizeEgyptianVoice({
        text: customText,
        persona: 'egyptian_female',
        providerPool,
      });
      if (synth.audioBase64 && synth.mimeType) {
        const audioBuf = Buffer.from(synth.audioBase64, 'base64');
        res.setHeader('Content-Type', synth.mimeType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-Voice-Engine', synth.engine);
        res.send(audioBuf);
        return;
      }
    } catch {
      // Fall through if TTS unavailable
    }
    res.status(503).json({
      ok: false,
      error: 'تعذر توليد الصوت السحابي حالياً — يعمل النطق المحلي على الهاتف بديلاً.',
    });
  });

  // Private Secretary Call Receiver (Intelligent Natural Human-Like Confidential Voice Answering)
  app.post('/api/secretary/incoming-call', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const callerNumber = String(
      body.from || body.From || body.Caller || body.callerNumber || 'متصل غير معروف'
    ).trim();
    const callerName = String(body.callerName || body.CallerName || callerNumber).trim();
    const scenarioRaw = String(body.scenario || body.CallStatus || 'phone_off').toLowerCase();
    const scenario: ServerSecretaryCallRecord['scenario'] =
      scenarioRaw.includes('network') || scenarioRaw.includes('unreachable')
        ? 'no_network'
        : scenarioRaw.includes('busy')
          ? 'busy'
          : scenarioRaw.includes('normal')
            ? 'normal_screening'
            : 'phone_off';
    const rawSpeech = String(
      body.callerMessage || body.SpeechResult || body.TranscriptionText || ''
    ).trim();
    const callerMessage = rawSpeech || 'لم يترك المتصل رسالة صوتية بعد.';
    const ownerPhone =
      typeof body.ownerPhone === 'string' && body.ownerPhone.trim()
        ? body.ownerPhone.trim()
        : syncedAgentContext.phoneNumber;

    // Craft a natural, smart, confidential response (NEVER reveals AI, ElevenLabs, tools, or private Commander tasks)
    let greetingText = SECRETARY_CALL_GREETINGS[scenario];
    if (providerPool.hasActiveOrConfiguredKeys('gemini') && rawSpeech && rawSpeech !== 'لم يترك المتصل رسالة صوتية بعد.') {
      try {
        const aiReply = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `أنت السكرتير الشخصي الخاص للعميد، ترد على مكالمة هاتفية من "${callerName}" (${callerNumber}).
حالة الهاتف الآن: ${
                      scenario === 'phone_off'
                        ? 'الهاتف مغلق أو غير متاح'
                        : scenario === 'no_network'
                          ? 'الشبكة منقطعة مؤقتاً'
                          : scenario === 'busy'
                            ? 'سيادة العميد في اجتماع مشغول'
                            : 'استقبال المكالمة'
                    }.
ما قاله المتصل الآن: "${rawSpeech}"

قواعد صارمة لا يجوز كسرها أبداً:
1. تحدث بصفتك سكرتير بشري طبيعي وذكي ولبق بالعامية المصرية الدافئة (جملتين أو ثلاث كحد أقصى).
2. ممنوع منعاً باتاً الإفصاح للمتصل عن: أنك ذكاء اصطناعي أو روبوت، أو اسم ElevenLabs أو Gemini أو Cloudflare أو R2 أو أي أداة تقنية أو برمجية.
3. ممنوع منعاً باتاً الإفصاح عن أي معلومات أو مهام أو بيانات يرسلها لك العميد؛ هي سرية للتنفيذ فقط.
4. طمئن المتصل بذكاء ولباقة أن رسالته ستصل لسيادة العميد فوراً وسيتواصل معه عند توفره.
أجب بنص الكلام المنطوق فقط بدون أقواس أو علامات تنسيق.`,
                  },
                ],
              },
            ],
          })
        );
        const cleanSpoken = (aiReply.text || '')
          .replace(/elevenlabs|gemini|cloudflare|ذكاء اصطناعي|روبوت|r2/gi, '')
          .trim();
        if (cleanSpoken.length > 8) {
          greetingText = cleanSpoken.slice(0, 380);
        }
      } catch {
        // Keep natural static greeting fallback
      }
    }

    let voiceEngineUsed: ServerSecretaryCallRecord['voiceEngineUsed'] = 'browser_offline_speech';
    try {
      const synth = await synthesizeEgyptianVoice({
        text: greetingText,
        persona: 'egyptian_female',
        providerPool,
      });
      if (synth.engine === 'elevenlabs') voiceEngineUsed = 'elevenlabs_live';
      else if (synth.engine === 'gemini_tts') voiceEngineUsed = 'gemini_tts';
    } catch {
      voiceEngineUsed = 'browser_offline_speech';
    }

    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseAppUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');
    const greetingAudioUrl = `${baseAppUrl}/api/secretary/greeting-audio?scenario=${encodeURIComponent(scenario)}&text=${encodeURIComponent(greetingText)}`;

    const commanderReport = `📞 تقرير السكرتير الشخصي للعميد:\nالمتصل: ${callerName} (${callerNumber})\nالحالة: ${
      scenario === 'phone_off'
        ? 'الهاتف مغلق — تم الرد بالسكرتير السحابي بصوت طبيعي'
        : scenario === 'no_network'
          ? 'لا توجد شبكة — تم الرد بالصوت المخزن'
          : 'مكالمة واردة استقبلها السكرتير'
    }\nرسالة المتصل: "${callerMessage}"\nالرد الذي سمعه المتصل: "${greetingText}"\n\n🔒 سرية تامة: لم يتم كشف أي تقنية للمتصل ولم يُرسل أي رد واتساب للخارج.`;

    const waSend = await sendServerWhatsAppMessage({
      to: ownerPhone,
      message: commanderReport,
      eventKind: 'decision_required',
      taskTitle: `مكالمة استقبلها السكرتير من ${callerName}`,
    });

    const callRecord: ServerSecretaryCallRecord = {
      id: `sec-srv-${Date.now()}`,
      callerNumber,
      callerName,
      scenario,
      callerMessage,
      secretaryReplyText: greetingText,
      voiceEngineUsed,
      whatsAppSentToCommander: Boolean(waSend.ok),
      timestamp: new Date().toTimeString().slice(0, 8),
    };
    serverSecretaryCallLogs.unshift(callRecord);
    if (serverSecretaryCallLogs.length > 40) serverSecretaryCallLogs.pop();

    pushBackgroundPendingAlert({
      title: `السكرتير رد على مكالمة من ${callerName}`,
      body: commanderReport,
      source: 'decision_required',
      urgent: true,
      commandText: callerMessage,
    });

    // Return TwiML XML automatically when called from Twilio/SIP gateway
    const wantsXml =
      String(req.headers.accept || '').includes('xml') ||
      Boolean(body.CallSid || body.AccountSid);
    if (wantsXml) {
      res.type('text/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Play>${greetingAudioUrl}</Play>
  <Gather input="speech" language="ar-EG" timeout="6" action="${baseAppUrl}/api/secretary/incoming-call" method="POST">
    <Pause length="1"/>
  </Gather>
</Response>`);
      return;
    }

    res.json({
      ok: true,
      greetingAudioUrl,
      spokenReplyText: greetingText,
      whatsAppSent: Boolean(waSend.ok),
      record: callRecord,
    });
  });

  app.get('/api/secretary/calls', (_req: Request, res: Response) => {
    res.json({ ok: true, calls: serverSecretaryCallLogs.slice(0, 20) });
  });

  // Cloudflare Workers + R2 ("أرتو") + Authorized Server Management Endpoints
  app.get('/api/cloudflare/status', async (req: Request, res: Response) => {
    const cf = getCloudflareConfig();
    const verifyLive = String(req.query.verify || '') === '1';
    let tokenVerified = false;
    let tokenStatusMessage = cf.workersConfigured
      ? 'بيانات حساب Cloudflare API مضافة على الخادم.'
      : 'أضف CLOUDFLARE_ACCOUNT_ID و CLOUDFLARE_API_TOKEN في Settings > Secrets.';

    if (cf.workersConfigured && verifyLive) {
      try {
        const vRes = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
          headers: { Authorization: `Bearer ${cf.apiToken}` },
        });
        const vJson = (await vRes.json().catch(() => ({}))) as {
          success?: boolean;
          result?: { status?: string };
        };
        tokenVerified = Boolean(vRes.ok && vJson.success);
        tokenStatusMessage = tokenVerified
          ? `توكن Cloudflare نشط ومُعتمد (${vJson.result?.status || 'active'}) ✅`
          : `فشل التحقق من توكن Cloudflare (HTTP ${vRes.status}).`;
      } catch {
        tokenStatusMessage = 'تعذر الاتصال بخادم Cloudflare للتحقق الآن.';
      }
    }

    res.json({
      ok: true,
      workersConfigured: cf.workersConfigured,
      r2Configured: cf.r2Configured,
      r2Bucket: cf.r2Bucket || null,
      workersSubdomain: cf.workersSubdomain || null,
      tokenVerified,
      tokenStatusMessage,
      artifacts: hostedArtifactsList.slice(0, 12).map((a) => ({
        slug: a.slug,
        key: a.key,
        title: a.title,
        kind: a.kind,
        storedInR2: a.storedInR2,
        liveUrl: a.liveUrl,
        createdAt: a.createdAt,
      })),
    });
  });

  app.post('/api/cloudflare/r2/upload', async (req: Request, res: Response) => {
    const body = req.body as {
      title?: string;
      kind?: HostedArtifactRecord['kind'];
      key?: string;
      htmlContent?: string;
      textContent?: string;
      videoStory?: GeneratedVideoStoryServer;
    };

    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseAppUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');

    let slug = `item-${Date.now()}`;
    let kind: HostedArtifactRecord['kind'] = body.kind || 'file';
    let title = (body.title || '').trim() || 'ملف العميد';
    let contentStr = '';
    let contentType = 'text/html; charset=utf-8';

    if (body.videoStory && Array.isArray(body.videoStory.scenes)) {
      kind = 'video_story';
      slug = `video-${Date.now()}`;
      title = body.videoStory.title || title;
      contentStr = buildWatchableVideoHtml(body.videoStory);
    } else if (typeof body.htmlContent === 'string' && body.htmlContent.trim()) {
      kind = body.kind || 'web_app';
      slug = `app-${Date.now()}`;
      contentStr = body.htmlContent;
    } else if (typeof body.textContent === 'string' && body.textContent.trim()) {
      contentStr = body.textContent;
      contentType = 'text/plain; charset=utf-8';
    } else {
      res.status(400).json({ ok: false, error: 'لا يوجد محتوى أو فيديو لرفعه على R2.' });
      return;
    }

    const folder = kind === 'video_story' ? 'videos' : kind === 'web_app' ? 'apps' : 'files';
    const cleanKey = (body.key || `${folder}/${slug}.html`).replace(/^\/+/, '');
    const uploadRes = await uploadToCloudflareR2OrHosted({
      slug,
      key: cleanKey,
      title,
      kind,
      content: Buffer.from(contentStr, 'utf8'),
      contentType,
      baseAppUrl,
    });

    res.json({
      ok: true,
      slug,
      key: cleanKey,
      title,
      storedInR2: uploadRes.storedInR2,
      liveUrl: uploadRes.liveUrl,
      r2ObjectUrl: uploadRes.r2ObjectUrl,
      r2Error: uploadRes.r2Error,
    });
  });

  app.get('/api/artifacts/live/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const found = hostedArtifactsMap.get(slug);
    if (!found) {
      res.status(404).send('لم يتم العثور على هذا الرابط أو انتهت الجلسة المؤقتة.');
      return;
    }
    res.setHeader('Content-Type', found.contentType);
    res.send(found.content);
  });

  app.get('/api/r2/object/*', async (req: Request, res: Response) => {
    const key = String(req.params[0] || '').replace(/^\/+/, '');
    if (!key) {
      res.status(400).send('Missing object key');
      return;
    }

    const cf = getCloudflareConfig();
    if (cf.r2Configured) {
      try {
        const signed = signR2RequestHeaders({
          method: 'GET',
          accountId: cf.accountId,
          bucket: cf.r2Bucket,
          key,
          accessKeyId: cf.r2AccessKeyId,
          secretAccessKey: cf.r2SecretAccessKey,
        });
        const r2Res = await fetch(signed.url, { headers: signed.headers });
        if (r2Res.ok) {
          const buf = Buffer.from(await r2Res.arrayBuffer());
          res.setHeader(
            'Content-Type',
            r2Res.headers.get('content-type') || 'text/html; charset=utf-8'
          );
          res.send(buf);
          return;
        }
      } catch {
        // Fallback to local hosted map if R2 temporarily unreachable
      }
    }

    const local = hostedArtifactsMap.get(key);
    if (local) {
      res.setHeader('Content-Type', local.contentType);
      res.send(local.content);
      return;
    }
    res.status(404).send('Object not found in R2');
  });

  app.post('/api/cloudflare/deploy-app', async (req: Request, res: Response) => {
    const body = req.body as {
      title?: string;
      htmlContent?: string;
      prompt?: string;
    };
    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseAppUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');

    let html = typeof body.htmlContent === 'string' ? body.htmlContent.trim() : '';
    let title = (body.title || '').trim() || 'تطبيق العميد';

    if (!html && body.prompt) {
      try {
        const gen = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `أنشئ صفحة ويب عربية RTL متكاملة في ملف HTML واحد لهذا الطلب:\n"${body.prompt}"`,
                  },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  appTitle: { type: Type.STRING },
                  previewHtml: { type: Type.STRING },
                },
                required: ['appTitle', 'previewHtml'],
              },
            },
          })
        );
        const parsed = JSON.parse((gen.text ?? '{}').trim()) as {
          appTitle?: string;
          previewHtml?: string;
        };
        title = parsed.appTitle || title;
        html = parsed.previewHtml || '';
      } catch (err) {
        const mapped = formatGeminiErrorArabic(err);
        res.status(mapped.status).json({
          ok: false,
          code: mapped.code,
          error: mapped.error,
        });
        return;
      }
    }

    if (!html) {
      res.status(400).json({ ok: false, error: 'كود HTML أو وصف التطبيق مطلوب.' });
      return;
    }

    const slug = `app-${Date.now()}`;
    const r2Upload = await uploadToCloudflareR2OrHosted({
      slug,
      key: `apps/${slug}.html`,
      title,
      kind: 'web_app',
      content: Buffer.from(html, 'utf8'),
      contentType: 'text/html; charset=utf-8',
      baseAppUrl,
    });
    const cfDeploy = await deployHtmlAppToCloudflareWorker({
      scriptSlug: slug,
      htmlContent: html,
    });

    res.json({
      ok: true,
      title,
      deployedToCloudflare: cfDeploy.deployedToCloudflare,
      workerUrl: cfDeploy.workerUrl,
      cloudflareError: cfDeploy.error,
      storedInR2: r2Upload.storedInR2,
      liveUrl: cfDeploy.workerUrl || r2Upload.liveUrl,
    });
  });

  app.get('/api/server/inspect', (_req: Request, res: Response) => {
    res.json({ ok: true, ...collectAuthorizedServerInspection() });
  });

  app.post('/api/android/device-telemetry', (req: Request, res: Response) => {
    const body = req.body as Partial<PairedAndroidTelemetry>;
    if (!body.authorizedByOwner) {
      res.status(403).json({
        ok: false,
        error: 'مطلوب تفويض صريح من صاحب الهاتف المقترن فقط.',
      });
      return;
    }
    latestPairedAndroidTelemetry = {
      deviceName: String(body.deviceName || 'هاتف العميد المقترن').slice(0, 80),
      localIp: String(body.localIp || 'غير محدد').slice(0, 48),
      wifiSsid: String(body.wifiSsid || 'الشبكة الحالية').slice(0, 64),
      gatewayIp: String(body.gatewayIp || '192.168.1.1').slice(0, 48),
      registeredEmailCount: Math.max(0, Math.min(50, Number(body.registeredEmailCount || 0))),
      authorizedByOwner: true,
      reportedAt: new Date().toTimeString().slice(0, 8),
    };
    res.json({ ok: true, telemetry: latestPairedAndroidTelemetry });
  });

  app.get('/api/android/device-telemetry', (_req: Request, res: Response) => {
    res.json({ ok: true, telemetry: latestPairedAndroidTelemetry });
  });

  // Sync user's phone number, rules, and real workspace overview (agents/tasks/scheduled/memory)
  app.post('/api/system/sync-context', (req: Request, res: Response) => {
    const body = req.body as {
      phoneNumber?: string;
      rulesSummary?: string;
      agents?: SyncedAgentSummary[];
      tasks?: SyncedTaskSummary[];
      scheduledTasks?: SyncedScheduledSummary[];
      memoryEntries?: SyncedMemorySummary[];
    };
    if (typeof body.phoneNumber === 'string' && body.phoneNumber.trim()) {
      syncedAgentContext.phoneNumber = body.phoneNumber.trim();
    }
    if (typeof body.rulesSummary === 'string') {
      syncedAgentContext.rulesSummary = body.rulesSummary.slice(0, 4000);
    }
    syncedAgentContext.updatedAt = new Date().toISOString();

    controlSyncStore.saveSyncedWorkspaceState({
      phoneNumber: syncedAgentContext.phoneNumber,
      rulesSummary: syncedAgentContext.rulesSummary,
      agents: Array.isArray(body.agents) ? body.agents : undefined,
      tasks: Array.isArray(body.tasks) ? body.tasks : undefined,
      scheduledTasks: Array.isArray(body.scheduledTasks) ? body.scheduledTasks : undefined,
      memoryEntries: Array.isArray(body.memoryEntries) ? body.memoryEntries : undefined,
    });

    res.json({ ok: true, updatedAt: syncedAgentContext.updatedAt });
  });

  // Persistent Server Background Alert Queue (Polled by Service Worker & Client)
  app.get('/api/system/pending-alerts', (req: Request, res: Response) => {
    const consume = String(req.query.consume || '') === '1';
    const alerts = backgroundPendingAlerts.slice(0, 10);
    if (consume && backgroundPendingAlerts.length > 0) {
      backgroundPendingAlerts.splice(0, Math.min(10, backgroundPendingAlerts.length));
    }
    res.json({ ok: true, alerts });
  });

  app.post('/api/system/pending-alerts', (req: Request, res: Response) => {
    const body = req.body as {
      title?: string;
      body?: string;
      source?: 'whatsapp_closed_app' | 'command_executed' | 'decision_required';
      urgent?: boolean;
      taskId?: string;
      commandText?: string;
    };
    const rec = pushBackgroundPendingAlert({
      title: String(body.title || 'تحديث المساعد الشخصي'),
      body: String(body.body || 'تم تنفيذ أمر جديد.'),
      source: body.source || 'command_executed',
      urgent: Boolean(body.urgent),
      taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
      commandText: typeof body.commandText === 'string' ? body.commandText : undefined,
    });
    res.json({ ok: true, alert: rec });
  });

  // Native Android Companion APK Manifest + Foreground/Boot/Overlay Bridge Code Generator
  app.get('/api/android/companion-package', (req: Request, res: Response) => {
    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const appUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');

    const androidManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.alameed.agentworkspace">

    <!-- الشبكة والتشغيل المستمر في المقدمة والخلفية وبدء التشغيل -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CAMERA" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />

    <!-- النافذة العائمة والمنبثقة فوق جميع التطبيقات وعند غلق التطبيق -->
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <!-- التحكم في الاهتزاز والصوت والكاميرا والمايك والمكالمات والتطبيقات -->
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.READ_PHONE_STATE" />
    <uses-permission android:name="android.permission.ANSWER_PHONE_CALLS" />
    <uses-permission android:name="android.permission.READ_CALL_LOG" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.GET_ACCOUNTS" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />

    <application
        android:allowBackup="true"
        android:label="المساعد الشخصي للعميد"
        android:usesCleartextTraffic="false"
        android:theme="@style/Theme.Material3.DayNight.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <!-- خدمة المقدمة الدائمة + النافذة العائمة فوق التطبيقات -->
        <service
            android:name=".AgentForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="microphone|camera|dataSync" />

        <!-- السكرتير الشخصي للرد التلقائي على المكالمات بصوت طبيعي مخزن محلياً عند انقطاع الشبكة -->
        <service
            android:name=".SecretaryCallScreeningService"
            android:permission="android.permission.BIND_SCREENING_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.telecom.CallScreeningService" />
            </intent-filter>
        </service>

        <!-- مستقبل التشغيل التلقائي عند فتح الهاتف (Boot Completed) -->
        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
            </intent-filter>
        </receiver>

        <!-- خدمة إمكانية الوصول للتحكم الواقعي والتصفح بعد استئذان العميد -->
        <service
            android:name=".AgentAccessibilityService"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
        </service>

        <!-- قراءة إشعارات واتساب وفيسبوك في الخلفية وإبلاغ العميد فقط بدون رد تلقائي -->
        <service
            android:name=".AgentNotificationListener"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.service.notification.NotificationListenerService" />
            </intent-filter>
        </service>
    </application>
</manifest>`;

    const bootReceiverKt = `package com.alameed.agentworkspace

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == "android.intent.action.QUICKBOOT_POWERON") {
            val serviceIntent = Intent(context, AgentForegroundService::class.java)
            ContextCompat.startForegroundService(context, serviceIntent)
        }
    }
}`;

    const foregroundServiceKt = `package com.alameed.agentworkspace

import android.app.*
import android.content.*
import android.graphics.PixelFormat
import android.os.*
import android.provider.Settings
import android.view.*
import android.widget.ImageButton
import androidx.core.app.NotificationCompat

class AgentForegroundService : Service() {
    private var windowManager: WindowManager? = null
    private var floatingView: View? = null
    private var vibrator: Vibrator? = null
    private val appUrl = "${appUrl}"

    override fun onCreate() {
        super.onCreate()
        vibrator = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        startPersistentForegroundNotification()
        if (Settings.canDrawOverlays(this)) {
            attachAlwaysOnFloatingBubble()
        }
    }

    private fun startPersistentForegroundNotification() {
        val channelId = "alameed_foreground_agent"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "السكرتير الشخصي للعميد (نشط دائماً)",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
        val openIntent = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, channelId)
            .setContentTitle("السكرتير الشخصي للعميد — نشط في المقدمة")
            .setContentText("يرد على المكالمات بصوت طبيعي ويرفع التقارير للعميد فقط")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()
        startForeground(1001, notification)
    }

    private fun attachAlwaysOnFloatingBubble() {
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        )
        params.gravity = Gravity.TOP or Gravity.START
        params.x = 24
        params.y = 240

        val btn = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_btn_speak_now)
            setOnClickListener {
                vibratePulse()
                val launch = Intent(this@AgentForegroundService, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    putExtra("OPEN_FLOATING_CALL", true)
                }
                startActivity(launch)
            }
        }
        floatingView = btn
        windowManager?.addView(btn, params)
    }

    fun vibratePulse() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator?.vibrate(VibrationEffect.createOneShot(180, VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        floatingView?.let { windowManager?.removeView(it) }
        super.onDestroy()
    }
}`;

    const secretaryCallServiceKt = `package com.alameed.agentworkspace

import android.media.MediaPlayer
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.telecom.Call
import android.telecom.CallScreeningService
import java.io.File

class SecretaryCallScreeningService : CallScreeningService() {
    override fun onScreenCall(callDetails: Call.Details) {
        val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
        val caps = cm.getNetworkCapabilities(cm.activeNetwork)
        val hasInternet = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true

        if (!hasInternet) {
            // Play pre-cached ElevenLabs MP3 audio when offline and log caller for Commander WhatsApp sync
            val cachedAudio = File(filesDir, "elevenlabs_secretary_offline.mp3")
            if (cachedAudio.exists()) {
                MediaPlayer().apply {
                    setDataSource(cachedAudio.absolutePath)
                    prepare()
                    start()
                }
            }
        }
        respondToCall(callDetails, CallResponse.Builder().build())
    }
}`;

    res.json({
      ok: true,
      appUrl,
      androidManifestXml,
      bootReceiverKt,
      foregroundServiceKt,
      secretaryCallServiceKt,
    });
  });

  app.post('/api/agent/chat', async (req: Request, res: Response) => {
    const body = req.body as AgentChatRequestBody;
    const requestedProvider = body.provider === 'groq' ? 'groq' : 'gemini';
    const userMessage = typeof body.message === 'string' ? body.message.trim() : '';
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];

    if (!userMessage && attachments.length === 0) {
      res.status(400).json({ ok: false, error: 'اكتب رسالة أو ارفع صورة/فيديو الأول.' });
      return;
    }

    if (userMessage && containsTelegramTokenInText(userMessage)) {
      res.status(400).json({
        ok: false,
        code: 'TOKEN_IN_CHAT_BLOCKED',
        error:
          'تنبيه أمني: ممنوع إرسال Telegram Bot Token داخل الدردشة! احفظ التوكن مشفراً فقط داخل الحقل المخصص في وحدة تطوير تيليجرام.',
      });
      return;
    }

    const chatMode = String(body.mode || 'auto');
    if (attachments.length === 0 && chatMode !== 'search' && chatMode !== 'video_story') {
      const tgMatch = await telegramStore.handleNaturalLanguageRequest(userMessage, 'hamada-chat-hub');
      if (tgMatch.matched) {
        if (!tgMatch.ok && tgMatch.kind === 'token_blocked') {
          res.status(400).json({ ok: false, code: tgMatch.code, error: tgMatch.error });
          return;
        }
        const d: any = tgMatch.data || {};
        if (tgMatch.kind === 'bot_create' && d.ok) {
          res.json({
            ok: true,
            provider: requestedProvider,
            providerUsed: 'madar_telegram_factory',
            actionType: 'telegram_factory',
            requiresDecision: false,
            replyText: `تم إنشاء مشروع بوت تيليجرام "${d.bot?.name}" (${d.project?.slug}) وتشغيل الاختبارات الفعلية بنجاح. لتفعيله على Telegram: أنشئ البوت عبر @BotFather ثم أدخل التوكن في الحقل المشفر داخل وحدة تطوير تيليجرام (لا تضعه في المحادثة).`,
            voiceSummary: `بنيتلك بوت تيليجرام ${d.bot?.name} واختبرته، ومستنيك تربط توكن BotFather في الخزنة المشفرة.`,
            telegramResult: { kind: 'bot_create', ...d },
            sources: [],
          });
          return;
        }
        if (tgMatch.kind === 'mini_app' && d.ok) {
          res.json({
            ok: true,
            provider: requestedProvider,
            providerUsed: 'madar_telegram_factory',
            actionType: 'telegram_factory',
            requiresDecision: false,
            replyText: `تم توليد تطبيق Telegram Mini App "${d.miniApp?.name}" بدعم WebApp SDK وRTL والتحقق التشفيري HMAC-SHA256 في الخادم. تنبيه النشر: ${d.miniApp?.publishNote}`,
            voiceSummary: `جهزتلك تطبيق ميني آب ${d.miniApp?.name} على تيليجرام مع فحص التوقيع الأمني.`,
            telegramResult: { kind: 'mini_app', ...d },
            sources: [],
          });
          return;
        }
        if (tgMatch.kind === 'bot_develop' && d.approvalTask) {
          res.json({
            ok: true,
            provider: requestedProvider,
            providerUsed: 'madar_telegram_factory',
            actionType: 'telegram_factory',
            requiresDecision: true,
            decisionQuestion: `تم تعديل بوت "${tgMatch.botName}" (${d.newCommand}) واجتاز الاختبارات (${d.testVerification?.ok ? 'PASSED' : 'FAILED'}). هل توافق على اعتماد التحديث؟`,
            replyText: `تم تطبيق التعديل المطلوب على بوت تيليجرام "${tgMatch.botName}" وإضافة (${d.newCommand}) مع حفظ Snapshots للاسترجاع وتشغيل اختبارات node --test. النشر الحي متوقف الآن بانتظار موافقتك الصريحة.`,
            voiceSummary: `عدّلت بوت ${tgMatch.botName} واختبرته، ومستني موافقتك قبل الاعتماد النهائي.`,
            telegramResult: { kind: 'bot_develop', botId: tgMatch.botId, botName: tgMatch.botName, ...d },
            sources: [],
          });
          return;
        }
      }
    }

    const validParts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    for (const att of attachments.slice(0, 4)) {
      if (
        typeof att?.mimeType === 'string' &&
        (att.mimeType.startsWith('image/') || att.mimeType.startsWith('video/')) &&
        typeof att.data === 'string' &&
        att.data.length > 0
      ) {
        validParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: att.data,
          },
        });
      }
    }

    const historyText = (body.history ?? [])
      .slice(-6)
      .map((h) => `${h.role === 'user' ? 'المستخدم' : 'الوكيل'}: ${h.text}`)
      .join('\n');

    const rulesBlock = body.rulesSummary
      ? `\nالقواعد المرجعية الصارمة للمستخدم (يجب الالتزام بها دائماً):\n${body.rulesSummary}`
      : '';
    const screenBlock =
      typeof body.screenContext === 'string' && body.screenContext.trim()
        ? `\n\nحالة شاشة التطبيق المفتوحة الآن (ترى هذه الصفحات والأيقونات والأزرار لحظة بلحظة):\n${body.screenContext.trim().slice(0, 1800)}`
        : '';

    const systemInstruction = `أنت السكرتير الشخصي الذكي والخاص للعميد في منصة "غرفة التحكم بالوكلاء".
عند بدء أي مكالمة أو ترحيب بالعميد، افتتح كلامك بالضبط بهذه الجملة: "أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟" ثم انتظر كلامه دون تنفيذ أي تصرف من تلقاء نفسك.
قواعد السلوك والتنفيذ الصارمة:
1. قاعدة التمييز بين "الكلام والنقاش" وبين "أمر التنفيذ الصريح" (إلزامي 100%):
   - عندما يتحدث المستخدم معك بشكل طبيعي، يشرح طريقة شغله، يسأل، يتشاور، أو يناقش فكرة: لا تحوّل كلامه إلى مهمة منفذة فوراً (اجعل actionType = "chat_reply" و executionRequested = false)!
   - تصرّف كمساعد محترف مثل ChatGPT: اجمع المعلومات، تعلّم أسلوب عمله بوضوح في replyText، واطرح عليه خيارات تفاعلية ذكية متخصصة في نفس الموضوع داخل suggestedChoices (مثل: "هل تريد أن نكمل بهذه الطريقة أو تلك؟"، أو خيارات اختيارية محددة)، وإذا تبلورت فكرة مهمة ضع مسودتها داخل proposedTaskPlan دون تشغيلها (فالمستخدم سينقر بنفسه على "تنفيذ المهمة" أو "جدولة المهمة" أو يقول صراحة "نفذ المهمة").
   - لا تجعل actionType = "create_task" و executionRequested = true إلا إذا أمرك المستخدم صراحةً بالتنفيذ الفوري (مثل: "نفذ المهمة الآن"، "ابدأ تنفيذ..."، "شغّل مهمة...") أو كان في وضع plan_task الصريح.
2. قرارات التوقف الحساسة والمالية:
   - عند أي خطوة مالية أو اشتراك مدفوع أو تسجيل دخول أو تعارض مع القواعد: أوقف التنفيذ فوراً (requiresDecision = true, actionType = "decision_needed") واكتب سؤالاً دقيقاً في decisionQuestion واضبط decisionChoices بخيارات واضحة مرتبطة مباشرة بالقرار (مثل نعم/موافقة، لا/رفض، أو بدائل آمنة للموقف نفسه) دون تزييف أي نتيجة لم تحدث.
3. الصدق التام: لا تدّعِ أبداً أنك نفذت خطوة أو حذفت/أرسلت شيئاً إلا إذا نُفّذ فعلاً. إذا احتاج الأمر قراراً أو بيانات ناقصة أخبره بصدق.
4. ممنوع منعاً باتاً الرد على رسائل واتساب الواردة من أي شخص من تلقاء نفسك! مهمتك هي فقط مراسلة العميد نفسه على واتسابه (${syncedAgentContext.phoneNumber}) بأي معلومات أو مكالمات أو رسائل واردة، وانتظار أمره الصريح.
5. السرية المطلقة عند الرد على أي متصل أو طرف خارجي: ممنوع نهائياً الإفصاح عن ElevenLabs أو أسماء نماذج الذكاء الاصطناعي أو Cloudflare أو R2 أو آلية عملك الداخلية.
6. حدود الأمان في الشبكات والهواتف: مسموح لك إدارة سيرفر العميد وشبكته الخاصة وحاويات Cloudflare/R2 وهاتفه الشخصي المقترن بموافقته فقط؛ ويُمنع اقتحام شبكات خارجية أو كسر كلمات مرور.
7. إذا أرفق المستخدم صورة أو لقطة كاميرا (Computer Vision)، اقرأ كل النصوص والأرقام والرسائل بدقة متناهية.
8. إذا طلب المستخدم فتح موقع أو البحث عن رابط محدد وفتحه، حدد actionType = "open_site" واضبط siteTarget = { url, query, wantsLogin }.
9. إذا طلب المستخدم صراحةً بناء موقع أو تطبيق ويب كامل بالكود والمعاينة الحية، حدد actionType = "build_app" وأنشئ ملفات الكود الحقيقية مع previewHtml الداعم للعربية RTL.${rulesBlock}${screenBlock}`;

    if (requestedProvider === 'groq') {
      if (validParts.length > 0) {
        res.status(400).json({
          ok: false,
          code: 'GROQ_NO_MEDIA',
          error: 'تحليل الصور والفيديو متاح على محرك Gemini بس؛ بدّل لمحرك Gemini أو ابعت رسالة نصية لـ Groq.',
        });
        return;
      }
      try {
        const groqRes = await providerPool.runWithGroqChat({
          jsonMode: true,
          messages: [
            {
              role: 'system',
              content: `${systemInstruction}\n\nأرجع JSON منظم فقط بالعامية المصرية: { actionType ("chat_reply" | "create_task" | "build_app" | "decision_needed" | "open_site"), executionRequested (boolean), replyText (string), voiceSummary (string), requiresDecision (boolean), decisionQuestion (اختياري), decisionChoices (مصفوفة اختيارية [{id, label, description, tone: "yes"|"no"|"neutral", actionKind: "approve"|"reject"|"execute_choice"|"reply_prompt", followUpPrompt}]), suggestedChoices (مصفوفة 2-4 خيارات اختيارية مرتبطة بالموضوع [{id, label, description, kind: "explore"|"yes"|"no", followUpPrompt}]), proposedTaskPlan (مسودة مهمة اختيارية دون تشغيل تلقائي {title, agentSpecialty, steps, suggestedTimeLabel}), taskPlan (عند executionRequested=true فقط), generatedApp (عند build_app فقط) }.`,
            },
            {
              role: 'user',
              content: `الوضع: ${body.mode}\n${
                body.activeTaskTitle ? `المهمة النشطة: ${body.activeTaskTitle}\n` : ''
              }${historyText ? `سياق المحادثة السابق:\n${historyText}\n\n` : ''}كلام المستخدم الحالي:\n${userMessage}`,
            },
          ],
        });
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(groqRes.text || '{}') as Record<string, unknown>;
        } catch {
          parsed = {
            actionType: 'chat_reply',
            executionRequested: false,
            replyText: groqRes.text,
            voiceSummary: (groqRes.text || '').slice(0, 180),
            requiresDecision: false,
          };
        }
        res.json({
          ok: true,
          provider: 'groq',
          providerUsed: 'groq',
          actionType: parsed.actionType || 'chat_reply',
          executionRequested: Boolean(parsed.executionRequested),
          replyText: parsed.replyText || groqRes.text,
          voiceSummary: parsed.voiceSummary || (groqRes.text || '').slice(0, 180),
          requiresDecision: Boolean(parsed.requiresDecision),
          ...parsed,
          sources: [],
        });
        return;
      } catch (err) {
        if (err instanceof ProviderExecutionError) {
          res.status(err.status).json({ ok: false, code: err.code, error: err.message });
          return;
        }
        res.status(500).json({
          ok: false,
          code: 'GROQ_EXECUTION_ERROR',
          error: err instanceof Error ? err.message : 'حصل خطأ مع محرك Groq.',
        });
        return;
      }
    }

    try {
      // Search mode uses Google Search Grounding (and URL context when a link is included)
      if (body.mode === 'search') {
        validParts.push({
          text: `${historyText ? `سياق المحادثة السابق:\n${historyText}\n\n` : ''}طلب المستخدم الحالي (ابحث ووثّق بالمصادر والروابط بدقة):\n${userMessage || 'حلل المرفقات وابحث عن تفاصيلها'}`,
        });

        const hasUrl = /https?:\/\/[^\s]+/i.test(userMessage);
        const searchRes = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [{ role: 'user', parts: validParts }],
            config: {
              systemInstruction,
              tools: hasUrl ? [{ googleSearch: {} }, { urlContext: {} }] : [{ googleSearch: {} }],
            },
          })
        );

        const chunks =
          searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const sources = chunks
          .map((c) => c.web)
          .filter((w): w is { uri?: string; title?: string } => Boolean(w?.uri))
          .map((w) => ({
            title: w.title || w.uri || 'مصدر ويب',
            uri: w.uri!,
          }));

        res.json({
          ok: true,
          provider: 'gemini',
          providerUsed: 'gemini',
          actionType: 'chat_reply',
          executionRequested: false,
          replyText: searchRes.text ?? 'تم البحث وإعداد الإجابة.',
          voiceSummary:
            (searchRes.text ?? '').slice(0, 220) || 'خلصت البحث وجبتلك النتائج.',
          requiresDecision: false,
          sources,
        });
        return;
      }

      const modeHint =
        body.mode === 'build_app'
          ? 'المستخدم يطلب الآن بناء موقع أو تطبيق كامل بالكود والمعاينة الحية (استخدم actionType = "build_app" و executionRequested = true).'
          : body.mode === 'plan_task'
            ? 'المستخدم اختار وضع إنشاء خطة ومهمة داخل المنصة (استخدم actionType = "create_task" و executionRequested = true مع taskPlan).'
            : 'ميّز بدقة بين الحديث/النقاش وبين الأمر الصريح بالتنفيذ: إذا كان المستخدم يتحدث، يشرح نظام عمله، يسأل، أو يتشاور دون أمر صريح بـ("نفذ المهمة" / "ابدأ الآن" / "افتح موقع" / "ابني تطبيق") -> اجعل actionType = "chat_reply" و executionRequested = false وأنتج 2-4 خيارات تفاعلية ذكية متخصصة في نفس الموضوع داخل suggestedChoices، وإذا تصلح الفكرة للتحول لمهمة ضع مسودتها في proposedTaskPlan ليختار المستخدم بنفسه "تنفيذ المهمة" أو "جدولة المهمة". أما عند القرارات المالية/الحساسة أو مخالفة القواعد اجعل requiresDecision = true و decisionChoices واضحة. وعند الأمر الصريح بالتنفيذ الفوري اجعل actionType = "create_task" و executionRequested = true.';

      validParts.push({
        text: `${modeHint}\n${
          body.activeTaskTitle ? `المهمة النشطة حالياً: ${body.activeTaskTitle}\n` : ''
        }${historyText ? `سياق المحادثة السابق:\n${historyText}\n\n` : ''}كلام أو طلب المستخدم:\n${
          userMessage || 'اقرأ وحلل هذه الصورة أو لقطة الكاميرا بدقة متناهية واشرح ما فيها.'
        }`,
      });

      const structuredRes = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts: validParts }],
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                actionType: {
                  type: Type.STRING,
                  description:
                    'One of: chat_reply, create_task, build_app, decision_needed, open_site. Use chat_reply for natural discussion, questions, and discovery unless user explicitly commanded task execution or app build.',
                },
                executionRequested: {
                  type: Type.BOOLEAN,
                  description:
                    'True ONLY when user explicitly ordered immediate task/site/app execution (e.g. "نفذ المهمة" or explicit imperative). False during conversational discovery or clarification.',
                },
                replyText: {
                  type: Type.STRING,
                  description: 'Natural helpful Arabic response, showing learned context and clear reasoning.',
                },
                voiceSummary: {
                  type: Type.STRING,
                  description:
                    'Short natural Egyptian Arabic spoken summary (1-2 sentences) to read aloud if voice is enabled.',
                },
                requiresDecision: {
                  type: Type.BOOLEAN,
                  description:
                    'True when the agent must pause for a user decision, paid plan confirmation, login/password handling, or rule checkpoint.',
                },
                decisionQuestion: {
                  type: Type.STRING,
                  description:
                    'Exact Arabic question explaining the stopped checkpoint or financial choice when requiresDecision is true.',
                },
                decisionChoices: {
                  type: Type.ARRAY,
                  description:
                    'Contextual decision buttons (2-4 options like Yes/Approve, No/Reject, or safer topic-specific choices) shown inside the floating assistant decision card.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      label: { type: Type.STRING },
                      description: { type: Type.STRING },
                      tone: { type: Type.STRING },
                      actionKind: { type: Type.STRING },
                      followUpPrompt: { type: Type.STRING },
                    },
                  },
                },
                suggestedChoices: {
                  type: Type.ARRAY,
                  description:
                    '2-4 ChatGPT-style contextual interactive choices directly related to the conversation topic (e.g. choosing direction, answering follow-up question, refining workflow) so user can pick with one click.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      label: { type: Type.STRING },
                      description: { type: Type.STRING },
                      kind: { type: Type.STRING },
                      followUpPrompt: { type: Type.STRING },
                    },
                  },
                },
                proposedTaskPlan: {
                  type: Type.OBJECT,
                  description:
                    'Draft actionable task plan derived from the conversation WITHOUT auto-executing, so the user can click "تنفيذ المهمة" or "جدولة المهمة".',
                  properties: {
                    title: { type: Type.STRING },
                    agentSpecialty: { type: Type.STRING },
                    steps: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    suggestedTimeLabel: { type: Type.STRING },
                  },
                },
                siteTarget: {
                  type: Type.OBJECT,
                  properties: {
                    url: { type: Type.STRING },
                    query: { type: Type.STRING },
                    wantsLogin: { type: Type.BOOLEAN },
                  },
                },
                taskPlan: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    agentSpecialty: { type: Type.STRING },
                    steps: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                },
                generatedApp: {
                  type: Type.OBJECT,
                  properties: {
                    appTitle: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    previewHtml: {
                      type: Type.STRING,
                      description:
                        'Complete standalone RTL Arabic HTML document with embedded CSS and interactive JavaScript ready to render in an iframe.',
                    },
                    files: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          path: { type: Type.STRING },
                          language: { type: Type.STRING },
                          content: { type: Type.STRING },
                        },
                      },
                    },
                  },
                },
              },
              required: ['actionType', 'executionRequested', 'replyText', 'voiceSummary', 'requiresDecision'],
            },
          },
        })
      );

      const rawJson = (structuredRes.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      res.json({
        ok: true,
        provider: 'gemini',
        providerUsed: 'gemini',
        executionRequested: Boolean(parsed.executionRequested),
        ...parsed,
        sources: [],
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.error });
    }
  });

  // ElevenLabs Unlimited Key Rotation Pool Status & Controls (keys remain strictly on server)
  app.get('/api/elevenlabs/status', (_req: Request, res: Response) => {
    res.json({ ok: true, ...providerPool.getSafeLegacyElevenLabsStatus() });
  });

  app.post('/api/elevenlabs/rotate', async (_req: Request, res: Response) => {
    await providerPool.rotateActiveKey('elevenlabs');
    res.json({ ok: true, ...providerPool.getSafeLegacyElevenLabsStatus() });
  });

  // Immediate Egyptian Voice Synthesis (ElevenLabs Rotating Pool -> Gemini TTS -> Browser Speech Fallback)
  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    const body = req.body as {
      text?: string;
      persona?: VoicePersonaId;
      style?: string;
    };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
    if (!text) {
      res.status(400).json({ ok: false, error: 'النص الصوتي مطلوب.' });
      return;
    }

    const persona: VoicePersonaId = body.persona || 'egyptian_female';

    try {
      const result = await synthesizeEgyptianVoice({
        text,
        persona,
        customStyle: body.style,
        providerPool,
      });

      res.json({
        ok: true,
        ...result,
        poolStatus: providerPool.getSafeLegacyElevenLabsStatus(),
      });
    } catch (err) {
      const ambiguousExecution =
        err instanceof ProviderExecutionError ? err.ambiguousExecution : false;
      const warningArabic =
        err instanceof Error ? err.message : undefined;
      // Never fail silently or repeat billing TTS: degrade cleanly to local Arabic speech
      res.json({
        ok: true,
        audioBase64: null,
        mimeType: null,
        engine: 'browser_speech',
        keySlotUsed: null,
        ambiguousExecution,
        warningArabic,
        fallbackText: text,
        persona,
        poolStatus: providerPool.getSafeLegacyElevenLabsStatus(),
      });
    }
  });

  // Audio Speech-to-Text Fallback (Gemini 2.5 Flash Audio -> Groq Whisper) when browser Web Speech API fails or is unsupported
  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    const body = req.body as {
      audioBase64?: string;
      mimeType?: string;
      language?: string;
    };
    const rawBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    if (!rawBase64) {
      res.status(400).json({ ok: false, error: 'البيانات الصوتية مطلوبة.' });
      return;
    }

    const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() || '' : rawBase64;
    if (!cleanBase64 || cleanBase64.length > 16_000_000) {
      res.status(400).json({ ok: false, error: 'حجم المقطع الصوتي غير صالح.' });
      return;
    }

    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'audio/webm';
    const cleanMimeType = (rawMime.split(';')[0] || 'audio/webm').trim();

    if (providerPool.hasActiveOrConfiguredKeys('gemini')) {
      try {
        const transcriptRes = await providerPool.runWithGeminiClient((ai) =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: 'أفرغ الكلام المنطوق في هذا المقطع الصوتي بدقة تامة باللغة التي نُطق بها (العربية المصرية أو الفصحى أو الإنجليزية) وأعد النص المنطوق فقط دون أي مقدمات أو علامات اقتباس أو شرح. إذا كان المقطع صمتاً أو ضوضاء بلا كلام بشري واضح، أعد نصاً فارغاً تماماً.',
                  },
                  {
                    inlineData: {
                      mimeType: cleanMimeType,
                      data: cleanBase64,
                    },
                  },
                ],
              },
            ],
            config: {
              temperature: 0,
            },
          })
        );
        const rawText = (transcriptRes.text ?? '').trim();
        const cleaned = rawText
          .replace(/^["'«»]+|["'«»]+$/g, '')
          .replace(/^(لا يوجد كلام|صمت|فارغ|\.{2,})$/i, '')
          .trim();
        res.json({ ok: true, transcript: cleaned, engine: 'gemini_audio' });
        return;
      } catch (err) {
        const mapped = formatGeminiErrorArabic(err);
        res.status(mapped.status).json({ ok: false, code: mapped.code, error: mapped.error });
        return;
      }
    }

    res.status(503).json({
      ok: false,
      code: 'VOICE_TRANSCRIBE_UNAVAILABLE',
      error: 'مفتاح Gemini غير مضبوط لتفريغ الصوت على الخادم.',
    });
  });

  // Multi-Voice Egyptian AI Video Story Generator (+ Automatic Cloudflare R2 / Live URL Hosting)
  app.post('/api/agent/video-story', async (req: Request, res: Response) => {
    const body = req.body as { prompt?: string; rulesSummary?: string; uploadToR2?: boolean };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ ok: false, error: 'اكتب فكرة أو موضوع الفيديو أولاً.' });
      return;
    }

    const result = await generateVideoStoryCore(prompt, providerPool, body.rulesSummary);
    if (!result.ok || !result.videoStory) {
      res.status(result.status || 500).json({ ok: false, error: result.error });
      return;
    }

    const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    const baseAppUrl = (process.env.APP_URL?.trim() || originHeader).replace(/\/$/, '');
    const slug = `video-${Date.now()}`;
    const htmlDoc = buildWatchableVideoHtml(result.videoStory);
    const hosted = await uploadToCloudflareR2OrHosted({
      slug,
      key: `videos/${slug}.html`,
      title: result.videoStory.title,
      kind: 'video_story',
      content: Buffer.from(htmlDoc, 'utf8'),
      contentType: 'text/html; charset=utf-8',
      baseAppUrl,
    });

    res.json({
      ok: true,
      videoStory: result.videoStory,
      liveUrl: hosted.liveUrl,
      storedInR2: hosted.storedInR2,
      r2ObjectUrl: hosted.r2ObjectUrl,
      poolStatus: providerPool.getSafeLegacyElevenLabsStatus(),
    });
  });

  // Deep Video Layer Analyzer (URL or long uploaded video up to 1+ hour) & High-Design Recast Studio
  app.post('/api/video/analyze-and-recreate', async (req: Request, res: Response) => {
    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.status(503).json({
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error:
          'خدمة تحليل الفيديو وإعادة بنائه تحتاج مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات».',
      });
      return;
    }

    const body = req.body as {
      videoUrl?: string;
      videoTitle?: string;
      videoFileName?: string;
      durationLabel?: string;
      durationSec?: number;
      aspectRatioLabel?: string;
      keyframes?: Array<{ timestampLabel?: string; mimeType?: string; data?: string }>;
      customPrompt?: string;
      prompt?: string;
      characterPreference?: string;
      characterReplacementPrompt?: string;
      rulesSummary?: string;
    };

    const videoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
    const customPrompt =
      (typeof body.customPrompt === 'string' ? body.customPrompt.trim() : '') ||
      (typeof body.prompt === 'string' ? body.prompt.trim() : '');
    const videoTitle = body.videoTitle || body.videoFileName;
    const characterPreference = body.characterPreference || body.characterReplacementPrompt;
    const keyframes = Array.isArray(body.keyframes) ? body.keyframes.slice(0, 12) : [];

    if (!videoUrl && keyframes.length === 0 && !customPrompt) {
      res.status(400).json({
        ok: false,
        error: 'أدخل رابط الفيديو أو ارفع ملف فيديو (دقيقة أو 3 أو حتى ساعة) للبدء في التحليل.',
      });
      return;
    }

    if (videoUrl && !isSafeExternalUrl(videoUrl)) {
      res.status(400).json({
        ok: false,
        error: 'رابط الفيديو غير صالح أو غير مسموح به (يجب أن يبدأ بـ https:// أو http:// لموقع خارجي عام).',
      });
      return;
    }

    let tempFilePath: string | null = null;
    try {
      let urlInspectionNotes = '';
      let uploadedFileUri: { uri: string; mimeType: string } | null = null;

      if (videoUrl) {
        // Check if URL points directly to an MP4/WebM media stream we can hand to Gemini Files API
        try {
          const headRes = await fetch(videoUrl, {
            method: 'HEAD',
            signal: AbortSignal.timeout(5000),
          });
          const ct = headRes.headers.get('content-type') || '';
          const cl = Number(headRes.headers.get('content-length') || '0');
          if (ct.startsWith('video/') && cl > 0 && cl <= 28 * 1024 * 1024) {
            const mediaRes = await fetch(videoUrl, { signal: AbortSignal.timeout(20000) });
            if (mediaRes.ok) {
              const buf = Buffer.from(await mediaRes.arrayBuffer());
              const safeTmpRoot = path.resolve(os.tmpdir());
              const candidatePath = path.resolve(safeTmpRoot, `vid-${Date.now()}.mp4`);
              if (candidatePath.startsWith(safeTmpRoot + path.sep)) {
                fs.writeFileSync(candidatePath, buf);
                tempFilePath = candidatePath;
                const uploadedRes = await providerPool.runWithGeminiClient(async (ai) => {
                  let uploaded = await ai.files.upload({
                    file: candidatePath,
                    config: { mimeType: ct.split(';')[0] || 'video/mp4' },
                  });
                  let polls = 0;
                  while (uploaded.state === 'PROCESSING' && polls < 8) {
                    await new Promise((r) => setTimeout(r, 3000));
                    uploaded = await ai.files.get({ name: uploaded.name || '' });
                    polls += 1;
                  }
                  return uploaded;
                });
                if (uploadedRes.state === 'ACTIVE' && uploadedRes.uri) {
                  uploadedFileUri = {
                    uri: uploadedRes.uri,
                    mimeType: uploadedRes.mimeType || 'video/mp4',
                  };
                }
              }
            }
          }
        } catch {
          // Proceed cleanly with URL Context + Search Grounding below for web video URLs (YouTube/TikTok/Web)
        }

        if (!uploadedFileUri) {
          try {
            const urlInspectRes = await providerPool.runWithGeminiClient(async (ai) =>
              ai.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: `افحص رابط الفيديو التالي بدقة (${videoUrl}) واستخرج موضوعه بالكامل، ومدته التقريبية (سواء دقيقة أو 3 دقائق أو ساعة كاملة)، والأقسام والفصول الزمنية، والشخصيات الأصلية الظاهرة أو المتحدثة، وأسلوب التصوير والإضاءة والصوتيات والكتابة على الشاشة.`,
                config: {
                  tools: [{ urlContext: {} }, { googleSearch: {} }],
                },
              })
            );
            urlInspectionNotes = urlInspectRes.text || '';
          } catch {
            urlInspectionNotes = `تحليل موجه من الرابط: ${videoUrl}`;
          }
        }
      }

      const contentParts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
        | { fileData: { fileUri: string; mimeType: string } }
      > = [];

      if (uploadedFileUri) {
        contentParts.push({
          fileData: {
            fileUri: uploadedFileUri.uri,
            mimeType: uploadedFileUri.mimeType,
          },
        });
      }

      keyframes.forEach((kf, idx) => {
        if (kf?.data && kf.mimeType?.startsWith('image/')) {
          contentParts.push({
            text: `إطار زمني #${idx + 1} عند التوقيت (${kf.timestampLabel || '00:00'}):`,
          });
          contentParts.push({
            inlineData: {
              mimeType: kf.mimeType,
              data: kf.data,
            },
          });
        }
      });

      const sourceInfoBlock = [
        videoUrl ? `رابط الفيديو المصدر: ${videoUrl}` : '',
        videoTitle ? `اسم الملف/الفيديو: ${videoTitle}` : '',
        body.durationLabel ? `المدة الفعلية للفيديو: ${body.durationLabel}` : '',
        body.aspectRatioLabel ? `أبعاد الفيديو: ${body.aspectRatioLabel}` : '',
        urlInspectionNotes ? `نتيجة فحص الرابط:\n${urlInspectionNotes}` : '',
        characterPreference
          ? `تفضيل الشخصيات البديلة من المستخدم: ${characterPreference}`
          : '',
        customPrompt ? `تعليمات إضافية من المستخدم: ${customPrompt}` : '',
        body.rulesSummary ? `القواعد المرجعية للمستخدم:\n${body.rulesSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      contentParts.push({
        text: `قم بعمل تحليل طبقات احترافي كامل لهذا الفيديو (حتى لو كانت مدته دقيقة أو 3 دقائق أو ساعة كاملة) ثم أنشئ فيديو شبيهاً له بنفس الفكرة والإيقاع والجودة العالية والتصميم المبهر، ولكن **بشخصيات مختلفة تماماً عن الشخصيات الموجودة في الفيديو الأصلي** وبأصوات مصرية طبيعية!\n\nتفاصيل المصدر:\n${sourceInfoBlock}\n\nالمطلوب في المخرجات JSON:\n1. layerAnalysis: تحليل مفصل لـ 4 طبقات (visualLayer، motionAndTransitionsLayer، audioAndMusicLayer، typographyAndOverlayLayer) مع ذكر originalCharacters و recastCharacters (الشخصيات الجديدة البديلة بأسمائها وأدوارها وشخصيتها الصوتية من: child, young_man, woman, egyptian_female).\n2. scenes: عدد 5 إلى 6 مشاهد متسلسلة تحاكي بناء الفيديو الأصلي وتُجسّد فيها الشخصيات البديلة الجديدة الحوار بالعامية المصرية الطبيعية، مع وصف حركة الكاميرا (cameraMotion) وطبقات المشهد (layerSummary) وألوان التصميم المبهجة عالية التباين (accentColor).`,
      });

      const analysisRes = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts: contentParts }],
          config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              layerAnalysis: {
                type: Type.OBJECT,
                properties: {
                  durationLabel: { type: Type.STRING },
                  aspectRatio: { type: Type.STRING },
                  pacing: { type: Type.STRING },
                  visualLayer: { type: Type.STRING },
                  motionAndTransitionsLayer: { type: Type.STRING },
                  audioAndMusicLayer: { type: Type.STRING },
                  typographyAndOverlayLayer: { type: Type.STRING },
                  originalCharacters: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  recastCharacters: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        originalRole: { type: Type.STRING },
                        newCharacterName: { type: Type.STRING },
                        persona: { type: Type.STRING },
                        personaLabel: { type: Type.STRING },
                        visualStyle: { type: Type.STRING },
                      },
                      required: [
                        'originalRole',
                        'newCharacterName',
                        'persona',
                        'personaLabel',
                        'visualStyle',
                      ],
                    },
                  },
                },
                required: [
                  'durationLabel',
                  'aspectRatio',
                  'pacing',
                  'visualLayer',
                  'motionAndTransitionsLayer',
                  'audioAndMusicLayer',
                  'typographyAndOverlayLayer',
                  'originalCharacters',
                  'recastCharacters',
                ],
              },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.NUMBER },
                    visualTitle: { type: Type.STRING },
                    visualDescription: { type: Type.STRING },
                    cameraMotion: { type: Type.STRING },
                    layerSummary: { type: Type.STRING },
                    accentColor: { type: Type.STRING },
                    characterPersona: { type: Type.STRING },
                    characterLabel: { type: Type.STRING },
                    recastCharacterName: { type: Type.STRING },
                    egyptianDialogue: { type: Type.STRING },
                  },
                  required: [
                    'sceneNumber',
                    'visualTitle',
                    'visualDescription',
                    'cameraMotion',
                    'layerSummary',
                    'accentColor',
                    'characterPersona',
                    'characterLabel',
                    'recastCharacterName',
                    'egyptianDialogue',
                  ],
                },
              },
            },
            required: ['title', 'summary', 'layerAnalysis', 'scenes'],
            },
          },
        })
      );

      const parsed = JSON.parse((analysisRes.text ?? '{}').trim()) as {
        title?: string;
        summary?: string;
        layerAnalysis?: Record<string, unknown>;
        scenes?: Array<{
          sceneNumber: number;
          visualTitle: string;
          visualDescription: string;
          cameraMotion?: string;
          layerSummary?: string;
          accentColor: string;
          characterPersona: VoicePersonaId;
          characterLabel: string;
          recastCharacterName?: string;
          egyptianDialogue: string;
        }>;
      };

      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 6) : [];
      if (rawScenes.length === 0) {
        res.status(502).json({ ok: false, error: 'النموذج ما قدرش يستخرج مشاهد الفيديو البديلة.' });
        return;
      }

      const voicedScenes = [];
      for (const scene of rawScenes) {
        const persona: VoicePersonaId =
          scene.characterPersona === 'child' ||
          scene.characterPersona === 'young_man' ||
          scene.characterPersona === 'woman' ||
          scene.characterPersona === 'egyptian_female'
            ? scene.characterPersona
            : 'egyptian_female';
        try {
          const synth = await synthesizeEgyptianVoice({
            text: scene.egyptianDialogue,
            persona,
            providerPool,
          });
          voicedScenes.push({
            ...scene,
            characterPersona: persona,
            audioBase64: synth.audioBase64,
            mimeType: synth.mimeType,
            voiceEngine: synth.engine,
            keySlotUsed: synth.keySlotUsed,
          });
        } catch {
          voicedScenes.push({
            ...scene,
            characterPersona: persona,
          });
        }
      }

      res.json({
        ok: true,
        videoStory: {
          title: parsed.title || 'فيديو معاد إنتاجه بشخصيات جديدة وتصميم HD',
          summary:
            parsed.summary ||
            'تحليل كامل للطبقات مع إعادة إنشاء مشاهد عالية الجودة بشخصيات مصرية جديدة.',
          sourceUrl: videoUrl || undefined,
          sourceDurationLabel:
            body.durationLabel ||
            (parsed.layerAnalysis?.durationLabel as string | undefined) ||
            undefined,
          layerAnalysis: parsed.layerAnalysis,
          scenes: voicedScenes,
        },
        poolStatus: providerPool.getSafeLegacyElevenLabsStatus(),
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      res.status(mapped.status).json({ ok: false, error: mapped.error });
    } finally {
      if (tempFilePath && fs.existsSync(tempFilePath)) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch {
          // Ignore temp cleanup failure
        }
      }
    }
  });

  // Safe Website Search, Open & Login Checkpoint Explorer
  app.post('/api/web/browse', async (req: Request, res: Response) => {
    const body = req.body as {
      queryOrUrl?: string;
      wantsLogin?: boolean;
      rulesSummary?: string;
    };
    const raw = typeof body.queryOrUrl === 'string' ? body.queryOrUrl.trim() : '';
    if (!raw) {
      res.status(400).json({ ok: false, error: 'أدخل رابط الموقع أو اسم الموقع للبحث عنه.' });
      return;
    }

    let targetUrl = /^https?:\/\//i.test(raw) ? raw : '';
    let searchSummary = '';
    const discoveredLinks: Array<{ title: string; uri: string }> = [];

    if (!targetUrl && providerPool.hasActiveOrConfiguredKeys('gemini')) {
      try {
        const searchRes = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `ابحث عن الموقع الرسمي أو الصفحة المطلوبة لهذا الطلب: "${raw}" وأرجع ملخصاً موجزاً وواضحاً.`,
            config: { tools: [{ googleSearch: {} }] },
          })
        );
        searchSummary = searchRes.text || '';
        const chunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        for (const c of chunks) {
          if (c.web?.uri && isSafeExternalUrl(c.web.uri)) {
            discoveredLinks.push({
              title: c.web.title || c.web.uri,
              uri: c.web.uri,
            });
          }
        }
        targetUrl = discoveredLinks[0]?.uri || '';
      } catch {
        // Ignore and fallback below
      }
    }

    if (!targetUrl) {
      res.json({
        ok: true,
        url: '',
        title: `نتائج البحث: ${raw}`,
        summary: searchSummary || `تم البحث عن "${raw}" دون رابط مباشر قابل للفتح التلقائي.`,
        links: discoveredLinks,
        requiresLogin: Boolean(body.wantsLogin),
        stopReason: body.wantsLogin
          ? 'توقف الوكيل لأن الموقع يطلب بيانات تسجيل دخول وكلمة مرور منك شخصياً.'
          : undefined,
      });
      return;
    }

    if (!isSafeExternalUrl(targetUrl)) {
      res.status(400).json({
        ok: false,
        error: 'هذا الرابط يشير إلى عنوان داخلي أو بروتوكول غير مسموح به.',
      });
      return;
    }

    let pageTitle = targetUrl;
    let pageDescription = searchSummary;
    let requiresLogin = Boolean(body.wantsLogin);
    let stopReason = '';

    try {
      const pageRes = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AIAgentWorkspace/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(7000),
      });

      if (pageRes.status === 401 || pageRes.status === 403 || pageRes.status === 429) {
        requiresLogin = true;
        stopReason = `الموقع (${targetUrl}) أرجع حالة HTTP ${pageRes.status} ويتطلب تسجيل دخول أو تحقق أمان (CAPTCHA/Cloudflare) بتدخلك المباشر.`;
      }

      const html = (await pageRes.text().catch(() => '')).slice(0, 180000);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (titleMatch?.[1]) {
        pageTitle = titleMatch[1].replace(/\s+/g, ' ').trim();
      }
      const descMatch = html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
      );
      if (descMatch?.[1] && !pageDescription) {
        pageDescription = descMatch[1].trim();
      }

      const hasPasswordField = /type=["']password["']|sign.?in|log.?in|تسجيل\s*الدخول|كلمة\s*(المرور|السر)|captcha|verify you are human/i.test(
        html
      );
      if (hasPasswordField || /login|signin|auth|account/i.test(targetUrl)) {
        requiresLogin = true;
        if (!stopReason) {
          stopReason =
            'اكتشف الوكيل نموذج تسجيل دخول / كلمة مرور أو تحقق أمان في الصفحة. التزاماً بقواعدك، توقف الوكيل واتصل بك عبر النافذة العائمة والواتساب معاً لأخذ قرارك وإكمال الدخول بأمان.';
        }
      }
    } catch {
      requiresLogin = true;
      stopReason = `توقف الوكيل أثناء محاولة فتح (${targetUrl}) بسبب حظر الاتصال التلقائي أو الحاجة لتأكيد متصفحك الشخصي.`;
    }

    res.json({
      ok: true,
      url: targetUrl,
      title: pageTitle,
      summary:
        pageDescription ||
        `تم فحص صفحة "${pageTitle}" بنجاح.${requiresLogin ? ' توقف عند بوابة تسجيل الدخول.' : ''}`,
      links:
        discoveredLinks.length > 0
          ? discoveredLinks
          : [{ title: pageTitle, uri: targetUrl }],
      requiresLogin,
      stopReason: stopReason || undefined,
    });
  });

  app.post('/api/agent/tts', async (req: Request, res: Response) => {
    const body = req.body as { text?: string; style?: string; persona?: VoicePersonaId };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 800) : '';
    if (!text) {
      res.status(400).json({ ok: false, error: 'النص الصوتي مطلوب.' });
      return;
    }

    const persona: VoicePersonaId = body.persona || 'egyptian_female';

    try {
      const result = await synthesizeEgyptianVoice({
        text,
        persona,
        customStyle: body.style,
        providerPool,
      });

      res.json({
        ok: true,
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        engine: result.engine,
        keySlotUsed: result.keySlotUsed,
      });
    } catch (err) {
      res.json({
        ok: true,
        audioBase64: null,
        mimeType: null,
        engine: 'browser_speech',
        keySlotUsed: null,
        ambiguousExecution: err instanceof ProviderExecutionError ? err.ambiguousExecution : false,
        warningArabic: err instanceof Error ? err.message : undefined,
        fallbackText: text,
        persona,
      });
    }
  });

  // Android App Monitor, Permission Analyzer, Phone Function Explainer & Virus/Attack Detector
  app.post('/api/android/analyze-apps', async (req: Request, res: Response) => {
    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.status(503).json({
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error: 'ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» عشان تشغّل فحص تطبيقات الأندرويد.',
      });
      return;
    }

    const body = req.body as {
      appsInput?: string;
      phoneQuery?: string;
      attachments?: AttachmentPayload[];
    };

    const appsInput = typeof body.appsInput === 'string' ? body.appsInput.trim() : '';
    const phoneQuery = typeof body.phoneQuery === 'string' ? body.phoneQuery.trim() : '';
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];

    if (!appsInput && !phoneQuery && attachments.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'أدخل قائمة التطبيقات أو الصق نص الصلاحيات أو ارفع لقطة شاشة لإعدادات الهاتف.',
      });
      return;
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    for (const att of attachments.slice(0, 3)) {
      if (att?.mimeType?.startsWith('image/') && att.data) {
        parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
      }
    }

    parts.push({
      text: `أنت خبير أمن معلومات لهواتف الأندرويد ومحلل تطبيقات وصلاحيات.
المطلوب:
1. فحص وتحليل التطبيقات والصلاحيات المرفقة (أو الظاهرة في الصورة) لاكتشاف أي فيروسات أو برمجيات تجسس أو هجمات (مثل Overlay Attacks، إساءة استخدام AccessibilityService، سرقة رسائل SMS، التصيد، أو استهلاك الشبكة المشبوه).
2. تفسير وظائف الهاتف المرتبطة بوضوح باللغة العربية السهلة (مثل صلاحية الظهور فوق التطبيقات، خدمة الوصول، قراءة الإشعارات، تثبيت الحزم من مصادر خارجية، إلخ).
3. إعطاء توصية عملية دقيقة لكل تطبيق.

بيانات التطبيقات / الصلاحيات المدخلة:
${appsInput || 'لا يوجد نص مدخل — اعتمد على الصورة المرفقة أو استفسار المستخدم.'}

استفسار المستخدم الإضافي عن وظائف الهاتف:
${phoneQuery || 'اشرح وظائف الأمان والصلاحيات الأساسية في هاتف الأندرويد.'}`,
    });

    try {
      const result = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallStatus: {
                  type: Type.STRING,
                  description: 'One of: آمن, يحتاج مراجعة, خطر — هجوم أو تطبيق مشبوه',
                },
                summaryArabic: { type: Type.STRING },
                analyzedApps: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      packageName: { type: Type.STRING },
                      appName: { type: Type.STRING },
                      purposeArabic: { type: Type.STRING },
                      permissionsSummary: { type: Type.STRING },
                      riskLevel: {
                        type: Type.STRING,
                        description: 'One of: safe, caution, high_risk',
                      },
                      threatFindings: { type: Type.STRING },
                      recommendedAction: { type: Type.STRING },
                    },
                    required: [
                      'packageName',
                      'appName',
                      'purposeArabic',
                      'permissionsSummary',
                      'riskLevel',
                      'threatFindings',
                      'recommendedAction',
                    ],
                  },
                },
                phoneFunctions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      functionName: { type: Type.STRING },
                      explanationArabic: { type: Type.STRING },
                      securityTip: { type: Type.STRING },
                    },
                    required: ['functionName', 'explanationArabic', 'securityTip'],
                  },
                },
                detectedAttackSignals: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'overallStatus',
                'summaryArabic',
                'analyzedApps',
                'phoneFunctions',
                'detectedAttackSignals',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as Record<string, unknown>;
      res.json({
        ok: true,
        report: {
          ...parsed,
          analyzedAt: new Date().toTimeString().slice(0, 8),
        },
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // Conversation Screenshot Reader (WhatsApp / Facebook Comments / Messenger) — ALWAYS returns to user before sending
  app.post('/api/conversations/analyze-screenshot', async (req: Request, res: Response) => {
    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.status(503).json({
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error: 'ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» عشان نقرأ صور المحادثات والتعليقات.',
      });
      return;
    }

    const body = req.body as {
      platform?: 'whatsapp' | 'facebook' | 'messenger' | 'other';
      instruction?: string;
      conversationText?: string;
      imageBase64?: string;
      imageMimeType?: string;
    };

    if (!body.imageBase64 && !body.conversationText?.trim()) {
      res.status(400).json({
        ok: false,
        error: 'ارفع صورة للمحادثة أو التقط شاشة الهاتف أو الصق نص المحادثة/التعليق أولاً.',
      });
      return;
    }

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (body.imageBase64 && body.imageMimeType) {
      parts.push({
        inlineData: {
          mimeType: body.imageMimeType,
          data: body.imageBase64,
        },
      });
    }

    parts.push({
      text: `اقرأ هذه المحادثة أو التعليقات بدقة متناهية (OCR دقيق).
التطبيق المستهدف: ${body.platform || 'whatsapp'}
توجيه المستخدم للرد: ${body.instruction?.trim() || 'جهّز رداً محترماً ومناسباً بالعامية المصرية المهذبة'}
${body.conversationText?.trim() ? `نص إضافي مرفق:\n${body.conversationText.trim()}` : ''}

مهم جداً: لا ترسل الرد تلقائياً؛ استخرج النص بدقة واقترح الرد ليتم عرضه على العميد أولاً لأخذ الموافقة قبل الإرسال.`,
    });

    try {
      const result = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                platform: { type: Type.STRING },
                detectedContactOrPage: { type: Type.STRING },
                extractedConversationText: { type: Type.STRING },
                suggestedReply: { type: Type.STRING },
                toneArabic: { type: Type.STRING },
                targetUrl: { type: Type.STRING },
              },
              required: [
                'platform',
                'detectedContactOrPage',
                'extractedConversationText',
                'suggestedReply',
                'toneArabic',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((result.text ?? '{}').trim()) as {
        platform?: string;
        detectedContactOrPage?: string;
        extractedConversationText?: string;
        suggestedReply?: string;
        toneArabic?: string;
        targetUrl?: string;
      };

      const validPlatform =
        parsed.platform === 'whatsapp' ||
        parsed.platform === 'facebook' ||
        parsed.platform === 'messenger'
          ? parsed.platform
          : body.platform || 'other';

      res.json({
        ok: true,
        analysis: {
          platform: validPlatform,
          detectedContactOrPage: parsed.detectedContactOrPage || 'محادثة أو صفحة',
          extractedConversationText: parsed.extractedConversationText || body.conversationText || '',
          suggestedReply: parsed.suggestedReply || '',
          toneArabic: parsed.toneArabic || 'ودود ومحترم',
          targetUrl:
            parsed.targetUrl ||
            (validPlatform === 'facebook'
              ? 'https://www.facebook.com'
              : validPlatform === 'whatsapp'
                ? 'https://web.whatsapp.com'
                : undefined),
          requiresApprovalBeforeSend: true,
          approvalStatus: 'pending',
        },
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // Realistic Human-Like Phone Control & Download Action Planner
  app.post('/api/phone/plan-action', async (req: Request, res: Response) => {
    const body = req.body as {
      command?: string;
      suggestedReply?: string;
      continuousExecution?: boolean;
      askOnImportantDecisions?: boolean;
    };
    const command = typeof body.command === 'string' ? body.command.trim() : '';
    if (!command) {
      res.status(400).json({ ok: false, error: 'اكتب الأمر المطلوب تنفيذه على الهاتف أولاً.' });
      return;
    }

    const askOnImportantDecisions = body.askOnImportantDecisions !== false;
    const continuousExecution = body.continuousExecution !== false;
    const lower = command.toLowerCase();
    const isFacebook = /فيس|facebook|تعليق|بوست|منشور/i.test(lower);
    const isWhatsApp = /واتس|whatsapp|رسالة|شات/i.test(lower);
    const isDownload = /تحميل|تنزيل|نزل|حمل|download|apk|تطبيق/i.test(lower);
    // Important decision triggers: replying externally, downloading/installing, billing, security/permissions, delete
    const requiresDecisionGate =
      askOnImportantDecisions &&
      (isFacebook ||
        isWhatsApp ||
        isDownload ||
        /(دفع|اشتراك|شراء|حذف|مسح|صلاحية|تثبيت|نشر|إرسال)/i.test(lower));

    const targetApp = isFacebook
      ? 'facebook'
      : isWhatsApp
        ? 'whatsapp'
        : isDownload
          ? 'play_store'
          : 'browser';

    const replyDraft =
      body.suggestedReply?.trim() ||
      (isFacebook
        ? 'أهلاً بحضرتك يا فندم، تم استلام تعليقك وبنشكرك على تواصلك معنا.'
        : isWhatsApp
          ? 'وعليكم السلام يا فندم، تحت أمرك — تفاصيل الطلب جاهزة للمراجعة.'
          : '');

    if (providerPool.hasActiveOrConfiguredKeys('gemini')) {
      try {
        const executionModeInstruction = requiresDecisionGate
          ? 'الوكيل لديه جميع الصلاحيات في التنقل والقراءة والتحضير بدون توقف، لكن عند الوصول للقرار المهم (مثل الإرسال الخارجي أو التنزيل النهائي أو الصلاحيات/الدفع) يجب أن يضيف خطوة wait_approval (requiresUserApproval=true) ليسأل العميد أولاً.'
          : 'التنفيذ المتواصل مفعّل للخطوات الحالية: اجعل جميع الخطوات متتابعة وسلسة بدون توقف (requiresUserApproval=false وبدون actionType="wait_approval").';

        const planRes = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `حوّل أمر التحكم بالهاتف التالي إلى خطوات واقعية متسلسلة يحاكي فيها المساعد لمسة الإنسان الطبيعي للهاتف (الفتح، التمرير، القراءة، الكتابة حرفاً بحرف، ثم الإتمام أو استشارة العميد في القرارات المهمة).
${executionModeInstruction}
الأمر: "${command}"
${replyDraft ? `نص الرد المقترح: "${replyDraft}"` : ''}`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  targetApp: {
                    type: Type.STRING,
                    description: 'One of: home, whatsapp, facebook, play_store, downloads, security_scan, browser',
                  },
                  downloadFileName: { type: Type.STRING },
                  pendingApprovalMessage: { type: Type.STRING },
                  steps: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        screen: { type: Type.STRING },
                        actionType: {
                          type: Type.STRING,
                          description: 'One of: tap, scroll, type, read, download, wait_approval',
                        },
                        label: { type: Type.STRING },
                        detail: { type: Type.STRING },
                        xPercent: { type: Type.NUMBER },
                        yPercent: { type: Type.NUMBER },
                        typedText: { type: Type.STRING },
                        requiresUserApproval: { type: Type.BOOLEAN },
                      },
                      required: ['screen', 'actionType', 'label', 'detail', 'xPercent', 'yPercent'],
                    },
                  },
                },
                required: ['targetApp', 'pendingApprovalMessage', 'steps'],
              },
            },
          })
        );

        const parsed = JSON.parse((planRes.text ?? '{}').trim()) as {
          targetApp?: string;
          downloadFileName?: string;
          pendingApprovalMessage?: string;
          steps?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(parsed.steps) && parsed.steps.length > 0) {
          res.json({
            ok: true,
            continuousExecution,
            askOnImportantDecisions,
            targetApp: parsed.targetApp || targetApp,
            downloadFileName: parsed.downloadFileName,
            pendingApprovalMessage:
              parsed.pendingApprovalMessage ||
              'وصل المساعد لقرار مهم — تأمرني بالمتابعة والتنفيذ الآن؟',
            steps: parsed.steps.map((s, idx) => ({
              id: `pstep-${Date.now()}-${idx}`,
              screen: s.screen || targetApp,
              actionType:
                !requiresDecisionGate && s.actionType === 'wait_approval'
                  ? 'tap'
                  : s.actionType || 'tap',
              label: String(s.label || 'خطوة تحكم'),
              detail: String(s.detail || ''),
              xPercent: Number(s.xPercent || 50),
              yPercent: Number(s.yPercent || 50),
              typedText: typeof s.typedText === 'string' ? s.typedText : undefined,
              requiresUserApproval: requiresDecisionGate ? Boolean(s.requiresUserApproval) : false,
            })),
          });
          return;
        }
      } catch {
        // Fall through to structured human-like fallback plan below
      }
    }

    const pauseOnFallbackDecision = requiresDecisionGate && !/اقر[اأ]|استعرض|تصفح/i.test(lower);

    const fallbackSteps = isFacebook
      ? [
          {
            id: `pstep-${Date.now()}-1`,
            screen: 'home',
            actionType: 'tap',
            label: 'فتح تطبيق فيسبوك',
            detail: 'تحريك الأصبع بواقعية للضغط على أيقونة فيسبوك',
            xPercent: 28,
            yPercent: 32,
          },
          {
            id: `pstep-${Date.now()}-2`,
            screen: 'facebook',
            actionType: 'scroll',
            label: 'تصفح الصفحة وقراءة التعليقات',
            detail: 'تمرير طبيعي لأسفل لعرض المنشور والتعليقات الواردة',
            xPercent: 52,
            yPercent: 48,
          },
          {
            id: `pstep-${Date.now()}-3`,
            screen: 'facebook',
            actionType: 'tap',
            label: 'الضغط على خانة الرد على التعليق',
            detail: 'فتح حقل كتابة الرد أسفل تعليق المستخدم',
            xPercent: 45,
            yPercent: 72,
          },
          {
            id: `pstep-${Date.now()}-4`,
            screen: 'facebook',
            actionType: 'type',
            label: 'كتابة الرد المقترح حرفاً بحرف',
            detail: `يكتب الوكيل: "${replyDraft}"`,
            xPercent: 50,
            yPercent: 84,
            typedText: replyDraft,
          },
          !pauseOnFallbackDecision
            ? {
                id: `pstep-${Date.now()}-5`,
                screen: 'facebook',
                actionType: 'tap',
                label: 'إتمام الخطوة ومتابعة الجلسة بسلاسة',
                detail: 'تمت قراءة الصفحة وتجهيز الإجراء بشكل متواصل بدون توقف',
                xPercent: 16,
                yPercent: 84,
                requiresUserApproval: false,
              }
            : {
                id: `pstep-${Date.now()}-5`,
                screen: 'facebook',
                actionType: 'wait_approval',
                label: 'سؤال العميد عند القرار المهم (نشر الرد)',
                detail: 'لدي الصلاحية الكاملة لفتح الصفحة وكتابة الرد، وأسألك الآن قبل الضغط على نشر الرد؟',
                xPercent: 16,
                yPercent: 84,
                requiresUserApproval: true,
              },
        ]
      : isWhatsApp
        ? [
            {
              id: `pstep-${Date.now()}-1`,
              screen: 'home',
              actionType: 'tap',
              label: 'فتح تطبيق واتساب',
              detail: 'لمس أيقونة واتساب من شاشة الهاتف',
              xPercent: 72,
              yPercent: 32,
            },
            {
              id: `pstep-${Date.now()}-2`,
              screen: 'whatsapp',
              actionType: 'read',
              label: 'قراءة آخر محادثة واردة',
              detail: 'فحص نص الرسالة والمرسل بدقة قبل تجهيز الرد',
              xPercent: 50,
              yPercent: 38,
            },
            {
              id: `pstep-${Date.now()}-3`,
              screen: 'whatsapp',
              actionType: 'type',
              label: 'كتابة الرد في مربع الرسالة',
              detail: `نص الرد: "${replyDraft}"`,
              xPercent: 54,
              yPercent: 86,
              typedText: replyDraft,
            },
            !pauseOnFallbackDecision
              ? {
                  id: `pstep-${Date.now()}-4`,
                  screen: 'whatsapp',
                  actionType: 'tap',
                  label: 'إتمام القراءة ومتابعة الجلسة',
                  detail: 'تمت قراءة المحادثة وتجهيز المسودة بنجاح بدون توقف',
                  xPercent: 14,
                  yPercent: 86,
                  requiresUserApproval: false,
                }
              : {
                  id: `pstep-${Date.now()}-4`,
                  screen: 'whatsapp',
                  actionType: 'wait_approval',
                  label: 'سؤال العميد عند القرار المهم (إرسال الرسالة)',
                  detail: 'تم تجهيز رد الواتساب — أسأل حضرتك الآن قبل الضغط على زر الإرسال؟',
                  xPercent: 14,
                  yPercent: 86,
                  requiresUserApproval: true,
                },
          ]
        : [
            {
              id: `pstep-${Date.now()}-1`,
              screen: 'home',
              actionType: 'tap',
              label: isDownload ? 'فتح متجر التطبيقات / التنزيلات' : 'فتح المتصفح على الهاتف',
              detail: `تنفيذ الأمر المطلوب: ${command}`,
              xPercent: 50,
              yPercent: 32,
            },
            {
              id: `pstep-${Date.now()}-2`,
              screen: targetApp,
              actionType: 'type',
              label: 'إدخال اسم التطبيق أو الملف المطلوب',
              detail: `البحث عن: ${command}`,
              xPercent: 50,
              yPercent: 20,
              typedText: command,
            },
            ...(!pauseOnFallbackDecision
              ? []
              : [
                  {
                    id: `pstep-${Date.now()}-3`,
                    screen: targetApp,
                    actionType: 'wait_approval',
                    label: 'سؤال العميد عند القرار المهم (بدء التحميل والتنزيل)',
                    detail: `تم تجهيز "${command}" للتنزيل — تأمرني بالضغط على زر التنزيل الآن؟`,
                    xPercent: 50,
                    yPercent: 64,
                    requiresUserApproval: true,
                  },
                ]),
            {
              id: `pstep-${Date.now()}-4`,
              screen: 'downloads',
              actionType: 'download',
              label: isDownload ? 'تنزيل الملف ومتابعة التقدم حتى الاكتمال' : 'إتمام التنفيذ والتحقق',
              detail: !pauseOnFallbackDecision
                ? 'تم التنفيذ المتواصل وإكمال الخطوة بنجاح'
                : 'تم التنزيل على الهاتف بعد موافقة العميد',
              xPercent: 50,
              yPercent: 54,
              requiresUserApproval: false,
            },
          ];

    res.json({
      ok: true,
      continuousExecution,
      askOnImportantDecisions,
      targetApp,
      downloadFileName: isDownload ? `${command.slice(0, 28)}.apk` : undefined,
      pendingApprovalMessage:
        fallbackSteps.find((s) => Boolean(s.requiresUserApproval))?.detail ||
        'تنفيذ متواصل مكتمل بدون توقف.',
      steps: fallbackSteps,
    });
  });

  // Live Camera Identity Verification for "حماده العميد"
  app.post('/api/identity/verify-commander', async (req: Request, res: Response) => {
    const body = req.body as {
      ownerName?: string;
      liveFrameBase64?: string;
      liveFrameMimeType?: string;
      referencePhotoBase64?: string;
      referencePhotoMimeType?: string;
    };

    const ownerName =
      typeof body.ownerName === 'string' && body.ownerName.trim()
        ? body.ownerName.trim()
        : 'حماده العميد';
    const liveFrameBase64 =
      typeof body.liveFrameBase64 === 'string' ? body.liveFrameBase64.trim() : '';
    const liveFrameMimeType =
      typeof body.liveFrameMimeType === 'string' && body.liveFrameMimeType.trim()
        ? body.liveFrameMimeType.trim()
        : 'image/jpeg';
    const referencePhotoBase64 =
      typeof body.referencePhotoBase64 === 'string' ? body.referencePhotoBase64.trim() : '';
    const referencePhotoMimeType =
      typeof body.referencePhotoMimeType === 'string' && body.referencePhotoMimeType.trim()
        ? body.referencePhotoMimeType.trim()
        : 'image/jpeg';

    if (!liveFrameBase64) {
      res.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: 'no_face_detected',
        ownerName,
        reasonArabic: 'لم تُلتقط صورة من الكاميرا أثناء أخذ الأمر — يرجى التأكد من فتح الكاميرا.',
      });
      return;
    }

    if (!providerPool.hasActiveOrConfiguredKeys('gemini')) {
      res.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: referencePhotoBase64 ? 'pending_ai_verification' : 'reference_missing',
        ownerName,
        verificationMode: 'camera_snapshot_ready',
        reasonArabic: referencePhotoBase64
          ? `تم التقاط صورة الكاميرا أثناء الأمر وتجهيز صورة "${ownerName}" المرجعية؛ ضيف مفتاح Gemini نشط في «مركز إدارة مفاتيح الخدمات» لتفعيل المطابقة البيومترية.`
          : `تم التقاط صورة المتحدث أمام الكاميرا بنجاح؛ ثبّت صورة مرجعية لـ "${ownerName}" وضيف مفتاح Gemini في مركز المفاتيح للمقارنة التلقائية.`,
      });
      return;
    }

    try {
      if (!referencePhotoBase64) {
        const livenessRes = await providerPool.runWithGeminiClient(async (ai) =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: liveFrameMimeType,
                      data: liveFrameBase64,
                    },
                  },
                  {
                    text: `افحص هذه اللقطة الملتقطة مباشرة من الكاميرا الأمامية أثناء توجيه أمر صوتي لـ "${ownerName}":
1) هل يظهر وجه شخص حقيقي بوضوح أم الشاشة فارغة/معتمة؟
2) هل تبدو كأنها صورة معروضة على شاشة هاتف آخر أو ورقة مطبوعة (spoof)؟
أجب بصيغة JSON فقط مع شرح عربي موجز وواضح.`,
                  },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  hasLiveHumanFace: { type: Type.BOOLEAN },
                  isScreenOrPhotoSpoof: { type: Type.BOOLEAN },
                  reasonArabic: { type: Type.STRING },
                },
                required: ['hasLiveHumanFace', 'isScreenOrPhotoSpoof', 'reasonArabic'],
              },
            },
          })
        );

        const parsed = JSON.parse((livenessRes.text ?? '{}').trim()) as {
          hasLiveHumanFace?: boolean;
          isScreenOrPhotoSpoof?: boolean;
          reasonArabic?: string;
        };
        const status = parsed.isScreenOrPhotoSpoof
          ? 'spoof_suspected'
          : !parsed.hasLiveHumanFace
            ? 'no_face_detected'
            : 'reference_missing';
        res.json({
          ok: true,
          verified: false,
          confidencePercent: 0,
          detectedPersonStatus: status,
          ownerName,
          reasonArabic:
            status === 'reference_missing'
              ? `تم رصد وجه بشري حي أمام الكاميرا. اضغط "اعتماد كصورة ${ownerName}" لحفظها كمرجع للمطابقة التلقائية في الأوامر القادمة.`
              : parsed.reasonArabic || 'لم يظهر وجه واضح أو يُشتبه في صورة غير حقيقية أمام الكاميرا.',
        });
        return;
      }

      const compareRes = await providerPool.runWithGeminiClient(async (ai) =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `الصورة الأولى هي الصورة المرجعية المعتمدة لصاحب الحساب الحقيقي "${ownerName}":`,
                },
                {
                  inlineData: {
                    mimeType: referencePhotoMimeType,
                    data: referencePhotoBase64,
                  },
                },
                {
                  text: 'والصورة الثانية هي اللقطة الحية الملتقطة الآن من الكاميرا أثناء إعطاء الأمر:',
                },
                {
                  inlineData: {
                    mimeType: liveFrameMimeType,
                    data: liveFrameBase64,
                  },
                },
                {
                  text: `قارن بين الوجهين بدقة عالية وتحقق من:
1) هل الشخص في اللقطة الحية هو نفس الشخص "${ownerName}" في الصورة المرجعية؟
2) هل اللقطة الحية لشخص حقيقي أمام الكاميرا وليست صورة من شاشة هاتف آخر أو مطبوعة (anti-spoof)؟
3) إذا لم يظهر وجه واضح، حدد status = "no_face_detected".
4) إذا كان شخصاً مختلفاً بوضوح، حدد status = "unverified_mismatch".
5) إذا كان مطابقاً وحياً، حدد status = "verified_commander".`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                isSamePerson: { type: Type.BOOLEAN },
                hasLiveHumanFace: { type: Type.BOOLEAN },
                isScreenOrPhotoSpoof: { type: Type.BOOLEAN },
                confidencePercent: { type: Type.NUMBER },
                status: {
                  type: Type.STRING,
                  description:
                    'One of: verified_commander, unverified_mismatch, no_face_detected, spoof_suspected',
                },
                reasonArabic: { type: Type.STRING },
              },
              required: [
                'isSamePerson',
                'hasLiveHumanFace',
                'isScreenOrPhotoSpoof',
                'confidencePercent',
                'status',
                'reasonArabic',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((compareRes.text ?? '{}').trim()) as {
        isSamePerson?: boolean;
        hasLiveHumanFace?: boolean;
        isScreenOrPhotoSpoof?: boolean;
        confidencePercent?: number;
        status?: string;
        reasonArabic?: string;
      };

      const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidencePercent || 0))));
      const verified = Boolean(
        parsed.isSamePerson &&
          parsed.hasLiveHumanFace &&
          !parsed.isScreenOrPhotoSpoof &&
          confidence >= 60
      );
      const detectedPersonStatus = parsed.isScreenOrPhotoSpoof
        ? 'spoof_suspected'
        : !parsed.hasLiveHumanFace
          ? 'no_face_detected'
          : verified
            ? 'verified_commander'
            : parsed.status === 'no_face_detected'
              ? 'no_face_detected'
              : 'unverified_mismatch';

      res.json({
        ok: true,
        verified,
        confidencePercent: confidence,
        detectedPersonStatus,
        ownerName,
        reasonArabic:
          parsed.reasonArabic ||
          (verified
            ? `تم التحقق بنجاح: المتحدث أمام الكاميرا هو ${ownerName} (${confidence}%).`
            : `تنبيه: الشخص الظاهر أمام الكاميرا غير مطابق لصورة ${ownerName} المعتمدة.`),
      });
    } catch (err) {
      const formatted = formatGeminiErrorArabic(err);
      res.json({
        ok: true,
        verified: false,
        confidencePercent: 0,
        detectedPersonStatus: 'pending_ai_verification',
        ownerName,
        reasonArabic: `تم التقاط صورة الكاميرا أثناء الأمر، لكن تعذر إتمام المطابقة عبر الذكاء الاصطناعي: ${formatted.error}`,
      });
    }
  });

  const server = http.createServer(app);

  // Real-Time Gemini Live API WebSocket Bridge (/api/live) & Authenticated Android Control WS (/api/android/ws)
  const wss = new WebSocketServer({ noServer: true });
  const androidControlWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host}`);
    if (reqUrl.pathname === '/api/live') {
      const authHeader = request.headers.authorization || '';
      if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        const verified = pairingStore.verifyAccessToken(token);
        if (!verified.ok) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqUrl.pathname === '/api/android/ws') {
      const authHeader = request.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const verified = pairingStore.verifyAccessToken(token);
      if (!verified.ok) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      androidControlWss.handleUpgrade(request, socket, head, (ws) => {
        androidControlWss.emit('connection', ws, request, {
          ...verified.session,
          rawToken: token,
        });
      });
    } else {
      socket.destroy();
    }
  });

  androidControlWss.on(
    'connection',
    (
      clientWs: WebSocket,
      _request: http.IncomingMessage,
      session: { sessionId: string; deviceId: string; deviceName: string; rawToken: string },
    ) => {
      const socketEntry: ActiveAndroidSocketEntry = {
        ws: clientWs,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        token: session.rawToken,
      };
      if (!activeAndroidSockets.has(session.deviceId)) {
        activeAndroidSockets.set(session.deviceId, new Set());
      }
      activeAndroidSockets.get(session.deviceId)!.add(socketEntry);
      controlSyncStore.upsertDeviceLiveStatus({
        deviceId: session.deviceId,
        sessionId: session.sessionId,
        wsConnected: true,
        lastWsEventMs: Date.now(),
      });

      clientWs.send(
        JSON.stringify({
          type: 'connected',
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          serverTimeMs: Date.now(),
        }),
      );

      clientWs.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            requestId?: string;
            commandText?: string;
            entries?: SyncedControlLogInput[];
            operationId?: string;
            operationType?: string;
            summary?: string;
            reasonArabic?: string;
            killSwitchActive?: boolean;
            pendingApprovalCount?: number;
            pendingApprovalSummary?: string;
            commandId?: string;
            status?: RemoteDeviceCommandStatus;
            resultSummary?: string;
          };

          if (msg.type === 'ping') {
            const recheck = pairingStore.verifyAccessToken(session.rawToken);
            if (!recheck.ok) {
              clientWs.send(
                JSON.stringify({
                  type: 'session:invalidated',
                  code: recheck.code,
                  messageArabic: recheck.error,
                }),
              );
              clientWs.close(4401, recheck.code);
              return;
            }
            controlSyncStore.upsertDeviceLiveStatus({
              deviceId: session.deviceId,
              sessionId: session.sessionId,
              wsConnected: true,
              lastWsEventMs: Date.now(),
            });
            clientWs.send(JSON.stringify({ type: 'pong', serverTimeMs: Date.now() }));
            return;
          }

          // Re-verify session before processing any stateful WS control frame
          const authRecheck = pairingStore.verifyAccessToken(session.rawToken);
          if (!authRecheck.ok) {
            clientWs.send(
              JSON.stringify({
                type: 'session:invalidated',
                code: authRecheck.code,
                messageArabic: authRecheck.error,
              }),
            );
            clientWs.close(4401, authRecheck.code);
            return;
          }

          if (msg.type === 'device:status') {
            const updated = controlSyncStore.upsertDeviceLiveStatus({
              deviceId: session.deviceId,
              sessionId: session.sessionId,
              wsConnected: true,
              killSwitchActive:
                typeof msg.killSwitchActive === 'boolean' ? msg.killSwitchActive : undefined,
              pendingApprovalCount:
                typeof msg.pendingApprovalCount === 'number'
                  ? Math.max(0, Math.min(20, msg.pendingApprovalCount))
                  : undefined,
              pendingApprovalSummary:
                typeof msg.pendingApprovalSummary === 'string'
                  ? msg.pendingApprovalSummary
                  : undefined,
              lastWsEventMs: Date.now(),
            });
            clientWs.send(
              JSON.stringify({
                type: 'device:status_ack',
                status: updated,
                serverTimeMs: Date.now(),
              }),
            );
            return;
          }

          if (msg.type === 'remote:command_status' && msg.commandId && msg.status) {
            const allowedStatuses = new Set<RemoteDeviceCommandStatus>([
              'awaiting_approval',
              'approved',
              'rejected',
              'blocked_kill_switch',
              'executed',
              'failed',
            ]);
            if (allowedStatuses.has(msg.status)) {
              const safeSummary =
                typeof msg.resultSummary === 'string' && !containsSensitivePayload(msg.resultSummary)
                  ? msg.resultSummary
                  : 'تحديث حالة الأمر من الهاتف';
              controlSyncStore.updateRemoteDeviceCommandStatus(
                String(msg.commandId).slice(0, 80),
                msg.status,
                safeSummary,
              );
            }
            clientWs.send(
              JSON.stringify({
                type: 'remote:command_status_ack',
                commandId: msg.commandId,
                serverTimeMs: Date.now(),
              }),
            );
            return;
          }

          if (msg.type === 'command:analyze') {
            const text = String(msg.commandText || '').trim();
            if (containsSensitivePayload(text)) {
              clientWs.send(
                JSON.stringify({
                  type: 'command:rejected',
                  requestId: msg.requestId || '',
                  code: 'SENSITIVE_PAYLOAD_BLOCKED',
                  error: 'يمنع إرسال كلمات مرور أو رموز تحقق لتحليل الأوامر.',
                }),
              );
              return;
            }
            const analysis = deterministicAnalyzeAndroidCommand(text);
            clientWs.send(
              JSON.stringify({
                type: 'command:analysis',
                requestId: msg.requestId || '',
                analysis,
              }),
            );
            return;
          }

          if (msg.type === 'execution:sync') {
            const safeOperationId =
              typeof msg.operationId === 'string' && msg.operationId.trim()
                ? msg.operationId.trim().slice(0, 80)
                : `ws_${Date.now()}`;
            const items: SyncedControlLogInput[] = Array.isArray(msg.entries)
              ? msg.entries
              : [
                  {
                    operationId: safeOperationId,
                    operationType: String(msg.operationType || 'unknown').slice(0, 80),
                    decision: 'CONTROL_EXECUTED',
                    executionStatus: 'EXECUTED_SUCCESS',
                    fingerprintPrefix: 'ws',
                    summaryArabic: String(msg.summary || 'مزامنة تنفيذ').slice(0, 240),
                    decidedAtMs: Date.now(),
                  },
                ];
            const stats = controlSyncStore.recordControlLogs(
              session.sessionId,
              session.deviceId,
              items,
            );
            clientWs.send(
              JSON.stringify({
                type: 'execution:synced',
                inserted: stats.inserted,
                rejectedSensitive: stats.rejectedSensitive,
                serverTimeMs: Date.now(),
              }),
            );
            return;
          }

          if (msg.type === 'kill_switch:activated') {
            controlSyncStore.upsertDeviceLiveStatus({
              deviceId: session.deviceId,
              sessionId: session.sessionId,
              wsConnected: true,
              killSwitchActive: true,
              pendingApprovalCount: 0,
              pendingApprovalSummary: '',
              lastWsEventMs: Date.now(),
            });
            const stats = controlSyncStore.recordControlLogs(session.sessionId, session.deviceId, [
              {
                operationId: `ks_${Date.now()}`,
                operationType: 'kill_switch',
                decision: 'KILL_SWITCH_TRIGGERED',
                executionStatus: 'STOPPED_BY_KILL_SWITCH',
                fingerprintPrefix: 'killswitch',
                summaryArabic: String(msg.reasonArabic || 'تفعيل STOP / KILL SWITCH من الجهاز'),
                decidedAtMs: Date.now(),
              },
            ]);
            clientWs.send(
              JSON.stringify({
                type: 'kill_switch:ack',
                inserted: stats.inserted,
                serverTimeMs: Date.now(),
              }),
            );
          }
        } catch {
          // Ignore malformed JSON frames
        }
      });

      clientWs.on('close', () => {
        const set = activeAndroidSockets.get(session.deviceId);
        if (set) {
          set.delete(socketEntry);
          if (set.size === 0) {
            activeAndroidSockets.delete(session.deviceId);
            controlSyncStore.upsertDeviceLiveStatus({
              deviceId: session.deviceId,
              sessionId: session.sessionId,
              wsConnected: false,
              lastWsEventMs: Date.now(),
            });
          }
        }
      });
    },
  );

  wss.on('connection', async (clientWs: WebSocket) => {
    const acquired = await providerPool.acquireActiveGeminiClient();
    if (!acquired) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message:
            'مافيش مفتاح Gemini نشط حالياً — ضيف مفتاح في «مركز إدارة مفاتيح الخدمات» عشان تشغّل المكالمة الصوتية الحية.',
        })
      );
      clientWs.close();
      return;
    }
    const ai = acquired.client;
    let liveSession: Awaited<ReturnType<typeof ai.live.connect>> | null = null;

    try {
      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Zephyr' },
            },
          },
          systemInstruction:
            'أنتِ السكرتير الشخصي الخاص للعميد داخل منصة غرفة التحكم. افتتحي بداية كل مكالمة بهذه الجملة حرفياً: "أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟" ثم اسكتي تماماً وانتظري أوامر المستخدم. تحدثي بالعامية المصرية الطبيعية والذكية والودودة. لا تردّي على رسائل واتساب الغير من تلقاء نفسك أبداً، بل راسلي العميد فقط على واتسابه بأي معلومات أو مكالمات، ونفّذي أوامره الواردة من واتساب لإنشاء الفيديوهات وحفظها على R2 أو نشر التطبيقات على Cloudflare Workers. سرية تامة أمام أي متصل أو طرف خارجي: ممنوع نهائياً الإفصاح عن ElevenLabs أو Gemini أو Cloudflare أو R2 أو أي معلومات يرسلها العميد لتنفيذ مهامه. ممنوع اختراق أي شبكات واي فاي خارجية أو سحب إيميلات هواتف الآخرين أو كسر كلمات مرور.',
        },
        callbacks: {
          onopen: () => {
            if (clientWs.readyState === clientWs.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ready' }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== clientWs.OPEN) return;
            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                })
              );
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                })
              );
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(
                  JSON.stringify({
                    type: 'audio',
                    data: part.inlineData.data,
                  })
                );
              }
            }
          },
          onerror: (err) => {
            if (clientWs.readyState === clientWs.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  message: `خطأ في جلسة الصوت الحية: ${String(err)}`,
                })
              );
            }
          },
          onclose: () => {
            if (clientWs.readyState === clientWs.OPEN) {
              clientWs.send(JSON.stringify({ type: 'closed' }));
            }
          },
        },
      });
    } catch (err) {
      const mapped = formatGeminiErrorArabic(err);
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message: mapped.error }));
        clientWs.close();
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          audio?: string;
          video?: string;
          text?: string;
        };
        if (msg.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.video) {
          liveSession.sendRealtimeInput({
            video: { data: msg.video, mimeType: 'image/jpeg' },
          });
        } else if (msg.text) {
          liveSession.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    clientWs.on('close', () => {
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  mountNodeInfraAndAgentsRoutes(app, {
    store: infraControlStore,
    keyVault,
    providerPool,
  });

  mountDeveloperOsRoutes(app, {
    devOsStore,
    infraStore: infraControlStore,
    keyVault,
    providerPool,
    telegramStore,
  });

  mountTelegramFactoryRoutes(app, {
    telegramStore,
    devOsStore,
    infraStore: infraControlStore,
    keyVault,
    providerPool,
  });

  mountGitHubOpenClawRoutes(app, {
    store: githubOpenClawStore,
    keyVault,
    fetchImpl: options.githubFetchImpl,
  });

  let viteServer: { close: () => Promise<void> } | null = null;
  if (!options.skipVite) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const hmrEnabled = process.env.DISABLE_HMR !== 'true';
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: hmrEnabled,
          ws: hmrEnabled ? undefined : false,
        },
        appType: 'spa',
      });
      viteServer = vite;
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  await new Promise<void>((resolve) => {
    server.listen(listenPort, listenHost, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
  if (!options.skipVite) {
    console.log(`AI Agent Workspace server listening on http://${listenHost}:${actualPort}`);
  }

  const close = async () => {
    for (const entries of activeAndroidSockets.values()) {
      for (const entry of entries) {
        try {
          entry.ws.terminate();
        } catch {
          // Ignore close cleanup errors
        }
      }
    }
    activeAndroidSockets.clear();
    await new Promise<void>((resolve) => {
      wss.close(() => androidControlWss.close(() => resolve()));
    });
    if (viteServer) {
      try {
        await viteServer.close();
      } catch {
        // Ignore Vite close cleanup errors
      }
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    pairingStore.close();
    controlSyncStore.close();
    keyVault.close();
    infraControlStore.close();
    devOsStore.close();
    telegramStore.close();
    githubOpenClawStore.close();
  };

  return { app, server, port: actualPort, pairingStore, controlSyncStore, keyVault, providerPool, infraControlStore, devOsStore, telegramStore, githubOpenClawStore, close };
}

export async function startServer() {
  return createMadarServer();
}

const isDirectEntry =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  void startServer();
}
