import { modelFileFormat } from './model-file';

export const VIEWER_URL = 'https://smudrak.github.io/loch.js/';

export function fileUrl(value: string) {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter a complete HTTP or HTTPS file URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS URL without embedded login credentials.');
  return url;
}

function driveFile(url: URL) {
  let id: string | null | undefined;
  if (url.hostname === 'drive.google.com') id = /^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
  else if (url.hostname === 'drive.usercontent.google.com') id = url.searchParams.get('id');
  else if (['www.googleapis.com', 'content.googleapis.com'].includes(url.hostname)) {
    id = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname)?.[1];
    if (!id) return;
  } else return;
  if (!id || !/^[\w-]{1,200}$/.test(id)) throw new Error('This Google Drive link does not identify a file.');
  const resourceKey = url.searchParams.get('resourcekey') ?? url.searchParams.get('resourceKey');
  if (resourceKey && !/^[\w-]{1,256}$/.test(resourceKey)) throw new Error('The Google Drive resource key is invalid.');
  return { id, resourceKey };
}

/** Use the CORS-enabled Drive API; authentication is sent in headers, never in the URL. */
export function downloadUrl(value: string) {
  const url = fileUrl(value), drive = driveFile(url);
  return drive ? new URL(`https://www.googleapis.com/drive/v3/files/${drive.id}?alt=media`) : url;
}

export function shareUrl(source: string) {
  let url = fileUrl(source);
  const drive = driveFile(url);
  if (drive && url.hostname !== 'drive.google.com') {
    url = new URL(`https://drive.google.com/file/d/${drive.id}/view`);
    if (drive.resourceKey) url.searchParams.set('resourcekey', drive.resourceKey);
  }
  if (drive) url.searchParams.delete('key');
  return `${VIEWER_URL}?openurl=${encodeURIComponent(url.href)}`;
}

export function remoteFilename(url: string, disposition: string | null, prefix: Uint8Array, size: number, knownName = '') {
  let name = knownName;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (!name && encoded) { try { name = decodeURIComponent(encoded.trim()); } catch { /* Fall back to the ordinary filename. */ } }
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
  const url = downloadUrl(source), drive = driveFile(fileUrl(source));
  const apiKey = drive ? (import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined)?.trim() : undefined;
  const headers = new Headers();
  if (drive) {
    if (!apiKey) throw new Error('Google Drive API access is not configured in this build. Set GOOGLE_DRIVE_API_KEY in the GitHub repository secrets and rebuild.');
    headers.set('X-Goog-Api-Key', apiKey);
    if (drive.resourceKey) headers.set('X-Goog-Drive-Resource-Keys', `${drive.id}/${drive.resourceKey}`);
  }
  async function request(target: URL) {
    let response: Response;
    try {
      response = await fetch(target.href, { signal, credentials: 'omit', referrerPolicy: drive ? 'strict-origin-when-cross-origin' : 'no-referrer', ...(drive ? { headers, redirect: 'error' } : {}) });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(drive ? 'The Google Drive API could not be reached. Check the network connection and API key restrictions.'
        : 'The file could not be downloaded. The host must allow cross-origin (CORS) access and public downloads. You can download the file and use File → Open.', { cause: error });
    }
    if (!response.ok) {
      let detail = '';
      if (drive) {
        try {
          const data = await response.json() as { error?: { message?: string; details?: { reason?: string }[] } };
          detail = data.error?.message?.slice(0, 1000) ?? '';
          const reason = data.error?.details?.find(item => item.reason)?.reason;
          if (reason === 'API_KEY_HTTP_REFERRER_BLOCKED') detail += ' Allow this viewer origin in the API key website restrictions.';
          if (reason === 'SERVICE_DISABLED') detail += ' Enable Google Drive API for the key’s Google Cloud project.';
          if (apiKey) detail = detail.replaceAll(apiKey, '[redacted]');
        } catch { /* Use the status when the server does not return a JSON API error. */ }
      } else await response.body?.cancel();
      throw new Error(`${drive ? 'Google Drive API' : 'File download'} failed (HTTP ${response.status}). ${detail || 'Check that the file is public and permits downloads.'}`);
    }
    return response;
  }
  let metadata: { name?: string; size?: string; mimeType?: string; modifiedTime?: string } | undefined;
  progress(0);
  if (drive) {
    const metadataUrl = new URL(url); metadataUrl.searchParams.delete('alt'); metadataUrl.searchParams.set('fields', 'name,size,mimeType,modifiedTime');
    metadata = await (await request(metadataUrl)).json();
  }
  const response = await request(url);
  if (/text\/html/i.test(response.headers.get('Content-Type') ?? '')) {
    await response.body?.cancel(); throw new Error('The URL returned a web page instead of a model. Use a public direct download link.');
  }
  const expected = Number(metadata?.size) || Number(response.headers.get('Content-Length')) || 0;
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
  const blob = new Blob(parts, { type: response.headers.get('Content-Type') ?? metadata?.mimeType ?? '' });
  const name = remoteFilename(source, response.headers.get('Content-Disposition'), new Uint8Array(await blob.slice(0, 512).arrayBuffer()), received, metadata?.name);
  const lastModified = metadata?.modifiedTime ? Date.parse(metadata.modifiedTime) : Date.now();
  progress(1);
  return new File([blob], name, { type: blob.type, lastModified: Number.isFinite(lastModified) ? lastModified : Date.now() });
}
