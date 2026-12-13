import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** Colours read from the CSS custom properties, so 3D follows light/dark mode. */
export interface ThemeColors {
  paper: THREE.Color;
  cell: THREE.Color;
  gridLine: THREE.Color;
  wall: THREE.Color;
  mud: THREE.Color;
  path: THREE.Color;
  bar: THREE.Color;
  edge: THREE.Color;
  mint: THREE.Color;
  pink: THREE.Color;
  sun: THREE.Color;
  red: THREE.Color;
  tangerine: THREE.Color;
  dark: boolean;
}

export function readTheme(): ThemeColors {
  const css = getComputedStyle(document.documentElement);
  const c = (name: string, fallback: string) => new THREE.Color((css.getPropertyValue(name).trim() || fallback) as THREE.ColorRepresentation);
  return {
    paper: c('--paper', '#f1edff'),
    cell: c('--cell', '#ffffff'),
    gridLine: c('--grid-line', '#e7e1ff'),
    wall: c('--wall', '#1d1442'),
    mud: c('--mud', '#b8691f'),
    path: c('--path', '#ffd23f'),
    bar: c('--bar', '#b9adf5'),
    edge: c('--edge', '#1d1442'),
    mint: c('--mint', '#22c39a'),
    pink: c('--pink', '#ff5fa2'),
    sun: c('--sun', '#ffd23f'),
    red: c('--red', '#ff4d6d'),
    tangerine: c('--tangerine', '#ff8c42'),
    dark: document.documentElement.classList.contains('dark'),
  };
}

/** Calls `cb` whenever the theme class on <html> changes. */
export function onThemeChange(cb: () => void) {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => mo.disconnect();
}

export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  /** Called every frame with the time step in seconds; return true while something still moves. */
  setUpdate: (fn: (dt: number) => boolean) => void;
  /** Ask for at least one more frame (e.g. after props changed). */
  invalidate: () => void;
  /** Called after every resize with the new aspect ratio. */
  setOnResize: (fn: (aspect: number) => void) => void;
  dispose: () => void;
}

/**
 * Renderer, camera, lights and orbit controls in one place.
 * Renders on demand: only while the camera or the scene is moving.
 */
export function createStage(host: HTMLElement): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // crisp shadows, like the app's hard offset shadows
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xb4a8f0, 1.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.screenSpacePanning = true;

  let update: (dt: number) => boolean = () => false;
  let onResize: (aspect: number) => void = () => {};
  let raf = 0;
  let last = 0;
  let controlsMoving = false;

  const frame = (t: number) => {
    raf = 0;
    const dt = last ? Math.min((t - last) / 1000, 0.05) : 1 / 60;
    last = t;
    const moving = update(dt);
    controlsMoving = controls.update();
    renderer.render(scene, camera);
    if (moving || controlsMoving) raf = requestAnimationFrame(frame);
    else last = 0;
  };
  const invalidate = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };
  controls.addEventListener('change', invalidate);
  controls.addEventListener('start', invalidate);

  const resize = () => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    onResize(camera.aspect);
    invalidate();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  return {
    renderer,
    scene,
    camera,
    controls,
    sun,
    hemi,
    setUpdate: (fn) => {
      update = fn;
      invalidate();
    },
    invalidate,
    setOnResize: (fn) => {
      onResize = fn;
      fn(camera.aspect);
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Distance at which a box of the given width/depth fits the view from the camera's angle. */
export function fitDistance(width: number, depth: number, fovDeg: number, aspect: number, margin = 1.12) {
  const vfov = THREE.MathUtils.degToRad(fovDeg);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
  const byW = width / 2 / Math.tan(hfov / 2);
  const byD = (depth * 0.75) / 2 / Math.tan(vfov / 2);
  return Math.max(byW, byD) * margin + depth * 0.25;
}

/** Exponential smoothing that does not depend on the frame rate. */
export const approach = (cur: number, target: number, dt: number, speed = 12) =>
  cur + (target - cur) * (1 - Math.exp(-speed * dt));

// ---------- Sticker look: flat toon shading + thick ink outlines ----------

let toonRamp: THREE.DataTexture | null = null;
/** Three hard light steps instead of smooth shading – reads like the app's flat candy colours. */
export function toonMaterial() {
  if (!toonRamp) {
    toonRamp = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]), 3, 1);
    toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.needsUpdate = true;
  }
  return new THREE.MeshToonMaterial({ gradientMap: toonRamp });
}

/**
 * Inverted-hull outline: the same shape pushed out along its normals, drawn
 * from the back in ink. Works for instanced meshes (shares their matrices),
 * and keeps the same world-space thickness on squashed instances.
 */
export function addOutline(mesh: THREE.Mesh | THREE.InstancedMesh, thickness = 0.05) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ink: { value: new THREE.Color('#1d1442') }, thickness: { value: thickness } },
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      uniform float thickness;
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = modelMatrix * instanceMatrix;
        #endif
        vec3 n = normalize(transpose(inverse(mat3(m))) * normal);
        vec4 w = m * vec4(position, 1.0);
        w.xyz += n * thickness;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 ink;
      void main() { gl_FragColor = vec4(ink, 1.0); }`,
  });
  let line: THREE.Mesh;
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
    const im = mesh as THREE.InstancedMesh;
    const o = new THREE.InstancedMesh(im.geometry, mat, im.count);
    o.instanceMatrix = im.instanceMatrix; // same buffer: moves with the original
    o.frustumCulled = false;
    im.frustumCulled = false;
    line = o;
  } else {
    line = new THREE.Mesh(mesh.geometry, mat);
  }
  line.position.copy(mesh.position);
  line.renderOrder = -1;
  mesh.parent?.add(line);
  return line;
}
