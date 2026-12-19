import { fileFromWorker, type ReadableFile } from './file-source';

type OpenedFile = { name: string; path: string | null; size: number; lastModified: number; error: string | null };
type NativeWindow = Window & { __LOCH_DESKTOP_CACHE_READY__?: Promise<boolean>; __TAURI__?: {
  core: { invoke<T>(command: string): Promise<T>; convertFileSrc(path: string): string };
  event: { listen(name: string, handler: () => void): Promise<() => void> };
} };

/** Listen before draining startup files so opens during frontend initialization are not lost. */
export async function initializeNativeOpen(onOpen: (file: ReadableFile) => Promise<void>, onError: (error: unknown, name?: string) => void): Promise<boolean> {
  const native = window as NativeWindow, api = native.__TAURI__;
  if (!api) return false;
  if (await native.__LOCH_DESKTOP_CACHE_READY__ === false) return true;
  let pending = false, running: Promise<boolean> | undefined;
  function pump(): Promise<boolean> {
    pending = true;
    if (running) return running;
    running = (async () => {
      let opened = false;
      do {
        pending = false;
        const file = await api!.core.invoke<OpenedFile | null>('take_open_file');
        if (!file) continue;
        opened = true;
        if (file.error || !file.path) { onError(new Error(file.error || 'Cannot open associated file.'), file.name); continue; }
        await onOpen(fileFromWorker({ kind: 'native-file', url: api!.core.convertFileSrc(file.path), name: file.name,
          size: file.size, type: '', lastModified: file.lastModified }));
      } while (pending);
      return opened;
    })().catch(error => { onError(error); return true; }).finally(() => { running = undefined; if (pending) void pump(); });
    return running;
  }
  try {
    const unlisten = await api.event.listen('native-open-file', () => { void pump(); });
    window.addEventListener('pagehide', unlisten, { once: true });
    return await pump();
  } catch (error) { onError(error); return true; }
}
