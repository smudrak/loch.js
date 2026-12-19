import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Mesh, Points, Vector3 } from 'three';
import { importedMeshObject } from '../src/mesh-import';
import { modelFileFormat, parseModelFile } from '../src/model-file';
import { displayProjectTitle } from '../src/lox-title';
import { imageFilename } from '../src/save-image';

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const ply = (data = '0 0 0\n1 0 0\n0 1 0\n3 0 1 2', properties = '') => bytes(`ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\n${properties}element face 1\nproperty list uchar int vertex_indices\nend_header\n${data}\n`);
function binaryPly(little: boolean) {
  const header = new TextEncoder().encode(`ply\nformat binary_${little ? 'little' : 'big'}_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n`);
  const buffer = new ArrayBuffer(header.length + 36 + 13), data = new DataView(buffer); new Uint8Array(buffer).set(header);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, i) => data.setFloat32(header.length + i * 4, value, little));
  data.setUint8(header.length + 36, 3); [0, 1, 2].forEach((value, i) => data.setInt32(header.length + 37 + i * 4, value, little));
  return buffer;
}
describe('mesh file loading', () => {
  it('loads ASCII STL and binary STL even with a solid header', () => {
    const ascii = bytes('solid triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid triangle');
    const binary = new ArrayBuffer(134), data = new DataView(binary); new Uint8Array(binary).set(new TextEncoder().encode('solid binary'));
    data.setUint32(80, 1, true); [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => data.setFloat32(84 + i * 4, v, true));
    for (const buffer of [ascii, binary]) {
      const mesh = parseModelFile(buffer, 'triangle.STL').meshes![0];
      expect(mesh.positions).toEqual(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
      expect(mesh.normals).toEqual(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])); expect(mesh.points).toBe(false);
    }
  });
  it.each([ply(), binaryPly(true), binaryPly(false)])('loads ASCII and both binary byte orders of PLY', buffer => {
    const model = parseModelFile(buffer, 'triangle.PLY'), source = model.meshes![0];
    expect([...source.indices!]).toEqual([0, 1, 2]); expect(source.positions).toHaveLength(9);
    const object = importedMeshObject(source, new Vector3(.5, .5, 0), model);
    expect(object).toBeInstanceOf(Mesh); expect(object.geometry.getAttribute('position').getX(0)).toBe(-.5);
    expect(object.geometry.getAttribute('normal').getZ(0)).toBe(1); expect(source.positions[0]).toBe(0);
  });
  it('preserves supplied normals and vertex colors', () => {
    const model = parseModelFile(ply('0 0 0 0 0 -1 255 0 0\n1 0 0 0 0 -1 0 255 0\n0 1 0 0 0 -1 0 0 255\n3 0 1 2',
      'property float nx\nproperty float ny\nproperty float nz\nproperty uchar red\nproperty uchar green\nproperty uchar blue\n'), 'colored.ply');
    const source = model.meshes![0], object = importedMeshObject(source, new Vector3(), model);
    expect(object.geometry.getAttribute('normal').array).toBe(source.normals); expect(source.normals![2]).toBe(-1);
    expect(object.geometry.getAttribute('color').array).toBe(source.colors); expect(source.colors![0]).toBe(1);
  });
  it('loads vertex-only PLY as points without creating stations', () => {
    const model = parseModelFile(bytes('ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 2 3\n'), 'points.ply');
    expect(model.meshes![0].points).toBe(true); expect(model.stations.size).toBe(0); expect(model.minZ).toBe(0); expect(model.maxZ).toBe(3);
    expect(importedMeshObject(model.meshes![0], new Vector3(), model)).toBeInstanceOf(Points);
  });
  it('triangulates PLY quad faces', () => {
    const buffer = bytes('ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n4 0 1 2 3\n');
    expect(parseModelFile(buffer, 'quad.ply').meshes![0].indices).toHaveLength(6);
  });
  it('rejects invalid coordinates, indices, missing vertices and truncated binary files', () => {
    const warning = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const buffer of [ply('NaN 0 0\n1 0 0\n0 1 0\n3 0 1 2'), ply('0 0 0\n1 0 0\n0 1 0\n3 0 1 9'), binaryPly(true).slice(0, -2), bytes('ply\nend_header\n')]) expect(() => parseModelFile(buffer, 'bad.ply')).toThrow('Cannot parse PLY');
      const truncated = new ArrayBuffer(84); new DataView(truncated).setUint32(80, 0xffffffff, true);
      expect(() => parseModelFile(truncated, 'bad.stl')).toThrow('Truncated STL');
    } finally { warning.mockRestore(); }
  });
  it('recognizes mesh extensions and uses their basenames for titles and exports', () => {
    for (const extension of ['STL', 'PLY']) {
      expect(modelFileFormat(`cave.${extension}`)).toBe(extension.toLowerCase());
      expect(displayProjectTitle(undefined, `cave.${extension}`)).toBe('cave'); expect(imageFilename(`cave.${extension}`)).toBe('cave.png');
    }
  });
});

const directory = fileURLToPath(new URL('../../loch.js.samples/', import.meta.url));
describe('provided sibling-folder mesh samples', () => {
  it.skipIf(!existsSync(directory)).each([
    ['test_mesh_20cm.stl', 599682, 199894, false], ['test_mesh_20cm.ply', 103301, 199894, false], ['test_point_cloud_20cm.ply', 162803, 0, true],
  ] as const)('loads %s at full detail', (filename, vertices, triangles, points) => {
    const buffer = readFileSync(`${directory}/${filename}`), model = parseModelFile(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), filename);
    const source = model.meshes![0]; expect(source.positions.length / 3).toBe(vertices); expect(source.points).toBe(points);
    if (!points) expect((source.indices?.length ?? source.positions.length / 3) / 3).toBe(triangles);
    else expect(source.normals).toHaveLength(vertices * 3);
    expect(model.maxZ).toBeGreaterThan(model.minZ);
  });
});
