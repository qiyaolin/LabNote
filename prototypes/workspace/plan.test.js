'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDay, readValue, recordValue, setDone, reschedule,
  statusFor, endOfDay, brief, advance, stage,
} = require('./plan.js');

function checkDay(d, day, scheduled, confirmed, unconfirmed) {
  const summary = endOfDay(d, day);
  assert.deepEqual(summary.scheduled, scheduled);
  assert.deepEqual(summary.confirmed, confirmed);
  assert.deepEqual(summary.unconfirmed, unconfirmed);
}

function progress(d) {
  return ['A', 'B', 'C'].map(id => advance(d, id, 15));
}

test('a recorded value and confirmation are independent', () => {
  const d = createDay();
  assert.equal(readValue(d, 'A'), '24.80');
  assert.equal(readValue(d, 'B'), '31.20');
  assert.equal(readValue(d, 'C'), '');
  checkDay(d, 15, ['A', 'B', 'C'], ['A'], ['B', 'C']);
  checkDay(d, 16, [], [], []);

  const before = progress(d);
  setDone(d, 'C', true);
  assert.equal(readValue(d, 'C'), '');
  assert.equal(advance(d, 'C', 15).completed, before[2].completed + 1);
  setDone(d, 'C', false);
  recordValue(d, 'C', '17.00');
  assert.equal(readValue(d, 'C'), '17.00');
  checkDay(d, 15, ['A', 'B', 'C'], ['A'], ['B', 'C']);
  assert.deepEqual(progress(d), before);
});

test('invalid edits leave the previous value and status intact', () => {
  const d = createDay();
  const before = { ...statusFor(d, 'B') };
  for (const invalid of ['31oops', 'NaN', 'Infinity']) {
    assert.throws(() => recordValue(d, 'B', invalid));
    assert.equal(readValue(d, 'B'), '31.20');
    assert.deepEqual(statusFor(d, 'B'), before);
  }
});

test('confirming or reopening B affects only its own progress', () => {
  const d = createDay();
  const [a, b, c] = progress(d);
  setDone(d, 'B', true);
  checkDay(d, 15, ['A', 'B', 'C'], ['A', 'B'], ['C']);
  assert.match(brief(d, 15), /2 of 3 scheduled samples/);
  assert.deepEqual(progress(d), [a, { ...b, completed: b.completed + 1 }, c]);
  setDone(d, 'B', false);
  assert.equal(readValue(d, 'B'), '31.20');
  assert.deepEqual(progress(d), [a, b, c]);
  checkDay(d, 15, ['A', 'B', 'C'], ['A'], ['B', 'C']);
});

test('moving C changes only its current date and revision', () => {
  const d = createDay();
  const before = progress(d);
  const a = { ...statusFor(d, 'A') };
  const b = { ...statusFor(d, 'B') };
  const c = { ...statusFor(d, 'C') };
  assert.equal(c.originalDay, 15);
  assert.equal(c.day, 15);
  assert.equal(c.revision, 1);
  assert.equal(c.done, false);
  assert.throws(() => reschedule(d, 'A', 16));
  recordValue(d, 'C', '12.50');
  reschedule(d, 'C', 16);
  const moved = statusFor(d, 'C');
  assert.equal(moved.originalDay, 15);
  assert.equal(moved.day, 16);
  assert.equal(moved.revision, 2);
  assert.equal(moved.done, false);
  assert.equal(readValue(d, 'C'), '12.50');
  assert.deepEqual(statusFor(d, 'A'), a);
  assert.deepEqual(statusFor(d, 'B'), b);
  checkDay(d, 15, ['A', 'B'], ['A'], ['B']);
  checkDay(d, 16, ['C'], [], ['C']);
  assert.match(brief(d, 15), /1 of 2 scheduled samples/);
  assert.deepEqual(progress(d), before);
});

test('the English brief reflects corrections and confirmations separately', () => {
  const d = createDay();
  const initial = brief(d, 15);
  assert.doesNotMatch(initial, /\p{Script=Han}/u);
  for (const token of ['A', 'B', 'C', '24.80', '31.20']) {
    assert.ok(initial.includes(token), `Missing ${token} in brief`);
  }
  recordValue(d, 'B', '33.00');
  const corrected = brief(d, 15);
  assert.ok(corrected.includes('33.00'));
  assert.ok(!corrected.includes('31.20'));
  setDone(d, 'B', true);
  assert.notEqual(brief(d, 15), corrected);
  assert.ok(brief(d, 15).includes('33.00'));
});

test('a later confirmation does not advance the previous day', () => {
  const d = createDay();
  const before = advance(d, 'C', 15);
  reschedule(d, 'C', 16);
  recordValue(d, 'C', '12.50');
  setDone(d, 'C', true);
  assert.deepEqual(advance(d, 'C', 15), before);
  assert.match(stage(d, 'C', 15), /12\/16/);
  assert.doesNotMatch(brief(d, 15), /12\.50/);
  assert.equal(advance(d, 'C', 16).completed, before.completed + 1);
  assert.match(brief(d, 16), /confirmed \(plan v2\)/);
});

test('a correction after moving a row preserves the original reading date', () => {
  const d = createDay();
  reschedule(d, 'B', 16);
  recordValue(d, 'B', '');
  assert.deepEqual(endOfDay(d, 15).entered, ['A']);
  assert.doesNotMatch(brief(d, 15), /concentration:  ng/);
  recordValue(d, 'B', '35.00');
  assert.deepEqual(endOfDay(d, 15).entered, ['A','B']);
  assert.deepEqual(endOfDay(d, 16).entered, []);
  assert.match(stage(d, 'B', 16), /12\/15/);
  assert.match(brief(d, 16), /Reading from Dec 15: 35\.00/);
});
