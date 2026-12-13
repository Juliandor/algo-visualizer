import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Button } from './ControlPanel';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { SortRun } from '../lib/sortRun';
import { addOutline, approach, createStage, fitDistance, onThemeChange, readTheme, toonMaterial, type Stage, type ThemeColors } from '../lib/three/stage';

interface Bars3D {
  stage: Stage;
  bars: THREE.InstancedMesh;
  floor: THREE.Mesh;
  n: number;
  curH: Float32Array;
  tgtH: Float32Array;
  curC: Float32Array;
  tgtC: Float32Array;
  userMoved: boolean;
  fit: (aspect: number) => void;
}

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const TILT = THREE.MathUtils.degToRad(70); // from straight down
const YAW = THREE.MathUtils.degToRad(-9);

/**
 * The array as a row of 3D pillars. Same colours as the 2D chart:
 * yellow = compare, red = swap/write, orange = pivot/minimum, green = final.
 * Heights glide, so swaps read as two pillars trading places.
 */
export function BarChart3D({ values, max, run, k }: { values: readonly number[]; max: number; run: SortRun | null; k: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Bars3D | null>(null);
  const [theme, setTheme] = useState<ThemeColors>(readTheme);
  const n = values.length;
  /** Tallest bar is this many bar widths high – keeps the 2D proportions. */
  const height = Math.max(8, n * 0.42);
  /** Bar depth in bar widths – deeper for many bars so they still read as 3D. */
  const depth = Math.max(3, n * 0.07);

  useEffect(() => onThemeChange(() => setTheme(readTheme())), []);

  useEffect(() => {
    const stage = createStage(hostRef.current!);
    // Narrow lens: a long row of bars without strong perspective distortion.
    stage.camera.fov = 26;
    stage.camera.updateProjectionMatrix();
    const geo = new RoundedBoxGeometry(0.82, 1, depth, 2, 0.08);
    geo.translate(0, 0.5, 0);
    const bars = new THREE.InstancedMesh(geo, toonMaterial(), n);
    bars.castShadow = true;
    bars.receiveShadow = true;
    bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bars.setColorAt(0, new THREE.Color());
    stage.scene.add(bars);
    addOutline(bars, n > 120 ? 0.06 : 0.09);

    const floor = new THREE.Mesh(new RoundedBoxGeometry(n + 2, 0.4, depth + 2, 2, 0.15), toonMaterial());
    floor.position.y = -0.2;
    floor.receiveShadow = true;
    stage.scene.add(floor);
    addOutline(floor, 0.12);

    const span = n / 2 + 4;
    Object.assign(stage.sun.shadow.camera, { left: -span, right: span, top: height + 4, bottom: -4, near: 1, far: span * 8 + height * 4 });
    stage.sun.shadow.camera.updateProjectionMatrix();
    stage.sun.position.set(-span * 0.6, height * 1.6 + span * 0.4, span * 1.4);
    stage.sun.target.position.set(0, height / 3, 0);

    const s: Bars3D = {
      stage,
      bars,
      floor,
      n,
      curH: new Float32Array(n),
      tgtH: new Float32Array(n),
      curC: new Float32Array(n * 3),
      tgtC: new Float32Array(n * 3),
      userMoved: false,
      fit: () => {},
    };
    sceneRef.current = s;

    s.fit = (aspect) => {
      if (s.userMoved) return;
      // Fit the front face (width n × height) as seen from the tilted camera.
      const d = fitDistance(n + 1, height * 1.25, stage.camera.fov, aspect, 1.05);
      const target = new THREE.Vector3(0, height * 0.42, 0);
      stage.camera.position.set(
        target.x + Math.sin(TILT) * Math.sin(YAW) * d,
        target.y + Math.cos(TILT) * d,
        target.z + Math.sin(TILT) * Math.cos(YAW) * d,
      );
      stage.controls.target.copy(target);
      stage.controls.update();
    };
    stage.setOnResize(s.fit);
    stage.controls.addEventListener('start', () => (s.userMoved = true));
    stage.renderer.domElement.style.cursor = 'grab';

    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    let first = true;
    stage.setUpdate((dt) => {
      let moving = false;
      for (let i = 0; i < n; i++) {
        const h = first ? s.tgtH[i] : approach(s.curH[i], s.tgtH[i], dt, 18);
        let dc = 0;
        for (let j = 0; j < 3; j++) {
          const t = s.tgtC[i * 3 + j];
          const v = first ? t : approach(s.curC[i * 3 + j], t, dt, 16);
          s.curC[i * 3 + j] = v;
          dc += Math.abs(v - t);
        }
        const dh = Math.abs(h - s.tgtH[i]);
        s.curH[i] = dh < 0.002 ? s.tgtH[i] : h;
        if (dh >= 0.002 || dc >= 0.004) moving = true;
        m4.makeScale(1, Math.max(0.05, s.curH[i]), 1).setPosition(i - n / 2 + 0.5, 0, 0);
        bars.setMatrixAt(i, m4);
        bars.setColorAt(i, col.setRGB(s.curC[i * 3], s.curC[i * 3 + 1], s.curC[i * 3 + 2]));
      }
      bars.instanceMatrix.needsUpdate = true;
      bars.instanceColor!.needsUpdate = true;
      first = false;
      return moving;
    });

    return () => {
      sceneRef.current = null;
      stage.dispose();
    };
  }, [n, height, depth]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    (s.floor.material as THREE.MeshToonMaterial).color.copy(theme.gridLine);
    s.stage.hemi.intensity = theme.dark ? 1.1 : 1.6;
    s.stage.sun.intensity = theme.dark ? 1.6 : 2.2;
    s.stage.invalidate();
  }, [theme, n]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || s.n !== n) return;
    const len = run ? run.steps.length : 0;
    const kk = Math.min(k, len);
    const step = run && kk > 0 ? run.steps[kk - 1] : null;
    const pivot = run ? run.pivotAt[kk] : -1;
    let a = -1;
    let b = -1;
    let kind = '';
    if (step?.type === 'compare' || step?.type === 'swap') {
      a = step.i;
      b = step.j;
      kind = step.type;
    } else if (step?.type === 'write') {
      a = step.i;
      kind = 'swap';
    }

    for (let i = 0; i < n; i++) {
      let c = theme.bar;
      if (i === a || i === b) c = kind === 'compare' ? theme.sun : theme.red;
      else if (i === pivot) c = theme.tangerine;
      else if (run && run.sortedAt[i] < kk) c = theme.mint;
      s.tgtH[i] = (values[i] / max) * height;
      s.tgtC[i * 3] = c.r;
      s.tgtC[i * 3 + 1] = c.g;
      s.tgtC[i * 3 + 2] = c.b;
    }
    s.stage.invalidate();
  }, [values, max, run, k, n, height, theme]);

  const resetCamera = () => {
    const s = sceneRef.current;
    if (!s) return;
    s.userMoved = false;
    s.fit(s.stage.camera.aspect);
    s.stage.invalidate();
  };

  return (
    <div className="three-board three-bars" ref={hostRef}>
      <div className="three-hint" aria-hidden>
        {coarse ? 'Drag to rotate, pinch to zoom' : 'Drag to rotate, scroll to zoom'}
      </div>
      <Button className="three-reset" onClick={resetCamera}>
        Reset view
      </Button>
    </div>
  );
}
