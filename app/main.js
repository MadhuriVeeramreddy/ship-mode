'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { Session } = require('./session');
const { Store } = require('./store');

const ASSETS = path.join(__dirname, 'assets');
// SHIP_CONFIG points at an alternative config, which is how a whole session can be
// driven in twenty seconds without touching the real one. Otherwise a personal
// config.local.json (git-ignored) wins over the shipped defaults in config.json.
const LOCAL_CONFIG = path.join(__dirname, 'config.local.json');
const CONFIG_PATH = process.env.SHIP_CONFIG
  || (fs.existsSync(LOCAL_CONFIG) ? LOCAL_CONFIG : path.join(__dirname, 'config.json'));
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

// SHIP_DEBUG=1 traces the session events to stdout. The flow is mostly invisible by
// design, which makes it hard to tell a stall from a long block without this.
const debug = process.env.SHIP_DEBUG
  ? (...a) => console.log('[ship]', new Date().toTimeString().slice(0, 8), ...a)
  : () => {};

let tray = null;
let entryWin = null;
let boardWin = null;
let pillWin = null;
let fullWin = null;
let fullWindowed = false;   // windowed and resizable, vs covering the display
let fullBounds = null;      // last windowed bounds, so the two modes remember each other
let entryTimeout = null;
let session = null;
let store = null;
// The day the running session belongs to. Every write for that session goes to this
// key, so a session still open at the rollover hour cannot stamp its total onto the
// fresh day underneath it. Null when nothing is on the clock.
let sessionDay = null;
// The day the app itself is on, so a rollover is noticed while it stays open.
let currentDay = null;
let entryReady = false;
let pendingEntry = null;
let currentQuestion = null;

// The entry window has to be big enough for her at display size plus the card beside her.
const ENTRY_W = 620;
const ENTRY_H = 300;
const MARGIN = 24;
const FLY_IN_MS = 2880;   // length of fly-in.webm; the card appears when it finishes

// The character clips are not part of the repository: each install brings its own (see
// "Your own character" in the README). Without all three, the entry plays a built-in
// CSS animation of the same length instead.
const CLIPS = ['fly-in.webm', 'hover.webm', 'fly-out.webm'];
const HAS_CLIPS = CLIPS.every((f) => fs.existsSync(path.join(ASSETS, f)));

// The sprint's first day: the configured date, or the first day logged when it is null.
const sprintStart = () => store.sprintStart(config.sprintStart);

// --- windows ---------------------------------------------------------------

function createEntryWindow() {
  const win = new BrowserWindow({
    width: ENTRY_W,
    height: ENTRY_H,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'entry.html'));
  win.on('closed', () => { entryWin = null; });
  return win;
}

function positionEntry(win) {
  const area = screen.getPrimaryDisplay().workArea;
  // Flush to the right edge on purpose: the window is the clipping boundary for the
  // video, so this is what lets her fly in from genuinely off screen instead of
  // appearing out of nowhere a couple of centimetres in.
  win.setBounds({
    x: Math.round(area.x + area.width - ENTRY_W),
    y: Math.round(area.y + area.height - ENTRY_H - MARGIN),
    width: ENTRY_W,
    height: ENTRY_H,
  });
}

function showEntry(payload) {
  if (!entryWin) entryWin = createEntryWindow();
  positionEntry(entryWin);

  // The renderer has to have registered its listener before the payload goes out,
  // or the entry arrives to nobody and the whole session silently stalls. The window
  // is pre-warmed at startup so this queue is normally empty.
  if (!entryReady) {
    debug('entry queued, renderer not ready');
    pendingEntry = payload;
    return;
  }
  deliverEntry(payload);
}

function deliverEntry(payload) {
  entryWin.webContents.send('entry:show', { ...payload, clips: HAS_CLIPS });
  // showInactive, never show: an entry must not steal the keystroke you were mid-way
  // through typing. Clicking the card is what hands it focus.
  entryWin.showInactive();

  clearTimeout(entryTimeout);
  if (payload.timeoutMs > 0) {
    // Timed from when the card is actually up, which is after the fly-in, not from now.
    entryTimeout = setTimeout(() => {
      if (entryWin && entryWin.isVisible()) {
        debug('entry timed out');
        entryWin.webContents.send('entry:timeout');
      }
    }, payload.timeoutMs + FLY_IN_MS);
  }
}

function hideEntry() {
  clearTimeout(entryTimeout);
  if (entryWin && entryWin.isVisible()) entryWin.hide();
}

function createBoardWindow() {
  const win = new BrowserWindow({
    width: 760,
    height: 620,
    show: false,
    title: 'Ship Mode',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#12131a',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'board.html'));
  win.on('closed', () => { boardWin = null; });
  return win;
}

function openBoard() {
  if (!boardWin) boardWin = createBoardWindow();
  boardWin.show();
  boardWin.focus();
  boardWin.webContents.send('board:data', boardData());
}

const PILL_W = 172;   // wide enough for h:mm:ss beside the check-in dots

function createPillWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width: PILL_W,
    height: 44,
    x: Math.round(area.x + area.width - PILL_W - MARGIN),
    y: Math.round(area.y + MARGIN),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'pill.html'));
  win.on('closed', () => { pillWin = null; });
  return win;
}

function setPill(on) {
  config.showPill = on;
  if (on) {
    if (!pillWin) pillWin = createPillWindow();
    pillWin.showInactive();
    pillWin.webContents.send('tick', session.snapshot());
  } else if (pillWin) {
    pillWin.hide();
  }
  buildTrayMenu();
}

// Small enough to tuck in a corner, big enough that the ring is still readable.
const FULL_MIN_W = 300;
const FULL_MIN_H = 380;
const FULL_DEF_W = 420;
const FULL_DEF_H = 520;

function createFullWindow() {
  const win = new BrowserWindow({
    show: false,
    frame: false,
    backgroundColor: '#12131a',
    skipTaskbar: true,
    // Frameless windows still resize by dragging their edges, but only with this on
    // and only where the page is not a drag region — see the gutters in full.html.
    resizable: true,
    minWidth: FULL_MIN_W,
    minHeight: FULL_MIN_H,
    // Simple fullscreen, not native: the native kind moves this to a Space of its
    // own, so toggling it would throw the user's screen sideways and back. This
    // covers the display in place, which is what a timer you glance at wants.
    simpleFullscreen: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'full.html'));
  win.on('closed', () => { fullWin = null; });

  // Remember where it was left, so covering the display and coming back does not
  // forget the size and corner that were chosen. will-resize/will-move rather than
  // resize/move on purpose: those two fire for programmatic changes as well, and
  // leaving simple fullscreen fires one carrying the default 800x600 — which would
  // overwrite the remembered bounds a line before applyFullMode reads them.
  const remember = (_e, bounds) => { if (fullWindowed) fullBounds = bounds; };
  win.on('will-resize', remember);
  win.on('will-move', remember);
  // The tray carries the only reliable way back from a minimize, so its label has to
  // follow the window rather than only the session.
  win.on('minimize', buildTrayMenu);
  win.on('restore', buildTrayMenu);
  win.webContents.on('did-finish-load', () => sendFullMode());
  return win;
}

function defaultFullBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    width: FULL_DEF_W,
    height: FULL_DEF_H,
    x: Math.round(area.x + area.width - FULL_DEF_W - MARGIN),
    y: Math.round(area.y + Math.max(MARGIN, (area.height - FULL_DEF_H) / 2)),
  };
}

function sendFullMode() {
  if (fullWin && !fullWin.isDestroyed()) {
    fullWin.webContents.send('full:mode', { windowed: fullWindowed });
  }
}

/** Put the window into whichever of the two shapes is currently selected. */
function applyFullMode() {
  if (!fullWin) return;
  if (fullWindowed) {
    // Resolved before leaving fullscreen, so it cannot pick up the bounds the window
    // happens to snap back to on the way out.
    const target = fullBounds || defaultFullBounds();
    const wasFull = fullWin.isSimpleFullScreen();
    if (wasFull) fullWin.setSimpleFullScreen(false);
    const put = () => {
      if (fullWindowed && fullWin && !fullWin.isDestroyed()) fullWin.setBounds(target);
    };
    put();
    // Leaving simple fullscreen finishes asynchronously and restores the frame the
    // window had before it, landing after the setBounds above and undoing it. Only
    // visible on the first switch, when that frame is still the untouched 800x600
    // default. Re-asserting once the transition has settled is what makes it stick.
    if (wasFull) {
      setImmediate(put);
      setTimeout(put, 150);
    }
    fullBounds = target;
    // Windowed only earns its keep if it stays visible over the editor; a timer you
    // have to dig out from behind a window is what the menu bar clock is already for.
    fullWin.setAlwaysOnTop(true, 'floating');
  } else {
    fullWin.setAlwaysOnTop(false);
    fullWin.setSimpleFullScreen(true);
  }
  sendFullMode();
  buildTrayMenu();
}

function setFullWindowed(on) {
  fullWindowed = !!on;
  if (!config.showFull) return setFull(true);
  applyFullMode();
  fullWin.show();
  app.focus({ steal: true });
  fullWin.focus();
}

function minimizeFull() {
  if (!fullWin || fullWin.isMinimized()) return;
  // Drop out of simple fullscreen on the way down. A minimized simple-fullscreen
  // window restores straight back to covering the display, which is the one state
  // where the menu bar is unreachable and minimize was the escape being asked for.
  if (fullWin.isSimpleFullScreen()) {
    fullWindowed = true;
    applyFullMode();
  }
  fullWin.minimize();
  buildTrayMenu();
}

function restoreFull() {
  if (!fullWin) return;
  if (fullWin.isMinimized()) fullWin.restore();
  fullWin.show();
  app.focus({ steal: true });
  fullWin.focus();
  buildTrayMenu();
}

/**
 * The full screen face. Unlike the pill this one is focusable, because Escape is
 * the only way back out once the menu bar is hidden behind it.
 */
function setFull(on) {
  config.showFull = on;
  if (on) {
    if (!fullWin) fullWin = createFullWindow();
    if (fullWin.isMinimized()) fullWin.restore();
    applyFullMode();
    fullWin.show();
    // The dock icon is hidden, so this is an accessory app and focus() alone does
    // not make it key — without the steal, Escape would land in whatever was in
    // front before and the face would be a wall with no door.
    app.focus({ steal: true });
    fullWin.focus();
    fullWin.webContents.send('tick', tickPayload(session.snapshot()));
  } else if (fullWin) {
    if (fullWin.isSimpleFullScreen()) fullWin.setSimpleFullScreen(false);
    fullWin.hide();
  }
  buildTrayMenu();
}

// --- tray ------------------------------------------------------------------

/** h:mm:ss once past an hour, mm:ss below it. Three hours will not fit in mm:ss. */
function clock(ms) {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function trayTitle(s) {
  if (s.phase === 'idle') return '';
  if (s.phase === 'done') return 'done';
  if (s.entryOpen) return '···';
  if (s.paused) return `paused ${clock(s.remainingMs)}`;
  return clock(s.remainingMs);
}

/**
 * A plain ring with a single tick at twelve, drawn in code so the menu bar has an icon
 * on installs that have not made their own trayTemplate.png. Black plus alpha, at 2x,
 * as a template image so macOS recolours it for light and dark menu bars.
 */
function defaultTrayIcon() {
  const S = 32;
  const buf = Buffer.alloc(S * S * 4);
  const c = (S - 1) / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const r = Math.hypot(x - c, y - c);
      const ring = 1 - Math.min(1, Math.abs(r - 11) / 1.6);
      const tick = Math.abs(x - c) < 1.6 && y > 6 && y < 15 ? 1 : 0;
      const a = Math.max(0, ring, tick);
      buf[(y * S + x) * 4 + 3] = Math.round(a * 255);   // BGRA, colour stays black
    }
  }
  return nativeImage.createFromBitmap(buf, { width: S, height: S, scaleFactor: 2 });
}

function createTray() {
  const custom = path.join(ASSETS, 'trayTemplate.png');
  const icon = fs.existsSync(custom) ? nativeImage.createFromPath(custom) : defaultTrayIcon();
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setIgnoreDoubleClickEvents(true);
  buildTrayMenu();
}

function buildTrayMenu() {
  if (!tray) return;
  const s = session.snapshot();
  const idle = s.phase === 'idle' || s.phase === 'done';
  const minimized = !!fullWin && !fullWin.isDestroyed() && fullWin.isMinimized();

  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Day ${store.dayNumber(sprintStart())} of ${config.sprintDays}`, enabled: false },
    {
      label: idle
        ? 'No session running'
        : `${clock(s.remainingMs)} left · ${s.blocksDone}/${s.blocks} check-ins${s.paused ? ' · paused' : ''}`,
      enabled: false,
    },
    { type: 'separator' },
    { label: 'Start session', enabled: idle, click: () => { debug('start via tray'); session.startNow(); } },
    // Pause and Resume are separate items rather than one toggling label, so the menu
    // says what the session is doing without having to be read twice.
    {
      label: 'Pause',
      accelerator: 'Command+Alt+P',
      enabled: !idle && !s.paused,
      click: () => { debug('pause via tray'); session.pause(); },
    },
    { label: 'Resume', enabled: !idle && s.paused, click: () => { debug('resume via tray'); session.resume(); } },
    { label: 'Stop session', enabled: !idle, click: () => { debug('stop via tray'); session.end(); } },
    { type: 'separator' },
    { label: 'Board…', click: openBoard },
    { label: 'Copy today\'s log', click: () => clipboard.writeText(todayLog()) },
    { label: 'Floating timer', type: 'checkbox', checked: !!config.showPill, click: (m) => setPill(m.checked) },
    { label: 'Full screen timer', type: 'checkbox', checked: !!config.showFull, click: (m) => setFull(m.checked) },
    {
      label: 'Windowed timer',
      type: 'checkbox',
      checked: fullWindowed,
      enabled: !!config.showFull,
      click: (m) => setFullWindowed(m.checked),
    },
    // Flips to "Show timer" while it is down: with no dock icon, the tray is the only
    // dependable way back from a minimize.
    minimized
      ? { label: 'Show timer', click: restoreFull }
      : { label: 'Minimize timer', enabled: !!config.showFull && !!fullWin, click: minimizeFull },
    { type: 'separator' },
    { label: 'Quit Ship Mode', click: () => app.quit() },
  ]));
}

// --- board data ------------------------------------------------------------

function boardData() {
  const today = store.day();
  return {
    dayNumber: store.dayNumber(sprintStart()),
    sprintDays: config.sprintDays,
    todaySeconds: today.focusSeconds || 0,
    todayBlocks: today.blocks || 0,
    goalSeconds: config.sessionMinutes * 60,
    streak: store.streak(),
    totalSeconds: store.totalSeconds(),
    grid: store.grid(sprintStart(), config.sprintDays),
    todayKey: store.dayKey(),
    notes: today.notes || [],
    state: session.snapshot(),
  };
}

function todayLog() {
  const d = store.day();
  const hrs = (d.focusSeconds / 3600).toFixed(1);
  const lines = [
    `Day ${store.dayNumber(sprintStart())}/${config.sprintDays} — ${hrs}h focus, ${d.blocks} blocks`,
  ];
  for (const n of d.notes) {
    if (!n.a) continue;
    const parts = [n.a.choice, n.a.text].filter(Boolean).join(' — ');
    if (parts) lines.push(`  ${new Date(n.t).toTimeString().slice(0, 5)}  ${parts}`);
  }
  return lines.join('\n');
}

// The snapshot already carries sessionMs, which the ring on the full screen face needs
// as the whole to draw a fraction of. Only the sprint numbers have to be added.
function tickPayload(s) {
  return {
    ...s,
    dayNumber: store.dayNumber(sprintStart()),
    sprintDays: config.sprintDays,
  };
}

function pushState(s) {
  if (tray) tray.setTitle(trayTitle(s));
  if (pillWin && !pillWin.isDestroyed()) pillWin.webContents.send('tick', s);
  if (fullWin && !fullWin.isDestroyed()) fullWin.webContents.send('tick', tickPayload(s));
  if (boardWin && !boardWin.isDestroyed() && boardWin.isVisible()) {
    boardWin.webContents.send('board:data', boardData());
  }
}

// --- wiring ----------------------------------------------------------------

function bootstrap() {
  store = new Store(path.join(app.getPath('userData'), 'sessions.json'), config.rolloverHour);
  session = new Session(config);

  // The engine starts empty every launch, so hand it back whatever today already has.
  // Without this a mid-session relaunch shows a fresh three hours and loses the day.
  const today = store.day();
  if (session.restore(today.focusSeconds, today.blocks)) {
    sessionDay = store.dayKey();
    debug('resumed', `${Math.round(today.focusSeconds)}s in,`,
      `${session.checkInsDone} of ${session.checkIns} check-ins, paused`);
  }

  let lastTrayLabel = '';
  session.on('tick', (s) => {
    pushState(s);
    // Menus are expensive to rebuild, so only when the label would actually change.
    const label = `${s.phase}|${s.blocksDone}|${s.paused}`;
    if (label !== lastTrayLabel) {
      lastTrayLabel = label;
      buildTrayMenu();
    }
  });

  session.on('entry', (e) => {
    debug('entry', e.kind, 'block', e.block, 'q:', e.question && e.question.id);
    currentQuestion = e.question ? e.question.text : null;
    showEntry({
      kind: e.kind,
      block: e.block,
      blocks: session.checkIns,
      question: e.question,
      timeoutMs: e.timeoutMs,
      remindLaterMinutes: config.remindLaterMinutes,
      checkInMinutes: config.checkInMinutes,
    });
  });

  session.on('answer', ({ block, kind, answer }) => {
    store.addNote({ block, kind, question: currentQuestion, answer });
  });

  session.on('blockDone', ({ block, focusMs }) => {
    // `block` is the check-in just reached, which is also the count completed.
    store.setFocus(focusMs / 1000, block, sessionDay || store.dayKey());
  });

  session.on('sessionStart', () => {
    sessionDay = store.dayKey();
    debug('session start', sessionDay);
  });
  session.on('blockDone', ({ block }) => debug('check-in', block, 'of', session.checkIns));

  session.on('sessionEnd', (s) => {
    debug('session end', `${s.blocksDone} blocks, ${Math.round(s.focusMs / 1000)}s`);
    store.setFocus(s.focusMs / 1000, s.blocksDone, sessionDay || store.dayKey());
    hideEntry();
    // Drop out of full screen first, or the board opens behind it.
    if (config.showFull) setFull(false);
    openBoard();
  });

  currentDay = store.dayKey();

  // Persist periodically so a crash costs at most a minute of credit, and notice a day
  // turning over underneath an app that has been left open.
  setInterval(() => {
    const s = session.snapshot();
    // Only a session still on the clock has anything new to write. A finished one was
    // already saved by sessionEnd, and it going on writing every minute is exactly how
    // a stale total used to get stamped onto each following day.
    if (s.phase === 'work' && s.focusMs > 0) {
      store.setFocus(s.focusMs / 1000, s.blocksDone, sessionDay || store.dayKey());
    }
    rolloverCheck();
  }, 60 * 1000);

  session.start();
  createTray();
  // Built up front, not on first use: it gives the renderer time to register its
  // listeners and lets Chromium decode the first video frames before she is needed,
  // so the fly-in starts instantly rather than stuttering into life.
  entryWin = createEntryWindow();
  if (config.showPill) setPill(true);
  if (config.showFull) setFull(true);
  scheduleStartPrompt();
}

/**
 * A new day, with the app still open. The engine runs a day at a time, so it is wound
 * back to idle and the start prompt re-armed; without this the app has to be quit and
 * reopened each morning before it will ask at all.
 *
 * A session still on the clock is left strictly alone — she is working through the
 * small hours, and that time belongs to the day it started on. The rollover is picked
 * up on a later pass, once the session has finished.
 */
function rolloverCheck() {
  const now = store.dayKey();
  if (now === currentDay) return;
  if (session.phase === 'work') return;

  debug('rollover', currentDay, '->', now);
  currentDay = now;
  sessionDay = null;
  session.reset();
  scheduleStartPrompt();
  pushState(session.snapshot());
}

/**
 * She asks; you don't go looking for her. With no startPromptAt configured that means
 * shortly after launch, otherwise at that clock time. Either way it is the start entry
 * that opens a session, and it will not nag past maxStartReminders.
 */
function scheduleStartPrompt() {
  // A resumed session is already on the clock — don't re-open the day or restart it.
  if (session.phase !== 'idle') return;

  if (config.autoStart) {
    setTimeout(() => { debug('start via autoStart'); session.startNow(); }, 800);
    return;
  }
  const already = store.day().focusSeconds > 0;
  if (already) return;   // today already has time on it; don't re-open the day

  if (!config.startPromptAt) {
    setTimeout(() => { if (session.phase === 'idle') session.begin(); }, 2500);
    return;
  }
  const [h, m] = String(config.startPromptAt).split(':').map(Number);
  const when = new Date();
  when.setHours(h || 0, m || 0, 0, 0);
  const delay = when.getTime() - Date.now();
  if (delay > 0) {
    setTimeout(() => { if (session.phase === 'idle') session.begin(); }, delay);
  }
}

ipcMain.on('entry:ready', () => {
  entryReady = true;
  debug('entry renderer ready');
  if (pendingEntry) {
    const p = pendingEntry;
    pendingEntry = null;
    deliverEntry(p);
  }
});

ipcMain.on('entry:respond', (e, { action, answer }) => {
  debug('respond', action, answer ? JSON.stringify(answer) : '(no answer)');
  session.respond(action, answer);
});

ipcMain.on('entry:closed', () => {
  debug('entry closed');
  hideEntry();
});

ipcMain.on('entry:focus', () => {
  // The card asks for focus only when the user clicks into the text field.
  if (entryWin) entryWin.focus();
});

ipcMain.on('full:exit', () => setFull(false));
ipcMain.on('full:minimize', () => { debug('full minimize'); minimizeFull(); });
ipcMain.on('full:windowed', (e, on) => { debug('full windowed', on); setFullWindowed(on); });

ipcMain.handle('board:request', () => boardData());
ipcMain.on('board:copy', () => clipboard.writeText(todayLog()));
const from = (e) => e.sender.getURL().split('/').pop();
ipcMain.on('session:start', (e) => { debug('start via ipc from', from(e)); session.startNow(); });
ipcMain.on('session:pause', (e) => { debug('pause via ipc from', from(e)); session.pause(); });
ipcMain.on('session:resume', (e) => { debug('resume via ipc from', from(e)); session.resume(); });
ipcMain.on('session:stop', (e) => { debug('stop via ipc from', from(e)); session.end(); });

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  bootstrap();
  globalShortcut.register('Command+Alt+P', () => session.togglePause());
});

app.on('window-all-closed', (e) => {
  // Menu bar app: closing the board must not quit.
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (session) {
    const s = session.snapshot();
    if (s.focusMs > 0) store.setFocus(s.focusMs / 1000, s.blocksDone);
  }
});
