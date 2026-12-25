// The dashboard's drawing primitives, each on a Stage layer inside a box: panels with their title in
// the top rule, a ranked table with micro-bars, braille trends and deltas, a shaded area chart with a
// threshold, and a segmented bar the full width with labelled high and crit markers. Theme colours
// only. The `dashboard` kind lays them out; other extensions get them through pi-tatui/draw.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Color } from "@earendil-works/pi-tui";
import { brailleGlyphs } from "../braille-dots.ts";
import { workingAgents } from "../agent-activity.ts";
import { blend } from "../drawing.ts";
import { LOADER_CELLS, loaderStyle, loaderText, packedLoader } from "../matrix-loaders.ts";
import { cardPlayMs, cut, drawCard, kpiValue, openScale } from "./cards.ts";
import { CONFETTI_MS, confettiLayers } from "./particles.ts";
import { stampRow } from "./screen-fx.ts";
import type { DashboardSpec } from "./spec.ts";
import { type Ink, type Layer, Stage } from "./stage.ts";
import { type Timeline, clip, parallel, springTo, stagger } from "./timeline.ts";

export type Box = { x: number; y: number; w: number; h: number };
export type TableRow = { label: string; value: number; trend?: number[]; token?: string };
/** A ranked table. `column` heads the value column; `highlight` is a row index. Any number of rows. */
export type TableData = { title: string; rows: TableRow[]; column?: string; unit?: string; highlight?: number; inspect?: string };
export type ChartData = { title: string; values: number[]; threshold?: number; unit?: string; from?: string; to?: string };
export type BarData = { label: string; parts: { label: string; value: number; token?: string }[]; max?: number; high?: number; crit?: number; unit?: string };

/** Colours for rows and parts that name no token, in order. */
export const PART_TOKENS = ["accent", "mdLink", "success", "warning", "muted"];
const DELTA_MIN = 6;
const SPARK_CELLS = 8;
const BAR_MIN = 10;
const BAR_MAX = 40;
/** The longest label validateSpec lets a table row have. */
const LABEL_MAX = 16;
const LABEL_MIN = 4;
const SHARE_WIDTH = 6;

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
  // Only how many points are swept in changes the glyphs: cache by that, since tui's canvas costs a frame.
  const shown = Math.ceil(points * Math.min(1, Math.max(0, share)));
  const key = `${cells}:${shown}:${values.join(",")}`;
  const cached = sparks.get(key);
  if (cached !== undefined) return cached;
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const masks = Array.from({ length: points }, (_, i) => {
    if (i >= shown) return 0;
    const v = values[Math.min(values.length - 1, Math.floor((i / points) * values.length))];
    const level = max > min ? Math.round(((v - min) / (max - min)) * 3) : 1;
    return 1 << (3 - level);
  });
  const glyphs = brailleGlyphs(masks).join("");
  if (sparks.size >= SPARKS_MAX) sparks.clear();
  sparks.set(key, glyphs);
  return glyphs;
}
const sparks = new Map<string, string>();
const SPARKS_MAX = 512;

/**
 * A ranked table in `box`: swatch, label, micro-bar against the largest row, value, share of the total,
 * a braille trend and its delta (▲ in the warning colour, ▼ in success). When the box is narrow the
 * trend and delta drop out, then the micro-bar; then the labels are cut, the share drops out and the
 * values are cut, so nothing leaves the box. The highlight row is tinted from an accent bar left of
 * the box to the column right of it (a panel's padding), so it meets the border. `at(name)` gives each
 * part's progress: "frame" (the header waits for 1, with the border), "row<i>", "inspect".
 */
export function tableSpark(layer: Layer, box: Box, table: TableData, at: (name: string) => number, theme: Theme): void {
  const { color, ink } = inks(theme);
  const rows = table.rows;
  const total = rows.reduce((sum, row) => sum + row.value, 0) || 1;
  const top = Math.max(...rows.map((row) => row.value)) || 1;
  const unit = table.unit ? ` ${table.unit}` : "";
  const widestValue = Math.max(...rows.map((row) => visibleWidth(`${kpiValue(row.value, 1)}${unit}`)), visibleWidth(table.column ?? "VALUE"));
  // Columns for the label, the value and the share: the box less the swatch and the gaps beside the bar.
  const room = box.w - 4;
  const share = room >= LABEL_MIN + widestValue + SHARE_WIDTH;
  const shareWidth = share ? SHARE_WIDTH : 0;
  const valueWidth = Math.max(0, Math.min(widestValue, room - LABEL_MIN - shareWidth));
  const labelWidth = Math.min(LABEL_MAX, Math.max(LABEL_MIN, ...rows.map((row) => visibleWidth(row.label))), Math.max(LABEL_MIN, room - valueWidth - shareWidth));
  const fixed = 2 + labelWidth + 1 + valueWidth + shareWidth;
  const deltas = rows.map((row) => {
    const delta = row.trend && row.trend.length > 1 ? row.trend[row.trend.length - 1] - row.trend[0] : 0;
    return { delta, text: delta ? `${delta > 0 ? "▲" : "▼"}${kpiValue(Math.abs(delta), 1)}` : "·" };
  });
  const deltaWidth = Math.max(DELTA_MIN, ...deltas.map(({ text }) => visibleWidth(text)));
  const trend = rows.some((row) => row.trend) && box.w - fixed >= SPARK_CELLS + 1 + deltaWidth + 1 + BAR_MIN;
  const barWidth = Math.max(0, Math.min(BAR_MAX, box.w - fixed - (trend ? SPARK_CELLS + 1 + deltaWidth : 0) - 2));
  const valueX = box.x + 2 + labelWidth + 1 + barWidth + 1;
  const shareEnd = valueX + valueWidth + shareWidth;
  const right = (text: string, end: number, y: number, style: Ink) => layer.put(end - visibleWidth(text), y, text, style);
  if (at("frame") >= 1) {
    layer.put(box.x + 2, box.y, "NAME", ink("dim"));
    right(cut(table.column ?? "VALUE", valueWidth, "…"), valueX + valueWidth, box.y, ink("dim"));
    if (share) right("SHARE", shareEnd, box.y, ink("dim"));
    if (trend) {
      layer.put(shareEnd + 1, box.y, "TREND", ink("dim"));
      right("Δ", shareEnd + 1 + SPARK_CELLS + 1 + deltaWidth, box.y, ink("dim"));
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
      layer.put(box.x, y, " ".repeat(Math.max(0, box.w + 1)), { bg });
    }
    layer.put(box.x, y, "■", on(ink(token)));
    layer.put(box.x + 2, y, cut(row.label, labelWidth, "…"), on(ink("text", lit)));
    const fill = Math.min(barWidth, Math.max(0, Math.round(springTo(0, (row.value / top) * barWidth, u))));
    layer.put(box.x + 2 + labelWidth + 1, y, "━".repeat(fill), on(ink(token)));
    layer.put(box.x + 2 + labelWidth + 1 + fill, y, "─".repeat(barWidth - fill), on(ink("border")));
    right(cut(`${kpiValue(row.value, Math.min(1, u))}${unit}`, valueWidth, "…"), valueX + valueWidth, y, on(ink(lit ? "accent" : "text", true)));
    if (share) right(`${Math.round((row.value / total) * 100)}%`, shareEnd, y, on(ink("dim")));
    if (trend && row.trend && row.trend.length > 1) {
      layer.put(shareEnd + 1, y, brailleSpark(row.trend, SPARK_CELLS, u), on(ink(token)));
      const { delta, text } = deltas[i];
      right(text, shareEnd + 1 + SPARK_CELLS + 1 + deltaWidth, y, on({ fg: color(delta > 0 ? "warning" : delta < 0 ? "success" : "dim") }));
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
  // Under half way: when blend() cannot mix (an indexed colour, as nightingale's success), it keeps
  // the nearer end, which must be the fill, not a solid block of border grey.
  const shade = blend(fill, theme.colors.border, 0.25);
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

/** When each section starts: the KPIs, the bar, then the panels with their rules. */
const KPIS_AT = 100;
const BAR_AT = 250;
const PANELS_AT = 500;
/** Below this many columns the dashboard is one line; from SIDE_BY_SIDE on its panels sit side by side. */
const ONE_LINE_BELOW = 40;
const SIDE_BY_SIDE = 90;
/** The header's badge, its gap and the space before it: the title starts after them. */
const BADGE_COLUMNS = LOADER_CELLS.badge.columns + 1;
/** Whose loader the header's badge is: one key, so every /tatui-session header draws the same. */
const BADGE_KEY = "tatui-session";

/** The header's rows at `width`: two beside the subagents badge (a 4 by 2 loader), else one. */
export function headerRows(spec: DashboardSpec, width: number): number {
  return spec.badge === "subagents" && width >= ONE_LINE_BELOW && loaderStyle() === "matrix" ? 2 : 1;
}

/** Whether the header's badge moves now: subagents of this session work, under matrix loaders. */
export function badgeMoves(spec: DashboardSpec): boolean {
  return spec.badge === "subagents" && loaderStyle() === "matrix" && workingAgents() > 0;
}

function barTimeline(parts: number): Timeline {
  return stagger(90, Array.from({ length: parts }, (_, i) => clip(`p${i}`, 450)));
}

/** Whether the dashboard draws panels under its bar: a table, a chart, or events. */
const hasPanels = (spec: DashboardSpec) => Boolean(spec.table || spec.chart || spec.events?.length);

function panelsTimeline(spec: DashboardSpec): Timeline {
  return parallel(
    clip("frame", 300),
    stagger(70, (spec.table?.rows ?? []).map((_, i) => clip(`row${i}`, 500))),
    clip("chart", 900),
    stagger(150, (spec.events ?? []).map((_, i) => clip(`event${i}`, 250))),
    clip("inspect", 400),
  );
}

/** How long a dashboard plays: its last section's end, or the confetti's 2.5 s when it celebrates. */
export function dashboardPlayMs(spec: DashboardSpec): number {
  return Math.max(
    KPIS_AT + cardPlayMs({ kind: "kpi", columns: spec.kpis }),
    spec.bar ? BAR_AT + barTimeline(spec.bar.parts.length).ms : 0,
    hasPanels(spec) ? PANELS_AT + panelsTimeline(spec).ms : 0,
    spec.celebrate ? CONFETTI_MS : 0,
  );
}

/**
 * The dashboard `elapsed` ms after it landed, at `width` columns: one line under 40 columns; else the
 * header, the KPIs, the bar, then the table and the chart side by side from 90 columns, stacked below.
 * Events go under the chart; without one, in their own panel, below the table if there is one.
 */
export function drawDashboard(spec: DashboardSpec, elapsed: number, width: number, theme: Theme): string[] {
  const { ink } = inks(theme);
  const mode = theme.getColorMode();
  const status = spec.status ? `● ${spec.status.label}` : "";
  const statusInk = ink(spec.status?.token ?? "accent", true);
  if (width < ONE_LINE_BELOW) {
    const stage = new Stage(width, 1);
    const layer = stage.layer();
    let x = layer.put(1, 0, cut(spec.title, width - 2, "…"), ink("text", true));
    if (status && x + 1 + visibleWidth(status) <= width) x = layer.put(x + 1, 0, status, statusInk);
    // Only the figures that fit whole.
    for (const kpi of spec.kpis) {
      const text = `${kpi.label.toLowerCase()} ${kpiValue(kpi.value, 1)}`;
      if (x + 2 + visibleWidth(text) > width) break;
      x = layer.put(x + 2, 0, text, ink("dim"));
    }
    return stage.lines(mode);
  }
  // With the badge, the header is two rows after it: the title, then how many subagents work.
  const badged = headerRows(spec, width) === 2;
  const headWidth = badged ? width - BADGE_COLUMNS : width;
  const head = new Stage(headWidth, badged ? 2 : 1);
  const headLayer = head.layer();
  const x = headLayer.put(1, 0, cut(spec.title, headWidth - visibleWidth(status) - 4, "…"), ink("text", true));
  const room = headWidth - x - visibleWidth(status) - 3;
  if (spec.subtitle && room > 4) headLayer.put(x, 0, cut(` / ${spec.subtitle}`, room, "…"), ink("dim"));
  if (status) headLayer.put(headWidth - visibleWidth(status) - 1, 0, status, statusInk);
  const working = badged ? workingAgents() : 0;
  if (badged) headLayer.put(1, 1, cut(working ? `${working} subagent${working === 1 ? "" : "s"} working` : "no subagents working", headWidth - 2, "…"), ink("dim"));
  // While none work the badge holds one faint frame, whatever the clock.
  const badge = badged ? loaderText(packedLoader("orbit", BADGE_KEY), theme, { now: working ? Date.now() : 0, key: BADGE_KEY, size: "badge", quiet: working === 0 }) : [];
  const headLines = head.lines(mode).map((line, row) => (badged ? ` ${badge[row]}${line}` : line));
  const out = [...headLines, ...drawCard({ kind: "kpi", columns: spec.kpis }, elapsed - KPIS_AT, width, theme)];
  if (spec.bar) out.push(...fullBar(spec.bar, elapsed - BAR_AT, width, theme));
  if (hasPanels(spec)) out.push(...drawPanels(spec, elapsed - PANELS_AT, width, theme));
  if (!spec.celebrate || elapsed >= CONFETTI_MS || elapsed < 0) return out;
  // Confetti over every row, stamped onto the drawn rows as the screen fx does.
  const fx = new Stage(width, out.length);
  confettiLayers(fx, dashboardSeed(spec), elapsed, theme);
  return out.map((line, y) => {
    const runs = fx.runs(y, mode);
    return runs.length ? stampRow(line, runs, width) : line;
  });
}

/**
 * The INSPECT line for row `i`: the spec's own for its highlight row, else the row's label, value,
 * share of the total and, with a trend, its first and last points.
 */
export function inspectRow(table: TableData, i: number): string {
  if (i === table.highlight && table.inspect !== undefined) return table.inspect;
  const row = table.rows[i];
  const total = table.rows.reduce((sum, r) => sum + r.value, 0) || 1;
  const unit = table.unit ? ` ${table.unit}` : "";
  const parts = [row.label, `${kpiValue(row.value, 1)}${unit}`, `${Math.round((row.value / total) * 100)}% of total`];
  if (row.trend && row.trend.length > 1) parts.push(`trend ${kpiValue(row.trend[0], 1)} → ${kpiValue(row.trend[row.trend.length - 1], 1)}`);
  return parts.join(" · ");
}

/** `spec` with row `i` of its table highlighted and its INSPECT line rewritten for that row. */
export function selectTableRow(spec: DashboardSpec, i: number): DashboardSpec {
  if (!spec.table || !spec.table.rows[i]) return spec;
  return { ...spec, table: { ...spec.table, highlight: i, inspect: inspectRow(spec.table, i) } };
}

/** The table row drawDashboard draws at column `x`, row `y` of `width` columns, if any. */
export function tableRowAt(spec: DashboardSpec, width: number, theme: Theme, x: number, y: number): number | undefined {
  if (!spec.table || width < ONE_LINE_BELOW) return undefined;
  const kpis = { kind: "kpi" as const, columns: spec.kpis };
  // The header, the KPIs, the bar; then the table panel's top rule and its column names.
  const first = headerRows(spec, width) + drawCard(kpis, cardPlayMs(kpis), width, theme).length + (spec.bar ? 3 : 0) + 2;
  const [table] = splitGrid(width, width >= SIDE_BY_SIDE && Boolean(spec.chart), [0, 0]);
  const i = y - first;
  return x >= 0 && x < table.w && i >= 0 && i < spec.table.rows.length ? i : undefined;
}

function dashboardSeed(spec: DashboardSpec): number {
  let hash = 0x811c9dc5;
  for (const char of spec.title + JSON.stringify(spec.kpis)) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

/** The table panel and the chart panel (an events panel when there is no chart), `elapsed` ms into their own timeline. */
function drawPanels(spec: DashboardSpec, elapsed: number, width: number, theme: Theme): string[] {
  const { ink } = inks(theme);
  const progress = panelsTimeline(spec).at(Math.max(0, elapsed));
  const at = (name: string) => (elapsed < 0 ? 0 : (progress[name] ?? 0));
  const events = spec.events ?? [];
  // Under a chart the events have a heading row; in a panel of their own its title is the heading.
  const heading = spec.chart ? 1 : 0;
  const eventRows = events.length ? events.length + heading : 0;
  const side = width >= SIDE_BY_SIDE && Boolean(spec.table && spec.chart);
  const tableH = spec.table ? spec.table.rows.length + (spec.table.inspect ? 1 : 0) + 3 : 0;
  // Side by side the chart is as tall as the table; stacked its plot is 3 rows, with its axis.
  const chartH = spec.chart ? 4 + eventRows + 2 : eventRows ? eventRows + 2 : 0;
  const [first, second] = splitGrid(width, side, [tableH, chartH]);
  const boxes = spec.table ? { table: first, chart: second } : { table: undefined, chart: { ...first, h: chartH } };
  const height = side ? first.h : tableH + chartH;
  const stage = new Stage(width, height);
  const layer = stage.layer();
  if (spec.table && boxes.table) tableSpark(layer, panelFrame(layer, boxes.table, spec.table.title, at("frame"), theme), spec.table, at, theme);
  if (chartH) {
    const box = panelFrame(layer, boxes.chart, spec.chart?.title ?? "EVENTS", at("frame"), theme);
    const plotH = box.h - eventRows;
    if (spec.chart) areaChart(layer, { ...box, h: plotH }, spec.chart, at("chart"), theme);
    events.forEach((event, i) => {
      const u = at(`event${i}`);
      if (u <= 0) return;
      const y = box.y + plotH + heading + i;
      if (heading && i === 0) layer.put(box.x, y - 1, "EVENTS", ink("dim"));
      const textX = box.x + visibleWidth(event.time) + 3;
      layer.put(box.x, y, event.time, ink("dim"));
      layer.put(textX - 2, y, "●", ink(event.token ?? "accent"));
      const typed = [...event.text].slice(0, Math.ceil([...event.text].length * Math.min(1, u))).join("");
      layer.put(textX, y, cut(typed, box.x + box.w - textX, "…"), ink("text"));
    });
  }
  return stage.lines(theme.getColorMode());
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
  const scale = bar.max ?? openScale(total, bar.high, bar.crit);
  const unit = bar.unit ? ` ${bar.unit}` : "";
  const amount = `${kpiValue(total, 1)} of ${kpiValue(bar.max ?? total, 1)}${unit}`;
  const past = bar.crit !== undefined && total >= bar.crit ? "error" : bar.high !== undefined && total >= bar.high ? "warning" : "dim";
  const fits = visibleWidth(amount) + 4 <= width;
  layer.put(1, 0, cut(bar.label, width - 2 - (fits ? visibleWidth(amount) + 2 : 0), "…"), ink("dim"));
  if (fits) layer.put(width - 1 - visibleWidth(amount), 0, amount, ink(past, past !== "dim"));
  const span = Math.max(1, width - 2);
  const timeline = barTimeline(bar.parts.length);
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
