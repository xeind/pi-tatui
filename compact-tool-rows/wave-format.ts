// Braille waves that tell live things apart: each agent or process keeps one shape while it runs,
// so the shape says which one it is. Pure: drawing code adds the colour, which says the state.

/** The dots of a braille cell by column, top to bottom. */
const LEFT_DOTS = [0x01, 0x02, 0x04, 0x40];
const RIGHT_DOTS = [0x08, 0x10, 0x20, 0x80];
const BRAILLE_BASE = 0x2800;

/** Radians a wave advances in a second. */
const WAVE_SPEED = 5;

/** The rows lit in one dot column: 0 is the top row, 3 the bottom. Never empty, so a cell never goes blank. */
type WaveShape = (column: number, phase: number, columns: number) => number[];

const unit = (angle: number): number => (Math.sin(angle) + 1) / 2;
/** The bottom `height` rows, 1 to 4. */
const filled = (height: number): number[] => [0, 1, 2, 3].slice(4 - height);
/** How far `column` is behind a head that crosses the columns and a gap after them, again and again. */
const behind = (column: number, phase: number, columns: number, gap: number): number => {
  const period = columns + gap;
  return ((((phase * 1.6 - column) % period) + period) % period);
};

/** The shapes, in the order agents take them. Each reads as a different motion at four cells. */
export const WAVE_SHAPES: { name: string; rows: WaveShape }[] = [
  // A filled sine: a hill that rolls to the right.
  { name: "swell", rows: (column, phase) => filled(1 + Math.round(unit(phase - column * 0.85) * 3)) },
  // Two strands that cross and part.
  { name: "helix", rows: (column, phase) => { const row = Math.round(unit(phase - column * 0.9) * 3); return row === 3 - row ? [row] : [row, 3 - row]; } },
  // One tall crest with a falling wake, on a floor.
  { name: "comet", rows: (column, phase, columns) => { const d = behind(column, phase, columns, 4); return d < 1 ? [0, 1, 2, 3] : d < 2 ? [1, 2, 3] : d < 3 ? [2, 3] : [3]; } },
  // A band two dots thick that floats up and down.
  { name: "ribbon", rows: (column, phase) => { const top = Math.round(unit(phase - column * 0.75) * 2); return [top, top + 1]; } },
  // A flat line with one spike that crosses it.
  { name: "pulse", rows: (column, phase, columns) => { const d = behind(column, phase, columns, 3); return d < 1 ? [0, 1, 2] : d < 2 ? [2, 3] : [2]; } },
  // Bars that grow from the middle, like a voice level.
  { name: "voice", rows: (column, phase) => { const level = Math.abs(Math.sin(phase * 0.9 - column * 0.7)); return level < 0.35 ? [2] : level < 0.7 ? [1, 2] : [0, 1, 2, 3]; } },
];

const shapeIndex = (name: string): number => WAVE_SHAPES.findIndex((shape) => shape.name === name);

/**
 * The wave a running tool row draws, by what the call does: data going out (comet →), data coming
 * in (comet ←), history being written (helix), a check of health (pulse), or quick local work (ribbon).
 * Undefined keeps the default running wave. `verb` is describeCommand's, `gitOp` the git diagram's;
 * a group of several commands has neither and keeps the default.
 */
export function rowWave(kind: string, verb?: string, gitOp?: string): { shape: number; reverse: boolean } | undefined {
  const [helix, comet, ribbon, pulse] = ["helix", "comet", "ribbon", "pulse"].map(shapeIndex);
  if (kind === "web" || verb === "fetch") return { shape: comet, reverse: true };
  if (kind === "file" || kind === "search" || kind === "edit") return { shape: ribbon, reverse: false };
  if (verb === "push" || gitOp === "pr") return { shape: comet, reverse: false };
  if (verb === "pull") return { shape: comet, reverse: true };
  if (verb === "commit" || verb === "branch" || gitOp === "rebase") return { shape: helix, reverse: false };
  if (verb === "test") return { shape: pulse, reverse: false };
  if (verb === "read" || verb === "list" || verb === "find" || verb === "check" || verb === "stage") return { shape: ribbon, reverse: false };
  return undefined;
}

/**
 * The shape of the agent or process at `place`: it keeps it for as long as it runs. Shape alone
 * tells agents apart; every wave takes the same state colour.
 */
export function waveShape(place: number): number {
  return ((place % WAVE_SHAPES.length) + WAVE_SHAPES.length) % WAVE_SHAPES.length;
}

/** `cells` braille cells of the wave `shape` at `now`. `crest` is how high the cell reaches, 0 to 1, for its colour. */
export function waveGlyphs(shape: number, cells: number, now: number, reverse = false): { glyph: string; crest: number }[] {
  const { rows } = WAVE_SHAPES[waveShape(shape)];
  const phase = (now / 1000) * WAVE_SPEED;
  const cols = cells * 2;
  return Array.from({ length: cells }, (_, cell) => {
    const c0 = reverse ? cols - 1 - cell * 2 : cell * 2;
    const c1 = reverse ? cols - 1 - (cell * 2 + 1) : cell * 2 + 1;
    const left = rows(c0, phase, cols);
    const right = rows(c1, phase, cols);
    const bits = left.reduce((sum, row) => sum | LEFT_DOTS[row], 0) | right.reduce((sum, row) => sum | RIGHT_DOTS[row], 0);
    return { glyph: String.fromCodePoint(BRAILLE_BASE | bits), crest: (3 - Math.min(...left, ...right)) / 3 };
  });
}

/** A wave that has gone quiet: a floor of dots, the same for every shape. */
export function flatWave(cells: number): string {
  return String.fromCodePoint(BRAILLE_BASE | LEFT_DOTS[3] | RIGHT_DOTS[3]).repeat(cells);
}

/** After this long with no activity seen, a wave lies flat. */
export const WAVE_QUIET_MS = 30_000;

/** Whether an agent whose activity was last seen at `lastBeat` has gone quiet. One never seen active is not quiet. */
export function waveIsQuiet(lastBeat: number | undefined, now: number): boolean {
  return lastBeat !== undefined && now - lastBeat >= WAVE_QUIET_MS;
}
