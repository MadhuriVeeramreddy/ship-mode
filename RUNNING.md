# Running Ship Mode

Operational instructions. The README explains what the app *is*; this is how to start it,
confirm it is up, drive it, and stop it. macOS only.

## Requirements

- macOS (menu bar, transparency and simple-fullscreen are Mac specific)
- Node 20+ and npm (verified on Node v20.20.2, npm 10.8.2)
- `codesign` from the Xcode command line tools — `run.sh` needs it to repair the Electron
  bundle. `xcode-select --install` if it is missing.

Dependencies install themselves: `run.sh` runs `npm install` when `node_modules/` is absent.

## Start

```
cd path/to/ship-mode
./run.sh
```

Run it from a plain Terminal, not the VS Code integrated terminal if you can avoid it —
`run.sh` handles the VS Code environment (see Troubleshooting) but a clean shell removes
the variable entirely. Never use `npm start` directly; it skips both fixes in `run.sh`.

`./run.sh` blocks the terminal for as long as the app runs. Leave the tab open, or start it
in the background:

```
./run.sh &
```

On success it prints:

```
starting…  (menu bar, top right)
```

and, first run only, `installing dependencies…` and/or `re-signing Electron (stripped
signature)…` before it.

## Confirm it is up

There is no dock icon and no window on launch — only a small icon and `mm:ss` in the
menu bar, top right. `showFull` is `true` by default, so the full screen timer also opens;
`Esc` drops back to the desktop.

From a shell:

```
pgrep -lf "Electron.app/Contents/MacOS/Electron" | grep -v -- "--type="
```

That is the main process. Anything with `--type=` is a GPU/renderer/network helper and is
expected — a healthy app is one main process plus several helpers.

## Drive it

| Action | Where                                                   |
| ------ | ------------------------------------------------------- |
| Start  | Start entry, menu bar, or the board                     |
| Pause  | Menu bar, the board, or `⌘⌥P` (works under fullscreen)  |
| End    | Menu bar, the board, or the End entry                   |
| Board  | Menu bar, or automatically when the session ends        |

Entries fly in on schedule and are shown **inactive**, so they cannot steal a keystroke
from your editor; click the text field to hand it focus. Ignore one for 45 seconds
(`entryTimeoutSeconds`) and it leaves on its own.

## Stop

```
./stop.sh
```

Order matters and `stop.sh` gets it right: the main process respawns its helpers, so
killing helpers alone does nothing. It kills main first, waits up to 3s, escalates to
`kill -9`, then sweeps orphaned helpers. Logged hours are flushed on `will-quit` and every
minute regardless, so nothing is lost either way.

Expect `stopping main process: <pid>` then `stopped.`, or `not running.`

## Test without burning three hours

`app/session.js` has no Electron import, so the state machine runs headless:

```
npm test
```

For the real GUI at speed, point `SHIP_CONFIG` at a copy with fractional minutes and turn
on tracing. Minutes are allowed to be fractional, so a full session and all six check-ins
play out in about a minute without touching the real config or the real log:

It has to be a **full copy** of `app/config.json` with the fields overridden — the file is
read straight into `config` with no defaults merged behind it, so a partial file crashes
the first time something reads `config.questions`.

```
node -e '
  const c = require("./app/config.json");
  Object.assign(c, { sessionMinutes: 1, checkInMinutes: 0.15, autoStart: true });
  require("fs").writeFileSync("/tmp/fast.json", JSON.stringify(c, null, 2));
'

SHIP_DEBUG=1 SHIP_CONFIG=/tmp/fast.json ./run.sh
```

A 60 second session with a check-in every 9 seconds gives the same 6 check-ins as the real
180/25, and 9 seconds clears both the 250ms engine tick and the fly-in/fly-out animation.
Squeeze the interval much below that and the clock spends the whole run frozen behind a
card.

`SHIP_DEBUG=1` traces session events to stdout. Note that a fast run still writes to the
**real** log at `~/Library/Application Support/Ship Mode/sessions.json` — back that file up
first if the day's hours matter.

Config keys and defaults are documented in the README. Put your own settings in
`app/config.local.json` (a full copy of `app/config.json`, ignored by git); the questions
are editable text, no code change needed.

## Troubleshooting

**`Cannot read properties of undefined (reading 'whenReady')`**
Electron ran as plain Node. VS Code exports `ELECTRON_RUN_AS_NODE=1` and any Electron
launched from that terminal inherits it. `run.sh` unsets it — this error means the app was
started some other way (`npm start`, `npx electron .`). Use `./run.sh`.

**Launches and dies instantly, killed with no output**
The Electron zip npm downloads can arrive with its `_CodeSignature` stripped,
so the bundle fails verification and macOS SIGKILLs it. `run.sh` re-signs ad hoc when
verification fails. To check and repair by hand:

```
codesign --verify --deep node_modules/electron/dist/Electron.app
codesign --force --deep --sign - node_modules/electron/dist/Electron.app
```

**`[ERROR:ffmpeg_common.cc(959)] Unsupported pixel format: -1`**
Harmless, and expected once per clip load. It is Chromium probing the VP9 alpha
side-channel; the clips play correctly.

**Nothing in the menu bar**
The process can be alive with the tray icon crowded out by other menu bar items on a narrow
display. Check `pgrep` as above before restarting; if it is running, hide some menu bar
items or enable the floating pill from the tray.

**Two copies running at once**
`run.sh` refuses to start a second copy from the same folder and prints the running pid.
`./stop.sh` cleans up duplicates either way.

**Stale helpers after a crash**
`./stop.sh` sweeps orphaned `Electron Helper` processes whose parent is gone, so run it even
when `main_pids` reports nothing.

## Data

`~/Library/Application Support/Ship Mode/sessions.json` — one entry per day with focus
seconds, blocks completed, and every timestamped answer. Writes go through a temp file and
a rename, so a crash mid-write cannot truncate it. The day rolls over at 4am, so a session
finished at 1am counts toward the evening it started in.

Deleting this file resets the streak, the grid and the history. Back it up before
experimenting.
