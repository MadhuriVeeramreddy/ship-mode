'use strict';

const character = document.getElementById('character');
const sprite = document.getElementById('sprite');
const card = document.getElementById('card');
const elMeta = document.getElementById('meta');
const elQuestion = document.getElementById('question');
const elOptions = document.getElementById('options');
const elAnswer = document.getElementById('answer');
const elActions = document.getElementById('actions');
const elFuse = document.getElementById('fuse-bar');

let current = null;     // the payload on screen
let choice = null;      // selected chip
let leaving = false;    // guards against double-submits during the fly-out
let onClipEnd = null;
let useClips = false;   // set per entry by main: true only when all three clips exist

function clipEnded() {
  const fn = onClipEnd;
  onClipEnd = null;
  if (fn) fn();
}

character.addEventListener('ended', clipEnded);
// The stand-in's animations end on the sprite itself; its tail animates too, and
// those events bubble up here and must not count.
sprite.addEventListener('animationend', (e) => {
  if (e.target === sprite) clipEnded();
});

const SPRITE_PHASE = { 'fly-in.webm': 'in', 'hover.webm': 'hover', 'fly-out.webm': 'out' };

function playClip(name, { loop = false, then = null } = {}) {
  onClipEnd = then;
  if (!useClips) {
    sprite.className = SPRITE_PHASE[name];
    return;
  }
  character.loop = loop;
  character.src = `../assets/${name}`;
  const p = character.play();
  if (p && p.catch) p.catch(() => {});
}

// --- rendering -------------------------------------------------------------

const KIND_LABEL = {
  start: 'ready when you are',
  checkin: 'checking in',
  end: 'that was three hours',
};

function render(payload) {
  const q = payload.question || {};
  choice = null;
  leaving = false;

  elMeta.textContent =
    payload.kind === 'checkin'
      ? `Check-in ${payload.block} of ${payload.blocks} · ${KIND_LABEL.checkin}`
      : KIND_LABEL[payload.kind] || '';

  elQuestion.textContent = q.text || '';

  // options
  elOptions.innerHTML = '';
  const submitsOnPick = Array.isArray(q.options) && q.options.length && !q.input;
  (q.options || []).forEach((opt) => {
    const b = document.createElement('div');
    b.className = 'chip';
    b.textContent = opt;
    b.onclick = () => {
      choice = opt;
      [...elOptions.children].forEach((c) => c.classList.toggle('on', c === b));
      if (submitsOnPick) submit('ok');
    };
    elOptions.appendChild(b);
  });

  // free text
  elAnswer.value = '';
  elAnswer.placeholder = q.placeholder || '';
  elAnswer.classList.toggle('show', !!q.input);

  // actions
  elActions.innerHTML = '';
  if (payload.kind === 'start') {
    addButton('Start', 'primary', () => submit('start'));
    addButton(`Remind me in ${payload.remindLaterMinutes}`, 'ghost', () => submit('later'));
  } else if (payload.kind === 'end') {
    addButton('Done', 'primary', () => submit('done'));
  } else if (!submitsOnPick) {
    // The clock picks up the moment this closes, so the button says what happens next.
    addButton('Back to it', 'primary', () => submit('ok'));
    if (q.skippable) addButton('Skip', 'ghost', () => submit('skip'));
  }
}

function addButton(label, cls, fn) {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = label;
  b.onclick = fn;
  elActions.appendChild(b);
}

// --- the fuse --------------------------------------------------------------

function startFuse(ms) {
  elFuse.style.transition = 'none';
  elFuse.style.transform = 'scaleX(1)';
  // force a reflow so the transition starts from a settled value
  void elFuse.offsetWidth;
  elFuse.style.transition = `transform ${ms}ms linear`;
  elFuse.style.transform = 'scaleX(0)';
}

function stopFuse() {
  elFuse.style.transition = 'none';
  elFuse.style.transform = 'scaleX(1)';
}

// --- flow ------------------------------------------------------------------

window.ship.onEntry((payload) => {
  current = payload;
  if (payload.clips && !useClips) character.poster = '../assets/hover-poster.png';
  useClips = !!payload.clips;
  card.classList.add('hidden');
  stopFuse();
  render(payload);

  playClip('fly-in.webm', {
    then: () => {
      playClip('hover.webm', { loop: true });
      card.classList.remove('hidden');
      if (payload.timeoutMs > 0) startFuse(payload.timeoutMs);
    },
  });
});

window.ship.onTimeout(() => submit('timeout'));

function submit(action) {
  if (leaving || !current) return;
  leaving = true;
  stopFuse();

  const answer = {
    choice: choice || null,
    text: elAnswer.value.trim() || null,
  };
  window.ship.respond(action, answer.choice || answer.text ? answer : null);

  card.classList.add('hidden');
  playClip('fly-out.webm', {
    then: () => {
      current = null;
      window.ship.closed();
    },
  });
}

// Tell main the listeners above are live. Until this arrives, main holds entries in a
// queue rather than firing them into a page that cannot hear them.
window.ship.ready();

// The window is shown inactive so it can never swallow a keystroke you meant for your
// editor. Clicking into the field is what hands it focus.
elAnswer.addEventListener('mousedown', () => window.ship.askFocus());
elAnswer.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!current) return;
    submit(current.kind === 'end' ? 'done' : current.kind === 'start' ? 'start' : 'ok');
  }
});
