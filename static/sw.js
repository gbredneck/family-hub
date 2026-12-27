"use strict";
/* Keeps a copy of the app on the phone, so the shopping list opens away from home.
   At home the live version always comes first. */
const CACHE = "hub", SHELL = ["/", "/static/app.css", "/static/app.js", "/static/shop.js", "/static/theme.js", "/static/nunito.woff2", "/static/icon.png", "/manifest.json"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !(SHELL.includes(u.pathname) || u.pathname === "/api/state")) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), old = await c.match(u.pathname);
    const live = fetch(e.request).then(async r => {
      if (r.ok && (u.pathname !== "/api/state" || (await r.clone().json()).me)) await c.put(u.pathname, r.clone());
      else if (u.pathname === "/api/state") await c.delete(u.pathname);
      return r;
    });
    if (!old) return live;
    e.waitUntil(live.catch(() => {}));
    return Promise.race([live.catch(() => old), new Promise(z => setTimeout(z, 4000, old))]);
  })());
});
