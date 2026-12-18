/* global release */
// Vite inyecta la lista de archivos de esta versión y la configuración pública.
const prefix = 'crea-empresa-interfaz-';
const cacheName = prefix + release.version;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      const files = release.paths.map(
        (path) =>
          new Request(path, {
            cache: 'reload',
            credentials: 'omit',
            redirect: 'error',
          }),
      );
      await cache.addAll(files);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== cacheName)
          await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

async function onlineFirst(request, fallback) {
  try {
    const response = await fetch(request, {
      signal: AbortSignal.timeout(3500),
    });
    if (response.status < 500) return response;
    return (await fallback()) ?? response;
  } catch {
    return (await fallback()) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname, search } = new URL(request.url);
  // Supabase, las cuentas, las fichas y los adjuntos siempre usan la red.
  if (origin !== self.location.origin || request.method !== 'GET' || search)
    return;

  if (
    request.mode === 'navigate' &&
    (pathname === '/' || pathname === '/index.html')
  ) {
    event.respondWith(
      onlineFirst(request, () => caches.match('/index.html', { cacheName })),
    );
  } else if (pathname === '/api/config') {
    // No almacenar respuestas de la API. Solo se usa la clave publicable de la compilación.
    event.respondWith(
      onlineFirst(
        request,
        () =>
          new Response(release.config, {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            },
          }),
      ),
    );
  } else if (pathname !== '/index.html' && release.paths.includes(pathname)) {
    event.respondWith(
      caches
        .match(pathname, { cacheName })
        .then((hit) => hit ?? fetch(request)),
    );
  }
});
