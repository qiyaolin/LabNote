'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {seed, valid, commit, validate, draft} = require('./model.js');
const copy = x => JSON.parse(JSON.stringify(x));

test('samples are fictional, stable and independent', () => {
  const book = seed();
  assert.equal(validate(book), book);
  assert.deepEqual(book.rows.map(r => r.id), ['R01', 'R02', 'R03', 'R04', 'R05', 'R06']);
  assert.equal(book.rows.filter(r => r.c).length, 2);
  assert.equal(book.rows.filter(r => r.a || r.b).length, 1);
  assert.equal(draft(book), [
    'NanoDrop readings · Draft', '2026-12-15', '',
    'R01 · Coral-01 — Concentration 24.80 ng/µL',
    'R02 · Coral-02 — Concentration 31.20 ng/µL, A260/A280 1.81'
  ].join('\n'));
  commit(book, 'R01', 'c', '8.2');
  assert.equal(seed().rows[0].c, '24.80');
});

test('only decimal syntax is checked, with no scientific cutoffs', () => {
  for (const x of ['', '0', '00.00', '+7.000', '-0', '-.83', ',5', '23,450', '1'.repeat(24)]) {
    assert.equal(valid(x), true, x);
  }
  const book = seed();
  for (const x of [null, undefined, 1, false, [], {}, NaN, Infinity, 'NaN', ' ', '.', '+', '2.',
    '.2.3', '4,2,1', '7.0x', '12\n', '1e3', '=2/3', '9'.repeat(25)]) {
    assert.equal(valid(x), false, String(x));
    if (![' ', '12\n'].includes(x)) assert.throws(() => commit(book, 'R01', 'c', x));
  }
  assert.throws(() => commit(book, 'R01', '__proto__', '1'));
  assert.throws(() => commit(book, 'R09', 'a', '1'));
  assert.deepEqual(book, seed());
});

test('edits, clearing, decimal comma and unchanged cells produce a consistent history', () => {
  const book = seed();
  assert.equal(commit(book, 'R01', 'c', ' 24,80 '), false);
  assert.equal(commit(book, 'R01', 'c', ' 24,800 '), true);
  assert.equal(commit(book, 'R01', 'c', '24.800'), false);
  assert.equal(book.rows[0].c, '24.800');
  assert.equal(commit(book, 'R01', 'c', ' '), true);
  assert.equal(book.rows[0].c, '');
  assert.deepEqual(book.log.map(c => [c.id, c.key, c.before, c.after]), [
    ['R01', 'c', '24.80', '24.800'], ['R01', 'c', '24.800', '']
  ]);
  assert.doesNotMatch(draft(book), /R01|24\.80/);
  assert.deepEqual(validate(copy(book)), book);
});

test('optional values are retained per sample, independent of concentration', () => {
  const book = seed();
  commit(book, 'R03', 'b', '0');
  commit(book, 'R03', 'c', '0.00');
  commit(book, 'R04', 'a', '.70');
  commit(book, 'R04', 'b', '1.30');
  commit(book, 'R04', 'c', '14.20');
  commit(book, 'R05', 'a', '1.00');
  const lines = draft(book).split('\n');
  assert.deepEqual(lines.slice(5), [
    'R03 · Indigo-01 — Concentration 0.00 ng/µL, A260/A230 0',
    'R04 · Indigo-02 — Concentration 14.20 ng/µL, A260/A280 .70, A260/A230 1.30',
    'R05 · Amber-01 — A260/A280 1.00'
  ]);
  assert.equal(draft(validate(copy(book))), draft(book));
});

test('reject malformed, inconsistent or reordered imports without mutating the original', () => {
  const book = seed();
  commit(book, 'R03', 'a', '0.200');
  commit(book, 'R03', 'a', '1.45');
  for (const x of [null, [], true, {}, 'x', {format: 'labnote.readings'}]) {
    assert.throws(() => validate(x));
  }
  for (const corrupt of [
    b => { b.version = 2; }, b => { b.date = '2027-01-01'; },
    b => { b.extra = true; }, b => { b.rows.pop(); }, b => b.rows.reverse(),
    b => { b.rows[0].id = 'R02'; }, b => { b.rows[3].name = '<svg>'; },
    b => { b.rows[1].b = '9'; }, b => { b.rows[0].extra = ''; },
    b => { b.log[0] = null; }, b => { b.log[1].key = '__proto__'; },
    b => { b.log[1].time = '2026-02-31T00:00:00.000Z'; }, b => b.log.reverse(),
    b => { b.log[0].before = '8'; }, b => { b.log[1].after = b.rows[2].a = '<b>'; },
    b => { b.log[1].after = b.rows[2].a = '1,45'; },
    b => { b.log[1].after = b.rows[2].a = b.log[1].before; },
    b => { b.log[1].extra = 5; }, b => { b.log.length = 0; }
  ]) {
    const bad = copy(book);
    corrupt(bad);
    assert.throws(() => validate(bad), String(corrupt));
  }
  assert.equal(validate(book), book);
});

test('the change limit prevents further mutation but allows no-op edits', () => {
  const book = seed();
  for (let i = 0; i < 5000; i++) commit(book, 'R06', 'c', String(i));
  const snapshot = copy(book);
  assert.equal(validate(book), book);
  assert.equal(commit(book, 'R06', 'c', '4999'), false);
  assert.throws(() => commit(book, 'R06', 'c', '5000'));
  assert.deepEqual(book, snapshot);
  book.log.push({...book.log[4999], before: '4999', after: '5000'});
  book.rows[5].c = '5000';
  assert.throws(() => validate(book));
});
