# Story file: what Edge does, and the plan

Written 2026-12-22 by the "story file" session. Nothing in the repository was changed. The probe is a small test
page opened from disk in a visible Microsoft Edge 159 with its own throw-away profile; its three files and two
pictures are in `story-file-probe\` beside this note (`probe.html`, `drive.mjs`, `uia.ps1`, `ask-1.png`,
`dir-1.png`). The probe's test files on disk were removed afterwards.

## 1. What Microsoft Edge 159 does with a page opened from disk (all measured)

| Question | Answer |
|---|---|
| Is the page allowed to use the file pickers? | Yes. Secure context: true. Save, Open and folder pickers all present. |
| Does IndexedDB work, and is there room? | Yes. About 10 GB allowed. |
| Is a remembered file still remembered after Edge is closed and opened again? | Yes, every time (five visits). |
| Can the page read or write that file on the next visit without asking? | **No.** Edge reports "prompt" for both reading and writing. Reading fails (`NotAllowedError`). |
| Can the page ask by itself when it opens? | **No.** Without a click Edge refuses at once: "User activation is required to request permissions". Nothing is shown. |
| What does Edge ask after a click? | A small box under the address bar: **"Allow this site to edit My Story.solarsystem.json?"**, "file:/// will be able to edit My Story.solarsystem.json", buttons **Allow** and **Don't Allow**. The blue (default) button is Don't Allow. Picture: `ask-1.png`. |
| Is there an "always allow" choice? | **No.** The same two-button question came back on every visit, also after Allow had been pressed the visit before. So every time the tool is opened: one click in the tool, one click on Allow. |
| After Allow, do later saves need clicks? | No. Writes from a timer (no click) work for the rest of the visit. |
| Two requests in one click (a folder, then a file elsewhere)? | The second is refused ("User activation is required"). One question per click. |
| Choosing a folder | The Windows dialog is titled "Select where this site can save changes". Straight after it Edge asks **"Allow this site to edit files?"**, "file:/// will be able to edit files in <folder>", Allow / Don't Allow. On the next visit the same question, once, and then files and sub-folders inside can be written without further questions, including a story file in that folder. |
| Saving to a new file | The Windows dialog is titled "Warning: this site can see edits you make" (Edge's wording). No question after it: the page may write at once. |
| The file is open in another program that locks it | The save fails with `InvalidStateError`. Works again as soon as the other program lets go. |
| The file is marked read-only | The save fails with `NoModificationAllowedError` ("Cannot write to a read-only file"). |
| The file was deleted or moved | Reading fails with `NotFoundError`; the next save simply writes the file again in the same place. |
| Folders Edge will not let a page write in | Anything under `AppData` (refused in the dialog itself; the probe could not use its own temporary folder). By Chromium's published rules also a whole Documents, Desktop or Downloads folder as a *folder* (a file saved inside them is fine): not tried here, because it would have meant pointing a test at the owner's real Documents. |

**The probe disturbed the owner, and is not to be run again.** It opened a visible Edge window seven times
between about 14:48 and 15:20, with Save and folder dialogs and Edge's permission question, on the screen he was
working at. He asked what was "bringing random windows asking to save the mystory file". In the first two runs my
helper failed to fill in the Save dialog and the dialog was completed by hand about 25 seconds later, into
`project-folder\`: that was almost certainly him. The coordinating session has
withdrawn the experiment. From here on: headless browsers only, no visible windows, no Windows dialogs, nothing
that presses buttons in other windows. The files in `story-file-probe\` are kept as a record of what was run;
do not run `drive.mjs` or `uia.ps1`.

**What the probe wrote outside its scratch folder, all deleted:**
`project-folder\My Story.solarsystem.json` (12 bytes of probe text) and the folder
`project-folder\.story-file-probe\` (a second `My Story.solarsystem.json` and
`My Story - earlier copies\copy of 2026-12-22.solarsystem.json`). A search of Desktop, Documents, Downloads, the
projects folder and the top of every drive afterwards found no file of that name. Nothing was written inside the
repository.

## 2. What this means for the owner, in plain words

- His story can live in a real file that he chooses, and every autosave will write it.
- Each time he opens the tool there will be a bar: "Keep saving to My Story.solarsystem.json". He clicks it, Edge
  asks "Allow this site to edit ...?", he clicks **Allow** (not the blue button). Two clicks per visit. Edge
  gives no way round this for a page opened from disk, so the tool has to make the bar impossible to miss and
  must keep saving in the browser's storage meanwhile, as now.
- Help must say: the blue button is the wrong one.

## 3. Design

**The file.** Exactly the version 1 document the tool already exports (`serializeScenario`), pretty-printed.
Nothing new in it. It opens with Import in any copy of the tool on any computer.

**Three new modules, so that the other sessions' files are touched as little as possible.**

- `src/sim/storyRules.js`: pure rules, no browser needed, unit-tested in Node.
  - `contentKey(doc)`: the story itself (name, objects, events) without the save time and without the view, so
    that moving the clock or the camera does not count as a change.
  - `judgeFile({ fileKey, browserKey, syncedKey })`: what to do on meeting the file again. `syncedKey` is the
    story as it was when the tool last wrote or read the file (remembered beside the file handle).
    - file same as browser: carry on;
    - file unchanged since we last wrote it: carry on (the browser copy is the newer one);
    - file changed, browser unchanged: **"the file on disk is newer": ask which to use;**
    - both changed: **ask which to use**, showing both save times; the one not chosen is kept as a dated copy.
    Content is compared, not clocks, because two computers' clocks disagree. The save times are shown for the
    person, not used for the decision.
  - `planCopies(existing, today, keep = 14)`: which dated copies to keep and which to drop.
- `src/sim/fileAccess.js`: the small interface over the browser's file functions (pick a file to save to, pick a
  file to open, pick a folder, is permission there, ask for it, read, write, list / write / delete in a folder).
  The click-through tests replace it with a pretend disk that lives in the test program (only when the page is
  opened with `?test=1`, as `window.__ssm` already is).
- `src/sim/storyFile.js`: the story file's state (none / needs permission / saving / failed), the queue of
  writes (one at a time, the latest text wins), the dated copies, and what is remembered in IndexedDB
  (database `ssm-story`: the file handle, the folder handle, the last synced story, the copies).
- `src/ui/storyFileUi.js`: the name and "saved 14:32" in the top bar, the lasting message bar, and the dialogs.

**Saving.** `saveNow()` in `scenario.js` keeps writing the browser's storage first, as now, and then hands the
same text to the story file. The `saveHeld` rule is untouched and the file follows it too: while saving is held
back, nothing is written to the file either. Before the first write of a corrected (re-solved) scenario over a
file that still holds the older positions, the file's text is kept as a copy.

**Before every write** the tool looks at the file's date and size. If they are not what it left there, it reads
the file and compares the story: if someone else changed it (another computer through a synced folder, another
tab), it stops and asks instead of writing over it. This also catches two tabs writing the same file.

**Coming back.** The scenario loads from the browser's storage at once, as now. If a file is remembered and Edge
says "prompt", a bar under the top bar says so with one button, "Keep saving to My Story.solarsystem.json".
After Allow the file is read and judged by the rule above. Don't Allow, or any failure, leaves a lasting message
with "Try again", "Download a copy" and "Stop using this file". Only one question per visit: when a folder has
been granted, the tool asks for the folder and reaches the story file through it.

**Dated copies.** A copy is the story as he left it at the end of a day. Kept for the 14 most recent days on
which the story changed (not the last 14 calendar days: someone who writes once a week keeps 14 weeks). Always
kept in IndexedDB; also written as ordinary files in a sub-folder beside the story file ("My Story - earlier
copies") when he has granted the folder that holds the story file. "Go back to an earlier copy…" lists them by
date with the number of objects and events, opens one after first saving the present state as a copy of its own
("before going back"), and can download any of them. The last five "before ..." copies are kept outside the 14.

**Loud failures.** A lasting bar (not a toast, not the console), each with what to do:
- the browser's storage is full: "Save to a file…" and "Download a copy";
- the file is in use by another program / read-only / not allowed / the disk is full: "Try again",
  "Save to a different file…", "Download a copy";
- the stored text cannot be read on opening (damaged, or written by a newer version): it is **not** replaced.
  The text is kept (in the browser's storage under its own name and in IndexedDB), saving is held until it is
  safe, and a message offers "Download the damaged text", "Open a story file…", "Go back to an earlier copy…"
  and "Start with the example". Today `main.js` loads the example and saves it over the damaged text.

**Where the file functions are missing (Firefox).** No "Save to a file…"; "Download a copy" is offered in its
place, and the message bar and the dated copies in IndexedDB still work where IndexedDB does. No errors.

**Help and README.** Where the story is kept, the two clicks on each visit, which button is the right one, how
to move the story to another computer (copy the file; Scenario, Open a story file…), and what the copies are.

## 4. Files

New: `src/sim/storyRules.js`, `src/sim/fileAccess.js`, `src/sim/storyFile.js`, `src/ui/storyFileUi.js`,
`tests/numeric/story-file.test.mjs`, `tests/e2e/story-file.spec.js`, `tests/e2e/fake-disk.js`.

Changed: `src/sim/scenario.js` (what `loadFromStorage` and `saveNow` report; damaged text kept),
`src/main.js` (start-up), `src/ui/topbar.js` and `index.html` (Scenario menu items, the file's name in the top
bar, the message bar), `src/ui/modals/importExport.js` (wording of the autosave line), `src/ui/modals/help.js`,
`src/styles.css`, `README.md`, `docs/BUILD-LOG.md`, and the rebuilt `standalone/SolarSystem.html`.

For the "undo and safe delete" session, which goes after me and also touches `scenario.js`, `topbar.js`,
`index.html`, `importExport.js` and `help.js`: going back to an earlier copy, opening a story file and choosing
the file's newer version all go through `applyScenario(sc, 'replace')`, so a history kept there will see them.

## 5. What the tests will and will not cover

- Unit tests (Node): the copy rule and the "newer file" rule.
- Click-through tests (pretend disk): saving to a file; reopening and "Keep saving to ..."; permission refused;
  a save that fails (file locked; browser storage full); damaged stored text; a newer file on disk; going back
  to an earlier copy; no file functions at all.
- **Only by hand:** the real Windows dialogs, Edge's real "Allow" question, real writing to disk, and a real file
  handle going into IndexedDB and coming back. The probe above saw each of these working in Edge 159 once.
- **The hand check at the very end** (the built full edition in a visible Edge window) is the only time a visible
  window is opened again. Before it I tell the coordinating session what will appear and when, and wait for its
  reply, so the owner knows. The design does not depend on what that check finds: the tool handles both "Edge
  asks again on the next visit" (the bar with one button) and "Edge does not ask" (it simply carries on saving).
