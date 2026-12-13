import { lazy } from 'react';
import { hasWebGL, type ViewMode } from '../hooks/useViewMode';
import { Section, Segmented } from './ControlPanel';

// three.js is only downloaded once someone switches to 3D.
export const Grid3D = lazy(() => import('./Grid3D').then((m) => ({ default: m.Grid3D })));
export const BarChart3D = lazy(() => import('./BarChart3D').then((m) => ({ default: m.BarChart3D })));

export function ViewToggle({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  if (!hasWebGL()) return null;
  return (
    <Section title="View">
      <Segmented
        value={value}
        onChange={onChange}
        options={[
          { id: '2d', name: '▦ 2D' },
          { id: '3d', name: '🧊 3D' },
        ]}
      />
    </Section>
  );
}

export function ThreeFallback() {
  return <div className="three-board three-loading">Loading 3D…</div>;
}
