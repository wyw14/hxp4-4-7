import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  server: {
    port: 5107,
    strictPort: true,
    open: true
  }
});