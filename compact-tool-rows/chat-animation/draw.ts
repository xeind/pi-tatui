// How a chat animation looks at a moment: a function of the time since it landed, so a frame does not
// depend on when pi draws it. From playMs() on it is the final frame, also for a reopened session.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ChatAnimationSpec } from "./spec.ts";

/** How long a bar takes to fill. */
const PROGRESS_MS = 900;
const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** How long `spec` plays before it holds still. */
export function playMs(_spec: ChatAnimationSpec): number {
  return PROGRESS_MS;
}

/** The rows of `spec` `elapsedMs` after it landed, each cut to `width`. */
export function drawAnimation(spec: ChatAnimationSpec, elapsedMs: number, width: number, theme: Theme): string[] {
  const play = playMs(spec);
  const share = easeOut(Math.min(elapsedMs, play) / play);
  const resting = elapsedMs >= play;
  const token = spec.color ?? "accent";
  const cut = (line: string) => truncateToWidth(line, width, "…");
  const label = truncateToWidth(spec.label, Math.max(4, width - 18), "…");
  if (spec.steps) {
    const { done, total } = spec.steps;
    const lit = resting ? done : Math.round(done * share);
    const pips = Array.from({ length: total }, (_, i) => (i < lit ? theme.fg(token, "●") : theme.fg("border", "○"))).join(" ");
    return [cut(` ${label}  ${pips}  ${theme.fg("dim", `${lit}/${total}`)}`)];
  }
  const value = resting ? (spec.value ?? 0) : (spec.value ?? 0) * share;
  const room = Math.max(4, Math.min(32, width - visibleWidth(label) - 9));
  const eighths = Math.round(value * room * 8);
  const bar = theme.fg(token, "█".repeat(eighths >> 3) + EIGHTHS[eighths & 7]) + theme.fg("border", "░".repeat(Math.max(0, room - Math.ceil(eighths / 8))));
  return [cut(` ${label}  ${bar} ${theme.fg("dim", `${Math.round(value * 100)}%`.padStart(4))}`)];
}
