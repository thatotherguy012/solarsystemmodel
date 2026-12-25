# The random tester, version 2: what changed, the audit of the builder's copy, and the latest results

By the tester's own author (independent of the engine's builder). Version 2 is in
`coordinator-scratch\qa3\fuzz\`; version 1 is untouched in `fuzz\v1\`
(seed numbers in `FUZZ-REPORT.md` belong to version 1).

## What changed in the tester
1. **Known fields.** The tester no longer has a list of the tool's fields. Only fields that its own second computer invents (`chapters`) count as unknown. (Price: it would not notice a future field that carries the user's work until someone adds an edit for it.)
2. **The laptop is now the engine under test**, with its own storage, copies, clock and dialogs, sharing only the disk. All rules apply to it too. About 24 % of sequences have it writing to the file. The rougher outside edits stay, some at lower weight.
3. **An untagged version never has a default.** Rule kept.
4. **Content, not events.** An answer holds for the exact text he was asked about, byte for byte, and for one replacement only. A different text with the same date and size is flagged (an outsider that does exactly this was added, with a self-test). The answer survives the tab rewriting the same story with its clock moved, and a second dialog he leaves unanswered.
5. Also new: undo and redo as user actions; a file restored with its old date; 11 self-tests of the tester's own rules; a check for changes still unnoticed after an hour; the default rule made more exact (after he returns to an earlier text, a default is safe if the version it keeps grew out of the other one's text); several false alarms of the tester's own removed.

## Audit of the builder's copy of the tester (as of 05:41)
Only `truth.mjs` and `tab.mjs` differed. No actor was dropped and no failure allow-listed.

| Builder's change | Verdict |
|---|---|
| `upgrade` added to the known fields | Sound; replaced by point 1 |
| New results and dialogs: stale, unread, behind, changed, occupied, "is this copy the story in the file?" | Allowed, taken over |
| "Go ahead" hands over the downloaded text; copies repeated until current; imports get a new tag; question numbers | Allowed, taken over |
| No highlight for missing, unreadable, empty and newer files | Allowed, if the interface really does so |
| Damage message shown at once | Allowed only if the interface does it; the old interface waits for the start, which can take 20 s or more |
| "X keeps the story" checked only when the engine says so | Allowed; the 5 s allowance after an edit was also dropped |
| New, example and import blocked in a tab that is behind | Allowed; follows the design |
| **A preferred "this browser's version" is turned into "nothing highlighted"** | **Not allowed: it would hide a wrong answer from the engine.** Version 2 shows and judges it |
| **"Replace it?" has its button highlighted, and any content counts as agreed** | **Not allowed.** Version 2 highlights nothing and ties the consent to the text shown |
| **The file in use is asked from the engine (`_facts().handle`)** | **Not allowed: the judged party would tell the judge.** The problem was real; version 2 solves it from what the user chose |
| Answer about an untagged copy recorded without the file's text | Right idea; now follows point 4 |

**The interface is still a promise.** In the builder's folder `storyFileUi.js` and `importExport.js` are still the old files. What the new interface must do is marked `PROMISE` in `lib\tab-round3.mjs` (about a dozen lines). **Each of those lines must be made true in the real interface and checked there before a pass of the tester means anything.**

## Results, 20,000 sequences each (seeds 1 to 20,000)
- `a42852f`: version 2 still finds all 16 rows of the teeth table (8,949 sequences break at least one).
- `e34e6c6` (the same engine with undo beside it): all 16 rows (8,662 sequences). In a further 6,000 sequences undo caused no kind of failure of its own; it behaves like any other edit.
- **The builder's work-in-progress engine** (snapshot of 06:15, checksums in `fuzz\wip\SNAPSHOT.txt`; line numbers in its `storyFile.js`): 1,510 of 20,000 fail.

| Kind | Sequences | Shortest example | Cause |
|---|---|---|---|
| Change unnoticed after an hour | 1497 | Save; second computer changes the file; a day passes; still "saved" (seed 5) | `lookTimer` is declared but never started |
| "Saved" for a moment while the file holds another text | 8 | Save; next write hangs 25 s; edit; open the same file (seed 18167) | Line 818: when a doubtful write comes back, the old reading is trusted until the next read |
| The same, for longer (one of those 8) | 1 | As above, and the next read is slow (seed 14590, 14 steps) | Same |
| "Load the newer story" highlighted after a split | 2 | Copy store hangs; edit; tab 2 opens, edits, closes; edit; label (seed 19389) | `noteBehind`, lines 1315 to 1322: a judgement made before a slow copy overwrites a newer one |
| "This file already holds something", but it is not there | 5 | Save to a new file, write takes 5 s; drive unplugged (seed 7642) | A missing file is reported as `occupied` |

None of the last four kinds loses a text. The unavoidable window, not counted as failure: 3 ordinary cases of 8 ms, and 76 where a close hung for 5 s to 5 min.

## "Not blind" thresholds (a separate test now, so a rule failure cannot hide it)
Measured on eight blocks of 1,000 sequences of the builder's engine; frequent counts must reach 60 % of the lowest block, rare ones about four standard deviations below the mean. Per 1,000 sequences, healthy range and least allowed: writes of the story file 2826–3079 (1700); by the laptop 541–680 (320); questions about the file opened 990–1105 (590); "another tab is ahead" opened 338–420 (200); highlighted buttons between tabs 62–95 (40); highlighted buttons about the file 18–33 (6); file replaced by a story that does not contain it 58–73 (31); copies stored 18490–19646 (11000); faults met 1021–1212 (610); deleted files restored 94–123 (56); undo and redo 290–364 (170); checks 93883–97261 (56000). Measure again when the design changes on purpose; never lower one limit to get a pass.

## Commands
From the `fuzz\` folder, with Node on the PATH (`export PATH="/c/Program Files/nodejs:$PATH"`):
```
SRC=builder-scratch/r3/code/src
STORY_SRC=$SRC node --test story-file-fuzz.test.mjs story-file-fuzz-selftest.test.mjs
node story-file-fuzz.mjs --src $SRC --seeds 20000
node story-file-fuzz.mjs --src $SRC --seed 19389
```
- The fixed 1,000 take about 35 s; 20,000 sequences about 12 minutes on one core.
- **To install in the project:** copy `lib\*.mjs` to `tests\lib\story-fuzz\` and both `.test.mjs` files to `tests\numeric\`.
- **If a dialog or function changes:** only `lib\tab-round3.mjs` should need editing. Changes to `truth.mjs`, `world.mjs`, `play.mjs` or `healthy.mjs` go back to the tester's author through the coordinator.

## Still unseen by the tester
Real Edge; wording and layout; which layers are shown; Import with "Merge"; trips recalculated by the position correction; cancelled downloads.
