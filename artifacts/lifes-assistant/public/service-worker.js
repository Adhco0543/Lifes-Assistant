/* Only public shell/static assets are cached. Never intercept API or auth traffic. */
const CACHE = "life-shell-development";
const SEED = ["/"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SEED)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("life-shell-") && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/api/")) return;
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(async () => (await caches.match(SEED[0])) || Response.error()));
  } else if (url.pathname.includes("/assets/") || url.pathname.includes("/icons/") || url.pathname.endsWith("/logo.svg")) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok && response.type === "basic") await cache.put(event.request, response.clone());
      return response;
    }));
  }
});
function notificationOwner(value, write = false) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bella-notification-owner", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("binding");
    request.onerror = () => reject(new Error("Notification binding unavailable"));
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("binding", write ? "readwrite" : "readonly");
      const operation = write ? tx.objectStore("binding").put(value, "owner") : tx.objectStore("binding").get("owner");
      let result;
      operation.onsuccess = () => { result = operation.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(new Error("Notification binding unavailable")); };
    };
  });
}
self.addEventListener("message", event => {
  if (event.data?.type !== "bella-notification-owner") return;
  const tag = event.data.ownerTag;
  if (tag !== null && (typeof tag !== "string" || !/^[a-f0-9]{64}$/.test(tag))) return;
  // Only an account digest, never private content, is retained for signed-out/account-switch suppression.
  event.waitUntil(notificationOwner(tag, true));
});
self.addEventListener("push", event => {
  // Push contains only the already-approved reminder text, never account/session data.
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (!data || typeof data.body !== "string") return;
  event.waitUntil(notificationOwner().then(owner => {
    if (!owner || owner !== data.ownerTag) return;
    return self.registration.showNotification("Bella reminder", {
      body: data.body.slice(0, 240), tag: String(data.tag || "bella-reminder").slice(0, 120),
      icon: new URL("logo.svg", new URL(SEED[0], self.location.origin)).href, data: { url: new URL(SEED[0], self.location.origin).href },
    });
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const destination = new URL(SEED[0], self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async clients => {
    const existing = clients.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) { await existing.focus(); existing.postMessage({ type: "bella-open-reminders" }); }
    else await self.clients.openWindow(destination);
  }));
});
