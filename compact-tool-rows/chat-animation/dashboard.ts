// The dashboard's drawing primitives, each on a Stage layer inside a box: panels with their title in
// the top rule, a ranked table with micro-bars, braille trends and deltas, a shaded area chart with a
// threshold, and a segmented bar the full width with labelled high and crit markers. Theme colours
// only. The `dashboard` kind lays them out; other extensions get them through pi-tatui/draw.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { brailleGlyphs } from "../braille-dots.ts";
import { blend } from "../drawing.ts";
import { cut, kpiValue } from "./cards.ts";
import { type Ink, type Layer, Stage } from "./stage.ts";
import { clip, springTo, stagger } from "./timeline.ts";

export type Box = { x: number; y: number; w: number; h: number };
export type TableRow = { label: string; value: number; trend?: number[]; token?: string };
/** A ranked table. `column` heads the value column; `highlight` is a row index. Any number of rows. */
export type TableData = { title: string; rows: TableRow[]; column?: string; unit?: string; highlight?: number; inspect?: string };
export type ChartData = { title: string; values: number[]; threshold?: number; unit?: string; from?: string; to?: string };
export type BarData = { label: string; parts: { label: string; value: number; token?: string }[]; max?: number; high?: number; crit?: number; unit?: string };

/** Colours for rows and parts that name no token, in order. */
export const PART_TOKENS = ["accent", "mdLink", "success", "warning", "muted"];
const DELTA_WIDTH = 6;
const SPARK_CELLS = 8;
const BAR_MIN = 10;
const BAR_MAX = 40;
const LABEL_MAX = 14;

function inks(theme: Theme) {
  const colors = theme.colors as Record<string, Color | undefined>;
  const color = (token: string | undefined, fallback = "accent"): Color => colors[token ?? fallback] ?? theme.colors.accent;
  const ink = (token: string, bold = false): Ink => ({ fg: color(token), bold });
  return { color, ink };
}

/** Two panel boxes: side by side, 60/40 with a 1-column gap and as tall as the taller, or stacked. */
export function splitGrid(width: number, side: boolean, heights: [number, number]): [Box, Box] {
  if (!side) return [{ x: 0, y: 0, w: width, h: heights[0] }, { x: 0, y: heights[0], w: width, h: heights[1] }];
  const h = Math.max(...heights);
  const left = Math.round(width * 0.6) - 1;
  return [{ x: 0, y: 0, w: left, h }, { x: left + 1, y: 0, w: width - left - 1, h }];
}

/**
 * A thin border round `box` with `title` in its top rule. The rule draws left to right as `share`
 * goes to 1; the sides and the bottom then appear. Returns the box inside, a column of padding each side.
 */
export function panelFrame(layer: Layer, box: Box, title: string, share: number, theme: Theme): Box {
  const { ink } = inks(theme);
  const shown = cut(title, box.w - 6, "…");
  const parts: [string, Ink][] = [
    ["╭─ ", ink("border")],
    [shown, ink("dim")],
    [` ${"─".repeat(Math.max(0, box.w - visibleWidth(shown) - 5))}╮`, ink("border")],
  ];
  const reveal = Math.ceil(box.w * Math.min(1, share));
  let x = box.x;
  for (const [text, style] of parts) {
    if (x >= box.x + reveal) break;
    x = layer.put(x, box.y, cut(text, box.x + reveal - x, ""), style);
  }
  if (share >= 1) {
    for (let r = 1; r < box.h - 1; r++) {
      layer.put(box.x, box.y + r, "│", ink("border"));
      layer.put(box.x + box.w - 1, box.y + r, "│", ink("border"));
    }
    layer.put(box.x, box.y + box.h - 1, `╰${"─".repeat(Math.max(0, box.w - 2))}╯`, ink("border"));
  }
  return { x: box.x + 2, y: box.y + 1, w: box.w - 4, h: box.h - 2 };
}

/** A braille trend `cells` wide: two values a cell, each one dot at its level of four; `share` sweeps it in. */
export function brailleSpark(values: readonly number[], cells: number, share: number): string {
  const points = cells * 2;
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const masks = Array.from({ length: points }, (_, i) => {
    if (i >= Math.ceil(points * Math.min(1, share))) return 0;
    const v = values[Math.min(values.length - 1, Math.floor((i / points) * values.length))];
    const level = max > min ? Math.round(((v - min) / (max - min)) * 3) : 1;
    return 1 << (3 - level);
  });
  return brailleGlyphs(masks).join("");
}

/**
 * A ranked table in `box`: swatch, label, micro-bar against the largest row, value, share of the total,
 * a braille trend and its delta (▲ in the warning colour, ▼ in success). The trend and delta drop out
 * when the box is narrow. The highlight row is tinted, with an accent bar left of the box. `at(name)`
 * gives each part's progress: "frame" (the header waits for 1, with the border), "row<i>", "inspect".
 */
export function tableSpark(layer: Layer, box: Box, table: TableData, at: (name: string) => number, theme: Theme): void {
  const { color, ink } = inks(theme);
  const rows = table.rows;
  const total = rows.reduce((sum, row) => sum + row.value, 0) || 1;
  const top = Math.max(...rows.map((row) => row.value)) || 1;
  const unit = table.unit ? ` ${table.unit}` : "";
  const valueWidth = Math.max(...rows.map((row) => visibleWidth(`${kpiValue(row.value, 1)}${unit}`)), visibleWidth(table.column ?? "VALUE"));
  const labelWidth = Math.min(LABEL_MAX, Math.max(4, ...rows.map((row) => visibleWidth(row.label))));
  const fixed = 2 + labelWidth + 1 + valueWidth + 1 + 5;
  const trend = rows.some((row) => row.trend) && box.w - fixed >= SPARK_CELLS + 1 + DELTA_WIDTH + 1 + BAR_MIN;
  const barWidth = Math.max(0, Math.min(BAR_MAX, box.w - fixed - (trend ? SPARK_CELLS + 1 + DELTA_WIDTH : 0) - 2));
  const valueX = box.x + 2 + labelWidth + 1 + barWidth + 1;
  const shareEnd = valueX + valueWidth + 6;
  const right = (text: string, end: number, y: number, style: Ink) => layer.put(end - visibleWidth(text), y, text, style);
  if (at("frame") >= 1) {
    layer.put(box.x + 2, box.y, "NAME", ink("dim"));
    right(table.column ?? "VALUE", valueX + valueWidth, box.y, ink("dim"));
    right("SHARE", shareEnd, box.y, ink("dim"));
    if (trend) {
      layer.put(shareEnd + 1, box.y, "TREND", ink("dim"));
      right("Δ", shareEnd + 1 + SPARK_CELLS + 1 + DELTA_WIDTH, box.y, ink("dim"));
    }
  }
  rows.forEach((row, i) => {
    const u = at(`row${i}`);
    if (u <= 0) return;
    const y = box.y + 1 + i;
    const token = row.token ?? PART_TOKENS[i % PART_TOKENS.length];
    const lit = i === table.highlight;
    // The highlight row: its tint goes in every cell's style, since a later put on one layer replaces a cell.
    const bg = lit ? blend(theme.colors.accent, theme.colors.border, 0.85) : undefined;
    const on = (style: Ink): Ink => (bg ? { ...style, bg } : style);
    if (lit) {
      layer.put(box.x - 1, y, "▎", ink("accent"));
      layer.put(box.x, y, " ".repeat(Math.max(0, box.w)), { bg });
    }
    layer.put(box.x, y, "■", on(ink(token)));
    layer.put(box.x + 2, y, cut(row.label, labelWidth, "…"), on(ink("text", lit)));
    const fill = Math.min(barWidth, Math.max(0, Math.round(springTo(0, (row.value / top) * barWidth, u))));
    layer.put(box.x + 2 + labelWidth + 1, y, "━".repeat(fill), on(ink(token)));
    layer.put(box.x + 2 + labelWidth + 1 + fill, y, "─".repeat(barWidth - fill), on(ink("border")));
    right(`${kpiValue(row.value, Math.min(1, u))}${unit}`, valueX + valueWidth, y, on(ink(lit ? "accent" : "text", true)));
    right(`${Math.round((row.value / total) * 100)}%`, shareEnd, y, on(ink("dim")));
    if (trend && row.trend && row.trend.length > 1) {
      layer.put(shareEnd + 1, y, brailleSpark(row.trend, SPARK_CELLS, u), on(ink(token)));
      const delta = row.trend[row.trend.length - 1] - row.trend[0];
      const text = delta ? `${delta > 0 ? "▲" : "▼"}${kpiValue(Math.abs(delta), 1)}` : "·";
      right(text, shareEnd + 1 + SPARK_CELLS + 1 + DELTA_WIDTH, y, on({ fg: color(delta > 0 ? "warning" : delta < 0 ? "success" : "dim") }));
    }
  });
  if (table.inspect && at("inspect") > 0) {
    const y = box.y + 1 + rows.length;
    layer.put(box.x, y, "INSPECT ", ink("dim"));
    const room = box.w - 8;
    const typed = [...table.inspect].slice(0, Math.ceil([...table.inspect].length * Math.min(1, at("inspect")))).join("");
    layer.put(box.x + 8, y, cut(typed, room, "…"), ink("text"));
  }
}

/**
 * A shaded step area in `box`: vertical eighths, the lower rows in a shade of the fill, a dashed
 * threshold under the area, the top and middle values on the left, and `from` and `to` on an axis
 * row. `sweep` (0 to 1) draws it in from the left; the threshold lands at 1.
 */
export function areaChart(layer: Layer, box: Box, chart: ChartData, sweep: number, theme: Theme): void {
  const { ink } = inks(theme);
  const unit = chart.unit ?? "";
  const top = Math.max(chart.threshold ?? 0, ...chart.values) || 1;
  const labels = [`${kpiValue(top, 1)}${unit}`, `${kpiValue(top / 2, 1)}${unit}`];
  const axis = Math.max(...labels.map(visibleWidth)) + 1;
  const plot = { x: box.x + axis, w: Math.max(1, box.w - axis), h: Math.max(1, box.h - 1) };
  layer.put(box.x, box.y, labels[0], ink("dim"));
  if (plot.h > 2) layer.put(box.x, box.y + Math.floor(plot.h / 2), labels[1], ink("dim"));
  const thresholds = layer;
  if (chart.threshold !== undefined && sweep >= 1) {
    const row = box.y + plot.h - 1 - Math.min(plot.h - 1, Math.floor((chart.threshold / top) * plot.h));
    thresholds.put(plot.x, row, "╌".repeat(plot.w), ink("warning"));
  }
  const fill = theme.colors.success;
  const shade = blend(fill, theme.colors.border, 0.6);
  const shown = Math.ceil(plot.w * Math.min(1, sweep));
  for (let c = 0; c < shown; c++) {
    const v = chart.values[Math.min(chart.values.length - 1, Math.floor((c / plot.w) * chart.values.length))];
    const eighths = Math.round((Math.max(0, v) / top) * plot.h * 8);
    for (let r = 0; r < plot.h && eighths - r * 8 > 0; r++) {
      const left = eighths - r * 8;
      layer.put(plot.x + c, box.y + plot.h - 1 - r, left >= 8 ? "█" : "▁▂▃▄▅▆▇"[left - 1], { fg: left > 8 ? shade : fill });
    }
  }
  if (chart.from) layer.put(plot.x, box.y + plot.h, cut(chart.from, plot.w, ""), ink("dim"));
  if (chart.to) layer.put(plot.x + Math.max(0, plot.w - visibleWidth(chart.to)), box.y + plot.h, cut(chart.to, plot.w, ""), ink("dim"));
}

/**
 * A segmented bar the full `width`, `elapsed` ms after it landed: its label and amount ("412 of
 * 1,000 K", coloured once past high or crit), the parts growing in turn on a dotted track, then
 * `high ▲` and `crit ▲` under their columns. Three rows.
 */
export function fullBar(bar: BarData, elapsed: number, width: number, theme: Theme): string[] {
  const { color, ink } = inks(theme);
  const stage = new Stage(width, 3);
  const layer = stage.layer();
  const total = bar.parts.reduce((sum, part) => sum + part.value, 0);
  const scale = bar.max ?? (total || 1);
  const unit = bar.unit ? ` ${bar.unit}` : "";
  const amount = `${kpiValue(total, 1)} of ${kpiValue(scale, 1)}${unit}`;
  const past = bar.crit !== undefined && total >= bar.crit ? "error" : bar.high !== undefined && total >= bar.high ? "warning" : "dim";
  const fits = visibleWidth(amount) + 4 <= width;
  layer.put(1, 0, cut(bar.label, width - 2 - (fits ? visibleWidth(amount) + 2 : 0), "…"), ink("dim"));
  if (fits) layer.put(width - 1 - visibleWidth(amount), 0, amount, ink(past, past !== "dim"));
  const span = Math.max(1, width - 2);
  const timeline = stagger(90, bar.parts.map((_, i) => clip(`p${i}`, 450)));
  const at = timeline.at(Math.max(0, elapsed));
  layer.put(1, 1, "·".repeat(span), ink("border"));
  let before = 0;
  bar.parts.forEach((part, i) => {
    const from = Math.round((Math.min(before, scale) / scale) * span);
    const to = Math.round((Math.min(before + part.value * at[`p${i}`], scale) / scale) * span);
    if (to > from) layer.put(1 + from, 1, "█".repeat(to - from), { fg: color(part.token, PART_TOKENS[i % PART_TOKENS.length]) });
    before += part.value;
  });
  if (elapsed >= timeline.ms) {
    for (const [value, name, token] of [
      [bar.high, "high", "warning"],
      [bar.crit, "crit", "error"],
    ] as const) {
      if (value === undefined) continue;
      const x = 1 + Math.min(span - 1, Math.round((value / scale) * span));
      if (x - name.length - 1 >= 1) layer.put(x - name.length - 1, 2, name, ink("dim"));
      layer.put(x, 2, "▲", ink(token, true));
    }
  }
  return stage.lines(theme.getColorMode());
}
