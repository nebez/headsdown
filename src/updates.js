export function initUpdates({ canReload, onReady, onStatus = () => {} }) {
  if (!('serviceWorker' in navigator)) {
    const noop = () => {};
    return Object.assign(noop, { retry: async () => {} });
  }

  const workers = navigator.serviceWorker;
  const workerURL = new URL('../sw.js', import.meta.url);
  const version = document.querySelector('meta[name="headsdown-release"]')?.content;
  const reloadKey = 'headsdown:updating:' + workerURL.href;
  let registration;
  let checking;
  let retryTimer;
  let hasController = Boolean(workers.controller);
  let pendingReload = false;
  let ready = false;
  let status;
  let watched;
  let waiting;
  let allowSwitchAt = 0;

  function report(next) {
    if (status === next) return;
    status = next;
    onStatus(next);
  }

  function notifyReady() {
    if (ready) return;
    ready = true;
    onReady();
  }

  function applyWhenSafe() {
    clearTimeout(retryTimer);
    if (pendingReload) {
      if (canReload()) {
        report('applying');
        if (version) {
          try {
            sessionStorage.setItem(reloadKey, version);
          } catch {}
        }
        location.reload();
        return;
      }
      report('ready');
    }
    const candidate = (hasController || registration?.active) && registration?.waiting;
    if (candidate && candidate !== waiting) {
      waiting = candidate;
      // Give the verified download a visible acknowledgement before an automatic switch.
      allowSwitchAt = Date.now() + 1100;
      report('ready');
    }
    if (candidate && canReload() && Date.now() >= allowSwitchAt) {
      candidate.postMessage({ type: 'headsdown:apply-update' });
    }
    if (candidate || pendingReload) {
      const delay = allowSwitchAt - Date.now();
      retryTimer = setTimeout(applyWhenSafe, delay > 0 ? delay : 2500);
    }
  }

  function watchInstall() {
    const installing = registration.installing;
    if (installing && installing !== watched && (hasController || registration.active)) {
      watched = installing;
      report('downloading');
      function changed() {
        if (installing !== watched) return;
        if (installing.state === 'redundant') {
          if (installing !== waiting && !registration.installing && !registration.waiting) report('failed');
          installing.removeEventListener('statechange', changed);
        } else if (installing.state === 'activating') {
          report('applying');
        } else if (installing.state === 'activated') {
          installing.removeEventListener('statechange', changed);
        }
        applyWhenSafe();
      }
      installing.addEventListener('statechange', changed);
      changed();
    } else {
      applyWhenSafe();
    }
  }

  function acknowledgeLoadedRelease() {
    if (version) workers.controller?.postMessage({ type: 'headsdown:loaded', version });
  }

  workers.addEventListener('message', (event) => {
    if (event.data?.type === 'headsdown:can-update') {
      event.ports[0]?.postMessage(Boolean(canReload()));
    } else if (
      event.data?.type === 'headsdown:stale' &&
      version && event.data.version !== version && event.source === workers.controller
    ) {
      pendingReload = true;
      applyWhenSafe();
    } else if (
      event.data?.type === 'headsdown:updated' &&
      event.data.version === version &&
      event.source === workers.controller &&
      !status
    ) {
      report('updated');
    }
  });
  workers.addEventListener('controllerchange', () => {
    if (!workers.controller) return;
    pendingReload = hasController;
    hasController = true;
    notifyReady();
    if (!pendingReload) acknowledgeLoadedRelease();
    applyWhenSafe();
  });

  if (version) {
    // Each open window confirms its own switch. The worker's receipt also covers
    // upgrades that finish after every window has closed.
    try {
      const previous = sessionStorage.getItem(reloadKey);
      sessionStorage.removeItem(reloadKey);
      if (previous && previous !== version) report('updated');
    } catch {}
    acknowledgeLoadedRelease();
  }

  async function check() {
    if (!registration) {
      registration = await workers.register(workerURL, { updateViaCache: 'none' });
      registration.addEventListener('updatefound', watchInstall);
      watchInstall();
      workers.ready.then(notifyReady);
    }
    if (registration.active && !registration.installing && !registration.waiting && navigator.onLine) {
      await registration.update();
    }
  }
  function checkForRelease() {
    checking ??= check()
      .catch(() => {
        // Ordinary offline launches and checks leave the current game available.
        // A known failed download keeps its retry action until a new attempt starts.
      })
      .finally(() => {
        checking = undefined;
      });
    return checking;
  }
  function checkVisibleApp() {
    if (document.visibilityState !== 'visible') return;
    // A restored Home Screen window may still display the previous worker's library.
    acknowledgeLoadedRelease();
    applyWhenSafe();
    if (navigator.onLine) checkForRelease();
  }
  window.addEventListener('online', checkVisibleApp);
  window.addEventListener('focus', checkVisibleApp);
  window.addEventListener('pageshow', checkVisibleApp);
  document.addEventListener('visibilitychange', checkVisibleApp);
  // The library can stay in the foreground for an entire party without a navigation.
  window.setInterval(checkVisibleApp, 60_000);
  checkForRelease();
  return Object.assign(applyWhenSafe, { retry: checkForRelease });
}
