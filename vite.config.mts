import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/postcss';
import { fileURLToPath } from 'node:url';

const fromRoot = (name: string) => fileURLToPath(new URL(name, import.meta.url));
export default defineConfig({
  plugins: [react()],
  publicDir: 'client/public',
  resolve: { alias: { '@client': fromRoot('./client'), '@shared': fromRoot('./shared'), '@': fromRoot('./client/src') } },
  css: { postcss: { plugins: [tailwind()] } },
  build: { outDir: 'dist/web', emptyOutDir: true, chunkSizeWarningLimit: 2400 },
});
