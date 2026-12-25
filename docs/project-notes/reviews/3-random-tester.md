# The random-sequence tester for the story file: what it is, what it found, how to use it

Written by an independent agent, not by the engine's builder. Everything is in
`coordinator-scratch\qa3\fuzz\`.
The coordinator ran it: against `a42852f` the quick test fails as it should (63 of 1000 fixed sequences break a rule),
and a seed replays as numbered steps in plain words with the rule broken.

## How it works
- **Real code under test.** `storyFile.js`, `storyRules.js`, `scenario.js`, `store.js`, `migrate.js` and `fileAccess.js` run as they are. The pretend part is one level lower than the builder's pretend disk: the browser's own file functions (`createWritable`, `write`, `close`, `abort`, `getFile`, permissions). A fix inside `fileAccess.js` is therefore tested too.
- **Tabs.** Each tab and each visit runs its own fresh instance of the modules, with its own `window`, timers, clock and file handles; `localStorage`, IndexedDB and the disk are shared. Only the words `import` and `export` are changed in the source.
- **Time.** One pretend clock with a list of due events; nothing really waits. A hang is an event that falls due later. Bytes reach the file only at `close()`; aborting during a close does not stop it. Replaying a sequence gives the same result (600 of 600).
- **Actors.** One to three tabs, an older copy of the tool, a second computer, Explorer, the faults (reads and writes that fail, hang, land late or land and report failure; a failing, hanging or full copy store; full browser storage; a jumping clock; storage a moment old; an unplugged drive), and a user who clicks any button of the dialog in front, however stale it has become.
- **The truth.** Every edit and every outside text is a version with its parents, kept apart from the engine's tags and counters.
- **"Retrievable".** After every event, each version that no later version contains must be findable in at least one of: any file on disk or the granted folder's copies; an open tab's screen; the browser's storage; the copies in IndexedDB; a download.
- **Excused.** Losses caused by the second computer, by Explorer or by the browser's own damage; copies pruned exactly by the stated limits (20 "before", 14 days; damaged texts use the code's limit of 3, which is stated to him nowhere); work that neither `localStorage` nor IndexedDB would take.
- **"Saved"** is judged against the engine's last completed look at the file. A separate rule says that coming back to the tab must lead to a new look.
- **The unavoidable window** (an outside change that arrives between the engine's final read and the swap) is listed apart, not as a failure, and only if the last look was within 1 s of `close()`; an earlier look is a failure named `looked-too-early`. In 20,000 sequences against `a42852f`: 17 ordinary windows of 15 to 17 ms; 123 where a close hung (5 s to 5 min); 81 where the engine's own older write closed last over newer text (25 s to 5 min).

## Teeth: found by random search alone in seeds 1 to 20,000 against `a42852f`
R3-1 (31 hits, e.g. seed 3304), R3-2 (31, seed 7341), R3-3 (111, seed 3232), R3-4 (2400, seed 2), R3-5 (3493, seed 12), R3-6 (113, seed 216), R3-7 (1030, seed 11), R3-8 (1801, seed 1), R3-9 (28, seed 534), R3-10 (388, seed 89), R3-11 (40, seed 756), R3-12 (37, seed 993), R3-13 (690, seed 121), R3-14 (2, seed 19788; first hit at 12,883), R3-15 (98, seed 417), R3-19 (1251, seed 74).
Not tested for: R3-16, R3-17, R3-18 and R3-20 as such (wording or interface).
When four holes were closed roughly in a copy (`probe\`), exactly the matching failures disappeared and the others stayed.

## New failures the reviews did not list (each checked against the code; line numbers in `storyFile.js` unless stated)

**No fault needed**
1. **Today's dated copy is replaced by a version that does not contain it** (seed 537, `--no-faults`). Open an older copy of the tool; open tab 1; edit; the old copy adds an object; reload tab 1; edit twice: the first edit is nowhere. Cause: `dayCopyVerdict` (`storyRules.js:160-162`) goes by tag and counter alone, and two missing tags count as the same story. The same happens after a full storage or with storage a moment old.
2. **The only complete copy of a file with an unreadable object is overwritten by the shortened story** (seed 1003288). Save; the second computer saves with one unreadable object; open that file; save it to the same file; "New empty scenario". Cause: the fingerprint is taken after the unreadable part is dropped, so `keepBefore` (183) takes the two for the same story. For the same reason "Save to a file…" (526) makes no copy at all (seed 1857, or 596 with `--no-faults`). A field this version does not know is dropped from the file at the next save, without a copy (seed 123, `--no-faults`).
3. **"Open a story file…" puts on screen the text read when the dialog opened, and says "saved", even if the file has changed since** (seed 169, `--no-faults`; `adoptStoryFile`, 576-601).
4. **One tab deletes a copy that another tab has just renewed, before 20 newer ones exist** (seed 4611, `--no-faults`). Each tab prunes from its own outdated `copyIndex`.

**With a fault**
5. **A late write destroys someone else's text, not only his own**: it lands over a second-computer version that arrived meanwhile (seed 1001873), over the file version he chose afterwards (seed 1013132), and it recreates a renamed file (seed 1002325).
6. **Full storage, then "use the file": the next opening overwrites that file without asking** (seed 1012598). `setFileBase` (`scenario.js:61`) marks the browser's old story as grown out of the file's version because it compares only tag and counter; that very save is then refused, so the false mark stays.
7. **Edits made while "New…" or "Go back…" waits for a slow copy store are lost** (seed 1001561). The confirm is closed, the page can be edited, and the copy is older than the edits.
8. **If the copy store hangs at opening while the browser text is damaged, saving is held for good with no message** (`node scratch\hang.mjs`). The start waits for `keepBefore` (866), so the dialog never appears, the label stays hidden and edits are kept nowhere.
9. **A second click made while the first still waits answers a question he has not seen** (seed 1004554). `answerQuestion` uses the question as it stands when its turn comes (652). A copy is kept.
10. **The file he chose for one story receives another**, when he loads the example while a slow Save is still reading (seed 1002825). `saveToFile` takes whatever is on screen when it finally writes (539).

**Smaller**
- After a failed "use this browser's version", the next question highlights the older side (seed 2405, from before the last changes to the tester).
- Beside an old copy of the tool that shows the example, the highlighted button loads the example (first seed 8).
- "Saved" stays up for 0.5 to 3 s after every edit (`saved-lag`).
- `a42852f` never looks at the file when he returns to the tab (`change-not-noticed-on-return`).

## What it cannot see, so a pass is not proof of these
- The interface: dialogs are modelled by hand in `lib\tab.mjs`. It judges no wording except "X keeps the story you have now", and no layout. **If engine functions, states or dialogs change, `lib\tab.mjs` must change with them**; if "saving…" is worked out in the interface and not in the engine's state, put that into `saysSaved()` there.
- Real Edge: real dialogs, permissions, sync tools, and whether the Save dialog empties an existing file (`--picker-empties` plays it that way).
- Not modelled: looks on a timer as such; layers; Import with "Merge"; trips recalculated by the position correction; downloads that he cancels; reads of the copy store that fail; IndexedDB switched off; `navigator.locks` and `BroadcastChannel`.
- Rule 6 (held saving) was exercised and found no failure; that is not proof.

## Running it
From the `fuzz\` folder, after `export PATH="/c/Program Files/nodejs:$PATH"`:
- `node story-file-fuzz.mjs`: 2000 sequences, then the shortest example of each failure.
- `--minutes 120` or `--seeds 200000 --from 1000000`: long runs, about 100 sequences a second on one core.
- `--seed 3304`: one sequence, told step by step. `--teeth`: the table above.
- `--no-faults`, `--only <text>`, `--allow saved-lag,…`, `--shrink <n>`, `--ops`, `--src <folder>` (point it at another copy of the source).
- `node --test story-file-fuzz.test.mjs`: 1000 fixed seeds in about 13 s. It also fails if the sequences no longer reach the story file, so a blind tester cannot pass. Settings: `STORY_SEEDS`, `STORY_FROM`, `STORY_MINUTES`, `STORY_ALLOW`, `STORY_SRC`.

## Putting it into the project
1. Copy `lib\*.mjs` to `tests\lib\story-fuzz\` and `story-file-fuzz.test.mjs` to `tests\numeric\`. It then tests the project's own `src` (tried in `probe\`). The command line becomes `node tests/lib/story-fuzz/cli.mjs`.
2. New modules in `src\sim\` are picked up by themselves and run per tab.
3. Do not copy `scratch\` (logs and working scripts) or `probe\` (a roughly patched copy of the engine).
