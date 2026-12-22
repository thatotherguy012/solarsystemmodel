import { defineConfig } from 'vite';

// base './' makes the built site work from any sub-path (GitHub Pages serves it under /solarsystemmodel/).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  server: {
    // Build outputs, test artefacts and downloaded maps are not source: do not watch (or reload on) them.
    watch: { ignored: ['**/.test-build/**', '**/standalone/**', '**/full-edition/**', '**/map-sources/**', '**/.cache/**', '**/docs/**'] },
  },
});
