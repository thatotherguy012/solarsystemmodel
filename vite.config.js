import { defineConfig } from 'vite';
import { existsSync, readFileSync, createReadStream, statSync } from 'node:fs';
import { resolve, join, normalize } from 'node:path';

// Development server and the multi-file dist/ build (GitHub Pages).
//   npm run dev        light edition (no maps)
//   npm run dev:full   full edition: serves the packed maps from full-edition/maps (or SSM_MAPS_DIR) at /maps/
// The single-file editions are built by scripts/build-edition.mjs.
// base './' makes the built site work from any sub-path (GitHub Pages serves it under /solarsystemmodel/).
export default defineConfig(({ mode }) => {
  const full = mode === 'full';
  const mapsDir = resolve(process.env.SSM_MAPS_DIR || 'full-edition/maps');
  const manifestFile = join(mapsDir, 'manifest.json');
  const manifest = full && existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : null;
  if (full && !manifest) console.warn(`[full] no ${manifestFile}: run "npm run maps" and "npm run build:full" first; bodies will use their light-edition look.`);
  return {
    base: './',
    define: {
      'import.meta.env.VITE_EDITION': JSON.stringify(full ? 'full' : 'light'),
      __SSM_MAP_MANIFEST__: JSON.stringify(manifest),
    },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1500,
    },
    server: {
      // Build outputs, test artefacts and downloaded maps are not source: do not watch (or reload on) them.
      watch: { ignored: ['**/.test-build/**', '**/standalone/**', '**/full-edition/**', '**/map-sources/**', '**/.cache/**', '**/docs/**'] },
    },
    plugins: [{
      // serve maps/<key>.js from the packed-maps folder in development
      name: 'ssm:serve-maps',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/maps', (req, res, next) => {
          const file = normalize(join(mapsDir, decodeURIComponent((req.url || '').split('?')[0])));
          if (!file.startsWith(mapsDir) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; res.end('no such map'); return; }
          res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'text/javascript');
          createReadStream(file).pipe(res);
        });
      },
    }],
  };
});
