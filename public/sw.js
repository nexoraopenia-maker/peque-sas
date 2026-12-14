/*
 * Service worker de PequesSaaS (PWA instalable). PRIVACIDAD por diseño (Ley 29733, datos de menores):
 *  - SOLO se guardan recursos ESTÁTICOS e inmutables (/_next/static/* con hash e íconos) y la página «sin conexión».
 *  - NUNCA se guarda una página, una respuesta de la API ni nada que dependa de la sesión: sin internet no se muestran datos del centro.
 *  - Solo intercepta GET del mismo origen; todo lo demás (POST, acciones de formularios, otros dominios) pasa directo a la red.
 */
const VERSION = "v1";
const CACHE = `pq-static-${VERSION}`;
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];
const MAX_ENTRIES = 150;

const isStatic = (url) => url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) await cache.delete(keys[i]);   // los más antiguos primero
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("pq-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (isStatic(url)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok && res.type === "basic") { const copy = res.clone(); event.waitUntil(caches.open(CACHE).then(async (c) => { await c.put(req, copy); await trim(c); })); }
        return res;
      })),
    );
    return;
  }

  // Navegaciones: siempre a la red; solo si no hay conexión se muestra la página «sin conexión» (nunca una copia de una pantalla anterior)
  if (req.mode === "navigate") event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL)));
});
