'use strict';
const { EventEmitter } = require('events');

// Phases. The clock only runs in WORK, and only when nothing is being asked and the
// user has not hit pause. There is no BREAK any more: the session is one unbroken
// three hour run, and a check-in is a question, not an interruption to the schedule.
const IDLE = 'idle';
const WORK = 'work';
const DONE = 'done';

const MIN = 60 * 1000;

/**
 * The session engine.
 *
 * Shape of a day: start entry -> one continuous sessionMinutes countdown, with a
 * check-in entry every checkInMinutes along the way -> end entry. Every wait for a
 * human answer freezes the clock, so an entry left sitting on screen never eats into
 * the session behind it.
 *
 * Time is measured against Date.now() on every tick rather than by counting ticks, so
 * a slow event loop cannot make three hours drift into three hours and change.
 */
class Session extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.timer = null;
    this.lastTick = 0;
    this.reset();
  }

  get sessionMs() {
    return this.config.sessionMinutes * MIN;
  }

  get checkInMs() {
    return this.config.checkInMinutes * MIN;
  }

  /**
   * How many check-ins a session fires. Marks land every checkInMinutes, except that a
   * mark falling in the final half-interval is dropped — at 180/25 that is a popper
   * five minutes before the end entry, which is noise rather than a check-in.
   */
  get checkIns() {
    const marks = Math.floor(this.sessionMs / this.checkInMs);
    let n = 0;
    for (let k = 1; k <= marks; k++) {
      if (this.sessionMs - k * this.checkInMs >= this.checkInMs / 2) n += 1;
    }
    return n;
  }

  reset() {
    this.phase = IDLE;
    this.remainingMs = 0;
    this.paused = false;
    this.entry = null;            // the entry currently on screen, if any
    this.focusMs = 0;             // cumulative for the day, not for the session
    this.checkInsDone = 0;
    this.startReminders = 0;
    this.lastCheckInAnswer = null; // drives the "stuck" follow-up
    this.deferUntil = 0;           // when a deferred start entry should re-ask
  }

  // --- clock ---------------------------------------------------------------

  get running() {
    return this.phase === WORK && !this.paused && !this.entry;
  }

  /** How far into the current session we are. */
  get elapsedMs() {
    if (this.phase === IDLE) return 0;
    return Math.max(0, this.sessionMs - this.remainingMs);
  }

  /** Time until the next check-in fires, or null when none is left to fire. */
  get nextCheckInMs() {
    if (this.phase !== WORK || this.checkInsDone >= this.checkIns) return null;
    return Math.max(0, (this.checkInsDone + 1) * this.checkInMs - this.elapsedMs);
  }

  start() {
    if (this.timer) return;
    this.lastTick = Date.now();
    this.timer = setInterval(() => this.tick(), 250);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    const now = Date.now();
    const delta = Math.max(0, now - this.lastTick);
    this.lastTick = now;

    if (this.deferUntil && now >= this.deferUntil && this.phase === IDLE && !this.entry) {
      this.deferUntil = 0;
      this.openEntry('start');
      return;
    }

    if (this.running) {
      this.remainingMs -= delta;
      this.focusMs += delta;
      if (this.remainingMs <= 0) {
        this.remainingMs = 0;
        this.openEntry('end');
        return;
      }
      // The end of the session wins over a check-in that would land at the same
      // moment, which is why this is checked second.
      if (this.checkInDue()) {
        // Snap past every mark this tick crossed rather than stepping one at a time.
        // A slept laptop comes back with a delta measured in hours, and stepping would
        // queue a popper per mark and fire them back to back the moment each is answered.
        this.checkInsDone = Math.min(this.checkIns, Math.floor(this.elapsedMs / this.checkInMs));
        this.emit('blockDone', { block: this.checkInsDone, focusMs: this.focusMs });
        this.openEntry('checkin');
        return;
      }
    }
    this.emit('tick', this.snapshot());
  }

  checkInDue() {
    if (this.checkInsDone >= this.checkIns) return false;
    return this.elapsedMs >= (this.checkInsDone + 1) * this.checkInMs;
  }

  // --- transitions ---------------------------------------------------------

  /** Puts an entry on screen. The clock is frozen for as long as it is up. */
  openEntry(kind) {
    this.entry = { kind, block: this.checkInsDone, question: this.questionFor(kind) };
    this.emit('entry', { ...this.entry, timeoutMs: this.config.entryTimeoutSeconds * 1000 });
    this.emit('tick', this.snapshot());
  }

  questionFor(kind) {
    const q = this.config.questions;
    if (kind === 'start') return q.start;
    if (kind === 'end') return q.end;
    // A "stuck" answer on the previous check-in replaces this one's usual question.
    if (this.lastCheckInAnswer === 'stuck') return q.stuck;
    return q.checkIns[Math.min(this.checkInsDone, q.checkIns.length) - 1];
  }

  /**
   * Resolve the entry on screen.
   * @param action one of: start, later, ok, skip, done, timeout
   * @param answer  { choice?, text? }
   */
  respond(action, answer) {
    if (!this.entry) return;
    const { kind } = this.entry;
    const block = this.entry.block;
    this.entry = null;

    if (kind === 'start') {
      if (action === 'later' || action === 'timeout') {
        this.startReminders += 1;
        if (this.startReminders < this.config.maxStartReminders) {
          this.deferUntil = Date.now() + this.config.remindLaterMinutes * MIN;
        }
      } else {
        this.beginWork();
      }
    } else if (kind === 'checkin') {
      // Unanswered is fine: she is heads down, or away. Either way the clock picks
      // straight back up — a check-in never costs the session any time.
      this.lastCheckInAnswer = answer && answer.choice ? answer.choice : null;
      this.emit('answer', { block, kind, answer: action === 'timeout' ? null : answer });
    } else if (kind === 'end') {
      this.emit('answer', { block, kind, answer: action === 'timeout' ? null : answer });
      this.phase = DONE;
      this.remainingMs = 0;
      this.emit('sessionEnd', this.snapshot());
    }

    this.emit('tick', this.snapshot());
  }

  // --- manual controls -----------------------------------------------------

  begin() {
    if (this.phase === IDLE) this.openEntry('start');
  }

  /** Skip the start entry and put the three hours on the clock. */
  startNow() {
    this.entry = null;
    this.deferUntil = 0;
    this.beginWork();
    this.emit('tick', this.snapshot());
  }

  /**
   * Put the day on the clock. What is left of it, not a fresh three hours: stopping and
   * starting again picks the day back up rather than handing out a second session, and
   * the check-ins already answered stay answered.
   *
   * A day that has already served its three hours starts a new block instead — at that
   * point she is asking for more time, not for the session she has already finished.
   */
  beginWork() {
    this.paused = false;
    this.phase = WORK;
    const left = this.sessionMs - this.focusMs;
    this.remainingMs = left > 0 ? left : this.sessionMs;
    // focusMs stays as it is: it is the day's running total, and the store's figure is
    // only ever allowed to grow. elapsedMs comes off remainingMs, so a second block
    // still counts its check-ins from its own start without touching the day total.
    this.checkInsDone = Math.min(this.checkIns, Math.floor(this.elapsedMs / this.checkInMs));
    this.emit('sessionStart');
  }

  /**
   * Put a part-finished day back on the clock after a restart. The engine holds no
   * state across a relaunch, so without this the three hours silently start over —
   * and because the day is written as an absolute figure, the next periodic save then
   * overwrites the hours already earned with the smaller one.
   *
   * Comes back paused. The app may have been shut for hours, and time she was not at
   * the desk for is not focus time; she picks it up again herself.
   *
   * @returns true if a session was resumed.
   */
  restore(focusSeconds, blocksDone) {
    if (this.phase !== IDLE) return false;
    const focusMs = Math.max(0, Math.round((focusSeconds || 0) * 1000));
    // Nothing on the day yet, or the three hours are already served: leave it idle.
    if (focusMs <= 0 || focusMs >= this.sessionMs) return false;

    this.phase = WORK;
    this.paused = true;
    this.focusMs = focusMs;
    this.remainingMs = this.sessionMs - focusMs;
    // Derived from the clock rather than taken from the stored count, so a check-in
    // that fired but was never written cannot fire a second time on the way back.
    const reached = Math.floor(this.elapsedMs / this.checkInMs);
    this.checkInsDone = Math.min(this.checkIns, Math.max(reached, blocksDone || 0));
    return true;
  }

  setPaused(v) {
    if (this.phase !== WORK) return;
    this.paused = !!v;
    this.emit('tick', this.snapshot());
  }

  pause() {
    this.setPaused(true);
  }

  resume() {
    this.setPaused(false);
  }

  togglePause() {
    this.setPaused(!this.paused);
  }

  /** Stop: end the session where it stands, keeping the time already logged. */
  end() {
    this.entry = null;
    this.phase = DONE;
    this.remainingMs = 0;
    this.paused = false;
    this.emit('sessionEnd', this.snapshot());
    this.emit('tick', this.snapshot());
  }

  snapshot() {
    return {
      phase: this.phase,
      // "block" here is the stretch between two check-ins; the names are kept because
      // the day records on disk have used them since v1.
      block: Math.min(this.checkInsDone + 1, this.checkIns),
      blocks: this.checkIns,
      blocksDone: this.checkInsDone,
      remainingMs: Math.max(0, this.remainingMs),
      elapsedMs: this.elapsedMs,
      nextCheckInMs: this.nextCheckInMs,
      sessionMs: this.sessionMs,
      checkInMs: this.checkInMs,
      paused: this.paused,
      running: this.running,
      entryOpen: !!this.entry,
      entryKind: this.entry ? this.entry.kind : null,
      focusMs: this.focusMs,
    };
  }
}

module.exports = { Session, IDLE, WORK, DONE, MIN };
