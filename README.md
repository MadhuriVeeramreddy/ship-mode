# Ship Mode

A 3 hour focus session that is almost entirely invisible. A small character flies in to
ask if you are starting, disappears while you work, comes back every 25 minutes to ask one
thing, and closes the session at the end. Eight visits, about three minutes of screen
time, three hours of work.

A macOS menu bar app, built with Electron, for running a 30 day sprint of three focused
hours a day. It keeps a daily log of your hours and answers, a streak, and a 30 cell grid.

## Quick start

You need macOS, [Node.js](https://nodejs.org) 20 or newer, and the Xcode command line
tools (`xcode-select --install`, for `codesign`).

```
git clone https://github.com/MadhuriVeeramreddy/ship-mode.git
cd ship-mode
./run.sh
```

The first run installs dependencies. After that, look for the timer in the menu bar, top
right. The full screen timer also opens; `Esc` closes it. `./stop.sh` quits.

Out of the box the character is a small built-in comet. To use your own animated
character instead, see [Your own character](#your-own-character).

## Why this exists

The sprint needs 3 focused hours a day for 30 days. v1 tried to hold that with a character
parked on top of everything and a ring counting down. A permanent overlay stops being
information after about a day, it becomes furniture, and furniture gets moved off screen.

So the whole design is the opposite bet: presence is the cost, interruption is the product.
The app is worth nothing while you are working and worth something for the twenty seconds
it takes to make you say what you are doing out loud. Screen time is the metric to
minimize, not maximize.

## How to run it

```
./run.sh     start it
./stop.sh    stop it
npm test     the session state machine, no GUI needed
```

There is no dock icon. It lives in the menu bar. Do not use `npm start` from a VS Code
terminal — see "Two gotchas" below. [RUNNING.md](RUNNING.md) has the operational detail:
checking it is up, fast test runs, and troubleshooting.

## The cycle

**One continuous 3 hour timer.** No breaks, no phases — the clock starts once and runs to
zero. Every 25 minutes the character flies in, asks one thing, and leaves; the clock picks up the
moment the card closes.

| Clock | Who fires        | What it does                                          |
| ----- | ---------------- | ----------------------------------------------------- |
| 0:00  | Start entry      | Asks to begin. Starts the timer, or defers 15 minutes |
| 0:25  | Check-in 1       | Asks its question, then straight back to work         |
| 0:50  | Check-in 2       |                                                       |
| 1:15  | Check-in 3       |                                                       |
| 1:40  | Check-in 4       |                                                       |
| 2:05  | Check-in 5       |                                                       |
| 2:30  | Check-in 6       |                                                       |
| 3:00  | End entry        | Closes the session, opens the board                   |

That is **180 minutes of focus in a 3 hour window** — the full session is focus time now,
where the old 25/5 cycle only got 150 of its 175 minutes there.

The mark at 2:55 is deliberately dropped: a check-in five minutes before the end entry is
noise, not a check-in. The rule is general — any mark landing in the final half-interval
is skipped — so it holds if you change either number.

Between entries there is nothing floating over your work. Each entry is on screen for
roughly 20 to 30 seconds. Eight of them is about three minutes out of a hundred and eighty.

A check-in **costs the session no time**: the clock freezes while the card is up, so
answering slowly, or ignoring it entirely, never shortens the three hours.

## The timer

Small, quiet, and permanent-ish: it lives in the **menu bar** as a small icon and
`h:mm:ss` counting down the whole session. `···` while a check-in is asking something,
`paused 1:12:04` when you have stopped the clock. That is the whole persistent UI.

| Control    | Where                                        | What it does                                     |
| ---------- | -------------------------------------------- | ------------------------------------------------ |
| **Start**  | Start entry, menu bar, full screen, or board  | Puts three hours on the clock                    |
| **Pause**  | Menu bar, full screen, the board, or `⌘⌥P`    | Freezes the clock and the check-in schedule      |
| **Resume** | Menu bar, full screen, or the board           | Picks up mid-count, nothing is rescheduled       |
| **Stop**   | Menu bar, full screen, board, or the End entry | Ends the session, writes the log, keeps the time |

Pause and Resume are **separate controls**, not one toggling button, so what the session
is doing is legible without reading the label twice. In every surface both are always
present and one of them is live.

Manual pause is for interruptions. The clock stops, no check-in fires while it is stopped,
and it picks up mid-count when you resume, so a phone call does not cost you a check-in or
shift the schedule. Stop is the other thing entirely: it ends the session where it stands
and keeps every minute already logged.

There is also an optional **floating pill**, the same timer as a small draggable capsule
with a dot per check-in, off by default and toggled from the menu bar. It exists for the
sessions where you want the count visible; leaving it off is the intended way to run.

And a **full screen timer**, the Mac Clock face of this app: `day N of 30` across the
top, a ring depleting over the whole three hours with `h:mm:ss` in the middle, the time
until the next check-in under it, a dot per check-in, and Start/Pause/Resume/Stop below.
It opens with every session (`showFull`) and is also a menu bar checkbox. It is
deliberately the opposite of the rest of the design — all presence, no work visible behind
it — so it is for the sessions you want to stare down, not the ones you want to disappear
into.

Three window controls sit top right, and all three are mirrored in the menu bar:

| Control      | Where                             | What it does                                     |
| ------------ | --------------------------------- | ------------------------------------------------ |
| **Minimize** | `−` top right, `⌘M`, or menu bar  | Sends it down; the menu bar item flips to `Show timer` |
| **Windowed** | `❐` / `⛶` top right, or menu bar  | Swaps between covering the display and a resizable window |
| **Exit**     | `Esc`, `✕` top right, or menu bar | Drops straight back to the desktop                |

**Windowed** is a normal draggable, edge-resizable window, floor 300×380, opening at
420×520 in the right-hand margin. The face scales with it — ring, digits and buttons are
all sized in `vmin`, so it stays readable down to the minimum. It **stays on top** while
windowed, which is the point: a timer you have to dig out from behind the editor is what
the menu bar clock already does. The size and corner you leave it at are remembered across
mode switches.

| Detail        | Behaviour                                                          |
| ------------- | ------------------------------------------------------------------ |
| Fills         | The current display, in place                                       |
| Entries       | The character still flies in over it, on schedule                   |
| Session end   | Exits by itself, then opens the board                               |
| Minimized     | The menu bar is the way back — there is no dock icon to click       |

It uses **simple fullscreen**, not the native kind, on purpose: native fullscreen gives
the window its own Space, so every toggle would slide the whole screen sideways and back.
Simple fullscreen covers the display where it is. The cost is that it hides the menu bar
while it is up, which is why `Esc` and the `✕` both exist — the tray checkbox that turned
it on is behind it. `⌘⌥P` still pauses.

Two things that shape the window code, both found the hard way:

- **Leaving simple fullscreen finishes asynchronously**, restoring the frame the window
  had before it — which lands *after* a `setBounds` on the next line and silently undoes
  it. The windowed bounds are re-asserted once the transition settles.
- **A frameless window resizes by its edges only where the page is not a drag region**,
  and the whole body is one so it can be nudged. Four invisible 6px `no-drag` gutters
  hand the edges back to the window server; they only exist in windowed mode.
- **Minimizing out of fullscreen drops to windowed first.** A minimized simple-fullscreen
  window restores straight back to covering the display, which is the one state where the
  menu bar is unreachable — and getting out from under it is what minimize was for.

The pill sits underneath it while it is up. That is fine, and it comes back on exit.

## What an entry looks like

The window is frameless, transparent, always on top, and flush to the bottom-right corner
of the screen — flush on purpose, because the window is the clipping boundary for the
animation, and that is what lets the character fly in from genuinely off screen.

| Beat       | Time  | What happens                                                  |
| ---------- | ----- | ------------------------------------------------------------- |
| Fly in     | 2.9s  | The character enters from the right, settles to a hover        |
| Ask        | -     | Hover loops, the card fades in beside her, a thin fuse starts  |
| You answer | -     | One line of text, or one of the buttons                        |
| Fly out    | -     | It exits left, the window hides, the timer arms the next mark  |

It is shown **inactive**, so it can never swallow a keystroke meant for your editor.
Clicking into the text field is what hands it focus.

Ignore it for 45 seconds and it flies out on its own: the check-in is logged unanswered
and the clock resumes exactly where it froze. Walking away costs you the answer, never the
time.

## What each entry asks

**Start.** *Three hours?* → `Start` / `Remind me in 15`. Deferring re-arms and asks again,
up to three times, then it stops asking for the day.

**Check-in**, one question each, in order, closed with `Back to it`:

| # | Clock | Question                                          | Input                     |
| - | ----- | ------------------------------------------------- | ------------------------- |
| 1 | 0:25  | Did that first 25 land?                           | shipped / stuck / drifted |
| 2 | 0:50  | What is the one thing to finish before I'm back?  | one line                  |
| 3 | 1:15  | Halfway. Still the same thing, or something new?  | same / new + one line     |
| 4 | 1:40  | Anything you are avoiding right now?              | one line, skippable       |
| 5 | 2:05  | What ships today, even if nothing else does?      | one line                  |
| 6 | 2:30  | Half an hour left. What can you actually close?   | one line                  |

Answer **stuck** and the next check-in replaces its usual line with a single follow-up:
*what is the smallest next step?* That is the only branch in the whole thing.

**End.** *What did the three hours actually produce?* One line, then the board opens.

All of it lives in `app/config.json` under `questions`, as plain text with optional
`options`, `input`, `placeholder` and `skippable`. Rewriting them needs no code.

## Session shape

The schedule runs on focus time, not wall time, so manual pauses and slow answers push
everything later rather than eating into it. Three hours on the clock is the goal
regardless of how long the day takes to deliver them.

The day rolls over at 4am, not midnight, so a session finished at 1am still counts toward
the evening it started in.

## The board

Not a window that stays open. It opens itself when the session ends, and from the menu bar
whenever you want it: day N of 30, today's hours and blocks, current streak, total logged,
a 30 cell grid shaded by hours per day, and every answer you typed, timestamped. "Copy
today's log" puts a plain text summary on the clipboard, which is the daily post without
writing anything new.

## Config

`app/config.json` holds the defaults. To change anything, copy it to
`app/config.local.json` and edit the copy: when that file exists the app reads it instead,
and it is ignored by git, so your settings never end up in a commit and a `git pull` never
overwrites them.

```
cp app/config.json app/config.local.json
```

It must be a **full copy**: nothing is merged in behind it.

| Key                         | Default                 | Meaning                                  |
| --------------------------- | ----------------------- | ---------------------------------------- |
| `sprintStart`               | null                    | First day of the sprint, `"YYYY-MM-DD"`. null starts it on the first day you log |
| `sprintDays`                | 30                      | Length of the sprint, cells in the grid  |
| `sessionMinutes`            | 180                     | Length of the whole session              |
| `checkInMinutes`            | 25                      | How often the character flies in         |
| `autoStart`                 | false                   | Skip the start entry and just begin      |
| `startPromptAt`             | null                    | `"09:30"` to ask at a time, null for launch |
| `remindLaterMinutes`        | 15                      | Deferral on the start entry              |
| `maxStartReminders`         | 3                       | Deferrals before it gives up for the day |
| `entryTimeoutSeconds`       | 45                      | Auto fly-out if unanswered               |
| `rolloverHour`              | 4                       | When a new day starts                    |
| `showPill`                  | false                   | Floating timer as well as the menu bar   |
| `showFull`                  | true                    | Open the full screen timer at launch     |

Day numbers count days actually built, not calendar days, so a skipped day does not burn
a slot: day 12 is the twelfth day you sat a session, however long that took.

Check-in count follows from the two timing numbers: marks every `checkInMinutes`, minus any that
would land in the last half-interval. At 180/25 that is 6. Keep at least that many entries
in `questions.checkIns` or the last question repeats.

Minutes are allowed to be fractional, which is the whole testing story: `SHIP_CONFIG` points
at a different config file and `SHIP_DEBUG=1` traces the session to stdout, so a complete
session can be driven in twenty seconds without touching the real one.

```
SHIP_DEBUG=1 SHIP_CONFIG=/tmp/fast.json ./run.sh
```

## Layout

```
app/session.js       the state machine. No Electron import, so npm test drives it directly
app/store.js         sessions.json, 4am rollover, streak and grid figures
app/main.js          windows, menu bar, the entry schedule, IPC
app/renderer/        entry card, board, floating pill, full screen timer
app/assets/          your character clips and menu bar icon, if you add them
tools/               turns a source video into those clips
test/                npm test, no GUI needed
```

## Data

`~/Library/Application Support/Ship Mode/sessions.json`. Plain JSON, one entry per day,
with focus seconds, blocks completed, and each timestamped answer. Readable and pasteable
as is. Writes go through a temp file and a rename, so a crash mid-write cannot truncate
the log. Delete the file to start a sprint over.

## Your own character

The repository ships without character art: you bring your own. Until you do, the entry
uses a built-in comet animated in CSS, and the menu bar uses a plain ring icon. Both
switch over automatically once the files below exist.

The app looks for these in `app/assets/` (all ignored by git, so they stay yours):

| File                                  | What it is                                         |
| ------------------------------------- | -------------------------------------------------- |
| `fly-in.webm`                         | Arrival, about 2.9s. VP9 with alpha                |
| `hover.webm`                          | Idle loop while the card is up                     |
| `fly-out.webm`                        | Departure                                          |
| `hover-poster.png`                    | Optional still shown while the clips load          |
| `trayTemplate.png`, `trayTemplate@2x.png` | Optional menu bar icon, 16px and 32px, black + alpha |

All three clips are needed, or the comet is used. Only use a character you made or have
the rights to.

`tools/key.py` and `tools/encode.sh` make all of them from one source video of a character
on a flat near-white background, about 8 seconds, 1280×720 at 24fps: arriving from the
right, then hovering. They need `ffmpeg` (with libvpx-vp9) and Python with numpy, scipy and
pillow.

```
python3 tools/key.py path/to/your-clip.mp4
./tools/encode.sh
```

The frame numbers in `encode.sh` (arrival ends at frame 143) and the tray icon crop in
`key.py` match the original source clip; adjust them to yours. If the arrival is not about
2.9s long, change `FLY_IN_MS` in `app/main.js` to match. The two things worth knowing:

- **A colour key is not enough.** A near-white background is the same colour as eye whites
  and teeth, so keying by colour punches holes in faces. The background is found by
  connected-component labelling instead — only near-white that touches the frame border
  is background.
- **Fill the transparent region with the nearest opaque colour.** VP9 keeps alpha as a
  separate lossy plane, so clear pixels decode as alpha 1-4 rather than 0 and whatever
  colour sits under them faintly shows. Edge-extending the colour was the single change
  that took clear pixels from 5% of the frame to 87%; bitrate barely mattered by
  comparison.

## Two gotchas

Both are handled by `run.sh`, recorded here because they will come back on a reinstall.

1. **Stripped signature.** The Electron zip npm downloads can arrive with zero
   `_CodeSignature` entries, so the bundle fails verification and macOS SIGKILLs it the
   moment it launches. `run.sh` re-signs it ad hoc when verification fails.
2. **`ELECTRON_RUN_AS_NODE`.** VS Code exports this as `1`. Any Electron launched from that
   terminal inherits it, runs as plain Node, and dies with
   `Cannot read properties of undefined (reading 'whenReady')`. `run.sh` strips it.

Stopping matters more than it sounds: the main process respawns its GPU and network
helpers, so killing helpers alone does nothing. `stop.sh` kills the main process first,
then sweeps orphans. Logged hours are flushed on quit and every minute regardless.

## Known limits

- macOS only. Menu bar, transparency, and cross-space behaviour are Mac specific.
- Not packaged as a `.app` yet, so it launches from the terminal. Packaging with
  electron-builder is the next step if it survives a week of use.
- Chromium logs `Unsupported pixel format: -1` each time a clip loads. It is the alpha
  side-channel being probed, it is harmless, and the clips play correctly.
- Six interruptions is still a lot for genuinely deep work, even without the breaks
  doubling them. Manual pause is the pressure valve; if it gets used every session, raise
  `checkInMinutes` — the cycle is wrong, not the user.

## Tests

```
npm test
```

Runs the session state machine and the day counting headless, against throwaway files.
Nothing touches your real log.

## License

MIT. See [LICENSE](LICENSE).
