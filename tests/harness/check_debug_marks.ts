// PI_TATUI_DEBUG_TUI=1: every cell pi-tatui paints through tui is underlined in red, so a session
// shows which cells tui drew and which pi-tui drew. Checked on each path that paints through tui:
// the running-row sweep (tuiSweep), settling runs (tuiRuns, as tuiPaintRuns uses), braille glyphs
// from tui's canvas (the waves) and a tuiWidget.
//   - with the flag the output carries the red underline; without it, none;
//   - the visible text and every width are the same either way: a mark is codes, never a cell;
//   - pi-tui's own drawing is never marked;
//   - a tuiWidget gets a red frame only where it fits inside its width;
//   - check_row_widths.ts passes under the flag, in its default and sweep modes.
// Usage, from this folder: node --import ./register.mjs check_debug_marks.ts
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { loadTui } from "../../tui-bridge/paint-frame.ts";
import { tuiSweep } from "../../tui-bridge/sweep-line.ts";
import { tuiRuns } from "../../tui-bridge/settle-line.ts";
import { tuiWidget } from "../../tui-bridge/widget.ts";
import { brailleGlyphs } from "../../compact-tool-rows/braille-dots.ts";
import { breathe, rowTheme, wideStatusGlyph } from "../../compact-tool-rows/drawing.ts";

const { initTheme, theme: piTheme } = await import(PI_THEME);
initTheme("nightingale");
const theme = rowTheme(piTheme);
if (!(await loadTui())) throw new Error("tui did not load");
const RED = "\x1b[58;2;255;0;0m";
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const failures: string[] = [];

/** Each path's lines, drawn once without the flag and once with it. */
const PATHS: [string, () => string[], boolean][] = [
  ["sweep", () => [tuiSweep("npm test -- --runInBand auth.spec.ts", 400, [theme.colors.dim, theme.colors.accent], "truecolor") ?? ""], true],
  ["settling runs", () => [tuiRuns([{ text: "run", fg: theme.colors.accent, bold: true }, { text: "  npm test" }], "truecolor") ?? ""], true],
  ["braille glyphs", () => [brailleGlyphs([1, 2, 4, 8, 15, 0]).join("")], true],
  ["running row wave", () => [wideStatusGlyph("running", theme)], true],
  ["pi-tui only", () => [breathe("npm test", 500, theme, false)], false],
];
const draw = (on: boolean, run: () => string[]) => {
  if (on) process.env.PI_TATUI_DEBUG_TUI = "1";
  else delete process.env.PI_TATUI_DEBUG_TUI;
  return run();
};
for (const [name, run, tui] of PATHS) {
  const off = draw(false, run);
  const on = draw(true, run);
  if (off.some((line) => line.includes(RED))) failures.push(`${name}: marked without the flag`);
  if (tui && !on.every((line) => line.includes(RED))) failures.push(`${name}: not marked with the flag: ${JSON.stringify(on)}`);
  if (!tui && on.some((line) => line.includes(RED))) failures.push(`${name}: pi-tui's own drawing is marked`);
  if (on.map(plain).join("\n") !== off.map(plain).join("\n")) failures.push(`${name}: the text changed: ${JSON.stringify(on.map(plain))}`);
  if (on.map(visibleWidth).join() !== off.map(visibleWidth).join()) failures.push(`${name}: the width changed`);
}

// A tuiWidget: framed where its columns leave room inside the width, never wider than the width.
async function widgetLines(width: number, columns?: number): Promise<string[]> {
  let lines: string[] = [];
  const ctx = {
    ui: {
      setWidget: (_key: string, factory?: (tui: object, theme: unknown) => { render(width: number): string[] }) => {
        if (factory) lines = factory({ requestRender: () => {} }, piTheme).render(width);
      },
      notify: () => {},
    },
  };
  const widget = await tuiWidget(ctx as never, "debug", ({ tui, frame }) => tui.text(frame, 0, 0, "tui widget", {}), { rows: 2, columns: columns ? () => columns : undefined });
  widget?.close();
  return lines;
}
for (const [width, columns, framed] of [[40, 20, true], [40, undefined, false], [21, 20, false]] as const) {
  process.env.PI_TATUI_DEBUG_TUI = "1";
  const on = await widgetLines(width, columns);
  delete process.env.PI_TATUI_DEBUG_TUI;
  const off = await widgetLines(width, columns);
  const where = `widget ${columns ?? "full"} of ${width}`;
  for (const line of on) if (visibleWidth(line) > width) failures.push(`${where}: ${visibleWidth(line)} columns`);
  const hasFrame = on.length > 0 && on.every((line) => plain(line).startsWith("▕") && plain(line).trimEnd().endsWith("▏"));
  if (hasFrame !== framed) failures.push(`${where}: frame ${hasFrame}, want ${framed}: ${JSON.stringify(on.map(plain))}`);
  if (!framed && on.map(plain).join("\n") !== off.map(plain).join("\n")) failures.push(`${where}: the text changed without a frame`);
}
delete process.env.PI_TATUI_DEBUG_TUI;

// The rows, under the flag: no row wider than its width, no split style code.
for (const mode of ["", "sweep"]) {
  const child = spawnSync(process.execPath, ["--import", "./register.mjs", "check_row_widths.ts", ...(mode ? [mode] : [])], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    env: { ...process.env, PI_TATUI_DEBUG_TUI: "1" },
    encoding: "utf8",
  });
  const last = `${child.stdout}`.trim().split("\n").at(-1) ?? "";
  if (child.status !== 0 || !last.startsWith("ok")) failures.push(`check_row_widths ${mode || "default"} under the flag: ${last}`);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · ${PATHS.length} paths marked only with the flag, text and widths unchanged; widget frame only where it fits; check_row_widths passes under the flag`);
process.exit(failures.length ? 1 : 0);
