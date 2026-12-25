// The random-sequence tester for the story file, from the command line. Examples:
//   node cli.mjs                                   2000 sequences from seed 1, then the shortest example of each failure
//   node cli.mjs --seeds 200000 --from 1000000     more, elsewhere
//   node cli.mjs --minutes 120                     as many as fit in two hours
//   node cli.mjs --seed 1997                       one sequence, told step by step, with every rule it breaks
//   node cli.mjs --teeth                           which of the reviews' findings random search alone finds
//   --src <folder>      the src folder of the code to test
//   --ops             also print the sequences as data
//   --length <n>        events in a sequence (50)
//   --only <text>       only failures whose name contains this
//   --shrink <n>        how many examples of each failure are shortened, to print the shortest (4); 0: none
//   --allow <a,b>       names of failures to leave out (for work in progress), e.g. saved-lag
//   --no-faults         nothing goes wrong: only people, tabs, the second computer and Explorer act
//   --picker-empties    choosing an existing file in the Save dialog empties it, as Chromium very probably does
// Ends with code 1 when a rule was broken. The interface (which button is there, what it calls) is in tab.mjs for the engine
// up to e34e6c6 and in tab-round3.mjs for the rebuilt one; which is used is seen from the engine's functions.
import { makeLoader } from './loader.mjs';
import { playRandom } from './play.mjs';
import { shrink } from './shrink.mjs';
import { sourceFolder } from './source.mjs';
import { blindSpots } from './healthy.mjs';
import { FINDINGS } from './findings.mjs';

process.env.TZ = 'UTC';
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const value = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const src = sourceFolder(value('src'));
const length = Number(value('length', 50)), only = value('only', ''), allow = value('allow', '').split(',').filter(Boolean);
const opts = { pickerEmpties: flag('picker-empties'), faults: !flag('no-faults') };
const loader = await makeLoader(src);
const wantedClass = (c) => c.includes(only) && !allow.some((a) => c.startsWith(a));
const tell = (game) => game.steps.map((s, i) => `   ${String(i + 1).padStart(2)}. ${s}`).join('\n');

if (value('seed')) {
  const { game, ops } = await playRandom(loader, Number(value('seed')), length, opts);
  console.log(tell(game));
  for (const x of game.truth.windows) console.log(`\nthe unavoidable window, ${x.kind}, ${x.ms} ms: ${x.text}`);
  for (const v of game.truth.violations.filter((x) => wantedClass(x.cls))) console.log(`\nafter step ${v.step}, rule ${v.rule}  [${v.cls}]\n   ${v.text}`);
  if (flag('ops')) console.log(ops.map((o) => JSON.stringify(o)).join('\n'));
  process.exit(0);
}

const from = Number(value('from', 1)), teeth = flag('teeth');
const count = Number(value('seeds', value('minutes') ? 1e9 : 2000)), until = value('minutes') ? Date.now() + 60_000 * Number(value('minutes')) : Infinity;
const groups = new Map(); // name -> { rule, seeds, same }
const windows = new Map();
let done = 0, broken = 0, crashes = 0; const t0 = Date.now();
const total = { steps: 0 };
for (let seed = from; seed < from + count && Date.now() < until; seed++) {
  let game;
  try { ({ game } = await playRandom(loader, seed, length, opts)); } catch (e) { crashes++; if (crashes < 4) console.log(`the TESTER failed at seed ${seed}: ${e.stack}`); continue; }
  done++;
  total.steps += game.steps.length; for (const [k, n] of Object.entries(game.truth.stats)) total[k] = (total[k] ?? 0) + n;
  for (const x of game.truth.windows) { const k = windows.get(x.kind) ?? { n: 0, min: Infinity, max: 0, eg: x.text, seed }; k.n++; k.min = Math.min(k.min, x.ms); k.max = Math.max(k.max, x.ms); windows.set(x.kind, k); }
  const names = new Map();
  if (teeth) { for (const f of FINDINGS) { const v = game.truth.violations.find((x) => f.is(x, game)); if (v) names.set(f.id, { rule: f.title, same: f.is }); } } else for (const v of game.truth.violations) if (wantedClass(v.cls)) names.set(v.cls, { rule: v.rule, same: (x) => x.cls === v.cls });
  if (names.size) broken++;
  for (const [n, g] of names) { if (!groups.has(n)) groups.set(n, { ...g, seeds: [] }); groups.get(n).seeds.push(seed); }
  if (done % 5000 === 0) console.error(`${done} sequences, ${((Date.now() - t0) / 1000).toFixed(0)} s, ${groups.size} kinds of failure`);
}
console.log(`${done} sequences (seeds ${from} to ${from + done + crashes - 1}), ${total.steps} events, ${total.writes} writes of a story file, ${total.questions + total.behind} questions (${total.defaults} with a highlighted button), ${total.checks} checks, ${((Date.now() - t0) / 1000).toFixed(0)} s.`);
console.log(broken ? `${broken} sequences broke a rule, in ${groups.size} different ways.\n` : 'No rule was broken.\n');
if (windows.size) console.log('Not failures: the unavoidable window (a change arrives after the last look at the file and before the swap)');
for (const [kind, k] of windows) console.log(`   ${kind}: ${k.n} times, the window ${k.min} to ${k.max} ms long; first at seed ${k.seed}: ${k.eg}`);
if (windows.size) console.log('');
const blind = flag('no-faults') ? [] : blindSpots(total, done, { undo: !!loader.probe('store.js').history });
if (blind.length) console.log(`THE TESTER MAY BE BLIND: too little of\n${blind.map((l) => `   ${l}`).join('\n')}\n`);
const order = teeth ? FINDINGS.map((f) => f.id).filter((id) => groups.has(id)) : [...groups.keys()].sort((a, b) => (groups.get(a).rule + a < groups.get(b).rule + b ? -1 : 1));
const tries = Number(value('shrink', 4));
for (const name of order) {
  const g = groups.get(name);
  console.log(`== ${name}  (${g.rule}): ${g.seeds.length} of ${done} sequences; seeds ${g.seeds.slice(0, 6).join(', ')}`);
  let best = null;
  for (const seed of g.seeds.slice(0, tries)) {
    const { ops } = await playRandom(loader, seed, length, opts);
    const r = await shrink(loader, ops, g.same, opts);
    if (r && (!best || r.ops.length < best.ops.length)) best = { ...r, seed };
  }
  if (best) { console.log(`   shortest example, from seed ${best.seed}:\n${tell(best.game)}\n   => rule ${best.violation.rule}  [${best.violation.cls}]\n      ${best.violation.text}`); if (flag('ops')) console.log(JSON.stringify(best.ops)); }
  console.log('');
}
if (teeth) for (const f of FINDINGS) if (!groups.has(f.id)) console.log(`== ${f.id} NOT FOUND (${f.title})`);
process.exit(broken || crashes ? 1 : 0);
