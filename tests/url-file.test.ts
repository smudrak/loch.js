import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadUrl, fetchUrlFile, fileUrl, remoteFilename, shareUrl } from '../src/url-file';

const drive = 'https://drive.google.com/file/d/1SdH6KncVsnzBJeyUyoLY2zEhTeDrtSdz/view?usp=sharing&resourcekey=abc-123';
const demo = new Uint8Array(readFileSync('public/sample/demo.lox'));
afterEach(() => { vi.unstubAllGlobals(); });

describe('remote model URLs', () => {
  it('accepts only complete HTTP(S) URLs without credentials', () => {
    expect(fileUrl(' https://example.com/cave.lox?x=1#part ').href).toBe('https://example.com/cave.lox?x=1#part');
    for (const value of ['javascript:alert(1)', 'file:///cave.lox', '/cave.lox', 'https://user:pass@example.com/cave.lox']) expect(() => fileUrl(value)).toThrow();
  });
  it('encodes a viewer share link exactly once and preserves the original resource key', () => {
    const result = shareUrl(drive);
    expect(result).toBe('https://smudrak.github.io/loch.js/?openurl=' + encodeURIComponent(drive));
    expect(new URL(result).searchParams.get('openurl')).toBe(drive);
  });
  it('extracts Drive IDs and uses the direct download endpoint with confirmation and resource keys', () => {
    expect(downloadUrl(drive).href).toBe('https://drive.usercontent.google.com/download?id=1SdH6KncVsnzBJeyUyoLY2zEhTeDrtSdz&export=download&confirm=t&resourcekey=abc-123');
    expect(downloadUrl('https://drive.google.com/open?id=abc123456789').searchParams.get('id')).toBe('abc123456789');
    expect(downloadUrl('https://drive.google.com/uc?id=abc123456789&export=download').searchParams.get('confirm')).toBe('t');
    expect(downloadUrl('https://drive.google.com.evil.example/cave.lox').hostname).toBe('drive.google.com.evil.example');
    expect(() => downloadUrl('https://drive.google.com/drive/folders/anything')).toThrow('identify a file');
  });
  it('finds filenames from UTF-8 headers or detects extensionless binary LOX/STL and PLY downloads', () => {
    expect(remoteFilename(drive, "attachment; filename*=UTF-8''Cave%20%C5%BE.lox", demo, demo.length)).toBe('Cave ž.lox');
    expect(remoteFilename(drive, null, demo, demo.length)).toBe('Google Drive file.lox');
    expect(remoteFilename('https://example.com/download', null, new TextEncoder().encode('ply\nformat ascii 1.0\n'), 100)).toBe('download.ply');
    const stl = new Uint8Array(84); new DataView(stl.buffer).setUint32(80, 1, true);
    expect(remoteFilename('https://example.com/data', null, stl, 134)).toBe('data.stl');
  });
  it('streams a direct Drive response into a worker-compatible File and reports download progress', async () => {
    const response = new Response(new ReadableStream({ start(controller) { controller.enqueue(demo.slice(0, 100)); controller.enqueue(demo.slice(100)); controller.close(); } }),
      { headers: { 'Content-Length': String(demo.length), 'Content-Disposition': 'attachment; filename="jsv-test.lox"' } });
    const fetch = vi.fn(async () => response); vi.stubGlobal('fetch', fetch);
    const progress = vi.fn(), abort = new AbortController();
    const file = await fetchUrlFile(drive, abort.signal, progress);
    expect(file).toBeInstanceOf(File); expect(file.name).toBe('jsv-test.lox'); expect(file.size).toBe(demo.length);
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(demo))).toBe(true);
    expect(fetch).toHaveBeenCalledWith('https://drive.usercontent.google.com/download?id=1SdH6KncVsnzBJeyUyoLY2zEhTeDrtSdz&export=download&confirm=t&resourcekey=abc-123', expect.objectContaining({ signal: abort.signal, credentials: 'omit' }));
    expect(progress.mock.calls[0][0]).toBe(0); expect(progress.mock.calls.at(-1)?.[0]).toBe(1);
    expect(progress.mock.calls.some(([value]) => value > 0 && value < 1)).toBe(true);
  });
  it('rejects web pages and failed responses, and explains CORS failures', async () => {
    for (const response of [new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }), new Response('no', { status: 403 })]) {
      vi.stubGlobal('fetch', vi.fn(async () => response));
      await expect(fetchUrlFile('https://example.com/cave.lox', new AbortController().signal, () => {})).rejects.toThrow();
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(fetchUrlFile('https://example.com/cave.lox', new AbortController().signal, () => {})).rejects.toThrow('CORS');
  });
  it('preserves abort errors and rejects unsupported schemes before making a request', async () => {
    const abort = new AbortController(); abort.abort();
    const fetch = vi.fn(async () => { throw abort.signal.reason; }); vi.stubGlobal('fetch', fetch);
    await expect(fetchUrlFile('https://example.com/cave.lox', abort.signal, () => {})).rejects.toMatchObject({ name: 'AbortError' });
    fetch.mockClear(); await expect(fetchUrlFile('file:///cave.lox', abort.signal, () => {})).rejects.toThrow(); expect(fetch).not.toHaveBeenCalled();
  });
});
