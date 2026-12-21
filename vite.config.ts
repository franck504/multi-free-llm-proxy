import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'ui',
  plugins: [preact(), tailwindcss()],
  build: { outDir: '../dist/admin', emptyOutDir: true },
});
