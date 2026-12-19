import * as THREE from 'three';
import type { MeshData, Model } from './lox';
import { wallMaterial } from './wall-material';
import { wallPointMaterial } from './large-scene';

/** Retain typed geometry and source normals rather than allocating per-face JS objects. */
export function importedMeshObject(source: MeshData, origin: THREE.Vector3, range: Pick<Model, 'minZ' | 'maxZ'>) {
  const geometry = new THREE.BufferGeometry();
  const offset = source.positionOrigin ? new THREE.Vector3(...source.positionOrigin).sub(origin) : origin.clone().negate();
  const positioned = offset.lengthSq() === 0 && Boolean(source.positionOrigin);
  geometry.setAttribute('position', new THREE.BufferAttribute(positioned ? source.positions : source.positions.slice(), 3));
  if (!positioned) geometry.translate(offset.x, offset.y, offset.z);
  if (source.boundingSphere) geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...source.boundingSphere.center).add(offset), source.boundingSphere.radius);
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
    const material = hasNormals && !source.unlitPoints ? wallPointMaterial(altitude, Boolean(source.colors))
      : wallMaterial(new THREE.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: Boolean(source.colors) }), altitude, true);
    return new THREE.Points(geometry, material);
  }
  return new THREE.Mesh(geometry, wallMaterial(new THREE.MeshStandardMaterial({ vertexColors: Boolean(source.colors), side: THREE.DoubleSide, roughness: .85, metalness: 0 }), altitude));
}

/** Adapt imported meshes/points to the shared shader/upload/render preparation. */
export class ImportedMeshScene {
  private objects: (THREE.Mesh | THREE.Points)[];
  constructor(group: THREE.Group) { this.objects = group.children.filter((object): object is THREE.Mesh | THREE.Points => object instanceof THREE.Mesh || object instanceof THREE.Points); }
  geometryBatches() { return this.objects; }
  hide() { for (const object of this.objects) object.visible = false; }
  uploadObjects() { this.hide(); return this.objects; }
  update() { for (const object of this.objects) object.visible = true; }
}
