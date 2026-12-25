// Check: a push or pull wire is drawn in one line family with its nodes and arrow, on the centre line
// (─ ━ ╼ ╾ beside ● ○ ▸ ◂), before tui loads and after, running and landing. With tui the running
// pulse moves half a cell at a time (╼ ╾ appear), and the spring landing is still before
// GIT_DIAGRAM_SETTLE_MS, when the row stops redrawing, at rest as a plain ─ line.
// Branch, merge and rebase rows draw in the same family (with ◆ ╰ ╯), pulse half a cell at a time
// while running with tui, and are still before 300 ms: merge and rebase fill with a front ("flow"),
// a branch lands its tip only ("quiet"). Every other diagram (push, pull, commit, chained push,
// PR, and the failure flashes) draws byte for byte as recorded in git-diagram-frames.json.
// A failed or stopped git step says so, and a diagram names no branch that git did not.
// Usage, from this folder: node --import ./register.mjs check_git_dots.ts
//   RECORD=1 writes git-diagram-frames.json from the code as it is; run it only from known-good code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { rgbColor } from "@earendil-works/pi-tui";
import { loadBrailleCanvas } from "../../compact-tool-rows/braille-dots.ts";
import { classifyGitCommand, parseGitOutcome } from "../../compact-tool-rows/git-diagram-format.ts";
import { GIT_DIAGRAM_SETTLE_MS, renderGitDiagram } from "../../compact-tool-rows/git-diagram.ts";

// Every colour RGB, so blends ease instead of snapping to a palette colour, and each run of text
// carries its colour: a frame that is still easing differs from the resting one.
const c = (r: number, g: number, b: number) => rgbColor(r, g, b);
const colors = { border: c(88, 88, 88), accent: c(133, 168, 218), success: c(152, 187, 108), warning: c(255, 158, 59), error: c(232, 36, 36), dim: c(144, 147, 152), text: c(200, 192, 147), syntaxKeyword: c(165, 132, 192), syntaxType: c(124, 208, 191) };
const theme = {
  colors,
  style: (text: string, style: { fg?: { r?: number; g?: number; b?: number } }) => `\x1b[38;2;${style.fg?.r};${style.fg?.g};${style.fg?.b}m${text}\x1b[39m`,
  fg: (_token: string, text: string) => text,
  bold: (text: string) => text,
  getColorMode: () => "truecolor",
} as never;

const CASES = [
  ["git push origin main", "   1413b23..f79512c  main -> main", "─────▸ ●", "───▸ ●"],
  ["git pull origin main", "Updating 1413b23..f79512c\nFast-forward\n a.ts | 4 ++--", "● ◂─────", "● ◂───"],
] as const;
const draw = (command: string, output: string, running: boolean, ms: number, width: number) => {
  const spec = classifyGitCommand(command);
  assert.ok(spec);
  return renderGitDiagram(spec, running ? undefined : parseGitOutcome(spec, output, false, false), running, 1_000_000 + ms, ms, width, theme).join("\n");
};
const plain = (frame: string) => frame.replace(/\x1b\[[0-9;.]*m/g, "");
/** The diagram line holds only centre-line glyphs: nodes, wire, arrows, the landing dot · and spaces. */
const ONE_FAMILY = /^[ ●○·─━╼╾▸◂]+$/;

function frames(width: number, command: string, output: string): string[] {
  const out: string[] = [];
  for (let ms = 0; ms <= 2_600; ms += 10) out.push(draw(command, output, true, ms, width));
  for (let ms = 0; ms <= GIT_DIAGRAM_SETTLE_MS + 100; ms += 2) out.push(draw(command, output, false, ms, width));
  return out;
}
function checkFamily(label: string): number {
  let halfSteps = 0;
  for (const [command, output] of CASES) {
    for (const width of [74, 40]) {
      for (const frame of frames(width, command, output)) {
        const line = plain(frame).split("\n")[0];
        assert.match(line, ONE_FAMILY, `${label}: ${command} at ${width}: ${JSON.stringify(line)}`);
        if (/[╼╾]/.test(line)) halfSteps++;
      }
    }
  }
  return halfSteps;
}

// Diagrams that must not change: every frame, running and landing, at 74 and 40 columns, before
// and after tui loads, hashed per case. A hash differs if any byte of any frame does.
// A conflict runs as a rebase, whose running row is redrawn in the line family: only its landing is recorded.
const LANDING_ONLY = new Set(["conflict"]);
const UNCHANGED: [string, string, string, boolean?][] = [
  ["push", "git push origin main", "   1413b23..f79512c  main -> main"],
  ["pull", "git pull origin main", "Updating 1413b23..f79512c\nFast-forward\n a.ts | 4 ++--"],
  ["fetch", "git fetch origin", ""],
  ["chained", `git add a.ts && git commit -m "fix: x" && git push`, "[main 75c2455] fix: x\n 2 files changed, 9 insertions(+), 3 deletions(-)\n   1413b23..f79512c  main -> main"],
  ["forced", "git push --force origin main", " + 1413b23...f79512c main -> main (forced update)"],
  ["rejected", "git push", " ! [rejected]        main -> main (fetch first)", true],
  ["pull-error", "git pull origin main", "fatal: unable to access", true],
  ["commit", `git commit -m "fix: x"`, "[main 75c2455] fix: x\n 2 files changed, 9 insertions(+), 3 deletions(-)"],
  ["amend", `git commit --amend -m "fix: x"`, "[main 75c2455] fix: x"],
  ["commit-error", `git commit -m "fix: x"`, "nothing to commit", true],
  ["conflict", "git rebase main", "CONFLICT (content): Merge conflict in src/auth.ts", true],
  ["pr", "gh pr create --fill", "https://github.com/x/y/pull/12"],
  ["pr-merge", "gh pr merge 12", "Merged pull request #12"],
  ["pr-draft", "gh pr create --draft", "https://github.com/x/y/pull/13"],
];
const GOLDEN = new URL("./git-diagram-frames.json", import.meta.url);
function frameHashes(tuiState: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, command, output, failed] of UNCHANGED) {
    const spec = classifyGitCommand(command);
    assert.ok(spec, command);
    const outcome = parseGitOutcome(spec, output, failed ?? false, false);
    for (const width of [74, 40]) {
      const hash = createHash("sha256");
      if (!LANDING_ONLY.has(name)) for (let ms = 0; ms <= 2_600; ms += 10) hash.update(renderGitDiagram(spec, undefined, true, 1_000_000 + ms, 0, width, theme).join("\n") + "\0");
      for (let ms = 0; ms <= GIT_DIAGRAM_SETTLE_MS + 100; ms += 2) hash.update(renderGitDiagram(spec, outcome, false, 2_000_000 + ms, ms, width, theme).join("\n") + "\0");
      out[`${name} ${width} ${tuiState}`] = hash.digest("hex");
    }
  }
  return out;
}
const recorded: Record<string, string> = process.env.RECORD === "1" ? {} : JSON.parse(readFileSync(GOLDEN, "utf8"));
const changedFrames: string[] = [];
function checkUnchanged(tuiState: string): void {
  for (const [key, hash] of Object.entries(frameHashes(tuiState))) {
    if (process.env.RECORD === "1") recorded[key] = hash;
    else if (recorded[key] !== hash) changedFrames.push(key);
  }
}

// Before tui loads: the box-line wire, as before tui-bridge.
assert.equal(checkFamily("before tui"), 0);
checkUnchanged("before tui");

// With tui: the same family, half-cell steps while running, and a spring landing that is still before the row stops redrawing.
await loadBrailleCanvas();
checkUnchanged("with tui");
if (process.env.RECORD === "1") {
  writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 1)}\n`);
  console.log(`recorded ${Object.keys(recorded).length} frame hashes to git-diagram-frames.json`);
  process.exit(0);
}
assert.deepEqual(changedFrames, [], `these diagrams no longer draw as recorded: ${changedFrames.join(", ")}`);
const halfSteps = checkFamily("with tui");
assert.ok(halfSteps > 0, "with tui, the pulse never stood on a half cell");
const stillFrom: string[] = [];
for (const [command, output, wide, narrow] of CASES) {
  for (const width of [74, 40]) {
    const rest = draw(command, output, false, GIT_DIAGRAM_SETTLE_MS + 100, width);
    assert.ok(plain(rest).includes(width < 56 ? narrow : wide), `${command} at ${width} rests as ${JSON.stringify(plain(rest))}`);
    assert.notEqual(draw(command, output, false, 0, width), rest, `${command} at ${width}: no landing`);
    let still = 0;
    for (let ms = GIT_DIAGRAM_SETTLE_MS; ms >= 0; ms -= 4) {
      if (draw(command, output, false, ms, width) !== rest) break;
      still = ms;
    }
    assert.ok(still <= 290, `${command} at ${width}: still only from ${still} ms`);
    for (let ms = still; ms <= GIT_DIAGRAM_SETTLE_MS; ms += 2) assert.equal(draw(command, output, false, ms, width), rest, `${command} at ${width} moves again at ${ms} ms`);
    stillFrom.push(`${command.split(" ")[1]} ${width} cols ${still} ms`);
  }
}
// Branch, merge and rebase rows: [name, command, output, the diagram at rest at 74 and at 40 columns].
const REWIRED = [
  ["branch", "git switch -c feat/ui", "Switched to a new branch 'feat/ui'", ["○──○──●", "╰───●"], ["○──●", "╰──●"]],
  ["merge", "git merge feat/ui", "Merge made by the 'ort' strategy.", ["○──○────────◆", "╰──○──○──╯"], ["○─────◆", "╰──○──╯"]],
  ["pull-merge", "git pull origin main", "Merge made by the 'ort' strategy.", ["○──○────────◆", "╰──○──○──╯"], ["○─────◆", "╰──○──╯"]],
  ["rebase", "git rebase main", "Successfully rebased and updated refs/heads/feat.", ["○──○──●──●", "╰──·──·"], ["○──●──●", "╰──·──·"]],
] as const;
/** The diagram part of each line: what comes before the first label, without the indent. */
const diagram = (frame: string) => plain(frame).split("\n").map((line) => line.trim().split("  ")[0]);
const REWIRED_FAMILY = /^[●○◆·─━╼╾╰╯▸◂]+$/;
const rewired: string[] = [];
for (const [name, command, output, wide, narrow] of REWIRED) {
  for (const width of [74, 40]) {
    const label = `${name} at ${width}`;
    const spec = classifyGitCommand(command);
    assert.ok(spec, command);
    const outcome = parseGitOutcome(spec, output, false, false);
    const running = Array.from({ length: 261 }, (_, i) => renderGitDiagram(spec, undefined, true, 1_000_000 + i * 10, 0, width, theme).join("\n"));
    const landing = Array.from({ length: GIT_DIAGRAM_SETTLE_MS / 2 + 51 }, (_, i) => renderGitDiagram(spec, outcome, false, 2_000_000 + i * 2, i * 2, width, theme).join("\n"));
    // A pull runs as the pull wire (checked above); only its merged landing is a merge diagram.
    const drawn = name === "pull-merge" ? landing : [...running, ...landing];
    for (const frame of drawn) for (const part of diagram(frame)) assert.match(part, REWIRED_FAMILY, `${label}: ${JSON.stringify(part)}`);
    if (name !== "pull-merge") assert.ok(running.some((frame) => /[╼╾]/.test(plain(frame))), `${label}: the running pulse never stood on a half cell`);
    const rest = landing[landing.length - 1];
    assert.deepEqual(diagram(rest), width < 56 ? narrow : wide, `${label} rests as ${JSON.stringify(diagram(rest))}`);
    let still = landing.length - 1;
    while (still > 0 && landing[still - 1] === rest) still--;
    assert.ok(still * 2 < 300, `${label}: still only from ${still * 2} ms`);
    const moving = landing.slice(0, still);
    if (name === "branch") {
      // Quiet: no front travels down the arm; only the cell beside the landing tip is heavy.
      for (const frame of moving) assert.doesNotMatch(diagram(frame)[1], /[╼╾]|━─|━━/, `${label}: the arm moved: ${diagram(frame)[1]}`);
    } else {
      // Flow: a heavy front crosses every rail that carries commits.
      const rails = name === "rebase" ? [0] : [0, 1];
      for (const rail of rails) assert.ok(moving.some((frame) => /[━╼╾]/.test(diagram(frame)[rail])), `${label}: no front crossed rail ${rail + 1}`);
    }
    if (name === "rebase") {
      // The replayed commits land as the front passes them: the first before the last.
      assert.ok(moving.some((frame) => /●[─━╼╾]+○$/.test(diagram(frame)[0])), `${label}: the commits did not land in turn`);
    }
    rewired.push(`${name} ${width} ${still * 2} ms`);
  }
}

// What a diagram says when git failed, was stopped, or named no branch, at both widths; without a branch also while running.
const rows = (command: string, output: string, failed: boolean, stopped: boolean, running: boolean, width: number) => {
  const spec = classifyGitCommand(command);
  assert.ok(spec, command);
  return plain(renderGitDiagram(spec, running ? undefined : parseGitOutcome(spec, output, failed, stopped), running, 1_000_000, GIT_DIAGRAM_SETTLE_MS + 100, width, theme).join("\n"));
};
for (const width of [74, 40]) {
  for (const [command, output, stopped, note] of [
    ["git switch -c feat/ui", "fatal: a branch named 'feat/ui' already exists", false, "failed"],
    ["git switch nope", "fatal: invalid reference: nope", false, "failed"],
    ["git rebase main", "", true, "interrupted"],
    ["git merge feat/ui", "", true, "interrupted"],
    ["git rebase nope", "fatal: invalid upstream 'nope'", false, "failed"],
    ["git merge nope", "merge: nope - not something we can merge", false, "merge failed"],
  ] as const) {
    const frame = rows(command, output, !stopped, stopped, false, width);
    assert.match(frame, /✗/, `${command} at ${width} draws as landed: ${JSON.stringify(frame)}`);
    assert.ok(frame.endsWith(`▌ ${note}`), `${command} at ${width}: ${JSON.stringify(frame)}`);
  }
  assert.match(rows("git pull", "CONFLICT (content): Merge conflict in a.ts", true, false, false, width), /▲[^]*a\.ts · paused/);
  for (const [command, output, failed] of [["git push", "Everything up-to-date", false], ["git pull", "Already up to date.", false], ["git pull", "Merge made by the 'ort' strategy.", false], ["git commit", "nothing to commit", true], ["git commit", "", false], ["git rebase --continue", "", false], ["git merge --continue", "", false], ["git push --force", " + 1413b23...f79512c", false]] as const) {
    for (const running of [true, false]) {
      const frame = rows(command, output, failed, false, running, width);
      assert.doesNotMatch(frame, /main|undefined|merged $|· *$|^ *·/m, `${command} at ${width} ${running ? "running" : "ended"}: ${JSON.stringify(frame)}`);
    }
  }
  assert.match(rows("git push", "To x\n   1413b23..f79512c  feat/ui -> feat/ui", false, false, false, width), /feat\/ui/);
  assert.match(rows("gh pr create --fill", "", false, false, true, width), /opening/);
}

console.log(`ok · wire, nodes and arrows on one line family before and after tui; ${halfSteps} half-cell frames with tui; landings still from ${stillFrom.join(", ")} (limit ${GIT_DIAGRAM_SETTLE_MS} ms)`);
console.log(`ok · ${Object.keys(recorded).length} recorded diagrams unchanged byte for byte; branch, merge and rebase still from ${rewired.join(", ")}`);
