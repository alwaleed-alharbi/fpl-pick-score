// The service worker: a small script the browser keeps next to the app (issue #89).
// Phones show notifications only through a service worker, so this is its only job.
// It saves no files on purpose: with saved files you could see an old version of the app after an update.

self.addEventListener("install", () => self.skipWaiting()); // a new version starts at once
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// You tapped a notification: go to the app that is already open, or open it, on the right game
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = event.notification.data?.href || "#/live";
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window" });
    if (!open) return self.clients.openWindow(`./${href}`);
    open.postMessage({ goTo: href });
    return open.focus();
  })());
});
