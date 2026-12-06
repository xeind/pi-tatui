// Check: a push or pull wire is drawn in one line family with its nodes and arrow, on the centre line
// (─ ━ ╼ ╾ beside ● ○ ▸ ◂), before tui loads and after, running and landing. With tui the running
// pulse moves half a cell at a time (╼ ╾ appear), and the spring landing is still before
// GIT_DIAGRAM_SETTLE_MS, when the row stops redrawing, at rest as a plain ─ line.
// Usage, from this folder: node --import ./register.mjs check_git_dots.ts
import assert from "node:assert/strict";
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

// Before tui loads: the box-line wire, as before tui-bridge.
assert.equal(checkFamily("before tui"), 0);

// With tui: the same family, half-cell steps while running, and a spring landing that is still before the row stops redrawing.
await loadBrailleCanvas();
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
console.log(`ok · wire, nodes and arrows on one line family before and after tui; ${halfSteps} half-cell frames with tui; landings still from ${stillFrom.join(", ")} (limit ${GIT_DIAGRAM_SETTLE_MS} ms)`);
