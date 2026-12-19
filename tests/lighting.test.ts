import { describe, expect, it, vi } from 'vitest';
import { DirectionalLight, HemisphereLight, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { createHeadlight, createLantern, initializeLightControls, lightDirection, setLightDirection, setLightingMode, updateHeadlight, updateLantern } from '../src/lighting';

describe('headlight', () => {
  it('replaces directional/fill lighting only in headlight mode and restores their intensities', () => {
    const lights = { directional: new DirectionalLight(0xffffff, 2), fill: new HemisphereLight(0xffffff, 0x111111, 2.1), headlight: createHeadlight(), lantern: createLantern() };
    setLightingMode(lights, 'headlight');
    expect(lights.headlight.visible).toBe(true);
    expect(lights.lantern.visible).toBe(false);
    expect(lights.directional.visible).toBe(false);
    expect(lights.fill.visible).toBe(false);
    expect(lights.headlight.penumbra).toBe(1);
    expect(lights.headlight.decay).toBe(1);
    expect(lights.headlight.distance).toBe(0);
    for (const mode of ['static', 'follow'] as const) {
      setLightingMode(lights, mode);
      expect(lights.headlight.visible).toBe(false);
      expect(lights.lantern.visible).toBe(false);
      expect(lights.directional.visible).toBe(true);
      expect(lights.fill.visible).toBe(true);
      expect(lights.directional.intensity).toBe(2);
      expect(lights.fill.intensity).toBe(2.1);
    }
  });

  it.each([new PerspectiveCamera(45, 1), new OrthographicCamera(-10, 10, 10, -10)])('tracks the camera and adapts its cone to projection and zoom (%s)', camera => {
    const light = createHeadlight(), target = new Vector3(10, 20, 30);
    camera.up.set(0, 0, 1); camera.position.set(40, -30, 60); camera.lookAt(target);
    const position = camera.position.clone(), orientation = camera.quaternion.clone();
    updateHeadlight(light, camera, target);
    expect(light.position.distanceTo(position)).toBeLessThan(1e-8);
    expect(light.target.position.clone().sub(light.position).distanceTo(camera.getWorldDirection(new Vector3()))).toBeLessThan(1e-8);
    const angle = light.angle;
    camera.zoom = 2; camera.updateProjectionMatrix(); updateHeadlight(light, camera, target);
    expect(light.angle).toBeLessThan(angle);
    expect(camera.position.distanceTo(position)).toBe(0);
    expect(camera.quaternion.angleTo(orientation)).toBeLessThan(1e-7);
    camera.position.add(new Vector3(1, 2, 3)); camera.rotateY(.3);
    updateHeadlight(light, camera, target);
    expect(light.position.distanceTo(camera.position)).toBeLessThan(1e-8);
    expect(light.target.position.clone().sub(light.position).distanceTo(camera.getWorldDirection(new Vector3()))).toBeLessThan(1e-8);
  });
});

describe('lantern', () => {
  it.each([new PerspectiveCamera(45, 1), new OrthographicCamera(-10, 10, 10, -10)])('places a point light ahead of the camera in metres, independent of zoom (%s)', camera => {
    const lights = { directional: new DirectionalLight(), fill: new HemisphereLight(), headlight: createHeadlight(), lantern: createLantern() };
    setLightingMode(lights, 'lantern');
    expect(lights.lantern.isPointLight).toBe(true);
    expect(lights.lantern.decay).toBe(1);
    expect(lights.lantern.distance).toBe(0);
    expect(lights.lantern.intensity).toBe(lights.headlight.intensity);
    expect(lights.lantern.visible).toBe(true);
    expect([lights.directional, lights.fill, lights.headlight].every(light => !light.visible)).toBe(true);
    camera.up.set(0, 0, 1); camera.position.set(12, -30, 8); camera.lookAt(50, 20, -40);
    const position = camera.position.clone(), orientation = camera.quaternion.clone();
    for (const zoom of [1, 3]) for (const distance of [0, 2, 20]) {
      camera.zoom = zoom; camera.updateProjectionMatrix();
      updateLantern(lights.lantern, camera, distance);
      const expected = camera.position.clone().addScaledVector(camera.getWorldDirection(new Vector3()), distance);
      expect(lights.lantern.position.distanceTo(expected)).toBeLessThan(1e-8);
    }
    expect(camera.position.distanceTo(position)).toBe(0);
    expect(camera.quaternion.angleTo(orientation)).toBeLessThan(1e-7);
    camera.position.addScalar(4); camera.rotateY(.6);
    updateLantern(lights.lantern, camera, 10);
    expect(lights.lantern.position.distanceTo(camera.position.clone().addScaledVector(camera.getWorldDirection(new Vector3()), 10))).toBeLessThan(1e-8);
    setLightingMode(lights, 'headlight');
    expect(lights.lantern.visible).toBe(false); expect(lights.headlight.visible).toBe(true);
  });

  it('shows the relevant controls and preserves distance, per-mode falloff and directional angles when switching modes', () => {
    function control(value = '') {
      const element = Object.assign(new EventTarget(), { value, defaultValue: value, disabled: false, hidden: false, checked: false });
      return Object.defineProperty(element, 'valueAsNumber', { get: () => Number(element.value) });
    }
    const elements = Object.fromEntries(Object.entries({ 'light-mode': 'static', 'light-bearing': '27', 'light-clino': '53',
      'light-distance': '2', 'light-bearing-value': '', 'light-clino-value': '', 'light-distance-value': '', 'light-distance-control': '',
      'light-falloff': '1', 'light-falloff-value': '', 'light-falloff-control': '', 'light-automatic': '', 'light-automatic-control': '' })
      .map(([id, value]) => [`#${id}`, control(value)]));
    vi.stubGlobal('document', { querySelector: (id: string) => elements[id] });
    try {
      const lights = { directional: new DirectionalLight(), fill: new HemisphereLight(), headlight: createHeadlight(), lantern: createLantern() };
      const camera = new PerspectiveCamera(), changed = vi.fn();
      const geometry = vi.fn(() => []);
      const controls = initializeLightControls(lights, () => camera, () => new Vector3(), changed, geometry);
      const mode = elements['#light-mode'], distance = elements['#light-distance'];
      const select = (value: string) => { mode.value = value; mode.dispatchEvent(new Event('change')); };
      expect(elements['#light-distance-control'].hidden).toBe(true);
      expect(elements['#light-falloff-control'].hidden).toBe(true);
      expect(elements['#light-automatic-control'].hidden).toBe(true);
      expect(lights.headlight.intensity).toBe(10); expect(lights.lantern.intensity).toBe(10);
      select('follow'); expect(elements['#light-bearing'].value).toBe('0');
      select('lantern'); expect(elements['#light-distance-control'].hidden).toBe(false);
      expect(elements['#light-falloff-control'].hidden).toBe(false);
      expect(elements['#light-automatic-control'].hidden).toBe(false);
      const automatic = elements['#light-automatic'];
      expect(automatic.checked).toBe(false); expect(geometry).not.toHaveBeenCalled();
      automatic.checked = true; automatic.dispatchEvent(new Event('change'));
      expect(geometry).toHaveBeenCalledTimes(1);
      const falloff = elements['#light-falloff'];
      expect(falloff.value).toBe('1');
      falloff.value = '2.3'; falloff.dispatchEvent(new Event('input'));
      expect(lights.lantern.decay).toBe(2.3); expect(elements['#light-falloff-value'].value).toBe('2.3');
      expect(elements['#light-bearing'].disabled).toBe(true);
      distance.value = '12.5'; distance.dispatchEvent(new Event('input'));
      expect(elements['#light-distance-value'].value).toBe('12.5 m');
      expect(lights.lantern.position.z).toBeCloseTo(-12.5);
      camera.position.z = 8; controls.updateCamera(); expect(lights.lantern.position.z).toBeCloseTo(-4.5);
      select('static'); expect(elements['#light-bearing'].value).toBe('27'); expect(elements['#light-clino'].value).toBe('53');
      expect(elements['#light-bearing'].disabled).toBe(false);
      select('headlight'); expect(falloff.value).toBe('1'); expect(elements['#light-falloff-control'].hidden).toBe(false);
      expect(automatic.checked).toBe(false);
      falloff.value = '0'; falloff.dispatchEvent(new Event('input')); expect(lights.headlight.decay).toBe(0);
      select('lantern'); expect(distance.value).toBe('12.5'); expect(falloff.value).toBe('2.3');
      expect(automatic.checked).toBe(true);
      automatic.checked = false; automatic.dispatchEvent(new Event('change')); expect(lights.lantern.intensity).toBe(10);
      expect(lights.lantern.decay).toBe(2.3); expect(lights.headlight.decay).toBe(0);
      select('follow'); expect(elements['#light-bearing'].value).toBe('0'); expect(elements['#light-clino'].value).toBe('0');
      expect(elements['#light-falloff-control'].hidden).toBe(true);
      expect(elements['#light-automatic-control'].hidden).toBe(true);
      expect(changed).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('Z-up light direction', () => {
  it.each([PerspectiveCamera, OrthographicCamera])('follows camera position at zero offset and rotates offsets with the camera (%s)', CameraType => {
    const camera = new CameraType(), light = new DirectionalLight();
    camera.up.set(0, 0, 1);
    const target = new Vector3(15, -20, 35);
    for (const offset of [new Vector3(3, -4, 5), new Vector3(-5, 1, -2), new Vector3(0, -1e-6, 10)]) {
      camera.position.copy(target).add(offset); camera.lookAt(target);
      setLightDirection(light, 0, 0, camera, target);
      expect(light.position.distanceTo(camera.position)).toBeLessThan(1e-8);
      expect(light.target.position.distanceTo(target)).toBeLessThan(1e-8);
      setLightDirection(light, 90, 0, camera, target);
      const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      expect(light.position.clone().sub(target).normalize().distanceTo(right)).toBeLessThan(1e-8);
      setLightDirection(light, 0, 90, camera, target);
      const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
      expect(light.position.clone().sub(target).normalize().distanceTo(up)).toBeLessThan(1e-8);
      setLightDirection(light, 27, 53);
      expect(light.position.distanceTo(lightDirection(27, 53))).toBeLessThan(1e-8);
      expect(light.target.position.length()).toBe(0);
    }
  });

  it.each([
    [0, 0, 0, 1, 0], [90, 0, 1, 0, 0], [180, 0, 0, -1, 0], [270, 0, -1, 0, 0], [360, 0, 0, 1, 0],
    [37, 90, 0, 0, 1], [230, -90, 0, 0, -1],
  ])('uses bearing %s° and clino %s° as the direction the light comes from', (bearing, clino, x, y, z) => {
    const direction = lightDirection(bearing, clino);
    expect(direction.x).toBeCloseTo(x, 10);
    expect(direction.y).toBeCloseTo(y, 10);
    expect(direction.z).toBeCloseTo(z, 10);
    expect(direction.length()).toBeCloseTo(1, 10);
  });
});
