// Dot-matrix loaders in theme colours: what marks a working agent in the tree and on the board,
// and a running tool row, while `"loaders"` is "matrix". The loaders themselves, and which one an
// action or a state takes, are in matrix-loader-format.ts. This module is the public surface:
// /tatui-setup's preview draws with `loaderText` too.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Color, foregroundAnsi } from "@earendil-works/pi-tui";
import { existsSync, readFileSync } from "node:fs";
import { blend, settingsPath } from "./drawing.ts";
import { loopMs } from "./frame-clock.ts";
import {
  DEFAULT_LOADER_STYLE,
  QUIET_RAMP,
  type LoaderName,
  type LoaderSize,
  type LoaderStyle,
  type RampToken,
  keyOffset,
  loaderCells,
  loaderNamed,
  parseLoaderSettings,
  rampLevel,
} from "./matrix-loader-format.ts";

export {
  GENERATIVE_LOADERS,
  LOADER_CELLS,
  LOADER_NAMES,
  LOADER_STYLES,
  SEMANTIC_LOADERS,
  actionLoader,
  agentLoader,
  generativeLoader,
  loaderCells,
  loaderNamed,
  toolLoader,
  type Loader,
  type LoaderCell,
  type LoaderName,
  type LoaderSize,
  type LoaderState,
  type LoaderStyle,
  type RampToken,
} from "./matrix-loader-format.ts";

let style: LoaderStyle = DEFAULT_LOADER_STYLE;

/** "matrix" draws the loaders; "wave" keeps the braille waves pi-tatui drew before them. */
export function loaderStyle(): LoaderStyle {
  return style;
}

export function applyLoaderSettings(next: LoaderStyle): void {
  style = next;
}

/** Read `"loaders"` from the settings file. Returns what is wrong with it. */
export function loadLoaderSettings(): string[] {
  const { loaders, problems } = parseLoaderSettings(existsSync(settingsPath()) ? readFileSync(settingsPath(), "utf8") : "{}");
  applyLoaderSettings(loaders);
  return problems;
}

/** Steps between a ramp's first colour and its last. */
const LEVELS = 8;

type Inks = { unlit: (glyph: string) => string; lit: ((glyph: string) => string)[] };
const inkCache = new WeakMap<object, Map<string, Inks>>();

/** Whether pi writes `name` as the exact code of its colour, so mixing it gives what the terminal shows (as drawing.ts waveInks asks). */
function exact(theme: Theme, name: RampToken): boolean {
  const color = (theme.colors as Record<string, Color | undefined>)[name];
  if (!color || color.kind === "indexed") return false;
  const styled = theme.fg(name, "\0");
  const code = styled.slice(0, styled.indexOf("\0"));
  return (["truecolor", "256color"] as const).some((mode) => code === foregroundAnsi(color, mode));
}

/**
 * How each level of `ramp` draws a glyph, LEVELS + 1 of them: mixed between its colours when pi
 * writes them all as exact colours, else the nearest stop as the theme writes it.
 */
function inksFor(theme: Theme, ramp: readonly RampToken[]): Inks {
  let byRamp = inkCache.get(theme.colors);
  if (!byRamp) inkCache.set(theme.colors, (byRamp = new Map()));
  const id = ramp.join(",");
  const cached = byRamp.get(id);
  if (cached) return cached;
  const mixed = ramp.every((name) => exact(theme, name));
  const lit = Array.from({ length: LEVELS + 1 }, (_, level) => {
    const at = (level / LEVELS) * (ramp.length - 1);
    const stop = Math.min(ramp.length - 2, Math.floor(at));
    if (!mixed) {
      const nearest = ramp[Math.round(at)];
      return (glyph: string) => theme.fg(nearest, glyph);
    }
    const color = blend(theme.colors[ramp[stop]], theme.colors[ramp[stop + 1]], at - stop, "oklch");
    return (glyph: string) => theme.style(glyph, { fg: color });
  });
  const inks: Inks = { unlit: (glyph) => theme.fg("borderMuted", glyph), lit };
  byRamp.set(id, inks);
  return inks;
}

export type LoaderDraw = {
  /** The time to draw at, in ms (Date.now()); motion other than full holds every loader still. */
  now: number;
  /** Whose loader it is: two keys start at different moments, so agents side by side never match. */
  key?: string;
  size?: LoaderSize;
  /** Faint colours whatever the loader's own: an agent that waits. */
  quiet?: boolean;
  /** Draw at a fraction of the speed: a call that has gone silent. */
  slow?: number;
};

/**
 * The loader `name` as styled text, one string per cell row: 3 cells wide inline, 4 by 2 as a badge.
 * A lit cell takes its ramp's colour by its energy; a cell with no dot lit is a faint ⣿. Draws no
 * frames of its own: the caller's frame clock moves it, and in reduced or off motion it is a still
 * frame (loopMs gives 0), seeded by `key`.
 */
export function loaderText(name: LoaderName, theme: Theme, { now, key = "", size = "inline", quiet = false, slow = 1 }: LoaderDraw): string[] {
  const inks = inksFor(theme, quiet ? QUIET_RAMP : loaderNamed(name).ramp);
  const t = loopMs(now) / 1000 / slow + keyOffset(key);
  return loaderCells(name, t, size).map((row) =>
    row.map(({ glyph, energy }) => (energy > 0 ? inks.lit[Math.round(rampLevel(energy) * LEVELS)](glyph) : inks.unlit(glyph))).join(""),
  );
}
