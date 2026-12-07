# pi-tatui

pi-tatui changes how [pi](https://pi.dev) draws a coding session. Each tool call becomes one
compact row: a small braille wave while it runs, its timer, then a ✓ or ✗ when it ends. Its
output stays one click away.

![pi-tatui in a turn: thinking, three commands running side by side, each settling with its time](docs/demo.gif)

The recording is stock pi with pi-tatui and nothing else: no pi-spark and no other package. The
model is a stand-in that thinks, runs three commands at once and replies.

## What it draws

- **Tool rows.** Each call is one line: the verb, the command or path, and a timer that warms up
  after 10 s and again after 30 s. When the call ends, its glyph settles to ✓ or ✗. Click a row
  to list its calls; click a call to open its input and output under it. `/tool-calls` opens the
  same view from the keyboard. Ctrl+O still switches to pi's full output.
- **Git commands.** A push, pull, branch, merge or rebase draws a small diagram of what moved.
- **The working state.** Thinking, Writing and Running tools show on pi's editor border with
  a wave and a timer, in place of pi's spinner. A turn you stop shows `■ Stopped by user` and how
  long it ran.
- **Plans.** The `update_plan` tool's steps go above the editor. `/plan` switches between one
  line and the full list.
- **Prompts.** Your prompts in the transcript are clamped to two lines. `/prompt-expand` shows
  them in full.
- **Rare states.** Retries, model and thinking-level changes, session branches and context
  compaction each get one quiet line.
- **Subagents.** With [pi-durable-subagents](https://www.npmjs.com/package/pi-durable-subagents)
  installed, its workflows draw as a tree with one row per agent. Without it, nothing changes.

Lines never draw wider than the terminal. Outside pi's fullscreen mode, rows that have scrolled
out of view hold still, so the terminal does not redraw its scrollback.

## Install

pi-tatui is not on npm yet. To install it from a copy of this folder:

```sh
cd pi-tatui
npm install --omit=dev --legacy-peer-deps   # tui 0.2.0, optional
pi install .
```

These are the npm arguments pi itself uses when it installs a package from git.

pi supplies `@earendil-works/pi-coding-agent`, `pi-tui`, `pi-ai` and `typebox`. pi-tatui was
tested on pi 1.8.0.

pi-tatui paints its rows through [tui](https://www.npmjs.com/package/tui) once tui has loaded.
tui is an optional dependency. If it is missing or fails to load, every row still draws:
pi-tatui draws the same glyphs itself, in pi's own styles. `/tatui-status` says which.

## Settings

pi-tatui reads `~/.pi/agent/compact-tool-rows.json` when a session starts, so `/reload` applies
an edit. Every key is optional. A wrong value keeps its default, and pi shows a warning naming
it. These are the defaults:

```json
{
  "colors": {},
  "rows": { "groupCommands": false, "running": "sweep", "output": "none", "finish": "quiet", "tail": false, "strip": false, "tests": "counts" },
  "timer": { "heat": "steps", "timeoutGauge": "cell", "timeoutNumber": "elapsed", "usualDuration": false },
  "tree": { "foldedHeader": "glyphs", "asking": "pill", "heartbeat": "none", "glyph": "wave", "foldFinished": false },
  "plan": { "progress": "pips", "header": false, "window": false, "list": "line" },
  "phase": { "style": "swap" },
  "rare": { "retry": "row" }
}
```

- `colors` maps a theme token to another token or to `"#rrggbb"`, in these rows only. For
  example, `{ "error": "#C34043" }`.
- `rows.running` is `"sweep"` (a bright band crosses the text) or `"breathe"` (the text rises
  and falls). `rows.output` is `"none"`, `"count"`, `"spark"` or `"both"`. `rows.finish` is
  `"quiet"` or `"full"`.
- `timer.heat` is `"steps"` or `"smooth"`. `timer.timeoutGauge` is `"cell"`, `"blocks"`,
  `"shade"`, `"braille"` or `"none"`. `timer.timeoutNumber` is `"elapsed"` or `"countdown"`.
- `phase.style` is `"off"`, `"swap"`, `"glyphs"` or `"rail"`. `"off"` gives pi its own spinner
  back.

## Checks

From this folder:

```sh
zsh tests/install/check_install.zsh
```

The check packs pi-tatui and installs it into an empty pi agent folder. tui comes from the npm
cache, or from this repo's copy, never the network. Then it runs real turns against a model on
localhost: at 80 and 44 columns, at 80 with `PI_TATUI_SAFE=1`, and at 60 after an install
without the optional tui. Every line must fit the width, the screen must hold still when idle,
Esc must stop a running command, and `/tatui-status` must report the patches and tui as
expected. `zsh tests/install/record_readme_demo.zsh` records
`docs/demo.gif` the same way.

## License

MIT. See [LICENSE](LICENSE).
