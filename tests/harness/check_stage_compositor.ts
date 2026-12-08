// The stage compositor (chat-animation/stage.ts): layers stack, and a cell a layer leaves empty shows
// the layers below it. Checks, with three layers (background, content, fx):
//   - an empty cell is transparent, and a glyph without a background keeps the background below it;
//   - a wide glyph half covered by a higher layer turns into a space, never half a glyph;
//   - a wide glyph that does not fit at the right edge is left out;
//   - every row fits its width, 8 to 160 columns, with nothing after the last glyph;
//   - every row ends with its colours and bold reset, in truecolor and in 256-colour mode.
// Usage, from this folder: node --import ./register.mjs check_stage_compositor.ts
import { indexedColor, rgbColor, visibleWidth } from "@earendil-works/pi-tui";
import { Stage } from "../../compact-tool-rows/chat-animation/stage.ts";

const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;]*m/g, "");
const check = (label: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const night = rgbColor(20, 24, 32);
const border = rgbColor(90, 100, 110);
const text = rgbColor(220, 224, 228);
const spark = rgbColor(250, 200, 60);

// Three layers on one row.
{
  const stage = new Stage(12, 1);
  const background = stage.layer();
  const content = stage.layer();
  const fx = stage.layer();
  background.put(0, 0, "············", { fg: border, bg: night });
  content.put(2, 0, "hello", { fg: text, bold: true });
  fx.put(3, 0, "*", { fg: spark });
  const [line] = stage.lines("truecolor");
  check("three layers", plain(line), "··h*llo·····");
  // The content's "h" has no background of its own: it keeps the night below it.
  if (!line.includes("\x1b[48;2;20;24;32m")) failures.push("the background under the content was lost");
  if (!line.includes("\x1b[1m")) failures.push("bold was dropped");
}

// Wide glyphs.
{
  const stage = new Stage(10, 3);
  const content = stage.layer();
  const fx = stage.layer();
  content.put(4, 0, "界", { fg: text });
  fx.put(5, 0, "*", { fg: spark });
  content.put(4, 1, "界", { fg: text });
  fx.put(4, 1, "*", { fg: spark });
  content.put(9, 2, "界", { fg: text });
  const lines = stage.lines("truecolor").map(plain);
  check("a glyph over a wide glyph's right half", lines[0], "     *");
  check("a glyph over a wide glyph's left half", lines[1], "    * ");
  check("a wide glyph past the edge", lines[2], "");
  for (const line of stage.lines("truecolor")) if (visibleWidth(line) > 10) failures.push(`a wide-glyph row is ${visibleWidth(line)} wide`);
}

// Widths, trimming and resets.
for (let width = 8; width <= 160; width++) {
  const stage = new Stage(width, 3);
  stage.layer().put(0, 0, "x".repeat(width + 20), { fg: text, bg: night, bold: true });
  const top = stage.layer();
  top.put(width - 3, 0, "界界界", { fg: spark });
  top.put(1, 1, "short", { fg: indexedColor(3) });
  for (const mode of ["truecolor", "256color"] as const) {
    const lines = stage.lines(mode);
    lines.forEach((line, y) => {
      if (visibleWidth(line) > width) failures.push(`${mode} width ${width} row ${y} is ${visibleWidth(line)} wide`);
      if (line && !line.endsWith("\x1b[22;39;49m")) failures.push(`${mode} width ${width} row ${y} does not end reset: ${JSON.stringify(line.slice(-12))}`);
    });
    check(`${mode} width ${width}: a short row stops at its last glyph`, plain(lines[1]), " short");
    check(`${mode} width ${width}: an empty row`, lines[2], "");
    if (mode === "256color" && lines.join("").includes("38;2;")) failures.push(`256color width ${width} wrote a truecolor code`);
  }
}

if (failures.length) for (const failure of failures.slice(0, 20)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · stage layers stack with transparent cells; wide glyphs never split; rows fit 8-160 and end reset in both colour modes`);
process.exit(failures.length ? 1 : 0);
