const version = __BUILD_VERSION__;
const assets = __BUILD_ASSETS__;
const scope = self.registration.scope;
const prefix = `headsdown:${scope}:`;
const cacheName = prefix + version;
const entry = new URL('index.html', scope).href;
const assetURLs = new Set(assets.map(([path]) => new URL(path, scope).href));
const receipt = new URL('.headsdown-updated', scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      // Install the complete release atomically, including files the player has never opened.
      await cache.addAll(
        assets.map(([path, integrity]) => new Request(new URL(path, scope), { cache: 'reload', integrity })),
      );
      // Survives a closed app and upgrades from clients that predate update notices.
      if (self.registration.active) await cache.put(receipt, new Response(version));
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  const key = url.href === scope ? entry : url.href;
  if (!assetURLs.has(key)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(key)) || fetch(event.request);
    })(),
  );
});

// An update in one tab must also respect games in other tabs or installed windows.
function canSwitch(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (answer) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(answer);
    };
    const timeout = setTimeout(() => finish(false), 1200);
    channel.port1.onmessage = (event) => finish(event.data === true);
    client.postMessage({ type: 'headsdown:can-update' }, [channel.port2]);
  });
}

let activationCheck;
self.addEventListener('message', (event) => {
  if (event.data?.type === 'headsdown:loaded') {
    if (event.data.version !== version) {
      event.source?.postMessage({ type: 'headsdown:stale', version });
      return;
    }
    event.waitUntil(
      (async () => {
        const cache = await caches.open(cacheName);
        if (await cache.delete(receipt)) {
          event.source?.postMessage({ type: 'headsdown:updated', version });
        }
      })(),
    );
    return;
  }
  if (event.data?.type !== 'headsdown:apply-update') return;
  activationCheck ??= (async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const players = windows.filter((client) => {
      const url = new URL(client.url);
      url.search = '';
      url.hash = '';
      return url.href === scope || url.href === entry;
    });
    const safe = await Promise.all(players.map(canSwitch));
    if (safe.every(Boolean)) await self.skipWaiting();
  })().finally(() => {
    activationCheck = undefined;
  });
  event.waitUntil(activationCheck);
});
