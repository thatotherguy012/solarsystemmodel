# Story file, round 3: the redesign

Written 2026-12-23 by the "story file" session, in answer to `STORY-FILE-ROUND3.md`. Nothing in the repository has
been changed. Everything tried is in my scratch folder:
`builder-scratch\r3\` (`code\` is a copy of `a42852f`; the failing
tests are `code\tests\numeric\r3-repro.test.mjs` and `r3-majors.test.mjs`; the browser probe is `probe\probe.mjs`).

## 1. What was wrong with the shape of the engine

The present engine has a status (`saved`, `failed`, `question`, …) and asks of each status "may I write now?". Each
fix added a condition to that question. The second review went round the conditions three ways: a shortcut that
skipped the judgement, a status ("failed") from which saving went on unjudged, and a write that was given up but
still landed. All three are the same fault: **whether a write may happen was decided from what the page remembered,
and the page's memory can be wrong.**

The new shape turns it round. **No state permits a write.** States only say what the label shows and what he can
click. A write can come out of one function only, and that function begins by reading the file.

## 2. The states

One variable. Only in `checking` is the file touched at all.

| State | Label | What may happen to the file | How it ends |
|---|---|---|---|
| `none` | In this browser only | nothing: there is no story file | Save to a file…, Open a story file… |
| `asleep` | button "Keep saving to X" (or "Open X…" when the story on screen is not X's story) | nothing: the browser has not allowed it on this visit | his click, then the browser's question |
| `refused` | X · NOT saving | nothing | his click on "Try again" |
| `stopped` | X · not saving yet / NOT saving · another tab is ahead | nothing: a message holds saving, or another tab is ahead | the message is answered; he chooses between the tabs |
| `checking` | X · saving… (from the moment the story changed), unchanged otherwise | **the one road, section 3** | the road ends in one of the three below |
| `in step` | X · saved 14:02 | nothing until the story changes or a look is due | the story changes; a look finds the file changed |
| `question` | X · needs your answer | nothing, until he answers this very question | his answer, which goes down the road |
| `trouble` | X · NOT saved | nothing; a reason is shown (cannot be read, locked, the disk has not answered, no copy could be kept) | the next save, "Try again", coming back to the tab: each is a new run of the road |

"Saved" is not a state that code sets. It is worked out (section 4).

## 3. The one road to the file

Every cause of a write (the autosave, "Keep saving", "Try again", an answer to a question, "Save to a file…", coming
back to the tab, a late write settling) calls the same function, one run at a time. It has no shortcut and takes no
"I already know" from its caller.

1. **Gate.** A file is linked, the browser allows it on this visit, saving is not held, this tab is not behind, and
   no earlier write to this file may still land. Otherwise: stop, nothing is read or written.
2. **Read the file now**, with a time limit. A read that fails or runs out of time ends the run: "cannot be read just
   now". It is never taken for "empty", "new" or "may write". If a question was open it stays open. Only "the file is
   not there" is something else: it becomes the question "X is not where it was".
3. **Understand what was read**: a story (with tag, counter, fingerprint), an empty file, a file from a newer version
   of the tool, or not a story.
4. **Judge**, with the rule that held up (`judgeVersions`, `grewOutOf`), into exactly one of:
   - *in step*: the file holds the story on screen. Nothing to write.
   - *continuation*: the file holds exactly a version the story on screen grew out of. Write.
   - *first write*: he has just chosen this file in the Save dialog and it is empty. Write.
   - *answered*: he has clicked "Use this browser's version" on a question that was asked about exactly this text,
     and the question offered it. Keep, then write.
   - *take the file*: he has clicked "Use the file" on a question about exactly this text. The story on screen is
     kept, the file's story goes on screen, and nothing is written.
   - *ask*: everything else. A fresh question, with the file as it is now. The run ends.
5. **Keep first.** Whatever is about to be replaced by something that is not its plain continuation is stored as a
   copy and read back; where the folder is granted it is also written there as a dated file and read back. No
   confirmed copy, and no confirmed download of exactly that text: the run ends, nothing is written.
6. **Write, in a way that can be taken back.** The browser writes into a temporary file and swaps it in only at
   `close()`. So: open the stream, write, then, just before `close()`, read the real file once more. If it no longer
   holds what step 2 read, `abort()` and go back to step 2. If the time limit has passed, `abort()`.
7. **Read back.** The file is read after the write. Only this read (or the read in step 2) sets what the page knows
   about the file. If the story changed meanwhile, the run goes round again for the newer version.

Buttons do not carry permission. "Try again" is simply a new run: it reads and judges like any other. An answer
carries the number of the question it answers; if that is not the question on screen any more, or the file's text is
no longer the text the question showed, nothing is done and the present question is shown. So a dialog that has gone
stale cannot do anything its state no longer allows.

## 4. How "saved" is decided

The page keeps one fact about the file: **what the last completed read found** (the read in step 2 or step 7), and
when. The label is worked out from it each time anything changes:

"X · saved" is shown only when all of these are true: the browser allows the file on this visit; nothing holds saving
and the tab is not behind; no write of ours is under way or may still land; and the fact says the file holds exactly
the story on screen (same tag, same fingerprint).

The story on screen is watched directly, not through the autosave. From the moment he changes the story the label
says "saving…", and a clock that started at that moment turns it into "NOT saved" after 20 seconds unless the file is
in step by then, whichever step was the slow one: the autosave, the read, the write or the read back.

So that the fact does not grow old, the file is looked at again (a read, nothing more) when he comes back to the tab,
every 30 seconds while the tab is in view, and at once where the browser reports a change to the file.

## 5. How a write that was given up is made harmless

Measured in the real engine of Edge 159, headless, on the browser's private file system (`probe\probe.mjs`):

- While a stream is open and written but not closed, the file still holds the old text.
- `abort()` leaves the file exactly as it was.
- A read just before `close()` sees a change made by someone else in the meantime.
- Two streams open at once: the one closed last wins, also when it was opened first. (This is R3-3.)
- `abort()` called while `close()` is under way does nothing: the text lands.

From that:

- A write that is slow or fails **before** `close()` is aborted. It is then known not to have landed.
- A write whose `close()` itself does not come back cannot be stopped. It is marked **in doubt**. While any write to
  a file is in doubt, the gate is shut for that file: no new write is started, the label says "NOT saved: the disk
  has not answered", and everything else (Save to a different file…, Download a copy, Open) works. When the write
  finally settles, whichever way, the road runs again: read, judge, write the latest story, read back.
- So a late write can never land over a newer text of ours, because none was written; and "saved" cannot be shown
  meanwhile, because a write is in doubt.
- Each version is noted in the browser's copy as "tried" the moment its write starts. If the page is closed while a
  write is in doubt and the text lands afterwards, the next visit recognises it as one of its own.

## 6. How a tab that is behind keeps its work

- A tab is behind only when another tab has saved a **different story text** (by fingerprint) since this tab last
  read or saved. Another tab that only moved its clock or camera no longer puts this tab behind: this tab takes note
  and goes on saving. (That was the commonest way into R3-4.)
- The moment a tab learns it is behind, what it holds is stored as a copy and read back. Every later change renews
  that one copy. The line says: "Another tab has saved this story. Changes made here are kept only as a copy until you
  choose." If the copy cannot be stored, the line says the changes exist on screen only and offers a download.
- A behind tab with changes asks the browser's own "leave?" question on closing or reloading.
- The dialog compares tag and counter, and words itself by what it finds: saved by an older copy of the tool (no
  tag), or older by its counter: it says so, and the default is to keep this tab's version. Newer, and this tab has
  no changes of its own: the default is to load it. Both changed, or a different story: no default.
- Open, Go back, New, Example and Import in a behind tab first put that choice to him.

## 7. The twelve rules, one by one

1. **One road.** Sections 2 and 3. The date-and-size shortcut (`seen`) is deleted. `canWrite()` is deleted.
2. **A failed read is never "nothing there".** Step 2. Also in "Save to a file…" (R3-10) and in the folder (R3-6).
   An empty file that he did not just choose in the Save dialog is asked about, not written.
3. **One write at a time, none forgotten.** Sections 4 and 5.
4. **Truthful lineage.** New tag for: the tool's own example (marked in the saved text itself with the fingerprint it
   had as made, so the mark survives visits; an untagged story that is word for word the example's objects and
   events counts as the example too, which covers an older build having saved it); an import; every "Save to a
   file…" (so two files never share a tag). A copy keeps the tag it had when it was kept, and going back to it
   brings that tag back.
5. **Another story never goes into the present file.** Going back to a copy with another tag lets the file go,
   untouched, exactly as New does, and the confirm says so. Same tag: the file stays, the present story is kept
   first, and the road decides (it is a continuation only if the file still holds a version the present story grew
   out of).
6. **No default after a split.** `judgeVersions` gives a default in two cases only: the story on screen is the
   tool's example (the file); or the browser's copy is exactly the version the file was last known to hold, and the
   file carries the same tag with a higher counter (the file). In every other question nothing is highlighted and
   the text says that both have changes the other does not have.
7. **Behind.** Section 6.
8. **Sentences from the true state.** Before New, Example, Import and Go-back-to-another-story the road is run
   first, so the file is brought up to date where that is possible. The sentence is then one of three, chosen by the
   fact: "X holds the story you have now"; "X does not have the changes made since …; the story you have now is kept
   among the earlier copies; X stays as it is"; or, when the browser has not allowed the file on this visit, "X has
   not been opened on this visit", with a button "Bring X up to date first". A file from a newer version of the
   tool is called that and is offered no replacing at all. "Opened … saved to it from now on" only when the road
   ended in step.
9. **Copies by a running number.** Every copy gets the next number when it is stored or renewed. Order and limits go
   by that number only: the 20 highest of the "before" copies, the 14 highest of the dated ones. Dates are labels.
10. **The folder.** The story file is reached through the folder without creating it. The text about to be replaced
    is written there as a dated file, read back, before the story file is touched.
11. **The fingerprint** covers name, objects, events, the hidden list, the layers, unknown fields and the items this
    version cannot read. Out: the story clock, the camera, the panel layout. It is taken from a settled form (events
    in date order, layers with their defaults filled in, missing ids replaced by ids made from the content), so the
    same file gives the same fingerprint at every reading. Unknown fields and unreadable items are carried through
    untouched and written back. Fingerprints recorded by `a42852f` are still compared the old way.
12. **The small ones.** R3-16 follows from 4. R3-17 from 8, and the remembered file now records which story it
    belongs to. R3-18: where the browser has the file functions, "download" in the "no copy could be kept" message
    is a real save that is read back, and only then is "Go ahead" enabled. R3-19 from 11. R3-20 from 4, and every
    call to the copy store gets a time limit. R4-5 and R4-6: the line is held inside the visible view at every
    width, its buttons never shrink or leave it, and it shortens the file name, never the reason. R4-7 and R4-8: each
    sentence rewritten. S1: a short message before the Save dialog. S2: "go ahead without a copy" names the one text
    that was downloaded, and skips that copy only.

## 8. What I think is wrong, or cannot be done in a browser

1. **"Saved only when the file holds exactly the story on screen."** A page is not told when a file changes on
   disk. It can only know what its last read found. With the looks of section 4 the fact is at most 30 seconds old
   while the tab is in view. The tester must judge "saved" against the engine's last look, or give the engine a look
   after it changes the file from outside.
2. **"Never overwritten with anything that is not its continuation."** A browser has no "replace only if unchanged".
   Between the last read (just before `close()`) and the swap, a change from another computer is overwritten unseen.
   Normally that is milliseconds. If `close()` hangs it is as long as the hang, and a `close()` under way cannot be
   stopped (measured). The engine then refuses further writes and says NOT saved, but cannot stop that one landing.
3. **The "leave?" question** is the browser's, in the browser's words, and it is not shown after a crash, a power
   cut, or in a tab he never clicked in. The copy made at once is the guarantee; the question is a courtesy.
4. **A copy "at once" needs somewhere to put it.** If the copy store refuses and the browser's own storage belongs
   to the other tab, a behind tab has nowhere to keep its work without a click. It then says so in the line and
   offers the download.
5. **A download cannot be confirmed** by a page in Firefox. There the button will read "I have the file: go ahead"
   once the download was started. In Edge and Chrome it is confirmed by reading the saved file back.
6. **S1**: if Edge empties an existing file in the Save dialog, an emptied file and a new file look the same to the
   page. Both are written. Only the message before the dialog protects him.
7. **Rule 10, a question back**: if the dated file in the folder cannot be written but the copy in the browser is
   confirmed (or the other way round), I would go ahead with the one confirmed copy and say which. Requiring both
   would make a full disk or a refusing copy store a dead end again.
8. **Rule 5, a question back**: a copy with no tag at all (kept while the story had none) cannot be told to be this
   story or another. I would offer both ("go back and keep saving to X" / "go back, in this browser only"), with no
   default, as was decided for an untagged browser copy. The alternative is to treat it as another story always.
9. **Rule 11 reaches into `scenario.js`**: carrying unknown fields and unreadable items through means `validate`,
   `apply` and `serialize` keep them (objects keep their unknown fields; items that cannot be read are kept aside
   and written back). With that, "part of the file cannot be read" stops being a danger and its question
   disappears. The undo session works in the same file, so the order of building matters.

## 9. Proof so far, and what comes

Reproduced as failing tests against `a42852f` in my scratch copy, twelve of twelve failing:
R3-1 (three ways: Try again, an ordinary edit, only the clock moving), R3-2, R3-3, R3-4, R3-6, R3-8, R3-9, R3-10,
R3-11, R3-12. Not reproduced by me: R3-5, R3-7, R3-13 to R3-20 and the R4 findings, which need the page; I have read
the code at the lines given and agree with each cause.

To come, in this order once the repository is mine to write in: the engine in my scratch copy against these twelve
tests and the present 79; then against the random-sequence tester; then the interface and its click-through tests;
then Help, README and the build log.
