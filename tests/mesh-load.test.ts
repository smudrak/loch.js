import { describe, expect, it } from 'vitest';
import { PointsMaterial, Vector3 } from 'three';
import { loadMeshModel, meshTransferBuffers, prepareMeshModel, type MeshProgress } from '../src/mesh-load';
import { parseMeshFile } from '../src/mesh-import';
import { importedMeshObject } from '../src/mesh-scene';

const ply = (normal = false, points = false) => new TextEncoder().encode(`ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\n${normal ? 'property float nx\nproperty float ny\nproperty float nz\n' : ''}${points ? '' : 'element face 1\nproperty list uchar int vertex_indices\n'}end_header\n10 20 30${normal ? ' 0 0 -2' : ''}\n12 20 30${normal ? ' 0 0 -2' : ''}\n10 22 30${normal ? ' 0 0 -2' : ''}\n${points ? '' : '3 0 1 2\n'}`).buffer;

describe('mesh loading progress and worker geometry', () => {
  it('reports real byte progress over multiple bounded reads, followed by parsing and preparation', async () => {
    const bytes = new Uint8Array(8 * 1024 * 1024 + 134), data = new DataView(bytes.buffer);
    data.setUint32(80, 1, true);
    [0, 0, 0, 10, 20, 30, 12, 20, 30, 10, 22, 30].forEach((value, i) => data.setFloat32(84 + i * 4, value, true));
    const progress: MeshProgress[] = [], model = await loadMeshModel(new Blob([bytes]), 'stl', value => progress.push(value));
    const reading = progress.filter(value => value.phase === 'Reading file').map(value => value.fraction);
    expect(reading[0]).toBe(0); expect(reading.at(-1)).toBe(1); expect(reading.slice(1, -1).every(value => value! > 0 && value! < 1)).toBe(true);
    expect(reading).toHaveLength(4);
    expect(progress).toContainEqual({ phase: 'Parsing STL', fraction: null });
    expect(progress).toContainEqual({ phase: 'Calculating mesh normals', fraction: null });
    expect(progress.at(-1)).toEqual({ phase: 'Preparing geometry', fraction: 1 });
    expect(model.meshes![0].positions[0]).toBe(-1); expect(model.meshes![0].positionOrigin).toEqual([11, 21, 30]);
  });
  it('prepares normals and bounds without changing the model world coordinates', () => {
    const original = parseMeshFile(ply(), 'ply'), prepared = prepareMeshModel(original, () => {}), mesh = prepared.meshes![0];
    expect(original.meshes![0].positions[0]).toBe(10); expect(mesh.positions[0]).toBe(-1); expect(mesh.normals![2]).toBe(1);
    expect(mesh.min).toEqual([10, 20, 30]); expect(mesh.max).toEqual([12, 22, 30]); expect(mesh.boundingSphere!.radius).toBeCloseTo(Math.sqrt(2));
    const object = importedMeshObject(mesh, new Vector3(...mesh.positionOrigin!), prepared);
    expect(object.geometry.getAttribute('position').array).toBe(mesh.positions);
    expect(object.geometry.getAttribute('normal').array).toBe(mesh.normals);
    expect(object.geometry.boundingSphere!.radius).toBe(mesh.boundingSphere!.radius);
  });
  it('retains supplied normals and transfers each buffer once', () => {
    const source = parseMeshFile(ply(true), 'ply'), model = prepareMeshModel(source, () => {}), mesh = model.meshes![0];
    expect(mesh.normals).toBe(source.meshes![0].normals); expect(mesh.normals![2]).toBe(-2);
    mesh.colors = mesh.normals;
    const transfer = meshTransferBuffers(model); expect(transfer).toHaveLength(3);
    const received = structuredClone(model, { transfer });
    expect(mesh.positions.byteLength).toBe(0); expect(received.meshes![0].positions).toHaveLength(9);
    expect(received.meshes![0].normals![2]).toBe(-2);
  });
  it('preserves unlit point rendering when the file has no normals', () => {
    const model = prepareMeshModel(parseMeshFile(ply(false, true), 'ply'), () => {}), mesh = model.meshes![0];
    expect(mesh.unlitPoints).toBe(true); expect(mesh.normals![2]).toBe(1);
    expect(importedMeshObject(mesh, new Vector3(...mesh.positionOrigin!), model).material).toBeInstanceOf(PointsMaterial);
  });
  it('rejects short reads and malformed files rather than reporting completion', async () => {
    const short = { size: 134, slice: () => new Blob(['short']) } as unknown as Blob;
    await expect(loadMeshModel(short, 'stl', () => {})).rejects.toThrow('Incomplete mesh file read');
    const progress: MeshProgress[] = [];
    await expect(loadMeshModel(new Blob(['bad file']), 'ply', value => progress.push(value))).rejects.toThrow('Cannot parse PLY');
    expect(progress.at(-1)).toEqual({ phase: 'Parsing PLY', fraction: null });
  });
});
