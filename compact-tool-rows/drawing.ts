// Drawing shared by the tool rows and the subagent tree: the detail box, the shimmer of a
// running line, and the highlight of the line under the pointer.
import type { ExtensionContext, Theme, ThemeBg, ThemeColor, ThemeToken } from "@earendil-works/pi-coding-agent";
import { TuiAltScreen, colorToOklch, colorToRgb, foregroundAnsi, mixColors, oklchColor, parseColor, rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type Rgb, ownHueRamp, waveLevel } from "./wave-colour.ts";
import type { TerminalColorMode } from "@earendil-works/pi-tui";
import { type Run, tuiRuns } from "../tui-bridge/settle-line.ts";
export type { Run };
import { tuiSweep } from "../tui-bridge/sweep-line.ts";
import { loopMs, setHoldWhenHidden, setMotion } from "../tui-bridge/frame-clock.ts";
import { parseMotionSettings } from "./motion-format.ts";
import { edgeCell, thumbRows } from "./box-format.ts";
import { settingsText } from "./themes.ts";
import { guardedCall, mayPatch } from "./pi-patches.ts";
import type { Role, Span } from "./command-format.ts";
import {
  DEFAULT_ROW_SETTINGS,
  parseColorSettings,
  parseRowSettings,
  parseScopedColorSettings,
  type ColorScope,
  type ColorSettings,
  type RowSettings,
  type ScopedColorSettings,
} from "./color-settings-format.ts";
import {
  DEFAULT_TIMER_SETTINGS,
  GAUGE_WARMS_FROM,
  NUMBER_WARMS_FROM,
  timerHeat,
  parseTimerSettings,
  timeoutGauge,
  timeoutNumber,
  timeoutUsed,
  timeoutWarmth,
  usualBar,
  type TimerSettings,
} from "./time-format.ts";
import type { Color } from "@earendil-works/pi-tui";
import { SETTLE_STEPS, SHIMMER_STEPS, durationHeat, runningGlyph, shimmerLevel, staggerLevel, waveCells } from "./format.ts";
import { waveGlyphs } from "./wave-format.ts";

/**
 * Every gradient is set here, as theme tokens and limits, never as colours: each one is mixed from
 * the active theme, so it follows any theme and any terminal background.
 */
export const GRADIENTS = {
  /** A duration's colour runs through these tokens as the call gets slower. */
  heat: { tokens: ["dim", "warning", "error"], coolMs: 2_000, warmMs: 30_000, hotMs: 120_000 },
} as const satisfies {
  heat: { tokens: readonly [ThemeToken, ThemeToken, ThemeToken]; coolMs: number; warmMs: number; hotMs: number };
};

const HEAT_STEPS = 16;
/** The mixed colours are kept by a theme's `colors`: pi's live theme is one object whose colours /theme replaces. */
const heatColors = new WeakMap<Theme["colors"], Color[]>();

/**
 * A settled row's colour on its way from the one it had while it ran (`from`) to its own, `amount`
 * 0 to 1 of the way (colour-fade.ts).
 */
export type SettleFade = { from: Color; amount: number };

/** A duration in the colour of how slow it is; `text` is the formatted duration, padded or not. */
export function heatText(text: string, ms: number | undefined, theme: Theme, settle = 0, recede = 0, fade?: SettleFade): string {
  const heat = heatColor(ms, theme);
  // A final duration lands in the emphasis colour and settles to its heat as `settle` falls from SETTLE_STEPS to 0.
  if (settle > 0) return paintRuns([{ text, fg: blend(heat, emphasisColor(theme), settle / SETTLE_STEPS), bold: settle >= SETTLE_STEPS / 2 }], theme);
  if (fade && fade.amount < 1) return paintRuns([{ text, fg: blend(fade.from, heat, fade.amount) }], theme);
  return theme.style(text, { fg: recede > 0 ? recededColor(heat, recede, theme) : heat });
}

/** The colour of a duration by how slow it is: dim, through warning, to error. */
function heatColor(ms: number | undefined, theme: Theme): Color {
  let colors = heatColors.get(theme.colors);
  if (!colors) {
    const [cool, warm, hot] = GRADIENTS.heat.tokens.map((token) => theme.colors[token]);
    colors = Array.from({ length: HEAT_STEPS + 1 }, (_, step) => {
      const t = step / HEAT_STEPS;
      // Mixed in sRGB: the cool token is usually a grey, and a grey has no hue for OKLCH to turn from.
      return t < 0.5 ? blend(cool, warm, t * 2, "srgb") : blend(warm, hot, t * 2 - 1, "srgb");
    });
    heatColors.set(theme.colors, colors);
  }
  const { coolMs, warmMs, hotMs } = GRADIENTS.heat;
  return colors[Math.round(durationHeat(ms, coolMs, warmMs, hotMs) * HEAT_STEPS)];
}

/** How far a row from an earlier turn moves toward the dim colour. */
const RECEDE_DEPTH = 0.65;

/** `color` for a row from an earlier turn: `amount` runs from 0 (as drawn in its own turn) to 1 (fully receded). */
export function recededColor(color: Color, amount: number, theme: Theme): Color {
  return amount > 0 ? blend(color, theme.colors.dim, amount * RECEDE_DEPTH, "srgb") : color;
}

/** How long changed text takes to settle from bright to its own colour. */
export const SETTLE_MS = 600;
/** A call that ran at least this long fades its whole line in when it finishes, not only the changed part. */
export const LONG_CALL_MS = 10_000;

const SWEEP_HALF_WIDTH = 3;

/** One run of text in a settling line: its resting colour (none: the terminal's own text colour), weight and underline. */
export type Segment = { text: string; fg?: Color; bold?: boolean; underline?: boolean };

/**
 * How each named part of a command row is drawn: as zsh-syntax-highlighting draws a line as it is
 * typed, with its default styles. A command is green, a quoted string or a redirection yellow, a path
 * underlined, and the rest (flags, arguments, separators, branches) in the text colour. Green is the
 * theme's string colour (the terminal's own green, palette 2, in nightingale); yellow is its operator
 * colour, the nearest theme yellow to the terminal's.
 */
const ROLE_STYLE: Record<Role, { token?: string; underline?: boolean }> = {
  command: { token: "syntaxString" },
  string: { token: "syntaxOperator" },
  message: { token: "syntaxOperator" },
  pattern: { token: "syntaxOperator" },
  redirect: { token: "syntaxOperator" },
  file: { underline: true },
  ref: {},
  flag: {},
  operator: {},
};

/** A command row's text, perhaps cut short, as segments: each span in its role's colour, the rest in the text colour. */
export function roleSegments(text: string, spans: Span[], theme: Theme): Segment[] {
  const colors = theme.colors as unknown as Record<string, Color>;
  const segments: Segment[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.from >= text.length) break;
    if (span.from > at) segments.push({ text: text.slice(at, span.from) });
    at = Math.min(span.to, text.length);
    const style = ROLE_STYLE[span.role];
    segments.push({ text: text.slice(span.from, at), fg: style.token ? colors[style.token] : undefined, underline: style.underline });
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}

const emphasisColors = new WeakMap<Theme["colors"], Color>();

export { settingsPath } from "./themes.ts";

let colorSettings: ColorSettings = {};
let scopedColors: ScopedColorSettings = {};
/** A theme with a set of colours drawn over it, by theme and set; rebuilt when the theme's colours change. */
let overlays = new WeakMap<Theme, Map<ColorSettings, { source: Theme["colors"]; theme: Theme }>>();

let timerSettings: TimerSettings = DEFAULT_TIMER_SETTINGS;

/** Read the timer settings from the same file. Returns what is wrong with them. */
export function loadTimerSettings(): string[] {
  timerSettings = DEFAULT_TIMER_SETTINGS;
  const text = settingsText();
  if (text === undefined) return [];
  const { timer, problems } = parseTimerSettings(text);
  timerSettings = timer;
  return problems;
}

export function applyTimerSettings(settings: TimerSettings): void {
  timerSettings = settings;
}

let rowSettings: RowSettings = DEFAULT_ROW_SETTINGS;

/** Whether neighbouring commands share one row. */
export function groupsCommands(): boolean {
  return rowSettings.groupCommands;
}

/** How a running command shows that it prints. */
export function outputStyle(): RowSettings["output"] {
  return rowSettings.output;
}

/** The row settings in force, for the switches that need no helper of their own. */
export function rowOptions(): RowSettings {
  return rowSettings;
}

/** Whether a row that ends well lights up as a whole, or only where it changed. */
export function finishesQuietly(): boolean {
  return rowSettings.finish === "quiet";
}

export function applyRowSettings(settings: RowSettings): void {
  rowSettings = settings;
}

/** Read `"motion"` and `"holdWhenHidden"` from the same file and set them on the shared clock. Returns what is wrong with them. */
export function loadMotionSettings(): string[] {
  const { motion, holdWhenHidden, problems } = parseMotionSettings(settingsText() ?? "{}");
  setMotion(motion);
  setHoldWhenHidden(holdWhenHidden);
  return problems;
}

/** Read the row settings from the same file. Returns what is wrong with them. */
export function loadRowSettings(): string[] {
  applyRowSettings(DEFAULT_ROW_SETTINGS);
  const text = settingsText();
  if (text === undefined) return [];
  const { rows, problems } = parseRowSettings(text);
  applyRowSettings(rows);
  return problems;
}

/**
 * The text of a row that is still running, in the drawing the settings pick. A row that has gone
 * silent always rises and falls in the warning colour: a band crossing it would read as progress.
 */
export function runningText(text: string, now: number, theme: Theme, silent: boolean, lift?: Lift): string {
  if (rowSettings.running !== "sweep" || silent) return breathe(text, now, theme, silent);
  return sweepText(text, now, theme, lift);
}

/**
 * The characters of a running line that just changed: they start bold in the emphasis colour and
 * ease to the sweep's ink as `level` falls from SETTLE_STEPS to 0.
 */
export type Lift = { changed: boolean[]; level: number };

/**
 * A line swept by a bright band, painted through tui-bridge once tui has loaded; shimmer() draws the
 * same ink until then, and while characters that just changed are lifted.
 */
export function sweepText(text: string, at: number, theme: Theme, lift?: Lift): string {
  const now = loopMs(at);
  if (lift && lift.level > 0 && lift.changed.some(Boolean)) return shimmer(text, now, theme, lift);
  const mode = tuiInkMode(theme);
  return (mode && tuiSweep(text, now, shimmerPalette(theme), mode)) ?? shimmer(text, now, theme);
}

const inkModes = new WeakMap<object, TerminalColorMode | undefined>();
/**
 * The colour mode tui paints in, the theme's own, or undefined when its codes would differ from the
 * theme's: a faint or terminal-default dim, as pi's `system` theme draws greys. Probing the two
 * tokens alone cannot tell the mode: a palette index has the same code in both.
 */
function tuiInkMode(theme: Theme): TerminalColorMode | undefined {
  if (inkModes.has(theme.colors)) return inkModes.get(theme.colors);
  const opening = (styled: string) => styled.slice(0, styled.indexOf("\0"));
  const { dim, accent } = theme.colors;
  const rest = opening(theme.fg("dim", "\0"));
  const band = opening(theme.style("\0", { fg: accent }));
  const own = theme.getColorMode();
  const mode = rest === foregroundAnsi(dim, own) && band === foregroundAnsi(accent, own) ? own : undefined;
  inkModes.set(theme.colors, mode);
  return mode;
}

/**
 * Whether pi writes `token` as its colour's own code in the theme's colour mode. A faint grey or the
 * terminal's default colour is written otherwise, and its colour in theme.colors is a guess.
 */
export function writesOwnColour(theme: Theme, token: ThemeColor): boolean {
  const color = (theme.colors as Record<string, Color | undefined>)[token];
  const styled = theme.fg(token, "\0");
  return color !== undefined && styled.slice(0, styled.indexOf("\0")) === foregroundAnsi(color, theme.getColorMode());
}

/** Text that is settling, painted through tui-bridge once tui has loaded, with theme.style() until then: the same ink. */
function paintRuns(runs: Run[], theme: Theme): string {
  return tuiPaintRuns(runs, theme) ?? styleRuns(runs, theme);
}

/** Runs painted through tui-bridge, or undefined while tui has not loaded or its ink would differ from the theme's. */
export function tuiPaintRuns(runs: Run[], theme: Theme): string | undefined {
  const mode = tuiInkMode(theme);
  return mode ? tuiRuns(runs, mode) : undefined;
}

function styleRuns(runs: Run[], theme: Theme): string {
  return runs.map((run) => (run.fg || run.bold || run.underline ? theme.style(run.text, { fg: run.fg, bold: run.bold, underline: run.underline }) : run.text)).join("");
}

/** Whether the usual-duration bar is switched on. */
export function showsUsualDuration(): boolean {
  return timerSettings.usualDuration;
}

/** Dim, through the warning colour, to the error colour as `warmth` goes from 0 to 1. */
function warmColor(warmth: number, theme: Theme): Color {
  const { dim, warning, error } = theme.colors;
  return warmth < 0.5 ? blend(dim, warning, warmth * 2, "srgb") : blend(warning, error, warmth * 2 - 1, "srgb");
}

/**
 * A running call's elapsed time. With the stepped setting it holds one colour and changes it only at
 * a step: with `usualMs`, to warning at the usual duration and to error at twice it; without, at
 * 10 s and 30 s. Otherwise it warms smoothly as a finished duration does.
 */
export function runningTimer(text: string, ms: number | undefined, theme: Theme, usualMs?: number): string {
  if (timerSettings.heat === "smooth" || ms === undefined) return heatText(text, ms, theme);
  const { tier, from, toward, usual } = timerHeat(ms, usualMs);
  const tiers = timerTiers(usual, theme);
  const rest = ({ token, color }: { token?: ThemeColor; color: Color }) => (token ? theme.fg(token, text) : theme.style(text, { fg: color }));
  if (toward >= 1) return rest(tiers[tier]);
  const eased = blend(tiers[from].color, tiers[tier].color, toward, "srgb");
  // A palette or faint colour is not mixed: blend steps to one end, which is drawn as that tier at rest.
  if (eased === tiers[from].color) return rest(tiers[from]);
  if (eased === tiers[tier].color) return rest(tiers[tier]);
  return paintRuns([{ text, fg: eased }], theme);
}

/** A running timer's colours by tier. A tier at rest is a theme token, drawn as theme.fg draws it, or today's mix of dim and warning. */
function timerTiers(usual: boolean, theme: Theme): { token?: ThemeColor; color: Color }[] {
  const { dim, warning, error } = theme.colors;
  return usual
    ? [{ token: "dim", color: dim }, { token: "warning", color: warning }, { token: "error", color: error }]
    : [{ token: "dim", color: dim }, { color: blend(dim, warning, 0.6, "srgb") }, { token: "warning", color: warning }];
}

/** The colour runningTimer draws `ms` in: what a timer fades from as its call ends. */
export function runningTimerColor(ms: number | undefined, theme: Theme, usualMs?: number): Color {
  if (timerSettings.heat === "smooth" || ms === undefined) return heatColor(ms, theme);
  const { tier, from, toward, usual } = timerHeat(ms, usualMs);
  const tiers = timerTiers(usual, theme);
  return toward >= 1 ? tiers[tier].color : blend(tiers[from].color, tiers[tier].color, toward, "srgb");
}

/**
 * Text in theme tokens of which only the characters marked in `changed` land: they start in the
 * emphasis colour and settle to their token's colour as `level` falls from SETTLE_STEPS to 0. The
 * other characters are drawn as at rest.
 */
export function landedParts(parts: { text: string; token?: ThemeColor }[], changed: boolean[], level: number, theme: Theme): string {
  let out = "";
  let index = 0;
  for (const { text, token } of parts) {
    const chars = [...text];
    let from = 0;
    for (let at = 1; at <= chars.length; at++) {
      const lit = level > 0 && changed[index + from] === true;
      if (at < chars.length && (level > 0 && changed[index + at] === true) === lit) continue;
      const run = chars.slice(from, at).join("");
      if (!lit) out += token ? theme.fg(token, run) : run;
      else {
        const own = token ? theme.colors[token] : theme.colors.text;
        out += paintRuns([{ text: run, fg: blend(own, emphasisColor(theme), level / SETTLE_STEPS), bold: level >= SETTLE_STEPS / 2 }], theme);
      }
      from = at;
    }
    index += chars.length;
  }
  return out;
}

/** The timer of a running call that has a timeout: a gauge of the share used, then elapsed over the limit or the time left. */
export function timeoutTimer(elapsedMs: number, timeoutSeconds: number, theme: Theme): string {
  const used = timeoutUsed(elapsedMs, timeoutSeconds);
  const number = theme.style(timeoutNumber(timerSettings.timeoutNumber, elapsedMs, timeoutSeconds), { fg: timeoutTimerColor(elapsedMs, timeoutSeconds, theme) });
  const kind = timerSettings.timeoutGauge;
  if (kind === "none") return number;
  const lit = warmColor(timeoutWarmth(used, GAUGE_WARMS_FROM[kind]), theme);
  const gauge = timeoutGauge(kind, used)
    .map((cell) => theme.style(cell.glyph, { fg: cell.lit ? lit : theme.colors.border }))
    .join("");
  return `${gauge} ${number}`;
}

/** The colour timeoutTimer draws its number in: what a timer with a timeout fades from as its call ends. */
export function timeoutTimerColor(elapsedMs: number, timeoutSeconds: number, theme: Theme): Color {
  return warmColor(timeoutWarmth(timeoutUsed(elapsedMs, timeoutSeconds), NUMBER_WARMS_FROM), theme);
}

/** The timer of a running command whose usual duration is known: a bar with a mark at the usual time, then the timer. */
export function usualTimer(text: string, elapsedMs: number, usualMs: number, theme: Theme): string {
  const { dim, warning, border, text: plain } = theme.colors;
  const color = { mark: plain, within: dim, over: warning, empty: border };
  const bar = usualBar(elapsedMs, usualMs)
    .map((cell) => theme.style(cell.glyph, { fg: color[cell.kind] }))
    .join("");
  // The mark on the bar is the usual duration; a caption that repeats it in words crowded the right edge.
  return `${bar} ${runningTimer(text, elapsedMs, theme, usualMs)}`;
}

/** Read the colour settings file again. Returns what is wrong with it; a missing file is not a fault. */
export function loadColorSettings(tokens: readonly string[]): string[] {
  overlays = new WeakMap();
  colorSettings = {};
  scopedColors = {};
  const text = settingsText();
  return text === undefined ? [] : applyColorSettings(text, tokens);
}

/** Draw with the colours the settings `text` sets. Returns what is wrong with them. */
export function applyColorSettings(text: string, tokens: Parameters<typeof parseColorSettings>[1]): string[] {
  overlays = new WeakMap();
  const { colors, problems } = parseColorSettings(text, tokens);
  const scoped = parseScopedColorSettings(text, tokens);
  colorSettings = colors;
  scopedColors = scoped.scopes;
  return [...problems, ...scoped.problems];
}

/**
 * `theme` as pi-tatui draws with it: each token named in the top-level colour settings takes its set
 * colour, and every colour mixed from that token follows. In a part named by `scope`, that scope's
 * colours apply over those. With no settings it is the theme itself.
 */
export function rowTheme(theme: Theme, scope?: ColorScope): Theme {
  noteUnblendable(theme);
  const rows = overlay(theme, colorSettings);
  const own = scope && scopedColors[scope];
  return own ? overlay(rows, own) : rows;
}

/** `theme` with `settings` drawn over it; a token named as a value takes its colour in `theme`. */
function overlay(theme: Theme, settings: ColorSettings): Theme {
  if (Object.keys(settings).length === 0) return theme;
  // Pi's theme keeps its identity across a theme switch; its colours object is what changes.
  const source = theme.colors;
  let byTheme = overlays.get(theme);
  if (!byTheme) overlays.set(theme, (byTheme = new Map()));
  const cached = byTheme.get(settings);
  if (cached?.source === source) return cached.theme;
  const colors: Record<string, Color> = { ...source };
  for (const [token, value] of Object.entries(settings)) {
    colors[token] = value.startsWith("#") ? parseColor(value) : theme.colors[value as ThemeToken];
  }
  const set = (fg: unknown) => (typeof fg === "string" && fg in settings ? colors[fg] : fg);
  const changed: Theme = new Proxy(theme, {
    get(target, key) {
      if (key === "colors") return colors;
      if (key === "fg") return (token: ThemeToken, text: string) => target.style(text, { fg: set(token) as Color });
      if (key === "bg") return (token: string, text: string) => target.style(text, { bg: set(token) as Color });
      if (key === "style") {
        return (text: string, options: Parameters<Theme["style"]>[1]) =>
          target.style(text, { ...options, ...(options.fg ? { fg: set(options.fg) as Color } : {}), ...(options.bg ? { bg: set(options.bg) as Color } : {}) });
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  byTheme.set(settings, { source, theme: changed });
  return changed;
}

/**
 * Colours that cannot be mixed. pi-tui mixes a palette index as xterm's stock colour, not the
 * terminal's own. A token the theme draws faint, or a background left to the terminal, holds a
 * guess at the terminal's colour. Both happen in pi's `system` theme when the terminal does not
 * report its colours.
 */
const unblendable = new WeakSet<Color>();
const notedColors = new WeakMap<Theme, object>();

function noteUnblendable(theme: Theme): void {
  const colors = theme.colors;
  if (notedColors.get(theme) === colors) return;
  notedColors.set(theme, colors);
  for (const [token, color] of Object.entries(colors) as [string, Color][]) {
    if (color.kind === "indexed") unblendable.add(color);
    else if (FOREGROUND_PROBE_TOKENS.has(token) && theme.fg(token as ThemeColor, "").includes("\x1b[2m")) unblendable.add(color);
    else if (BACKGROUND_PROBE_TOKENS.has(token) && theme.bg(token as ThemeBg, "").startsWith("\x1b[49m")) unblendable.add(color);
  }
}

/** The tokens the rows mix, probed through pi's public `fg` and `bg`; other tokens are not foregrounds or backgrounds pi accepts. */
const FOREGROUND_PROBE_TOKENS = new Set(["text", "dim", "muted", "border", "borderMuted", "accent", "success", "warning", "error", "mdLink"]);
const BACKGROUND_PROBE_TOKENS = new Set(["selectedBg", "toolPendingBg", "toolSuccessBg", "userMessageBg"]);

const canBlend = (color: Color): boolean => color.kind !== "indexed" && !unblendable.has(color);

/**
 * `from` moved `amount` of the way to `to`. When either cannot be mixed, the nearer of the two, so
 * every colour drawn is one the terminal itself chose. Every mix in the extensions goes through here.
 */
export function blend(from: Color, to: Color, amount: number, space?: "srgb" | "oklch"): Color {
  if (!canBlend(from) || !canBlend(to)) return amount < 0.5 ? from : to;
  return mixColors(from, to, amount, space);
}

/**
 * The colour text flashes in when it has just changed: the theme's text colour pushed most of the
 * way to white on a dark theme, or to black on a light one, with half its tint.
 */
export function emphasisColor(theme: Theme): Color {
  if (!canBlend(theme.colors.text)) return theme.colors.text;
  let color = emphasisColors.get(theme.colors);
  if (!color) {
    const { l, c, h } = colorToOklch(theme.colors.text);
    color = oklchColor(l + ((theme.appearance === "light" ? 0 : 1) - l) * 0.75, c * 0.5, h);
    emphasisColors.set(theme.colors, color);
  }
  return color;
}

/**
 * Text that has just changed. A character marked in `changed` starts in the emphasis colour, bold,
 * and settles to its own colour as `level` falls from SETTLE_STEPS to 0. With `fadeIn`, the other
 * characters rise from dim over the same steps, which is how a line lands after a long call.
 * With `landedFor` (ms since the text landed), the changed characters settle one after another.
 */
export function settleText(segments: Segment[], changed: boolean[], level: number, fadeIn: boolean, theme: Theme, sweep?: number, landedFor?: number): string {
  const amount = level / SETTLE_STEPS;
  const emphasis = emphasisColor(theme);
  const total = segments.reduce((sum, segment) => sum + [...segment.text].length, 0);
  const count = changed.slice(0, total).filter(Boolean).length;
  let order = 0;
  const levels = Array.from({ length: total }, (_, at) => (changed[at] !== true ? level : landedFor === undefined ? level : staggerLevel(landedFor, order++, count)));
  // `sweep` (0 to 1) is where a band in the success colour is as it passes over the text once.
  const band = sweep === undefined ? -1 : Math.round(sweep * (total + 2 * SWEEP_HALF_WIDTH + 1)) - SWEEP_HALF_WIDTH - 1;
  const inBand = (at: number) => sweep !== undefined && Math.abs(at - band) <= SWEEP_HALF_WIDTH;
  const runs: Run[] = [];
  let index = 0;
  for (const segment of segments) {
    const rest = segment.fg ?? theme.colors.text;
    const chars = [...segment.text];
    let from = 0;
    for (let at = 1; at <= chars.length; at++) {
      const same = (changed[index + at] === true) === (changed[index + from] === true) && inBand(index + at) === inBand(index + from) && levels[index + at] === levels[index + from];
      if (at < chars.length && same) continue;
      const part = chars.slice(from, at).join("");
      if (inBand(index + from)) {
        runs.push({ text: part, fg: theme.colors.success, bold: true, underline: segment.underline });
      } else if (changed[index + from] === true) {
        const own = levels[index + from];
        runs.push({ text: part, fg: blend(rest, emphasis, own / SETTLE_STEPS), bold: segment.bold || own >= SETTLE_STEPS / 2, underline: segment.underline });
      } else if (fadeIn) {
        runs.push({ text: part, fg: blend(rest, theme.colors.dim, amount, "srgb"), bold: segment.bold, underline: segment.underline });
      } else {
        runs.push({ text: part, fg: segment.fg, bold: segment.bold, underline: segment.underline });
      }
      from = at;
    }
    index += chars.length;
  }
  return level > 0 || sweep !== undefined ? paintRuns(runs, theme) : styleRuns(runs, theme);
}

/** One state of a call, an agent or a plan step. */
export type StatusState = "done" | "running" | "failed" | "waiting" | "asking" | "stopped";

// Each state has its own shape, so a line's state reads without its colour. Every glyph must be one
// cell wide in common terminal fonts: ◐ and ↳ are drawn two cells wide by some and run into the text.
const STATUS_GLYPH: Record<StatusState, { glyph: string; color: "success" | "accent" | "warning" | "error" | "dim" }> = {
  done: { glyph: "✓", color: "success" },
  running: { glyph: "⠤", color: "accent" },
  failed: { glyph: "✗", color: "error" },
  waiting: { glyph: "○", color: "dim" },
  asking: { glyph: "?", color: "warning" },
  stopped: { glyph: "■", color: "dim" },
};

/**
 * The glyph of a state; a running state moves by the clock. Rows that run side by side pass their
 * place as `variant`, so each one moves in its own way.
 */
export function statusGlyph(state: StatusState, theme: Theme, variant = 0): string {
  const glyph = state === "running" ? runningGlyph(Date.now(), variant) : STATUS_GLYPH[state].glyph;
  return theme.fg(STATUS_GLYPH[state].color, glyph);
}

/**
 * The glyph of a state that is not running. Just after a call finishes it starts in the emphasis
 * colour, bold, and eases to its own colour as `settle` falls from SETTLE_STEPS to 0. In a row from
 * an earlier turn it moves toward dim by `recede`. With `fade`, a tool row's mark instead fades from
 * the colour its loader had to its own.
 */
export function settledGlyph(state: StatusState, theme: Theme, settle = 0, recede = 0, fade?: SettleFade): string {
  const { glyph, color } = STATUS_GLYPH[state];
  const fading = fade !== undefined && fade.amount < 1;
  if (settle <= 0 && recede <= 0 && !fading) return theme.fg(color, glyph);
  const own = theme.colors[color];
  const eased = fading ? blend(fade.from, own, fade.amount) : own;
  // A palette or faint colour is not mixed: blend steps to one end, and the mark's own is drawn as at rest.
  if (fading && eased === own && settle <= 0 && recede <= 0) return theme.fg(color, glyph);
  if (fading) return paintRuns([{ text: glyph, fg: eased }], theme);
  // A call that has just ended shows one full braille cell first, so the moving spinner does not jump to the mark.
  if ((state === "done" || state === "failed") && settle / SETTLE_STEPS > GLYPH_FILL_ABOVE) return paintRuns([{ text: "⣿", fg: emphasisColor(theme), bold: true }], theme);
  if (settle > 0) return paintRuns([{ text: glyph, fg: blend(own, emphasisColor(theme), settle / SETTLE_STEPS), bold: settle >= SETTLE_STEPS / 2 }], theme);
  return theme.style(glyph, { fg: recededColor(own, recede, theme) });
}

/**
 * The settle level falls as the cube of the time left, so it is above this for the first fifth of
 * the settle: about 120 ms of SETTLE_MS. That long the full cell stands in for the mark.
 */
const GLYPH_FILL_ABOVE = 0.51;

/** Columns wideStatusGlyph() takes. */
export const WIDE_GLYPH_COLUMNS = 3;

/** `theme` with the "waves" colours drawn over it: every wave's ink, and a running row's loader, comes through here. */
export const wavesTheme = (theme: Theme): Theme => overlay(theme, scopedColors.waves ?? {});

const waveInkCache = new WeakMap<object, Map<string, Color[] | undefined>>();

/**
 * The colour of each level of a wave drawn in `token`, the bottom row first (WAVE_LEVELS + 1 of
 * them): a ramp around the token's own colour, darker and cooler below, lighter and warmer at the
 * crest (wave-colour.ts). Undefined when pi does not write the token as the exact code of its colour:
 * a palette index, a faint grey or the terminal's default colour is never mixed, and the wave takes
 * the token as the theme writes it.
 */
export function waveInks(theme: Theme, token: ThemeColor): Color[] | undefined {
  theme = wavesTheme(theme);
  noteUnblendable(theme);
  let byToken = waveInkCache.get(theme.colors);
  if (!byToken) waveInkCache.set(theme.colors, (byToken = new Map()));
  if (byToken.has(token)) return byToken.get(token);
  const color = (theme.colors as Record<string, Color | undefined>)[token];
  // As tuiInkMode probes: the token is exact when pi writes it as its colour's code in either mode.
  const styled = theme.fg(token, "\0");
  const code = styled.slice(0, styled.indexOf("\0"));
  const exact = color !== undefined && canBlend(color) && (["truecolor", "256color"] as const).some((mode) => code === foregroundAnsi(color, mode));
  const inks = exact ? ownHueRamp(rgbOf(color)).map(([r, g, b]) => rgbColor(r, g, b)) : undefined;
  byToken.set(token, inks);
  return inks;
}

const rgbOf = (color: Color): Rgb => {
  const { r, g, b } = colorToRgb(color);
  return [Math.round(r), Math.round(g), Math.round(b)];
};

/**
 * A wave's cells, each in the ink of its level by how high it reaches (`crest`, 0 to 1), or all in
 * `token` as the theme writes it. `inks` replaces the token's ramp, as while it fades to another.
 */
export function waveCellsText(cells: readonly { glyph: string; crest: number }[], theme: Theme, token: ThemeColor, inks = waveInks(theme, token)): string {
  if (!inks) return wavesTheme(theme).fg(token, cells.map(({ glyph }) => glyph).join(""));
  return cells.map(({ glyph, crest }) => theme.style(glyph, { fg: inks[waveLevel(crest)] })).join("");
}

/**
 * The state glyph of a headline: WIDE_GLYPH_COLUMNS wide in every state, so the text after it never
 * moves. A running state is a braille wave across all its cells in the accent colour's ramp, each
 * cell lighter near the crest. Any other state is its glyph, at the right.
 */
export function wideStatusGlyph(
  state: StatusState,
  theme: Theme,
  slow = false,
  settle = 0,
  recede = 0,
  wave?: { shape: number; reverse?: boolean },
  fade?: SettleFade,
): string {
  if (state !== "running") return " ".repeat(WIDE_GLYPH_COLUMNS - 1) + settledGlyph(state, theme, settle, recede, fade);
  // A call that prints nothing moves at a quarter of the speed: slow motion reads as waiting.
  return waveText(slow ? Date.now() / SILENT_SLOWDOWN : Date.now(), theme, wave);
}

/** Text that has just arrived: it starts in the emphasis colour and settles to dim as `level` falls from SETTLE_STEPS to 0. */
export function landingText(text: string, level: number, theme: Theme): string {
  if (level > 0) return paintRuns([{ text, fg: blend(theme.colors.dim, emphasisColor(theme), level / SETTLE_STEPS) }], theme);
  return theme.style(text, { fg: theme.colors.dim });
}

const SILENT_SLOWDOWN = 4;
const BREATH_MS = 2_000;
const BREATH_STEPS = 8;
const breathColors = new WeakMap<Theme["colors"], { working: Color[]; silent: Color[] }>();

/**
 * Plain text for a line that is still running: the whole text brightens and dims once every
 * BREATH_MS, with no band that travels. It breathes toward the accent colour while the call prints
 * output and toward the warning colour once it has gone silent.
 */
export function breathe(text: string, now: number, theme: Theme, silent: boolean): string {
  let colors = breathColors.get(theme.colors);
  if (!colors) {
    const { dim, accent, warning } = theme.colors;
    const toward = (peak: Color) => Array.from({ length: BREATH_STEPS + 1 }, (_, step) => blend(dim, peak, (step / BREATH_STEPS) * 0.8, "srgb"));
    colors = { working: toward(accent), silent: toward(warning) };
    breathColors.set(theme.colors, colors);
  }
  const level = (1 - Math.cos((loopMs(now) / BREATH_MS) * 2 * Math.PI)) / 2;
  return theme.style(text, { fg: (silent ? colors.silent : colors.working)[Math.round(level * BREATH_STEPS)] });
}

function waveText(at: number, theme: Theme, wave?: { shape: number; reverse?: boolean }): string {
  const ms = loopMs(at);
  const cells = wave ? waveGlyphs(wave.shape, WIDE_GLYPH_COLUMNS, ms, wave.reverse) : waveCells(ms, WIDE_GLYPH_COLUMNS);
  return waveCellsText(cells, theme, "accent");
}

/** Body lines a detail panel shows until it is clicked to show them all. */
export const PANEL_ROWS = 14;

/**
 * Lines with each tab written as the three spaces pi-tui measures it as. A terminal draws a raw tab to
 * the next tab stop, up to eight cells, so a line holding one is wider than its measured width and wraps.
 */
export function expandTabs(lines: string[]): string[] {
  return lines.some((line) => line.includes("\t")) ? lines.map((line) => line.replace(/\t/g, "   ")) : lines;
}

/**
 * Plain text cut to `width` with "…", padded to `width` when `pad`. The shimmer, the finish sweep and the
 * landing colour text one character at a time, so the reset truncateToWidth puts before the "…" would print as "[0m".
 */
export function truncatePlain(text: string, width: number, pad = false): string {
  return truncateToWidth(text, width, "…", pad).replace(/\x1b\[[0-9;:]*m/g, "");
}

/** What a click on a panel does. The panel never scrolls: the wheel always scrolls the transcript. */
const PANEL_HINTS = [" · click to open", " · click to fold"];

/** The bottom-edge note of a panel with more than PANEL_ROWS lines: "14/44 · click to open", or "44/44 · click to fold" once opened. */
export function panelNote(lines: number, full: boolean): string {
  return full ? `${lines}/${lines}${PANEL_HINTS[1]}` : `${PANEL_ROWS}/${lines}${PANEL_HINTS[0]}`;
}

/** A note wider than `width` drops a panel's click hint whole, so a cut never ends mid-word in it. */
function fitNote(note: string, width: number): string {
  if (visibleWidth(note) <= width) return note;
  return PANEL_HINTS.reduce((text, hint) => text.replace(hint, ""), note);
}

/** What a box's side borders say about a call that is streaming or longer than the box. */
export type BoxMarks = {
  /** Date.now() while output streams: a run of dots travels down the left border. */
  streamingAt?: number;
  /** The body row that holds the newest output line: its left border is an accent bar. */
  tailRow?: number;
  /** Where the shown rows sit in the whole body: the right border is heavy over that share. */
  slice?: { top: number; total: number };
};

/**
 * A bordered box: title in the top edge, an optional note in the bottom edge. A title or note
 * that carries its own colours keeps them; a plain one takes the border colour.
 */
export function boxLines(title: string, body: string[], note: string, width: number, theme: Theme, marks: BoxMarks = {}): string[] {
  const edge = (text: string) => theme.fg("border", text);
  const inked = (text: string) => (text.includes("\x1b") ? text : edge(text));
  if (width < 4) return [];
  const inner = width - 4;
  const top = truncateToWidth(` ${title} `, inner, "…");
  const bottom = note ? truncateToWidth(` ${fitNote(note, inner - 2)} `, inner, "…") : "";
  const thumb = marks.slice ? thumbRows(marks.slice.top, body.length, marks.slice.total) : undefined;
  const left = (row: number) => {
    if (row === marks.tailRow) return theme.fg("accent", "▌");
    if (marks.streamingAt === undefined) return edge("│");
    const cell = edgeCell(row, body.length, marks.streamingAt);
    return theme.fg(cell.lit ? "accent" : "border", cell.glyph);
  };
  const right = (row: number) => (thumb && row >= thumb.from && row < thumb.to ? theme.fg("accent", "┃") : edge("│"));
  return [
    edge("╭─") + inked(top) + edge(`${"─".repeat(Math.max(0, width - 3 - visibleWidth(top)))}╮`),
    ...body.map((line, row) => `${left(row)} ${truncateToWidth(line, inner, "", true)} ${right(row)}`),
    edge("╰─") + inked(bottom) + edge(`${"─".repeat(Math.max(0, width - 3 - visibleWidth(bottom)))}╯`),
  ];
}

/** Dim to accent in SHIMMER_STEPS steps, mixed once for each theme's `colors`. */
const shimmerColors = new WeakMap<Theme["colors"], Color[]>();

/**
 * Plain text for a line that is still running: dim, with a bright band that sweeps across it.
 * The band's middle is bold accent; `now` (Date.now()) sets where the band is.
 */
export function shimmer(text: string, at: number, theme: Theme, lift?: Lift): string {
  const now = loopMs(at);
  const colors = shimmerPalette(theme);
  const chars = [...text];
  const lifted = (index: number) => (lift && lift.level > 0 && lift.changed[index] ? lift.level : 0);
  let out = "";
  let from = 0;
  for (let index = 1; index <= chars.length; index++) {
    const level = shimmerLevel(from, chars.length, now);
    const up = lifted(from);
    if (index < chars.length && shimmerLevel(index, chars.length, now) === level && lifted(index) === up) continue;
    const part = chars.slice(from, index).join("");
    out +=
      up > 0
        ? theme.style(part, { fg: blend(colors[level], emphasisColor(theme), up / SETTLE_STEPS), bold: up >= SETTLE_STEPS / 2 || level >= SHIMMER_STEPS - 1 })
        : level === 0
          ? theme.fg("dim", part)
          : theme.style(part, { fg: colors[level], bold: level >= SHIMMER_STEPS - 1 });
    from = index;
  }
  return out;
}

function shimmerPalette(theme: Theme): Color[] {
  let colors = shimmerColors.get(theme.colors);
  if (!colors) {
    const { dim, accent } = theme.colors;
    colors = Array.from({ length: SHIMMER_STEPS + 1 }, (_, step) => blend(dim, accent, step / SHIMMER_STEPS));
    shimmerColors.set(theme.colors, colors);
  }
  return colors;
}

// The line under the pointer. Pi reports pointer moves to the component under the pointer but
// not that the pointer left it, so every raw mouse report clears the highlight unless a
// component claims the pointer again in the same input event. The terminal reports nothing at
// all when the pointer leaves its pane, so the highlight also ends when the pane loses focus
// and after HOVER_IDLE_MS without a pointer move.
export const HOVER_IDLE_MS = 1500;
const FOCUS_OUT = "\x1b[O";
let hovered: { view: object; line: number; redraw: () => void } | undefined;
let leaveCheck: ReturnType<typeof setTimeout> | undefined;

function clearHoverAfter(ms: number): void {
  clearTimeout(leaveCheck);
  leaveCheck = setTimeout(() => {
    leaveCheck = undefined;
    const previous = hovered;
    hovered = undefined;
    previous?.redraw();
  }, ms);
}

/** Whether the SGR parameters `params` ("0", "", "49", "38;5;0") clear the background: a 0 or 49 that is not part of a 38/48/58 colour. */
function resetsBackground(params: string): boolean {
  if (params === "") return true;
  const codes = params.split(/[;:]/).map(Number);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 0 || code === 49) return true;
    if (code === 38 || code === 48 || code === 58) i += codes[i + 1] === 2 ? 4 : 2;
  }
  return false;
}

/**
 * `line` on the background `bg` from its first cell to its last. theme.bg sets it once at the start, so
 * an animated cell that closes its colours with a full reset (or a 49) ended the tint there; here the
 * background is set again after every code that clears it. A cell that sets its own background keeps
 * it up to its own reset.
 */
export function withRowBackground(line: string, bg: ThemeBg, theme: Theme): string {
  const wrapped = theme.bg(bg, "\0");
  const open = wrapped.slice(0, wrapped.indexOf("\0"));
  const close = wrapped.slice(wrapped.indexOf("\0") + 1);
  if (!open) return theme.bg(bg, line);
  return open + line.replace(/\x1b\[([0-9;:]*)m/g, (code, params: string) => (resetsBackground(params) ? code + open : code)) + close;
}

export function hoveredLine(view: object): number | undefined {
  return hovered?.view === view ? hovered.line : undefined;
}

/** Set or clear (`line` undefined) the highlighted line of a view. */
export function hoverLine(view: object, line: number | undefined, redraw: () => void): void {
  clearTimeout(leaveCheck);
  leaveCheck = undefined;
  if (line !== undefined) clearHoverAfter(HOVER_IDLE_MS);
  if (hovered?.view === view && hovered.line === line) return;
  if (line === undefined && hovered?.view !== view) return;
  const previous = hovered;
  hovered = line === undefined ? undefined : { view, line, redraw };
  if (previous && previous.view !== view) previous.redraw();
  redraw();
}

function clearHoverOnPointerReport(data: string): void {
  if (hovered && (data.startsWith("\x1b[<") || data === FOCUS_OUT)) clearHoverAfter(0);
}

// Fullscreen pi handles mouse reports in an input listener it adds before any extension's, and
// consumes them, so ui.onTerminalInput never sees one there and the highlight outlived the
// pointer by HOVER_IDLE_MS. Its input handler sees every report first, so watch that instead.
// Patching the prototype covers the TUI pi builds on a switch to fullscreen; the hook lives on
// the prototype under a global symbol so a reloaded extension replaces it instead of stacking.
const FULLSCREEN_INPUT_HOOK = Symbol.for("pi-display.fullscreen-input-hook");
type InputHook = ((data: string) => void) | undefined;

function watchFullscreenInput(onInput: (data: string) => void): () => void {
  // A patch of pi's internals: off with the patch layer (pi-patches.ts), or when pi has no such method.
  // handleTerminalInput is private to TuiAltScreen, so it is read and written by name.
  const proto: object | undefined = TuiAltScreen?.prototype;
  if (!proto || !mayPatch("fullscreen hover", proto, "handleTerminalInput")) return () => {};
  if (!Object.hasOwn(proto, FULLSCREEN_INPUT_HOOK)) {
    const original = Reflect.get(proto, "handleTerminalInput") as (this: object, data: string) => unknown;
    Reflect.set(proto, "handleTerminalInput", function (this: object, data: string) {
      guardedCall("fullscreen hover", () => (Reflect.get(proto, FULLSCREEN_INPUT_HOOK) as InputHook)?.(data));
      return original.call(this, data);
    });
  }
  Reflect.set(proto, FULLSCREEN_INPUT_HOOK, onInput);
  return () => {
    if (Reflect.get(proto, FULLSCREEN_INPUT_HOOK) === onInput) Reflect.set(proto, FULLSCREEN_INPUT_HOOK, undefined);
  };
}

/** Clear the highlight when the pointer moves off every view. Returns the unsubscribe function. */
export function watchPointer(ui: ExtensionContext["ui"]): () => void {
  const stop = ui.onTerminalInput((data) => {
    clearHoverOnPointerReport(data);
    return undefined;
  });
  const stopFullscreen = watchFullscreenInput(clearHoverOnPointerReport);
  return () => {
    stop();
    stopFullscreen();
    clearTimeout(leaveCheck);
    leaveCheck = undefined;
    hovered = undefined;
  };
}
