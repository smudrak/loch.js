import * as THREE from 'three';
import { initializeAbout } from './about';
import { createCameraControls, focusModelPoint, resizeCamera, setCameraView, setPerspective, setTiltLocked, type ViewCamera } from './camera';
import { exceptionMessage, showLoadError, type LoadContext } from './errors';
import { parseLox, type Model, type Point } from './lox';
import { initializeMenus } from './menus';
import { createHeadlight, createLantern, initializeLightControls } from './lighting';
import { WalkerControls } from './walker';
import { pickModelPoint, pickingLineThreshold } from './model-picking';
import { initializeFocusGesture } from './focus-gesture';
import { applyWallOpacity, loadWallTexture, setTexturedWalls, wallMaterial } from './wall-material';
import type { GeometryBatch, LargeModel, LoadProgress } from './large-lox';
import { largeWallMaterial, LargeScene } from './large-scene';
import { ProgressiveView } from './progressive-view';
import { WallPreparation } from './wall-preparation';
import { setStatusProgress, setStatusText } from './status';
import { surfacePoint, type Surface } from './lox-surface';
import { SurfaceScene, initializeSurfaceControls } from './surface';
import { CentrelineScene, initializeCentrelineControls } from './centreline';
import { initializeIndicators } from './indicators';
import { displayProjectTitle } from './lox-title';
import { initializeAutorotateControls } from './autorotate';
import { modelFileFormat, parseModelFile } from './model-file';
import { canvasPng, composeImage, initializeSaveFile } from './save-image';
import { AnimationWakeLock } from './screen-wake-lock';
import { initializeImageSizeDialog } from './image-size';
import { imageCamera, renderImage } from './render-image';
import { applyImageBackground, setSceneBackground } from './image-print-theme';
import { initializePresentation } from './presentation-ui';
import { capturePresentationCamera, presentationCamera, type PresentationPose } from './presentation-timeline';
import { applySceneSettings, snapshotPresentationControls } from './presentation-scene';
import { PresentationGuides } from './presentation-guides';
import { readPresentationXml } from './presentation-file';
import { importedMeshObject, ImportedMeshScene } from './mesh-scene';
import type { MeshProgress } from './mesh-load';
import { fileForWorker, type ReadableFile } from './file-source';
import { initializeNativeOpen } from './native-open';
import { fetchUrlFile, fileUrl, VIEWER_URL } from './url-file';
import { initializeUrlCommands } from './url-ui';
import './style.css';

initializeAbout();

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const status = document.querySelector<HTMLElement>('#status')!;
const legend = document.querySelector<HTMLElement>('#legend')!;
const projectTitle = document.querySelector<HTMLElement>('#project-title')!;
const detail = document.querySelector<HTMLSelectElement>('#detail')!;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x000000);
let camera: ViewCamera = new THREE.PerspectiveCamera(45, 1, .01, 1e9);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const controls = createCameraControls(camera, canvas);
const fillLight = new THREE.HemisphereLight(0xcfe9ff, 0x213847, 2.1); scene.add(fillLight);
const light = new THREE.DirectionalLight(0xffffff, 2); scene.add(light, light.target);
const headlight = createHeadlight(); scene.add(headlight, headlight.target);
const lantern = createLantern(); scene.add(lantern);
const walls = new THREE.Group(), lines = new THREE.Group(); scene.add(walls, lines);
const surfaceGroup = new THREE.Group(); scene.add(surfaceGroup);
const presentationGuides = new PresentationGuides(); scene.add(presentationGuides.group);
const boundingBox = new THREE.Box3Helper(new THREE.Box3(), 0xff0000);
boundingBox.visible = false;
scene.add(boundingBox);
let activeBox = new THREE.Box3();
const activeOrigin = new THREE.Vector3();
let imageName = 'Sample cave';
let loadId = 0;
let openRequest = 0;
let urlAbort: AbortController | undefined;
let pendingSourceUrl: string | undefined;
let largeWorker: Worker | undefined;
let loadingLargeWalls = false;
let largeScene: LargeScene | undefined;
let largeModel: { name: string; model: LargeModel; file: ReadableFile } | undefined;
let sceneDirty = true;
let viewRefined = false;
let loadingError = false;
let lastViewChange = performance.now();
let progressiveView: ProgressiveView | undefined;
let preparationPending = false;
let preparation: WallPreparation | undefined;
let meshLoad: { file: ReadableFile; worker?: Worker; scene?: ImportedMeshScene; preparation?: WallPreparation; summary?: string; phase: string } | undefined;
let collapseAfterRender = false;
function showMeshProgress(progress: MeshProgress) {
  if (!meshLoad) return;
  meshLoad.phase = progress.phase;
  setStatusText(status, `${meshLoad.file.name} · ${progress.phase}${progress.fraction === null ? '…' : ` · ${Math.round(progress.fraction * 100)}%`}`);
  setStatusProgress(status, progress.fraction);
}
function stopMeshLoad() {
  meshLoad?.worker?.terminate(); meshLoad?.preparation?.dispose(); meshLoad?.scene?.update(); meshLoad = undefined;
}
function reportPreparation() {
  if (!largeModel) return;
  const phase = preparation?.phase ?? 'Preparing geometry';
  const progress = preparation ? preparation.progress : 0;
  setStatusText(status, `${largeModel.name} · ${phase}${progress === null ? '…' : ` · ${Math.round(progress * 100)}%`}`);
  setStatusProgress(status, progress);
}
function invalidateView() {
  sceneDirty = true; viewRefined = false; lastViewChange = performance.now();
  progressiveView?.dispose(); progressiveView = undefined;
  preparation?.dispose(); preparation = undefined;
  if (meshLoad) {
    meshLoad.preparation?.dispose(); meshLoad.preparation = undefined;
    return;
  }
  if (!largeWorker && !loadingError) {
    if (preparationPending && largeModel && walls.visible) reportPreparation();
    else { setStatusProgress(status); updateLargeStatus(); }
  }
}
function reportLoadError(error: unknown, context: LoadContext) {
  stopMeshLoad();
  loadingError = true; preparationPending = false;
  collapseAfterRender = false;
  preparation?.dispose(); preparation = undefined;
  showLoadError(status, error, context);
}
const lighting = initializeLightControls({ directional: light, fill: fillLight, headlight, lantern }, () => camera, () => controls.target, invalidateView);
const surfaceScene = new SurfaceScene(surfaceGroup, invalidateView, error => reportLoadError(error, {
  phase: 'Loading surface image', ...(largeModel ? { file: largeModel.file } : { source: 'LOX surface image' }),
}));
initializeSurfaceControls(surfaceScene);
const centreline = new CentrelineScene(lines, invalidateView, document.querySelector<HTMLCanvasElement>('#station-labels')!);
initializeCentrelineControls(centreline);
const backgroundCheckbox = document.querySelector<HTMLInputElement>('#white-background')!;
backgroundCheckbox.checked = false;
function updateSceneBackground() {
  setSceneBackground(scene, lines, backgroundCheckbox.checked, centreline.options.color === 'default');
  canvas.parentElement!.classList.toggle('image-white-background', backgroundCheckbox.checked);
}
backgroundCheckbox.addEventListener('change', () => { updateSceneBackground(); invalidateView(); });
const indicators = initializeIndicators(canvas, () => camera, () => controls.target);
const autorotate = initializeAutorotateControls(controls);
const walker = new WalkerControls(controls, canvas);
const walkerCheckbox = document.querySelector<HTMLInputElement>('#walker')!;
const walkerButton = document.querySelector<HTMLButtonElement>('#walker-toggle')!;
walkerCheckbox.checked = false;
function setWalker(enabled: boolean) {
  walker.enabled = enabled; walkerCheckbox.checked = enabled;
  walkerButton.setAttribute('aria-pressed', String(enabled));
  walkerButton.title = enabled ? 'Disable Walker mode' : 'Enable Walker mode';
}
walkerCheckbox.addEventListener('change', () => setWalker(walkerCheckbox.checked));
walkerButton.addEventListener('click', () => setWalker(!walker.enabled));
initializeFocusGesture(canvas, (x, y) => {
  if (largeWorker || meshLoad || loadingError) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const pointer = new THREE.Vector2((x - rect.left) / rect.width * 2 - 1,
    1 - (y - rect.top) / rect.height * 2);
  const point = pickModelPoint(camera, pointer, { walls, centreline: lines, surface: surfaceGroup,
    fullDetailWalls: largeScene?.geometryBatches() }, pickingLineThreshold(camera, controls.target, rect.height));
  if (!point) return;
  focusModelPoint(camera, controls, point, walker.enabled);
  invalidateView();
});
controls.addEventListener('change', invalidateView);
canvas.addEventListener('webglcontextrestored', invalidateView);
const lockTilt = document.querySelector<HTMLInputElement>('#lock-tilt')!;
// Start unlocked even when the browser restores previous checkbox values.
lockTilt.checked = false;
lockTilt.addEventListener('change', () => setTiltLocked(controls, lockTilt.checked));
const perspective = document.querySelector<HTMLInputElement>('#perspective')!;
perspective.checked = true;
perspective.addEventListener('change', () => {
  camera = setPerspective(camera, controls, perspective.checked);
  invalidateView();
});
const wallsCulling = document.querySelector<HTMLInputElement>('#walls-culling')!;
wallsCulling.checked = false;
function applyWallCulling() {
  const side = wallsCulling.checked ? THREE.FrontSide : THREE.DoubleSide;
  const materials = new Set<THREE.Material>();
  for (const child of walls.children) if (child instanceof THREE.Mesh || child instanceof THREE.Points) {
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material);
  }
  for (const material of materials) {
    if (material.side !== side) { material.side = side; material.needsUpdate = true; }
    if (material instanceof THREE.ShaderMaterial && material.uniforms.cullBackFaces) material.uniforms.cullBackFaces.value = wallsCulling.checked;
  }
  largeScene?.setCulling(wallsCulling.checked);
}
wallsCulling.addEventListener('change', () => { applyWallCulling(); invalidateView(); });
const wallsTransparency = document.querySelector<HTMLInputElement>('#walls-transparency')!;
const wallsOpacity = document.querySelector<HTMLInputElement>('#walls-opacity')!;
wallsTransparency.checked = false; wallsOpacity.value = '50';
function applyWallAppearance() {
  const materials = new Set<THREE.Material>();
  for (const child of walls.children) if (child instanceof THREE.Mesh || child instanceof THREE.Points) {
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material);
  }
  for (const material of materials) applyWallOpacity(material, wallsTransparency.checked, Number(wallsOpacity.value) / 100);
  largeScene?.setAppearance(wallsTransparency.checked, Number(wallsOpacity.value) / 100);
}
function updateWallAppearance() {
  document.querySelector<HTMLElement>('#walls-opacity-control')!.hidden = !wallsTransparency.checked;
  wallsOpacity.disabled = !wallsTransparency.checked;
  document.querySelector<HTMLOutputElement>('#walls-opacity-value')!.value = `${wallsOpacity.value}%`;
  applyWallAppearance(); invalidateView();
}
wallsTransparency.addEventListener('change', updateWallAppearance);
wallsOpacity.addEventListener('input', updateWallAppearance);
updateWallAppearance();
const texturedWalls = document.querySelector<HTMLInputElement>('#textured-walls')!;
texturedWalls.checked = false;
texturedWalls.addEventListener('change', () => {
  setTexturedWalls(texturedWalls.checked);
  if (texturedWalls.checked) void loadWallTexture().then(invalidateView).catch(error => {
    reportLoadError(error, { phase: 'Loading wall texture', source: 'limestone wall texture' });
  });
  invalidateView();
});
const menus = initializeMenus(view => {
  setCameraView(camera, controls, activeBox, view);
  lockTilt.checked = controls.minPolarAngle === controls.maxPolarAngle;
}, error => {
  loadingError = true; setStatusProgress(status);
  setStatusText(status, `Cannot change full screen: ${exceptionMessage(error)}`);
});
let exportRendering = false;
const presentation = initializePresentation({
  capture: () => capturePresentationCamera(camera, controls.target, activeOrigin), walker: () => walker.enabled,
  canPlay: () => !activeBox.isEmpty() && !largeWorker && !meshLoad && !loadingLargeWalls && !preparationPending && !exportRendering,
  apply(pose: PresentationPose) {
    camera = presentationCamera(pose, activeOrigin, canvas.clientWidth / canvas.clientHeight, camera);
    controls.object = camera; controls.target.set(...pose.center).sub(activeOrigin);
    if (walker.enabled !== pose.walker) setWalker(pose.walker);
    perspective.checked = camera instanceof THREE.PerspectiveCamera;
    if (!presentation.player.playing) {
      controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI; controls.update(); setTiltLocked(controls, lockTilt.checked);
    }
    invalidateView();
  },
  playing(active) {
    if (active) {
      const checkbox = document.querySelector<HTMLInputElement>('#autorotate')!;
      if (checkbox.checked) { checkbox.checked = false; checkbox.dispatchEvent(new Event('change')); }
      controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI;
    } else { controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI; controls.update(); setTiltLocked(controls, lockTilt.checked); }
    autorotate.resetTime();
  },
  error(error, file) { menus.expand(); showLoadError(status, error, { phase: 'Reading animation', ...(file ? { file } : { source: 'Animation' }) }); },
});
autorotate.setPlayback({
  available: () => presentation.timeline().views.length > 0,
  playing: () => presentation.player.playing,
  ready: () => !document.querySelector<HTMLInputElement>('#play-presentation')!.disabled,
  toggle: () => presentation.toggle(),
});
controls.addEventListener('start', () => presentation.player.stop());
canvas.addEventListener('wheel', () => presentation.player.stop(), { passive: true });
document.querySelector('#menus')!.addEventListener('change', event => {
  if (event.isTrusted && (event.target as HTMLElement).id !== 'play-presentation') presentation.player.stop();
});
document.querySelector('#menus')!.addEventListener('click', event => {
  if ((event.target as HTMLElement).closest('[data-view]')) presentation.player.stop();
});
const saveImageButton = document.querySelector<HTMLButtonElement>('#save-image')!;
const saveAnimationButton = document.querySelector<HTMLButtonElement>('#save-animation')!;
// Apply the collapsed viewport before the dialog reads the default export size.
for (const button of [saveImageButton, saveAnimationButton]) button.addEventListener('click', () => resize());
const imageSize = initializeImageSizeDialog(saveImageButton, () => ({ width: canvas.width, height: canvas.height }),
  Math.min(16384, renderer.capabilities.maxTextureSize, renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE)), saveAnimationButton, () => backgroundCheckbox.checked, () => ({ views: presentation.timeline().views.length, duration: presentation.timeline().duration }));
const imageExport = initializeSaveFile(imageSize.save, async () => {
  const size = imageSize.size(), originalCamera = camera, whiteBackground = imageSize.whiteBackground(), signal = imageSize.signal();
  const scale = imageSize.overlayScale() * size.height / canvas.clientHeight;
  const overlaySize = { width: size.width / scale, height: size.height / scale };
  exportRendering = true; autorotate.resetTime(); presentation.player.resetTime();
  const guidesVisible = presentationGuides.group.visible;
  if (imageSize.animation()) presentationGuides.group.visible = false;
  const originalTarget = controls.target.clone(), timeline = presentation.timeline();
  const restoreScene = snapshotPresentationControls();
  let exportScene = -1;
  let restorePrintTheme: (() => void) | undefined;
  const wakeLock = new AnimationWakeLock(); wakeLock.enabled = imageSize.animation();
  const main = canvas.parentElement!, previousStyle = main.getAttribute('style');
  const restoreLayout = () => {
    if (previousStyle === null) main.removeAttribute('style'); else main.setAttribute('style', previousStyle);
    main.classList.toggle('image-white-background', backgroundCheckbox.checked); camera = originalCamera; controls.target.copy(originalTarget);
    indicators.update(); centreline.updateLabels(camera, canvas.clientWidth, canvas.clientHeight, undefined, backgroundCheckbox.checked, presentationGuides.group.visible ? presentationGuides.labels : []);
  };
  const frame = async (view: ViewCamera, target = originalTarget, sceneIndex = -1) => {
    signal.throwIfAborted();
    if (timeline.sceneChanges && sceneIndex >= 0 && sceneIndex !== exportScene) { applySceneSettings(timeline.views[sceneIndex].scene); exportScene = sceneIndex; }
    camera = view; controls.target.copy(target);
    setSceneBackground(scene, lines, whiteBackground, centreline.options.color === 'default'); lighting.updateCamera();
    const rendered = await renderImage(renderer, scene, camera, size, walls.visible ? largeScene : undefined, surfaceGroup, signal);
    try {
      main.style.cssText += `;position:absolute;width:${overlaySize.width}px;height:${overlaySize.height}px;flex:none;`;
      main.classList.toggle('image-white-background', whiteBackground);
      indicators.update(overlaySize.height); centreline.updateLabels(camera, overlaySize.width, overlaySize.height, scale, whiteBackground, presentationGuides.group.visible ? presentationGuides.labels : []);
      const composite = composeImage(rendered, document.querySelector<HTMLCanvasElement>('#station-labels')!, [
        document.querySelector<HTMLElement>('#model-indicators')!, document.querySelector<HTMLElement>('#scale-indicator')!,
      ], overlaySize);
      restoreLayout();
      return await composite;
    } finally { rendered.width = 0; rendered.height = 0; restoreLayout(); }
  };
  try {
    restorePrintTheme = applyImageBackground(scene, lines, centreline.options.color === 'default', whiteBackground);
    if (imageSize.animation()) {
      const { animationCamera, encodeAnimation } = await import('./save-animation');
      const target = controls.target.clone(), direction = autorotate.direction, settings = imageSize.animationSettings();
      if (timeline.views.length) {
        const schedule = timeline.frames(settings.fps);
        return await encodeAnimation(size, index => {
          const pose = timeline.sample(schedule.time(index));
          return frame(presentationCamera(pose, activeOrigin, size.width / size.height, originalCamera), new THREE.Vector3(...pose.center).sub(activeOrigin), pose.sceneIndex);
        }, signal, imageSize.progress, settings, schedule.count);
      }
      return await encodeAnimation(size, index => frame(animationCamera(originalCamera, target, size, index, direction, settings.fps)), signal, imageSize.progress, settings);
    }
    const canvas = await frame(imageCamera(originalCamera, size));
    try { return await canvasPng(canvas); } finally { canvas.width = 0; canvas.height = 0; }
  } finally {
    presentationGuides.group.visible = guidesVisible;
    restoreScene(); restorePrintTheme?.(); restoreLayout(); wakeLock.dispose(); presentation.resetScene();
    camera = originalCamera; lighting.updateCamera(); exportRendering = false; autorotate.resetTime(); presentation.player.resetTime(); invalidateView();
  }
}, () => imageName, error => {
  menus.expand();
  showLoadError(status, error, { phase: imageSize.animation() ? 'Saving animation' : 'Saving image', source: 'Rendered view' });
}, imageSize.finish, () => imageSize.animation() ? 'mp4' : 'png');
const c = new THREE.Color();
function altitudeColor(z: number, model: Pick<Model, 'minZ' | 'maxZ'>): THREE.Color {
  const t = model.maxZ === model.minZ ? .5 : (z - model.minZ) / (model.maxZ - model.minZ);
  return c.setHSL((1 - t) * .68, .82, .54).clone();
}
function offset(p: Point, origin: THREE.Vector3): [number, number, number] { return [p[0] - origin.x, p[1] - origin.y, p[2] - origin.z]; }
function clear(g: THREE.Group) {
  const materials = new Set<THREE.Material>();
  for (const object of [...g.children]) { g.remove(object); const mesh = object as THREE.Mesh; mesh.geometry?.dispose(); if (mesh.material) materials.add(mesh.material as THREE.Material); }
  for (const material of materials) material.dispose();
}
function updateLegend(model: Pick<Model, 'minZ' | 'maxZ'>) {
  const low = altitudeColor(model.minZ, model).getStyle(), high = altitudeColor(model.maxZ, model).getStyle();
  legend.innerHTML = `<span>${model.maxZ.toFixed(1)} m</span><div class="ramp" style="--low:${low};--high:${high}"></div><span>${model.minZ.toFixed(1)} m</span>`;
}
function updateProjectTitle(title: string | undefined, filename: string) {
  urlCommands.setSource(pendingSourceUrl);
  projectTitle.textContent = displayProjectTitle(title, filename); projectTitle.hidden = false;
  imageName = filename;
}
function draw(model: Model, label: string) {
  largeScene = undefined; largeModel = undefined; preparationPending = false;
  invalidateView();
  clear(walls); centreline.clear(); surfaceScene.clear();
  const bounds = new THREE.Box3();
  for (const p of model.stations.values()) bounds.expandByPoint(new THREE.Vector3(...p));
  for (const scrap of model.scraps) for (const p of scrap.points) bounds.expandByPoint(new THREE.Vector3(...p));
  for (const mesh of model.meshes ?? []) { bounds.expandByPoint(new THREE.Vector3(...mesh.min)); bounds.expandByPoint(new THREE.Vector3(...mesh.max)); }
  for (const surface of model.surfaces) for (let i = 0; i < surface.heights.length; i++) {
    bounds.expandByPoint(new THREE.Vector3(...surfacePoint(surface, i, surface.heights[i])));
  }
  const origin = bounds.getCenter(new THREE.Vector3()); activeOrigin.copy(origin); presentation.resetScene();
  const centered = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(), bounds.getSize(new THREE.Vector3()));
  activeBox = bounds.isEmpty() ? new THREE.Box3() : centered;
  boundingBox.box.copy(centered);
  boundingBox.visible = !bounds.isEmpty() && document.querySelector<HTMLInputElement>('#bounding-box')!.checked;
  for (const scrap of model.scraps) {
    const positions: number[] = [], colors: number[] = [], indices: number[] = [];
    for (const p of scrap.points) {
      positions.push(...offset(p, origin)); const col = altitudeColor(p[2], model); colors.push(col.r, col.g, col.b);
    }
    for (const triangle of scrap.triangles) indices.push(...triangle);
    if (!indices.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); g.setIndex(indices); g.computeVertexNormals();
    walls.add(new THREE.Mesh(g, wallMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .85, metalness: 0 }))));
  }
  updateProjectTitle(model.title, label);
  for (const mesh of model.meshes ?? []) walls.add(importedMeshObject(mesh, origin, model));
  centreline.setModel(model, origin);
  for (const surface of model.surfaces) surfaceScene.add(surface, origin);
  updateLegend(model);
  applyWallCulling();
  applyWallAppearance();
  const imported = model.meshes?.[0];
  const summary = imported ? `${label} · ${imported.positions.length / 3} vertices · ${imported.points ? 'point cloud' : `${(imported.indices?.length ?? imported.positions.length / 3) / 3} triangles`}`
    : `${label} · ${model.scraps.length} scraps · ${model.shots.length} centerline segments`;
  if (meshLoad) meshLoad.summary = summary; else setStatusText(status, summary);
  setCameraView(camera, controls, activeBox, 'fit');
}
async function loadUrl(source: string) {
  const request = ++openRequest;
  urlAbort?.abort();
  const abort = new AbortController(); urlAbort = abort;
  menus.expand(); setStatusText(status, 'Downloading file…'); setStatusProgress(status, 0);
  try {
    source = fileUrl(source).href;
    const file = await fetchUrlFile(source, abort.signal, fraction => {
      if (request !== openRequest) return;
      setStatusText(status, `Downloading file${fraction === null ? '…' : ` · ${Math.round(fraction * 100)}%`}`);
      setStatusProgress(status, fraction);
    });
    if (request === openRequest) await loadFile(file, source);
  } catch (error) {
    if (request === openRequest && !abort.signal.aborted) {
      menus.expand(); showLoadError(status, error, { phase: 'Downloading file from URL', source });
    }
  } finally { if (urlAbort === abort) urlAbort = undefined; }
}
async function loadFile(file: ReadableFile, sourceUrl?: string) {
  const request = ++openRequest;
  urlAbort?.abort(); urlAbort = undefined;
  try {
    const xml = await readPresentationXml(file);
    if (request !== openRequest) return;
    if (xml !== undefined) { await presentation.loadFile(file, xml); return; }
  } catch (error) {
    if (request === openRequest) { menus.expand(); showLoadError(status, error, { phase: 'Identifying file', file }); }
    return;
  }
  presentation.player.stop(); presentation.resetScene();
  pendingSourceUrl = sourceUrl; urlCommands.setSource();
  const id = ++loadId;
  collapseAfterRender = false;
  menus.expand();
  largeWorker?.terminate(); largeWorker = undefined;
  stopMeshLoad();
  loadingLargeWalls = false; loadingError = false; preparationPending = false;
  surfaceScene.clear();
  invalidateView();
  setStatusText(status, `Opening ${file.name}…`); setStatusProgress(status, 0);
  let phase = 'Reading file';
  try {
    const format = modelFileFormat(file.name);
    if (format === 'stl' || format === 'ply') { loadMeshFile(file, format, id); return; }
    if (modelFileFormat(file.name) === 'lox' && file.size > 32 * 1024 * 1024) { loadLargeFile(file, id); return; }
    const buffer = await file.arrayBuffer();
    if (id !== loadId) return;
    phase = `Parsing ${modelFileFormat(file.name)?.toUpperCase() ?? 'survey file'}`;
    const model = parseModelFile(buffer, file.name);
    phase = 'Rendering model';
    draw(model, file.name);
    collapseAfterRender = true;
  }
  catch (e) { if (id === loadId) reportLoadError(e, { phase, file }); }
}

function loadMeshFile(file: ReadableFile, format: 'stl' | 'ply', id: number) {
  const worker = new Worker(new URL('./mesh.worker.ts', import.meta.url), { type: 'module' });
  const load = { file, worker, phase: 'Reading file' } as NonNullable<typeof meshLoad>;
  meshLoad = load; showMeshProgress({ phase: load.phase, fraction: 0 });
  const fail = (error: unknown) => {
    worker.terminate();
    if (id === loadId && meshLoad === load) reportLoadError(error, { phase: load.phase, file });
  };
  worker.onerror = event => { event.preventDefault(); fail(new Error(event.message || 'Mesh loading worker failed')); };
  worker.onmessage = (event: MessageEvent<MeshProgress & { type: string; model: Model; error: { name: string; message: string; stack?: string; code?: number } }>) => {
    if (id !== loadId || meshLoad !== load) return;
    try {
      if (event.data.type === 'progress') showMeshProgress(event.data);
      else if (event.data.type === 'done') {
        worker.terminate(); load.worker = undefined;
        draw(event.data.model, file.name);
        load.scene = new ImportedMeshScene(walls); load.scene.hide();
        showMeshProgress({ phase: 'Preparing GPU resources', fraction: null });
      } else if (event.data.type === 'error') fail(Object.assign(new Error(event.data.error.message), event.data.error));
    } catch (error) { fail(error); }
  };
  worker.postMessage({ file: fileForWorker(file), format });
}

function loadLargeFile(file: ReadableFile, id: number) {
  const worker = new Worker(new URL('./large-lox.worker.ts', import.meta.url), { type: 'module' });
  largeWorker = worker;
  loadingLargeWalls = true;
  let phase = 'Reading LOX directory';
  let material: THREE.MeshStandardMaterial | undefined;
  let modelOrigin = new THREE.Vector3();
  function stop(error?: unknown) {
    worker.terminate();
    if (largeWorker === worker) largeWorker = undefined;
    loadingLargeWalls = false;
    invalidateView();
    if (material && !walls.children.length) material.dispose();
    if (error !== undefined && id === loadId) reportLoadError(error, { phase, file });
  }
  worker.onerror = event => {
    event.preventDefault();
    if (id === loadId) stop(new Error(event.message || 'Large-file worker failed'));
  };
  worker.onmessage = (event: MessageEvent<{
    type: string; model: LargeModel; batch: GeometryBatch; surface: Surface;
    error: { name: string; message: string; stack?: string; code?: number };
  } & LoadProgress>) => {
    if (id !== loadId) return;
    const message = event.data;
    try {
      if (message.type === 'progress') {
        phase = message.phase;
        const percent = message.total ? Math.round(message.completed / message.total * 100) : 100;
        setStatusText(status, `${file.name} · ${phase} · ${percent}%`);
        setStatusProgress(status, percent / 100);
      } else if (message.type === 'ready') {
        phase = 'Preparing full-detail scene';
        const model = message.model;
        largeScene = undefined; largeModel = undefined;
        clear(walls); centreline.clear(); surfaceScene.clear();
        loadingLargeWalls = true;
        invalidateView();
        const origin = new THREE.Vector3(...model.origin); modelOrigin = origin; activeOrigin.copy(origin); presentation.resetScene();
        activeBox = new THREE.Box3(new THREE.Vector3(...model.min).sub(origin), new THREE.Vector3(...model.max).sub(origin));
        boundingBox.box.copy(activeBox);
        boundingBox.visible = document.querySelector<HTMLInputElement>('#bounding-box')!.checked;
        material = largeWallMaterial(model);
        largeScene = new LargeScene(walls, material, model);
        applyWallCulling();
        applyWallAppearance();
        updateProjectTitle(model.title, file.name);
        centreline.setModel(model, origin);
        updateLegend(model); setCameraView(camera, controls, activeBox, 'fit');
        worker.postMessage({ acknowledge: true });
      } else if (message.type === 'surface') {
        phase = 'Preparing surface';
        surfaceScene.add(message.surface, modelOrigin);
        worker.postMessage({ acknowledge: true });
      } else if (message.type === 'batch') {
        phase = 'Rendering full-detail walls';
        largeScene!.add(message.batch);
        worker.postMessage({ acknowledge: true });
      } else if (message.type === 'done') {
        largeModel = { name: file.name, model: message.model, file };
        preparationPending = true;
        collapseAfterRender = true;
        stop();
      } else if (message.type === 'error') {
        stop(Object.assign(new Error(message.error.message), message.error));
      }
    } catch (error) { stop(error); }
  };
  worker.postMessage({ file: fileForWorker(file) });
}
function updateLargeStatus() {
  if (!largeModel || largeWorker || loadingError || (preparationPending && walls.visible)) return;
  const { name, model } = largeModel;
  setStatusText(status, `${name} · ${model.scraps} scraps · ${model.triangles.toLocaleString()} triangles · ${detail.value === 'full' ? 'full detail' : viewRefined ? 'automatic detail · stationary view complete' : 'automatic detail (moving preview)'}`);
}
function finishFileLoading() {
  if (!collapseAfterRender || loadingError || largeWorker || meshLoad || surfaceScene.loading || (preparationPending && walls.visible)) return;
  collapseAfterRender = false;
  setStatusProgress(status);
  menus.collapse();
}
detail.addEventListener('change', () => { loadingError = false; invalidateView(); });
const chooser = document.querySelector<HTMLInputElement>('#file')!;
const urlCommands = initializeUrlCommands(loadUrl);
chooser.addEventListener('change', () => { if (chooser.files?.[0]) void loadFile(chooser.files[0]); });
document.querySelector<HTMLInputElement>('#walls')!.addEventListener('change', e => { walls.visible = (e.target as HTMLInputElement).checked; invalidateView(); });
document.querySelector<HTMLInputElement>('#lines')!.addEventListener('change', e => { lines.visible = (e.target as HTMLInputElement).checked; invalidateView(); });
document.querySelector<HTMLInputElement>('#bounding-box')!.addEventListener('change', e => {
  boundingBox.visible = !activeBox.isEmpty() && (e.target as HTMLInputElement).checked;
  invalidateView();
});
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => { e.preventDefault(); const file = e.dataTransfer?.files[0]; if (file) void loadFile(file); });
const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); resizeCamera(camera, w / h); invalidateView(); };
new ResizeObserver(resize).observe(canvas); resize();
function frame(time = performance.now()) {
  requestAnimationFrame(frame);
  saveImageButton.disabled = imageExport.busy || activeBox.isEmpty() || Boolean(largeWorker) || Boolean(meshLoad) || Boolean(urlAbort)
    || loadingLargeWalls || preparationPending || surfaceScene.loading;
  saveAnimationButton.disabled = saveImageButton.disabled;
  presentation.refresh();
  autorotate.refreshButton();
  if (exportRendering) return;
  const suspended = Boolean(imageSize.dialog.open || document.querySelector<HTMLDialogElement>('#presentation-edit-dialog')!.open || largeWorker || meshLoad || (preparationPending && walls.visible) || document.hidden);
  if (presentation.player.playing) presentation.player.update(time, suspended);
  else autorotate.update(time, suspended);
  if (presentationGuides.update(presentation.timeline(), activeOrigin, !presentation.player.playing && !largeWorker && !meshLoad && !loadingLargeWalls && !activeBox.isEmpty())) invalidateView();
  if (sceneDirty) {
    updateSceneBackground();
    indicators.update();
    centreline.updateLabels(camera, canvas.clientWidth, canvas.clientHeight, undefined, backgroundCheckbox.checked, presentationGuides.group.visible ? presentationGuides.labels : []);
  }
  if (meshLoad?.scene && !loadingError) {
    const load = meshLoad;
    try {
      if (!load.preparation) {
        lighting.updateCamera();
        load.preparation = new WallPreparation(renderer, scene, camera, load.scene!, true, 'mesh');
        showMeshProgress({ phase: load.preparation.phase, fraction: load.preparation.progress });
        renderer.render(scene, camera);
      } else {
        load.preparation.step();
        showMeshProgress({ phase: load.preparation.phase, fraction: load.preparation.progress });
        if (load.preparation.complete) {
          const summary = load.summary!;
          stopMeshLoad(); setStatusText(status, summary); setStatusProgress(status);
          collapseAfterRender = true; invalidateView();
          return;
        }
      }
      sceneDirty = false;
    } catch (error) { reportLoadError(error, { phase: load.phase, file: load.file }); }
    return;
  }
  if (preparationPending && !largeWorker && largeScene && largeModel && walls.visible && !loadingError) {
    try {
      if (!preparation) {
        lighting.updateCamera();
        preparation = new WallPreparation(renderer, scene, camera, largeScene, detail.value === 'full');
        // Paint the stage label before starting the expensive work next frame.
        renderer.render(scene, camera);
      } else {
        preparation.step();
        reportPreparation();
        if (preparation.complete) {
          preparation.dispose(); preparation = undefined; preparationPending = false;
          setStatusProgress(status); updateLargeStatus();
          finishFileLoading();
        }
      }
      sceneDirty = false;
    } catch (error) {
      reportLoadError(error, { phase: preparation?.phase ?? 'Preparing geometry', file: largeModel.file });
    }
    return;
  }
  if (sceneDirty) {
    lighting.updateCamera();
    const visible = walls.visible;
    if (!loadingLargeWalls) largeScene?.update(camera, detail.value === 'full');
    if (loadingLargeWalls) walls.visible = false;
    renderer.render(scene, camera);
    walls.visible = visible; sceneDirty = false;
    finishFileLoading();
    return;
  }
  if (meshLoad || largeWorker || !largeScene || !largeModel || !walls.visible || detail.value === 'full' || loadingError
    || viewRefined || performance.now() - lastViewChange < 500) return;
  try {
    progressiveView ??= new ProgressiveView(renderer, scene, camera, largeScene, surfaceGroup);
    if (!progressiveView.complete) progressiveView.step();
    const percent = Math.round(progressiveView.progress * 100);
    setStatusText(status, `${largeModel.name} · Refining stationary view · ${percent}%`);
    setStatusProgress(status, percent / 100);
    if (progressiveView.complete) { viewRefined = true; setStatusProgress(status); updateLargeStatus(); }
  } catch (error) {
    progressiveView?.dispose(); progressiveView = undefined;
    reportLoadError(error, { phase: 'Refining stationary view', file: largeModel.file });
  }
}
frame();
async function loadSample() {
  const source = `${import.meta.env.BASE_URL}sample/demo.lox`;
  let phase = 'Fetching sample';
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Sample request failed: HTTP ${response.status} ${response.statusText}`);
    phase = 'Reading sample';
    const buffer = await response.arrayBuffer();
    if (loadId !== 0 || openRequest !== 0) return;
    phase = 'Parsing LOX';
    const model = parseLox(buffer);
    phase = 'Rendering model';
    pendingSourceUrl = `${VIEWER_URL}sample/demo.lox`;
    draw(model, 'Sample cave');
  }
  catch (e) { if (loadId === 0 && openRequest === 0) reportLoadError(e, { phase, source }); }
}
void initializeNativeOpen(loadFile, (error, name) => {
  menus.expand(); showLoadError(status, error, { phase: 'Opening associated file', source: name || 'Native file' });
}).then(opened => {
  if (opened || openRequest !== 0) return;
  const source = new URLSearchParams(location.search).get('openurl');
  if (source !== null) void loadUrl(source); else void loadSample();
});
