// The findings of the second hostile review (STORY-FILE-ROUND3.md) that the tester can meet, each as a description of the
// failure (never of the steps): used only to say which of them random search has found (--teeth). `log` is what was done, with the state of the
// tab before and after; nothing here steers the search.
const asked = /^question about the file/, ANSWERS = ['use the file', 'use this browser\'s version', 'replace the file', 'write to it anyway', 'write it again'];
const upTo = (v, g) => g.log.slice(0, v.step);
const overwrote = (v) => /^(unasked|wrong-book)/.test(v.cls) && !v.late;
const spoiled = (n) => !!n && (/spoiled/.test(n.lossyOf?.what ?? '') || spoiled(n.from));

export const FINDINGS = [
  { id: 'R3-1', title: 'a read that fails while he answers the question; then the file is overwritten unasked', is: (v, g) => {
    if (!overwrote(v)) return false;
    const log = upTo(v, g).filter((l) => l.op.tab === v.tabNo);
    const k = log.findLastIndex((l) => l.op.op === 'click' && asked.test(l.op.dialog) && ANSWERS.includes(l.op.button) && l.before === 'question' && l.after === 'failed');
    return k >= 0 && !log.slice(k + 1, -1).some((l) => l.after === 'question');
  } },
  { id: 'R3-2', title: '"Try again" in a dialog gone stale overwrites a file that is under a question', is: (v, g) => { const l = upTo(v, g).at(-1); return overwrote(v) && l?.op.button === 'try again' && l.before === 'question'; } },
  { id: 'R3-3', title: 'a write given up after 20 s lands later over newer text', is: (v) => /^(unasked|wrong-book)/.test(v.cls) && v.late && v.own },
  { id: 'R3-4', title: 'work done in a tab that is "behind" is lost when it is closed', is: (v) => v.cls.startsWith('lost:story:tab-closed:behind') },
  { id: 'R3-5', title: '"X keeps the story you have now" is false', is: (v) => v.cls === 'file-sentence' },
  { id: 'R3-6', title: 'a renamed file is silently made again', is: (v) => v.cls.startsWith('recreated:') },
  { id: 'R3-7', title: 'beside an older build the highlighted button loads the OLDER story', is: (v) => v.cls === 'default-older:another tab is ahead' },
  { id: 'R3-8', title: 'after a split one side is highlighted', is: (v) => v.cls === 'default-after-split:question:versions' },
  { id: 'R3-9', title: 'one unreadable object in the browser\'s copy deletes it from a healthy file', is: (v) => v.cls.startsWith('unasked:parts-left-out') && spoiled(v.node) && !/unreadable object|does not know/.test(v.prevNode?.what ?? '') },
  { id: 'R3-10', title: '"Save to a file…" over a file that cannot be read just then keeps no copy', is: (v) => v.cls === 'no-copy:writeFile<saveToFile' },
  { id: 'R3-11', title: 'going back to a copy of another book puts it into the present file', is: (v) => v.cls.startsWith('wrong-book') && !v.late && /gone back to/.test(v.node?.what ?? '') },
  { id: 'R3-12', title: 'with a wrong clock the copy just made is deleted by the next one', is: (v, g) => /^lost:story:copy-deleted/.test(v.cls) && upTo(v, g).some((l) => l.op.op === 'computerClock') },
  { id: 'R3-13', title: 'a file from a newer version of the tool: replacing it is highlighted', is: (v) => /^default-.*:question:unreadable$/.test(v.cls) },
  { id: 'R3-14', title: 'the tool\'s own example gets into the story file', is: (v) => /^example:.*answerQuestion/.test(v.cls) },
  { id: 'R3-15', title: '"saved" stays up while a read hangs', is: (v) => v.cls === 'untrue-saved' && v.readHangs },
  { id: 'R3-19', title: 'the hidden list or an unknown field is lost or replaced silently', is: (v) => /hidden-or-unknown-part/.test(v.cls) && !v.cls.startsWith('saved-lag') },
];
