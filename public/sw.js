// Shows notifications while Spent is closed. It keeps no copies of pages and
// touches no other request.

const ICON = "/icons/icon-192.png";
const BADGE = "/icons/badge-96.png";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data ? event.data.json() : {};
  } catch {
    // Browsers insist on showing something for every message.
  }
  event.waitUntil(
    self.registration.showNotification(n.title || "Spent", {
      body: n.body || "",
      icon: ICON,
      badge: BADGE,
      lang: n.lang,
      dir: n.dir || "auto",
      tag: n.tag,
      data: { url: n.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      let shown = null;
      try {
        // Before focusing: a tap allows one window to come forward, and if this
        // page can't be moved that one has to be the new window.
        shown = open ? await open.navigate(url.href) : null;
      } catch {
        // Not a page this worker controls.
      }
      await (shown ? shown.focus() : self.clients.openWindow(url.href));
    })()
  );
});

// The browser changed this device's address: tell the server, or notifications stop.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const key = old?.options?.applicationServerKey;
      const next =
        event.newSubscription ||
        (key && (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })));
      if (!next) return;
      await fetch("/api/notifications/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: next.toJSON(), replaces: old?.endpoint }),
      });
    })()
  );
});
