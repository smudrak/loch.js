import type { ReadableFile } from '../src/file-source';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeNativeOpen } from '../src/native-open';

const file = (name = 'cave ž.lox') => ({ name, path: `/cave maps/${name}`, size: 2322386032, lastModified: 123, error: null });
afterEach(() => vi.unstubAllGlobals());
function native(requests: unknown[], cache = Promise.resolve(true)) {
  let handler = () => {};
  const order: string[] = [], api = { core: {
    invoke: vi.fn(async () => { order.push('take'); return requests.shift() ?? null; }),
    convertFileSrc: vi.fn((path: string) => `asset://localhost/${encodeURIComponent(path)}`),
  }, event: { listen: vi.fn(async (_name: string, callback: () => void) => { order.push('listen'); handler = callback; return vi.fn(); }) } };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { __TAURI__: api, __LOCH_DESKTOP_CACHE_READY__: cache }));
  return { api, order, notify() { handler(); } };
}
describe('native file opening', () => {
  it('subscribes before consuming startup files and preserves names without creating a full File buffer', async () => {
    const state = native([file()]), open = vi.fn(async (_file: ReadableFile) => {}), error = vi.fn();
    expect(await initializeNativeOpen(open, error)).toBe(true);
    expect(state.order).toEqual(['listen', 'take']);
    expect(open.mock.calls[0][0]).toMatchObject({ name: 'cave ž.lox', size: 2322386032, lastModified: 123 });
    expect(state.api.core.convertFileSrc).toHaveBeenCalledWith('/cave maps/cave ž.lox'); expect(error).not.toHaveBeenCalled();
  });
  it('opens subsequent file-manager launches in the running frontend', async () => {
    const requests: unknown[] = [], state = native(requests), open = vi.fn(async (_file: ReadableFile) => {});
    expect(await initializeNativeOpen(open, vi.fn())).toBe(false);
    requests.push(file('later.ply')); state.notify();
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0][0]).toMatchObject({ name: 'later.ply' });
  });
  it('does not consume a queued launch before legacy-cache cleanup reloads the page', async () => {
    const state = native([file()], Promise.resolve(false));
    expect(await initializeNativeOpen(vi.fn(), vi.fn())).toBe(true);
    expect(state.api.core.invoke).not.toHaveBeenCalled(); expect(state.api.event.listen).not.toHaveBeenCalled();
  });
  it('drains a later notification while an earlier file is still being opened', async () => {
    const requests: unknown[] = [file('first.lox')], state = native(requests);
    let finish!: () => void;
    const open = vi.fn<(file: ReadableFile) => Promise<void>>().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const startup = initializeNativeOpen(open, vi.fn());
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    requests.push(file('second.ply')); state.notify(); finish();
    expect(await startup).toBe(true); expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1][0].name).toBe('second.ply');
  });
  it('reports native errors without replacing the requested file with the demo', async () => {
    native([{ ...file('missing.stl'), path: null, error: 'File not found' }]);
    const open = vi.fn(), error = vi.fn(); expect(await initializeNativeOpen(open, error)).toBe(true);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'File not found' }), 'missing.stl'); expect(open).not.toHaveBeenCalled();
  });
  it('keeps normal browser startup independent of native APIs', async () => {
    vi.stubGlobal('window', new EventTarget()); expect(await initializeNativeOpen(vi.fn(), vi.fn())).toBe(false);
  });
});
