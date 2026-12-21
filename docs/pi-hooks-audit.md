# pi-tatui's patches against pi's public API

pi-tatui patches ten private parts of pi (`compact-tool-rows/pi-patches.ts`, listed by
`/tatui-status`). A pi update can break any of them; each then falls back to pi's own drawing.
This audit asks, for each patch, whether pi 1.10.0 now has a public, documented API that does the
same job.

Sources: the `.d.ts` files, `docs/` and `CHANGELOG.md` of `@earendil-works/pi-coding-agent` 1.10.0
and `@earendil-works/pi-tui` 1.10.0. Paths below are inside those packages; `types.d.ts` is
`dist/core/extensions/types.d.ts`.

## Result

One patch can move in part: the thinking line hides hidden thinking through
`ctx.ui.setHiddenThinkingLabel("")`. Its other job, colouring bold text in replies, has no public
API, so the patch stays for that. The other nine have no public replacement.

| Patch | What it overrides | Public API that could replace it | Verdict |
| --- | --- | --- | --- |
| prompt bar | `UserMessageComponent.prototype.render` (`user-message-bar.ts:202`): an accent bar beside each prompt, no padding rows, long prompts clamped | None. `registerMessageRenderer` (`types.d.ts:1315`) draws only `pi.sendMessage()` messages of the extension's own `customType`. `registerMarkdownTransformer` (`types.d.ts:1320`, `docs/extensions.md:1826`) with `messageType: "user"` rewrites the Markdown text but cannot draw a bar or drop rows | none |
| queued messages | `TruncatedText.prototype.render` (`user-message-bar.ts:250`): queued and steering messages as a tagged bar | None. pi builds them as plain `TruncatedText` in its pending-messages container; no hook reaches them | none |
| user bash rows | `BashExecutionComponent.prototype.render` (`user-bash-rows.ts:55`): a user's `!` run as a compact row | None. The `user_bash` event (`types.d.ts:941`) can change how the command runs, not how pi draws it | none |
| compaction line | `CompactionSummaryMessageComponent.prototype.render` and `handleMouse` (`rare-states.ts:152-153`): the compaction box as one line that opens on a click | None. `registerMarkdownTransformer` with `messageType: "summary"` reaches only the expanded summary text, not the box | none |
| thinking line | `AssistantMessageComponent.prototype.render` (`compact-tool-rows/thinking-line.ts:76`): (1) removes the rows of the hidden-thinking placeholder, (2) colours bold text in replies | (1) `ctx.ui.setHiddenThinkingLabel(label?)` (`types.d.ts:116`, `docs/extensions.md:2978`). An empty label makes pi skip the hidden block (`dist/modes/interactive/components/assistant-message.js:138`), with no blank rows since pi 1.5.0 (`CHANGELOG.md:552`, #11402). (2) None: `MarkdownTheme.bold` (`pi-tui dist/components/markdown.d.ts:35`) is built by pi, and the theme has no token for bold reply text | (1) moved, (2) none |
| fullscreen hover | `TuiAltScreen.prototype.handleTerminalInput` (`compact-tool-rows/drawing.ts:820`): clears a row's hover highlight when the pointer leaves every view | None. `ctx.ui.onTerminalInput` (`types.d.ts:99`) still misses mouse reports in fullscreen: the alt screen adds its own input listener first, in its constructor (`pi-tui dist/tui-alt-screen.js:113`), and that listener consumes them. Components get `move` events (`pi-tui dist/tui.d.ts:10`) but no event when the pointer leaves them | none |
| code panel | `Markdown.prototype.renderToken` (`compact-tool-rows/code-panel.ts:143`): fenced code as a tinted panel, shell code coloured by part | None. `registerMarkdownTransformer` returns Markdown, which cannot tint a block. `MarkdownTheme.codeBlock` and `highlightCode` (`pi-tui dist/components/markdown.d.ts:29-40`) are set by pi, not by extensions | none |
| code copy | `TuiAltScreen.prototype.getActiveSelectionText` (`compact-tool-rows/code-panel.ts:145`): a copy of a code-panel row leaves out the panel's pad cell and margin | None. `TuiAltScreenOptions.copySelection` (`pi-tui dist/tui-alt-screen.d.ts:34`) is a constructor option pi itself sets (`dist/modes/interactive/tui-renderer.js:23`); extensions cannot reach it | none |
| screen fx | `applyLineResets` on the base class of `TuiMainScreen` and `TuiAltScreen` (`compact-tool-rows/chat-animation/screen-fx.ts:153`): `/confetti` drawn over the whole screen, see-through | None. `ctx.ui.custom(..., { overlay: true, overlayOptions })` (`types.d.ts:145`) draws an opaque overlay: `OverlayOptions` (`pi-tui dist/tui.d.ts:144-171`) has size, anchor, margin, visibility and `nonCapturing`, but no option to leave the cells under its spaces | none |
| terminal title | `ProcessTerminal.prototype.setTitle` (`compact-tool-rows/title-state.ts`): sees every title written, so the run-state mark goes back on after pi writes its own (after every `session_start` and on a rename) and stays off a title another extension set | None. `ctx.ui.setTitle` (`types.d.ts:136`) writes a title but has no getter and no event; `session_info_changed` covers only a rename, and fires after pi's write | none |

## What moved

The thinking line calls `ctx.ui.setHiddenThinkingLabel("")` at each session start when pi has the
method and is 1.5.0 or newer. pi then draws no rows for hidden thinking, and the render patch finds
no placeholder to remove. On an older pi, or a pi without the method, the patch removes the
placeholder rows as before. `/tatui-status` says `held + public hook` on the thinking line's row:
the patch is still held for bold text. `tests/harness/check_thinking_hook.ts` checks both paths.

Pi resets the label to its default when a session ends; pi-tatui sets it again at the next
session start. Another extension that sets its own label after pi-tatui wins: its label shows.

## What is left

Requests for the nine others, and for the bold colour, are drafted outside this repository.
In order of risk: code panel, code copy, see-through overlays (screen fx), then fullscreen
input, the built-in message renderers (prompt bar, queued messages, compaction line, user bash
rows) and a theme token for bold reply text.
