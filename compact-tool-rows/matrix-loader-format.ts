// Dot-matrix loaders: an 8x8 field of light that moves, drawn as braille. Each loader has a job
// (reading, editing, testing, asking …) and a ramp of theme tokens it is coloured in. Ported from
// rex-pack's ui/src/loaders.ts and ui/scripts/demo_loaders.ts, with its colours replaced by theme
// tokens. Pure: no pi imports, so node:test can load it.
import { brailleGlyphs } from "./braille-dots.ts";

/** The foreground tokens every pi theme has and the rows may mix (drawing.ts probes the same set). */
export type RampToken = "text" | "dim" | "muted" | "border" | "borderMuted" | "accent" | "success" | "warning" | "error" | "mdLink";

export const SEMANTIC_LOADERS = [
  "radar-sweep",
  "scanner",
  "weave",
  "diff-shift",
  "forge",
  "equalizer",
  "commit-rail",
  "orbit",
  "heartbeat",
  "beacon",
  "cascade",
  "prism",
] as const;
/** The loaders an agent takes by its key when its action names no job. */
export const GENERATIVE_LOADERS = ["aurora", "tide", "galaxy", "plasma"] as const;
export const LOADER_NAMES = [...SEMANTIC_LOADERS, ...GENERATIVE_LOADERS] as const;
export type LoaderName = (typeof LOADER_NAMES)[number];

export type Loader = {
  name: LoaderName;
  /** What it stands for, in a few words: "reading", "running tests". */
  job: string;
  /** Its colours from faint to bright: an energy of 0 draws the first, 1 the last. */
  ramp: readonly RampToken[];
  /** Seconds added to the clock, so loaders side by side never start on the same frame. */
  phase: number;
  /** The light at matrix point (x, y), each 0 to 7, at `t` seconds: 0 to 1. */
  sample: (x: number, y: number, t: number) => number;
};

/** The ramp a queued agent's loader is drawn in, whatever the loader: it waits, so it stays faint. */
export const QUIET_RAMP: readonly RampToken[] = ["borderMuted", "border", "dim"];

const mod = (a: number, b: number): number => ((a % b) + b) % b;
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const gauss = (d: number, sigma: number): number => Math.exp(-(d * d) / (2 * sigma * sigma));
const easeOutCubic = (u: number): number => 1 - (1 - clamp01(u)) ** 3;
const easeInOutCubic = (u: number): number => {
  const x = clamp01(u);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
};
const easeInOutQuart = (u: number): number => {
  const x = clamp01(u);
  return x < 0.5 ? 8 * x * x * x * x : 1 - (-2 * x + 2) ** 4 / 2;
};
const easeOutQuint = (u: number): number => 1 - (1 - clamp01(u)) ** 5;
const easeOutExpo = (u: number): number => {
  const x = clamp01(u);
  return x === 1 ? 1 : 1 - 2 ** (-10 * x);
};
export const smootherstep = (edge0: number, edge1: number, x: number): number => {
  const u = clamp01((x - edge0) / (edge1 - edge0));
  return u * u * u * (u * (u * 6 - 15) + 10);
};
function breathe(t: number, period: number, expandShare: number, holdShare: number): number {
  const p = mod(t, period) / period;
  if (p < expandShare) return easeOutQuint(p / expandShare);
  if (p < expandShare + holdShare) return 1;
  return 1 - easeInOutCubic((p - expandShare - holdShare) / (1 - expandShare - holdShare));
}
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const h = len2 > 0 ? clamp01(((px - ax) * dx + (py - ay) * dy) / len2) : 0;
  return Math.hypot(px - (ax + dx * h), py - (ay + dy * h));
}
const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The generative loaders' intensity: rex-pack reads it from the agent's CPU; here it is fixed. */
const INTENSITY = 0.5;
const ORBIT_SPECS: readonly [number, number, number, number][] = [
  [3.0, 1.5, 2.3, 0.0],
  [1.7, 3.0, -1.9, 2.1],
  [2.7, 2.5, 1.4, 4.2],
];

const LOADERS: readonly Loader[] = [
  {
    name: "radar-sweep",
    job: "reading",
    ramp: ["border", "mdLink", "accent", "text"],
    phase: 0,
    sample: (x, y, t) => {
      const cx = x - 3.5;
      const cy = y - 3.5;
      const r = Math.hypot(cx, cy);
      if (r > 3.9) return 0;
      const beam = mod(t * 2.5, Math.PI * 2) - Math.PI;
      const behind = mod(beam - Math.atan2(cy, cx), Math.PI * 2);
      const wedge = behind < 1.9 ? (1 - easeOutCubic(behind / 1.9)) * smootherstep(4.1, 0.6, r) : 0;
      const center = gauss(r, 0.6) * 0.7;
      const ping1 = gauss(Math.hypot(x - 5.4, y - 2.1), 0.7) * Math.exp(-mod(beam - Math.atan2(-1.4, 1.9), Math.PI * 2) * 1.4);
      const ping2 = gauss(Math.hypot(x - 1.8, y - 5.2), 0.7) * Math.exp(-mod(beam - Math.atan2(1.7, -1.7), Math.PI * 2) * 1.4);
      return clamp01(Math.max(wedge, center, ping1 * 1.1, ping2 * 1.1));
    },
  },
  {
    name: "scanner",
    job: "searching",
    ramp: ["border", "accent", "mdLink"],
    phase: 2.25,
    sample: (x, y, t) => {
      const px = mod(t, 2.4) / 2.4;
      const py = mod(t + 1.2, 2.4) / 2.4;
      const sx = (px < 0.5 ? easeInOutCubic(px * 2) : 1 - easeInOutCubic((px - 0.5) * 2)) * 7;
      const sy = (py < 0.5 ? easeInOutCubic(py * 2) : 1 - easeInOutCubic((py - 0.5) * 2)) * 7;
      return clamp01(Math.max(gauss(x - sx, 0.58) * 0.62, gauss(y - sy, 0.58) * 0.62, gauss(Math.hypot(x - sx, y - sy), 0.95)));
    },
  },
  {
    name: "weave",
    job: "editing",
    ramp: ["border", "accent", "text"],
    phase: 2.25,
    sample: (x, y, t) => {
      const wave = Math.sin(x * 0.75 + t * 2.8) * 2.1;
      const d1 = gauss(y - (3.5 + wave), 0.62);
      const d2 = gauss(y - (3.5 - wave), 0.62);
      return clamp01(Math.max(d1 * 0.78, d2 * 0.78, d1 * d2 * 2.2));
    },
  },
  {
    name: "diff-shift",
    job: "diffing",
    ramp: ["border", "success", "text"],
    phase: 0.75,
    sample: (x, y, t) => {
      const p = mod(t, 2.4) / 2.4;
      const shift = (p < 0.5 ? easeInOutQuart(p * 2) : 1 - easeInOutQuart((p - 0.5) * 2)) * 2.4 - 1.2;
      const top = gauss(y - 2.0, 0.6) * smootherstep(2.6, 1.4, Math.abs(x - (3.5 + shift)));
      const bottom = gauss(y - 5.0, 0.6) * smootherstep(2.6, 1.4, Math.abs(x - (3.5 - shift)));
      return clamp01(Math.max(top, bottom));
    },
  },
  {
    name: "forge",
    job: "building",
    ramp: ["border", "muted", "accent", "text"],
    phase: 1.5,
    sample: (x, y, t) => {
      let best = gauss(y - 7.1, 0.75) * gauss(x - 3.5, 2.2) * 0.55;
      for (let i = 0; i < 6; i++) {
        const life = mod(t * 0.95 + i * 0.167, 1);
        const vx = ((i % 3) - 1) * 1.7 + Math.sin(i * 2.3) * 0.6;
        const sx = 3.5 + vx * life * 1.6;
        const sy = 7.0 - (10.5 * life - 5.5 * life * life);
        const spark = gauss(Math.hypot(x - sx, y - sy), 0.72) * Math.sin(life * Math.PI) * 1.15;
        if (spark > best) best = spark;
      }
      return clamp01(best);
    },
  },
  {
    name: "equalizer",
    job: "running tests",
    ramp: ["border", "success", "mdLink"],
    phase: 3.75,
    sample: (x, y, t) => {
      const col = Math.floor(x / 2);
      const h = 2.0 + Math.sin(t * (2.2 + col * 0.55) + col * 1.4) * 1.9 + Math.sin(t * (3.7 - col * 0.4) + col * 0.9) * 1.2;
      const top = 7.2 - clamp01(h / 6.2) * 6.4;
      if (y < top - 0.9) return 0;
      if (y < top + 0.6) return 1.0;
      return clamp01(0.45 + 0.35 * (1 - (y - top) / 7));
    },
  },
  {
    name: "commit-rail",
    job: "git",
    ramp: ["border", "accent", "success"],
    phase: 1.5,
    sample: (x, y, t) => {
      const rail = gauss(x - 3.5, 0.52) * 0.42;
      const pos = mod(t * 1.4, 3);
      const step = Math.floor(pos);
      const frac = pos - step;
      const nodeY = mod(6.0 - (step + easeOutExpo(Math.min(1, frac / 0.55))) * 2.2, 8);
      const distance = Math.hypot(x - 3.5, y - nodeY);
      const node = gauss(distance, 0.92);
      const bloom = frac > 0.45 ? Math.sin(((frac - 0.45) / 0.55) * Math.PI) * gauss(Math.abs(distance - 1.8), 0.55) : 0;
      return clamp01(Math.max(rail, node, bloom));
    },
  },
  {
    name: "orbit",
    job: "running agents",
    ramp: ["border", "mdLink", "accent"],
    phase: 3.0,
    sample: (x, y, t) => {
      const core = gauss(Math.hypot(x - 3.5, y - 3.5), 0.85) * (0.72 + 0.25 * Math.sin(t * 3));
      let satellite = 0;
      for (const [rx, ry, speed, offset] of ORBIT_SPECS) {
        for (let k = 0; k < 5; k++) {
          const a = t * speed + offset - k * 0.22;
          const v = gauss(Math.hypot(x - (3.5 + Math.cos(a) * rx), y - (3.5 + Math.sin(a) * ry)), 0.68) * Math.exp(-k * 0.45);
          if (v > satellite) satellite = v;
        }
      }
      return clamp01(Math.max(core, satellite));
    },
  },
  {
    name: "heartbeat",
    job: "asking",
    ramp: ["border", "warning", "text"],
    phase: 0.75,
    sample: (x, y, t) => {
      const p = mod(t, 1.85) / 1.85;
      const lub = p < 0.24 ? Math.sin((p / 0.24) * Math.PI) : 0;
      const dub = p >= 0.22 && p < 0.56 ? Math.sin(((p - 0.22) / 0.34) * Math.PI) * 0.85 : 0;
      const beat = Math.max(lub, dub);
      const r = Math.hypot(x - 3.5, y - 3.5);
      const ring = gauss(Math.abs(r - (0.6 + easeOutQuint(beat) * 2.6)), 0.65) * (0.25 + 0.75 * beat);
      const core = gauss(r, 0.85 + beat * 0.45) * (0.35 + 0.65 * beat);
      return clamp01(Math.max(ring, core));
    },
  },
  {
    name: "beacon",
    job: "failed",
    ramp: ["border", "error", "text"],
    phase: 5.25,
    sample: (x, y, t) => {
      const p = mod(t, 1.9) / 1.9;
      const envelope = p < 0.14 ? easeOutQuint(p / 0.14) : p < 0.3 ? 1 : 1 - easeOutCubic((p - 0.3) / 0.7);
      const cross = Math.max(gauss(Math.abs(x - y), 0.62), gauss(Math.abs(x + y - 7), 0.62));
      return clamp01(cross * smootherstep(4.6, 2.2, Math.hypot(x - 3.5, y - 3.5)) * (0.22 + 0.78 * envelope));
    },
  },
  {
    name: "cascade",
    job: "running a command",
    ramp: ["border", "dim", "success"],
    phase: 3.75,
    sample: (x, y, t) => {
      const speed = 2.6 + ((x * 37) % 5) * 0.55;
      const offset = ((x * 53) % 11) * 0.73;
      const behind = mod(t * speed + offset, 11) - 1.5 - y;
      if (behind < -0.6 || behind > 4.8) return 0;
      if (behind < 0) return gauss(behind, 0.4);
      return clamp01(Math.exp(-behind / 1.75));
    },
  },
  {
    name: "prism",
    job: "thinking",
    ramp: ["border", "accent", "mdLink", "text"],
    phase: 4.5,
    sample: (x, y, t) => {
      const angle = t * 1.15 + Math.sin(t * 1.15) * 0.35;
      const radius = 2.1 + 1.15 * breathe(t, 3.0, 0.45, 0.1);
      let best = 0;
      for (let i = 0; i < 4; i++) {
        const a = angle + (i * Math.PI) / 2;
        const b = a + Math.PI / 2;
        const [ax, ay] = [3.5 + Math.cos(a) * radius, 3.5 + Math.sin(a) * radius];
        const [bx, by] = [3.5 + Math.cos(b) * radius, 3.5 + Math.sin(b) * radius];
        best = Math.max(best, gauss(segmentDistance(x, y, ax, ay, bx, by), 0.52) * 0.78, gauss(Math.hypot(x - ax, y - ay), 0.65));
      }
      return clamp01(best);
    },
  },
  {
    name: "aurora",
    job: "working",
    ramp: ["mdLink", "accent", "success", "text"],
    phase: 0,
    sample: (x, y, t) => {
      const centre = 3 + 2 * Math.sin(x * 0.7 + t * 0.9) + Math.sin(x * 1.3 - t * 0.5);
      const width = 1.0 + 0.5 * Math.sin(t * 0.6 + x) + INTENSITY * 0.5;
      return clamp01(gauss(y - centre, width) * (0.6 + 0.4 * Math.sin(t * 2 + x * 1.7)) * (0.7 + 0.5 * INTENSITY));
    },
  },
  {
    name: "tide",
    job: "working",
    ramp: ["border", "mdLink", "accent"],
    phase: 0,
    sample: (x, y, t) => {
      const line = 4.2 + (1.4 + INTENSITY) * Math.sin(t * 0.8) + 0.7 * Math.sin(x * 0.9 + t * 2.2);
      const depth = y - line;
      if (depth < 0) return 0;
      return depth < 1 ? 1 : clamp01(0.62 - depth * 0.09);
    },
  },
  {
    name: "galaxy",
    job: "working",
    ramp: ["border", "accent", "mdLink", "text"],
    phase: 0,
    sample: (x, y, t) => {
      const dx = x - 3.5;
      const dy = y - 3.5;
      const r = Math.hypot(dx, dy);
      const arm = (Math.sin(2 * Math.atan2(dy, dx) - r * (0.9 + 0.4 * INTENSITY) + t * 1.6) * 0.5 + 0.5) ** 1.5;
      return clamp01(arm * smootherstep(4.6, 0.3, r) + gauss(r, 0.8) * 0.85);
    },
  },
  {
    name: "plasma",
    job: "working",
    ramp: ["border", "accent", "success"],
    phase: 0,
    sample: (x, y, t) => {
      const r = Math.hypot(x - 3.5 + 2 * Math.sin(t * 0.7), y - 3.5);
      const v = (Math.sin(x * 0.9 + t * 1.4) + Math.sin(y * 0.8 - t * 1.1) + Math.sin((x + y) * 0.55 + t * 1.7) + Math.sin(r * 0.9 - t * 1.5)) / 8 + 0.5;
      return smootherstep(0.3 - 0.1 * INTENSITY, 0.88, v);
    },
  },
];

const BY_NAME = new Map(LOADERS.map((loader) => [loader.name, loader]));

export function loaderNamed(name: LoaderName): Loader {
  const loader = BY_NAME.get(name);
  if (!loader) throw new Error(`no loader named ${name}`);
  return loader;
}

/** FNV-1a of `key`: the same key gives the same loader and the same start, in every session. */
export function keyHash(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The generative loader an agent keeps for as long as it runs, chosen by its call key. */
export function generativeLoader(key: string): LoaderName {
  return GENERATIVE_LOADERS[keyHash(key || "default") % GENERATIVE_LOADERS.length];
}

/** Seconds an agent's loader runs ahead, by its key, so two agents on one loader draw different frames. */
export function keyOffset(key: string): number {
  return (keyHash(key || "default") % 1000) / 100;
}

const EDIT_TOOLS = new Set(["edit", "write", "multiedit", "apply_patch", "notebookedit"]);
const SEARCH_TOOLS = new Set(["grep", "find", "ls", "glob", "search", "rg", "fd"]);
const AGENT_TOOLS = new Set(["subagents", "subagent", "task", "delegate"]);
const DIFFING = /\bgit\s+(diff|show|log)\b/;
const SHIPPING = /\b(git\s+(push|pull|commit|merge|rebase|tag|add|checkout|switch|branch)|gh\s+(pr|release))\b/;
/** The start of a step, past what runs the program after it: shell keywords, assignments, sudo, npx, a shell, a path. */
const STEP = String.raw`(?:^|[;&|(]\s*)(?:(?:!|if|then|else|elif|while|until|do|[A-Za-z_]\w*=\S*|(?:sudo|doas)(?:\s+-u\s+\S+)?|env|nice|nohup|time|xcrun|npx|bunx|(?:npm|pnpm|bun|yarn)(?:\s+(?:exec|run|x))?|(?:uv|poetry|pipenv)\s+run|(?:ba|z)?sh|python3?\s+-m|g?timeout\s+\S+|-\S+)\s+)*(?:[^\s;&|(]*/)?`;
const TESTING = new RegExp(String.raw`${STEP}(?:(?:npm|pnpm|bun|yarn)\s+(?:run\s+)?test|pytest|jest|vitest|playwright|node\s+--test|cargo\s+test|go\s+test|run_checks)\b`);
const BUILDING = new RegExp(String.raw`${STEP}(?:tsc|make|cargo|xcodebuild|gradle|go\s+build|swift\s+build|(?:npm|pnpm|bun|yarn)\s+(?:run\s+)?build)\b`);
const WRITING = /\b(cat|tee)\s+>|\bsed\s+-i\b/;
const SEARCHING = /(^|[;&|(]\s*)(rg|grep|find|fd|ls|tree)\b/;
const READING = /(^|[;&|(]\s*)(cat|head|tail|less|wc)\b/;

/**
 * The loader for what an agent does now, from the action the tree reads from its session
 * (subagent-format.ts `currentAction`): "reading x", "editing x", "running npm test", "running grep",
 * "thinking · last ran …". Undefined when the action names no job: the caller takes the agent's own
 * generative loader.
 */
export function actionLoader(action: string | undefined): LoaderName | undefined {
  const text = action?.trim();
  if (!text) return undefined;
  if (text.startsWith("thinking")) return "prism";
  if (text.startsWith("reading")) return "radar-sweep";
  if (text.startsWith("editing")) return "weave";
  if (!text.startsWith("running ")) return undefined;
  const rest = text.slice("running ".length);
  // A tool that is not bash is "running <tool>", one word; an MCP tool is named server__tool.
  const tool = /\s/.test(rest) ? "" : rest.toLowerCase().replace(/^.*__/, "");
  if (EDIT_TOOLS.has(tool)) return "weave";
  if (SEARCH_TOOLS.has(tool) || tool.startsWith("web") || tool.startsWith("lsp")) return "scanner";
  if (tool === "read") return "radar-sweep";
  if (AGENT_TOOLS.has(tool)) return "orbit";
  if (DIFFING.test(rest)) return "diff-shift";
  if (SHIPPING.test(rest)) return "commit-rail";
  if (TESTING.test(rest)) return "equalizer";
  if (BUILDING.test(rest)) return "forge";
  if (WRITING.test(rest)) return "weave";
  if (SEARCHING.test(rest)) return "scanner";
  if (READING.test(rest)) return "radar-sweep";
  return "cascade";
}

export type LoaderState = "working" | "asking" | "failed" | "queued";

// `"loaderPack"` in pi-tatui.json: which loaders `"loaders": "matrix"` draws.
export const LOADER_PACKS = ["semantic", "generative", "calm"] as const;
export type LoaderPack = (typeof LOADER_PACKS)[number];
export const DEFAULT_LOADER_PACK: LoaderPack = "semantic";
/**
 * The calm pack: the generative fields that change the fewest cells a frame (measured over 80 s
 * of badge frames: tide 5.8%, galaxy 7.0%, aurora 11.6%; plasma 12.8% is left out).
 */
export const CALM_LOADERS = ["tide", "galaxy", "aurora"] as const satisfies readonly LoaderName[];
/** The loaders each pack draws. */
export const PACK_LOADERS: Record<LoaderPack, readonly LoaderName[]> = { semantic: LOADER_NAMES, generative: GENERATIVE_LOADERS, calm: CALM_LOADERS };
/** How many times slower each pack plays its loaders. */
export const PACK_PACE: Record<LoaderPack, number> = { semantic: 1, generative: 1, calm: 2 };

/**
 * The loader `pack` draws where the semantic pack draws `semantic`: that loader itself, or one of
 * the pack's own chosen by `key`, kept for as long as the key lives.
 */
export function packLoader(pack: LoaderPack, semantic: LoaderName, key: string): LoaderName {
  if (pack === "semantic") return semantic;
  const own = PACK_LOADERS[pack];
  return own[keyHash(key || "default") % own.length];
}

/** The loader an agent in `state` draws: asking beats, failed flashes, queued and plain work take the agent's own. */
export function agentLoader(state: LoaderState, action: string | undefined, key: string): LoaderName {
  if (state === "asking") return "heartbeat";
  if (state === "failed") return "beacon";
  if (state === "queued") return generativeLoader(key);
  return actionLoader(action) ?? generativeLoader(key);
}

/**
 * The loader of a running tool row, by its kind ("command", "file", "search", "edit", "web"), its
 * verb (command-format.ts COMMAND_VERBS) and its git operation.
 */
export function toolLoader(kind: string, verb?: string, gitOp?: string): LoaderName {
  if (gitOp || verb === "push" || verb === "pull" || verb === "commit" || verb === "branch" || verb === "stage") return "commit-rail";
  if (verb === "test") return "equalizer";
  if (verb === "build") return "forge";
  if (kind === "edit") return "weave";
  if (kind === "search" || kind === "web" || verb === "find" || verb === "fetch") return "scanner";
  if (kind === "file" || verb === "read" || verb === "list" || verb === "check") return "radar-sweep";
  return "cascade";
}

/** Inline: three cells in one row (6x4 dots). Badge: four cells by two rows (8x8 dots). */
export type LoaderSize = "inline" | "badge";
export const LOADER_CELLS: Record<LoaderSize, { columns: number; rows: number }> = { inline: { columns: 3, rows: 1 }, badge: { columns: 4, rows: 2 } };

/** One braille cell of a loader: its glyph, and its energy from 0 (no dot lit) to 1. */
export type LoaderCell = { glyph: string; energy: number };

/** A dot is lit from this light on. */
const LIT = 0.18;
/** A cell with no dot lit is drawn as this glyph, faint: the matrix stays in view. */
export const UNLIT_GLYPH = "⣿";

/**
 * The loader's cells at `t` seconds, one array per cell row. Each dot samples the 8x8 field: dot
 * columns spread from the field's first column to its last, and a dot that covers two field rows
 * takes the brighter, so a loader centred on the field stays centred on the dots.
 */
export function loaderCells(name: LoaderName, t: number, size: LoaderSize = "inline"): LoaderCell[][] {
  const loader = loaderNamed(name);
  const { columns, rows } = LOADER_CELLS[size];
  const xStep = 7 / (columns * 2 - 1);
  const yStep = 8 / (rows * 4);
  const at = t + loader.phase;
  return Array.from({ length: rows }, (_, cellRow) => {
    const dots = new Array<number>(columns * 2).fill(0);
    const energy = new Array<number>(columns).fill(0);
    for (let cell = 0; cell < columns; cell++) {
      let peak = 0;
      let sum = 0;
      let lit = 0;
      for (let dc = 0; dc < 2; dc++) {
        const mx = Math.round((cell * 2 + dc) * xStep);
        for (let dr = 0; dr < 4; dr++) {
          const top = (cellRow * 4 + dr) * yStep;
          let v = 0;
          for (let my = top; my < top + yStep; my++) v = Math.max(v, loader.sample(mx, my, at));
          if (v < LIT) continue;
          dots[cell * 2 + dc] |= 1 << dr;
          peak = Math.max(peak, v);
          sum += v;
          lit++;
        }
      }
      energy[cell] = lit > 0 ? (sum / lit) * 0.55 + peak * 0.45 : 0;
    }
    return brailleGlyphs(dots).map((glyph, cell) => (energy[cell] > 0 ? { glyph, energy: energy[cell] } : { glyph: UNLIT_GLYPH, energy: 0 }));
  });
}

/** Where a lit cell's energy falls on its ramp, 0 to 1: dim dots stay near the first token. */
export const rampLevel = (energy: number): number => 0.25 + 0.75 * smootherstep(LIT, 1.0, energy);

// `"loaders"` in pi-tatui.json: what marks a working agent and a running row.
export const LOADER_STYLES = ["matrix", "wave"] as const;
export type LoaderStyle = (typeof LOADER_STYLES)[number];
export const DEFAULT_LOADER_STYLE: LoaderStyle = "matrix";

/** The loader style and pack the settings text asks for, and what is wrong with them; a bad value keeps the default. */
export function parseLoaderSettings(source: string): { loaders: LoaderStyle; pack: LoaderPack; problems: string[] } {
  let object: { loaders?: unknown; loaderPack?: unknown } | null;
  try {
    object = JSON.parse(source) as typeof object;
  } catch {
    return { loaders: DEFAULT_LOADER_STYLE, pack: DEFAULT_LOADER_PACK, problems: [] };
  }
  const problems: string[] = [];
  const pick = <T extends string>(key: string, value: unknown, choices: readonly T[], fallback: T): T => {
    if (value === undefined) return fallback;
    if (choices.includes(value as T)) return value as T;
    problems.push(`"${key}" must be one of ${choices.map((s) => JSON.stringify(s)).join(", ")}`);
    return fallback;
  };
  const loaders = pick("loaders", object?.loaders, LOADER_STYLES, DEFAULT_LOADER_STYLE);
  const pack = pick("loaderPack", object?.loaderPack, LOADER_PACKS, DEFAULT_LOADER_PACK);
  return { loaders, pack, problems };
}
