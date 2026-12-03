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

export const DEFAULT_ASSISTANT_AVATAR_VIDEOS: AssistantAvatarVideoConfig = {
  speakingVideos: [
    { id: 'speak-1', label: 'كلام 1', url: '' },
    { id: 'speak-2', label: 'كلام 2', url: '' },
    { id: 'speak-3', label: 'كلام 3', url: '' },
  ],
  silentVideos: [
    { id: 'silent-1', label: 'سكوت 1', url: '' },
    { id: 'silent-2', label: 'سكوت 2', url: '' },
    { id: 'silent-3', label: 'سكوت 3', url: '' },
  ],
  selectedSpeakingIndex: 0,
  selectedSilentIndex: 0,
};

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
  } catch {
    // ignore storage quota errors
  }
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
