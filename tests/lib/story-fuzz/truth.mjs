// The tester's own record of the truth: every version of every story, who made it out of what, and where its text is.
// Nothing in here asks the engine anything. It is told of edits by the player (play.mjs), sees every byte the engine
// puts on the pretend disk or in the pretend browser, and checks after every single event what must always hold.
import { baseOf, dirOf, GIVEN_UP_MS } from './world.mjs';

/** A "saved" label may lag this long behind an edit before it is called untrue (the shorter lag is reported apart). */
const LAG_MS = 5000;
/**
 * A browser has no "replace only if unchanged": a change that arrives between the engine's last look at the file and the
 * swap is overwritten unseen. That is no fault if the look was made just before close(), this long at most.
 */
const RACE_MS = 1000;

const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
/**
 * Fields that the tester's own second computer puts into a file and the tool under test cannot know. Only these count as
 * "a field this version does not know": whatever else stands in a document was written by the tool itself, for itself
 * (its tag, its counter, the edition of its upgrade ...), and is none of the user's. So a new field of the tool never
 * makes two equal stories look different, and there is no list of the tool's fields to keep up to date.
 */
export const FOREIGN_FIELDS = ['chapters'];

/** The story in a document as one string: name, objects, events, what is hidden, and fields this version does not know. */
export function keyOfDoc(doc) {
  const byId = (a, b) => (String(a?.id) < String(b?.id) ? -1 : 1);
  const core = stable([doc.name ?? '', doc.objects ?? [], [...(doc.events ?? [])].sort(byId)]);
  const extra = FOREIGN_FIELDS.filter((k) => k in doc).map((k) => [k, doc[k]]);
  return { core, key: `${core}|${stable([...(doc.view?.hiddenIds ?? [])].sort())}|${stable(extra)}` };
}

export class Truth {
  constructor({ strictLabel = true } = {}) {
    this.strictLabel = strictLabel;
    this.nodes = []; this.byKey = new Map(); this.leaves = new Set();
    this.textKey = new Map(); this.textNode = new Map();
    /** outside changes overwritten in the window no browser program can close: { kind, ms, text } (not failures) */
    this.windows = [];
    this.violations = []; this.seen = new Set();
    this.lineages = 0; this.dirty = false; this.cause = 'start';
    /** files he himself chose for the example, while looking at it */
    this.exampleFiles = new Set();
    this.limits = { before: 20, day: 14, damaged: 3 };
    this.copyOrder = new Map(); this.orders = 0;
    /** what the run came across (the check that the tester has not gone blind counts these) */
    this.stats = { writes: 0, checks: 0, questions: 0, defaults: 0, excused: 0, faults: 0, laptopWrites: 0, replaced: 0, copies: 0, behind: 0, undone: 0, restored: 0 };
  }

  // ---------------------------------------------------------------- versions
  /**
   * @param {Object} o doc or text; from: the version it was edited from; after: a version it was deliberately put in
   *   place of (going back to a copy); lossyOf: the tool made it by leaving something out; required: must not be lost
   */
  add({ key, core = key, from = null, after = null, lossyOf = null, what, required = true, pristine = null, lineage = null }) {
    const n = { id: this.nodes.length, key, core, what, required, pristine, from, lossyOf, sup: new Set(), cont: new Set(), supKeys: new Set(), contKeys: new Set(), at: this.world.now, released: false };
    const take = (p, sup) => {
      if (sup) { n.sup.add(p.id); n.supKeys.add(p.key); for (const i of p.sup) n.sup.add(i); for (const k of p.supKeys) n.supKeys.add(k); }
      n.cont.add(p.id); n.contKeys.add(p.key); for (const i of p.cont) n.cont.add(i); for (const k of p.contKeys) n.contKeys.add(k);
    };
    if (from) take(from, true);
    if (after) take(after, false);
    // (whatever grows out of one and the same example, or one and the same empty story, is one story, wherever it is edited)
    n.lineage = lineage ?? (from?.pristine ? (from.grown ??= ++this.lineages) : from ? from.lineage : lossyOf && !lossyOf.pristine ? lossyOf.lineage : pristine ? null : ++this.lineages);
    this.nodes.push(n);
    if (!this.byKey.has(key)) this.byKey.set(key, []);
    this.byKey.get(key).push(n);
    if (from) for (const k of n.supKeys) for (const old of this.byKey.get(k) ?? []) if (old !== n && old.key !== n.key) this.leaves.delete(old); // superseded by an edit
    if (required) this.leaves.add(n);
    this.dirty = true;
    return n;
  }
  keyOf(text) {
    let k = this.textKey.get(text);
    if (k) return k;
    try { const doc = JSON.parse(text); k = doc?.version === 1 && Array.isArray(doc.objects) ? keyOfDoc(doc) : null; } catch { k = null; }
    if (!k) k = text.trim() === '' ? { key: '', core: '' } : { key: `raw:${text}`, core: `raw:${text}` };
    this.textKey.set(text, k);
    return k;
  }
  /** Which version a text is. A text the tool made and nobody has seen before is a version with something left out. */
  nodeOf(text, tab = null) {
    if (this.textNode.has(text)) return this.textNode.get(text);
    const { key, core } = this.keyOf(text);
    let n = null;
    if (key === '') return null;
    if (tab) for (let i = tab.history.length - 1; i >= 0 && !n; i--) if (tab.history[i].key === key) n = tab.history[i];
    n ??= this.byKey.get(key)?.at(-1) ?? this.add({ key, core, lossyOf: tab?.node ?? null, required: false, what: `a version the tool made of ${tab?.node?.what ?? 'something'}` });
    this.textNode.set(text, n);
    return n;
  }
  know(text, node) { this.textNode.set(text, node); this.textKey.set(text, this.keyOf(text)); return node; }
  /** Is `a` strictly an earlier version of `b`? */
  earlier(a, b) {
    if (!a || !b || a.key === b.key || a.cont.has(b.id)) return false;
    return b.sup.has(a.id) || (b.supKeys.has(a.key) && !a.supKeys.has(b.key));
  }

  // ---------------------------------------------------------------- where every text is
  places() {
    const out = new Map();
    const put = (key, where) => { const l = out.get(key); if (l) l.push(where); else out.set(key, [where]); };
    const w = this.world;
    for (const [p, f] of w.files) put(this.keyOf(f.text).key, w.isToolDir(p) ? `the folder's earlier copies` : `the file ${baseOf(p)}`);
    for (const [p, whose] of [[w.home, ''], [w.laptop, 'the laptop: ']]) {
      for (const v of p.ls.values()) if (v.length > 20) put(this.keyOf(v).key, `${whose}the browser's storage`);
      for (const c of w.copyTexts(p)) put(this.keyOf(c.text).key, `${whose}the earlier copies`);
    }
    for (const d of w.downloads) put(this.keyOf(d).key, 'a download');
    for (const t of w.tabs) put(t.screenKey().key, `the screen of ${t.name}`);
    if (w.oldTab) put(w.oldTab.node.key, 'the screen of the old copy of the tool');
    return out;
  }
  /** Things outside the tool's power happen in fn (another computer, Explorer, the browser): what is lost there is not its doing. */
  external(fn) { this.sweep(); const r = fn(); this.sweep(true); return r; }
  sweep(release = false) {
    if (!this.dirty) return;
    this.dirty = false; this.stats.checks++;
    const there = this.places();
    for (const n of [...this.leaves]) {
      const p = there.get(n.key);
      if (p) { n.last = p; continue; }
      if (!n.last) continue; // (made a moment ago, on its way to its first place)
      this.leaves.delete(n); n.released = true;
      // (its own copy was let go by the stated limit earlier, and only a day's copy still had it: within what he was told)
      if (release || (n.pruned && n.last.every((x) => x.includes("earlier copies")))) { this.stats.excused++; continue; }
      const near = [...there.keys()].some((k) => k.startsWith(`${n.core}|`));
      this.report('1 lost', `lost:${near ? 'hidden-or-unknown-part' : 'story'}:${this.cause}`, `${n.what} cannot be found anywhere any more. It was last in ${n.last?.join(', ') ?? 'no place at all'}.`, { node: n, last: n.last, near });
    }
  }
  /** He was told that this text is about to go, and let it go: if it is only where it was found, it is not the tool's loss. */
  releaseIfOnly(node, raw) { if (node && (this.places().get(node.key) ?? []).every((p) => p === `the browser's storage`)) this.release(node); }
  release(node) { if (node) { this.leaves.delete(node); node.released = true; } }

  report(rule, cls, text, data = {}) {
    const id = `${cls}#${data.node?.id ?? ''}#${data.tab?.name ?? ''}`;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.violations.push({ rule, cls, text, at: this.world.now, step: this.step ?? 0, readHangs: data.tab?.reading != null && this.world.now - data.tab.reading > 3000, tabNo: data.tab?.no, ...data });
  }

  // ---------------------------------------------------------------- after every event
  async check(end = false) { this.sweep(); for (const t of this.world.tabs) { t.noticeScreen(); this.checkLabel(t, end); } this.sweep(); }
  checkLabel(tab) {
    if (!tab.saysSaved()) { tab.untrueSince = null; return; }
    const w = this.world, path = tab.filePath();
    if (!path) return;
    // (while he saves into another file of the very same name, the label's name does not tell which of the two it speaks of)
    if (!tab.dialogs.some((d) => d.kind.includes('already holds')) && tab.savingInto.some((p) => p && p !== path && baseOf(p) === baseOf(path))) return;
    const f = w.files.get(path), change = f ?? w.gone.get(path), look = tab.looks.get(path);
    if (change && change.by !== tab && change.seq > (look?.seq ?? -1)) { // (it cannot know before it looks again)
      tab.untrueSince = null;
      // ... but when he comes back to the tab it must look
      if (tab.returnedAt > change.at && w.now - tab.returnedAt >= LAG_MS && (look?.at ?? -1) < tab.returnedAt && tab.reading == null && (!f || this.keyOf(f.text).key !== tab.screenKey().key)) this.report('2 "saved" is not true', 'change-not-noticed-on-return', `${tab.name} still says "saved" after he has come back to it, although the file was changed from outside meanwhile: it has not looked.`, { tab });
      // ... and on a timer: an hour is more than any such timer would need
      if (w.now - Math.max(change.at, look?.at ?? 0) >= 3_600_000 && tab.reading == null && (!f || this.keyOf(f.text).key !== tab.screenKey().key)) this.report('2 "saved" is not true', 'change-not-noticed-in-an-hour', `${tab.name} still says "saved" an hour after the file was changed from outside: it does not look by itself.`, { tab });
      return;
    }
    const screen = tab.screenKey();
    const holds = f ? this.keyOf(f.text) : null;
    if (!holds || holds.key !== screen.key) {
      tab.untrueSince ??= w.now;
      const what = !holds ? 'the file is not there' : holds.core === screen.core ? 'the file has another list of hidden objects, or lacks something this version does not know' : 'the file holds something else';
      const part = holds?.core === screen.core ? ':hidden-or-unknown-part' : '';
      if (w.now - tab.untrueSince >= LAG_MS) this.report('2 "saved" is not true', `untrue-saved${part}`, `${tab.name} has said "saved" for ${Math.round((w.now - tab.untrueSince) / 1000)} s, but ${what}.`, { tab });
      else if (this.strictLabel) this.report('2 "saved" is not true', `saved-lag${part}`, `${tab.name} still says "saved" although the story on screen has just changed and is not in the file yet.`, { tab });
    } else tab.untrueSince = null;
    for (const wr of w.writers) {
      if (wr.tab !== tab || wr.path !== path || wr.done || wr.aborted) continue;
      const newer = w.writers.some((x) => x.tab === tab && x.path === path && x.done && x.createdAt > wr.createdAt);
      if ((w.now - wr.createdAt > GIVEN_UP_MS || newer) && wr.intended != null && this.keyOf(wr.intended).key !== screen.key) this.report('2 "saved" is not true', 'saved-while-old-write-may-land', `${tab.name} says "saved" while an earlier write of its own, given up ${Math.round((w.now - wr.createdAt) / 1000)} s after it began, can still land over it.`, { tab });
    }
  }

  // ---------------------------------------------------------------- what the engine does to the disk and the browser
  /**
   * He has answered: this file may be replaced. What counts afterwards is the file's CONTENT, not what happened to it: the
   * answer holds for the very text he was asked about (`text`), byte for byte, also when the file has been deleted and
   * brought back meanwhile, and until it has been used once. A different text is a different file, whatever its date and size.
   * @param {string|null} seen the version he was shown (null: there was no file)  @param {string|null} text its exact text
   */
  authorise(tab, path, kind, seen = null, text = null) {
    if (kind === 'save-as') { if (tab.node?.pristine === 'example') this.exampleFiles.add(path); else this.exampleFiles.delete(path); }
    const a = { seq: ++this.world.seq, kind, seen, text, used: false, screen: tab.screenKey().key };
    tab.auth.set(path, a);
    // (opening another dialog about the same file takes back nothing he has said about its text)
    if (text != null) tab.answers.push({ path, a });
  }
  authorised(tab, path, change, P, text = null) {
    if (text != null && tab.answers.some((x) => x.path === path && !x.a.used && x.a.text === text)) return true;
    const a = tab.auth.get(path);
    if (!a) return false;
    if (a.seq < (change?.seq ?? 0)) return false;
    return !P || a.seen === P.key || (a.kind === 'save-as' && !tab.asksBeforeReplacing);
  }
  onStored(text, tab) { this.sweep(); this.nodeOf(text, tab); this.cause = `browser-copy-replaced`; this.dirty = true; }
  onCopyPut(store, id, rec, was, tab) {
    this.sweepBefore(store, id, was, tab);
    // (a record written again just as it was, with a note added, has not been kept anew)
    const again = was && was.text === rec?.text && was.keptAt === rec.keptAt && was.seq === rec.seq;
    if (!again) this.copyOrder.set(`${tab.profile.name}/${store}/${id}`, ++this.orders);
    if (rec?.kind) this.stats.copies++;
    if (typeof rec?.text === 'string') this.nodeOf(rec.text, tab);
    if (typeof was?.text === 'string' && was.text !== rec.text) this.cause = `copy-overwritten:${was.kind}`;
    this.dirty = true;
  }
  /** What happened earlier in the same moment is judged first, with the record as it was before this change. */
  sweepBefore(store, id, was, tab) {
    if (!this.dirty) return;
    const st = [...tab.profile.idb.dbs.values()].map((d) => d.stores.get(store)).find(Boolean), now = st.rows.get(id);
    if (was) st.rows.set(id, was); else st.rows.delete(id);
    this.sweep();
    st.rows.set(id, now);
  }
  onCopyGone(store, id, was, tab, st) {
    if (typeof was.text !== 'string') return;
    const mine = this.copyOrder.get(`${tab.profile.name}/${store}/${id}`) ?? 0;
    const later = [...st.rows].filter(([k, r]) => r.kind === was.kind && (this.copyOrder.get(`${tab.profile.name}/${store}/${k}`) ?? 0) > mine).length;
    const stated = this.limits[was.kind] ?? this.limits.before;
    this.dirty = true;
    if (later >= stated) for (const n of this.byKey.get(this.keyOf(was.text).key) ?? []) n.pruned = true;
    if (later >= stated) this.sweep(true); // (pruned exactly by the limit the tool states)
    else { this.cause = `copy-deleted:${was.kind}`; this.sweep(); }
  }
  onToolDeletes(path, tab) { this.cause = 'file-deleted'; if (!this.world.isToolDir(path)) this.report('3 overwrite without asking', 'story-file-deleted', `${tab.name} deleted ${baseOf(path)}.`, { tab }); }
  onToolCreates(path, tab) {
    if (this.world.toolDirs.has(dirOf(path))) return;
    const gone = this.world.gone.get(path);
    if (this.authorised(tab, path, gone, null)) return;
    this.report('3 overwrite without asking', 'recreated:through-the-folder', `${tab.name} made ${baseOf(path)} again without asking, although it had been renamed, moved or deleted.`, { tab });
  }
  beforeToolWrite(wr) { wr.prev = this.world.files.get(wr.path) ?? null; wr.change = wr.prev ?? this.world.gone.get(wr.path) ?? null; wr.wasGone = !wr.prev && this.world.gone.has(wr.path); }
  afterToolWrite(wr) {
    const { tab, path, prev, change } = wr;
    const N = this.nodeOf(wr.text, tab);
    this.dirty = true;
    this.cause = wr.story ? `file-overwritten:${wr.from}` : 'folder-copy-overwritten';
    if (!wr.story) return;
    this.stats.writes++; if (tab.profile === this.world.laptop) this.stats.laptopWrites++;
    const name = baseOf(path);
    const P = prev && prev.text.trim() !== '' ? this.nodeOf(prev.text) : null;
    const foreign = change && change.by !== tab;
    const hung = wr.fault?.stage === 'close' && !!wr.fault.ms, over = P && N && P.key !== N.key && !N.contKeys.has(P.key);
    const window = (kind) => { if (over) this.windows.push({ kind, ms: this.world.now - (wr.look?.at ?? wr.commitAt), text: `${tab.name} replaced ${P.what} in ${name}` }); };
    if (foreign && wr.look && change.seq > wr.look.seq && wr.commitAt - wr.look.at <= RACE_MS) { window(hung ? 'while a close hung' : 'ordinary'); this.sweep(true); return; }
    if (!foreign && change && change.at > wr.commitAt) { window('its own newer text, by an older write that closed last'); return; } // (its own late landing that could not be called back: rule 2 watches the label)
    // a look long before the swap (a slow store for copies, a slow start of the write) would have been worth repeating
    const early = foreign && wr.look && change.seq > wr.look.seq ? 'looked-too-early:' : '';
    const auth = this.authorised(tab, path, change, P, prev?.text ?? null) || (tab.savingInto.includes(path) && !!wr.look && (change?.seq ?? 0) <= wr.look.seq);
    const given = tab.auth.get(path), kind = given?.kind;
    const answers = tab.answers.filter((x) => x.path === path);
    if (P?.key !== N?.key) { if (given) given.used = true; for (const x of answers) x.a.used = true; } // (an answer allows one replacement, not every later one)
    else for (const x of answers) if (!x.a.used && x.a.text === prev?.text) x.a.text = wr.text; // (this tab itself has written the same story again, with the clock moved: what he said about it stands)
    const data = { tab, node: N, from: wr.from, prevNode: P, late: wr.commitAt - wr.createdAt > GIVEN_UP_MS, own: !foreign };
    if (wr.held && kind !== 'save-as') this.report('6 written while saving was held', 'held', `${tab.name} wrote to ${name} while a message on screen was holding saving.`, data);
    if (N?.pristine === 'example' && P?.key !== N.key && !N.contKeys.has(P?.key) && !wr.forExample) this.report('7 the example in a story file', `example:${wr.from}`, `The tool's own example was written into ${name}.`, data);
    if (wr.wasGone && !auth) this.report('3 overwrite without asking', data.late ? 'recreated-by-late-landing' : `recreated:${early}${wr.from}`, `${tab.name} made ${name} again without asking, although it had been renamed, moved or deleted.`, data);
    if (!P || !N || P.key === N.key || P.pristine || N.contKeys.has(P.key)) return;
    this.stats.replaced++;
    const near = P.core === N.core ? ':hidden-or-unknown-part' : N.lossyOf || this.nodes.some((x) => x.lossyOf && N.sup.has(x.id)) ? ':parts-left-out' : '';
    if (!auth) {
      if (P.lineage !== N.lineage && !P.sup.has(N.id)) this.report('4 wrong book', `wrong-book:${data.late ? 'late-landing:' : early}${wr.from}`, `${name} held ${P.what}, and ${tab.name} wrote another story into it (${N.what}).`, data);
      else this.report('3 overwrite without asking', `unasked${near}:${data.late ? 'late-landing:' : early}${wr.from}`, `${tab.name} replaced ${P.what} in ${name} with ${N.what}, which does not contain it, and nobody had answered a question about it.`, data);
    }
    const w = this.world;
    const kept = [...w.copyTexts(tab.profile)].some((c) => this.keyOf(c.text).key === P.key) || w.downloads.some((d) => this.keyOf(d).key === P.key) || [...w.files].some(([p, f]) => p !== path && this.keyOf(f.text).key === P.key);
    this.sweep();
    if (!kept && foreign) this.report('3 overwrite without a copy', `no-copy${near}:${data.late ? 'late-landing:' : early}${wr.from}`, `${tab.name} replaced ${P.what} in ${name}, and no copy of it had been kept.`, data);
  }

  // ---------------------------------------------------------------- what a dialog offers
  /** choices: { choice: version it keeps }; def: the highlighted choice or null. */
  checkDefault(tab, dialog, def, keeps, other) {
    if (def) { this.stats.defaults++; const k = dialog.startsWith('question') ? 'defaultsFile' : 'defaultsTabs'; this.stats[k] = (this.stats[k] ?? 0) + 1; }
    if (!def || !keeps || !other || keeps.key === other.key) return;
    if (keeps.pristine && !other.pristine) { this.report('5 unsafe default', `default-example:${dialog}`, `In ${tab.name} the highlighted button "${def}" keeps the tool's own example instead of ${other.what}.`, { tab }); return; }
    if (other.pristine || !other.required || other.garbage || keeps.garbage) return;
    // It is safe if the version it keeps has grown out of the other one's text. (He can come back to an earlier text, by undo
    // or by taking out what he had put in: then each text is among the other's ancestors, and only the order of the two
    // versions themselves tells which is the earlier.)
    if (!other.sup.has(keeps.id) && (keeps.sup.has(other.id) || keeps.supKeys.has(other.key))) return;
    if (other.sup.has(keeps.id) || this.earlier(keeps, other)) this.report('5 unsafe default', `default-older:${dialog}`, `In ${tab.name} the highlighted button "${def}" keeps ${keeps.what}, an earlier version of ${other.what}.`, { tab });
    else if (!this.earlier(other, keeps) && !keeps.cont.has(other.id) && keeps.lineage === other.lineage) this.report('5 unsafe default', `default-after-split:${dialog}`, `In ${tab.name} the button "${def}" is highlighted although both versions have changes the other lacks (${keeps.what}; ${other.what}).`, { tab });
  }
}
