// The terminal title says how the session stands, so another tab or pane shows at a glance whether
// pi works (a slow spinner), has given the turn back (>) or waits on the user (!). phase-line.ts
// already follows the turn, pi's prompts and the subagents' questions; it reports each change here.
import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { currentMotion, runFrames, stopFrames } from "./frame-clock.ts";
import { pluginEnabled } from "./plugins.ts";
import { type RunState, TITLE_PREFIX, piTitle, titleMark, withoutControls } from "./title-format.ts";

const owner = {};
let state: RunState = "yours";
/** How to reach this session's title; undefined without a UI or with the plugin off. */
let target: { setTitle(title: string): void; name(): string; piTitle(): string } | undefined;
/** The title this module last set: pi has no getter for the title. */
let lastTitle: string | undefined;

/** `text` cut to `width` columns with an ellipsis. Plain: truncateToWidth adds reset codes, which a title must not hold. */
function fitted(text: string, width: number): string {
  if (visibleWidth(text) <= width) return text;
  let out = "";
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (visibleWidth(out + segment) > width - 1) break;
    out += segment;
  }
  return `${out}…`;
}

/** Set the run state; phase-line.ts calls this on each change of phase or turn. */
export function setRunState(next: RunState): void {
  if (next === state) return;
  state = next;
  show();
}

/** Write the title if it changed; returns whether the spinner wants the next frame. */
function draw(now: number): boolean {
  if (!target) return false;
  const width = Math.max(1, process.stdout.columns || 80);
  const title = fitted(`${TITLE_PREFIX} ${titleMark(state, now, currentMotion())} ${withoutControls(target.name())}`, width);
  if (title !== lastTitle) target.setTitle(title);
  lastTitle = title;
  return state === "working" && currentMotion() === "full";
}

/** Draw now; the clock has this module as an owner only while the spinner turns. */
function show(): void {
  if (draw(Date.now())) runFrames(owner, draw);
  else stopFrames(owner);
}

export function registerTitleState(pi: ExtensionAPI): void {
  if (!pluginEnabled("titleState")) return;
  pi.on("session_start", (_event, ctx) => {
    // The handler's own context, as pi's title reads it: pi's action methods are not bound in every caller yet.
    const cwdName = basename(ctx.cwd);
    const sessionName = () => ctx.sessionManager.getSessionName();
    target = ctx.hasUI
      ? { setTitle: (title) => ctx.ui.setTitle(title), name: () => sessionName() ?? cwdName, piTitle: () => piTitle(sessionName(), cwdName) }
      : undefined;
    lastTitle = undefined;
    show();
  });
  // pi writes its own title when the session is named, before extensions hear of it: put the mark back.
  pi.on("session_info_changed", () => {
    lastTitle = undefined;
    show();
  });
  // Leave the title as pi would: its own, never a spinner frame. pi sets the same again on /reload.
  // Control characters go, as they do from the mark's title: they would end the title's escape sequence.
  pi.on("session_shutdown", () => {
    stopFrames(owner);
    if (target && lastTitle !== undefined) target.setTitle(withoutControls(target.piTitle()));
    target = lastTitle = undefined;
    state = "yours";
  });
}
