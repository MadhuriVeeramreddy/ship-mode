'use strict';
// Drives a whole session at 1000x speed and checks the check-in sequence and the clock
// rules. No Electron involved: session.js is deliberately free of it.
const assert = require('assert');
const { Session } = require('../app/session');

const base = JSON.parse(JSON.stringify(require('../app/config.json')));
// 1800ms "session", a check-in every 450ms. The interval has to stay clear of the
// engine's own 250ms tick or a single tick vaults over several marks at once. The
// half-interval rule drops the mark at 1800ms itself, so this shape fires 3 check-ins,
// the same way the real 180/25 fires 6.
const fast = (over = {}) => ({
  ...base,
  sessionMinutes: 0.03,
  checkInMinutes: 0.0075,
  entryTimeoutSeconds: 60,
  ...over,
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}

(async () => {
  console.log('session');

  await test('one continuous run: start -> a check-in every interval -> end', async () => {
    const s = new Session(fast());
    const seen = [];
    s.on('entry', (e) => {
      seen.push(`${e.kind}${e.kind === 'checkin' ? e.block : ''}`);
      setImmediate(() => {
        if (e.kind === 'start') s.respond('start');
        else if (e.kind === 'checkin') s.respond('ok', { choice: 'shipped' });
        else s.respond('done', { text: 'a thing' });
      });
    });
    s.start();
    s.begin();
    await wait(2600);
    s.stop();

    assert.deepStrictEqual(seen, ['start', 'checkin1', 'checkin2', 'checkin3', 'end']);
    assert.strictEqual(s.phase, 'done');
    assert.strictEqual(s.checkInsDone, 3, 'every check-in counted');
  });

  await test('the real 180/25 config yields 6 check-ins, not one 5 minutes from the end', async () => {
    const s = new Session(base);
    assert.strictEqual(s.checkIns, 6, `got ${s.checkIns}`);
    assert.strictEqual(
      base.questions.checkIns.length >= s.checkIns,
      true,
      `only ${base.questions.checkIns.length} questions for ${s.checkIns} check-ins`,
    );
  });

  await test('there is no break: the clock resumes the moment a check-in is answered', async () => {
    const s = new Session(fast());
    s.on('entry', (e) => {
      if (e.kind === 'start') setImmediate(() => s.respond('start'));
    });
    s.start();
    s.begin();
    await wait(700);              // first check-in has opened and is sitting there
    assert.strictEqual(s.entry && s.entry.kind, 'checkin', 'expected a check-in on screen');
    const at = s.snapshot().remainingMs;

    s.respond('ok', { text: 'still going' });
    assert.strictEqual(s.phase, 'work', 'answering a check-in must leave us in work, not break');
    assert.strictEqual(s.running, true, 'clock did not pick straight back up');
    await wait(400);
    assert.ok(s.snapshot().remainingMs < at, 'the session clock did not resume');
    s.stop();
  });

  await test('clock freezes while an entry is on screen', async () => {
    const s = new Session(fast());
    s.on('entry', (e) => { if (e.kind === 'start') setImmediate(() => s.respond('start')); });
    s.start();
    s.begin();
    await wait(700);              // a check-in opens and just sits there
    const before = s.snapshot().remainingMs;
    await wait(300);              // 300ms of a human ignoring it
    assert.strictEqual(s.snapshot().remainingMs, before, 'countdown moved while asking');
    assert.strictEqual(s.running, false);
    s.stop();
  });

  await test('pause stops the clock, resume restarts it, neither spends a check-in', async () => {
    // waits have to clear the 250ms tick interval, or this measures nothing
    const s = new Session(fast({ sessionMinutes: 0.06, checkInMinutes: 0.05 }));
    s.startNow();
    s.start();
    await wait(400);
    s.pause();
    const at = s.snapshot().remainingMs;
    assert.ok(at < 0.06 * 60000, 'clock never started');
    await wait(600);
    assert.strictEqual(s.snapshot().remainingMs, at, 'clock ran while paused');
    assert.strictEqual(s.checkInsDone, 0, 'a pause must not count as a check-in');
    s.resume();
    await wait(600);
    assert.ok(s.snapshot().remainingMs < at, 'clock did not restart on resume');
    s.stop();
  });

  await test('stop ends the session where it stands and keeps the time logged', async () => {
    const s = new Session(fast({ sessionMinutes: 0.06, checkInMinutes: 0.05 }));
    s.startNow();
    s.start();
    await wait(400);
    const logged = s.snapshot().focusMs;
    assert.ok(logged > 0, 'nothing logged before the stop');

    let ended = null;
    s.on('sessionEnd', (snap) => { ended = snap; });
    s.end();
    assert.strictEqual(s.phase, 'done');
    assert.ok(ended, 'stop did not emit sessionEnd');
    assert.ok(ended.focusMs >= logged, 'stop threw away the time already logged');
    await wait(400);
    assert.strictEqual(s.snapshot().focusMs, ended.focusMs, 'clock kept running after stop');
    s.stop();
  });

  await test('a stuck answer swaps the next check-in question for the follow-up', async () => {
    const s = new Session(fast());
    const asked = [];
    s.on('entry', (e) => {
      if (e.question) asked.push(e.question.id);
      setImmediate(() => {
        if (e.kind === 'start') s.respond('start');
        else if (e.kind === 'checkin') s.respond('ok', { choice: e.block === 1 ? 'stuck' : 'shipped' });
        else s.respond('done');
      });
    });
    s.start();
    s.begin();
    await wait(2600);
    s.stop();
    assert.ok(asked.includes('stuck'), `expected the stuck follow-up, got ${asked.join(',')}`);
  });

  await test('an ignored check-in costs the session no time and still resumes', async () => {
    const s = new Session(fast());
    s.on('entry', (e) => { if (e.kind === 'start') setImmediate(() => s.respond('start')); });
    s.start();
    s.begin();
    await wait(700);
    const at = s.snapshot().remainingMs;
    s.respond('timeout');
    assert.strictEqual(s.phase, 'work', 'a timed-out check-in must not end the session');
    assert.strictEqual(s.snapshot().remainingMs, at, 'the timeout ate session time');
    assert.strictEqual(s.running, true, 'clock did not resume after a timeout');
    s.stop();
  });

  await test('nextCheckInMs counts down to the next popper, then reports none left', async () => {
    const s = new Session(fast());
    s.startNow();
    assert.strictEqual(s.nextCheckInMs, s.checkInMs, 'should be a full interval at the start');
    s.checkInsDone = s.checkIns;
    assert.strictEqual(s.nextCheckInMs, null, 'no check-ins left should read as null');
  });

  await test('a relaunch mid-day resumes the clock instead of starting over', async () => {
    const real = { ...base };                       // the true 180/25 shape
    const s = new Session(real);
    // Today as it stands on disk: 2h06m48s in, five check-ins written.
    assert.strictEqual(s.restore(7608, 5), true, 'a part-finished day should resume');
    assert.strictEqual(s.phase, 'work', 'resumed day should be on the clock');
    assert.strictEqual(s.paused, true, 'resumed day should come back paused');
    assert.strictEqual(s.focusMs, 7608 * 1000, 'lost the time already earned');
    assert.strictEqual(s.remainingMs, s.sessionMs - 7608 * 1000, 'wrong time left');
    assert.strictEqual(s.checkInsDone, 5, 'wrong check-in count');
    // The 6th lands at 2h30, so it is still ahead rather than firing immediately.
    assert.strictEqual(s.nextCheckInMs, 6 * s.checkInMs - 7608 * 1000, 'next check-in misplaced');
  });

  await test('resume derives check-ins from the clock, not a stale stored count', async () => {
    const s = new Session({ ...base });
    // 2h in but only 1 check-in ever written: four more are already behind her, and
    // stepping through them on resume would fire four poppers back to back.
    s.restore(7200, 1);
    assert.strictEqual(s.checkInsDone, 4, 'should credit every mark the clock has passed');
    assert.strictEqual(s.checkInDue(), false, 'a resumed session must not fire past check-ins');
  });

  await test('resume declines an empty day and a day already served', async () => {
    const fresh = new Session({ ...base });
    assert.strictEqual(fresh.restore(0, 0), false, 'nothing done should stay idle');
    assert.strictEqual(fresh.phase, 'idle');

    const full = new Session({ ...base });
    assert.strictEqual(full.restore(10800, 6), false, 'a served day should stay idle');
    assert.strictEqual(full.phase, 'idle');

    const running = new Session({ ...base });
    running.startNow();
    assert.strictEqual(running.restore(7608, 5), false, 'must not stomp a live session');
    assert.strictEqual(running.focusMs, 0);
    running.stop();
  });

  await test('stop then start picks the day back up, it does not reissue it', async () => {
    const s = new Session({ ...base });
    // Her actual day: stopped at 1h31m40s with three check-ins answered.
    s.focusMs = 5500 * 1000;
    s.phase = 'done';
    s.startNow();
    assert.strictEqual(s.remainingMs, s.sessionMs - 5500 * 1000, 'handed out a fresh session');
    assert.strictEqual(Math.round(s.remainingMs / 60000), 88, 'should be the 1h28m still owed');
    assert.strictEqual(s.checkInsDone, 3, 'check-ins already answered were forgotten');
    assert.strictEqual(s.focusMs, 5500 * 1000, 'the day total must not be disturbed');
    s.stop();
  });

  await test('a fresh day still gets the whole session', async () => {
    const s = new Session({ ...base });
    s.startNow();
    assert.strictEqual(s.remainingMs, s.sessionMs, 'a new day should get all three hours');
    assert.strictEqual(s.checkInsDone, 0);
    s.stop();
  });

  await test('starting again past the three hours opens a second block', async () => {
    const s = new Session({ ...base });
    s.focusMs = s.sessionMs + 5000;      // the day is already served
    s.phase = 'done';
    s.startNow();
    assert.strictEqual(s.remainingMs, s.sessionMs, 'extra time should be a fresh block');
    assert.strictEqual(s.checkInsDone, 0, 'a second block counts from its own start');
    assert.strictEqual(s.focusMs, s.sessionMs + 5000, 'the day total must not be reset');
    s.stop();
  });

  console.log(failures ? `\n${failures} failing` : '\nall passing');
  process.exit(failures ? 1 : 0);
})();
