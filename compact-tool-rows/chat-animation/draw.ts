// How a chat animation looks at a moment: a function of the time since it landed, so a frame does not
// depend on when pi draws it. From playMs() on it is the final frame, also for a reopened session.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { cellsToLines, tuiColor } from "../../tui-bridge/line.ts";
import { type Frame, type Tui, loadedTui, paintFrame } from "../../tui-bridge/paint-frame.ts";
import { cleanValue, singleLine } from "../control-codes.ts";
import { rowTheme, waveCellsText } from "../drawing.ts";
import { ROLE_WAVES, breathingGlyphs, waveOffset } from "../breathing-waves.ts";
import { GIT_DIAGRAM_SETTLE_MS, diffMicroBar, renderGitDiagram } from "../git-diagram.ts";
import { type GitOutcome, classifyGitCommand } from "../git-diagram-format.ts";
import { COMET_WAKE, EKG, stateGlyphs } from "../state-waves.ts";
import { WAVE_SHAPES, waveGlyphs } from "../wave-format.ts";
import { cardPlayMs, drawCard, kpiValue, segmentsState } from "./cards.ts";
import { dashboardPlayMs, drawDashboard } from "./dashboard.ts";
import { type AgentState, COLOR_KINDS, type ChatAnimationSpec, type GitSpec, STEP_STATUSES, type StepStatus } from "./spec.ts";

/** How long a bar takes to fill. */
const PROGRESS_MS = 900;
/** How long a flow's pulse takes from one node to the next, and the landing after the last. */
const HOP_MS = 500;
const LAND_MS = 400;
/** How long each step of a checklist takes to land. */
const STEP_MS = 300;
const WAVE_MS = 2_000;
/** How long a git wire runs before it lands; the landing then takes GIT_DIAGRAM_SETTLE_MS. */
const GIT_RUN_MS = 1_100;
const GIT_MS = 1_500;
/** How long a meter or a sparkline takes to fill in. */
const FILL_MS = 900;
/** How long a team's rails play, and the gap between one rail landing and the next. */
const AGENTS_MS = 2_400;
const AGENT_STAGGER_MS = 200;
/** The most cells a test ribbon takes. */
const RIBBON_MAX = 20;
/** The mark of an agent that is not working: the subagent tree's. */
const AGENT_MARKS: Record<Exclude<AgentState, "working">, [string, "success" | "error" | "warning" | "border"]> = {
  done: ["✓", "success"],
  failed: ["✗", "error"],
  asking: ["?", "warning"],
  queued: ["○", "border"],
};
/** The commands each git op stands for, as pi-tatui's git diagram reads them. */
const GIT_COMMANDS: Record<GitSpec["op"], (branch: string) => string> = {
  push: (branch) => `git push origin ${branch}`,
  pull: (branch) => `git pull origin ${branch}`,
  commit: () => "git commit",
  merge: (branch) => `git merge ${branch}`,
  branch: (branch) => `git switch -c ${branch}`,
  rebase: (branch) => `git rebase ${branch}`,
};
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
    case "git":
      return GIT_MS;
    case "meter":
    case "sparkline":
    case "tests":
    case "diff":
      return FILL_MS;
    case "agents":
      return AGENTS_MS;
    case "kpi":
    case "segments":
    case "card":
      return cardPlayMs(spec);
    case "dashboard":
      return dashboardPlayMs(spec);
  }
}

/** "680K", "1.0M", "42": an amount in a few characters. */
export function shortAmount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1_000)}K`;
  return `${Math.round(value * 10) / 10}`;
}

/** One row painted with tui into `columns` cells, or undefined before tui has loaded. */
function tuiRow(columns: number, theme: Theme, paint: (tui: Tui, frame: Frame) => void): string | undefined {
  const tui = loadedTui();
  if (!tui || columns < 1) return undefined;
  const cells = tui.createCells(columns, 1);
  const styles = tui.createStyles();
  paint(tui, paintFrame(tui, cells, styles));
  return cellsToLines(cells, styles, theme.getColorMode())[0];
}

/** A bar of eighth blocks, by hand: what tui's meter draws, for before tui has loaded. */
function eighthBar(share: number, columns: number, fill: Color, theme: Theme): string {
  const eighths = Math.round(Math.min(1, Math.max(0, share)) * columns * 8);
  return theme.style("█".repeat(eighths >> 3) + EIGHTHS[eighths & 7], { fg: fill }) + theme.fg("border", "░".repeat(Math.max(0, columns - Math.ceil(eighths / 8))));
}

/** The rows of `spec` `elapsedMs` after it landed, each cut to `width`. */
export function drawAnimation(spec: ChatAnimationSpec, elapsedMs: number, width: number, theme: Theme): string[] {
  // Another extension may call this with a spec that validateSpec has not cleaned.
  spec = cleanValue(spec, singleLine);
  const play = playMs(spec);
  const t = Math.min(elapsedMs, play);
  const resting = elapsedMs >= play;
  const token = ("color" in spec ? spec.color : undefined) ?? "accent";
  const ink = (text: string) => theme.fg(token, text);
  const dim = (text: string) => theme.fg("dim", text);
  const cut = (line: string) => truncateToWidth(line, width, "…");
  switch (spec.kind) {
    case "kpi":
    case "segments":
    case "card":
      return drawCard(spec, elapsedMs, width, theme);
    case "dashboard":
      return drawDashboard(spec, elapsedMs, width, theme);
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
    case "git": {
      // pi-tatui's own git diagram, as a running row draws it: the wire runs, then lands as the result.
      const git = classifyGitCommand(GIT_COMMANDS[spec.op](spec.branch ?? ""));
      if (!git) return [cut(` ${dim(`git ${spec.op}`)}`)];
      const result = spec.result ?? "ok";
      const outcome: GitOutcome = { kind: result === "ok" ? (spec.op === "merge" ? "merge" : "ok") : result, range: spec.range, branch: spec.branch };
      const running = !resting && t < GIT_RUN_MS;
      const settle = resting ? GIT_DIAGRAM_SETTLE_MS * 4 : Math.max(0, t - GIT_RUN_MS);
      return renderGitDiagram(git, outcome, running, t, settle, width, rowTheme(theme)).map(cut);
    }
    case "meter": {
      // tui's meter, as tui-bridge's context meter draws it: warning once past warnAt.
      const share = spec.value / spec.max;
      const shown = resting ? share : share * easeOut(t / play);
      const warn = share > (spec.warnAt ?? 0.6);
      const fill = warn ? theme.colors.warning : theme.colors.accent;
      const amount = `${shortAmount(spec.value)}/${shortAmount(spec.max)}${spec.unit ? ` ${spec.unit}` : ""}`;
      const label = truncateToWidth(spec.label, Math.max(4, width - 18), "…");
      const room = Math.max(4, Math.min(32, width - visibleWidth(label) - visibleWidth(amount) - 5));
      const bar =
        tuiRow(room, theme, (tui, frame) =>
          tui.drawMeter(frame, { x: 0, y: 0, columns: room, rows: 1 }, shown, { style: { fg: tuiColor(fill) }, track: { fg: tuiColor(theme.colors.border) } }),
        ) ?? eighthBar(shown, room, fill, theme);
      return [cut(` ${label}  ${bar} ${theme.fg(warn ? "warning" : "dim", amount)}`)];
    }
    case "sparkline": {
      // tui's sparkline: the values come in from the right, newest last, scaled from just under the least.
      const count = spec.values.length;
      const shown = spec.values.slice(0, resting ? count : Math.max(1, Math.ceil(count * easeOut(t / play))));
      const last = `${shortAmount(spec.values[count - 1])}${spec.unit ? ` ${spec.unit}` : ""}`;
      const columns = Math.min(count, Math.max(4, width - visibleWidth(spec.label) - visibleWidth(last) - 6));
      const [min, max] = [Math.min(...spec.values) * 0.8, Math.max(...spec.values)];
      const fill = (theme.colors as Record<string, Color | undefined>)[token] ?? theme.colors.accent;
      const line =
        tuiRow(columns, theme, (tui, frame) => tui.drawSparkline(frame, { x: 0, y: 0, columns, rows: 1 }, shown, { min, max, style: { fg: tuiColor(fill) } })) ??
        theme.style(
          shown
            .slice(-columns)
            .map((v) => "▁▂▃▄▅▆▇█"[Math.round(((v - min) / (max - min || 1)) * 7)])
            .join("")
            .padStart(columns),
          { fg: fill },
        );
      return [cut(` ${line}  ${resting ? theme.fg("text", spec.label) : ink(spec.label)} ${dim(last)}`)];
    }
    case "tests": {
      // The running row's test ribbon, landing left to right: passes green, failures red, skips dim.
      const skipped = spec.skipped ?? 0;
      const total = spec.passed + spec.failed + skipped;
      // The ribbon narrows before the counts and the label are cut.
      const cells = Math.min(RIBBON_MAX, total, Math.max(4, width - 30));
      const red = spec.failed ? Math.max(1, Math.round((spec.failed / total) * cells)) : 0;
      const grey = skipped ? Math.max(1, Math.round((skipped / total) * cells)) : 0;
      const green = Math.max(0, cells - red - grey);
      const share = resting ? 1 : easeOut(t / play);
      const shown = Math.ceil(cells * share);
      const ribbon = Array.from({ length: cells }, (_, i) =>
        i >= shown ? theme.fg("border", "▌") : theme.fg(i < green ? "success" : i < green + red ? "error" : "dim", "▌"),
      ).join("");
      const up = (n: number) => Math.round(n * share);
      const counts = [
        theme.fg("success", `✓ ${up(spec.passed)}`),
        theme.fg(spec.failed ? "error" : "dim", `✗ ${up(spec.failed)}`),
        ...(skipped ? [dim(`– ${up(skipped)}`)] : []),
      ].join("  ");
      return [cut(` ${ribbon}  ${counts}${spec.label ? `  ${resting ? theme.fg("text", spec.label) : dim(spec.label)}` : ""}`)];
    }
    case "diff": {
      // The edit row's counts, counting up, then the git diagram's diff bar.
      const share = resting ? 1 : easeOut(t / play);
      const [added, removed] = [Math.round(spec.added * share), Math.round(spec.removed * share)];
      // A long path keeps its end, where the file's name is.
      const room = Math.max(4, width - 22);
      const file = visibleWidth(spec.file) <= room ? spec.file : `…${[...spec.file].slice(-(room - 1)).join("")}`;
      const stat = `${theme.fg(added ? "toolDiffAdded" : "dim", `+${added}`)} ${theme.fg(removed ? "toolDiffRemoved" : "dim", `−${removed}`)}`;
      const bar = spec.added + spec.removed ? ` ${diffMicroBar(spec.added, spec.removed, theme)}` : "";
      return [cut(` ${theme.fg("text", file)}  ${stat}${bar}`)];
    }
    case "agents": {
      // The subagent tree's rails, landing one by one: a working agent breathes its role's wave, the rest show their state.
      const rows = spec.agents.map(({ role, state }, i) => {
        const landed = resting || t >= i * AGENT_STAGGER_MS;
        const wave = ROLE_WAVES.find((w) => w.name === role) ?? ROLE_WAVES[0];
        const mark = !landed
          ? theme.fg("border", "   ·")
          : state === "working"
            ? waveCellsText(breathingGlyphs(wave, t / 1000 + waveOffset(wave, i), 4), theme, token)
            : theme.fg(AGENT_MARKS[state][1], `   ${AGENT_MARKS[state][0]}`);
        const name = landed ? theme.fg("text", role.padEnd(11)) : dim(role.padEnd(11));
        return cut(`   ${mark} ${name} ${state === "working" && landed && !resting ? ink(state) : dim(state)}`);
      });
      return [...(spec.label ? [cut(` ${dim(spec.label)}`)] : []), ...rows];
    }
  }
}

/** What was drawn, in words, for the model. */
export function describeAnimation(spec: ChatAnimationSpec): string {
  const what = (() => {
    switch (spec.kind) {
      case "progress":
        return `"${spec.label}" at ${spec.total !== undefined ? `${spec.done ?? 0} of ${spec.total}` : `${Math.round((spec.value ?? 0) * 100)}%`}`;
      case "flow":
        return spec.nodes.join(" → ");
      case "wave":
        return `${spec.shape} "${spec.label}"`;
      case "steps":
        return STEP_STATUSES.map((status) => [status, spec.steps.filter((step) => step.status === status).length] as const)
          .filter(([, count]) => count > 0)
          .map(([status, count]) => `${count} ${status}`)
          .join(", ");
      case "git":
        return [`${spec.op}${spec.branch ? ` ${spec.branch}` : ""}`, spec.result ?? "ok", spec.range].filter(Boolean).join(", ");
      case "meter":
        return `"${spec.label}" at ${shortAmount(spec.value)} of ${shortAmount(spec.max)}${spec.unit ? ` ${spec.unit}` : ""} (${Math.round((spec.value / spec.max) * 100)}%)`;
      case "sparkline":
        return `"${spec.label}", ${spec.values.length} values from ${shortAmount(spec.values[0])} to ${shortAmount(spec.values[spec.values.length - 1])}${spec.unit ? ` ${spec.unit}` : ""}`;
      case "tests":
        return [`${spec.label ? `"${spec.label}" ` : ""}${spec.passed} passed`, `${spec.failed} failed`, ...(spec.skipped ? [`${spec.skipped} skipped`] : [])].join(", ");
      case "diff":
        return `${spec.file} +${spec.added} −${spec.removed}`;
      case "agents":
        return `${spec.label ? `"${spec.label}" ` : ""}${spec.agents.map(({ role, state }) => `${role} ${state}`).join(", ")}`;
      case "kpi":
        return spec.columns.map(({ label, value }) => `${label} ${kpiValue(value, 1)}`).join(", ");
      case "segments": {
        const { total, scale, past } = segmentsState(spec);
        const parts = spec.parts.map(({ label, value }) => `${label} ${kpiValue(value, 1)}`).join(", ");
        const unit = spec.unit ? ` ${spec.unit}` : "";
        const state = past ? `, past ${past}` : "";
        return `"${spec.label}" ${parts}${spec.max !== undefined ? ` of ${kpiValue(spec.max, 1)}${unit} (${Math.round((total / scale) * 100)}%${state})` : `${unit}${state ? ` (${state.slice(2)})` : ""}`}`;
      }
      case "card":
        return `"${spec.title}", ${spec.rows.length} row${spec.rows.length === 1 ? "" : "s"}${spec.footer ? `, footer "${spec.footer}"` : ""}`;
      case "dashboard":
        return [
          `"${spec.title}"${spec.status ? ` ${spec.status.label}` : ""}`,
          ...spec.kpis.map(({ label, value }) => `${label} ${kpiValue(value, 1)}`),
          ...(spec.bar ? [`a bar of ${spec.bar.parts.length} part${spec.bar.parts.length === 1 ? "" : "s"}`] : []),
          ...(spec.table ? [`a table of ${spec.table.rows.length} row${spec.table.rows.length === 1 ? "" : "s"}`] : []),
          ...(spec.chart ? [`a chart of ${spec.chart.values.length} values`] : []),
          ...(spec.events?.length ? [`${spec.events.length} event${spec.events.length === 1 ? "" : "s"}`] : []),
        ].join(", ");
    }
  })();
  const color = "color" in spec && COLOR_KINDS.includes(spec.kind) ? spec.color : undefined;
  const confetti = "celebrate" in spec && spec.celebrate ? ", with confetti" : "";
  return `${spec.kind} ${what}${color ? ` (${color})` : ""}${confetti}`;
}
