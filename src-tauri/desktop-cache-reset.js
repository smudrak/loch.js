// Injected by the native app before page scripts, including scripts from a cached page.
globalThis.__LOCH_DESKTOP_CACHE_READY__ = (async () => {
  if (location.hostname !== 'tauri.localhost' && location.protocol !== 'tauri:') return true;
  if (!('serviceWorker' in navigator)) return true;

  const registrations = await navigator.serviceWorker.getRegistrations();
  if (!registrations.length) return true;

  await Promise.all(registrations.map(registration => registration.unregister()));
  if ('caches' in globalThis) {
    await Promise.all((await caches.keys()).map(key => caches.delete(key)));
  }
  // A controlled page keeps its worker until navigation, even after unregistering it.
  location.reload();
  return false;
})().catch(error => { console.error('Cannot reset legacy desktop PWA cache:', error); return true; });
