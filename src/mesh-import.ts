import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import type { MeshData, Model, Point } from './lox';
import { wallMaterial } from './wall-material';
import { wallPointMaterial } from './large-scene';

export function parseMeshFile(buffer: ArrayBuffer, format: 'stl' | 'ply'): Model {
  let geometry: THREE.BufferGeometry | undefined;
  try {
    let faces = 0, vertices = 0;
    if (format === 'ply') {
      const header = new TextDecoder().decode(buffer.slice(0, Math.min(buffer.byteLength, 1024 * 1024)));
      const end = /^end_header\r?$/m.exec(header)?.index ?? -1;
      if (!/^ply\r?\n/.test(header) || end < 0 || !/^format[ \t]+(ascii|binary_little_endian|binary_big_endian)[ \t]+1\.0[ \t]*\r?$/m.test(header.slice(0, end))) throw new Error('Invalid PLY header');
      faces = Number(/^element[ \t]+face[ \t]+(\d+)[ \t]*\r?$/m.exec(header.slice(0, end))?.[1] ?? 0);
      vertices = Number(/^element[ \t]+vertex[ \t]+(\d+)[ \t]*\r?$/m.exec(header.slice(0, end))?.[1] ?? 0);
      if (!Number.isSafeInteger(vertices) || vertices <= 0 || !Number.isSafeInteger(faces)) throw new Error('Invalid PLY element count');
      geometry = new PLYLoader().parse(buffer);
    } else {
      if (buffer.byteLength < 15) throw new Error('Invalid STL file');
      // Match STLLoader's ASCII detection before allowing a binary face allocation.
      const prefix = new Uint8Array(buffer, 0, 9);
      const ascii = [0, 1, 2, 3, 4].some(offset => [...'solid'].every((letter, i) => prefix[offset + i] === letter.charCodeAt(0)));
      if (!ascii && (buffer.byteLength < 84 || 84 + new DataView(buffer).getUint32(80, true) * 50 > buffer.byteLength)) throw new Error('Truncated STL triangles');
      geometry = new STLLoader().parse(buffer);
    }
    const position = geometry.getAttribute('position');
    if (!position || position.count === 0 || position.itemSize !== 3) throw new Error('No vertices in mesh file');
    const positions = position.array as Float32Array, index = geometry.getIndex();
    const min: Point = [Infinity, Infinity, Infinity], max: Point = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      const value = positions[i], axis = i % 3;
      if (!Number.isFinite(value)) throw new Error('Invalid mesh coordinate');
      min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
    }
    const points = format === 'ply' && faces === 0;
    const count = index?.count ?? position.count;
    if (format === 'ply' && (points || index) && position.count !== vertices) throw new Error('Truncated PLY vertices');
    if (!points && (!count || count % 3 || format === 'ply' && (count / 3 < faces || !index && !geometry.hasAttribute('color') && !geometry.hasAttribute('uv')))) throw new Error('Invalid mesh faces; PLY faces must be triangles or quads');
    if (index) for (const vertex of index.array) if (!Number.isInteger(vertex) || vertex < 0 || vertex >= position.count) throw new Error('Mesh face outside vertex array');
    const attribute = (name: string) => {
      const attribute = geometry!.getAttribute(name);
      if (!attribute) return;
      if (attribute.count !== position.count || attribute.itemSize !== 3 || !attribute.array.every(Number.isFinite)) throw new Error(`Invalid mesh ${name}`);
      return attribute.array as Float32Array;
    };
    const mesh: MeshData = { positions, indices: index?.array as Uint16Array | Uint32Array | undefined, normals: attribute('normal'), colors: attribute('color'), points, min, max };
    return { meshes: [mesh], scraps: [], stations: new Map(), stationDetails: [], shots: [], surfaces: [], minZ: min[2], maxZ: max[2] };
  } catch (error) {
    throw new Error(`Cannot parse ${format.toUpperCase()} mesh: ${error instanceof Error ? error.message : String(error)}`);
  } finally { geometry?.dispose(); }
}

/** Retain typed geometry and source normals rather than allocating per-face JS objects. */
export function importedMeshObject(source: MeshData, origin: THREE.Vector3, range: Pick<Model, 'minZ' | 'maxZ'>) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(source.positions.slice(), 3));
  geometry.translate(-origin.x, -origin.y, -origin.z);
  if (source.indices) geometry.setIndex(new THREE.BufferAttribute(source.indices, 1));
  const hasNormals = Boolean(source.normals?.some(value => value !== 0));
  if (hasNormals) geometry.setAttribute('normal', new THREE.BufferAttribute(source.normals!, 3));
  else if (!source.points) geometry.computeVertexNormals();
  if (source.colors) geometry.setAttribute('color', new THREE.BufferAttribute(source.colors, 3));
  const altitude = source.colors ? undefined : { ...range, origin: origin.toArray() };
  if (source.points) {
    if (!hasNormals) {
      const normals = new Float32Array(source.positions.length);
      for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    }
    const material = hasNormals ? wallPointMaterial(altitude, Boolean(source.colors))
      : wallMaterial(new THREE.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: Boolean(source.colors) }), altitude, true);
    return new THREE.Points(geometry, material);
  }
  return new THREE.Mesh(geometry, wallMaterial(new THREE.MeshStandardMaterial({ vertexColors: Boolean(source.colors), side: THREE.DoubleSide, roughness: .85, metalness: 0 }), altitude));
}
