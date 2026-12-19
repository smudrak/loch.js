import { fileFromWorker, type WorkerFile } from './file-source';
import { loadMeshModel, meshTransferBuffers } from './mesh-load';

self.onmessage = async (event: MessageEvent<{ file: WorkerFile; format: 'stl' | 'ply' }>) => {
  try {
    const model = await loadMeshModel(fileFromWorker(event.data.file), event.data.format, progress => self.postMessage({ type: 'progress', ...progress }));
    self.postMessage({ type: 'done', model }, { transfer: meshTransferBuffers(model) });
  } catch (error) {
    const detail = error as Error & { code?: number };
    self.postMessage({ type: 'error', error: { name: detail.name, message: detail.message, stack: detail.stack, code: detail.code } });
  }
};
