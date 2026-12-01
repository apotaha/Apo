import type { AlertSoundPreset } from '../types/workspace';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {
      // Ignore autoplay blocks until next gesture
    });
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  peakGain: number,
  type: OscillatorType = 'sine'
) {
  const startAt = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const harmonic = ctx.createOscillator();
  const gain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);

  // Subtle 2x overtone for crystal clarity on phone speakers
  harmonic.type = 'triangle';
  harmonic.frequency.setValueAtTime(freq * 2, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);

  harmonicGain.gain.setValueAtTime(0.0001, startAt);
  harmonicGain.gain.exponentialRampToValueAtTime(peakGain * 0.22, startAt + 0.02);
  harmonicGain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec * 0.85);

  osc.connect(gain);
  harmonic.connect(harmonicGain);
  gain.connect(ctx.destination);
  harmonicGain.connect(ctx.destination);

  osc.start(startAt);
  harmonic.start(startAt);
  osc.stop(startAt + durationSec + 0.05);
  harmonic.stop(startAt + durationSec + 0.05);
}

export const SOUND_PRESET_LABELS: Record<
  AlertSoundPreset,
  { name: string; description: string }
> = {
  crystal_chime: {
    name: 'رنين الوكيل الكريستالي (المميز)',
    description: 'نغمة رباعية صاعدة واضحة تميز تواصل الوكيل معك فوراً على الهاتف',
  },
  executive_pulse: {
    name: 'نبضة الاستشارة العاجلة',
    description: 'رنين مزدوج واضح عند التوقف عند قاعدة أو جزئية مهمة بانتظار قرارك',
  },
  warm_beacon: {
    name: 'نغمة إتمام المهمة الهادئة',
    description: 'تآلف صوتي دافئ عند اكتمال المهمة وتجهيز المخرجات',
  },
};

export function playAgentDistinctiveSound(
  preset: AlertSoundPreset = 'crystal_chime',
  urgency: 'normal' | 'urgent' = 'normal'
): boolean {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(urgency === 'urgent' ? [220, 90, 220, 90, 280] : [160, 80, 200]);
    }

    const ctx = getAudioContext();
    if (!ctx) return false;

    if (preset === 'executive_pulse' || urgency === 'urgent') {
      // Distinctive double-bell attention motif: A5 -> E6 -> A5 -> E6
      scheduleTone(ctx, 880, 0.0, 0.26, 0.22, 'sine');
      scheduleTone(ctx, 1318.51, 0.14, 0.34, 0.24, 'sine');
      scheduleTone(ctx, 880, 0.42, 0.24, 0.2, 'sine');
      scheduleTone(ctx, 1318.51, 0.56, 0.48, 0.25, 'sine');
      return true;
    }

    if (preset === 'warm_beacon') {
      // Warm major chord chime: C5 -> E5 -> G5 -> C6
      scheduleTone(ctx, 523.25, 0.0, 0.38, 0.18, 'sine');
      scheduleTone(ctx, 659.25, 0.12, 0.38, 0.18, 'sine');
      scheduleTone(ctx, 783.99, 0.24, 0.42, 0.2, 'sine');
      scheduleTone(ctx, 1046.5, 0.36, 0.6, 0.22, 'sine');
      return true;
    }

    // Default signature 'crystal_chime': E5 -> G#5 -> B5 -> E6
    scheduleTone(ctx, 659.25, 0.0, 0.32, 0.2, 'sine');
    scheduleTone(ctx, 830.61, 0.11, 0.32, 0.2, 'sine');
    scheduleTone(ctx, 987.77, 0.22, 0.36, 0.22, 'sine');
    scheduleTone(ctx, 1318.51, 0.34, 0.62, 0.24, 'sine');
    return true;
  } catch {
    return false;
  }
}
