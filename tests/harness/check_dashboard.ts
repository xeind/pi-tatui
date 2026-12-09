// The dashboard's drawing primitives (dashboard-brief.md, Design 3), in chat-animation/dashboard.ts:
//   - tableSpark: shares add up to about 100, a rising trend shows ▲ in the warning colour, the
//     highlight row has a background and a left accent bar, the trend and delta drop out when the
//     panel is narrow, any number of rows draws, the column headers wait for the border, and INSPECT
//     ends in an ellipsis when cut;
//   - areaChart: the threshold dashes sit on the row of their value, and the area never rises
//     above the plot;
//   - brailleSpark: the same glyphs before and after tui loads;
//   - fullBar: the bar spans the width, and the high and crit markers sit under their columns;
//   - splitGrid and panelFrame: side by side at 60/40 with a gap, or stacked; the title in the top rule;
//   - every row fits its width, 8 to 160 columns.
// Usage, from this folder: node --import ./register.mjs check_dashboard.ts
import { visibleWidth } from "@earendil-works/pi-tui";
import { PI_THEME } from "./pi-release.mjs";
import { areaChart, brailleSpark, fullBar, panelFrame, splitGrid, tableSpark } from "../../compact-tool-rows/chat-animation/dashboard.ts";
import { Stage } from "../../compact-tool-rows/chat-animation/stage.ts";
import { loadTui } from "../../tui-bridge/paint-frame.ts";

const { initTheme, theme } = await import(PI_THEME);
initTheme("nightingale");
const failures: string[] = [];
const plain = (line: string) => line.replace(/\x1b\[[0-9;:]*m/g, "");
const done = () => 1;
const mode = theme.getColorMode();

const TABLE = {
  title: "TOOLS BY TIME",
  column: "TIME",
  unit: "s",
  highlight: 0,
  inspect: "bash · 74 calls · longest 48 s (verify.sh)",
  rows: [
    { label: "bash", value: 412, trend: [3, 5, 4, 8, 12, 30] },
    { label: "read", value: 188, trend: [6, 7, 6, 8, 7, 10] },
    { label: "edit", value: 140, trend: [9, 8, 6, 5, 4, 3] },
    { label: "web", value: 61 },
  ],
};
const table = (width: number, rows = TABLE.rows, at: (name: string) => number = done) => {
  const stage = new Stage(width, rows.length + 2);
  tableSpark(stage.layer(), { x: 1, y: 0, w: width - 2, h: rows.length + 2 }, { ...TABLE, rows }, at, theme);
  return stage.lines(mode);
};

// tableSpark.
{
  const lines = table(90);
  const shares = lines.slice(1, 5).map((line) => Number(/(\d+)%/.exec(plain(line))?.[1] ?? Number.NaN));
  const sum = shares.reduce((a, b) => a + b, 0);
  if (!(sum >= 98 && sum <= 102)) failures.push(`tableSpark: shares ${shares.join(" ")} add up to ${sum}`);
  if (!plain(lines[0]).includes("TIME") || !plain(lines[0]).includes("TREND")) failures.push(`tableSpark header: ${JSON.stringify(plain(lines[0]))}`);
  const rising = lines[1];
  const warning = theme.getFgAnsi("warning");
  const warningMark = new RegExp(`${warning.replace(/[[\]]/g, "\\$&")}(?:\x1b\[[0-9;]*m)*▲`);
  if (!plain(rising).includes("▲27") || !warningMark.test(rising)) failures.push(`tableSpark: a rising trend: ${JSON.stringify(rising)}`);
  if (!plain(lines[3]).includes("▼6")) failures.push(`tableSpark: a falling trend: ${JSON.stringify(plain(lines[3]))}`);
  if (!/\x1b\[48;/.test(lines[1]) || !plain(lines[1]).startsWith("▎")) failures.push("tableSpark: the highlight row has no background or accent bar");
  if (/\x1b\[48;/.test(lines[2])) failures.push("tableSpark: a plain row has a background");
  const narrow = table(40);
  if (plain(narrow[0]).includes("TREND") || narrow.slice(1).some((line) => /[▲▼]/.test(plain(line)))) failures.push(`tableSpark at 40 columns kept the trend: ${JSON.stringify(narrow.map(plain))}`);
  const inspect = plain(narrow[5]);
  if (!inspect.startsWith(" INSPECT") || !inspect.trimEnd().endsWith("…")) failures.push(`tableSpark: INSPECT at 40 columns: ${JSON.stringify(inspect)}`);
  const many = Array.from({ length: 12 }, (_, i) => ({ label: `row ${i}`, value: 12 - i }));
  if (table(90, many).filter((line) => plain(line).includes("row ")).length !== 12) failures.push("tableSpark did not draw 12 rows");
  const before = table(90, TABLE.rows, (name) => (name === "frame" ? 0.5 : 0));
  if (plain(before[0]).includes("TIME")) failures.push("tableSpark: the column headers showed before the border was drawn");
  for (let width = 8; width <= 160; width++) for (const line of table(width)) if (visibleWidth(line) > width) failures.push(`tableSpark at ${width}: ${visibleWidth(line)} columns`);
}

// areaChart.
{
  const chart = { title: "CONTEXT", values: [100, 200, 300, 400], threshold: 800, unit: "K", from: "-20", to: "now" };
  const stage = new Stage(50, 9);
  areaChart(stage.layer(), { x: 0, y: 1, w: 50, h: 8 }, chart, 1, theme);
  const lines = stage.lines(mode).map(plain);
  // Plot rows 1..7 (8 rows less the axis); 800 of 800 is the top plot row.
  if (!lines[1].includes("╌")) failures.push(`areaChart: the threshold is not on its row: ${JSON.stringify(lines)}`);
  if (/[▁-█]/.test(lines[0])) failures.push("areaChart: the area rose above the plot");
  if (!/[▁-█]/.test(lines[7])) failures.push("areaChart: no area on the bottom plot row");
  if (!lines[8].includes("-20") || !lines[8].includes("now")) failures.push(`areaChart axis: ${JSON.stringify(lines[8])}`);
  const half = new Stage(50, 9);
  areaChart(half.layer(), { x: 0, y: 1, w: 50, h: 8 }, chart, 0.5, theme);
  if (half.lines(mode).map(plain).some((line) => /[▁-█]/.test(line.slice(30)))) failures.push("areaChart: at half its sweep the area reached the right side");
}

// brailleSpark, fullBar, splitGrid and panelFrame.
{
  const handPacked = brailleSpark([3, 5, 4, 8, 12, 30], 8, 1);
  await loadTui();
  if (brailleSpark([3, 5, 4, 8, 12, 30], 8, 1) !== handPacked.replace(/\x1b\[[^m]*m/g, "") && plain(brailleSpark([3, 5, 4, 8, 12, 30], 8, 1)) !== plain(handPacked)) failures.push("brailleSpark: tui drew other glyphs");
  if ([...plain(handPacked)].length !== 8) failures.push(`brailleSpark: ${[...plain(handPacked)].length} cells, want 8`);

  const bar = { label: "CONTEXT", parts: [{ label: "files", value: 210 }, { label: "chat", value: 44 }], max: 1000, high: 700, crit: 900, unit: "K" };
  for (let width = 8; width <= 160; width++) {
    const lines = fullBar(bar, 5_000, width, theme);
    for (const line of lines) if (visibleWidth(line) > width) failures.push(`fullBar at ${width}: ${visibleWidth(line)} columns`);
  }
  const lines = fullBar(bar, 5_000, 102, theme).map(plain);
  if (lines[1].length !== 101) failures.push(`fullBar at 102 columns: a ${lines[1].length - 1}-column bar`);
  if (lines[2][1 + 70] !== "▲" || lines[2][1 + 90] !== "▲") failures.push(`fullBar markers: ${JSON.stringify(lines[2])}`);

  const [left, right] = splitGrid(120, true, [9, 9]);
  if (left.w + 1 + right.w !== 120 || right.x !== left.w + 1 || left.y !== right.y) failures.push(`splitGrid side by side: ${JSON.stringify([left, right])}`);
  const [top, under] = splitGrid(80, false, [9, 6]);
  if (top.w !== 80 || under.y !== 9 || under.x !== 0) failures.push(`splitGrid stacked: ${JSON.stringify([top, under])}`);
  const frame = new Stage(30, 4);
  const inner = panelFrame(frame.layer(), { x: 0, y: 0, w: 30, h: 4 }, "TOOLS", 1, theme);
  const framed = frame.lines(mode).map(plain);
  if (!framed[0].startsWith("╭─ TOOLS ─") || !framed[0].endsWith("╮") || !framed[3].startsWith("╰") || inner.w !== 26 || inner.h !== 2) failures.push(`panelFrame: ${JSON.stringify(framed)} ${JSON.stringify(inner)}`);
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · dashboard primitives: table shares, deltas, highlight, narrow columns, chart threshold, full bar markers, panels; widths 8-160`);
process.exit(failures.length ? 1 : 0);
