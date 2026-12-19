import { describe, expect, it, vi } from 'vitest';
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Points, PointsMaterial, SpotLight, Vector3 } from 'three';
import { createHeadlight, createLantern, updateHeadlight, updateLantern } from '../src/lighting';
import { estimateLightIntensity } from '../src/light-meter';

function wall(z: number) {
  const mesh = new Mesh(new PlaneGeometry(.5, .5), new MeshStandardMaterial()); mesh.position.z = z; return mesh;
}

describe('automatic local light intensity', () => {
  it.each([new PerspectiveCamera(60, 1, .01, 1000), new OrthographicCamera(-1, 1, 1, -1, .01, 1000)])('dims nearby walls and brightens distant walls for either light (%s)', camera => {
    for (const light of [createHeadlight(), createLantern()]) {
      if (light instanceof SpotLight) updateHeadlight(light, camera, new Vector3(0, 0, -1));
      else updateLantern(light, camera, 0);
      const near = estimateLightIntensity(light, camera, [wall(-1)])!;
      const far = estimateLightIntensity(light, camera, [wall(-20)])!;
      expect(near).toBeLessThan(10); expect(far).toBeGreaterThan(10);
      light.decay = 2;
      expect(estimateLightIntensity(light, camera, [wall(-20)])!).toBeGreaterThan(far);
      expect(light.intensity).toBe(10); // Metering leaves application of the result to the controls.
    }
  });

  it('ignores off-screen geometry, hidden children and transparent materials', () => {
    const camera = new PerspectiveCamera(60, 1, .01, 1000), light = createLantern(), visible = wall(-4);
    const offscreen = wall(-1); offscreen.position.x = 100;
    const behind = wall(1), transparent = wall(-1); transparent.material.opacity = 0;
    const group = new Group(), hidden = wall(-1); hidden.visible = false; group.add(hidden);
    const value = estimateLightIntensity(light, camera, [visible]);
    expect(estimateLightIntensity(light, camera, [visible, offscreen, behind, transparent, group])).toBeCloseTo(value!, 3);
    expect(estimateLightIntensity(light, camera, [])).toBeUndefined();
    expect(estimateLightIntensity(light, camera, [offscreen, behind])).toBeUndefined();
  });

  it('responds to lantern movement and the headlight cone', () => {
    const camera = new PerspectiveCamera(100, 1, .01, 1000), geometry = wall(-10), lantern = createLantern();
    updateLantern(lantern, camera, 0); const atCamera = estimateLightIntensity(lantern, camera, [geometry])!;
    updateLantern(lantern, camera, 8); expect(estimateLightIntensity(lantern, camera, [geometry])!).toBeLessThan(atCamera);
    const headlight = createHeadlight(); updateHeadlight(headlight, camera, geometry.position);
    geometry.position.x = 5;
    expect(estimateLightIntensity(headlight, camera, [geometry])!).toBeGreaterThan(estimateLightIntensity(lantern, camera, [geometry])!);
    headlight.angle = .1; expect(estimateLightIntensity(headlight, camera, [geometry])).toBeUndefined();
  });

  it('bounds vertex reads on large point clouds without computing missing geometry bounds', () => {
    const positions = new Float32Array(300000);
    for (let i = 2; i < positions.length; i += 3) positions[i] = -10;
    const attribute = new BufferAttribute(positions, 3), read = vi.spyOn(attribute, 'getX');
    const geometry = new BufferGeometry().setAttribute('position', attribute), bounds = vi.spyOn(geometry, 'computeBoundingSphere');
    const points = new Points(geometry, new PointsMaterial()); points.visible = false;
    expect(estimateLightIntensity(createLantern(), new PerspectiveCamera(60, 1, .01, 1000), [points])).toBeCloseTo(20);
    expect(read).toHaveBeenCalledTimes(512); expect(bounds).not.toHaveBeenCalled();
  });
});
