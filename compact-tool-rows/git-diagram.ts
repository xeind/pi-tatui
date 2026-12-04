// Git Dots Status Design System renderer for pi-display.
// Renders 2-line connected git dot diagrams under git `run` rows, mobile-Rex friendly (40-col safe).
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
 * Responsive for Mobile Rex (40 cols) and desktop (74+ cols): drops indent to 2 spaces below 56 cols
 * and keeps the graph rail first so trailing metadata truncates cleanly with `…`.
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
  const ind = width < NARROW_WIDTH ? "  " : "      ";
  const st = running ? -1 : settleMs;
  const out = outcome ?? { kind: "ok" };
  const branch = out.branch || spec.branch || "main";
  const remoteRef = spec.branch ? `${spec.remote}/${spec.branch}` : `${spec.remote}/${branch}`;

  if (spec.op === "commit") {
    if (running) {
      const wire = travelWire(2, now, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, "●──●")}${wire}${pendingDot(now, theme, 1_200)}  ${styled(theme, refColor, branch)}  ${styled(theme, accent, "committing…")}`;
      const r2 = `${ind}      ${styled(theme, border, "╰─")} ${breatheStatus("writing commit object…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      const r1 = `${ind}${styled(theme, border, "●──●")}${landWire(2, error, st, theme)}${landDot("✗", error, st - 55, theme)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}${styled(theme, error, "▌")} ${styled(theme, error, out.note ?? "commit failed")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const dotCol = spec.forced ? warning : success;
    const hash = out.hash ? `  ${styled(theme, dim, out.hash)}` : "";
    const r1 = `${ind}${styled(theme, border, "●──●")}${landChain(1, dotCol, st, theme)}  ${styled(theme, refColor, branch)}${hash}`;
    const hasStat = out.files !== undefined && ((out.added ?? 0) > 0 || (out.deleted ?? 0) > 0);
    const statLine = hasStat
      ? `${styled(theme, dim, `${out.files} file${out.files === 1 ? "" : "s"}`)}  ${styled(theme, success, `+${out.added ?? 0}`)} ${styled(theme, error, `-${out.deleted ?? 0}`)}  ${diffMicroBar(out.added ?? 0, out.deleted ?? 0, theme)}`
      : styled(theme, dim, spec.forced ? "amended" : "committed");
    const r2 = `${ind}      ${styled(theme, border, "╰─")} ${statLine}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "push" || spec.op === "chained") {
    const wireLen = width < NARROW_WIDTH ? 3 : 5;
    if (running) {
      const wire = travelWire(wireLen, now, theme, false, "━");
      const r1 = `${ind}${styled(theme, refColor, branch)}  ${styled(theme, accent, "●──●──●")} ${wire}${styled(theme, accent, "▸")} ${pendingDot(now, theme)}  ${styled(theme, dim, remoteRef)}`;
      const r2 = `${ind}      ${breatheStatus(spec.op === "chained" ? "committing & pushing…" : "writing objects…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "rejected" || out.kind === "error") {
      const leftLen = Math.max(1, Math.floor(wireLen / 2));
      const rightLen = Math.max(1, wireLen - leftLen);
      const errWire = landWire(leftLen, error, st, theme) + landDot("✗", error, st - 45, theme) + landWire(rightLen, error, st - 85, theme);
      const r1 = `${ind}${styled(theme, refColor, branch)}  ${styled(theme, text, "●──●──●")} ${errWire} ${styled(theme, border, "○")}  ${styled(theme, dim, remoteRef)}`;
      const r2 = `${ind}${styled(theme, error, "▌")} ${styled(theme, error, `✗ ${out.note ?? "rejected"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "forced") {
      const leftLen = Math.max(1, Math.floor(wireLen / 2));
      const rightLen = Math.max(1, wireLen - leftLen);
      const warnWire = landWire(leftLen, warning, st, theme) + landDot("▲", warning, st - 45, theme) + landWire(rightLen, warning, st - 85, theme) + styled(theme, warning, "▸");
      const r1 = `${ind}${styled(theme, refColor, branch)}  ${styled(theme, warning, "●──●──●")} ${warnWire} ${landDot("●", warning, st - 130, theme)}  ${styled(theme, refColor, remoteRef)}`;
      const detail = out.range ? `${styled(theme, warning, "▲ forced update")} ${styled(theme, dim, `· ${out.range}`)}` : styled(theme, warning, "▲ forced update");
      const r2 = `${ind}      ${detail}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const okWire = landWire(wireLen, success, st, theme) + landDot("▸", success, st - wireLen * WIRE_CELL_MS, theme);
    const r1 = `${ind}${styled(theme, refColor, branch)}  ${styled(theme, border, "●──●──●")} ${okWire} ${landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme)}  ${styled(theme, refColor, remoteRef)}`;
    const detail = out.range ? `${out.range} · ${out.note ?? "fast-forward"}` : (out.note ?? "fast-forward");
    const r2 = `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "pull") {
    const wireLen = width < NARROW_WIDTH ? 3 : 5;
    if (running) {
      const wire = travelWire(wireLen, now, theme, true, "━");
      const r1 = `${ind}${styled(theme, refColor, branch)}  ${pendingDot(now, theme)} ${styled(theme, accent, "◂")}${wire} ${styled(theme, accent, "●──●──●")}  ${styled(theme, dim, remoteRef)}`;
      const r2 = `${ind}      ${breatheStatus(spec.isPull ? "receiving objects…" : "fetching remote refs…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "merge") {
      const r1 = `${ind}${styled(theme, border, "○──○────────")}${landDot("◆", success, st - 100, theme)}  ${styled(theme, refColor, branch)}  ${styled(theme, dim, out.hash ?? "merged")}`;
      const r2 = `${ind}   ${styled(theme, border, "╰──○──○")}${landWire(2, border, st, theme)}${landWire(1, border, st - 80, theme, "╯")}  ${styled(theme, dim, remoteRef)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "error") {
      const r1 = `${ind}${styled(theme, refColor, branch)}  ${styled(theme, border, "○")} ${landWire(wireLen, error, st, theme, "─", true)} ${styled(theme, border, "●──●──●")}`;
      const r2 = `${ind}${styled(theme, error, "▌")} ${styled(theme, error, `✗ ${out.note ?? "fetch failed"}`)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const okWire = landDot("◂", success, st - wireLen * WIRE_CELL_MS, theme) + landWire(wireLen, success, st, theme, "─", true);
    const r1 = `${ind}${styled(theme, refColor, branch)}  ${landDot("●", success, st - wireLen * WIRE_CELL_MS - 55, theme)} ${okWire} ${styled(theme, border, "●──●──●")}  ${styled(theme, refColor, remoteRef)}`;
    const detail = out.range ? `${out.range} · ${out.note ?? "synced"}` : (out.note ?? "synced");
    const r2 = `${ind}      ${styled(theme, dim, detail)}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "branch") {
    if (running) {
      const arm = travelWire(2, now, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, "○──○──●")}  ${styled(theme, dim, "HEAD")}`;
      const r2 = `${ind}      ${styled(theme, border, "╰")}${arm}${pendingDot(now, theme)}  ${styled(theme, refColor, branch)}  ${styled(theme, accent, "switching…")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const r1 = `${ind}${styled(theme, border, "○──○──●")}  ${styled(theme, dim, "base")}`;
    const r2 = `${ind}      ${landWire(1, border, st, theme, "╰")}${landWire(2, success, st - 40, theme)}${landDot("●", success, st - 120, theme)}  ${styled(theme, refColor, branch)}  ${styled(theme, dim, "HEAD")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  if (spec.op === "rebase") {
    if (running) {
      if (spec.isMerge) {
        const arm = travelWire(2, now, theme, false, "─");
        const r1 = `${ind}${styled(theme, border, "○──○────────")}${pendingDot(now, theme)}  ${styled(theme, refColor, "HEAD")}  ${styled(theme, accent, "merging…")}`;
        const r2 = `${ind}   ${styled(theme, border, "╰──○──○")}${arm}${styled(theme, border, "╯")}  ${styled(theme, refColor, branch)}`;
        return [fit(r1, width), fit(r2, width)];
      }
      const w1 = travelWire(2, now, theme, false, "─");
      const w2 = travelWire(2, now + 400, theme, false, "─");
      const r1 = `${ind}${styled(theme, border, "○──○")}${w1}${pendingDot(now, theme)}${w2}${pendingDot(now + 400, theme)}  ${styled(theme, refColor, branch)}`;
      const r2 = `${ind}   ${styled(theme, border, "╰──○──○")}  ${breatheStatus("replaying commits…", now, theme)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (out.kind === "conflict") {
      const r1 = `${ind}${styled(theme, border, "○──○──")}${landDot("▲", warning, st, theme)}${styled(theme, border, "──○")}  ${styled(theme, warning, "conflict")}`;
      const r2 = `${ind}   ${styled(theme, border, "╰──·──○")}  ${styled(theme, dim, out.note ?? "paused")}`;
      return [fit(r1, width), fit(r2, width)];
    }
    if (spec.isMerge || out.kind === "merge") {
      const r1 = `${ind}${styled(theme, border, "○──○────────")}${landDot("◆", success, st - 100, theme)}  ${styled(theme, refColor, "HEAD")}  ${styled(theme, dim, out.hash ?? "merged")}`;
      const r2 = `${ind}   ${styled(theme, border, "╰──○──○")}${landWire(2, border, st, theme)}${landWire(1, border, st - 80, theme, "╯")}  ${styled(theme, dim, branch)}`;
      return [fit(r1, width), fit(r2, width)];
    }
    const r1 = `${ind}${styled(theme, border, "○──○")}${landChain(2, success, st, theme)}  ${styled(theme, refColor, branch)}  ${styled(theme, dim, "rebased")}`;
    const r2 = `${ind}   ${styled(theme, border, "╰──·──·")}  ${styled(theme, dim, "retired old lane")}`;
    return [fit(r1, width), fit(r2, width)];
  }

  // PR (`gh pr ...`)
  const prTag = out.prNumber ? `PR #${out.prNumber}` : "PR";
  if (running) {
    const wire = travelWire(4, now, theme, false, "─");
    const r1 = `${ind}${styled(theme, border, "●──●")} ${wire}${styled(theme, accent, "▸")} ${pendingDot(now, theme)}  ${styled(theme, text, prTag)}`;
    const r2 = `${ind}      ${breatheStatus(spec.isMerge ? "merging pull request…" : "updating pull request…", now, theme)}`;
    return [fit(r1, width), fit(r2, width)];
  }
  const prGlyph = out.kind === "merge" ? "◆" : out.kind === "draft" ? "○" : "●";
  const prCol = out.kind === "error" ? error : out.kind === "draft" ? dim : success;
  const r1 = `${ind}${styled(theme, border, "●──●")} ${landWire(4, prCol, st, theme)}${styled(theme, prCol, "▸")} ${landDot(prGlyph, prCol, st - 180, theme)}  ${styled(theme, text, prTag)}`;
  const r2 = `${ind}      ${styled(theme, dim, out.note ?? "done")}`;
  return [fit(r1, width), fit(r2, width)];
}
