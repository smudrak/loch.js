import { Camera, DirectionalLight, HemisphereLight, MathUtils, OrthographicCamera, PerspectiveCamera, PointLight, SpotLight, Vector3 } from 'three';
import type { Object3D } from 'three';
import { estimateLightIntensity } from './light-meter';

export type LightingMode = 'static' | 'follow' | 'headlight' | 'lantern';
export type SceneLights = { directional: DirectionalLight; fill: HemisphereLight; headlight: SpotLight; lantern: PointLight };

// Fixed source intensity; the falloff control adjusts distance attenuation separately.
const LOCAL_LIGHT_INTENSITY = 10;
const DEFAULT_FALLOFF = 1;

export function createHeadlight() {
  // A fully soft cone with adjustable distance attenuation and no artificial cutoff.
  const light = new SpotLight(0xffffff, LOCAL_LIGHT_INTENSITY, 0, Math.PI / 4, 1, DEFAULT_FALLOFF);
  light.visible = false;
  return light;
}

export function setLightingMode(lights: SceneLights, mode: LightingMode) {
  lights.directional.visible = lights.fill.visible = mode === 'static' || mode === 'follow';
  lights.headlight.visible = mode === 'headlight';
  lights.lantern.visible = mode === 'lantern';
}

export function createLantern() {
  // Match the headlight's intensity and falloff, shining in all directions.
  const light = new PointLight(0xffffff, LOCAL_LIGHT_INTENSITY, 0, DEFAULT_FALLOFF);
  light.visible = false;
  return light;
}

export function updateLantern(light: PointLight, camera: Camera, distance: number) {
  camera.getWorldPosition(light.position);
  light.position.addScaledVector(camera.getWorldDirection(new Vector3()), MathUtils.clamp(distance, 0, 20));
}

export function updateHeadlight(light: SpotLight, camera: Camera, target: Vector3) {
  camera.getWorldPosition(light.position);
  light.target.position.copy(light.position).add(camera.getWorldDirection(new Vector3()));
  let halfDiagonal = Math.tan(Math.PI / 8);
  if (camera instanceof PerspectiveCamera) {
    halfDiagonal = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2) * Math.hypot(1, camera.aspect);
  } else if (camera instanceof OrthographicCamera) {
    halfDiagonal = Math.hypot(camera.right - camera.left, camera.top - camera.bottom)
      / (2 * camera.zoom * Math.max(light.position.distanceTo(target), .001));
  }
  light.angle = MathUtils.clamp(Math.atan(halfDiagonal), .001, Math.PI / 2 - .001);
}

/** Bearing is clockwise from north (+Y); positive clino is above the XY plane. */
export function lightDirection(bearing: number, clino: number) {
  const azimuth = MathUtils.degToRad(bearing), elevation = MathUtils.degToRad(clino);
  const horizontal = Math.cos(elevation);
  return new Vector3(Math.sin(azimuth) * horizontal, Math.cos(azimuth) * horizontal, Math.sin(elevation));
}

export function setLightDirection(light: DirectionalLight, bearing: number, clino: number, camera?: Camera, target = new Vector3()) {
  const direction = lightDirection(bearing, clino);
  if (camera) {
    // Camera-local +Z points toward the viewer, +X right, and +Y up.
    direction.set(direction.x, direction.z, direction.y).applyQuaternion(camera.quaternion);
    light.target.position.copy(target);
    light.position.copy(target).addScaledVector(direction, camera.position.distanceTo(target));
  } else {
    light.target.position.set(0, 0, 0);
    light.position.copy(direction);
  }
}

export function initializeLightControls(lights: SceneLights, getCamera: () => Camera, getTarget: () => Vector3, onChange: () => void, getGeometry: () => Object3D[] = () => []) {
  const bearing = document.querySelector<HTMLInputElement>('#light-bearing')!;
  const clino = document.querySelector<HTMLInputElement>('#light-clino')!;
  const bearingValue = document.querySelector<HTMLOutputElement>('#light-bearing-value')!;
  const clinoValue = document.querySelector<HTMLOutputElement>('#light-clino-value')!;
  const mode = document.querySelector<HTMLSelectElement>('#light-mode')!;
  const distance = document.querySelector<HTMLInputElement>('#light-distance')!;
  const distanceValue = document.querySelector<HTMLOutputElement>('#light-distance-value')!;
  const distanceControl = document.querySelector<HTMLElement>('#light-distance-control')!;
  const falloff = document.querySelector<HTMLInputElement>('#light-falloff')!;
  const falloffValue = document.querySelector<HTMLOutputElement>('#light-falloff-value')!;
  const falloffControl = document.querySelector<HTMLElement>('#light-falloff-control')!;
  const automatic = document.querySelector<HTMLInputElement>('#light-automatic')!;
  const automaticControl = document.querySelector<HTMLElement>('#light-automatic-control')!;
  mode.value = 'static';
  bearing.value = bearing.defaultValue; clino.value = clino.defaultValue;
  distance.value = distance.defaultValue;
  falloff.value = falloff.defaultValue;
  const falloffs = { headlight: falloff.valueAsNumber, lantern: falloff.valueAsNumber };
  automatic.checked = false;
  const automaticModes = { headlight: false, lantern: false };
  const angles = {
    static: { bearing: bearing.valueAsNumber, clino: clino.valueAsNumber },
    follow: { bearing: 0, clino: 0 },
  };
  function updateDirection() {
    if (mode.value === 'headlight') updateHeadlight(lights.headlight, getCamera(), getTarget());
    else if (mode.value === 'lantern') updateLantern(lights.lantern, getCamera(), distance.valueAsNumber);
    else setLightDirection(lights.directional, bearing.valueAsNumber, clino.valueAsNumber, mode.value === 'follow' ? getCamera() : undefined, getTarget());
    if (mode.value === 'headlight' || mode.value === 'lantern') {
      const light = lights[mode.value];
      light.intensity = automaticModes[mode.value]
        ? estimateLightIntensity(light, getCamera(), getGeometry()) ?? LOCAL_LIGHT_INTENSITY : LOCAL_LIGHT_INTENSITY;
    }
  }
  function update() {
    const azimuth = bearing.valueAsNumber, elevation = clino.valueAsNumber;
    const directional = mode.value === 'static' || mode.value === 'follow';
    if (directional) angles[mode.value as 'static' | 'follow'] = { bearing: azimuth, clino: elevation };
    bearingValue.value = `${azimuth}°`; clinoValue.value = `${elevation}°`;
    bearing.disabled = clino.disabled = !directional;
    distanceControl.hidden = mode.value !== 'lantern';
    distanceValue.value = `${distance.valueAsNumber} m`;
    falloffControl.hidden = directional;
    automaticControl.hidden = directional;
    if (mode.value === 'headlight' || mode.value === 'lantern') {
      automaticModes[mode.value] = automatic.checked;
      falloffs[mode.value] = falloff.valueAsNumber;
    }
    falloffValue.value = String(falloff.valueAsNumber);
    lights.headlight.decay = falloffs.headlight;
    lights.lantern.decay = falloffs.lantern;
    setLightingMode(lights, mode.value as LightingMode);
    bearing.title = mode.value === 'follow'
      ? 'Offset from camera: 0° toward camera, 90° right, 180° behind, 270° left'
      : 'Light from: 0° north, 90° east, 180° south, 270° west';
    clino.title = mode.value === 'follow' ? 'Offset from camera: −90° below to +90° above' : 'Light from: −90° below, 0° horizontal, +90° above';
    updateDirection();
    onChange();
  }
  bearing.addEventListener('input', update); clino.addEventListener('input', update);
  distance.addEventListener('input', update);
  falloff.addEventListener('input', update);
  automatic.addEventListener('change', update);
  mode.addEventListener('change', () => {
    if (mode.value === 'static' || mode.value === 'follow') {
      const saved = angles[mode.value as 'static' | 'follow'];
      bearing.value = String(saved.bearing); clino.value = String(saved.clino);
    } else if (mode.value === 'headlight' || mode.value === 'lantern') {
      falloff.value = String(falloffs[mode.value]);
      automatic.checked = automaticModes[mode.value];
    }
    update();
  });
  update();
  return { updateCamera() { if (mode.value !== 'static') updateDirection(); } };
}
