# For the job on keeping the scenario in a file: a test that fails now and then

Written 2026-12-24 by the session that fixed the layout's list. I did not touch the story-file code.

- **Which:** `tests/e2e/story-file.spec.js:415`, "B3 damaged browser text, then "Carry on with the example"...". After the reload the message
  "Your saved story could not be read" never comes.
- **How often:** once in the final `file` run (2 browsers at once, processor full with other work), once in 30 with `--workers=6`. 16 of 16 passed with 2
  browsers on the new build, and 16 of 16 on `53e03a1`. It passed in the `dev` run.
- **What the recording shows** (`b3-damaged-text-test-failure-trace.zip`, here; open with `npx playwright show-trace`): before the damage the browser held "Three
  weeks of work". After the reload the page shows a whole, valid "My Story", the text that `seed()` plants at the start. `seed()` plants
  it only when `__seeded` is missing from the browser's storage. So after the reload the storage was empty, or older than the first planting.
- **Likely, not proven:** Chrome under load gives the reloaded page of a `file://` address an empty storage. I ran a temporary copy of the test 130 times (`--workers=6` and `9`) in which `seed()` wrote to
  `sessionStorage` each time it looked: the message came 130 times. In 3 runs the entry from before the reload was gone from `sessionStorage`, while `localStorage` was
  whole. No code of the tool touches that entry, so Chrome does lose storage over a reload under load. The failure itself did not come
  with the counter in. If it is ever caught with one planting only, this explanation is wrong and the tool itself put an older story back, which would matter.
- **What the tool did in that state:** it showed the planted story and offered "Keep saving to My Story", as after any reload; the recording ends there.
