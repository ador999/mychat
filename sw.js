/* MyChat service worker: Firebase SDK ক্যাশ আর নোটিফিকেশনে ট্যাপ */
const CACHE = "mychat-sdk-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || !r.url.startsWith("https://www.gstatic.com/firebasejs/")) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(r);
    if (hit) return hit;
    const res = await fetch(r);
    if (res.ok) c.put(r, res.clone());
    return res;
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const chat = e.notification.data && e.notification.data.chat;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      c.postMessage({ type: "open-chat", chat });
      if ("focus" in c) return c.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow("./");
  }));
});

/* ---------- অ্যাপ বন্ধ থাকলেও নোটিফিকেশন (FCM) ---------- */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = (e.data.json() || {}).data || {}; } catch (err) {}
  if (!d.title) return;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (wins.some((c) => c.visibilityState === "visible")) return; /* অ্যাপ খোলা আছে */
    const call = d.kind !== "msg";
    const tag = d.chat || "mychat";
    const old = await self.registration.getNotifications({ tag });
    const dup = !call && old.some((n) => (n.data && n.data.mid === d.mid) || Date.now() - n.timestamp < 4000);
    await self.registration.showNotification(d.title, {
      body: d.body, tag, renotify: !dup, icon: "icon-192.png", badge: "icon-192.png",
      data: { chat: d.chat, mid: d.mid },
      requireInteraction: call,
      vibrate: call ? [800, 300, 800, 300, 800, 300, 800, 300, 800] : [200, 100, 200]
    });
  })());
});
