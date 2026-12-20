// A user's own shell runs, ! (its output goes into the model's context) and !! (only on screen), as
// one compact row each (card user-bash-compact-row): the mark, the command, and the exit and time at
// the right edge. Pi draws a run as a bordered box with up to 20 lines of output and has no hook for
// it, so BashExecutionComponent.render is wrapped, through the patch layer (pi-patches.ts). Expanded
// (ctrl+o), a run is pi's own box with its output. ! takes mdLink, the colour of tool calls; !! dim.
import { BashExecutionComponent } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { rowTheme } from "./drawing.ts";
import { patchMethod } from "./pi-patches.ts";
import { type Tone, type UserBashRun, userBashRow } from "./user-bash-format.ts";

const ORIGINAL = Symbol.for("user-bash-rows:original-render");
const STATUSES = new Set(["running", "complete", "error", "cancelled"]);
/** Below this many columns for the command, the exit and time give way. */
const MIN_COMMAND = 8;

/** What the wrapper reads of pi's private BashExecutionComponent; checked on every draw. */
type BashView = { command?: unknown; status?: unknown; exitCode?: unknown; colorKey?: unknown; expanded?: unknown; outputPad?: unknown };
type Render = (this: BashView, width: number) => readonly string[];

export function registerUserBashRows(pi: ExtensionAPI): void {
  let ui: ExtensionContext["ui"] | undefined;
  /** When each run was first seen running, and first seen done; a run first seen done came from history. */
  const seen = new WeakMap<object, { startedAt?: number; endedAt?: number }>();

  const wrapper = (original: Render): Render => function (fullWidth) {
    if (this.expanded === true || !ui?.theme) return original.call(this, fullWidth);
    // The last cell stays blank: pi's full screen draws its scrollbar there.
    const width = fullWidth - 1;
    const { command, status, exitCode, colorKey, expanded, outputPad } = this;
    // Fields pi may rename: a wrong guess would draw the run wrong, so the guard gives it back to pi.
    if (typeof command !== "string" || typeof status !== "string" || !STATUSES.has(status) || typeof expanded !== "boolean" || (colorKey !== "dim" && colorKey !== "bashMode")) {
      throw new Error("pi changed BashExecutionComponent's fields");
    }
    const now = Date.now();
    let times = seen.get(this);
    if (!times) seen.set(this, (times = status === "running" ? { startedAt: now } : {}));
    if (status !== "running" && times.startedAt !== undefined && times.endedAt === undefined) times.endedAt = now;
    const run: UserBashRun = { command, local: colorKey === "dim", status: status as UserBashRun["status"], exitCode: typeof exitCode === "number" ? exitCode : undefined, ...times };
    const row = userBashRow(run, now);

    const theme = rowTheme(ui.theme);
    const tones: Record<Tone, Color> = { quiet: theme.colors.dim, active: theme.colors.accent, warning: theme.colors.warning, error: theme.colors.error };
    const left = " ".repeat(typeof outputPad === "number" ? outputPad : 1) + theme.style(row.mark.padEnd(3), { fg: run.local ? theme.colors.dim : theme.colors.mdLink });
    const rightText = row.right.map((part) => part.text).join("  ");
    const right = width - visibleWidth(left) - rightText.length - 2 >= MIN_COMMAND ? row.right.map((part) => theme.style(part.text, { fg: tones[part.tone] })).join("  ") + " " : "";
    const room = Math.max(1, width - visibleWidth(left) - visibleWidth(right) - (right ? 1 : 0));
    const shown = truncateToWidth(row.command, room, "…");
    const body = run.local ? theme.fg("dim", shown) : theme.fg("text", shown);
    const gap = " ".repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(shown) - visibleWidth(right)));
    return [truncateToWidth(left + body + gap + right, width, "")];
  };
  const patched = patchMethod<Render>("user bash rows", BashExecutionComponent?.prototype, "render", ORIGINAL, wrapper);
  if (!patched) return;

  pi.on("session_start", (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
  });
  pi.on("session_shutdown", () => {
    ui = undefined;
    patched.restore();
  });
}
