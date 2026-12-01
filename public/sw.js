let keepForegroundPinned = true;
const SECRETARY_AUDIO_CACHE = 'madar-secretary-audio-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;
  if (url.includes('/api/secretary/greeting-audio')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SECRETARY_AUDIO_CACHE);
        try {
          const networkRes = await fetch(event.request);
          if (networkRes && networkRes.ok) {
            await cache.put(event.request, networkRes.clone());
          }
          return networkRes;
        } catch {
          const cached = await cache.match(event.request);
          if (cached) return cached;
          return new Response(null, { status: 503, statusText: 'Offline audio not cached' });
        }
      })()
    );
  }
});

async function showForegroundAssistantNotification(customBody) {
  if (!self.registration || !self.registration.showNotification) return;
  try {
    await self.registration.showNotification('المساعد الشخصي للعميد — نشط في المقدمة', {
      body:
        customBody ||
        'المساعد يعمل الآن وجاهز للتواصل والنافذة العائمة والأوامر والواتساب حتى عند غلق التطبيق.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: 'madar-foreground-assistant',
      renotify: false,
      requireInteraction: true,
      silent: false,
      vibrate: [80, 40, 80],
      actions: [
        { action: 'open_call', title: 'تحدث مع المساعد' },
        { action: 'open_floating', title: 'إظهار النافذة العائمة' },
      ],
      data: {
        kind: 'foreground_keepalive',
        alertId: 'fg-keepalive',
      },
    });
  } catch {
    // Ignore when permission not yet granted
  }
}

async function pollServerPendingAlerts() {
  try {
    const res = await fetch('/api/system/pending-alerts?consume=1', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const items = Array.isArray(data.alerts) ? data.alerts : [];
    for (const item of items) {
      await self.registration.showNotification(item.title || 'تحديث من المساعد الشخصي', {
        body: item.body || 'تم تنفيذ أمر أو وصول رسالة جديدة عبر الواتساب.',
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `madar-bg-${item.id || Date.now()}`,
        renotify: true,
        requireInteraction: true,
        vibrate: item.urgent ? [240, 90, 240, 90, 300] : [150, 70, 180],
        actions: [
          { action: 'open_call', title: 'رد وتحدث الآن' },
          { action: 'open_floating', title: 'فتح النافذة العائمة' },
        ],
        data: {
          alertId: item.id,
          taskId: item.taskId,
          commandText: item.commandText,
        },
      });
    }
  } catch {
    // Ignore offline background check failure
  }
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'PIN_FOREGROUND_NOTIFICATION') {
    keepForegroundPinned = true;
    event.waitUntil(showForegroundAssistantNotification(data.body));
  } else if (data.type === 'UNPIN_FOREGROUND_NOTIFICATION') {
    keepForegroundPinned = false;
    event.waitUntil(
      self.registration.getNotifications({ tag: 'madar-foreground-assistant' }).then((list) => {
        list.forEach((n) => n.close());
      })
    );
  } else if (data.type === 'CHECK_BACKGROUND_ALERTS') {
    event.waitUntil(pollServerPendingAlerts());
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'المساعد الشخصي للعميد',
    body: 'وصل تحديث جديد أو رسالة واتساب في الخلفية.',
    urgent: false,
    taskId: undefined,
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `madar-push-${Date.now()}`,
      renotify: true,
      requireInteraction: true,
      vibrate: payload.urgent ? [240, 90, 240, 90, 300] : [140, 60, 160],
      actions: [
        { action: 'open_call', title: 'تحدث مع المساعد' },
        { action: 'open_floating', title: 'النافذة العائمة' },
      ],
      data: { taskId: payload.taskId },
    })
  );
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'madar-background-whatsapp-sync') {
    event.waitUntil(pollServerPendingAlerts());
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'madar-background-whatsapp-sync') {
    event.waitUntil(pollServerPendingAlerts());
  }
});

self.addEventListener('notificationclose', (event) => {
  if (
    keepForegroundPinned &&
    event.notification &&
    event.notification.tag === 'madar-foreground-assistant'
  ) {
    event.waitUntil(showForegroundAssistantNotification());
  }
});

self.addEventListener('notificationclick', (event) => {
  const clickedAction = event.action || 'open_floating';
  const notificationData = (event.notification && event.notification.data) || {};
  const isForegroundBar =
    event.notification && event.notification.tag === 'madar-foreground-assistant';
  event.notification.close();

  event.waitUntil(
    (async () => {
      if (isForegroundBar && keepForegroundPinned) {
        await showForegroundAssistantNotification();
      }
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'AGENT_NOTIFICATION_ACTION',
            action: clickedAction,
            alertId: notificationData.alertId,
            taskId: notificationData.taskId,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        const target =
          clickedAction === 'open_call' ? '/?assistant=call' : '/?assistant=floating';
        return self.clients.openWindow(target);
      }
      return undefined;
    })()
  );
});
