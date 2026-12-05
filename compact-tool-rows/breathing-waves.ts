// Breathing waves: each subagent role and each thinking level moves in its own way, in one colour.
// Ported from lab/animation-demos/breathing_waves_samples.py, the source of truth for every shape
// and timing. Pure: a wave is `draw(t, n)`, for each of `n` dot columns a mask of the rows lit at
// `t` seconds (bit 0 the top row, bit 3 the bottom). Two dot columns make one braille cell.

export type BreathingWave = {
  name: string;
  /** Seconds of the main beat. */
  period: number;
  /** Seconds each cell holds a pose; 0 when the draw already holds its poses. */
  hold: number;
  draw: (t: number, n: number) => number[];
};

const LEFT_DOTS = [0x01, 0x02, 0x04, 0x40];
const RIGHT_DOTS = [0x08, 0x10, 0x20, 0x80];

const frac = (x: number): number => x - Math.floor(x);
const near = (x: number): number => Math.floor(x + 0.5);
const ease = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;
/** Python's `%`: never negative. */
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const bit = (row: number): number => 1 << row;
/** Rows `from` to 3. */
const down = (from: number): number => 0b1111 & ~((1 << from) - 1);

/** A dot skims left to right, one column every 0.3 s: touch (ring under it), shoot up, glide, dip. */
function scout(t: number, n: number): number[] {
  const pose = Math.floor(t / 0.3);
  const cols = new Array<number>(n).fill(0);
  cols[mod(pose, n)] |= bit([2, 0, 0, 1][mod(pose, 4)]);
  const touched = mod(pose - mod(pose, 4), n);
  const ring = mod(pose, 4);
  if (ring < 2) for (const c of [touched - ring, touched + ring]) if (c >= 0 && c < n) cols[c] |= bit(3);
  return cols;
}

/** Filled water rolls toward the shore on the right in sets of two, the second wave bigger. */
function researcher(t: number, n: number): number[] {
  return Array.from({ length: n }, (_, c) => {
    const phase = t / 2.4 - c * 0.1;
    const size = mod(Math.floor(phase), 2) === 0 ? 0.7 : 1.0;
    const surge = Math.sin(Math.PI * frac(phase) ** 0.6);
    return down(4 - Math.min(4, near(1 + size * 2.8 * surge + (0.6 * c) / (n - 1))));
  });
}

/** A finger (a bar from the line down) steps one column at a time along a line, then the next line. */
function reviewer(t: number, n: number): number[] {
  const lineTime = 0.35 * n;
  const row = [0, 2][mod(Math.floor(t / lineTime), 2)];
  const x = Math.trunc(frac(t / lineTime) * n);
  const cols = new Array<number>(n).fill(0);
  for (let c = 0; c < x; c++) cols[c] |= bit(row);
  cols[x] |= down(row);
  return cols;
}

/** Listen on the left, listen on the right, then one beat at the centre that settles in three steps. */
function verifier(t: number, n: number): number[] {
  const u = frac(t / 2.4) * 2.4;
  const cols = new Array<number>(n).fill(0);
  const mid = Math.floor(n / 2);
  if (u < 1.5) {
    for (const c of u < 0.75 ? [mid - 3, mid - 2] : [mid + 1, mid + 2]) cols[c] |= down(2);
    return cols;
  }
  const step = Math.min(2, Math.trunc((u - 1.5) / 0.3));
  for (const c of [mid - 1, mid]) cols[c] |= down(step);
  for (const c of [mid - 2, mid + 1]) if (c >= 0 && c < n) cols[c] |= down(step + 1);
  return cols;
}

/** Bricks: each is laid a row above its place, then pressed down. A full course sinks a row; the bond alternates. */
function worker(t: number, n: number): number[] {
  const width = 3;
  const gap = 1;
  const course = (k: number): number[][] => {
    const shift = (k % 2) * Math.floor((width + gap) / 2);
    const bricks: number[][] = [];
    for (let s = shift ? shift - width - gap : 0; s < n; s += width + gap) {
      const brick = [s, s + 1, s + 2].filter((c) => c >= 0 && c < n);
      if (brick.length) bricks.push(brick);
    }
    return bricks;
  };
  const courses = [course(0), course(1)];
  const steps = [0, 1].flatMap((k) => courses[k].map((_, b) => [k, b] as const));
  const s = Math.trunc(frac(t / (steps.length * 2 * 0.35)) * steps.length * 2);
  const [k, b] = steps[s >> 1];
  const cols = new Array<number>(n).fill(0);
  for (const brick of courses[1 - k]) for (const c of brick) cols[c] |= bit(3);
  for (const brick of courses[k].slice(0, b)) for (const c of brick) cols[c] |= bit(2);
  for (const c of courses[k][b]) cols[c] |= bit(s % 2 ? 2 : 1);
  return cols;
}

/** A balance: two weights at the ends of a beam that tips one way, then the other, slowly. One body: every cell takes the same 0.3 s pose. */
function oracle(t: number, n: number): number[] {
  const tilt = Math.sin((2 * Math.PI * Math.floor(t / 0.3) * 0.3) / 5.2);
  return Array.from({ length: n }, (_, c) => {
    const side = (2 * c - (n - 1)) / (n - 1);
    if (c === 0 || c === n - 1) {
      const top = near(1 + tilt * side);
      return bit(top) | bit(top + 1);
    }
    return bit(near(1.5 + tilt * side * 1.2));
  });
}

/** A moth circles a fixed lamp at an uneven speed, turns back, darts in, and never settles. One body: every cell takes the same 0.28 s pose. */
function adversary(t: number, n: number): number[] {
  const at = Math.floor(t / 0.28) * 0.28;
  const lamp = [Math.floor(n / 2) - 1, Math.floor(n / 2)];
  const angle = (2 * Math.PI * at) / 1.6 + 2.2 * Math.sin((2 * Math.PI * at) / 2.7);
  const reach = 1 - 0.5 * Math.sin((2 * Math.PI * at) / 2.1) ** 8;
  const x = (n - 1) / 2 + Math.max(1.2, n / 2 - 0.3) * reach * Math.cos(angle);
  const y = 1.5 + 1.6 * reach * Math.sin(angle);
  const cols = new Array<number>(n).fill(0);
  for (const c of lamp) cols[c] |= bit(1) | bit(2);
  const mx = Math.max(0, Math.min(n - 1, near(x)));
  let my = Math.max(0, Math.min(3, near(y)));
  // It brushes the lamp's edge, never rests in it.
  if (lamp.includes(mx) && (my === 1 || my === 2)) my = y < 1.5 ? 0 : 3;
  cols[mx] |= bit(my);
  return cols;
}

/** Footprints, low and high in turn, one column further every 0.45 s. Even, nothing else. */
function delegate(t: number, n: number): number[] {
  const step = Math.floor(t / 0.45);
  const pattern = [bit(3), 0, bit(2), 0];
  return Array.from({ length: n }, (_, c) => pattern[mod(c - step, 4)]);
}

/** A bar turns about its centre an eighth of a half turn (0.3 s), holds still to check (0.6 s), turns again. */
function checkFixer(t: number, n: number): number[] {
  const k = Math.floor(t / 0.9);
  const angle = ((2 * k + (frac(t / 0.9) < 1 / 3 ? 1 : 2)) * Math.PI) / 8;
  const across = Math.sin(angle);
  const along = Math.cos(angle);
  return Array.from({ length: n }, (_, c) => {
    let rows = 0;
    for (let r = 0; r < 4; r++) {
      const dx = c - (n - 1) / 2;
      const dy = r - 1.5;
      if (Math.abs(-dx * across + dy * along) <= 0.6 && Math.abs(dx * along + dy * across) <= 3) rows |= bit(r);
    }
    return rows;
  });
}

export const ROLE_WAVES: BreathingWave[] = [
  { name: "scout", period: 1.2, hold: 0, draw: scout },
  { name: "researcher", period: 2.4, hold: 0.3, draw: researcher },
  { name: "reviewer", period: 2.8, hold: 0, draw: reviewer },
  { name: "verifier", period: 2.4, hold: 0, draw: verifier },
  { name: "worker", period: 3.5, hold: 0, draw: worker },
  { name: "oracle", period: 5.2, hold: 0, draw: oracle },
  { name: "adversary", period: 1.6, hold: 0, draw: adversary },
  { name: "delegate", period: 1.8, hold: 0, draw: delegate },
  { name: "check-fixer", period: 3.6, hold: 0, draw: checkFixer },
];
const ROLE_ALIASES: Record<string, string> = { implementer: "worker", "second-guesser": "oracle" };

/** The wave of an agent role, by pi's agent name; undefined for a role with no wave of its own. */
export function roleWave(agent: string | undefined): BreathingWave | undefined {
  const name = agent === undefined ? undefined : (ROLE_ALIASES[agent] ?? agent);
  return ROLE_WAVES.find((wave) => wave.name === name);
}

/** 0 to 1 over one breath at `u` (0 to 1): ease in, hold, ease out, rest. */
function breath(u: number, inhale: number, hold: number, exhale: number): number {
  if (u < inhale) return ease(u / inhale);
  if (u < inhale + hold) return 1;
  return 1 - ease((u - inhale - hold) / exhale);
}

/** A line of swells across the strip whose depth rises and falls with the breath; it never goes flat. */
function thinking(period: number, shape: [number, number, number], depth: [number, number], wavelength: number, drift: number): BreathingWave["draw"] {
  return (t, n) => {
    const b = breath(frac(t / period), ...shape);
    const amp = depth[0] + (depth[1] - depth[0]) * b;
    return Array.from({ length: n }, (_, c) => {
      const h = amp * (0.5 + 0.5 * Math.sin(2 * Math.PI * (c / wavelength - drift * t)));
      const top = 3 - Math.min(3, near(h));
      return b > 0.5 && top < 2 ? bit(top) | bit(Math.min(3, top + 1)) : bit(top);
    });
  };
}

export const THINKING_WAVES: BreathingWave[] = [
  { name: "low", period: 1.4, hold: 0.28, draw: thinking(1.4, [0.3, 0.0, 0.35], [1.2, 2.2], 6, 0.35) },
  { name: "medium", period: 2.8, hold: 0.3, draw: thinking(2.8, [0.45, 0.0, 0.55], [1.4, 2.6], 10, 0.15) },
  { name: "high", period: 4.4, hold: 0.4, draw: thinking(4.4, [0.3, 0.2, 0.4], [1.6, 3.0], 14, 0.06) },
  { name: "xhigh", period: 6.0, hold: 0.5, draw: thinking(6.0, [0.35, 0.0, 0.45], [1.6, 3.0], 20, 0.02) },
];
const LEVEL_ALIASES: Record<string, string> = { minimal: "low", max: "xhigh" };

/** The strip of pi's thinking level; undefined when thinking is off. */
export function thinkingWave(level: string): BreathingWave | undefined {
  const name = LEVEL_ALIASES[level] ?? level;
  return THINKING_WAVES.find((wave) => wave.name === name);
}

/** The columns at `t`. With a hold, each cell samples time on its own grid, staggered across the cells. */
export function columnsAt(wave: BreathingWave, t: number, cells: number): number[] {
  const n = 2 * cells;
  if (!wave.hold) return wave.draw(t, n);
  const cols: number[] = [];
  for (let i = 0; i < cells; i++) {
    const lag = (wave.hold * i) / cells;
    cols.push(...wave.draw(Math.floor((t + lag) / wave.hold) * wave.hold - lag, n).slice(2 * i, 2 * i + 2));
  }
  return cols;
}

/** Seconds a wave's agent at `place` runs ahead, so parallel agents of one wave never move in lockstep. */
export function waveOffset(wave: BreathingWave, place: number): number {
  return place * wave.period * 0.618;
}

/** `cells` braille cells of `wave` at `t` seconds. `crest` is how high the cell reaches, 0 to 1, for its colour. */
export function breathingGlyphs(wave: BreathingWave, t: number, cells: number): { glyph: string; crest: number }[] {
  const cols = columnsAt(wave, t, cells);
  return Array.from({ length: cells }, (_, i) => {
    const left = cols[2 * i];
    const right = cols[2 * i + 1];
    let bits = 0;
    for (let r = 0; r < 4; r++) bits |= (left & bit(r) ? LEFT_DOTS[r] : 0) | (right & bit(r) ? RIGHT_DOTS[r] : 0);
    const lit = left | right;
    // The lowest set bit is the top lit row.
    const crest = lit ? (3 - Math.log2(lit & -lit)) / 3 : 0;
    return { glyph: String.fromCodePoint(0x2800 | bits), crest };
  });
}
