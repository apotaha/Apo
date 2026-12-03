export interface AssistantVideoSlot {
  id: string;
  label: string;
  url: string;
}

export interface AssistantAvatarVideoConfig {
  speakingVideos: [AssistantVideoSlot, AssistantVideoSlot, AssistantVideoSlot];
  silentVideos: [AssistantVideoSlot, AssistantVideoSlot, AssistantVideoSlot];
  selectedSpeakingIndex: 0 | 1 | 2;
  selectedSilentIndex: 0 | 1 | 2;
}

const STORAGE_KEY = 'madar_assistant_avatar_videos_v1';
const CONFIG_UPDATED_EVENT = 'madar-assistant-videos-updated';
const R2_PUBLIC_MEDIA_BASE = 'https://pub-f26b492b3b434f52832df2e87ac4e617.r2.dev';

export const DEFAULT_ASSISTANT_AVATAR_VIDEOS: AssistantAvatarVideoConfig = {
  speakingVideos: [
    {
      id: 'speak-1',
      label: 'كلام 1',
      url: `${R2_PUBLIC_MEDIA_BASE}/video%201k.mp4`,
    },
    { id: 'speak-2', label: 'كلام 2', url: '' },
    { id: 'speak-3', label: 'كلام 3', url: '' },
  ],
  silentVideos: [
    {
      id: 'silent-1',
      label: 'سكوت 1',
      url: `${R2_PUBLIC_MEDIA_BASE}/Video%20s1.mp4`,
    },
    { id: 'silent-2', label: 'سكوت 2', url: '' },
    { id: 'silent-3', label: 'سكوت 3', url: '' },
  ],
  selectedSpeakingIndex: 0,
  selectedSilentIndex: 0,
};

function mapKnownLocalBundledVideo(urlOrPath: string): string | null {
  let decoded = urlOrPath.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw
  }
  const lower = decoded.toLowerCase();
  if (lower.endsWith('/video s1.mp4') || lower === 'video s1.mp4' || lower.endsWith('/video-s1.mp4')) {
    return '/media/video-s1.mp4';
  }
  if (lower.endsWith('/video 1k.mp4') || lower === 'video 1k.mp4' || lower.endsWith('/video-1k.mp4')) {
    return '/media/video-1k.mp4';
  }
  return null;
}

/**
 * Resolves ordered playable video URLs for a configured slot.
 * Because `media.roohpro.com/*` currently returns an empty 0-byte `text/html` SPA response,
 * any `media.roohpro.com/<file>` URL is automatically resolved to the live Cloudflare R2
 * bucket URL + bundled offline `/media/*.mp4` fallback so the video always loads and plays.
 */
export function resolveAssistantVideoCandidates(rawUrl: string): string[] {
  const clean = rawUrl.trim();
  if (!clean) return [];

  const candidates: string[] = [];
  const pushUnique = (u: string | null | undefined) => {
    const val = (u || '').trim();
    if (val && isValidAssistantVideoUrl(val) && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  try {
    if (clean.startsWith('http://') || clean.startsWith('https://')) {
      const parsed = new URL(clean);
      const host = parsed.hostname.toLowerCase();
      const relPath = parsed.pathname.replace(/^\/+/, '');
      const localBundled = mapKnownLocalBundledVideo(parsed.pathname);

      if (host === 'media.roohpro.com' && relPath) {
        pushUnique(`${R2_PUBLIC_MEDIA_BASE}/${relPath}${parsed.search}`);
        pushUnique(localBundled);
        pushUnique(clean);
        return candidates;
      }

      if (host.endsWith('.r2.dev')) {
        pushUnique(clean);
        pushUnique(localBundled);
        return candidates;
      }

      pushUnique(clean);
      pushUnique(localBundled);
      return candidates;
    }
  } catch {
    // Fall through to direct candidate
  }

  pushUnique(clean);
  pushUnique(mapKnownLocalBundledVideo(clean));
  return candidates;
}

export function resolvePrimaryAssistantVideoUrl(rawUrl: string): string {
  return resolveAssistantVideoCandidates(rawUrl)[0] || '';
}

function sanitizeSlot(
  raw: unknown,
  fallback: AssistantVideoSlot
): AssistantVideoSlot {
  const codeUrl = fallback.url.trim();
  if (!raw || typeof raw !== 'object') return { ...fallback, url: codeUrl };
  const record = raw as Partial<AssistantVideoSlot>;
  const storedUrl = typeof record.url === 'string' ? record.url.trim() : '';
  return {
    id: typeof record.id === 'string' && record.id.trim() ? record.id : fallback.id,
    label:
      typeof record.label === 'string' && record.label.trim()
        ? record.label.trim().slice(0, 32)
        : fallback.label,
    url: codeUrl || storedUrl,
  };
}

function clampIndex(idx: unknown): 0 | 1 | 2 {
  if (idx === 1 || idx === 2) return idx;
  return 0;
}

export function loadAssistantAvatarVideoConfig(): AssistantAvatarVideoConfig {
  if (typeof window === 'undefined') {
    return structuredClone(DEFAULT_ASSISTANT_AVATAR_VIDEOS);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_ASSISTANT_AVATAR_VIDEOS);
    const parsed = JSON.parse(raw) as Partial<AssistantAvatarVideoConfig>;
    const sp = Array.isArray(parsed.speakingVideos) ? parsed.speakingVideos : [];
    const si = Array.isArray(parsed.silentVideos) ? parsed.silentVideos : [];

    return {
      speakingVideos: [
        sanitizeSlot(sp[0], DEFAULT_ASSISTANT_AVATAR_VIDEOS.speakingVideos[0]),
        sanitizeSlot(sp[1], DEFAULT_ASSISTANT_AVATAR_VIDEOS.speakingVideos[1]),
        sanitizeSlot(sp[2], DEFAULT_ASSISTANT_AVATAR_VIDEOS.speakingVideos[2]),
      ],
      silentVideos: [
        sanitizeSlot(si[0], DEFAULT_ASSISTANT_AVATAR_VIDEOS.silentVideos[0]),
        sanitizeSlot(si[1], DEFAULT_ASSISTANT_AVATAR_VIDEOS.silentVideos[1]),
        sanitizeSlot(si[2], DEFAULT_ASSISTANT_AVATAR_VIDEOS.silentVideos[2]),
      ],
      selectedSpeakingIndex: clampIndex(parsed.selectedSpeakingIndex),
      selectedSilentIndex: clampIndex(parsed.selectedSilentIndex),
    };
  } catch {
    return structuredClone(DEFAULT_ASSISTANT_AVATAR_VIDEOS);
  }
}

export function saveAssistantAvatarVideoConfig(
  config: AssistantAvatarVideoConfig
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(CONFIG_UPDATED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function subscribeAssistantAvatarVideoConfig(
  listener: (config: AssistantAvatarVideoConfig) => void
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => listener(loadAssistantAvatarVideoConfig());
  window.addEventListener(CONFIG_UPDATED_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CONFIG_UPDATED_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function isValidAssistantVideoUrl(rawUrl: string): boolean {
  const clean = rawUrl.trim();
  if (!clean) return false;
  if (clean.startsWith('/') || clean.startsWith('blob:') || clean.startsWith('data:video/')) {
    return true;
  }
  try {
    const u = new URL(clean);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
