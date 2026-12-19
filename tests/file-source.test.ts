import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileForWorker, fileFromWorker, type NativeFileDescriptor } from '../src/file-source';
import { streamLargeLox } from '../src/large-lox';

const descriptor = (size: number): NativeFileDescriptor => ({ kind: 'native-file', url: 'http://asset.localhost/caves/test.lox', name: 'test.lox', size, lastModified: 1, type: '' });
afterEach(() => vi.unstubAllGlobals());

describe('associated file range reads', () => {
  it('reads a slice beyond 2 GiB without fetching the whole file and survives worker serialization', async () => {
    const data = descriptor(2322386032), bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const fetch = vi.fn(async () => new Response(bytes, { status: 206, headers: { 'Content-Range': 'bytes 2322386024-2322386031/2322386032' } }));
    vi.stubGlobal('fetch', fetch);
    const file = fileFromWorker(data);
    expect(file.name).toBe('test.lox'); expect(fileForWorker(file)).toEqual(data);
    const worker = fileFromWorker(structuredClone(fileForWorker(file)));
    expect(new Uint8Array(await worker.slice(-8).arrayBuffer())).toEqual(bytes);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(data.url, { headers: { Range: 'bytes=2322386024-2322386031' }, cache: 'no-store' });
    expect((await worker.slice(20, 10).arrayBuffer()).byteLength).toBe(0);
  });
  it('assembles larger parser reads from bounded ranges', async () => {
    const bytes = new Uint8Array(1500000).map((_, i) => i % 251), requests: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, options: { headers: { Range: string } }) => {
      const [, a, b] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range)!;
      const start = Number(a), end = Number(b); requests.push(end - start + 1);
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
    }));
    const actual = await fileFromWorker(descriptor(bytes.length)).arrayBuffer();
    expect(Buffer.from(actual).equals(Buffer.from(bytes))).toBe(true);
    expect(requests).toHaveLength(3); expect(Math.max(...requests)).toBeLessThanOrEqual(512 * 1024);
  });
  it('feeds the existing streaming LOX parser through native ranges', async () => {
    const bytes = readFileSync('public/sample/demo.lox');
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, options: { headers: { Range: string } }) => {
      const [, a, b] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range)!;
      const start = Number(a), end = Number(b);
      return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
    }));
    let triangles = 0;
    const model = await streamLargeLox(fileFromWorker(descriptor(bytes.length)), { progress() {}, async ready() {}, async batch(batch) { triangles += batch.triangles; } });
    expect(triangles).toBeGreaterThan(0); expect(model.triangles).toBe(triangles);
  });
  it.each([200, 403, 404])('rejects non-range responses before reading their body (%s)', async status => {
    const response = new Response('body', { status }), read = vi.spyOn(response, 'arrayBuffer');
    vi.stubGlobal('fetch', vi.fn(async () => response));
    await expect(fileFromWorker(descriptor(4)).arrayBuffer()).rejects.toThrow('range read failed'); expect(read).not.toHaveBeenCalled();
  });
  it('rejects changed sizes, wrong ranges and truncated responses', async () => {
    for (const range of ['bytes 0-3/8', 'bytes 1-4/4', 'bytes 0-3/4']) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(2), { status: 206, headers: { 'Content-Range': range } })));
      await expect(fileFromWorker(descriptor(4)).arrayBuffer()).rejects.toThrow();
    }
  });
});
