// Same ink for the finish settle: pi-display's settle painters (settledGlyph, wideStatusGlyph,
// settleText with its green pass, heatText, landingText) drawn with theme.style() (before tui has
// loaded) against the same calls painted through tui-bridge (after). Compares every character's
// colour, bold and underline, and the width; then the cost of one painted glyph and line.
// Run, from tui-bridge/: node --import ../pi-display/tests/harness/register.mjs tests/measure_settle.ts [--256]
import { performance } from "node:perf_hooks";
import { setCapabilityOverrides, visibleWidth } from "@earendil-works/pi-tui";
import { heatText, landingText, rowTheme, settleText, settledGlyph, wideStatusGlyph } from "../../pi-display/compact-tool-rows/drawing.ts";
import { SETTLE_STEPS } from "../../pi-display/compact-tool-rows/format.ts";
import { loadTui, loadedTui } from "../paint-frame.ts";

const { initTheme, theme: piTheme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
if (process.argv.includes("--256")) setCapabilityOverrides({ trueColor: false });
initTheme("nightingale");
console.log(`colour mode: ${piTheme.getColorMode()}`);
const theme = rowTheme(piTheme);
const { accent, text: textColor } = theme.colors;

const SEGMENTS = [
  [{ text: "run    ", fg: accent, bold: true }, { text: "npm test -- --runInBand" }, { text: " · 読み込み 🎉", fg: textColor }],
  [{ text: "read   ", fg: accent }, { text: "docs/guide.md", underline: true }, { text: " more text" }],
  [{ text: "run    ", fg: accent }, { text: "echo é́ combining" }],
  // A combining mark in a run of its own has no cell to sit in: the line falls back to theme.style().
  [{ text: "e" }, { text: "́", fg: accent }, { text: " tail" }],
];
const STATES = ["done", "failed", "stopped", "waiting"] as const;

/** Every call the settle makes, at every level and green-pass position. */
function draw(): string[] {
  const out: string[] = [];
  for (let level = 1; level <= SETTLE_STEPS; level++) {
    for (const state of STATES) out.push(settledGlyph(state, theme, level), wideStatusGlyph(state, theme, false, level));
    for (const ms of [40, 2_000, 90_000]) out.push(heatText("12.5s", ms, theme, level));
    out.push(landingText("Writing objects: 45% 日本", level, theme));
  }
  for (let level = 0; level <= SETTLE_STEPS; level++) {
    for (const segments of SEGMENTS) {
      const total = segments.reduce((sum, s) => sum + [...s.text].length, 0);
      const changed = Array.from({ length: total }, (_, i) => i % 5 < 2);
      for (const fadeIn of [false, true]) {
        for (const sweep of [undefined, 0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
          if (level === 0 && sweep === undefined) continue;
          out.push(settleText(segments, changed, level, fadeIn, theme, sweep));
        }
      }
    }
  }
  return out;
}

function inks(line: string): string[] {
  const out: string[] = [];
  let fg = "default";
  let bold = false;
  let underline = false;
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part)?.[1];
    if (code === undefined) {
      for (const char of part) out.push(`${fg}${bold ? " bold" : ""}${underline ? " underline" : ""} ${char}`);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "0" || p === "") (fg = "default"), (bold = false), (underline = false);
      else if (p === "1") bold = true;
      else if (p === "22") bold = false;
      else if (p === "4") underline = true;
      else if (p === "24") underline = false;
      else if (p === "39") fg = "default";
      else if (p === "38") {
        fg = params[i + 1] === "2" ? params.slice(i + 2, i + 5).join(",") : `idx${params[i + 2]}`;
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (p === "48") i += params[i + 1] === "2" ? 4 : 2;
    }
  }
  return out;
}

const before = draw();
if (loadedTui()) throw new Error("tui loaded before the theme.style() pass");
await loadTui();
const after = draw();
const failures: string[] = [];
let characters = 0;
let painted = 0;
before.forEach((old, i) => {
  const now = after[i];
  if (now.endsWith("\x1b[39;49m")) painted++;
  else if (now !== old) failures.push(`call ${i}: a fallback line differs from theme.style() byte for byte`);
  if (visibleWidth(old) !== visibleWidth(now)) failures.push(`call ${i}: width ${visibleWidth(old)} became ${visibleWidth(now)}`);
  const [a, b] = [inks(old), inks(now)];
  const differ = a.findIndex((ink, j) => ink !== b[j]);
  if (differ >= 0 || a.length !== b.length) failures.push(`call ${i}, character ${differ}: theme.style ${a[differ]} · tui ${b[differ]}`);
  characters += a.length;
});
console.log(`ink: ${before.length} settle calls, ${painted} painted through tui, ${characters} characters compared for colour, bold and underline`);

const stats = (samples: number[]) => {
  const sorted = [...samples].sort((x, y) => x - y);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 1000;
  return `p50 ${at(0.5).toFixed(1)} µs · p95 ${at(0.95).toFixed(1)} µs`;
};
for (const [name, call] of [
  ["settledGlyph", (i: number) => settledGlyph("done", theme, 1 + (i % SETTLE_STEPS))],
  ["settleText", (i: number) => settleText(SEGMENTS[0], [], 1 + (i % SETTLE_STEPS), true, theme, (i % 50) / 50)],
] as const) {
  const samples: number[] = [];
  for (let i = 0; i < 3_000; i++) {
    const start = performance.now();
    call(i);
    samples.push(performance.now() - start);
  }
  console.log(`cost ${name} through tui · ${stats(samples)}`);
}

if (failures.length) {
  console.log(`FAIL: ${failures.length} problems`);
  for (const f of failures.slice(0, 12)) console.log(`  ${f}`);
  process.exit(1);
}
console.log("OK");
