import { modelFileFormat } from './model-file';

export const VIEWER_URL = 'https://smudrak.github.io/loch.js/';

export function fileUrl(value: string) {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a complete HTTP or HTTPS file URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS URL without embedded login credentials.');
  return url;
}

/** Google Drive share pages are HTML; download the public file instead. */
export function downloadUrl(value: string) {
  const url = fileUrl(value);
  if (url.hostname === 'drive.google.com') {
    const id = /^\/file\/d\/([\w-]+)(?:\/|$)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    if (!id || !/^[\w-]+$/.test(id)) throw new Error('This Google Drive link does not identify a file.');
    const download = new URL('https://drive.usercontent.google.com/download');
    download.searchParams.set('id', id); download.searchParams.set('export', 'download'); download.searchParams.set('confirm', 't');
    const key = url.searchParams.get('resourcekey'); if (key) download.searchParams.set('resourcekey', key);
    return download;
  }
  return url;
}

export function shareUrl(source: string) { return `${VIEWER_URL}?openurl=${encodeURIComponent(fileUrl(source).href)}`; }

export function remoteFilename(url: string, disposition: string | null, prefix: Uint8Array, size: number) {
  let name = '';
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (encoded) { try { name = decodeURIComponent(encoded.trim()); } catch { /* Fall back to the ordinary filename. */ } }
  name ||= /filename\s*=\s*"([^"]+)"/i.exec(disposition ?? '')?.[1] ?? /filename\s*=\s*([^;]+)/i.exec(disposition ?? '')?.[1]?.trim() ?? '';
  if (!name) { try { name = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? ''); } catch { /* Use detected type. */ } }
  name = name.split(/[\\/]/).at(-1)?.replace(/[\x00-\x1f]/g, '') || 'model';
  if (modelFileFormat(name) || /\.lxa$/i.test(name)) return name;
  const text = new TextDecoder().decode(prefix).trimStart();
  let extension: string | undefined;
  if (/^ply\s/.test(text)) extension = 'ply';
  else if (/^Survex 3D Image File/.test(text)) extension = '3d';
  else if (/^\s*(?:<\?xml|<LochPresentation\b)/.test(text)) extension = 'lxa';
  else if (/^solid\b/i.test(text) || (prefix.length >= 84 && 84 + new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength).getUint32(80, true) * 50 === size)) extension = 'stl';
  else if (prefix.length >= 16) {
    const header = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength), kind = header.getUint32(0, true);
    const widths = [0, 24, 52, 92, 32, 68, 64];
    if (kind >= 1 && kind <= 6 && header.getUint32(4, true) === header.getUint32(8, true) * widths[kind]) extension = 'lox';
  }
  if (!extension) throw new Error('The URL did not return a supported model file. Use a direct file download URL, not a web page or sign-in page.');
  if (new URL(url).hostname.endsWith('.google.com')) name = 'Google Drive file';
  return `${name}.${extension}`;
}

export async function fetchUrlFile(source: string, signal: AbortSignal, progress: (fraction: number | null) => void): Promise<File> {
  const url = downloadUrl(source);
  let response: Response;
  try { response = await fetch(url.href, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch (error) {
    if (signal.aborted) throw error;
    throw new Error('The file could not be downloaded. The host must allow cross-origin (CORS) access and public downloads. Google Drive may block browser access even with a direct download link. You can download the file and use File → Open.', { cause: error });
  }
  if (!response.ok) { await response.body?.cancel(); throw new Error(`File download failed (HTTP ${response.status}). Check that the link is public and permits downloads.`); }
  if (/text\/html/i.test(response.headers.get('Content-Type') ?? '')) {
    await response.body?.cancel(); throw new Error('The URL returned a web page instead of a model. Use a public direct download link.');
  }
  const expected = Number(response.headers.get('Content-Length')) || 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  progress(expected ? 0 : null);
  if (response.body) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        parts.push(value); received += value.byteLength;
        progress(expected ? Math.min(received / expected, 1) : null);
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
  } else {
    const bytes = new Uint8Array(await response.arrayBuffer()); parts.push(bytes); received = bytes.byteLength;
  }
  signal.throwIfAborted();
  const blob = new Blob(parts, { type: response.headers.get('Content-Type') ?? '' });
  const name = remoteFilename(source, response.headers.get('Content-Disposition'), new Uint8Array(await blob.slice(0, 512).arrayBuffer()), received);
  progress(1);
  return new File([blob], name, { type: blob.type });
}
