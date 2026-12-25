// Import (file → preview → merge/replace), new/example scenario, and export. §8, §9.
import { validateScenario, applyScenario, exportScenario, exampleScenario, emptyScenario, saveNow } from '../../sim/scenario.js';
import { store, history } from '../../sim/store.js';
import { formatJd } from '../../astro/time.js';
import { openModal, confirmModal, h } from '../modal.js';
import { esc } from '../format.js';
import { migrateScenario } from '../../sim/migrate.js';
import { recoverFactions } from '../../sim/factions.js';
import { showMoonNotice } from './moonNotice.js';

/** Export the current scenario and confirm with a toast. */
export function doExport(app) {
  try {
    const name = exportScenario();
    app.toast(`Downloaded ${name}`, 'success');
  } catch (err) {
    app.toast(`The download failed: ${err.message}`, 'error');
  }
}

/** Start a new empty scenario (after a confirmation). Returns true when done. */
export async function newScenario(app) {
  if (!(await confirmModal('New scenario', `Clear all custom objects and events and start an empty scenario? The present one is kept among the earlier copies first (click the scenario's name at the top, then Go back to an earlier copy…).${app.storyFile?.fileSentence() ?? ''}`, 'Clear'))) return false;
  // the present story is kept as a copy (checked), and the story file is let go: a different story never goes into it
  if (app.storyFile && !(await app.storyFile.beforeReplacing('Before a new empty scenario was started'))) return false;
  applyScenario(emptyScenario(), 'replace');
  saveNow();
  app.afterScenarioLoad();
  app.toast(`Started a new empty scenario.${app.storyFile ? " The one before is among the earlier copies (click the scenario's name at the top)." : ''}`, 'success', 7000);
  return true;
}

/** Replace the current scenario with the example (after a confirmation). Returns true when done. */
export async function loadExample(app) {
  if (!(await confirmModal('Load example', `Replace the current scenario with the example scenario (dated relative to today)? The present one is kept among the earlier copies first (click the scenario's name at the top, then Go back to an earlier copy…).${app.storyFile?.fileSentence() ?? ''}`, 'Load example'))) return false;
  if (app.storyFile && !(await app.storyFile.beforeReplacing('Before the example scenario was loaded'))) return false;
  applyScenario(exampleScenario(), 'replace');
  saveNow();
  app.afterScenarioLoad();
  app.toast(`Loaded the example scenario.${app.storyFile ? " The one before is among the earlier copies (click the scenario's name at the top)." : ''}`, 'success', 7000);
  return true;
}

/** @param {Object} app */
export function openImport(app) {
  const body = h(`<div class="import">
    <p>Load a scenario exported from this app (<code>*.solarsystem.json</code>).</p>
    <input type="file" accept=".json,application/json" data-f="file" aria-label="Scenario file">
    <div data-f="preview" class="preview"></div>
    <div class="section-title">Start over</div>
    <div class="inline">
      <button class="btn" data-a="new">New empty scenario…</button>
      <button class="btn" data-a="example">Load example scenario…</button>
    </div>
    <p class="muted small">Your work is autosaved in this browser. ${app.storyFile?.supported() ? "To keep it in a file of your own as well, click the scenario's name at the top, then Save to a file…" : `${app.storyFile?.off ? 'To keep a file of your own as well,' : 'This browser cannot write to a file of yours. To keep one,'} click the scenario's name at the top, then Download a copy.`}</p>
  </div>`);
  const foot = h(`<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="close">Close</button>
    <button class="btn" data-a="merge" disabled>Merge into current</button><button class="btn primary" data-a="replace" disabled>Replace current</button></div>`);
  const modal = openModal({ title: 'Import scenario', body, footer: foot });
  let parsed = null;
  /** what changed when a file saved with older positions was brought up to date (see src/sim/migrate.js) */
  let moonReport = null;
  /** The factions an older version of the tool has dropped from the file, if this browser still has them: { scenario, report } (recoverFactions). */
  let back = null;
  const chosen = () => (back && body.querySelector('[data-f=back]')?.checked ? back.scenario : parsed);
  const withBack = () => (back && chosen() === back.scenario ? ` with its ${back.report.factions === 1 ? 'faction' : `${back.report.factions} factions`} put back` : '');

  body.querySelector('[data-f=file]').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    const prev = body.querySelector('[data-f=preview]');
    parsed = back = null;
    foot.querySelector('[data-a=merge]').disabled = foot.querySelector('[data-a=replace]').disabled = true;
    if (!file) { prev.innerHTML = ''; return; }
    try {
      const doc = JSON.parse(await file.text()), res = validateScenario(doc);
      if (!res.ok) { prev.innerHTML = res.errors.map((e) => `<div class="msg err">✕ ${esc(e)}</div>`).join(''); return; }
      const mig = migrateScenario(res.scenario);
      parsed = mig.scenario;
      moonReport = mig.migrated ? { from: mig.from, changes: mig.changes, kept: mig.kept, moved: mig.moved, resized: mig.resized, events: mig.events, touched: mig.touched, backedUp: false, copyStored: true, source: 'import' } : null;
      back = recoverFactions(doc, parsed);
      const types = {};
      for (const o of parsed.objects) types[o.type] = (types[o.type] || 0) + 1;
      prev.innerHTML = `<dl class="kv">
        <dt>Name</dt><dd>${esc(parsed.name)}</dd>
        <dt>Objects</dt><dd>${parsed.objects.length}${parsed.objects.length ? ` <span class="muted">(${Object.entries(types).map(([k, v]) => `${v} ${k}`).join(', ')})</span>` : ''}</dd>
        <dt>Events</dt><dd>${parsed.events.length}</dd>
        ${parsed.view?.jd ? `<dt>Saved time</dt><dd>${formatJd(parsed.view.jd)}</dd>` : ''}
      </dl>${res.errors.map((e) => `<div class="msg warn">⚠ skipped: ${esc(e)}</div>`).join('')}${back ? `
      <div class="msg warn">This file was last saved by an older version of the tool, which does not know factions and drops them. This browser still has them.<br>
      <label class="check"><input type="checkbox" data-f="back" checked> Put back ${back.report.factions === 1 ? 'the faction' : `the ${back.report.factions} factions`} (${back.report.objects} object${back.report.objects === 1 ? '' : 's'}${back.report.events ? ` and ${back.report.events} event${back.report.events === 1 ? '' : 's'}` : ''} belong${back.report.objects + back.report.events === 1 ? 's' : ''} to ${back.report.factions === 1 ? 'it' : 'them'})</label></div>` : ''}`;
      foot.querySelector('[data-a=merge]').disabled = foot.querySelector('[data-a=replace]').disabled = false;
    } catch (err) {
      prev.innerHTML = `<div class="msg err">✕ Could not read JSON: ${esc(err.message)}</div>`;
    }
  });

  foot.querySelector('[data-a=close]').addEventListener('click', () => modal.close());
  foot.querySelector('[data-a=merge]').addEventListener('click', () => {
    if (!parsed) return;
    history.step(`merge the imported “${parsed.name}”`, () => applyScenario(chosen(), 'merge')); // (one step: Ctrl+Z takes the whole import out again)
    saveNow();
    const how = withBack();
    modal.close();
    app.toast(`Merged ${parsed.objects.length} objects and ${parsed.events.length} events${how}`, 'success');
    showMoonNotice(app, moonReport);
  });
  foot.querySelector('[data-a=replace]').addEventListener('click', async () => {
    if (!parsed) return;
    if (!(await confirmModal('Replace scenario', `Replace “${store.get().scenarioName}” with “${parsed.name}”? The present one is kept among the earlier copies first (click the scenario's name at the top, then Go back to an earlier copy…).${app.storyFile?.fileSentence() ?? ''}`, 'Replace'))) return;
    if (app.storyFile && !(await app.storyFile.beforeReplacing(`“${store.get().scenarioName}”, before “${parsed.name}” was imported in its place`))) return;
    const how = withBack();
    applyScenario(chosen(), 'replace');
    saveNow();
    app.afterScenarioLoad();
    modal.close();
    app.toast(`Loaded ${parsed.name}${how}.${app.storyFile ? " The one before is among the earlier copies (click the scenario's name at the top)." : ''}`, 'success', 7000);
    showMoonNotice(app, moonReport);
  });
  body.querySelector('[data-a=new]').addEventListener('click', async () => { if (await newScenario(app)) modal.close(); });
  body.querySelector('[data-a=example]').addEventListener('click', async () => { if (await loadExample(app)) modal.close(); });
}
