import type {
  AgentAlertNotification,
  AgentDecisionChoice,
  AlertSoundPreset,
  VibrationPatternPreset,
} from '../types/workspace';
import { playAgentDistinctiveSound } from './agentAlertAudio';
import { isNativePlatform } from './apiBaseUrl';
import {
  loadAssistantAvatarVideoConfig,
  resolveAssistantVideoCandidates,
} from './assistantAvatarVideos';
import {
  isAgentVoiceActive,
  subscribeAgentSpeakingChange,
} from './geminiLiveAudioService';
import { subscribeAssistantLiveSnapshot } from './assistantLiveBridge';

let swRegistration: ServiceWorkerRegistration | null = null;
let activeWakeLock: { release: () => Promise<void> } | null = null;
let activePipWindow: Window | null = null;
let activePipSpeakUnsub: (() => void) | null = null;
let activePipSpeechUnsub: (() => void) | null = null;

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface FloatingPiPHandlers {
  onSendCommand?: (commandText: string) => void;
  onApprove?: (alert: AgentAlertNotification) => void;
  onReject?: (alert: AgentAlertNotification) => void;
  onSelectChoice?: (alert: AgentAlertNotification, choice: AgentDecisionChoice) => void;
  onFocusMainApp?: () => void;
  onVibrate?: (preset: VibrationPatternPreset) => void;
  onSpeakPrompt?: (text: string) => void;
}

const VIBRATION_PATTERNS: Record<VibrationPatternPreset, number | number[]> = {
  short_tap: 60,
  command_start: [90, 45, 90],
  decision_urgent: [260, 90, 260, 90, 340],
  task_done: [140, 60, 200],
  continuous_pulse: [320, 120, 320, 120, 320, 120, 420],
  stop: 0,
};

export const agentNotificationService = {
  getPermissionStatus(): NotificationPermissionState {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  },

  supportsVibration(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  },

  triggerPhoneVibration(preset: VibrationPatternPreset | number[]): boolean {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return false;
    }
    try {
      const pattern = Array.isArray(preset) ? preset : VIBRATION_PATTERNS[preset];
      return navigator.vibrate(pattern);
    } catch {
      return false;
    }
  },

  supportsWakeLock(): boolean {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  },

  async acquireScreenWakeLock(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      return false;
    }
    try {
      const wlApi = (
        navigator as unknown as {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        }
      ).wakeLock;
      if (!wlApi) return false;
      activeWakeLock = await wlApi.request('screen');
      return true;
    } catch {
      return false;
    }
  },

  async releaseScreenWakeLock(): Promise<void> {
    try {
      await activeWakeLock?.release();
      activeWakeLock = null;
    } catch {
      activeWakeLock = null;
    }
  },

  async registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
    if (isNativePlatform() || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return null;
    }
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      swRegistration = reg;
      // Attempt to register periodic background sync for closed-app WhatsApp alerts (Android Chrome PWA)
      const periodicSync = (
        reg as unknown as {
          periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
        }
      ).periodicSync;
      if (periodicSync?.register) {
        void periodicSync
          .register('madar-background-whatsapp-sync', { minInterval: 15 * 60 * 1000 })
          .catch(() => undefined);
      }
      return reg;
    } catch {
      return null;
    }
  },

  async requestPhoneNotificationPermission(): Promise<NotificationPermissionState> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      await this.registerServiceWorker();
      const result = await Notification.requestPermission();
      if (result === 'granted') {
        await this.pinForegroundNotification();
      }
      return result;
    } catch {
      return Notification.permission;
    }
  },

  async pinForegroundNotification(customBody?: string): Promise<boolean> {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return false;
    }
    try {
      const reg = swRegistration ?? (await this.registerServiceWorker());
      if (!reg) return false;
      const worker = reg.active ?? reg.waiting ?? reg.installing;
      worker?.postMessage({
        type: 'PIN_FOREGROUND_NOTIFICATION',
        body:
          customBody ||
          'المساعد يعمل الآن في المقدمة والخلفية — اضغط للتحدث أو إظهار النافذة العائمة أو استلام أوامر الواتساب.',
      });
      return true;
    } catch {
      return false;
    }
  },

  async unpinForegroundNotification(): Promise<void> {
    try {
      const reg = swRegistration ?? (await this.registerServiceWorker());
      const worker = reg?.active ?? reg?.waiting;
      worker?.postMessage({ type: 'UNPIN_FOREGROUND_NOTIFICATION' });
    } catch {
      // ignore
    }
  },

  async registerPeriodicBackgroundSync(): Promise<boolean> {
    try {
      const reg = swRegistration ?? (await this.registerServiceWorker());
      if (!reg) return false;
      const periodicSync = (
        reg as unknown as {
          periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
        }
      ).periodicSync;
      if (!periodicSync?.register) return false;
      await periodicSync.register('madar-background-whatsapp-sync', {
        minInterval: 15 * 60 * 1000,
      });
      return true;
    } catch {
      return false;
    }
  },

  supportsDocumentPiP(): boolean {
    if (typeof window === 'undefined') return false;
    return 'documentPictureInPicture' in window;
  },

  isFloatingPiPOpen(): boolean {
    return Boolean(activePipWindow && !activePipWindow.closed);
  },

  async openFloatingPiPWindow(
    alert: AgentAlertNotification,
    handlers?: FloatingPiPHandlers
  ): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const pipApi = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    if (!pipApi) return false;

    try {
      const pipWin =
        activePipWindow && !activePipWindow.closed
          ? activePipWindow
          : await pipApi.requestWindow({ width: 360, height: 450 });
      activePipWindow = pipWin;
      activePipSpeakUnsub?.();
      activePipSpeakUnsub = null;
      activePipSpeechUnsub?.();
      activePipSpeechUnsub = null;
      pipWin.document.body.innerHTML = '';
      pipWin.document.documentElement.dir = 'rtl';
      pipWin.document.documentElement.lang = 'ar';
      pipWin.document.documentElement.style.cssText = 'height:100%;width:100%;margin:0;padding:0;';
      pipWin.document.body.style.cssText =
        'margin:0;padding:0;width:100%;min-height:100vh;display:flex;flex-direction:column;font-family:"IBM Plex Sans Arabic",system-ui,-apple-system,sans-serif;background:#020617;color:#f8fafc;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;border:2px solid #facc15;';

      const cfg = loadAssistantAvatarVideoConfig();
      const orderedSpeakingCandidates = [
        cfg.speakingVideos[cfg.selectedSpeakingIndex]?.url || '',
        ...cfg.speakingVideos
          .filter((_, idx) => idx !== cfg.selectedSpeakingIndex)
          .map((s) => s.url || ''),
      ]
        .map((u) => resolveAssistantVideoCandidates(u))
        .filter((list) => list.length > 0);
      let pipSpeakIdx = 0;
      const silentCandidates = resolveAssistantVideoCandidates(
        cfg.silentVideos[cfg.selectedSilentIndex]?.url || cfg.silentVideos[0]?.url || ''
      );

      const videoStage = pipWin.document.createElement('div');
      videoStage.style.cssText =
        'position:sticky;top:0;z-index:0;width:100%;aspect-ratio:4/5;background:#020617;overflow:hidden;flex-shrink:0;';

      const mkPipVideo = (candidates: string[], shouldLoop: boolean) => {
        let attemptIdx = 0;
        const v = pipWin.document.createElement('video');
        v.src = candidates[0] || '';
        v.autoplay = true;
        v.loop = shouldLoop;
        v.muted = true;
        v.defaultMuted = true;
        try {
          v.volume = 0;
        } catch {
          // ignore
        }
        v.playsInline = true;
        v.disablePictureInPicture = true;
        (v as unknown as { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
        v.preload = 'auto';
        v.style.cssText =
          'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;';
        v.onloadeddata = () => {
          v.muted = true;
          v.defaultMuted = true;
          void v.play().catch(() => undefined);
        };
        v.onerror = () => {
          attemptIdx += 1;
          if (attemptIdx < candidates.length) {
            v.src = candidates[attemptIdx];
            v.load();
            void v.play().catch(() => undefined);
          }
        };
        return v;
      };

      const siVid = silentCandidates.length > 0 ? mkPipVideo(silentCandidates, true) : null;
      if (siVid) {
        siVid.style.zIndex = '1';
        siVid.style.opacity = '1';
        videoStage.appendChild(siVid);
      }

      const spVid =
        orderedSpeakingCandidates.length > 0
          ? mkPipVideo(orderedSpeakingCandidates[0], orderedSpeakingCandidates.length <= 1)
          : null;
      if (spVid) {
        spVid.style.zIndex = '2';
        spVid.onended = () => {
          if (!isAgentVoiceActive()) return;
          if (orderedSpeakingCandidates.length > 1) {
            pipSpeakIdx = (pipSpeakIdx + 1) % orderedSpeakingCandidates.length;
            spVid.src = orderedSpeakingCandidates[pipSpeakIdx][0] || '';
          } else {
            try {
              spVid.currentTime = 0;
            } catch {
              // ignore
            }
          }
          void spVid.play().catch(() => undefined);
        };
        videoStage.appendChild(spVid);
      }

      const fallbackBox = pipWin.document.createElement('div');
      fallbackBox.style.cssText =
        'position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;padding:16px;';
      const fallbackOrb = pipWin.document.createElement('div');
      fallbackOrb.style.cssText =
        'width:76px;height:76px;border-radius:9999px;border:2px solid #facc15;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 30% 30%,#1e3a8a,#020617);box-shadow:0 0 28px rgba(250,204,21,0.45);transition:all 200ms ease;';
      fallbackOrb.innerHTML =
        '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fef08a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
      fallbackBox.append(fallbackOrb);
      videoStage.appendChild(fallbackBox);

      const applyPipSpeakingUi = (speaking: boolean) => {
        if (siVid) {
          siVid.style.opacity = '1';
          siVid.style.zIndex = '1';
          if (siVid.paused) void siVid.play().catch(() => undefined);
        }
        if (spVid) {
          spVid.style.opacity = speaking ? '1' : '0';
          spVid.style.zIndex = '2';
          if (speaking) {
            if (spVid.readyState >= 2) {
              try {
                spVid.currentTime = 0;
              } catch {
                // ignore
              }
            }
            void spVid.play().catch(() => undefined);
          } else {
            spVid.pause();
          }
        }
        const needsFallback = speaking ? !spVid : !siVid;
        fallbackBox.style.display = needsFallback ? 'flex' : 'none';
        fallbackBox.style.background = speaking
          ? 'linear-gradient(180deg,#0f172a,#172554,#020617)'
          : 'linear-gradient(180deg,#020617,#0f172a,#020617)';
        fallbackOrb.style.borderColor = speaking ? '#34d399' : '#facc15';
        fallbackOrb.style.boxShadow = speaking
          ? '0 0 36px rgba(52,211,153,0.65)'
          : '0 0 22px rgba(250,204,21,0.38)';
      };

      const pipSpeechEl = pipWin.document.createElement('div');
      pipSpeechEl.style.cssText =
        'position:fixed;inset-x:10px;bottom:14px;z-index:9999;pointer-events:none;text-align:center;font-family:"IBM Plex Sans Arabic","Cairo",system-ui,sans-serif;font-size:17px;font-weight:800;line-height:1.38;color:#ffffff;-webkit-text-fill-color:#ffffff;-webkit-text-stroke:2.2px #facc15;paint-order:stroke fill;text-shadow:0 0 8px rgba(250,204,21,0.45),0 2px 5px rgba(2,6,23,0.9);background:transparent;border:0;';

      const unsubPipSpeech = subscribeAssistantLiveSnapshot((snap) => {
        const text = (snap.interimTranscript || snap.lastTranscript || '').trim();
        pipSpeechEl.textContent = text;
        pipSpeechEl.style.display = text && !snap.micMuted ? 'block' : 'none';
      });
      activePipSpeechUnsub = unsubPipSpeech;

      applyPipSpeakingUi(isAgentVoiceActive());
      const unsubPipSpeak = subscribeAgentSpeakingChange((speaking) => {
        applyPipSpeakingUi(speaking);
      });
      activePipSpeakUnsub = unsubPipSpeak;
      pipWin.addEventListener(
        'pagehide',
        () => {
          unsubPipSpeak();
          unsubPipSpeech();
          if (activePipSpeakUnsub === unsubPipSpeak) {
            activePipSpeakUnsub = null;
          }
          if (activePipSpeechUnsub === unsubPipSpeech) {
            activePipSpeechUnsub = null;
          }
        },
        { once: true }
      );

      const sheetWrap = pipWin.document.createElement('div');
      sheetWrap.style.cssText =
        'position:relative;z-index:10;margin-top:-12px;border-radius:16px 16px 0 0;background:rgba(2,6,23,0.94);padding:12px;border-top:1px solid rgba(250,204,21,0.45);flex:1;color:#f8fafc;';

      const headerRow = pipWin.document.createElement('div');
      headerRow.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;';

      const badge = pipWin.document.createElement('div');
      badge.textContent =
        alert.requiresDecision
          ? 'الوكيل توقف ويطلب قرارك'
          : alert.kind === 'task_completed'
            ? 'تم التنفيذ — المساعد الشخصي'
            : 'نافذة المساعد العائمة';
      badge.style.cssText =
        'display:inline-block;padding:4px 10px;border-radius:10px;font-size:11px;font-weight:800;background:#facc15;color:#0f172a;';

      const vibrateBtn = pipWin.document.createElement('button');
      vibrateBtn.type = 'button';
      vibrateBtn.textContent = 'نبضة اهتزاز';
      vibrateBtn.style.cssText =
        'padding:4px 9px;border:1px solid rgba(250,204,21,0.35);border-radius:8px;background:rgba(255,255,255,0.08);color:#fde047;font-size:10.5px;font-weight:700;cursor:pointer;';
      vibrateBtn.onclick = () => {
        this.triggerPhoneVibration('continuous_pulse');
        handlers?.onVibrate?.('continuous_pulse');
      };
      headerRow.append(badge, vibrateBtn);

      const title = pipWin.document.createElement('h3');
      title.textContent = alert.title || 'أنا المساعد الشخصي للعميد';
      title.style.cssText = 'margin:0 0 6px;font-size:13.5px;font-weight:800;color:#fef08a;';

      const body = pipWin.document.createElement('p');
      body.textContent =
        alert.egyptianMessage ||
        'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟';
      body.style.cssText =
        'margin:0 0 10px;padding:9px;border-radius:12px;background:rgba(255,255,255,0.06);border:1px solid rgba(250,204,21,0.28);font-size:12px;line-height:1.55;color:#f1f5f9;';

      const actionRow = pipWin.document.createElement('div');
      actionRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;';

      if (alert.requiresDecision) {
        const pipChoices: AgentDecisionChoice[] =
          alert.choices && alert.choices.length > 0
            ? alert.choices
            : [
                { id: 'pip-yes', label: 'نعم — موافقة وتنفيذ', tone: 'yes', actionKind: 'approve' },
                { id: 'pip-no', label: 'لا — رفض وإيقاف', tone: 'no', actionKind: 'reject' },
              ];
        for (const ch of pipChoices) {
          const btn = pipWin.document.createElement('button');
          btn.type = 'button';
          btn.textContent = ch.label;
          btn.style.cssText =
            ch.tone === 'yes'
              ? 'flex:1;min-width:120px;padding:9px;border:0;border-radius:10px;background:#facc15;color:#0f172a;font-size:12px;font-weight:800;cursor:pointer;'
              : ch.tone === 'no'
                ? 'flex:1;min-width:120px;padding:9px;border:1px solid rgba(244,63,94,0.6);border-radius:10px;background:rgba(225,29,72,0.2);color:#fecdd3;font-size:12px;font-weight:800;cursor:pointer;'
                : 'width:100%;padding:8px;border:1px solid rgba(250,204,21,0.35);border-radius:10px;background:rgba(255,255,255,0.08);color:#fff;font-size:11.5px;font-weight:700;cursor:pointer;';
          btn.onclick = () => {
            this.triggerPhoneVibration(ch.tone === 'no' ? 'short_tap' : 'task_done');
            if (handlers?.onSelectChoice) {
              handlers.onSelectChoice(alert, ch);
            } else if (ch.actionKind === 'reject' || ch.tone === 'no') {
              handlers?.onReject?.(alert);
            } else {
              handlers?.onApprove?.(alert);
            }
          };
          actionRow.append(btn);
        }
      }

      const focusBtn = pipWin.document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.textContent = 'العودة لواجهة التطبيق';
      focusBtn.style.cssText =
        'width:100%;padding:9px;border:1px solid rgba(255,255,255,0.2);border-radius:10px;background:rgba(255,255,255,0.08);color:#e2e8f0;font-size:11.5px;font-weight:700;cursor:pointer;';
      focusBtn.onclick = () => {
        window.focus();
        handlers?.onFocusMainApp?.();
      };

      sheetWrap.append(
        headerRow,
        title,
        body,
        actionRow,
        focusBtn
      );
      pipWin.document.body.append(videoStage, sheetWrap, pipSpeechEl);
      return true;
    } catch {
      return false;
    }
  },

  async dispatchPhoneSurfaceNotification(
    alert: AgentAlertNotification,
    options: { soundEnabled: boolean; soundPreset: AlertSoundPreset; floatingOnPhoneEnabled: boolean }
  ): Promise<{ soundPlayed: boolean; systemNotified: boolean; vibrated: boolean }> {
    const soundPlayed = options.soundEnabled
      ? playAgentDistinctiveSound(
          options.soundPreset,
          alert.requiresDecision ? 'urgent' : 'normal'
        )
      : false;

    const vibrated = this.triggerPhoneVibration(
      alert.requiresDecision ? 'decision_urgent' : 'task_done'
    );

    let systemNotified = false;
    if (
      options.floatingOnPhoneEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      const notifOptions: NotificationOptions & {
        vibrate?: number[];
        renotify?: boolean;
        actions?: Array<{ action: string; title: string }>;
      } = {
        body: alert.egyptianMessage,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `agent-alert-${alert.kind}`,
        renotify: true,
        requireInteraction: true,
        vibrate: alert.requiresDecision ? [260, 90, 260, 90, 340] : [160, 80, 200],
        actions: [
          { action: 'open_call', title: 'تحدث مع المساعد' },
          { action: 'open_floating', title: 'النافذة العائمة' },
        ],
        data: { alertId: alert.id, taskId: alert.taskId },
      };

      try {
        const reg = swRegistration ?? (await this.registerServiceWorker());
        if (reg && 'showNotification' in reg) {
          await reg.showNotification(alert.title, notifOptions);
          systemNotified = true;
        } else {
          new Notification(alert.title, notifOptions);
          systemNotified = true;
        }
      } catch {
        try {
          new Notification(alert.title, notifOptions);
          systemNotified = true;
        } catch {
          systemNotified = false;
        }
      }
    }

    return { soundPlayed, systemNotified, vibrated };
  },
};
