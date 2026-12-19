import type { FileBytes } from './file-source';
import * as THREE from 'three';
import type { Model } from './lox';
import { parseMeshFile } from './mesh-import';

export type MeshProgress = { phase: string; fraction: number | null };
type Progress = (progress: MeshProgress) => void;
const READ_BYTES = 4 * 1024 * 1024;

/** Prepare CPU geometry in the worker; preserve world bounds and supplied normals/colors. */
export function prepareMeshModel(model: Model, progress: Progress): Model {
  const bounds = new THREE.Box3();
  for (const mesh of model.meshes ?? []) bounds.expandByPoint(new THREE.Vector3(...mesh.min)).expandByPoint(new THREE.Vector3(...mesh.max));
  const origin = bounds.getCenter(new THREE.Vector3());
  const meshes = model.meshes?.map(source => {
    progress({ phase: 'Preparing geometry', fraction: null });
    const geometry = new THREE.BufferGeometry();
    try {
      geometry.setAttribute('position', new THREE.BufferAttribute(source.positions.slice(), 3));
      geometry.translate(-origin.x, -origin.y, -origin.z);
      if (source.indices) geometry.setIndex(new THREE.BufferAttribute(source.indices, 1));
      const hasNormals = Boolean(source.normals?.some(value => value !== 0));
      if (hasNormals) geometry.setAttribute('normal', new THREE.BufferAttribute(source.normals!, 3));
      else if (!source.points) {
        progress({ phase: 'Calculating mesh normals', fraction: null });
        geometry.computeVertexNormals();
      } else {
        const normals = new Float32Array(source.positions.length);
        for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      }
      progress({ phase: 'Preparing geometry', fraction: null });
      geometry.computeBoundingSphere();
      return { ...source, positions: geometry.getAttribute('position').array as Float32Array,
        normals: geometry.getAttribute('normal').array as Float32Array, positionOrigin: origin.toArray(),
        boundingSphere: { center: geometry.boundingSphere!.center.toArray(), radius: geometry.boundingSphere!.radius },
        unlitPoints: source.points && !hasNormals };
    } finally { geometry.dispose(); }
  });
  progress({ phase: 'Preparing geometry', fraction: 1 });
  return { ...model, meshes };
}

export async function loadMeshModel(file: FileBytes, format: 'stl' | 'ply', progress: Progress) {
  progress({ phase: 'Reading file', fraction: 0 });
  const buffer = new Uint8Array(file.size);
  for (let offset = 0; offset < file.size; offset += READ_BYTES) {
    const end = Math.min(file.size, offset + READ_BYTES), chunk = await file.slice(offset, end).arrayBuffer();
    if (chunk.byteLength !== end - offset) throw new Error('Incomplete mesh file read');
    buffer.set(new Uint8Array(chunk), offset);
    progress({ phase: 'Reading file', fraction: end / file.size });
  }
  progress({ phase: `Parsing ${format.toUpperCase()}`, fraction: null });
  return prepareMeshModel(parseMeshFile(buffer.buffer, format), progress);
}

export function meshTransferBuffers(model: Model): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const mesh of model.meshes ?? []) for (const array of [mesh.positions, mesh.normals, mesh.colors, mesh.indices]) if (array) buffers.add(array.buffer as ArrayBuffer);
  return [...buffers];
}
