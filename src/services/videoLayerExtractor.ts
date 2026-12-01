export interface ExtractedVideoKeyframe {
  timestampLabel: string;
  seconds: number;
  mimeType: 'image/jpeg';
  data: string;
}

export interface ExtractedVideoPackage {
  fileName: string;
  durationSeconds: number;
  durationLabel: string;
  width: number;
  height: number;
  aspectRatioLabel: string;
  keyframes: ExtractedVideoKeyframe[];
}

export function formatVideoDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:15';
  const secs = Math.floor(totalSeconds);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Extracts evenly spaced temporal keyframes across videos of ANY duration
 * (from 10 seconds to 1+ hours) directly in the browser without uploading multi-gigabyte blobs.
 */
export async function extractVideoKeyframesForAnalysis(
  file: File,
  maxFrames = 10
): Promise<ExtractedVideoPackage> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('استخراج طبقات الفيديو يتطلب متصفحاً نشطاً.');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('انتهت مهلة قراءة بيانات الفيديو المرفوع.')),
        12000
      );
      video.onloadedmetadata = () => {
        clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('تعذر قراءة صيغة هذا الفيديو في المتصفح.'));
      };
    });

    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 360;
    const aspectRatioLabel = vh > vw ? '9:16 (عمودي)' : '16:9 (أفقي)';

    const targetWidth = 512;
    const targetHeight = Math.max(240, Math.round((targetWidth * vh) / Math.max(1, vw)));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');

    const frameCount =
      duration >= 1800
        ? Math.min(12, maxFrames + 2)
        : duration >= 180
          ? Math.min(10, maxFrames)
          : Math.min(8, maxFrames);

    const keyframes: ExtractedVideoKeyframe[] = [];

    for (let i = 0; i < frameCount; i += 1) {
      const ratio = frameCount === 1 ? 0.5 : 0.04 + (i / (frameCount - 1)) * 0.9;
      const seekTime = Math.min(Math.max(0.2, duration * ratio), Math.max(0.2, duration - 0.25));

      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 2500);
        const onSeeked = () => {
          clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        try {
          video.currentTime = seekTime;
        } catch {
          clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }
      });

      if (ctx) {
        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        const base64 = dataUrl.split(',')[1] || '';
        if (base64) {
          keyframes.push({
            timestampLabel: formatVideoDuration(seekTime),
            seconds: Math.round(seekTime),
            mimeType: 'image/jpeg',
            data: base64,
          });
        }
      }
    }

    return {
      fileName: file.name,
      durationSeconds: Math.round(duration),
      durationLabel: formatVideoDuration(duration),
      width: vw,
      height: vh,
      aspectRatioLabel,
      keyframes,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
