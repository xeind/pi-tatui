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
//   - every row fits its width, 8 to 160 columns;
//   - tableSpark: a label of 16 characters draws whole where there is room, a delta of any size leaves
//     the whole trend, and in a narrow panel no column reaches the panel's border or leaves its box;
//   - events draw without a chart, whole at rest, under a table and on their own;
//   - without max a bar reaches its highest marker, and its amount is the parts' own sum, 0 too.
// Usage, from this folder: node --import ./register.mjs check_dashboard.ts
import { performance } from "node:perf_hooks";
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
/** A line as cells: each printed character with the foreground and background codes it is drawn in. */
type Cell = { char: string; fg?: string; bg?: string };
const cells = (line: string): Cell[] => {
  const out: Cell[] = [];
  let fg: string | undefined;
  let bg: string | undefined;
  for (const [, codes, char] of line.matchAll(/\x1b\[([0-9;:]*)m|([^\x1b])/gu)) {
    if (char !== undefined) {
      out.push({ char, fg, bg });
      continue;
    }
    const parts = codes.split(";");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p === "" || p === "0") fg = bg = undefined;
      else if (p === "39") fg = undefined;
      else if (p === "49") bg = undefined;
      else if (p === "38" || p === "48") {
        const n = parts[i + 1] === "2" ? 5 : 3;
        const code = parts.slice(i, i + n).join(";");
        if (p === "38") fg = code;
        else bg = code;
        i += n - 1;
      }
    }
  }
  return out;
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

// The dashboard kind: layout by width, sections that drop out, playing then holding, cost.
{
  const SAMPLE = {
    kind: "dashboard",
    title: "SESSION",
    subtitle: "pi-tatui · opus 5.5 · 1h 12m",
    status: { label: "HIGH", token: "warning" },
    kpis: [
      { label: "CONTEXT", value: 412_000, sub: "of 1M tokens" },
      { label: "COST", value: "$4.82", sub: "this session" },
      { label: "TOOL CALLS", value: 186, sub: "12 failed" },
      { label: "CACHE", value: "91%", sub: "hit rate" },
    ],
    bar: { label: "CONTEXT, BY PART", parts: [{ label: "files", value: 210 }, { label: "tool output", value: 140 }, { label: "chat", value: 44 }], max: 1000, high: 700, crit: 900, unit: "K" },
    table: { ...TABLE, rows: [...TABLE.rows, { label: "subagents", value: 96 }] },
    chart: { title: "CONTEXT · LAST 20 TURNS", values: [40, 62, 75, 90, 120, 135, 160, 182, 210, 228], threshold: 800, unit: "K", from: "-20", to: "now" },
    events: [
      { time: "13:35:36", text: "verify.sh exit 0", token: "success" },
      { time: "13:36:02", text: "context past 400K", token: "warning" },
    ],
  };
  const { drawAnimation, playMs } = await import("../../compact-tool-rows/chat-animation/draw.ts");
  const play = playMs(SAMPLE as never);
  if (!(play > 0 && play <= 3_000)) failures.push(`dashboard plays ${play} ms`);
  const at = (width: number, t = play, spec: object = SAMPLE) => drawAnimation(spec as never, t, width, theme).map(plain);
  const sameRow = (lines: string[]) => lines.some((line) => line.includes("TOOLS BY TIME") && line.includes("CONTEXT · LAST 20 TURNS"));
  const wide = at(120);
  if (wide.length !== 16 || !sameRow(wide)) failures.push(`dashboard at 120: ${wide.length} rows, panels side by side ${sameRow(wide)}`);
  const stacked = at(80);
  if (sameRow(stacked) || !stacked.some((line) => line.includes("TOOLS BY TIME")) || !stacked.some((line) => line.includes("CONTEXT · LAST 20 TURNS"))) failures.push("dashboard at 80: panels not stacked");
  const line = at(36);
  if (line.length !== 1 || !line[0].includes("SESSION") || !line[0].includes("HIGH")) failures.push(`dashboard at 36: ${JSON.stringify(line)}`);
  const bare = at(120, play, { kind: "dashboard", title: "SESSION", kpis: SAMPLE.kpis });
  if (bare.length !== 4 || bare.some((row) => row.includes("╭") || row.includes("of 1,000"))) failures.push(`a dashboard of title and kpis: ${JSON.stringify(bare)}`);
  const frames = new Set<string>();
  for (let t = 0; t < play; t += 50) frames.add(at(120, t).join("\n"));
  if (frames.size < 10) failures.push(`the dashboard barely moved: ${frames.size} frames`);
  if (at(120, play).join("\n") !== at(120, play + 60_000).join("\n")) failures.push("the dashboard moves at rest");
  for (const t of [0, play / 2, play]) {
    for (let width = 8; width <= 160; width++) {
      for (const row of drawAnimation(SAMPLE as never, t, width, theme)) if (visibleWidth(row) > width) failures.push(`dashboard at ${width}, ${t} ms: ${visibleWidth(row)} columns`);
    }
  }
  // The fastest of 5 neighbouring frames, 1 ms apart: under load a draw can wait for a core or be
  // preempted, and that wait is not the frame's cost. Each is a new frame, so none reuses the
  // trend cache a repeat of the same frame would hit.
  const measure = (): number => {
    const costs: number[] = [];
    for (let t = 0; t < play; t += 10) {
      let fastest = Number.POSITIVE_INFINITY;
      for (let n = 0; n < 5; n++) {
        const begin = performance.now();
        drawAnimation(SAMPLE as never, t + n, 160, theme);
        fastest = Math.min(fastest, performance.now() - begin);
      }
      costs.push(fastest);
    }
    return [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * 0.95) - 1];
  };
  // A busy machine can slow every frame of one pass (6.2 ms once at load 15, about 1 ms otherwise);
  // a real regression is slow on every pass, so up to 3 passes and the lowest counts.
  let p95 = measure();
  for (let pass = 1; pass < 3 && p95 >= 2; pass++) p95 = Math.min(p95, measure());
  console.log(`dashboard frame p95 ${p95.toFixed(2)} ms at 160 columns`);
  if (p95 >= 2) failures.push(`a dashboard frame costs ${p95.toFixed(2)} ms at p95`);
  // Cell by cell at rest (the 40-column screenshot of 2026-12-10): the highlight row is tinted from its
  // accent bar to the panel's right border, a cut INSPECT ends in an ellipsis, and the chart's area
  // stays the fill's colour: never the border grey itself (nightingale's success is an indexed colour
  // that blend() cannot mix), and never nearer the grey than the fill when both are RGB.
  const rgb = (sgr: string) => /38;2;(\d+);(\d+);(\d+)/.exec(sgr)?.slice(1).map(Number);
  const fill = rgb(theme.getFgAnsi("success"));
  const greyCode = /38;[0-9;]+/.exec(theme.getFgAnsi("border"))?.[0];
  const grey = rgb(theme.getFgAnsi("border"));
  const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const width of [40, 41, 44, 48, 60, 89, 90, 120]) {
    // The example's chart (examples/draw/session-dashboard.ts) climbs past a plot row, into the full blocks.
    const climbing = { ...SAMPLE.chart, values: [40, 62, 75, 90, 120, 135, 160, 182, 210, 228, 250, 270, 300, 318, 330, 352, 370, 388, 401, 412] };
    const rows = drawAnimation({ ...SAMPLE, chart: climbing } as never, play, width, theme).map(cells);
    const text = (row: Cell[]) => row.map((cell) => cell.char).join("");
    const lit = rows.find((row) => text(row).includes("▎■"));
    if (lit) {
      const from = text(lit).indexOf("▎") + 1;
      const to = text(lit).indexOf("│", from);
      const tints = new Set(lit.slice(from, to).map((cell) => cell.bg));
      if (tints.size !== 1 || tints.has(undefined)) failures.push(`dashboard at ${width}: the highlight row's tint is patchy: ${[...tints].join(" | ")}`);
    } else failures.push(`dashboard at ${width}: no highlight row`);
    const inspect = rows.map(text).find((row) => row.includes("INSPECT "));
    const shown = inspect?.slice(inspect.indexOf("INSPECT ") + 8).split("│")[0].trimEnd();
    if (shown === undefined || (!SAMPLE.table.inspect.startsWith(shown) && !shown.endsWith("…")) || (shown !== SAMPLE.table.inspect && !shown.endsWith("…"))) failures.push(`dashboard at ${width}: INSPECT reads ${JSON.stringify(shown)}`);
    // From the chart panel's top rule down: the full bar above it draws its parts in block glyphs too.
    for (const row of rows.slice(rows.findIndex((row) => text(row).includes("CONTEXT · LAST 20 TURNS")))) {
      for (const cell of row) {
        if (!/[▁-█]/.test(cell.char) || !cell.fg) continue;
        const color = rgb(cell.fg);
        if (cell.fg === greyCode || (color && fill && grey && far(color, grey) < far(color, fill))) {
          failures.push(`dashboard at ${width}: a chart cell ${cell.char} is drawn in ${cell.fg}, the border grey or nearer it than the fill`);
          break;
        }
      }
    }
  }
  // Events without a chart, at rest: in a panel of their own, under the table when there is one.
  const kpis = SAMPLE.kpis.slice(0, 2);
  const events = [...SAMPLE.events, { time: "13:37:10", text: "a last event of forty characters, in all", token: "error" }];
  for (const [name, spec] of [["with a table", { kind: "dashboard", title: "S", kpis, table: TABLE, events }], ["alone", { kind: "dashboard", title: "S", kpis, events }]] as const) {
    for (const width of [80, 120]) {
      const rows = at(width, playMs(spec as never), spec);
      const missing = events.filter((event) => !rows.some((row) => row.startsWith(`│ ${event.time} ● ${event.text}`) && row.endsWith("│")));
      if (missing.length || !rows.some((row) => row.startsWith("╭─ EVENTS ─"))) failures.push(`events ${name}, no chart, at ${width}: ${missing.length} of ${events.length} not drawn: ${JSON.stringify(rows.slice(3))}`);
    }
  }
  if (at(120, play, { kind: "dashboard", title: "S", kpis, events: [] }).length !== 4) failures.push("an empty events list draws a panel");

  // A bar without max, in the segments kind, in a dashboard and through ./draw.
  const kit = await import("../../draw.ts");
  const open = { label: "Disk", parts: [{ label: "logs", value: 30 }], high: 70, crit: 90 };
  {
    const rows = fullBar(open, 5_000, 92, theme).map(plain);
    const filled = [...rows[1]].filter((char) => char === "█").length;
    if (filled !== 30 || rows[2].indexOf("▲") !== 71 || rows[2].lastIndexOf("▲") !== 90) failures.push(`fullBar 30 of high 70 and crit 90, no max: ${filled} of 90 filled, markers ${JSON.stringify(rows[2])}`);
    if (!rows[0].trimEnd().endsWith("30 of 30")) failures.push(`fullBar 30 of high 70 and crit 90, no max, reads ${JSON.stringify(rows[0].trim())}`);
    const card = at(92, 60_000, { kind: "segments", ...open })[1];
    if ([...card].filter((char) => char === "█").length !== 16 || [...card].filter((char) => char === "┃").length !== 2) failures.push(`segments 30 of high 70 and crit 90, no max: ${JSON.stringify(card)}`);
  }
  {
    const zero = plain(kit.fullBar({ label: "b", parts: [{ label: "a", value: 0 }], unit: "K" }, 5_000, 60, theme)[0]);
    if (!zero.trimEnd().endsWith(" 0 of 0 K")) failures.push(`fullBar of parts that are all 0 reads ${JSON.stringify(zero.trim())}`);
  }

  // The table's columns: a 16-character label, a wide delta, and a value too wide for a narrow panel.
  const tableOf = (rows: object[], unit?: string) => ({ kind: "dashboard", title: "S", kpis, table: { title: "TOOLS", unit, rows } });
  const rowOf = (width: number, spec: object) => at(width, 60_000, spec).find((row) => row.includes("■")) ?? "";
  if (!rowOf(160, tableOf([{ label: "mcp_github_issue", value: 1 }])).includes("mcp_github_issue ")) failures.push(`a 16-character label at 160: ${JSON.stringify(rowOf(160, tableOf([{ label: "mcp_github_issue", value: 1 }])))}`);
  for (const last of [1_299, 250_000, 1_299.5, 123_456_789]) {
    const row = rowOf(120, tableOf([{ label: "bash", value: 1, trend: [0, last] }]));
    if (!new RegExp(`%[⠁-⣿]{8} +▲${last.toLocaleString("en-US")} `).test(row.replace(/% /, "%"))) failures.push(`a trend up by ${last}: ${JSON.stringify(row)}`);
  }
  for (const [value, unit] of [[1_234.5, "s"], [1_234_567, "tokens"], [123_456_789, "tokens"], [123_456_789_012_345, "tokens"]] as const) {
    const bad: number[] = [];
    for (let width = 40; width <= 160; width++) {
      const rows = at(width, 60_000, tableOf([{ label: "subagent tools 1", value }, { label: "b", value: 1 }], unit)).slice(-4);
      if (!rows.every((row) => row.length === width && /[╮│╯]$/.test(row)) || !/ [\d,.…]+/.test(rows[1])) bad.push(width);
    }
    if (bad.length) failures.push(`the table's right border is lost for ${value} ${unit} at ${bad[0]}-${bad.at(-1)}`);
  }
  {
    const stage = new Stage(60, 3);
    kit.tableSpark(stage.layer(), { x: 1, y: 0, w: 24, h: 3 }, { title: "", rows: [{ label: "subagent tool", value: 1_234_567 }] }, done, theme);
    const rows = stage.lines(mode).map((line) => plain(line).trimEnd());
    if (rows.some((row) => row.length > 25) || !rows[1].includes("1,234,567")) failures.push(`tableSpark in a 24-column box: ${JSON.stringify(rows)}`);
  }

  const party = drawAnimation({ ...SAMPLE, celebrate: true } as never, 600, 120, theme).map(plain);
  if (party.join("\n") === at(120, 600).join("\n")) failures.push("a celebrating dashboard has no confetti");
  const celebratingPlay = playMs({ ...SAMPLE, celebrate: true } as never);
  if (at(120, celebratingPlay, { ...SAMPLE, celebrate: true }).join("\n") !== wide.join("\n")) failures.push("a celebrating dashboard rests on another frame");
}

for (const failure of failures.slice(0, 12)) console.log(`FAIL ${failure}`);
console.log(`${failures.length ? `FAIL ${failures.length}` : "ok"} · dashboard primitives: table shares, deltas, highlight, narrow columns, chart threshold, full bar markers, panels; widths 8-160`);
process.exit(failures.length ? 1 : 0);
