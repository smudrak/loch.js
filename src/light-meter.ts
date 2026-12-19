import { Camera, Frustum, MathUtils, Matrix4, Mesh, Object3D, PointLight, Points, Sphere, SpotLight, Vector3 } from 'three';

const SAMPLE_LIMIT = 512;

/** Estimate incident light from visible geometry without raycasting or scanning whole meshes.
 * Roots may be hidden full-detail batches whose point previews are currently displayed.
 */
export function estimateLightIntensity(light: PointLight | SpotLight, camera: Camera, roots: Object3D[]): number | undefined {
  camera.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const sphere = new Sphere(), position = new Vector3(), projected = new Vector3();
  const candidates: (Mesh | Points)[] = [];
  let total = 0;
  function visit(object: Object3D) {
    if (object instanceof Mesh || object instanceof Points) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const attribute = object.geometry.getAttribute('position');
      if (attribute?.count && materials.some(material => material.visible && material.opacity > 0)) {
        object.updateWorldMatrix(true, false);
        // Existing bounds only: computing missing bounds would scan every vertex.
        const bounds = object.geometry.boundingSphere;
        if (!bounds || frustum.intersectsSphere(sphere.copy(bounds).applyMatrix4(object.matrixWorld))) {
          candidates.push(object); total += attribute.count;
        }
      }
    }
    for (const child of object.children) if (child.visible) visit(child);
  }
  for (const root of roots) visit(root);
  const samples = Math.min(SAMPLE_LIMIT, total), attenuation: number[] = [];
  const direction = light instanceof SpotLight ? light.target.getWorldPosition(new Vector3()).sub(light.position).normalize() : undefined;
  let first = 0, index = 0;
  for (let sample = 0; sample < samples; sample++) {
    const vertex = Math.floor((sample + .5) * total / samples);
    while (index < candidates.length && vertex >= first + candidates[index].geometry.getAttribute('position').count) {
      first += candidates[index++].geometry.getAttribute('position').count;
    }
    const object = candidates[index], attribute = object.geometry.getAttribute('position');
    position.fromBufferAttribute(attribute, vertex - first).applyMatrix4(object.matrixWorld);
    projected.copy(position).project(camera);
    if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || projected.z < -1 || projected.z > 1) continue;
    position.sub(light.position);
    const distance = position.length();
    let cone = 1;
    if (direction && light instanceof SpotLight) {
      const cosine = distance > 0 ? position.dot(direction) / distance : 1;
      cone = MathUtils.smoothstep(cosine, Math.cos(light.angle), Math.cos(light.angle * (1 - light.penumbra)));
    }
    const value = cone / Math.max(distance ** light.decay, .01);
    if (Number.isFinite(value) && value > 1e-12) attenuation.push(value);
  }
  if (!attenuation.length) return undefined;
  // Bias toward brighter samples so nearby walls do not wash out to light distant ones.
  attenuation.sort((a, b) => a - b);
  return MathUtils.clamp(2 / attenuation[Math.floor((attenuation.length - 1) * .75)], .01, 1e6);
}
