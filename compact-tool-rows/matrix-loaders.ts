// Dot-matrix loaders in theme colours: what marks a working agent in the tree and on the board,
// and a running tool row, while `"loaders"` is "matrix"; `"loaderPack"` says which of them. The
// loaders themselves, and which one an action, a state or a pack takes, are in matrix-loader-format.ts. This module is the public surface:
// /tatui-setup's preview draws with `loaderText` too.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Color, foregroundAnsi } from "@earendil-works/pi-tui";
import { blend } from "./drawing.ts";
import { loopMs } from "./frame-clock.ts";
import { settingsText } from "./themes.ts";
import {
  DEFAULT_LOADER_PACK,
  DEFAULT_LOADER_STYLE,
  PACK_PACE,
  QUIET_RAMP,
  type LoaderName,
  type LoaderPack,
  type LoaderSize,
  type LoaderStyle,
  type RampToken,
  keyOffset,
  loaderCells,
  loaderNamed,
  packLoader,
  parseLoaderSettings,
  rampLevel,
} from "./matrix-loader-format.ts";

export {
  GENERATIVE_LOADERS,
  LOADER_CELLS,
  LOADER_NAMES,
  LOADER_PACKS,
  LOADER_STYLES,
  PACK_LOADERS,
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
  type LoaderPack,
  type LoaderSize,
  type LoaderState,
  type LoaderStyle,
  type RampToken,
} from "./matrix-loader-format.ts";

let style: LoaderStyle = DEFAULT_LOADER_STYLE;
let pack: LoaderPack = DEFAULT_LOADER_PACK;

/** "matrix" draws the loaders; "wave" keeps the braille waves pi-tatui drew before them. */
export function loaderStyle(): LoaderStyle {
  return style;
}

/** Which loaders "matrix" draws: each by its job (semantic), seeded fields only (generative), or the slowest fields, slower (calm). */
export function loaderPack(): LoaderPack {
  return pack;
}

export function applyLoaderSettings(next: LoaderStyle, nextPack: LoaderPack = DEFAULT_LOADER_PACK): void {
  style = next;
  pack = nextPack;
}

/** Read `"loaders"` and `"loaderPack"` from the settings file, over the theme it names. Returns what is wrong with them. */
export function loadLoaderSettings(): string[] {
  const { loaders, pack: nextPack, problems } = parseLoaderSettings(settingsText() ?? "{}");
  applyLoaderSettings(loaders, nextPack);
  return problems;
}

/** The loader the pack in force draws where the semantic pack draws `semantic`, for the agent or call `key`. */
export function packedLoader(semantic: LoaderName, key: string): LoaderName {
  return packLoader(pack, semantic, key);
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

/** The pace each key's loader last played at, where it is not 1, and the seconds that keep its frame when the pace changes. */
const paces = new Map<string, { pace: number; shift: number }>();

/** The time `key`'s loader has played by `seconds`, at `pace` times the usual duration: a new pace goes on from the same frame. */
function playedSeconds(key: string, seconds: number, pace: number): number {
  let known = paces.get(key) ?? { pace: 1, shift: 0 };
  if (known.pace !== pace) {
    known = { pace, shift: known.shift + seconds / known.pace - seconds / pace };
    paces.set(key, known);
  }
  return seconds / pace + known.shift;
}

/**
 * The loader `name` as styled text, one string per cell row: 3 cells wide inline, 4 by 2 as a badge.
 * A lit cell takes its ramp's colour by its energy; a cell with no dot lit is a faint ⣿. Draws no
 * frames of its own: the caller's frame clock moves it, and in reduced or off motion it is a still
 * frame (loopMs gives 0), seeded by `key`.
 */
export function loaderText(name: LoaderName, theme: Theme, { now, key = "", size = "inline", quiet = false, slow = 1 }: LoaderDraw): string[] {
  const inks = inksFor(theme, quiet ? QUIET_RAMP : loaderNamed(name).ramp);
  const t = playedSeconds(key, loopMs(now) / 1000, slow * PACK_PACE[pack]) + keyOffset(key);
  return loaderCells(name, t, size).map((row) =>
    row.map(({ glyph, energy }) => (energy > 0 ? inks.lit[Math.round(rampLevel(energy) * LEVELS)](glyph) : inks.unlit(glyph))).join(""),
  );
}
