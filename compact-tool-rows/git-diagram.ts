// Git Dots Status Design System renderer for pi-display.
// Renders 2-line connected git dot diagrams under git `run` rows, mobile-Rex friendly (<= 36-40 cols).
// Each animation matches its situation:
//   - commit / push / pull: directional non-linear wire wave into white-shimmer landing dot
//   - merge: both rails flow simultaneously in two colours and fuse into `success` at `◆`
//   - conflict / rejected / forced: damped in-place warning/error flash (never a forward sweep)
// All colours come from rowTheme(theme) + blend(..., "srgb") + emphasisColor(theme); zero RGB literals.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { blend, emphasisColor } from "./drawing.ts";
import type { GitCommandSpec, GitOutcome } from "./git-diagram-format.ts";

type Color = Theme["colors"][keyof Theme["colors"]];

const MATERIALIZE_MS = 180;
const SETTLE_MS = 500;
const STAGGER_MS = 90;
const WIRE_CELL_MS = 40;
const FLASH_DUR_MS = 740;
const WIRE_PERIOD_MS = 1_300;
const DOT_BREATH_MS = 1_300;
const TEXT_BREATH_MS = 2_000;
const NARROW_WIDTH = 56;

/** Maximum time (ms) a git diagram stays animated after a command finishes. */
export const GIT_DIAGRAM_SETTLE_MS = MATERIALIZE_MS + SETTLE_MS + STAGGER_MS * 2 + 55;

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const easeOutCubic = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const easeInOutSine = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
const easeOutQuart = (t: number) => 1 - (1 - clamp01(t)) ** 4;
const sinePulse = (now: number, periodMs: number) => (Math.sin((now / periodMs) * 2 * Math.PI) + 1) / 2;

function mix3(a: Color, b: Color, c: Color, t: number): Color {
  const u = clamp01(t);
  return u <= 0.5 ? blend(a, b, u * 2, "srgb") : blend(b, c, (u - 0.5) * 2, "srgb");
}

function styled(theme: Theme, color: Color, text: string, bold = false): string {
  return theme.style(text, bold ? { fg: color, bold: true } : { fg: color });
}

function breatheStatus(text: string, now: number, theme: Theme): string {
  const col = blend(theme.colors.dim, theme.colors.accent, 0.55 * sinePulse(now, TEXT_BREATH_MS), "srgb");
  return styled(theme, col, text);
}

function pendingDot(now: number, theme: Theme, periodMs = DOT_BREATH_MS): string {
  return styled(theme, blend(theme.colors.border, theme.colors.accent, sinePulse(now, periodMs), "srgb"), "○");
}

/**
 * Damped in-place alert flash for conflicts, rejections, failures, and forced updates.
 * Two calm beats (~1.6 Hz, below the 2 Hz cap) decaying smoothly to rest — never a forward sweep.
 */
function flashAlert(glyph: string, alertColor: Color, settleMs: number, theme: Theme): string {
  if (settleMs < 0) return styled(theme, theme.colors.border, glyph);
  if (settleMs >= FLASH_DUR_MS) return styled(theme, alertColor, glyph);
  const u = settleMs / FLASH_DUR_MS;
  // Two damped beats: peaks near u = 0.08 and u = 0.52, settling cleanly to 0 at u = 1.0
  const envelope = (1 - u) ** 1.35;
  const beat = Math.pow(Math.abs(Math.cos(u * Math.PI * 1.5)), 1.6);
  const k = clamp01(envelope * (0.35 + 0.65 * beat));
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

function diffMicroBar(added: number, deleted: number, theme: Theme, cells = 4): string {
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
  now: number,
  settleMs: number,
  width: number,
  theme: Theme,
): string[] {
  const { border, accent, success, warning, error, dim, text, syntaxKeyword } = theme.colors;
  const refColor = syntaxKeyword ?? text;
  const narrow = width < NARROW_WIDTH;
  const ind = narrow ? "  " : "      ";
  const st = running ? -1 : settleMs;
  const out = outcome ?? { kind: "ok" };
  const branch = out.branch || spec.branch || "main";
  const remoteRef = spec.branch ? `${spec.remote}/${spec.branch}` : `${spec.remote}/${branch}`;

  if (spec.op === "commit") {
    const hist = narrow ? "●" : "●──●";
    const subInd = narrow ? "   " : "      ";
    if (running) {
      const wire = travelWire(2, now, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, hist)}${wire}${pendingDot(now, theme, 1_200)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}${subInd}${styled(theme, border, "╰─")} ${breatheStatus("committing…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      // In-place error flash (no forward sweep)
      const r1 = `${ind}${styled(theme, border, hist)}${flashAlert("──✗", error, st, theme)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, out.note ?? "commit failed")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const dotCol = spec.forced ? warning : success;
    const hash = out.hash ? `  ${styled(theme, dim, out.hash)}` : "";
    const landed = spec.forced
      ? flashAlert("──●", warning, st, theme)
      : landChain(1, dotCol, st, theme);
    const r1 = `${ind}${styled(theme, border, hist)}${landed}  ${styled(theme, refColor, branch)}${hash}`;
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
      const wire = travelWire(wireLen, now, theme, false, "━");
      const r1 = narrow
        ? `${ind}${styled(theme, accent, srcDots)} ${wire}${styled(theme, accent, "▸")} ${pendingDot(now, theme)}  ${styled(theme, dim, remoteRef)}`
        : `${ind}${styled(theme, refColor, branch)}  ${styled(theme, accent, srcDots)} ${wire}${styled(theme, accent, "▸")} ${pendingDot(now, theme)}  ${styled(theme, dim, remoteRef)}`;
      const r2 = narrow
        ? `${ind}${styled(theme, refColor, branch)} · ${breatheStatus(spec.op === "chained" ? "pushing…" : "writing objects…", now, theme)}`
        : `${ind}      ${breatheStatus(spec.op === "chained" ? "committing & pushing…" : "writing objects…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "rejected" || out.kind === "error") {
      // In-place error flash on broken wire & gutter (never a forward sweep)
      const broken = narrow ? "─✗─" : "──✗───";
      const r1 = narrow
        ? `${ind}${styled(theme, text, srcDots)} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, "○")}  ${styled(theme, dim, remoteRef)}`
        : `${ind}${styled(theme, refColor, branch)}  ${styled(theme, text, srcDots)} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, "○")}  ${styled(theme, dim, remoteRef)}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, `✗ ${out.note ?? "rejected"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "forced") {
      // In-place warning flash on ▲ wire and tip (caution, not a green sweep)
      const warnWire = narrow ? "─▲▸" : "──▲──▸";
      const r1 = narrow
        ? `${ind}${styled(theme, warning, srcDots)} ${flashAlert(warnWire, warning, st, theme)} ${flashAlert("●", warning, st, theme)}  ${styled(theme, refColor, remoteRef)}`
        : `${ind}${styled(theme, refColor, branch)}  ${styled(theme, warning, srcDots)} ${flashAlert(warnWire, warning, st, theme)} ${flashAlert("●", warning, st, theme)}  ${styled(theme, refColor, remoteRef)}`;
      const detail = out.range && !narrow
        ? `${styled(theme, warning, "▲ forced update")} ${styled(theme, dim, `· ${out.range}`)}`
        : `${styled(theme, warning, "▲ forced")} ${styled(theme, dim, `· ${branch}`)}`;
      const r2 = narrow ? `${ind}${detail}` : `${ind}      ${detail}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const okWire = landWire(wireLen, success, st, theme) + landDot("▸", success, st - wireLen * WIRE_CELL_MS, theme);
    const landedTip = landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme);
    const r1 = narrow
      ? `${ind}${styled(theme, border, srcDots)} ${okWire} ${landedTip}  ${styled(theme, refColor, remoteRef)}`
      : `${ind}${styled(theme, refColor, branch)}  ${styled(theme, border, srcDots)} ${okWire} ${landedTip}  ${styled(theme, refColor, remoteRef)}`;
    const detail = narrow
      ? `${branch} · ${out.note ?? "fast-forward"}`
      : out.range ? `${out.range} · ${out.note ?? "fast-forward"}` : (out.note ?? "fast-forward");
    const r2 = narrow ? `${ind}${styled(theme, dim, detail)}` : `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "pull") {
    const srcDots = narrow ? "●──●" : "●──●──●";
    const wireLen = narrow ? 3 : 5;
    if (running) {
      const wire = travelWire(wireLen, now, theme, true, "━");
      const r1 = narrow
        ? `${ind}${pendingDot(now, theme)} ${styled(theme, accent, "◂")}${wire} ${styled(theme, accent, srcDots)}  ${styled(theme, dim, remoteRef)}`
        : `${ind}${styled(theme, refColor, branch)}  ${pendingDot(now, theme)} ${styled(theme, accent, "◂")}${wire} ${styled(theme, accent, srcDots)}  ${styled(theme, dim, remoteRef)}`;
      const r2 = narrow
        ? `${ind}${styled(theme, refColor, branch)} · ${breatheStatus(spec.isPull ? "receiving…" : "fetching…", now, theme)}`
        : `${ind}      ${breatheStatus(spec.isPull ? "receiving objects…" : "fetching remote refs…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "merge") {
      // Converging colour fusion on both rails meeting at `◆`
      const topRail = narrow ? "○─────" : "○──○────────";
      const botRail = narrow ? "╰──○──╯" : "╰──○──○──╯";
      const botPad = narrow ? "" : "   ";
      const r1 = `${ind}${mergeFusionRail(topRail, accent, success, border, st, theme)}${landDot("◆", success, st - topRail.length * 24, theme)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}${botPad}${mergeFusionRail(botRail, refColor, success, border, st, theme)}  ${styled(theme, dim, remoteRef)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      const broken = narrow ? "─✗─" : "──✗───";
      const r1 = narrow
        ? `${ind}${styled(theme, border, "○")} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, srcDots)}  ${styled(theme, dim, remoteRef)}`
        : `${ind}${styled(theme, refColor, branch)}  ${styled(theme, border, "○")} ${flashAlert(broken, error, st, theme)} ${styled(theme, border, srcDots)}`;
      const r2 = `${ind}${flashAlert("▌", error, st, theme)} ${styled(theme, error, `✗ ${out.note ?? "fetch failed"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const okWire = landDot("◂", success, st - wireLen * WIRE_CELL_MS, theme) + landWire(wireLen, success, st, theme, "─", true);
    const landedTip = landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme);
    const r1 = narrow
      ? `${ind}${landedTip} ${okWire} ${styled(theme, border, srcDots)}  ${styled(theme, refColor, remoteRef)}`
      : `${ind}${styled(theme, refColor, branch)}  ${landedTip} ${okWire} ${styled(theme, border, srcDots)}  ${styled(theme, refColor, remoteRef)}`;
    const detail = narrow
      ? `${branch} · ${out.note ?? "synced"}`
      : out.range ? `${out.range} · ${out.note ?? "synced"}` : (out.note ?? "synced");
    const r2 = narrow ? `${ind}${styled(theme, dim, detail)}` : `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "branch") {
    const parent = narrow ? "○──●" : "○──○──●";
    const forkPad = narrow ? "   " : "      ";
    if (running) {
      const arm = travelWire(2, now, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, parent)}  ${styled(theme, dim, "HEAD")}`;
      const r2 = `${ind}${forkPad}${styled(theme, border, "╰")}${arm}${pendingDot(now, theme)}  ${styled(theme, refColor, branch)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const r1 = `${ind}${styled(theme, border, parent)}  ${styled(theme, dim, "base")}`;
    const r2 = `${ind}${forkPad}${landWire(1, border, st, theme, "╰")}${landWire(2, success, st - 40, theme)}${landDot("●", success, st - 120, theme)}  ${styled(theme, refColor, branch)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "rebase") {
    const topMerge = narrow ? "○─────" : "○──○────────";
    const botMerge = narrow ? "╰──○──╯" : "╰──○──○──╯";
    const botPad = narrow ? "" : "   ";
    if (running) {
      if (spec.isMerge) {
        const topWire = travelWire(narrow ? 4 : 6, now, theme, false, "─");
        const botArm = travelWire(2, now + 180, theme, false, "─");
        const r1 = narrow
          ? `${ind}${styled(theme, border, "○")}${topWire}${styled(theme, border, "─")}${pendingDot(now, theme)}  ${styled(theme, refColor, "HEAD")}`
          : `${ind}${styled(theme, border, "○──○──")}${topWire}${pendingDot(now, theme)}  ${styled(theme, refColor, "HEAD")}  ${styled(theme, accent, "merging…")}`;
        const r2 = narrow
          ? `${ind}${styled(theme, border, "╰──○")}${botArm}${styled(theme, border, "╯")}  ${styled(theme, refColor, branch)}`
          : `${ind}   ${styled(theme, border, "╰──○──○")}${botArm}${styled(theme, border, "╯")}  ${styled(theme, refColor, branch)}`;
        return [fit(r1, width), fit(r2, width)];
      }
      const base = narrow ? "○" : "○──○";
      const w1 = travelWire(2, now, theme, false, "─");
      const w2 = travelWire(2, now + 400, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, base)}${w1}${pendingDot(now, theme)}${w2}${pendingDot(now + 400, theme)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}${botPad}${styled(theme, border, "╰──○──○")}  ${breatheStatus("replaying…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "conflict") {
      // Damped warning flash in place on ▲ (never a forward sweep!)
      const base = narrow ? "○" : "○──○";
      const r1 = `${ind}${styled(theme, border, `${base}──`)}${flashAlert("▲", warning, st, theme)}${styled(theme, border, "──○")}  ${flashAlert("conflict", warning, st, theme)}`;
      const r2 = `${ind}${botPad}${styled(theme, border, "╰──·──○")}  ${styled(theme, dim, out.note ?? "paused")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (spec.isMerge || out.kind === "merge") {
      // Converging colour fusion: top `accent` + bottom `syntaxKeyword` fuse into `success` at `◆`
      const joinDelay = topMerge.length * 24;
      const r1 = `${ind}${mergeFusionRail(topMerge, accent, success, border, st, theme)}${landDot("◆", success, st - joinDelay, theme)}  ${styled(theme, refColor, "HEAD")}${!narrow && out.hash ? `  ${styled(theme, dim, out.hash)}` : ""}`;
      const r2 = `${ind}${botPad}${mergeFusionRail(botMerge, refColor, success, border, st, theme)}  ${styled(theme, dim, narrow ? branch : `merged ${branch}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const base = narrow ? "○" : "○──○";
    const r1 = `${ind}${styled(theme, border, base)}${landChain(2, success, st, theme)}  ${styled(theme, refColor, branch)}`;
    const r2 = `${ind}${botPad}${styled(theme, border, "╰──·──·")}  ${styled(theme, dim, narrow ? "rebased" : "retired old lane")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  // PR (`gh pr ...`)
  const prTag = out.prNumber ? `PR #${out.prNumber}` : "PR";
  const prWireLen = narrow ? 3 : 4;
  if (running) {
    const wire = travelWire(prWireLen, now, theme, false, "─");
    const r1 = `${ind}${styled(theme, border, "●──●")} ${wire}${styled(theme, accent, "▸")} ${pendingDot(now, theme)}  ${styled(theme, text, prTag)}`;
    const r2 = narrow
      ? `${ind}${breatheStatus(spec.isMerge ? "merging PR…" : "updating PR…", now, theme)}`
      : `${ind}      ${breatheStatus(spec.isMerge ? "merging pull request…" : "updating pull request…", now, theme)}`;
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
