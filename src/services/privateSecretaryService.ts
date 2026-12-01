import type {
  SecretaryCallRecord,
  SecretaryCallScenario,
  WhatsAppConfig,
} from '../types/workspace';
import {
  speakEgyptianVoice,
  speakViaBrowserArabicVoice,
} from './geminiLiveAudioService';
import {
  buildCustomAgentWhatsAppReport,
  whatsappReportService,
} from './whatsappReportService';
import { resolveApiUrl } from './apiBaseUrl';

const SECRETARY_CALLS_KEY = 'madar_secretary_calls_v1';
const SECRETARY_AUDIO_LOCAL_KEY = 'madar_secretary_cached_clips_v1';
const SECRETARY_AUDIO_CACHE_NAME = 'madar-secretary-audio-v1';

export const SECRETARY_GREETINGS: Record<SecretaryCallScenario, string> = {
  no_network:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. الشبكة غير متاحة حالياً أو التغطية منقطعة، تقدر تسيب رسالتك أو اسمك وسبب الاتصال وأنا هبلّغه فوراً على الواتساب أول ما الشبكة ترجع.',
  phone_off:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. هاتف سيادة العميد مغلق حالياً، من فضلك سيب رسالتك واسمك وأنا هبعتله ملخص اتصالك فوراً على الواتساب الخاص بيه.',
  busy:
    'أهلاً بحضرتك، معاك السكرتير الشخصي لسيادة العميد. سيادة العميد مشغول حالياً في اجتماع، تقدر تسيبلي الرسالة وأنا هوصّلهاله على الواتساب فوراً.',
  normal_screening:
    'أنا المساعد والسكرتير الشخصي للعميد، خير يا فندم، مين بيتصل وأقدر أبلغ سيادته بإيه؟',
};

interface CachedClipEntry {
  scenario: SecretaryCallScenario;
  mimeType: string;
  audioBase64: string;
  engine: 'elevenlabs' | 'gemini_tts';
  cachedAt: string;
}

function loadCachedClips(): Partial<Record<SecretaryCallScenario, CachedClipEntry>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SECRETARY_AUDIO_LOCAL_KEY);
    return raw ? (JSON.parse(raw) as Partial<Record<SecretaryCallScenario, CachedClipEntry>>) : {};
  } catch {
    return {};
  }
}

function saveCachedClips(map: Partial<Record<SecretaryCallScenario, CachedClipEntry>>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SECRETARY_AUDIO_LOCAL_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

async function playAudioBase64(base64: string, mimeType: string): Promise<boolean> {
  if (typeof window === 'undefined' || !base64) return false;
  try {
    const audio = new Audio(`data:${mimeType};base64,${base64}`);
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error('audio_play_failed'));
      void audio.play().catch(reject);
    });
    return true;
  } catch {
    return false;
  }
}

export const privateSecretaryService = {
  loadCallLogs(): SecretaryCallRecord[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(SECRETARY_CALLS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as SecretaryCallRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveCallLogs(logs: SecretaryCallRecord[]): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(SECRETARY_CALLS_KEY, JSON.stringify(logs.slice(0, 40)));
    } catch {
      // ignore storage errors
    }
  },

  getCachedScenariosCount(): number {
    const map = loadCachedClips();
    return Object.keys(map).length;
  },

  hasElevenLabsCached(): boolean {
    const map = loadCachedClips();
    return Object.values(map).some((c) => c?.engine === 'elevenlabs');
  },

  /**
   * Pre-synthesizes and caches ElevenLabs Secretary voice lines locally (CacheStorage + localStorage)
   * so they play directly even when the phone is completely offline / out of network.
   */
  async precacheSecretaryGreetings(): Promise<{
    cachedCount: number;
    elevenLabsUsed: boolean;
    message: string;
  }> {
    const scenarios: SecretaryCallScenario[] = [
      'no_network',
      'phone_off',
      'busy',
      'normal_screening',
    ];
    const currentMap = loadCachedClips();
    let cachedCount = 0;
    let elevenLabsUsed = false;

    for (const sc of scenarios) {
      const greetingText = SECRETARY_GREETINGS[sc];
      try {
        // Also prime Service Worker CacheStorage audio route
        if (typeof caches !== 'undefined') {
          const audioUrl = resolveApiUrl(`/api/secretary/greeting-audio?scenario=${encodeURIComponent(sc)}`);
          try {
            const audioRes = await fetch(audioUrl);
            if (audioRes.ok) {
              const cache = await caches.open(SECRETARY_AUDIO_CACHE_NAME);
              await cache.put(audioUrl, audioRes.clone());
            }
          } catch {
            // ignore SW cache error
          }
        }

        const res = await fetch(resolveApiUrl('/api/voice/speak'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: greetingText,
            persona: 'egyptian_female',
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          audioBase64?: string | null;
          mimeType?: string | null;
          engine?: 'elevenlabs' | 'gemini_tts' | 'browser_speech';
        };
        if (res.ok && data.ok && data.audioBase64 && (data.engine === 'elevenlabs' || data.engine === 'gemini_tts')) {
          currentMap[sc] = {
            scenario: sc,
            audioBase64: data.audioBase64,
            mimeType: data.mimeType || 'audio/mpeg',
            engine: data.engine,
            cachedAt: new Date().toTimeString().slice(0, 8),
          };
          cachedCount += 1;
          if (data.engine === 'elevenlabs') elevenLabsUsed = true;
        }
      } catch {
        // Continue remaining clips
      }
    }

    saveCachedClips(currentMap);

    const totalCached = Object.keys(currentMap).length;
    return {
      cachedCount: totalCached,
      elevenLabsUsed,
      message:
        elevenLabsUsed
          ? `تم تخزين ${totalCached} مقاطع بصوت ElevenLabs الأنثوي للرد الفوري حتى بدون شبكة ✅.`
          : totalCached > 0
            ? `تم تخزين ${totalCached} مقاطع صوتية للعمل بدون شبكة ✅ (ولجعلها بصوت ElevenLabs الحقيقي أضف ELEVENLABS_API_KEY_1 في Secrets ثم أعد التحضير).`
            : 'تعمل الردود الصوتية بدون شبكة حالياً عبر محرك النطق المحلي في الهاتف؛ أضف مفتاح ElevenLabs في Secrets لتخزين صوت ElevenLabs الحقيقي.',
    };
  },

  /**
   * Speaks as the Commander's Private Secretary using:
   * 1) Live ElevenLabs/Server voice when online (unless simulateOffline)
   * 2) Pre-cached ElevenLabs MP3 clip from local cache when offline/no network/phone off
   * 3) Local offline Arabic SpeechSynthesis as last-resort guarantee
   */
  async speakAsSecretary(
    scenario: SecretaryCallScenario,
    customText?: string,
    isOfflineMode = false
  ): Promise<SecretaryCallRecord['voiceEngineUsed']> {
    const text = customText?.trim() || SECRETARY_GREETINGS[scenario];
    const offline = isOfflineMode || (typeof navigator !== 'undefined' && !navigator.onLine);

    if (!offline) {
      const liveRes = await speakEgyptianVoice(text, 'egyptian_female');
      if (liveRes.ok && liveRes.engine === 'elevenlabs') {
        return 'elevenlabs_live';
      }
      if (liveRes.ok && liveRes.engine === 'gemini_tts') {
        return 'gemini_tts';
      }
      if (liveRes.ok) {
        return 'browser_offline_speech';
      }
    }

    // Offline / No-Network / Phone-Off cached ElevenLabs MP3 playback
    const cachedMap = loadCachedClips();
    const cachedClip = cachedMap[scenario] || cachedMap.no_network || cachedMap.phone_off;
    if (cachedClip && !customText) {
      const played = await playAudioBase64(cachedClip.audioBase64, cachedClip.mimeType);
      if (played) {
        return cachedClip.engine === 'elevenlabs' ? 'elevenlabs_cached' : 'gemini_tts';
      }
    }

    await speakViaBrowserArabicVoice(text, 'egyptian_female');
    return 'browser_offline_speech';
  },

  /**
   * Answers an incoming call as the Commander's Private Secretary:
   * - Speaks with ElevenLabs voice (live or cached offline)
   * - NEVER auto-replies to any external WhatsApp
   * - Reports all caller info strictly to Commander's own WhatsApp (or queues until network returns)
   */
  async handleIncomingCall(params: {
    callerNumber: string;
    callerName?: string;
    scenario: SecretaryCallScenario;
    callerMessage?: string;
    simulateOffline?: boolean;
    whatsAppConfig: WhatsAppConfig;
  }): Promise<SecretaryCallRecord> {
    const offline =
      Boolean(params.simulateOffline) ||
      (typeof navigator !== 'undefined' && !navigator.onLine);
    const cleanCaller = params.callerNumber.trim() || 'متصل غير مسجل';
    const cleanName = params.callerName?.trim() || cleanCaller;
    const cleanMsg = params.callerMessage?.trim() || 'لم يترك المتصل رسالة صوتية مكتوبة.';
    const replyText = SECRETARY_GREETINGS[params.scenario];

    const voiceEngineUsed = await this.speakAsSecretary(
      params.scenario,
      replyText,
      offline
    );

    let reportedToCommanderWhatsApp = false;
    let pendingWhatsAppSync = offline;

    if (!offline) {
      try {
        const res = await fetch(resolveApiUrl('/api/secretary/incoming-call'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: cleanCaller,
            callerName: cleanName,
            scenario: params.scenario,
            callerMessage: cleanMsg,
            ownerPhone: params.whatsAppConfig.phoneNumber,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          whatsAppSent?: boolean;
        };
        reportedToCommanderWhatsApp = Boolean(res.ok && data.ok && data.whatsAppSent);
        pendingWhatsAppSync = !reportedToCommanderWhatsApp;
      } catch {
        pendingWhatsAppSync = true;
      }
    }

    if (!offline && pendingWhatsAppSync) {
      const draft = buildCustomAgentWhatsAppReport({
        config: params.whatsAppConfig,
        title: `تقرير السكرتير الشخصي — مكالمة واردة من ${cleanName}`,
        eventSummary:
          params.scenario === 'phone_off'
            ? 'رد السكرتير بصوت ElevenLabs أثناء إغلاق الهاتف'
            : params.scenario === 'no_network'
              ? 'رد السكرتير بصوت ElevenLabs أثناء عدم توفر شبكة'
              : 'مكالمة استقبلها السكرتير الشخصي',
        userPrompt: `المتصل: ${cleanName} (${cleanCaller})`,
        replyText: `رسالة المتصل: "${cleanMsg}"\n\nالرد الذي سمعه المتصل:\n"${replyText}"\n\n🔒 التزام السكرتير: لم يتم الرد على واتساب أي شخص تلقائياً، وتم إبلاغك أنت فقط يا فندم.`,
      });
      const dispatch = await whatsappReportService.dispatchReport(
        draft,
        params.whatsAppConfig,
        'decision_required'
      );
      if (
        dispatch.status === 'sent_from_agent_server' ||
        dispatch.status === 'sent_via_gateway'
      ) {
        reportedToCommanderWhatsApp = true;
        pendingWhatsAppSync = false;
      }
    }

    const record: SecretaryCallRecord = {
      id: `sec-call-${Date.now()}`,
      callerNumber: cleanCaller,
      callerName: cleanName,
      scenario: params.scenario,
      callerMessage: cleanMsg,
      secretaryReplyText: replyText,
      voiceEngineUsed,
      handledOffline: offline,
      reportedToCommanderWhatsApp,
      pendingWhatsAppSync,
      timestamp: new Date().toTimeString().slice(0, 8),
    };

    const existing = this.loadCallLogs();
    this.saveCallLogs([record, ...existing]);
    return record;
  },

  async flushPendingSecretaryReports(whatsAppConfig: WhatsAppConfig): Promise<number> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
    const logs = this.loadCallLogs();
    let flushed = 0;
    const updated: SecretaryCallRecord[] = [];

    for (const item of logs) {
      if (!item.pendingWhatsAppSync) {
        updated.push(item);
        continue;
      }
      const draft = buildCustomAgentWhatsAppReport({
        config: whatsAppConfig,
        title: `تقرير سكرتير متأخر (بعد عودة الشبكة) — مكالمة من ${item.callerName}`,
        eventSummary: 'مكالمة تم الرد عليها أثناء انقطاع الشبكة',
        userPrompt: `المتصل: ${item.callerName} (${item.callerNumber}) — ${item.timestamp}`,
        replyText: `رسالة المتصل المسجلة أثناء عدم توفر شبكة:\n"${item.callerMessage}"`,
      });
      const res = await whatsappReportService.dispatchReport(
        draft,
        whatsAppConfig,
        'decision_required'
      );
      if (
        res.status === 'sent_from_agent_server' ||
        res.status === 'sent_via_gateway'
      ) {
        flushed += 1;
        updated.push({
          ...item,
          reportedToCommanderWhatsApp: true,
          pendingWhatsAppSync: false,
        });
      } else {
        updated.push(item);
      }
    }

    if (flushed > 0) {
      this.saveCallLogs(updated);
    }
    return flushed;
  },
};
