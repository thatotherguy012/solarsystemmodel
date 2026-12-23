// The rules of the story file and its dated copies (src/sim/storyRules.js): which copies are kept, when a day gets a
// copy, and what is done when the file on disk and the browser's copy differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contentKey, judgeFile, dayOf, dayCopyNeeded, planCopies, baseName, copiesFolderName, copyFileName, parseCopyFileName, failureKind, KEEP_DAYS,
} from '../../src/sim/storyRules.js';

const doc = (over = {}) => ({
  version: 1, name: 'My Story', savedAt: '2026-12-22T10:00:00.000Z',
  objects: [{ id: 'a', name: 'Kestrel', type: 'ship', motion: { kind: 'orbit', parent: 'earth', aKm: 7000 } }],
  events: [{ id: 'e', jd: 2520000.5, title: 'Launch' }],
  view: { jd: 2520000.5, focus: 'sun' },
  ...over,
});

// ------------------------------------------------------------------ what counts as the story

test('the story is its name, objects and events: the save time and the view do not count', () => {
  const k = contentKey(doc());
  assert.equal(contentKey(doc({ savedAt: '2027-01-01T00:00:00.000Z' })), k, 'a later save time is the same story');
  assert.equal(contentKey(doc({ view: { jd: 2520100.5, focus: 'mars', selection: 'a' } })), k, 'the clock and the camera are not the story');
  assert.equal(contentKey(doc({ ephemeris: 3 })), k);
  assert.notEqual(contentKey(doc({ name: 'Another Story' })), k);
  assert.notEqual(contentKey(doc({ events: [] })), k);
  const moved = doc(); moved.objects[0].motion.aKm = 7001;
  assert.notEqual(contentKey(moved), k, 'one number in one orbit is a change');
});

test('the same story written with its fields in another order compares equal', () => {
  const a = doc();
  const b = doc({ objects: [{ motion: { aKm: 7000, parent: 'earth', kind: 'orbit' }, type: 'ship', name: 'Kestrel', id: 'a' }] });
  assert.equal(contentKey(a), contentKey(b));
  assert.equal(contentKey(null), '');
});

// ------------------------------------------------------------------ the file on disk against the browser's copy

test('judging the file: the five cases', () => {
  // the same story in both: nothing to do
  assert.equal(judgeFile({ fileKey: 'A', browserKey: 'A', syncedKey: 'A' }), 'same');
  assert.equal(judgeFile({ fileKey: 'A', browserKey: 'A', syncedKey: null }), 'same');
  // the file is as this browser left it, and the browser has moved on: write on, no question
  assert.equal(judgeFile({ fileKey: 'A', browserKey: 'B', syncedKey: 'A' }), 'browser-newer');
  // the file was changed somewhere else and this browser has not changed: the file is newer, ask
  assert.equal(judgeFile({ fileKey: 'B', browserKey: 'A', syncedKey: 'A' }), 'file-newer');
  // both changed: ask
  assert.equal(judgeFile({ fileKey: 'B', browserKey: 'C', syncedKey: 'A' }), 'both-changed');
  // the file cannot be read as a story: never overwritten without asking
  assert.equal(judgeFile({ fileKey: null, browserKey: 'A', syncedKey: 'A' }), 'file-unreadable');
});

test('with nothing known about the last save to the file, a difference is always a question', () => {
  // (a file opened for the first time, or the browser forgot: neither side may be taken for the older one)
  assert.equal(judgeFile({ fileKey: 'B', browserKey: 'A', syncedKey: null }), 'both-changed');
});

// ------------------------------------------------------------------ dated copies

const day = (d, key) => ({ id: `day:${d}`, kind: 'day', day: d, at: `${d}T18:00:00.000Z`, key });

test('a day gets a copy only if the story changed since the newest copy', () => {
  // no copies yet: the first one is made
  assert.deepEqual(dayCopyNeeded({ key: 'A', day: '2026-12-22', copies: [] }), { write: true, id: 'day:2026-12-22' });
  // a new day, the same story: no copy (a day without changes is not a day "that had changes")
  assert.equal(dayCopyNeeded({ key: 'A', day: '2026-12-23', copies: [day('2026-12-22', 'A')] }).write, false);
  // a new day, a changed story: a copy for the new day; the earlier day's copy is not touched
  assert.deepEqual(dayCopyNeeded({ key: 'B', day: '2026-12-23', copies: [day('2026-12-22', 'A')] }), { write: true, id: 'day:2026-12-23' });
  // the same day, changed again: the day's own copy is replaced (it is the story as it was left that day)
  assert.deepEqual(dayCopyNeeded({ key: 'C', day: '2026-12-23', copies: [day('2026-12-22', 'A'), day('2026-12-23', 'B')] }), { write: true, id: 'day:2026-12-23' });
  // nothing to copy
  assert.equal(dayCopyNeeded({ key: '', day: '2026-12-23', copies: [] }).write, false);
});

test('an earlier day is never rewritten by a later look at it (the clock was set back)', () => {
  assert.equal(dayCopyNeeded({ key: 'Z', day: '2026-12-20', copies: [day('2026-12-22', 'A')] }).write, false);
});

test('copies kept: the 14 most recent days that had changes, however far apart', () => {
  // twenty working days, one a week: the 14 newest stay, the 6 oldest go
  const copies = [];
  for (let i = 0; i < 20; i++) copies.push(day(dayOf(new Date(2026, 0, 5 + 7 * i, 12)), `k${i}`));
  const plan = planCopies(copies);
  assert.equal(KEEP_DAYS, 14);
  assert.equal(plan.keep.length, 14);
  assert.deepEqual(plan.drop, copies.slice(0, 6).map((c) => c.id));
  assert.ok(plan.keep.includes(copies[19].id) && plan.keep.includes(copies[6].id));
  // at most one a day is in the nature of the id; fourteen or fewer: nothing is dropped
  assert.deepEqual(planCopies(copies.slice(6)).drop, []);
});

test('copies made before a story was replaced, and damaged texts, are counted apart from the daily ones', () => {
  const copies = [];
  for (let i = 0; i < 14; i++) copies.push(day(dayOf(new Date(2026, 11, 1 + i, 12)), `k${i}`));
  for (let i = 0; i < 10; i++) copies.push({ id: `before:${i}`, kind: 'before', day: '2026-12-10', at: `2026-12-10T10:0${i}:00.000Z` });
  for (let i = 0; i < 5; i++) copies.push({ id: `damaged:${i}`, kind: 'damaged', day: '2026-12-11', at: `2026-12-11T10:0${i}:00.000Z` });
  const plan = planCopies(copies);
  assert.equal(plan.keep.filter((id) => id.startsWith('day:')).length, 14, 'no daily copy is dropped to make room for the others');
  assert.deepEqual(plan.drop.filter((id) => id.startsWith('before:')), ['before:0', 'before:1'], 'the 8 newest are kept');
  assert.deepEqual(plan.drop.filter((id) => id.startsWith('damaged:')), ['damaged:0', 'damaged:1'], 'the 3 newest are kept');
});

test('the day is the day on this computer\'s clock, not in Greenwich', () => {
  assert.equal(dayOf(new Date(2026, 11, 22, 0, 30)), '2026-12-22');
  assert.equal(dayOf(new Date(2026, 11, 22, 23, 30)), '2026-12-22');
  assert.equal(dayOf('not a date'), null);
});

// ------------------------------------------------------------------ names of the copies beside the story file

test('copies in the folder carry the story file\'s name and the date, and are recognised again', () => {
  const file = 'My Story.solarsystem.json';
  assert.equal(baseName(file), 'My Story');
  assert.equal(baseName('plain.json'), 'plain');
  assert.equal(copiesFolderName(file), 'My Story - earlier copies');
  const name = copyFileName(file, { kind: 'day', day: '2026-12-22' });
  assert.equal(name, 'My Story 2026-12-22.solarsystem.json');
  assert.deepEqual(parseCopyFileName(file, name), { kind: 'day', day: '2026-12-22' });
  const before = copyFileName(file, { kind: 'before', at: new Date(2026, 11, 22, 14, 5, 9) });
  assert.equal(before, 'My Story before 2026-12-22 14.05.09.solarsystem.json');
  assert.equal(parseCopyFileName(file, before).kind, 'before');
  // a file that is not one of this story's copies is never listed (and so never deleted)
  assert.equal(parseCopyFileName(file, 'My Story.solarsystem.json'), null);
  assert.equal(parseCopyFileName(file, 'Other Story 2026-12-22.solarsystem.json'), null);
  assert.equal(parseCopyFileName(file, 'My Story holiday photo.jpg'), null);
  assert.equal(parseCopyFileName(file, 'My Story 2026-12-22.solarsystem.json.bak'), null);
});

// ------------------------------------------------------------------ why a save failed

test('the browser\'s errors, as measured in Microsoft Edge 159, are told apart', () => {
  assert.equal(failureKind({ name: 'InvalidStateError' }), 'in-use'); // open in a program that locks it
  assert.equal(failureKind({ name: 'NoModificationAllowedError' }), 'read-only');
  assert.equal(failureKind({ name: 'NotAllowedError' }), 'permission');
  assert.equal(failureKind({ name: 'SecurityError' }), 'permission'); // "User activation is required"
  assert.equal(failureKind({ name: 'NotFoundError' }), 'missing');
  assert.equal(failureKind({ name: 'QuotaExceededError' }), 'disk-full');
  assert.equal(failureKind(new Error('something else')), 'other');
  assert.equal(failureKind(null), 'other');
});
