// Record the git diagram under a git row frame by frame, in the user's nightingale theme.
// Usage, from this folder: node --import ./register.mjs record_git_diagram.ts [op|ends] [width]
//   ends: print, for every op, the last ms at which the finished diagram still changes.
//   op: commit | push | pull | branch | merge | rebase | conflict | rejected (default push); width default 74.
// Prints the running frames for 2.6 s and the finished frames for 1 s, every 40 ms, one line each
// time the plain text or the colour of any cell changes, with the colour of each changed run.
import { initTheme } from "@earendil-works/pi-coding-agent";
import { classifyGitCommand, parseGitOutcome } from "../../compact-tool-rows/git-diagram-format.ts";
import { renderGitDiagram } from "../../compact-tool-rows/git-diagram.ts";
import { rowTheme } from "../../compact-tool-rows/drawing.ts";
import { loadBrailleCanvas } from "../../compact-tool-rows/braille-dots.ts";
import { homedir } from "node:os";

// Pi's live theme is not a public export, so it is read from the installed release.
const { theme: piTheme } = await import(`${homedir()}/.pi/agent/install/releases/1.8.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`);

initTheme("nightingale");
const theme = rowTheme(piTheme);
// pi loads tui as pi-display starts; push and pull wires draw in dots once it has. BOX=1 records without it.
if (process.env.BOX !== "1") await loadBrailleCanvas();
const op = process.argv[2] ?? "push";
const width = Number(process.argv[3] ?? 74);

const CASES: Record<string, { command: string; output: string; failed?: boolean }> = {
  commit: { command: `git commit -m "fix: x"`, output: "[main 75c2455] fix: x\n 2 files changed, 9 insertions(+), 3 deletions(-)" },
  push: { command: "git push origin main", output: "To github.com:x/y.git\n   1413b23..f79512c  main -> main" },
  pull: { command: "git pull origin main", output: "Updating 1413b23..f79512c\nFast-forward\n a.ts | 4 ++--" },
  branch: { command: "git switch -c feat/ui", output: "Switched to a new branch 'feat/ui'" },
  merge: { command: "git merge feat/ui", output: "Merge made by the 'ort' strategy." },
  rebase: { command: "git rebase main", output: "Successfully rebased and updated refs/heads/feat/ui." },
  conflict: { command: "git rebase main", output: "CONFLICT (content): Merge conflict in src/auth.ts", failed: true },
  rejected: { command: "git push", output: " ! [rejected]        main -> main (fetch first)", failed: true },
};
if (op === "ends") {
  for (const [name, entry] of Object.entries(CASES)) {
    const one = classifyGitCommand(entry.command);
    if (!one) continue;
    const outcome = parseGitOutcome(one, entry.output, entry.failed ?? false, false);
    let lastChange = 0;
    let previous = "";
    for (let ms = 0; ms <= 2_000; ms += 10) {
      const frame = renderGitDiagram(one, outcome, false, 3_000_000 + ms, ms, width, theme).join("\n");
      if (frame !== previous) lastChange = ms;
      previous = frame;
    }
    console.log(`${name.padEnd(9)} still from ${lastChange} ms`);
  }
  process.exit(0);
}
const chosen = CASES[op];
const spec = classifyGitCommand(chosen.command);
if (!spec) throw new Error(`not a git command: ${chosen.command}`);

/** A line as runs: "text{r,g,b}" for each run of one colour. */
function runs(line: string): string {
  let out = "";
  let color = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part)?.[1];
    if (code !== undefined) {
      const rgb = /38;2;(\d+);(\d+);(\d+)/.exec(code);
      if (rgb) color = `${rgb[1]},${rgb[2]},${rgb[3]}`;
      else if (/^(0|39)?$/.test(code)) color = "";
      continue;
    }
    if (part) out += color ? `${part}{${color}}` : part;
  }
  return out;
}

let last = "";
const show = (label: string, ms: number, lines: string[]) => {
  const frame = lines.map(runs).join("  ⏎  ");
  if (frame === last) return;
  last = frame;
  console.log(`${label} ${String(ms).padStart(5)}ms  ${frame}`);
};
for (let ms = 0; ms <= 2_600; ms += 40) show("run ", ms, renderGitDiagram(spec, undefined, true, 1_000_000 + ms, 0, width, theme));
const outcome = parseGitOutcome(spec, chosen.output, chosen.failed ?? false, false);
for (let ms = 0; ms <= 1_000; ms += 40) show("done", ms, renderGitDiagram(spec, outcome, false, 2_000_000 + ms, ms, width, theme));
