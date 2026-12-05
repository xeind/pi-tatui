// Print the three-cell wave a running row draws for each kind of work, one frame every 40 ms.
// Usage, from this folder: node --import ./register.mjs print_row_waves.ts [ms]   (default 1200)
// Each line is one kind: its frames side by side, so the motion reads left to right.
import { rowWave, waveGlyphs } from "../../compact-tool-rows/wave-format.ts";
import { waveCells } from "../../compact-tool-rows/format.ts";

const span = Number(process.argv[2] ?? 1_200);
const kinds: [string, string, string?, string?][] = [
  ["default (run, build)", "command", "run"],
  ["test", "command", "test"],
  ["push / gh pr", "command", "push"],
  ["pull / fetch / web", "command", "pull"],
  ["commit / branch", "command", "commit"],
  ["read / find / edit", "file"],
];
for (const [label, kind, verb, gitOp] of kinds) {
  const wave = rowWave(kind, verb, gitOp);
  const frames: string[] = [];
  for (let ms = 0; ms < span; ms += 40) {
    const cells = wave ? waveGlyphs(wave.shape, 3, 1_000_000 + ms, wave.reverse) : waveCells(1_000_000 + ms, 3);
    frames.push(cells.map((cell) => cell.glyph).join(""));
  }
  console.log(`${label.padEnd(22)} ${frames.join(" ")}`);
}
