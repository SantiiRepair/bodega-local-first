// Service worker del playground: permite recargar la app en modo avión.
//
// Estrategia "primero la red": con conexión siempre se sirve la versión más nueva y se guarda
// una copia; sin conexión se sirve la copia. La sincronización (WebSocket) y la API no pasan por aquí.

const CACHE_APP = 'bodega-v1' // mismo nombre que en src/main.js
const ESPERA_RED_MS = 3000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', evento => evento.waitUntil(self.clients.claim()))

self.addEventListener('fetch', evento => {
  const peticion = evento.request
  const url = new URL(peticion.url)
  if (peticion.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/sync')) return

  evento.respondWith((async () => {
    const cache = await caches.open(CACHE_APP)
    try {
      const respuesta = await Promise.race([
        fetch(peticion),
        new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('red lenta')), ESPERA_RED_MS))
      ])
      if (respuesta.ok) cache.put(peticion, respuesta.clone())
      return respuesta
    } catch (error) {
      const copia = await cache.match(peticion, { ignoreSearch: peticion.mode === 'navigate' }) ||
        (peticion.mode === 'navigate' ? await cache.match('/') : undefined)
      if (copia) return copia
      throw error
    }
  })())
})
