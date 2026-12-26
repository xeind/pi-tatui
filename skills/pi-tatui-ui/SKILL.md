---
name: pi-tatui-ui
description: Fix or build what pi-tatui draws in pi's terminal UI (tool rows, bash boxes, the subagent tree, board and finish line, plan steps, phase line, markers, prompt bar, code panels, chat animations, widgets, /tatui) without a human pointing at each fault. Use when a pi-tatui view is cut off, too wide, hidden under the scrollbar, shows a broken style code, animates when it should be still, or when you add a new view and need a check for it.
---

# pi-tatui UI

pi-tatui is the engine pi draws its session with. Every rule below has a check in
`tests/harness/` that fails when the rule breaks. Find the check first, make it fail, fix the code,
make it pass. Paths are from the repository root. Run each harness from `tests/harness`:

```sh
cd tests/harness && node --import ./register.mjs <check>.ts
```

`register.mjs` points pi at a fixture agent folder and resolves pi's packages from the newest
release under `~/.pi/agent/install/releases` (`check_pi_release.ts`). A check prints one `ok · …`
line and exits 0, or fails with exit 1: some print `FAIL …` lines, others throw an
`AssertionError` with the expected and actual row. Read the exit code, not the last line: piped to
`tail` the exit is `tail`'s. `npm test` runs `tests/run_checks.zsh`: every unit test, the
typecheck and every check, four at a time (`CHECK_WORKERS` changes that). A failed check prints
`FAIL · exit <code> · <command>` and all its output; the others still run. It needs a git checkout:
`check_phase_text.ts` runs `git ls-tree`.

## House rules

Each rule is quoted from the check that enforces it. No rule here lacks a check.

| Rule (as the check states it) | Check |
| --- | --- |
| "every line a row draws fits its width, also where the layout skips truncateToWidth, and no style code is broken into visible text" (widths 8-160, settings `default` and `sweep`) | `check_row_widths.ts`, `check_row_widths.ts sweep` |
| A hovered line is on selectedBg in every cell, animated ones too: "all … cells on the hover tint or their own background". Tint a line with `withRowBackground` (drawing.ts), never `theme.bg` over styled text | `check_hover_bg.ts` |
| /tui-meters over a 40 s loop (24,480 renders): "Exits 1 if a line is wider than its width, leaves part of a style code, or shows one as text" | `tui-bridge/tests/print_meters.ts` (run from `tui-bridge/`) |
| "every transcript entry and message this repository draws keeps the last cell of its width blank. Pi's full screen draws the transcript scrollbar over that cell" | `check_scrollbar_cell.ts` |
| "the transcript rows check_scrollbar_cell.ts does not reach keep the last cell of their width blank": tool rows with their own frame and pi components pi-tatui wraps | `check_scrollbar_tool_rows.ts` |
| "On pi's full screen, with the transcript scrollbar showing, no finish line reaches the scrollbar column at any width from 8 to 160" | `check_finish_lines.ts` (step 8b) |
| "the rows of an opened group of running commands hold no broken style code" | `check_open_group_codes.ts` |
| "owners on the clock draw in the same tick, and the clock stops when the last one is done"; "two copies of the module share one clock" | `tui-bridge/tests/frame-clock.test.ts` |
| Motion nobody sees: "an overlay over the whole transcript, then a focus out (CSI O), gives 0 frames to an owner on the clock and no clock timer at all; toasts … still move"; "focus lost alone slows the clock". Layers above pi's overlays run with `runFrames(owner, frame, { whileHeld: true })` | `check_motion_hold.ts` |
| Idle is 0 frames: "once eased it holds still with 0 frame owners and the clock stopped"; "Once nothing is live it is removed, the tree leaves the frame clock … and nothing asks pi for a render"; "the shared frame clock runs for it only while it plays" | `check_tui_widget.ts`, `check_subagent_board.ts`, `check_chat_animations.ts`, `check_finish_lines.ts` ("idle leaves no frame owner") |
| "The timer is one colour, and it holds still between changes: a tick changes digits, never colour" | `check_timer_counts.ts` |
| Theme tokens only: "every colour drawn must be one of the theme's own" (pi's `system` theme, palette indices) | `simulate_palette_theme.ts` |
| "every theme token at rest draws as theme.fg draws it, in every built-in theme and colour mode" | `tui-bridge/tests/widget.test.ts` |
| Chat animations: "The theme tokens an animation may be coloured with: nothing else carries colour" (`chat-animation/spec.ts`); "a refused spec returns one sentence per bad field" | `check_chat_animation_tool.ts` |
| A view that draws words tags them: "each tag wordTargets() gives has its text in the screen cells at its row and column, and no tag reaches the scrollbar column" (widths 8-160) | `check_word_tags.ts` |
| "every row ends with its colours and bold reset, in truecolor and in 256-colour mode"; "a wide glyph half covered by a higher layer turns into a space, never half a glyph" | `check_stage_compositor.ts` |

What these mean when you write code:

- A renderer gets `width` from pi. It draws in `width - 1`. Every renderer in the repo that does this
  has the comment `// The last cell stays blank: pi's full screen draws its scrollbar there.`
- Cut text with pi-tui's `truncateToWidth` and measure with `visibleWidth`. Never cut a string that
  already holds style codes one character at a time: that printed a visible `[0m` (2026-12-05).
- Colour only through `theme.fg(token, text)`, `theme.bg` and `theme.bold`, or through the gradients
  in `compact-tool-rows/drawing.ts`, which are set "as theme tokens and limits, never as colours".
- Animate only through the shared clock in `tui-bridge/frame-clock.ts`: `runFrames(owner, frame)`
  while it moves, `stopFrames(owner)` (or return `false` from the frame) once it is still. No
  `setInterval` of your own. In regular mode, `historyIsStill()` and `scrolledAway(firstLine)` say
  a view above the window must not change.

## The fix loop

1. **Reproduce at the reported width.** Find the view in the map below and run its check. A width
   check loops 8 to 160 and stops or reports at the first width that fails, which is often
   narrower than the reported one (a finish line at full width fails at 8 as well as at 44). Where
   a check has a print mode, read the rows themselves:
   - `PRINT_WIDTH=44 node --import ./register.mjs check_row_widths.ts` (tool rows, styles stripped)
   - `check_box_exit_status.ts print`, `check_panel_note.ts print`, `check_printed_file_colours.ts print`
   - `--print` on `check_plan_rows.ts`, `check_phase_text.ts`, `check_failure_arrival.ts`,
     `check_line_count_ease.ts`, `check_stagger_settle.ts`, `check_breathing_waves.ts`
   - `simulate_code_panel.ts 44`, `print_git_push.ts 44`, `print_gallery.ts 44 80`
   If the check passes but the user sees the fault, the check does not cover that case. Add the case
   to the check first (see "Add a check") and watch it fail.
2. **Read the rows.** Compare the drawn row with the rule. Count cells with `visibleWidth`, not
   string length. Find the first wrong decision in the code: the width a function lays out in, the
   cutoff it compares against, the place a style code is cut.
3. **Change the code** at that decision. Touch the renderer, not the check. Never loosen a check
   to make it pass.
4. **Rerun the named check.** It must go from fail to pass.
5. **Run `npm test`.** Fixing one width often moves a cutoff another check asserts.
6. **Look at it live** in a real pi pane. Use a fork so you never write to a session someone else
   has open:

   ```sh
   rex split --split=right -- pi --fork <session id or path>
   rex capture -b <block> --trim          # text; --format=html or vt keeps colour
   ```

   Sessions live in `~/.pi/agent/sessions/<cwd as a path>/`. A forked session draws its old entries
   (finish lines, markers, animations) with no model call. Resize the pane to the reported width
   before you capture. The user's pi loads pi-tatui from the path in `~/.pi/agent/settings.json`
   `packages`; code in another checkout is not what that pane runs. To run a worktree's code, start
   pi with `-ne` and one `-e <worktree>/<file>` for each file in `package.json` `pi.extensions`.
   `-ne` also drops the user's other extensions (inferred from pi 1.10.0's `resource-loader.js`).

## Map: what is on screen, where it is drawn, what checks it

| On screen | Source | Checks |
| --- | --- | --- |
| Compact tool row (read, edit, grep, bash; groups of commands) | `compact-tool-rows/index.ts` (`CallView`, `render(fullWidth)`), `drawing.ts`, `format.ts`, `command-format.ts`, `live-format.ts` | `check_row_widths.ts`, `check_scrollbar_tool_rows.ts`, `check_open_group_codes.ts`, `check_live_tail.ts`, `check_running_text_change.ts`, `check_stagger_settle.ts`, `check_timer_counts.ts`, `check_repeated_failure_count.ts`, `check_expand_toggle_rows.ts` |
| Bash box (opened row, borders, panel note) | `index.ts`, `drawing.ts`, `box-format.ts`, `shell-format.ts` | `check_box_exit_status.ts`, `check_panel_note.ts`, `check_printed_file_colours.ts`, `check_live_tail.ts box` |
| Git push/pull/merge wire | `git-diagram.ts`, `git-diagram-format.ts` | `check_git_dots.ts`, `check_git_tip_ink.ts` |
| Subagent tree (tool row of a subagents call) | `subagent-tree.ts` (`render(fullWidth)`), `subagent-format.ts` | `simulate_tree_sessions.ts`, `check_call_key_names.ts`, `check_thinking_action.ts`, `check_finished_tree_cache.ts`, `check_scrollbar_tool_rows.ts` |
| Board above the editor | `subagent-board.ts`, shown by `subagent-tree.ts` (`setWidget`) | `check_subagent_board.ts` |
| Dot-matrix loaders (`"loaders": "matrix"`): an agent's marker column, the board's glyph, a running row's glyph | `matrix-loaders.ts` (`loaderText`), `matrix-loader-format.ts` (loaders, which one an action takes) | `check_matrix_loaders.ts`, `tests/matrix-loader-format.test.ts` |
| Finish line (`✓ key  agent  done 4m 10s · …`) | `subagent-finish.ts` (`finishLine`), renderer registered in `subagent-tree.ts` | `check_finish_lines.ts` |
| Plan steps (checklist above the editor, plan call row) | `plan-steps.ts`, `plan-format.ts` | `check_plan_rows.ts`, `check_scrollbar_tool_rows.ts` |
| Phase line and editor-border status | `phase-line.ts`, `phase-format.ts`, `state-waves.ts` | `check_phase_text.ts`, `check_wave_colours.ts` |
| Waves (running rows, agent rails, thinking) | `breathing-waves.ts`, `wave-format.ts`, `wave-colour.ts` | `check_breathing_waves.ts`, `check_wave_colours.ts` |
| Markers: model divider, branch marker, compaction failed, compaction line, overflow row | `rare-states.ts`, `compact-tool-rows/rare-format.ts` | `check_rare_markers.ts`, `check_scrollbar_cell.ts`, `check_overflow_notice.ts`, `check_compaction_click.ts`, `check_render_wrapping.ts` |
| Workflow summary message and question card | `workflow-summary.ts`, `workflow-summary-format.ts` | `check_scrollbar_cell.ts` |
| Prompt bar, turn summary, user `!` runs | `user-message-bar.ts`, `turn-summary-format.ts`, `user-bash-rows.ts` | `check_turn_summary.ts`, `check_user_bash_rows.ts`, `check_scrollbar_tool_rows.ts`, `check_render_wrapping.ts` |
| Code panel and quote edge | `code-panel.ts`, `code-panel-format.ts` (patch of pi's `Markdown.renderToken`) | `simulate_code_panel.ts`, `check_code_panel_system.ts`, `check_quote_edge.ts`, `check_scrollbar_tool_rows.ts` |
| Hidden thinking (pi's `ui.setHiddenThinkingLabel("")`, the patch on older pi), bold text in replies | `thinking-line.ts`, `emphasis-format.ts` | `check_thinking_hook.ts`, `check_scrollbar_tool_rows.ts`, `simulate_palette_theme.ts` |
| Chat animations (entries, `show_animation` row, fold, replay) | `chat-animation/entry.ts`, `tool.ts`, `spec.ts`, `cards.ts`, `dashboard.ts`, `stage.ts`, `timeline.ts` | `check_chat_animations.ts`, `check_chat_animation_tool.ts`, `check_compact_replay.ts`, `check_dashboard.ts`, `check_dashboard_select.ts`, `check_stage_compositor.ts`, `check_scrollbar_cell.ts` |
| Confetti | `chat-animation/particles.ts`, `screen-fx.ts`, `entry.ts` | `check_confetti.ts`, `check_screen_fx.ts` |
| Screen layers (`screenLayer`: cells over the whole screen, corners, the scrollbar column; clicks on them) | `chat-animation/screen-layer.ts` (API, anchors, frame clock), `screen-fx.ts` (the patch: stamping, overlays, click routing, copy from pi's own rows) | `check_screen_layer.ts`, `check_draw_sdk.ts` (corner-note example), `check_copy_under_layers.ts` |
| Toasts (cards at the top right on the screen layer; `toast()` in `pi-tatui/draw`) | `toasts.ts` (stack, layer, events), `toast-format.ts` (texts, timing), raised from `subagent-tree.ts` (`refresh`) | `check_toasts.ts`, `check_toasts.ts plugins` |
| Word map (`wordTargets()` in `pi-tatui/draw`: the words a view tags as it draws, placed in screen cells) and `/tatui-words` (marks and legend on the screen layer) | `word-tags.ts` (registry, `tagWords`, placing through pi's layout), `word-tags-format.ts` (shapes, `findHints`), `word-hints.ts` (what the subagent views, replies and the input box tag), `word-map.ts` (screen, input box keywords), `word-inspector.ts`; hooks in `index.ts`, `subagent-tree.ts`, `toasts.ts`, `code-panel.ts` | `check_word_tags.ts`, `check_word_tags.ts patch-off`, `tests/word-tags-format.test.ts` |
| Scrollbar map (marks in pi's scrollbar column, their hover label, click to scroll) | `scrollbar-map.ts` (reads pi's viewport, tags: `markComponent`), `scrollbar-map-format.ts` (positions, merge, thumb) | `check_scrollbar_map.ts`, `tests/scrollbar-map-format.test.ts` |
| `/tatui-session` dashboard, row selection by click and ↑ ↓ | `chat-animation/session.ts`, `dashboard.ts` (`tableRowAt`, `selectTableRow`), `entry.ts` | `check_session_dashboard.ts`, `check_dashboard_select.ts` |
| Widgets (`tuiWidget`, `pi-tatui/draw`) | `chat-animation/tui-widget.ts`, `tui-bridge/widget.ts`, `draw.ts` | `check_tui_widget.ts`, `check_draw_sdk.ts`, `check_external_import.ts`, `check_debug_marks.ts`, `tui-bridge/tests/widget.test.ts` |
| `/tatui` settings picker | `settings-picker.ts`, `settings-picker-format.ts` | `check_settings_picker.ts` |
| `/tatui-setup` wizard and its sample transcript, first-run hint | `setup-wizard.ts`, `setup-wizard-format.ts` | `check_setup_wizard.ts` (`print` shows each step at 100 and 44), `check_first_run_hint.ts` |
| Themes (`themes/`, `/tatui theme`) and plugins (`"plugins"`) | `themes.ts`, `theme-format.ts`, `plugins.ts`, `plugin-format.ts` | `check_themes.ts`, `check_plugins.ts`, `check_subagent_board.ts plugin-off`, `check_finish_lines.ts plugin-off` |
| Patches of pi internals, the public hooks that replace them (`docs/pi-hooks-audit.md`), `/tatui-status` | `pi-patches.ts` | `check_patch_guards.ts`, `check_status_registry.ts`, `check_thinking_hook.ts` |

`rare-states.ts`, `user-message-bar.ts` and `draw.ts` are at the repository root; `tui-bridge/`
paths are as written; every other file is in `compact-tool-rows/`. Pure layout decisions live in
`*-format.ts` files with unit tests in `tests/*.test.ts`.

## Add a check for a new view

Copy `tests/harness/check_scrollbar_cell.ts`. It mounts views the way pi does and is the template
for any view in the transcript:

1. Fake only what the view calls on `pi` (`on`, `registerEntryRenderer`, …) and set `Date.now` to
   a fixed clock. Load pi's theme from `PI_THEME` and pi's own components from `PI_MODULES`
   (`./pi-release.mjs`), never from a pinned release path.
2. Build each case as pi builds it (`CustomEntryComponent`, `CustomMessageComponent`, or pi's
   `ToolExecutionComponent` as in `check_scrollbar_tool_rows.ts`). Include a long case and a short
   one; wide glyphs (日本語, emoji) where text comes from the user.
3. Mount them in pi's chat viewport: `createChatViewport({ document, ...dock, scrollbar: "auto" })`
   in a `TuiAltScreen`, 100 filler rows above, `viewport.transcript.setScrollbarActive(true)`.
4. Loop widths 8 to 160. Compare what the view drew (`render(width)`, styles stripped) with what
   the screen shows (`getScreenLines()`): each row ends with the scrollbar glyph `/[│┃█]$/`, and
   without it equals the drawn row.
5. Collect failures per case; print `FAIL <case>: <n> rows, first at <width>: …` and exit 1, or one
   `ok · <count> rows …, widths 8-160, …` line and exit 0.
6. Add width and style-code checks where they apply (`visibleWidth(line) <= width`; no `\x1b` left
   after stripping `\x1b\[[0-9;:]*m` and OSC 8 links). An animated view also checks that it holds
   still at rest with no frame owner (see `check_tui_widget.ts`).
7. Prove it: break the view on purpose, see the check fail, put it back.
8. Add `check_<view>.ts` to `harnesses` in `tests/run_checks.zsh`, or to `frame_cost_harnesses` if
   a busy machine can break its frame-cost limit: those run alone.

## Known traps

- **Full width in, `width - 1` out.** pi passes the full pane width. pi's full screen paints the
  scrollbar over the last cell, so a row exactly `width` wide loses its last character
  (seen live at 46 columns: `… · 1 cal│`). The fix is `const width = fullWidth - 1;` at the top of
  `render` or the line function, not a `truncateToWidth` at the call site.
- **Cutoffs move with it.** A threshold compared against the inner width now switches one pane
  column later. 73d8804 lowered the tree's `NARROW_WIDTH` from 64 to 63 so it still switches at 64
  pane columns, and moved the tail case in `check_live_tail.ts` to 41. When you change a width,
  check every constant compared against it and every check that names a column.
- **A check that renders `render(width)` alone cannot see the scrollbar.** Only the viewport mount
  (steps 3-4 above) shows that cell. A view outside both scrollbar checks is unchecked.
- **The "auto" scrollbar needs content first.** `setScrollbarActive(true)` before the transcript is
  taller than the viewport shows no scrollbar, and every row then fails the scrollbar check. Add the
  views, `draw()`, then activate it.
- **Clicks and keys in a check.** Feed SGR pairs to the screen (`\x1b[<0;X;YM` then `...m`, 1-based)
  through `handleTerminalInput` so pi's own routing runs; `check_dashboard_select.ts` does this. A
  view that returns `{ focus: true }` gets every key until it calls `setFocus` back: hand the key on.
- **A `ctx.ui.custom` view shares the rows with pi's footer.** Budget its height from
  `tui.terminal.rows` minus what pi keeps below it, or pi cuts the last lines: at 24 rows a
  23-line /tatui-setup lost its hint line (2026-12-20). `check_setup_wizard.ts` asserts the 24-row case.
- **Raw tabs.** pi-tui measures a tab as 3 cells; a terminal moves to the next tab stop. Expand
  tabs before drawing (`check_row_widths.ts` counts them).
- **Workers run no git.** Subagents on the Claude Code bridge hang on `git add`, which waits on a
  `permissions.ask` prompt nobody sees. A worker edits and runs checks; the session that owns the
  branch stages and commits, after approval.
