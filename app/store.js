'use strict';
const fs = require('fs');
const path = require('path');

/**
 * sessions.json, one record per day. Deliberately the same shape v1 wrote, so the
 * existing file in Application Support keeps its history: { days: { "YYYY-MM-DD":
 * { focusSeconds, blocks, notes[] } }, settings: {} }.
 */
class Store {
  constructor(file, rolloverHour = 4) {
    this.file = file;
    this.rolloverHour = rolloverHour;
    this.data = this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!raw.days) raw.days = {};
      if (!raw.settings) raw.settings = {};
      return raw;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('[store] unreadable, starting fresh:', e.message);
      return { days: {}, settings: {} };
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // write-then-rename so a crash mid-write cannot truncate the history
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /** The day a moment belongs to. Before the rollover hour still counts as yesterday. */
  dayKey(when = new Date()) {
    const d = new Date(when.getTime());
    if (d.getHours() < this.rolloverHour) d.setDate(d.getDate() - 1);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  day(key = this.dayKey()) {
    if (!this.data.days[key]) this.data.days[key] = { focusSeconds: 0, blocks: 0, notes: [] };
    const d = this.data.days[key];
    if (!Array.isArray(d.notes)) d.notes = [];
    return d;
  }

  /**
   * Records absolute focus seconds for today rather than adding, so repeated calls are
   * safe. The figure is never allowed to fall: a day's credit only ever grows, so a
   * caller that has lost its place cannot wipe hours already earned.
   *
   * `key` pins the write to the day the session belongs to. A session running across
   * the rollover hour would otherwise stamp its total onto the fresh day underneath it.
   */
  setFocus(seconds, blocksDone, key = this.dayKey()) {
    const d = this.day(key);
    const next = Math.round(seconds);
    if (next < d.focusSeconds) {
      console.error(`[store] refusing focus regression on ${key}: ${next}s < ${d.focusSeconds}s already on the day`);
    } else {
      d.focusSeconds = next;
    }
    if (typeof blocksDone === 'number' && blocksDone > d.blocks) d.blocks = blocksDone;
    this.save();
  }

  addNote({ block, kind, question, answer }) {
    this.day().notes.push({
      t: new Date().toISOString(),
      block,
      kind,
      q: question || null,
      a: answer || null,
    });
    this.save();
  }

  // --- board figures -------------------------------------------------------

  /**
   * The sprint's first day. A date in config wins; null means the sprint started on the
   * first day ever logged, or today if nothing is logged yet, so a fresh install is on
   * day 1 without anyone having to edit a date.
   */
  sprintStart(configured) {
    if (configured) return configured;
    const logged = Object.keys(this.data.days).filter((k) => this.built(k)).sort();
    return logged[0] || this.dayKey();
  }

  /** Consecutive days ending today (or yesterday, if today has nothing yet) actually built. */
  streak() {
    const has = (k) => this.built(k);
    const d = new Date();
    if (d.getHours() < this.rolloverHour) d.setDate(d.getDate() - 1);
    if (!has(this.dayKeyOf(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (has(this.dayKeyOf(d))) {
      n += 1;
      d.setDate(d.getDate() - 1);
    }
    return n;
  }

  dayKeyOf(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  totalSeconds() {
    return Object.values(this.data.days).reduce((s, d) => s + (d.focusSeconds || 0), 0);
  }

  /**
   * Whether a day was actually built: the timer ran and something got logged. Time on
   * its own is not enough. A record left behind by a session that outlived its day
   * carries a total but never any notes, and must not take a sprint slot on the
   * strength of a figure nobody sat through.
   */
  built(key) {
    const d = this.data.days[key];
    if (!d) return false;
    return (d.focusSeconds || 0) > 0 && Array.isArray(d.notes) && d.notes.length > 0;
  }

  /**
   * The days actually built, in order, from the sprint's start. Keys sort correctly as
   * plain strings because they are all YYYY-MM-DD.
   */
  workedDays(sprintStart) {
    return Object.keys(this.data.days).filter((k) => k >= sprintStart && this.built(k)).sort();
  }

  /**
   * One cell per sprint day for the grid, counted in days built rather than days on
   * the calendar: the worked days in order, then today, then empty slots for the rest.
   * A skipped day leaves no gap, because it never took a slot.
   */
  grid(sprintStart, sprintDays) {
    const keys = this.workedDays(sprintStart);
    const today = this.dayKey();
    // Today always gets a slot, even at zero, so the board can mark where she is.
    if (today >= sprintStart && !keys.includes(today)) keys.push(today);

    const out = keys.slice(0, sprintDays).map((key, i) => ({
      key,
      n: i + 1,
      seconds: this.data.days[key] ? this.data.days[key].focusSeconds || 0 : 0,
    }));
    // Slots not reached yet: no day is pinned to them until one is built.
    for (let i = out.length; i < sprintDays; i++) out.push({ key: null, n: i + 1, seconds: 0 });
    return out;
  }

  /**
   * Which sprint day today is, counted in days built rather than days elapsed, so a
   * skipped day does not burn a slot. Today is the day after every day already built,
   * and keeps that number whether or not it has time on it yet. 0 before the sprint.
   */
  dayNumber(sprintStart) {
    const today = this.dayKey();
    if (today < sprintStart) return 0;
    return this.workedDays(sprintStart).filter((k) => k < today).length + 1;
  }
}

module.exports = { Store };
