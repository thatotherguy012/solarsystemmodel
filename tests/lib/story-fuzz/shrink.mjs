// Shortens a failing sequence: leaves out events, then shortens and evens out the times, as long as the same rule still breaks
// in the same way.
import { replay } from './play.mjs';

const ORDINARY = 4000;
/** @param {(violation:Object, game:Object)=>boolean} same  is this the failure being shortened? */
export async function shrink(loader, ops, same, opts = {}, budget = 900) {
  const o = { ...opts, stop: (g) => g.truth.violations.some((v) => same(v, g)) };
  let runs = 0;
  const fails = async (list) => { if (++runs > budget) return false; try { return o.stop(await replay(loader, list, o)); } catch { return false; } };
  if (!(await fails(ops))) return null;
  let best = ops;
  const drop = async () => {
    let any = false;
    for (let size = Math.max(1, best.length >> 1); size >= 1; size = size === 1 ? 0 : size >> 1) {
      for (let i = best.length - size; i >= 0; i -= size) {
        const list = [...best.slice(0, i), ...best.slice(i + size)];
        if (list.length && (await fails(list))) { best = list; any = true; }
      }
    }
    return any;
  };
  const pairs = async () => { // two events that only go together (a fault and its end, opening and closing a tab)
    let any = false;
    for (let i = best.length - 2; i >= 0; i--) for (let j = Math.min(best.length - 1, i + 6); j > i; j--) {
      const list = best.filter((_, k) => k !== i && k !== j);
      if (await fails(list)) { best = list; any = true; break; }
    }
    return any;
  };
  const simplify = async () => {
    let any = false;
    const tryOut = async (i, change) => { const was = best[i]; const now = { ...was, ...change }; if (JSON.stringify(was) === JSON.stringify(now)) return; const list = best.with(i, now); if (await fails(list)) { best = list; any = true; } };
    for (let i = 0; i < best.length; i++) {
      if (best[i].after !== ORDINARY) await tryOut(i, { after: ORDINARY });
      if (best[i].after > 25_000) await tryOut(i, { after: 25_000 });
      if (best[i].op === 'edit' && best[i].kind !== 'change') await tryOut(i, { kind: 'change' });
      if (best[i].edits > 1) await tryOut(i, { edits: 1 });
      if (best[i].stale) await tryOut(i, { stale: false });
      if (best[i].permission) await tryOut(i, { permission: false });
      if (best[i].old) await tryOut(i, { old: false });
    }
    return any;
  };
  for (let round = 0; round < 6 && runs < budget; round++) { const a = await drop(), b = await simplify(), c = await pairs(); if (!a && !b && !c) break; }
  const game = await replay(loader, best, o);
  return { ops: best, game, violation: game.truth.violations.find((v) => same(v, game)), runs };
}
