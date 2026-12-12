import { wgslVitePlugin } from '@vgpu/wgsl/loader-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // .wgsl imports become prepared shaders at build time, so no WGSL parser ships to the browser
  plugins: [wgslVitePlugin()],
  server: { port: 5199, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
