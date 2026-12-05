// Check the breathing waves (agent rails by role, thinking strips by level), ported from `check()` in
// lab/animation-demos/breathing_waves_samples.py, and check that their frames match the Python ones.
//   - no frame where every column lights the same single row;
//   - every cell holds each glyph >= 0.25 s, sampled every 10 ms over 12 s, at places 0 and 1;
//   - every pair of roles at 4 cells, and of thinking levels at 10 cells, is >= 0.45 apart.
// Usage, from this folder: node --import ./register.mjs check_breathing_waves.ts [--print]
// --print also prints each wave's first frames from TypeScript and from Python, one row each.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ROLE_WAVES, THINKING_WAVES, type BreathingWave, breathingGlyphs, columnsAt, waveOffset } from "../../compact-tool-rows/breathing-waves.ts";

const MIN_DWELL = 0.25;
const DISTINCT = 0.45;
const STEP = 0.08;
const WINDOW = 150;
const SCALES = Array.from({ length: 9 }, (_, i) => 0.8 * (1.25 / 0.8) ** (i / 8));
const failures: string[] = [];

const flat = (cols: number[]): boolean => (cols[0] & (cols[0] - 1)) === 0 && cols.every((c) => c === cols[0]);

// 1. Flat floor and dwell.
const sizes: [BreathingWave, number[]][] = [...ROLE_WAVES.map((w) => [w, [4]] as [BreathingWave, number[]]), ...THINKING_WAVES.map((w) => [w, [10, 8]] as [BreathingWave, number[]])];
console.log(`dwell: least time a cell holds a glyph (must be >= ${MIN_DWELL} s)`);
for (const [wave, cellCounts] of sizes) {
  const report: string[] = [];
  for (const cells of cellCounts) {
    let dwell = Infinity;
    for (const place of [0, 1]) {
      let last: number[] | undefined;
      const changed: (number | undefined)[] = new Array(cells).fill(undefined);
      for (let i = 0; i < 1200; i++) {
        const t = i * 0.01 + waveOffset(wave, place);
        const cols = columnsAt(wave, t, cells);
        if (flat(cols)) failures.push(`${wave.name} at ${cells} cells is flat at ${t.toFixed(2)} s`);
        const glyphs = Array.from({ length: cells }, (_, j) => cols[2 * j] | (cols[2 * j + 1] << 4));
        if (last) {
          for (let j = 0; j < cells; j++) {
            if (glyphs[j] === last[j]) continue;
            const since = changed[j];
            if (since !== undefined) dwell = Math.min(dwell, t - since);
            changed[j] = t;
          }
        }
        last = glyphs;
      }
    }
    if (dwell < MIN_DWELL - 1e-6) failures.push(`${wave.name} at ${cells} cells changes after ${dwell.toFixed(2)} s`);
    report.push(`${cells} cells ${dwell.toFixed(2)} s`);
  }
  console.log(`  ${wave.name.padEnd(12)} period ${wave.period.toFixed(1)} s   ${report.join("   ")}`);
}

// 2. Distinctness: least Jaccard distance of the dot frames over 12 s at 80 ms, after lining b up at
// every phase and nine tempos from x0.8 to x1.25. 0 = the same wave; 1 = never a shared dot.
type Frame = number[]; // the frame's dots, 32 to a word
const frameOf = (cols: number[]): Frame => {
  const words = new Array(Math.ceil(cols.length / 8)).fill(0);
  cols.forEach((rows, c) => (words[c >> 3] |= rows << ((c & 7) * 4)));
  return words;
};
const stream = (wave: BreathingWave, cells: number, step: number, count: number): Frame[] =>
  Array.from({ length: count }, (_, i) => frameOf(columnsAt(wave, i * step, cells)));
const bits = (x: number): number => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
function distance(a: BreathingWave, b: BreathingWave, cells: number): number {
  const base = stream(a, cells, STEP, WINDOW);
  let best = 1;
  for (const k of SCALES) {
    const other = stream(b, cells, STEP * k, 2 * WINDOW);
    for (let j = 0; j < WINDOW; j++) {
      let xor = 0;
      let union = 0;
      for (let i = 0; i < WINDOW; i++) {
        for (let w = 0; w < base[i].length; w++) {
          xor += bits(base[i][w] ^ other[i + j][w]);
          union += bits(base[i][w] | other[i + j][w]);
        }
      }
      best = Math.min(best, union ? xor / union : 0);
    }
  }
  return best;
}
function matrix(title: string, waves: BreathingWave[], cells: number): void {
  console.log(`  ${title}`);
  console.log(`  ${" ".repeat(12)}${waves.map((w) => w.name.slice(0, 6).padStart(7)).join("")}`);
  const d: number[][] = waves.map(() => waves.map(() => 0));
  const pairs: [BreathingWave, BreathingWave, number][] = [];
  for (const [i, a] of waves.entries()) {
    for (const [j, b] of waves.entries()) {
      if (j <= i) continue;
      d[i][j] = d[j][i] = Math.min(distance(a, b, cells), distance(b, a, cells));
      pairs.push([a, b, d[i][j]]);
    }
  }
  for (const [i, a] of waves.entries()) console.log(`  ${a.name.padEnd(12)}${d[i].map((v, j) => (i === j ? "      ·" : v.toFixed(2).padStart(7))).join("")}`);
  const [x, y, closest] = pairs.reduce((p, q) => (q[2] < p[2] ? q : p));
  console.log(`  closest: ${x.name} / ${y.name} ${closest.toFixed(2)}`);
  for (const [a, b, v] of pairs) if (v < DISTINCT) failures.push(`${a.name} and ${b.name} at ${cells} cells are ${v.toFixed(2)} apart (< ${DISTINCT})`);
}
console.log(`distinct: every pair must reach ${DISTINCT}`);
matrix("roles at 4 cells", ROLE_WAVES, 4);
matrix("thinking at 10 cells", THINKING_WAVES, 10);

// 3. The frames match the Python reference at the same t and place.
const reference = fileURLToPath(new URL("../../../../../lab/animation-demos", import.meta.url));
const samples: [BreathingWave, number, number][] = [...ROLE_WAVES.flatMap((w) => [[w, 4, 0], [w, 4, 1]] as [BreathingWave, number, number][]), ...THINKING_WAVES.flatMap((w) => [[w, 10, 0], [w, 8, 0]] as [BreathingWave, number, number][])];
const times = Array.from({ length: 60 }, (_, i) => i * 0.1 + 0.005);
const python = `
import sys
sys.path.insert(0, sys.argv[1])
import breathing_waves_samples as b
waves = {w.name: w for w in b.ROLES + b.LEVELS}
for spec in sys.argv[2].split(","):
    name, cells, place = spec.split(":")
    w, cells, place = waves[name], int(cells), int(place)
    def glyphs(t):
        cols = b.columns_at(w, t + b.offset(w, place), cells)
        return "".join(chr(0x2800 | sum(b.LEFT[r] for r in cols[i]) | sum(b.RIGHT[r] for r in cols[i + 1])) for i in range(0, len(cols), 2))
    print(" ".join(glyphs(i * 0.1 + 0.005) for i in range(60)))
`;
const specs = samples.map(([w, cells, place]) => `${w.name}:${cells}:${place}`);
const expected = execFileSync("python3", ["-I", "-c", python, reference, specs.join(",")], { encoding: "utf8" }).trimEnd().split("\n");
let matched = 0;
for (const [index, [wave, cells, place]] of samples.entries()) {
  const actual = times.map((t) => breathingGlyphs(wave, t + waveOffset(wave, place), cells).map((cell) => cell.glyph).join("")).join(" ");
  if (actual === expected[index]) matched++;
  else failures.push(`${specs[index]} differs from Python:\n    ts ${actual.slice(0, 80)}\n    py ${expected[index]?.slice(0, 80)}`);
  if (process.argv.includes("--print") && (place === 0 && cells !== 8)) {
    console.log(`  ${wave.name.padEnd(12)} ts ${actual.slice(0, 5 * (cells + 1) * 4)}`);
    console.log(`  ${"".padEnd(12)} py ${expected[index].slice(0, 5 * (cells + 1) * 4)}`);
  }
}
console.log(`python: ${matched} of ${samples.length} waves match the reference frame for frame (60 frames each)`);

if (failures.length) {
  console.log(`FAIL: ${failures.length} problems`);
  for (const f of failures.slice(0, 30)) console.log(`  ${f}`);
  process.exit(1);
}
console.log("OK");
