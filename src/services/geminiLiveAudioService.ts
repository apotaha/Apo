import type { ElevenLabsPoolStatus, VoicePersonaId } from '../types/workspace';
import { resolveApiUrl, resolveWsUrl } from './apiBaseUrl';

export interface LiveVoiceCallbacks {
  onStatusChange: (status: 'idle' | 'connecting' | 'live' | 'error', message?: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onAudioLevel?: (level: number) => void;
}

export type SpeechChannelPriority = 'popup' | 'foreground' | 'background';

export interface SpeakVoiceOptions {
  priority?: SpeechChannelPriority;
  dedupeWindowMs?: number;
}

export interface SpeakVoiceResult {
  ok: boolean;
  engine?: 'elevenlabs' | 'gemini_tts' | 'browser_speech';
  keySlotUsed?: number | null;
  poolStatus?: ElevenLabsPoolStatus;
  suppressedByPopup?: boolean;
  error?: string;
}

function floatTo16BitPcmBase64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.length / 2);
  const floats = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i += 1) {
    floats[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return floats;
}

let activeTtsAudio: HTMLAudioElement | null = null;
let activeAudioFinishResolver: (() => void) | null = null;
let agentSpeakingFlag = false;
let agentSpeechEndedAtMs = 0;
let lastSpokenTextNormalized = '';
let lastSpokenAtMs = 0;
let lastInitiatedTextNormalized = '';
let lastInitiatedAtMs = 0;
let activeSpeechChannel: SpeechChannelPriority = 'background';
let popupSpeechActiveUntilMs = 0;
let activeSpokenRawText = '';
let activeSpokenCharProgress = 0;
let activeSpeechPlaybackStartedAtMs = 0;
const speakingListeners = new Set<(speaking: boolean) => void>();
const speechInterruptListeners = new Set<(info: { runId: number; reason: string }) => void>();

export function getRemainingSpokenText(): string {
  const full = activeSpokenRawText.trim();
  if (!full) return '';
  let charIdx = activeSpokenCharProgress;
  if (activeTtsAudio && activeTtsAudio.duration > 0 && Number.isFinite(activeTtsAudio.duration)) {
    const ratio = Math.max(0, Math.min(1, activeTtsAudio.currentTime / activeTtsAudio.duration));
    charIdx = Math.max(charIdx, Math.floor(ratio * full.length));
  } else if (activeSpeechPlaybackStartedAtMs > 0) {
    const estimated = Math.floor((Date.now() - activeSpeechPlaybackStartedAtMs) / 80);
    charIdx = Math.max(charIdx, estimated);
  }
  if (charIdx <= 0) return full;
  if (charIdx >= full.length - 12) return '';
  const sliceStart = full.lastIndexOf(' ', Math.max(0, charIdx - 4));
  const tail = full.slice(sliceStart > 0 ? sliceStart + 1 : charIdx).trim();
  return tail.length >= 10 ? tail : '';
}

export function subscribeSpeechInterrupt(
  listener: (info: { runId: number; reason: string }) => void
): () => void {
  speechInterruptListeners.add(listener);
  return () => {
    speechInterruptListeners.delete(listener);
  };
}

function notifySpeechInterrupt(runId: number, reason: string): void {
  for (const listener of speechInterruptListeners) {
    try {
      listener({ runId, reason });
    } catch {
      // ignore subscriber errors
    }
  }
}

function setAgentSpeakingState(next: boolean): void {
  if (agentSpeakingFlag === next) return;
  agentSpeakingFlag = next;
  for (const listener of speakingListeners) {
    try {
      listener(next);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function isAgentVoiceActive(): boolean {
  if (agentSpeakingFlag) return true;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking) {
    return true;
  }
  return false;
}

export function subscribeAgentSpeakingChange(
  listener: (speaking: boolean) => void
): () => void {
  speakingListeners.add(listener);
  return () => {
    speakingListeners.delete(listener);
  };
}

function normalizeArabicForEchoCompare(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAgentCurrentlySpeaking(): boolean {
  if (agentSpeakingFlag) return true;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking) {
    return true;
  }
  // Short acoustic room-echo tail cooldown; transcript self-echo filter covers 4500ms
  return Date.now() - agentSpeechEndedAtMs < 250;
}

export function isLikelySelfEchoTranscript(transcript: string): boolean {
  const cleanIncoming = normalizeArabicForEchoCompare(transcript);
  if (!cleanIncoming) return false;
  const speakingNow = isAgentCurrentlySpeaking();
  if (!lastSpokenTextNormalized || (!speakingNow && Date.now() - lastSpokenAtMs > 7000)) {
    return false;
  }

  if (
    cleanIncoming.length >= 4 &&
    lastSpokenTextNormalized.includes(cleanIncoming) &&
    (speakingNow || Date.now() - agentSpeechEndedAtMs < 4500)
  ) {
    return true;
  }

  const incomingWords = cleanIncoming.split(' ').filter((w) => w.length >= 2);
  if (incomingWords.length === 0) return false;
  const spokenSet = new Set(lastSpokenTextNormalized.split(' ').filter((w) => w.length >= 2));
  let overlap = 0;
  for (const w of incomingWords) {
    if (spokenSet.has(w)) overlap += 1;
  }
  const ratio = overlap / incomingWords.length;
  if (speakingNow) {
    if (incomingWords.every((w) => spokenSet.has(w))) {
      return true;
    }
    return ratio >= 0.6;
  }
  if (Date.now() - agentSpeechEndedAtMs < 4500) {
    if (incomingWords.length >= 1 && incomingWords.every((w) => spokenSet.has(w))) {
      return true;
    }
    return incomingWords.length >= 2 && ratio >= 0.68;
  }
  return false;
}

function pickBestArabicVoice(
  voices: SpeechSynthesisVoice[],
  persona: VoicePersonaId
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const arVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ar'));
  if (arVoices.length === 0) return null;

  const isFemaleName = (name: string) =>
    /hoda|salma|laila|mariam|amira|rana|sara|fatima|zaynab|female|woman|نورة|سلمى|هدى/i.test(
      name
    );
  const isMaleName = (name: string) =>
    /tariq|naayf|hamza|bassel|maged|shakir|male|man|طارق|أحمد/i.test(name);

  if (persona === 'young_man') {
    return (
      arVoices.find((v) => v.lang.toLowerCase().includes('eg') && isMaleName(v.name)) ||
      arVoices.find((v) => isMaleName(v.name)) ||
      arVoices.find((v) => v.lang.toLowerCase().includes('eg')) ||
      arVoices[0]
    );
  }

  return (
    arVoices.find((v) => v.lang.toLowerCase().includes('eg') && isFemaleName(v.name)) ||
    arVoices.find((v) => v.lang.toLowerCase().includes('eg')) ||
    arVoices.find((v) => isFemaleName(v.name)) ||
    arVoices[0]
  );
}

let activeSpeechRunId = 0;

async function runBrowserArabicVoice(
  text: string,
  persona: VoicePersonaId = 'egyptian_female',
  runId: number
): Promise<boolean> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return false;
  }

  lastSpokenTextNormalized = normalizeArabicForEchoCompare(text);
  lastSpokenAtMs = Date.now();
  activeSpokenRawText = text.trim();
  activeSpokenCharProgress = 0;
  activeSpeechPlaybackStartedAtMs = Date.now();

  try {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }

    let voices = synth.getVoices();
    if (voices.length === 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 350);
        synth.onvoiceschanged = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      voices = synth.getVoices();
    }

    if (activeSpeechRunId !== runId) {
      return false;
    }

    const utterance = new SpeechSynthesisUtterance(text.slice(0, 750));
    utterance.lang = 'ar-EG';
    const bestVoice = pickBestArabicVoice(voices, persona);
    if (bestVoice) {
      utterance.voice = bestVoice;
      utterance.lang = bestVoice.lang || 'ar-EG';
    }

    switch (persona) {
      case 'child':
        utterance.pitch = 1.48;
        utterance.rate = 1.06;
        break;
      case 'young_man':
        utterance.pitch = 0.88;
        utterance.rate = 1.0;
        break;
      case 'woman':
        utterance.pitch = 1.05;
        utterance.rate = 0.96;
        break;
      case 'egyptian_female':
      default:
        utterance.pitch = 1.15;
        utterance.rate = 1.02;
        break;
    }

    await new Promise<void>((resolve) => {
      const safetyTimer = setTimeout(() => resolve(), 18000);
      const startWatchTimer = setTimeout(() => {
        if (!synth.speaking && !synth.pending) {
          clearTimeout(safetyTimer);
          resolve();
        }
      }, 1200);
      utterance.onstart = () => {
        if (activeSpeechRunId === runId) {
          activeSpeechPlaybackStartedAtMs = Date.now();
          setAgentSpeakingState(true);
        }
      };
      utterance.onboundary = (ev: SpeechSynthesisEvent) => {
        if (activeSpeechRunId === runId && typeof ev.charIndex === 'number') {
          activeSpokenCharProgress = Math.max(activeSpokenCharProgress, ev.charIndex);
        }
      };
      utterance.onend = () => {
        clearTimeout(startWatchTimer);
        clearTimeout(safetyTimer);
        resolve();
      };
      utterance.onerror = () => {
        clearTimeout(startWatchTimer);
        clearTimeout(safetyTimer);
        resolve();
      };
      synth.speak(utterance);
    });
    return true;
  } catch {
    return false;
  } finally {
    if (activeSpeechRunId === runId) {
      setAgentSpeakingState(false);
      agentSpeechEndedAtMs = Date.now();
      activeSpokenRawText = '';
      activeSpokenCharProgress = 0;
      activeSpeechPlaybackStartedAtMs = 0;
    }
  }
}

export async function speakViaBrowserArabicVoice(
  text: string,
  persona: VoicePersonaId = 'egyptian_female',
  options?: SpeakVoiceOptions
): Promise<boolean> {
  const priority = options?.priority ?? 'foreground';
  if (
    priority === 'background' &&
    ((agentSpeakingFlag && activeSpeechChannel === 'popup') ||
      Date.now() < popupSpeechActiveUntilMs)
  ) {
    return false;
  }
  stopAgentTtsPlayback(priority === 'popup' ? 'popup_override' : 'new_speech');
  activeSpeechChannel = priority;
  activeSpeechRunId += 1;
  return runBrowserArabicVoice(text, persona, activeSpeechRunId);
}

export async function speakEgyptianVoice(
  text: string,
  persona: VoicePersonaId = 'egyptian_female',
  options?: SpeakVoiceOptions
): Promise<SpeakVoiceResult> {
  if (!text.trim() || typeof window === 'undefined') {
    return { ok: false, error: 'النص فارغ.' };
  }

  const priority = options?.priority ?? 'foreground';
  const dedupeWindowMs = options?.dedupeWindowMs ?? 2400;
  const normalized = normalizeArabicForEchoCompare(text);
  const now = Date.now();

  // Never allow lower-priority background narration to talk over or immediately behind an active popup speaker
  if (
    priority === 'background' &&
    ((agentSpeakingFlag && activeSpeechChannel === 'popup') ||
      now < popupSpeechActiveUntilMs)
  ) {
    return { ok: false, suppressedByPopup: true };
  }

  // Deduplicate identical utterances triggered within the same turn across overlapping hooks
  if (
    normalized &&
    normalized === lastInitiatedTextNormalized &&
    now - lastInitiatedAtMs < dedupeWindowMs &&
    (agentSpeakingFlag || now - agentSpeechEndedAtMs < dedupeWindowMs)
  ) {
    return { ok: false, suppressedByPopup: true };
  }

  stopAgentTtsPlayback(priority === 'popup' ? 'popup_override' : 'new_speech');
  activeSpeechChannel = priority;
  if (priority === 'popup') {
    popupSpeechActiveUntilMs = now + 9000;
  }
  activeSpeechRunId += 1;
  const runId = activeSpeechRunId;
  lastInitiatedTextNormalized = normalized;
  lastInitiatedAtMs = now;
  lastSpokenTextNormalized = normalized;
  lastSpokenAtMs = now;
  activeSpokenRawText = text.trim();
  activeSpokenCharProgress = 0;
  activeSpeechPlaybackStartedAtMs = now;

  let poolStatus: ElevenLabsPoolStatus | undefined;

  try {
    const res = await fetch(resolveApiUrl('/api/voice/speak'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: text.slice(0, 750),
        persona,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      audioBase64?: string | null;
      mimeType?: string | null;
      engine?: 'elevenlabs' | 'gemini_tts' | 'browser_speech';
      keySlotUsed?: number | null;
      poolStatus?: ElevenLabsPoolStatus;
      error?: string;
    };

    poolStatus = data.poolStatus;

    if (activeSpeechRunId !== runId) {
      return { ok: false, poolStatus, suppressedByPopup: true };
    }

    if (res.ok && data.ok && data.audioBase64) {
      try {
        const mime = data.mimeType || 'audio/wav';
        const audio = new Audio(`data:${mime};base64,${data.audioBase64}`);
        activeTtsAudio = audio;

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            activeAudioFinishResolver = null;
            resolve();
          };
          activeAudioFinishResolver = finish;
          audio.onplaying = () => {
            if (activeSpeechRunId === runId) {
              activeSpeechPlaybackStartedAtMs = Date.now();
              setAgentSpeakingState(true);
            }
          };
          audio.onended = finish;
          audio.onerror = () => {
            if (!settled) {
              settled = true;
              activeAudioFinishResolver = null;
              reject(new Error('audio_element_error'));
            }
          };
          void audio.play()
            .then(() => {
              if (activeSpeechRunId === runId && !settled) {
                activeSpeechPlaybackStartedAtMs = Date.now();
                setAgentSpeakingState(true);
              }
            })
            .catch((err) => {
              if (!settled) {
                settled = true;
                activeAudioFinishResolver = null;
                reject(err);
              }
            });
        });

        if (activeSpeechRunId === runId) {
          setAgentSpeakingState(false);
          agentSpeechEndedAtMs = Date.now();
          activeSpokenRawText = '';
          activeSpokenCharProgress = 0;
          activeSpeechPlaybackStartedAtMs = 0;
          if (priority === 'popup') {
            popupSpeechActiveUntilMs = Date.now() + 1400;
          }
        }
        return {
          ok: true,
          engine: data.engine,
          keySlotUsed: data.keySlotUsed,
          poolStatus,
        };
      } catch {
        setAgentSpeakingState(false);
        // Fall back cleanly to browser speech below
      }
    }
  } catch {
    // Fall through cleanly to local Arabic SpeechSynthesis
  }

  if (activeSpeechRunId !== runId) {
    return { ok: false, poolStatus, suppressedByPopup: true };
  }

  // Tier 3 guaranteed voice playback even when ElevenLabs credits are zero and server TTS is unavailable
  const browserSpoke = await runBrowserArabicVoice(text, persona, runId);
  if (activeSpeechRunId === runId && priority === 'popup') {
    popupSpeechActiveUntilMs = Date.now() + 1400;
  }
  return {
    ok: browserSpoke,
    engine: 'browser_speech',
    keySlotUsed: null,
    poolStatus,
    error: browserSpoke ? undefined : 'تعذر تشغيل الصوت على هذا المتصفح.',
  };
}

export async function speakAgentTextViaGeminiTts(
  text: string,
  enabled: boolean,
  persona: VoicePersonaId = 'egyptian_female',
  options?: SpeakVoiceOptions
): Promise<SpeakVoiceResult> {
  if (!enabled) return { ok: false };
  return speakEgyptianVoice(text, persona, options);
}

export function stopAgentTtsPlayback(reason = 'manual_stop'): void {
  activeSpeechRunId += 1;
  const currentRunId = activeSpeechRunId;
  if (activeTtsAudio) {
    activeTtsAudio.pause();
    activeTtsAudio = null;
  }
  if (activeAudioFinishResolver) {
    activeAudioFinishResolver();
    activeAudioFinishResolver = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis cancel errors
    }
  }
  setAgentSpeakingState(false);
  agentSpeechEndedAtMs = Date.now();
  if (reason !== 'popup_override') {
    popupSpeechActiveUntilMs = 0;
  }
  notifySpeechInterrupt(currentRunId, reason);
}

export async function fetchElevenLabsPoolStatus(): Promise<ElevenLabsPoolStatus | null> {
  try {
    const res = await fetch(resolveApiUrl('/api/elevenlabs/status'));
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean } & ElevenLabsPoolStatus;
    return data.ok ? data : null;
  } catch {
    return null;
  }
}

export async function rotateElevenLabsKey(): Promise<ElevenLabsPoolStatus | null> {
  try {
    const res = await fetch(resolveApiUrl('/api/elevenlabs/rotate'), { method: 'POST' });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean } & ElevenLabsPoolStatus;
    return data.ok ? data : null;
  } catch {
    return null;
  }
}

export class GeminiLiveSessionController {
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private micMuted = false;
  private speakerMuted = false;
  private echoGateEnabled = true;
  private lastOutputChunkMs = 0;
  private callbacks: LiveVoiceCallbacks;

  constructor(callbacks: LiveVoiceCallbacks) {
    this.callbacks = callbacks;
  }

  setMicMuted(muted: boolean) {
    this.micMuted = muted;
  }

  setEchoGateEnabled(enabled: boolean) {
    this.echoGateEnabled = enabled;
  }

  setSpeakerMuted(muted: boolean) {
    this.speakerMuted = muted;
    if (muted) {
      this.clearScheduledAudio();
    }
  }

  sendVideoFrame(base64Jpeg: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && base64Jpeg) {
      this.ws.send(JSON.stringify({ video: base64Jpeg }));
    }
  }

  private isAgentOutputActive(): boolean {
    if (this.speakerMuted) return false;
    if (this.activeSources.length > 0) return true;
    if (this.outputCtx && this.outputCtx.currentTime < this.nextStartTime + 0.45) {
      return true;
    }
    return Date.now() - this.lastOutputChunkMs < 650;
  }

  private clearScheduledAudio() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources = [];
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    setAgentSpeakingState(false);
    agentSpeechEndedAtMs = Date.now();
  }

  private schedulePcmPlayback(base64Audio: string) {
    if (this.speakerMuted || !this.outputCtx) return;
    const floats = base64PcmToFloat32(base64Audio);
    if (floats.length === 0) return;

    this.lastOutputChunkMs = Date.now();
    setAgentSpeakingState(true);
    const audioBuffer = this.outputCtx.createBuffer(1, floats.length, 24000);
    audioBuffer.getChannelData(0).set(floats);

    const source = this.outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + audioBuffer.duration;
    this.activeSources.push(source);
    source.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== source);
      this.lastOutputChunkMs = Date.now();
      if (this.activeSources.length === 0) {
        setAgentSpeakingState(false);
        agentSpeechEndedAtMs = Date.now();
      }
    };
  }

  async start(): Promise<void> {
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onStatusChange(
        'error',
        'المتصفح الحالي لا يدعم الوصول إلى الميكروفون.'
      );
      return;
    }

    this.callbacks.onStatusChange('connecting', 'جاري الاتصال بجلسة الصوت والرؤية الحية...');

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      this.inputCtx = new AudioContext({ sampleRate: 16000 });
      this.outputCtx = new AudioContext({ sampleRate: 24000 });
      this.nextStartTime = this.outputCtx.currentTime;

      const wsUrl = resolveWsUrl('/api/live');
      if (!wsUrl) {
        this.callbacks.onStatusChange(
          'error',
          'عنوان خادم HTTPS غير مضبوط لتشغيل جلسة الصوت الحية على Android. أضف عنوان الخادم من الإعدادات أولاً.'
        );
        return;
      }
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (!this.inputCtx || !this.micStream) return;
        this.sourceNode = this.inputCtx.createMediaStreamSource(this.micStream);
        this.processor = this.inputCtx.createScriptProcessor(4096, 1, 1);

        this.processor.onaudioprocess = (ev) => {
          if (this.micMuted || ws.readyState !== WebSocket.OPEN) return;
          // Suppress sending mic PCM while the assistant itself is speaking so it never hears itself
          if (this.echoGateEnabled && this.isAgentOutputActive()) {
            this.callbacks.onAudioLevel?.(0);
            return;
          }
          const samples = ev.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < samples.length; i += 1) {
            sum += Math.abs(samples[i]);
          }
          const avg = sum / samples.length;
          this.callbacks.onAudioLevel?.(Math.min(1, avg * 12));

          const base64 = floatTo16BitPcmBase64(samples);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        this.sourceNode.connect(this.processor);
        this.processor.connect(this.inputCtx.destination);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
          };
          if (msg.type === 'ready') {
            this.callbacks.onStatusChange(
              'live',
              'المحادثة الحية متصلة بعزل صدى صوت الوكيل — تكلّم أو شغّل الكاميرا ليرى الوكيل المشهد.'
            );
          } else if (msg.type === 'audio' && msg.data) {
            this.schedulePcmPlayback(msg.data);
          } else if (msg.type === 'input_transcript' && msg.text) {
            if (!isLikelySelfEchoTranscript(msg.text)) {
              this.callbacks.onInputTranscript(msg.text);
            }
          } else if (msg.type === 'output_transcript' && msg.text) {
            lastSpokenTextNormalized = normalizeArabicForEchoCompare(msg.text);
            lastSpokenAtMs = Date.now();
            this.callbacks.onOutputTranscript(msg.text);
          } else if (msg.type === 'interrupted') {
            this.clearScheduledAudio();
          } else if (msg.type === 'error') {
            this.callbacks.onStatusChange('error', msg.message || 'تعذر تشغيل الصوت الحي.');
            this.stop();
          } else if (msg.type === 'closed') {
            this.stop();
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        this.callbacks.onStatusChange('error', 'انقطع اتصال البث الصوتي بالخادم.');
        this.stop();
      };
    } catch (err) {
      this.callbacks.onStatusChange(
        'error',
        err instanceof Error
          ? `تعذر تشغيل الميكروفون: ${err.message}`
          : 'تعذر الوصول إلى الميكروفون.'
      );
      this.stop();
    }
  }

  sendTextTurn(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && text.trim()) {
      this.ws.send(JSON.stringify({ text: text.trim() }));
    }
  }

  stop() {
    this.clearScheduledAudio();
    try {
      this.processor?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) {
      this.ws.close();
    }
    this.ws = null;
    void this.inputCtx?.close();
    void this.outputCtx?.close();
    this.inputCtx = null;
    this.outputCtx = null;
    this.callbacks.onStatusChange('idle');
  }
}
