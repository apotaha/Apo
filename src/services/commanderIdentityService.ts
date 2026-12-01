import type {
  CommanderReferenceProfile,
  CommanderVerificationResult,
} from '../types/workspace';
import { resolveApiUrl } from './apiBaseUrl';

const COMMANDER_REF_STORAGE_KEY = 'madar_commander_identity_ref_v1';
const OWNER_DEFAULT_NAME = 'حماده العميد';

export const commanderIdentityService = {
  loadReferenceProfile(): CommanderReferenceProfile | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(COMMANDER_REF_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CommanderReferenceProfile;
      if (!parsed?.imageBase64 || !parsed?.previewUrl) return null;
      return parsed;
    } catch {
      return null;
    }
  },

  saveReferenceProfile(input: {
    imageBase64: string;
    mimeType: string;
    previewUrl: string;
    ownerName?: string;
  }): CommanderReferenceProfile {
    const profile: CommanderReferenceProfile = {
      ownerName: input.ownerName?.trim() || OWNER_DEFAULT_NAME,
      imageBase64: input.imageBase64,
      mimeType: input.mimeType || 'image/jpeg',
      previewUrl: input.previewUrl,
      enrolledAt: new Date().toTimeString().slice(0, 8),
    };
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(COMMANDER_REF_STORAGE_KEY, JSON.stringify(profile));
      } catch {
        // Ignore storage quota error cleanly
      }
    }
    return profile;
  },

  clearReferenceProfile(): void {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(COMMANDER_REF_STORAGE_KEY);
    }
  },

  async verifyLiveFrame(options: {
    liveFrameBase64: string;
    liveFrameMimeType?: string;
    livePreviewUrl?: string;
  }): Promise<CommanderVerificationResult> {
    const reference = this.loadReferenceProfile();
    const checkedAt = new Date().toTimeString().slice(0, 8);

    try {
      const res = await fetch(resolveApiUrl('/api/identity/verify-commander'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerName: reference?.ownerName || OWNER_DEFAULT_NAME,
          liveFrameBase64: options.liveFrameBase64,
          liveFrameMimeType: options.liveFrameMimeType || 'image/jpeg',
          referencePhotoBase64: reference?.imageBase64,
          referencePhotoMimeType: reference?.mimeType,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        verified?: boolean;
        confidencePercent?: number;
        detectedPersonStatus?: CommanderVerificationResult['detectedPersonStatus'];
        reasonArabic?: string;
        ownerName?: string;
      };

      if (res.ok && data.ok) {
        return {
          verified: Boolean(data.verified),
          confidencePercent: Number(data.confidencePercent || 0),
          detectedPersonStatus:
            data.detectedPersonStatus ||
            (reference ? 'pending_ai_verification' : 'reference_missing'),
          ownerName: data.ownerName || reference?.ownerName || OWNER_DEFAULT_NAME,
          reasonArabic:
            data.reasonArabic ||
            'تم التقاط صورة المستخدم أثناء أخذ الأمر.',
          capturedPreviewUrl: options.livePreviewUrl,
          checkedAt,
        };
      }
    } catch {
      // Network fallback without blocking execution
    }

    return {
      verified: false,
      confidencePercent: 0,
      detectedPersonStatus: reference ? 'pending_ai_verification' : 'reference_missing',
      ownerName: reference?.ownerName || OWNER_DEFAULT_NAME,
      reasonArabic: reference
        ? 'تم التقاط صورة الكاميرا أثناء الأمر وتوثيقها؛ تعذر الوصول لخدمة المطابقة الآن.'
        : 'تم التقاط صورة الكاميرا أثناء الأمر. اضغط "تثبيت كصورة حماده العميد" لاعتمادها كمرجع.',
      capturedPreviewUrl: options.livePreviewUrl,
      checkedAt,
    };
  },
};
