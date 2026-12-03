import type {
  AgentAlertNotification,
  AlertSoundPreset,
  VibrationPatternPreset,
} from '../types/workspace';
import { playAgentDistinctiveSound } from './agentAlertAudio';
import { isNativePlatform } from './apiBaseUrl';
import {
  isValidAssistantVideoUrl,
  loadAssistantAvatarVideoConfig,
} from './assistantAvatarVideos';
import {
  isAgentVoiceActive,
  subscribeAgentSpeakingChange,
} from './geminiLiveAudioService';

let swRegistration: ServiceWorkerRegistration | null = null;
let activeWakeLock: { release: () => Promise<void> } | null = null;
let activePipWindow: Window | null = null;
let activePipSpeakUnsub: (() => void) | null = null;

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface FloatingPiPHandlers {
  onSendCommand?: (commandText: string) => void;
  onApprove?: (alert: AgentAlertNotification) => void;
  onReject?: (alert: AgentAlertNotification) => void;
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
          : await pipApi.requestWindow({ width: 390, height: 390 });
      activePipWindow = pipWin;
      activePipSpeakUnsub?.();
      activePipSpeakUnsub = null;
      pipWin.document.body.innerHTML = '';
      pipWin.document.documentElement.dir = 'rtl';
      pipWin.document.documentElement.lang = 'ar';
      pipWin.document.documentElement.style.cssText = 'height:100%;width:100%;margin:0;padding:0;';
      pipWin.document.body.style.cssText =
        'margin:0;padding:0;width:100%;min-height:100vh;display:flex;flex-direction:column;font-family:"IBM Plex Sans Arabic",system-ui,-apple-system,sans-serif;background:#ffffff;color:#0f172a;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;';

      const cfg = loadAssistantAvatarVideoConfig();
      const spUrl = isValidAssistantVideoUrl(cfg.speakingVideos[cfg.selectedSpeakingIndex]?.url || '')
        ? (cfg.speakingVideos[cfg.selectedSpeakingIndex]?.url || '').trim()
        : '';
      const siUrl = isValidAssistantVideoUrl(cfg.silentVideos[cfg.selectedSilentIndex]?.url || '')
        ? (cfg.silentVideos[cfg.selectedSilentIndex]?.url || '').trim()
        : '';

      const videoStage = pipWin.document.createElement('div');
      videoStage.style.cssText =
        'position:sticky;top:0;z-index:0;width:100%;aspect-ratio:1/1;background:#020617;overflow:hidden;flex-shrink:0;';

      const mkPipVideo = (url: string) => {
        const v = pipWin.document.createElement('video');
        v.src = url;
        v.autoplay = true;
        v.loop = true;
        v.muted = true;
        v.defaultMuted = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.style.cssText =
          'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:opacity 150ms ease;';
        v.onloadeddata = () => {
          v.muted = true;
          void v.play().catch(() => undefined);
        };
        return v;
      };

      const spVid = spUrl ? mkPipVideo(spUrl) : null;
      const siVid = siUrl ? mkPipVideo(siUrl) : null;
      if (spVid) videoStage.appendChild(spVid);
      if (siVid) videoStage.appendChild(siVid);

      const fallbackBox = pipWin.document.createElement('div');
      fallbackBox.style.cssText =
        'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:16px;text-align:center;color:#ffffff;';
      const fallbackBadge = pipWin.document.createElement('div');
      fallbackBadge.style.cssText =
        'font-size:13px;font-weight:800;';
      const fallbackSub = pipWin.document.createElement('div');
      fallbackSub.style.cssText = 'font-size:11px;color:#cbd5e1;';
      fallbackSub.textContent = 'أرسل رابط فيديو الكلام وفيديو السكوت لدمجهما في التطبيق.';
      fallbackBox.append(fallbackBadge, fallbackSub);
      videoStage.appendChild(fallbackBox);

      const applyPipSpeakingUi = (speaking: boolean) => {
        if (spVid) {
          spVid.style.opacity = speaking ? '1' : '0';
          spVid.style.zIndex = speaking ? '2' : '1';
          if (spVid.paused) void spVid.play().catch(() => undefined);
        }
        if (siVid) {
          siVid.style.opacity = !speaking ? '1' : '0';
          siVid.style.zIndex = !speaking ? '2' : '1';
          if (siVid.paused) void siVid.play().catch(() => undefined);
        }
        const needsFallback = speaking ? !spVid : !siVid;
        fallbackBox.style.display = needsFallback ? 'flex' : 'none';
        fallbackBox.style.background = speaking
          ? 'linear-gradient(180deg,#0f172a,#172554,#020617)'
          : 'linear-gradient(180deg,#020617,#0f172a,#020617)';
        fallbackBadge.textContent = speaking
          ? 'المساعد يتحدث الآن'
          : 'المساعد في وضع السكوت والاستماع';
      };

      applyPipSpeakingUi(isAgentVoiceActive());
      const unsubPipSpeak = subscribeAgentSpeakingChange((speaking) => {
        applyPipSpeakingUi(speaking);
      });
      activePipSpeakUnsub = unsubPipSpeak;
      pipWin.addEventListener(
        'pagehide',
        () => {
          unsubPipSpeak();
          if (activePipSpeakUnsub === unsubPipSpeak) {
            activePipSpeakUnsub = null;
          }
        },
        { once: true }
      );

      const sheetWrap = pipWin.document.createElement('div');
      sheetWrap.style.cssText =
        'position:relative;z-index:10;margin-top:-12px;border-radius:16px 16px 0 0;background:linear-gradient(145deg,#f8faff,#ffffff,#ecfdf5);padding:14px;box-shadow:0 -10px 24px rgba(15,23,42,0.18);border-top:1px solid #e2e8f0;flex:1;';

      const headerRow = pipWin.document.createElement('div');
      headerRow.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;';

      const badge = pipWin.document.createElement('div');
      badge.textContent =
        alert.kind === 'task_completed'
          ? 'تم التنفيذ — المساعد الشخصي'
          : alert.kind === 'rule_checkpoint'
            ? 'استئذان إلزامي قبل التنفيذ'
            : 'نافذة المساعد العائمة دائماً';
      badge.style.cssText =
        'display:inline-block;padding:4px 10px;border-radius:10px;font-size:11px;font-weight:700;background:#2563eb;color:#fff;';

      const statusNote = pipWin.document.createElement('span');
      statusNote.textContent = 'نشط في المقدمة والواتساب';
      statusNote.style.cssText = 'font-size:11px;font-weight:700;color:#047857;';
      headerRow.append(badge, statusNote);

      const title = pipWin.document.createElement('h3');
      title.textContent = alert.title || 'أنا المساعد الشخصي للعميد';
      title.style.cssText = 'margin:0 0 6px;font-size:14px;font-weight:800;color:#0f172a;';

      const body = pipWin.document.createElement('p');
      body.textContent =
        alert.egyptianMessage ||
        'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟';
      body.style.cssText =
        'margin:0 0 10px;padding:10px;border-radius:12px;background:#fff;border:1px solid #cbd5e1;font-size:12.5px;line-height:1.55;color:#1e293b;';

      const form = pipWin.document.createElement('form');
      form.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';

      const input = pipWin.document.createElement('input');
      input.type = 'text';
      input.placeholder = 'اكتب أمرك (اهتزاز / واتساب / فيس / بحث)...';
      input.style.cssText =
        'flex:1;min-width:0;height:36px;padding:0 10px;border-radius:10px;border:1px solid #cbd5e1;font-size:12px;background:#fff;color:#0f172a;';

      const sendBtn = pipWin.document.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.textContent = 'تنفيذ';
      sendBtn.style.cssText =
        'height:36px;padding:0 14px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:12px;font-weight:700;cursor:pointer;';

      form.onsubmit = (ev) => {
        ev.preventDefault();
        const cmd = input.value.trim();
        if (!cmd) return;
        input.value = '';
        body.textContent = `جاري تنفيذ "${cmd}" ومزامنة النتيجة مع النافذة العائمة والواتساب.`;
        this.triggerPhoneVibration('command_start');
        handlers?.onSendCommand?.(cmd);
      };
      form.append(input, sendBtn);

      const quickToolsRow = pipWin.document.createElement('div');
      quickToolsRow.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';

      const vibrateBtn = pipWin.document.createElement('button');
      vibrateBtn.type = 'button';
      vibrateBtn.textContent = 'تشغيل الاهتزاز';
      vibrateBtn.style.cssText =
        'flex:1;padding:7px;border:1px solid #c7d2fe;border-radius:10px;background:#eef2ff;color:#3730a3;font-size:11px;font-weight:700;cursor:pointer;';
      vibrateBtn.onclick = () => {
        this.triggerPhoneVibration('continuous_pulse');
        handlers?.onVibrate?.('continuous_pulse');
      };

      const speakBtn = pipWin.document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.textContent = 'تحدّث معي';
      speakBtn.style.cssText =
        'flex:1;padding:7px;border:1px solid #fecdd3;border-radius:10px;background:#fff1f2;color:#be123c;font-size:11px;font-weight:700;cursor:pointer;';
      speakBtn.onclick = () => {
        handlers?.onSpeakPrompt?.(
          alert.egyptianMessage || 'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟'
        );
      };
      quickToolsRow.append(vibrateBtn, speakBtn);

      const actionRow = pipWin.document.createElement('div');
      actionRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;';

      if (alert.requiresDecision) {
        const approveBtn = pipWin.document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.textContent = 'موافقة وتنفيذ';
        approveBtn.style.cssText =
          'flex:1;padding:9px;border:0;border-radius:10px;background:#059669;color:#fff;font-size:12px;font-weight:700;cursor:pointer;';
        approveBtn.onclick = () => {
          this.triggerPhoneVibration('task_done');
          handlers?.onApprove?.(alert);
        };

        const rejectBtn = pipWin.document.createElement('button');
        rejectBtn.type = 'button';
        rejectBtn.textContent = 'رفض وإيقاف';
        rejectBtn.style.cssText =
          'flex:1;padding:9px;border:1px solid #fecaca;border-radius:10px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700;cursor:pointer;';
        rejectBtn.onclick = () => {
          handlers?.onReject?.(alert);
        };

        actionRow.append(approveBtn, rejectBtn);
      }

      const focusBtn = pipWin.document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.textContent = 'فتح واجهة التطبيق الكاملة';
      focusBtn.style.cssText =
        'width:100%;margin-top:6px;padding:9px;border:0;border-radius:10px;background:linear-gradient(90deg,#2563eb,#10b981);color:#fff;font-size:12px;font-weight:700;cursor:pointer;';
      focusBtn.onclick = () => {
        window.focus();
        handlers?.onFocusMainApp?.();
      };

      sheetWrap.append(
        headerRow,
        title,
        body,
        form,
        quickToolsRow,
        actionRow,
        focusBtn
      );
      pipWin.document.body.append(videoStage, sheetWrap);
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
