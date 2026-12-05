// tui-bridge's widget API, on pi's real theme and pi-tui's width measure.
// Run: node --import ../pi-display/tests/harness/register.mjs --test tests/widget.test.ts   (from tui-bridge/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { visibleWidth } from "@earendil-works/pi-tui";
import { cellsToLines, loadTui, readSheet, tuiWidget, type Paint } from "../widget.ts";

// pi's theme module, from the release the harness hooks resolve pi's packages to.
const { initTheme, theme: piTheme } = await import(
  "/Users/demo/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js"
);
initTheme("nightingale");
const tui = await loadTui();
if (!tui) throw new Error("the tui package did not load: run npm install in tui-bridge/");
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A pi stand-in: one widget slot, renders on request at `width`, and records notices. */
function fakePi(width: number) {
  const seen = { renders: 0, lines: [] as string[], notices: [] as string[], removed: false };
  let component: { render(width: number): readonly string[] } | undefined;
  const piTui = { requestRender: () => queueMicrotask(() => component && (seen.renders++, (seen.lines = [...component.render(width)]))) };
  const ctx = {
    ui: {
      setWidget: (_key: string, factory: ((t: unknown, theme: unknown) => typeof component) | undefined) => {
        if (!factory) {
          component = undefined;
          seen.removed = true;
          return;
        }
        component = factory(piTui, piTheme);
        piTui.requestRender();
      },
      notify: (message: string) => seen.notices.push(message),
    },
  };
  return { ctx: ctx as never, seen };
}

test("cellsToLines writes text and background colours, in pi's colour mode", () => {
  const styles = tui.createStyles();
  const cells = tui.createCells(3, 1);
  tui.setCell(cells, 0, 0, 0x2847, styles.style({ fg: "#85a8da" }));
  tui.setCell(cells, 1, 0, 0x2580, styles.colors(0xff0000, 0x00ff00));
  const [truecolor] = cellsToLines(cells, styles);
  assert.match(truecolor, /\x1b\[38;2;133;168;218m\x1b\[49m⡇/);
  assert.match(truecolor, /\x1b\[38;2;255;0;0m\x1b\[48;2;0;255;0m▀/);
  assert.ok(truecolor.endsWith(" \x1b[39;49m"));
  const [indexed] = cellsToLines(cells, styles, "256color");
  assert.match(indexed, /\x1b\[38;5;\d+m\x1b\[49m⡇/);
  assert.doesNotMatch(indexed, /38;2;/);
});

test("readSheet reads Codixel's comet sheet as 24 frames of 16 by 4", () => {
  const frames = readSheet(fileURLToPath(new URL("../sprites/comet-16x4.png", import.meta.url)), 16);
  assert.equal(frames.length, 24);
  assert.deepEqual([frames[0].w, frames[0].h], [16, 4]);
  // The floor line: every pixel of the bottom row is solid grey 64.
  for (let x = 0; x < 16; x++) assert.equal(frames[5].px[3 * 16 + x] >>> 24, 255);
});

test("every line fits the width pi gives, whatever the drawing writes", async () => {
  for (const width of [1, 2, 5, 13, 40, 80]) {
    const { ctx, seen } = fakePi(width);
    const widget = await tuiWidget(ctx, "w", ({ tui: lib, frame, columns }) => lib.text(frame, 0, 0, "日本語のコマンドです🎉".repeat(10).slice(0, columns), {}), { rows: 2 });
    await sleep(5);
    assert.ok(seen.lines.length === 2, `width ${width}: ${seen.lines.length} lines`);
    for (const line of seen.lines) assert.ok(visibleWidth(line) <= width, `width ${width}: a line of ${visibleWidth(line)}`);
    widget?.close();
  }
});

test("frames run only while the drawing asks for them, on the shared clock", async () => {
  const { ctx, seen } = fakePi(20);
  let asks = 3;
  const widget = await tuiWidget(ctx, "w", ({ frame }: Paint) => {
    if (asks-- > 0) frame.animate();
  }, { rows: 1 });
  await sleep(400);
  // The first render, then one per frame it asked for: 4, never 10 (400 ms at 40 ms a frame).
  assert.equal(seen.renders, 4);
  assert.ok(widget);
  widget.redraw();
  await sleep(200);
  assert.equal(seen.renders, 5, "a redraw draws once and stays still");
  widget.close();
});

test("a throw while drawing closes the widget and says so, without throwing into pi", async () => {
  const { ctx, seen } = fakePi(20);
  await tuiWidget(ctx, "broken", () => {
    throw new Error("frame.animate is not a function");
  }, { rows: 1 });
  await sleep(5);
  assert.deepEqual(seen.lines, []);
  assert.ok(seen.removed);
  assert.match(seen.notices.join(), /broken widget stopped: frame.animate is not a function/);
});
