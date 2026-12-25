// tui-bridge's widget API, on pi's real theme and pi-tui's width measure.
// Run: node --import ./tests/harness/register.mjs --test tests/widget.test.ts   (from tui-bridge/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { setCapabilityOverrides, visibleWidth } from "@earendil-works/pi-tui";
import { cellsToLines, loadTui, mix, readSheet, tuiWidget, type Paint } from "../widget.ts";
import registerComparisons from "../../tui-comparisons/index.ts";
import { registerMeters } from "../meters.ts";
import { PI_MODULES } from "./harness/pi-release.mjs";

// pi's theme module, from the release the harness hooks resolve pi's packages to.
const { initTheme, theme: piTheme, getAvailableThemes, getThemeByName } = await import(
  `${PI_MODULES}@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js`
);
initTheme("nightingale");
const tui = await loadTui();
if (!tui) throw new Error("the tui package did not load: run npm install in tui-bridge/");
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A pi stand-in: one widget slot, renders on request at `width`, and records notices. */
function fakePi(width: number, theme: unknown = piTheme) {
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
        component = factory(piTui, theme);
        piTui.requestRender();
      },
      notify: (message: string) => seen.notices.push(message),
    },
  };
  return { ctx: ctx as never, seen };
}

const TOKENS = ["accent", "text", "dim", "muted", "border", "success", "warning", "error"] as const;

/** The text colour, bold and faint in force at each visible character of a line. */
function inks(line: string): string[] {
  const out: string[] = [];
  let fg = "default";
  let bold = false;
  let faint = false;
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    const code = /^\x1b\[([0-9;:]*)m$/.exec(part)?.[1];
    if (code === undefined) {
      for (const char of part) out.push(`${fg}${bold ? " bold" : ""}${faint ? " faint" : ""} ${char}`);
      continue;
    }
    const params = code.split(";");
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p === "0" || p === "") (fg = "default"), (bold = false), (faint = false);
      else if (p === "1") bold = true;
      else if (p === "2") faint = true;
      else if (p === "22") (bold = false), (faint = false);
      else if (p === "39") fg = "default";
      else if (p === "38") {
        fg = params[i + 1] === "2" ? params.slice(i + 2, i + 5).join(",") : `idx${params[i + 2]}`;
        i += params[i + 1] === "2" ? 4 : 2;
      } else if (p === "48") i += params[i + 1] === "2" ? 4 : 2;
    }
  }
  return out;
}

test("every theme token at rest draws as theme.fg draws it, in every built-in theme and colour mode", async () => {
  const wrong: string[] = [];
  let compared = 0;
  for (const trueColor of [true, false]) {
    setCapabilityOverrides({ trueColor });
    for (const name of getAvailableThemes()) {
      const theme = getThemeByName(name);
      if (!theme) throw new Error(`no built-in theme ${name}`);
      const { ctx, seen } = fakePi(20, theme);
      const widget = await tuiWidget(ctx, "inks", ({ tui: lib, frame, colors }: Paint) => {
        TOKENS.forEach((token, row) => lib.text(frame, 0, row, `${token} ●`, { fg: `#${colors[token].toString(16).padStart(6, "0")}` }));
      }, { rows: TOKENS.length });
      await sleep(5);
      TOKENS.forEach((token, row) => {
        compared++;
        const want = inks(theme.fg(token, `${token} ●`));
        // The widget's line runs on in blanks to its width; the token's text is what is compared.
        const got = inks(seen.lines[row] ?? "").slice(0, want.length);
        if (want.join("|") !== got.join("|")) wrong.push(`${name} ${theme.getColorMode()} ${token}: theme.fg ${want[0]} · widget ${got[0]}`);
      });
      widget?.close();
    }
  }
  setCapabilityOverrides({});
  assert.deepEqual(wrong, [], `${wrong.length} of ${compared} tokens differ`);
});

test("mix steps between exact colours when either end is a palette or faint colour", async () => {
  const { ctx, seen } = fakePi(10, getThemeByName("nightingale"));
  let pair: [number, number, number, number] = [0, 0, 0, 0];
  const widget = await tuiWidget(ctx, "mix", ({ colors }: Paint) => {
    pair = [mix(colors.accent, colors.success, 0.3), mix(colors.accent, colors.success, 0.7), colors.accent, colors.success];
  }, { rows: 1 });
  await sleep(5);
  assert.ok(seen.renders > 0);
  assert.equal(pair[0], pair[2], "short of halfway it is the first colour");
  assert.equal(pair[1], pair[3], "past halfway it is the palette colour");
  assert.notEqual(mix(0x102030, 0x304050, 0.5), 0x102030, "two RGB colours still mix");
  widget?.close();
});

test("mix steps again after a switch to another theme and back", async () => {
  const steps: boolean[] = [];
  const [first, second] = [getThemeByName("nightingale"), getThemeByName("dark")];
  for (const theme of [first, second, first]) {
    const { ctx } = fakePi(10, theme);
    const widget = await tuiWidget(ctx, "mix", ({ colors }: Paint) => {
      steps.push(mix(colors.accent, colors.success, 0.3) === colors.accent);
    }, { rows: 1 });
    await sleep(5);
    widget?.close();
  }
  assert.equal(steps[0], true);
  assert.equal(steps.at(-1), true, "a theme drawn before steps between its own exact colours");
});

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

test("a demo whose drawing threw opens again on the next command", async (t) => {
  const commands = new Map<string, { handler(args: string, ctx: unknown): Promise<void> }>();
  const shutdown: (() => void)[] = [];
  const pi = { registerCommand: (name: string, command: never) => commands.set(name, command), on: (_name: string, stop: () => void) => shutdown.push(stop) };
  registerMeters(pi as never);
  registerComparisons(pi as never);
  t.after(() => shutdown.forEach((stop) => stop()));
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  for (const name of ["tui-meters", "tui", "tui-git"]) {
    const before = timers();
    const shown = new Map<string, { render(width: number): string[] }>();
    let theme: unknown = {};
    const ui = {
      notify: () => {},
      setWidget: (key: string, factory?: (tui: unknown, theme: unknown) => { render(width: number): string[] }) => (factory ? shown.set(key, factory({ requestRender() {} }, theme)) : shown.delete(key)),
    };
    await commands.get(name)!.handler("", { ui });
    const broken = [...shown.keys()].at(-1)!;
    shown.get(broken)!.render(80);
    await sleep(5);
    assert.deepEqual([...shown.keys()], [], `/${name} leaves nothing on screen after a throw`);
    assert.equal(timers(), before, `/${name} leaves no timer after a throw`);
    theme = piTheme;
    await commands.get(name)!.handler("", { ui });
    assert.ok(shown.has(broken), `/${name} opens again on the next command`);
    await commands.get(name)!.handler("", { ui });
    assert.equal(shown.size, 0);
  }
});
