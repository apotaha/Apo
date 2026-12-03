import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bot } from 'lucide-react';
import {
  loadAssistantAvatarVideoConfig,
  resolveAssistantVideoCandidates,
  subscribeAssistantAvatarVideoConfig,
} from '../../services/assistantAvatarVideos';
import {
  isAgentVoiceActive,
  subscribeAgentSpeakingChange,
} from '../../services/geminiLiveAudioService';

export function useAgentSpeakingActive(localSpeaking = false): boolean {
  const [globalSpeaking, setGlobalSpeaking] = useState<boolean>(() =>
    isAgentVoiceActive()
  );

  useEffect(() => {
    setGlobalSpeaking(isAgentVoiceActive());
    return subscribeAgentSpeakingChange((speaking) => {
      setGlobalSpeaking(speaking);
    });
  }, []);

  return Boolean(localSpeaking || globalSpeaking);
}

export interface AssistantAvatarVideoStageProps {
  isSpeaking?: boolean;
  active?: boolean;
  compactFallback?: boolean;
  fillContainer?: boolean;
  sticky?: boolean;
  stickyTopClassName?: string;
  overlay?: ReactNode;
  className?: string;
}

export function AssistantAvatarVideoStage({
  isSpeaking = false,
  active = true,
  compactFallback = false,
  fillContainer = false,
  sticky = true,
  stickyTopClassName = 'top-0',
  overlay,
  className = '',
}: AssistantAvatarVideoStageProps) {
  const liveSpeaking = useAgentSpeakingActive(isSpeaking);
  const [videoConfig, setVideoConfig] = useState(() => loadAssistantAvatarVideoConfig());
  const [brokenVideoUrls, setBrokenVideoUrls] = useState<Record<string, boolean>>({});
  const [speakingCycleIndex, setSpeakingCycleIndex] = useState(0);

  useEffect(() => {
    return subscribeAssistantAvatarVideoConfig((next) => {
      setVideoConfig(next);
      setBrokenVideoUrls({});
    });
  }, []);

  // Build ordered list of playable speaking video URLs per configured slot (starting with selectedSpeakingIndex)
  const validSpeakingUrls = useMemo(() => {
    const orderedSlots = [
      videoConfig.speakingVideos[videoConfig.selectedSpeakingIndex],
      ...videoConfig.speakingVideos.filter((_, i) => i !== videoConfig.selectedSpeakingIndex),
    ];
    const resolvedPerSlot: string[] = [];
    for (const slot of orderedSlots) {
      const candidates = resolveAssistantVideoCandidates(slot?.url || '').filter(
        (u) => !brokenVideoUrls[u]
      );
      if (candidates.length > 0 && !resolvedPerSlot.includes(candidates[0])) {
        resolvedPerSlot.push(candidates[0]);
      }
    }
    return resolvedPerSlot;
  }, [videoConfig, brokenVideoUrls]);

  const activeSpeakingUrl =
    validSpeakingUrls.length > 0
      ? validSpeakingUrls[speakingCycleIndex % validSpeakingUrls.length]
      : '';

  const activeSilentUrl = useMemo(() => {
    const orderedSilentSlots = [
      videoConfig.silentVideos[videoConfig.selectedSilentIndex],
      ...videoConfig.silentVideos.filter((_, i) => i !== videoConfig.selectedSilentIndex),
    ];
    for (const slot of orderedSilentSlots) {
      const candidates = resolveAssistantVideoCandidates(slot?.url || '').filter(
        (u) => !brokenVideoUrls[u]
      );
      if (candidates.length > 0) return candidates[0];
    }
    return '';
  }, [videoConfig, brokenVideoUrls]);

  const speakingVideoRef = useRef<HTMLVideoElement | null>(null);
  const silentVideoRef = useRef<HTMLVideoElement | null>(null);
  const prevSpeakingRef = useRef<boolean>(false);

  // Reset cycle to primary speaking video whenever a new speaking turn starts
  useEffect(() => {
    if (liveSpeaking && !prevSpeakingRef.current) {
      setSpeakingCycleIndex(0);
    }
    prevSpeakingRef.current = liveSpeaking;
  }, [liveSpeaking]);

  // Enforce silent video-only properties so video playback never acquires OS audio focus or conflicts with mic capture
  const enforceSilentVideoOnly = (el: HTMLVideoElement | null) => {
    if (!el) return;
    el.muted = true;
    el.defaultMuted = true;
    try {
      el.volume = 0;
    } catch {
      // ignore read-only volume on iOS
    }
    try {
      (el as unknown as { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
    } catch {
      // ignore
    }
    try {
      const tracks = (el as unknown as { audioTracks?: ArrayLike<{ enabled: boolean }> }).audioTracks;
      if (tracks) {
        for (let i = 0; i < tracks.length; i += 1) {
          tracks[i].enabled = false;
        }
      }
    } catch {
      // ignore
    }
  };

  // Keep BOTH silent and speaking videos continuously playing muted in the background.
  // Because the speaking video runs behind the silent video at all times, switching the
  // front silent layer's opacity is instantaneous with zero decode latency or blink.
  useEffect(() => {
    if (!active) return;
    const ensureBothPlaying = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const silentEl = silentVideoRef.current;
      if (silentEl) {
        enforceSilentVideoOnly(silentEl);
        silentEl.playsInline = true;
        silentEl.loop = true;
        if (silentEl.paused) {
          void silentEl.play().catch(() => undefined);
        }
      }

      const speakEl = speakingVideoRef.current;
      if (speakEl) {
        enforceSilentVideoOnly(speakEl);
        speakEl.playsInline = true;
        speakEl.loop = validSpeakingUrls.length <= 1;
        if (speakEl.paused) {
          void speakEl.play().catch(() => undefined);
        }
      }
    };

    ensureBothPlaying();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        ensureBothPlaying();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [active, liveSpeaking, activeSpeakingUrl, activeSilentUrl, validSpeakingUrls.length]);

  const hasMultipleSpeakingVideos = validSpeakingUrls.length > 1;
  const showFallback = liveSpeaking ? !activeSpeakingUrl : !activeSilentUrl;

  return (
    <div
      data-assistant-video-stage="true"
      className={`${sticky ? `sticky ${stickyTopClassName}` : 'relative'} z-0 w-full ${
        fillContainer ? 'h-full' : 'aspect-[4/5] shrink-0'
      } bg-slate-950 overflow-hidden select-none ${className}`}
    >
      {/* Back Speaking Video Layer — ALWAYS running muted behind silent layer so switching is seamless */}
      {activeSpeakingUrl && (
        <video
          ref={speakingVideoRef}
          key={`speak-${activeSpeakingUrl}`}
          src={activeSpeakingUrl}
          autoPlay
          loop={!hasMultipleSpeakingVideos}
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          onLoadedData={(e) => {
            enforceSilentVideoOnly(e.currentTarget);
            if (active && e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onCanPlay={(e) => {
            enforceSilentVideoOnly(e.currentTarget);
            if (active && e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onEnded={() => {
            if (hasMultipleSpeakingVideos) {
              if (liveSpeaking) {
                setSpeakingCycleIndex((idx) => (idx + 1) % validSpeakingUrls.length);
              } else if (speakingVideoRef.current) {
                try {
                  speakingVideoRef.current.currentTime = 0;
                } catch {
                  // ignore
                }
                void speakingVideoRef.current.play().catch(() => undefined);
              }
            } else if (speakingVideoRef.current) {
              try {
                speakingVideoRef.current.currentTime = 0;
              } catch {
                // ignore
              }
              void speakingVideoRef.current.play().catch(() => undefined);
            }
          }}
          onError={() =>
            setBrokenVideoUrls((prev) => ({ ...prev, [activeSpeakingUrl]: true }))
          }
          className="absolute inset-0 z-0 h-full w-full object-cover opacity-100 transform-gpu backface-hidden"
        />
      )}

      {/* Front Silent / Idle Video Layer — continuously running, hides instantly when assistant speaks to reveal speaking video behind */}
      {activeSilentUrl && (
        <video
          ref={silentVideoRef}
          key={`silent-${activeSilentUrl}`}
          src={activeSilentUrl}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          onLoadedData={(e) => {
            enforceSilentVideoOnly(e.currentTarget);
            e.currentTarget.loop = true;
            if (active && e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onCanPlay={(e) => {
            enforceSilentVideoOnly(e.currentTarget);
            if (active && e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onError={() =>
            setBrokenVideoUrls((prev) => ({ ...prev, [activeSilentUrl]: true }))
          }
          className={`absolute inset-0 z-10 h-full w-full object-cover transform-gpu backface-hidden transition-opacity duration-75 ${
            liveSpeaking ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        />
      )}

      {/* Clean Adaptive Fallback Avatar Stage (Only When No Valid Video Exists) */}
      {showFallback && (
        <div
          className={`absolute inset-0 z-10 flex flex-col items-center justify-center text-center transition-colors duration-200 ${
            liveSpeaking
              ? 'bg-gradient-to-b from-slate-900 via-blue-950 to-slate-950'
              : 'bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950'
          }`}
        >
          <div
            className={`relative flex items-center justify-center rounded-full border-2 text-white transition-all duration-200 ${
              compactFallback
                ? 'h-[36%] w-[36%] min-h-9 min-w-9 max-h-20 max-w-20'
                : 'h-[38%] w-[38%] min-h-11 min-w-11 max-h-24 max-w-24'
            } ${
              liveSpeaking
                ? 'border-emerald-400 bg-gradient-to-br from-blue-600 via-emerald-500 to-cyan-500 shadow-[0_0_45px_rgba(16,185,129,0.55)] scale-105'
                : 'border-yellow-400/45 bg-gradient-to-br from-slate-800 to-slate-900 shadow-inner'
            }`}
          >
            {liveSpeaking && (
              <span
                aria-hidden="true"
                className="absolute -inset-2.5 rounded-full border border-emerald-400/50 animate-ping"
              />
            )}
            <Bot className="h-[52%] w-[52%]" aria-hidden="true" />
          </div>
        </div>
      )}

      {overlay && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between">
          {overlay}
        </div>
      )}
    </div>
  );
}
