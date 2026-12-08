// How a chat animation looks at a moment: a function of the time since it landed, so a frame does not
// depend on when pi draws it. From playMs() on it is the final frame, also for a reopened session.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { waveCellsText } from "../drawing.ts";
import { COMET_WAKE, EKG, stateGlyphs } from "../state-waves.ts";
import { WAVE_SHAPES, waveGlyphs } from "../wave-format.ts";
import type { ChatAnimationSpec, StepStatus } from "./spec.ts";

/** How long a bar takes to fill. */
const PROGRESS_MS = 900;
/** How long a flow's pulse takes from one node to the next, and the landing after the last. */
const HOP_MS = 500;
const LAND_MS = 400;
/** How long each step of a checklist takes to land. */
const STEP_MS = 300;
const WAVE_MS = 2_000;
const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** How long `spec` plays before it holds still. */
export function playMs(spec: ChatAnimationSpec): number {
  switch (spec.kind) {
    case "progress":
      return PROGRESS_MS;
    case "flow":
      return HOP_MS * (spec.nodes.length - 1) + LAND_MS;
    case "wave":
      return spec.durationMs ?? WAVE_MS;
    case "steps":
      return STEP_MS * spec.steps.length + STEP_MS;
  }
}

/** The rows of `spec` `elapsedMs` after it landed, each cut to `width`. */
export function drawAnimation(spec: ChatAnimationSpec, elapsedMs: number, width: number, theme: Theme): string[] {
  const play = playMs(spec);
  const t = Math.min(elapsedMs, play);
  const resting = elapsedMs >= play;
  const token = spec.color ?? "accent";
  const ink = (text: string) => theme.fg(token, text);
  const dim = (text: string) => theme.fg("dim", text);
  const cut = (line: string) => truncateToWidth(line, width, "…");
  switch (spec.kind) {
    case "progress": {
      const share = easeOut(t / play);
      const label = truncateToWidth(spec.label, Math.max(4, width - 18), "…");
      if (spec.total !== undefined) {
        const lit = resting ? (spec.done ?? 0) : Math.round((spec.done ?? 0) * share);
        const pips = Array.from({ length: spec.total }, (_, i) => (i < lit ? ink("●") : theme.fg("border", "○"))).join(" ");
        return [cut(` ${label}  ${pips}  ${dim(`${lit}/${spec.total}`)}`)];
      }
      const value = resting ? (spec.value ?? 0) : (spec.value ?? 0) * share;
      const room = Math.max(4, Math.min(32, width - visibleWidth(label) - 9));
      const eighths = Math.round(value * room * 8);
      const bar = ink("█".repeat(eighths >> 3) + EIGHTHS[eighths & 7]) + theme.fg("border", "░".repeat(Math.max(0, room - Math.ceil(eighths / 8))));
      return [cut(` ${label}  ${bar} ${dim(`${Math.round(value * 100)}%`.padStart(4))}`)];
    }
    case "flow": {
      // A pulse leaves the first node and lights each node it reaches; at rest every node is lit and a ✓ lands.
      const reached = resting ? spec.nodes.length : Math.min(spec.nodes.length, Math.floor(t / HOP_MS) + 1);
      const pulse = resting ? -1 : (t % HOP_MS) / HOP_MS;
      const arrow = [...(width < 50 ? "→" : "──▸")];
      let line = " ";
      spec.nodes.forEach((node, i) => {
        line += i < reached ? ink(node) : theme.fg("border", node);
        if (i === spec.nodes.length - 1) return;
        const head = i === reached - 1 && pulse >= 0 ? Math.floor(pulse * arrow.length) : -1;
        line += ` ${arrow.map((cell, k) => (k === head ? theme.bold(ink(cell)) : i < reached - 1 ? ink(cell) : theme.fg("border", cell))).join("")} `;
      });
      if (resting) line += ` ${theme.fg("success", "✓")}`;
      return [cut(line), ...(spec.label ? [cut(` ${dim(spec.label)}`)] : [])];
    }
    case "wave": {
      const cells = spec.cells ?? 8;
      const glyphs =
        spec.shape === "comet wake" || spec.shape === "ekg"
          ? stateGlyphs(spec.shape === "ekg" ? EKG : COMET_WAKE, t / 1000, cells).map(({ glyph, level }) => ({ glyph, crest: level }))
          : waveGlyphs(WAVE_SHAPES.findIndex((shape) => shape.name === spec.shape), cells, t);
      // The label takes the wave's colour while it plays, and the text colour once it holds.
      return [cut(` ${waveCellsText(glyphs, theme, token)}  ${resting ? theme.fg("text", spec.label) : ink(spec.label)}`)];
    }
    case "steps": {
      // Each step's mark lands in turn; the active one lights in the kind's colour.
      const landed = resting ? spec.steps.length : Math.floor(t / STEP_MS);
      const mark = (status: StepStatus, lit: boolean) =>
        !lit || status === "pending" ? theme.fg("border", "○") : status === "done" ? theme.fg("success", "✓") : status === "failed" ? theme.fg("error", "✗") : status === "active" ? ink("◉") : dim("–");
      const rows = spec.steps.map(({ title, status }, i) => {
        const lit = i < landed;
        const words = !lit || status === "pending" || status === "skipped" ? dim(title) : status === "active" ? ink(title) : theme.fg("text", title);
        return cut(`   ${mark(status, lit)} ${words}`);
      });
      return [...(spec.label ? [cut(` ${dim(spec.label)}  ${spec.steps.map(({ status }, i) => mark(status, i < landed)).join(" ")}`)] : []), ...rows];
    }
  }
}
