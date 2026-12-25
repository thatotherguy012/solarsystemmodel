// Gives every pretend tab its own copy of the tool's modules.
//
// In a browser each tab runs the modules afresh: its own variables, its own localStorage object, timers and clock.
// Here the source of each module that holds such state (src/sim/*.js, except the pure calculating ones) is turned into
// a function once, and that function is called anew for every tab and every visit, with the tab's own window,
// localStorage, indexedDB, setTimeout, Date and so on as its parameters. The engine's text is not changed except for
// the words `import` and `export`. (Workers would be as faithful but could not share one pretend clock; importing with
// "?tab=2" would never free the memory of closed tabs, and would leave all tabs with the same globals.)
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Pure calculation: one instance serves all tabs (nothing about a story is remembered in them). */
const SHARED_SIM = new Set(['ephemeris.js', 'custom.js', 'trajectory.js', 'legPhysics.js']);
/** What each module function is given. The last ones are deliberately undefined: they would run outside the pretend clock. */
const PARAMS = ['__need', '__meta', 'globalThis', 'window', 'self', 'document', 'location', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'Math', 'performance', 'crypto',
  'fetch', 'BroadcastChannel', 'MessageChannel', 'setImmediate', 'requestIdleCallback', 'requestAnimationFrame', 'Worker'];

export async function makeLoader(srcDir) {
  const src = path.resolve(srcDir);
  const sim = path.join(src, 'sim');
  const compiled = new Map(); // file -> { fn, deps }
  const shared = new Map(); // file -> namespace
  const perTab = (file) => path.dirname(file) === sim && !SHARED_SIM.has(path.basename(file));

  /** file name -> the lines on which its functions begin: [[line, name]] */
  const starts = new Map();
  const shift = new Map();

  async function compile(file, from = []) {
    if (compiled.has(file) || shared.has(file)) return;
    if (from.includes(file)) throw new Error(`loader: circular import ${[...from, file].map((f) => path.basename(f)).join(' -> ')}`);
    if (!existsSync(file)) throw new Error(`loader: ${file} does not exist`);
    if (!perTab(file)) {
      if (/from\s+'\.{1,2}\/(?:sim\/)?(store|scenario|storyFile|fileAccess|migrate)\.js'/.test(readFileSync(file, 'utf8'))) throw new Error(`loader: ${file} is shared between tabs but uses a module that belongs to one tab`);
      shared.set(file, await import(pathToFileURL(file).href));
      return;
    }
    let text = readFileSync(file, 'utf8');
    starts.set(path.basename(file), text.split('\n').flatMap((l, i) => { const m = /^(?:export\s+)?(?:async\s+)?(?:function\s*\*?|const)\s+(\w+)/.exec(l); return m ? [[i + 1, m[1]]] : []; }));
    const deps = [], names = [];
    const at = (spec) => path.resolve(path.dirname(file), spec);
    text = text.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"][^;\n]*;/gm, (all, what, spec) => {
      const target = at(spec); deps.push(target);
      const need = `__need(${JSON.stringify(target)})`;
      const lines = '\n'.repeat((all.match(/\n/g) ?? []).length); // (line numbers stay as in the source)
      if (what.startsWith('{')) return `const ${what.replace(/\s+as\s+/g, ': ').replace(/\n/g, ' ')} = ${need};${lines}`;
      const star = /^\*\s+as\s+(\w+)$/.exec(what);
      if (star) return `const ${star[1]} = ${need};${lines}`;
      if (/^\w+$/.test(what)) return `const ${what} = ${need}.default;${lines}`;
      throw new Error(`loader: cannot read "import ${what}" in ${file}`);
    });
    text = text.replace(/^import\s+['"][^'"]+['"];?/gm, '');
    text = text.replace(/^export\s+((?:async\s+)?function\s*\*?|const|let|class)\s+([\w$]+)/gm, (_all, kind, name) => { names.push([name, name]); return `${kind} ${name}`; });
    text = text.replace(/^export\s*\{([^}]*)\}\s*;?/gm, (_all, list) => {
      for (const part of list.split(',').map((s) => s.trim()).filter(Boolean)) { const [a, b] = part.split(/\s+as\s+/); names.push([b ?? a, a]); }
      return '';
    });
    const left = /^(?:import|export)\b.*$/m.exec(text);
    if (left) throw new Error(`loader: cannot read "${left[0].slice(0, 80)}" in ${file}`);
    text = text.replace(/\bimport\.meta\b/g, '__meta');
    const probeLine = text.split('\n').length + 1; // (the source's own line numbers; what the engine reports is compared with this)
    const body = `'use strict';${text}\nconst __probe = new Error().stack;\nreturn { __probe, ${names.map(([out, inner]) => `get ${JSON.stringify(out)}() { return ${inner}; }`).join(', ')} };\n//# sourceURL=${path.basename(file)}`;
    for (const d of deps) await compile(d, [...from, file]);
    compiled.set(file, { fn: new Function(...PARAMS, body), probeLine });
  }

  const { buildCatalog } = await import(pathToFileURL(path.join(src, 'data', 'catalog.js')).href);
  const { initEphemeris } = await import(pathToFileURL(path.join(sim, 'ephemeris.js')).href);
  initEphemeris(buildCatalog());
  for (const f of ['storyFile.js', 'scenario.js', 'store.js']) await compile(path.join(sim, f));

  return {
    src,
    /** The name of the engine's function that holds this line of the running code. */
    functionAt(file, line) { let name = null; for (const [from, n] of starts.get(file) ?? []) { if (from > line - (shift.get(file) ?? 0)) break; name = n; } return name; },
    /** The engine's exports, to see which functions it has (run once with nothing around it). */
    probe(name) { return this.instantiate({ setTimeout: () => ({}), clearTimeout() {}, Date, Math, performance: { now: () => 0 } })(name); },
    /** Run the modules for one tab. `env`: that tab's globals. @returns {(name:string)=>Object} module by file name */
    instantiate(env) {
      const made = new Map();
      const args = PARAMS.slice(2).map((p) => env[p]);
      const need = (file) => {
        if (shared.has(file)) return shared.get(file);
        if (!made.has(file)) {
          const c = compiled.get(file), base = path.basename(file);
          made.set(file, c.fn(need, { env: {} }, ...args));
          if (!shift.has(base)) shift.set(base, Number(new RegExp(`${base.replace('.', '\\.')}:(\\d+)`).exec(made.get(file).__probe)?.[1] ?? c.probeLine) - c.probeLine);
        }
        return made.get(file);
      };
      return (name) => need(path.join(sim, name));
    },
  };
}
