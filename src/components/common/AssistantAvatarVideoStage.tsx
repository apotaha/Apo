import { useEffect, useRef, useState } from 'react';
import { Bot } from 'lucide-react';
import {
  isValidAssistantVideoUrl,
  loadAssistantAvatarVideoConfig,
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
  className?: string;
}

export function AssistantAvatarVideoStage({
  isSpeaking = false,
  active = true,
  compactFallback = false,
  className = '',
}: AssistantAvatarVideoStageProps) {
  const liveSpeaking = useAgentSpeakingActive(isSpeaking);
  const [videoConfig] = useState(() => loadAssistantAvatarVideoConfig());
  const [brokenVideoUrls, setBrokenVideoUrls] = useState<Record<string, boolean>>({});

  const speakingVideoRef = useRef<HTMLVideoElement | null>(null);
  const silentVideoRef = useRef<HTMLVideoElement | null>(null);

  const activeSpeakingSlot =
    videoConfig.speakingVideos[videoConfig.selectedSpeakingIndex] ||
    videoConfig.speakingVideos[0];
  const activeSilentSlot =
    videoConfig.silentVideos[videoConfig.selectedSilentIndex] ||
    videoConfig.silentVideos[0];

  const activeSpeakingUrl = isValidAssistantVideoUrl(activeSpeakingSlot.url)
    ? activeSpeakingSlot.url.trim()
    : '';
  const activeSilentUrl = isValidAssistantVideoUrl(activeSilentSlot.url)
    ? activeSilentSlot.url.trim()
    : '';

  useEffect(() => {
    if (!active) return;
    const ensurePlay = (el: HTMLVideoElement | null, restartFromZero: boolean) => {
      if (!el) return;
      el.muted = true;
      el.defaultMuted = true;
      el.playsInline = true;
      if (restartFromZero && el.readyState >= 2) {
        try {
          el.currentTime = 0;
        } catch {
          // ignore seek restrictions on non-seekable streams
        }
      }
      if (el.paused) {
        void el.play().catch(() => undefined);
      }
    };

    ensurePlay(speakingVideoRef.current, liveSpeaking);
    ensurePlay(silentVideoRef.current, !liveSpeaking);
  }, [active, liveSpeaking, activeSpeakingUrl, activeSilentUrl]);

  const showFallback = liveSpeaking
    ? !activeSpeakingUrl || Boolean(brokenVideoUrls[activeSpeakingUrl])
    : !activeSilentUrl || Boolean(brokenVideoUrls[activeSilentUrl]);

  const activeUrl = liveSpeaking ? activeSpeakingUrl : activeSilentUrl;

  return (
    <div
      data-assistant-video-stage="true"
      className={`sticky top-0 z-0 w-full aspect-square bg-slate-950 overflow-hidden select-none ${className}`}
    >
      {/* Pre-mounted Speaking Video Layer */}
      {activeSpeakingUrl && !brokenVideoUrls[activeSpeakingUrl] && (
        <video
          ref={speakingVideoRef}
          key={`speak-${activeSpeakingUrl}`}
          src={activeSpeakingUrl}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          preload="auto"
          onLoadedData={(e) => {
            e.currentTarget.muted = true;
            void e.currentTarget.play().catch(() => undefined);
          }}
          onCanPlay={(e) => {
            e.currentTarget.muted = true;
            if (e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onError={() =>
            setBrokenVideoUrls((prev) => ({ ...prev, [activeSpeakingUrl]: true }))
          }
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${
            liveSpeaking ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
          }`}
        />
      )}

      {/* Pre-mounted Silent / Idle Video Layer */}
      {activeSilentUrl && !brokenVideoUrls[activeSilentUrl] && (
        <video
          ref={silentVideoRef}
          key={`silent-${activeSilentUrl}`}
          src={activeSilentUrl}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          preload="auto"
          onLoadedData={(e) => {
            e.currentTarget.muted = true;
            void e.currentTarget.play().catch(() => undefined);
          }}
          onCanPlay={(e) => {
            e.currentTarget.muted = true;
            if (e.currentTarget.paused) {
              void e.currentTarget.play().catch(() => undefined);
            }
          }}
          onError={() =>
            setBrokenVideoUrls((prev) => ({ ...prev, [activeSilentUrl]: true }))
          }
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${
            !liveSpeaking ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
          }`}
        />
      )}

      {/* Clean Fallback Avatar Stage When Video URL Is Not Yet Embedded */}
      {showFallback && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center text-center transition-colors duration-200 ${
            compactFallback ? 'gap-3 px-4' : 'gap-4 px-6'
          } ${
            liveSpeaking
              ? 'bg-gradient-to-b from-slate-900 via-blue-950 to-slate-950'
              : 'bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950'
          }`}
        >
          <div
            className={`relative flex items-center justify-center rounded-full border-2 text-white transition-all duration-200 ${
              compactFallback ? 'h-20 w-20' : 'h-24 w-24'
            } ${
              liveSpeaking
                ? 'border-emerald-400 bg-gradient-to-br from-blue-600 via-emerald-500 to-cyan-500 shadow-[0_0_45px_rgba(16,185,129,0.55)] scale-105'
                : 'border-slate-700 bg-gradient-to-br from-slate-800 to-slate-900 shadow-inner'
            }`}
          >
            {liveSpeaking && (
              <span
                aria-hidden="true"
                className="absolute -inset-3 rounded-full border border-emerald-400/50 animate-ping"
              />
            )}
            <Bot className={compactFallback ? 'h-9 w-9' : 'h-11 w-11'} aria-hidden="true" />
          </div>

          <div className="space-y-1.5 max-w-sm">
            <p className="text-sm sm:text-base font-bold text-white">
              {liveSpeaking
                ? 'المساعد يتحدث الآن'
                : 'المساعد في وضع السكوت والاستماع'}
            </p>
            <p className="text-xs text-slate-300 leading-relaxed">
              {activeUrl && brokenVideoUrls[activeUrl]
                ? 'تعذر تحميل رابط الفيديو الحالي — يرجى التأكد من الرابط المدمج.'
                : 'أرسل رابط فيديو الكلام وفيديو السكوت داخل المحادثة ليتم دمجهما في التطبيق.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
