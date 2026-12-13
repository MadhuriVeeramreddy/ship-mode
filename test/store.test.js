'use strict';
// Day counting and the rollover write rules. Runs against throwaway files in tmp;
// nothing here touches the real sessions.json.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../app/store');

let failures = 0;
function test(name, fn) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ship-')), 'sessions.json');
  try {
    fn(file);
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}

// A store whose idea of "today" is fixed, so the tests do not drift with the clock.
function storeOn(file, today, days) {
  const s = new Store(file, 4);
  s.dayKey = () => today;
  s.data.days = days;
  return s;
}

const day = (secs, notes = 1) => ({
  focusSeconds: secs,
  blocks: 0,
  notes: Array.from({ length: notes }, () => ({})),
});

console.log('store');

test('day number counts days built, not days elapsed', (f) => {
  // Aug 25 and 26 built, Aug 27 skipped entirely: today is the third day of building
  // even though it is the fourth day on the calendar.
  const s = storeOn(f, '2026-08-28', {
    '2026-08-25': day(10800, 7),
    '2026-08-26': day(11601, 7),
  });
  assert.strictEqual(s.dayNumber('2026-08-25'), 3, 'a skipped day must not burn a slot');
});

test('a day with time but nothing logged is not a day built', (f) => {
  // Exactly the shape a session outliving its day used to leave behind: a full total,
  // no notes. It must not take a slot, extend the streak, or move the day number.
  const s = storeOn(f, '2026-08-28', {
    '2026-08-25': day(10800, 7),
    '2026-08-26': day(11601, 7),
    '2026-08-27': day(11601, 0),   // stamped, never sat through
  });
  assert.strictEqual(s.built('2026-08-27'), false, 'time alone must not count as built');
  assert.strictEqual(s.dayNumber('2026-08-25'), 3, 'an unlogged day burned a slot');
  assert.deepStrictEqual(
    s.grid('2026-08-25', 30).slice(0, 3).map((c) => c.key),
    ['2026-08-25', '2026-08-26', '2026-08-28'],
    'an unlogged day took a place on the grid',
  );
});

test('today keeps its number once time lands on it', (f) => {
  const s = storeOn(f, '2026-08-28', {
    '2026-08-25': day(10800, 7),
    '2026-08-26': day(11601, 7),
    '2026-08-28': day(600, 1),
  });
  assert.strictEqual(s.dayNumber('2026-08-25'), 3, 'the number jumped when today started');
});

test('day number is 0 before the sprint, and ignores days before the start', (f) => {
  const s = storeOn(f, '2026-08-20', { '2026-08-19': day(3600) });
  assert.strictEqual(s.dayNumber('2026-08-25'), 0);

  const s2 = storeOn(f, '2026-08-28', {
    '2026-08-01': day(10800),      // an earlier sprint, not this one
    '2026-08-25': day(10800),
  });
  assert.strictEqual(s2.dayNumber('2026-08-25'), 2, 'counted a day from before the start');
});

test('the grid packs built days in order, then today, then empties', (f) => {
  const s = storeOn(f, '2026-08-28', {
    '2026-08-25': day(10800),
    '2026-08-26': day(11601),
  });
  const g = s.grid('2026-08-25', 30);
  assert.strictEqual(g.length, 30, 'grid should always be sprintDays long');
  assert.deepStrictEqual(
    g.slice(0, 3).map((c) => [c.n, c.key, c.seconds]),
    [[1, '2026-08-25', 10800], [2, '2026-08-26', 11601], [3, '2026-08-28', 0]],
    'built days should pack with no gap for the skipped day',
  );
  assert.strictEqual(g[3].key, null, 'unreached slots carry no day');
  assert.strictEqual(g.filter((c) => c.key === '2026-08-28').length, 1, 'today should hold exactly one slot');
});

test('a session write lands on its own day, not the day underneath it', (f) => {
  // 04:00 has passed, so the store now calls it the 28th — but the session began on
  // the 27th and every write for it belongs there.
  const s = storeOn(f, '2026-08-28', { '2026-08-27': day(7200) });
  s.setFocus(9000, 5, '2026-08-27');
  assert.strictEqual(s.data.days['2026-08-27'].focusSeconds, 9000, 'pinned write missed its day');
  assert.strictEqual(s.data.days['2026-08-28'], undefined, 'stamped a total onto the new day');
});

test('a day never loses time it has already earned', (f) => {
  const s = storeOn(f, '2026-08-28', { '2026-08-28': day(11601) });
  s.setFocus(60, 0);                     // a session that has lost its place
  assert.strictEqual(s.data.days['2026-08-28'].focusSeconds, 11601, 'wiped the day');
  s.setFocus(11900, 6);                  // a real advance still writes
  assert.strictEqual(s.data.days['2026-08-28'].focusSeconds, 11900);
});

test('an unlogged day breaks the streak instead of propping it up', (f) => {
  // Built relative to the real clock: streak() reads Date.now() directly, so fixed
  // keys would make this test pass or fail depending on the day it is run.
  const s = new Store(f, 4);
  const keyBack = (n) => {
    const d = new Date();
    if (d.getHours() < 4) d.setDate(d.getDate() - 1);
    d.setDate(d.getDate() - n);
    return s.dayKeyOf(d);
  };
  s.data.days = {
    [keyBack(3)]: day(10800, 7),
    [keyBack(2)]: day(11601, 7),
    [keyBack(1)]: day(11601, 0),   // stamped, never sat through
  };
  assert.strictEqual(s.streak(), 0, 'a day with no notes must not carry the streak');

  // Log something on that same day and the chain joins up again.
  s.data.days[keyBack(1)].notes = [{}];
  assert.strictEqual(s.streak(), 3, 'a genuinely built day should extend the streak');
});

test('a null sprint start begins on the first day built, or today on a fresh install', (f) => {
  const fresh = storeOn(f, '2026-12-13', {});
  assert.strictEqual(fresh.sprintStart(null), '2026-12-13', 'fresh install should start today');
  assert.strictEqual(fresh.dayNumber(fresh.sprintStart(null)), 1, 'fresh install should be day 1');

  const s = storeOn(f, '2026-12-13', {
    '2026-12-09': day(600, 0),     // opened, never sat through: not the start
    '2026-12-10': day(10800, 7),
    '2026-12-11': day(10800, 7),
  });
  assert.strictEqual(s.sprintStart(null), '2026-12-10', 'should start on the first day built');
  assert.strictEqual(s.dayNumber(s.sprintStart(null)), 3);
  assert.strictEqual(s.sprintStart('2026-08-25'), '2026-08-25', 'a configured date wins');
});

console.log(failures ? `\n${failures} failing` : '\nall passing');
process.exit(failures ? 1 : 0);
