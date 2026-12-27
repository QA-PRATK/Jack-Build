import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  test: { include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'renderer/**/*.test.tsx'], environment: 'node' },
});
