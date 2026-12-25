// Random sequences against the story file: several tabs, an older copy of the tool, a laptop with the same tool, a second
// computer that does worse things to the file, Explorer, and
// faults at any moment, with everything that must always hold checked after every event (see lib/truth.mjs).
//   STORY_SEEDS=5000    how many sequences (1000: about 40 seconds)      STORY_FROM=1       the first seed
//   STORY_MINUTES=120   run for so long instead                          STORY_ALLOW=a,b    kinds of failure left out
// To see one failure told step by step, or to hunt longer: node story-file-fuzz.mjs (its first lines say how).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

process.env.TZ = 'UTC';
const lib = [new URL('../lib/story-fuzz/', import.meta.url), new URL('./lib/', import.meta.url)].find((u) => existsSync(new URL('play.mjs', u)));
const [{ makeLoader }, { playRandom }, { shrink }, { sourceFolder }, { blindSpots }] = await Promise.all(['loader', 'play', 'shrink', 'source', 'healthy'].map((n) => import(new URL(`${n}.mjs`, lib))));
const E = process.env, from = Number(E.STORY_FROM ?? 1), minutes = Number(E.STORY_MINUTES ?? 0), count = minutes ? Infinity : Number(E.STORY_SEEDS ?? 1000);
let ran = null; // what the sequences came across, for the second test
const allow = (E.STORY_ALLOW ?? '').split(',').filter(Boolean), counts = (v) => !allow.some((a) => v.cls.startsWith(a));

test('random sequences: no story is lost, "saved" is true, nothing is overwritten unasked', { timeout: (minutes + 10) * 60_000 }, async () => {
  const loader = await makeLoader(sourceFolder()), end = minutes ? Date.now() + minutes * 60_000 : Infinity;
  const kinds = new Map(), did = {};
  let n = 0;
  for (let seed = from; n < count && Date.now() < end; seed++, n++) {
    const { ops, game } = await playRandom(loader, seed, 50, {});
    for (const [k, x] of Object.entries(game.truth.stats)) did[k] = (did[k] ?? 0) + x;
    for (const v of game.truth.violations) if (counts(v)) { if (!kinds.has(v.cls)) kinds.set(v.cls, { seed, ops, n: 0 }); kinds.get(v.cls).n++; }
  }
  ran = { did, n, undo: !!loader.probe('store.js').history };
  const told = [];
  for (const [cls, k] of kinds) {
    if (told.length >= 5) { told.push(`${cls}: ${k.n} times, first at seed ${k.seed}`); continue; }
    const r = await shrink(loader, k.ops, (v) => v.cls === cls, {}, 400);
    told.push(`${cls}: ${k.n} times, first at seed ${k.seed}\n${(r?.game.steps ?? []).map((s, i) => `   ${i + 1}. ${s}`).join('\n')}\n   => rule ${r?.violation.rule}: ${r?.violation.text}`);
  }
  assert.equal(kinds.size, 0, `\n${n} random sequences broke rules in ${kinds.size} ways:\n\n${told.join('\n\n')}\n`);
});

test('the tester is not blind: the sequences reached every interesting moment as often as a healthy run does', () => {
  assert.ok(ran, 'the sequences did not run');
  const less = blindSpots(ran.did, ran.n, ran);
  assert.equal(less.length, 0, `\nToo little of:\n${less.map((l) => `   ${l}`).join('\n')}\nA pass of the test above means nothing until this is explained (lib/healthy.mjs).\n`);
});
