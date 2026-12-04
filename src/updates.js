export function initUpdates({ canReload, onReady }) {
  if (!('serviceWorker' in navigator)) return () => {};

  const workers = navigator.serviceWorker;
  const workerURL = new URL('../sw.js', import.meta.url);
  let registration;
  let checking;
  let retryTimer;
  let hasController = Boolean(workers.controller);
  let pendingReload = false;
  let ready = false;

  function notifyReady() {
    if (ready) return;
    ready = true;
    onReady();
  }

  function applyWhenSafe() {
    clearTimeout(retryTimer);
    if (pendingReload && canReload()) {
      location.reload();
      return;
    }
    if (registration?.waiting && canReload()) {
      registration.waiting.postMessage({ type: 'headsdown:apply-update' });
    }
    if (registration?.waiting || pendingReload) {
      retryTimer = setTimeout(applyWhenSafe, 2500);
    }
  }

  workers.addEventListener('message', (event) => {
    if (event.data?.type === 'headsdown:can-update') {
      event.ports[0]?.postMessage(Boolean(canReload()));
    }
  });
  workers.addEventListener('controllerchange', () => {
    if (!workers.controller) return;
    pendingReload = hasController;
    hasController = true;
    notifyReady();
    applyWhenSafe();
  });

  async function check() {
    if (registration) {
      await registration.update();
    } else {
      registration = await workers.register(workerURL, { updateViaCache: 'none' });
      function watchInstall() {
        const installing = registration.installing;
        installing?.addEventListener('statechange', applyWhenSafe);
        applyWhenSafe();
      }
      registration.addEventListener('updatefound', watchInstall);
      watchInstall();
      workers.ready.then(notifyReady);
    }
  }
  function checkForRelease() {
    // A connection can disappear while the new worker or its assets download.
    checking ??= check()
      .catch(() => {})
      .finally(() => {
        checking = undefined;
      });
  }
  window.addEventListener('online', checkForRelease);
  window.addEventListener('focus', checkForRelease);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForRelease();
  });
  checkForRelease();
  return applyWhenSafe;
}
