import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Layers,
  Loader2,
  Play,
  Square,
  Users,
  Volume2,
} from 'lucide-react';
import type { GeneratedVideoStory, VideoStoryScene, VoicePersonaId } from '../../types/workspace';
import { speakViaBrowserArabicVoice } from '../../services/geminiLiveAudioService';

interface AiVideoStoryPlayerProps {
  story: GeneratedVideoStory;
}

const PERSONA_BADGE_MAP: Record<VoicePersonaId, { bg: string; emoji: string; accentHex: string }> = {
  child: { bg: 'bg-amber-100 text-amber-900 border-amber-300', emoji: '🧒', accentHex: '#f59e0b' },
  young_man: { bg: 'bg-blue-100 text-blue-900 border-blue-300', emoji: '👨', accentHex: '#3b82f6' },
  woman: { bg: 'bg-rose-100 text-rose-900 border-rose-300', emoji: '👩', accentHex: '#ec4899' },
  egyptian_female: { bg: 'bg-emerald-100 text-emerald-900 border-emerald-300', emoji: '✨', accentHex: '#10b981' },
};

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawSceneFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  storyTitle: string,
  scene: VideoStoryScene,
  totalScenes: number,
  progressRatio: number,
  pulsePhase: number,
  isPlaying: boolean
) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(scene.accentColor)
    ? scene.accentColor
    : '#2563eb';
  const personaMeta = PERSONA_BADGE_MAP[scene.characterPersona] ?? PERSONA_BADGE_MAP.egyptian_female;

  // Layer 1: Deep studio radial + linear gradient backdrop
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#060b19');
  grad.addColorStop(0.5, accent);
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Layer 2: Ambient geometric grid & multi-depth glow orbs (parallax motion)
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  const gridOffset = (pulsePhase * 22) % 64;
  for (let x = -gridOffset; x < width; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.globalAlpha = 0.24;
  ctx.fillStyle = personaMeta.accentHex;
  const r1 = 150 + Math.sin(pulsePhase * 2.1) * 24;
  ctx.beginPath();
  ctx.arc(width * 0.16 + Math.sin(pulsePhase) * 18, height * 0.25, r1, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#38bdf8';
  const r2 = 190 + Math.cos(pulsePhase * 1.5) * 28;
  ctx.beginPath();
  ctx.arc(width * 0.86, height * 0.72 + Math.cos(pulsePhase) * 14, r2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Layer 3: Elevated frosted frame card
  ctx.save();
  ctx.fillStyle = 'rgba(9, 14, 28, 0.78)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 2.5;
  const pad = 42;
  ctx.beginPath();
  ctx.roundRect(pad, pad, width - pad * 2, height - pad * 2, 28);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Layer 4: Stylized Character Avatar Portrait Card with speaking waveform ring (Left side in RTL composition)
  const avatarCenterX = 188;
  const avatarCenterY = 276;
  ctx.save();
  const ringPulse = isPlaying ? 8 + Math.sin(pulsePhase * 8) * 6 : 2;
  ctx.strokeStyle = personaMeta.accentHex;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(avatarCenterX, avatarCenterY, 82 + ringPulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.arc(avatarCenterX, avatarCenterY, 74, 0, Math.PI * 2);
  ctx.fill();

  // Subtle illustrated silhouette inside avatar ring
  ctx.fillStyle = personaMeta.accentHex;
  ctx.beginPath();
  ctx.arc(avatarCenterX, avatarCenterY - 18, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(avatarCenterX - 34, avatarCenterY + 12, 68, 42, 20);
  ctx.fill();

  // Active waveform equalizer bars beneath avatar
  for (let b = 0; b < 7; b += 1) {
    const barH = isPlaying
      ? 10 + Math.abs(Math.sin(pulsePhase * 9 + b * 0.85)) * 22
      : 8;
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(avatarCenterX - 42 + b * 13, avatarCenterY + 96 - barH / 2, 7, barH);
  }
  ctx.restore();

  // RTL Text Composition Layer
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';

  // Top studio pill bar
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${storyTitle}  •  مشهد ${scene.sceneNumber} من ${totalScenes}`,
    width - 78,
    102
  );

  // Camera motion / recast metadata tag
  const motionTag = scene.cameraMotion
    ? `الكاميرا والمؤثرات: ${scene.cameraMotion}`
    : 'إخراج HD متعدد الطبقات';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 19px system-ui, -apple-system, sans-serif';
  ctx.fillText(motionTag, width - 78, 138);

  // Recast Character Speaker Label
  const displaySpeaker = scene.recastCharacterName
    ? `${scene.recastCharacterName} (${scene.characterLabel})`
    : scene.characterLabel;
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(`الشخصية البديلة: ${displaySpeaker}`, width - 78, 188);

  // Scene Visual Title (respecting avatar zone on left)
  const textMaxW = width - 380;
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
  const titleLines = wrapCanvasText(ctx, scene.visualTitle, textMaxW).slice(0, 2);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, width - 78, 252 + i * 54);
  });

  if (scene.layerSummary) {
    ctx.fillStyle = '#a7f3d0';
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    const layerLines = wrapCanvasText(ctx, scene.layerSummary, textMaxW).slice(0, 2);
    layerLines.forEach((line, i) => {
      ctx.fillText(line, width - 78, 372 + i * 28);
    });
  }

  // Kinetic RTL Egyptian Dialogue Subtitle Box
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.roundRect(72, height - 226, width - 144, 142, 22);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 31px system-ui, -apple-system, sans-serif';
  const dialogueLines = wrapCanvasText(ctx, scene.egyptianDialogue, width - 210).slice(0, 3);
  dialogueLines.forEach((line, i) => {
    ctx.fillText(line, width - 104, height - 174 + i * 42);
  });

  // HD Timeline Progress Bar
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(72, height - 64, width - 144, 10);
  const clampedRatio = Math.min(1, Math.max(0.04, progressRatio));
  ctx.fillStyle = '#34d399';
  ctx.fillRect(
    width - 72 - (width - 144) * clampedRatio,
    height - 64,
    (width - 144) * clampedRatio,
    10
  );
}

export function AiVideoStoryPlayer({ story }: AiVideoStoryPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const cancelledRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [layersExpanded, setLayersExpanded] = useState(Boolean(story.layerAnalysis));

  const currentScene = story.scenes[activeSceneIndex] ?? story.scenes[0];

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();

    const renderLoop = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas && currentScene) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const elapsed = (now - start) / 1000;
          const ratio = (activeSceneIndex + 1) / Math.max(1, story.scenes.length);
          drawSceneFrame(
            ctx,
            canvas.width,
            canvas.height,
            story.title,
            currentScene,
            story.scenes.length,
            ratio,
            elapsed,
            true
          );
        }
      }
      if (isPlaying) {
        rafId = requestAnimationFrame(renderLoop);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(renderLoop);
    } else {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx && currentScene) {
        drawSceneFrame(
          ctx,
          canvas.width,
          canvas.height,
          story.title,
          currentScene,
          story.scenes.length,
          (activeSceneIndex + 1) / Math.max(1, story.scenes.length),
          0.4,
          false
        );
      }
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, activeSceneIndex, currentScene, story]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      activeAudioRef.current?.pause();
    };
  }, []);

  const stopPlayback = () => {
    cancelledRef.current = true;
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    setIsPlaying(false);
  };

  const playSingleSceneAudio = async (scene: VideoStoryScene): Promise<void> => {
    if (!scene.audioBase64) {
      const spoke = await speakViaBrowserArabicVoice(
        scene.egyptianDialogue,
        scene.characterPersona
      );
      if (!spoke) {
        await new Promise((r) => setTimeout(r, 2600));
      }
      return;
    }
    await new Promise<void>((resolve) => {
      const mime = scene.mimeType || 'audio/wav';
      const audio = new Audio(`data:${mime};base64,${scene.audioBase64}`);
      activeAudioRef.current = audio;
      audio.onended = () => resolve();
      audio.onerror = () => resolve();
      void audio.play().catch(() => resolve());
    });
  };

  const handlePlayAll = async () => {
    if (story.scenes.length === 0) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    cancelledRef.current = false;
    setIsPlaying(true);

    for (let i = 0; i < story.scenes.length; i += 1) {
      if (cancelledRef.current) break;
      setActiveSceneIndex(i);
      await playSingleSceneAudio(story.scenes[i]);
    }
    setIsPlaying(false);
  };

  const handlePlaySceneAt = async (index: number) => {
    if (!story.scenes[index]) return;
    stopPlayback();
    setTimeout(async () => {
      cancelledRef.current = false;
      setActiveSceneIndex(index);
      setIsPlaying(true);
      await playSingleSceneAudio(story.scenes[index]);
      setIsPlaying(false);
    }, 30);
  };

  const handleDownloadWebm = async () => {
    const canvas = canvasRef.current;
    if (!canvas || story.scenes.length === 0 || typeof MediaRecorder === 'undefined') return;
    stopPlayback();
    setExporting(true);

    try {
      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      const canvasStream = canvas.captureStream(24);
      const combined = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const recorder = new MediaRecorder(combined, {
        mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : 'video/webm',
      });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start();
      setIsPlaying(true);

      for (let i = 0; i < story.scenes.length; i += 1) {
        setActiveSceneIndex(i);
        const scene = story.scenes[i];
        if (scene.audioBase64) {
          const bin = atob(scene.audioBase64);
          const bytes = new Uint8Array(bin.length);
          for (let j = 0; j < bin.length; j += 1) bytes[j] = bin.charCodeAt(j);
          const decoded = await audioCtx.decodeAudioData(bytes.buffer.slice(0));
          const src = audioCtx.createBufferSource();
          src.buffer = decoded;
          src.connect(dest);
          src.connect(audioCtx.destination);
          await new Promise<void>((resolve) => {
            src.onended = () => resolve();
            src.start();
          });
        } else {
          await new Promise((r) => setTimeout(r, 2400));
        }
      }

      recorder.stop();
      setIsPlaying(false);
      await donePromise;
      await audioCtx.close();

      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-hd-video-${Date.now()}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-indigo-200 bg-white p-3.5 space-y-3 shadow-xs w-full max-w-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 via-amber-500 to-blue-600 text-white">
            <Film className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              {story.title}
            </h4>
            <p className="text-[11px] text-slate-500 truncate">
              {story.summary}
              {story.sourceDurationLabel ? ` · مدة المصدر: ${story.sourceDurationLabel}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handlePlayAll()}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold text-white transition-colors ${
              isPlaying
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-gradient-to-l from-blue-600 to-emerald-500 hover:opacity-95'
            }`}
          >
            {isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isPlaying ? 'إيقاف الفيديو' : 'تشغيل الفيديو HD'}</span>
          </button>

          <button
            type="button"
            disabled={exporting || story.scenes.length === 0}
            onClick={() => void handleDownloadWebm()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{exporting ? 'جاري التصدير...' : 'تحميل الفيديو HD (WebM)'}</span>
          </button>
        </div>
      </div>

      {/* HD 1280x720 Canvas Preview */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
        <canvas
          ref={canvasRef}
          width={1280}
          height={720}
          className="w-full h-auto block"
        />
      </div>

      {/* Collapsible 4-Layer Video Analysis & Character Recast Breakdown */}
      {story.layerAnalysis && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
          <button
            type="button"
            onClick={() => setLayersExpanded((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-xs font-bold text-blue-900"
          >
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-blue-600" />
              <span>
                تحليل الطبقات الـ 4 والشخصيات الجديدة البديلة ({story.layerAnalysis.recastCharacters.length})
              </span>
            </span>
            {layersExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {layersExpanded && (
            <div className="space-y-2.5 text-xs">
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <span className="rounded-lg border border-blue-200 bg-white px-2 py-0.5 text-blue-800">
                  المدة: {story.layerAnalysis.durationLabel}
                </span>
                <span className="rounded-lg border border-indigo-200 bg-white px-2 py-0.5 text-indigo-800">
                  الأبعاد: {story.layerAnalysis.aspectRatio}
                </span>
                <span className="rounded-lg border border-emerald-200 bg-white px-2 py-0.5 text-emerald-800">
                  الإيقاع: {story.layerAnalysis.pacing}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-0.5">
                  <span className="text-[11px] font-bold text-blue-700">1. الطبقة البصرية والإضاءة</span>
                  <p className="text-[11px] text-slate-700 leading-relaxed">{story.layerAnalysis.visualLayer}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-0.5">
                  <span className="text-[11px] font-bold text-indigo-700">2. طبقة الحركة والانتقالات</span>
                  <p className="text-[11px] text-slate-700 leading-relaxed">{story.layerAnalysis.motionAndTransitionsLayer}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-0.5">
                  <span className="text-[11px] font-bold text-rose-700">3. طبقة الصوت والأداء</span>
                  <p className="text-[11px] text-slate-700 leading-relaxed">{story.layerAnalysis.audioAndMusicLayer}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-0.5">
                  <span className="text-[11px] font-bold text-amber-700">4. طبقة النصوص والجرافيك</span>
                  <p className="text-[11px] text-slate-700 leading-relaxed">{story.layerAnalysis.typographyAndOverlayLayer}</p>
                </div>
              </div>

              {story.layerAnalysis.recastCharacters.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-white p-2.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-800">
                    <Users className="h-3.5 w-3.5" />
                    <span>استبدال الشخصيات الأصلية بشخصيات جديدة بالكامل:</span>
                  </div>
                  {story.layerAnalysis.originalCharacters.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      الشخصيات الأصلية التي تم رصدها: {story.layerAnalysis.originalCharacters.join('، ')}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {story.layerAnalysis.recastCharacters.map((rc, i) => (
                      <div key={i} className="rounded-lg border border-emerald-100 bg-emerald-50/60 px-2.5 py-1.5 text-[11px]">
                        <span className="font-bold text-slate-900">{rc.newCharacterName}</span>
                        <span className="text-emerald-700"> · {rc.personaLabel} (بديلاً عن: {rc.originalRole})</span>
                        <p className="text-slate-600">{rc.visualStyle}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Multi-Persona Scene Track */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {story.scenes.map((scene, idx) => {
          const isCurrent = idx === activeSceneIndex;
          const badge = PERSONA_BADGE_MAP[scene.characterPersona] ?? PERSONA_BADGE_MAP.egyptian_female;
          return (
            <div
              key={scene.sceneNumber}
              className={`rounded-xl border p-2.5 text-xs space-y-1.5 transition-colors ${
                isCurrent
                  ? 'border-blue-400 bg-blue-50/70'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${badge.bg}`}
                >
                  <span>{badge.emoji}</span>
                  <span>{scene.recastCharacterName ? `${scene.recastCharacterName} (${scene.characterLabel})` : scene.characterLabel}</span>
                </span>

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold text-slate-500">
                    {scene.voiceEngine === 'elevenlabs' && scene.keySlotUsed
                      ? `ElevenLabs مفتاح #${scene.keySlotUsed}`
                      : 'صوت مصري فوري'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handlePlaySceneAt(idx)}
                    aria-label={`تشغيل صوت مشهد ${scene.sceneNumber}`}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-blue-200 bg-white text-blue-600 hover:bg-blue-50"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <p className="font-semibold text-slate-900 text-[11px]">{scene.visualTitle}</p>
              {scene.cameraMotion && (
                <p className="text-[10px] font-medium text-indigo-700">{scene.cameraMotion}</p>
              )}
              <p className="text-slate-700 leading-relaxed">{scene.egyptianDialogue}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
