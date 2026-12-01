import { isSafeExternalUrl } from '../cryptoWeb.ts';
import type { IncomingWhatsAppRecord } from '../stores/d1ControlSyncStore.ts';
import type { MadarWorkerEnv, VoicePersonaId } from '../types.ts';
import { WorkerProviderPoolManager } from './workerProviderPool.ts';

export interface GeneratedVideoSceneServer {
  sceneNumber: number;
  visualTitle: string;
  visualDescription: string;
  accentColor: string;
  characterPersona: VoicePersonaId;
  characterLabel: string;
  egyptianDialogue: string;
  audioBase64?: string;
  mimeType?: string;
  voiceEngine?: 'elevenlabs' | 'gemini_tts' | 'browser_speech';
  keySlotUsed?: number | null;
}

export interface GeneratedVideoStoryServer {
  title: string;
  summary: string;
  scenes: GeneratedVideoSceneServer[];
}

export const SECRETARY_CALL_GREETINGS: Record<
  'phone_off' | 'no_network' | 'busy' | 'normal_screening',
  string
> = {
  phone_off:
    'أهلاً بحضرتك يا فندم، معاك السكرتير الشخصي للعميد. تليفون العميد مقفول أو غير متاح حالياً، تحت أمرك اترك لي رسالتك أو طلبك وهاوصله للعميد فوراً أول ما يتاح.',
  no_network:
    'أهلاً بحضرتك، معاك السكرتير الشخصي للعميد. يبدو إن الشبكة عنده ضعيفة أو غير متاحة دلوقتي، اترك لي رسالتك وتفاصيلك وهابلغ العميد فوراً.',
  busy:
    'أهلاً بحضرتك، معاك السكرتير الشخصي للعميد. سيادة العميد مشغول في اجتماع حالياً، اترك لي رسالتك وهاوصلها له بأمان فوراً.',
  normal_screening:
    'أهلاً بحضرتك، معاك السكرتير الشخصي للعميد. خير يا فندم، تحب أبلغه بإيه؟',
};

export function normalizeRecipientDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '201202592004';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `20${digits}`;
  return digits;
}

export function isCommanderWhatsAppNumber(rawFrom: string, commanderPhone: string): boolean {
  const fromDigits = normalizeRecipientDigits(rawFrom);
  const ownerDigits = normalizeRecipientDigits(commanderPhone);
  if (!fromDigits || !ownerDigits) return false;
  return (
    fromDigits === ownerDigits ||
    fromDigits.endsWith('1202592004') ||
    ownerDigits.endsWith(fromDigits.slice(-10))
  );
}

export function getGeminiVoiceConfigForPersona(persona: VoicePersonaId): {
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

export async function synthesizeEgyptianVoiceWorker(options: {
  text: string;
  persona?: VoicePersonaId;
  customStyle?: string;
  providerPool: WorkerProviderPoolManager;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  engine: 'elevenlabs' | 'gemini_tts';
  keySlotUsed: number | null;
}> {
  const persona: VoicePersonaId = options.persona ?? 'egyptian_female';
  const cleanText = options.text.trim().slice(0, 800);

  const elevenResult = await options.providerPool.synthesizeElevenLabsAudio(cleanText, persona);
  if (elevenResult) {
    return {
      audioBase64: elevenResult.audioBase64,
      mimeType: elevenResult.mimeType,
      engine: 'elevenlabs',
      keySlotUsed: elevenResult.keySlotUsed,
    };
  }

  const voiceCfg = getGeminiVoiceConfigForPersona(persona);
  const stylePrompt = options.customStyle || voiceCfg.style;

  const ttsRes = await options.providerPool.generateGeminiContent({
    contents: `${stylePrompt}\n\nSay the following Egyptian Arabic sentence naturally:\n"${cleanText}"`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voiceCfg.voiceName,
          },
        },
      },
    },
  });

  const audioPart = ttsRes.candidates?.[0]?.content?.parts?.find(
    (p) => p.inlineData?.data && p.inlineData?.mimeType?.startsWith('audio/')
  );

  if (!audioPart?.inlineData?.data) {
    throw new Error('لم يتم إرجاع بيانات صوتية من Gemini أو ElevenLabs.');
  }

  return {
    audioBase64: audioPart.inlineData.data,
    mimeType: audioPart.inlineData.mimeType || 'audio/wav',
    engine: 'gemini_tts',
    keySlotUsed: null,
  };
}

export async function generateVideoStoryWorker(
  prompt: string,
  providerPool: WorkerProviderPoolManager,
  rulesSummary?: string
): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  videoStory?: GeneratedVideoStoryServer;
}> {
  const hasGemini = await providerPool.hasActiveOrConfiguredKeys('gemini');
  if (!hasGemini) {
    return {
      ok: false,
      status: 503,
      error:
        'مافيش مفتاح Gemini شغال دلوقتي — ضيف مفتاح في «مركز إدارة مفاتيح الخدمات» عشان تشتغل خاصية الفيديو.',
    };
  }

  try {
    const res = await providerPool.generateGeminiContent({
      contents: `أنشئ قصة فيديو مرئية احترافية ومتماسكة مكونة من 3 إلى 4 مشاهد قصيرة حول هذا الموضوع:
"${prompt}"
${rulesSummary ? `مع الالتزام بهذه القواعد:\n${rulesSummary}` : ''}

متطلبات صارمة:
- الحوار بالعامية المصرية الطبيعية الممتعة والمختصرة.
- استخدم شخصيات متنوعة ومناسبة (child, young_man, woman, egyptian_female).
- أرجع JSON فقط فيه الحقول: title, summary, scenes (مصفوفة فيها sceneNumber, visualTitle, visualDescription, accentColor, characterPersona, characterLabel, egyptianDialogue).`,
      generationConfig: {
        responseMimeType: 'application/json',
      },
    });

    const parsed = JSON.parse((res.text || '{}').trim()) as {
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
        const synth = await synthesizeEgyptianVoiceWorker({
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
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'تعذر إنشاء الفيديو الصوتي الآن.',
    };
  }
}

function escapeHtmlSafe(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildWatchableVideoHtml(story: GeneratedVideoStoryServer): string {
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
    .stage { position: relative; aspect-ratio: 16/9; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 24px; }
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

export async function sendWorkerWhatsAppMessage(
  env: MadarWorkerEnv,
  params: {
    to?: string;
    message: string;
    eventKind?: 'decision_required' | 'task_completed' | 'manual_report';
    taskTitle?: string;
    links?: Array<{ label: string; url: string; explanation: string }>;
  }
): Promise<{
  ok: boolean;
  httpStatus: number;
  mode: 'meta_cloud_api' | 'ultramsg_api' | 'callmebot_api' | 'custom_gateway' | 'unconfigured';
  messageId?: string | null;
  fromDisplayNumber: string | null;
  to: string;
  error?: string;
}> {
  const recipient = normalizeRecipientDigits(params.to || '201202592004');
  const fromDisplay = (env.WHATSAPP_AGENT_DISPLAY_NUMBER || '').trim() || null;
  const fullText = [
    params.taskTitle ? `📌 ${params.taskTitle}` : '',
    params.message.trim(),
    ...(params.links ?? []).map((l) => `🔗 ${l.label}: ${l.url}\n   (${l.explanation})`),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 3800);

  const metaToken = (env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const metaPhoneId = (env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (metaToken && metaPhoneId) {
    try {
      const res = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(metaPhoneId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: recipient,
            type: 'text',
            text: { preview_url: true, body: fullText },
          }),
          signal: AbortSignal.timeout(10_000),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: res.status,
          mode: 'meta_cloud_api',
          fromDisplayNumber: fromDisplay,
          to: recipient,
          error: data.error?.message || `Meta Cloud API HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        mode: 'meta_cloud_api',
        messageId: data.messages?.[0]?.id ?? null,
        fromDisplayNumber: fromDisplay,
        to: recipient,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'meta_cloud_api',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: err instanceof Error ? err.message : 'فشل الاتصال ببوابة Meta Cloud API.',
      };
    }
  }

  const ultraInstance = (env.ULTRAMSG_INSTANCE_ID || '').trim();
  const ultraToken = (env.ULTRAMSG_TOKEN || '').trim();
  if (ultraInstance && ultraToken) {
    try {
      const res = await fetch(
        `https://api.ultramsg.com/${encodeURIComponent(ultraInstance)}/messages/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: ultraToken,
            to: `+${recipient}`,
            body: fullText,
          }),
          signal: AbortSignal.timeout(10_000),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: res.status,
          mode: 'ultramsg_api',
          fromDisplayNumber: fromDisplay,
          to: recipient,
          error: data.error || `UltraMsg HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        mode: 'ultramsg_api',
        messageId: data.id ?? null,
        fromDisplayNumber: fromDisplay,
        to: recipient,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'ultramsg_api',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: err instanceof Error ? err.message : 'فشل الاتصال ببوابة UltraMsg.',
      };
    }
  }

  const callmebotKey = (env.CALLMEBOT_APIKEY || '').trim();
  if (callmebotKey) {
    try {
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(
        `+${recipient}`
      )}&text=${encodeURIComponent(fullText.slice(0, 1400))}&apikey=${encodeURIComponent(callmebotKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      return {
        ok: res.ok,
        httpStatus: res.ok ? 200 : res.status,
        mode: 'callmebot_api',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: res.ok ? undefined : `CallMeBot HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'callmebot_api',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: err instanceof Error ? err.message : 'فشل الاتصال بـ CallMeBot.',
      };
    }
  }

  const gatewayUrl = (env.WHATSAPP_GATEWAY_URL || '').trim();
  if (gatewayUrl && isSafeExternalUrl(gatewayUrl)) {
    try {
      const res = await fetch(gatewayUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: recipient,
          message: fullText,
          eventKind: params.eventKind || 'manual_report',
        }),
        signal: AbortSignal.timeout(10_000),
      });
      return {
        ok: res.ok,
        httpStatus: res.ok ? 200 : res.status,
        mode: 'custom_gateway',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: res.ok ? undefined : `WhatsApp Gateway HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        mode: 'custom_gateway',
        fromDisplayNumber: fromDisplay,
        to: recipient,
        error: err instanceof Error ? err.message : 'فشل الاتصال ببوابة WhatsApp المخصصة.',
      };
    }
  }

  return {
    ok: false,
    httpStatus: 503,
    mode: 'unconfigured',
    fromDisplayNumber: fromDisplay,
    to: recipient,
    error: 'لا توجد بوابة WhatsApp Cloud أو UltraMsg أو Gateway مضبوطة في Secrets.',
  };
}

export async function understandIncomingWhatsAppMessageWorker(
  from: string,
  text: string,
  isFromCommander: boolean,
  providerPool: WorkerProviderPoolManager,
  rulesSummary?: string
): Promise<IncomingWhatsAppRecord> {
  const cleanText = text.trim();
  const nowTime = new Date().toTimeString().slice(0, 8);
  const rulesNote = rulesSummary ? `\nالقواعد المرجعية المحفوظة للمستخدم:\n${rulesSummary}` : '';

  if (await providerPool.hasActiveOrConfiguredKeys('gemini')) {
    try {
      const promptForRole = isFromCommander
        ? `أنت السكرتير الشخصي الخاص للعميد وتعمل معه عبر واتساب لإدارة السيرفر وكلاودفلير ومخزن R2 وتنفيذ مهامه.
أرسل العميد نفسه لك رسالة/أمراً عبر واتساب نصه: "${cleanText}"
${rulesNote}
أرجع JSON فقط بالحقول: intent (من: create_video, build_deploy_app, server_inspect, approve, reject, open_site, search, create_task, chat), understoodSummary, agentReplyText, targetUrl, searchQuery.`
        : `أنت السكرتير الشخصي الخاص للعميد. وصلت رسالة واتساب من (${from}) نصها: "${cleanText}"
${rulesNote}
لا ترد على المتصل الخارجي، لخّص الرسالة للعميد في agentReplyText وأرجع JSON فقط بالحقول: intent, understoodSummary, agentReplyText.`;

      const parsedRes = await providerPool.generateGeminiContent({
        contents: promptForRole,
        generationConfig: { responseMimeType: 'application/json' },
      });
      const data = JSON.parse((parsedRes.text || '{}').trim()) as Partial<IncomingWhatsAppRecord>;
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
      // Fallback deterministic matching below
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
