# pi-tatui

pi-tatui changes how [pi](https://pi.dev) draws a coding session. Each tool call becomes one
compact row: a small braille wave while it runs, its timer, then a ✓ or ✗ when it ends. Its
output stays one click away.

![pi-tatui in a turn: thinking, three commands running side by side, each settling with its time](docs/demo.gif)

The recording shows pi with pi-tatui and no other extension. A scripted model, not a real one,
thinks, runs three commands at once and replies. You can see "Thinking" and then "Running tools"
on the editor border, and three command rows with a wave and a timer each, which settle to ✓
with their time.

## Install

```sh
pi install npm:pi-tatui
```

Then start pi, or run `/reload` in a running session. Ask pi to run a command: it draws as one
row with a braille wave and a timer, and ends in ✓ or ✗. Run `/tatui-status`: it should list
ten patches as `held` (the thinking line as `held + public hook`) and say
`tui 0.2.0: loaded`.

To try it for one session without adding it to your settings, run `pi -e npm:pi-tatui`.

To stop using it, run `pi remove npm:pi-tatui`, then `/reload`. Your settings stay in
`~/.pi/agent/pi-tatui.json` and `pi-tatui-durations.json`; delete them if you want them gone. To
keep pi-tatui but switch off the parts that patch pi, see
[safe mode](#when-pi-updates-patches-safe-mode-and-tatui-status).

To install from a copy of the source:

```sh
cd pi-tatui
npm install --omit=dev --legacy-peer-deps   # tui 0.2.0, optional
pi install .
```

These are the npm flags pi uses for a git install: they skip development packages and ignore
peer-dependency conflicts.

## Setup and themes

Run `/tatui-setup`. It asks in five steps: a theme, how much may move, the working-agent loader
(dot-matrix `matrix` or the older `wave`, and for `matrix` a pack), which plugins stay on, then a summary. Each step redraws a small sample (a tool row, a subagent tree, the board line, a
code panel) as the cursor moves. Enter on the summary saves `~/.pi/agent/pi-tatui.json`; Escape
changes nothing. The first session after install names the command once, in a dim line.

`/tatui theme` lists the themes, and `/tatui theme <name>` switches at once. Six ship with the
package: `default`, `quiet`, `dense`, `high-contrast`, `mono` and `neon`; `quiet` and `mono` draw
waves, the others dot-matrix loaders. A theme is a JSON file
with a `name`, a `description` and any of the [settings](#settings):

```json
{
  "name": "calm",
  "description": "Breathing rows and no confetti.",
  "motion": "reduced",
  "colors": { "accent": "mdLink" },
  "rows": { "running": "breathe" },
  "plugins": { "confetti": false }
}
```

Put your own in `~/.pi/agent/tatui/themes/<name>.json`; `name` must match the file name. One
with a built-in theme's name replaces it. `"theme": "calm"` in `pi-tatui.json` picks it, and a
setting written in `pi-tatui.json` wins over the theme's. `/tatui-status` names the theme in
use, a theme it cannot find (and ignores), and any key a theme file gets wrong.

Each part of pi-tatui is a plugin you can turn off with `"plugins": { "<name>": false }`; it
goes at the next `/reload`. The plugins are `compactRows`, `subagentTree`, `board`,
`finishLine`, `planSteps`, `phaseLine`, `titleState`, `codePanel`, `promptBar`, `userBashRows`,
`thinkingLine`, `compactionLine`, `fullscreenHover`, `chatAnimations`, `overlays`, `toasts`,
`confetti` and `sessionDashboard`. `overlays` owns the screen layer every drawing over the whole screen
needs; with it off, `/confetti` lands in the chat. The ones that patch pi's internals also follow `"patches": false`. An
extension adds its own entry with `registerPlugin({ name, description })` from `pi-tatui/draw`
and reads it with `pluginEnabled(name)`.

## Requirements

- pi. pi-tatui was tested on pi 1.11.0. If a later pi changes a part pi-tatui patches, pi-tatui
  gives that part back to pi (see below).
- Node 24 or newer for the optional `tui` package. Without it, pi-tatui runs on the Node that
  pi runs on.
- A truecolor terminal. pi falls back to 256 colours in other terminals, and pi-tatui's fades
  then step between fewer shades.
- A font, or your terminal's font fallback, that draws braille characters (U+2800 to U+28FF).
  The waves are braille.

pi supplies `@earendil-works/pi-coding-agent`, `pi-tui`, `pi-ai` and `typebox`. pi-tatui uses
one optional package of its own, [tui](https://www.npmjs.com/package/tui) 0.2.0 (not pi's
`pi-tui`), to paint the waves. If `tui` is missing or fails to load, every row still draws:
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
- **Prompts.** Each prompt in the transcript gets an accent bar and shows its turn's tool calls
  and time at its right edge. `/prompt-expand` cuts long prompts to two lines, or shows them in
  full. Queued messages get the same bar, and your `!` and `!!` shell runs draw as one row each.
- **Code blocks.** Fenced code in replies draws as a tinted panel. A fullscreen copy of a panel
  row copies only the code.
- **Rare states.** Retries, model and thinking-level changes, session branches and context
  compaction each get one quiet line.
- **Animations.** pi-tatui adds a `show_animation` tool to the model's tools. The model can use
  it to draw a short card, chart or progress animation in the chat, at most 2 a turn. Each plays
  for up to 3 s, then holds still, and a tall one folds to one line 4 s later. `/replay` plays
  the newest one again. Set `"chatAnimations": false` in `pi-tatui.json` to remove the tool.
- **Scrollbar map.** In pi's fullscreen mode, the scrollbar column marks where the transcript
  holds a failed call (red), a subagent's question, a finished subagent call, a file edit, your
  messages and compactions, each in its own colour. Point at a mark for its label; click it to
  scroll there. `"plugins": { "scrollbarMap": false }` turns it off.
- **Subagents.** With [pi-durable-subagents](https://www.npmjs.com/package/pi-durable-subagents)
  installed, its workflows draw as a tree with one row per agent. Without it, nothing changes.
- **Toasts.** A small card at the top right says that a subagent call ended (with its
  `checks:` result), that one asks a question, that a workflow of several calls ended, or that
  a tool call failed after more than 10 s. Cards stack newest first, three at most, with `+N
  more` under them. Each slides in, holds 4 s (10 s for a question) and fades; click its ✕ to
  close it. They keep clear of the last column and the bottom 4 rows, where pi's editor is. The
  transcript lines stay, so without pi-tatui's screen layer (safe mode, the `overlays` plugin
  off) nothing is lost; `/tatui-status` says so on its `toasts:` line.
- **Word map.** pi-tatui knows which words on screen can take an effect, and where: tool
  names, commands, paths, exit codes and durations in tool rows and bash boxes; agent keys and
  roles, states, durations and checks in the subagent tree, the board, finish lines and toasts;
  inline code, bold text, links and headings in replies and your messages (while the code
  panel patch holds); and
  in the input box, `@file`, a leading `/command` and the words you list in `"keywords"`.
  `/tatui-words` underlines each in its kind's colour with a legend of counts on the top row;
  esc closes it. The input box is tagged where pi draws it, pi's own editor or another
  extension's; pi-tatui never sets or makes an editor, so your prompt history stays.
  `"plugins": { "wordMap": false }` turns the command and the input box's words off; an
  extension's `wordTargets()` still finds the other words.

Lines never draw wider than the terminal. In pi's regular mode, rows that have scrolled out of
view hold still, so the terminal does not redraw its scrollback.

## Commands

| Command | What it does |
| --- | --- |
| `/tool-calls` | Pick a recent tool call and open its full input and output |
| `/plan` | Switch the plan between one line and the full list of steps |
| `/prompt-expand` | Switch prompts in the transcript between full text and two lines |
| `/tatui-status` | List each patch of pi's internals as held, fell back or off, and whether tui loaded |
| `/tatui-session` | Add a dashboard of this session to the chat: context share, cost, tool calls, tools by time, context by turn, recent failures and compactions. Under matrix loaders a 4×2 loader beside its header moves while this session's subagents work |
| `/tatui-setup` | Pick a theme, motion, loaders and plugins in five steps, on a live sample; saved on Enter |
| `/tatui` | Pick settings: each one with its choices, shown at once on a sample row, saved on Enter. `/tatui theme [name]` lists or switches themes |
| `/confetti` | Throw confetti over the whole screen for 2.5 s; with the patches off, in the chat |
| `/replay` | Play the newest chat animation again; in fullscreen a click on one does the same |
| `/tatui-words` | Underline every word on screen an effect can take, by kind, with counts; esc closes it. Without a screen layer, print the counts |

## Drawing kit for extensions

This section is for people who write pi extensions; most users can skip it. Other extensions
can draw with pi-tatui through `pi-tatui/draw`:

```ts
import { chatAnimation } from "pi-tatui/draw";

chatAnimation(pi, { kind: "kpi", columns: [{ label: "Users", value: 1204 }, { label: "Churn", value: "1.2%" }] });
```

It exports `chatAnimation` and `animationView` (an animation as a transcript entry or as a tool's
result row), `validateSpec` and the 14 kinds, `Stage` (see-through layers), the timeline (`clip`,
`sequence`, `parallel`, `stagger`, `springTo`), confetti (`confettiLayers`, `fxLayer`), the
dashboard's parts (`panelFrame`, `tableSpark`, `areaChart`, `fullBar`), the shared frame clock
(`runFrames`, `stopFrames`) and `currentMotion()`, the user's `motion` setting. Under `"reduced"`
or `"off"`, draw a still frame.

`tuiWidget` keeps a widget above the editor. It draws on a `Stage` as wide as the terminal, and
runs on the frame clock only while its `draw` returns `true`:

```ts
import { tuiWidget } from "pi-tatui/draw";

const strip = tuiWidget(ctx, "my-strip", {
  rows: 1,
  data: "idle",
  draw: (stage, data, now, theme) => (stage.layer().put(1, 0, data, { fg: theme.colors.accent }), false),
});
strip.update("building"); // redraw with new data
strip.remove(); // take it away; no timer stays behind
```

`screenLayer` draws over pi's whole screen: a corner, a row, the scrollbar column or all of it,
above the transcript, the editor and the footer. Cells you leave empty show pi's screen, and
pi's own overlays stay on top unless you set `overOverlays`. Higher `z` draws on top. A still
layer draws again only after `update()`, or when what its `redrawKey()` returns changes (read on
every frame pi draws); one with `movesUntil` runs on the frame clock until
then, and under `"reduced"` or `"off"` motion it draws its frame at `movesUntil` instead. With
`onClick`, a click on a cell the layer drew goes to it and pi never sees it, unless `onClick`
returns `false`: then pi gets the press, so a drag from that cell selects text. Every other
click and key goes to pi. With `onHover`, the layer hears the pointer move onto its cells and
off them; pi hears the moves too. It also counts as off when the pane loses focus or the pointer
has not moved for 1.5 s. The layers need pi-tatui's screen fx patch (the `overlays`
plugin) and a screen (pi's RPC, JSON and print modes have none), so check
`screenLayerAvailable()` first and draw your fallback when it is false. If the patch breaks
mid-session, every layer stops and its `onStop` is called once:

```ts
import { screenLayer, screenLayerAvailable } from "pi-tatui/draw";

if (screenLayerAvailable({ clicks: true })) {
  const badge = screenLayer({
    anchor: { at: "top-right", columns: 10, rows: 1, inset: { y: 1 } },
    draw: (stage, now, theme) => stage.layer().put(0, 0, " saved  ✕ ", { fg: theme.colors.text, bg: theme.colors.selectedBg }),
    onClick: ({ x }) => x === 8 && badge.remove(),
  });
} else ctx.ui.notify("saved", "info");
```

`toast({ title, text, tone })` puts a card in pi-tatui's toast stack, with the same slide, hold,
fade and ✕ as its own; `tone` is `"info"`, `"success"`, `"warning"` or `"error"`. It returns
`false` when no screen layer can draw it: show your own notice then. The `toasts` plugin switch
covers pi-tatui's events only, not yours.

`registerToolRow` draws the compact row of your own tool. It applies to the tools pi-tatui
draws as compact rows: bash, read, edit, write, grep, find, ls, the `lsp_` tools and
`web_explore`. The drawer gets the call (`toolName`, `args`, `status`, `durationMs`, `result`),
the width and the theme, and returns one line. pi-tatui keeps the scrollbar's cell out of the
width and cuts a longer line. It draws its own row when the drawer returns `undefined` or
throws, when the call waits for approval, and for a row of several calls:

```ts
import { registerToolRow } from "pi-tatui/draw";

const remove = registerToolRow("web_explore", (call, width, theme) =>
  ` ${theme.fg(call.status === "failed" ? "error" : "accent", "◆")} web ${String(call.args.query)}`,
);
remove(); // pi-tatui draws its own row again
```

`wordTargets(filter?)` returns the tagged words on pi's full screen now, each
`{ kind, text, row, col, width, source, meta? }` in screen cells, its text exactly what those
cells show; `filter` is a kind, a list of kinds or a test. `kind` is one of `WORD_KINDS`: path,
command, tool, exitCode, duration, agent, state, checks, code, bold, link, heading, keyword.
Off the full screen it is empty and `wordMapUnavailable()` says why. A view of yours tags its own
words with `tagWords(view, source, (lines) => hints)`: each hint names a kind, a text and the
view's row, and pi-tatui finds the column only when someone asks:

```ts
import { wordTargets } from "pi-tatui/draw";

for (const { text, row, col } of wordTargets(["path", "code"])) console.log(text, row, col);
```

Six examples live in [`examples/draw/`](examples/draw/) in the source repository, not in the
npm package: a command that appends a card, a tool whose result row animates, an entry drawn by
hand on a Stage, a session dashboard, a context meter above the editor, and a note that slides
into the screen's corner and closes on a click.

## When pi updates: patches, safe mode and /tatui-status

Most of pi-tatui uses pi's public extension API. For ten of the things above, pi has no
extension hook, or covers only part of the job. For those, pi-tatui wraps one of pi's drawing
methods while pi runs; it does not edit pi's files. The ten are:

- the prompt bar, queued messages and your `!` rows;
- the compaction line, and the colour of bold text in replies (the thinking line);
- the fullscreen hover (the highlight under the mouse);
- code panels, and code copy (a copied panel row holds only the code);
- the screen fx (screen layers: `/confetti`, the scrollbar map and `screenLayer` drawing over the
  whole screen, and clicks on them);
- the terminal title (it sees each title written, so the run-state mark goes back on after pi
  writes its own and stays off a title another extension set).

A pi update can change those methods. At start-up each wrapper checks that the method and the
parts it reads are still there; if not, it stays off. If a wrapper fails later, pi's own drawing
takes over. Either way you see one notice. pi keeps running either way. `/tatui-status` shows what
happened:

```text
pi-tatui patches of pi 1.11.0:
  prompt bar        held
  queued messages   held
  user bash rows    held
  compaction line   held
  thinking line     held + public hook
  fullscreen hover  held
  code panel        held
  code copy         held
  screen fx         held
  terminal title    held
tui 0.2.0: loaded
```

`held` means the patch is in place. `fell back` means pi draws that part itself, and the
reason follows. `off` means you switched the patches off. `not loaded` means that part of
pi-tatui has not started in this session. `+ public hook` means pi now has an extension API
for part of that job, and pi-tatui uses it; the patch does the rest. On pi 1.5.0 and newer,
pi-tatui hides hidden-thinking rows through `ctx.ui.setHiddenThinkingLabel("")`, and the patch
only colours bold text. `docs/pi-hooks-audit.md` lists each patch and the API that could
replace it.

To switch every patch off and keep the rest, start pi with `PI_TATUI_SAFE=1`:

```sh
PI_TATUI_SAFE=1 pi
```

Or set `"patches": false` in the settings file below. With the patches off, those ten parts
look as pi draws them; the title's mark then shows from the first turn. Tool rows, the working state, plans, git diagrams, subagents and the
other rare-state lines still draw.

## Settings

The easy way is `/tatui`. It lists each setting below with its choices. ↑↓ picks a setting and
←→ changes it. The change draws at once, on a sample row at the top and on the rows in the
transcript. Enter saves every change to `pi-tatui.json`, and Escape keeps the old values.
`patches` and `rare.retry` take effect after `/reload`. The colours and `reply.bold` take any
colour, so they stay in the file.

The first line of `/tatui` picks a preset. `Default` puts every setting back to its default.
`Quiet` sets `motion` to `"reduced"` and hides the gauges. `Dense` puts more on each row. A
preset leaves `patches` alone.

pi-tatui reads `~/.pi/agent/pi-tatui.json` when a session starts, so `/reload` applies an
edit. Every key is optional. A wrong value keeps its default, and pi shows a warning naming it.
`pi-tatui-durations.json` in the same folder holds how long each command took before; pi-tatui
writes it, and you can leave it alone.

The package ships `pi-tatui.schema.json`. Name it in `$schema`, as below, and an editor that
reads JSON schemas completes the keys and flags a wrong value. The path is relative to
`~/.pi/agent`, where `pi install npm:pi-tatui` puts the package. `/tatui-status` ends with a
`settings:` line that names each unknown key and wrong value in the file. These are the
defaults:

```json
{
  "$schema": "./npm/node_modules/pi-tatui/pi-tatui.schema.json",
  "patches": true,
  "chatAnimations": true,
  "motion": "full",
  "holdWhenHidden": true,
  "loaders": "matrix",
  "loaderPack": "semantic",
  "colors": {},
  "reply": {},
  "rows": { "groupCommands": false, "running": "sweep", "output": "none", "finish": "quiet", "tail": false, "strip": false, "tests": "counts" },
  "timer": { "heat": "steps", "timeoutGauge": "cell", "timeoutNumber": "elapsed", "usualDuration": false },
  "tree": { "foldedHeader": "glyphs", "asking": "pill", "heartbeat": "none", "glyph": "wave", "foldFinished": false },
  "plan": { "progress": "pips", "header": false, "window": false, "list": "line" },
  "phase": { "style": "swap" },
  "rare": { "retry": "row" },
  "toasts": { "callFinished": true, "question": true, "workflowEnded": true, "toolFailed": true }
}
```

- `patches: false` switches the patches of pi's internals off, as `PI_TATUI_SAFE=1` does.
- `motion` is `"full"`, `"reduced"` (no sweeps or waves; the clock ticks once a second) or
  `"off"` (nothing moves). Under both, a finished row lands at once.
- `holdWhenHidden: true` slows the clock when the terminal loses focus: timers and spinners step
  once a second, and nothing glides. In Rex or tmux an unfocused pane is often still on screen, so
  nothing freezes. While a pi overlay covers the whole transcript, the clock stops, and only
  toasts and other layers above the overlay move. The next frame after either shows the true
  time. It needs pi's full screen and the patches; `/tatui-status` shows the clock's state.
- `loaders` is `"matrix"` (a working agent, the board and a running row draw a braille dot-matrix
  loader picked by what the agent or the call does, and an agent's opened panel draws it at 4×2) or `"wave"` (the braille waves).
- `loaderPack` says which loaders `matrix` draws: `"semantic"` (one for each job: reading,
  editing, tests, git), `"generative"` (only the seeded fields, one per agent or call by its key,
  whatever it does) or `"calm"` (the three slowest fields, at half speed). The `neon` theme
  takes `generative`.
- `colors` maps a theme token to another token or to `"#rrggbb"`, wherever pi-tatui draws.
  For example, `{ "error": "#C34043" }`. Under the name of one part, a map applies in that part
  alone, over the top-level one: `waves` (every braille wave; running rows draw in `accent`),
  `tree` (the subagent tree), `board` (the live workflows above the editor), `finishLine` (the
  line a subagent leaves when it ends) and `phase` (the phase line and the editor border's
  status). For example, `{ "waves": { "accent": "#7E9CD8" }, "tree": { "success": "#98BB6C" } }`.
  A token you leave out keeps pi's theme colour.
- `reply.bold` colours bold text in replies: a theme token such as `"mdLink"`, or a terminal
  palette colour from 0 to 15.
- `rows.running` is `"sweep"` (a bright band crosses the text) or `"breathe"` (the text rises
  and falls). `rows.output` is `"none"`, `"count"`, `"spark"` or `"both"`. `rows.finish` is
  `"quiet"` or `"full"`.
- `timer.heat` is `"steps"` or `"smooth"`. `timer.timeoutGauge` is `"cell"`, `"blocks"`,
  `"shade"`, `"braille"` or `"none"`. `timer.timeoutNumber` is `"elapsed"` or `"countdown"`.
- `phase.style` is `"off"` or `"swap"`. `"off"` gives pi its own spinner back.
- `toasts` turns each toast event off with `false`; `"plugins": { "toasts": false }` turns them
  all off.
- `keywords` lists words the word map tags in the input box where they stand alone, such as
  `["deploy", "TODO"]`. Read at session start.

## Checks

For contributors. The checks live in the source repository; the npm package leaves them out.
They need pi installed, and run against the newest release under `~/.pi/agent/install/releases`.
From a clone:

Agents changing how pi-tatui draws: read `skills/pi-tatui-ui/SKILL.md` first. It ships with the
package, so pi offers it as a skill, and it ties each rule to the check that enforces it.

```sh
npm install
npm test                              # unit tests, typecheck and the view harnesses
zsh tests/install/check_install.zsh   # a stranger's install on stock pi
```

The install check packs pi-tatui and installs it into an empty pi agent folder. tui comes from the npm
cache, or from the repository's copy, never the network. Then it runs real turns against a
model on localhost: at 80 and 44 columns, at 80 with `PI_TATUI_SAFE=1`, and at 60 after an
install without the optional tui. Every line must fit the width, the screen must hold still
when idle, Esc must stop a running command, and `/tatui-status` must report the patches and
tui as expected. `zsh tests/install/record_readme_demo.zsh` records `docs/demo.gif` the same
way.

## License

MIT. See [LICENSE](LICENSE).
