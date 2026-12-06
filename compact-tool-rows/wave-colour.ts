// The colours of a wave's cells, option A of lab/animation-demos/colour_wave_preview.ts ("own hue"):
// each wave keeps its own colour, and each cell takes a step of a ramp around it by how high the cell
// reaches. Lower steps are darker and turn toward blue, higher steps lighter and toward yellow. Pure.

export type Rgb = [number, number, number];

/** Levels a cell's height is rounded to: 9 colours, from a flat bottom row (0) to the crest (8). */
export const WAVE_LEVELS = 8;
/** Where the hue turns to below the base colour, and above it. */
const COOL_HUE = 230;
const WARM_HUE = 55;
/** What each step away from the base changes: lightness, the share of the way to the hue, saturation lost. */
const STEP_LIGHTNESS = 0.11;
const STEP_HUE = 0.12;
const STEP_SATURATION = 0.12;
/**
 * The steps of the ramp around the base (0). The preview's ramp starts at -2; it starts one step
 * higher, so a flat bottom row stays visible on a dark background.
 */
const STEPS = [-1, 0, 1, 2];

function toHsl([r, g, b]: Rgb): Rgb {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  if (chroma === 0) return [0, 0, lightness];
  const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
  const sector = max === red ? ((green - blue) / chroma) % 6 : max === green ? (blue - red) / chroma + 2 : (red - green) / chroma + 4;
  return [(sector * 60 + 360) % 360, saturation, lightness];
}

function fromHsl([hue, saturation, lightness]: Rgb): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const base = lightness - chroma / 2;
  const [r, g, b] =
    hue < 60 ? [chroma, second, 0] : hue < 120 ? [second, chroma, 0] : hue < 180 ? [0, chroma, second] : hue < 240 ? [0, second, chroma] : hue < 300 ? [second, 0, chroma] : [chroma, 0, second];
  return [r, g, b].map((value) => Math.round((value + base) * 255)) as Rgb;
}

/** `hue` turned `amount` of the way to `target`, the short way round. */
const toward = (hue: number, target: number, amount: number): number => (hue + ((((target - hue + 540) % 360) - 180) * amount) + 360) % 360;

/**
 * The ramp's stops around `base`, darkest first. A grey keeps its hue: with no saturation only its
 * lightness moves. Lightness stays within 0.12 to 0.88, or up to the base when it is lighter than
 * that, so no step above the base is darker than it.
 */
export function ownHueStops(base: Rgb, steps = STEPS): Rgb[] {
  const [hue, saturation, lightness] = toHsl(base);
  const ceiling = Math.max(0.88, lightness);
  return steps.map((step) =>
    fromHsl([
      saturation === 0 ? hue : toward(hue, step < 0 ? COOL_HUE : WARM_HUE, Math.abs(step) * STEP_HUE),
      Math.max(0, saturation * (1 - Math.abs(step) * STEP_SATURATION)),
      Math.max(0.12, Math.min(ceiling, lightness + step * STEP_LIGHTNESS)),
    ]),
  );
}

/** The ramp around `base` at each level, 0 to WAVE_LEVELS, mixed in RGB between its stops. */
export function ownHueRamp(base: Rgb): Rgb[] {
  const stops = ownHueStops(base);
  return Array.from({ length: WAVE_LEVELS + 1 }, (_, level) => {
    const at = (level / WAVE_LEVELS) * (stops.length - 1);
    const below = Math.min(stops.length - 2, Math.floor(at));
    const share = at - below;
    return stops[below].map((value, channel) => Math.round(value + (stops[below + 1][channel] - value) * share)) as Rgb;
  });
}

/** The level of a cell that reaches `height`, 0 (the bottom row) to 1 (the crest). */
export const waveLevel = (height: number): number => Math.round(Math.max(0, Math.min(1, height)) * WAVE_LEVELS);
