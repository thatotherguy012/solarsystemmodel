// A saved story opened in a fresh process: nothing is remembered from the visit that saved it, as after closing the
// browser. Run as a program by a test (tests/numeric/delete-rule.test.mjs, tests/numeric/set-aside.test.mjs):
//   node tests/lib/reopen-job.mjs <file>
// <file> holds { doc, dates }: a scenario document as it was saved, and dates to say where everything is at. Prints
// one line of JSON: { ok, errors, problems: [why...], at: { id: [[x, y, z] per date] }, text } (`text`: the objects'
// motions as they stand after reading, for a comparison with the visit that saved them).
import { readFileSync } from 'node:fs';
import { installPretendBrowser } from './pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { computeTrajectoryNow } = await import('../../src/sim/trajectory.js');
const { validateScenario } = await import('../../src/sim/scenario.js');
initEphemeris(buildCatalog());

/** Every trip worked out in full (the background jobs, done now): those of the objects, and of the courses kept for deleted ones. */
export function settleAll(ctx, C_ = C, now = computeTrajectoryNow) {
  for (let pass = 0; pass < 3; pass++) {
    const all = new Map([...ctx.byId.values()].map((o) => [o.id, o]));
    if (C_.keptDef) for (const o of ctx.byId.values()) for (const n of C_.keptRefsOf(o.motion)) { const g = C_.keptDef(n); if (g) all.set(g.id, g); }
    for (const o of all.values()) {
      if (o.motion?.kind !== 'route' || C_.isSetAside(o.id, ctx)) continue;
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        if (o.motion.stops[i].departJd == null || (o.motion.stops[i + 1].aborted ?? o.motion.stops[i + 1]).arriveJd == null) continue;
        const leg = C_.legData(o, i, ctx);
        if (leg.thrustParams) now('thrust', leg.thrustParams);
        if (leg.nbodyParams) now('ballistic', leg.nbodyParams);
        if (leg.driftParams) now('drift', leg.driftParams);
      }
      const d = C_.terminalDrift(o, ctx);
      if (d && d.r) C_.driftResult(d) ?? now('drift', { key: `${d.t.toFixed(7)}|${d.r.map((x) => x.toFixed(11)).join(',')}|${d.v.map((x) => x.toFixed(13)).join(',')}`, r0: d.r, v0: d.v, t0: d.t });
    }
    ctx.posCache.clear();
  }
}

if (process.argv[2]) {
  const { doc, dates } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const res = validateScenario(doc);
  const out = { ok: !!res.ok, errors: res.errors ?? [], problems: [], at: {}, text: '' };
  if (res.ok) {
    const ctx = C.createContext(res.scenario.objects);
    C.checkTrips(ctx);
    settleAll(ctx);
    C.checkTrips(ctx);
    out.problems = [...ctx.problems.values()].map((p) => p.why);
    for (const o of res.scenario.objects) out.at[o.id] = dates.map((t) => C.positionOf(o.id, t, ctx));
    out.text = JSON.stringify(res.scenario.objects.map((o) => o.motion));
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exit(0);
}
