// Git Dots Status Design System renderer for pi-tatui.
// Renders 2-line connected git dot diagrams under git `run` rows, mobile-Rex friendly (<= 36-40 cols).
// Each animation matches its situation:
//   - commit / push / pull: directional wire wave into a landing dot
//   - merge: both rails flow simultaneously into `◆`
//   - push, pull, merge and rebase land on a spring once tui has loaded; a commit's dot lands with a white
//     shimmer, with tui or without
//   - conflict / rejected / forced: damped in-place warning/error flash (never a forward sweep)
// All colours come from rowTheme(theme) + blend(..., "srgb") + emphasisColor(theme); zero RGB literals.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { landsAtOnce, loopMs } from "../tui-bridge/frame-clock.ts";
import { loadedTui, paintFrame } from "../tui-bridge/paint-frame.ts";
import { blend, emphasisColor } from "./drawing.ts";
import type { GitCommandSpec, GitOutcome } from "./git-diagram-format.ts";

type Color = Theme["colors"][keyof Theme["colors"]];

const MATERIALIZE_MS = 180;
const SETTLE_MS = 500;
const STAGGER_MS = 90;
const WIRE_CELL_MS = 40;
const FLASH_DUR_MS = 740;
const WIRE_PERIOD_MS = 1_300;
const NARROW_WIDTH = 56;
/**
 * The landing timings above are drawn this many times faster, so the slowest landing (an alert flash,
 * 730 ms at 1×) is still by 292 ms: product motion stays under 300 ms (ui-craft motion.md §4) on a
 * command run many times a day.
 */
const LANDING_SPEED = 2.5;

/** Maximum time (ms) a git diagram stays animated after a command finishes. */
export const GIT_DIAGRAM_SETTLE_MS = Math.ceil(FLASH_DUR_MS / LANDING_SPEED);

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const easeOutCubic = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const easeInOutSine = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
const easeOutQuart = (t: number) => 1 - (1 - clamp01(t)) ** 4;

function mix3(a: Color, b: Color, c: Color, t: number): Color {
  const u = clamp01(t);
  return u <= 0.5 ? blend(a, b, u * 2, "srgb") : blend(b, c, (u - 0.5) * 2, "srgb");
}

function styled(theme: Theme, color: Color, text: string, bold = false): string {
  return theme.style(text, bold ? { fg: color, bold: true } : { fg: color });
}

// While a command runs, only the wire moves: its status text and its target dot hold still, so one
// thing on the row says "in progress". The text names what was run, never a phase git has not printed.
function statusText(text: string, theme: Theme): string {
  return styled(theme, theme.colors.dim, text);
}

function pendingDot(theme: Theme): string {
  return styled(theme, theme.colors.border, "○");
}

/**
 * In-place alert flash for conflicts, rejections, failures, and forced updates: one flash from the
 * emphasis colour that eases to the alert colour — never a forward sweep.
 */
function flashAlert(glyph: string, alertColor: Color, settleMs: number, theme: Theme): string {
  if (settleMs < 0) return styled(theme, theme.colors.border, glyph);
  if (settleMs >= FLASH_DUR_MS) return styled(theme, alertColor, glyph);
  const u = settleMs / FLASH_DUR_MS;
  const k = clamp01((1 - u) ** 1.35);
  const col = blend(alertColor, emphasisColor(theme), k * 0.85, "srgb");
  return styled(theme, col, glyph, k > 0.45);
}

/**
 * Merge-fusion rail: animates a converging branch/main rail cell-by-cell from its source colour
 * (`startColor`, e.g. `accent` or `syntaxKeyword`) through a brief white crest into `mergedColor`
 * (`success`), then relaxes gently toward `restColor` (`border` or `success`).
 */
function mergeFusionRail(
  text: string,
  startColor: Color,
  mergedColor: Color,
  restColor: Color,
  settleMs: number,
  theme: Theme,
): string {
  const chars = [...text];
  const emphasis = emphasisColor(theme);
  const cellDelay = 28;
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const localMs = settleMs - i * cellDelay;
    if (localMs <= 0) {
      out += styled(theme, startColor, ch);
    } else if (localMs < 200) {
      const k = easeInOutSine(localMs / 200);
      const col = mix3(startColor, emphasis, mergedColor, k);
      const g = ch === "─" && k > 0.35 && k < 0.72 ? "━" : ch;
      out += styled(theme, col, g, k > 0.35 && k < 0.72);
    } else if (localMs < 200 + SETTLE_MS) {
      const k = easeOutQuart((localMs - 200) / SETTLE_MS);
      out += styled(theme, blend(mergedColor, restColor, k, "srgb"), ch);
    } else {
      out += styled(theme, restColor, ch);
    }
  }
  return out;
}

function travelWire(length: number, now: number, theme: Theme, reverse = false, glyph = "━"): string {
  const { border, accent, syntaxType } = theme.colors;
  const emphasis = emphasisColor(theme);
  const progress = (now % WIRE_PERIOD_MS) / WIRE_PERIOD_MS;
  const span = length + 3.6;
  let pos = progress * span - 1.2;
  if (reverse) pos = length - 1 - pos;
  let out = "";
  for (let i = 0; i < length; i++) {
    const dist = i - pos;
    const intensity = Math.exp(-(dist * dist) / 2.6);
    let col = mix3(border, accent, syntaxType ?? accent, intensity);
    if (intensity > 0.78) {
      col = blend(col, emphasis, easeInOutSine((intensity - 0.78) / 0.22) * 0.65, "srgb");
    }
    out += styled(theme, col, glyph, intensity > 0.7);
  }
  return out;
}

/** The landing is replayed from the finish in steps this long, the size of a frame at 60 fps. */
const LANDING_STEP_MS = 16;

/** A box-line cell by which of its halves are heavy: `─`, `╾` (left), `╼` (right) or `━`. It sits on the centre line, as `●` and `▸` do. */
const HALF_LINE = ["─", "╾", "╼", "━"];

/**
 * A push or pull wire in box lines, measured in half cells: `heavy(half)` says whether a half is drawn
 * heavy, `color(cell)` colours a cell. `half` and `cell` count along the travel direction, so a
 * `reverse` wire runs right to left.
 */
function halfWire(cells: number, heavy: (half: number) => boolean, color: (cell: number) => Color, theme: Theme, reverse: boolean): string {
  let out = "";
  for (let screen = 0; screen < cells; screen++) {
    const cell = reverse ? cells - 1 - screen : screen;
    // On screen, a cell's left half comes first along a forward wire and second along a reverse one.
    const [left, right] = reverse ? [2 * cell + 1, 2 * cell] : [2 * cell, 2 * cell + 1];
    out += styled(theme, color(cell), HALF_LINE[(heavy(left) ? 1 : 0) | (heavy(right) ? 2 : 0)]);
  }
  return out;
}

/**
 * The running wire: a heavy segment one cell long slides along the line half a cell at a time, on
 * today's period, and lights the cells it passes from border to accent.
 */
function travelHalves(cells: number, now: number, theme: Theme, reverse: boolean): string {
  const halves = cells * 2;
  const pos = ((now % WIRE_PERIOD_MS) / WIRE_PERIOD_MS) * (halves + 7.2) - 2.4;
  const glow = (cell: number) => Math.max(...[2 * cell, 2 * cell + 1].map((half) => Math.exp(-((half - pos) ** 2) / 5)));
  return halfWire(cells, (half) => half === Math.floor(pos) || half === Math.floor(pos) + 1, (cell) => blend(theme.colors.border, theme.colors.accent, glow(cell), "srgb"), theme, reverse);
}

/**
 * Where a wire's landing is `settleMs` after the command finished: `head` is how many half cells the
 * fill has crossed, `tip` how far the end dot has landed, 0 to 1. A tui spring carries the fill and a
 * tui transition lands the tip; both are replayed from the finish on each draw, so a frame depends
 * only on its time, whenever pi draws it. From GIT_DIAGRAM_SETTLE_MS on it is at rest.
 */
function wireLanding(halves: number, settleMs: number): { head: number; tip: number } {
  const tui = loadedTui();
  if (!tui || settleMs >= GIT_DIAGRAM_SETTLE_MS) return { head: halves, tip: 1 };
  const head = tui.createSpring(0, { stiffness: 320, damping: 30 });
  const tip = tui.createTransition(0, { duration: TIP_LANDING_MS });
  const frame = paintFrame(tui, tui.createCells(1, 1), tui.createStyles());
  head.to(halves);
  for (let time = 0; ; time = Math.min(settleMs, time + LANDING_STEP_MS)) {
    frame.time = time;
    head.update(frame);
    // The tip starts a tenth of the wire before its end, and never later than half a cell before: on a
    // long merge or rebase rail it would else still be landing at 300 ms. Push (10) and pull (6) start at one half.
    if (head.value >= halves - Math.max(1, halves / 10)) tip.to(1);
    tip.update(frame);
    if (time >= settleMs) break;
  }
  return { head: head.value, tip: tip.value };
}
/** How long the end dot takes to land once the fill is half a cell from it: the fill gets there at about 175 ms, so the tip is still by 275 ms. */
const TIP_LANDING_MS = 100;

/**
 * The landing wire: the fill's front is heavy for one cell, `━`, and the line behind it eases back
 * to `─`. Behind the front the colour eases from accent to success; ahead of it, border. Once the
 * end dot has landed, the wire is a plain `─` line in success.
 */
function landHalves(cells: number, landing: { head: number; tip: number }, theme: Theme, reverse: boolean): string {
  const { border, accent, success } = theme.colors;
  return halfWire(
    cells,
    (half) => landing.tip < 1 && half + 0.5 < landing.head && half + 0.5 > landing.head - 2,
    (cell) => {
      const behind = landing.head - (2 * cell + 1);
      return behind <= 0 ? border : blend(blend(accent, success, Math.min(1, behind / 4), "srgb"), success, landing.tip, "srgb");
    },
    theme,
    reverse,
  );
}

/** The end dot of a wire: a pending circle until the fill reaches it, then a dot that eases from accent to `restColor`. */
function landedTipDot(landing: { tip: number }, restColor: Color, theme: Theme): string {
  return landing.tip > 0 ? styled(theme, blend(theme.colors.accent, restColor, landing.tip, "srgb"), "●") : pendingDot(theme);
}

/**
 * A branch, merge or rebase rail in the push wire's line family. Each `─` in `template` is a wire
 * cell, counted along the rail and drawn as halfWire draws one; any other character is a node or a
 * bend, drawn by `node(char, halvesBefore)`, where `halvesBefore` is how much wire lies before it.
 */
function railWire(template: string, heavy: (half: number) => boolean, color: (cell: number) => Color, node: (char: string, halvesBefore: number) => string, theme: Theme): string {
  let cell = 0;
  let out = "";
  for (const char of template) {
    if (char !== "─") {
      out += node(char, 2 * cell);
      continue;
    }
    out += styled(theme, color(cell), HALF_LINE[(heavy(2 * cell) ? 1 : 0) | (heavy(2 * cell + 1) ? 2 : 0)]);
    cell++;
  }
  return out;
}
const railCells = (template: string) => [...template].filter((char) => char === "─").length;

/**
 * A rail while its command runs: the push wire's pulse slides along it half a cell at a time. Its
 * nodes and bends hold still in border; a node still to land (`●` or `◆` in the template) shows pending.
 */
function railPulse(template: string, now: number, theme: Theme): string {
  const halves = railCells(template) * 2;
  const pos = ((now % WIRE_PERIOD_MS) / WIRE_PERIOD_MS) * (halves + 7.2) - 2.4;
  const glow = (cell: number) => Math.max(...[2 * cell, 2 * cell + 1].map((half) => Math.exp(-((half - pos) ** 2) / 5)));
  return railWire(
    template,
    (half) => half === Math.floor(pos) || half === Math.floor(pos) + 1,
    (cell) => blend(theme.colors.border, theme.colors.accent, glow(cell), "srgb"),
    (char) => (char === "●" || char === "◆" ? pendingDot(theme) : styled(theme, theme.colors.border, char)),
    theme,
  );
}

/**
 * A rail landing (merge and rebase, "flow"): the push wire's spring front crosses it, easing the wire
 * behind it from accent to success. A `●` in the template is a replayed commit that lands as the front
 * passes it; the `◆` at the end lands with the tip. Other nodes and bends stay in border.
 */
function railLanding(template: string, settleMs: number, theme: Theme): string {
  const { border, accent, success } = theme.colors;
  const halves = railCells(template) * 2;
  const landing = wireLanding(halves, settleMs);
  return railWire(
    template,
    (half) => landing.tip < 1 && half + 0.5 < landing.head && half + 0.5 > landing.head - 2,
    (cell) => {
      const behind = landing.head - (2 * cell + 1);
      return behind <= 0 ? border : blend(blend(accent, success, Math.min(1, behind / 4), "srgb"), success, landing.tip, "srgb");
    },
    (char, before) => {
      if (char === "◆") return landing.tip > 0 ? styled(theme, blend(accent, success, landing.tip, "srgb"), "◆") : pendingDot(theme);
      if (char === "●") return landing.head >= before - 0.5 ? styled(theme, blend(accent, success, landing.tip, "srgb"), "●") : pendingDot(theme);
      return styled(theme, border, char);
    },
    theme,
  );
}

/** How long a new branch's tip takes to land, and the arm's last cell stays heavy ("quiet": no front travels). */
const BRANCH_TIP_MS = 140;

/** A new branch's arm as it lands: the arm stays a border line; only its last cell is heavy for a moment while the tip lands. */
function branchLanding(armCells: number, settleMs: number, theme: Theme): string {
  const { border, accent, success } = theme.colors;
  const k = easeOutCubic(settleMs / BRANCH_TIP_MS);
  const last = settleMs < BRANCH_TIP_MS ? styled(theme, blend(accent, border, k, "srgb"), "━") : styled(theme, border, "─");
  return `${styled(theme, border, `╰${"─".repeat(armCells - 1)}`)}${last}${styled(theme, blend(accent, success, k, "srgb"), "●")}`;
}

function landWire(length: number, restColor: Color, settleMs: number, theme: Theme, char = "─", reverse = false): string {
  const { border, accent, syntaxType } = theme.colors;
  const emphasis = emphasisColor(theme);
  const midColor = restColor === border ? accent : blend(restColor, syntaxType ?? accent, 0.35, "srgb");
  let out = "";
  for (let idx = 0; idx < length; idx++) {
    const stepI = reverse ? length - 1 - idx : idx;
    const localMs = settleMs - stepI * WIRE_CELL_MS;
    if (localMs <= 0) {
      out += styled(theme, border, char);
    } else if (localMs < MATERIALIZE_MS) {
      const k = easeInOutSine(localMs / MATERIALIZE_MS);
      const glyph = char === "─" && k > 0.78 ? "━" : char;
      out += styled(theme, mix3(border, accent, emphasis, k), glyph, k > 0.65);
    } else if (localMs < MATERIALIZE_MS + SETTLE_MS) {
      const k = easeOutQuart((localMs - MATERIALIZE_MS) / SETTLE_MS);
      const glyph = char === "─" && k < 0.14 ? "━" : char;
      out += styled(theme, mix3(emphasis, midColor, restColor, k), glyph, k < 0.25);
    } else {
      out += styled(theme, restColor, char);
    }
  }
  return out;
}

function landDot(glyph: string, restColor: Color, settleMs: number, theme: Theme): string {
  const { border } = theme.colors;
  const emphasis = emphasisColor(theme);
  if (settleMs < 0) return styled(theme, border, "·");
  if (settleMs < MATERIALIZE_MS) {
    const k = easeOutCubic(settleMs / MATERIALIZE_MS);
    const ch = k < 0.28 ? "·" : glyph;
    return styled(theme, blend(border, emphasis, k, "srgb"), ch, k > 0.55);
  }
  if (settleMs < MATERIALIZE_MS + SETTLE_MS) {
    const k = easeOutCubic((settleMs - MATERIALIZE_MS) / SETTLE_MS);
    return styled(theme, blend(emphasis, restColor, k, "srgb"), glyph, k < 0.35);
  }
  return styled(theme, restColor, glyph);
}

function landChain(count: number, restColor: Color, settleMs: number, theme: Theme, glyph = "●"): string {
  let out = "";
  for (let i = 0; i < count; i++) {
    const localMs = settleMs - i * STAGGER_MS;
    out += landWire(2, theme.colors.border, localMs, theme) + landDot(glyph, restColor, localMs - 55, theme);
  }
  return out;
}

/** `cells` cells split between added (green) and deleted (red) lines, each side at least one cell when it has any. */
export function diffMicroBar(added: number, deleted: number, theme: Theme, cells = 4): string {
  const total = Math.max(1, added + deleted);
  let addC = Math.max(added > 0 ? 1 : 0, Math.round((cells * added) / total));
  let delC = cells - addC;
  if (deleted > 0 && delC === 0) {
    delC = 1;
    addC = Math.max(0, cells - 1);
  }
  return styled(theme, theme.colors.success, "━".repeat(addC)) + styled(theme, theme.colors.error, "━".repeat(delC));
}

function fit(line: string, width: number): string {
  return truncateToWidth(line, Math.max(1, width), "…");
}

/**
 * Render the 2-line Git Dots Status diagram under a git `run` row.
 * Mobile-Rex friendly (`width < 56`): uses compact 2-dot rails, 2-space indent, and splits
 * source/target metadata across the 2 lines so the rightmost token is never cut off at 36-40 cols.
 */
export function renderGitDiagram(
  spec: GitCommandSpec,
  outcome: GitOutcome | undefined,
  running: boolean,
  at: number,
  sinceEndMs: number,
  width: number,
  theme: Theme,
): string[] {
  // Reduced or no motion: the wire holds still and a finished diagram is drawn landed.
  const now = loopMs(at);
  const settleMs = landsAtOnce() ? GIT_DIAGRAM_SETTLE_MS : sinceEndMs;
  const { border, accent, success, warning, error, dim, text, syntaxKeyword } = theme.colors;
  const refColor = syntaxKeyword ?? text;
  const narrow = width < NARROW_WIDTH;
  const ind = narrow ? "  " : "      ";
  const st = running ? -1 : settleMs * LANDING_SPEED;
  const out = outcome ?? { kind: "ok" };
  // With tui loaded, push and pull wires move half a cell at a time and land on a spring; without it, cell by cell.
  const sprung = loadedTui() !== undefined;
  const branch = out.branch || spec.branch;
  const branchLabel = branch ? `  ${styled(theme, refColor, branch)}` : "";
  // The row above already names the remote ("push  origin main"), and the branch when it was given.
  const showBranch = !spec.branch;
  const branchLead = showBranch && branch ? `${styled(theme, refColor, branch)}  ` : "";
  const branchNote = (note: string) => (showBranch && branch ? `${branch} · ${note}` : note);

  if (spec.op === "commit") {
    const hist = narrow ? "●" : "●──●";
    const subInd = narrow ? "   " : "      ";
    if (running) {
      const wire = travelWire(2, now, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, hist)}${wire}${pendingDot(theme)}${branchLabel}`;
      const r2 = `${ind}${subInd}${styled(theme, border, "╰─")} ${statusText("committing…", theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      // In-place error flash (no forward sweep)
      const r1 = `${ind}${styled(theme, border, hist)}${flashAlert("──✗", error, st, theme)}${branchLabel}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, out.note ?? "commit failed")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const dotCol = spec.forced ? warning : success;
    const hash = out.hash ? `  ${styled(theme, dim, out.hash)}` : "";
    const landed = spec.forced
      ? flashAlert("──●", warning, st, theme)
      : landChain(1, dotCol, st, theme);
    const r1 = `${ind}${styled(theme, border, hist)}${landed}${branchLabel}${hash}`;
    const hasStat = out.files !== undefined && ((out.added ?? 0) > 0 || (out.deleted ?? 0) > 0);
    const filesLbl = narrow ? `${out.files}f` : `${out.files} file${out.files === 1 ? "" : "s"}`;
    const statLine = hasStat
      ? `${styled(theme, dim, filesLbl)} ${styled(theme, success, `+${out.added ?? 0}`)} ${styled(theme, error, `-${out.deleted ?? 0}`)} ${diffMicroBar(out.added ?? 0, out.deleted ?? 0, theme)}`
      : styled(theme, dim, spec.forced ? "amended" : "committed");
    const r2 = `${ind}${subInd}${styled(theme, border, "╰─")} ${statLine}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "push" || spec.op === "chained") {
    const srcDots = narrow ? "●──●" : "●──●──●";
    const wireLen = narrow ? 3 : 5;
    if (running) {
      const wire = sprung ? travelHalves(wireLen, now, theme, false) : travelWire(wireLen, now, theme, false, "━");
      const r1 = narrow
        ? `${ind}${styled(theme, accent, srcDots)} ${wire}${styled(theme, accent, "▸")} ${pendingDot(theme)}`
        : `${ind}${branchLead}${styled(theme, accent, srcDots)} ${wire}${styled(theme, accent, "▸")} ${pendingDot(theme)}`;
      const status = spec.op === "chained" ? "committing & pushing…" : "pushing…";
      const r2 = narrow ? `${ind}${statusText(branchNote(status), theme)}` : `${ind}      ${statusText(status, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "rejected" || out.kind === "error") {
      // In-place error flash on broken wire & gutter (never a forward sweep)
      const broken = narrow ? "─✗─" : "──✗───";
      const r1 = narrow
        ? `${ind}${styled(theme, text, srcDots)} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, "○")}`
        : `${ind}${branchLead}${styled(theme, text, srcDots)} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, "○")}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, `✗ ${out.note ?? "rejected"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "forced") {
      // In-place warning flash on ▲ wire and tip (caution, not a green sweep)
      const warnWire = narrow ? "─▲▸" : "──▲──▸";
      const r1 = narrow
        ? `${ind}${styled(theme, warning, srcDots)} ${flashAlert(warnWire, warning, st, theme)} ${flashAlert("●", warning, st, theme)}`
        : `${ind}${branchLead}${styled(theme, warning, srcDots)} ${flashAlert(warnWire, warning, st, theme)} ${flashAlert("●", warning, st, theme)}`;
      const detail = out.range && !narrow
        ? `${styled(theme, warning, "▲ forced update")} ${styled(theme, dim, `· ${out.range}`)}`
        : `${styled(theme, warning, "▲ forced")}${branch ? ` ${styled(theme, dim, `· ${branch}`)}` : ""}`;
      const r2 = narrow ? `${ind}${detail}` : `${ind}      ${detail}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const landing = wireLanding(wireLen * 2, settleMs);
    const okWire = sprung
      ? landHalves(wireLen, landing, theme, false) + styled(theme, landing.head >= wireLen * 2 - 0.5 ? success : border, "▸")
      : landWire(wireLen, success, st, theme) + landDot("▸", success, st - wireLen * WIRE_CELL_MS, theme);
    const landedTip = sprung ? landedTipDot(landing, success, theme) : landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme);
    const r1 = narrow
      ? `${ind}${styled(theme, border, srcDots)} ${okWire} ${landedTip}`
      : `${ind}${branchLead}${styled(theme, border, srcDots)} ${okWire} ${landedTip}`;
    const detail = narrow
      ? branchNote(out.note ?? "fast-forward")
      : out.range ? `${out.range} · ${out.note ?? "fast-forward"}` : (out.note ?? "fast-forward");
    const r2 = narrow ? `${ind}${styled(theme, dim, detail)}` : `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (!running && out.kind === "conflict") {
    // Damped warning flash in place on ▲ (never a forward sweep!)
    const base = narrow ? "○" : "○──○";
    const r1 = `${ind}${styled(theme, border, `${base}──`)}${flashAlert("▲", warning, st, theme)}${styled(theme, border, "──○")}  ${flashAlert("conflict", warning, st, theme)}`;
    const r2 = `${ind}${narrow ? "" : "   "}${styled(theme, border, "╰──·──○")}  ${styled(theme, dim, out.note ?? "paused")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "pull") {
    const srcDots = narrow ? "●──●" : "●──●──●";
    const wireLen = narrow ? 3 : 5;
    if (running) {
      const wire = sprung ? travelHalves(wireLen, now, theme, true) : travelWire(wireLen, now, theme, true, "━");
      const r1 = narrow
        ? `${ind}${pendingDot(theme)} ${styled(theme, accent, "◂")}${wire} ${styled(theme, accent, srcDots)}`
        : `${ind}${branchLead}${pendingDot(theme)} ${styled(theme, accent, "◂")}${wire} ${styled(theme, accent, srcDots)}`;
      const status = spec.isPull ? "pulling…" : "fetching…";
      const r2 = narrow ? `${ind}${statusText(branchNote(status), theme)}` : `${ind}      ${statusText(status, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "merge") {
      // Both rails flow into `◆` on the spring; before tui, the colour fusion meeting at `◆`.
      const topRail = narrow ? "○─────" : "○──○────────";
      const botRail = narrow ? "╰──○──╯" : "╰──○──○──╯";
      const botPad = narrow ? "" : "   ";
      const top = sprung ? railLanding(`${topRail}◆`, settleMs, theme) : `${mergeFusionRail(topRail, accent, success, border, st, theme)}${landDot("◆", success, st - topRail.length * 24, theme)}`;
      const bottom = sprung ? railLanding(botRail, settleMs, theme) : mergeFusionRail(botRail, refColor, success, border, st, theme);
      const r1 = `${ind}${top}${branchLabel}`;
      const r2 = `${ind}${botPad}${bottom}  ${styled(theme, dim, "merged")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      const broken = narrow ? "─✗─" : "──✗───";
      const r1 = narrow
        ? `${ind}${styled(theme, border, "○")} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, srcDots)}`
        : `${ind}${branchLead}${styled(theme, border, "○")} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, srcDots)}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, `✗ ${out.note ?? "fetch failed"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const landing = wireLanding(wireLen * 2, settleMs);
    const okWire = sprung
      ? styled(theme, landing.head >= wireLen * 2 - 0.5 ? success : border, "◂") + landHalves(wireLen, landing, theme, true)
      : landDot("◂", success, st - wireLen * WIRE_CELL_MS, theme) + landWire(wireLen, success, st, theme, "─", true);
    const landedTip = sprung ? landedTipDot(landing, success, theme) : landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme);
    const r1 = narrow
      ? `${ind}${landedTip} ${okWire} ${styled(theme, border, srcDots)}`
      : `${ind}${branchLead}${landedTip} ${okWire} ${styled(theme, border, srcDots)}`;
    const detail = narrow
      ? branchNote(out.note ?? "synced")
      : out.range ? `${out.range} · ${out.note ?? "synced"}` : (out.note ?? "synced");
    const r2 = narrow ? `${ind}${styled(theme, dim, detail)}` : `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (!running && out.kind === "error" && (spec.op === "branch" || spec.op === "rebase")) {
    const r1 = `${ind}${styled(theme, border, narrow ? "○──●" : "○──○──●")}${flashAlert("──✗", error, st, theme)}`;
    const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, out.note ?? "failed")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "branch") {
    const parent = narrow ? "○──●" : "○──○──●";
    const forkPad = narrow ? "   " : "      ";
    // The arm is long enough for the pulse to read: 3 cells, 2 on a narrow pane.
    const armCells = narrow ? 2 : 3;
    if (running) {
      const arm = sprung ? railPulse(`╰${"─".repeat(armCells)}●`, now, theme) : `${styled(theme, border, "╰")}${travelWire(armCells, now, theme, false, "─")}${pendingDot(theme)}`;
      const r1 = `${ind}${styled(theme, border, parent)}  ${styled(theme, dim, "HEAD")}`;
      const r2 = `${ind}${forkPad}${arm}`;
      return [fit(r1, width), fit(r2, width)];
    }
    // A switch moves a pointer and copies nothing, so no front travels: only the new tip lands ("quiet").
    const arm = sprung
      ? branchLanding(armCells, settleMs, theme)
      : `${landWire(1, border, st, theme, "╰")}${landWire(armCells, success, st - 40, theme)}${landDot("●", success, st - 120, theme)}`;
    const r1 = `${ind}${styled(theme, border, parent)}  ${styled(theme, dim, "base")}`;
    const r2 = `${ind}${forkPad}${arm}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "rebase") {
    const topMerge = narrow ? "○─────" : "○──○────────";
    const botMerge = narrow ? "╰──○──╯" : "╰──○──○──╯";
    const botPad = narrow ? "" : "   ";
    // A rebase replays two commits onto the base: `●` marks them in the rail, pending until they land.
    const replay = narrow ? "○──●──●" : "○──○──●──●";
    if (running) {
      if (spec.isMerge) {
        // With tui, the pulse runs along both rails, the incoming branch's a little behind HEAD's.
        const top = sprung
          ? railPulse(`${topMerge}◆`, now, theme)
          : narrow
            ? `${styled(theme, border, "○")}${travelWire(4, now, theme, false, "─")}${styled(theme, border, "─")}${pendingDot(theme)}`
            : `${styled(theme, border, "○──○──")}${travelWire(6, now, theme, false, "─")}${pendingDot(theme)}`;
        const bottom = sprung
          ? railPulse(botMerge, now + 180, theme)
          : `${styled(theme, border, narrow ? "╰──○" : "╰──○──○")}${travelWire(2, now + 180, theme, false, "─")}${styled(theme, border, "╯")}`;
        const r1 = narrow
          ? `${ind}${top}  ${styled(theme, refColor, "HEAD")}`
          : `${ind}${top}  ${styled(theme, refColor, "HEAD")}  ${statusText("merging…", theme)}`;
        const r2 = `${ind}${botPad}${bottom}${branchLabel}`;
        return [fit(r1, width), fit(r2, width)];
      }
      const base = narrow ? "○" : "○──○";
      const top = sprung
        ? railPulse(replay, now, theme)
        : `${styled(theme, border, base)}${travelWire(2, now, theme, false, "─")}${pendingDot(theme)}${travelWire(2, now + 400, theme, false, "─")}${pendingDot(theme)}`;
      const r1 = `${ind}${top}${branchLabel}`;
      const r2 = `${ind}${botPad}${styled(theme, border, "╰──○──○")}  ${statusText("rebasing…", theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (spec.isMerge || out.kind === "merge") {
      // "Flow": with tui, both rails fill on the spring into `◆`; before it, the colour fusion meeting at `◆`.
      const joinDelay = topMerge.length * 24;
      const top = sprung ? railLanding(`${topMerge}◆`, settleMs, theme) : `${mergeFusionRail(topMerge, accent, success, border, st, theme)}${landDot("◆", success, st - joinDelay, theme)}`;
      const bottom = sprung ? railLanding(botMerge, settleMs, theme) : mergeFusionRail(botMerge, refColor, success, border, st, theme);
      const r1 = `${ind}${top}  ${styled(theme, refColor, "HEAD")}${!narrow && out.hash ? `  ${styled(theme, dim, out.hash)}` : ""}`;
      const r2 = `${ind}${botPad}${bottom}  ${styled(theme, dim, narrow && branch ? branch : `merged ${branch}`.trimEnd())}`;
      return [fit(r1, width), fit(r2, width)];
    }
    // "Flow": with tui, one front crosses the rail and lands each replayed commit as it passes.
    const base = narrow ? "○" : "○──○";
    const replayed = sprung ? railLanding(replay, settleMs, theme) : `${styled(theme, border, base)}${landChain(2, success, st, theme)}`;
    const r1 = `${ind}${replayed}${branchLabel}`;
    const r2 = `${ind}${botPad}${styled(theme, border, "╰──·──·")}  ${styled(theme, dim, narrow ? "rebased" : "retired old lane")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  // PR (`gh pr ...`)
  const prTag = out.prNumber ? `PR #${out.prNumber}` : "PR";
  const prWireLen = narrow ? 3 : 4;
  if (running) {
    const wire = travelWire(prWireLen, now, theme, false, "─");
    const r1 = `${ind}${styled(theme, border, "●──●")} ${wire}${styled(theme, accent, "▸")} ${pendingDot(theme)}  ${styled(theme, text, prTag)}`;
    const doing = spec.isMerge ? "merging" : spec.prAction === "create" ? "opening" : "updating";
    const r2 = narrow ? `${ind}${statusText(`${doing} PR…`, theme)}` : `${ind}      ${statusText(`${doing} pull request…`, theme)}`;
    return [fit(r1, width), fit(r2, width)];
  }
  if (out.kind === "error") {
    const broken = narrow ? "─✗─" : "──✗─";
    const r1 = `${ind}${styled(theme, border, "●──●")} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, "○")}  ${styled(theme, text, prTag)}`;
    const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, out.note ?? "failed")}`;
    return [fit(r1, width), fit(r2, width)];
  }
  const prGlyph = out.kind === "merge" ? "◆" : out.kind === "draft" ? "○" : "●";
  const prCol = out.kind === "draft" ? dim : success;
  const wire = out.kind === "merge"
    ? mergeFusionRail("─".repeat(prWireLen) + "▸", refColor, success, success, st, theme)
    : landWire(prWireLen, prCol, st, theme) + styled(theme, prCol, "▸");
  const r1 = `${ind}${styled(theme, border, "●──●")} ${wire} ${landDot(prGlyph, prCol, st - prWireLen * WIRE_CELL_MS - 55, theme)}  ${styled(theme, text, prTag)}`;
  const r2 = narrow ? `${ind}${styled(theme, dim, out.note ?? "done")}` : `${ind}      ${styled(theme, dim, out.note ?? "done")}`;
  return [fit(r1, width), fit(r2, width)];
}
