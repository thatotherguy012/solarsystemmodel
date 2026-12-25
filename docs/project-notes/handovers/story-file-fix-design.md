# Story file: design of the fix after the two hostile reviews

Written 2026-12-22/23 by the "story file" session. Nothing in the repository was changed for this. Findings:
`...\405822881734\scratchpad\qa2\STORY-FILE-FIXES.md`. My reproductions and scratch tests:
`builder-scratch\repro\` (`r1\my-a9.log`, `my-a4.log`, `my-a7.log`,
`oldbuilds.mjs`; `code\tests\numeric\story-file-findings.test.mjs`: 17 tests of what must hold, 16 fail on `93487ff`).

## The mistake

`93487ff` reasoned: "the file still holds what this browser last wrote, so the browser's copy must be the newer one".
The first half only proves the file has not changed. The browser's copy can be older (its storage was full; a stale
tab wrote over it) or something else altogether (the example, after the text was lost). The tool never knew which
version of the file the story in the browser had grown out of.

## Guarantee 1: knowing the order of versions

**What is recorded**

- Every story carries a name tag and a counter: `"story": { "id": "<random>", "rev": 42 }` in the scenario document,
  in the browser's copy and in the file. The counter goes up by one each time the story itself (name, objects,
  events) is saved changed. Format version stays 1; the field is optional. Checked: the v0.3.0 build, the build
  before the story file and `93487ff` all open such a document without error; when they save they drop the field.
- The browser's copy also says which version of the file it grew out of: `"fileBase": { "id", "rev", "d" }`, where
  `d` is a short fingerprint of that version's story. It is written in the same save as the story itself, so the two
  can never be from different moments. It is left out of the file.
- A page holds the same thing in memory as its `base`: set when it has written the file (to what it wrote), when it
  has put the file's story on screen (to what the file held), and at start-up from the browser copy's `fileBase`.

**The one rule for writing without asking**

The file is written without a question only if, read just before, it holds exactly the page's `base`: same id, same
counter, same fingerprint. Then what is being written is that very version plus this browser's own changes.
(Also when the file is empty, as straight after the Save dialog.) Nothing else is ever assumed.

**Everything else is a question**, and the default button follows the counters, never a guess:

| The file holds | Meaning | Offered |
|---|---|---|
| the same story as on screen | nothing to do | no question |
| same id, higher counter | the file is later | "Use the file" is the default |
| same id, lower counter, but not the base | this browser's is later, yet the file is not what it grew out of | "Use this browser's copy" is the default |
| same id, same counter, different story | both changed from the same point | no default |
| another id, or no id on either side | another story, or the order cannot be told | no default; this story is **not** offered for writing into that file. Choices: use the file, or keep this one in the browser only and stop using the file ("Save to a different file…" is there for it) |
| the tool's own stand-in example on screen (browser text was missing or unreadable) | not his story at all | "Use the file" is the default; no way to write the example into the file |

Whichever is not chosen is kept as a copy first and the keeping is checked. The file is read again when he answers;
if it changed meanwhile the question is asked afresh.

**How the reviewers' cases come out**

- B1 (storage full): the browser's copy stayed at counter 20 with `fileBase` 19 or 20; the file went on to 29. Next
  visit the file is not the base and its counter is higher: question, default "Use the file".
- B2 (stale tab): see the browser-copy guard below; and even if an old build's tab put an old story back, its
  `fileBase` is old too, so the file is not the base: question.
- B3 (text lost or damaged): the example has another id and no base: never written into the file. While saving is
  held nothing touches the file at all.
- Old tool saved in between: no id, no base left: question, no default.
- Crash between the browser's save and the file's: the file is still the base: written, no question (correct).
- Two computers through a synced folder: the other one raised the counter: question, default "Use the file".
- "Go back to an earlier copy": same id, counter goes up, base unchanged, so the file follows without a question
  (after the present story is kept, checked). New / example / Import-replace: a new id, the file is let go.

**The browser's copy guarded against other tabs (guarantee 5)**

A page remembers the exact text it last read from or wrote to the browser's storage. Before every write it looks
again. If the text there is no longer that one, another tab has saved since: this page writes nothing (neither the
browser's copy nor the file), says so, and offers "Load the newer story" (its own unsaved state kept as a copy
first) or, explicitly, "Keep this tab's instead" (the other kept as a copy first). A page saves only when its own
story or view changed: the save on hiding or unloading that I added is removed (that was the regression).

## The other guarantees, in a line each

2. One checked "keep" (store, read back, compare) before every replacement of a file's content that is not its
   continuation and of the story on screen. If it fails nothing happens; a message offers the text as a download.
3. "Before" copies are ordered by when they were kept; keeping one that is already there renews it; the limit is
   raised to 20 and stated wherever copies are described.
4. No file read-and-decide or write while saving is held; the file is met when the hold ends.
6. A dated copy is replaced only by a later version of the same story (same id, higher counter). Anything else
   found at start-up is kept beside it, never over it.
7. Status "saved" only after `close()` returned; a write gets 20 seconds, then "NOT saved" with what to do, and the
   queue moves on. A write that lands late is recognised as the page's own (this also settles m6).
8. A file with unreadable parts: the confirm names them; the original text is kept (checked); the file is not
   written until he says so ("Write to it anyway" / "Save to a different file…").
9. An older file: original text kept (checked) before the rewrite; the upgrade message (the asteroid session's
   `moonNotice.js`, with the original text passed in) says the file is rewritten and offers the original.
10. New / example / Import-replace let the file go and leave it untouched; the confirm says so in one sentence.
11. A future-dated copy no longer stops today's (the rule of 6 makes the old guard unnecessary).
12. No overlay. Waiting: the label itself becomes the button "Keep saving to My Story…" (tooltip explains; while
    the browser asks, the label reads "Choose Allow in the browser's question"). Trouble: one slim line in the flow
    under the view's toolbar (where the tip line is: it covers no control), one at a time, can be put aside; then
    the label alone, in words. Hidden in "View from here" and while a place is picked. Questions are dialogs
    opened from the label or the line.
13. The label has a fixed slot, so the search box stays put; the file name is shortened in the middle and shown
    without ".solarsystem.json"; the state words are never cut; full name in the tooltip.
14. Words: m2, m3, m7, Help, README, copies dialog; Firefox shows "In this browser only".
15. m5: a missing file is no longer recreated silently (it asks). m6: see 7. m4: see below.

## Points to settle with the coordinator

- **Guarantee 2 has a dead end** where the browser's copy store never works (a private window, IndexedDB switched
  off): New, Example, Import, Open and Go back would be refused for ever. Proposal: the refusal offers "Download
  the present story"; once that download has been made from that message, "Go ahead" is enabled. The download is
  the kept copy.
- **Guarantee 5 cannot bind older builds.** A tab of the v0.3.0 tool or of the build before this work still
  overwrites the browser's copy when it saves. The new build then asks at the file instead of overwriting it, so
  the file is safe; the browser's copy is not protected from those tabs.
- **Guarantee 1, "another id": the story on screen is never offered for writing into that file** (it follows from
  guarantee 10). After a visit to the old tool (which drops the id) this means: to put that work into the same
  file he uses "Save to a different file…" and picks the file; its old text is kept first. Safe, one step longer.
- **m4 cannot be fixed**: a browser does not let a page finish a file write while it is closing. The browser's
  copy has the last edit and the file gets it on the next visit to this computer. Help will say: wait for "saved
  hh:mm" before closing if the file is about to be carried elsewhere.
- **Guarantee 7**: a write the browser never finishes cannot be cancelled, only abandoned; if it lands later it is
  recognised as the page's own.
