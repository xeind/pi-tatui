// A user's own shell run (! in the model's context, !! only on screen) as one compact row (card
// user-bash-compact-row): the mark, the command, and its exit and time at the right edge. Pure.
import { commandLine, formatDuration, formatRunningDuration } from "./format.ts";

/** A ! or !! run as pi's BashExecutionComponent holds it, with when pi-tatui saw it start and end. */
export type UserBashRun = {
  command: string;
  /** A !! run: its output stays out of the model's context. */
  local: boolean;
  status: "running" | "complete" | "error" | "cancelled";
  exitCode?: number;
  /** Undefined for a run restored from history, which ended before pi-tatui drew it. */
  startedAt?: number;
  endedAt?: number;
};

/** How a right-edge part is coloured: the drawing picks the theme token. */
export type Tone = "quiet" | "active" | "warning" | "error";

export function userBashRow(run: UserBashRun, now: number): { mark: string; command: string; right: { text: string; tone: Tone }[] } {
  const right: { text: string; tone: Tone }[] = [];
  if (run.status === "running") {
    right.push({ text: "running", tone: "active" });
    const elapsed = run.startedAt === undefined ? "" : formatRunningDuration(now - run.startedAt);
    if (elapsed) right.push({ text: elapsed, tone: "quiet" });
  } else {
    if (run.status === "cancelled") right.push({ text: "cancelled", tone: "warning" });
    else right.push({ text: `exit ${run.exitCode ?? 0}`, tone: run.status === "error" ? "error" : "quiet" });
    if (run.startedAt !== undefined && run.endedAt !== undefined) right.push({ text: formatDuration(run.endedAt - run.startedAt), tone: "quiet" });
  }
  return { mark: run.local ? "!!" : "!", command: commandLine(run.command), right };
}
