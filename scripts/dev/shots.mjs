// Development tool: take the standard set of scenic screenshots (the gate pictures of the scenic-edition brief),
// each from a camera placed by date, body, and the surface point it looks down on.
//
//   node scripts/dev/shots.mjs --target full --out docs/screenshots/scenic [--only earth-day,saturn] [--look scenic]
//                              [--size 1600x900] [--format jpg] [--wait 7000] [--no-ui] [--set stage1]
//
// The camera direction is worked out here, in Node, from the body's rotation model, and handed to the page as a
// plain direction. That way the same view can be taken from any build, including the original v0.3.0 build that
// knows nothing about rotation (for the before-and-after sheet):
//   node scripts/dev/shots.mjs --target "<path to the v0.3.0 SolarSystem.html>" --look chart --out <dir>
import { spawnSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import sharp from 'sharp';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getBody, getBodyFrame, getPosition } from '../../src/sim/ephemeris.js';
import { lonLatToDirection } from '../../src/astro/rotation.js';
import { parseDateToJd, formatJd } from '../../src/astro/time.js';

initEphemeris(buildCatalog());
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const flag = (name) => process.argv.includes(`--${name}`);

/**
 * The views. `at` = [east longitude, latitude] of the surface point under the camera, or `sunward: degrees` to place
 * the camera that many degrees round from the Sun's direction (0 = Sun behind the camera, 180 = looking at the Sun
 * past the body), tilted `north` degrees toward the body's north pole. `radii` = camera distance in body radii.
 * `eval` runs in the page after the view is set (new builds only).
 */
export const VIEWS = {
  stage1: [
    // framed like Apollo 17's "Blue Marble" (AS17-148-22727, 7 December 1972, 05:39 UT, about 29,000 km out)
    { name: '01-earth-day', body: 'earth', date: '2026-12-07 05:40', at: [38, -27], radii: 5.5, caption: 'Earth: Africa, Arabia and Antarctica in daylight, framed like Apollo 17\'s Blue Marble' },
    { name: '02-earth-night', body: 'earth', date: '2026-12-22 20:00', sunward: 150, north: 25, radii: 3.2, caption: 'Earth: city lights on the night side, a thin sunlit crescent' },
    { name: '03-moon', body: 'moon', date: '2026-12-17 12:00', at: [0, 0], radii: 4.4, caption: 'The Moon near first quarter, near side' },
    { name: '04-mars', body: 'mars', date: '2026-12-22 03:00', at: [250, 10], radii: 4.0, caption: 'Mars: Tharsis and Olympus Mons' },
    // 2026-12-22 12:30 UT: Io and Europa both cast their shadows on Jupiter (a double shadow transit, found with .cache-free search: the
    // moons' fitted orbits put Io at inferior conjunction at 12:43 and Europa at 12:14)
    { name: '05-jupiter', body: 'jupiter', date: '2026-12-22 12:30', sunward: 14, north: 3, radii: 4.2, caption: 'Jupiter with the shadows of Io and Europa on its cloud tops' },
    // in 2026 the Sun is 10.8 degrees SOUTH of the ring plane: the south face of the rings is the sunlit one
    { name: '06-saturn', body: 'saturn', date: '2026-12-22 00:00', sunward: 32, north: -20, radii: 8.5, caption: 'Saturn: the sunlit face of the rings, the planet\'s shadow on them and their shadow on the planet' },
    // inside Saturn's shadow: the Sun is 10.8 degrees south of the ring plane, so the anti-solar direction is 10.8 north
    { name: '07-saturn-backlit', body: 'saturn', date: '2026-12-22 00:00', sunward: 179.2, north: 11.3, radii: 6.5, caption: 'In Saturn\'s shadow: the rings backlit, the Sun hidden behind the planet' },
    { name: '08-titan', body: 'titan', date: '2026-12-22 00:00', sunward: 70, north: 10, radii: 4.0, caption: 'Titan: orange haze' },
    { name: '09-io', body: 'io', date: '2026-12-22 06:00', sunward: 25, north: 5, radii: 4.0, caption: 'Io' },
    { name: '10-pluto', body: 'pluto', date: '2026-12-22 00:00', at: [165, 28], lit: true, radii: 4.2, caption: 'Pluto: Sputnik Planitia, the bright heart' },
    { name: '11-neptune', body: 'neptune', date: '2026-12-22 00:00', sunward: 40, north: 15, radii: 4.5, caption: 'Neptune, exposed automatically for sunlight 900 times weaker than at Earth' },
    { name: '12-sun', body: 'sun', date: '2026-12-22 00:00', at: [0, 8], radii: 4.6, caption: 'The Sun: a white disc with a darker, warmer limb (the spots and granulation are generated)' },
  ],
};

/**
 * The date of a view (JD). With `lit: true` the date is moved, within one turn of the world after `date`, to when the
 * Sun stands highest over the point `at`, so the place is in daylight.
 */
export function viewJd(v) {
  const jd0 = parseDateToJd(v.date);
  if (!v.lit || !v.at) return jd0;
  const turn = Math.abs(getBody(v.body).rotationHours || 24) / 24;
  let best = jd0, bestDot = -2;
  for (let k = 0; k < 192; k++) {
    const jd = jd0 + (turn * k) / 192;
    const d = lonLatToDirection(getBodyFrame(v.body, jd), v.at[0], v.at[1]);
    const p = getPosition(v.body, jd), n = Math.hypot(p[0], p[1], p[2]);
    const dot = -(d[0] * p[0] + d[1] * p[1] + d[2] * p[2]) / n;
    if (dot > bestDot) { bestDot = dot; best = jd; }
  }
  return best;
}

/** Unit vector from the body toward the camera for a view, in ecliptic axes. */
export function cameraDirection(v) {
  const jd = viewJd(v);
  const frame = getBodyFrame(v.body, jd);
  if (v.at) return lonLatToDirection(frame, v.at[0], v.at[1]);
  const p = getPosition(v.body, jd);
  const n = Math.hypot(p[0], p[1], p[2]);
  const toSun = [-p[0] / n, -p[1] / n, -p[2] / n];
  // rotate the Sun's direction about the body's pole by `sunward`, then tilt toward the pole by `north`
  const z = frame.z;
  const a = (v.sunward * Math.PI) / 180, b = ((v.north ?? 0) * Math.PI) / 180;
  const dotz = toSun[0] * z[0] + toSun[1] * z[1] + toSun[2] * z[2];
  const eq = [toSun[0] - dotz * z[0], toSun[1] - dotz * z[1], toSun[2] - dotz * z[2]];
  const en = Math.hypot(...eq) || 1;
  const e1 = eq.map((x) => x / en);
  const e2 = [z[1] * e1[2] - z[2] * e1[1], z[2] * e1[0] - z[0] * e1[2], z[0] * e1[1] - z[1] * e1[0]];
  const h = [0, 1, 2].map((k) => e1[k] * Math.cos(a) + e2[k] * Math.sin(a));
  return [0, 1, 2].map((k) => h[k] * Math.cos(b) + z[k] * Math.sin(b));
}

async function main() {
  const set = VIEWS[arg('set', 'stage1')];
  const only = arg('only', '').split(',').filter(Boolean);
  const outDir = resolve(ROOT, arg('out', 'docs/screenshots/scenic'));
  const target = arg('target', 'full');
  const look = arg('look', 'scenic');
  const format = arg('format', 'jpg');
  mkdirSync(outDir, { recursive: true });
  for (const v of set) {
    if (only.length && !only.some((o) => v.name.includes(o))) continue;
    const dir = cameraDirection(v);
    const km = v.radii * getBody(v.body).radiusKm;
    const png = join(outDir, `${v.name}.png`);
    // `look` and the other options are set through the store where the build has them; the v0.3.0 build ignores them
    // gate pictures are taken clean: no names and none of the user's markers or paths (--labels keeps them)
    const clean = flag('labels') ? '' : "const st = window.__ssm.store; st.set({ scenicToggles: { ...st.get().scenicToggles, labels: false, custom: false } });";
    const evalJs = `try { window.__ssm.store.set({ look: ${JSON.stringify(look)}, quality: 'high' }); ${clean} } catch (e) {} ${v.eval ?? ''}`;
    const args = [join(ROOT, 'scripts/dev/screenshot.mjs'), '--target', target, '--out', png, '--gpu', '--size', arg('size', '1600x900'),
      '--date', formatJd(viewJd(v), { seconds: true }).replace(' UTC', ''), '--focus', v.body, '--no-select', '--distance-km', String(km), '--dir', dir.map((x) => x.toFixed(6)).join(','),
      '--eval', evalJs, '--wait', arg('wait', '7000')];
    if (!flag('ui')) args.push('--hide-ui');
    const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    process.stdout.write(r.stdout.replace(/\n$/, '') + '\n');
    if (r.status !== 0) process.stdout.write(`  (problems reported for ${v.name})\n${r.stderr}`);
    if (format === 'jpg' && existsSync(png)) {
      await sharp(png).jpeg({ quality: 88, mozjpeg: true }).toFile(join(outDir, `${v.name}.jpg`));
      rmSync(png);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
