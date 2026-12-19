export interface FileBytes {
  readonly size: number;
  slice(start?: number, end?: number): FileBytes;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}
export type ReadableFile = FileBytes & Pick<File, 'name' | 'type' | 'lastModified'>;
export type NativeFileDescriptor = { kind: 'native-file'; url: string; name: string; size: number; type: string; lastModified: number };
export type WorkerFile = File | NativeFileDescriptor;
const RANGE_BYTES = 512 * 1024;

/** Use bounded native asset requests so opening an associated LOX never copies the whole file. */
class NativeSlice implements FileBytes {
  constructor(readonly descriptor: NativeFileDescriptor, private start = 0, private end = descriptor.size) {}
  get size() { return this.end - this.start; }
  slice(start = 0, end = this.size): FileBytes {
    const clamp = (offset: number) => Number.isNaN(offset) ? 0 : offset < 0 ? Math.max(this.size + Math.trunc(offset), 0) : Math.min(Math.trunc(offset), this.size);
    const from = clamp(start), to = Math.max(from, clamp(end));
    return new NativeSlice(this.descriptor, this.start + from, this.start + to);
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    const bytes = new Uint8Array(this.size);
    for (let start = this.start; start < this.end; start += RANGE_BYTES) {
      const end = Math.min(this.end, start + RANGE_BYTES) - 1;
      const response = await fetch(this.descriptor.url, { headers: { Range: `bytes=${start}-${end}` }, cache: 'no-store' });
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
      if (response.status !== 206 || !range || Number(range[1]) !== start || Number(range[2]) !== end || Number(range[3]) !== this.descriptor.size) {
        await response.body?.cancel();
        throw new Error(`Native file range read failed or file changed (HTTP ${response.status}).`);
      }
      const part = new Uint8Array(await response.arrayBuffer());
      if (part.byteLength !== end - start + 1) throw new Error('Incomplete native file read.');
      bytes.set(part, start - this.start);
    }
    return bytes.buffer;
  }
  async text() { return new TextDecoder().decode(await this.arrayBuffer()); }
}

class NativeFile extends NativeSlice implements ReadableFile {
  get name() { return this.descriptor.name; }
  get type() { return this.descriptor.type; }
  get lastModified() { return this.descriptor.lastModified; }
}
export function fileFromWorker(file: WorkerFile): ReadableFile {
  if ('kind' in file && file.kind === 'native-file') {
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('Invalid native file size.');
    return new NativeFile(file);
  }
  return file as File;
}
export function fileForWorker(file: ReadableFile): WorkerFile { return file instanceof NativeFile ? file.descriptor : file as File; }
