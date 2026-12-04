import { defineConfig } from 'vite';

// base './' keeps every URL relative, so the build works under any GitHub Pages project path
// (https://<user>.github.io/<repo>/) without configuration.
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  },
  server: { host: true },
});
