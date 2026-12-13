import { useEffect, useState } from 'react';

export type ViewMode = '2d' | '3d';

let webgl: boolean | null = null;
/** True if the browser can create a WebGL context (checked once). */
export function hasWebGL() {
  if (webgl === null) {
    try {
      const c = document.createElement('canvas');
      webgl = !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

/** 2D/3D choice, remembered across visits and shared by both visualisers. */
export function useViewMode() {
  const [mode, setMode] = useState<ViewMode>(() =>
    localStorage.getItem('view') === '3d' && hasWebGL() ? '3d' : '2d',
  );
  useEffect(() => {
    localStorage.setItem('view', mode);
  }, [mode]);
  return [mode, setMode] as const;
}
