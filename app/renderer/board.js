'use strict';

const el = (id) => document.getElementById(id);
const hours = (s) => (s / 3600).toFixed(1);

function render(d) {
  el('daynum').textContent = `Day ${d.dayNumber} of ${d.sprintDays}`;
  el('sub').textContent =
    d.state.phase === 'idle' ? 'no session running'
    : d.state.phase === 'done' ? 'session finished'
    : `${d.state.blocksDone} of ${d.state.blocks} check-ins · ${d.state.paused ? 'paused' : 'focus'}`;

  el('today').textContent = hours(d.todaySeconds);
  el('blocks').textContent = d.todayBlocks;
  el('streak').textContent = d.streak;
  el('total').textContent = hours(d.totalSeconds);

  // grid
  const goal = d.goalSeconds || 1;
  el('grid').innerHTML = '';
  for (const c of d.grid) {
    const cell = document.createElement('div');
    const r = c.seconds / goal;
    // Slots past the last day built carry no key, so match on the key itself rather
    // than the day number: every empty slot would otherwise read as today.
    cell.className =
      'cell' + (r >= 0.95 ? ' l3' : r >= 0.5 ? ' l2' : r > 0 ? ' l1' : '') +
      (c.key && c.key === d.todayKey ? ' today' : '');
    cell.title = c.key ? `Day ${c.n} · ${hours(c.seconds)}h` : `Day ${c.n} · not yet`;
    el('grid').appendChild(cell);
  }

  // notes
  const notes = el('notes');
  notes.innerHTML = '';
  const logged = d.notes.filter((n) => n.a && (n.a.choice || n.a.text));
  if (!logged.length) {
    notes.innerHTML = '<p class="empty">Nothing logged yet.</p>';
  } else {
    for (const n of logged) {
      const row = document.createElement('div');
      row.className = 'note';
      const t = new Date(n.t).toTimeString().slice(0, 5);
      row.innerHTML =
        `<span class="t">${t}</span>` +
        `<span class="q">${escape(n.q || '')}</span>` +
        `<span class="a">${n.a.choice ? `<span class="choice">${escape(n.a.choice)}</span>` : ''}${escape(n.a.text || '')}</span>`;
      notes.appendChild(row);
    }
  }

  const idle = d.state.phase === 'idle' || d.state.phase === 'done';
  el('startBtn').disabled = !idle;
  el('pauseBtn').disabled = idle || d.state.paused;
  el('resumeBtn').disabled = idle || !d.state.paused;
  el('stopBtn').disabled = idle;
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.ship.onBoard(render);
window.ship.requestBoard().then(render);

el('copy').onclick = () => {
  window.ship.copyLog();
  el('copy').textContent = 'Copied';
  setTimeout(() => (el('copy').textContent = "Copy today's log"), 1400);
};
el('startBtn').onclick = () => window.ship.startSession();
el('pauseBtn').onclick = () => window.ship.pauseSession();
el('resumeBtn').onclick = () => window.ship.resumeSession();
el('stopBtn').onclick = () => window.ship.stopSession();
