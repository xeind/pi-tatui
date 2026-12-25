// What a running call's timer shows beyond the elapsed time: its timeout, and the command's usual
// duration. Pure: no pi imports, so it can be unit tested.

export const HEAT_KINDS = ["steps", "smooth"] as const;
export const GAUGE_KINDS = ["cell", "blocks", "shade", "braille", "none"] as const;
export const NUMBER_KINDS = ["elapsed", "countdown"] as const;

/** How the timer is drawn. Each field picks one of the drawings that share a place on the line. */
export type TimerSettings = {
  /** The running timer's colour: two steps at 10 s and 30 s, or a smooth warm-up. */
  heat: (typeof HEAT_KINDS)[number];
  /** The gauge beside the timer of a call that has a timeout. */
  timeoutGauge: (typeof GAUGE_KINDS)[number];
  /** The number shown for a call that has a timeout: `42s/2m`, or the time left as `-1:18`. */
  timeoutNumber: (typeof NUMBER_KINDS)[number];
  /** Show a bar with a mark at the command's usual duration. */
  usualDuration: boolean;
};

export const DEFAULT_TIMER_SETTINGS: TimerSettings = { heat: "steps", timeoutGauge: "cell", timeoutNumber: "elapsed", usualDuration: false };

/** Read `{ "timer": { ... } }` from the settings file's text. A wrong entry keeps its default and is reported. */
export function parseTimerSettings(text: string): { timer: TimerSettings; problems: string[] } {
  const timer = { ...DEFAULT_TIMER_SETTINGS };
  const problems: string[] = [];
  let entries: unknown;
  try {
    entries = (JSON.parse(text) as { timer?: unknown } | null)?.timer;
  } catch {
    return { timer, problems: [] }; // The colour settings report a file that is not JSON.
  }
  if (entries === undefined) return { timer, problems };
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return { timer, problems: ['"timer" must be an object'] };
  const choices: Record<string, readonly unknown[]> = { heat: HEAT_KINDS, timeoutGauge: GAUGE_KINDS, timeoutNumber: NUMBER_KINDS, usualDuration: [true, false] };
  for (const [key, value] of Object.entries(entries)) {
    if (!Object.hasOwn(choices, key)) problems.push(`"timer.${key}" is not a setting`);
    else if (!choices[key].includes(value)) problems.push(`"timer.${key}" must be one of ${choices[key].map((choice) => JSON.stringify(choice)).join(", ")}`);
    else (timer as Record<string, unknown>)[key] = value;
  }
  return { timer, problems };
}

function clock(ms: number): string {
  const whole = Math.floor(ms / 1000);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** The share of a timeout that is used, from 0 to 1. */
export function timeoutUsed(elapsedMs: number, timeoutSeconds: number): number {
  return Math.max(0, Math.min(1, elapsedMs / (timeoutSeconds * 1000)));
}

/** `42s/2m`, or the time left as `-1:18`. The time left stops at `-0:00`. */
export function timeoutNumber(kind: TimerSettings["timeoutNumber"], elapsedMs: number, timeoutSeconds: number): string {
  if (kind === "countdown") {
    const left = Math.max(0, Math.ceil(timeoutSeconds - elapsedMs / 1000));
    return `-${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  }
  // A limit of whole minutes reads `2m`; one minute reads `60s`, as the call was given it.
  const limit = timeoutSeconds % 60 !== 0 ? clock(timeoutSeconds * 1000) : timeoutSeconds >= 120 ? `${timeoutSeconds / 60}m` : `${timeoutSeconds}s`;
  return `${clock(Math.min(elapsedMs, timeoutSeconds * 1000))}/${limit}`;
}

/**
 * How warm a timeout's drawing is, from 0 (calm) to 1 (out of time). It stays calm until `from` of
 * the timeout is used, then rises evenly.
 */
export function timeoutWarmth(used: number, from: number): number {
  return used <= from ? 0 : Math.min(1, (used - from) / (1 - from));
}

/** The share of the timeout at which each drawing starts to warm. */
export const NUMBER_WARMS_FROM = 0.75;
export const GAUGE_WARMS_FROM: Record<Exclude<TimerSettings["timeoutGauge"], "none">, number> = { cell: 0, blocks: 0, shade: 0, braille: 0.65 };

const EIGHTHS_UP = "▁▂▃▄▅▆▇█";
const EIGHTHS_RIGHT = "▏▎▍▌▋▊▉█";
const SHADES = "▒▓█";
const BLOCK_CELLS = 5;
const BRAILLE_LEFT = [0x40, 0x04, 0x02, 0x01];
const BRAILLE_RIGHT = [0x80, 0x20, 0x10, 0x08];

/** One cell of a gauge: `lit` cells take the gauge's colour, the others the border colour. */
export type GaugeCell = { glyph: string; lit: boolean };

/** The gauge for the share of a timeout that is used. Every kind has a fixed number of cells. */
export function timeoutGauge(kind: Exclude<TimerSettings["timeoutGauge"], "none">, used: number): GaugeCell[] {
  if (kind === "cell") return [{ glyph: EIGHTHS_UP[Math.round(used * 7)], lit: true }];
  if (kind === "braille") {
    // Ten dot columns drain from the right: a column that still holds time is full, the last one shrinks.
    const left = (1 - used) * BLOCK_CELLS * 2;
    const height = (column: number) => (left > column ? Math.round(Math.min(1, left - column) * 3) + 1 : 1);
    return Array.from({ length: BLOCK_CELLS }, (_, cell) => {
      let bits = 0;
      for (let row = 0; row < height(2 * cell); row++) bits |= BRAILLE_LEFT[row];
      for (let row = 0; row < height(2 * cell + 1); row++) bits |= BRAILLE_RIGHT[row];
      return { glyph: String.fromCodePoint(0x2800 | bits), lit: left > 2 * cell };
    });
  }
  return Array.from({ length: BLOCK_CELLS }, (_, cell) => {
    const fill = Math.max(0, Math.min(1, used * BLOCK_CELLS - cell));
    if (kind === "shade") return fill > 0 ? { glyph: SHADES[Math.min(2, Math.floor(fill * 3))], lit: true } : { glyph: "░", lit: false };
    const eighths = Math.round(fill * 8);
    return eighths > 0 ? { glyph: EIGHTHS_RIGHT[eighths - 1], lit: true } : { glyph: " ", lit: false };
  });
}

/** The elapsed times at which the stepped timer changes colour when the command has no usual duration. */
export const HEAT_STEPS_MS = [10_000, 30_000];

/** How long the running timer takes to ease into the colour of a new tier. */
export const TIMER_EASE_MS = 280;

/**
 * A running timer's colour tier, 0 at rest to 2: from the usual duration and twice it when known,
 * else from HEAT_STEPS_MS. `toward` eases 0 to 1 from tier `from` into `tier` over TIMER_EASE_MS.
 */
export type TimerHeat = { tier: number; from: number; toward: number; usual: boolean };

export function timerHeat(elapsedMs: number | undefined, usualMs?: number): TimerHeat {
  const usual = usualMs !== undefined;
  const steps = usual ? [usualMs, 2 * usualMs] : HEAT_STEPS_MS;
  const tier = elapsedMs === undefined ? 0 : steps.filter((step) => elapsedMs >= step).length;
  if (tier === 0 || elapsedMs === undefined) return { tier: 0, from: 0, toward: 1, usual };
  const progress = Math.min(1, (elapsedMs - steps[tier - 1]) / TIMER_EASE_MS);
  return { tier, from: tier - 1, toward: 1 - (1 - progress) ** 3, usual };
}

const USUAL_CELLS = 12;
const USUAL_MARK = 7;

/** One cell of the usual-duration bar. */
export type UsualCell = { glyph: string; kind: "mark" | "within" | "over" | "empty" };

/** A bar that fills as time passes, with a mark at the usual duration. Past the mark the cells are `over`. */
export function usualBar(elapsedMs: number, usualMs: number): UsualCell[] {
  const filled = (elapsedMs / usualMs) * USUAL_MARK;
  return Array.from({ length: USUAL_CELLS }, (_, cell): UsualCell => {
    if (cell === USUAL_MARK) return { glyph: "┃", kind: "mark" };
    if (cell < filled) return { glyph: "━", kind: cell > USUAL_MARK ? "over" : "within" };
    return { glyph: "─", kind: "empty" };
  });
}

/** Durations of earlier runs, by command text, newest last. */
export type DurationHistory = Record<string, number[]>;

const HISTORY_RUNS = 5;
const HISTORY_COMMANDS = 200;
/** A command is given a usual duration once it has run this often, and only if it usually takes this long. */
const USUAL_MIN_RUNS = 2;
export const USUAL_MIN_MS = 3_000;

/** `history` with one more run of `command`. The oldest runs, and the commands not run for longest, drop out. */
export function withDuration(history: DurationHistory, command: string, ms: number): DurationHistory {
  const rest = Object.entries(history).filter(([key]) => key !== command);
  const runs = [...(history[command] ?? []), Math.round(ms)].slice(-HISTORY_RUNS);
  return Object.fromEntries([...rest, [command, runs] as [string, number[]]].slice(-HISTORY_COMMANDS));
}

/** The command's usual duration: the median of its recorded runs. Undefined when there is too little to go on. */
export function usualDuration(history: DurationHistory, command: string): number | undefined {
  const runs = history[command];
  if (!Array.isArray(runs) || runs.length < USUAL_MIN_RUNS) return undefined;
  const sorted = [...runs].sort((a, b) => a - b);
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return median >= USUAL_MIN_MS ? median : undefined;
}

/** `usual 18s`, as the bar's caption. */
export function usualCaption(usualMs: number): string {
  return `usual ${clock(usualMs)}`;
}
