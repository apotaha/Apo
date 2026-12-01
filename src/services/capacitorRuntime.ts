import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

let initialized = false;

export async function initCapacitorRuntime(): Promise<void> {
  if (initialized) return;
  initialized = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    await StatusBar.setStyle({ style: Style.Light });
    await StatusBar.setBackgroundColor({ color: '#f8faff' });
  } catch {
    // Ignore if unavailable on device/WebView
  }

  try {
    await SplashScreen.hide();
  } catch {
    // Ignore if already auto-hidden
  }
}
