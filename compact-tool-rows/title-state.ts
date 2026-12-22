// The terminal title says how the session stands, so another tab or pane shows at a glance whether
// pi works (a slow spinner), has given the turn back (>) or waits on the user (!). phase-line.ts
// already follows the turn, pi's prompts and the subagents' questions; it reports each change here.
//
// pi has no getter for the title and writes its own after every extension's session_start (at start
// and on new, resume, fork and /reload) and when the session is named. The "terminal title" patch
// watches every write to the terminal's title: after pi's own the mark goes back on; after anyone
// else's (another extension) this module stops writing until pi writes its own again.
import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ProcessTerminal, visibleWidth } from "@earendil-works/pi-tui";
import { currentMotion, onMotionChange, runFrames, stopFrames } from "./frame-clock.ts";
import { guardedCall, patchMethod } from "./pi-patches.ts";
import { pluginEnabled } from "./plugins.ts";
import { type RunState, TITLE_PREFIX, piTitle, titleMark, withoutControls } from "./title-format.ts";

const ORIGINAL = Symbol.for("pi-tatui.original.ProcessTerminal.setTitle");
type SetTitle = (this: unknown, title: string) => void;

const owner = {};
let state: RunState = "yours";
/** How to reach this session's title; undefined without a UI, with the plugin off or the patch off. */
let target: { setTitle(title: string): void; name(): string; piTitle(): string } | undefined;
/** The title this module last set. */
let lastTitle: string | undefined;
/** True while this module writes, so the patch does not take its own write for someone else's. */
let writing = false;
/** True once someone other than pi or this module set the title: it is theirs until pi writes its own. */
let yielded = false;
/** Stops hearing motion changes: a turn begun under reduced or off motion starts the spinner when it is full again. */
let unlistenMotion: (() => void) | undefined;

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

function write(title: string): void {
  writing = true;
  try {
    target?.setTitle(title);
  } finally {
    writing = false;
  }
}

/** Write the title if it changed; returns whether the spinner wants the next frame. */
function draw(now: number): boolean {
  if (!target || yielded) return false;
  const width = Math.max(1, process.stdout.columns || 80);
  const title = fitted(`${TITLE_PREFIX} ${titleMark(state, now, currentMotion())} ${withoutControls(target.name())}`, width);
  if (title !== lastTitle) write(title);
  lastTitle = title;
  return state === "working" && currentMotion() === "full";
}

/** Draw now; the clock has this module as an owner only while the spinner turns. */
function show(): void {
  if (draw(Date.now())) runFrames(owner, draw);
  else stopFrames(owner);
}

/** The patch saw `title` written to the terminal by someone other than this module. */
function written(title: string): void {
  if (writing || !target) return;
  yielded = title !== target.piTitle();
  lastTitle = yielded ? title : undefined;
  show();
}

export function registerTitleState(pi: ExtensionAPI): void {
  const watch = patchMethod<SetTitle>("terminal title", ProcessTerminal?.prototype, "setTitle", ORIGINAL, (original) =>
    function (this: unknown, title: string) {
      original.call(this, title);
      // Guarded here: a throw that reached the patch's wrapper would make it write the title again.
      guardedCall("terminal title", () => written(title));
    },
  );
  // Without the patch nothing sees another extension or pi write the title: writing it blind would
  // cover theirs, so the title is left alone.
  if (!watch || !pluginEnabled("titleState")) return;
  pi.on("session_start", (_event, ctx) => {
    // The handler's own context, as pi's title reads it: pi's action methods are not bound in every caller yet.
    const cwdName = basename(ctx.cwd);
    const sessionName = () => ctx.sessionManager.getSessionName();
    target = ctx.hasUI
      ? { setTitle: (title) => ctx.ui.setTitle(title), name: () => sessionName() ?? cwdName, piTitle: () => piTitle(sessionName(), cwdName) }
      : undefined;
    lastTitle = undefined;
    yielded = false;
    unlistenMotion?.();
    unlistenMotion = onMotionChange(show);
    show();
  });
  // Leave the title as pi would: its own, never a spinner frame; a title someone else set stays.
  pi.on("session_shutdown", () => {
    unlistenMotion?.();
    unlistenMotion = undefined;
    stopFrames(owner);
    if (target && lastTitle !== undefined && !yielded) write(target.piTitle());
    target = lastTitle = undefined;
    yielded = false;
    state = "yours";
    watch?.restore();
  });
}
