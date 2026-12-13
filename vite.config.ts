import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// base './' → works on GitHub Pages (sub-path) and Vercel alike.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  // three.js (~510 kB) is a lazy chunk that only loads when 3D is switched on.
  build: { chunkSizeWarningLimit: 600 },
});
