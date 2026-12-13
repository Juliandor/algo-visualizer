import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Button } from './ControlPanel';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { WALL, WEIGHT, type GridData } from '../algorithms/pathfinding/types';
import { cellStatus, type PathRun } from '../lib/pathRun';
import { addOutline, approach, createStage, fitDistance, onThemeChange, readTheme, toonMaterial, type Stage, type ThemeColors } from '../lib/three/stage';

interface Grid3DProps {
  grid: GridData;
  run: PathRun | null;
  k: number;
  editable: boolean;
  onCellDown: (cell: number) => void;
  onCellEnter: (cell: number) => void;
  onUp: () => void;
  color: string;
}

/** Heights (in cell widths) per cell state. */
const H = {
  empty: 0.12,
  mud: 0.32,
  frontier: 0.3,
  visited: 0.5,
  visitedPop: 1.35,
  path: 0.95,
  pathPop: 1.5,
  wall: 1.15,
};

const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const TILT = THREE.MathUtils.degToRad(40); // camera angle from straight down

interface Scene3D {
  stage: Stage;
  tiles: THREE.InstancedMesh;
  board: THREE.Mesh;
  start: THREE.Mesh;
  end: THREE.Mesh;
  cursor: THREE.LineSegments;
  rows: number;
  cols: number;
  curH: Float32Array;
  tgtH: Float32Array;
  curC: Float32Array;
  tgtC: Float32Array;
  prevStatus: Uint8Array;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  cursorCell: number;
  userMoved: boolean;
  fit: (aspect: number) => void;
}

const cellX = (c: number, cols: number) => c - cols / 2 + 0.5;
const cellZ = (r: number, rows: number) => r - rows / 2 + 0.5;

/**
 * The pathfinding grid as a little 3D city: walls are towers, mud is a low
 * brown block, visited cells pop up in the algorithm's colour and the final
 * path rises as a glowing yellow ridge.
 * Desktop: left-drag paints (like 2D), right-drag rotates, wheel zooms.
 * Touch: one finger paints, two fingers rotate / zoom.
 */
export function Grid3D({ grid, run, k, editable, onCellDown, onCellEnter, onUp, color }: Grid3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const [theme, setTheme] = useState<ThemeColors>(readTheme);
  const props = useRef({ grid, editable, onCellDown, onCellEnter, onUp });
  props.current = { grid, editable, onCellDown, onCellEnter, onUp };

  useEffect(() => onThemeChange(() => setTheme(readTheme())), []);

  // ---------- Build the scene once per grid size ----------
  useEffect(() => {
    const host = hostRef.current!;
    const stage = createStage(host);
    const { rows, cols } = grid;
    const n = rows * cols;

    const tileGeo = new RoundedBoxGeometry(0.9, 1, 0.9, 2, 0.1);
    tileGeo.translate(0, 0.5, 0);
    const tiles = new THREE.InstancedMesh(tileGeo, toonMaterial(), n);
    tiles.castShadow = true;
    tiles.receiveShadow = true;
    tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    tiles.setColorAt(0, new THREE.Color());
    tiles.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    stage.scene.add(tiles);
    addOutline(tiles, 0.045);

    const board = new THREE.Mesh(new RoundedBoxGeometry(cols + 0.7, 0.5, rows + 0.7, 2, 0.2), toonMaterial());
    board.position.y = -0.25;
    board.receiveShadow = true;
    stage.scene.add(board);
    addOutline(board, 0.09);
    // the app's hard offset shadow, as a flat ink slab under the board
    const slab = new THREE.Mesh(
      new RoundedBoxGeometry(cols + 0.7, 0.5, rows + 0.7, 2, 0.2),
      new THREE.MeshBasicMaterial({ color: '#1d1442' }),
    );
    slab.position.set(0.55, -0.55, 0.55);
    stage.scene.add(slab);

    const marker = (radius: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.5, 32), toonMaterial());
      m.castShadow = true;
      stage.scene.add(m);
      m.add(addOutline(m, 0.07)); // child: follows the marker
      m.children[0].position.set(0, 0, 0);
      return m;
    };
    const start = marker(0.55);
    const end = marker(0.55);

    const cursor = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)),
      new THREE.LineBasicMaterial(),
    );
    cursor.visible = false;
    stage.scene.add(cursor);

    // Shadow camera covering the whole board
    const span = Math.max(rows, cols) / 2 + 2;
    Object.assign(stage.sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 1, far: span * 6 });
    stage.sun.shadow.camera.updateProjectionMatrix();
    stage.sun.position.set(-span * 0.8, span * 2.2, span * 0.9);

    const s: Scene3D = {
      stage,
      tiles,
      board,
      start,
      end,
      cursor,
      rows,
      cols,
      curH: new Float32Array(n).fill(H.empty),
      tgtH: new Float32Array(n).fill(H.empty),
      curC: new Float32Array(n * 3),
      tgtC: new Float32Array(n * 3),
      prevStatus: new Uint8Array(n),
      startPos: new THREE.Vector3(),
      endPos: new THREE.Vector3(),
      cursorCell: -1,
      userMoved: false,
      fit: () => {},
    };
    sceneRef.current = s;

    s.fit = (aspect: number) => {
      if (s.userMoved) return;
      const d = fitDistance(cols, rows, stage.camera.fov, aspect);
      stage.camera.position.set(0, Math.cos(TILT) * d, Math.sin(TILT) * d);
      stage.controls.target.set(0, 0, 0);
      stage.controls.update();
    };
    stage.setOnResize(s.fit);
    stage.controls.addEventListener('start', () => (s.userMoved = true));

    // ---------- Per-frame animation ----------
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    let first = true;
    stage.setUpdate((dt) => {
      let moving = false;
      for (let i = 0; i < n; i++) {
        const h0 = s.curH[i];
        const h = first ? s.tgtH[i] : approach(h0, s.tgtH[i], dt, 10);
        const dh = Math.abs(h - s.tgtH[i]);
        let dc = 0;
        for (let j = 0; j < 3; j++) {
          const v = first ? s.tgtC[i * 3 + j] : approach(s.curC[i * 3 + j], s.tgtC[i * 3 + j], dt, 9);
          dc += Math.abs(v - s.tgtC[i * 3 + j]);
          s.curC[i * 3 + j] = v;
        }
        s.curH[i] = dh < 0.002 ? s.tgtH[i] : h;
        if (dh >= 0.002 || dc >= 0.004) moving = true;
        const r = Math.floor(i / cols);
        const c = i % cols;
        m4.makeScale(1, s.curH[i], 1).setPosition(cellX(c, cols), 0, cellZ(r, rows));
        tiles.setMatrixAt(i, m4);
        tiles.setColorAt(i, col.setRGB(s.curC[i * 3], s.curC[i * 3 + 1], s.curC[i * 3 + 2]));
      }
      tiles.instanceMatrix.needsUpdate = true;
      tiles.instanceColor!.needsUpdate = true;

      for (const [mesh, target] of [
        [start, s.startPos],
        [end, s.endPos],
      ] as const) {
        if (first) mesh.position.copy(target);
        else mesh.position.lerp(target, 1 - Math.exp(-14 * dt));
        if (mesh.position.distanceTo(target) > 0.003) moving = true;
      }

      if (s.cursorCell >= 0) {
        const i = s.cursorCell;
        cursor.position.set(cellX(i % cols, cols), 0, cellZ(Math.floor(i / cols), rows));
        cursor.scale.set(1.02, s.curH[i] + 0.04, 1.02);
      }
      first = false;
      return moving;
    });

    // ---------- Painting: raycast onto the board ----------
    const el = stage.renderer.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    const touches = new Set<number>();
    let painting = -1; // pointerId that paints
    let last = -1;

    const cellAt = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, stage.camera);
      // Prefer the tile that was actually hit (so tall walls are easy to click)…
      const hits = ray.intersectObject(tiles, false);
      if (hits.length && hits[0].instanceId !== undefined) return hits[0].instanceId;
      // …otherwise fall back to the ground plane.
      if (!ray.ray.intersectPlane(plane, hit)) return -1;
      const c = Math.floor(hit.x + cols / 2);
      const r = Math.floor(hit.z + rows / 2);
      if (r < 0 || c < 0 || r >= rows || c >= cols) return -1;
      return r * cols + c;
    };

    const stopPaint = () => {
      if (painting === -1) return;
      painting = -1;
      props.current.onUp();
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        touches.add(e.pointerId);
        if (touches.size > 1) return stopPaint(); // second finger → camera gesture
      }
      if (!props.current.editable || e.button !== 0) return;
      const cell = cellAt(e);
      if (cell < 0) return;
      painting = e.pointerId;
      last = cell;
      props.current.onCellDown(cell);
    };

    const move = (e: PointerEvent) => {
      if (e.pointerId !== painting) return;
      const cell = cellAt(e);
      if (cell < 0 || cell === last) return;
      // Interpolate so fast strokes leave no gaps (same as 2D).
      const r0 = Math.floor(last / cols);
      const c0 = last % cols;
      const r1 = Math.floor(cell / cols);
      const c1 = cell % cols;
      const steps = Math.max(Math.abs(r1 - r0), Math.abs(c1 - c0));
      for (let st = 1; st <= steps; st++) {
        const ci = Math.round(r0 + ((r1 - r0) * st) / steps) * cols + Math.round(c0 + ((c1 - c0) * st) / steps);
        if (ci !== last) {
          last = ci;
          props.current.onCellEnter(ci);
        }
      }
    };

    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (e.pointerId === painting) stopPaint();
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      sceneRef.current = null;
      stage.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid.rows, grid.cols]);

  // ---------- Left mouse / one finger: paint while editable, otherwise rotate ----------
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.stage.controls.mouseButtons = {
      LEFT: editable ? null : THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    s.stage.controls.touches = {
      ONE: editable ? null : THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
    s.stage.renderer.domElement.style.cursor = editable ? 'crosshair' : 'grab';
  }, [editable, grid.rows, grid.cols]);

  // ---------- Theme colours that do not depend on cell state ----------
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    (s.board.material as THREE.MeshToonMaterial).color.copy(theme.gridLine);
    (s.start.material as THREE.MeshToonMaterial).color.copy(theme.mint);
    (s.end.material as THREE.MeshToonMaterial).color.copy(theme.pink);
    (s.cursor.material as THREE.LineBasicMaterial).color.copy(theme.dark ? new THREE.Color('#ffffff') : theme.edge);
    s.stage.hemi.intensity = theme.dark ? 1.1 : 1.6;
    s.stage.sun.intensity = theme.dark ? 1.6 : 2.2;
    s.stage.invalidate();
  }, [theme, grid.rows, grid.cols]);

  // ---------- Cell state → target heights & colours ----------
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || s.rows !== grid.rows || s.cols !== grid.cols) return;
    const algo = new THREE.Color(color);
    const frontier = theme.cell.clone().lerp(algo, 0.3);
    const visited = theme.cell.clone().lerp(algo, 0.72);
    const mudVisited = theme.mud.clone().lerp(algo, 0.35);
    const c = new THREE.Color();
    const { cols, rows } = grid;

    for (let i = 0; i < grid.cells.length; i++) {
      const kind = grid.cells[i];
      const st = cellStatus(run, i, k);
      const prev = s.prevStatus[i];
      let h = H.empty;
      c.copy(theme.cell);
      if (kind === WALL) {
        h = H.wall;
        c.copy(theme.wall);
      } else if (st === 3) {
        h = H.path;
        c.copy(theme.path);
        if (prev !== 3) s.curH[i] = Math.max(s.curH[i], H.pathPop);
      } else if (st === 2) {
        h = kind === WEIGHT ? H.mud + 0.2 : H.visited;
        c.copy(kind === WEIGHT ? mudVisited : visited);
        if (prev < 2) s.curH[i] = Math.max(s.curH[i], H.visitedPop);
      } else if (kind === WEIGHT) {
        h = H.mud;
        c.copy(theme.mud);
      } else if (st === 1) {
        h = H.frontier;
        c.copy(frontier);
      }
      s.prevStatus[i] = st;
      s.tgtH[i] = h;
      s.tgtC[i * 3] = c.r;
      s.tgtC[i * 3 + 1] = c.g;
      s.tgtC[i * 3 + 2] = c.b;
    }

    const place = (v: THREE.Vector3, cell: number) =>
      v.set(cellX(cell % cols, cols), s.tgtH[cell] + 0.25, cellZ(Math.floor(cell / cols), rows));
    place(s.startPos, grid.start);
    place(s.endPos, grid.end);

    const total = run ? run.result.steps.length : 0;
    const cur = run && k > 0 && k < total ? run.result.steps[k - 1] : null;
    s.cursorCell = cur && cur.type === 'visit' ? cur.node : -1;
    s.cursor.visible = s.cursorCell >= 0;

    s.stage.invalidate();
  }, [grid, run, k, color, theme]);

  const resetCamera = () => {
    const s = sceneRef.current;
    if (!s) return;
    s.userMoved = false;
    s.fit(s.stage.camera.aspect);
    s.stage.invalidate();
  };

  return (
    <div className="three-board" ref={hostRef}>
      <div className="three-hint" aria-hidden>
        {coarse
          ? editable
            ? 'Draw with one finger, rotate and zoom with two'
            : 'Drag to rotate, pinch to zoom'
          : editable
            ? 'Right-drag to rotate, scroll to zoom'
            : 'Drag to rotate, scroll to zoom'}
      </div>
      <Button className="three-reset" onClick={resetCamera}>
        Reset view
      </Button>
    </div>
  );
}
