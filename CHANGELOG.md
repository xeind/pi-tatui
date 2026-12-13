# Changelog

## 0.1.0 - 2026-12-08

The first release. Tested on pi 1.10.0.

- Tool calls draw as compact rows: a braille wave and a timer while a call runs, then ✓ or ✗
  and its time. In fullscreen mode a click opens a call's input and output; `/tool-calls` does
  the same from the keyboard.
- Push, pull, branch, merge and rebase draw a small diagram of what moved.
- Thinking, Writing and Running tools show on pi's editor border, with a wave and a timer. A
  stopped turn shows `■ Stopped by user` and how long it ran.
- The `update_plan` tool's steps draw above the editor; `/plan` switches between one line and
  the full list.
- Prompts get an accent bar, a two-line clamp (`/prompt-expand` shows them in full) and their
  turn's tool calls and time. Queued messages get the same bar, and `!` and `!!` shell runs draw
  as one row each.
- Fenced code in replies draws as a tinted panel, and a fullscreen copy of it copies only the
  code.
- Retries, model and thinking-level changes, session branches and context compaction each get
  one line.
- With pi-durable-subagents installed, its workflows draw as a tree with one row per agent.
- Nine features patch pi's internals. Each checks its target and hands its work back to pi
  with one notice if pi has changed. `PI_TATUI_SAFE=1`, or `"patches": false` in
  `pi-tatui.json`, switches them all off. `/tatui-status` lists each as held, fell back
  or off, and says whether tui loaded.
- tui 0.2.0 is optional. Without it, every row still draws.
- `/tatui` picks settings: each one with its choices, shown at once on a sample row and in the
  transcript; Enter saves to `pi-tatui.json`, Escape keeps the old values.
- Settings live in `~/.pi/agent/pi-tatui.json`, and each command's usual duration in
  `pi-tatui-durations.json`. While those files do not exist, the older names
  `compact-tool-rows.json` and `compact-tool-rows-durations.json` are read instead.
- The model can draw a short animation in the chat with the `show_animation` tool, at most 2 a
  turn: progress, flow, wave, steps, git, meter, sparkline, tests, diff, agents, the cards kpi,
  segments and card, and a dashboard of figures, a bar, a ranked table and a chart, with its
  panels side by side from 90 columns. Each plays for up to 3 seconds, then holds still; a
  reopened session draws it at rest. `"chatAnimations": false` in `pi-tatui.json` removes the tool.
- An animation over 3 rows folds to one summary line 4 s after it plays; Ctrl+O shows it in
  full. `/replay` plays the newest one again, and in fullscreen a click unfolds or replays one.
- `/confetti` throws confetti over the whole screen for 2.5 s, from both bottom corners and the
  middle, with the chat showing through; with the patches off it plays in the chat instead.
  A card or a dashboard takes `celebrate: true` for confetti over it, which the model may set only
  when the user asks to celebrate or a goal they set is met.
- Other extensions can draw with `pi-tatui/draw`: chat animations, see-through layers, a
  timeline, confetti, the dashboard's parts and the shared frame clock. `examples/draw/` has
  four examples.
