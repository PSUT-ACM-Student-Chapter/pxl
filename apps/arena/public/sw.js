// Service Worker for PXL Arena Web Push notifications.
// Receives push payloads even when the tab or browser is closed, and opens
// the target Arena page when the user taps the notification.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function safeTargetUrl(raw) {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/notifications";
}

self.addEventListener("push", (event) => {
  let payload = {
    title: "PXL Arena",
    body: "You have a new notification.",
    url: "/notifications",
    tag: "pxl-arena",
    requireInteraction: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
        body: typeof parsed.body === "string" ? parsed.body : payload.body,
        url: safeTargetUrl(parsed.url),
        tag: typeof parsed.tag === "string" && parsed.tag ? parsed.tag : payload.tag,
        requireInteraction: Boolean(parsed.requireInteraction),
        notificationId:
          typeof parsed.notificationId === "string" && parsed.notificationId ? parsed.notificationId : null,
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/apple-icon.png",
      badge: "/icon.svg",
      tag: payload.tag,
      renotify: true,
      requireInteraction: payload.requireInteraction,
      data: { url: payload.url, notificationId: payload.notificationId || null },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = safeTargetUrl(data.url);
  const notificationId = typeof data.notificationId === "string" ? data.notificationId : null;

  const markReadPromise = notificationId
    ? fetch("/api/notifications/read", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: notificationId }),
      }).catch(() => undefined)
    : Promise.resolve();

  const openPromise = self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((clients) => {
      const sameOrigin = clients.filter((c) => "focus" in c && c.url.startsWith(self.location.origin));
      for (const client of sameOrigin) {
        const current = new URL(client.url);
        if (current.pathname + current.search === targetUrl) {
          return client.focus();
        }
      }
      if (sameOrigin.length > 0) {
        return sameOrigin[0]
          .navigate(targetUrl)
          .then((c) => (c ? c.focus() : undefined))
          .catch(() => self.clients.openWindow(targetUrl));
      }
      return self.clients.openWindow(targetUrl);
    });

  event.waitUntil(Promise.all([markReadPromise, openPromise]));
});
