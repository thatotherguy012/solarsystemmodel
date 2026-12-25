# Layout A and the new timeline: the one fix list (reviewed build `53e03a1`)

One hostile reviewer, one round. Evidence in `coordinator-scratch\qa6\r9\` (pictures named below; 125 % pictures are 1920 px wide, measurements are in page pixels). Frozen copies: `...\scratchpad\qa6\frozen\` (`full-edition\`, `light\`, `older\before-layout-light\`, `src\`). Edge, headless, real graphics card, 1536 x 730 at 125 % unless noted.

There is **no further review** after this list. Each fix is proved by a test that fails before it.

## Verdict, and what held up (keep it exactly)
- No blocker, and nothing he could do before is gone: every control of the old page has a counterpart (the reviewer's inventory covers search, the list and its row buttons, the scenario's menu, layers, the View menu, Simple / Full, ship commands, the inspector's actions, step, speed, Reverse, Now, spans, events, the milestones switch, the Julian day, undo, redo, Add, Tools, Help). All keys behave as before; `I` now does nothing when nothing is selected, and Shift+comma and Shift+full stop are new.
- Your share figures hold: nothing selected 91.6 % (Scenic) and 91.0 % (Chart); a planet selected 79.5 and 80.3; a ship selected 76.4; list open 77.2; timeline open 80.0. Also measured: ship and timeline open 65.6; list, ship and timeline open 54.2; first sight with the note and message showing 88.2 (the old light edition: 45.2); "View from here" 75.1; 1100 x 600 quiet 82.8; 1920 x 1080 at 100 % quiet 95.4.
- Bars sit where the trips are (21 of 22 checked); Previous and Next visited all 60 stops in order and named each; the measured gap equals the dates; edge dates (1611, 500 BC, 1900, 2300), an empty scenario and one with only a base gave no errors; with 150 ships it plays at 60 frames a second, selecting 38 ms (old 39), a date step 48 (45), opening the list 55 (49); old saved work went old to new to old intact; every dialog opened and closed; Chrome and Firefox work; no page errors.

## Findings and what is wanted

**1. Major. The timeline can stay on the wrong years after the clock jumps.** Turn the wheel over the timeline or drag it; within 1.5 seconds type a date and press Enter, or press N: the clock says 2187-03-14 while the timeline still shows late 2026 to early 2028, with no handle, and stays wrong until the next change of the clock. 4 of 4 (Edge full, Edge light typed date, Edge light N, Firefox). `a14-real-date.png`, `a7-light-panN.png`, `a13-firefox-layers.png`. `src\ui\timeline.js`, `followTime` with `interacting()` / `IDLE_MS`; the ‹ › buttons already avoid it. **Wanted:** whenever the clock jumps (a typed date, N, Now, Previous or Next, a click on an event or milestone anywhere, a jump from a dialog), the timeline shows the clock at once, whatever he did a moment before. Only a drag or wheel that he is still in the middle of may hold it.

**2. Major. "Whole scenario" is a trap for a scenario with a distant prologue** (the reviewer's has a 1611 prologue and trips in 2026 to 2029).
- (a) Press Whole scenario, then "1 yr": the tooltip promises "1 yr around the clock", the strip shows 2026-01-06 to 2027-01-07, only 12.5 days after the clock, so the coming events are off the right edge, and no button returns to the opening view.
- (b) Press it once, then reload: the timeline opens on 1805 to 2248, every trip a sliver, because the span is saved and the position is not. `a5-reload.png`.
- (c) With a prologue in 1611 and an epilogue in 2300, "Whole scenario" shows 1705 to 2205: both ends missing, a "1" under each arrow; the limit is 500 years. `a5-690yr.png`.
**Wanted:** the span buttons do what their tooltip says, with the clock placed so that what is coming is in view; one plain control returns to "near the clock", the opening view; on opening, the timeline shows what lies near the clock whatever was last looked at; "Whole scenario" shows everything, however many centuries, and says how long that is.

**3. Major. Speed, step and direction are invisible with the timeline closed, and their keys give no sign.** Press `]` three times: 1 day/s became 1 year/s and the bottom bar is pixel-identical before and after; time running backwards looks like forwards. `a14-real-speed.png`, `a7-reverse-playing.png`. New with this layout. **Wanted:** the slim bar says the speed whenever time is running or the speed is not the usual one, and says plainly when time runs backwards; a key that changes speed, step or direction gives a short sign of the new value. It must cost almost no room.

**4. Major in a small window. The object list covers the ship's commands.** At 1100 x 600, list open, ship selected: the ship's name and "Go to" lie under the list and cannot be clicked. Overlap in Simple: 63 px at 1200 wide, 113 at 1100, 183 at 960; in Full 107, 157, 227; none at 1280 or wider, though in Full at 1280 the bar slips 3 px under the inspector. `a6-small-tall.png`, `a6-small-measure.png`. **Wanted:** at every width from 960 up, with any sheets open, the ship's command bar is fully visible and clickable.

**5. Minor. After "find, type, Enter" the keyboard stays in the search box**, so `I`, G, T, O, C and Space do nothing until he clicks elsewhere, although the tip says "select a ship and press G". **Wanted:** once Enter has taken him to the object, the keys work.

**6. Minor. The number that the clock stands in often does not open**: the clock's handle takes the click (2 of 3 positions). `a14-count-20.png`. **Wanted:** a count always opens on a click.

**7. Minor. The Events window describes the old timeline**: milestones "are shown as hollow ticks under the story events on the timeline" (`src\ui\modals\milestonesSection.js:19`). `a6-x-addevent.png`.

**8. Minor. Help and the View menu's tooltip promise the Julian day "beside the clock" in Full**; it shows only with "More" open, in the controls row. README has it right. Make the two texts true; leave the Julian day where it is.

**9. Minor. With more than 6 moving ships the closed timeline is one grey band**, while Help says it shows "every trip as a line in its ship's colour". `a4-slim.png`. Make Help say what happens. (Colour by faction comes with the next job.)

**10. Minor. A long scenario name cannot be read in full**: the button cuts it, its tooltip lists only the menu's actions, the menu is headed "Scenario", and Rename… shows part of it. `a10-long.png`, `a10-rename.png`. **Wanted:** the full name in the tooltip and at the head of the menu, and a rename box wide enough to show it or to scroll.

**11. Minor. In "View from here" the timeline's ships look clickable but do nothing**, without a word. **Wanted:** a short line that says to leave the view first, as undo does there.

**12. Minor. Messages say "Scenario ▾", but no button is called that now.** Lines: `src\ui\modals\importExport.js` 7, `src\ui\modals\moonNotice.js` 7, `src\ui\historyUi.js` 1, `src\ui\modals\help.js` 8, `README.md` 13, and `src\ui\storyFileUi.js` 12. **Wanted:** one wording everywhere a person is sent to that menu, naming what he actually sees (the scenario's name at the top). You may change those sentences in `importExport.js`, `moonNotice.js`, `historyUi.js`, Help and README, wording only. Do **not** edit `src\ui\storyFileUi.js`: list its lines in your report for the session that owns it.

**13. Minor. A forgotten search leaves an empty list** that says nothing; closed and reopened, the old word is still there and the list still blank. `a7-search-none.png`. **Wanted:** "Nothing matches …" with one click to clear.

**14. Minor. Timeline hover boxes cover the ship's commands and sometimes the selected ship; after a measurement the box stays until the mouse moves.** `a14-cut.png`, `a5-gap2.png`. **Wanted:** the boxes keep clear of the command bar, and a finished measurement stays readable but goes on Esc or a click elsewhere.

**15. Minor (the old layout did it too). "＋ Event", then Esc, leaves an event called "Event 5" in the scenario.** **Wanted:** an event that was just added and never edited is gone when he escapes.

**16. Cosmetic (old too). Shift-clicking a second ship in the list can mark text all over the window blue.** `a7-light-multi.png`.

**17. Cosmetic.** Stepping to an arrival that is also an event says "Ardent arrives Mars, Ardent arrives at Mars".

**18. Cosmetic.** The first message says "press Help for controls"; the button is now a question mark with no word on it.

**19. Cosmetic, Firefox only.** The little calendar beside the date is invisible. `ff-light-picker.png`, `ff-old-picker.png`. Fix if it is cheap.

## Two changes of behaviour the reviewer noticed: my decisions
- Clicking an event while time runs now stops time: keep it; say so in Help in a few words.
- Clicking a trip line selects the ship and does not set the date; on the closed strip 12 % of its area does this. **On the closed strip a click always sets the clock** (its lines are too thin to aim at). In the opened lanes a click on a bar selects the ship, as now.

## Also in this pass
- Your from-disk click-through run predated your last three layout fixes: at the end of this pass run all three groups on the final code.
- Leave what the reviewer listed as not tested alone, except where a fix above touches it.
