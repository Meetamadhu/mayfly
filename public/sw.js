// Shows Mayfly's notifications, for people who turned them on in their account. It does nothing else: no page or file
// is ever kept or answered from here, so an update to Mayfly shows at once as before.
self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    // Not one of ours. Browsers still expect something to be shown.
  }
  event.waitUntil(
    self.registration.showNotification(String(notice.title || "Mayfly"), {
      body: String(notice.body || "You have something new."),
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: String(notice.url || "/board") },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/board", self.location.origin);
  if (url.protocol !== "https:" && url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      if (url.origin === self.location.origin) {
        // A Mayfly tab that's already open is used again, rather than one more.
        const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const tab of tabs) {
          if (new URL(tab.url).pathname === url.pathname && "focus" in tab) {
            await tab.focus();
            if ("navigate" in tab) await tab.navigate(url.href).catch(() => undefined);
            return;
          }
        }
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
