// Compare a running row's sweep drawn by pi-tatui's shimmer() and through tui cells (sweep.ts).
// Run, from this folder: node --import ./register.mjs measure_sweep.ts [--256]
// --256 runs pi in 256-colour mode, as in a terminal without truecolor.
// 1. Widths 8-160, the band at 140 points of its pass: every line fits its width, no style code is
//    split into visible text, and both paths show the same plain text.
// 2. Cost of one row on each path, at 80 and 160 columns: p50, p95, max over 3,000 frames.
import { performance } from "node:perf_hooks";
import { setCapabilityOverrides, visibleWidth } from "@earendil-works/pi-tui";
import { rowTheme, runningText, shimmer, sweepText, truncatePlain } from "../../compact-tool-rows/drawing.ts";
import { SETTLE_STEPS } from "../../compact-tool-rows/format.ts";
import { loadTui } from "../../tui-bridge/paint-frame.ts";
import { SWEEP_SAMPLES, sweepLines, sweepWithShimmer, sweepWithTui } from "../../tui-comparisons/sweep.ts";
import { PI_THEME } from "./pi-release.mjs";

const { initTheme, theme: piTheme } = await import(
  PI_THEME
);
if (process.argv.includes("--256")) setCapabilityOverrides({ trueColor: false });
initTheme("nightingale");
console.log(`colour mode: ${piTheme.getColorMode()}`);
const theme = rowTheme(piTheme);
const tui = await loadTui();
if (!tui) throw new Error("the tui package did not load: run npm install in tui-bridge/");

const CODES = /\x1b\[[0-9;:]*m/g;
const plain = (line: string) => line.replace(CODES, "");
const failures: string[] = [];

/** Each visible character's text colour and boldness, read off the line's style codes. */
function inks(line: string): string[] {
  const out: string[] = [];
  let fg = "default";
  let bold = false;
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part)?.[1];
    if (code === undefined) {
      for (const char of part) out.push(`${fg}${bold ? " bold" : ""} ${char}`);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "0" || p === "") (fg = "default"), (bold = false);
      else if (p === "1") bold = true;
      else if (p === "22") bold = false;
      else if (p === "39") fg = "default";
      else if (p === "38") {
        fg = params[i + 1] === "2" ? params.slice(i + 2, i + 5).join(",") : `idx${params[i + 2]}`;
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (p === "48") i += params[i + 1] === "2" ? 4 : 2;
    }
  }
  return out;
}
let inked = 0;

// 1. Widths, split codes, same text.
let lines = 0;
for (let width = 8; width <= 160; width++) {
  for (let frame = 0; frame < 140; frame++) {
    const now = 1_000_000 + frame * 22;
    for (const text of SWEEP_SAMPLES) {
      const a = sweepWithShimmer(text, width, now, theme);
      const b = sweepWithTui(text, width, now, theme);
      for (const [name, line] of [["shimmer", a], ["tui", b]] as const) {
        lines++;
        if (visibleWidth(line) > width) failures.push(`${name} at ${width}: ${visibleWidth(line)} cells wide`);
        if (/\x1b|\[[0-9;]*m/.test(plain(line))) failures.push(`${name} at ${width}: a style code shows as text: ${JSON.stringify(plain(line))}`);
      }
      if (plain(a) !== plain(b)) failures.push(`at ${width} the paths differ:\n    shimmer ${JSON.stringify(plain(a))}\n    tui     ${JSON.stringify(plain(b))}`);
      const [inkA, inkB] = [inks(a), inks(b)];
      const differ = inkA.findIndex((ink, i) => ink !== inkB[i]);
      if (differ >= 0 || inkA.length !== inkB.length) failures.push(`at ${width}, ${now} ms, character ${differ}: shimmer ${inkA[differ]} · tui ${inkB[differ]}`);
      inked += inkA.length;
    }
    for (const line of sweepLines(width, now, piTheme)) {
      lines++;
      if (visibleWidth(line) > width) failures.push(`widget at ${width}: ${visibleWidth(line)} cells wide`);
    }
  }
}
console.log(`widths: ${lines} lines at widths 8-160, ${failures.length} problems`);
console.log(`inks: ${inked} characters compared for colour and bold, shimmer() against tui cells`);

// 1b. The real rows: pi-tatui's runningText(), which running rows call, against shimmer().
let rowInks = 0;
let throughTui = 0;
// Characters made of several code points (a decomposed accent, a skin tone, a flag) have no cell per code point: runningText() must keep shimmer() for them.
const ROW_SAMPLES = [...SWEEP_SAMPLES, "cafe\u0301 ok", "👍🏽 merged the fix", "deploy 🇫🇮 site"];
for (let width = 8; width <= 160; width += 3) {
  for (let frame = 0; frame < 140; frame++) {
    const now = 1_000_000 + frame * 22;
    for (const text of ROW_SAMPLES) {
      const cut = truncatePlain(text, width);
      const row = runningText(cut, now, theme, false);
      if (row.endsWith("\x1b[39;49m")) throughTui++;
      const [inkA, inkB] = [inks(shimmer(cut, now, theme)), inks(row)];
      const differ = inkA.findIndex((ink, i) => ink !== inkB[i]);
      if (differ >= 0 || inkA.length !== inkB.length) failures.push(`runningText at ${width}, ${now} ms, character ${differ}: shimmer ${inkA[differ]} · row ${inkB[differ]}`);
      if (visibleWidth(row) > width) failures.push(`runningText at ${width}: ${visibleWidth(row)} cells wide`);
      rowInks += inkA.length;
    }
  }
}
console.log(`rows: ${rowInks} characters of runningText() equal shimmer(); ${throughTui} of ${51 * 140 * ROW_SAMPLES.length} rows drawn through tui (characters of several code points keep shimmer())`);

// 1c. The subagent tree's and the plan line's sweep: sweepText() against shimmer(), on the texts they
// draw (an agent's action, a cut task, a plan step's activity). And a running row's lift: the
// characters it does not lift keep shimmer()'s ink, and a lift that has ended changes nothing.
const TREE_SAMPLES = ["reading session.ts", "running gh pr checks 412 --watch", "editing 🎉/auth.ts", "日本語のタスクを読んでいます", "cd /home/dev/projects/storefront-admin-ui && sleep 30 && gh pr checks 412 --watch"];
let treeInks = 0;
let liftInks = 0;
for (let width = 8; width <= 160; width += 3) {
  for (let frame = 0; frame < 140; frame++) {
    const now = 1_000_000 + frame * 22;
    for (const text of TREE_SAMPLES) {
      const cut = truncatePlain(text, width);
      const swept = inks(shimmer(cut, now, theme));
      const drawn = inks(sweepText(cut, now, theme));
      const differ = swept.findIndex((ink, i) => ink !== drawn[i]);
      if (differ >= 0 || swept.length !== drawn.length) failures.push(`sweepText at ${width}, ${now} ms, character ${differ}: shimmer ${swept[differ]} · sweepText ${drawn[differ]}`);
      treeInks += swept.length;
      // Lift every other character half way, and none: only the lifted ones may differ.
      const changed = [...cut].map((_, i) => i % 2 === 0);
      const lifted = inks(sweepText(cut, now, theme, { changed, level: SETTLE_STEPS / 2 }));
      if (lifted.length !== swept.length) failures.push(`lift at ${width}: ${lifted.length} characters, not ${swept.length}`);
      lifted.forEach((ink, i) => {
        if (!changed[i] && ink !== swept[i]) failures.push(`lift at ${width}, ${now} ms, character ${i} was not lifted but changed: ${swept[i]} · ${ink}`);
      });
      const ended = inks(sweepText(cut, now, theme, { changed, level: 0 }));
      if (ended.some((ink, i) => ink !== swept[i])) failures.push(`lift at ${width}, ${now} ms: an ended lift still changes the ink`);
      liftInks += lifted.length;
    }
  }
}
console.log(`tree and plan: ${treeInks} characters of sweepText() equal shimmer(); lift: ${liftInks} characters, only the lifted ones differ`);

// 2. Cost of one row per path.
const stats = (samples: number[]) => {
  const sorted = [...samples].sort((x, y) => x - y);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 1000;
  return `p50 ${at(0.5).toFixed(1)} µs · p95 ${at(0.95).toFixed(1)} µs · max ${at(1).toFixed(1)} µs`;
};
for (const width of [80, 160]) {
  for (const [name, draw] of [
    ["shimmer()", (text: string, now: number) => sweepWithShimmer(text, width, now, theme)],
    ["tui cells", (text: string, now: number) => sweepWithTui(text, width, now, theme)],
  ] as const) {
    for (let i = 0; i < 500; i++) draw(SWEEP_SAMPLES[i % 2], i * 7);
    const samples: number[] = [];
    for (let i = 0; i < 3000; i++) {
      const start = performance.now();
      draw(SWEEP_SAMPLES[i % 2], 2_000_000 + i * 16);
      samples.push(performance.now() - start);
    }
    console.log(`cost ${String(width).padStart(3)} cols · ${name} · ${stats(samples)}`);
  }
}

if (failures.length) {
  console.log(`FAIL: ${failures.length} problems`);
  for (const f of [...new Set(failures)].slice(0, 12)) console.log(`  ${f}`);
  process.exit(1);
}
console.log("OK");
