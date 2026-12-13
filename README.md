# pi-tatui

pi-tatui changes how [pi](https://pi.dev) draws a coding session. Each tool call becomes one
compact row: a small braille wave while it runs, its timer, then a ✓ or ✗ when it ends. Its
output stays one click away.

![pi-tatui in a turn: thinking, three commands running side by side, each settling with its time](docs/demo.gif)

The recording is stock pi with pi-tatui and nothing else: no pi-spark and no other package. The
model is a stand-in that thinks, runs three commands at once and replies. In it you can see the
working state on the editor border ("Thinking", then "Running tools"), three command rows with
their waves and timers, each settling to ✓ with its time, and the reply.

## Install

```sh
pi install npm:pi-tatui
```

To try it for one session without adding it to your settings, run `pi -e npm:pi-tatui`. To
remove it, run `pi remove npm:pi-tatui`.

To install from a copy of the source:

```sh
cd pi-tatui
npm install --omit=dev --legacy-peer-deps   # tui 0.2.0, optional
pi install .
```

These are the npm arguments pi uses when it installs a package from git.

## Requirements

- pi. pi-tatui was tested on pi 1.8.0.
- A truecolor terminal. pi falls back to 256 colours in other terminals, and pi-tatui's fades
  then step between fewer shades.
- A font, or your terminal's font fallback, that draws braille characters (U+2800 to U+28FF).
  The waves are braille.

pi supplies `@earendil-works/pi-coding-agent`, `pi-tui`, `pi-ai` and `typebox`. The one other
package, [tui](https://www.npmjs.com/package/tui) 0.2.0, is optional. pi-tatui paints its rows
through tui once it has loaded. If tui is missing or fails to load, every row still draws:
pi-tatui draws the same glyphs itself, in pi's own styles. `/tatui-status` says which.

## What it changes on screen

- **Tool rows.** Each call is one line: the verb, the command or path, and a timer that warms up
  after 10 s and again after 30 s. When the call ends, its glyph settles to ✓ or ✗. In pi's
  fullscreen mode (the default), click a row to list its calls, and click a call to open its
  input and output under it. `/tool-calls` opens the same view from the keyboard, in either
  mode. Ctrl+O still switches to pi's full output.
- **Git commands.** A push, pull, branch, merge or rebase draws a small diagram of what moved.
- **The working state.** Thinking, Writing and Running tools show on pi's editor border with
  a wave and a timer, in place of pi's spinner. A turn you stop shows `■ Stopped by user` and how
  long it ran.
- **Plans.** The `update_plan` tool's steps go above the editor. `/plan` switches between one
  line and the full list.
- **Prompts.** Each prompt in the transcript gets an accent bar, is clamped to two lines, and
  shows its turn's tool calls and time at its right edge. `/prompt-expand` shows prompts in
  full. Queued messages get the same bar, and your `!` and `!!` shell runs draw as one row each.
- **Code blocks.** Fenced code in replies draws as a tinted panel. A fullscreen copy of a panel
  row copies only the code.
- **Rare states.** Retries, model and thinking-level changes, session branches and context
  compaction each get one quiet line.
- **Subagents.** With [pi-durable-subagents](https://www.npmjs.com/package/pi-durable-subagents)
  installed, its workflows draw as a tree with one row per agent. Without it, nothing changes.

Lines never draw wider than the terminal. In pi's regular mode, rows that have scrolled out of
view hold still, so the terminal does not redraw its scrollback.

## Commands

| Command | What it does |
| --- | --- |
| `/tool-calls` | Pick a recent tool call and open its full input and output |
| `/plan` | Switch the plan between one line and the full list of steps |
| `/prompt-expand` | Switch prompts in the transcript between two lines and full text |
| `/tatui-status` | List each patch of pi's internals as held, fell back or off, and whether tui loaded |
| `/tatui` | Pick settings: each one with its choices, shown at once on a sample row, saved on Enter |
| `/confetti` | Throw confetti over the whole screen for 2.5 s; with the patches off, in the chat |
| `/replay` | Play the newest chat animation again; in fullscreen a click on one does the same |

## Drawing kit for extensions

Other extensions can draw with pi-tatui through `pi-tatui/draw`:

```ts
import { chatAnimation } from "pi-tatui/draw";

chatAnimation(pi, { kind: "kpi", columns: [{ label: "Users", value: 1204 }, { label: "Churn", value: "1.2%" }] });
```

It exports `chatAnimation` and `animationView` (an animation as a transcript entry or as a tool's
result row), `validateSpec` and the 14 kinds, `Stage` (see-through layers), the timeline (`clip`,
`sequence`, `parallel`, `stagger`, `springTo`), confetti (`confettiLayers`, `fxLayer`), the
dashboard's parts (`panelFrame`, `tableSpark`, `areaChart`, `fullBar`) and the shared frame clock
(`runFrames`, `stopFrames`). Four examples live in [`examples/draw/`](examples/draw/): a command
that appends a card, a tool whose result row animates, an entry drawn by hand on a Stage, and a
session dashboard.

## When pi updates: patches, safe mode and /tatui-status

Most of pi-tatui uses pi's public extension API. pi has no public hook for nine of the things
above, so pi-tatui patches pi's own drawing code for them: the prompt bar, queued messages,
user `!` rows, the compaction line, the hidden-thinking rows, the fullscreen hover, code panels,
code copy and the screen fx that draws `/confetti` over the whole screen.

A pi update can change that code. Each patch checks that the parts it needs are still there.
If a part is missing, or a patch throws, the patch hands its work back to pi's own drawing and
shows one notice. pi keeps running either way. `/tatui-status` shows what happened:

```text
pi-tatui patches of pi 1.8.0:
  prompt bar        held
  queued messages   held
  user bash rows    held
  compaction line   held
  thinking line     held
  fullscreen hover  held
  code panel        held
  code copy         held
  screen fx         held
tui 0.2.0: loaded
```

`held` means the patch is in place. `fell back` means pi draws that part itself, and the
reason follows. `off` means you switched the patches off.

To switch every patch off and keep the rest, start pi with `PI_TATUI_SAFE=1`:

```sh
PI_TATUI_SAFE=1 pi
```

Or set `"patches": false` in the settings file below. With the patches off, those nine parts
look as pi draws them. Tool rows, the working state, plans, git diagrams, subagents and the
other rare-state lines still draw.

## Settings

The easy way is `/tatui`. It lists each setting below with its choices. ↑↓ picks a setting and
←→ changes it. The change draws at once, on a sample row at the top and on the rows in the
transcript. Enter saves every change to `pi-tatui.json`, and Escape keeps the old values.
`patches` and `rare.retry` take effect after `/reload`. The colours and `reply.bold` take any
colour, so they stay in the file.

pi-tatui reads `~/.pi/agent/pi-tatui.json` when a session starts, so `/reload` applies an
edit. While that file does not exist, it reads `compact-tool-rows.json` from the same folder,
the name an earlier version used. Every key is optional. A wrong value keeps its default, and pi shows a warning naming
it. These are the defaults:

```json
{
  "patches": true,
  "colors": {},
  "reply": {},
  "rows": { "groupCommands": false, "running": "sweep", "output": "none", "finish": "quiet", "tail": false, "strip": false, "tests": "counts" },
  "timer": { "heat": "steps", "timeoutGauge": "cell", "timeoutNumber": "elapsed", "usualDuration": false },
  "tree": { "foldedHeader": "glyphs", "asking": "pill", "heartbeat": "none", "glyph": "wave", "foldFinished": false },
  "plan": { "progress": "pips", "header": false, "window": false, "list": "line" },
  "phase": { "style": "swap" },
  "rare": { "retry": "row" }
}
```

- `patches: false` switches the patches of pi's internals off, as `PI_TATUI_SAFE=1` does.
- `colors` maps a theme token to another token or to `"#rrggbb"`, in these rows only. For
  example, `{ "error": "#C34043" }`.
- `reply.bold` colours bold text in replies: a theme token such as `"mdLink"`, or a terminal
  palette colour from 0 to 15.
- `rows.running` is `"sweep"` (a bright band crosses the text) or `"breathe"` (the text rises
  and falls). `rows.output` is `"none"`, `"count"`, `"spark"` or `"both"`. `rows.finish` is
  `"quiet"` or `"full"`.
- `timer.heat` is `"steps"` or `"smooth"`. `timer.timeoutGauge` is `"cell"`, `"blocks"`,
  `"shade"`, `"braille"` or `"none"`. `timer.timeoutNumber` is `"elapsed"` or `"countdown"`.
- `phase.style` is `"off"`, `"swap"`, `"glyphs"` or `"rail"`. `"off"` gives pi its own spinner
  back.

## Checks

The checks live in the source repository; the npm package leaves them out. From the package
folder:

```sh
zsh tests/install/check_install.zsh
```

The check packs pi-tatui and installs it into an empty pi agent folder. tui comes from the npm
cache, or from the repository's copy, never the network. Then it runs real turns against a
model on localhost: at 80 and 44 columns, at 80 with `PI_TATUI_SAFE=1`, and at 60 after an
install without the optional tui. Every line must fit the width, the screen must hold still
when idle, Esc must stop a running command, and `/tatui-status` must report the patches and
tui as expected. `zsh tests/install/record_readme_demo.zsh` records `docs/demo.gif` the same
way.

## License

MIT. See [LICENSE](LICENSE).
