// Build one edition of the app as a single self-contained HTML file (DESIGN.md section 1).
//
//   node scripts/build-edition.mjs --edition light [--out standalone]
//   node scripts/build-edition.mjs --edition full  [--out full-edition]
//   ... --no-story-file   a build that cannot reach a file of the user's at all (see src/sim/fileAccess.js, STORY_FILE_ON):
//                         no "Save to a file…", no "Open a story file…", no label for it, no remembered file looked at.
//                         The story is kept in the browser, with its earlier copies, as in every build.
//
//   light  -> <out>/SolarSystem.html, nothing else: no images, opens by double-click.
//   full   -> <out>/SolarSystem.html next to <out>/maps/ (which must already hold the packed maps and
//             maps/manifest.json; `npm run build:full` packs them first). The manifest is inlined into the HTML, so
//             the page knows which maps exist without reading a file. The maps/ folder is never emptied here.
//
// All of the app's own code, styles and data are inlined (vite-plugin-singlefile), as a double-clicked page
// cannot load ES modules from disk.
import { build } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { existsSync, readFileSync, renameSync, statSync, readdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = 'SolarSystem.html';
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const edition = arg('edition', 'light');
if (!['light', 'full'].includes(edition)) { console.error('--edition must be light or full'); process.exit(2); }
const outDir = resolve(ROOT, arg('out', edition === 'full' ? 'full-edition' : 'standalone'));
const quiet = process.argv.includes('--quiet');
const storyFile = !process.argv.includes('--no-story-file');

let manifest = null;
if (edition === 'full') {
  const file = join(outDir, 'maps', 'manifest.json');
  if (!existsSync(file)) {
    console.error(`No ${file}.\nThe full edition needs its packed maps first: run "npm run maps" (downloads and prepares them), then "npm run build:full".`);
    process.exit(1);
  }
  manifest = JSON.parse(readFileSync(file, 'utf8'));
}

await build({
  root: ROOT,
  configFile: false,
  base: './',
  publicDir: false,
  logLevel: quiet ? 'warn' : 'info',
  define: {
    'import.meta.env.VITE_EDITION': JSON.stringify(edition),
    'import.meta.env.VITE_STORY_FILE': JSON.stringify(storyFile ? 'on' : 'off'),
    __SSM_MAP_MANIFEST__: JSON.stringify(manifest),
  },
  build: {
    target: 'es2022',
    outDir,
    // the full edition's maps/ folder lives in the output folder: never wipe it
    emptyOutDir: edition === 'light',
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
  },
  plugins: [viteSingleFile()],
});
renameSync(join(outDir, 'index.html'), join(outDir, OUT_FILE));

// The full edition carries its map credits with it: the Help dialog points at this file, and a picture saved from the
// app needs the credit when it is published.
if (edition === 'full' && existsSync(join(ROOT, 'docs', 'MAP-CREDITS.md'))) copyFileSync(join(ROOT, 'docs', 'MAP-CREDITS.md'), join(outDir, 'MAP-CREDITS.md'));

// ---- report sizes and enforce the limits of DESIGN.md section 1 (megabytes of a million bytes, as the report states them)
const MB = 1e6;
const htmlBytes = statSync(join(outDir, OUT_FILE)).size;
const problems = [];
if (edition === 'light') {
  if (htmlBytes > 3 * MB) problems.push(`light edition is ${(htmlBytes / MB).toFixed(2)} MB (limit 3 MB)`);
  console.log(`light edition: ${join(outDir, OUT_FILE)}  ${(htmlBytes / MB).toFixed(2)} MB (limit 3 MB)`);
} else {
  let total = htmlBytes, biggest = { name: OUT_FILE, bytes: htmlBytes }, count = 1;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name), st = statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      if (p === join(outDir, OUT_FILE) || p === join(outDir, 'SIZE.txt')) continue;
      total += st.size; count++;
      if (st.size > biggest.bytes) biggest = { name: p.slice(outDir.length + 1), bytes: st.size };
    }
  };
  walk(outDir);
  if (total > 400 * MB) problems.push(`full edition is ${(total / MB).toFixed(1)} MB (limit 400 MB)`);
  if (biggest.bytes > 40 * MB) problems.push(`${biggest.name} is ${(biggest.bytes / MB).toFixed(1)} MB (limit 40 MB per file)`);
  console.log(`full edition: ${outDir}  ${count} files, ${(total / MB).toFixed(1)} MB (limit 400 MB); largest ${biggest.name} ${(biggest.bytes / MB).toFixed(1)} MB (limit 40 MB); HTML ${(htmlBytes / MB).toFixed(2)} MB`);
  writeFileSync(join(outDir, 'SIZE.txt'), `files ${count}\ntotal bytes ${total}\nlargest ${biggest.name} ${biggest.bytes}\nhtml ${htmlBytes}\n`);
}
// Which kind of build this is, said plainly and last, so that one can never be taken for the other.
console.log(storyFile ? 'scenario file: ON (Save to a file… and Open a scenario file… are in this build)'
  : 'scenario file: OFF. This build cannot reach a file of the user\'s: no "Save to a file…", no "Open a scenario file…", no label for it. The scenario is kept in the browser only.');
if (problems.length) { console.error(`SIZE LIMIT EXCEEDED: ${problems.join('; ')}`); process.exit(1); }
